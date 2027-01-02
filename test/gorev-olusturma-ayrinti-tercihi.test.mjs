import assert from 'node:assert/strict';
import { act } from 'react';
import test from 'node:test';

import { TWEAK_DEFAULTS } from '../src/lib/tweaks-defaults.js';
import { button, click, enter, key, mountDom } from './helpers/clientDomHarness.mjs';

const { TaskDetailOverlay } = await import('../src/features/task-detail/TaskDetailOverlay.jsx');
const { SettingsView } = await import('../src/features/settings/SettingsView.jsx');
const { WelcomeFlow } = await import('../src/components/shell/WelcomeFlow.jsx');

const people = [{ id: '100', employeeNo: '100', name: 'Ayşe Işık' }];
const project = { id: 'p1', code: 'P-1', name: 'Test Projesi', accessLevel: 'FULL', tags: [] };
const wbs = [
  { id: 'kok', projectId: 'p1', parentId: null, code: '1', name: 'Kök' },
  { id: 'paket', projectId: 'p1', parentId: 'kok', code: '1.1', name: 'İş paketi' }
];
const draft = {
  id: 'yeni', task: 'Rapor', projectId: 'p1', wbsId: 'paket', assigneeIds: ['100'], sorumlu: ['Ayşe Işık'], keyword: '',
  status: 'todo', priority: 'medium', deps: [], plannedStart: '2026-12-22', plannedFinish: '2026-12-24', targetFinish: '2026-12-24'
};

function choose(select, value) {
  act(() => {
    select.value = value;
    select.dispatchEvent(new window.Event('change', { bubbles: true }));
  });
}

/** Taslak ve tercih, uygulamadaki gibi pencerenin dışında tutulur. */
function openWindow(t, { planDetails = true, task = draft, creating = true, access = {}, tasks = [], newTask = null, actions = {} } = {}) {
  const saved = [];
  const savedOptions = [];
  const defaults = [];
  let preference = planDetails;
  const props = () => ({
    planDetailsOpen: preference,
    onPlanDetailsChange: (open) => { defaults.push(open); preference = open; render(); },
    newTask: newTask?.(state) ?? null
  });
  const state = {
    selectedTask: task, taskCreationDraft: creating ? { task } : null, tasks, projects: [{ ...project, ...access }], people, wbs,
    calendars: [], baselines: [], taskBaselineSnapshots: [], scheduleRequests: [], assignableProjects: [], assignmentScopeSicils: [], currentUser: people[0],
    actions: {
      updateTaskDraft: (_id, patch) => {
        state.selectedTask = { ...state.selectedTask, ...patch };
        state.taskCreationDraft = { task: state.selectedTask };
        render();
        return { ok: true };
      },
      saveTaskDraft: async (input, options) => { saved.push(input); savedOptions.push(options); return { ok: true, value: input }; },
      closeTask: async () => ({ ok: true }),
      ...actions
    }
  };
  const view = mountDom(TaskDetailOverlay, props(), state);
  const render = () => view.render(props());
  t.after(() => view.unmount());
  return {
    view, state, saved, savedOptions, defaults, render,
    field: (label) => view.host.querySelector(`[aria-label="${label}"]`),
    toggle: () => view.host.querySelector('.plan-details-toggle'),
    active: () => view.host.querySelector('[aria-label="Görev penceresi görünümü"] [aria-pressed="true"]').textContent
  };
}

/** Yalnızca Ayrıntılı görünümde duran alanlar: kayıtlı görev penceresinin durum ve plan bölümleri. */
const DETAIL_FIELDS = [
  'Görev durumu', 'Kilometre taşı', 'Planlanan başlangıç', 'Planlanan bitiş', 'Gerçekleşen başlangıç', 'Gerçekleşen bitiş',
  'İş dağılım ağacı (WBS)', 'İlerleme', 'Tekrar sıklığı', 'İlişki yönü', 'Eklenecek öncül ilişki türü'
];

