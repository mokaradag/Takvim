/**
 * Gantt ve Yapı sayfalarının düzenleri: yalnızca sunum tercihi. Üç düzen de aynı
 * satırları, süzgeçleri ve eylemleri kullanır; ölçüler ve açılışta görünenler ayrılır.
 */
export const PLAN_VIEWS = Object.freeze([
  Object.freeze({ id: 'cizelge', label: 'Çizelge', icon: 'Gantt' }),
  Object.freeze({ id: 'cetvel', label: 'Cetvel', icon: 'RowsDense' }),
  Object.freeze({ id: 'odak', label: 'Odak', icon: 'Target' })
]);

export function resolvePlanView(value) {
  return PLAN_VIEWS.some((view) => view.id === value) ? value : 'cizelge';
}

/**
 * `row`, `bar`: satır ve çubuk yüksekliği. `name`: görev adının genişliği.
 * `columns`: açılıştaki sütunlar. `links`: çizilen ilişkiler (critical, all, chain).
 * `labels`: çubuğun yanında sorumlu adı.
 */
const LAYOUTS = Object.freeze({
  cizelge: Object.freeze({ id: 'cizelge', row: 36, bar: 16, name: 262, columns: Object.freeze([]), links: 'critical', baseline: false, labels: true }),
  cetvel: Object.freeze({
    id: 'cetvel', row: 28, bar: 10, name: 232,
    columns: Object.freeze(['duration', 'plannedStart', 'plannedFinish', 'totalFloat', 'progress']),
    links: 'all', baseline: true, labels: false
  }),
  odak: Object.freeze({ id: 'odak', row: 34, bar: 16, name: 216, columns: Object.freeze(['plannedFinish']), links: 'chain', baseline: false, labels: false })
});

export const planLayout = (view) => LAYOUTS[resolvePlanView(view)];
