/**
 * Ana sayfanın bileşen kataloğu ve düzen kuralları.
 *
 * Düzen yalnızca sunumdur: hangi bileşenin hangi sırada ve genişlikte duracağı.
 * Bütün bileşenler ekranda zaten bulunan yetkili görevlerden beslenir; düzen
 * değiştirmek yeni veri istemez. Düzen, görünüm tercihleriyle aynı kayıtta kısa
 * bir metin olarak saklanır ve okunurken burada doğrulanır.
 */

export const WIDGET_GROUPS = Object.freeze([
  Object.freeze({ id: 'general', label: 'Genel' }),
  Object.freeze({ id: 'progress', label: 'İlerleme' }),
  Object.freeze({ id: 'team', label: 'Ekip' }),
  Object.freeze({ id: 'projects', label: 'Proje' }),
  Object.freeze({ id: 'risk', label: 'Risk' })
]);

/**
 * Bileşenler ve izin verilen boyları (sütun × satır; ızgara 12 sütundur).
 * `team`: kişi kırılımı gösterir, tek kişinin işlerinde anlamsızdır.
 * `plan`: plan ayrıntılarını kapatan kullanıcıya gösterilmez.
 */
const widget = (id, name, group, sizes, flags = {}) => Object.freeze({ id, name, group, sizes: Object.freeze(sizes), ...flags });

export const HOME_WIDGETS = Object.freeze([
  widget('counts', 'Durum sayıları', 'general', ['12x2']),
  widget('horizon', 'Zaman şeridi', 'general', ['8x5', '12x5']),
  widget('upcoming', 'Yaklaşan teslimler', 'general', ['4x5', '4x4', '6x4']),
  widget('today', 'Bugün', 'general', ['4x4', '6x4']),
  widget('starting', 'Yedi gün içinde başlayacaklar', 'general', ['4x4', '6x4']),
  widget('calendar', 'Ay görünümü', 'general', ['4x4', '6x4', '4x5']),
  widget('decisions', 'Kararınızı bekleyenler', 'general', ['3x4', '4x4']),
  widget('recurring', 'Tekrarlayan işler', 'general', ['4x4', '6x4']),
  widget('trend', 'Tamamlanma eğilimi', 'progress', ['5x4', '6x4', '8x4', '12x4']),
  widget('status', 'Durum dağılımı', 'progress', ['4x4', '6x4']),
  widget('curve', 'Plan eğrisi', 'progress', ['6x4', '8x4', '12x4']),
  widget('ontime', 'Zamanında teslim', 'progress', ['4x4', '6x4']),
  widget('labels', 'Etiket dağılımı', 'progress', ['4x4', '6x4']),
  widget('workload', 'Ekip iş yükü', 'team', ['6x4', '4x4', '8x4'], { team: true }),
  widget('available', 'Müsait kişiler', 'team', ['4x4', '3x4'], { team: true }),
  widget('units', 'Birim karşılaştırması', 'team', ['6x4', '8x4'], { team: true }),
  widget('projects', 'Projeler', 'projects', ['6x4', '8x4', '12x5']),
  widget('health', 'Portföy sağlığı', 'projects', ['5x4', '6x4', '8x5']),
  widget('milestones', 'Kilometre taşları', 'projects', ['6x4', '4x4', '12x4']),
  widget('baseline', 'Baz plan sapması', 'projects', ['6x4', '8x4'], { plan: true }),
  widget('aging', 'Gecikme yaşlandırması', 'risk', ['3x4', '4x4']),
  widget('hygiene', 'Plan bütünlüğü', 'risk', ['4x4', '3x4']),
  widget('dependencies', 'Bağımlılık riski', 'risk', ['12x4', '8x4', '6x4'], { plan: true }),
  widget('critical', 'Kritik işler', 'risk', ['6x4', '4x4'], { plan: true }),
  widget('matrix', 'Öncelik ve aciliyet', 'risk', ['6x4', '8x4']),
  widget('density', 'Teslim yoğunluğu', 'risk', ['6x4', '8x4', '12x4'])
]);

const WIDGETS_BY_ID = new Map(HOME_WIDGETS.map((item) => [item.id, item]));

export function widgetById(id) {
  return WIDGETS_BY_ID.get(id) || null;
}

