'use client';
import { PopoversSuspended } from '../../hooks/useModalFocusTrap.js';
import { useContext, useLayoutEffect, useRef } from 'react';
import { appZoom } from '../../lib/zoom.js';

const KEY_STEP = 16;

/** Tablo ile zaman bölmesi arasındaki çizgi; fareyle, parmakla ve ok tuşlarıyla taşınır. */
export function GanttDivider({ width, height, onResize, onCommit }) {
  const keys = useRef(null);
  const suspended = useContext(PopoversSuspended);
  const cancel = useRef(null);
  useLayoutEffect(() => () => {
    keys.current = null;
    cancel.current?.();
  }, [suspended]);
  const start = (event) => {
    if (event.button || suspended || cancel.current) return;
    event.preventDefault();
    keys.current = null;
    const handle = event.currentTarget;
    const from = event.clientX;
    handle.setPointerCapture(event.pointerId);
    let delta = 0;
    const move = (point) => {
      if (point.pointerId !== event.pointerId) return;
      const next = Math.round((point.clientX - from) / appZoom());
      if (next === delta) return;
      delta = next;
      onResize(delta);
    };
    const end = (point) => {
      if (point.pointerId !== event.pointerId) return;
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
      cancel.current = null;
      if (handle.hasPointerCapture?.(event.pointerId)) handle.releasePointerCapture(event.pointerId);
      onCommit(point.type === 'pointerup' ? delta : 0);
    };
    cancel.current = () => end({ pointerId: event.pointerId });
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  };
  const key = (event) => {
    const step = { ArrowLeft: -KEY_STEP, ArrowRight: KEY_STEP }[event.key];
    if (!step || suspended) return;
    event.preventDefault();
    if (!keys.current || keys.current.direction !== step) keys.current = { direction: step, commit: onCommit, delta: 0 };
    keys.current.delta += step;
    keys.current.commit(keys.current.delta);
  };
  return (
    <div className="gantt-divider-track">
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
        onBlur={() => { keys.current = null; }}
      />
    </div>
  );
}
