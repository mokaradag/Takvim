// MERGEN Rota · İş dengeleme: kuyruk hesabı, en iyilik, kısıtlar, bağımsız denetim ve yetki.
import assert from 'node:assert/strict';
import test from 'node:test';

import { TODAY, gorev, karistir, kayitlar } from './helpers/akisFixtures.mjs';
import { balanceWork, dueWeek, observedPace, queueOf, queuesOf, verifyPlan, weeklySlots } from '../src/scheduling/flow/allocation.js';
import { flowHistory } from '../src/scheduling/flow/history.js';
import { createRandom } from '../src/scheduling/flow/random.js';

import { balanceProblem, moveReadiness, remainingMoves, solveInSlices, suggestedOption, verifiedOptions } from '../src/features/decision/balanceProblem.js';

const delayOf = (problem, moves) => [...queuesOf(problem, moves).values()].reduce((sum, queue) => sum + queue.delay, 0);

/* ── Kuyruk ve tempo ─────────────────────────────────────────── */

test('kuyruk termin sırasıyla kişinin haftalık iş yerine yerleşir', () => {
  // Haftada iki iş: 0 terminli üç işin üçüncüsü bir hafta, 1 terminlinin biri gecikmez.
  assert.deepEqual(queueOf([0, 1, 0, 0], [2, 2, 2]), { delay: 1, late: [1, 0, 0], weeks: 2, overflow: false });
  assert.deepEqual(queueOf([], [2, 2]), { delay: 0, late: [0, 0], weeks: 0, overflow: false });
  assert.deepEqual(queueOf([0], [0, 0, 1]), { delay: 2, late: [1, 0, 0], weeks: 3, overflow: false }, 'iş yeri olmayan hafta beklenir');
  assert.deepEqual(queueOf([0, 0, 0, 0], [1, 1]), { delay: 3, late: [3, 0], weeks: 2, overflow: true }, 'sığmayan iş son haftada toplanır ve söylenir');
  assert.equal(queueOf([0, 0], [1, 1]).overflow, false, 'tam sığan kuyruk taşmaz');
  assert.deepEqual([-20, 0, 6, 7, 8, 13, 56].map(dueWeek), [0, 0, 0, 0, 1, 1, 7]);
});

test('kesirli tempo haftalara yayılır; yinelenen iş önce yerleşir ve taşarsa sonraki haftayı tutar', () => {
  assert.deepEqual(weeklySlots(1.5, 4), [1, 2, 1, 2]);
  assert.equal(weeklySlots(0.3, 20).reduce((sum, value) => sum + value, 0), 6);
  assert.deepEqual(weeklySlots(2, 4, [1, 0, 3]), [1, 2, 0, 1]);
});

test('tempo kişinin gözlenen haftalarındandır; az geçmişi olan ekip ortalamasına yaklaşır', () => {
  const tasks = [
    ...Array.from({ length: 24 }, (_, index) => gorev(`a${index}`, { created: -200, finish: -(index % 84), assigneeIds: ['1'] })),
    ...Array.from({ length: 4 }, (_, index) => gorev(`b${index}`, { created: -13, finish: -index, assigneeIds: ['2'] })),
    gorev('c', { created: -100, assigneeIds: ['3'] }), gorev('eski', { created: -300, finish: -120, assigneeIds: ['3'] })
  ];
  const paces = observedPace(kayitlar(tasks), ['1', '2', '3', '4']);
  // Ortalama: 28 iş / (12 + 2) hafta = 2.
  assert.deepEqual(paces.get('1'), { pace: (24 + 4 * 2) / 16, known: true });
  assert.deepEqual(paces.get('2'), { pace: (4 + 4 * 2) / 6, known: true });
  assert.deepEqual(paces.get('3'), { pace: 8 / 16, known: false }, 'son on iki haftada iş bitirmeyen kişinin temposu kendi işine dayanmaz');
  assert.equal(paces.get('4').known, false);
  assert.ok([...observedPace([], ['1']).values()].every(({ pace }) => pace === 0));
});

/* ── En iyilik ───────────────────────────────────────────────── */

