import { isIsoDay } from '../isoDay.js';
import { monthEnd, resolveWindow, shiftDay } from '../temporalWindow.js';
import {
  REPORT_COMPARISON_DIMENSIONS,
  REPORT_COMPARISON_MODES,
  REPORT_DETAIL_LEVELS,
  REPORT_EVIDENCE_CEILINGS,
  REPORT_FOCUS_OPTIONS,
  REPORT_NOTE_CONSENT,
  REPORT_PERIOD_TYPES,
  REPORT_SCOPE_TYPES,
  REPORT_TASK_FOCUS_LENSES,
  REPORT_TASK_PRIORITY_THRESHOLDS,
  ReportRequestError,
  validateExecutiveReportRequest
} from './reportRequest.js';
import {
  normalizeUntrustedShortText,
  REPORT_AUDIENCE_LABELS,
  REPORT_AUDIENCES,
  REPORT_EDITORIAL_DEFAULTS,
  REPORT_PROSE_STYLE_LABELS,
  REPORT_PROSE_STYLES,
  validateReportEditorial
} from './reportEditorial.js';
import { REPORT_CHART_SCALES } from './reportComponents.js';
import { ReportSectionPresentationError, validateSectionPresentation } from './reportSectionPresentation.js';
import { ReportStructureError, resolveReportStructure, validateReportStructure } from './reportStructure.js';

/**
 * Bilgin Aşama 4I-D — Yönetici Rapor Stüdyosu yapılandırma sözleşmesi (`4i-studyo-1`, saf).
 *
 * Stüdyo isteği dört ayrı katmanı taşır ve bunlar birbirine karışmaz:
 *   1. `istek` — 4I-A kanıt isteği (tür, dönem, yetkili kapsam, ayrıntı, odak, not rızası, karşılaştırma,
 *      anlatı görev seçimi). Kanıt paketi yalnızca bu katmandan kurulur.
 *   2. `yazim` — yazara giden editoryal tercihler ve kapatılan isteğe bağlı bölümler; kanıtı değiştirmez.
 *   3. `sunum` — kurumsal belgenin görsel tercihi, Ekler ve kapak varyantı; anlatıyı ve kanıtı değiştirmez.
 *   4. `kunye` — kapakta kullanıcıya ait başlık alanları (stil belgesinde `sahip: kullanici`).
 *   5. `yapi` (4I-E2, isteğe bağlı) — raporlama yaklaşımı, bölüm düzeni ve ek kaynak yerleşimi (`rapor-yapisi-1`).
 *      Verilmezse ya da bugünkü yapıyla eşdeğerse `null` olur ve üretim E1 davranışıyla birebir aynıdır. Yaklaşım
 *      yetki kapsamından bağımsızdır; kapsamı değiştirmez ve kapsamdan çıkarılmaz.
 *
 * Bu modül istemcide de çalışır (düğümle ilgili bağımlılığı yoktur). Yetki kararı vermez: yetkili kapsam
 * seçenekleri sunucudan gelir ve kapsam her istekte sunucuda yeniden çözülür.
 */

