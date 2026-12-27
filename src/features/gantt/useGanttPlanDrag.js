import { PopoversSuspended } from '../../hooks/useModalFocusTrap.js';
import { useContext, useLayoutEffect, useRef, useState } from 'react';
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
 * Escape, odağın kaybı, iptal edilen işaretçi ve pencere dışında bırakılan düğme taslağı siler. Dokunmada
 * çalışmaz; parmak çizelgeyi kaydırır, tarihler eylem menüsünden değişir.
 *
 * Taslak ve bırakış tıklamasını ayıran olay işleyicilerini döndürür.
 */
export function useGanttPlanDrag({ scrollRef, task, calendar, zoom, tableWidth, onDrop }) {
  const [draft, setDraft] = useState(null);
  const latest = useRef(null);
  latest.current = { task, calendar, zoom, tableWidth, onDrop };
  const suspended = useContext(PopoversSuspended);
  const enabled = Boolean(task) && !suspended;
  const finished = useRef(false);

  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!enabled || !element) return undefined;
    let drag = null;
    let frame = 0;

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
      if (step && Math.abs(drag.x - drag.startX) / appZoom() >= 4) {
        element.scrollLeft += step;
        update();
      }
      frame = requestAnimationFrame(autoScroll);
    };
    const move = (event) => {
      if (drag?.pointerId !== event.pointerId) return;
      // Düğme pencere dışında bırakıldıysa bırakma olayı gelmez; sıradaki tıklama eski taslağı sonuçlandırmamalı.
      if (!(event.buttons & 1)) { end(null); return; }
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
      // Escape ile vazgeçilen sürüklemenin bırakışı da tıklama üretir; görev penceresini açmamalı.
      finished.current = Boolean(days);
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
    element.addEventListener('pointerdown', down);
    return () => {
      end(null);
      element.removeEventListener('pointerdown', down);
    };
  }, [scrollRef, enabled, task?.id]);

  // Onay paneli açıldığında sürükleme etkisi sökülse de bırakış tıklaması henüz gelmemiş olabilir.
  return {
    draft,
    onPointerDownCapture: () => { finished.current = false; },
    onClickCapture: (event) => {
      if (finished.current && event.detail > 0) event.stopPropagation();
      finished.current = false;
    }
  };
}
