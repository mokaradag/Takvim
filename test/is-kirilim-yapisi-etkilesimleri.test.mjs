/** Proje Yapısı: ağaç, düzenleme, taşıma, sürükleme ve yetki sınırları. Sayfa gerçekten çizilir ve kullanılır. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { act } from 'react';
import { button, click, enter, key } from './helpers/clientDomHarness.mjs';
import { NODES, PROJECT, TASKS, changeTree, openStructure } from './helpers/yapiFixture.mjs';

const tree = () => document.querySelector('[role="treegrid"]');
const rows = () => [...document.querySelectorAll('.wbs-body [role="row"]')];
const titleOf = (row) => row.querySelector('.wbs-title')?.textContent ?? '[ad alanı]';
const names = () => rows().map(titleOf);
const row = (name) => {
  const found = rows().find((item) => titleOf(item) === name);
  assert.ok(found, `${name} satırı bulunmalıdır`);
  return found;
};
const cell = (name, column) => row(name).querySelector(`.wbs-cell.is-${column}`).textContent;
const select = (name) => click(row(name).querySelector('.wbs-title'));
const activeName = () => titleOf(document.getElementById(tree().getAttribute('aria-activedescendant')));
const menuItems = () => [...document.querySelectorAll('[role="menuitem"]')];
const openMenu = (name) => { select(name); click(button(`${name} eylemleri`)); return menuItems().map((item) => item.querySelector('span')?.textContent ?? item.textContent); };
const pick = (label) => {
  const item = menuItems().find((node) => node.textContent.startsWith(label));
  assert.ok(item, `${label} eylemi bulunmalıdır`);
  click(item);
};
const nameInput = () => document.querySelector('.wbs-name-input');
const panel = () => document.querySelector('.plan-editor');
const notice = () => document.querySelector('.action-notice')?.textContent ?? '';
const settle = () => act(async () => { await Promise.resolve(); });
const type = async (value, last = 'Enter') => { enter(nameInput(), value); await act(async () => key(last, nameInput())); };
const keyOnTree = (value, options) => { act(() => tree().focus()); return key(value, tree(), options); };
const writes = (calls) => calls.filter(([name]) => name !== 'openTask').map((call) => {
  const intent = call.at(-1);
  assert.ok(intent.nodes.every((node) => node.version));
  if (call[0] === 'moveTasksToWbs') {
    assert.deepEqual(intent.tasks.map((task) => task.id), call[1]);
    assert.ok(intent.tasks.every((task) => task.version));
  } else {
    assert.ok(intent.nodes.some((node) => node.id === call[1]));
  }
  if (call[0] === 'moveWbsNode') assert.ok(intent.parentIds.includes(call[2]));
  return call.slice(0, -1);
});
const confirmedNode = (intent) => ({
  ok: true, confirmed: { ...intent, nodes: intent.nodes.map((node) => node.id === 'kart' ? { ...node, version: 'yeni' } : node) }
});

/** Tarayıcının sürükleme olaylarını satırın istenen yüksekliğine gönderir. */
function dragEvent(kind, target, ratio = 0.5, relatedTarget = null) {
  const event = new MouseEvent(kind, { bubbles: true, cancelable: true, clientX: 200, clientY: ratio * 40, relatedTarget });
  event.dataTransfer = { setData() {}, effectAllowed: '', dropEffect: '' };
  const line = target.closest('[data-row]');
  if (line) line.getBoundingClientRect = () => ({ top: 0, height: 40, left: 0, right: 400, bottom: 40, width: 400 });
  act(() => target.dispatchEvent(event));
  return event;
}
const grab = (name) => {
  act(() => row(name).querySelector('[data-grip]').dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })));
  return dragEvent('dragstart', row(name));
};

/* ── Ağaç ─────────────────────────────────────────────────────── */

