import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useVisibleWindow } from '../../hooks/useVisibleWindow.js';
import { diffDays } from '../../scheduling/dates/index.js';

/** Bu ölçülerin altındaki çizelge tümüyle çizilir. */
const LARGE_ROW_COUNT = 120;
const LARGE_DAY_COUNT = 400;
const HEAD_HEIGHT = 56;

/** `value` konumunu kapsayan ya da ondan sonra başlayan ilk satır. */
function rowAt(tops, value) {
  let low = 0;
  let high = tops.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (tops[middle] <= value) low = middle + 1;
    else high = middle;
  }
  return Math.max(0, low - 1);
}

/**
 * Gantt'ın iki bölmesi: dikey kaydırma eşitliği, boş alandan sürükleyerek yatay
 * kaydırma, açılış konumu ve çizilecek satır/gün aralığı.
 *
 * @param {Date} props.start zaman ekseninin ilk günü
 * @param {number} props.todayX bugünün yatay konumu
 * @param {(row: number) => [number, number] | null} props.barAt satırdaki görev
 *   çubuğunun başı ve sonu; grup satırında ve plansız görevde `null`
 * @param {string} [props.resetKey] gösterilen işlerin kümesi; değişince çizelge yeniden bugünden açılır
 * @returns `goToday`: bugüne ve bugün süren ilk işe kaydırır; `rows` ve `days`: `[ilk, son)` dizin aralığı; `before`/`after`: sol
 *   bölmede çizilmeyen satırların yüksekliği; `view`: çizilen piksel aralığı.
 */
