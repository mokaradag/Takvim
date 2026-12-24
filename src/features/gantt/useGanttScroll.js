import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { revealRow, rowsInView, useSteadyHead, useVisibleWindow } from '../../hooks/useVisibleWindow.js';
import { tableOverflow } from './ganttTimeline.js';
import { appZoom } from '../../lib/zoom.js';
import { diffDays } from '../../scheduling/dates/index.js';

/** Zaman başlığının yüksekliği; CSS `--gantt-head` ile aynıdır. */
export const GANTT_HEAD = 50;
/** Bu ölçülerin altındaki çizelge tümüyle çizilir. */
const LARGE_ROW_COUNT = 120;
const LARGE_DAY_COUNT = 400;
/** Basılı tutmanın kaydırmaya dönüştüğü en küçük hareket; altındaki titreme tıklamadır. */
const PAN_START = 4;

/**
 * Gantt'ın kaydırılan alanı: açılış konumu, basılı tutarak gezinme ve çizilecek
 * satır/gün aralığı. Tablo sütunları ve zaman başlığı aynı alanda yapışkandır;
 * iki bölmenin kaydırması ayrıca eşitlenmez.
 *
 * @param {(row: number) => [number, number] | null} props.barAt satırdaki görev
 *   çubuğunun başı ve sonu; dalda ve plansız görevde `null`
 * @param {string} props.resetKey gösterilen işlerin kümesi; değişince bugünden açılır
 */
