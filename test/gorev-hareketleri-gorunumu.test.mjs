import assert from 'node:assert/strict';
import test from 'node:test';
import { act } from 'react';
import { button, click, enter, key, mountDom } from './helpers/clientDomHarness.mjs';
import { ACTIVITY_VIEWS, resolveActivityView } from '../src/features/reports/activities/activityViews.js';

const { groupByDay, shiftDay, targetSteps } = await import('../src/features/reports/activities/activityModel.js');
const { TaskActivitiesView } = await import('../src/features/reports/activities/TaskActivitiesView.jsx');
const wait = (ms = 260) => act(() => new Promise((resolve) => { setTimeout(resolve, ms); }));
const part = (field, label, before, after) => ({ field, label, before, after });
const item = (id, fields = {}) => ({
  id, occurredAt: '2026-09-08T10:00:00Z', actorId: '123', actorName: 'Ayşe Kaya', projectCode: 'PRJ-1', projectName: 'Radar', taskId: 'gorev', taskTitle: 'Donanım teslimi',
  taskAvailable: true, kind: 'updated', parts: [part('targetFinish', 'Termin', '18 Eyl 2026', '05 Eki 2026')], detailsLimited: false, ...fields
});
const LONG = 'Gecelik yedek ve haftalık tam kopya alınacak; geri dönüş denemesi her ayın ilk iş gününde kayıt altına alınacak.';
const ITEMS = [
  item('1'),
  item('2', { taskId: 'silinen', taskTitle: 'Eski şema', taskAvailable: false, kind: 'deleted', parts: [], actorName: 'Can Özkan' }),
  item('3', { occurredAt: '2026-09-07T10:00:00Z', taskId: 'uzun', taskTitle: 'Yedekleme', detailsLimited: true,
    parts: [part('description', 'Notlar', null, LONG), ...['A', 'B', 'C', 'D'].map((name) => part('x', name, 'eski', null))] })
];
const HISTORY = [ITEMS[0], item('0', { occurredAt: '2026-09-01T10:00:00Z', kind: 'created', actorName: 'Burak Şahin', parts: [part('targetFinish', 'Termin', null, '18 Eyl 2026')] })];

const answer = (url) => {
  const history = url.searchParams.has('taskId');
  const items = history ? HISTORY : ITEMS;
  return { items, total: history ? items.length : 60, page: Number(url.searchParams.get('page') || 0), pageSize: Number(url.searchParams.get('pageSize') || 25),
    summary: { tasks: 3, people: 2, completed: 0 }, scope: 'team', canViewTeam: true, range: { from: '2026-09-08', to: '2026-09-08' },
    filters: { people: [{ id: '123', name: 'Ayşe Kaya', organization: { directorate: 'D', department: 'M', unit: 'B' } }], projects: [{ id: 'proje', name: 'Radar', code: 'PRJ-1' }] } };
};

async function open(t, { props = {}, state = {}, respond = answer } = {}) {
  const requests = [], opened = [], previous = globalThis.fetch;
  globalThis.fetch = async (url) => {
    requests.push(new URL(String(url), 'http://localhost'));
    const body = respond(requests.at(-1));
    return Response.json(body, { status: body.error ? 500 : 200 });
  };
  const view = mountDom(TaskActivitiesView, { active: true, ...props }, {
    session: { dataMode: 'actual', sicil: '101', roles: [] }, actions: { openTask: async (id) => { opened.push(id); return { ok: true }; } }, ...state
  });
  t.after(() => { view.unmount(); globalThis.fetch = previous; });
  await wait();
  return { ...view, requests, opened, sent: (name) => requests.at(-1).searchParams.get(name) };
}

test('Akış hareketleri güne böler; kişi, görev, eylem ve değişen değerler ayrı okunur', async (t) => {
  const { host } = await open(t);
  assert.deepEqual([...host.querySelectorAll('.activity-day')].map((day) => day.querySelectorAll('li').length), [2, 1]);
  assert.equal(host.querySelector('.board-head h2').textContent, '60 hareket');
  assert.match(host.querySelector('.board-head p').textContent, /^3 görev, 2 ekip üyesi, 0 tamamlanan görev\. Saatler Türkiye saatidir\.$/);
  const [first, deleted] = host.querySelectorAll('.activity-row');
  assert.match(first.querySelector('p').textContent, /^Ayşe Kaya Donanım teslimi görevini güncelledi$/);
  assert.equal(first.querySelector('time').textContent, '13:00');
  assert.equal(first.querySelector('del').textContent, 'önceki değer 18 Eyl 2026');
  assert.equal(first.querySelector('ins').textContent, 'yeni değer 05 Eki 2026');
  assert.match(deleted.textContent, /Eski şema \(silinmiş\) görevini sildi/);
  assert.equal(deleted.querySelector('button'), null, 'silinmiş görevin açılacak geçmişi yoktur');
});

