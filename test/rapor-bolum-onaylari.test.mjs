/**
 * Yönetici raporu bölüm onayları: bir bölümdeki değişiklik yalnızca etkilediği bölümün incelemesini düşürür.
 * Raporun son onayı belgenin bütününe bağlıdır ve her içerik değişikliğinde yeniden istenir.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { withStudioStack } from './helpers/executiveStudioHarness.mjs';

const svc = await import('../src/server/ai/report/reportStudioService.js');
const { RICH_TEXT_SCHEMA, validateRichTextDocument } = await import('../src/domain/ai/report/reportRichText.js');
const { staleCaptionMentions, reportCompositionCaptions } = await import('../src/domain/ai/report/reportComponentComposition.js');
const { completedStages, draftStatus, studioPendingSections } = await import('../src/features/ai/reports/executive/studioModel.js');

const CONFIG = Object.freeze({
  sema: '4i-studyo-1',
  istek: { rapor_turu: 'haftalik', kapsam: { tur: 'ekip', kimlikler: ['tum_ekip'] }, ayrinti: 'standart' },
  yazim: { hedef_kitle: 'ust_yonetim', uslup: 'analitik' },
  sunum: { gorseller: 'temel', kapak: 'koyu' }
});

const uret = (deps) => svc.generateStudioDraft({ deps, body: { yapilandirma: CONFIG } });
const oku = (deps, view) => svc.readStudioDraft({ deps, draftId: view.kimlik });
const kaydet = (deps, view, body) => svc.saveStudioDraft({ deps, draftId: view.kimlik, body });
const incele = (deps, durum, kimlikler, incelendi = true) => kaydet(deps, durum, {
  surum: durum.surum, incelemeSurumu: durum.incelemeSurumu, inceleme: kimlikler.map((bolum) => ({ bolum, incelendi }))
});
const onayla = (deps, durum) => svc.approveStudioDraft({ deps, draftId: durum.kimlik, body: { surum: durum.surum, incelemeSurumu: durum.incelemeSurumu, beyan: true } });
const incelenenler = (durum) => durum.bolumler.filter(({ incelendi }) => incelendi).map(({ kimlik }) => kimlik);
/** Kayıtlı belgenin tek bölümünde ilk bloğun metnini değiştirir. */
async function duzenle(deps, durum, index, metin) {
  const { belge } = await oku(deps, durum);
  const yeni = structuredClone(belge);
  yeni.bolumler[index].bloklar[0].parcalar = [{ metin }];
  return kaydet(deps, durum, { surum: durum.surum, belge: yeni });
}

test('bir bölümün art arda düzenlenmesi yalnızca o bölümün incelemesini düşürür; son onay yeniden istenir', async () => {
  await withStudioStack({}, async ({ deps }) => {
    const view = await uret(deps);
    const kimlikler = view.belge.bolumler.map(({ kimlik }) => kimlik);
    const digerleri = kimlikler.filter((_, index) => index !== 1);
    let durum = await onayla(deps, await incele(deps, view, kimlikler));
    assert.equal(durum.durum, 'onaylandi');
    for (const metin of ['Birinci düzeltme.', 'İkinci düzeltme.', 'Üçüncü düzeltme.']) {
      durum = await duzenle(deps, durum, 1, metin);
      assert.deepEqual(incelenenler(durum), digerleri, metin);
      assert.equal(durum.onay, null, 'son onay belgenin bütününe bağlıdır');
    }
    await assert.rejects(onayla(deps, durum), (error) => {
      assert.equal(error.code, 'STUDIO_REVIEW_INCOMPLETE');
      assert.deepEqual(error.details.bolumler, [kimlikler[1]], 'yalnızca değişen bölüm beklenir');
      return true;
    });
    durum = await onayla(deps, await incele(deps, durum, [kimlikler[1]]));
    assert.equal(durum.durum, 'onaylandi');
    assert.deepEqual(incelenenler(await oku(deps, durum)), kimlikler, 'yeniden okunan taslak aynı durumu taşır');
  });
});

