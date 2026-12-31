import assert from 'node:assert/strict';
import test from 'node:test';
import { act, createElement, Fragment } from 'react';
import { button, click, columnFilter, enter, mountDom } from './helpers/clientDomHarness.mjs';

const { ScheduleRequestCenter } = await import('../src/features/schedule-change/ScheduleRequestCenter.jsx');
const { createNotificationActions } = await import('../src/state/notificationActions.js');
function RequestsWithBell(props) {
  return createElement(Fragment, null, createElement(ScheduleRequestsView, props), createElement(ScheduleRequestCenter));
}
const { ScheduleRequestsView } = await import('../src/features/schedule-change/ScheduleRequestsView.jsx');
const { AssignmentCoordinationView } = await import('../src/features/assignment-coordination/AssignmentCoordinationView.jsx');
const { resolveRequestGrouping, resolveRequestsView } = await import('../src/features/schedule-change/requestsViews.js');
const { scheduleImpact } = await import('../src/features/schedule-change/requestImpact.js');
const { RequestList } = await import('../src/features/schedule-change/RequestList.jsx');
const { groupRequestRows, requestInboxRow, requestTime } = await import('../src/features/schedule-change/requestInboxPresentation.js');
const { datePresetRange, dateMatchesFilter } = await import('../src/components/dateMatchesFilter.js');

const response = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
const wait = (ms) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));
/** Sorgu, yazım bitsin diye 200 ms bekler; önce bekleyen durum güncellemeleri işlenir. */
const loaded = async () => { await wait(0); await wait(250); };

const DATES = { originalPlannedStart: '2026-10-01', originalPlannedFinish: '2026-10-10', originalTargetFinish: '2026-10-12', proposedPlannedStart: '2026-10-01', proposedPlannedFinish: '2026-10-18', proposedTargetFinish: '2026-10-20' };
const dateRequest = (id, extra = {}) => ({ id, source: 'SCHEDULE_REQUEST', status: 'PENDING', version: 'v1', isDecisionOwner: true, taskAvailable: true, taskId: `t-${id}`, taskTitle: `Görev ${id}`, requesterName: `Kişi ${id}`, requesterSicil: '100', projectName: 'Proje', createdAt: '2026-10-01T09:00:00Z', unread: true, ...DATES, ...extra });
const coordination = (id, extra = {}) => ({ id, source: 'ASSIGNMENT_COORDINATION', mode: 'REQUEST', status: 'PENDING', version: 'v1', allowedDecisions: ['APPROVE', 'REQUEST_CHANGE', 'REJECT'], actionable: true, taskAvailable: true, taskId: `t-${id}`, taskTitle: `Görev ${id}`, requesterName: `Kişi ${id}`, requesterSicil: '100', assigneeName: 'Dış Personel', assigneeSicil: '900', createdAt: '2026-10-01T09:00:00Z', unread: true, ...extra });

/** Talepler sayfası; `wide` listeyle kararı yan yana koyan ekranı taklit eder. */
function mountRequests(t, { items, view = 'kutu', wide = true, bell = false, actions = {}, tasks = [], record, target } = {}) {
  const server = { items, calls: [], marked: [] };
  window.matchMedia = () => ({ matches: wide, addEventListener() {}, removeEventListener() {} });
  t.mock.method(globalThis, 'fetch', async (address) => {
    const url = new URL(String(address), 'http://localhost');
    server.calls.push(url);
    if (server.failure) return response({ message: server.failure }, 503);
    if (url.searchParams.has('coordinationId')) return response({ record: record?.(url.searchParams.get('coordinationId')) ?? server.items.find((item) => item.id === url.searchParams.get('coordinationId')) ?? null });
    return response({ items: server.items, total: server.items.length, page: 0, pageSize: 25, hasNext: false, counts: { all: server.items.length, pending: server.items.length, sent: 0, history: 0, coordination: 0 } });
  });
  const mounted = mountDom(bell ? RequestsWithBell : ScheduleRequestsView, { view, target }, {
    assignmentCoordinations: bell ? items : [],
    projects: [], people: [], tasks, calendars: [], workspace: { tasks, projects: [], wbs: [] }, session: { dataMode: 'actual' },
    dataLifecycle: {},
    actions: { markNotifications: async (list) => { server.marked.push(...list.map((item) => item.id)); return { ok: true }; }, ...actions }
  });
  t.after(() => { mounted.unmount(); delete window.matchMedia; });
  return { ...mounted, server, rows: () => [...mounted.host.querySelectorAll('.request-row')], pane: () => mounted.host.querySelector('.request-pane') };
}

