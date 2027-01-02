import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import React, { act } from 'react';
import { button, click, key, mountDom } from './helpers/clientDomHarness.mjs';
import { calendarSpans, dayKey, layoutWeek, resolveCalendarView, spansBetween } from '../src/features/calendar/calendarLayout.js';

const { createPortal } = await import('react-dom');
const { useModalFocusTrap } = await import('../src/hooks/useModalFocusTrap.js');
const { CalendarView } = await import('../src/features/calendar/CalendarView.jsx');
const { TaskOrganizationFilterProvider } = await import('../src/features/tasks/TaskOrganizationFilterContext.jsx');

const PEOPLE = [{ id: '1001', employeeNo: '1001', name: 'Ayşe Ak', organization: {} }];
const task = (id, name, fields = {}) => ({
  id, task: name, projectId: 'p1', proje: 'Aviyonik', status: 'todo', progress: 0, priority: 'medium', keyword: 'Analiz', deps: [], assigneeIds: ['1001'], sorumlu: ['Ayşe Ak'], ...fields
});
// Aralık 2026: ayın biri salı, on dördüncü gün pazartesidir.
const TASKS = [
  task('uzun', 'Kablaj üretimi', { status: 'in_progress', plannedStart: '2026-12-10', plannedFinish: '2026-12-22', targetFinish: '2026-12-24' }),
  task('kisa', 'Kart testi', { plannedStart: '2026-12-15', plannedFinish: '2026-12-16', targetFinish: '2026-12-18' }),
  task('gec', 'Geciken rapor', { plannedStart: '2026-12-01', plannedFinish: '2026-12-02', targetFinish: '2026-12-03' }),
  task('biten', 'Biten onay', { status: 'done', progress: 100, plannedStart: '2026-12-15', plannedFinish: '2026-12-15', targetFinish: '2026-12-18', actualFinish: '2026-12-14' }),
  task('tarihsiz', 'Tarihi girilmemiş iş')
];

function openCalendar(t, { tasks = TASKS, tweaks = {}, now = new Date(2026, 11, 16, 12) } = {}) {
  t.mock.timers.enable({ apis: ['Date'], now });
  const calls = [];
  const state = {
    tasks, projects: [{ id: 'p1', code: 'AV-10', name: 'Aviyonik', color: 'blue' }], people: PEOPLE, calendars: [], schedule: null,
    workspace: { mode: 'portfolio', projects: [], tasks, wbs: [], people: PEOPLE, selectedProject: null },
    actions: { openTask: (opened) => calls.push(['openTask', opened.id]) }
  };
  function Screen({ ust: Ust = null }) {
    const [values, setValues] = React.useState({ calendarView: 'termin', calLarge: false, ...tweaks });
    return React.createElement(TaskOrganizationFilterProvider, null, React.createElement(CalendarView, {
      t: values, setTweak: (name, value) => { calls.push([name, value]); setValues((current) => ({ ...current, [name]: value })); }
    }), Ust && React.createElement(Ust));
  }
  const view = mountDom(Screen, {}, state);
  t.after(() => view.unmount());
  return { host: view.host, calls, state, view };
}
const items = (host, id) => [...host.querySelectorAll(`.cal-item[data-task-id="${id}"]`)];
const place = (node) => ['--from', '--days', '--lane'].map((name) => Number(node.style.getPropertyValue(name)));
const cell = (host, day) => host.querySelector(`.cal-cell[data-day="${day}"]`);
const popover = () => document.querySelector('.cal-day-pop');
const month = (host) => host.querySelector('[aria-label="Ay"]').value;

test('gövdeye taşınan kipli pencere açıkken ok tuşları arkadaki ayı değiştirmez', (t) => {
  const { host, view } = openCalendar(t);
  const once = month(host);
  function Pencere() {
    const ref = React.useRef(null);
    useModalFocusTrap({ containerRef: ref, initialFocusRef: ref, onClose() {} });
    return createPortal(React.createElement('div', { ref, tabIndex: -1, role: 'dialog' }), document.body);
  }
  view.render({ ust: Pencere });
  key('ArrowRight', document.querySelector('[role="dialog"]'));
  assert.equal(month(host), once);
  view.render({});
  key('ArrowRight', document.body);
  assert.notEqual(month(host), once);
});

