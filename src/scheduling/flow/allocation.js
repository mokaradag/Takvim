import { HISTORY_START } from './history.js';

/**
 * İş yükü dengeleme: hangi işler kime geçerse beklenen gecikme en çok azalır?
 *
 * Her kişi kendi gözlenen temposuyla, termini en yakın işten başlar. Bir işin
 * gecikmesi, sırası geldiği hafta ile termin haftası arasındaki farktır. Taşımanın
 * bir bedeli vardır. Eşik toplam kazanç ile devir sayısı arasındaki tercihi belirler.
 * Bu bedelle sorun en küçük maliyetli akıştır; eksi döngüler bitene kadar
 * iyileştirilir ve düğüm gizilleri çözümün en iyi olduğunu ayrıca kanıtlar.
 * Bedel büyükten küçüğe indirildikçe farklı maliyetlere karşılık gelen seçenekler çıkar.
 *
 * İşin ne kadar emek istediği kayıtlı olmadığı için birim iş sayısıdır, saat
 * değildir. Tempo müsaitlik demek değildir; kullanıcı kişiyi dışarıda bırakabilir.
 */

/** Az geçmişi olan kişinin temposu, ekip ortalamasına bu kadar haftalık ağırlıkla yaklaşır. */
const PRIOR_WEEKS = 4;
/** Kuyruk bu kadar haftada sayılır; daha uzunu son haftada toplanır. */
export const QUEUE_WEEKS = 26;

/**
 * Kişi başına haftalık tamamlanan iş; `items` ekibin geçmişidir. `known`, tempoyu
 * kişinin kendi bitirdiği bir işin desteklediğini söyler; yoksa değer yalnız ekip
 * ortalamasına yaslanır. Gözlem süresi, her yüklemede bulunan işlerden okunur: başlamış
 * açık işler ve geçmiş penceresinde bitenler. Sonradan yüklenen eski kayıt tempoyu değiştirmez.
 * Başlamamış iş sayılmaz: devredilebilir ve devredildiği kişinin temposunu değiştirmemelidir.
 * Ne başladığı ne bitirdiği işi olan kişi bütün pencere boyunca gözlenmiş sayılır.
 */
export function observedPace(items, personIds, weeks = 12) {
  const since = 1 - weeks * 7;
  const people = new Map(personIds.map((id) => [id, { done: 0, first: null }]));
  for (const { task, arrival, finish } of items) {
    if (finish == null ? arrival > 0 || task.status !== 'in_progress' : finish < HISTORY_START) continue;
    for (const id of task.assigneeIds || []) {
      const person = people.get(String(id));
      if (!person) continue;
      person.first = Math.min(person.first ?? 0, arrival ?? since);
      if (finish != null && finish >= since) person.done += 1;
    }
  }
  const seen = ({ first }) => (first == null ? weeks : Math.min(weeks, Math.ceil((1 - first) / 7)));
  const rows = [...people.values()].filter((person) => person.done);
  const total = rows.reduce((sum, person) => sum + seen(person), 0);
  const average = total ? rows.reduce((sum, person) => sum + person.done, 0) / total : 0;
  return new Map(Array.from(people, ([id, person]) => [id, { pace: (person.done + PRIOR_WEEKS * average) / (seen(person) + PRIOR_WEEKS), known: person.done > 0 }]));
}

/** Kişinin haftalara göre iş yeri; kesirli tempo haftalara yayılır, yinelenen iş önce yerleşir. */
export function weeklySlots(pace, horizon, reserved = []) {
  let carry = 0;
  return Array.from({ length: horizon }, (_, week) => {
    const total = Math.floor(pace * (week + 1) + 1e-9) - Math.floor(pace * week + 1e-9);
    const free = total - (reserved[week] ?? 0) - carry;
    carry = Math.max(0, -free);
    return Math.max(0, free);
  });
}

/** Terminin haftası; geciken iş ilk haftadadır. */
export const dueWeek = (due) => (Math.max(0, Math.ceil(due / 7) - 1));

/**
 * Kişinin işleri termin sırasıyla kendi temposuna yerleşir.
 * @returns {{delay: number, late: number[], weeks: number, overflow: boolean}} toplam gecikme (hafta),
 * termin haftasına göre geciken iş sayısı ve son işin bittiği hafta. `overflow`, kuyruğun son haftaya
 * sığmadığını söyler: gecikme ve bitiş en az bu kadardır.
 */
export const queueOf = (dues, slots) => queueOfCounts(countWeeks(dues), slots);

/** Termin haftalarına göre iş sayısı. */
export function countWeeks(dues) {
  const counts = [];
  for (const due of dues) {
    while (counts.length <= due) counts.push(0);
    counts[due] += 1;
  }
  return counts;
}

