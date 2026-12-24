import {
  defaultReportSectionHeading,
  isLegacyReportSectionOrder,
  nextCustomSectionId,
  normalizeReportSectionHeadingOverride,
  recommendReportApproach,
  REPORT_CANONICAL_NARRATIVE_SECTIONS,
  REPORT_CUSTOM_SECTION_ID,
  reportHeadingKey,
  reportReservedHeadingKeys,
  ReportStructureError,
  REPORT_STRUCTURE_CLOSING,
  REPORT_STRUCTURE_LIMITS,
  REPORT_STRUCTURE_OPENING,
  REPORT_STRUCTURE_OPTIONAL,
  resolveSectionMappingConflict,
  sectionMappingConflicts,
  validateReportStructure
} from '../../../../domain/ai/report/reportStructure.js';
import { REPORT_SECTION_ROLE_BY_ID, REPORT_SERVER_BLOCKS_BY_ROLE } from '../../../../domain/ai/report/reportComposition.js';
import { REPORT_SOURCE_NOTE_ID } from '../../../../domain/ai/report/reportSources.js';
import { studioPresentationComponents, studioSourceRequest, studioSourcesPending } from './studioModel.js';

/**
 * Bilgin Aşama 4I-E2 — Stüdyo rapor yapısı düzenleyicisinin saf durum işlevleri (istemci).
 *
 * Düzenleyici yapılandırmanın `yapi` katmanını ham girdi biçiminde tutar; doğrulama ve kanonik biçim her zaman
 * `validateStudioConfig` ile (önizlemede ve sunucuda aynı kurallarla) yapılır. Bu işlevler hiçbir zaman kaynağı
 * sessizce yeniden atamaz: bölüm kaldırma ya da kapatma yalnızca yöneticinin açık kararıyla uygulanır.
 */

export const STRUCTURE_DEFAULT = Object.freeze({ kip: 'akilli', yaklasim: null });

/** Yapılandırmanın ham yapı girdisi; yoksa varsayılan (akıllı, bugünkü yapı). */
export function structureInput(config) {
  const raw = config?.yapi;
  return raw && typeof raw === 'object' ? raw : STRUCTURE_DEFAULT;
}

function withStructure(config, next) {
  const clean = { kip: next.kip ?? 'akilli', yaklasim: next.yaklasim ?? null };
  if (Array.isArray(next.bolumler)) clean.bolumler = next.bolumler;
  if (Array.isArray(next.kaynak_esleme) && next.kaynak_esleme.length) clean.kaynak_esleme = next.kaynak_esleme;
  const legacy = clean.kip === 'akilli' && clean.yaklasim === null && !clean.bolumler && !clean.kaynak_esleme;
  const result = { ...config };
  if (legacy) delete result.yapi;
  else result.yapi = clean;
  return result;
}

/** Düzenlenen bölüm listesi (özel kipte açık liste; yoksa kurumsal sıra). */
export function structureSections(config) {
  const raw = structureInput(config);
  return Array.isArray(raw.bolumler) ? raw.bolumler : REPORT_CANONICAL_NARRATIVE_SECTIONS.map((kimlik) => ({ kimlik }));
}

/**
 * Arayüzde gösterilecek bölüm satırları: görünen başlık, varsayılan başlık, rol, konum kısıtları ve teknik başlık
 * çakışması (`cakisan`: aynı teknik anahtarı başka bir bölüm ya da sabit sunucu başlığı taşıyor). Çakışma anlamsal
 * değil, doğrulayıcıyla aynı NFC/küçük harf/boşluk anahtarıdır; yöneticiye çakışan her satırda gösterilir.
 */
