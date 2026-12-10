/**
 * Bilgin Aşama 4I-E2 — iddia ekindeki hatalı kayıtların işaretlenmesi (taslağın kurtarılması).
 *
 * Katman A: `parseReportDraft` işaretleme kipi ve yazar seçeneği. Katman B: Stüdyo bütünleşmesi (gerçek hizmet, kanıt
 * kurucu, yazar, kompozisyon ve Word üreticisi bellek içi SQL ikiziyle; yalnızca model yanıtı belirlenimcidir).
 *
 * Sınanan güvenceler: varsayılan (katı) kipin ve 4I-B nitelendirme yolunun değişmemesi; yalnızca iddia ekindeki tek tek
 * kayıt hatalarının taslağı düşürmemesi; yapı, paragraf kanıtı ve bölüm izni hatalarının iki kipte de reddedilmesi;
 * işaretli her kayıt için yöneticinin açık inceleme kararının (“İnceledim, kararımı verdim”) onaydan önce zorunlu
 * olması; metin düzenlemesinin işareti kendiliğinden kapatmaması; kararın incelenen belge sürümüne bağlanması;
 * işaretlerin Word belgesine ve günlüğe ulaşmaması. Bütün veriler sentetiktir.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { inspect } from 'node:util';
import { registerServerOnlyShim } from './helpers/serverOnlyShim.mjs';
import { readZipEntries } from './helpers/docxPackage.mjs';
import { REPORT_BENCH_USERS } from './helpers/executiveReportBenchmarkSeed.mjs';
import { studioGateway, withStudioStack, writerResponseFor } from './helpers/executiveStudioHarness.mjs';

registerServerOnlyShim();
const bench = await import('./helpers/executiveReportWriterBenchmark.mjs');
const planModule = await import('../src/domain/ai/report/reportSectionPlan.js');
const draftModule = await import('../src/domain/ai/report/reportDraft.js');
const sourcesContract = await import('../src/domain/ai/report/reportSources.js');
const writer = await import('../src/server/ai/report/reportWriter.js');
const svc = await import('../src/server/ai/report/reportStudioService.js');
const { findStudioDraft, removeStudioDraft } = await import('../src/server/ai/report/reportStudioStore.js');

const { parseReportDraft, reportClaimIssueText, ReportDraftError, REPORT_DRAFT_ERROR_CODES: CODES } = draftModule;
const style = bench.loadReportStyle();
const packageSet = bench.loadWriterPackageSet();
const pkgOf = (id) => structuredClone(packageSet.paketler.find((item) => item.senaryo === id).paket);

// ================================================================ Katman A: taslak ayrıştırıcısı

const UNIQUE = 'tedarik planının ikinci gözden geçirmesi';

/** S01 planı için geçerli taslak: ilk bölümde iki paragraf (ikincisi tekil bir ifade taşır), diğerlerinde bir paragraf. */
function draftObject(writerPlan) {
  return {
    sozlesme: '4i-yazim-1',
    bolumler: writerPlan.bolumler.map((section, index) => ({
      kimlik: section.kimlik,
      paragraflar: [
        { metin: `${section.baslik} için dönemin değerlendirmesi yapıldı.`, kanitlar: ['E1'] },
        ...(index === 0 ? [{ metin: `Ayrıca ${UNIQUE} tamamlandı.`, kanitlar: ['E2'] }] : [])
      ],
      ...(section.one_cikan_tespit ? { one_cikan_tespit: { metin: 'Öne çıkan tespit ilerlemedir.', kanitlar: ['E1'] } } : {})
    })),
    iddialar: [{ bolum: writerPlan.bolumler[0].kimlik, paragraf: 1, alinti: 'dönemin değerlendirmesi', sinif: 'nesnel_olgu', kanitlar: ['E1'] }]
  };
}

function setup() {
  const pkg = pkgOf('S01');
  const writerPlan = planModule.buildReportSectionPlan(pkg, style);
  return { pkg, writerPlan, first: writerPlan.bolumler[0].kimlik, third: writerPlan.bolumler[2].kimlik };
}

/** Her biri farklı bir kayıt hatası taşıyan iddialar; ilk ve son kayıt geçerlidir. */
function flawedClaims({ first, third }) {
  return [
    { bolum: first, paragraf: 1, alinti: 'dönemin değerlendirmesi', sinif: 'nesnel_olgu', kanitlar: ['E1'] },
    { bolum: first, paragraf: 2, alinti: UNIQUE, sinif: 'nesnel_olgu', kanitlar: ['E1'] }, // paragrafta olmayan gönderge
    { bolum: 'olmayan_bolum', paragraf: 1, alinti: UNIQUE, sinif: 'nesnel_olgu', kanitlar: ['E2'] }, // alıntıyla bulunur
    { bolum: first, paragraf: 'one_cikan_tespit', alinti: 'Öne çıkan tespit', sinif: 'uydurma_sinif', kanitlar: ['E1'] },
    { bolum: 'olmayan_bolum', paragraf: 1, alinti: 'raporda hiç geçmeyen ifade', sinif: 'nesnel_olgu', kanitlar: [] },
    { bolum: third, paragraf: 1, alinti: 'dönemin değerlendirmesi', sinif: 'nesnel_olgu', kanitlar: ['E9999'] }, // bilinmeyen kanıt
    { bolum: third, paragraf: 7, alinti: 'dönemin değerlendirmesi', sinif: 'nesnel_olgu', kanitlar: ['E1'] }, // olmayan paragraf
    { bolum: third, paragraf: 1, alinti: 'paragrafta bulunmayan alıntı', sinif: 'desteklenen_yorum', kanitlar: ['E1'] }
  ];
}

const parseFlagged = (text, context) => {
  const flagged = [];
  const draft = parseReportDraft(text, { ...context, flaggedClaims: flagged });
  return { draft, flagged };
};

test('işaret-A1 katı kip değişmez: işaretleme dizisi verilmeyince her kayıt hatası taslağı reddeder', () => {
  const ctx = setup();
  const claims = flawedClaims(ctx);
  for (const [index, reason] of [[1, 'claim_ref_not_in_paragraph'], [2, null], [3, null], [4, null], [5, null], [6, null]]) {
    const draft = draftObject(ctx.writerPlan);
    draft.iddialar = [claims[0], claims[index]];
    assert.throws(() => parseReportDraft(JSON.stringify(draft), { plan: ctx.writerPlan, evidencePackage: ctx.pkg }), (error) => {
      assert.ok(error instanceof ReportDraftError);
      assert.ok([CODES.CLAIM, CODES.REFERENCE].includes(error.code), error.code);
      if (reason) assert.equal(error.reason, reason);
      return true;
    }, `iddia ${index}`);
    // `null` işaretleme dizisi de katı kiptir.
    assert.throws(() => parseReportDraft(JSON.stringify(draft), { plan: ctx.writerPlan, evidencePackage: ctx.pkg, flaggedClaims: null }));
  }
});

test('işaret-A2 işaretleme kipi: hatalı kayıtlar taslağı düşürmez; konum, kod, neden ve alan kayda geçer', () => {
  const ctx = setup();
  const draft = draftObject(ctx.writerPlan);
  draft.iddialar = flawedClaims(ctx);
  const { draft: parsed, flagged } = parseFlagged(JSON.stringify(draft), { plan: ctx.writerPlan, evidencePackage: ctx.pkg });
  assert.equal(parsed.iddialar.length, 2, 'yalnızca geçerli kayıtlar doğrulanmış listeye girer');
  assert.deepEqual(parsed.iddialar.map((claim) => [claim.bolum, claim.paragraf]), [[ctx.first, 1], [ctx.third, 1]]);
  assert.deepEqual(parsed.bolumler.map((section) => section.kimlik), ctx.writerPlan.bolumler.map((section) => section.kimlik));
  assert.deepEqual(flagged, [
    { sira: 2, kod: CODES.CLAIM, neden: 'claim_ref_not_in_paragraph', alan: 'kanitlar', bolum: ctx.first, paragraf: 2, alinti: UNIQUE, kanitAdaylari: ['E1'] },
    { sira: 3, kod: CODES.CLAIM, neden: null, alan: 'bolum', bolum: ctx.first, paragraf: 2, alinti: UNIQUE },
    { sira: 4, kod: CODES.CLAIM, neden: null, alan: 'sinif', bolum: ctx.first, paragraf: 'one_cikan_tespit', alinti: 'Öne çıkan tespit' },
    { sira: 5, kod: CODES.CLAIM, neden: null, alan: 'bolum', bolum: null, paragraf: null, alinti: 'raporda hiç geçmeyen ifade' },
    { sira: 6, kod: CODES.REFERENCE, neden: null, alan: 'kanitlar', bolum: ctx.third, paragraf: 1, alinti: 'dönemin değerlendirmesi' },
    { sira: 7, kod: CODES.CLAIM, neden: null, alan: 'paragraf', bolum: ctx.third, paragraf: null, alinti: 'dönemin değerlendirmesi', kanitAdaylari: ['E1'] }
  ]);
  assert.ok(flagged.every(Object.isFrozen));
  // Geçerli son kaydın uyarısı, doğrulanmış listedeki sırasını gösterir (düşen kayıtlar atlanır).
  assert.deepEqual(parsed.uyarilar.filter((warning) => warning.yol.startsWith('$.iddialar')), [{ kod: 'iddia_alintisi_paragrafta_yok', yol: '$.iddialar[1]' }]);
});

