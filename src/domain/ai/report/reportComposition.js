import { REPORT_NARRATIVE_LIMITS } from './reportRequest.js';
import { REPORT_SOURCE_FILE_TYPES, REPORT_SOURCE_LIMITS, REPORT_SOURCE_REF_PATTERN, REPORT_SOURCE_SCHEMA, reportSourceRefs } from './reportSources.js';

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
 */

export const REPORT_COMPOSITION_SCHEMA = '4i-kompozisyon-1';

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
 * ve listeler bu bloğun kapalı zengin metin yapısındadır); kalan bileşenlerin ayrı blok olarak üretimi 4I-E3'tedir.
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

/** Bölüme bağlı sunucu bloklarının bugünkü şablondaki yeri (stil yer tutucularıyla aynı sıra). */
const SERVER_BLOCKS_BY_ROLE = Object.freeze({
  yonetici_degerlendirmesi: ['gosterge_kartlari'],
  one_cikan_gelismeler: ['sekil_1'],
  faaliyet_ilerleme: ['tablo_1'],
  kaynak_yontem: ['kaynak_notu'],
  ekler: ['ek_a']
});
const SERVER_BLOCK_FLAG = Object.freeze({ gosterge_kartlari: 'kartlar', sekil_1: 'sekil1', tablo_1: 'tablo1', ek_a: 'ekler', kaynak_notu: null });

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

function nullableDigest(value, path) {
  if (value !== null && (typeof value !== 'string' || !DIGEST.test(value))) throw new ReportCompositionError('OZET', path);
  return value;
}

/**
 * Kompozisyonu kapalı şemayla doğrular. `knownRefs` verilirse anlatı göndergeleri bu kümeyle sınırlanır.
 *
 * @param {object} composition - Aday kompozisyon.
 * @param {{ knownRefs?: Set<string>, sourcePackage?: object|null }} [options] - Doğrulanmış yetkili göndergeler ve kaynak paketi.
 * @returns {object} Dondurulmuş kompozisyon.
 */
