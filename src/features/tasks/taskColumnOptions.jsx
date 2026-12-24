import { Avatar, PriorityIcon, StatusIcon } from '../../components/ui';
import { TASK_PRIORITY_FILTER_OPTIONS, TASK_STATUS_FILTER_OPTIONS } from '../../domain/constants/index.js';
import { projectColorVar } from '../../lib/colors.js';
import { compareAssigneesBySicil } from './taskDisplayValues.js';

function projectLabel(project) {
  if (!project) return '';
  return project.code ? `${project.code} · ${project.name}` : project.name;
}

/**
 * Seçmeli sütunun süzgeç seçenekleri; Liste ve Gantt aynısını kullanır.
 *
 * Liste, görünen değerlerle hâlen seçili değerlerin birleşimidir: seçili değer
 * satırlardan kalkınca menüden de kalksaydı kullanıcı işaretini kaldıramaz,
 * geride kapatamadığı gizli bir süzgeç kalırdı. Değerler kimliktir; aynı adlı
 * iki proje ya da kişi tek seçenekte birleşmez.
 *
 * @param {'proje'|'keyword'|'sorumlu'|'status'|'priority'} key
 * @param {Iterable<string>} visible öteki süzgeçlerden geçen satırlardaki değerler
 */
export function taskColumnOptions(key, visible, selected = [], { projects = [], people = [] } = {}) {
  const values = new Set(visible);
  for (const value of selected || []) values.add(String(value));
  if (key === 'proje') {
    return projects
      .filter((project) => values.has(String(project.id)))
      .sort((a, b) => projectLabel(a).localeCompare(projectLabel(b), 'tr'))
      .map((project) => ({
        value: String(project.id),
        label: projectLabel(project),
        keywords: [project.code, project.name, project.projectTypeCode, project.projectTypeName],
        icon: <span style={{ width: 8, height: 8, borderRadius: 2, background: projectColorVar(project.name) }} />
      }));
  }
  if (key === 'sorumlu') {
    // Sicil, unvan ve birim de aranabilir: binlerce kişilik dizinde ad tek başına yetmez.
    return people
      .filter((person) => values.has(String(person.id)))
      .sort(compareAssigneesBySicil)
      .map((person) => ({
        value: String(person.id),
        label: person.employeeNo ? `${person.employeeNo} · ${person.name}` : person.name,
        keywords: [person.name, person.employeeNo, person.username, person.role, person.team, person.organization?.department, person.organization?.unit],
        icon: <Avatar name={person.name} person={person} size="sm" />
      }));
  }
  if (key === 'status') {
    return TASK_STATUS_FILTER_OPTIONS
      .filter((status) => values.has(String(status.value)))
      .map((status) => ({ ...status, icon: <StatusIcon id={status.value} size={11} /> }));
  }
  if (key === 'priority') {
    return TASK_PRIORITY_FILTER_OPTIONS
      .filter((priority) => values.has(String(priority.id)))
      .map((priority) => ({ value: priority.id, label: priority.label, icon: <PriorityIcon id={priority.id} size={11} /> }));
  }
  return [...values].filter(Boolean).sort((a, b) => a.localeCompare(b, 'tr')).map((value) => ({ value, label: value }));
}
