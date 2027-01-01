import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { setImmediate, setTimeout as wait } from 'node:timers/promises';
import test from 'node:test';
import { CLIENT_STATE, findElement, mountComponent } from './helpers/clientComponentHarness.mjs';
import { studioGateway, withStudioStack, writerResponseFor } from './helpers/executiveStudioHarness.mjs';

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('/executive/studioClient.js')) {
      const client = JSON.stringify(url + '?gercek');
      return { format: 'module', shortCircuit: true, source: `
        export * from ${client};
        import { streamStudioGeneration as generate } from ${client};
        export const gozlem = {};
        export function streamStudioGeneration(config, options) {
          gozlem.evre?.(options.onStage);
          return generate(config, options);
        }
      ` };
    }
    if (url.endsWith('/executive-report.css')) return { format: 'module', source: '', shortCircuit: true };
    return nextLoad(url, context);
  }
});

const { default: ExecutiveReportStudio } = await import('../src/features/ai/reports/executive/ExecutiveReportStudio.jsx');
const { StudioConfigure } = await import('../src/features/ai/reports/executive/StudioConfigure.jsx');
const { studioReportPlan } = await import('../src/features/ai/reports/executive/studioPlan.js');
const { StudioDownload } = await import('../src/features/ai/reports/executive/StudioDownload.jsx');
const { StudioGenerating } = await import('../src/features/ai/reports/executive/StudioGenerating.jsx');
const { approveStudioDraft, generateStudioDraft, loadStudioOptions, readStudioDraft, saveStudioDraft } = await import('../src/server/ai/report/reportStudioService.js');
const { createReportSourceSession, uploadReportSource } = await import('../src/server/ai/report/reportSourceService.js');
const { resetSourceStoreForTests } = await import('../src/server/ai/report/reportSourceStore.js');
const { defaultStudioConfig, validateStudioConfig } = await import('../src/domain/ai/report/reportStudioConfig.js');
const { REPORT_CANONICAL_NARRATIVE_SECTIONS } = await import('../src/domain/ai/report/reportStructure.js');
const { studioSessionSelection, studioSourceRequest, sameStudioConfig, setStudioComponents, startingStudioModel, toggleStudioComponent } = await import('../src/features/ai/reports/executive/studioModel.js');
const { addCustomStructureSection, removeCustomStructureSection, renameStructureSection, setSourceDecision, setStructureApproach, setStructureMode, sourceDecision, structureSections, toggleOptionalSection } = await import('../src/features/ai/reports/executive/studioStructureModel.js');

const REPORT_CONFIG = { sema: '4i-studyo-1', istek: { rapor_turu: 'haftalik', kapsam: { tur: 'ekip', kimlikler: ['tum_ekip'] } } };
const panelProps = (node) => node?.props?.panelProps ?? node?.props ?? {};
/** Düğmeyi görünen adıyla bulur; yanındaki ikon ada katılmaz. */
const buttonNamed = (label) => (node) => node?.type === 'button'
  && [node.props.children].flat().filter((child) => typeof child === 'string').join('').trim() === label;

async function waitForDraftRead(promise) {
  const controller = new AbortController();
  try {
    await Promise.race([promise, wait(10_000, null, { signal: controller.signal }).then(() => {
      assert.fail('Listelenen taslağı okuma isteği gelmedi.');
    })]);
  } finally {
    controller.abort();
  }
}

test('aşama geçişi yapılandırmadan da kaydı bekler ve son gezinme seçimini korur', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps });
    const generated = await generateStudioDraft({
      deps,
      body: { yapilandirma: { sema: '4i-studyo-1', istek: { rapor_turu: 'haftalik', kapsam: { tur: 'ekip', kimlikler: ['tum_ekip'] }, notlar: 'dahil' } } }
    });
    const draft = { ...generated, durum: 'onaylandi' };
    const saves = [];
    let discardCount = 0;
    const generationFailure = { code: 'STUDIO_GENERATION_SCOPE_CHANGED', message: 'Yeni kapsam değişti.', details: { neden: 'yetki' } };
    t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
      if (init.method === 'PATCH') {
        const gate = Promise.withResolvers();
        saves.push(gate);
        return gate.promise;
      }
      if (init.method === 'POST' && url.endsWith('/drafts')) {
        return new Response(`event: hata\ndata: ${JSON.stringify({ kod: generationFailure.code, ileti: generationFailure.message, ayrinti: generationFailure.details })}\n\n`,
          { headers: { 'content-type': 'text/event-stream' } });
      }
      if (init.method === 'DELETE') {
        discardCount += 1;
        return Response.json({ silindi: false });
      }
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: draft.kimlik }] });
      if (url.endsWith(draft.kimlik)) return Response.json({ taslak: draft });
      assert.fail(`Beklenmeyen istek: ${url}`);
    });
    globalThis.window = { addEventListener() {}, removeEventListener() {}, confirm: () => true };
    globalThis[CLIENT_STATE] = { session: { dataMode: 'actual' }, currentUser: { id: 'yonetici' } };
    let wrapper;
    let studio;
    const get = (prop) => {
      const found = findElement(studio.render(), (node) => Object.hasOwn(panelProps(node), prop));
      assert.ok(found, prop);
      return panelProps(found);
    };
    const stage = () => studio.render().props['data-stage'];
    const select = (next) => get('onSelect').onSelect(next);
    const edit = (message) => {
      const workspace = get('onDocChange');
      const document = structuredClone(workspace.doc);
      document.bolumler[0].bloklar[0].parcalar[0].metin = message;
      workspace.onDocChange(document);
    };
    try {
      wrapper = mountComponent(ExecutiveReportStudio, {});
      studio = mountComponent(wrapper.output.type, wrapper.output.props);
      await setImmediate();
      assert.equal(stage(), 'indir');
      select('duzenle');
      edit('Onaydan sonra güncellenen rapor metni.');
      select('yapilandir');
      select('indir');
      await setImmediate();
      assert.equal(stage(), 'yapilandir');
      assert.equal(saves.length, 1);
      saves[0].resolve(Response.json({ durum: { ...draft, surum: 2, durum: 'taslak', onay: null } }));
      await setImmediate();
      assert.equal(stage(), 'incele');

      select('duzenle');
      edit('İnceleme sırasında güncellenen rapor metni.');
      select('incele');
      await setImmediate();
      assert.equal(saves.length, 2);
      select('yapilandir');
      saves[1].resolve(Response.json({ durum: { ...draft, surum: 3, durum: 'taslak', onay: null } }));
      await setImmediate();
      assert.equal(stage(), 'yapilandir');

      await get('onGenerate').onGenerate();
      assert.equal(stage(), 'duzenle');
      assert.equal(get('onDocChange').readOnly, false, 'yeni üretimin kapsam hatası geçerli önceki taslağı kilitlemez');
      assert.equal(get('onDocChange').draft.kimlik, draft.kimlik);
      select('yapilandir');
      const config = get('onGenerate');
      await config.onChange({ ...config.config, istek: { ...config.config.istek, notlar: 'haric' } });
      assert.equal(discardCount, 1);
      assert.equal(get('onSelect').availability.duzenle, false, 'rıza çekildiğinde taslak bırakılır');
    } finally {
      studio?.unmount();
      wrapper?.unmount();
      delete globalThis[CLIENT_STATE];
      delete globalThis.window;
    }
  });
});

for (const [title, sourcesEnabled] of [
  ['Ek kaynaklar kapalıyken açılamayan taslak yeni rapor üretimini engellemez', false],
  ['Ek kaynaklar açıkken açılamayan taslak önceki kararlar için açık onay gerektirir', true]
]) test(title, async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    t.mock.method(Date, 'now', () => deps.now().getTime());
    const options = await loadStudioOptions({ deps: { ...deps, sourcesFlag: () => sourcesEnabled } });
    const initial = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    let failRead = false;
    const studio = studioClient(t, title, async (url, init = {}) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (init.method === 'PATCH') return failureResponse('DATABASE_UNAVAILABLE', 503);
      if (url.endsWith('/drafts') && init.method === 'GET') return Response.json({ taslaklar: [{ kimlik: initial.kimlik }] });
      if (url.endsWith('/drafts')) {
        const taslak = await generateStudioDraft({ deps, body: JSON.parse(init.body) });
        return new Response(`event: taslak\ndata: ${JSON.stringify({ taslak })}\n\n`, { headers: { 'content-type': 'text/event-stream' } });
      }
      const draftId = url.split('/').at(-1);
      if (failRead && draftId === initial.kimlik) return failureResponse('DATABASE_UNAVAILABLE', 503);
      return Response.json({ taslak: await readStudioDraft({ draftId, deps }) });
    });
    await setImmediate();
    const workspace = studio.get('onDocChange');
    const doc = structuredClone(workspace.doc);
    doc.bolumler[0].one_cikan_tespit = 'Kaydedilemeyen eski metin';
    workspace.onDocChange(doc);
    failRead = true;
    studio.remount();
    await setImmediate();
    assert.equal(studio.stage(), 'yapilandir');
    const freshReport = studio.find(buttonNamed('Kayıtlı kararlar olmadan yeni rapor'));
    if (sourcesEnabled) {
      await studio.get('onGenerate').onGenerate();
      assert.equal(studio.stage(), 'yapilandir', 'Okunamayan taslağın kararları yok sayılarak üretim başlamamalı.');
      freshReport.props.onClick();
    } else assert.equal(freshReport, null);
    await studio.get('onGenerate').onGenerate();
    const newId = studio.get('onDocChange').draft.kimlik;
    assert.notEqual(newId, initial.kimlik);
    const fresh = await readStudioDraft({ draftId: newId, deps });
    failRead = false;
    studio.remount();
    await setImmediate();
    assert.equal(studio.get('onDocChange').draft.kimlik, newId);
    assert.deepEqual(studio.get('onDocChange').doc, fresh.belge);
  });
});

function studioClient(t, owner, fetcher, props = {}) {
  t.mock.method(globalThis, 'fetch', fetcher);
  const schedule = globalThis.setTimeout;
  const timeouts = new Set();
  t.mock.method(globalThis, 'setTimeout', (callback, delay, ...args) => {
    const timer = schedule(callback, delay, ...args);
    timeouts.add(timer);
    return timer;
  });
  const listeners = new Map();
  globalThis.window = { addEventListener(type, callback) { listeners.set(type, callback); },
    removeEventListener(type) { listeners.delete(type); }, confirm: () => true };
  globalThis[CLIENT_STATE] = { session: { dataMode: 'actual' }, currentUser: { id: owner } };
  let wrapper;
  let studio;
  const mount = () => { studio = mountComponent(wrapper.output.type, wrapper.output.props); };
  t.after(() => {
    studio?.unmount();
    wrapper?.unmount();
    for (const timer of timeouts) clearTimeout(timer);
    delete globalThis[CLIENT_STATE];
    delete globalThis.window;
  });
  wrapper = mountComponent(ExecutiveReportStudio, props);
  mount();
  const find = (predicate) => findElement(studio.render(), predicate);
  const get = (name) => {
    const element = find((node) => Object.hasOwn(panelProps(node), name));
    assert.ok(element, name);
    return panelProps(element);
  };
  return {
    get, find, stage: () => studio.render().props['data-stage'], select: (stage) => get('onSelect').onSelect(stage),
    beforeUnload: (event) => listeners.get('beforeunload')(event),
    activate(active) { studio.render({ ...wrapper.output.props, active }); },
    remount() { studio.unmount(); mount(); }
  };
}

test('Taslak yerine yeni rapor seçilince yerel hedefin ve başlığın taslak bağı korunur', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps: { ...deps, sourcesFlag: () => true } });
    const makeDraft = async (baslik) => {
      const draft = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
      return { ...draft, yapilandirma: addCustomStructureSection(draft.yapilandirma, { baslik }).config };
    };
    const older = await makeDraft('Hizmetler');
    const newer = await makeDraft('Bütçe');
    let error;
    const studio = studioClient(t, 'taslak-kimligi-ve-yerel-hedef', async (url) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [newer, older].map(({ kimlik }) => ({ kimlik })) });
      if (url.endsWith(newer.kimlik)) return error ? failureResponse(error, error === 'STUDIO_DRAFT_NOT_FOUND' ? 404 : 503) : Response.json({ taslak: newer });
      return Response.json({ taslak: older });
    });
    await setImmediate();
    studio.select('yapilandir');
    const form = studio.get('onGenerate');
    await form.onChange(setSourceDecision(renameStructureSection(form.config, 'ozel_1', 'Bütçe İzleme'), 'Y0', 'ata', ['ozel_1']));
    error = 'DATABASE_UNAVAILABLE';
    studio.remount();
    await setImmediate();
    const fresh = studio.find(buttonNamed('Kayıtlı kararlar olmadan yeni rapor'));
    assert.ok(fresh);
    fresh.props.onClick();
    error = 'STUDIO_DRAFT_NOT_FOUND';
    for (let attempt = 0; attempt < 2; attempt += 1) {
      studio.remount();
      await setImmediate();
      const { config } = studio.get('onGenerate');
      assert.equal(config.yapi.bolumler.find(({ kimlik }) => kimlik === 'ozel_1').baslik, 'Hizmetler');
      assert.deepEqual(sourceDecision(config, 'Y0'), { karar: 'ata', bolumler: [] });
    }
  });
});

const failureResponse = (code, status, details) => Response.json({ error: { code, message: code, details } }, { status });
const TEST_SOURCE_SESSION = 'K7b2C3d4E5f6G7h8I9j0K1l2';
const OTHER_SOURCE_SESSION = 'A7b2C3d4E5f6G7h8I9j0K1l2';
function sourceSessionResponse(ids = ['Y1'], oturum = TEST_SOURCE_SESSION) {
  return Response.json({ kaynakOturumu: { oturum, kalanMs: 60000,
    belgeler: ids.map((kimlik) => ({ kimlik })), butce: {} } });
}

function selectSourceSession(form, belgeKimlikleri, oturum = TEST_SOURCE_SESSION) {
  form.onSourcesChange({ ...form.sources, oturum, dogrulandi: true, belgeSayisi: belgeKimlikleri.length,
    belgeKimlikleri, sureSonu: performance.now() + 60000 }, { edited: true, synced: true });
}

test('geciken taslak okuması düzenlenmeye başlanan yapılandırmaya eski kaynak oturumunu eklemez', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps: { ...deps, sourcesFlag: () => true } });
    assert.equal(options.kaynaklar.durum, 'acik');
    const initial = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const taslak = { ...initial, kaynaklar: { oturum: TEST_SOURCE_SESSION, ekBilgi: false, belgeler: [{ kimlik: 'Y1' }] } };
    const reading = Promise.withResolvers();
    const delayed = Promise.withResolvers();
    const studio = studioClient(t, 'geciken-belge-oturumu', async (url) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/sources/' + TEST_SOURCE_SESSION)) return sourceSessionResponse();
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: taslak.kimlik }] });
      reading.resolve();
      return delayed.promise;
    });
    await waitForDraftRead(reading.promise);
    const form = studio.get('onGenerate');
    await form.onChange({ ...form.config, kunye: { baslik: 'Yeni kapsam' } });
    form.onSourcesChange({ ...form.sources, ekBilgi: 'Yeni yönetici bilgisi' }, { edited: true });
    delayed.resolve(Response.json({ taslak }));
    await setImmediate();
    assert.equal(studio.stage(), 'yapilandir');
    const current = studio.get('onGenerate');
    assert.equal(current.hasDraft, true);
    assert.equal(current.sources.oturum, null);
    assert.equal(current.sources.ekBilgi, 'Yeni yönetici bilgisi');
  });
});

test('taslak okunurken yaklaşım seçilse de kayıtlı kaynak dışlaması ve yerleşim oturumu geri yüklenir', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps: { ...deps, sourcesFlag: () => true } });
    const initial = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const excluded = [{ kaynak: 'Y1', karar: 'haric' }];
    const taslak = { ...initial, yapilandirma: { ...initial.yapilandirma, yapi: { kip: 'akilli', yaklasim: null, kaynak_esleme: excluded } },
      yerlesimOturumu: TEST_SOURCE_SESSION, kaynaklar: null };
    const reading = Promise.withResolvers();
    const delayed = Promise.withResolvers();
    const studio = studioClient(t, 'geciken-yerlesim-karari', async (url) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/sources/' + TEST_SOURCE_SESSION)) return sourceSessionResponse();
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: taslak.kimlik }] });
      reading.resolve();
      return delayed.promise;
    });
    await waitForDraftRead(reading.promise);
    const form = studio.get('onGenerate');
    await form.onChange({ ...form.config, yapi: { kip: 'akilli', yaklasim: 'faaliyet' } });
    delayed.resolve(Response.json({ taslak }));
    await setImmediate();
    const current = studio.get('onGenerate');
    assert.deepEqual(current.config.yapi, { kip: 'akilli', yaklasim: 'faaliyet', kaynak_esleme: excluded }, 'yaklaşım korunur, dışlama geri gelir');
    assert.equal(current.placementSession, TEST_SOURCE_SESSION);
  });
});

test('Geciken taslak, hazır ayarın yeniden açtığı Riskler bölümünü kapatmaz', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps });
    const taslak = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const reading = Promise.withResolvers();
    const delayed = Promise.withResolvers();
    const studio = studioClient(t, 'geciken-risk-hazir-ayari', async (url) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: taslak.kimlik }] });
      reading.resolve();
      await delayed.promise;
      return Response.json({ taslak });
    });
    await waitForDraftRead(reading.promise);
    const form = studio.get('onGenerate');
    await form.onChange(toggleOptionalSection(form.config, 'riskler', false));
    await studio.get('onGenerate').onPreset('risk_oncelik');
    const afterPreset = studio.get('onGenerate');
    await afterPreset.onChange(setStructureApproach(afterPreset.config, 'faaliyet'));
    delayed.resolve();
    await setImmediate();
    assert.ok(!studio.get('onGenerate').config.yazim.kapali_bolumler.includes('riskler'));
    assert.equal(studio.get('onGenerate').config.yapi.yaklasim, 'faaliyet');
  });
});

test('Hazır ayar geciken taslakta seçildiği andaki yaklaşımı ve kurumsal başlıkları kullanır', async (t) => {
  for (const custom of [false, true]) {
    await t.test(custom ? 'Kurumsal başlık geçersiz kılındı, Riskler kapalı kalır' : 'Mevcut yapı seçildi, Riskler yeniden açılır', async (child) => {
      await withStudioStack({}, async ({ deps }) => {
        const options = await loadStudioOptions({ deps });
        const taslak = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
        const headers = { ...options.yapiBasliklari, headings: { ...options.yapiBasliklari.headings, faaliyetler: 'Kurumsal İşler' } };
        const configured = toggleOptionalSection(taslak.yapilandirma, 'riskler', false);
        const saved = custom ? renameStructureSection(configured, 'faaliyetler', 'Proje Faaliyetleri ve İlerleme')
          : setStructureApproach(configured, 'faaliyet');
        const reading = Promise.withResolvers();
        const delayed = Promise.withResolvers();
        const studio = studioClient(child, `hazir-ayar-yapi-${custom}`, async (url) => {
          if (url.endsWith('/options')) return Response.json({ ...options, yapiBasliklari: headers });
          if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: taslak.kimlik }] });
          reading.resolve();
          return delayed.promise;
        });
        await waitForDraftRead(reading.promise);
        if (!custom) {
          let form = studio.get('onGenerate');
          await form.onChange(setStructureApproach(form.config, 'faaliyet'));
          form = studio.get('onGenerate');
          await form.onChange(setStructureApproach(form.config, null));
        }
        await studio.get('onGenerate').onPreset('risk_oncelik');
        delayed.resolve(Response.json({ taslak: { ...taslak, yapilandirma: saved } }));
        await setImmediate();
        assert.equal(studio.get('onGenerate').config.yazim.kapali_bolumler.includes('riskler'), custom);
      });
    });
  }
});

test('Geciken taslaktaki paylaşımlı atama bir hedef kapanınca yeni karar gerektirir', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps });
    const initial = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const taslak = {
      ...initial,
      yapilandirma: setSourceDecision(initial.yapilandirma, 'Y0', 'ata', ['faaliyetler', 'riskler'])
    };
    const reading = Promise.withResolvers();
    const delayed = Promise.withResolvers();
    const studio = studioClient(t, 'geciken-paylasimli-yerlesim', async (url) => {
      if (url.endsWith('/options')) return Response.json({ ...options, kaynaklar: { ...options.kaynaklar, durum: 'acik' } });
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: taslak.kimlik }] });
      reading.resolve();
      await delayed.promise;
      return Response.json({ taslak });
    });
    await waitForDraftRead(reading.promise);
    const form = studio.get('onGenerate');
    await form.onChange(toggleOptionalSection(form.config, 'riskler', false));
    delayed.resolve();
    await setImmediate();
    assert.deepEqual(sourceDecision(studio.get('onGenerate').config, 'Y0'), { karar: 'ata', bolumler: [] });
  });
});

test('taslak okunurken açıkça karar verilen kaynağın kayıtlı yerleşim kararı geri yüklenmez', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps: { ...deps, sourcesFlag: () => true } });
    const initial = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const taslak = { ...initial, yapilandirma: { ...initial.yapilandirma, yapi: { kip: 'akilli', yaklasim: null, kaynak_esleme: [
      { kaynak: 'Y1', karar: 'haric' }, { kaynak: 'Y2', karar: 'haric' }
    ] } }, yerlesimOturumu: TEST_SOURCE_SESSION, kaynaklar: null };
    const reading = Promise.withResolvers();
    const delayed = Promise.withResolvers();
    const studio = studioClient(t, 'geciken-acik-yerlesim-karari', async (url) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/sources/' + TEST_SOURCE_SESSION)) return sourceSessionResponse(['Y1', 'Y2']);
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: taslak.kimlik }] });
      reading.resolve();
      return delayed.promise;
    });
    await waitForDraftRead(reading.promise);
    // Yönetici Y1'i önce dışlar, sonra otomatik yerleşime döndürür: Y1 için açık karar verilmiştir.
    selectSourceSession(studio.get('onGenerate'), ['Y1', 'Y2']);
    let form = studio.get('onGenerate');
    await form.onChange({ ...form.config, yapi: { kip: 'akilli', yaklasim: 'faaliyet', kaynak_esleme: [{ kaynak: 'Y1', karar: 'haric' }] } });
    form = studio.get('onGenerate');
    await form.onChange({ ...form.config, yapi: { kip: 'akilli', yaklasim: 'faaliyet' } });
    delayed.resolve(Response.json({ taslak }));
    await setImmediate();
    assert.deepEqual(studio.get('onGenerate').config.yapi, { kip: 'akilli', yaklasim: 'faaliyet', kaynak_esleme: [{ kaynak: 'Y2', karar: 'haric' }] },
      'yalnızca karar verilmeyen Y2 geri gelir');
  });
});

test('Bir oturumun otomatik seçimi, aynı kimlikli başka oturumun dışlamasını değiştirmez', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps: { ...deps, sourcesFlag: () => true } });
    const initial = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const taslak = { ...initial, yerlesimOturumu: TEST_SOURCE_SESSION,
      yapilandirma: setSourceDecision(initial.yapilandirma, 'Y1', 'haric') };
    const reading = Promise.withResolvers();
    const delayed = Promise.withResolvers();
    let sent;
    const studio = studioClient(t, 'kaynak-oturumu-kararlari', async (url, init = {}) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts') && init.method === 'POST') {
        sent = JSON.parse(init.body);
        return failureResponse('TEST', 400);
      }
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: taslak.kimlik }] });
      reading.resolve();
      await delayed.promise;
      return Response.json({ taslak });
    });
    await waitForDraftRead(reading.promise);
    selectSourceSession(studio.get('onGenerate'), ['Y1'], OTHER_SOURCE_SESSION);
    let form = studio.get('onGenerate');
    await form.onChange(setSourceDecision(form.config, 'Y1', 'haric'));
    form = studio.get('onGenerate');
    await form.onChange(setSourceDecision(form.config, 'Y1', 'otomatik'));
    delayed.resolve();
    await setImmediate();
    selectSourceSession(studio.get('onGenerate'), ['Y1'], TEST_SOURCE_SESSION);
    await studio.get('onGenerate').onGenerate();
    assert.equal(sent.kaynaklar.oturum, TEST_SOURCE_SESSION);
    assert.equal(sourceDecision(sent.yapilandirma, 'Y1').karar, 'haric');
  });
});