test('Ayrıntılı görünüm görevin bütün alanlarını aynı pencerede açar; Sade planı özetler', (t) => {
  const detailed = openWindow(t);
  assert.equal(detailed.active(), 'Ayrıntılı');
  for (const label of DETAIL_FIELDS) assert.ok(detailed.field(label), label);
  assert.match(detailed.view.host.textContent, /Planlanan süre 3 çalışma günü/);
  assert.match(detailed.view.host.textContent, /Diğer birimlerden personel göster/);
  // Başka bir pencereye götüren düğme yoktur.
  assert.deepEqual([...detailed.view.host.querySelectorAll('.composer-foot button')].map((node) => node.textContent.trim()), ['Oluştur ve yenisine geç', 'Oluştur']);
  detailed.view.unmount();

  const simple = openWindow(t, { planDetails: false });
  assert.equal(simple.active(), 'Sade');
  assert.equal(simple.toggle().getAttribute('aria-expanded'), 'false');
  assert.match(simple.toggle().textContent, /Plan ayrıntıları.*2026/);
  for (const label of DETAIL_FIELDS) assert.equal(simple.field(label), null, label);
  // Görevi açmak için gereken alanlar iki görünümde de durur.
  for (const label of ['Görev başlığı', 'Proje', 'Termin', 'Sorumlu ekle', 'Görev önceliği', 'Etiket']) assert.ok(simple.field(label), label);
});

test('görünümü değiştirmek taslağı silmez, varsayılanı da yazmaz', async (t) => {
  const flow = openWindow(t, { planDetails: false });
  click(button('Ayrıntılı', flow.view.host));
  enter(flow.field('Planlanan bitiş'), '26/12/2026');
  enter(flow.view.host.querySelector('#yeni-gorev-not'), 'Toplantı notu');
  click(button('Sade', flow.view.host));
  assert.equal(flow.field('Planlanan bitiş'), null);
  // Plan özeti de Ayrıntılı görünümü açar; basılan satır kaybolunca odak görünüm seçimine geçer.
  click(flow.toggle());
  assert.equal(flow.active(), 'Ayrıntılı');
  assert.equal(document.activeElement.textContent, 'Ayrıntılı');
  assert.match(flow.field('Planlanan bitiş').value, /26/);
  click(button('Sade', flow.view.host));
  await act(async () => { click(button('Oluştur', flow.view.host)); });
  assert.deepEqual([flow.saved[0].plannedStart, flow.saved[0].plannedFinish, flow.saved[0].description], ['2026-12-22', '2026-12-26', 'Toplantı notu']);
  assert.deepEqual(flow.defaults, []);
});

test('varsayılan yalnızca açıkça istenince yazılır; odak seçili görünümde kalır', (t) => {
  const flow = openWindow(t, { planDetails: false });
  const offered = () => flow.view.host.querySelector('.composer-view').textContent.includes('Varsayılan yap');
  assert.equal(offered(), false);
  click(button('Ayrıntılı', flow.view.host));
  click(button('Varsayılan yap', flow.view.host));
  assert.deepEqual(flow.defaults, [true]);
  assert.equal(offered(), false);
  assert.equal(document.activeElement.textContent, 'Ayrıntılı');
  assert.match(flow.view.host.querySelector('.composer-view [role="status"]').textContent, /Varsayılan görünüm/);
  click(button('Sade', flow.view.host));
  assert.equal(flow.view.host.querySelector('.composer-view [role="status"]').textContent, '');
});

test('yarım yazılmış plan tarihi görünüm değiştirilerek gizlenemez', (t) => {
  const flow = openWindow(t);
  const start = flow.field('Planlanan başlangıç');
  enter(start, '31/02/2026');
  click(button('Sade', flow.view.host));
  assert.equal(flow.active(), 'Ayrıntılı');
  assert.equal(document.activeElement, start);
});

test('kilometre taşı çekmecedeki kuralla tek güne iner, kapatınca tarih kalır', (t) => {
  const flow = openWindow(t);
  click(flow.field('Kilometre taşı'));
  assert.deepEqual([flow.state.selectedTask.milestone, flow.state.selectedTask.plannedStart, flow.state.selectedTask.plannedFinish], [true, '2026-12-22', '2026-12-22']);
  assert.ok(flow.field('Kilometre taşı tarihi'));
  assert.equal(flow.field('Planlanan bitiş'), null);
  click(flow.field('Kilometre taşı'));
  assert.deepEqual([flow.state.selectedTask.milestone, flow.state.selectedTask.plannedStart], [false, '2026-12-22']);
});

