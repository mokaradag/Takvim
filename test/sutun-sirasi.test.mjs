import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { act, createElement, useState } from 'react';
import test from 'node:test';
import { button, click, columnFilter, key, mountDom } from './helpers/clientDomHarness.mjs';
import { dropIndex, moveColumn, parseColumnOrders, resolveColumnOrder, resolveColumnOrdering, stepTarget, writeColumnOrder } from '../src/components/columnOrder.js';
import { TASK_COLUMNS } from '../src/features/tasks/taskColumns.js';

const { ColumnOrderProvider } = await import('../src/components/ColumnOrder.jsx');
const { DataTable } = await import('../src/components/DataTable.jsx');
const { TasksView } = await import('../src/features/tasks/TasksView.jsx');
const { TaskOrganizationFilterProvider } = await import('../src/features/tasks/TaskOrganizationFilterContext.jsx');

test('kırk tablo sınırında yeni sıralama yeniden okunur ve depo büyümez', () => {
  const stored = Array.from({ length: 40 }, (_, index) => 't' + index + '=b,a').join(';');
  const orders = parseColumnOrders(writeColumnOrder(stored, 'liste', ['b', 'a'], ['a', 'b']));
  assert.equal(orders.size, 40);
  assert.deepEqual(orders.get('liste'), ['b', 'a']);
  assert.equal(orders.has('t39'), true);
});

const INITIAL = TASK_COLUMNS.map(({ id }) => id);
const GOREV_BASTA = `liste=${['task', 'proje', ...INITIAL.slice(2)].join()}`;
const project = { id: 'proje', name: 'Kurumsal dönüşüm', accessLevel: 'FULL', tags: [] };
const task = {
  status: 'todo', priority: 'medium', version: 'sürüm-1', projectId: project.id, deps: [], assigneeIds: [],
  plannedStart: '2026-12-02', plannedFinish: '2026-12-02', targetFinish: '2026-12-02'
};
const tasks = [
  { ...task, id: 'a', task: 'Açılış hazırlığı', plannedStart: '2026-12-01' },
  { ...task, id: 'b', task: 'Belge denetimi', plannedStart: '2026-12-02', status: 'done' },
  { ...task, id: 'c', task: 'Canlı geçiş', plannedStart: '2026-12-03' }
];
const state = {
  people: [], calendars: [], projects: [project], tasks, wbs: [], workspace: { mode: 'portfolio', tasks, projects: [project], people: [] },
  workspaceMode: 'portfolio', currentUser: { id: '101' }, session: { dataMode: 'demo' }, assignableProjects: [],
  assignmentScopeSicils: [], baselines: [], taskBaselineSnapshots: [], scheduleRequests: [], actions: {}
};

const heads = (host) => [...host.querySelectorAll('thead [data-column]')].map((cell) => cell.dataset.column);
const head = (host, id) => host.querySelector(`thead [data-column="${id}"]`);
const rows = (host) => [...host.querySelectorAll('tbody tr[data-task-id]')];

/** Tercihi uygulamadaki gibi tek metinde tutan ana bileşen; son yazılan değer `kayit.son`. */
function mount(t, child, { stored = '', method = 'ikisi' } = {}) {
  const kayit = { son: stored, yazma: 0 };
  function Host() {
    const [value, setValue] = useState(stored);
    return createElement(ColumnOrderProvider, { stored: value, method, onChange: (next) => { kayit.son = next; kayit.yazma += 1; setValue(next); } }, child);
  }
  const view = mountDom(Host, {}, state);
  t.after(() => view.unmount());
  return { host: view.host, kayit };
}
const liste = (props) => createElement(TaskOrganizationFilterProvider, null, createElement(TasksView, props));

/* ── Kural ─────────────────────────────────────────────────────── */

