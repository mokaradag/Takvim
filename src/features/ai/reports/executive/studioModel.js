import { applyStudioPreset, describeStudioConfigError, reportAppendixAvailable, STUDIO_DEFAULT_MODEL, STUDIO_LABELS, STUDIO_PRESETS, validateStudioConfig } from '../../../../domain/ai/report/reportStudioConfig.js';
import { richTextSectionKey } from '../../../../domain/ai/report/reportRichText.js';
import { normalizeReportSourceNote, reportSourceScopeKey, REPORT_SOURCE_LIMITS, REPORT_SOURCE_NOTE_ID } from '../../../../domain/ai/report/reportSources.js';
import { REPORT_APPROACH_LABELS, REPORT_STRUCTURE_MODE_LABELS, resolveReportStructure } from '../../../../domain/ai/report/reportStructure.js';
import { reportCompositionCaptions, staleCaptionMentions, reportComponentCapacity, REPORT_COMPONENT_MAX_PER_SECTION, REPORT_DATA_COMPONENT_TYPES, REPORT_MODEL_COMPONENT_TYPES } from '../../../../domain/ai/report/reportComponentComposition.js';
import { elapsedLabel } from '../../../../lib/elapsed.js';
import { appZoom } from '../../../../lib/zoom.js';

export const EMPTY_STUDIO_SOURCES = Object.freeze({ oturum: null, ekBilgi: '', belgeSayisi: 0, yukleniyor: false });

const NOTE_ERRORS = Object.freeze({
  uzunluk: `Ek bilgi en çok ${new Intl.NumberFormat('tr-TR').format(REPORT_SOURCE_LIMITS.maxNoteChars)} karakter olabilir. Metin kırpılmaz; lütfen kısaltın.`,
  karakter: 'Ek bilgide görünmez ya da desteklenmeyen karakterler var. Lütfen kaldırın.',
  bicim: 'Ek bilgi okunabilir metin içermelidir.'
});

export function studioSourceNoteError(text) {
  const result = normalizeReportSourceNote(text || null);
  return result.ok ? null : (NOTE_ERRORS[result.reason] ?? NOTE_ERRORS.bicim);
}

export function studioSourceSummaries(documents) {
  return documents.map(({ kimlik, ad, dosyaTuru, kapsam, kapsamSurumu }) => ({ kimlik, ad, dosyaTuru, ...(kapsamSurumu ? { kapsamSurumu } : {}), ...(kapsam ? { kapsamAnahtari: reportSourceScopeKey(kapsam) } : {}) }));
}

export function olderStudioSession(current, sessionId, documents) {
  return current.oturum === sessionId && current.belgeOzetleri?.some((item) => {
    const incoming = documents?.find(({ kimlik }) => kimlik === item.kimlik);
    return incoming && (incoming.kapsamSurumu ?? 0) < (item.kapsamSurumu ?? 0);
  });
}

// Kart ile üretim seçimi aynı doğrulanmış oturumdan çıkarılır.
export function studioSessionSelection(current, view) {
  const previous = view?.oturum === current.oturum ? current.sureSonu : null;
  const measuredNow = performance.now();
  const deadline = view ? Math.max(previous ?? 0, (view.measuredAt ?? measuredNow) + view.kalanMs) : null;
  return {
    gorunum: view,
    oturum: view?.oturum ?? null, belgeSayisi: view?.belgeler.length ?? 0, belgeKimlikleri: view?.belgeler.map(({ kimlik }) => kimlik) ?? [],
    // 4I-E2: kaynak yerleşimi için belge kimliği, adı ve türü (üretimde yalnızca kimlik ve beklenen kapsam gönderilir).
    belgeOzetleri: studioSourceSummaries(view?.belgeler ?? []),
    dogrulandi: !view || (!view.isleniyor && deadline > measuredNow), sureSonu: deadline
  };
}

export function studioSourceRequest(sources) {
  const note = normalizeReportSourceNote(sources?.ekBilgi || null);
  const ekBilgi = note.ok ? note.value : null;
  const oturum = sources?.oturum && sources.belgeSayisi > 0 ? sources.oturum : null;
  if (!ekBilgi && !oturum) return null;
  const belgeKimlikleri = sources?.belgeKimlikleri ?? [];
  const kapsamlar = sources?.belgeOzetleri && belgeKimlikleri.map((id) => sources.belgeOzetleri.find((item) => item.kimlik === id)?.kapsamAnahtari ?? null);
  return { ...(oturum ? { oturum, belgeKimlikleri, ...(kapsamlar ? { kapsamlar } : {}) } : {}), ...(ekBilgi ? { ekBilgi } : {}) };
}

/** Yalnızca taslağa bağlanan belgelerin sunucudan gelen kapsamlarını karşılaştırır. */
export function studioBoundScopeChanged(bound, summaries) {
  return (bound ?? []).some(({ kimlik, kapsamAnahtari, kapsamSurumu }) => {
    const current = summaries?.find((item) => item.kimlik === kimlik);
    return Boolean(current) && ((current.kapsamAnahtari ?? null) !== (kapsamAnahtari ?? null) || (current.kapsamSurumu ?? 0) !== (kapsamSurumu ?? 0));
  });
}

export function studioSourcesPending(sources, now) {
  return Boolean(sources?.yukleniyor || (sources?.oturum && (!sources.dogrulandi || sources.sureSonu <= now)));
}

/**
 * Seçili kaynaklar taslağın kaynak bağından farklı mı? 4I-E2: taslak üretilirken rapor dışı bırakılan kaynaklar
 * (`excluded`, taslağın yapı görünümündeki `haricKaynaklar`) bağa girmediği için karşılaştırmada yok sayılır;
 * hariç tutma yoksa davranış öncekiyle aynıdır.
 */
