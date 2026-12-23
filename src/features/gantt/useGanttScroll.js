import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useVisibleWindow } from '../../hooks/useVisibleWindow.js';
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
  const [view, measure] = useVisibleWindow(scrollRef, { ready, enabled: rowCount > LARGE_ROW_COUNT || dayCount > LARGE_DAY_COUNT });
  const timeWidth = (element) => Math.max(0, element.clientWidth - latest.current.tableWidth);

  useLayoutEffect(() => {
    latest.current = { rowCount, rowHeight, todayX, barAt, zoom, start, tableWidth };
  });

  /** Satırı başlığın altında ve alanın içinde bırakır; `lead` üstte bırakılan satır payıdır. */
  const showRow = useCallback((index, lead = 0) => {
    const element = scrollRef.current;
    if (!element || index < 0) return;
    const { rowHeight: height } = latest.current;
    const top = index * height;
    const room = element.clientHeight - GANTT_HEAD;
    if (top < element.scrollTop) element.scrollTop = Math.max(0, top - lead * height);
    else if (top + height > element.scrollTop + room) element.scrollTop = lead ? Math.max(0, top - lead * height) : top + height - room;
    measure();
  }, [measure]);

  /** Zaman konumunu görünür kılar; zaten görünüyorsa kaydırmaz. */
  const showTime = useCallback((from, to) => {
    const element = scrollRef.current;
    if (!element) return;
    const width = timeWidth(element);
    if (to > element.scrollLeft && from < element.scrollLeft + width) return;
    element.scrollLeft = Math.max(0, from - width / 3);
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
    element.scrollLeft = Math.max(0, now - width / 3);
    const from = element.scrollLeft;
    const first = Math.floor(element.scrollTop / height);
    const last = Math.floor((element.scrollTop + element.clientHeight - GANTT_HEAD) / height);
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
    const day = centre.current && diffDays(centre.current.start, start) + centre.current.day;
    if (day == null || day < 0 || day > dayCount) goToday(true);
    else {
      element.scrollLeft = day * zoom - timeWidth(element) / 2;
      measure();
    }
    // Satırlar değişince konum korunur; yalnızca ölçek, aralık ve proje değişimi izlenir.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, zoom, startTime, resetKey, goToday, measure]);

  // Veri ilk çizimden sonra gelirse konum çubuklarla birlikte verilir.
  useLayoutEffect(() => {
    if (ready && !placed.current) goToday(true);
  }, [ready, rowCount, goToday]);

  useEffect(() => {
    const element = scrollRef.current;
    if (!ready || !element) return undefined;
    const keepCentre = () => {
      const current = latest.current;
      centre.current = { start: current.start, day: (element.scrollLeft + timeWidth(element) / 2) / current.zoom };
    };

    // Dokunmada tarayıcının kendi kaydırması çalışır; burada yalnızca fare taşınır.
    let press = null;
    let moved = false;
    const move = (event) => {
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
    };
    // Gezinmenin sonundaki tıklama seçim yapmaz.
    const swallow = (event) => {
      if (!moved) return;
      moved = false;
      event.stopPropagation();
    };

    element.addEventListener('scroll', keepCentre, { passive: true });
    element.addEventListener('mousedown', down);
    element.addEventListener('click', swallow, true);
    return () => {
      stop();
      element.removeEventListener('scroll', keepCentre);
      element.removeEventListener('mousedown', down);
      element.removeEventListener('click', swallow, true);
    };
  }, [ready]);

  return useMemo(() => {
    const total = rowCount * rowHeight;
    const rows = [
      Math.min(rowCount, Math.floor(view.top / rowHeight)),
      view.bottom === Infinity ? rowCount : Math.min(rowCount, Math.ceil(view.bottom / rowHeight))
    ];
    const days = [
      Math.min(dayCount, Math.floor(view.left / zoom)),
      view.right === Infinity ? dayCount : Math.min(dayCount, Math.ceil(view.right / zoom))
    ];
    const right = Math.min(view.right, dayCount * zoom);
    const bottom = Math.min(view.bottom, total);
    return {
      scrollRef, goToday, showRow, showTime, rows, days, total,
      // Ok katmanı çizilen bölge kadardır; bütün çizelgeyi kaplayan bir SVG her kaydırmada yeniden taranırdı.
      view: { top: view.top, left: view.left, right, bottom },
      before: rows[0] * rowHeight,
      after: total - rows[1] * rowHeight
    };
  }, [rowCount, rowHeight, view, dayCount, zoom, goToday, showRow, showTime]);
}
