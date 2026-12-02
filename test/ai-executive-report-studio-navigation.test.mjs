import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { setImmediate } from 'node:timers/promises';
import test from 'node:test';
import { CLIENT_STATE, findElement, mountComponent } from './helpers/clientComponentHarness.mjs';
import { withStudioStack } from './helpers/executiveStudioHarness.mjs';

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('/executive-report.css')) return { format: 'module', source: '', shortCircuit: true };
    return nextLoad(url, context);
  }
});

const { default: ExecutiveReportStudio } = await import('../src/features/ai/reports/executive/ExecutiveReportStudio.jsx');
const { generateStudioDraft, loadStudioOptions } = await import('../src/server/ai/report/reportStudioService.js');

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
    const invalid = { code: 'STUDIO_DRAFT_INVALIDATED', message: 'Kayıtlar değişti.', details: { neden: 'kanit' } };
    t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
      if (init.method === 'PATCH') {
        const gate = Promise.withResolvers();
        saves.push(gate);
        return gate.promise;
      }
      if (init.method === 'POST' && url.endsWith('/drafts')) {
        return new Response(`event: hata\ndata: ${JSON.stringify({ kod: invalid.code, ileti: invalid.message, ayrinti: invalid.details })}\n\n`,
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
    const wrapper = mountComponent(ExecutiveReportStudio, {});
    const studio = mountComponent(wrapper.output.type, wrapper.output.props);
    const get = (prop) => {
      const found = findElement(studio.render(), (node) => Object.hasOwn(node.props ?? {}, prop));
      assert.ok(found, prop);
      return found.props;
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
      assert.equal(get('onDocChange').readOnly, false, 'yeni üretimin kanıt hatası önceki taslağı kilitlemez');

      edit('Kanıtı değişmiş bir taslak.');
      select('incele');
      await setImmediate();
      assert.equal(saves.length, 3);
      saves[2].resolve(Response.json({ error: invalid }, { status: 409 }));
      await setImmediate();
      assert.equal(get('onDocChange').readOnly, true);
      select('yapilandir');
      const config = get('onGenerate');
      await config.onChange({ ...config.config, istek: { ...config.config.istek, notlar: 'haric' } });
      assert.equal(discardCount, 1);
      assert.equal(get('onSelect').availability.duzenle, false, 'rıza çekildiğinde salt okunur kopya da bırakılır');
    } finally {
      studio.unmount();
      wrapper.unmount();
      delete globalThis[CLIENT_STATE];
      delete globalThis.window;
    }
  });
});