export function validateReportComposition(composition, { knownRefs = null, sourcePackage } = {}) {
  closed(composition, ['sema', 'rapor', 'bolumler', 'ek_kaynaklar'], '$');
  if (composition.sema !== REPORT_COMPOSITION_SCHEMA) throw new ReportCompositionError('SEMA', '$.sema');
  const report = composition.rapor;
  closed(report, ['taslak', 'donem', 'veri_ani', 'kanit_ozeti', 'kaynak_ozeti', 'tercih_ozeti', 'stil_surumu', 'yazim_sozlesmesi'], '$.rapor');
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
  if (!Array.isArray(composition.bolumler) || !composition.bolumler.length || composition.bolumler.length > REPORT_SECTION_ROLES.length) {
    throw new ReportCompositionError('BOLUM', '$.bolumler');
  }
  const sectionIds = new Set();
  const roles = new Set();
  const blockIds = new Set();
  const sections = composition.bolumler.map((section, index) => {
    const path = `$.bolumler[${index}]`;
    closed(section, ['kimlik', 'rol', 'baslik', 'sira', 'zorunlu', 'sahip', 'kaynaklar', 'bloklar'], path);
    if (typeof section.kimlik !== 'string' || !SECTION_ID.test(section.kimlik) || sectionIds.has(section.kimlik)) throw new ReportCompositionError('KIMLIK', `${path}.kimlik`);
    if (!REPORT_SECTION_ROLES.includes(section.rol) || roles.has(section.rol)) throw new ReportCompositionError('ROL', `${path}.rol`);
    if (section.sira !== index + 1) throw new ReportCompositionError('SIRA', `${path}.sira`);
    if (typeof section.zorunlu !== 'boolean' || (REPORT_REQUIRED_SECTION_ROLES.includes(section.rol) && !section.zorunlu)) throw new ReportCompositionError('ZORUNLU', `${path}.zorunlu`);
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
    const blocks = section.bloklar.map((block, blockIndex) => {
      const blockPath = `${path}.bloklar[${blockIndex}]`;
      closed(block, ['kimlik', 'tur', 'sira', 'sahip', 'icerik', 'kaynaklar'], blockPath);
      if (typeof block.kimlik !== 'string' || block.kimlik !== `${section.kimlik}:${block.icerik}` || blockIds.has(block.kimlik)) throw new ReportCompositionError('KIMLIK', `${blockPath}.kimlik`);
      if (!REPORT_BLOCK_TYPES.includes(block.tur)) throw new ReportCompositionError('TUR', `${blockPath}.tur`);
      if (!REPORT_BLOCK_OWNERS.includes(block.sahip)) throw new ReportCompositionError('SAHIP', `${blockPath}.sahip`);
      const rule = Object.hasOwn(REPORT_BLOCK_CONTENT_RULES, block.icerik) ? REPORT_BLOCK_CONTENT_RULES[block.icerik] : null;
      if (!rule || !rule.turler.includes(block.tur) || !rule.sahipler.includes(block.sahip)) throw new ReportCompositionError('ICERIK', `${blockPath}.icerik`);
      if (block.sira !== blockIndex + 1) throw new ReportCompositionError('SIRA', `${blockPath}.sira`);
      if (block.sahip === 'sunucu' ? !SERVER_BLOCKS_BY_ROLE[section.rol]?.includes(block.icerik) : serverSection) {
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
    return Object.freeze({
      kimlik: section.kimlik, rol: section.rol, baslik: section.baslik, sira: section.sira, zorunlu: section.zorunlu, sahip: section.sahip,
      kaynaklar: sectionRefs, bloklar: Object.freeze(blocks)
    });
  });
  for (const role of REPORT_REQUIRED_SECTION_ROLES) {
    if (!roles.has(role)) throw new ReportCompositionError('ROL_EKSIK', `$.bolumler:${role}`);
  }
  // Açılış ilk, kapanış son anlatı bölümüdür; kaynak notu anlatıdan sonra, ekler en sondadır.
  const order = sections.map((section) => section.rol);
  const modelRoles = sections.filter((section) => section.sahip === 'model').map((section) => section.rol);
  if (order[0] !== 'yonetici_degerlendirmesi' || modelRoles.at(-1) !== 'genel_sonuc') throw new ReportCompositionError('SIRA', '$.bolumler');
  const sourceIndex = order.indexOf('kaynak_yontem');
  if (sourceIndex < modelRoles.length || (roles.has('ekler') ? order.at(-1) !== 'ekler' || sourceIndex !== order.length - 2 : sourceIndex !== order.length - 1)) {
    throw new ReportCompositionError('SIRA', '$.bolumler');
  }
  return Object.freeze({
    sema: REPORT_COMPOSITION_SCHEMA,
    rapor: Object.freeze({ ...report, donem: Object.freeze({ ...report.donem }) }),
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
  const sections = [];
  for (const declared of style.yapi.bolumler) {
    const role = REPORT_SECTION_ROLE_BY_ID[declared.kimlik];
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
      blocks.push({ icerik: 'anlati', tur: 'paragraf', sahip: 'model', kaynaklar: uniqueRefs((written?.paragraflar ?? []).flatMap((paragraph) => paragraph.kanitlar ?? [])) });
    }
    for (const content of SERVER_BLOCKS_BY_ROLE[role] ?? []) {
      const flag = SERVER_BLOCK_FLAG[content];
      if (flag && !serverBlocks[flag]) continue;
      blocks.push({ icerik: content, tur: REPORT_BLOCK_CONTENT_RULES[content].turler[0], sahip: 'sunucu', kaynaklar: [] });
    }
    if (!serverSection && written?.one_cikan_tespit) {
      blocks.push({ icerik: 'one_cikan_tespit', tur: 'vurgu_kutusu', sahip: 'model', kaynaklar: uniqueRefs(written.one_cikan_tespit.kanitlar ?? []) });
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
      bloklar: numbered
    });
  }
  return validateReportComposition({
    sema: REPORT_COMPOSITION_SCHEMA,
    rapor: {
      taslak: draftId,
      donem: { baslangic: period.baslangic, bitis: period.bitis },
      veri_ani: dataInstant,
      kanit_ozeti: digests.kanit,
      kaynak_ozeti: digests.kaynak ?? null,
      tercih_ozeti: digests.tercih,
      stil_surumu: plan.stil_surumu,
      yazim_sozlesmesi: plan.sozlesme
    },
    bolumler: sections,
    ek_kaynaklar: summarizedSources(sourcePackage)
  }, { knownRefs, sourcePackage });
}
