import assert from 'node:assert/strict';
import test from 'node:test';
import './helpers/clientDomHarness.mjs';
import { REPORT_COMPONENT_TYPE_LABELS } from '../src/domain/ai/report/reportComponentComposition.js';
import { REPORT_REFINEMENT_ACTIONS } from '../src/domain/ai/report/reportRefinementActions.js';
import { STUDIO_OPTIONS } from '../src/domain/ai/report/reportStudioConfig.js';
import { PRIORITIES } from '../src/domain/constants/index.js';
import {
  COMPONENT_ICONS, DETAIL_ICONS, PERIOD_ICONS, REFINE_ACTION_ICONS, THRESHOLD_PRIORITIES
} from '../src/features/ai/reports/executive/studioIcons.js';

const { Icons } = await import('../src/components/icons.jsx');

const sameKeys = (map, keys, name) => assert.deepEqual(Object.keys(map).sort(), [...keys].sort(), name);

test('her Stüdyo seçeneğinin katalogda bulunan bir ikonu vardır', () => {
  sameKeys(PERIOD_ICONS, STUDIO_OPTIONS.raporTurleri, 'rapor dönemi');
  sameKeys(DETAIL_ICONS, STUDIO_OPTIONS.ayrintilar, 'ayrıntı düzeyi');
  sameKeys(COMPONENT_ICONS, Object.keys(REPORT_COMPONENT_TYPE_LABELS), 'bileşen türü');
  for (const name of [PERIOD_ICONS, DETAIL_ICONS, COMPONENT_ICONS].flatMap((map) => Object.values(map))) assert.equal(typeof Icons[name], 'function', name);
});

test('öncelik eşiği, görevlerdeki öncelik çubuklarını kullanır', () => {
  sameKeys(THRESHOLD_PRIORITIES, STUDIO_OPTIONS.oncelikEsikleri, 'öncelik eşiği');
  const known = Object.keys(PRIORITIES);
  for (const id of Object.values(THRESHOLD_PRIORITIES)) assert.ok(known.includes(id), id);
});

test('Bilgin ile düzenle eylemlerinin her biri ayrı bir ikonla ayırt edilir', () => {
  sameKeys(REFINE_ACTION_ICONS, Object.keys(REPORT_REFINEMENT_ACTIONS), 'düzenleme eylemi');
  const names = Object.values(REFINE_ACTION_ICONS).map(([name, tone]) => {
    assert.equal(typeof Icons[name], 'function', name);
    assert.ok(['blue', 'teal', 'amber', 'violet'].includes(tone), tone);
    return name;
  });
  assert.equal(new Set(names).size, names.length);
});
