// MERGEN Rota · Karar Destek sayfası: düzeyler, üç düzen, geçişler, senaryo ve dengeleme davranışı, Bilgin'in isteğe bağlılığı.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { act, createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import test from 'node:test';

import { TODAY, gorev } from './helpers/akisFixtures.mjs';
import { button, click, enter, key, mountDom } from './helpers/clientDomHarness.mjs';
import { MANAGEMENT_LEVELS } from '../src/domain/organization/managementLevel.js';
import { decisionCatalog, decisionPage } from '../src/features/decision/decisionCatalog.js';
import { LANES, resolveDecisionLayout, resolveLanes } from '../src/features/decision/decisionLayouts.js';
import { decisionLink } from '../src/features/decision/decisionLink.js';
import { breakdownsOf, focusOfLevel, personLabels, resolveBreakdown } from '../src/features/decision/decisionScope.js';
import { agingAnswer, chanceOf, goalAnswer, outlookAnswer, pressureAnswer, questionForAssistant, signed, signedPercent, usualRange } from '../src/features/decision/decisionText.js';
import { createEmptyOrgFilter, orgKeyFor } from '../src/domain/organization/organizationHierarchy.js';
import { reasonText } from '../src/scheduling/flow/outlook.js';
import { sharedOutlook } from '../src/features/decision/sharedOutlook.js';
import { createRandom } from '../src/scheduling/flow/random.js';
import { addDays, fmtDisplayDate, fmtISO, setAppDateDisplayFormat } from '../src/scheduling/dates/index.js';

const { RecoveryPlan } = await import('../src/features/decision/ScenarioPanel.jsx');
const { useBalance } = await import('../src/features/decision/useBalance.js');
const { useAppState } = await import('../src/state/AppStateProvider');
const { DecisionView } = await import('../src/features/decision/DecisionView.jsx');
const { DECISION_VIEWS, applicableQuestions } = await import('../src/features/decision/decisionViews.jsx');
const { controlLane, deliveryLane, flowLane } = await import('../src/features/decision/flowLanes.jsx');
const { OUTLOOK_WIDGETS } = await import('../src/features/decision/outlookWidgets.jsx');
const { HOME_VIEWS } = await import('../src/features/dashboard/widgets/index.jsx');
const { REPORT_VIEWS } = await import('../src/features/reports/reportViews.jsx');
const { DashboardView } = await import('../src/features/dashboard/DashboardView.jsx');
const { TaskOrganizationFilterProvider, useTaskOrganizationSelection } = await import('../src/features/tasks/TaskOrganizationFilterContext.jsx');

globalThis.window.HTMLElement.prototype.scrollIntoView = () => {};
const LAYOUTS = ['ufuk', 'defter', 'pano'];
const unitOf = (unit, department = 'Uçuş') => ({ directorate: 'Yazılım', department, unit });
const PEOPLE = [
  { id: '1', name: 'Ayşe Işık', organization: unitOf('Aviyonik') }, { id: '2', name: 'Bora Demir', organization: unitOf('Aviyonik') },
  { id: '3', name: 'Can Kaya', organization: unitOf('Aviyonik') }, { id: '4', name: 'Derya Şen', organization: unitOf('Sınama') },
  { id: '5', name: 'Ece Tan', organization: unitOf('Benzetim') }
].map((person) => ({ ...person, employeeNo: person.id }));
const PROJECTS = [
  { id: 'p1', code: 'P-1', name: 'Kuzey', accessLevel: 'FULL', leadUserIds: ['1'], projectLeaderId: '1' },
  { id: 'p2', code: 'P-2', name: 'Güney', accessLevel: 'FULL', leadUserIds: ['1'], projectLeaderId: '1' }
];

/** Altı aylık akış; ikinci kişinin önünde herkesinkinden çok iş vardır. */
function gorevler() {
  const random = createRandom(17);
  const tasks = Array.from({ length: 260 }, (_, index) => {
    const created = -Math.floor(random() * 190);
    const finish = created + 1 + Math.floor(random() * 25);
    const owner = PEOPLE[index % 5];
    return gorev(`g${index}`, { created, finish: finish <= 0 ? finish : null, due: created + 6 + Math.floor(random() * 24), projectId: index % 3 ? 'p1' : 'p2', assigneeIds: [owner.id], sorumlu: [owner.name] });
  });
  tasks.push(...Array.from({ length: 14 }, (_, index) => gorev(`yuk${index}`, { created: -4, due: 1 + (index % 6), assigneeIds: ['2'], sorumlu: ['Bora Demir'] })));
  return tasks.map((item) => ({ version: `v-${item.id}`, task: `Görev ${item.id}`, proje: item.projectId === 'p1' ? 'Kuzey' : 'Güney', priority: 'medium', progress: 0, deps: [], ...item }));
}
const TASKS = gorevler();
const MANAGED = { member: [], lead: ['unit'], manager: ['department'], director: ['directorate'], sector: ['directorate'] };

class Observer {
  constructor(callback) { this.callback = callback; }

  observe(element) { this.callback([{ target: element }]); }

  disconnect() {}
}

/** Sayfaların ortak kurumsal süzgeci; geçişlerin ona dokunmadığı buradan okunur. */
function SharedSelection() { return createElement('output', { 'data-ortak': JSON.stringify(useTaskOrganizationSelection()), hidden: true }); }

function mountPage(t, { level = 'lead', tasks = TASKS, width = 1100, scope = ['1', '2', '3', '4', '5'], saveTaskEdits, organization = null, state: extra = {}, Component = DecisionView, ...props } = {}) {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 29, 10) });
  const before = [globalThis.ResizeObserver, Object.getOwnPropertyDescriptor(window.HTMLElement.prototype, 'clientWidth'), Object.getOwnPropertyDescriptor(window.HTMLElement.prototype, 'clientHeight')];
  globalThis.ResizeObserver = Observer;
  Object.defineProperty(window.HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => width });
  Object.defineProperty(window.HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 420 });
  window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  const calls = { saved: [], opened: [], layouts: [], lanes: [], asked: [] };
  const state = {
    workspace: { tasks, people: PEOPLE, projects: PROJECTS, wbs: [] }, tasks, people: PEOPLE, projects: PROJECTS, calendars: [], baselines: [], taskBaselineSnapshots: [],
    assignableProjects: [], currentUser: { ...PEOPLE[0], role: level === 'sector' ? 'Genel Müdür Yardımcısı ve Sektör Başkanı' : 'Mühendis' },
    managementLevels: MANAGED[level], assignmentScopeSicils: level === 'member' ? [] : scope, isExecutive: level !== 'member', isSystemAdmin: false,
    actions: {
      openTask: (item) => { calls.opened.push(item.id); return { ok: true }; },
      saveTaskEdits: async (edits, options) => { calls.saved.push([edits, options]); return saveTaskEdits ? saveTaskEdits() : { ok: true }; }
    },
    ...extra
  };
  let current = { view: 'ufuk', layout: '', lanes: '', widgetStyle: 'levha', onLayoutChange: (value) => calls.layouts.push(value), onLanesChange: (value) => calls.lanes.push(value), onWidgetStyleChange() {}, ...props };
  const Page = (pageProps) => createElement(TaskOrganizationFilterProvider, { initialSelection: organization }, createElement(Component, pageProps), createElement(SharedSelection));
  const view = mountDom(Page, current, state);
  t.after(() => {
    view.unmount();
    globalThis.ResizeObserver = before[0];
    ['clientWidth', 'clientHeight'].forEach((name, index) => { if (before[index + 1]) Object.defineProperty(window.HTMLElement.prototype, name, before[index + 1]); else delete window.HTMLElement.prototype[name]; });
    delete window.matchMedia;
  });
  return { ...view, calls, update: (next, nextState) => { current = { ...current, ...next }; Object.assign(state, nextState); if (nextState?.tasks) state.workspace = { ...state.workspace, tasks: nextState.tasks }; view.render(current); } };
}

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
const textOf = (node) => node.textContent;
const pressed = (host, label) => [...host.querySelectorAll(`[aria-label="${label}"] [aria-pressed="true"], [aria-label="${label}"] [aria-checked="true"]`)].map((node) => node.textContent.trim());
const outlook = (tasks = TASKS) => sharedOutlook({ tasks, projects: PROJECTS, today: TODAY, horizon: 8 });

/* ── Düzey, düzen ve katalog ─────────────────────────────────── */

test('düzey yalnız açılış kapsamını seçer; üç düzen de aynı yanıtı ve dört-altı bileşeni gösterir', async (t) => {
  for (const level of MANAGEMENT_LEVELS) {
    const answers = new Set();
    // Sabit tohumlu kişisel ve toplu örneklemlerin açık iş sayısı ve sekizinci hafta aralığı.
    const expected = level === 'member' ? 'bugün 5, 8 hafta sonra 1–8 arası' : 'bugün 32, 8 hafta sonra 13–33 arası';
    for (const view of LAYOUTS) {
      await t.test(`${level} · ${view}`, (inner) => {
        const { host } = mountPage(inner, { level, view });
        assert.deepEqual(pressed(host, 'Kapsam'), [{ mine: 'İşlerim', team: 'Ekibim', all: 'Tümü' }[focusOfLevel(level)]]);
        const value = textOf(host);
        assert.ok(!value.includes('NaN') && !value.includes('undefined') && !value.includes('Infinity') && !value.includes('null') && !value.includes('[object'));
        const horizon = value.indexOf(', 8 hafta sonra ');
        assert.ok(horizon >= 0, value.slice(0, 300));
        answers.add(value.slice(value.lastIndexOf('bugün ', horizon), value.indexOf(' arası', horizon) + ' arası'.length));
      });
    }
    assert.deepEqual([...answers], [expected], `${level}: düzenler farklı sayı söylemez`);
    const catalog = decisionCatalog(level);
    const main = { ufuk: 1, defter: 0, pano: 0 };
    for (const page of LAYOUTS) {
      const count = catalog.readyLayout(page).length + main[page];
      assert.ok(count >= 3 && count <= 6, `${level} ${page}: ${count}`);
    }
  }
});

test('kullanıcının kendi düzeni, görevi değişince de geçerli kalır', () => {
  const lead = decisionCatalog('lead');
  const stored = lead.storeLayout('', 'ufuk', [{ id: 'drivers', size: '6x4' }, { id: 'risk', size: '12x5' }]);
  for (const level of MANAGEMENT_LEVELS) {
    assert.deepEqual(decisionCatalog(level).layoutFor(stored, 'ufuk'), [{ id: 'drivers', size: '6x4' }, { id: 'risk', size: '12x5' }], level);
    assert.deepEqual(decisionCatalog(level).layoutFor(stored, 'pano'), decisionCatalog(level).readyLayout('pano'), 'düzenlenmeyen sayfa düzeyin önerisidir');
  }
});

