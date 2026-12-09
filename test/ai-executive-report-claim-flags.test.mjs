/**
 * Bilgin Aşama 4I-E2 — iddia ekindeki hatalı kayıtların işaretlenmesi (taslağın kurtarılması).
 *
 * Katman A: `parseReportDraft` işaretleme kipi ve yazar seçeneği. Katman B: Stüdyo bütünleşmesi (gerçek hizmet, kanıt
 * kurucu, yazar, kompozisyon ve Word üreticisi bellek içi SQL ikiziyle; yalnızca model yanıtı belirlenimcidir).
 *
 * Sınanan güvenceler: varsayılan (katı) kipin ve 4I-B nitelendirme yolunun değişmemesi; yalnızca iddia ekindeki tek tek
 * kayıt hatalarının taslağı düşürmemesi; yapı, paragraf kanıtı ve bölüm izni hatalarının iki kipte de reddedilmesi;
 * işaretli her kayıt için yönetici kararının (düzenleme ya da “İnceledim, kalsın”) onaydan önce zorunlu olması; kararın
 * inceleme sürümüne bağlanması; işaretlerin Word belgesine ve günlüğe ulaşmaması. Bütün veriler sentetiktir.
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
    { sira: 7, kod: CODES.CLAIM, neden: null, alan: 'paragraf', bolum: ctx.third, paragraf: null, alinti: 'dönemin değerlendirmesi' }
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

test('Bölüm kaynak izni kesin uygulanır, izinli gönderge yalnız aday olarak kalabilir', async () => {
  let includeReference = false;
  let recoverSection = false;
  let objective = false;
  const gateway = studioGateway(({ messages }) => {
    const draft = JSON.parse(writerResponseFor(messages));
    const lead = draft.bolumler[0];
    if (includeReference) lead.one_cikan_tespit.kanitlar.push('B1');
    draft.iddialar.push({
      bolum: recoverSection ? 'olmayan_bolum' : lead.kimlik,
      paragraf: 'one_cikan_tespit', alinti: 'en önemli tespiti', sinif: objective ? 'nesnel_olgu' : 'desteklenen_yorum', kanitlar: ['B1']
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
    recoverSection = false;
    const recovered = await generateWithAssignment('yonetici_degerlendirmesi');
    assert.deepEqual(recovered.sorunluIddialar[0].kanitAdaylari, ['B1']);
    assert.ok(recovered.kanitlar.some(({ kimlik }) => kimlik === 'B1'));
    assert.equal(recovered.bolumler[0].kanitlar.includes('B1'), false);
    assert.equal(recovered.iddialar.some(({ kanitlar }) => kanitlar.includes('B1')), false);
    const reloaded = await svc.readStudioDraft({ draftId: recovered.kimlik, deps: { ...deps, sourcesFlag: () => true } });
    assert.deepEqual(reloaded.sorunluIddialar[0].kanitAdaylari, ['B1']);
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

test('işaret-B3 düzenleme kararı: işaretli blok değişince kayıt kapanır; aynı bölümdeki başka blok değişince açık kalır', async () => {
  await withStudioStack({ gateway: flawedGateway() }, async ({ deps }) => {
    let view = await generate(deps);
    // Durum yanıtı belge taşımaz: her düzenleme güncel taslağı yeniden okuyarak yapılır.
    const editAndRead = async (mutate) => {
      await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: view.surum, belge: edited(view, mutate) } });
      view = await svc.readStudioDraft({ draftId: view.kimlik, deps });
      return view;
    };
    let current = await editAndRead((doc) => { doc.bolumler[0].bloklar[0].parcalar = [{ metin: 'Yönetici ilk paragrafı yeniden yazdı.' }]; });
    assert.equal(issueStates(current).S2, 'acik', 'işaretli olmayan paragraf değişti');
    assert.equal(issueStates(current).S3, 'acik', 'öne çıkan tespit değişmedi');
    current = await editAndRead((doc) => { doc.bolumler[0].bloklar[1].parcalar = [{ metin: 'Tedarik takvimine ilişkin bir sonraki inceleme ertelendi.' }]; });
    assert.equal(issueStates(current).S2, 'duzenlendi');
    assert.equal(issueStates(current).S3, 'acik', 'aynı bölümdeki öne çıkan tespit ayrı izlenir');
    await editAndRead((doc) => { doc.bolumler[0].one_cikan_tespit = 'Yöneticinin yazdığı tespit.'; });
    current = await editAndRead((doc) => { doc.bolumler[2].bloklar[0].parcalar = [{ metin: 'Faaliyet paragrafı yeniden yazıldı.' }]; });
    assert.deepEqual(issueStates(current), { S1: 'acik', S2: 'duzenlendi', S3: 'duzenlendi', S4: 'acik', S5: 'duzenlendi' });
    assert.equal(current.sorunluIddialar[1].paragrafMetni, SECOND, 'işaretin gösterdiği özgün paragraf metni korunur');
    // Özgün metne geri yükleme işareti yeniden açar.
    const restored = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: current.surum, geriYukle: 1 } });
    assert.deepEqual(issueStates(restored), { S1: 'acik', S2: 'acik', S3: 'acik', S4: 'acik', S5: 'acik' });
  });
});

test('işaret-B3b düzeltme ölçütü: biçim değişikliği kaydı kapatmaz; paragrafı belirsiz kayıt bölüm düzenlemesiyle kapanmaz', async () => {
  // Altıncı hatalı kayıt var olan bölümü, ama olmayan bir paragrafı gösterir: konum bölüm düzeyinde kalır (paragraf: null).
  const gateway = flawedGateway((draft) => {
    const [lead] = draft.bolumler;
    draft.iddialar.push({ bolum: lead.kimlik, paragraf: 99, alinti: 'tedarik takvimi ikinci kez', sinif: 'nesnel_olgu', kanitlar: [lead.paragraflar[0].kanitlar[0]] });
  });
  await withStudioStack({ gateway }, async ({ deps }) => {
    let view = await generate(deps);
    const editAndRead = async (mutate) => {
      await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: view.surum, belge: edited(view, mutate) } });
      view = await svc.readStudioDraft({ draftId: view.kimlik, deps });
      return view;
    };
    const s6 = view.sorunluIddialar.find((issue) => issue.kimlik === 'S6');
    assert.deepEqual({ bolum: s6.bolum, paragraf: s6.paragraf, durum: s6.durum }, { bolum: view.belge.bolumler[0].kimlik, paragraf: null, durum: 'acik' });
    // İşaretli paragraf kalın yapılır ve maddeye çevrilir: düz metni aynıdır, kayıt açık kalır.
    let current = await editAndRead((doc) => { doc.bolumler[0].bloklar[1] = { tur: 'madde', parcalar: [{ metin: SECOND, kalin: true }] }; });
    assert.equal(current.bolumler.find((section) => section.kimlik === current.belge.bolumler[0].kimlik).duzenlendi, true, 'bölüm düzenlenmiş sayılır');
    assert.equal(issueStates(current).S2, 'acik', 'yalnızca biçim değişti');
    assert.equal(issueStates(current).S6, 'acik', 'paragrafı belirsiz kayıt bölüm düzenlemesiyle kapanmaz');
    current = await editAndRead((doc) => { doc.bolumler[0].bloklar[0].parcalar = [{ metin: 'Yönetici ilk paragrafı yeniden yazdı.' }]; });
    assert.equal(issueStates(current).S6, 'acik');
    // Paragrafı belirsiz kayıt yalnızca yöneticinin açık kararıyla kapanır.
    const kept = await decide(deps, current, [{ kimlik: 'S6', korundu: true }]);
    assert.equal(issueStates(kept).S6, 'korundu');
  });
});

test('İşaret düz metin değişmeden biçim, sıralama, bölme veya birleştirmeyle kapanmaz', async () => {
  const original = 'Çalışma takvimi gözden geçirildi. Yeni dönem başlıyor.';
  const gateway = flawedGateway((draft) => {
    const [lead] = draft.bolumler;
    lead.paragraflar[1].metin = original;
    draft.iddialar[2] = { ...draft.iddialar[2], bolum: lead.kimlik, paragraf: 2, alinti: 'takvimi gözden geçirildi. Yeni', sinif: 'yanlış' };
  });
  await withStudioStack({ gateway }, async ({ deps }) => {
    const view = await generate(deps);
    let status = view;
    const saveLayout = async (blocks, locations) => {
      const belge = edited(view, (doc) => { doc.bolumler[0].bloklar = blocks; });
      status = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: status.surum, belge } });
      const issue = status.sorunluIddialar.find(({ kimlik }) => kimlik === 'S2');
      assert.equal(issue.durum, 'acik');
      assert.deepEqual(issue.guncelParagraflar, locations);
    };
    const [lead, marked] = view.belge.bolumler[0].bloklar;
    const paragraph = (metin) => ({ tur: 'paragraf', parcalar: [{ metin }] });
    await saveLayout([lead, { tur: 'madde', parcalar: [{ metin: 'C', kalin: true }, { metin: '\u0327alışma takvimi gözden geçirildi. Yeni dönem başlıyor.' }] }], [2]);
    await saveLayout([marked, lead], [1]);
    await saveLayout([lead, paragraph('Çalışma takvimi gözden geçirildi.'), paragraph('Yeni dönem başlıyor.')], [2, 3]);
    await saveLayout([lead, paragraph(`Yeni paragraf. ${original}`)], [2]);
    const reopened = await svc.readStudioDraft({ draftId: view.kimlik, deps });
    assert.deepEqual(reopened.sorunluIddialar.find(({ kimlik }) => kimlik === 'S2').guncelParagraflar, [2]);
  });
});

test('Paragraf bölününce değişmeyen alıntı yalnızca yeni konumunda işaretlenir', async () => {
  const alinti = 'Saha teslimatı onaylandı.';
  const gateway = flawedGateway((draft) => {
    const [lead] = draft.bolumler;
    lead.paragraflar[1].metin = `Toplantı tutanağı dağıtıldı. ${alinti}`;
    draft.iddialar[2] = { ...draft.iddialar[2], bolum: lead.kimlik, paragraf: 2, alinti, sinif: 'gecersiz' };
  });
  await withStudioStack({ gateway }, async ({ deps }) => {
    const view = await generate(deps);
    const belge = edited(view, ({ bolumler: [lead] }) => {
      lead.bloklar.splice(1, 1, ...['Toplantı tutanağı dağıtıldı.', alinti]
        .map((metin) => ({ tur: 'paragraf', parcalar: [{ metin }] })));
    });
    await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: view.surum, belge } });
    const saved = await svc.readStudioDraft({ draftId: view.kimlik, deps });
    const issue = saved.sorunluIddialar.find(({ kimlik }) => kimlik === 'S2');
    assert.equal(issue.durum, 'acik');
    assert.deepEqual(issue.guncelParagraflar, [3]);
  });
});

test('İşaret düzeltilince aynı metinli komşuya sıçramaz, yeri belirsizleşince açık kalır', async () => {
  const gateway = flawedGateway((draft) => {
    const [lead] = draft.bolumler;
    lead.paragraflar.push({ ...lead.paragraflar[1] });
    draft.iddialar[2] = { ...draft.iddialar[2], bolum: lead.kimlik, paragraf: 2, sinif: 'yanlış' };
  });
  await withStudioStack({ gateway }, async ({ deps }) => {
    const view = await generate(deps);
    const save = (surum, change) => svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum, belge: edited(view, (doc) => change(doc.bolumler[0].bloklar)) } });
    const show = (draft) => draft.sorunluIddialar.find(({ kimlik }) => kimlik === 'S2');
    assert.deepEqual(show(view).guncelParagraflar, [2]);
    const corrected = await save(view.surum, (blocks) => { blocks[1].parcalar = [{ metin: 'Tedarik toplantısı gelecek haftaya alındı.' }]; });
    assert.equal(show(corrected).durum, 'duzenlendi');
    assert.equal(show(corrected).guncelParagraflar, null);
    const ambiguous = await save(corrected.surum, (blocks) => blocks.pop());
    assert.equal(show(ambiguous).durum, 'acik');
    assert.equal(show(ambiguous).guncelParagraflar, null);
  });
});

test('Öne çıkan tespitte yalnız değiştirilen ifade işareti kapanır', async () => {
  const gateway = flawedGateway((draft) => {
    const [lead] = draft.bolumler;
    lead.one_cikan_tespit.metin = 'Kuzey teslimatı tamamlandı. Bütçe incelemesi sürüyor.';
    draft.iddialar[3].alinti = 'Kuzey teslimatı tamamlandı';
    draft.iddialar.push({ ...draft.iddialar[3], alinti: 'Bütçe incelemesi sürüyor' });
  });
  await withStudioStack({ gateway }, async ({ deps }) => {
    const view = await generate(deps);
    const belge = edited(view, (doc) => { doc.bolumler[0].one_cikan_tespit = 'Kuzey teslimatı ertelendi. Bütçe incelemesi sürüyor.'; });
    const status = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: view.surum, belge } });
    assert.equal(issueStates(status).S3, 'duzenlendi');
    assert.equal(issueStates(status).S6, 'acik');
  });
});

test('Değişmeden başka bölüme veya öne çıkan tespite taşınan ifade açık kalır', async () => {
  await withStudioStack({ gateway: flawedGateway() }, async ({ deps }) => {
    const view = await generate(deps);
    const issueOf = (draft, id) => draft.sorunluIddialar.find(({ kimlik }) => kimlik === id);
    const paragraph = (metin) => ({ tur: 'paragraf', parcalar: [{ metin }] });
    let surum = view.surum;

    const scenarios = [
      ['S2', [2], false, (lead, destination) => {
        destination.bloklar.push(lead.bloklar.pop());
      }],
      ['S2', [2, 3], false, (lead, destination) => {
        lead.bloklar.pop();
        destination.bloklar.push(paragraph('Kuzey hattında tedarik takvimi'), paragraph('ikinci kez gözden geçirildi.'));
      }],
      ['S2', null, true, (lead) => {
        lead.bloklar.pop();
        lead.one_cikan_tespit = SECOND;
      }],
      ['S3', [2], false, (lead, destination) => {
        destination.bloklar.push(paragraph(lead.one_cikan_tespit));
        lead.one_cikan_tespit = 'Gözden geçirme takvimi duyuruldu.';
      }]
    ];

    for (const [id, positions, highlight, move] of scenarios) {
      const belge = edited(view, ({ bolumler }) => move(bolumler[0], bolumler[1]));
      const status = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum, belge } });
      surum = status.surum;
      assert.equal(issueOf(status, id).durum, 'acik');
      assert.deepEqual(issueOf(status, id).guncelParagraflar, positions);
      assert.equal(issueOf(status, id).guncelBolum, highlight ? undefined : view.belge.bolumler[1].kimlik);
      assert.equal(Boolean(issueOf(status, id).guncelTespit), highlight);
      const reopened = await svc.readStudioDraft({ draftId: view.kimlik, deps });
      assert.equal(issueOf(reopened, id).durum, 'acik');
    }
    const moved = await svc.readStudioDraft({ draftId: view.kimlik, deps });
    const handled = await decide(deps, moved, moved.sorunluIddialar.filter(({ kimlik }) => kimlik !== 'S3')
      .map(({ kimlik }) => ({ kimlik, korundu: true })));
    const reviewed = await reviewAll(deps, handled, moved);
    await rejects(approve(deps, reviewed), 'STUDIO_CLAIMS_UNRESOLVED',
      (error) => assert.deepEqual(error.details.sorunlar, ['S3']));
  });
});

test('Başka bölümde zaten bulunan aynı alıntı düzeltilen işareti açık tutmaz', async () => {
  const gateway = flawedGateway((draft) => {
    const [lead, other] = draft.bolumler;
    other.paragraflar.push({ ...lead.paragraflar[1], kanitlar: other.paragraflar[0].kanitlar });
    draft.iddialar[2] = { ...draft.iddialar[2], bolum: lead.kimlik, paragraf: 2, sinif: 'yanlış' };
  });
  await withStudioStack({ gateway }, async ({ deps }) => {
    const view = await generate(deps);
    const belge = edited(view, (doc) => {
      doc.bolumler[0].bloklar[1].parcalar = [{ metin: 'Yönetici ikinci paragraftaki tespiti düzeltti.' }];
    });
    const status = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: view.surum, belge } });
    assert.equal(issueStates(status).S2, 'duzenlendi');
    const moved = edited(view, (doc) => {
      doc.bolumler[1].bloklar.push(doc.bolumler[0].bloklar.pop());
    });
    const movedStatus = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: status.surum, belge: moved } });
    assert.equal(issueStates(movedStatus).S2, 'acik');
  });
});

test('Mevcut bir alıntının çevresi değiştiğinde, yalnız taşınan ifade yeniden incelenir', async () => {
  const gateway = flawedGateway((draft) => {
    const [lead, other] = draft.bolumler;
    lead.paragraflar[1].metin = 'Bakım ekibi 12 işi kapattı ve görevi teslim etti.';
    other.paragraflar[0].metin = 'Destek ekibi 12 işi arşivledi.';
    draft.iddialar[2] = { ...draft.iddialar[2], bolum: lead.kimlik, paragraf: 2, alinti: '12 işi', sinif: 'gecersiz' };
  });
  await withStudioStack({ gateway }, async ({ deps }) => {
    const view = await generate(deps);
    let surum = view.surum;
    for (const [metin, beklenen] of [
      ['Destek ekibi 12 işi cuma günü arşivledi.', 'duzenlendi'],
      ['Destek ekibi 12 işi kapattı ve görevi teslim etti.', 'duzenlendi'],
      ['Bakım ekibi 12 işi cuma günü kapattı ve görevi teslim etti.', 'acik']
    ]) {
      const belge = edited(view, ({ bolumler: [lead, other] }) => {
        lead.bloklar[1].parcalar = [{ metin: 'Bakım ekibi 8 işi kapattı.' }];
        other.bloklar[0].parcalar = [{ metin }];
      });
      const result = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum, belge } });
      surum = result.surum;
      const saved = await svc.readStudioDraft({ draftId: view.kimlik, deps });
      assert.equal(issueStates(saved).S2, beklenen);
    }
  });
});

test('Bölümler arası iddia takibi değişmeyen gömülü alıntıyı yeni paragraf başından ayırır', async () => {
  const alinti = 'Kesin kabul tamamlandı.';
  const gateway = flawedGateway((draft) => {
    const [lead, other, summary] = draft.bolumler;
    lead.paragraflar[1].metin = alinti;
    other.paragraflar[0].metin = `Ek dosyada “${alinti}” ifadesi kopya olarak duruyor.`;
    summary.paragraflar[0].metin = `${alinti} Bu ifade henüz doğrulanmadı.`;
    draft.iddialar[2] = { ...draft.iddialar[2], bolum: lead.kimlik, paragraf: 2, alinti, sinif: 'gecersiz' };
  });
  await withStudioStack({ gateway }, async ({ deps }) => {
    const view = await generate(deps);
    const belge = edited(view, ({ bolumler: [lead, other] }) => {
      lead.bloklar[1].parcalar = [{ metin: 'Kesin kabul henüz tamamlanmadı.' }];
      other.bloklar[0].parcalar = [{ metin: `Ek dosyada “${alinti}” ifadesi arşiv alıntısı olarak duruyor.` }];
    });
    const editedStatus = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: view.surum, belge } });
    assert.equal(issueStates(editedStatus).S2, 'duzenlendi');
    belge.bolumler[2].bloklar[0].parcalar = [{ metin: `${alinti} Ödeme emri hazır.` }];
    const ambiguous = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: editedStatus.surum, belge } });
    assert.equal(issueStates(ambiguous).S2, 'acik');
  });
});

test('Başta taşınan alıntının yeni konumu önceden var olan alıntıya karışmaz', async () => {
  const alinti = 'Tedarik gecikti.';
  const eski = alinti + ' Depo kapalıydı.';
  const tasinan = alinti + ' Bu nedenle saha planı haftaya alındı.';
  const gateway = flawedGateway((draft) => {
    const [lead, other] = draft.bolumler;
    lead.paragraflar[1].metin = alinti + ' Saha planı haftaya alındı.';
    other.paragraflar[0].metin = eski;
    draft.iddialar[2] = { ...draft.iddialar[2], bolum: lead.kimlik, paragraf: 2, alinti, sinif: 'gecersiz' };
  });
  await withStudioStack({ gateway }, async ({ deps }) => {
    const view = await generate(deps);
    let surum = view.surum;
    for (const [paragraflar, durum, hedef] of [
      [[eski], 'duzenlendi', null],
      [[tasinan], 'acik', [1]],
      [[tasinan, eski], 'acik', [1]],
      [[eski, tasinan], 'acik', [2]]
    ]) {
      const belge = edited(view, ({ bolumler: [lead, other] }) => {
        lead.bloklar[1].parcalar = [{ metin: 'Tedarik süresi yeniden planlandı.' }];
        other.bloklar = paragraflar.map((metin) => ({ tur: 'paragraf', parcalar: [{ metin }] }));
      });
      const result = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum, belge } });
      surum = result.surum;
      const issue = result.sorunluIddialar.find(({ kimlik }) => kimlik === 'S2');
      assert.equal(issue.durum, durum);
      assert.deepEqual(issue.guncelParagraflar, hedef);
    }
  });
});

test('Öne çıkan tespitte alıntının sayısal öneki korunur ve nicelik değişince yeniden değerlendirilir', async () => {
  const gateway = flawedGateway((draft) => {
    const [lead] = draft.bolumler;
    lead.one_cikan_tespit.metin = 'Oran %12 artış gösterdi.';
    draft.iddialar[3] = { ...draft.iddialar[3], alinti: '12 artış' };
  });
  await withStudioStack({ gateway }, async ({ deps }) => {
    const view = await generate(deps);
    let surum = view.surum;
    for (const [metin, durum] of [['Oran % 12 artış gösterdi.', 'acik'], ['Oran %12 artış kaydetti.', 'acik'], ['Oran %11 artış gösterdi.', 'duzenlendi']]) {
      const belge = edited(view, ({ bolumler: [lead] }) => { lead.one_cikan_tespit = metin; });
      const result = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum, belge } });
      surum = result.surum;
      assert.equal(issueStates(result).S3, durum);
    }
  });
});

test('Alıntı, aynı ifadeyi zaten içeren komşu paragrafa eklenirse işaret açık kalır', async () => {
  const alinti = 'Bütçe onaylandı.';
  const gateway = flawedGateway((draft) => {
    const [lead] = draft.bolumler;
    lead.paragraflar[0].metin = `İlk çalışmada ${alinti}`;
    lead.paragraflar[1].metin = `${alinti} Takvim hazır.`;
    draft.iddialar[2] = { ...draft.iddialar[2], bolum: lead.kimlik, paragraf: 2, alinti, sinif: 'gecersiz' };
  });
  await withStudioStack({ gateway }, async ({ deps }) => {
    const view = await generate(deps);
    const belge = edited(view, ({ bolumler: [lead] }) => {
      lead.bloklar[0].parcalar[0].metin += ` İkinci çalışmada ${alinti}`;
      lead.bloklar[1].parcalar[0].metin = 'Takvim hazır.';
    });
    const result = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: view.surum, belge } });
    const issue = result.sorunluIddialar.find(({ kimlik }) => kimlik === 'S2');
    assert.equal(issue.durum, 'acik');
    assert.deepEqual(issue.guncelParagraflar, [1]);
  });
});

test('Özdeş komşular ile karışık paragraf sınırları ve sigma işareti kapatmaz', async () => {
  const quote = 'ΑΣΒ, bütçe onaylandı.';
  const gateway = flawedGateway((draft) => {
    const [lead] = draft.bolumler;
    const { kanitlar } = lead.paragraflar[1];
    lead.paragraflar.push(...['ΑΣ', 'Β,', 'büt', 'çe onaylandı.'].map((metin) => ({ metin, kanitlar })));
    lead.paragraflar[1].metin = quote;
    draft.iddialar[2] = { ...draft.iddialar[2], bolum: lead.kimlik, paragraf: 2, alinti: quote, sinif: 'yanlış' };
  });
  await withStudioStack({ gateway }, async ({ deps }) => {
    const view = await generate(deps);
    const belge = edited(view, (doc) => {
      const blocks = doc.bolumler[0].bloklar;
      blocks.splice(1, 1, ...structuredClone(blocks.slice(2)));
    });
    const status = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: view.surum, belge } });
    const issue = status.sorunluIddialar.find(({ kimlik }) => kimlik === 'S2');
    assert.equal(issue.durum, 'acik');
    assert.equal(issue.guncelParagraflar, null);
  });
});

test('Taşınan ifade yeniden karar ister ve başka bir sayının içinde eşleşmez', async () => {
  const quote = '10 iş';
  const gateway = flawedGateway((draft) => {
    const [lead, second] = draft.bolumler;
    lead.paragraflar[1].metin = 'Bu dönemde 10 iş tamamlandı.';
    second.paragraflar[0].metin = 'Tedarikte 10 iş planlandı.';
    draft.iddialar[2] = { ...draft.iddialar[2], bolum: lead.kimlik, paragraf: 2, alinti: quote, sinif: 'yanlış' };
  });
  await withStudioStack({ gateway }, async ({ deps }) => {
    const view = await generate(deps);
    const chosen = await decide(deps, view, view.sorunluIddialar.map(({ kimlik }) => ({ kimlik, korundu: true })));
    const save = (previous, metin) => svc.saveStudioDraft({
      draftId: view.kimlik, deps, body: { surum: previous.surum, belge: edited(view, ({ bolumler: [lead, other] }) => {
        lead.bloklar[1].parcalar = [{ metin: 'Bu dönemde 8 iş tamamlandı.' }];
        other.bloklar[0].parcalar = [{ metin }];
      }) }
    });
    const corrected = await save(chosen, 'Tedarikte 110 iş planlandı.');
    assert.equal(issueStates(corrected).S2, 'duzenlendi');
    const moved = await save(corrected, 'Bu dönemde 10 iş tamamlandı.');
    assert.equal(issueStates(moved).S2, 'acik');
    await rejects(decide(deps, { ...moved, incelemeSurumu: chosen.incelemeSurumu }, [{ kimlik: 'S2', korundu: true }]), 'STUDIO_VERSION_CONFLICT');
    const renewed = await decide(deps, moved, [{ kimlik: 'S2', korundu: true }]);
    assert.equal(issueStates(renewed).S2, 'korundu');
  });
});

test('Alıntısı metinde bulunamayan işaret ilgisiz düzenlemeyle kapanmaz', async () => {
  const gateway = flawedGateway((draft) => {
    draft.iddialar.push({ ...draft.iddialar[0], alinti: 'raporda hiç geçmeyen farklı ifade', sinif: 'yanlış' });
  });
  await withStudioStack({ gateway }, async ({ deps }) => {
    const view = await generate(deps);
    const belge = edited(view, (doc) => {
      const run = doc.bolumler[0].bloklar[0].parcalar[0];
      run.metin += ' Yeni dönemin takvimi oluşturuldu.';
    });
    const status = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: view.surum, belge } });
    assert.equal(issueStates(status).S6, 'acik');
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
    assert.deepEqual(status.sorunluIddialar[1], { kimlik: 'S2', durum: 'acik', guncelParagraflar: [2] });
    const decided = await decide(deps, status, [{ kimlik: 'S2', korundu: true }]);
    assert.deepEqual(Object.keys(decided.sorunluIddialar[1]).sort(), ['durum', 'guncelParagraflar', 'kimlik', 'korunmaAni']);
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

test('işaret-B4 “İnceledim, kalsın”: karar inceleme sürümüne bağlıdır; geçersiz, yinelenen ve bilinmeyen karar reddedilir', async () => {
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

test('işaret-B11 düzenleyici: işaret yalnızca görünüm süslemesidir; belgeye ve geri alma geçmişine yazılmaz, metin değişince düşer', async () => {
  const { JSDOM } = await import('jsdom');
  const editorModule = await import('../src/features/ai/reports/executive/richTextEditor.js');
  const { window } = new JSDOM('<div id="editor" style="white-space: pre-wrap"></div>');
  globalThis.window = window;
  globalThis.document = window.document;
  globalThis.getComputedStyle = window.getComputedStyle.bind(window);
  let view;
  try {
    const blocks = [
      { tur: 'paragraf', parcalar: [{ metin: 'Birinci paragraf.' }] },
      { tur: 'paragraf', parcalar: [{ metin: SECOND }] },
      { tur: 'paragraf', parcalar: [{ metin: SECOND }] }
    ];
    view = editorModule.createSectionEditor(window.document.querySelector('#editor'), { blocks, label: 'Rapor', editable: () => true });
    const before = JSON.stringify(editorModule.blocksFromDoc(view.state.doc));
    const flagged = () => [...window.document.querySelectorAll('.ers-claim-flag')].map((node) => [node.textContent, node.className, node.dataset.ersSorun]);
    const phrases = () => [...window.document.querySelectorAll('.ers-claim-phrase')].map((node) => [node.textContent, node.className, node.dataset.ersSorunHedef]);
    // Alıntı verilmezse (ya da bulunamazsa) paragrafın tamamı işaretlenir ve kartın hedefi paragraftır.
    const location = { paragraf: 2, tekrarSayisi: 2, tekrarSirasi: 0 };
    editorModule.setFlaggedBlocks(view, [{ kimlik: 'S2', metin: SECOND, durum: 'acik', ...location }]);
    assert.deepEqual(flagged(), [[SECOND, 'ers-claim-flag is-acik is-whole', 'S2']], 'kayıt belirlenen tekrar sırasındaki bloğu işaretler');
    assert.equal(window.document.querySelector('.ers-claim-flag').dataset.ersSorunHedef, 'S2');
    assert.equal(view.dom.children[1].dataset.ersSorunHedef, 'S2');
    assert.equal(view.dom.children[2].dataset.ersSorunHedef, undefined);
    assert.equal(JSON.stringify(editorModule.blocksFromDoc(view.state.doc)), before, 'belge değişmez');
    assert.deepEqual(editorModule.historyDepth(view.state), { undo: 0, redo: 0 }, 'geri alma geçmişine girmez');
    // Alıntı Türkçe büyük/küçük harf duyarsız bulunur: yalnızca ifadenin altı çizilir, açıklama ekran okuyucuya bağlanır.
    editorModule.setFlaggedBlocks(view, [{ kimlik: 'S2', metin: SECOND, alinti: 'TEDARİK TAKVİMİ', durum: 'korundu', aciklama: 'Sabit açıklama.', ...location }]);
    assert.deepEqual(flagged(), [[SECOND, 'ers-claim-flag is-korundu', 'S2']]);
    assert.deepEqual(phrases(), [['tedarik takvimi', 'ers-claim-phrase is-korundu', 'S2']]);
    assert.equal(window.document.querySelector('.ers-claim-phrase').getAttribute('aria-description'), 'Sabit açıklama.');
    assert.deepEqual(editorModule.claimPhraseRange(SECOND, 'İKİNCİ KEZ'), { from: SECOND.indexOf('ikinci kez'), to: SECOND.indexOf('ikinci kez') + 'ikinci kez'.length });
    assert.equal(editorModule.claimPhraseRange(SECOND, 'bulunmayan ifade'), null);
    assert.equal(editorModule.claimPhraseRange(SECOND, null), null);
    assert.equal(editorModule.claimPhraseRange('İlk tedarik takvimi ve ikinci tedarik takvimi.', 'tedarik takvimi'), null);
    // Sunucudan yeniden yüklenen belge işareti korur.
    editorModule.replaceEditorBlocks(view, blocks, { fromServer: true });
    assert.equal(flagged().length, 1);
    assert.equal(phrases().length, 1);
    // Yönetici işaretli paragrafı değiştirince işaret aynı metni taşıyan diğer bloğa taşınmaz.
    const changed = blocks.map((block, index) => (index === 1 ? { tur: 'paragraf', parcalar: [{ metin: 'Yönetici paragrafı yeniden yazdı.' }] } : block));
    editorModule.replaceEditorBlocks(view, changed);
    assert.deepEqual(flagged(), []);
    assert.deepEqual(phrases(), []);
    editorModule.setFlaggedBlocks(view, []);
    assert.deepEqual(flagged(), []);
    editorModule.replaceEditorBlocks(view, [blocks[1], blocks[0], blocks[2]], { fromServer: true });
    editorModule.setFlaggedBlocks(view, [{ kimlik: 'S2', metin: SECOND, durum: 'acik', paragraf: 3, tekrarSayisi: 2, tekrarSirasi: 1 }]);
    assert.equal(view.dom.children[2].dataset.ersSorun, 'S2');
    const { TextSelection } = await import('prosemirror-state');
    const { undo } = await import('prosemirror-history');
    const lastPosition = view.state.doc.content.size - view.state.doc.lastChild.nodeSize;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, lastPosition + 1)));
    assert.equal(editorModule.toggleListCommand('madde')(view.state, view.dispatch), true);
    assert.equal(view.dom.querySelector('li p')?.dataset.ersSorun, 'S2');
    assert.equal(undo(view.state, view.dispatch), true);
    assert.equal(view.dom.children[2].dataset.ersSorun, 'S2');
    view.dispatch(view.state.tr.delete(lastPosition, view.state.doc.content.size));
    assert.deepEqual(flagged(), []);
    assert.equal(undo(view.state, view.dispatch), true);
    assert.equal(view.dom.children[2].dataset.ersSorun, 'S2');
    const moved = view.state.doc.lastChild;
    const end = view.state.doc.content.size;
    view.dispatch(view.state.tr.delete(end - moved.nodeSize, end).insert(0, moved));
    assert.deepEqual(flagged(), [], 'Kesilip yapıştırılan tekrar başka bir paragrafı işaretlemez.');
  } finally {
    view?.destroy();
    window.close();
    delete globalThis.getComputedStyle;
    delete globalThis.window;
    delete globalThis.document;
  }
});

test('işaret-B12 düzenleyici: aynı metinli bloklarda kaydın paragrafı esas alınır; aynı paragraftaki her kaydın ayrı hedefi olur', async () => {
  const { JSDOM } = await import('jsdom');
  const editorModule = await import('../src/features/ai/reports/executive/richTextEditor.js');
  // Bildirilen paragraf yoksa yalnız tekil metin yeni konuma taşınır.
  const placed = (texts, flags) => [...editorModule.claimFlagsByBlock(texts, flags)].map(([index, group]) => [index, group.map((flag) => flag.kimlik)]);
  assert.deepEqual(placed(['a', 'b', 'a'], [{ kimlik: 'S1', metin: 'a', paragraf: 3 }]), [[2, ['S1']]]);
  assert.deepEqual(placed(['a', 'b', 'c'], [{ kimlik: 'S1', metin: 'a', paragraf: 3 }]), [[0, ['S1']]]);
  assert.deepEqual(placed(['a', 'a', 'b'], [{ kimlik: 'S1', metin: 'a', paragraf: 3 }]), []);
  assert.deepEqual(placed([null, 'a'], [{ kimlik: 'S1', metin: 'a', paragraf: 1 }]), [[1, ['S1']]]);
  assert.deepEqual(placed(['a'], [{ kimlik: 'S1', metin: 'a' }, { kimlik: 'S2', metin: 'a' }, { kimlik: 'S3', metin: '' }]), [[0, ['S1', 'S2']]]);

  const { window } = new JSDOM('<div id="editor" style="white-space: pre-wrap"></div>');
  globalThis.window = window;
  globalThis.document = window.document;
  globalThis.getComputedStyle = window.getComputedStyle.bind(window);
  let view;
  try {
    const blocks = [
      { tur: 'paragraf', parcalar: [{ metin: 'Birinci paragraf.' }] },
      { tur: 'paragraf', parcalar: [{ metin: SECOND }] },
      { tur: 'paragraf', parcalar: [{ metin: SECOND }] }
    ];
    view = editorModule.createSectionEditor(window.document.querySelector('#editor'), { blocks, label: 'Rapor', editable: () => true });
    editorModule.setFlaggedBlocks(view, [
      { kimlik: 'S1', metin: SECOND, paragraf: 3, alinti: 'tedarik takvimi', durum: 'acik' },
      { kimlik: 'S2', metin: SECOND, paragraf: 3, alinti: 'ikinci kez', durum: 'acik' },
      { kimlik: 'S3', metin: SECOND, paragraf: 3, durum: 'korundu' },
      { kimlik: 'S4', metin: SECOND, paragraf: 3, durum: 'acik' }
    ]);
    const paragraphs = [...window.document.querySelectorAll('#editor p')];
    assert.equal(paragraphs[1].className, '', 'aynı metinli önceki paragraf işaretlenmez');
    assert.equal(paragraphs[2].dataset.ersSorun, 'S1 S2 S3 S4');
    assert.equal(paragraphs[2].className, 'ers-claim-flag is-korundu is-whole');
    const targets = (id) => [...window.document.querySelectorAll(`[data-ers-sorun-hedef="${id}"]`)];
    assert.equal(targets('S1').map((node) => node.textContent).join(''), 'tedarik takvimi');
    assert.equal(targets('S2').map((node) => node.textContent).join(''), 'ikinci kez');
    assert.deepEqual(targets('S3'), [paragraphs[2]], 'alıntısız ilk kayıt paragrafın kendisini hedefler');
    assert.equal(targets('S4').map((node) => node.textContent).join(''), SECOND, 'sonraki alıntısız kayıt bütün metni kapsayan ayrı hedef alır');
    assert.ok(targets('S4').every((node) => node.tagName === 'SPAN' && node !== paragraphs[2]));
    assert.ok(targets('S4').every((node) => node.classList.contains('is-acik')), 'Açık alıntı kendi görünümünü korur.');
  } finally {
    view?.destroy();
    window.close();
    delete globalThis.getComputedStyle;
    delete globalThis.window;
    delete globalThis.document;
  }
});

test('Bilinmeyen bölüm yalnız tam sözcükten çıkarılır ve sigma biçimi konumu değiştirmez', () => {
  const ctx = setup();
  const draft = draftObject(ctx.writerPlan);
  draft.bolumler[0].paragraflar[1].metin = 'ΑΣ projesinde 110 iş planlanıyor.';
  const claim = { ...draft.iddialar[0], bolum: 'olmayan_bolum', sinif: 'gecersiz' };
  draft.iddialar.push({ ...claim, alinti: 'ΑΣ' }, { ...claim, alinti: '10 iş' }, { ...claim, alinti: 'plan' });
  const { flagged } = parseFlagged(JSON.stringify(draft), { plan: ctx.writerPlan, evidencePackage: ctx.pkg });
  assert.deepEqual(flagged.map(({ bolum, paragraf }) => [bolum, paragraf]), [[ctx.first, 2], [null, null], [null, null]]);
});

test('Kanıt kimliğinin biçim hatası ile bilinmeyen kimlik ayrı açıklanır', () => {
  const ctx = setup();
  const draft = draftObject(ctx.writerPlan);
  draft.iddialar.push({ ...draft.iddialar[0], kanitlar: [42] }, { ...draft.iddialar[0], kanitlar: ['E9999'] });
  const { flagged } = parseFlagged(JSON.stringify(draft), { plan: ctx.writerPlan, evidencePackage: ctx.pkg });
  assert.match(reportClaimIssueText(flagged[0]), /geçersiz biçimde/u);
  assert.match(reportClaimIssueText(flagged[1]), /paketinde olmayan/u);
});

test('İddia işareti biçimsel eşdeğerlikte açık kalır, sayı ya da sözcük değişince kapanır', async () => {
  const cases = [
    { metin: "Ankara'da 12 başvuru onaylandı.", alinti: "Ankara'da 12 başvuru", esit: [[ 'paragraf', 'Ankara’da 12 başvuru onaylandı.' ]], farkli: 'Ankara’da 8 başvuru onaylandı.' },
    { metin: 'J\u030Cira takvimi onaylandı.', alinti: 'J\u030Cira takvimi', esit: [['paragraf', 'ǰira takvimi onaylandı.']], farkli: 'Tedarik takvimi onaylandı.' },
    { metin: 'Bütçe açıklaması hazırlandı.', alinti: 'açıklaması', esit: [['numara', 'Bütçe açıkla'], ['paragraf', ''], ['numara', 'ması hazırlandı.']], farkli: 'Bütçe incelemesi hazırlandı.' },
    { metin: '1. Hazırlık tamamlandı.', alinti: '1. Hazırlık tamamlandı.', esit: [['numara', 'Hazırlık tamamlandı.']], farkli: '1. Hazırlık sürüyor.' },
    { metin: '• Bakım tamamlandı.', alinti: '• Bakım tamamlandı.', esit: [['madde', 'Bakım tamamlandı.']], farkli: '• Bakım sürüyor.' },
    { metin: 'Ekip 12 KAYIT oluşturdu.', alinti: '12 KAYIT', esit: [['paragraf', 'Ekip 12 kayıt oluşturdu.']], farkli: 'Ekip 13 kayıt oluşturdu.' },
    { metin: 'Toplam 1.234 görev tamamlandı.', alinti: '1.234 görev', esit: [['paragraf', 'Toplam 1.'], ['paragraf', '234 görev tamamlandı.']], farkli: 'Toplam 1235 görev tamamlandı.' },
    { metin: 'Toplam 1 234 görev tamamlandı.', alinti: '1 234 görev', esit: [['paragraf', 'Toplam 1'], ['paragraf', '234 görev tamamlandı.']], farkli: 'Toplam 1235 görev tamamlandı.' },
    { metin: 'Toplam 05 görev tamamlandı.', alinti: '05 görev', esit: [['paragraf', 'Toplam 5 görev tamamlandı.']], farkli: 'Toplam 15 görev tamamlandı.' },
    { metin: 'Oran 12,5 % düzeyinde kaldı.', alinti: '12,5 %', esit: [['paragraf', 'Oran %12,5 düzeyinde kaldı.']], farkli: 'Oran %15,5 düzeyinde kaldı.' },
    { metin: 'Alan 12 ㎡ olarak ölçüldü.', alinti: '12 ㎡', esit: [['paragraf', 'Alan 12 m^2 olarak ölçüldü.']], farkli: 'Alan 12 m³ olarak ölçüldü.' },
    { metin: 'Güç 50 MW oldu.', alinti: '50 MW', esit: [['paragraf', 'Güç 50MW oldu.']], farkli: 'Güç 50 mW oldu.' },
    { metin: 'Güç 50 MW oldu.', alinti: '50 MW', esit: [['paragraf', 'Güç 50'], ['paragraf', 'MW oldu.']], farkli: 'Güç 50 mW oldu.' },
    { metin: 'Kod BT1.200 olarak yazıldı.', alinti: 'BT1.200', farkli: 'Kod BT1200 olarak yazıldı.' },
    { metin: 'Teslimat 8–10 Aralık tarihlerinde yapıldı.', alinti: '8–10 Aralık', esit: [['paragraf', 'Teslimat 8-10 Aralık tarihlerinde yapıldı.']], farkli: 'Teslimat 8–11 Aralık tarihlerinde yapıldı.' },
    { metin: 'Durum “Kapanış bekliyor” olarak bildirildi.', alinti: '“Kapanış bekliyor”', esit: [['paragraf', 'Durum "Kapanış bekliyor" olarak bildirildi.']], farkli: 'Durum “Kapanış onaylandı” olarak bildirildi.' },
    { metin: 'Bu dönemde 8 iş tamamlandı.', alinti: '8 iş', farkli: 'Bu dönemde 6–8 iş tamamlandı.' },
    { metin: 'Bu dönemde 8 iş tamamlandı.', alinti: '8', farkli: 'Bu dönemde 8–10 iş tamamlandı.' },
    { metin: 'Aktarım 100 MB/sn oldu.', alinti: '100 MB/sn', farkli: 'Aktarım 100 Mb/sn oldu.' },
    { metin: 'Toplam 1\u202f200 kayıt işlendi.', alinti: '1\u202f200 kayıt', esit: [['paragraf', 'Toplam 1\u2009200 kayıt işlendi.']], farkli: 'Toplam 1\u2009300 kayıt işlendi.' },
    { metin: 'Programda 6 ay öngörüldü.', alinti: '6 ay', farkli: 'Programda 6 ayrı aşama öngörüldü.' },
    { metin: 'Programda 6 saat öngörüldü.', alinti: '6 saat', farkli: 'Programda 1,6 saat öngörüldü.' },
    { metin: 'Bu dönemde 200 kayıt işlendi.', alinti: '200 kayıt', farkli: 'Bu dönemde 1\u2009200 kayıt işlendi.' },
    { metin: 'Fark 6 milyon TL olarak kaydedildi.', alinti: '6 milyon TL', farkli: 'Fark − 6 milyon TL olarak kaydedildi.' },
    { metin: 'Toplam tüketim 50 kWh olarak kaydedildi.', alinti: '50 kWh', farkli: 'Alan başına tüketim 50 kWh/m² olarak kaydedildi.' },
    { metin: 'Aktarım hızı 100 MB/s olarak kaydedildi.', alinti: '100 MB/s', esit: [['paragraf', 'Aktarım hızı 100'], ['paragraf', 'MB/s olarak kaydedildi.']], farkli: 'Aktarım hızı 100 Mb/s olarak kaydedildi.' },
    { metin: 'İşlem başına gider 2,5 TL olarak kaydedildi.', alinti: '2,5 TL', esit: [['paragraf', 'İşlem başına gider 2,50 TL olarak kaydedildi.']], farkli: 'İşlem başına gider 2,55 TL olarak kaydedildi.' },
    { metin: 'Bakım için 2 saat ayrıldı.', alinti: '2 saat', farkli: 'Bakım için 1/2 saat ayrıldı.' },
    { metin: 'Kayda 1\u00a0200 iş eklendi.', alinti: '1\u00a0200 iş', esit: [['paragraf', 'Kayda 1 200 iş eklendi.']], farkli: 'Kayda 1 300 iş eklendi.' },
    { metin: 'Fark −10 milyon TL olarak kaydedildi.', alinti: '−10 milyon TL', esit: [['paragraf', 'Fark -10 milyon TL olarak kaydedildi.']], farkli: 'Fark 10 milyon TL olarak kaydedildi.' },
    { metin: 'Oran %5 oldu.', alinti: '%5', esit: [['paragraf', 'Oran % 5 oldu.']], farkli: 'Oran %6 oldu.' },
    { metin: 'Aktarım 10 kg/m² oldu.', alinti: '10 kg/m²', farkli: 'Aktarım 10 kg/m²/s oldu.' },
    { metin: 'Güç 50 MW olarak ölçüldü.', alinti: '50 MW', farkli: 'Güç 50 mW olarak ölçüldü.' },
    { metin: 'Tutar 1,50 milyon TL olarak yazıldı.', alinti: '1,50 milyon TL',
      esit: [['paragraf', 'Tutar 1,'], ['paragraf', '50 milyon TL olarak yazıldı.']], farkli: 'Tutar 1,60 milyon TL olarak yazıldı.' },
    { metin: 'Bakım ekibi 112 işi tamamladı.', alinti: '12 işi', esit: [['paragraf', 'Bakım ekibi 112 işi bitirdi.']],
      farkli: 'Bakım ekibi 8 işi tamamladı.' },
  ];
  for (const { metin, alinti, esit, farkli } of cases) {
    const gateway = flawedGateway((draft) => {
      const [section] = draft.bolumler;
      section.paragraflar[1].metin = metin;
      draft.iddialar[2] = { ...draft.iddialar[2], bolum: section.kimlik, paragraf: 2, alinti, sinif: 'gecersiz' };
    });
    await withStudioStack({ gateway }, async ({ deps }) => {
      const view = await generate(deps);
      let surum = view.surum;
      const save = async (bloklar) => {
        const belge = edited(view, ({ bolumler }) => {
          bolumler[0].bloklar.splice(1, 1, ...bloklar.map(([tur, metin]) => ({ tur, parcalar: metin ? [{ metin }] : [] })));
        });
        const status = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum, belge } });
        surum = status.surum;
        return issueStates(status).S2;
      };
      if (esit) assert.equal(await save(esit), 'acik', metin);
      assert.equal(await save([['paragraf', farkli]]), 'duzenlendi', farkli);
    });
  }
  const { claimPhraseRange, findTextMatches } = await import('../src/features/ai/reports/executive/studioTextSearch.js');
  assert.equal(claimPhraseRange('110 iş tamamlandı.', '10 iş'), null);
  assert.deepEqual(claimPhraseRange('Aktarım 100 MB/s oldu.', 'MB/s'), { from: 12, to: 16 });
  assert.equal(claimPhraseRange('a𐐨b 𐐨', '𐐨')?.from, 5);
  assert.equal(claimPhraseRange('Aktarım 100 Mb/s oldu.', 'MB/s'), null);
  assert.deepEqual(claimPhraseRange('Ankara’da işlem ve iş tamamlandı.', "Ankara'da"), { from: 0, to: 9 });
  assert.deepEqual(claimPhraseRange('Bir işlem ve iş tamamlandı.', 'iş'), { from: 13, to: 15 });
  assert.deepEqual(claimPhraseRange('En az 2️⃣ iş kaldı.', '2️⃣ iş'), { from: 6, to: 12 });
  assert.equal(claimPhraseRange('En az 2️⃣ iş kaldı.', '2 iş'), null);
  assert.deepEqual(findTextMatches('110 iş tamamlandı.', '10 iş'), [{ from: 1, to: 6 }]);
});

test('İlgisiz paragraf eklenmesi tekil kararı korur ve özdeş ifadelerin ikisi de değişince işaret kapanır', async () => {
  const metin = 'Bakım ekibi 12 işi kapattı.';
  const alinti = '12 işi';
  for (const duplicate of [false, true]) {
    const gateway = flawedGateway((draft) => {
      const [section, other] = draft.bolumler;
      section.paragraflar[1].metin = metin;
      if (duplicate) section.paragraflar.push({ ...section.paragraflar[1] });
      other.paragraflar[0].metin = 'Destek ekibi 12 işi arşivledi.';
      draft.iddialar[2] = { ...draft.iddialar[2], bolum: section.kimlik, paragraf: 2, alinti, sinif: 'gecersiz' };
    });
    await withStudioStack({ gateway }, async ({ deps }) => {
      const view = await generate(deps);
      const kept = await decide(deps, view, [{ kimlik: 'S2', korundu: true }]);
      const belge = edited(view, ({ bolumler }) => {
        if (duplicate) {
          bolumler[0].bloklar[1].parcalar = [{ metin: 'Bakım ekibi 8 işi kapattı.' }];
          bolumler[0].bloklar[2].parcalar = [{ metin: 'Bakım ekibi 9 işi kapattı.' }];
          bolumler[1].bloklar[0].parcalar = [{ metin: 'Destek ekibi 12 işi cuma günü arşivledi.' }];
        } else {
          bolumler[0].bloklar.unshift({ tur: 'paragraf', parcalar: [{ metin: 'İlgisiz giriş paragrafı.' }] });
        }
      });
      const status = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: kept.surum, belge } });
      assert.equal(issueStates(status).S2, duplicate ? 'duzenlendi' : 'korundu');
      if (!duplicate) assert.deepEqual(status.sorunluIddialar.find(({ kimlik }) => kimlik === 'S2').guncelParagraflar, [3]);
    });
  }
});

test('Taşınan işaret özdeş eski paragrafı hedeflemez ve eski kopyayı düzeltmek işareti kapatmaz', async () => {
  const metin = 'İş planı onaylandı.';
  const gateway = flawedGateway((draft) => {
    const [section, destination] = draft.bolumler;
    section.paragraflar[1].metin = metin;
    const { kanitlar } = destination.paragraflar[0];
    destination.paragraflar.push({ metin, kanitlar }, { metin: 'Uygulama takvimi ayrıca kaydedildi.', kanitlar });
    draft.iddialar[2] = { ...draft.iddialar[2], bolum: section.kimlik, paragraf: 2, alinti: metin, sinif: 'gecersiz' };
  });
  await withStudioStack({ gateway }, async ({ deps }) => {
    const view = await generate(deps);
    let surum = view.surum;
    const save = async (position, editOldCopy = false) => {
      const belge = edited(view, ({ bolumler: [section, destination] }) => {
        const [moved] = section.bloklar.splice(1, 1);
        if (editOldCopy) destination.bloklar[1].parcalar = [{ metin: 'Önceki iş planı tekrar inceleniyor.' }];
        destination.bloklar.splice(position, 0, moved);
      });
      const result = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum, belge } });
      surum = result.surum;
      return result.sorunluIddialar.find(({ kimlik }) => kimlik === 'S2');
    };
    assert.deepEqual((await save(0)).guncelParagraflar, [1]);
    assert.deepEqual((await save(3)).guncelParagraflar, [4]);
    const correctedOldCopy = await save(0, true);
    assert.equal(correctedOldCopy.durum, 'acik');
    assert.deepEqual(correctedOldCopy.guncelParagraflar, [1]);
  });
});
