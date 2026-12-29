// MERGEN Rota · Karar Destek senaryoları: varsayımların modele çevrilmesi, karşılaştırma, toparlanma ve duyarlılık.
import assert from 'node:assert/strict';
import test from 'node:test';

import { bilinenAkis, gorev, kayitlar } from './helpers/akisFixtures.mjs';
import { fitFlow, forecastFlow } from '../src/scheduling/flow/forecast.js';
import { createRandom } from '../src/scheduling/flow/random.js';
import { NEUTRAL, completionShares, recovery, requiredTempo, scenarioInputs, sensitivity } from '../src/scheduling/flow/scenario.js';

const HORIZON = 8;
const flow = (options) => ({ weeks: bilinenAkis({ random: createRandom(31), ...options }), firstWeek: 0 });
const fit = fitFlow(flow({ demand: 12, response: 0.25 }));
const options = { open: 40, planned: new Array(HORIZON).fill(0) };
const run = (assumption, shares) => forecastFlow(fit, { ...options, ...scenarioInputs({ ...NEUTRAL, ...assumption }, HORIZON, shares) });
const base = forecastFlow(fit, options);
const last = (forecast) => forecast.at(-1).open[2];
const mean = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;

test('hiçbir şey değişmeyen senaryo temel öngörünün aynısıdır', () => {
  assert.deepEqual(run({}), base);
  assert.deepEqual(run({ away: ['1'], awayWeeks: 0 }, new Map([['1', 0.4]])), base, 'süresi sıfır olan yokluk bir şey değiştirmez');
});

test('varsayım yalnız kendi haftalarını değiştirir', () => {
  assert.deepEqual(scenarioInputs({ demand: 20, tempo: -10, burst: 15, burstWeek: 3, from: 2 }, 4), {
    demand: [1, 1.2, 1.2, 1.2], tempo: [1, 0.9, 0.9, 0.9], extra: [0, 0, 15, 0]
  });
  const late = run({ tempo: -40, from: 5 });
  assert.deepEqual(late.slice(0, 4), base.slice(0, 4));
  assert.ok(late[4].open[2] > base[4].open[2]);
});

test('tek seferlik iş ve gelen iş artışı elle hesaplanan kadar açık iş ekler', () => {
  // Tempo yüke tepki vermiyorsa eklenen iş ufuk sonunda olduğu gibi durur.
  const rows = Array.from({ length: 20 }, () => ({ incoming: 10, done: 10, change: 0, surprise: 0 }));
  const steady = { rows, pool: 50, pace: 10, response: 0, responseError: 0, incoming: 10, peak: 10 };
  const at = (assumption) => forecastFlow(steady, { ...options, ...scenarioInputs(assumption, HORIZON) }).map((week) => week.open[2]);
  assert.deepEqual(at({}), new Array(8).fill(40));
  assert.deepEqual(at({ burst: 25, burstWeek: 3 }), [40, 40, 65, 65, 65, 65, 65, 65]);
  assert.deepEqual(at({ demand: 20 }), [42, 44, 46, 48, 50, 52, 54, 56]);
  assert.deepEqual(at({ tempo: -20 }), [42, 44, 46, 48, 50, 52, 54, 56]);
  assert.deepEqual(at({ tempo: 20 }), [38, 36, 34, 32, 30, 28, 26, 24]);
});

test('birden çok kişinin yokluğu paylarının toplamı kadar tempo düşürür, süre bitince tempo döner', () => {
  const shares = new Map([['1', 0.25], ['2', 0.15], ['3', 0.6]]);
  const tempoOf = (away) => scenarioInputs({ away, awayWeeks: 3 }, 5, shares).tempo.map((value) => Number(value.toFixed(10)));
  assert.deepEqual(tempoOf(['1']), [0.75, 0.75, 0.75, 1, 1]);
  assert.deepEqual(tempoOf(['1', '2']), [0.6, 0.6, 0.6, 1, 1]);
  assert.deepEqual(tempoOf(['2', '1']), tempoOf(['1', '2']), 'kişilerin seçilme sırası önemsizdir');
  assert.deepEqual(tempoOf(['1', '2', '3']), [0, 0, 0, 1, 1]);
  assert.deepEqual(tempoOf(['yok']), [1, 1, 1, 1, 1], 'payı bilinmeyen kişi tempoyu değiştirmez');
  const [one, two, all] = [['1'], ['1', '2'], ['1', '2', '3']].map((away) => run({ away, awayWeeks: 4 }, shares));
  assert.ok(last(base) < last(one) && last(one) < last(two) && last(two) < last(all));
  assert.equal(Math.max(...all[3].done), 0, 'herkes yokken iş bitmez');
});