test('her sorunun görünümü, sorusu ve simgesi vardır; gösterim anahtarları boyanmıştır', () => {
  const css = readdirSync(new URL('../src/app/styles/', import.meta.url)).map((file) => readFileSync(new URL(`../src/app/styles/${file}`, import.meta.url), 'utf8')).join('\n');
  const { widgets } = decisionCatalog('lead');
  assert.deepEqual(widgets.map((item) => item.id).sort(), Object.keys(DECISION_VIEWS).sort());
  // Renksiz tanımlanan anahtar, biten işin rengini taşır.
  assert.ok(css.split('.viz-key {').slice(1).some((rule) => rule.split('}')[0].includes('background: var(--status-done)')));
  for (const { id, name } of widgets) {
    const view = DECISION_VIEWS[id];
    assert.equal(view.question, name, 'katalogdaki ad, yönetim sorusunun kendisidir');
    assert.ok(name.endsWith('?'));
    for (const [legend] of view.legend ?? []) if (legend !== 'is-done') assert.ok(css.split('\n').some((line) => line.startsWith('.viz-key') && line.includes(`.${legend}`) ), `${id}: ${legend}`);
  }
});

test('tanınmayan düzen Ufuk’a, tanınmayan katman seçimi açık işe döner', () => {
  assert.deepEqual([undefined, 'eski', 'pano'].map(resolveDecisionLayout), ['ufuk', 'ufuk', 'pano']);
  assert.deepEqual(resolveLanes('yok', 'lead'), ['open']);
  assert.deepEqual(resolveLanes('groups,flow', 'member'), ['open', 'flow', 'groups']);
  assert.deepEqual(resolveLanes('', 'bilinmeyen'), resolveLanes('', 'member'));
  for (const level of MANAGEMENT_LEVELS) assert.ok(resolveLanes('', level).every((id) => LANES.some(([lane]) => lane === id)));
});

test('kırılım en az üç kolla açılır; kullanıcının seçimi her zaman geçerlidir', () => {
  const groups = (count) => Array.from({ length: count }, (_, id) => ({ id }));
  const available = { directorate: groups(2), department: groups(4), project: groups(9) };
  assert.equal(resolveBreakdown(null, available, 'sector'), 'department', 'iki direktörlük yerine dört müdürlük');
  assert.equal(resolveBreakdown('directorate', available, 'sector'), 'directorate');
  assert.equal(resolveBreakdown(null, { directorate: groups(2), project: groups(5) }, 'sector'), 'directorate', 'daha iç örgüt düzeyi yoksa ilki kalır');
  assert.equal(resolveBreakdown(null, available, 'lead'), 'project');
  assert.equal(resolveBreakdown('unit', {}, 'lead'), null);
  const kollar = breakdownsOf([{ task: { projectId: 'p1', assigneeIds: ['1', '4'] } }, { task: { projectId: 'p2', assigneeIds: ['1', '2'] } }], PEOPLE, PROJECTS);
  assert.deepEqual(Object.keys(kollar), ['unit', 'project'], 'tek kollu kırılım sunulmaz');
  assert.deepEqual(kollar.unit.map((group) => group.items.length), [2, 1], 'ortak iş her kolda bir kez sayılır');
});

/* ── Geçişler ────────────────────────────────────────────────── */

test('öteki sayfaların bağlantıları var olan bir soruya, kendi kapsamıyla gider', () => {
  const links = [...Object.values(HOME_VIEWS), ...Object.values(REPORT_VIEWS), ...Object.values(OUTLOOK_WIDGETS)].map((view) => view.link).filter(Boolean);
  assert.ok(links.length >= 5);
  for (const link of links) {
    assert.equal(link.view, 'karar');
    for (const [focus, expected] of [['mine', 'mine'], ['team', 'team'], ['projects', 'all'], [undefined, 'all']]) {
      const intent = link.intent({ focus });
      assert.ok(DECISION_VIEWS[intent.question], intent.question);
      assert.equal(intent.focus, expected);
    }
  }
  assert.equal(decisionLink('risk').label, 'Karar Destek');
});

test('gelen soru kendi kapsamı ve süresiyle, doğru yerde açılır; tanınmayan soru sayfayı bozmaz', (t) => {
  const page = mountPage(t, { intent: { question: 'aging', focus: 'all', horizon: 12 } });
  assert.deepEqual(pressed(page.host, 'Kapsam'), ['Tümü']);
  assert.deepEqual(pressed(page.host, 'Öngörü süresi'), ['12 hafta']);
  const dialog = document.querySelector('[role="dialog"]');
  assert.ok(textOf(dialog).includes('Hangi iş olağandan uzun sürüyor?'));
  click(button('Kapat', dialog));
  assert.equal(document.querySelector('[role="dialog"]'), null);
  page.update({ intent: { question: 'balance', focus: 'team' } });
  assert.deepEqual(pressed(page.host, 'Kapsam'), ['Ekibim']);
  assert.deepEqual(pressed(page.host, 'Görünüm'), ['Dengeleme']);
  assert.equal(document.querySelector('[role="dialog"]'), null, 'ana soru büyük çizimdedir; pencere açılmaz');
  page.update({ intent: { question: 'constructor', focus: 'herkes', horizon: 99 } });
  assert.deepEqual(pressed(page.host, 'Kapsam'), ['Ekibim']);
  assert.deepEqual(pressed(page.host, 'Öngörü süresi'), ['12 hafta']);
});

test('Ana sayfadaki öngörü, aynı kapsamda Karar Destek ile aynı cümleyi kurar', async (t) => {
  let sentence;
  await t.test('Karar Destek', (inner) => { sentence = textOf(mountPage(inner).host.querySelector('.course-head h2')); });
  await t.test('Ana sayfa', (inner) => {
    const home = mountPage(inner, { Component: DashboardView, focusPreference: 'team', layout: 'team:outlook', onFocusChange() {}, onNavigate: (...args) => { home.gone = args; } });
    assert.ok(textOf(home.host.querySelector('[data-widget="outlook"]')).includes(sentence), sentence);
    click(button('Karar Destek', home.host.querySelector('[data-widget="outlook"]')));
    assert.deepEqual(home.gone, ['karar', { question: 'outlook', focus: 'team' }]);
  });
});

/* ── Öngörü ──────────────────────────────────────────────────── */

test('sayfa değişince aynı görevlerin öngörüsü yeniden hesaplanmaz; tek görev, gün ya da süre değişince hesaplanır', () => {
  const ask = (change) => sharedOutlook({ tasks: TASKS, projects: PROJECTS, today: TODAY, horizon: 8, ...change });
  const first = ask();
  assert.equal(ask({ tasks: [...TASKS] }), first, 'her sayfa kendi dizisini kurar');
  const edited = [...TASKS.slice(0, -1), { ...TASKS.at(-1), targetFinish: null }];
  for (const change of [{ tasks: edited }, { tasks: TASKS.slice(0, -1) }, { horizon: 12 }, { projects: [...PROJECTS] }, { today: new Date(TODAY.getTime() + 864e5) }]) {
    assert.notEqual(ask(change), first, Object.keys(change)[0]);
  }
});

test('çizim klavyeyle gezilir, haftayı sesli okur ve Enter arkasındaki işleri açar', (t) => {
  const { host } = mountPage(t);
  const plot = host.querySelector('.flow-plot');
  act(() => plot.focus());
  key('ArrowRight', plot);
  const live = () => textOf(host.querySelector('.flow-chart [aria-live]'));
  assert.ok(live().includes('Orta değer 29, %80 aralık 24–35'));
  key('ArrowLeft', plot);
  key('ArrowLeft', plot);
  const count = outlook().recent.at(-2).done;
  assert.ok(count > 0 && live().includes(`Enter: Biten ${count} işi aç`));
  key('Enter', plot);
  assert.equal(document.querySelectorAll('.kpi-task-modal tbody tr').length, count);
});

test('geçmişi yetmeyen kullanıcıya sayı uydurulmaz; senaryo bölümü de sunulmaz', async (t) => {
  for (const view of LAYOUTS) {
    await t.test(view, (inner) => {
      const { host } = mountPage(inner, { level: 'member', tasks: TASKS.slice(0, 6), view });
      assert.ok(textOf(host).includes('öngörü için en az'));
      const value = textOf(host);
      assert.ok(!value.includes('hafta sonra') && !value.includes('Senaryolar') && !value.includes('Dengeleme'));
    });
  }
  await t.test('hiç görev yok', (inner) => assert.ok(textOf(mountPage(inner, { tasks: [] }).host).includes('Yetersiz veri')));
});

test('yalnız verisi ve yetkisi bulunan soru sunulur', () => {
  const ready = outlook();
  const none = { problem: null };
  assert.equal(applicableQuestions({ outlook: ready, groups: [1, 2], balance: { problem: {} } }).size, 13);
  const member = applicableQuestions({ outlook: ready, groups: [1], balance: none });
  for (const id of ['balance', 'frontier', 'moves', 'pressure']) assert.equal(member.has(id), false, id);
  const empty = sharedOutlook({ tasks: [], today: TODAY });
  assert.deepEqual([...applicableQuestions({ outlook: empty, groups: [], balance: none })], ['outlook', 'risk', 'aging']);
});

/** Her veri kümesi, düzenlerin ve alanların tamamında gezilir; hiçbir yazı ya da çizim tanımsız değer taşımaz. */
const uzunAd = 'Entegre Lojistik Destek Şartnamesi Hazırlığı, Gözden Geçirmesi ve Müşteri Görüşlerinin İşlenmesi ';
const VERILER = {
  'tek görev': () => TASKS.slice(0, 1),
  'seyrek geçmiş': () => TASKS.filter((_, index) => index % 9 === 0),
  'yalnız biten iş': () => TASKS.filter((item) => item.actualFinish),
  'yalnız açık iş': () => TASKS.filter((item) => !item.actualFinish),
  'terminsiz işler': () => TASKS.map((item) => ({ ...item, targetFinish: null })),
  'oluşturma tarihi eksik': () => TASKS.map((item, index) => (index % 3 ? item : { ...item, createdAt: null })),
  'bitiş tarihi eksik biten iş': () => TASKS.map((item, index) => (item.actualFinish && index % 4 === 0 ? { ...item, actualFinish: null } : item)),
  'yeniden açılan iş': () => TASKS.map((item, index) => (item.actualFinish && index % 5 === 0 ? { ...item, status: 'in_progress' } : item)),
  'geçersiz ilişki': () => TASKS.map((item, index) => (index % 6 ? item : { ...item, deps: [{ id: 'yok', type: 'FS', lag: 0 }] })),
  'tekrarlayan işler': () => TASKS.map((item, index) => (index % 2 ? item : { ...item, recurrence: { frequency: 'weekly', interval: 1 } })),
  'sorumlusuz işler': () => TASKS.map((item) => ({ ...item, assigneeIds: [], sorumlu: [] })),
  'tek kişinin üstünde': () => TASKS.map((item) => ({ ...item, assigneeIds: ['2'], sorumlu: ['Bora Demir'] })),
  'ani iş artışı': () => [...TASKS, ...Array.from({ length: 90 }, (_, index) => ({ ...TASKS.at(-1), id: `ani${index}`, task: `Ani ${index}`, createdAt: TODAY }))],
  'duran akış': () => TASKS.filter((item) => item.createdAt < new Date(2026, 9, 1)),
  'uzun Türkçe adlar': () => TASKS.map((item) => ({ ...item, task: `${uzunAd}${item.id}` })),
  'çok eski ve çok uzak tarihler': () => TASKS.map((item, index) => (index % 7 ? item : { ...item, createdAt: new Date(2001, 0, 5), targetFinish: new Date(2060, 5, 1) })),
  'kısmi görünen proje': () => TASKS
};