export function studioSourcesDiffer(sources, bound, submittedNote, excluded = [], placementSession = bound?.oturum) {
  const selected = studioSourceRequest(sources);
  if (placementSession && placementSession !== sources?.oturum && excluded.some((id) => id !== REPORT_SOURCE_NOTE_ID)) return true;
  const skip = new Set(excluded.filter((id) => id === REPORT_SOURCE_NOTE_ID || placementSession));
  if (!skip.has(REPORT_SOURCE_NOTE_ID)) {
    if (studioSourceNoteError(sources?.ekBilgi)) return true;
    if (submittedNote != null) {
      if (selected?.ekBilgi !== submittedNote) return true;
    } else if (bound?.ekBilgi || selected?.ekBilgi) return true;
  }
  // 4I-E4B: belgenin kapsamı taslaktakinden farklıysa (sayfa ya da hücre aralığı) rapor yeniden üretilmelidir.
  if (studioBoundScopeChanged(bound?.belgeler, sources?.belgeOzetleri)) return true;
  if (!skip.size) {
    if ((selected?.oturum ?? null) !== (bound?.oturum ?? null)) return true;
    return (bound?.belgeler ?? []).length !== (sources?.belgeSayisi ?? 0)
      || (bound?.belgeler ?? []).some(({ kimlik }) => !sources.belgeKimlikleri?.includes(kimlik));
  }
  const included = (selected?.belgeKimlikleri ?? []).filter((id) => !skip.has(id));
  if ((included.length ? selected.oturum : null) !== (bound?.oturum ?? null)) return true;
  return (bound?.belgeler ?? []).length !== included.length
    || (bound?.belgeler ?? []).some(({ kimlik }) => !included.includes(kimlik));
}

/**
 * Yönetici Rapor Stüdyosu arayüz modeli (saf; tarayıcı API'si kullanmaz).
 *
 * Aşama kullanılabilirliği, yapılandırma özeti, ön doğrulama ve biçimlendirme burada tutulur; böylece bileşenler
 * yalnızca sunum yapar ve kurallar sınanabilir kalır. Ön doğrulama yalnızca kullanıcıya erken geri bildirimdir:
 * asıl doğrulama ve yetki her zaman sunucudadır.
 */

export const STUDIO_STAGES = Object.freeze([
  Object.freeze({ kimlik: 'yapilandir', etiket: 'Yapılandır', aciklama: 'Kapsam ve tercihler' }),
  Object.freeze({ kimlik: 'olustur', etiket: 'Oluştur', aciklama: 'Kanıt ve anlatı' }),
  Object.freeze({ kimlik: 'duzenle', etiket: 'Düzenle', aciklama: 'Metin ve biçim' }),
  Object.freeze({ kimlik: 'incele', etiket: 'İncele ve Onayla', aciklama: 'İnsan incelemesi' }),
  Object.freeze({ kimlik: 'indir', etiket: 'İndir', aciklama: 'Kurumsal Word belgesi' })
]);

/** Kaynak belgelerin yöneticiye gösterilen tür adları. */
export const SOURCE_FILE_LABELS = Object.freeze({ docx: 'Word', pdf: 'PDF', xlsx: 'Excel' });

export const GENERATION_STAGES = Object.freeze([
  Object.freeze({ kimlik: 'yapilandirma', etiket: 'Yapılandırma doğrulanıyor', bitti: 'Yapılandırma doğrulandı' }),
  Object.freeze({ kimlik: 'kanit', etiket: 'Yetkili kanıtlar hazırlanıyor', bitti: 'Yetkili kanıtlar hazırlandı' }),
  Object.freeze({ kimlik: 'plan', etiket: 'Bölüm planı oluşturuluyor', bitti: 'Bölüm planı oluşturuldu' }),
  Object.freeze({ kimlik: 'yazim', etiket: 'Yönetici anlatısı yazılıyor', bitti: 'Yönetici anlatısı yazıldı' }),
  Object.freeze({ kimlik: 'taslak', etiket: 'Taslak hazırlanıyor', bitti: 'Taslak hazırlandı' })
]);

/**
 * Sunucunun bildirdiği evreyi üretimin göstergesine işler. Biten evrenin süresi sunucunun kendi saatindeki iki bildirimin
 * farkıdır; süren evrenin süresi tarayıcıda, bildirimin geldiği andan sayılır.
 */
export function recordGenerationStage(generation, { asama, durum, gecenMs }, at) {
  const previous = generation.times?.[asama];
  const time = durum === 'basladi' ? { at, from: gecenMs }
    : { ...previous, ms: Number.isFinite(gecenMs) && Number.isFinite(previous?.from) ? Math.max(0, gecenMs - previous.from) : null };
  // Uykuda duran tarayıcı saatini sunucunun ölçümüyle ileri taşı, gecikmiş bildirimde geri alma.
  const elapsed = Math.max(generationElapsed(generation, at), Number.isFinite(gecenMs) ? gecenMs : 0);
  return { ...generation, elapsed, receivedAt: at, stages: { ...generation.stages, [asama]: durum }, times: { ...generation.times, [asama]: time } };
}

export function generationElapsed(generation, now) {
  const { elapsed = 0, receivedAt = generation.startedAt } = generation;
  return elapsed + Math.max(0, now - receivedAt);
}

/** Üretim ekranının satırları: her evrenin adı, durumu ve ölçülen süresi. Ölçülmeyen süre boş kalır. */
export function generationSteps(generation, now) {
  return GENERATION_STAGES.map(({ kimlik, etiket, bitti }) => {
    const state = generation.stages?.[kimlik];
    const time = generation.times?.[kimlik];
    const status = state === 'tamamlandi' ? 'done' : state === 'basladi' ? 'active' : 'pending';
    return { id: kimlik, status, label: status === 'done' ? bitti : etiket,
      time: status === 'done' ? formatStageTime(time?.ms) : status === 'active' && time ? formatElapsed(now - time.at) : '' };
  });
}

