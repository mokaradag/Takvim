/** Ekip sayfası: yük hesabı, üç görünüm, kişi özeti ve hızlı atama. */
import assert from 'node:assert/strict';
import { act } from 'react';
import test from 'node:test';

import { groupByUnit, loadFrame, ownOrgFilter, teamRows, teamUnitId, unownedTasks } from '../src/features/team/teamLoad.js';
import { TEAM_VIEWS, resolveTeamView } from '../src/features/team/teamViews.js';
import { addDays, fmtISO, startOfWeek, today as currentDay } from '../src/scheduling/dates/index.js';
import { button, click, key, mountDom } from './helpers/clientDomHarness.mjs';
import { CLIENT_STATE } from './helpers/clientComponentHarness.mjs';

const { TeamView } = await import('../src/features/team/TeamView.jsx');

const organization = { directorate: 'Yazılım', department: 'Uçuş', unit: 'Aviyonik' };
const PEOPLE = [
  { id: '100', employeeNo: '100', name: 'Ayşe Işık', role: 'Uzman', organization },
  { id: '200', employeeNo: '200', name: 'Bora Demir', role: 'Mühendis', organization },
  { id: '300', employeeNo: '300', name: 'Can Kaya', role: 'Uzman', organization: { ...organization, unit: 'Test' } }
];
const PROJECT = { id: 'p1', code: 'P-1', name: 'Proje', accessLevel: 'FULL' };
const TODAY = new Date(2026, 11, 22);
const task = (id, patch = {}) => ({
  id, version: `v-${id}`, task: `Görev ${id}`, projectId: 'p1', proje: 'Proje', status: 'todo', priority: 'medium', progress: 0,
  deps: [], assigneeIds: ['100'], sorumlu: ['Ayşe Işık'], ...patch
});
const rowsOf = (tasks, people = PEOPLE) => teamRows({ people, tasks, projects: [PROJECT], calendars: [], today: TODAY });

/* ── Yük hesabı ─────────────────────────────────────────── */

test('haftanın yükü aynı iş gününde taşınan en çok açık iştir', () => {
  const [ayse] = rowsOf([
    task('a', { plannedStart: '2026-12-28', plannedFinish: '2026-12-30' }),
    task('b', { plannedStart: '2026-12-30', plannedFinish: '2026-12-31' }),
    task('c', { plannedStart: '2026-12-29', plannedFinish: '2026-12-29', status: 'done' })
  ]);
  assert.deepEqual(ayse.weeks.map((week) => week.peak), [0, 2, 0, 0, 0, 0, 0, 0]);
  assert.equal(ayse.weeks[1].items.length, 2, 'tamamlanan iş yüke girmez');
  assert.equal(ayse.peak, 2);
});

test('hafta sonu yük sayılmaz; planı olmayan iş termin gününde, planı geçen iş ilk iş gününde sayılır', () => {
  const [ayse] = rowsOf([
    task('hafta-sonu', { plannedStart: '2027-01-02', plannedFinish: '2027-01-03' }),
    task('yalnız-termin', { targetFinish: '2027-01-06' }),
    task('geçmiş', { plannedStart: '2026-11-02', plannedFinish: '2026-11-06' }),
    task('tarihsiz')
  ]);
  const carried = ayse.daily.flatMap((items, day) => items.map((item) => [item.id, day]));
  assert.deepEqual(carried, [['geçmiş', 1], ['yalnız-termin', 16]]);
  assert.equal(ayse.open.length, 4, 'tarihsiz iş açık iş sayısında kalır');
});

test('aynı güne düşen teslimler çakışma sayılır; geçmiş termin sayılmaz', () => {
  const [ayse] = rowsOf(['a', 'b'].map((id) => task(id, { targetFinish: '2027-01-08' }))
    .concat(['c', 'd'].map((id) => task(id, { targetFinish: '2026-12-01' }))));
  assert.deepEqual(ayse.clashes.map(({ date, items }) => [date, items.length]), [['2027-01-08', 2]]);
  assert.equal(ayse.late.length, 2);
});

