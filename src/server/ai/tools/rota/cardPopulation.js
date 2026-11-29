import 'server-only';
import { cleanEvidenceCardText } from '../../../../domain/ai/evidenceCards.js';
import { readTaskFacts } from './rotaToolStore.js';
import { projectIndex, taskItem } from './rotaToolSupport.js';
import { sortFacts } from './taskFacts.js';
import { isTurnFatal } from '../toolErrors.js';

/**
 * Bilgin ICE-2 — canlı kanıt kartı nüfus kaydı (yalnızca sunucu, yalnızca bu tur).
 *
 * Toplu araçlar (görev özeti, iş yükü, portföy) bir sayıyı yetkili görev olgularının bellekteki nüfusundan hesaplar; o
 * sayının katkıda bulunan görevleri de aynı anda ve aynı koşulla bilinir. Bu modül her sayının yük alanı yolu (ör.
 * `data.totals.overdue`, `data.groups.2.open`) için katkıda bulunan nüfusun KESİN büyüklüğünü ve kartta gösterilecek ilk
 * satırlarını tutar. Kayıt model zarfına, kalıcı kanıta, günlüğe ya da tarayıcıya gitmez; yalnızca kart kurucusu okur.
 *
 * Güven kuralları:
 *   - Büyüklük, sayının hesaplandığı döngüde toplanan olgulardan gelir; kart kurulurken yükteki sayı, bağın sayısı ve kayıt
 *     büyüklüğü birbirine eşit değilse kart üretilmez (kapalı ret).
 *   - Önizleme satırları aynı nüfusun alt kümesidir; son yetki yeniden doğrulaması bütün nüfusu zaten kapsar.
 *   - Sorumlu adları gerekiyorsa önizleme satırlarının BİRLEŞİMİ için tek ve sınırlı bir okuma yapılır (görev aramasının
 *     sayfa sorumlu okumasıyla aynı yol); sayı başına sorgu açılmaz.
 */

export const CARD_POPULATION_LIMITS = Object.freeze({
  /** Küme başına önizleme satırı (kart başına satır sınırıyla aynı). */
  previewPerSet: 30,
  /** Araç çağrısı başına önizleme satırlarının birleşimi (sorumlu okumasının üst sınırı). */
  maxPreviewTasks: 400,
  /** Araç çağrısı başına kayıtlı küme. */
  maxSets: 240
});

/** Kümenin gösterim sırası: gecikmişler gecikmeye, tamamlananlar tamamlanmaya, diğerleri termine göre. */
function sortFor(path) {
  if (/(?:^|\.)overdue$/.test(path)) return 'overdue_days_desc';
  if (/(?:^|\.)(?:done|doneWithoutActualFinish)$/.test(path)) return 'actual_finish_desc';
  return 'target_finish_asc';
}

const reverseRanks = new WeakMap();
/** Sıra değerinden görev kimliği (sıra eşlemesinin ters dizisi, eşleme başına bir kez kurulur). */
function byRank(rank, position) {
  if (!reverseRanks.has(rank)) {
    const ids = new Array(rank.size);
    for (const [id, index] of rank) ids[index] = id;
    reverseRanks.set(rank, ids);
  }
  return reverseRanks.get(rank)[position];
}

/** Görevin canlı kart sorumlu özeti (görev aramasıyla ortak): gizli, çözülemeyen ve görünür sorumlu sayıları. */
export function cardAssignmentsFor(facts, assignees) {
  return new Map(facts.map((fact) => {
    const unresolved = [];
    let visibleCount = 0;
    let hiddenCount = 0;
    let hasUnusableName = false;
    (assignees.get(fact.id) || []).forEach((person, index) => {
      if (!person.identityVisible) hiddenCount += 1;
      else if (!person.resolved) unresolved.push(index);
      else if (cleanEvidenceCardText(person.name)) visibleCount += 1;
      else {
        unresolved.push(index);
        hasUnusableName = true;
      }
    });
    return [fact.id, { unresolved, visibleCount, hiddenCount, hasUnusableName }];
  }));
}

/**
 * Kart nüfus kaydı. `sets`: `[yükAlanıYolu, olgular[], satırKimliği?]` (olgular sayının hesaplandığı döngüden; satır yolundaki
 * kümede satırın kimliği de saklanır ve kart kurulurken yükteki satırla karşılaştırılır). `assignees`
 * olguların sorumlu izdüşümü zaten okunduysa verilir; verilmezse önizleme birleşimi için tek okuma yapılır.
 * @returns {Promise<{ sets: Map<string, { size: number, ids: string[] }>, rows: Map<string, object>, assignments: Map<string, object> } | null>}
 */
