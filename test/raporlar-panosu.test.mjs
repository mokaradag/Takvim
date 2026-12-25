import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { click, mountDom } from './helpers/clientDomHarness.mjs';
import { filterState } from './helpers/columnFilterFixtures.mjs';
import { READY_LAYOUTS } from '../src/features/dashboard/widgetCatalog.js';
import { HOME_CATALOG } from '../src/features/dashboard/homeLayout.js';
import { planStanding, weeklyDeliveries } from '../src/features/dashboard/homeMetrics.js';
import { REPORT_CATALOG, REPORT_PAGES } from '../src/features/reports/reportCatalog.js';
import {
  completionCurve, cumulativeFlow, deliveryDelays, labelTotals, monthlyMeasures, periodMeasures, projectScorecard, rateOf,
  reportHeadline, riskByState, weeklyAverage
} from '../src/features/reports/reportMetrics.js';

const { ReportsView } = await import('../src/features/reports/ReportsView.jsx');
const { REPORT_VIEWS } = await import('../src/features/reports/reportViews.jsx');
const { HomeProvider } = await import('../src/features/dashboard/widgets/parts.jsx');
const { TaskOrganizationFilterProvider } = await import('../src/features/tasks/TaskOrganizationFilterContext.jsx');

const TODAY = new Date(2026, 8, 20);
const work = (id, fields = {}) => ({ id, task: id, projectId: 'p1', proje: 'Bir', status: 'todo', priority: 'medium', deps: [], ...fields });
const done = (id, fields = {}) => work(id, { status: 'done', ...fields });

/* ── Katalog ────────────────────────────────────────────────── */

test('dört rapor sayfası hazır gelir; her sayfa kendi seçimini ayrı saklar', () => {
  assert.deepEqual(REPORT_PAGES.map((page) => page.label), ['Genel', 'Teslim', 'Risk', 'Projeler']);
  for (const { id } of REPORT_PAGES) {
    for (const { id: ready } of READY_LAYOUTS) assert.ok(REPORT_CATALOG.readyLayout(id, ready).length > 0, `${id}: ${ready}`);
    assert.equal(REPORT_CATALOG.matchReadyLayout(REPORT_CATALOG.layoutFor('', id), id), 'standard');
  }
  const trimmed = REPORT_CATALOG.layoutFor('', 'risk').slice(1);
  const stored = REPORT_CATALOG.storeLayout('', 'risk', trimmed);
  assert.deepEqual(REPORT_CATALOG.layoutFor(stored, 'risk'), trimmed);
  assert.equal(REPORT_CATALOG.matchReadyLayout(REPORT_CATALOG.layoutFor(stored, 'overview'), 'overview'), 'standard');
});

test('katalogdaki her rapor bileşeninin çizimi, sorusu ve bulgusu vardır', () => {
  assert.deepEqual(Object.keys(REPORT_VIEWS).sort(), REPORT_CATALOG.widgets.map((item) => item.id).sort());
  for (const item of REPORT_CATALOG.widgets) {
    assert.ok(item.question.endsWith('?'), item.id);
    assert.equal(typeof REPORT_VIEWS[item.id].select, 'function', item.id);
  }
  assert.notEqual(REPORT_CATALOG, HOME_CATALOG);
});

/* ── Bilinmeyen değer ───────────────────────────────────────── */

test('paydası olmayan oran ve ortalama sıfır değil, hesaplanamaz döner', () => {
  assert.equal(rateOf(0, 0), null);
  assert.equal(rateOf(0, 4), 0);
  const measures = periodMeasures([work('açık', { targetFinish: '2026-10-01' })], TODAY);
  assert.equal(measures.completion.rate, 0, 'görev var, tamamlanan yok: sıfır gerçek değerdir');
  assert.equal(measures.onTime.rate, null);
  assert.equal(measures.cycle.average, null);
  assert.equal(periodMeasures([], TODAY).completion.rate, null);
  assert.deepEqual(monthlyMeasures([], TODAY, 2).map(({ onTime, cycle }) => [onTime, cycle]), [[null, null], [null, null]]);
});

