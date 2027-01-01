/**
 * Bilgin Aşama 4I-E4B — "Bilgin ile düzenle" dönüşümleri: madde listesine ve düzyazıya dönüştürme, kanıta dayalı
 * ayrıntılandırma ve bölümün yeniden sentezi. Dönüşüm yalnızca yöneticinin başlattığı tek sınırlı model çağrısıdır;
 * öneri taslağa kendiliğinden uygulanmaz, geçersiz kapsam model çağırmadan reddedilir, biçim kuralına uymayan yanıt
 * öneri üretmez, kaynaklı eylemler yalnızca bölüme izin verilen kaynak parçalarını görür ve önceki düzeltme
 * eylemlerinin istem baytları değişmez. Gerçek hizmet bellek içi SQL ikiziyle çalışır; model yanıtları
 * belirlenimcidir. Bütün veri sentetiktir.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { minimalDocx } from './helpers/reportSourceFixtures.mjs';
import { studioGateway, withStudioStack, writerResponseFor } from './helpers/executiveStudioHarness.mjs';
import { REPORT_BENCH_USERS } from './helpers/executiveReportBenchmarkSeed.mjs';

const svc = await import('../src/server/ai/report/reportStudioService.js');
const sources = await import('../src/server/ai/report/reportSourceService.js');
const { findStudioDraft, STUDIO_DRAFT_LIMITS } = await import('../src/server/ai/report/reportStudioStore.js');
const { resetSourceStoreForTests } = await import('../src/server/ai/report/reportSourceStore.js');
const { loadStudioAssets } = await import('../src/server/ai/report/reportStudioAssets.js');
const refinement = await import('../src/domain/ai/report/reportRefinement.js');
const { REPORT_REFINEMENT_ACTIONS, REPORT_REFINEMENT_BLOCK_ACTIONS, reportTransformTarget } = await import('../src/domain/ai/report/reportRefinementActions.js');
const { layoutAfterBlockRangeReplace, layoutAfterNarrativeReplace } = await import('../src/domain/ai/report/reportCompositionEditing.js');
const { richTextNarrativeKey, richTextDocumentChars, RICH_TEXT_LIMITS } = await import('../src/domain/ai/report/reportRichText.js');
const { buildReportSourcePackage } = await import('../src/domain/ai/report/reportSources.js');

const CONFIG = Object.freeze({
  sema: '4i-studyo-1',
  istek: { rapor_turu: 'haftalik', kapsam: { tur: 'ekip', kimlikler: ['tum_ekip'] }, ayrinti: 'standart' },
  yazim: { hedef_kitle: 'ust_yonetim', uslup: 'analitik' },
  sunum: { gorseller: 'temel', kapak: 'koyu' }
});
const sha256 = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const block = (tur, metin) => ({ tur, parcalar: [{ metin }] });

async function rejects(promise, code, check = null) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code, `${error.code} ≠ ${code}: ${error.message}`);
    check?.(error);
    return true;
  });
}

/** İlk çağrı taslağı üretir; sonraki çağrılar sırayla verilen dönüşüm yanıtlarını döndürür. */
function transformGateway(responses) {
  return studioGateway((options, count) => (count === 1 ? { text: writerResponseFor(options.messages) }
    : { text: typeof responses === 'function' ? responses(options, count) : responses[count - 2] }));
}

/** Taslak üretir ve ilk bölümü verilen bloklarla kaydeder (sürüm 2). */
async function draftWithBlocks(deps, blocks, kaynaklar = undefined) {
  const view = await svc.generateStudioDraft({ deps, body: kaynaklar === undefined ? { yapilandirma: CONFIG } : { yapilandirma: CONFIG, kaynaklar } });
  const belge = JSON.parse(JSON.stringify(view.belge));
  belge.bolumler[0].bloklar = blocks;
  delete belge.bolumler[0].bilesenler;
  await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: view.surum, belge } });
  const saved = await svc.readStudioDraft({ draftId: view.kimlik, deps });
  return { view: saved, sectionId: saved.belge.bolumler[0].kimlik };
}

const THREE_PARAGRAPHS = [
  block('paragraf', 'Bu hafta Kuzey hattında 12 görev tamamlandı.'),
  block('paragraf', 'Tedarik gecikmesi iki işi etkiledi; yeni takvim hazırlanıyor.'),
  block('paragraf', 'Ekip, önümüzdeki hafta sınama ortamını devreye almayı planlıyor.')
];

test('dönüşüm: eylem kataloğu önceki eylemleri korur; yeni eylemler blok çıktılı ve doğru kapsamlarla sınırlıdır', () => {
  assert.deepEqual(REPORT_REFINEMENT_BLOCK_ACTIONS, ['maddele', 'duzyaziya', 'ayrintilandir', 'yeniden_sentezle']);
  assert.equal(REPORT_REFINEMENT_ACTIONS.kisalt.etiket, 'Daha özlü ifade et');
  assert.equal(REPORT_REFINEMENT_ACTIONS.profesyonel.etiket, 'Yönetici diline uygunlaştır');
  // Yalnızca etiketler değişti; modele giden yönergeler önceki baytlarla aynıdır.
  assert.equal(REPORT_REFINEMENT_ACTIONS.kisalt.yonerge, 'Metni anlamını ve olgularını koruyarak belirgin biçimde kısalt (yaklaşık üçte bir oranında); yinelenen ve ikincil ifadeleri çıkar.');
  assert.equal(REPORT_REFINEMENT_ACTIONS.profesyonel.yonerge, 'Metni kurumsal yönetici raporu diline yükselt: ölçülü, kesin ve kişisiz ifadeler kullan; gündelik dili ve abartıyı çıkar.');
  const allowed = (action, scope) => refinement.reportRefinementScopeAllowed(action, scope);
  assert.ok(allowed('kisalt', 'secim') && allowed('kisalt', 'bolum') && !allowed('kisalt', 'blok'));
  assert.ok(allowed('maddele', 'blok') && allowed('maddele', 'bolum') && !allowed('maddele', 'secim'));
  assert.ok(allowed('yeniden_sentezle', 'bolum') && !allowed('yeniden_sentezle', 'blok') && !allowed('yeniden_sentezle', 'secim'));
  assert.ok(!allowed('uydur', 'bolum') && !allowed('kisalt', 'tum'));
});

