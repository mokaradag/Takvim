import { useEffect, useRef, useState } from 'react';
import { appZoom } from '../../lib/zoom.js';
import { movePlan } from '../task-detail/taskDateStrip.js';
import { tableOverflow } from './ganttTimeline.js';
import { planDateChange } from './ganttPlanChange.js';

/** İmleç bu kadar yaklaşınca alan kendiliğinden kayar. */
const EDGE = 48;
const EDGE_STEP = 14;

/**
 * Seçili görevin çubuğunu ya da uçlarını sürükleyerek plan tarihi taslağı üretir.
 *
 * Sürükleme hiçbir şey kaydetmez: bırakılınca `onDrop` yalnızca taslağı verir.
 * Escape, odağın kaybı ve iptal edilen işaretçi taslağı siler. Dokunmada
 * çalışmaz; parmak çizelgeyi kaydırır, tarihler eylem menüsünden değişir.
 *
 * @returns {{ id: string, change: object } | null} sürerken çizilen taslak
 */
export function useGanttPlanDrag({ scrollRef, task, calendar, zoom, tableWidth, onDrop }) {
  const [draft, setDraft] = useState(null);
  const latest = useRef(null);
  latest.current = { task, calendar, zoom, tableWidth, onDrop };
  const enabled = Boolean(task);

  useEffect(() => {
    const element = scrollRef.current;
    if (!enabled || !element) return undefined;
    let drag = null;
    let frame = 0;
    let finished = false;

    const update = () => {
      const { zoom: pixels, calendar: rules } = latest.current;
      const distance = (drag.x - drag.startX) / appZoom() + element.scrollLeft - drag.left;
      const days = Math.round(distance / pixels);
      if (days === drag.days) return;
      drag.days = days;
      const { task: moving } = drag;
      const patch = days ? movePlan({ ...moving, milestone: moving.milestone || moving.isMilestone }, drag.part, days, rules) : null;
      drag.change = patch && planDateChange(moving, patch);
      setDraft({ id: moving.id, change: drag.change || {} });
    };
    const autoScroll = () => {
      const box = element.getBoundingClientRect();
      const left = box.left + (latest.current.tableWidth - tableOverflow(element, latest.current.tableWidth)) * appZoom();
      const step = drag.x > box.right - EDGE ? EDGE_STEP : drag.x < left + EDGE ? -EDGE_STEP : 0;
      if (step && drag.days) {
        element.scrollLeft += step;
        update();
      }
      frame = requestAnimationFrame(autoScroll);
    };
    const move = (event) => {
      if (drag?.pointerId !== event.pointerId) return;
      drag.x = event.clientX;
      update();
    };
    const end = (drop) => {
      if (!drag) return;
      const { task: moving, change, days, x } = drag;
      drag = null;
      cancelAnimationFrame(frame);
      element.classList.remove('is-dragging');
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('keydown', key, true);
      finished = Boolean(days);
      // Fare alanın dışında bırakıldıysa tıklama gelmez; sıradaki basış yutulmamalıdır.
      setTimeout(() => { finished = false; });
      setDraft(null);
      if (drop && change) latest.current.onDrop(moving, change, { x, y: drop.clientY });
    };
    const up = (event) => { if (drag?.pointerId === event.pointerId) end(event); };
    const cancel = (event) => {
      if (event?.type !== 'pointercancel' || drag?.pointerId === event.pointerId) end(null);
    };
    const key = (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      end(null);
    };
    const down = (event) => {
      finished = false;
      const grip = event.target.closest?.('[data-grip]');
      if (drag || !grip || event.button !== 0 || event.pointerType === 'touch') return;
      event.preventDefault();
      drag = { pointerId: event.pointerId, task: latest.current.task, part: grip.dataset.grip, startX: event.clientX, x: event.clientX, left: element.scrollLeft, days: 0, change: null };
      element.classList.add('is-dragging');
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', cancel);
      window.addEventListener('blur', cancel);
      window.addEventListener('keydown', key, true);
      frame = requestAnimationFrame(autoScroll);
    };
    const swallow = (event) => {
      if (!finished) return;
      finished = false;
      event.stopPropagation();
    };
    element.addEventListener('pointerdown', down);
    element.addEventListener('click', swallow, true);
    return () => {
      end(null);
      element.removeEventListener('pointerdown', down);
      element.removeEventListener('click', swallow, true);
    };
  }, [scrollRef, enabled, task?.id]);

  return draft;
}
