/**
 * Bilgin ICE-3 — canlı nüfus kaydının bağımsız kâhinle nitelendirilmesi (model çağrısı yok).
 *
 * Toplu araçlar (görev özeti, iş yükü, portföy) GERÇEK yetki bağlamı, yürütücü ve bellek içi SQL ikiziyle ICE-3 tohumunda
 * çalışır. Kayda geçen her görev kümesi, üretim kodundan bağımsız kâhinin ham sentetik satırlardan hesapladığı nüfusla
 * karşılaştırılır (test/helpers/evidenceOracle.mjs): büyüklük birebir, önizleme satırları nüfusun alt kümesi, tam önizlemede
 * birebir aynı küme. Aynı büyüklükte farklı nüfuslar (ör. iki kişinin eşit açık işi, aynı adlı iki kişi) böylece ayrılır.
 *
 * Kapsanmayan alanlar (saat bütçesi, gecikme yaşlandırma kovaları, termin ve tarih dizisi grupları) ayrıca sayılır ve kapsam
 * raporunda gösterilir; doğru sayılmaz.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createAiStack } from './helpers/aiStack.mjs';
import { callRotaTool } from './helpers/aiToolFixtures.mjs';
import { ICE3_PEOPLE, ICE3_PROFILES, ICE3_PROJECTS, ice3QualificationSeed } from './helpers/ice3QualificationSeed.mjs';
import { descriptorOracleProblems, expectedPopulation, itemProblems, knownAssignees, oracleScope, oracleText, oracleView, oracleWorkload, registryProblems } from './helpers/evidenceOracle.mjs';

const TODAY = '2026-09-30';
const NOW = new Date(`${TODAY}T09:00:00Z`);
const shift = (offset) => new Date(Date.parse(`${TODAY}T00:00:00Z`) + offset * 86400000).toISOString().slice(0, 10);
const { B, A, E } = ICE3_PROFILES;
const MK1 = 920011;
const { MEHMET_KAYA_2: MK2, GULIZAR } = ICE3_PEOPLE;

/** Araç ve süzgeç çeşitleri: kapsam (kendi, ekip düzeyleri, kişi, proje), gruplama, termin, dönem ve kilometre taşı. */
const VARIANTS = [
  ['rota_task_analytics', {}],
  ['rota_task_analytics', { groupBy: 'status' }],
  ['rota_task_analytics', { groupBy: 'project' }],
  ['rota_task_analytics', { groupBy: 'priority' }],
  ['rota_task_analytics', { groupBy: 'assignee', assignee: 'team' }],
  ['rota_task_analytics', { assignee: 'me' }],
  ['rota_task_analytics', { assignee: 'team', teamLevel: 'unit', groupBy: 'status' }],
  ['rota_task_analytics', { assignee: 'team', teamLevel: 'directorate', groupBy: 'project' }],
  ['rota_task_analytics', { projectId: ICE3_PROJECTS.BUYUK, groupBy: 'status' }],
  ['rota_task_analytics', { projectId: ICE3_PROJECTS.UZUN, groupBy: 'assignee' }],
  ['rota_task_analytics', { projectId: ICE3_PROJECTS.TEKIL }],
  ['rota_task_analytics', { deadline: 'overdue', groupBy: 'project' }],
  ['rota_task_analytics', { deadline: 'due_next_7_days', groupBy: 'assignee', assignee: 'team' }],
  ['rota_task_analytics', { status: ['done'], dateField: 'actualFinish', dateFrom: shift(-30), dateTo: TODAY }],
  ['rota_task_analytics', { dateField: 'createdAt', dateFrom: shift(-60), dateTo: shift(-31), groupBy: 'status' }],
  ['rota_task_analytics', { milestone: true, groupBy: 'project' }],
  ['rota_task_analytics', { personSicil: MK2, groupBy: 'project' }],
  ['rota_task_analytics', { personSicil: MK1 }],
  ['rota_task_analytics', { personSicil: GULIZAR, deadline: 'overdue' }],
  ['rota_task_analytics', { groupBy: 'deadline' }],
  ['rota_workload_summary', { assignee: 'team' }],
  ['rota_workload_summary', { assignee: 'team', teamLevel: 'unit' }],
  ['rota_workload_summary', { assignee: 'team', teamLevel: 'directorate', limit: 25 }],
  ['rota_workload_summary', { projectId: ICE3_PROJECTS.BUYUK }],
  ['rota_workload_summary', { personSicil: MK2 }],
  ['rota_workload_summary', {}],
  ['rota_portfolio_summary', {}],
  ['rota_portfolio_summary', { limit: 25 }]
];

function rawRegistryItem(row, assignment) {
  const unresolved = assignment?.unresolved || [];
  const assignees = row.assignees || [];
  return { id: row.taskId, title: oracleText(row.title), project: oracleText(row.project?.name ?? null), status: row.status,
    overdue: row.overdue, progress: row.progressPercent, overdueDays: row.overdueDays ?? null,
    due: row.targetFinish ?? null, finished: row.status === 'done' ? row.actualFinish ?? null : null,
    assignees: assignees.filter((person, index) => !person.identityHidden && !unresolved.includes(index)).map(person => oracleText(person.name)),
    hiddenAssignees: assignees.filter(person => person.identityHidden).length, unresolvedAssignees: unresolved.length, assignment: row.assignment };
}

const coverage = { checked: 0, uncovered: new Map(), runs: 0 };

