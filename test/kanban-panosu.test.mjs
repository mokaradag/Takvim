import assert from 'node:assert/strict';
import test from 'node:test';
import React, { act } from 'react';
import { button, click, enter, key, mountDom } from './helpers/clientDomHarness.mjs';
import {
  BOARD_STAGES, FLOW_STAGES, activeByPerson, boardStatus, branchLookup, buildLanes, flowStage, groupByStage, startBlockers
} from '../src/features/kanban/kanbanStages.js';
import { readFlowPreference, resolveKanbanView, writeFlowPreference } from '../src/features/kanban/kanbanViews.js';

const { KanbanView } = await import('../src/features/kanban/KanbanView.jsx');
const { TaskOrganizationFilterProvider } = await import('../src/features/tasks/TaskOrganizationFilterContext.jsx');

const TODAY = '2026-12-23';
const FLOW_IDS = FLOW_STAGES.map((stage) => stage.id);
const PEOPLE = [
  { id: '1001', employeeNo: '1001', name: 'Aynı Ad', organization: { directorate: 'D1', department: 'M1', unit: 'B1' } },
  { id: '1002', employeeNo: '1002', name: 'Aynı Ad', organization: { directorate: 'D2', department: 'M2', unit: 'B2' } },
  { id: '1003', employeeNo: '1003', name: 'Üçüncü Kişi', organization: { directorate: 'D1', department: 'M1', unit: 'B1' } }
];
const PROJECTS = [
  { id: 'p1', code: 'AV-10', name: 'Aviyonik', accessLevel: 'FULL', source: 'manual', color: 'blue' },
  { id: 'p2', code: 'GV-20', name: 'Gövde', accessLevel: 'READ', source: 'manual', color: 'rose' }
];
const byId = Object.fromEntries(PEOPLE.map((person) => [person.id, person]));
const task = (id, name, fields = {}) => {
  const assigneeIds = fields.assigneeIds || ['1001'];
  return {
    id, task: name, projectId: 'p1', proje: 'Aviyonik', status: 'todo', progress: 0, priority: 'medium', version: `s-${id}`, wbsId: null, deps: [],
    assigneeIds, sorumlu: assigneeIds.map((person) => byId[person].name), ...fields
  };
};
// Bekleyen, hazır ve planlı ayrımı takvim gününe bağlıdır: tarihler çok eski ya da çok ileridir.
const TASKS = [
  task('onay', 'Tasarım onayı', { targetFinish: '2020-07-20' }),
  task('kart', 'Kart üretimi', { targetFinish: '2020-07-10', deps: [{ id: 'onay', type: 'FS' }], assigneeIds: ['1002'] }),
  task('ileri', 'Saha kurulumu', { plannedStart: '2099-01-10', targetFinish: '2099-02-01', assigneeIds: ['1001', '1003'] }),
  task('test', 'Titreşim testi', { status: 'in_progress', progress: 40, actualStart: '2020-07-01', targetFinish: '2099-01-01', assigneeIds: ['1003'], keyword: 'Analiz' }),
  task('rapor', 'Test raporu', { status: 'in_progress', progress: 80, assigneeIds: ['1001'] }),
  task('eskibiten', 'Eski biten', { status: 'done', progress: 100, targetFinish: '2020-09-01', actualFinish: '2020-07-01' }),
  task('yenibiten', 'Yeni biten', { status: 'done', progress: 100, targetFinish: '2020-08-01', actualFinish: '2020-08-20' })
];

