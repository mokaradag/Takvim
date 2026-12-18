/**
 * Bilgin Aşama 4I-E3A — rapor bileşenleri sözleşmesi (`rapor-bileseni-1`) ve bölüm bazlı sunum tercihleri
 * (`bolum-sunumu-1`) için deterministik sözleşme sınamaları (Katman A).
 *
 * Yalnızca yapısal güvenceler sınanır: kapalı küme, kararlı hata kodu ve alan yolu, sahiplik ve köken, tipli değer,
 * gönderge izni, kanonik gidiş-dönüş, v1/v2 izdüşümü ve üretim girişlerinin yeni alanları reddetmesi. Anlamsal yorum
 * (modelin işi) sınanmaz. Bütün girdiler sentetiktir.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const components = await import('../src/domain/ai/report/reportComponents.js');
const presentation = await import('../src/domain/ai/report/reportSectionPresentation.js');
const composition = await import('../src/domain/ai/report/reportComposition.js');
const structureModule = await import('../src/domain/ai/report/reportStructure.js');
const studioConfig = await import('../src/domain/ai/report/reportStudioConfig.js');

const {
  REPORT_COMPONENT_CONTENT_RULES,
  REPORT_COMPONENT_ERROR_MESSAGES,
  REPORT_COMPONENT_LIMITS,
  REPORT_COMPONENT_MAX_PER_SECTION,
  REPORT_COMPONENT_SCHEMA,
  REPORT_COMPONENT_TYPES,
  canonicalReportComponentsJson,
  nextReportComponentId,
  projectReportCompositionComponents,
  reportComponentId,
  validateReportComponent,
  validateReportSectionComponents
} = components;
const {
  REPORT_SECTION_PRESENTATION_ERROR_MESSAGES,
  checkComponentsWithinPresentation,
  removeSectionPresentation,
  resolveSectionPresentation,
  sectionPresentationConflicts,
  validateSectionPresentation
} = presentation;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sha = (value) => createHash('sha256').update(value).digest('hex');
const NOW = new Date('2026-12-10T08:00:00Z');
const PERIOD = { baslangic: '2026-11-30', bitis: '2026-12-06' };
const CANONICAL = structureModule.REPORT_CANONICAL_NARRATIVE_SECTIONS;

// ---------------------------------------------------------------- yardımcılar

const value = (deger, birim = 'adet', overrides = {}) => ({
  tur: 'deger', deger, birim, donem: { ...PERIOD }, kapsam: { tur: 'rapor' }, kaynak: 'rota', kanitlar: ['F1'], ...overrides
});

/** Serbest bileşen; zarf göndergeleri yükün sıralı tekil birleşiminden hesaplanır. */
function free(section, type, ordinal, sira, sahip, veri) {
  let kaynaklar = [];
  try {
    kaynaklar = components.reportComponentPayloadRefs(type, veri);
  } catch {
    // Biçimsiz yükte zarf boş kalır; sınama yük hatasını ayrıca bekler.
  }
  return { kimlik: `${section}:${type}.${ordinal}`, tur: type, sira, sahip, icerik: 'bilesen', kaynaklar, veri };
}

const narrative = (section, sahip = 'model', refs = ['E1']) => ({ kimlik: `${section}:anlati`, tur: 'paragraf', sira: 1, sahip, icerik: 'anlati', kaynaklar: refs, veri: null });
const list = (bolum, bilesenler) => ({ sema: REPORT_COMPONENT_SCHEMA, bolum, bilesenler });
const section = (kimlik, extra = {}) => ({ bolum: { kimlik, ...extra } });

/** Sekiz türün tamamını (tablo ve grafik iki örnekle) taşıyan sunucu listesi. */
function allTypesServerList() {
  const id = 'faaliyetler';
  const items = [
    narrative(id),
    free(id, 'alt_baslik', 1, 2, 'sunucu', { metin: 'Kuzey hattı' }),
    free(id, 'paragraf', 1, 3, 'sunucu', { metin: 'Haftanın sunucu notu.', kanitlar: ['E2'] }),
    free(id, 'madde_listesi', 1, 4, 'sunucu', { ogeler: [{ metin: 'Tedarik onayı', kanitlar: ['E3'] }, { metin: 'Test ortamı', kanitlar: [] }] }),
    free(id, 'numarali_liste', 1, 5, 'sunucu', { ogeler: [{ metin: 'Önce sözleşme', kanitlar: ['E4'] }] }),
    free(id, 'tablo', 1, 6, 'sunucu', {
      baslik: 'İş akışı durumu',
      sutunlar: [{ kimlik: 'akis', baslik: 'İş akışı', tur: 'metin' }, { kimlik: 'biten', baslik: 'Tamamlanan', tur: 'olcu', birim: 'adet' }],
      satirlar: [
        { hucreler: [{ tur: 'metin', metin: 'Altyapı' }, value(7)], kanitlar: [] },
        { hucreler: [{ tur: 'metin', metin: 'Veri' }, { tur: 'bos' }], kanitlar: ['E5'] }
      ]
    }),
    free(id, 'tablo', 2, 7, 'sunucu', {
      baslik: 'Termin',
      sutunlar: [{ kimlik: 'gun', baslik: 'Gecikme', tur: 'olcu', birim: 'gun' }],
      satirlar: [{ hucreler: [value(-2, 'gun', { kanitlar: ['E6'] })], kanitlar: [] }]
    }),
    free(id, 'gosterge_karti', 1, 8, 'sunucu', { kartlar: [{ etiket: 'Tamamlanan', olcu: value(12) }, { etiket: 'Oran', olcu: value(62.5, 'yuzde', { kanitlar: ['F2'] }) }] }),
    free(id, 'grafik', 1, 9, 'sunucu', {
      baslik: 'Haftalık tamamlanma', cizim: 'cubuk', birim: 'adet',
      seriler: [{ ad: 'Tamamlanan', noktalar: [{ etiket: '1. hafta', olcu: value(3) }, { etiket: '2. hafta', olcu: { tur: 'bos' } }] }]
    }),
    free(id, 'grafik', 2, 10, 'sunucu', {
      baslik: 'Saat', cizim: 'cizgi', birim: 'saat',
      seriler: [{ ad: 'Efor', noktalar: [{ etiket: 'Pzt', olcu: value(7.25, 'saat') }] }]
    }),
    free(id, 'vurgu_kutusu', 1, 11, 'sunucu', { nitelik: 'karar_ihtiyaci', metin: 'Tedarik kararı bekleniyor.', kanitlar: ['E7'] }),
    { kimlik: 'faaliyetler:tablo_1', tur: 'tablo', sira: 12, sahip: 'sunucu', icerik: 'tablo_1', kaynaklar: [], veri: null }
  ];
  return list(id, items);
}

function rejects(work, code, pathValue) {
  assert.throws(work, (error) => {
    assert.equal(error.name, 'ReportComponentError', error.stack);
    assert.equal(error.code, code, `${error.code} (${error.path}) ≠ ${code}`);
    if (pathValue !== undefined) assert.equal(error.path, pathValue);
    assert.equal(error.message, REPORT_COMPONENT_ERROR_MESSAGES[code]);
    return true;
  });
}

function rejectsPreference(work, code, pathValue) {
  assert.throws(work, (error) => {
    assert.equal(error.name, 'ReportSectionPresentationError');
    assert.equal(error.code, code, `${error.code} (${error.path}) ≠ ${code}`);
    if (pathValue !== undefined) assert.equal(error.path, pathValue);
    assert.equal(error.message, REPORT_SECTION_PRESENTATION_ERROR_MESSAGES[code]);
    return true;
  });
}

const withComponent = (raw, index, patch) => {
  const copy = structuredClone(raw);
  copy.bilesenler[index] = typeof patch === 'function' ? patch(copy.bilesenler[index]) : { ...copy.bilesenler[index], ...patch };
  return copy;
};

function customStructure({ closed = [], custom = [{ kimlik: 'ozel_1', rol: 'ozel', baslik: 'Tedarik ve Sözleşmeler' }], kip = 'ozel' } = {}) {
  const sections = [...CANONICAL.slice(0, -1).map((kimlik) => ({ kimlik })), ...custom, { kimlik: 'genel_sonuc' }];
  return structureModule.resolveReportStructure(kip === 'ozel' ? { kip, yaklasim: 'proje', bolumler: sections } : { kip, yaklasim: 'faaliyet' }, { closedSections: closed });
}

// ---------------------------------------------------------------- sürüm ve kapalı kümeler

test('bileşen sözleşmesi: sekiz tür ve sahipler kompozisyonun kapalı kümeleridir; v1/v2 içerik kuralları değişmez', () => {
  assert.equal(REPORT_COMPONENT_TYPES, composition.REPORT_BLOCK_TYPES);
  assert.deepEqual([...REPORT_COMPONENT_TYPES], ['paragraf', 'alt_baslik', 'madde_listesi', 'numarali_liste', 'tablo', 'gosterge_karti', 'grafik', 'vurgu_kutusu']);
  assert.equal(components.REPORT_COMPONENT_OWNERS, composition.REPORT_BLOCK_OWNERS);
  assert.deepEqual(Object.keys(composition.REPORT_BLOCK_CONTENT_RULES), ['anlati', 'one_cikan_tespit', 'gosterge_kartlari', 'sekil_1', 'tablo_1', 'ek_a', 'kaynak_notu']);
  assert.deepEqual(Object.keys(REPORT_COMPONENT_CONTENT_RULES), [...Object.keys(composition.REPORT_BLOCK_CONTENT_RULES), 'bilesen']);
  for (const [key, rule] of Object.entries(composition.REPORT_BLOCK_CONTENT_RULES)) assert.equal(REPORT_COMPONENT_CONTENT_RULES[key], rule, key);
  assert.ok(Object.isFrozen(REPORT_COMPONENT_CONTENT_RULES) && Object.isFrozen(REPORT_COMPONENT_MAX_PER_SECTION));
  assert.deepEqual(Object.keys(REPORT_COMPONENT_MAX_PER_SECTION), [...REPORT_COMPONENT_TYPES]);
  assert.equal(REPORT_COMPONENT_LIMITS.paragraphChars, 4000);
  assert.equal(REPORT_COMPONENT_MAX_PER_SECTION.paragraf, 14);
  assert.equal(REPORT_COMPONENT_SCHEMA, 'rapor-bileseni-1');
});

