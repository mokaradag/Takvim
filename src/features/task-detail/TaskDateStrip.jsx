'use client';
import { PopoversSuspended } from '../../hooks/useModalFocusTrap.js';
import { useContext, useLayoutEffect, useRef, useState } from 'react';
import { DEFAULT_CALENDAR } from '../../scheduling/calendars/index.js';
import { useTodayKey } from '../../hooks/useTodayKey.js';
import { diffDays, fmt, fmtAxisDate } from '../../scheduling/dates/index.js';
import { dateRange } from '../gantt/ganttFigures.js';
import { movePlan, stripFrame, stripPlace, stripTicks } from './taskDateStrip.js';

const pct = (value) => `${value}%`;

/** `text`: çubuğun anlattığı tarihler; ekran okuyucu çizimin yerine bunu okur. */
function Row({ label, text, children }) {
  return <div className="date-strip-row"><span>{label}{text && <span className="sr-only"> {text}</span>}</span>{children}</div>;
}

/** Plan satırı: kilometre taşında karo, işte uçlarından da tutulan çubuk. `handle` yoksa salt okunurdur. */
function PlanMarks({ plan: { milestone, plannedStart: start, plannedFinish: finish }, at, bar, handle }) {
  if (!handle && (start || finish) && (milestone || (start && finish))) {
    return milestone
      ? <i className="date-strip-tile is-plan" style={{ left: at(start || finish, 0.5) }} aria-hidden="true" />
      : <i className="date-strip-bar is-plan" style={bar(start, finish)} aria-hidden="true" />;
  }
  if (milestone && (start || finish)) {
    const day = start || finish;
    return (
      <button
        type="button"
        className="date-strip-tile is-plan"
        style={{ left: at(day, 0.5) }}
        aria-label={`Kilometre taşı ${fmt(day)}. Ok tuşlarıyla bir gün kaydırın.`}
        title={fmt(day)}
        {...handle('whole')}
      />
    );
  }
  if (!start || !finish) return <em>{start || finish ? 'Plan tarihi eksik' : 'Plan tarihi yok'}</em>;
  return (
    <>
      <button
        type="button"
        className="date-strip-bar is-plan"
        style={bar(start, finish)}
        aria-label={`Plan ${fmt(start)} – ${fmt(finish)}. Ok tuşlarıyla bir gün kaydırın.`}
        title={`${fmt(start)} – ${fmt(finish)}`}
        {...handle('whole')}
      />
      <button type="button" className="date-strip-end" style={{ left: at(start) }} aria-label={`Planlanan başlangıcı kaydır, ${fmt(start)}`} title={fmt(start)} {...handle('start')} />
      <button type="button" className="date-strip-end is-finish" style={{ left: at(finish, 1) }} aria-label={`Planlanan bitişi kaydır, ${fmt(finish)}`} title={fmt(finish)} {...handle('finish')} />
    </>
  );
}

/**
 * Görevin baz plan, plan ve gerçekleşen tarihleri tek ölçekte; bugün kesikli,
 * termin noktalı çizgidir. Kilometre taşı üç satırda da aynı boydaki karodur.
 *
 * Planı sürüklemek ya da ok tuşlarıyla kaydırmak yalnızca planlanan tarihleri
 * değiştirir. Sürükleme bitene kadar taslağa yazılmaz. `ticks`: dar yerde yazılacak en çok tarih.
 */