function openBoard(t, { view = 'pano', flow = '', tasks = TASKS, projects = PROJECTS, selectedProject = null, wbs = [], currentUser = { id: '1001', employeeNo: '1001', role: 'admin', accessLevel: 'ADMIN' }, updateTask, schedule = null } = {}) {
  const calls = [];
  let rerender = () => {};
  const state = {
    tasks, projects, wbs, people: PEOPLE, calendars: [], assignableProjects: [], canCreateProjects: true, isSystemAdmin: false,
    currentUser, session: { dataMode: 'demo' }, schedule,
    workspace: { mode: selectedProject ? 'project' : 'portfolio', projects, tasks, wbs, people: PEOPLE, selectedProject },
    actions: {
      openTask: (opened) => calls.push(['openTask', opened.id]),
      async updateTask(id, patch) {
        calls.push(['updateTask', id, patch]);
        const answer = updateTask?.(id, patch);
        if (answer) return answer;
        state.tasks = state.tasks.map((item) => (item.id === id ? { ...item, ...patch } : item));
        state.workspace = { ...state.workspace, tasks: state.tasks };
        rerender((value) => value + 1);
        return { ok: true, value: { taskUpserts: [state.tasks.find((item) => item.id === id)] } };
      }
    }
  };
  function Screen() {
    rerender = React.useState(0)[1];
    const [chosen, setChosen] = React.useState(view);
    const [flowText, setFlowText] = React.useState(flow);
    return React.createElement(TaskOrganizationFilterProvider, null, React.createElement(KanbanView, {
      view: chosen, onViewChange: setChosen, flow: flowText, onFlowChange: (value) => { calls.push(['flow', value]); setFlowText(value); }
    }));
  }
  const mounted = mountDom(Screen, {}, state);
  t.after(() => mounted.unmount());
  return { host: mounted.host, calls, state, unmount: mounted.unmount };
}

const column = (host, id) => host.querySelector(`.kanban-col[data-stage="${id}"]`);
const cardIds = (scope) => [...scope.querySelectorAll('[data-task-id]')].map((node) => node.dataset.taskId);
const card = (host, id) => host.querySelector(`[data-task-id="${id}"]`);
const notice = (host) => host.querySelector('.action-notice')?.textContent ?? '';
const writes = (calls) => calls.filter(([name]) => name === 'updateTask');
const pick = (host, label, option) => {
  click(host.querySelector(`[aria-label="${label}"]`));
  const found = [...document.querySelectorAll('[role="option"]')].find((node) => node.textContent.includes(option));
  assert.ok(found, `${option} seçeneği bulunmalıdır`);
  click(found);
};
async function dragEvent(kind, target) {
  const event = new MouseEvent(kind, { bubbles: true, cancelable: true });
  event.dataTransfer = { setData() {} };
  await act(async () => { target.dispatchEvent(event); });
  return event;
}
async function dragTo(host, id, target) {
  const start = await dragEvent('dragstart', card(host, id));
  if (start.defaultPrevented) return false;
  const over = await dragEvent('dragover', target);
  if (over.defaultPrevented) await dragEvent('drop', target);
  await dragEvent('dragend', card(host, id) || host);
  return over.defaultPrevented;
}

/* ── Sütun kuralları ─────────────────────────────────────────── */

test('ek sütunlar saklanan durumu değiştirmeden tarih, öncül ve ilerlemeden okunur', () => {
  const others = new Map([task('acik', 'Açık'), task('suren', 'Süren', { status: 'in_progress' }), task('biten', 'Biten', { status: 'done' })].map((item) => [item.id, item]));
  const stage = (fields) => flowStage(task('x', 'X', fields), others, TODAY);
  assert.equal(stage({}), 'hazir');
  assert.equal(stage({ plannedStart: TODAY }), 'hazir', 'başlangıç günü gelen iş hazırdır');
  assert.equal(stage({ plannedStart: '2026-12-24' }), 'planli');
  assert.equal(stage({ plannedStart: '2026-12-24', deps: [{ id: 'acik', type: 'FS' }] }), 'planli', 'günü gelmemiş iş öncülünü henüz beklemez');
  assert.equal(stage({ deps: ['acik'] }), 'bekliyor', 'eski düz kimlik biçimi bitiş-başlangıç sayılır');
  assert.equal(stage({ status: 'in_progress', progress: 74 }), 'suruyor');
  assert.equal(stage({ status: 'in_progress', progress: 75 }), 'son');
  assert.equal(stage({ status: 'in_progress', deps: ['acik'] }), 'suruyor', 'başlamış iş öncül bekliyor sayılmaz');
  assert.equal(stage({ status: 'done', plannedStart: '2099-01-01' }), 'bitti');
  assert.equal(stage({ status: 'arsiv' }), 'hazir', 'tanınmayan durum panodan düşmez');
  assert.equal(boardStatus({ status: undefined }), 'todo');
});

