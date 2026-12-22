import assert from 'node:assert/strict';
import test from 'node:test';
import { CLIENT_STATE, mountComponent } from './helpers/clientComponentHarness.mjs';
import { readWelcomeState, completeWelcome } from '../src/components/shell/welcomeState.js';
import { dailyBriefDue, markDailyBriefShown, buildDailyBrief } from '../src/features/daily-brief/dailyBrief.js';
import { taskTargetWindow, taskMatchesDateRange } from '../src/features/shared/dateRangeFilter.js';
import { homeTeamIds } from '../src/features/dashboard/homeFocus.js';
import { dailyLoad, horizonFrame, projectRows } from '../src/features/dashboard/horizon.js';
import { selectDashboardWorkload } from '../src/features/dashboard/workloadProjection.js';
import { mergeTweakPreferences, TWEAK_DEFAULTS } from '../src/lib/tweaks-defaults.js';
import { newTaskProjectId } from '../src/features/task-detail/newTaskProject.js';
import { memoryStorage } from './helpers/actualStack.mjs';

const { useNewTask } = await import('../src/features/task-detail/useNewTask.jsx');
const today = new Date(2026, 8, 18);
const people = ['A', 'B', 'A'].map((department, index) => ({
  id: String(index), name: 'Kişi ' + index, organization: { directorate: 'Merkez', department, unit: 'Test' }
}));

test('depolama erişimi ilk okumada veya sonradan engellenince kabuk açılır ve yazma güvenle biter', (t) => {
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  t.after(() => { if (prior) Object.defineProperty(globalThis, 'localStorage', prior); else delete globalThis.localStorage; });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: memoryStorage() });
  assert.equal(readWelcomeState().open, true);
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('Erişim yok'); } });
  assert.deepEqual(readWelcomeState(), { returning: false, open: false });
  assert.equal(dailyBriefDue('2026-09-18'), false);
  assert.doesNotThrow(() => { completeWelcome(); markDailyBriefShown('2026-09-18'); });
});

test('eski hareket tercihi yalnız yeni tercih eksikse taşınır', () => {
  for (const value of [true, false]) {
    assert.equal(mergeTweakPreferences(TWEAK_DEFAULTS, { reduceMotion: value }).animations, !value);
    assert.equal(mergeTweakPreferences(TWEAK_DEFAULTS, { reduceMotion: value, animations: value }).animations, value);
  }
});

test('ilk görev proje hatası ve taslak reddinden sonra tek proje ile yeniden açılır', async (t) => {
  let attempts = 0;
  const drafts = [];
  globalThis[CLIENT_STATE] = { people, projects: [], canCreateProjects: true, actions: {
    addProject: async () => ++attempts === 1 ? { ok: false } : { ok: true, value: { id: 'p' } },
    beginTaskDraft: async (input) => { drafts.push(input); return { ok: drafts.length === 2 }; }
  } };
  t.after(() => { delete globalThis[CLIENT_STATE]; });
  const hook = mountComponent(useNewTask);
  assert.equal((await hook.output.open({ task: 'İlk iş' })).pending, true);
  const create = () => hook.render().projectDialog.props.onCreate({ name: 'Tek proje' });
  assert.equal((await create()).ok, false);
  assert.equal((await create()).ok, false);
  assert.equal(hook.render().projectDialog.props.projectCreated, true);
  assert.equal((await create()).ok, true);
  assert.equal(attempts, 2);
  assert.deepEqual(drafts, Array(2).fill({ task: 'İlk iş', projectId: 'p' }));
});

