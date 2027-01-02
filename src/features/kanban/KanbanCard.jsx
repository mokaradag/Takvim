'use client';
import { memo } from 'react';
import { Icons } from '../../components/icons';
import { TaskKeyword } from '../../components/TaskKeyword';
import { AvatarStack, PriorityIcon } from '../../components/ui';
import { Tooltip } from '../../components/ui-extras';
import { resolvePriority } from '../../domain/constants/index.js';
import { diffDays, fmt } from '../../scheduling/dates';
import { getStatus } from '../../scheduling/metrics';
import { GanttTaskTip } from '../gantt/GanttTaskTip.jsx';
import { Meter } from '../wbs/WbsRow.jsx';
import { finishOf } from './kanbanBoardPolicy.js';

/** Biten işte gerçekleşen bitiş, açık işte termin yazar; ikisi simgeyle ayrılır. */
function CardDate({ task, todayKey, compact }) {
  if (task.status === 'done') {
    const date = finishOf(task);
    return date ? <span className="k-date" title={task.actualFinish ? 'Gerçekleşen bitiş' : 'Termin'}><Icons.Check size={12} aria-hidden="true" /> {fmt(date)}</span> : <span className="k-date" />;
  }
  if (!task.targetFinish) return <span className="k-date">Termin yok</span>;
  const days = diffDays(task.targetFinish, todayKey);
  const late = days < 0;
  return (
    <span data-tour="kart.termin" className={`k-date${late ? ' late' : ''}`} title={`Termin ${fmt(task.targetFinish, 'dd MMM yyyy')}${late ? `, ${-days} gün geçti` : ''}`}>
      {late ? <Icons.Alert size={12} aria-hidden="true" /> : <Icons.Clock size={12} aria-hidden="true" />} {late ? `${-days} gün${compact ? '' : ' geçti'}` : days === 0 ? 'Bugün' : days <= 7 ? `${days} gün` : fmt(task.targetFinish)}
    </span>
  );
}

const Priority = ({ task }) => {
  const { id, label } = resolvePriority(task.priority);
  return <span className="k-priority" title={`Öncelik: ${label}`}><PriorityIcon id={id} size={12} /><span className="sr-only">Öncelik {label}</span></span>;
};

const ageText = (task, todayKey) => {
  const days = task.actualStart ? diffDays(todayKey, task.actualStart) : null;
  return days == null || days < 0 ? null : days === 0 ? 'bugün başladı' : `${days} gündür`;
};

/**
 * Pano kartı. Olaylar panonundur: kart yalnızca çizer, `data-task-id` ile tanınır.
 *
 * @param {'pano'|'akis'|'renkli'} props.look
 * @param {string} [props.laneId] kulvarın kişisi; tek sorumlusu oysa kart kişiyi yinelemez
 * @param {object[]} [props.blockers] başlamasını tutan öncüller
 * @param {boolean} [props.tabbable] sütunun sekmeyle ulaşılan kartı; ötekiler ok tuşlarıyla gezilir
 */
export const KanbanCard = memo(function KanbanCard({ task, color, look, schedule, blockers, showProject, laneId, todayKey, dragging, flash, tabbable }) {
  const open = task.status !== 'done';
  const running = task.status === 'in_progress';
  const people = task.assigneeIds || [];
  const flow = look === 'akis';
  const age = flow && running ? ageText(task, todayKey) : null;
  const ranked = ['critical', 'high'].includes(resolvePriority(task.priority).id);
  return (
    <li className="k-item" data-tour="kart">
      <Tooltip asChild delay={420} title={task.task} content={<GanttTaskTip todayKey={todayKey} task={task} schedule={schedule} place={[task.proje, task.keyword].filter(Boolean).join(' · ')} />}>
        <div
          className={`k-card is-${look}${dragging ? ' dragging' : ''}${flash ? ' flash' : ''}`}
          data-task-id={task.id}
          draggable
          role="button"
          tabIndex={tabbable ? 0 : -1}
          style={look === 'renkli' ? { '--k-color': color } : undefined}
        >
          <div className="k-title">{flow && open && schedule?.isCritical && <><Icons.Critical size={13} className="tone-amber" aria-hidden="true" /><span className="sr-only">Kritik yolda: </span></>}{task.task}</div>
          {look === 'renkli' && <div className="k-meta"><TaskKeyword task={task} /><span className="k-project">{task.proje}</span></div>}
          {look !== 'renkli' && (showProject || age) && (
            <div className="k-meta">
              {showProject && <><i style={{ background: color }} aria-hidden="true" /><span className="k-project">{task.proje}</span></>}
              {age && <span className="k-age" title="Gerçekleşen başlangıçtan bugüne">{age}</span>}
            </div>
          )}
          {blockers?.length === 0 && <div className="k-wait">Başlama koşulu doğrulanamadı</div>}
          {blockers?.length > 0 && <div className="k-wait"><Icons.Link size={12} className="tone-amber" aria-hidden="true" /><span title={blockers.map((item) => item.task).join(', ')}>{blockers[0].task}</span>{blockers.length > 1 && <small>+{blockers.length - 1}</small>}</div>}
          {laneId && task.assigneeCount > people.length && <div className="k-wait">Sorumlu bilgisinin bir bölümü görünmüyor</div>}
          <div className="k-bottom" data-tour="kart.alt">
            <div className="k-facts">
              {look !== 'renkli' && open && (flow || ranked) && <Priority task={task} />}
              <CardDate task={task} todayKey={todayKey} compact={flow} />
              {look !== 'renkli' && running && <span className="k-progress"><Meter value={task.progress || 0} /></span>}
            </div>
            {!(laneId && people.length === 1 && String(people[0]) === laneId) && <AvatarStack names={task.sorumlu} personIds={people} people={task.assigneeAvatarIdentities} max={flow ? 2 : 3} size="sm" />}
          </div>
        </div>
      </Tooltip>
      <button type="button" className="icon-btn k-menu" data-tour="kart.islem" data-menu tabIndex={-1} aria-label={`${task.task}: işlemler`} aria-haspopup="menu"><Icons.More size={14} aria-hidden="true" /></button>
    </li>
  );
});

/** Geciken iş sayısı; sütun ve kulvar başlığında aynı ölçü. */
export const countLate = (tasks, todayKey) => tasks.reduce((total, task) => total + (getStatus(task, todayKey).id === 'overdue' ? 1 : 0), 0);
