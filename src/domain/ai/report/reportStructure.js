import { normalizeUntrustedShortText } from './reportEditorial.js';

/**
 * Bilgin Aşama 4I-E2 — dinamik rapor yapısı ve kaynak yerleşimi sözleşmesi (`rapor-yapisi-1`; saf, istemci ve
 * sunucuda ortak).
 *
 * İlke: anlamsal zekâ modelin, yapısal güvence sunucunun, nihai karar yöneticinin sorumluluğundadır. Bu modül yalnızca
 * yapısal kararları doğrular: raporlama yaklaşımı (kapalı küme), bölüm kimliği, semantik rol, görünen başlık, sıra,
 * amaç, zorunluluk ve kaynak yerleşimi birbirinden ayrı alanlardır. Başlık ve amaç güvenilmez yönetici metnidir; sunucu
 * onları hiçbir karar için ayrıştırmaz (anahtar sözcük, ek ya da bölüm adı sınıflandırması yapılmaz), yalnızca Unicode
 * biçimini, uzunluğunu ve teknik eşdeğerlik (NFC + Türkçe küçük harf + boşluk daraltma) temelinde tekilliğini denetler.
 *
 * Yaklaşım, yetki kapsamından bağımsızdır: kapsamı genişletmez, daraltmaz ve kapsamdan çıkarılmaz. Doğrulanmış kapsam
 * türünden yalnızca bir öneri üretilebilir; yönetici öneriyi her zaman değiştirebilir. Türkçe birim adlarından öneri ya
 * da karar türetilmez.
 *
 * Yapı verilmezse ya da bugünkü yapıyla birebir eşdeğerse (`null`), rapor üretimi E1 davranışıyla bayt düzeyinde aynıdır.
 */

export const REPORT_STRUCTURE_VERSION = 'rapor-yapisi-1';
export const REPORT_APPROACHES = Object.freeze(['faaliyet', 'proje', 'program_portfoy', 'karma']);
export const REPORT_STRUCTURE_MODES = Object.freeze(['akilli', 'ozel']);
export const REPORT_SOURCE_DECISIONS = Object.freeze(['otomatik', 'ata', 'haric']);
export const REPORT_CUSTOM_SECTION_ROLES = Object.freeze(['faaliyet_ilerleme', 'ozel']);

export const REPORT_STRUCTURE_LIMITS = Object.freeze({
  maxCustomSections: 6,
  maxHeadingChars: 100,
  maxPurposeChars: 240,
  maxNarrativeSections: 12,
  maxSourceDecisions: 6
});

/** Kurumsal stildeki model anlatı bölümleri (stil belgesindeki sırayla). */
export const REPORT_CANONICAL_NARRATIVE_SECTIONS = Object.freeze([
  'yonetici_degerlendirmesi', 'one_cikan_gelismeler', 'faaliyetler', 'riskler', 'oncelikler', 'genel_sonuc'
]);
export const REPORT_STRUCTURE_OPENING = 'yonetici_degerlendirmesi';
export const REPORT_STRUCTURE_CLOSING = 'genel_sonuc';
export const REPORT_STRUCTURE_OPTIONAL = Object.freeze(['riskler', 'oncelikler']);
export const REPORT_CUSTOM_SECTION_ID = /^ozel_[1-6]$/u;

/** Kanonik bölüm → semantik rol (kompozisyon rolleriyle aynı adlar). */
export const REPORT_CANONICAL_ROLES = Object.freeze({
  yonetici_degerlendirmesi: 'yonetici_degerlendirmesi',
  one_cikan_gelismeler: 'one_cikan_gelismeler',
  faaliyetler: 'faaliyet_ilerleme',
  riskler: 'riskler',
  oncelikler: 'oncelikler',
  genel_sonuc: 'genel_sonuc'
});

/**
 * Kurumsal stil belgesindeki (`yapi.bolumler`) varsayılan başlıkların istemci kopyası. Tutarlılığı
 * sözleşme testiyle denetlenir; sunucu planı başlığı her zaman doğrulanmış stil belgesinden alır.
 */
