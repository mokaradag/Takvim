/**
 * Büyük proje ölçeği: yıllar süren bir projede binlerce görev vardır.
 *
 * Süre ölçülmez (makineye göre değişir); işin SINIRI sınanır: çizilen satır
 * sayısı, takvim hesabının payı ve bir değişikliğin kaç kez hesaplandığı.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { act } from 'react';
import test from 'node:test';

import {
  addWorkingDays, countWorkingDays, diffWorkingDays, isWorkingDay, meterCalendarScans
} from '../src/scheduling/calendars/index.js';
import { calculateCpm } from '../src/scheduling/cpm/engine.js';
import { addDays, fmtISO, today as currentDay } from '../src/scheduling/dates/index.js';
import { buildPortfolioSchedule } from '../src/state/selectors/scheduleSelectors.js';
import { taskTableMatches } from '../src/features/tasks/taskTableFacets.js';
import { button, click, mountDom } from './helpers/clientDomHarness.mjs';
import { ganttScreen, taskNames } from './helpers/ganttBoardHarness.mjs';
import { arrowLabel, arrowPath, isArrowVisible } from '../src/features/gantt/ganttArrows.js';

const { TaskOrganizationFilterProvider } = await import('../src/features/tasks/TaskOrganizationFilterContext.jsx');
const { GrowingList } = await import('../src/components/GrowingList.jsx');
const { createElement } = await import('react');

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

/** On yıllık resmî tatil takvimi; tatillerin bir bölümü hafta sonuna düşer. */
const HOLIDAYS = Array.from({ length: 10 }, (_, year) => ['01-01', '04-23', '05-01', '05-19', '07-15', '08-30', '10-29']
  .map((day) => ({ date: `${2020 + year}-${day}` }))).flat();
const CALENDAR = { id: 'takvim', workingDays: [1, 2, 3, 4, 5], holidays: HOLIDAYS };

/** Ardışık fazlar ve her fazın içinde kısa görev zincirleri. */
function longProject(count, phases = 40) {
  const perPhase = Math.floor(count / phases);
  const tasks = [];
  for (let phase = 0; phase < phases; phase += 1) {
    const start = addDays('2020-01-06', phase * 91);
    for (let index = 0; index < perPhase; index += 1) {
      const id = `${phase}-${index}`;
      const plannedStart = fmtISO(addDays(start, index % 60));
      const before = index ? `${phase}-${index - 1}` : phase ? `${phase - 1}-${perPhase - 1}` : null;
      tasks.push({
        id, task: `Görev ${id}`, projectId: 'p1', proje: 'Uzun proje', status: 'todo', priority: 'medium', calendarId: CALENDAR.id,
        assigneeIds: [], sorumlu: [], plannedStart, plannedFinish: fmtISO(addDays(plannedStart, 10)), plannedDurationDays: 8,
        deps: before && (index % 8 === 0 || !index) ? [{ predecessorId: before, type: 'FS', lagDays: 0 }] : []
      });
    }
  }
  return tasks;
}

test('on yıllık faz zincirinde kritik yol takvim payını aşmadan hesaplanır', () => {
  const tasks = longProject(1800);
  const result = calculateCpm(tasks, { calendars: [CALENDAR] });
  assert.equal(result.orderedTaskIds.length, 1800);
  // Tatiller tek tek gezilseydi yıllar süren boşluk payı milyonlarca gün tüketirdi.
  const meter = { remainingDays: 200_000, weeklyArithmetic: true };
  assert.doesNotThrow(() => meterCalendarScans(meter, () => {
    for (let index = 0; index < 5000; index += 1) diffWorkingDays('2020-01-06', '2029-12-28', CALENDAR);
  }));
});