test('başlamayı yalnız bitiş-başlangıç ve başlangıç-başlangıç ilişkileri tutar', () => {
  const others = new Map([task('acik', 'Açık'), task('suren', 'Süren', { status: 'in_progress' }), task('biten', 'Biten', { status: 'done' })].map((item) => [item.id, item]));
  const waits = (...deps) => startBlockers({ deps }, others).map((item) => item.id);
  assert.deepEqual(waits({ id: 'acik', type: 'FS' }, { id: 'suren', type: 'FS' }, { id: 'biten', type: 'FS' }), ['acik', 'suren']);
  assert.deepEqual(waits({ id: 'acik', type: 'SS' }, { id: 'suren', type: 'SS' }), ['acik']);
  assert.deepEqual(waits({ id: 'acik', type: 'FF' }, { id: 'acik', type: 'SF' }), []);
  assert.deepEqual(waits({ id: 'gorunmeyen', type: 'FS' }), [], 'kapsam dışındaki öncül hakkında bir şey söylenmez');
});

test('her görev iki panoda da tam bir sütuna düşer', () => {
  const taskById = new Map(TASKS.map((item) => [item.id, item]));
  for (const [stages, stageOf] of [[BOARD_STAGES, boardStatus], [FLOW_STAGES, (item) => flowStage(item, taskById, TODAY)]]) {
    const placed = [...groupByStage(TASKS, stages, stageOf).values()].flat().map((item) => item.id);
    assert.deepEqual(placed.sort(), TASKS.map((item) => item.id).sort());
  }
});

test('kulvarlar kişiye, projeye, önceliğe ve yapı dalına göre kurulur', () => {
  const people = new Map(PEOPLE.map((person) => [person.id, person]));
  const lanes = (lane, tasks, branchOf = new Map()) => buildLanes(tasks, lane, { people, branchOf }).map((item) => [item.title, item.tasks.length]);
  assert.deepEqual(lanes('kisi', [...TASKS.slice(0, 3), { ...TASKS[0], id: 'sahipsiz', assigneeIds: [] }]), [['Aynı Ad', 2], ['Aynı Ad', 1], ['Üçüncü Kişi', 1], ['Sorumlusu yok', 1]], 'aynı adlı kişiler ayrı kulvardır; çok sorumlulu iş her kulvarda görünür');
  assert.deepEqual(lanes('oncelik', [task('a', 'A', { priority: 'low' }), task('b', 'B', { priority: 'critical' }), task('c', 'C', { priority: 'normal' })]), [['Kritik', 1], ['Orta', 1], ['Düşük', 1]]);
  assert.deepEqual(lanes('proje', [task('a', 'A', { projectId: 'p2', proje: 'Gövde', projectCode: 'GV-20' }), task('b', 'B', { projectCode: 'AV-10' })]), [['Aviyonik', 1], ['Gövde', 1]]);
  const leaf = { id: 'yaprak', name: 'Yaprak', code: '1.1.1', children: [] };
  const branch = { id: 'dal', name: 'Donanım', code: '1.1', children: [leaf] };
  const lookup = branchLookup([{ id: 'kok', name: 'Kök', code: '1', children: [branch] }]);
  assert.equal(lookup.get('yaprak').name, 'Donanım', 'derindeki iş ana dalında toplanır');
  assert.deepEqual(lanes('dal', [task('a', 'A', { wbsId: 'yaprak' }), task('b', 'B')], lookup), [['Donanım', 1], ['Dalı yok', 1]]);
});

test('kişi başına devam eden iş yalnız süren işleri ve her sorumluyu bir kez sayar', () => {
  const counts = activeByPerson([...TASKS, task('ikili', 'İkili', { status: 'in_progress', assigneeIds: ['1001', '1001', '1002'] })]);
  assert.deepEqual([...counts].sort(), [['1001', 2], ['1002', 1], ['1003', 1]]);
});

