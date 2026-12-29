/** Konuşmanın içinde gezinme: üç görünüm aynı listeyi ve klavyeyi kullanır; istek atmaz, süren yanıt okuru geri çekmez. */
import assert from 'node:assert/strict';
import test from 'node:test';
import React, { act } from 'react';
import { button, click, enter, key, mountDom } from './helpers/clientDomHarness.mjs';

const { AssistantThread } = await import('../src/features/ai/assistant/AssistantThread.jsx');
const { readingIndex } = await import('../src/features/ai/assistant/ConversationGuide.jsx');

const TUR_BOYU = 500;
const SORU_BOYU = 60;
const GORUNEN = 600;
const tur = (i, status = 'complete', ek = {}) => ({ key: `t${i}`, user: { content: `Soru ${i}` }, answer: { status, content: status === 'waiting' ? '' : `Yanıt ${i}`, rotaData: true, evidence: [], ...ek } });
const turlar = (n, sonDurum = 'complete') => Array.from({ length: n }, (_, i) => tur(i + 1, i === n - 1 ? sonDurum : 'complete'));

/** Her tur 500, her soru 60 piksel sayılır; konum elle yürütülür. */
function kur(t, turns, gorunum = {}, props = {}) {
  let boyut = () => {};
  globalThis.ResizeObserver = class { constructor(geri) { this.geri = geri; } observe(node) { if (node.className === 'rota-assistant-thread') boyut = () => act(() => this.geri([])); } disconnect() {} };
  const ortak = { conversationKey: 'k', onRetry() {}, onAction() {}, reducedMotion: true, appearance: { messages: 'zemin', navigation: 'serit', waiting: 'iz', ...gorunum }, ...props };
  const Panel = (p) => React.createElement('div', { className: 'rota-assistant' }, React.createElement('input', { 'aria-label': 'Yazma alanı' }), React.createElement(AssistantThread, p));
  const view = mountDom(Panel, { ...ortak, turns });
  const alan = view.host.querySelector('.rota-assistant-thread');
  const olcu = { ust: 0, ek: 0 };
  const sira = (node) => [...alan.getElementsByClassName('rota-assistant-turn')].indexOf(node.closest('.rota-assistant-turn'));
  const boy = () => alan.getElementsByClassName('rota-assistant-turn').length * TUR_BOYU + olcu.ek;
  const proto = window.HTMLElement.prototype;
  const eski = ['offsetTop', 'offsetHeight'].map((ad) => [ad, Object.getOwnPropertyDescriptor(proto, ad)]);
  Object.defineProperty(proto, 'offsetTop', { configurable: true, get() { return Math.max(0, sira(this)) * TUR_BOYU; } });
  Object.defineProperty(proto, 'offsetHeight', { configurable: true, get() { return this.dataset.turn ? TUR_BOYU : SORU_BOYU; } });
  Object.defineProperties(alan, {
    scrollHeight: { configurable: true, get: boy }, clientHeight: { configurable: true, get: () => GORUNEN },
    scrollTop: { configurable: true, get: () => olcu.ust, set: (deger) => { olcu.ust = Math.max(0, Math.min(deger, boy() - GORUNEN)); } }
  });
  const olay = async () => {
    act(() => alan.dispatchEvent(new window.Event('scroll')));
    await act(() => new Promise((bitti) => requestAnimationFrame(bitti)));
  };
  alan.scrollTo = ({ top }) => { alan.scrollTop = top; };
  t.after(() => {
    view.unmount();
    delete globalThis.ResizeObserver;
    for (const [ad, tanim] of eski) Object.defineProperty(proto, ad, tanim);
  });
  return {
    view, alan, olcu, olay,
    ciz: (yeni) => view.render({ ...ortak, turns: yeni }),
    kaydir: async (ust) => { act(() => alan.dispatchEvent(new window.WheelEvent('wheel', { bubbles: true, deltaY: ust > alan.scrollTop ? 80 : -80 }))); alan.scrollTop = ust; await olay(); },
    buyu: (ek) => { olcu.ek = ek; boyut(); },
    bul: (secici) => view.host.querySelector(secici),
    hepsi: (secici) => [...view.host.querySelectorAll(secici)]
  };
}
const satirlar = (k) => k.hepsi('.rota-guide-list li > button').map((node) => node.textContent);