export const REPORT_STRUCTURE_DEFAULT_HEADINGS = Object.freeze({
  yonetici_degerlendirmesi: 'Yönetici Değerlendirmesi',
  one_cikan_gelismeler: 'Dönemin Öne Çıkan Gelişmeleri',
  faaliyetler: 'Proje Faaliyetleri ve İlerleme',
  riskler: 'Riskler, Engeller ve Bağımlılıklar',
  oncelikler: 'Önümüzdeki Dönem Öncelikleri',
  genel_sonuc: 'Genel Sonuç ve Değerlendirme'
});
export const REPORT_STRUCTURE_PERSON_ACTIVITY_HEADING = 'Faaliyetler ve İlerleme';
/** Sunucu bölümlerinin sabit başlıkları: özel bölüm başlığı bunlarla teknik olarak eşdeğer olamaz. */
export const REPORT_RESERVED_HEADINGS = Object.freeze(['Ekler', 'Ek A. Kanıt paketindeki görevler', 'Kaynak ve Yöntem Notu']);

/** Özel bölüm ağırlıkları (sözcük bütçesi payı; toplam rapor bütçesi değişmez, yalnız paylaşım değişir). */
export const REPORT_CUSTOM_SECTION_WEIGHTS = Object.freeze({ faaliyet_ilerleme: 3, ozel: 2 });

export const REPORT_APPROACH_LABELS = Object.freeze({
  faaliyet: 'Faaliyet odaklı',
  proje: 'Proje odaklı',
  program_portfoy: 'Program ve portföy odaklı',
  karma: 'Karma'
});
export const REPORT_APPROACH_DESCRIPTIONS = Object.freeze({
  faaliyet: 'Sürekli faaliyetler, hizmet ve süreç çıktıları ana eksendir; projeler varsa bu faaliyetlerin parçası olarak anılır.',
  proje: 'İlerleme proje ve iş akışı düzeyinde; kilometre taşları, terminler ve teslimatlar ekseninde anlatılır.',
  program_portfoy: 'Projeler tek tek sıralanmaz; portföy genelinde ilerleme, denge, ortak riskler ve kaynak kullanımı değerlendirilir.',
  karma: 'Sürekli faaliyetler ve projeler birlikte, birbirinden ayırt edilerek anlatılır.'
});
export const REPORT_STRUCTURE_MODE_LABELS = Object.freeze({
  akilli: 'Akıllı rapor oluşturma',
  ozel: 'Özelleştirilmiş yapı'
});
export const REPORT_SOURCE_DECISION_LABELS = Object.freeze({
  otomatik: 'Otomatik yerleştir',
  ata: 'Bölüme ata',
  haric: 'Rapora dahil etme'
});
export const REPORT_CUSTOM_ROLE_LABELS = Object.freeze({
  faaliyet_ilerleme: 'Faaliyet bölümü',
  ozel: 'Konu bölümü'
});

/**
 * Yaklaşıma bağlı faaliyet bölümü başlığı. Faaliyet odaklı yaklaşımda başlık doğrulanmış kapsam türüne göre seçilir;
 * kapsamın Türkçe adı hiçbir zaman kullanılmaz.
 */
const APPROACH_ACTIVITY_HEADINGS = Object.freeze({
  faaliyet: Object.freeze({
    kisi: 'Faaliyetler ve İlerleme',
    proje: 'Faaliyetler ve İlerleme',
    projeler: 'Faaliyetler ve İlerleme',
    ekip: 'Ekip Faaliyetleri ve İlerleme',
    birim: 'Birim Faaliyetleri ve İlerleme',
    mudurluk: 'Müdürlük Faaliyetleri ve Performans',
    direktorluk: 'Direktörlük Faaliyetleri ve Performans'
  }),
  proje: 'Proje Faaliyetleri ve İlerleme',
  program_portfoy: 'Program ve Portföy Performansı',
  karma: 'Faaliyetler, Projeler ve Performans'
});