test('akış seçimleri saklanır; bozuk ya da tanınmayan kayıt açılış düzenine döner', () => {
  const opening = readFlowPreference('', FLOW_IDS);
  assert.deepEqual({ ...opening }, { lane: 'yok', limit: 0, closed: ['bitti'] });
  assert.equal(writeFlowPreference(opening), '', 'açılış düzeni tercih olarak yazılmaz');
  for (const chosen of [{ lane: 'kisi', limit: 3, closed: [] }, { lane: 'yok', limit: 0, closed: ['planli', 'bitti'] }]) {
    assert.deepEqual(readFlowPreference(writeFlowPreference(chosen), FLOW_IDS), chosen);
  }
  for (const broken of ['{', 'null', '"x"', '7']) assert.deepEqual({ ...readFlowPreference(broken, FLOW_IDS) }, { ...opening });
  assert.deepEqual(readFlowPreference('{"lane":"uydurma","limit":999,"closed":["yok"]}', FLOW_IDS), { lane: 'yok', limit: 20, closed: [] });
  assert.deepEqual(readFlowPreference(JSON.stringify({ closed: FLOW_IDS }), FLOW_IDS).closed, ['bitti'], 'bütün sütunları kapalı bir pano açılmaz');
  assert.equal(resolveKanbanView('eski'), 'pano');
});

/* ── Pano ve Renkli ──────────────────────────────────────────── */

test('pano işleri üç durumda, açıkları terminden, bitenleri son bitenden sıralar', (t) => {
  const { host } = openBoard(t, { tasks: [...TASKS, task('eski', 'Eski kayıt', { status: 'arsiv' })] });
  assert.deepEqual(cardIds(column(host, 'todo')), ['kart', 'onay', 'ileri', 'eski'], 'termini olmayan ve durumu tanınmayan iş sonda kalır');
  assert.deepEqual(cardIds(column(host, 'in_progress')), ['test', 'rapor']);
  assert.deepEqual(cardIds(column(host, 'done')), ['yenibiten', 'eskibiten']);
  assert.match(column(host, 'todo').querySelector('h3').textContent, /Yapılacak\s*4/);
  assert.equal(column(host, 'todo').querySelector('.kanban-late').textContent, '2 geciken');
  assert.equal(column(host, 'done').querySelectorAll('.kanban-late').length, 0);
  assert.match(card(host, 'yenibiten').textContent, /20 Ağu( 2020)?/, 'biten iş gerçekleşen bitişini yazar');
  assert.doesNotMatch(card(host, 'yenibiten').textContent, /gün/);
  assert.match(card(host, 'kart').textContent, /gün geçti/);
  assert.match(card(host, 'test').textContent, /%40/);
});

test('sütunun sıralaması kendi yönünü taşır ve yön erişilebilir adla yazar', (t) => {
  const { host } = openBoard(t);
  const toggle = (id) => column(host, id).querySelector('.kanban-sort-toggle');
  assert.equal(toggle('todo').getAttribute('aria-label'), 'Termin: eskiden yeniye');
  assert.equal(toggle('done').getAttribute('aria-label'), 'Bitiş: yeniden eskiye');
  click(toggle('todo'));
  assert.deepEqual(cardIds(column(host, 'todo')), ['ileri', 'onay', 'kart']);
  assert.equal(toggle('todo').getAttribute('aria-label'), 'Termin: yeniden eskiye');
  assert.equal(toggle('in_progress').getAttribute('aria-label'), 'Termin: eskiden yeniye');
});

test('sorumlu süzgeci Sicil ile daraltır; kurumsal süzgeçle birleşir ve birlikte temizlenir', (t) => {
  const { host } = openBoard(t);
  pick(host, 'Sorumlu filtresi', 'Üçüncü Kişi');
  assert.deepEqual(cardIds(host).sort(), ['ileri', 'test'], 'çok sorumlulu iş de eşleşir');
  assert.equal(host.querySelector('.plan-count [role="status"]').textContent, '2 / 7 görev');
  // Kurumsal süzgeç D2'ye daralınca 1003 sonuç üretmez; seçimi yine de korunur.
  act(() => { host.querySelector('.task-org-overflow').open = true; });
  pick(host, 'Direktörlük filtresi', 'D2');
  assert.deepEqual(cardIds(host), []);
  assert.match(host.querySelector('[aria-label="Sorumlu filtresi"]').textContent, /Üçüncü Kişi/);
  assert.match(column(host, 'todo').textContent, /Eşleşen görev yok/);
  click(button('Filtreleri temizle', host));
  assert.equal(cardIds(host).length, 7);
  assert.match(host.querySelector('[aria-label="Sorumlu filtresi"]').textContent, /Tüm sorumlular/);
});