test('saklanan sütun sırası bozuk, yinelenen ve aşırı uzun kayıtlardan etkilenmez', () => {
  assert.deepEqual([...parseColumnOrders('liste=task,task,proje;ekip=ad;liste=proje;=x;kötü ad=a;boş=;a=b=c')], [['liste', ['task', 'proje']], ['ekip', ['ad']]]);
  for (const value of [null, undefined, '', ';;;', '<script>=1', '__proto__=a']) assert.equal(parseColumnOrders(value).size, 0, String(value));
  const crowded = Array.from({ length: 200 }, (_, index) => `t${index}=${Array.from({ length: 90 }, (_, id) => `s${id}`).join()}`).join(';');
  const parsed = parseColumnOrders(crowded);
  assert.equal(parsed.size, 40);
  assert.equal(parsed.get('t0').length, 40);
  assert.equal(resolveColumnOrdering('bilinmeyen'), 'ikisi');
});

test('kaldırılan, sonradan eklenen ve kullanıcıya kapalı sütunlar açılış düzenine göre yerleşir', () => {
  assert.deepEqual(resolveColumnOrder(['a', 'b', 'c', 'd']), ['a', 'b', 'c', 'd']);
  assert.deepEqual(resolveColumnOrder(['a', 'b', 'c'], ['c', 'eski', 'a']), ['c', 'a', 'b'], 'Eklenen sütun kendinden önce gelenin ardına girer.');
  assert.deepEqual(resolveColumnOrder(['yeni', 'a', 'b'], ['b', 'a']), ['yeni', 'b', 'a'], 'Önünde sütun olmayan yeni sütun başta kalır.');
  assert.deepEqual(resolveColumnOrder(['a', 'b'], ['gizliYetki', 'b', 'b', 'a']), ['b', 'a'], 'Kayıt, tabloda olmayan sütunu açamaz.');
  assert.deepEqual(resolveColumnOrder(['a', 'b'], ['silinmiş']), ['a', 'b']);
});

test('taşıma gizli sütunları yerinde bırakır ve değişmeyen sırayı yazmaz', () => {
  const order = ['a', 'gizli', 'b', 'c'];
  const visible = ['a', 'b', 'c'];
  assert.deepEqual(moveColumn(order, 'c', 'a', visible), ['c', 'gizli', 'a', 'b']);
  assert.deepEqual(moveColumn(order, 'a', null, visible), ['b', 'gizli', 'c', 'a']);
  assert.equal(moveColumn(order, 'a', 'b', visible), order, 'Görünen sıra değişmiyorsa sıra da değişmez.');
  assert.equal(moveColumn(order, 'yok', 'a', visible), order);
  assert.equal(stepTarget(visible, 'a', -1), undefined);
  assert.equal(stepTarget(visible, 'c', 1), undefined);
  assert.equal(stepTarget(visible, 'b', 1), null);
  assert.equal(stepTarget(visible, 'b', -1), 'a');
  assert.equal(dropIndex([10, 30, 50], 31), 2);
});

test('her tablo kendi sırasını saklar; açılış sırası kayıt bırakmaz', () => {
  const stored = writeColumnOrder('ekip=ad,yuk', 'liste', ['b', 'a'], ['a', 'b']);
  assert.equal(stored, 'ekip=ad,yuk;liste=b,a');
  assert.equal(writeColumnOrder(stored, 'liste', ['a', 'b'], ['a', 'b']), 'ekip=ad,yuk');
});

/* ── Liste ─────────────────────────────────────────────────────── */

test('Alt ve ok tuşları başlığı, hücreleri ve odağı birlikte taşır; kayıtlar ve sıralama değişmez', (t) => {
  const { host, kayit } = mount(t, liste());
  const before = rows(host).map((row) => row.dataset.taskId);
  const cell = (id) => rows(host)[0].cells[head(host, id).cellIndex].innerHTML;
  const status = cell('status');
  const sorted = head(host, 'plannedStart').getAttribute('aria-sort');
  const label = head(host, 'status').querySelector('.col-th-btn');
  assert.equal(label.getAttribute('aria-keyshortcuts'), 'Alt+ArrowLeft Alt+ArrowRight');
  act(() => label.focus());
  assert.equal(key('ArrowLeft', label, { altKey: true }).defaultPrevented, true, 'Tarayıcının geri kısayolu çalışmamalıdır.');
  key('ArrowLeft', document.activeElement, { altKey: true });
  assert.deepEqual(heads(host).slice(0, 5), ['proje', 'task', 'status', 'keyword', 'sorumlu']);
  assert.equal(document.activeElement.closest('[data-column]').dataset.column, 'status');
  assert.equal(cell('status'), status, 'Gövde hücresi başlığıyla birlikte taşınır.');
  assert.deepEqual(rows(host).map((row) => row.dataset.taskId), before);
  assert.equal(head(host, 'plannedStart').getAttribute('aria-sort'), sorted);
  assert.match(kayit.son, /^liste=proje,task,status,/);
  assert.match(host.querySelector('p[role="status"]').textContent, /Durum sütunu, 10 sütunun 3\. sırasında/);
  assert.equal(key('ArrowLeft', document.activeElement).defaultPrevented, false, 'Alt basılı değilken ok tuşu sütunu taşımaz.');
  // Kenarda bir daha basmak kayıt yazmaz.
  const first = head(host, 'proje').querySelector('.col-th-btn');
  const writes = kayit.yazma;
  assert.equal(key('ArrowLeft', first, { altKey: true }).defaultPrevented, false);
  const last = head(host, heads(host).at(-1)).querySelector('.col-th-btn');
  assert.equal(key('ArrowRight', last, { altKey: true }).defaultPrevented, false);
  assert.equal(kayit.yazma, writes);
});