for (const [sicil, profile] of [[B, 'B'], [A, 'A'], [E, 'E']]) {
  for (const [tool, args] of VARIANTS) {
    test(`ICE-3 kayıt kâhini ${profile} ${tool} ${JSON.stringify(args)}: her kayıtlı küme bağımsız nüfusla birebir aynı`, async (t) => {
      t.mock.timers.enable({ apis: ['Date'], now: NOW });
      const seed = ice3QualificationSeed(TODAY);
      const stack = createAiStack(t, { sicil, seed });
      const { result, ledger } = await callRotaTool(stack, sicil, tool, args, { now: NOW });
      const entries = ledger.requestEntries({ forCards: true });
      const denied = profile === 'B' ? null : args.assignee === 'team' ? 'UNSUPPORTED_SCOPE' : args.projectId ? 'NOT_FOUND' : null;
      if (denied) {
        assert.equal(result.ok, false, 'yetkisiz kapsam reddedilmeli');
        assert.equal(result.error?.code, denied);
        assert.equal(entries.length, 0, 'başarısız araç kanıt girdisi bırakmamalı');
        return;
      }
      assert.equal(result.ok, true, JSON.stringify(result.error));
      assert.equal(entries.length, 1, 'başarılı araç kanıt girdisi üretmeli');
      const [entry] = entries;
      const view = oracleView({ seed, sicil, today: TODAY });
      const scope = tool === 'rota_portfolio_summary' ? [...view.tasks.values()]
        : oracleScope(view, tool === 'rota_workload_summary' ? { ...args, statuses: ['todo', 'in_progress'] } : args);
      assert.ok(scope, 'yetkili sınama kapsamı bağımsız hesaplanmalı');
      const { checked, uncovered, problems } = registryProblems(entry, view, args);
      if (scope.length) {
        assert.ok(entry.cardPopulation?.sets.size, 'görev varsa kayıtlı nüfus olmalı');
        assert.ok(checked > 0, 'en az bir kayıtlı küme bağımsız doğrulanmalı');
      } else {
        assert.equal(result.totalCount, 0, 'boş kapsamın araç toplamı sıfır olmalı');
      }
      assert.deepEqual(problems, [], 'kayıtlı kümeler bağımsız nüfusla aynı olmalı');
      // Kayıt satırlarının kart izdüşümü de bağımsız görünümle aynıdır (başlık, proje, durum, gecikme, tarih, sorumlu). Metin, kartın
      // göreceği biçimde (denetim ve yön karakterleri temizlenmiş) karşılaştırılır.
      for (const row of entry.cardPopulation?.rows.values() || []) {
        const item = rawRegistryItem(row, entry.cardPopulation.assignments.get(row.taskId));
        assert.deepEqual(itemProblems(item, view, { raw: true }), [], `kayıt satırı bağımsız görünümle aynı olmalı: ${row.title}`);
      }
      coverage.runs += 1;
      coverage.checked += checked;
      for (const [reason, count] of uncovered) coverage.uncovered.set(reason, (coverage.uncovered.get(reason) || 0) + count);
    });
  }
}

test.after(() => {
  // Kapsam muhasebesi: denetlenen küme sayısı ve kâhinin kapsamadığı alan sınıfları (bilgi amaçlı).
  if (process.env.ICE3_ORACLE_OUT) {
    process.stdout.write(`# ICE-3 kayıt kâhini: ${coverage.runs} araç koşusu, ${coverage.checked} küme bağımsız doğrulandı; kapsam dışı: ${JSON.stringify(Object.fromEntries(coverage.uncovered))}\n`);
  }
});

test('ICE-3 kâhini aynı büyüklükteki farklı nüfusu ayırır: eşit sayılı iki kişi ve aynı adlı iki Mehmet Kaya', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const seed = ice3QualificationSeed(TODAY);
  const stack = createAiStack(t, { sicil: B, seed });
  const { ledger } = await callRotaTool(stack, B, 'rota_workload_summary', { assignee: 'team', projectId: ICE3_PROJECTS.BUYUK, limit: 25 }, { now: NOW });
  const [entry] = ledger.requestEntries({ forCards: true });
  const view = oracleView({ seed, sicil: B, today: TODAY });
  const people = entry.payload.data.people;
  const twins = people.map((person, index) => ({ person, index })).filter(({ person }) => person.name === 'Mehmet Kaya');
  assert.equal(twins.length, 2, 'iki ayrı Mehmet Kaya satırı olmalı');
  assert.notEqual(twins[0].person.sicil, twins[1].person.sicil);
  const sets = twins.map(({ index }) => entry.cardPopulation.sets.get(`data.people.${index}.openTasks`));
  const expected = twins.map(({ index }) => expectedPopulation(entry, `data.people.${index}.openTasks`, view).ids);
  assert.deepEqual(sets.map((set) => set.size), expected.map((ids) => ids.size));
  assert.equal(sets[0].size, sets[1].size, 'yer değiştiren nüfusların büyüklüğü eşit olmalı');
  // Kümeleri yer değiştirilmiş bir kayıt kâhinden geçemez.
  const swapped = { ...entry, cardPopulation: { ...entry.cardPopulation, sets: new Map(entry.cardPopulation.sets) } };
  swapped.cardPopulation.sets.set(`data.people.${twins[0].index}.openTasks`, sets[1]);
  swapped.cardPopulation.sets.set(`data.people.${twins[1].index}.openTasks`, sets[0]);
  const retained = new Map(entry.cardPopulation.rows);
  while (retained.size < 400) retained.set('unrelated-' + retained.size, {});
  const field = 'data.people.' + twins[0].index + '.openTasks';
  const shortened = new Map(entry.cardPopulation.sets);
  shortened.set(field, { ...sets[0], ids: sets[0].ids.slice(0, 1) });
  assert.ok(registryProblems({ ...entry, cardPopulation: { ...entry.cardPopulation, rows: retained, sets: shortened } }, view)
    .problems.some(problem => problem.startsWith(field) && problem.includes('tam önizleme')));
  const { problems } = registryProblems(swapped, view);
  assert.ok(problems.some((problem) => problem.startsWith(`data.people.${twins[0].index}.openTasks:`) && problem.includes('ait olmayan')), 'yer değiştiren küme yakalanmalı');
  // Aynı büyüklükte başka nüfus: büyüklük tutsa da üyelik farklıysa kâhin reddeder.
  const overdue = entry.cardPopulation.sets.get(`data.people.${twins[0].index}.overdue`);
  const forged = { ...entry, cardPopulation: { ...entry.cardPopulation, sets: new Map([[`data.people.${twins[0].index}.overdue`, Object.freeze({ ...overdue,
    ids: [...expected[1]].slice(0, overdue.ids.length) })]]) } };
  assert.ok(registryProblems(forged, view).problems.some((problem) => /ait olmayan/u.test(problem)), 'başka nüfusun satırları yakalanmalı');
});

