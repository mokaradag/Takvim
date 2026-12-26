import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { mountDom } from './helpers/clientDomHarness.mjs';
import { selectPlanHygiene } from '../src/features/dashboard/planHealth.js';
import {
  cycleTimes, deliveryDelays, labelTotals, monthlyMeasures, periodMeasures, projectScorecard, reportHeadline, riskByState
} from '../src/features/reports/reportMetrics.js';

const { REPORT_VIEWS } = await import('../src/features/reports/reportViews.jsx');
const { CurveChart } = await import('../src/features/dashboard/widgets/charts.jsx');
const { HomeProvider } = await import('../src/features/dashboard/widgets/parts.jsx');

const TODAY = new Date(2026, 8, 20);
const work = (id, fields = {}) => ({
  id,
  task: id,
  projectId: 'p1',
  proje: 'Alfa',
  status: 'todo',
  priority: 'medium',
  deps: [],
  ...fields
});
const done = (id, fields = {}) => work(id, { status: 'done', ...fields });

test('boş kapsamda tamamlama oranı sıfır değil hesaplanamaz olarak bildirilir', () => {
  const measures = periodMeasures([], TODAY);
  assert.equal(measures.completion.rate, null);
  assert.equal(measures.onTime.rate, null);
  assert.equal(measures.cycle.average, null);

  const statusModel = REPORT_VIEWS.status.select({ tasks: [], today: TODAY });
  const finding = REPORT_VIEWS.status.finding(statusModel);
  assert.match(finding, /—/);
  assert.doesNotMatch(finding, /%0/);
});

test('zamanında teslim ölçüsü ayrıntı listesinde gecikenleri değil zamanında bitenleri açar', () => {
  const onTimeTask = done('zamaninda', { targetFinish: '2026-09-18', actualFinish: '2026-09-17' });
  const lateTask = done('geciken', { targetFinish: '2026-09-10', actualFinish: '2026-09-15' });
  const measures = periodMeasures([onTimeTask, lateTask], TODAY);

  assert.equal(measures.onTime.rate, 50);
  assert.deepEqual(measures.onTime.items.map((item) => item.id), ['zamaninda']);
  assert.deepEqual(measures.onTime.late.map((item) => item.id), ['geciken']);
});

test('ileri tarihli gerçekleşen bitişler aylık ölçü serisine alınmaz', () => {
  const pastDone = done('gecmis', { actualStart: '2026-09-01', actualFinish: '2026-09-10', targetFinish: '2026-09-12' });
  const futureDone = done('ileri', { actualStart: '2026-09-15', actualFinish: '2026-09-28', targetFinish: '2026-09-20' });
  const shared = {
    delays: deliveryDelays([pastDone, futureDone]),
    cycles: cycleTimes([pastDone, futureDone])
  };
  const months = monthlyMeasures([pastDone, futureDone], TODAY, 6, shared);
  const currentMonth = months.at(-1);

  assert.equal(currentMonth.onTime, 100);
  assert.equal(currentMonth.cycle, 10);
});

test('plansız tamamlanan işler proje karnesinde planlı gecikmeyi örtmez ve tarih yoksa fark hesaplanmaz', () => {
  const tasks = [
    work('planli-geciken', { projectId: 'p1', proje: 'Alfa', plannedFinish: '2026-09-10', targetFinish: '2026-09-10' }),
    done('plansiz-tamam', { projectId: 'p1', proje: 'Alfa' }),
    done('tarihsiz-proje', { projectId: 'p2', proje: 'Beta' })
  ];
  const rows = projectScorecard(tasks, TODAY, [
    { id: 'p1', name: 'Alfa', accessLevel: 'FULL' },
    { id: 'p2', name: 'Beta', accessLevel: 'FULL' }
  ]);
  const alfa = rows.find((row) => row.id === 'p1');
  const beta = rows.find((row) => row.id === 'p2');

  assert.equal(alfa.gap, -1);
  assert.equal(beta.gap, null);
});

