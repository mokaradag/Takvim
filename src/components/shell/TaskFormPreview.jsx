import { PlanDetailsToggle } from '../../features/task-detail/taskFields.jsx';
import { fmt } from '../../scheduling/dates';
import { Icons } from '../icons';
import { Avatar, PriorityIcon, StatusIcon } from '../ui';

/** Yeni görev penceresinin küçük örneği; yazılan başlığı ve seçilen görünümü gösterir. */
export function TaskFormPreview({ title, detailed, preview, theme }) {
  const person = preview?.sorumlu?.[0];
  const start = preview ? fmt(preview.plannedStart, 'dd MMM yyyy') : '—';
  const finish = preview ? fmt(preview.targetFinish, 'dd MMM yyyy') : '—';
  const rows = [
    ['Termin', <><Icons.Calendar size={14} />{finish}</>],
    ['Sorumlular', <>{person && <Avatar name={person} size="sm" />}{person || '—'}</>],
    ['Öncelik', <><PriorityIcon id="medium" size={13} />Orta</>]
  ];
  const plan = [
    ['Durum', <><StatusIcon id="todo" size={14} />Yapılacak</>],
    ['Plan', <><Icons.Gantt size={14} />{start} – {finish}</>],
    ['İş paketi', <><Icons.Hierarchy size={14} />İş paketi seçin</>],
    ['Tekrar', <><Icons.Refresh size={14} />Tekrar yok</>],
    ['İlişkiler', <><Icons.Link size={14} />Öncül yok</>]
  ];
  const line = ([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>;
  return (
    <div className={`stage-preview theme-${theme} stage-task-preview`} aria-hidden="true" inert="">
      <b className={title ? undefined : 'is-empty'}>{title || 'Yapılacak işi yazın'}</b>
      <dl>{rows.map(line)}</dl>
      <PlanDetailsToggle open={detailed} summary={`${start} – ${finish}`} />
      {detailed && <dl className="composer-plan-fields">{plan.map(line)}</dl>}
    </div>
  );
}
