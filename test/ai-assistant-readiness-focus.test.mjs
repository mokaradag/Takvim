import assert from 'node:assert/strict';
import test from 'node:test';
import React, { act } from 'react';
import { button, click, mountDom } from './helpers/clientDomHarness.mjs';

const { RotaAssistantPanel } = await import('../src/features/ai/assistant/RotaAssistant.jsx');
const { createAssistantController } = await import('../src/features/ai/assistant/assistantController.js');
const { useModalFocusTrap } = await import('../src/hooks/useModalFocusTrap.js');

function panelFor(t, focused, listing) {
  const requests = [];
  const sent = [];
  const controller = createAssistantController({ api: {
    streamAssistantTurnRequest: ({ message }) => { sent.push(message); return new Promise(() => {}); },
    loadAssistantReadinessRequest: () => new Promise(resolve => requests.push(resolve)),
    listAssistantConversationsRequest: async () => listing ?? { ok: true, conversations: [], nextCursor: null }
  } });
  const assistant = { controller, open: true, actual: true, focused, focusRequest: 1, launcherRef: { current: null }, close() {} };
  const panel = mountDom(RotaAssistantPanel, { assistant });
  t.after(() => { panel.unmount(); controller.dispose(); });
  act(() => { void controller.activate(); });
  const input = panel.host.querySelector('textarea');
  assert.equal(document.activeElement, input);
  act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(input, 'Haftalık özet');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  return {
    host: panel.host, sent, controller,
    fail: (code = 'DATABASE_UNAVAILABLE') => act(async () => requests.shift()({ ok: false, code })),
    unavailable: () => act(async () => requests.shift()({ ok: true, assistant: { available: false, modes: [] } })),
    refresh: () => act(() => { void controller.activate({ refresh: true }); }),
    succeed: () => act(async () => requests.shift()({ ok: true, assistant: { available: true, modes: [{ id: 'standard', available: true }] } }))
  };
}

for (const focused of [false, true]) {
  test(`${focused ? 'kipli' : 'yan'} panelde hazırlık reddi odağı bildirime, yeniden deneme taslağa taşır`, async (t) => {
    const { host, fail, succeed } = panelFor(t, focused);
    for (let i = 0; i < 2; i++) {
      await fail();
      assert.equal(document.activeElement, host.querySelector('[role="alert"]'));
      click(button('Yeniden dene', host));
      assert.equal(document.activeElement, host.querySelector('textarea'));
      assert.equal(document.activeElement.value, 'Haftalık özet');
    }
    await succeed();
    assert.equal(document.activeElement.value, 'Haftalık özet');
  });
}

function UpperDialog() {
  const containerRef = React.useRef(null);
  const initialFocusRef = React.useRef(null);
  useModalFocusTrap({ containerRef, initialFocusRef, priority: 500, onClose() {} });
  return React.createElement('div', { ref: containerRef }, React.createElement('button', { ref: initialFocusRef }, 'Üst pencere'));
}

test('hazırlık hatası üst pencerenin klavye sahipliğini değiştirmez', async (t) => {
  const { fail } = panelFor(t, true);
  const dialog = mountDom(UpperDialog);
  try {
    await fail();
    assert.equal(document.activeElement, button('Üst pencere', dialog.host));
  } finally {
    dialog.unmount();
  }
});

test('kullanıcının geçtiği uygulama düğmesi hazırlık reddinde odağı korur', async (t) => {
  const { fail } = panelFor(t, false);
  const target = document.body.appendChild(document.createElement('button'));
  t.after(() => target.remove());
  target.focus();
  await fail();
  assert.equal(document.activeElement, target);
});

test('hazırlık sırasında basılı Enter göndermez, tuş bırakılıp yeniden basıldığında yalnızca bir istek çıkar', async (t) => {
  const { host, succeed, sent } = panelFor(t, false);
  const input = host.querySelector('textarea');
  const enter = (options = {}, type = 'keydown') => {
    const event = new KeyboardEvent(type, { key: 'Enter', bubbles: true, cancelable: true, ...options });
    act(() => { input.dispatchEvent(event); });
    return event.defaultPrevented;
  };
  assert.ok(enter());
  await succeed();
  assert.ok(enter({ repeat: true }));
  assert.equal(enter({ shiftKey: true, repeat: true }), false);
  assert.equal(enter({ isComposing: true }), false);
  assert.deepEqual(sent, []);
  assert.equal(input.value, 'Haftalık özet');
  enter({}, 'keyup');
  assert.ok(enter());
  assert.deepEqual(sent, ['Haftalık özet']);
});

for (const code of ['SESSION_REQUIRED', 'UNAUTHORIZED']) {
  test(`${code} reddinde yerel taslak yalnız kopyalanabilir ve oturumla birlikte silinir`, async (t) => {
    const { host, controller, fail, sent } = panelFor(t, false);
    await fail(code);
    const copy = host.querySelector('textarea[readonly]');
    assert.equal(copy?.value, 'Haftalık özet');
    copy.select();
    assert.equal(copy.selectionEnd, copy.value.length);
    assert.equal(host.querySelector('form, [aria-label="Geçmiş konuşmalar"], .rota-assistant-source'), null);
    assert.equal(controller.send('deneme').ok, false);
    assert.deepEqual(sent, []);
    act(() => controller.dispose());
    assert.equal(host.querySelector('textarea').value, '');
  });
}

for (const moved of [false, true]) {
  test(`hazırlık düzelince odak ${moved ? 'kullanıcının seçtiği düğmede kalır' : 'bildirimden taslağa geçer'}`, async (t) => {
    const { host, unavailable, refresh, succeed } = panelFor(t, false);
    await unavailable();
    assert.equal(document.activeElement, host.querySelector('[role="alert"]'));
    refresh();
    const close = host.querySelector('[aria-label="Bilgin’i kapat"]');
    if (moved) close.focus();
    await succeed();
    assert.ok(document.activeElement === (moved ? close : host.querySelector('textarea')));
  });
}

for (const first of [false, true]) {
  test(`geçmiş oturumu hazırlıktan ${first ? 'önce' : 'sonra'} reddederse ilk taslak yalnızca kopyalanabilir`, async (t) => {
    let rejectSession;
    const listing = new Promise(resolve => { rejectSession = () => resolve({ ok: false, code: 'SESSION_REQUIRED' }); });
    const { host, controller, succeed, sent } = panelFor(t, false, listing);
    if (first) await act(async () => rejectSession());
    await succeed();
    if (!first) await act(async () => rejectSession());
    assert.equal(host.querySelector('textarea[readonly]')?.value, 'Haftalık özet');
    assert.equal(host.querySelector('form, [aria-label="Geçmiş konuşmalar"], .rota-assistant-source'), null);
    assert.equal(controller.send('deneme').ok, false);
    assert.deepEqual(sent, []);
  });
}