test('Ayrıntılı görünüm yetki vermez: yapı yetkisi olmayana kilometre taşı ve ilişki sunulmaz', (t) => {
  const own = { id: 'kendi', projectId: 'p1', assigneeIds: ['100'], isCurrentUserAssignee: true };
  const flow = openWindow(t, { access: { accessLevel: 'PARTIAL' }, tasks: [own] });
  assert.ok(flow.field('Planlanan başlangıç'));
  assert.equal(flow.field('Kilometre taşı'), null);
  assert.equal(flow.field('İlişki yönü'), null);
});

test('durum, ilerleme, tekrar ve ilişki aynı kayıtla gider; Sade görünüm özetinde okunur', async (t) => {
  const later = { ...draft, id: 'sonraki', version: 'v1', task: 'Sonraki iş' };
  const flow = openWindow(t, { tasks: [later] });
  click(button('Devam ediyor', flow.view.host));
  enter(flow.field('İlerleme'), '40');
  choose(flow.field('Tekrar sıklığı'), 'WEEKLY');
  await act(async () => { click(button('Tekrarları hazırla', flow.view.host)); });
  click([...flow.view.host.querySelectorAll('[role="tab"]')].find((tab) => tab.textContent.includes('Ardıllar')));
  const picker = [...flow.view.host.querySelectorAll('.rel-add-row [aria-haspopup="listbox"]')].at(-1);
  picker.getBoundingClientRect = () => new window.DOMRect(120, 80, 240, 30);
  click(picker);
  click([...document.querySelectorAll('[role="option"]')].find((option) => option.textContent.includes('Sonraki iş')));
  assert.equal(flow.saved.length, 0);

  click(button('Sade', flow.view.host));
  assert.match(flow.toggle().textContent, /Devam ediyor.*%40/);
  assert.match(flow.toggle().textContent, /1 ardıl/);
  flow.state.tasks = [];
  flow.render();
  assert.doesNotMatch(flow.toggle().textContent, /ardıl/);
  flow.state.tasks = [later];
  flow.render();
  assert.match(flow.toggle().textContent, /Tekrarlar hazırlanmış/);
  click(button('Ayrıntılı', flow.view.host));
  assert.match(flow.view.host.textContent, /Görev kaydedildiğinde tekrarlar oluşturulacak/);
  click(button('Sade', flow.view.host));
  await act(async () => { click(button('Oluştur', flow.view.host)); });
  const [input] = flow.saved;
  assert.deepEqual([input.status, input.progress], ['in_progress', 40]);
  assert.match(input.recurrence, /FREQ=WEEKLY/);
  assert.equal(flow.savedOptions[0].generateSeries, true);
  assert.deepEqual(flow.savedOptions[0].relatedEdits.map((edit) => [edit.id, edit.patch.deps[0].predecessorId]), [['sonraki', 'yeni']]);
});

test('yalnız tekrar hazırlanmışken pencere sormadan kapanmaz', async (t) => {
  let cancelled = 0;
  const asked = [];
  t.mock.method(window, 'confirm', (message) => { asked.push(message); return false; });
  const flow = openWindow(t, {
    task: { ...draft, task: '', recurrence: 'FREQ=WEEKLY' }, actions: { cancelTaskDraft: () => { cancelled += 1; } }
  });
  await act(async () => { click(button('Tekrarları hazırla', flow.view.host)); });
  click(flow.view.host.querySelector('.composer-backdrop'));
  click(flow.view.host.querySelector('.composer-head [aria-label="Kapat"]'));
  assert.deepEqual([cancelled, asked.length], [0, 1]);
});