test('okunan soru konumdan bulunur; alt kenarda her zaman son sorudur', () => {
  const bolumler = [0, 500, 1000].map((offsetTop) => ({ offsetTop }));
  const olcu = (scrollTop) => ({ scrollTop, clientHeight: 300, scrollHeight: 1500 });
  assert.deepEqual([0, 400, 428, 900, 1199, 1200].map((ust) => readingIndex(bolumler, olcu(ust))), [0, 0, 1, 1, 2, 2]);
  assert.equal(readingIndex(bolumler, { scrollTop: 0, clientHeight: 1500, scrollHeight: 1500 }), 2, 'bütünü görünen konuşmada son soru');
});

test('kısa konuşmada gezinme denetimi yer kaplamaz; üçüncü soruyla belirir', async (t) => {
  const k = kur(t, turlar(2));
  assert.equal(k.bul('.rota-guide-rail'), null);
  k.ciz(turlar(3));
  assert.equal(k.hepsi('.rota-guide-rail > span').length, 3);
  assert.match(k.bul('.rota-guide-rail').getAttribute('aria-label'), /^Soru \d \/ 3\. Konuşmadaki soruları listele$/);
});

test('şerit okunan soruyu izler; çizgisine basılan soruya gidilir ve odak o soruya geçer', async (t) => {
  const k = kur(t, turlar(6));
  await k.kaydir(1010);
  const okunan = () => k.hepsi('.rota-guide-rail > span').findIndex((node) => node.hasAttribute('data-current')) + 1;
  assert.equal(okunan(), 3);
  click(k.hepsi('[data-tick]')[4]);
  assert.deepEqual([okunan(), k.olcu.ust], [5, 4 * TUR_BOYU - 14]);
  assert.equal(document.activeElement.closest('[data-turn]').dataset.turn, 't5');
});

test('liste okunan soruyu işaretler, Türkçe büyük küçük harf ayırmadan arar ve seçilen soruya gider', async (t) => {
  const turns = turlar(4);
  turns[1] = { ...turns[1], user: { content: 'İŞ YÜKÜ nasıl dağılıyor?' } };
  const k = kur(t, turns, { navigation: 'dizin' }, { headSlot: document.body.appendChild(document.createElement('span')) });
  await k.kaydir(1010);
  const ac = button('Soru 3 / 4. Konuşmadaki soruları listele');
  t.after(() => ac.parentElement?.remove());
  click(ac);
  assert.equal(ac.getAttribute('aria-expanded'), 'true');
  assert.equal(k.bul('.rota-guide-list [aria-current]').textContent, '3Soru 3');
  assert.equal(document.activeElement.getAttribute('aria-label'), 'Sorularda ara');
  enter(document.activeElement, 'iş yükü');
  assert.deepEqual(satirlar(k), ['2İŞ YÜKÜ nasıl dağılıyor?']);
  key('Enter');
  assert.equal(k.bul('.rota-guide-list'), null);
  assert.deepEqual([k.olcu.ust, document.activeElement.closest('[data-turn]').dataset.turn], [TUR_BOYU - 14, 't2']);
  click(ac);
  enter(document.activeElement, 'yok böyle bir soru');
  assert.equal(k.bul('.rota-guide-list [role="status"]').textContent, 'Aramanızla eşleşen soru yok.');
});

test('Esc yalnızca listeyi kapatır ve odağı açan düğmeye döndürür; dışına basmak da kapatır', (t) => {
  const k = kur(t, turlar(4));
  let ustEsc = 0;
  const say = (olay) => { if (olay.key === 'Escape' && !olay.defaultPrevented) ustEsc += 1; };
  document.addEventListener('keydown', say);
  t.after(() => document.removeEventListener('keydown', say));
  const ac = k.bul('.rota-guide-rail');
  act(() => ac.focus());
  act(() => ac.click());
  assert.ok(k.bul('.rota-guide-list'));
  key('Escape');
  assert.deepEqual([k.bul('.rota-guide-list'), document.activeElement === ac, ustEsc], [null, true, 0]);
  act(() => ac.click());
  act(() => k.alan.dispatchEvent(new window.Event('pointerdown', { bubbles: true })));
  assert.equal(k.bul('.rota-guide-list'), null);
});

