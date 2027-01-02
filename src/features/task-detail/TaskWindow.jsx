'use client';
import { Children, useEffect, useRef, useSyncExternalStore } from 'react';
import { Icons } from '../../components/icons';
import { useMediaQuery } from '../../hooks/useMediaQuery.js';
import { modalTrapDepth, useModalFocusTrap } from '../../hooks/useModalFocusTrap.js';
import { EMPTY_TASK_SEQUENCE } from './taskSequence.js';

/**
 * Ana sütun ve özellikler. Dar ya da bölünmüş pencerede özellikler üsttedir;
 * odak sırası her zaman görünen sıradır.
 */
export function TaskWindowColumns({ layout, children }) {
  const narrow = useMediaQuery('(max-width: 860px)');
  const columns = Children.toArray(children);
  return narrow || layout === 'bolunmus' ? columns.reverse() : columns;
}

/** Listedeki önceki ve sonraki görev. Görev açık listede değilse çizilmez. */
export function TaskStepper({ taskId, sequence, onStep, disabled = false }) {
  const { get, subscribe } = sequence || EMPTY_TASK_SEQUENCE;
  const ids = useSyncExternalStore(subscribe, get, get);
  const index = ids.indexOf(taskId);
  if (index < 0 || ids.length < 2) return null;
  return [[-1, 'Önceki görev', Icons.ChevronUp], [1, 'Sonraki görev', Icons.ChevronDown]].map(([step, label, StepIcon]) => (
    <button
      key={step}
      type="button"
      className="icon-btn"
      data-step={step}
      aria-label={label}
      title={label}
      disabled={disabled || !ids[index + step]}
      onClick={() => onStep(ids[index + step], step)}
    >
      <StepIcon size={16} />
    </button>
  ));
}

/**
 * Görev penceresinin çerçevesi.
 *
 * Yan sayfa ve ortada pencere kiplidir: odağı tutar, perdeye tıklayınca kapanır.
 * Bölünmüş biçim sayfanın bir bölgesidir; liste kullanılmaya devam eder, Esc
 * yalnızca odak bölgedeyken kapatır.
 */
export function TaskWindow({
  layout, label, windowRef, restoreFocusRef, stepFocusRef, onClose, onDismiss = onClose,
  blocked = false, trapped = true, inert = false, children
}) {
  const docked = layout === 'bolunmus';
  const state = useRef(null);
  useEffect(() => { state.current = { onClose, blocked }; });
  useModalFocusTrap({
    containerRef: windowRef, initialFocusRef: windowRef, restoreFocusRef, priority: 310, blocksCommandPalette: true,
    onClose, blocked, enabled: trapped && !docked
  });

  useEffect(() => {
    if (!docked) return undefined;
    // Klavyeyle açılan bölge odağı alır; fareyle açan kişi listede kalır.
    if (document.activeElement?.matches?.(':focus-visible')) windowRef.current?.focus({ preventScroll: true });
    const onKeyDown = (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === 229 || modalTrapDepth()) return;
      if (!windowRef.current?.contains(document.activeElement)) return;
      event.preventDefault();
      if (!state.current.blocked) state.current.onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    const opener = restoreFocusRef?.current;
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      requestAnimationFrame(() => {
        if (document.activeElement === document.body) opener?.focus?.({ preventScroll: true });
      });
    };
  }, [docked, windowRef, restoreFocusRef]);

  // Önceki / sonraki düğmesine art arda basılabilsin.
  useEffect(() => {
    const step = stepFocusRef?.current;
    if (!step) return;
    stepFocusRef.current = null;
    windowRef.current?.querySelector(`[data-step="${step}"]:not(:disabled)`)?.focus();
  }, [stepFocusRef, windowRef]);

  return (
    <>
      {!docked && <div className="drawer-backdrop" onClick={onDismiss} />}
      <div
        ref={windowRef}
        data-tour="gorev"
        className={`task-window is-${layout}`}
        role={docked ? 'region' : 'dialog'}
        aria-modal={docked ? undefined : 'true'}
        aria-label={label}
        tabIndex={-1}
        inert={inert ? '' : undefined}
      >
        {children}
      </div>
    </>
  );
}