test('kompozisyon v1/v2 doğrulayıcısı serbest bileşeni ve yük alanını hâlâ reddeder (sessiz anlam değişikliği yok)', () => {
  const view = projectReportCompositionComponents;
  assert.equal(typeof view, 'function');
  const v1Block = { kimlik: 'faaliyetler:bilesen', tur: 'tablo', sira: 2, sahip: 'model', icerik: 'bilesen', kaynaklar: [] };
  const base = JSON.parse(fs.readFileSync(path.join(ROOT, 'test/fixtures/executive-report-component-composition-v1.json'), 'utf8'));
  assert.ok(composition.validateReportComposition(structuredClone(base)));
  const withFree = structuredClone(base);
  withFree.bolumler.find((entry) => entry.kimlik === 'faaliyetler').bloklar.push({ ...v1Block, sira: withFree.bolumler.find((entry) => entry.kimlik === 'faaliyetler').bloklar.length + 1 });
  assert.throws(() => composition.validateReportComposition(withFree), { name: 'ReportCompositionError', code: 'ICERIK' });
  const withPayload = structuredClone(base);
  withPayload.bolumler[0].bloklar[0].veri = null;
  assert.throws(() => composition.validateReportComposition(withPayload), { name: 'ReportCompositionError', code: 'ALAN' });
});

// ---------------------------------------------------------------- kanonik gidiş-dönüş

test('sekiz türün sunucu örnekleri kanonik gidiş-dönüşte aynı kalır; NFD ve alan sırası özeti değiştirmez', () => {
  const raw = allTypesServerList();
  const options = section('faaliyetler');
  const canonicalJson = canonicalReportComponentsJson(raw, options);
  const parsed = JSON.parse(canonicalJson);
  assert.equal(canonicalReportComponentsJson(parsed, options), canonicalJson);
  assert.deepEqual(parsed.bilesenler.map((entry) => entry.tur), ['paragraf', 'alt_baslik', 'paragraf', 'madde_listesi', 'numarali_liste', 'tablo', 'tablo', 'gosterge_karti', 'grafik', 'grafik', 'vurgu_kutusu', 'tablo']);
  // Ayrışık Türkçe karakter (NFD), baş/son boşluk ve farklı alan sırası aynı kanonik metne iner.
  const variant = structuredClone(raw);
  variant.bilesenler[1].veri.metin = '  Kuzey hattı  '.normalize('NFD');
  variant.bilesenler[10] = Object.fromEntries(Object.entries(variant.bilesenler[10]).reverse());
  variant.bilesenler[10].veri = { kanitlar: ['E7'], metin: 'Tedarik kararı bekleniyor.'.normalize('NFD'), nitelik: 'karar_ihtiyaci' };
  assert.notEqual(JSON.stringify(variant), JSON.stringify(raw));
  assert.equal(sha(canonicalReportComponentsJson(variant, options)), sha(canonicalJson));
  // Eksi sıfır kanonik biçimde sıfırdır; doğrulanan çıktı dondurulmuştur.
  const minusZero = withComponent(raw, 6, (entry) => ({ ...entry, veri: { ...entry.veri, satirlar: [{ hucreler: [value(-0, 'gun', { kanitlar: ['E6'] })], kanitlar: [] }] } }));
  const validated = validateReportSectionComponents(minusZero, options);
  assert.ok(Object.is(validated.bilesenler[6].veri.satirlar[0].hucreler[0].deger, 0));
  assert.ok(Object.isFrozen(validated.bilesenler[6].veri.satirlar[0].hucreler[0]));
  assert.deepEqual(validated.bilesenler[5].kaynaklar, ['F1', 'E5']);
});

test('model listesi göndergeli paragraf, liste, tablo, kart, grafik ve vurgu kutusu taşıyabilir; sayı yalnız göndergeyle anılır', () => {
  const id = 'ozel_1';
  const raw = list(id, [
    free(id, 'paragraf', 1, 1, 'model', { metin: 'Tedarik sürecinde iki karar bekleniyor.', kanitlar: ['E1', 'B2'] }),
    free(id, 'alt_baslik', 1, 2, 'model', { metin: 'Bekleyen kararlar' }),
    free(id, 'numarali_liste', 1, 3, 'model', { ogeler: [{ metin: 'Lisans onayı', kanitlar: ['E2'] }, { metin: 'Kurulum tarihi', kanitlar: ['E3'] }] }),
    free(id, 'tablo', 1, 4, 'model', {
      baslik: 'Karar listesi',
      sutunlar: [{ kimlik: 'karar', baslik: 'Karar', tur: 'metin' }, { kimlik: 'gecikme', baslik: 'Gecikme', tur: 'olcu', birim: 'gun' }],
      satirlar: [{ hucreler: [{ tur: 'metin', metin: 'Lisans' }, { tur: 'gonderge', gonderge: 'F3' }], kanitlar: ['E2'] }]
    }),
    free(id, 'gosterge_karti', 1, 5, 'model', { kartlar: [{ etiket: 'Açık karar', olcu: { tur: 'gonderge', gonderge: 'F4' } }] }),
    free(id, 'grafik', 1, 6, 'model', { baslik: 'Kararlar', cizim: 'yatay_cubuk', birim: 'adet', seriler: [{ ad: 'Açık', noktalar: [{ etiket: 'Tedarik', olcu: { tur: 'gonderge', gonderge: 'F5' } }] }] }),
    free(id, 'vurgu_kutusu', 1, 7, 'model', { nitelik: 'risk', metin: 'Lisans gecikirse kurulum kayar.', kanitlar: ['E2'] })
  ]);
  const chunkSources = new Map([['B2', 'Y1']]);
  const validated = validateReportSectionComponents(raw, { ...section(id, { rol: 'ozel', kaynak_izni: ['Y0', 'Y1'] }), koken: 'model', chunkSources });
  assert.deepEqual(validated.bilesenler.map((entry) => entry.kimlik), ['ozel_1:paragraf.1', 'ozel_1:alt_baslik.1', 'ozel_1:numarali_liste.1', 'ozel_1:tablo.1', 'ozel_1:gosterge_karti.1', 'ozel_1:grafik.1', 'ozel_1:vurgu_kutusu.1']);
  assert.deepEqual(validated.bilesenler[3].kaynaklar, ['F3', 'E2']);
  // Aynı bölümde aynı türün birden çok örneği: iki tablo, on dört paragraf sınırı.
  const many = list('faaliyetler', [narrative('faaliyetler'), ...Array.from({ length: 13 }, (_, index) => free('faaliyetler', 'paragraf', index + 1, index + 2, 'model', { metin: `Paragraf ${index + 1}.`, kanitlar: ['E1'] }))]);
  assert.equal(validateReportSectionComponents(many, { ...section('faaliyetler'), koken: 'model' }).bilesenler.length, 14);
  many.bilesenler.push(free('faaliyetler', 'paragraf', 14, 15, 'model', { metin: 'Fazla.', kanitlar: ['E1'] }));
  rejects(() => validateReportSectionComponents(many, { ...section('faaliyetler'), koken: 'model' }), 'SINIR', '$.bilesenler[14].tur');
});

// ---------------------------------------------------------------- kimlik, sıra ve tekrar