test('bilinmeyen talepler görünümü gelen kutusuna döner', () => {
  assert.equal(resolveRequestsView('tablo'), 'tablo');
  assert.equal(resolveRequestsView('baska'), 'kutu');
  assert.equal(resolveRequestsView(undefined), 'kutu');
});

test('gelen kutusu ilk talebi okundu saymadan önizler; satıra basınca okundu işaretlenir', async (t) => {
  const view = mountRequests(t, { items: [dateRequest('1'), dateRequest('2')] });
  await loaded();
  assert.match(view.pane().textContent, /Görev 1/);
  assert.equal(view.rows()[0].getAttribute('aria-current'), 'true');
  assert.deepEqual(view.server.marked, [], 'önizleme bildirimi okundu yapmaz');
  click(view.rows()[1]);
  await wait(0);
  assert.match(view.pane().textContent, /Görev 2/);
  assert.deepEqual(view.server.marked, ['2']);
  assert.equal(document.querySelector('[role="dialog"]'), null, 'geniş ekranda pencere açılmaz');
});

test('gelen kutusunda karar listenin yanında verilir; sonuç ekranda kalır ve sıradaki talep önerilir', async (t) => {
  const items = [dateRequest('1'), dateRequest('2')];
  const decided = [];
  const view = mountRequests(t, {
    items,
    actions: {
      decideScheduleChange: async (id, decision, message) => {
        decided.push([id, decision, message]);
        view.server.items = [items[1]];
        return { ok: true, value: { outcome: 'ACCEPTED', request: { ...items[0], status: 'ACCEPTED', version: 'v2' } } };
      }
    }
  });
  await loaded();
  enter(view.pane().querySelector('textarea'), 'Uygundur');
  click(button('Kabul et', view.pane()));
  await loaded();
  assert.deepEqual(decided, [['1', 'ACCEPT', 'Uygundur']]);
  assert.match(view.pane().querySelector('h2').textContent, /kabul edildi/);
  assert.equal(document.activeElement, view.pane().querySelector('h2'), 'odak sonucu söyleyen başlıktadır');
  assert.equal(view.rows().length, 2, 'karara bağlanan satır açık kaldığı sürece yerinde durur');
  click(button('Sıradaki talep', view.pane()));
  await wait(0);
  assert.match(view.pane().textContent, /Görev 2/);
  assert.equal(view.rows().length, 1);
});

test('yazılmaya başlanan karar, listeye yeni talep düşse de değişmez', async (t) => {
  const view = mountRequests(t, { items: [dateRequest('1')] });
  await loaded();
  enter(view.pane().querySelector('textarea'), 'Taslak not');
  view.server.items = [dateRequest('yeni'), dateRequest('1')];
  click(button('Süzgeçler', view.host));
  enter(view.host.querySelector('input[type="search"]'), 'a');
  await loaded();
  assert.match(view.pane().textContent, /Görev 1/);
  assert.equal(view.pane().querySelector('textarea').value, 'Taslak not');
});

test('dar ekranda talep pencerede açılır ve kapanınca odak satıra döner', async (t) => {
  const view = mountRequests(t, { items: [dateRequest('1')], wide: false });
  await loaded();
  assert.equal(view.pane(), null);
  const row = view.rows()[0];
  click(row);
  await wait(20);
  const dialog = document.querySelector('[role="dialog"]');
  assert.match(dialog.textContent, /Görev 1/);
  click(button('Kapat', dialog));
  await wait(40);
  assert.equal(document.querySelector('[role="dialog"]'), null);
  assert.equal(document.activeElement, view.rows()[0]);
});

test('karar tablosunda her sütunun süzgeci sunucu sorgusunu daraltır', async (t) => {
  const view = mountRequests(t, { items: [dateRequest('1')], view: 'tablo' });
  await loaded();
  for (const label of ['Görev', 'İstenen', 'Talep eden', 'Tarih', 'Durum']) assert.ok(columnFilter(label, view.host));
  click(columnFilter('Durum', view.host));
  const option = [...document.querySelectorAll('.col-filter-opt')].find((node) => node.textContent.includes('Onay bekliyor'));
  click(option.querySelector('input'));
  await loaded();
  assert.equal(view.server.calls.at(-1).searchParams.get('status'), 'PENDING');
  assert.equal(view.server.calls.at(-1).searchParams.get('page'), '0');
  click(button('Temizle', view.host.querySelector('.request-controls')));
  await loaded();
  assert.equal(view.server.calls.at(-1).searchParams.has('status'), false);
});