test('arama kartları daraltır ve sütun sayısı görünen işi yazar', (t) => {
  const { host } = openBoard(t);
  enter(host.querySelector('[aria-label="Kanban görevlerinde ara"]'), 'TİTREŞİM');
  assert.deepEqual(cardIds(host), ['test']);
  assert.match(column(host, 'in_progress').querySelector('h3').textContent, /1$/);
});

test('sürüklenen iş yeni durumunu tek yazmayla alır; aynı sütuna bırakmak yazmaz', async (t) => {
  const { host, calls } = openBoard(t);
  assert.equal(await dragTo(host, 'onay', column(host, 'todo')), true);
  assert.deepEqual(writes(calls), []);
  await dragTo(host, 'onay', column(host, 'done'));
  assert.deepEqual(writes(calls), [['updateTask', 'onay', { status: 'done' }]]);
  assert.ok(cardIds(column(host, 'done')).includes('onay'));
  assert.equal(notice(host), '', 'olağan taşıma panoyu iten bir bildirim açmaz');
  assert.match(host.querySelector('.sr-only[role="status"]').textContent, /Tamamlandı durumuna alındı/);
});

test('yetkisi olmayan iş sürüklenmez, nedeni yazar ve menüsü kapalıdır', async (t) => {
  const { host, calls } = openBoard(t, {
    tasks: [task('okunur', 'Salt okunur iş', { projectId: 'p2', proje: 'Gövde', assigneeIds: ['1002'] })],
    currentUser: { id: '1001', employeeNo: '1001', role: 'user', accessLevel: 'USER' }
  });
  assert.equal(await dragTo(host, 'okunur', column(host, 'done')), false);
  assert.match(notice(host), /salt okunur|yetki/i);
  key('F10', card(host, 'okunur'), { shiftKey: true });
  const item = [...document.querySelectorAll('[role="menuitem"]')].find((node) => node.textContent.startsWith('Tamamlandı durumuna al'));
  assert.equal(item.getAttribute('aria-disabled'), 'true');
  click(item);
  assert.deepEqual(writes(calls), []);
});

test('kaydedilemeyen taşıma nedeni yazar, vazgeçilen onay sessiz kalır', async (t) => {
  const answers = [{ ok: false, error: { message: 'Kayıt başka bir oturumda değişti.' } }, { ok: false, cancelled: true }];
  const { host } = openBoard(t, { updateTask: () => answers.shift() });
  await dragTo(host, 'onay', column(host, 'done'));
  assert.match(notice(host), /başka bir oturumda değişti/);
  assert.equal(host.querySelector('.action-notice').getAttribute('role'), 'alert');
  await dragTo(host, 'test', column(host, 'todo'));
  assert.equal(notice(host), '');
});

test('kart klavyeyle gezilir, açılır ve menüden durum değiştirir', async (t) => {
  const { host, calls } = openBoard(t);
  assert.equal(host.querySelectorAll('.k-card[tabindex="0"]').length, 3, 'her sütunda tek sekme durağı vardır');
  act(() => card(host, 'kart').focus());
  key('ArrowDown');
  assert.equal(document.activeElement.dataset.taskId, 'onay');
  key('ArrowRight');
  assert.equal(document.activeElement.dataset.taskId, 'test');
  key('Enter');
  assert.deepEqual(calls, [['openTask', 'test']]);
  key('ContextMenu');
  assert.equal(document.activeElement.textContent.startsWith('Görevi aç'), true);
  await act(async () => { button('Yapılacak durumuna al').click(); });
  assert.deepEqual(writes(calls), [['updateTask', 'test', { status: 'todo' }]]);
});

test('kart düğmesi görevi açmadan işlem menüsünü açar', (t) => {
  const { host, calls } = openBoard(t);
  click(button('Tasarım onayı: işlemler', host));
  assert.deepEqual([...document.querySelectorAll('[role="menuitem"] span')].map((node) => node.textContent), ['Görevi aç', 'Devam ediyor durumuna al', 'Tamamlandı durumuna al']);
  assert.deepEqual(calls, []);
});