export function structureRows(config, scopeType, structureHeadings) {
  const raw = structureInput(config);
  const closed = new Set(config?.yazim?.kapali_bolumler ?? []);
  const sections = structureSections(config);
  const rows = sections.map((section, index) => {
    const custom = REPORT_CUSTOM_SECTION_ID.test(section.kimlik);
    const fallback = custom ? '' : defaultReportSectionHeading(section.kimlik, { scopeType, approach: raw.yaklasim ?? null, ...structureHeadings });
    const fixed = section.kimlik === REPORT_STRUCTURE_OPENING || section.kimlik === REPORT_STRUCTURE_CLOSING;
    return {
      kimlik: section.kimlik,
      ozel: custom,
      baslik: typeof section.baslik === 'string' ? section.baslik : '',
      varsayilanBaslik: fallback,
      gorunenBaslik: (typeof section.baslik === 'string' && section.baslik.trim()) ? section.baslik.trim() : fallback,
      amac: typeof section.amac === 'string' ? section.amac : '',
      rol: custom ? (section.rol ?? 'ozel') : null,
      istegeBagli: REPORT_STRUCTURE_OPTIONAL.includes(section.kimlik),
      kapali: closed.has(section.kimlik),
      sabit: fixed,
      yukari: !fixed && index > 1,
      asagi: !fixed && index < sections.length - 2
    };
  });
  const normalizedHeadings = rows.map((row) => normalizeReportSectionHeadingOverride(row.baslik, row.varsayilanBaslik));
  const legacy = !raw.yaklasim && !(raw.kaynak_esleme ?? []).some(({ karar }) => karar !== 'otomatik')
    && isLegacyReportSectionOrder(rows.map(({ kimlik }, index) => ({ kimlik, baslik: normalizedHeadings[index].value })));
  const counts = new Map([...reportReservedHeadingKeys(structureHeadings?.serverHeadings)].map((key) => [key, 1]));
  const keys = rows.map((row, index) => (
    !legacy && row.gorunenBaslik && !(row.kapali && normalizedHeadings[index].value === null) ? reportHeadingKey(row.gorunenBaslik) : null
  ));
  for (const key of keys) if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
  return rows.map((row, index) => ({ ...row, cakisan: Boolean(keys[index] && counts.get(keys[index]) > 1) }));
}

/** Kapsam türünden önerilen yaklaşım (yalnızca öneri). */
export function structureRecommendation(scopeType) {
  return recommendReportApproach(scopeType);
}

export function setStructureApproach(config, yaklasim) {
  return withStructure(config, { ...structureInput(config), yaklasim });
}

/**
 * Kip değişimi. Akıllı kipe dönüş özel bölümleri, başlık ve sıra değişikliklerini ve bölüme atamaları kaldırır;
 * rapor dışı bırakılan kaynaklar korunur. Çağıran bu kaybı yöneticiye önceden sormalıdır (`modeChangeLoses`).
 */
export function setStructureMode(config, kip) {
  const raw = structureInput(config);
  if (kip === 'ozel') return withStructure(config, { ...raw, kip: 'ozel' });
  return withStructure(config, {
    kip: 'akilli',
    yaklasim: raw.yaklasim ?? null,
    kaynak_esleme: (raw.kaynak_esleme ?? []).filter((entry) => entry.karar === 'haric')
  });
}

/** Akıllı kipe geçince kaybolacak özelleştirmeler var mı? */
export function modeChangeLoses(config) {
  const raw = structureInput(config);
  if (raw.kip !== 'ozel') return false;
  const sections = raw.bolumler ?? [];
  const reordered = sections.length && sections.some((section, index) => section.kimlik !== REPORT_CANONICAL_NARRATIVE_SECTIONS[index]);
  const renamed = sections.some((section) => typeof section.baslik === 'string' && section.baslik.trim());
  const assigned = (raw.kaynak_esleme ?? []).some((entry) => entry.karar === 'ata');
  return Boolean(reordered || renamed || assigned || sections.length > REPORT_CANONICAL_NARRATIVE_SECTIONS.length);
}

function editSections(config, edit) {
  const raw = structureInput(config);
  const sections = structureSections(config).map((section) => ({ ...section }));
  return withStructure(config, { ...raw, kip: 'ozel', bolumler: edit(sections) });
}

export function renameStructureSection(config, sectionId, baslik) {
  return editSections(config, (sections) => sections.map((section) => {
    if (section.kimlik !== sectionId) return section;
    const next = { ...section };
    if (!section.kimlik.startsWith('ozel_') && !baslik.trim()) delete next.baslik;
    else next.baslik = baslik;
    return next;
  }));
}

export function setStructurePurpose(config, sectionId, amac) {
  return editSections(config, (sections) => sections.map((section) => {
    if (section.kimlik !== sectionId) return section;
    const next = { ...section };
    if (amac.trim()) next.amac = amac;
    else delete next.amac;
    return next;
  }));
}

