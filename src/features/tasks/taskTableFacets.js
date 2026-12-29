import { getStatus } from '../../scheduling/metrics/index.js';
import { normalizePriorityId, resolvePriority } from '../../domain/constants/index.js';
import { dateMatchesFilter } from '../../components/dateMatchesFilter.js';
import { numericMatchesFilter } from '../../components/numericMatchesFilter.js';
import { today } from '../../scheduling/dates/index.js';
import { effectiveTaskDate, taskProgressValue } from './taskDisplayValues.js';

/**
 * Görevler ve Gantt tablolarının ÇAPRAZ süzgeç fasetleri.
 *
 * Bir sütuna süzgeç uygulandığında öteki sütunların seçenek listesi de daralır:
 * listede yalnızca O AN görünen satırlarda bulunan değerler kalır. Seçenekler
 * süzülmemiş kümeden üretildiğinde kullanıcı, sonucu kesinlikle boş olan bir
 * değeri seçebiliyordu (örneğin bir proje süzülüyken başka projenin sorumlusu).
 *
 * Bir sütunun KENDİ seçenekleri hesaplanırken kendi süzgeci yok sayılır
 * (`ignoredKey`): aksi hâlde seçili değerin dışındaki her seçenek listeden
 * düşer ve kullanıcı ikinci bir değer ekleyemezdi.
 *
 * `dateMode` görünüm sözleşmesini korur. Gantt planlanan tarihleri gösterir ve
 * varsayılan `planned` değerini kullanır; Görevler tablosu gerçekleşen tarih
 * varsa onu gösterdiği için `effective` kipini açıkça gönderir.
 */
export const TASK_TABLE_FACET_KEYS = Object.freeze(['proje', 'keyword', 'sorumlu', 'status', 'priority']);

const DATE_KEYS = Object.freeze(['plannedStart', 'plannedFinish', 'targetFinish']);

/** Görevin süzgeçlerde karşılığı olan durum değerleri (`overdue` türetilmiştir). */
export function taskStatusFilterValues(task, referenceDay) {
  return [getStatus(task, referenceDay).id];
}

const searchTexts = new WeakMap();

/**
 * Görevin aranan metni, küçük harfle; görev nesnesi başına bir kez kurulur.
 *
 * Aynı arama satır süzgecinde ve her sütunun seçenek listesinde sınanır. Türkçe
 * küçük harf dönüşümü her tuşta ve her sütunda yinelendiğinde on bin görevde
 * yazmak yaklaşık bir saniye takılıyordu. Görev kaydı değişince nesnesi de değişir.
 */
function searchText(task) {
  let text = searchTexts.get(task);
  if (text != null) return text;
  const priority = normalizePriorityId(task.priority);
  // Öncelik hem kanonik kimliğiyle hem görünen etiketiyle aranır: Gantt eskiden
  // ham kimliği tarıyordu ("high"), kullanıcılar ise etiketi yazar ("Yüksek").
  text = [
    task.task, task.proje, task.projectCode, task.keyword,
    priority, resolvePriority(priority)?.label,
    ...(Array.isArray(task.sorumlu) ? task.sorumlu : [])
  ].map((value) => String(value || '')).join('\n').toLocaleLowerCase('tr-TR');
  searchTexts.set(task, text);
  return text;
}

export function taskTableMatches(task, state, ignoredKey = null, referenceDay = today()) {
  return createTaskTableMatcher(state, ignoredKey, referenceDay)(task);
}

// Arama ve başlık aynı taramada değişmez. Türkçe dönüşümü her satır için yineleme.
export function createTaskTableMatcher({ search = '', filters = {}, dateMode = 'planned' } = {}, ignoredKey = null, referenceDay = today()) {
  const query = search ? String(search).trim().toLocaleLowerCase('tr-TR') : '';
  const active = ignoredKey == null ? filters : { ...filters, [ignoredKey]: undefined };
  const title = active.task ? String(active.task).toLocaleLowerCase('tr-TR') : '';
  const dates = DATE_KEYS.filter((key) => active[key]);
  return (task) => {
    if (query && !searchText(task).includes(query)) return false;
    if (title && !String(task.task || '').toLocaleLowerCase('tr-TR').includes(title)) return false;
    if (!matchesFacets(task, active, referenceDay)) return false;
    for (const key of dates) {
      const value = dateMode === 'effective' ? effectiveTaskDate(task, key) : task?.[key];
      if (!dateMatchesFilter(value, active[key], referenceDay)) return false;
    }
    return !active.progress || numericMatchesFilter(taskProgressValue(task), active.progress);
  };
}

function matchesFacets(task, filters, referenceDay) {
  if (filters.proje?.length && !filters.proje.includes(String(task.projectId))) return false;
  // Seçenek listesi kırpılmış etiket değerleri saklar.
  if (filters.keyword?.length && !filters.keyword.includes(String(task.keyword || '').trim())) return false;
  if (filters.sorumlu?.length && !(task.assigneeIds || []).some((id) => filters.sorumlu.includes(String(id)))) return false;
  if (filters.priority?.length && !filters.priority.includes(normalizePriorityId(task.priority))) return false;
  return !filters.status?.length || taskStatusFilterValues(task, referenceDay).some((value) => filters.status.includes(value));
}

/** Bir sütunun seçenek kümesi: öteki süzgeçlerden GEÇEN satırların değerleri. */
export function taskTableFacetValues(tasks, state, key, referenceDay = today()) {
  const values = new Set();
  const matches = createTaskTableMatcher(state, key, referenceDay);
  for (const task of tasks || []) {
    if (!matches(task)) continue;
    if (key === 'proje' && task.projectId != null) values.add(String(task.projectId));
    if (key === 'keyword' && String(task.keyword || '').trim()) values.add(String(task.keyword).trim());
    if (key === 'sorumlu') for (const id of task.assigneeIds || []) values.add(String(id));
    if (key === 'priority') values.add(normalizePriorityId(task.priority));
    if (key === 'status') for (const value of taskStatusFilterValues(task, referenceDay)) values.add(value);
  }
  return values;
}
