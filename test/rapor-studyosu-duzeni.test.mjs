import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import postcss from 'postcss';
import React, { act, useRef } from 'react';
import { mountDom } from './helpers/clientDomHarness.mjs';

const { studioRoom, useStudioRoom } = await import('../src/features/ai/reports/executive/useStudioRoom.js');
const { PanelTabs } = await import('../src/features/ai/reports/executive/StudioFrame.jsx');

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const tokens = (width, height = 900) => studioRoom(width, height).split(' ').filter(Boolean).sort();

test('Stüdyo düzeni kalan genişliğe göre kademeli daralır', () => {
  assert.deepEqual(tokens(1101), []);
  assert.deepEqual(tokens(1100), ['anahat-ustte']);
  assert.deepEqual(tokens(940), ['anahat-ustte', 'panel-cekmece']);
  assert.deepEqual(tokens(800), ['anahat-ustte', 'dar', 'panel-cekmece', 'tek-sutun']);
  assert.deepEqual(tokens(660), ['anahat-ustte', 'dar', 'panel-cekmece', 'tek-sutun', 'telefon']);
});

test('Kısa pencerede bölmeler geniş ekranda da alt alta dizilir; başlık dar düzene geçmez', () => {
  assert.deepEqual(tokens(1400, 620), ['anahat-ustte', 'kisa', 'panel-cekmece', 'tek-sutun']);
  assert.deepEqual(tokens(1400, 621), []);
});

test('Biçim dosyaları yalnızca ölçümün ürettiği belirteçleri kullanır ve hepsini karşılar', () => {
  const produced = new Set([...tokens(1), ...tokens(1, 1)]);
  const used = new Set();
  for (const path of ['src/app/styles/executive-report.css', 'src/app/styles/reports.css']) {
    postcss.parse(read(path)).walkRules((rule) => {
      for (const [, token] of rule.selector.matchAll(/\[data-ers-alan~="([^"]+)"\]/gu)) used.add(token);
    });
  }
  assert.deepEqual([...used].sort(), [...produced].sort());
});

test('Ölçüm yazı ölçeğini hesaba katar, gizliyken son düzeni korur ve sökülünce dinlemeyi bırakır', (t) => {
  const { innerHeight } = window;
  const { ResizeObserver: previousObserver } = globalThis;
  let width = 1200;
  let notify = null;
  let disconnected = 0;
  globalThis.ResizeObserver = class {
    constructor(callback) { notify = callback; }
    observe() {}
    disconnect() { disconnected += 1; }
  };
  window.innerHeight = 768;
  t.after(() => {
    window.innerHeight = innerHeight;
    globalThis.ResizeObserver = previousObserver;
    document.body.style.zoom = '';
  });
  function Fixture() {
    const rootRef = useRef(null);
    const [room, measure] = useStudioRoom(rootRef);
    const attach = React.useCallback((node) => {
      if (node) Object.defineProperty(node, 'offsetWidth', { configurable: true, get: () => width });
      measure(node);
    }, [measure]);
    return React.createElement('section', { ref: attach, 'data-ers-alan': room });
  }
  const view = mountDom(Fixture, {});
  const room = () => view.host.firstElementChild.dataset.ersAlan;
  assert.equal(room(), '');
  width = 1000;
  act(() => notify());
  assert.equal(room(), 'anahat-ustte', 'kenar çubuğu açılınca yer daralır');
  width = 0;
  act(() => notify());
  assert.equal(room(), 'anahat-ustte', 'başka sayfa açıkken düzen değişmez');
  width = 1000;
  document.body.style.zoom = '1.25';
  act(() => window.dispatchEvent(new Event('resize')));
  assert.ok(room().includes('kisa'), 'büyütülen yazı, kullanılabilir yüksekliği azaltır');
  view.unmount();
  assert.equal(disconnected, 1);
  document.body.style.zoom = '';
  act(() => window.dispatchEvent(new Event('resize')));
});

test('Panel sekme listesi yalnız sekmelerden oluşur; Paneli kapat düğmesi listenin yanında durur', (t) => {
  const chosen = [];
  const tabs = [{ id: 'kanit', label: 'Kanıt', icon: 'Link' }, { id: 'bolum', label: 'Bölüm', icon: 'Layers' }];
  const view = mountDom(PanelTabs, {
    label: 'Panel', prefix: 'deneme-', tabs, active: 'kanit', onSelect: (id) => chosen.push(id),
    children: React.createElement('button', { type: 'button', 'aria-label': 'Paneli kapat' })
  });
  t.after(() => view.unmount());
  const list = view.host.querySelector('[role="tablist"]');
  assert.deepEqual([...list.children].map((node) => node.getAttribute('role')), ['tab', 'tab']);
  assert.ok(list.parentElement.querySelector(':scope > [aria-label="Paneli kapat"]'));
  act(() => list.children[0].dispatchEvent(new window.KeyboardEvent('keydown', { key: 'End', bubbles: true })));
  assert.deepEqual(chosen, ['bolum']);
  assert.equal(document.activeElement, list.children[1]);
});