export const STUDIO_CONFIG_SCHEMA = '4i-studyo-1';
export const STUDIO_DRAFT_VIEW_SCHEMA = '4i-studyo-taslak-1';
export const STUDIO_OPTIONAL_SECTIONS = Object.freeze(['riskler', 'oncelikler']);
export const STUDIO_VISUAL_PREFERENCES = Object.freeze(['duzyazi_agirlikli', 'temel', 'ayrintili']);
export const STUDIO_COVER_VARIANTS = Object.freeze(['koyu', 'acik']);
/** Rapor yazarının kullanıcıya gösterilen seçenekleri; teknik model adı taşımaz. */
export const STUDIO_MODEL_CHOICES = Object.freeze(['hizli', 'dengeli', 'guclu']);
export const STUDIO_DEFAULT_MODEL = 'dengeli';
/** Kaynak ve Yöntem Notu'nun inceleme ve onay durumuna bağlı cümleleri. */
export function reportApprovalNote(approved, editedCount = 0, components = false, arranged = false) {
  const source = arranged
    ? 'Sayısal değerler ve grafik verileri sunucu tarafından yetkili Rota kayıtlarından hesaplanmıştır. Özgün bileşen metinleri Bilgin önerisidir; rapor düzeni, eklenen ölçüler ve değiştirilen başlıklar yöneticinin seçimidir. Anlatı metni yapay zekâ desteğiyle yazılmış'
    : components
      ? 'Sayısal değerler ve grafik verileri sunucu tarafından yetkili Rota kayıtlarından hesaplanmıştır. Bileşen metinleri, etiketleri ve düzeni Bilgin önerisidir. Anlatı metni yapay zekâ desteğiyle yazılmış'
      : 'Sayılar, tablolar ve grafikler sunucu tarafından yetkili kayıtlardan hesaplanmıştır; anlatı metni yapay zekâ desteğiyle yazılmış';
  if (!approved) return source + ' bir taslaktır ve yetkili yönetici incelemesi ve onayı olmadan kesinleşmiş değerlendirme sayılmaz.';
  const edited = editedCount ? ' ve ' + editedCount.toLocaleString('tr-TR') + ' bölümü yönetici tarafından düzenlenmiştir' : '';
  return source + 'tır' + edited + '. Rapor, hazırlayan yetkili yönetici tarafından incelenerek onaylanmıştır; onay, anlatıdaki her ifadenin bağımsız olarak doğrulandığı anlamına gelmez.';
}

/** Kayıtlar veri anından sonra değiştiğinde raporda ve Word belgesinde altı çizili yazılan not. */
export function reportRecordsChangedNote(dataTime, changed = true) {
  if (changed === null) return `Bu rapor ${dataTime} verileriyle yazılmıştır. Güncel kayıtlarla karşılaştırma tamamlanamadı.`;
  return `Bu rapor ${dataTime} verileriyle yazılmıştır. Kapsamdaki kayıtlar bu andan sonra değişmiştir.`;
}

export const STUDIO_TITLE_MAX_CHARS = 160;
export const STUDIO_SUBTITLE_MAX_CHARS = 200;

/** Ek görev tablosuna izin veren sunum ve ayrıntı birleşimleri. */
export function reportAppendixAvailable(gorseller, ayrinti) {
  return gorseller !== 'duzyazi_agirlikli' && (gorseller === 'ayrintili' || ayrinti === 'kapsamli');
}

export function studioPersonScopeName(name, ordinal) {
  return ordinal ? `${name} (eş ad ${ordinal})` : name;
}

/**
 * Ayrıntı düzeyinin kanıt önceliklendirmesine gerçek etkisi: anlatı için pakete alınabilecek en çok görev ve not.
 * Toplu ölçüler bu sınırdan etkilenmez; kısa raporda daha az ama daha önemli kanıt yazara gider.
 */
export const STUDIO_DETAIL_EVIDENCE_LIMITS = Object.freeze({
  kisa: Object.freeze({ maxSelectedTasks: 24, maxSelectedNotes: 16 }),
  standart: Object.freeze({ maxSelectedTasks: 45, maxSelectedNotes: 30 }),
  kapsamli: Object.freeze({
    maxEvidenceItems: REPORT_EVIDENCE_CEILINGS.maxEvidenceItems, maxSelectedTasks: REPORT_EVIDENCE_CEILINGS.maxSelectedTasks,
    maxSelectedNotes: REPORT_EVIDENCE_CEILINGS.maxSelectedNotes
  })
});

