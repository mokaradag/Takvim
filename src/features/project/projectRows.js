import { projectTypeMeta, isArchivedProject, projectSearchText } from '../../domain/projectTypes.js';
import { selectProjectRollupIndex } from '../../domain/selectors/index.js';
import { resolveProjectCalendar, resolveTaskCalendar, withCalendarIndex } from '../../scheduling/calendars/index.js';
import { TR_MONTHS, diffDays, parseDate, fmtISO } from '../../scheduling/dates/index.js';
import { getStatus } from '../../scheduling/metrics/index.js';
import { baselineReaders, baselineSnapshots } from '../gantt/ganttFigures.js';
import { wbsNodeFigures } from '../wbs/wbsNodeFigures.js';

/** Kritik yol sayısı boş kalan projede bunun nedeni. */
export const criticalGap = (row) => (row.partial
  ? 'Bütün görevleri görünmeyen projede kritik yol hesaplanmaz.'
  : row.historyMissing ? 'Kritik yol için eski tamamlanmış görevler yüklenmelidir.'
    : 'Çizelge hesaplanamadı. Plan tarihlerini ve bağımlılıkları denetleyin.');

/**
 * Proje satırları: kimlik, tür, sorumlu ve görevlerinden okunan toplamlar.
 *
 * Yalnızca kullanıcıya açık görevler sayılır; `partial` bunu söyler. Bütün ağı
 * görünmeyen projede kritik yol hesaplanamaz, `critical` boş kalır.
 */
export function projectRows({ projects, tasks, people = [], schedule, baselines, snapshots: baselineRows, calendars, todayKey }) {
  const ids = new Map(projects.map(({ id }) => [String(id), id]));
  const late = new Map();
  for (const task of tasks) {
    if (getStatus(task, todayKey).id !== 'overdue') continue;
    const id = ids.get(String(task.projectId));
    if (!late.has(id)) late.set(id, []);
    late.get(id).push(task);
  }
  const snapshots = baselineSnapshots(projects, baselines, baselineRows, tasks);
  const byId = new Map(projects.map((project) => [String(project.id), [project]]));
  const rollups = selectProjectRollupIndex(tasks, schedule?.tasks, {
    projectKey: (task) => ids.get(String(task.projectId)),
    calendarOf: (task) => resolveTaskCalendar(task, byId.get(String(task.projectId)), calendars),
    ...baselineReaders(snapshots, tasks)
  });
  const peopleById = new Map(people.map((person) => [String(person.id), person]));
  return withCalendarIndex(() => projects.map((project) => {
    const figures = wbsNodeFigures(rollups.get(project.id), resolveProjectCalendar(project, calendars));
    const lateTasks = late.get(project.id) || [];
    const scheduled = Boolean(schedule?.projects?.[project.id]) && !schedule.projects[project.id].error;
    return {
      project,
      type: projectTypeMeta(project.projectTypeCode, project.projectTypeName),
      archived: isArchivedProject(project),
      partial: project.accessLevel === 'PARTIAL',
      historyMissing: schedule?.projects?.[project.id]?.error?.code === 'HISTORY_REQUIRED',
      lead: peopleById.get(String(project.leadId)) || (project.lead ? { name: project.lead } : null),
      lateTasks,
      ...figures,
      late: lateTasks.length,
      critical: scheduled && figures.total ? figures.critical : null
    };
  }));
}

export const projectRowText = (row) => `${projectSearchText(row.project)} ${row.lead?.name || ''}`.toLocaleLowerCase('tr-TR');

/** Satırlar türlerine göre kümelenir; küme içindeki sıra tablonun sıralamasıdır. */
export function groupRowsByType(rows) {
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row.type.code)) groups.set(row.type.code, { type: row.type, rows: [] });
    groups.get(row.type.code).rows.push(row);
  }
  return [...groups.values()].sort((left, right) => left.type.order - right.type.order || left.type.name.localeCompare(right.type.name, 'tr'));
}

const TICK_MONTHS = [1, 2, 3, 6, 12, 24, 60, 120];
const TICK_LIMIT = 4;
// Bu yüzdenin sağında başlayan etiket sütunun dışına taşardı.
const TICK_END = 80;

/** Plan şeridinin ay ya da yıl çizgileri; en çok beş tanedir. */
export function spanTicks(span) {
  if (!span?.start || !span.finish || !Number.isFinite(span.days) || span.days <= 0) return [];
  const start = parseDate(span.start);
  const finish = parseDate(span.finish);
  if (!(start <= finish) || fmtISO(start) !== String(span.start).slice(0, 10) || fmtISO(finish) !== String(span.finish).slice(0, 10)) return [];
  const months = (finish.getFullYear() - start.getFullYear()) * 12 + finish.getMonth() - start.getMonth();
  const step = TICK_MONTHS.find((size) => months / size <= TICK_LIMIT) || 12 * Math.ceil(months / (12 * TICK_LIMIT));
  const ticks = [];
  for (let month = Math.ceil((start.getFullYear() * 12 + start.getMonth() + (start.getDate() > 1 ? 1 : 0)) / step) * step, index = 0; index <= TICK_LIMIT; index += 1, month += step) {
    const day = new Date(Math.floor(month / 12), month % 12, 1);
    if (!(day <= finish)) return ticks;
    const left = (diffDays(day, start) / span.days) * 100;
    if (!Number.isFinite(left) || left < 0 || left > TICK_END) return ticks;
    ticks.push({ left, label: step >= 12 ? String(day.getFullYear()) : `${TR_MONTHS[day.getMonth()]}${day.getMonth() === 0 || !ticks.length ? ` ’${String(day.getFullYear()).slice(2)}` : ''}` });
  }
  return ticks;
}