test('aylık ölçüler işi bittiği aya yazar; yıl dönümü, pencere dışı ve gelecek ay karışmaz', () => {
  const rows = monthlyMeasures([
    done('önceki yıl', { actualStart: '2025-12-29', actualFinish: '2025-12-31', targetFinish: '2025-12-31' }),
    done('ay başı', { actualStart: '2026-01-01', actualFinish: '2026-01-01', targetFinish: '2025-12-31' }),
    done('ay sonu', { actualStart: '2026-01-27', actualFinish: '2026-01-31', targetFinish: '2026-01-31' }),
    done('pencere dışı', { actualStart: '2025-01-05', actualFinish: '2025-01-09', targetFinish: '2025-01-01' }),
    done('gelecek ay', { actualStart: '2026-01-20', actualFinish: '2026-02-01', targetFinish: '2026-01-31' })
  ], new Date(2026, 0, 31), 3);
  assert.deepEqual(rows.map(({ month, onTime, cycle }) => [month.getFullYear(), month.getMonth() + 1, onTime, cycle]), [
    [2025, 11, null, null], [2025, 12, 100, 3], [2026, 1, 50, 3]
  ]);
});

test('teslim gecikmesi gerçekleşen bitişten ölçülür; tarihi bilinmeyen teslim sayılmaz', () => {
  const rows = deliveryDelays([
    done('zamanında', { targetFinish: '2026-09-10', actualFinish: '2026-09-10' }),
    done('erken', { targetFinish: '2026-09-10', actualFinish: '2026-09-01' }),
    done('geç', { targetFinish: '2026-09-10', actualFinish: '2026-09-13' }),
    done('bitişsiz', { targetFinish: '2026-09-10', plannedFinish: '2026-09-09' }),
    done('terminsiz', { actualFinish: '2026-09-13' }),
    work('açık', { targetFinish: '2026-09-01' })
  ]);
  assert.deepEqual(rows.map(({ task, days }) => [task.id, days]), [['zamanında', 0], ['erken', 0], ['geç', 3]]);
});

test('çevrim süresi gerçekleşen başlangıç ve bitişten hesaplanır; planlanan süre kullanılmaz', () => {
  const { cycle } = periodMeasures([
    done('üç', { actualStart: '2026-09-01', actualFinish: '2026-09-03', plannedStart: '2026-01-01', plannedFinish: '2026-06-01' }),
    done('beş', { actualStart: '2026-09-01', actualFinish: '2026-09-05' }),
    done('başlangıçsız', { actualFinish: '2026-09-05', plannedStart: '2026-09-01' }),
    done('ters', { actualStart: '2026-09-09', actualFinish: '2026-09-05' })
  ], TODAY);
  assert.deepEqual([cycle.average, cycle.shortest, cycle.longest], [4, 3, 5]);
  assert.deepEqual(cycle.items.map((task) => task.id), ['beş', 'üç']);
  assert.equal(cycle.excluded, 2, 'ortalamaya girmeyen iş gizlenmez, sayısı bildirilir');
});

/* ── Plan karşılaştırması ───────────────────────────────────── */

test('bitiş tarihi girilmemiş ya da ileri tarihli tamamlanan iş geride sayılmaz, ayrıca bildirilir', () => {
  const standing = planStanding([
    done('tarihli', { plannedFinish: '2026-09-10', actualFinish: '2026-09-10' }),
    done('tarihsiz', { plannedFinish: '2026-09-12' }),
    done('ileri tarihli', { plannedFinish: '2026-09-12', actualFinish: '2026-09-21' }),
    work('geciken', { plannedFinish: '2026-09-15' }),
    work('gelecek', { plannedFinish: '2026-10-15' }),
    work('plansız')
  ], TODAY);
  assert.deepEqual(standing, { total: 5, due: 4, done: 3, gap: -1, offCurve: 2, unplanned: 1 });
});

