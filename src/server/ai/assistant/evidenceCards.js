import 'server-only';
import { createHash } from 'node:crypto';
import { isEvidenceId } from '../../../domain/ai/evidenceContract.js';
import { entityKind } from '../../../domain/ai/evidenceBindings.js';
import { canonicalActualId } from '../../../domain/identity/actualId.js';
import {
  EVIDENCE_CARD_LIMITS,
  EVIDENCE_CARD_VERSION,
  cleanEvidenceCardText as cleanText,
  hasBindingMarks,
  normalizeEvidenceCards,
  resolveBindingAnchors
} from '../../../domain/ai/evidenceCards.js';
import { strongTexts } from '../../../features/ai/assistant/evidenceCardAnchors.js';

/**
 * Bilgin etkileşimli kanıt kartlarının (ICE) sunucu tarafı.
 *
 * 1. `settleEvidenceBindings`: düzen yolunun işaretli metnindeki konum işaretlerini söker ve bağları kalın düğüm
 *    sırasına çevirir. Bundan sonraki her adım (notlar, kapsam açıklaması, uzunluk sınırı, kalıcılık, teslim) işaretsiz
 *    metinle çalışır.
 * 2. `buildEvidenceCards`: son yetki yeniden doğrulamasından ve son metin kurulduktan sonra, yalnızca yanıtta atfedilen
 *    kanıtların yüklerinden dar bir izdüşümle kart tanımlayıcısını kurar.
 *
 * Kart isteğe bağlı bir zenginleştirmedir: herhangi bir tutarsızlık kartı düşürür, yanıtı asla değiştirmez. Kart içeriği
 * günlüğe, telemetriye, kalıcı kayda ya da model bağlamına yazılmaz.
 */

const STATUSES = new Set(['todo', 'in_progress', 'done']);
const ASSIGNMENTS = new Set(['visible', 'unresolved', 'unassigned', 'undisclosed']);
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const collator = new Intl.Collator('tr-TR', { sensitivity: 'base' });

const validDay = (value) => typeof value === 'string' && DAY.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;

/**
 * Düzen metnindeki işaretleri söker; bağlar `evidenceBindings` alanında taşınır. İşaret yoksa değer olduğu gibi döner.
 * İşaret varsa ama bağlar doğrulanamıyorsa metin yine işaretsizdir; yalnızca bağ taşınmaz.
 */
export function settleEvidenceBindings(value, bindings) {
  if (!value || typeof value.normalized !== 'string' || !hasBindingMarks(value.normalized)) return value;
  const resolved = resolveBindingAnchors(value.normalized, strongTexts);
  const known = Array.isArray(bindings) ? bindings : [];
  const anchors = resolved.anchors.filter((anchor) => known[anchor.key - 1]);
  const { evidenceBindings: _previous, ...rest } = value;
  return { ...rest, normalized: resolved.text,
    ...(anchors.length ? { evidenceBindings: Object.freeze({ text: resolved.text, bindings: known, anchors: Object.freeze(anchors) }) } : {}) };
}

/** Görev satırının kart izdüşümü; biçimi beklenmeyen satır `null` (kart düşer). */
function projectTask(row, directory) {
  if (!row || typeof row !== 'object' || typeof row.taskId !== 'string') return null;
  const id = canonicalActualId(row.taskId);
  const title = cleanText(row.title);
  if (!id || !title || !STATUSES.has(row.status)) return null;
  const overdue = row.overdue === true && row.status !== 'done';
  const people = Array.isArray(row.assignees) ? row.assignees : [];
  // Sonuç boyutu nedeniyle kısaltılan sorumlu dizisi aynı sıradaki önektir.
  const unresolved = new Set(directory?.unresolved);
  const visible = [];
  let hidden = 0;
  let unresolvedCount = directory?.unresolved.length ?? 0;
  people.forEach((person, index) => {
    if (!person || typeof person !== 'object') return;
    if (person.identityHidden === true) hidden += 1;
    else if (!directory && row.assignment === 'unresolved') unresolvedCount += 1;
    else if (!unresolved.has(index)) {
      const name = cleanText(person.name);
      if (name) visible.push({ name, key: Number.isSafeInteger(person.sicil) ? `s:${person.sicil}` : `n:${name}` });
    }
  });
  const maxNames = EVIDENCE_CARD_LIMITS.maxAssigneesPerItem;
  const availableNames = Math.min(maxNames, visible.length);
  let assignment = ASSIGNMENTS.has(row.assignment) ? row.assignment : visible.length ? 'visible' : 'undisclosed';
  const totalVisible = Math.max(visible.length, directory?.visibleCount ?? 0);
  hidden = Math.max(hidden, directory?.hiddenCount ?? 0);
  // Dizin adı temizlenince boşsa görevde açıklanabilir atama vardır, fakat kişi adı çözülemez.
  if (assignment === 'visible' && totalVisible === 0 && directory?.hasUnusableName && unresolvedCount > 0) assignment = 'unresolved';
  // Görev olgusu ile sorumlu okuması arasında atama durumu değiştiyse çelişkili satır kapalı reddedilir.
  if (assignment === 'unassigned' && (people.length > 0 || totalVisible > 0 || unresolvedCount > 0 || hidden > 0)) return null;
  if (assignment === 'visible' && totalVisible === 0) return null;
  if (assignment === 'unresolved' && (totalVisible > 0 || unresolvedCount === 0)) return null;
  if (assignment === 'undisclosed' && (totalVisible > 0 || unresolvedCount > 0)) return null;
  const progress = Number.isSafeInteger(row.progressPercent) && row.progressPercent >= 0 && row.progressPercent <= 100 ? row.progressPercent : null;
  return {
    item: {
      id,
      title,
      project: cleanText(row.project?.name ?? null),
      status: row.status,
      overdue,
      overdueDays: overdue && Number.isSafeInteger(row.overdueDays) && row.overdueDays >= 0 && row.overdueDays <= EVIDENCE_CARD_LIMITS.maxCount ? row.overdueDays : null,
      due: validDay(row.targetFinish) ? row.targetFinish : null,
      finished: row.status === 'done' && validDay(row.actualFinish) ? row.actualFinish : null,
      progress,
      assignees: visible.slice(0, availableNames).map((person) => person.name),
      ...(totalVisible > availableNames ? { assigneesClipped: true } : {}),
      ...(unresolvedCount ? { unresolvedAssignees: unresolvedCount } : {}),
      hiddenAssignees: hidden,
      assignment
    },
    // Farklı sorumluların ayrılması yalnızca sunucuda (Sicil ile); tarayıcıya yalnızca ad ve görev sayısı gider.
    people: visible,
    peopleIncomplete: totalVisible > visible.length
  };
}