test('kısmi erişimli projeler sağlıklı veya planında ilan edilmez; boş portföy ayrıca bildirilir', () => {
  const emptyFinding = REPORT_VIEWS.scorecard.finding({ rows: [] });
  assert.match(emptyFinding, /Bu kapsamda proje yok/);
  assert.doesNotMatch(emptyFinding, /planında/);

  const partialTasks = [
    done('k1', { projectId: 'kismi', proje: 'Kısmi Proje', plannedFinish: '2026-09-10', actualFinish: '2026-09-09' })
  ];
  const projects = [{ id: 'kismi', name: 'Kısmi Proje', accessLevel: 'PARTIAL', schedulingCapability: 'SUPPRESSED_PARTIAL' }];

  const scorecardModel = REPORT_VIEWS.scorecard.select({ tasks: partialTasks, today: TODAY, projects });
  assert.equal(scorecardModel.rows[0].partial, true);
  assert.match(REPORT_VIEWS.scorecard.finding(scorecardModel), /kısmi erişim/i);
  assert.doesNotMatch(REPORT_VIEWS.scorecard.finding(scorecardModel), /Bütün projeler planında/);

  const attentionModel = REPORT_VIEWS.attention.select({ tasks: partialTasks, today: TODAY, projects });
  assert.match(REPORT_VIEWS.attention.finding(attentionModel), /kısmi erişim/i);

  const healthModel = REPORT_VIEWS.health.select({ tasks: partialTasks, today: TODAY, projects });
  assert.match(REPORT_VIEWS.health.finding(healthModel), /kısmi erişim/i);
});

test('ilgi isteyen projeler geciken görev sayısına değil geciken payına göre sıralanır', () => {
  const tasks = [
    work('a1', { projectId: 'a', proje: 'Büyük', targetFinish: '2026-09-10' }),
    work('a2', { projectId: 'a', proje: 'Büyük', targetFinish: '2026-09-10' }),
    ...Array.from({ length: 8 }, (_, index) => work(`a-ok-${index}`, { projectId: 'a', proje: 'Büyük', targetFinish: '2026-09-29' })),
    work('b1', { projectId: 'b', proje: 'Küçük', targetFinish: '2026-09-10' }),
    work('b2', { projectId: 'b', proje: 'Küçük', targetFinish: '2026-09-29' })
  ];
  const { rows } = REPORT_VIEWS.attention.select({ tasks, today: TODAY, projects: [] });
  assert.deepEqual(rows.map((row) => row.id), ['b', 'a']);
});

test('gizli sorumlular sorumsuz görev sayılmaz ve kişi/birim kırılımında ölçülemez olarak bildirilir', () => {
  const hiddenAssigned = work('gizli', { assigneeCount: 2, assigneeIds: [], sorumlu: [] });
  const hygiene = selectPlanHygiene([hiddenAssigned], []);
  assert.equal(hygiene.checks.find((item) => item.id === 'assignee').value, 0);

  const workloadModel = REPORT_VIEWS.workload.select({ tasks: [hiddenAssigned], people: [], today: TODAY });
  assert.equal(workloadModel.hiddenAssignedCount, 1);
  assert.match(REPORT_VIEWS.workload.finding(workloadModel), /ölçülemiyor/i);

  const unitsModel = REPORT_VIEWS.units.select({ tasks: [hiddenAssigned], people: [], today: TODAY });
  assert.equal(unitsModel.hiddenAssignedCount, 1);
  assert.match(REPORT_VIEWS.units.finding(unitsModel), /ölçülemiyor/i);
});

test('kısmi erişimli projelerde kritik yol ve bağımlılık ağı sıfır risk ilan etmez', () => {
  const partialTask = work('k1', { projectId: 'p-kismi', proje: 'Kısmi', status: 'in_progress' });
  const projects = [{ id: 'p-kismi', name: 'Kısmi', accessLevel: 'PARTIAL', schedulingCapability: 'SUPPRESSED_PARTIAL' }];

  const criticalModel = REPORT_VIEWS.critical.select({ tasks: [partialTask], schedule: { tasks: {} }, historyMissing: false, projects });
  assert.match(REPORT_VIEWS.critical.finding(criticalModel), /bu yetkiyle değerlendirilemiyor/i);

  const depsModel = REPORT_VIEWS.dependencies.select({
    tasks: [partialTask],
    workspaceTasks: [partialTask],
    today: TODAY,
    projects,
    calendars: []
  });
  assert.equal(depsModel.allSuppressed, true);
  assert.match(REPORT_VIEWS.dependencies.finding(depsModel), /bu yetkiyle değerlendirilemiyor/i);
});