test('sicili gizlenmiş sorumlu sahipsiz sayılmaz; ada bağlı eski kayıt kişiyi bulur', () => {
  const hidden = task('gizli', { assigneeIds: [], sorumlu: [], assigneeCount: 1 });
  const free = task('bos', { assigneeIds: [], sorumlu: [], assigneeCount: 0 });
  assert.deepEqual(unownedTasks([hidden, free, task('dolu')]).map((item) => item.id), ['bos']);
  const old = task('eski', { assigneeIds: [], sorumlu: ['Bora Demir'] });
  assert.equal(rowsOf([old]).find((row) => row.person.id === '200').open.length, 1);
});

test('sayfa kişinin müdürlüğüyle açılır, kendi birimi en üsttedir', () => {
  assert.equal(ownOrgFilter(PEOPLE, '100').directorate, 'Yazılım');
  assert.ok(ownOrgFilter(PEOPLE, '100').department);
  assert.deepEqual(ownOrgFilter(PEOPLE, 'yok'), { directorate: '', department: '', unit: '' });
  const rows = rowsOf([]);
  assert.deepEqual(groupByUnit(rows).map((group) => group.name), ['Aviyonik', 'Test']);
  const own = groupByUnit(rows).find((group) => group.name === 'Test').id;
  assert.deepEqual(groupByUnit(rows, own).map((group) => group.name), ['Test', 'Aviyonik']);
});

/* ── Sayfa ──────────────────────────────────────────────── */

const monday = startOfWeek(currentDay());
const inWeek = (week, day = 0) => fmtISO(addDays(monday, week * 7 + day));
const LIVE = [
  task('a', { plannedStart: inWeek(1), plannedFinish: inWeek(1, 2), targetFinish: inWeek(1, 3) }),
  task('b', { plannedStart: inWeek(1, 2), plannedFinish: inWeek(1, 4), targetFinish: inWeek(1, 3) }),
  task('c', { assigneeIds: ['200'], sorumlu: ['Bora Demir'], targetFinish: '2020-01-06' }),
  task('sahipsiz', { assigneeIds: [], sorumlu: [], targetFinish: inWeek(2) })
];

function mountTeam(t, { view = 'harita', tasks = LIVE, wide = true, projects = [PROJECT], saveTaskEdits, onBalance = null, state: extra = {} } = {}) {
  const calls = { opened: [], saved: [], views: [] };
  const state = {
    workspace: { tasks, people: PEOPLE }, tasks, people: PEOPLE, projects, calendars: [], currentUser: PEOPLE[0],
    assignableProjects: [], assignmentScopeSicils: [], isExecutive: false, isSystemAdmin: false,
    actions: {
      openTask: (item) => calls.opened.push(item.id),
      saveTaskEdits: async (edits, options) => { calls.saved.push([edits, options]); return saveTaskEdits ? saveTaskEdits() : { ok: true }; }
    },
    ...extra
  };
  window.matchMedia = () => ({ matches: wide, addEventListener() {}, removeEventListener() {} });
  const mounted = mountDom(TeamView, { view, onViewChange: (next) => calls.views.push(next), onBalance }, state);
  t.after(() => { mounted.unmount(); delete window.matchMedia; });
  return { host: mounted.host, calls, load: (next) => { globalThis[CLIENT_STATE] = { ...state, tasks: next, workspace: { ...state.workspace, tasks: next } }; mounted.render(); } };
}
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

test('görünüm adı tanınmıyorsa yük haritası açılır; düğmeler seçimi bildirir', (t) => {
  assert.deepEqual(TEAM_VIEWS.map((item) => item.id), ['harita', 'masa', 'tablo']);
  assert.equal(resolveTeamView('eski-ad'), 'harita');
  const { host, calls } = mountTeam(t, { view: 'eski-ad' });
  assert.ok(host.querySelector('.team-map'));
  click(button('Kişi masası', host));
  click(button('Zengin tablo', host));
  assert.deepEqual(calls.views, ['masa', 'tablo']);
});