function rastgeleSorun(random) {
  const size = 2 + Math.floor(random() * 2);
  const people = Array.from({ length: size }, (_, index) => ({ id: `k${index}`, projects: new Set(random() < 0.5 ? ['a'] : ['b']), slots: Array.from({ length: 5 }, () => Math.floor(random() * 2.4)) }));
  const sets = [new Set(people.map((person) => person.id)), new Set(people.slice(0, size - 1).map((person) => person.id))];
  const jobs = Array.from({ length: 3 + Math.floor(random() * 4) }, (_, index) => {
    const week = Math.floor(random() * 3);
    return { id: `i${index}`, owner: `k${Math.floor(random() * random() * size)}`, week, due: week * 7, project: random() < 0.5 ? 'a' : 'b', candidates: random() < 0.2 ? null : sets[random() < 0.7 ? 0 : 1] };
  });
  return { jobs, people };
}

/** Bütün dağılımların tek tek denenmesi: taşıma sayısına göre en az gecikme. */
function butunDagilimlar(problem) {
  const best = new Map();
  const visit = (index, moves) => {
    if (index === problem.jobs.length) {
      const delay = delayOf(problem, moves);
      if (!(best.get(moves.length) <= delay)) best.set(moves.length, delay);
      return;
    }
    const job = problem.jobs[index];
    visit(index + 1, moves);
    for (const to of job.candidates ?? []) if (to !== job.owner) visit(index + 1, [...moves, { job, from: job.owner, to }]);
  };
  visit(0, []);
  return best;
}

test('çözücü, bütün dağılımların tek tek denenmesiyle aynı en iyi sonucu bulur', () => {
  const random = createRandom(7);
  for (let trial = 0; trial < 250; trial += 1) {
    const problem = rastgeleSorun(random);
    const best = butunDagilimlar(problem);
    const options = balanceWork(problem);
    for (let threshold = 1; threshold <= 5; threshold += 1) {
      const wanted = Math.min(...[...best].map(([moves, delay]) => delay + threshold * moves));
      const option = options.findLast((entry) => entry.threshold == null || entry.threshold >= threshold);
      assert.equal(option.delay + threshold * option.moves.length, wanted, `deneme ${trial}, eşik ${threshold}`);
    }
    for (const option of options) {
      assert.equal(option.proven, true);
      assert.deepEqual(verifyPlan(problem, option), { valid: true, issues: [] });
      assert.equal(best.get(option.moves.length), option.delay, 'aynı sayıda taşımayla daha azı yoktur');
      if (option.threshold == null) continue;
      const tied = [...best].filter(([moves, delay]) => delay + option.threshold * moves === option.delay + option.threshold * option.moves.length);
      assert.equal(option.moves.length, Math.max(...tied.map(([moves]) => moves)), 'kazancı tam eşik kadar olan taşıma da önerilir');
    }
  }
});

test('ilk seçeneğin eşiği ortalama kazancı aşmaz', () => {
  const random = createRandom(23);
  let seen = 0;
  for (let trial = 0; trial < 120; trial += 1) {
    const [today, first] = balanceWork(rastgeleSorun(random));
    if (!first) continue;
    if (first.threshold >= 1) assert.equal(today.delay - first.delay, first.threshold * first.moves.length);
    else assert.ok(today.delay - first.delay >= first.threshold * first.moves.length);
    seen += 1;
  }
  assert.ok(seen > 40);
});

test('seçenekler verimlidir: her ek taşıma gecikmeyi eşik kadar azaltır, kazanç giderek düşer', () => {
  const random = createRandom(19);
  const people = Array.from({ length: 12 }, (_, index) => ({ id: `k${index}`, projects: new Set(), slots: Array.from({ length: 26 }, () => 1 + Math.floor(random() * 2)) }));
  const all = new Set(people.map((person) => person.id));
  const jobs = Array.from({ length: 140 }, (_, index) => { const week = Math.floor(random() * 8); return { id: `i${index}`, owner: `k${Math.floor(random() ** 2 * 12)}`, week, due: week * 7, project: 'p', candidates: random() < 0.25 ? null : all }; });
  const options = balanceWork({ jobs, people });
  assert.ok(options.length > 3);
  assert.equal(options[0].moves.length, 0);
  options.reduce((left, right) => {
    const [moves, gain] = [right.moves.length - left.moves.length, left.delay - right.delay];
    assert.ok(moves > 0 && gain > 0);
    assert.ok(gain / moves >= right.threshold, `taşıma başına ${gain / moves}, eşik ${right.threshold}`);
    return right;
  });
  assert.deepEqual(options.slice(1).map((option) => option.threshold), options.slice(1).map((option) => option.threshold).sort((left, right) => right - left));
  const suggested = suggestedOption(options);
  assert.ok(options[suggested].threshold >= 2 && !(options[suggested + 1]?.threshold >= 2));
});

