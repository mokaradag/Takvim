import { REPORT_COMPONENT_FREE_CONTENT, REPORT_COMPONENT_MAX_PER_SECTION, REPORT_COMPONENT_TYPES } from './reportComponents.js';
import { REPORT_STRUCTURE_LIMITS } from './reportStructure.js';

/**
 * Bilgin Aşama 4I-E3A — bölüm bazlı sunum tercihleri sözleşmesi (`bolum-sunumu-1`; saf, istemci ve sunucuda ortak).
 *
 * Tercih, yöneticinin bir anlatı bölümünde İZİN VERDİĞİ sunum biçimlerini ve her biçimin en çok kaç kez
 * kullanılabileceğini söyler; içerik zorunluluğu değildir. Model biçim önerir, sunucu doğrular, yönetici karar verir.
 *
 *   Tercihler = Tercih[]                          (boş liste ya da yokluk = bütün bölümlerde varsayılan)
 *   Tercih    = { bolum, bicimler: 'tumu' | { tur, en_cok }[] }
 *
 * Bağlayıcı politika (her biri sınanır):
 *   - Varsayılan: bölüm için tercih yoksa varsayılan geçerlidir; varsayılanın ayrıca yazılmış biçimi yoktur.
 *   - Tekli / çoklu: `bicimler` boş olmayan, tekil türlerden oluşan listedir; `en_cok` 1 ile türün sözleşme sınırı
 *     arasındadır (tekrar). Liste bir kümedir: kanonik sıra `REPORT_COMPONENT_TYPES` sırasıdır.
 *   - Tümü: `'tumu'` bölüme uygun bütün türleri sözleşme sınırlarıyla izinli kılar; kayıtta açık seçim olarak kalır.
 *   - Boş `bicimler`, bilinmeyen tür, yinelenen tür ya da bölüm, bilinmeyen alan reddedilir; sessiz düzeltme yoktur.
 *   - Tercih kararlı bölüm kimliğine bağlıdır. Yapıda olmayan (kaldırılmış), kapalı, sunucu (kaynak notu, ekler)
 *     bölümüne bağlı tercih reddedilir; başka bölüme devredilmez. Bölüm kaldırılmadan önce
 *     `sectionPresentationConflicts` etkilenen tercihi gösterir, karar yöneticinindir.
 *   - Akıllı kipte (E2'deki açık atama kuralı gibi) bölüm bazlı tercih yoktur; yalnızca özelleştirilmiş kipte geçerlidir.
 *   - Kullanıcı tercihi rol zorunluluğunu, kaynak iznini, sahipliği ya da kanıt kuralını değiştiremez: anlatı bölümünde
 *     paragraf her zaman izinli ve zorunludur; `Anlatı odaklı` genel sunumda tablo, gösterge kartı ve grafik izinli
 *     olamaz (çelişen tercih reddedilir, sessizce daraltılmaz).
 *
 * E3A'da bu sözleşme üretim yapılandırmasına (`4i-studyo-1`) bağlanmaz; Stüdyo bilinmeyen alan olarak reddeder.
 */

export const REPORT_SECTION_PRESENTATION_SCHEMA = 'bolum-sunumu-1';
export const REPORT_SECTION_PRESENTATION_ALL = 'tumu';
/** Genel `sunum.gorseller = duzyazi_agirlikli` iken izinli olmayan veri bileşenleri. */
export const REPORT_DATA_COMPONENT_TYPES = Object.freeze(['tablo', 'gosterge_karti', 'grafik']);
/** Anlatı bölümünün rolünden gelen, tercihle kaldırılamayan bileşen. */
export const REPORT_SECTION_REQUIRED_COMPONENTS = Object.freeze(['paragraf']);

