'use client';
import { useMemo, useState } from 'react';
import { useAppState } from '../../state/AppStateProvider';
import { useAllProjects, useCalendars } from '../../state/hooks';
import { Icons } from '../../components/icons';
import { Avatar, StatusIcon } from '../../components/ui';
import { projectColorVar } from '../../lib/colors';
import { diffDays, fmt, fmtAxisDate } from '../../scheduling/dates';
import { getStatus } from '../../scheduling/metrics';
import {
  clipToFrame, dailyLoad, dueGroups, horizonDate, horizonFrame, personRows, projectRows, sortByDue, taskSpan
} from './horizon.js';

const ROW_LIMIT = { mine: 10, team: 8, projects: 8 };
const PREVIEW_LIMIT = 6;
const pct = (value) => `${value}%`;

function dueText(task, span) {
  if (!task.targetFinish) return 'Termin yok';
  return span.lateDays ? `${span.lateDays} gün gecikti` : `Termin ${fmt(task.targetFinish)}`;
}

function Overdue({ span, frame, label = true }) {
  if (!span.lateDays) return null;
  const line = clipToFrame(span.due, frame.today + 0.5, frame);
  return (
    <>
      <span className="horizon-late" style={{ left: pct(line.left), width: pct(line.width) }} />
      {label && <span className="horizon-late-text" style={{ left: pct(((frame.today + 0.5) / frame.days) * 100) }}>{span.lateDays} gün gecikti</span>}
    </>
  );
}

function TaskTrack({ task, frame }) {
  const span = taskSpan(task, frame);
  const bar = span.from == null ? null : clipToFrame(span.from, span.to, frame);
  const outside = bar && !bar.width;
  const done = span.from == null ? null : clipToFrame(span.from, span.from + ((span.to - span.from) * span.progress) / 100, frame);
  const milestone = task.milestone && bar?.width > 0;
  return (
    <div className="horizon-track" aria-hidden="true">
      {milestone && (
        <span className={`horizon-milestone${task.status === 'done' ? ' is-done' : ''}`} style={{ left: pct(bar.left + bar.width / 2) }} />
      )}
      {bar?.width > 0 && !milestone && (
        <span className={`horizon-bar${span.lateDays ? ' is-late' : ''}`} style={{ left: pct(bar.left), width: pct(bar.width) }}>
          {done.width > 0 && <i style={{ width: pct((done.width / bar.width) * 100) }} />}
        </span>
      )}
      {/* Planı şeridin dışında kalan görev kaybolmaz; hangi yönde olduğu yazılır. */}
      {outside && !span.lateDays && (span.from >= frame.days
        ? <span className="horizon-outside is-after">{fmtAxisDate(task.plannedStart)} →</span>
        : <span className="horizon-outside">← {fmtAxisDate(task.plannedFinish)}</span>)}
      {!bar && span.due > frame.days && (
        <span className="horizon-outside is-after">Termin {fmtAxisDate(task.targetFinish)} →</span>
      )}
      {span.due != null && span.due > 0 && span.due <= frame.days && (
        <span className={`horizon-due${span.lateDays ? ' is-late' : ''}`} style={{ left: pct((span.due / frame.days) * 100) }} />
      )}
      <Overdue span={span} frame={frame} />
    </div>
  );
}

function TaskRow({ task, frame, today, onOpenTask, nested = false }) {
  const span = taskSpan(task, frame);
  return (
    <li className={`horizon-row${nested ? ' is-nested' : ''}`}>
      <button type="button" className="horizon-name" onClick={() => onOpenTask(task)}>
        <StatusIcon id={getStatus(task, today).id} size={13} />
        <span className="horizon-label"><b>{task.task}</b><small><span className="sr-only">{dueText(task, span)}, </span>{task.proje}</small></span>
      </button>
      <TaskTrack task={task} frame={frame} />
    </li>
  );
}

function LoadTrack({ load, frame, scale }) {
  return (
    <div className="horizon-track horizon-load" aria-hidden="true">
      {load.map((count, day) => (count > 0 ? (
        <i
          key={day}
          style={{ left: pct((day / frame.days) * 100), width: pct(100 / frame.days), height: pct((count / scale) * 100) }}
          title={`${fmtAxisDate(horizonDate(frame, day))}: ${count} açık iş`}
        />
      ) : null))}
    </div>
  );
}

