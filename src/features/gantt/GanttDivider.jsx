'use client';
import { appZoom } from '../../lib/zoom.js';

const KEY_STEP = 16;

/** Tablo ile zaman bölmesi arasındaki çizgi; fareyle, parmakla ve ok tuşlarıyla taşınır. */
export function GanttDivider({ width, height, onResize, onCommit }) {
  const start = (event) => {
    if (event.button) return;
    event.preventDefault();
    const handle = event.currentTarget;
    const from = event.clientX;
    handle.setPointerCapture(event.pointerId);
    let delta = 0;
    const move = (point) => {
      const next = Math.round((point.clientX - from) / appZoom());
      if (next === delta) return;
      delta = next;
      onResize(delta);
    };
    const end = (point) => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
      onCommit(point.type === 'pointerup' ? delta : 0);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  };
  const key = (event) => {
    const step = { ArrowLeft: -KEY_STEP, ArrowRight: KEY_STEP }[event.key];
    if (!step) return;
    event.preventDefault();
    onCommit(step);
  };
  return (
    <div className="gantt-divider-track" style={{ left: width }}>
      <div
        className="gantt-divider"
        role="separator"
        tabIndex={0}
        aria-orientation="vertical"
        aria-label="Tablo genişliği"
        aria-valuenow={width}
        aria-valuetext={`${width} piksel`}
        style={{ height }}
        onPointerDown={start}
        onKeyDown={key}
      />
    </div>
  );
}