test('payları toplamı yuvarlamayla biri aşan ekipte tempo eksiye düşmez', () => {
  assert.deepEqual(scenarioInputs({ away: ['1', '2'], awayWeeks: 1 }, 2, new Map([['1', 0.6], ['2', 0.6]])).tempo, [0, 1]);
});

test('kişinin payı bitirdiği iştir; ortak iş bölünür, sorumlusuz iş yalnız paydaya girer, eski iş sayılmaz', () => {
  const shares = completionShares(kayitlar([
    gorev('a', { created: -20, finish: -5 }), gorev('b', { created: -20, finish: -5, assigneeIds: ['1', '2'] }),
    gorev('c', { created: -20, finish: -5, assigneeIds: ['2'] }), gorev('d', { created: -20, finish: -5, assigneeIds: ['3'] }),
    gorev('acik', { created: -20 }), gorev('sorumlusuz', { created: -20, finish: -5, assigneeIds: [] }), gorev('eski', { created: -200, finish: -150 })
  ]), -83);
  assert.deepEqual([...shares], [['1', 0.3], ['2', 0.3], ['3', 0.2]]);
  assert.equal([...shares.values()].reduce((sum, share) => sum + share, 0), 0.8);
  assert.equal(completionShares([], -83).size, 0);
});

test('senaryolar temel öngörüyle aynı rastgele haftaları yaşar; fark her yolda varsayımdan gelir', () => {
  const more = run({ demand: 30 });
  for (let path = 0; path < base[7].sample.length; path += 1) assert.ok(more[0].sample[path] >= base[0].sample[path], `yol ${path}`);
  const spread = (values) => { const center = mean(values); return Math.sqrt(mean(values.map((value) => (value - center) ** 2))); };
  const paired = Array.from(more[7].sample, (value, path) => value - base[7].sample[path]);
  const other = forecastFlow(fit, { ...options, seed: 'baska', ...scenarioInputs({ demand: 30 }, HORIZON) });
  const unpaired = Array.from(other[7].sample, (value, path) => value - base[7].sample[path]);
  assert.ok(spread(paired) < spread(unpaired) / 2, 'ortak haftalar karşılaştırmanın gürültüsünü azaltır');
  assert.ok(Math.abs(mean(paired) - mean(unpaired)) < 1, 'ama beklenen farkı değiştirmez');
});

test('varsayımın yönü sonucun yönünü belirler', () => {
  const by = (key, values) => values.map((value) => mean(run({ [key]: value })[7].sample));
  const demand = by('demand', [-50, -20, 0, 20, 50]);
  const tempo = by('tempo', [-50, -20, 0, 20, 50]);
  demand.reduce((low, high) => { assert.ok(high > low); return high; });
  tempo.reduce((high, low) => { assert.ok(low < high); return low; });
});

test('toparlanma, ortancanın hedefe indiği ilk hafta ve hedefte olan yolların payıdır', () => {
  const week = (median, sample) => ({ open: [0, 0, median, 0, 0], sample: Float64Array.from(sample) });
  const forecast = [week(12, [12]), week(9, [9]), week(11, [8, 10, 11, 14])];
  assert.deepEqual(recovery(forecast, 10), { week: 2, probability: 0.5 });
  assert.deepEqual(recovery(forecast, 5), { week: null, probability: 0 });
});