test('kimlik: serbest bileşen bölüm/tür/numara kalıbındadır; tür veya bölüm değişince kimlik korunamaz; numara yeniden verilmez', () => {
  const raw = allTypesServerList();
  const options = section('faaliyetler');
  // Başka bölüm, başka tür, sıfır ya da üç basamaklı numara, numarasız, sabit içerik kimliği ve sayı.
  for (const kimlik of ['oncelikler:tablo.1', 'faaliyetler:grafik.1', 'faaliyetler:tablo.0', 'faaliyetler:tablo.100', 'faaliyetler:tablo', 'faaliyetler:tablo_1', 42]) {
    rejects(() => validateReportSectionComponents(withComponent(raw, 5, { kimlik }), options), 'KIMLIK', '$.bilesenler[5].kimlik');
  }
  rejects(() => validateReportSectionComponents(withComponent(raw, 0, { kimlik: 'faaliyetler:paragraf' }), options), 'KIMLIK', '$.bilesenler[0].kimlik');
  assert.equal(reportComponentId('faaliyetler', 'tablo', 3), 'faaliyetler:tablo.3');
  assert.throws(() => reportComponentId('faaliyetler', 'harita', 1), { code: 'KIMLIK' });
  const allocated = raw.bilesenler.map((entry) => entry.kimlik);
  assert.equal(nextReportComponentId('faaliyetler', 'tablo', raw.bilesenler, allocated), 'faaliyetler:tablo.3');
  // Silinen 1 numaralı tablo yeniden kullanılmaz: en büyük numaranın bir fazlası verilir.
  assert.equal(nextReportComponentId('faaliyetler', 'tablo', [{ kimlik: 'faaliyetler:tablo.2' }], ['faaliyetler:tablo.1', 'faaliyetler:tablo.2']), 'faaliyetler:tablo.3');
  // En büyük numaralı tablo silinse de numarası geçmişte kalır ve yeniden verilmez.
  assert.equal(nextReportComponentId('faaliyetler', 'tablo', [{ kimlik: 'faaliyetler:tablo.1' }], ['faaliyetler:tablo.1', 'faaliyetler:tablo.2']), 'faaliyetler:tablo.3');
  // Bütün tablolar silindiğinde numaralandırma baştan başlamaz.
  assert.equal(nextReportComponentId('faaliyetler', 'tablo', [], ['faaliyetler:tablo.1', 'faaliyetler:tablo.2']), 'faaliyetler:tablo.3');
  // Geçmişteki başka bölüm, başka tür ve kalıp dışı numaralar sayılmaz.
  assert.equal(nextReportComponentId('faaliyetler', 'tablo', [], ['oncelikler:tablo.7', 'faaliyetler:grafik.5', 'faaliyetler:tablo.1e2', 'faaliyetler:tablo.07']), 'faaliyetler:tablo.1');
  assert.equal(nextReportComponentId('faaliyetler', 'tablo', [], ['faaliyetler:tablo.99']), null);
  assert.throws(() => nextReportComponentId('Faaliyetler', 'tablo', [], ['Faaliyetler:tablo.99']), { code: 'KIMLIK' });
  assert.throws(() => nextReportComponentId('faaliyetler', 'harita', [], ['faaliyetler:harita.99']), { code: 'KIMLIK' });
  // Verilme geçmişi zorunludur: yalnızca güncel listeye bakılarak numara verilmez.
  assert.throws(() => nextReportComponentId('faaliyetler', 'tablo', [{ kimlik: 'faaliyetler:tablo.1' }]), { code: 'KIMLIK' });
  assert.throws(() => nextReportComponentId('faaliyetler', 'tablo', undefined, []), { code: 'KIMLIK' });
});

test('sıra kesintisiz, kimlik tekil, tür tekrarı ve bileşen sayısı sınırlıdır; seyrek dizi reddedilir', () => {
  const raw = allTypesServerList();
  const options = section('faaliyetler');
  rejects(() => validateReportSectionComponents(withComponent(raw, 3, { sira: 5 }), options), 'SIRA', '$.bilesenler[3].sira');
  rejects(() => validateReportSectionComponents(withComponent(raw, 3, { sira: 0 }), options), 'SIRA', '$.bilesenler[3].sira');
  rejects(() => validateReportSectionComponents(withComponent(raw, 6, (entry) => ({ ...entry, kimlik: 'faaliyetler:tablo.1' })), options), 'YINELENEN', '$.bilesenler[6].kimlik');
  const third = structuredClone(raw);
  third.bilesenler.splice(11, 0, free('faaliyetler', 'tablo', 3, 12, 'sunucu', structuredClone(raw.bilesenler[6].veri)));
  third.bilesenler[12].sira = 13;
  rejects(() => validateReportSectionComponents(third, options), 'SINIR', '$.bilesenler[12].tur');
  const tooMany = list('faaliyetler', Array.from({ length: 33 }, (_, index) => index === 0 ? narrative('faaliyetler') : free('faaliyetler', 'paragraf', index, index + 1, 'sunucu', { metin: 'x', kanitlar: [] })));
  rejects(() => validateReportSectionComponents(tooMany, options), 'SINIR', '$.bilesenler');
  const sparse = structuredClone(raw);
  sparse.bilesenler = new Array(2);
  sparse.bilesenler[1] = raw.bilesenler[0];
  rejects(() => validateReportSectionComponents(sparse, options), 'ALAN', '$.bilesenler[0]');
  rejects(() => validateReportSectionComponents({ ...raw, bilesenler: [] }, options), 'SINIR', '$.bilesenler');
});

// ---------------------------------------------------------------- sahiplik ve köken

test('köken: model ve kullanıcı sunucu sahipliği atayamaz, başkasının sahipliğini beyan edemez, sabit sunucu içeriği gönderemez', () => {
  const id = 'faaliyetler';
  const paragraph = (sahip) => free(id, 'paragraf', 1, 2, sahip, { metin: 'Metin.', kanitlar: ['E1'] });
  rejects(() => validateReportSectionComponents(list(id, [narrative(id), paragraph('sunucu')]), { ...section(id), koken: 'model' }), 'SAHIP', '$.bilesenler[1].sahip');
  rejects(() => validateReportSectionComponents(list(id, [narrative(id), paragraph('kullanici')]), { ...section(id), koken: 'model' }), 'SAHIP', '$.bilesenler[1].sahip');
  rejects(() => validateReportSectionComponents(list(id, [narrative(id, 'kullanici'), paragraph('model')]), { ...section(id), koken: 'kullanici' }), 'SAHIP', '$.bilesenler[1].sahip');
  const fixedServer = { kimlik: 'faaliyetler:tablo_1', tur: 'tablo', sira: 2, sahip: 'model', icerik: 'tablo_1', kaynaklar: [], veri: null };
  rejects(() => validateReportSectionComponents(list(id, [narrative(id), fixedServer]), { ...section(id), koken: 'model' }), 'SAHIP', '$.bilesenler[1].sahip');
  rejects(() => validateReportSectionComponents(list(id, [narrative(id)]), { ...section(id), koken: 'yonetici' }), 'SAHIP', '$');
  rejects(() => validateReportSectionComponents(list(id, [narrative(id, 'sistem')]), section(id)), 'SAHIP', '$.bilesenler[0].sahip');
  // Kullanıcı kendi paragrafını göndergesiz yazabilir; model paragrafı en az bir gönderge taşır.
  assert.ok(validateReportSectionComponents(list(id, [narrative(id, 'kullanici', []), free(id, 'paragraf', 1, 2, 'kullanici', { metin: 'Yönetici notu.', kanitlar: [] })]), { ...section(id), koken: 'kullanici' }));
  rejects(() => validateReportSectionComponents(list(id, [narrative(id), free(id, 'paragraf', 1, 2, 'model', { metin: 'Kaynaksız.', kanitlar: [] })]), { ...section(id), koken: 'model' }), 'GONDERGE', '$.bilesenler[1].veri.kanitlar');
});

test('açık sunucu kökeni serbest bileşenin sahibini doğrular, derlenmiş liste farklı sahipleri korur', () => {
  const id = 'faaliyetler';
  const paragraph = (ordinal, sira, sahip) => free(id, 'paragraf', ordinal, sira, sahip, { metin: 'Metin.', kanitlar: ['E1'] });
  const owner = { ...section(id), koken: 'sunucu' };
  for (const sahip of ['model', 'kullanici']) {
    rejects(() => validateReportComponent(paragraph(1, 1, sahip), owner), 'SAHIP', '$.sahip');
  }
  assert.equal(validateReportComponent(paragraph(1, 1, 'sunucu'), owner).sahip, 'sunucu');
  const raw = list(id, [narrative(id), paragraph(1, 2, 'kullanici'), paragraph(2, 3, 'sunucu')]);
  assert.deepEqual(validateReportSectionComponents(raw, section(id)).bilesenler.map(({ sahip }) => sahip), ['model', 'kullanici', 'sunucu']);
  rejects(() => validateReportSectionComponents(raw, owner), 'SAHIP', '$.bilesenler[1].sahip');
});

test('içerik ayırıcısı yalnızca ilkel dizge kabul eder', () => {
  const id = 'faaliyetler';
  for (const icerik of [['bilesen'], Object('bilesen'), 0, null, { toString: () => 'bilesen' }]) {
    const raw = { kimlik: `${id}:bilesen`, tur: 'tablo', sira: 1, sahip: 'model', icerik, kaynaklar: [], veri: null };
    assert.throws(() => validateReportComponent(raw, { ...section(id), koken: 'model' }), { code: 'ICERIK', path: '$.icerik' });
  }
});

test('tipli değer dönemi dört basamaklı gerçek takvim günlerini kabul eder', () => {
  const id = 'faaliyetler';
  const cardOn = (date) => free(id, 'gosterge_karti', 1, 1, 'sunucu', {
    kartlar: [{ etiket: 'Ölçü', olcu: value(1, 'adet', { donem: { baslangic: date, bitis: date } }) }]
  });
  for (const date of ['0000-02-29', '0001-01-01', '0096-02-29', '0099-12-31', '0100-01-01', '2000-02-29', '2026-12-10', '9999-12-31']) {
    assert.equal(validateReportComponent(cardOn(date), section(id)).veri.kartlar[0].olcu.donem.baslangic, date);
  }
  for (const date of ['0000-02-30', '0099-02-29', '0100-02-29', '1900-02-29', '2026-04-31', '2026-00-01', '2026-13-01', '2026-12-1', '10000-01-01']) {
    assert.throws(() => validateReportComponent(cardOn(date), section(id)), { code: 'DEGER', path: '$.veri.kartlar[0].olcu.donem.baslangic' });
  }
});