test('Kapsamlar arasında gidip gelmek kaynak dışlamasını ve otomatik kararını ayrı korur', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps: { ...deps, sourcesFlag: () => true } });
    const kuzey = { tur: 'proje', kimlikler: ['PRJ-KUZEY'] };
    const meltem = { tur: 'proje', kimlikler: ['PRJ-MELTEM'] };
    const initial = await generateStudioDraft({ deps, body: { yapilandirma: {
      ...REPORT_CONFIG, istek: { ...REPORT_CONFIG.istek, kapsam: kuzey }
    } } });
    const studio = studioClient(t, 'kapsam-kaynak-kararlari', async (url) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: initial.kimlik }] });
      return Response.json({ taslak: initial });
    });
    await setImmediate();
    studio.get('onSelect').onSelect('yapilandir');
    let form = studio.get('onGenerate');
    selectSourceSession(form, ['Y1']);
    const select = async (kapsam) => {
      const current = studio.get('onGenerate');
      await current.onChange({ ...current.config, istek: { ...current.config.istek, kapsam } });
      return studio.get('onGenerate');
    };
    form = studio.get('onGenerate');
    await form.onChange(setSourceDecision(form.config, 'Y1', 'haric'));
    form = await select(meltem);
    assert.equal(sourceDecision(form.config, 'Y1').karar, 'haric');
    await form.onChange(setSourceDecision(form.config, 'Y1', 'otomatik'));
    form = await select(kuzey);
    assert.equal(sourceDecision(form.config, 'Y1').karar, 'haric');
    form = await select(meltem);
    assert.equal(sourceDecision(form.config, 'Y1').karar, 'otomatik');
  });
});

test('Kapsama dönüşte kayıtlı kararlar kaynak bazında geri gelir; başka atama kalsa da hariç tutma ve ek bilgi kararı korunur', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps: { ...deps, sourcesFlag: () => true } });
    const kuzey = { tur: 'proje', kimlikler: ['PRJ-KUZEY'] };
    const meltem = { tur: 'proje', kimlikler: ['PRJ-MELTEM'] };
    const initial = await generateStudioDraft({ deps, body: { yapilandirma: {
      ...REPORT_CONFIG, istek: { ...REPORT_CONFIG.istek, kapsam: kuzey }
    } } });
    let saved = setSourceDecision(initial.yapilandirma, 'Y1', 'haric');
    saved = setSourceDecision(saved, 'Y2', 'ata', ['faaliyetler']);
    saved = setSourceDecision(saved, 'Y0', 'haric');
    const taslak = { ...initial, yapilandirma: saved, yerlesimOturumu: TEST_SOURCE_SESSION, kaynaklar: null };
    const studio = studioClient(t, 'kapsam-donusu-kaynak-bazinda', async (url) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: taslak.kimlik }] });
      return Response.json({ taslak });
    });
    await setImmediate();
    studio.get('onSelect').onSelect('yapilandir');
    selectSourceSession(studio.get('onGenerate'), ['Y1', 'Y2']);
    const select = async (kapsam) => {
      const current = studio.get('onGenerate');
      await current.onChange({ ...current.config, istek: { ...current.config.istek, kapsam } });
      return studio.get('onGenerate');
    };
    let form = studio.get('onGenerate');
    assert.equal(sourceDecision(form.config, 'Y1').karar, 'haric');
    form = await select(meltem);
    await form.onChange(setSourceDecision(form.config, 'Y1', 'otomatik'));
    form = studio.get('onGenerate');
    await form.onChange(setSourceDecision(form.config, 'Y0', 'otomatik'));
    form = await select(kuzey);
    assert.equal(sourceDecision(form.config, 'Y1').karar, 'haric', 'Y2 ataması kalsa da Kuzey dışlaması geri gelir');
    assert.deepEqual(sourceDecision(form.config, 'Y2').bolumler, ['faaliyetler']);
    assert.equal(sourceDecision(form.config, 'Y0').karar, 'haric', 'Y0 kararı belge oturumundan bağımsız geri gelir');
    // Kuzey'de açıkça verilen Otomatik kararı geri yükleme tarafından ezilmez.
    await form.onChange(setSourceDecision(form.config, 'Y1', 'otomatik'));
    form = await select(meltem);
    form = await select(kuzey);
    assert.equal(sourceDecision(form.config, 'Y1').karar, 'otomatik');
  });
});

for (const [title, editScope, editPlacement] of [
  ['taslak okunurken yalnızca yaklaşım seçmek kayıtlı kapsamı ve belge dışlamasını değiştirmez', false, false],
  ['taslak okunurken değişen kapsam kaynak kararının onayını bekler', true, false],
  ['taslak okunurken verilen belge kararı tekrarlı gezinmede verildiği kapsamda kalır', false, true]
]) {
  test(title, async (t) => {
    await withStudioStack({}, async ({ deps }) => {
      const options = await loadStudioOptions({ deps: { ...deps, sourcesFlag: () => true } });
      const savedScope = { tur: 'proje', kimlikler: ['PRJ-KUZEY'] };
      const selectedScope = { tur: 'proje', kimlikler: ['PRJ-MELTEM'] };
      const initial = await generateStudioDraft({ deps, body: { yapilandirma: {
        ...REPORT_CONFIG, istek: { ...REPORT_CONFIG.istek, kapsam: savedScope }
      } } });
      const taslak = { ...initial, yapilandirma: setSourceDecision(initial.yapilandirma, 'Y1', 'haric'),
        yerlesimOturumu: TEST_SOURCE_SESSION, kaynaklar: null };
      const reading = Promise.withResolvers();
      const delayed = Promise.withResolvers();
      let sent;
      const studio = studioClient(t, title, async (url, init = {}) => {
        if (url.endsWith('/options')) return Response.json(options);
        if (url.endsWith('/drafts') && init.method === 'GET') return Response.json({ taslaklar: [{ kimlik: taslak.kimlik }] });
        if (url.endsWith('/drafts') && init.method === 'POST') {
          sent = JSON.parse(init.body);
          return failureResponse('TEST', 400);
        }
        reading.resolve();
        await delayed.promise;
        return Response.json({ taslak });
      });
      await waitForDraftRead(reading.promise);
      selectSourceSession(studio.get('onGenerate'), ['Y1', 'Y2']);
      const form = studio.get('onGenerate');
      const defaultScope = form.config.istek.kapsam;
      assert.equal(defaultScope.tur, 'ekip');
      const config = { ...form.config, yapi: { kip: 'akilli', yaklasim: 'faaliyet' } };
      if (editScope) config.istek = { ...config.istek, kapsam: selectedScope };
      await form.onChange(editPlacement ? setSourceDecision(config, 'Y2', 'haric') : config);
      if (editPlacement) {
        studio.remount();
        studio.remount();
      }
      delayed.resolve();
      await setImmediate();
      if (editPlacement) selectSourceSession(studio.get('onGenerate'), ['Y1', 'Y2']);
      const current = studio.get('onGenerate');
      assert.equal(current.placementScopePending, editScope || editPlacement);
      if (current.placementScopePending) {
        await current.onGenerate();
        assert.equal(sent, undefined, 'Yerleşim onaylanmadan üretim başlamamalı.');
        const confirmation = studio.find((node) => node.props?.action?.label === 'Yeni kapsam için yerleşimi onayla');
        confirmation.props.action.onClick();
        if (editScope && !editPlacement) {
          studio.remount();
          await setImmediate();
          selectSourceSession(studio.get('onGenerate'), ['Y1', 'Y2']);
          assert.equal(studio.get('onGenerate').placementScopePending, false, 'Aynı kapsam ve kaynak kararı yeniden onay istemez.');
          const event = { preventDefault: t.mock.fn() };
          studio.beforeUnload(event);
          assert.equal(event.preventDefault.mock.callCount(), 1, 'başka kapsam için onaylanan dışlama yenilemeden önce uyarır');
        }
      }
      await studio.get('onGenerate').onGenerate();
      assert.deepEqual(sent.yapilandirma.istek.kapsam, editScope ? selectedScope : editPlacement ? defaultScope : savedScope);
      assert.equal(sent.yapilandirma.yapi.yaklasim, 'faaliyet');
      assert.equal(sourceDecision(sent.yapilandirma, 'Y1').karar, 'haric');
      assert.equal(sourceDecision(sent.yapilandirma, 'Y2').karar, editPlacement ? 'haric' : 'otomatik');
    });
  });
}

for (const [kind, edit] of [
  ['hazır ayar', (form) => form.onPreset('aylik_faaliyet')],
  ['yaklaşım', (form) => form.onChange(setStructureApproach(form.config, 'faaliyet'))],
  ['kapatma', (form) => form.onChange(toggleOptionalSection(form.config, 'riskler', false))],
  ['yerleşim', (form) => form.onChange(setSourceDecision(form.config, 'Y0', 'ata', ['oncelikler']))],
  ['akıllı kip', async (form, studio) => {
    await form.onChange(addCustomStructureSection(form.config).config);
    const current = studio.get('onGenerate');
    await current.onChange(setStructureMode(current.config, 'akilli'));
  }],
  ['ek bilgi', (form) => form.onSourcesChange({ ...form.sources, ekBilgi: 'Önceki ek bilgi.' }, { edited: true, noteEdited: true })]
]) {
  test('Geciken taslakta açık yönetici kararı korunur — ' + kind, async (t) => {
    await withStudioStack({}, async ({ deps }) => {
      const options = await loadStudioOptions({ deps: { ...deps, sourcesFlag: () => true } });
      const initial = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
      const custom = addCustomStructureSection(initial.yapilandirma, { baslik: 'Bütçe' });
      const mappings = setSourceDecision(setSourceDecision(custom.config, 'Y1', 'ata', ['faaliyetler']), 'Y0', 'haric');
      const yapilandirma = toggleOptionalSection(mappings, 'oncelikler', false);
      const taslak = { ...initial, yapilandirma, yerlesimOturumu: TEST_SOURCE_SESSION };
      const reading = Promise.withResolvers();
      const delayed = Promise.withResolvers();
      const studio = studioClient(t, 'taslagi-surdurme-' + kind, async (url) => {
        if (url.endsWith('/options')) return Response.json(options);
        if (url.endsWith('/sources/' + TEST_SOURCE_SESSION)) return sourceSessionResponse();
        if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: taslak.kimlik }] });
        reading.resolve();
        await delayed.promise;
        return Response.json({ taslak });
      });
      await waitForDraftRead(reading.promise);
      await edit(studio.get('onGenerate'), studio);
      delayed.resolve();
      await setImmediate();
      const { config, sources } = studio.get('onGenerate');
      if (kind === 'akıllı kip') {
        assert.equal(config.yapi.kip, 'ozel');
        assert.deepEqual(sourceDecision(config, 'Y1'), { karar: 'ata', bolumler: ['faaliyetler'] },
          'Kip değişirken henüz bilinmeyen belge oturumundaki karar silinmez.');
        assert.equal(sourceDecision(config, 'Y0').karar, 'haric');
      } else {
        assert.equal(config.yapi.bolumler.find(({ kimlik }) => kimlik === custom.kimlik).baslik, 'Bütçe');
        if (kind === 'hazır ayar') {
          assert.equal(config.istek.rapor_turu, 'aylik');
          assert.equal(config.istek.donem, undefined);
          assert.equal(config.istek.ayrinti, 'standart');
        }
        if (kind === 'yaklaşım') assert.equal(config.yapi.yaklasim, 'faaliyet');
        if (kind === 'kapatma') assert.deepEqual(config.yazim.kapali_bolumler.sort(), ['oncelikler', 'riskler']);
        if (kind === 'yerleşim') {
          assert.equal(config.yazim.kapali_bolumler.includes('oncelikler'), false);
          assert.deepEqual(sourceDecision(config, 'Y0'), { karar: 'ata', bolumler: ['oncelikler'] });
        }
        if (kind === 'ek bilgi') {
          assert.equal(sourceDecision(config, 'Y0').karar, 'haric');
          assert.equal(sources.ekBilgi, 'Önceki ek bilgi.');
        }
      }
    });
  });
}

test('yeniden bağlanan Stüdyo aynı oturumdaki dokunulmamış dışlamayı ve açık otomatik kararı üretime taşır', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    t.after(resetSourceStoreForTests);
    t.mock.method(Date, 'now', () => deps.now().getTime());
    const sourceDeps = { ...deps, sourcesFlag: () => true };
    const options = await loadStudioOptions({ deps: sourceDeps });
    let session = (await createReportSourceSession({ deps: sourceDeps })).kaynakOturumu;
    for (const ad of ['sentetik-rapor-libreoffice.docx', 'sentetik-rapor-chromium.pdf', 'sentetik-butce-libreoffice.xlsx']) {
      const file = await readFile(new URL(`./fixtures/report-sources/${ad}`, import.meta.url));
      session = (await uploadReportSource({ sessionId: session.oturum, deps: sourceDeps,
        readBody: async () => ({ ad, icerik: file.toString('base64') }) })).kaynakOturumu;
    }
    const ids = session.belgeler.map(({ kimlik }) => kimlik);
    const config = ids.reduce((next, id) => setSourceDecision(next, id, 'haric'), REPORT_CONFIG);
    const taslak = await generateStudioDraft({ deps: sourceDeps, body: { yapilandirma: config,
      kaynaklar: { oturum: session.oturum, belgeKimlikleri: ids } } });
    assert.equal(taslak.kaynaklar, null);
    assert.equal(taslak.yerlesimOturumu, session.oturum);
    const reading = Promise.withResolvers();
    const delayed = Promise.withResolvers();
    let sent;
    const studio = studioClient(t, 'tekrarlanan-kaynak-yerlesimi', async (url, init = {}) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts') && init.method === 'GET') return Response.json({ taslaklar: [{ kimlik: taslak.kimlik }] });
      if (url.endsWith('/drafts') && init.method === 'POST') {
        sent = JSON.parse(init.body);
        const generated = await generateStudioDraft({ deps: sourceDeps, body: sent });
        return new Response(`event: kabul\ndata: ${JSON.stringify({ taslakKimligi: generated.kimlik })}\n\nevent: taslak\ndata: ${JSON.stringify({ taslak: generated })}\n\n`,
          { headers: { 'content-type': 'text/event-stream' } });
      }
      assert.equal(init.method, 'GET');
      reading.resolve();
      await delayed.promise;
      return Response.json({ taslak });
    });
    await waitForDraftRead(reading.promise);
    selectSourceSession(studio.get('onGenerate'), ids, session.oturum);
    let form = studio.get('onGenerate');
    await form.onChange(setSourceDecision(setSourceDecision(form.config, 'Y2', 'haric'), 'Y3', 'haric'));
    form = studio.get('onGenerate');
    await form.onChange(setSourceDecision(form.config, 'Y3', 'otomatik'));
    studio.remount();
    studio.remount();
    delayed.resolve();
    await setImmediate();
    selectSourceSession(studio.get('onGenerate'), ids, session.oturum);
    await studio.get('onGenerate').onGenerate();
    assert.equal(sent.kaynaklar.oturum, session.oturum);
    assert.equal(sourceDecision(sent.yapilandirma, 'Y1').karar, 'haric');
    assert.equal(sourceDecision(sent.yapilandirma, 'Y2').karar, 'haric');
    assert.equal(sourceDecision(sent.yapilandirma, 'Y3').karar, 'otomatik');
    const installed = studio.get('onDocChange').draft;
    assert.notEqual(installed.kimlik, taslak.kimlik);
    assert.deepEqual(installed.kaynaklar.belgeler.map(({ kimlik }) => kimlik), ['Y3']);
  });
});

test('geciken taslağın dışlaması başka oturumda aynı kimlikle yüklenen belgeye taşınmaz', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps: { ...deps, sourcesFlag: () => true } });
    const initial = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const config = setSourceDecision(setSourceDecision(initial.yapilandirma, 'Y1', 'haric'), 'Y2', 'haric');
    const taslak = { ...initial, yapilandirma: config, yerlesimOturumu: TEST_SOURCE_SESSION, kaynaklar: null };
    const reading = Promise.withResolvers();
    const delayed = Promise.withResolvers();
    let sent;
    const studio = studioClient(t, 'eski-oturum-yeni-belgeler', async (url, init = {}) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts') && init.method === 'GET') return Response.json({ taslaklar: [{ kimlik: taslak.kimlik }] });
      if (url.endsWith('/drafts') && init.method === 'POST') {
        sent = JSON.parse(init.body);
        return failureResponse('TEST', 400);
      }
      reading.resolve();
      await delayed.promise;
      return Response.json({ taslak });
    });
    await waitForDraftRead(reading.promise);
    selectSourceSession(studio.get('onGenerate'), ['Y1', 'Y2'], OTHER_SOURCE_SESSION);
    const form = studio.get('onGenerate');
    await form.onChange(setSourceDecision(form.config, 'Y1', 'haric'));
    delayed.resolve();
    await setImmediate();
    await studio.get('onGenerate').onGenerate();
    assert.equal(sent.kaynaklar.oturum, OTHER_SOURCE_SESSION);
    assert.equal(sourceDecision(sent.yapilandirma, 'Y1').karar, 'haric');
    assert.equal(sourceDecision(sent.yapilandirma, 'Y2').karar, 'otomatik');
  });
});

test('geciken taslağın özel bölüm ataması aynı kimlikle oluşturulan yeni bölüm için açık karar ister', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps: { ...deps, sourcesFlag: () => true } });
    const initial = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const savedSection = addCustomStructureSection(initial.yapilandirma, { baslik: 'Satın Alma Takibi' });
    const config = setSourceDecision(savedSection.config, 'Y1', 'ata', [savedSection.kimlik]);
    const taslak = { ...initial, yapilandirma: config, yerlesimOturumu: TEST_SOURCE_SESSION,
      kaynaklar: { oturum: TEST_SOURCE_SESSION, ekBilgi: false, belgeler: [{ kimlik: 'Y1' }] } };
    const reading = Promise.withResolvers();
    const delayed = Promise.withResolvers();
    const submissions = [];
    const studio = studioClient(t, 'yeniden-kullanilan-bolum-kimligi', async (url, init = {}) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/sources/' + TEST_SOURCE_SESSION)) return sourceSessionResponse();
      if (url.endsWith('/drafts') && init.method === 'GET') return Response.json({ taslaklar: [{ kimlik: taslak.kimlik }] });
      if (url.endsWith('/drafts') && init.method === 'POST') {
        submissions.push(JSON.parse(init.body));
        return failureResponse('TEST', 400);
      }
      reading.resolve();
      await delayed.promise;
      return Response.json({ taslak });
    });
    await waitForDraftRead(reading.promise);
    selectSourceSession(studio.get('onGenerate'), ['Y1']);
    const form = studio.get('onGenerate');
    const newSection = addCustomStructureSection(form.config, { baslik: 'Personel Eğitimi' });
    assert.equal(newSection.kimlik, savedSection.kimlik);
    await form.onChange(newSection.config);
    delayed.resolve();
    await setImmediate();
    const restored = studio.get('onGenerate');
    assert.deepEqual(sourceDecision(restored.config, 'Y1'), { karar: 'ata', bolumler: [] });
    await restored.onGenerate();
    assert.equal(submissions.length, 0);
    await restored.onChange(setSourceDecision(restored.config, 'Y1', 'ata', [newSection.kimlik]));
    await studio.get('onGenerate').onGenerate();
    assert.deepEqual(sourceDecision(submissions[0].yapilandirma, 'Y1'), { karar: 'ata', bolumler: [newSection.kimlik] });
  });
});

test('gezinmeden dönen kaynak kararı oluşturma isteğinde yöneticinin seçtiği kapsamı korur', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps: { ...deps, sourcesFlag: () => true } });
    const kapsam = (id) => ({ tur: 'proje', kimlikler: [id] });
    const initial = await generateStudioDraft({ deps, body: { yapilandirma: {
      ...REPORT_CONFIG, istek: { ...REPORT_CONFIG.istek, kapsam: kapsam('PRJ-KUZEY'), rapor_turu: 'aylik', ayrinti: 'kisa' },
      sunum: { ...REPORT_CONFIG.sunum, kapak: 'acik' }, kunye: { baslik: 'Dönem incelemesi' }
    } } });
    const taslak = { ...initial, kaynaklar: { oturum: TEST_SOURCE_SESSION, ekBilgi: false, belgeler: [{ kimlik: 'Y1' }] } };
    let sent;
    const studio = studioClient(t, 'gezinmede-kaynak-kararinin-kapsami', async (url, init = {}) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/sources/' + TEST_SOURCE_SESSION)) return sourceSessionResponse();
      if (url.endsWith('/drafts') && init.method === 'GET') return Response.json({ taslaklar: [{ kimlik: taslak.kimlik }] });
      if (url.endsWith('/drafts') && init.method === 'POST') {
        sent = JSON.parse(init.body);
        return failureResponse('TEST', 400);
      }
      return Response.json({ taslak });
    });
    await setImmediate();
    studio.select('yapilandir');
    selectSourceSession(studio.get('onGenerate'), ['Y1']);
    let form = studio.get('onGenerate');
    await form.onChange({ ...form.config, istek: { ...form.config.istek, kapsam: kapsam('PRJ-MELTEM') } });
    form = studio.get('onGenerate');
    await form.onChange(setSourceDecision(form.config, 'Y1', 'haric'));
    studio.remount();
    await setImmediate();
    selectSourceSession(studio.get('onGenerate'), ['Y1']);
    await studio.get('onGenerate').onGenerate();
    assert.deepEqual(sent.yapilandirma.istek.kapsam, kapsam('PRJ-MELTEM'));
    assert.equal(sourceDecision(sent.yapilandirma, 'Y1').karar, 'haric');
    assert.deepEqual(sent.yapilandirma.istek.donem, initial.yapilandirma.istek.donem);
    assert.equal(sent.yapilandirma.istek.rapor_turu, 'aylik');
    assert.equal(sent.yapilandirma.istek.ayrinti, 'kisa');
    assert.equal(sent.yapilandirma.sunum.kapak, 'acik');
    assert.equal(sent.yapilandirma.kunye.baslik, 'Dönem incelemesi');
  });
});

test('yeniden açılan notlu taslak ancak kullanıcı ek bilgiyi çıkarmayı kabul ederse yeniden üretilir', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const sourceDeps = { ...deps, sourcesFlag: () => true };
    const options = await loadStudioOptions({ deps: sourceDeps });
    const taslak = await generateStudioDraft({ deps: sourceDeps, body: { yapilandirma: REPORT_CONFIG, kaynaklar: { ekBilgi: 'Önceki yönetici notu.' } } });
    let sent;
    const studio = studioClient(t, 'ek-bilgi-onayi', async (url, init) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts') && init.method === 'GET') return Response.json({ taslaklar: [{ kimlik: taslak.kimlik }] });
      if (url.endsWith('/drafts')) {
        sent = JSON.parse(init.body);
        return failureResponse('TEST', 400);
      }
      return Response.json({ taslak });
    });
    await setImmediate();
    studio.select('yapilandir');
    const confirm = t.mock.method(window, 'confirm', () => false);
    await studio.get('onGenerate').onGenerate();
    assert.equal(sent, undefined);
    assert.match(confirm.mock.calls[0].arguments[0], /ek bilgi olmadan oluşturulsun mu/u);
    confirm.mock.mockImplementation(() => true);
    await studio.get('onGenerate').onGenerate();
    assert.equal(Object.hasOwn(sent, 'kaynaklar'), false);
  });
});

