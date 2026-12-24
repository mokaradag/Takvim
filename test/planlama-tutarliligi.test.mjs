import assert from 'node:assert/strict';
import test from 'node:test';
import { AppRepositoryError } from '../src/data/contracts/appRepository.js';
import { createMockRepository } from '../src/data/mock/createMockRepository.js';
import { buildWbsTree, selectWbsRollupIndex } from '../src/domain/selectors/wbsSelectors.js';
import { dateRange, planTotals } from '../src/features/gantt/ganttFigures.js';
import { planConsequences, workingDays } from '../src/features/gantt/ganttPlanChange.js';
import { ganttOutline, ganttRows } from '../src/features/gantt/ganttRows.js';
import { buildLanes, flowStage } from '../src/features/kanban/kanbanStages.js';
import { personLoad } from '../src/features/team/teamLoad.js';
import { treeRows } from '../src/features/wbs/wbsTree.js';
import { revealRow } from '../src/hooks/useVisibleWindow.js';
import { appStateReducer, createInitialState } from '../src/state/appState.js';
import { createStateMutationOrchestrator } from '../src/state/persistence.js';
import { checkPlanningIntent, sameRecords } from '../src/state/planningIntent.js';

async function setup(commit) {
  const store = createMockRepository();
  let state = createInitialState(await store.loadSnapshot());
  const task = state.tasks.find((item) => item.id === 't1');
  const action = { type: 'task/move-wbs', id: task.id, wbsId: 'wbs-p-web-frontend' };
  const intent = { tasks: [task], nodes: state.wbs.filter((node) => [task.wbsId, action.wbsId].includes(node.id)) };
  let writes = 0;
  const queue = createStateMutationOrchestrator({
    repository: { async commitChanges(changes, options) {
      writes += 1;
      assert.equal('intent' in options, false);
      const saved = await store.commitChanges(changes);
      return commit ? commit(saved) : saved;
    } },
    getState: () => state,
    applyStateAction(update) { state = appStateReducer(state, update); return state; }
  });
  return { send: () => queue.mutate(action.type, action, { intent }), read: () => state, writes: () => writes, store, action, intent };
}

test('kuyruktaki ikinci taşıma ilk kaydın sürümünü devralamaz ve geri alma aynı değere dönen kayda uygulanmaz', async () => {
  const { send, writes, read } = await setup();
  const [first, next] = await Promise.all([send(), send()]);
  assert.equal(first.ok, true);
  assert.equal(next.error.code, 'CONFLICT');
  assert.equal(writes(), 1);
  assert.equal(sameRecords(first.confirmed.tasks, read().tasks), true);
  const [task] = first.confirmed.tasks;
  assert.equal(sameRecords([task], [{ ...task }]), false);
  assert.equal(sameRecords([{ ...task, version: 'iki' }], [{ ...task, version: 'dört' }]), false);
});

test('yanıt kaybı ve eksik onayda yazma yinelenmez, başarı veya geri alma üretilmez', async () => {
  for (const answer of [() => ({}), () => { throw new AppRepositoryError({ code: 'DATABASE_UNAVAILABLE' }); }]) {
    const { send, store, action, writes, read } = await setup(answer);
    const result = await send();
    assert.equal(result.ok, false);
    assert.equal(result.uncertain, true);
    assert.equal(result.confirmed, undefined);
    assert.equal(writes(), 1);
    assert.equal((await store.loadSnapshot()).tasks.find((item) => item.id === action.id).wbsId, action.wbsId);
    assert.notEqual(read().tasks.find((item) => item.id === action.id).wbsId, action.wbsId);
  }
});

test('eksilen düğüm, değişen yetki veya tek bir eski görev bütün taşıma isteğini durdurur', async () => {
  const { read, action, intent } = await setup();
  const state = read();
  assert.equal(checkPlanningIntent(state, action, intent), null);
  assert.equal(checkPlanningIntent({ ...state, wbs: [] }, action, intent).error.code, 'CONFLICT');
  const projects = state.projects.map((project) => ({ ...project, accessLevel: 'PARTIAL' }));
  assert.equal(checkPlanningIntent({ ...state, projects }, action, intent).ok, false);
  const batch = { ...intent, tasks: [...intent.tasks, { ...state.tasks[1] }] };
  assert.equal(checkPlanningIntent(state, { ...action, type: 'task/bulk-move-wbs' }, batch).error.code, 'CONFLICT');
});

