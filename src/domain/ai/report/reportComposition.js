import { REPORT_NARRATIVE_LIMITS } from './reportRequest.js';
import { REPORT_SOURCE_FILE_TYPES, REPORT_SOURCE_LIMITS, REPORT_SOURCE_REF_PATTERN, REPORT_SOURCE_SCHEMA, reportSourceRefs } from './reportSources.js';
import {
  normalizeReportSectionHeading,
  normalizeReportSectionPurpose,
  reportHeadingKey,
  REPORT_APPROACHES,
  REPORT_RESERVED_HEADINGS,
  REPORT_CANONICAL_NARRATIVE_SECTIONS,
  REPORT_STRUCTURE_OPTIONAL,
  REPORT_CUSTOM_SECTION_ID,
  REPORT_CUSTOM_SECTION_ROLES,
  REPORT_STRUCTURE_LIMITS,
  REPORT_STRUCTURE_MODES,
  REPORT_STRUCTURE_VERSION
} from './reportStructure.js';

/**
 * Bilgin Aşama 4I-E1 — ortak rapor kompozisyon sözleşmesi (`4i-kompozisyon-1`; saf, istemci ve sunucuda ortak).
 *
 * İlke: Stüdyo görünümü ve onaylı Word belgesi tek doğrulanmış veri modelinden türetilir. Bu sürüm yalnızca
 * sözleşmeyi, kapalı türleri ve sunucu doğrulama kapısını kurar; dinamik bölüm yapısı (4I-E2) ve birleştirilebilir
 * blok üretimi (4I-E3) burada uygulanmaz. Kompozisyon bugünkü yapıyı (kurumsal stil + bölüm planı + sunucu blokları
 * + destekleyici kaynak özeti) betimler ve onay bu betimin özetine bağlanır.
 *
 * Kurallar: başlık bir veri alanıdır, bölüm kimliği ve semantik rol ayrı tutulur; bilinmeyen tür, alan, sahip ya da
 * gönderge reddedilir; sunucu bloğunun değerini model yazamaz; açılış, kapanış ve kaynak notu kaldırılamaz.
 *
 * 4I-E2 (`4i-kompozisyon-2`): yönetici rapor yapısı (`rapor-yapisi-1`) seçtiğinde kullanılır; v1 okunmaya ve yapı
 * seçilmeyen raporlarda üretilmeye devam eder. v2 ek olarak raporlama yaklaşımını, yapı kipini ve hariç tutulan
 * kaynakları (`rapor.yapi`), bölüm amacını (`amac`) ve bölümde kullanılabilen kaynakları (`kaynak_izni`) taşır.
 * Faaliyet rolü ve özel konu rolü birden çok bölümde bulunabilir; özel bölüm kimlikleri `ozel_1` … `ozel_6`
 * kalıbındadır. Sunucu blokları (kartlar, Şekil 1, Tablo 1) yalnızca kurumsal bölüm kimliğine bağlanır; özel bölüm
 * sunucu bloğu taşıyamaz ve bölümdeki ek kaynak göndergeleri o bölüme izin verilen kaynaklarla sınırlıdır.
 */

export const REPORT_COMPOSITION_SCHEMA = '4i-kompozisyon-1';
export const REPORT_COMPOSITION_SCHEMA_V2 = '4i-kompozisyon-2';
export const REPORT_COMPOSITION_SCHEMAS = Object.freeze([REPORT_COMPOSITION_SCHEMA, REPORT_COMPOSITION_SCHEMA_V2]);

export const REPORT_SECTION_ROLES = Object.freeze([
  'yonetici_degerlendirmesi', 'one_cikan_gelismeler', 'faaliyet_ilerleme', 'riskler', 'oncelikler', 'genel_sonuc', 'kaynak_yontem', 'ekler'
]);
export const REPORT_REQUIRED_SECTION_ROLES = Object.freeze(['yonetici_degerlendirmesi', 'one_cikan_gelismeler', 'faaliyet_ilerleme', 'genel_sonuc', 'kaynak_yontem']);

/** Kavramsal tasarımın sekiz temel sunum bileşeni (kapalı tür kümesi). */
export const REPORT_BLOCK_TYPES = Object.freeze([
  'paragraf', 'alt_baslik', 'madde_listesi', 'numarali_liste', 'tablo', 'gosterge_karti', 'grafik', 'vurgu_kutusu'
]);
export const REPORT_BLOCK_OWNERS = Object.freeze(['model', 'sunucu', 'kullanici']);

