import { QUEUE_WEEKS, balanceSteps, countWeeks, dueWeek, observedPace, queueOfCounts, queuesOf, runSteps, verifyPlan, weeklySlots } from '../../scheduling/flow/allocation.js';
import { openItems, plannedArrivals } from '../../scheduling/flow/history.js';

const BALANCE_WEEKS = 8;

/** Kişilerin bugünkü kuyrukları; işler termin haftasına göre sayılır. */
const startingQueues = (problem) => new Map(Array.from(queuesOf(problem), ([id, { dues, delay, overflow }], index) => [id, { counts: countWeeks(dues), slots: problem.people[index].slots, delay, overflow }]));

function withJob(queue, week, step) {
  const counts = [...queue.counts];
  while (counts.length <= week) counts.push(0);
  counts[week] += step;
  return { counts, slots: queue.slots, ...queueOfCounts(counts, queue.slots) };
}

/** Devri kuyruklara işler; toplam gecikmeyi azaltmıyorsa ya da alanın işi sayılan haftalara sığmıyorsa hiçbir şey değişmez. */
function transfer(queues, { from, to, week }) {
  const [giver, taker] = [queues.get(from), queues.get(to)];
  if (!giver.counts[week]) return false;
  const [source, target] = [withJob(giver, week, -1), withJob(taker, week, 1)];
  if (target.overflow || source.delay + target.delay >= giver.delay + taker.delay) return false;
  queues.set(from, source).set(to, target);
  return true;
}

const stepOf = ({ job, from, to }) => ({ from, to, week: job.week });

/** Aynı kişilere değmeyen devir kümeleri; birinin sırası ötekini etkilemez. */
function separateMoves(moves) {
  let groups = [];
  for (const move of moves) {
    const touching = groups.filter(({ people }) => people.has(move.from) || people.has(move.to));
    groups = [...groups.filter((group) => !touching.includes(group)), { people: new Set([move.from, move.to, ...touching.flatMap(({ people }) => [...people])]), moves: [...touching.flatMap((group) => group.moves), move] }];
  }
  return groups.map((group) => group.moves);
}

/** Sıra aranırken bırakılan en çok çıkmaz; bunu aşan plan ulaşılamaz sayılır ve gösterilmez. */
const MAX_DEAD_ENDS = 2000;

/**
 * Devirler tek tek onaylanır; bu yüzden her adımı toplam gecikmeyi azaltan bir sıra aranır.
 * Veren, alan ve termin haftası aynı olan devirler birbirinin yerine geçer: durum, her türden kaç
 * devrin kaldığıdır ve çıkmaz olduğu görülen durum yeniden denenmez. Sıra yoksa `null` döner.
 */
function* orderOf(moves, start) {
  const kinds = new Map();
  for (const move of moves) {
    const key = `${move.from}|${move.to}|${move.job.week}`;
    if (!kinds.has(key)) kinds.set(key, []);
    kinds.get(key).push(move);
  }
  const rows = [...kinds.values()];
  const used = rows.map(() => 0);
  const queues = new Map(start);
  const dead = new Set();
  const path = [];
  let next = 0;
  while (path.length < moves.length) {
    yield;
    const before = new Map(queues);
    while (next < rows.length) {
      if (used[next] < rows[next].length && transfer(queues, stepOf(rows[next][0]))) {
        used[next] += 1;
        if (!dead.has(used.join())) break;
        used[next] -= 1;
        for (const id of [rows[next][0].from, rows[next][0].to]) queues.set(id, before.get(id));
      }
      next += 1;
    }
    if (next < rows.length) {
      path.push({ kind: next, before });
      next = 0;
      continue;
    }
    dead.add(used.join());
    const last = path.pop();
    if (!last || dead.size > MAX_DEAD_ENDS) return null;
    used[last.kind] -= 1;
    for (const id of [rows[last.kind][0].from, rows[last.kind][0].to]) queues.set(id, last.before.get(id));
    next = last.kind + 1;
  }
  const taken = rows.map(() => 0);
  return path.map(({ kind }) => { taken[kind] += 1; return rows[kind][taken[kind] - 1]; });
}

/**
 * Şimdi yapılınca kalan devirlerin sırasını bozmayan devirleri söyleyen işlev. Listenin ilki her zaman
 * yapılabilir; ötekiler, üstlerindekilerden önce yapıldığında da her adım gecikmeyi azaltıyorsa açılır.
 * Yalnız sorulan devir ve ona kişi zinciriyle bağlı olanlar denenir; yanıt saklanır, liste uzadıkça yinelenmez.
 */