test('ok tuşları listede gezer; ilk satırdan yukarısı arama kutusudur', (t) => {
  const k = kur(t, turlar(3));
  act(() => k.bul('.rota-guide-rail').click());
  const arama = document.activeElement;
  key('ArrowDown');
  assert.match(document.activeElement.textContent, /^3/, 'okunan sorudan başlar');
  key('Home');
  assert.equal(document.activeElement.textContent, '1Soru 1');
  key('ArrowDown');
  assert.equal(document.activeElement.textContent, '2Soru 2');
  key('End');
  key('ArrowDown');
  assert.equal(document.activeElement.textContent, '3Soru 3');
  key('Home');
  key('ArrowUp');
  assert.equal(document.activeElement, arama);
});

test('Alt ile ok tuşları soru soru gezer: önce okunan sorunun başı, son sorudan sonra en yeni ileti', async (t) => {
  const k = kur(t, turlar(5));
  await k.kaydir(1200);
  act(() => k.alan.focus());
  key('ArrowUp', k.alan, { altKey: true });
  assert.equal(k.olcu.ust, 2 * TUR_BOYU - 14, 'okunan sorunun başı ekranda değilse önce ona gidilir');
  key('ArrowUp', document.activeElement, { altKey: true });
  assert.equal(k.olcu.ust, TUR_BOYU - 14);
  for (let i = 0; i < 3; i += 1) key('ArrowDown', document.activeElement, { altKey: true });
  assert.equal(document.activeElement.closest('[data-turn]').dataset.turn, 't5');
  key('ArrowDown', document.activeElement, { altKey: true });
  assert.equal(k.olcu.ust, 5 * TUR_BOYU - GORUNEN);
  assert.equal(document.activeElement, k.alan);
});

test('yazılmakta olan metinde Alt ile ok tuşları metnindir; boş alanda gezinir ve odağı almaz', async (t) => {
  const k = kur(t, turlar(5));
  await k.kaydir(1200);
  const yazma = k.bul('input[aria-label="Yazma alanı"]');
  enter(yazma, 'Taslak');
  assert.equal(key('ArrowUp', yazma, { altKey: true }).defaultPrevented, false);
  assert.equal(k.olcu.ust, 1200);
  enter(yazma, '');
  key('ArrowUp', yazma, { altKey: true });
  assert.deepEqual([k.olcu.ust, document.activeElement], [2 * TUR_BOYU - 14, yazma]);
  assert.match(k.view.host.textContent, /Soru 3 \/ 5: Soru 3/, 'gidilen soru duyurulur');
});

test('süren yanıt, önceki soruya giden okuru geri çekmez; en yeniye dönüş izlemeyi sürdürür', async (t) => {
  const k = kur(t, turlar(5, 'waiting'));
  k.alan.scrollTop = 1e6;
  await k.olay();
  click(k.hepsi('[data-tick]')[1]);
  await k.olay();
  const yer = k.olcu.ust;
  assert.equal(yer, TUR_BOYU - 14);
  k.buyu(400);
  k.ciz(turlar(5, 'streaming'));
  k.buyu(900);
  assert.equal(k.olcu.ust, yer);
  click(button('En yeni iletiye dön', k.view.host));
  assert.equal(k.olcu.ust, 5 * TUR_BOYU + 900 - GORUNEN);
  await k.olay();
  assert.match(k.bul('.rota-guide-rail').getAttribute('aria-label'), /5 \/ 5/);
  k.buyu(1300);
  assert.equal(k.olcu.ust, 5 * TUR_BOYU + 1300 - GORUNEN);
});

test('zaten yerinde olan soru seçilince de sonradan uzayan yanıt görünümü kaydırmaz', async (t) => {
  const k = kur(t, turlar(3, 'waiting'));
  k.olcu.ek = -900; // bütün konuşma ekrana sığar
  k.alan.scrollTop = 0;
  await k.olay();
  click(k.hepsi('[data-tick]')[0]);
  assert.ok(button('En yeni iletiye dön', k.view.host));
  k.buyu(600);
  k.ciz(turlar(3, 'streaming'));
  assert.equal(k.olcu.ust, 0);
});

test('sabit satır soru ekrandayken metni yinelemez, geçilince soruyu gösterir; başta görünmez', async (t) => {
  const k = kur(t, turlar(5), { navigation: 'sabit' });
  const satir = () => k.bul('.rota-guide-row');
  await k.kaydir(0);
  assert.deepEqual([satir().classList.contains('is-shown'), satir().hasAttribute('inert')], [false, true]);
  await k.kaydir(1005);
  assert.equal(satir().classList.contains('is-shown'), true);
  assert.equal(k.bul('.rota-guide-question').textContent, 'Soru 3 / 5');
  await k.kaydir(1100);
  assert.equal(k.bul('.rota-guide-question').textContent, 'Soru 33 / 5');
  click(button('Önceki soru', k.view.host));
  assert.equal(k.olcu.ust, 2 * TUR_BOYU - 14 - 46, 'soru sabit satırın altında durur');
});

