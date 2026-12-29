/** Görev seçilince açılan işlem çubuğunun yeri; eylemler, yetki ve onaylar aynıdır. */
export const BULK_PLACEMENTS = Object.freeze([
  { id: 'baslik', label: 'Başlık satırında' },
  { id: 'suzgec', label: 'Süzgeç satırında' },
  { id: 'alt', label: 'Altta' }
].map(Object.freeze));

export const resolveBulkPlacement = (value) => (BULK_PLACEMENTS.some(({ id }) => id === value) ? value : BULK_PLACEMENTS[0].id);
