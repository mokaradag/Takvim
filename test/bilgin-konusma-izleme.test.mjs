/** Yanıt hazırlanırken konuşma en altı izler; okurun kendi hareketi izlemeyi durdurur. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { act, createElement } from 'react';
import { createPortal } from 'react-dom';
import { button, click, mountDom } from './helpers/clientDomHarness.mjs';

const { AssistantThread } = await import('../src/features/ai/assistant/AssistantThread.jsx');

const tur = (key, status, content = '') => ({ key, user: { content: 'Soru' }, answer: { status, content, rotaData: true, evidence: [] } });

/** Yerleşim hesaplanmayan ortamda konuşmanın boyu ve konumu elle verilir. */
function kur(t, ilk = [tur('a', 'waiting')], props = {}) {
  let boyut = () => {};
  globalThis.ResizeObserver = class { constructor(geri) { boyut = () => act(() => geri([])); } observe() {} disconnect() {} };
  const ortak = { conversationKey: 'k', onRetry() {}, onAction() {}, ...props };
  const view = mountDom(AssistantThread, { ...ortak, turns: ilk });
  t.after(() => { view.unmount(); delete globalThis.ResizeObserver; });
  const alan = view.host.querySelector('.rota-assistant-thread');
  const olcu = { boy: 400, gorunen: 400, ust: 0 };
  const gidisler = [];
  const sinir = () => Math.max(0, olcu.boy - olcu.gorunen);
  Object.defineProperties(alan, {
    scrollHeight: { get: () => olcu.boy, configurable: true },
    clientHeight: { get: () => olcu.gorunen, configurable: true },
    scrollTop: { get: () => olcu.ust, set: (deger) => { olcu.ust = Math.min(deger, sinir()); }, configurable: true }
  });
  alan.scrollTo = ({ behavior, top }) => { gidisler.push(behavior); if (behavior !== 'smooth') olcu.ust = Math.max(0, Math.min(top, sinir())); };
  const olay = () => act(() => alan.dispatchEvent(new window.Event('scroll')));
  return {
    view, alan, olcu, gidisler, olay,
    ciz: (turns, ek = {}) => view.render({ ...ortak, ...ek, turns }),
    kaydir: (fark) => { olcu.ust = Math.max(0, Math.min(olcu.ust + fark, sinir())); olay(); },
    buyu: (boy) => { olcu.boy = boy; boyut(); },
    uzaklik: () => sinir() - olcu.ust,
    dugme: () => view.host.querySelector('.rota-assistant-jump')
  };
}

test('alt kenarda End tuşu kaydırma olayı olmadan izlemeyi yeniden başlatır', (t) => {
  const k = kur(t, [tur('a', 'streaming', 'Bir')]);
  k.olcu.boy = 800;
  k.kaydir(400);
  assert.equal(k.uzaklik(), 0);
  act(() => k.alan.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true })));
  act(() => k.alan.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'End', bubbles: true })));
  k.buyu(900);
  assert.equal(k.uzaklik(), 0);
});

test('kanıt katmanındaki ve iç kaydırma alanındaki hareket konuşmanın izleme kararını değiştirmez', (t) => {
  const kart = document.body.appendChild(document.createElement('aside'));
  t.after(() => kart.remove());
  const k = kur(t, [tur('a', 'streaming', 'Bir **iki**')], {
    reducedMotion: true, children: createPortal(createElement('div', null, 'Kanıt'), kart)
  });
  k.buyu(900);
  const cevir = (hedef, deltaY) => act(() => hedef.dispatchEvent(new window.WheelEvent('wheel', { deltaY, bubbles: true })));
  cevir(k.alan, -120);
  assert.ok(k.dugme());
  for (const hareket of [{ shiftKey: true, deltaY: 150 }, { deltaX: 150, deltaY: 2 }]) {
    act(() => k.alan.dispatchEvent(new window.WheelEvent('wheel', { ...hareket, bubbles: true })));
    assert.ok(k.dugme(), 'yatay kaydırma izlemeyi başlatmaz');
  }
  const dokun = (type, ...touches) => act(() => k.alan.dispatchEvent(new window.TouchEvent(type, { touches, bubbles: true })));
  const nokta = (clientX, clientY, identifier = 1) => ({ clientX, clientY, identifier });
  dokun('touchstart', nokta(0, 80));
  dokun('touchmove', nokta(70, 72));
  assert.ok(k.dugme(), 'Yatay dokunma izlemeyi açmaz.');
  dokun('touchstart', nokta(70, 72), nokta(20, 30, 2));
  dokun('touchmove', nokta(20, 27, 2));
  assert.ok(k.dugme(), 'Parmak değişmesi dikey hareket değildir.');
  cevir(kart.firstChild, 120);
  assert.ok(k.dugme(), 'portal olayı konuşmaya ait değildir');
  const ic = k.alan.querySelector('strong');
  Object.defineProperties(ic, { scrollHeight: { value: 400 }, clientHeight: { value: 200 } });
  cevir(ic, 120);
  assert.ok(k.dugme(), 'iç alan üst kenardan aşağı kayabilir');
  k.buyu(980);
  assert.equal(k.olcu.ust, 500);
  k.kaydir(80);
  cevir(k.alan, -120);
  ic.scrollTop = 200;
  ic.style.overflowY = 'hidden';
  ic.scrollTop = 0;
  cevir(ic, 120);
  assert.equal(k.dugme(), null, 'Kırpılmış metin kaydırma sahibi değildir.');
  cevir(k.alan, -120);
  ic.style.overflowY = 'auto';
  ic.scrollTop = 200;
  cevir(ic, 120);
  assert.equal(k.dugme(), null, 'iç alanın altında konuşma yeniden izlenir');
});