test('elli soruluk konuşmada her soru listelenir ve kimliğiyle açılır', async (t) => {
  const k = kur(t, turlar(50));
  assert.equal(k.hepsi('.rota-guide-rail > span').length, 50);
  const son = k.alan.lastElementChild;
  const okuma = t.mock.method(son, 'hasAttribute');
  await k.kaydir(10 * TUR_BOYU);
  assert.equal(okuma.mock.calls.some(call => call.arguments[0] === 'data-turn'), false, 'kaydırmada turlar yeniden taranmaz');
  act(() => k.bul('.rota-guide-rail').click());
  assert.equal(satirlar(k).length, 50);
  enter(document.activeElement, 'Soru 37');
  key('Enter');
  assert.equal(k.olcu.ust, 36 * TUR_BOYU - 14);
  // Baştan tur düşse de gidilen soru sırasıyla değil anahtarıyla bilinir.
  k.ciz(turlar(50).slice(10));
  assert.equal(k.bul('.rota-guide-rail').getAttribute('aria-label'), 'Soru 27 / 40. Konuşmadaki soruları listele');
});

test('kaynak sütunu okunan yanıtın kaynaklarını gösterir; hazırlanan yanıtın kaynağı söylenmez', async (t) => {
  const yer = document.body.appendChild(document.createElement('aside'));
  t.after(() => yer.remove());
  const kanit = (label) => ({ evidence: [{ id: 'R1', kind: 'task-list', label, highlights: [] }] });
  const turns = [tur(1, 'complete', kanit('Geciken görevler')), tur(2, 'complete', kanit('Ekip yükü')), tur(3, 'waiting')];
  const k = kur(t, turns, {}, { sourceSlot: yer });
  await k.kaydir(0);
  assert.match(yer.textContent, /Geciken görevler/);
  click(k.hepsi('[data-tick]')[0]);
  act(() => k.bul('[data-turn="t2"] button').focus());
  assert.match(yer.textContent, /Ekip yükü/);
  await k.kaydir(510);
  assert.match(yer.textContent, /Ekip yükü/);
  k.alan.scrollTop = 1e6;
  await k.olay();
  assert.match(yer.textContent, /Yanıt tamamlanınca kaynakları burada görünür/);
});

test('reddedilen üçüncü soru şeridi kaldırınca odak konuşmaya geçer', t => {
  const k = kur(t, turlar(3, 'waiting'));
  act(() => k.bul('.rota-guide-rail').focus());
  k.ciz(turlar(2));
  assert.equal(document.activeElement, k.alan);
});

test('kaydırma çubuğuyla sona dönen okur yeni satırları izler', async t => {
  const k = kur(t, turlar(4, 'streaming'));
  click(k.hepsi('[data-tick]')[0]);
  await k.olay();
  act(() => k.alan.dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true, clientX: 480 })));
  k.alan.scrollTop = 1e6;
  await k.olay();
  assert.equal(k.bul('.rota-assistant-jump'), null);
});

test('bağlantıda tüketilmeyen sayfa tuşları okunan soruyu kaydırmaya bırakır', async t => {
  const k = kur(t, turlar(6));
  const bag = k.bul('[data-turn="t3"]').appendChild(document.createElement('a'));
  bag.href = '#ornek';
  const sira = () => k.hepsi('[data-tick]').findIndex(node => node.hasAttribute('data-current')) + 1;
  for (const [tus, konum, beklenen] of [['PageDown', 1500, 4], ['PageUp', 500, 2], ['Home', 0, 1], ['End', 2400, 6]]) {
    click(k.hepsi('[data-tick]')[2]);
    act(() => bag.focus());
    assert.equal(sira(), 3);
    key(tus, bag);
    k.alan.scrollTop = konum;
    await k.olay();
    assert.equal(sira(), beklenen, tus);
  }
  click(k.hepsi('[data-tick]')[2]);
  bag.addEventListener('keydown', olay => olay.preventDefault(), { once: true });
  key('PageDown', bag);
  k.alan.scrollTop = 1500;
  await k.olay();
  assert.equal(sira(), 3, 'Denetimin tükettiği tuş seçimi bırakmaz');
});