test('pano söküldükten sonra vurgu zamanlayıcısı çalışmaz', async (t) => {
  const timers = [];
  const { host, unmount } = openBoard(t);
  const originalClear = globalThis.clearTimeout;
  t.mock.method(globalThis, 'clearTimeout', (id) => { timers.push(id); originalClear(id); });
  const started = [];
  const original = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', (work, delay, ...rest) => { const id = original(work, delay, ...rest); if (delay === 900) started.push(id); return id; });
  await dragTo(host, 'onay', column(host, 'done'));
  unmount();
  assert.equal(started.length, 1);
  assert.ok(timers.includes(started[0]));
});

test('renkli düzen etiketi kartta gösterir, pano sade kalır', (t) => {
  const { host } = openBoard(t);
  assert.doesNotMatch(card(host, 'test').textContent, /Analiz/);
  click(button('Renkli', host));
  assert.match(card(host, 'test').textContent, /Analiz/);
  assert.notEqual(card(host, 'test').style.getPropertyValue('--k-color'), '');
});

/* ── Akış ────────────────────────────────────────────────────── */

test('akış panosu altı sütuna ayrılır; bitenler sayısıyla kapalı başlar', (t) => {
  const { host, calls } = openBoard(t, { view: 'akis' });
  const placed = Object.fromEntries(FLOW_IDS.map((id) => [id, cardIds(column(host, id))]));
  assert.deepEqual(placed, { planli: ['ileri'], bekliyor: ['kart'], hazir: ['onay'], suruyor: ['test'], son: ['rapor'], bitti: [] });
  assert.match(card(host, 'kart').textContent, /Tasarım onayı/, 'beklenen iş kartta yazar');
  assert.match(card(host, 'test').textContent, /gündür/);
  click(button('Tamamlandı: 2 iş, sütunu aç', host));
  assert.deepEqual(cardIds(column(host, 'bitti')), ['yenibiten', 'eskibiten']);
  assert.deepEqual(JSON.parse(calls.at(-1)[1]).closed, []);
});

test('akışta aynı duruma bırakmak yazmaz, işin neden yerinde kaldığını yazar', async (t) => {
  const { host, calls } = openBoard(t, { view: 'akis' });
  await dragTo(host, 'kart', column(host, 'hazir'));
  assert.deepEqual(writes(calls), []);
  assert.match(notice(host), /Öncül bekliyor sütununda.*öncül ve ilerlemeden okunur/);
  await dragTo(host, 'kart', column(host, 'son'));
  assert.deepEqual(writes(calls), [['updateTask', 'kart', { status: 'in_progress' }]], 'sütunun saklanan durumu yazılır');
  assert.match(notice(host), /Devam ediyor sütununda/);
  await dragTo(host, 'onay', column(host, 'bitti'));
  assert.deepEqual(writes(calls).at(-1), ['updateTask', 'onay', { status: 'done' }], 'kapalı sütun bırakmaya açıktır');
});

test('iş sınırı uyarır ama taşımayı engellemez', async (t) => {
  const { host, calls } = openBoard(t, { view: 'akis', flow: '{"lane":"yok","limit":1,"closed":["bitti"]}' });
  assert.doesNotMatch(host.querySelector('.plan-footline').textContent, /sınırının üstünde/);
  await dragTo(host, 'onay', column(host, 'suruyor'));
  assert.equal(writes(calls).length, 1);
  assert.match(notice(host), /Aynı Ad: devam eden 2 iş; sınır 1/);
  assert.match(host.querySelector('.plan-footline').textContent, /1 kişi iş sınırının üstünde/);
});