test('süzgeç kutusu sütunu sürüklemeden taşır ve açılış sırasına döndürür', (t) => {
  const { host, kayit } = mount(t, liste());
  click(columnFilter('Proje'));
  const pop = () => host.querySelector('.col-filter-pop');
  assert.equal(button('Sütunu sola taşı', pop()).getAttribute('aria-disabled'), 'true');
  click(button('Sütunu sola taşı', pop()));
  assert.equal(kayit.yazma, 0);
  click(button('Sütunu sağa taşı', pop()));
  assert.deepEqual(heads(host).slice(0, 3), ['task', 'proje', 'keyword']);
  assert.ok(pop(), 'Kutu, sütun taşınınca açık kalır.');
  key('ArrowRight', button('Sütunu sağa taşı', pop()), { altKey: true });
  assert.deepEqual(heads(host).slice(0, 3), ['task', 'proje', 'keyword'], 'Kutunun içindeki tuşlar başlığı taşımaz.');
  assert.ok(button('Sütunu sağa taşı', pop()).closest('.col-filter-sort'), 'Oklar sıralama satırındadır; ayrı satır açılmaz.');
  click(button('Sütunları açılış sırasına döndür', pop()));
  assert.ok(document.activeElement === button('Sütunu sola taşı', pop()), 'Kalkan düğmenin odağı kutuda kalır.');
  assert.deepEqual(heads(host), INITIAL);
  assert.equal(kayit.son, '');
});

test('sıfırlama geçici olarak bulunmayan sütunu da siler ve diğer tablonun sırasını korur', (t) => {
  const { host, kayit } = mount(t, liste(), { stored: 'ekip=ad;liste=proje,birim,task' });
  click(columnFilter('Proje'));
  const pop = host.querySelector('.col-filter-pop');
  click(button('Sütunu sağa taşı', pop));
  assert.ok(parseColumnOrders(kayit.son).get('liste').includes('birim'));
  click(button('Sütunları açılış sırasına döndür', pop));
  assert.deepEqual(heads(host), INITIAL);
  assert.equal(kayit.son, 'ekip=ad');
});

test('Sütunlar menüsü sırayı değiştirir, görünürlüğü ve zorunlu sütunu korur', (t) => {
  const { host, kayit } = mount(t, liste({ hiddenColumns: 'keyword' }), { stored: GOREV_BASTA });
  assert.deepEqual(heads(host).slice(0, 3), ['task', 'proje', 'sorumlu'], 'Gizli sütun çizilmez.');
  click(button('Görev sütununu aşağı taşı', host));
  assert.deepEqual(heads(host).slice(0, 2), ['proje', 'task']);
  assert.ok(document.activeElement === button('Görev sütununu aşağı taşı', host), 'Odak taşınan satırda kalır.');
  click(button('Termin sütununu yukarı taşı', host));
  assert.deepEqual(heads(host).slice(-3), ['plannedStart', 'targetFinish', 'plannedFinish']);
  const menu = host.querySelector('.column-menu-pop');
  assert.equal([...menu.querySelectorAll('li')].length, INITIAL.length);
  assert.equal([...menu.querySelectorAll('input:checked')].length, INITIAL.length - 2, 'Görev kilitli, Etiket gizlidir.');
  click(button('Açılış sırasına dön', menu));
  assert.equal(kayit.son, '');
  assert.equal(host.querySelector('.column-menu-pop input:not(:checked)').closest('label').textContent, 'Etiket');
});