/** `queueOf` sonucu, termin haftalarına göre iş sayılarından. */
export function queueOfCounts(counts, slots) {
  const late = new Array(slots.length).fill(0);
  const last = slots.length - 1;
  let [delay, week, used, total] = [0, 0, 0, 0];
  counts.forEach((count, due) => {
    total += count;
    for (let left = count; left > 0;) {
      while (week < last && used >= slots[week]) { week += 1; used = 0; }
      const taken = week < last ? Math.min(left, slots[week] - used) : left;
      used += taken;
      left -= taken;
      if (week <= due) continue;
      delay += (week - due) * taken;
      late[due] += taken;
    }
  });
  return { delay, late, weeks: total ? week + 1 : 0, overflow: used > slots[week] };
}

/** Kapasiteli ve maliyetli ağ; her okun geri oku kendisinden sonraki numaradadır (`ok ^ 1`). */
class FlowNetwork {
  constructor() { this.nodes = 0; this.from = []; this.to = []; this.capacity = []; this.cost = []; this.flow = []; }

  node() { this.nodes += 1; return this.nodes - 1; }

  arc(from, to, capacity, cost = 0) {
    this.from.push(from, to);
    this.to.push(to, from);
    this.capacity.push(capacity, 0);
    this.cost.push(cost, -cost);
    this.flow.push(0, 0);
    return this.from.length - 2;
  }

  /** Kurulan ağı düz dizilere çevirir; düğümden çıkan oklar yan yana okunur. */
  seal() {
    this.from = Int32Array.from(this.from);
    this.to = Int32Array.from(this.to);
    for (const key of ['capacity', 'cost', 'flow']) this[key] = Float64Array.from(this[key]);
    this.start = new Int32Array(this.nodes + 1);
    for (const node of this.from) this.start[node + 1] += 1;
    for (let node = 0; node < this.nodes; node += 1) this.start[node + 1] += this.start[node];
    const next = this.start.slice(0, this.nodes);
    this.leaving = new Int32Array(this.from.length);
    this.from.forEach((node, arc) => { this.leaving[next[node]] = arc; next[node] += 1; });
    return this;
  }

  push(arc, amount) { this.flow[arc] += amount; this.flow[arc ^ 1] -= amount; }

  reprice(arc, cost) { this.cost[arc] = cost; this.cost[arc ^ 1] = -cost; }

  /**
   * Kazançlı döngüler bitene kadar akışı iyileştirir. `potential` bir önceki
   * çözümden gelir; yalnız bozulan yerden başlandığı için küçük değişiklik ucuzdur.
   * Her turun sonunda durur; çağıran, uzun çözümü ekranı bekletmeden bölebilir.
   */
  *improve(potential) {
    const { from, to, capacity, cost, flow, start, leaving, nodes } = this;
    const through = new Int32Array(nodes).fill(-1);
    const waiting = new Uint8Array(nodes);
    let queue = [];
    const wait = (node) => { if (!waiting[node]) { waiting[node] = 1; queue.push(node); } };
    for (let arc = 0; arc < from.length; arc += 1) if (flow[arc] < capacity[arc] && potential[from[arc]] + cost[arc] < potential[to[arc]]) wait(from[arc]);
    // Döngü aranması bütün düğümleri gezer; bu yüzden her adımda değil, düğüm sayısı kadar iyileştirmede bir yapılır.
    let left = nodes;
    while (queue.length) {
      const round = queue;
      queue = [];
      for (const node of round) {
        waiting[node] = 0;
        for (let place = start[node]; place < start[node + 1]; place += 1) {
          const arc = leaving[place];
          const next = potential[node] + cost[arc];
          if (flow[arc] >= capacity[arc] || next >= potential[to[arc]]) continue;
          potential[to[arc]] = next;
          through[to[arc]] = arc;
          wait(to[arc]);
          left -= 1;
        }
        if (left > 0) continue;
        left = nodes;
        this.cancel(through).forEach(wait);
      }
      yield;
    }
  }

  /**
   * Öncül zincirinin kapandığı yerler maliyeti eksi döngülerdir; her birine en dar
   * yeri kadar akış gönderilir. Akışı değişen düğümler döner.
   */
  cancel(through) {
    const { from, capacity, flow, nodes } = this;
    const seen = new Int32Array(nodes);
    const touched = [];
    for (let first = 0; first < nodes; first += 1) {
      let node = first;
      while (!seen[node] && through[node] >= 0) { seen[node] = first + 1; node = from[through[node]]; }
      if (seen[node] !== first + 1 || through[node] < 0) { seen[node] ||= first + 1; continue; }
      const cycle = [];
      for (let at = node; !cycle.length || at !== node; at = from[through[at]]) cycle.push(at);
      const amount = Math.min(...cycle.map((at) => capacity[through[at]] - flow[through[at]]));
      for (const at of cycle) this.push(through[at], amount);
      for (const at of cycle) through[at] = -1;
      touched.push(...cycle);
    }
    return touched;
  }

