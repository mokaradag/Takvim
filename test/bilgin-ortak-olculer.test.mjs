import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/aiStack.mjs';

const { consistentGroupMeasures } = await import('../src/server/ai/assistant/groundedAnswer.js');
const { fitToolResult } = await import('../src/server/ai/tools/toolResultPolicy.js');
const bugun = '2026-12-28';
const gorev = { taskId: 'a', title: 'A', status: 'in_progress', priority: 'high', targetFinish: bugun,
  progressPercent: 80, project: { projectId: 'p', name: 'Test', code: 'K' }, assignees: [{ sicil: 12, name: 'Ada' }, { sicil: 13, name: 'Ada' }] };
function oku(tool, metrics, data, args = {}, totalCount = 40) {
  return { request: { operation: 'list', metrics, population: { tool } }, verdict: { citedIds: ['R1'] },
    entries: [{ id: 'R1', tool, args, payload: { complete: true, truncated: false, totalCount, data } }] };
}
const liste = (tasks, args) => oku('rota_task_search', ['task.status', 'task.targetFinish', 'task.assignees', 'task.progressPercent', 'task.priority', 'task.note'], { tasks }, args);
const grup = (groupBy, groups) => oku('rota_task_analytics', ['tasks.total', 'tasks.open', 'tasks.done'], { groups, groupCount: groups.length }, { groupBy });
const portfoy = (projects, totals) => oku('rota_portfolio_summary', ['tasks.open', 'tasks.dueNext7Days'], { projects, totals }, {}, 36);