test('küçük ağaç açık başlar ve toplamlar alt dalları kapsar', (t) => {
  openStructure(t, { layout: 'cetvel' });
  assert.deepEqual(names(), ['Aviyonik', 'Donanım', 'Kart', 'Kablaj', 'Yazılım', 'Sürücü', 'Boş paket']);
  assert.equal(cell('Aviyonik', 'total'), '3');
  assert.equal(cell('Donanım', 'total'), '2');
  assert.equal(cell('Donanım', 'open'), '1');
  assert.equal(cell('Donanım', 'late'), '1');
  assert.equal(cell('Donanım', 'progress'), '%50');
  assert.equal(cell('Donanım', 'start'), '06 Tem 2020');
  assert.equal(cell('Donanım', 'finish'), '17 Tem 2020');
  // Görevi olmayan düğüm için tarih ya da tamamlanma uydurulmaz.
  assert.equal(cell('Boş paket', 'total'), '0');
  assert.equal(cell('Boş paket', 'progress') + cell('Boş paket', 'start') + cell('Boş paket', 'finish'), '');
});

test('dallar satırdan, düzey denetiminden ve başlıktan açılıp kapanır', (t) => {
  openStructure(t);
  click(button('Donanım dalını kapat'));
  assert.equal(names().includes('Kart'), false);
  assert.equal(names().includes('Sürücü'), true);
  assert.match(document.querySelector('.plan-stepper').textContent, /Özel/);
  click(button('Bir düzey kapat'));
  assert.deepEqual(names(), ['Aviyonik', 'Donanım', 'Yazılım', 'Boş paket']);
  click(button('Bütün dalları kapat'));
  assert.deepEqual(names(), ['Aviyonik']);
  click(button('Bütün dalları aç'));
  assert.equal(names().length, NODES.length);
});

test('arama eşleşen düğümü üst dallarıyla gösterir; temizlenince açık dallar geri gelir', (t) => {
  openStructure(t);
  click(button('Yazılım dalını kapat'));
  enter(document.querySelector('.plan-toolbar input[type="search"]'), 'SÜRÜCÜ');
  assert.deepEqual(names(), ['Aviyonik', 'Yazılım', 'Sürücü']);
  assert.match(document.querySelector('.plan-count').textContent, /1 düğüm/);
  click(button('Aramayı temizle'));
  assert.equal(names().includes('Sürücü'), false);
  enter(document.querySelector('.plan-toolbar input[type="search"]'), 'yok böyle');
  assert.equal(rows().length, 0);
  assert.match(document.querySelector('.plan-empty').textContent, /uyan düğüm yok/);
});

test('ağaç klavyeyle gezilir; seçim ekran okuyucuya bildirilir', (t) => {
  openStructure(t);
  keyOnTree('Home');
  assert.equal(activeName(), 'Aviyonik');
  keyOnTree('ArrowDown');
  assert.equal(activeName(), 'Donanım');
  keyOnTree('ArrowLeft');
  assert.equal(row('Donanım').getAttribute('aria-expanded'), 'false');
  keyOnTree('ArrowLeft');
  assert.equal(activeName(), 'Aviyonik');
  keyOnTree('End');
  assert.equal(activeName(), 'Boş paket');
  assert.equal(row('Boş paket').getAttribute('aria-level'), '2');
  assert.equal(row('Boş paket').hasAttribute('aria-expanded'), false);
  assert.equal(document.activeElement === tree(), true);
});

test('büyük ağaçta yalnızca görünen satırlar çizilir; satır sayısı eksiksiz bildirilir', (t) => {
  const wbs = [NODES[0], ...Array.from({ length: 900 }, (_, index) => ({ id: `n${index}`, projectId: 'p1', parentId: 'kok', code: `1.${index + 1}`, name: `Paket ${index}`, sortOrder: index }))];
  openStructure(t, { wbs });
  assert.ok(rows().length < 200, `${rows().length} satır çizildi`);
  assert.equal(tree().getAttribute('aria-rowcount'), '902');
});

test('bozuk ağaç çizilir, bulgular gizlenmez', (t) => {
  openStructure(t, { wbs: [...NODES, { id: 'sahipsiz', projectId: 'p1', parentId: 'silinmis', code: '9', name: 'Sahipsiz', sortOrder: 9 }] });
  assert.ok(row('Sahipsiz'));
  click(document.querySelector('.plan-toolbar [aria-haspopup="dialog"]'));
  assert.match(document.querySelector('.plan-notes').textContent, /Üst düğümü bulunamadı.*Sahipsiz/s);
});