test('kulvar işi yalnız kendi kulvarında taşır, katlanır ve sayısını korur', async (t) => {
  const { host, calls } = openBoard(t, { view: 'akis', flow: '{"lane":"kisi","limit":0,"closed":["bitti"]}' });
  const cell = (lane, stage) => host.querySelector(`[data-lane="${lane}"][data-stage="${stage}"]`);
  assert.deepEqual([...host.querySelectorAll('.kanban-lane h4 b')].map((node) => node.textContent), ['Aynı Ad', 'Aynı Ad', 'Üçüncü Kişi']);
  assert.equal(cardIds(host).filter((id) => id === 'ileri').length, 2, 'iki sorumlulu iş iki kulvarda görünür');
  assert.match(host.querySelector('.is-head h3').textContent, /Planlandı\s*1/, 'sütun toplamı işi bir kez sayar');
  assert.equal(await dragTo(host, 'onay', cell('1003', 'suruyor')), false, 'kulvar değiştirmek sorumluyu değiştirmez');
  assert.deepEqual(writes(calls), []);
  assert.equal(await dragTo(host, 'onay', cell('1001', 'suruyor')), true);
  assert.deepEqual(writes(calls), [['updateTask', 'onay', { status: 'in_progress' }]]);
  const fold = host.querySelector('.kanban-lane h4 button');
  click(fold);
  assert.equal(fold.getAttribute('aria-expanded'), 'false');
  assert.equal(Boolean(cell('1001', 'suruyor')), false);
});

test('görünüm menüsü kulvar, sınır ve sütun seçimini saklar; son sütun kapanmaz', (t) => {
  const { host, calls } = openBoard(t, { view: 'akis' });
  click(button('Görünüm', host));
  const menu = document.querySelector('.flow-menu');
  click(button('Öncelik', menu));
  click(button('Sınırı artır', menu));
  for (const { title } of FLOW_STAGES.slice(0, 5)) click(menu.querySelector(`[role="switch"][aria-label="${title}"]`));
  assert.deepEqual(readFlowPreference(calls.at(-1)[1], FLOW_IDS), { lane: 'oncelik', limit: 1, closed: ['planli', 'bekliyor', 'hazir', 'suruyor', 'bitti'] }, 'en az bir sütun açık kalır');
  assert.equal([...menu.querySelectorAll('.seg button')].some((node) => node.textContent === 'Yapı dalı'), false, 'yapı dalı tek projede anlamlıdır');
});

test('hızlı süzgeçler yalnız akışta çalışır ve birlikte daraltır', (t) => {
  const { host } = openBoard(t, { view: 'akis', schedule: { tasks: { onay: { isCritical: true }, kart: { isCritical: true } }, projects: {} } });
  click(button('Kritik yolda', host));
  assert.deepEqual(cardIds(host).sort(), ['kart', 'onay']);
  assert.match(card(host, 'onay').textContent, /Kritik yolda/, 'kritik iş yalnız simgeyle anlatılmaz');
  click(button('Bana ait', host));
  assert.deepEqual(cardIds(host), ['onay']);
  click(button('Pano', host));
  assert.equal(cardIds(host).length, 7, 'gizlenen süzgeç panoyu daraltmaz');
});

test('kilometre taşı normalleşince gerçekleşmeyen durum değişikliği duyurulmaz', async (t) => {
  const item = task('tas', 'Teslim', { milestone: true });
  const { host } = openBoard(t, { tasks: [item], updateTask: () => ({ ok: true, value: { taskUpserts: [item] } }) });
  await dragTo(host, 'tas', column(host, 'in_progress'));
  assert.match(notice(host), /durum değişmedi/);
  assert.equal(host.querySelector('.sr-only[role="status"]').textContent, '');
});

test('sürükleme sırasında aramayla gizlenen görev bırakılınca kayıt yapılmaz', async (t) => {
  const { host, calls } = openBoard(t);
  await dragEvent('dragstart', card(host, 'onay'));
  enter(host.querySelector('[aria-label="Kanban görevlerinde ara"]'), 'Titreşim');
  assert.equal(card(host, 'onay'), null);
  await dragEvent('drop', column(host, 'done'));
  assert.deepEqual(writes(calls), []);
});

/* ── Uçuştaki kayıt, odak ve sekme durağı ─────────────────────── */

const later = () => { let done; const promise = new Promise((resolve) => { done = resolve; }); return { promise, done }; };
const chooseStatus = async (host, node, label) => {
  act(() => node.focus());
  key('ContextMenu', node);
  await act(async () => { button(`${label} durumuna al`).click(); });
};