/** Yazara giden yaklaşım yönergeleri (sunucu metni; yönetici metni değildir). */
export const REPORT_APPROACH_GUIDANCE = Object.freeze({
  faaliyet: 'Rapor faaliyet odaklıdır: sürekli ve dönemsel faaliyetleri, hizmet ve süreç çıktılarını ve iş yükünü ana eksen al. Projeleri yalnızca kanıtta varsa ve bu faaliyetlerin parçası olarak an; kanıtta proje yapısı yoksa proje anlatısı kurma.',
  proje: 'Rapor proje odaklıdır: ilerlemeyi proje ve iş akışı düzeyinde, kilometre taşları, terminler ve teslimatlar ekseninde anlat.',
  program_portfoy: 'Rapor program ve portföy odaklıdır: projeleri tek tek sıralamak yerine portföy genelindeki ilerlemeyi, projeler arasındaki dengeyi, ortak riskleri ve kaynak kullanımını değerlendir; tek proje ayrıntısını yalnızca portföy sonucunu açıklıyorsa ver.',
  karma: 'Rapor karma yaklaşımlıdır: sürekli faaliyetleri ve projeleri birlikte ama birbirinden ayırt ederek anlat; faaliyetleri hizmet ve süreç çıktılarıyla, projeleri ilerleme ve terminleriyle değerlendir.'
});

/** Doğrulanmış kapsam türünden yaklaşım önerisi (yalnızca öneri; yönetici değiştirebilir). */
const APPROACH_RECOMMENDATION = Object.freeze({
  kisi: 'faaliyet', ekip: 'faaliyet', birim: 'faaliyet', mudurluk: 'faaliyet', direktorluk: 'karma', proje: 'proje', projeler: 'program_portfoy'
});

export const REPORT_STRUCTURE_ERROR_MESSAGES = Object.freeze({
  STRUCTURE_INVALID: 'Rapor yapısı tercihi geçersiz.',
  STRUCTURE_MODE: 'Akıllı rapor oluşturmada bölüm düzeni ve bölüme kaynak ataması kullanılamaz; özelleştirilmiş yapıyı seçin.',
  STRUCTURE_SECTION_MISSING: 'Zorunlu ve kurumsal rapor bölümleri yapıdan çıkarılamaz; isteğe bağlı bölümler yalnızca kapatılabilir.',
  STRUCTURE_ORDER: 'Yönetici Değerlendirmesi ilk, Genel Sonuç son anlatı bölümü olmalıdır.',
  STRUCTURE_HEADING_INVALID: 'Bölüm başlığı boş olamaz, geçersiz karakter içeremez ve 100 karakteri aşamaz.',
  STRUCTURE_HEADING_DUPLICATE: 'Her bölüm başlığı raporda tek olmalıdır; aynı ya da yalnızca büyük/küçük harf veya boşlukla ayrılan başlıklar kullanılamaz.',
  STRUCTURE_PURPOSE_INVALID: 'Bölüm amacı geçersiz karakter içeremez ve 240 karakteri aşamaz.',
  STRUCTURE_TOO_MANY: 'En çok 6 özel bölüm eklenebilir; raporda en çok 12 anlatı bölümü bulunabilir.',
  STRUCTURE_MAPPING_INVALID: 'Kaynak yerleşimi geçersiz.',
  STRUCTURE_MAPPING_SECTION: 'Kaynak, raporda bulunmayan bir bölüme atanamaz.',
  STRUCTURE_MAPPING_CLOSED: 'Kaynak atanmış bir bölüm kapatılamaz; önce o kaynağın yerleşimini değiştirin.'
});

/** Yapı doğrulama hatası: kararlı kod ve alan yolu taşır; yönetici metnini yansıtmaz. */
export class ReportStructureError extends Error {
  constructor(code, path = '$.yapi') {
    super(REPORT_STRUCTURE_ERROR_MESSAGES[code] ?? REPORT_STRUCTURE_ERROR_MESSAGES.STRUCTURE_INVALID);
    this.name = 'ReportStructureError';
    this.code = code;
    this.path = path;
  }
}

const SOURCE_ID = /^Y(?:0|[1-9]\d{0,2})$/u;

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function rejectUnknown(value, allowed, path, code = 'STRUCTURE_INVALID') {
  if (Object.keys(value).some((key) => !allowed.includes(key))) throw new ReportStructureError(code, path);
}