test('karar tablosu satırdan karar verdirir ve sonucu bildirir', async (t) => {
  const items = [dateRequest('1'), coordination('2')];
  const decided = [];
  const view = mountRequests(t, {
    items,
    view: 'tablo',
    actions: {
      decideAssignmentCoordination: async (id, input) => {
        decided.push([id, input]);
        view.server.items = [items[0]];
        return { ok: true, value: { outcome: 'APPROVED', record: { ...items[1], status: 'APPROVED', version: 'v2', allowedDecisions: [] } } };
      }
    }
  });
  await loaded();
  click(button('Onayla: Görev 2', view.host));
  await loaded();
  assert.deepEqual(decided, [['2', { decision: 'APPROVE', message: '', version: 'v1', suggestedAssigneeSicil: null }]], 'karar satırın sürümüyle gönderilir');
  const done = view.host.querySelector('.request-done');
  assert.match(done.textContent, /Görev 2: Atandı/);
  assert.equal(document.activeElement, done, 'kaldırılan satırdan sonra odak kaybolmaz');
});

test('satırdan verilen karar kesinleşmezse aynı sürümde yeniden sunulmaz', async (t) => {
  const view = mountRequests(t, {
    items: [dateRequest('1')],
    view: 'tablo',
    actions: { decideScheduleChange: async () => ({ ok: false, code: 'OUTCOME_UNKNOWN', message: 'Sonuç bilinmiyor.' }) }
  });
  await loaded();
  click(button('Kabul et: Görev 1', view.host));
  await loaded();
  assert.match(view.host.querySelector('[role="alert"]').textContent, /Sonuç bilinmiyor/);
  assert.equal(view.host.querySelector('.request-quick'), null);
  view.server.items = [dateRequest('1', { version: 'v2' })];
  enter(view.host.querySelector('input[type="search"]'), 'a');
  await loaded();
  assert.ok(view.host.querySelector('.request-quick'), 'sunucudan gelen yeni sürümde karar yeniden verilebilir');
});

test('karar tablosunda satır yerinde açılır ve karar düğmeleri bir kez sunulur', async (t) => {
  const view = mountRequests(t, { items: [dateRequest('1')], view: 'tablo' });
  await loaded();
  const title = view.host.querySelector('.detail-task-link');
  assert.equal(title.getAttribute('aria-expanded'), 'false');
  click(title);
  await wait(0);
  assert.equal(view.host.querySelector('.detail-task-link').getAttribute('aria-expanded'), 'true');
  assert.match(view.host.querySelector('.request-expanded').textContent, /\+8 gün/);
  assert.equal(view.host.querySelector('.request-quick'), null);
  click(view.host.querySelector('.detail-task-link'));
  await wait(0);
  assert.equal(view.host.querySelector('.request-expanded'), null);
});

test('sekme değişince açık talep kapanır; geri dönünce kendiliğinden açılmaz', async (t) => {
  const view = mountRequests(t, { items: [dateRequest('1')], view: 'tablo' });
  await loaded();
  click(view.host.querySelector('.detail-task-link'));
  await wait(0);
  assert.ok(view.host.querySelector('.request-expanded'));
  click(view.host.querySelector('#requests-coordination-tab'));
  await loaded();
  click(view.host.querySelector('#requests-pending-tab'));
  await loaded();
  assert.equal(view.host.querySelector('.request-expanded'), null);
});

test('okundu hatası asıl işlemi yineler ve kaldırılan satır kapatıldığında odağı etkin sekmeye verir', async (t) => {
  const item = coordination('c1', { mode: 'NOTICE', status: 'APPROVED', actionable: false, allowedDecisions: [] });
  const writes = [];
  const view = mountRequests(t, {
    items: [item], wide: false, record: () => item,
    actions: {
      markNotifications: async (items) => {
        writes.push(items.map((entry) => entry.id));
        if (writes.length === 1) return { ok: false, message: 'İşaret kaydedilemedi' };
        view.server.items = [];
        return { ok: true };
      }
    }
  });
  await loaded();
  click(view.rows()[0]);
  await wait(0);
  assert.match(view.host.querySelector('.request-surface [role="alert"]').textContent, /İşaret kaydedilemedi/);
  click(button('Okundu işaretini yinele', view.host));
  await loaded();
  assert.deepEqual(writes, [['c1'], ['c1']]);
  assert.equal(view.host.querySelector('.request-surface [role="alert"]'), null);
  assert.equal(view.rows().length, 0);
  click(button('Kapat', document.querySelector('[role="dialog"]')));
  await wait(40);
  assert.equal(document.querySelector('[role="dialog"]'), null);
  assert.equal(document.activeElement.id, 'requests-pending-tab');
});