test('tipli değer: yalnız sunucu bileşeninde; birim, sayı, dönem, kapsam ve kaynak türüne uygun gönderge zorunludur', () => {
  const id = 'faaliyetler';
  const card = (olcu, sahip = 'sunucu') => free(id, 'gosterge_karti', 1, 2, sahip, { kartlar: [{ etiket: 'Ölçü', olcu }] });
  const check = (olcu, code, at, sahip = 'sunucu') => rejects(() => validateReportComponent(card(olcu, sahip), section(id)), code, at);
  check(value(5), 'DEGER', '$.veri.kartlar[0].olcu', 'model');
  check(value(5), 'DEGER', '$.veri.kartlar[0].olcu', 'kullanici');
  check(value(5, 'metre'), 'BIRIM', '$.veri.kartlar[0].olcu.birim');
  for (const [deger, birim] of [[101, 'yuzde'], [-1, 'yuzde'], [12.345, 'yuzde'], [1.5, 'adet'], [-1, 'adet'], ['12', 'adet'], [Number.NaN, 'adet'], [Number.POSITIVE_INFINITY, 'saat'], [3661, 'gun'], [0.5, 'is_gunu']]) {
    check(value(deger, birim), 'DEGER', '$.veri.kartlar[0].olcu.deger');
  }
  check(value(5, 'adet', { donem: { baslangic: '2026-12-06', bitis: '2026-11-30' } }), 'DEGER', '$.veri.kartlar[0].olcu.donem');
  check(value(5, 'adet', { donem: { baslangic: '2026-02-30', bitis: '2026-03-01' } }), 'DEGER', '$.veri.kartlar[0].olcu.donem.baslangic');
  check(value(5, 'adet', { kapsam: { tur: 'proje' } }), 'ALAN', '$.veri.kartlar[0].olcu.kapsam');
  check(value(5, 'adet', { kapsam: { tur: 'birim', kimlik: 'X' } }), 'DEGER', '$.veri.kartlar[0].olcu.kapsam.tur');
  check(value(5, 'adet', { kaynak: 'tahmin' }), 'DEGER', '$.veri.kartlar[0].olcu.kaynak');
  check(value(5, 'adet', { kanitlar: [] }), 'GONDERGE', '$.veri.kartlar[0].olcu.kanitlar');
  check(value(5, 'adet', { kanitlar: ['B1'] }), 'GONDERGE', '$.veri.kartlar[0].olcu.kanitlar[0]');
  check(value(5, 'adet', { kaynak: 'ek_kaynak', kanitlar: ['E1'] }), 'GONDERGE', '$.veri.kartlar[0].olcu.kanitlar[0]');
  check({ ...value(5), hesap: 'toplam' }, 'ALAN', '$.veri.kartlar[0].olcu');
  check({ tur: 'metin', metin: '12' }, 'ALAN', '$.veri.kartlar[0].olcu');
  check({ tur: 'gonderge', gonderge: 'B1' }, 'GONDERGE', '$.veri.kartlar[0].olcu.gonderge[0]');
  const ok = validateReportComponent(card(value(5, 'adet', { kapsam: { tur: 'proje', kimlik: '60000000-0000-4000-8000-000000000001' }, kaynak: 'ek_kaynak', kanitlar: ['B3'] })), section(id));
  assert.deepEqual(ok.kaynaklar, ['B3']);
  // Eksik değer sıfır değildir: açık `bos` olarak korunur.
  assert.deepEqual(validateReportComponent(card({ tur: 'bos' }), section(id)).veri.kartlar[0].olcu, { tur: 'bos' });
});

// ---------------------------------------------------------------- tür bazlı yük

test('tablo: sütun türü, birim uyumu, satır şekli, yinelenen sütun ve boyut sınırları denetlenir', () => {
  const id = 'faaliyetler';
  const table = (veri, sahip = 'sunucu') => free(id, 'tablo', 1, 2, sahip, veri);
  const base = { baslik: 'Durum', sutunlar: [{ kimlik: 'ad', baslik: 'Ad', tur: 'metin' }, { kimlik: 'oran', baslik: 'Oran', tur: 'olcu', birim: 'yuzde' }], satirlar: [{ hucreler: [{ tur: 'metin', metin: 'A' }, value(50, 'yuzde')], kanitlar: [] }] };
  const run = (mutate, code, at, sahip) => {
    const veri = structuredClone(base);
    mutate(veri);
    rejects(() => validateReportComponent(table(veri, sahip), section(id)), code, at);
  };
  run((veri) => { delete veri.sutunlar[1].birim; }, 'ALAN', '$.veri.sutunlar[1]');
  run((veri) => { veri.sutunlar[0].birim = 'adet'; }, 'ALAN', '$.veri.sutunlar[0]');
  run((veri) => { veri.sutunlar[1].kimlik = 'ad'; }, 'YINELENEN', '$.veri.sutunlar[1].kimlik');
  run((veri) => { veri.sutunlar[1].kimlik = 'Oran'; }, 'KIMLIK', '$.veri.sutunlar[1].kimlik');
  run((veri) => { veri.satirlar[0].hucreler[0] = value(1); }, 'ALAN', '$.veri.satirlar[0].hucreler[0]');
  run((veri) => { veri.satirlar[0].hucreler[1] = { tur: 'metin', metin: '%50' }; }, 'ALAN', '$.veri.satirlar[0].hucreler[1]');
  run((veri) => { veri.satirlar[0].hucreler[1] = value(5, 'adet'); }, 'BIRIM', '$.veri.satirlar[0].hucreler[1].birim');
  run((veri) => { veri.satirlar[0].hucreler.pop(); }, 'YAPI', '$.veri.satirlar[0].hucreler');
  run((veri) => { veri.sutunlar = Array.from({ length: 9 }, (_, index) => ({ kimlik: `s${index}`, baslik: `S${index}`, tur: 'metin' })); }, 'SINIR', '$.veri.sutunlar');
  run((veri) => { veri.satirlar = Array.from({ length: 41 }, () => structuredClone(base.satirlar[0])); }, 'SINIR', '$.veri.satirlar');
  run((veri) => { veri.satirlar[0].hucreler[0].metin = 'ç'.repeat(201); }, 'SINIR', '$.veri.satirlar[0].hucreler[0].metin');
  run((veri) => { veri.satirlar[0].hucreler[1] = { tur: 'gonderge', gonderge: 'F1' }; }, 'GONDERGE', '$.veri.satirlar[0].kanitlar', 'model');
  run((veri) => { veri.satirlar[0].hucreler[0] = { tur: 'metin', metin: 'A', html: '<b>A</b>' }; }, 'ALAN', '$.veri.satirlar[0].hucreler[0]');
  const sparseRow = structuredClone(base);
  sparseRow.satirlar[0].hucreler[1] = { tur: 'bos' };
  assert.deepEqual(validateReportComponent(table(sparseRow), section(id)).veri.satirlar[0].hucreler[1], { tur: 'bos' });
});

test('gösterge kartı ve grafik: kart sayısı, çizim türü, eksen birimi, seri adı ve kategori hizası denetlenir', () => {
  const id = 'faaliyetler';
  const chart = (veri) => free(id, 'grafik', 1, 2, 'sunucu', veri);
  const base = { baslik: 'Haftalık', cizim: 'cubuk', birim: 'adet', seriler: [
    { ad: 'Biten', noktalar: [{ etiket: 'Pzt', olcu: value(1) }, { etiket: 'Sal', olcu: value(2) }] },
    { ad: 'Açılan', noktalar: [{ etiket: 'Pzt', olcu: value(3) }, { etiket: 'Sal', olcu: { tur: 'bos' } }] }
  ] };
  assert.ok(validateReportComponent(chart(base), section(id)));
  const run = (mutate, code, at) => {
    const veri = structuredClone(base);
    mutate(veri);
    rejects(() => validateReportComponent(chart(veri), section(id)), code, at);
  };
  // 4I son kabul: dokuz çizim türü kapalı listedir; listede olmayan tür (ör. radar) alan hatasıdır.
  run((veri) => { veri.cizim = 'radar'; }, 'ALAN', '$.veri.cizim');
  run((veri) => { veri.cizim = 'selale'; }, 'ALAN', '$.veri.cizim');
  run((veri) => { veri.birim = 'metre'; }, 'BIRIM', '$.veri.birim');
  run((veri) => { veri.seriler[1].noktalar[0].olcu = value(3, 'gun'); }, 'BIRIM', '$.veri.seriler[1].noktalar[0].olcu.birim');
  run((veri) => { veri.seriler[1].ad = 'Biten'; }, 'YINELENEN', '$.veri.seriler[1].ad');
  run((veri) => { veri.seriler[1].noktalar.reverse(); }, 'YAPI', '$.veri.seriler[1].noktalar');
  run((veri) => { veri.seriler[1].noktalar.pop(); }, 'YAPI', '$.veri.seriler[1].noktalar');
  run((veri) => { veri.seriler[0].noktalar[1].etiket = 'Pzt'; }, 'YINELENEN', '$.veri.seriler[0].noktalar');
  run((veri) => { veri.seriler = Array.from({ length: 5 }, (_, index) => ({ ad: `S${index}`, noktalar: [{ etiket: 'A', olcu: value(1) }] })); }, 'SINIR', '$.veri.seriler');
  run((veri) => { veri.seriler = [{ ad: 'S', noktalar: Array.from({ length: 13 }, (_, index) => ({ etiket: `N${index}`, olcu: value(1) })) }]; }, 'SINIR', '$.veri.seriler[0].noktalar');
  run((veri) => { veri.renk = '#ff0000'; }, 'ALAN', '$.veri');
  const cards = (count) => free(id, 'gosterge_karti', 1, 2, 'sunucu', { kartlar: Array.from({ length: count }, (_, index) => ({ etiket: `Kart ${index + 1}`, olcu: value(index) })) });
  assert.equal(validateReportComponent(cards(6), section(id)).veri.kartlar.length, 6);
  rejects(() => validateReportComponent(cards(7), section(id)), 'SINIR', '$.veri.kartlar');
  rejects(() => validateReportComponent(cards(0), section(id)), 'SINIR', '$.veri.kartlar');
});

