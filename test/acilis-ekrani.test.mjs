import assert from 'node:assert/strict';
import test from 'node:test';
import React, { act } from 'react';
import { button, click, mountDom } from './helpers/clientDomHarness.mjs';

const { AppDataBoundary } = await import('../src/components/shell/AppDataBoundary.jsx');
const { BootCurtain, BootScreen } = await import('../src/components/shell/BootScreen.jsx');
const { DataModeContext } = await import('../src/components/shell/DataModeContext.jsx');
const { INTRO_MS, LEAVE_MS, drawTerrain } = await import('../src/components/shell/bootTerrain.js');

const wait = (ms) => act(() => new Promise((resolve) => { setTimeout(resolve, ms); }));
const screen = () => document.querySelector('.app-boot');
const loading = () => ({ dataStatus: 'loading', hasLoadedOnce: false, loadError: null });

/** Veri yaşam döngüsü testte değiştirilir; sınır her değişimde yeniden çizilir. */
function openBoundary(dataLifecycle, context = { dataMode: 'actual', setDataMode() {} }) {
  const state = { dataLifecycle };
  const Boundary = () => React.createElement(
    DataModeContext.Provider,
    { value: context },
    React.createElement(BootCurtain, null,
      React.createElement(AppDataBoundary, null, React.createElement('main', { id: 'uygulama' }, 'Uygulama'))),
  );
  const view = mountDom(Boundary, {}, state);
  return {
    ...view,
    update(next) {
      Object.assign(state.dataLifecycle, next);
      view.render();
    },
  };
}

/** Çizim çağrılarını sayan ve sayısal olmayan değerleri yakalayan tuval. */
function recordingContext() {
  const calls = [];
  const target = {};
  return {
    calls,
    context: new Proxy(target, {
      get(_, name) {
        if (name in target) return target[name];
        return (...values) => {
          for (const value of values) {
            if (typeof value === 'number') assert.ok(Number.isFinite(value), `${String(name)} sonlu değer almalıdır`);
          }
          calls.push([name, ...values]);
          return name === 'createLinearGradient' ? { addColorStop() {} } : undefined;
        };
      },
    }),
  };
}

test('uygulama veri gelene kadar kurulmaz; ilerleme ekran okuyucuya bildirilir', () => {
  const view = openBoundary(loading());
  assert.equal(document.querySelector('#uygulama'), null);
  assert.equal(screen().querySelector('h1').textContent, 'Veriler yükleniyor');
  assert.equal(screen().querySelector('[role="status"] p').textContent, 'Çalışma alanınız hazırlanıyor.');
  const progress = screen().querySelector('[role="progressbar"]');
  assert.equal(progress.getAttribute('aria-label'), 'Veriler yükleniyor');
  assert.equal(progress.getAttribute('aria-busy'), 'true');
  assert.equal(screen().querySelector('canvas').getAttribute('aria-hidden'), 'true');
  view.unmount();
});

test('uygulama hazır olur olmaz altta çalışır, ekran üzerinden çekilip sökülür', async () => {
  const view = openBoundary(loading());
  view.update({ dataStatus: 'ready', hasLoadedOnce: true });
  assert.ok(document.querySelector('#uygulama'), 'uygulama çıkış hareketini beklememelidir');
  assert.ok(screen().classList.contains('is-leaving'));
  assert.equal(screen().getAttribute('aria-hidden'), 'true');
  await wait(LEAVE_MS + 60);
  assert.equal(screen(), null);

  // Sonraki yenilemeler ve hatalar açık uygulamayı örtmez.
  const application = document.querySelector('#uygulama');
  for (const dataStatus of ['loading', 'error', 'ready']) view.update({ dataStatus });
  assert.equal(screen(), null);
  assert.equal(document.querySelector('#uygulama'), application);
  view.unmount();
});

test('veriler baştan hazırsa açılış ekranı hiç gösterilmez', () => {
  const view = openBoundary({ dataStatus: 'ready', hasLoadedOnce: true, loadError: null });
  assert.equal(screen(), null);
  assert.ok(document.querySelector('#uygulama'));
  view.unmount();
});

test('hareketi azalt tercihinde uygulama beklemeden görünür', async () => {
  document.body.classList.add('reduce-motion');
  const view = openBoundary(loading());
  view.update({ dataStatus: 'ready', hasLoadedOnce: true });
  await wait(20);
  assert.equal(screen(), null);
  document.body.classList.remove('reduce-motion');
  view.unmount();
});

