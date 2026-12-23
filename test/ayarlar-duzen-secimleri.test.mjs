import assert from 'node:assert/strict';
import test from 'node:test';
import { button, click, mountDom } from './helpers/clientDomHarness.mjs';

const { LayoutSettings } = await import('../src/features/settings/LayoutSettings.jsx');
const { TWEAK_DEFAULTS } = await import('../src/lib/tweaks-defaults.js');

const chosen = () => [...document.querySelectorAll('[role="group"]')].map((group) => (
  [...group.querySelectorAll('[aria-pressed="true"]')].map((node) => node.textContent.trim()).join(', ')
));

test('Düzen bölümü onaylanan varsayılanları seçili gösterir', () => {
  const view = mountDom(LayoutSettings, { t: TWEAK_DEFAULTS, setTweak() {} });
  assert.deepEqual(chosen(), ['Levha', 'Yan sayfa', 'Çizelge', 'Yük haritası', 'Gelen kutusu']);
  for (const group of document.querySelectorAll('[role="group"]')) {
    for (const attribute of ['aria-labelledby', 'aria-describedby']) {
      assert.ok(document.getElementById(group.getAttribute(attribute))?.textContent, attribute);
    }
  }
  view.unmount();
});

test('her seçim yalnızca kendi görünüm tercihini yazar', () => {
  const written = [];
  const view = mountDom(LayoutSettings, { t: TWEAK_DEFAULTS, setTweak: (...entry) => written.push(entry) });
  for (const label of ['Karo', 'Sayfa', 'Ortada pencere', 'Bölünmüş', 'Cetvel', 'Odak', 'Kişi masası', 'Zengin tablo', 'Karar tablosu']) click(button(label));
  assert.deepEqual(written, [
    ['widgetStyle', 'karo'], ['widgetStyle', 'sayfa'],
    ['taskWindow', 'orta'], ['taskWindow', 'bolunmus'],
    ['planView', 'cetvel'], ['planView', 'odak'],
    ['teamView', 'masa'], ['teamView', 'tablo'],
    ['requestsView', 'tablo'],
  ]);
  view.unmount();
});

test('tanınmayan saklı tercih varsayılan görünümle açılır', () => {
  const view = mountDom(LayoutSettings, {
    t: { ...TWEAK_DEFAULTS, widgetStyle: 'cam', taskWindow: null, planView: 'kapsamli', teamView: 3, requestsView: undefined }, setTweak() {},
  });
  assert.deepEqual(chosen(), ['Levha', 'Yan sayfa', 'Çizelge', 'Yük haritası', 'Gelen kutusu']);
  view.unmount();
});