test('metin: biçim komutu alanı yoktur; işaretleme düz metin kalır; görünmez, denetim ve aşırı uzun metin reddedilir', () => {
  const id = 'faaliyetler';
  const paragraph = (veri) => ({ kimlik: `${id}:paragraf.1`, tur: 'paragraf', sira: 2, sahip: 'sunucu', icerik: 'bilesen', kaynaklar: [], veri });
  const literal = validateReportComponent(paragraph({ metin: '<b>Kalın</b> <script>x</script> {{stil}}', kanitlar: [] }), section(id));
  assert.equal(literal.veri.metin, '<b>Kalın</b> <script>x</script> {{stil}}');
  for (const extra of [{ html: '<p>x</p>' }, { stil: 'kalin' }, { css: 'color:red' }, { islem: 'sil' }, { word: '<w:p/>' }]) {
    rejects(() => validateReportComponent(paragraph({ metin: 'x', kanitlar: [], ...extra }), section(id)), 'ALAN', '$.veri');
  }
  for (const metin of ['Ters\u202Emetin', 'Sıfır\u200Bgenişlik', 'Risk \u26A0\uFE0F var', 'Satır\nsonu', '   ', '\u2800', 'Eşlenmemiş\uD800', 42]) {
    rejects(() => validateReportComponent(paragraph({ metin, kanitlar: [] }), section(id)), 'METIN', '$.veri.metin');
  }
  rejects(() => validateReportComponent(paragraph({ metin: 'ğ'.repeat(4001), kanitlar: [] }), section(id)), 'SINIR', '$.veri.metin');
  assert.equal(validateReportComponent(paragraph({ metin: 'ğ'.repeat(4000), kanitlar: [] }), section(id)).veri.metin.length, 4000);
  const heading = { kimlik: `${id}:alt_baslik.1`, tur: 'alt_baslik', sira: 2, sahip: 'sunucu', icerik: 'bilesen', kaynaklar: [], veri: { metin: 'Başlık', kanitlar: ['E1'] } };
  rejects(() => validateReportComponent(heading, section(id)), 'ALAN', '$.veri');
  const highlight = { kimlik: `${id}:vurgu_kutusu.1`, tur: 'vurgu_kutusu', sira: 2, sahip: 'sunucu', icerik: 'bilesen', kaynaklar: [], veri: { nitelik: 'uyari', metin: 'x', kanitlar: [] } };
  rejects(() => validateReportComponent(highlight, section(id)), 'ALAN', '$.veri.nitelik');
  const listItem = { kimlik: `${id}:madde_listesi.1`, tur: 'madde_listesi', sira: 2, sahip: 'sunucu', icerik: 'bilesen', kaynaklar: [], veri: { ogeler: [{ metin: 'a', kanitlar: [], duzey: 2 }] } };
  rejects(() => validateReportComponent(listItem, section(id)), 'ALAN', '$.veri.ogeler[0]');
  listItem.veri = { ogeler: Array.from({ length: 13 }, () => ({ metin: 'a', kanitlar: [] })) };
  rejects(() => validateReportComponent(listItem, section(id)), 'SINIR', '$.veri.ogeler');
});

test('gönderge: biçim, bilinen küme, bölüm kaynak izni, yinelenme ve zarf birleşimi denetlenir', () => {
  const id = 'ozel_1';
  const ctx = (extra = {}) => ({ bolum: { kimlik: id, rol: 'ozel', kaynak_izni: ['Y0'] }, chunkSources: new Map([['B1', 'Y0'], ['B2', 'Y1']]), ...extra });
  const paragraph = (kanitlar, kaynaklar = kanitlar) => ({ kimlik: `${id}:paragraf.1`, tur: 'paragraf', sira: 1, sahip: 'model', icerik: 'bilesen', kaynaklar, veri: { metin: 'Metin.', kanitlar } });
  assert.ok(validateReportComponent(paragraph(['E1', 'B1']), ctx()));
  rejects(() => validateReportComponent(paragraph(['E1', 'B2']), ctx()), 'GONDERGE', '$.veri.kanitlar[1]');
  rejects(() => validateReportComponent(paragraph(['E1', 'B9']), ctx()), 'GONDERGE', '$.veri.kanitlar[1]');
  rejects(() => validateReportComponent(paragraph(['E9']), ctx({ knownRefs: new Set(['E1']) })), 'GONDERGE', '$.veri.kanitlar[0]');
  rejects(() => validateReportComponent(paragraph(['Y1']), ctx()), 'GONDERGE', '$.veri.kanitlar[0]');
  rejects(() => validateReportComponent(paragraph(['E1', 'E1'], ['E1']), ctx()), 'YINELENEN', '$.veri.kanitlar[1]');
  rejects(() => validateReportComponent(paragraph(['E1', 'E2'], ['E2', 'E1']), ctx()), 'GONDERGE', '$.kaynaklar');
  rejects(() => validateReportComponent(paragraph(['E1'], ['E1', 'E2']), ctx()), 'GONDERGE', '$.kaynaklar');
  rejects(() => validateReportComponent(paragraph(Array.from({ length: 61 }, (_, index) => `E${index + 1}`)), ctx()), 'SINIR', '$.veri.kanitlar');
  // Sabit sunucu içeriği gönderge taşımaz (v1/v2 kuralı korunur).
  const fixed = { kimlik: 'faaliyetler:tablo_1', tur: 'tablo', sira: 2, sahip: 'sunucu', icerik: 'tablo_1', kaynaklar: ['E1'], veri: null };
  rejects(() => validateReportComponent(fixed, section('faaliyetler')), 'GONDERGE', '$.kaynaklar');
});

test('bölüm kaynak izni, sabit ve serbest bileşenlerde doğrulanmış belge eşlemesi gerektirir', () => {
  const id = 'faaliyetler';
  const refs = ['E1', 'B1'];
  const entries = [
    [narrative(id, 'model', refs), '$.kaynaklar[1]'],
    [free(id, 'paragraf', 1, 1, 'model', { metin: 'Rapor notu.', kanitlar: refs }), '$.veri.kanitlar[1]']
  ];
  const chunkSources = new Map([['B1', 'Y1']]);
  const knownRefs = new Set(refs);
  const restricted = { ...section(id, { kaynak_izni: ['Y1'] }), knownRefs };

  for (const [entry, refPath] of entries) {
    assert.deepEqual(validateReportComponent(entry, section(id)).kaynaklar, refs);
    assert.deepEqual(validateReportComponent(entry, { ...restricted, chunkSources }).kaynaklar, refs);
    for (const missingOrInvalid of [undefined, new Map(), new Map([['B1', 'Y2']]), new Map([['B1', null]])]) {
      rejects(() => validateReportComponent(entry, { ...restricted, chunkSources: missingOrInvalid }), 'GONDERGE', refPath);
    }
    rejects(() => validateReportComponent(entry, { ...restricted, chunkSources, knownRefs: new Set(['E1']) }), 'GONDERGE', refPath);
    rejects(() => validateReportComponent(entry, { ...section(id, { kaynak_izni: [] }), chunkSources }), 'GONDERGE', refPath);
    rejects(() => validateReportComponent(entry, section(id, { kaynak_izni: Array(1) })), 'BOLUM', '$.bolum');
    rejects(() => validateReportComponent(entry, { ...restricted, chunkSources: {} }), 'GONDERGE', '$.chunkSources');
    rejects(() => validateReportComponent(entry, { ...restricted, chunkSources, knownRefs: false }), 'GONDERGE', '$.knownRefs');
  }
});

