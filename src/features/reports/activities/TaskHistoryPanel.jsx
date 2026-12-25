'use client';
import { useEffect, useId, useState } from 'react';
import { AnchoredPopover } from '../../../components/AnchoredPopover.jsx';
import { Icons } from '../../../components/icons.jsx';
import { TaskTablePagination } from '../../tasks/TaskTablePagination.jsx';
import { ActivityChanges } from './ActivityChanges.jsx';
import { ACTIVITY_KINDS, activityStamp, shiftDay, targetTimeline } from './activityModel.js';
import { useTaskActivities } from './useTaskActivities.js';

const HISTORY_PAGE = 50;
// Sunucu en fazla 366 günlük aralık okur.
const HISTORY_DAYS = 365;

const projectLabel = (item) => (item.projectCode ? `${item.projectCode} · ${item.projectName}` : item.projectName);

/** Bir görevin geçmişi: aynı uca görev kimliğiyle giden ikinci istek. Yetkiyi yine sunucu belirler. */
export function TaskHistoryPanel({ task, anchor, todayKey, onOpenTask, onClose }) {
  const targetTitleId = useId();
  const [page, setPage] = useState(0);
  const [knownTotal, setKnownTotal] = useState(0);
  const { data, loading, loaded, error, refresh } = useTaskActivities({
    taskId: task.taskId, scope: 'visible', period: 'custom', from: shiftDay(todayKey, -HISTORY_DAYS), to: todayKey, pageSize: HISTORY_PAGE, page
  }, true);
  useEffect(() => {
    setPage(0);
    setKnownTotal(0);
  }, [task.taskId]);
  useEffect(() => {
    if (loaded) setKnownTotal(data.total);
  }, [loaded, data.total]);

  const paginated = !loading && !error && data.total > data.items.length;
  const timeline = paginated ? { steps: [], incomplete: false } : targetTimeline(data.items);
  const distinctProjects = new Set(data.items.map((item) => item.projectId || `${item.projectCode}:${item.projectName}`).filter(Boolean));
  const multiProject = distinctProjects.size > 1 || data.items.some((item) => item.projectName && item.projectName !== task.projectName);
  const displayTotal = loading ? knownTotal : data.total;
  const displayPage = loading ? page : data.page;

  const openTaskFromHistory = () => {
    // Görev penceresi kapandığında odağın kalıcı görev satırına dönmesi için önce başlatıcı düğmeye odaklanılır.
    if (anchor?.isConnected && typeof anchor.focus === 'function') anchor.focus({ preventScroll: true });
    onClose();
    onOpenTask(task.taskId);
  };

  return (
    <AnchoredPopover anchor={anchor} label={`${task.taskTitle} geçmişi`} className="task-history" onClose={onClose}>
      <header>
        <div>
          <h3>{task.taskTitle}</h3>
          <p>{multiProject ? 'Birden fazla proje geçmişi' : task.projectName}</p>
        </div>
        <button type="button" className="btn sm" data-autofocus onClick={openTaskFromHistory}>
          <Icons.Maximize size={13} aria-hidden="true" /> Görevi aç
        </button>
        <button type="button" className="btn ghost icon sm" aria-label="Geçmişi kapat" onClick={onClose}><Icons.Close size={14} aria-hidden="true" /></button>
      </header>
      {timeline.steps.length > 0 && (
        <div className="task-history-target">
          <h4 id={targetTitleId}><Icons.Flag size={13} className="tone-amber" aria-hidden="true" /> Terminin değişimi</h4>
          <ol tabIndex={0} aria-labelledby={targetTitleId}>
            {timeline.steps.map((step, index) => <li key={index} className={index === timeline.steps.length - 1 ? 'is-last' : undefined}><b>{step.value}</b><span>{step.note}</span></li>)}
          </ol>
        </div>
      )}
      {paginated && (
        <p className="activity-note">Geçmiş birden fazla sayfaya yayıldığı için terminin değişimi özeti gösterilmiyor.</p>
      )}
      {!paginated && !loading && !error && timeline.incomplete && (
        <p className="activity-note">Ara değişiklikler veya ayrıntıların bir bölümü görünmediği için termin zinciri gösterilmiyor.</p>
      )}
      <ol className="task-history-list" aria-busy={loading}>
        {data.items.map((item) => {
          const { Icon, verb } = ACTIVITY_KINDS[item.kind] || ACTIVITY_KINDS.updated;
          return (
            <li key={item.id}>
              <i className={`activity-kind is-${item.kind}`} aria-hidden="true"><Icon size={12} /></i>
              <div>
                <p>
                  <b>{item.actorName}</b> {verb} <time dateTime={item.occurredAt}>{activityStamp(item.occurredAt)}</time>
                  {multiProject && (item.projectCode || item.projectName) && (
                    <span className="activity-project" title={item.projectName}> · {projectLabel(item)}</span>
                  )}
                </p>
                <ActivityChanges item={item} />
              </div>
            </li>
          );
        })}
      </ol>
      {loading && <p className="activity-note" role="status">Geçmiş yükleniyor…</p>}
      {error && (
        <div className="activity-error-row">
          <p className="activity-note is-error" role="alert">{error}</p>
          <button type="button" className="btn ghost sm" onClick={refresh}><Icons.Refresh size={12} aria-hidden="true" /> Yeniden dene</button>
        </div>
      )}
      {!loading && !error && <p className="activity-note">{data.total ? `Son bir yılda ${data.total} hareket` : 'Son bir yılda görebildiğiniz bir hareket yok.'}</p>}
      <TaskTablePagination page={displayPage} pageCount={Math.max(1, Math.ceil(displayTotal / HISTORY_PAGE))} label="Hareket sayfaları" busy={loading}
        setPage={(update) => setPage(typeof update === 'function' ? update(displayPage) : update)} />
    </AnchoredPopover>
  );
}