test('sayfa başlığı planın yerini söyler; plan yoksa oran uydurmaz', () => {
  const planned = [
    done('a', { plannedFinish: '2026-09-10', actualFinish: '2026-09-10' }),
    work('b', { plannedFinish: '2026-09-15' }),
    work('c', { plannedFinish: '2026-10-15' }),
    work('d', { plannedFinish: '2026-10-20' })
  ];
  assert.equal(reportHeadline(planned, TODAY), 'Plan %50, gerçekleşen %25: 1 iş geride.');
  assert.equal(reportHeadline([planned[0], planned[2]], TODAY), 'Plan %50, gerçekleşen %50: plan tutuyor.');
  assert.equal(reportHeadline([work('plansız')], TODAY), 'Planlanan bitiş tarihi olan görev yok.');
  assert.equal(reportHeadline([], TODAY), 'Bu kapsamda görev yok.');
});

/* ── Eğri, akış ve kırılımlar ───────────────────────────────── */

test('tamamlanma eğrisi birikimlidir ve bitiş tarihi bilinmeyen işi güne yazmaz', () => {
  const { points, finished } = completionCurve([
    done('eski', { actualFinish: '2026-01-05' }),
    done('ilk gün', { actualFinish: '2026-09-18' }),
    done('dün', { actualFinish: '2026-09-19' }),
    done('ileri tarihli', { actualFinish: '2026-09-21' }),
    done('tarihsiz', { plannedFinish: '2026-09-18' })
  ], TODAY, 3);
  assert.deepEqual(points.map((day) => day.done), [2, 3, 3]);
  assert.equal(finished, 2, 'pencerenin ilk gününde biten iş de o günlerin işidir');
});

test('haftada birden az biten iş ortalamada sıfıra yuvarlanmaz', () => {
  const weeks = weeklyDeliveries([done('a', { actualFinish: '2026-09-02' }), done('b', { actualFinish: '2026-09-09' }), done('c', { actualFinish: '2026-09-16' })], TODAY);
  assert.equal(weeklyAverage(weeks), 0.3);
});

test('birikimli akış, yerleştiremediği işi "sürüyor" saymaz', () => {
  const { days, excluded } = cumulativeFlow([
    done('bitti', { plannedStart: '2026-09-01', actualFinish: '2026-09-19' }),
    work('sürüyor', { status: 'in_progress', plannedStart: '2026-09-19' }),
    work('bekliyor', { plannedStart: '2026-09-20' }),
    done('bitişsiz', { plannedStart: '2026-09-01' }),
    work('başlangıçsız')
  ], TODAY, 3);
  assert.equal(excluded, 2);
  assert.deepEqual(days.map(({ done: finished, progress, todo }) => [finished, progress, todo]), [[0, 1, 0], [1, 1, 0], [1, 1, 1]]);
});

test('risk tablosu açık işleri öncelik ve durumla kesiştirir; tamamlanan iş girmez', () => {
  const rows = riskByState([
    work('kritik-geciken', { priority: 'critical', targetFinish: '2026-09-01' }),
    work('kritik-süren', { priority: 'critical', status: 'in_progress', targetFinish: '2026-10-01' }),
    done('kritik-biten', { priority: 'critical', targetFinish: '2026-09-01', actualFinish: '2026-09-01' })
  ], TODAY);
  assert.equal(rows[0].priority.id, 'critical');
  assert.deepEqual(rows[0].cells.map(({ band, items }) => [band.id, items.length]), [['todo', 0], ['in_progress', 1], ['overdue', 1]]);
  assert.equal(rows.flatMap((row) => row.cells).reduce((sum, cell) => sum + cell.items.length, 0), 2);
});

test('etiket dağılımı etiketsiz işi gizlemez ve en çok açık işi öne alır', () => {
  const rows = labelTotals([
    work('a', { keyword: 'Test' }), work('b', { keyword: 'Test' }), done('c', { keyword: 'Belge' }), work('d')
  ], TODAY);
  assert.deepEqual(rows.map(({ label, open }) => [label, open]), [['Test', 2], ['Etiketsiz', 1], ['Belge', 0]]);
});

