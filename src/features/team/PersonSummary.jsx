'use client';
import { useId, useMemo } from 'react';
import { Icons } from '../../components/icons';
import { Avatar, PriorityIcon, PriorityLabel, StatusIcon } from '../../components/ui';
import { PRIORITIES, resolvePriority } from '../../domain/constants/index.js';
import { organizationValue } from '../../domain/organization/organizationHierarchy.js';
import { isWorkingDay } from '../../scheduling/calendars/index.js';
import { addDays, diffDays, fmt, fmtAxisDate } from '../../scheduling/dates/index.js';
import { getStatus } from '../../scheduling/metrics/index.js';
import { clipToFrame, taskSpan } from '../dashboard/horizon.js';
import { TaskMark, useHome } from '../dashboard/widgets/parts.jsx';
import { AssignSelect } from './AssignSelect.jsx';
import { dueTone } from './upcomingTaskPolicy.js';

const CHART_DAYS = 28;

const dueOn = (row, date) => row.open.filter((task) => task.targetFinish && diffDays(task.targetFinish, date) === 0);

/** Önümüzdeki dört haftanın iş günleri: sütun o günkü açık iş, nokta teslimdir. */
function DailyLoad({ row, frame }) {
  const last = Math.min(frame.days, frame.today + CHART_DAYS);
  const days = Array.from({ length: last - frame.today }, (_, index) => frame.today + index)
    .map((day) => ({ day, date: addDays(frame.start, day), items: row.daily[day] }))
    .map((entry) => ({ ...entry, due: dueOn(row, entry.date) }))
    .filter((entry) => isWorkingDay(entry.date) || entry.items.length || entry.due.length);
  const peak = Math.max(4, ...days.map((entry) => entry.items.length));
  return (
    <div className="team-days" role="group" aria-label="Gün gün açık iş">
      {days.map(({ day, date, items, due }) => (
        <TaskMark
          key={+date} tabIndex={items.length || due.length ? 0 : -1}
          className={day === frame.today ? 'is-today' : ''}
          title={`${fmt(date)}: ${items.length} açık iş`}
          items={[...new Set([...items, ...due])]}
          find={(team) => { const next = team.row(row.person.id); return next && [...new Set([...(next.daily[diffDays(date, team.frame.start)] || []), ...dueOn(next, date)])]; }}
          label={`${fmt(date)}: ${items.length} açık iş, ${due.length} teslim`}
          summary={due.length ? <p>{due.length} teslim bu güne düşüyor.</p> : undefined}
          buttonStyle={{ '--share': items.length / peak }}
        >
          <i data-load={Math.min(5, items.length)} />
          <small className={due.length ? 'is-due' : undefined} />
          {date.getDay() === 1 && <span>{fmtAxisDate(date)}</span>}
        </TaskMark>
      ))}
    </div>
  );
}

/** Kişinin işini sekiz haftanın içinde gösteren ince şerit. */
function PlanTrack({ task, frame }) {
  const span = taskSpan(task, frame);
  const at = (day) => `${clipToFrame(0, day, frame).width}%`;
  const bar = span.from == null ? null : clipToFrame(span.from, span.to, frame);
  return (
    <span className="team-track" aria-hidden="true">
      {bar && bar.width > 0 && !task.milestone && !task.isMilestone && <i className={span.lateDays ? 'is-late' : undefined} style={{ left: `${bar.left}%`, width: `${bar.width}%` }} />}
      {(task.milestone || task.isMilestone) && span.to != null && span.to > 0 && span.to <= frame.days && <i className="is-milestone" style={{ left: at(span.to) }} />}
      {span.due != null && span.due > 0 && span.due <= frame.days && <i className={`is-due${span.lateDays ? ' is-late' : ''}`} style={{ left: at(span.due) }} />}
    </span>
  );
}

/**
 * Kişinin kimliği, yükü ve açık işleri. Yük haritasının yanında, kişi masasının
 * sağında ve dar ekranda pencerenin içinde aynı içerik kullanılır. Tamamlanan
 * işler sayılır ama listelenmez: liste kişinin bugün ne yapacağını anlatır.
 */