test('veri değişkelerinin tamamında üç düzen de doğru ve boşluksuz okunur', async (t) => {
  for (const [name, build] of Object.entries(VERILER)) {
    const tasks = build();
    const state = name === 'kısmi görünen proje' ? { projects: PROJECTS.map((project) => ({ ...project, accessLevel: 'PARTIAL' })) } : {};
    for (const view of LAYOUTS) {
      await t.test(`${name} · ${view}`, async (inner) => {
        const { host } = mountPage(inner, { tasks, view, state });
        const steps = view === 'defter' ? [...host.querySelectorAll('.ledger-row > button:first-child')].map((_, index) => () => host.querySelectorAll('.ledger-row > button:first-child')[index])
          : [...host.querySelectorAll('.course-head .seg > *, .decision-tabs > button')].map((_, index) => () => host.querySelectorAll('.course-head .seg > *, .decision-tabs > button')[index]);
        if (name === 'uzun Türkçe adlar') assert.ok(steps.length >= 3, 'bütün alanlar gezilir');
        for (const step of [null, ...steps]) {
          if (step) { click(step()); await settle(); }
          const drawn = `${textOf(host)} ${[...host.querySelectorAll('svg *, [style]')].map((node) => ['d', 'x', 'y', 'width', 'height', 'cx', 'cy', 'transform', 'style'].map((key) => node.getAttribute(key) ?? '').join(' ')).join(' ')}`;
          assert.ok(!drawn.includes('NaN') && !drawn.includes('undefined') && !drawn.includes('Infinity') && !drawn.includes('[object'));
          assert.ok(textOf(host).length > 60);
        }
      });
    }
  }
});

/* ── Senaryo ─────────────────────────────────────────────────── */

const slide = (label, value, scope) => {
  const input = [...scope.querySelectorAll('input[type="range"]')].find((node) => node.getAttribute('aria-label') === label || node.labels[0]?.textContent.trim() === label);
  assert.ok(input, `${label} sürgüsü bulunmalıdır`);
  enter(input, String(value));
};

test('birden çok kişinin yokluğu birlikte denenir, tek tek çıkarılır; hiçbir kayıt değişmez', async (t) => {
  for (const view of LAYOUTS) {
    await t.test(view, (inner) => {
      const { host, calls } = mountPage(inner, { view, intent: { question: 'scenario' } });
      const group = () => host.querySelector('[aria-label="Yokluğu denenen kişiler"]');
      const add = (name) => {
        click(group().querySelector('[aria-label="Yokluğu denenecek kişi ekle"]'));
        const option = [...document.querySelectorAll('[role="option"]')].find((node) => node.textContent.includes(name));
        assert.ok(option, `${name} seçenekte olmalıdır`);
        click(option);
      };
      const completed = outlook().items.filter(({ finish }) => finish != null && finish >= -83);
      const lost = (...people) => {
        const share = completed.filter(({ task }) => people.includes(task.assigneeIds[0])).length / completed.length;
        const percent = Math.round(100 * share);
        assert.ok(textOf(group()).includes(`tempo %${percent} azalır`));
        return percent;
      };
      add('Bora Demir');
      const one = lost('2');
      add('Can Kaya');
      add('Derya Şen');
      assert.deepEqual([...group().querySelectorAll('.away-people span:not([class])')].map((node) => node.textContent), ['Bora Demir', 'Can Kaya', 'Derya Şen']);
      const three = lost('2', '3', '4');
      const parts = [...group().querySelectorAll('.away-people small')].map((node) => Number(node.textContent.slice(1)));
      assert.ok(Math.abs(three - parts.reduce((sum, value) => sum + value, 0)) <= 2, `${three} ≈ ${parts}`);
      assert.ok(textOf(group().querySelector('output')).includes('4 hafta'), 'süre hepsi için ortaktır');
      slide('Yokluk süresi', 6, group());
      assert.ok(textOf(group().querySelector('output')).includes('6 hafta'));
      assert.ok(textOf(host).includes('Senaryo A: 8 hafta sonra 33 iş daha fazla'));
      click(button('Can Kaya: çıkar', group()));
      const two = lost('2', '4');
      assert.ok(two < three && two > one);
      click(button('Bora Demir: çıkar', group()));
      click(button('Derya Şen: çıkar', group()));
      assert.equal(group().querySelector('.away-people'), null);
      assert.ok(textOf(group().querySelector('output')).includes('Yok'));
      assert.ok(!textOf(host).includes('iş daha fazla'));
      assert.deepEqual(calls.saved, []);
    });
  }
});

test('en çok üç senaryo kurulur; her biri kendi varsayımını taşır, kaldırılan gider', (t) => {
  const { host } = mountPage(t, { intent: { question: 'scenario' } });
  const tabs = () => [...host.querySelectorAll('.levers-tabs button')].map((node) => node.textContent.trim() || node.getAttribute('aria-label'));
  slide('Gelen iş', 40, host);
  click(button('Senaryo ekle', host));
  slide('Gelen iş', -30, host);
  slide('Tempo', 20, host);
  click(button('Senaryo ekle', host));
  assert.deepEqual(tabs(), ['Senaryo A', 'Senaryo B', 'Senaryo C']);
  const table = host.querySelector('.scenario-table');
  assert.deepEqual([...table.querySelectorAll('thead th')].slice(1).map((node) => node.textContent), ['Bugünkü gidiş', 'Senaryo A', 'Senaryo B', 'Senaryo C']);
  const deltas = [...table.querySelectorAll('tbody tr')][0].querySelectorAll('small');
  assert.ok(deltas[0].textContent.startsWith('+'));
  assert.ok(deltas[1].textContent.startsWith('−'));
  click(button('Senaryo A', host));
  click(button('Kaldır', host));
  assert.deepEqual(tabs(), ['Senaryo A', 'Senaryo B', 'Senaryo ekle']);
  click(button('Sıfırla', host));
  assert.ok(textOf(host.querySelector('.course-head h2')).includes('Bir varsayımı değiştirin'));
});

/* ── Dengeleme ───────────────────────────────────────────────── */

test('öneri kendiliğinden kayıt değiştirmez; Devret yalnız o işi, bilinen kayıt yoluyla aktarır', async (t) => {
  for (const view of LAYOUTS) {
    await t.test(view, async (inner) => {
      const { host, calls } = mountPage(inner, { view, intent: { question: 'balance' } });
      await settle();
      const moves = [...host.querySelectorAll('.move-list li')];
      assert.ok(moves.length > 1, textOf(host).slice(0, 400));
      assert.deepEqual(calls.saved, []);
      const [first] = moves;
      const name = first.querySelector('.move-task b').textContent;
      const task = TASKS.find((item) => item.task === name);
      click([...first.querySelectorAll('button')].find((node) => node.textContent === 'Devret'));
      await settle();
      assert.equal(calls.saved.length, 0, 'onaydan önce yazılmaz');
      click(button('Devri onayla', host));
      await settle();
      assert.equal(calls.saved.length, 1, 'tek onay tek işi aktarır');
      const [[edit, ...more], options] = calls.saved[0];
      assert.deepEqual([more.length, edit.id, edit.version, options], [0, task.id, task.version, { taskId: task.id, external: true }]);
      assert.deepEqual(Object.keys(edit.patch), ['assigneeIds'], 'termin, durum ya da plan değişmez');
      assert.equal(edit.patch.assigneeIds.length, 1);
      assert.notDeepEqual(edit.patch.assigneeIds, task.assigneeIds);
      assert.ok(textOf(host).split(`“${name}” `).at(1)?.includes(' üzerine devredildi'));
    });
  }
});

test('kaydedilemeyen devir başarı gibi gösterilmez', async (t) => {
  const { host } = mountPage(t, { intent: { question: 'balance' }, saveTaskEdits: () => ({ ok: false, error: { message: 'Görev başka biri tarafından değiştirildi.' } }) });
  await settle();
  click(button('Devret', host));
  click(button('Devri onayla', host));
  await settle();
  assert.ok(textOf(host).includes('Görev başka biri tarafından değiştirildi.'));
  assert.ok(!textOf(host).includes('üzerine devredildi'));
});

test('sayılan haftalara sığmayan kuyruk kesin süreymiş gibi yazılmaz', async (t) => {
  const pile = Array.from({ length: 260 }, (_, index) => ({ ...TASKS[0], ...gorev(`k${index}`, { created: -40, due: -1 - (index % 30) }), task: `Biriken iş ${index}`, status: 'todo', actualFinish: null, assigneeIds: ['1'] }));
  for (const view of LAYOUTS) await t.test(view, async (inner) => {
    const { host } = mountPage(inner, { view, tasks: [...TASKS, ...pile], intent: { question: 'balance' } });
    await settle();
    assert.ok(textOf(host).includes('beklenen toplam gecikme 6181+ haftadan 4341+ haftaya iner'));
    assert.ok(textOf(host.querySelector('.move-list')).includes('işlerini 26 haftadan uzun sürede'));
    assert.ok(!textOf(host.querySelector('.move-list')).includes('işlerini 26 haftada,'));
    if (view === 'ufuk') assert.ok(textOf(host).includes('1 kişinin işi 26 haftaya sığmıyor; + işaretli gecikme en az o kadardır.'));
    else assert.ok([...host.querySelectorAll('.balance-rows li')].some((node) => node.textContent.includes('gecikme 6120+')), 'alt sınır olan gecikme + ile yazılır');
  });
});

test('açıklama yalnız çizilen işaretleri yazar; öngörü, senaryo ya da karşılaştırma yoksa adları da yoktur', async (t) => {
  const legendsOf = (host) => [...host.querySelectorAll('.widget-legend')].map((list) => [...list.children].map((node) => node.textContent));
  const recent = Array.from({ length: 24 }, (_, index) => ({ ...TASKS[index], ...gorev(`y${index}`, { created: -20, finish: index % 2 ? -5 : null, due: 4 }), assigneeIds: ['1'] }));
  for (const view of ['ufuk', 'pano']) await t.test(`kısa geçmiş, ${view}`, (inner) => {
    const [first] = legendsOf(mountPage(inner, { view, tasks: recent }).host);
    assert.ok(first.includes('Gözlenen') && !first.some((name) => name.includes('Öngörü') || name.includes('aralık') || name.includes('Beklenen')), String(first));
  });
  await t.test('senaryo kurulmadan', (inner) => {
    const [first] = legendsOf(mountPage(inner, { intent: { question: 'scenario' } }).host);
    assert.ok(first.includes('Bugünkü gidiş') && first.includes('Hedef') && !first.includes('Senaryo'), String(first));
  });
  await t.test('karşılaştırılacak iş yok', (inner) => {
    const names = legendsOf(mountPage(inner, { tasks: recent }).host).flat();
    assert.ok(names.includes('İşin yaşı') && !names.includes('Olağandan uzun'), String(names));
  });
});