/* ── Yerleşim kuralları ──────────────────────────────────────── */

test('takvim günü saatten arınır; taşan ve çözülemeyen tarih elenir', () => {
  assert.equal(dayKey('2026-04-02T23:30:00'), '2026-04-02');
  assert.equal(dayKey(new Date(2026, 3, 2, 23)), '2026-04-02');
  for (const broken of ['2026-02-30', '2026-13-01', 'çöp', '', null, undefined]) assert.equal(dayKey(broken), null, String(broken));
});

test('plan düzeni planlanan aralığı, termin düzeni yalnız termini okur', () => {
  const rows = (view) => calendarSpans(TASKS, view);
  assert.deepEqual(rows('plan').spans.map(({ task: { id }, start, finish }) => [id, start, finish])[0], ['uzun', '2026-12-10', '2026-12-22']);
  assert.deepEqual(rows('termin').spans.map(({ start, finish }) => start === finish), [true, true, true, true]);
  assert.equal(rows('plan').undated, 1, 'tarihi olmayan iş sessizce kaybolmaz');
  const [half, reversed] = calendarSpans([task('a', 'A', { plannedFinish: '2026-12-05' }), task('b', 'B', { plannedStart: '2026-12-09', plannedFinish: '2026-12-01' })], 'plan').spans;
  assert.deepEqual([half.start, half.finish], ['2026-12-05', '2026-12-05']);
  assert.deepEqual([reversed.start, reversed.finish], ['2026-12-09', '2026-12-09'], 'ters aralık geriye doğru çizilmez');
  assert.deepEqual(calendarSpans([task('c', 'C', { targetFinish: '2026-12-05' })], 'plan'), { spans: [], undated: 1 }, 'termin plan tarihi yerine geçmez');
});

test('hafta yerleşimi üst üste binmez, taşan işi gününe sayar', () => {
  const span = (id, start, finish) => ({ task: task(id, id), start, finish });
  const spans = spansBetween([span('a', '2026-12-10', '2026-12-22'), span('b', '2026-12-15', '2026-12-16'), span('c', '2026-12-16', '2026-12-16'), span('d', '2026-12-18', '2026-12-30')], '2026-12-14', '2026-12-20');
  const week = layoutWeek(spans, '2026-12-14', 2);
  assert.deepEqual(week.segments.map(({ task: { id }, from, to, lane, before, after }) => [id, from, to, lane, before, after]), [
    ['a', 0, 6, 0, true, true], ['b', 1, 2, 1, false, false], ['d', 4, 6, 1, false, true]
  ]);
  assert.deepEqual(week.total, [1, 2, 3, 1, 2, 2, 2]);
  assert.deepEqual(week.hidden, [0, 0, 1, 0, 0, 0, 0]);
  assert.deepEqual(layoutWeek(spans, '2026-12-28', 2).segments.map(({ from, to }) => [from, to]), [[0, 2]]);
  assert.equal(resolveCalendarView('haftalik'), 'termin');
});

test('çizilen ve sayılan işlerin toplamı on bin görevde de tutar', () => {
  const tasks = Array.from({ length: 10_000 }, (_, index) => task(`g${index}`, `Görev ${index}`, { plannedStart: `2026-12-${String(1 + (index % 28)).padStart(2, '0')}`, plannedFinish: `2026-12-${String(Math.min(31, 3 + (index % 28))).padStart(2, '0')}` }));
  const spans = spansBetween(calendarSpans(tasks, 'plan').spans, '2026-12-14', '2026-12-20');
  const { segments, total, hidden } = layoutWeek(spans, '2026-12-14', 4);
  const drawn = Array(7).fill(0);
  segments.forEach(({ from, to }) => { for (let day = from; day <= to; day += 1) drawn[day] += 1; });
  assert.deepEqual(drawn.map((count, day) => count + hidden[day]), total);
  assert.ok(drawn.every((count) => count <= 4));
});