test('yükleme hatasında yeniden deneme ve Demo kipi çıkışı sunulur', async () => {
  let reloads = 0;
  const modes = [];
  const view = openBoundary(
    { ...loading(), dataStatus: 'error', loadError: { code: 'DATABASE_UNAVAILABLE' }, reloadData: () => { reloads += 1; } },
    { dataMode: 'actual', setDataMode: async (mode) => { modes.push(mode); } },
  );
  assert.equal(screen().querySelector('[role="alert"] h1').textContent, 'Veriler yüklenemedi');
  assert.equal(screen().querySelector('[role="progressbar"]'), null);
  click(button('Yeniden Dene'));
  click(button('Demo kipine geç'));
  await wait(0);
  assert.equal(reloads, 1);
  assert.deepEqual(modes, ['demo']);

  // Yeniden denemede ilerleme geri gelir; uygulama yine kurulmaz.
  view.update({ dataStatus: 'loading', loadError: null });
  assert.ok(screen().querySelector('[role="progressbar"]'));
  assert.equal(document.querySelector('#uygulama'), null);
  view.unmount();
});

test('reddedilen kimlik sunucunun iletisiyle açıklanır; Demo kipinde çıkış düğmesi yoktur', () => {
  const view = openBoundary(
    { ...loading(), dataStatus: 'error', loadError: { code: 'UNAUTHORIZED', message: 'Hesabınız etkin değil.' } },
    { dataMode: 'demo', setDataMode() {} },
  );
  assert.equal(screen().querySelector('h1').textContent, 'Kimlik doğrulanamadı');
  assert.equal(screen().querySelector('[role="alert"] p').textContent, 'Hesabınız etkin değil.');
  assert.deepEqual([...screen().querySelectorAll('button')].map((node) => node.textContent.trim()), ['Yeniden Dene']);
  view.unmount();
});

test('oturumdan veriye geçişte aynı perde kalır; arazi yalnız oturum doğrulanınca bir kez kurulur', async () => {
  const Kapi = ({ hazir, ...state }) => React.createElement(BootCurtain, null, hazir
    ? React.createElement(DataModeContext.Provider, { value: { dataMode: 'actual', setDataMode() {} } },
      React.createElement(AppDataBoundary, null, React.createElement('main', { id: 'uygulama' }, 'Uygulama')))
    : React.createElement(BootScreen, { terrain: false, title: 'Kurumsal oturum hazırlanıyor', ...state }));
  const state = { dataLifecycle: loading() };
  const view = mountDom(Kapi, { message: 'Denetleniyor.' }, state);
  const [stage, bar] = [screen(), screen().querySelector('.app-boot-progress')];
  assert.equal(screen().querySelector('canvas'), null, 'Keycloak’a gidecek belgede arazi yükselmeye başlamaz');
  view.render({ message: 'Yönlendiriliyorsunuz.' });
  assert.equal(screen().querySelector('[role="status"] p').textContent, 'Yönlendiriliyorsunuz.');

  view.render({ hazir: true });
  assert.equal(screen(), stage, 'perde sökülmez');
  assert.equal(screen().querySelector('.app-boot-progress'), bar, 'ilerleme çubuğu baştan başlamaz');
  assert.equal(screen().querySelector('h1').textContent, 'Veriler yükleniyor');
  assert.ok(!screen().classList.contains('is-leaving'));
  const terrain = screen().querySelector('canvas');
  assert.ok(terrain);

  state.dataLifecycle = { dataStatus: 'ready', hasLoadedOnce: true, loadError: null };
  view.render({ hazir: true });
  assert.equal(screen().querySelector('canvas'), terrain, 'çıkış hareketi aynı araziyle sürer');
  await wait(LEAVE_MS + 60);
  assert.equal(screen(), null);
  view.unmount();
});

test('arazi her boyutta ve çıkışta sonlu değerlerle çizilir', () => {
  for (const [width, height] of [[1440, 900], [390, 844], [2560, 1300], [320, 480]]) {
    for (const time of [0, INTRO_MS / 2, INTRO_MS, 60_000]) {
      for (const leave of [0, .5, 1]) {
        const { calls, context } = recordingContext();
        drawTerrain(context, { width, height, time, leave });
        assert.ok(calls.length > 100);
      }
    }
  }
});

test('durağan arazi süreden bağımsızdır', () => {
  const still = (time) => {
    const { calls, context } = recordingContext();
    drawTerrain(context, { width: 1440, height: 900, time, moving: false });
    return calls;
  };
  assert.deepEqual(still(0), still(8000));
});