test('işaret-A3 hatasız taslak: işaretleme kipi katı kiple aynı taslağı üretir ve dizi boş kalır', () => {
  const ctx = setup();
  const draft = draftObject(ctx.writerPlan);
  draft.iddialar.push({ bolum: ctx.third, paragraf: 1, alinti: 'paragrafta bulunmayan alıntı', sinif: 'desteklenen_yorum', kanitlar: ['E1'] });
  const text = JSON.stringify(draft);
  const strict = parseReportDraft(text, { plan: ctx.writerPlan, evidencePackage: ctx.pkg });
  const { draft: flaggedDraft, flagged } = parseFlagged(text, { plan: ctx.writerPlan, evidencePackage: ctx.pkg });
  assert.deepEqual(flagged, []);
  assert.equal(JSON.stringify(flaggedDraft), JSON.stringify(strict));
  assert.deepEqual(strict.uyarilar.filter((warning) => warning.yol.startsWith('$.iddialar')), [{ kod: 'iddia_alintisi_paragrafta_yok', yol: '$.iddialar[1]' }],
    'katı kipte uyarı yolu model sırasıyla aynıdır');
});

test('işaret-A4 yapı hataları iki kipte de reddedilir; işaretleme dizisi doldurulmaz', () => {
  const ctx = setup();
  const variants = {
    gecersiz_json: () => '{"sozlesme": "4i-yazim-1", "bolumler": [',
    eksik_bolum: (draft) => { draft.bolumler.pop(); },
    bilinmeyen_bolum: (draft) => { draft.bolumler[1].kimlik = 'uydurma_bolum'; },
    paragraf_bilinmeyen_kanit: (draft) => { draft.bolumler[1].paragraflar[0].kanitlar = ['E9999']; },
    paragraf_metni_bos: (draft) => { draft.bolumler[0].paragraflar[0].metin = '⠀'; },
    bos_iddia_eki: (draft) => { draft.iddialar = []; },
    iddia_eki_dizi_degil: (draft) => { draft.iddialar = { bolum: ctx.first }; },
    fazla_kok_alani: (draft) => { draft.ek = true; }
  };
  for (const [name, mutate] of Object.entries(variants)) {
    const draft = draftObject(ctx.writerPlan);
    draft.iddialar = flawedClaims(ctx);
    const text = mutate(draft) ?? JSON.stringify(draft);
    const flagged = [];
    assert.throws(() => parseReportDraft(text, { plan: ctx.writerPlan, evidencePackage: ctx.pkg }), ReportDraftError, name);
    assert.throws(() => parseReportDraft(text, { plan: ctx.writerPlan, evidencePackage: ctx.pkg, flaggedClaims: flagged }), ReportDraftError, name);
    assert.deepEqual(flagged, [], `${name}: reddedilen taslakta işaret kaydı oluşmaz`);
  }
});

test('işaret-A5 ek kaynak kuralları: yalnızca ek kaynağa dayanan nesnel olgu ve kanıtsız iddia işaretlenir', () => {
  const ctx = setup();
  const sourcePackage = sourcesContract.buildReportSourcePackage({
    note: 'Yöneticinin ek bilgisi: tedarik takvimi iki hafta kaydı.',
    documents: [{ kimlik: 'Y1', ad: 'sentetik-durum.docx', extraction: {
      dosya_turu: 'docx', ozet: { paragraf: 1, baslik: 0, tablo: 0 }, uyarilar: [],
      bolumler: [{ icerik: 'metin', konum: { tur: 'bolum', baslik: null, paragraf: [1, 1] }, metin: 'İlerleme yüzde 82.' }]
    } }]
  });
  const draft = draftObject(ctx.writerPlan);
  draft.bolumler[0].paragraflar[0].kanitlar = ['E1', 'B2'];
  draft.iddialar = [
    { bolum: ctx.first, paragraf: 1, alinti: 'dönemin değerlendirmesi', sinif: 'desteklenen_yorum', kanitlar: ['B2'] },
    { bolum: ctx.first, paragraf: 1, alinti: 'dönemin değerlendirmesi', sinif: 'nesnel_olgu', kanitlar: ['B2'] },
    { bolum: ctx.first, paragraf: 1, alinti: 'dönemin değerlendirmesi', sinif: 'nesnel_olgu', kanitlar: [] }
  ];
  const context = { plan: ctx.writerPlan, evidencePackage: ctx.pkg, sourcePackage };
  assert.throws(() => parseReportDraft(JSON.stringify(draft), context), { reason: 'objective_claim_only_supplementary_sources' });
  const { draft: parsed, flagged } = parseFlagged(JSON.stringify(draft), context);
  assert.equal(parsed.iddialar.length, 1);
  assert.deepEqual(flagged.map((issue) => [issue.sira, issue.neden, issue.alan, issue.paragraf]), [
    [2, 'objective_claim_only_supplementary_sources', 'sinif', 1],
    [3, 'claim_ref_required_for_supplementary_sources', 'kanitlar', 1]
  ]);
  assert.deepEqual(parsed.bolumler[0].paragraflar[0].kanitlar, ['E1', 'B2'], 'paragraf kanıtları değişmez');
});

test('işaret-A6 alıntı ve konum: gösterilemeyen alıntı saklanmaz; birden çok blokta geçen alıntı rapor düzeyine düşer', () => {
  const ctx = setup();
  const base = { bolum: 'olmayan_bolum', paragraf: 1, sinif: 'nesnel_olgu', kanitlar: [] };
  const draft = draftObject(ctx.writerPlan);
  draft.iddialar = [
    draft.iddialar[0],
    { ...base, alinti: 'dönemin değerlendirmesi' }, // her bölümde geçer: belirsiz
    { ...base, alinti: `${UNIQUE}\u202e` }, // yön denetim karakteri
    { ...base, alinti: 'ğ'.repeat(5000) }, // sınır dışı
    { ...base, alinti: 42 },
    'kayıt nesne değil',
    { ...base, alinti: UNIQUE, fazla: true } // kapalı kayıt ihlali
  ];
  const { flagged } = parseFlagged(JSON.stringify(draft), { plan: ctx.writerPlan, evidencePackage: ctx.pkg });
  assert.deepEqual(flagged.map((issue) => [issue.sira, issue.bolum, issue.paragraf, issue.alinti]), [
    [2, null, null, 'dönemin değerlendirmesi'],
    [3, null, null, null],
    [4, null, null, null],
    [5, null, null, null],
    [6, null, null, null],
    [7, ctx.first, 2, UNIQUE]
  ]);
  assert.equal(flagged[4].alan, null);
  assert.equal(flagged[5].kod, CODES.SCHEMA);
});

test('Çelişkili paragraf numarası ve alıntı bölüm düzeyinde kalır', () => {
  const ctx = setup();
  const draft = draftObject(ctx.writerPlan);
  draft.iddialar.push({ ...draft.iddialar[0], alinti: UNIQUE, kanitlar: ['E2'] });
  const { flagged } = parseFlagged(JSON.stringify(draft), { plan: ctx.writerPlan, evidencePackage: ctx.pkg });
  assert.equal(flagged[0].bolum, ctx.first);
  assert.equal(flagged[0].paragraf, null);
});

test('Ondalık sayının iki ucu korunur ve cümle sonundaki nokta alıntıyı engellemez', () => {
  const ctx = setup();
  for (const separator of [',', '.']) {
    const draft = draftObject(ctx.writerPlan);
    draft.bolumler[0].paragraflar[1].metin = `1${separator}5 iş tamamlandı. Sıradaki sayı 7. Sonra değerlendirme yapıldı.`;
    const claim = { ...draft.iddialar[0], bolum: 'olmayan_bolum' };
    draft.iddialar = [draft.iddialar[0], ...['1', '5 iş', `1${separator}5 iş`, 'sayı 7'].map((alinti) => ({ ...claim, alinti }))];
    const { flagged } = parseFlagged(JSON.stringify(draft), { plan: ctx.writerPlan, evidencePackage: ctx.pkg });
    assert.deepEqual(flagged.map(({ bolum, paragraf }) => [bolum, paragraf]), [
      [null, null], [null, null], [ctx.first, 2], [ctx.first, 2]
    ]);
  }
});

