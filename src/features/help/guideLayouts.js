/** Kullanım Rehberi'nin yerleşimi. Konular üçünde de aynıdır. */
export const GUIDE_LAYOUTS = Object.freeze([
  { id: 'konular', label: 'Konu listesi' },
  { id: 'sorular', label: 'Soru listesi' },
  { id: 'yanda', label: 'Sayfanın yanında' }
].map(Object.freeze));

export const resolveGuideLayout = (value) => (GUIDE_LAYOUTS.some(({ id }) => id === value) ? value : GUIDE_LAYOUTS[0].id);
