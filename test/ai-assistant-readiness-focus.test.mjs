import assert from 'node:assert/strict';
import test from 'node:test';
import React, { act } from 'react';
import { button, click, mountDom } from './helpers/clientDomHarness.mjs';

const { RotaAssistantPanel } = await import('../src/features/ai/assistant/RotaAssistant.jsx');
const { createAssistantController } = await import('../src/features/ai/assistant/assistantController.js');
const { useModalFocusTrap } = await import('../src/hooks/useModalFocusTrap.js');

function panelFor(t, focused, listing, detail) {
  const requests = [];
  const sent = [];
  const controller = createAssistantController({ api: {
    loadAssistantConversationRequest: async () => detail,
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
    unavailable: (reason = 'PROFILE_UNAVAILABLE') => act(async () => requests.shift()({ ok: true, assistant: { available: false, reason, modes: [] } })),
    refresh: () => act(() => { void controller.activate({ refresh: true }); }),
    succeed: () => act(async () => requests.shift()({ ok: true, assistant: { available: true, modes: [{ id: 'standard', available: true }] } }))
  };
}

for (const focused of [false, true]) {
  test(`${focused ? 'kipli' : 'yan'} panelde geçici hazırlık hatası duyurulur, yazma odağı ve yeniden deneme korunur`, async (t) => {
    const { host, fail, succeed } = panelFor(t, focused);
    for (let i = 0; i < 2; i++) {
      await fail();
      assert.ok(host.querySelector('[role="alert"]'));
      assert.ok(!host.querySelector('.is-welcome, .rota-assistant-motif'));
      assert.ok(document.activeElement === host.querySelector('textarea'));
      assert.equal(host.querySelector('textarea').readOnly, false);
      assert.equal(host.querySelector('textarea').disabled, false);
      assert.equal(button('Gönder', host).disabled, true);
      click(button('Yeniden dene', host));
      assert.ok(document.activeElement === host.querySelector('textarea'));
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
  const hint = () => input.getAttribute('aria-describedby').split(' ').map(id => document.getElementById(id).textContent).join(' ');
  const live = () => host.querySelector('.rota-assistant-composer-hint').textContent;
  assert.equal(live(), '');
  assert.equal(input.getAttribute('enterkeyhint'), null);
  assert.match(hint(), /Gönderim şu anda kapalı/);
  assert.doesNotMatch(hint(), /Enter gönderir/);
  assert.ok(enter());
  await succeed();
  assert.equal(live(), '');
  assert.equal(input.getAttribute('enterkeyhint'), 'send');
  assert.match(hint(), /Enter gönderir/);
  assert.ok(enter({ repeat: true }));
  assert.equal(enter({ shiftKey: true, repeat: true }), false);
  assert.equal(enter({ isComposing: true }), false);
  assert.deepEqual(sent, []);
  assert.equal(input.value, 'Haftalık özet');
  enter({}, 'keyup');
  assert.ok(enter());
  assert.deepEqual(sent, ['Haftalık özet']);
  assert.equal(live(), '');
  assert.equal(input.getAttribute('enterkeyhint'), null);
});

for (const code of ['SESSION_REQUIRED', 'UNAUTHORIZED']) {
  test(`${code} reddinde yerel taslak yalnız kopyalanabilir ve oturumla birlikte silinir`, async (t) => {
    const { host, controller, fail, sent } = panelFor(t, false);
    await fail(code);
    const copy = host.querySelector('textarea[readonly]');
    assert.equal(copy?.value, 'Haftalık özet');
    copy.select();
    assert.equal(copy.selectionEnd, copy.value.length);
    assert.equal(host.querySelector('form, .rota-assistant-title, .rota-composer-options'), null);
    assert.equal(controller.send('deneme').ok, false);
    assert.deepEqual(sent, []);
    act(() => controller.dispose());
    assert.equal(host.querySelector('textarea').value, '');
  });
}

for (const moved of [false, true, 'taslak']) {
  test(`hazırlık düzelince odak ${moved === 'taslak' ? 'kopyalama alanından yazma alanına geçer' : moved ? 'kullanıcının seçtiği düğmede kalır' : 'bildirimden taslağa geçer'}`, async (t) => {
    const { host, unavailable, refresh, succeed } = panelFor(t, false);
    await unavailable();
    assert.equal(document.activeElement, host.querySelector('[role="alert"]'));
    assert.equal(host.querySelector('textarea[readonly]').value, 'Haftalık özet');
    refresh();
    const close = host.querySelector('[aria-label="Bilgin’i kapat"]');
    if (moved === 'taslak') host.querySelector('textarea[readonly]').focus();
    else if (moved) close.focus();
    await succeed();
    assert.equal(host.querySelectorAll('textarea').length, 1);
    assert.equal(host.querySelector('textarea:not([readonly])').value, 'Haftalık özet');
    assert.ok(document.activeElement === (moved === true ? close : host.querySelector('textarea')));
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
    assert.equal(host.querySelector('form, .rota-assistant-title, .rota-composer-options'), null);
    assert.equal(controller.send('deneme').ok, false);
    assert.deepEqual(sent, []);
  });
}

test('geçici hazırlık hatası daha önce reddedilen oturumu yeniden açmaz', async t => {
  const { host, fail, controller } = panelFor(t, false, { ok: false, code: 'SESSION_REQUIRED' });
  await act(async () => {});
  await fail();
  assert.equal(controller.getState().failure.action, 'reload');
  assert.equal(host.querySelector('textarea[readonly]').value, 'Haftalık özet');
  assert.equal(controller.canSend(), false);
});

const openHistory = (host) => click(host.querySelector('.rota-assistant-title'));

test('geçmiş açıkken oturum reddedilirse liste kapanır ve etkin taslak kopyalanır', async t => {
  const list = Promise.withResolvers();
  const { host, succeed, controller } = panelFor(t, false, list.promise);
  await succeed();
  openHistory(host);
  assert.ok(document.querySelector('.rota-assistant-picker'));
  await act(async () => list.resolve({ ok: false, code: 'SESSION_REQUIRED' }));
  assert.equal(document.querySelector('.rota-assistant-picker'), null);
  assert.equal(host.querySelector('textarea[readonly]').value, 'Haftalık özet');
  assert.equal(controller.canSend(), false);
});

const conversation = { id: 'a', title: 'Önceki konu', updatedAt: new Date().toISOString() };
const history = { ok: true, conversations: [conversation] };
for (const code of ['SESSION_REQUIRED', 'DATABASE_UNAVAILABLE']) {
  test(`kayıtlı konuşma açılırken ${code} aktarılmış taslağı göndermeden korur`, async t => {
    const { host, succeed, controller } = panelFor(t, false, history, { ok: false, code });
    await succeed();
    openHistory(host);
    click(document.querySelector('.rota-assistant-history-open'));
    await act(async () => {});
    assert.equal(host.querySelector('textarea[readonly]').value, 'Haftalık özet');
    assert.equal(controller.canSend(), false);
    assert.equal(host.querySelector('form'), null);
  });
}

test('konuşma içindeki gönder düğmesinden uyarıya ve ayarlar eyleminden yazı alanına odak geçer', async t => {
  const messages = [{ role: 'user', id: 'u', turnId: 't', content: 'Soru' },
    { role: 'assistant', id: 'a', replyToId: 'u', content: 'Yanıt', finishReason: 'stop' }];
  const { host, controller, succeed, refresh, unavailable } = panelFor(t, false, history, { ok: true, conversation, messages });
  await succeed();
  await act(async () => controller.openConversation('a'));
  const input = host.querySelector('textarea');
  act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(input, 'Yeni soru');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  button('Gönder', host).focus();
  assert.equal(document.activeElement, button('Gönder', host));
  refresh();
  await unavailable('AI_KEY_MISSING');
  const alert = host.querySelector('.rota-assistant-thread [role="alert"]');
  assert.equal(document.activeElement, alert);
  alert.querySelector('button').focus();
  refresh();
  await succeed();
  assert.ok(document.activeElement === host.querySelector('textarea'));
  assert.equal(document.activeElement.value, 'Yeni soru');
});

test('silinmiş kaydın uyarısından yeni konuşmaya geçince ilk taslak bir kez taşınır', async t => {
  const { host, succeed, sent } = panelFor(t, false, history, { ok: false, code: 'NOT_FOUND' });
  await succeed();
  openHistory(host);
  click(document.querySelector('.rota-assistant-history-open'));
  await act(async () => {});
  click(button('Yeni konuşma başlat', host.querySelector('.rota-assistant-notice')));
  assert.equal(host.querySelector('textarea:not([readonly])').value, 'Haftalık özet');
  assert.deepEqual(sent, []);
});

test('oturum reddi yenileme ve ağ hatası boyunca yetkili hazırlığa kadar sürer', async t => {
  const { host, fail, refresh, controller, succeed, sent } = panelFor(t, false);
  await fail('SESSION_REQUIRED');
  const locked = () => {
    assert.equal(controller.getState().failure?.action, 'reload');
    assert.equal(host.querySelector('textarea[readonly]')?.value, 'Haftalık özet');
    assert.equal(controller.canSend(), false);
  };
  refresh();
  locked();
  await fail('NETWORK');
  locked();
  refresh();
  await succeed();
  assert.equal(host.querySelector('textarea:not([readonly])').value, 'Haftalık özet');
  assert.deepEqual(sent, []);
});

test('yenileme hatasında yeni konuşma da gönderimi engeller ve yeniden denemeyi gösterir', async t => {
  const { host, fail, refresh, controller, succeed, sent } = panelFor(t, false);
  await succeed();
  refresh();
  await fail('NETWORK');
  assert.ok(button('Yeniden dene', host).closest('[role="alert"]'));
  assert.ok(document.activeElement === host.querySelector('textarea'));
  click(button('Yeni konuşma', host));
  assert.equal(controller.canSend(), false);
  click(button('Yeniden dene', host));
  assert.equal(controller.canSend(), false);
  const close = host.querySelector('[aria-label="Bilgin’i kapat"]');
  close.focus();
  await new Promise(resolve => requestAnimationFrame(resolve));
  await succeed();
  assert.ok(document.activeElement === close);
  assert.equal(controller.canSend(), true);
  assert.deepEqual(sent, []);
});