test('aynı sorun aynı öneriyi verir; işlerin sırası sonucu değiştirmez', () => {
  const random = createRandom(4);
  for (let trial = 0; trial < 20; trial += 1) {
    const problem = rastgeleSorun(random);
    const first = balanceWork(problem);
    assert.deepEqual(balanceWork(problem), first);
    const shuffled = balanceWork({ ...problem, jobs: karistir(problem.jobs, trial) });
    assert.deepEqual(shuffled.map(({ threshold, delay, moves }) => [threshold, delay, moves.length]), first.map(({ threshold, delay, moves }) => [threshold, delay, moves.length]));
  }
});

test('eşit kazançta iş, o projede çalışmış kişiye gider', () => {
  const slots = [1, 1, 1, 1, 1, 1];
  const people = [{ id: 'dolu', projects: new Set(['a']), slots }, { id: 'yabanci', projects: new Set(['b']), slots }, { id: 'tanidik', projects: new Set(['a']), slots }];
  const all = new Set(people.map((person) => person.id));
  const jobs = Array.from({ length: 4 }, (_, index) => ({ id: `i${index}`, owner: 'dolu', week: 0, due: 0, project: 'a', candidates: all }));
  const [, first] = balanceWork({ jobs, people });
  assert.equal(first.moves[0].to, 'tanidik');
});

/* ── Yapılamayan durumlar ────────────────────────────────────── */

test('proje deneyimi, eşiği tam karşılayan taşımanın önüne geçmez', () => {
  // İki taşıma dörder yerine toplam dört hafta kazandırır; deneyimsiz kişiye gitmeleri daha az taşıyan planı öne çıkarmamalı.
  const people = [['a', [0, 1, 0, 0]], ['b', [0, 1, 0, 0]], ['a', [0, 0, 1, 0]], ['a', [0, 1, 1, 0]], ['a', [0, 1, 1, 0]]].map(([project, slots], index) => ({ id: `k${index}`, projects: new Set([project]), slots }));
  const jobs = [['k4', 0, 'b', '1234'], ['k2', 0, 'a', '02'], ['k2', 0, 'a', '13'], ['k4', 1, 'a', '1234'], ['k2', 1, 'b', '34'], ['k0', 1, 'a', '12']]
    .map(([owner, week, project, open], index) => ({ id: `i${index}`, owner, week, due: week * 7, project, candidates: new Set([...open].map((id) => `k${id}`)) }));
  assert.deepEqual(balanceWork({ people, jobs }).map(({ threshold, delay, moves }) => [threshold, delay, moves.length]), [[null, 9, 0], [2, 5, 2]]);
});

test('taşınacak iş ya da kazanç yoksa öneri uydurulmaz', () => {
  const slots = [2, 2, 2, 2];
  const people = ['a', 'b'].map((id) => ({ id, projects: new Set(), slots }));
  const all = new Set(['a', 'b']);
  const job = (id, owner, week, candidates = all) => ({ id, owner, week, due: week * 7, project: 'p', candidates });
  assert.deepEqual(balanceWork({ jobs: [], people }), [{ threshold: null, moves: [], delay: 0, proven: true }]);
  assert.equal(balanceWork({ jobs: [job('1', 'a', 1), job('2', 'b', 1)], people }).length, 1, 'gecikme yoksa taşıma da yoktur');
  assert.equal(balanceWork({ jobs: Array.from({ length: 9 }, (_, index) => job(String(index), 'a', 0, null)), people }).length, 1, 'taşınamayan işler için seçenek yoktur');
  const both = [0, 1, 2, 3].flatMap((index) => ['a', 'b'].map((owner) => job(`${owner}${index}`, owner, 0)));
  assert.equal(balanceWork({ jobs: both, people }).length, 1, 'herkes eşit yüklüyken taşıma kazandırmaz');
  assert.equal(suggestedOption(balanceWork({ jobs: both, people })), 0);
});

