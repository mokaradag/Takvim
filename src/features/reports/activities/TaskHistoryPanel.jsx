'use client';
import { useState } from 'react';
import { AnchoredPopover } from '../../../components/AnchoredPopover.jsx';
import { Icons } from '../../../components/icons.jsx';
import { TaskTablePagination } from '../../tasks/TaskTablePagination.jsx';
import { ActivityChanges } from './ActivityChanges.jsx';
import { ACTIVITY_KINDS, activityStamp, shiftDay, targetSteps } from './activityModel.js';
import { useTaskActivities } from './useTaskActivities.js';

const HISTORY_PAGE = 50;
// Sunucu en fazla 366 günlük aralık okur.
const HISTORY_DAYS = 365;

/** Bir görevin geçmişi: aynı uca görev kimliğiyle giden ikinci istek. Yetkiyi yine sunucu belirler. */
export function TaskHistoryPanel({ task, anchor, todayKey, onOpenTask, onClose }) {
  const [page, setPage] = useState(0);
  const { data, loading, error } = useTaskActivities({
    taskId: task.taskId, scope: 'visible', period: 'custom', from: shiftDay(todayKey, -HISTORY_DAYS), to: todayKey, pageSize: HISTORY_PAGE, page
  }, true);
  const steps = data.total > data.items.length ? [] : targetSteps(data.items);
  return (
    <AnchoredPopover anchor={anchor} label={`${task.taskTitle} geçmişi`} className="task-history" onClose={onClose}>
      <header>
        <div>
          <h3>{task.taskTitle}</h3>
          <p>{task.projectName}</p>
        </div>
        <button type="button" className="btn sm" data-autofocus onClick={() => { onClose(); onOpenTask(task.taskId); }}>
          <Icons.Maximize size={13} aria-hidden="true" /> Görevi aç
        </button>
        <button type="button" className="btn ghost icon sm" aria-label="Geçmişi kapat" onClick={onClose}><Icons.Close size={14} aria-hidden="true" /></button>
      </header>
      {steps.length > 0 && (
        <div className="task-history-target">
          <h4><Icons.Flag size={13} className="tone-amber" aria-hidden="true" /> Terminin değişimi</h4>
          <ol>
            {steps.map((step, index) => <li key={index} className={index === steps.length - 1 ? 'is-last' : undefined}><b>{step.value}</b><span>{step.note}</span></li>)}
          </ol>
        </div>
      )}
      <ol className="task-history-list" aria-busy={loading}>
        {data.items.map((item) => {
          const { Icon, verb } = ACTIVITY_KINDS[item.kind];
          return (
            <li key={item.id}>
              <i className={`activity-kind is-${item.kind}`} aria-hidden="true"><Icon size={12} /></i>
              <div>
                <p><b>{item.actorName}</b> {verb} <time dateTime={item.occurredAt}>{activityStamp(item.occurredAt)}</time></p>
                <ActivityChanges item={item} />
              </div>
            </li>
          );
        })}
      </ol>
      {loading && <p className="activity-note" role="status">Geçmiş yükleniyor…</p>}
      {error && <p className="activity-note is-error" role="alert">{error}</p>}
      {!loading && !error && <p className="activity-note">{data.total ? `Son bir yılda ${data.total} hareket` : 'Son bir yılda görebildiğiniz bir hareket yok.'}</p>}
      <TaskTablePagination page={data.page} pageCount={Math.max(1, Math.ceil(data.total / HISTORY_PAGE))} label="Hareket sayfaları"
        setPage={(update) => setPage(typeof update === 'function' ? update(data.page) : update)} />
    </AnchoredPopover>
  );
}