test('dönüşüm: seçili paragraflar madde listesine dönüşür; öneri kendiliğinden uygulanmaz ve hak düşülür', async () => {
  const response = JSON.stringify({ sozlesme: '4i-duzeltme-1', bloklar: [
    { tur: 'paragraf', metin: 'Haftanın öne çıkan konuları:' },
    { tur: 'madde', metin: 'Tedarik gecikmesi iki işi etkiledi.' },
    { tur: 'madde', metin: 'Sınama ortamı önümüzdeki hafta devreye alınacak.' }
  ] });
  const gateway = transformGateway([response]);
  await withStudioStack({ gateway }, async ({ deps }) => {
    const { view, sectionId } = await draftWithBlocks(deps, THREE_PARAGRAPHS);
    const before = gateway.calls.length;
    const result = await svc.refineStudioDraft({ draftId: view.kimlik, deps, body: { surum: view.surum, bolum: sectionId, kapsam: 'blok', eylem: 'maddele', bloklar: { ilk: 1, son: 2 } } });
    assert.equal(gateway.calls.length, before + 1, 'tek model çağrısı');
    const call = gateway.calls.at(-1);
    assert.equal(call.allowRetry, false, 'gizli yeniden deneme yoktur');
    assert.equal(result.istemSurumu, 'duzeltme-istemi-2');
    assert.deepEqual(result.bloklar, { ilk: 1, son: 2 });
    assert.deepEqual(result.oneri.bloklar.map(({ tur }) => tur), ['paragraf', 'madde', 'madde']);
    assert.equal(result.bolumAnahtari, richTextNarrativeKey(view.belge.bolumler[0]));
    assert.equal(result.model.kalanDuzeltme, STUDIO_DRAFT_LIMITS.maxRefinementsPerDraft - 1);
    const text = call.messages.at(-1).content;
    assert.ok(text.startsWith('SEÇİLEN BLOKLAR'), 'yalnızca seçilen bloklar yeniden yazılır');
    assert.ok(text.includes('Tedarik gecikmesi iki işi etkiledi') && text.includes('sınama ortamını'));
    const [selected, context] = text.split('BAĞLAM');
    assert.ok(!selected.includes('12 görev tamamlandı'), 'seçim dışı paragraf seçime girmez');
    assert.ok(context.includes('12 görev tamamlandı'), 'seçim dışı paragraf yalnızca bağlamdır');
    assert.ok(call.messages[0].content.includes('ÇIKTI SÖZLEŞMESİ (4i-duzeltme-1, dönüşüm)'));
    assert.ok(!call.messages.some(({ content }) => content.startsWith('EK KAYNAK İLETİSİ')), 'kaynaksız taslakta kaynak iletisi yoktur');
    const after = await svc.readStudioDraft({ draftId: view.kimlik, deps });
    assert.equal(after.surum, view.surum, 'öneri taslağa kendiliğinden uygulanmaz');
    assert.deepEqual(after.belge, view.belge);
  });
});

test('dönüşüm: kabul edilen öneri olağan düzenleme olarak kaydedilir; inceleme yenilenir, iddia kararı kendiliğinden verilmez', async () => {
  const response = JSON.stringify({ sozlesme: '4i-duzeltme-1', bloklar: [{ tur: 'paragraf', metin: 'Bu hafta Kuzey hattında 12 görev tamamlandı ve tedarik gecikmesi iki işi etkiledi.' }] });
  const gateway = transformGateway([response]);
  await withStudioStack({ gateway }, async ({ deps }) => {
    const { view, sectionId } = await draftWithBlocks(deps, [block('madde', 'Kuzey hattında 12 görev tamamlandı.'), block('madde', 'Tedarik gecikmesi iki işi etkiledi.')]);
    const reviewed = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: view.surum, incelemeSurumu: view.incelemeSurumu, inceleme: [{ bolum: sectionId, incelendi: true }] } });
    const result = await svc.refineStudioDraft({ draftId: view.kimlik, deps, body: { surum: reviewed.surum, bolum: sectionId, kapsam: 'blok', eylem: 'duzyaziya', bloklar: { ilk: 0, son: 1 } } });
    const belge = JSON.parse(JSON.stringify(view.belge));
    belge.bolumler[0].bloklar = result.oneri.bloklar.map(({ tur, metin }) => block(tur, metin));
    const saved = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: reviewed.surum, belge } });
    assert.equal(saved.surum, reviewed.surum + 1);
    const after = await svc.readStudioDraft({ draftId: view.kimlik, deps });
    assert.equal(after.bolumler.find(({ kimlik }) => kimlik === sectionId).incelendi, false, 'değişen bölümün incelemesi yenilenmelidir');
    assert.deepEqual(after.sorunluIddialar ?? [], view.sorunluIddialar ?? [], 'iddia kararları kendiliğinden değişmez');
  });
});

test('dönüşüm: uyumsuz kapsam, bölünmüş liste, alt başlık ve serbest istek model çağırmadan reddedilir', async () => {
  const gateway = transformGateway(() => assert.fail('geçersiz istek model çağırmamalı'));
  await withStudioStack({ gateway }, async ({ deps }) => {
    const { view, sectionId } = await draftWithBlocks(deps, [
      block('paragraf', 'Giriş paragrafı.'),
      block('madde', 'Birinci madde.'),
      block('madde', 'İkinci madde.'),
      block('alt_baslik', 'Ara başlık'),
      block('paragraf', 'Başlık sonrası paragraf.')
    ]);
    const calls = gateway.calls.length;
    const refine = (body) => svc.refineStudioDraft({ draftId: view.kimlik, deps, body: { surum: view.surum, bolum: sectionId, ...body } });
    await rejects(refine({ kapsam: 'secim', eylem: 'maddele', secim: 'Giriş' }), 'STUDIO_INVALID_REQUEST');
    await rejects(refine({ kapsam: 'blok', eylem: 'netlestir', bloklar: { ilk: 0, son: 0 } }), 'STUDIO_INVALID_REQUEST');
    await rejects(refine({ kapsam: 'blok', eylem: 'yeniden_sentezle', bloklar: { ilk: 0, son: 0 } }), 'STUDIO_INVALID_REQUEST');
    await rejects(refine({ kapsam: 'blok', eylem: 'duzyaziya', bloklar: { ilk: 1, son: 1 } }), 'STUDIO_INVALID_REQUEST', (error) => {
      assert.equal(error.details?.reason, 'bloklar', 'listenin yarısı dönüştürülemez');
    });
    await rejects(refine({ kapsam: 'blok', eylem: 'maddele', bloklar: { ilk: 0, son: 4 } }), 'STUDIO_INVALID_REQUEST');
    await rejects(refine({ kapsam: 'bolum', eylem: 'yeniden_sentezle' }), 'STUDIO_INVALID_REQUEST');
    await rejects(refine({ kapsam: 'bolum', eylem: 'maddele', bloklar: { ilk: 0, son: 0 } }), 'STUDIO_INVALID_REQUEST');
    await rejects(refine({ kapsam: 'blok', eylem: 'maddele', bloklar: { ilk: 0, son: 9 } }), 'STUDIO_INVALID_REQUEST');
    await rejects(refine({ kapsam: 'blok', eylem: 'maddele', bloklar: { ilk: 0, son: 0, fazla: 1 } }), 'STUDIO_INVALID_REQUEST');
    await rejects(refine({ kapsam: 'blok', eylem: 'maddele', bloklar: { ilk: 0, son: 0 }, istek: 'Rakam ekle' }), 'STUDIO_INVALID_REQUEST');
    await rejects(refine({ kapsam: 'bolum', eylem: 'netlestir', bloklar: { ilk: 0, son: 0 } }), 'STUDIO_INVALID_REQUEST');
    assert.equal(gateway.calls.length, calls, 'hiçbir geçersiz istek model çağırmaz');
    assert.equal((await svc.readStudioDraft({ draftId: view.kimlik, deps })).model.duzeltmeCagrisi, 0, 'hak düşülmez');
  });
});