test('başarılı okundu işaretinin zil yenilemesi düşerse hata gösterilir ve yineleme işareti tekrarlamadan yalnız okumayı yeniler', async (t) => {
  const item = coordination('c1', { mode: 'NOTICE', status: 'APPROVED', actionable: false, allowedDecisions: [] });
  let writes = 0;
  let reloads = 0;
  const view = mountRequests(t, {
    items: [item], wide: false, record: () => item,
    actions: { markNotifications: async () => { writes += 1; return { ok: true, refreshError: { message: 'Zil uzlaştırması başarısız' } }; } }
  });
  const { CLIENT_STATE } = await import('./helpers/clientComponentHarness.mjs');
  globalThis[CLIENT_STATE].dataLifecycle.reloadData = async () => {
    reloads += 1;
    return reloads === 1 ? { ok: false, error: { message: 'Zil kutusu yenilenemedi' } } : { ok: true };
  };
  await loaded();
  click(view.rows()[0]);
  await wait(0);
  const alert = () => view.host.querySelector('.request-surface [role="alert"]');
  assert.equal(writes, 1, 'okundu işareti bir kez gönderilir');
  assert.match(alert().textContent, /Zil uzlaştırması başarısız/);
  click(button('Okundu işaretini yinele', view.host));
  await wait(0);
  assert.equal(writes, 1, 'yineleme mutasyonu ikinci kez göndermez');
  assert.equal(reloads, 1, 'yalnız zil/anlık görüntü okuması yeniden denenir');
  assert.ok(alert(), 'okuma yine düşerse hata korunur');
  click(button('Okundu işaretini yinele', view.host));
  await loaded();
  assert.equal(writes, 1);
  assert.equal(reloads, 2);
  assert.equal(alert(), null, 'okuma başarılı olunca hata kalkar');
});

test('öneri sonucu yalnızca kullanıcının görebildiği görevlerden söylenir', () => {
  const request = { ...dateRequest('1'), taskId: 'a' };
  const own = { id: 'a', assigneeIds: ['p1'], deps: [] };
  const successor = { id: 'b', status: 'todo', plannedStart: '2026-10-14', deps: [{ id: 'a', type: 'FS', lag: 0 }], assigneeIds: [] };
  const delivery = { id: 'c', status: 'todo', targetFinish: '2026-10-20', assigneeIds: ['p1'], deps: [] };
  const finished = { ...delivery, id: 'd', status: 'done' };
  const impact = scheduleImpact(request, [own, successor, delivery, finished]);
  assert.deepEqual(impact.successors.map((task) => task.id), ['b']);
  assert.deepEqual(impact.deliveries.map((task) => task.id), ['c']);
  assert.equal(scheduleImpact(request, [successor, delivery]), null, 'görülemeyen görev için sonuç uydurulmaz');
  const unchanged = scheduleImpact({ ...request, proposedPlannedFinish: request.originalPlannedFinish, proposedTargetFinish: request.originalTargetFinish }, [own, successor]);
  assert.deepEqual([unchanged.successors, unchanged.deliveries], [null, null]);
});

test('satırdan yalnızca notsuz verilebilen ilk kararlar sunulur', () => {
  const labels = (item) => requestInboxRow(item).quick.map((option) => option.label);
  assert.deepEqual(labels(dateRequest('1')), ['Reddet', 'Kabul et']);
  assert.deepEqual(labels(coordination('2')), ['Reddet', 'Onayla']);
  assert.deepEqual(labels(coordination('3', { status: 'CANCELLATION_REQUESTED', allowedDecisions: ['APPROVE', 'REJECT'] })), [], 'kaldırma isteği ayrıntıda karara bağlanır');
  assert.deepEqual(labels(dateRequest('4', { isDecisionOwner: false, isRequester: true })), []);
  assert.match(requestInboxRow(dateRequest('1')).ask, /\+8 gün/);
});

test('listedeki zaman bugün saat, dün, bu hafta gün adı ve sonrası tarih olarak yazılır', () => {
  const now = new Date('2026-10-15T12:00:00+03:00');
  assert.equal(requestTime(new Date('2026-10-15T09:05:00+03:00'), now), '09:05');
  assert.equal(requestTime(new Date('2026-10-14T23:00:00+03:00'), now), 'Dün');
  assert.equal(requestTime(new Date('2026-10-12T08:00:00+03:00'), now), 'Pazartesi');
  assert.match(requestTime(new Date('2026-09-01T08:00:00+03:00'), now), /01/);
  assert.equal(requestTime(null, now), '');
});