test('yeniden üretimde kaybolduğu doğrulanan oturum seçimi ile önceki bağlı taslak kaldırılır', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps: { ...deps, sourcesFlag: () => true } });
    const initial = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const taslak = { ...initial, kaynaklar: { oturum: TEST_SOURCE_SESSION, ekBilgi: false, belgeler: [{ kimlik: 'Y1' }] } };
    const studio = studioClient(t, 'kaybolan-kaynak-oturumu', async (url, init) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/sources/' + TEST_SOURCE_SESSION)) return sourceSessionResponse();
      if (url.endsWith('/drafts') && init.method === 'GET') return Response.json({ taslaklar: [{ kimlik: taslak.kimlik }] });
      if (url.endsWith('/drafts')) {
        assert.equal(JSON.parse(init.body).kaynaklar.oturum, TEST_SOURCE_SESSION);
        return failureResponse('SOURCE_SESSION_EXPIRED', 410);
      }
      return Response.json({ taslak });
    });
    await setImmediate();
    studio.select('yapilandir');
    const form = studio.get('onGenerate');
    assert.equal(form.sources.oturum, TEST_SOURCE_SESSION);
    form.onSourcesChange({ ...form.sources, dogrulandi: true });
    await studio.get('onGenerate').onGenerate();
    assert.equal(studio.stage(), 'yapilandir');
    assert.equal(studio.get('onGenerate').sources.oturum, null);
    assert.equal(studio.get('onGenerate').hasDraft, false);
    assert.equal(studio.get('onSelect').availability.duzenle, false);
  });
});

test('geciken taslak dönüşü seçili oturumdan çıkarılmış belgeye bağlı taslağı açmaz', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps: { ...deps, sourcesFlag: () => true } });
    const initial = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const taslak = { ...initial, kaynaklar: { oturum: TEST_SOURCE_SESSION, ekBilgi: false, belgeler: [{ kimlik: 'Y1' }] } };
    const reading = Promise.withResolvers();
    const response = Promise.withResolvers();
    const studio = studioClient(t, 'geciken-taslak-belgesi', async (url) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/sources/' + TEST_SOURCE_SESSION)) return sourceSessionResponse(['Y2']);
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: taslak.kimlik }] });
      reading.resolve();
      return response.promise;
    });
    await waitForDraftRead(reading.promise);
    const form = studio.get('onGenerate');
    form.onSourcesChange({ ...form.sources, oturum: TEST_SOURCE_SESSION, dogrulandi: true, belgeSayisi: 1,
      belgeKimlikleri: ['Y2'], sureSonu: performance.now() + 60000 }, { edited: true, synced: true });
    response.resolve(Response.json({ taslak }));
    await setImmediate();
    assert.equal(studio.stage(), 'yapilandir');
    assert.equal(studio.get('onSelect').availability.duzenle, false);
    assert.equal(studio.get('onGenerate').hasDraft, false);
  });
});

test('kaynak oturumu seçimini kaldırma yetki denetimi ve Stüdyo dönüşünde korunur', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps: { ...deps, sourcesFlag: () => true } });
    const initial = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const taslak = { ...initial, kaynaklar: { oturum: TEST_SOURCE_SESSION, ekBilgi: false, belgeler: [{ kimlik: 'Y1' }] } };
    const requests = [];
    const studio = studioClient(t, 'kullanici-kaynak-secimi', async (url, init) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/sources/' + TEST_SOURCE_SESSION)) return sourceSessionResponse();
      if (url.endsWith('/drafts') && init.method === 'GET') return Response.json({ taslaklar: [{ kimlik: taslak.kimlik }] });
      if (url.endsWith('/drafts')) {
        requests.push(JSON.parse(init.body));
        return failureResponse('STUDIO_GENERATION_SCOPE_CHANGED', 409, { neden: 'yetki' });
      }
      return Response.json({ taslak });
    });
    await setImmediate();
    studio.select('yapilandir');
    const form = studio.get('onGenerate');
    assert.equal(form.sources.oturum, TEST_SOURCE_SESSION);
    form.onSourcesChange({ ...form.sources, oturum: null, belgeSayisi: 0, belgeKimlikleri: [] }, { edited: true });
    await studio.get('onGenerate').onGenerate();
    studio.select('yapilandir');
    assert.equal(studio.get('onGenerate').sources.oturum, null);
    studio.remount();
    await setImmediate();
    studio.select('yapilandir');
    assert.equal(studio.get('onGenerate').sources.oturum, null);
    await studio.get('onGenerate').onGenerate();
    assert.equal(requests.length, 2);
    assert.ok(requests.every((body) => !Object.hasOwn(body, 'kaynaklar')));
  });
});

test('kaynaklı üretimden sonra geçici doğrulama hatasında onaylı taslağın başlığı da gizlenir', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps: { ...deps, sourcesFlag: () => true } });
    const initial = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const taslak = { ...initial, rapor: { ...initial.rapor, baslik: 'Kaynaklı karar raporu' }, durum: 'onaylandi',
      kaynaklar: { oturum: TEST_SOURCE_SESSION, ekBilgi: false, belgeler: [{ kimlik: 'Y1' }] } };
    let reads = 0;
    const studio = studioClient(t, 'kaynak-taslak-yeniden-dogrulama', async (url, init) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/sources/' + TEST_SOURCE_SESSION)) return sourceSessionResponse();
      if (url.endsWith('/drafts') && init.method === 'GET') return Response.json({ taslaklar: [{ kimlik: taslak.kimlik }] });
      if (url.endsWith('/drafts')) {
        assert.deepEqual(JSON.parse(init.body).kaynaklar.belgeKimlikleri, ['Y1', 'Y2']);
        return failureResponse('STUDIO_DRAFT_INVALIDATED', 409, { neden: 'kaynak' });
      }
      if (++reads === 2) return failureResponse('DATABASE_UNAVAILABLE', 503);
      return Response.json({ taslak });
    });
    await setImmediate();
    studio.select('yapilandir');
    const form = studio.get('onGenerate');
    form.onSourcesChange({ ...form.sources, dogrulandi: true, belgeSayisi: 2, belgeKimlikleri: ['Y1', 'Y2'],
      sureSonu: performance.now() + 60000 }, { edited: true, synced: true });
    await studio.get('onGenerate').onGenerate();
    assert.equal(reads, 2);
    assert.equal(studio.get('onSelect').availability.indir, false);
    assert.equal(studio.find((node) => node.props?.className?.startsWith?.('ers-timer')), null, 'doğrulanamayan taslağın süresi gösterilmez');
    assert.equal(studio.find((node) => node.props?.id === 'ers-title').props.children, 'Haftalık Faaliyet Raporu', 'doğrulanamayan taslağın başlığı yazılmaz');
    const retry = studio.find((node) => node.props?.action?.label === 'Taslağı yeniden doğrula');
    assert.ok(retry);
    await retry.props.action.onClick();
    assert.equal(reads, 3);
    assert.equal(studio.stage(), 'indir');
    assert.equal(studio.get('onDownload').draft.kimlik, taslak.kimlik);
    assert.equal(studio.find((node) => node.props?.id === 'ers-title').props.children, 'Kaynaklı karar raporu');
  });
});

test('taslak doğruluğu yeniden denetlenirken başlayan yükleme yapılandırmayı açık tutar', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps: { ...deps, sourcesFlag: () => true } });
    const initial = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const taslak = { ...initial, durum: 'onaylandi', kaynaklar: { oturum: TEST_SOURCE_SESSION, ekBilgi: false, belgeler: [{ kimlik: 'Y1' }] } };
    const verification = Promise.withResolvers();
    let reads = 0;
    const studio = studioClient(t, 'taslak-dogrularken-yukleme', async (url, init) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/sources/' + TEST_SOURCE_SESSION)) return sourceSessionResponse();
      if (url.endsWith('/drafts') && init.method === 'GET') return Response.json({ taslaklar: [{ kimlik: taslak.kimlik }] });
      if (url.endsWith('/drafts')) return failureResponse('STUDIO_DRAFT_INVALIDATED', 409, { neden: 'kaynak' });
      if (++reads === 2) return failureResponse('DATABASE_UNAVAILABLE', 503);
      if (reads === 3) return verification.promise;
      return Response.json({ taslak });
    });
    await setImmediate();
    studio.select('yapilandir');
    let form = studio.get('onGenerate');
    form.onSourcesChange({ ...form.sources, dogrulandi: true, belgeSayisi: 1, belgeKimlikleri: ['Y1'],
      sureSonu: performance.now() + 60000 }, { synced: true });
    await studio.get('onGenerate').onGenerate();
    const retry = studio.find((node) => node.props?.action?.label === 'Taslağı yeniden doğrula');
    const pending = retry.props.action.onClick();
    form = studio.get('onGenerate');
    form.onSourcesChange({ ...form.sources, yukleniyor: true }, { edited: true });
    assert.equal(studio.find((node) => node.props?.action?.label === 'Taslağı yeniden doğrula').props.action.disabled, true);
    verification.resolve(Response.json({ taslak }));
    await pending;
    assert.equal(studio.stage(), 'yapilandir');
    assert.equal(studio.get('onGenerate').sources.yukleniyor, true);
  });
});

test('kaynağı kaldırılmış son taslak yerine açılan önceki taslak açıkça bildirilir', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps });
    const latest = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const older = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const previous = { ...older, rapor: { ...older.rapor, baslik: 'Önceki karar raporu' } };
    let removed = false;
    const studio = studioClient(t, 'onceki-taslak-bildirimi', async (url) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: latest.kimlik }, { kimlik: previous.kimlik }] });
      if (url.endsWith(latest.kimlik)) return removed
        ? failureResponse('STUDIO_DRAFT_INVALIDATED', 409, { neden: 'kaynak' }) : Response.json({ taslak: latest });
      return Response.json({ taslak: previous });
    });
    await setImmediate();
    assert.equal(studio.get('onDocChange').draft.kimlik, latest.kimlik);
    removed = true;
    studio.remount();
    await setImmediate();
    assert.equal(studio.get('onDocChange').draft.kimlik, previous.kimlik);
    const notice = studio.find((node) => node.props?.title === 'Önceki taslak yerine başka bir taslak açıldı');
    assert.match(notice?.props.children, /Önceki karar raporu/u);
  });
});

test('gezinmede kesilen belge grubu Stüdyo dönüşünde görünür', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps: { ...deps, sourcesFlag: () => true } });
    const studio = studioClient(t, 'kesilen-belge-grubu', async (url) => Response.json(url.endsWith('/options') ? options : { taslaklar: [] }));
    await setImmediate();
    const form = studio.get('onGenerate');
    form.onSourcesChange({ ...form.sources, yukleniyor: true }, { edited: true });
    form.onSourcesChange({ ...form.sources, yukleniyor: false }, { cleanup: true, interrupted: true });
    studio.remount();
    await setImmediate();
    assert.ok(studio.find((node) => node.props?.title === 'Belge yükleme grubu yarıda kesildi'));
  });
});

test('gönderilmemiş ek bilgi sayfadan ayrılma uyarısı verir', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps: { ...deps, sourcesFlag: () => true } });
    const studio = studioClient(t, 'ek-bilgi-gezinme', async (url) => Response.json(url.endsWith('/options') ? options : { taslaklar: [] }));
    await setImmediate();
    const form = studio.get('onGenerate');
    let blocked = false;
    const event = { preventDefault() { blocked = true; } };
    studio.beforeUnload(event);
    assert.equal(blocked, false);
    form.onSourcesChange({ ...form.sources, ekBilgi: 'Henüz gönderilmemiş yönetici notu.' }, { edited: true });
    studio.beforeUnload(event);
    assert.equal(blocked, true);
  });
});

test('gönderilmemiş belge yerleşimi sayfa yenilenmeden önce ayrılma uyarısı verir', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps: { ...deps, sourcesFlag: () => true } });
    const studio = studioClient(t, 'gonderilmemis-belge-yerlesimi', async (url) => Response.json(url.endsWith('/options') ? options : { taslaklar: [] }));
    await setImmediate();
    selectSourceSession(studio.get('onGenerate'), ['Y1']);
    const form = studio.get('onGenerate');
    const event = { preventDefault: t.mock.fn() };
    studio.beforeUnload(event);
    assert.equal(event.preventDefault.mock.callCount(), 0);
    await form.onChange(setSourceDecision(form.config, 'Y1', 'haric'));
    studio.beforeUnload(event);
    assert.equal(event.preventDefault.mock.callCount(), 1);
  });
});

test('üretim taslağı okunurken değiştirilen ek bilgi açık ve düzenlenebilir kalır', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps: { ...deps, sourcesFlag: () => true } });
    const taslak = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const reading = Promise.withResolvers();
    const pendingResponse = Promise.withResolvers();
    let reads = 0;
    const studio = studioClient(t, 'uretimi-denetlerken-ek-bilgi', async (url, init = {}) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts') && init.method === 'GET') return Response.json({ taslaklar: [] });
      if (url.endsWith('/drafts')) return new Response(`event: kabul\ndata: ${JSON.stringify({ taslakKimligi: taslak.kimlik })}\n\n`,
        { headers: { 'content-type': 'text/event-stream' } });
      if (++reads === 1) return failureResponse('STUDIO_DRAFT_NOT_FOUND', 404);
      reading.resolve();
      return pendingResponse.promise;
    });
    await setImmediate();
    await studio.get('onGenerate').onGenerate();
    const retry = studio.find((node) => node.props?.action?.label === 'Bu üretimin taslağını denetle');
    const pending = retry.props.action.onClick();
    await waitForDraftRead(reading.promise);
    const form = studio.get('onGenerate');
    form.onSourcesChange({ ...form.sources, ekBilgi: 'Denetim sırasında yazılan not.' }, { edited: true });
    pendingResponse.resolve(Response.json({ taslak }));
    await pending;
    assert.equal(studio.stage(), 'yapilandir');
    assert.equal(studio.get('onGenerate').sources.ekBilgi, 'Denetim sırasında yazılan not.');
  });
});

test('kayıt beklerken kaynak seçimi veya not değişirse önceki üretim isteği gönderilmez', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps: { ...deps, sourcesFlag: () => true } });
    const taslak = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const saving = Promise.withResolvers();
    const pendingSave = Promise.withResolvers();
    let attempts = 0;
    const studio = studioClient(t, 'kayit-sirasinda-kaynak', async (url, init = {}) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts') && init.method === 'GET') return Response.json({ taslaklar: [{ kimlik: taslak.kimlik }] });
      if (url.endsWith('/drafts')) {
        attempts += 1;
        return failureResponse('AI_UNAVAILABLE', 503);
      }
      if (init.method === 'PATCH') {
        saving.resolve();
        return pendingSave.promise;
      }
      return Response.json({ taslak });
    });
    await setImmediate();
    const workspace = studio.get('onDocChange');
    const document = structuredClone(workspace.doc);
    document.bolumler[0].bloklar[0].parcalar[0].metin += ' Son değerlendirme sürdü.';
    workspace.onDocChange(document);
    studio.select('yapilandir');
    const pending = studio.get('onGenerate').onGenerate();
    await saving.promise;
    const form = studio.get('onGenerate');
    form.onSourcesChange({ ...form.sources, ekBilgi: 'Kayıt sırasında yazılan not.' }, { edited: true });
    pendingSave.resolve(Response.json({ durum: { ...taslak, surum: taslak.surum + 1 } }));
    await pending;
    assert.equal(studio.stage(), 'yapilandir');
    assert.equal(attempts, 0);
  });
});

test('kayıt yanıtı, ek kaynak atıflarını ve kompozisyonu aynı taslak sürümünde günceller', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps });
    const original = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const originalSection = original.bolumler[0];
    const taslak = { ...original, bolumler: [{ ...originalSection, kanitlar: ['B1'], ozgunEkKaynakAtiflari: ['B1'] }, ...original.bolumler.slice(1)] };
    const composition = { ...taslak.kompozisyon, rapor: { ...taslak.kompozisyon.rapor, rapor_basligi: 'Güncel kompozisyon' } };
    let reads = 0;
    const studio = studioClient(t, 'guncel-atiflar', async (url, init) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: taslak.kimlik }] });
      if (init.method === 'PATCH') return Response.json({ durum: {
        surum: 2, incelemeSurumu: 2, durum: 'taslak', onay: null, kompozisyon: composition,
        bolumler: [{ kimlik: originalSection.kimlik, kanitlar: [], duzenlendi: true, incelendi: false }]
      } });
      reads += 1;
      return Response.json({ taslak });
    });
    await setImmediate();
    const editor = studio.get('onDocChange');
    const updated = structuredClone(editor.doc);
    updated.bolumler[0].one_cikan_tespit = 'Değiştirilen metin.';
    editor.onDocChange(updated);
    studio.select('incele');
    await setImmediate();
    const { draft } = studio.get('onReviewed');
    assert.equal(draft.surum, 2);
    assert.deepEqual(draft.bolumler[0].kanitlar, []);
    assert.deepEqual(draft.bolumler[0].ozgunEkKaynakAtiflari, ['B1']);
    assert.deepEqual(draft.kompozisyon, composition);
    assert.equal(reads, 1, 'otomatik kayıttan sonra ek okuma yapılmaz');
  });
});

test('üretim taslağını denetleme ve aşama geçişleri süren kaynak yüklemesini kesmez', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps: { ...deps, sourcesFlag: () => true } });
    const önceki = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const yeni = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const recovery = Promise.withResolvers();
    let reads = 0;
    const studio = studioClient(t, 'kaynak-yukleme-ve-gezinme', async (url, init) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts') && init.method === 'GET') return Response.json({ taslaklar: [{ kimlik: önceki.kimlik }] });
      if (url.endsWith('/drafts')) return new Response(`event: kabul\ndata: ${JSON.stringify({ taslakKimligi: yeni.kimlik })}\n\n`,
        { headers: { 'content-type': 'text/event-stream' } });
      if (url.endsWith(önceki.kimlik)) return Response.json({ taslak: önceki });
      assert.ok(url.endsWith(yeni.kimlik));
      reads += 1;
      if (reads === 1) return failureResponse('STUDIO_DRAFT_NOT_FOUND', 404);
      if (reads === 2) return recovery.promise;
      return Response.json({ taslak: yeni });
    });
    const retry = () => studio.find((node) => node.props?.action?.label === 'Bu üretimin taslağını denetle').props.action;
    const setUploading = (yukleniyor) => {
      const form = studio.get('onGenerate');
      form.onSourcesChange({ ...form.sources, yukleniyor }, { edited: yukleniyor });
    };
    await setImmediate();
    studio.select('yapilandir');
    await studio.get('onGenerate').onGenerate();
    assert.equal(reads, 1);
    studio.select('yapilandir');
    setUploading(true);
    assert.equal(studio.get('onSelect').availability.incele, false);
    assert.equal(studio.get('onGenerate').canResume, false);
    assert.equal(retry().disabled, true);
    await retry().onClick();
    assert.equal(reads, 1);

    setUploading(false);
    assert.equal(studio.get('onSelect').availability.incele, true);
    assert.equal(studio.get('onGenerate').canResume, true);
    const pending = retry().onClick();
    assert.equal(reads, 2);
    setUploading(true);
    recovery.resolve(Response.json({ taslak: yeni }));
    await pending;
    assert.equal(studio.stage(), 'yapilandir');
    assert.equal(studio.get('onGenerate').sources.yukleniyor, true);
    setUploading(false);
    await retry().onClick();
    assert.equal(studio.get('onDocChange').draft.kimlik, yeni.kimlik);
  });
});

test('kayıt canlı tespiti kırpmaz; yeniden üretim ve gezinme başarısız kayıttaki metni korur', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps });
    const initial = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const draftId = initial.kimlik;
    const operations = [];
    let saveFailure = null;
    const studio = studioClient(t, 'taslak-kurtarma', async (url, init = {}) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts') && init.method === 'GET') return Response.json({ taslaklar: [{ kimlik: draftId }] });
      if (url.endsWith('/drafts')) {
        operations.push('üretim');
        const taslak = await generateStudioDraft({ deps, body: JSON.parse(init.body) });
        return new Response(`event: taslak\ndata: ${JSON.stringify({ taslak })}\n\n`, { headers: { 'content-type': 'text/event-stream' } });
      }
      if (init.method === 'PATCH') {
        operations.push('kayıt');
        if (saveFailure) return failureResponse(...saveFailure);
        const durum = await saveStudioDraft({ draftId, deps, body: JSON.parse(init.body) });
        return Response.json({ durum });
      }
      if (url.endsWith(draftId)) return Response.json({ taslak: await readStudioDraft({ draftId, deps }) });
      assert.fail(`Beklenmeyen istek: ${url}`);
    });
    await setImmediate();
    const setHighlight = (value) => {
      const workspace = studio.get('onDocChange');
      const doc = structuredClone(workspace.doc);
      doc.bolumler[0].one_cikan_tespit = value;
      workspace.onDocChange(doc);
    };
    setHighlight('Risk ');
    await studio.get('flushSave').flushSave();
    assert.equal(studio.get('onDocChange').doc.bolumler[0].one_cikan_tespit, 'Risk ');
    assert.equal(studio.get('onDocChange').draft.belge.bolumler[0].one_cikan_tespit, 'Risk');
    setHighlight('Risk arttı.');
    studio.select('yapilandir');
    saveFailure = ['DATABASE_UNAVAILABLE', 503];
    await studio.get('onGenerate').onGenerate();
    assert.deepEqual(operations, ['kayıt', 'kayıt']);
    studio.remount();
    await setImmediate();
    assert.equal(studio.stage(), 'duzenle');
    assert.equal(studio.get('onDocChange').doc.bolumler[0].one_cikan_tespit, 'Risk arttı.');
    assert.equal(studio.find((node) => node.props?.action?.label === 'Yeniden kaydet')?.props.title, 'Düzenleme kaydedilemedi');
    saveFailure = null;
    studio.select('yapilandir');
    await studio.get('onGenerate').onGenerate();
    assert.deepEqual(operations.slice(-2), ['kayıt', 'üretim']);
    assert.equal((await readStudioDraft({ draftId, deps })).belge.bolumler[0].one_cikan_tespit, 'Risk arttı.');

    setHighlight('Süresi dolan oturumun metni.');
    saveFailure = ['SESSION_REQUIRED', 401];
    await studio.get('flushSave').flushSave();
    assert.equal(studio.stage(), 'yapilandir');
    assert.equal(studio.get('onSelect').availability.duzenle, false);
    assert.equal(studio.find((node) => Object.hasOwn(panelProps(node), 'onDocChange')), null);
  });
});

test('geçici taslak okuma hatası kullanıcıya aynı taslağı yeniden açma seçeneği verir', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps });
    const draft = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    let reads = 0;
    const studio = studioClient(t, 'taslak-okuma', async (url) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: draft.kimlik }] });
      assert.ok(url.endsWith(draft.kimlik));
      reads += 1;
      return reads === 1 ? failureResponse('DATABASE_UNAVAILABLE', 503) : Response.json({ taslak: draft });
    });
    await setImmediate();
    assert.equal(studio.stage(), 'yapilandir');
    studio.find((node) => node.props?.action?.label === 'Taslağı açmayı yeniden dene').props.action.onClick();
    studio.stage();
    await setImmediate();
    assert.equal(studio.stage(), 'duzenle');
    assert.equal(reads, 2);
  });
});

test('üretim istek gövdesi İstanbul haftası değişse de gösterilen tarih çiftini taşır', async (t) => {
  const previewAt = Date.parse('2026-12-06T20:59:59Z');
  let now = previewAt;
  t.mock.method(Date, 'now', () => now);
  let request;
  const studio = studioClient(t, 'gosterilen-donem', async (url, init = {}) => {
    if (url.endsWith('/options')) return Response.json({ durum: 'acik', modeller: [{ kimlik: 'dengeli' }], kapsam: { ekip: [{ deger: 'tum_ekip' }] } });
    if (init.method === 'GET') return Response.json({ taslaklar: [] });
    request = JSON.parse(init.body).yapilandirma;
    return failureResponse('DATABASE_UNAVAILABLE', 503);
  });
  await setImmediate();
  const props = studio.get('onGenerate');
  assert.equal(props.report.cover.period, '30 Kasım – 6 Aralık 2026');
  now += 2000;
  await props.onGenerate();
  const dates = { baslangic: '2026-11-30', bitis: '2026-12-06' };
  assert.deepEqual(request.istek.donem, dates);
  const { baslangic, bitis } = validateStudioConfig(request, { now: new Date(previewAt + 2000) }).istek.donem;
  assert.deepEqual({ baslangic, bitis }, dates);
});