test('ağacı olmayan proje bunu söyler ve taşıma önermez', (t) => {
  openStructure(t, { wbs: [] });
  assert.match(document.querySelector('.plan-empty').textContent, /tanımlı değil/);
  assert.equal([...document.querySelectorAll('button')].some((item) => /Düğüm ekle|Düğüme taşı/.test(item.textContent)), false);
});

/* ── Ad ve ekleme ─────────────────────────────────────────────── */

test('ad satırda değişir, geri alınabilir ve geri alma yalnızca ad hâlâ aynıysa sunulur', async (t) => {
  const page = openStructure(t, { answers: { renameWbs: async (id, name, intent) => confirmedNode(intent) } });
  select('Kart');
  keyOnTree('F2');
  await type('Ana kart');
  assert.deepEqual(writes(page.calls), [['renameWbs', 'kart', 'Ana kart']]);
  assert.equal(nameInput() == null, true);
  changeTree(page, NODES.map((node) => (node.id === 'kart' ? { ...node, name: 'Ana kart', version: 'yeni' } : node)));
  assert.match(notice(), /Ana kart/);
  await act(async () => click(button('Geri al')));
  assert.deepEqual(writes(page.calls).at(-1), ['renameWbs', 'kart', 'Kart']);
});

test('başkasının değiştirdiği ad geri alınarak ezilmez', async (t) => {
  const page = openStructure(t, { answers: { renameWbs: async (id, name, intent) => confirmedNode(intent) } });
  select('Kart');
  keyOnTree('F2');
  await type('Ana kart');
  changeTree(page, NODES.map((node) => (node.id === 'kart' ? { ...node, name: 'Başka oturumun adı' } : node)));
  assert.equal([...document.querySelectorAll('button')].some((item) => item.textContent === 'Geri al'), false);
});

test('kaydedilemeyen ad silinmez; alan açık kalır ve neden yazılır', async (t) => {
  openStructure(t, { answers: { renameWbs: async () => ({ ok: false, error: { kind: 'conflict', code: 'CONFLICT', message: 'Düğüm başka bir oturumda değişti.' } }) } });
  select('Kart');
  keyOnTree('F2');
  await type('Ana kart');
  assert.equal(nameInput().value, 'Ana kart');
  assert.match(notice(), /başka bir oturumda değişti/);
});

test('Escape ve değişmeyen ad kayıt üretmez', async (t) => {
  const { calls } = openStructure(t);
  select('Kart');
  keyOnTree('F2');
  await type('Yarım kalan', 'Escape');
  keyOnTree('F2');
  await type('Kart');
  assert.deepEqual(writes(calls), []);
  assert.equal(document.activeElement === tree(), true);
});

test('yeni düğüm üst düğümün hemen altında adlandırılır', async (t) => {
  const { calls } = openStructure(t);
  select('Donanım');
  click(button('Düğüm ekle'));
  assert.deepEqual(names().slice(0, 4), ['Aviyonik', 'Donanım', '[ad alanı]', 'Kart']);
  await type('Güç kartı');
  assert.deepEqual(writes(calls), [['addWbsChild', 'donanim', 'Güç kartı']]);
});

/* ── Taşıma ve sıra ───────────────────────────────────────────── */

test('kardeş sırası klavyeyle değişir ve geri alınır', async (t) => {
  const page = openStructure(t, { answers: { moveWbsNode: async (id, parent, index, intent) => confirmedNode(intent) } });
  select('Kart');
  await act(async () => keyOnTree('ArrowDown', { altKey: true, shiftKey: true }));
  assert.deepEqual(writes(page.calls), [['moveWbsNode', 'kart', 'donanim', 1]]);
  changeTree(page, NODES.map((node) => (node.id === 'kart' ? { ...node, sortOrder: 5, version: 'yeni' } : node)));
  await act(async () => click(button('Geri al')));
  assert.deepEqual(writes(page.calls).at(-1), ['moveWbsNode', 'kart', 'donanim', 0]);
});

