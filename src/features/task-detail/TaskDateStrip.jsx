'use client';
import { PopoversSuspended } from '../../hooks/useModalFocusTrap.js';
import { useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_CALENDAR } from '../../scheduling/calendars/index.js';
import { useTodayKey } from '../../hooks/useTodayKey.js';
import { diffDays, fmt, fmtAxisDate } from '../../scheduling/dates/index.js';
import { dateRange } from '../gantt/ganttFigures.js';
import { movePlan, stripFrame, stripFreeDays, stripPlace, stripTicks, tickHidden } from './taskDateStrip.js';

const pct = (value) => `${value}%`;

/** `text`: çubuğun anlattığı tarihler; ekran okuyucu çizimin yerine bunu okur. */
function Row({ label, text, children }) {
  return <div className="date-strip-row"><span>{label}{text && <span className="sr-only"> {text}</span>}</span>{children}</div>;
}

/** Bugün ve termin çizgisi; adı kenara yaklaşınca şeridin içinde kalır. */
function Mark({ kind, late = false, place, children }) {
  return (
    <span className={`date-strip-mark is-${kind}${late ? ' is-late' : ''}`} style={{ '--at': place }} aria-hidden="true">
      <i /><span>{children}</span>
    </span>
  );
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
      <button type="button" className="date-strip-end is-finish" style={{ left: `max(${at(finish, 1)}, calc(${at(start)} + 10px))` }} aria-label={`Planlanan bitişi kaydır, ${fmt(finish)}`} title={fmt(finish)} {...handle('finish')} />
    </>
  );
}

/**
 * Görevin baz plan, plan ve gerçekleşen tarihleri tek ölçekte. Bugün üstte,
 * termin altta kendi adıyla yazar; ikisi aynı güne gelince de birbirini örtmez.
 * Kilometre taşı üç satırda da aynı boydaki karodur.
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
  const freeDays = useMemo(() => stripFreeDays(frame, calendar), [frame, calendar]);
  useLayoutEffect(() => {
    const strip = area.current;
    const today = strip.querySelector('.is-today > span');
    const labels = strip.querySelectorAll('.date-strip-scale > span');
    const measure = () => {
      const bounds = strip.getBoundingClientRect();
      const mark = today.getBoundingClientRect();
      let right = bounds.left;
      for (const label of labels) {
        const box = label.getBoundingClientRect();
        const hide = box.left < right || box.right > bounds.right || (box.left < mark.right + 4 && box.right > mark.left - 4);
        label.firstElementChild.style.visibility = hide ? 'hidden' : '';
        if (!hide) right = box.right + 4;
      }
    };
    measure();
    if (typeof ResizeObserver !== 'function') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(strip);
    observer.observe(today);
    return () => observer.disconnect();
  }, [todayIso, ticks, frame]);
  const at = (value, dayPart) => pct(stripPlace(frame, value, dayPart));
  const bar = (from, to) => ({ left: at(from), width: pct(Math.max(1, stripPlace(frame, to, 1) - stripPlace(frame, from))) });
  // Çubuk yerine yazılan not, soldaki bugün ve termin çizgilerinin sağından başlar.
  const lines = Math.max(...[todayIso, task.targetFinish].filter(Boolean).map((value) => stripPlace(frame, value, 1)));
  const noteLeft = lines < 45 ? `calc(${pct(lines)} + 6px)` : undefined;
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
        window.removeEventListener('keydown', onEscape, true);
        setPreview(null);
        if (patch && point?.type === 'pointerup') onChange(patch);
      };
      // Sürerken Esc yalnız sürüklemeyi bırakır; pencere açık, taslak olduğu gibi kalır.
      const onEscape = (key) => {
        if (key.key !== 'Escape' || key.isComposing || key.keyCode === 229) return;
        key.preventDefault();
        key.stopPropagation();
        end();
      };
      cancelDrag.current = end;
      target.addEventListener('pointermove', move);
      target.addEventListener('pointerup', end);
      target.addEventListener('pointercancel', end);
      window.addEventListener('keydown', onEscape, true);
    },
    onKeyDown: (event) => {
      if (event.key === 'Escape' && event.repeat && !event.nativeEvent.isComposing && event.keyCode !== 229) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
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
        {freeDays.map(({ offset, days }) => <u key={offset} style={{ left: pct((offset / frame.days) * 100), width: pct((days / frame.days) * 100) }} />)}
        {stripTicks(frame, ticks).map((tick) => (
          <span key={tick.offset} style={{ left: pct((tick.offset / frame.days) * 100) }}><span>{!tickHidden(frame, tick, todayIso) && fmtAxisDate(tick.date)}</span></span>
        ))}
      </div>
      <Mark kind="today" place={at(todayIso, 0.5)}>Bugün</Mark>
      {task.targetFinish && <Mark kind="due" late={late} place={at(task.targetFinish, 1)}>Termin</Mark>}
      {baseline?.plannedFinish && (
        <Row label="Baz plan" text={dateRange(baseline.plannedStart || baseline.plannedFinish, baseline.plannedFinish)}>
          {baseline.plannedStart === baseline.plannedFinish || !baseline.plannedStart
            ? <i className="date-strip-tile" style={{ left: at(baseline.plannedFinish, 0.5) }} aria-hidden="true" />
            : <i className="date-strip-bar" style={bar(baseline.plannedStart, baseline.plannedFinish)} aria-hidden="true" />}
        </Row>
      )}
      <Row label="Plan">
        <PlanMarks plan={plan} at={at} bar={bar} handle={handle} />
        {preview && plan.plannedStart && plan.plannedFinish && (
          <b className="date-strip-live tabular" aria-hidden="true">
            {milestone ? fmt(plan.plannedStart) : dateRange(plan.plannedStart, plan.plannedFinish)}
          </b>
        )}
      </Row>
      <Row label="Gerçekleşen" text={actualText}>
        {actualEnd && (milestone || !task.actualStart
          ? <i className={`date-strip-tile ${task.actualFinish ? 'is-done' : 'is-started'}`} style={{ left: at(task.actualFinish || task.actualStart, 0.5) }} aria-hidden="true" />
          : <i className={`date-strip-bar is-done${task.actualFinish ? '' : ' is-running'}`} style={bar(task.actualStart, actualEnd)} aria-hidden="true" />)}
        {!actualEnd && <em style={{ marginLeft: noteLeft }}>{task.status === 'done' ? (task.actualStart ? `${fmt(task.actualStart)} başladı, bitişi bilinmiyor` : 'Gerçek bitiş bilinmiyor') : task.status === 'in_progress' ? 'Gerçek başlangıç bilinmiyor' : 'Henüz başlamadı'}</em>}
      </Row>
      <p className="sr-only" role="status">{message}</p>
    </div>
  );
}