test('zil panelindeki zaman kurum saatiyle ve saniyesiz yazılır', async (t) => {
  const view = mountRequests(t, { items: [coordination('1', { sortAt: '2026-10-01T21:30:45Z' })], bell: true });
  await loaded();
  click(view.host.querySelector('.schedule-request-toggle'));
  const time = view.host.querySelector('.schedule-request-card time');
  assert.equal(time.getAttribute('datetime'), '2026-10-01T21:30:45Z');
  assert.equal(time.textContent, '2.10.2026 00:30');
});

test('hazır tarih seçimleri istemci süzgecinde ve sunucu sorgusunda aynı günleri kapsar', () => {
  const day = new Date(2026, 9, 14);
  assert.deepEqual(datePresetRange('thisWeek', day), { from: '2026-10-12', to: '2026-10-18' });
  assert.deepEqual(datePresetRange('lastMonth', day), { from: '2026-09-01', to: '2026-09-30' });
  assert.deepEqual(datePresetRange('last7', day), { from: '2026-10-08', to: '2026-10-14' });
  assert.deepEqual(datePresetRange('overdue', day), { from: '', to: '2026-10-13' });
  assert.equal(datePresetRange('constructor', day), null);
  assert.equal(dateMatchesFilter('2026-10-18', { mode: 'preset', preset: 'thisWeek' }, day), true);
  assert.equal(dateMatchesFilter('2026-10-19', { mode: 'preset', preset: 'thisWeek' }, day), false);
});

test('geç gelen karar diğer talebin yanıtını değiştirmez', async (t) => {
  const items = [dateRequest('1'), dateRequest('2')];
  let finish;
  const view = mountRequests(t, {
    items, actions: { decideScheduleChange: () => new Promise((resolve) => { finish = resolve; }) }
  });
  await loaded();
  enter(view.pane().querySelector('textarea'), 'Birinci not');
  click(button('Kabul et', view.pane()));
  click(view.rows()[1]);
  await wait(0);
  enter(view.pane().querySelector('textarea'), 'İkinci not');
  await act(async () => finish({ ok: true, value: { outcome: 'ACCEPTED', request: { ...items[0], status: 'ACCEPTED', version: 'v2' } } }));
  await loaded();
  assert.match(view.pane().textContent, /Görev 2/);
  assert.equal(view.pane().querySelector('textarea').value, 'İkinci not');
});

test('satırdaki işlem sürerken ve sunucu eski sürümü döndürdüğünde ikinci karar engellenir', async (t) => {
  const items = [dateRequest('1')];
  let finish;
  const view = mountRequests(t, {
    items, view: 'tablo', actions: { decideScheduleChange: () => new Promise((resolve) => { finish = resolve; }) }
  });
  await loaded();
  click(button('Kabul et: Görev 1', view.host));
  click(view.host.querySelector('.detail-task-link'));
  await wait(0);
  assert.ok(button('Kabul et', view.host.querySelector('.request-expanded')).disabled);
  await act(async () => finish({ ok: true, value: { outcome: 'ACCEPTED', request: { ...items[0], status: 'ACCEPTED', version: 'v2' } } }));
  await loaded();
  assert.ok(button('Kabul et', view.host.querySelector('.request-expanded')).disabled);
});

test('ardıl sınırı iş günü gecikmesine uyar ve eksik sorumluyla kesin sonuç vermez', () => {
  const request = { ...dateRequest('1'), taskId: 'a', proposedPlannedFinish: '2026-10-14' };
  const task = { id: 'a', assigneeIds: ['1'], assigneeCount: 2 };
  const after = (lagDays, plannedStart) => ({ id: String(lagDays), plannedStart, deps: [{ id: 'a', type: 'FS', lagDays }] });
  const impact = scheduleImpact(request, [task, after(-1, '2026-10-14'), after(1, '2026-10-15')]);
  assert.deepEqual(impact.successors.map((row) => row.id), ['1']);
  assert.equal(impact.deliveries, null);
});

test('hedef talep yüklenmeden bulunamadı duyurusu yapılmaz', async (t) => {
  const target = dateRequest('2');
  const view = mountRequests(t, { items: [dateRequest('1'), target], target });
  assert.doesNotMatch(view.host.textContent, /bulunamadı/);
  await loaded();
  assert.match(view.pane().textContent, /Görev 2/);
  assert.doesNotMatch(view.host.textContent, /bulunamadı/);
});

test('ayrıntıda sonucu belirsiz koordinasyon kararı satırdan yinelenemez', async (t) => {
  let sent = 0;
  const view = mountRequests(t, {
    items: [coordination('2')], view: 'tablo',
    actions: { decideAssignmentCoordination: async () => { sent += 1; return { ok: false, code: 'OUTCOME_UNKNOWN' }; } }
  });
  await loaded();
  click(view.host.querySelector('.detail-task-link'));
  await loaded();
  click(button('Onayla', view.host.querySelector('.request-expanded')));
  await loaded();
  assert.equal(sent, 1);
  click(view.host.querySelector('.detail-task-link'));
  assert.equal(view.host.querySelector('.request-quick'), null);
});

