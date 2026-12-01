/**
 * Bilgin ICE-3 — kanıt kartı başarım ölçümü (geliştirme aracı; `npm test` bu dosyayı çalıştırmaz).
 *
 *   node scripts/evidence-card-benchmark.mjs [--runs 25] [--out rapor.json]
 *
 * Model, ağ ve SQL olmadan, bellekte sentetik olgularla ölçer:
 *   1. Canlı nüfus kaydı kurulumu (`buildCardPopulation`): 100 / 1.000 / 5.000 / 20.000 görev; görev özetinin en kötü kayıt
 *      biçimine yakın küme sayısı (toplamlar, 20 grup × 4 ölçü, yaşlandırma ve saat kümeleri). Sorumlular önceden verilir (ek okuma yok).
 *   2. Kart kurucusu (`settleEvidenceBindings` + `buildEvidenceCards`): 8 / 32 / 64 kart ve en çok 96 çapa; tanımlayıcı boyutu.
 *   3. Tarayıcının katı doğrulaması (`normalizeEvidenceCards`) aynı tanımlayıcılarda.
 * İlk koşu (soğuk) ayrı raporlanır; sonraki koşuların medyanı ve p95 değeri verilir. Sonuçlar ortama bağlıdır; kabul matrisi
 * ölçüm koşullarını (Node sürümü, işlemci) birlikte yazar.
 */
import { performance } from 'node:perf_hooks';
import { writeFileSync } from 'node:fs';
import os from 'node:os';
import { registerServerOnlyShim } from '../test/helpers/serverOnlyShim.mjs';

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(name);
  return index < 0 ? fallback : args[index + 1];
};
const RUNS = Number(option('--runs', 25));
const MAX_RUNS = 1000;
if (!Number.isSafeInteger(RUNS) || RUNS < 1 || RUNS > MAX_RUNS) {
  throw new Error(`--runs: beklenen değer 1 ile ${MAX_RUNS} arasında bir tam sayı`);
}
const OUT = option('--out', null);

registerServerOnlyShim();
const { buildCardPopulation } = await import('../src/server/ai/tools/rota/cardPopulation.js');
const { buildEvidenceCards, settleEvidenceBindings } = await import('../src/server/ai/assistant/evidenceCards.js');
const { bindingMark, normalizeEvidenceCards } = await import('../src/domain/ai/evidenceCards.js');
const TODAY = '2026-09-30';
const day = (offset) => new Date(Date.parse(`${TODAY}T00:00:00Z`) + offset * 86400000).toISOString().slice(0, 10);
const taskId = (n) => `24000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const projectId = (n) => `11000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function stats(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const pick = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  const middle = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  return { samples: sorted.length, median: Number(median.toFixed(3)), p95: Number(pick(0.95).toFixed(3)) };
}

async function measure(fn) {
  const cold = performance.now();
  await fn();
  const coldMs = performance.now() - cold;
  const warm = [];
  for (let run = 0; run < RUNS; run += 1) {
    const start = performance.now();
    await fn();
    warm.push(performance.now() - start);
  }
  return { coldMs: Number(coldMs.toFixed(3)), ...stats(warm) };
}

/** Görev özeti biçiminde sentetik olgular: 20 proje, karışık durum, gecikme ve termin. */
function facts(size) {
  return Array.from({ length: size }, (_, index) => {
    const status = index % 7 === 0 ? 'done' : index % 3 === 0 ? 'in_progress' : 'todo';
    return { id: taskId(index + 1), title: `Görev ${index + 1}`, projectId: projectId(index % 20 + 1), status, priority: 'medium', milestone: index % 97 === 0,
      targetFinish: index % 11 === 0 ? null : day((index % 120) - 60), actualFinish: status === 'done' ? day(-(index % 90)) : null, progress: status === 'done' ? 100 : 30,
      plannedHours: index % 3 ? 8 : null, actualHours: index % 4 ? 6 : null,
      budget: index % 5 ? 100 : null, spent: index % 6 ? 40 : null,
      accessLevel: 'FULL', disclosedAssigneeCount: 1, resolvedAssigneeCount: 1, identityBase: true };
  });
}

function populationSets(list) {
  const sets = [['totalCount', list], ['data.totals.total', list]];
  const metric = { open: (f) => f.status !== 'done', done: (f) => f.status === 'done', overdue: (f) => f.status !== 'done' && f.targetFinish && f.targetFinish < TODAY,
    todo: (f) => f.status === 'todo', inProgress: (f) => f.status === 'in_progress', openWithoutTargetFinish: (f) => f.status !== 'done' && !f.targetFinish };
  sets.push(['data.hours.taskCount', list]);
  for (const field of ['plannedHours', 'actualHours', 'budget', 'spent']) {
    sets.push([`data.hours.${field}.tasksWithValue`, list.filter(fact => fact[field] != null)]);
    sets.push([`data.hours.${field}.tasksWithoutValue`, list.filter(fact => fact[field] == null)]);
  }
  for (const [name, test] of Object.entries(metric)) sets.push([`data.totals.${name}`, list.filter(test)]);
  for (let group = 0; group < 20; group += 1) {
    const members = list.filter((fact) => fact.projectId === projectId(group + 1));
    sets.push([`data.groups.${group}.count`, members, projectId(group + 1)]);
    for (const name of ['open', 'overdue', 'done']) sets.push([`data.groups.${group}.${name}`, members.filter(metric[name]), projectId(group + 1)]);
  }
  for (let bucket = 0; bucket < 4; bucket += 1) sets.push([`data.overdueAging.buckets.${bucket}.count`, list.filter((fact) => metric.overdue(fact) && Number(fact.id.slice(-1)) % 4 === bucket)]);
  return sets.filter(([, members]) => members.length);
}