test('dönüşüm: blok sınırındaki bölümde tek blok madde listesine dönüştürülmek istenirse model çağrılmadan reddedilir', async () => {
  // Madde listesi en az iki blok ister; 40 bloklu bölümde tek blok seçilince yalnızca bir blok yeri kalır ve hiçbir
  // yanıt geçerli olamazdı. İstek hak düşülmeden ve model çağrılmadan reddedilir; iki blok seçimi kabul edilir.
  const gateway = transformGateway(() => JSON.stringify({ sozlesme: '4i-duzeltme-1', bloklar: [{ tur: 'madde', metin: 'Kısa paragraf 4.' }, { tur: 'madde', metin: 'Kısa paragraf 5.' }] }));
  await withStudioStack({ gateway }, async ({ deps }) => {
    const full = Array.from({ length: 40 }, (_, index) => block('paragraf', `Kısa paragraf ${index + 1}.`));
    const { view, sectionId } = await draftWithBlocks(deps, full);
    const calls = gateway.calls.length;
    const refine = (bloklar) => svc.refineStudioDraft({ draftId: view.kimlik, deps, body: { surum: view.surum, bolum: sectionId, kapsam: 'blok', eylem: 'maddele', bloklar } });
    await rejects(refine({ ilk: 3, son: 3 }), 'STUDIO_INVALID_REQUEST', (error) => assert.match(error.message, /En az iki blok seçin/u));
    assert.equal(gateway.calls.length, calls, 'olanaksız istek model çağırmaz');
    assert.equal((await svc.readStudioDraft({ draftId: view.kimlik, deps })).model.duzeltmeCagrisi, 0, 'hak düşülmez');
    const result = await refine({ ilk: 3, son: 4 });
    assert.equal(result.oneri.bloklar.length, 2);
    assert.equal(gateway.calls.length, calls + 1);
  });
});

test('dönüşüm: alt başlıklı bölümde başlık dışındaki numaralı liste seçilebilir; başlık yalnızca bağlamdır ve yerinde kalır', async () => {
  const response = JSON.stringify({ sozlesme: '4i-duzeltme-1', bloklar: [{ tur: 'paragraf', metin: 'Önce tedarik takvimi kesinleşecek, ardından sınama ortamı devreye alınacak.' }] });
  const gateway = transformGateway([response]);
  await withStudioStack({ gateway }, async ({ deps }) => {
    const { view, sectionId } = await draftWithBlocks(deps, [
      block('paragraf', 'Giriş paragrafı.'),
      block('alt_baslik', 'Sonraki adımlar'),
      block('numara', 'Tedarik takvimi kesinleşecek.'),
      block('numara', 'Sınama ortamı devreye alınacak.')
    ]);
    const result = await svc.refineStudioDraft({ draftId: view.kimlik, deps, body: { surum: view.surum, bolum: sectionId, kapsam: 'blok', eylem: 'duzyaziya', bloklar: { ilk: 2, son: 3 } } });
    assert.deepEqual(result.bloklar, { ilk: 2, son: 3 });
    const text = gateway.calls.at(-1).messages.at(-1).content;
    const [selected, context] = text.split('BAĞLAM');
    assert.ok(selected.includes('"tur":"numara"'), 'numaralı öğe türüyle iletilir');
    assert.ok(!selected.includes('Sonraki adımlar'), 'alt başlık yeniden yazılacak bloklara girmez');
    assert.ok(context.includes('[Alt başlık] Sonraki adımlar'), 'alt başlık bağlamda işaretli görünür');
    assert.ok(gateway.calls.at(-1).messages[0].content.includes('"numara" (numaralı liste öğesi)'));
    const belge = JSON.parse(JSON.stringify(view.belge));
    belge.bolumler[0].bloklar.splice(2, 2, ...result.oneri.bloklar.map(({ tur, metin }) => block(tur, metin)));
    await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: view.surum, belge } });
    const after = await svc.readStudioDraft({ draftId: view.kimlik, deps });
    assert.deepEqual(after.belge.bolumler[0].bloklar.map(({ tur }) => tur), ['paragraf', 'alt_baslik', 'paragraf'], 'başlık yerinde kalır');
  });
});

test('dönüşüm: biçim kuralına uymayan yanıt öneri üretmez, taslağı değiştirmez ve kendiliğinden yeniden denenmez', async () => {
  const invalid = [
    JSON.stringify({ sozlesme: '4i-duzeltme-1', bloklar: [{ tur: 'paragraf', metin: 'Yalnızca düzyazı.' }] }),
    JSON.stringify({ sozlesme: '4i-duzeltme-1', bloklar: [{ tur: 'madde', metin: '• İşaretli madde.' }, { tur: 'madde', metin: 'İkinci.' }] }),
    JSON.stringify({ sozlesme: '4i-duzeltme-1', bloklar: [{ tur: 'madde', metin: 'Bir.' }, { tur: 'paragraf', metin: 'Araya giren paragraf.' }, { tur: 'madde', metin: 'İki.' }] }),
    JSON.stringify({ sozlesme: '4i-duzeltme-1', bloklar: [{ tur: 'alt_baslik', metin: 'Başlık' }] }),
    JSON.stringify({ sozlesme: '4i-duzeltme-1', paragraflar: [{ metin: 'Eski biçim.' }] }),
    'Elbette! İşte liste.'
  ];
  const reasons = ['bicim', 'madde_isareti', 'bicim', 'blok', 'alan', 'json'];
  const gateway = transformGateway(invalid);
  await withStudioStack({ gateway }, async ({ deps }) => {
    const { view, sectionId } = await draftWithBlocks(deps, THREE_PARAGRAPHS);
    for (const reason of reasons) {
      const calls = gateway.calls.length;
      await rejects(svc.refineStudioDraft({ draftId: view.kimlik, deps, body: { surum: view.surum, bolum: sectionId, kapsam: 'blok', eylem: 'maddele', bloklar: { ilk: 0, son: 2 } } }),
        'AI_PROVIDER_RESPONSE_INVALID', (error) => assert.equal(error.details?.refinementReason, reason));
      assert.equal(gateway.calls.length, calls + 1, 'geçersiz yanıt kendiliğinden yeniden denenmez');
    }
    const after = await svc.readStudioDraft({ draftId: view.kimlik, deps });
    assert.deepEqual(after.belge, view.belge, 'başarısız dönüşüm taslağı değiştirmez');
    assert.equal(after.model.duzeltmeCagrisi, reasons.length);
  });
});

test('dönüşüm: düzyazıya dönüştürmede madde içeren yanıt reddedilir; eski sürümle istenen dönüşüm çatışır', async () => {
  const gateway = transformGateway([JSON.stringify({ sozlesme: '4i-duzeltme-1', bloklar: [{ tur: 'madde', metin: 'Madde.' }] })]);
  await withStudioStack({ gateway }, async ({ deps }) => {
    const { view, sectionId } = await draftWithBlocks(deps, [block('madde', 'Bir.'), block('madde', 'İki.')]);
    await rejects(svc.refineStudioDraft({ draftId: view.kimlik, deps, body: { surum: view.surum, bolum: sectionId, kapsam: 'bolum', eylem: 'duzyaziya' } }),
      'AI_PROVIDER_RESPONSE_INVALID', (error) => assert.equal(error.details?.refinementReason, 'bicim'));
    await rejects(svc.refineStudioDraft({ draftId: view.kimlik, deps, body: { surum: view.surum - 1, bolum: sectionId, kapsam: 'bolum', eylem: 'duzyaziya' } }), 'STUDIO_VERSION_CONFLICT');
  });
});

