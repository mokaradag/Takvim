/** Panonun düzenleri: yalnızca sunum tercihi. Üçü de aynı görevleri, süzgeçleri ve kayıt yolunu kullanır. */
export const KANBAN_VIEWS = Object.freeze([
  Object.freeze({ id: 'pano', label: 'Pano' }),
  Object.freeze({ id: 'akis', label: 'Akış' }),
  Object.freeze({ id: 'renkli', label: 'Renkli' })
]);

export const resolveKanbanView = (value) => (KANBAN_VIEWS.some((view) => view.id === value) ? value : 'pano');

export const FLOW_LANES = Object.freeze([
  Object.freeze({ id: 'yok', label: 'Yok' }),
  Object.freeze({ id: 'kisi', label: 'Sorumlu' }),
  Object.freeze({ id: 'proje', label: 'Proje' }),
  Object.freeze({ id: 'oncelik', label: 'Öncelik' }),
  Object.freeze({ id: 'dal', label: 'Yapı dalı' })
]);

export const MAX_FLOW_LIMIT = 20;
// Biten işler sayısıyla kapalı başlar: yer akan işe kalır, sütun bırakmaya yine açıktır.
const FLOW_DEFAULTS = Object.freeze({ lane: 'yok', limit: 0, closed: Object.freeze(['bitti']) });

/** Akış panosunun saklanan seçimleri; bozuk ya da tanınmayan değer açılış seçimine döner. */
export function readFlowPreference(text, stageIds) {
  let stored = null;
  try { stored = JSON.parse(text || 'null'); } catch { /* bozuk kayıt açılış seçimine döner */ }
  if (!stored || typeof stored !== 'object') return FLOW_DEFAULTS;
  const closed = Array.isArray(stored.closed) ? stageIds.filter((id) => stored.closed.includes(id)) : FLOW_DEFAULTS.closed;
  return {
    lane: FLOW_LANES.some((lane) => lane.id === stored.lane) ? stored.lane : FLOW_DEFAULTS.lane,
    limit: Number.isInteger(stored.limit) && stored.limit > 0 ? Math.min(stored.limit, MAX_FLOW_LIMIT) : 0,
    closed: closed.length < stageIds.length ? closed : FLOW_DEFAULTS.closed
  };
}

export const writeFlowPreference = ({ lane, limit, closed }) => (
  lane === FLOW_DEFAULTS.lane && !limit && String(closed) === String(FLOW_DEFAULTS.closed) ? '' : JSON.stringify({ lane, limit, closed })
);
