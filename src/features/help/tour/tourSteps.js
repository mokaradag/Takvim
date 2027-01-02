/** Her turun adımları kendi dosyasındadır ve yalnızca o tur açılınca yüklenir. */
export const TOUR_STEPS = Object.freeze({
  tanisma: () => import('./steps/tanisma.js'),
  'gorev-acma': () => import('./steps/gorev-acma.js'),
  'gorev-yurutme': () => import('./steps/gorev-yurutme.js'),
  atama: () => import('./steps/atama.js'),
  'proje-plani': () => import('./steps/proje-plani.js'),
  baglar: () => import('./steps/baglar.js'),
  'is-yuku': () => import('./steps/is-yuku.js'),
  'ekip-dengesi': () => import('./steps/ekip-dengesi.js'),
  'bilgin-soru': () => import('./steps/bilgin-soru.js'),
  'sesle-yazma': () => import('./steps/sesle-yazma.js'),
  gorunum: () => import('./steps/gorunum.js'),
  ozet: () => import('./steps/ozet.js'),
  liste: () => import('./steps/liste.js'),
  gantt: () => import('./steps/gantt.js'),
  kanban: () => import('./steps/kanban.js'),
  takvim: () => import('./steps/takvim.js'),
  yapi: () => import('./steps/yapi.js'),
  projeler: () => import('./steps/projeler.js'),
  ekip: () => import('./steps/ekip.js'),
  talepler: () => import('./steps/talepler.js'),
  raporlar: () => import('./steps/raporlar.js'),
  hareketler: () => import('./steps/hareketler.js'),
  karar: () => import('./steps/karar.js'),
  bilgin: () => import('./steps/bilgin.js'),
  'yonetici-raporu': () => import('./steps/yonetici-raporu.js'),
  ayarlar: () => import('./steps/ayarlar.js')
});

/**
 * @returns {Promise<{chapters: {title: string, steps: object[]}[], outcome: string, enter?: string, empty?: string}>}
 *   `outcome`, tur bitince okunan tek cümlelik kazanımdır; ötekiler için bkz. TourStage.jsx.
 */
export const loadTourSteps = (id) => TOUR_STEPS[id]();