test('boş gecikme yaşlandırma payı sıfır değil tire döner ve gerçek Etiketsiz etiketi boş etiketle çakışmaz', () => {
  const agingModel = REPORT_VIEWS.aging.select({ tasks: [], today: TODAY });
  const table = REPORT_VIEWS.aging.table(agingModel);
  const shareCol = table.columns.find((col) => col.key === 'share');
  assert.equal(shareCol.render(table.rows[0]), '—');

  const labels = labelTotals([work('bos', { keyword: '' }), work('gercek', { keyword: 'Etiketsiz' })], TODAY);
  assert.equal(labels.length, 2);
  assert.notEqual(labels[0].label, labels[1].label);
});

test('risk matrisi tek geçişte açık görevleri öncelik ve duruma doğru sınıflandırır', () => {
  const tasks = [
    work('k1', { priority: 'critical', targetFinish: '2026-09-10' }),
    work('n1', { priority: 'medium', status: 'in_progress', targetFinish: '2026-09-29' }),
    done('b1', { priority: 'critical', actualFinish: '2026-09-15' })
  ];
  const rows = riskByState(tasks, TODAY);
  const criticalRow = rows.find((row) => row.priority.id === 'critical');
  const overdueCell = criticalRow.cells.find((cell) => cell.band.id === 'overdue');
  assert.deepEqual(overdueCell.items.map((item) => item.id), ['k1']);
});

test('uzun tarih aralıklı plan eğrisi ay ekseni etiketlerini görünür etiket sayısıyla orantılı kurar', async (t) => {
  const previous = globalThis.ResizeObserver;
  t.after(() => {
    if (previous) globalThis.ResizeObserver = previous;
    else delete globalThis.ResizeObserver;
  });
  globalThis.ResizeObserver = class {
    constructor(cb) { this.cb = cb; }
    observe(node) {
      Object.defineProperty(node, 'clientWidth', { configurable: true, value: 480 });
      Object.defineProperty(node, 'clientHeight', { configurable: true, value: 220 });
      this.cb();
    }
    disconnect() {}
  };

  const farCurve = {
    start: new Date(2026, 0, 1),
    end: new Date(9999, 11, 31),
    span: 2912475,
    todayOffset: 262,
    plannedTotal: 2,
    points: [
      { offset: 0, date: new Date(2026, 0, 1), planned: 1, actual: 0 },
      { offset: 262, date: TODAY, planned: 1, actual: 1 },
      { offset: 2912475, date: new Date(9999, 11, 31), planned: 2, actual: null }
    ]
  };

  const startedAt = performance.now();
  const Harness = () => createElement(
    HomeProvider,
    { value: { today: TODAY, openTask: () => {}, openDetail: () => {} } },
    createElement(CurveChart, { model: { curve: farCurve, standing: { gap: 0, offCurve: 0, unplanned: 0 }, now: farCurve.points[1] } })
  );
  const { host, unmount } = mountDom(Harness);
  const elapsedMs = performance.now() - startedAt;
  const labels = host.querySelectorAll('svg text');
  assert.ok(labels.length > 0 && labels.length < 30, `etiket sayısı sınırlı kalmalıdır (${labels.length})`);
  assert.ok(elapsedMs < 500, `uzak tarihli eksen çizimi hızlı bitmelidir (${elapsedMs.toFixed(1)} ms)`);
  unmount();
});

test('veri gününden sonraki teslim dönem, karne ve gecikme listesinde gerçekleşmiş sayılmaz', () => {
  const tasks = [done('ileri', { actualStart: '2026-09-10', actualFinish: '2026-09-28', targetFinish: '2026-09-12' })];
  const { measures } = REPORT_VIEWS.measures.select({ tasks, today: TODAY });
  assert.equal(measures.onTime.rate, null);
  assert.equal(measures.cycle.average, null);
  assert.equal(measures.cycle.excluded, 1);
  assert.equal(projectScorecard(tasks, TODAY)[0].delivered, 0);
  assert.deepEqual(REPORT_VIEWS.slipped.select({ tasks, today: TODAY }).rows, []);
});

test('plan karşılaştırması eksik, kısmi ve geride olan projeleri birlikte açıklar', () => {
  const tasks = [work('geç', { plannedFinish: '2026-09-01' }), done('plansız', { plannedFinish: null, targetFinish: null }),
    work('tarihsiz', { projectId: 'b', plannedFinish: null, targetFinish: null }), work('kısmi', { projectId: 'c' })];
  for (const view of [REPORT_VIEWS.health, REPORT_VIEWS.scorecard]) {
    const label = view.finding(view.select({ tasks, today: TODAY, projects: [{ id: 'c', accessLevel: 'PARTIAL' }] }));
    assert.match(label, /gerisinde/);
    assert.match(label, /karşılaştırılamıyor/);
    assert.match(label, /kısmi erişim/);
  }
});