export function useGanttPanes({ rowTops, dayCount, zoom, start, todayX, barAt, resetKey = '', ready = true }) {
  const leftRef = useRef(null);
  const rightRef = useRef(null);
  const latest = useRef(null);
  // Ekranın ortasındaki gün; ölçek ya da aralık değişince aynı gün ortada kalır.
  const centre = useRef(null);
  // Çubuğu olan ilk satırlar geldi ve açılış konumu verildi mi?
  const placed = useRef(false);
  const { tops, total } = rowTops;
  const [view, measure] = useVisibleWindow(rightRef, {
    ready,
    enabled: tops.length > LARGE_ROW_COUNT || dayCount > LARGE_DAY_COUNT
  });

  useLayoutEffect(() => {
    latest.current = { tops, todayX, barAt, zoom, start };
  });

  /**
   * Yıllar süren projede ilk satırlar çoktan bitmiştir: bugünün tarihi açılınca
   * ekranda hiç çubuk kalmıyordu. Görünen satırlardan hiçbirinin çubuğu bugünün
   * çevresinde değilse, çubuğu orada olan ilk satıra inilir.
   */
  const goToday = useCallback(() => {
    const right = rightRef.current;
    if (!right) return;
    const { tops: rows, todayX: now, barAt: barOf } = latest.current;
    right.scrollLeft = Math.max(0, now - right.clientWidth / 3);
    const from = right.scrollLeft;
    const inView = (index) => {
      const bar = barOf(index);
      return Boolean(bar) && bar[0] < from + right.clientWidth && bar[1] > from;
    };
    placed.current = rows.some((unused, index) => barOf(index));
    const last = rowAt(rows, right.scrollTop + right.clientHeight - HEAD_HEIGHT);
    let shown = false;
    for (let index = rowAt(rows, right.scrollTop); index <= last && !shown; index += 1) shown = inView(index);
    const target = shown ? 0 : rows.findIndex((unused, index) => inView(index));
    if (target > 0) right.scrollTop = rows[target - 1];
    measure();
  }, [measure]);

  useLayoutEffect(() => {
    centre.current = null;
    placed.current = false;
  }, [resetKey]);

  const startTime = start.getTime();
  useLayoutEffect(() => {
    const right = rightRef.current;
    if (!ready || !right) return;
    const day = centre.current && diffDays(centre.current.start, start) + centre.current.day;
    if (day == null || day < 0 || day > dayCount) goToday();
    else {
      right.scrollLeft = day * zoom - right.clientWidth / 2;
      measure();
    }
    // Satırlar değişince konum korunur; yalnızca ölçek, aralık ve proje değişimi izlenir.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, zoom, startTime, resetKey, goToday, measure]);

  // Proje ağacının dalları ilk çizimden sonra açılır; çubuklar gelince konum verilir.
  useLayoutEffect(() => {
    if (ready && !placed.current) goToday();
  }, [ready, tops, goToday]);

  useEffect(() => {
    const left = leftRef.current;
    const right = rightRef.current;
    if (!ready || !left || !right) return undefined;
    let syncing = false;
    const follow = (target, source) => () => {
      if (syncing) return;
      syncing = true;
      target.scrollTop = source.scrollTop;
      syncing = false;
    };
    const fromLeft = follow(right, left);
    const fromRight = follow(left, right);
    const keepCentre = () => {
      const current = latest.current;
      centre.current = { start: current.start, day: (right.scrollLeft + right.clientWidth / 2) / current.zoom };
    };

    let dragging = false;
    let startX = 0;
    let startScroll = 0;
    const down = (event) => {
      if (event.button !== 0 || event.target.closest('.gantt-bar, .gantt-milestone, button')) return;
      dragging = true;
      startX = event.clientX;
      startScroll = right.scrollLeft;
      right.classList.add('is-panning');
    };
    const move = (event) => {
      if (dragging) right.scrollLeft = startScroll - (event.clientX - startX);
    };
    const up = () => {
      dragging = false;
      right.classList.remove('is-panning');
    };

    left.addEventListener('scroll', fromLeft);
    right.addEventListener('scroll', fromRight);
    right.addEventListener('scroll', keepCentre);
    right.addEventListener('mousedown', down);
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    return () => {
      left.removeEventListener('scroll', fromLeft);
      right.removeEventListener('scroll', fromRight);
      right.removeEventListener('scroll', keepCentre);
      right.removeEventListener('mousedown', down);
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
  }, [ready]);

  return useMemo(() => {
    const rows = tops.length
      ? [rowAt(tops, view.top), view.bottom === Infinity ? tops.length : rowAt(tops, view.bottom) + 1]
      : [0, 0];
    const days = [
      Math.min(dayCount, Math.floor(view.left / zoom)),
      view.right === Infinity ? dayCount : Math.min(dayCount, Math.ceil(view.right / zoom))
    ];
    // Ok katmanı da çizilen bölge kadardır: bütün çizelgeyi kaplayan tek bir
    // SVG on binlerce satırda her kaydırmada yeniden taranıyordu.
    const bottom = Math.min(view.bottom, total);
    const right = Math.min(view.right, dayCount * zoom);
    const width = Math.max(0, right - view.left);
    const height = Math.max(0, bottom - view.top);
    return {
      leftRef,
      rightRef,
      goToday,
      view,
      arrowLayer: {
        width,
        height,
        viewBox: `${view.left} ${view.top} ${width} ${height}`,
        style: { position: 'absolute', top: HEAD_HEIGHT + view.top, left: view.left, pointerEvents: 'none', zIndex: 4 }
      },
      rows,
      days,
      before: tops[rows[0]] || 0,
      after: total - (tops[rows[1]] ?? total)
    };
  }, [tops, total, view, dayCount, zoom, goToday]);
}

/** Çizilen görev satırlarının çubuk uçları; çubuğu ekran dışında kalan satırın kenar işareti için. */
export function ganttEdgeBars(rows, [first, last], tops, barAt) {
  return rows.slice(first, last).flatMap((row, offset) => {
    const bar = barAt(first + offset);
    return bar
      ? [{ id: row.task.id, name: row.task.task, start: row.task.plannedStart, finish: row.task.plannedFinish, from: bar[0], to: bar[1], top: HEAD_HEIGHT + tops[first + offset] }]
      : [];
  });
}

/** Okun kapladığı alan çizilen bölgeye değiyor mu? */
export function isArrowVisible({ fromX, fromY, toX, toY }, view) {
  return Math.min(fromY, toY) <= view.bottom && Math.max(fromY, toY) >= view.top
    && Math.min(fromX, toX) - 12 <= view.right && Math.max(fromX, toX) + 12 >= view.left;
}
