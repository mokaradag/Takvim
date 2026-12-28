import { useSyncExternalStore } from 'react';

const subscribe = (notify) => {
  document.addEventListener('fullscreenchange', notify);
  return () => document.removeEventListener('fullscreenchange', notify);
};

/** Tarayıcı bu sayfayı tam ekran yapabiliyor mu? Gömülü çerçevede ve bazı telefonlarda yapamaz. */
export const canUseFullscreen = () => typeof document !== 'undefined' && document.fullscreenEnabled === true
  && typeof document.documentElement.requestFullscreen === 'function';

export const leaveBrowserFullscreen = () => (document.fullscreenElement ? document.exitFullscreen().catch(() => {}) : Promise.resolve());

/**
 * Sayfa şu anda tarayıcının tam ekranında mı? Durum tarayıcıdan okunur; kullanıcı Esc ya da F11 ile çıktığında da
 * ekrandaki düğmeler doğru kalır.
 */
export function useBrowserFullscreen() {
  return useSyncExternalStore(subscribe, () => Boolean(document.fullscreenElement), () => false);
}
