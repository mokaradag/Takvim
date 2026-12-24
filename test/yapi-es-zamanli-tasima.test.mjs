/**
 * Yapı taşımaları gerçek yazma yolundan geçer: istemci niyeti, kalıcılık kuyruğu,
 * rota, yetki, sürüm denetimi ve işlem. SQL Server bellek içi ikizdir; kilitleme
 * davranışı burada sınanmaz.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { createApiRepository } from '../src/data/api/createApiRepository.js';
import { validateWbsStructure } from '../src/domain/validation/wbsValidation.js';
import { appStateReducer } from '../src/state/appState.js';
import { createStateMutationOrchestrator } from '../src/state/persistence.js';
import { DEFAULT_CALENDAR_ID, corporateSeed, createActualStack, memoryStorage } from './helpers/actualStack.mjs';

const PROJECT = 'AAAAAAAA-1111-4111-8111-000000000001';
const guid = (at) => `BBBBBBBB-2222-4222-8222-${String(at).padStart(12, '0')}`;
const TASK = 'CCCCCCCC-3333-4333-8333-000000000001';

/** `tree`: `[ad, üst düğümün adı]`; ilk satır köktür. */
async function openTree(tree, { seed = {}, ...options } = {}) {
  const ids = new Map(tree.map(([name], at) => [name, guid(at)]));
  const base = corporateSeed();
  const stack = await createActualStack({
    ...base,
    projects: [{ ProjectId: PROJECT, SourceType: 'MANUAL', ProjectCode: 'YAPI-1', ProjectName: 'Yapı projesi', LeadSicil: 900001, CreatedBySicil: 900001, ColorToken: 'blue', CalendarId: DEFAULT_CALENDAR_ID }],
    wbs: tree.map(([name, parent], at) => ({ WbsId: ids.get(name), ProjectId: PROJECT, ParentWbsId: parent ? ids.get(parent) : null, Code: `K${at}`, Name: name, SortOrder: tree.slice(0, at).filter((row) => row[1] === parent).length + 1, SourceType: 'MANUAL' })),
    ...seed
  }, options);
  /** Verisini şimdi okumuş ikinci oturum; sonraki değişiklikleri görmez. */
  const session = () => {
    let state = stack.state;
    const persistence = createStateMutationOrchestrator({
      repository: createApiRepository({ aliasStorage: memoryStorage() }),
      getState: () => state,
      applyStateAction: (action) => { state = appStateReducer(state, action); return state; }
    });
    const find = (name) => state.wbs.find((node) => node.name === name);
    return {
      move(name, parentName, index) {
        const node = find(name);
        const parentIds = [...new Set([node.parentId, find(parentName).id])];
        const nodes = state.wbs.filter((item) => item.id === node.id || parentIds.includes(item.id) || parentIds.includes(item.parentId));
        return persistence.mutate('wbs/move', { type: 'wbs/move', id: node.id, parentId: find(parentName).id, index }, { intent: { nodes, parentIds } });
      },
      moveTask: (name) => persistence.mutate('task/move-wbs', { type: 'task/move-wbs', id: state.tasks[0].id, wbsId: find(name).id }, { intent: { tasks: [state.tasks[0]], nodes: [find(name)] } })
    };
  };
  const childrenOf = async (name) => {
    await stack.reload();
    const { wbs } = stack.state;
    const parent = wbs.find((node) => node.name === name);
    return wbs.filter((node) => node.parentId === parent.id).sort((a, b) => a.sortOrder - b.sortOrder).map((node) => node.name);
  };
  return { stack, session, childrenOf };
}
const BRANCHES = [['Kök'], ['P', 'Kök'], ['Q', 'Kök'], ['R', 'Kök'], ['X', 'P'], ['A', 'Q'], ['B', 'Q'], ['C', 'Q']];

