'use client';
import { memo, useEffect, useRef } from 'react';
import { Icons } from '../../components/icons';
import { Tooltip, TooltipRow } from '../../components/ui-extras';
import { fmt } from '../../scheduling/dates';
import { dateRange, varianceText } from '../gantt/ganttFigures.js';
import { spanPlace } from './wbsNodeFigures.js';

const day = (value) => (value ? fmt(value, 'dd MMM yyyy') : '');
const DROP_NOTE = { before: 'Üstüne yerleşir', inside: 'Alt düğümü olur', after: 'Altına yerleşir' };

/** Satır içi ad alanı: Enter kaydeder, Escape vazgeçer, odak kaybında dolu ad kaydedilir. */
export function WbsNameInput({ draft, initial, label, busy, uncertain, onSubmit, onCancel }) {
  const input = useRef(null);
  const closing = useRef(false);
  useEffect(() => {
    if (!draft.focus) return;
    draft.focus = false;
    input.current.focus();
    input.current.select();
  }, [draft]);
  const submit = async () => {
    const name = input.current.value.trim();
    if (busy || closing.current) return;
    if (!name || name === initial) { onCancel(); return; }
    closing.current = true;
    if (!await onSubmit(name)) closing.current = false;
  };
  return (
    <input
      ref={input}
      className="input wbs-name-input"
      defaultValue={draft.value}
      onChange={(event) => { draft.value = event.target.value; }}
      aria-label={label}
      placeholder={label}
      readOnly={busy}
      aria-busy={busy}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Enter') { event.preventDefault(); submit(); }
        if (!busy && event.key === 'Escape') { event.preventDefault(); closing.current = true; onCancel(); }
      }}
      onBlur={uncertain ? undefined : submit}
    />
  );
}

/** Düğümün ipucu: ağaçtaki yeri, altındaki işin toplamı ve kaynak sistemdeki tanımı. */
function NodeTip({ node, figures, path }) {
  const source = [node.outlineCode && `PYP ${node.outlineCode}`, node.elementTypeCode, node.statusCode].filter(Boolean).join(', ');
  return (
    <div className="wbs-tip">
      {path && <p>{path}</p>}
      <TooltipRow label="Görev">{figures.total}{figures.total > 0 && `, ${figures.done} tamamlandı`}</TooltipRow>
      {figures.direct !== figures.total && <TooltipRow label="Doğrudan bağlı">{figures.direct}</TooltipRow>}
      {figures.progress != null && <TooltipRow label="İlerleme">%{figures.progress}</TooltipRow>}
      {figures.start && <TooltipRow label="Plan">{dateRange(figures.start, figures.finish)}</TooltipRow>}
      {figures.variance != null && <TooltipRow label="Baz plana göre">{varianceText(figures.variance)}</TooltipRow>}
      {figures.critical > 0 && <TooltipRow label="Kritik yolda">{figures.critical}</TooltipRow>}
      {figures.late > 0 && <TooltipRow label="Geciken" late>{figures.late}</TooltipRow>}
      {source && <TooltipRow label="Kaynak">{source}</TooltipRow>}
    </div>
  );
}

export const Meter = ({ value }) => (value == null ? null : (
  <><span className="wbs-meter" aria-hidden="true"><i style={{ width: `${value}%` }} /></span>%{value}</>
));

/** Planın tarih aralığı, ortak ölçekte; dolan bölüm ilerlemedir. */
export function PlanSpan({ span, figures, today }) {
  const place = figures.start && spanPlace(span, figures.start, figures.finish);
  return (
    <>
      {today != null && <i className="wbs-today" style={{ left: `${today}%` }} />}
      {place && <span className="plan-summary" style={{ left: `${place.left}%`, width: `${place.width}%` }}><i style={{ width: `${figures.progress || 0}%` }} /></span>}
    </>
  );
}

function cell(key, figures, span, today) {
  if (key === 'meter') return <Meter value={figures.progress} />;
  if (key === 'progress') return figures.progress == null ? '' : `%${figures.progress}`;
  if (key === 'span') return <><span className="sr-only">{dateRange(figures.start, figures.finish)}</span>{span && <PlanSpan span={span} figures={figures} today={today} />}</>;
  if (key === 'start' || key === 'finish') return day(figures[key]);
  if (key === 'variance') return figures.variance == null ? '' : figures.variance > 0 ? `+${figures.variance} g` : `${figures.variance} g`;
  if (key === 'late' || key === 'critical') return figures[key] || '';
  return figures[key];
}

/**
 * Ağacın satırı. Olaylar satır başına bağlanmaz; kapsayıcı `data-*`
 * niteliklerinden okur. Girdileri değişmeyen satır yeniden çizilmez.
 */
export const WbsRow = memo(function WbsRow({ row, position, domId, columns, figures, path, span, today, active, menu, movable, grabbed, dragged, drop, naming }) {
  const { node } = row;
  const className = ['wbs-row', row.depth < 2 && !row.leaf && 'is-top', active && 'is-active', dragged && 'is-dragged', drop && `is-drop-${drop.position}`, drop && !drop.ok && 'is-blocked'].filter(Boolean).join(' ');
  return (
    <div role="row" id={domId} className={className} data-tour="yapi.satir" data-tour-key={row.leaf ? undefined : 'dal'} data-row={row.id} draggable={grabbed || undefined} aria-rowindex={position} aria-level={row.depth + 1} aria-expanded={row.leaf ? undefined : row.open} aria-selected={active}>
      <div role="gridcell" className="wbs-name" style={{ '--depth': row.depth }}>
        {movable && <span className="wbs-grip" data-grip title="Sürükleyerek taşıyın" aria-hidden="true"><Icons.Grip size={13} /></span>}
        {row.leaf
          ? <span className="plan-fold" />
          : <button type="button" tabIndex={-1} className="plan-fold" data-tour="yapi.katla" data-fold={row.id} aria-label={`${node.name} dalını ${row.open ? 'kapat' : 'aç'}`}><Icons.ChevronDown size={14} aria-hidden="true" /></button>}
        <span className="plan-code" data-tour="yapi.kod">{node.code}</span>
        {naming
          ? <WbsNameInput label="Düğüm adı" {...naming} />
          : <Tooltip asChild delay={420} disabled={Boolean(drop || dragged)} title={node.name} content={<NodeTip node={node} figures={figures} path={path} />}><span className="wbs-title">{node.name}</span></Tooltip>}
        {drop && <span className="wbs-drop-note">{drop.ok ? DROP_NOTE[drop.position] : drop.message}</span>}
      </div>
      {columns.map(({ key, room }) => <div key={key} role="gridcell" data-tour="yapi.deger" data-tour-key={key} className={`wbs-cell is-${key} room-${room}${key === 'late' && figures.late ? ' is-late' : ''}`}>{cell(key, figures, span, today)}</div>)}
      <div role="gridcell" className="wbs-cell is-more">
        {menu && <button type="button" tabIndex={-1} className="plan-more" data-tour="yapi.islem" data-menu aria-label={`${node.name} eylemleri`} aria-haspopup="menu"><Icons.More size={16} aria-hidden="true" /></button>}
      </div>
    </div>
  );
});