test('ICE-3 kâhini kart satırındaki yanlış durum, gecikme, termin, sorumlu ve görünmeyen görevi yakalar', () => {
  const seed = ice3QualificationSeed(TODAY);
  const view = oracleView({ seed, sicil: B, today: TODAY });
  const task = [...view.tasks.values()].find((entry) => entry.overdue && entry.assignees.length === 1);
  const person = view.people.get(task.assignees[0]).DisplayName;
  const item = { id: task.id.toUpperCase(), title: task.title, project: task.projectName, status: task.status, overdue: true, overdueDays: task.overdueDays,
    due: task.due, finished: null, progress: task.progress, assignees: [person], hiddenAssignees: 0, assignment: 'visible' };
  assert.deepEqual(itemProblems(item, view), []);
  assert.ok(itemProblems({ ...item, status: 'done' }, view).some(problem => problem.startsWith('durum')));
  assert.ok(itemProblems({ ...item, overdueDays: task.overdueDays + 1 }, view).some((problem) => /gecikme günü/u.test(problem)));
  assert.ok(itemProblems({ ...item, due: shift(40) }, view).includes('termin'));
  assert.ok(itemProblems({ ...item, overdueDays: undefined, project: undefined, assignees: [] }, view).some(problem => /gecikme günü/u.test(problem)));
  assert.ok(itemProblems({ ...item, project: undefined }, view).includes('proje'));
  assert.ok(itemProblems({ ...item, assignees: [] }, view).includes('sorumlu sayısı'));
  const done = [...view.tasks.values()].find(entry => entry.status === 'done' && entry.finished);
  assert.ok(itemProblems({ ...item, id: done.id, finished: undefined }, view).includes('tamamlanma günü'));
  assert.ok(itemProblems({ ...item, assignees: ['Başka Kişi'] }, view).some(problem => problem.includes('görevde olmayan sorumlu adı')));
  assert.deepEqual(itemProblems({ ...item, id: '24000000-0000-4000-8000-999999999999' }, view), ['görünür olmayan ya da var olmayan görev']);
  // Görünürlük: A profili (yönetici değil) B'nin büyük projesindeki başkasının görevini göremez.
  const other = oracleView({ seed, sicil: A, today: TODAY });
  const hidden = [...view.tasks.values()].find((entry) => entry.projectId === ICE3_PROJECTS.BUYUK.toLowerCase() && !entry.assignees.includes(A));
  assert.equal(other.tasks.has(hidden.id), false);
  const descriptor = { cards: [{ id: 'c1', kind: 'tasks', tone: 'overdue', title: 'Gecikmiş görevler', total: 1, unassigned: 0, undisclosed: 0, items: [{ ...item, status: task.status }] }] };
  const source = { evidenceId: 'R1', tool: 'rota_task_search', totalCount: 1, data: { tasks: [{ taskId: task.id }] } };
  const checkCard = cards => descriptorOracleProblems(cards, view, [source], new Map([['c1', [new Set(['R1'])]]]));
  assert.deepEqual(checkCard(descriptor).problems, []);
  const breakdown = { todo: Number(task.status === 'todo'), inProgress: Number(task.status === 'in_progress'), done: 0, overdue: 1 };
  const checkBreakdown = value => checkCard({ cards: [{ ...descriptor.cards[0], breakdown: value }] }).problems;
  assert.deepEqual(checkBreakdown(breakdown), []);
  assert.ok(checkBreakdown({ ...breakdown, todo: breakdown.inProgress, inProgress: breakdown.todo }).some(problem => /durum dağılımı/u.test(problem)));
  const unassigned = { ...descriptor.cards[0], tone: 'unassigned' };
  assert.ok(checkCard({ cards: [unassigned] }).problems.some(problem => /ölçüsüne uymayan/u.test(problem)));
  const contributions = { ...descriptor.cards[0], people: [{ name: person, tasks: 1 }] };
  assert.deepEqual(checkCard({ cards: [contributions] }).problems, []);
  contributions.people[0].tasks = 2;
  assert.ok(checkCard({ cards: [contributions] }).problems.some(problem => /kişi katkıları/u.test(problem)));
  const notOverdue = [...view.tasks.values()].find((entry) => entry.open && !entry.overdue && entry.assignees.length === 1);
  const wrongTone = { cards: [{ ...descriptor.cards[0], items: [{ ...item, id: notOverdue.id, title: notOverdue.title, project: notOverdue.projectName, status: notOverdue.status,
    overdue: false, overdueDays: null, due: notOverdue.due, assignees: [view.people.get(notOverdue.assignees[0]).DisplayName] }] }] };
  assert.ok(checkCard(wrongTone).problems.some((problem) => /ölçüsüne uymayan/u.test(problem)), 'gecikmiş kartta gecikmemiş satır yakalanmalı');
});

