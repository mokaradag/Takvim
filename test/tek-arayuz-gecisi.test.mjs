import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';

import { TWEAK_DEFAULTS, carryOverRetiredMode, mergeTweakPreferences } from '../src/lib/tweaks-defaults.js';
import { WELCOME_STORAGE_KEY, completeWelcome, readWelcomeState } from '../src/components/shell/welcomeState.js';
import { PAGE_META, isPlanView, navigationAccess, navigationGroups, navigationItems } from '../src/components/shell/navigation.js';
import { memoryStorage } from './helpers/actualStack.mjs';

/**
 * Temel ve Kapsamlı kiplerin tek arayüzde birleşmesi.
 *
 * Geçiş yalnızca tarayıcı tercihlerini çevirir; görev, proje ve yetki verisine
 * dokunmaz.
 */

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('Temel Kip kullanıcısı güncellemeden sonra da az alanlı düzeni görür', () => {
  const stored = { appMode: 'simple', landingView: 'gantt', theme: 'light', accent: '#ff5620' };
  const merged = mergeTweakPreferences(TWEAK_DEFAULTS, carryOverRetiredMode(stored));
  assert.equal(merged.planDetails, false);
  assert.equal(merged.hiddenTaskColumns, 'plannedStart,plannedFinish,progress');
  // Temel Kip açılış sayfası tercihini hiç kullanmıyordu.
  assert.equal(merged.landingView, 'ozet');
  // Diğer kişisel tercihler olduğu gibi kalır.
  assert.equal(merged.theme, 'light');
  assert.equal(merged.accent, '#ff5620');
  assert.equal('appMode' in merged, false);
});

test('Kapsamlı Kip kullanıcısının düzeni değişmez; geçiş ikinci kez uygulanmaz', () => {
  const advanced = { appMode: 'advanced', landingView: 'kanban' };
  assert.equal(carryOverRetiredMode(advanced), advanced);
  assert.equal(mergeTweakPreferences(TWEAK_DEFAULTS, advanced).planDetails, true);
  // Kullanıcı plan ayrıntılarını sonradan açtıysa eski kip kaydı onu geri kapatmaz.
  const decided = { appMode: 'simple', planDetails: true };
  assert.equal(carryOverRetiredMode(decided), decided);
  for (const broken of [null, undefined, 'simple', [], 5]) assert.equal(carryOverRetiredMode(broken), broken);
});

test('karşılama bir kez açılır; eski kip kayıtları akış bitince silinir', () => {
  const storage = memoryStorage();
  assert.deepEqual(readWelcomeState(storage), { open: true, returning: false });
  storage.setItem('mergen_rota_mode_selected_v1', '1');
  storage.setItem('mp_seen_welcome_v2', '1');
  assert.deepEqual(readWelcomeState(storage), { open: true, returning: true });
  completeWelcome(storage);
  assert.equal(storage.getItem(WELCOME_STORAGE_KEY), '1');
  // Kip birleşmesi notu bir daha hiçbir zaman görünmez.
  assert.deepEqual(readWelcomeState(storage), { open: false, returning: false });
});

test('tarayıcı depolaması kapalıysa karşılama her açılışta yinelenmez', () => {
  const blocked = { getItem() { throw new Error('kapalı'); }, setItem() { throw new Error('kapalı'); }, removeItem() {} };
  assert.deepEqual(readWelcomeState(blocked), { open: false, returning: false });
  assert.doesNotThrow(() => completeWelcome(blocked));
});

test('plan görünümleri tek Plan öğesinde toplanır; her sayfa doğrudan açılabilir', () => {
  const admin = navigationAccess({ isSystemAdmin: true });
  const items = navigationItems(admin);
  for (const id of ['veri', 'gantt', 'kanban', 'takvim', 'yapi']) {
    assert.equal(isPlanView(id), true, id);
    assert.equal(PAGE_META[id].title, 'Plan', id);
    assert.ok(items.some((item) => item.id === id), `${id} komut paletinden açılabilmelidir`);
  }
  const visible = navigationGroups(admin).flatMap((group) => group.items.map((item) => item.label));
  assert.equal(visible.filter((label) => label === 'Plan').length, 1);
  // Yönetim sayfası yalnızca sistem yöneticisine açıktır.
  assert.equal(navigationItems().some((item) => item.id === 'sistem'), false);
  assert.equal(navigationGroups().flatMap((group) => group.items).some((item) => item.id === 'sistem'), false);
});

test('kaynakta kaldırılan kip dallarından iz kalmaz', () => {
  const walk = (dir) => readdirSync(new URL(`../${dir}/`, import.meta.url), { withFileTypes: true })
    .flatMap((entry) => (entry.isDirectory() ? walk(`${dir}/${entry.name}`) : [`${dir}/${entry.name}`]));
  const offenders = walk('src')
    .filter((file) => /\.(jsx?|css)$/.test(file))
    .filter((file) => /simpleMode|SimpleMode|SimpleTask|app-mode-|simple-mode|SIMPLE_/.test(read(file)));
  assert.deepEqual(offenders, []);
});
