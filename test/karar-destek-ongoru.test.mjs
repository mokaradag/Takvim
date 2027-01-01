// MERGEN Rota · Karar Destek öngörüsü: akış geçmişi, geriye dönük sınama, termin olasılığı, iş yaşı ve denetim sınırları.
import assert from 'node:assert/strict';
import test from 'node:test';

import { TODAY, bilinenAkis, gorev, karistir, kayitlar, poisson } from './helpers/akisFixtures.mjs';
import { changeAnswer, flowAnswer } from '../src/features/decision/decisionText.js';
import { MIN_AT_RISK, workAging } from '../src/scheduling/flow/aging.js';
import { controlChart } from '../src/scheduling/flow/control.js';
import { calibrationBins, countDistribution, deadlineHistory, lateRisk, similarItems, validateDeadlines, wilson } from '../src/scheduling/flow/deadlines.js';
import { backtestFlow, fitFlow, forecastFlow } from '../src/scheduling/flow/forecast.js';
import { HISTORY_START, HISTORY_WEEKS, flowHistory, openItems, plannedArrivals, weekIndex, weeklyFlow, workdayCounter, workdaysBetween } from '../src/scheduling/flow/history.js';
import { flowOutlook, reasonText } from '../src/scheduling/flow/outlook.js';
import { flowPressure } from '../src/scheduling/flow/pressure.js';
import { createRandom, quantile } from '../src/scheduling/flow/random.js';
import { hazardTable, survivalCurve, survivalDay } from '../src/scheduling/flow/survival.js';

const HOLIDAY_FREE = { timezone: 'Europe/Istanbul', workingWeekdays: [1, 2, 3, 4, 5], holidays: [], exceptions: [] };
const workday = workdayCounter(TODAY, HOLIDAY_FREE);
const near = (found, expected, tolerance, message) => assert.ok(Math.abs(found - expected) <= tolerance, `${message ?? 'değer'}: ${found}, beklenen ${expected} ± ${tolerance}`);

/** Gelen, biten, terminsiz, tarihsiz ve yinelenen işlerin karıştığı bir yıllık kayıt. */
/** `gelissiz` verilirse biten işlerden bazılarının da geldiği gün yazılı değildir; böyle haftası olan kayıttan öngörü kurulmaz. */
function karisikGorevler(seed, count = 900, gelissiz = false) {
  const random = createRandom(seed);
  return Array.from({ length: count }, (_, index) => {
    const created = -Math.floor(random() * 420);
    const spent = Math.floor(random() ** 2 * 60);
    const finish = created + spent <= 0 && random() < 0.93 ? created + spent : null;
    const due = random() < 0.05 ? null : created + 2 + Math.floor(random() * 40);
    const series = random() < 0.15;
    return gorev(`g${index}`, {
      created: random() < 0.02 && (gelissiz || finish == null) ? null : series ? created - 30 : created, finish, due, assigneeIds: [String(1 + Math.floor(random() * 5))],
      ...(series ? { recurrenceParentId: 'dizi', recurrenceOccurrenceDate: gorev('x', { due: created }).targetFinish } : {})
    });
  });
}

/* ── Akış geçmişi ────────────────────────────────────────────── */

test('işin geldiği gün Türkiye gününe göre okunur; tekrar kendi gününde gelir', () => {
  const [late, series, waiting, early] = kayitlar([
    { ...gorev('gece', {}), createdAt: '2026-12-27T21:30:00.000Z' },
    gorev('tekrar', { created: -40, recurrenceParentId: 'd', recurrenceOccurrenceDate: '2026-12-24' }),
    gorev('gelecek', { created: -40, recurrenceParentId: 'd', recurrenceOccurrenceDate: '2027-01-05' }),
    gorev('erken', { created: -40, finish: -9, recurrenceParentId: 'd', recurrenceOccurrenceDate: '2026-12-24' })
  ]);
  assert.equal(late.arrival, -1, '00.30 Türkiye saati ertesi gündür');
  assert.equal(series.arrival, -5);
  assert.equal(waiting.arrival, 7);
  assert.equal(early.arrival, -9, 'gününden önce biten tekrar, bittiği günden sonra gelmiş sayılmaz');
  assert.deepEqual(openItems([late, series, waiting, early]).map((item) => item.task.id), ['gece', 'tekrar'], 'günü gelmemiş tekrar açık iş değildir');
});

test('kayıtların anlatamadığı işler hesaptan düşer ve sayısı bildirilir', () => {
  const { items, quality } = flowHistory([
    gorev('kilometre', { created: -5, milestone: true }),
    gorev('bitissiz', { created: -20, status: 'done' }),
    gorev('yarin-bitmis', { created: -20, finish: 1 }),
    gorev('gelissiz', { due: 3 }),
    gorev('terminsiz', { created: -3 }),
    gorev('gecersiz-termin', { created: -3, targetFinish: '2026-02-31' }),
    gorev('ortak', { created: -3, due: 5, assigneeCount: 3 })
  ], TODAY);
  assert.deepEqual(quality, { total: 6, milestones: 1, undatedFinish: 2, undatedArrival: 1, withoutDue: 2, open: 4, hiddenAssignees: 1 });
  assert.deepEqual(items.map((item) => item.task.id), ['gelissiz', 'terminsiz', 'gecersiz-termin', 'ortak']);
});

test('son hafta bugün biter; önceki yedi gün önceki haftadır', () => {
  assert.deepEqual([0, -6, -7, -13, HISTORY_START].map((day) => weekIndex(day)), [51, 51, 50, 50, 0]);
});

test('her haftanın açık işi bir öncekinden gelen ve bitenle tutar, son hafta bugünkü açık iştir', () => {
  for (const seed of [1, 2, 3]) {
    const items = kayitlar(karisikGorevler(seed, 900, true));
    assert.ok(items.some((item) => item.arrival == null) && items.some((item) => item.planned));
    const { weeks } = weeklyFlow(items);
    for (let index = 1; index < weeks.length; index += 1) {
      const { incoming, planned, done, open } = weeks[index];
      assert.equal(open, weeks[index - 1].open + incoming + planned - done, `tohum ${seed}, hafta ${index}`);
    }
    assert.equal(weeks.at(-1).open, openItems(items).length);
  }
});

test('kayıtların başlamadığı hafta sıfır iş değil, kayıt yok demektir', () => {
  const short = weeklyFlow(kayitlar([gorev('a', { created: -30, finish: -10 }), gorev('b', { created: -3 })]));
  assert.equal(short.firstWeek, weekIndex(-30));
  const long = weeklyFlow(kayitlar([gorev('eski', { created: -500 }), gorev('b', { created: -3 })]));
  assert.equal(long.firstWeek, weekIndex(-3), 'pencereden önce gelmiş iş kayıtların başlangıcını öne çekmez');
  assert.equal(long.weeks[0].open, 1, 'ama açılış stokundadır');
  assert.equal(weeklyFlow([]).firstWeek, HISTORY_WEEKS);
});

test('yüklenen geçmişin ne kadar eskiye gittiği sonucu değiştirmez', () => {
  const tasks = karisikGorevler(4).filter((task) => task.actualFinish == null || kayitlar([task])[0].finish >= HISTORY_START);
  const old = Array.from({ length: 80 }, (_, index) => gorev(`eski${index}`, { created: -700 + index, finish: -600 + index, due: -640 + index }));
  const [short, long] = [tasks, [...old, ...tasks]].map((list) => flowOutlook({ tasks: list, today: TODAY, calendar: HOLIDAY_FREE }));
  assert.deepEqual(long.flow, short.flow);
  assert.deepEqual(long.forecast, short.forecast);
  assert.deepEqual(long.backtest, short.backtest);
  assert.deepEqual(long.deadlines, short.deadlines);
  assert.deepEqual(long.risks.map((row) => row.risk), short.risks.map((row) => row.risk));
  assert.deepEqual([...long.aging.curves.values()], [...short.aging.curves.values()]);
});