export function moveReadiness(problem, moves) {
  const start = startingQueues(problem);
  const linked = new Map(separateMoves(moves).flatMap((group) => {
    const members = new Set(group);
    const ordered = moves.filter((move) => members.has(move));
    return ordered.map((move, index) => [move, { ordered, index }]);
  }));
  const known = new Map();
  return (move) => {
    if (!known.has(move)) {
      const { ordered, index } = linked.get(move);
      const queues = new Map(start);
      known.set(move, transfer(queues, stepOf(move)) && ordered.slice(0, index).every((item) => transfer(queues, stepOf(item))));
    }
    return known.get(move);
  };
}

/** Bütün devirlerin adım adım yapılabildiği sıra; yoksa `null`. */
function* reachableOrder(moves, start) {
  const ordered = [];
  for (const group of separateMoves(moves)) {
    const order = yield* orderOf(group, start);
    if (!order) return null;
    ordered.push(...order);
  }
  return ordered;
}

/**
 * Yapılmaya başlanan planın kalanı, yeni sorunun işleriyle. `plan` baştaki bütün devirleri taşır: en az biri yapılmış ve
 * ötekiler hâlâ yapılabiliyor olmalıdır. Yapılan devir geri alındıysa (`plan.applied`) ya da başka bir şey değiştiyse `null` döner.
 * `ownerOf` görevin kayıttaki sorumlusudur: devredilen iş bitince ya da dengelemenin dışına çıkınca da yapılmış sayılır.
 */
export function remainingMoves(plan, problem, ownerOf = () => null) {
  const jobs = new Map(problem.jobs.map((job) => [job.id, job]));
  const left = [];
  for (const { job: { id }, from, to } of plan.moves) {
    const job = jobs.get(id);
    if ((job ? job.owner : ownerOf(id)) === to) continue;
    if (job?.owner !== from || !job.candidates?.has(to) || plan.applied?.has(id)) return null;
    left.push({ job, from, to });
  }
  return left.length && left.length < plan.moves.length ? left : null;
}

/** Kalan plan, ondan az ya da eşit devirle daha iyisi yoksa seçeneklerin arasına girer; geride bıraktığı seçenekler düşer. */
function withRemaining(problem, shown, moves) {
  const queues = [...queuesOf(problem, moves).values()];
  const delay = queues.reduce((sum, queue) => sum + queue.delay, 0);
  const count = moves.length;
  if (!verifyPlan(problem, { moves, delay }).valid || shown.some((option) => option.moves.length <= count && option.delay <= delay
    && (option.moves.length < count || option.delay < delay))) return shown;
  const before = shown.filter((option) => option.moves.length < count);
  const previous = before.at(-1);
  const kept = { threshold: (previous.delay - delay) / (count - previous.moves.length), moves, delay, overflow: queues.some((queue) => queue.overflow), kept: true };
  return [...before, kept, ...shown.filter((option) => option.moves.length > count && option.delay < delay)];
}

/**
 * Çözücünün seçeneklerinden yalnız en iyi olduğu kanıtlanan, bağımsız denetimden geçen ve adım adım ulaşılabilenler; devirler
 * uygulanacak sıradadır. `remaining`, yapılmaya başlanan planın kalan devirleridir.
 */
function* shownOptions(problem, options, remaining) {
  const start = startingQueues(problem);
  const shown = [];
  for (const option of options) {
    yield;
    if (!option.proven || !verifyPlan(problem, option).valid) continue;
    const moves = yield* reachableOrder(option.moves, start);
    if (moves) shown.push({ ...option, moves });
  }
  const order = remaining && (yield* reachableOrder(remaining, start));
  return order ? withRemaining(problem, shown, order) : shown;
}

function* solutionSteps(problem, remaining) { return yield* shownOptions(problem, yield* balanceSteps(problem), remaining); }

/** Gösterilecek seçenekler; `solve` verilirse çözücünün yerine geçer. */
export const verifiedOptions = (problem, solve = null, remaining = null) => runSteps(solve ? shownOptions(problem, solve(problem), remaining) : solutionSteps(problem, remaining));

/** Ekranı bekletmeden bir seferde çalışılan süre (ms). */
const SLICE = 12;