const READY = Object.freeze({
  mine: Object.freeze({
    plain: 'counts horizon upcoming',
    standard: 'counts horizon upcoming trend status decisions',
    full: 'counts horizon upcoming today calendar starting trend status decisions critical.6x4 matrix.6x4 hygiene recurring aging.4x4'
  }),
  team: Object.freeze({
    plain: 'counts horizon upcoming workload projects',
    standard: 'counts horizon upcoming workload projects trend status decisions health aging hygiene dependencies',
    full: 'counts horizon upcoming workload projects trend status decisions available units density.12x4 health aging hygiene matrix critical dependencies'
  }),
  projects: Object.freeze({
    plain: 'counts horizon.12x5 health.6x4 projects',
    standard: 'counts horizon.12x5 health.6x4 projects dependencies.8x4 aging.4x4 trend.8x4 workload.4x4',
    full: 'counts horizon.12x5 health.6x4 projects curve.8x4 aging.4x4 milestones baseline dependencies.8x4 hygiene trend.8x4 workload.4x4 critical matrix units density'
  })
});

/** Seçilen odağın hazır düzenleri. Varsayılan sade tutulur; geri kalanı katalogdadır. */
export const READY_LAYOUTS = Object.freeze([
  Object.freeze({ id: 'plain', label: 'Sade' }),
  Object.freeze({ id: 'standard', label: 'Varsayılan' }),
  Object.freeze({ id: 'full', label: 'Ayrıntılı' })
]);

/** Aynı boyu olmayan ya da katalogdan çıkmış kayıt sessizce ayıklanır. */
function parseItems(text) {
  const seen = new Set();
  return String(text || '').split(/[\s,]+/).flatMap((token) => {
    const [id, size] = token.split('.');
    const item = WIDGETS_BY_ID.get(id);
    if (!item || seen.has(id)) return [];
    seen.add(id);
    return [{ id, size: item.sizes.includes(size) ? size : item.sizes[0] }];
  });
}

export function readyLayout(focus, id = 'standard') {
  return parseItems((READY[focus] || READY.mine)[id] || '');
}

/** "mine:counts,horizon.12x5;team:…": yalnızca kullanıcının değiştirdiği odaklar yazılıdır. */
function parseLayouts(value) {
  const layouts = {};
  for (const part of String(value || '').split(';')) {
    const [focus, items] = part.split(':');
    if (READY[focus] && items !== undefined) layouts[focus] = parseItems(items);
  }
  return layouts;
}

const itemText = ({ id, size }) => (size === WIDGETS_BY_ID.get(id).sizes[0] ? id : `${id}.${size}`);
const sameLayout = (left, right) => left.map(itemText).join() === right.map(itemText).join();

/** Kayıtlı düzen yoksa varsayılan gelir; varsayılan iyileştikçe kullanıcı da izler. */
export function homeLayoutFor(value, focus) {
  return parseLayouts(value)[focus] || readyLayout(focus);
}

export function storeHomeLayout(value, focus, items) {
  const layouts = { ...parseLayouts(value), [focus]: items };
  if (sameLayout(items, readyLayout(focus))) delete layouts[focus];
  return Object.entries(layouts).map(([key, list]) => `${key}:${list.map(itemText).join(',')}`).join(';');
}

/** Düzen hangi hazır düzene eşit? Değiştirilmişse `null`. */
export function matchReadyLayout(items, focus) {
  return READY_LAYOUTS.find((ready) => sameLayout(items, readyLayout(focus, ready.id)))?.id ?? null;
}

export function widgetAvailable(item, { focus, planDetails = true }) {
  return !(item.team && focus === 'mine') && !(item.plan && !planDetails);
}

export function moveWidget(items, id, index) {
  const from = items.findIndex((item) => item.id === id);
  const to = Math.max(0, Math.min(items.length - 1, index));
  if (from < 0 || from === to) return items;
  const next = [...items];
  next.splice(to, 0, next.splice(from, 1)[0]);
  return next;
}

export function resizeWidget(items, id, size) {
  return items.map((item) => (item.id === id && widgetById(id).sizes.includes(size) ? { ...item, size } : item));
}

export function addWidget(items, id) {
  const item = widgetById(id);
  return !item || items.some((entry) => entry.id === id) ? items : [...items, { id, size: item.sizes[0] }];
}

export function removeWidget(items, id) {
  return items.filter((item) => item.id !== id);
}

export function sizeOf(size) {
  const [columns, rows] = size.split('x').map(Number);
  return { columns, rows };
}