test('dizinli iş günü hesabı gün gün taramayla aynı sonucu verir', () => {
  const fast = (run) => meterCalendarScans({ remainingDays: 5_000_000, weeklyArithmetic: true }, run);
  const calendars = [CALENDAR, { ...CALENDAR, workingDays: [0, 1, 2, 3, 4] }, { ...CALENDAR, workingDays: [6] }, { ...CALENDAR, holidays: [...HOLIDAYS, HOLIDAYS[0]] }];
  for (const calendar of calendars) {
    for (const start of ['2019-12-31', '2020-04-23', '2024-02-29', '2025-08-30', '2026-12-26']) {
      assert.equal(fast(() => isWorkingDay(start, calendar)), isWorkingDay(start, calendar));
      for (const amount of [0, 1, -1, 7, -45, 260]) {
        assert.equal(fmtISO(fast(() => addWorkingDays(start, amount, calendar))), fmtISO(addWorkingDays(start, amount, calendar)), `${start} ${amount}`);
      }
      for (const end of ['2020-01-01', '2024-03-01', '2026-10-29']) {
        assert.equal(fast(() => diffWorkingDays(start, end, calendar)), diffWorkingDays(start, end, calendar), `${start} ${end}`);
        assert.equal(fast(() => countWorkingDays(start, end, calendar)), countWorkingDays(start, end, calendar), `${start} ${end}`);
      }
    }
  }
});

function mountGantt(t, tasks) {
  const Screen = ganttScreen({ view: 'cizelge', table: '' });
  const wbs = [{ id: 'kok', projectId: 'p1', parentId: null, code: '1', name: 'Kök' }];
  const projects = [{ id: 'p1', code: 'P', name: 'Uzun proje' }];
  const state = {
    workspace: { tasks, projects, wbs, people: [], activeProjectId: null }, tasks, projects, wbs, people: [], calendars: [CALENDAR], baselines: [], taskBaselineSnapshots: [],
    currentUser: null, schedule: buildPortfolioSchedule({ tasks, projects, calendars: [CALENDAR] }), actions: { openTask() {} }
  };
  const View = () => createElement(TaskOrganizationFilterProvider, null, createElement(Screen));
  const mounted = mountDom(View, {}, state);
  t.after(() => mounted.unmount());
  return mounted.host;
}

/** JSDOM yerleşim hesaplamaz; kaydırılan bölmenin ölçüsü burada verilir. */
function sizePanes(t) {
  for (const [name, value] of [['clientHeight', 700], ['clientWidth', 1100]]) {
    const previous = Object.getOwnPropertyDescriptor(window.Element.prototype, name);
    Object.defineProperty(window.Element.prototype, name, { configurable: true, get: () => value });
    t.after(() => Object.defineProperty(window.Element.prototype, name, previous));
  }
}
const scroll = (pane, top) => act(() => {
  pane.scrollTop = top;
  pane.dispatchEvent(new window.Event('scroll'));
});

test('Gantt binlerce görevde yalnızca ekrandaki satırları çizer, kaydırınca ötekiler gelir', (t) => {
  sizePanes(t);
  const host = mountGantt(t, longProject(2000));
  const right = host.querySelector('.gantt-scroll');
  scroll(right, 0);
  const first = taskNames(host);
  assert.ok(first.length > 0 && first.length < 120, `çizilen satır: ${first.length}`);
  assert.ok(host.querySelectorAll('*').length < 6000);

  // Yükseklik kesilmez: kaydırma çubuğu bütün görevlerin boyunu gösterir.
  assert.ok(parseFloat(host.querySelector('.gantt-body').style.height) > 2000 * 30, 'çizilmeyen satırların yeri korunur');
  scroll(right, 40_000);
  const later = taskNames(host);
  assert.ok(later.length > 0 && later.length < 160);
  assert.equal(later.some((name) => first.includes(name)), false);
});

/** Üç yıl önce biten işler ile bugün süren tek iş. */
const oldAndCurrent = () => {
  const day = (offset) => fmtISO(addDays(currentDay(), offset));
  const make = (id, from, to, status) => ({
    id, task: `Görev ${id}`, projectId: 'p1', proje: 'Uzun proje', status, priority: 'medium', assigneeIds: [], sorumlu: [],
    plannedStart: day(from), plannedFinish: day(to), deps: []
  });
  return [...Array.from({ length: 200 }, (_, index) => make(`eski-${index}`, -1100 + index, -1095 + index, 'done')), make('bugun', -2, 5, 'in_progress')];
};

test('ilk satırları yıllar önce bitmiş projede Gantt bugün süren işin satırında açılır', (t) => {
  sizePanes(t);
  const host = mountGantt(t, oldAndCurrent());
  const right = host.querySelector('.gantt-scroll');
  assert.ok(right.scrollTop > 190 * 36, `açılış konumu: ${right.scrollTop}`);
  assert.ok(right.scrollLeft > 0);

  // Kısa ve güncel projede açılış yerinden oynamaz.
  const small = mountGantt(t, oldAndCurrent().slice(-1));
  assert.equal(small.querySelector('.gantt-scroll').scrollTop, 0);
});