test('sürüm geri yükleme yalnızca metni değişen bölümün incelemesini düşürür', async () => {
  await withStudioStack({}, async ({ deps }) => {
    const view = await uret(deps);
    const kimlikler = view.belge.bolumler.map(({ kimlik }) => kimlik);
    const degisen = await duzenle(deps, view, 2, 'Yönetici bu bölümü yeniden yazdı.');
    const incelenen = await incele(deps, degisen, kimlikler);
    const geri = await kaydet(deps, incelenen, { surum: incelenen.surum, geriYukle: 1 });
    assert.deepEqual(incelenenler(geri), kimlikler.filter((_, index) => index !== 2));
  });
});

test('geç gelen kayıt ve inceleme, daha yeni kararın üzerine yazamaz', async () => {
  await withStudioStack({}, async ({ deps }) => {
    const view = await uret(deps);
    const [a, b] = view.belge.bolumler.map(({ kimlik }) => kimlik);
    const ilk = await incele(deps, view, [a, b]);
    const geriAlinan = await incele(deps, ilk, [a], false);
    // İlk inceleme isteğinin gecikmiş yinelemesi geri alınan kararı canlandırmaz.
    await assert.rejects(incele(deps, view, [a]), { code: 'STUDIO_VERSION_CONFLICT' });
    const duzenlenen = await duzenle(deps, geriAlinan, 1, 'Yeni metin.');
    await assert.rejects(incele(deps, geriAlinan, [b]), { code: 'STUDIO_VERSION_CONFLICT' });
    await assert.rejects(kaydet(deps, view, { surum: view.surum, belge: view.belge }), { code: 'STUDIO_VERSION_CONFLICT' });
    assert.deepEqual(incelenenler(await oku(deps, duzenlenen)), []);
  });
});

test('yeniden üretilen rapor incelenmemiş başlar; önceki taslağın onayı ve incelemeleri değişmez', async () => {
  await withStudioStack({}, async ({ deps }) => {
    const onceki = await uret(deps);
    const kimlikler = onceki.belge.bolumler.map(({ kimlik }) => kimlik);
    await onayla(deps, await incele(deps, onceki, kimlikler));
    const yeni = await uret(deps);
    assert.notEqual(yeni.kimlik, onceki.kimlik);
    assert.deepEqual(incelenenler(yeni), []);
    assert.equal(yeni.onay, null);
    await duzenle(deps, yeni, 0, 'Yeni raporun metni.');
    const korunan = await oku(deps, onceki);
    assert.equal(korunan.durum, 'onaylandi');
    assert.deepEqual(incelenenler(korunan), kimlikler);
  });
});

test('yetkili kanıt değişirse bölüm incelemesi raporu geçerli kılmaz', async () => {
  await withStudioStack({}, async ({ deps, stack }) => {
    const view = await uret(deps);
    await onayla(deps, await incele(deps, view, view.belge.bolumler.map(({ kimlik }) => kimlik)));
    stack.db.executiveScope.splice(0, stack.db.executiveScope.length);
    await assert.rejects(oku(deps, view), { code: 'STUDIO_DRAFT_INVALIDATED' });
  });
});