test('bölüm kuralları: anlatı rolü korunur, sunucu bölümüne serbest bileşen girmez, alt başlık sarkmaz, sabit içerik yerinde kalır', () => {
  const tableOnly = list('faaliyetler', [free('faaliyetler', 'tablo', 1, 1, 'sunucu', allTypesServerList().bilesenler[5].veri)]);
  rejects(() => validateReportSectionComponents(tableOnly, section('faaliyetler')), 'YAPI', '$.bilesenler');
  const serverParagraphOnly = list('faaliyetler', [free('faaliyetler', 'paragraf', 1, 1, 'sunucu', { metin: 'Sunucu notu.', kanitlar: [] })]);
  rejects(() => validateReportSectionComponents(serverParagraphOnly, section('faaliyetler')), 'YAPI', '$.bilesenler');
  const sourceNote = { kimlik: 'kaynak_ve_yontem:kaynak_notu', tur: 'paragraf', sira: 1, sahip: 'sunucu', icerik: 'kaynak_notu', kaynaklar: [], veri: null };
  assert.ok(validateReportSectionComponents(list('kaynak_ve_yontem', [sourceNote]), section('kaynak_ve_yontem')));
  rejects(() => validateReportSectionComponents(list('kaynak_ve_yontem', [sourceNote, free('kaynak_ve_yontem', 'paragraf', 1, 2, 'sunucu', { metin: 'x', kanitlar: [] })]), section('kaynak_ve_yontem')), 'YAPI', '$.bilesenler[1].icerik');
  rejects(() => validateReportSectionComponents(list('ekler', [{ ...sourceNote, kimlik: 'ekler:kaynak_notu' }]), section('ekler')), 'ICERIK', '$.bilesenler[0].icerik');
  const heading = (sira, ordinal = 1) => free('faaliyetler', 'alt_baslik', ordinal, sira, 'model', { metin: `Başlık ${ordinal}` });
  rejects(() => validateReportSectionComponents(list('faaliyetler', [narrative('faaliyetler'), heading(2)]), section('faaliyetler')), 'YAPI', '$.bilesenler[1]');
  rejects(() => validateReportSectionComponents(list('faaliyetler', [heading(1), heading(2, 2), { ...narrative('faaliyetler'), sira: 3 }]), section('faaliyetler')), 'YAPI', '$.bilesenler[0]');
  const highlight = { kimlik: 'faaliyetler:one_cikan_tespit', tur: 'vurgu_kutusu', sira: 2, sahip: 'model', icerik: 'one_cikan_tespit', kaynaklar: ['E1'], veri: null };
  rejects(() => validateReportSectionComponents(list('faaliyetler', [narrative('faaliyetler'), highlight]), section('faaliyetler')), 'ICERIK', '$.bilesenler[1].icerik');
  const customTable = { kimlik: 'ozel_1:tablo_1', tur: 'tablo', sira: 2, sahip: 'sunucu', icerik: 'tablo_1', kaynaklar: [], veri: null };
  rejects(() => validateReportSectionComponents(list('ozel_1', [narrative('ozel_1'), customTable]), section('ozel_1', { rol: 'ozel' })), 'ICERIK', '$.bilesenler[1].icerik');
  rejects(() => validateReportSectionComponents(list('ozel_1', [narrative('ozel_1')]), section('ozel_1', { rol: 'riskler' })), 'BOLUM', '$.bolum');
  rejects(() => validateReportSectionComponents(list('ozel_1', [narrative('ozel_1')]), section('ozel_1')), 'BOLUM', '$.bolum');
  rejects(() => validateReportSectionComponents(list('faaliyetler', [narrative('faaliyetler')]), section('faaliyetler', { rol: 'riskler' })), 'BOLUM', '$.bolum');
  rejects(() => validateReportSectionComponents(list('riskler', [narrative('faaliyetler')]), section('faaliyetler')), 'BOLUM', '$.bolum');
  // Kurumsal rol tablosunda kendi anahtarı olmayan, nesne kalıtımından gelen adlar bölüm kimliği sayılmaz.
  for (const kimlik of ['constructor', 'tostring', 'hasownproperty']) {
    rejects(() => validateReportSectionComponents(list(kimlik, [narrative(kimlik)]), section(kimlik)), 'BOLUM', '$.bolum');
  }
  rejects(() => validateReportSectionComponents({ ...list('faaliyetler', [narrative('faaliyetler')]), sema: '4i-kompozisyon-2' }, section('faaliyetler')), 'SEMA', '$.sema');
  rejects(() => validateReportSectionComponents({ ...list('faaliyetler', [narrative('faaliyetler')]), surum: 2 }, section('faaliyetler')), 'ALAN', '$');
  rejects(() => validateReportSectionComponents(withComponent(list('faaliyetler', [narrative('faaliyetler')]), 0, { tur: 'harita' }), section('faaliyetler')), 'TUR', '$.bilesenler[0].tur');
  rejects(() => validateReportSectionComponents(withComponent(list('faaliyetler', [narrative('faaliyetler')]), 0, { icerik: 'ozet' }), section('faaliyetler')), 'ICERIK', '$.bilesenler[0].icerik');
  rejects(() => validateReportSectionComponents(withComponent(list('faaliyetler', [narrative('faaliyetler')]), 0, { tur: 'tablo' }), section('faaliyetler')), 'ICERIK', '$.bilesenler[0].icerik');
  rejects(() => validateReportSectionComponents(withComponent(list('faaliyetler', [narrative('faaliyetler')]), 0, { veri: { metin: 'x' } }), section('faaliyetler')), 'ALAN', '$.bilesenler[0].veri');
  rejects(() => validateReportSectionComponents(withComponent(list('faaliyetler', [narrative('faaliyetler')]), 0, (entry) => { const { veri: _veri, ...rest } = entry; return rest; }), section('faaliyetler')), 'ALAN', '$.bilesenler[0]');
});

test('v1 ve v2 kompozisyon blokları bileşen sözleşmesine kayıpsız izdüşer; izdüşüm kompozisyonu değiştirmez', () => {
  for (const name of ['executive-report-component-composition-v1.json', 'executive-report-component-composition-v2.json']) {
    const raw = JSON.parse(fs.readFileSync(path.join(ROOT, 'test/fixtures', name), 'utf8'));
    const validated = composition.validateReportComposition(structuredClone(raw));
    const before = JSON.stringify(validated);
    const projected = projectReportCompositionComponents(validated);
    assert.equal(JSON.stringify(validated), before, name);
    assert.equal(projected.length, validated.bolumler.length);
    for (const [index, sectionEntry] of validated.bolumler.entries()) {
      const context = { bolum: { kimlik: sectionEntry.kimlik, rol: sectionEntry.rol, kaynak_izni: sectionEntry.kaynak_izni ?? null }, izdusum: validated.sema };
      const checked = validateReportSectionComponents(projected[index], context);
      assert.deepEqual(checked.bilesenler.map(({ veri: _veri, ...block }) => block), JSON.parse(JSON.stringify(sectionEntry.bloklar)), `${name}:${sectionEntry.kimlik}`);
      assert.ok(checked.bilesenler.every((entry) => entry.veri === null));
    }
  }
});

test('v1 izdüşümü v1 kurallarıyla doğrulanır: role bağlı bölüm ve açılış dışındaki öne çıkan tespit korunur; yeni bileşen kuralları gevşemez', () => {
  const raw = JSON.parse(fs.readFileSync(path.join(ROOT, 'test/fixtures/executive-report-component-composition-v1.json'), 'utf8'));
  const activities = raw.bolumler.find((entry) => entry.kimlik === 'faaliyetler');
  // v1 doğrulayıcısı bölümü rolüne bağlar (kurumsal olmayan kimlik geçer) ve öne çıkan tespitin bölümünü sınırlamaz.
  activities.kimlik = 'calismalar';
  activities.bloklar.push({ kimlik: '', tur: 'vurgu_kutusu', sira: activities.bloklar.length + 1, sahip: 'model', icerik: 'one_cikan_tespit', kaynaklar: [] });
  activities.bloklar.forEach((block) => { block.kimlik = `calismalar:${block.icerik}`; });
  const validated = composition.validateReportComposition(raw);
  const projected = projectReportCompositionComponents(validated);
  for (const [index, sectionEntry] of validated.bolumler.entries()) {
    const checked = validateReportSectionComponents(projected[index], { bolum: { kimlik: sectionEntry.kimlik, rol: sectionEntry.rol }, izdusum: '4i-kompozisyon-1' });
    assert.deepEqual(checked.bilesenler.map(({ veri: _veri, ...block }) => block), JSON.parse(JSON.stringify(sectionEntry.bloklar)), sectionEntry.kimlik);
  }
  const index = validated.bolumler.findIndex((entry) => entry.kimlik === 'calismalar');
  assert.deepEqual(projected[index].bilesenler.map((entry) => entry.icerik), ['anlati', 'tablo_1', 'one_cikan_tespit']);
  // İzdüşüm kaynağı bildirilmezse ya da v2 bildirilirse yeni bileşen kuralları uygulanır.
  rejects(() => validateReportSectionComponents(projected[index], { bolum: { kimlik: 'calismalar', rol: 'faaliyet_ilerleme' } }), 'BOLUM', '$.bolum');
  const highlighted = { ...projected[index], bolum: 'faaliyetler', bilesenler: projected[index].bilesenler.map((entry) => ({ ...entry, kimlik: `faaliyetler:${entry.icerik}` })) };
  const canonical = { bolum: { kimlik: 'faaliyetler', rol: 'faaliyet_ilerleme' } };
  assert.equal(validateReportSectionComponents(highlighted, { ...canonical, izdusum: '4i-kompozisyon-1' }).bilesenler.length, 3);
  rejects(() => validateReportSectionComponents(highlighted, canonical), 'ICERIK', '$.bilesenler[2].icerik');
  rejects(() => validateReportSectionComponents(highlighted, { ...canonical, izdusum: '4i-kompozisyon-2' }), 'ICERIK', '$.bilesenler[2].icerik');
  // v1 izdüşümü serbest bileşen taşımaz; v1 rol kümesi dışındaki rol ve bilinmeyen kaynak sürüm reddedilir.
  const withFree = list('faaliyetler', [narrative('faaliyetler'), free('faaliyetler', 'vurgu_kutusu', 1, 2, 'sunucu', { nitelik: 'bilgi', metin: 'Not.', kanitlar: [] })]);
  assert.equal(validateReportSectionComponents(withFree, canonical).bilesenler.length, 2);
  rejects(() => validateReportSectionComponents(withFree, { ...canonical, izdusum: '4i-kompozisyon-1' }), 'ICERIK', '$.bilesenler[1].icerik');
  rejects(() => validateReportSectionComponents(highlighted, { bolum: { kimlik: 'faaliyetler', rol: 'ozel' }, izdusum: '4i-kompozisyon-1' }), 'BOLUM', '$.bolum');
  rejects(() => validateReportSectionComponents(highlighted, { ...canonical, izdusum: '4i-kompozisyon-3' }), 'SEMA', '$');
  rejects(() => validateReportComponent(highlighted.bilesenler[0], { ...canonical, izdusum: 'constructor' }), 'SEMA', '$');
});