export function TaskDateStrip({ task, calendar = DEFAULT_CALENDAR, timezone = calendar.timezone, baseline = null, referenceDay, ticks, onChange = null }) {
  const [preview, setPreview] = useState(null);
  const [message, setMessage] = useState('');
  const cancelDrag = useRef(null);
  const suspended = useContext(PopoversSuspended);
  const enabled = !suspended && Boolean(onChange);
  useLayoutEffect(() => () => cancelDrag.current?.(), [enabled, task.id, task.version]);
  const area = useRef(null);
  const frameRef = useRef(null);
  const currentDay = useTodayKey(timezone);
  const todayIso = referenceDay || currentDay;
  const milestone = Boolean(task.milestone || task.isMilestone);
  const plan = { plannedStart: task.plannedStart, plannedFinish: task.plannedFinish, ...preview, milestone };
  if (!preview) {
    frameRef.current = stripFrame([
      plan.plannedStart, plan.plannedFinish, task.targetFinish, task.actualStart, task.actualFinish,
      baseline?.plannedStart, baseline?.plannedFinish, todayIso
    ], frameRef.current);
  }
  const frame = frameRef.current;
  const at = (value, dayPart) => pct(stripPlace(frame, value, dayPart));
  const bar = (from, to) => ({ left: at(from), width: pct(Math.max(1, stripPlace(frame, to, 1) - stripPlace(frame, from))) });
  const late = task.status !== 'done' && task.targetFinish && diffDays(task.targetFinish, todayIso) < 0;
  const actualText = task.actualFinish
    ? task.actualStart ? dateRange(task.actualStart, task.actualFinish) : `${fmt(task.actualFinish)} bitti`
    : task.actualStart && task.status !== 'done' ? `${fmt(task.actualStart)} başladı, sürüyor` : null;
  const actualEnd = task.actualFinish || (task.status !== 'done' && task.actualStart && (task.actualStart > todayIso ? task.actualStart : todayIso));

  const handle = enabled && ((part) => ({
    onPointerDown: (event) => {
      if (event.button) return;
      event.preventDefault();
      cancelDrag.current?.();
      const target = event.currentTarget;
      const from = event.clientX;
      const width = area.current.getBoundingClientRect().width;
      let patch = null;
      let moved = 0;
      target.focus();
      target.setPointerCapture(event.pointerId);
      const move = (point) => {
        const days = Math.round(((point.clientX - from) / width) * frame.days);
        if (days === moved) return;
        moved = days;
        patch = days ? movePlan({ ...task, milestone }, part, days, calendar) : null;
        setPreview(patch || {});
      };
      const end = (point) => {
        cancelDrag.current = null;
        target.removeEventListener('pointermove', move);
        target.removeEventListener('pointerup', end);
        target.removeEventListener('pointercancel', end);
        setPreview(null);
        if (patch && point?.type === 'pointerup') onChange(patch);
      };
      cancelDrag.current = end;
      target.addEventListener('pointermove', move);
      target.addEventListener('pointerup', end);
      target.addEventListener('pointercancel', end);
    },
    onKeyDown: (event) => {
      const days = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
      if (!days) return;
      event.preventDefault();
      const patch = movePlan({ ...task, milestone }, part, days, calendar);
      if (!patch) return;
      onChange(patch);
      const next = { ...task, ...patch };
      setMessage(milestone ? `Kilometre taşı ${fmt(next.plannedStart)}` : `Plan ${fmt(next.plannedStart)} – ${fmt(next.plannedFinish)}`);
    }
  }));

  return (
    <div className="date-strip" ref={area}>
      <div className="date-strip-scale" aria-hidden="true">
        {stripTicks(frame, ticks).map(({ offset, date }) => <span key={offset} style={{ left: pct((offset / frame.days) * 100) }}>{fmtAxisDate(date)}</span>)}
      </div>
      <i className="date-strip-today" style={{ left: at(todayIso, 0.5) }} aria-hidden="true"><span>Bugün</span></i>
      {task.targetFinish && <i className={`date-strip-due${late ? ' is-late' : ''}`} style={{ left: at(task.targetFinish, 1) }} aria-hidden="true"><span>Termin</span></i>}
      {baseline?.plannedFinish && (
        <Row label="Baz plan" text={dateRange(baseline.plannedStart || baseline.plannedFinish, baseline.plannedFinish)}>
          {baseline.plannedStart === baseline.plannedFinish || !baseline.plannedStart
            ? <i className="date-strip-tile" style={{ left: at(baseline.plannedFinish, 0.5) }} aria-hidden="true" />
            : <i className="date-strip-bar" style={bar(baseline.plannedStart, baseline.plannedFinish)} aria-hidden="true" />}
        </Row>
      )}
      <Row label="Plan">
        <PlanMarks plan={plan} at={at} bar={bar} handle={handle} />
      </Row>
      <Row label="Gerçekleşen" text={actualText}>
        {actualEnd && (milestone || !task.actualStart
          ? <i className={`date-strip-tile ${task.actualFinish ? 'is-done' : 'is-started'}`} style={{ left: at(task.actualFinish || task.actualStart, 0.5) }} aria-hidden="true" />
          : <i className={`date-strip-bar is-done${task.actualFinish ? '' : ' is-running'}`} style={bar(task.actualStart, actualEnd)} aria-hidden="true" />)}
        {!actualEnd && <em>{task.status === 'done' ? (task.actualStart ? `${fmt(task.actualStart)} başladı, bitişi bilinmiyor` : 'Gerçek bitiş bilinmiyor') : task.status === 'in_progress' ? 'Gerçek başlangıç bilinmiyor' : 'Henüz başlamadı'}</em>}
      </Row>
      <p className="sr-only" role="status">{message}</p>
    </div>
  );
}
