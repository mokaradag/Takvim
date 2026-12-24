import assert from 'node:assert/strict';
import test from 'node:test';
import React, { act } from 'react';
import { CLIENT_STATE } from './helpers/clientComponentHarness.mjs';
import { button, click, columnFilter, enter, mountDom } from './helpers/clientDomHarness.mjs';

const { DataModeContext } = await import('../src/components/shell/DataModeContext.jsx');
const { DataTable } = await import('../src/components/DataTable.jsx');
const { timestampDay } = await import('../src/components/dateMatchesFilter.js');
const { SystemEventsTab } = await import('../src/features/system-admin/tabs/SystemEventsTab.jsx');
const { SystemPerformanceTab } = await import('../src/features/system-admin/tabs/SystemPerformanceTab.jsx');
const { SystemPresenceTab } = await import('../src/features/system-admin/tabs/SystemPresenceTab.jsx');
const { SystemQueuesTab } = await import('../src/features/system-admin/tabs/SystemQueuesTab.jsx');
const { ReminderSettingsView } = await import('../src/features/reminders/ReminderSettingsView.jsx');
const { DEFAULT_REMINDER_SETTINGS } = await import('../src/domain/reminders/reminderPolicy.js');
const { countRangeText, parseCountRange } = await import('../src/domain/numbers/countRange.js');
const { numericMatchesFilter } = await import('../src/components/numericMatchesFilter.js');
const { TaskActivitiesView } = await import('../src/features/reports/activities/TaskActivitiesView.jsx');

const wait = (ms = 0) => act(() => new Promise((resolve) => { setTimeout(resolve, ms); }));
const table = (name) => [...document.querySelectorAll('table')].find((node) => (
  (node.getAttribute('aria-label') ?? node.querySelector('caption')?.textContent ?? '').includes(name)
));
const firstCells = (node) => [...node.querySelectorAll('tbody tr')].map((row) => row.cells[0].textContent);
const headings = (node) => [...node.querySelectorAll('thead th')].map((th) => [th.textContent.trim(), Boolean(th.querySelector('.col-th-filter'))]);

/** Sütun süzgecini açar, kutuları sırayla doldurup uygular; `mode` sayı ve tarih seçimidir. */
async function narrow(label, values, ms = 20, mode = null) {
  click(columnFilter(label));
  if (mode) click([...document.querySelectorAll('.col-filter-pop button')].find((node) => node.textContent.trim() === mode));
  const inputs = [...document.querySelectorAll('.col-filter-pop input')];
  values.forEach((value, index) => enter(inputs[index], value));
  click(button('Uygula'));
  await wait(ms);
}

async function choose(label, option) {
  click(columnFilter(label));
  click([...document.querySelectorAll('.col-filter-pop [role="radio"], .col-filter-pop button, .col-filter-pop label')].find((node) => node.textContent.trim() === option));
  const apply = [...document.querySelectorAll('.col-filter-pop button')].find((node) => node.textContent.trim() === 'Uygula');
  if (apply) click(apply);
  await wait(20);
}

/** Gerçek Sistem kipinde sekmeyi verilen yanıtla açar; istek adreslerini toplar. */
async function openTab(t, Component, body, props = { enabled: true }, state = {}) {
  const requests = [];
  const previous = globalThis.fetch;
  globalThis.fetch = async (url) => {
    requests.push(new URL(String(url), 'http://localhost'));
    return Response.json(typeof body === 'function' ? body(requests.at(-1)) : body);
  };
  const Host = () => React.createElement(DataModeContext.Provider, { value: { dataMode: 'actual' } }, React.createElement(Component, props));
  const view = mountDom(Host, {}, state);
  t.after(() => { view.unmount(); globalThis.fetch = previous; });
  await wait(260);
  return { requests, view };
}

