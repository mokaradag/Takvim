import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { REPORT_BENCH_USERS } from './helpers/executiveReportBenchmarkSeed.mjs';
import { withStudioStack } from './helpers/executiveStudioHarness.mjs';

const { generateStudioDraft, loadStudioOptions } = await import('../src/server/ai/report/reportStudioService.js');
const { loadStudioStyle, resetStudioAssetsForTests } = await import('../src/server/ai/report/reportStudioAssets.js');
const { structureReportPlan } = await import('../src/features/ai/reports/executive/studioStructureModel.js');
const { buildExecutiveReportEvidence } = await import('../src/server/ai/report/reportEvidence.js');
const { loadAuthorizationContext } = await import('../src/server/authorization/loadAuthorizationContext.js');
const { AI_TOOL_REPORT_SCOPE_ROSTER_SQL } = await import('../src/server/ai/tools/rota/rotaToolQueries.js');
const { readReportScopeRoster } = await import('../src/server/ai/tools/rota/rotaToolStore.js');
const { createToolTurnContext } = await import('../src/server/ai/tools/toolContext.js');

const { ADMIN, CAN, MERT, YONETICI } = REPORT_BENCH_USERS;

test('rapor planı varsayılan ve özelleştirilmiş kurumsal ek başlığını seçeneklerden okur', async () => {
  await withStudioStack({}, async ({ deps }) => {
    const config = { istek: { kapsam: { tur: 'ekip' } }, sunum: { gorseller: 'ayrintili' } };
    const defaultOptions = await loadStudioOptions({ deps });
    assert.equal(defaultOptions.yapiBasliklari.appendixHeading, 'Ek A. Kanıt paketindeki görevler');
    assert.equal(defaultOptions.yapiBasliklari.hasIndicatorCards, true);
    assert.equal(structureReportPlan(config, 'ekip', defaultOptions.yapiBasliklari).at(-1).baslik, 'Ek A. Kanıt paketindeki görevler');

    const style = structuredClone(await loadStudioStyle());
    style.yapi.bolumler.find(({ kimlik }) => kimlik === 'ekler').baslik = 'Görev Eki';
    const { yapiBasliklari } = await loadStudioOptions({ deps: { ...deps, loadStyle: async () => style } });
    assert.ok(yapiBasliklari.serverHeadings.includes('Görev Eki'));
    const plan = structureReportPlan(config, 'ekip', yapiBasliklari);
    assert.deepEqual(plan.slice(-2).map(({ kimlik, baslik, durum }) => [kimlik, baslik, durum]),
      [['kaynak_ve_yontem', 'Kaynak ve Yöntem Notu', 'acik'], ['ekler', 'Görev Eki', 'kanit_varsa']]);
    assert.equal(structureReportPlan(config, 'ekip', { serverHeadings: yapiBasliklari.serverHeadings }).at(-1).baslik, 'Ekler');
  });
});

test('şablon sırası yapısız plana yansır, yapılandırılmış plan kendi sırasını korur', async () => {
  await withStudioStack({}, async ({ deps }) => {
    const style = structuredClone(await loadStudioStyle());
    const sections = style.yapi.bolumler;
    const [note] = sections.splice(sections.findIndex(({ kimlik }) => kimlik === 'kaynak_ve_yontem'), 1);
    sections.splice(sections.findIndex(({ kimlik }) => kimlik === 'genel_sonuc'), 0, note);
    sections.splice(sections.findIndex(({ kimlik }) => kimlik === 'ekler'), 1);
    style.gorseller.gosterge_kartlari = [];
    const { yapiBasliklari } = await loadStudioOptions({ deps: { ...deps, loadStyle: async () => style } });
    assert.equal(yapiBasliklari.appendixHeading, null);
    assert.equal(yapiBasliklari.hasIndicatorCards, false);
    const config = { istek: { kapsam: { tur: 'ekip' } }, sunum: { gorseller: 'ayrintili' } };
    const plan = (yapi) => structureReportPlan({ ...config, yapi }, 'ekip', yapiBasliklari).slice(-3);
    assert.deepEqual(plan(null).map(({ kimlik }) => kimlik), ['kaynak_ve_yontem', 'genel_sonuc', 'ekler']);
    assert.deepEqual(plan({ kip: 'ozel' }).map(({ kimlik }) => kimlik), ['kaynak_ve_yontem', 'genel_sonuc', 'ekler']);
    assert.deepEqual(plan({ kip: 'akilli', yaklasim: 'faaliyet' }).map(({ kimlik }) => kimlik), ['genel_sonuc', 'kaynak_ve_yontem', 'ekler']);
    assert.equal(plan(null).at(-1).durum, 'kapali');
  });
});