test('onaydan sonra aynı konuma eklenen kardeş veya başka dala giden düğüm sıra niyetini geçersiz kılar', () => {
  const nodes = [{ id: 'a', parentId: 'p', version: '1' }, { id: 'b', parentId: 'p', version: '1' }, { id: 'p', version: '1' }];
  const intent = { nodes, parentIds: ['p'] };
  const action = { type: 'wbs/move', id: 'a', parentId: 'p', index: 1 };
  const wbsWithTarget = [...nodes, { id: 'yeni', version: '1' }];
  assert.equal(checkPlanningIntent({ wbs: wbsWithTarget }, { ...action, parentId: 'yeni' }, { nodes, parentIds: ['p', 'yeni'] }).error.code, 'CONFLICT');
  for (const wbs of [[...nodes, { id: 'c', parentId: 'p' }], [nodes[0], { ...nodes[1], parentId: 'q', version: '2' }, nodes[2]]]) {
    assert.equal(checkPlanningIntent({ wbs }, action, intent).error.code, 'CONFLICT');
  }
});

test('kritik yol belirsizliği, farklı takvimler ve iş günü alt sınırı korunur', () => {
  const tasks = ['a', 'b'].map((id) => ({ id, status: 'todo', plannedStart: '2026-01-03', plannedFinish: '2026-01-04' }));
  const snapshots = new Map(tasks.map((task) => [task.id, task]));
  const context = { snapshots, calendarOf: (task) => task.id, todayKey: '2026-01-02' };
  const totals = planTotals(tasks, context);
  assert.equal(totals.incomplete, true);
  assert.equal(totals.variance, 'Farklı takvimler');
  assert.deepEqual(planTotals([...tasks].reverse(), context), totals);
  assert.equal(planTotals(tasks, { ...context, schedules: { a: { isCritical: false }, b: { isCritical: false } } }).incomplete, false);
  assert.equal(workingDays(tasks[0].plannedStart, tasks[0].plannedFinish), 1);
  assert.equal(workingDays(null, tasks[0].plannedFinish), null);
  assert.equal(dateRange(null, null), '—');
  const task = { ...tasks[0], targetFinish: '2026-01-04', deps: ['görünmeyen'] };
  const result = planConsequences(task, { plannedFinish: '2026-01-04T12:00:00' }, { taskById: new Map(), successors: new Map() });
  assert.equal(result.pastDue, false);
  assert.equal(result.unknown, true);
  assert.deepEqual(result.predecessors, []);
});

test('akış başlama gecikmesini ve görünmeyen öncülü gözetir, bitiş ilişkisini başlama engeli saymaz', () => {
  const before = { id: 'a', status: 'done', actualFinish: '2026-01-02' };
  const byId = new Map([['a', before]]);
  const stage = (type, day, map = byId) => flowStage({ deps: [{ predecessorId: 'a', type, lagDays: 2 }] }, map, day);
  assert.equal(stage('FS', '2026-01-05'), 'bekliyor');
  assert.equal(stage('FS', '2026-01-09'), 'hazir');
  assert.equal(stage('FS', '2026-01-09', new Map()), 'bekliyor');
  for (const type of ['FF', 'SF']) assert.equal(stage(type, '2026-01-05'), 'hazir');
  const lanes = buildLanes([{ assigneeCount: 1 }, { assigneeCount: 0 }], 'kisi', { people: new Map() });
  assert.equal(lanes.length, 2);
});

test('döngü işareti korunurken iki ağaçta da aynı düğüm ve görev bir kez görünür', () => {
  const nodes = [{ id: 'a', parentId: 'b' }, { id: 'b', parentId: 'a' }];
  const tasks = [{ id: 't', wbsId: 'a' }];
  const tree = buildWbsTree(nodes);
  assert.equal(tree[0].children[0].children[0].cycle, true);
  assert.equal(treeRows(tree, { expanded: new Set(['a', 'b']) }).length, 2);
  const rollups = selectWbsRollupIndex(nodes, tasks);
  assert.equal(rollups.get('a').taskCount, 1);
  const { rows } = ganttRows(ganttOutline({ grouping: 'yapi', tasks, tree, rollups }));
  assert.equal(rows.length, 3);
  assert.equal(new Set(rows.map((row) => row.id)).size, 3);
});

test('dar yükseklikte üst satır payı hedefi itmez ve sıfır pay en az kaydırmayı sürdürür', () => {
  const pane = { clientHeight: 100, scrollTop: 0 };
  revealRow(pane, { index: 10, height: 40, head: 40, lead: 4 });
  assert.equal(pane.scrollTop, 380);
  pane.clientHeight = 300;
  revealRow(pane, { index: 18, height: 40, head: 40 });
  assert.equal(pane.scrollTop, 500);
});

test('projenin yük payı haftalık toplamın tepe yaptığı güne bağlanır', () => {
  const tasks = [0, 0, 1, 1, 1].map((day, index) => ({ day, projectId: index < 2 ? 'a' : 'b' }));
  const load = personLoad(tasks, { days: 7, weeks: [{ index: 0 }] }, (task) => [task.day], '2026-01-05');
  const { peak, peakDay } = load.weeks[0];
  assert.equal(peak, 3);
  assert.equal(load.daily[peakDay].filter((task) => task.projectId === 'a').length, 0);
});
