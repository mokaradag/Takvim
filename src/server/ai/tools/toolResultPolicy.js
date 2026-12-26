import 'server-only';

const POLICIES = Object.freeze({
  rota_task_search: { rows: ['tasks'], trim: ['tasks', 'tasks.*.assignees'] },
  rota_task_detail: { trim: ['task.assignees', 'task.wbsPath'] },
  rota_task_analytics: { trim: ['groups'] },
  rota_project_search: { rows: ['matches'], trim: ['matches'] },
  rota_project_detail: { trim: ['project.tags'] },
  rota_portfolio_summary: { rows: ['projects'], trim: ['projects'] },
  rota_wbs_inspect: { rows: ['nodes'], trim: ['nodes'] },
  rota_workload_summary: { rows: ['people'], trim: ['people'] },
  rota_person_search: { rows: ['people'], trim: ['people'] },
  rota_baseline_compare: { rows: ['mostSlipped'], trim: ['mostSlipped', 'availableBaselines'] },
  rota_dependency_inspect: { rows: ['predecessors', 'successors'], trim: ['predecessors', 'successors', 'mostConnected'] },
  rota_recurrence_inspect: { rows: ['series'], trim: ['series', 'series.next', 'series.*.next'] },
  rota_calendar_inspect: { rows: ['holidays'], trim: ['holidays'] },
  rota_activity_search: { rows: ['items'], trim: ['items', 'items.*.changes', 'items.*.structuredChanges'] },
  rota_schedule_requests: { rows: ['items'], trim: ['items'] },
  rota_assignment_requests: { rows: ['items'], trim: ['items'] },
  rota_notifications: { rows: ['scheduleRequests.latest', 'assignmentCoordination.latest', 'taskEvents.latest'], trim: ['scheduleRequests.latest', 'assignmentCoordination.latest', 'taskEvents.latest'] },
  rota_outlook_status: { rows: ['items'], trim: ['items'] },
  rota_data_quality: { trim: ['checks.*.examples', 'completedWithoutActualFinish.examples'] }
});

function collections(value, path) {
  if (!path.length) return Array.isArray(value) ? [value] : [];
  const [key, ...rest] = path;
  if (key === '*') return Array.isArray(value) ? value.flatMap((item) => collections(item, rest)) : [];
  return value && typeof value === 'object' ? collections(value[key], rest) : [];
}

/**
 * Sonuç zarfının kopyasını en fazla 128 daraltmayla UTF-8 bayt sınırına sığdırır.
 * Görev ayrıntısında WBS adları ve düğüm kökeni aynı önekte tutulur; daraltılan
 * sonuç kesik işaretlenir ve sayfalama bilgisi kaldırılır. Özgün zarf değişmez.
 *
 * @param {object} envelope - Serileştirilebilir araç sonuç zarfı.
 * @param {number} maxBytes - Çıktının en büyük UTF-8 bayt uzunluğu.
 * @param {string} factScope - Çıktıya eklenecek olgu kapsamı belirteci.
 * @param {object|null} explicitPolicy - Varsayılanı değiştiren koleksiyon politikası.
 * @returns {string|null} Sınırı sağlayan JSON; daraltma yetersizse null.
 */
/** Boyut sınırında not metninin kısaltılabileceği en kısa uzunluk (kod noktası). */
const NOTE_FLOOR = 16;

export function fitToolResult(envelope, maxBytes, factScope, explicitPolicy = null) {
  const current = structuredClone(envelope);
  const policy = explicitPolicy || POLICIES[current.tool];
  const rows = () => (policy?.rows || []).flatMap((path) => collections(current.data, path.split('.'))).flat();
  const originals = new WeakMap();
  let rowsTrimmed = false;
  const serialize = () => JSON.stringify({ ...current, factScope });
  const fits = (text) => Buffer.byteLength(text, 'utf8') <= maxBytes;
  const restoreNotes = (text) => {
    if (!rowsTrimmed) return text;
    // Daraltmadan sonra kalan satırlarda özgün alıntıyı ve kaynağın kesilme işaretini geri yüklemeyi dene.
    for (const row of rows()) {
      const original = originals.get(row);
      if (!original) continue;
      const clipped = row.description;
      Object.assign(row, original);
      if (!Object.hasOwn(original, 'descriptionClipped')) delete row.descriptionClipped;
      const restored = serialize();
      if (fits(restored)) text = restored;
      else Object.assign(row, { description: clipped, descriptionClipped: true });
    }
    return text;
  };
  for (let attempt = 0; attempt < 128; attempt += 1) {
    const text = serialize();
    if (fits(text)) return restoreNotes(text);
    // Rızalı not metni satırlardan ÖNCE kısalır (kod noktası sınırında, yarıya): görev satırları ve sıralama kanıtı korunur, kesilen not
    // `descriptionClipped` taşır ve yanıt metnin tamamının okunmadığını söyler.
    const notes = rows()
      .filter((row) => row && typeof row.description === 'string' && Array.from(row.description).length > NOTE_FLOOR);
    // Her kısaltma ayrı denenir: yalnızca bayrak dâhil UTF-8 boyutunu gerçekten küçültüyorsa uygulanır ve ardından sınır yeniden
    // denetlenir (yeterli olan ilk kısaltmadan sonra diğer notlar bütün kalır). Baştaki boşluk alıntının yerini tutmaz.
    let shortened = false;
    for (const row of notes) {
      const characters = Array.from(row.description.replace(/^\s+/u, ''));
      const next = { ...row, description: characters.slice(0, Math.max(NOTE_FLOOR, Math.floor(characters.length / 2))).join(''), descriptionClipped: true };
      if (Buffer.byteLength(JSON.stringify(next), 'utf8') >= Buffer.byteLength(JSON.stringify(row), 'utf8')) continue;
      if (!originals.has(row)) originals.set(row, { description: row.description,
        ...(Object.hasOwn(row, 'descriptionClipped') ? { descriptionClipped: row.descriptionClipped } : {}) });
      Object.assign(row, next);
      shortened = true;
      const fitted = serialize();
      if (fits(fitted)) return restoreNotes(fitted);
    }
    if (shortened) continue;
    const candidates = (policy?.trim || []).flatMap((path) => collections(current.data, path.split('.')))
      .filter((list) => list.length > 0).sort((a, b) => JSON.stringify(b).length - JSON.stringify(a).length);
    const largest = candidates[0];
    if (!largest) return null;
    // Satırlar boyut oranında kısalır: en az yarısı kalır, sınıra sığan başın gereksiz yere yarılanması önlenir.
    const fitting = Math.floor(largest.length * (maxBytes / Buffer.byteLength(text, 'utf8')));
    largest.splice(Math.max(Math.floor(largest.length / 2), Math.min(largest.length - 1, fitting)));
    rowsTrimmed = true;
    // İş dağılım adları ile düğüm kökeni aynı öneki korur.
    if (current.tool === 'rota_task_detail' && largest === current.data?.task?.wbsPath
      && Array.isArray(current.data.task.wbsNodes)) current.data.task.wbsNodes.splice(largest.length);
    current.complete = false;
    current.truncated = true;
    current.nextCursor = null;
    delete current.rankingBoundary;
    current.data.sizeNote = 'Sonuç boyut sınırı nedeniyle kısaltıldı; daha dar bir süzgeçle yeniden sorgulayın.';
    const primary = (policy.rows || []).flatMap((path) => collections(current.data, path.split('.')));
    if (primary.length) current.returnedCount = primary.reduce((count, list) => count + list.length, 0);
  }
  return null;
}
