import { Icons } from '../../components/icons';
import { TaskKeyword } from '../../components/TaskKeyword';
import { AvatarStack, PriorityLabel, StatusPill } from '../../components/ui';
import { projectColorVar } from '../../lib/colors';
import { diffDays, fmt } from '../../scheduling/dates';
import { describeRecurrenceRule } from '../../scheduling/recurrence';
import { TaskDate } from './TaskDate.jsx';
import { taskProgressValue } from './taskDisplayValues.js';

const DateCell = ({ task, field }) => <td className="muted tabular tasks-date-cell"><TaskDate task={task} field={field} /></td>;

/** Görev başlığı; `showProject` proje sütunu yokken projeyi altına yazar. */
function TitleCell({ task, showProject, onOpen }) {
  return (
    <td>
      <div className="row" style={{ gap: 6 }}>
        {task.milestone && <Icons.Diamond size={10} style={{ color: projectColorVar(task.proje) }} />}
        {/* Başlık odaklanabilir bir düğmedir: görev, satıra tıklamadan klavyeyle de açılır. */}
        <button type="button" data-tour="satir.ad" data-tour-open="" className="tasks-open" onClick={(event) => { event.stopPropagation(); onOpen(task); }}>{task.task}</button>
        {/* Seri şablonu kuralı taşır; yinelemeler şablona bağlıdır. */}
        {task.recurrence && (
          <span className="recurrence-badge" title={describeRecurrenceRule(task.recurrence)}>
            <Icons.Clock size={9} /> Seri
          </span>
        )}
        {task.recurrenceParentId && (
          <span className="recurrence-badge" title="Tekrar serisinden üretilmiş yineleme">
            <Icons.Clock size={9} /> Tekrar
          </span>
        )}
      </div>
      {showProject && (
        <small className="tasks-open-project"><i style={{ background: projectColorVar(task.proje) }} aria-hidden="true" />{task.proje}</small>
      )}
    </td>
  );
}

function ProgressCell({ task }) {
  const progress = taskProgressValue(task);
  return (
    <td>
      <div className="row tasks-progress">
        <div className="bar-track">
          <div className="bar-fill" style={{ width: `${progress}%`, background: progress === 100 ? 'var(--status-done)' : projectColorVar(task.proje) }} />
        </div>
        <span className="tabular">{progress}%</span>
      </div>
    </td>
  );
}

function DueCell({ task, today }) {
  const overdue = task.status !== 'done' && task.targetFinish && diffDays(task.targetFinish, today) < 0;
  return <td data-tour="satir.termin" className={`tabular tasks-date-cell${overdue ? ' is-overdue' : ' muted'}`}>{fmt(task.targetFinish)}</td>;
}

/** Liste tablosunun hücreleri; satır, sütunları kişinin sırasıyla buradan çizer. */
export const TASK_CELLS = Object.freeze({
  proje: ({ task }) => (
    <td>
      <div className="tasks-project">
        <i style={{ background: projectColorVar(task.proje) }} aria-hidden="true" />
        <span>{task.proje}</span>
        {task.projectCode && <small>{task.projectCode}</small>}
      </div>
    </td>
  ),
  task: TitleCell,
  keyword: ({ task }) => <td><TaskKeyword task={task} /></td>,
  sorumlu: ({ task }) => <td><AvatarStack names={task.sorumlu || []} personIds={task.assigneeIds} people={task.assigneeAvatarIdentities} max={3} size="sm" /></td>,
  status: ({ task, today }) => <td data-tour="satir.durum"><StatusPill task={task} referenceDay={today} /></td>,
  priority: ({ task }) => <td><PriorityLabel value={task.priority} /></td>,
  progress: ProgressCell,
  plannedStart: ({ task }) => <DateCell task={task} field="plannedStart" />,
  plannedFinish: ({ task }) => <DateCell task={task} field="plannedFinish" />,
  targetFinish: DueCell
});
