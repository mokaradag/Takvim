'use client';
import { Icons } from '../../components/icons';
import { GANTT_ZOOMS, nextGanttZoom } from './ganttZooms.js';
import { PLAN_VIEWS } from './planViews.js';

const SCOPES = [['all', 'Tümü'], ['open', 'Açık'], ['critical', 'Kritik']];

export const PlanViewSwitch = ({ view, onViewChange, label }) => (
  <div className="seg plan-view-switch" role="group" aria-label={label}>
    {PLAN_VIEWS.map((item) => (
      <button key={item.id} type="button" className={view === item.id ? 'active' : ''} aria-pressed={view === item.id} onClick={() => onViewChange?.(item.id)}>{item.label}</button>
    ))}
  </div>
);

/** Gantt'ın tek satırlık araç çubuğu; seyrek kullanılan seçimler “Görünüm” panelindedir. */
export function GanttToolbar({
  search, onSearch, scope, onScope, filtering, shown, total, onClear, warnings, warningsOpen, onWarnings,
  view, onViewChange, onToday, zoom, onZoom, menuOpen, onMenu
}) {
  return (
    <div className="gantt-toolbar" role="group" aria-label="Gantt araçları">
      <label className="topbar-search">
        <Icons.Search size={14} aria-hidden="true" />
        <input type="search" value={search} onChange={(event) => onSearch(event.target.value)} placeholder="Görev veya sorumlu ara" aria-label="Görev veya sorumlu ara" />
      </label>
      <div className="seg" role="group" aria-label="Gösterilen görevler">
        {SCOPES.map(([id, label]) => <button key={id} type="button" className={scope === id ? 'active' : ''} aria-pressed={scope === id} onClick={() => onScope(id)}>{label}</button>)}
      </div>
      {filtering && (
        <span className="gantt-count">
          <span role="status">{shown} / {total} görev</span>
          <button type="button" className="icon-btn" aria-label="Süzgeçleri temizle" title="Süzgeçleri temizle" onClick={onClear}><Icons.Close size={13} aria-hidden="true" /></button>
        </span>
      )}
      <span className="gantt-toolbar-gap" />
      {warnings > 0 && (
        <button type="button" className="btn ghost sm" aria-haspopup="dialog" aria-expanded={warningsOpen} onClick={(event) => onWarnings(event.currentTarget)}>
          <Icons.Info size={15} className="tone-amber" aria-hidden="true" /> {warnings} not
        </button>
      )}
      <PlanViewSwitch view={view} onViewChange={onViewChange} label="Gantt düzeni" />
      <button type="button" className="btn sm" onClick={onToday}><Icons.Calendar size={15} className="tone-today" aria-hidden="true" /> Bugün</button>
      <div className="gantt-zoom" role="group" aria-label="Ölçek">
        <button type="button" aria-label="Uzaklaş" disabled={!nextGanttZoom(zoom, -1)} onClick={() => onZoom(nextGanttZoom(zoom, -1))}><Icons.Minus size={14} aria-hidden="true" /></button>
        <span aria-live="polite">{GANTT_ZOOMS.find((item) => item.pixels === zoom).label}</span>
        <button type="button" aria-label="Yakınlaş" disabled={!nextGanttZoom(zoom, 1)} onClick={() => onZoom(nextGanttZoom(zoom, 1))}><Icons.Plus size={14} aria-hidden="true" /></button>
      </div>
      <button type="button" className="btn sm" aria-haspopup="dialog" aria-expanded={menuOpen} onClick={(event) => onMenu(event.currentTarget)}><Icons.Sliders size={15} className="tone-blue" aria-hidden="true" /> Görünüm</button>
    </div>
  );
}