test('metindeki tablo ve şekil göndergesi ancak gösterdiği bileşen değişince boşa düşer', () => {
  const bolum = (kimlik, metin, ek = {}) => ({ kimlik, bloklar: [{ tur: 'paragraf', parcalar: [{ metin }] }], one_cikan_tespit: null, ...ek });
  const numaralar = (tablolar, sekiller) => new Map([
    ...tablolar.map((id, index) => [id, { etiket: 'Tablo', numara: index + 1 }]),
    ...sekiller.map((id, index) => [id, { etiket: 'Şekil', numara: index + 1 }])
  ]);
  const once = numaralar(['t1', 't2', 't3'], ['s1', 's2']);
  const sonra = numaralar(['t1', 't3'], ['s1', 's2']);
  const etkilenen = (...bolumler) => staleCaptionMentions(bolumler, once, sonra);
  assert.deepEqual(etkilenen(bolum('a', "Tablo 1'de görüldüğü gibi."), bolum('b', "Tablo 2'de görüldüğü gibi."), bolum('c', 'Şekil 2 sabittir.')), ['b']);
  assert.deepEqual(etkilenen(bolum('a', 'TABLO 1 ve 3 birlikte okunur.')), ['a'], 'aralıktaki ikinci numara da denetlenir');
  assert.deepEqual(etkilenen(bolum('a', 'Metin', { one_cikan_tespit: 'Ayrıntı tablo 3 içindedir.' })), ['a']);
  assert.deepEqual(etkilenen(bolum('a', 'Metin', { bilesenler: [{ baslik: 'Tablo 2 özeti', kaynak: { tur: 'taslak' } }] })), ['a']);
  assert.deepEqual(etkilenen(bolum('a', '2 tablo, 3 şekil ve Tablo 2026 yılı.'), bolum('b', 'Altyapıtablo 2 anılmaz.')), [], 'sayı ve ek sözcük gönderge değildir');
  assert.deepEqual(etkilenen(bolum('b', 'Tablo 1’de ve 2’de'), bolum('c', '2 numaralı Tablo’daki değer')), ['b', 'c']);
  assert.deepEqual(etkilenen(bolum('a', 'Tablo 1, 2. çeyrek'), bolum('b', 'Tablo 1, 2.12.2026')), []);
  for (const metin of ['2 numaralı tabloya göre', '2 ve 4 numaralı tablolar', '2 NUMARALI TABLONUN', 'TABLO 1 VEYA 2', 'Tablo 1 ya da 2', 'Tablo 1, 2. Her ikisi', 'Tablo 1‐4', 'Tablo 1‑4']) {
    assert.deepEqual(etkilenen(bolum('a', metin)), ['a'], metin);
  }
  for (const metin of ["Tablo 1 ve 2'nci çeyrek", 'Tablo 1, 12,2 milyon', 'Tablo 1 ve 2. çeyrek', '12,2 numaralı tablo', 'Tablo 1, 2:12', 'Tablo 1 ile 4 arasında', 'Tablo 1 ve 2 numaralı Şekil', 'Tablo 1 ile 2’nci dönem']) {
    assert.deepEqual(etkilenen(bolum('a', metin)), [], metin);
  }
  for (const [etiket, hedef] of [['Tablo', sonra], ['ŞEKİL', numaralar(['t1', 't2', 't3'], ['s1', 's3'])]]) {
    const oku = metin => staleCaptionMentions([bolum('a', metin)], once, hedef);
    for (const bag of [' ve ', ' İLE ', ', ']) {
      const dizi = etiket + ' 1' + bag + '2. ';
      assert.deepEqual(oku(dizi + 'İkisi birlikte değerlendirildi.'), ['a']);
      assert.deepEqual(oku(dizi + 'ikinci dönem'), []);
    }
    assert.deepEqual(oku('2 NUMARALI ' + (etiket === 'Tablo' ? 'TABLONUN' : 'ŞEKLİN')), ['a']);
  }
  const karma = bolum('a', 'Tablo 1 ve 2 numaralı Şekil');
  assert.deepEqual(staleCaptionMentions([karma], once, numaralar(['t1', 't2', 't3'], ['s2', 's1'])), ['a']);
  const parcali = bolum('a', '');
  parcali.bloklar[0].parcalar = [{ metin: 'S' }, { metin: '\u0327ekil 2' }];
  assert.deepEqual(staleCaptionMentions([parcali], once, numaralar(['t1', 't2', 't3'], ['s2', 's1'])), ['a']);
  const eski = numaralar(['a', 'b', 'c', 'd'], []);
  const yeni = numaralar(['a', 'c', 'b', 'd'], []);
  const kutu = { veri: { metin: 'Tablo 1–4' } };
  const liste = { veri: { ogeler: [{ metin: 'Tablo 2' }] } };
  const belge = { bolumler: [{ kimlik: 'k', bloklar: [kutu] }, { kimlik: 'l', bloklar: [liste] }] };
  const ayri = bolum('ayri', 'Tablo');
  ayri.bloklar.push(...bolum('x', '2').bloklar);
  const bolumler = [ayri, bolum('k', ''), bolum('l', ''), bolum('m', 'Tablo 1-4'), bolum('n', 'Tablo 1 ve 4')];
  bolumler.push(bolum('sabit', 'Tablo 1'), bolum('uzun', 'Tablo 1,' + ' '.repeat(3988) + '2'), bolum('ikil', 'Tablo 1 ile 4'));
  belge.bolumler.push({ kimlik: 'sabit', bloklar: [{ veri: { metin: 'Tablo 1' } }, { veri: { ogeler: [{ metin: 'Tablo 4' }] } }] });
  assert.deepEqual(staleCaptionMentions(bolumler, eski, yeni, belge), ['k', 'l', 'm', 'uzun']);
  assert.deepEqual(staleCaptionMentions(bolumler, eski, eski, belge), []);
});