test('denetim, bozulmuş öneriyi geçirmez', () => {
  const slots = [1, 1, 1, 1];
  const people = ['a', 'b', 'c'].map((id) => ({ id, projects: new Set(), slots }));
  const jobs = Array.from({ length: 4 }, (_, index) => ({ id: `i${index}`, owner: 'a', week: 0, due: 0, project: 'p', candidates: new Set(['a', 'b']) }));
  const problem = { jobs, people };
  const good = balanceWork(problem).at(-1);
  assert.equal(verifyPlan(problem, good).valid, true);
  const [move] = good.moves;
  const broken = [
    { ...good, moves: [...good.moves, move] }, { ...good, moves: good.moves.map((entry) => ({ ...entry, to: 'c' })) },
    { ...good, moves: good.moves.map((entry) => ({ ...entry, to: 'z' })) }, { ...good, moves: [{ ...move, from: 'b' }] },
    { ...good, moves: [{ ...move, to: 'a' }] }, { ...good, delay: good.delay - 1 }, { ...good, moves: [], delay: 0 }
  ];
  for (const plan of broken) {
    const result = verifyPlan(problem, plan);
    assert.equal(result.valid, false);
    assert.ok(result.issues.length);
  }
});

test('denetimden geçmeyen ya da en iyi olduğu kanıtlanmayan seçenek gösterilmez', () => {
  const people = ['a', 'b'].map((id) => ({ id, projects: new Set(), slots: [1, 1, 1, 1] }));
  const problem = { people, jobs: Array.from({ length: 4 }, (_, index) => ({ id: `i${index}`, owner: 'a', week: 0, due: 0, project: 'p', candidates: new Set(['b']) })) };
  const options = balanceWork(problem);
  assert.deepEqual(options.map(({ threshold, delay }) => [threshold, delay]), [[null, 6], [3, 3], [1, 2]]);
  assert.deepEqual(verifiedOptions(problem), options);
  const [today, first, second] = options;
  assert.deepEqual(verifiedOptions(problem, () => [today, { ...first, delay: first.delay - 1 }, { ...second, proven: false }]), [today]);
});

/* ── Yetki ve kapsam ─────────────────────────────────────────── */

const uyeler = ['1', '2', '3'].map((id) => ({ id: Number(id), name: `Kişi ${id}` }));
const gecmis = uyeler.flatMap(({ id }) => Array.from({ length: 12 }, (_, index) => gorev(`g${id}-${index}`, { created: -90, finish: -1 - index * 6, assigneeIds: [id], projectId: 'p1' })));
const sorun = (tasks, extra = {}) => {
  const options = [{ value: '1' }, { value: '2' }, { value: '3' }, { value: '99' }];
  return balanceProblem({
    items: flowHistory([...gecmis, ...tasks], TODAY).items, members: uyeler, scope: new Set(tasks.map((task) => String(task.id))),
    toggled: new Map(), canAssign: () => true, candidatesFor: () => options, ...extra
  });
};

test('başlamış, ortak, terminsiz ya da yetkisiz iş taşınmaz; nedeni sayılır', () => {
  const tasks = [
    gorev('serbest', { created: -5, due: 3, assigneeIds: [1] }),
    gorev('suren', { created: -5, due: 3, assigneeIds: [1], status: 'in_progress' }),
    gorev('ortak', { created: -5, due: 3, assigneeIds: [1, 2] }),
    gorev('gizli-ortak', { created: -5, due: 3, assigneeIds: [1], assigneeCount: 2 }),
    gorev('yetkisiz', { created: -5, due: 3, assigneeIds: [1] }),
    gorev('terminsiz', { created: -5, assigneeIds: [1] }),
    gorev('uzak', { created: -5, due: 80, assigneeIds: [1] })
  ];
  const problem = sorun(tasks, { canAssign: (task) => task.id !== 'yetkisiz' });
  assert.deepEqual(problem.jobs.filter((job) => job.candidates).map((job) => job.id), ['serbest']);
  assert.deepEqual(problem.outside, { undated: 1, later: 1, fixed: 4, scoped: 0 });
  assert.deepEqual(problem.jobs.filter((job) => String(job.id).startsWith('ortak')).map((job) => [job.id, job.owner]), [['ortak/1', '1'], ['ortak/2', '2']], 'ortak iş her sorumlusunun yükündedir');
  assert.deepEqual([...problem.jobs[0].candidates].sort(), ['1', '2', '3'], 'yönetilmeyen kişi aday olamaz');
});