test('Geçersiz kanıt listesi ile pakette bulunmayan kanıt farklı açıklanır', () => {
  const ctx = setup();
  const draft = draftObject(ctx.writerPlan);
  draft.iddialar.push(
    { ...draft.iddialar[0], kanitlar: 'E1' },
    { ...draft.iddialar[0], kanitlar: Array(draftModule.REPORT_DRAFT_LIMITS.maxRefsPerParagraph + 1).fill('E1') },
    { ...draft.iddialar[0], kanitlar: ['E9999'] }
  );
  const { flagged } = parseFlagged(JSON.stringify(draft), { plan: ctx.writerPlan, evidencePackage: ctx.pkg });
  assert.deepEqual(flagged.map(({ neden }) => neden), ['claim_refs_invalid', 'claim_refs_invalid', null]);
  assert.match(reportClaimIssueText(flagged[0]), /kanıt listesini/u);
  assert.match(reportClaimIssueText(flagged[2]), /kanıt paketinde olmayan/u);
});

test('Tek blokta tekrarlanan alıntıda bölüm izni uygulanır ve geç ret işaret dizisini boş bırakır', async () => {
  const { validateReportStructure } = await import('../src/domain/ai/report/reportStructure.js');
  const { pkg } = setup();
  const yapi = validateReportStructure({ kip: 'ozel', kaynak_esleme: [{ kaynak: 'Y0', karar: 'ata', bolumler: ['faaliyetler'] }] });
  const writerPlan = planModule.buildReportSectionPlan(pkg, style, { yapi, kaynakKimlikleri: ['Y0'] });
  const sourcePackage = sourcesContract.buildReportSourcePackage({ note: 'Saha izni henüz verilmedi.' });
  const draft = draftObject(writerPlan);
  const paragraph = draft.bolumler.find(({ kimlik }) => kimlik === 'riskler').paragraflar[0];
  paragraph.metin = 'Saha izni bekleniyor. Saha izni sonraki toplantıda ele alınacak.';
  draft.iddialar.push({ ...draft.iddialar[0], sinif: 'gecersiz' });
  const context = { plan: writerPlan, evidencePackage: pkg, sourcePackage };
  assert.equal(parseFlagged(JSON.stringify(draft), context).flagged.length, 1);
  draft.iddialar.push({ bolum: 'olmayan_bolum', paragraf: 1, alinti: 'Saha izni', sinif: 'desteklenen_yorum', kanitlar: ['B1'] });
  const flaggedClaims = [];
  assert.throws(() => parseReportDraft(JSON.stringify(draft), { ...context, flaggedClaims }), { reason: 'source_not_permitted_in_section' });
  assert.deepEqual(flaggedClaims, []);
});

test('Bölüm kaynak izni kesin uygulanır, izinli gönderge yalnız aday olarak kalabilir', async () => {
  let includeReference = false;
  let recoverSection = false;
  let quote = 'en önemli tespiti';
  let badClass = false;
  let objective = false;
  const gateway = studioGateway(({ messages }) => {
    const draft = JSON.parse(writerResponseFor(messages));
    const lead = draft.bolumler[0];
    if (quote === '10 iş') lead.one_cikan_tespit.metin += ' 110 iş tamamlandı.';
    if (quote === '5 iş') lead.one_cikan_tespit.metin += ' 1,5 iş tamamlandı.';
    if (includeReference) lead.one_cikan_tespit.kanitlar.push('B1');
    draft.iddialar.push({
      bolum: recoverSection ? 'olmayan_bolum' : lead.kimlik,
      paragraf: 'one_cikan_tespit', alinti: quote, sinif: badClass ? 'gecersiz' : objective ? 'nesnel_olgu' : 'desteklenen_yorum', kanitlar: ['B1', ...(badClass ? ['B9999'] : [])]
    });
    return { text: JSON.stringify(draft) };
  });
  await withStudioStack({ gateway }, async ({ deps }) => {
    const generateWithAssignment = (section) => svc.generateStudioDraft({
      deps: { ...deps, sourcesFlag: () => true },
      body: {
        yapilandirma: {
          ...STUDIO_CONFIG,
          yapi: {
            kip: 'ozel', bolumler: ['yonetici_degerlendirmesi', 'one_cikan_gelismeler', 'faaliyetler', 'riskler', 'oncelikler', 'genel_sonuc']
              .map((kimlik) => ({ kimlik })),
            kaynak_esleme: [{ kaynak: 'Y0', karar: 'ata', bolumler: [section] }]
          }
        },
        kaynaklar: { ekBilgi: 'Saha izni yeni dönemin başında yeniden değerlendirilecek.' }
      }
    });
    await rejects(generateWithAssignment('faaliyetler'), 'AI_PROVIDER_RESPONSE_INVALID', (error) => {
      assert.equal(error.details.draftReason, 'source_not_permitted_in_section');
    });
    recoverSection = true;
    await rejects(generateWithAssignment('faaliyetler'), 'AI_PROVIDER_RESPONSE_INVALID', (error) => {
      assert.equal(error.details.draftReason, 'source_not_permitted_in_section');
    });
    for (const partialQuote of ['10 iş', '5 iş']) {
      quote = partialQuote;
      const unlocated = await generateWithAssignment('faaliyetler');
      assert.equal(unlocated.sorunluIddialar[0].bolum, null, partialQuote);
      assert.equal(unlocated.sorunluIddialar[0].kanitAdaylari, undefined, 'bölüm belli değilken ek kaynak görünmez');
    }
    quote = 'en önemli tespiti';
    recoverSection = false;
    badClass = true;
    const recovered = await generateWithAssignment('yonetici_degerlendirmesi');
    assert.deepEqual(recovered.sorunluIddialar[0].kanitAdaylari, ['B1']);
    assert.ok(recovered.kanitlar.some(({ kimlik }) => kimlik === 'B1'));
    assert.equal(recovered.bolumler[0].kanitlar.includes('B1'), false);
    assert.equal(recovered.iddialar.some(({ kanitlar }) => kanitlar.includes('B1')), false);
    const reloaded = await svc.readStudioDraft({ draftId: recovered.kimlik, deps: { ...deps, sourcesFlag: () => true } });
    assert.deepEqual(reloaded.sorunluIddialar[0].kanitAdaylari, ['B1']);
    badClass = false;
    objective = true;
    const compound = await generateWithAssignment('yonetici_degerlendirmesi');
    assert.deepEqual(compound.sorunluIddialar[0].kanitAdaylari, ['B1']);
    assert.equal(compound.iddialar.some(({ kanitlar }) => kanitlar.includes('B1')), false);
    objective = false;
    includeReference = true;
    const valid = await generateWithAssignment('yonetici_degerlendirmesi');
    assert.equal(valid.sorunluIddialar, undefined);
    assert.ok(valid.bolumler[0].kanitlar.includes('B1'));
  });
});

test('işaret-A7 açıklamalar sabit Türkçe metindir; model metnini yansıtmaz', () => {
  const texts = [
    reportClaimIssueText({ neden: 'objective_claim_only_supplementary_sources', alan: 'sinif' }),
    reportClaimIssueText({ neden: 'claim_ref_not_in_paragraph', alan: 'kanitlar' }),
    reportClaimIssueText({ neden: 'claim_ref_required_for_supplementary_sources', alan: 'kanitlar' }),
    ...['bolum', 'paragraf', 'sinif', 'kanitlar', 'alinti'].map((alan) => reportClaimIssueText({ neden: null, alan })),
    reportClaimIssueText({ neden: null, alan: null }),
    reportClaimIssueText(null)
  ];
  assert.equal(new Set(texts.slice(0, -1)).size, texts.length - 1, 'her durumun ayrı açıklaması vardır');
  assert.equal(texts.at(-1), texts.at(-2));
  for (const text of texts) {
    assert.match(text, /\.$/u);
    assert.match(text, /[çğıöşüİ]/u, 'Türkçe metin');
  }
  assert.equal(reportClaimIssueText({ neden: 'toString', alan: '__proto__', alinti: 'Gizli alıntı' }), texts.at(-1));
  assert.equal(texts.some((text) => text.includes('Gizli')), false);
});

// ---------------------------------------------------------------- yazar seçeneği ve nitelendirme yolu

function fakeGateway(text) {
  const calls = [];
  return {
    calls,
    async completeChat(options) {
      calls.push(options);
      return { text, finishReason: 'stop', usage: { promptTokens: 10, completionTokens: 20 }, profile: 'report.writer', model: 'yazar-model', configuredModel: 'yazar-model', reportedModels: [] };
    }
  };
}

