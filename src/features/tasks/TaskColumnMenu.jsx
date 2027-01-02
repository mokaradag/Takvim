'use client';
import { useContext, useLayoutEffect, useRef, useState } from 'react';
import { PopoversSuspended } from '../../hooks/useModalFocusTrap.js';
import { stepTarget } from '../../components/columnOrder.js';
import { Icons } from '../../components/icons';
import { useDismissableMenu } from '../../hooks/useDismissableMenu.js';
import { COMPACT_COLUMNS, TASK_COLUMNS, isFilterActive, serializeHiddenColumns } from './taskColumns.js';

/** Satırı tutamağından sürükler; bırakılacak yer satırın üst kenarında çizilir. */
function useRowDrag(order) {
  const list = useRef(null);
  const [drag, setDrag] = useState(null);
  const at = ({ clientX, clientY }) => {
    const { left, right, top, bottom } = list.current.getBoundingClientRect();
    if (clientX < left || clientX >= right || clientY < top || clientY >= bottom) return -1;
    return [...list.current.children].filter((row) => {
      const rect = row.getBoundingClientRect();
      return rect.top + rect.height / 2 < clientY;
    }).length;
  };
  const suspended = useContext(PopoversSuspended);
  useLayoutEffect(() => { if (suspended || !order.menu) setDrag(null); }, [suspended, order.menu]);
  const end = (event) => { if (!event || event.pointerId === drag?.pointerId) setDrag(null); };
  const grip = (id) => ({
    onPointerDown(event) {
      if (suspended || drag || !event.isPrimary || event.button !== 0) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture?.(event.pointerId);
      setDrag({ id, pointerId: event.pointerId, index: order.ids.indexOf(id) });
    },
    onPointerMove(event) { if (drag?.pointerId === event.pointerId) setDrag({ ...drag, index: at(event) }); },
    onPointerUp(event) {
      if (!drag || drag.pointerId !== event.pointerId) return;
      const index = at(event);
      if (index >= 0 && list.current.closest('details').open) order.move(drag.id, order.ids[index] ?? null);
      end();
    },
    onPointerCancel: end,
    onLostPointerCapture: end
  });
  return { list, drag, grip, end };
}

/** Listede hangi sütunların, hangi sırayla görüneceği. */
export function TaskColumnMenu({ compact, columns, hidden, onChange, filters = {}, order }) {
  const restricted = (id) => compact && !COMPACT_COLUMNS.includes(id);
  const hiddenCount = columns ? TASK_COLUMNS.length - columns.size : [...hidden].filter((id) => !isFilterActive(filters[id])).length;
  const menuRef = useRef(null);
  const triggerRef = useRef(null);
  useDismissableMenu(menuRef, triggerRef);
  const { list, drag, grip, end } = useRowDrag(order);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    if (!open) return undefined;
    const menu = menuRef.current;
    const position = () => {
      menu.removeAttribute('data-detached');
      if (menu.open && list.current?.parentElement.getBoundingClientRect().bottom > window.innerHeight - 8) {
        menu.setAttribute('data-detached', '');
      }
    };
    position();
    window.addEventListener('resize', position);
    return () => window.removeEventListener('resize', position);
  }, [open, list]);
  const listed = order.columns.filter((column) => order.menu || !column.required);
  // Bırakınca sıra değişmeyecekse çizgi çizilmez.
  const from = drag ? order.ids.indexOf(drag.id) : -1;
  const target = drag && drag.index !== from && drag.index !== from + 1 ? drag.index : -1;
  const dropSide = (index) => {
    if (index === target) return 'ust';
    return target === listed.length && index === target - 1 ? 'alt' : undefined;
  };

  // Taşınan satır DOM'da yer değiştirince düğmesi odağını yitirir.
  const moved = useRef(null);
  useLayoutEffect(() => {
    moved.current?.focus({ preventScroll: true });
    moved.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    moved.current = null;
  }, [order.ids]);
  const step = (id, direction) => (event) => {
    const before = stepTarget(order.ids, id, direction);
    if (before === undefined) return;
    moved.current = event.currentTarget;
    order.move(id, before);
  };

  const toggle = (id) => {
    const next = new Set(hidden);
    if (!next.delete(id)) next.add(id);
    onChange(serializeHiddenColumns(next));
  };

  return (
    <details className="column-menu" ref={menuRef}
      onKeyDownCapture={event => { if (event.key === 'Escape') end(); }}
      onToggle={event => {
        const menu = event.currentTarget;
        setOpen(menu.open);
        if (!menu.open) { menu.removeAttribute('data-detached'); end(); }
      }}>
      <summary ref={triggerRef} data-tour="liste.sutunlar" className="btn ghost sm">
        <Icons.Columns size={13} aria-hidden="true" /> Sütunlar
        {hiddenCount > 0 && <span className="muted">{hiddenCount} gizli</span>}
      </summary>
      <fieldset data-tour="sutunlar" className={`column-menu-pop${order.menu ? ' is-ordered' : ''}`}>
        <legend className="sr-only">{order.menu ? 'Görünen sütunlar ve sırası' : 'Görünen sütunlar'}</legend>
        <ol ref={list}>
          {listed.map((column, index) => {
            const { id, label } = column;
            const filtered = isFilterActive(filters[id]);
            return (
              <li key={id} data-tour="sutunlar.satir" data-tour-key={id} data-moving={drag?.id === id || undefined} data-drop={dropSide(index)}>
                {order.menu && <span className="column-menu-grip" title="Sürükleyerek taşıyın" {...grip(id)}><Icons.Grip size={14} aria-hidden="true" /></span>}
                {column.required ? (
                  <span className="column-menu-fixed">{label}<Icons.Lock size={12} aria-hidden="true" /><span className="sr-only"> hep görünür</span></span>
                ) : (
                  <label>
                    <input type="checkbox" disabled={restricted(id) || filtered} checked={columns ? columns.has(id) : !hidden.has(id) || filtered} onChange={() => toggle(id)} />
                    {label}{restricted(id) && !columns.has(id) && ' (dar görünüm)'}{filtered && ' (süzgeç etkin)'}
                  </label>
                )}
                {order.menu && (
                  <>
                    <button type="button" className="icon-btn" aria-disabled={index === 0 || undefined} aria-label={`${label} sütununu yukarı taşı`} onClick={step(id, -1)}><Icons.ArrowUp size={13} /></button>
                    <button type="button" className="icon-btn" aria-disabled={index === listed.length - 1 || undefined} aria-label={`${label} sütununu aşağı taşı`} onClick={step(id, 1)}><Icons.ArrowDown size={13} /></button>
                  </>
                )}
              </li>
            );
          })}
        </ol>
        {!compact && hidden.size > 0 && <button type="button" className="btn ghost sm" onClick={() => { triggerRef.current?.focus(); onChange(''); }}><Icons.Check size={13} aria-hidden="true" /> Tümünü göster</button>}
        {order.menu && order.custom && <button type="button" className="btn ghost sm" onClick={() => { triggerRef.current?.focus(); order.reset(); }}><Icons.Undo size={13} aria-hidden="true" /> Açılış sırasına dön</button>}
      </fieldset>
    </details>
  );
}