test('kapsam yalnız taşınabilecek işi seçer; kişinin yükü bütün görünen işidir', () => {
  const tasks = [gorev('icerde', { created: -5, due: 3, assigneeIds: [1] }), gorev('disarda', { created: -5, due: 3, assigneeIds: [1], projectId: 'p2' })];
  const problem = sorun(tasks, { scope: new Set(['icerde']) });
  assert.equal(problem.jobs.length, 2);
  assert.deepEqual(problem.jobs.filter((job) => job.candidates).map((job) => job.id), ['icerde']);
  assert.deepEqual([...problem.people[0].projects].sort(), ['p1', 'p2']);
  assert.deepEqual([problem.outside.fixed, problem.outside.scoped], [0, 1], 'kapsam dışı iş, yetki dışı sayılmaz');
});

test('isteğe bağlı yüklenen eski kayıt tempoyu ve öneriyi değiştirmez', () => {
  const recent = ['1', '2'].flatMap((id) => [gorev(`b${id}`, { created: -2, finish: -1, assigneeIds: [id] }), gorev(`a${id}`, { created: -2, due: 1, assigneeIds: [id] })]);
  const old = gorev('eski', { created: -510, finish: -500, assigneeIds: ['1'] });
  const [before, after] = [recent, [...recent, old]].map((tasks) => observedPace(kayitlar(tasks), ['1', '2']));
  assert.deepEqual([...after], [...before]);
});

test('uzun süredir açık işi olan kişinin gözlem süresi bir hafta sayılmaz', () => {
  const tasks = [gorev('acik', { created: -100, status: 'in_progress', assigneeIds: ['1'] }), gorev('biten', { created: -1, finish: -1, assigneeIds: ['1'] })];
  assert.equal(observedPace(kayitlar(tasks), ['1']).get('1').pace, 1 / 12);
});

test('başlamamış işin devri kimsenin temposunu değiştirmez', () => {
  const build = (owner) => observedPace(kayitlar([
    ...['1', '2'].map((id) => gorev(`b${id}`, { created: -10, finish: -1, assigneeIds: [id] })), gorev('eski', { created: -80, due: 3, assigneeIds: [owner] })
  ]), ['1', '2']);
  assert.deepEqual([...build('1')], [...build('2')]);
});

test('başlamış ya da bitmiş işi olmayan kişi bütün pencere boyunca gözlenmiş sayılır', () => {
  const steady = Array.from({ length: 20 }, (_, index) => gorev(`a${index}`, { created: -139, finish: -7 * index, assigneeIds: ['1'] }));
  const waiting = Array.from({ length: 10 }, (_, index) => gorev(`b${index}`, { created: -80, due: 3, assigneeIds: ['2'] }));
  const pace = (tasks) => observedPace(kayitlar(tasks), ['1', '2']).get('2');
  assert.deepEqual(pace([...steady, ...waiting]), { pace: 4 / 16, known: false });
  assert.deepEqual(pace(steady), pace([...steady, ...waiting]), 'başlamamış iş verilince de değişmez');
});

/** Devirlerin her adımı gecikmeyi azaltan bir sırası var mı? Bütün sıralar denenir; uygulamadaki aramadan bağımsızdır. */
function siraVar(problem, waiting, done = []) {
  const now = delayOf(problem, done);
  const overflow = (moves, id) => queuesOf(problem, moves).get(id).overflow;
  return !waiting.length || waiting.some((move) => {
    const next = [...done, move];
    return delayOf(problem, next) < now && !overflow(next, move.to) && siraVar(problem, waiting.filter((other) => other !== move), next);
  });
}

/** Gösterilen sıradaki her adım gecikmeyi azaltır ve plan söylenen gecikmeye ulaşır. */
function siraylaYap(problem, { moves, delay }) {
  let before = delayOf(problem, []);
  moves.forEach((_, index) => {
    const after = delayOf(problem, moves.slice(0, index + 1));
    assert.ok(after < before, `${index + 1}. devir gecikmeyi azaltmalı`);
    before = after;
  });
  assert.equal(before, delay);
}