for (const ters of [true, false]) {
  const uyum = (a, b) => consistentGroupMeasures(ters ? [b, a] : [a, b], bugun);
  const iki = liste([gorev, { ...gorev, taskId: 'b' }]);
  for (const [tur, key] of [['deadline', 'due_today'], ['target_month', '2026-12'], ['project', 'p'], ['priority', 'high'], ['assignee', 'sicil:12']]) {
    test(`Gösterilen görevler kesin kırılıma sığar (${tur}, ters sıra ${ters})`, () => {
      const ozet = n => grup(tur, [{ key, count: n, open: n, done: 0 }, { key: 'sicil:13', count: 40, open: 40 }]);
      assert.ok(uyum(iki, ozet(2)));
      assert.ok(uyum(liste([gorev, gorev]), ozet(1)));
      assert.equal(uyum(iki, ozet(1)), false);
      assert.equal(uyum(iki, grup(tur, [])), false);
      const eksik = grup(tur, []);
      eksik.entries[0].payload.complete = false;
      assert.ok(uyum(iki, eksik));
      assert.equal(uyum(iki, grup(tur, [{ key, count: 4, open: 1, done: 3 }, { key: 'sicil:13', count: 40 }])), false);
    });
  }
  test(`Kesişen görevlerin gösterilen alanları ve kırpma sınırı korunur (ters sıra ${ters})`, () => {
    const degis = alan => liste([{ ...gorev, ...alan }], { priority: ['high'] });
    assert.ok(uyum(iki, degis({})));
    assert.equal(uyum(iki, degis({ progressPercent: 0 })), false);
    assert.equal(uyum(iki, degis({ project: { ...gorev.project, code: 'B' } })), false);
    const not = (description, descriptionClipped) => liste([{ ...gorev, description, descriptionClipped }]);
    assert.ok(uyum(not('İlk', true), not('İlk not')));
    assert.equal(uyum(not('İlk'), not('İlk not')), false);
    assert.equal(uyum(not('Son', true), not('İlk not')), false);
    const gizli = alan => {
      const cevap = liste([gorev, { ...gorev, taskId: 'b', priority: alan }]);
      cevap.verdict.presentation = { facts: [{ evidenceId: 'R1', fact: { semantic: { row: { identity: 'a' }, metric: 'task.priority' } } }] };
      return cevap;
    };
    assert.ok(uyum(gizli('low'), gizli('high')));
  });
  test(`Kişi ve proje ölçüleri doğru toplam ve etiketle karşılaştırılır (ters sıra ${ters})`, () => {
    const durum = { status: ['todo', 'in_progress'] };
    const devam = oku('rota_task_analytics', ['tasks.inProgress'], { totals: { inProgress: 2 } }, durum);
    const kisi = n => oku('rota_workload_summary', ['tasks.inProgress'], { people: [12, 13].map(sicil => ({ sicil, name: 'Ada', inProgress: n })) });
    assert.ok(uyum(devam, kisi(2)));
    assert.equal(uyum(devam, kisi(3)), false);
    const hafta = oku('rota_task_analytics', ['tasks.dueNext7Days'], { totals: { dueNext7Days: 2 } });
    assert.ok(uyum(hafta, portfoy([], { dueNext7Days: 2 })));
    assert.equal(uyum(hafta, portfoy([], { dueNext7Days: 7 })), false);
    const ad = label => grup('assignee', [{ key: 'sicil:12', label, count: 1 }]);
    assert.ok(uyum(ad('İpek'), ad('I\u0307pek')));
    assert.equal(uyum(ad('İpek'), ad('Ayşe')), false);
    const proje = label => grup('project', [{ key: 'p', label, open: 2 }]);
    const p = portfoy([{ ...gorev.project, tasks: { open: 2 } }]);
    assert.ok(uyum(p, proje('K · Test')));
    assert.equal(uyum(p, proje('K · Yeni')), false);
  });
  test(`İlk sayfada bulunmayan kayıt doğrulanmış sınırı geçemez (ters sıra ${ters})`, () => {
    const ilk = liste([gorev], { sort: 'target_finish_asc' });
    const ad = targetFinish => liste([{ ...gorev, taskId: 'b', targetFinish }], { sort: 'title_asc' });
    assert.ok(uyum(ilk, ad(bugun)));
    assert.equal(uyum(ilk, ad('2026-01-01')), false);
    const projeler = portfoy([{ projectId: 'q', tasks: { open: 8 } }]);
    projeler.request.rank = { metric: 'tasks.open', order: 'desc', limit: 1 };
    projeler.request.operation = 'rank';
    const baska = open => grup('project', [{ key: 'z', count: 12, open }]);
    assert.ok(uyum(projeler, baska(8)));
    assert.equal(uyum(projeler, baska(11)), false);
  });
}
test('Karma uzunlukta satırlar en büyük sığan UTF-8 önekini korur', () => {
  const tasks = Array.from({ length: 20 }, (_, i) => ({ taskId: i, title: 'İ'.repeat(i === 10 || i === 11 ? 2400 : i < 10 ? 600 : 100) }));
  const metin = fitToolResult({ tool: 'rota_task_search', data: { tasks }, returnedCount: 20, totalCount: 20 }, 16384, 'test');
  assert.ok(Buffer.byteLength(metin) <= 16384);
  assert.deepEqual(JSON.parse(metin).data.tasks, tasks.slice(0, 10));
});

test('Isı haritası notu yalnız aynı tablonun diğer grafiğinde çizilen ölçüyü dışarıda bırakır', async () => {
  const { chartTypeNote } = await import('../src/server/ai/assistant/groundedAnswer.js');
  const charts = new Map([['a', { table: 't', columns: [0, 1, 2], omittedColumns: [3, 4], omitted: ['Biten', 'Açık'] }],
    ['b', { table: 't', column: 3 }], ['c', { table: 'u', column: 4 }]]);
  const notes = chartTypeNote({}, { render: { chartType: 'heatmap', visual: true, charts, tables: new Map() } },
    { chartSources: ['a', 'b', 'c'], chartTypes: ['heatmap', 'bar', 'bar'] });
  assert.deepEqual(notes, ['_Yalnız tabloda gösterilen ölçüler: Açık._']);
});