test('açıklama, dar çizimde görünmeyen haftanın ve sığmayan satırın işaretini yazmaz', async (t) => {
  const isi = (id, gunler) => ({ ...TASKS[0], ...gorev(id, gunler), assigneeIds: ['1'] });
  const haftalik = (gelissiz) => Array.from({ length: 24 }, (_, week) => [0, 1].map((index) => isi(`h${week}-${index}`, { created: gelissiz(week) ? null : -7 * week - 1, finish: -7 * week }))).flat();
  const catalog = decisionCatalog('lead');
  const pano = (ids) => ({ view: 'pano', layout: catalog.storeLayout('', decisionPage('pano', 'forecast'), ids.map((id) => ({ id, size: '6x5' }))) });
  const adlar = (kok) => [...kok.querySelectorAll('.widget-legend li')].map((node) => node.textContent);
  const kart = (host, id) => adlar(host.querySelector(`[data-widget="${id}"]`));
  const eski = haftalik((week) => week === 15);
  for (const [width, gorunur] of [[400, false], [1100, true]]) {
    await t.test(`ufuk, ${width}`, (inner) => {
      const { host } = mountPage(inner, { view: 'ufuk', lanes: 'open,flow', tasks: eski, width });
      assert.equal(adlar(host.querySelector('.course-surface')).includes('Gelişi bilinmeyen'), gorunur);
    });
    await t.test(`pano, ${width}`, (inner) => {
      const { host } = mountPage(inner, { ...pano(['rates']), tasks: eski, width });
      assert.equal(kart(host, 'rates').includes('Gelişi bilinmeyen'), gorunur);
    });
    await t.test(`defter, ${width}`, (inner) => {
      const { host } = mountPage(inner, { view: 'defter', tasks: eski, width, intent: { question: 'rates', focus: 'all' } });
      assert.equal(adlar(host.querySelector('.stage-question')).includes('Gelişi bilinmeyen'), gorunur);
    });
    await t.test(`gelişi yalnız eski haftalarda bilinen iş, ${width}`, (inner) => {
      const { host } = mountPage(inner, { ...pano(['change']), tasks: haftalik((week) => week < 14), width });
      assert.deepEqual([kart(host, 'change').includes('Gelen'), kart(host, 'change').includes('Biten')], [gorunur, true]);
    });
    await t.test(`gelen iş sütunu, ${width}`, (inner) => {
      const eskide = haftalik((week) => week < 14);
      const { host } = mountPage(inner, { ...pano(['rates']), tasks: eskide, width });
      assert.deepEqual([kart(host, 'rates').includes('Gelen'), kart(host, 'rates').includes('Biten')], [gorunur, true]);
    });
    await t.test(`ufukta gelen iş sütunu, ${width}`, (inner) => {
      const { host } = mountPage(inner, { view: 'ufuk', lanes: 'open,flow', tasks: haftalik((week) => week < 14), width });
      const yuzey = adlar(host.querySelector('.course-surface'));
      assert.deepEqual([yuzey.includes('Gelen'), yuzey.includes('Biten')], [gorunur, true]);
    });
  }
  await t.test('sığmayan satır', (inner) => {
    // En az görülen yaştaki işler başta durur: tekrarlayanların çoğu hâlâ açık olduğundan yarılanma süreleri yoktur, yeni gelen olağan işlerinki vardır.
    const gelis = gorev('g', { finish: -40 }).actualFinish;
    const tekrar = Array.from({ length: 20 }, (_, index) => ({ ...isi(`t${index}`, { created: -40, finish: index < 8 ? -38 : null }), recurrenceParentId: 'd', recurrenceOccurrenceDate: gelis }));
    const olagan = Array.from({ length: 44 }, (_, index) => isi(`o${index}`, index < 40 ? { created: -60, finish: index < 2 ? -59 : -30 } : { created: -6 }));
    const { host } = mountPage(inner, { ...pano(['aging']), tasks: [...tekrar, ...olagan] });
    const gizli = kart(host, 'aging');
    click(host.querySelector('[data-widget="aging"] .widget-more'));
    const acik = adlar(document.querySelector('.widget-window'));
    assert.deepEqual([gizli.includes('Benzerlerin yarısı bitti'), acik.includes('Benzerlerin yarısı bitti')], [false, true], `${gizli} | ${acik}`);
  });
});

test('hiç kayıt yoksa büyük çizim yerine nedeni, hiç termin yoksa teslim yokmuş gibi değil eksiği söylenir', async (t) => {
  await t.test('kayıt yok', (inner) => {
    const { host } = mountPage(inner, { tasks: [] });
    assert.equal(host.querySelector('.course-main'), null);
    assert.ok(textOf(host).includes('Son 52 haftada günü bilinen gelen ya da biten iş yok; öngörü için en az 12 haftalık kayıt gerekir.'));
  });
  await t.test('geliş günü yazılı değil', (inner) => {
    const { host } = mountPage(inner, { tasks: TASKS.map((task) => ({ ...task, createdAt: null, status: 'todo', actualFinish: null, assigneeIds: ['1'] })) });
    assert.ok(textOf(host).includes('günü bilinen gelen ya da biten iş yok'));
    assert.ok(textOf(host.querySelector('[data-widget="aging"]')).includes('Açık işlerin geldiği gün yazılı değil'));
    const value = textOf(host);
    assert.ok(!value.includes('Açık iş yok') && !value.includes('kadar biten iş yok'), 'gelmiş gün bilinmiyor diye iş yok denmez');
  });
  await t.test('termin yok', (inner) => {
    const { host } = mountPage(inner, { tasks: TASKS.map((task) => ({ ...task, targetFinish: null })) });
    assert.ok(textOf(host).includes('Açık işlerin hiçbirinde termin yok; gecikme riski hesaplanamaz'));
    assert.equal(textOf(host.querySelector('[data-widget="risk"] .widget-body')), 'Açık işlerin hiçbirinde termin yok.');
    assert.ok(!textOf(host).includes('gün içinde teslim yok'));
    const value = textOf(host.querySelector('.course-surface'));
    assert.ok(!value.includes('Teslimler') && !value.includes('Termini gelen'), 'boş katman ne çizilir ne sunulur');
  });
});

test('bütün işler bittiyse yaş sorusu eksik veri değil açık iş olmadığını söyler', () => {
  assert.equal(agingAnswer({ open: [], aging: { rows: [] } }), 'Açık iş yok');
});

test('seyrek gelen iş için olağan aralık uydurulmaz; öteki sayı kendi aralığıyla çizilir', (t) => {
  const steady = Array.from({ length: 26 }, (_, week) => Array.from({ length: 2 + (week % 3) }, (_, index) => ({ ...TASKS[0], ...gorev(`s${week}-${index}`, { created: -400, finish: -week * 7 - 1, due: -week * 7 }) }))).flat();
  const rare = [30, 90].map((day) => ({ ...TASKS[0], ...gorev(`n${day}`, { created: -day }) }));
  const { control } = outlook([...steady, ...rare]);
  assert.equal(control.incoming, null);
  assert.ok(control.done.high > control.done.low);
  const { host } = mountPage(t, { view: 'defter', tasks: [...steady, ...rare].map((task) => ({ ...task, assigneeIds: ['1'] })), intent: { question: 'change' } });
  assert.ok(textOf(host.querySelector('.stage-body')).includes('Olağan aralık için çok seyrek'));
  assert.equal(host.querySelectorAll('.stage-body .flow-usual').length, 1);
  assert.equal(outlook(rare).control, null, 'iki sayı da seyrekse soru hiç sunulmaz');
});

test('atama yetkisi olmayan kullanıcı dengelemeyi görmez; bağlantıyla gelse de açılmaz', (t) => {
  const { host } = mountPage(t, { level: 'member', intent: { question: 'balance', focus: 'all' } });
  assert.deepEqual(pressed(host, 'Görünüm'), ['Öngörü']);
  const value = textOf(host);
  assert.ok(!value.includes('Dengeleme') && !value.includes('Devret'));
});

test('dışarıda bırakılan kişi önerilerden çıkar', async (t) => {
  const { host } = mountPage(t, { view: 'defter', intent: { question: 'balance' } });
  await settle();
  const takers = () => new Set([...host.querySelectorAll('.move-way')].map((node) => node.lastChild.lastChild.textContent));
  const [name] = takers();
  click(button(`${name}: yeni iş alabilir`, host));
  await settle();
  assert.equal(button(`${name}: yeni iş alabilir`, host).getAttribute('aria-pressed'), 'false');
  assert.ok(takers().size && !takers().has(name));
});

/* ── Bilgin ve metin ─────────────────────────────────────────── */

test('Bilgin kapalıyken sayfa eksiksizdir; açıkken yalnız düğmeyle, ekrandaki sayı gönderilmeden sorulur', async (t) => {
  for (const view of LAYOUTS) {
    await t.test(view, (inner) => {
      const page = mountPage(inner, { view });
      const plain = textOf(page.host);
      assert.ok(!plain.includes('Bilgin'));
      const asked = [];
      page.update({ onAsk: (draft) => asked.push(draft) });
      assert.deepEqual(asked, [], 'sayfa açılınca soru sorulmaz');
      assert.equal(textOf(page.host).split('Bilgin ile değerlendir').join(''), plain, 'sayılar ve cümleler aynıdır');
      click(button('Bilgin ile değerlendir', page.host));
      assert.equal(asked.length, 1);
      assert.equal(asked[0], 'Ekibimdeki açık iş önümüzdeki 8 haftada nasıl değişir? Öngörünün güvenini de değerlendir.', 'yalnız öngörü süresi yazılır');
    });
  }
});

test('Pano ana yanıtı iki kez yazmaz; bileşen çıkarılınca yanıt başlıkta kalır', (t) => {
  const { host, update } = mountPage(t, { view: 'pano' });
  assert.ok(host.querySelector('.board-head h2.sr-only'));
  update({ layout: decisionCatalog('lead').storeLayout('', 'pano', [{ id: 'risk' }]) });
  assert.equal(host.querySelector('.board-head h2').className, '');
});

test('benzetim olasılığı kesinlik gibi yazılmaz', () => {
  assert.deepEqual([0, 0.004, 0.031, 0.8, 0.999, 1].map(chanceOf), ['<%1', '<%1', '%3', '%80', '>%99', '>%99']);
});

test('hazır Bilgin cümlesi kapsama uyar; Bilgin’in kanıtı olmayan soruda düğme yoktur', (t) => {
  const asked = Object.keys(DECISION_VIEWS).filter((id) => questionForAssistant(id, { focus: 'team', horizon: 8 }));
  assert.deepEqual(asked.sort(), ['balance', 'outlook', 'pressure', 'rates', 'risk']);
  for (const id of asked) {
    for (const [focus, owner] of [['mine', 'Üzerimdeki'], ['team', 'Ekibimdeki'], ['all', 'Görebildiğim']]) {
      const text = questionForAssistant(id, { focus, horizon: 12 });
      assert.ok(text.endsWith('?') || text.endsWith('.'));
      if (id !== 'balance') assert.ok(text.startsWith(owner), `${id}: ${text}`);
    }
  }
  const page = mountPage(t, { onAsk() {} });
  assert.ok(button('Bilgin ile değerlendir', page.host));
  click(button('Senaryolar', page.host));
  assert.deepEqual(pressed(page.host, 'Görünüm'), ['Senaryolar']);
  assert.ok(!textOf(page.host).includes('Bilgin'));
  assert.deepEqual([signed(2.84), signed(-3), signed(0), signedPercent(12.4), signedPercent(-7)], ['+2,8', '−3', '0', '+%12', '−%7']);
});

/* ── Kapsam, eski kayıt ve geçişler ──────────────────────────── */