/** Kartın farklı sorumluları: görev sayısına, sonra ada göre; aynı kişi bir kez. */
function distinctPeople(projected) {
  const byKey = new Map();
  for (const { people } of projected) {
    for (const person of new Map(people.map((entry) => [entry.key, entry])).values()) {
      const current = byKey.get(person.key);
      if (current) current.tasks += 1;
      else byKey.set(person.key, { name: person.name, tasks: 1 });
    }
  }
  const limit = EVIDENCE_CARD_LIMITS.maxPeoplePerCard;
  const people = [...byKey.values()].sort((left, right) => right.tasks - left.tasks || collator.compare(left.name, right.name)).slice(0, limit);
  return { people, ...(byKey.size > limit || projected.some((row) => row.peopleIncomplete) ? { peopleClipped: true } : {}) };
}

function taskTone(item) {
  return item.status === 'done' ? 'done' : item.overdue ? 'overdue' : item.status === 'in_progress' ? 'progress' : 'neutral';
}

/**
 * ICE-3: görev koleksiyonunun durum bileşimi (kartın bileşim şeridi). Yalnızca kart nüfusun BÜTÜN satırlarını gösterdiğinde
 * kurulur: kısmi önizlemenin bileşimi nüfusun bileşimi değildir ve hiç gönderilmez. Değerler kartın kendi satırlarından sayılır;
 * tarayıcı aynı eşitliği satırlarla yeniden doğrular (bkz. domain/ai/evidenceCards.js).
 */
function taskBreakdown(items, total) {
  if (!Array.isArray(items) || items.length !== total || total < 1) return null;
  const breakdown = { todo: 0, inProgress: 0, done: 0, overdue: 0 };
  for (const item of items) {
    if (item.status === 'done') breakdown.done += 1;
    else if (item.status === 'in_progress') breakdown.inProgress += 1;
    else breakdown.todo += 1;
    if (item.overdue) breakdown.overdue += 1;
  }
  return breakdown;
}

/* ── ICE-2: canlı nüfus kaydı, yük değerleri ve varlık satırları ───────────── */

const ROW_PATH = /^data\.(groups|people|projects)\.(\d+)$/;
const FIELD_PATH = /^(?:totalCount|data(?:\.[A-Za-z][A-Za-z0-9]*|\.\d+){1,4})$/;
const SAFE_KEY = (key) => key !== '__proto__' && key !== 'constructor' && key !== 'prototype';

/** Yükteki alanın değeri (yalnızca kendi alanları; prototip zinciri okunmaz). */
function valueAt(payload, field) {
  if (typeof field !== 'string' || field.length > 128 || !FIELD_PATH.test(field)) return undefined;
  return field.split('.').reduce((value, key) => (value != null && typeof value === 'object' && SAFE_KEY(key) && Object.hasOwn(value, key) ? value[key] : undefined), payload);
}

/** Satır yolunun (ör. `data.groups.2.open`) satırı ve kimliği; satır yolu yoksa `null`. */
function rowOf(payload, field) {
  const match = /^(data\.(?:groups|people|projects|nodes|checks)\.\d+)(?:\.|$)/.exec(String(field));
  if (!match) return null;
  const row = valueAt(payload, match[1]);
  if (!row || typeof row !== 'object') return null;
  const key = row.projectId ?? row.sicil ?? row.key ?? row.wbsId ?? row.id ?? null;
  return { path: match[1], row, key: key == null ? null : String(key) };
}

/**
 * Kayıtlı nüfus kümesinin kart satırları. Kapalı ret: yükteki sayı, bağın sayısı ve kaydın kesin büyüklüğü birbirine eşit
 * olmalı; satır yolundaki satırın kimliği kayıttakiyle aynı olmalı; önizleme satırları kayıtta bulunmalıdır.
 */
function registeredSet(entry, field, count) {
  const population = entry?.cardPopulation;
  const set = population?.sets?.get?.(field);
  if (!set || !Number.isSafeInteger(count) || count < 1 || set.size !== count || valueAt(entry.payload, field) !== count) return null;
  if (set.rowKey != null && rowOf(entry.payload, field)?.key !== String(set.rowKey)) return null;
  const rows = set.ids.map((id) => population.rows.get(id));
  if (!rows.length || rows.some((row) => !row) || rows.length > count) return null;
  return { rows, assignments: population.assignments };
}

/** Birbirini dışlayan gruplamalar: bir görev tek gruptadır (birleşimin büyüklüğü grup sayılarının toplamıdır). */
const EXCLUSIVE_GROUP_BY = new Set(['status', 'priority', 'project', 'deadline', 'target_month', 'date_week', 'date_month', 'due_horizon']);

/**
 * Ayrık grupların birleşimi (ör. birikimli teslim ufku): gruplama birbirini dışlamalı, her grup kayıtlı olmalı ve grup
 * büyüklüklerinin toplamı bağın sayısına eşit olmalıdır. Önizleme grupların sırasıyla birleştirilir; yinelenen satır kapalı ret.
 */
