import test from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, useState } from 'react';
import { button, click, key, mountDom } from './helpers/clientDomHarness.mjs';
import { GuidedTour, TourStage, bekle } from './helpers/rehberliTur.mjs';

const { findTour } = await import('../src/features/help/tour/tourCatalogue.js');
const { completeTour, tourState } = await import('../src/features/help/tour/tourProgress.js');
const { overlayViewport } = await import('../src/components/overlayMeasurement.js');

const DENEME = { id: 'deneme', title: 'Deneme turu', summary: 'Kısa özet.', version: 1, minutes: 1, views: ['sayfa', 'oteki'], chapters: ['Bir', 'İki'] };
const adim = (id, ek = {}) => ({ id, anchor: id, title: `${id} başlığı`, text: `${id} **anlatımı**.`, ...ek });
const ICERIK = {
  outcome: 'Öğrendiniz.',
  chapters: [
    { title: 'Bir', steps: [adim('ara', { marks: [{ at: 'ara', label: 'Süzer' }] }), adim('menu', { open: ['menu'], lit: ['menu', 'acilan'], invite: 'Menü düğmesine basın' })] },
    { title: 'İki', steps: [adim('liste'), adim('yonetici', { anchor: 'liste', for: ['lead'] })] }
  ]
};

/** Gerçek menü, kaydeden düğme ve yardım düğmesi olan küçük bir sayfa. */
function Sayfa({ eksik = [], olaylar }) {
  const [acik, setAcik] = useState(false);
  const var_ = (ad) => !eksik.includes(ad);
  const basildi = (ad) => () => olaylar.push(ad);
  return createElement('div', { className: 'app' }, createElement('main', { className: 'main' },
    createElement('button', { id: 'yardim', type: 'button' }, 'Yardım'),
    var_('ara') && createElement('input', { 'data-tour': 'ara', 'data-kutu': '300,80,200,30' }),
    var_('menu') && createElement('button', { type: 'button', 'data-tour': 'menu', 'aria-haspopup': 'menu', 'aria-expanded': acik, onClick: () => { olaylar.push(acik ? 'menü kapandı' : 'menü açıldı'); setAcik(!acik); } }, 'Menü'),
    acik && createElement('div', { 'data-tour': 'acilan' }, 'Seçenekler'),
    createElement('button', { type: 'button', 'data-tour': 'kaydet', onClick: basildi('kaydet') }, 'Kaydet'),
    var_('liste') && createElement('div', { 'data-tour': 'liste', 'data-kutu': '300,200,500,300' }, 'Liste')));
}

function sahne({ content = ICERIK, eksik, ...props } = {}) {
  const olaylar = [];
  const gunluk = { adimlar: [], bitti: 0, kapandi: 0, gidilen: [] };
  function Kabuk({ acik = true, ...ek }) {
    return createElement('div', null, createElement(Sayfa, { eksik, olaylar }), acik && createElement(TourStage, {
      tour: DENEME, content, audiences: ['member'], view: 'sayfa', navigate: (view) => gunluk.gidilen.push(view),
      onStep: (yer) => gunluk.adimlar.push(yer), onFinish: () => { gunluk.bitti += 1; }, onNext() {}, onRestart() {}, onAll() {},
      onClose: () => { gunluk.kapandi += 1; }, ...props, ...ek
    }));
  }
  const view = mountDom(Kabuk, {});
  const tur = () => document.querySelector('.tour');
  const baslik = () => document.querySelector('.tour-text h2')?.textContent;
  return {
    view, olaylar, gunluk, tur, baslik,
    hazir: () => bekle(() => document.querySelector('.tour-opening .btn.primary:not([aria-busy="true"])'), 'açılış'),
    adim: (ad) => bekle(() => baslik() === `${ad} başlığı`, `${ad} adımı`),
    sonraki: () => click(document.querySelector('.tour-band .btn.primary'))
  };
}