test('iş günü sayacı hafta sonunu ve tatili saymaz', () => {
  // 25 Aralık 2026 cuma, 28 Aralık pazartesi.
  assert.equal(workdaysBetween(workday, -4, -1), 2);
  assert.equal(workdaysBetween(workday, -3, -2), 0);
  const holiday = workdayCounter(TODAY, { ...HOLIDAY_FREE, holidays: [{ date: '2026-12-28' }] });
  assert.equal(workdaysBetween(holiday, -4, -1), 1);
});

/* ── Öngörü ──────────────────────────────────────────────────── */

const duz = (weeks) => ({ weeks, firstWeek: 0 });
const sabit = (incoming, done, start) => duz(Array.from({ length: 30 }, (_, index) => ({ end: (index - 29) * 7, incoming, planned: 0, done, open: start + (index + 1) * (incoming - done) })));
const planned = (weeks) => new Array(weeks).fill(0);

test('oynamayan akışta öngörü elle hesaplanan değerin kendisidir', () => {
  const level = forecastFlow(fitFlow(sabit(5, 5, 40)), { open: 40, planned: planned(6) });
  for (const week of level) assert.deepEqual(week.open, [40, 40, 40, 40, 40]);
  const flow = sabit(6, 4, 10);
  const growing = forecastFlow(fitFlow(flow), { open: flow.weeks.at(-1).open, planned: planned(4) });
  growing.forEach((week, index) => assert.deepEqual(week.open, new Array(5).fill(70 + 2 * (index + 1))));
});

test('bitirme payı bilinen akışta model payı bulur ve denge düzeyine yaklaşır', () => {
  // Her hafta elde olan işin yarısı biter: denge, gelen iş kadar açık iştir (20).
  let open = 100;
  const weeks = Array.from({ length: 26 }, (_, index) => {
    const incoming = index % 2 ? 16 : 24;
    const done = (open + incoming) / 2;
    open += incoming - done;
    return { end: (index - 25) * 7, incoming, planned: 0, done, open };
  });
  const fit = fitFlow(duz(weeks));
  near(fit.response, 0.5, 1e-9, 'eğim');
  assert.ok(fit.rows.every((row) => Math.abs(row.surprise) < 1e-9));
  const forecast = forecastFlow(fit, { open: 60, planned: planned(12) });
  near(forecast[0].open[2], 40, 2.5, 'ilk hafta (60 + 20) / 2');
  near(forecast.at(-1).open[2], 20, 2, 'denge');
});

test('eksik ya da hiç iş bitmeyen haftalarda sonuç sonlu kalır', () => {
  const idle = fitFlow(sabit(3, 0, 5));
  const forecast = forecastFlow(idle, { open: 95, planned: planned(4) });
  assert.deepEqual(forecast.at(-1).open, new Array(5).fill(107));
  const empty = fitFlow(sabit(0, 0, 0));
  assert.deepEqual(forecastFlow(empty, { open: 0, planned: planned(2) }).at(-1).open, [0, 0, 0, 0, 0]);
});

test('aynı girdi aynı sonucu verir; tohum ve yol sayısı sonucu belirgin oynatmaz', () => {
  const fit = fitFlow(duz(bilinenAkis({ random: createRandom(11) })));
  const options = { open: 30, planned: planned(8) };
  assert.deepEqual(forecastFlow(fit, options), forecastFlow(fit, options));
  assert.notDeepEqual(forecastFlow(fit, options)[7].sample, forecastFlow(fit, { ...options, seed: 'baska' })[7].sample);
  const reference = forecastFlow(fit, { ...options, paths: 40000 })[7].open;
  const width = reference[4] - reference[0];
  for (const seed of ['bir', 'iki', 'üç', 'dört']) {
    forecastFlow(fit, { ...options, seed })[7].open.forEach((value, index) => near(value, reference[index], Math.max(1, width * 0.08), `${seed} yüzdelik ${index}`));
  }
});

test('yüzdelikler sıralıdır, açık iş eksiye düşmez, bilinen tekrarlar kendi haftasında eklenir', () => {
  const fit = fitFlow(duz(bilinenAkis({ random: createRandom(5), demand: 4, response: 0.6 })));
  const forecast = forecastFlow(fit, { open: 3, planned: planned(8) });
  for (const week of forecast) {
    for (const key of ['open', 'incoming', 'done']) week[key].reduce((low, high) => { assert.ok(high >= low); return high; });
    assert.ok(week.sample.every((value) => value >= 0 && Number.isInteger(value)));
  }
  const burst = forecastFlow(fit, { open: 3, planned: [0, 0, 9, 0, 0, 0, 0, 0] });
  assert.deepEqual(burst[1], forecast[1]);
  burst[2].incoming.forEach((value, index) => near(value, forecast[2].incoming[index] + 9, 1e-9));
});

test('üretim kuralı bilinen akışta %80 aralık gerçekleşeni yaklaşık %80 tutar', () => {
  const horizon = 8;
  let [inside, below, size] = [0, 0, 0];
  for (let seed = 1; seed <= 150; seed += 1) {
    const weeks = bilinenAkis({ random: createRandom(seed * 7919), weeks: 60 });
    const known = duz(weeks.slice(0, 60 - horizon));
    const forecast = forecastFlow(fitFlow(known), { open: known.weeks.at(-1).open, planned: planned(horizon), paths: 400, seed: String(seed) });
    for (const step of [0, 3, 7]) {
      const actual = weeks[60 - horizon + step].open;
      if (actual >= forecast[step].open[0] && actual <= forecast[step].open[4]) inside += 1;
      if (actual < forecast[step].open[2]) below += 1;
      size += 1;
    }
  }
  near(inside / size, 0.8, 0.06, '%80 aralığın payı');
  near(below / size, 0.5, 0.08, 'ortancanın altında kalan pay');
});

test('geçmiş bir haftanın ölçüleri sonraki haftaları görmez', () => {
  const weeks = bilinenAkis({ random: createRandom(3) });
  const changed = weeks.map((week, index) => (index > 30 ? { ...week, incoming: 999, done: 0, open: 9999 } : week));
  assert.deepEqual(fitFlow(duz(changed), 30), fitFlow(duz(weeks), 30));
  const items = kayitlar([gorev('dizi', { created: -10, recurrenceParentId: 'd', recurrenceOccurrenceDate: '2026-12-31' })]);
  assert.deepEqual(plannedArrivals(items, 4), [1, 0, 0, 0]);
  assert.deepEqual(plannedArrivals(items, 4, -14), planned(4), 'on gün önce kurulan dizi iki hafta önce bilinmiyordu');
  assert.deepEqual(plannedArrivals(items, 4, -7), [0, 1, 0, 0]);
});