function unionSet(entry, fields, count) {
  if (entry?.tool !== 'rota_task_analytics' || !EXCLUSIVE_GROUP_BY.has(entry.payload?.data?.groupBy) || !Array.isArray(fields) || fields.length < 2
    || new Set(fields).size !== fields.length || !fields.every((field) => /^data\.groups\.\d+\.(?:count|open|overdue|done)$/.test(field))) return null;
  const groups = fields.map((field) => rowOf(entry.payload, field));
  if (groups.some(group => !group?.key) || new Set(groups.map(group => group.key)).size !== groups.length) return null;
  const parts = fields.map((field) => ({ field, value: valueAt(entry.payload, field) }));
  if (parts.some((part) => !Number.isSafeInteger(part.value) || part.value < 0) || parts.reduce((sum, part) => sum + part.value, 0) !== count || count < 1) return null;
  const rows = [];
  for (const part of parts) {
    if (part.value === 0) continue;
    const set = registeredSet(entry, part.field, part.value);
    if (!set) return null;
    rows.push(...set.rows);
  }
  const ids = rows.map((row) => row?.taskId);
  if (new Set(ids).size !== ids.length) return null;
  return { rows: rows.slice(0, EVIDENCE_CARD_LIMITS.maxItemsPerCard), assignments: entry.cardPopulation.assignments };
}

/** Tam görev listesinde koşula uyan satırlar (yalnızca sunucunun kapalı koşul kümesi). */
const ROW_PREDICATES = Object.freeze({
  overdue: (row) => row?.overdue === true && row.status !== 'done',
  withoutTargetFinish: (row) => row != null && !row.targetFinish,
  withTargetFinish: (row) => validDay(row?.targetFinish)
});

/**
 * Görev aramasının BÜTÜN nüfusu yükteyse (tam, kesilmemiş, satır sayısı = kesin toplam) koşula uyan satırlar. Koşula uyan
 * satır sayısı bağın sayısına eşit değilse kart yoktur: iddia yükün kendisiyle bağımsız olarak doğrulanır.
 */
function predicateRows(entry, predicate, count) {
  const payload = entry?.payload;
  const rows = payload?.data?.tasks;
  const test = Object.hasOwn(ROW_PREDICATES, predicate) ? ROW_PREDICATES[predicate] : null;
  if (entry?.tool !== 'rota_task_search' || !test || !Array.isArray(rows) || payload.complete !== true || payload.truncated === true
    || !Number.isSafeInteger(payload.totalCount) || rows.length !== payload.totalCount) return null;
  const matched = rows.filter(test);
  return matched.length === count && count > 0 ? { rows: matched, assignments: entry.cardAssignments } : null;
}

/** Görev arama satırlarının açıkça adlandırılmış alt kümesi (ör. gecikmiş kilometre taşları); her kimlik satırlarda tek olmalı. */
function explicitRows(entry, taskIds, count) {
  const rows = entry?.payload?.data?.tasks;
  if (entry?.tool !== 'rota_task_search' || !Array.isArray(rows) || !Array.isArray(taskIds) || taskIds.length !== count || count < 1) return null;
  const wanted = taskIds.map((id) => canonicalActualId(id));
  if (wanted.some((id) => !id) || new Set(wanted).size !== wanted.length) return null;
  const picked = wanted.map((id) => rows.filter((row) => canonicalActualId(row?.taskId) === id));
  return picked.every((list) => list.length === 1) ? { rows: picked.map(([row]) => row), assignments: entry.cardAssignments } : null;
}

/** Görev satırlarından görev koleksiyonu kartı (ortak izdüşüm). */
function taskCollection(base, { rows, assignments }, count, bind, budget = EVIDENCE_CARD_LIMITS.maxItemsPerCard) {
  const projected = rows.slice(0, Math.min(budget, EVIDENCE_CARD_LIMITS.maxItemsPerCard)).map((row) => projectTask(row, assignments?.get?.(row?.taskId)));
  if (!projected.length || projected.some((row) => !row)) return null;
  const items = projected.map((row) => row.item);
  if (new Set(items.map((item) => item.id)).size !== items.length) return null;
  const breakdown = taskBreakdown(items, count);
  return { ...base, kind: 'tasks', title: cleanText(bind.title) || 'Görevler', tone: bind.tone || 'neutral', total: count, items, ...distinctPeople(projected),
    unassigned: items.filter((item) => item.assignment === 'unassigned').length, undisclosed: items.filter((item) => item.assignment === 'undisclosed').length,
    ...(breakdown ? { breakdown } : {}) };
}

/**
 * Varlık araçlarının ölçüleri. `metrics` koleksiyon tablosunun sütunlarıdır; `cardMetrics` (varsa) tekil kartın ölçüleridir.
 * ICE-3 `share`: tekil kartın bileşen çubukları için taban ölçü ve onun ALT KÜMESİ olan ölçüler (aracın sayım tanımından):
 * iş yükünde devam eden, gecikmiş ve yakın terminli işler açık işin; görev özeti grubunda açık, gecikmiş ve tamamlanan işler
 * grubun bütün görevlerinin; portföyde açık, gecikmiş, yakın terminli ve tamamlanan işler projenin bütün görünür görevlerinin
 * parçasıdır. Çubuk yalnızca bu tanımla ve parça ≤ taban eşitsizliği sağlandığında gönderilir.
 */
const ENTITY_TOOLS = Object.freeze({
  rota_workload_summary: { collection: 'people', name: (row) => row.name,
    metrics: [['openTasks', 'Açık görev', 'Açık'], ['inProgress', 'Devam eden', 'Devam'], ['overdue', 'Gecikmiş', 'Gecikmiş'], ['dueNext7Days', '7 gün içinde terminli', '7 gün']], preview: ['overdue', 'openTasks'],
    share: { base: 'openTasks', parts: ['inProgress', 'overdue', 'dueNext7Days'] } },
  rota_task_analytics: { collection: 'groups', name: (row) => row.label,
    metrics: [['count', 'Görev', 'Görev'], ['open', 'Açık', 'Açık'], ['overdue', 'Gecikmiş', 'Gecikmiş'], ['done', 'Tamamlanan', 'Tamam.']], preview: ['overdue', 'open', 'count'],
    share: { base: 'count', parts: ['open', 'overdue', 'done'] } },
  rota_portfolio_summary: { collection: 'projects', name: (row) => (row.code ? `${row.code} · ${row.name}` : row.name),
    metrics: [['tasks.open', 'Açık görev', 'Açık'], ['tasks.overdue', 'Gecikmiş', 'Gecikmiş'], ['tasks.dueNext7Days', '7 gün içinde terminli', '7 gün'], ['tasks.done', 'Tamamlanan', 'Tamam.']], preview: ['tasks.overdue', 'tasks.open'],
    cardMetrics: [['tasks.total', 'Görev', 'Görev'], ['tasks.open', 'Açık görev', 'Açık'], ['tasks.overdue', 'Gecikmiş', 'Gecikmiş'], ['tasks.dueNext7Days', '7 gün içinde terminli', '7 gün'], ['tasks.done', 'Tamamlanan', 'Tamam.']],
    share: { base: 'tasks.total', parts: ['tasks.open', 'tasks.overdue', 'tasks.dueNext7Days', 'tasks.done'] } }
});
const ENTITY_LIST_LABELS = Object.freeze({ overdue: 'Gecikmiş görevler', openTasks: 'Açık görevler', open: 'Açık görevler', count: 'Görevler',
  'tasks.overdue': 'Gecikmiş görevler', 'tasks.open': 'Açık görevler' });