test('dönüşüm: yeniden sentez ve ayrıntılandırma yalnızca kaynaklı eylemlerde ek kaynak parçalarını görür', async () => {
  resetSourceStoreForTests();
  // Yanıt, istenen eylemin çıktı biçimine göre seçilir (görev iletisindeki eylem kimliği).
  const gateway = transformGateway((options) => {
    const content = options.messages[1].content;
    if (content.startsWith('DÜZELTME İSTEĞİ')) return JSON.stringify({ sozlesme: '4i-duzeltme-1', paragraflar: [{ metin: 'Kısaltılmış metin.' }] });
    const action = JSON.parse(content.slice(content.indexOf('\n') + 1)).eylem.kimlik;
    return JSON.stringify({ sozlesme: '4i-duzeltme-1', bloklar: action === 'maddele'
      ? [{ tur: 'madde', metin: 'Birinci madde.' }, { tur: 'madde', metin: 'İkinci madde.' }]
      : [{ tur: 'paragraf', metin: 'Yöneticinin sağladığı belgeye göre bakım penceresi Cuma günüdür.' }] });
  });
  try {
    await withStudioStack({ gateway }, async ({ deps: base }) => {
      const deps = { ...base, sourcesFlag: () => true };
      const sourceDeps = { readConfig: deps.readConfig, studioFlag: deps.studioFlag, sourcesFlag: () => true, now: deps.now };
      let session = (await sources.createReportSourceSession({ deps: sourceDeps })).kaynakOturumu;
      session = (await sources.uploadReportSource({ sessionId: session.oturum, deps: sourceDeps,
        readBody: async () => ({ ad: 'bakim-notu.docx', icerik: minimalDocx([{ metin: 'Bakım penceresi Cuma günü 22.00 ile 23.00 arasıdır.' }]).toString('base64') }) })).kaynakOturumu;
      session = (await sources.uploadReportSource({ sessionId: session.oturum, deps: sourceDeps,
        readBody: async () => ({ ad: 'yalniz-faaliyet.docx', icerik: minimalDocx([{ metin: 'Yalnızca faaliyetlere ayrılan bilgi.' }]).toString('base64') }) })).kaynakOturumu;
      const sectionId = 'yonetici_degerlendirmesi';
      const yapi = { kip: 'ozel', kaynak_esleme: [
        { kaynak: 'Y1', karar: 'ata', bolumler: [sectionId] }, { kaynak: 'Y2', karar: 'ata', bolumler: ['faaliyetler'] }
      ] };
      const view = await svc.generateStudioDraft({ deps, body: { yapilandirma: { ...CONFIG, yapi }, kaynaklar: { oturum: session.oturum } } });
      const sourceMessages = (call) => call.messages.filter(({ content }) => content.startsWith('EK KAYNAK İLETİSİ'));
      for (const [eylem, kapsam, expected] of [['maddele', 'bolum', 0], ['ayrintilandir', 'bolum', 1], ['yeniden_sentezle', 'bolum', 1], ['kisalt', 'bolum', 0]]) {
        // Önceki eylemlerin (kisalt) istemine ek kaynak eklenmez; E1 sınırı korunur.
        await svc.refineStudioDraft({ draftId: view.kimlik, deps, body: { surum: view.surum, bolum: sectionId, kapsam, eylem } });
        const call = gateway.calls.at(-1);
        assert.equal(sourceMessages(call).length, expected, `${eylem}: ek kaynak iletisi sayısı`);
        if (expected) {
          assert.ok(sourceMessages(call)[0].content.includes('Bakım penceresi Cuma günü'), 'izin verilen kaynak parçası iletilir');
          const task = JSON.parse(call.messages[1].content.slice(call.messages[1].content.indexOf('\n') + 1));
          assert.doesNotMatch(JSON.stringify(call.messages), /yalniz-faaliyet\.docx|Yalnızca faaliyetlere ayrılan bilgi/u);
          assert.deepEqual(task.ek_kaynak, { ileti_sayisi: 1, sigmayan_parca: 0, yalniz_bu_bolume_atanan: ['Y1'] });
          assert.equal(task.eylem.kimlik, eylem);
        }
      }
    });
  } finally {
    resetSourceStoreForTests();
  }
});

test('dönüşüm: kısıtlı yapıda yalnızca bölüme izin verilen kaynakların parçaları iletilir; kaynaksız eylem kaynak görmez', async () => {
  const { style } = await loadStudioAssets();
  const docx = (metin) => ({ dosya_turu: 'docx', bolumler: [{ icerik: 'metin', konum: { tur: 'bolum', baslik: null, paragraf: [1, 1] }, metin }], ozet: { paragraf: 1, baslik: 0, tablo: 0 }, uyarilar: [] });
  const pkg = buildReportSourcePackage({ note: null, documents: [
    { kimlik: 'Y1', ad: 'izinli.docx', extraction: docx('İZİNLİ_KAYNAK_METNİ') },
    { kimlik: 'Y2', ad: 'izinsiz.docx', extraction: docx('İZİNSİZ_KAYNAK_METNİ') }
  ] });
  await withStudioStack({}, async ({ deps }) => {
    const view = await svc.generateStudioDraft({ deps, body: { yapilandirma: CONFIG } });
    const entry = findStudioDraft(view.kimlik, REPORT_BENCH_USERS.YONETICI, deps.now().getTime()).entry;
    const { buildReportSectionPlan } = await import('../src/domain/ai/report/reportSectionPlan.js');
    const planSection = { ...entry.plan.bolumler[0], ek_kaynaklar: ['Y1'] };
    const build = (actionId, sourceIds) => refinement.buildRefinementMessages({
      style, plan: entry.plan, planSection, originalSection: entry.draft.bolumler[0], evidencePackage: entry.evidencePackage,
      scope: 'bolum', actionId, transform: { sectionBlocks: [{ tur: 'paragraf', metin: 'Mevcut metin.' }], sourcePackage: pkg, sourceIds, maxBlocks: 40 }
    });
    const joined = build('yeniden_sentezle', planSection.ek_kaynaklar).map(({ content }) => content).join('\n');
    assert.ok(joined.includes('İZİNLİ_KAYNAK_METNİ'));
    assert.ok(!joined.includes('İZİNSİZ_KAYNAK_METNİ'), 'bölüme izin verilmeyen kaynak modele ulaşmaz');
    assert.ok(!joined.includes('izinsiz.docx'), 'izinsiz kaynağın adı da iletilmez');
    assert.ok(!build('maddele', ['Y1', 'Y2']).some(({ content }) => content.includes('KAYNAK_METNİ')), 'kaynaksız dönüşüm eylemi ek kaynak görmez');
    const sectionBlocks = [{ tur: 'paragraf', metin: 'Mevcut metin.' }, { tur: 'paragraf', metin: 'Son paragraf.' }];
    const messages = (kimlik, evidencePackage, yapi = null) => {
      const plan = buildReportSectionPlan(evidencePackage, style, { yapi, kaynakKimlikleri: ['Y1', 'Y2'] });
      const target = plan.bolumler.find((item) => item.kimlik === kimlik);
      return refinement.buildRefinementMessages({ style, plan, planSection: target, originalSection: entry.draft.bolumler[0],
        evidencePackage, scope: 'bolum', actionId: 'yeniden_sentezle',
        transform: { sectionBlocks, range: { ilk: 0, son: 0 }, sourcePackage: pkg, sourceIds: target.ek_kaynaklar ?? ['Y1', 'Y2'] } });
    };
    const task = (list) => JSON.parse(list[1].content.split('\n').at(-1));
    const evidence = { ...entry.evidencePackage, kanitlar: [
      { id: 'E1', tur: 'gorev', gorev: 'g1', durum: 'engelli', oncelik: 'critical', kilometre_tasi: true, baslik: 'Taşınma' }
    ], turetilmis: [] };
    for (const oncelik of ['kritik', 'yuksek_ve_uzeri']) {
      const gorev_secimi = { oncelik, odaklar: ['kilometre_tasi'] };
      const list = messages('yonetici_degerlendirmesi', { ...evidence, istek: { ...evidence.istek, gorev_secimi } });
      assert.deepEqual(task(list).rapor.gorev_secimi, gorev_secimi);
      assert.match(list.at(-1).content, /Son paragraf/u);
      assert.doesNotMatch(list.at(-1).content, /BAĞLAM/u);
      assert.match(list[0].content, /iki bildirimi de kendi kaynağına.*doğrulanmış saymazsın/u);
      for (const marker of ['İZİNLİ_KAYNAK_METNİ', 'İZİNSİZ_KAYNAK_METNİ']) assert.ok(JSON.stringify(list).includes(marker));
    }
    for (const id of ['riskler', 'oncelikler']) {
      const completeness = (bagimliliklar) => task(messages(id, { ...evidence, tamlik: { ...evidence.tamlik, bagimliliklar, kesit_tutarli: bagimliliklar === 'complete' } })).kanit;
      assert.equal(completeness('complete').bagimlilik_yonergesi, undefined);
      assert.match(completeness('partial').bagimlilik_yonergesi, /yokluğunu varsayma/u);
    }
    const bolumler = ['yonetici_degerlendirmesi', 'one_cikan_gelismeler', 'faaliyetler', 'riskler', 'oncelikler', 'ozel_1', 'genel_sonuc']
      .map((kimlik) => kimlik === 'ozel_1' ? { kimlik, baslik: 'Veri merkezi', rol: 'faaliyet_ilerleme', amac: 'Taşınma' } : { kimlik });
    for (const other of ['ozel_1', 'one_cikan_gelismeler']) {
      const list = messages('faaliyetler', evidence, { kip: 'ozel', bolumler, kaynak_esleme: [
        { kaynak: 'Y1', karar: 'ata', bolumler: ['faaliyetler', other] }, { kaynak: 'Y2', karar: 'ata', bolumler: ['ozel_1'] }
      ] });
      assert.deepEqual(task(list).ek_kaynak.ozel_faaliyetler, [{ baslik: 'Veri merkezi', amac: 'Taşınma', izinli_kaynaklar: other === 'ozel_1' ? ['Y1'] : [] }]);
      assert.doesNotMatch(JSON.stringify(list), /İZİNSİZ_KAYNAK_METNİ|izinsiz\.docx/u);
    }
  });
});