test('taşıma yöntemi tercihi yalnız denetimleri değiştirir, sıra her yöntemde geçerlidir', (t) => {
  const stored = GOREV_BASTA;
  const yalnizBaslik = mount(t, liste(), { stored, method: 'baslik' }).host;
  assert.deepEqual(heads(yalnizBaslik).slice(0, 2), ['task', 'proje']);
  assert.ok(yalnizBaslik.querySelector('thead [data-movable]'));
  assert.equal(yalnizBaslik.querySelector('.column-menu-grip'), null);
  click(columnFilter('Proje', yalnizBaslik));
  assert.equal(yalnizBaslik.querySelector('.col-filter-pop .col-filter-move'), null);
  key('Escape');

  const yalnizMenu = mount(t, liste(), { stored, method: 'menu' });
  assert.deepEqual(heads(yalnizMenu.host).slice(0, 2), ['task', 'proje']);
  assert.equal(yalnizMenu.host.querySelector('[data-movable]'), null);
  const label = head(yalnizMenu.host, 'task').querySelector('.col-th-btn');
  assert.equal(label.hasAttribute('aria-keyshortcuts'), false);
  key('ArrowRight', label, { altKey: true });
  assert.equal(yalnizMenu.kayit.yazma, 0);
  assert.ok(yalnizMenu.host.querySelector('.column-menu-grip'));
});

/* ── Sürükleme ─────────────────────────────────────────────────── */

const WIDTH = 100;
/** Başlıkların yerleşimini yüzer piksellik sütunlar olarak bildirir. */
function yerlestir(host) {
  const row = host.querySelector('thead tr');
  row.getBoundingClientRect = () => ({ left: 0, right: 5000, top: 40, bottom: 80, width: 5000, height: 40 });
  for (const cell of row.children) {
    cell.getBoundingClientRect = () => {
      const index = heads(host).indexOf(cell.dataset.column);
      const left = index < 0 ? 0 : index * WIDTH;
      return { left, right: index < 0 ? 0 : left + WIDTH, top: 40, bottom: 80, width: index < 0 ? 0 : WIDTH, height: 40 };
    };
  }
}
function isaretci(type, target, x, options = {}) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: 60, button: 0 });
  Object.defineProperties(event, Object.fromEntries(Object.entries({ pointerId: 1, isPrimary: true, pointerType: 'mouse', buttons: 1, ...options }).map(([name, value]) => [name, { value }])));
  act(() => target.dispatchEvent(event));
  return event;
}

test('başlık sürüklenince çizginin gösterdiği yere bırakılır; bırakma sıralama sayılmaz', (t) => {
  const { host, kayit } = mount(t, liste());
  yerlestir(host);
  const label = head(host, 'targetFinish').querySelector('.col-th-btn');
  const from = INITIAL.indexOf('targetFinish') * WIDTH + 50;
  isaretci('pointerdown', label, from);
  isaretci('pointermove', window, from, { clientY: 160 });
  assert.equal(document.querySelector('.column-ghost'), null, 'Dikey hareket taşıma başlatmaz.');
  isaretci('pointermove', window, from - 3);
  assert.equal(document.querySelector('.column-ghost'), null, 'Küçük titreme taşıma başlatmaz.');
  isaretci('pointermove', window, from - 20);
  assert.equal(document.querySelector('.column-ghost').textContent, 'Termin');
  assert.ok(document.querySelector('.column-drop-line').hidden, 'Kendi yerinde bırakma çizgisi çizilmez.');
  assert.equal(kayit.yazma, 0, 'Sürerken tercih yazılmaz.');
  isaretci('pointerup', window, 120);
  const sorted = [...host.querySelectorAll('thead [aria-sort]')].map((cell) => cell.dataset.column + cell.getAttribute('aria-sort')).join();
  act(() => label.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })));
  assert.deepEqual(heads(host).slice(0, 3), ['proje', 'targetFinish', 'task']);
  assert.equal([...host.querySelectorAll('thead [aria-sort]')].map((cell) => cell.dataset.column + cell.getAttribute('aria-sort')).join(), sorted);
  assert.equal(kayit.yazma, 1);
  assert.equal(document.querySelector('.column-ghost, .column-drop-line'), null);
  assert.equal(document.documentElement.hasAttribute('data-column-drag'), false);
});