function formatStageTime(ms) {
  if (!Number.isFinite(ms)) return '';
  return ms < 500 ? '1 sn’den kısa' : elapsedLabel(Math.round(ms / 1000) * 1000);
}

/**
 * Hangi aşamaya geçilebileceği: yapılandırma her zaman açık; düzenleme ve inceleme geçerli bir taslak ister;
 * indirme yalnızca sunucunun bildirdiği geçerli onayla açılır. Üretim sürerken yalnızca Oluştur görünür.
 */
export function stageAvailability({ draft = null, generating = false, blocked = false, readOnly = false, restoring = false } = {}) {
  const hasDraft = Boolean(draft) && !blocked && !restoring;
  return {
    yapilandir: !generating && !restoring,
    olustur: generating,
    duzenle: hasDraft && !generating,
    incele: hasDraft && !generating,
    indir: hasDraft && !generating && !readOnly && draft?.durum === 'onaylandi'
  };
}

function hasStudioEdits(draft) {
  return draft.duzen?.duzenlendi || draft.bolumler?.some((section) => section.duzenlendi)
    || (draft.belge && draft.ozgun && (studioPendingSections(draft.belge, draft.ozgun).size > 0
      || draft.belge.bolumler.some(({ kimlik }, index) => draft.ozgun.bolumler[index]?.kimlik !== kimlik)));
}

/**
 * Aşama göstergesinde tamamlanmış sayılan aşamalar. Üretim sürerken gösterge yeni raporundur: önceki taslağın
 * düzenleme ve inceleme işaretleri gösterilmez.
 */
export function completedStages({ draft = null, stage, invalid = null, generating = false }) {
  if (generating) return new Set(['yapilandir']);
  const done = new Set();
  if (draft) {
    done.add('yapilandir');
    done.add('olustur');
    if (hasStudioEdits(draft) || stage === 'incele' || stage === 'indir') done.add('duzenle');
    if (draft.durum === 'onaylandi') {
      done.add('duzenle');
      if (!invalid) done.add('incele');
    }
  }
  done.delete(stage);
  return done;
}

/** Taslak durumunun okunur etiketi ve tonu (yalnızca renge dayanmamak için metinle birlikte gösterilir). */
export function draftStatus({ draft, doc, savedDoc = draft?.belge, invalid = null, generating = false, dirtyConfig = false }) {
  if (generating) return { etiket: 'Oluşturuluyor', ton: 'bilgi' };
  if (invalid?.kind === 'expired') return { etiket: 'Süresi doldu', ton: 'uyari' };
  if (invalid?.pending) return { etiket: 'Doğrulanıyor', ton: 'bilgi' };
  if (invalid) return { etiket: 'Geçersiz', ton: 'hata' };
  if (!draft) return { etiket: 'Taslak yok', ton: 'notr' };
  if (doc && doc !== savedDoc) return { etiket: 'Kaydedilmemiş değişiklik', ton: 'uyari' };
  if (draft.durum === 'onaylandi') return { etiket: 'Onaylandı', ton: 'basari' };
  if (dirtyConfig) return { etiket: 'Yeniden oluşturma gerekir', ton: 'uyari' };
  const reviewable = new Set((doc ?? draft.belge)?.bolumler.filter((section) => section.bloklar.length).map((section) => section.kimlik));
  const reviewed = draft.bolumler.filter((section) => reviewable.has(section.kimlik) && section.incelendi).length;
  if (reviewed > 0) return { etiket: `İncelemede (${reviewed}/${reviewable.size})`, ton: 'bilgi' };
  if (hasStudioEdits(draft)) return { etiket: 'Düzenlendi', ton: 'bilgi' };
  return { etiket: 'Taslak', ton: 'notr' };
}

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().filter((key) => value[key] !== undefined && value[key] !== null && value[key] !== '')
      .map((key) => [key, stable(value[key])]));
  }
  return value;
}

/** Yeni raporun başlangıç modeli: varsayılan kurulumda açık değilse açık olan en güçlü seçenek (liste zayıftan güçlüye sıralıdır). */
export function startingStudioModel(choices = []) {
  return (choices.find(({ kimlik }) => kimlik === STUDIO_DEFAULT_MODEL) ?? choices.at(-1))?.kimlik ?? null;
}

/** İki yapılandırmanın üretimi etkileyen içerikte aynı olup olmadığı (boş alanlar yok sayılır). */
export function sameStudioConfig(left, right, { now = new Date(), structureHeadings } = {}) {
  if (!left || !right) return false;
  const canonical = (config) => {
    const normalized = preflightStudioConfig(config, { now, structureHeadings }).normalized;
    const editorial = normalized?.yazim ?? config.yazim;
    const yazim = { ...editorial, kapali_bolumler: [...(editorial?.kapali_bolumler ?? [])].sort() };
    // 4I-E2: yapı kanonik biçimiyle karşılaştırılır; bugünkü yapıyla eşdeğer yapı `null` sayılır.
    const yapi = normalized ? (normalized.yapi ?? null) : (config.yapi ?? null);
    return { ...config, istek: normalized?.istek ?? config.istek, yazim,
      sunum: normalized?.sunum ?? config.sunum, kunye: normalized?.kunye ?? config.kunye, yapi };
  };
  return JSON.stringify(stable(canonical(left))) === JSON.stringify(stable(canonical(right)));
}

/** Yapılandırmanın bütün ayarlarıyla eşleştiği hazır ayar; kullanıcı bir ayarını değiştirdiyse eşleşme kalmaz. */
export function activeStudioPreset(config, context) {
  return STUDIO_PRESETS.find(({ kimlik }) => sameStudioConfig(applyStudioPreset(config, kimlik, context?.structureHeadings), config, context))?.kimlik ?? null;
}

