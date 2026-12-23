import { projectTypeMeta, isArchivedProject, projectSearchText } from '../../domain/projectTypes.js';
import { selectProjectRollupIndex } from '../../domain/selectors/index.js';
import { resolveProjectCalendar } from '../../scheduling/calendars/index.js';
import { TR_MONTHS, diffDays, parseDate } from '../../scheduling/dates/index.js';
import { getStatus } from '../../scheduling/metrics/index.js';
import { baselineSnapshots } from '../gantt/ganttFigures.js';
import { wbsNodeFigures } from '../wbs/wbsNodeFigures.js';

/**
 * Proje satırları: kimlik, tür, sorumlu ve görevlerinden okunan toplamlar.
 *
 * Yalnızca kullanıcıya açık görevler sayılır; `partial` bunu söyler. Bütün ağı
 * görünmeyen projede kritik yol hesaplanamaz, `critical` boş kalır.
 */
export function projectRows({ projects, tasks, people = [], schedule, baselines, snapshots: baselineRows, calendars, todayKey }) {
  const late = new Map();
  for (const task of tasks) {
    if (getStatus(task, todayKey).id !== 'overdue') continue;
    if (!late.has(task.projectId)) late.set(task.projectId, []);
    late.get(task.projectId).push(task);
  }
  const snapshots = baselineSnapshots(projects, baselines, baselineRows);
  const rollups = selectProjectRollupIndex(tasks, schedule?.tasks, { baselineFinishOf: (task) => snapshots.get(task.id)?.plannedFinish });
  const peopleById = new Map(people.map((person) => [String(person.id), person]));
  return projects.map((project) => {
    const figures = wbsNodeFigures(rollups.get(project.id), resolveProjectCalendar(project, calendars));
    const lateTasks = late.get(project.id) || [];
    const scheduled = Boolean(schedule?.projects?.[project.id]) && !schedule.projects[project.id].error;
    return {
      project,
      type: projectTypeMeta(project.projectTypeCode, project.projectTypeName),
      archived: isArchivedProject(project),
      partial: project.accessLevel === 'PARTIAL',
      lead: peopleById.get(String(project.leadId)) || (project.lead ? { name: project.lead } : null),
      lateTasks,
      ...figures,
      late: lateTasks.length,
      critical: scheduled && figures.total ? figures.critical : null
    };
  });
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
const TICK_LIMIT = 5;
// Bu yüzdenin sağında başlayan etiket sütunun dışına taşardı.
const TICK_END = 86;

/** Plan şeridinin ay ya da yıl çizgileri; en çok yedi tanedir. */
export function spanTicks(span) {
  if (!span) return [];
  const start = parseDate(span.start);
  const finish = parseDate(span.finish);
  const months = (finish.getFullYear() - start.getFullYear()) * 12 + finish.getMonth() - start.getMonth();
  const step = TICK_MONTHS.find((size) => months / size <= TICK_LIMIT) || TICK_MONTHS.at(-1);
  const ticks = [];
  for (let month = Math.ceil((start.getFullYear() * 12 + start.getMonth() + (start.getDate() > 1 ? 1 : 0)) / step) * step; ; month += step) {
    const day = new Date(Math.floor(month / 12), month % 12, 1);
    if (day > finish) return ticks;
    const left = (diffDays(day, start) / span.days) * 100;
    if (left > TICK_END) return ticks;
    ticks.push({ left, label: step >= 12 ? String(day.getFullYear()) : `${TR_MONTHS[day.getMonth()]}${day.getMonth() === 0 || !ticks.length ? ` ’${String(day.getFullYear()).slice(2)}` : ''}` });
  }
}
