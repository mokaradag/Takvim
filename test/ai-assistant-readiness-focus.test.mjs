import assert from 'node:assert/strict';
import test from 'node:test';
import React, { act } from 'react';
import { button, click, mountDom } from './helpers/clientDomHarness.mjs';

const { RotaAssistantPanel } = await import('../src/features/ai/assistant/RotaAssistant.jsx');
const { createAssistantController } = await import('../src/features/ai/assistant/assistantController.js');
const { useModalFocusTrap } = await import('../src/hooks/useModalFocusTrap.js');

function panelFor(t, focused) {
  const requests = [];
  const controller = createAssistantController({ api: {
    loadAssistantReadinessRequest: () => new Promise(resolve => requests.push(resolve)),
    listAssistantConversationsRequest: async () => ({ ok: true, conversations: [], nextCursor: null })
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
    host: panel.host,
    fail: () => act(async () => requests.shift()({ ok: false, code: 'DATABASE_UNAVAILABLE' })),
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