test('Escape, işaretçi iptali ve sökülen tablo sürüklemeyi iz bırakmadan bitirir', (t) => {
  const { host, kayit } = mount(t, liste());
  yerlestir(host);
  const label = head(host, 'status').querySelector('.col-th-btn');
  const basla = () => { isaretci('pointerdown', label, 450); isaretci('pointermove', window, 20); assert.ok(document.querySelector('.column-ghost')); };
  const temiz = () => {
    assert.equal(document.querySelector('.column-ghost, .column-drop-line, [data-moving]'), null);
    assert.deepEqual(heads(host), INITIAL);
    assert.equal(kayit.yazma, 0);
  };
  basla();
  assert.equal(key('Escape', document.body).defaultPrevented, true);
  temiz();
  assert.equal(key('Escape', document.body).defaultPrevented, false);
  isaretci('pointerup', window, 20);
  const clickAfterEscape = new MouseEvent('click', { bubbles: true, cancelable: true });
  act(() => label.dispatchEvent(clickAfterEscape));
  assert.equal(clickAfterEscape.defaultPrevented, true, 'İptal edilen sürükleme sıralamayı tetiklemez.');
  temiz();
  basla();
  isaretci('pointercancel', window, 20, { pointerId: 2 });
  assert.ok(document.querySelector('.column-ghost'));
  isaretci('pointermove', window, 20, { buttons: 0 });
  temiz();
  basla();
  isaretci('pointercancel', window, 20);
  temiz();
  isaretci('pointerdown', host.querySelector('thead .col-th-filter'), 60);
  isaretci('pointermove', window, 400);
  temiz();
});

test('dokunuşta kısa hareket kaydırma kalır, basılı tutunca sütun taşınır', async (t) => {
  const { host } = mount(t, liste());
  yerlestir(host);
  const label = head(host, 'status').querySelector('.col-th-btn');
  const touch = { pointerType: 'touch' };
  isaretci('pointerdown', label, 450, touch);
  isaretci('pointermove', window, 400, touch);
  await act(() => new Promise((resolve) => { setTimeout(resolve, 420); }));
  assert.equal(document.querySelector('.column-ghost'), null, 'Kaydırma hareketi taşımaya dönüşmez.');
  isaretci('pointerdown', label, 450, touch);
  await act(() => new Promise((resolve) => { setTimeout(resolve, 420); }));
  assert.ok(document.querySelector('.column-ghost'));
  const initial = heads(host);
  isaretci('pointerup', window, 10, touch);
  assert.deepEqual(heads(host), initial, 'Hareketsiz uzun basış sütunu taşımaz.');
  isaretci('pointerdown', label, 450, touch);
  await act(() => new Promise((resolve) => { setTimeout(resolve, 420); }));
  isaretci('pointermove', window, 10, touch);
  isaretci('pointerup', window, 10, touch);
  assert.equal(heads(host)[0], 'status');
  await act(() => new Promise((resolve) => { setTimeout(resolve); }));
});

/* ── Öteki tablolar ve dışa aktarma ─────────────────────────────── */

test('ortak tablo kendi adıyla sıralanır; ada sahip olmayan tablo olduğu gibi kalır', (t) => {
  const columns = [{ key: 'ad', label: 'Ad', render: (row) => row.ad }, { key: 'yuk', label: 'Yük', render: (row) => row.yuk }];
  const data = [{ id: 1, ad: 'Ayşe', yuk: 4 }, { id: 2, ad: 'Mert', yuk: 7 }];
  const props = { columns, rows: data, rowKey: (row) => row.id, empty: 'Kayıt yok' };
  const adli = mount(t, createElement(DataTable, { ...props, tableId: 'deneme' }), { stored: 'deneme=yuk,ad;liste=task' });
  const cells = (host) => [...host.querySelectorAll('tbody tr')].map((row) => [...row.cells].map((cell) => cell.textContent).join('|'));
  assert.deepEqual(cells(adli.host), ['4|Ayşe', '7|Mert']);
  const adsiz = mount(t, createElement(DataTable, props), { stored: 'deneme=yuk,ad' });
  assert.deepEqual(cells(adsiz.host), ['Ayşe|4', 'Mert|7']);
  assert.equal(adsiz.host.querySelector('[data-movable]'), null);
  assert.ok(adli.host.querySelector('.col-filter-move'));
  assert.equal(adsiz.host.querySelector('.col-filter-move'), null);
});