test('iki oturumun komşu taşımaları geçerli ağaç bırakır; hiçbir yazma kaybolmaz', async () => {
  const { stack, session, childrenOf } = await openTree(BRANCHES);
  try {
    const [first, second] = [session(), session()];
    assert.equal((await first.move('B', 'R', 0)).ok, true);
    const late = await second.move('X', 'Q', 2);
    assert.equal(late.ok, true, late.error?.message);
    assert.deepEqual(await childrenOf('R'), ['B'], 'ilk oturumun taşıması yerindedir');
    assert.deepEqual(await childrenOf('Q'), ['A', 'X', 'C']);
    assert.deepEqual(await childrenOf('P'), []);
    assert.ok(BRANCHES.every(([name]) => stack.state.wbs.some((node) => node.name === name)), 'hiçbir düğüm kaybolmaz');
    assert.deepEqual(validateWbsStructure(stack.state.wbs), []);
  } finally { await stack.dispose(); }
});

test('eski sürümle taşınan düğüm ve karşılıklı taşımanın döngüsü reddedilir', async () => {
  const { stack, session, childrenOf } = await openTree(BRANCHES);
  try {
    const [first, second, third] = [session(), session(), session()];
    assert.equal((await first.move('P', 'Q', 0)).ok, true);
    const stale = await second.move('P', 'R', 0);
    assert.equal(stale.error?.code, 'CONFLICT');
    const loop = await third.move('Q', 'P', 0);
    assert.equal(loop.ok, false);
    assert.deepEqual(await childrenOf('Q'), ['P', 'A', 'B', 'C']);
    assert.deepEqual(validateWbsStructure(stack.state.wbs), []);
  } finally { await stack.dispose(); }
});

test('binden çok kardeşi olan dalda komşu sıra değişikliği kaydedilir', async () => {
  const tree = [['Kök'], ...Array.from({ length: 1100 }, (_, at) => [`D${at}`, 'Kök'])];
  const { stack, session, childrenOf } = await openTree(tree);
  try {
    const result = await session().move('D1', 'Kök', 0);
    assert.equal(result.ok, true, result.error?.message);
    assert.deepEqual((await childrenOf('Kök')).slice(0, 3), ['D1', 'D0', 'D2']);
  } finally { await stack.dispose(); }
});

test('projede tam yetkisi olmayan oluşturan kendi görevini görünür düğüme taşır, düğümü taşıyamaz', async () => {
  const seed = {
    systemAdminSicils: [],
    projects: [{ ProjectId: PROJECT, SourceType: 'MANUAL', ProjectCode: 'YAPI-1', ProjectName: 'Yapı projesi', LeadSicil: 900010, CreatedBySicil: 900010, ColorToken: 'blue', CalendarId: DEFAULT_CALENDAR_ID }],
    tasks: [{ TaskId: TASK, ProjectId: PROJECT, WbsId: guid(5), Title: 'Oluşturanın görevi', StatusCode: 'todo', Priority: 'medium', ProgressPercent: 0, PlannedStart: '2026-07-06', PlannedFinish: '2026-07-10', CalendarId: DEFAULT_CALENDAR_ID, CreatedBySicil: 900001 }],
    taskAssignees: [{ TaskId: TASK, Sicil: 900001, AssignmentOrder: 0 }]
  };
  const { stack, session } = await openTree(BRANCHES, { seed });
  try {
    assert.equal(stack.state.projects.find((item) => item.code === 'YAPI-1').accessLevel, 'PARTIAL');
    const moved = await session().moveTask('Q');
    assert.equal(moved.ok, true, moved.error?.message);
    assert.equal(stack.db.tasks[0].WbsId.toUpperCase(), guid(2));
    const own = stack.state.wbs.find((node) => node.name === 'A');
    await assert.rejects(stack.repository.commitChanges({ wbsUpserts: [{ ...own, name: 'Yetkisiz' }] }), (error) => error.code === 'FORBIDDEN');
  } finally { await stack.dispose(); }
});