test('geriye dönük sınama, dengesine dönen akışta tabanı geçer; rastgele yürüyüşte geçtiğini söylemez', () => {
  const skills = (response) => Array.from({ length: 12 }, (_, seed) => backtestFlow([], duz(bilinenAkis({ random: createRandom(900 + seed), response, demand: 10, noise: 2 }))));
  const mean = (rows) => rows.reduce((sum, row) => sum + row.skill, 0) / rows.length;
  const reverting = skills(0.6);
  assert.ok(mean(reverting) > 0.1, `dengesine dönen akış: ${mean(reverting)}`);
  assert.ok(reverting.every((row) => row.origins === 38 && row.coverage > 0.6 && row.coverage <= 1));
  const random = createRandom(77);
  let open = 200;
  const walk = duz(Array.from({ length: 52 }, (_, index) => {
    const [incoming, done] = [poisson(10, random), poisson(10, random)];
    open += incoming - done;
    return { end: (index - 51) * 7, incoming, planned: 0, done, open };
  }));
  assert.ok(backtestFlow([], walk).skill < 0.1);
  assert.deepEqual(backtestFlow([], { ...walk, firstWeek: 45 }), { origins: 0, coverage: null, skill: null }, 'sınanamayan geçmişte başarı uydurulmaz');
});

/* ── Termin olasılığı ────────────────────────────────────────── */

test('gecikme olasılığı benzer işlerin payıdır; küçük örnek genel paya yaklaştırılır', () => {
  // On benzer iş: 14 gün tanınmış, üçü geç bitmiş; hepsi termine beş iş günü kala açıktı.
  const past = Array.from({ length: 10 }, (_, index) => gorev(`b${index}`, { created: -74 - index * 7, due: -60 - index * 7, finish: index < 3 ? -58 - index * 7 : -60 - index * 7 }));
  const items = kayitlar([...past, gorev('acik', { created: -8, due: 6 })]);
  const open = items.at(-1);
  const history = deadlineHistory(items, workday);
  const risk = lateRisk(history, open, workday);
  assert.equal(risk.size, 10);
  assert.equal(risk.late, 3);
  near(risk.probability, (3 + 4 * (4 / 12)) / 14, 1e-12);
  assert.ok(risk.low < risk.probability && risk.high > risk.probability);
  assert.equal(similarItems(history, open, risk).length, 10);
});

test('bitmiş ya da geç gelmiş iş, "bu kadar gün kala açık" sorusunun yanıtına karışmaz', () => {
  const early = Array.from({ length: 6 }, (_, index) => gorev(`e${index}`, { created: -60, due: -40, finish: -58 }));
  const late = Array.from({ length: 6 }, (_, index) => gorev(`l${index}`, { created: -60, due: -40, finish: -35 }));
  const series = Array.from({ length: 6 }, (_, index) => gorev(`s${index}`, { created: -60, due: -40, finish: -40, recurrenceParentId: 'd', recurrenceOccurrenceDate: '2026-10-30' }));
  const items = kayitlar([...early, ...late, ...series, gorev('acik', { created: -18, due: 2 })]);
  const risk = lateRisk(deadlineHistory(items, workday), items.at(-1), workday);
  assert.deepEqual([risk.size, risk.late], [6, 6], 'erken biten altı iş terminine üç gün kala açık değildi');
});

test('terminini açık geçmiş iş dışarıda bırakılmaz, gecikmiş sayılır', () => {
  const items = kayitlar([gorev('geciken', { created: -40, due: -10 }), gorev('zamaninda', { created: -40, due: -10, finish: -10 })]);
  assert.deepEqual(deadlineHistory(items, workday).rows.map((row) => row.late), [true, false]);
  assert.equal(lateRisk(deadlineHistory(items, workday), items[0], workday).probability, 1);
});

test('14 gün içindeki teslimler öngörü süresinden bağımsız sayılır', () => {
  const tasks = [0, 3, 9, 13, 14, 20].map((due) => gorev(`t${due}`, { created: -10, due }));
  for (const horizon of [1, 2, 8]) assert.equal(flowOutlook({ tasks, today: TODAY, horizon }).soon.total, 4, `${horizon} hafta`);
});

test('termini ya da benzeri olmayan işe olasılık yazılmaz', () => {
  const items = kayitlar([gorev('terminsiz', { created: -5 }), gorev('gelissiz', { due: 5 }), gorev('benzersiz', { created: -5, due: 5 })]);
  const history = deadlineHistory(items, workday);
  for (const item of items) assert.equal(lateRisk(history, item, workday), null, item.task.id);
});

/** Termine `left` iş günü kala açık işin o gün bitme payı; bütün sınama işleri bu kurala uyar. */
const gunlukPay = (left) => (left <= 0 ? 0.18 : left <= 2 ? 0.38 : left <= 5 ? 0.16 : 0.05);
/** Kuralın kendisinden hesaplanan gerçek gecikme olasılığı. */
const gercekOlasilik = (left) => Array.from({ length: left }, (_, index) => 1 - gunlukPay(index + 1)).reduce((product, share) => product * share, 1);

function bilinenTerminler(seed) {
  const random = createRandom(seed);
  const tasks = [];
  for (let day = -400; day <= 0; day += 1) {
    if (workday(day) === workday(day - 1)) continue;
    for (let count = poisson(3, random); count > 0; count -= 1) {
      let due = day + [2, 5, 9, 14, 30][Math.floor(random() * 5)];
      while (workday(due) === workday(due - 1)) due -= 1;
      due = Math.max(due, day);
      let finish = null;
      for (let at = day; at <= 0 && finish == null; at += 1) {
        const left = workday(due) - workday(at - 1);
        if (workday(at) !== workday(at - 1) && random() < gunlukPay(left)) finish = at;
      }
      tasks.push(gorev(`t${tasks.length}`, { created: day, due, finish }));
    }
  }
  return tasks;
}

test('geçmiş bir günün olasılığı, yalnız o gün bilinen kayıtlarla kurulan olasılığın aynısıdır', () => {
  const all = kayitlar(bilinenTerminler(21));
  let compared = 0;
  for (const asOf of [-140, -105, -70, -35]) {
    const known = all.filter((item) => item.created <= asOf).map((item) => ({ ...item, finish: item.finish > asOf ? null : item.finish }));
    const [full, censored] = [deadlineHistory(all, workday, asOf), deadlineHistory(known, workday, asOf)];
    for (const item of known) {
      if (item.finish != null || item.due <= asOf || item.due > asOf + 14) continue;
      assert.deepEqual(lateRisk(full, item, workday, asOf + 1), lateRisk(censored, item, workday, asOf + 1));
      compared += 1;
    }
  }
  assert.ok(compared > 30, `karşılaştırılan iş: ${compared}`);
});

test('bulunan olasılık, işleri üreten kuralın gerçek olasılığına yakındır', () => {
  let [error, bias, size] = [0, 0, 0];
  for (let seed = 1; seed <= 16; seed += 1) {
    const items = kayitlar(bilinenTerminler(seed * 311));
    const history = deadlineHistory(items, workday);
    for (const item of openItems(items)) {
      if (item.due < 0) continue;
      const risk = lateRisk(history, item, workday);
      const gap = risk.probability - gercekOlasilik(risk.left);
      error += Math.abs(gap);
      bias += gap;
      size += 1;
    }
  }
  assert.ok(size > 200, `ölçülen iş: ${size}`);
  near(bias / size, 0, 0.03, 'yanlılık');
  assert.ok(error / size < 0.05, `ortalama mutlak hata ${error / size}`);
});

