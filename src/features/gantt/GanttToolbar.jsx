'use client';
import { Icons } from '../../components/icons';
import { GANTT_ZOOMS, nextGanttZoom } from './ganttZooms.js';
import { OptionIcon } from '../../components/Segmented.jsx';
import { PlanStepper, PlanViewSwitch } from './PlanControls.jsx';

const SCOPES = [['all', 'Tümü', 'List'], ['open', 'Açık', 'Circle'], ['critical', 'Kritik', 'Critical']];

/** Gantt'ın tek satırlık araç çubuğu; seyrek kullanılan seçimler “Görünüm” panelindedir. */
export function GanttToolbar({
  search, onSearch, scope, onScope, filtering, shown, total, onClear, warnings, warningsOpen, onWarnings,
  view, onViewChange, onToday, zoom, onZoom, menuOpen, onMenu
}) {
  return (
    <div className="plan-toolbar" role="group" aria-label="Gantt araçları">
      <label className="topbar-search" data-tour="gantt.ara">
        <Icons.Search size={14} aria-hidden="true" />
        <input type="search" value={search} onChange={(event) => onSearch(event.target.value)} placeholder="Görev veya sorumlu ara" aria-label="Görev veya sorumlu ara" />
      </label>
      <div className="seg" data-tour="gantt.kapsam" role="group" aria-label="Gösterilen görevler">
        {SCOPES.map(([id, label, icon]) => <button key={id} type="button" data-tour="secenek" data-tour-key={id} className={scope === id ? 'active' : ''} aria-pressed={scope === id} onClick={() => onScope(id)}><OptionIcon name={icon} />{label}</button>)}
      </div>
      {filtering && (
        <span className="plan-count">
          <span role="status">{shown} / {total} görev</span>
          <button type="button" className="icon-btn" aria-label="Süzgeçleri temizle" title="Süzgeçleri temizle" onClick={onClear}><Icons.Close size={13} aria-hidden="true" /></button>
        </span>
      )}
      <span className="plan-toolbar-gap" />
      {warnings > 0 && (
        <button type="button" className="btn ghost sm" data-tour="gantt.notlar" aria-haspopup="dialog" aria-expanded={warningsOpen} onClick={(event) => onWarnings(event.currentTarget)}>
          <Icons.Info size={15} className="tone-amber" aria-hidden="true" /> {warnings} not
        </button>
      )}
      <PlanViewSwitch view={view} onViewChange={onViewChange} label="Gantt düzeni" />
      <button type="button" className="btn sm" data-tour="gantt.bugune" onClick={onToday}><Icons.Calendar size={15} className="tone-today" aria-hidden="true" /> Bugün</button>
      <PlanStepper
        name="Ölçek" value={GANTT_ZOOMS.find((item) => item.pixels === zoom).label} lessLabel="Uzaklaş" moreLabel="Yakınlaş"
        less={nextGanttZoom(zoom, -1)} more={nextGanttZoom(zoom, 1)} onChange={onZoom}
      />
      <button type="button" className="btn sm" data-tour="gantt.gorunum" aria-haspopup="dialog" aria-expanded={menuOpen} onClick={(event) => onMenu(event.currentTarget)}><Icons.Sliders size={15} className="tone-blue" aria-hidden="true" /> Görünüm</button>
    </div>
  );
}