/**
 * İstemci ön doğrulaması: sunucuya gitmeden açık hata iletisi. Kapsam seçilmemişse ayrıca söylenir.
 *
 * @returns {{ ok: true, normalized: object } | { ok: false, message: string, field: string|null }} Sonuç.
 */
export function preflightStudioConfig(config, { now = new Date(), structureHeadings } = {}) {
  if (!config?.istek?.kapsam?.tur || !config.istek.kapsam.kimlikler?.length) {
    return { ok: false, message: 'Rapor kapsamını seçin.', field: 'kapsam' };
  }
  try {
    return { ok: true, normalized: validateStudioConfig(config, { now, structureHeadings }) };
  } catch (error) {
    const path = error?.details?.[0] ?? '';
    const field = path.startsWith('$.yapi') ? 'yapi' : /karsilastirma/u.test(path) ? 'karsilastirma' : /donem/u.test(path) ? 'donem' : /kapsam/u.test(path) ? 'kapsam' : /kunye/u.test(path) ? 'kunye' : null;
    return { ok: false, message: describeStudioConfigError(error), field, ...(field === 'yapi' ? { path: path.replace(/:invalid$/u, '') } : {}) };
  }
}

export function formatApprovalTime(timestamp) {
  return timestamp ? new Date(timestamp).toLocaleString('tr-TR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Istanbul' }) : '';
}

/** Onay günü (Word kapağındaki "Hazırlanma Tarihi" ile aynı biçim). */
export function formatApprovalDay(timestamp) {
  return timestamp ? new Date(timestamp).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Istanbul' }) : '';
}

export function findStudioScrollContainer(element) {
  let parent = element.parentElement;
  while (parent && !/^(auto|scroll)$/u.test(getComputedStyle(parent).overflowY)) parent = parent.parentElement;
  return parent;
}

export function revealStudioElement(element, { alignStart = false, behavior = 'instant' } = {}) {
  const scroller = findStudioScrollContainer(element);
  if (!scroller) return;
  const viewport = scroller.getBoundingClientRect();
  const target = element.getBoundingClientRect();
  const zoom = appZoom();
  const scrollPadding = parseFloat(getComputedStyle(scroller).scrollPaddingTop) || 0;
  const tabs = element.closest?.('.ers-side')?.querySelector('.ers-panel-tabs');
  const cover = tabs && !tabs.contains(element) && getComputedStyle(tabs).position === 'sticky'
    ? tabs.getBoundingClientRect().bottom : viewport.top;
  const visibleTop = Math.max(cover, viewport.top + scrollPadding * zoom);
  const topOffset = target.top - visibleTop;
  if (alignStart) {
    const margin = parseFloat(getComputedStyle(element).scrollMarginTop) || 0;
    const top = scroller.scrollTop + topOffset / zoom - margin;
    if (scroller.scrollTo) scroller.scrollTo({ top, behavior });
    else scroller.scrollTop = top;
    return;
  }
  const bar = element.closest?.('.ers-review')?.querySelector('.ers-review-bar');
  const bottom = bar && !bar.contains(element) && getComputedStyle(bar).position === 'sticky'
    ? Math.min(viewport.bottom, bar.getBoundingClientRect().top) : viewport.bottom;
  const bottomOffset = target.bottom - bottom;
  // Görünüm ölçüleri yakınlaştırılmış, scrollTop ise yerleşim pikselidir.
  if (topOffset < 0 || bottomOffset > 0) {
    const offset = topOffset < 0 ? topOffset : Math.min(topOffset, bottomOffset);
    scroller.scrollTop += offset / zoom;
  }
}

/** Yatay kaydırmalı Stüdyo şeridinde odaklanan ögeyi gerçek kırpma sınırları içinde görünür tutar. */
export function revealStudioHorizontal(element, container) {
  if (!element || !container || container.scrollWidth <= container.clientWidth) return;
  const viewport = container.getBoundingClientRect();
  const target = element.getBoundingClientRect();
  const zoom = appZoom();
  const leftOffset = target.left - viewport.left;
  const rightOffset = target.right - viewport.right;
  if (leftOffset < 0 || rightOffset > 0) {
    const offset = leftOffset < 0 ? leftOffset : Math.min(leftOffset, rightOffset);
    container.scrollLeft += offset / zoom;
  }
}

export function limitStudioText(text, max, fallback) {
  const normalized = text.normalize('NFC');
  const characters = Array.from(normalized);
  return characters.length <= max ? normalized : fallback === undefined ? characters.slice(0, max).join('') : fallback;
}

/** İçeriği, numarası veya gönderme hedefi değişen bölümler. Salt taşıma incelemeyi düşürmez. */
export function studioPendingSections(doc, savedDoc, composition = null, preview = null) {
  if (doc === savedDoc) return new Set();
  const savedSections = new Map((savedDoc?.bolumler ?? []).map((section) => [section.kimlik, section]));
  const pending = new Set(doc.bolumler.filter((section) => {
    const saved = savedSections.get(section.kimlik);
    const highlight = section.one_cikan_tespit?.normalize('NFC').trim() || null;
    return saved && richTextSectionKey(saved) !== richTextSectionKey({ ...section, one_cikan_tespit: highlight });
  }).map(({ kimlik }) => kimlik));
  if (!composition?.bolumler?.length || !savedDoc) return pending;
  const moved = doc.bolumler.some(({ kimlik }, index) => savedDoc.bolumler[index]?.kimlik !== kimlik);
  if (!moved && !preview) return pending;
  const before = reportCompositionCaptions(composition);
  if (!preview) {
    const sections = new Map(composition.bolumler.map(section => [section.kimlik, section]));
    const ordered = [];
    for (const { kimlik } of doc.bolumler) {
      if (sections.has(kimlik)) ordered.push(sections.get(kimlik));
      sections.delete(kimlik);
    }
    preview = reportCompositionCaptions({ bolumler: [...ordered, ...sections.values()] });
  }
  for (const id of staleCaptionMentions(doc.bolumler, before, preview, composition)) pending.add(id);
  return pending;
}