export function setStructureRole(config, sectionId, rol) {
  return editSections(config, (sections) => sections.map((section) => (section.kimlik === sectionId ? { ...section, rol } : section)));
}

/** Bölümü bir adım taşır; açılış ilk, kapanış son konumda kalır. */
export function moveStructureSection(config, sectionId, delta) {
  return editSections(config, (sections) => {
    const index = sections.findIndex((section) => section.kimlik === sectionId);
    const target = index + delta;
    if (index <= 0 || index >= sections.length - 1 || target <= 0 || target >= sections.length - 1) return sections;
    const next = [...sections];
    [next[index], next[target]] = [next[target], next[index]];
    return next;
  });
}

/** Özel bölüm ekleme sınırı: 6 özel, toplam 12 anlatı bölümü. */
export function canAddCustomSection(config) {
  const sections = structureSections(config);
  return sections.length < REPORT_STRUCTURE_LIMITS.maxNarrativeSections && nextCustomSectionId(sections) !== null;
}

/**
 * Kapanıştan hemen önce yeni özel bölüm ekler. Başlık yöneticinin değiştirebileceği nötr ve benzersiz bir öneridir.
 *
 * @returns {{ config: object, kimlik: string|null }} Güncel yapılandırma ve eklenen bölüm kimliği.
 */
export function addCustomStructureSection(config, { rol = 'ozel', baslik = null, structureHeadings } = {}) {
  if (!canAddCustomSection(config)) return { config, kimlik: null };
  const sections = structureSections(config);
  const kimlik = nextCustomSectionId(sections);
  const used = reportReservedHeadingKeys(structureHeadings?.serverHeadings);
  for (const row of structureRows(config, config.istek?.kapsam?.tur, structureHeadings)) used.add(reportHeadingKey(row.gorunenBaslik));
  let title = baslik;
  for (let index = Number(kimlik.slice(5)); !title || used.has(reportHeadingKey(title)); index += 1) title = `Yeni Bölüm ${index}`;
  const next = editSections(config, (list) => [...list.slice(0, -1), { kimlik, baslik: title, rol }, list.at(-1)]);
  return { config: next, kimlik };
}

/** Bölüm kaldırılırsa ya da kapatılırsa karar gerektiren kaynak atamaları. */
export function structureSectionConflicts(config, sectionId) {
  return sectionMappingConflicts(structureInput(config).kaynak_esleme ?? [], sectionId);
}

function validResolution(config, sectionId, decision, conflicts) {
  if (conflicts.yalniz.length) {
    return decision === 'otomatik' || decision === 'haric'
      || structureRows(config).some((row) => row.kimlik === decision?.ata && row.kimlik !== sectionId && !row.kapali);
  }
  return !conflicts.paylasimli.length || decision === 'onayla' || decision === 'otomatik' || decision === 'haric';
}

function resolveMapping(config, sectionId, decision) {
  const raw = structureInput(config);
  return resolveSectionMappingConflict(raw.kaynak_esleme ?? [], sectionId, decision);
}

/**
 * Özel bölümü kaldırır. Yalnızca bu bölüme atanmış kaynaklar için yöneticinin kararı (`otomatik`, `haric` ya da
 * `{ ata: bolumKimligi }`) zorunludur; karar verilmezse ve çatışma varsa yapılandırma değişmez.
 */
export function removeCustomStructureSection(config, sectionId, decision = null) {
  const conflicts = structureSectionConflicts(config, sectionId);
  if (!REPORT_CUSTOM_SECTION_ID.test(sectionId) || !structureSections(config).some((section) => section.kimlik === sectionId)
    || !validResolution(config, sectionId, decision, conflicts)) return config;
  const mapping = resolveMapping(config, sectionId, decision);
  const next = editSections(config, (sections) => sections.filter((section) => section.kimlik !== sectionId));
  return withStructure(next, { ...structureInput(next), kaynak_esleme: mapping });
}