function ProjectTrack({ row, frame, onOpenTask }) {
  const span = row.start && row.finish ? taskSpan({ plannedStart: row.start, plannedFinish: row.finish }, frame) : null;
  const bar = span?.from == null ? null : clipToFrame(span.from, span.to, frame);
  const oldest = sortByDue(row.tasks)[0];
  const slots = new Map();
  const markers = row.milestones.flatMap((task) => {
    const date = task.plannedStart || task.plannedFinish;
    const at = diffDays(date, frame.start) + 0.5;
    if (at < 0 || at >= frame.days) return [];
    const slot = slots.get(at) || 0;
    slots.set(at, slot + 1);
    return [{ task, date, at, slot }];
  });
  const lanes = Math.max(1, ...slots.values());
  return (
    <div className="horizon-track" style={{ minHeight: lanes * 26 }}>
      {bar?.width > 0 && <span className="horizon-bar is-wide" aria-hidden="true" style={{ left: pct(bar.left), width: pct(bar.width) }} />}
      {row.overdue > 0 && <Overdue span={taskSpan(oldest, frame)} frame={frame} label={false} />}
      {markers.map(({ task, date, at, slot }) => (
          <button
            key={task.id}
            type="button"
            className="horizon-milestone"
            style={{ left: pct((at / frame.days) * 100), top: pct(((slot + 0.5) / slots.get(at)) * 100) }}
            title={`${task.task} · ${fmt(date)}`}
            aria-label={`Kilometre taşı: ${task.task}, ${fmt(date)}`}
            onClick={() => onOpenTask(task)}
          />
      ))}
    </div>
  );
}

/** Kişi ya da proje satırı; açıldığında açık işleri tek tek gösterir. */
function GroupRow({ row, icon, note, track, frame, today, onOpenTask }) {
  const [open, setOpen] = useState(false);
  return (
    <li>
      <div className="horizon-row is-group">
        <button type="button" className="horizon-name" disabled={!row.tasks.length} aria-expanded={open && row.tasks.length > 0} onClick={() => setOpen((value) => !value)}>
          <Icons.ChevronRight size={13} aria-hidden="true" />
          {icon}
          <span className="horizon-label"><b>{row.name}</b><small className={row.overdue ? 'is-late' : ''}>{row.tasks.length ? note : 'Açık iş yok'}</small></span>
        </button>
        {track}
      </div>
      {open && row.tasks.length > 0 && (
        <ul>
          {sortByDue(row.tasks).map((task) => (
            <TaskRow key={task.id} task={task} frame={frame} today={today} onOpenTask={onOpenTask} nested />
          ))}
        </ul>
      )}
    </li>
  );
}

const EMPTY_TEXT = {
  mine: 'Açık işiniz yok.',
  team: 'Ekibinizde açık iş yok.',
  projects: 'Gösterilecek proje yok.'
};

/**
 * Ana sayfanın zaman şeridi: işlerim, ekibim ya da projeler.
 *
 * Şerit bakmak içindir; tarihler Gantt'ta düzenlenir. Satırdaki her görev kendi
 * kaydını açar. `preview` karşılama akışındaki kısa, düğmesiz örnektir;
 * `visibleRows` şeridin durduğu yere sığan satır sayısıdır.
 */
