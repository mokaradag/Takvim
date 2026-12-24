import assert from 'node:assert/strict';
import test from 'node:test';
import { act } from 'react';
import { button, click, mountDom } from './helpers/clientDomHarness.mjs';
import { createActualStack, DEFAULT_CALENDAR_ID } from './helpers/actualStack.mjs';
import { createMockRepository } from '../src/data/mock/createMockRepository.js';
import { normalizeTaskLifecycle } from '../src/domain/taskLifecycle.js';
import { taskProgressValue } from '../src/features/tasks/taskDisplayValues.js';
import { appStateReducer, createInitialState, prepareTaskLifecycleIntent } from '../src/state/appState.js';
import { createStateMutationOrchestrator } from '../src/state/persistence.js';
import { commitTaskEditorEdits } from '../src/state/taskEditorCommit.js';

const { TaskDetailOverlay } = await import('../src/features/task-detail/TaskDetailOverlay.jsx');

const DAY = '2026-12-16';
const FROM = [['done', 100], ['in_progress', 75], ['in_progress', 25], ['in_progress', 0]];
const actuals = (status) => ({ actualStart: '2026-12-01', actualFinish: status === 'done' ? '2026-12-10' : null });

/* ── Ortak alan kuralı ───────────────────────────────────────── */

for (const [status, progress] of FROM) {
  test(`${status} %${progress} durumundan Yapılacak'a dönen iş %0 olur`, () => {
    const before = { status, progress, ...actuals(status) };
    const expected = { status: 'todo', progress: 0, actualStart: null, actualFinish: null };
    const apply = (task, patch) => ({ ...task, ...normalizeTaskLifecycle(task, { ...patch, resetActualDates: true }, DAY), resetActualDates: undefined });
    assert.deepEqual(apply(before, { status: 'todo' }), { ...expected, resetActualDates: undefined });
    assert.deepEqual(apply(before, { ...before, status: 'todo' }), { ...expected, resetActualDates: undefined }, 'eski ilerlemeyi taşıyan tam satır da sıfırlanır');
    const undated = { ...before, actualStart: null, actualFinish: null };
    assert.equal(normalizeTaskLifecycle(undated, { status: 'todo' }, DAY).progress, 0, 'gerçekleşen tarihi olmayan iş onay istemeden sıfırlanır');
  });
}

test('öbür geçişler ve ilgisiz düzenlemeler ilerlemeyi değiştirmez', () => {
  const waiting = { status: 'todo', progress: 40, actualStart: null, actualFinish: null };
  assert.equal({ ...waiting, ...normalizeTaskLifecycle(waiting, { status: 'in_progress' }, DAY) }.progress, 40);
  assert.deepEqual(normalizeTaskLifecycle(waiting, { task: 'Yeni ad' }, DAY), { task: 'Yeni ad' }, 'kayıtlı eski ilerleme kendiliğinden yeniden yazılmaz');
  assert.equal({ ...waiting, ...normalizeTaskLifecycle(waiting, { status: 'todo', task: 'Yeni ad' }, DAY) }.progress, 40);
  const done = { status: 'done', progress: 100, ...actuals('done') };
  assert.equal({ ...done, ...normalizeTaskLifecycle(done, { status: 'in_progress' }, DAY) }.progress, 100);
});

/* ── Demo deposu ─────────────────────────────────────────────── */

async function demo() {
  const repository = createMockRepository();
  let state = createInitialState(await repository.loadSnapshot());
  const persistence = createStateMutationOrchestrator({
    repository, getState: () => state, applyStateAction: (action) => { state = appStateReducer(state, action); }
  });
  const read = async (id) => (await repository.loadSnapshot()).tasks.find((task) => task.id === id);
  return { persistence, read, get state() { return state; } };
}

for (const path of ['pano', 'düzenleyici']) {
  test(`Demo verisinde ${path} yolu ekranda ve kayıtta aynı sonucu verir`, async () => {
    const app = await demo();
    const task = app.state.tasks.find((item) => item.status === 'in_progress' && item.progress > 0 && !item.milestone);
    assert.ok(task, 'ilerlemiş bir örnek görev bulunmalıdır');
    const patch = prepareTaskLifecycleIntent(app.state, task.id, { status: 'todo' }, () => true);
    const pending = path === 'pano'
      ? app.persistence.updateTask(task.id, patch)
      : commitTaskEditorEdits(app.persistence, () => app.state, [{ id: task.id, version: task.version, patch }]);
    if (path === 'pano') await app.persistence.flushTaskUpdates([task.id]);
    const result = await pending;
    assert.equal(result.ok, true, result.error?.message);
    for (const saved of [app.state.tasks.find((item) => item.id === task.id), await app.read(task.id)]) {
      assert.deepEqual([saved.status, saved.progress, saved.actualStart ?? null, saved.actualFinish ?? null], ['todo', 0, null, null]);
      assert.equal(taskProgressValue(saved), 0);
    }
  });
}

/* ── Gerçek Sistem kayıt sınırı ──────────────────────────────── */