const ortakSuzgec = (host) => JSON.parse(host.querySelector('[data-ortak]').getAttribute('data-ortak'));
const anahtar = (...parts) => orgKeyFor({ organization: { directorate: parts[0], department: parts[1], unit: parts[2] } }, ['directorate', 'department', 'unit'][parts.length - 1]);
const birim = (unit) => ({ directorate: anahtar('Yazılım'), department: anahtar('Yazılım', 'Uçuş'), unit: anahtar('Yazılım', 'Uçuş', unit) });
const BOS = createEmptyOrgFilter();

test('gelen kurumsal kapsam yalnız bu sayfada geçerlidir; ortak süzgeç ne silinir ne değişir', (t) => {
  const own = birim('Sınama');
  const page = mountPage(t, { organization: own, intent: { question: 'outlook', focus: 'all', organization: BOS } });
  const whole = `bugün ${TASKS.filter((task) => !task.actualFinish).length},`;
  assert.ok(textOf(page.host).includes(whole), 'boş kapsam bütün işleri sorar');
  assert.deepEqual(ortakSuzgec(page.host), own);
  page.update({ intent: { question: 'outlook', focus: 'all', organization: birim('Benzetim') } });
  assert.ok(textOf(page.host).includes(`bugün ${TASKS.filter((task) => !task.actualFinish && task.assigneeIds[0] === '5').length},`));
  page.update({ intent: null });
  assert.ok(!textOf(page.host).includes(whole), 'niyet tüketilince kapsam yerinde kalır');
  assert.deepEqual(ortakSuzgec(page.host), own);
  page.update({ intent: { question: 'outlook', focus: 'all' } });
  assert.ok(textOf(page.host).includes(`bugün ${TASKS.filter((task) => !task.actualFinish && task.assigneeIds[0] === '4').length},`), 'kapsam taşımayan geçiş ortak süzgeci okur');
});

test('işi olmayan birim seçili kalır; kapsam üst birime genişlemez', (t) => {
  const tasks = TASKS.filter((task) => task.assigneeIds[0] !== '4');
  const empty = birim('Sınama');
  const { host } = mountPage(t, { tasks, organization: empty, intent: { focus: 'all' } });
  assert.deepEqual(ortakSuzgec(host), empty);
  assert.ok(textOf(host).includes('günü bilinen gelen ya da biten iş yok'));
});

test('yalnız adla kayıtlı eski iş sorumlusunun yükündedir ve taşınmaz', async (t) => {
  const tasks = TASKS.map((task) => (task.assigneeIds[0] === '2' ? { ...task, assigneeIds: [] } : task));
  const queue = (host) => [...host.querySelectorAll('.balance-rows li')].find((node) => node.textContent.includes('Bora Demir')).querySelector('.balance-count b').firstChild.textContent;
  let expected;
  await t.test('kimlikli', async (inner) => { const { host } = mountPage(inner, { view: 'defter', intent: { question: 'balance' } }); await settle(); expected = parseInt(queue(host), 10); });
  await t.test('adla', async (inner) => {
    const { host } = mountPage(inner, { view: 'defter', tasks, intent: { question: 'balance' } });
    await settle();
    assert.equal(parseInt(queue(host), 10), expected);
    assert.ok([...host.querySelectorAll('.move-way')].every((node) => !node.firstChild.textContent.includes('Bora Demir')), 'kimliği eksik kayıt önerilmez');
  });
});

test('Ana sayfa belirlenemeyen ekibin yerine bütün işlerin öngörüsünü göstermez; eski kaydı da sayar', async (t) => {
  const home = { Component: DashboardView, layout: 'team:outlook,lateness;mine:outlook', onFocusChange() {}, onNavigate() {} };
  await t.test('ekip bilinmiyor', (inner) => {
    const people = PEOPLE.map(({ organization, ...person }) => person);
    const { host } = mountPage(inner, { ...home, level: 'member', focusPreference: 'team', state: { people, currentUser: { ...people[0], role: 'Mühendis' } } });
    const card = host.querySelector('[data-widget="outlook"]');
    assert.ok(textOf(card).includes('Ekip kapsamı belirlenemedi'));
    assert.equal(card.querySelector('.flow-plot'), null);
  });
  await t.test('eski kayıt', (inner) => {
    const tasks = TASKS.map((task) => (task.assigneeIds[0] === '1' ? { ...task, assigneeIds: [] } : task));
    const { host } = mountPage(inner, { ...home, tasks, level: 'member', focusPreference: 'mine' });
    assert.ok(textOf(host.querySelector('[data-widget="outlook"]')).includes('bugün 5, 8 hafta sonra 1–8 arası'));
  });
});

test('Ana sayfadaki öngörü sınırlı güveni nedeniyle birlikte, büyütülünce de yazar', (t) => {
  const tasks = TASKS.filter((task) => !task.actualFinish || new Date(task.createdAt) > new Date(2026, 8, 25));
  const model = outlook(tasks);
  assert.deepEqual([model.readiness.state, Boolean(model.forecast)], ['limited', true]);
  const { host } = mountPage(t, { Component: DashboardView, tasks, layout: 'team:outlook', focusPreference: 'team', onFocusChange() {}, onNavigate() {} });
  const card = host.querySelector('[data-widget="outlook"]');
  const sentence = reasonText(model.readiness.reasons[0]);
  assert.ok(textOf(card.querySelector('.forecast-limits')).includes(`Sınırlı güven. ${sentence}`));
  click(card.querySelector('[data-widget-enlarge]'));
  assert.ok(textOf(document.querySelector('[role="dialog"]')).includes(sentence));
});

test('yönetim kapsamı olmayan çalışana Bilgin için ekip sorusu hazırlanmaz', (t) => {
  const { host } = mountPage(t, { level: 'member', onAsk() {}, intent: { focus: 'team' } });
  assert.deepEqual(pressed(host, 'Kapsam'), ['Ekibim']);
  assert.ok(!textOf(host).includes('Bilgin') && !textOf(host).includes('Ekip kapsamı belirlenemedi'));
  click([...host.querySelectorAll('[aria-label="Kapsam"] button')].find((node) => node.textContent.trim() === 'İşlerim'));
  assert.ok(button('Bilgin ile değerlendir', host));
});

test('hiç iş bitirmemiş ekipte dengeleme sayfası nedenini söyler', async (t) => {
  const tasks = PEOPLE.map((person) => ({ ...TASKS[0], ...gorev(`y${person.id}`, { created: -3, due: 1, assigneeIds: [person.id], sorumlu: [person.name] }) }));
  for (const view of LAYOUTS) await t.test(view, async (inner) => {
    const { host } = mountPage(inner, { view, tasks, intent: { question: 'balance', focus: 'team' } });
    await settle();
    assert.ok(textOf(host).includes('son 12 haftada biten iş yok; tempo bilinmediği için taşıma önerisi hesaplanamıyor'), textOf(host).slice(0, 300));
    assert.equal(host.querySelector('.move-list'), null);
  });
});

/* ── Dengeleme seçimi ────────────────────────────────────────── */

test('taşıma seçimi yalnız ait olduğu sorunda geçerlidir; sıfır seçim hesabın sonucu gibi yazılmaz', async (t) => {
  const page = mountPage(t, { intent: { question: 'balance' } });
  await settle();
  slide('Taşıma seçeneği', 0, page.host);
  assert.ok(textOf(page.host.querySelector('.move-list')).includes('Taşıma seçilmedi.'));
  assert.ok(!textOf(page.host).includes('Taşınması gereken iş yok') && !textOf(page.host).includes('Taşınacak iş yok'));
  page.update({}, { tasks: TASKS.filter((task) => task.id !== 'yuk0') });
  await settle();
  assert.ok(page.host.querySelectorAll('.move-list li').length > 0, 'yeni sorun kendi önerisiyle açılır');
});

test('taşan kuyrukta kaydırıcı gecikmenin alt sınır olduğunu sesli söyler', async (t) => {
  const pile = Array.from({ length: 260 }, (_, index) => ({ ...TASKS[0], ...gorev(`k${index}`, { created: -40, due: -1 - (index % 30) }), task: `Biriken iş ${index}`, assigneeIds: ['1'] }));
  const { host } = mountPage(t, { tasks: [...TASKS, ...pile], intent: { question: 'balance' } });
  await settle();
  assert.ok(host.querySelector('[aria-label="Taşıma seçeneği"]').getAttribute('aria-valuetext').includes('taşıma, en az 4341 hafta gecikme'));
});

/** Beş kişiye dağılmış, çözümü dilimlere bölünecek kadar çok açık iş. */
const KALABALIK = [...TASKS, ...Array.from({ length: 1700 }, (_, index) => ({ ...TASKS[0], ...gorev(`c${index}`, { created: -6, due: 1 + (index % 40), assigneeIds: [index % 3 ? '4' : String(1 + (index % 5))] }), task: `Kalabalık iş ${index}`, sorumlu: [] }))];
const bekle = async (ready) => { for (let round = 0; round < 150 && !ready(); round += 1) await settle(); assert.ok(ready(), 'beklenen durum oluşmadı'); };

test('büyük ekipte hesap, panodaki tek bileşen tablodayken de başlar; beklerken bunu yazar', async (t) => {
  const catalog = decisionCatalog('lead');
  const page = 'pano-denge';
  const { host } = mountPage(t, { view: 'pano', tasks: KALABALIK, layout: catalog.storeLayout('', page, [{ id: 'frontier', size: '5x5' }]), intent: { question: 'balance' } });
  click(host.querySelector('[data-widget="frontier"] [aria-label$="tabloyu göster"]'));
  assert.ok(host.querySelector('[data-widget="frontier"] table'));
  await bekle(() => textOf(host.querySelector('.board-head')).includes('Öneri hesaplanıyor…'));
  await bekle(() => !textOf(host.querySelector('[data-widget="frontier"] table')).includes('Kayıt yok'));
  assert.ok(!textOf(host).includes('Öneriyi görmek için açın'));
});

test('kapsamdan çıkan kişi ve iş, yeni öneri hesaplanırken ekranda kalmaz; kişi seçimi eski satırda da çalışır', async (t) => {
  const { host, update } = mountPage(t, { view: 'pano', tasks: KALABALIK, intent: { question: 'balance' } });
  const rows = () => [...host.querySelectorAll('.balance-rows li')];
  const pick = () => rows()[0].querySelector('.balance-pick');
  await bekle(() => rows().length === 5);
  const before = pick().getAttribute('aria-pressed');
  click(pick());
  assert.equal(rows().length, 5, 'yalnız seçim değişince önceki öneri beklerken durur');
  assert.notEqual(pick().getAttribute('aria-pressed'), before);
  await bekle(() => !textOf(host).includes('Öneri yeniden hesaplanıyor…'));
  assert.ok(textOf(host).includes('Derya Şen'));
  update({}, { assignmentScopeSicils: ['1', '2', '3', '5'], tasks: [...KALABALIK, ...KALABALIK.slice(-1700).map((task) => ({ ...task, id: `${task.id}-ek`, assigneeIds: ['1'] }))] });
  assert.equal(rows().length, 0);
  assert.equal(host.querySelector('.move-list'), null);
  await bekle(() => rows().length === 4);
  assert.ok(!textOf(host.querySelector('.balance-rows')).includes('Derya Şen'));
});