test('işaret-A8 yazar: işaretleme yalnızca açıkça istenince açılır; varsayılan yol ve nitelendirme betiği katıdır', async () => {
  const pkg = pkgOf('S01');
  const request = writer.prepareReportWriterRequest({ evidencePackage: pkg, style });
  const ctx = { first: request.plan.bolumler[0].kimlik, third: request.plan.bolumler[2].kimlik };
  const draft = draftObject(request.plan);
  draft.iddialar = flawedClaims(ctx);
  const text = JSON.stringify(draft);

  await assert.rejects(writer.writeExecutiveReportDraft({ evidencePackage: pkg, style, gateway: fakeGateway(text), revalidate: async () => true }),
    (error) => error.details?.reason === 'REPORT_DRAFT_INVALID');
  const flagged = await writer.writeExecutiveReportDraft({ evidencePackage: pkg, style, gateway: fakeGateway(text), revalidate: async () => true, flagClaimIssues: true });
  assert.equal(flagged.sorunluIddialar.length, 6);
  assert.ok(Object.isFrozen(flagged.sorunluIddialar));
  assert.equal(flagged.meta.sorunluIddiaSayisi, 6);
  assert.equal(flagged.meta.cagriSayisi, 1, 'yeniden deneme yapılmaz');
  assert.equal(JSON.stringify(flagged.meta).includes(UNIQUE), false, 'üstveri içerik taşımaz');

  const clean = await writer.writeExecutiveReportDraft({ evidencePackage: pkg, style, gateway: fakeGateway(JSON.stringify(draftObject(request.plan))), revalidate: async () => true });
  assert.equal(Object.hasOwn(clean, 'sorunluIddialar'), false);
  assert.equal(Object.hasOwn(clean.meta, 'sorunluIddiaSayisi'), false);

  assert.throws(() => writer.finalizeReportWriterResponse({ text, finishReason: 'stop', plan: request.plan, evidencePackage: pkg }),
    (error) => error.details?.reason === 'REPORT_DRAFT_INVALID');
  const qualification = fs.readFileSync(new URL('../scripts/report-writer-qualification.mjs', import.meta.url), 'utf8');
  assert.equal(/flaggedClaims|flagClaimIssues/u.test(qualification), false, 'nitelendirme betiği işaretleme kipini kullanmaz');
});

// ================================================================ Katman B: Stüdyo

const STUDIO_CONFIG = Object.freeze({
  sema: '4i-studyo-1',
  istek: { rapor_turu: 'haftalik', kapsam: { tur: 'ekip', kimlikler: ['tum_ekip'] }, ayrinti: 'standart' },
  yazim: { hedef_kitle: 'ust_yonetim', uslup: 'analitik' },
  sunum: { gorseller: 'temel', kapak: 'koyu' }
});
const SECOND = 'Kuzey hattında tedarik takvimi ikinci kez gözden geçirildi.';
const REPORT_LEVEL = 'raporda hiç geçmeyen sentetik ifade';

/**
 * Belirlenimci yazar yanıtı: ilk bölüme ikinci paragraf ekler ve beş hatalı kayıt (gönderge paragrafta değil, alıntıyla
 * bulunan geçersiz bölüm, öne çıkan tespitte geçersiz sınıf, bulunamayan rapor düzeyi kayıt, bilinmeyen kanıt) ile bir
 * geçerli kayıt koyar. `mutate` yapısal hata eklemek için kullanılır.
 */
function flawedResponse(messages, mutate = null) {
  const draft = JSON.parse(writerResponseFor(messages));
  const [lead, second, third] = draft.bolumler;
  const leadRef = lead.paragraflar[0].kanitlar[0];
  lead.paragraflar.push({ metin: SECOND, kanitlar: [leadRef] });
  const foreignRef = lead.paragraflar[0].kanitlar.find((ref) => !second.paragraflar[0].kanitlar.includes(ref));
  assert.ok(foreignRef, 'sınama için bölüm dışı gönderge gerekir');
  draft.iddialar.push(
    { bolum: second.kimlik, paragraf: 1, alinti: 'dönemin çalışmaları', sinif: 'nesnel_olgu', kanitlar: [foreignRef] },
    { bolum: 'olmayan_bolum', paragraf: 1, alinti: 'tedarik takvimi ikinci kez', sinif: 'nesnel_olgu', kanitlar: [leadRef] },
    { bolum: lead.kimlik, paragraf: 'one_cikan_tespit', alinti: 'en önemli tespiti', sinif: 'uydurma_sinif', kanitlar: [leadRef] },
    { bolum: 'olmayan_bolum', paragraf: 1, alinti: REPORT_LEVEL, sinif: 'nesnel_olgu', kanitlar: [] },
    { bolum: third.kimlik, paragraf: 1, alinti: 'dönemin çalışmaları', sinif: 'nesnel_olgu', kanitlar: ['E9999'] },
    { bolum: third.kimlik, paragraf: 1, alinti: 'dönemin çalışmaları', sinif: 'desteklenen_yorum', kanitlar: third.paragraflar[0].kanitlar }
  );
  mutate?.(draft);
  return JSON.stringify(draft);
}

const flawedGateway = (mutate = null) => studioGateway((options) => ({ text: flawedResponse(options.messages, mutate) }));
const generate = (deps) => svc.generateStudioDraft({ deps, body: { yapilandirma: STUDIO_CONFIG } });

async function rejects(promise, code, check = null) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code, `${error.code} ≠ ${code}: ${error.message}`);
    check?.(error);
    return true;
  });
}

function edited(view, mutate) {
  const belge = structuredClone(view.belge);
  mutate(belge);
  return belge;
}

const issueStates = (view) => Object.fromEntries(view.sorunluIddialar.map((issue) => [issue.kimlik, issue.durum]));
const decide = (deps, view, decisions) => svc.saveStudioDraft({ draftId: view.kimlik, deps, body: {
  surum: view.surum, incelemeSurumu: view.incelemeSurumu, sorunKararlari: decisions
} });
/** Bütün dolu bölümleri incelendi işaretler; bölüm listesi taslak görünümünden (`belgeKaynagi`), sürümler `view`'dan alınır. */
const reviewAll = (deps, view, belgeKaynagi = view) => svc.saveStudioDraft({ draftId: view.kimlik, deps, body: {
  surum: view.surum, incelemeSurumu: view.incelemeSurumu,
  inceleme: belgeKaynagi.belge.bolumler.filter((section) => section.bloklar.length).map((section) => ({ bolum: section.kimlik, incelendi: true }))
} });
const approve = (deps, view) => svc.approveStudioDraft({ draftId: view.kimlik, deps, body: { surum: view.surum, incelemeSurumu: view.incelemeSurumu, beyan: true } });

test('işaret-B1 Stüdyo: hatalı iddia kaydı taslağı düşürmez; işaretler kimlik, açıklama, alıntı ve paragraf metniyle döner', async () => {
  const gateway = flawedGateway();
  await withStudioStack({ gateway }, async ({ deps }) => {
    const view = await generate(deps);
    assert.equal(gateway.calls.length, 1, 'tek yazım çağrısı; yeniden deneme yok');
    const [lead, second, third] = view.belge.bolumler.map((section) => section.kimlik);
    assert.deepEqual(view.sorunluIddialar.map(({ kimlik, bolum, paragraf, durum }) => ({ kimlik, bolum, paragraf, durum })), [
      { kimlik: 'S1', bolum: second, paragraf: 1, durum: 'acik' },
      { kimlik: 'S2', bolum: lead, paragraf: 2, durum: 'acik' },
      { kimlik: 'S3', bolum: lead, paragraf: 'one_cikan_tespit', durum: 'acik' },
      { kimlik: 'S4', bolum: null, paragraf: null, durum: 'acik' },
      { kimlik: 'S5', bolum: third, paragraf: 1, durum: 'acik' }
    ]);
    const [s1, s2, s3, s4] = view.sorunluIddialar;
    assert.equal(s1.metin, reportClaimIssueText({ neden: 'claim_ref_not_in_paragraph', alan: 'kanitlar' }));
    assert.equal(s2.paragrafMetni, SECOND);
    assert.equal(s2.alinti, 'tedarik takvimi ikinci kez');
    assert.equal(Object.hasOwn(s3, 'paragrafMetni'), false, 'öne çıkan tespit paragraf değildir');
    assert.equal(Object.hasOwn(s4, 'paragrafMetni'), false);
    assert.equal(s4.alinti, REPORT_LEVEL);
    assert.deepEqual(view.iddialar.map((claim) => [claim.bolum, claim.paragraf]), [[lead, 1], [third, 1]], 'yalnızca geçerli kayıtlar iddia listesindedir');
    assert.equal(JSON.stringify(view.kompozisyon).includes(REPORT_LEVEL), false, 'işaretler kompozisyona girmez');
    assert.equal(JSON.stringify(view.kompozisyon).includes('sorun'), false);
  });
});

