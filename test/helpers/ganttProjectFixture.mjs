import { mountDom } from './clientDomHarness.mjs';
import { ganttScreen } from './ganttBoardHarness.mjs';
import { buildPortfolioSchedule } from '../../src/state/selectors/scheduleSelectors.js';

export const PROJECT = Object.freeze({ id: 'p1', code: 'AV', name: 'Aviyonik', accessLevel: 'FULL' });
export const NODES = Object.freeze([
  { id: 'donanim', projectId: 'p1', parentId: null, code: '1', name: 'Donanım', sortOrder: 1 },
  { id: 'yazilim', projectId: 'p1', parentId: null, code: '2', name: 'Yazılım', sortOrder: 2 }
]);
const PEOPLE = Object.freeze([{ id: '1001', employeeNo: '1001', name: 'Ayşe Ak' }, { id: '1002', employeeNo: '1002', name: 'Bora Bir' }]);

const task = (id, name, fields) => ({
  id, task: name, projectId: 'p1', proje: 'Aviyonik', projectCode: 'AV', status: 'todo', progress: 0, priority: 'medium', version: `s-${id}`,
  assigneeIds: ['1001'], sorumlu: ['Ayşe Ak'], deps: [], ...fields
});

/** Çizim → üretim kritik zincirdir; sürücü bağımsızdır ve bolluğu vardır. 6 Temmuz 2026 pazartesidir. */
export const TASKS = Object.freeze([
  task('cizim', 'Kart çizimi', { wbsId: 'donanim', plannedStart: '2026-07-06', plannedFinish: '2026-07-10', plannedDurationDays: 5, targetFinish: '2026-07-13' }),
  task('uretim', 'Kart üretimi', { wbsId: 'donanim', plannedStart: '2026-07-13', plannedFinish: '2026-07-17', plannedDurationDays: 5, targetFinish: '2026-07-24', deps: [{ predecessorId: 'cizim', type: 'FS', lagDays: 0 }] }),
  task('surucu', 'Sürücü', { wbsId: 'yazilim', plannedStart: '2026-07-14', plannedFinish: '2026-07-15', plannedDurationDays: 2, targetFinish: '2026-07-20', assigneeIds: ['1002'], sorumlu: ['Bora Bir'] })
]);

const ADMIN = Object.freeze({ id: '9001', employeeNo: '9001', role: 'admin', accessLevel: 'ADMIN' });

/**
 * Gantt'ı tek projeyle açar.
 * @returns `calls`: çağrılan eylemler, sırasıyla `[ad, ...girdiler]`; `state`: değiştirilip `view.render()` ile yenilenebilir durum
 */
export function openGantt(t, {
  tasks = TASKS, wbs = [], project = PROJECT, currentUser = ADMIN, dataMode = 'demo', layout = 'cizelge', table = '', compact = false, answers = {}, extra = {}
} = {}) {
  const calls = [];
  const responses = new Map(Object.entries(answers));
  const action = (name) => (...input) => {
    calls.push([name, ...input]);
    const answer = responses.get(name);
    return answer ? answer(...input) : Promise.resolve({ ok: true });
  };
  const projects = [project];
  const state = {
    tasks, projects, wbs, people: PEOPLE, calendars: [], baselines: [], taskBaselineSnapshots: [], assignableProjects: [], assignmentScopeSicils: [],
    currentUser, session: { dataMode }, selectedTask: null,
    workspace: { mode: 'project', selectedProjectId: 'p1', activeProjectId: 'p1', tasks, projects, wbs, people: PEOPLE },
    schedule: buildPortfolioSchedule({ tasks, projects }),
    actions: { openTask: action('openTask'), saveTaskEdits: action('saveTaskEdits'), moveTaskToWbs: action('moveTaskToWbs'), submitScheduleChange: action('submitScheduleChange') },
    ...extra
  };
  const view = mountDom(ganttScreen({ view: layout, table, people: PEOPLE, compact }), {}, state);
  let mounted = true;
  const unmount = () => { if (mounted) { mounted = false; view.unmount(); } };
  t.after(unmount);
  return { view: { ...view, unmount }, host: view.host, state, calls };
}