test('tur açılır, adım adım ilerler, geri döner ve kazanımıyla biter', async () => {
  const s = sahne();
  try {
    assert.equal(s.tur().getAttribute('role'), 'dialog');
    assert.equal(s.tur().getAttribute('aria-modal'), 'true');
    assert.equal(s.tur().getAttribute('aria-label'), 'Deneme turu');
    click(await s.hazir());
    await s.adim('ara');
    assert.equal(document.querySelector('.tour-text b').textContent, 'anlatımı', 'Vurgu işareti yazıya dönüşmez.');
    assert.equal(document.activeElement.textContent.trim(), 'Sonraki');
    await bekle(() => document.querySelector('.tour-callout span'), 'işaretin adı');
    assert.equal(document.querySelector('.tour-text li').textContent, 'Süzer', 'Ekran okuyucu işaretlerin adını yazıda bulur.');
    assert.equal(document.querySelector('.tour-callout').getAttribute('aria-hidden'), 'true');
    s.sonraki();
    assert.equal(s.baslik(), 'menu başlığı');
    assert.equal(document.querySelectorAll('.tour-callout, .tour-text li').length, 0, 'Önceki adımın işaretleri yeni anlatımın yanında kalmaz.');
    await s.adim('menu');
    s.sonraki(); await s.adim('liste');
    click(button('Geri', s.tur())); await s.adim('menu');
    s.sonraki(); await s.adim('liste');
    // Takım liderine yazılmış adım çalışana gösterilmez.
    assert.equal(document.querySelector('.tour-count').textContent, '3 / 3');
    s.sonraki();
    await bekle(() => document.querySelector('.tour-opening.is-done'), 'bitiş');
    assert.match(s.tur().textContent, /Tur tamamlandı.*Öğrendiniz\./);
    assert.equal(s.gunluk.bitti, 1);
    assert.deepEqual(s.gunluk.adimlar.map(({ step }) => step), [1, 2, 1, 2]);
    assert.deepEqual(s.olaylar.filter((ad) => ad === 'kaydet'), []);
  } finally { s.view.unmount(); }
});

test('tur gerçek menüyü açar, adımdan ayrılınca kapatır', async () => {
  const s = sahne();
  try {
    click(await s.hazir());
    s.sonraki(); await s.adim('menu');
    await bekle(() => document.querySelector('[data-tour="acilan"]'), 'açılan menü');
    s.sonraki(); await s.adim('liste');
    await bekle(() => !document.querySelector('[data-tour="acilan"]'), 'kapanan menü');
    assert.deepEqual(s.olaylar, ['menü açıldı', 'menü kapandı']);
  } finally { s.view.unmount(); }
});

test('menü açmayan düğmeye, yanlışlıkla işaretlense bile basılmaz', async () => {
  const s = sahne({ content: { outcome: '', chapters: [{ title: 'Bir', steps: [adim('kaydet', { open: ['kaydet'] })] }] } });
  try {
    click(await s.hazir());
    await s.adim('kaydet');
    await bekle(() => document.querySelector('.tour-frame'), 'aydınlık bölge');
    assert.deepEqual(s.olaylar, []);
  } finally { s.view.unmount(); }
});

test('sayfada olmayan denetimin adımı atlanır', async () => {
  const s = sahne({ eksik: ['menu'] });
  try {
    await s.hazir();
    assert.match(document.querySelector('.tour-count').textContent, /^2 adım/);
    click(button('Başla'));
    await s.adim('ara');
    s.sonraki(); await s.adim('liste');
  } finally { s.view.unmount(); }
});

test('anlatılacak hiçbir şey yoksa boş sahne yerine nedeni yazılır', async () => {
  const s = sahne({ content: { ...ICERIK, empty: 'Henüz kayıt yok.', chapters: [{ title: 'Bir', steps: [adim('yok')] }] } });
  try {
    const kapat = await bekle(() => [...document.querySelectorAll('.tour-opening .btn')].find((oge) => oge.textContent === 'Kapat'), 'boş tur');
    assert.match(s.tur().textContent, /Henüz kayıt yok\./);
    click(kapat);
    assert.equal(s.gunluk.kapandi, 1);
    assert.equal(s.gunluk.bitti, 0);
  } finally { s.view.unmount(); }
});

test('başka sayfadaki adım için sayfaya gidilir; işaret gelmezse anlatım sürer', async () => {
  const content = { outcome: '', chapters: [{ title: 'Bir', steps: [adim('ara')] }, { title: 'İki', steps: [adim('oteki', { view: 'oteki', anchor: 'gelmeyen' })] }] };
  const s = sahne({ content });
  try {
    click(await s.hazir());
    await s.adim('ara');
    s.sonraki(); await s.adim('oteki');
    assert.deepEqual(s.gunluk.gidilen, ['oteki']);
    await bekle(() => document.querySelector('.tour-missing'), 'eksik bölüm notu');
    assert.match(document.querySelector('.tour-missing').textContent, /şu an sayfanızda yok/);
    assert.ok(button('Bitir', s.tur()));
  } finally { s.view.unmount(); }
});