const EN_ENTITY_LABELS = Object.freeze({
  'Açık görev': 'Open tasks', 'Açık': 'Open', 'Devam eden': 'In progress', Devam: 'In progress', 'Gecikmiş': 'Overdue', '7 gün içinde terminli': 'Due within 7 days',
  '7 gün': '7 days', 'Görev': 'Tasks', 'Tamamlanan': 'Completed', 'Tamam.': 'Done', 'Gecikmiş görevler': 'Overdue tasks',
  'Açık görevler': 'Open tasks', 'Görevler': 'Tasks'
});
/** ICE-3: ölçünün kart tonu (bileşen çubuğunun rengi; anlamı etiket ve sayı taşır). */
const METRIC_TONES = Object.freeze({ overdue: 'overdue', done: 'done', inProgress: 'progress', dueNext7Days: 'due' });
const metricKeyTone = (field) => METRIC_TONES[String(field).split('.').at(-1)] || 'neutral';
const entityLabel = (label, locale) => locale === 'en' ? EN_ENTITY_LABELS[label] || label : label;
const ENTITY_KIND = Object.freeze({ person: 'person', project: 'project', department: 'unit', unit: 'unit' });
const COLLECTION_KIND = Object.freeze({ person: 'people', project: 'projects', department: 'units', unit: 'units' });
const ENTITY_TONE = Object.freeze({ person: 'neutral', project: 'neutral', department: 'neutral', unit: 'neutral' });

/** Varlık satırı (kişi, proje grubu, portföy projesi, örgüt birimi) ve ölçüleri; biçimi beklenmeyen satır `null`. */
function entityRow(entry, path, { card = false } = {}) {
  const tool = entry?.tool;
  const spec = Object.hasOwn(ENTITY_TOOLS, tool) ? ENTITY_TOOLS[tool] : null;
  const match = ROW_PATH.exec(String(path));
  if (!spec || !match || match[1] !== spec.collection) return null;
  const row = valueAt(entry.payload, path);
  if (!row || typeof row !== 'object') return null;
  const name = cleanText(spec.name(row));
  const key = row.projectId ?? row.sicil ?? row.key ?? null;
  // Atamasız, açıklanamayan ya da kesik listenin "diğer" satırı bir varlık değildir.
  if (!name || key == null || ['other', 'unassigned', 'unresolved', 'undisclosed', 'none', 'no_unit'].includes(String(key))) return null;
  const metrics = ((card && spec.cardMetrics) || spec.metrics).map(([field, label]) => ({ field, label, value: valueAt(entry.payload, `${path}.${field}`) }))
    .filter((metric) => Number.isSafeInteger(metric.value) && metric.value >= 0);
  return metrics.length ? { spec, key: String(key), name, metrics } : null;
}

/**
 * ICE-3: tekil varlık kartının bileşen çubukları. Taban ve parçalar aynı satırın doğrulanmış sayılarıdır; parça tabanı aşarsa,
 * taban sıfırsa ya da tanımlı parça yoksa çubuk gönderilmez (ölçü listesi yine gösterilir).
 */
function entityShare(spec, metrics) {
  if (!spec.share) return null;
  const base = metrics.findIndex((metric) => metric.field === spec.share.base);
  if (base < 0 || !(metrics[base].value > 0) || !fitsGraph(metrics[base].value)) return null;
  const parts = spec.share.parts.map((field) => metrics.findIndex((metric) => metric.field === field)).filter((index) => index >= 0);
  if (!parts.length || parts.some((index) => metrics[index].value > metrics[base].value)) return null;
  return { base, parts, tones: parts.map((index) => metricKeyTone(metrics[index].field)) };
}

const formatInt = (value, locale = 'tr') => new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'tr-TR').format(value);
const fitsGraph = (value) => Number.isSafeInteger(value) && value >= 0 && value <= EVIDENCE_CARD_LIMITS.maxCount;
const displayMetric = (label, value, locale) => ({
  label, value: formatInt(value, locale), ...(fitsGraph(value) ? { n: value } : {})
});

function entityCard(base, bind, entry, budget, locale) {
  const found = entityRow(entry, bind.row, { card: true });
  const kind = ENTITY_KIND[bind.entity];
  if (!found || !kind || entityKind(entry.tool, entry.payload?.data?.groupBy) !== bind.entity) return null;
  // Önizleme: gecikmiş işi varsa gecikmiş görevler, yoksa açık görevler (aynı satırın kayıtlı nüfusu).
  let items = [];
  let total = 0;
  let listLabel = null;
  for (const field of found.spec.preview) {
    const value = valueAt(entry.payload, `${bind.row}.${field}`);
    if (!Number.isSafeInteger(value) || value < 1) continue;
    const set = registeredSet(entry, `${bind.row}.${field}`, value);
    const card = set && budget > 0 ? taskCollection(base, set, value, { title: found.name }, budget) : null;
    if (card) { items = card.items; total = value; listLabel = entityLabel(ENTITY_LIST_LABELS[field], locale); }
    break;
  }
  const metrics = found.metrics.slice(0, EVIDENCE_CARD_LIMITS.maxMetrics);
  const share = entityShare(found.spec, metrics);
  return { ...base, kind, title: found.name, tone: ENTITY_TONE[bind.entity] || 'neutral',
    metrics: metrics.map((metric) => displayMetric(entityLabel(metric.label, locale), metric.value, locale)),
    total, items, ...(listLabel ? { listLabel } : {}), ...(share ? { share } : {}) };
}