test('dışa aktarılan dosyalar kişisel sütun sırasını okumaz', () => {
  for (const path of ['src/lib/exportProjectData.js', 'src/components/shell/ProjectExportMenu.jsx', 'src/lib/xlsx/xlsxWorkbook.js']) {
    assert.doesNotMatch(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'), /columnOrder/i, path);
  }
});

/* ── Toplu işlem çubuğu ─────────────────────────────────────────── */

test('toplu işlem çubuğu üç yerde de aynı işlemleri sunar ve tek örnektir', (t) => {
  const labels = [];
  for (const [placement, selector] of [['baslik', '.tasks-table-card'], ['suzgec', '.tasks-quick-row'], ['alt', '.tasks-page'], ['bozuk', '.tasks-table-card']]) {
    const { host } = mount(t, liste({ bulkPlacement: placement }));
    assert.equal(host.querySelector('.tasks-bulk-bar'), null);
    click(host.querySelector('tbody .tasks-select-box'));
    const bars = host.querySelectorAll('.tasks-bulk-bar');
    assert.equal(bars.length, 1);
    assert.ok(bars[0].closest(selector), placement);
    assert.equal(host.querySelector('.tasks-table-card').hasAttribute('data-covered'), bars[0].dataset.placement === 'baslik');
    assert.equal(rows(host)[0].hasAttribute('data-selected'), true);
    labels.push([...bars[0].querySelectorAll('button')].map((node) => node.getAttribute('aria-label') || node.textContent.trim()).join('|'));
    click(button('Seçimi temizle', bars[0]));
    assert.equal(host.querySelector('.tasks-bulk-bar'), null);
    assert.ok(document.activeElement === host.querySelector('th .tasks-select-box'), 'Odak seçim sütununda kalır.');
  }
  assert.equal(new Set(labels).size, 1, labels.join('\n'));
});

test('kaydırma karesi beklerken kenara taşınan işaretçi sürüklemeyi sürdürür', t => {
  const { host } = mount(t, liste());
  yerlestir(host);
  const alan = host.querySelector('.tasks-table-scroll');
  alan.style.overflowX = 'auto';
  host.querySelector('thead [data-pinned="end"]').getBoundingClientRect = () => ({ left: 400, right: 440 });
  alan.getBoundingClientRect = () => ({ left: 0, right: 400, bottom: 300 });
  const kareler = new Map();
  let no = 0;
  t.mock.method(globalThis, 'requestAnimationFrame', fn => { kareler.set(++no, fn); return no; });
  t.mock.method(globalThis, 'cancelAnimationFrame', id => kareler.delete(id));
  const bekle = () => {
    const sirada = [...kareler.values()];
    kareler.clear();
    for (const islem of sirada) islem();
  };
  const hedef = head(host, 'task').querySelector('.col-th-btn');
  for (const yon of [-1, 1]) {
    isaretci('pointerdown', hedef, 150);
    isaretci('pointermove', window, 200);
    alan.scrollLeft = 320;
    alan.dispatchEvent(new window.Event('scroll'));
    bekle();
    assert.equal(alan.scrollLeft, 320, 'Bağımsız kaydırma yalnız çizgiyi yeniler');
    alan.dispatchEvent(new window.Event('scroll'));
    isaretci('pointermove', window, yon > 0 ? 398 : 2);
    assert.equal(kareler.size, 1);
    bekle();
    assert.ok((alan.scrollLeft - 320) * yon > 0, 'Kenar kaydırması güncel yöne uyar');
    isaretci('pointercancel', window, 200);
    assert.equal(kareler.size, 0);
  }
});