test('geriye dönük sınamada söylenen olasılık gerçekleşen payla tutar ve tabanı geçer', () => {
  const bins = [];
  for (let seed = 1; seed <= 10; seed += 1) {
    const result = validateDeadlines(kayitlar(bilinenTerminler(seed * 991)), workday);
    assert.equal(result.bins.reduce((sum, bin) => sum + bin.size, 0), result.size);
    assert.ok(result.skill > 0, `tohum ${seed}: ${result.skill}`);
    bins.push(...result.bins);
  }
  bins.sort((left, right) => left.predicted - right.predicted);
  for (let at = 0; at < bins.length; at += 10) {
    const rows = bins.slice(at, at + 10);
    const size = rows.reduce((sum, row) => sum + row.size, 0);
    const [predicted, observed] = ['predicted', 'observed'].map((key) => rows.reduce((sum, row) => sum + row[key] * row.size, 0) / size);
    near(observed, predicted, 0.06, `%${Math.round(predicted * 100)} denen grup`);
  }
});

test('sınanacak termin yoksa başarı sıfır değil, bilinmiyordur', () => {
  assert.deepEqual(validateDeadlines([], workday), { size: 0, brier: null, baseline: null, skill: null, bins: [] });
  assert.deepEqual(calibrationBins([]), []);
});

test('Wilson aralığının uçları kendi denklemini sağlar', () => {
  for (const [share, size] of [[0, 5], [0.2, 10], [0.5, 40], [0.97, 200], [1, 8]]) {
    const { low, high } = wilson(share, size);
    assert.ok(low >= 0 && high <= 1 && low <= share && high >= share);
    for (const edge of [low, high]) near((share - edge) ** 2, (1.2816 ** 2 * edge * (1 - edge)) / size, 1e-12);
  }
});

test('geciken sayısının dağılımı bütün olasılıkların tek tek sayımıyla aynıdır', () => {
  const random = createRandom(13);
  for (let trial = 0; trial < 20; trial += 1) {
    const chances = Array.from({ length: 9 }, () => random());
    const exact = new Array(10).fill(0);
    for (let mask = 0; mask < 512; mask += 1) {
      let share = 1;
      let count = 0;
      chances.forEach((chance, index) => { const on = (mask >> index) & 1; share *= on ? chance : 1 - chance; count += on; });
      exact[count] += share;
    }
    const at = (level) => { let total = 0; return exact.findIndex((share) => { total += share; return total >= level; }); };
    const { expected, low, high } = countDistribution(chances);
    near(expected, exact.reduce((sum, share, count) => sum + share * count, 0), 1e-9);
    assert.deepEqual([low, high], [at(0.1), at(0.9)]);
  }
  assert.deepEqual(countDistribution([]), { expected: 0, low: 0, high: 0 });
  assert.deepEqual(countDistribution([1, 1, 0]), { expected: 2, low: 2, high: 2 });
});

/* ── Süre, yaş, olağandışılık, birikim ───────────────────────── */

test('sağkalım eğrisi bilinen örneğin basılı değerlerini verir', () => {
  // Freireich ve ark. (1963) 6-MP kolu; yıldızlı gözlemler kesilmiştir.
  const events = [6, 6, 6, 7, 10, 13, 16, 22, 23];
  const cut = [6, 9, 10, 11, 17, 19, 20, 25, 32, 32, 34, 35];
  const points = survivalCurve(hazardTable([...events.map((exit) => ({ enter: 1, exit, event: true })), ...cut.map((exit) => ({ enter: 1, exit, event: false }))], 1, 40));
  for (const [day, share] of [[6, 0.857], [7, 0.807], [10, 0.753], [13, 0.69], [16, 0.627], [22, 0.538], [23, 0.448]]) near(points[day - 1].survival, share, 0.0006, `gün ${day}`);
  assert.equal(survivalDay(points, 0.5), 23);
  assert.equal(survivalDay(points, 0.1), null, 'inilmeyen pay için gün uydurulmaz');
  for (const point of points) assert.ok(point.low <= point.survival && point.high >= point.survival && point.low >= 0 && point.high <= 1);
});

test('kesilen ve gözlem öncesi gelen işler süreyi kısa göstermez', () => {
  // Her gün %5 olasılıkla biten iş: ortanca ömür ln 0,5 / ln 0,95 ≈ 13,5 gün.
  const random = createRandom(2024);
  const spells = [];
  const finished = [];
  for (let index = 0; index < 6000; index += 1) {
    const arrival = -Math.floor(random() * 300);
    let length = 1;
    while (random() >= 0.05) length += 1;
    const [end, start] = [arrival + length - 1, -120];
    if (end < start) continue;
    spells.push({ enter: Math.max(1, start - arrival + 1), exit: Math.min(end, 0) - arrival + 1, event: end <= 0 });
    if (end <= 0 && arrival >= -20) finished.push(length);
  }
  const median = survivalDay(survivalCurve(hazardTable(spells, 1, 200)), 0.5);
  near(median, 14, 1, 'ortanca ömür');
  const naive = quantile(Float64Array.from(finished).sort(), 0.5);
  assert.ok(naive < median - 3, `yalnız bitmişlerin ortancası (${naive}) yanıltır`);
});

test('olağandan uzun süren iş, benzerlerinin en çok onda birinin ulaştığı yaştadır', () => {
  const done = Array.from({ length: 40 }, (_, index) => gorev(`d${index}`, { created: -100, finish: -100 + (index % 10) }));
  const items = kayitlar([...done, gorev('eski', { created: -90 }), gorev('yeni', { created: -1 }), gorev('gelissiz', {})]);
  const { rows, curves } = workAging(items, openItems(items), workday);
  const byId = new Map(rows.map((row) => [row.item.task.id, row]));
  assert.deepEqual([...byId.keys()].sort(), ['eski', 'yeni'], 'geliş günü bilinmeyen işin yaşı yoktur');
  assert.deepEqual([byId.get('eski').share, byId.get('eski').unusual], [null, false], 'o yaşa ulaşan benzer iş ondan az; sonuç söylenmez');
  assert.deepEqual([byId.get('yeni').age, byId.get('yeni').unusual], [2, false]);
  assert.ok(byId.get('yeni').share > 0.8);
  assert.equal(curves.get(false).size, 40);
  const long = kayitlar([...done, ...Array.from({ length: MIN_AT_RISK + 2 }, (_, index) => gorev(`u${index}`, { created: -60 })), ...Array.from({ length: 200 }, (_, index) => gorev(`k${index}`, { created: -80, finish: -79 }))]);
  const aged = workAging(long, openItems(long), workday).rows;
  assert.ok(aged.every((row) => row.unusual && row.share > 0 && row.share < 0.1));
});

test('tek uç hafta sınırı genişletip kendini gizleyemez; sekiz haftalık kayma ayrıca söylenir', () => {
  const calm = [10, 12, 11, 9, 10, 11, 12, 10, 9, 11, 10, 12];
  assert.deepEqual(controlChart(calm).signals, []);
  const spike = controlChart([...calm, 40, ...calm]);
  assert.deepEqual(spike.signals, [{ index: 12, kind: 'spike', side: 1 }]);
  assert.ok(spike.high < 20);
  const shifted = controlChart([...calm, ...calm.map((value) => value - 4), ...calm]);
  assert.ok(shifted.signals.some((signal) => signal.kind === 'shift' && signal.side === -1));
  assert.equal(controlChart(calm.slice(1)), null, 'on bir hafta sınır kurmaya yetmez');
  assert.equal(controlChart([0, 0, 1, 0, 0, 0, 2, 0, 0, 1, 0, 0, 0, 0]), null, 'çoğu haftası boş sayıda olağan aralık söylenmez');
  // Haftaların yarısından çoğu aynıysa değişimin ortancası sıfırdır; sınır ortalamadan kurulur, sıradan hafta uyarı olmaz.
  const mostlySame = controlChart([2, 2, 2, 3, 2, 2, 2, 1, 2, 2, 2, 3, 2, 2]);
  assert.ok(mostlySame.high >= 3 && mostlySame.low <= 1, `${mostlySame.low}–${mostlySame.high}`);
  assert.deepEqual(mostlySame.signals, []);
});