test('sırası bulunan her plan gösterilir, bulunmayan gösterilmez; devirler uygulanacak sıradadır', () => {
  const random = createRandom(11);
  const seen = { shown: 0, hidden: 0, waiting: 0 };
  for (let round = 0; round < 500; round += 1) {
    const problem = rastgeleSorun(random);
    const shown = verifiedOptions(problem);
    const solved = balanceWork(problem);
    assert.deepEqual(shown.map(({ delay }) => delay), solved.filter(({ moves }) => siraVar(problem, moves)).map(({ delay }) => delay));
    seen.hidden += solved.length - shown.length;
    for (const option of shown) {
      siraylaYap(problem, option);
      const ready = moveReadiness(problem, option.moves);
      if (option.moves.length) assert.ok(ready(option.moves[0]), 'ilk devir her zaman yapılabilir');
      for (const move of option.moves) {
        const rest = option.moves.filter((other) => other !== move);
        if (ready(move)) assert.ok(siraVar(problem, rest, [move]), 'açılan devir kalanları engellemez');
        else seen.waiting += 1;
      }
      seen.shown += 1;
    }
  }
  assert.ok(seen.shown > 500 && seen.hidden > 0 && seen.waiting > 0, JSON.stringify(seen));
});

/** Tempoları ve termin haftaları verilen, bütün işleri herkese açık sorun; `fixed` taşınmaz. */
function kuyruklar(paces, movable, fixed = {}) {
  const candidates = new Set(Object.keys(paces));
  const jobsOf = (source, kind, extra) => Object.entries(source).flatMap(([owner, weeks]) => weeks.map((week, index) => ({ id: `${owner}-${kind}${index}`, owner, week, due: week * 7 + 1, project: 'p', ...extra })));
  return {
    people: Object.entries(paces).map(([id, pace]) => ({ id, projects: new Set(), slots: weeklySlots(pace, 26) })),
    jobs: [...jobsOf(movable, 'h', { candidates }), ...jobsOf(fixed, 's', { candidates: null })]
  };
}

test('termin sırası tıkansa da başka sırayla tamamlanan plan kaybolmaz', () => {
  // Termini en yakın devir (c → b) önce yapılırsa plan 4 haftada takılır; a → b ile başlayınca 3 haftaya iner.
  const problem = kuyruklar({ a: 0.6, b: 1.8, c: 1.2 }, {}, { c: [0, 0] });
  const is = (id, owner, to, due) => ({ id, owner, week: 0, due, project: 'p', candidates: new Set([to]) });
  problem.jobs.push(is('x', 'c', 'b', -1), is('y', 'c', 'a', 4), is('z', 'a', 'b', 6));
  const best = verifiedOptions(problem).at(-1);
  assert.deepEqual([delayOf(problem, []), best.delay, best.moves.length], [7, 3, 3]);
  siraylaYap(problem, best);
  assert.notEqual(best.moves[0].job.id, 'x');
  assert.ok(!moveReadiness(problem, best.moves)(best.moves.find(({ job }) => job.id === 'x')), 'kalanı engelleyen devir önce açılmaz');
});

test('açık tutulan devirlerin hangisi yapılırsa yapılsın söylenen gecikmeye ulaşılabilir', () => {
  const start = kuyruklar({ a: 0.25, b: 1, c: 0.5 }, { a: [4, 4], b: [0, 5, 6], c: [0, 3] }, { b: [5], c: [0, 2] });
  const visit = (problem, promised, depth = 0) => {
    const options = verifiedOptions(problem);
    const best = options.at(-1);
    assert.ok(best.delay <= promised, `${depth}. adımda ${promised} hafta söylenmişti, en iyi ${best.delay}`);
    for (const { job, to } of best.moves.filter(moveReadiness(problem, best.moves))) {
      visit({ ...problem, jobs: problem.jobs.map((item) => (item.id === job.id ? { ...item, owner: to } : item)) }, best.delay, depth + 1);
    }
  };
  visit(start, verifiedOptions(start).at(-1).delay);
});

