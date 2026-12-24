'use client';
import { useMemo, useRef, useState } from 'react';
import { AnchoredPopover } from '../../components/AnchoredPopover.jsx';
import { DateInput } from '../../components/DateInput';
import { Icons } from '../../components/icons';
import { SearchableSelect } from '../../components/SearchableSelect.jsx';
import { diffDays, fmt } from '../../scheduling/dates';
import { TaskDateStrip } from '../task-detail/TaskDateStrip.jsx';
import { milestonePatch } from '../task-detail/taskDateStrip.js';
import { planConsequences, planDateChange } from './ganttPlanChange.js';
import { daysText } from './ganttFigures.js';

const names = (tasks) => `${tasks.slice(0, 2).map((task) => `“${task.task}”`).join(', ')}${tasks.length > 2 ? ` ve ${tasks.length - 2} görev daha` : ''}`;

function Consequences({ task, result }) {
  const { before, after, pastDue, successors, predecessors } = result;
  return (
    <ul className="plan-editor-notes">
      {after != null && <li>{before === after ? `Süre ${daysText(after)}, değişmez.` : `Süre ${before == null ? '—' : daysText(before)} yerine ${daysText(after)} olur.`}</li>}
      {task.targetFinish && <li className={pastDue ? 'is-warning' : undefined}>Termin {fmt(task.targetFinish)} olarak kalır{pastDue ? '; yeni bitiş terminden sonra.' : '.'}</li>}
      {result.unknown && <li>Bazı ilişkilerin tarih etkisi hesaplanamadı.</li>}
      {predecessors.length > 0 && <li className="is-warning">Öncülünün izin verdiği tarihten önce: {names(predecessors)}.</li>}
      {successors.length > 0 && <li className="is-warning">Yeni plan tarihleriyle ilişkisi ihlal edilen ardıl: {names(successors)}. Tarihleri kendiliğinden kaymaz.</li>}
    </ul>
  );
}

/**
 * Plan tarihlerini çizelgeden değiştirme paneli. Sürüklemeden sonra da aynı
 * panel açılır: hangi tarihlerin değişeceği yazılır, “Kaydet” denmeden hiçbir şey yazılmaz.
 *
 * `task` panel açıldığındaki kayıttır; sürümü kaydın dayanağıdır. Görev bu arada
 * başkası tarafından değiştirildiyse sunucu çakışma döner ve panel açık kalır.
 */
export function GanttPlanEditor({ anchor, task, change: initial, calendar, snapshot, context, busy, restoreFocusRef, onDraft, onSave, onClose, onRequestDue }) {
  const [change, setChange] = useState(initial);
  const [error, setError] = useState('');
  const next = { ...task, ...change };
  const milestone = Boolean(task.milestone || task.isMilestone);
  const invalid = !next.plannedStart || !next.plannedFinish ? 'Plan tarihlerini seçin.' : diffDays(next.plannedStart, next.plannedFinish) > 0 ? 'Bitiş, başlangıçtan önce olamaz.' : '';
  const consequences = useMemo(() => (invalid ? null : planConsequences(task, change || {}, context)), [invalid, task, change, context]);
  const update = (patch) => {
    const value = planDateChange(task, { plannedStart: next.plannedStart, plannedFinish: next.plannedFinish, ...patch });
    setChange(value);
    setError('');
    onDraft(value);
  };
  const save = async (event) => {
    event.preventDefault();
    if (!change || invalid || busy) return;
    const result = await onSave(task, change, task.version);
    if (result?.ok) onClose();
    else if (!result?.busy) setError(result?.error?.message || 'Tarihler kaydedilemedi.');
  };
  return (
    <AnchoredPopover anchor={anchor} label={`${task.task}: plan tarihleri`} className="plan-editor" onClose={onClose} locked={busy} restoreFocusRef={restoreFocusRef}>
      <form onSubmit={save}>
        <h3>{task.task}</h3>
        <TaskDateStrip referenceDay={context.todayKey} ticks={4} task={next} calendar={calendar} baseline={snapshot} onChange={busy ? null : update} />
        <div className="plan-editor-fields">
          {milestone ? (
            <label><span>Tarih</span><DateInput value={next.plannedStart || ''} onChange={(value) => update(milestonePatch(value))} allowEmpty={false} disabled={busy} ariaLabel="Kilometre taşının tarihi" /></label>
          ) : (
            <>
              <label><span>Başlangıç</span><DateInput value={next.plannedStart || ''} onChange={(value) => update({ plannedStart: value })} allowEmpty={false} disabled={busy} ariaLabel="Planlanan başlangıç" /></label>
              <label><span>Bitiş</span><DateInput value={next.plannedFinish || ''} minDate={next.plannedStart} onChange={(value) => update({ plannedFinish: value })} allowEmpty={false} disabled={busy} ariaLabel="Planlanan bitiş" /></label>
            </>
          )}
        </div>
        {consequences && <Consequences task={task} result={consequences} />}
        {(invalid || error) && <p className="plan-editor-error" role="alert">{invalid || error}</p>}
        <footer>
          {onRequestDue && <button type="button" className="btn ghost sm" disabled={busy} onClick={onRequestDue}>Termin değişikliği iste</button>}
          <button type="button" className="btn ghost" disabled={busy} onClick={onClose}>Vazgeç</button>
          <button type="submit" className="btn primary" disabled={busy || !change || Boolean(invalid)} aria-busy={busy}>{busy ? 'Kaydediliyor…' : 'Kaydet'}</button>
        </footer>
      </form>
    </AnchoredPopover>
  );
}

/** Görevi başka bir dağılım düğümüne taşıma paneli. */
export function GanttMovePicker({ anchor, task, options, busy, restoreFocusRef, onMove, onClose }) {
  const [target, setTarget] = useState(task.wbsId || '');
  const [error, setError] = useState('');
  const button = useRef(null);
  const node = options.find((option) => option.value === target);
  const move = async () => {
    if (!node || target === task.wbsId || busy) return;
    const result = await onMove(task, { id: node.value, name: node.keywords[1] });
    if (result?.ok) onClose();
    else if (!result?.busy) setError(result?.error?.message || 'Görev taşınamadı.');
  };
  return (
    <AnchoredPopover anchor={anchor} label={`${task.task}: dağılım düğümü`} className="plan-editor" onClose={onClose} locked={busy} restoreFocusRef={restoreFocusRef}>
      <h3>{task.task}</h3>
      <div className="plan-editor-fields is-single">
        <SearchableSelect value={node ? target : ''} options={options} onChange={(value) => { setTarget(value); setError(''); }} disabled={busy} buttonRef={button} ariaLabel="Dağılım düğümü" searchPlaceholder="Düğüm adı veya kodu ara" />
      </div>
      {error && <p className="plan-editor-error" role="alert">{error}</p>}
      <footer>
        <button type="button" className="btn ghost" disabled={busy} onClick={onClose}>Vazgeç</button>
        <button type="button" className="btn primary" disabled={busy || !node || !target || target === task.wbsId} aria-busy={busy} onClick={move}><Icons.Hierarchy size={14} /> {busy ? 'Taşınıyor…' : 'Taşı'}</button>
      </footer>
    </AnchoredPopover>
  );
}
