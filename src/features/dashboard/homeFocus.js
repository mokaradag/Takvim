import { directorateKey, unitKey } from '../../domain/organization/organizationHierarchy.js';
import { diffDays, endOfWeek } from '../../scheduling/dates/index.js';

/**
 * Ana sayfanın odağı: hangi görevlerin özetleneceği.
 *
 * Odak bir sunum tercihidir, yetki değildir. Üç odak da kullanıcının zaten
 * yetkili olduğu görev kümesini daraltır; hiçbiri yeni veri istemez.
 */
export const HOME_FOCUSES = Object.freeze([
  Object.freeze({ id: 'mine', label: 'İşlerim', icon: 'User' }),
  Object.freeze({ id: 'team', label: 'Ekibim', icon: 'Users' }),
  Object.freeze({ id: 'projects', label: 'Projeler', icon: 'Briefcase' })
]);

/** Kaydedilmiş seçim yoksa yönetim kapsamı olan ekibini, diğerleri kendi işlerini görür. */
export function resolveHomeFocus(preference, { isExecutive = false } = {}) {
  if (HOME_FOCUSES.some((focus) => focus.id === preference)) return preference;
  return isExecutive ? 'team' : 'mine';
}

/**
 * "Ekibim" kümesindeki kişiler: önce kurumsal yönetim kapsamı, o yoksa
 * kullanıcının kendi birimi. İkisi de bilinmiyorsa `null` döner ve çalışma
 * alanında görülebilen herkes gösterilir.
 */
export function homeTeamIds({ currentUser, people = [], assignmentScopeSicils = [] }) {
  const ownId = currentUser?.id == null ? null : String(currentUser.id);
  const scope = Array.from(assignmentScopeSicils, String);
  if (scope.some((id) => id !== ownId)) return new Set(scope);
  const identity = (person) => unitKey(person) || (person?.organization?.unit
    ? JSON.stringify([directorateKey(person), person.organization.unit]) : null);
  const unit = identity(people.find((person) => String(person.id) === ownId));
  return unit
    ? new Set(people.filter((person) => identity(person) === unit).map((person) => String(person.id)))
    : null;
}

export function focusTasks(tasks, focus, { currentUserId = null, teamIds = null } = {}) {
  if (focus === 'mine') {
    return tasks.filter((task) => (task.assigneeIds || []).some((id) => String(id) === String(currentUserId)));
  }
  if (focus === 'team' && teamIds) {
    return tasks.filter((task) => (task.assigneeIds || []).some((id) => teamIds.has(String(id))));
  }
  return tasks;
}

function daysToDue(task, today) {
  return task.targetFinish ? diffDays(task.targetFinish, today) : null;
}

/** Açık görevlerin termine göre sayımı; cümle ve günün özeti aynı sayıları kullanır. */
export function dueCounts(tasks, today) {
  const weekEnd = diffDays(endOfWeek(today), today);
  const counts = { open: 0, overdue: 0, today: 0, week: 0 };
  for (const task of tasks) {
    if (task.status === 'done') continue;
    counts.open += 1;
    const days = daysToDue(task, today);
    if (days == null) continue;
    if (days < 0) counts.overdue += 1;
    else if (days === 0) counts.today += 1;
    else if (days <= weekEnd) counts.week += 1;
  }
  return counts;
}

/** Ana sayfanın durum cümlesi: önce müdahale isteyen, sonra bugünün işi. */
export function homeHeadline(focus, tasks, today) {
  const counts = dueCounts(tasks, today);
  if (focus === 'projects') {
    const names = new Set(tasks.map((task) => task.projectId));
    const late = new Set(tasks
      .filter((task) => task.status !== 'done' && (daysToDue(task, today) ?? 0) < 0)
      .map((task) => task.projectId));
    if (!names.size) return 'Gösterilecek proje yok.';
    if (names.size === 1) return late.size ? 'Projede geciken iş var.' : 'Projede geciken iş yok.';
    return late.size
      ? `${names.size} projenin ${late.size} tanesinde geciken iş var.`
      : `${names.size} projede geciken iş yok.`;
  }
  const subject = focus === 'team' ? 'Ekibinizde' : 'Üzerinizde';
  if (!counts.open) return `${subject} açık iş yok.`;
  const parts = [
    counts.overdue ? `${counts.overdue} geciken` : null,
    counts.today ? `bugün teslim edilecek ${counts.today}` : null
  ].filter(Boolean);
  if (parts.length) return `${subject} ${parts.join(' ve ')} iş var.`;
  return counts.week
    ? `${subject} geciken iş yok; bu hafta ${counts.week} teslim var.`
    : `${subject} geciken iş yok.`;
}