export const REPORT_SECTION_PRESENTATION_ERROR_MESSAGES = Object.freeze({
  ALAN: 'Bölüm sunum tercihinde bilinmeyen ya da eksik alan var.',
  KIP: 'Bölüm bazlı sunum tercihi yalnızca özelleştirilmiş rapor yapısında kullanılabilir.',
  BOLUM: 'Sunum tercihi rapor yapısında bulunmayan bir bölüme bağlı.',
  KAPALI: 'Sunum tercihi kapatılmış bir bölüme bağlı; önce tercihi kaldırın ya da bölümü açın.',
  SUNUCU: 'Kaynak ve Yöntem Notu ile Ekler bölümleri sunum tercihi almaz.',
  YINELENEN: 'Aynı bölüm ya da biçim birden çok kez seçilemez.',
  BOS: 'Bölüm için en az bir sunum biçimi seçin ya da tercihi kaldırın.',
  TUR: 'Sunum biçimi kapalı listede değil.',
  SINIR: 'Biçimin en çok kullanım sayısı sözleşme sınırı dışında.',
  GORSEL: 'Anlatı odaklı sunumda tablo, gösterge kartı ve grafik seçilemez.',
  UYUM: 'Bileşenler bölümün izinli sunum biçimleriyle uyuşmuyor.'
});

export class ReportSectionPresentationError extends Error {
  constructor(code, path = null) {
    super(REPORT_SECTION_PRESENTATION_ERROR_MESSAGES[code] ?? REPORT_SECTION_PRESENTATION_ERROR_MESSAGES.ALAN);
    this.name = 'ReportSectionPresentationError';
    this.code = code;
    this.path = path;
  }
}

const SERVER_SECTIONS = new Set(['kaynak_ve_yontem', 'ekler']);
const fail = (code, path) => { throw new ReportSectionPresentationError(code, path); };

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
}

function exactKeys(value, keys, path) {
  if (!isPlainObject(value) || Object.keys(value).length !== keys.length || keys.some((key) => !Object.hasOwn(value, key))) fail('ALAN', path);
}

/** Genel sunum ve bölüme göre uygun türler (sözleşme sırası). */
function eligibleTypes(visuals) {
  return REPORT_COMPONENT_TYPES.filter((type) => visuals !== 'duzyazi_agirlikli' || !REPORT_DATA_COMPONENT_TYPES.includes(type));
}

function allOf(types) {
  return Object.freeze(types.map((tur) => Object.freeze({ tur, en_cok: REPORT_COMPONENT_MAX_PER_SECTION[tur] })));
}

/**
 * Tercihleri çözümlenmiş rapor yapısına göre doğrular ve kanonik biçime çevirir. Tercih yoksa `null` döner
 * (varsayılan davranış; bugünkü yapılandırma bayt düzeyinde aynı kalır).
 *
 * @param {unknown} raw - Aday tercih listesi.
 * @param {{ structure: object, gorseller: string }} context - `resolveReportStructure` çıktısı ve genel görsel sunum.
 * @returns {null | ReadonlyArray<{ bolum: string, bicimler: 'tumu' | ReadonlyArray<{ tur: string, en_cok: number }> }>} Kanonik tercihler.
 */