test('ICE-3 kâhininin kapsamı süzgeçleri bağımsız uygular: proje, kişi, ekip düzeyi ve dönem', () => {
  const seed = ice3QualificationSeed(TODAY);
  const view = oracleView({ seed, sicil: B, today: TODAY });
  assert.equal(oracleScope(view, { projectId: ICE3_PROJECTS.BUYUK }).length, 64);
  assert.equal(oracleScope(view, { projectId: ICE3_PROJECTS.TEKIL }).length, 1);
  assert.equal(oracleScope(view, { projectId: ICE3_PROJECTS.BUYUK, deadline: 'overdue' }).length, 12);
  assert.equal(oracleScope(view, { projectId: ICE3_PROJECTS.BUYUK, deadline: 'due_next_30_days' }).length, 6);
  assert.equal(oracleScope(view, { projectId: ICE3_PROJECTS.BUYUK, deadline: 'no_target_finish' }).length, 4);
  assert.equal(oracleScope(view, { deadline: 'unsupported' }), null);
  assert.equal(oracleScope(view, { text: 'envanter' }), null, 'metin araması kâhinin kapsamında değildir');
  const mk2 = oracleScope(view, { personSicil: MK2 });
  assert.ok(mk2.length > 0 && mk2.every((task) => task.assignees.includes(MK2)));
  const unit = oracleScope(view, { assignee: 'team', teamLevel: 'unit' });
  assert.ok(unit.some(task => task.projectId === ICE3_PROJECTS.TEKIL && task.assignees.includes(MK2)));
  assert.ok(unit.every((task) => task.assignees.some((person) => view.team('UNIT').has(person))));
});

test('ICE-3 kâhini varlık satırındaki yanlış sayıyı ve eksik küçük önizlemeyi yakalar', () => {
  const view = oracleView({ seed: ice3QualificationSeed(TODAY), sicil: B, today: TODAY });
  const projectId = ICE3_PROJECTS.BUYUK;
  const name = 'BVE · Büyük Veri Envanteri';
  const payload = { evidenceId: 'R1', tool: 'rota_task_analytics', data: { groupBy: 'project', groups: [{ key: projectId, label: name }] } };
  const card = { id: 'c1', kind: 'projects', total: 1, columns: ['Görev', 'Açık', 'Gecikmiş', 'Tamam.'], rows: [{ name, values: [64, 40, 12, 24] }] };
  assert.deepEqual(descriptorOracleProblems({ cards: [card] }, view, [payload], new Map([[card.id, new Set(['R1'])]])).problems, []);
  card.rows[0].values[1] = 41;
  assert.ok(descriptorOracleProblems({ cards: [card] }, view, [payload], new Map([[card.id, new Set(['R1'])]])).problems.some(problem => /satır ölçüleri/u.test(problem)));

  const field = 'data.groups.0.overdue';
  const entry = { tool: payload.tool, payload };
  const expected = expectedPopulation(entry, field, view).ids;
  const preview = [...expected].slice(0, 2);
  entry.cardPopulation = { sets: new Map([[field, { size: expected.size, ids: preview }]]), rows: new Map(preview.map(id => [id, {}])) };
  assert.ok(registryProblems(entry, view).problems.some(problem => /önizleme nüfusu kapsamıyor/u.test(problem)));
});

test('ICE-3 kayıt kâhini alanın varlığını, yük sayısını, kaynak kimliğini ve önizleme anahtarını ayrı ayrı denetler', async (t) => {
  const seed = ice3QualificationSeed(TODAY);
  const view = oracleView({ seed, sicil: B, today: TODAY });
  const stack = createAiStack(t, { sicil: B, seed });
  const args = { projectId: ICE3_PROJECTS.BUYUK, groupBy: 'project' };
  const { ledger } = await callRotaTool(stack, B, 'rota_task_analytics', args, { now: NOW });
  const [entry] = ledger.requestEntries({ forCards: true });
  assert.deepEqual(registryProblems(entry, view, args).problems, []);
  const field = 'data.groups.0.open';
  const set = entry.cardPopulation.sets.get(field);
  const clone = () => ({ ...entry, payload: structuredClone(entry.payload), cardPopulation: {
    ...entry.cardPopulation, sets: new Map(entry.cardPopulation.sets), rows: new Map(entry.cardPopulation.rows)
  } });
  const missing = clone();
  missing.cardPopulation.sets.delete(field);
  assert.ok(registryProblems(missing, view, args).problems.includes(`${field}: zorunlu nüfus kayıtlı değil`));
  const payload = clone();
  payload.payload.data.groups[0].open += 1;
  assert.ok(registryProblems(payload, view, args).problems.includes(`${field}: kanıt yükü bağımsız nüfusla uyuşmuyor`));
  const capped = clone();
  while (capped.cardPopulation.sets.size < 240) {
    capped.cardPopulation.sets.set(`uncovered.${capped.cardPopulation.sets.size}`, {});
  }
  capped.cardPopulation.sets.delete('data.totals.open');
  capped.cardPopulation.sets.set('uncovered.last', {});
  assert.deepEqual(registryProblems(capped, view, args).problems, []);
  capped.payload.data.totals.open += 1;
  assert.deepEqual(registryProblems(capped, view, args).problems, ['data.totals.open: kanıt yükü bağımsız nüfusla uyuşmuyor']);
  const key = clone();
  key.cardPopulation.sets.set(field, { ...set, rowKey: ICE3_PROJECTS.TEKIL });
  assert.ok(registryProblems(key, view, args).problems.includes(`${field}: küme kaynak satırının kimliğiyle uyuşmuyor`));
  const rows = clone();
  rows.cardPopulation.rows.set(set.ids[0], rows.cardPopulation.rows.get(set.ids[1]));
  assert.ok(registryProblems(rows, view, args).problems.includes(`${field}: önizleme anahtarı görev kimliğiyle uyuşmuyor`));
  assert.ok(registryProblems(entry, view, { ...args, assignee: 'me' }).problems.length);
});

