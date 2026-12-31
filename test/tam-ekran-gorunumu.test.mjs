import assert from 'node:assert/strict';
import test from 'node:test';
import React, { act } from 'react';
import { button, click, key, mountDom } from './helpers/clientDomHarness.mjs';

const { useScreenView } = await import('../src/components/shell/useScreenView.js');
const { ScreenExitButton } = await import('../src/components/shell/ScreenExitButton.jsx');
const { SidebarUserPanel } = await import('../src/components/shell/SidebarUserPanel.jsx');
const { resolveScreenView, SCREEN_VIEWS } = await import('../src/components/shell/screenView.js');

/** jsdom tam ekranı bilmez; tarayıcının kuralları (izin, olay, ret) burada verilir. */
function browser(t, { enabled = true, refuse = false, gesture = true, tekIstek = false } = {}) {
  let element = null;
  // Tarayıcı, kullanıcı eylemi yokken isteği reddeder; sınama eylemi burada verir ya da geri alır.
  const izin = { gesture };
  const requests = [];
  const change = (next) => {
    element = next;
    document.dispatchEvent(new window.Event('fullscreenchange'));
  };
  Object.defineProperties(document, {
    fullscreenEnabled: { configurable: true, value: enabled },
    fullscreenElement: { configurable: true, get: () => element },
    exitFullscreen: { configurable: true, value: async () => change(null) }
  });
  document.documentElement.requestFullscreen = async (options) => {
    requests.push(options);
    if (refuse || !izin.gesture) throw new TypeError('Permissions check failed');
    if (tekIstek) izin.gesture = false; // Tıklamanın izni ilk istekte harcanır.
    change(document.documentElement);
  };
  t.after(() => {
    for (const name of ['fullscreenEnabled', 'fullscreenElement', 'exitFullscreen']) delete document[name];
    delete document.documentElement.requestFullscreen;
  });
  return { requests, izin, leave: () => act(async () => change(null)), isOpen: () => Boolean(element) };
}

function Kabuk({ onView, ...props }) {
  const headingRef = React.useRef(null);
  const screen = useScreenView({ ready: true, openAtStart: false, ...props, headingRef });
  onView(screen);
  return React.createElement('div', null,
    React.createElement('h1', { ref: headingRef, tabIndex: -1 }, 'Plan'),
    React.createElement('input', { 'aria-label': 'Ara' }),
    screen.active && React.createElement(ScreenExitButton, { onExit: screen.exit }),
    React.createElement('p', { role: 'status' }, screen.announcement));
}

function open(t, props) {
  let screen;
  const view = mountDom(Kabuk, { ...props, onView: (value) => { screen = value; } });
  t.after(view.unmount);
  return { ...view, get screen() { return screen; }, enter: (...args) => act(async () => { await screen.enter(...args); }) };
}

const frame = () => act(async () => { await new Promise((resolve) => { requestAnimationFrame(resolve); }); });
const settle = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve); }); });

test('tanınmayan tam ekran tercihi tarayıcı tam ekranına döner', () => {
  assert.deepEqual([undefined, null, 'kiosk', true].map(resolveScreenView), Array(4).fill('tarayici'));
  assert.deepEqual(SCREEN_VIEWS.map(({ id }) => resolveScreenView(id)), ['tarayici', 'odak', 'ikisi']);
});

