/** Tam ekran komutunun açtığı görünüm. Yalnızca yerleşimi değiştirir; sayfa, seçimler ve yetki aynı kalır. */
export const SCREEN_VIEWS = Object.freeze([
  { id: 'tarayici', label: 'Tarayıcı tam ekranı' },
  { id: 'odak', label: 'Odak görünümü' },
  { id: 'ikisi', label: 'İkisi birlikte' }
].map(Object.freeze));

export const resolveScreenView = (value) => (SCREEN_VIEWS.some(({ id }) => id === value) ? value : SCREEN_VIEWS[0].id);