test('dönüşüm: önceki düzeltme eylemlerinin model iletileri dönüşüm eklenmeden önceki baytlarla aynıdır', async () => {
  const gateway = transformGateway(() => JSON.stringify({ sozlesme: '4i-duzeltme-1', paragraflar: [{ metin: 'Öneri.' }] }));
  await withStudioStack({ gateway }, async ({ deps }) => {
    const view = await svc.generateStudioDraft({ deps, body: { yapilandirma: CONFIG } });
    const sectionId = view.belge.bolumler[0].kimlik;
    await svc.refineStudioDraft({ draftId: view.kimlik, deps, body: { surum: 1, bolum: sectionId, kapsam: 'bolum', eylem: 'kisalt' } });
    await svc.refineStudioDraft({ draftId: view.kimlik, deps, body: { surum: 1, bolum: sectionId, kapsam: 'bolum', eylem: 'profesyonel' } });
    // Özetler 4I-E4A birleştirme işlemesinde (196370b) aynı sentetik girdiyle ölçülmüştür. Stil 1.3.0 tonu resmî rapor
    // kipini ekledi ve sistem iletisi bu tonu "Dilin:" satırında taşır; düzeltme şablonu değişmedi. Ton önceki değeriyle
    // yer değiştirince iletiler 196370b baytlarına birebir döner, yani tondan başka hiçbir bayt değişmemiştir.
    // Bölüm rehberi sonradan işleri adlarıyla anlatmaya yöneltildi; o da önceki değeriyle yer değiştirir.
    const { style } = await loadStudioAssets();
    const planMessage = gateway.calls[0].messages[1].content;
    const entryPlan = JSON.parse(planMessage.slice(planMessage.indexOf('\n{') + 1));
    const calls = gateway.calls.slice(1);
    assert.ok(calls.every((call) => call.messages[0].content.includes(`Dilin: ${style.anlati.ton}`)));
    const withPriorTone = calls.map((call) => call.messages.map((message, index) => (index === 0
      ? { ...message, content: message.content.replace(style.anlati.ton, PRIOR_STYLE_TONE) }
      : { ...message, content: message.content.replace(entryPlan.bolumler[0].yonerge, PRIOR_SUMMARY_GUIDANCE) })));
    assert.deepEqual(withPriorTone.map(sha256), PRIOR_REFINEMENT_DIGESTS);
  });
});

/** Stil 1.2.0 tonu (resmî rapor kipi eklenmeden önce). */
const PRIOR_STYLE_TONE = 'Yetkin bir yönetici analistinin dili: açık, ölçülü, somut, yargıda bulunurken kanıta dayalı.';
/** Yönetici Değerlendirmesi bölümünün önceki rehberi. */
const PRIOR_SUMMARY_GUIDANCE = 'Raporun özetidir: dönemin ana sonucunu ve yönetimin bilmesi gereken en önemli iki üç konuyu anlamlarıyla, kısa ve bütünlüklü biçimde değerlendir. Ayrıntıları burada sıralama; ayrıntılı anlatım ilgili bölümdedir.';

test('dönüşüm: blok aralığı değişince bileşen konumları aralıktan sonra kayar, aralığın içi aralığın başına gelir', () => {
  const paragraphs = (count) => Array.from({ length: count }, (_, index) => ({ tur: 'paragraf', parcalar: [{ metin: `P${index}` }] }));
  const entries = [{ kimlik: 'a', konum: 0 }, { kimlik: 'b', konum: 2 }, { kimlik: 'c', konum: 3 }, { kimlik: 'd', konum: 5 }, { kimlik: 'e' }];
  assert.deepEqual(layoutAfterBlockRangeReplace(entries, { ilk: 1, son: 3 }, 1, paragraphs(4)).map(({ konum }) => konum), [0, 1, 1, 3, undefined]);
  assert.deepEqual(layoutAfterBlockRangeReplace(entries, { ilk: 1, son: 2 }, 4, paragraphs(8)).map(({ konum }) => konum), [0, 1, 5, 7, undefined]);
});

test('dönüşüm: paragraf listeye dönüşünce bileşen listenin ortasında kalmaz, ilk geçerli sınıra taşınır', () => {
  // [A paragraf, B paragraf, C madde]; B iki maddeye dönüşür. Kayan konum 3 maddeler arasına düşerdi ve düzen
  // doğrulaması öneriyi model çağrısından sonra reddederdi; konum listenin sonuna taşınır.
  const item = (metin) => ({ tur: 'madde', parcalar: [{ metin }] });
  const result = [{ tur: 'paragraf', parcalar: [{ metin: 'A' }] }, item('B1'), item('B2'), item('C')];
  const entries = [{ kimlik: 'onceki', konum: 1 }, { kimlik: 'sonraki', konum: 2 }];
  const layout = layoutAfterBlockRangeReplace(entries, { ilk: 1, son: 1 }, 2, result);
  assert.deepEqual(layout.map(({ konum }) => konum), [1, 4]);
  assert.equal(layout[0], entries[0], 'geçerli konumdaki girdi aynı nesne kalır');
});