function denseArray(value) {
  return Array.isArray(value) && Array.from(value).every((_, index) => Object.hasOwn(value, index));
}

/** Başlıkların teknik eşdeğerlik anahtarı (anlamsal yorum değildir). */
export function reportHeadingKey(text) {
  return String(text).normalize('NFC').toLocaleLowerCase('tr-TR').normalize('NFC').replace(/\s+/gu, ' ').trim();
}

/** Kurumsal stilin sunucu başlıkları, sabit rapor başlıklarıyla birlikte ayrılır. */
export function reportReservedHeadingKeys(serverHeadings = []) {
  return new Set([...REPORT_RESERVED_HEADINGS, ...serverHeadings].map(reportHeadingKey));
}

/** Doğrulanmış kapsam türünden önerilen yaklaşım; bilinmeyen tür için öneri yoktur. */
export function recommendReportApproach(scopeType) {
  return Object.hasOwn(APPROACH_RECOMMENDATION, scopeType) ? APPROACH_RECOMMENDATION[scopeType] : null;
}

/**
 * Kanonik bölümün yaklaşım ve kapsam türüne göre varsayılan başlığı. Yaklaşım yoksa (bugünkü yapı) kurumsal stil
 * başlığı; bireysel kapsamda bölümün stilinde tanımlı `baslik_kisi` başlığı kullanılır.
 */
export function defaultReportSectionHeading(sectionId, { scopeType = null, approach = null, headings = REPORT_STRUCTURE_DEFAULT_HEADINGS, personHeadings, personActivityHeading = REPORT_STRUCTURE_PERSON_ACTIVITY_HEADING } = {}) {
  if (sectionId === 'faaliyetler' && approach) {
    const entry = APPROACH_ACTIVITY_HEADINGS[approach];
    if (typeof entry === 'string') return entry;
    return Object.hasOwn(entry, scopeType) ? entry[scopeType] : headings.faaliyetler;
  }
  if (scopeType === 'kisi') {
    if (personHeadings && Object.hasOwn(personHeadings, sectionId)) return personHeadings[sectionId] ?? headings[sectionId];
    if (sectionId === 'faaliyetler' && personActivityHeading) return personActivityHeading;
  }
  return headings[sectionId];
}

function normalizeStructureText(raw, limit) {
  if (typeof raw === 'string' && /\p{Default_Ignorable_Code_Point}/u.test(raw)) return { ok: false };
  return normalizeUntrustedShortText(raw, limit);
}

export function normalizeReportSectionHeading(raw) {
  return normalizeStructureText(raw, REPORT_STRUCTURE_LIMITS.maxHeadingChars);
}

/** Normalleştirilmiş başlık varsayılanla aynıysa bir başlık değişikliği oluşturmaz. */
export function normalizeReportSectionHeadingOverride(raw, fallback) {
  if (typeof fallback === 'string' && raw === fallback) return { ok: true, value: null };
  const heading = fallback?.normalize('NFC').replace(/\s+/gu, ' ').trim();
  const normalized = normalizeReportSectionHeading(raw);
  if (normalized.ok) {
    const value = normalized.value?.replace(/\s+/gu, ' ') ?? null;
    return { ok: true, value: value === heading ? null : value };
  }
  if (heading && typeof raw === 'string' && raw.normalize('NFC').replace(/\s+/gu, ' ').trim() === heading
    && normalizeStructureText(raw, raw.length).ok) return { ok: true, value: null };
  return normalized;
}

export function normalizeReportSectionPurpose(raw) {
  return normalizeStructureText(raw, REPORT_STRUCTURE_LIMITS.maxPurposeChars);
}

function headingValue(raw, path, fallback) {
  const normalized = normalizeReportSectionHeadingOverride(raw, fallback);
  if (!normalized.ok) throw new ReportStructureError('STRUCTURE_HEADING_INVALID', path);
  return normalized.value;
}

function purposeValue(raw, path) {
  const normalized = normalizeReportSectionPurpose(raw);
  if (!normalized.ok) throw new ReportStructureError('STRUCTURE_PURPOSE_INVALID', path);
  return normalized.value ? normalized.value.replace(/\s+/gu, ' ') : null;
}