test('doğrulanmış metnin başlığı kompozisyondan kimlikle okunur ve değişen tabloyu izler', () => {
  const sectionIds = ['ozel_1', 'ozel_2', 'ozel_3', 'ozel_4'];
  const belge = (ids) => validateRichTextDocument({
    sema: RICH_TEXT_SCHEMA,
    bolumler: ids.map(kimlik => ({ kimlik, bloklar: [{ tur: 'paragraf', parcalar: [{ metin: 'Durum' }] }] }))
  }, { sectionIds, movableSectionIds: sectionIds });
  const kayitli = belge(sectionIds);
  const tasinan = belge(['ozel_3', 'ozel_4', 'ozel_2', 'ozel_1']);
  const [a, b, c, d] = sectionIds.map((kimlik, i) => ({
    kimlik, baslik: i === 2 ? 'Tablo 1 değerlendirmesi' : 'Genel durum',
    bloklar: i < 2 ? [{ kimlik, tur: 'tablo' }] : []
  }));
  const once = { bolumler: [a, b, c, d] };
  const sonra = { bolumler: [c, d, b, a] };
  const beklenen = ['ozel_3', 'ozel_2', 'ozel_1'];
  assert.equal(Object.hasOwn(tasinan.bolumler[0], 'baslik'), false);
  assert.deepEqual(staleCaptionMentions(tasinan.bolumler, reportCompositionCaptions(once), reportCompositionCaptions(sonra), sonra), beklenen);
  assert.deepEqual([...studioPendingSections(tasinan, kayitli, once)], beklenen);
});

test('istemci: yalnızca yeri değişen bölüm incelenmiş kalır; sıra değişikliği düzenleme sayılır', () => {
  const bolum = (kimlik, metin = kimlik) => ({ kimlik, bloklar: [{ tur: 'paragraf', parcalar: [{ metin }] }], one_cikan_tespit: null });
  const kayitli = { bolumler: [bolum('a'), bolum('b'), bolum('c')] };
  assert.deepEqual([...studioPendingSections({ bolumler: [bolum('b'), bolum('a'), bolum('c')] }, kayitli)], []);
  assert.deepEqual([...studioPendingSections({ bolumler: [bolum('b'), bolum('a', 'yeni'), bolum('c')] }, kayitli)], ['a']);
  const belge = { bolumler: [bolum('a'), bolum('b'), bolum('c', 'Tablo 1'), bolum('d')] };
  const kompozisyon = { bolumler: ['a', 'b'].map(kimlik => ({ kimlik, bloklar: [{ kimlik, tur: 'tablo' }] })) };
  const tasinan = { bolumler: [belge.bolumler[1], belge.bolumler[0], ...belge.bolumler.slice(2)] };
  assert.deepEqual([...studioPendingSections(tasinan, belge, kompozisyon)], ['b', 'a', 'c'], 'numaralar ve açık gönderme kayıt öncesinde bekler');
  assert.deepEqual([...studioPendingSections({ ...belge }, belge, kompozisyon)], [], 'eski sıraya dönünce bekleyen inceleme kalmaz');
  const taslak = { durum: 'taslak', ozgun: kayitli, belge: { bolumler: [bolum('b'), bolum('a'), bolum('c')] }, bolumler: [] };
  assert.equal(draftStatus({ draft: taslak }).etiket, 'Düzenlendi');
});

test('yeniden üretimde aşama göstergesi önceki raporun tamamlanan adımlarını göstermez', () => {
  const taslak = { durum: 'onaylandi', bolumler: [{ kimlik: 'a', incelendi: true, duzenlendi: true }] };
  assert.deepEqual([...completedStages({ draft: taslak, stage: 'yapilandir' })].sort(), ['duzenle', 'incele', 'olustur']);
  assert.deepEqual([...completedStages({ draft: taslak, stage: 'olustur', generating: true })], ['yapilandir']);
  assert.deepEqual([...completedStages({ draft: null, stage: 'olustur', generating: true })], ['yapilandir']);
});