/** İsteğe bağlı bölümü açar ya da (kararla) kapatır; kapatma çatışmalı atamaları açık karara göre çözer. */
export function toggleOptionalSection(config, sectionId, open, decision = null) {
  if (!REPORT_STRUCTURE_OPTIONAL.includes(sectionId)) return config;
  const closed = new Set(config?.yazim?.kapali_bolumler ?? []);
  if (open) closed.delete(sectionId);
  else {
    const conflicts = structureSectionConflicts(config, sectionId);
    if (!validResolution(config, sectionId, decision, conflicts)) return config;
    if (conflicts.yalniz.length || conflicts.paylasimli.length) {
      config = withStructure(config, { ...structureInput(config), kaynak_esleme: resolveMapping(config, sectionId, decision) });
    }
    closed.add(sectionId);
  }
  return { ...config, yazim: { ...config.yazim, kapali_bolumler: [...closed] } };
}

/** Kaynağın güncel yerleşim kararı. */
export function sourceDecision(config, sourceId) {
  const entry = (structureInput(config).kaynak_esleme ?? []).find((item) => item.kaynak === sourceId);
  return entry ? { karar: entry.karar, bolumler: entry.bolumler ?? [] } : { karar: 'otomatik', bolumler: [] };
}

/**
 * Kaynak yerleşim kararını yazar. `ata` kararı özel kip gerektirir (kip gerekiyorsa özel kipe geçilir); bölümsüz
 * atama otomatik yerleşime dönüşmez, boş liste olarak kalır ve doğrulamada açıkça reddedilir.
 */
export function setSourceDecision(config, sourceId, karar, bolumler = []) {
  const raw = structureInput(config);
  const rest = (raw.kaynak_esleme ?? []).filter((entry) => entry.kaynak !== sourceId);
  const entry = karar === 'ata' ? { kaynak: sourceId, karar, bolumler: [...bolumler] } : karar === 'haric' ? { kaynak: sourceId, karar } : null;
  const kaynak_esleme = entry ? [...rest, entry] : rest;
  if (karar === 'ata' && raw.kip !== 'ozel') {
    const promoted = withStructure(config, { ...raw, kip: 'ozel' });
    return withStructure(promoted, { ...structureInput(promoted), kaynak_esleme });
  }
  return withStructure(config, { ...raw, kaynak_esleme });
}

/**
 * Kayıtlı kaynak yerleşim kararlarını yapıya aynen geri ekler (taslak yüklenirken yapı düzenlendiğinde). Güncel yapıda
 * kararı bulunan kaynağa dokunulmaz. Karar değiştirilmez: bölüme atama özel kip gerektirdiğinden gerekiyorsa özel kipe
 * geçilir; hedef bölüm güncel yapıda yoksa doğrulama bunu açıkça bildirir ve üretim engellenir, karar sessizce otomatik
 * yerleşime düşmez.
 */
export function withSourceMapping(config, mapping) {
  const raw = structureInput(config);
  const current = raw.kaynak_esleme ?? [];
  const added = mapping.filter((entry) => !current.some((item) => item.kaynak === entry.kaynak));
  if (!added.length) return config;
  const promoted = added.some((entry) => entry.karar === 'ata') && raw.kip !== 'ozel' ? withStructure(config, { ...raw, kip: 'ozel' }) : config;
  return withStructure(promoted, { ...structureInput(promoted), kaynak_esleme: [...current, ...added] });
}

/** Yeni özel bölümü kaynağın mevcut atama hedeflerine ekler. */
export function assignSourceToNewSection(config, sourceId, { rol = 'ozel', structureHeadings } = {}) {
  const promoted = structureInput(config).kip === 'ozel' ? config : setStructureMode(config, 'ozel');
  const added = addCustomStructureSection(promoted, { rol, structureHeadings });
  if (!added.kimlik) return { config, kimlik: null };
  const targets = sourceDecision(config, sourceId).bolumler ?? [];
  return { config: setSourceDecision(added.config, sourceId, 'ata', [...targets, added.kimlik]), kimlik: added.kimlik };
}

/** Yerleşimde anılan ama artık mevcut olmayan kaynaklar (silinmiş belge, boşaltılmış ek bilgi). */
export function staleSourceMappings(config, availableIds) {
  const available = new Set(availableIds);
  return (structureInput(config).kaynak_esleme ?? []).map((entry) => entry.kaynak).filter((id) => !available.has(id));
}

const FILE_TYPE_LABELS = Object.freeze({ docx: 'DOCX', pdf: 'PDF', xlsx: 'XLSX' });