test('proje karnesi ölçülemeyen değeri boş bırakır', () => {
  const [row] = projectScorecard([work('a', { plannedFinish: '2026-10-01', targetFinish: '2026-10-01' })], TODAY);
  assert.equal(row.onTime, null);
  assert.equal(row.cycle, null);
  assert.equal(row.delivered, 0);
});

/* ── Sayfa ──────────────────────────────────────────────────── */

const people = [{ id: '100', name: 'Ayşe', employeeNo: '100' }];
const TASKS = [
  done('Biten', { plannedStart: '2026-09-01', plannedFinish: '2026-09-10', targetFinish: '2026-09-10', actualStart: '2026-09-01', actualFinish: '2026-09-12' }),
  done('Tarihsiz biten', { plannedStart: '2026-09-01', plannedFinish: '2026-09-10', targetFinish: '2026-09-10' }),
  work('Açık', { plannedStart: '2026-09-01', plannedFinish: '2026-10-10', targetFinish: '2026-10-10' })
];

function withReports(tasks, run, props = {}) {
  const Screen = (screenProps) => createElement(TaskOrganizationFilterProvider, null, createElement(ReportsView, screenProps));
  const view = mountDom(Screen, { onNavigate() {}, onLayoutChange() {}, onWidgetStyleChange() {}, ...props }, { ...filterState(tasks), people });
  try { return run(view); } finally { view.unmount(); }
}

test('Raporlar iki sekme ve dört sayfa sunar; Yönetici Raporu burada yer almaz', () => withReports(TASKS, (view) => {
  assert.deepEqual([...view.host.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent), ['Çözümleme', 'Görev Hareketleri']);
  assert.deepEqual([...view.host.querySelectorAll('[aria-label="Rapor sayfası"] button')].map((button) => button.textContent), ['Genel', 'Teslim', 'Risk', 'Projeler']);
  assert.doesNotMatch(view.host.textContent, /Yönetici Raporu/);
}));

test('ölçüme girmeyen işler sayfanın başında yazılır ve listesi açılır', () => withReports(TASKS, (view) => {
  const link = view.host.querySelector('.board-head .link-button');
  assert.equal(link.textContent, '1 tamamlanan görevin bitiş tarihi yok');
  click(link);
  const dialog = document.querySelector('[role="dialog"]');
  assert.ok(dialog.textContent.includes('Tarihsiz biten'));
  assert.equal(dialog.textContent.includes('Açık'), false);
}));

test('teslim edilmiş iş yokken ölçüler %0 değil, tire gösterir', () => withReports([TASKS[2]], (view) => {
  const cards = [...view.host.querySelectorAll('.is-measures .number-card')].map((card) => card.textContent);
  assert.match(cards.find((text) => text.startsWith('Zamanında teslim')), /—/);
  assert.match(cards.find((text) => text.startsWith('Ortalama çevrim süresi')), /—/);
}));

test('gecikme yaşı boş aralığa sütun çizmez; geciken iş yoksa sıfır yerine bunu yazar', () => {
  const { View, select } = REPORT_VIEWS.aging;
  const Screen = ({ tasks }) => createElement(HomeProvider, { value: { today: TODAY, openDetail() {} } }, createElement(View, { model: select({ tasks, today: TODAY }) }));
  const draw = (tasks) => mountDom(Screen, { tasks }, { ...filterState(tasks), people });
  const calm = draw([TASKS[2]]);
  try {
    assert.equal(calm.host.textContent, 'Termini geçmiş açık iş yok.');
    assert.equal(calm.host.querySelector('.viz-columns'), null);
  } finally { calm.unmount(); }
  const late = draw([work('Geciken', { targetFinish: '2026-09-17' })]);
  try {
    assert.deepEqual([...late.host.querySelectorAll('.viz-columns b')].map((value) => value.textContent), ['1', '0', '0', '0']);
    assert.deepEqual([...late.host.querySelectorAll('.viz-column-track')].map((track) => track.childElementCount), [1, 0, 0, 0]);
  } finally { late.unmount(); }
});