const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];

/** ISO gün aralığını Türkçe kısa biçime çevirir ("2–8 Kasım 2026"). */
export function formatDayRange(start, end) {
  const parse = (day) => (typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(day) ? { y: Number(day.slice(0, 4)), m: Number(day.slice(5, 7)), d: Number(day.slice(8, 10)) } : null);
  const a = parse(start);
  const b = parse(end);
  if (!a || !b) return '';
  if (a.y === b.y && a.m === b.m && a.d === b.d) return `${a.d} ${MONTHS[a.m - 1]} ${a.y}`;
  if (a.y === b.y && a.m === b.m) return `${a.d}–${b.d} ${MONTHS[b.m - 1]} ${b.y}`;
  if (a.y === b.y) return `${a.d} ${MONTHS[a.m - 1]} – ${b.d} ${MONTHS[b.m - 1]} ${b.y}`;
  return `${a.d} ${MONTHS[a.m - 1]} ${a.y} – ${b.d} ${MONTHS[b.m - 1]} ${b.y}`;
}

export function studioScopeLabel(choices, value) {
  const choice = choices.find((option) => option.deger === value);
  if (!choice) return value;
  if (choice.raporEtiketi) return choice.raporEtiketi;
  if (choices.some((option) => option !== choice && option.etiket === choice.etiket)) {
    return `${choice.etiket} (${choice.ust ?? value})`;
  }
  return choice.etiket;
}

/** Yapılandırmanın okunur özeti (seçenek etiketleri sunucu seçeneklerinden çözülür). */
/** 4I-E2 rapor yapısı özet satırı: yaklaşım, kip ve açık bölüm sayısı (doğrulanmış yapıdan). */
function structureSummary(normalized, config, scopeType, errorField) {
  const structure = normalized ? normalized.yapi : null;
  if (!structure) {
    if (normalized || !config?.yapi) return 'Mevcut kurumsal yapı';
    return errorField === 'yapi' ? 'Yapı tercihlerini denetleyin' : null;
  }
  const resolved = resolveReportStructure(structure, { scopeType, closedSections: normalized.yazim.kapali_bolumler });
  const open = resolved.bolumler.filter((section) => !section.kapali);
  const custom = open.filter((section) => section.ozel).length;
  return [
    structure.yaklasim ? REPORT_APPROACH_LABELS[structure.yaklasim] : 'Mevcut yaklaşım',
    REPORT_STRUCTURE_MODE_LABELS[structure.kip],
    `${open.length} açık bölüm tercihi${custom ? ` (${custom} özel)` : ''}`
  ].join(' · ');
}

export function summarizeStudioConfig(config, { options = null, normalized = null, period = normalized?.istek?.donem, errorField = null } = {}) {
  const request = config?.istek ?? {};
  const comparison = normalized?.istek?.karsilastirma_donemi;
  const scopeType = request.kapsam?.tur;
  const choices = options?.kapsam?.[scopeType] ?? [];
  const scopeLabels = (request.kapsam?.kimlikler ?? []).map((value) => studioScopeLabel(choices, value));
  const selection = request.gorev_secimi;
  const selectionParts = [];
  if (selection?.oncelik && selection.oncelik !== 'tum') selectionParts.push(STUDIO_LABELS.oncelik[selection.oncelik]);
  if (selection?.odaklar?.length) selectionParts.push(selection.odaklar.map((lens) => STUDIO_LABELS.odaklar[lens]).join(', '));
  const partialProject = choices.some((choice) => choice.erisim === 'kismi' && request.kapsam.kimlikler.includes(choice.deger));
  const appendix = appendixPresentation(normalized ?? config, options?.yapiBasliklari).ozet;
  return [
    { kimlik: 'tur', etiket: 'Rapor', deger: `${STUDIO_LABELS.raporTuru[request.rapor_turu] ?? '—'}${period ? ` · ${formatDayRange(period.baslangic, period.bitis)}` : ''}` },
    { kimlik: 'kapsam', etiket: 'Kapsam', deger: scopeType ? `${STUDIO_LABELS.kapsam[scopeType]}${scopeLabels.length ? `: ${scopeLabels.slice(0, 3).join(', ')}${scopeLabels.length > 3 ? ` +${scopeLabels.length - 3}` : ''}` : ''}${partialProject ? ' · Kısmi projelerde yalnızca görünür görevler' : ''}` : 'Seçilmedi' },
    { kimlik: 'ayrinti', etiket: 'Ayrıntı', deger: `${STUDIO_LABELS.ayrinti[request.ayrinti ?? 'standart']} · ${STUDIO_LABELS.odak[request.odak ?? 'dengeli']}` },
    { kimlik: 'secim', etiket: 'Anlatı görevleri', deger: selectionParts.length ? selectionParts.join(' · ') : 'Bütün yetkili görevler' },
    { kimlik: 'yapi', etiket: 'Rapor yapısı', deger: structureSummary(normalized, config, scopeType, errorField) },
    { kimlik: 'okur', etiket: 'Okur ve üslup', deger: `${STUDIO_LABELS.hedefKitle[config?.yazim?.hedef_kitle ?? 'ust_yonetim']} · ${STUDIO_LABELS.uslup[config?.yazim?.uslup ?? 'analitik']}` },
    { kimlik: 'notlar', etiket: 'Görev notları', deger: request.notlar === 'dahil' ? 'Dahil (rıza verildi)' : 'Hariç' },
    { kimlik: 'karsilastirma', etiket: 'Karşılaştırma', deger: STUDIO_LABELS.karsilastirma[request.karsilastirma ?? 'yok']
      + (comparison ? ` · ${formatDayRange(comparison.baslangic, comparison.bitis)}` : '') },
    { kimlik: 'sunum', etiket: 'Sunum', deger: `${STUDIO_LABELS.gorseller[config?.sunum?.gorseller ?? 'temel']} · ${STUDIO_LABELS.kapak[config?.sunum?.kapak ?? 'koyu']} · ${appendix}` }
  ];
}

