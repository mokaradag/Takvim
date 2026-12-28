/** Stüdyo düzenleri: Belge ayarları sekmelerde tutar, Atölye geniş ekranda bütün bölmeleri açar. */
export const STUDIO_VIEWS = Object.freeze([
  Object.freeze({ id: 'belge', label: 'Belge' }),
  Object.freeze({ id: 'atolye', label: 'Atölye' })
]);

/** Rapor hazırlanırken görülen ekran. */
export const STUDIO_PROGRESS_LAYOUTS = Object.freeze([
  Object.freeze({ id: 'yanda', label: 'Yanda zaman çizgisi' }),
  Object.freeze({ id: 'ustte', label: 'Üstte ince şerit' }),
  Object.freeze({ id: 'kapak', label: 'Sade kapak' })
]);

/** Bölümlerin incelenip onaylandığı ekran. */
export const STUDIO_REVIEW_LAYOUTS = Object.freeze([
  Object.freeze({ id: 'yanyana', label: 'Metin ve kanıt yan yana' }),
  Object.freeze({ id: 'belge', label: 'Belge üzerinde' }),
  Object.freeze({ id: 'kart', label: 'Tek bölüm' })
]);

const pick = (options) => (value) => (options.some(({ id }) => id === value) ? value : options[0].id);
export const resolveStudioView = pick(STUDIO_VIEWS);
export const resolveStudioProgressLayout = pick(STUDIO_PROGRESS_LAYOUTS);
export const resolveStudioReviewLayout = pick(STUDIO_REVIEW_LAYOUTS);