const projectId = '11111111-1111-4111-8111-777777777777';
const wbsId = '22222222-2222-4222-8222-777777777777';
const taskId = '33333333-3333-4333-8333-777777777777';
const actor = 950012;
const seed = (status, progress, dates) => ({
  calendars: [{ CalendarId: DEFAULT_CALENDAR_ID, Name: 'Takvim', TimeZone: 'Europe/Istanbul', IsDefault: 1, IsActive: 1, WorkingDays: [1, 2, 3, 4, 5] }],
  people: [{ Sicil: actor, DisplayName: 'Deneme Kişisi', Username: 'deneme' }],
  projects: [{ ProjectId: projectId, SourceType: 'MANUAL', ProjectCode: 'DRM', ProjectName: 'Durum', LeadSicil: actor, CalendarId: DEFAULT_CALENDAR_ID, IsActive: 1 }],
  wbs: [{ WbsId: wbsId, ProjectId: projectId, ParentWbsId: null, Code: '1', Name: 'Kök' }],
  tasks: [{ TaskId: taskId, ProjectId: projectId, WbsId: wbsId, Title: 'Görev', Status: status, Priority: 'medium', Progress: progress, PlannedStart: '2026-12-01', PlannedFinish: '2026-12-11', ...dates }],
  taskAssignees: [{ TaskId: taskId, Sicil: actor }]
});

for (const [status, progress] of [['done', 100], ['in-progress', 75], ['in-progress', 25], ['in-progress', 0]]) {
  test(`sunucu ${status} %${progress} kaydını her yazma yolunda %0'a döndürür`, async () => {
    const dates = { ActualStart: '2026-12-01', ActualFinish: status === 'done' ? '2026-12-10' : null };
    for (const path of ['pano', 'düzenleyici', 'doğrudan istek']) {
      const stack = await createActualStack(seed(status, progress, dates), { sicil: actor, corporateWbsSource: false });
      try {
        const task = stack.state.tasks[0];
        if (path === 'doğrudan istek') {
          await assert.rejects(stack.repository.commitChanges({ taskUpserts: [{ ...task, status: 'todo' }] }), { code: 'ACTUAL_DATE_RESET_CONFIRMATION_REQUIRED' });
          assert.equal(Number(stack.db.tasks[0].Progress), progress, 'onaylanmayan istek hiçbir şey yazmaz');
          await stack.repository.commitChanges({ taskUpserts: [{ ...task, status: 'todo', resetActualDates: true }] });
        } else {
          const patch = prepareTaskLifecycleIntent(stack.state, taskId, { status: 'todo' }, () => true);
          const pending = path === 'pano'
            ? stack.persistence.updateTask(taskId, patch)
            : commitTaskEditorEdits(stack.persistence, () => stack.state, [{ id: taskId, version: task.version, patch }]);
          if (path === 'pano') await stack.persistence.flushTaskUpdates([taskId]);
          const result = await pending;
          assert.equal(result.ok, true, result.error?.message);
          assert.equal(stack.state.tasks[0].progress, 0, 'ekrandaki değer kayıttan önce de sıfırdır');
          assert.notEqual(stack.state.tasks[0].version, task.version, 'sürüm ilerler');
        }
        const row = stack.db.tasks[0];
        assert.deepEqual([row.Status, Number(row.Progress), row.ActualStart, row.ActualFinish], ['planned', 0, null, null], path);
        await stack.reload();
        assert.deepEqual([stack.state.tasks[0].status, stack.state.tasks[0].progress], ['todo', 0], `${path}: yeniden yükleme`);
      } finally { await stack.dispose(); }
    }
  });
}

/* ── Görev penceresi ─────────────────────────────────────────── */

test('görev penceresi sıfırlanan ilerlemeyi hemen gösterir ve kayda kadar kilitler', async (t) => {
  const task = {
    id: 'a', version: 'v1', task: 'Titreşim testi', projectId: 'p1', proje: 'Aviyonik', wbsId: null, assigneeIds: [], sorumlu: [], status: 'in_progress', progress: 75,
    priority: 'medium', deps: [], plannedStart: '2026-12-01', plannedFinish: '2026-12-11', targetFinish: '2026-12-15', actualStart: null, actualFinish: null
  };
  const saved = [];
  const view = mountDom(TaskDetailOverlay, { planDetailsOpen: true }, {
    selectedTask: task, taskCreationDraft: null, tasks: [task], projects: [{ id: 'p1', code: 'AV', name: 'Aviyonik', accessLevel: 'FULL', tags: [] }], people: [], wbs: [], calendars: [],
    baselines: [], taskBaselineSnapshots: [], scheduleRequests: [], assignableProjects: [], assignmentScopeSicils: [], currentUser: { id: '1', employeeNo: '1', name: 'Ayşe Ak' },
    actions: { saveTaskEdits: async (edits) => { saved.push(...edits); return { ok: true }; }, closeTask: async () => ({ ok: true }) }
  });
  t.after(() => view.unmount());
  // Devam ediyor'a alınan taslak bugünü başlangıç yazar; geri dönüş bu yüzden onay sorar.
  t.mock.method(window, 'confirm', () => true);
  const slider = () => view.host.querySelector('[aria-label="İlerleme"]');
  assert.deepEqual([slider().value, slider().disabled], ['75', false]);
  await act(async () => click(button('Yapılacak', view.host)));
  assert.deepEqual([slider().value, slider().disabled], ['0', true], 'kaydın yazacağı değerle ekrandaki değer ayrışmaz');
  await act(async () => click(button('Devam ediyor', view.host)));
  assert.equal(slider().disabled, false);
  await act(async () => click(button('Yapılacak', view.host)));
  await act(async () => click(button('Kaydet', view.host)));
  assert.deepEqual([saved[0].patch.status, saved[0].patch.progress], ['todo', 0]);
});