  /** Eşlek gizillerle en iyilik belgesi: kalan ağda hiçbir ok kazanç vaat etmez. */
  isOptimal(potential) {
    return this.from.every((node, arc) => this.flow[arc] >= this.capacity[arc] || potential[node] + this.cost[arc] >= potential[this.to[arc]]);
  }
}

const jobOrder = (left, right) => left.due - right.due || String(left.id).localeCompare(String(right.id));

/** Sorumlusu, termin haftası, projesi ve adayları aynı olan işler birbirinin yerine geçer. */
function groupJobs(jobs) {
  const groups = new Map();
  const classes = new Map();
  for (const job of [...jobs].sort(jobOrder)) {
    if (job.candidates && !classes.has(job.candidates)) classes.set(job.candidates, classes.size);
    const hub = job.candidates ? `${classes.get(job.candidates)}|${job.week}|${job.project ?? ''}` : null;
    const key = `${job.owner}|${hub ?? job.week}`;
    if (!groups.has(key)) groups.set(key, { owner: job.owner, week: job.week, project: job.project, candidates: job.candidates, hub, jobs: [] });
    groups.get(key).jobs.push(job);
  }
  return [...groups.values()];
}

/**
 * Ağ: iş kümesi ya sorumlusunda kalır ya da ortak bir düğümden başkasına geçer;
 * kişide bir hafta geç bitmek bir birimdir, erken bitmek bedelsizdir.
 */
function buildNetwork(groups, people, unit) {
  const network = new FlowNetwork();
  const sink = network.node();
  const places = new Map(people.map((person) => {
    const nodes = person.slots.map(() => network.node());
    const slots = nodes.map((node, week) => {
      if (week) {
        network.arc(node, nodes[week - 1], Infinity);
        network.arc(nodes[week - 1], node, Infinity, unit);
      }
      return network.arc(node, sink, week === nodes.length - 1 ? Infinity : person.slots[week]);
    });
    return [person.id, { person, nodes, slots }];
  }));
  const hubs = new Map();
  for (const group of groups) {
    const own = places.get(group.owner);
    const node = network.node();
    group.keep = network.arc(node, own.nodes[group.week], group.jobs.length);
    if (!group.hub) continue;
    if (!hubs.has(group.hub)) {
      const hub = network.node();
      // Eşit kazançta iş, aynı projede çalışmış kişiye gider.
      const out = [...group.candidates].filter((id) => places.has(id)).sort().map((id) => ({ id, arc: network.arc(hub, places.get(id).nodes[group.week], Infinity, places.get(id).person.projects?.has(group.project) ? 0 : 1) }));
      hubs.set(group.hub, { node: hub, out, groups: [] });
    }
    const hub = hubs.get(group.hub);
    group.leave = network.arc(node, hub.node, group.jobs.length);
    hub.groups.push(group);
  }
  return { network: network.seal(), places, hubs };
}

/** Başlangıç akışı: herkes kendi işini termin sırasıyla yapar. */
function keepOwnWork({ network, places }, groups) {
  const between = (from, to) => network.leaving.subarray(network.start[from], network.start[from + 1]).find((arc) => network.to[arc] === to && network.capacity[arc]);
  for (const group of [...groups].sort((left, right) => left.week - right.week)) {
    const { nodes, slots } = places.get(group.owner);
    network.push(group.keep, group.jobs.length);
    let week = 0;
    for (let left = group.jobs.length; left > 0; left -= 1) {
      while (network.flow[slots[week]] >= network.capacity[slots[week]]) week += 1;
      network.push(slots[week], 1);
      const step = Math.sign(week - group.week);
      for (let at = group.week; at !== week; at += step) network.push(between(nodes[at], nodes[at + step]), 1);
    }
  }
}

/** Akıştaki taşımaları işlere yazar; kümede termini en geç olan iş gider. */
function readMoves({ network, hubs }) {
  const moves = [];
  for (const { out, groups } of hubs.values()) {
    const leaving = groups.flatMap((group) => group.jobs.slice(group.jobs.length - network.flow[group.leave]));
    const arriving = out.flatMap(({ id, arc }) => new Array(network.flow[arc]).fill(id));
    leaving.forEach((job, index) => moves.push({ job, from: job.owner, to: arriving[index] }));
  }
  return moves.sort((left, right) => jobOrder(left.job, right.job));
}