test('termin Ayrıntılı görünümde boşaltılabilir; yalnız kendine görev açan boşaltamaz', (t) => {
  const flow = openWindow(t);
  enter(flow.field('Termin'), '');
  act(() => flow.field('Termin').blur());
  assert.equal(flow.state.selectedTask.targetFinish, null);
  flow.view.unmount();
  const own = { id: 'kendi', projectId: 'p1', assigneeIds: ['100'], isCurrentUserAssignee: true };
  const narrow = openWindow(t, { access: { accessLevel: 'PARTIAL' }, tasks: [own] });
  enter(narrow.field('Termin'), '');
  act(() => narrow.field('Termin').blur());
  assert.equal(narrow.state.selectedTask.targetFinish, draft.targetFinish);
});

test('atama talebi gönderilemezse görev yeniden oluşturulmaz; kişi ve hata görev penceresinde sürer', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    if (String(url).includes('/directory/search')) {
      return Response.json({ items: [{ sicil: '900', name: 'Dış Birim', organization: { department: 'Satınalma' } }], query: 'dış' });
    }
    requests.push(JSON.parse(options.body));
    return requests.length === 1 ? Response.json({ error: { code: 'X', message: 'Yönetici bulunamadı.' } }, { status: 409 }) : Response.json({ id: 'talep' });
  });
  const flow = openWindow(t, {
    access: { accessLevel: 'PARTIAL' },
    actions: {
      saveTaskDraft: async (input) => {
        flow.saved.push(input);
        flow.state.taskCreationDraft = null;
        flow.state.tasks = [input];
        flow.state.projects = [{ ...project }];
        flow.state.selectedTask = input;
        flow.render();
        return { ok: true, value: input };
      },
      saveTaskEdits: async () => ({ ok: true, value: draft })
    }
  });
  flow.state.assignableProjects = [{ ...project, accessLevel: 'PARTIAL' }];
  flow.state.assignmentScopeSicils = ['100'];
  flow.render();
  click(flow.view.host.querySelector('.external-assignee [role="switch"]'));
  enter(flow.field('Diğer birimlerden personel ara'), 'dış');
  await act(async () => { t.mock.timers.tick(400); await new Promise(setImmediate); });
  click(flow.view.host.querySelector('.directory-result'));
  click(button('Sade', flow.view.host));
  assert.match(flow.view.host.querySelector('.external-assignee-pending').textContent, /Dış Birim/, 'Gönderilecek talep Sade görünümde gizlenmez.');

  await act(async () => { click(button('Oluştur', flow.view.host)); await new Promise(setImmediate); });
  assert.equal(flow.saved.length, 1);
  const drawer = flow.view.host.querySelector('.task-window');
  assert.ok(drawer, 'Oluşan görev kendi penceresinde açılır.');
  assert.match(drawer.querySelector('[role="alert"]').textContent, /Yönetici bulunamadı/);
  assert.match(drawer.querySelector('.external-assignee-pending').textContent, /Dış Birim/);

  await act(async () => { click(button('Kaydet', drawer)); await new Promise(setImmediate); });
  assert.equal(flow.saved.length, 1, 'Görev ikinci kez oluşturulmaz.');
  assert.deepEqual(requests.map((request) => [request.taskId, request.assigneeSicils]), [['yeni', [900]], ['yeni', [900]]]);
});