test('üretim kabul alınmadan kesilince başka sekmenin aynı yapılandırmadaki taslağı açılmaz', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    t.mock.method(Date, 'now', () => deps.now().getTime());
    const options = await loadStudioOptions({ deps });
    let otherDraft;
    const studio = studioClient(t, 'diger-sekme', async (url, init = {}) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts') && init.method === 'GET') {
        return Response.json({ taslaklar: otherDraft ? [{ kimlik: otherDraft.kimlik }] : [] });
      }
      if (init.method === 'POST') {
        otherDraft = await generateStudioDraft({ deps, body: JSON.parse(init.body) });
        throw new TypeError('Bağlantı kesildi.');
      }
      return Response.json({ taslak: otherDraft });
    });
    await setImmediate();
    await studio.get('onGenerate').onGenerate();
    assert.ok(otherDraft, 'Diğer sekmede bir taslak tamamlandı.');
    assert.equal(studio.stage(), 'yapilandir');
    assert.equal(studio.get('onGenerate').hasDraft, false);
    assert.ok(studio.find((node) => node.props?.title === 'İşlem tamamlanamadı'));
  });
});

test('kurtarma okuması iptal edilince üretim sonucu belirsiz kalır ve aynı taslak açıkça denetlenebilir', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    t.mock.method(Date, 'now', () => deps.now().getTime());
    const options = await loadStudioOptions({ deps });
    const recoveryStarted = Promise.withResolvers();
    const recovery = Promise.withResolvers();
    let generated;
    let reads = 0;
    const studio = studioClient(t, 'iptal-kurtarma', async (url, init = {}) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts') && init.method === 'GET') return Response.json({ taslaklar: [] });
      if (init.method === 'POST') {
        generated = await generateStudioDraft({ deps, body: JSON.parse(init.body) });
        return new Response(`event: kabul\ndata: ${JSON.stringify({ taslakKimligi: generated.kimlik })}\n\n`,
          { headers: { 'content-type': 'text/event-stream' } });
      }
      assert.ok(url.endsWith(generated.kimlik));
      if (++reads === 1) {
        recoveryStarted.resolve();
        return recovery.promise;
      }
      return Response.json({ taslak: generated });
    });
    await setImmediate();
    const run = studio.get('onGenerate').onGenerate();
    try {
      await Promise.race([recoveryStarted.promise, run.then(() => assert.fail('Taslak okunmadı.'))]);
      studio.get('onCancel').onCancel();
    } finally {
      recovery.resolve(Response.json({ taslak: generated }));
      await run;
    }
    assert.equal(studio.stage(), 'yapilandir');
    const notice = studio.find((node) => node.props?.title === 'Oluşturma isteği durduruldu');
    assert.match(notice.props.children, /kaydedilmiş olabilir/u);
    await notice.props.action.onClick();
    assert.equal(studio.get('onDocChange').draft.kimlik, generated.kimlik);
  });
});

test('kaydı işleyen sunucunun yanıtı kaybolduğunda gezinme aynı belgeyi çakışmasız açar', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps });
    const draft = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const draftId = draft.kimlik;
    const studio = studioClient(t, 'kayip-kayit-yaniti', async (url, init = {}) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: draftId }] });
      if (init.method === 'PATCH') {
        await saveStudioDraft({ draftId, deps, body: JSON.parse(init.body) });
        throw new TypeError('Kayıt yanıtı kayboldu.');
      }
      return Response.json({ taslak: await readStudioDraft({ draftId, deps }) });
    });
    await setImmediate();
    const workspace = studio.get('onDocChange');
    const doc = structuredClone(workspace.doc);
    doc.bolumler[0].bloklar[0].parcalar[0].metin = 'Sunucuya kaydedilen yeni metin.';
    workspace.onDocChange(doc);
    studio.remount();
    await setImmediate();
    const resumed = studio.get('onDocChange');
    assert.equal(resumed.draft.surum, draft.surum + 1);
    assert.equal(resumed.readOnly, false);
    assert.equal(resumed.documentSaved, true);
    assert.deepEqual(resumed.doc, doc);
  });
});

for (const lateSuccess of [false, true]) test(lateSuccess
  ? 'yolda ömrü dolan başarılı okuma taslağı veya gezinme kopyasını açmaz'
  : 'süresi dolmuş taslağın hata yanıtı gezinme kopyasını açmaz', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    let elapsed = performance.now();
    t.mock.method(performance, 'now', () => elapsed);
    const options = await loadStudioOptions({ deps });
    const draft = { ...await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } }), kalanMs: 1000 };
    const delayed = Promise.withResolvers();
    const reading = Promise.withResolvers();
    let reads = 0;
    const studio = studioClient(t, 'sureli-kurtarma', async (url, init = {}) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: draft.kimlik }] });
      if (init.method === 'PATCH') return failureResponse('DATABASE_UNAVAILABLE', 503);
      if (++reads > 1) { reading.resolve(); return delayed.promise; }
      return Response.json({ taslak: draft });
    });
    await setImmediate();
    const workspace = studio.get('onDocChange');
    const doc = structuredClone(workspace.doc);
    doc.bolumler[0].bloklar[0].parcalar[0].metin = 'Sunucuya yazılamayan metin.';
    workspace.onDocChange(doc);
    studio.remount();
    await setImmediate();
    try {
      assert.equal(reads, 2);
      await waitForDraftRead(reading.promise);
      elapsed += 1001;
    } finally {
      delayed.resolve(lateSuccess ? Response.json({ taslak: draft, okumaIslemMs: 0 }) : failureResponse('STUDIO_DRAFT_EXPIRED', 410));
    }
    await setImmediate();
    assert.equal(studio.stage(), 'yapilandir');
    assert.equal(studio.get('onGenerate').hasDraft, false);
  });
});

test('rıza geri çekme başarısız olursa bu sırada tamamlanan kayıt sonraki sürümde kullanılır', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps });
    const draft = await generateStudioDraft({ deps, body: {
      yapilandirma: { ...REPORT_CONFIG, istek: { ...REPORT_CONFIG.istek, notlar: 'dahil' } }
    } });
    const draftId = draft.kimlik;
    const saveGate = Promise.withResolvers();
    const saveStarted = Promise.withResolvers();
    const deleteGate = Promise.withResolvers();
    const versions = [];
    const studio = studioClient(t, 'riza-kayit', async (url, init = {}) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: draftId }] });
      if (init.method === 'DELETE') return deleteGate.promise;
      if (init.method === 'PATCH') {
        const body = JSON.parse(init.body);
        versions.push(body.surum);
        if (versions.length === 1) { saveStarted.resolve(); await saveGate.promise; }
        return Response.json({ durum: await saveStudioDraft({ draftId, deps, body }) });
      }
      return Response.json({ taslak: draft });
    });
    const edit = (metin) => {
      const workspace = studio.get('onDocChange');
      const doc = structuredClone(workspace.doc);
      doc.bolumler[0].bloklar[0].parcalar[0].metin = metin;
      workspace.onDocChange(doc);
      return workspace.flushSave();
    };
    await setImmediate();
    const save = edit('Birinci kayıt.');
    let withdrawal;
    try {
      await Promise.race([saveStarted.promise, save.then(() => assert.fail('Kayıt beklemeye alınmadı.'))]);
      studio.select('yapilandir');
      const form = studio.get('onGenerate');
      withdrawal = form.onChange({ ...form.config, istek: { ...form.config.istek, notlar: 'haric' } });
      assert.equal(studio.get('onGenerate').busy, true);
      saveGate.resolve();
      await save;
    } finally {
      saveGate.resolve();
      deleteGate.resolve(failureResponse('DATABASE_UNAVAILABLE', 503));
      await Promise.all([save, withdrawal]);
    }
    assert.equal(studio.get('onGenerate').busy, false);
    studio.select('duzenle');
    await edit('İkinci kayıt.');
    assert.deepEqual(versions, [1, 2]);
    assert.equal(studio.get('onDocChange').draft.surum, 3);
  });
});

test('rıza silme sürerken yeniden bağlanan Stüdyo notlu taslağı açmaz', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps });
    const draft = await generateStudioDraft({ deps, body: {
      yapilandirma: { ...REPORT_CONFIG, istek: { ...REPORT_CONFIG.istek, notlar: 'dahil' } }
    } });
    const deleteGate = Promise.withResolvers();
    let reads = 0;
    const studio = studioClient(t, 'riza-yeniden-baglanti', async (url, init = {}) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: draft.kimlik }] });
      if (init.method === 'DELETE') return deleteGate.promise;
      reads += 1;
      return Response.json({ taslak: draft });
    });
    await setImmediate();
    studio.select('yapilandir');
    const form = studio.get('onGenerate');
    const discard = form.onChange({ ...form.config, istek: { ...form.config.istek, notlar: 'haric' } });
    try {
      studio.remount();
      await setImmediate();
      assert.equal(reads, 1);
      assert.equal(studio.get('onGenerate').busy, true);
      assert.equal(studio.get('onGenerate').hasDraft, false);
    } finally {
      deleteGate.resolve(Response.json({ silindi: true }));
      await discard;
    }
    assert.equal(studio.get('onGenerate').config.istek.notlar, 'haric');
    assert.ok(studio.find((node) => node.props?.title === 'Rıza geri çekildi'));
    assert.equal(studio.get('onGenerate').busy, false);
  });
});

test('son üretim olayı kaybolursa bulunan yeni taslak ikinci bir yazım çağrısı olmadan açılır', async (t) => {
  await withStudioStack({}, async ({ deps, gateway }) => {
    t.mock.method(Date, 'now', () => deps.now().getTime());
    const options = await loadStudioOptions({ deps });
    let generated;
    const studio = studioClient(t, 'olay-kesintisi', async (url, init = {}) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts') && init.method === 'POST') {
        generated = await generateStudioDraft({ deps, body: JSON.parse(init.body) });
        return new Response(`event: kabul\ndata: ${JSON.stringify({ taslakKimligi: generated.kimlik })}\n\nevent: asama\ndata: {"asama":"taslak","durum":"tamamlandi"}\n\n`, {
          headers: { 'content-type': 'text/event-stream' }
        });
      }
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: generated ? [{ kimlik: generated.kimlik }] : [] });
      return Response.json({ taslak: await readStudioDraft({ draftId: generated.kimlik, deps }) });
    });
    await setImmediate();
    await studio.get('onGenerate').onGenerate();
    assert.equal(studio.stage(), 'duzenle');
    assert.equal(studio.get('onDocChange').draft.kimlik, generated.kimlik);
    assert.equal(gateway.calls.length, 1);
  });
});

test('yeniden üretim yalnızca kendi evrelerini gösterir: hızlı iptal, yineleme ve geç gelen olay öncekini karıştırmaz', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps });
    let current = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    current = await readStudioDraft({ draftId: current.kimlik, deps });
    const reviewed = await saveStudioDraft({ draftId: current.kimlik, deps, body: { surum: current.surum, incelemeSurumu: current.incelemeSurumu,
      inceleme: current.belge.bolumler.map(({ kimlik }) => ({ bolum: kimlik, incelendi: true })) } });
    await approveStudioDraft({ draftId: current.kimlik, deps, body: { surum: reviewed.surum, incelemeSurumu: reviewed.incelemeSurumu, beyan: true } });
    const encoder = new TextEncoder();
    const runs = [];
    const { gozlem } = await import('../src/features/ai/reports/executive/studioClient.js');
    const events = [];
    gozlem.evre = callback => events.push(callback);
    t.after(() => { delete gozlem.evre; });
    const studio = studioClient(t, 'yeniden-uretim-evreleri', async (url, init = {}) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts') && init.method === 'POST') {
        const run = {};
        const body = new ReadableStream({ start(controller) { run.controller = controller; } });
        // Tarayıcı iptalde okumayı bitirir; bu çalıştırmada bekleyen okuma boş bir yaşam işaretiyle uyandırılır.
        init.signal.addEventListener('abort', () => run.controller.enqueue(encoder.encode(': iptal\n\n')), { once: true });
        run.stage = async (asama, durum) => {
          run.controller.enqueue(encoder.encode(`event: asama\ndata: ${JSON.stringify({ asama, durum })}\n\n`));
          await setImmediate();
        };
        runs.push(run);
        return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
      }
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: current.kimlik }] });
      return Response.json({ taslak: await readStudioDraft({ draftId: current.kimlik, deps }) });
    });
    await setImmediate();
    const stages = () => studio.get('generation').generation.stages;
    const done = () => [...studio.get('done').done].sort();
    const cancel = () => studio.get('onCancel').onCancel();
    studio.select('yapilandir');
    assert.deepEqual(done(), ['duzenle', 'incele', 'olustur'], 'onaylı taslağın adımları tamamlanmıştır');

    const first = studio.get('onGenerate').onGenerate();
    await setImmediate();
    assert.equal(studio.stage(), 'olustur');
    assert.deepEqual(done(), ['yapilandir'], 'yeni üretim önceki raporun adımlarını göstermez');
    assert.deepEqual(stages(), {});
    for (const [asama, durum] of [['yapilandirma', 'tamamlandi'], ['kanit', 'tamamlandi'], ['plan', 'tamamlandi'], ['yazim', 'basladi']]) {
      await runs[0].stage(asama, durum);
    }
    assert.deepEqual(stages(), { yapilandirma: 'tamamlandi', kanit: 'tamamlandi', plan: 'tamamlandi', yazim: 'basladi' });
    cancel();
    // İptalle aynı anda gelen son evre işlenmez.
    events[0]({ asama: 'taslak', durum: 'basladi' });
    await first;
    assert.equal(studio.stage(), 'duzenle');
    assert.deepEqual(done(), ['incele', 'olustur', 'yapilandir'], 'iptalden sonra gösterge korunan taslağa döner');

    for (let index = 1; index <= 2; index += 1) {
      studio.select('yapilandir');
      const next = studio.get('onGenerate').onGenerate();
      await setImmediate();
      assert.deepEqual(stages(), {}, `${index}. yineleme boş başlar`);
      assert.deepEqual(done(), ['yapilandir']);
      events[0]({ asama: 'yazim', durum: 'tamamlandi' });
      assert.deepEqual(stages(), {}, 'ilk üretimin geç gelen evresi yeni göstergeye yazılmaz');
      await runs[index].stage('yapilandirma', 'basladi');
      assert.deepEqual(stages(), { yapilandirma: 'basladi' });
      cancel();
      await next;
    }
    assert.equal(runs.length, 3);
    assert.equal(studio.get('onDocChange').draft.durum, 'onaylandi', 'iptal edilen üretimler onaylı taslağı değiştirmez');
  });
});

test('varsayılan dönem aynı İstanbul tarih aralığına çözüldüğünde kaydedilen döneme eşittir', () => {
  const now = new Date('2026-12-02T12:00:00Z');
  const later = new Date('2027-01-04T12:00:00Z');
  for (const rapor_turu of ['haftalik', 'aylik']) {
    const config = { ...REPORT_CONFIG, istek: { ...REPORT_CONFIG.istek, rapor_turu } };
    const { baslangic, bitis } = validateStudioConfig(config, { now }).istek.donem;
    const saved = { ...config, istek: { ...config.istek, donem: { baslangic, bitis } } };
    assert.equal(sameStudioConfig(saved, config, { now }), true);
    assert.ok(sameStudioConfig({ ...saved, kunye: { baslik: 'Risk Özeti' } },
      { ...config, kunye: { baslik: ' Risk Özeti ', alt_baslik: ' ' } }, { now }));
    assert.equal(sameStudioConfig({ ...saved, kunye: { baslik: 'Risk Özeti' } },
      { ...config, kunye: { baslik: 'Riskler' } }, { now }), false);
    assert.equal(sameStudioConfig(saved, config, { now: later }), false);
    assert.ok(sameStudioConfig({ ...saved, yazim: { yonetici_istegi: 'Riskleri vurgula.' } },
      { ...config, yazim: { yonetici_istegi: ' Riskleri vurgula. ' } }, { now }));
    assert.equal(sameStudioConfig({ ...saved, yazim: { yonetici_istegi: 'Riskleri vurgula.' } },
      { ...config, yazim: { yonetici_istegi: 'Sonuçları vurgula.' } }, { now }), false);
  }
});

test('birden çok gezinme kurtarılan düzenlemeyi yeni sürüme taşımaz ve yeniden üretim yapılabilir', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps });
    const draft = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const { kimlik: draftId, surum } = draft;
    const writes = [];
    const studio = studioClient(t, 'eski-duzenleme-kurtarma', async (url, init = {}) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (init.method === 'GET' && url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: draftId }] });
      if (init.method === 'PATCH') {
        writes.push(JSON.parse(init.body).surum);
        return failureResponse('DATABASE_UNAVAILABLE', 503);
      }
      if (init.method === 'POST') {
        writes.push('üretim');
        const taslak = await generateStudioDraft({ deps, body: JSON.parse(init.body) });
        return new Response(`event: taslak\ndata: ${JSON.stringify({ taslak })}\n\n`, { headers: { 'content-type': 'text/event-stream' } });
      }
      return Response.json({ taslak: await readStudioDraft({ draftId, deps }) });
    });
    await setImmediate();
    const recovered = structuredClone(studio.get('onDocChange').doc);
    recovered.bolumler[0].one_cikan_tespit = 'Bu sekmedeki metin';
    studio.get('onDocChange').onDocChange(recovered);
    const remote = structuredClone(draft.belge);
    remote.bolumler[1].bloklar[0].parcalar[0].metin = 'Başka sekmede kaydedilen metin';
    await saveStudioDraft({ draftId, deps, body: { surum, belge: remote } });
    for (let visit = 0; visit < 2; visit += 1) {
      studio.remount();
      await setImmediate();
      const workspace = studio.get('onDocChange');
      assert.equal(workspace.doc.bolumler[0].one_cikan_tespit, 'Bu sekmedeki metin');
      assert.equal(workspace.readOnly, true);
      assert.equal(await workspace.flushSave(), null);
      studio.select('incele');
      assert.equal(studio.get('onApprove').readOnly, true);
    }
    assert.deepEqual(writes, [surum]);
    assert.deepEqual((await readStudioDraft({ draftId, deps })).belge.bolumler[1], remote.bolumler[1]);
    studio.select('yapilandir');
    await studio.get('onGenerate').onGenerate();
    assert.deepEqual(writes, [surum, 'üretim']);
    assert.notEqual(studio.get('onDocChange').draft.kimlik, draftId);
  });
});

test('geçersiz düzenleme onaylanan yeniden üretimi durdurmaz ve çift istek gönderilmez', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps });
    const draft = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const save = Promise.withResolvers();
    const started = Promise.withResolvers();
    let generations = 0;
    const studio = studioClient(t, 'gecersiz-duzenleme', async (url, init = {}) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (init.method === 'GET' && url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: draft.kimlik }] });
      if (init.method === 'PATCH') { started.resolve(); return save.promise; }
      if (init.method === 'POST') {
        generations += 1;
        return failureResponse('DATABASE_UNAVAILABLE', 503);
      }
      return Response.json({ taslak: draft });
    });
    const confirm = t.mock.method(globalThis.window, 'confirm', () => true);
    await setImmediate();
    const document = structuredClone(draft.belge);
    // Eksik anlatı yerelde bekler. Bileşensiz taslakta açık düzen ise sunucuda reddedilir.
    document.bolumler[0].bilesenler = [];
    await assert.rejects(saveStudioDraft({ deps, draftId: draft.kimlik, body: { surum: draft.surum, belge: document } }),
      (error) => error.details?.kod === 'STUDIO_EDIT_LAYOUT');
    studio.get('onDocChange').onDocChange(document);
    studio.select('yapilandir');
    const { onGenerate } = studio.get('onGenerate');
    const preparing = onGenerate();
    let duplicate;
    try {
      await Promise.race([started.promise, preparing.then(() => assert.fail('Kayıt isteği başlamadı.'))]);
      duplicate = onGenerate();
      assert.equal(confirm.mock.callCount(), 1);
    } finally {
      save.resolve(failureResponse('STUDIO_EDIT_INVALID', 400));
      await Promise.all([preparing, duplicate]);
    }
    assert.equal(generations, 1);
    assert.equal(studio.get('onDocChange').doc, document, 'başarısız yeni üretim çalışma kopyasını korur');
  });
});

test('inceleme çakışması aşama değiştirince sürer ve geciken onay kullanıcının seçimini değiştirmez', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps });
    const draft = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const { kimlik: draftId, surum } = draft;
    const missing = draft.bolumler[0].kimlik;
    const save = (body) => saveStudioDraft({ draftId, deps, body });
    const reviewed = await save({ surum, incelemeSurumu: draft.incelemeSurumu,
      inceleme: draft.bolumler.map(({ kimlik }) => ({ bolum: kimlik, incelendi: true })) });
    let gate;
    const posted = Promise.withResolvers();
    const studio = studioClient(t, 'onay-gezinme', async (url, init = {}) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: draftId }] });
      if (url.endsWith('/approval')) {
        try {
          const durum = await approveStudioDraft({ draftId, deps, body: JSON.parse(init.body) });
          posted.resolve();
          if (gate) await gate.promise;
          return Response.json({ durum });
        } catch (error) {
          assert.equal(error.code, 'STUDIO_VERSION_CONFLICT');
          return failureResponse(error.code, error.status, error.details);
        }
      }
      if (init.method === 'PATCH') return Response.json({ durum: await save(JSON.parse(init.body)) });
      return Response.json({ taslak: await readStudioDraft({ draftId, deps }) });
    });
    await setImmediate();
    studio.select('incele');
    await setImmediate();
    const approve = () => {
      const { draft: current, onApprove } = studio.get('onApprove');
      return onApprove(current.surum, current.incelemeSurumu);
    };
    await save({ surum, incelemeSurumu: reviewed.incelemeSurumu, inceleme: [{ bolum: missing, incelendi: false }] });
    assert.equal(await approve(), false);
    studio.select('duzenle');
    assert.equal(studio.get('onDocChange').readOnly, true);
    const indicator = studio.find((node) => node.type?.name === 'SaveIndicator');
    assert.equal(indicator.type(indicator.props).props.className, 'ers-save is-error');
    assert.equal(await studio.get('flushSave').flushSave(), null);
    studio.select('incele');
    assert.equal(studio.get('onApprove').readOnly, true);
    await studio.find((node) => node.props?.action?.label === 'Güncel sürümü yükle').props.action.onClick();
    assert.deepEqual(studio.get('onApprove').draft.bolumler.filter(({ incelendi }) => !incelendi).map(({ kimlik }) => kimlik), [missing]);
    await studio.get('onReviewed').onReviewed(missing, true, surum);
    gate = Promise.withResolvers();
    try {
      const pending = approve();
      await Promise.race([posted.promise, pending.then(() => assert.fail('Onay yanıtı bekletilemedi.'))]);
      studio.select('yapilandir');
      gate.resolve();
      assert.equal(await pending, true);
      assert.equal(studio.stage(), 'yapilandir');
      assert.equal(studio.get('onSelect').availability.indir, true);
    } finally { gate.resolve(); }
  });
});