test('stil bölümlerinin izdüşümü boş liste öğesini atlar, bozuk yapıda kapsam ve modeller korunur', async () => {
  await withStudioStack({}, async ({ deps }) => {
    const valid = await loadStudioStyle();
    const loadOptions = (style) => loadStudioOptions({ deps: { ...deps, loadStyle: async () => style } });
    const expected = await loadOptions(valid);
    const { bolumler } = valid.yapi;
    const withEmptyItem = await loadOptions({ ...valid, yapi: { ...valid.yapi, bolumler: [null, ...bolumler] } });
    assert.deepEqual(withEmptyItem.yapiBasliklari, expected.yapiBasliklari);
    for (const yapi of [undefined, { ...valid.yapi, bolumler: {} }]) {
      const options = await loadOptions({ ...valid, yapi });
      assert.equal(options.yapiBasliklari, null);
      assert.deepEqual(options.kapsam, expected.kapsam);
      assert.deepEqual(options.modeller, expected.modeller);
    }
    const failure = new Error('Beklenmeyen stil yükleme hatası.');
    await assert.rejects(loadStudioOptions({ deps: { ...deps, loadStyle: async () => { throw failure; } } }),
      (error) => error === failure);
  });
});

test('yazar stili yüklenir ancak gösterge kartları tanımlı değilse plan kartları göstermez', async () => {
  await withStudioStack({}, async ({ deps }) => {
    const current = await loadStudioStyle();
    for (const gorseller of [undefined, { kapak_varyantlari: current.gorseller.kapak_varyantlari }]) {
      const { yapiBasliklari } = await loadStudioOptions({ deps: { ...deps, loadStyle: async () => ({ ...current, gorseller }) } });
      assert.ok(yapiBasliklari.personActivityHeading);
      assert.equal(yapiBasliklari.hasIndicatorCards, false);
      const plan = structureReportPlan({ sunum: { gorseller: 'temel' } }, 'ekip', yapiBasliklari);
      assert.equal(plan[0].bilesenler.some(({ kimlik }) => kimlik === 'gosterge_kartlari'), false);
    }
  });
});

test('Word şablonu kullanılamadığında kapsam seçenekleri ve kurumsal başlıklar yüklenir', async () => {
  await withStudioStack({}, async ({ deps, gateway }) => {
    const root = process.cwd();
    const directory = await mkdtemp(join(tmpdir(), 'bilgin-varliklari-'));
    const style = join('config', 'ai', 'bilgin_rapor_stili.yaml');
    try {
      await mkdir(join(directory, 'config', 'ai'), { recursive: true });
      await copyFile(join(root, style), join(directory, style));
      process.chdir(directory);
      resetStudioAssetsForTests();
      const options = await loadStudioOptions({ deps });
      assert.equal(options.durum, 'acik');
      assert.ok(options.yapiBasliklari.personActivityHeading);
      assert.ok(options.kapsam.ekip.some(({ deger }) => deger === 'tum_ekip'));
      await assert.rejects(generateStudioDraft({
        deps,
        body: { yapilandirma: {
          sema: '4i-studyo-1', istek: { rapor_turu: 'haftalik', kapsam: { tur: 'ekip', kimlikler: ['tum_ekip'] } }
        } }
      }), { code: 'STUDIO_ASSETS_UNAVAILABLE' });
      assert.equal(gateway.calls.length, 0);
      await assert.rejects(generateStudioDraft({
        deps,
        body: { yapilandirma: {
          sema: '4i-studyo-1', istek: { rapor_turu: 'haftalik', kapsam: { tur: 'bilinmeyen', kimlikler: ['tum_ekip'] } },
          yapi: { yaklasim: 'karma' }
        } }
      }), { code: 'STUDIO_INVALID_CONFIG' });
      await rm(style);
      resetStudioAssetsForTests();
      const withoutStyle = await loadStudioOptions({ deps });
      assert.equal(withoutStyle.yapiBasliklari, null);
      assert.deepEqual(withoutStyle.modeller, options.modeller);
      assert.deepEqual(withoutStyle.kapsam, options.kapsam);
    } finally {
      process.chdir(root);
      resetStudioAssetsForTests();
      await rm(directory, { recursive: true, force: true });
    }
  });
});