test('olağan oynamada yanlış uyarı seyrektir', () => {
  const random = createRandom(99);
  let [flagged, total] = [0, 0];
  for (let trial = 0; trial < 200; trial += 1) {
    const chart = controlChart(Array.from({ length: 26 }, () => poisson(20, random)));
    flagged += chart.signals.length;
    total += 26;
  }
  assert.ok(flagged / total < 0.04, `yanlış uyarı payı ${flagged / total}`);
});

test('birikim, net akışın %80 aralığı sıfırın üstündeyse söylenir', () => {
  const week = (incoming, done, open = 50) => ({ incoming, planned: 0, done, undated: 0, open });
  const weeks = (rows) => ({ weeks: rows, firstWeek: 0 });
  // Farklar 1 ve 3: ortalama 2, sapma √(12/11), aralık 1,363 · sapma / √12.
  const growing = flowPressure(weeks(Array.from({ length: 12 }, (_, index) => week(index % 2 ? 6 : 8, 5))));
  assert.equal(growing.state, 'growing');
  near(growing.net, 2, 1e-12);
  near(growing.high - growing.net, 1.363 * Math.sqrt(12 / 11 / 12), 1e-12);
  assert.equal(growing.weeksOfWork, 10);
  assert.equal(flowPressure(weeks(Array.from({ length: 12 }, (_, index) => week(index % 2 ? 0 : 11, 5)))).state, 'steady', 'oynama birikim diye söylenmez');
  assert.equal(flowPressure(weeks(Array.from({ length: 12 }, (_, index) => week(2, 5 + (index % 2))))).state, 'shrinking');
  const idle = flowPressure(weeks(Array.from({ length: 12 }, () => week(1, 0, 12))));
  assert.equal(idle.weeksOfWork, null);
  const unknown = flowPressure({ weeks: Array.from({ length: 12 }, () => week(1, 1)), firstWeek: 1 });
  assert.deepEqual([unknown.state, unknown.net], ['unknown', undefined]);
});

test('gelişi bilinmeyen kolun bitirme temposu ve kaç haftalık işi olduğu kaybolmaz', () => {
  const flow = { weeks: Array.from({ length: 12 }, () => ({ incoming: 0, planned: 0, done: 5, undated: 5, open: 50 })), firstWeek: 0, arrivals: 0 };
  const { state, net, done, weeksOfWork } = flowPressure(flow);
  assert.deepEqual([state, net, done, weeksOfWork], ['unknown', undefined, 5, 10]);
});

test('yalnız bitişi bilinen geçmiş, işler eriyor diye okunmaz', () => {
  const flow = weeklyFlow(kayitlar(Array.from({ length: 40 }, (_, index) => gorev(`b${index}`, { finish: -index * 5 }))));
  assert.equal(flow.arrivals, 0);
  assert.equal(flowPressure(flow).state, 'unknown');
  const dated = weeklyFlow(kayitlar(Array.from({ length: 40 }, (_, index) => gorev(`g${index}`, { created: -index * 5 - 3, finish: -index * 5 }))));
  assert.notEqual(flowPressure(dated).state, 'unknown');
});

test('gösterilen haftalardan önce bitmiş işin geliş günü, bu haftaların eridiğine kanıt olmaz', () => {
  const bitenler = (gelis) => Array.from({ length: 12 }, (_, index) => gorev(`b${index}`, { created: gelis, finish: -index * 7 }));
  const eski = gorev('eski', { created: -140, finish: -140 });
  const bilinmeyen = weeklyFlow(kayitlar([eski, ...bitenler(null)]));
  assert.equal(bilinmeyen.arrivals, 1, 'eski işin gelişi biliniyor');
  assert.equal(flowPressure(bilinmeyen).state, 'unknown');
  assert.equal(flowPressure(weeklyFlow(kayitlar([eski, ...bitenler(-120)]))).state, 'shrinking', 'gelişi bilinen birikmiş iş gerçekten eriyor');
});

/* ── Ortak sonuç ─────────────────────────────────────────────── */

test('yetersiz geçmişte öngörü sıfır değil, yoktur; gerekçesi yazılır', () => {
  const empty = flowOutlook({ tasks: [], today: TODAY });
  assert.equal(empty.readiness.state, 'insufficient');
  assert.deepEqual(empty.readiness.reasons.map((reason) => reason.id), ['weeks', 'finished']);
  for (const key of ['forecast', 'fit', 'backtest', 'control']) assert.equal(empty[key], null, key);
  assert.deepEqual([empty.soon.total, empty.late.length, empty.aging.rows.length], [0, 0, 0]);
  const young = flowOutlook({ tasks: Array.from({ length: 60 }, (_, index) => gorev(`g${index}`, { created: -(index % 50), finish: index % 50 > 8 ? -2 : null })), today: TODAY });
  assert.deepEqual(young.readiness.reasons.map((reason) => reason.id), ['weeks']);
  assert.equal(reasonText(young.readiness.reasons[0]), 'Kayıtlar 8 haftalık; öngörü için en az 12 hafta gerekir.');
});

test('haftalık tempo dört haftadan sonra söylenir; gelişi hiç bilinmeyen işte gelen sayı sıfır yazılmaz', () => {
  const ortak = (tasks) => flowOutlook({ tasks, today: TODAY });
  const alti = ortak(Array.from({ length: 6 }, (_, index) => gorev(`g${index}`, { created: -7 * index - 1, finish: -7 * index })));
  assert.equal(alti.recent.length, 6);
  assert.deepEqual(alti.pace, { incoming: 1, done: 1 });
  assert.equal(flowAnswer(alti), 'Haftada 1 iş geliyor, 1 iş bitiyor');
  assert.equal(ortak(Array.from({ length: 3 }, (_, index) => gorev(`g${index}`, { created: -7 * index - 1, finish: -7 * index }))).pace, null);
  const gelissiz = ortak(Array.from({ length: 12 }, (_, index) => gorev(`b${index}`, { finish: -7 * index })));
  assert.deepEqual(gelissiz.pace, { incoming: null, done: 1 });
  assert.equal(flowAnswer(gelissiz), 'Haftada 1 iş bitiyor; bazı işlerin geldiği gün yazılı değil');
  const eskiAcik = ortak([gorev('eski', { created: -100 }), ...Array.from({ length: 12 }, (_, index) => gorev(`b${index}`, { finish: -7 * index }))]);
  assert.deepEqual(eskiAcik.pace, { incoming: null, done: 1 }, 'bu haftalardan önce gelen iş, bitenlerin gelişini bilinir kılmaz');
});

test('eski bir açık iş kayıtları uzun göstermez', () => {
  const recent = Array.from({ length: 38 }, (_, index) => gorev(`g${index}`, { created: -56 + Math.floor(index / 4) * 7 - (index >= 32 ? 28 : 0), finish: index < 32 ? -55 + Math.floor(index / 4) * 7 : null }));
  const [plain, withOld] = [recent, [...recent, gorev('eski', { created: -400 })]].map((tasks) => flowOutlook({ tasks, today: TODAY }));
  assert.deepEqual([withOld.readiness.state, withOld.weeks, withOld.forecast], ['insufficient', plain.weeks, null]);
  assert.equal(withOld.open.length, plain.open.length + 1);
});