test('çubuğu ekran dışında kalan satır tarihini yazar ve çubuğa götürür', (t) => {
  sizePanes(t);
  const host = mountGantt(t, oldAndCurrent());
  const right = host.querySelector('.gantt-scroll');
  let target;
  right.scrollTo = (options) => { target = options; };
  scroll(right, 0);
  const jump = host.querySelector('.gantt-jump button');
  assert.match(jump.getAttribute('aria-label'), /^Görev eski-0: çubuğa git, /);
  assert.equal(Boolean(jump.closest('[role="treegrid"]')), false, 'işaret tablonun satır düzenine karışmaz');
  assert.equal(jump.closest('.gantt-jumps').style.top, '50px', 'işaretler başlığın altından başlar');
  click(jump);
  assert.ok(target.left < right.scrollLeft, 'eski işin çubuğu soldadır');

  // Kaydırınca çubuğu görünen satırın işareti kalkar.
  act(() => {
    right.scrollLeft = target.left;
    right.dispatchEvent(new window.Event('scroll'));
  });
  assert.equal([...host.querySelectorAll('.gantt-jump button')].some((node) => node.getAttribute('aria-label').startsWith('Görev eski-0:')), false);
});

test('yapışkan başlıktaki düğmeye odak geçince çizelge bulunduğu yerde kalır', (t) => {
  sizePanes(t);
  const host = mountGantt(t, oldAndCurrent());
  const pane = host.querySelector('.gantt-scroll');
  act(() => {
    pane.scrollTop = 900;
    pane.scrollLeft = 700;
    pane.dispatchEvent(new window.Event('scroll'));
  });
  // Tarayıcı kabı başa kaydırır, odak olayını sonra bildirir.
  pane.scrollTop = 0;
  pane.scrollLeft = 0;
  act(() => host.querySelector('.gantt-head button').focus());
  assert.deepEqual([pane.scrollLeft, pane.scrollTop], [700, 900]);
});

test('Açık seçimi biten işleri gizler; ölçek değişince ekranın ortasındaki gün korunur', (t) => {
  sizePanes(t);
  const host = mountGantt(t, oldAndCurrent());
  const right = host.querySelector('.gantt-scroll');
  act(() => {
    right.scrollLeft = 8000;
    right.dispatchEvent(new window.Event('scroll'));
  });
  // Görünen zaman bölmesinin ortası: tablo solda yapışkandır, genişliği iki ölçekte aynıdır.
  const time = 1100 - parseFloat(host.querySelector('.gantt-table').style.width);
  const centre = (zoom) => Math.round((right.scrollLeft + time / 2) / zoom);
  const before = centre(28);
  const zoomOut = (label) => {
    click(button('Uzaklaş', host));
    assert.equal(host.querySelector('.plan-stepper span').textContent, label);
  };
  zoomOut('Dar');
  assert.equal(centre(22), before);
  zoomOut('Ay');
  assert.equal(centre(7), before);
  assert.ok(host.querySelector('.gantt-month'));
  assert.equal(host.querySelectorAll('.gantt-day:not(.is-week)').length, 0, 'uzak ölçekte günler tek tek yazılmaz');
  zoomOut('Yıl');
  assert.equal(button('Uzaklaş', host).disabled, true);
  assert.ok([...host.querySelectorAll('.gantt-month')].some((node) => /^\d{4}$/.test(node.textContent)), 'Yıl ölçeğinde yıllar yazar');
  click(button('Bugün', host));

  click(button('Açık', host));
  assert.deepEqual(taskNames(host), ['Görev bugun']);
  click(button('Tümü', host));
  assert.ok(taskNames(host).length > 1);
});

test('küçük projede Gantt bütün görevleri çizer', (t) => {
  const host = mountGantt(t, longProject(80, 1));
  assert.equal(host.querySelectorAll('.gantt-bar').length, 80);
});