/**
 * Yerleşim kararı verilebilecek kaynaklar: geçerli ek bilgi (Y0) ve kaynak oturumundaki belgeler. Belge adı yalnızca
 * bellekteki oturum görünümünden gelir; ad henüz doğrulanmadıysa nötr bir etiket kullanılır.
 */
export function structureSourceItems(sources, sourcesOpen) {
  const request = sourcesOpen ? studioSourceRequest(sources) : null;
  const documents = new Map((sources?.belgeOzetleri ?? []).map((document) => [document.kimlik, document]));
  return [
    ...(request?.ekBilgi ? [{ kimlik: REPORT_SOURCE_NOTE_ID, ad: 'Ek bilgi', tur: 'Not' }] : []),
    ...(request?.belgeKimlikleri ?? []).map((kimlik) => {
      const document = documents.get(kimlik);
      return { kimlik, ad: document?.ad ?? `Belge ${kimlik.slice(1)}`, tur: FILE_TYPE_LABELS[document?.dosyaTuru] ?? 'Belge' };
    })
  ];
}

/** Belge kararları oluşturuldukları oturuma bağlıdır; ek bilgi oturumdan bağımsızdır. */
export function structureSourceAvailability(config, sources, enabled, placementSession, now) {
  const verifying = enabled && studioSourcesPending(sources, now);
  const sourceItems = structureSourceItems(sources, enabled);
  const sameSession = placementSession !== null && placementSession === sources?.oturum;
  const available = sourceItems.filter(({ kimlik }) => kimlik === REPORT_SOURCE_NOTE_ID || sameSession);
  const availableIds = available.map(({ kimlik }) => kimlik);
  // Geçici biçim hatası kaynak satırını gizler, ancak yönetici düzeltirken mevcut karar yerinde kalır.
  if (enabled && sources?.ekBilgi?.trim()) availableIds.push(REPORT_SOURCE_NOTE_ID);
  const missing = staleSourceMappings(config, availableIds);
  const waitingForCleanup = !sameSession && missing.some((id) => id !== REPORT_SOURCE_NOTE_ID);
  return { sourceItems: waitingForCleanup ? available : sourceItems, staleIds: verifying ? [] : missing, verifying };
}

/** Yan özet için kaynak yerleşimi satırı; yerleşim kararı yoksa boş metin. */
export function structurePlacementSummary(config, availability) {
  const mapping = availableSourceMappings(config, availability);
  const assigned = mapping.filter((entry) => entry.karar === 'ata' && entry.bolumler?.length).length;
  const excluded = mapping.filter((entry) => entry.karar === 'haric').length;
  return [assigned ? `${assigned} kaynak bölüme atandı` : null, excluded ? `${excluded} kaynak rapor dışı` : null].filter(Boolean).join(' · ');
}

function availableSourceMappings(config, { sourceItems = [], staleIds = [], verifying = false } = {}) {
  const usableSources = new Set(sourceItems.map(({ kimlik }) => kimlik));
  return (structureInput(config).kaynak_esleme ?? []).filter(({ kaynak }) =>
    usableSources.has(kaynak) && !staleIds.includes(kaynak) && (!verifying || kaynak === REPORT_SOURCE_NOTE_ID));
}

/** Bölüm kimliğine göre ona atanmış kaynak kimlikleri. */
export function structureSectionAssignments(config, availability) {
  const assignments = new Map();
  for (const entry of availableSourceMappings(config, availability)) {
    if (entry?.karar !== 'ata' || !Array.isArray(entry.bolumler)) continue;
    for (const sectionId of entry.bolumler) assignments.set(sectionId, [...(assignments.get(sectionId) ?? []), entry.kaynak]);
  }
  return assignments;
}

/**
 * 4I-E3A — Yapılandır ekranındaki "Rapor planı": bölümlerin sırası, başlığı, durumu, atanmış kaynak sayısı ve
 * içerebilecekleri sunucu bileşenleri. Sıra ve başlık `structureRows`, atamalar `structureSectionAssignments`,
 * bileşenin hangi bölümde durduğu belge üreticisinin okuduğu `REPORT_SERVER_BLOCKS_BY_ROLE` tablosu ve görünürlük
 * `studioPresentationComponents` ile belirlenir; ikinci bir yerleşim kuralı yoktur. Plan bir söz değildir: isteğe
 * bağlı bölüm kanıt ya da atanmış kaynak yoksa yazılmaz (`kanit_varsa`), veriye bağlı bileşen veri yoksa oluşmaz.
 *
 * @returns {object[]} Belgenin sırasıyla anlatı ve sunucu bölümleri.
 */
