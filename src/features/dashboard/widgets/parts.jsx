'use client';
import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { TaskTablePagination, useTaskTablePagination } from '../../tasks/TaskTablePagination.jsx';
import { Icons } from '../../../components/icons.jsx';
import { HoverListCard } from '../../../components/ui-extras.jsx';
import { AvatarStack, StatusIcon } from '../../../components/ui.jsx';
import { diffDays, fmt } from '../../../scheduling/dates/index.js';
import { getStatus } from '../../../scheduling/metrics/index.js';
import { isOpen } from '../homeMetrics.js';
import { sortByDue } from '../horizon.js';

/** Ana sayfa bileşenlerinin ortak verisi: süzülmüş görevler, gün, kişiler ve eylemler. */
const HomeContext = createContext(null);
export const HomeProvider = HomeContext.Provider;
export const useHome = () => useContext(HomeContext);

/** Bileşenin modelini kuran işlev; açık ayrıntı listesi aynı modelden yenilenir. */
export const SelectContext = createContext(null);

/**
 * Ayrıntı penceresini açar. `find`, listenin görevlerini güncel modelden yeniden
 * bulur: pencere açıkken görev kaydedilirse ya da gün değişirse liste kaynağıyla
 * birlikte yenilenir. Kaynağı kalmayan liste açıldığı görevlerle sürer.
 */
export function useOpenDetail() {
  const { openDetail } = useHome();
  const select = useContext(SelectContext);
  return (title, items, opener, find) => openDetail(title, items, opener, find
    ? (home, withTitle = false) => {
      const selection = find(select ? select(home) : home, home);
      return withTitle ? selection : selection?.items ?? selection;
    }
    : null);
}

/** Öğenin iç ölçüsü; grafikler yerine göre çizilir. Ölçü gelene kadar 0'dır; sayfa gizlenince son ölçü kalır. */
export function useSize() {
  const observer = useRef(null);
  const [size, setSize] = useState([0, 0]);
  const ref = useCallback((element) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!element || typeof ResizeObserver === 'undefined') return;
    observer.current = new ResizeObserver(() => {
      const { clientWidth, clientHeight } = element;
      if (!clientWidth && !clientHeight) return;
      setSize((size) => size[0] === clientWidth && size[1] === clientHeight ? size : [clientWidth, clientHeight]);
    });
    observer.current.observe(element);
  }, []);
  return [ref, size[0], size[1]];
}

/** Listeye sığan satır sayısı; ölçü yokken `fallback`. */
export function fitRows(height, rowHeight, fallback) {
  return height ? Math.max(1, Math.floor(height / rowHeight)) : fallback;
}

/** Kart, sığmayan satır sayısını buradan öğrenir ve altına yazar. */
export const HiddenRowsContext = createContext(null);

/**
 * Karta sığan satırlar. Sığmayanlar sessizce atılmaz: sayıları kartın altında
 * yazar ve geniş görünümü açar. `reserved` satır olmayan bölümlerin yüksekliğidir.
 */
export function useFit(rows, { rowHeight, fallback, large = false, reserved = 0, autoHeight = false }) {
  const report = useContext(HiddenRowsContext);
  const [ref, width, height] = useSize();
  const unit = typeof rowHeight === 'function' ? rowHeight(width) : rowHeight;
  const count = large ? rows.length : Math.min(rows.length, fitRows(height && !autoHeight ? Math.max(unit, height - reserved) : 0, unit, fallback));
  const hidden = rows.length - count;
  useLayoutEffect(() => {
    report?.(hidden);
    return () => report?.(0);
  }, [report, hidden]);
  return { ref, width, height, rows: rows.slice(0, count) };
}

export function useCategoryRows(rows, large, rowHeight, fallback) {
  const page = useTaskTablePagination(rows, large, 50);
  const fit = useFit(large ? page.rows : rows, { rowHeight, fallback, large, autoHeight: true });
  return { ...fit, pagination: large && page.pageCount > 1
    ? <TaskTablePagination keepFocus page={page.page} pageCount={page.pageCount} setPage={page.setPage} /> : null };
}

export const VIZ_COLOR = Object.freeze({
  done: 'var(--status-done)',
  in_progress: 'var(--status-progress)',
  todo: 'var(--viz-todo)',
  overdue: 'var(--status-overdue)'
});

export function relativeDue(task, today) {
  if (!isOpen(task)) return task.actualFinish ? fmt(task.actualFinish) : 'Tamamlandı';
  if (!task.targetFinish) return 'Termin yok';
  const days = diffDays(task.targetFinish, today);
  if (days < 0) return `${-days} gün gecikti`;
  if (days === 0) return 'Bugün';
  return days === 1 ? 'Yarın' : `${days} gün`;
}

/** Görev satırı: durum simgesi, ad, proje ve sağda tek bir bilgi. */
export function TaskLine({ task, onActivate, note, people = false, meta }) {
  const { today, openTask } = useHome();
  const status = getStatus(task, today).id;
  return (
    <button type="button" className="task-line" onClick={() => { onActivate?.(); openTask(task); }}>
      <StatusIcon id={status} />
      <span className="task-line-main">
        <b>{task.task}</b>
        <small>{meta ?? task.proje}</small>
      </span>
      {people && <AvatarStack names={task.sorumlu} personIds={task.assigneeIds} people={task.assigneeAvatarIdentities} max={2} size="sm" />}
      <em className={status === 'overdue' ? 'is-late' : undefined}>{note ?? relativeDue(task, today)}</em>
    </button>
  );
}