test('yazma başlatmayan bırakma, uçuştaki kaydın hatasını gizlemez', async (t) => {
  const answer = later();
  const { host, calls } = openBoard(t, { updateTask: () => answer.promise });
  await dragTo(host, 'onay', column(host, 'done'));
  await dragTo(host, 'ileri', column(host, 'todo'));
  assert.equal(writes(calls).length, 1);
  await act(async () => answer.done({ ok: false, error: { code: 'CONFLICT', message: 'Sürüm değişti.' } }));
  assert.match(notice(host), /Sürüm değişti/);
});

test('sıralama değişince çizilen kartlardan biri sekme durağı kalır', (t) => {
  // Ekrana yaklaşmayan gözlemci: sütun ilk 30 kartla kalır.
  const previous = globalThis.IntersectionObserver;
  globalThis.IntersectionObserver = window.IntersectionObserver = class { observe() {} disconnect() {} unobserve() {} };
  t.after(() => { globalThis.IntersectionObserver = window.IntersectionObserver = previous; });
  const tasks = Array.from({ length: 60 }, (_, at) => task(`t${at}`, `İş ${at}`, { targetFinish: `2030-0${1 + Math.floor(at / 28)}-${String(1 + (at % 28)).padStart(2, '0')}` }));
  const { host } = openBoard(t, { tasks });
  act(() => card(host, 't0').focus());
  click(column(host, 'todo').querySelector('header button, h3 button, button'));
  assert.equal(cardIds(column(host, 'todo')).length, 30);
  const stops = column(host, 'todo').querySelectorAll('.k-card[tabindex="0"]');
  assert.equal(stops.length, 1);
});

test('akış hücresi ilk genişletmeden sonra kısaltılabilir', (t) => {
  const tasks = Array.from({ length: 210 }, (_, at) => task(`t${at}`, `İş ${at}`));
  const { host } = openBoard(t, { view: 'akis', tasks, flow: '{"lane":"proje","limit":0,"closed":["bitti"]}' });
  assert.equal(cardIds(host).length, 6);
  click([...host.querySelectorAll('button')].find((node) => /iş daha/.test(node.textContent)));
  assert.equal(cardIds(host).length, 106);
  click([...host.querySelectorAll('button')].find((node) => /Kısalt/.test(node.textContent)));
  assert.equal(cardIds(host).length, 6);
});

test('iki kulvarda görünen iş klavyeyle taşınınca odak kendi kulvarında kalır', async (t) => {
  const tasks = [task('ortak', 'Ortak iş', { assigneeIds: ['1001', '1003'] })];
  const { host } = openBoard(t, { view: 'akis', tasks, flow: '{"lane":"kisi","limit":0,"closed":["bitti"]}' });
  const copy = () => host.querySelector('[data-lane="1003"] [data-task-id="ortak"], [data-lane="1003"][data-stage] [data-task-id="ortak"]');
  await chooseStatus(host, copy(), 'Devam ediyor');
  assert.equal(document.activeElement.dataset.taskId, 'ortak');
  assert.equal(document.activeElement.closest('[data-lane]').dataset.lane, '1003');
});

test('akış açıklaması iş sınırı uyarısını gizlemez', async (t) => {
  const tasks = [task('suren', 'Süren iş', { status: 'in_progress', progress: 20 }), task('yeni', 'Yeni iş')];
  const { host } = openBoard(t, { view: 'akis', tasks, flow: '{"lane":"yok","limit":1,"closed":["bitti"]}' });
  await dragTo(host, 'yeni', column(host, 'son'));
  assert.match(notice(host), /Devam ediyor sütununda/);
  assert.match(notice(host), /devam eden 2 iş; sınır 1/);
});

test('aynı adlı kişi kulvarları ekran okuyucuda Sicil ile ayrılır', (t) => {
  const { host } = openBoard(t, { view: 'akis', tasks: [task('a', 'Bir'), task('b', 'İki', { assigneeIds: ['1002'] })], flow: '{"lane":"kisi","limit":0,"closed":[]}' });
  const labels = [...host.querySelectorAll('.kanban-lane')].map((node) => node.getAttribute('aria-label'));
  assert.equal(new Set(labels).size, 2);
  assert.match(labels.join(), /1001.*1002/);
});