test('koordinasyon kararı beklerken diğer sekmede aynı sürüm için ikinci gönderim yapılamaz', async (t) => {
  let finish;
  const view = mountRequests(t, {
    items: [coordination('2')], view: 'tablo',
    actions: { decideAssignmentCoordination: () => new Promise((resolve) => { finish = resolve; }) }
  });
  await loaded();
  click(button('Onayla: Görev 2', view.host));
  click(view.host.querySelector('#requests-coordination-tab'));
  await loaded();
  assert.ok(view.host.querySelector('.detail-task-link'));
  assert.equal(view.host.querySelector('.request-quick'), null);
  await act(async () => finish({ ok: false, code: 'OUTCOME_UNKNOWN' }));
  click(view.host.querySelector('.detail-task-link'));
  await loaded();
  assert.equal(view.host.querySelector('.request-quick'), null);
  assert.equal([...view.host.querySelectorAll('.request-expanded button')].some((item) => item.textContent.includes('Reddet') && !item.disabled), false);
});

test('ayrıntının doğruladığı yeni sürüm belirsiz karardan sonra satırda kilitli kalır', async (t) => {
  const verified = coordination('2', { version: 'v2' });
  const sent = [];
  const view = mountRequests(t, {
    items: [coordination('2')], view: 'tablo', record: () => verified,
    actions: { decideAssignmentCoordination: async (id, input) => {
      sent.push(input.version);
      view.server.items = [verified];
      return { ok: false, code: 'OUTCOME_UNKNOWN' };
    } }
  });
  await loaded();
  click(view.host.querySelector('.detail-task-link'));
  await loaded();
  click(button('Onayla', view.host.querySelector('.request-expanded')));
  await loaded();
  assert.deepEqual(sent, ['v2']);
  click(view.host.querySelector('.detail-task-link'));
  assert.equal(view.host.querySelector('.request-quick'), null);
  view.server.items = [coordination('2', { version: 'v3' })];
  enter(view.host.querySelector('input[type="search"]'), 'test');
  await loaded();
  assert.ok(view.host.querySelector('.request-quick'));
});

test('öneri başlangıç ve bitiş bağımlılıklarını ardıl takviminde ayrı değerlendirir', () => {
  const request = dateRequest('1', { proposedPlannedStart: '2026-10-09' });
  const task = { id: request.taskId };
  const others = ['FF', 'SS', 'SF', 'FS'].map((type) => ({
    id: type, deps: [{ id: task.id, type, lagDays: 1 }], plannedStart: '2026-10-10', plannedFinish: '2026-10-11'
  }));
  assert.deepEqual(scheduleImpact(request, [task, ...others]).successors, others);
  assert.equal(scheduleImpact(request, [task, { ...others[0], plannedFinish: null }]).incomplete, true);
});

test('sekme değişiminden sonra kesin ret görünür ve kilit kalkar', async (t) => {
  let finish;
  const view = mountRequests(t, { items: [coordination('2')], view: 'tablo',
    actions: { decideAssignmentCoordination: () => new Promise((resolve) => { finish = resolve; }) } });
  await loaded();
  click(button('Onayla: Görev 2', view.host));
  click(view.host.querySelector('#requests-coordination-tab'));
  await loaded();
  await act(async () => finish({ ok: false, message: 'Kayıt başlamadı.' }));
  assert.match(view.host.textContent, /Kayıt başlamadı/);
  assert.ok(view.host.querySelector('.request-quick'));
});

test('doğrulanan sürümdeki not korunur, hızlı karar notu atlayamaz', async (t) => {
  let calls = 0;
  const verified = coordination('2', { version: 'v2' });
  const view = mountRequests(t, { items: [coordination('2')], view: 'tablo', record: () => verified,
    actions: { decideAssignmentCoordination: async () => { calls += 1; } } });
  await loaded();
  click(view.host.querySelector('.detail-task-link'));
  await loaded();
  enter(view.host.querySelector('textarea'), 'Korunacak not');
  click(view.host.querySelector('.detail-task-link'));
  view.server.items = [verified];
  enter(view.host.querySelector('input[type="search"]'), 'test');
  await loaded();
  click(button('Onayla: Görev 2', view.host));
  await loaded();
  assert.equal(calls, 0);
  assert.equal(view.host.querySelector('textarea').value, 'Korunacak not');
});

