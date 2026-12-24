'use client';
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
  return (
    <AnchoredPopover key={day} anchor={anchor} label={`${title} işleri`} className="cal-day-pop" onClose={onClose}>
      <header><b>{title}</b><span>{spans.length} iş{note && ` · ${note}`}</span><button type="button" className="icon-btn" aria-label="Kapat" onClick={onClose}><Icons.Close size={15} aria-hidden="true" /></button></header>
      <ul>
        <GrowingList items={spans}>{({ task, start, finish }) => (
          <li key={task.id}>
            <button type="button" onClick={() => { onClose(); onOpenTask(task); }}>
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
