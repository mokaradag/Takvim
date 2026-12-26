import { useCallback, useRef, useState } from 'react';
import { appZoom } from '../../../../lib/zoom.js';

/**
 * Stüdyo düzeni pencereye değil, Stüdyo'ya kalan yere göre seçilir: kenar çubuğu ve yazı ölçeği bu yeri değiştirir.
 * Sonuç kökteki `data-ers-alan` niteliğine yazılır; biçim dosyası ve bileşenler aynı belirteçleri kullanır.
 */
const WIDTHS = Object.freeze([
  Object.freeze(['anahat-ustte', 1100]),
  Object.freeze(['panel-cekmece', 940]),
  Object.freeze(['dar', 800]),
  Object.freeze(['telefon', 660])
]);
const SHORT_HEIGHT = 620;

/** Kısa pencerede bölmeler yan yana dursa da kendi içinde kayamaz; genişlikten bağımsız olarak alt alta dizilir. */
export function studioRoom(width, height) {
  const tokens = new Set(WIDTHS.filter(([, limit]) => width <= limit).map(([token]) => token));
  if (tokens.has('dar')) tokens.add('tek-sutun');
  if (height <= SHORT_HEIGHT) for (const token of ['kisa', 'tek-sutun', 'panel-cekmece', 'anahat-ustte']) tokens.add(token);
  return [...tokens].join(' ');
}

/** Stüdyo kökünü ölçer; gizliyken (başka sayfa açıkken) son düzen korunur. */
export function useStudioRoom(rootRef) {
  const [room, setRoom] = useState('');
  const stop = useRef(null);
  const attach = useCallback((node) => {
    stop.current?.();
    stop.current = null;
    rootRef.current = node;
    if (!node) return;
    const measure = () => { if (node.offsetWidth) setRoom(studioRoom(node.offsetWidth, window.innerHeight / appZoom())); };
    measure();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    observer?.observe(node);
    window.addEventListener('resize', measure);
    stop.current = () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [rootRef]);
  return [room, attach];
}