test('üst düğüm değişikliği yeni kodu ve birlikte taşınanları gösterip onay ister', async (t) => {
  const { calls } = openStructure(t);
  select('Yazılım');
  await act(async () => keyOnTree('ArrowRight', { altKey: true, shiftKey: true }));
  const text = panel().textContent;
  assert.match(text, /Kodu 1\.2 yerine 1\.1\.3 olur, alt düğümlerin kodları da değişir/);
  assert.match(text, /1 alt düğüm ve 1 görev birlikte taşınır; tarihleri değişmez/);
  assert.deepEqual(writes(calls), [], 'onaydan önce kayıt gitmez');
  await act(async () => click(button('Taşı', panel())));
  assert.deepEqual(writes(calls), [['moveWbsNode', 'yazilim', 'donanim', 2]]);
  assert.equal([...document.querySelectorAll('button')].some((item) => item.textContent === 'Geri al'), false, 'eski kod geri gelmeyeceği için geri alma sunulmaz');
});

test('taşıma hedeflerinde düğümün kendisi, alt ağacı ve bugünkü üst düğümü yoktur', (t) => {
  openStructure(t);
  openMenu('Donanım');
  pick('Başka dala taşı');
  click(panel().querySelector('.searchable-select-trigger'));
  const options = [...document.querySelectorAll('[role="option"]')].map((item) => item.textContent).join('|');
  assert.match(options, /Yazılım.*Sürücü.*Boş paket/);
  assert.doesNotMatch(options, /Donanım\||Kart|Kablaj|1 · Aviyonik/);
});

test('reddedilen taşımada panel açık kalır ve nedeni yazar', async (t) => {
  openStructure(t, { answers: { moveWbsNode: async () => ({ ok: false, error: { message: 'Bu düğümü taşıma yetkiniz yok.' } }) } });
  select('Yazılım');
  await act(async () => keyOnTree('ArrowRight', { altKey: true, shiftKey: true }));
  await act(async () => click(button('Taşı', panel())));
  assert.match(panel().querySelector('[role="alert"]').textContent, /yetkiniz yok/);
});

test('sürükleme yalnızca tutamaktan başlar ve bırakmak üst düğümü sormadan değiştirmez', async (t) => {
  const { calls } = openStructure(t);
  assert.equal(dragEvent('dragstart', row('Kart')).defaultPrevented, true, 'satırın gövdesi sürüklemez');
  assert.equal(grab('Kart').defaultPrevented, false);
  dragEvent('dragover', row('Yazılım'));
  assert.match(row('Yazılım').className, /is-drop-inside/);
  dragEvent('drop', row('Yazılım'));
  await settle();
  assert.deepEqual(writes(calls), []);
  assert.match(panel().textContent, /“Kart” nereye taşınsın/);
  assert.match(panel().textContent, /1\.2\.2/);
});

test('kendi dalının içine bırakma engellenir ve neden satırda yazar', async (t) => {
  const { calls } = openStructure(t);
  grab('Donanım');
  dragEvent('dragover', row('Kart'));
  assert.match(row('Kart').className, /is-blocked/);
  assert.ok(row('Kart').querySelector('.wbs-drop-note').textContent.length > 5);
  dragEvent('drop', row('Kart'));
  await settle();
  assert.deepEqual(writes(calls), []);
  assert.equal(panel() == null, true);
});

test('aynı üst düğümde bırakma sırayı hemen kaydeder', async (t) => {
  const { calls } = openStructure(t);
  grab('Kablaj');
  dragEvent('dragover', row('Kart'), 0.1);
  dragEvent('drop', row('Kart'), 0.1);
  await settle();
  assert.deepEqual(writes(calls), [['moveWbsNode', 'kablaj', 'donanim', 0]]);
});

