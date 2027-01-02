import assert from 'node:assert/strict';
import test from 'node:test';
import { act } from 'react';
import { button, click, enter, key, mountDom } from './helpers/clientDomHarness.mjs';

const { SettingsView } = await import('../src/features/settings/SettingsView.jsx');
const { TWEAK_DEFAULTS } = await import('../src/lib/tweaks-defaults.js');

const tabs = () => [...document.querySelectorAll('[role="tablist"][aria-label="Ayar bölümleri"] [role="tab"]')];
const selected = () => tabs().find((tab) => tab.getAttribute('aria-selected') === 'true');
const open = () => [...document.querySelectorAll('.settings-section')].filter((panel) => !panel.hidden);

function mount() {
  return mountDom(SettingsView, { t: TWEAK_DEFAULTS, setTweak() {} }, { actions: { flushPendingChanges() {} } });
}

test('her ayar bölümü kendi sekmesine bağlıdır ve yalnız seçili bölüm görünür', () => {
  const view = mount();
  assert.deepEqual(tabs().map((tab) => tab.textContent), ['Görünüm', 'Düzen', 'Başlangıç', 'Görev ve takvim', 'Yapay zekâ', 'Veri kaynağı']);
  for (const tab of tabs()) {
    click(tab);
    assert.equal(selected(), tab);
    assert.equal(open().length, 1);
    assert.equal(open()[0].id, tab.getAttribute('aria-controls'));
    assert.equal(open()[0].getAttribute('aria-labelledby'), tab.id);
  }
  view.unmount();
});

test('bölümler ok tuşlarıyla gezilir; tek sekme klavye sırasındadır', () => {
  const view = mount();
  assert.equal(key('ArrowRight', selected()).defaultPrevented, false);
  const visit = [['ArrowDown', 'Düzen'], ['End', 'Veri kaynağı'], ['ArrowDown', 'Görünüm'], ['ArrowUp', 'Veri kaynağı'], ['Home', 'Görünüm']];
  for (const [pressed, expected] of visit) {
    key(pressed, selected());
    assert.equal(selected().textContent, expected, pressed);
    assert.equal(document.activeElement, selected());
    assert.deepEqual(tabs().filter((tab) => tab.tabIndex === 0), [selected()]);
  }
  view.unmount();
});

test('yatay ayar şeridi yukarı ve aşağı tuşlarını kaydırmaya bırakır', (t) => {
  const style = document.createElement('style');
  style.textContent = '.settings-tabs { flex-direction: row }';
  document.head.append(style);
  t.after(() => style.remove());
  const view = mount();
  t.after(() => view.unmount());
  assert.equal(selected().parentElement.getAttribute('aria-orientation'), 'horizontal');
  for (const arrow of ['ArrowDown', 'ArrowUp']) assert.equal(key(arrow, selected()).defaultPrevented, false);
  assert.equal(selected().textContent, 'Görünüm');
  key('ArrowRight', selected());
  assert.equal(selected().textContent, 'Düzen');
});

test('kaydırılan bölümden çıkınca yeni bölüm başından açılır; seçili sekme dar şeritte görünür kılınır', () => {
  const view = mount();
  const body = open()[0].parentElement;
  const shown = [];
  for (const tab of tabs()) tab.scrollIntoView = () => shown.push(tab.textContent);
  body.scrollTop = 240;
  key('ArrowDown', selected());
  assert.equal(body.scrollTop, 0);
  assert.deepEqual(shown, ['Düzen']);
  view.unmount();
});

test('bölüm değiştirmek hiçbir bölümü sökmez; yarım kalan giriş korunur', () => {
  const view = mount();
  const panels = [...document.querySelectorAll('.settings-section')];
  click(button('Düzen'));
  click(button('Görünüm'));
  assert.deepEqual([...document.querySelectorAll('.settings-section')], panels);
  view.unmount();
});

test('yazı tipi ölçeği sürüklerken sayfayı değiştirmez, seçim bitince bir kez uygulanır', () => {
  const uygulanan = [];
  let t = TWEAK_DEFAULTS;
  const props = () => ({ t, setTweak: (name, value) => { uygulanan.push([name, value]); t = { ...t, [name]: value }; view.render(props()); } });
  const view = mountDom(SettingsView, props(), { actions: { flushPendingChanges() {} } });
  try {
    const slider = view.host.querySelector('[aria-label="Yazı tipi ölçeği"]');
    for (const [value, yuzde] of [['1.1', '%110'], ['1.25', '%125'], ['1.3', '%130']]) {
      enter(slider, value);
      assert.deepEqual([slider.value, slider.closest('label').textContent], [value, yuzde]);
    }
    assert.deepEqual(uygulanan, []);
    act(() => { slider.dispatchEvent(new window.Event('change', { bubbles: true })); });
    assert.deepEqual(uygulanan, [['fontScale', 1.3]]);
    assert.equal(slider.closest('label').textContent, '%130');
    // Sürükleyip başladığı yere dönünce `change` gelmeyebilir; kaydırıcı sonraki önayarı yine gösterir.
    for (const value of ['1.1', '1.3']) enter(slider, value);
    act(() => { props().setTweak('fontScale', 1); });
    assert.deepEqual([slider.value, slider.closest('label').textContent], ['1', '%100']);
  } finally { view.unmount(); }
});

test('varsayılanlara dönmek bütün tercihleri geri alır, öğrenme kaydına dokunmaz', (t) => {
  const written = [];
  const view = mountDom(SettingsView, { t: { ...TWEAK_DEFAULTS, theme: 'dark', guideLayout: 'yanda', tourProgress: '7~liste.1.t' }, setTweak: (...entry) => written.push(entry) }, { actions: { flushPendingChanges() {} } });
  t.after(() => view.unmount());
  const ask = globalThis.confirm;
  t.after(() => { globalThis.confirm = ask; });
  globalThis.confirm = () => false;
  click(button('Varsayılanlara dön'));
  assert.deepEqual(written, [], 'Vazgeçen kişinin hiçbir tercihi değişmez.');
  globalThis.confirm = () => true;
  click(button('Varsayılanlara dön'));
  assert.deepEqual(written, [[{ ...TWEAK_DEFAULTS, tourProgress: '7~liste.1.t' }]]);
});
