'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { sameRecords } from '../../state/planningIntent.js';
import { resolveWbsDrop } from './wbsDragPolicy.js';

/** Satırın üst ve alt şeridi kardeş sırası, ortası alt düğüm yapar. */
const DROP_EDGE = 0.28;
/** Kapalı dalın üzerinde beklerken kendiliğinden açılma süresi. */
const HOVER_EXPAND_MS = 650;

/** Görev ya da kişi yenilenince dizi yeniden kurulur; ağaç ancak bir düğüm değişince değişmiş sayılır. */
const sameTree = (before, wbs) => before === wbs || Boolean(before && before.length === wbs.length && sameRecords(before, wbs));

function dropPosition(event, element) {
  const { top, height } = element.getBoundingClientRect();
  const ratio = height ? (event.clientY - top) / height : 0.5;
  return ratio <= DROP_EDGE ? 'before' : ratio >= 1 - DROP_EDGE ? 'after' : 'inside';
}

/**
 * Ağaçta sürükleme. Yalnızca tutamaktan başlar; satırın tamamı sürüklenebilseydi
 * ad seçmek ya da menüye uzanmak istenmeyen bir taşıma başlatırdı. Bırakılan yer
 * `onDrop` ile bildirilir, burada kayıt yapılmaz.
 *
 * @param {(id: string) => object | null} props.rowOf çizilen satır
 */
export function useWbsDrag({ enabled, wbs, dropIndex, rowOf, onExpand, onDrop, onInvalid }) {
  const [grabbed, setGrabbed] = useState(null);
  const [dragged, setDragged] = useState(null);
  const [drop, setDrop] = useState(null);
  const origin = useRef(null);
  const hover = useRef({ id: null, timer: null });

  const cancelHover = useCallback(() => {
    clearTimeout(hover.current.timer);
    hover.current = { id: null, timer: null };
  }, []);
  useEffect(() => cancelHover, [cancelHover]);

  // Tutamağa basıp başka yerde bırakmak satırı sürüklenebilir durumda bırakmaz.
  useEffect(() => {
    const release = (event) => {
      if (origin.current?.pointerId === event.pointerId) setGrabbed(null);
    };
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    return () => {
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', release);
    };
  }, []);

  const end = () => {
    cancelHover();
    setDragged(null);
    setDrop(null);
    setGrabbed(null);
  };
  useEffect(() => {
    if (dragged && (!enabled || !sameTree(origin.current?.wbs, wbs))) {
      cancelHover();
      setDrop(null);
      setDragged(null);
      setGrabbed(null);
      onInvalid?.('Yapı veya düzenleme izni değişti. Taşınacak düğümü yeniden seçin.');
    }
  }, [dragged, enabled, wbs, cancelHover, onInvalid]);
  const target = (event) => {
    if (!sameTree(origin.current?.wbs, wbs)) return null;
    const element = event.target.closest('[data-row]');
    const row = element && rowOf(element.dataset.row);
    if (!row) return null;
    const position = dropPosition(event, element);
    return { row, position, result: resolveWbsDrop(wbs, { dragId: dragged, targetId: row.id, position }, { index: dropIndex }) };
  };

  return {
    grabbed, dragged, drop,
    handlers: {
      onPointerDown: (event) => {
        if (!enabled || grabbed || !event.target.closest('[data-grip]')) return;
        origin.current = { pointerId: event.pointerId, wbs };
        setGrabbed(event.target.closest('[data-row]').dataset.row);
      },
      onDragStart: (event) => {
        const id = event.target.closest?.('[data-row]')?.dataset.row;
        if (!enabled || !id || grabbed !== id) { event.preventDefault(); return; }
        setDragged(id);
        event.dataTransfer.effectAllowed = 'move';
        // Veri taşımayan sürüklemeyi başlatmayan tarayıcılar için.
        event.dataTransfer.setData('text/plain', id);
      },
      onDragOver: (event) => {
        if (!dragged) return;
        const at = target(event);
        if (!at) { cancelHover(); setDrop(null); return; }
        event.preventDefault();
        const { row, position, result } = at;
        event.dataTransfer.dropEffect = result.ok ? 'move' : 'none';
        if (position !== 'inside' || !result.ok || row.leaf || row.open) cancelHover();
        else if (hover.current.id !== row.id) {
          cancelHover();
          hover.current = { id: row.id, timer: setTimeout(() => onExpand(row.id), HOVER_EXPAND_MS) };
        }
        setDrop((current) => (current?.id === row.id && current.position === position && current.ok === result.ok
          ? current
          : { id: row.id, position, ok: result.ok, message: result.message }));
      },
      onDragLeave: (event) => {
        if (event.currentTarget.contains(event.relatedTarget)) return;
        cancelHover();
        setDrop(null);
      },
      onDrop: (event) => {
        if (!dragged) return;
        event.preventDefault();
        const at = target(event);
        end();
        if (enabled && at?.result.ok) onDrop(at.result.move, { x: event.clientX, y: event.clientY });
      },
      onDragEnd: end
    }
  };
}