/** Dağılımın kişilere göre kuyruğu; öneriyi üreten ağdan bağımsız hesaplanır. */
export function queuesOf({ jobs, people }, moves = []) {
  const target = new Map(moves.map((move) => [move.job.id, move.to]));
  const dues = new Map(people.map((person) => [person.id, []]));
  for (const job of jobs) dues.get(target.get(job.id) ?? job.owner).push(job.week);
  return new Map(people.map((person) => [person.id, { dues: dues.get(person.id), ...queueOf(dues.get(person.id), person.slots) }]));
}

const totalDelay = (queues) => [...queues.values()].reduce((sum, queue) => sum + queue.delay, 0);

/**
 * Verimli dağılımlar, az taşımadan çoğa. İlk seçenek bugünkü dağılımdır.
 *
 * @param {object} problem
 * @param {Array<{id, owner, due: number, week: number, project, candidates: Set|null}>} problem.jobs `candidates` yoksa iş taşınamaz
 * @param {Array<{id, slots: number[], projects: Set}>} problem.people
 * @returns {Array<{threshold: number|null, moves: Array<{job, from, to}>, delay: number, proven: boolean}>}
 */
export const balanceWork = (problem) => runSteps(balanceSteps(problem));

/** Adım adım çözümü ara vermeden bitirir. */
export function runSteps(steps) {
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

/** `balanceWork` çözümünün kısa adımları; seçenekler son adımda döner. */
export function* balanceSteps({ jobs, people }) {
  // Bir haftalık kazanç, bütün eşitlik bozucuların toplamından ağırdır. Kazancı tam `threshold`
  // olan taşıma yapılır (`transfer` indirim); bu indirim, aynı projede çalışmış kişiyi yeğleten
  // bütün farkların (ötekine 1 ek) toplamından da ağırdır.
  const transfer = jobs.length + 1;
  const unit = transfer * transfer;
  const groups = groupJobs(jobs);
  const state = buildNetwork(groups, people, unit);
  const { network } = state;
  keepOwnWork(state, groups);
  const options = [{ threshold: null, moves: [], delay: totalDelay(queuesOf({ jobs, people })), proven: true }];
  const potential = new Float64Array(network.nodes);
  const priced = groups.filter((group) => group.hub);
  for (let threshold = priced.length ? Math.max(...people.map((person) => person.slots.length)) : -1; threshold >= 0; threshold -= 1) {
    // Son çözümde bir haftalık kazanç tüm devirlerden, bir devir de tüm deneyim farklarından ağırdır.
    for (const group of priced) network.reprice(group.leave, threshold ? threshold * unit - transfer : transfer);
    yield* network.improve(potential);
    const moves = readMoves(state);
    if (moves.length === options.at(-1).moves.length) continue;
    const queues = queuesOf({ jobs, people }, moves);
    const delay = totalDelay(queues);
    if (delay >= options.at(-1).delay) continue;
    options.push({ threshold: threshold || 1 / transfer, moves, delay, overflow: [...queues.values()].some((row) => row.overflow), proven: network.isOptimal(potential) });
  }
  return options;
}

/**
 * Önerinin bağımsız denetimi: kısıtlar özgün sorundan, gecikme kişi kişi yeniden
 * hesaplanır. Çözücünün iç durumunu kullanmaz.
 */
export function verifyPlan({ jobs, people }, { moves, delay }) {
  const issues = [];
  const known = new Set(people.map((person) => person.id));
  const originals = new Map(jobs.map((job) => [job.id, job]));
  if (originals.size !== jobs.length || jobs.some((job) => job.id == null || !known.has(job.owner))) {
    return { valid: false, issues: ['Görev veya sorumlu kimliği geçersiz.'] };
  }
  const moved = new Set();
  for (const move of moves) {
    const { from, to } = move;
    const job = originals.get(move.job?.id);
    if (!job) { issues.push('Görev tanınmıyor.'); continue; }
    if (moved.has(job.id)) issues.push(`${job.id}: iki kez taşınıyor`);
    if (!job.candidates?.has(to) || !known.has(to)) issues.push(`${job.id}: ${to} bu işi alamaz`);
    if (from !== job.owner || to === job.owner) issues.push(`${job.id}: sorumlusu değişmiyor`);
    moved.add(job.id);
  }
  if (issues.length) return { valid: false, issues };
  const found = totalDelay(queuesOf({ jobs, people }, moves));
  if (found !== delay) issues.push(`gecikme ${delay} bildirildi, ${found} bulundu`);
  if (moves.length && found >= totalDelay(queuesOf({ jobs, people }))) issues.push('taşımalar gecikmeyi azaltmıyor');
  return { valid: !issues.length, issues };
}