test('geç gelen onay, geri yüklenmiş sürüm okunurken düzenleme aşamasını değiştirmez', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps });
    const initial = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const draftId = initial.kimlik;
    const save = (body) => saveStudioDraft({ draftId, deps, body });
    const edited = structuredClone(initial.belge);
    edited.bolumler[0].one_cikan_tespit = 'Güncellenen tespit';
    const { surum, incelemeSurumu } = await save({ surum: 1, belge: edited });
    const reviewed = await save({ surum, incelemeSurumu, inceleme: edited.bolumler.map(({ kimlik }) => ({ bolum: kimlik, incelendi: true })) });
    const receipt = Promise.withResolvers();
    const approveGate = Promise.withResolvers();
    const reading = Promise.withResolvers();
    const readGate = Promise.withResolvers();
    let restored = false;
    const studio = studioClient(t, 'onay-geri-yukleme', async (url, init = {}) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: draftId }] });
      if (url.endsWith('/approval')) {
        const durum = await approveStudioDraft({ draftId, deps, body: JSON.parse(init.body) });
        receipt.resolve();
        await approveGate.promise;
        return Response.json({ durum });
      }
      if (init.method === 'PATCH') {
        const durum = await save(JSON.parse(init.body));
        restored = true;
        return Response.json({ durum });
      }
      if (restored) { reading.resolve(); await readGate.promise; }
      return Response.json({ taslak: await readStudioDraft({ draftId, deps }) });
    });
    try {
      await setImmediate();
      studio.select('incele');
      await setImmediate();
      const approval = studio.get('onApprove').onApprove(surum, reviewed.incelemeSurumu);
      await Promise.race([receipt.promise, approval.then(() => assert.fail('Onay sunucuya ulaşmadı.'))]);
      studio.select('duzenle');
      const restore = studio.get('onRestore').onRestore(1);
      await Promise.race([reading.promise, restore.then(() => assert.fail('Geri yüklenen sürüm okunmadı.'))]);
      approveGate.resolve();
      assert.equal(await approval, false);
      assert.equal(studio.stage(), 'duzenle');
      readGate.resolve();
      await restore;
      assert.equal(studio.get('onDocChange').draft.surum, 3);
      assert.equal(studio.get('onDocChange').doc.bolumler[0].one_cikan_tespit, initial.belge.bolumler[0].one_cikan_tespit);
    } finally {
      approveGate.resolve();
      readGate.resolve();
    }
  });
});

for (const restoreRevision of [false, true]) {
  test(restoreRevision ? 'eski inceleme yanıtı yeni geri yüklenen belgeyi engellemez'
    : 'eski incelemeden dönen sürüm çakışması güncel düzenlemeyi kilitlemez', async (t) => {
    await withStudioStack({}, async ({ deps }) => {
      const options = await loadStudioOptions({ deps });
      const initial = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
      const draftId = initial.kimlik;
      const save = (body) => saveStudioDraft({ draftId, deps, body });
      const edited = structuredClone(initial.belge);
      edited.bolumler[0].one_cikan_tespit = 'Güncellenen tespit';
      await save({ surum: initial.surum, belge: edited });
      const reviewSent = Promise.withResolvers();
      const reviewResponse = Promise.withResolvers();
      const reloadStarted = Promise.withResolvers();
      const reloadResponse = Promise.withResolvers();
      let restoring = false;
      const studio = studioClient(t, restoreRevision ? 'eski-inceleme-geri-yukleme' : 'eski-inceleme-cakismasi', async (url, init = {}) => {
        if (url.endsWith('/options')) return Response.json(options);
        if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: draftId }] });
        if (init.method === 'PATCH') {
          const body = JSON.parse(init.body);
          if (body.inceleme) {
            const durum = restoreRevision ? await save(body) : null;
            reviewSent.resolve(durum);
            return reviewResponse.promise;
          }
          const durum = await save(body);
          restoring = Boolean(body.geriYukle);
          return Response.json({ durum });
        }
        if (restoring) {
          reloadStarted.resolve();
          await reloadResponse.promise;
        }
        return Response.json({ taslak: await readStudioDraft({ draftId, deps }) });
      });
      try {
        await setImmediate();
        studio.select('incele');
        await setImmediate();
        const { draft, onReviewed } = studio.get('onReviewed');
        const review = onReviewed(draft.bolumler[0].kimlik, true, draft.surum);
        const reviewStatus = await Promise.race([reviewSent.promise, review.then(() => assert.fail('İnceleme isteği başlamadı.'))]);
        studio.select('duzenle');
        const workspace = studio.get('onDocChange');
        if (restoreRevision) {
          const pendingRestore = workspace.onRestore(1);
          await Promise.race([reloadStarted.promise, pendingRestore.then(() => assert.fail('Geri yükleme sonrası okuma başlamadı.'))]);
          reviewResponse.resolve(Response.json({ durum: reviewStatus }));
          await review;
          reloadResponse.resolve();
          await pendingRestore;
          assert.deepEqual(studio.get('onDocChange').doc, initial.belge);
        } else {
          const next = structuredClone(workspace.doc);
          next.bolumler[0].one_cikan_tespit = 'Yeni sürüm';
          workspace.onDocChange(next);
          assert.equal((await workspace.flushSave()).surum, 3);
          reviewResponse.resolve(failureResponse('STUDIO_VERSION_CONFLICT', 409));
          assert.equal(await review, false);
          assert.equal(studio.get('onDocChange').doc, next);
        }
        assert.equal(studio.get('onDocChange').draft.surum, 3);
        assert.equal(studio.get('onDocChange').readOnly, false);
      } finally {
        reviewResponse.resolve(failureResponse('STUDIO_VERSION_CONFLICT', 409));
        reloadResponse.resolve();
      }
    });
  });
}

test('onay sırasında gelen inceleme isteği sırada kalır ve kaydedilmiş önizleme düzenlemeye kadar onaylı kalır', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps });
    const initial = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const draftId = initial.kimlik;
    const approved = Promise.withResolvers();
    const delivery = Promise.withResolvers();
    let held = true;
    let reviews = 0;
    const studio = studioClient(t, 'onay-inceleme-sirasi', async (url, init = {}) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: draftId }] });
      if (url.endsWith('/approval')) {
        const durum = await approveStudioDraft({ draftId, deps, body: JSON.parse(init.body) });
        if (held) { approved.resolve(); await delivery.promise; }
        return Response.json({ durum });
      }
      if (init.method === 'PATCH') {
        const body = JSON.parse(init.body);
        if (body.inceleme) reviews += 1;
        return Response.json({ durum: await saveStudioDraft({ draftId, deps, body }) });
      }
      return Response.json({ taslak: await readStudioDraft({ draftId, deps }) });
    });
    const review = (id, selected) => {
      const { onReviewed, draft } = studio.get('onReviewed');
      return onReviewed(id, selected, draft.surum);
    };
    const approve = () => {
      const { draft, onApprove } = studio.get('onApprove');
      return onApprove(draft.surum, draft.incelemeSurumu);
    };
    await setImmediate();
    const workspace = studio.get('onDocChange');
    const edited = structuredClone(workspace.doc);
    edited.bolumler[0].one_cikan_tespit = 'Yöneticinin tespiti ';
    workspace.onDocChange(edited);
    studio.select('incele');
    await setImmediate();
    for (const { kimlik } of edited.bolumler) assert.equal(await review(kimlik, true), true);
    const first = edited.bolumler[0].kimlik;
    const pending = approve();
    try {
      await Promise.race([approved.promise, pending.then(() => assert.fail('Onay yanıtı bekletilemedi.'))]);
      studio.select('duzenle');
      studio.select('incele');
      await setImmediate();
      const unreview = review(first, false);
      await setImmediate();
      assert.equal(reviews, edited.bolumler.length);
      delivery.resolve();
      assert.equal(await pending, true);
      assert.equal(await unreview, true);
      assert.notEqual(studio.get('onApprove').draft.durum, 'onaylandi');
    } finally {
      held = false;
      delivery.resolve();
      await pending;
    }
    assert.equal(await review(first, true), true);
    assert.equal(await approve(), true);
    assert.equal(studio.stage(), 'indir');
    studio.select('duzenle');
    const saved = studio.get('onDocChange');
    assert.equal(saved.draft.durum, 'onaylandi');
    assert.notEqual(saved.doc, saved.draft.belge);
    assert.equal(saved.documentSaved, true);
    saved.onDocChange({ ...saved.doc });
    assert.equal(studio.get('onDocChange').documentSaved, false);
    await saved.flushSave();
  });
});

test('iptal edilen indirme, onayı kaldırılmış taslağı yüklediğinde boş aşama bırakmaz', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps });
    const draft = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const exposed = { ...draft, durum: 'onaylandi' };
    const recoveryStarted = Promise.withResolvers();
    const recovery = Promise.withResolvers();
    let reads = 0;
    const studio = studioClient(t, 'indirme-kurtarma', async (url) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: draft.kimlik }] });
      if (url.endsWith('/document')) return failureResponse('STUDIO_NOT_APPROVED', 409);
      if (++reads === 1) return Response.json({ taslak: exposed });
      recoveryStarted.resolve();
      return recovery.promise;
    });
    await setImmediate();
    assert.equal(studio.stage(), 'indir');
    const controller = new AbortController();
    const download = studio.get('onDownload').onDownload({ signal: controller.signal });
    try {
      await Promise.race([recoveryStarted.promise, download.then(() => assert.fail('Güncel taslak istenmedi.'))]);
      controller.abort();
    } finally {
      recovery.resolve(Response.json({ taslak: draft }));
      await download;
    }
    assert.equal(studio.stage(), 'incele');
    assert.equal(studio.get('onSelect').availability.indir, false);
    assert.equal(studio.get('onApprove').draft.durum, draft.durum);

    const request = Promise.withResolvers();
    const view = mountComponent(StudioDownload, { draft: exposed, onDownload: () => request.promise });
    try {
      const button = findElement(view.output, (node) => node.props?.className === 'ers-generate ers-download-button');
      const attempt = button.props.onClick();
      findElement(view.render(), (node) => node.props?.className === 'btn ers-download-cancel').props.onClick();
      request.resolve({ ok: false, code: 'REQUEST_CANCELLED', message: 'İndirme iptal edildi.' });
      await attempt;
      assert.equal(findElement(view.render(), (node) => node.props?.className === 'ers-field-error'), null);
    } finally {
      request.resolve(null);
      view.unmount();
    }
  });
});

test('başarısız güncel taslak okuması bilinen geçersiz onayı kaldırır ve yeniden okuma sunar', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps });
    const draft = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    let reads = 0;
    const studio = studioClient(t, 'indirme-yeniden-oku', async (url) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: draft.kimlik }] });
      if (url.endsWith('/document')) return failureResponse('STUDIO_NOT_APPROVED', 409);
      reads += 1;
      if (reads === 1) return Response.json({ taslak: { ...draft, durum: 'onaylandi', onay: { surum: draft.surum } } });
      if (reads < 4) return failureResponse('DATABASE_UNAVAILABLE', 503);
      return Response.json({ taslak: draft });
    });
    await setImmediate();
    await studio.get('onDownload').onDownload();
    assert.equal(studio.stage(), 'incele');
    assert.equal(studio.get('onApprove').draft.onay, null);
    assert.equal(studio.get('onSelect').availability.indir, false);
    const reload = () => studio.find((node) => node.props?.action?.label === 'Güncel sürümü yükle').props.action.onClick();
    await reload();
    await reload();
    assert.equal(reads, 4);
    assert.equal(studio.find((node) => node.props?.action?.label === 'Güncel sürümü yükle'), null);
  });
});

test('indirme kurtarması beklerken seçilen Yapılandır aşaması taslak yenilense de korunur', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps });
    const draft = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const reading = Promise.withResolvers();
    const refreshed = Promise.withResolvers();
    let reads = 0;
    const studio = studioClient(t, 'indirme-yapilandir', async (url) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: draft.kimlik }] });
      if (url.endsWith('/document')) return failureResponse('STUDIO_NOT_APPROVED', 409);
      if (++reads === 1) return Response.json({ taslak: { ...draft, durum: 'onaylandi' } });
      reading.resolve();
      return refreshed.promise;
    });
    await setImmediate();
    const download = studio.get('onDownload').onDownload();
    try {
      await Promise.race([reading.promise, download.then(() => assert.fail('Güncel taslak istenmedi.'))]);
      studio.select('yapilandir');
    } finally {
      refreshed.resolve(Response.json({ taslak: draft }));
      await download;
    }
    assert.equal(studio.get('onSelect').availability.indir, false);
    assert.equal(studio.stage(), 'yapilandir');
  });
});

test('kayıtları değişen onaylı taslak kullanılabilir kalır ve veri anı altı çizili bildirilir', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps });
    const draft = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    let kayitlarDegisti = false;
    const studio = studioClient(t, 'degisen-kayitlar', async (url) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: draft.kimlik }] });
      return Response.json({ taslak: { ...draft, durum: 'onaylandi', kayitlarDegisti } });
    });
    const notice = () => studio.find((node) => findElement(node.props?.title, (part) => part.type === 'u'));
    await setImmediate();
    assert.equal(notice(), null);
    kayitlarDegisti = true;
    studio.remount();
    await setImmediate();
    const { title, tone, children } = notice().props;
    assert.equal(findElement(title, (part) => part.type === 'u').props.children, draft.rapor.veriAni);
    assert.equal(tone, 'uyari');
    assert.ok(String(children).includes('Kapsamdaki kayıtlar bu andan sonra değişti'));
    assert.equal(studio.get('onSelect').done.has('incele'), true);
    assert.deepEqual([studio.get('onSelect').availability.incele, studio.get('onSelect').availability.indir], [true, true]);
    studio.select('duzenle');
    assert.equal(studio.get('onDocChange').readOnly, false);
  });
});

test('Görünür başlık kaldırıldığında açık Stüdyonun yöntem notu kayıt ve onayda güncellenir', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps });
    const initial = await generateStudioDraft({ deps, body: { yapilandirma: { ...REPORT_CONFIG,
      yapi: { kip: 'ozel', bolumler: REPORT_CANONICAL_NARRATIVE_SECTIONS.map((kimlik) => ({ kimlik,
        ...(kimlik === 'oncelikler' ? { baslik: 'Devreden öncelikler' } : {}) })) }
    } } });
    const draftId = initial.kimlik;
    const studio = studioClient(t, 'guncel-yontem-notu', async (url, init) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: draftId }] });
      const body = init.body && JSON.parse(init.body);
      if (url.endsWith('/approval')) return Response.json({ durum: await approveStudioDraft({ draftId, deps, body }) });
      if (init.method === 'PATCH') return Response.json({ durum: await saveStudioDraft({ draftId, deps, body }) });
      return Response.json({ taslak: await readStudioDraft({ draftId, deps }) });
    });
    await setImmediate();
    const workspace = studio.get('onDocChange');
    assert.match(workspace.draft.sunum.kaynakNotu, /Bölüm .*yönetici tarafından belirlenmiştir/u);
    const belge = structuredClone(workspace.doc);
    const priorities = belge.bolumler.find(({ kimlik }) => kimlik === 'oncelikler');
    assert.ok(priorities.bloklar.length, 'Yeniden adlandırılan bölüm başlangıçta rapora girmeli.');
    priorities.bloklar = [];
    priorities.one_cikan_tespit = null;
    workspace.onDocChange(belge);
    const saved = await workspace.flushSave();
    assert.equal(saved.sunum.kaynakNotu, (await readStudioDraft({ draftId, deps })).sunum.kaynakNotu);
    assert.doesNotMatch(saved.sunum.kaynakNotu, /Bölüm .*yönetici tarafından belirlenmiştir/u);
    studio.select('incele');
    await setImmediate();
    for (const { kimlik, bloklar } of belge.bolumler) {
      if (bloklar.length) assert.equal(await studio.get('onReviewed').onReviewed(kimlik, true, saved.surum), true);
    }
    const { draft, onApprove } = studio.get('onApprove');
    assert.equal(await onApprove(draft.surum, draft.incelemeSurumu), true);
    const approved = studio.get('onDownload').draft;
    assert.equal(approved.sunum.kaynakNotu, (await readStudioDraft({ draftId, deps })).sunum.kaynakNotu);
  });
});

for (const [title, externalReview] of [
  ['Belirsiz işaret kararı okunurken yeni yerel kayıt eski sonucu devre dışı bırakır', false],
  ['Belirsiz işaret kararı başka penceredeki inceleme sürümüyle çakışır', true]
]) {
  test(title, async (t) => {
    const gateway = studioGateway(({ messages }) => {
      const response = JSON.parse(writerResponseFor(messages));
      response.iddialar[0].sinif = 'gecersiz_sinif';
      return { text: JSON.stringify(response) };
    });
    await withStudioStack({ gateway }, async ({ deps }) => {
      const options = await loadStudioOptions({ deps });
      const initial = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
      const [issue] = initial.sorunluIddialar;
      const draftId = initial.kimlik;
      const reading = Promise.withResolvers();
      const readback = Promise.withResolvers();
      let reads = 0;
      const studio = studioClient(t, externalReview ? 'baska-pencerede-inceleme' : 'yerel-kayit-ve-karar', async (url, init) => {
        if (url.endsWith('/options')) return Response.json(options);
        if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: draftId }] });
        if (init.method === 'PATCH') {
          const body = JSON.parse(init.body);
          if (!body.sorunKararlari) return Response.json({ durum: await saveStudioDraft({ draftId, deps, body }) });
          if (!externalReview) await saveStudioDraft({ draftId, deps, body });
          throw new TypeError('İşaret kararı için bağlantı kesildi.');
        }
        if (++reads === 1) return Response.json({ taslak: initial });
        reading.resolve();
        return readback.promise;
      });
      await setImmediate();
      const workspace = studio.get('onKeepIssue');
      const decision = workspace.onKeepIssue(issue.kimlik, true, initial.surum);
      let obsolete;
      const clock = new AbortController();
      const deadline = wait(5000, null, { signal: clock.signal }).then(() => assert.fail('Karar okuması beklerken kayıt zamanında tamamlanmadı.'));
      try {
        await Promise.race([reading.promise, deadline, decision.then(() => assert.fail('Belirsiz karar sunucudan okunmadı.'))]);
        if (externalReview) {
          const section = initial.belge.bolumler.find(({ kimlik }) => kimlik !== issue.bolum);
          await saveStudioDraft({ draftId, deps, body: { surum: initial.surum, incelemeSurumu: initial.incelemeSurumu,
            inceleme: [{ bolum: section.kimlik, incelendi: true }] } });
        } else {
          obsolete = await readStudioDraft({ draftId, deps });
          const belge = structuredClone(workspace.doc);
          const section = belge.bolumler.find(({ kimlik }) => kimlik === issue.bolum);
          section.bloklar[0].parcalar = [{ metin: 'Yönetici bu ifadeyi doğrulanabilir biçimde güncelledi.' }];
          workspace.onDocChange(belge);
          const saved = await Promise.race([workspace.flushSave(), deadline]);
          assert.equal(saved.surum, initial.surum + 1);
          // Eski sürüme verilen karar yeni içeriğe aktarılmaz; düzenleme de işareti kapatmaz.
          assert.equal(saved.sorunluIddialar[0].durum, 'acik');
          assert.equal(saved.sorunluIddialar[0].alinti, issue.alinti);
        }
      } finally {
        clock.abort();
        readback.resolve(Response.json({ taslak: obsolete ?? await readStudioDraft({ draftId, deps }) }));
      }
      assert.equal(await decision, false);
      if (!externalReview) {
        const current = studio.get('onKeepIssue').draft;
        assert.equal(current.surum, initial.surum + 1);
        assert.equal(current.sorunluIddialar[0].durum, 'acik');
      }
      assert.equal(studio.get('onKeepIssue').readOnly, externalReview);
      assert.equal(Boolean(studio.find((node) => node.props?.title === 'Taslak başka bir pencerede değişti')), externalReview);
    });
  });
}

test('bekleyen kayıt eski geri yükleme hedefini düşürse kullanıcıdan onay istenmez', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps });
    const initial = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const draftId = initial.kimlik;
    const doc = structuredClone(initial.belge);
    for (let surum = 1; surum < 12; surum += 1) {
      doc.bolumler[0].one_cikan_tespit = `Tespit ${surum}`;
      await saveStudioDraft({ draftId, deps, body: { surum, belge: doc } });
    }
    const requests = [];
    const studio = studioClient(t, 'gecmis-siniri', async (url, init = {}) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: draftId }] });
      if (init.method === 'PATCH') {
        const body = JSON.parse(init.body);
        requests.push(body);
        return Response.json({ durum: await saveStudioDraft({ draftId, deps, body }) });
      }
      return Response.json({ taslak: await readStudioDraft({ draftId, deps }) });
    });
    const confirm = t.mock.method(globalThis.window, 'confirm', () => true);
    await setImmediate();
    doc.bolumler[0].one_cikan_tespit = 'Son düzenleme';
    studio.get('onDocChange').onDocChange(doc);
    assert.equal(studio.get('onRestore').historyPending, true);
    await studio.get('onRestore').onRestore(1);
    assert.equal(confirm.mock.callCount(), 0);
    assert.equal(requests.length, 1);
    assert.equal(studio.get('onRestore').draft.revizyonlar[0].surum, 2);
    await studio.get('onRestore').onRestore(2);
    assert.equal(confirm.mock.callCount(), 1);
    assert.deepEqual(requests[1], { surum: 13, geriYukle: 2 });
  });
});

test('aynı adlı seçili projelerin çıkarma düğmeleri proje koduyla ayırt edilir', () => {
  const config = defaultStudioConfig();
  config.istek.kapsam = { tur: 'projeler', kimlikler: ['a', 'b'] };
  const options = { kapsam: { projeler: [
    { deger: 'a', etiket: 'Pilot Proje', ust: 'P-01' }, { deger: 'b', etiket: 'Pilot Proje', ust: 'P-02' }
  ] } };
  let next;
  const configure = mountComponent(StudioConfigure, { report: studioReportPlan({ config, options }), config, options, now: Date.now(), onChange: (value) => { next = value; } });
  const scope = findElement(configure.output, (node) => node.type?.name === 'ScopeField');
  const picker = mountComponent(scope.type, scope.props);
  try {
    const first = findElement(picker.output, (node) => node.props?.['aria-label'] === 'Pilot Proje (P-01) projesini çıkar');
    const second = findElement(picker.output, (node) => node.props?.['aria-label'] === 'Pilot Proje (P-02) projesini çıkar');
    assert.ok(first && second);
    second.props.onClick();
    assert.deepEqual(next.istek.kapsam.kimlikler, ['a']);
  } finally {
    picker.unmount();
    configure.unmount();
  }
});

test('yetki yeniden doğrulanamadığında önceki taslak üretim ekranından geri açılmaz', async (t) => {
  for (const cancelled of [false, true]) await t.test(cancelled ? 'iptal' : 'zaman aşımı', async (subtest) => {
    await withStudioStack({}, async ({ deps }) => {
      const options = await loadStudioOptions({ deps });
      const taslak = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
      const recheck = Promise.withResolvers();
      const started = Promise.withResolvers();
      let regenerating = false;
      const studio = studioClient(subtest, 'yetki-yeniden-denetim', async (url, init = {}) => {
        if (url.endsWith('/options')) return Response.json(options);
        if (url.endsWith('/drafts') && init.method === 'GET') return Response.json({ taslaklar: [{ kimlik: taslak.kimlik }] });
        if (url.endsWith('/drafts')) {
          regenerating = true;
          const data = { kod: 'STUDIO_GENERATION_SCOPE_CHANGED', ayrinti: { neden: 'yetki' } };
          return new Response('event: hata\ndata: ' + JSON.stringify(data) + '\n\n', {
            headers: { 'content-type': 'text/event-stream' }
          });
        }
        if (!regenerating) return Response.json({ taslak });
        init.signal.addEventListener('abort', () => recheck.reject(init.signal.reason), { once: true });
        started.resolve();
        return recheck.promise;
      });
      await setImmediate();
      assert.equal(studio.get('onDocChange').draft.kimlik, taslak.kimlik);
      studio.select('yapilandir');
      const pending = studio.get('onGenerate').onGenerate();
      await Promise.race([started.promise, pending.then(() => assert.fail('Yetki denetimi başlamadı.'))]);
      assert.equal(studio.find((node) => node.props?.className?.startsWith?.('ers-timer')), null, 'doğrulanamayan taslağın süresi gösterilmez');
      if (cancelled) studio.get('onCancel').onCancel();
      else recheck.resolve(failureResponse('AI_TIMEOUT', 504));
      await pending;
      assert.equal(studio.stage(), 'yapilandir');
      assert.equal(studio.get('onSelect').availability.duzenle, false);
      assert.equal(studio.get('onSelect').availability.incele, false);
      assert.equal(studio.find((node) => node.props?.className?.startsWith?.('ers-timer')), null, 'doğrulanamayan taslağın süresi gösterilmez');
    });
  });
});

