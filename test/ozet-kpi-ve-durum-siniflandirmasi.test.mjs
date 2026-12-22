import test from 'node:test';
import assert from 'node:assert/strict';

import { CLIENT_STATE, findElement, mountComponent } from './helpers/clientComponentHarness.mjs';
import {
  STATUS_DISTRIBUTION_BUCKETS,
  selectStatusDistribution
} from '../src/features/dashboard/statusDistribution.js';
import { CORE_HYGIENE_CHECK_IDS, selectPlanHygiene } from '../src/features/dashboard/planHealth.js';
import { departmentKey, unitKey } from '../src/domain/organization/organizationHierarchy.js';

const { KpiTaskModal } = await import('../src/features/dashboard/KpiTaskModal.jsx');
const { DashboardView } = await import('../src/features/dashboard/DashboardView.jsx');
const { TaskTablePagination } = await import('../src/features/tasks/TaskTablePagination.jsx');
const { TaskOrganizationFilterControls } = await import('../src/features/tasks/TaskOrganizationFilterControls.jsx');

const REFERENCE_DAY = new Date(2026, 8, 20);

const people = [
  { id: '100', name: 'Aynı Ad', employeeNo: '100', organization: { directorate: 'D1', department: 'M1', unit: 'B1' } },
  { id: '200', name: 'Aynı Ad', employeeNo: '200', organization: { directorate: 'D2', department: 'M2', unit: 'B2' } }
];

const tasks = [
  {
    id: 'a', projectId: 'p1', proje: 'Proje 1', task: 'İlk görev', keyword: 'Teklif',
    sorumlu: ['Aynı Ad'], assigneeIds: ['100'], status: 'todo', priority: 'high',
    plannedStart: '2011-01-05', plannedFinish: '2012-02-06', actualStart: '2013-03-07',
    progress: 37, wbsId: 'w1', deps: ['b'], targetFinish: '2026-09-25'
  },
  {
    id: 'b', projectId: 'p2', proje: 'Proje 2', task: 'İkinci görev', keyword: 'Sözleşme',
    sorumlu: ['Aynı Ad'], assigneeIds: ['200'], status: 'done', priority: 'low',
    plannedStart: '2011-04-05', plannedFinish: '2012-05-06', actualFinish: '2014-06-08',
    progress: 41, wbsId: 'w2', targetFinish: '2026-09-15'
  }
];

const rows = (view) => findElement(view.output, (node) => node.type === 'tbody').props.children;
const column = (view, label) => findElement(view.output, (node) => node.props?.label === label && node.props?.onFilter);
const headerLabels = (view) => findElement(view.output, (node) => node.type === 'thead')
  .props.children.props.children.map((cell) => cell.props.label);

function withModal(run, props = {}) {
  globalThis[CLIENT_STATE] = { selectedTask: null, people };
  const view = mountComponent(KpiTaskModal, {
    title: 'Toplam görev', tasks,
    referenceDay: REFERENCE_DAY, onClose() {}, onOpenTask() {}, ...props
  });
  try { run(view); } finally { view.unmount(); delete globalThis[CLIENT_STATE]; }
}

/* ── 1. Durum sınıflandırması ────────────────────────────────────── */

test('Geciken kovası kanonik sınıflandırmayı kullanır ve kovalar birbirini dışlar', () => {
  const sample = [
    { id: 'dun', status: 'todo', targetFinish: '2026-09-19' },
    { id: 'bugun', status: 'todo', targetFinish: '2026-09-20' },
    { id: 'suren-dun', status: 'in_progress', targetFinish: '2026-09-19' },
    { id: 'biten-gecmis', status: 'done', targetFinish: '2026-01-01' },
    { id: 'terminsiz', status: 'todo' },
    { id: 'suren', status: 'in_progress', targetFinish: '2026-12-01' }
  ];
  const distribution = selectStatusDistribution(sample, REFERENCE_DAY);
  const bucketOf = (id) => distribution.segments
    .find((segment) => segment.items.some((task) => task.id === id))?.id;

  assert.equal(bucketOf('dun'), 'overdue');
  assert.notEqual(bucketOf('bugun'), 'overdue');
  assert.equal(bucketOf('bugun'), 'todo');
  assert.equal(bucketOf('suren-dun'), 'overdue');
  assert.equal(bucketOf('biten-gecmis'), 'done');
  assert.notEqual(bucketOf('terminsiz'), 'overdue');
  assert.equal(bucketOf('suren'), 'in_progress');

  // Bir görev tam olarak BİR kovaya girer ve kovaların toplamı toplam görevdir.
  const seen = distribution.segments.flatMap((segment) => segment.items.map((task) => task.id));
  assert.equal(new Set(seen).size, seen.length);
  assert.equal(distribution.total, sample.length);
  assert.equal(distribution.segments.reduce((sum, segment) => sum + segment.value, 0), sample.length);
  assert.deepEqual(
    distribution.segments.map((segment) => segment.id).sort(),
    STATUS_DISTRIBUTION_BUCKETS.map((bucket) => bucket.id).sort()
  );
});