test('adımın gerektirdiği bölüm sayfada yoksa bu söylenir', async () => {
  const s = sahne({ content: { outcome: '', chapters: [{ title: 'Bir', steps: [adim('ara', { needs: 'cizim' })] }] } });
  try {
    click(await s.hazir());
    await bekle(() => document.querySelector('.tour-missing'), 'eksik bölüm notu');
  } finally { s.view.unmount(); }
});

test('küçülen tur sayfayı bırakır, menüsünü kapatır ve aynı adımdan sürer', async () => {
  const s = sahne();
  try {
    click(await s.hazir());
    s.sonraki(); await s.adim('menu');
    await bekle(() => document.querySelector('[data-tour="acilan"]'), 'açılan menü');
    click(button('Küçült ve dene', s.tur()));
    assert.equal(document.querySelectorAll('[data-tour="acilan"]').length, 0);
    assert.equal(s.tur().getAttribute('role'), 'region');
    assert.equal(s.tur().hasAttribute('aria-modal'), false);
    assert.equal(document.querySelectorAll('.tour-lock').length, 0);
    assert.match(s.tur().textContent, /Menü düğmesine basın/);
    assert.equal(document.activeElement.dataset.tour, 'menu', 'Odak denenecek denetime geçer.');
    // Kişi denetimi kendisi kullanır; Esc turu kapatmaz.
    click(document.querySelector('[data-tour="menu"]'));
    key('Escape', document.activeElement);
    assert.equal(s.gunluk.kapandi, 0);
    click(button('Sürdür', s.tur()));
    await s.adim('menu');
    assert.equal(s.tur().getAttribute('role'), 'dialog');
    assert.equal(document.querySelector('.tour-count').textContent, '2 / 3');
    assert.equal(s.olaylar.filter((ad) => ad === 'menü açıldı').length, 2, 'Kişinin açtığı menüye yeniden basılmaz.');
  } finally { s.view.unmount(); }
});

test('Esc turu kapatır; odak turu başlatan düğmeye döner', async () => {
  const dugme = document.body.appendChild(Object.assign(document.createElement('button'), { textContent: 'Aç' }));
  const s = sahne({ returnFocusRef: { current: dugme } });
  try {
    click(await s.hazir());
    await s.adim('ara');
    key('Escape', document.activeElement);
    assert.equal(s.gunluk.kapandi, 1);
    s.view.render({ acik: false });
    await bekle(() => document.activeElement === dugme, 'odağın dönüşü');
  } finally { s.view.unmount(); dugme.remove(); }
});

test('tur sürerken sahnedeki basışlar sayfaya ulaşmaz ve odak anlatımda kalır', async () => {
  const s = sahne();
  const duyulan = [];
  const dinle = (olay) => duyulan.push(olay.type);
  document.addEventListener('mousedown', dinle);
  document.addEventListener('focusin', dinle);
  try {
    click(await s.hazir());
    await s.adim('ara');
    act(() => document.querySelector('[data-tour="ara"]').focus());
    assert.equal(s.tur().contains(document.activeElement), true);
    duyulan.length = 0;
    s.sonraki(); await s.adim('menu');
    assert.deepEqual(duyulan, [], 'Açık menü, tura basılınca dışına basılmış sanmaz.');
  } finally {
    document.removeEventListener('mousedown', dinle);
    document.removeEventListener('focusin', dinle);
    s.view.unmount();
  }
});

test('sonraki bölümden başlayan tur açılışı atlar ve tamamlanmış sayılmaz', async () => {
  const s = sahne({ from: { chapter: 1 } });
  try {
    await s.adim('liste');
    assert.equal(document.querySelectorAll('.tour-opening').length, 0);
    s.sonraki();
    await bekle(() => document.querySelector('.tour-opening.is-done'), 'bitiş');
    assert.match(s.tur().textContent, /Turun sonuna geldiniz/);
    assert.ok(button('Baştan izle', s.tur()));
    assert.equal(s.gunluk.bitti, 0);
  } finally { s.view.unmount(); }
});

test('yarım kalan tur kaydedilen adımdan sürer; o adım artık yoksa sonrakine geçer', async () => {
  const s = sahne({ from: { step: 1 } });
  try { await s.adim('menu'); } finally { s.view.unmount(); }
  const eksik = sahne({ from: { step: 1 }, eksik: ['menu'] });
  try { await eksik.adim('liste'); } finally { eksik.view.unmount(); }
});

test('bölüm adına basınca o bölüme geçilir', async () => {
  const s = sahne();
  try {
    click(await s.hazir());
    await s.adim('ara');
    const bolumler = document.querySelector('.tour-chapters');
    assert.equal(bolumler.querySelector('[aria-current="step"] > span').textContent, 'Bir');
    click([...bolumler.querySelectorAll('button')][1]);
    await s.adim('liste');
    assert.equal(bolumler.querySelector('[aria-current="step"] > span').textContent, 'İki');
  } finally { s.view.unmount(); }
});