test('uzun metin ve çok alan katlı gelir, yerinde açılır; boşaltılan alan gizlenmez', async (t) => {
  const { host } = await open(t);
  const row = host.querySelectorAll('.activity-row')[2];
  assert.ok(row.querySelector('.activity-changes').classList.contains('is-folded'));
  assert.equal(row.querySelectorAll('.activity-change').length, 4);
  assert.match(row.textContent, /ayrıntılarının bir bölümü gösteriliyor/);
  click(button('1 alan daha', row));
  assert.equal(row.querySelectorAll('.activity-change').length, 5);
  assert.equal(row.querySelectorAll('.activity-empty').length, 4);
  assert.equal(button('Daralt', row).getAttribute('aria-expanded'), 'true');
});

test('Defter her değişen alana bir satır verir; işlemin künyesi bir kez yazılır', async (t) => {
  const { host } = await open(t, { props: { view: 'defter' } });
  const groups = [...host.querySelectorAll('.activity-ledger tbody')];
  assert.deepEqual(groups.map((group) => group.rows.length), [1, 1, 5]);
  assert.equal(groups[2].rows[0].cells[0].rowSpan, 5);
  assert.deepEqual([...groups[0].rows[0].cells].slice(-3).map((cell) => cell.textContent), ['Termin', '18 Eyl 2026', '05 Eki 2026']);
  assert.deepEqual([...groups[1].rows[0].cells].slice(-3).map((cell) => cell.textContent), ['—', '—', '—']);
});

test('görev adı geçmişi açar: ikinci istek yalnız o görevi okur, termin adımları ve görevi açma oradadır', async (t) => {
  const { host, requests, opened, sent } = await open(t);
  const trigger = button('Donanım teslimi', host);
  click(trigger);
  await wait();
  const panel = document.querySelector('[role="dialog"]');
  assert.equal(panel.getAttribute('aria-label'), 'Donanım teslimi geçmişi');
  assert.deepEqual([sent('taskId'), sent('period'), sent('scope')], ['gorev', 'custom', 'visible']);
  assert.equal(shiftDay(sent('from'), 364), sent('to'), 'Başlangıç ve bitiş dahil tam 365 gün');
  assert.deepEqual([...panel.querySelectorAll('.task-history-target li')].map((step) => step.textContent), ['18 Eyl 2026ilk termin', '05 Eki 2026Ayşe Kaya']);
  assert.match(panel.textContent, /Son bir yılda 2 hareket/);
  const count = requests.length;
  key('Escape', panel);
  assert.equal(document.querySelector('[role="dialog"]'), null);
  assert.equal(requests.length, count, 'panel kapanınca liste yeniden okunmaz');
  click(trigger);
  await wait();
  click(button('Görevi aç'));
  assert.deepEqual(opened, ['gorev']);
});

test('açılamayan görev ve başarısız sorgu ekranda söylenir; geçmişte hata listeyi bozmaz', async (t) => {
  let fail = false;
  const { host } = await open(t, {
    respond: (url) => (fail ? { error: { message: 'İşlem tamamlanamadı.' } } : answer(url)),
    state: { actions: { openTask: async () => ({ ok: false }) } }
  });
  fail = true;
  click(button('Donanım teslimi', host));
  await wait();
  assert.equal(document.querySelector('[role="dialog"] [role="alert"]').textContent, 'İşlem tamamlanamadı.');
  assert.equal(host.querySelectorAll('.activity-row').length, 3);
  click(button('Görevi aç'));
  await wait(20);
  assert.match(host.querySelector('[role="alert"]').textContent, /Görev açılamadı/);
  click(button('Yenile', host));
  await wait();
  assert.equal(host.querySelector('[role="alert"]').textContent, 'İşlem tamamlanamadı.');
});