export function Horizon({ focus, tasks, people, teamIds, today, onOpenTask, onShowAll, preview = false, visibleRows }) {
  const [expanded, setExpanded] = useState(false);
  const { unloadedTasks } = useAppState();
  const frame = useMemo(() => horizonFrame(today), [today]);
  const rows = useMemo(() => {
    if (focus === 'team') return personRows(tasks, people, today, teamIds);
    if (focus === 'projects') return projectRows(tasks, today, unloadedTasks);
    return tasks.filter((task) => task.status !== 'done');
  }, [focus, people, tasks, teamIds, today, unloadedTasks]);
  const projects = useAllProjects();
  const calendars = useCalendars();
  const defaultLimit = preview ? PREVIEW_LIMIT : (visibleRows ?? ROW_LIMIT[focus]);
  const limit = expanded ? rows.length : defaultLimit;
  const loads = useMemo(() => focus === 'team'
    ? rows.slice(0, limit).map((row) => dailyLoad(row.tasks, frame, projects, calendars)) : [],
  [focus, rows, limit, frame, projects, calendars]);
  const scale = loads.reduce((peak, load) => Math.max(peak, ...load), 4);
  const hiddenCount = Math.max(0, rows.length - limit);
  const rowProps = { frame, today, onOpenTask };

  return (
    <section className={`horizon is-${focus}`} aria-label="Zaman şeridi">
      <div className="horizon-head" aria-hidden="true">
        <span>{{ mine: 'Görev', team: 'Kişi', projects: 'Proje' }[focus]}</span>
        <div className="horizon-track">
          {frame.weeks.map((week) => (
            <span key={week.offset} className={week.current ? 'is-current' : ''} style={{ left: pct((week.offset / frame.days) * 100), width: pct(700 / frame.days) }}>{week.label}</span>
          ))}
        </div>
      </div>
      <div className="horizon-body">
        {!rows.length && <p className="empty">{EMPTY_TEXT[focus]}</p>}
        {rows.length > 0 && <div className="horizon-grid" aria-hidden="true">
          <div className="horizon-track">
            {frame.weeks.map((week) => <i key={week.offset} style={{ left: pct((week.offset / frame.days) * 100) }} />)}
            <b style={{ left: pct(((frame.today + 0.5) / frame.days) * 100) }} />
          </div>
        </div>}
        {focus === 'mine' && dueGroups(tasks, today, limit).map((group) => (
          <div key={group.id} className="horizon-group">
            <h3 className={group.id === 'overdue' ? 'is-late' : ''}>{group.label}</h3>
            <ul>{group.tasks.map((task) => <TaskRow key={task.id} task={task} {...rowProps} />)}</ul>
          </div>
        ))}
        {focus !== 'mine' && (
          <ul>
            {rows.slice(0, limit).map((row, index) => (focus === 'team' ? (
              <GroupRow
                key={row.id}
                row={row}
                icon={<Avatar name={row.name} person={row.person} size="sm" />}
                note={row.overdue ? `${row.tasks.length} iş, ${row.overdue} geciken` : `${row.tasks.length} iş`}
                track={<LoadTrack load={loads[index]} scale={scale} frame={frame} />}
                {...rowProps}
              />
            ) : (
              <GroupRow
                key={row.id}
                row={row}
                icon={<i className="horizon-project" style={{ background: projectColorVar(row.name) }} aria-hidden="true" />}
                note={row.overdue ? `${row.overdue} geciken` : `${row.done}/${row.total}${row.partial ? " (kısmi)" : ""}`}
                track={<ProjectTrack row={row} frame={frame} onOpenTask={onOpenTask} />}
                {...rowProps}
              />
            )))}
          </ul>
        )}
      </div>
      {!preview && <footer className="horizon-foot">
        <div className="horizon-legend" aria-hidden="true">
          {focus === 'team'
            ? <span><i className="is-load" />Aynı gün taşınan iş</span>
            : <span><i className="is-bar" />{focus === 'mine' ? 'Plan ve ilerleme' : 'Proje süresi'}</span>}
          {focus === 'mine' && <span><i className="is-due" />Termin</span>}
          {focus !== 'team' && <span><i className="is-milestone" />Kilometre taşı</span>}
          <span><i className="is-today" />Bugün</span>
        </div>
        {(rows.length > defaultLimit) && (
          <button type="button" className="widget-more" onClick={() => setExpanded((value) => !value)}>
            {expanded ? 'Daha az göster' : `${hiddenCount} satır daha`}
          </button>
        )}
        <button type="button" className="widget-more" onClick={onShowAll}>
          {{ mine: 'Listede aç', team: 'Ekip sayfası', projects: 'Projeler sayfası' }[focus]} <Icons.ArrowRight size={12} aria-hidden="true" />
        </button>
      </footer>}
    </section>
  );
}
