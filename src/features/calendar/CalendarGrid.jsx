'use client';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { StatusIcon } from '../../components/ui';
import { Tooltip } from '../../components/ui-extras';
import { projectColorVar } from '../../lib/colors';
import { holidayFor } from '../../scheduling/calendars';
import { TR_DAYS, addDays, fmtISO, isWeekend } from '../../scheduling/dates';
import { getStatus } from '../../scheduling/metrics';
import { GanttTaskTip } from '../gantt/GanttTaskTip.jsx';
import { layoutWeek } from './calendarLayout.js';

// Tarayıcı yerleşimi yokken (ilk çizim) kullanılan şerit sayısı.
const FALLBACK_LANES = 3;

export const dayTitle = (value) => value.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric', weekday: 'long' });

/** Gün kutusuna sığan şerit sayısı; şerit ölçülerinin sahibi calendar.css'tir. */
function useLaneCount(ref, weeks, large) {
  const [lanes, setLanes] = useState(FALLBACK_LANES);
  useLayoutEffect(() => {
    const row = ref.current?.querySelector('.cal-week');
    if (!row) return undefined;
    const measure = () => {
      const style = getComputedStyle(row);
      const size = (name) => parseFloat(style.getPropertyValue(name)) || 0;
      const step = size('--cal-step');
      if (step && row.clientHeight) setLanes(Math.max(1, Math.floor((row.clientHeight - size('--cal-top') - size('--cal-foot')) / step)));
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(row);
    return () => observer?.disconnect();
  }, [ref, weeks, large]);
  return lanes;
}

function DayCell({ date, month, todayKey, total, hidden, stop }) {
  const key = fmtISO(date);
  const holiday = holidayFor(date);
  const tone = [date.getMonth() !== month && 'other', key === todayKey && 'today', isWeekend(date) && 'weekend', holiday && 'holiday', total && 'has-tasks'].filter(Boolean).join(' ');
  const content = (
    <>
      <span className="dnum">{date.getDate()}</span>
      {holiday && <span className="cal-holiday" title={holiday.name}>{holiday.name}</span>}
      {hidden > 0 && <span className="cal-more">+{hidden}</span>}
    </>
  );
  return (
    <div className={`cal-cell ${tone}`} data-day={key}>
      {total
        ? <button type="button" className="cal-day" data-tour="takvim.gun" data-tour-key={key === todayKey ? 'bugun' : undefined} data-stop={key} tabIndex={stop === key ? 0 : -1} aria-haspopup="dialog" aria-label={`${dayTitle(date)}${holiday ? `, ${holiday.name}` : ''}: ${total} iş`}>{content}</button>
        : <span className="cal-day">{content}</span>}
    </div>
  );
}

function Segment({ segment, week, view, schedule, todayKey, stop }) {
  const { task, from, to, lane, before, after } = segment;
  const status = getStatus(task, todayKey);
  const id = `${week}|${task.id}`;
  const days = from === to ? dayTitle(addDays(week, from)) : `${dayTitle(addDays(week, from))} – ${dayTitle(addDays(week, to))}`;
  return (
    <Tooltip asChild delay={420} title={task.task} content={<GanttTaskTip todayKey={todayKey} task={task} schedule={schedule} place={[task.proje, task.keyword].filter(Boolean).join(' · ')} />}>
      <button
        type="button"
        className={`cal-item is-${view} is-${status.id}${before ? ' is-before' : ''}${after ? ' is-after' : ''}`}
        data-tour="takvim.is"
        data-stop={id}
        data-first-day={fmtISO(addDays(week, from))}
        data-task-id={task.id}
        tabIndex={stop === id ? 0 : -1}
        aria-label={`${task.task}, ${status.label}, ${task.proje}, ${days}`}
        style={{ '--from': from, '--days': to - from + 1, '--lane': lane, '--ev-color': projectColorVar(task.proje) }}
      >
        {view === 'termin' && <StatusIcon id={status.id} size={13} />}
        {view === 'plan' && <i aria-hidden="true" />}
        <span>{view === 'renkli' && task.keyword ? `${task.keyword} · ${task.task}` : task.task}</span>
      </button>
    </Tooltip>
  );
}

/**
 * Ay ızgarası. Hafta satırları eşit boydadır, işler satırın üstüne yerleşir;
 * satır boyu içindeki işe göre değişmez.
 *
 * @param {(day: string, anchor: HTMLElement) => void} props.onOpenDay
 */
export function CalendarGrid({ month, weeks, spans, view, large, schedules, todayKey, onOpenTask, onOpenDay }) {
  const ref = useRef(null);
  const [stop, setStop] = useState(null);
  const lanes = useLaneCount(ref, weeks, large);
  const focused = useRef(null);
  const rows = useMemo(() => weeks.map((week) => ({ week, ...layoutWeek(spans, week, lanes) })), [weeks, spans, lanes]);
  // Izgaranın tek sekme durağı vardır; yukarı ve aşağı oklar günler ve işler arasında gezer.
  const stops = rows.flatMap(({ week, segments, total }) => [
    ...total.flatMap((count, day) => (count ? [fmtISO(addDays(week, day))] : [])),
    ...segments.map(({ task }) => `${week}|${task.id}`)
  ]);
  const current = stops.includes(stop) ? stop : stops[0];

  useLayoutEffect(() => {
    const previous = focused.current;
    if (!previous || previous.isConnected || document.activeElement !== document.body) return;
    focused.current = null;
    const candidates = [...ref.current.querySelectorAll('[data-stop]')];
    const replacement = candidates.find((item) => item.dataset.stop === previous.dataset.firstDay)
      || candidates.find((item) => item.tabIndex === 0);
    // Son iş de kalktıysa ızgaranın kaydırılan alanı odağı tutar; oklar ay değiştirmeyi sürdürür.
    (replacement || ref.current.closest('.calendar-scroll'))?.focus({ preventScroll: true });
  }, [rows]);

  const openAt = (event) => {
    const item = event.target.closest('[data-task-id]');
    if (item) {
      onOpenTask(spans.find((span) => String(span.task.id) === item.dataset.taskId).task);
      return;
    }
    const button = event.target.closest('[data-day]')?.querySelector('button');
    if (button) onOpenDay(button.dataset.stop, button);
  };
  const walk = (event) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const list = [...ref.current.querySelectorAll('[data-stop]')];
    const next = list[list.indexOf(event.target) + (event.key === 'ArrowDown' ? 1 : -1)];
    if (!next || !list.includes(event.target)) return;
    event.preventDefault();
    next.focus();
  };

  return (
    <div ref={ref} data-tour="takvim.izgara" className={`cal${large ? ' cal-lg' : ''}`} onClick={openAt} onKeyDown={walk} onBlur={(event) => { if (event.relatedTarget) focused.current = null; }} onFocus={(event) => { focused.current = event.target; if (event.target.dataset?.stop) setStop(event.target.dataset.stop); }}>
      <div className="cal-head">
        {TR_DAYS.map((day) => <div className="dow" key={day}>{day}</div>)}
      </div>
      {rows.map(({ week, segments, total, hidden }) => (
        <div key={week} className="cal-week">
          {total.map((count, day) => {
            const date = addDays(week, day);
            return <DayCell key={day} date={date} month={month} todayKey={todayKey} total={count} hidden={hidden[day]} stop={current} />;
          })}
          {segments.map((segment) => <Segment key={segment.task.id} segment={segment} week={week} view={view} schedule={schedules?.[segment.task.id]} todayKey={todayKey} stop={current} />)}
        </div>
      ))}
    </div>
  );
}