test('Stil okuması süreyi aşarsa yetkili kapsam ve model seçenekleri döner', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const expected = await loadStudioOptions({ deps });
    const deadline = new AbortController();
    let seen = 0;
    t.mock.method(AbortSignal, 'timeout', () => deadline.signal);
    const toolContext = {
      async loadAuthorization(executor, options) {
        const result = await loadAuthorizationContext(executor, options);
        if (++seen === 2) setImmediate(() => deadline.abort(new DOMException('Süre doldu.', 'TimeoutError')));
        return result;
      }
    };
    const actual = await loadStudioOptions({ deps: { ...deps, toolContext, loadStyle: () => new Promise(() => {}) } });
    assert.equal(seen, 2);
    assert.equal(actual.yapiBasliklari, null);
    assert.deepEqual(actual.kapsam, expected.kapsam);
    assert.deepEqual(actual.modeller, expected.modeller);
  });
});

function selectScope(tur, kimlik, now) {
  return buildExecutiveReportEvidence({
    request: { rapor_turu: 'haftalik', kapsam: { tur, kimlikler: [kimlik] }, notlar: 'haric' },
    now,
    studioTeamSelectors: true
  });
}

function taskCodes({ evidencePackage }) {
  return evidencePackage.kanitlar.filter(({ tur }) => tur === 'gorev').map(({ gorev }) => gorev).sort();
}

test('kapsam seçenekleri yalnızca geçerli ekip seçicilerini yayımlar ve önek sonrası boşluklar çözülür', async () => {
  await withStudioStack({}, async ({ deps, stack }) => {
    const can = stack.db.people.find(({ Sicil }) => Sicil === CAN);
    const mert = stack.db.people.find(({ Sicil }) => Sicil === MERT);
    Object.assign(can, { Team: 'Saha\tEkibi', Directorate: 'Saha' });
    Object.assign(mert, { Team: 'Planlama', Directorate: 'Saha' });
    const { kapsam } = await loadStudioOptions({ deps });
    assert.ok(!kapsam.ekip.some(({ etiket }) => etiket === can.Team));
    assert.ok(kapsam.ekip.some(({ deger }) => deger === 'ekip:Planlama'));

    const team = await selectScope('ekip', 'ekip:\u00a0Planlama', deps.now());
    assert.deepEqual(team.evidencePackage.istek.kapsam, { tur: 'ekip', kimlikler: ['Planlama'], secici: 'ekip_adi' });
    assert.ok(taskCodes(team).length > 0);
    const directorate = await selectScope('direktorluk', 'direktorluk: Saha', deps.now());
    assert.deepEqual(directorate.evidencePackage.istek.kapsam, { tur: 'direktorluk', kimlikler: ['Saha'] });
    await assert.rejects(selectScope('ekip', 'ekip:\tPlanlama', deps.now()), { code: 'REPORT_INVALID_SCOPE' });
  });
});

test('müdürlük ve birim seçicileri Unicode kenar boşlukları olan üyeleri de kapsar', async () => {
  await withStudioStack({}, async ({ deps, stack }) => {
    const can = stack.db.people.find(({ Sicil }) => Sicil === CAN);
    const mert = stack.db.people.find(({ Sicil }) => Sicil === MERT);
    Object.assign(can, { Directorate: 'Saha', Department: 'Planlama', Unit: 'Test' });
    Object.assign(mert, { Directorate: 'Saha', Department: '\tPlanlama\u00a0', Unit: '\u00a0Test\t' });
    const { kapsam } = await loadStudioOptions({ deps });
    const allTasks = taskCodes(await selectScope('ekip', 'tum_ekip', deps.now()));
    assert.ok(allTasks.length > 0);
    for (const [level, label] of [['mudurluk', 'Planlama'], ['birim', 'Test']]) {
      assert.equal(kapsam[level].length, 1);
      const [option] = kapsam[level];
      assert.equal(option.etiket, label);
      assert.deepEqual(taskCodes(await selectScope(level, option.deger, deps.now())), allTasks);
    }
  });
  // SQL ikizi JavaScript trim() kullandığından üretim sorgusunun süzgeçten önce aynı temizliği yapması da denetlenir.
  for (const field of ['Unit', 'Department']) {
    assert.ok(AI_TOOL_REPORT_SCOPE_ROSTER_SQL.includes(
      `CASE WHEN labelStart.${field} > 0 THEN SUBSTRING(r.${field} COLLATE Latin1_General_100_BIN2,`
    ));
  }
});