/* ── Sayfa ───────────────────────────────────────────────────── */

test('takvim termine göre açılır; geciken ve biten iş yalnız renkle anlatılmaz', (t) => {
  const { host } = openCalendar(t);
  assert.deepEqual(items(host, 'uzun').map(place), [[3, 1, 0]], '24 Aralık perşembedir');
  assert.equal(items(host, 'gec')[0].getAttribute('aria-label'), 'Geciken rapor, Geciken, Aviyonik, 3 Aralık 2026 Perşembe');
  assert.equal(items(host, 'biten')[0].getAttribute('aria-label'), 'Biten onay, Tamamlandı, Aviyonik, 18 Aralık 2026 Cuma');
  assert.equal(cell(host, '2026-12-16').classList.contains('today'), true);
  assert.equal(host.querySelector('.calendar-undated').textContent, '1 görevin termini yok');
});

test('plan düzeni işi haftalar boyunca kesintisiz uzatır ve seçimi saklar', (t) => {
  const { host, calls } = openCalendar(t);
  click(button('Plan', host));
  assert.deepEqual(calls, [['calendarView', 'plan']]);
  assert.deepEqual(items(host, 'uzun').map(place), [[3, 4, 0], [0, 7, 0], [0, 2, 0]]);
  assert.deepEqual(items(host, 'uzun').map((node) => [node.classList.contains('is-before'), node.classList.contains('is-after')]), [[false, true], [true, true], [true, false]]);
  assert.equal(host.querySelector('.calendar-undated').textContent, '1 görevin plan tarihi yok');
});

test('renkli düzen etiketi ve proje rengini gösterir', (t) => {
  const { host } = openCalendar(t, { tweaks: { calendarView: 'renkli' } });
  assert.equal(items(host, 'kisa')[0].textContent, 'Analiz · Kart testi');
  click(cell(host, '2026-12-18'));
  assert.match(popover().textContent, /Analiz/);
});

test('sığmayan işler gün penceresinde eksiksiz durur ve oradan açılır', async (t) => {
  const crowd = Array.from({ length: 8 }, (_, index) => task(`k${index}`, `Yoğun gün ${index}`, { targetFinish: '2026-12-18' }));
  const { host, calls } = openCalendar(t, { tasks: crowd });
  assert.equal(host.querySelectorAll('.cal-item').length, 3);
  const day = cell(host, '2026-12-18').querySelector('button');
  assert.equal(day.textContent, '18+5');
  assert.match(day.getAttribute('aria-label'), /18 Aralık 2026 Cuma: 8 iş/);
  click(day);
  assert.equal(popover().querySelectorAll('li').length, 8);
  key('Escape');
  assert.equal(Boolean(popover()), false);
  // Odak, panel kapandıktan sonraki karede geri verilir.
  await new Promise((resolve) => requestAnimationFrame(resolve));
  assert.equal(document.activeElement === day, true, 'odak güne döner');
  click(day);
  click(popover().querySelectorAll('li button')[7]);
  assert.deepEqual(calls, [['openTask', 'k7']]);
  assert.equal(Boolean(popover()), false);
});

test('işe basmak görevi açar, boş gün pencere açmaz', (t) => {
  const { host, calls } = openCalendar(t);
  click(items(host, 'kisa')[0]);
  assert.deepEqual(calls, [['openTask', 'kisa']]);
  click(cell(host, '2026-12-09'));
  assert.equal(Boolean(popover()), false);
  assert.equal(cell(host, '2026-12-09').querySelectorAll('button').length, 0);
});

test('ızgara tek sekme durağıdır; oklar iş ve ay değiştirir', (t) => {
  const { host } = openCalendar(t);
  const stops = () => [...host.querySelectorAll('[data-stop]')];
  assert.equal(stops().filter((node) => node.tabIndex === 0).length, 1);
  act(() => stops()[0].focus());
  key('ArrowDown');
  assert.equal(document.activeElement === stops()[1], true);
  assert.deepEqual(stops().map((node) => node.tabIndex).filter((index) => index === 0).length, 1);
  assert.equal(month(host), '11');
  key('ArrowRight', document.body);
  assert.equal(month(host), '0');
  assert.equal(host.querySelector('[aria-label="Yıl"]').value, '2027');
  key('ArrowLeft', document.body);
  key('ArrowLeft', document.body);
  assert.equal(month(host), '10');
  click(button('Bugün', host));
  assert.equal(month(host), '11');
});