test('geciken değişikliksiz kayıt yeni inceleme sürümünü geri almaz', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps });
    const taslak = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const { kimlik: draftId, surum } = taslak;
    const reviewResponse = Promise.withResolvers();
    const saveResponse = Promise.withResolvers();
    const reviewStarted = Promise.withResolvers();
    const saveStarted = Promise.withResolvers();
    const remembered = await readStudioDraft({ draftId, deps });
    const subject = remembered.bolumler[0].kimlik;
    const studio = studioClient(t, 'geciken-kayit', async (url, init = {}) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: draftId }] });
      if (init.method !== 'PATCH') return Response.json({ taslak: remembered });
      const body = JSON.parse(init.body);
      if (body.inceleme) {
        reviewStarted.resolve(body);
        return reviewResponse.promise;
      }
      const durum = await saveStudioDraft({ draftId, deps, body });
      saveStarted.resolve(durum);
      return saveResponse.promise;
    });
    await setImmediate();
    studio.select('incele');
    await setImmediate();
    const review = studio.get('onReviewed').onReviewed(subject, true, surum);
    const reviewBody = await Promise.race([reviewStarted.promise, review.then(() => assert.fail('İnceleme başlamadı.'))]);
    studio.select('duzenle');
    const workspace = studio.get('onDocChange');
    const doc = structuredClone(workspace.doc);
    doc.bolumler[0].one_cikan_tespit += ' ';
    workspace.onDocChange(doc);
    const save = workspace.flushSave();
    try {
      const stale = await Promise.race([saveStarted.promise, save.then(() => assert.fail('Kayıt başlamadı.'))]);
      assert.equal(stale.surum, surum);
      const reviewed = await saveStudioDraft({ draftId, deps, body: reviewBody });
      reviewResponse.resolve(Response.json({ durum: reviewed }));
      assert.equal(await review, true);
      saveResponse.resolve(Response.json({ durum: stale }));
      await save;
      const current = studio.get('onDocChange').draft;
      assert.equal(current.surum, surum);
      assert.equal(current.incelemeSurumu, reviewed.incelemeSurumu);
      assert.equal(current.bolumler[0].incelendi, true);
    } finally {
      reviewResponse.resolve(failureResponse('DATABASE_UNAVAILABLE', 503));
      saveResponse.resolve(failureResponse('DATABASE_UNAVAILABLE', 503));
      await Promise.allSettled([save, review]);
    }
  });
});

test('yanıtı kaybolan kayıt doğrulanır ve istek sürerken eklenen metin de kaydedilir', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps });
    const initial = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const committed = Promise.withResolvers();
    const disconnected = Promise.withResolvers();
    const versions = [];
    const studio = studioClient(t, 'kesilen-kayit', async (url, init = {}) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: initial.kimlik }] });
      if (init.method === 'PATCH') {
        const body = JSON.parse(init.body);
        versions.push(body.surum);
        const durum = await saveStudioDraft({ deps, draftId: initial.kimlik, body });
        if (versions.length === 1) {
          committed.resolve();
          await disconnected.promise;
          throw new TypeError('Bağlantı kesildi');
        }
        return Response.json({ durum });
      }
      return Response.json({ taslak: await readStudioDraft({ deps, draftId: initial.kimlik }) });
    });
    await setImmediate();
    const workspace = studio.get('onDocChange');
    const first = structuredClone(workspace.doc);
    first.bolumler[0].bloklar[0].parcalar[0].metin = 'Birinci düzenleme.';
    workspace.onDocChange(first);
    const pending = workspace.flushSave();
    await Promise.race([committed.promise, pending.then(() => assert.fail('İlk kayıt beklenmeden tamamlandı.'))]);
    const second = structuredClone(first);
    second.bolumler[0].bloklar[0].parcalar[0].metin = 'Birinci ve ikinci düzenleme.';
    studio.get('onDocChange').onDocChange(second);
    disconnected.resolve();
    const saved = await pending;
    assert.deepEqual(versions, [1, 2]);
    assert.equal(saved.surum, 3);
    assert.deepEqual(saved.belge, second);
    assert.equal(studio.get('onDocChange').documentSaved, true);
  });
});

test('gecikmiş notlu taslak okuması başlık değişikliğini rıza geri çekme olarak yorumlamaz', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps });
    const taslak = await generateStudioDraft({ deps, body: { yapilandirma: {
      ...REPORT_CONFIG, istek: { ...REPORT_CONFIG.istek, notlar: 'dahil' }
    } } });
    const reading = Promise.withResolvers();
    const deferred = Promise.withResolvers();
    const studio = studioClient(t, 'yapilandirma-ve-taslak', async (url) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: taslak.kimlik }] });
      reading.resolve();
      return deferred.promise;
    });
    const confirm = t.mock.method(window, 'confirm', () => false);
    await waitForDraftRead(reading.promise);
    const form = studio.get('onGenerate');
    await form.onChange({ ...form.config, kunye: { baslik: 'Yeni yapılandırma' } });
    deferred.resolve(Response.json({ taslak }));
    await setImmediate();
    assert.equal(studio.stage(), 'yapilandir');
    assert.equal(studio.get('onGenerate').hasDraft, true);
    assert.equal(studio.get('onGenerate').config.kunye.baslik, 'Yeni yapılandırma');
    const current = studio.get('onGenerate');
    await current.onChange({ ...current.config, kunye: { baslik: 'İkinci başlık' } });
    assert.equal(confirm.mock.callCount(), 0);
    assert.equal(studio.get('onGenerate').config.kunye.baslik, 'İkinci başlık');
    studio.get('onGenerate').onResume();
    assert.equal(studio.stage(), 'duzenle');
    assert.equal(studio.get('onDocChange').draft.kimlik, taslak.kimlik);
  });
});

test('üretim kurtarması oturum süresi dolduğunda önceki taslağı bırakır', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps });
    const taslak = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const id = 'A1b2C3d4E5f6G7h8I9j0K1l2';
    const studio = studioClient(t, 'uretim-kurtarma-oturum', async (url, init = {}) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts') && init.method === 'GET') return Response.json({ taslaklar: [{ kimlik: taslak.kimlik }] });
      if (url.endsWith('/drafts')) return new Response(`event: kabul\ndata: ${JSON.stringify({ taslakKimligi: id })}\n\n`, {
        headers: { 'content-type': 'text/event-stream' }
      });
      if (url.endsWith(id)) return failureResponse('SESSION_REQUIRED', 401);
      return Response.json({ taslak });
    });
    await setImmediate();
    studio.select('yapilandir');
    await studio.get('onGenerate').onGenerate();
    assert.equal(studio.stage(), 'yapilandir');
    assert.equal(studio.get('onGenerate').hasDraft, false);
    assert.equal(studio.get('onSelect').availability.duzenle, false);
  });
});

for (const navigateAway of [false, true]) test(navigateAway
  ? 'gezinme, belirsiz yazımın doğrulama bilgisini ve sonraki düzenlemeyi korur'
  : 'eksik yazım yanıtından sonra sonraki düzenleme doğrulanan sürümle kaydedilir', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps });
    const { kimlik: draftId } = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const writes = [];
    let failedReads = navigateAway ? 2 : 1;
    const studio = studioClient(t, navigateAway ? 'belirsiz-yazim-gezinme' : 'belirsiz-yazim-duzenleme', async (url, init = {}) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: draftId }] });
      if (init.method === 'PATCH') {
        const body = JSON.parse(init.body);
        writes.push(body.surum);
        const durum = await saveStudioDraft({ draftId, deps, body });
        return Response.json({ durum: writes.length === 1 ? { surum: durum.surum } : durum });
      }
      if (writes.length === 1 && failedReads > 0) {
        failedReads -= 1;
        return failureResponse('DATABASE_UNAVAILABLE', 503);
      }
      return Response.json({ taslak: await readStudioDraft({ draftId, deps }) });
    });
    await setImmediate();
    const edit = (message) => {
      const workspace = studio.get('onDocChange');
      const doc = structuredClone(workspace.doc);
      doc.bolumler[0].bloklar[0].parcalar[0].metin = message;
      workspace.onDocChange(doc);
      return doc;
    };
    edit('Yanıtı tamamlanmayan ilk kayıt.');
    assert.equal(await studio.get('flushSave').flushSave(), null);
    assert.deepEqual(writes, [1]);
    assert.ok(studio.find((node) => node.props?.action?.label === 'Yeniden kaydet'));
    const latest = edit('İlk yazımdan sonraki yerel metin.');
    if (navigateAway) {
      studio.remount();
      await setImmediate();
      const reopened = studio.get('onDocChange');
      assert.deepEqual(writes, [1], 'sunucu durumu doğrulanmadan ikinci yazım yapılmaz');
      assert.equal(reopened.draft.surum, 2);
      assert.equal(reopened.readOnly, false);
      assert.deepEqual(reopened.doc, latest);
    }
    await studio.get('flushSave').flushSave();
    assert.deepEqual(writes, [1, 2]);
    assert.deepEqual((await readStudioDraft({ draftId, deps })).belge, latest);
    assert.equal(studio.get('onDocChange').documentSaved, true);
  });
});

test('inceleme yanıtı kaybolduğunda aynı bölüm doğrulanır ve başarılı tekrar eski hatayı temizler', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps });
    const initial = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const { kimlik: draftId, surum } = initial;
    let reviewAttempt = 0;
    let failRead = false;
    const studio = studioClient(t, 'inceleme-yaniti', async (url, init = {}) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: draftId }] });
      if (init.method === 'PATCH') {
        if (++reviewAttempt === 3) return failureResponse('DATABASE_UNAVAILABLE', 503);
        try {
          const durum = await saveStudioDraft({ draftId, deps, body: JSON.parse(init.body) });
          if (reviewAttempt === 1) { failRead = true; throw new TypeError('İnceleme yanıtı kayboldu.'); }
          return Response.json({ durum });
        } catch (error) {
          if (error instanceof TypeError) throw error;
          return failureResponse(error.code, error.status);
        }
      }
      if (failRead) { failRead = false; return failureResponse('DATABASE_UNAVAILABLE', 503); }
      return Response.json({ taslak: await readStudioDraft({ draftId, deps }) });
    });
    await setImmediate();
    studio.select('incele');
    await setImmediate();
    const mark = (section) => studio.get('onReviewed').onReviewed(section, true, surum);
    const [first, second] = initial.bolumler;
    assert.equal(await mark(first.kimlik), false);
    assert.equal(await mark(first.kimlik), true);
    assert.equal(studio.get('onReviewed').readOnly, false);
    assert.equal(studio.get('onReviewed').draft.bolumler[0].incelendi, true);
    assert.equal(await mark(second.kimlik), false);
    assert.ok(studio.find((node) => node.props?.children === 'DATABASE_UNAVAILABLE'));
    assert.equal(await mark(second.kimlik), true);
    assert.equal(studio.find((node) => node.props?.children === 'DATABASE_UNAVAILABLE'), null);
  });
});

test('geri yükleme değişikliksiz sonucu doğrular, önceki hatayı temizler ve araya giren sürümü bildirir', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps });
    const initial = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const draftId = initial.kimlik;
    const changed = structuredClone(initial.belge);
    changed.bolumler[0].one_cikan_tespit = 'İkinci sürümün tespiti.';
    const write = (body) => saveStudioDraft({ draftId, deps, body });
    await write({ surum: 1, belge: changed });
    await write({ surum: 2, belge: initial.belge });
    let mode = 'lost';
    let newerVersion = null;
    const studio = studioClient(t, 'gecmis-dogrulama', async (url, init = {}) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: draftId }] });
      if (init.method === 'PATCH') {
        if (mode === 'unavailable') return failureResponse('DATABASE_UNAVAILABLE', 503);
        const durum = await write(JSON.parse(init.body));
        if (mode === 'lost') throw new TypeError('Geri yükleme yanıtı kayboldu.');
        if (mode === 'newer') newerVersion = durum.surum;
        return Response.json({ durum });
      }
      if (newerVersion) {
        const belge = structuredClone(changed);
        belge.bolumler[0].one_cikan_tespit = 'Diğer penceredeki güncel tespit.';
        await write({ surum: newerVersion, belge });
        newerVersion = null;
      }
      return Response.json({ taslak: await readStudioDraft({ draftId, deps }) });
    });
    await setImmediate();
    const workspace = () => studio.get('onRestore');
    const epoch = workspace().documentEpoch;
    await workspace().onRestore(1);
    assert.equal(workspace().draft.surum, 3);
    assert.equal(workspace().readOnly, false);
    assert.equal(workspace().documentEpoch, epoch);
    mode = 'unavailable';
    await workspace().onRestore(1);
    assert.ok(studio.find((node) => node.props?.children === 'DATABASE_UNAVAILABLE'));
    mode = 'success';
    await workspace().onRestore(1);
    assert.equal(studio.find((node) => node.props?.children === 'DATABASE_UNAVAILABLE'), null);
    assert.equal(workspace().documentEpoch, epoch, 'değişikliksiz geri yükleme düzenleyici geçmişini korur');
    mode = 'newer';
    await workspace().onRestore(2);
    assert.equal(workspace().draft.surum, 5);
    assert.notEqual(workspace().documentEpoch, epoch);
    assert.equal(workspace().doc.bolumler[0].one_cikan_tespit, 'Diğer penceredeki güncel tespit.');
    assert.ok(studio.find((node) => node.props?.title === 'Daha yeni sürüm açıldı'));
  });
});

test('kabul edilen üretim erken bulunamadığında aynı taslak daha sonra yeniden denetlenebilir', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps });
    const taslak = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    let reads = 0;
    const studio = studioClient(t, 'erken-uretim-okumasi', async (url, init = {}) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts') && init.method === 'GET') return Response.json({ taslaklar: [] });
      if (url.endsWith('/drafts')) return new Response(`event: kabul\ndata: ${JSON.stringify({ taslakKimligi: taslak.kimlik })}\n\n`, {
        headers: { 'content-type': 'text/event-stream' }
      });
      assert.ok(url.endsWith(taslak.kimlik));
      return ++reads < 3 ? failureResponse('STUDIO_DRAFT_NOT_FOUND', 404) : Response.json({ taslak });
    });
    await setImmediate();
    await studio.get('onGenerate').onGenerate();
    const retry = () => studio.find((node) => node.props?.action?.label === 'Bu üretimin taslağını denetle').props.action.onClick();
    await retry();
    assert.equal(studio.stage(), 'yapilandir');
    await retry();
    assert.equal(studio.stage(), 'duzenle');
    assert.equal(studio.get('onDocChange').draft.kimlik, taslak.kimlik);
  });
});

test('gezinmeden sonra geç tamamlanan ilk yazım yerel ikinci düzenlemeyi çakışmaya düşürmez', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps });
    const initial = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const draftId = initial.kimlik;
    const versions = [];
    let delayed;
    let failedReads = 0;
    const studio = studioClient(t, 'gec-tamamlanan-kayit', async (url, init = {}) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: draftId }] });
      if (init.method === 'PATCH') {
        const body = JSON.parse(init.body);
        versions.push(body.surum);
        if (versions.length === 1) {
          delayed = body;
          failedReads = 2;
          return Response.json({}, { status: 503 });
        }
        if (versions.length === 2) {
          await saveStudioDraft({ deps, draftId, body: delayed });
          return failureResponse('STUDIO_VERSION_CONFLICT', 409);
        }
        return Response.json({ durum: await saveStudioDraft({ deps, draftId, body }) });
      }
      if (failedReads > 0) {
        failedReads -= 1;
        return Response.json({}, { status: 503 });
      }
      return Response.json({ taslak: await readStudioDraft({ deps, draftId }) });
    });
    await setImmediate();
    const edit = (text) => {
      const workspace = studio.get('onDocChange');
      const doc = structuredClone(workspace.doc);
      doc.bolumler[0].bloklar[0].parcalar[0].metin = text;
      workspace.onDocChange(doc);
      return doc;
    };
    edit('Bağlantısı kesilen ilk yazım.');
    assert.equal(await studio.get('onDocChange').flushSave(), null);
    const second = edit('Geç yazımdan sonra korunacak metin.');
    studio.remount();
    await setImmediate();
    assert.deepEqual(studio.get('onDocChange').doc, second);
    assert.equal(studio.get('onDocChange').draft.surum, 1);
    const saved = await studio.get('onDocChange').flushSave();
    assert.deepEqual(versions, [1, 1, 2]);
    assert.equal(saved.surum, 3);
    assert.deepEqual(saved.belge, second);
    assert.equal(studio.get('onDocChange').readOnly, false);
  });
});

test('kabul edilmiş üretimin kurtarma eylemi gezinince önceki taslakla birlikte korunur', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps });
    const first = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const second = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    let production = 0;
    let recoveryReads = 0;
    const studio = studioClient(t, 'gezinilen-uretim', async (url, init = {}) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts') && init.method === 'GET') return Response.json({ taslaklar: [{ kimlik: first.kimlik }] });
      if (url.endsWith('/drafts')) {
        production += 1;
        return new Response(`event: kabul\ndata: ${JSON.stringify({ taslakKimligi: second.kimlik })}\n\n`, { headers: { 'content-type': 'text/event-stream' } });
      }
      if (url.endsWith(first.kimlik)) return Response.json({ taslak: first });
      assert.ok(url.endsWith(second.kimlik));
      return ++recoveryReads === 1 ? Response.json({}, { status: 503 }) : Response.json({ taslak: second });
    });
    await setImmediate();
    studio.select('yapilandir');
    await studio.get('onGenerate').onGenerate();
    studio.remount();
    await setImmediate();
    assert.equal(studio.get('onDocChange').draft.kimlik, first.kimlik);
    const notice = studio.find((node) => node.props?.action?.label === 'Bu üretimin taslağını denetle');
    assert.ok(notice);
    await notice.props.action.onClick();
    assert.equal(studio.get('onDocChange').draft.kimlik, second.kimlik);
    assert.equal(production, 1);
    assert.equal(recoveryReads, 2);
  });
});

test('otomatik devam kaynak denetimini bekler ve silinen oturuma bağlı gecikmiş taslak yerine önceki taslağı açar', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps: { ...deps, sourcesFlag: () => true } });
    const prior = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const latest = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const taslak = { ...latest, kaynaklar: { oturum: TEST_SOURCE_SESSION, ekBilgi: false, belgeler: [{ kimlik: 'Y1' }] } };
    const lookup = Promise.withResolvers();
    const checking = Promise.withResolvers();
    const studio = studioClient(t, 'otomatik-kaynak-dogrulamasi', async (url) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: taslak.kimlik }, { kimlik: prior.kimlik }] });
      if (url.endsWith('/sources/' + TEST_SOURCE_SESSION)) {
        checking.resolve();
        return lookup.promise;
      }
      return Response.json({ taslak: url.endsWith(taslak.kimlik) ? taslak : prior });
    });
    await checking.promise;
    assert.equal(studio.stage(), 'yapilandir');
    const form = studio.get('onGenerate');
    assert.equal(form.hasDraft, false);
    form.onSourcesChange({ ...form.sources, oturum: TEST_SOURCE_SESSION, dogrulandi: false });
    form.onSourcesChange({ ...form.sources, oturum: null, dogrulandi: true }, { unavailable: TEST_SOURCE_SESSION });
    lookup.resolve(sourceSessionResponse());
    await setImmediate();
    assert.equal(studio.get('onDocChange').draft.kimlik, prior.kimlik);
  });
});

test('gezinme geçici kaynak hatasında düzenlemeyi ve daha eski yazım tabanını korur', async (t) => {
  for (const transient of [true, false]) await t.test(transient ? 'geçici hata' : 'başka pencerenin sürümü', async (subtest) => {
    await withStudioStack({}, async ({ deps }) => {
      const options = await loadStudioOptions({ deps: { ...deps, sourcesFlag: () => true } });
      const initial = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
      const before = { ...initial, kaynaklar: { oturum: TEST_SOURCE_SESSION, ekBilgi: false, belgeler: [{ kimlik: 'Y1' }] } };
      const after = { ...before, surum: before.surum + 1, belge: structuredClone(before.belge) };
      after.belge.bolumler[0].one_cikan_tespit = 'Diğer pencereden kayıt';
      let phase = 'ilk';
      let updates = 0;
      const studio = studioClient(subtest, 'gezinme-kaynak-taban-' + transient, async (url, init = {}) => {
        if (url.endsWith('/options')) return Response.json(options);
        if (url.endsWith('/sources/' + TEST_SOURCE_SESSION)) return sourceSessionResponse();
        if (url.endsWith('/drafts') && init.method === 'GET') return Response.json({ taslaklar: [{ kimlik: before.kimlik }] });
        if (url.endsWith('/drafts')) {
          phase = 'yeniden denetim';
          return failureResponse('STUDIO_DRAFT_INVALIDATED', 409, { neden: 'kaynak' });
        }
        if (init.method === 'PATCH') {
          updates += 1;
          return failureResponse('STUDIO_VERSION_CONFLICT', 409);
        }
        if (phase === 'yeniden denetim' && transient) return failureResponse('DATABASE_UNAVAILABLE', 503);
        return Response.json({ taslak: phase === 'ilk' ? before : after });
      });
      await setImmediate();
      const workspace = studio.get('onDocChange');
      const local = structuredClone(workspace.doc);
      local.bolumler[0].one_cikan_tespit = 'Bu pencerenin kaydedilmemiş metni';
      workspace.onDocChange(local);
      await workspace.flushSave();
      assert.equal(updates, 1);
      studio.select('yapilandir');
      const form = studio.get('onGenerate');
      form.onSourcesChange({ ...form.sources, dogrulandi: true, sureSonu: performance.now() + 60000 }, { synced: true });
      await studio.get('onGenerate').onGenerate();
      phase = 'gezinme';
      studio.remount();
      await setImmediate();
      const recovered = studio.get('onDocChange');
      assert.equal(recovered.draft.surum, after.surum);
      assert.equal(recovered.doc.bolumler[0].one_cikan_tespit, 'Bu pencerenin kaydedilmemiş metni');
      assert.equal(recovered.readOnly, true);
      await recovered.flushSave();
      assert.equal(updates, 1);
    });
  });
});

test('ek kaynaklar kapanınca görünmeyen not gezinmeyi engellemez', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps: { ...deps, sourcesFlag: () => true } });
    const studio = studioClient(t, 'kapanan-ek-kaynak', async (url) => Response.json(url.endsWith('/options') ? options : { taslaklar: [] }));
    await setImmediate();
    const form = studio.get('onGenerate');
    form.onSourcesChange({ ...form.sources, ekBilgi: 'Gönderilmemiş not.' }, { edited: true });
    const event = { preventDefault: t.mock.fn() };
    studio.beforeUnload(event);
    assert.equal(event.preventDefault.mock.callCount(), 1);
    form.onSourceFailure({ code: 'SOURCES_DISABLED' });
    const disabledForm = studio.get('onGenerate');
    assert.equal(disabledForm.options.kaynaklar.durum, 'kapali');
    assert.equal(disabledForm.sources.ekBilgi, 'Gönderilmemiş not.');
    studio.beforeUnload(event);
    assert.equal(event.preventDefault.mock.callCount(), 1);
  });
});