test('taslak tuşları kapsamı yeniden okumaz, personel ve yetki değişikliği hemen uygulanır', (t) => {
  let reads = 0;
  const scoped = [{ id: 'p', get accessLevel() { reads++; return 'ASSIGNMENT'; } }];
  const state = { people, projects: [], assignableProjects: scoped, assignmentScopeSicils: ['8'], actions: {} };
  globalThis[CLIENT_STATE] = state;
  t.after(() => { delete globalThis[CLIENT_STATE]; });
  const hook = mountComponent(useNewTask);
  assert.equal(hook.output.available, false);
  const initial = reads;
  globalThis[CLIENT_STATE] = { ...state, taskCreationDraft: { task: { task: 'Başlık' } } };
  assert.equal(hook.render().available, false);
  assert.equal(reads, initial);
  globalThis[CLIENT_STATE] = { ...state, assignmentScopeSicils: ['1'] };
  assert.equal(hook.render().available, true);
  globalThis[CLIENT_STATE] = { ...globalThis[CLIENT_STATE], people: [] };
  assert.equal(hook.render().available, false);
});

test('portföyde etkin proje öne alınır, açık seçim korunur', () => {
  const projects = [{ id: 'kapalı', projectTypeCode: 'KP' }, { id: 'etkin' }];
  assert.equal(newTaskProjectId(projects), 'etkin');
  assert.equal(newTaskProjectId(projects, { workspaceProjectId: 'kapalı' }), 'kapalı');
});

test('birim yolu ve paylaşılan görevde kişi kapsamı sıralamadan önce uygulanır', () => {
  const team = homeTeamIds({ people, currentUser: people[0] });
  assert.deepEqual([...team], ['0', '2']);
  const tasks = [[1, 2], [1, 0], [0]].map((ids) => ({ assigneeIds: ids.map(String), sorumlu: ids.map((id) => people[id].name) }));
  const rows = selectDashboardWorkload(tasks, people, today, 2, team);
  assert.deepEqual(rows.map((row) => [row.name, row.total, row.share]), [['Kişi 0', 2, 1], ['Kişi 2', 1, 0.5]]);
});

test('termin aralığı geçersiz ve eksik tarihi dışlar, plan günü işareti terminden bağımsızdır', () => {
  const range = { start: '2026-09-10', end: '2026-09-30' };
  for (const targetFinish of [null, '', '2026-09-31']) {
    const task = { milestone: true, plannedStart: '2026-09-14', targetFinish };
    assert.equal(taskMatchesDateRange(task, range, taskTargetWindow), false);
    assert.equal(taskMatchesDateRange(task, null, taskTargetWindow), true);
    assert.deepEqual(projectRows([task], today)[0].milestones, [task]);
  }
});

test('proje takvimi cuma tatilini ve cumartesi mesaisini, görev takvimi geçersiz kılmayı uygular', () => {
  const projects = [{ id: 'p', calendarId: 'özel' }];
  const calendars = [{ id: 'özel', workingDays: [5, 6], holidays: [{ date: '2026-09-18', name: 'Tatil' }] },
    { id: 'normal', workingDays: [5], holidays: [] }];
  const task = { projectId: 'p', plannedStart: '2026-09-18', plannedFinish: '2026-09-19' };
  const load = (item) => dailyLoad([item], horizonFrame(today), projects, calendars).slice(11, 13);
  assert.deepEqual(load(task), [0, 1]);
  assert.deepEqual(load({ ...task, calendarId: 'normal' }), [1, 0]);
});

test('günlük im veri kaynağına özeldir ve karar satırı hafta sonunu içeren özette yer ayırır', () => {
  const storage = memoryStorage();
  markDailyBriefShown('2026-09-18', storage, 'demo');
  assert.equal(dailyBriefDue('2026-09-18', storage, 'actual'), true);
  assert.equal(dailyBriefDue('2026-09-18', storage, 'demo'), false);
  const tasks = [18, 18, 18, 18, 18, 19, 20].map((day, id) => ({ id, targetFinish: '2026-09-' + day, assigneeIds: ['0'] }));
  const brief = buildDailyBrief({ tasks, today, currentUserId: '0', pendingDecisions: 3 });
  assert.equal(brief.first.length, 4);
  assert.deepEqual(brief.week.slice(4).map(({ count }) => count), [5, 1, 1]);
});