/**
 * İçerik kaynağı → izinli blok türü ve sahipleri. 4I-E1'de anlatı bölüm başına tek zengin metin bloğudur (alt başlık
 * ve listeler bu bloğun kapalı zengin metin yapısındadır). Bu tablo v1/v2 kapalı şemasının parçasıdır ve değişmez;
 * 4I-E3A'nın serbest bileşen içeriği (`bilesen`) yalnızca `reportComponents.js` kural tablosundadır, üretimi 4I-E3B'dedir.
 */
export const REPORT_BLOCK_CONTENT_RULES = Object.freeze({
  anlati: Object.freeze({ turler: Object.freeze(['paragraf']), sahipler: Object.freeze(['model', 'kullanici']) }),
  one_cikan_tespit: Object.freeze({ turler: Object.freeze(['vurgu_kutusu']), sahipler: Object.freeze(['model', 'kullanici']) }),
  gosterge_kartlari: Object.freeze({ turler: Object.freeze(['gosterge_karti']), sahipler: Object.freeze(['sunucu']) }),
  sekil_1: Object.freeze({ turler: Object.freeze(['grafik']), sahipler: Object.freeze(['sunucu']) }),
  tablo_1: Object.freeze({ turler: Object.freeze(['tablo']), sahipler: Object.freeze(['sunucu']) }),
  ek_a: Object.freeze({ turler: Object.freeze(['tablo']), sahipler: Object.freeze(['sunucu']) }),
  kaynak_notu: Object.freeze({ turler: Object.freeze(['paragraf']), sahipler: Object.freeze(['sunucu']) })
});

/** Kurumsal stil bölüm kimliği → semantik rol. */
export const REPORT_SECTION_ROLE_BY_ID = Object.freeze({
  yonetici_degerlendirmesi: 'yonetici_degerlendirmesi',
  one_cikan_gelismeler: 'one_cikan_gelismeler',
  faaliyetler: 'faaliyet_ilerleme',
  riskler: 'riskler',
  oncelikler: 'oncelikler',
  genel_sonuc: 'genel_sonuc',
  kaynak_ve_yontem: 'kaynak_yontem',
  ekler: 'ekler'
});

/**
 * Bölüme bağlı sunucu bloklarının bugünkü şablondaki yeri (stil yer tutucularıyla aynı sıra). 4I-E3A bileşen
 * sözleşmesi (`reportComponents.js`) aynı tabloyu okur; ikinci bir yerleşim kaynağı yoktur.
 */
export const REPORT_SERVER_BLOCKS_BY_ROLE = Object.freeze({
  yonetici_degerlendirmesi: Object.freeze(['gosterge_kartlari']),
  one_cikan_gelismeler: Object.freeze(['sekil_1']),
  faaliyet_ilerleme: Object.freeze(['tablo_1']),
  kaynak_yontem: Object.freeze(['kaynak_notu']),
  ekler: Object.freeze(['ek_a'])
});
const SERVER_BLOCKS_BY_ROLE = REPORT_SERVER_BLOCKS_BY_ROLE;
const SERVER_BLOCK_FLAG = Object.freeze({ gosterge_kartlari: 'kartlar', sekil_1: 'sekil1', tablo_1: 'tablo1', ek_a: 'ekler', kaynak_notu: null });
/** v2: birden çok bölümde bulunabilen roller ve en çok bölüm sayısı (12 anlatı + kaynak notu + ekler). */
const REPEATABLE_ROLES_V2 = new Set(REPORT_CUSTOM_SECTION_ROLES);
const MAX_SECTIONS_V2 = REPORT_STRUCTURE_LIMITS.maxNarrativeSections + 2;
const REQUIRED_V2_IDS = [...REPORT_CANONICAL_NARRATIVE_SECTIONS.filter((id) => !REPORT_STRUCTURE_OPTIONAL.includes(id)), 'kaynak_ve_yontem'];
const SOURCE_ID = /^Y(?:0|[1-9]\d{0,2})$/u;

const DIGEST = /^[0-9a-f]{64}$/u;
const SECTION_ID = /^[a-z][a-z0-9_]{1,40}$/u;
const ROTA_REF = /^[EF][1-9]\d{0,14}$/u;
const DAY = /^\d{4}-\d{2}-\d{2}$/u;
const MAX_REFS = REPORT_NARRATIVE_LIMITS.maxRefsPerParagraph * (REPORT_NARRATIVE_LIMITS.maxParagraphsPerSection + 1);

