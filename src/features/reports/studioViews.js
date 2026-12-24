/** Stüdyo düzenleri: Belge ayarları sekmelerde tutar, Atölye geniş ekranda bütün bölmeleri açar. */
export const STUDIO_VIEWS = Object.freeze([
  Object.freeze({ id: 'belge', label: 'Belge' }),
  Object.freeze({ id: 'atolye', label: 'Atölye' })
]);

export const resolveStudioView = (value) => (STUDIO_VIEWS.some((view) => view.id === value) ? value : STUDIO_VIEWS[0].id);

/** Atölye'nin dört bölmesi bu genişliğin altında sığmaz; dar ekranda Belge düzeni kullanılır. */
export const WORKSHOP_QUERY = '(min-width: 1401px) and (min-height: 621px)';