test('proje görünümünde tek kişi kalsa da yönetilen ekip iki kişiyse dengelemeye geçilir', (t) => {
  let asked = 0;
  const state = { workspace: { tasks: LIVE, people: PEOPLE.slice(0, 1) }, assignmentScopeSicils: ['100', '200'], isExecutive: true };
  const { host } = mountTeam(t, { state, onBalance: () => { asked += 1; } });
  click(button('Dağılımı dengele', host));
  assert.equal(asked, 1);
});

test('yük hücresi sayıyı, çakışmayı ve görev listesini taşır', (t) => {
  const { host } = mountTeam(t);
  const row = [...host.querySelectorAll('.team-map tbody tr')].find((node) => node.textContent.includes('Ayşe Işık'));
  const cell = row.querySelectorAll('.team-load')[1].querySelector('button');
  assert.match(cell.getAttribute('aria-label'), /Ayşe Işık, Gelecek hafta: aynı gün en çok 2 iş\. .*2 teslim birden var/);
  click(cell);
  const card = document.querySelector('.rich-tip.interactive');
  assert.match(card.textContent, /Aynı gün en çok 2 iş[\s\S]*Görev a[\s\S]*Görev b/);
  click(card.querySelector('.hover-list-all'));
  assert.equal(document.querySelectorAll('.kpi-task-modal tbody tr').length, 2);
});

test('açık görev listesi, görev tamamlanınca kendi kümesinden düşürür', (t) => {
  const { host, load } = mountTeam(t);
  const late = [...host.querySelectorAll('.team-fact.is-late button, button.team-fact.is-late')][0];
  click(late);
  click(document.querySelector('.rich-tip.interactive .hover-list-all'));
  assert.equal(document.querySelectorAll('.kpi-task-modal tbody tr').length, 1);
  assert.match(document.querySelector('.kpi-task-modal tbody').textContent, /Görev c/);
  load(LIVE.map((item) => (item.id === 'c' ? { ...item, status: 'done' } : item)));
  assert.doesNotMatch(document.querySelector('.kpi-task-modal').textContent, /Görev c/);
});

test('kişiye basınca özet haritanın yanında açılır, kapanınca odak kişiye döner', (t) => {
  const { host, calls } = mountTeam(t);
  const person = () => [...host.querySelectorAll('.team-person-button')].find((node) => node.textContent.includes('Bora Demir'));
  click(person());
  const panel = host.querySelector('.team-panel');
  assert.equal(panel.querySelector('h2').textContent, 'Bora Demir');
  assert.equal(document.querySelector('.person-dialog'), null);
  click(panel.querySelector('.team-task'));
  assert.deepEqual(calls.opened, ['c']);
  click(button('Kapat', panel));
  assert.equal(host.querySelector('.team-panel'), null);
  assert.equal(document.activeElement, person());
});

test('dar ekranda ve zengin tabloda özet pencerede açılır, Esc ile kapanır; tamamlanan iş listelenmez', (t) => {
  const { host } = mountTeam(t, { view: 'tablo', tasks: [...LIVE, task('biten', { status: 'done' })] });
  click([...host.querySelectorAll('.team-person-button')].find((node) => node.textContent.includes('Ayşe Işık')));
  const dialog = document.querySelector('.person-dialog');
  assert.equal(dialog.getAttribute('aria-modal'), 'true');
  assert.equal(document.getElementById(dialog.getAttribute('aria-labelledby')).textContent, 'Ayşe Işık');
  assert.deepEqual([...dialog.querySelectorAll('.team-task b')].map((node) => node.textContent), ['Görev a', 'Görev b']);
  assert.match(dialog.querySelector('.team-person-numbers').textContent, /1Tamamlanan3Toplam/);
  key('Escape');
  assert.equal(document.querySelector('.person-dialog'), null);
});

test('kişi masası en çok açık işi olan kişiyle açılır', (t) => {
  const { host } = mountTeam(t, { view: 'masa' });
  assert.equal(host.querySelector('.team-people [aria-current="true"] b').textContent, 'Ayşe Işık');
  assert.equal(host.querySelector('.team-panel h2').textContent, 'Ayşe Işık');
  click([...host.querySelectorAll('.team-people button')].find((node) => node.textContent.includes('Can Kaya')));
  assert.match(host.querySelector('.team-panel').textContent, /Can Kaya[\s\S]*Açık görev yok/);
});

