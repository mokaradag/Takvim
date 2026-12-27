/** İçeriğin üstünde duran dok, klavye odağının geldiği denetimi örtmez. */
import assert from 'node:assert/strict';
import test from 'node:test';
import React, { act, useRef } from 'react';
import { mountDom } from './helpers/clientDomHarness.mjs';
import { useDockClearance } from '../src/features/ai/assistant/useDockClearance.js';

const h = React.createElement;

function Alan({ active = true }) {
  const dock = useRef(null);
  useDockClearance(dock, active);
  return h('div', { className: 'main-body' },
    h('main', { className: 'content', tabIndex: -1 }, ['açık', 'yarım', 'örtülü'].map((ad) => h('button', { key: ad }, ad))),
    h('div', { ref: dock, className: 'rota-assistant is-dock' }, h('textarea')));
}

const kutu = (node, left, right) => { node.getBoundingClientRect = () => ({ left, right, width: right - left, top: 0, bottom: 20, height: 20 }); };
const kare = () => act(() => new Promise((tamam) => { requestAnimationFrame(() => requestAnimationFrame(tamam)); }));

function kur(t, position = 'absolute') {
  const view = mountDom(Alan);
  t.after(() => view.unmount());
  const [acik, yarim, ortulu] = view.host.querySelectorAll('button');
  const dok = view.host.querySelector('.is-dock');
  dok.style.position = position;
  kutu(view.host.querySelector('.main-body'), 240, 1440);
  kutu(dok, 1000, 1440);
  kutu(acik, 300, 400);
  kutu(yarim, 960, 1020);
  kutu(ortulu, 1312, 1412);
  const odakla = async (node) => { act(() => node.focus()); await kare(); return dok.hasAttribute('data-yielding'); };
  return { view, acik, yarim, ortulu, dok, odakla, yazma: view.host.querySelector('textarea') };
}

test('örtülen denetim odaklanınca dok çekilir, odak dışarı çıkınca ve Bilgin’e dönünce yerine gelir', async (t) => {
  const { view, acik, yarim, ortulu, dok, odakla, yazma } = kur(t);
  assert.equal(await odakla(acik), false);
  assert.equal(await odakla(yarim), false, 'yarısından çoğu görünen denetim için dok yerinde kalır');
  assert.equal(await odakla(ortulu), true);
  assert.equal(dok.hidden || dok.inert === true || dok.getAttribute('aria-hidden') === 'true', false, 'dok sekme sırasında kalır');
  assert.equal(await odakla(yazma), false);
  assert.equal(await odakla(ortulu), true);
  act(() => ortulu.blur());
  await kare();
  assert.equal(dok.hasAttribute('data-yielding'), false);
  await odakla(ortulu);
  view.render({ active: false });
  assert.equal(dok.hasAttribute('data-yielding'), false, 'sayfa görünümüne geçince iz kalmaz');
});

test('yan yana düzende ve içerik alanının kendisi odaktayken dok çekilmez', async (t) => {
  const yan = kur(t, 'static');
  assert.equal(await yan.odakla(yan.ortulu), false);
  const ustte = kur(t);
  const icerik = ustte.view.host.querySelector('.content');
  kutu(icerik, 240, 1440);
  assert.equal(await ustte.odakla(icerik), false);
});

test('kesirli ölçekte dok kenarına kaydırılan odak korunur ve denetim kaldırılınca dok geri gelir', async (t) => {
  const { acik, dok, odakla } = kur(t);
  assert.equal(await odakla(acik), false);
  kutu(acik, 950.140625, 1048.15625);
  acik.parentElement.dispatchEvent(new window.Event('scroll'));
  await kare();
  assert.ok(dok.hasAttribute('data-yielding'));
  acik.remove();
  await kare();
  assert.equal(dok.hasAttribute('data-yielding'), false);
});

test('Gantt odağı tüm tuval yerine kaydırma penceresinde görünen kesitle ölçülür', async t => {
  const { acik, dok, odakla } = kur(t);
  const pencere = document.createElement('div');
  pencere.className = 'gantt-scroll';
  acik.parentElement.append(pencere);
  pencere.append(acik);
  kutu(acik, -3500, 4200);
  kutu(pencere, 760, 1400);
  assert.equal(await odakla(acik), true);
  kutu(pencere, 240, 1400);
  pencere.dispatchEvent(new window.Event('scroll'));
  await kare();
  assert.equal(dok.hasAttribute('data-yielding'), false);
});