test('ortak tabloda her sütun süzülür; boş sonuçta süzgeçler tek düğmeyle kalkar', () => {
  const columns = [
    { key: 'ad', label: 'Ad', type: 'text', value: (row) => row.ad },
    { key: 'sayi', label: 'Sayı', type: 'number', value: (row) => row.sayi, render: (row) => `${row.sayi} adet` },
  ];
  const rows = [{ ad: 'Kule', sayi: 4 }, { ad: 'Radar', sayi: 9 }];
  const view = mountDom(DataTable, { rows, columns, rowKey: (row) => row.ad, 'aria-label': 'Örnek', initialSort: { key: 'sayi', dir: 'desc' } });
  assert.deepEqual(firstCells(table('Örnek')), ['Radar', 'Kule']);
  click(columnFilter('Ad'));
  enter(document.querySelector('.col-filter-pop input'), 'yok');
  click(button('Uygula'));
  assert.match(table('Örnek').textContent, /Süzgeçlerle eşleşen satır yok/);
  click(button('Süzgeçleri temizle'));
  assert.equal(firstCells(table('Örnek')).length, 2);
  view.unmount();
});

test('zaman damgası yerel takvim gününe çevrilir', () => {
  const late = new Date(2026, 11, 22, 23, 40);
  assert.equal(timestampDay(late.toISOString()), '2026-12-22');
  for (const value of [null, '', undefined, 'bozuk']) assert.equal(timestampDay(value), '');
});

test('yavaş işlemlerin yedi sütunu da süzülür; ölçülemeyen değer iki yönde de en sondadır', async (t) => {
  const row = (operation, p95Ms) => ({ operation, count: 3, p50Ms: 5, p95Ms, p99Ms: 90, errorRate: 0.02, lastSeenAt: '2026-12-22T09:00:00Z' });
  await openTab(t, SystemPerformanceTab, {
    ok: true, range: { id: '24h', label: 'Son 24 saat', durationMs: 86400000, bucketMs: 900000 },
    schemaReady: true, summary: {}, series: [], gauges: {}, resources: {},
    operations: [row('olcumsuz', null), row('hizli', 20), row('yavas', 800)],
  });
  const operations = table('Yavaş işlemler');
  assert.deepEqual(headings(operations).map(([, filter]) => filter), Array(7).fill(true));
  assert.deepEqual(firstCells(operations), ['yavas', 'hizli', 'olcumsuz']);
  click(operations.querySelectorAll('.col-th-btn')[3]);
  assert.deepEqual(firstCells(operations), ['hizli', 'yavas', 'olcumsuz']);
});

test('aktif kullanıcılar kurumsal düzeye göre de süzülür', async (t) => {
  const now = Date.parse('2026-12-23T09:00:00Z');
  const user = (sicil, name, directorate, minutes) => ({
    sicil, name, directorate, department: 'Yazılım', unit: null,
    sessionStartedAt: new Date(now - 3600000).toISOString(), lastSeenAt: new Date(now - minutes * 60000).toISOString(),
  });
  await openTab(t, SystemPresenceTab, {
    ok: true, enabled: true, generatedAt: new Date(now).toISOString(), metrics: {}, definition: { activeWindowMs: 180000 },
    users: [user('101', 'Ayşe Kaya', 'Radar', 1), user('102', 'Can Özkan', 'Elektronik', 9)],
  });
  const users = table('Aktif kullanıcılar');
  assert.deepEqual(headings(users).map(([, filter]) => filter), Array(7).fill(true));
  assert.deepEqual([...users.querySelectorAll('tbody tr')].map((node) => node.className), ['', 'is-idle']);
  click(columnFilter('Direktörlük'));
  click([...document.querySelectorAll('.col-filter-pop label')].find((node) => node.textContent.includes('Radar')).querySelector('input'));
  click(button('Uygula'));
  assert.deepEqual(firstCells(users), ['Ayşe Kaya']);
});