test('sorumlusuz iş aynı sürüm denetimli kayıtla atanır ve geri alınır', async (t) => {
  const { host, calls, load } = mountTeam(t);
  const pool = host.querySelector('.team-pool');
  click(pool.querySelector('.team-assign button, button.team-assign'));
  click([...document.querySelectorAll('[role="option"]')].find((node) => node.textContent.includes('Bora Demir')));
  await settle();
  assert.equal(calls.saved.length, 1);
  const [[edit], options] = calls.saved[0];
  assert.equal(edit.id, 'sahipsiz');
  assert.equal(edit.version, 'v-sahipsiz');
  assert.deepEqual(edit.patch.assigneeIds, ['200']);
  assert.deepEqual(options, { taskId: 'sahipsiz', external: true });
  assert.equal(host.querySelector('.action-notice').getAttribute('role'), 'status');
  load(LIVE.map((item) => item.id === edit.id ? { ...item, ...edit.patch, version: 'v2' } : item));
  click(button('Geri al', host));
  await settle();
  assert.equal(calls.saved.length, 2);
  assert.deepEqual(calls.saved[1][0][0].patch.assigneeIds ?? [], []);
});

test('kayıt reddedilirse sunucunun nedeni gösterilir, geri alma sunulmaz', async (t) => {
  const { host } = mountTeam(t, { saveTaskEdits: () => ({ ok: false, error: { message: 'Görev başka biri tarafından değiştirildi.' } }) });
  click(host.querySelector('.team-pool .team-assign button, .team-pool button.team-assign'));
  click([...document.querySelectorAll('[role="option"]')].find((node) => node.textContent.includes('Can Kaya')));
  await settle();
  const notice = host.querySelector('.action-notice');
  assert.equal(notice.getAttribute('role'), 'alert');
  assert.match(notice.textContent, /başka biri tarafından/);
  assert.equal([...notice.querySelectorAll('button')].some((node) => node.textContent === 'Geri al'), false);
});

test('yazma yetkisi olmayan projede atama ve devretme sunulmaz', (t) => {
  const { host } = mountTeam(t, { projects: [{ ...PROJECT, accessLevel: 'READ' }] });
  assert.ok(host.querySelector('.team-pool li'));
  assert.equal(host.querySelector('.team-assign'), null);
  click([...host.querySelectorAll('.team-person-button')].find((node) => node.textContent.includes('Bora Demir')));
  assert.equal(host.querySelector('.team-panel .team-assign'), null);
});

test('başka bir sorumlu eklendikten sonra eski devir geri alınamaz', async (t) => {
  const { host, calls, load } = mountTeam(t);
  click(host.querySelector('.team-pool .team-assign button, .team-pool button.team-assign'));
  click([...document.querySelectorAll('[role="option"]')].find((node) => node.textContent.includes('Bora Demir')));
  await settle();
  const assigned = (ids) => LIVE.map((item) => item.id === 'sahipsiz' ? { ...item, assigneeIds: ids, version: 'v2' } : item);
  load(assigned(['200']));
  assert.ok(button('Geri al', host));
  load(assigned(['200', '100']));
  assert.doesNotMatch(host.querySelector('.action-notice').textContent, /Geri al/);
  assert.equal(calls.saved.length, 1);
});

test('müdürlük yokken de kişinin kendi birimi ilk sıraya gelir', () => {
  const me = { id: '1', organization: { directorate: 'D', unit: 'Test' } };
  const other = { id: '2', organization: { directorate: 'D', unit: 'Alfa' } };
  assert.equal(groupByUnit([{ person: other }, { person: me }], teamUnitId(me))[0].name, 'Test');
});

test('sicili çözülemeyen açık iş ayrı sayılır ve hızlı atamaya sunulmaz', (t) => {
  const view = mountTeam(t, { tasks: [task('eski', { assigneeIds: [], sorumlu: ['Eski kayıt'] })] });
  assert.match(view.host.textContent, /sicili belirsiz iş/);
  assert.equal(view.host.querySelector('.team-pool'), null);
});