test('işaret-B2 onay engeli: bütün bölümler incelense de açık işaret onayı engeller; ayrıntı yalnızca kimlik taşır', async () => {
  await withStudioStack({ gateway: flawedGateway() }, async ({ deps }) => {
    const view = await generate(deps);
    const reviewed = await reviewAll(deps, view);
    assert.equal(reviewed.sorunluIddialar.length, 5, 'durum görünümü işaretleri taşır');
    await rejects(approve(deps, reviewed), 'STUDIO_CLAIMS_UNRESOLVED', (error) => {
      assert.equal(error.status, 409);
      assert.deepEqual(error.details, { sorunlar: ['S1', 'S2', 'S3', 'S4', 'S5'] });
    });
    // Onay kararı öncekiyle aynıdır: incelenmemiş bölüm, açık işaret giderildikten sonra ayrıca denetlenir.
    const kept = await decide(deps, reviewed, ['S1', 'S2', 'S3', 'S4', 'S5'].map((kimlik) => ({ kimlik, korundu: true })));
    const unreviewed = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: kept.surum, incelemeSurumu: kept.incelemeSurumu, inceleme: [{ bolum: view.belge.bolumler[0].kimlik, incelendi: false }] } });
    await rejects(approve(deps, unreviewed), 'STUDIO_REVIEW_INCOMPLETE');
  });
});

// ---------------------------------------------------------------- İddia İnceleme ve Karar Sözleşmesi

const decideAll = (deps, view) => decide(deps, view, view.sorunluIddialar.map(({ kimlik }) => ({ kimlik, korundu: true })));
const paragraph = (metin, extra = {}) => ({ tur: 'paragraf', parcalar: [{ metin, ...extra }] });

/** Sözleşmenin kapsadığı düzenleme biçimleri; hiçbiri işareti kendiliğinden kapatmaz. */
const EDITS = Object.freeze([
  ['işaretli ifade düzeltilir', (doc) => { doc.bolumler[0].bloklar[1] = paragraph(SECOND.replace('ikinci', 'üçüncü')); }],
  ['işaretli ifade metinden silinir', (doc) => { doc.bolumler[0].bloklar[1] = paragraph('Kuzey hattında takvim gözden geçirildi.'); }],
  ['işaretli paragraf kaldırılır', (doc) => { doc.bolumler[0].bloklar.splice(1, 1); }],
  ['sayısal gösterim değişir', (doc) => { doc.bolumler[0].bloklar[1] = paragraph(SECOND.replace('ikinci', '2.')); }],
  ['ölçü birimi ve yüzde eklenir', (doc) => { doc.bolumler[0].bloklar[1] = paragraph(SECOND.replace('.', '; kapasite %12,5 artışla 100 m² oldu.')); }],
  ['noktalama değişir', (doc) => { doc.bolumler[0].bloklar[1] = paragraph(SECOND.replace('.', '!')); }],
  ['biçim değişir', (doc) => { doc.bolumler[0].bloklar[1] = paragraph(SECOND, { kalin: true }); }],
  ['listeye dönüştürülür', (doc) => { doc.bolumler[0].bloklar[1] = { tur: 'madde', parcalar: [{ metin: SECOND }] }; }],
  ['paragraf bölünür', (doc) => { doc.bolumler[0].bloklar.splice(1, 1, paragraph('Kuzey hattında tedarik'), paragraph('takvimi ikinci kez gözden geçirildi.')); }],
  ['paragraflar birleştirilir', (doc) => {
    const [first, second] = doc.bolumler[0].bloklar;
    doc.bolumler[0].bloklar.splice(0, 2, { tur: 'paragraf', parcalar: [...first.parcalar, { metin: ' ' }, ...second.parcalar] });
  }],
  ['başka bölüme taşınır', (doc) => { doc.bolumler[2].bloklar.push(...doc.bolumler[0].bloklar.splice(1, 1)); }],
  ['ifade çoğaltılır', (doc) => { doc.bolumler[0].bloklar.push(structuredClone(doc.bolumler[0].bloklar[1])); }],
  ['öne çıkan tespit değişir', (doc) => { doc.bolumler[0].one_cikan_tespit = 'Yönetici tespiti yeniden yazdı.'; }],
  ['ilgisiz bölüm tümüyle değiştirilir', (doc) => { doc.bolumler[2].bloklar = [paragraph('Faaliyetler bölümü yeniden yazıldı.')]; }]
]);

test('Sözleşme-1 metin düzenlemesi işareti kapatmaz; gerçek içerik değişikliği önceki bütün kararları geçersiz kılar', async () => {
  await withStudioStack({ gateway: flawedGateway() }, async ({ deps }) => {
    const view = await generate(deps);
    const original = view.belge;
    let status = view;
    for (const [name, mutate] of EDITS) {
      status = await decideAll(deps, status);
      assert.ok(status.sorunluIddialar.every(({ durum }) => durum === 'korundu'), `${name}: kararlar verildi`);
      const before = status.surum;
      status = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: before, belge: edited({ belge: original }, mutate) } });
      assert.equal(status.surum, before + 1, `${name}: gerçek içerik değişikliği`);
      assert.deepEqual(Object.values(issueStates(status)), ['acik', 'acik', 'acik', 'acik', 'acik'], `${name}: işaretler açık`);
      assert.ok(status.sorunluIddialar.every((issue) => Object.keys(issue).sort().join() === 'durum,kimlik'), `${name}: konum çıkarımı yok`);
      // Bir sonraki düzenleme özgün metinden başlar: geri dönüş de içerik değişikliğidir ve kararları geri getirmez.
      status = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: status.surum, belge: original } });
      assert.deepEqual(Object.values(issueStates(status)), ['acik', 'acik', 'acik', 'acik', 'acik'], `${name}: özgün metne dönüş`);
    }
    // Güncel metinde bulunamayan ifade için de karar verilebilir: süsleme onay kapısını etkilemez.
    status = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: status.surum, belge: edited({ belge: original }, EDITS[1][1]) } });
    const current = await svc.readStudioDraft({ draftId: view.kimlik, deps });
    const approved = await approve(deps, await reviewAll(deps, await decideAll(deps, status), current));
    assert.equal(approved.durum, 'onaylandi');
  });
});

test('Sözleşme-2 kanonik olarak aynı kayıt ve yalnız karar işlemi içerik sürümünü değiştirmez, kararları korur', async () => {
  await withStudioStack({ gateway: flawedGateway() }, async ({ deps }) => {
    const view = await generate(deps);
    const decided = await decideAll(deps, view);
    assert.equal(decided.surum, view.surum, 'karar içerik değişikliği sayılmaz');
    for (const belge of [structuredClone(view.belge), edited(view, (doc) => { doc.bolumler[0].bloklar[1] = paragraph(SECOND.normalize('NFD')); })]) {
      const same = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: decided.surum, belge } });
      assert.equal(same.surum, decided.surum);
      assert.equal(same.incelemeSurumu, decided.incelemeSurumu);
      assert.ok(same.sorunluIddialar.every(({ durum }) => durum === 'korundu'));
    }
  });
});

test('Sözleşme-3 karar yalnız görülen sürüme verilir: eski sürüm, içerikle birleşik karar ve geri yükleme kararı taşımaz', async () => {
  await withStudioStack({ gateway: flawedGateway() }, async ({ deps }) => {
    const view = await generate(deps);
    const save = (body) => svc.saveStudioDraft({ draftId: view.kimlik, deps, body });
    const decision = [{ kimlik: 'S1', korundu: true }];
    const invalid = (error) => assert.equal(error.details.reason, 'sorun_karari');
    await rejects(save({ surum: view.surum, incelemeSurumu: view.incelemeSurumu, belge: edited(view, EDITS[0][1]), sorunKararlari: decision }), 'STUDIO_INVALID_REQUEST', invalid);
    await rejects(save({ surum: view.surum, incelemeSurumu: view.incelemeSurumu, geriYukle: 1, sorunKararlari: decision }), 'STUDIO_INVALID_REQUEST', invalid);
    const decided = await decideAll(deps, view);
    const changed = await save({ surum: decided.surum, belge: edited(view, EDITS[0][1]) });
    await rejects(decide(deps, decided, decision), 'STUDIO_VERSION_CONFLICT');
    const redecided = await decideAll(deps, changed);
    assert.equal(issueStates(redecided).S1, 'korundu');
    const restored = await save({ surum: redecided.surum, geriYukle: 1 });
    assert.equal(restored.surum, redecided.surum + 1);
    assert.deepEqual(Object.values(issueStates(restored)), ['acik', 'acik', 'acik', 'acik', 'acik'], 'geri yükleme kararları aktarmaz');
  });
});