async function lostAssignmentResponse(t, committed) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    if (String(url).includes('/directory/search')) {
      return Response.json({ items: [{ sicil: requests.length ? '909' : '900', name: requests.length ? 'Yeni kişi' : 'Dış Birim', organization: { department: 'Satınalma' } }], query: 'dış' });
    }
    if (options.method === 'GET') {
      assert.match(String(url), /tab=sent.*taskId=yeni/);
      if (!committed) return Response.json({ counts: { all: 0 }, page: 1, pageSize: 100, total: 0, items: [] });
      return Response.json({ counts: { all: 1 }, page: 1, pageSize: 100, total: 1,
        items: [{ taskId: 'yeni', mode: 'REQUEST', isRequester: true, assigneeSicil: 900, requesterMessage: '', status: 'APPROVED' }] });
    }
    requests.push(JSON.parse(options.body));
    if (requests.length > 1) return Response.json({ id: 'talep' });
    throw new TypeError('Bağlantı koptu.');
  });
  const flow = openWindow(t, {
    access: { accessLevel: 'PARTIAL' },
    actions: {
      saveTaskDraft: async (input) => {
        flow.saved.push(input);
        flow.state.taskCreationDraft = null;
        flow.state.tasks = [input];
        flow.state.projects = [{ ...project, accessLevel: 'PARTIAL' }];
        flow.state.selectedTask = input;
        flow.render();
        return { ok: true, value: input };
      },
      saveTaskEdits: async () => ({ ok: true, value: draft })
    }
  });
  flow.state.assignableProjects = [{ ...project, accessLevel: 'PARTIAL' }];
  flow.state.assignmentScopeSicils = ['100'];
  flow.render();
  click(flow.view.host.querySelector('.external-assignee [role="switch"]'));
  enter(flow.field('Diğer birimlerden personel ara'), 'dış');
  await act(async () => { t.mock.timers.tick(400); await new Promise(setImmediate); });
  click(flow.view.host.querySelector('.directory-result'));
  click(button('Sade', flow.view.host));
  assert.match(flow.view.host.querySelector('.external-assignee-pending').textContent, /Dış Birim/, 'Gönderilecek talep Sade görünümde gizlenmez.');

  await act(async () => { click(button('Oluştur', flow.view.host)); await new Promise(setImmediate); });
  assert.equal(flow.saved.length, 1);
  assert.equal(requests.length, 1);
  return { flow, requests };
}

test('belirsiz alıcı tekrar gönderilmez, önceki kişi kaldırıldığında ayrık talep gönderilir', async (t) => {
  const { flow, requests } = await lostAssignmentResponse(t, false);
  const host = flow.view.host;
  const save = async () => act(async () => { click(button('Kaydet', host)); await new Promise(setImmediate); });
  await save();
  assert.equal(requests.length, 1);
  click(host.querySelector('.external-assignee-chip button'));
  const toggle = host.querySelector('.external-assignee [role="switch"]');
  if (!toggle.checked) click(toggle);
  enter(flow.field('Diğer birimlerden personel ara'), 'yeni');
  await act(async () => { t.mock.timers.tick(400); await new Promise(setImmediate); });
  click(host.querySelector('.directory-result'));
  assert.match(host.querySelector('.external-assignee-pending')?.textContent ?? '', /Yeni kişi/);
  await save();
  assert.deepEqual(requests.map((request) => request.assigneeSicils), [[900], [909]]);
  assert.equal(flow.saved.length, 1);
});

test('yanıtı kaybolan talep yetkili listeden doğrulanır, yönetici kararı yeni taleple değişmez', async (t) => {
  const { flow } = await lostAssignmentResponse(t, true);
  assert.equal(flow.view.host.querySelector('.external-assignee-pending'), null);
  assert.equal(flow.view.host.querySelector('[role="alert"]'), null);
});

test('ardışık girişte açık görünüm sonraki taslağa taşınır, daha sonraki göreve sızmaz', async (t) => {
  let draftSeq = 0;
  let openCalls = 0;
  let rememberedProject = null;
  const flow = openWindow(t, {
    planDetails: false,
    newTask: (state) => ({
      remember: (projectId) => { rememberedProject = projectId; },
      open: async () => {
        openCalls += 1;
        draftSeq += 1;
        state.selectedTask = { ...draft, id: `yeni-${draftSeq}`, task: '' };
        state.taskCreationDraft = { task: state.selectedTask };
        flow.render();
        return { ok: true };
      }
    })
  });
  click(button('Ayrıntılı', flow.view.host));
  await act(async () => { click(button('Oluştur ve yenisine geç', flow.view.host)); });
  assert.equal(flow.saved.length, 1);
  assert.equal(openCalls, 1, 'Ardışık girişte ikinci taslak gerçekten açılmalı.');
  assert.equal(rememberedProject, 'p1');
  assert.equal(flow.state.selectedTask.id, 'yeni-1');
  assert.equal(flow.view.host.querySelector('[role="alert"]'), null);
  assert.equal(flow.active(), 'Ayrıntılı');
  flow.state.selectedTask = { ...draft, id: 'baska' };
  flow.state.taskCreationDraft = { task: flow.state.selectedTask };
  flow.render();
  assert.equal(flow.active(), 'Sade');
  assert.deepEqual(flow.defaults, []);
});

