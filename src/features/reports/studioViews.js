/** Stüdyo düzenleri: Belge ayarları sekmelerde tutar, Atölye geniş ekranda bütün bölmeleri açar. */
export const STUDIO_VIEWS = Object.freeze([
  Object.freeze({ id: 'belge', label: 'Belge' }),
  Object.freeze({ id: 'atolye', label: 'Atölye' })
]);

export const resolveStudioView = (value) => (STUDIO_VIEWS.some((view) => view.id === value) ? value : STUDIO_VIEWS[0].id);
