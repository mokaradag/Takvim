'use client';
import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { PopoversSuspended } from '../hooks/useModalFocusTrap.js';
import { attachColumnDrag, revealColumn } from './columnDrag.js';
import { MAX_COLUMNS, columnKey, moveColumn, parseColumnOrders, resolveColumnOrder, resolveColumnOrdering, stepTarget, writeColumnOrder } from './columnOrder.js';
import { Icons } from './icons.jsx';

const ColumnOrderContext = createContext(null);
const ColumnMovesContext = createContext(null);

/** Bütün tabloların sütun sırası tek tercihtedir; taşıma buradan duyurulur. */
export function ColumnOrderProvider({ stored, method, onChange, children }) {
  const [message, publish] = useState({ text: '', sequence: 0 });
  const value = useMemo(() => ({ stored: stored || '', method: resolveColumnOrdering(method), onChange, announce: text => publish(last => ({ text, sequence: last.sequence + 1 })) }), [stored, method, onChange]);
  return (
    <ColumnOrderContext.Provider value={value}>
      {children}
      <p className="sr-only" role="status"><span key={message.sequence}>{message.text}</span></p>
    </ColumnOrderContext.Provider>
  );
}

const nameOf = (column) => column.title || column.label;

/**
 * Tablonun sütunlarını kişinin sırasıyla verir.
 *
 * @param {string} [table] sıranın saklandığı ad; verilmezse sütunlar olduğu gibi kalır
 * @param {object[]} columns görünür ve gizli bütün taşınabilir sütunlar, açılış sırasıyla
 */
export function useColumnOrder(table, columns) {
  const context = useContext(ColumnOrderContext);
  const active = Boolean(context && table && columns.length > 1);
  const stored = active ? context.stored : '';
  const { initial, ids, ordered, saved } = useMemo(() => {
    const keys = columns.map(columnKey);
    const saved = parseColumnOrders(stored).get(table);
    if (!saved) return { initial: keys, ids: keys, ordered: columns };
    const byKey = new Map(columns.map((column) => [columnKey(column), column]));
    const sequence = resolveColumnOrder(keys, saved);
    return { initial: keys, ids: sequence, saved, ordered: sequence.map((id) => byKey.get(id)) };
  }, [table, columns, stored]);
  const save = (order) => {
    const missing = (saved ?? []).filter(key => !initial.includes(key)).slice(0, Math.max(0, MAX_COLUMNS - initial.length));
    const merged = [...order];
    for (const key of missing) merged.splice(saved.indexOf(key), 0, key);
    context.onChange(writeColumnOrder(stored, table, merged, initial));
  };
  const move = (id, before, visible = ids) => {
    const next = moveColumn(ids, id, before, visible);
    if (next === ids) return false;
    save(next);
    const seen = next.filter((item) => visible.includes(item));
    context.announce(`${nameOf(columns.find((column) => columnKey(column) === id))} sütunu, ${seen.length} sütunun ${seen.indexOf(id) + 1}. sırasında`);
    return true;
  };
  return {
    active,
    ids,
    columns: ordered,
    custom: Boolean(saved),
    drag: active && context.method !== 'menu',
    menu: active && context.method !== 'baslik',
    move,
    reset: () => {
      context.onChange(writeColumnOrder(stored, table, initial, initial));
      context.announce('Sütunlar açılış sırasına döndü');
    }
  };
}

const movesOf = (order, visible, moved = () => {}) => (order.active && visible.length > 1 ? {
  visible,
  drag: order.drag,
  menu: order.menu,
  custom: order.custom,
  reset(id) { order.reset(); moved(id); },
  step(id, direction) {
    const before = stepTarget(visible, id, direction);
    if (before !== undefined && order.move(id, before, visible)) moved(id);
  }
} : null);

/**
 * Sütun başlıklarının satırı: başlığı sürükleme, Alt + ok ve süzgeç kutusundaki
 * "Sola taşı / Sağa taşı" aynı taşımayı çağırır.
 *
 * @param {ReturnType<typeof useColumnOrder>} props.order
 * @param {string[]} [props.visible] çizilen taşınabilir sütunlar, soldan sağa
 */