export const STUDIO_LABELS = Object.freeze({
  raporTuru: Object.freeze({ haftalik: 'Haftalık', aylik: 'Aylık', ozel: 'Özel dönem' }),
  kapsam: Object.freeze({
    kisi: 'Kişi', proje: 'Proje', projeler: 'Birden çok proje', ekip: 'Ekip', birim: 'Birim', mudurluk: 'Müdürlük', direktorluk: 'Direktörlük'
  }),
  ayrinti: Object.freeze({ kisa: 'Yönetici Özeti', standart: 'Standart', kapsamli: 'Kapsamlı' }),
  ayrintiAciklama: Object.freeze({
    kisa: 'Sonuç ve karar gerektiren konular; 1–2 sayfa.',
    standart: 'Bütün zorunlu bölümler; 2–3 sayfa.',
    kapsamli: 'Derin proje, iş ve risk anlatısı. Kapak ve ekler hariç yaklaşık 5–10 sayfa.'
  }),
  odak: Object.freeze({
    dengeli: 'Dengeli', basarilar: 'Başarı odaklı', riskler: 'Risk odaklı', stratejik_oncelikler: 'Stratejik öncelik odaklı'
  }),
  karsilastirma: Object.freeze({ yok: 'Karşılaştırma yok', onceki_donem: 'Önceki dönem', ozel_donem: 'Özel karşılaştırma dönemi' }),
  gorseller: Object.freeze({ duzyazi_agirlikli: 'Anlatı odaklı', temel: 'Dengeli', ayrintili: 'Veri zengin' }),
  gorsellerAciklama: Object.freeze({
    duzyazi_agirlikli: 'Gösterge kartı, tablo ve grafik yok; anlatı ve kaynak notu kalır.',
    temel: 'Gösterge kartları; veri uygunsa karşılaştırma tablosu ve en az bir grafik.',
    ayrintili: 'Gösterge kartları; veri uygunsa karşılaştırma tablosu ve en az dört grafik. Ekler’de görev tablosu.'
  }),
  grafikOlcusu: Object.freeze({ uyarlanir: 'Uyarlanır', normal: 'Normal', kompakt: 'Kompakt' }),
  grafikOlcusuAciklama: Object.freeze({
    uyarlanir: 'Az bilgi taşıyan grafik alçalır; uygun iki grafik yan yana gelir.',
    normal: 'Her grafik kendi satırında ve olağan boyutundadır.',
    kompakt: 'Grafikler daha dar ve alçaktır; uygun ikisi yan yana gelir.'
  }),
  karsilastirmaTablosu: Object.freeze({ proje: 'Projeler', birim: 'Birimler', oncelik: 'Öncelikler' }),
  kapak: Object.freeze({ koyu: 'Lacivert kapak', acik: 'Beyaz kapak' }),
  oncelik: Object.freeze({ tum: 'Tüm öncelikler', orta_ve_uzeri: 'Orta ve üzeri', yuksek_ve_uzeri: 'Yüksek ve üzeri', kritik: 'Yalnızca kritik' }),
  odaklar: Object.freeze({
    tamamlanan: 'Dönemde tamamlananlar', suren: 'Süren işler', geciken: 'Gecikenler', yaklasan: '7 gün içinde terminli', kilometre_tasi: 'Kilometre taşları'
  }),
  bolumler: Object.freeze({ riskler: 'Riskler, Engeller ve Bağımlılıklar', oncelikler: 'Önümüzdeki Dönem Öncelikleri' }),
  model: Object.freeze({ hizli: 'Hızlı', dengeli: 'Dengeli', guclu: 'Güçlü' }),
  modelAciklama: Object.freeze({
    hizli: 'Kısa sürede yazmaya öncelik verir.',
    dengeli: 'Süre ile derinliği dengeler.',
    guclu: 'Rapor yazımına ayrılan en güçlü model. Yazım uzun sürebilir.'
  }),
  hedefKitle: REPORT_AUDIENCE_LABELS,
  uslup: REPORT_PROSE_STYLE_LABELS
});

