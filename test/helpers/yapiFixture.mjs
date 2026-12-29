import React from 'react';
import { mountDom } from './clientDomHarness.mjs';
import { buildPortfolioSchedule } from '../../src/state/selectors/scheduleSelectors.js';

const { WbsView } = await import('../../src/features/wbs/WbsView.jsx');

export const PROJECT = Object.freeze({ id: 'p1', code: 'AV', name: 'Aviyonik', accessLevel: 'FULL' });

const node = (id, parentId, code, name, sortOrder, fields) => ({ id, projectId: 'p1', parentId, code, name, sortOrder, version: `s-${id}`, ...fields });
/** Kök → Donanım (Kart, Kablaj), Yazılım (Sürücü), Boş paket. */
export const NODES = Object.freeze([
  node('kok', null, '1', 'Aviyonik', 1),
  node('donanim', 'kok', '1.1', 'Donanım', 1),
  node('kart', 'donanim', '1.1.1', 'Kart', 1),
  node('kablaj', 'donanim', '1.1.2', 'Kablaj', 2),
  node('yazilim', 'kok', '1.2', 'Yazılım', 2),
  node('surucu', 'yazilim', '1.2.1', 'Sürücü', 1),
  node('bos', 'kok', '1.3', 'Boş paket', 3)
]);

const task = (id, name, fields) => ({
  id, task: name, projectId: 'p1', proje: 'Aviyonik', projectCode: 'AV', status: 'todo', progress: 0, priority: 'medium', version: `s-${id}`,
  assigneeIds: ['1001'], sorumlu: ['Ayşe Ak'], deps: [], plannedDurationDays: 5, ...fields
});
export const TASKS = Object.freeze([
  task('cizim', 'Kart çizimi', { wbsId: 'kart', plannedStart: '2020-07-06', plannedFinish: '2020-07-10', targetFinish: '2020-07-13' }),
  task('uretim', 'Kart üretimi', { wbsId: 'kart', status: 'done', progress: 100, actualStart: '2020-07-13', actualFinish: '2020-07-17', plannedStart: '2020-07-13', plannedFinish: '2020-07-17' }),
  task('kod', 'Sürücü kodu', { wbsId: 'surucu', plannedStart: '2020-07-14', plannedFinish: '2020-07-20' })
]);

const ADMIN = Object.freeze({ id: '9001', employeeNo: '9001', role: 'admin', accessLevel: 'ADMIN' });

/**
 * Proje Yapısı'nı tek projeyle açar.
 * @returns `calls`: çağrılan eylemler, sırasıyla `[ad, ...girdiler]`; `state`: değiştirilip `view.render()` ile yenilenebilir durum
 */
export function openStructure(t, { tasks = TASKS, wbs = NODES, project = PROJECT, currentUser = ADMIN, dataMode = 'demo', layout = 'cizelge', answers = {}, extra = {} } = {}) {
  const calls = [];
  const responses = new Map(Object.entries(answers));
  const action = (name) => (...input) => {
    calls.push([name, ...input]);
    const answer = responses.get(name);
    return answer ? answer(...input) : Promise.resolve({ ok: true });
  };
  const projects = [project];
  const state = {
    tasks, projects, wbs, people: [], calendars: [], baselines: [], taskBaselineSnapshots: [], currentUser, session: { dataMode }, selectedTask: null,
    workspace: { mode: 'project', selectedProjectId: project.id, activeProjectId: project.id, selectedProject: project, tasks, projects, wbs, people: [] },
    schedule: buildPortfolioSchedule({ tasks, projects }),
    actions: Object.fromEntries(['openTask', 'reloadData', 'addWbsChild', 'renameWbs', 'reparentWbs', 'moveWbsNode', 'deleteWbs', 'moveTasksToWbs'].map((name) => [name, action(name)])),
    ...extra
  };
  function Screen() {
    const [view, setView] = React.useState(layout);
    return React.createElement(WbsView, { view, onViewChange: setView });
  }
  const view = mountDom(Screen, {}, state);
  let mounted = true;
  const unmount = () => { if (mounted) { mounted = false; view.unmount(); } };
  t.after(unmount);
  return { view: { ...view, unmount }, host: view.host, state, calls };
}

/** Ağacın değerini değiştirip sayfayı yeniler; başka bir oturumun kaydı gibi. */
export function changeTree({ state, view }, wbs) {
  state.wbs = wbs;
  state.workspace = { ...state.workspace, wbs };
  view.render();
}