export async function buildCardPopulation(optionalSql, scope, { sets, projects, assignees = null, today, assigneeScope = null, snapshotFields = null }) {
  const usable = (sets || []).filter(([path, facts]) => typeof path === 'string' && facts?.length
    && Array.isArray(facts) && new Set(facts.map(fact => fact.id)).size === facts.length).slice(0, CARD_POPULATION_LIMITS.maxSets);
  if (!usable.length) return null;
  // Sıralama nüfusun birleşimi için sıra başına bir kez yapılır; her kümenin önizlemesi sayısal sıra değeriyle seçilir (küme başına
  // karşılaştırıcılı sıralama yapılmaz). En kötü durum: 20.000 olgu × 3 sıra + küme üyelerinin sayısal sıralaması.
  const union = new Map();
  for (const [, facts] of usable) for (const fact of facts) if (!union.has(fact.id)) union.set(fact.id, fact);
  const ranks = new Map();
  const rankOf = (sort) => {
    if (!ranks.has(sort)) ranks.set(sort, new Map(sortFacts([...union.values()], sort, today).map((fact, index) => [fact.id, index])));
    return ranks.get(sort);
  };
  const preview = new Map();
  const ranked = usable.map(([path, facts, rowKey]) => {
    const rank = rankOf(sortFor(path));
    return { path, rowKey, size: facts.length, rank, order: Float64Array.from(facts, (fact) => rank.get(fact.id)).sort() };
  });
  // Önce her kümenin ilk satırına yer ayır; kalan bütçeyi bir sonraki sıradaki satırlara dağıt.
  for (let offset = 0; offset < CARD_POPULATION_LIMITS.previewPerSet && preview.size < CARD_POPULATION_LIMITS.maxPreviewTasks; offset += 1) {
    for (const { order, rank } of ranked) {
      if (offset >= order.length || preview.size >= CARD_POPULATION_LIMITS.maxPreviewTasks) continue;
      const id = byRank(rank, order[offset]);
      if (union.has(id)) preview.set(id, union.get(id));
    }
  }
  const result = new Map(ranked.map(({ path, rowKey, size, rank, order }) => {
    const ids = [];
    for (const position of order) {
      const id = byRank(rank, position);
      if (preview.has(id) && !ids.includes(id)) ids.push(id);
      if (ids.length === CARD_POPULATION_LIMITS.previewPerSet) break;
    }
    return [path, Object.freeze({ size, ids: Object.freeze(ids), ...(rowKey != null ? { rowKey: String(rowKey) } : {}) })];
  }));
  let previewFacts = [...preview.values()];
  let people = assignees;
  let rowProjects = projects;
  if (!people && previewFacts.length) {
    // Kart zenginleştirmesi isteğe bağlıdır: okuma hatası (zaman aşımı, sınır, veri kaynağı) aracın sonucunu bozmaz, yalnızca kart
    // nüfusu kaydedilmez. İptal, oturum ve yetki hataları (tur düzeyinde) olduğu gibi yayılır.
    try {
      const read = await optionalSql((executor) => readTaskFacts(executor, scope, {
        taskIds: previewFacts.map((fact) => fact.id), withAssignees: true, maxRows: previewFacts.length,
        ...(assigneeScope?.mode === 'team' ? { assigneeMode: 'team', teamLevel: assigneeScope.level } : {})
      }));
      if (!read || read.truncated || read.facts.length !== previewFacts.length) return null;
      const current = new Map(read.facts.map(fact => [fact.id, fact]));
      const fields = snapshotFields || ['status', 'targetFinish', 'milestone', 'disclosedAssigneeCount'];
      if (current.size !== previewFacts.length || previewFacts.some(fact => {
        const latest = current.get(fact.id);
        if (!latest || latest.projectId !== fact.projectId || fields.some(field => latest[field] !== fact[field])) return true;
        const people = read.assignees.get(fact.id) || [];
        if (assigneeScope?.mode === 'me') return !latest.isOwnAssignee || !people.some(person => person.sicil === assigneeScope.sicil);
        return assigneeScope?.mode === 'team' && (!latest.isTeamTask || !people.some(person => person.teamMember));
      })) return null;
      people = read.assignees;
      if (snapshotFields) {
        previewFacts = previewFacts.map(fact => current.get(fact.id));
        rowProjects = projectIndex(read.projects);
      }
    } catch (error) {
      if (isTurnFatal(error)) throw error;
      return null;
    }
  }
  people ||= new Map();
  const rows = new Map(previewFacts.map((fact) => [fact.id, taskItem(fact, { projects: rowProjects, assignees: people, today })]));
  return Object.freeze({ sets: result, rows, assignments: cardAssignmentsFor(previewFacts, people) });
}