const PRIOR_REFINEMENT_DIGESTS = Object.freeze([
  'a5a7b198c0200749ef2bbf5a077e80c3b14bc689c97dfd9811025d81fb06e458',
  '902a091051ea174a324f0b3509aa30bae951137d21260009567dd737c7ffc61c'
]);

test('aralık dışı başlığı yutan birleşim reddedilir, ayırıcı sonrası bileşen doğru tarafta kalır', () => {
  const heading = { kimlik: 'riskler:alt_baslik.1', konum: 2 };
  const chart = { kimlik: 'riskler:grafik.1', konum: 6 };
  const result = [block('paragraf', 'A'), ...['B1', 'B2', 'C'].map((text) => block('madde', text))];
  assert.deepEqual(layoutAfterBlockRangeReplace([heading], { ilk: 1, son: 1 }, 2, result), null);
  const withSeparator = [block('paragraf', 'AB'), block('paragraf', ''), block('numara', 'C'), block('numara', 'D'), block('paragraf', 'E')];
  assert.deepEqual(layoutAfterBlockRangeReplace([chart], { ilk: 0, son: 1 }, 1, withSeparator), [{ ...chart, konum: 4 }]);
});

test('dönüşüm boyutunda JSON kaçışları ve komşu metin hesaba katılır, sığmayan istek hak tüketmez', async () => {
  const blocks = Array.from({ length: 9 }, () => block('paragraf', 'a'.repeat(3620)));
  const target = reportTransformTarget(blocks);
  assert.ok(Buffer.byteLength(target.textMessage) > 32768);
  assert.match(target.problem('yeniden_sentezle'), /Önce bölümü kısaltın/u);
  const quoted = Array.from({ length: 5 }, () => block('paragraf', '"'.repeat(3100)));
  assert.equal(reportTransformTarget(quoted).problem('duzyaziya'), null);
  assert.ok(reportTransformTarget([...quoted, block('paragraf', 'ş'.repeat(2000))], { ilk: 0, son: 4 }).problem('duzyaziya'));
  const gateway = transformGateway(() => assert.fail('sığmayan istek sağlayıcıya ulaşmamalı'));
  await withStudioStack({ gateway }, async ({ deps }) => {
    const { view, sectionId } = await draftWithBlocks(deps, blocks);
    await rejects(svc.refineStudioDraft({ draftId: view.kimlik, deps, body: {
      surum: view.surum, bolum: sectionId, kapsam: 'bolum', eylem: 'yeniden_sentezle'
    } }), 'STUDIO_INVALID_REQUEST', (error) => assert.match(error.message, /Önce bölümü kısaltın/u));
    assert.equal(gateway.calls.length, 1);
    assert.equal((await svc.readStudioDraft({ draftId: view.kimlik, deps })).model.duzeltmeCagrisi, 0);
  });
});

test('biçimi korunamayan numaralı veya uzun seçimde detaylandırma reddedilir, düzyazı kısalabilir', async () => {
  const response = JSON.stringify({ sozlesme: '4i-duzeltme-1', bloklar: [{ tur: 'paragraf', metin: '* Tutarlar bin TL olarak gösterildi.' }] });
  for (const blocks of [[block('numara', 'İlk adım')], Array.from({ length: 25 }, () => block('madde', 'Bir görev.'))]) {
    const gateway = transformGateway([response]);
    await withStudioStack({ gateway }, async ({ deps }) => {
      const { view, sectionId } = await draftWithBlocks(deps, blocks);
      const ask = (eylem) => svc.refineStudioDraft({ draftId: view.kimlik, deps, body: { surum: view.surum, bolum: sectionId, kapsam: 'bolum', eylem } });
      await rejects(ask('ayrintilandir'), 'STUDIO_INVALID_REQUEST');
      assert.equal(gateway.calls.length, 1);
      const proposal = await ask('duzyaziya');
      assert.equal(proposal.oneri.bloklar[0].metin, '* Tutarlar bin TL olarak gösterildi.');
      assert.equal(gateway.calls.at(-1).messages.at(-1).content, reportTransformTarget(blocks).textMessage);
    });
  }
});

test('başlıklar ayrı kalır ve liste birleşiminde bileşen sırası sunucu ile düzenleyicide korunur', () => {
  const headings = [1, 2].map((konum) => ({ kimlik: 'riskler:alt_baslik.' + konum, konum }));
  assert.deepEqual(layoutAfterBlockRangeReplace(headings, { ilk: 0, son: 2 }, 3, THREE_PARAGRAPHS), headings);
  const list = [block('madde', 'Bir'), block('madde', 'İki')];
  assert.deepEqual(layoutAfterNarrativeReplace([headings[0]], list), [{ ...headings[0], konum: 0 }]);
  const entries = [{ kimlik: 'riskler:tablo.1', konum: 2 }, headings[1]];
  const merged = layoutAfterBlockRangeReplace(entries, { ilk: 1, son: 1 }, 2, [THREE_PARAGRAPHS[0], ...list, block('madde', 'Üç')]);
  assert.equal(merged, null, 'dışarıdaki başlık önceki listenin önüne taşınmaz');
  const three = [{ kimlik: 'riskler:alt_baslik.3', konum: 0 }, ...headings];
  assert.ok(reportTransformTarget(THREE_PARAGRAPHS, null, three).problem('maddele'));
});

test('boş numaralandırma ayırıcısı korunur fakat model çağrısı ve düzeltme hakkı tüketmez', async () => {
  const gateway = transformGateway([]);
  await withStudioStack({ gateway }, async ({ deps }) => {
    const { view, sectionId } = await draftWithBlocks(deps, [block('numara', 'Bir'), block('paragraf', ''), block('numara', 'İki')]);
    const before = gateway.calls.length;
    await rejects(svc.refineStudioDraft({ draftId: view.kimlik, deps, body: { surum: view.surum, bolum: sectionId,
      kapsam: 'blok', bloklar: { ilk: 1, son: 1 }, eylem: 'duzyaziya' } }), 'STUDIO_INVALID_REQUEST');
    const after = await svc.readStudioDraft({ draftId: view.kimlik, deps });
    assert.equal(gateway.calls.length, before);
    assert.equal(after.model.kalanDuzeltme, view.model.kalanDuzeltme);
    assert.deepEqual(after.belge, view.belge);
  });
});

test('detaylandırma tek biçimli girdinin türünü korur, düzyazı açık madde imini reddeder ve dipnotu korur', async () => {
  const response = (tur, metin) => JSON.stringify({ sozlesme: '4i-duzeltme-1', bloklar: [{ tur, metin }] });
  const gateway = transformGateway([response('paragraf', 'Düz metin'), response('paragraf', 'Düz metin'), response('madde', 'Tek madde')]);
  await withStudioStack({ gateway }, async ({ deps }) => {
    const { view, sectionId } = await draftWithBlocks(deps, [block('madde', 'Bir'), block('madde', 'İki')]);
    const ask = (target) => svc.refineStudioDraft({ draftId: view.kimlik, deps, body: { surum: view.surum, bolum: sectionId, eylem: 'ayrintilandir', ...target } });
    await rejects(ask({ kapsam: 'bolum' }), 'AI_PROVIDER_RESPONSE_INVALID');
    await rejects(ask({ kapsam: 'blok', bloklar: { ilk: 0, son: 1 } }), 'AI_PROVIDER_RESPONSE_INVALID');
    assert.equal((await ask({ kapsam: 'bolum' })).oneri.bloklar.length, 1);
    assert.deepEqual((await svc.readStudioDraft({ draftId: view.kimlik, deps })).belge, view.belge);
  });
  const parse = (text) => refinement.parseRefinementResponse(response('paragraf', text), { actionId: 'duzyaziya', scope: 'bolum' });
  assert.throws(() => parse('• Birinci iş.'), refinement.ReportRefinementError);
  for (const text of ['* Dipnot.', '— Açıklama.']) assert.equal(parse(text).bloklar[0].metin, text);
});

