/** Talepler sayfasının görünümleri: yalnızca sunum tercihi. Gelen kutusu varsayılandır. */
export const REQUESTS_VIEWS = Object.freeze([
  Object.freeze({ id: 'kutu', label: 'Gelen kutusu', icon: 'Inbox' }),
  Object.freeze({ id: 'tablo', label: 'Karar tablosu', icon: 'Table' })
]);

export function resolveRequestsView(value) {
  return REQUESTS_VIEWS.some((view) => view.id === value) ? value : 'kutu';
}

/** Atama koordinasyonu gelen kutusunun gruplaması. `yok`, sunucunun sırasını bölmeden gösterir. */
export const REQUEST_GROUPINGS = Object.freeze([
  Object.freeze({ id: 'gun', label: 'Gün', icon: 'Calendar' }),
  Object.freeze({ id: 'kisi', label: 'Kişi', icon: 'User' }),
  Object.freeze({ id: 'yok', label: 'Grupsuz', icon: 'List' })
]);

export const resolveRequestGrouping = (value) => (REQUEST_GROUPINGS.some((item) => item.id === value) ? value : 'gun');