test('ICE-3 kâhini aynı adlı kişilerin kaynak satırlarını yalnızca bir kez kullanır ve sütun anlamını korur', () => {
  const seed = ice3QualificationSeed(TODAY);
  const view = oracleView({ seed, sicil: B, today: TODAY });
  const tool = 'rota_workload_summary';
  const people = [MK1, MK2].map(sicil => ({ sicil, name: 'Mehmet Kaya' }));
  const evidence = [{ evidenceId: 'R1', tool, data: { people } }];
  const rows = people.map(({ name }, index) => ({ name, values: ['openTasks', 'inProgress', 'overdue', 'dueNext7Days'].map(field =>
    expectedPopulation({ tool, payload: evidence[0] }, `data.people.${index}.${field}`, view).ids.size) }));
  assert.notDeepEqual(rows[0].values, rows[1].values);
  const card = { id: 'c1', kind: 'people', total: 2, columns: ['Açık', 'Devam', 'Gecikmiş', '7 gün'], rows };
  const check = (overrides, sources = evidence) => descriptorOracleProblems({ cards: [{ ...card, ...overrides }] }, view, sources, new Map([['c1', new Set(['R1'])]])).problems;
  assert.deepEqual(check({}), []);
  assert.ok(check({ rows: [rows[0], rows[0]] }).length);
  assert.ok(check({ columns: ['Devam', 'Açık', 'Gecikmiş', '7 gün'] }).length);
  assert.ok(check({ rows: [{ ...rows[0], name: 'Selin Çelik' }, rows[1]] },
    [{ evidenceId: 'R1', tool, data: { people: [{ ...people[0], name: 'Selin Çelik' }, people[1]] } }]).length);
  assert.ok(check({}, []).length);
});

test('ICE-3 kâhini var olmayan birimi reddeder ve görevsiz görünür birimi kabul eder', () => {
  const seed = ice3QualificationSeed(TODAY);
  const person = seed.people.find(row => row.Sicil === MK1);
  const view = oracleView({ seed, sicil: B, today: TODAY });
  const tool = 'rota_task_analytics';
  const check = path => {
    const label = path.at(-1);
    const card = { id: 'c1', kind: 'units', total: 1, columns: ['Görev', 'Açık', 'Gecikmiş', 'Tamam.'],
      rows: [{ name: label, values: [0, 0, 0, 0] }] };
    const data = { groupBy: 'unit', filters: { projectId: ICE3_PROJECTS.TEKIL, deadline: 'overdue' },
      groups: [{ key: `org:${JSON.stringify(path)}`, label }] };
    return descriptorOracleProblems({ cards: [card] }, view, [{ evidenceId: 'R1', tool, data }], new Map([[card.id, new Set(['R1'])]])).problems;
  };
  assert.deepEqual(check([person.Directorate, person.Department, person.Unit]), []);
  assert.ok(check([person.Directorate, 'Hayali bölüm', person.Unit]).length);
});

test('ICE-3 kâhini iş yükü satırlarını kartın atıf yaptığı kaynaktan doğrular', () => {
  const view = oracleView({ seed: ice3QualificationSeed(TODAY), sicil: B, today: TODAY });
  const tool = 'rota_workload_summary';
  const metricNames = ['openTasks', 'inProgress', 'overdue', 'dueNext7Days'];
  const evidence = [
    { evidenceId: 'R1', tool, data: { filters: { assignee: 'team' }, people: [{ sicil: MK1 }] } },
    { evidenceId: 'R2', tool, data: { people: [{ sicil: B }] } }
  ];
  const card = { id: 'c1', kind: 'people', total: 1, columns: ['Açık', 'Devam', 'Gecikmiş', '7 gün'],
    rows: [{ name: view.people.get(B).DisplayName, values: metricNames.map(field =>
      expectedPopulation({ tool, payload: evidence[1] }, `data.people.0.${field}`, view).ids.size) }] };
  const check = id => descriptorOracleProblems({ cards: [card] }, view, evidence, new Map([['c1', new Set([id])]])).problems;
  assert.deepEqual(check('R2'), []);
  assert.ok(check('R1').length);
});

test('ICE-3 tohumu tamamlanan envanter işlerini tamamlanmadan önce oluşturur', () => {
  const seed = ice3QualificationSeed(TODAY);
  const view = oracleView({ seed, sicil: B, today: TODAY });
  const completed = oracleScope(view, { projectId: ICE3_PROJECTS.BUYUK, statuses: ['done'] });
  assert.equal(completed.length, 24);
  assert.ok(completed.every(task => task.created < task.finished));
  assert.equal(completed.map(task => task.finished).sort()[0], shift(-72));
  assert.ok(seed.tasks.every(task => !task.PlannedStart || !task.PlannedFinish || task.PlannedStart <= task.PlannedFinish));
});

test('ICE-3 kâhini eksik durum gruplarını ve kesik grubun yanlış bölümünü reddeder', async (t) => {
  const seed = ice3QualificationSeed(TODAY);
  const stack = createAiStack(t, { sicil: B, seed });
  const view = oracleView({ seed, sicil: B, today: TODAY });
  for (const [groupBy, limit] of [['status', 2], ['status', 10], ['assignee', 2], ['assignee', 10]]) {
    const args = { projectId: ICE3_PROJECTS.BUYUK, groupBy, limit };
    const { ledger } = await callRotaTool(stack, B, 'rota_task_analytics', args, { now: NOW });
    const [entry] = ledger.requestEntries({ forCards: true });
    assert.deepEqual(registryProblems(entry, view, args).problems, []);
    if (groupBy === 'status' && limit === 10) {
      const wrong = structuredClone(entry.payload);
      const [first, second] = wrong.data.groups;
      [first.label, second.label] = [second.label, first.label];
      assert.ok(registryProblems({ ...entry, payload: wrong }, view, args).problems.length);
    }
    for (const length of [0, 1]) {
      const payload = structuredClone(entry.payload);
      payload.data.groups.length = length;
      payload.data.groupCount = length;
      const sets = new Map([...entry.cardPopulation.sets].filter(([field]) => {
        const index = /^data\.groups\.(\d+)\./u.exec(field)?.[1];
        return index === undefined || Number(index) < length;
      }));
      const partial = { ...entry, payload, cardPopulation: { ...entry.cardPopulation, sets } };
      assert.ok(registryProblems(partial, view, args).problems.includes('grup bölümü eksik veya sırası yanlış'));
    }
  }
});