test('kapalı dalın üzerinde beklemek onu açar; dışarı çıkmak vazgeçirir', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  openStructure(t);
  click(button('Yazılım dalını kapat'));
  grab('Kart');
  dragEvent('dragover', row('Yazılım'));
  dragEvent('dragleave', row('Yazılım'), 0.5, document.body);
  act(() => t.mock.timers.tick(700));
  assert.equal(row('Yazılım').getAttribute('aria-expanded'), 'false');
  dragEvent('dragover', row('Yazılım'));
  act(() => t.mock.timers.tick(700));
  assert.equal(row('Yazılım').getAttribute('aria-expanded'), 'true');
});

test('tutamak başka yerde bırakılınca satır sürüklenebilir kalmaz', (t) => {
  openStructure(t);
  act(() => row('Kart').querySelector('[data-grip]').dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })));
  assert.equal(row('Kart').getAttribute('draggable'), 'true');
  act(() => window.dispatchEvent(new MouseEvent('pointerup')));
  assert.equal(row('Kart').hasAttribute('draggable'), false);
});

test('yanıt gelmeden ikinci yapı değişikliği başlamaz', async (t) => {
  let answer;
  const { calls } = openStructure(t, { answers: { moveWbsNode: () => new Promise((resolve) => { answer = resolve; }) } });
  select('Kart');
  await act(async () => keyOnTree('ArrowDown', { altKey: true, shiftKey: true }));
  await act(async () => keyOnTree('ArrowDown', { altKey: true, shiftKey: true }));
  grab('Kablaj');
  dragEvent('drop', row('Kart'), 0.1);
  await settle();
  assert.equal(writes(calls).length, 1);
  assert.equal(tree().getAttribute('aria-busy'), 'true');
  await act(async () => answer({ ok: true }));
  assert.equal(tree().getAttribute('aria-busy'), 'false');
});

/* ── Silme ve görev taşıma ────────────────────────────────────── */

test('dolu düğüm silinmez ve nedeni söylenir; boş düğüm onayla silinir', async (t) => {
  const { calls } = openStructure(t);
  select('Kart');
  keyOnTree('Delete');
  assert.match(notice(), /“Kart” silinemez: 2 görevi var/);
  assert.equal(panel() == null, true);
  openMenu('Donanım');
  assert.match(menuItems().at(-1).textContent, /2 alt düğümü var/);
  key('Escape');
  select('Boş paket');
  keyOnTree('Delete');
  assert.deepEqual(writes(calls), []);
  await act(async () => click(button('Sil', panel())));
  assert.deepEqual(writes(calls), [['deleteWbs', 'bos']]);
});

test('düğümün görevleri seçilerek tek kayıtta taşınır', async (t) => {
  const { calls } = openStructure(t);
  openMenu('Kart');
  pick('Görevlerini taşı');
  const boxes = panel().querySelectorAll('.wbs-pick-list input');
  assert.equal(boxes.length, 2);
  click(boxes[0]);
  click(panel().querySelector('.searchable-select-trigger'));
  click([...document.querySelectorAll('[role="option"]')].find((item) => /Kablaj/.test(item.textContent)));
  await act(async () => click(button('1 görevi taşı', panel())));
  assert.deepEqual(writes(calls), [['moveTasksToWbs', ['uretim'], 'kablaj']]);
});

test('düğümü olmayan görevler sayılır ve düğüme taşınabilir', (t) => {
  openStructure(t, { tasks: [...TASKS, { ...TASKS[0], id: 'bagsiz', task: 'Bağsız', wbsId: null }] });
  assert.match(document.querySelector('.plan-footline').textContent, /1 görev bir düğüme bağlı değil/);
  click(button('Düğüme taşı'));
  assert.match(panel().textContent, /Bağsız/);
});

/* ── Yetki ────────────────────────────────────────────────────── */

const CORPORATE = { ...PROJECT, source: 'corporate' };
const editControls = () => [...document.querySelectorAll('button')].filter((item) => /Düğüm ekle|Alt düğüm|adlandır|Başka dala|Yukarı al|Aşağı al|^Sil/.test(item.textContent)).length
  + document.querySelectorAll('[data-grip]').length;

