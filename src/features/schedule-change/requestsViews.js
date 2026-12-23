/** Talepler sayfasının görünümleri: yalnızca sunum tercihi. Gelen kutusu varsayılandır. */
export const REQUESTS_VIEWS = Object.freeze([
  Object.freeze({ id: 'kutu', label: 'Gelen kutusu' }),
  Object.freeze({ id: 'tablo', label: 'Karar tablosu' })
]);

export function resolveRequestsView(value) {
  return REQUESTS_VIEWS.some((view) => view.id === value) ? value : 'kutu';
}
