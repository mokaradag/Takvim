'use client';
import { useCallback, useSyncExternalStore } from 'react';

/** Ortam sorgusu tutuyor mu? Sunucuda ve sorgu desteği yokken `false`. */
export function useMediaQuery(query) {
  const subscribe = useCallback((notify) => {
    const media = globalThis.window?.matchMedia?.(query);
    if (!media?.addEventListener) {
      media?.addListener?.(notify);
      return () => media?.removeListener?.(notify);
    }
    media.addEventListener('change', notify);
    return () => media?.removeEventListener?.('change', notify);
  }, [query]);
  return useSyncExternalStore(subscribe, () => globalThis.window?.matchMedia?.(query)?.matches ?? false, () => false);
}