test('taslak yeniden doğrulanınca bekleyen düzenleme yeni giriş gerektirmeden kaydedilir', { timeout: 5000 }, async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const sourceDeps = { ...deps, sourcesFlag: () => true };
    const options = await loadStudioOptions({ deps: sourceDeps });
    const taslak = await generateStudioDraft({ deps: sourceDeps, body: { yapilandirma: REPORT_CONFIG, kaynaklar: { ekBilgi: 'Önceki not.' } } });
    const saved = Promise.withResolvers();
    let reads = 0;
    let writes = 0;
    const studio = studioClient(t, 'yeniden-dogrulamada-kayit', async (url, init = {}) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts') && init.method === 'GET') return Response.json({ taslaklar: [{ kimlik: taslak.kimlik }] });
      if (url.endsWith('/drafts')) return failureResponse('STUDIO_DRAFT_INVALIDATED', 409, { neden: 'kaynak' });
      if (init.method === 'PATCH') {
        if (++writes === 1) return failureResponse('STUDIO_EDIT_INVALID', 422);
        const durum = await saveStudioDraft({ draftId: taslak.kimlik, body: JSON.parse(init.body), deps: sourceDeps });
        saved.resolve(durum);
        return Response.json({ durum });
      }
      if (++reads === 2) return failureResponse('DATABASE_UNAVAILABLE', 503);
      return Response.json({ taslak });
    });
    await setImmediate();
    const workspace = studio.get('onDocChange');
    const document = structuredClone(workspace.doc);
    document.bolumler[0].bloklar[0].parcalar[0].metin = 'Yeniden doğrulama sonrası kaydedilen metin.';
    workspace.onDocChange(document);
    const form = studio.get('onSelect');
    form.onSelect('yapilandir');
    const configure = studio.get('onGenerate');
    configure.onSourcesChange({ ...configure.sources, ekBilgi: 'Yeni not.' }, { edited: true });
    await studio.get('onGenerate').onGenerate();
    assert.equal(writes, 1);
    const retry = studio.find((node) => node.props?.action?.label === 'Taslağı yeniden doğrula');
    assert.ok(retry);
    await retry.props.action.onClick();
    const durum = await saved.promise;
    assert.equal(durum.surum, taslak.surum + 1);
    assert.equal(writes, 2);
  });
});

test('Hazır ayardan önce kurumsal başlığa döndürülen başlık, geciken taslak okunurken Riskler bölümünü yeniden kapatmaz', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps });
    const taslak = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const saved = renameStructureSection(toggleOptionalSection(taslak.yapilandirma, 'riskler', false), 'one_cikan_gelismeler', 'Dönem İzlemeleri');
    const reading = Promise.withResolvers();
    const delayed = Promise.withResolvers();
    const studio = studioClient(t, 'hazir-ayar-baslik-sifirlama', async (url) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: taslak.kimlik }] });
      reading.resolve();
      return delayed.promise;
    });
    await waitForDraftRead(reading.promise);
    let form = studio.get('onGenerate');
    await form.onChange(renameStructureSection(form.config, 'one_cikan_gelismeler', 'Dönem İzlemeleri'));
    form = studio.get('onGenerate');
    // Yönetici başlığı kurumsal başlığına döndürür, ardından hazır ayarı seçer.
    await form.onChange(renameStructureSection(form.config, 'one_cikan_gelismeler', ''));
    await studio.get('onGenerate').onPreset('risk_oncelik');
    delayed.resolve(Response.json({ taslak: { ...taslak, yapilandirma: saved } }));
    await setImmediate();
    const config = studio.get('onGenerate').config;
    assert.ok(!config.yazim.kapali_bolumler.includes('riskler'), 'Riskler açık kalır');
    assert.equal(structureSections(config).find(({ kimlik }) => kimlik === 'one_cikan_gelismeler').baslik, undefined);
  });
});

test('Yerinde yeniden adlandırma atamayı korur, aynı kimlikle yeniden oluşturma yönetici kararı ister', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps: { ...deps, sourcesFlag: () => true } });
    const kuzey = { tur: 'proje', kimlikler: ['PRJ-KUZEY'] };
    const meltem = { tur: 'proje', kimlikler: ['PRJ-MELTEM'] };
    const initial = await generateStudioDraft({ deps, body: { yapilandirma: {
      ...REPORT_CONFIG, istek: { ...REPORT_CONFIG.istek, kapsam: kuzey }
    } } });
    const studio = studioClient(t, 'yeniden-eklenen-ozel-bolum', async (url) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: initial.kimlik }] });
      return Response.json({ taslak: initial });
    });
    await setImmediate();
    studio.get('onSelect').onSelect('yapilandir');
    selectSourceSession(studio.get('onGenerate'), ['Y1']);
    const select = async (kapsam) => {
      const current = studio.get('onGenerate');
      await current.onChange({ ...current.config, istek: { ...current.config.istek, kapsam } });
      return studio.get('onGenerate');
    };
    // Kuzey'de Y1 önce dışlanır, sonra açıkça Otomatik yerleşime döndürülür.
    let form = studio.get('onGenerate');
    await form.onChange(setSourceDecision(form.config, 'Y1', 'haric'));
    form = studio.get('onGenerate');
    await form.onChange(setSourceDecision(form.config, 'Y1', 'otomatik'));
    form = await select(meltem);
    await form.onChange(addCustomStructureSection(form.config).config);
    form = studio.get('onGenerate');
    const custom = structureSections(form.config).find(({ kimlik }) => kimlik.startsWith('ozel_')).kimlik;
    await form.onChange(setSourceDecision(form.config, 'Y1', 'ata', [custom]));
    form = await select(kuzey);
    assert.equal(sourceDecision(form.config, 'Y1').karar, 'otomatik');
    await form.onChange(renameStructureSection(form.config, custom, 'Yıllık Bütçe'));
    form = await select(meltem);
    assert.deepEqual(sourceDecision(form.config, 'Y1'), { karar: 'ata', bolumler: [custom] }, 'Yerinde düzenlenen bölümün hedefi korunur.');
    form = await select(kuzey);
    await form.onChange(removeCustomStructureSection(form.config, custom));
    form = studio.get('onGenerate');
    await form.onChange(addCustomStructureSection(form.config).config);
    form = studio.get('onGenerate');
    assert.ok(structureSections(form.config).some(({ kimlik }) => kimlik === custom), 'yeni bölüm aynı kısa kimliği alır');
    form = await select(meltem);
    const decision = sourceDecision(form.config, 'Y1');
    assert.equal(decision.karar, 'ata');
    assert.deepEqual(decision.bolumler, [], 'yeniden oluşturulan bölüm eski atamanın hedefi sayılmaz');
  });
});

test('Akıllı kip yalnız seçili kapsamın belge ve ek bilgi atamalarını kaldırır', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps: { ...deps, sourcesFlag: () => true } });
    const studio = studioClient(t, 'akilli-kip-kapsami', async (url) => Response.json(url.endsWith('/options') ? options : { taslaklar: [] }));
    await setImmediate();
    const switchScope = async (project) => {
      const form = studio.get('onGenerate');
      await form.onChange({ ...form.config, istek: { ...form.config.istek, kapsam: { tur: 'proje', kimlikler: [project] } } });
      return studio.get('onGenerate');
    };
    let form = await switchScope('PRJ-KUZEY');
    selectSourceSession(form, ['Y1', 'Y2']);
    form = studio.get('onGenerate');
    form.onSourcesChange({ ...form.sources, ekBilgi: 'Yerleşimi ayrı izlenen not.' }, { edited: true, noteEdited: true });
    form = studio.get('onGenerate');
    await form.onChange(setSourceDecision(setSourceDecision(setSourceDecision(form.config,
      'Y1', 'ata', ['faaliyetler']), 'Y0', 'ata', ['riskler']), 'Y2', 'haric'));
    form = await switchScope('PRJ-MELTEM');
    await form.onChange(setStructureMode(form.config, 'akilli'));
    form = studio.get('onGenerate');
    assert.equal(sourceDecision(form.config, 'Y1').karar, 'otomatik');
    assert.equal(sourceDecision(form.config, 'Y0').karar, 'otomatik');
    assert.equal(sourceDecision(form.config, 'Y2').karar, 'haric');
    form = await switchScope('PRJ-KUZEY');
    assert.deepEqual(sourceDecision(form.config, 'Y1'), { karar: 'ata', bolumler: ['faaliyetler'] });
    assert.deepEqual(sourceDecision(form.config, 'Y0'), { karar: 'ata', bolumler: ['riskler'] });
    assert.equal(sourceDecision(form.config, 'Y2').karar, 'haric');
    form = await switchScope('PRJ-MELTEM');
    assert.equal(sourceDecision(form.config, 'Y1').karar, 'otomatik');
    assert.equal(sourceDecision(form.config, 'Y0').karar, 'otomatik');
  });
});

test('Akıllı kipe geçiş seçili olmayan oturumdan kaldırdığı atamayı yeniden yüklemez', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps: { ...deps, sourcesFlag: () => true } });
    const studio = studioClient(t, 'akilli-kip-oturum-karari', async (url) =>
      Response.json(url.endsWith('/options') ? options : { taslaklar: [] }));
    await setImmediate();
    const form = () => studio.get('onGenerate');
    selectSourceSession(form(), ['Y1', 'Y2']);
    await form().onChange(setSourceDecision(setSourceDecision(form().config, 'Y1', 'ata', ['faaliyetler']), 'Y2', 'haric'));
    selectSourceSession(form(), [], null);
    assert.equal(form().placementSession, TEST_SOURCE_SESSION);
    assert.equal(sourceDecision(form().config, 'Y1').karar, 'ata');
    await form().onChange(setStructureMode(form().config, 'akilli'));
    selectSourceSession(form(), ['Y1', 'Y2']);
    assert.equal(sourceDecision(form().config, 'Y1').karar, 'otomatik');
    assert.equal(sourceDecision(form().config, 'Y2').karar, 'haric');
  });
});

test('Kaynak yüzünden açılamayan kayıtlı taslak, açık yönetici onayına kadar yeni üretimi engeller', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps: { ...deps, sourcesFlag: () => true } });
    const initial = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    let unavailable = false;
    let starts = 0;
    const studio = studioClient(t, 'gecersiz-yerlesim-taslagi', async (url, init = {}) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.includes('/sources/')) return sourceSessionResponse();
      if (url.endsWith('/drafts') && init.method === 'POST') {
        starts += 1;
        return failureResponse('STUDIO_MODEL_UNAVAILABLE', 503);
      }
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: unavailable ? [] : [{ kimlik: initial.kimlik }] });
      return unavailable ? failureResponse('STUDIO_DRAFT_INVALIDATED', 409, { neden: 'kaynak' }) : Response.json({ taslak: initial });
    });
    await setImmediate();
    studio.select('yapilandir');
    selectSourceSession(studio.get('onGenerate'), ['Y1']);
    unavailable = true;
    studio.remount();
    await setImmediate();
    const form = studio.get('onGenerate');
    assert.equal(form.placementScopePending, true);
    await form.onGenerate();
    assert.equal(starts, 0);
    const confirm = studio.find(buttonNamed('Kayıtlı kararlar olmadan yeni rapor'));
    assert.ok(confirm);
    confirm.props.onClick();
    selectSourceSession(studio.get('onGenerate'), ['Y1']);
    await studio.get('onGenerate').onGenerate();
    assert.equal(starts, 1);
  });
});

test('Yetki değişikliği önbellekteki seçenekleri kaldırır, geçici hata formu korur', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps });
    let failure;
    const studio = studioClient(t, 'kapsam-secenek-yetkisi', async (url) => {
      if (url.endsWith('/options')) return failure ? failureResponse(failure, failure === 'AUTHORIZATION_CHANGED' ? 409 : 503) : Response.json(options);
      return Response.json({ taslaklar: [] });
    });
    await setImmediate();
    failure = 'DATABASE_UNAVAILABLE';
    studio.get('onReloadStructure').onReloadStructure();
    studio.stage();
    await setImmediate();
    assert.deepEqual(studio.get('onGenerate').options.kapsam, options.kapsam);
    const banner = studio.find(({ props }) => props?.title === 'Rapor seçenekleri yenilenemedi');
    assert.ok(banner);
    assert.equal(banner.props.action.label, 'Seçenekleri yeniden yükle');
    failure = 'AUTHORIZATION_CHANGED';
    studio.get('onReloadStructure').onReloadStructure();
    studio.stage();
    await setImmediate();
    assert.equal(studio.find((node) => node.type === StudioConfigure), null);
  });
});

test('Seçenekler yenilenince taslaktan gelen model korunur, artık sunulmayan model başlangıç modeline döner', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    let options = await loadStudioOptions({ deps });
    const others = options.modeller.map(({ kimlik }) => kimlik).filter((kimlik) => kimlik !== startingStudioModel(options.modeller));
    const draft = await generateStudioDraft({ deps, body: { yapilandirma: { ...REPORT_CONFIG, yazim: { ...REPORT_CONFIG.yazim, model: others[0] } } } });
    let removed = false;
    const studio = studioClient(t, 'taslaktan-gelen-model', async (url) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: removed ? [] : [{ kimlik: draft.kimlik }] });
      return removed ? failureResponse('STUDIO_DRAFT_EXPIRED', 410) : Response.json({ taslak: draft });
    });
    await setImmediate();
    studio.select('duzenle');
    const { refreshRefinementQuota } = studio.get('refreshRefinementQuota');
    removed = true;
    await refreshRefinementQuota(draft.kimlik);
    studio.select('yapilandir');
    assert.equal(studio.get('onGenerate').config.yazim.model, others[0]);
    const reload = async () => {
      studio.get('onReloadStructure').onReloadStructure();
      studio.stage();
      await setImmediate();
      return studio.get('onGenerate').config.yazim.model;
    };
    assert.equal(await reload(), others[0]);
    options = { ...options, modeller: options.modeller.filter(({ kimlik }) => kimlik !== others[0]) };
    assert.equal(await reload(), startingStudioModel(options.modeller));
  });
});

test('Geciken kalan hak okuması hakkı azaltır, yenilenen kayıt durumunu geri almaz', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps });
    const draft = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const gate = Promise.withResolvers();
    let waiting = false;
    const studio = studioClient(t, 'geciken-kalan-hak', async (url) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: draft.kimlik }] });
      return waiting ? gate.promise : Response.json({ taslak: { ...draft, kayitlarDegisti: null } });
    });
    await setImmediate();
    studio.select('duzenle');
    const shown = () => studio.get('refreshRefinementQuota').draft;
    const { refreshRefinementQuota, onRefinementQuota } = studio.get('refreshRefinementQuota');
    waiting = true;
    const reading = refreshRefinementQuota(draft.kimlik);
    onRefinementQuota(draft.kimlik, draft.model.kalanDuzeltme - 1, { taslakSurumu: draft.surum, kayitlarDegisti: true });
    gate.resolve(Response.json({ taslak: { ...draft, kayitlarDegisti: null, model: { ...draft.model, kalanDuzeltme: draft.model.kalanDuzeltme - 2 } } }));
    await reading;
    assert.equal(shown().model.kalanDuzeltme, draft.model.kalanDuzeltme - 2);
    assert.equal(shown().kayitlarDegisti, true);
    onRefinementQuota(draft.kimlik, draft.model.kalanDuzeltme - 3, { taslakSurumu: draft.surum + 1, kayitlarDegisti: false });
    assert.equal(shown().model.kalanDuzeltme, draft.model.kalanDuzeltme - 3, 'başka sürümün yanıtı da hakkı azaltır');
    assert.equal(shown().kayitlarDegisti, true);
  });
});

test('Üst üste binen kalan hak okumalarında sonra gelen kayıt değişikliği uyarısı kaybolmaz', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps });
    const draft = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const answers = [Promise.withResolvers(), Promise.withResolvers()];
    let reads = -1;
    const studio = studioClient(t, 'binen-kalan-hak', async (url) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: draft.kimlik }] });
      if (reads < 0) return Response.json({ taslak: { ...draft, kayitlarDegisti: false } });
      return answers[reads++].promise;
    });
    await setImmediate();
    studio.select('duzenle');
    const { refreshRefinementQuota } = studio.get('refreshRefinementQuota');
    reads = 0;
    const waiting = [refreshRefinementQuota(draft.kimlik), refreshRefinementQuota(draft.kimlik)];
    for (const [index, kayitlarDegisti] of [false, true].entries()) {
      answers[index].resolve(Response.json({ taslak: { ...draft, kayitlarDegisti } }));
      await waiting[index];
    }
    assert.equal(studio.get('refreshRefinementQuota').draft.kayitlarDegisti, true);
  });
});

test('Vazgeçilen kayıtlı yerleşim oturum, kapsam ve önceki taslak geri geldiğinde uygulanmaz', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps: { ...deps, sourcesFlag: () => true } });
    const makeDraft = async () => {
      const draft = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
      return { ...draft, yerlesimOturumu: TEST_SOURCE_SESSION,
        yapilandirma: setSourceDecision(draft.yapilandirma, 'Y1', 'haric') };
    };
    const older = await makeDraft();
    const latest = await makeDraft();
    let invalid = false;
    const studio = studioClient(t, 'kayitli-yerlesimden-vazgecme', async (url) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.includes('/sources/')) return sourceSessionResponse();
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [latest, older].map(({ kimlik }) => ({ kimlik })) });
      if (url.endsWith(latest.kimlik)) {
        return invalid ? failureResponse('STUDIO_DRAFT_INVALIDATED', 409, { neden: 'kaynak' }) : Response.json({ taslak: latest });
      }
      return Response.json({ taslak: older });
    });
    await setImmediate();
    studio.select('yapilandir');
    const form = () => studio.get('onGenerate');
    selectSourceSession(form(), ['Y1']);
    await form().onChange(setSourceDecision(form().config, 'Y0', 'haric'));
    invalid = true;
    studio.remount();
    await setImmediate();
    assert.equal(form().configurationDraftId, older.kimlik);
    assert.equal(sourceDecision(form().config, 'Y1').karar, 'haric');
    studio.find(buttonNamed('Kayıtlı kararlar olmadan yeni rapor')).props.onClick();
    const check = () => {
      assert.equal(sourceDecision(form().config, 'Y1').karar, 'otomatik');
      assert.equal(sourceDecision(form().config, 'Y0').karar, 'haric');
    };
    check();
    selectSourceSession(form(), [], null);
    selectSourceSession(form(), ['Y1']);
    check();
    const changeScope = (kapsam) => form().onChange({ ...form().config, istek: { ...form().config.istek, kapsam } });
    await changeScope({ tur: 'proje', kimlikler: ['PRJ-KUZEY'] });
    await changeScope(older.yapilandirma.istek.kapsam);
    check();
    studio.remount();
    await setImmediate();
    check();
  });
});

test('Oturumu doğrulanamayan eski dışlama görünür kalır ve stil başlıkları olmadan kaldırılabilir', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = { ...await loadStudioOptions({ deps: { ...deps, sourcesFlag: () => true } }), yapiBasliklari: null };
    const initial = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const taslak = { ...initial, yapilandirma: setSourceDecision(initial.yapilandirma, 'Y1', 'haric') };
    const studio = studioClient(t, 'dogrulanamayan-esleme', async (url) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: taslak.kimlik }] });
      return Response.json({ taslak });
    });
    await setImmediate();
    studio.select('yapilandir');
    const form = studio.get('onGenerate');
    assert.equal(form.placementSession, null);
    assert.equal(sourceDecision(form.config, 'Y1').karar, 'haric');
    const component = mountComponent(StudioConfigure, form);
    try {
      const button = findElement(component.output, buttonNamed('Yerleşimden kaldır'));
      assert.ok(button);
      await button.props.onClick();
      assert.equal(sourceDecision(studio.get('onGenerate').config, 'Y1').karar, 'otomatik');
    } finally {
      component.unmount();
    }
  });
});

test('Kaynak oturumu yeniden seçilince yerel dışlama ve açık Otomatik kararı korunur', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps: { ...deps, sourcesFlag: () => true } });
    const initial = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const taslak = { ...initial, yapilandirma: setSourceDecision(initial.yapilandirma, 'Y2', 'haric'),
      yerlesimOturumu: TEST_SOURCE_SESSION, kaynaklar: null };
    const ids = ['Y1', 'Y2'];
    const studio = studioClient(t, 'yerel-kaynak-oturumuna-donus', async (url) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: taslak.kimlik }] });
      if (url.endsWith('/sources/' + TEST_SOURCE_SESSION)) return sourceSessionResponse(ids);
      return Response.json({ taslak });
    });
    await setImmediate();
    studio.select('yapilandir');
    selectSourceSession(studio.get('onGenerate'), ids);
    let form = studio.get('onGenerate');
    await form.onChange(setSourceDecision(setSourceDecision(form.config, 'Y1', 'haric'), 'Y2', 'otomatik'));
    selectSourceSession(studio.get('onGenerate'), [], null);
    form = studio.get('onGenerate');
    await form.onChange(setSourceDecision(form.config, 'Y1', 'otomatik'));
    selectSourceSession(studio.get('onGenerate'), ids, OTHER_SOURCE_SESSION);
    assert.equal(sourceDecision(studio.get('onGenerate').config, 'Y1').karar, 'otomatik');
    const other = studio.get('onGenerate');
    selectSourceSession(other, [], null);
    const deselected = studio.get('onGenerate');
    deselected.onSourcesChange({ ...deselected.sources, oturum: TEST_SOURCE_SESSION, dogrulandi: false }, { edited: true });
    assert.equal(sourceDecision(studio.get('onGenerate').config, 'Y1').karar, 'otomatik', 'belgeler doğrulanırken yerel eşleme gösterilmez');
    const pending = studio.get('onGenerate');
    pending.onSourcesChange({ ...pending.sources, dogrulandi: true, belgeSayisi: ids.length, belgeKimlikleri: ids,
      sureSonu: performance.now() + 60000 }, { synced: true });
    assert.equal(sourceDecision(studio.get('onGenerate').config, 'Y1').karar, 'haric');
    assert.equal(sourceDecision(studio.get('onGenerate').config, 'Y2').karar, 'otomatik');
    assert.equal(studio.get('onGenerate').placementSession, TEST_SOURCE_SESSION);
  });
});

test('Kaynak kararı olmadan düzenlenen rapor yapısı uygulama içi gezinmede korunur', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps });
    const taslak = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const studio = studioClient(t, 'kaynak-olmadan-bolum-duzeni', async (url) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: taslak.kimlik }] });
      return Response.json({ taslak });
    });
    await setImmediate();
    studio.select('yapilandir');
    const form = studio.get('onGenerate');
    const next = addCustomStructureSection(setStructureApproach(form.config, 'faaliyet'), { baslik: 'Bütçe İzleme' }).config;
    await form.onChange(next);
    studio.remount();
    await setImmediate();
    const { config } = studio.get('onGenerate');
    assert.equal(config.yapi.yaklasim, 'faaliyet');
    assert.equal(config.yapi.bolumler.find(({ kimlik }) => kimlik === 'ozel_1').baslik, 'Bütçe İzleme');
    assert.deepEqual(config.yapi.kaynak_esleme ?? [], []);
  });
});

test('geciken taslakta bölüm biçimleri korunur ve onaylı daraltma aynı taslağa dönünce kaybolmaz', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps });
    const bolumler = [{ bolum: 'faaliyetler', bicimler: 'tumu' }, { bolum: 'oncelikler', bicimler: [{ tur: 'madde_listesi', en_cok: 1 }] }];
    const taslak = await generateStudioDraft({ deps, body: { yapilandirma: { ...REPORT_CONFIG,
      yapi: { kip: 'ozel' }, sunum: { gorseller: 'temel', bilesenler: { bolumler } } } } });
    const reading = Promise.withResolvers();
    const delayed = Promise.withResolvers();
    const studio = studioClient(t, 'bolum-bicimleri', async (url) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: taslak.kimlik }] });
      if (reading.done) return Response.json({ taslak });
      reading.done = true;
      reading.resolve();
      return delayed.promise;
    });
    await waitForDraftRead(reading.promise);
    const pending = studio.get('onGenerate');
    assert.equal(pending.loadingDraft, true);
    await pending.onChange({ ...pending.config, kunye: { baslik: 'Yeni başlık' } });
    delayed.resolve(Response.json({ taslak }));
    await setImmediate();
    const form = studio.get('onGenerate');
    assert.deepEqual(form.config.sunum.bilesenler.bolumler, bolumler);
    window.confirm = () => false;
    await form.onChange(setStudioComponents(form.config, false));
    assert.deepEqual(studio.get('onGenerate').config.sunum.bilesenler.bolumler, bolumler);
    window.confirm = () => true;
    await form.onChange({ ...form.config, sunum: { ...form.config.sunum, gorseller: 'duzyazi_agirlikli' } });
    studio.remount();
    await setImmediate();
    studio.select('yapilandir');
    const restored = studio.get('onGenerate');
    assert.equal(restored.config.sunum.gorseller, 'duzyazi_agirlikli');
    assert.deepEqual(restored.config.sunum.bilesenler.bolumler, bolumler);
    await restored.onChange(setStudioComponents(restored.config, false));
    assert.ok(!studio.get('onGenerate').config.sunum.bilesenler);
  });
});