test('akan metin satır satır, tek parça gelen yanıt kayarak izlenir', (t) => {
  const k = kur(t);
  k.gidisler.length = 0;
  k.olcu.boy = 430;
  k.ciz([tur('a', 'streaming', 'Bir')]);
  assert.deepEqual([k.gidisler.at(-1), k.uzaklik()], ['auto', 0]);
  k.olcu.boy = 1600;
  k.ciz([tur('a', 'complete', 'Bir iki üç')]);
  assert.equal(k.gidisler.at(-1), 'smooth');
  k.kaydir(500);
  k.buyu(1640);
  assert.equal(k.gidisler.filter((hareket) => hareket === 'smooth').length, 1);
  assert.equal(k.gidisler.at(-1), 'smooth', 'kayma sürerken büyüyen yanıt kaymayı kesmez');
  k.kaydir(2000);
  assert.deepEqual([k.uzaklik(), k.dugme()], [0, null]);
});

test('hareketi azaltma tercihinde yanıt kaymadan en alta gelir', (t) => {
  const k = kur(t, [tur('a', 'waiting')], { reducedMotion: true });
  k.olcu.boy = 1600;
  k.ciz([tur('a', 'complete', 'Bir')], { reducedMotion: true });
  assert.deepEqual([k.gidisler.includes('smooth'), k.uzaklik()], [false, 0]);
});

test('metin değişmeden büyüyen bölüm ve daralan alan da izlenir', (t) => {
  const k = kur(t, [tur('a', 'complete', 'Bir')]);
  k.buyu(480);
  assert.equal(k.uzaklik(), 0);
  k.olcu.gorunen = 300;
  k.buyu(480);
  assert.equal(k.uzaklik(), 0, 'yazma alanı büyüyünce son satır görünür kalır');
});

test('yukarı çıkan okur yerinde kalır; aşağı inip son satırlara varınca akış sürse de izleme döner', (t) => {
  const k = kur(t, [tur('a', 'streaming', 'Bir')]);
  k.olcu.boy = 1000;
  k.ciz([tur('a', 'streaming', 'Bir iki')]);
  k.olcu.ust = 600;
  k.olay();
  k.kaydir(-200);
  assert.ok(k.dugme());
  k.buyu(1100);
  assert.equal(k.olcu.ust, 400);
  k.kaydir(200);
  assert.ok(k.dugme(), 'son satırlara daha yol var');
  k.kaydir(70);
  assert.equal(k.dugme(), null);
  k.buyu(1130);
  assert.equal(k.uzaklik(), 0);
});

test('okurun kullandığı denetim yanıtı büyütünce görünüm altından kaymaz; yeni soru izlemeyi geri getirir', (t) => {
  const metin = '| Grup | Açık görev |\n| --- | --- |\n| A | 5 |\n| B | 3 |\n\n_Kaynak:_ 【R1】';
  const yanit = tur('a', 'complete', metin);
  yanit.answer.evidence = [{ id: 'R1', kind: 'task-list', label: 'Görevler', generatedAt: '2026-12-26T08:00:00.000Z', highlights: [] }];
  const k = kur(t, [yanit]);
  act(() => button('Tablo', k.view.host).dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true })));
  click(button('Tablo', k.view.host));
  k.buyu(900);
  assert.equal(k.olcu.ust, 0);
  assert.ok(k.dugme(), 'aşağıda kalan bölüme dönüş yolu görünür');
  k.ciz([yanit, tur('b', 'waiting')]);
  assert.deepEqual([k.uzaklik(), k.dugme()], [0, null]);
});

test('yeniden denenen soru görünümü en alta alır', (t) => {
  const k = kur(t, [tur('a', 'streaming', 'Yarım')]);
  k.buyu(1200);
  k.olcu.ust = 800;
  k.olay();
  k.kaydir(-300);
  k.ciz([tur('a', 'failed', 'Yarım')]);
  assert.equal(k.olcu.ust, 500);
  k.ciz([tur('a', 'waiting')]);
  assert.deepEqual([k.uzaklik(), k.dugme()], [0, null]);
});