test('kurumsal ağaç Gerçek Sistem kipinde düzenlenmez, görevleri taşınabilir', async (t) => {
  const { calls } = openStructure(t, { project: CORPORATE, dataMode: 'actual' });
  assert.match(document.querySelector('.wbs-source').textContent, /CN43N kaynağından/);
  assert.equal(editControls(), 0);
  select('Kart');
  for (const value of ['F2', 'Insert', 'Delete']) keyOnTree(value);
  await act(async () => keyOnTree('ArrowDown', { altKey: true, shiftKey: true }));
  assert.equal(nameInput() == null && panel() == null, true);
  assert.deepEqual(writes(calls), []);
  openMenu('Kart');
  assert.equal(menuItems().length, 1);
  assert.match(menuItems()[0].textContent, /Görevlerini taşı/);
});

test('yazma yetkisi olmayan projede hiçbir değişiklik eylemi yoktur', (t) => {
  openStructure(t, { project: { ...PROJECT, accessLevel: 'READ' }, currentUser: { id: '1001', employeeNo: '1001', role: 'user' }, dataMode: 'actual' });
  assert.match(document.querySelector('.wbs-source').textContent, /Salt okunur/);
  assert.equal(editControls(), 0);
  assert.equal(document.querySelectorAll('[data-menu]').length, 0);
});

/* ── Düzenler ve proje değişimi ───────────────────────────────── */

test('üç düzen aynı ağacı gösterir; düzen değişince seçim ve açık dallar korunur', (t) => {
  openStructure(t);
  click(button('Donanım dalını kapat'));
  select('Yazılım');
  const shown = names();
  for (const label of ['Cetvel', 'Odak', 'Çizelge']) {
    click(button(label));
    assert.deepEqual(names(), shown, label);
    assert.equal(activeName(), 'Yazılım', label);
  }
});

test('Odak seçili dalın bütün görevlerini listeler ve görevi açar', (t) => {
  const { calls } = openStructure(t, { layout: 'odak' });
  select('Donanım');
  const detail = document.querySelector('.wbs-panel');
  assert.match(detail.querySelector('h2').textContent, /1\.1 Donanım/);
  assert.equal(detail.querySelectorAll('li').length, 2);
  click(detail.querySelector('li button'));
  assert.equal(calls.at(-1)[0], 'openTask');
  assert.equal(calls.at(-1)[1].id, 'cizim');
});

test('görünüm durumu proje değişince sıfırlanır, aynı projede veri yenilenince korunur', (t) => {
  const page = openStructure(t);
  click(button('Donanım dalını kapat'));
  changeTree(page, [...NODES, { id: 'ek', projectId: 'p1', parentId: 'kok', code: '1.4', name: 'Ek paket', sortOrder: 4 }]);
  assert.equal(names().includes('Kart'), false);
  assert.equal(names().includes('Ek paket'), true);
  const other = { ...PROJECT, id: 'p2' };
  page.state.projects = [other];
  page.state.wbs = NODES.map((node) => ({ ...node, projectId: 'p2' }));
  page.state.tasks = [];
  page.state.workspace = { ...page.state.workspace, selectedProjectId: 'p2', activeProjectId: 'p2', selectedProject: other, projects: [other], wbs: page.state.wbs, tasks: [] };
  page.view.render();
  assert.equal(names().includes('Kart'), true);
});

/* ── Yenileme, odak ve bağlantısı kopuk düğüm ─────────────────── */

const reborn = (wbs = NODES) => wbs.map((node) => ({ ...node }));