function validateSections(raw, context) {
  if (!denseArray(raw) || raw.length < REPORT_CANONICAL_NARRATIVE_SECTIONS.length) {
    throw new ReportStructureError(denseArray(raw) ? 'STRUCTURE_SECTION_MISSING' : 'STRUCTURE_INVALID', '$.yapi.bolumler');
  }
  if (raw.length > REPORT_STRUCTURE_LIMITS.maxNarrativeSections) throw new ReportStructureError('STRUCTURE_TOO_MANY', '$.yapi.bolumler');
  const seen = new Set();
  let customCount = 0;
  const sections = raw.map((entry, index) => {
    const path = `$.yapi.bolumler[${index}]`;
    if (!isPlainObject(entry) || typeof entry.kimlik !== 'string') throw new ReportStructureError('STRUCTURE_INVALID', path);
    if (seen.has(entry.kimlik)) throw new ReportStructureError('STRUCTURE_INVALID', `${path}.kimlik`);
    seen.add(entry.kimlik);
    if (REPORT_CANONICAL_NARRATIVE_SECTIONS.includes(entry.kimlik)) {
      rejectUnknown(entry, ['kimlik', 'baslik'], path);
      const fallback = defaultReportSectionHeading(entry.kimlik, context);
      return Object.freeze({ kimlik: entry.kimlik, baslik: headingValue(entry.baslik, `${path}.baslik`, fallback) });
    }
    if (!REPORT_CUSTOM_SECTION_ID.test(entry.kimlik)) throw new ReportStructureError('STRUCTURE_INVALID', `${path}.kimlik`);
    customCount += 1;
    if (customCount > REPORT_STRUCTURE_LIMITS.maxCustomSections) throw new ReportStructureError('STRUCTURE_TOO_MANY', path);
    rejectUnknown(entry, ['kimlik', 'baslik', 'amac', 'rol'], path);
    const baslik = headingValue(entry.baslik, `${path}.baslik`);
    if (!baslik) throw new ReportStructureError('STRUCTURE_HEADING_INVALID', `${path}.baslik`);
    const amac = purposeValue(entry.amac, `${path}.amac`);
    const rol = entry.rol === undefined ? 'ozel' : entry.rol;
    if (!REPORT_CUSTOM_SECTION_ROLES.includes(rol)) throw new ReportStructureError('STRUCTURE_INVALID', `${path}.rol`);
    return Object.freeze({ kimlik: entry.kimlik, baslik, ...(amac ? { amac } : {}), rol });
  });
  for (const id of REPORT_CANONICAL_NARRATIVE_SECTIONS) {
    if (!seen.has(id)) throw new ReportStructureError('STRUCTURE_SECTION_MISSING', `$.yapi.bolumler:${id}`);
  }
  if (sections[0].kimlik !== REPORT_STRUCTURE_OPENING || sections.at(-1).kimlik !== REPORT_STRUCTURE_CLOSING) {
    throw new ReportStructureError('STRUCTURE_ORDER', '$.yapi.bolumler');
  }
  return sections;
}

function validateUniqueSectionHeadings(sections, context, closedSections = []) {
  const keys = reportReservedHeadingKeys(context.serverHeadings);
  sections.forEach((section, index) => {
    // Kapatılan bölümün varsayılan (kurumsal ya da yaklaşım) başlığı raporda görünmez, çakışmaya sayılmaz. Yöneticinin
    // yazdığı başlık ise bölüm kapalıyken de geçerli olmalıdır; düzeltilene kadar üretim engellenir.
    if (section.baslik == null && closedSections.includes(section.kimlik)) return;
    const key = reportHeadingKey(section.baslik ?? defaultReportSectionHeading(section.kimlik, context));
    if (keys.has(key)) throw new ReportStructureError('STRUCTURE_HEADING_DUPLICATE', `$.yapi.bolumler[${index}].baslik`);
    keys.add(key);
  });
}

function defaultSectionsFor() {
  return REPORT_CANONICAL_NARRATIVE_SECTIONS.map((kimlik) => Object.freeze({ kimlik, baslik: null }));
}

