'use client';
import { useRef, useState } from 'react';
import { useTodayKey } from '../../hooks/useTodayKey.js';
import { diffDays, fmt, fmtAxisDate } from '../../scheduling/dates/index.js';
import { movePlan, stripFrame, stripPlace, stripTicks } from './taskDateStrip.js';

const pct = (value) => `${value}%`;

function Row({ label, children }) {
  return <div className="date-strip-row"><span>{label}</span>{children}</div>;
}

/**
 * Görevin baz plan, plan ve gerçekleşen tarihleri tek ölçekte; bugün kesikli,
 * termin noktalı çizgidir. Kilometre taşı üç satırda da aynı boydaki karodur.
 *
 * Planı sürüklemek ya da ok tuşlarıyla kaydırmak yalnızca planlanan tarihleri
 * değiştirir. Sürükleme bitene kadar taslağa yazılmaz.
 */
export function TaskDateStrip({ task, baseline = null, onChange = null }) {
  const [preview, setPreview] = useState(null);
  const [message, setMessage] = useState('');
  const area = useRef(null);
  const frameRef = useRef(null);
  const todayIso = useTodayKey();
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
  const planned = milestone ? plan.plannedStart || plan.plannedFinish : plan.plannedStart && plan.plannedFinish;
  const actualEnd = task.actualFinish || (task.actualStart && (task.actualStart > todayIso ? task.actualStart : todayIso));

  const handle = (part) => (onChange ? {
    onPointerDown: (event) => {
      if (event.button) return;
      event.preventDefault();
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
        patch = days ? movePlan({ ...task, milestone }, part, days) : null;
        setPreview(patch || {});
      };
      const end = (point) => {
        target.removeEventListener('pointermove', move);
        target.removeEventListener('pointerup', end);
        target.removeEventListener('pointercancel', end);
        setPreview(null);
        if (patch && point.type === 'pointerup') onChange(patch);
      };
      target.addEventListener('pointermove', move);
      target.addEventListener('pointerup', end);
      target.addEventListener('pointercancel', end);
    },
    onKeyDown: (event) => {
      const days = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
      if (!days) return;
      event.preventDefault();
      const patch = movePlan({ ...task, milestone }, part, days);
      onChange(patch);
      const next = { ...task, ...patch };
      setMessage(milestone ? `Kilometre taşı ${fmt(next.plannedStart)}` : `Plan ${fmt(next.plannedStart)} – ${fmt(next.plannedFinish)}`);
    }
  } : { disabled: true });

  return (
    <div className="date-strip" ref={area}>
      <div className="date-strip-scale" aria-hidden="true">
        {stripTicks(frame).map(({ offset, date }) => <span key={offset} style={{ left: pct((offset / frame.days) * 100) }}>{fmtAxisDate(date)}</span>)}
      </div>
      <i className="date-strip-today" style={{ left: at(todayIso, 0.5) }} aria-hidden="true"><span>Bugün</span></i>
      {task.targetFinish && <i className={`date-strip-due${late ? ' is-late' : ''}`} style={{ left: at(task.targetFinish, 1) }} aria-hidden="true"><span>Termin</span></i>}
      {baseline?.plannedFinish && (
        <Row label="Baz plan">
          {milestone || !baseline.plannedStart
            ? <i className="date-strip-tile" style={{ left: at(baseline.plannedFinish, 0.5) }} aria-hidden="true" />
            : <i className="date-strip-bar" style={bar(baseline.plannedStart, baseline.plannedFinish)} aria-hidden="true" />}
        </Row>
      )}
      <Row label="Plan">
        {planned && milestone && (
          <button
            type="button"
            className="date-strip-tile is-plan"
            style={{ left: at(planned, 0.5) }}
            aria-label={`Kilometre taşı ${fmt(planned)}. Ok tuşlarıyla bir gün kaydırın.`}
            title={fmt(planned)}
            {...handle('whole')}
          />
        )}
        {planned && !milestone && (
          <>
            <button
              type="button"
              className="date-strip-bar is-plan"
              style={bar(plan.plannedStart, plan.plannedFinish)}
              aria-label={`Plan ${fmt(plan.plannedStart)} – ${fmt(plan.plannedFinish)}. Ok tuşlarıyla bir gün kaydırın.`}
              title={`${fmt(plan.plannedStart)} – ${fmt(plan.plannedFinish)}`}
              {...handle('whole')}
            />
            <button type="button" className="date-strip-end" style={{ left: at(plan.plannedStart) }} aria-label={`Planlanan başlangıcı kaydır, ${fmt(plan.plannedStart)}`} title={fmt(plan.plannedStart)} {...handle('start')} />
            <button type="button" className="date-strip-end is-finish" style={{ left: at(plan.plannedFinish, 1) }} aria-label={`Planlanan bitişi kaydır, ${fmt(plan.plannedFinish)}`} title={fmt(plan.plannedFinish)} {...handle('finish')} />
          </>
        )}
        {!planned && <em>{plan.plannedStart || plan.plannedFinish ? 'Plan tarihi eksik' : 'Plan tarihi yok'}</em>}
      </Row>
      <Row label="Gerçekleşen">
        {actualEnd && (milestone || !task.actualStart
          ? <i className={`date-strip-tile ${task.actualFinish ? 'is-done' : 'is-started'}`} style={{ left: at(task.actualFinish || task.actualStart, 0.5) }} aria-hidden="true" />
          : <i className={`date-strip-bar is-done${task.actualFinish ? '' : ' is-running'}`} style={bar(task.actualStart, actualEnd)} aria-hidden="true" />)}
        {!actualEnd && <em>Henüz başlamadı</em>}
      </Row>
      <p className="sr-only" role="status">{message}</p>
    </div>
  );
}