test('başlanan planın kalanı her devirden sonra öneri olarak kalır ve söylenen gecikmeye ulaştırır', () => {
  const alicilar = new Set(['A', 'C', 'D']);
  const isler = (kayitli, candidates) => Object.entries(kayitli).flatMap(([owner, gunler]) => Object.entries(gunler).map(([id, due]) => ({ id, owner, due, week: dueWeek(due), project: 'p', candidates })));
  const people = Object.entries({ A: 0.25, B: 0.125, C: 0.5, D: 0.25 }).map(([id, pace]) => ({ id, projects: new Set(), slots: weeklySlots(pace, 26) }));
  let problem = { people, jobs: [...isler({ B: { 0: 8 }, C: { 2: 6, 6: 55 } }, null), ...isler({ A: { 5: 30, 7: 4 }, B: { 8: 50 }, C: { 4: 49 }, D: { 1: 36, 3: 3 } }, alicilar)] };
  const plan = verifiedOptions(problem).at(-1);
  assert.deepEqual([delayOf(problem, []), plan.delay, plan.moves.length], [26, 14, 4]);
  let kalan = plan;
  let solverAlone = plan.delay;
  for (let adim = 1; adim < plan.moves.length; adim += 1) {
    const { job, to } = kalan.moves[0];
    problem = { ...problem, jobs: problem.jobs.map((item) => (item.id === job.id ? { ...item, owner: to } : item)) };
    solverAlone = Math.max(solverAlone, verifiedOptions(problem).at(-1).delay);
    const options = verifiedOptions(problem, null, remainingMoves(plan, problem));
    const next = options[suggestedOption(options)];
    assert.deepEqual([next.delay, next.moves.length], [14, plan.moves.length - adim], `${adim}. devirden sonra`);
    siraylaYap(problem, next);
    assert.deepEqual(options.map((option) => option.moves.length), options.map((option) => option.moves.length).sort((left, right) => left - right));
    assert.ok(options.every((option, index) => !index || option.delay < options[index - 1].delay));
    // Aynı kayıtlar yeniden yüklenince (hiçbir devir yapılmadan) kalan plan yine sürer.
    assert.equal(remainingMoves(plan, { ...problem }).length, next.moves.length);
    kalan = next;
  }
  assert.ok(solverAlone > 14, 'kalan plan verilmeseydi söylenen sonuca ulaşılamazdı');
});

test('kalan plan yalnız devri yapılmış ve hâlâ yapılabilir planda sürer; daha iyisi varsa yerini ona bırakır', () => {
  const problem = kuyruklar({ a: 0.25, b: 1, c: 0.5 }, { a: [0, 0, 0], b: [], c: [0] });
  const plan = verifiedOptions(problem).at(-1);
  assert.ok(plan.moves.length > 1);
  assert.equal(remainingMoves(plan, problem), null, 'hiçbir devir yapılmadıysa yeni çözüm yeter');
  const yap = (degistir) => ({ ...problem, jobs: problem.jobs.map((item) => (item.id === plan.moves[0].job.id ? { ...item, owner: plan.moves[0].to } : item)).map(degistir) });
  assert.equal(remainingMoves(plan, yap((item) => item)).length, plan.moves.length - 1);
  assert.equal(remainingMoves(plan, yap((item) => (item.id === plan.moves[1].job.id ? { ...item, candidates: new Set() } : item))), null, 'alıcı artık iş alamıyor');
  const [ilk] = verifiedOptions(problem).slice(1);
  const kotu = problem.jobs.filter(({ owner }) => owner === 'c').map((job) => ({ job, from: 'c', to: 'a' }));
  assert.deepEqual(verifiedOptions(problem, null, kotu).map(({ delay }) => delay), verifiedOptions(problem).map(({ delay }) => delay), `gecikmeyi azaltmayan devir (${ilk.delay}) seçenek olmaz`);
});

test('bin işlik iki kişilik ekipte her seçeneğin sırası bulunur', () => {
  const weeks = (from) => Array.from({ length: 500 }, (_, index) => (index + from) % 8);
  const problem = kuyruklar({ a: 12, b: 40 }, { a: weeks(0), b: weeks(3) });
  const [solved, shown] = [balanceWork(problem), verifiedOptions(problem)];
  assert.ok(shown.length > 1);
  assert.equal(shown.length, solved.length);
  shown.forEach((option) => siraylaYap(problem, { ...option, moves: option.moves.slice(0, 40), delay: delayOf(problem, option.moves.slice(0, 40)) }));
});

test('dilimlerle çözülen büyük sorun aynı seçenekleri verir; bırakılan çözüm sonuç yazmaz', async () => {
  const problem = sorun(Array.from({ length: 60 }, (_, index) => gorev(`y${index}`, { created: -5, due: index % 20, assigneeIds: [1 + (index % 2)] })));
  const found = await new Promise((resolve) => { solveInSlices(problem, resolve); });
  assert.deepEqual(found, verifiedOptions(problem));
  let late = false;
  solveInSlices(problem, () => { late = true; })();
  await new Promise((resolve) => { solveInSlices(problem, resolve); });
  assert.equal(late, false);
});