test('okur yukarı yönelince süren kayma hareketini yutmaz: tekerlek, dokunma ve klavye izlemeyi hemen durdurur', (t) => {
  const yonel = {
    tekerlek: (alan) => alan.dispatchEvent(new window.WheelEvent('wheel', { deltaY: -120, bubbles: true })),
    klavye: (alan) => alan.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'PageUp', bubbles: true })),
    dokunma: (alan) => [200, 120, 150].forEach((clientY, sira) => alan.dispatchEvent(Object.assign(
      new window.Event(sira ? 'touchmove' : 'touchstart', { bubbles: true }), { touches: [{ clientY }] }
    )))
  };
  for (const [ad, yap] of Object.entries(yonel)) {
    const k = kur(t, [tur('a', 'streaming', 'Bir')]);
    k.olcu.boy = 1600;
    k.ciz([tur('a', 'streaming', 'Bir iki')]);
    k.kaydir(300);
    assert.deepEqual([k.gidisler.at(-1), k.dugme()], ['smooth', null], ad);
    k.gidisler.length = 0;
    k.alan.scrollTo = ({ top }) => { k.olcu.ust = top; };
    act(() => { yap(k.alan); });
    assert.ok(k.dugme(), ad);
    k.buyu(1700);
    k.ciz([tur('a', 'streaming', 'Bir iki üç')]);
    assert.equal(k.olcu.ust, 300, `${ad}: akan satır okuru aşağı çekmez`);
  }
});

test('aşağı yönelim, yakınlaştırma ve içteki kendi kayan alan izlemeyi durdurmaz', (t) => {
  const k = kur(t, [tur('a', 'streaming', 'Bir **iki**')], { reducedMotion: true });
  k.buyu(900);
  assert.equal(k.olcu.ust, 500);
  const ic = k.alan.querySelector('strong');
  ic.scrollTop = 40;
  act(() => {
    k.alan.dispatchEvent(new window.WheelEvent('wheel', { deltaY: 120, bubbles: true }));
    k.alan.dispatchEvent(new window.WheelEvent('wheel', { deltaY: -120, ctrlKey: true, bubbles: true }));
    k.alan.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    ic.dispatchEvent(new window.WheelEvent('wheel', { deltaY: -120, bubbles: true }));
  });
  assert.equal(k.dugme(), null);
});

test('geçmiş grafiğinde işlem yapılırken yeni parça konumu bozmaz, elle sona dönüş izlemeyi açar', (t) => {
  const yanit = tur('a', 'complete', '| Grup | Açık görev |\n| --- | --- |\n| A | 5 |\n| B | 3 |\n\n_Kaynak:_ 【R1】');
  yanit.answer.evidence = [{ id: 'R1', kind: 'task-list', label: 'Görevler', generatedAt: '2026-12-26T08:00:00.000Z', highlights: [] }];
  const k = kur(t, [yanit, tur('b', 'streaming', 'Bir')]);
  act(() => button('Tablo', k.view.host).dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true })));
  k.olcu.boy = 900;
  k.ciz([yanit, tur('b', 'streaming', 'Bir iki')]);
  assert.equal(k.olcu.ust, 0);
  k.kaydir(500);
  k.buyu(930);
  assert.equal(k.uzaklik(), 0);
});

test('reddedilen tur konumu korur, tüm içerik sığdığında izleme yeniden başlar', (t) => {
  const ilk = tur('a', 'complete', 'Yanıt');
  const k = kur(t, [ilk, tur('b', 'waiting')]);
  k.buyu(520);
  k.kaydir(-120);
  k.ciz([ilk]);
  assert.ok(k.dugme());
  assert.equal(k.olcu.ust, 0);
  k.olcu.gorunen = 520;
  k.buyu(520);
  assert.equal(k.dugme(), null);
  k.buyu(550);
  assert.equal(k.uzaklik(), 0);
});

test('ilk kayma karesinden önce de okur izlemeyi durdurur, en yeniye geçince odak konuşmaya döner', t => {
  const k = kur(t);
  k.olcu.boy = 1600;
  k.ciz([tur('a', 'complete', 'Yanıt')]);
  assert.equal(k.olcu.ust, 0);
  act(() => k.alan.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'PageUp', bubbles: true })));
  const dugme = k.dugme();
  assert.ok(dugme);
  act(() => dugme.focus());
  click(dugme);
  assert.equal(document.activeElement, k.alan);
});

for (const hareket of ['PageDown', 'odak']) test('yarıda kesilen kaymadan sonra akış sona yetişir • ' + hareket, t => {
  const k = kur(t);
  k.olcu.boy = 1600;
  k.ciz([tur('a', 'complete', 'Yanıt')]);
  assert.equal(k.gidisler.at(-1), 'smooth');
  k.kaydir(300);
  act(() => {
    if (hareket === 'odak') k.alan.focus();
    else k.alan.dispatchEvent(new window.KeyboardEvent('keydown', { key: hareket, bubbles: true }));
  });
  k.buyu(1700);
  assert.equal(k.gidisler.filter(hareket => hareket === 'smooth').length, 2);
  k.kaydir(1000);
  assert.equal(k.uzaklik(), 0);
});

test('Konuşma aynıyken beliren hazırlık uyarısı son satırı görünümden çıkarmaz', t => {
  const turns = [tur('a', 'complete', 'Son satır')];
  const k = kur(t, turns);
  k.olcu.boy = 445;
  k.ciz(turns, { children: 'Hazırlık uyarısı' });
  assert.equal(k.uzaklik(), 0);
});
