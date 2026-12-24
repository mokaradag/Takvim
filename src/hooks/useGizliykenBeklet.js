import { useRef } from 'react';

/**
 * Yüzey gizliyken gördüğü son değeri verir, açılınca güncel değere geçer.
 *
 * Kapalı sekmede kalan bileşen seçimlerini ve süren kaydını korur; girdisi
 * değişmediği için pahalı toplamları da yeniden hesaplanmaz.
 */
export function useGizliykenBeklet(value, active) {
  const seen = useRef(value);
  if (active) seen.current = value;
  return seen.current;
}