test('Sözleşme-4 onaydan sonra düzenleme onayı ve kararları düşürür; açık işaretle onay ve indirme reddedilir', async () => {
  await withStudioStack({ gateway: flawedGateway() }, async ({ deps }) => {
    const view = await generate(deps);
    const approved = await approve(deps, await reviewAll(deps, await decideAll(deps, view), view));
    assert.equal(approved.durum, 'onaylandi');
    const changed = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: approved.surum, belge: edited(view, EDITS[13][1]) } });
    assert.equal(changed.onay, null);
    assert.equal(changed.durum, 'taslak');
    const current = await svc.readStudioDraft({ draftId: view.kimlik, deps });
    const reviewed = await reviewAll(deps, changed, current);
    await rejects(approve(deps, reviewed), 'STUDIO_CLAIMS_UNRESOLVED', (error) => assert.deepEqual(error.details.sorunlar, ['S1', 'S2', 'S3', 'S4', 'S5']));
    await rejects(svc.exportStudioDraft({ draftId: view.kimlik, deps, body: { surum: reviewed.surum, incelemeSurumu: reviewed.incelemeSurumu } }), 'STUDIO_NOT_APPROVED');
    const decided = await decide(deps, reviewed, [{ kimlik: 'S1', korundu: true }]);
    assert.deepEqual(issueStates(decided), { S1: 'korundu', S2: 'acik', S3: 'acik', S4: 'acik', S5: 'acik' }, 'karar yalnız kendi işaretini kapatır');
    const reapproved = await approve(deps, await decideAll(deps, decided));
    assert.equal(reapproved.durum, 'onaylandi');
  });
});

test('Durum istekleri işaret metni taşımaz, yetkili taslak okuması metni korur', async () => {
  await withStudioStack({ gateway: flawedGateway() }, async ({ deps, stack }) => {
    const view = await generate(deps);
    const { kimlik: draftId, surum } = view;
    const read = await svc.readStudioDraft({ draftId, deps });
    assert.equal(read.sorunluIddialar[1].paragrafMetni, SECOND);
    assert.equal(read.sorunluIddialar[1].durum, 'acik');
    stack.db.executiveScope.splice(0, stack.db.executiveScope.length);
    const status = await svc.saveStudioDraft({ draftId, deps, body: { surum } });
    assert.equal(status.sorunluIddialar.length, view.sorunluIddialar.length);
    assert.deepEqual(status.sorunluIddialar[1], { kimlik: 'S2', durum: 'acik' });
    const decided = await decide(deps, status, [{ kimlik: 'S2', korundu: true }]);
    assert.deepEqual(Object.keys(decided.sorunluIddialar[1]).sort(), ['durum', 'kimlik', 'korunmaAni']);
    await rejects(svc.readStudioDraft({ draftId, deps }), 'STUDIO_DRAFT_INVALIDATED');
  });
});

test('Aynı paragraftaki yüz işaret inceleme yanıtında paragraf içeriğini yinelemez', async () => {
  const text = `Sentetik ${'a'.repeat(2800)} çalışma takvimi yeniden incelendi.`;
  const gateway = studioGateway(({ messages }) => {
    const draft = JSON.parse(writerResponseFor(messages));
    const lead = draft.bolumler[0];
    lead.paragraflar[0].metin = text;
    const claim = { ...draft.iddialar[0], alinti: 'çalışma takvimi', sinif: 'yanlış' };
    draft.iddialar = [draft.iddialar[0], ...Array.from({ length: 100 }, () => claim)];
    return { text: JSON.stringify(draft) };
  });
  await withStudioStack({ gateway }, async ({ deps }) => {
    const view = await generate(deps);
    assert.equal(view.sorunluIddialar.length, 100);
    assert.equal(view.sorunluIddialar[99].paragrafMetni, text);
    const status = await reviewAll(deps, view);
    const bytes = Buffer.byteLength(JSON.stringify(status));
    assert.equal(status.sorunluIddialar.length, 100);
    assert.ok(bytes < 10000, `durum yanıtı gereksiz içerik taşıyor: ${bytes} bayt`);
    assert.ok(status.sorunluIddialar.every(({ durum }) => durum === 'acik'));
  });
});

test('Taslak tahliyesi tutulan kayıt nesnesinden alıntıları ve kararları bırakır', async () => {
  await withStudioStack({ gateway: flawedGateway() }, async ({ deps }) => {
    const view = await generate(deps);
    await decide(deps, view, [{ kimlik: 'S2', korundu: true }]);
    const now = deps.now().getTime();
    const sicil = REPORT_BENCH_USERS.YONETICI;
    const entry = findStudioDraft(view.kimlik, sicil, now).entry;
    assert.ok(entry.sorunlar[1].alinti);
    assert.equal(entry.sorunKararlari.has('S2'), true);
    removeStudioDraft(view.kimlik, sicil, 'silindi', now);
    assert.equal(entry.sorunlar, null);
    assert.equal(entry.sorunKararlari.size, 0);
  });
});

test('işaret-B4 “İnceledim, kararımı verdim”: karar inceleme sürümüne bağlıdır; geçersiz, yinelenen ve bilinmeyen karar reddedilir', async () => {
  await withStudioStack({ gateway: flawedGateway() }, async ({ deps }) => {
    const view = await generate(deps);
    const body = (extra) => ({ surum: view.surum, incelemeSurumu: view.incelemeSurumu, ...extra });
    const save = (payload) => svc.saveStudioDraft({ draftId: view.kimlik, deps, body: payload });
    const invalid = (error) => assert.equal(error.details.reason, 'sorun_karari');
    await rejects(save(body({ sorunKararlari: [{ kimlik: 'S9', korundu: true }] })), 'STUDIO_INVALID_REQUEST', invalid);
    await rejects(save(body({ sorunKararlari: [{ kimlik: 'S1', korundu: true }, { kimlik: 'S1', korundu: false }] })), 'STUDIO_INVALID_REQUEST', invalid);
    await rejects(save(body({ sorunKararlari: [{ kimlik: 'S1', korundu: 'evet' }] })), 'STUDIO_INVALID_REQUEST', invalid);
    await rejects(save(body({ sorunKararlari: [{ kimlik: 'S1', korundu: true, not: 'x' }] })), 'STUDIO_INVALID_REQUEST', invalid);
    await rejects(save(body({ sorunKararlari: { kimlik: 'S1', korundu: true } })), 'STUDIO_INVALID_REQUEST', invalid);
    await rejects(save(body({ sorunKararlari: Array.from({ length: 6 }, (_, index) => ({ kimlik: `S${index + 1}`, korundu: true })) })), 'STUDIO_INVALID_REQUEST', invalid);
    await rejects(save({ surum: view.surum, sorunKararlari: [{ kimlik: 'S1', korundu: true }] }), 'STUDIO_INVALID_REQUEST', (error) => assert.equal(error.details.reason, 'incelemeSurumu'));
    await rejects(save({ surum: view.surum, incelemeSurumu: view.incelemeSurumu + 1, sorunKararlari: [{ kimlik: 'S1', korundu: true }] }), 'STUDIO_VERSION_CONFLICT');
    const kept = await save(body({ sorunKararlari: [{ kimlik: 'S1', korundu: true }] }));
    assert.equal(kept.surum, view.surum, 'karar içerik sürümünü değiştirmez');
    assert.equal(kept.incelemeSurumu, view.incelemeSurumu + 1);
    assert.equal(kept.sorunluIddialar[0].durum, 'korundu');
    assert.match(kept.sorunluIddialar[0].korunmaAni, /\d/u);
    const again = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: kept.surum, incelemeSurumu: kept.incelemeSurumu, sorunKararlari: [{ kimlik: 'S1', korundu: true }] } });
    assert.equal(again.incelemeSurumu, kept.incelemeSurumu, 'aynı karar yeniden yazılmaz');
    await rejects(save(body({ sorunKararlari: [{ kimlik: 'S2', korundu: true }] })), 'STUDIO_VERSION_CONFLICT', null);
  });
});

test('işaret-B5 tam akış: kararlar verilince onay ve indirme çalışır; Word belgesi işaret, açıklama ya da karar izi taşımaz', async () => {
  await withStudioStack({ gateway: flawedGateway() }, async ({ deps }) => {
    const view = await generate(deps);
    const kept = await decide(deps, view, view.sorunluIddialar.map((issue) => ({ kimlik: issue.kimlik, korundu: true })));
    assert.ok(kept.sorunluIddialar.every((issue) => issue.durum === 'korundu'));
    const approved = await approve(deps, await reviewAll(deps, kept, view));
    assert.equal(approved.durum, 'onaylandi');
    const exported = await svc.exportStudioDraft({ draftId: view.kimlik, deps, body: { surum: approved.surum, incelemeSurumu: approved.incelemeSurumu } });
    const entries = readZipEntries(exported.buffer);
    const xml = [...entries.entries()].filter(([name]) => name.endsWith('.xml')).map(([, data]) => data.toString('utf8')).join('\n');
    assert.match(xml, /Kuzey hattında tedarik takvimi ikinci kez gözden geçirildi\./u, 'işaretli paragraf belgede aynen kalır');
    for (const marker of [REPORT_LEVEL, 'İnceledim', 'Karar bekliyor', 'korundu', 'ers-claim-flag', 'sorunlu', ...view.sorunluIddialar.map((issue) => issue.metin)]) {
      assert.equal(xml.includes(marker), false, `Word belgesinde işaret izi: ${marker}`);
    }
  });
});