test('zil ile karar tablosu aynı sürüm için yalnız bir yazma başlatır', async (t) => {
  let finish;
  let writes = 0;
  const { decideAssignmentCoordination } = createNotificationActions({
    isActualMode: () => true, flush: async () => ({ ok: true }),
    decideCoordination: () => new Promise((resolve) => { writes += 1; finish = resolve; })
  });
  const view = mountRequests(t, { items: [coordination('2')], view: 'tablo', bell: true, actions: { decideAssignmentCoordination } });
  await loaded();
  click(button('Onayla: Görev 2', view.host));
  click(view.host.querySelector('.schedule-request-toggle'));
  click(view.host.querySelector('.schedule-request-card'));
  await loaded();
  click(button('Onayla', document.querySelector('[role="dialog"]')));
  await wait(0);
  assert.match(document.body.textContent, /zaten gönderildi/);
  assert.equal(writes, 1);
  await act(async () => finish({ ok: false, message: 'Yazılmadı.' }));
});

test('geç gelen görev açılışı yeni talep seçimini değiştiremez', async (t) => {
  let finish;
  let current;
  const view = mountRequests(t, { items: [dateRequest('1'), dateRequest('2')], actions: {
    openTask: (_, options) => new Promise((resolve) => { current = options.isCurrent; finish = resolve; })
  } });
  await loaded();
  click(view.pane().querySelector('.request-task'));
  assert.equal(current(), true);
  click(view.rows()[1]);
  assert.equal(current(), false);
  await act(async () => finish({ ok: false, cancelled: true }));
  assert.match(view.pane().textContent, /Görev 2/);
});

test('okundu yinelemesi başarılı olunca yalnız ilgili satırın işareti kalkar', async (t) => {
  let writes = 0;
  const view = mountRequests(t, { items: [dateRequest('1'), dateRequest('2')], actions: {
    markNotifications: async () => ({ ok: ++writes === 2 })
  } });
  await loaded();
  click(view.rows()[0]);
  await wait(0);
  assert.ok(view.rows()[0].hasAttribute('data-unread'));
  click(button('Okundu işaretini yinele', view.host));
  await loaded();
  assert.deepEqual(view.rows().map((row) => row.hasAttribute('data-unread')), [false, true]);
});

/* ── Atama koordinasyonu: gelen kutusunun grupları ───────────── */

const GRUP_BUGUN = new Date('2026-10-15T15:00:00+03:00');
const GRUP_KAYITLARI = [
  coordination('eski', { createdAt: '2026-10-05T09:00:00+03:00', requesterName: 'Çiğdem Işık', requesterSicil: '201' }),
  coordination('yeni', { createdAt: '2026-10-15T09:00:00+03:00', requesterName: 'Ömer Şahin', requesterSicil: '202', actionable: false, status: 'APPROVED' }),
  coordination('dun', { createdAt: '2026-10-14T23:30:00+03:00', requesterName: 'Çiğdem Işık', requesterSicil: '201', actionable: false, status: 'APPROVED' }),
  coordination('giden', { createdAt: '2026-10-14T08:00:00+03:00', isRequester: true, requesterName: 'Ben', requesterSicil: '1', assigneeName: 'Ömer Şahin', assigneeSicil: '202', actionable: false }),
  coordination('gunsuz', { createdAt: null, requesterName: '', requesterSicil: '', actionable: false })
];

test('kayıtlar güne göre en yeni günden, kişiye göre talebin öteki ucuna göre gruplanır', () => {
  const rows = GRUP_KAYITLARI.map(requestInboxRow);
  const shape = (grouping) => groupRequestRows(rows, grouping, GRUP_BUGUN).map((group) => [group.label, group.rows.map((row) => row.item.id)]);
  assert.deepEqual(shape('gun'), [['Kararınızı bekliyor', ['eski']], ['Bugün', ['yeni']], ['Dün', ['dun', 'giden']], ['Tarihi bilinmeyen', ['gunsuz']]]);
  assert.deepEqual(shape('kisi'), [['Ömer Şahin', ['yeni', 'giden']], ['Çiğdem Işık', ['eski', 'dun']], ['Adı bilinmeyen kişi', ['gunsuz']]]);
  assert.deepEqual(['gun', 'kisi', 'yok', 'baska', undefined].map(resolveRequestGrouping), ['gun', 'kisi', 'yok', 'gun', 'gun']);
});