export function structureReportPlan(config, scopeType, structureHeadings, { availability, structured } = {}) {
  const components = new Map(studioPresentationComponents(config, structureHeadings).map((item) => [item.kimlik, item]));
  const assignments = structureSectionAssignments(config, availability);
  const narrative = structureRows(config, scopeType, structureHeadings).map((row) => {
    const sources = row.kapali ? [] : assignments.get(row.kimlik) ?? [];
    const blocks = row.kapali ? [] : (REPORT_SERVER_BLOCKS_BY_ROLE[REPORT_SECTION_ROLE_BY_ID[row.kimlik]] ?? [])
      .map((content) => components.get(content)).filter((item) => item && item.durum !== 'yok');
    return Object.freeze({
      kimlik: row.kimlik,
      baslik: row.gorunenBaslik,
      ozel: row.ozel,
      sunucu: false,
      durum: row.kapali ? 'kapali' : row.istegeBagli && !sources.length ? 'kanit_varsa' : 'acik',
      kaynaklar: Object.freeze(sources),
      bilesenler: Object.freeze(blocks)
    });
  });
  const appendix = components.get('ek_a');
  const sections = [
    ...narrative,
    Object.freeze({ kimlik: 'kaynak_ve_yontem', baslik: 'Kaynak ve Yöntem Notu', ozel: false, sunucu: true, durum: 'acik', kaynaklar: Object.freeze([]),
      bilesenler: Object.freeze([components.get('kaynak_notu')]) }),
    Object.freeze({ kimlik: 'ekler', baslik: structureHeadings?.appendixHeading ?? 'Ekler', ozel: false, sunucu: true, durum: appendix.durum === 'yok' ? 'kapali' : 'kanit_varsa', kaynaklar: Object.freeze([]),
      bilesenler: Object.freeze(appendix.durum === 'yok' ? [] : [appendix]) })
  ];
  const order = structureHeadings?.sectionOrder;
  if (order) {
    if (structured === undefined) {
      try {
        structured = Boolean(validateReportStructure(config?.yapi, {
          scopeType, closedSections: config?.yazim?.kapali_bolumler, ...structureHeadings
        }));
      } catch (error) {
        if (!(error instanceof ReportStructureError)) throw error;
        structured = true;
      }
    }
    if (!structured) {
      const positions = new Map(order.map((id, index) => [id, index]));
      const position = (section) => positions.get(section.kimlik) ?? order.length;
      sections.sort((left, right) => position(left) - position(right));
    }
  }
  return Object.freeze(sections);
}

/**
 * Doğrulama hatasının yolu hangi bölüme ya da kaynağa ait? Hata iletisi yönetici metnini içermez; yalnızca konumu
 * gösterilir.
 *
 * @param {string|null|undefined} path - `$.yapi.bolumler[2].baslik:invalid` biçiminde yol.
 * @param {object} config - Ham yapılandırma.
 * @returns {{ bolum: string|null, kaynak: string|null }} Hedef bölüm ya da kaynak kimliği.
 */
export function structureErrorTarget(path, config) {
  const text = String(path ?? '');
  const section = /^\$\.yapi\.bolumler\[(\d+)\]/u.exec(text);
  const mapping = /^\$\.yapi\.kaynak_esleme\[(\d+)\]/u.exec(text);
  const raw = structureInput(config);
  return {
    bolum: section ? (structureSections(config)[Number(section[1])]?.kimlik ?? null) : null,
    kaynak: mapping ? (raw.kaynak_esleme?.[Number(mapping[1])]?.kaynak ?? null) : null,
    ...(section && text.slice(section[0].length).startsWith('.amac') ? { alan: 'amac' } : {})
  };
}

/** Mevcut olmayan kaynakların yerleşim kararlarını yöneticinin açık eylemiyle kaldırır. */
export function dropSourceMappings(config, ids) {
  const drop = new Set(ids);
  const raw = structureInput(config);
  return withStructure(config, { ...raw, kaynak_esleme: (raw.kaynak_esleme ?? []).filter((entry) => !drop.has(entry.kaynak)) });
}