test('açılışta tam ekran ilk tıklamayı bekler, sayfa yüklemesinde bir kez denenir', async (t) => {
  const tarayici = browser(t, { gesture: false });
  let screen;
  const kabuk = open(t, { preference: 'tarayici', openAtStart: true, ready: false });
  click(kabuk.host.querySelector('h1'));
  assert.equal(tarayici.requests.length, 0, 'karşılama açıkken başlamaz');
  kabuk.render({ preference: 'tarayici', openAtStart: true, ready: true, onView: (value) => { screen = value; } });
  await settle();
  assert.equal(tarayici.requests.length, 1, 'kabuk hazır olunca beklemeden istenir');
  assert.deepEqual([screen.active, screen.refused], [false, false], 'kendiliğinden yapılan denemenin reddi bildirilmez');
  tarayici.izin.gesture = true;
  key('Escape', kabuk.host.querySelector('h1'));
  assert.equal(tarayici.requests.length, 1, 'Esc tam ekran başlatmaz');
  kabuk.host.querySelector('h1').dispatchEvent(new window.KeyboardEvent('keydown', { bubbles: true, keyCode: 229 }));
  assert.equal(tarayici.requests.length, 1, 'IME başlangıcı tam ekran başlatmaz');
  window.addEventListener('click', event => event.stopPropagation(), { capture: true, once: true });
  click(kabuk.host.querySelector('h1'));
  assert.equal(tarayici.requests.length, 1, 'sürüklemenin bastırdığı tıklama tam ekran başlatmaz');
  click(kabuk.host.querySelector('h1'));
  await settle();
  assert.deepEqual([tarayici.requests.length, screen.active], [2, true]);
  await tarayici.leave();
  click(kabuk.host.querySelector('h1'));
  await settle();
  const again = open(t, { preference: 'tarayici', openAtStart: true });
  click(again.host.querySelector('h1'));
  await settle();
  assert.equal(tarayici.requests.length, 2, 'çıkan kullanıcı yeniden tam ekrana alınmaz');
});

test('girişteki tıklama geçerliyken ya da kurum izin verdiyse açılışta tam ekran beklemeden açılır', async (t) => {
  for (const [preference, focused, tekIstek] of [['tarayici', false, false], ['ikisi', true, false], ['ikisi', true, true]]) {
    // Kabuk başına bir deneme kuralı yeni sayfa yüklemesiyle sıfırlanır.
    const { useScreenView: yeniYukleme } = await import(`../src/components/shell/useScreenView.js?yukleme=${preference}-${tekIstek}`);
    const tarayici = browser(t, { tekIstek });
    let screen;
    const { host, unmount } = mountDom(function Sayfa() {
      const headingRef = React.useRef(null);
      screen = yeniYukleme({ preference, openAtStart: true, ready: true, headingRef });
      return React.createElement('h1', { ref: headingRef, tabIndex: -1 }, 'Plan');
    });
    await settle();
    assert.deepEqual([screen.active, screen.focused], [true, focused], preference);
    const { length } = tarayici.requests;
    tarayici.izin.gesture = true;
    await tarayici.leave();
    click(host.querySelector('h1'));
    await settle();
    assert.deepEqual([tarayici.requests.length, screen.active], [length, false], 'çıkan kullanıcı ilk tıklamada geri alınmaz');
    unmount();
  }
});

test('açılış isteği beklerken değişen tercih geçerlidir', async (t) => {
  const { useScreenView: yeniYukleme } = await import('../src/components/shell/useScreenView.js?yukleme=degisen-tercih');
  const tarayici = browser(t);
  const iste = document.documentElement.requestFullscreen;
  let ac;
  const bekleyen = new Promise((resolve) => { ac = resolve; });
  document.documentElement.requestFullscreen = async (options) => { await bekleyen; return iste(options); };
  let screen;
  const kabuk = mountDom(function Sayfa({ preference }) {
    const headingRef = React.useRef(null);
    screen = yeniYukleme({ preference, openAtStart: true, ready: true, headingRef });
    return React.createElement('h1', { ref: headingRef, tabIndex: -1 }, 'Plan');
  }, { preference: 'ikisi' });
  t.after(kabuk.unmount);
  kabuk.render({ preference: 'tarayici' });
  ac();
  await settle();
  assert.equal(tarayici.isOpen(), true);
  assert.deepEqual([screen.active, screen.focused], [true, false], 'kenar çubuğu yerinde kalır');
});

test('tarayıcı tam ekranı açılır, menü yerinde kalır; çıkış düğmesi görünür ve odak başlığa döner', async (t) => {
  const tarayici = browser(t);
  const kabuk = open(t, { preference: 'tarayici' });
  assert.equal(kabuk.host.querySelector('.screen-exit'), null);
  await kabuk.enter();
  assert.equal(tarayici.requests.length, 1);
  assert.deepEqual([kabuk.screen.active, kabuk.screen.focused], [true, false]);
  assert.equal(kabuk.host.querySelector('[role="status"]').textContent, 'Tam ekran açıldı. Çıkmak için Esc tuşuna basın.');
  const exit = button('Tam ekrandan çık', kabuk.host);
  act(() => exit.focus());
  click(exit);
  await settle();
  assert.equal(tarayici.isOpen(), false);
  assert.equal(kabuk.screen.active, false);
  await frame();
  assert.equal(document.activeElement, kabuk.host.querySelector('h1'));
  assert.equal(kabuk.host.querySelector('[role="status"]').textContent, 'Tam ekran kapandı.');
});

