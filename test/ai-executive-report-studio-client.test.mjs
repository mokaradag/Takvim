import assert from 'node:assert/strict';
import test from 'node:test';
import { discardStudioDraft, downloadStudioDocument, saveStudioDraft } from '../src/features/ai/reports/executive/studioClient.js';

test('istemci: gerekçesiz silme geçerli JSON gönderir ve boş başarı yanıtını doğrulanmış saymaz', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ silindi: true }));
  assert.equal((await discardStudioDraft('taslak')).silindi, true);
  assert.equal(fetch.mock.calls[0].arguments[1].body, '{}');
  fetch.mock.mockImplementation(async () => new Response(null, { status: 200 }));
  assert.equal((await discardStudioDraft('taslak', { reason: 'riza_geri_cekildi' })).code, 'INVALID_RESPONSE');
  assert.equal((await saveStudioDraft('taslak', { surum: 1 })).code, 'INVALID_RESPONSE');
});

test('istemci: indirme başlıklarından sonra kesilen gövde ağ hatası olarak döner', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({
    start(controller) { controller.error(new TypeError('Bağlantı kesildi')); }
  }), { headers: { 'content-type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' } }));
  const result = await downloadStudioDocument('taslak', 1);
  assert.equal(result.ok, false);
  assert.equal(result.code, 'NETWORK');
});