test('sonuçlanan kayıt karar gününde durur; aynı adlı kişilerin grupları sicille ayrılır', () => {
  const rows = [
    coordination('eski-karar', { createdAt: '2026-10-01T09:00:00+03:00', decidedAt: '2026-10-15T10:20:00+03:00', status: 'APPROVED', actionable: false, requesterName: 'Ayşe Yılmaz', requesterSicil: '301' }),
    coordination('dunku', { createdAt: '2026-10-14T09:00:00+03:00', decidedAt: '2026-10-14T11:00:00+03:00', status: 'APPROVED', actionable: false, requesterName: 'Ayşe Yılmaz', requesterSicil: '302' }),
    coordination('tek', { createdAt: '2026-10-13T09:00:00+03:00', status: 'APPROVED', actionable: false, requesterName: 'Ömer Şahin', requesterSicil: '202' })
  ].map(requestInboxRow);
  const shape = (grouping) => groupRequestRows(rows, grouping, GRUP_BUGUN).map((group) => [group.label, group.rows.map((row) => row.item.id)]);
  assert.deepEqual(shape('gun').slice(0, 2), [['Bugün', ['eski-karar']], ['Dün', ['dunku']]]);
  assert.deepEqual(shape('kisi'), [['Ayşe Yılmaz (301)', ['eski-karar']], ['Ayşe Yılmaz (302)', ['dunku']], ['Ömer Şahin', ['tek']]]);
});

test('koordinasyon gelen kutusu gruplanır, grup kapanır; önizleme ekrandaki ilk kaydı açar', async (t) => {
  window.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
  t.mock.method(globalThis, 'fetch', async (address) => {
    const id = new URL(String(address), 'http://localhost').searchParams.get('coordinationId');
    return response(id ? { record: GRUP_KAYITLARI.find((item) => item.id === id) } : { items: GRUP_KAYITLARI, total: 5, page: 0, pageSize: 25, counts: { all: 5 } });
  });
  const chosen = [];
  const view = mountDom(AssignmentCoordinationView, { view: 'kutu', grouping: 'kisi', onGroupingChange: (value) => chosen.push(value) }, {
    projects: [], people: [], tasks: [], calendars: [], assignmentCoordinations: [], workspace: { tasks: [], projects: [], wbs: [] }, session: { dataMode: 'actual' },
    dataLifecycle: {}, actions: { markNotifications: async () => ({ ok: true }) }
  });
  t.after(() => { view.unmount(); delete window.matchMedia; });
  await loaded();
  const heads = () => [...view.host.querySelectorAll('.request-list h3 > button')];
  const visible = () => [...view.host.querySelectorAll('.request-list ul:not([hidden]) .request-row')].length;
  assert.deepEqual(heads().map((node) => node.querySelector('span').textContent), ['Ömer Şahin', 'Çiğdem Işık', 'Adı bilinmeyen kişi']);
  assert.equal(heads()[1].querySelector('small').textContent, '2 kayıt, 1 karar bekliyor');
  assert.match(view.host.querySelector('.request-pane').textContent, /Görev yeni/);
  assert.equal(visible(), 5);
  click(heads()[1]);
  assert.equal(heads()[1].getAttribute('aria-expanded'), 'false');
  assert.equal(visible(), 3);
  click(heads()[1]);
  assert.equal(visible(), 5);
  click(button('Gün', view.host.querySelector('[aria-label="Gruplama"]')));
  assert.deepEqual(chosen, ['gun']);
  // Kendiliğinden açılan kayıt gruplama değişince yerinde kalır, kapalı gruba tıklanmadan geçilince grup açılır.
  view.render({ view: 'kutu', grouping: 'gun', onGroupingChange() {} });
  await loaded();
  assert.match(view.host.querySelector('.request-pane').textContent, /Görev yeni/);
  assert.equal(heads()[0].querySelector('span').textContent, 'Kararınızı bekliyor');
});

test('sıradaki talep kapalı gruptaysa grup açılır', async (t) => {
  const items = [dateRequest('1', { requesterName: 'Çiğdem Işık', requesterSicil: '201' }), dateRequest('2', { requesterName: 'Ömer Şahin', requesterSicil: '202' })];
  const rows = items.map(requestInboxRow);
  const list = (openKey) => ({ rows, openKey, grouping: 'kisi', label: 'Talepler', onOpen() {} });
  const view = mountDom(RequestList, list(rows[0].key));
  t.after(() => view.unmount());
  const states = () => [...view.host.querySelectorAll('h3 > button')].map((node) => node.getAttribute('aria-expanded'));
  const second = [...view.host.querySelectorAll('h3 > button')].findIndex((node) => node.textContent.includes('Ömer'));
  click(view.host.querySelectorAll('h3 > button')[second]);
  assert.equal(states()[second], 'false');
  view.render(list(rows[1].key));
  assert.deepEqual(states(), ['true', 'true']);
});