test('kendini kaldıran düğmeler klavye odağını sayfanın başına düşürmez', async (t) => {
  const { host } = mountPage(t, { intent: { question: 'balance' }, lanes: 'open' });
  await settle();
  const press = (node) => { act(() => node.focus()); click(node); };
  slide('Taşıma seçeneği', 0, host);
  press(button('Öneriye dön', host));
  assert.equal(document.activeElement, host.querySelector('[aria-label="Taşıma seçeneği"]'));
  press(button('Devret', host));
  press(button('Vazgeç', host));
  assert.equal(textOf(document.activeElement), 'Devret');
  click(button('Öngörü', host));
  const menu = host.querySelector('.lane-menu');
  act(() => { menu.open = true; });
  press(button('Önerilene dön', menu));
  assert.equal(document.activeElement, menu.querySelector('summary'));
});

test('büyütülmüş çizimde Escape önce haftayı bırakır; başka sayfadan açılan pencere kapanınca odak sayfada kalır', async (t) => {
  const { host } = mountPage(t, { intent: { question: 'rates', focus: 'all' } });
  const dialog = () => document.querySelector('[role="dialog"]');
  const plot = dialog().querySelector('.flow-plot');
  act(() => plot.focus());
  key('ArrowLeft', plot);
  assert.ok(dialog().querySelector('.flow-tip'));
  key('Escape', plot);
  assert.ok(dialog() && !dialog().querySelector('.flow-tip'), 'ilk Escape yalnız haftayı bırakır');
  key('Escape', plot);
  assert.equal(dialog(), null);
  await settle();
  assert.equal(document.activeElement, button('Düzenle', host));
});

/* ── Kırılım, çizim ve senaryo ayrıntıları ───────────────────── */

test('kolun açık iş listesi güncel kolla yenilenir', (t) => {
  const page = mountPage(t, { view: 'defter', intent: { question: 'pressure', focus: 'all' } });
  const row = page.host.querySelector('.pressure li button');
  const name = textOf(row.querySelector('.pressure-name'));
  const id = PROJECTS.find((project) => project.name === name)?.id;
  assert.ok(id, name);
  click(row);
  click(document.querySelector('.rich-tip.interactive .hover-list-all'));
  const listed = () => textOf(document.querySelector('.kpi-task-modal'));
  assert.ok(listed().includes('Görev'));
  const finished = gorev('son', { created: -1, finish: 0 }).actualFinish;
  page.update({}, { tasks: TASKS.map((task) => (task.projectId === id ? { ...task, status: 'done', actualFinish: task.actualFinish ?? finished } : task)) });
  assert.ok(document.querySelector('.kpi-task-modal'));
  for (const task of TASKS) if (task.projectId === id && !task.actualFinish) assert.ok(!listed().includes(task.task), `${task.task} listeden çıkar`);
});

test('aynı adlı projeler ve kişiler ayırt edilir', () => {
  const projects = [{ id: 'x1', code: 'A-1', name: 'Alfa' }, { id: 'x2', code: 'A-2', name: 'Alfa' }, { id: 'x3', name: 'Beta' }, { id: 'x4', name: 'Beta' }, { id: 'x5', code: 'G', name: 'Gama' }];
  const names = breakdownsOf(projects.map(({ id }) => ({ task: { projectId: id } })), [], projects).project.map((group) => group.name);
  assert.deepEqual(names, ['Alfa · A-1', 'Alfa · A-2', 'Beta · x3', 'Beta · x4', 'Gama']);
  assert.deepEqual([...personLabels([{ id: '7', name: 'Ali Can' }, { id: '8', employeeNo: 900, name: 'Ali Can' }, { id: '9', name: 'Ece' }]).values()], ['Ali Can (7)', 'Ali Can (900)', 'Ece']);
});

test('yokluğu denenen adaşlar seçicide, listede ve hazır başlangıçta ayrılır', (t) => {
  const people = PEOPLE.map((person) => (person.id === '3' ? { ...person, name: 'Bora Demir' } : person));
  const { host } = mountPage(t, { state: { people }, intent: { question: 'scenario' } });
  click(host.querySelector('[aria-label="Yokluğu denenecek kişi ekle"]'));
  const options = [...document.querySelectorAll('[role="option"]')].map(textOf);
  assert.ok(options.some((text) => text.includes('Bora Demir (2)')) && options.some((text) => text.includes('Bora Demir (3)')), String(options));
  click([...document.querySelectorAll('[role="option"]')].find((node) => node.textContent.includes('(3)')));
  assert.ok(button('Bora Demir (3): çıkar', host));
});

test('hiç iş bitirmeyen kol en üstte, kollara girmeyen iş cümlede okunur', (t) => {
  const stuck = Array.from({ length: 12 }, (_, index) => ({ ...TASKS[0], ...gorev(`d${index}`, { created: -200 + index }), projectId: 'p3', assigneeIds: ['5'] }));
  const loose = Array.from({ length: 7 }, (_, index) => ({ ...TASKS[0], ...gorev(`s${index}`, { created: -20 }), projectId: 'p1', assigneeIds: [], sorumlu: [] }));
  const page = mountPage(t, { view: 'defter', tasks: [...TASKS, ...stuck, ...loose], state: { projects: [...PROJECTS, { id: 'p3', code: 'P-3', name: 'Doğu', accessLevel: 'FULL' }] }, intent: { question: 'pressure', focus: 'all' } });
  assert.equal(textOf(page.host.querySelector('.pressure li .pressure-name')), 'Doğu');
  assert.ok(!textOf(page.host).includes('karşılaştırmaya girmedi'), 'proje kırılımında dışarıda iş yoktur');
  const select = page.host.querySelector('[aria-label="Karşılaştırma"]');
  act(() => { select.value = 'unit'; select.dispatchEvent(new window.Event('change', { bubbles: true })); });
  assert.ok(textOf(page.host.querySelector('.stage-question header')).includes('7 açık iş, sorumlusu olmadığı, görünmediği ya da bu düzeyde bir kola bağlı olmadığı için karşılaştırmaya girmedi'), textOf(page.host.querySelector('.stage-question header')));
  assert.ok(pressureAnswer([{ state: 'unknown' }], 'birim', 3).includes('3 açık iş'));
});

test('gelişi bilinmeyen kol temposuyla birlikte kayıt yok diye anlatılmaz', async (t) => {
  const p3 = Array.from({ length: 24 }, (_, index) => ({ ...TASKS[0], ...gorev(`t${index}`, index < 12 ? { finish: -7 * index } : { created: -100 }), projectId: 'p3', assigneeIds: ['5'] }));
  const { host } = mountPage(t, { view: 'defter', tasks: [...TASKS, ...p3], state: { projects: [...PROJECTS, { id: 'p3', code: 'P-3', name: 'Doğu', accessLevel: 'FULL' }] }, intent: { question: 'pressure', focus: 'all' } });
  const kol = [...host.querySelectorAll('.pressure li button')].find((node) => textOf(node.querySelector('.pressure-name')) === 'Doğu');
  assert.ok(textOf(kol.querySelector('.pressure-load')).includes('12 hafta'));
  click(kol);
  const ipucu = textOf(document.querySelector('.rich-tip'));
  assert.ok(ipucu.includes('Haftada 1 iş bitti; bazı işlerin geldiği gün yazılı olmadığından net akış bilinmiyor.') && !ipucu.includes('kayıt yok'), ipucu);
});

test('gelişi bilinmeyen haftalar tabloda ve ipucunda sıfır iş gelmiş gibi yazılmaz', () => {
  const model = outlook([gorev('eski', { created: -100 }), ...Array.from({ length: 12 }, (_, index) => gorev(`b${index}`, { finish: -7 * index }))]);
  const gelen = (sonuc) => { const { rows, columns } = DECISION_VIEWS.rates.table({ outlook: sonuc, today: TODAY }); return columns.find(({ key: id }) => id === 'in').render(rows[0]); };
  assert.equal(gelen(model), '—');
  assert.deepEqual(flowLane({ outlook: model, past: 12 }).rows(0).map(([, value]) => value), ['—', 1]);
  assert.equal(controlLane({ outlook: model, measure: 'incoming', past: 12 }).rows(0)[0][1], '—');
  assert.equal(typeof gelen(outlook()), 'number');
  const noktalar = (measure) => renderToStaticMarkup(controlLane({ outlook: model, measure, past: 12 }).draw({ xEnd: (offset) => 600 + offset * 40, step: 40, height: 120, left: 0, right: 600 })).split('<circle').length - 1;
  assert.deepEqual([noktalar('incoming'), noktalar('done')], [0, 12], 'bilinmeyen hafta sıfır çizgisine konmaz');
  const olcu = { xEnd: (offset) => 600 + offset * 40, step: 40, height: 120, left: 0, right: 600 };
  const say = (html, parca) => html.split(parca).length - 1;
  const sutunlar = (sonuc) => say(renderToStaticMarkup(flowLane({ outlook: sonuc, past: 12 }).draw(olcu)), 'flow-unknown');
  assert.deepEqual([sutunlar(model), sutunlar(outlook())], [12, 0], 'bilinmeyen hafta sıfırdan ayırt edilir');
  const bitenler = Array.from({ length: 12 }, (_, index) => gorev(`b${index}`, { finish: -7 * index }));
  const bitenSutunlar = (isler) => renderToStaticMarkup(flowLane({ outlook: outlook(isler), past: 12 }).draw(olcu)).match(/<path [^>]*is-done[^>]*>/g);
  assert.deepEqual(bitenSutunlar([...Array.from({ length: 30 }, (_, index) => gorev(`y${index}`, { created: -3 })), ...bitenler]), bitenSutunlar(bitenler), 'çizilmeyen sayı eksen ölçeğini büyütmez');
  const bosluklu = outlook(Array.from({ length: 12 }, (_, index) => gorev(`c${index}`, { created: index === 5 ? null : -7 * index - 1, finish: -7 * index })));
  const cizgi = renderToStaticMarkup(controlLane({ outlook: bosluklu, measure: 'incoming', past: 12 }).draw(olcu)).split('<path d="')[1].split('"')[0];
  assert.equal(say(cizgi, 'M'), 2, 'çizgi bilinmeyen haftanın üstünden geçmez');
  const eskiEksik = outlook(Array.from({ length: 24 }, (_, week) => [0, 1].map((index) => gorev(`e${week}-${index}`, { created: week === 15 ? null : -7 * week - 1, finish: -7 * week }))).flat());
  const yazi = (measure) => renderToStaticMarkup(controlLane({ outlook: eskiEksik, measure, past: 12 }).draw(olcu));
  const aciklama = (sonuc) => DECISION_VIEWS.rates.legend.some(([id, , cizili]) => id === 'is-unknown' && cizili({ outlook: sonuc }));
  assert.deepEqual([aciklama(model), aciklama(outlook())], [true, false], 'kesikli izin adı yalnız çizildiğinde yazılır');
  assert.ok(yazi('incoming').includes('Gelişi bilinmeyen hafta var') && !yazi('done').includes('Gelişi bilinmeyen'), 'neden, görünmeyen haftadaysa da doğru yazılır');
});

test('hafta ve termin sütunları ekrandaki tarihle süzülür ve sıralanır', () => {
  const model = outlook();
  const hafta = DECISION_VIEWS.rates.table({ outlook: model, today: TODAY });
  const termin = DECISION_VIEWS.risk.table({ rows: model.risks });
  const sutun = termin.columns.find(({ key: id }) => id === 'due');
  assert.deepEqual([hafta.columns[0].type, sutun.type], ['date', 'date']);
  assert.equal(hafta.columns[0].value(hafta.rows[0]), fmtISO(addDays(TODAY, hafta.rows[0].end)));
  assert.equal(sutun.value(termin.rows[0]), termin.rows[0].item.task.targetFinish);
});

