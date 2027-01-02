/** Yazılı konunun açıldığı yer. Turlar her zaman kendi sayfalarında oynar. */
export const GUIDE_LAYOUTS = Object.freeze([
  { id: 'konular', label: 'Kendi sayfasında' },
  { id: 'yanda', label: 'Sayfanın yanında' }
].map(Object.freeze));

export const resolveGuideLayout = (value) => (GUIDE_LAYOUTS.some(({ id }) => id === value) ? value : GUIDE_LAYOUTS[0].id);
