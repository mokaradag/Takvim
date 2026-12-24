'use client';
import { useEffect } from 'react';

/**
 * `<details>` tabanlı menünün kapanma davranışı.
 *
 * Menü dışına basmak ya da odağın menüden çıkması menüyü kapatır. Escape menüyü
 * kapatır ve odağı tetikleyiciye geri verir; içteki bir öğenin tükettiği
 * Escape'e karışmaz. Menüdeki seçicinin gövdeye çizilen seçenek listesi menünün
 * parçası sayılır.
 */
export function useDismissableMenu(menuRef, triggerRef) {
  useEffect(() => {
    const menu = menuRef.current;
    if (!menu) return undefined;
    const outside = (event) => {
      if (menu.open && !menu.contains(event.target) && !event.target.closest?.('.searchable-select-panel')) menu.open = false;
    };
    const keyboard = (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented || !menu.open) return;
      event.preventDefault();
      menu.open = false;
      triggerRef.current?.focus({ preventScroll: true });
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside);
    menu.addEventListener('keydown', keyboard);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside);
      menu.removeEventListener('keydown', keyboard);
    };
  }, [menuRef, triggerRef]);
}
