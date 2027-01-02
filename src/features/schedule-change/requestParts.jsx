'use client';
import { DEFAULT_CALENDAR } from '../../scheduling/calendars/index.js';
import { useTodayKey } from '../../hooks/useTodayKey.js';
import { Icons } from '../../components/icons.jsx';
import { Avatar, StatusIcon, StatusPill } from '../../components/ui.jsx';
import { addDays, diffDays, fmt, parseDate } from '../../scheduling/dates/index.js';
import { useAllTasks } from '../../state/hooks/index.js';
import { requestStatusIcon } from '../notifications/notificationCenterItems.js';
import { requestedTask } from './requestImpact.js';
import { dateTime } from './requestInboxPresentation.js';
import { SCHEDULE_DATE_ROWS, dateDifference } from './scheduleChangePresentation.js';

/** Talebin durumu: simge biçim ve renkle ayırır, metin yalnızca ret kararında renklenir. */
export function RequestStatus({ status, icon = requestStatusIcon(status), label }) {
  return <span className={`with-mark request-status${icon === 'rejected' ? ' is-rejected' : ''}`}><StatusIcon id={icon} />{label}</span>;
}

/** Karar penceresinin ve sayfa içi kararın ortak başlığı: kim, ne istiyor, ne zaman. */
export function RequestHead({ name, sicil, title, titleId, headingRef, sentAt, status = null, children }) {
  return (
    <header className="request-head">
      <Avatar name={name || 'Bilinmeyen'} employeeNo={sicil} lookupPerson={false} size="lg" />
      <div>
        <h2 id={titleId} ref={headingRef} tabIndex={-1}>{title}</h2>
        <p>{[name, sentAt && dateTime(sentAt)].filter(Boolean).join(', ')}</p>
      </div>
      {status}
      {children}
    </header>
  );
}

/** Talebin görevi; basınca olağan yetkili yolla görev penceresi açılır. */
export function RequestTask({ request, disabled, onOpen }) {
  const todayKey = useTodayKey(DEFAULT_CALENDAR.timezone);
  const task = requestedTask(request, useAllTasks());
  const missing = request.taskAvailable === false;
  const title = request.taskTitle || 'Silinen görev';
  const project = [request.projectCode, request.projectName].filter(Boolean).join(' · ');
  return (
    <button type="button" className="request-task" disabled={disabled || missing} onClick={onOpen}>
      <span>
        <span className="sr-only">Görevi aç: </span>
        <b>{title}</b>
        <small>{missing ? 'Görev silinmiş veya proje kapatılmış.' : project}</small>
      </span>
      {task && <StatusPill task={task} referenceDay={parseDate(todayKey)} />}
      {!missing && <Icons.ChevronRight size={15} aria-hidden="true" />}
    </button>
  );
}

/** Görevi açar; hata pencerede ya da sayfada kalır. Açıldıysa `true` döner. */
export async function openRequestTask(onOpenTask, taskId, { setBusy, setError }) {
  setBusy(true);
  setError(null);
  try {
    const result = await onOpenTask(taskId);
    if (result?.ok !== false) return true;
    if (result.cancelled) return false;
    setError(result.error?.message || 'Görev açılamadı.');
  } catch (error) {
    setError(error?.message || 'Görev açılamadı.');
  } finally {
    setBusy(false);
  }
  return false;
}

export function RequestQuote({ label, children, quiet }) {
  if (!children) return quiet ? <p className="request-quote is-quiet">{quiet}</p> : null;
  return <blockquote className="request-quote">{label && <small>{label}</small>}{children}</blockquote>;
}

/** Bugünkü planla önerilen planı aynı ölçekte üst üste gösterir; sayılar alttaki tablodadır. */
export function PlanShift({ current, proposed }) {
  const days = [...Object.values(current), ...Object.values(proposed)].filter(Boolean).map((day) => String(day).slice(0, 10)).sort();
  if (!days.length) return null;
  const first = addDays(days[0], -1);
  const span = diffDays(days.at(-1), first) + 3;
  const at = (day, offset = 0) => ((diffDays(day, first) + offset) / span) * 100;
  return (
    <div className="plan-shift" aria-hidden="true">
      {[['Mevcut', current], ['Önerilen', proposed]].map(([label, plan]) => (
        <div key={label}>
          <span>{label}</span>
          <p>
            {plan.plannedStart && plan.plannedFinish && plan.plannedFinish >= plan.plannedStart && (
              <i style={{ left: `${at(plan.plannedStart)}%`, width: `${at(plan.plannedFinish, 1) - at(plan.plannedStart)}%` }} />
            )}
            {plan.targetFinish && <u style={{ left: `${at(plan.targetFinish, 1)}%` }} />}
          </p>
        </div>
      ))}
    </div>
  );
}

/** Mevcut ve önerilen tarihler. `renderProposed` verilirse önerilen sütunu düzenlenir. */
export function DateComparison({ current, proposed, rows = SCHEDULE_DATE_ROWS, caption, renderProposed }) {
  return (
    <table className={`schedule-compare${renderProposed ? ' is-editable' : ''}`} data-tour="talep.tarih">
      <caption className="sr-only">{caption}</caption>
      <thead>
        <tr>
          <th scope="col"><span className="sr-only">Tarih alanı</span></th>
          <th scope="col">Mevcut</th>
          <th scope="col">Önerilen</th>
          <th scope="col">Fark</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(({ key, label }) => {
          const difference = dateDifference(current[key], proposed[key]);
          return (
            <tr key={key} className={difference === 'aynı' ? 'is-same' : undefined}>
              <th scope="row">{label}</th>
              <td>{fmt(current[key], 'dd MMM yyyy')}</td>
              <td>{renderProposed ? renderProposed(key, label) : <b>{fmt(proposed[key], 'dd MMM yyyy')}</b>}</td>
              <td>{difference}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