test('kısmi ağ hariç tutulur, bolluğu bilinmeyen tam erişimli iş sıfır kritik diye yorumlanmaz', () => {
  const tasks = [work('a'), work('b', { projectId: 'b' }), work('c', { projectId: 'c', deps: ['d'] }), work('d', { projectId: 'c' })];
  const home = { tasks, today: TODAY, workspaceTasks: tasks, projects: [{ id: 'c', accessLevel: 'PARTIAL' }],
    schedule: { tasks: { a: { totalFloatDays: 8 } } } };
  const model = REPORT_VIEWS.critical.select(home);
  assert.equal(model.missingCount, 1);
  assert.match(REPORT_VIEWS.critical.finding(model), /hesaplanamadı/);
  assert.equal(REPORT_VIEWS.dependencies.select(home).risks.length, 0);
});

test('boş etiketin iki yedek adı da kullanılmış olsa bile ayrı bir etiketi olur', () => {
  const labels = labelTotals(['', 'Etiketsiz', 'Etiket belirtilmemiş', 'Etiket belirtilmemiş (2)'].map((keyword, i) => work(i, { keyword })), TODAY);
  assert.equal(new Set(labels.map((row) => row.label)).size, 4);
});

test('takvimde bulunmayan tarih zamanında teslim veya çevrim üretmez', () => {
  const tasks = [done('eksik', { actualFinish: '2026-09-10', targetFinish: 'bozuk', actualStart: '2026-02-30' })];
  assert.equal(periodMeasures(tasks, TODAY).onTime.rate, null);
  assert.equal(periodMeasures(tasks, TODAY).cycle.average, null);
});

test('karne ve ilgi sırası yalnız aynı plan kümesiyle karşılaştırır, kısmi görünüm başarı sayılmaz', () => {
  const tasks = [work('bugün', { targetFinish: '2026-09-20' }), done('tarihsiz'),
    done('kısmi', { projectId: 'k', targetFinish: '2026-09-25' })];
  const projects = [{ id: 'k', accessLevel: 'PARTIAL' }];
  const home = { tasks, projects, today: TODAY };
  for (const view of [REPORT_VIEWS.scorecard, REPORT_VIEWS.attention]) {
    const { rows } = view.select(home);
    const full = rows.find((row) => row.id === 'p1');
    assert.deepEqual([full.progress, full.expected, full.gap], [0, 100, -1]);
    assert.equal(rows.find((row) => row.id === 'k').gap, null);
  }
  assert.equal(REPORT_VIEWS.attention.select(home).rows[0].id, 'p1');
  assert.match(reportHeadline(tasks, TODAY, projects), /Kısmi/);
  assert.match(reportHeadline(tasks, TODAY, [], true), /eksik/);
  assert.equal(projectScorecard([tasks[1]], TODAY)[0].progress, null);
});

test('ileri tarih eksik tarihten ayrılır ve uzun çevrim geçmişi çağrı sınırına takılmaz', () => {
  const future = done('sonra', { actualFinish: '2026-09-21' });
  assert.equal(periodMeasures([future, done('eksik')], TODAY).future, 1);
  const task = done('ölçülen');
  const cycles = Array(140000).fill({ task, days: 4 });
  cycles[0] = { task, days: 1 };
  const { cycle } = periodMeasures(Array(cycles.length).fill(task), TODAY, { cycles, delays: [] });
  assert.deepEqual([cycle.shortest, cycle.longest, cycle.items.length], [1, 4, cycles.length]);
});

test('birim paydasında boşta olan ekip üyesi kalır, eğik çizgili kurumsal yollar ayrılır', () => {
  const member = (id, directorate, department) => ({ id, name: id, organization: { directorate, department, unit: 'Ofis' } });
  const people = [member('a', 'X / Y', 'Z'), member('b', 'X / Y', 'Z'), member('c', 'X', 'Y / Z'), member('d', 'X', 'Y / Z')];
  const tasks = [work('iş', { assigneeIds: ['a', 'c'], sorumlu: ['a', 'c'] })];
  const { rows } = REPORT_VIEWS.units.select({ tasks, people, today: TODAY, focus: 'team', teamIds: new Set(['a', 'b', 'c']) });
  assert.deepEqual(rows.map((row) => row.people).sort(), [1, 2]);
  assert.equal(new Set(rows.map((row) => row.name)).size, 2);
});