test('teslimat kuyruğu ve hatırlatma turlarının her sütununda süzgeç vardır', async (t) => {
  await openTab(t, SystemQueuesTab, {
    ok: true, generatedAt: '2026-12-23T09:00:00Z', corporateWbs: { configured: false },
    outlook: {
      enabled: true, worker: {}, queue: {}, age: {}, maxAttempts: 6, pollIntervalMs: 5000, itemLimit: 50,
      items: [{ id: 7, taskId: 'abcdef0123456', operation: 'CANCEL', attemptCount: 2, lastChangedAt: '2026-12-23T08:00:00Z', nextAttemptAt: null, failureCode: null }],
    },
    reminders: {
      automaticEnabled: false, schemaReady: true,
      history: [{ id: 1, kind: 'AUTOMATIC', status: 'FAILED', failureCode: 'SMTP', recipientCount: 3, slotKey: '2026-12-23', createdAt: '2026-12-23T08:00:00Z' }],
    },
  });
  for (const [name, count] of [['Bekleyen teslimatlar', 7], ['Hatırlatma turu geçmişi', 5]]) {
    assert.deepEqual(headings(table(name)).map(([, filter]) => filter), Array(count).fill(true), name);
  }
  assert.match(table('Bekleyen teslimatlar').querySelector('tbody').textContent, /#7abcdef01İPTAL2.*hazır—/);
  assert.match(table('Hatırlatma turu geçmişi').querySelector('tbody').textContent, /Otomatik\s*Başarısız \(SMTP\)3/);
});

test('olay geçmişinin başlıkları üstteki süzgeçlerle aynı sunucu sorgusunu yazar', async (t) => {
  const { requests } = await openTab(t, SystemEventsTab, {
    ok: true, total: 1, offset: 0, limit: 25, schemaReady: true, alerts: [],
    events: [{ id: 1, occurredAt: '2026-12-23T08:00:00Z', severity: 'ERROR', component: 'SMTP', code: 'SMTP_DELIVERY_FAILED', summary: 'Teslim edilemedi', occurrenceCount: 4 }],
    filters: { severities: [{ id: 'ERROR', label: 'Hata' }], components: [{ id: 'SMTP', label: 'SMTP' }], codes: [{ id: 'SMTP_DELIVERY_FAILED' }] },
  });
  assert.equal(columnFilter('Zaman').classList.contains('has-filter'), false);
  await choose('Bileşen', 'SMTP');
  assert.equal(requests.at(-1).searchParams.get('component'), 'SMTP');
  assert.ok(columnFilter('Bileşen').classList.contains('has-filter'));
  assert.equal([...document.querySelectorAll('.sysadmin-filter')].find((node) => node.textContent.startsWith('Bileşen')).querySelector('select').value, 'SMTP');
  await narrow('Yineleme', ['3', '7']);
  assert.equal(requests.at(-1).searchParams.get('occurrences'), '3-7');
  assert.equal(requests.at(-1).searchParams.get('component'), 'SMTP', 'önceki süzgeç korunur');
  click(button('Süzgeçleri temizle'));
  await wait(20);
  assert.equal(requests.at(-1).searchParams.get('occurrences'), null);
});

test('görev hareketlerinde bütün sütunlar sunucu sorgusunu daraltır', async (t) => {
  const item = (id, taskId, taskTitle) => ({ id, taskId, taskTitle, taskAvailable: true, occurredAt: '2026-12-23T08:00:00Z', actorName: 'Ayşe', projectCode: 'PRJ', kind: 'updated', parts: [{ field: 'status', label: 'Durum', before: 'Yapılacak', after: null }] });
  const { requests } = await openTab(t, TaskActivitiesView, {
    items: [item('1', 'gorev-1', 'Radar testi'), item('2', 'gorev-2', 'Kule montajı')], total: 2, page: 0, pageSize: 25,
    summary: { tasks: 2, people: 1, completed: 0 }, scope: 'visible', canViewTeam: false, range: { from: '2026-12-23', to: '2026-12-23' },
    filters: { people: [], projects: [] },
  }, { active: true, view: 'defter' }, { session: { dataMode: 'actual', sicil: '101', roles: [] }, actions: { openTask() {} } });
  const activities = table('Görev hareketleri');
  // Alan, Önce ve Sonra işlemin parçalarıdır; süzgeç işlemi seçen beş sütundadır.
  assert.deepEqual(headings(activities).map(([, filter]) => filter), [...Array(5).fill(true), false, false, false]);
  assert.equal(columnFilter('Tarih / Saat').classList.contains('has-filter'), false);
  // Ad görünen sayfada değil bütün dönemde aranır: metin sunucuya gider.
  await narrow('Görev', ['kule'], 260);
  assert.equal(requests.at(-1).searchParams.get('taskText'), 'kule');
  assert.equal(globalThis[CLIENT_STATE].session.sicil, '101');
});

test('gönderim geçmişinin bütün sütunları sunucuda süzülür ve ilk sayfaya döner', async (t) => {
  const row = { id: 'ADMIN:4', trigger: 'ADMIN', status: 'SENT', taskCount: 3, recipientCount: 1, acceptedCount: 1, categoryMask: 1, failureCode: null, createdAt: '2026-12-23T08:00:00Z', completedAt: '2026-12-23T08:00:00Z' };
  const { requests } = await openTab(t, ReminderSettingsView, (url) => ({
    ok: true, settings: { ...DEFAULT_REMINDER_SETTINGS, subject: 'Konu', body: 'Metin' }, smtpConfigured: true, consolidationReady: true,
    operations: { page: Number(url.searchParams.get('sayfa') || 1), hasMore: true, nextCursor: 'imlec-2', stats: {}, history: url.searchParams.has('gorev') ? [] : [row] }
  }), {});
  await wait(20);
  const sent = (name) => requests.at(-1).searchParams.get(name);
  assert.deepEqual(headings(table('Gönderim geçmişi')).map(([, filter]) => filter), Array(7).fill(true));
  click(button('Sonraki'));
  await wait(20);
  assert.deepEqual([sent('sayfa'), sent('imlec')], ['2', 'imlec-2']);
  await choose('Sonuç', 'Kısmi kabul');
  assert.deepEqual([sent('sonuc'), sent('sayfa'), sent('imlec')], ['PARTIAL', '1', null]);
  await choose('Kategori', 'Geciken Görevler');
  assert.deepEqual([sent('kategori'), sent('sonuc')], ['OVERDUE', 'PARTIAL']);
  await narrow('Alıcı', ['2'], 20, 'Eşit');
  assert.equal(sent('alici'), '2-2');
  await narrow('Görev', ['4'], 20, 'Çok');
  assert.equal(sent('gorev'), '5-');
  assert.match(document.body.textContent, /Bu filtreye uyan gönderim yok\./);
  click(button('Süzgeçleri temizle'));
  await wait(20);
  assert.deepEqual(['sonuc', 'kategori', 'alici', 'gorev'].map(sent), [null, null, null, null]);
});

test('sunucuya giden sayı aralığı tarayıcıdaki sayı süzgeciyle aynı değerleri seçer', () => {
  const filters = [
    { mode: 'between', from: 2, to: 5 }, { mode: 'between', from: null, to: 3 }, { mode: 'between', from: 1.5, to: 4.5 }, { mode: 'before', to: 3 },
    { mode: 'before', to: 2.5 }, { mode: 'before', to: 0 }, { mode: 'after', from: 3 }, { mode: 'after', from: 2.5 }, { mode: 'equals', eq: 4 }, { mode: 'equals', eq: 2.5 }
  ];
  for (const filter of filters) {
    const { min, max } = parseCountRange(countRangeText(filter));
    for (let value = 0; value < 8; value += 1) {
      assert.equal((min == null || value >= min) && (max == null || value <= max), numericMatchesFilter(value, filter), `${JSON.stringify(filter)} · ${value}`);
    }
  }
  assert.equal(countRangeText(null), '');
  for (const text of ['', '3', '1-2-3', '-1; DROP', '99999999999-']) assert.deepEqual(parseCountRange(text), { min: null, max: null });
  assert.deepEqual(parseCountRange('9999999999-'), { min: 2147483647, max: null });
});
