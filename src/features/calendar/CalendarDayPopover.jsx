'use client';
import { useCallback, useRef, useState } from 'react';
import { Icons } from '../../components/icons';
import { AnchoredPopover } from '../../components/AnchoredPopover.jsx';
import { GrowingList } from '../../components/GrowingList.jsx';
import { TaskKeyword } from '../../components/TaskKeyword';
import { AvatarStack, StatusIcon } from '../../components/ui';
import { projectColorVar } from '../../lib/colors';
import { fmt } from '../../scheduling/dates';
import { getStatus } from '../../scheduling/metrics';

/** Günün bütün işleri; ızgaraya sığmayanlar da buradadır. */
export function CalendarDayPopover({ day, title, note, spans, view, todayKey, anchor, onOpenTask, onClose }) {
  const root = useRef(null);
  const closeButton = useRef(null);
  const [error, setError] = useState('');
  const attachList = useCallback((node) => { root.current = node?.closest('.cal-day-pop') || null; }, []);
  // Görev penceresi, açan öğe olarak paneli değil günü tanısın diye odak önce güne
  // verilir. Görev açılmazsa panel açık kalır; odak da panele geri döner.
  const open = async (task, button) => {
    setError('');
    anchor?.focus?.({ preventScroll: true });
    const opening = onOpenTask(task);
    const result = opening?.then ? await opening : opening;
    if (result?.ok !== false) {
      onClose();
      return;
    }
    if (!result.cancelled) setError(result.error?.message || 'Görev açılamadı.');
    if ([anchor, document.body].includes(document.activeElement)) (button.isConnected ? button : closeButton.current)?.focus({ preventScroll: true });
  };
  return (
    <AnchoredPopover key={day} anchor={anchor} label={`${title} işleri`} className="cal-day-pop" onClose={onClose}>
      <header><b>{title}</b><span>{spans.length} iş{note && ` · ${note}`}</span><button ref={closeButton} type="button" className="icon-btn" data-tour="pencere.kapat" aria-label="Kapat" onClick={onClose}><Icons.Close size={15} aria-hidden="true" /></button></header>
      {error && <p className="cal-day-error" role="alert">{error}</p>}
      <ul ref={attachList}>
        <GrowingList rootRef={root} items={spans}>{({ task, start, finish }) => (
          <li key={task.id}>
            <button type="button" onClick={(event) => open(task, event.currentTarget)}>
              <StatusIcon id={getStatus(task, todayKey).id} />
              <span>
                <b>{task.task}<span className="sr-only">, {getStatus(task, todayKey).label}</span></b>
                <small><i style={{ background: projectColorVar(task.proje) }} aria-hidden="true" /><span>{task.proje}</span></small>
                {view === 'plan' && start !== finish && <small>{fmt(start)} – {fmt(finish)}</small>}
                {view === 'renkli' && <TaskKeyword task={task} />}
              </span>
              <AvatarStack names={task.sorumlu} personIds={task.assigneeIds} people={task.assigneeAvatarIdentities} max={2} size="sm" />
            </button>
          </li>
        )}</GrowingList>
      </ul>
    </AnchoredPopover>
  );
}