test('ilgisiz yenileme sürüklemeyi ve bırakılan yerin onayını kapatmaz; ağaç değişince ikisi de biter', async (t) => {
  const screen = openStructure(t);
  grab('Kart');
  dragEvent('dragover', row('Boş paket'));
  changeTree(screen, reborn());
  dragEvent('drop', row('Boş paket'));
  assert.ok(panel(), 'aynı düğümlerin yeni dizisi sürüklemeyi iptal etmez');
  changeTree(screen, reborn());
  assert.ok(panel(), 'onay da açık kalır');
  changeTree(screen, reborn().map((node) => (node.id === 'surucu' ? { ...node, version: 'yeni' } : node)));
  assert.ok(panel(), 'yerleşimle ilgisi olmayan düğüm onayı kapatmaz');
  changeTree(screen, NODES.map((node) => (node.id === 'bos' ? { ...node, version: 'yeni' } : { ...node })));
  assert.ok(!panel(), 'hedefi değişen onay kapanır');
});

test('panelden seçilen hedef güncel ağaçla kaydedilir', async (t) => {
  const screen = openStructure(t);
  openMenu('Kart');
  pick('Başka dala taşı');
  changeTree(screen, NODES.map((node) => (node.id === 'kablaj' ? { ...node, name: 'Kablo', version: 'yeni' } : node)));
  click(document.querySelector('[aria-label="Yeni üst düğüm"]'));
  click([...document.querySelectorAll('[role="option"]')].find((node) => node.textContent.includes('Boş paket')));
  await act(async () => click(button('Taşı', panel())));
  const intent = screen.calls.at(-1).at(-1);
  assert.equal(intent.nodes.find((node) => node.id === 'kablaj').version, 'yeni', 'ilgisiz yenileme her denemeyi çakıştırmaz');
});

test('yenilemeyle geçersizleşen hedefe taşıma kapanır ve kod önerilmez', (t) => {
  const screen = openStructure(t);
  openMenu('Donanım');
  pick('Başka dala taşı');
  click(document.querySelector('[aria-label="Yeni üst düğüm"]'));
  click([...document.querySelectorAll('[role="option"]')].find((node) => node.textContent.includes('Yazılım')));
  const submit = () => button('Taşı', panel());
  assert.equal(submit().disabled, false);
  changeTree(screen, NODES.map((node) => (node.id === 'yazilim' ? { ...node, parentId: 'donanim', version: 'yeni' } : node)));
  assert.equal(submit().disabled, true);
  assert.doesNotMatch(panel().textContent, /yerine/);
});

test('fareyle katlamadan sonra oklar çalışır; gizlenen seçimin yerini üst düğüm alır', (t) => {
  openStructure(t);
  select('Kart');
  const fold = row('Donanım').querySelector('.plan-fold');
  act(() => fold.focus());
  click(fold);
  assert.ok(document.activeElement === tree(), 'odak ağaçtadır');
  assert.equal(activeName(), 'Donanım');
  key('ArrowDown', tree());
  assert.equal(activeName(), 'Yazılım', 'gezinme ağacın başına sıçramaz');
});

test('kayıt sürerken ağaçta gezilir, ikinci yapı değişikliği başlamaz', async (t) => {
  let finish;
  const { calls } = openStructure(t, { answers: { moveWbsNode: () => new Promise((resolve) => { finish = resolve; }) } });
  select('Kart');
  keyOnTree('ArrowDown', { altKey: true, shiftKey: true });
  key('ArrowUp', tree());
  assert.equal(activeName(), 'Donanım');
  key('F2', tree());
  key('Insert', tree());
  assert.ok(!nameInput());
  assert.equal(calls.length, 1);
  await act(async () => finish({ ok: true }));
});

test('kök düğümün silinemeyişi tek cümleyle yazar', (t) => {
  openStructure(t);
  select('Aviyonik');
  keyOnTree('Delete');
  assert.match(notice(), /^Kök düğüm silinemez\.$/);
});

test('yarım kalan ada F2 ile dönülür; metin korunur', (t) => {
  const screen = openStructure(t);
  click(row('Yazılım').querySelector('.plan-fold'));
  select('Kart');
  keyOnTree('F2');
  enter(nameInput(), 'Korunacak taslak');
  // Başka oturum düğümü kapalı dala taşır; giriş sökülür, metin elde kalır.
  changeTree(screen, NODES.map((node) => (node.id === 'kart' ? { ...node, parentId: 'yazilim', code: '1.2.2', version: 'yeni' } : node)));
  assert.ok(!nameInput());
  keyOnTree('F2');
  assert.ok(document.activeElement === nameInput(), 'odak ad alanındadır');
  assert.equal(nameInput().value, 'Korunacak taslak');
});

