/** Açılıştan sayfaya ve Yönetici Raporu'na geçiş: perdenin yaşamı, tek sahibi ve hareketi azalt tercihi. */
import assert from 'node:assert/strict';
import test from 'node:test';
import React, { act, useState } from 'react';
import { mountDom } from './helpers/clientDomHarness.mjs';

const { OPEN_MS, StudioLoading, StudioOpening } = await import('../src/features/reports/StudioOpening.jsx');
const { useArrival } = await import('../src/components/shell/useArrival.js');

const wait = (ms) => act(() => new Promise((resolve) => { setTimeout(resolve, ms); }));
const h = React.createElement;

/** Stüdyo'nun iki yükleme adımı: önce dosyası, sonra rapor seçenekleri. */
const Acilis = ({ adim }) => h(StudioOpening, null, adim === 'dosya' ? h(StudioLoading, { key: 'dosya' })
  : adim === 'secenek' ? h('div', null, h(StudioLoading, { key: 'secenek' })) : h('main', { id: 'studyo' }, 'Stüdyo'));
const perde = () => document.querySelector('.studio-curtain');

test('rapor çarkı iki yükleme adımında da aynı kalır, Stüdyo hazır olunca üzerinden açılır', async () => {
  const view = mountDom(Acilis, { adim: 'dosya' });
  const ilk = perde();
  assert.equal(ilk.querySelector('[role="status"]').textContent, 'Stüdyo hazırlanıyor…');
  assert.equal(ilk.querySelectorAll('.report-wheel-face').length, 7);
  assert.equal(ilk.querySelector('svg').getAttribute('aria-hidden'), 'true');
  view.render({ adim: 'secenek' });
  assert.equal(perde(), ilk, 'adımlar arasında hareket baştan başlamaz');
  assert.ok(!ilk.classList.contains('is-leaving'));
  view.render({ adim: 'hazir' });
  assert.ok(document.querySelector('#studyo'), 'Stüdyo çıkış hareketini beklemez');
  assert.ok(perde().classList.contains('is-leaving') && perde().getAttribute('aria-hidden') === 'true');
  await wait(OPEN_MS + 60);
  assert.equal(perde(), null);
  view.unmount();
});

test('hareketi azalt tercihinde rapor çarkı beklemeden kalkar', async () => {
  document.body.classList.add('reduce-motion');
  const view = mountDom(Acilis, { adim: 'dosya' });
  view.render({ adim: 'hazir' });
  await wait(20);
  assert.equal(perde(), null);
  document.body.classList.remove('reduce-motion');
  view.unmount();
});

test('Stüdyo içindeki yükleme sayfayı örtmez, yerinde görünür', () => {
  const view = mountDom(() => h(StudioOpening, null, h(StudioLoading, { inline: true, label: 'Düzenleyici yükleniyor' })));
  assert.equal(perde(), null);
  assert.equal(document.querySelector('.report-opening').textContent, 'Düzenleyici yükleniyor…');
  view.unmount();
});

test('uygulama açılışta ve sahne kapanınca bir kez yerine oturur; sayfa değişimi hareketi başlatmaz', async () => {
  let degistir;
  const Kabuk = ({ sahne }) => {
    const [sayfa, setSayfa] = useState('panel');
    degistir = setSayfa;
    return h('div', { id: 'kabuk', className: `app${useArrival(sahne, sayfa)}`, 'data-view': sayfa });
  };
  const sinif = () => document.querySelector('#kabuk').className;
  const view = mountDom(Kabuk, { sahne: false });
  assert.equal(sinif(), 'app is-arriving');
  await wait(1850);
  assert.equal(sinif(), 'app');
  act(() => degistir('plan'));
  assert.equal(sinif(), 'app');
  view.render({ sahne: true });
  assert.equal(sinif(), 'app');
  view.render({ sahne: false });
  assert.equal(sinif(), 'app is-arriving is-from-stage');
  act(() => degistir('raporlar'));
  assert.equal(sinif(), 'app', 'hareket sürerken açılan sayfa beklemeden görünür');
  view.unmount();
});