export function useGanttScroll({ rowCount, rowHeight, dayCount, zoom, start, todayX, barAt, tableWidth, resetKey, ready = true }) {
  const scrollRef = useRef(null);
  const latest = useRef(null);
  // Ekranın ortasındaki gün; ölçek ya da aralık değişince aynı gün ortada kalır.
  const centre = useRef(null);
  const placed = useRef(false);
  useSteadyHead(scrollRef, ready);
  const [view, measure] = useVisibleWindow(scrollRef, { ready, enabled: rowCount > LARGE_ROW_COUNT || dayCount > LARGE_DAY_COUNT });
  const timeWidth = (element) => Math.max(144, element.clientWidth - latest.current.tableWidth);

  useLayoutEffect(() => {
    latest.current = { rowCount, rowHeight, todayX, barAt, zoom, start, tableWidth };
  });

  const showRow = useCallback((index, lead = 0) => {
    revealRow(scrollRef.current, { index, height: latest.current.rowHeight, head: GANTT_HEAD, lead });
    measure();
  }, [measure]);

  /** Zaman konumunu görünür kılar; zaten görünüyorsa kaydırmaz. */
  const showTime = useCallback((from, to) => {
    const element = scrollRef.current;
    if (!element) return;
    const width = timeWidth(element);
    const offset = tableOverflow(element, latest.current.tableWidth);
    const left = element.scrollLeft - offset;
    if (to > left && from < left + width) return;
    element.scrollLeft = offset + Math.max(0, from - width / 3);
    measure();
  }, [measure]);

  /**
   * Yıllar süren projede ilk satırlar çoktan bitmiştir: görünen satırların
   * hiçbirinin çubuğu bugünün çevresinde değilse, çubuğu orada olan ilk satıra inilir.
   */
  const goToday = useCallback((initial = false) => {
    const element = scrollRef.current;
    if (!element) return;
    const { rowCount: count, rowHeight: height, todayX: now, barAt: barOf } = latest.current;
    const width = timeWidth(element);
    const offset = tableOverflow(element, latest.current.tableWidth);
    element.scrollLeft = offset + Math.max(0, now - width / 3);
    const from = element.scrollLeft - offset;
    const first = Math.floor(element.scrollTop / height);
    const last = Math.ceil((element.scrollTop + element.clientHeight - GANTT_HEAD) / height) - 1;
    let target = -1;
    let distance = Infinity;
    for (let index = 0; index < count; index += 1) {
      const bar = barOf(index);
      if (!bar || bar[1] <= bar[0]) continue;
      placed.current = true;
      if (bar[0] <= now && now < bar[1]) {
        if (index >= first && index <= last) { target = index; break; }
        if (distance !== -1) target = index;
        distance = -1;
      } else if (bar[0] < from + width && bar[1] > from) {
        const gap = Math.min(Math.abs(now - bar[0]), Math.abs(now - bar[1]));
        if (gap < distance) { target = index; distance = gap; }
      }
    }
    if (initial !== true) placed.current = true;
    if (target >= 0 && (target < first || target > last)) element.scrollTop = Math.max(0, target - 1) * height;
    measure();
  }, [measure]);

  useLayoutEffect(() => {
    centre.current = null;
    placed.current = false;
  }, [resetKey]);

  const startTime = start.getTime();
  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!ready || !element) return;
    const day = centre.current && diffDays(centre.current.start, new Date(startTime)) + centre.current.day;
    if (day == null || day < 0 || day > dayCount) goToday(true);
    else {
      element.scrollLeft = tableOverflow(element, latest.current.tableWidth) + day * zoom - timeWidth(element) / 2;
      measure();
    }
    // Satırlar değişince konum korunur; yalnızca ölçek, aralık ve proje değişimi izlenir.
  }, [ready, zoom, startTime, dayCount, resetKey, goToday, measure]);

  // Veri ilk çizimden sonra gelirse konum çubuklarla birlikte verilir.
  useLayoutEffect(() => {
    if (ready && !placed.current) goToday(true);
  }, [ready, rowCount, goToday]);

  useEffect(() => {
    const element = scrollRef.current;
    if (!ready || !element) return undefined;
    const keepCentre = () => {
      const current = latest.current;
      centre.current = { start: current.start, day: (element.scrollLeft - tableOverflow(element, current.tableWidth) + timeWidth(element) / 2) / current.zoom };
    };

    // Dokunmada tarayıcının kendi kaydırması çalışır; burada yalnızca fare taşınır.
    let press = null;
    let moved = false;
    const move = (event) => {
      if (!(event.buttons & 1)) { stop(); return; }
      const scale = appZoom();
      const x = (event.clientX - press.x) / scale;
      const y = (event.clientY - press.y) / scale;
      if (!moved && Math.hypot(x, y) < PAN_START) return;
      if (!moved) {
        moved = true;
        element.classList.add('is-panning');
      }
      element.scrollLeft = press.left - x;
      element.scrollTop = press.top - y;
    };
    const stop = () => {
      press = null;
      element.classList.remove('is-panning');
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', stop);
      window.removeEventListener('blur', stop);
      // Fare alanın dışında bırakıldıysa tıklama gelmez; sıradaki basış yutulmamalıdır.
      setTimeout(() => { moved = false; });
    };
    const down = (event) => {
      moved = false;
      if (event.button !== 0 || !event.target.closest('.gantt-time') || event.target.closest('button, [data-grip]')) return;
      // Metin seçimi başlamasın; odak ağaçta kalır.
      event.preventDefault();
      element.querySelector('[role="treegrid"]')?.focus({ preventScroll: true });
      press = { x: event.clientX, y: event.clientY, left: element.scrollLeft, top: element.scrollTop };
      window.addEventListener('mousemove', move);
      window.addEventListener('mouseup', stop);
      window.addEventListener('blur', stop);
    };
    // Gezinmenin sonundaki tıklama seçim yapmaz.
    const swallow = (event) => {
      if (!moved) return;
      moved = false;
      event.stopPropagation();
    };

    keepCentre();
    // Alan genişleyince kaydırma olayı gelmez, ama ortadaki gün değişir.
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(keepCentre);
    observer?.observe(element);
    element.addEventListener('scroll', keepCentre, { passive: true });
    element.addEventListener('mousedown', down);
    element.addEventListener('click', swallow, true);
    return () => {
      stop();
      observer?.disconnect();
      element.removeEventListener('scroll', keepCentre);
      element.removeEventListener('mousedown', down);
      element.removeEventListener('click', swallow, true);
    };
  }, [ready, tableWidth]);

  return useMemo(() => {
    const total = rowCount * rowHeight;
    const rows = rowsInView(view, rowCount, rowHeight);
    const days = [
      Math.min(dayCount, Math.max(0, Math.floor((view.left - tableWidth) / zoom))),
      view.right === Infinity ? dayCount : Math.min(dayCount, Math.ceil(view.right / zoom))
    ];
    const right = Math.min(view.right, dayCount * zoom);
    const bottom = Math.min(view.bottom, total);
    return {
      scrollRef, goToday, showRow, showTime, rows, days, total,
      // Ok katmanı çizilen bölge kadardır; bütün çizelgeyi kaplayan bir SVG her kaydırmada yeniden taranırdı.
      view: { top: view.top, left: Math.max(0, view.left - tableWidth), right, bottom },
      before: rows[0] * rowHeight,
      after: total - rows[1] * rowHeight
    };
  }, [rowCount, rowHeight, view, dayCount, tableWidth, zoom, goToday, showRow, showTime]);
}