test('hata bildirimi, geri alınacak önceki işlemi adıyla yazar', async (t) => {
  let state;
  const answers = { renameWbs: (id, name, intent) => {
    if (id !== 'kart') return { ok: false, error: { message: 'Kablaj adı kaydedilemedi.' } };
    const saved = { ...intent.nodes[0], name, version: 'yeni' };
    changeTree(state, NODES.map((node) => (node.id === id ? saved : node)));
    return { ok: true, confirmed: { ...intent, nodes: [saved] } };
  } };
  state = openStructure(t, { answers });
  select('Kart');
  keyOnTree('F2');
  await type('Ana kart');
  assert.match(notice(), /yeni adı “Ana kart”.*Geri al$/);
  select('Kablaj');
  keyOnTree('F2');
  await type('Kablo');
  assert.match(notice(), /Kablaj adı kaydedilemedi\.Önceki işlem: Düğümün yeni adı “Ana kart”\.Önceki işlemi geri al/);
});

test('belirsiz ekleme sonrasında Enter yalnız ağacı okur ve taslak korunur', async (t) => {
  let okuma = 0;
  const screen = openStructure(t, { answers: {
    addWbsChild: () => ({ ok: false, uncertain: true }),
    reloadData: () => ({ ok: ++okuma > 1 })
  } });
  select('Kart');
  keyOnTree('Insert');
  await type('Lehim');
  await act(async () => nameInput().blur());
  assert.equal(screen.calls.length, 1, 'Odak kaybı ekleme ya da okuma başlatmaz');
  for (const beklenen of [/yenilenemedi/, /yenilendi/]) {
    await act(async () => key('Enter', nameInput()));
    assert.equal(nameInput().value, 'Lehim');
    assert.match(notice(), beklenen);
  }
  assert.deepEqual(screen.calls.map(([ad]) => ad), ['addWbsChild', 'reloadData', 'reloadData']);
});

test('çakışan ekleme aynı taslakla, üst düğümün güncel sürümüyle yeniden denenir', async (t) => {
  const answers = [{ ok: false, error: { code: 'CONFLICT', message: 'Kayıt değişti.' } }, { ok: true }];
  const screen = openStructure(t, { answers: { addWbsChild: () => answers.shift() } });
  select('Kart');
  keyOnTree('Insert');
  await type('Lehim');
  changeTree(screen, NODES.map((node) => (node.id === 'kart' ? { ...node, version: 'yeni' } : node)));
  assert.equal(nameInput().value, 'Lehim');
  await act(async () => key('Enter', nameInput()));
  assert.deepEqual(screen.calls.map((call) => call.at(-1).nodes[0].version), ['s-kart', 'yeni']);
});

test('sıra değişince görünüm kayıttan sonraki satıra kayar', async (t) => {
  const many = [NODES[0], ...Array.from({ length: 300 }, (_, at) => ({ id: `d${at}`, projectId: 'p1', parentId: 'kok', code: `1.${at + 1}`, name: `Düğüm ${at}`, sortOrder: at, version: '1' }))];
  let finish;
  const screen = openStructure(t, { wbs: many, answers: { moveWbsNode: () => new Promise((resolve) => { finish = resolve; }) } });
  const pane = document.querySelector('.wbs-scroll') || tree().parentElement;
  Object.defineProperty(pane, 'clientHeight', { configurable: true, value: 400 });
  select('Düğüm 0');
  keyOnTree('ArrowDown', { altKey: true, shiftKey: true });
  assert.equal(pane.scrollTop, 0);
  changeTree(screen, many.map((node) => (node.id === 'd0' ? { ...node, sortOrder: 999, version: '2' } : node)));
  await act(async () => finish({ ok: true }));
  assert.ok(pane.scrollTop > 5000, `düğümün yeni satırı görünür: ${pane.scrollTop}`);
});