test('aynı taslakta son atama kaldırılınca biçim korunur, akıllı kip kararı farklı taslağa taşınmaz', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps: { ...deps, sourcesFlag: () => true } });
    const bolumler = [{ bolum: 'yonetici_degerlendirmesi', bicimler: [{ tur: 'gosterge_karti', en_cok: 1 }] },
      { bolum: 'faaliyetler', bicimler: [{ tur: 'tablo', en_cok: 1 }] }];
    const other = await generateStudioDraft({ deps, body: { yapilandirma: { ...REPORT_CONFIG,
      yapi: { kip: 'ozel' }, sunum: { gorseller: 'temel', bilesenler: { bolumler } } } } });
    const current = await generateStudioDraft({ deps: { ...deps, sourcesFlag: () => true }, body: { yapilandirma: {
      ...REPORT_CONFIG, sunum: { gorseller: 'temel', bilesenler: { bolumler: [] } } }, kaynaklar: { ekBilgi: 'Ekip notu' } } });
    let expired = false;
    const studio = studioClient(t, 'taslak-bicim-gecisi', async (url) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [current, other].map(({ kimlik }) => ({ kimlik })) });
      if (url.endsWith(current.kimlik)) return expired
        ? failureResponse('STUDIO_DRAFT_INVALIDATED', 409, { neden: 'kaynak' }) : Response.json({ taslak: current });
      return Response.json({ taslak: other });
    });
    const form = () => studio.get('onGenerate');
    const open = async () => { await setImmediate(); studio.select('yapilandir'); };
    await open();
    await form().onChange(setSourceDecision(form().config, 'Y0', 'ata', ['faaliyetler']));
    await form().onChange(toggleStudioComponent(form().config, 'faaliyetler', 'grafik'));
    await form().onChange(setSourceDecision(form().config, 'Y0', 'otomatik'));
    const preferences = form().config.sunum.bilesenler.bolumler;
    assert.ok(preferences.length);
    studio.remount();
    await open();
    assert.equal(form().config.yapi.kip, 'ozel');
    assert.deepEqual(form().config.sunum.bilesenler.bolumler, preferences);
    await form().onChange(setStructureMode(form().config, 'akilli'));
    assert.deepEqual(form().config.sunum.bilesenler.bolumler, []);
    expired = true;
    studio.remount();
    await open();
    assert.equal(form().configurationDraftId, other.kimlik);
    assert.equal(form().config.yapi.kip, 'ozel');
    assert.deepEqual(form().config.sunum.bilesenler.bolumler, bolumler);
    assert.equal(form().dirtyConfig, false);
  });
});

test('bölüm kapatma aynı taslakta korunur, geçersiz taslaktan diğerine taşınmaz', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps });
    const make = (bolumler) => generateStudioDraft({ deps, body: { yapilandirma: { ...REPORT_CONFIG,
      yapi: { kip: 'ozel' }, sunum: { gorseller: 'temel', bilesenler: { bolumler } } } } });
    const a = await make([]);
    const b = await make([{ bolum: 'riskler', bicimler: [{ tur: 'tablo', en_cok: 1 }] },
      { bolum: 'faaliyetler', bicimler: [{ tur: 'alt_baslik', en_cok: 1 }] }]);
    let available = a;
    const studio = studioClient(t, 'taslak-gorunurlugu', async (url) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: available.kimlik }] });
      return url.endsWith(available.kimlik) ? Response.json({ taslak: available })
        : failureResponse('STUDIO_DRAFT_INVALIDATED', 409, { neden: 'kaynak' });
    });
    const open = async () => {
      await setImmediate();
      studio.select('yapilandir');
      const form = studio.get('onGenerate');
      assert.equal(form.configurationDraftId, available.kimlik);
      return form;
    };
    const first = await open();
    await first.onChange(toggleOptionalSection(first.config, 'riskler', false));
    studio.remount();
    assert.ok((await open()).config.yazim.kapali_bolumler.includes('riskler'));
    for (available of [b, b, a]) {
      studio.remount();
      const form = await open();
      assert.deepEqual(form.config.yazim.kapali_bolumler, available.yapilandirma.yazim.kapali_bolumler);
      assert.deepEqual(form.config.sunum, available.yapilandirma.sunum);
      assert.equal(form.dirtyConfig, false);
    }
  });
});

test('taslak yokken kapatılan bileşenler sonradan açılan taslağın tercihini değiştirmez', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps });
    const bolumler = [{ bolum: 'faaliyetler', bicimler: [{ tur: 'tablo', en_cok: 1 }] }];
    const taslak = await generateStudioDraft({ deps, body: { yapilandirma: { ...REPORT_CONFIG,
      yapi: { kip: 'ozel' }, sunum: { gorseller: 'temel', bilesenler: { bolumler } } } } });
    const taslaklar = [];
    const studio = studioClient(t, 'yeni-taslak-bicimleri', async (url) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts')) return Response.json({ taslaklar });
      return Response.json({ taslak });
    });
    await setImmediate();
    const form = studio.get('onGenerate');
    await form.onChange(setStudioComponents(form.config, false));
    assert.ok(!studio.get('onGenerate').config.sunum.bilesenler);
    taslaklar.push({ kimlik: taslak.kimlik });
    studio.remount();
    await setImmediate();
    studio.select('yapilandir');
    const opened = studio.get('onGenerate');
    assert.equal(opened.configurationDraftId, taslak.kimlik);
    assert.deepEqual(opened.config.sunum.bilesenler.bolumler, bolumler);
    assert.equal(opened.dirtyConfig, false);
  });
});

test('süren otomatik kayıt boş zorunlu bölümü göndermez, metin geri gelince kayıt devam eder', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps });
    const taslak = await generateStudioDraft({ deps, body: { yapilandirma: { ...REPORT_CONFIG, sunum: { gorseller: 'ayrintili', bilesenler: { bolumler: [] } } } } });
    const first = Promise.withResolvers();
    const writes = [];
    const studio = studioClient(t, 'zorunlu-bolum', async (url, init = {}) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: taslak.kimlik }] });
      if (init.method !== 'PATCH') return Response.json({ taslak });
      writes.push(JSON.parse(init.body));
      if (writes.length === 1) await first.promise;
      return Response.json({ durum: await saveStudioDraft({ deps, draftId: taslak.kimlik, body: writes.at(-1) }) });
    });
    await setImmediate();
    const edit = studio.get('onDocChange').onDocChange;
    const body = structuredClone(taslak.belge);
    const index = body.bolumler.findIndex(({ kimlik }) => taslak.bolumler.some((item) => item.kimlik === kimlik && item.zorunlu)
      && taslak.duzen.izinler.some((item) => item.bolum === kimlik && item.izinli.some(({ tur }) => tur === 'vurgu_kutusu')));
    assert.ok(index >= 0);
    const section = body.bolumler[index];
    section.bilesenler = [{ kimlik: section.kimlik + ':vurgu_kutusu.1', konum: 0, kaynak: { tur: 'yonetici', nitelik: 'bilgi', metin: 'İzle' } }];
    edit(body);
    await wait(1300);
    assert.equal(writes.length, 1);
    const empty = structuredClone(body);
    empty.bolumler[index].bloklar = [];
    edit(empty);
    first.resolve();
    await setImmediate();
    assert.equal(writes.length, 1);
    const valid = structuredClone(body);
    valid.bolumler[index].bloklar[0].parcalar[0].metin = 'Yeni anlatı';
    edit(valid);
    await wait(1300);
    assert.equal(writes.length, 2);
    assert.deepEqual(writes[1].belge, valid);
    const opened = await readStudioDraft({ deps, draftId: taslak.kimlik });
    assert.equal(opened.surum, taslak.surum + 2);
    assert.equal(opened.belge.bolumler[index].bloklar[0].parcalar[0].metin, 'Yeni anlatı');
  });
});

test('ekleme iptali aşamayı korur, yalnız başlıklı zorunlu bölüm incelemeyi durdurur, onaylı yeni üretimi engellemez', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps });
    const taslak = await generateStudioDraft({ deps, body: { yapilandirma: { ...REPORT_CONFIG, sunum: { gorseller: 'temel', bilesenler: { bolumler: [] } } } } });
    let generated = 0;
    let writes = 0;
    const studio = studioClient(t, 'eksik-anlati', async (url, init = {}) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (init.method === 'PATCH') writes++;
      if (url.endsWith('/drafts') && init.method === 'POST') {
        generated++;
        const next = await generateStudioDraft({ deps, body: JSON.parse(init.body) });
        return new Response(`event: taslak\ndata: ${JSON.stringify({ taslak: next })}\n\n`, { headers: { 'content-type': 'text/event-stream' } });
      }
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: taslak.kimlik }] });
      return Response.json({ taslak });
    });
    await setImmediate();
    const workspace = studio.get('onDocChange');
    workspace.dismissForm.current = () => false;
    workspace.onNext();
    await setImmediate();
    assert.equal(studio.stage(), 'duzenle');
    studio.select('yapilandir');
    assert.equal(studio.stage(), 'duzenle');
    workspace.dismissForm.current = null;
    const doc = structuredClone(workspace.doc);
    doc.bolumler[0].bloklar = [{ tur: 'alt_baslik', parcalar: [{ metin: 'Başlık' }] }];
    workspace.onDocChange(doc);
    studio.select('incele');
    await setImmediate();
    assert.equal(studio.stage(), 'duzenle');
    const banner = studio.find((node) => node.props?.title === 'Kayıt bekliyor');
    assert.ok(banner.props.children.includes(taslak.bolumler[0].baslik));
    studio.select('yapilandir');
    window.confirm = () => false;
    await studio.get('onGenerate').onGenerate();
    assert.equal(generated, 0);
    window.confirm = () => true;
    await studio.get('onGenerate').onGenerate();
    assert.equal(generated, 1);
    assert.equal(writes, 0);
  });
});

test('kapsamlı taslak yeniden açılır, salt incelemede yalnızca bağlı belgenin değişmesi taslağı kapatır', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps: { ...deps, sourcesFlag: () => true } });
    const initial = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const taslak = { ...initial, kaynaklar: { oturum: TEST_SOURCE_SESSION, ekBilgi: false, belgeler: [
      { kimlik: 'Y1', kapsam: 'Sayfa 2–3', kapsamAnahtari: 'sayfa:2-3' },
      { kimlik: 'Y2', kapsam: '“Özet” çalışma sayfası · A1:B2', kapsamAnahtari: 'hucre:A1:B2:Özet' }
    ] } };
    const session = { oturum: TEST_SOURCE_SESSION, kalanMs: 60000, butce: {}, belgeler: [
      { kimlik: 'Y1', kapsam: { tur: 'sayfa', sayfa: [2, 3], etiket: 'Sayfa 2–3' } },
      { kimlik: 'Y2', kapsam: { tur: 'hucre', sayfa: 'Özet', aralik: 'A1:B2', etiket: 'Özet' } }
    ] };
    const studio = studioClient(t, 'kapsamli-belge-donusu', async (url) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: taslak.kimlik }] });
      if (url.endsWith('/sources/' + TEST_SOURCE_SESSION)) return Response.json({ kaynakOturumu: session });
      return Response.json({ taslak });
    });
    await setImmediate();
    assert.equal(studio.stage(), 'duzenle');
    studio.get('onInspectedSession').onInspectedSession({ ...session, belgeler: [...session.belgeler, { kimlik: 'Y3' }] });
    assert.equal(studio.stage(), 'duzenle');
    studio.get('onInspectedSession').onInspectedSession({ ...session, belgeler: [session.belgeler[0], { kimlik: 'Y2' }] });
    assert.equal(studio.stage(), 'yapilandir');
    assert.equal(studio.get('onGenerate').hasDraft, false);
  });
});

test('üretimde eski kart özeti güncel kapsam bağını geçersiz kılmaz, daha yeni kapsam ise taslağı kapatır', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps: { ...deps, sourcesFlag: () => true } });
    const initial = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const taslak = { ...initial, kaynaklar: { oturum: TEST_SOURCE_SESSION, ekBilgi: false,
      belgeler: [{ kimlik: 'Y1', kapsamSurumu: 3, kapsamAnahtari: 'sayfa:1-2' }] } };
    const studio = studioClient(t, 'guncel-kapsam-bagi', async (url, init) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (init.method === 'POST') return new Response(`event: taslak\ndata: ${JSON.stringify({ taslak })}\n\n`, { headers: { 'content-type': 'text/event-stream' } });
      return Response.json({ taslaklar: [] });
    });
    await setImmediate();
    const form = studio.get('onGenerate');
    form.onSourcesChange({ ...form.sources, oturum: TEST_SOURCE_SESSION, dogrulandi: true, belgeSayisi: 1, belgeKimlikleri: ['Y1'],
      belgeOzetleri: [{ kimlik: 'Y1', kapsamSurumu: 1, kapsamAnahtari: 'sayfa:1-2' }], sureSonu: performance.now() + 60000 }, { synced: true });
    await studio.get('onGenerate').onGenerate();
    assert.equal(studio.stage(), 'duzenle');
    studio.get('onInspectedSession').onInspectedSession({ oturum: TEST_SOURCE_SESSION, belgeler: [
      { kimlik: 'Y1', kapsamSurumu: 5, kapsam: { tur: 'sayfa', sayfa: [1, 2] } }
    ] });
    assert.equal(studio.stage(), 'yapilandir');
    assert.equal(studio.get('onGenerate').hasDraft, false);
  });
});

test('geciken kart yanıtı açılan taslağın güncel kapsamını ve üretim seçimini geri alamaz', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps: { ...deps, sourcesFlag: () => true } });
    const initial = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const oturum = TEST_SOURCE_SESSION;
    const taslak = { ...initial, kaynaklar: { oturum, ekBilgi: false, belgeler: [{ kimlik: 'Y1', kapsamSurumu: 3 }] } };
    const session = (kapsamSurumu, kapsam) => ({ oturum, kalanMs: 60000, butce: {}, belgeler: [{ kimlik: 'Y1', kapsamSurumu, kapsam }] });
    const old = session(1, { tur: 'sayfa', sayfa: [1, 1], etiket: 'Sayfa 1' });
    const read = Promise.withResolvers();
    const delayed = Promise.withResolvers();
    const studio = studioClient(t, 'geciken-kaynak-karti', async (url) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: taslak.kimlik }] });
      if (url.endsWith('/sources/' + oturum)) return Response.json({ kaynakOturumu: session(3, null) });
      read.resolve();
      return delayed.promise;
    });
    await waitForDraftRead(read.promise);
    const form = studio.get('onGenerate');
    await form.onChange({ ...form.config, kunye: { baslik: 'Yeni kapsam' } });
    const sync = (view) => form.onSourcesChange({ ...form.sources, ...studioSessionSelection(form.sources, view) }, { synced: true });
    sync(old);
    delayed.resolve(Response.json({ taslak }));
    await setImmediate();
    for (const late of [false, true]) {
      if (late) sync(old);
      const { hasDraft, sources } = studio.get('onGenerate');
      assert.equal(hasDraft, true);
      assert.equal(sources.gorunum.belgeler[0].kapsam, null);
      assert.equal(sources.dogrulandi, true);
      assert.deepEqual(studioSourceRequest(sources).kapsamlar, [null]);
    }
    sync(session(4, old.belgeler[0].kapsam));
    assert.equal(studio.get('onGenerate').hasDraft, false);
  });
});

test('süren kendi kaydına dönüşte doğrulama yazımı bekler ve sonraki düzenleme yeni sürümle kaydedilir', { timeout: 10000 }, async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps });
    const draft = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const draftId = draft.kimlik;
    const started = Promise.withResolvers();
    const release = Promise.withResolvers();
    let reads = 0;
    const studio = studioClient(t, 'kendi-kaydina-donus', async (url, init = {}) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: draftId }] });
      if (init.method === 'PATCH') {
        started.resolve();
        await release.promise;
        return Response.json({ durum: await saveStudioDraft({ draftId, deps, body: JSON.parse(init.body) }) });
      }
      reads += 1;
      return Response.json({ taslak: await readStudioDraft({ draftId, deps }) });
    });
    await setImmediate();
    const edit = (text) => {
      const editor = studio.get('onDocChange');
      const doc = structuredClone(editor.doc);
      doc.bolumler[0].bloklar[0].parcalar[0].metin = text;
      editor.onDocChange(doc);
      return editor.flushSave();
    };
    const saving = edit('İlk değişiklik.');
    await started.promise;
    try {
      studio.activate(false);
      studio.activate(true);
      assert.equal(reads, 1);
      assert.equal(Boolean(studio.find((node) => node.props?.title === 'Taslak kullanılamıyor')), false);
    } finally {
      release.resolve();
      await saving;
    }
    await setImmediate();
    assert.equal(reads, 2);
    assert.equal(studio.get('onDocChange').draft.surum, draft.surum + 1);
    await edit('İkinci değişiklik.');
    assert.equal((await readStudioDraft({ draftId, deps })).surum, draft.surum + 2);
  });
});

test('yeniden doğrulamada yapılandırmayı değiştirmek taslağa dönüşü kilitlemez', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps });
    const draft = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const reading = Promise.withResolvers();
    const release = Promise.withResolvers();
    let reads = 0;
    const studio = studioClient(t, 'yapilandirmayi-koru', async (url) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [draft] });
      if (++reads === 2) { reading.resolve(); await release.promise; }
      return Response.json({ taslak: draft });
    });
    await setImmediate();
    studio.activate(false);
    studio.activate(true);
    await waitForDraftRead(reading.promise);
    studio.select('yapilandir');
    const form = studio.get('onGenerate');
    assert.equal(form.hasDraft, false);
    await form.onChange({ ...form.config, kunye: { ...form.config.kunye, baslik: 'Yeni başlık' } });
    release.resolve();
    await setImmediate();
    assert.equal(studio.stage(), 'yapilandir');
    assert.equal(studio.get('onGenerate').config.kunye.baslik, 'Yeni başlık');
    assert.equal(studio.get('onGenerate').hasDraft, true);
    studio.select('duzenle');
    await setImmediate();
    assert.equal(studio.get('onDocChange').draft.kimlik, draft.kimlik);
  });
});

test('dönüşte süresi dolan taslak yerine listedeki eski geçerli taslak açılır', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps });
    const older = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const newer = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    let expired = false;
    const studio = studioClient(t, 'onceki-gecerli-belge', async (url) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [newer, older] });
      if (url.endsWith(newer.kimlik)) return expired ? failureResponse('STUDIO_DRAFT_EXPIRED', 410) : Response.json({ taslak: newer });
      assert.ok(url.endsWith(older.kimlik));
      return Response.json({ taslak: older });
    });
    await setImmediate();
    assert.equal(studio.get('onDocChange').draft.kimlik, newer.kimlik);
    studio.activate(false);
    expired = true;
    studio.activate(true);
    await setImmediate();
    studio.stage();
    await setImmediate();
    assert.equal(studio.get('onDocChange').draft.kimlik, older.kimlik);
  });
});

test('dönüş doğrulaması sıradaki inceleme yazımının sürümünü bekler', async (t) => {
  await withStudioStack({}, async ({ deps }) => {
    const options = await loadStudioOptions({ deps });
    const draft = await generateStudioDraft({ deps, body: { yapilandirma: REPORT_CONFIG } });
    const draftId = draft.kimlik;
    const started = Promise.withResolvers();
    const release = Promise.withResolvers();
    const versions = [];
    const retention = [];
    const studio = studioClient(t, 'inceleme-sirasini-koru', async (url, init = {}) => {
      if (url.endsWith('/options')) return Response.json(options);
      if (url.endsWith('/drafts')) return Response.json({ taslaklar: [{ kimlik: draftId }] });
      if (init.method === 'PATCH') {
        started.resolve();
        await release.promise;
        return Response.json({ durum: await saveStudioDraft({ deps, draftId, body: JSON.parse(init.body) }) });
      }
      const taslak = await readStudioDraft({ deps, draftId });
      versions.push(taslak.incelemeSurumu);
      return Response.json({ taslak });
    }, { onRetainChange: (value) => retention.push(value) });

    await setImmediate();
    studio.select('incele');
    await setImmediate();
    const review = studio.get('onReviewed').onReviewed(draft.bolumler[0].kimlik, true, draft.surum);
    await waitForDraftRead(started.promise);
    studio.activate(false);
    assert.equal(retention.at(-1), true, 'Süren inceleme yazımı Stüdyoyu bağlı tutar.');
    studio.activate(true);
    await setImmediate();
    assert.equal(versions.length, 1);
    release.resolve();
    assert.equal(await review, true);
    await setImmediate();
    assert.deepEqual(versions, [draft.incelemeSurumu, draft.incelemeSurumu + 1]);
  });
});

for (const background of [false, true]) {
  test((background ? 'arka planda' : 'ekranda') + ' tamamlanan üretim görüldükten sonra yeniden duyurulmaz', async (t) => {
    await withStudioStack({}, async ({ deps }) => {
      t.mock.method(Date, 'now', () => deps.now().getTime());
      const options = await loadStudioOptions({ deps });
      const started = Promise.withResolvers();
      const release = Promise.withResolvers();
      const events = [];
      const studio = studioClient(t, 'bildirim-' + background, async (url, init = {}) => {
        if (url.endsWith('/options')) return Response.json(options);
        if (init.method === 'POST') {
          started.resolve();
          await release.promise;
          const taslak = await generateStudioDraft({ deps, body: JSON.parse(init.body) });
          return new Response('event: taslak\ndata: ' + JSON.stringify({ taslak }) + '\n\n', { headers: { 'content-type': 'text/event-stream' } });
        }
        if (url.endsWith('/drafts')) return Response.json({ taslaklar: [] });
        return Response.json({ taslak: await readStudioDraft({ deps, draftId: url.split('/').at(-1) }) });
      }, { onRunChange: (value) => events.push(value) });
      await setImmediate();
      const running = studio.get('onGenerate').onGenerate();
      await waitForDraftRead(started.promise);
      if (background) studio.activate(false);
      release.resolve();
      await running;
      studio.stage();
      if (background) {
        assert.equal(events.at(-1), 'ready');
        studio.activate(true);
        await setImmediate();
      }
      assert.ok(studio.get('onDocChange').draft.kimlik);
      studio.activate(false);
      assert.equal(events.at(-1), null);
      assert.equal(events.filter((value) => value === 'ready').length, Number(background));
    });
  });
}

test('Atölye odakla kapalı grubu açmaz, belgeden gelen alan hedefi açar', () => {
  const config = defaultStudioConfig();
  const options = { kapsam: { projeler: [] } };
  const props = { report: studioReportPlan({ config, options }), config, options, now: Date.now(), workshop: true };
  const view = mountComponent(StudioConfigure, props);
  try {
    const group = (panel) => findElement(view.render({ ...props, panel }), (node) => node.type?.name === 'ConfigureGroup').props;
    const first = group(null);
    first.onToggle();
    assert.equal(group({ tab: first.item.id }).open, false);
    assert.equal(group({ tab: first.item.id, target: 'baslik' }).open, true);
  } finally { view.unmount(); }
});

test('Stüdyo sahibi yetki genişlemesinde korunur, son kapsam daraldığında ve oturum değiştiğinde yenilenir', (t) => {
  const first = { id: 'a', accessLevel: 'FULL' };
  const state = { session: { dataMode: 'actual', sessionId: 'ilk' }, currentUser: { id: 'ayse' }, projects: [first] };
  globalThis[CLIENT_STATE] = state;
  const wrapper = mountComponent(ExecutiveReportStudio, {});
  t.after(() => { wrapper.unmount(); delete globalThis[CLIENT_STATE]; });
  const owner = () => wrapper.render({}).props.owner;
  const original = owner();
  state.projects = [first, { id: 'b', accessLevel: 'PARTIAL' }];
  state.assignmentScopeSicils = ['123'];
  assert.equal(owner(), original);
  state.projects = [first];
  state.assignmentScopeSicils = [];
  const contracted = owner();
  assert.notEqual(contracted, original);
  state.session = { ...state.session, sessionId: 'ikinci' };
  assert.notEqual(owner(), contracted);
});