/**
 * 4I-E3A: sunucunun belgeye koyduğu bileşenler ve seçili sunumda rapora girip girmeyecekleri. Durumlar yalnızca
 * yapılandırmadan türetilir: `dahil` her raporda, `kosullu` verinin varlığına bağlı (sunucu veri yoksa bileşeni
 * hiç oluşturmaz, sıfır göstermez), `yok` bu sunumda yer almaz. Sayı ya da içerik önizlemesi üretilmez.
 */
export const STUDIO_PRESENTATION_COMPONENTS = Object.freeze([
  Object.freeze({ kimlik: 'gosterge_kartlari', etiket: 'Gösterge kartları', kisa: 'Kartlar' }),
  Object.freeze({ kimlik: 'sekil_1', etiket: 'Şekil 1 · Termin grafiği', kisa: 'Şekil 1' }),
  Object.freeze({ kimlik: 'tablo_1', etiket: 'Tablo 1 · Proje tablosu', kisa: 'Tablo 1' }),
  Object.freeze({ kimlik: 'ek_a', etiket: 'Ek A · Görev tablosu', kisa: 'Ek A' }),
  Object.freeze({ kimlik: 'kaynak_notu', etiket: 'Kaynak ve yöntem notu', kisa: 'Kaynak notu' })
]);

const VISUALS_OFF = 'Anlatı odaklı sunumda yer almaz.';

export function appendixPresentation(config, structureHeadings, visuals = config?.sunum?.gorseller ?? 'temel') {
  const enabled = config?.sunum?.ekler !== false;
  const heading = structureHeadings?.appendixHeading;
  const fitsSelection = reportAppendixAvailable(visuals, config?.istek?.ayrinti ?? 'standart');
  const control = { uygulanabilir: fitsSelection && Boolean(heading), desteksizTercih: enabled && heading === null };
  if (!enabled) {
    return { ...control, durum: 'yok', aciklama: 'Ekler kapatıldı.', ozet: 'Ekler kapalı' };
  }
  if (!fitsSelection) {
    const aciklama = visuals === 'duzyazi_agirlikli' ? VISUALS_OFF : 'Veri zengin sunum ya da Kapsamlı ayrıntı gerekir.';
    return { ...control, durum: 'yok', aciklama, ozet: 'Ekler uygulanmaz' };
  }
  if (heading === null) {
    return { ...control, durum: 'yok', aciklama: 'Kurumsal şablon ekleri desteklemiyor.', ozet: 'Şablonda ek desteği yok' };
  }
  if (structureHeadings === undefined) {
    return { ...control, durum: 'yok', aciklama: 'Kurumsal şablon seçenekleri bekleniyor.', ozet: 'Ekler, uygun görev varsa · Şablon seçenekleri bekleniyor' };
  }
  if (!heading) {
    return { ...control, durum: 'yok', aciklama: 'Kurumsal şablonun ek desteği doğrulanamadı.', ozet: 'Ek desteği doğrulanamadı' };
  }
  return { ...control, durum: 'kosullu', aciklama: 'Kanıt paketinde ek tabloya uygun görev varsa.', ozet: 'Ekler, uygun görev varsa' };
}

export function studioPresentationComponents(config, structureHeadings) {
  const visuals = config?.sunum?.gorseller ?? 'temel';
  const on = visuals !== 'duzyazi_agirlikli';
  const scope = config?.istek?.kapsam;
  const singleProject = scope?.tur === 'proje' || (scope?.tur === 'projeler' && scope.kimlikler?.length === 1);
  const compared = config?.sunum?.karsilastirma_tablosu;
  const { durum, aciklama } = appendixPresentation(config, structureHeadings);
  const states = {
    gosterge_kartlari: !on ? { durum: 'yok', aciklama: VISUALS_OFF }
      : structureHeadings?.hasIndicatorCards === false ? { durum: 'yok', aciklama: 'Kurumsal stilde gösterge kartı tanımlı değil.' }
        : { durum: 'kosullu', aciklama: 'Değeri olan ölçüler için; değeri olmayan kart oluşturulmaz.' },
    sekil_1: !on ? { durum: 'yok', aciklama: VISUALS_OFF }
      : structureHeadings?.indicatorCardsCoverOpenTasks ? { durum: 'yok', aciklama: 'Stil açık, geciken ve yaklaşan görevleri kartlar için ayırır. Yalnızca değeri olan kartlar gösterilir ve aynı dağılım ayrıca çizilmez.' }
        : { durum: 'kosullu', aciklama: 'Açık görevlerin termin dağılımı en az iki grupta veri taşırsa.' },
    // Sunucu kapsamdaki her proje için tamamlanma ölçüsü üretir; dönemde görev tamamlanmayan proje 0 ile satır alır.
    tablo_1: !on ? { durum: 'yok', aciklama: VISUALS_OFF }
      : compared && !compared.length ? { durum: 'yok', aciklama: 'Karşılaştırma tablosu kapatıldı.' }
      : compared && !(singleProject && compared.every((value) => value === 'proje'))
        ? { durum: 'kosullu', aciklama: `${compared.map((value) => STUDIO_LABELS.karsilastirmaTablosu[value]).join(', ')}: en az iki satırı olan boyut yazılır.` }
      : singleProject ? { durum: 'yok', aciklama: 'Proje tablosu için kapsamda en az iki proje gerekir.' }
        : { durum: 'kosullu', aciklama: 'Kapsamda en az iki proje için dönem ölçüsü varsa; görev tamamlanmayan proje 0 ile yer alır.' },
    ek_a: { durum, aciklama },
    kaynak_notu: { durum: 'dahil', aciklama: 'Her raporda; dönemi, veri anını, kapsamı ve kaynakları açıklar.' }
  };
  return STUDIO_PRESENTATION_COMPONENTS.map((component) => {
    const etiket = component.kimlik === 'tablo_1' && compared ? 'Tablo 1 · Karşılaştırma tablosu' : component.etiket;
    const label = studioComponentsEnabled(config) && (component.kimlik === 'sekil_1' || component.kimlik === 'tablo_1')
      ? etiket.split(' · ')[1] : null;
    return Object.freeze({ ...component, etiket, ...(label ? { etiket: label, kisa: label } : {}), ...states[component.kimlik] });
  });
}

