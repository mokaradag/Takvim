import { MAX_GANTT_RANGE_DAYS } from '../../scheduling/metrics/index.js';

const LABELS = Object.freeze({
  CROSS_PROJECT_DEPENDENCY: 'Başka projedeki bir göreve bağımlılık nedeniyle kritik yol hesaplanamadı.',
  DEPENDENCY_CYCLE: 'Bağımlılıklar bir döngü oluşturuyor.',
  MISSING_PREDECESSOR: 'Bir görevin öncülü artık bulunmuyor.',
  SELF_DEPENDENCY: 'Bir görev kendisine bağımlı.',
  MISSING_TASK_DATE: 'Bağımlılığı olan bir görevin plan tarihi eksik.',
  INVALID_TASK_DATE: 'Geçersiz bir görev tarihi var.',
  INVALID_TASK_DATES: 'Bir görevin bitişi başlangıcından önce.',
  MISSING_PROJECT_START: 'Proje başlangıcı belirlenemedi.',
  INVALID_PROJECT_START: 'Proje başlangıcı geçersiz.',
  UNKNOWN_PROJECT: 'Bir görevin geçerli bir projesi yok.',
  PARTIAL_PROJECT_NETWORK: 'Projenin yalnızca yetkili olduğunuz görevlerini gördüğünüz için kritik yol hesaplanmaz.',
  HISTORY_REQUIRED: 'Kritik yol için eski tamamlanmış görevler yüklenmelidir.'
});

/**
 * Çizelgenin eksik gösterdiği şeyler. Aynı nedenle birden çok kez üretilen
 * uyarı tek satırda, projelerin adlarıyla toplanır.
 * @returns {{ text: string, projects: string[] }[]}
 */
export function ganttWarnings({ warnings = [], projects = [], tasks = [], truncated = false }) {
  const names = new Set();
  const repeated = new Set();
  for (const project of projects) {
    if (names.has(project.name)) repeated.add(project.name);
    names.add(project.name);
  }
  const projectNames = new Map(projects.map((project) => [String(project.id), repeated.has(project.name) ? `${project.name} (${project.code || project.id})` : project.name]));
  const shown = new Map(tasks.map((task) => [String(task.id), task]));
  const grouped = new Map();
  for (const warning of warnings) {
    const known = warning.projectId != null && projectNames.get(String(warning.projectId));
    const task = shown.get(String(warning.details?.taskId ?? warning.taskId));
    if (!known && !task) continue;
    const reason = LABELS[warning.code] || 'Kritik yol hesaplanamadı.';
    const field = { plannedStart: 'plan başlangıcı', plannedFinish: 'plan bitişi', duration: 'süre' }[warning.details?.field];
    const text = task ? `${task.task}${field ? ` (${field})` : ''} — ${reason}` : reason;
    if (!grouped.has(text)) grouped.set(text, new Set());
    if (known) grouped.get(text).add(known);
  }
  const list = [...grouped].map(([text, names]) => ({ text, projects: [...names].sort((a, b) => a.localeCompare(b, 'tr')) }));
  return truncated
    ? [{ text: `${MAX_GANTT_RANGE_DAYS} günlük sınır nedeniyle bazı plan, baz plan veya termin tarihleri eksen dışında kaldı.`, projects: [] }, ...list]
    : list;
}