test('aralıkta birleşen başlıklar ilk ayrı sınıra açılır, dış başlığın sınırı korunur', () => {
  const headings = (...positions) => positions.map((konum, i) => ({ kimlik: 'riskler:alt_baslik.' + (i + 1), konum }));
  const items = [block('madde', 'Bir'), block('madde', 'İki')];
  assert.deepEqual(layoutAfterBlockRangeReplace(headings(1, 3), { ilk: 1, son: 3 }, 1, THREE_PARAGRAPHS), headings(1, 2));
  assert.deepEqual(layoutAfterBlockRangeReplace(headings(0, 1), { ilk: 0, son: 1 }, 3, [...items, ...THREE_PARAGRAPHS]), headings(0, 2));
  const four = [...THREE_PARAGRAPHS, block('paragraf', 'Son')];
  const layout = headings(0, 1, 2, 3);
  const table = { kimlik: 'riskler:tablo.1', konum: 4 };
  assert.ok(reportTransformTarget(four, null, [...layout, table]).problem('maddele'));
  assert.ok(reportTransformTarget(four, { ilk: 0, son: 3 }, [...layout.slice(0, 2), { ...table, konum: 1 }, ...layout.slice(2)]).problem('maddele'));
  assert.ok(reportTransformTarget([...four, ...items], { ilk: 3, son: 3 }, headings(4)).problem('maddele'));
  const two = reportTransformTarget(four, null, headings(0, 1));
  assert.equal(two.plainList, false);
  assert.equal(two.introList, true);
  assert.equal(two.problem('maddele'), null);
});

test('dönüşüm bağlamı işareti veya basamakları kesmez ve listeye en az iki karakter ayırır', () => {
  const one = [block('paragraf', 'A')];
  for (const range of [null, { ilk: 0, son: 0 }]) {
    assert.match(reportTransformTarget(one, range, [], 0).problem('maddele'), /karakter/u);
    assert.equal(reportTransformTarget(one, range, [], 1).problem('maddele'), null);
  }
  for (const sign of ['-', '−']) {
    const section = [block('paragraf', 'Fark ' + sign + '125 TL ' + 'x'.repeat(1993)), ...one,
      block('paragraf', 'x'.repeat(1997) + ' 12345 TL')];
    const text = reportTransformTarget(section, { ilk: 1, son: 1 }).textMessage.split('BAĞLAM')[1];
    assert.doesNotMatch(text, /125|12/u);
    assert.doesNotMatch(text, /TL/u, 'sığmayan tutarın birimi de kesilir');
  }
  for (const space of [' ', '\u00a0', '\u202f']) {
    const amount = '-1' + space + '250 TL';
    const section = [block('paragraf', 'Fark ' + amount + ' ' + 'x'.repeat(1993)), ...one,
      block('paragraf', 'x'.repeat(1997) + ' ' + amount)];
    const text = reportTransformTarget(section, { ilk: 1, son: 1 }).textMessage.split('Seçimden önce:\n')[1];
    const sides = text.split('\n\nSeçimden sonra:\n');
    assert.equal(sides.length, 2);
    for (const side of sides) {
      assert.ok(Array.from(side).length <= 2000);
      assert.doesNotMatch(side, /[0-9]|TL/u);
    }
    const full = reportTransformTarget([block('paragraf', amount), ...one], { ilk: 1, son: 1 }).textMessage;
    assert.ok(full.includes(amount));
  }
});

test('detaylandırma karma girdinin iki türünü korur, açık madde imi bitişik de olsa reddedilir', () => {
  const p = { tur: 'paragraf', metin: 'Özet' };
  const m = { tur: 'madde', metin: 'İlk iş' };
  const parse = (bloklar, actionId, scope = 'bolum') => refinement.parseRefinementResponse(
    JSON.stringify({ sozlesme: '4i-duzeltme-1', bloklar }), { actionId, scope, targetBlocks: [p, m, m] });
  for (const scope of ['blok', 'bolum']) {
    for (const only of [p, m]) assert.throws(() => parse([only], 'ayrintilandir', scope), refinement.ReportRefinementError);
    assert.deepEqual(parse([p, m], 'ayrintilandir', scope).bloklar, [p, m]);
  }
  for (const mark of ['•', '▪', '◦', '‣']) for (const space of ['', ' ']) {
    const metin = mark + space + 'İş';
    assert.throws(() => parse([{ ...m, metin }, m], 'maddele'), refinement.ReportRefinementError);
    assert.throws(() => parse([{ ...p, metin }], 'duzyaziya'), refinement.ReportRefinementError);
  }
});