const projects = new Map(Array.from({ length: 20 }, (_, index) => [projectId(index + 1), { projectId: projectId(index + 1), name: `Proje ${index + 1}`, code: `P${index + 1}`, readGrant: true }]));
const assigneesFor = (list) => new Map(list.map((fact, index) => [fact.id, [{ sicil: 900100 + (index % 12), name: `Kişi ${index % 12}`, resolved: true, identityVisible: true }]]));

const report = { node: process.version, cpu: os.cpus()[0]?.model || 'bilinmiyor', cores: os.cpus().length, runs: RUNS, population: [], builder: [] };

for (const size of [100, 1000, 5000, 20000]) {
  const list = facts(size);
  const sets = populationSets(list);
  const assignees = assigneesFor(list);
  const result = await measure(() => buildCardPopulation(async () => { throw new Error('ek okuma beklenmiyor'); }, null, { sets, projects, assignees, today: TODAY }));
  const built = await buildCardPopulation(null, null, { sets, projects, assignees, today: TODAY });
  report.population.push({ tasks: size, sets: sets.length, previewRows: built.rows.size, ...result });
}

/** Kart kurucusu: her kart kayıtlı bir kümeye (30 satır) bağlanır; çapa sayısı kart sayısının 1,5 katı (en çok 96). */
async function builderCase(cardCount) {
  const list = facts(2000);
  const sets = populationSets(list)
    .filter(([field]) => field.startsWith('data.totals.') || field.startsWith('data.groups.'))
    .slice(0, cardCount);
  const assignees = assigneesFor(list);
  const population = await buildCardPopulation(null, null, { sets, projects, assignees, today: TODAY });
  const totals = Object.create(null);
  const groups = [];
  const payload = { tool: 'rota_task_analytics', data: { totals, groups }, complete: true, truncated: false, totalCount: list.length, returnedCount: list.length };
  for (const [field, members, rowKey] of sets) {
    const group = /^data\.groups\.(\d+)\.(count|open|overdue|done)$/.exec(field);
    if (group) {
      const [, index, metric] = group;
      const row = (groups[Number(index)] ||= { key: rowKey });
      row[metric] = members.length;
    } else {
      const total = /^data\.totals\.(total|open|done|overdue|todo|inProgress|openWithoutTargetFinish)$/.exec(field);
      if (!total) throw new Error(`Beklenmeyen ölçüm alanı: ${field}`);
      totals[total[1]] = members.length;
    }
  }
  const entry = { id: 'R1', tool: 'rota_task_analytics', args: {}, round: 1, payload, cardPopulation: population };
  const anchors = Math.min(96, Math.floor(cardCount * 1.5));
  const binds = Array.from({ length: anchors }, (_, index) => {
    const [field, members] = sets[index % sets.length];
    return { type: 'tasks', evidenceId: 'R1', field, count: members.length, title: 'Görevler', tone: 'neutral' };
  });
  const text = binds.map((bind, index) => `**${bindingMark(index + 1)}${bind.count}**`).join(' görev; ');
  const summaries = [{ id: 'R1', generatedAt: '2026-09-30T06:00:00.000Z', partial: false }];
  let descriptor = null;
  const timing = await measure(() => {
    const settled = settleEvidenceBindings({ normalized: `${text} görev.` }, binds);
    descriptor = buildEvidenceCards({ evidenceBindings: settled.evidenceBindings, finalText: settled.normalized, entries: [entry], summaries, citedIds: ['R1'] })?.descriptor || null;
  });
  if (descriptor?.cards.length !== cardCount || descriptor.anchors.length !== anchors) {
    throw new Error(`Ölçüm ${descriptor?.cards.length ?? 0} kart ve ${descriptor?.anchors.length ?? 0} çapa üretti; beklenen ${cardCount} kart ve ${anchors} çapayı üretmedi`);
  }
  const clientInput = JSON.parse(JSON.stringify(descriptor));
  const validation = await measure(() => normalizeEvidenceCards(clientInput));
  report.builder.push({ cards: descriptor?.cards.length || 0, anchors: descriptor?.anchors.length || 0, rows: descriptor?.cards.reduce((sum, card) => sum + (card.items?.length || 0), 0) || 0,
    descriptorChars: descriptor ? JSON.stringify(descriptor).length : 0, build: timing, clientValidation: validation });
}
for (const count of [8, 32, 64]) await builderCase(count);

if (OUT) writeFileSync(OUT, `${JSON.stringify(report, null, 1)}\n`);
process.stdout.write(`${JSON.stringify(report, null, 1)}\n`);
