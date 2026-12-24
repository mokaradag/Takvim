/** Görev Hareketleri düzenleri: Akış güne göre okutur, Defter her değişen alana bir satır verir. */
export const ACTIVITY_VIEWS = Object.freeze([
  Object.freeze({ id: 'akis', label: 'Akış' }),
  Object.freeze({ id: 'defter', label: 'Defter' })
]);

export const resolveActivityView = (value) => (ACTIVITY_VIEWS.some((view) => view.id === value) ? value : ACTIVITY_VIEWS[0].id);
