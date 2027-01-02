import assert from 'node:assert/strict';
import test from 'node:test';
import { button, click, mountDom } from './helpers/clientDomHarness.mjs';

const { LayoutSettings } = await import('../src/features/settings/LayoutSettings.jsx');
const { TWEAK_DEFAULTS } = await import('../src/lib/tweaks-defaults.js');

const { navigationAccess } = await import('../src/components/shell/navigation.js');

const EXECUTIVE = { 'yonetici-raporu': true };
const chosen = () => [...document.querySelectorAll('[role="group"]')].map((group) => (
  [...group.querySelectorAll('[aria-pressed="true"]')].map((node) => node.textContent.trim()).join(', ')
));

test('Düzen bölümü onaylanan varsayılanları seçili gösterir', () => {
  const view = mountDom(LayoutSettings, { t: TWEAK_DEFAULTS, setTweak() {}, access: EXECUTIVE });
  assert.deepEqual(chosen(), ['Tarayıcı tam ekranı', 'Levha', 'Ufuk', 'Kendi sayfasında', 'Yan sayfa', 'Başlık satırında', 'Başlık ve menü', 'Çizelge', 'Pano', 'Termin', 'Çizelge', 'Yük haritası', 'Gelen kutusu', 'Akış', 'Belge', 'Yanda zaman çizgisi', 'Metin ve kanıt yan yana']);
  for (const group of document.querySelectorAll('[role="group"]')) {
    for (const attribute of ['aria-labelledby', 'aria-describedby']) {
      assert.ok(document.getElementById(group.getAttribute(attribute))?.textContent, attribute);
    }
  }
  view.unmount();
});

test('her seçim yalnızca kendi görünüm tercihini yazar', () => {
  const written = [];
  const view = mountDom(LayoutSettings, { t: TWEAK_DEFAULTS, setTweak: (...entry) => written.push(entry), access: EXECUTIVE });
  for (const label of ['Odak görünümü', 'İkisi birlikte', 'Karo', 'Sayfa', 'Soru defteri', 'Pano', 'Sayfanın yanında', 'Ortada pencere', 'Bölünmüş', 'Süzgeç satırında', 'Altta', 'Yalnız başlık', 'Yalnız menü', 'Cetvel', 'Odak', 'Kişi masası', 'Zengin tablo', 'Karar tablosu', 'Defter', 'Atölye', 'Üstte ince şerit', 'Sade kapak', 'Belge üzerinde', 'Tek bölüm']) click(button(label));
  assert.deepEqual(written, [
    ['fullscreenView', 'odak'], ['fullscreenView', 'ikisi'],
    ['widgetStyle', 'karo'], ['widgetStyle', 'sayfa'],
    ['decisionView', 'defter'], ['decisionView', 'pano'],
    ['guideLayout', 'yanda'],
    ['taskWindow', 'orta'], ['taskWindow', 'bolunmus'],
    ['bulkActions', 'suzgec'], ['bulkActions', 'alt'],
    ['columnOrdering', 'baslik'], ['columnOrdering', 'menu'],
    ['planView', 'cetvel'], ['planView', 'odak'],
    ['teamView', 'masa'], ['teamView', 'tablo'],
    ['requestsView', 'tablo'],
    ['activityView', 'defter'],
    ['studioView', 'atolye'],
    ['studioProgress', 'ustte'], ['studioProgress', 'kapak'],
    ['studioReview', 'belge'], ['studioReview', 'kart'],
  ]);
  written.length = 0;
  for (const label of ['Cetvel', 'Odak']) click([...document.querySelectorAll('[role="group"] button')].filter((node) => node.textContent.trim() === label)[1]);
  assert.deepEqual(written, [['projectView', 'cetvel'], ['projectView', 'odak']], 'proje listesinin düzeni Plan düzeninden ayrıdır');
  view.unmount();
});

test('tanınmayan saklı tercih varsayılan görünümle açılır', () => {
  const view = mountDom(LayoutSettings, {
    t: { ...TWEAK_DEFAULTS, fullscreenView: 'kiosk', widgetStyle: 'cam', guideLayout: 'kitap', taskWindow: null, bulkActions: 'ust', columnOrdering: true, planView: 'kapsamli', kanbanView: 'eski', calendarView: 'ay', projectView: 'temel', teamView: 3, requestsView: undefined, activityView: 'liste', decisionView: 'harita', studioView: 'rehber', studioProgress: 'halka', studioReview: false }, setTweak() {}, access: EXECUTIVE,
  });
  assert.deepEqual(chosen(), ['Tarayıcı tam ekranı', 'Levha', 'Ufuk', 'Kendi sayfasında', 'Yan sayfa', 'Başlık satırında', 'Başlık ve menü', 'Çizelge', 'Pano', 'Termin', 'Çizelge', 'Yük haritası', 'Gelen kutusu', 'Akış', 'Belge', 'Yanda zaman çizgisi', 'Metin ve kanıt yan yana']);
  view.unmount();
  // Kaldırılan soru listesini seçmiş kişide de varsayılan görünür.
  const eski = mountDom(LayoutSettings, { t: { ...TWEAK_DEFAULTS, guideLayout: 'sorular' }, setTweak() {}, access: EXECUTIVE });
  assert.ok(chosen().includes('Kendi sayfasında'));
  eski.unmount();
});

test('açamadığı sayfanın düzeni kullanıcıya sorulmaz', () => {
  const view = mountDom(LayoutSettings, { t: TWEAK_DEFAULTS, setTweak() {}, access: navigationAccess({ isExecutive: false, isSystemAdmin: false }) });
  assert.equal(chosen().includes('Belge'), false);
  assert.equal(chosen().length, 14);
  view.unmount();
});