// ---------------------------------------------------------------- bölüm sunum tercihleri

test('sunum tercihi: yokluk ve boş liste varsayılandır; tekli, çoklu, tümü ve tekrar kanonik biçime çevrilir', () => {
  const structure = customStructure();
  const ctx = { structure, gorseller: 'temel' };
  assert.equal(validateSectionPresentation(undefined, ctx), null);
  assert.equal(validateSectionPresentation(null, ctx), null);
  assert.equal(validateSectionPresentation([], ctx), null);
  const result = validateSectionPresentation([
    { bolum: 'ozel_1', bicimler: [{ tur: 'grafik', en_cok: 1 }, { tur: 'tablo', en_cok: 2 }] },
    { bolum: 'oncelikler', bicimler: [{ tur: 'numarali_liste', en_cok: 1 }] },
    { bolum: 'faaliyetler', bicimler: 'tumu' }
  ], ctx);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), [
    { bolum: 'faaliyetler', bicimler: 'tumu' },
    { bolum: 'oncelikler', bicimler: [{ tur: 'numarali_liste', en_cok: 1 }] },
    { bolum: 'ozel_1', bicimler: [{ tur: 'tablo', en_cok: 2 }, { tur: 'grafik', en_cok: 1 }] }
  ]);
  assert.ok(Object.isFrozen(result) && Object.isFrozen(result[2].bicimler));
  assert.deepEqual(validateSectionPresentation(JSON.parse(JSON.stringify(result)), ctx), result);
  const resolved = resolveSectionPresentation(result, ctx);
  const byId = Object.fromEntries(resolved.map((entry) => [entry.bolum, entry]));
  assert.equal(byId.yonetici_degerlendirmesi.kaynak, 'varsayilan');
  assert.deepEqual(byId.yonetici_degerlendirmesi.izinli.map((entry) => entry.tur), [...REPORT_COMPONENT_TYPES]);
  assert.deepEqual(byId.faaliyetler.izinli, byId.yonetici_degerlendirmesi.izinli);
  assert.equal(byId.faaliyetler.kaynak, 'tercih');
  assert.deepEqual(JSON.parse(JSON.stringify(byId.ozel_1.izinli)), [{ tur: 'paragraf', en_cok: 14 }, { tur: 'tablo', en_cok: 2 }, { tur: 'grafik', en_cok: 1 }]);
  assert.deepEqual(byId.oncelikler.zorunlu, ['paragraf']);
  assert.ok(!('kaynak_ve_yontem' in byId) && !('ekler' in byId));
});

test('sunum tercihi: boş, bilinmeyen, yinelenen, sunucu, kapalı, kaldırılmış bölüm ve akıllı kip açık kodla reddedilir', () => {
  const structure = customStructure({ closed: ['riskler'] });
  const ctx = { structure, gorseller: 'temel' };
  const reject = (raw, code, at, context = ctx) => rejectsPreference(() => validateSectionPresentation(raw, context), code, at);
  reject([{ bolum: 'ozel_1', bicimler: [] }], 'BOS', '$[0].bicimler');
  reject([{ bolum: 'ozel_1', bicimler: [{ tur: 'harita', en_cok: 1 }] }], 'TUR', '$[0].bicimler[0].tur');
  reject([{ bolum: 'ozel_1', bicimler: [{ tur: 'tablo', en_cok: 1 }, { tur: 'tablo', en_cok: 2 }] }], 'YINELENEN', '$[0].bicimler[1].tur');
  reject([{ bolum: 'ozel_1', bicimler: 'tumu' }, { bolum: 'ozel_1', bicimler: 'tumu' }], 'YINELENEN', '$[1].bolum');
  reject([{ bolum: 'ekler', bicimler: 'tumu' }], 'SUNUCU', '$[0].bolum');
  reject([{ bolum: 'kaynak_ve_yontem', bicimler: 'tumu' }], 'SUNUCU', '$[0].bolum');
  reject([{ bolum: 'riskler', bicimler: 'tumu' }], 'KAPALI', '$[0].bolum');
  reject([{ bolum: 'ozel_2', bicimler: 'tumu' }], 'BOLUM', '$[0].bolum');
  reject([{ bolum: 'ozel_1', bicimler: [{ tur: 'tablo', en_cok: 4 }] }], 'SINIR', '$[0].bicimler[0].en_cok');
  reject([{ bolum: 'ozel_1', bicimler: [{ tur: 'gosterge_karti', en_cok: 2 }] }], 'SINIR', '$[0].bicimler[0].en_cok');
  reject([{ bolum: 'ozel_1', bicimler: [{ tur: 'tablo', en_cok: 0 }] }], 'SINIR', '$[0].bicimler[0].en_cok');
  reject([{ bolum: 'ozel_1', bicimler: [{ tur: 'tablo' }] }], 'ALAN', '$[0].bicimler[0]');
  reject([{ bolum: 'ozel_1', bicimler: ['tablo'] }], 'ALAN', '$[0].bicimler[0]');
  reject([{ bolum: 'ozel_1', bicimler: 'hepsi' }], 'ALAN', '$[0].bicimler');
  reject([{ bolum: 'ozel_1', bicimler: 'tumu', sira: 1 }], 'ALAN', '$[0]');
  reject({ bolum: 'ozel_1' }, 'ALAN', '$');
  reject(Array.from({ length: 13 }, () => ({ bolum: 'ozel_1', bicimler: 'tumu' })), 'SINIR', '$');
  reject([{ bolum: 'faaliyetler', bicimler: 'tumu' }], 'KIP', '$', { structure: customStructure({ kip: 'akilli' }), gorseller: 'temel' });
  reject([{ bolum: 'faaliyetler', bicimler: 'tumu' }], 'KIP', '$', { structure: structureModule.resolveReportStructure(null), gorseller: 'temel' });
});

test('sunum tercihi yalnızca düz nesneler ve tam alan adları kabul eder', () => {
  const ctx = { structure: customStructure(), gorseller: 'temel' };
  const choice = { tur: 'paragraf', en_cok: 1 };
  const entry = { bolum: 'faaliyetler', bicimler: [choice] };
  rejectsPreference(() => validateSectionPresentation([Object.assign(Object.create(null), entry)], ctx), 'ALAN', '$[0]');
  rejectsPreference(() => validateSectionPresentation([{ ...entry, bicimler: [Object.assign(new Date(), choice)] }], ctx), 'ALAN', '$[0].bicimler[0]');
  rejectsPreference(() => validateSectionPresentation([{ 'bicimler,bolum': 'tumu' }], ctx), 'ALAN', '$[0]');
  assert.ok(validateSectionPresentation([entry], ctx));
});

test('sunum tercihi: anlatı odaklı sunumda veri bileşeni reddedilir; tümü yalnız uygun türlere çözülür, sessiz daraltma yoktur', () => {
  const structure = customStructure();
  const ctx = { structure, gorseller: 'duzyazi_agirlikli' };
  for (const tur of ['tablo', 'gosterge_karti', 'grafik']) {
    const explicit = [{ bolum: 'faaliyetler', bicimler: [{ tur: 'paragraf', en_cok: 3 }, { tur, en_cok: 1 }] }];
    rejectsPreference(() => validateSectionPresentation(explicit, ctx), 'GORSEL', '$[0].bicimler[1].tur');
    const stored = validateSectionPresentation(explicit, { structure, gorseller: 'ayrintili' });
    rejectsPreference(() => resolveSectionPresentation(stored, ctx), 'GORSEL', '$[0].bicimler[1].tur');
    assert.deepEqual(stored, explicit, 'Yöneticinin açık tercihi korunur.');
  }
  const all = validateSectionPresentation([{ bolum: 'faaliyetler', bicimler: 'tumu' }], ctx);
  const resolved = resolveSectionPresentation(all, ctx).find((entry) => entry.bolum === 'faaliyetler');
  assert.deepEqual(resolved.izinli.map((entry) => entry.tur), ['paragraf', 'alt_baslik', 'madde_listesi', 'numarali_liste', 'vurgu_kutusu']);
  const visual = validateSectionPresentation([
    { bolum: 'faaliyetler', bicimler: 'tumu' },
    { bolum: 'ozel_1', bicimler: [{ tur: 'tablo', en_cok: 1 }] }
  ], { structure, gorseller: 'temel' });
  assert.deepEqual(sectionPresentationConflicts(visual, { gorseller: 'duzyazi_agirlikli', oncekiGorseller: 'temel' }), ['faaliyetler', 'ozel_1']);
  assert.deepEqual(sectionPresentationConflicts(all, { gorseller: 'duzyazi_agirlikli', oncekiGorseller: 'duzyazi_agirlikli' }), []);
  assert.deepEqual(sectionPresentationConflicts(visual, { gorseller: 'ayrintili', oncekiGorseller: 'temel' }), []);
  rejectsPreference(() => validateSectionPresentation(JSON.parse(JSON.stringify(visual)), ctx), 'GORSEL', '$[1].bicimler[0].tur');
});

