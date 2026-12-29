import assert from 'node:assert/strict';
import test from 'node:test';
import { button, click, mountDom } from './helpers/clientDomHarness.mjs';
import { dataRefreshTime } from '../src/components/shell/dataRefreshLabel.js';
import { appStateReducer, createInitialState } from '../src/state/appState.js';
import { DATA_STALE_AFTER_MS } from '../src/state/automaticDataRefresh.js';
import { createDataRefreshRequestGuard } from '../src/state/dataRefreshSafety.js';
import { createDataReloadOperation } from '../src/state/dataReloadLifecycle.js';

const { PersistenceStatus } = await import('../src/components/shell/PersistenceStatus.jsx');
const { SidebarUserPanel } = await import('../src/components/shell/SidebarUserPanel.jsx');

test('hesap menüsü son başarılı güncellemeyi yazar; zaman bilinmiyorsa satır açılmaz', () => {
  const lastRefreshedAt = new Date().toISOString();
  const state = { currentUser: { id: 'k1', name: 'Deniz Er' }, dataLifecycle: { lastRefreshedAt } };
  const view = mountDom(SidebarUserPanel, { theme: 'light', onToggleTheme() {}, signOutState: {} }, state);
  const note = () => document.querySelector('.action-menu-note').textContent;
  try {
    const hesap = document.querySelector('.user-chip');
    assert.equal(document.getElementById(hesap.getAttribute('aria-describedby')).textContent, 'Son güncelleme ' + dataRefreshTime(lastRefreshedAt));
    click(hesap);
    assert.equal(note(), `Son güncelleme ${dataRefreshTime(lastRefreshedAt)}MERGEN Rota · Sürüm 1.0`);
    state.dataLifecycle = { lastRefreshedAt: null };
    view.render();
    assert.equal(hesap.hasAttribute('aria-describedby'), false);
    assert.equal(note(), 'MERGEN Rota · Sürüm 1.0');
  } finally { view.unmount(); }
});

test('yenilenemeyen veride neden, verinin saati ve yeniden deneme görünür', () => {
  let reloads = 0;
  const lastRefreshedAt = new Date().toISOString();
  const view = mountDom(PersistenceStatus, {}, { dataLifecycle: {
    dataStatus: 'error', hasLoadedOnce: true, lastRefreshedAt, loadError: { code: 'DATABASE_UNAVAILABLE', message: 'Sunucuya ulaşılamadı.' },
    clearPersistenceError() {}, hasPendingChanges: () => false, reloadData: async () => { reloads += 1; return { ok: true }; }
  } });
  try {
    const text = document.querySelector('.persistence-status[role="status"]').textContent;
    assert.match(text, /Veriler yenilenemedi/);
    assert.match(text, /Sunucuya ulaşılamadı\./);
    assert.ok(text.includes(`son başarılı yüklemeden (${dataRefreshTime(lastRefreshedAt)}) geliyor`));
    click(button('Yeniden dene'));
    assert.equal(reloads, 1);
  } finally { view.unmount(); }
});

test('arka plan yenilemesi geçici hatada sessiz kalır, veri eskiyince hatayı gösterir ve düzelince kaldırır', async () => {
  const snapshot = { projects: [], tasks: [], wbs: [] };
  let online = false;
  let state = createInitialState();
  const apply = (action) => { state = appStateReducer(state, action); return state; };
  const load = (ageMs) => apply({ type: 'data/load-success', snapshot, refreshedAt: new Date(Date.now() - ageMs).toISOString() });
  const run = createDataReloadOperation({
    repository: { async loadSnapshot() { if (!online) throw Object.assign(new Error('Sunucuya ulaşılamadı.'), { code: 'NETWORK' }); return snapshot; } },
    persistence: {
      flush: async () => ({ ok: true }), runSerialized: (work) => work(), hasFailedTaskUpdates: () => false, hasPendingWork: () => false
    },
    getState: () => state,
    applyStateAction: apply,
    requestGuard: createDataRefreshRequestGuard()
  });
  load(DATA_STALE_AFTER_MS / 2);
  assert.equal((await run({ refreshMode: 'automatic' })).ok, false);
  assert.equal(state.dataStatus, 'ready');

  const stale = load(DATA_STALE_AFTER_MS + 1000).tasks;
  await run({ refreshMode: 'automatic' });
  assert.equal(state.dataStatus, 'error');
  assert.equal(state.hasLoadedOnce, true, 'uygulama açık kalır');
  assert.equal(state.tasks, stale, 'son başarılı veriler ekranda kalır');

  online = true;
  await run({ refreshMode: 'automatic' });
  assert.equal(state.dataStatus, 'ready');
  assert.equal(state.loadError, null);
});