export function isLegacyReportSectionOrder(sections) {
  return sections.length === REPORT_CANONICAL_NARRATIVE_SECTIONS.length
    && sections.every((section, index) => section.kimlik === REPORT_CANONICAL_NARRATIVE_SECTIONS[index] && section.baslik === null);
}

function validateMapping(raw, { kip, sections, closedSections }) {
  if (raw === undefined || raw === null) return [];
  if (!denseArray(raw) || raw.length > REPORT_STRUCTURE_LIMITS.maxSourceDecisions) throw new ReportStructureError('STRUCTURE_MAPPING_INVALID', '$.yapi.kaynak_esleme');
  const order = new Map(sections.map((section, index) => [section.kimlik, index]));
  const seen = new Set();
  const out = [];
  raw.forEach((entry, index) => {
    const path = `$.yapi.kaynak_esleme[${index}]`;
    if (!isPlainObject(entry)) throw new ReportStructureError('STRUCTURE_MAPPING_INVALID', path);
    rejectUnknown(entry, ['kaynak', 'karar', 'bolumler'], path, 'STRUCTURE_MAPPING_INVALID');
    if (typeof entry.kaynak !== 'string' || !SOURCE_ID.test(entry.kaynak) || seen.has(entry.kaynak)) throw new ReportStructureError('STRUCTURE_MAPPING_INVALID', `${path}.kaynak`);
    seen.add(entry.kaynak);
    if (!REPORT_SOURCE_DECISIONS.includes(entry.karar)) throw new ReportStructureError('STRUCTURE_MAPPING_INVALID', `${path}.karar`);
    if (entry.karar !== 'ata') {
      if (entry.bolumler !== undefined) throw new ReportStructureError('STRUCTURE_MAPPING_INVALID', `${path}.bolumler`);
      if (entry.karar === 'haric') out.push(Object.freeze({ kaynak: entry.kaynak, karar: 'haric' }));
      return;
    }
    if (kip !== 'ozel') throw new ReportStructureError('STRUCTURE_MODE', `${path}.karar`);
    const targets = entry.bolumler;
    if (!denseArray(targets) || !targets.length || targets.length > REPORT_STRUCTURE_LIMITS.maxNarrativeSections || new Set(targets).size !== targets.length) {
      throw new ReportStructureError('STRUCTURE_MAPPING_INVALID', `${path}.bolumler`);
    }
    targets.forEach((target, targetIndex) => {
      if (typeof target !== 'string' || !order.has(target)) throw new ReportStructureError('STRUCTURE_MAPPING_SECTION', `${path}.bolumler[${targetIndex}]`);
      if (closedSections.includes(target)) throw new ReportStructureError('STRUCTURE_MAPPING_CLOSED', `${path}.bolumler[${targetIndex}]`);
    });
    out.push(Object.freeze({ kaynak: entry.kaynak, karar: 'ata', bolumler: Object.freeze([...targets].sort((a, b) => order.get(a) - order.get(b))) }));
  });
  return out.sort((a, b) => Number(a.kaynak.slice(1)) - Number(b.kaynak.slice(1)));
}

/**
 * Stüdyo yapılandırmasındaki isteğe bağlı `yapi` katmanını kapalı şemayla doğrular ve kanonik biçime çevirir.
 *
 * @param {unknown} raw - `{ kip?, yaklasim?, bolumler?, kaynak_esleme? }`.
 * @param {{ scopeType?: string|null, closedSections?: string[] }} [context] - Doğrulanmış kapsam türü ve kapatılan bölümler.
 * @returns {object|null} Dondurulmuş yapı; yapı yoksa ya da bugünkü yapıyla eşdeğerse `null`.
 */
