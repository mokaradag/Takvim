import { QUEUE_WEEKS, balanceWork, dueWeek, observedPace, verifyPlan, weeklySlots } from '../../scheduling/flow/allocation.js';
import { openItems, plannedArrivals } from '../../scheduling/flow/history.js';

const BALANCE_WEEKS = 8;

/** Çözücünün seçeneklerinden yalnız en iyi olduğu kanıtlanan ve bağımsız denetimden geçenler gösterilir. */
export const verifiedOptions = (problem, solve = balanceWork) => solve(problem).filter((option) => option.proven && verifyPlan(problem, option).valid);

/**
 * Açılıştaki öneri: taşıma başına en az iki hafta kazandıran son seçenek. Daha
 * ötesinde her ek taşıma en çok bir haftalık iyileşme getirir.
 */
export function suggestedOption(options) {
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
  const outside = { undated: 0, later: 0, fixed: 0 };
  for (const item of openItems(items)) {
    const { task, due } = item;
    const owners = ownersOf(task);
    if (due == null) { outside.undated += 1; continue; }
    const week = dueWeek(due);
    if (week >= BALANCE_WEEKS) { outside.later += 1; continue; }
    const alone = owners.length === 1 && !(Number(task.assigneeCount) > 1);
    const movable = alone && scope.has(String(task.id)) && task.status !== 'in_progress' && canAssign(task);
    if (!movable) outside.fixed += 1;
    const candidates = movable ? candidatesOf(task) : null;
    // Ortak iş, sorumlularının her birinin kuyruğunda yer tutar.
    for (const owner of owners) if (known.has(owner)) jobs.push({ id: alone ? task.id : `${task.id}/${owner}`, item, owner, week, due, project: String(task.projectId), candidates: candidates?.size ? candidates : null });
  }
  return { jobs, people, outside };
}