test('okunamayan ya da henüz sorulmayan hareket sıfır sayılmaz', async (t) => {
  let fail = true;
  const { host, requests } = await open(t, { respond: (url) => (fail ? { error: { message: 'İşlem tamamlanamadı.' } } : answer(url)) });
  const head = () => [host.querySelector('.board-head h2').textContent, host.querySelector('.board-head p').textContent.split('.')[0]];
  assert.deepEqual(head(), ['— hareket', 'Hareketler okunamadı']);
  fail = false;
  click(button('Yenile', host));
  await wait();
  assert.deepEqual(head(), ['60 hareket', '3 görev, 2 ekip üyesi, 0 tamamlanan görev']);
  act(() => {
    const period = host.querySelector('select[aria-label="Dönem"]');
    period.value = 'custom';
    period.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await wait();
  const sent = requests.length;
  const finish = host.querySelector('[aria-label="Hareket bitiş tarihi"]');
  act(() => finish.focus());
  enter(finish, '');
  act(() => finish.blur());
  await wait();
  assert.deepEqual(head(), ['— hareket', 'Başlangıç ve bitiş tarihini seçin']);
  assert.doesNotMatch(host.querySelector('.activity-scroll').textContent, /bulunmuyor|yükleniyor/);
  assert.equal(requests.length, sent, 'yarım aralık sunucuya gitmez');
});

test('süzgeçler sunucuya gider, ilk sayfaya döner; temizleme oturumu değiştirmez', async (t) => {
  const { host, sent } = await open(t);
  const missing = (text) => ![...host.querySelectorAll('button')].some((node) => node.textContent.trim() === text);
  const select = (label, value) => act(() => {
    const node = host.querySelector(`select[aria-label="${label}"]`);
    node.value = value;
    node.dispatchEvent(new Event('change', { bubbles: true }));
  });
  assert.equal(sent('period'), 'today');
  assert.ok(missing('Filtreleri Temizle'));
  click(button('Sonraki', host));
  await wait();
  assert.equal(sent('page'), '1');
  click(button('Tamamlanan', host));
  await wait();
  assert.deepEqual([sent('kind'), sent('page')], ['completed', '0']);
  assert.equal(button('Tamamlanan', host).getAttribute('aria-pressed'), 'true');
  select('Kapsam', 'mine');
  await wait();
  select('Dönem', 'custom');
  await wait();
  assert.deepEqual([sent('scope'), sent('period'), sent('from'), sent('to')], ['mine', 'custom', '2026-09-08', '2026-09-08']);
  click(button('Filtreleri Temizle', host));
  await wait();
  assert.deepEqual(['kind', 'scope', 'from', 'person', 'projectId'].map(sent), Array(5).fill(null));
  assert.equal(sent('period'), 'today');
  assert.ok(missing('Filtreleri Temizle'));
});

test('kişi seçimi aranarak sunucuya kimlikle gider', async (t) => {
  const { host, sent } = await open(t);
  click(host.querySelector('[aria-label="Güncelleyen kişi"]'));
  enter(document.querySelector('input[placeholder="Kişi ara"]'), 'ayşe');
  click([...document.querySelectorAll('[role="option"]')].find((node) => node.textContent.includes('Ayşe Kaya')));
  await wait();
  assert.equal(sent('person'), '123');
});

test('tanıtım verisinde hareket sayısı uydurulmaz ve istek gönderilmez', async (t) => {
  const { host, requests } = await open(t, { state: { session: { dataMode: 'demo' } } });
  assert.match(host.textContent, /Gerçek Sistem verilerinden/);
  assert.equal(/\d/.test(host.textContent), false);
  assert.equal(requests.length, 0);
});

test('oluşturma görünmüyorsa ilk bilinen termin "ilk termin" sayılmaz; tek değer çizilmez', () => {
  const moved = (before, after) => item('x', { parts: [part('targetFinish', 'Termin', before, after)] });
  assert.deepEqual(targetSteps([moved('2', null), moved('1', '2')]).map((step) => [step.value, step.note]), [['1', 'önceki termin'], ['2', 'Ayşe Kaya'], ['boş', 'Ayşe Kaya']]);
  assert.deepEqual(targetSteps([moved(null, '1')]).map((step) => [step.value, step.note]), [['boş', 'önceki termin'], ['1', 'Ayşe Kaya']]);
  assert.deepEqual(targetSteps([item('c', { kind: 'created', parts: [part('targetFinish', 'Termin', null, '1')] })]), []);
});

test('gün başlığı Türkiye gününe göredir; yıl yalnız başka yılda yazılır', () => {
  const days = groupByDay([item('1', { occurredAt: '2026-01-01T21:30:00Z' }), item('2', { occurredAt: '2025-12-31T22:00:00Z' }), item('3', { occurredAt: '2025-12-31T20:00:00Z' })], '2026-01-02');
  assert.deepEqual(days.map((day) => day.title), ['Bugün, 2 Oca Cuma', 'Dün, 1 Oca Perşembe', '31 Ara 2025 Çarşamba']);
});

test('bilinmeyen düzen tercihi Akış’a döner', () => {
  assert.deepEqual(ACTIVITY_VIEWS.map((view) => view.id), ['akis', 'defter']);
  assert.equal(resolveActivityView('defter'), 'defter');
  assert.equal(resolveActivityView('kart'), 'akis');
});

test('oturum veya kısmi görev kapsamı değişince açık geçmiş ve önceki sorgu anında kaldırılır', async (t) => {
  const projects = [{ id: 'p', accessLevel: 'PARTIAL' }];
  const state = { session: { dataMode: 'actual', currentUser: { id: 'a' } }, projects, tasks: [{ projectId: 'p', id: 'gorev' }] };
  const previous = globalThis.fetch;
  globalThis.fetch = async (url) => Response.json(answer(new URL(String(url), 'http://localhost')));
  const view = mountDom(TaskActivitiesView, {}, state);
  t.after(() => { view.unmount(); globalThis.fetch = previous; });
  for (const change of [{ session: { ...state.session, currentUser: { id: 'b' } } }, { tasks: [{ projectId: 'p', id: 'iki' }] }, { projects: [] }]) {
    await wait();
    click(button('Donanım teslimi', view.host));
    await wait();
    assert.ok(document.querySelector('.task-history'));
    Object.assign(state, change);
    view.render({});
    assert.equal(document.querySelector('.task-history'), null);
    assert.doesNotMatch(view.host.textContent, /Ayşe Kaya|Donanım teslimi/);
  }
});

test('yetki ve görev sırası değişince arama ve açık geçmiş korunur, tam erişim kaldırılınca temizlenir', async (t) => {
  const projects = [{ id: 'p', accessLevel: 'PARTIAL' }, { id: 'f', accessLevel: 'FULL' }];
  const tasks = [{ projectId: 'p', id: 'gorev' }, { projectId: 'p', id: 'diger' }];
  const projectAccess = projects.map(({ id, accessLevel }) => ({ projectId: id, accessLevel, reasons: ['ASSIGNEE', 'TASK_CREATOR'] }));
  const state = { session: { dataMode: 'actual', currentUser: { id: 'a' }, projectAccess }, projects, tasks };
  const previous = globalThis.fetch;
  globalThis.fetch = async (url) => Response.json(answer(new URL(String(url), 'http://localhost')));
  const view = mountDom(TaskActivitiesView, {}, state);
  t.after(() => { view.unmount(); globalThis.fetch = previous; });
  const search = () => view.host.querySelector('[aria-label="Görev adına göre ara"]');
  enter(search(), 'Donanım');
  await wait();
  click(button('Donanım teslimi', view.host));
  const panel = document.querySelector('.task-history');
  assert.ok(panel);
  state.projects = [...projects].reverse();
  state.tasks = [...tasks].reverse();
  state.session = { ...state.session, projectAccess: [...projectAccess].reverse().map((entry) => ({
    ...entry, reasons: [...entry.reasons].reverse()
  })) };
  view.render({});
  assert.equal(search().value, 'Donanım');
  assert.equal(document.querySelector('.task-history'), panel);
  state.projects = projects.slice(0, 1);
  view.render({});
  assert.equal(search().value, '');
  assert.equal(document.querySelector('.task-history'), null);
});

test('ekleme süzgeci korur, eş sorumlu kaybı ve tam yetkili projeden çıkış geçmişi kapatır', async (t) => {
  const task = { projectId: 'p', id: 'gorev', assigneeIds: ['a', 'b'] };
  const state = { session: { dataMode: 'actual', currentUser: { id: 'a' } },
    projects: [{ id: 'p', accessLevel: 'FULL' }], tasks: [task], people: [{ id: 'a' }, { id: 'b' }] };
  t.mock.method(globalThis, 'fetch', async (url) => Response.json(answer(new URL(String(url), 'http://localhost'))));
  const view = mountDom(TaskActivitiesView, {}, state);
  t.after(() => view.unmount());
  const search = () => view.host.querySelector('[aria-label="Görev adına göre ara"]');
  enter(search(), 'Donanım');
  await wait();
  click(button('Donanım teslimi', view.host));
  state.tasks = [...state.tasks, { projectId: 'p', id: 'ek' }];
  view.render({});
  assert.ok(document.querySelector('.task-history'));
  for (const change of [{ tasks: [{ ...task, assigneeIds: ['a'] }, state.tasks[1]] },
    { people: [{ id: 'a' }] }, { tasks: state.tasks.slice(1) }]) {
    Object.assign(state, change);
    view.render({});
    assert.equal(search().value, 'Donanım');
    assert.equal(document.querySelector('.task-history'), null);
    assert.doesNotMatch(view.host.textContent, /Ayşe Kaya/);
    await wait();
    click(button('Donanım teslimi', view.host));
  }
});

test('tam erişim kısmiye indikten sonra geciken yanıt kimlikleri geri getirmez', async (t) => {
  const state = { session: { dataMode: 'actual', currentUser: { id: 'a' } },
    projects: [{ id: 'p', accessLevel: 'FULL' }], tasks: [] };
  const old = Promise.withResolvers();
  t.mock.method(globalThis, 'fetch', async (url) => {
    const data = answer(new URL(String(url), 'http://localhost'));
    if (state.projects[0].accessLevel === 'FULL') { await old.promise; return Response.json(data); }
    return Response.json({ ...data, items: [] });
  });
  const view = mountDom(TaskActivitiesView, {}, state);
  t.after(() => view.unmount());
  await wait();
  state.projects = [{ id: 'p', accessLevel: 'PARTIAL' }];
  view.render({});
  old.resolve();
  await wait();
  assert.doesNotMatch(view.host.textContent, /Ayşe Kaya/);
});

test('bozuk başarılı yanıtta son yetkili seçenekler korunur, hareketler gösterilmez', async (t) => {
  let broken = null;
  const { host } = await open(t, { respond: (url) => broken ?? answer(url) });
  broken = {};
  click(button('Yenile', host));
  await wait();
  assert.match(host.querySelector('[role="alert"]').textContent, /okunamadı/);
  assert.equal(host.querySelector('[aria-label="Kapsam"]').value, 'team');
  assert.equal(host.querySelectorAll('.activity-row').length, 0);
  broken = { ...answer(new URL('http://localhost')), items: [item('bozuk', { actorName: {} })] };
  click(button('Yenile', host));
  await wait();
  assert.match(host.querySelector('[role="alert"]').textContent, /okunamadı/);
});

test('yetki genişlerken arama ve geçmiş korunur, daralınca eski içerik geri gelmez', async (t) => {
  const state = { session: { dataMode: 'actual', currentUser: { id: 'a' } }, projects: [{ id: 'p', accessLevel: 'FULL' }],
    tasks: [{ id: 'gorev', projectId: 'p' }] };
  t.mock.method(globalThis, 'fetch', async (url) => Response.json(answer(new URL(String(url), 'http://localhost'))));
  const view = mountDom(TaskActivitiesView, {}, state);
  t.after(() => view.unmount());
  const search = () => view.host.querySelector('[aria-label="Görev adına göre ara"]');
  enter(search(), 'Donanım');
  await wait();
  click(button('Donanım teslimi', view.host));
  await wait();
  state.projects = [...state.projects, { id: 'ek', accessLevel: 'FULL' }];
  view.render({});
  assert.equal(search().value, 'Donanım');
  assert.ok(document.querySelector('.task-history'));
  state.projects = state.projects.slice(0, 1);
  view.render({});
  assert.equal(document.querySelector('.task-history'), null);
  assert.doesNotMatch(view.host.textContent, /Ayşe Kaya/);
});

test('geçmiş iki sayfadan bire düşünce kaldırılan düğmenin odağı açık panele geçer', async (t) => {
  const { host } = await open(t, { respond(url) {
    const data = answer(url);
    return url.searchParams.has('taskId') ? { ...data, total: data.page ? 50 : 51, page: 0 } : data;
  } });
  click(button('Donanım teslimi', host));
  await wait();
  const panel = document.querySelector('.task-history');
  const next = panel.querySelector('[aria-label="Sonraki hareket sayfası"]');
  act(() => next.focus());
  click(next);
  await wait();
  assert.equal(panel.querySelector('nav'), null);
  assert.equal(document.activeElement, panel);
});