test('adlandırılmış ekip sınaması sondaki ASCII boşluğunu SQL Server gibi karşılaştırır', async () => {
  await withStudioStack({}, async ({ deps, stack }) => {
    stack.db.people.find(({ Sicil }) => Sicil === CAN).Team = 'Planlama';
    stack.db.people.find(({ Sicil }) => Sicil === MERT).Team = 'planlama';
    const signal = AbortSignal.timeout(5000);
    const turn = createToolTurnContext({ sicil: YONETICI, now: deps.now() });
    turn.beginRound();
    const { scope } = await turn.authorization(signal);
    const read = (text) => turn.sql(signal, (executor) =>
      readReportScopeRoster(executor, scope, { mode: 'named_team', includeSelf: false, text }));
    assert.deepEqual([...new Set((await read('Planlama ')).members.map(({ sicil }) => sicil))], [CAN]);
    assert.deepEqual((await read(' Planlama')).members, []);
    assert.deepEqual((await read('Planlama\u00a0')).members, []);
  });
});

test('kesik kadroda büyük örgüt yolları elenir ve küçük alt kapsamlar ile ayrı ekip yazımları korunur', async () => {
  await withStudioStack({}, async ({ deps, stack, setSicil }) => {
    const can = stack.db.people.find(({ Sicil }) => Sicil === CAN);
    const mert = stack.db.people.find(({ Sicil }) => Sicil === MERT);
    const admin = stack.db.people.find(({ Sicil }) => Sicil === ADMIN);
    Object.assign(can, { Directorate: 'Saha', Department: 'Planlama', Unit: 'A', Team: 'Planlama' });
    Object.assign(mert, { Directorate: 'Saha', Department: 'Denetim', Unit: 'B', Team: 'planlama' });
    admin.Directorate = 'Saha';
    function addMember(sicil, fields) {
      stack.db.people.push({ Sicil: sicil, DisplayName: 'Kadro üyesi', Directorate: 'Saha', ...fields });
      stack.db.executiveScope.push({ ManagerSicil: YONETICI, EmployeeSicil: sicil, ScopeType: 'UNIT' });
    }
    for (let index = 0; index < 498; index += 1) {
      addMember(950000 + index, index < 300
        ? { Department: 'Planlama', Unit: 'A', Team: 'Planlama' }
        : { Department: 'Denetim', Unit: 'B', Team: 'planlama' });
    }
    assert.ok((await loadStudioOptions({ deps })).kapsam.direktorluk.some(({ etiket }) => etiket === 'Saha'));
    setSicil(ADMIN);
    assert.ok(!(await loadStudioOptions({ deps })).kapsam.direktorluk.some(({ etiket }) => etiket === 'Saha'));
    setSicil(YONETICI);
    addMember(950498, { Department: 'Planlama', Unit: 'A', Team: 'Planlama' });
    addMember(960000, { Directorate: 'Son Direktörlük', Department: 'Son Müdürlük', Unit: 'Son Birim' });
    const { kapsam, kapsamUyarilari } = await loadStudioOptions({ deps });
    assert.equal(kapsamUyarilari.kadroListesiKisaltildi, true);
    assert.deepEqual(kapsam.direktorluk.map(({ etiket }) => etiket), ['Son Direktörlük']);
    assert.deepEqual(new Set(kapsam.mudurluk.map(({ etiket }) => etiket)), new Set(['Planlama', 'Denetim', 'Son Müdürlük']));
    assert.deepEqual(new Set(kapsam.birim.map(({ etiket }) => etiket)), new Set(['A', 'B', 'Son Birim']));
    assert.deepEqual(new Set(kapsam.ekip.map(({ deger }) => deger)), new Set(['ekip:Planlama', 'ekip:planlama']));
  });
  assert.ok(AI_TOOL_REPORT_SCOPE_ROSTER_SQL.includes('GROUP BY Team COLLATE Latin1_General_100_BIN2'));
});

test('seçenek okunurken sistem yöneticiliği değişirse önceki kapsam yanıtı reddedilir', async () => {
  await withStudioStack({ sicil: ADMIN }, async ({ deps, stack }) => {
    let authorizations = 0;
    const toolContext = {
      async loadAuthorization(executor, options) {
        authorizations += 1;
        if (authorizations === 2) stack.db.systemAdminSicils = [];
        return loadAuthorizationContext(executor, options);
      }
    };
    await assert.rejects(loadStudioOptions({ deps: { ...deps, toolContext } }), { code: 'AUTHORIZATION_CHANGED', status: 409 });
    assert.equal(authorizations, 2);
    const { kapsam } = await loadStudioOptions({ deps });
    assert.deepEqual(kapsam.kisi.map(({ deger }) => deger), [String(ADMIN)]);
    assert.deepEqual(kapsam.direktorluk, []);
  });
});