export function validateReportStructure(raw, { scopeType = null, closedSections = [], headings, personHeadings, personActivityHeading, serverHeadings, preserveCustomMode = false } = {}) {
  if (raw === undefined || raw === null) return null;
  if (!isPlainObject(raw)) throw new ReportStructureError('STRUCTURE_INVALID', '$.yapi');
  rejectUnknown(raw, ['kip', 'yaklasim', 'bolumler', 'kaynak_esleme'], '$.yapi');
  const kip = raw.kip === undefined ? 'akilli' : raw.kip;
  if (!REPORT_STRUCTURE_MODES.includes(kip)) throw new ReportStructureError('STRUCTURE_INVALID', '$.yapi.kip');
  const yaklasim = raw.yaklasim === undefined || raw.yaklasim === null ? null : raw.yaklasim;
  if (yaklasim !== null && !REPORT_APPROACHES.includes(yaklasim)) throw new ReportStructureError('STRUCTURE_INVALID', '$.yapi.yaklasim');
  const context = { scopeType, approach: yaklasim, headings, personHeadings, personActivityHeading, serverHeadings };
  let sections;
  if (raw.bolumler === undefined || raw.bolumler === null) {
    sections = defaultSectionsFor();
  } else if (kip !== 'ozel') {
    throw new ReportStructureError('STRUCTURE_MODE', '$.yapi.bolumler');
  } else {
    sections = validateSections(raw.bolumler, context);
  }
  const mapping = validateMapping(raw.kaynak_esleme, { kip, sections, closedSections });
  const legacyOrder = isLegacyReportSectionOrder(sections);
  if (yaklasim === null && !mapping.length && legacyOrder && !(preserveCustomMode && kip === 'ozel')) return null;
  validateUniqueSectionHeadings(sections, context, closedSections);
  return Object.freeze({
    surum: REPORT_STRUCTURE_VERSION,
    kip,
    yaklasim,
    bolumler: kip === 'ozel' && !legacyOrder ? Object.freeze(sections) : null,
    kaynak_esleme: Object.freeze(mapping)
  });
}

/**
 * Yapıyı (ya da `null` için bugünkü yapıyı) bölüm listesine çözer. İstemci önizlemesi ve sunucu planı aynı
 * çözümleyiciyi kullanır; kapatılan isteğe bağlı bölümler `kapali: true` ile işaretlenir.
 *
 * @param {object|null} structure - `validateReportStructure` çıktısı.
 * @param {{ scopeType?: string|null, closedSections?: string[], headings?: object, personHeadings?: object }} [options] - Bağlam.
 * @returns {object} Dondurulmuş çözüm.
 */
export function resolveReportStructure(structure, { scopeType = null, closedSections = [], headings = REPORT_STRUCTURE_DEFAULT_HEADINGS, personHeadings, personActivityHeading } = {}) {
  const approach = structure?.yaklasim ?? null;
  const declared = structure?.bolumler ?? defaultSectionsFor();
  const assignments = new Map();
  const excluded = [];
  for (const entry of structure?.kaynak_esleme ?? []) {
    if (entry.karar === 'haric') excluded.push(entry.kaynak);
    else assignments.set(entry.kaynak, entry.bolumler);
  }
  const sections = declared.map((section) => {
    const custom = REPORT_CUSTOM_SECTION_ID.test(section.kimlik);
    const defaultHeading = custom ? null : defaultReportSectionHeading(section.kimlik, { scopeType, approach, headings, personHeadings, personActivityHeading });
    return Object.freeze({
      kimlik: section.kimlik,
      rol: custom ? section.rol : REPORT_CANONICAL_ROLES[section.kimlik],
      baslik: section.baslik ?? defaultHeading,
      varsayilan_baslik: defaultHeading,
      amac: section.amac ?? null,
      ozel: custom,
      zorunlu: custom || !REPORT_STRUCTURE_OPTIONAL.includes(section.kimlik),
      kapali: !custom && closedSections.includes(section.kimlik),
      kaynaklar: Object.freeze([...assignments.entries()].filter(([, targets]) => targets.includes(section.kimlik)).map(([source]) => source))
    });
  });
  return Object.freeze({
    surum: REPORT_STRUCTURE_VERSION,
    yapi: structure ?? null,
    kip: structure?.kip ?? 'akilli',
    yaklasim: approach,
    bolumler: Object.freeze(sections),
    haric_kaynaklar: Object.freeze(excluded),
    atanmis_kaynaklar: Object.freeze([...assignments.keys()]),
    kisitli: assignments.size > 0
  });
}