test('dönüşüm istemi not ve görev bağını, açıklama çiftlerini, rapor dönemlerini ve kapanış atamasını taşır', async () => {
  const { style } = await loadStudioAssets();
  await withStudioStack({}, async ({ deps }) => {
    const view = await svc.generateStudioDraft({ deps, body: { yapilandirma: CONFIG } });
    const entry = findStudioDraft(view.kimlik, REPORT_BENCH_USERS.YONETICI, deps.now().getTime()).entry;
    const tasks = Array.from({ length: 60 }, (_, i) => ({ id: 'E' + (i + 1), tur: 'gorev', gorev: 'g' + i, baslik: 'Görev ' + i }));
    const notes = tasks.slice(20).map(({ gorev }, i) => ({ id: 'E' + (61 + i), tur: 'not', gorev, metin: 'Denetim tamamlandı.' }));
    const istek = { ...entry.evidencePackage.istek, notlar: 'dahil', kapsam: { tur: 'projeler', kimlikler: ['Kuzey'] },
      donem: { baslangic: '2026-11-01', bitis: '2026-11-30' }, karsilastirma: 'onceki_donem',
      karsilastirma_donemi: { baslangic: '2026-10-01', bitis: '2026-10-31' } };
    const pdf = (count) => ({ dosya_turu: 'pdf', bolumler: Array.from({ length: count }, (_, i) =>
      ({ icerik: 'metin', konum: { tur: 'sayfa', sayfa: [i + 1, i + 1] }, metin: 'Sayfa ' + (i + 1) + ' ' + 'a'.repeat(3980) })),
      ozet: { sayfa: count, okunan_sayfa: count }, uyarilar: [] });
    const sourcePackage = buildReportSourcePackage({ documents: [
      { kimlik: 'Y1', ad: 'özet.pdf', extraction: pdf(1) }, { kimlik: 'Y2', ad: 'çizelge.pdf', extraction: pdf(17) }
    ] });
    const build = (kaynak, pairs, actionId = 'yeniden_sentezle', citations = ['E100', 'B1'], focus = [...tasks, ...notes]) => refinement.buildRefinementMessages({
      style, plan: { ...entry.plan, yapi: { tanim: { kaynak_esleme: [{ kaynak, karar: 'ata', bolumler: ['genel_sonuc'] }] } } },
      planSection: { ...entry.plan.bolumler[0], kimlik: 'genel_sonuc', odak_kanitlar: focus.map(({ id }) => id),
        zorunlu_aciklamalar: pairs.map((kanitlar, i) => ({ kimlik: 'kural' + i, kanitlar, yonerge: 'Bu çifti birlikte aktar.' })) },
      originalSection: { paragraflar: [{ kanitlar: citations }], one_cikan_tespit: { kanitlar: ['B18'] } },
      evidencePackage: { ...entry.evidencePackage, istek, kanitlar: [...tasks, ...notes], turetilmis: [] },
      scope: 'bolum', actionId, transform: { sectionBlocks: [{ tur: 'paragraf', metin: 'Özet' }, { tur: 'paragraf', metin: 'Beklenti' }],
        layout: [0, 1].map((konum) => ({ kimlik: 'genel_sonuc:alt_baslik.' + (konum + 1), konum })), sourcePackage, sourceIds: ['Y1', 'Y2'] }
    });
    const parse = ({ content }) => JSON.parse(content.slice(content.indexOf('\n{') + 1));
    const messages = build('Y1', [['E1', 'E2'], ['E3', 'E4']]);
    const task = parse(messages[1]);
    assert.deepEqual(task.rapor.kapsam, ['Kuzey']);
    assert.equal(task.cikti.blok_basina_en_cok_karakter, RICH_TEXT_LIMITS.maxBlockChars);
    assert.equal(task.kanit.bu_donusume_gorev_notu_gonderildi, true);
    const without = parse(build('Y1', [], 'yeniden_sentezle', ['E1'], [tasks[0]])[1]);
    assert.equal(without.kanit.bu_donusume_gorev_notu_gonderildi, false);
    assert.doesNotMatch(without.rapor.notlar, /notları kanıttadır/u);
    const crowded = build('Y1', [['E99', 'E100']], 'yeniden_sentezle', Array.from({ length: 80 }, (_, i) => 'E' + (i + 1)));
    const ids = crowded.slice(2, -1).flatMap((message) => (parse(message).kanitlar ?? []).map(({ id }) => id));
    assert.equal(ids.length, 80);
    for (const id of ['E59', 'E60', 'E99', 'E100']) assert.ok(ids.includes(id));
    assert.equal(parse(crowded[1]).bolum.zorunlu_aciklamalar[0].eksik, false);
    assert.match(task.rapor.donem, /Kasım/u);
    assert.match(task.rapor.karsilastirma_donemi, /Ekim/u);
    assert.deepEqual(task.ek_kaynak.yalniz_bu_bolume_atanan, ['Y1']);
    const other = parse(build('Y2', [['E1', 'E3'], ['E2', 'E4']])[1]);
    assert.deepEqual(other.ek_kaynak.yalniz_bu_bolume_atanan, ['Y2']);
    assert.notDeepEqual(task.bolum.zorunlu_aciklamalar, other.bolum.zorunlu_aciklamalar);
    assert.equal(task.kanit.sigmayan_kanit, 20);
    const evidence = messages.slice(2, -1).map(parse);
    const records = evidence.flatMap((item) => item.kanitlar ?? []);
    assert.equal(records.find((item) => item.id === 'E100').gorev_kaniti, 'E60');
    assert.ok(records.some((item) => item.id === 'E60'));
    assert.ok(evidence.flatMap((item) => item.parcalar ?? []).some((item) => item.kimlik === 'B18'));
    assert.ok(task.ek_kaynak.sigmayan_parca > 0);
    assert.match(parse(build('Y1', [], 'maddele')[1]).cikti.bicim, /zorunlu/u);
  });
});

test('belge doluyken tek harften liste için hak harcanmaz, bir harflik yer açılınca öneri alınabilir', async () => {
  const response = JSON.stringify({ sozlesme: '4i-duzeltme-1', bloklar: ['A', 'B'].map((metin) => ({ tur: 'madde', metin })) });
  const gateway = transformGateway([response]);
  await withStudioStack({ gateway }, async ({ deps }) => {
    const { view, sectionId } = await draftWithBlocks(deps, [block('paragraf', 'A')]);
    const belge = structuredClone(view.belge);
    const other = belge.bolumler[1].bloklar;
    let room = RICH_TEXT_LIMITS.maxDocumentChars - richTextDocumentChars(belge.bolumler);
    while (room > 0) {
      const count = Math.min(room, RICH_TEXT_LIMITS.maxBlockChars);
      other.push(block('paragraf', 'İ'.repeat(count)));
      room -= count;
    }
    const save = async (surum) => (await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum, belge } })).surum;
    const ask = (surum, target) => svc.refineStudioDraft({ draftId: view.kimlik, deps, body: { surum, bolum: sectionId, eylem: 'maddele', ...target } });
    const full = await save(view.surum);
    await rejects(ask(full, { kapsam: 'bolum' }), 'STUDIO_INVALID_REQUEST');
    await rejects(ask(full, { kapsam: 'blok', bloklar: { ilk: 0, son: 0 } }), 'STUDIO_INVALID_REQUEST');
    assert.equal(gateway.calls.length, 1);
    other.at(-1).parcalar[0].metin = other.at(-1).parcalar[0].metin.slice(1);
    const result = await ask(await save(full), { kapsam: 'bolum' });
    assert.equal(result.oneri.bloklar.length, 2);
    assert.equal(gateway.calls.length, 2);
  });
});

test('birleşen liste sonu tabloya açıktır, iç başlık seçilmemiş listeyi üstlenmez', () => {
  const heading = (konum, n = 1) => ({ kimlik: 'riskler:alt_baslik.' + n, konum });
  const table = { kimlik: 'riskler:tablo.1', konum: 1 };
  const list = ['A', 'B', 'C'].map((text) => block('madde', text));
  const range = { ilk: 0, son: 1 };
  const layout = [heading(1), table];
  assert.deepEqual(layoutAfterBlockRangeReplace(layout, range, 2, list), [heading(0), { ...table, konum: 3 }]);
  const full = [...THREE_PARAGRAPHS.slice(0, 2), list[2], ...Array(37).fill(THREE_PARAGRAPHS[2])];
  assert.equal(reportTransformTarget(full, range, layout).problem('maddele'), null);
  const middle = { ilk: 1, son: 2 };
  const original = [list[0], ...THREE_PARAGRAPHS.slice(0, 2)];
  const target = reportTransformTarget(original, middle, [heading(2)]);
  assert.equal(target.plainList, false);
  assert.equal(target.introList, true);
  assert.equal(layoutAfterBlockRangeReplace([heading(2)], middle, 2, list), null);
  assert.deepEqual(layoutAfterBlockRangeReplace([{ ...table, konum: 2 }], middle, 2, [...list, list[0]]), [{ ...table, konum: 4 }]);
  const mixed = [...list, THREE_PARAGRAPHS[0]];
  assert.deepEqual(layoutAfterBlockRangeReplace([heading(0), heading(2, 2)], middle, 3, mixed), [heading(0), heading(3, 2)]);
  for (const tur of ['alt_baslik', 'paragraf']) {
    assert.deepEqual(layoutAfterBlockRangeReplace([heading(2)], middle, 3, [block(tur, 'Önce'), ...mixed.slice(1)]), [heading(tur === 'alt_baslik' ? 3 : 1)]);
  }
});