export function validateSectionPresentation(raw, { structure, gorseller }) {
  if (raw === undefined || raw === null) return null;
  if (!Array.isArray(raw)) fail('ALAN', '$');
  if (raw.length === 0) return null;
  if (raw.length > REPORT_STRUCTURE_LIMITS.maxNarrativeSections) fail('SINIR', '$');
  if (structure?.kip !== 'ozel') fail('KIP', '$');
  const sections = new Map((structure.bolumler ?? []).map((section) => [section.kimlik, section]));
  const eligible = eligibleTypes(gorseller);
  const seen = new Set();
  const entries = Array.from(raw, (entry, index) => {
    const path = `$[${index}]`;
    if (!Object.hasOwn(raw, index)) fail('ALAN', path);
    exactKeys(entry, ['bolum', 'bicimler'], path);
    const id = entry.bolum;
    if (typeof id !== 'string') fail('ALAN', `${path}.bolum`);
    if (SERVER_SECTIONS.has(id)) fail('SUNUCU', `${path}.bolum`);
    const section = sections.get(id);
    if (!section) fail('BOLUM', `${path}.bolum`);
    if (section.kapali) fail('KAPALI', `${path}.bolum`);
    if (seen.has(id)) fail('YINELENEN', `${path}.bolum`);
    seen.add(id);
    if (entry.bicimler === REPORT_SECTION_PRESENTATION_ALL) return { index, value: Object.freeze({ bolum: id, bicimler: REPORT_SECTION_PRESENTATION_ALL }) };
    if (!Array.isArray(entry.bicimler)) fail('ALAN', `${path}.bicimler`);
    if (!entry.bicimler.length) fail('BOS', `${path}.bicimler`);
    const types = new Map();
    Array.from(entry.bicimler, (choice, choiceIndex) => {
      const at = `${path}.bicimler[${choiceIndex}]`;
      if (!Object.hasOwn(entry.bicimler, choiceIndex)) fail('ALAN', at);
      exactKeys(choice, ['tur', 'en_cok'], at);
      if (!REPORT_COMPONENT_TYPES.includes(choice.tur)) fail('TUR', `${at}.tur`);
      if (!eligible.includes(choice.tur)) fail('GORSEL', `${at}.tur`);
      if (types.has(choice.tur)) fail('YINELENEN', `${at}.tur`);
      if (!Number.isSafeInteger(choice.en_cok) || choice.en_cok < 1 || choice.en_cok > REPORT_COMPONENT_MAX_PER_SECTION[choice.tur]) fail('SINIR', `${at}.en_cok`);
      types.set(choice.tur, choice.en_cok);
      return null;
    });
    const canonical = REPORT_COMPONENT_TYPES.filter((type) => types.has(type)).map((tur) => Object.freeze({ tur, en_cok: types.get(tur) }));
    return { index, value: Object.freeze({ bolum: id, bicimler: Object.freeze(canonical) }) };
  });
  // Kanonik sıra: yapıdaki bölüm sırası (tercih listesi bir eşlemedir).
  const order = [...sections.keys()];
  return Object.freeze(entries.sort((left, right) => order.indexOf(left.value.bolum) - order.indexOf(right.value.bolum)).map((entry) => entry.value));
}

/**
 * Her açık anlatı bölümü için izinli biçimleri çözer. `kaynak: 'varsayilan'` tercih olmadığını, `'tercih'` yöneticinin
 * açık seçimini belirtir. Rol zorunluluğu (`zorunlu`) tercihten bağımsızdır ve izinli kümede her zaman bulunur;
 * tercih edilen dışında tür eklenmez.
 *
 * @param {ReturnType<typeof validateSectionPresentation>} preferences - Kanonik tercihler ya da `null`.
 * @param {{ structure: object, gorseller: string }} context - Çözümlenmiş yapı ve genel görsel sunum.
 * @returns {ReadonlyArray<{ bolum: string, kaynak: 'varsayilan'|'tercih', izinli: ReadonlyArray<{ tur: string, en_cok: number }>, zorunlu: ReadonlyArray<string> }>} Çözüm.
 */
export function resolveSectionPresentation(preferences, { structure, gorseller }) {
  const eligible = eligibleTypes(gorseller);
  const byId = new Map((preferences ?? []).map((entry) => [entry.bolum, entry]));
  return Object.freeze((structure?.bolumler ?? []).filter((section) => !section.kapali && !SERVER_SECTIONS.has(section.kimlik)).map((section) => {
    const preference = byId.get(section.kimlik);
    let allowed;
    if (!preference || preference.bicimler === REPORT_SECTION_PRESENTATION_ALL) allowed = allOf(eligible);
    else {
      const incompatible = preference.bicimler.findIndex(({ tur }) => !eligible.includes(tur));
      if (incompatible !== -1) fail('GORSEL', `$[${preferences.indexOf(preference)}].bicimler[${incompatible}].tur`);
      const chosen = new Map(preference.bicimler.map((choice) => [choice.tur, choice.en_cok]));
      for (const required of REPORT_SECTION_REQUIRED_COMPONENTS) if (!chosen.has(required)) chosen.set(required, REPORT_COMPONENT_MAX_PER_SECTION[required]);
      allowed = Object.freeze(REPORT_COMPONENT_TYPES.filter((type) => chosen.has(type)).map((tur) => Object.freeze({ tur, en_cok: chosen.get(tur) })));
    }
    return Object.freeze({ bolum: section.kimlik, kaynak: preference ? 'tercih' : 'varsayilan', izinli: allowed, zorunlu: REPORT_SECTION_REQUIRED_COMPONENTS });
  }));
}