test('geçmişte hiç sınanamayan öngörü tam güvenle sunulmaz', () => {
  const bulk = (created) => [...Array.from({ length: 30 }, (_, index) => gorev(`t${index}`, { created: created(-7 * index - 1), finish: -7 * index - 1 })), gorev('acik', { created: -1 })];
  const late = flowOutlook({ tasks: bulk(() => 0), today: TODAY });
  assert.ok(late.forecast);
  assert.equal(late.backtest.origins, 0);
  assert.equal(late.readiness.state, 'limited');
  assert.ok(late.readiness.reasons.some((reason) => reason.id === 'untested'));
  const known = flowOutlook({ tasks: bulk((finish) => finish - 1), today: TODAY });
  assert.ok(known.backtest.origins > 0 && !known.readiness.reasons.some((reason) => reason.id === 'untested'));
});

test('sınırlı güvenin her gerekçesi ayrı söylenir', () => {
  const tasks = karisikGorevler(6).map((task, index) => (index % 6 ? task : { ...task, status: 'done', actualFinish: null }));
  const outlook = flowOutlook({ tasks, today: TODAY, partial: 2 });
  assert.equal(outlook.readiness.state, 'limited');
  const reasons = outlook.readiness.reasons.map((reason) => reason.id);
  assert.ok(reasons.includes('undated') && reasons.includes('partial'), reasons.join());
  for (const id of ['weeks', 'inactive', 'finished', 'short', 'untested', 'skill', 'coverage', 'undated', 'partial']) {
    const sentence = reasonText({ id, value: 0.5, needed: 12 });
    assert.ok(sentence.length > 1 && sentence.trimStart() === sentence && sentence.endsWith('.') && !sentence.includes('\n'));
  }
});

test('haftalardan birinin gelişi bilinmiyorsa gelen işe dayanan hiçbir sonuç söylenmez', () => {
  const haftalik = (gelissiz) => Array.from({ length: 30 }, (_, week) => [0, 1].map((index) => gorev(`h${week}-${index}`, { created: gelissiz(week) ? null : -7 * week - 1, finish: -7 * week }))).flat();
  const bak = (gelissiz) => flowOutlook({ tasks: haftalik(gelissiz), today: TODAY });
  const tam = bak(() => false);
  assert.ok(tam.forecast && tam.pace.incoming === 2 && flowPressure(tam.flow).state === 'steady');
  const durumlar = { 'iki haftada bir': (week) => week % 2, 'son hafta': (week) => week === 0, 'son sekiz hafta': (week) => week < 8, 'yalnız eski haftalar': (week) => week > 20 };
  for (const [ad, gelissiz] of Object.entries(durumlar)) {
    const sonuc = bak(gelissiz);
    const { forecast, readiness, pace, control, flow } = sonuc;
    assert.deepEqual([forecast, readiness.reasons[0].id], [null, 'arrivals'], ad);
    assert.equal(control?.incoming ?? null, null, ad);
    const yanit = changeAnswer(sonuc, TODAY);
    assert.ok(!yanit.includes('gelen') && yanit.endsWith('bazı işlerin geldiği gün yazılı değil'), ad);
    const yakin = ad !== 'yalnız eski haftalar';
    assert.deepEqual([pace.incoming, pace.done, flowPressure(flow).state === 'unknown'], [yakin ? null : 2, 2, yakin], ad);
  }
  const eski = bak((week) => week > 26);
  assert.ok(eski.forecast && eski.control.incoming, 'hesabın okumadığı haftadaki eksik sonucu gizlemez');
  assert.ok(!changeAnswer(eski, TODAY).includes('yazılı değil'));
});

test('haftada bitenlerden birinin bile gelişi bilinmiyorsa gelen iş eksik sayıyla söylenmez; biten iş söylenir', () => {
  const haftalik = (gelissiz) => Array.from({ length: 30 }, (_, week) => [0, 1].map((index) => gorev(`k${week}-${index}`, { created: gelissiz(week, index) ? null : -7 * week - 1, finish: -7 * week }))).flat();
  const bak = (gelissiz) => flowOutlook({ tasks: haftalik(gelissiz), today: TODAY });
  const tam = bak(() => false);
  assert.deepEqual([tam.pace, flowPressure(tam.flow).state], [{ incoming: 2, done: 2 }, 'steady']);
  for (const gelissiz of [(_, index) => index === 1, (week, index) => week === 3 && index === 1]) {
    const { forecast, readiness, pace, control, flow } = bak(gelissiz);
    assert.deepEqual([forecast, readiness.reasons[0].id, pace, control?.incoming ?? null], [null, 'arrivals', { incoming: null, done: 2 }, null]);
    const { state, net, done } = flowPressure(flow);
    assert.deepEqual([state, net, done], ['unknown', undefined, 2], 'eksik gelen, eriyor diye okunmaz');
  }
});

test('öngörünün okumadığı ilk haftadaki eksik geliş öngörüyü kaldırmaz', () => {
  const haftalik = (gelissiz) => Array.from({ length: 12 }, (_, week) => [0, 1].map((index) => gorev(`i${week}-${index}`, { created: gelissiz(week) ? null : -7 * week, finish: -7 * week }))).flat();
  const bak = (gelissiz) => flowOutlook({ tasks: haftalik(gelissiz), today: TODAY });
  const [tam, ilk, ikinci] = [() => false, (week) => week === 11, (week) => week === 10].map(bak);
  assert.equal(tam.weeks, 12);
  assert.deepEqual(ilk.forecast, tam.forecast);
  assert.ok(ilk.forecast);
  assert.equal(ikinci.forecast, null, 'okuduğu haftadaki eksik ise kaldırır');
});

test('okuduğu haftalarda hiç iş gelip bitmediyse eski kayıtlardan öngörü kurulmaz', () => {
  for (const created of [null, -290]) {
    const bitenler = Array.from({ length: 20 }, (_, index) => gorev(`b${index}`, { created, finish: -280 }));
    const { forecast, finished, readiness } = flowOutlook({ tasks: [gorev('acik', { created: -350 }), ...bitenler], today: TODAY });
    assert.deepEqual([finished, forecast, readiness.state, readiness.reasons.map(({ id }) => id)], [20, null, 'insufficient', ['inactive']]);
    assert.equal(reasonText(readiness.reasons[0]), 'Son 26 haftada günü bilinen gelen ya da biten iş yok; öngörü için en az 12 haftalık kayıt gerekir.');
  }
});

test('kayıtların ilk haftasında gelip biten işler varken yalnız öngörünün okuduğu haftalar için iş yok denir', () => {
  const tasks = Array.from({ length: 20 }, (_, index) => gorev(`k${index}`, { created: -91, finish: -91 }));
  const { weeks, readiness } = flowOutlook({ tasks, today: TODAY });
  assert.deepEqual(readiness.reasons.map(({ id, value }) => [id, value]), [['inactive', weeks - 1]]);
  assert.ok(weeks < 26 && reasonText(readiness.reasons[0]).startsWith(`Son ${weeks - 1} haftada`));
});