/** Yapılandırma doğrulama hatası: kararlı kod ve alan yolu taşır, kullanıcı metnini yansıtmaz. */
export class StudioConfigError extends Error {
  constructor(code, message, details = []) {
    super(message);
    this.name = 'StudioConfigError';
    this.code = code;
    this.details = Object.freeze([...details]);
  }
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function rejectUnknown(obj, allowed, path) {
  const unknown = Object.keys(obj).filter((key) => !allowed.includes(key));
  if (unknown.length) {
    throw new StudioConfigError('STUDIO_UNKNOWN_FIELD', 'Stüdyo yapılandırmasında desteklenmeyen alan bulundu.', unknown.map(() => `${path}:unsupported`));
  }
}

function enumValue(value, allowed, fallback, path) {
  const resolved = value === undefined ? fallback : value;
  if (typeof resolved !== 'string' || !allowed.includes(resolved)) {
    throw new StudioConfigError('STUDIO_INVALID_OPTION', 'Stüdyo seçeneği desteklenmiyor.', [`${path}:invalid`]);
  }
  return resolved;
}

const REQUEST_FIELDS = ['rapor_turu', 'donem', 'kapsam', 'ayrinti', 'odak', 'notlar', 'karsilastirma', 'karsilastirma_donemi', 'gorev_secimi'];

/**
 * Stüdyo isteğini doğrular ve dört katmanlı kanonik yapılandırmaya çevirir. 4I-A isteği aynı doğrulayıcıdan
 * (`validateExecutiveReportRequest`) geçer; dönem, karşılaştırma ve rıza kuralları burada yinelenmez.
 *
 * @param {object} input - Ham Stüdyo isteği.
 * @param {{ now?: Date, today?: string|null }} [options] - Türkiye iş günü bağlamı.
 * @returns {{ sema: string, istekGirdisi: object, istek: object, yazim: object, sunum: object, kunye: object, yapi: object|null }} Kanonik yapılandırma.
 */
export function validateStudioConfig(input, { now = undefined, today = null, structureHeadings } = {}) {
  if (!isPlainObject(input)) throw new StudioConfigError('STUDIO_INVALID', 'Stüdyo yapılandırması bir nesne olmalıdır.', ['$:object_required']);
  rejectUnknown(input, ['sema', 'istek', 'yazim', 'sunum', 'kunye', 'yapi'], '$');
  if (input.sema !== STUDIO_CONFIG_SCHEMA) throw new StudioConfigError('STUDIO_INVALID', 'Desteklenmeyen Stüdyo yapılandırma sürümü.', ['$.sema:invalid']);
  if (!isPlainObject(input.istek)) throw new StudioConfigError('STUDIO_INVALID', 'Rapor isteği eksik.', ['$.istek:object_required']);
  rejectUnknown(input.istek, REQUEST_FIELDS, '$.istek');
  // İstek girdisi sınırlı JSON kopyasıdır: yeniden doğrulamada (aynı veri anıyla kanıt yeniden kurulurken) aynen kullanılır.
  const istekGirdisi = JSON.parse(JSON.stringify(input.istek));
  const istek = validateExecutiveReportRequest(istekGirdisi, { now, today, studioTeamSelectors: true });

  const yazimRaw = input.yazim ?? {};
  if (!isPlainObject(yazimRaw)) throw new StudioConfigError('STUDIO_INVALID', 'Yazım tercihleri bir nesne olmalıdır.', ['$.yazim:object_required']);
  rejectUnknown(yazimRaw, ['kapali_bolumler', 'hedef_kitle', 'uslup', 'yonetici_istegi', 'model'], '$.yazim');
  const closed = yazimRaw.kapali_bolumler ?? [];
  if (!Array.isArray(closed) || closed.length > STUDIO_OPTIONAL_SECTIONS.length
    || Array.from(closed).some((id, index) => !Object.hasOwn(closed, index) || !STUDIO_OPTIONAL_SECTIONS.includes(id))
    || new Set(closed).size !== closed.length) {
    throw new StudioConfigError('STUDIO_INVALID_OPTION', 'Yalnızca isteğe bağlı bölümler kapatılabilir.', ['$.yazim.kapali_bolumler:invalid']);
  }
  const editorial = validateReportEditorial({
    hedef_kitle: yazimRaw.hedef_kitle,
    uslup: yazimRaw.uslup,
    yonetici_istegi: yazimRaw.yonetici_istegi
  });
  if (!editorial.ok) {
    throw new StudioConfigError('STUDIO_INVALID_OPTION', 'Editoryal tercih geçersiz.', [`$.yazim.${editorial.reason}:invalid`]);
  }
  const model = enumValue(yazimRaw.model === 'otomatik' ? 'guclu' : yazimRaw.model, STUDIO_MODEL_CHOICES, STUDIO_DEFAULT_MODEL, '$.yazim.model');

  const sunumRaw = input.sunum ?? {};
  if (!isPlainObject(sunumRaw)) throw new StudioConfigError('STUDIO_INVALID', 'Sunum tercihleri bir nesne olmalıdır.', ['$.sunum:object_required']);
  rejectUnknown(sunumRaw, ['gorseller', 'ekler', 'kapak', 'bilesenler', 'grafik_olcusu', 'karsilastirma_tablosu'], '$.sunum');
  const gorseller = enumValue(sunumRaw.gorseller, STUDIO_VISUAL_PREFERENCES, 'temel', '$.sunum.gorseller');
  const kapak = enumValue(sunumRaw.kapak, STUDIO_COVER_VARIANTS, 'koyu', '$.sunum.kapak');
  if (sunumRaw.ekler !== undefined && typeof sunumRaw.ekler !== 'boolean') {
    throw new StudioConfigError('STUDIO_INVALID_OPTION', 'Ekler tercihi açık/kapalı olmalıdır.', ['$.sunum.ekler:invalid']);
  }
  // Belge ölçeğindeki grafik ve tablo tercihleri. Yoklukları, bu seçenekler eklenmeden önce hazırlanan taslakların görünümünü korur.
  const scale = sunumRaw.grafik_olcusu === undefined ? null : enumValue(sunumRaw.grafik_olcusu, REPORT_CHART_SCALES, null, '$.sunum.grafik_olcusu');
  const compared = sunumRaw.karsilastirma_tablosu;
  if (compared !== undefined && (!Array.isArray(compared) || new Set(compared).size !== compared.length
    || Array.from(compared).some((key) => !REPORT_COMPARISON_DIMENSIONS.includes(key)))) {
    throw new StudioConfigError('STUDIO_INVALID_OPTION', 'Karşılaştırma tablosu seçimi geçersiz.', ['$.sunum.karsilastirma_tablosu:invalid']);
  }

  const kunyeRaw = input.kunye ?? {};
  if (!isPlainObject(kunyeRaw)) throw new StudioConfigError('STUDIO_INVALID', 'Kapak künyesi bir nesne olmalıdır.', ['$.kunye:object_required']);
  rejectUnknown(kunyeRaw, ['baslik', 'alt_baslik'], '$.kunye');
  const title = normalizeUntrustedShortText(kunyeRaw.baslik, STUDIO_TITLE_MAX_CHARS);
  const subtitle = normalizeUntrustedShortText(kunyeRaw.alt_baslik, STUDIO_SUBTITLE_MAX_CHARS);
  if (!title.ok) throw new StudioConfigError('STUDIO_INVALID_OPTION', 'Rapor başlığı geçersiz ya da çok uzun.', ['$.kunye.baslik:invalid']);
  if (!subtitle.ok) throw new StudioConfigError('STUDIO_INVALID_OPTION', 'Alt başlık geçersiz ya da çok uzun.', ['$.kunye.alt_baslik:invalid']);

  let yapi;
  try {
    yapi = validateReportStructure(input.yapi, { scopeType: istek.kapsam?.tur ?? null, closedSections: closed, ...structureHeadings, preserveCustomMode: sunumRaw.bilesenler !== undefined });
  } catch (error) {
    if (!(error instanceof ReportStructureError)) throw error;
    throw new StudioConfigError(`STUDIO_${error.code}`, error.message, [`${error.path}:invalid`]);
  }

  // 4I-E3B/C: `sunum.bilesenler` yalnızca verildiğinde bileşenli kompozisyonu (`4i-kompozisyon-3`) açar; yokluğu
  // bugünkü üretimi bayt düzeyinde korur. `bolumler` bölüm sunum tercihleridir (`bolum-sunumu-1`; boş = varsayılan).
  let components = null;
  if (sunumRaw.bilesenler !== undefined) {
    const raw = sunumRaw.bilesenler;
    if (!isPlainObject(raw)) throw new StudioConfigError('STUDIO_INVALID', 'Bileşen tercihleri bir nesne olmalıdır.', ['$.sunum.bilesenler:object_required']);
    rejectUnknown(raw, ['bolumler'], '$.sunum.bilesenler');
    let preferences;
    try {
      const resolved = resolveReportStructure(yapi, { scopeType: istek.kapsam?.tur ?? null, closedSections: closed, ...structureHeadings });
      preferences = validateSectionPresentation(raw.bolumler ?? [], { structure: { kip: yapi?.kip ?? 'akilli', bolumler: resolved.bolumler }, gorseller });
    } catch (error) {
      if (!(error instanceof ReportSectionPresentationError)) throw error;
      throw new StudioConfigError('STUDIO_PRESENTATION_INVALID', error.message, [`$.sunum.bilesenler.bolumler${String(error.path ?? '$').slice(1)}:invalid`]);
    }
    components = Object.freeze({ bolumler: preferences ?? Object.freeze([]) });
  }

  return Object.freeze({
    sema: STUDIO_CONFIG_SCHEMA,
    istekGirdisi: Object.freeze(istekGirdisi),
    istek,
    yazim: Object.freeze({ kapali_bolumler: Object.freeze([...closed]), editoryal: editorial.value, model }),
    sunum: Object.freeze({
      gorseller, kapak, ekler: sunumRaw.ekler !== false, ...(components ? { bilesenler: components } : {}), ...(scale ? { grafik_olcusu: scale } : {}),
      ...(compared ? { karsilastirma_tablosu: Object.freeze(REPORT_COMPARISON_DIMENSIONS.filter((key) => compared.includes(key))) } : {})
    }),
    kunye: Object.freeze({ ...(title.value ? { baslik: title.value } : {}), ...(subtitle.value ? { alt_baslik: subtitle.value } : {}) }),
    yapi
  });
}

/**
 * Doğrulama hatasını kullanıcıya gösterilebilir sade Türkçe iletiye çevirir (yetkili/korunan veri içermez).
 */
export function describeStudioConfigError(error) {
  if (error instanceof ReportRequestError || error instanceof StudioConfigError) return error.message;
  return 'Rapor yapılandırması doğrulanamadı.';
}

/** Varsayılan Stüdyo isteği: bu hafta, standart ayrıntı, dengeli odak ve model, notlar hariç, uyarlanır grafikler, proje karşılaştırması, lacivert kapak. */
export function defaultStudioConfig() {
  return {
    sema: STUDIO_CONFIG_SCHEMA,
    istek: { rapor_turu: 'haftalik', donem: 'this_week', kapsam: null, ayrinti: 'standart', odak: 'dengeli', notlar: 'haric', karsilastirma: 'yok' },
    yazim: { kapali_bolumler: [], hedef_kitle: REPORT_EDITORIAL_DEFAULTS.hedef_kitle, uslup: REPORT_EDITORIAL_DEFAULTS.uslup, model: STUDIO_DEFAULT_MODEL },
    sunum: { gorseller: 'temel', ekler: true, kapak: 'koyu', grafik_olcusu: 'uyarlanir', karsilastirma_tablosu: ['proje'] },
    kunye: {}
  };
}

function quarterStart(day) {
  const month = Number(day.slice(5, 7));
  const startMonth = Math.floor((month - 1) / 3) * 3 + 1;
  return `${day.slice(0, 4)}-${String(startMonth).padStart(2, '0')}-01`;
}

/**
 * Dönem kısayolları: içinde bulunulan hafta, haftalık ve aylık kanonik türler ile önceki çeyrek ve önceki yıl için
 * doğrulanmış özel tarih aralıkları. Kısayollar yalnızca kolaylıktır; her biri yine 4I-A dönem kurallarıyla doğrulanır.
 * `this_week` adı çözülmeden taşınır: gece yarısı hafta değişirse seçim yeni haftaya geçer.
 *
 * @param {string} today - Türkiye iş günü (YYYY-AA-GG).
 * @returns {{ kimlik: string, etiket: string, rapor_turu: string, donem?: 'this_week' | { baslangic: string, bitis: string }, aralik: { baslangic: string, bitis: string } }[]} Kısayollar.
 */
export function studioPeriodShortcuts(today) {
  if (!isIsoDay(today)) return [];
  const thisWeek = resolveWindow('this_week', today);
  const lastWeek = resolveWindow('last_week', today);
  const lastMonth = resolveWindow('last_month', today);
  const quarterEnd = shiftDay(quarterStart(today), -1);
  const previousQuarter = { baslangic: quarterStart(quarterEnd), bitis: quarterEnd };
  const year = Number(today.slice(0, 4)) - 1;
  const previousYear = { baslangic: `${year}-01-01`, bitis: monthEnd(`${year}-12-01`) };
  return [
    { kimlik: 'bu_hafta', etiket: 'Bu hafta', rapor_turu: 'haftalik', donem: 'this_week', aralik: { baslangic: thisWeek.dateFrom, bitis: thisWeek.dateTo } },
    { kimlik: 'gecen_hafta', etiket: 'Geçen hafta', rapor_turu: 'haftalik', aralik: { baslangic: lastWeek.dateFrom, bitis: lastWeek.dateTo } },
    { kimlik: 'gecen_ay', etiket: 'Geçen ay', rapor_turu: 'aylik', aralik: { baslangic: lastMonth.dateFrom, bitis: lastMonth.dateTo } },
    { kimlik: 'onceki_ceyrek', etiket: 'Önceki çeyrek', rapor_turu: 'ozel', donem: previousQuarter, aralik: previousQuarter },
    { kimlik: 'onceki_yil', etiket: 'Önceki yıl', rapor_turu: 'ozel', donem: previousYear, aralik: previousYear }
  ];
}

/**
 * Hazır ayarlar: yalnızca mevcut doğrulanmış seçenekleri birlikte uygular; ayrı bir üretim hattı değildir ve
 * kullanıcı sonuçtaki her ayarı değiştirebilir. Kalıcı kişisel hazır ayar saklanmaz.
 */
export const STUDIO_PRESETS = Object.freeze([
  Object.freeze({
    kimlik: 'ust_yonetim_ozeti',
    etiket: 'Üst Yönetim Özeti',
    aciklama: 'Kısa, sonuç odaklı; yüksek öncelikli işler ayrıntılı anlatılır.',
    ayarlar: Object.freeze({
      istek: { ayrinti: 'kisa', odak: 'dengeli', gorev_secimi: { oncelik: 'yuksek_ve_uzeri', odaklar: [] } },
      yazim: { hedef_kitle: 'ust_yonetim', uslup: 'oz', kapali_bolumler: [] },
      sunum: { gorseller: 'temel', ekler: false }
    })
  }),
  Object.freeze({
    kimlik: 'aylik_faaliyet',
    etiket: 'Aylık Faaliyet Raporu',
    aciklama: 'Geçen ayın standart ve dengeli faaliyet anlatısı.',
    ayarlar: Object.freeze({
      istek: { rapor_turu: 'aylik', ayrinti: 'standart', odak: 'dengeli', gorev_secimi: null },
      yazim: { hedef_kitle: 'direktorluk_yonetimi', uslup: 'analitik', kapali_bolumler: [] },
      sunum: { gorseller: 'temel', ekler: true }
    })
  }),
  Object.freeze({
    kimlik: 'risk_oncelik',
    etiket: 'Risk ve Öncelik Değerlendirmesi',
    aciklama: 'Risk odaklı; geciken, yaklaşan ve kilometre taşı işleri öne çıkar.',
    ayarlar: Object.freeze({
      istek: { ayrinti: 'standart', odak: 'riskler', gorev_secimi: { oncelik: 'orta_ve_uzeri', odaklar: ['geciken', 'yaklasan', 'kilometre_tasi'] } },
      yazim: { hedef_kitle: 'proje_yonetimi', uslup: 'analitik', kapali_bolumler: [] },
      sunum: { gorseller: 'temel', ekler: false }
    })
  }),
  Object.freeze({
    kimlik: 'kapsamli_direktorluk',
    etiket: 'Kapsamlı Direktörlük Raporu',
    aciklama: 'Kapsamlı anlatı, veri zengin sunum ve görev eki.',
    ayarlar: Object.freeze({
      istek: { ayrinti: 'kapsamli', odak: 'dengeli', gorev_secimi: null },
      yazim: { hedef_kitle: 'direktorluk_yonetimi', uslup: 'resmi', kapali_bolumler: [] },
      sunum: { gorseller: 'ayrintili', ekler: true }
    })
  })
]);

/**
 * Hazır ayarı mevcut yapılandırmanın üzerine uygular. Kapsam, not rızası, kapak, künye ve etkin rapor
 * yapısındaki kapatma kararları korunur.
 */
export function studioPresetKeepsClosedSections(config, structureHeadings) {
  try {
    return Boolean(validateReportStructure(config.yapi, {
      scopeType: config.istek?.kapsam?.tur ?? null,
      closedSections: config.yazim?.kapali_bolumler,
      ...structureHeadings, preserveCustomMode: Boolean(config.sunum?.bilesenler && config.yazim?.kapali_bolumler?.length)
    }));
  } catch (error) {
    if (!(error instanceof ReportStructureError)) throw error;
    return true;
  }
}

export function applyStudioPreset(config, presetId, structureHeadings) {
  const preset = STUDIO_PRESETS.find((entry) => entry.kimlik === presetId);
  if (!preset) return config;
  const { istek: presetRequest, yazim, sunum } = structuredClone(preset.ayarlar);
  if (studioPresetKeepsClosedSections(config, structureHeadings)) delete yazim.kapali_bolumler;
  const nextRequest = { ...config.istek, ...presetRequest };
  if (presetRequest.gorev_secimi === null) delete nextRequest.gorev_secimi;
  // Dondurulmuş aylık taslak tarihleri yerine geçen ayın güncel aralığını seç.
  if (presetRequest.rapor_turu === 'aylik') {
    delete nextRequest.donem;
    if (nextRequest.karsilastirma === 'ozel_donem') {
      nextRequest.karsilastirma = 'yok';
      delete nextRequest.karsilastirma_donemi;
    }
  }
  return {
    ...config,
    istek: nextRequest,
    yazim: { ...config.yazim, ...yazim },
    sunum: { ...config.sunum, ...sunum }
  };
}

/** Seçenek listeleri (istemci için tek kaynak). */
export const STUDIO_OPTIONS = Object.freeze({
  raporTurleri: REPORT_PERIOD_TYPES,
  kapsamTurleri: REPORT_SCOPE_TYPES,
  ayrintilar: REPORT_DETAIL_LEVELS,
  odaklar: REPORT_FOCUS_OPTIONS,
  notlar: REPORT_NOTE_CONSENT,
  karsilastirmalar: REPORT_COMPARISON_MODES,
  oncelikEsikleri: REPORT_TASK_PRIORITY_THRESHOLDS,
  gorevOdaklari: REPORT_TASK_FOCUS_LENSES,
  hedefKitleler: REPORT_AUDIENCES,
  usluplar: REPORT_PROSE_STYLES,
  gorseller: STUDIO_VISUAL_PREFERENCES,
  grafikOlculeri: REPORT_CHART_SCALES,
  karsilastirmaBoyutlari: REPORT_COMPARISON_DIMENSIONS,
  kapaklar: STUDIO_COVER_VARIANTS,
  bolumler: STUDIO_OPTIONAL_SECTIONS
});