const HOVER_LIMIT = 8;

/**
 * Bir grafik işaretinin arkasındaki görevler. Üzerine gelince ya da tıklayınca
 * liste açılır; listenin altındaki düğme ayrıntı penceresine götürür.
 * `find(model, home)` aynı kümeyi güncel modelden bulur (bkz. useOpenDetail).
 */
export function TaskMark({ title, items, find, summary, label, className = '', style, buttonStyle, tabIndex, children }) {
  const openDetail = useOpenDetail();
  return (
    <HoverListCard
      childIsTrigger
      manageFocus
      cardLabel={title}
      wrapperClass={`viz-mark ${className}`}
      wrapperStyle={style}
      title={title}
      items={items}
      sortItems={sortByDue}
      closeOnScroll
      restoreFocusOnScroll={false}
      cardClass="widget-task-tip"
      limit={HOVER_LIMIT}
      summary={summary}
      hideListHead
      emptyText="Bu kümede görev yok."
      onViewAll={(opener, shown) => openDetail(title, shown, opener, find)}
      renderItem={(task, index, close) => <TaskLine key={task.id} task={task} onActivate={close} />}
    >
      <button type="button" aria-label={label} tabIndex={tabIndex} style={buttonStyle}>{children}</button>
    </HoverListCard>
  );
}

/** Yığılmış çubuk: her parça kendi görev listesini açar. */
export function StackBar({ name, segments, find, scale = 1 }) {
  return (
    <span className="viz-stack" style={{ width: `${scale * 100}%` }}>
      {segments.filter((segment) => segment.items.length).map((segment) => (
        <TaskMark
          key={segment.id}
          title={`${name}: ${segment.label}`}
          items={segment.items}
          find={(model) => find(model, segment.id)}
          label={`${name}, ${segment.label}: ${segment.items.length} görev`}
          style={{ flexGrow: segment.items.length, flexBasis: 0 }}
          buttonStyle={{ '--mark': segment.color }}
        />
      ))}
    </span>
  );
}

export function NumberTip({ rows }) {
  return (
    <dl className="tip-rows">
      {rows.map(([label, value, key]) => (
        <div key={label}><dt>{key && <i className={`viz-key ${key}`} aria-hidden="true" />}{label}</dt><dd>{value}</dd></div>
      ))}
    </dl>
  );
}

export function EmptyNote({ missing = false, children }) {
  const Icon = missing ? Icons.Info : Icons.Check;
  return <p className={`widget-empty${missing ? ' is-missing' : ''}`}><Icon size={16} aria-hidden="true" />{children}</p>;
}

/** Yük parçaları her kişi ve birim grafiğinde aynı sıradadır. */
export const loadSegments = (row) => [
  { id: 'late', label: 'geciken', items: row.late, color: VIZ_COLOR.overdue },
  { id: 'week', label: 'bu hafta teslim', items: row.week, color: VIZ_COLOR.in_progress },
  { id: 'rest', label: 'sonra veya terminsiz', items: row.rest, color: VIZ_COLOR.todo }
];

/** Satırı ve parçası güncel modelde aranan yığın; işi kalmayan satır boş liste verir. */
export function rowSegment(rows, row, segmentsOf, id) {
  const current = rows.find((item) => item.id === row.id);
  if (!current) return [];
  const segment = segmentsOf(current).find((item) => item.id === id);
  return segment ? { title: `${current.name ?? current.label}: ${segment.label}`, items: segment.items } : [];
}

/** Açıklamanın öğeleri: `[işaret, ad, koşul?]`. Çizimde bulunmayan işaret yazılmaz; hiçbiri yoksa `null`. */
export function drawnLegend(items, model) {
  const drawn = items?.filter(([, , applies]) => !applies || applies(model));
  return drawn?.length ? drawn : null;
}

const sameDrawn = (left, right) => left === right || (Array.isArray(left) && left.length === right?.length && left.every((item, index) => item === right[index]));

/** Görünüm, modelinin gerçekten çizdiği bölümünü (ör. sığan satırlar, gösterilen hafta sayısı) buradan bildirir. */
export const DrawnPartContext = createContext(null);
export function useDrawnPart(name, value) {
  const report = useContext(DrawnPartContext);
  useLayoutEffect(() => {
    report?.((current) => (current && sameDrawn(current[name], value) ? current : { [name]: value }));
  }, [report, name, value]);
}

/** Açıklama, görünüm çizdiği bölümü bildirdiyse modelin bütününe değil o bölüme bakar: `[açıklama, bildiren işlev]`. */
export function useDrawnLegend(items, model) {
  const [part, report] = useState(null);
  return [useMemo(() => drawnLegend(items, part ? { ...model, ...part } : model), [items, model, part]), report];
}

export function Legend({ items }) {
  return <ul className="widget-legend">{items.map(([key, label]) => <li key={key}><i className={`viz-key ${key}`} aria-hidden="true" />{label}</li>)}</ul>;
}