test('kayıtlı görevde bölümü kapatmak sonraki görevde sürer, yeni görevin varsayılanını değiştirmez', (t) => {
  const first = { ...draft, id: 'g1', version: 'v1' };
  const second = { ...draft, id: 'g2', version: 'v1' };
  const flow = openWindow(t, { task: first, tasks: [first, second], creating: false });
  assert.equal(flow.toggle().getAttribute('aria-expanded'), 'true');
  click(flow.toggle());
  flow.state.selectedTask = second;
  flow.render();
  assert.equal(flow.toggle().getAttribute('aria-expanded'), 'false');
  assert.deepEqual(flow.defaults, []);
  flow.state.selectedTask = draft;
  flow.state.taskCreationDraft = { task: draft };
  flow.render();
  assert.equal(flow.active(), 'Ayrıntılı');
});

test('Ayarlar ve Karşılama aynı tercihi yazar; seçim yapmayan kullanıcıda açık gelir', (t) => {
  assert.equal(TWEAK_DEFAULTS.planDetails, true);
  const written = [];
  const setTweak = (name, value) => written.push([name, value]);
  const settings = mountDom(SettingsView, { t: TWEAK_DEFAULTS, setTweak, access: {}, initialSection: 'gorev' }, { actions: {} });
  const group = document.querySelector('[aria-labelledby="ayar-gorev-gorunumu"]');
  assert.equal(group.querySelector('[aria-pressed="true"]').textContent, 'Ayrıntılı');
  click(button('Sade', group));
  settings.unmount();

  let previews = 0;
  let finished = 0;
  const welcome = mountDom(WelcomeFlow, {
    t: TWEAK_DEFAULTS, setTweak, currentUser: people[0], areas: [], onClose() { finished += 1; },
    newTask: { available: true, preview() { previews += 1; }, open: async () => { finished += 1; return { ok: true }; } }
  }, { tasks: [], projects: [], people, currentUser: people[0], assignmentScopeSicils: [], actions: {} });
  t.after(() => welcome.unmount());
  for (let step = 0; step < 3; step += 1) click(button('Devam'));
  const options = welcome.host.querySelectorAll('[name="gorev-penceresi-gorunumu"]');
  assert.deepEqual([...options].map((option) => option.checked), [false, true]);
  const preview = welcome.host.querySelector('.stage-task-preview');
  assert.match(preview.textContent, /İş paketi/);
  key('Enter', options[0]);
  const beforeTyping = previews;
  assert.ok(beforeTyping > 0);
  enter(welcome.host.querySelector('.stage-task'), 'Saha raporu');
  assert.equal(previews, beforeTyping, 'Başlık yazılırken takvim hesabı tekrarlanmaz.');
  key('Enter', options[1]);
  assert.equal(finished, 0);
  assert.equal(preview.querySelector('b').textContent, 'Saha raporu');
  click(options[0]);
  assert.deepEqual(written, [['planDetails', false], ['planDetails', false]]);
});

test('boş tekrar bitişinden Sade görünüme geçerken sayılı kural korunur, kaldırılınca seri hazırlığı silinir', async (t) => {
  const flow = openWindow(t, { task: { ...draft, recurrence: 'FREQ=WEEKLY;COUNT=3' } });
  const count = flow.field('Toplam yineleme sayısı');
  const until = count.closest('label').nextElementSibling.querySelector('input');
  act(() => { until.focus(); until.blur(); });
  click(button('Sade', flow.view.host));
  assert.match(flow.state.selectedTask.recurrence, /COUNT=3/);
  click(button('Ayrıntılı', flow.view.host));
  await act(async () => { click(button('Tekrarları hazırla', flow.view.host)); });
  await act(async () => { choose(flow.field('Tekrar sıklığı'), ''); });
  assert.doesNotMatch(flow.view.host.textContent, /tekrarlar oluşturulacak/i);
  await act(async () => { click(button('Oluştur', flow.view.host)); });
  assert.equal(flow.savedOptions[0].generateSeries, false);
});