test('başlanan plan veri yenilenince durur, yalnız bakılan seçenek onu unutturmaz, geri alınan devir onu bitirir', async (t) => {
  let denge;
  const Sonda = () => {
    const { tasks, people } = useAppState();
    denge = useBalance({ tasks, people, today: TODAY });
    return null;
  };
  const page = mountPage(t, { Component: Sonda });
  await settle();
  const { moves } = denge.plan;
  assert.ok(moves.length > 2);
  const [{ job, to }] = moves;
  const devredilmis = TASKS.map((task) => (task.id === job.id ? { ...task, assigneeIds: [to] } : task));
  page.update({}, { tasks: devredilmis });
  await settle();
  const kalan = () => denge.options.find(({ kept }) => kept)?.moves.length;
  assert.equal(kalan(), moves.length - 1);
  for (const secenek of [0, 1]) {
    act(() => denge.choose(secenek));
    assert.equal(denge.step, secenek);
    page.update({}, { tasks: [...devredilmis] });
    await settle();
    assert.equal(kalan(), moves.length - 1, `${secenek}. seçeneğe bakmak planı unutturmaz`);
  }
  const biten = { status: 'done', actualFinish: gorev('son', { finish: 0 }).actualFinish };
  page.update({}, { tasks: devredilmis.map((task) => (task.id === job.id ? { ...task, ...biten } : task)) });
  await settle();
  assert.equal(kalan(), moves.length - 1, 'devredilen iş bitince planın kalanı sürer');
  page.update({}, { tasks: TASKS.map((task) => (task.id === job.id ? { ...task, ...biten } : task)) });
  await settle();
  assert.equal(kalan(), undefined, 'devredilmeden biten iş planı başlatmış sayılmaz');
  act(() => denge.choose(0));
  page.update({}, { tasks: [...TASKS] });
  await settle();
  assert.equal(kalan(), undefined, 'geri alınan devrin planı sürmez');
  assert.equal(denge.plan.moves.length, moves.length, 'baştaki öneriye dönülür');

  const ikisi = moves.slice(0, 2);
  const devret = (yapilan, ek = {}) => TASKS.map((task) => { const move = yapilan.find(({ job: { id } }) => id === task.id); return move ? { ...task, assigneeIds: [move.to], ...ek } : task; });
  for (const yapilan of [ikisi.slice(0, 1), ikisi]) { page.update({}, { tasks: devret(yapilan) }); await settle(); }
  assert.equal(kalan(), moves.length - 2);
  page.update({}, { tasks: devret(ikisi.slice(0, 1)) });
  await settle();
  assert.equal(kalan(), undefined, 'ikinci devir geri alınınca plan aynı devri yeniden önermez');

  page.update({}, { tasks: [...TASKS] });
  await settle();
  page.update({}, { tasks: devret([denge.plan.moves[0]], { assigneeCount: 2 }) });
  await settle();
  assert.equal(kalan(), undefined, 'gizli ortak sorumlusu olan iş devredilmiş sayılmaz');
});

test('devir kaydedilirken başka seçeneğe bakmak planın kalanını unutturmaz', async (t) => {
  let denge;
  let bitir;
  const Sonda = () => {
    const { tasks, people } = useAppState();
    denge = useBalance({ tasks, people, today: TODAY });
    return null;
  };
  const page = mountPage(t, { Component: Sonda, saveTaskEdits: () => new Promise((resolve) => { bitir = resolve; }) });
  await settle();
  const { moves } = denge.plan;
  const [{ job, from, to }] = moves;
  act(() => { denge.assign(job.item.task, to, from); });
  act(() => denge.choose(0));
  await act(async () => bitir({ ok: true }));
  page.update({}, { tasks: TASKS.map((task) => (task.id === job.id ? { ...task, assigneeIds: [to] } : task)) });
  await settle();
  assert.equal(denge.options.find(({ kept }) => kept)?.moves.length, moves.length - 1);
});

test('kaydedilemeyen devrin planı, işi başkası devredince sürdürülmez', async (t) => {
  let denge;
  let bitir;
  const Sonda = () => {
    const { tasks, people } = useAppState();
    denge = useBalance({ tasks, people, today: TODAY });
    return null;
  };
  const page = mountPage(t, { Component: Sonda, saveTaskEdits: () => new Promise((resolve) => { bitir = resolve; }) });
  await settle();
  const [{ job, from, to }] = denge.plan.moves;
  act(() => { denge.assign(job.item.task, to, from); });
  act(() => denge.choose(0));
  await act(async () => bitir({ ok: false, error: { message: 'Görev bu sırada değişti.' } }));
  assert.ok(denge.quick.notice.failed);
  page.update({}, { tasks: TASKS.map((task) => (task.id === job.id ? { ...task, assigneeIds: [to] } : task)) });
  await settle();
  assert.ok(!denge.options.some(({ kept }) => kept));
});

/** Veri yenilemesinin şimdiden `saniye` sonraki anı. */
// Sayfa kurulmadan hesaplanan an sahte saatten değil, sabit günden okunur.
const DEVIRDEN_ONCE = new Date(2026, 11, 29, 9, 59).toISOString();
const sonra = (saniye) => new Date(Date.now() + saniye * 1000).toISOString();

test('sonucu bilinmeyen devir veri yenilenince doğrulanırsa planın kalanı sürer, doğrulanmazsa sürmez', async (t) => {
  for (const yapildi of [true, false]) await t.test(yapildi ? 'yapılmış' : 'yapılmamış', async (inner) => {
    let denge;
    let bitir;
    const Sonda = () => {
      const { tasks, people } = useAppState();
      denge = useBalance({ tasks, people, today: TODAY });
      return null;
    };
    const page = mountPage(inner, { Component: Sonda, saveTaskEdits: () => new Promise((resolve) => { bitir = resolve; }) });
    await settle();
    const { moves } = denge.plan;
    const [{ job, from, to }] = moves;
    act(() => { denge.assign(job.item.task, to, from); });
    act(() => denge.choose(0));
    await act(async () => bitir({ ok: false, error: { code: 'DATABASE_UNAVAILABLE', message: 'Kayıt sonucu doğrulanamadı.' } }));
    assert.ok(denge.quick.notice.failed, 'bilinmeyen sonuç başarı gibi gösterilmez');
    page.update({}, { tasks: TASKS.map((task) => (yapildi && task.id === job.id ? { ...task, assigneeIds: [to] } : task)), dataLifecycle: { lastRefreshedAt: sonra(5) } });
    await settle();
    assert.equal(denge.options.find(({ kept }) => kept)?.moves.length, yapildi ? moves.length - 1 : undefined);
  });
});

test('sonucu bilinmeyen devir ilk yenilemede henüz görünmese de sonraki yenilemede doğrulanınca planın kalanı sürer', async (t) => {
  // İkinci durumda yenileme süre dolmadan başlamış, dolduktan sonra bitmiştir.
  for (const [ilk, ikinci] of [[5, 35], [61, 120]]) await t.test(`${ilk}. saniye`, async (inner) => {
    let denge;
    let bitir;
    const Sonda = () => {
      const { tasks, people } = useAppState();
      denge = useBalance({ tasks, people, today: TODAY });
      return null;
    };
    const page = mountPage(inner, { Component: Sonda, saveTaskEdits: () => new Promise((resolve) => { bitir = resolve; }), state: { dataLifecycle: { lastRefreshedAt: DEVIRDEN_ONCE } } });
    await settle();
    const { moves } = denge.plan;
    const [{ job, from, to }] = moves;
    act(() => { denge.assign(job.item.task, to, from); });
    act(() => denge.choose(0));
    await act(async () => bitir({ ok: false, error: { code: 'DATABASE_UNAVAILABLE', message: 'Kayıt sonucu doğrulanamadı.' } }));
    page.update({}, { dataLifecycle: { lastRefreshedAt: sonra(ilk) } });
    await settle();
    page.update({}, { tasks: TASKS.map((task) => (task.id === job.id ? { ...task, assigneeIds: [to] } : task)), dataLifecycle: { lastRefreshedAt: sonra(ikinci) } });
    await settle();
    assert.equal(denge.options.find(({ kept }) => kept)?.moves.length, moves.length - 1);
  });
});

test('yenilemede görülmeyen devrin planı, aynı işi sonra başkası devredince geri gelmez', async (t) => {
  let denge;
  let bitir;
  const Sonda = () => {
    const { tasks, people } = useAppState();
    denge = useBalance({ tasks, people, today: TODAY });
    return null;
  };
  const page = mountPage(t, { Component: Sonda, saveTaskEdits: () => new Promise((resolve) => { bitir = resolve; }), state: { dataLifecycle: { lastRefreshedAt: DEVIRDEN_ONCE } } });
  await settle();
  const [{ job, from, to }] = denge.plan.moves;
  act(() => { denge.assign(job.item.task, to, from); });
  act(() => denge.choose(0));
  await act(async () => bitir({ ok: false, error: { code: 'DATABASE_UNAVAILABLE', message: 'Kayıt sonucu doğrulanamadı.' } }));
  page.update({}, { dataLifecycle: { lastRefreshedAt: sonra(90) } });
  await settle();
  page.update({}, { dataLifecycle: { lastRefreshedAt: sonra(120) } });
  await settle();
  page.update({}, { tasks: TASKS.map((task) => (task.id === job.id ? { ...task, assigneeIds: [to] } : task)), dataLifecycle: { lastRefreshedAt: sonra(150) } });
  await settle();
  assert.ok(!denge.options.some(({ kept }) => kept));
});

test('yeni öneri hesaplanırken geri alınan devir, ekranda kalan eski planla yeniden önerilmez', async (t) => {
  let denge;
  const Sonda = () => {
    const { tasks, people } = useAppState();
    denge = useBalance({ tasks, people, today: TODAY });
    return null;
  };
  // Elli kişi haftada ikişer iş bitirir; birincinin önünde ötekilerden çok iş vardır. Kişi sayısı soruyu dilimle çözülecek kadar büyütür.
  const ekip = Array.from({ length: 50 }, (_, index) => ({ ...PEOPLE[index % 5], id: String(index + 1), employeeNo: String(index + 1), name: `Kişi ${index + 1}` }));
  const isi = (id, sahip, gunler) => ({ ...TASKS[0], ...gorev(id, { ...gunler, assigneeIds: [sahip] }), sorumlu: [`Kişi ${sahip}`] });
  const isler = [
    ...ekip.flatMap(({ id }) => Array.from({ length: 27 }, (_, index) => isi(`${id}-${index}`, id, index < 24 ? { created: -4 * index - 3, finish: -4 * index } : { created: -3, due: 20 + index }))),
    ...Array.from({ length: 15 }, (_, index) => isi(`yigin${index}`, '1', { created: -3, due: 3 + index }))
  ];
  const page = mountPage(t, { Component: Sonda, tasks: isler, scope: ekip.map(({ id }) => id), state: { people: ekip } });
  act(() => denge.request());
  await bekle(() => !denge.busy && denge.plan);
  act(() => denge.choose(denge.options.length - 1));
  const { moves } = denge.plan;
  const devret = (yapilan) => isler.map((task) => { const move = yapilan.find(({ job: { id } }) => id === task.id); return move ? { ...task, assigneeIds: [move.to] } : task; });
  for (const yapilan of [moves.slice(0, 2), moves.slice(1, 2), moves.slice(1, 2)]) {
    page.update({}, { tasks: devret(yapilan) });
    assert.ok(denge.busy && denge.plan.moves === moves, 'eski plan ekrandadır');
  }
  await bekle(() => !denge.busy);
  assert.ok(!denge.options.some(({ kept }) => kept));
});