/** Büyük sorunu kısa dilimlerle çözer; seçenekler `done` ile verilir. Dönen işlev çözümü bırakır. */
export function solveInSlices(problem, done, remaining = null) {
  const steps = solutionSteps(problem, remaining);
  let timer = null;
  const work = () => {
    const end = performance.now() + SLICE;
    let step = steps.next();
    while (!step.done && performance.now() < end) step = steps.next();
    if (step.done) done(step.value);
    else timer = setTimeout(work);
  };
  timer = setTimeout(work);
  return () => clearTimeout(timer);
}

/**
 * Açılıştaki öneri: taşıma başına en az iki hafta kazandıran son seçenek. Daha
 * ötesinde her ek taşıma en çok bir haftalık iyileşme getirir. Yapılmaya başlanan
 * planın kalanı duruyorsa öneri odur.
 */
export function suggestedOption(options) {
  const kept = options.findIndex((option) => option.kept);
  if (kept >= 0) return kept;
  return Math.max(options.length > 1 ? 1 : 0, options.findLastIndex((option) => option.threshold >= 2));
}

const ownersOf = (task) => [...new Set((task.assigneeIds || []).map(String))];

function queueMembers(items, members, toggled) {
  const paces = observedPace(items, members.map((person) => String(person.id)));
  const own = new Map([...paces.keys()].map((id) => [id, []]));
  for (const item of items) for (const id of ownersOf(item.task)) own.get(id)?.push(item);
  return members.map((person) => {
    const id = String(person.id);
    const { pace, known } = paces.get(id);
    return {
      id, person, pace, known, receives: toggled.get(id) ?? known, projects: new Set(own.get(id).filter(({ arrival }) => arrival != null && arrival <= 0).map(({ task }) => String(task.projectId))),
      slots: weeklySlots(pace, QUEUE_WEEKS, plannedArrivals(own.get(id), QUEUE_WEEKS))
    };
  }).filter((member) => member.pace > 0);
}

/**
 * Yönetilen kişilerin işi, temposu ve taşınabilecek işler.
 *
 * Yük ve tempo kişinin GÖRÜNEN BÜTÜN işlerinden çıkar; kapsam tek projeye
 * daraltılsa da kişi boş görünmez. Kapsam yalnız hangi işin taşınabileceğini seçer.
 *
 * @param {object} input
 * @param {Array<object>} input.items yönetilen kişilerin bütün işleri (bkz. flowHistory)
 * @param {Array<object>} input.members yönetilen kişiler
 * @param {Set<string>} input.scope taşınabilecek işlerin kimlikleri
 * @param {Map<string, boolean>} input.toggled kullanıcının açıkça seçtiği iş alma durumları
 * @param {(task: object) => boolean} input.canAssign
 * @param {(task: object) => Array<{value: string}>} input.candidatesFor
 */
export function balanceProblem({ items, members, scope, toggled, canAssign, candidatesFor }) {
  const people = queueMembers(items, members, toggled);
  if (people.length < 2) return null;
  const known = new Set(people.map((member) => member.id));
  const receivers = new Set(people.filter((member) => member.receives).map((member) => member.id));
  const classes = new Map();
  const candidatesOf = (task) => {
    const options = candidatesFor(task);
    if (!classes.has(options)) classes.set(options, new Set(options.map((option) => String(option.value)).filter((id) => receivers.has(id))));
    return classes.get(options);
  };
  const jobs = [];
  const outside = { undated: 0, later: 0, fixed: 0, scoped: 0 };
  for (const item of openItems(items)) {
    const { task, due } = item;
    const owners = ownersOf(task);
    if (due == null) { outside.undated += 1; continue; }
    const week = dueWeek(due);
    if (week >= BALANCE_WEEKS) { outside.later += 1; continue; }
    const alone = owners.length === 1 && !(Number(task.assigneeCount) > 1);
    const free = alone && task.status !== 'in_progress' && canAssign(task);
    const movable = free && scope.has(String(task.id));
    if (!free) outside.fixed += 1;
    else if (!movable) outside.scoped += 1;
    const candidates = movable ? candidatesOf(task) : null;
    // Ortak iş, sorumlularının her birinin kuyruğunda yer tutar.
    for (const owner of owners) if (known.has(owner)) jobs.push({ id: alone ? task.id : `${task.id}/${owner}`, item, owner, week, due, project: String(task.projectId), candidates: candidates?.size ? candidates : null });
  }
  return { jobs, people, outside };
}