test('resmî tatil adıyla yazar, ay dışı günler soluk kalır', (t) => {
  const { host } = openCalendar(t, { now: new Date(2026, 9, 5, 12), tasks: [] });
  assert.match(cell(host, '2026-10-29').textContent, /Cumhuriyet/);
  assert.equal(cell(host, '2026-11-01').classList.contains('other'), true);
  assert.equal(cell(host, '2026-10-31').classList.contains('weekend'), true);
  assert.equal(host.querySelectorAll('.cal-week').length, 5);
});

test('büyük gün kutuları tercihi sayfadan değişir', (t) => {
  const { host, calls } = openCalendar(t);
  click(button('Büyük gün kutuları', host));
  assert.deepEqual(calls, [['calLarge', true]]);
  assert.equal(host.querySelector('.cal').classList.contains('cal-lg'), true);
});

test('hafta başlığı ızgara kayarken yerinde kalır', () => {
  const css = readFileSync(new URL('../src/app/styles/calendar.css', import.meta.url), 'utf8');
  assert.match(css, /\.calendar-scroll \{[^}]*min-height: var\(--workspace-scroll-min\);[^}]*overflow: auto;/);
  assert.match(css, /\.cal-head \{\s*position: sticky;\s*top: 0;/);
});

test('klavye ile sonraki aya geçilince odak yeni ızgaradaki tek sekme durağına döner', (t) => {
  const { host } = openCalendar(t, { tasks: [...TASKS, task('ocak', 'Yeni yıl', { targetFinish: '2027-01-04' })] });
  const old = host.querySelector('[data-stop][tabindex="0"]');
  act(() => old.focus());
  key('ArrowRight', old);
  const next = host.querySelector('[data-stop][tabindex="0"]');
  assert.notEqual(old, next);
  assert.equal(document.activeElement, next);
  assert.equal(next.dataset.stop, '2027-01-04');
});

test('yoğun günün görevleri panelin kaydırma alanında kademeli çizilir', (t) => {
  const tasks = Array.from({ length: 500 }, (_, index) => task(String(index), 'Görev ' + index, { targetFinish: '2026-12-18' }));
  const { host } = openCalendar(t, { tasks });
  let root;
  const previous = globalThis.IntersectionObserver;
  t.after(() => { globalThis.IntersectionObserver = previous; });
  globalThis.IntersectionObserver = class {
    constructor(callback, options) { root = options?.root; }
    observe() {}
    disconnect() {}
  };
  click(cell(host, '2026-12-18').querySelector('button'));
  assert.equal(popover().querySelectorAll('li').length, 100);
  assert.ok(root === popover());
});

/* ── Gün listesi ve yenileme ─────────────────────────────────── */

test('açılamayan görev günün listesinde nedenini yazar ve odağı satırında tutar', async (t) => {
  const { host, state } = openCalendar(t);
  state.actions.openTask = async () => ({ ok: false, error: { message: 'Görev açılamadı.' } });
  click(cell(host, '2026-12-18'));
  const line = popover().querySelector('.cal-day-list button, ul button, li button');
  act(() => line.focus());
  await act(async () => { line.click(); });
  assert.ok(popover(), 'liste açık kalır');
  assert.match(popover().querySelector('[role="alert"]').textContent, /Görev açılamadı/);
  assert.ok(popover().contains(document.activeElement));
});

test('başlangıcı çözülemeyen işin planı bitiş gününde görünür', () => {
  const { spans, undated } = calendarSpans([task('a', 'Yarım plan', { plannedStart: '2026-02-30', plannedFinish: '2026-12-18' })], 'plan');
  assert.deepEqual(spans.map(({ start, finish }) => [start, finish]), [['2026-12-18', '2026-12-18']]);
  assert.equal(undated, 0);
});
