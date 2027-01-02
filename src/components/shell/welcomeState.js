/**
 * Karşılama akışının görüldü bilgisi.
 *
 * Yalnızca "bir kez gösterildi" imi, yarıda kalan ilk karşılamanın ise adımı
 * saklanır; seçilen tercihler olağan tercih kaydındadır (bkz. hooks/useTweaks.js). Kaldırılan kip seçimi ve eski
 * karşılama ekranının anahtarları okunur, akış bitince temizlenir.
 */
export const WELCOME_STORAGE_KEY = 'mergen_rota_welcome_v3';

const DONE = '1';
const RETIRED_KEYS = ['mergen_rota_mode_selected_v1', 'mp_seen_welcome_v2'];

/**
 * @returns {{open: boolean, returning: boolean}} `returning`: önceki sürümü
 *   kullanmış kişi. Ona ürün tanıtımı değil, nelerin yer değiştirdiği anlatılır.
 */
export function readWelcomeState(storage) {
  try {
    storage ??= globalThis.localStorage;
    return {
      open: storage.getItem(WELCOME_STORAGE_KEY) !== DONE,
      returning: RETIRED_KEYS.some((key) => storage.getItem(key) === '1')
    };
  } catch {
    // Depolama kapalıysa karşılama her açılışta yinelenmesin.
    return { open: false, returning: false };
  }
}

/** Yarıda kalan ilk karşılamanın adımı; yoksa ilk adım. */
export function readWelcomeStep(storage) {
  try {
    storage ??= globalThis.localStorage;
    return Number(/^adim:(\d)$/.exec(storage.getItem(WELCOME_STORAGE_KEY) ?? '')?.[1] ?? 0);
  } catch {
    return 0;
  }
}

/** Sayfa yenilenirse ilk karşılama kaldığı adımdan sürer. Görülmüş karşılama yeniden açıldığında im değişmez. */
export function saveWelcomeStep(step, storage) {
  try {
    storage ??= globalThis.localStorage;
    if (storage.getItem(WELCOME_STORAGE_KEY) !== DONE) storage.setItem(WELCOME_STORAGE_KEY, `adim:${step}`);
  } catch { /* depolama kapalı olabilir */ }
}

export function completeWelcome(storage) {
  try {
    storage ??= globalThis.localStorage;
    storage.setItem(WELCOME_STORAGE_KEY, DONE);
    for (const key of RETIRED_KEYS) storage.removeItem(key);
  } catch { /* depolama kapalı olabilir */ }
}