test('yinelenen açma ve kapama sayfada iz ve dinleyici bırakmaz', async () => {
  const sayac = new Map();
  const [ekle, kaldir] = [window.addEventListener, window.removeEventListener];
  const say = (tur, fark) => sayac.set(tur, (sayac.get(tur) ?? 0) + fark);
  window.addEventListener = function add(tur, ...args) { say(tur, 1); return ekle.call(this, tur, ...args); };
  window.removeEventListener = function remove(tur, ...args) { say(tur, -1); return kaldir.call(this, tur, ...args); };
  try {
    for (let kez = 0; kez < 3; kez += 1) {
      const s = sahne();
      click(await s.hazir());
      await s.adim('ara');
      assert.equal(document.body.hasAttribute('data-touring'), true);
      assert.ok(overlayViewport(1).height < window.innerHeight, 'Açılan menü bandın arkasına taşmaz.');
      s.view.unmount();
      assert.equal(document.querySelectorAll('.tour').length, 0);
      assert.equal(document.body.hasAttribute('data-touring'), false);
      assert.equal(document.body.style.getPropertyValue('--tour-band'), '');
      assert.equal(overlayViewport(1).height, window.innerHeight);
    }
    for (const tur of ['pointerdown', 'mousedown', 'focusin', 'resize', 'keydown']) assert.equal(sayac.get(tur) ?? 0, 0, tur);
  } finally { window.addEventListener = ekle; window.removeEventListener = kaldir; }
});

test('hareketi kapatan kişide taş yürütülmez', async () => {
  const yuruyen = [];
  window.Element.prototype.animate = function animate() { yuruyen.push(this); return { cancel() {} }; };
  document.body.classList.add('reduce-motion');
  const s = sahne();
  try {
    click(await s.hazir());
    await s.adim('ara');
    assert.equal(yuruyen.length, 0);
  } finally {
    s.view.unmount();
    document.body.classList.remove('reduce-motion');
    delete window.Element.prototype.animate;
  }
});

/** Gerçek içerikle açılan tur; kayıt kabuğun yaptığı gibi tutulur. */
function gercek({ lesson, progress = '' }) {
  const yazilan = [];
  const olaylar = [];
  function Kabuk() {
    const [kayit, setKayit] = useState(progress);
    return createElement('div', null,
      createElement('div', { 'data-tour': 'liste.satir' }, 'Satır'),
      createElement(GuidedTour, {
        lesson, learner: { currentUser: { id: '42' }, managementLevels: [], projects: [] }, progress: kayit, canOpen: () => true, view: 'veri', assistantOpen: false,
        navigate() {}, returnFocusRef: { current: null }, onProgress: (deger) => { yazilan.push(deger); setKayit(deger); },
        onLesson: (sonraki) => olaylar.push(sonraki), onAll() {}, onClose() {}
      }));
  }
  return { view: mountDom(Kabuk, {}), yazilan, olaylar };
}

async function bitir() {
  click(await bekle(() => document.querySelector('.tour-opening .btn.primary:not([aria-busy="true"])'), 'açılış'));
  for (let kez = 0; kez < 30 && !document.querySelector('.tour-opening.is-done'); kez += 1) {
    click(await bekle(() => document.querySelector('.tour-band .btn.primary'), 'anlatım'));
  }
  return bekle(() => document.querySelector('.tour-opening.is-done'), 'bitiş');
}

test('biten tur kişinin kaydına işlenir ve sıradaki turu önerir', async () => {
  const s = gercek({ lesson: { id: 'liste' } });
  try {
    const son = await bitir();
    assert.equal(tourState(s.yazilan.at(-1), '42', findTour('liste')).status, 'done');
    click([...son.querySelectorAll('button')].find((oge) => oge.textContent.startsWith('Sıradaki: ')));
    assert.equal(s.olaylar.length, 1);
    assert.notEqual(s.olaylar[0].id, 'liste');
  } finally { s.view.unmount(); }
});

test('yönetici önizlemesinde oynatılan tur ilerlemeyi yazmaz', async () => {
  const s = gercek({ lesson: { id: 'liste', audience: 'lead' }, progress: completeTour('', '42', findTour('tanisma')) });
  try {
    await bitir();
    assert.deepEqual(s.yazilan, []);
  } finally { s.view.unmount(); }
});