test('hiçbir devri tek başına yapılamayan plan önerilmez', () => {
  const candidates = new Set(['a', 'b']);
  const build = (paces, dues) => ({
    people: Object.entries(paces).map(([id, pace]) => ({ id, projects: new Set(), slots: weeklySlots(pace, 26) })),
    jobs: Object.entries(dues).flatMap(([owner, weeks]) => weeks.map((week, index) => ({ id: `${owner}${index}`, owner, week, due: week * 7, project: 'p', candidates })))
  });
  const problem = build({ a: 0.75, b: 0.25 }, { a: [1, 3, 0, 2, 7, 0], b: [4] });
  const solved = balanceWork(problem);
  const swap = solved.find((option) => option.moves.length === 2 && option.delay === 10);
  assert.ok(swap, 'çözücü iki karşılıklı devirle kazanç bulur');
  const shown = verifiedOptions(problem);
  assert.ok(!shown.some(({ delay }) => delay === swap.delay), 'başlanamayan plan seçenek değildir');
  assert.equal(shown[0].moves.length, 0, 'bugünkü dağılım her zaman gösterilir');
});

test('dışarıda bırakılan kişi iş almaz ama kendi işi hesapta kalır', () => {
  const tasks = Array.from({ length: 12 }, (_, index) => gorev(`y${index}`, { created: -5, due: 0, assigneeIds: [1] }));
  const problem = sorun(tasks, { toggled: new Map([['2', false]]) });
  assert.deepEqual(problem.people.map((person) => person.receives), [true, false, true]);
  const options = balanceWork(problem);
  assert.ok(options.length > 1);
  for (const option of options) assert.ok(option.moves.every((move) => move.to === '3'));
});

test('geçmişi olmayan kişi önerilmez, kullanıcı isterse katar; tek kişilik ekipte sorun kurulmaz', () => {
  const members = [...uyeler, { id: 4, name: 'Yeni' }];
  const tasks = [gorev('is', { created: -5, due: 0, assigneeIds: [1] })];
  const base = { members, candidatesFor: () => [{ value: '4' }] };
  assert.equal(sorun(tasks, base).people.find((person) => person.id === '4').receives, false);
  assert.equal(sorun(tasks, base).jobs[0].candidates, null);
  assert.deepEqual([...sorun(tasks, { ...base, toggled: new Map([['4', true]]) }).jobs[0].candidates], ['4']);
  assert.equal(sorun(tasks, { members: uyeler.slice(0, 1) }), null);
});

test('dengeleme görev kayıtlarını değiştirmez', () => {
  const tasks = Array.from({ length: 20 }, (_, index) => Object.freeze(gorev(`y${index}`, { created: -5, due: index % 14, assigneeIds: Object.freeze([1]) })));
  const before = JSON.stringify(tasks);
  const problem = sorun(tasks);
  const options = balanceWork(problem);
  for (const option of options) queuesOf(problem, option.moves);
  assert.equal(JSON.stringify(tasks), before);
});

test('bir haftalık kazanç iki devir gerektirse de en düşük gecikme seçeneği bulunur', () => {
  const people = ['a', 'b', 'c'].map((id) => ({ id, projects: new Set(), slots: weeklySlots(id === 'c' ? 0.5 : 1, 26) }));
  const jobs = ['a', 'a', 'b', 'b'].map((owner, index) => ({
    id: String(index), owner, week: owner === 'a' ? 0 : 1, due: owner === 'a' ? 1 : 8, project: 'p', candidates: new Set(['a', 'b', 'c'])
  }));
  const problem = { people, jobs };
  const best = balanceWork(problem).at(-1);
  assert.equal(best.delay, 0);
  assert.equal(best.moves.length, 2);
  assert.ok(verifyPlan(problem, best).valid);
  const [first, second] = best.moves;
  const forged = { ...first, job: { ...first.job, id: 'yok' } };
  assert.equal(verifyPlan(problem, { ...best, moves: [forged, second] }).valid, false);
  const restricted = jobs.map((job) => job.id === first.job.id ? { ...job, candidates: new Set() } : job);
  assert.equal(verifyPlan({ people, jobs: restricted }, best).valid, false);
});