/** Kalan süreyi "42 dk" ya da "1 dk 05 sn" biçiminde verir. */
export function formatRemaining(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return 'süre doldu';
  const totalSeconds = Math.ceil(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes >= 5) return `${minutes} dk`;
  return `${minutes} dk ${String(seconds).padStart(2, '0')} sn`;
}

/** Geçen süre ("1:05"). */
export function formatElapsed(ms) {
  const totalSeconds = Math.max(0, Math.floor((ms || 0) / 1000));
  return `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, '0')}`;
}

/** Sunucu hata kodunun kullanıcıya dönük kısa açıklaması (korunan içerik içermez). */
export function studioErrorTitle(code, neden = null) {
  switch (code) {
    case 'STUDIO_DRAFT_EXPIRED': return 'Taslağın süresi doldu';
    case 'STUDIO_DRAFT_INVALIDATED': return 'Taslak geçersiz kılındı';
    case 'STUDIO_DRAFT_NOT_FOUND': return 'Taslak bulunamadı';
    case 'STUDIO_VERSION_CONFLICT': return 'Taslak başka bir pencerede değişti';
    case 'STUDIO_MODEL_UNAVAILABLE': return 'Seçilen model kullanılamıyor';
    case 'STUDIO_MODEL_REJECTED': return 'Seçilen model raporu kabul etmedi';
    case 'STUDIO_GENERATION_IN_PROGRESS': return 'Süren bir üretim var';
    case 'STUDIO_GENERATION_SCOPE_CHANGED': return neden === 'yetki' ? 'Yetki kapsamı değişti' : 'Seçilen kapsam değişti';
    case 'STUDIO_NOT_APPROVED': return 'Güncel onay yok';
    case 'STUDIO_CLAIMS_UNRESOLVED': return 'İşaretli ifadeler incelenmedi';
    case 'STUDIO_EVIDENCE_EMPTY': return 'Yeterli kanıt bulunamadı';
    case 'STUDIO_INVALID_CONFIG': return 'Yapılandırma geçersiz';
    case 'STUDIO_REFINEMENT_LIMIT': return 'Düzeltme sınırına ulaşıldı';
    case 'AI_TIMEOUT': return 'Model süre sınırında yanıt vermedi';
    case 'AI_BUSY':
    case 'AI_QUEUE_TIMEOUT': return 'Yapay zekâ hizmeti yoğun';
    case 'AI_PROVIDER_UNAVAILABLE': return 'Yapay zekâ hizmetine ulaşılamıyor';
    case 'AI_PROVIDER_RESPONSE_INVALID': return 'Model geçerli bir taslak üretemedi';
    case 'AUTHORIZATION_CHANGED': return 'Yetki kapsamı değişti';
    case 'STUDIO_SOURCES_TOO_LARGE': return 'Ek kaynaklar çok büyük';
    case 'STUDIO_SOURCES_INVALID': return 'Ek kaynaklar hazırlanamadı';
    case 'SOURCE_SELECTION_CHANGED': return 'Ek kaynaklar değişti';
    case 'SOURCE_MAPPING_UNKNOWN': return 'Kaynak yerleşimi güncel değil';
    case 'STUDIO_STRUCTURE_INVALID': return 'Rapor yapısı uyuşmuyor';
    case 'SOURCE_SESSION_EXPIRED':
    case 'SOURCE_SESSION_NOT_FOUND': return 'Ek kaynakların süresi doldu';
    case 'SOURCE_NOTE_INVALID': return 'Ek bilgi geçersiz';
    case 'SOURCE_BUSY': return 'Belge işleniyor';
    case 'SOURCES_DISABLED': return 'Ek kaynaklar etkin değil';
    default: return 'İşlem tamamlanamadı';
  }
}

/** Bölüm numarası ("01"). */
export function sectionNumber(index) {
  return String(index + 1).padStart(2, '0');
}

/** Sunucuya ait korumalı blokların hangi anlatı bölümünden sonra gösterileceği (kanonik şablon sırası). Gösterge kartları anlatıdan önce gelir. */
export const PROTECTED_BLOCK_AFTER = Object.freeze({
  one_cikan_gelismeler: 'sekil1',
  faaliyetler: 'tablo1'
});

// ------------------------------------------------------------------ 4I-E3B/C: akıllı bileşen tercihleri

const PRESENTATION_SERVER_SECTIONS = new Set(['kaynak_ve_yontem', 'ekler']);

/** Yapılandırmada akıllı bileşen önerisinin açık olup olmadığı (`sunum.bilesenler` varlığı). */
export function studioComponentsEnabled(config) {
  return Boolean(config?.sunum?.bilesenler);
}