/**
 * Bir bölümde kullanılabilecek ek kaynak kimlikleri: hariç tutulmayan ve ya otomatik ya da bu bölüme atanmış olanlar.
 *
 * @param {object} resolved - `resolveReportStructure` çıktısı.
 * @param {string} sectionId - Bölüm kimliği.
 * @param {string[]} sourceIds - Pakete giren kaynak kimlikleri.
 * @returns {string[]} İzinli kaynak kimlikleri (paket sırasıyla).
 */
export function reportSectionAllowedSources(resolved, sectionId, sourceIds) {
  const assigned = new Map();
  for (const entry of resolved.yapi?.kaynak_esleme ?? []) if (entry.karar === 'ata') assigned.set(entry.kaynak, entry.bolumler);
  const excluded = new Set(resolved.haric_kaynaklar);
  return sourceIds.filter((id) => !excluded.has(id) && (!assigned.has(id) || assigned.get(id).includes(sectionId)));
}

/** Yapının istemcide gösterilecek kısa özeti (başlıklar güvenilmez metindir; yalnızca görüntülenir). */
export function summarizeReportStructure(resolved) {
  const open = resolved.bolumler.filter((section) => !section.kapali);
  return Object.freeze({
    yaklasim: resolved.yaklasim ? REPORT_APPROACH_LABELS[resolved.yaklasim] : 'Mevcut yapı',
    kip: REPORT_STRUCTURE_MODE_LABELS[resolved.kip],
    bolumSayisi: open.length,
    ozelBolumSayisi: open.filter((section) => section.ozel).length,
    atanmisKaynak: resolved.atanmis_kaynaklar.length,
    haricKaynak: resolved.haric_kaynaklar.length
  });
}

/** Kullanılmayan en küçük özel bölüm kimliği; sınır doluysa `null`. */
export function nextCustomSectionId(sections) {
  const used = new Set((sections ?? []).map((section) => section.kimlik));
  for (let index = 1; index <= REPORT_STRUCTURE_LIMITS.maxCustomSections; index += 1) {
    if (!used.has(`ozel_${index}`)) return `ozel_${index}`;
  }
  return null;
}

/**
 * Bir bölüm kaldırılmadan ya da kapatılmadan önce etkilenen kaynak atamaları. Sessiz yeniden atama yapılmaz:
 * `yalniz` yalnızca bu bölüme atanmış (karar gerektiren), `paylasimli` başka bölüme de atanmış kaynaklardır.
 */
export function sectionMappingConflicts(mapping, sectionId) {
  const only = [];
  const shared = [];
  for (const entry of mapping ?? []) {
    if (entry?.karar !== 'ata' || !Array.isArray(entry.bolumler) || !entry.bolumler.includes(sectionId)) continue;
    (entry.bolumler.length === 1 ? only : shared).push(entry.kaynak);
  }
  return Object.freeze({ yalniz: Object.freeze(only), paylasimli: Object.freeze(shared) });
}

/**
 * Yöneticinin açık kararıyla bir bölümün atamalarını çözer: paylaşımlı atamalardan bölüm çıkarılır; yalnızca bu bölüme
 * atanmış kaynaklar verilen karara (`otomatik`, `haric` ya da `{ ata: bolumKimligi }`) göre yeniden yerleştirilir.
 */
export function resolveSectionMappingConflict(mapping, sectionId, decision) {
  return (mapping ?? []).flatMap((entry) => {
    if (entry?.karar !== 'ata' || !entry.bolumler.includes(sectionId)) return [entry];
    const remaining = entry.bolumler.filter((id) => id !== sectionId);
    if (remaining.length) return [{ ...entry, bolumler: remaining }];
    if (decision === 'otomatik') return [];
    if (decision === 'haric') return [{ kaynak: entry.kaynak, karar: 'haric' }];
    if (isPlainObject(decision) && typeof decision.ata === 'string' && decision.ata !== sectionId) return [{ kaynak: entry.kaynak, karar: 'ata', bolumler: [decision.ata] }];
    return [entry];
  });
}