test('ICE-3 kâhini iş yükü sayfasının sıra ve üyeliğini, portföyün kaynak süzgecini denetler', async (t) => {
  const seed = ice3QualificationSeed(TODAY);
  seed.projects.find(project => project.ProjectId === ICE3_PROJECTS.TEKIL).SourceType = 'CORPORATE';
  seed.corporateProjectAccess = [...(seed.corporateProjectAccess || []), { Sicil: B, ProjectCode: 'TEK' }];
  const stack = createAiStack(t, { sicil: B, seed });
  const view = oracleView({ seed, sicil: B, today: TODAY });
  const read = async (tool, args) => {
    const { ledger } = await callRotaTool(stack, B, tool, args, { now: NOW });
    return ledger.requestEntries({ forCards: true })[0];
  };
  const workload = { assignee: 'team', limit: 2 };
  const page = await read('rota_workload_summary', workload);
  assert.deepEqual(registryProblems(page, view, workload).problems, []);
  const payload = structuredClone(page.payload);
  const check = () => registryProblems({ ...page, payload }, view, workload).problems;
  const originalName = payload.data.people[0].name;
  payload.data.people[0].name = originalName + ' başka';
  assert.ok(check().some(problem => /adları/u.test(problem)));
  payload.data.people[0].name = originalName;
  payload.data.populationComplete = true;
  assert.ok(check().some(problem => /nüfus tamlığı/u.test(problem)));
  payload.data.populationComplete = false;
  payload.data.people.reverse();
  assert.ok(registryProblems({ ...page, payload }, view, workload).problems.includes('iş yükü kişi sayfası, adları veya nüfus tamlığı yanlış'));
  payload.data.people[0] = { sicil: B, name: view.people.get(B).DisplayName, openTasks: 0, inProgress: 0, overdue: 0, dueNext7Days: 0 };
  assert.ok(registryProblems({ ...page, payload }, view, workload).problems.some(problem => /kapsam dışı kişi/u.test(problem)));

  const args = { source: 'manual', limit: 25 };
  const portfolio = await read('rota_portfolio_summary', args);
  const corporate = await read('rota_portfolio_summary', { source: 'corporate', limit: 25 });
  assert.deepEqual(registryProblems(portfolio, view, args).problems, []);
  const renamed = structuredClone(portfolio.payload);
  renamed.data.projects[0].name = 'Farklı proje';
  assert.ok(registryProblems({ ...portfolio, payload: renamed }, view, args).problems.length);
  const outside = structuredClone(portfolio.payload);
  const foreign = corporate.payload.data.projects.find(project => project.projectId.toLowerCase() === ICE3_PROJECTS.TEKIL);
  assert.ok(foreign);
  outside.data.projects.push(foreign);
  assert.ok(registryProblems({ ...portfolio, payload: outside }, view, args).problems.some(problem => /kapsam dışı proje/u.test(problem)));
});

test('ICE-3 boş iş yükünde sayısal dizin adı kadroyu tamamlamaz ve ham gecikme bayrağı korunur', async t => {
  const seed = ice3QualificationSeed(TODAY);
  const view = oracleView({ seed, sicil: B, today: TODAY });
  const team = [...view.team()];
  const noAssignments = { ...seed, taskAssignees: [] };
  const workload = current => oracleWorkload(oracleView({ seed: current, sicil: B, today: TODAY }), { assignee: 'team' });
  assert.equal(workload(noAssignments).length, team.length);
  const fallback = { ...noAssignments, people: seed.people.map(person => person.Sicil === team[0]
    ? { ...person, DisplayName: ' ' + person.Sicil + ' ' } : person) };
  assert.deepEqual(workload(fallback), []);
  const stack = createAiStack(t, { sicil: B, seed: fallback });
  const { ledger } = await callRotaTool(stack, B, 'rota_workload_summary', { assignee: 'team' }, { now: NOW });
  const [entry] = ledger.requestEntries({ forCards: true });
  assert.deepEqual(entry.payload.data.people, []);
  assert.deepEqual(registryProblems(entry, oracleView({ seed: fallback, sicil: B, today: TODAY }), { assignee: 'team' }).problems, []);

  const unassignedView = oracleView({ seed: noAssignments, sicil: B, today: TODAY });
  const person = seed.people.find(row => row.Sicil === MK2);
  const source = { evidenceId: 'R1', tool: 'rota_workload_summary', data: { people: [{ sicil: MK2, name: person.DisplayName }] } };
  const card = { id: 'c1', kind: 'people', total: 1, columns: ['Açık', 'Devam', 'Gecikmiş', '7 gün'],
    rows: [{ name: person.DisplayName, values: [0, 0, 0, 0] }] };
  assert.ok(descriptorOracleProblems({ cards: [card] }, unassignedView, [source], new Map([[card.id, new Set(['R1'])]])).problems.length);
  const done = [...unassignedView.tasks.values()].find(task => task.status === 'done');
  const row = { taskId: done.id, title: done.title, project: { name: done.projectName }, status: done.status,
    targetFinish: done.due, actualFinish: done.finished, progressPercent: done.progress, overdue: false, assignment: 'unassigned' };
  assert.deepEqual(itemProblems(rawRegistryItem(row), unassignedView), []);
  assert.ok(itemProblems(rawRegistryItem({ ...row, overdue: true }), unassignedView).includes('gecikme bayrağı'));
});