test('sunum tercihi: rol zorunluluğu tercihle kaldırılamaz; tercih edilmeyen tür eklenmez; bileşenler izinle denetlenir', () => {
  const structure = customStructure();
  const ctx = { structure, gorseller: 'ayrintili' };
  const prefs = validateSectionPresentation([{ bolum: 'faaliyetler', bicimler: [{ tur: 'tablo', en_cok: 1 }] }], ctx);
  const resolved = resolveSectionPresentation(prefs, ctx).find((entry) => entry.bolum === 'faaliyetler');
  assert.deepEqual(JSON.parse(JSON.stringify(resolved.izinli)), [{ tur: 'paragraf', en_cok: 14 }, { tur: 'tablo', en_cok: 1 }]);
  const tableVeri = allTypesServerList().bilesenler[5].veri;
  const ok = validateReportSectionComponents(list('faaliyetler', [narrative('faaliyetler'), free('faaliyetler', 'tablo', 1, 2, 'sunucu', tableVeri),
    { kimlik: 'faaliyetler:tablo_1', tur: 'tablo', sira: 3, sahip: 'sunucu', icerik: 'tablo_1', kaynaklar: [], veri: null }]), section('faaliyetler'));
  // Sabit Tablo 1 genel sunum kuralına bağlıdır; bölüm tercihi yalnız serbest bileşeni sayar.
  assert.equal(checkComponentsWithinPresentation(ok, resolved), true);
  const twoTables = validateReportSectionComponents(list('faaliyetler', [narrative('faaliyetler'), free('faaliyetler', 'tablo', 1, 2, 'sunucu', tableVeri), free('faaliyetler', 'tablo', 2, 3, 'sunucu', tableVeri)]), section('faaliyetler'));
  rejectsPreference(() => checkComponentsWithinPresentation(twoTables, resolved), 'UYUM', '$.bilesenler[2]');
  const chart = validateReportSectionComponents(list('faaliyetler', [narrative('faaliyetler'), free('faaliyetler', 'grafik', 1, 2, 'sunucu', allTypesServerList().bilesenler[8].veri)]), section('faaliyetler'));
  rejectsPreference(() => checkComponentsWithinPresentation(chart, resolved), 'UYUM', '$.bilesenler[1]');
  rejectsPreference(() => checkComponentsWithinPresentation(ok, { ...resolved, bolum: 'oncelikler' }), 'UYUM', '$.bolum');
});

test('sunum tercihi: bölüm kaldırma, kapatma ve özel bölüm yeniden adlandırma tercihi sessizce devretmez ya da düşürmez', () => {
  const structure = customStructure({ custom: [{ kimlik: 'ozel_1', rol: 'ozel', baslik: 'Tedarik' }, { kimlik: 'ozel_2', rol: 'faaliyet_ilerleme', baslik: 'Hizmetler' }] });
  const ctx = { structure, gorseller: 'temel' };
  const prefs = validateSectionPresentation([{ bolum: 'ozel_1', bicimler: [{ tur: 'tablo', en_cok: 1 }] }, { bolum: 'riskler', bicimler: 'tumu' }], ctx);
  assert.deepEqual(sectionPresentationConflicts(prefs, { bolum: 'ozel_1' }), ['ozel_1']);
  assert.deepEqual(sectionPresentationConflicts(prefs, { bolum: 'ozel_2' }), []);
  // Kaldırılan bölümün tercihi başka bölüme kaymaz: yapı ozel_1'siz çözülünce tercih reddedilir.
  const removed = customStructure({ custom: [{ kimlik: 'ozel_2', rol: 'faaliyet_ilerleme', baslik: 'Hizmetler' }] });
  rejectsPreference(() => validateSectionPresentation(JSON.parse(JSON.stringify(prefs)), { structure: removed, gorseller: 'temel' }), 'BOLUM', '$[1].bolum');
  const closed = customStructure({ closed: ['riskler'], custom: [{ kimlik: 'ozel_1', rol: 'ozel', baslik: 'Tedarik' }] });
  rejectsPreference(() => validateSectionPresentation(JSON.parse(JSON.stringify(prefs)), { structure: closed, gorseller: 'temel' }), 'KAPALI', '$[0].bolum');
  const decided = removeSectionPresentation(prefs, 'riskler');
  assert.deepEqual(JSON.parse(JSON.stringify(decided)), [{ bolum: 'ozel_1', bicimler: [{ tur: 'tablo', en_cok: 1 }] }]);
  assert.equal(removeSectionPresentation(decided, 'ozel_1'), null);
  // Başlık ve sıra değişikliği tercih anahtarını (bölüm kimliğini) değiştirmez.
  const renamed = customStructure({ custom: [{ kimlik: 'ozel_2', rol: 'faaliyet_ilerleme', baslik: 'Hizmetler' }, { kimlik: 'ozel_1', rol: 'ozel', baslik: 'Satın Alma ve Lisanslar' }] });
  const kept = validateSectionPresentation(JSON.parse(JSON.stringify(decided)), { structure: renamed, gorseller: 'temel' });
  assert.deepEqual(JSON.parse(JSON.stringify(kept)), JSON.parse(JSON.stringify(decided)));
});

// ---------------------------------------------------------------- üretim girişleri

test('üretim yapılandırması bileşen tercihini yalnızca sunum.bilesenler alanında kabul eder; diğer yerler bilinmeyen alan olarak reddedilir', () => {
  const base = () => ({
    sema: '4i-studyo-1',
    istek: { rapor_turu: 'haftalik', kapsam: { tur: 'ekip', kimlikler: ['tum_ekip'] } },
    yazim: {}, sunum: {},
    yapi: { kip: 'ozel', yaklasim: 'proje', bolumler: CANONICAL.map((kimlik) => ({ kimlik })) }
  });
  assert.ok(studioConfig.validateStudioConfig(base(), { now: NOW }));
  const variants = [
    [(config) => { config.sunum.bolumler = [{ bolum: 'faaliyetler', bicimler: 'tumu' }]; }, 'STUDIO_UNKNOWN_FIELD', '$.sunum:unsupported'],
    [(config) => { config.yapi.bolum_sunumlari = [{ bolum: 'faaliyetler', bicimler: 'tumu' }]; }, 'STUDIO_STRUCTURE_INVALID', '$.yapi:invalid'],
    [(config) => { config.yapi.bolumler[2].bicimler = 'tumu'; }, 'STUDIO_STRUCTURE_INVALID', '$.yapi.bolumler[2]:invalid'],
    [(config) => { config.bilesenler = []; }, 'STUDIO_UNKNOWN_FIELD', '$:unsupported'],
    [(config) => { config.sunum.bilesenler = ['tablo']; }, 'STUDIO_INVALID', '$.sunum.bilesenler:object_required'],
    [(config) => { config.sunum.bilesenler = { bicimler: 'tumu' }; }, 'STUDIO_UNKNOWN_FIELD', '$.sunum.bilesenler:unsupported'],
    [(config) => { config.sunum.bilesenler = { bolumler: [{ bolum: 'kaynak_ve_yontem', bicimler: 'tumu' }] }; }, 'STUDIO_PRESENTATION_INVALID', '$.sunum.bilesenler.bolumler[0].bolum:invalid']
  ];
  // 4I-E3B/C: geçerli bölüm tercihi kanonik biçimde yapılandırmaya girer; alanın yokluğu bugünkü yapılandırmayı korur.
  const accepted = base();
  accepted.sunum.bilesenler = { bolumler: [{ bolum: 'faaliyetler', bicimler: [{ tur: 'tablo', en_cok: 2 }, { tur: 'paragraf', en_cok: 3 }] }] };
  assert.deepEqual(JSON.parse(JSON.stringify(studioConfig.validateStudioConfig(accepted, { now: NOW }).sunum.bilesenler)),
    { bolumler: [{ bolum: 'faaliyetler', bicimler: [{ tur: 'paragraf', en_cok: 3 }, { tur: 'tablo', en_cok: 2 }] }] });
  assert.equal(Object.hasOwn(studioConfig.validateStudioConfig(base(), { now: NOW }).sunum, 'bilesenler'), false);
  for (const [mutate, code, field] of variants) {
    const config = base();
    mutate(config);
    assert.throws(() => studioConfig.validateStudioConfig(config, { now: NOW }), (error) => {
      assert.equal(error.name, 'StudioConfigError');
      assert.equal(error.code, code);
      assert.deepEqual(error.details, [field]);
      return true;
    }, JSON.stringify(config).slice(0, 120));
  }
});

test('bileşen ve sunum sözleşmelerine üretimde tek giriş noktası vardır: sunucu, Stüdyo arayüzü ve uçlar bileşen kompozisyonu modülünü kullanır', () => {
  const offenders = [];
  const walk = (directory) => fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(directory, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
  for (const file of walk(path.join(ROOT, 'src')).filter((candidate) => /\.(m?js|jsx)$/u.test(candidate))) {
    const relative = path.relative(ROOT, file).split(path.sep).join('/');
    // 4I-E3B/C: saf sözleşmeler yalnızca kanonik kompozisyon modülünden ve yapılandırma doğrulayıcısından kullanılır.
    if (['reportComponents.js', 'reportSectionPresentation.js', 'reportComponentComposition.js', 'reportStudioConfig.js']
      .some((name) => relative === `src/domain/ai/report/${name}`)) continue;
    // Yorumlardaki anma sayılmaz; yalnızca içe aktarma belirteçleri denetlenir.
    if (/(?:from|import)\s*\(?\s*['"][^'"]*(?:reportComponents|reportSectionPresentation)\.js['"]/u.test(fs.readFileSync(file, 'utf8'))) offenders.push(relative);
  }
  assert.deepEqual(offenders, []);
});