/**
 * Bir bölüm kaldırılmadan, kapatılmadan ya da genel sunum `Anlatı odaklı` yapılmadan önce etkilenecek tercihler.
 * Sessiz devir ya da daraltma yapılmaz; çağıran yöneticiden açık karar ister.
 *
 * @param {ReturnType<typeof validateSectionPresentation>} preferences - Kanonik tercihler.
 * @param {{ bolum?: string, gorseller?: string, oncekiGorseller?: string }} change - Etkilenen bölüm ya da genel sunum geçişi.
 * @returns {ReadonlyArray<string>} Etkilenen bölüm kimlikleri.
 */
export function sectionPresentationConflicts(preferences, { bolum = null, gorseller = null, oncekiGorseller = null } = {}) {
  const narrows = eligibleTypes(gorseller).length < eligibleTypes(oncekiGorseller).length;
  return Object.freeze((preferences ?? []).filter((entry) => entry.bolum === bolum || (narrows
    && (entry.bicimler === REPORT_SECTION_PRESENTATION_ALL || entry.bicimler.some((choice) => REPORT_DATA_COMPONENT_TYPES.includes(choice.tur))))).map((entry) => entry.bolum));
}

/** Yöneticinin açık kararıyla bir bölümün tercihini kaldırır; liste boşalırsa varsayılana (`null`) döner. */
export function removeSectionPresentation(preferences, sectionId) {
  const kept = (preferences ?? []).filter((entry) => entry.bolum !== sectionId);
  return kept.length ? Object.freeze(kept) : null;
}

/**
 * Doğrulanmış bileşen listesinin (`validateReportSectionComponents`) bölümün çözülmüş sunum izniyle uyumunu denetler.
 * Tercih yalnızca serbest bileşenleri (`icerik: 'bilesen'`) sınırlar; bugünkü sabit içerikler (anlatı, öne çıkan
 * tespit, gösterge kartları, Şekil 1, Tablo 1) genel sunum kurallarına bağlı kalır. Zorunlu paragraf, anlatı bloğu ya da
 * serbest paragrafla karşılanır.
 *
 * @param {{ bolum: string, bilesenler: ReadonlyArray<object> }} list - Doğrulanmış bileşen listesi.
 * @param {{ bolum: string, izinli: ReadonlyArray<{ tur: string, en_cok: number }>, zorunlu: ReadonlyArray<string> }} resolved - Bölümün çözümü.
 * @returns {true} Uyumluysa `true`; değilse `ReportSectionPresentationError('UYUM')`.
 */
export function checkComponentsWithinPresentation(list, resolved) {
  if (!list || !resolved || list.bolum !== resolved.bolum) fail('UYUM', '$.bolum');
  const limits = new Map(resolved.izinli.map((choice) => [choice.tur, choice.en_cok]));
  const counts = new Map();
  list.bilesenler.forEach((component, index) => {
    if (component.icerik !== REPORT_COMPONENT_FREE_CONTENT) return;
    counts.set(component.tur, (counts.get(component.tur) ?? 0) + 1);
    if (!limits.has(component.tur) || counts.get(component.tur) > limits.get(component.tur)) fail('UYUM', `$.bilesenler[${index}]`);
  });
  for (const required of resolved.zorunlu) {
    if (!list.bilesenler.some((component) => component.tur === required && component.sahip !== 'sunucu')) fail('UYUM', '$.bilesenler');
  }
  return true;
}