test('ICE-3 kâhini ham ve normalleştirilmiş önceliği ve varsayılan termin alanını aynı uygular', async (t) => {
  const seed = ice3QualificationSeed(TODAY);
  const task = seed.tasks.find(row => row.ProjectId === ICE3_PROJECTS.BUYUK && row.Priority === 'medium');
  task.Priority = 'normal';
  const stack = createAiStack(t, { sicil: B, seed });
  const view = oracleView({ seed, sicil: B, today: TODAY });
  const args = { projectId: task.ProjectId, priority: ['medium'], dateFrom: task.TargetFinish, dateTo: task.TargetFinish, groupBy: 'priority' };
  const { ledger } = await callRotaTool(stack, B, 'rota_task_analytics', args, { now: NOW });
  const [entry] = ledger.requestEntries({ forCards: true });
  assert.deepEqual(registryProblems(entry, view, args).problems, []);
  assert.deepEqual(registryProblems(entry, view).problems, []);
  const relabeled = structuredClone(entry.payload);
  relabeled.data.groups[0].label = 'Yüksek';
  assert.ok(registryProblems({ ...entry, payload: relabeled }, view, args).problems.some(problem => /grup bölümü/u.test(problem)));
  assert.ok(oracleScope(view, args).some(row => row.id === task.TaskId));
  assert.equal(oracleScope(view, { ...args, priority: ['high'] }).some(row => row.id === task.TaskId), false);
});

test('ICE-3 varlık kartı kendi okumasını ve seçtiği alt nüfusu doğrular', () => {
  const view = oracleView({ seed: ice3QualificationSeed(TODAY), sicil: B, today: TODAY });
  const task = [...view.tasks.values()].find(row => row.projectId === ICE3_PROJECTS.TEKIL);
  const inventory = { evidenceId: 'R1', tool: 'rota_portfolio_summary',
    data: { projects: [{ projectId: ICE3_PROJECTS.TEKIL }] } };
  const other = { ...inventory, evidenceId: 'R2', data: { projects: [{ projectId: ICE3_PROJECTS.BUYUK }] } };
  const project = { id: 'p1', kind: 'projects', total: 1, columns: ['Açık', 'Gecikmiş', '7 gün', 'Tamam.'],
    rows: [{ name: 'TEK · Tekil Kayıt Projesi', values: [1, 0, 0, 0] }] };
  const preview = { id: 'p2', kind: 'project', total: 1, title: project.rows[0].name, listLabel: 'Açık görevler',
    metrics: [['Görev', 1], ['Açık görev', 1], ['Gecikmiş', 0], ['7 gün içinde terminli', 0], ['Tamamlanan', 0]]
      .map(([label, n]) => ({ label, value: String(n), n })),
    share: { base: 0, parts: [1, 2, 3, 4], tones: ['neutral', 'overdue', 'due', 'done'] },
    items: [{ id: task.id, title: task.title, project: task.projectName, status: task.status, overdue: false, due: task.due,
      progress: task.progress, assignees: ['Mehmet Kaya'], assignment: 'visible' }] };
  const check = (card, id) => descriptorOracleProblems({ cards: [card] }, view, [inventory, other],
    new Map([[card.id, new Set([id])]])).problems;
  assert.deepEqual(check(project, 'R1'), []);
  assert.deepEqual(check(preview, 'R1'), []);
  assert.ok(descriptorOracleProblems({ cards: [preview, project] }, view, [inventory, other], new Map(
    [preview, project].map(card => [card.id, [new Set(['R1']), new Set(['R2'])]])
  )).problems.length === 2, 'her çapa kendi kaynağını doğrulamalı');
  const single = { id: 't1', kind: 'task', total: 1, items: preview.items, unassigned: 0, undisclosed: 0 };
  const searches = [{ evidenceId: 'R3', tool: 'rota_task_search', data: { tasks: [{ taskId: task.id }] } },
    { evidenceId: 'R4', tool: 'rota_task_search', data: { tasks: [] } }];
  const taskCheck = id => descriptorOracleProblems({ cards: [single] }, view, searches, new Map([[single.id, new Set([id])]])).problems;
  assert.deepEqual(taskCheck('R3'), []);
  const tasks = { ...single, kind: 'tasks' };
  for (const anchors of [[], [new Set(['R3']), new Set(['R4'])]]) {
    assert.ok(descriptorOracleProblems({ cards: [tasks] }, view, searches, new Map([[tasks.id, anchors]])).problems.length);
  }
  assert.ok(taskCheck('R4').some(problem => /arama sonucunda/u.test(problem)));
  assert.ok(check({ ...preview, items: [], total: 0 }, 'R1').length, 'kayıtlı önizleme boş gösterilemez');
  for (const changed of [
    { items: [], total: 1 },
    { metrics: [{ label: 'Görev', value: '2', n: 2 }, ...preview.metrics.slice(1)] },
    { share: { ...preview.share, base: 1, parts: [0, 2, 3, 4] } }
  ]) assert.ok(check({ ...preview, ...changed }, 'R1').length);
  assert.ok(check(project, 'R2').some(problem => /satır ölçüleri/u.test(problem)));
  assert.ok(check(preview, 'R2').some(problem => /önizlemesi/u.test(problem)));

  const inventoryTasks = [...view.tasks.values()].filter(row => row.projectId === ICE3_PROJECTS.BUYUK && row.overdue);
  const available = inventoryTasks.slice(0, 5).map(row => ({ id: row.id, title: row.title, project: row.projectName, status: row.status,
    overdue: true, overdueDays: row.overdueDays, due: row.due, progress: row.progress,
    assignees: knownAssignees(row, view).map(person => person.name), assignment: 'visible' }));
  const inventoryCard = { ...preview, title: 'BVE · Büyük Veri Envanteri', listLabel: 'Gecikmiş görevler', total: inventoryTasks.length,
    metrics: ['tasks.total', 'tasks.open', 'tasks.overdue', 'tasks.dueNext7Days', 'tasks.done'].map((field, index) => {
      const n = expectedPopulation({ tool: other.tool, payload: other }, 'data.projects.0.' + field, view).ids.size;
      return { ...preview.metrics[index], value: String(n), n };
    }), items: available };
  assert.deepEqual(check(inventoryCard, 'R2'), []);
  assert.ok(check({ ...inventoryCard, items: available.slice(0, 1) }, 'R2').some(problem => /önizlemesi/u.test(problem)));

  const tool = 'rota_workload_summary';
  const idle = [...view.team()].find(sicil => ![...view.tasks.values()].some(row => row.open && row.assignees.includes(sicil)));
  const workload = { evidenceId: 'R3', tool, data: { filters: { assignee: 'team' }, people: [{ sicil: MK1 }, { sicil: MK2 }, { sicil: idle }] } };
  const rows = workload.data.people.map(({ sicil }, index) => ({ name: view.people.get(sicil).DisplayName,
    values: ['openTasks', 'inProgress', 'overdue', 'dueNext7Days'].map(field =>
      expectedPopulation({ tool, payload: workload }, 'data.people.' + index + '.' + field, view).ids.size) }));
  assert.ok(rows[0].values[2] > 0 && rows[1].values[2] > 0 && rows[2].values[2] === 0);
  const squad = { id: 'p3', kind: 'people', title: 'Gecikmiş görevi olan kişiler', total: 2,
    columns: ['Açık', 'Devam', 'Gecikmiş', '7 gün'], rows: rows.slice(0, 2) };
  const collection = shown => descriptorOracleProblems({ cards: [{ ...squad, rows: shown }] }, view, [workload],
    new Map([[squad.id, new Set(['R3'])]])).problems;
  assert.deepEqual(collection(rows.slice(0, 2)), []);
  assert.ok(collection(rows.slice(0, 1)).length, 'beş satıra kadar önizleme kırpılmaz');
  const small = { ...squad, title: 'Kayıtlar', total: 1, rows: rows.slice(0, 1) };
  assert.ok(descriptorOracleProblems({ cards: [small] }, view, [workload], new Map([[small.id, new Set(['R3'])]])).problems.length);
  assert.ok(collection([rows[0], rows[2]]).some(problem => /satır ölçüleri/u.test(problem)));
});