/* ── 2. KPI penceresi ──────────────────────────────────────── */

test('KPI penceresi sütun süzgeçlerini, Sicil ayrımını ve sayfalamayı korur', () => withModal((view) => {
  // Varsayılan sıralama TERMİN alanına göre eskiden yeniye: 'b' (15 Eylül)
  // 'a'dan (25 Eylül) önce gelir.
  assert.deepEqual(rows(view).map((row) => row.key), ['b', 'a']);

  column(view, 'Etiket').props.onFilter(['Teklif']); view.render();
  assert.deepEqual(rows(view).map((row) => row.key), ['a']);
  column(view, 'Etiket').props.onFilter([]);

  column(view, 'Öncelik').props.onFilter(['low']); view.render();
  assert.deepEqual(rows(view).map((row) => row.key), ['b']);
  column(view, 'Öncelik').props.onFilter([]);

  column(view, 'Termin').props.onFilter({ mode: 'before', to: '2026-09-20' }); view.render();
  assert.deepEqual(rows(view).map((row) => row.key), ['b']);
  column(view, 'Termin').props.onFilter(null);

  column(view, 'Durum').props.onFilter(['done']); view.render();
  assert.deepEqual(rows(view).map((row) => row.key), ['b']);
  column(view, 'Durum').props.onFilter([]);

  column(view, 'Görev').props.onFilter('İLK'); view.render();
  assert.deepEqual(rows(view).map((row) => row.key), ['a']);
  column(view, 'Görev').props.onFilter(''); view.render();

  // Aynı adı taşıyan iki kişi Sicil ile ayrılır; ad eşleşmesi kullanılmaz.
  assert.deepEqual(column(view, 'Sorumlu').props.filterOptions.map((option) => option.value), ['100', '200']);
  column(view, 'Sorumlu').props.onFilter(['200']); view.render();
  assert.deepEqual(rows(view).map((row) => row.key), ['b']);
  column(view, 'Sorumlu').props.onFilter([]); view.render();

  column(view, 'Proje').props.onFilter(['p1']); view.render();
  assert.deepEqual(rows(view).map((row) => row.key), ['a']);
  // Çapraz fasetler korunur: süzülen projede yalnızca o projenin sorumlusu kalır.
  assert.deepEqual(column(view, 'Sorumlu').props.filterOptions.map((option) => option.value), ['100']);

  // Sıralama metin dışı alanlarda da çalışır.
  column(view, 'Proje').props.onFilter([]); view.render();
  column(view, 'Öncelik').props.onSort('asc'); view.render();
  assert.deepEqual(rows(view).map((row) => row.key), ['a', 'b']);
  column(view, 'Öncelik').props.onSort('desc'); view.render();
  assert.deepEqual(rows(view).map((row) => row.key), ['b', 'a']);
}));

test('KPI penceresi kurumsal süzgeci, temizlemeyi ve görev açmayı korur', () => {
  globalThis[CLIENT_STATE] = { selectedTask: null, people };
  let opened = null;
  const view = mountComponent(KpiTaskModal, {
    title: 'Toplam görev', tasks, referenceDay: REFERENCE_DAY,
    onClose() {}, onOpenTask: (task) => { opened = task; }
  });
  try {
    const organization = () => findElement(view.output, (node) => node.type === TaskOrganizationFilterControls).props.organization;
    organization().selectLevel('directorate', 'D1'); view.render();
    organization().selectLevel('department', departmentKey(people[0])); view.render();
    organization().selectLevel('unit', unitKey(people[0])); view.render();
    assert.deepEqual(rows(view).map((row) => row.key), ['a']);

    column(view, 'Görev').props.onFilter('eşleşmeyen'); view.render();
    assert.equal(rows(view).length, 0);
    findElement(view.output, (node) => node.type === 'button'
      && Array.isArray(node.props.children) && node.props.children.includes(' Filtreleri Temizle')).props.onClick();
    view.render();
    assert.equal(rows(view).length, 2);
    assert.equal(organization().selection.directorate, '');

    // Temizleme varsayılan sıralamaya döner: en yakın terminli görev başta.
    findElement(view.output, (node) => node.props?.className === 'detail-task-link').props.onClick();
    assert.equal(opened.id, 'b');
  } finally { view.unmount(); delete globalThis[CLIENT_STATE]; }
});

test('KPI penceresi yüzlük sayfalanır', () => {
  const many = Array.from({ length: 125 }, (_, id) => ({
    id: String(id), task: `Görev ${id}`, proje: 'Proje', projectId: 'p1',
    sorumlu: ['Aynı Ad'], assigneeIds: ['100'], status: 'todo', targetFinish: '2026-12-01'
  }));
  globalThis[CLIENT_STATE] = { selectedTask: null, people };
  const view = mountComponent(KpiTaskModal, {
    title: 'Toplam görev', tasks: many, referenceDay: REFERENCE_DAY, onClose() {}, onOpenTask() {}
  });
  try {
    const pagination = () => findElement(view.output, (node) => node.type === TaskTablePagination);
    assert.equal(pagination().props.pageCount, 2);
    assert.equal(rows(view).length, 100);
    pagination().props.setPage(1); view.render();
    assert.equal(rows(view).length, 25);
  } finally { view.unmount(); delete globalThis[CLIENT_STATE]; }
});

