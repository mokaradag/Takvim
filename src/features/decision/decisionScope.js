import { taskAssigneeOrganizationPeople } from '../../domain/organization/taskOrganizationFilter.js';
import { directorateKey, departmentKey, orgKeyLabel, orgKeyParentLabel, unitKey } from '../../domain/organization/organizationHierarchy.js';

/**
 * Kapsam ve kırılım: hangi işler sorulur, hangi kollar karşılaştırılır?
 *
 * Düzey yalnız başlangıç görünümünü seçer. Bütün kapsamlar kullanıcının zaten
 * görebildiği işleri daraltır; hiçbiri yeni veri istemez, yetki vermez.
 */

export const DECISION_FOCUSES = Object.freeze([
  Object.freeze({ id: 'mine', label: 'İşlerim', icon: 'User' }),
  Object.freeze({ id: 'team', label: 'Ekibim', icon: 'Users' }),
  Object.freeze({ id: 'all', label: 'Tümü', icon: 'Layers' })
]);

export const HORIZONS = Object.freeze([4, 8, 12]);

export const focusOfLevel = (level) => (level === 'member' ? 'mine' : level === 'sector' ? 'all' : 'team');

export const BREAKDOWNS = Object.freeze({
  directorate: { label: 'Direktörlük', noun: 'direktörlük', keyOf: directorateKey },
  department: { label: 'Müdürlük', noun: 'müdürlük', keyOf: departmentKey },
  unit: { label: 'Birim', noun: 'birim', keyOf: unitKey },
  project: { label: 'Proje', noun: 'proje' }
});

const FIRST_BREAKDOWN = Object.freeze({ member: 'project', lead: 'project', manager: 'unit', director: 'department', sector: 'directorate' });

/** Yalnız adla kayıtlı eski görevin sorumlusu, ad rehberde tekse kimliğiyle okunur; öteki görevler olduğu gibi kalır. */
export const withAssigneeIds = (tasks, index) => tasks.map((task) => (task.assigneeIds?.length || !task.sorumlu?.length ? task
  : { ...task, assigneeIds: taskAssigneeOrganizationPeople(task, index).map((person) => person.id) }));

const repeated = (names) => {
  const seen = new Set();
  return new Set(names.filter((name) => seen.has(name) || !seen.add(name)));
};

/** Kişilerin yazılacak adı; adaşlar sicilleriyle ayrılır. */
export function personLabels(people) {
  const shared = repeated(people.map((person) => person.name));
  return new Map(people.map((person) => [String(person.id), shared.has(person.name) ? `${person.name} (${person.employeeNo ?? person.id})` : person.name]));
}

/** Projelerin yazılacak adı; aynı adlılar koduyla, kod da ayırmıyorsa kimliğiyle ayrılır. */
function projectLabels(projects) {
  const shared = repeated(projects.map((project) => project.name));
  const coded = projects.map((project) => (shared.has(project.name) && project.code ? `${project.name} · ${project.code}` : project.name));
  const unresolved = repeated(coded);
  return new Map(projects.map((project, index) => [String(project.id), unresolved.has(coded[index]) ? `${coded[index]} · ${project.id}` : coded[index]]));
}

/** Kollara göre işler; ortak iş sorumlularının her kolunda sayılır. Tek kollu kırılım karşılaştırma değildir. */
export function breakdownsOf(items, people, projects) {
  const byId = new Map(people.map((person) => [String(person.id), person]));
  const names = projectLabels(projects);
  const result = {};
  for (const [level, { keyOf }] of Object.entries(BREAKDOWNS)) {
    const groups = new Map();
    for (const item of items) {
      const { assigneeIds, projectId } = item.task;
      const keys = keyOf ? new Set((assigneeIds || []).map((id) => byId.get(String(id))).filter(Boolean).map(keyOf).filter(Boolean)) : [String(projectId)];
      for (const key of keys) {
        if (!groups.has(key)) groups.set(key, { id: key, name: keyOf ? orgKeyLabel(key, level) : names.get(key) ?? 'Proje', items: [] });
        groups.get(key).items.push(item);
      }
    }
    if (groups.size <= 1) continue;
    const counts = new Map();
    for (const { name } of groups.values()) counts.set(name, (counts.get(name) ?? 0) + 1);
    result[level] = [...groups.values()].map((group) => {
      const parent = keyOf && counts.get(group.name) > 1 && orgKeyParentLabel(group.id, level);
      return parent ? { ...group, name: `${group.name} · ${parent}` } : group;
    });
  }
  return result;
}

/** İki kol birbirinin tersini söyler; altındaki örgüt düzeyi en az üç kol gösteriyorsa sayfa onunla açılır. */
const WORTH_COMPARING = 3;

export function resolveBreakdown(preference, available, level) {
  if (available[preference]) return preference;
  const order = Object.keys(BREAKDOWNS);
  const start = order.indexOf(FIRST_BREAKDOWN[level] ?? 'project');
  const inner = order.slice(start);
  return inner.find((id) => BREAKDOWNS[id].keyOf && available[id]?.length >= WORTH_COMPARING)
    ?? [...inner, ...order.slice(0, start).reverse()].find((id) => available[id]) ?? null;
}