test('işaret-B6 karar geri alınır: onaydan sonra geri alınan karar onayı düşürür; yeniden karar ve onayla indirme açılır', async () => {
  await withStudioStack({ gateway: flawedGateway() }, async ({ deps }) => {
    const view = await generate(deps);
    const all = view.sorunluIddialar.map((issue) => ({ kimlik: issue.kimlik, korundu: true }));
    const approved = await approve(deps, await reviewAll(deps, await decide(deps, view, all), view));
    assert.equal(approved.durum, 'onaylandi');
    const undone = await decide(deps, approved, [{ kimlik: 'S4', korundu: false }]);
    assert.equal(undone.onay, null);
    assert.equal(issueStates(undone).S4, 'acik');
    await rejects(svc.exportStudioDraft({ draftId: view.kimlik, deps, body: { surum: undone.surum, incelemeSurumu: undone.incelemeSurumu } }), 'STUDIO_NOT_APPROVED');
    await rejects(approve(deps, undone), 'STUDIO_CLAIMS_UNRESOLVED', (error) => assert.deepEqual(error.details.sorunlar, ['S4']));
    const reapproved = await approve(deps, await decide(deps, undone, [{ kimlik: 'S4', korundu: true }]));
    assert.equal(reapproved.durum, 'onaylandi');
  });
});

test('İçerik değişikliğinde açılmış işaretin eski kararını geri alma inceleme sürümünü değiştirmez', async () => {
  await withStudioStack({ gateway: flawedGateway() }, async ({ deps }) => {
    const view = await generate(deps);
    const kept = await decide(deps, view, [{ kimlik: 'S1', korundu: true }]);
    const changed = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: kept.surum, belge: edited(view, EDITS[0][1]) } });
    assert.equal(issueStates(changed).S1, 'acik');
    const revoked = await decide(deps, changed, [{ kimlik: 'S1', korundu: false }]);
    assert.equal(issueStates(revoked).S1, 'acik');
    assert.equal(revoked.incelemeSurumu, changed.incelemeSurumu);
    assert.ok(await reviewAll(deps, changed, view));
  });
});

test('işaret-B7 hatasız taslak: görünüm işaret alanı taşımaz; karar isteği reddedilir; onay akışı öncekiyle aynıdır', async () => {
  await withStudioStack({}, async ({ deps }) => {
    const view = await generate(deps);
    assert.equal(Object.hasOwn(view, 'sorunluIddialar'), false);
    await rejects(decide(deps, view, [{ kimlik: 'S1', korundu: true }]), 'STUDIO_INVALID_REQUEST');
    const noop = await decide(deps, view, []);
    assert.equal(noop.incelemeSurumu, view.incelemeSurumu);
    assert.equal(Object.hasOwn(noop, 'sorunluIddialar'), false);
    const approved = await approve(deps, await reviewAll(deps, view));
    assert.equal(approved.durum, 'onaylandi');
  });
});

test('işaret-B8 yapı hataları Stüdyoda da taslağı reddeder: paragrafta bilinmeyen kanıt ve bozuk JSON kurtarılmaz', async () => {
  for (const mutate of [
    (draft) => { draft.bolumler[1].paragraflar[0].kanitlar = ['E9999']; },
    (draft) => { draft.bolumler.pop(); }
  ]) {
    await withStudioStack({ gateway: flawedGateway(mutate) }, async ({ deps }) => {
      await rejects(generate(deps), 'AI_PROVIDER_RESPONSE_INVALID');
    });
  }
  await withStudioStack({ gateway: studioGateway(() => ({ text: '{"sozlesme": "4i-yazim-1", "bolumler": [' })) }, async ({ deps }) => {
    await rejects(generate(deps), 'AI_PROVIDER_RESPONSE_INVALID');
  });
});

test('işaret-B9 gizlilik: işaretli alıntı ve paragraf metni günlüğe ve hata ayrıntısına yazılmaz', async (t) => {
  const logged = [];
  for (const method of ['log', 'info', 'warn', 'error', 'debug']) {
    t.mock.method(console, method, (...args) => { logged.push(args.map((arg) => (typeof arg === 'string' ? arg : inspect(arg, { depth: null, maxStringLength: null, maxArrayLength: null }))).join(' ')); });
  }
  const secrets = [REPORT_LEVEL, SECOND, 'tedarik takvimi ikinci kez'];
  const failures = [];
  await withStudioStack({ gateway: flawedGateway() }, async ({ deps }) => {
    const view = await generate(deps);
    const reviewed = await reviewAll(deps, view);
    await rejects(approve(deps, reviewed), 'STUDIO_CLAIMS_UNRESOLVED', (error) => failures.push(JSON.stringify({ code: error.code, message: error.message, details: error.details })));
    await rejects(decide(deps, reviewed, [{ kimlik: 'S99', korundu: true }]), 'STUDIO_INVALID_REQUEST', (error) => failures.push(JSON.stringify({ code: error.code, message: error.message, details: error.details })));
  });
  assert.equal(failures.length, 2);
  for (const text of [...logged, ...failures]) {
    for (const secret of secrets) assert.equal(text.includes(secret), false, `günlük ya da hata işaretli metin taşıyor: ${secret}`);
  }
});

// ---------------------------------------------------------------- istemci sözleşmesi

test('işaret-B10 istemci: işaret listesi yalnızca dizi olarak kabul edilir; onay engelinin ayrı başlığı vardır', async (t) => {
  const { RICH_TEXT_SCHEMA } = await import('../src/domain/ai/report/reportRichText.js');
  const { defaultStudioConfig, STUDIO_DRAFT_VIEW_SCHEMA } = await import('../src/domain/ai/report/reportStudioConfig.js');
  const { loadStudioDraft } = await import('../src/features/ai/reports/executive/studioClient.js');
  const { studioErrorTitle } = await import('../src/features/ai/reports/executive/studioModel.js');
  const doc = { sema: RICH_TEXT_SCHEMA, bolumler: [] };
  const kimlik = 'A1b2C3d4E5f6G7h8I9j0K1l2';
  const taslak = { kimlik, sema: STUDIO_DRAFT_VIEW_SCHEMA, surum: 1, incelemeSurumu: 1, kalanMs: 60_000,
    yapilandirma: defaultStudioConfig(), belge: doc, ozgun: doc, bolumler: [], iddialar: [], kanitlar: [], revizyonlar: [], rapor: {}, sunum: {}, model: {} };
  const fetch = t.mock.method(globalThis, 'fetch');
  for (const [extra, ok] of [[{}, true], [{ sorunluIddialar: [{ kimlik: 'S1', durum: 'acik' }] }, true], [{ sorunluIddialar: { S1: 'acik' } }, false], [{ sorunluIddialar: null }, false]]) {
    fetch.mock.mockImplementationOnce(async () => Response.json({ taslak: { ...taslak, ...extra } }));
    const result = await loadStudioDraft(kimlik);
    assert.equal(result.ok === true, ok, JSON.stringify(extra));
  }
  assert.equal(studioErrorTitle('STUDIO_CLAIMS_UNRESOLVED'), 'İşaretli ifadeler incelenmedi');
  assert.notEqual(studioErrorTitle('STUDIO_CLAIMS_UNRESOLVED'), studioErrorTitle('STUDIO_REVIEW_INCOMPLETE'));
});

/** Düzenleyiciyi jsdom içinde kurar ve sınama sonunda ortamı temizler. */
async function withEditor(blocks, run) {
  const { JSDOM } = await import('jsdom');
  const editorModule = await import('../src/features/ai/reports/executive/richTextEditor.js');
  const { window } = new JSDOM('<div id="editor" style="white-space: pre-wrap"></div>');
  globalThis.window = window;
  globalThis.document = window.document;
  globalThis.getComputedStyle = window.getComputedStyle.bind(window);
  let view;
  try {
    view = editorModule.createSectionEditor(window.document.querySelector('#editor'), { blocks, label: 'Rapor', editable: () => true });
    await run({ view, window, editorModule });
  } finally {
    view?.destroy();
    window.close();
    delete globalThis.getComputedStyle;
    delete globalThis.window;
    delete globalThis.document;
  }
}