export class ReportCompositionError extends Error {
  constructor(code, path = null) {
    super('Rapor kompozisyonu sözleşmeye uymuyor.');
    this.name = 'ReportCompositionError';
    this.code = code;
    this.path = path;
  }
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function closed(value, keys, path) {
  if (!isPlainObject(value) || Object.keys(value).sort().join(',') !== [...keys].sort().join(',')) throw new ReportCompositionError('ALAN', path);
}

function refsOf(value, path, known, sourceCount, sourceRefs) {
  if (!Array.isArray(value) || value.length > MAX_REFS) throw new ReportCompositionError('GONDERGE', path);
  const seen = new Set();
  for (const [index, ref] of value.entries()) {
    const allowed = typeof ref === 'string' && (!known || known.has(ref)) && (REPORT_SOURCE_REF_PATTERN.test(ref)
      ? Number(ref.slice(1)) <= sourceCount && (!sourceRefs || sourceRefs.has(ref))
      : ROTA_REF.test(ref));
    if (!allowed || seen.has(ref)) {
      throw new ReportCompositionError('GONDERGE', `${path}[${index}]`);
    }
    seen.add(ref);
  }
  return Object.freeze([...value]);
}

function summarizedSources(sourcePackage) {
  return sourcePackage ? {
    sema: sourcePackage.sema,
    kaynaklar: sourcePackage.kaynaklar.map((source) => ({ kimlik: source.kimlik, tur: source.tur, dosya_turu: source.dosya_turu ?? null, ad: source.ad })),
    parca_sayisi: sourcePackage.parcalar.length
  } : null;
}

function requireCompositionSources(sources, digest, sourcePackage) {
  const path = '$.ek_kaynaklar';
  if ((sources === null) !== (digest === null) || (sourcePackage !== undefined && (sources === null) !== (sourcePackage === null))) {
    throw new ReportCompositionError('KAYNAK', path);
  }
  if (sources === null) return;
  closed(sources, ['sema', 'kaynaklar', 'parca_sayisi'], path);
  if (sources.sema !== REPORT_SOURCE_SCHEMA || !Array.isArray(sources.kaynaklar) || !sources.kaynaklar.length
    || sources.kaynaklar.length > REPORT_SOURCE_LIMITS.maxDocuments + 1
    || !Number.isSafeInteger(sources.parca_sayisi) || sources.parca_sayisi < 1 || sources.parca_sayisi > 9999) {
    throw new ReportCompositionError('KAYNAK', path);
  }
  const expected = summarizedSources(sourcePackage);
  if (expected && (sources.parca_sayisi !== expected.parca_sayisi || sources.kaynaklar.length !== expected.kaynaklar.length)) {
    throw new ReportCompositionError('KAYNAK', path);
  }
  const seen = new Set();
  let documents = 0;
  for (const [index, source] of sources.kaynaklar.entries()) {
    const sourcePath = `${path}.kaynaklar[${index}]`;
    const keys = ['kimlik', 'tur', 'dosya_turu', 'ad'];
    closed(source, keys, sourcePath);
    const document = source.tur === 'belge' && /^Y[1-9]\d{0,2}$/u.test(source.kimlik) && REPORT_SOURCE_FILE_TYPES.includes(source.dosya_turu);
    const note = source.kimlik === 'Y0' && source.tur === 'yonetici_notu' && source.dosya_turu === null;
    if (typeof source.kimlik !== 'string' || (!document && !note) || seen.has(source.kimlik)
      || typeof source.ad !== 'string' || !source.ad || [...source.ad].length > REPORT_SOURCE_LIMITS.maxNameChars
      || (expected && keys.some((key) => expected.kaynaklar[index][key] !== source[key]))) {
      throw new ReportCompositionError('KAYNAK', sourcePath);
    }
    seen.add(source.kimlik);
    if (document) documents += 1;
  }
  if (documents > REPORT_SOURCE_LIMITS.maxDocuments) throw new ReportCompositionError('KAYNAK', path);
}

/** v2 rapor yapısı özeti: sürüm, kip, yaklaşım ve pakete hiç girmeyen (hariç tutulan) kaynaklar. */
function requireCompositionStructure(structure, packagedSources) {
  const path = '$.rapor.yapi';
  closed(structure, ['surum', 'kip', 'yaklasim', 'haric_kaynaklar'], path);
  if (structure.surum !== REPORT_STRUCTURE_VERSION || !REPORT_STRUCTURE_MODES.includes(structure.kip)
    || (structure.yaklasim !== null && !REPORT_APPROACHES.includes(structure.yaklasim))) {
    throw new ReportCompositionError('YAPI', path);
  }
  const excluded = structure.haric_kaynaklar;
  if (!Array.isArray(excluded) || excluded.length > REPORT_STRUCTURE_LIMITS.maxSourceDecisions
    || Array.from(excluded).some((id, index) => typeof id !== 'string' || !SOURCE_ID.test(id) || packagedSources.has(id) || excluded.indexOf(id) !== index)
    || [...packagedSources, ...excluded].filter((id) => id !== 'Y0').length > REPORT_SOURCE_LIMITS.maxDocuments) {
    throw new ReportCompositionError('YAPI', `${path}.haric_kaynaklar`);
  }
  return Object.freeze({ surum: structure.surum, kip: structure.kip, yaklasim: structure.yaklasim, haric_kaynaklar: Object.freeze([...excluded]) });
}

function nullableDigest(value, path) {
  if (value !== null && (typeof value !== 'string' || !DIGEST.test(value))) throw new ReportCompositionError('OZET', path);
  return value;
}

/**
 * Kompozisyonu kapalı şemayla doğrular. `knownRefs` verilirse anlatı göndergeleri bu kümeyle sınırlanır.
 * V2'de kurumsal başlık istisnalarını doğrulamak için üretimde kullanılan stil gereklidir. Stil verilmezse
 * başlıklara yönetici sınırı uygulanır. Etkin kaynak izinleri tüm ilk atama kararlarını göstermez.
 *
 * @param {object} composition - Aday kompozisyon.
 * @param {{ knownRefs?: Set<string>, sourcePackage?: object|null, style?: object }} [options] - Yetkili göndergeler, kaynak paketi ve kurumsal stil.
 * @returns {object} Dondurulmuş kompozisyon.
 */
export function validateReportComposition(composition, { knownRefs = null, sourcePackage, style } = {}) {
  closed(composition, ['sema', 'rapor', 'bolumler', 'ek_kaynaklar'], '$');
  if (!REPORT_COMPOSITION_SCHEMAS.includes(composition.sema)) throw new ReportCompositionError('SEMA', '$.sema');
  const v2 = composition.sema === REPORT_COMPOSITION_SCHEMA_V2;
  const report = composition.rapor;
  closed(report, ['taslak', 'donem', 'veri_ani', 'kanit_ozeti', 'kaynak_ozeti', 'tercih_ozeti', 'stil_surumu', 'yazim_sozlesmesi', ...(v2 ? ['yapi'] : [])], '$.rapor');
  if (typeof report.taslak !== 'string' || !/^[A-Za-z0-9_-]{24}$/u.test(report.taslak)) throw new ReportCompositionError('KIMLIK', '$.rapor.taslak');
  closed(report.donem, ['baslangic', 'bitis'], '$.rapor.donem');
  if (!DAY.test(report.donem.baslangic) || !DAY.test(report.donem.bitis) || report.donem.baslangic > report.donem.bitis) throw new ReportCompositionError('DONEM', '$.rapor.donem');
  if (typeof report.veri_ani !== 'string' || !report.veri_ani) throw new ReportCompositionError('ALAN', '$.rapor.veri_ani');
  if (!DIGEST.test(report.kanit_ozeti ?? '')) throw new ReportCompositionError('OZET', '$.rapor.kanit_ozeti');
  nullableDigest(report.kaynak_ozeti, '$.rapor.kaynak_ozeti');
  if (!DIGEST.test(report.tercih_ozeti ?? '')) throw new ReportCompositionError('OZET', '$.rapor.tercih_ozeti');
  if (typeof report.stil_surumu !== 'string') throw new ReportCompositionError('ALAN', '$.rapor.stil_surumu');
  if (typeof report.yazim_sozlesmesi !== 'string' || !report.yazim_sozlesmesi || report.yazim_sozlesmesi.length > 64) {
    throw new ReportCompositionError('ALAN', '$.rapor.yazim_sozlesmesi');
  }
  const sources = composition.ek_kaynaklar;
  requireCompositionSources(sources, report.kaynak_ozeti, sourcePackage);
  const sourceCount = sources?.parca_sayisi ?? 0;
  const sourceRefs = sourcePackage ? reportSourceRefs(sourcePackage) : null;
  const packagedSources = new Set((sources?.kaynaklar ?? []).map((source) => source.kimlik));
  const structure = v2 ? requireCompositionStructure(report.yapi, packagedSources) : null;
  const chunkSource = new Map((sourcePackage?.parcalar ?? []).map((chunk) => [chunk.kimlik, chunk.kaynak]));
  if (!Array.isArray(composition.bolumler) || !composition.bolumler.length || composition.bolumler.length > (v2 ? MAX_SECTIONS_V2 : REPORT_SECTION_ROLES.length)) {
    throw new ReportCompositionError('BOLUM', '$.bolumler');
  }
  const styleSections = new Map((style?.yapi?.bolumler ?? []).map((section) => [section.kimlik, section]));
  const sectionIds = new Set();
  const roles = new Set();
  const blockIds = new Set();
  const sections = Array.from(composition.bolumler, (section, index) => {
    const path = `$.bolumler[${index}]`;
    closed(section, ['kimlik', 'rol', 'baslik', 'sira', 'zorunlu', 'sahip', 'kaynaklar', 'bloklar', ...(v2 ? ['amac', 'kaynak_izni'] : [])], path);
    if (typeof section.kimlik !== 'string' || !SECTION_ID.test(section.kimlik) || sectionIds.has(section.kimlik)) throw new ReportCompositionError('KIMLIK', `${path}.kimlik`);
    const custom = v2 && REPORT_CUSTOM_SECTION_ID.test(section.kimlik);
    let heading = section.baslik;
    let purpose = section.amac;
    if (v2) {
      // v2: kurumsal kimlik kendi rolünü, özel kimlik yalnızca özel rolleri taşır; tekrarlanabilir roller dışında rol tekildir.
      const roleAllowed = custom ? REPORT_CUSTOM_SECTION_ROLES.includes(section.rol)
        : Object.hasOwn(REPORT_SECTION_ROLE_BY_ID, section.kimlik) && REPORT_SECTION_ROLE_BY_ID[section.kimlik] === section.rol;
      if (!roleAllowed || (custom && structure.kip !== 'ozel') || (roles.has(section.rol) && !REPEATABLE_ROLES_V2.has(section.rol))) throw new ReportCompositionError('ROL', `${path}.rol`);
      if (purpose !== null) {
        const normalized = normalizeReportSectionPurpose(purpose);
        if (!custom || !normalized.ok || !normalized.value) throw new ReportCompositionError('ALAN', `${path}.amac`);
        purpose = normalized.value;
      }
      if (section.kaynak_izni !== null && (!Array.isArray(section.kaynak_izni) || section.kaynak_izni.length > packagedSources.size
        || Array.from(section.kaynak_izni).some((id, index) => !packagedSources.has(id) || section.kaynak_izni.indexOf(id) !== index))) {
        throw new ReportCompositionError('KAYNAK', `${path}.kaynak_izni`);
      }
      const declared = styleSections.get(section.kimlik);
      const styleHeading = !custom && declared && (heading === declared.baslik || heading === declared.baslik_kisi);
      if (heading !== null && !styleHeading) {
        const normalized = normalizeReportSectionHeading(heading);
        if (!normalized.ok || !normalized.value) throw new ReportCompositionError('BASLIK', `${path}.baslik`);
        heading = normalized.value;
      }
    } else if (!REPORT_SECTION_ROLES.includes(section.rol) || roles.has(section.rol)) {
      throw new ReportCompositionError('ROL', `${path}.rol`);
    }
    if (section.sira !== index + 1) throw new ReportCompositionError('SIRA', `${path}.sira`);
    if (typeof section.zorunlu !== 'boolean' || ((custom || (v2 ? REQUIRED_V2_IDS.includes(section.kimlik) : REPORT_REQUIRED_SECTION_ROLES.includes(section.rol))) && !section.zorunlu)) throw new ReportCompositionError('ZORUNLU', `${path}.zorunlu`);
    if (!['model', 'sunucu'].includes(section.sahip)) throw new ReportCompositionError('SAHIP', `${path}.sahip`);
    const serverSection = section.rol === 'kaynak_yontem' || section.rol === 'ekler';
    if (serverSection !== (section.sahip === 'sunucu')) throw new ReportCompositionError('SAHIP', `${path}.sahip`);
    if (section.baslik === null ? section.rol !== 'kaynak_yontem' : (typeof section.baslik !== 'string' || !section.baslik.trim())) {
      throw new ReportCompositionError('BASLIK', `${path}.baslik`);
    }
    sectionIds.add(section.kimlik);
    roles.add(section.rol);
    if (!Array.isArray(section.bloklar) || !section.bloklar.length || section.bloklar.length > 32) throw new ReportCompositionError('BLOK', `${path}.bloklar`);
    let narrative = 0;
    const blocks = Array.from(section.bloklar, (block, blockIndex) => {
      const blockPath = `${path}.bloklar[${blockIndex}]`;
      closed(block, ['kimlik', 'tur', 'sira', 'sahip', 'icerik', 'kaynaklar'], blockPath);
      if (typeof block.kimlik !== 'string' || block.kimlik !== `${section.kimlik}:${block.icerik}` || blockIds.has(block.kimlik)) throw new ReportCompositionError('KIMLIK', `${blockPath}.kimlik`);
      if (!REPORT_BLOCK_TYPES.includes(block.tur)) throw new ReportCompositionError('TUR', `${blockPath}.tur`);
      if (!REPORT_BLOCK_OWNERS.includes(block.sahip)) throw new ReportCompositionError('SAHIP', `${blockPath}.sahip`);
      const rule = Object.hasOwn(REPORT_BLOCK_CONTENT_RULES, block.icerik) ? REPORT_BLOCK_CONTENT_RULES[block.icerik] : null;
      if (!rule || (v2 && block.icerik === 'one_cikan_tespit' && section.kimlik !== 'yonetici_degerlendirmesi')
        || !rule.turler.includes(block.tur) || !rule.sahipler.includes(block.sahip)) throw new ReportCompositionError('ICERIK', `${blockPath}.icerik`);
      if (block.sira !== blockIndex + 1) throw new ReportCompositionError('SIRA', `${blockPath}.sira`);
      // v2: sunucu blokları rol yerine kurumsal bölüm kimliğine bağlıdır (özel faaliyet bölümü Tablo 1 taşıyamaz).
      const serverRole = v2 ? REPORT_SECTION_ROLE_BY_ID[section.kimlik] : section.rol;
      if (block.sahip === 'sunucu' ? !SERVER_BLOCKS_BY_ROLE[serverRole]?.includes(block.icerik) : serverSection) {
        throw new ReportCompositionError('SAHIP', `${blockPath}.sahip`);
      }
      if (block.icerik === 'anlati') narrative += 1;
      const refs = refsOf(block.kaynaklar, `${blockPath}.kaynaklar`, knownRefs, sourceCount, sourceRefs);
      // Sunucu bloğu değerini kanıt paketinden kendisi hesaplar; model göndergesi taşımaz.
      if (block.sahip === 'sunucu' && refs.length) throw new ReportCompositionError('GONDERGE', `${blockPath}.kaynaklar`);
      blockIds.add(block.kimlik);
      return Object.freeze({ kimlik: block.kimlik, tur: block.tur, sira: block.sira, sahip: block.sahip, icerik: block.icerik, kaynaklar: refs });
    });
    if (serverSection ? narrative !== 0 : narrative !== 1) throw new ReportCompositionError('BLOK', `${path}.bloklar`);
    if (section.rol === 'kaynak_yontem' && (blocks.length !== 1 || blocks[0].icerik !== 'kaynak_notu')) throw new ReportCompositionError('BLOK', `${path}.bloklar`);
    const sectionRefs = refsOf(section.kaynaklar, `${path}.kaynaklar`, knownRefs, sourceCount, sourceRefs);
    const blockRefs = new Set(blocks.flatMap((block) => block.kaynaklar));
    if (sectionRefs.length !== blockRefs.size || sectionRefs.some((ref) => !blockRefs.has(ref))) throw new ReportCompositionError('GONDERGE', `${path}.kaynaklar`);
    if (v2 && section.kaynak_izni !== null) {
      // Kaynak paketi yoksa özet, parçanın hangi belgeye ait olduğunu doğrulamak için yeterli değildir.
      sectionRefs.forEach((ref, refIndex) => {
        if (REPORT_SOURCE_REF_PATTERN.test(ref) && !section.kaynak_izni.includes(chunkSource.get(ref))) throw new ReportCompositionError('GONDERGE', `${path}.kaynaklar[${refIndex}]`);
      });
    }
    if (v2 && serverSection && (section.amac !== null || section.kaynak_izni !== null)) throw new ReportCompositionError('ALAN', path);
    return Object.freeze({
      kimlik: section.kimlik, rol: section.rol, baslik: heading, sira: section.sira, zorunlu: section.zorunlu, sahip: section.sahip,
      kaynaklar: sectionRefs, bloklar: Object.freeze(blocks),
      ...(v2 ? { amac: purpose, kaynak_izni: section.kaynak_izni === null ? null : Object.freeze([...section.kaynak_izni]) } : {})
    });
  });
  for (const required of v2 ? REQUIRED_V2_IDS : REPORT_REQUIRED_SECTION_ROLES) {
    if (!(v2 ? sectionIds : roles).has(required)) throw new ReportCompositionError('ROL_EKSIK', `$.bolumler:${required}`);
  }
  // Açılış ilk, kapanış son anlatı bölümüdür; kaynak notu anlatıdan sonra, ekler en sondadır.
  const order = sections.map((section) => section.rol);
  const modelSections = sections.filter((section) => section.sahip === 'model');
  if (order[0] !== 'yonetici_degerlendirmesi' || modelSections.at(-1)?.rol !== 'genel_sonuc') throw new ReportCompositionError('SIRA', '$.bolumler');
  const sourceIndex = order.indexOf('kaynak_yontem');
  if (sourceIndex < modelSections.length || (roles.has('ekler') ? order.at(-1) !== 'ekler' || sourceIndex !== order.length - 2 : sourceIndex !== order.length - 1)) {
    throw new ReportCompositionError('SIRA', '$.bolumler');
  }
  if (v2) {
    // Başlıklar raporda tekildir (teknik eşdeğerlik: NFC + Türkçe küçük harf + boşluk daraltma).
    if (structure.kip === 'akilli') {
      const canonical = REPORT_CANONICAL_NARRATIVE_SECTIONS.filter((id) => sectionIds.has(id));
      if (canonical.some((id, index) => id !== modelSections[index]?.kimlik)) throw new ReportCompositionError('SIRA', '$.bolumler');
    }
    const headingKeys = new Set();
    const reservedKeys = new Set(REPORT_RESERVED_HEADINGS.map(reportHeadingKey));
    const restricted = sections.some((section) => section.kaynak_izni !== null);
    const limitedSources = new Set();
    if (restricted) {
      const permitted = new Set(sections.flatMap((section) => section.kaynak_izni ?? []));
      if (permitted.size !== packagedSources.size) throw new ReportCompositionError('KAYNAK', '$.bolumler');
      for (const id of permitted) {
        if (modelSections.some(({ kaynak_izni }) => kaynak_izni && !kaynak_izni.includes(id))) limitedSources.add(id);
      }
    }
    for (const [index, section] of sections.entries()) {
      if (section.sahip === 'model' && (section.kaynak_izni !== null ? structure.kip !== 'ozel' : restricted)) {
        throw new ReportCompositionError('KAYNAK', `$.bolumler[${index}].kaynak_izni`);
      }
      if (!section.zorunlu && section.kaynak_izni?.some((id) => limitedSources.has(id))) {
        throw new ReportCompositionError('ZORUNLU', `$.bolumler[${index}].zorunlu`);
      }
      if (section.baslik === null) continue;
      const key = reportHeadingKey(section.baslik);
      if (headingKeys.has(key) || (section.sahip === 'model' && reservedKeys.has(key))) throw new ReportCompositionError('BASLIK', `$.bolumler[${index}].baslik`);
      headingKeys.add(key);
    }
  }
  return Object.freeze({
    sema: composition.sema,
    rapor: Object.freeze({ ...report, donem: Object.freeze({ ...report.donem }), ...(structure ? { yapi: structure } : {}) }),
    bolumler: Object.freeze(sections),
    ek_kaynaklar: sources === null ? null : Object.freeze({
      sema: sources.sema,
      kaynaklar: Object.freeze(sources.kaynaklar.map((source) => Object.freeze({ ...source }))),
      parca_sayisi: sources.parca_sayisi
    })
  });
}

function uniqueRefs(list) {
  return [...new Set(list)];
}

/**
 * Bugünkü yapıdan kompozisyonu kurar: bölümler kurumsal stilin sırasıyla, anlatı bölümleri plandan (kapatılan ya da
 * boşaltılan isteğe bağlı bölüm yer almaz), sunucu blokları sunum kararlarından gelir. Anlatı göndergeleri yazarın
 * doğrulanmış özgün taslağındandır (elle düzenleme göndergeleri değiştirmez; onay sürüm bağıyla ayrıca korunur).
 *
 * @param {object} input - `{ draftId, style, plan, draft, activeSections, serverBlocks, period, dataInstant, digests, sourcePackage }`.
 * @returns {object} Doğrulanmış kompozisyon.
 */
export function buildReportComposition({ draftId, style, plan, draft, activeSections = null, serverBlocks, period, dataInstant, digests, sourcePackage = null, knownRefs = null }) {
  const planById = new Map(plan.bolumler.map((section) => [section.kimlik, section]));
  const draftById = new Map((draft?.bolumler ?? []).map((section) => [section.kimlik, section]));
  const active = activeSections ? new Set(activeSections) : null;
  const structure = plan.yapi ?? null;
  const sections = [];
  // Anlatı bölümleri planın sırasıyla (E1'de kurumsal stil sırasıyla aynıdır), sunucu bölümleri stil sırasıyla gelir.
  const styleById = new Map(style.yapi.bolumler.map((declared) => [declared.kimlik, declared]));
  const ordered = [
    ...plan.bolumler.map((section) => styleById.get(section.kimlik) ?? { kimlik: section.kimlik, sahip: 'model' }),
    ...style.yapi.bolumler.filter((declared) => declared.sahip === 'sunucu')
  ];
  for (const declared of ordered) {
    const role = structure ? (declared.sahip === 'sunucu' ? REPORT_SECTION_ROLE_BY_ID[declared.kimlik] : planById.get(declared.kimlik)?.rol) : REPORT_SECTION_ROLE_BY_ID[declared.kimlik];
    if (!role) continue;
    const serverSection = declared.sahip === 'sunucu';
    if (!serverSection) {
      const planned = planById.get(declared.kimlik);
      if (!planned || (active && !active.has(declared.kimlik) && !planned.zorunlu)) continue;
    } else if (role === 'ekler' && !serverBlocks.ekler) {
      continue;
    }
    const planned = planById.get(declared.kimlik);
    const written = draftById.get(declared.kimlik);
    const blocks = [];
    if (!serverSection) {
      // Öne çıkan tespit bölümün ilk cümlesidir; anlatı, serbest bileşenler ve sunucu blokları onu izler.
      if (written?.one_cikan_tespit) {
        blocks.push({ icerik: 'one_cikan_tespit', tur: 'vurgu_kutusu', sahip: 'model', kaynaklar: uniqueRefs(written.one_cikan_tespit.kanitlar ?? []) });
      }
      blocks.push({ icerik: 'anlati', tur: 'paragraf', sahip: 'model', kaynaklar: uniqueRefs((written?.paragraflar ?? []).flatMap((paragraph) => paragraph.kanitlar ?? [])) });
    }
    for (const content of SERVER_BLOCKS_BY_ROLE[REPORT_SECTION_ROLE_BY_ID[declared.kimlik]] ?? []) {
      const flag = SERVER_BLOCK_FLAG[content];
      if (flag && !serverBlocks[flag]) continue;
      blocks.push({ icerik: content, tur: REPORT_BLOCK_CONTENT_RULES[content].turler[0], sahip: 'sunucu', kaynaklar: [] });
    }
    const numbered = blocks.map((block, index) => ({ kimlik: `${declared.kimlik}:${block.icerik}`, tur: block.tur, sira: index + 1, sahip: block.sahip, icerik: block.icerik, kaynaklar: block.kaynaklar }));
    sections.push({
      kimlik: declared.kimlik,
      rol: role,
      baslik: serverSection ? (declared.baslik ?? null) : planned.baslik,
      sira: sections.length + 1,
      zorunlu: serverSection ? declared.zorunlu === true : planned.zorunlu,
      sahip: serverSection ? 'sunucu' : 'model',
      kaynaklar: uniqueRefs(numbered.flatMap((block) => block.kaynaklar)),
      bloklar: numbered,
      ...(structure ? {
        amac: serverSection ? null : (planned.amac ?? null),
        kaynak_izni: serverSection || !Array.isArray(planned.ek_kaynaklar) ? null : [...planned.ek_kaynaklar]
      } : {})
    });
  }
  return validateReportComposition({
    sema: structure ? REPORT_COMPOSITION_SCHEMA_V2 : REPORT_COMPOSITION_SCHEMA,
    rapor: {
      taslak: draftId,
      donem: { baslangic: period.baslangic, bitis: period.bitis },
      veri_ani: dataInstant,
      kanit_ozeti: digests.kanit,
      kaynak_ozeti: digests.kaynak ?? null,
      tercih_ozeti: digests.tercih,
      stil_surumu: plan.stil_surumu,
      yazim_sozlesmesi: plan.sozlesme,
      ...(structure ? { yapi: { surum: structure.surum, kip: structure.kip, yaklasim: structure.yaklasim, haric_kaynaklar: [...structure.haric_kaynaklar] } } : {})
    },
    bolumler: sections,
    ek_kaynaklar: summarizedSources(sourcePackage)
  }, { knownRefs, sourcePackage, style });
}