test('Esc ya da F11 ile tarayıcıdan çıkılınca birlikte açılan odak görünümü de kapanır', async (t) => {
  const tarayici = browser(t);
  const kabuk = open(t, { preference: 'ikisi' });
  await kabuk.enter();
  assert.deepEqual([kabuk.screen.active, kabuk.screen.focused], [true, true]);
  await tarayici.leave();
  assert.deepEqual([kabuk.screen.active, kabuk.screen.focused], [false, false]);
});

test('tarayıcı izin vermezse görünüm değişmez, bunun yerine odak görünümü önerilir', async (t) => {
  browser(t, { refuse: true });
  for (const preference of ['tarayici', 'ikisi']) {
    const kabuk = open(t, { preference });
    await kabuk.enter();
    assert.deepEqual([kabuk.screen.active, kabuk.screen.refused], [false, true], preference);
    await kabuk.enter('odak');
    assert.deepEqual([kabuk.screen.focused, kabuk.screen.refused], [true, false], preference);
  }
});

test('tam ekranı desteklemeyen tarayıcıda odak görünümü açılır', async (t) => {
  const tarayici = browser(t, { enabled: false });
  const kabuk = open(t, { preference: 'tarayici' });
  await kabuk.enter();
  assert.equal(tarayici.requests.length, 0);
  assert.equal(kabuk.screen.focused, true);
});

test('odak görünümünde Esc yalnızca başka bir iş onu kullanmıyorsa çıkar', async (t) => {
  const tarayici = browser(t);
  const kabuk = open(t, { preference: 'odak' });
  await kabuk.enter();
  assert.equal(tarayici.requests.length, 0, 'odak görünümü tarayıcıdan izin istemez');
  const press = async (target) => { key('Escape', target); await settle(); };
  await press(kabuk.host.querySelector('input'));
  assert.equal(kabuk.screen.focused, true, 'yazı alanında Esc görünümü kapatmaz');
  // Yandaki Bilgin gibi, görünümden sonra açılan ve olayı aynı yerde dinleyen bir yüzey de önce kapanır.
  const claim = (event) => event.preventDefault();
  window.addEventListener('keydown', claim);
  await press(kabuk.host.querySelector('h1'));
  assert.equal(kabuk.screen.focused, true, 'başka bir yüzeyin kullandığı Esc görünümü kapatmaz');
  window.removeEventListener('keydown', claim);
  kabuk.host.querySelector('h1').dispatchEvent(new window.KeyboardEvent('keydown', { bubbles: true, key: 'Escape', repeat: true }));
  await settle();
  assert.equal(kabuk.screen.focused, true, 'basılı tutulan Esc görünümü kapatmaz');
  await press(kabuk.host.querySelector('h1'));
  assert.equal(kabuk.screen.focused, false);
});

test('hesap menüsü tam ekranı açar ve açıkken çıkışı gösterir', () => {
  const calls = [];
  const signOutState = { canSignOut: false };
  const props = (active) => ({ theme: 'light', signOutState, screen: { active, enter: () => calls.push('aç'), exit: () => calls.push('çık') } });
  const view = mountDom(SidebarUserPanel, props(false));
  const choose = (label) => {
    click(view.host.querySelector('.user-chip'));
    click([...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent.trim() === label));
  };
  try {
    choose('Tam ekran');
    view.render(props(true));
    choose('Tam ekrandan çık');
    assert.deepEqual(calls, ['aç', 'çık']);
  } finally { view.unmount(); }
});

test('açık hesap menüsünde tam ekran etiketi değişirken aynı eylem odakta kalır', () => {
  const props = active => ({ theme: 'light', signOutState: {}, screen: { active } });
  const view = mountDom(SidebarUserPanel, props(false));
  try {
    click(view.host.querySelector('.user-chip'));
    const action = [...document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent.trim() === 'Tam ekran');
    action.focus();
    view.render(props(true));
    assert.equal(document.activeElement, action);
    assert.equal(action.textContent.trim(), 'Tam ekrandan çık');
  } finally { view.unmount(); }
});