test('görevlerin sırası sonucu değiştirmez', () => {
  const tasks = karisikGorevler(8);
  const [first, second] = [tasks, karistir(tasks, 5)].map((list) => flowOutlook({ tasks: list, today: TODAY }));
  assert.ok(first.forecast);
  assert.deepEqual(second.forecast, first.forecast);
  assert.deepEqual(second.backtest, first.backtest);
  assert.deepEqual(second.soon, first.soon);
  near(second.deadlines.brier, first.deadlines.brier, 1e-12);
  assert.deepEqual(second.risks.map((row) => row.risk?.probability), first.risks.map((row) => row.risk?.probability));
});

test('öngörü girdiyi değiştirmez', () => {
  const tasks = karisikGorevler(9, 200).map((task) => Object.freeze({ ...task, assigneeIds: Object.freeze(task.assigneeIds) }));
  assert.doesNotThrow(() => flowOutlook({ tasks: Object.freeze(tasks), today: TODAY }));
});

test('benzer örneği olmayan teslim sıfır gecikme olarak sayılmaz', () => {
  const tasks = [gorev(1, { created: -240, due: 1 }), gorev(2, { created: -6, due: -4, finish: -3 })];
  const result = flowOutlook({ tasks, today: TODAY });
  assert.deepEqual(result.soon, { total: 1, measured: 0, unknown: 1, expected: null, low: null, high: null });
  const mixed = flowOutlook({ tasks: [...tasks, gorev(3, { created: -2, due: 0 })], today: TODAY });
  assert.equal(mixed.soon.measured, 1);
  assert.equal(mixed.soon.unknown, 1);
  assert.equal(mixed.soon.expected, mixed.risks[0].risk.probability);
});

test('geçici boş risk kümesinden sonra gecikmeli giriş hesaba katılır', () => {
  const table = hazardTable([{ enter: 1, exit: 1, event: false }, { enter: 3, exit: 3, event: true }], 1, 3);
  assert.deepEqual(survivalCurve(table).map(({ atRisk, survival }) => [atRisk, survival]), [[1, 1], [0, 1], [1, 0]]);
});

test('pazartesi başında cumartesi biten iş kapalı, gün içinde biten iş açıktır', () => {
  const rows = kayitlar([-10, -8, -7].map((finish) => gorev(finish, { created: -11, finish, due: -8 })));
  const history = deadlineHistory(rows, workday);
  const [current] = kayitlar([gorev('açık', { created: -4, due: -1 })]);
  const risk = lateRisk(history, current, workday, -1);
  assert.deepEqual([risk.size, risk.late], [2, 1]);
});

test('sorunun sorulduğu gün tatilse o gün açık olan işler sayılır', () => {
  // 27 Aralık 2026 pazardır; geçmişteki aynı pazarlar ve cumartesiler ondan 7 gün öncedir.
  const sunday = new Date(2026, 11, 27);
  const day = (value) => value - 2;
  const past = (id, finish, week) => gorev(`${id}${week}`, { created: day(-7 * week - 5), due: day(-7 * week + 1), finish: day(-7 * week + finish) });
  const weeks = Array.from({ length: 10 }, (_, index) => index + 1);
  const current = gorev('acik', { created: day(-5), due: day(1) });
  const risk = (tasks) => flowOutlook({ tasks: [...tasks, current], today: sunday, calendar: HOLIDAY_FREE }).risks.find(({ item }) => item.task.id === 'acik').risk;
  const late = weeks.map((week) => past('gec', 3, week));
  const found = risk([...weeks.map((week) => past('pazar', 0, week)), ...late]);
  assert.deepEqual([found.size, found.late], [20, 10], 'pazar biten iş, pazar başında açıktı');
  const saturday = risk([...weeks.map((week) => past('cumartesi', -1, week)), ...late]);
  assert.deepEqual([saturday.size, saturday.late], [10, 10], 'cumartesi biten iş, pazar başında kapalıydı');
});

test('hafta sonunun o gününde daha gelmemiş iş karşılaştırmaya girmez', () => {
  // Pazartesi teslim edilecek işler geçmişte yarı yarıya cumartesi ve pazar gelmiştir; ikisine de bir iş günü kalır.
  const found = (today, shift) => {
    const day = (value) => value - shift;
    const past = (id, created, week) => gorev(`${id}${week}`, { created: day(-7 * week + created), due: day(-7 * week + 2), finish: day(-7 * week + 3) });
    const tasks = Array.from({ length: 10 }, (_, index) => [past('cumartesi', 0, index + 1), past('pazar', 1, index + 1)]).flat();
    const { risks } = flowOutlook({ tasks: [...tasks, gorev('acik', { created: day(-1), due: day(2) })], today, calendar: HOLIDAY_FREE });
    return risks.find(({ item }) => item.task.id === 'acik').risk.size;
  };
  assert.deepEqual([found(new Date(2026, 11, 26), 3), found(new Date(2026, 11, 27), 3)], [10, 20]);
});

test('kalan sürenin tamamı tatilse zamanında biten işler dışlanmaz', () => {
  // 26 Aralık 2026 cumartesi açılıp pazar teslim edilecek iş.
  const saturday = new Date(2026, 11, 26);
  const day = (value) => value - 3;
  const weekend = (id, finish) => gorev(id, { created: day(-7), due: day(-6), finish: day(finish) });
  const onTime = Array.from({ length: 20 }, (_, index) => weekend(`z${index}`, -7));
  const late = Array.from({ length: 5 }, (_, index) => weekend(`g${index}`, -5));
  const risk = (tasks) => flowOutlook({ tasks: [...tasks, gorev('acik', { created: day(0), due: day(1) })], today: saturday, calendar: HOLIDAY_FREE }).risks[0].risk;
  const both = risk([...onTime, ...late]);
  assert.deepEqual([both.left, both.size, both.late], [0, 25, 5]);
  assert.equal(risk(onTime).size, 20);
  const weekday = Array.from({ length: 5 }, (_, index) => gorev(`c${index}`, { created: day(-8), due: day(-8), finish: day(-5) }));
  assert.equal(risk(weekday), null, 'termini iş günü olan işin, terminine sıfır iş günü kalan bir günü yoktur');
});

test('hiç iş günü içermeyen teslim, bir iş günü kala açık sayılmaz', () => {
  const calendar = { ...HOLIDAY_FREE, holidays: [{ date: '2026-12-18' }] };
  const work = workdayCounter(TODAY, calendar);
  const late = Array.from({ length: 5 }, (_, index) => gorev(`s${index}`, { created: -7, due: -7, finish: -6 }));
  // -10 cumartesi, -11 resmî tatil olan cumadır.
  const idle = [-10, -11].flatMap((day) => Array.from({ length: 10 }, (_, index) => gorev(`t${day}${index}`, { created: day, due: day, finish: day })));
  const items = kayitlar([...late, ...idle, gorev('acik', { created: 0, due: 0 })]);
  const history = deadlineHistory(items, work);
  const risk = lateRisk(history, items.at(-1), work);
  assert.deepEqual([risk.left, risk.size, risk.late], [1, 5, 5]);
  assert.equal(similarItems(history, items.at(-1), risk).length, 5, 'kanıt aynı ölçütle okunur');
});

test('gözlem desteği kopmuşsa iş yaşı için pay ve karşılaştırma söylenmez', () => {
  const old = Array.from({ length: 10 }, (_, index) => gorev(`e${index}`, { created: -370 }));
  for (const extra of [[], [gorev('tek', { created: -4, finish: -4 })]]) {
    const items = kayitlar([...old, ...extra]);
    for (const row of workAging(items, openItems(items), workday).rows) assert.deepEqual([row.share, row.unusual, row.half, row.most], [null, false, null, null]);
  }
});