test('ICE-3 sorumlu kırpılması yalnızca aynı okumaya atıf yapan kartta geçerlidir', () => {
  const view = oracleView({ seed: ice3QualificationSeed(TODAY), sicil: B, today: TODAY });
  const task = [...view.tasks.values()].find(row => row.assignees.length === 2 && row.assignees.includes(MK1) && row.assignees.includes(MK2));
  const item = { id: task.id, title: task.title, project: task.projectName, status: task.status, overdue: task.overdue,
    overdueDays: task.overdueDays, due: task.due, finished: task.finished, progress: task.progress, assignment: 'visible', assignees: ['Mehmet Kaya', 'Mehmet Kaya'] };
  const full = { id: 'c1', kind: 'tasks', title: 'Görevler', total: 1, unassigned: 0, undisclosed: 0, items: [item],
    people: [{ name: 'Mehmet Kaya', tasks: 1 }, { name: 'Mehmet Kaya', tasks: 1 }] };
  const clipped = { ...full, id: 'c2', items: [{ ...item, assignees: ['Mehmet Kaya'], assigneesClipped: true }],
    people: [{ name: 'Mehmet Kaya', tasks: 1 }], peopleClipped: true };
  const evidence = [{ evidenceId: 'R1', tool: 'rota_task_search', data: { tasks: [{ taskId: task.id }] } }, { evidenceId: 'R2', tool: 'rota_task_search', truncated: true,
    data: { sizeNote: 'Kırpılmış', tasks: [{ taskId: task.id, assignees: [{ sicil: Math.min(MK1, MK2) }] }] } }];
  const check = id => descriptorOracleProblems({ cards: [full, clipped] }, view, evidence,
    new Map([['c1', new Set(['R1'])], ['c2', new Set([id])]])).problems;
  assert.deepEqual(check('R2'), []);
  assert.ok(check('R1').some(problem => /c2.*sorumlu sayısı/u.test(problem)));
  assert.ok(check('R1').some(problem => /c2.*kişi katkıları/u.test(problem)));
});

test('ICE-3 ham kayıt çözülemeyen sorumluyu adı göstermeden sayar', async (t) => {
  const seed = ice3QualificationSeed(TODAY);
  const task = seed.tasks.find(row => row.ProjectId === ICE3_PROJECTS.TEKIL);
  seed.taskAssignees.push({ TaskId: task.TaskId, Sicil: 999001 });
  const stack = createAiStack(t, { sicil: B, seed });
  const view = oracleView({ seed, sicil: B, today: TODAY });
  const { ledger } = await callRotaTool(stack, B, 'rota_task_analytics', { projectId: task.ProjectId }, { now: NOW });
  const [entry] = ledger.requestEntries({ forCards: true });
  const item = rawRegistryItem(entry.cardPopulation.rows.get(task.TaskId), entry.cardPopulation.assignments.get(task.TaskId));
  const groupSet = key => ({ tool: 'rota_task_analytics', payload: { data: { groupBy: 'assignee', groups: [{ key }] } } });
  const withAssignments = sicils => oracleView({ seed: { ...seed, taskAssignees: [
    ...seed.taskAssignees.filter(row => row.TaskId !== task.TaskId), ...sicils.map(Sicil => ({ TaskId: task.TaskId, Sicil }))
  ] }, sicil: B, today: TODAY });
  assert.ok(expectedPopulation(groupSet('unresolved'), 'data.groups.0.count', withAssignments([999001])).ids.has(task.TaskId));
  assert.ok(!expectedPopulation(groupSet('undisclosed'), 'data.groups.0.count', withAssignments([999001])).ids.has(task.TaskId));
  assert.ok(!expectedPopulation(groupSet('unresolved'), 'data.groups.0.count', view).ids.has(task.TaskId));
  assert.equal(item.unresolvedAssignees, 1);
  assert.deepEqual(item.assignees, ['Mehmet Kaya']);
  assert.deepEqual(itemProblems(item, view, { raw: true }), []);
  assert.ok(itemProblems({ ...item, unresolvedAssignees: 0 }, view, { raw: true }).includes('sorumlu sayısı'));
});