test('uzun pano ve ağaç listesi bölüm bölüm büyür; gözlemci yoksa bütünü çizilir', (t) => {
  const items = Array.from({ length: 250 }, (_, index) => index);
  const List = () => createElement(GrowingList, { items }, (item) => createElement('p', { key: item }, item));
  const whole = mountDom(List);
  assert.equal(whole.host.querySelectorAll('p').length, 250);
  whole.unmount();

  let reachEnd;
  globalThis.IntersectionObserver = class {
    constructor(callback) { reachEnd = () => callback([{ isIntersecting: true }]); }
    observe() {}
    disconnect() {}
  };
  t.after(() => { delete globalThis.IntersectionObserver; });
  const { host, unmount } = mountDom(List);
  t.after(unmount);
  assert.equal(host.querySelectorAll('p').length, 100);
  act(() => reachEnd());
  assert.equal(host.querySelectorAll('p').length, 200);
  act(() => reachEnd());
  assert.equal(host.querySelectorAll('p').length, 250);
  assert.equal(host.querySelector('[aria-hidden="true"]'), null, 'liste bitince bekçi öge kalmaz');
});

test('arama metni görev kaydı değişince yenilenir', () => {
  const task = { id: 'a', task: 'Isı kalkanı', priority: 'high', sorumlu: ['Işıl Yaman'] };
  assert.equal(taskTableMatches(task, { search: 'ISI' }), true);
  assert.equal(taskTableMatches(task, { search: 'yüksek' }), true);
  assert.equal(taskTableMatches(task, { search: 'ışıl' }), true);
  // Kayıtlar yerinde değiştirilmez; yeni nesne yeni metin demektir.
  assert.equal(taskTableMatches({ ...task, task: 'Kablaj' }, { search: 'ısı' }), false);
  // Sorgu iki alanın birleştiği yerde eşleşmez.
  assert.equal(taskTableMatches({ id: 'b', task: 'Kalkan', proje: 'Atlas', sorumlu: [] }, { search: 'kalkan atlas' }), false);
});

test('bir değişiklik indirgeyiciden yalnızca bir kez geçer', () => {
  const provider = read('src/state/AppStateProvider.jsx');
  assert.equal((provider.match(/appStateReducer\(/g) || []).length, 1);
  assert.doesNotMatch(provider, /useReducer/);
  assert.match(provider, /stateRef\.current = appStateReducer\(stateRef\.current, action\);\s*setState\(stateRef\.current\);/);
});

test('Uzun bağımlılık oku çizilen bölgeye kırpılır, görünen kısmı değişmez', () => {
  const view = { top: 400, bottom: 1200, left: 800, right: 1600 };
  const arrow = { fromX: 900, fromY: 500, toX: 90000, toY: 380000, fromSide: 'R', toSide: 'L' };
  const points = (path) => [...path.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map((match) => [Number(match[1]), Number(match[2])]);

  const clipped = points(arrowPath(arrow, view));
  const whole = points(arrowPath(arrow, { top: 0, bottom: Infinity, left: 0, right: Infinity }));

  assert.equal(clipped.length, whole.length);
  assert.deepEqual(clipped.slice(0, 2), whole.slice(0, 2), 'görünen uç yerindedir');
  assert.equal(clipped[2][0], whole[2][0], 'dikey kenar aynı günde kalır');
  assert.ok(clipped.every(([x, y]) => x <= view.right + 24 && y <= view.bottom + 24), 'bölgenin çok dışına çizilmez');
  assert.ok(clipped[2][1] > view.bottom, 'kırpılan uç bölgenin içinde bitmez');
  assert.equal(arrowLabel(arrow, view), null);
});

test('Ok yalnızca çizilen bir satıra bağlıysa görünür; küçük çizelgede hepsi görünür', () => {
  const view = { top: 400, bottom: 1200, left: 0, right: 1600 };
  const passing = { fromX: 100, fromY: 19, toX: 300, toY: 90000, fromSide: 'R', toSide: 'L' };

  assert.equal(isArrowVisible(passing, view), false);
  assert.equal(isArrowVisible({ ...passing, fromY: 500 }, view), true);
  assert.equal(isArrowVisible({ ...passing, toY: 500 }, view), true);
  assert.equal(isArrowVisible({ ...passing, fromY: 500, fromX: 5000, toX: 6000 }, view), false);
  assert.equal(isArrowVisible(passing, { top: 0, bottom: Infinity, left: 0, right: Infinity }), true);
});