test('KPI penceresi zengin sütunlarını ve etkin tarih açıklamasını korur', () => {
  globalThis[CLIENT_STATE] = { selectedTask: null, people };
  const view = mountComponent(KpiTaskModal, {
    title: 'Toplam görev', tasks, referenceDay: REFERENCE_DAY, onClose() {}, onOpenTask() {}
  });
  try {
    assert.deepEqual(headerLabels(view), ['Görev', 'Proje', 'Etiket', 'Sorumlu', 'Durum', 'Öncelik', 'Başlangıç', 'Bitiş', 'Termin']);
    assert.equal(findElement(view.output, (node) => node.type === TaskTablePagination).props.showDateLegend, true);
    // Gerçekleşen başlangıç planı ezer: etkin tarih davranışı sürer.
    column(view, 'Başlangıç').props.onFilter({ mode: 'range', from: '2013-03-07', to: '2013-03-07' }); view.render();
    assert.deepEqual(rows(view).map((row) => row.key), ['a']);
  } finally { view.unmount(); delete globalThis[CLIENT_STATE]; }
});

/* ── 3. Pano  ──────────────────────────────────────────────── */

const NODE_PROPS = ['children', 'info', 'content', 'summary', 'tip', 'subtitle', 'right', 'title', 'label'];

function dashboardText(node, out = []) {
  if (node == null || typeof node === 'boolean') return out;
  if (typeof node === 'string' || typeof node === 'number') { out.push(String(node)); return out; }
  if (Array.isArray(node)) { for (const item of node) dashboardText(item, out); return out; }
  if (typeof node !== 'object' || !node.props) return out;
  for (const key of NODE_PROPS) if (key in node.props) dashboardText(node.props[key], out);
  return out;
}

function withDashboard(props, run) {
  globalThis[CLIENT_STATE] = {
    workspace: { tasks },
    people,
    actions: {}
  };
  globalThis.document = { addEventListener() {}, removeEventListener() {} };
  const view = mountComponent(DashboardView, { focusPreference: 'projects', onNavigate() {}, ...props });
  try { run(view, dashboardText(view.output).join(' ')); }
  finally { view.unmount(); delete globalThis[CLIENT_STATE]; delete globalThis.document; }
}

test('Özet yönetim kartlarının tamamını korur ve her tarihe tek ad verir', () => withDashboard({}, (_view, text) => {
  for (const expected of [
    'Toplam görev', 'Geciken', 'Plan bütünlüğü', 'Portföy sağlığı', 'RAG', 'Durum dağılımı', 'Gecikme yaşlandırması',
    'Tamamlanma eğilimi', 'gerçekleşen bitiş tarihinde sayılır', 'Ekip iş yükü', 'Yaklaşan teslimler', 'Raporlar'
  ]) {
    assert.ok(text.includes(expected), `Özet "${expected}" içermelidir`);
  }
  // Aynı alan bir kartta "Hedef", diğerinde "Termin" diye anılmaz.
  assert.doesNotMatch(text, /Hedef tarihi|Hedef bitiş/);
}));

test('plan ayrıntıları kapalıyken plan bütünlüğü yalnızca temel alanları denetler', () => {
  withDashboard({ planDetails: false }, (_view, text) => {
    assert.ok(text.includes('Sorumlusuz görev'));
    assert.ok(text.includes('Terminsiz görev'));
    assert.doesNotMatch(text, /Tarihsiz görev|Dağılım ağacına bağlanmamış görev/);
  });
  withDashboard({ planDetails: true }, (_view, text) => {
    assert.match(text, /Tarihsiz görev/);
    assert.match(text, /Dağılım ağacına bağlanmamış görev/);
  });
});

/* ── 4. Plan bütünlüğü kartı ─────────────────────────────────────── */

test('temel denetim kümesi sorumlu ve termini sayar', () => {
  const open = [
    { id: 'x', status: 'todo', assigneeIds: ['100'], targetFinish: '2026-10-01', keyword: '' },
    { id: 'y', status: 'todo', assigneeIds: [], targetFinish: '2026-10-02' },
    { id: 'z', status: 'todo', assigneeIds: ['200'] }
  ];
  const quality = selectPlanHygiene(open, people, CORE_HYGIENE_CHECK_IDS);
  assert.deepEqual(quality.checks.map((check) => check.id), ['assignee', 'targetFinish']);
  assert.deepEqual(quality.checks.map((check) => check.value), [1, 1]);
  assert.equal(quality.openCount, 3);
  // Etiket isteğe bağlıdır: eksik sayılmaz.
  assert.equal(quality.cleanCount, 1);
  // Küme verilmediğinde bütün denetimler çalışır.
  assert.deepEqual(
    selectPlanHygiene(open, people).checks.map((check) => check.id),
    ['assignee', 'targetFinish', 'schedule', 'wbs']
  );
});