test('işaret-B11 düzenleyici: işaret görünüm süslemesidir; belgeye ve geri alma geçmişine yazılmaz, güncel metinden yeniden hesaplanır', async () => {
  const blocks = [paragraph('Birinci paragraf.'), paragraph(SECOND), paragraph('Üçüncü paragraf.')];
  await withEditor(blocks, async ({ view, window, editorModule }) => {
    const before = JSON.stringify(editorModule.blocksFromDoc(view.state.doc));
    const flagged = () => [...window.document.querySelectorAll('.ers-claim-flag')].map((node) => [node.textContent, node.className, node.dataset.ersSorun]);
    const phrases = () => [...window.document.querySelectorAll('.ers-claim-phrase')].map((node) => [node.textContent, node.className, node.dataset.ersSorunHedef]);
    // Alıntı verilmezse paragraf, özgün metniyle birebir aynı tek blokta bütünüyle işaretlenir.
    editorModule.setFlaggedBlocks(view, [{ kimlik: 'S2', metin: SECOND, durum: 'acik' }]);
    assert.deepEqual(flagged(), [[SECOND, 'ers-claim-flag is-acik is-whole', 'S2']]);
    assert.equal(view.dom.children[1].dataset.ersSorunHedef, 'S2');
    assert.equal(JSON.stringify(editorModule.blocksFromDoc(view.state.doc)), before, 'belge değişmez');
    assert.deepEqual(editorModule.historyDepth(view.state), { undo: 0, redo: 0 }, 'geri alma geçmişine girmez');
    // Alıntı Türkçe büyük/küçük harf duyarsız ve birebir bulunur; açıklama ekran okuyucuya bağlanır.
    editorModule.setFlaggedBlocks(view, [{ kimlik: 'S2', metin: SECOND, alinti: 'TEDARİK TAKVİMİ', durum: 'korundu', aciklama: 'Sabit açıklama.' }]);
    assert.deepEqual(flagged(), [[SECOND, 'ers-claim-flag is-korundu', 'S2']]);
    assert.deepEqual(phrases(), [['tedarik takvimi', 'ers-claim-phrase is-korundu', 'S2']]);
    assert.equal(window.document.querySelector('.ers-claim-phrase').getAttribute('aria-description'), 'Sabit açıklama.');
    // Sunucudan yeniden yüklenen belge işareti korur.
    editorModule.replaceEditorBlocks(view, blocks, { fromServer: true });
    assert.equal(phrases().length, 1);
    // İfade değişince ya da silinince süsleme düşer; işaretin kendisi listede kalır (durum sunucudadır).
    editorModule.replaceEditorBlocks(view, [blocks[0], paragraph('Yönetici paragrafı yeniden yazdı.'), blocks[2]]);
    assert.deepEqual(flagged(), []);
    // İfade başka bir paragrafa taşınınca tek ve kesin konumu yeniden süslenir; geri almada da aynı kural geçerlidir.
    editorModule.replaceEditorBlocks(view, [blocks[0], blocks[2], paragraph(`Taşınan: ${SECOND}`)]);
    assert.deepEqual(phrases().map(([text]) => text), ['tedarik takvimi']);
    assert.equal(view.dom.children[2].dataset.ersSorun, 'S2');
    const { undo } = await import('prosemirror-history');
    assert.equal(undo(view.state, view.dispatch), true);
    assert.deepEqual(flagged(), [[SECOND, 'ers-claim-flag is-korundu', 'S2']], 'geri alınan metin yeniden aynı kuralla süslenir');
    editorModule.setFlaggedBlocks(view, []);
    assert.deepEqual(flagged(), []);
  });
});

test('Düzenlemede yüzlerce çakışan alıntı iç içe süsleme oluşturmaz', async () => {
  const { setFlaggedBlocks } = await import('../src/features/ai/reports/executive/richTextEditor.js');
  const flags = Array.from({ length: 399 }, (_, index) => ({
    kimlik: `S${index + 1}`, alinti: `x${'.'.repeat(index + 1)}`, durum: 'acik'
  }));
  await withEditor([paragraph(`x${'.'.repeat(399)} Son ifade.`)], async ({ view }) => {
    setFlaggedBlocks(view, [...flags, { kimlik: 'S400', alinti: 'Son ifade', durum: 'acik' }]);
    assert.equal(view.dom.querySelectorAll('.ers-claim-phrase').length, 1);
    assert.equal(view.dom.querySelector('.ers-claim-phrase').textContent, 'Son ifade');
  });
});

test('işaret-B12 süsleme kuralı: yalnız tek ve kesin konum işaretlenir; belirsiz ya da bulunamayan işaret metinde gösterilmez', async () => {
  const editorModule = await import('../src/features/ai/reports/executive/richTextEditor.js');
  const placed = (texts, flags) => [...editorModule.claimFlagsByBlock(texts, flags)].map(([index, group]) => [index, group.map((flag) => flag.kimlik)]);
  const cases = [
    ['alıntı tek blokta', ['a b', 'c d'], [{ kimlik: 'S1', alinti: 'C' }], [[1, ['S1']]]],
    ['alıntı iki blokta: özgün metin seçer', ['x y', 'x z'], [{ kimlik: 'S1', alinti: 'x', metin: 'x z' }], [[1, ['S1']]]],
    ['alıntı iki blokta, özgün metin yok', ['x y', 'x z'], [{ kimlik: 'S1', alinti: 'x', metin: 'yok' }], []],
    ['alıntı aynı blokta iki kez', ['x ve x'], [{ kimlik: 'S1', alinti: 'x' }], []],
    ['özgün metin iki blokta', ['a', 'a'], [{ kimlik: 'S1', metin: 'a' }], []],
    ['ayırıcı blok işaretlenmez', [null, 'a'], [{ kimlik: 'S1', metin: 'a' }], [[1, ['S1']]]],
    ['aynı blokta birden çok kayıt', ['a'], [{ kimlik: 'S1', metin: 'a' }, { kimlik: 'S2', metin: 'a' }, { kimlik: 'S3', metin: '' }], [[0, ['S1', 'S2']]]],
    ['bölünen ifade yeniden kurulmaz', ['1,', '05 milyon TL'], [{ kimlik: 'S1', alinti: '1,05 milyon TL' }], []],
    ['eşdeğer gösterim yorumlanmaz', ['Bütçe 1.200,00 ₺ oldu.'], [{ kimlik: 'S1', alinti: '1.200,00 TL' }], []]
  ];
  for (const [name, texts, flags, expected] of cases) assert.deepEqual(placed(texts, flags), expected, name);
  assert.equal(editorModule.claimPhraseRange('İlk tedarik takvimi ve ikinci tedarik takvimi.', 'tedarik takvimi'), null);
  assert.equal(editorModule.claimPhraseRange(SECOND, 'bulunmayan ifade'), null);
  assert.equal(editorModule.claimPhraseRange(SECOND, null), null);
  assert.deepEqual(editorModule.claimPhraseRange('110 iş, 10 iş', '10 iş'), { from: 8, to: 13 });
  assert.equal(editorModule.claimPhraseRange('110 iş', '10 iş'), null);

  await withEditor([paragraph('Birinci paragraf.'), paragraph(SECOND), paragraph(SECOND)], async ({ view, window }) => {
    editorModule.setFlaggedBlocks(view, [
      { kimlik: 'S1', metin: SECOND, alinti: 'tedarik takvimi', durum: 'acik' },
      { kimlik: 'S2', metin: 'Birinci paragraf.', alinti: 'Birinci', durum: 'acik' },
      { kimlik: 'S3', metin: 'Birinci paragraf.', durum: 'korundu' },
      { kimlik: 'S4', metin: 'Birinci paragraf.', durum: 'acik' }
    ]);
    const paragraphs = [...window.document.querySelectorAll('#editor p')];
    assert.equal(paragraphs[1].className, '', 'özdeş paragraflardan hiçbiri tahminle işaretlenmez');
    assert.equal(paragraphs[2].className, '');
    assert.equal(paragraphs[0].dataset.ersSorun, 'S2 S3 S4');
    assert.ok(paragraphs[0].classList.contains('is-acik'), 'Açık işareti olan blok incelenmiş görünmez.');
    const targets = (id) => [...window.document.querySelectorAll(`[data-ers-sorun-hedef="${id}"]`)];
    assert.deepEqual(targets('S1'), [], 'belirsiz işaret metinde hedef almaz');
    assert.equal(targets('S2').map((node) => node.textContent).join(''), 'Birinci');
    assert.deepEqual(targets('S3'), [], 'aynı blokta kararı verilmiş kayıt ayrı blok hedefi almaz');
    assert.deepEqual(targets('S4'), [paragraphs[0]], 'açık kayıt paragrafın kendisini hedefler');
  });
});

test('Kanıt kimliğinin biçim hatası ile bilinmeyen kimlik ayrı açıklanır', () => {
  const ctx = setup();
  const draft = draftObject(ctx.writerPlan);
  draft.iddialar.push({ ...draft.iddialar[0], kanitlar: [42] }, { ...draft.iddialar[0], kanitlar: ['E9999'] });
  const { flagged } = parseFlagged(JSON.stringify(draft), { plan: ctx.writerPlan, evidencePackage: ctx.pkg });
  assert.match(reportClaimIssueText(flagged[0]), /geçersiz biçimde/u);
  assert.match(reportClaimIssueText(flagged[1]), /paketinde olmayan/u);
});