test('gereken tempo hedefe yeter, bir puan eksiği yetmez; ulaşılamayan hedefe sayı uydurulmaz', () => {
  const chance = (percent, target) => recovery(run({ tempo: percent }), target).probability;
  for (const target of [15, 22, 30, 36]) {
    const need = requiredTempo(fit, options, { target });
    assert.ok(need, `hedef ${target}`);
    assert.equal(need.probability, chance(need.percent, target));
    assert.ok(need.probability >= 0.8 && chance(need.percent - 1, target) < 0.8, `hedef ${target}: ${need.percent}`);
  }
  const steps = [15, 22, 30, 36].map((target) => requiredTempo(fit, options, { target }).percent);
  assert.deepEqual(steps, [...steps].sort((left, right) => right - left), 'daha düşük hedef daha çok tempo ister');
  assert.equal(requiredTempo(fit, options, { target: 0, limit: 5 }), null);
  assert.ok(requiredTempo(fit, options, { target: 22, confidence: 0.5 }).percent < requiredTempo(fit, options, { target: 22 }).percent);
});

test('duyarlılık, varsayımları geçmişte görülen aralıkla dener ve etkisine göre sıralar', () => {
  const shares = new Map([['7', 0.35], ['8', 0.2]]);
  const rows = sensitivity(fit, options, { shares, names: new Map([['7', 'Aslı Akın']]) });
  assert.deepEqual(rows.map((row) => row.id).sort(), ['away', 'burst', 'demand', 'tempo']);
  rows.reduce((left, right) => { assert.ok(Math.abs(left.outcomes[1] - left.outcomes[0]) >= Math.abs(right.outcomes[1] - right.outcomes[0])); return right; });
  const byId = new Map(rows.map((row) => [row.id, row]));
  assert.deepEqual([byId.get('away').person, byId.get('away').name], ['7', 'Aslı Akın'], 'en çok iş bitiren kişinin yokluğu denenir');
  for (const id of ['demand', 'tempo']) assert.ok(byId.get(id).range[0] < 0 && byId.get(id).range[1] > 0, id);
  assert.ok(byId.get('tempo').outcomes[0] > byId.get('tempo').outcomes[1], 'tempo düşünce açık iş artar');
  assert.equal(byId.get('burst').outcomes[0], last(base));
  assert.equal(byId.get('demand').outcomes[1], last(run({ demand: byId.get('demand').range[1] })));
  assert.deepEqual(sensitivity(fit, options).map((row) => row.id).sort(), ['burst', 'demand', 'tempo'], 'kişi payı yoksa yokluk denenmez');
});

test('geçmişi oynamayan akışta denenmemiş varsayımın aralığı uydurulmaz', () => {
  const weeks = Array.from({ length: 20 }, (_, index) => ({ end: (index - 19) * 7, incoming: 0, planned: 0, done: 0, open: 7 }));
  assert.deepEqual(sensitivity(fitFlow({ weeks, firstWeek: 0 }), { open: 7, planned: [0, 0] }), []);
});

test('en yüksek tempo başarısız olsa da hedefi tutan ilk tam yüzde bulunur', () => {
  const weeks = Array.from({ length: 27 }, (_, i) => ({ planned: 4 + i % 2, done: 4 + i % 2, open: 10, incoming: 0 }));
  const model = fitFlow({ weeks, firstWeek: 0 });
  const input = { open: 10, planned: [0, 0, 4, 4], paths: 100 };
  const chance = (tempo) => recovery(forecastFlow(model, { ...input, ...scenarioInputs({ tempo }, 4) }), 9).probability;
  assert.equal(chance(100), 0);
  assert.equal(chance(50), 1);
  const first = Array.from({ length: 201 }, (_, i) => i - 100).find((value) => chance(value) >= 0.8);
  assert.deepEqual(requiredTempo(model, input, { target: 9 }), { percent: first, probability: chance(first) });
});

test('görünmeyen ortak ve atanmamış iş payı görünür kişiye dağıtılmaz', () => {
  const rows = kayitlar([gorev(1, { finish: -1, assigneeCount: 2 }), gorev(2, { finish: -2, assigneeIds: [] })]);
  assert.equal(completionShares(rows, -3).get('1'), 0.25);
});
