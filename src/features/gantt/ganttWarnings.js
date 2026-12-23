import { MAX_GANTT_RANGE_DAYS } from '../../scheduling/metrics/index.js';

const LABELS = Object.freeze({
  CROSS_PROJECT_DEPENDENCY: 'Başka projedeki bir göreve bağımlılık var; kritik yol proje içinde hesaplanır.',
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
  const projectNames = new Map(projects.map((project) => [String(project.id), project.name]));
  const shown = new Set(tasks.map((task) => task.id));
  const grouped = new Map();
  for (const warning of warnings) {
    const known = warning.projectId != null && projectNames.get(String(warning.projectId));
    if (!known && !shown.has(warning.taskId)) continue;
    const text = LABELS[warning.code] || 'Kritik yol hesaplanamadı.';
    if (!grouped.has(text)) grouped.set(text, new Set());
    if (known) grouped.get(text).add(known);
  }
  const list = [...grouped].map(([text, names]) => ({ text, projects: [...names].sort((a, b) => a.localeCompare(b, 'tr')) }));
  return truncated
    ? [{ text: `${MAX_GANTT_RANGE_DAYS} günlük sınır nedeniyle bazı plan veya termin tarihleri eksen dışında kaldı.`, projects: [] }, ...list]
    : list;
}
