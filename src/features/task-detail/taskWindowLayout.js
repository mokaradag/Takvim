/** Görev penceresinin açılış biçimi: kalıcı görünüm tercihi, görev verisi değil. */
export const TASK_WINDOWS = [
  { id: 'yan', label: 'Yan sayfa' },
  { id: 'orta', label: 'Ortada pencere' },
  { id: 'bolunmus', label: 'Bölünmüş' }
];

/** Bölünmüş biçimin listeyi ezmeden sığdığı en dar ekran. */
export const SPLIT_WINDOW_QUERY = '(min-width: 1280px)';

/**
 * Yürürlükteki biçim. Bölünmüş pencere yalnızca Plan sayfalarında ve geniş
 * ekranda listenin yanında durur; öteki sayfalarda ve yeni görev taslağında yan
 * sayfa açılır.
 */
export function taskWindowLayout(preference, { plan = false, wide = false, creating = false } = {}) {
  if (preference === 'bolunmus') return plan && wide && !creating ? 'bolunmus' : 'yan';
  return preference === 'orta' ? 'orta' : 'yan';
}