function collectionCard(base, bind, entry, budget, locale) {
  const kind = COLLECTION_KIND[bind.entity];
  if (!kind || entityKind(entry.tool, entry.payload?.data?.groupBy) !== bind.entity || !Array.isArray(bind.rows) || bind.rows.length !== bind.count || bind.count < 1 || new Set(bind.rows).size !== bind.rows.length) return null;
  const found = bind.rows.map((path) => entityRow(entry, path));
  if (found.some(row => !row) || new Set(found.map(row => row.key)).size !== found.length) return null;
  const columns = found[0].spec.metrics.slice(0, EVIDENCE_CARD_LIMITS.maxEntityColumns);
  // Koleksiyon tablosu dar kartta okunur kalsın diye kısa sütun adları (tekil kartın ölçü adları uzundur).
  return { ...base, kind, title: cleanText(bind.title) || (locale === 'en' ? 'Records' : 'Kayıtlar'), tone: bind.tone || 'neutral', total: bind.count, columns: columns.map(([, label, short]) => entityLabel(short || label, locale)),
    rows: found.slice(0, Math.min(budget, EVIDENCE_CARD_LIMITS.maxEntityRows)).map((row, index) => ({ name: row.name,
      values: columns.map(([field]) => { const value = valueAt(entry.payload, `${bind.rows[index]}.${field}`); return Number.isSafeInteger(value) && value >= 0 ? value : null; }) })) };
}

/**
 * Hesap ve karşılaştırma işleneni: kanıt yükündeki sayı (alan yolu) ya da görev aramasının adlandırılmış alt kümesinin büyüklüğü.
 * Bağın taşıdığı değer yükten yeniden okunan değerle aynı değilse işlenen geçersizdir.
 */
function operandValue(operand, entries) {
  const entry = entries.get(operand?.evidenceId);
  if (!entry) return null;
  if (operand.field && operand.value === null) {
    // Yanıtın yazmadığı işlenen (ör. oranın paydası): yalnızca yükteki doğrulanmış sayı kullanılır.
    const value = valueAt(entry.payload, operand.field);
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
  }
  if (!Number.isSafeInteger(operand.value) || operand.value < 0) return null;
  if (operand.field) return valueAt(entry.payload, operand.field) === operand.value ? operand.value : null;
  if (Array.isArray(operand.taskIds)) return operand.value === 0 ? null : explicitRows(entry, operand.taskIds, operand.value) ? operand.value : null;
  return null;
}

/** Sunucunun yüzde kuralları: pay (küçük pay kesirli, uçlar 0/100 değil) ve tamamlanma (tam sayıya yuvarlama). */
export function evidencePercent(numerator, denominator, rule) {
  if (!Number.isSafeInteger(numerator) || !Number.isSafeInteger(denominator) || denominator <= 0 || numerator < 0 || numerator > denominator) return null;
  if (rule === 'round') {
    // Tamamlanma oranı (taskCompletionRate): tam sayıya yuvarlanır; %100 ve %0 yalnızca uçlarda.
    const rate = Math.round((numerator / denominator) * 100);
    return numerator < denominator && rate >= 100 ? 99 : numerator > 0 && rate <= 0 ? 1 : rate;
  }
  const raw = (numerator / denominator) * 100;
  const share = numerator > 0 && numerator < denominator ? (raw < 1 ? raw : Math.min(99, Math.round(raw))) : Math.round(raw);
  if (rule !== 'majority') return share;
  // Çoğunluk: tam sayı %50 gösterecekse en az ondalıkla aşağı kesilir (groundedPropositions.majorityPercent ile aynı kural).
  if (numerator * 2 <= denominator) return null;
  if (share > 50) return share;
  for (let digits = 1; digits <= 6; digits += 1) {
    const scale = 10 ** digits;
    const shown = Math.floor((numerator * 100 * scale) / denominator) / scale;
    if (shown > 50) return shown;
  }
  return null;
}

/** Yanıttaki yüzde biçimi: küçük kesir üç anlamlı basamak, çoğunluk ondalığı olduğu gibi, diğerleri tam sayı. */
const percentText = (value, locale, useGrouping = true) => {
  const en = locale === 'en';
  const precision = value > 0 && value < 1 ? { maximumSignificantDigits: 3 } : { maximumFractionDigits: 6 };
  const text = new Intl.NumberFormat(en ? 'en-US' : 'tr-TR', { ...precision, useGrouping }).format(value);
  return en ? `${text}%` : `%${text}`;
};