test('kapsam dışındaki kısmi öncül eksik ağı geçersiz bağ olarak göstermez', () => {
  const task = work('iş', { deps: ['öncül'] });
  const projects = [{ id: 'k', accessLevel: 'PARTIAL' }];
  const model = REPORT_VIEWS.dependencies.select({ tasks: [task], today: TODAY, projects,
    workspaceTasks: [task, work('öncül', { projectId: 'k' })] });
  assert.equal(model.incomplete, 1);
  assert.match(REPORT_VIEWS.dependencies.finding(model), /değerlendirilemiyor/);
});

test('akış gerçekleşen başlangıcı gözetir, ileri bitişi ve takvimde olmayan günü saymaz', () => {
  const tasks = [done('geç başladı', { plannedStart: '2026-09-07', actualStart: '2026-09-18', actualFinish: '2026-09-19' }),
    done('ileri', { plannedStart: '2026-09-12', actualFinish: '2026-09-21' }),
    done('geçersiz', { plannedStart: '2026-02-01', actualFinish: '2026-02-30' })];
  const { flow } = REPORT_VIEWS.flow.select({ tasks, today: TODAY });
  assert.equal(flow.excluded, 2);
  assert.deepEqual(flow.days.slice(-4).map((day) => [day.todo, day.progress, day.done]), [[1, 0, 0], [0, 1, 0], [0, 0, 1], [0, 0, 1]]);
  assert.equal(REPORT_VIEWS.completions.select({ tasks, today: TODAY }).points.at(-1).done, 1);
  assert.deepEqual(REPORT_VIEWS.flow.table(REPORT_VIEWS.flow.select({ tasks: tasks.slice(1), today: TODAY })).rows, []);
});

test('geçmiş eksikse plan hükmü verilmez, başka projenin öncülü risk oluşturmaz', () => {
  const task = work('ardıl', { plannedFinish: '2026-09-01', deps: ['eski'] });
  const home = { tasks: [task], workspaceTasks: [task], projects: [], today: TODAY, historyMissing: true, missingProjects: new Set(['p1']) };
  const score = REPORT_VIEWS.scorecard.select(home);
  assert.equal(score.rows[0].gap, null);
  assert.match(REPORT_VIEWS.scorecard.finding(score), /Geçmiş eksik/);
  assert.equal(REPORT_VIEWS.dependencies.select(home).incomplete, 0);
  const other = work('eski', { projectId: 'p2' });
  const model = REPORT_VIEWS.dependencies.select({ ...home, workspaceTasks: [task, other] });
  assert.equal(model.incomplete, 1);
  assert.deepEqual(model.risks, []);
});

test('boş kapsam ve karşılaştırılamayan teslim sıfır seri veya başarı sayılmaz', () => {
  for (const view of [REPORT_VIEWS.trend, REPORT_VIEWS.completions]) {
    const model = view.select({ tasks: [], today: TODAY });
    assert.deepEqual(view.table(model).rows, []);
    assert.match(view.finding(model), /görev yok/);
  }
  const home = { tasks: [done('termin yok', { actualFinish: '2026-09-12' })], today: TODAY };
  assert.equal(REPORT_VIEWS.measures.select(home).measures.onTime.excluded, 1);
  assert.match(REPORT_VIEWS.slipped.finding(REPORT_VIEWS.slipped.select(home)), /Karşılaştırılabilir teslim yok/);
});

test('birim özetinde gizli gecikme ayrı sayılır, görünen eş sorumlu gecikmeyi çoğaltmaz', async () => {
  const { HOME_VIEWS } = await import('../src/features/dashboard/widgets/index.jsx');
  const people = [{ id: 'a', name: 'Ayşe', unit: 'Tasarım' }];
  const late = { targetFinish: '2026-09-15', assigneeCount: 2, sorumlu: [] };
  const tasks = [work('gizli', { ...late, assigneeIds: [] }), work('ortak', { ...late, assigneeIds: ['a'], sorumlu: ['Ayşe'] })];
  for (const view of [HOME_VIEWS.units, REPORT_VIEWS.units]) {
    const model = view.select({ tasks, people, today: TODAY });
    assert.equal(model.unplacedLate, 1);
    assert.equal(model.rows[0].late.length, 1);
    assert.match(view.finding(model), /1 geciken görev birime bağlanamadı/);
  }
});