export function ColumnHeadRow({ order, visible = order.ids, as: Row = 'tr', children, ...rest }) {
  const ref = useRef(null);
  const moved = useRef(null);
  const moves = movesOf(order, visible, (id) => { moved.current = { id, focus: document.activeElement }; });
  const latest = useRef(null);
  useLayoutEffect(() => { latest.current = { order, visible, moves }; });
  // Yeri değişen başlık DOM'da taşınırken odağını yitirir; odak geri verilir.
  useLayoutEffect(() => {
    if (!moved.current) return;
    const { id, focus } = moved.current;
    moved.current = null;
    if (focus !== document.activeElement && ref.current.contains(focus)) focus.focus({ preventScroll: true });
    revealColumn(ref.current, id);
  });
  const suspended = useContext(PopoversSuspended);
  const drag = order.drag && !suspended && visible.length > 1;
  const sequence = visible.join();
  useLayoutEffect(() => (drag ? attachColumnDrag(ref.current, {
    move: (id, before) => latest.current.order.move(id, before, latest.current.visible),
    step: (id, direction) => latest.current.moves?.step(id, direction)
  }) : undefined), [drag, sequence]);
  return (
    <ColumnMovesContext.Provider value={moves}>
      <Row {...rest} ref={ref} data-movable={(drag && moves) ? '' : undefined}>{children}</Row>
    </ColumnMovesContext.Provider>
  );
}

/** Süzgeç kutusu başlık satırının dışında çizilen tablolar için aynı taşıma. */
export function ColumnMoves({ order, visible, children, anchor }) {
  const moved = useRef(null);
  useLayoutEffect(() => {
    const row = anchor?.closest('.gantt-table');
    if (row && moved.current) revealColumn(row, moved.current);
    moved.current = null;
  });
  return <ColumnMovesContext.Provider value={movesOf(order, visible, id => { moved.current = id; })}>{children}</ColumnMovesContext.Provider>;
}

/** Başlığın kısayolu ve süzgeç kutusunun yeniden yerleşmesi için sütunun yeri. */
export function useColumnPlace(id) {
  const moves = useContext(ColumnMovesContext);
  const index = moves ? moves.visible.indexOf(id) : -1;
  return { index, sequence: moves?.visible.join(), shortcuts: index >= 0 && moves.drag ? 'Alt+ArrowLeft Alt+ArrowRight' : undefined };
}

/** Sürüklemeden taşıma: süzgeç kutusunda sıralama düğmelerinin sağında durur. */
export function ColumnMoveButtons({ id }) {
  const moves = useContext(ColumnMovesContext);
  const index = moves ? moves.visible.indexOf(id) : -1;
  if (index < 0 || !moves.menu) return null;
  const first = index === 0;
  const last = index === moves.visible.length - 1;
  // Kutu, başlığıyla birlikte DOM'da yer değiştirir; açılış canlandırması yinelenmesin.
  const settle = (event) => event.currentTarget.closest('.col-filter-pop')?.style.setProperty('animation', 'none');
  const step = (direction) => (event) => { settle(event); moves.step(id, direction); };
  // Düğme işi bitince kalkar; odak yanındaki taşıma düğmesinde kalır.
  const reset = (event) => { settle(event); event.currentTarget.nextElementSibling.focus({ preventScroll: true }); moves.reset(id); };
  return (
    <span className="col-filter-move" role="group" aria-label="Sütunun yeri">
      {moves.custom && <button type="button" aria-label="Sütunları açılış sırasına döndür" title="Sütunları açılış sırasına döndür" onClick={reset}><Icons.Undo size={13} aria-hidden="true" /></button>}
      <button type="button" aria-label="Sütunu sola taşı" title="Sütunu sola taşı" aria-disabled={first || undefined} onClick={step(-1)}><Icons.ArrowLeft size={13} aria-hidden="true" /></button>
      <button type="button" aria-label="Sütunu sağa taşı" title="Sütunu sağa taşı" aria-disabled={last || undefined} onClick={step(1)}><Icons.ArrowRight size={13} aria-hidden="true" /></button>
    </span>
  );
}