function anchorMatchesPercentage(bind, text, locale) {
  const value = bind.type === 'calc' ? bind.shown : bind.type === 'compare' ? bind.rate : null;
  if (value == null) return true;
  if (!Number.isFinite(value)) return false;
  const visible = text.replace(/['’]\p{L}+$/u, '');
  return visible === percentText(value, locale) || visible === percentText(value, locale, false);
}

function calcCard(base, bind, entries, locale) {
  const numerator = operandValue(bind.numerator, entries);
  const denominator = operandValue(bind.denominator, entries);
  const shown = evidencePercent(numerator, denominator, bind.rule);
  // Yanıtta gösterilen yüzde sunucunun yeniden hesabıyla birebir aynı değilse kart yoktur.
  if (shown == null || shown !== bind.shown) return null;
  const raw = (numerator / denominator) * 100;
  const en = locale === 'en';
  const result = percentText(shown, locale);
  const number = (value) => formatInt(value, locale);
  // Eşitlik, ekranda gösterilen ondalık değer için tam sayı aritmetiğiyle denetlenir.
  const [whole, fraction = ''] = percentText(shown, 'tr', false).slice(1).split(',');
  const exact = BigInt(numerator) * 100n * 10n ** BigInt(fraction.length) === BigInt(whole + fraction) * BigInt(denominator);
  const clamped = bind.rule === 'round' && shown !== Math.round(raw);
  const note = clamped ? 'Yuvarlama sonrası %0 ve %100 yalnızca hiçbiri ve tamamı için gösterilir. Ara değerler %1–%99 ile sınırlanır.'
    : bind.rule === 'round' ? 'Sonuç tam sayıya yuvarlanmıştır.'
      : bind.rule === 'majority' && Math.round(raw) === 50 ? 'Çoğunluğu göstermek için %50’yi aşan ilk ondalık basamak kullanılır.'
        : 'Sonuç yuvarlanmıştır; sıfır ya da tamamı olmayan pay %0 veya %100 gösterilmez.';
  const englishNote = clamped ? 'Only none and all are shown as 0% and 100%. Other values are limited to 1%–99%.'
    : bind.rule === 'round' ? 'The result is rounded to a whole percent.'
      : bind.rule === 'majority' && Math.round(raw) === 50 ? 'The first decimal place above 50% is used to show the majority.'
        : 'The result is rounded. A share between none and all is shown as neither 0% nor 100%.';
  return { ...base, kind: 'calc', title: cleanText(bind.title) || (en ? 'Calculation' : 'Hesaplama'), tone: bind.tone || 'neutral',
    metrics: [displayMetric(cleanText(bind.numerator.label) || (en ? 'Numerator' : 'Pay'), numerator, locale),
      displayMetric(cleanText(bind.denominator.label) || (en ? 'Denominator' : 'Payda'), denominator, locale)],
    result, formula: `${number(numerator)} / ${number(denominator)} × 100 ${clamped ? `≈ ${percentText(raw, locale)} →` : exact ? '=' : '≈'} ${result}`,
    ...(!exact ? { note: en ? englishNote : note } : {}) };
}

function compareCard(base, bind, entries, locale) {
  if (!Array.isArray(bind.items) || bind.items.length !== 2) return null;
  const values = bind.items.map((item) => operandValue(item, entries));
  if (values.some((value) => value == null)) return null;
  const gap = values[1] - values[0];
  // Değişim oranı yalnızca yanıt yazdıysa ve sunucunun kuralıyla (|fark| / önceki × 100, yuvarlanmış) birebir aynıysa gösterilir.
  if (bind.rate != null && (values[0] <= 0 || Math.round((Math.abs(gap) / values[0]) * 100) !== bind.rate)) return null;
  const en = locale === 'en';
  const number = (value) => formatInt(value, locale);
  const rate = bind.rate != null ? percentText(bind.rate, locale) : null;
  const change = rate == null ? null : en ? `${rate} ${gap > 0 ? 'increase' : 'decrease'}` : `${gap > 0 ? 'artış' : 'azalış'} ${rate}`;
  return { ...base, kind: 'compare', title: cleanText(bind.title) || (en ? 'Comparison' : 'Karşılaştırma'), tone: bind.tone || 'neutral',
    metrics: bind.items.map((item, index) => displayMetric(cleanText(item.label) || `${en ? 'Value' : 'Değer'} ${index + 1}`, values[index], locale)),
    result: gap === 0 ? (en ? 'No difference' : 'Fark yok') : `${en ? 'Difference' : 'Fark'}: ${gap > 0 ? '+' : '−'}${number(Math.abs(gap))}${change ? ` (${change})` : ''}`,
    ...(change ? { formula: `|${number(values[1])} − ${number(values[0])}| / ${number(values[0])} × 100 ≈ ${rate}` } : {}) };
}

/** Bağın dayandığı kanıt kimlikleri (hesap ve karşılaştırma birden çok kanıta dayanabilir). */
function bindEvidence(bind) {
  if (bind.type === 'calc') return [bind.numerator?.evidenceId, bind.denominator?.evidenceId];
  if (bind.type === 'compare') return (bind.items || []).map((item) => item?.evidenceId);
  return [bind.evidenceId];
}

export function cardPopulationSources({ anchors, bindings }, citedIds) {
  const cited = new Set(citedIds);
  return [...new Set(anchors.map(({ key }) => bindings[key - 1]).filter(bind => bind?.type === 'entity'
    || bind?.type === 'tasks' && (Array.isArray(bind.fields) || bind.field && bind.field !== 'returnedCount'))
    .map(bind => bind.evidenceId).filter(id => cited.has(id)))];
}

/**
 * Bağın kartı; kanıtla tutarsız bağ `null`. Görev koleksiyonu kartının nüfusu aynı kanıtın görev arama satırlarıdır:
 * sayı kanıtın kesin toplamına eşit olmalı ya da kanıt tam ve satır sayısı sayıya eşit olmalıdır; satır sayısı sayıyı
 * aşamaz. Satırlar sayıdan azsa kart kısmi önizlemedir (tarayıcı bunu açıkça yazar). ICE-2 bağları (alan yolu, açık alt küme,
 * varlık, hesap, karşılaştırma) aynı kapalı ret kuralıyla yükten ve canlı nüfus kaydından doğrulanır.
 */
function cardFor(bind, entries, summaries, locale, budget = EVIDENCE_CARD_LIMITS.maxItemsPerCard) {
  const evidenceIds = bindEvidence(bind);
  if (!evidenceIds.length || evidenceIds.some((id) => !entries.has(id) || typeof summaries.get(id)?.generatedAt !== 'string')) return null;
  const summary = summaries.get(evidenceIds[0]);
  const base = { generatedAt: summary.generatedAt, ...(locale === 'en' ? { locale } : {}), scopePartial: evidenceIds.some((id) => summaries.get(id).partial === true) };
  if (bind.type === 'calc') return calcCard(base, bind, entries, locale);
  if (bind.type === 'compare') return compareCard(base, bind, entries, locale);
  const entry = entries.get(bind.evidenceId);
  if (!entry?.payload || typeof entry.payload !== 'object' || entry.payload.tool !== entry.tool) return null;
  if (bind.type === 'entity') return entityCard(base, bind, entry, budget, locale);
  if (budget < 1) return null;
  if (bind.type === 'entities') return collectionCard(base, bind, entry, budget, locale);
  if (bind.type === 'tasks' && bind.field) {
    if (bind.field === 'returnedCount') return searchCard(bind, entry, base, budget);
    const set = registeredSet(entry, bind.field, bind.count);
    return set ? taskCollection(base, set, bind.count, bind, budget) : null;
  }
  if (bind.type === 'tasks' && Array.isArray(bind.fields)) {
    const set = unionSet(entry, bind.fields, bind.count);
    return set ? taskCollection(base, set, bind.count, bind, budget) : null;
  }
  if (bind.type === 'tasks' && bind.predicate) {
    const rows = predicateRows(entry, bind.predicate, bind.count);
    return rows ? taskCollection(base, rows, bind.count, bind, budget) : null;
  }
  if (bind.type === 'tasks' && bind.taskIds) {
    const rows = explicitRows(entry, bind.taskIds, bind.count);
    return rows ? taskCollection(base, rows, bind.count, bind, budget) : null;
  }
  return searchCard(bind, entry, base, budget);
}

function searchCard(bind, entry, base, budget = EVIDENCE_CARD_LIMITS.maxItemsPerCard) {
  const payload = entry?.payload;
  if (!payload || typeof payload !== 'object' || entry.tool !== 'rota_task_search' || payload.tool !== 'rota_task_search') return null;
  const rows = payload.data?.tasks;
  if (!Array.isArray(rows) || !rows.length) return null;
  if (bind.type === 'tasks') {
    const { count } = bind;
    if (!Number.isSafeInteger(count) || count < 1 || rows.length > count) return null;
    if (bind.field === 'returnedCount') {
      if (payload.returnedCount !== count || rows.length !== count) return null;
    } else if (payload.totalCount !== count && !(payload.complete === true && payload.truncated !== true && rows.length === count)) return null;
    const projected = rows.slice(0, Math.min(budget, EVIDENCE_CARD_LIMITS.maxItemsPerCard)).map((row) => projectTask(row, entry.cardAssignments?.get(row?.taskId)));
    if (!projected.length || projected.some((row) => !row)) return null;
    const items = projected.map((row) => row.item);
    if (new Set(items.map((item) => item.id)).size !== items.length) return null;
    const title = cleanText(bind.title) || 'Görevler';
    const breakdown = taskBreakdown(items, count);
    return { ...base, kind: 'tasks', title, tone: bind.tone || 'neutral', total: count, items, ...distinctPeople(projected),
      unassigned: items.filter((item) => item.assignment === 'unassigned').length, undisclosed: items.filter((item) => item.assignment === 'undisclosed').length,
      ...(breakdown ? { breakdown } : {}) };
  }
  if (bind.type === 'task') {
    const taskId = canonicalActualId(bind.taskId);
    const matches = taskId ? rows.filter((row) => canonicalActualId(row?.taskId) === taskId) : [];
    if (matches.length !== 1) return null;
    const projected = projectTask(matches[0], entry.cardAssignments?.get(taskId));
    if (!projected) return null;
    return { ...base, kind: 'task', title: projected.item.title, tone: taskTone(projected.item), total: 1, items: [projected.item], ...distinctPeople([projected]),
      unassigned: projected.item.assignment === 'unassigned' ? 1 : 0, undisclosed: projected.item.assignment === 'undisclosed' ? 1 : 0 };
  }
  return null;
}

/** Kartın kimliği bağın anlamıdır (tür + kanıt + nüfus): aynı nüfusu söyleyen iki ifade aynı kartı paylaşır. */
function bindKey(bind) {
  if (bind.type === 'task') return `task:${bind.evidenceId}:${canonicalActualId(bind.taskId)}`;
  if (bind.type === 'tasks') return `tasks:${bind.evidenceId}:${bind.field || (bind.fields || []).join('+')}:${bind.taskIds ? bind.taskIds.join(',') : ''}:${bind.predicate || ''}:${bind.count}`;
  if (bind.type === 'entity') return `entity:${bind.evidenceId}:${bind.row}`;
  if (bind.type === 'entities') return `entities:${bind.evidenceId}:${(bind.rows || []).join(',')}`;
  const operand = (item) => `${item?.evidenceId}:${item?.field || (item?.taskIds || []).join(',')}:${item?.value}`;
  if (bind.type === 'calc') return `calc:${operand(bind.numerator)}/${operand(bind.denominator)}:${bind.shown}:${bind.rule}`;
  if (bind.type === 'compare') return `compare:${(bind.items || []).map(operand).join('|')}:${bind.rate ?? ''}`;
  return null;
}

/** Kalıcı kanıtta bulunmayan görev önizlemelerinin yalnızca sunucuda tutulan teslim gereksinimleri. */
function previewRequirements(card, entry) {
  return (card.items || []).flatMap((item) => {
    const row = entry?.cardPopulation?.rows.get(item.id);
    if (!row) return [];
    const assignees = (row.assignees || []).filter(person => person.identityHidden !== true);
    return [{
      taskId: item.id,
      projectId: canonicalActualId(row.project?.projectId),
      assignees: assignees.map(({ sicil }) => sicil),
      needsIdentityBase: item.assignment === 'unassigned',
      needsOwnAssignment: item.hiddenAssignees > 0
    }];
  });
}

/**
 * Kart tanımlayıcısı. `finalText` teslim edilen (kalıcılaştırılan) metindir; işaretsiz düzen metni onun başı olmalıdır
 * (sonraki adımlar yalnızca sona ekler). Her bağ son metnin çözümünde yeniden doğrulanır.
 * @returns {{ descriptor: object, evidenceIds: string[], requirements: Map } | null}
 */
export function buildEvidenceCards({ evidenceBindings, finalText, entries = [], summaries = [], citedIds = [], locale = 'tr' }) {
  if (!evidenceBindings || typeof finalText !== 'string' || !finalText.startsWith(evidenceBindings.text.trimEnd())) return null;
  const finalStrong = strongTexts(finalText);
  const cited = new Set(citedIds);
  const entryById = new Map(entries.filter((entry) => cited.has(entry.id)).map((entry) => [entry.id, entry]));
  const summaryById = new Map(summaries.filter((summary) => cited.has(summary?.id)).map((summary) => [summary.id, summary]));
  const candidates = new Map();
  const anchors = [];
  const seen = new Set();
  const rejected = new Set();
  for (const anchor of evidenceBindings.anchors) {
    if (anchors.length >= EVIDENCE_CARD_LIMITS.maxAnchors) break;
    const bind = evidenceBindings.bindings[anchor.key - 1];
    if (!bind || typeof bind !== 'object' || finalStrong[anchor.strong] !== anchor.text || seen.has(anchor.strong)
      || !anchorMatchesPercentage(bind, anchor.text, locale)) continue;
    const key = bindKey(bind);
    if (!key || rejected.has(key)) continue;
    let candidate = candidates.get(key);
    if (!candidate) {
      if (candidates.size >= EVIDENCE_CARD_LIMITS.maxCards) continue;
      const id = `c${candidates.size + 1}`;
      const card = cardFor(bind, entryById, summaryById, locale);
      const valid = card && normalizeEvidenceCards({ v: EVIDENCE_CARD_VERSION, cards: [{ id, ...card }],
        anchors: [{ strong: anchor.strong, text: anchor.text, card: id }] });
      if (!valid) { rejected.add(key); continue; }
      candidate = { id, bind, card, rows: card.items?.length ?? card.rows?.length ?? 0, allotted: 0 };
      candidates.set(key, candidate);
    }
    seen.add(anchor.strong);
    anchors.push({ strong: anchor.strong, text: anchor.text, card: candidate.id });
  }
  if (!anchors.length) return null;
  // Beş satırlık önizleme hakkı önce dağıtılır. Daha kısa kartların kullanmadığı hak sonraki turlarda paylaşılır.
  const rowBearing = [...candidates.values()].filter(candidate => candidate.rows > 0);
  let remaining = EVIDENCE_CARD_LIMITS.maxTotalItems;
  for (let offset = 0; offset < EVIDENCE_CARD_LIMITS.maxItemsPerCard && remaining > 0; offset += 1) {
    for (const candidate of rowBearing) {
      if (remaining === 0) break;
      if (candidate.rows <= offset) continue;
      candidate.allotted += 1;
      remaining -= 1;
    }
  }
  const cardEvidence = new Map();
  const cards = [...candidates.values()].map(({ id, bind, card, rows, allotted }) => {
    cardEvidence.set(id, bindEvidence(bind));
    return { id, ...(allotted === rows ? card : cardFor(bind, entryById, summaryById, locale, allotted)) };
  });
  // Boyut bütçesi: sondaki kartlar (ve bağları) düşer; yanıt metni değişmez.
  let descriptor = { v: EVIDENCE_CARD_VERSION, cards, anchors };
  while (descriptor.cards.length && JSON.stringify(descriptor).length > EVIDENCE_CARD_LIMITS.maxPayloadChars) {
    const dropped = descriptor.cards.at(-1).id;
    descriptor = { ...descriptor, cards: descriptor.cards.slice(0, -1), anchors: descriptor.anchors.filter((anchor) => anchor.card !== dropped) };
  }
  // Sunucu da tarayıcının katı doğrulamasından geçmeyen tanımlayıcıyı göndermez.
  const normalized = descriptor.cards.length ? normalizeEvidenceCards(descriptor) : null;
  if (!normalized) return null;
  // Kanıt bağımlılıkları yalnızca bütçe kırpmasından sonra kalan kartlardan türetilir.
  const evidenceIds = [...new Set(normalized.cards.flatMap((card) => cardEvidence.get(card.id) || []).filter(Boolean))];
  const requirements = new Map(normalized.cards.map((card) => {
    const ids = cardEvidence.get(card.id);
    return [card.id, { evidenceIds: ids, previews: ids.flatMap(id => previewRequirements(card, entryById.get(id))) }];
  }));
  return { descriptor: normalized, evidenceIds, requirements };
}

// Geçmişe kart ya da önizleme satırı yazılmaz. Yalnız doğrulanmış bağların konumu ve
// tüm kaynakları saklanır. Metin değiştiğinde aynı sıradaki farklı iddiaya bağ kurulmaz.
const textFingerprint = (text, positions) => createHash('sha256').update(JSON.stringify([text, positions])).digest('hex');

export function sourcePositions(built, text) {
  if (!built) return null;
  const positions = built.descriptor.anchors.map(({ strong, card }) =>
    [strong, ...new Set(built.requirements.get(card).evidenceIds)]);
  return { digest: textFingerprint(text, positions), positions };
}

function sourceLink(item, labels) {
  const [index, ...ids] = item;
  const text = labels[index];
  if (!text || text.length > EVIDENCE_CARD_LIMITS.maxAnchorTextChars) return null;
  return { index, text, ids };
}

function sourceIds(summaries) {
  if (!Array.isArray(summaries) || !summaries.length) return null;
  const ids = new Set();
  for (const item of summaries) {
    const id = item?.id;
    if (typeof id !== 'string' || !isEvidenceId(id) || ids.has(id)) return null;
    ids.add(id);
  }
  return ids;
}

/** Yalnız yeniden yetkilendirilen yanıtta, o yanıtın kendi kaynak özetlerini göster. */
export function restoredSources(text, summaries, saved) {
  if (!Array.isArray(saved?.positions) || !saved.positions.length || saved.positions.length > EVIDENCE_CARD_LIMITS.maxAnchors) return null;
  if (typeof text !== 'string' || saved.digest !== textFingerprint(text, saved.positions)) return null;
  const known = sourceIds(summaries);
  if (!known) return null;
  // null: metin veya kaynak doğrulanamadı. Boş dizi: yalnız konumlar kullanılamıyor.
  for (const item of saved.positions) {
    if (!Array.isArray(item) || ![2, 3].includes(item.length)) return null;
    const [index, ...ids] = item;
    if (!Number.isSafeInteger(index) || index < 0 || index > 4000) return null;
    if (new Set(ids).size !== ids.length || !ids.every(id => known.has(id))) return null;
  }
  const labels = strongTexts(text);
  const links = new Map();
  for (const item of saved.positions) {
    const link = sourceLink(item, labels);
    if (!link || links.has(link.index)) return [];
    links.set(link.index, link);
  }
  return [...links.values()];
}