test('alışılmış süre, gözlem desteğinin bittiği yaştan sonrasından okunmaz', () => {
  // Bugün gelen on iş yalnız ilk günü destekler; onuncu iş gününde biten tek iş o yaşta yalnızdır.
  const items = kayitlar([...Array.from({ length: 10 }, (_, index) => gorev(`y${index}`, { created: 0 })), gorev('tek', { created: -14, finish: 0 })]);
  const { rows } = workAging(items, openItems(items), workday);
  assert.equal(rows.length, 10);
  for (const row of rows) assert.deepEqual([row.half, row.most], [null, null]);
});

test('260 günden eski işin karşılaştırması da yapılır', () => {
  const everyDay = (day) => day;
  const items = kayitlar([...Array.from({ length: 100 }, (_, index) => gorev(`b${index}`, { created: -40, finish: -31 })), ...Array.from({ length: 10 }, (_, index) => gorev(`e${index}`, { created: -299 }))]);
  const { rows } = workAging(items, openItems(items), everyDay);
  assert.equal(rows.length, 10);
  for (const row of rows) {
    assert.equal(row.age, 300);
    near(row.share, 1 / 11, 1e-12);
    assert.equal(row.unusual, true);
  }
});

test('olağandışı iş, yaşına ondan az benzer ulaşsa da payı desteklenen önceki günden okunur', () => {
  const everyDay = (day) => day;
  for (const [size, left] of [[50, 4], [100, 9], [100, 10]]) {
    const items = Array.from({ length: size }, (_, index) => ({ planned: false, arrival: -1, finish: index < left ? null : -1 }));
    const { rows } = workAging(items, openItems(items), everyDay);
    assert.equal(rows.length, left);
    for (const row of rows) {
      near(row.share, left / size, 1e-12);
      assert.deepEqual([row.age, row.unusual, row.half], [2, true, 1]);
    }
  }
  const few = Array.from({ length: 9 }, (_, index) => ({ planned: false, arrival: -1, finish: index ? -1 : null }));
  assert.deepEqual(workAging(few, openItems(few), everyDay).rows.map(({ share, unusual }) => [share, unusual]), [[null, false]], 'önceki gün de desteklenmiyorsa sonuç söylenmez');
});

test('pencere tatil günü başlasa da görülmeyen bitişler süreyi uzun göstermez', () => {
  // 25 Aralık 2026 cuma: pencere cumartesi açılır. Her gün gelen işlerin yarısı ilk gün biter.
  const today = new Date(2026, 11, 25);
  const count = workdayCounter(today, HOLIDAY_FREE);
  assert.equal(count(HISTORY_START), count(HISTORY_START - 1), 'pencerenin ilk günü iş günü değildir');
  const cohort = (arrival) => Array.from({ length: 20 }, (_, index) => ({ planned: false, arrival, finish: index % 2 ? arrival : arrival + 7 }));
  const items = [...Array.from({ length: 6 }, (_, index) => cohort(HISTORY_START - 1 - index)).flat(), ...cohort(-30)];
  const [first] = workAging(items, [], count).curves.get(false).points;
  assert.deepEqual([first.atRisk, first.survival], [20, 0.5]);
  // Pencere pazar açılınca cumartesi gelen işler pencereye kadar hiç iş günü beklememiştir; o hafta sonu bitenler yine görülmez.
  const pazar = workdayCounter(new Date(2026, 11, 26), HOLIDAY_FREE);
  assert.equal(pazar(HISTORY_START), pazar(HISTORY_START - 2), 'cumartesi de pazar da iş günü değildir');
  const [gun] = workAging([...cohort(HISTORY_START - 1), ...cohort(-30)], [], pazar).curves.get(false).points;
  assert.deepEqual([gun.atRisk, gun.survival], [20, 0.5]);
});

test('gelişi yazılmamış işin bitişi kayıtların başladığı haftadır; öngörü yine de uydurulmaz', () => {
  const tasks = Array.from({ length: 40 }, (_, index) => gorev(`s${index}`, { finish: -index * 5 }));
  assert.equal(weeklyFlow(kayitlar(tasks)).firstWeek, weekIndex(-195));
  const found = flowOutlook({ tasks, today: TODAY });
  assert.equal(found.finished, 40);
  assert.equal(found.forecast, null, 'gelen iş bilinmeden yalnız azalan bir akış öngörülmez');
  assert.deepEqual(found.readiness, { state: 'insufficient', reasons: [{ id: 'arrivals' }] });
  assert.equal(reasonText(found.readiness.reasons[0]), 'İşlerin geldiği gün yazılı olmayan haftalar var; öngörü için gelen iş de bilinmelidir.');
});

test('kayıtlardan önce gelmiş açık iş, gelişi yazılmamış bitişlerden öngörü kurdurmaz', () => {
  const bitenler = (gelis) => Array.from({ length: 24 }, (_, index) => gorev(`b${index}`, { created: gelis, finish: -7 * Math.floor(index / 2) }));
  const eski = gorev('eski', { created: -400 });
  const found = flowOutlook({ tasks: [eski, ...bitenler(null)], today: TODAY });
  assert.equal(found.forecast, null, 'gelen iş sıfır sayılıp eriyen bir yığın öngörülmez');
  assert.equal(found.readiness.reasons[0].id, 'arrivals');
  assert.ok(flowOutlook({ tasks: [eski, ...bitenler(-120)], today: TODAY }).forecast, 'gelişi bilinen yığın gerçekten eriyorsa öngörü sürer');
});

test('günü gelmemiş tekrar, geçmişte işlerin geldiği günün bilindiğini göstermez', () => {
  const tasks = Array.from({ length: 40 }, (_, index) => gorev(`s${index}`, { finish: -index * 5 }));
  tasks.push(gorev('tekrar', { created: -40, recurrenceParentId: 'd', recurrenceOccurrenceDate: '2027-01-05' }));
  const found = flowOutlook({ tasks, today: TODAY });
  assert.equal(found.forecast, null);
  assert.deepEqual(found.readiness, { state: 'insufficient', reasons: [{ id: 'arrivals' }] });
});

test('geçersiz gün taşmaz ve erken tamamlanan tekrar geçmişte bilinen gününde görünür', () => {
  const items = kayitlar([gorev(1, { created: -23, finish: -12, recurrenceOccurrenceDate: '2026-12-23', targetFinish: '2026-02-30' })]);
  assert.equal(items[0].due, null);
  assert.deepEqual(plannedArrivals(items, 2, -14), [0, 1]);
  assert.deepEqual(plannedArrivals(items, 2, -7), [0, 0]);
});

test('ufuk uzatılınca ortak haftaların benzetim yolları korunur', () => {
  const model = fitFlow({ weeks: bilinenAkis({ random: createRandom(99), demand: 10 }), firstWeek: 0 });
  const run = (length) => forecastFlow(model, { open: 15, planned: Array(length).fill(0), paths: 100 });
  assert.deepEqual(run(4), run(12).slice(0, 4));
});

test('olağandışı yaş sınırında tam onda bir dahildir, üstü değildir', () => {
  for (const remaining of [10, 11]) {
    const items = Array.from({ length: 100 }, (_, i) => ({ planned: false, arrival: -1, finish: i < remaining ? null : -1 }));
    const { rows } = workAging(items, openItems(items), (day) => day);
    assert.equal(rows.length, remaining);
    for (const row of rows) {
      near(row.share, remaining / 100, Number.EPSILON);
      assert.equal(row.unusual, remaining === 10);
    }
  }
});