export function PersonSummary({ row, frame, wide = false, titleId, closeRef, onClose, onOpenTask, quickAssign }) {
  const { today } = useHome();
  const fallbackId = useId();
  const { person, open } = row;
  const organization = [
    organizationValue(person, 'directorate'),
    organizationValue(person, 'department'),
    organizationValue(person, 'unit') || person.team
  ].filter(Boolean);
  const identity = [
    ['Sicil', person.employeeNo || person.id],
    ['Kullanıcı', person.username],
    ['Sektör', organizationValue(person, 'sector')]
  ].filter(([, value]) => value);
  const priorities = useMemo(() => Object.values(PRIORITIES)
    .map((priority) => ({ ...priority, count: open.filter((task) => resolvePriority(task.priority).id === priority.id).length }))
    .filter((priority) => priority.count)
    .sort((left, right) => left.order - right.order), [open]);

  return (
    <article className={`team-person${wide ? ' is-wide' : ''}`} aria-labelledby={titleId || fallbackId}>
      <header>
        <Avatar name={person.name} person={person} size="xl" />
        <div>
          <h2 id={titleId || fallbackId}>{person.name}</h2>
          <p>{person.role || 'Unvan tanımlı değil'}</p>
          {organization.length > 0 && <p className="team-person-org">{organization.join(' › ')}</p>}
        </div>
        {onClose && (
          <button ref={closeRef} type="button" className="icon-btn" onClick={onClose} aria-label="Kapat"><Icons.Close size={15} /></button>
        )}
      </header>

      <dl className="team-person-numbers">
        <div><dd>{open.length}</dd><dt>Açık</dt></div>
        <div className={row.late.length ? 'is-late' : undefined}><dd>{row.late.length}</dd><dt>Geciken</dt></div>
        <div><dd>{row.active.length}</dd><dt>Devam eden</dt></div>
        <div><dd>{row.done}</dd><dt>Tamamlanan</dt></div>
        <div><dd>{row.total}</dd><dt>Toplam</dt></div>
      </dl>

      {open.length > 0 && <DailyLoad row={row} frame={frame} />}
      {row.clashes.length > 0 && (
        <p className="team-clash-note">
          <Icons.Alert size={14} aria-hidden="true" />
          {row.clashes.slice(0, 4).map(({ date, items }) => `${fmtAxisDate(date)} günü ${items.length} teslim`).join(', ')}
          {row.clashes.length > 4 && ` ve ${row.clashes.length - 4} gün daha`}
        </p>
      )}

      <div className="team-person-list">
        <h3>Yakın görevler{priorities.map((priority) => (
          <span key={priority.id}><PriorityIcon id={priority.id} size={12} />{priority.label} {priority.count}</span>
        ))}</h3>
        {!open.length && <p className="widget-empty"><Icons.Check size={16} aria-hidden="true" />Açık görev yok.</p>}
        <ul>
          {open.map((task) => {
            const due = dueTone(task, today);
            return (
              <li key={task.id} className={quickAssign.canAssign(task) ? 'can-assign' : undefined}>
                <button type="button" className="team-task" onClick={() => onOpenTask(task)}>
                  <StatusIcon id={getStatus(task, today).id} />
                  <span>
                    <b>{task.task}</b>
                    <small>{task.proje || 'Proje yok'}<PriorityLabel value={task.priority} />{task.progress > 0 && <span>%{task.progress}</span>}</small>
                  </span>
                  {wide && <PlanTrack task={task} frame={frame} />}
                  <em className={due.tone.id === 'overdue' && due.days < 0 ? 'is-late' : undefined}>
                    {due.text}
                    <small>{due.due ? fmt(due.due, 'dd MMM yyyy') : '—'}</small>
                  </em>
                </button>
                <AssignSelect task={task} fromId={person.id} quickAssign={quickAssign} />
              </li>
            );
          })}
        </ul>
      </div>

      <dl className="team-person-identity">
        {identity.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
    </article>
  );
}