test('şerit adının üstünde hafta seçilmez; daralan çizimde görünmeyen hafta seçili kalmaz', (t) => {
  const { host } = mountPage(t);
  const plot = host.querySelector('.flow-plot');
  plot.getBoundingClientRect = () => ({ left: 0, width: 1100, top: 0, height: 400 });
  const point = (type, x) => act(() => plot.dispatchEvent(new window.MouseEvent(type, { bubbles: true, clientX: x })));
  point('click', 60);
  assert.equal(document.querySelector('.kpi-task-modal'), null, 'ad alanı en eski haftayı açmaz');
  act(() => plot.focus());
  for (let index = 0; index < 60; index += 1) key('ArrowRight', plot);
  assert.ok(host.querySelector('.flow-tip'));
  click(button('4 hafta', host));
  assert.equal(host.querySelector('.flow-tip'), null);
});

test('öngörüsü olmayan kısa geçmişin tablosu kayıtlı haftayı yazar', () => {
  const model = DECISION_VIEWS.outlook.select({ outlook: outlook([{ ...TASKS[0], ...gorev('tek', { created: -1 }) }]), today: TODAY });
  const { rows, columns } = DECISION_VIEWS.outlook.table(model);
  assert.deepEqual([rows.length, columns.at(-1).value(rows[0])], [1, 1]);
});

test('hafta tablosu günü seçilen tarih biçimiyle yazar', (t) => {
  setAppDateDisplayFormat('dd/mm/yyyy');
  t.after(() => setAppDateDisplayFormat());
  const model = DECISION_VIEWS.rates.select({ outlook: outlook(TASKS), today: TODAY });
  const { rows, columns: [week] } = DECISION_VIEWS.rates.table(model);
  assert.ok(rows.length > 4);
  assert.deepEqual(rows.map((row) => week.render(row)), rows.map((row) => fmtDisplayDate(addDays(TODAY, row.end))));
});

test('toparlanmanın önerebildiği her tempo sürgüyle denenebilir', (t) => {
  const { host } = mountPage(t, { intent: { question: 'scenario' } });
  slide('Tempo', 100, host);
  assert.ok([...host.querySelectorAll('.lever output')].some((node) => node.textContent === '+%100'));
});

test('açık iş hedefteyse yanıt inmeyi değil orada kalmayı anlatır', () => {
  const forecast = Array.from({ length: 8 }, () => ({}));
  const say = (goal) => goalAnswer({ forecast }, { target: 30, ...goal });
  for (const goal of [{ chance: { probability: 0.9 } }, { chance: { probability: 0.6 }, tempo: { percent: 3 } }, { chance: { probability: 0.1 }, tempo: null }]) {
    assert.ok(!say({ ...goal, reached: true }).includes('inmek') && !say({ ...goal, reached: true }).includes('inilebilir'));
    assert.ok(say({ ...goal, reached: false }).includes('açık işe in'));
  }
});

test('hedef en üstteyse yükseltilmesi önerilmez', (t) => {
  const goal = (target) => ({ outlook: { open: Array.from({ length: 12 }, () => ({})) }, goal: { target, setTarget() {}, chance: { probability: 0.2 }, tempo: null, reached: target >= 12 } });
  const view = mountDom(RecoveryPlan, goal(12), {});
  t.after(() => view.unmount());
  assert.ok(!textOf(view.host).includes('hedefi yükseltin') && textOf(view.host).includes('gelen işi azaltmayı deneyin'));
  view.render(goal(5));
  assert.ok(textOf(view.host).includes('hedefi yükseltin'));
});

test('Soru defterinde sonraki adım düğmesi odağı yeni sorunun başlığına taşır; listeden seçim taşımaz', (t) => {
  const { host } = mountPage(t, { view: 'defter', intent: { question: 'outlook' } });
  const next = button('Senaryo dene', host);
  act(() => next.focus());
  click(next);
  assert.equal(document.activeElement?.id, 'karar-soru');
  assert.equal(textOf(document.activeElement), 'Ne olursa ne olur?');
  const row = host.querySelector('.ledger-row > button');
  act(() => row.focus());
  click(row);
  assert.equal(document.activeElement, row);
});

test('geciken işlerin yaşı, geciken iş göstermeyen soruya bağlanmaz; raporun süzgeç kaybı yazılır', () => {
  assert.equal(HOME_VIEWS.aging.link, undefined);
  for (const view of Object.values(REPORT_VIEWS)) if (view.link) assert.ok(view.link.label.includes('rapor tarih süzgeci uygulanmaz'));
});

test('raporun öngörü bağlantısı, raporu da daraltan ortak birim seçimini korur', async (t) => {
  const intent = Object.values(REPORT_VIEWS).map((view) => view.link?.intent({})).find((found) => found?.question === 'outlook');
  assert.deepEqual(intent, { question: 'outlook', focus: 'all' });
  const answer = (inner, props) => textOf(mountPage(inner, props).host.querySelector('.course-head h2'));
  const unit = TASKS.filter((task) => task.assigneeIds.includes('4'));
  await t.test('birim seçili', (inner) => assert.equal(answer(inner, { organization: birim('Sınama'), intent }), outlookAnswer(outlook(unit))));
  await t.test('birim seçili değil', (inner) => assert.equal(answer(inner, { intent }), outlookAnswer(outlook())));
});

test('kapatılan büyük görünüm düzen değişince yeniden açılmaz', (t) => {
  const page = mountPage(t, { intent: { question: 'aging', focus: 'all' } });
  click(button('Kapat', document.querySelector('[role="dialog"]')));
  for (const view of ['pano', 'ufuk']) {
    page.update({ view });
    assert.ok(!document.querySelector('[role="dialog"]'), view);
  }
});

test('bugün teslim edilecek açık iş bugünün haftasında sayılır ve listelenir', (t) => {
  const waiting = [1, 2, 3].map((index) => ({ ...TASKS[0], ...gorev(`bugun${index}`, { created: -6, due: 0, assigneeIds: ['1'] }) }));
  const { host } = mountPage(t, { tasks: [...TASKS, ...waiting] });
  const plot = host.querySelector('.flow-plot');
  act(() => plot.focus());
  key('ArrowRight', plot);
  key('ArrowLeft', plot);
  const found = outlook([...TASKS, ...waiting]);
  const done = found.recent.at(-1).done;
  const today = found.open.filter((item) => item.due === 0).length;
  assert.ok(done > 0 && today >= 3);
  assert.ok(textOf(host.querySelector('.flow-chart [aria-live]')).includes(`Enter: Biten ${done}, bugün teslim edilecek ${today} işi aç`));
  key('Enter', plot);
  assert.equal(document.querySelectorAll('.kpi-task-modal tbody tr').length, done + today);
  assert.ok(textOf(document.querySelector('.kpi-task-modal')).includes('biten ve bugün teslim edilecek işler'));
});

test('kesinleşen gecikme ile beklenen gecikme ayrı yazılır', () => {
  const item = (due, finish = null) => ({ due, finish });
  const lane = (items, risks) => deliveryLane({ outlook: { items, risks }, past: 4, horizon: 4, height: 60 });
  const mixed = lane([item(-2, 1), item(-1, -1), item(0), item(0)], [{ item: item(0), risk: { probability: 0.5 } }, { item: item(0), risk: null }]);
  assert.deepEqual(mixed.rows(0).map(([label, value]) => [label, value]), [['Termini gelen', 4], ['Geciken', 1], ['Ölçülenlerde beklenen gecikme', '0,5'], ['Ölçülemeyen', 1]]);
  assert.deepEqual(lane([item(-2, 1)], []).rows(0).map(([label, value]) => [label, value]), [['Termini gelen', 1], ['Geciken', 1]]);
  const later = lane([], [{ item: item(3), risk: null }]);
  assert.deepEqual(later.rows(1).map(([label, value]) => [label, value]), [['Termini gelen', 1], ['Ölçülenlerde beklenen gecikme', '—'], ['Ölçülemeyen', 1]]);
});

test('olağan aralık hiçbir durumda ters yazılmaz', () => {
  assert.equal(usualRange({ low: 0.3, high: 4.7 }), '1–4');
  assert.equal(usualRange({ low: 1.2, high: 1.8 }), '1,2–1,8');
  assert.equal(usualRange({ low: 2, high: 2 }), '2–2');
  // Sınırlar içeri yuvarlanır; dışarıda kalan 1 ve 2 yazılan aralığa girmez.
  assert.equal(usualRange({ low: 1.031, high: 1.969 }), '1,1–1,9');
  assert.equal(usualRange({ low: 1.452, high: 1.476 }), '1,46–1,47');
});

test('geçmişi yetmeyen kol tıkalı kolların önüne geçmez', (t) => {
  const fresh = Array.from({ length: 9 }, (_, index) => ({ ...TASKS[0], ...gorev(`yeni${index}`, { created: -3 }), projectId: 'p3', assigneeIds: ['5'] }));
  const { host } = mountPage(t, { view: 'defter', tasks: [...TASKS, ...fresh], state: { projects: [...PROJECTS, { id: 'p3', code: 'P-3', name: 'Doğu', accessLevel: 'FULL' }] }, intent: { question: 'pressure', focus: 'all' } });
  assert.equal([...host.querySelectorAll('.pressure li .pressure-name')].at(-1).textContent, 'Doğu');
});

test('öngörü kısalıp uzayınca seçilen yokluk süresi korunur', (t) => {
  const { host } = mountPage(t, { intent: { question: 'scenario', horizon: 12 } });
  const group = () => host.querySelector('[aria-label="Yokluğu denenen kişiler"]');
  const add = (name) => {
    click(group().querySelector('[aria-label="Yokluğu denenecek kişi ekle"]'));
    click([...document.querySelectorAll('[role="option"]')].find((node) => node.textContent.includes(name)));
  };
  add('Bora Demir');
  slide('Yokluk süresi', 10, group());
  click(button('4 hafta', host));
  add('Can Kaya');
  add('Derya Şen');
  click(button('Can Kaya: çıkar', group()));
  click(button('12 hafta', host));
  assert.ok(textOf(group().querySelector('output')).includes('10 hafta'), textOf(group()));
});

test('sınırlı güven, öngörünün tablosunda da yazar', (t) => {
  const tasks = TASKS.filter((task) => !task.actualFinish || new Date(task.createdAt) > new Date(2026, 8, 25));
  const { host } = mountPage(t, { Component: DashboardView, tasks, layout: 'team:outlook', focusPreference: 'team', onFocusChange() {}, onNavigate() {} });
  const card = host.querySelector('[data-widget="outlook"]');
  click(card.querySelector('[data-widget-enlarge]'));
  const dialog = document.querySelector('[role="dialog"]');
  click(dialog.querySelector('[aria-label$="tabloyu göster"]'));
  assert.ok(dialog.querySelector('table') && textOf(dialog.querySelector('.forecast-limits')).includes('Sınırlı güven.'));
});
