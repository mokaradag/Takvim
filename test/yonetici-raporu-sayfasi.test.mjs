import assert from 'node:assert/strict';
import test from 'node:test';

import {
  EXECUTIVE_REPORT_VIEW, GLOBAL_NAV_IDS, canOpenView, initialLandingView, landingItems, navigationAccess, navigationGroups, navigationItems
} from '../src/components/shell/navigation.js';

const visible = (session, enabled) => navigationItems(navigationAccess(session, enabled)).some((item) => item.id === EXECUTIVE_REPORT_VIEW);

test('Yönetici Raporu yalnızca yöneticiye ve sistem yöneticisine, özellik açıkken görünür', () => {
  for (const [session, enabled, expected] of [
    [{ isExecutive: true }, true, true],
    [{ isSystemAdmin: true }, true, true],
    [{}, true, false],
    [undefined, true, false],
    [{ isExecutive: true, isSystemAdmin: true }, false, false]
  ]) {
    assert.equal(visible(session, enabled), expected, JSON.stringify([session, enabled]));
    assert.equal(canOpenView(EXECUTIVE_REPORT_VIEW, navigationAccess(session, enabled)), expected);
  }
  // Yönetici olmak sistem yönetimini açmaz.
  assert.equal(canOpenView('sistem', navigationAccess({ isExecutive: true }, true)), false);
});

test('sayfa İzle kümesinde raporların ve Karar Destek’in ardındadır; projeye bağlı değildir', () => {
  const group = navigationGroups(navigationAccess({ isExecutive: true }, true)).find((item) => item.id === 'izle');
  assert.deepEqual(group.items.map((item) => item.label), ['Raporlar', 'Karar Destek', 'Yönetici Raporu', 'Ekip', 'Projeler']);
  assert.ok(GLOBAL_NAV_IDS.has(EXECUTIVE_REPORT_VIEW));
});

test('açılış sayfası seçilmişken yetki ya da özellik kalkarsa Ana sayfa açılır', () => {
  const tweaks = { landingView: EXECUTIVE_REPORT_VIEW };
  assert.equal(initialLandingView(tweaks, navigationAccess({ isExecutive: true }, true)), EXECUTIVE_REPORT_VIEW);
  assert.equal(initialLandingView(tweaks, navigationAccess({}, true)), 'ozet');
  assert.equal(initialLandingView(tweaks, navigationAccess({ isExecutive: true }, false)), 'ozet');
  assert.equal(landingItems(navigationAccess({}, true)).some((item) => item.id === EXECUTIVE_REPORT_VIEW), false);
});