/** Akıllı bileşen önerisini açar ya da kapatır; kapatma alanı tamamen kaldırır (bugünkü üretim). */
export function setStudioComponents(config, enabled) {
  const { bilesenler, ...rest } = config.sunum;
  if (!enabled) return bilesenler === undefined ? config : { ...config, sunum: rest };
  return bilesenler ? config : { ...config, sunum: { ...rest, bilesenler: { bolumler: [] } } };
}

/** Genel görsel sunuma göre bölümde seçilebilen model bileşen türleri (sözleşme sırası). */
export function studioComponentChoices(config, sectionId) {
  const prose = config?.sunum?.gorseller === 'duzyazi_agirlikli';
  return REPORT_MODEL_COMPONENT_TYPES.filter((type) => (!prose || !REPORT_DATA_COMPONENT_TYPES.includes(type))
    && reportComponentCapacity(sectionId, type, REPORT_COMPONENT_MAX_PER_SECTION[type]) > 0);
}

function openPresentationSections(config, structureHeadings) {
  if (config?.yapi?.kip !== 'ozel') return [];
  try {
    return resolveReportStructure(config.yapi, { scopeType: config.istek?.kapsam?.tur ?? null, closedSections: config.yazim?.kapali_bolumler ?? [], ...structureHeadings })
      .bolumler.filter((section) => !section.kapali && !PRESENTATION_SERVER_SECTIONS.has(section.kimlik));
  } catch {
    return null;
  }
}

/**
 * Özelleştirilmiş yapıda bölüm bazlı biçim seçimi: açık her anlatı bölümü için seçili türler. Tercih yoksa bütün
 * uygun türler seçilidir (varsayılan). Akıllı yapıda bölüm bazlı tercih yoktur (boş liste).
 */
export function studioComponentSections(config, structureHeadings) {
  const sections = openPresentationSections(config, structureHeadings) ?? [];
  const preferences = new Map((config?.sunum?.bilesenler?.bolumler ?? []).map((entry) => [entry.bolum, entry.bicimler]));
  return sections.map((section) => {
    const choices = studioComponentChoices(config, section.kimlik);
    const preference = preferences.get(section.kimlik);
    const selected = !preference || preference === 'tumu' ? choices : choices.filter((type) => preference.some((choice) => choice.tur === type));
    return { kimlik: section.kimlik, baslik: section.baslik || section.kimlik, secili: selected.some((type) => type !== 'alt_baslik') ? selected : [],
      varsayilan: !preference || preference === 'tumu' };
  });
}

/** Bölümde bir türü açar/kapatır. Diğer türlerin açık tercihleri ve tekrar sınırları korunur. */
export function toggleStudioComponent(config, sectionId, type) {
  const choices = studioComponentChoices(config, sectionId);
  const section = studioComponentSections(config).find((entry) => entry.kimlik === sectionId);
  if (!section || !choices.includes(type) || !studioComponentsEnabled(config)) return config;
  const preferences = config.sunum.bilesenler.bolumler;
  const previous = preferences.find((entry) => entry.bolum === sectionId)?.bicimler;
  const limits = new Map(Array.isArray(previous) ? previous.map(({ tur, en_cok }) => [tur, en_cok]) : []);
  const selected = new Set(section.varsayilan ? choices : limits.keys());
  if (selected.has(type)) selected.delete(type); else selected.add(type);
  const others = preferences.filter((entry) => entry.bolum !== sectionId);
  const bicimler = ['paragraf', ...choices.filter((choice) => selected.has(choice))]
    .map((tur) => ({ tur, en_cok: limits.get(tur) ?? REPORT_COMPONENT_MAX_PER_SECTION[tur] }));
  const atDefaults = bicimler.length === choices.length + 1
    && bicimler.every(({ tur, en_cok }) => en_cok === REPORT_COMPONENT_MAX_PER_SECTION[tur]);
  const entry = atDefaults ? [] : [{ bolum: sectionId, bicimler }];
  const order = studioComponentSections(config).map((item) => item.kimlik);
  const bolumler = [...others, ...entry].sort((left, right) => order.indexOf(left.bolum) - order.indexOf(right.bolum));
  return { ...config, sunum: { ...config.sunum, bilesenler: { bolumler } } };
}

/**
 * Yapı, kapalı bölüm ya da genel görsel sunum değiştiğinde artık geçerli olmayan bölüm tercihlerini ayıklar: kaldırılan
 * ya da kapatılan bölümün tercihi düşer, `Anlatı odaklı` sunumda veri türleri çıkar. Tercih başka bölüme devredilmez.
 * Yapı geçici olarak çözülemiyorsa yapılandırma değişmez (doğrulama hatası ayrıca gösterilir).
 */
export function reconcileStudioComponents(config) {
  const preferences = config?.sunum?.bilesenler?.bolumler;
  if (!Array.isArray(preferences) || !preferences.length) return config;
  const sections = openPresentationSections(config);
  if (sections === null) return config;
  const open = new Set(sections.map((section) => section.kimlik));
  const next = preferences.filter((entry) => open.has(entry.bolum)).map((entry) => {
    if (entry.bicimler === 'tumu') return entry;
    // Sabit blokların kapasitesi üretim planına aittir, kayıtlı tercihi değiştirmez.
    const choices = studioComponentChoices(config);
    const bicimler = entry.bicimler.filter(({ tur }) => tur === 'paragraf' || choices.includes(tur));
    return { ...entry, bicimler: bicimler.length ? bicimler : [{ tur: 'paragraf', en_cok: REPORT_COMPONENT_MAX_PER_SECTION.paragraf }] };
  });
  if (JSON.stringify(next) === JSON.stringify(preferences)) return config;
  return { ...config, sunum: { ...config.sunum, bilesenler: { bolumler: next } } };
}
