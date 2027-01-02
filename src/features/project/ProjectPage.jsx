'use client';
import { cloneElement, isValidElement, useRef, useState } from 'react';
import { Icons } from '../../components/icons';
import { DECISION_VIEW } from '../../components/shell/navigation.js';
import { createEmptyOrgFilter } from '../../domain/organization/organizationHierarchy.js';
import { ProjectOverview } from './ProjectOverview.jsx';
import { ProjectTeam } from './ProjectTeam.jsx';

const TABS = [
  { id: 'ozet', label: 'Özet', icon: Icons.Dashboard },
  { id: 'ekip', label: 'Ekip', icon: Icons.Users },
  { id: 'tanim', label: 'Tanım', icon: Icons.Edit }
];

/**
 * Tek projenin sayfası. Açılan sekme kapanana kadar yerinde kalır; tanımdaki
 * kaydedilmemiş değişiklik, Ekip'in sıralaması ve süren kayıt sekme değişince
 * silinmez. `active` olmayan sekme pencere açmaz ve toplamlarını yenilemez.
 * @param {React.ReactNode} props.definition tanım sekmesinin içeriği
 */
export function ProjectPage({ row, todayKey, definition, onBack, onOpenView }) {
  const [tab, setTab] = useState('ozet');
  const [visited, setVisited] = useState(() => new Set(['ozet']));
  const tabs = useRef(null);
  const open = (id) => {
    setTab(id);
    setVisited((current) => new Set(current).add(id));
  };
  const move = (event, index) => {
    const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: TABS.length - 1 }[event.key];
    if (next == null) return;
    event.preventDefault();
    const at = (next + TABS.length) % TABS.length;
    open(TABS[at].id);
    tabs.current.querySelectorAll('[role="tab"]')[at].focus();
  };
  const content = {
    ozet: <ProjectOverview active={tab === 'ozet'} row={row} onOpenNode={(nodeId) => onOpenView('yapi', { nodeId })} />,
    ekip: <ProjectTeam active={tab === 'ekip'} todayKey={todayKey} />,
    tanim: isValidElement(definition) ? cloneElement(definition, { active: tab === 'tanim' }) : definition
  };
  return (
    <div className="project-page">
      <div className="project-bar">
        <button type="button" className="btn ghost" data-tour="proje.geri" onClick={onBack}><Icons.ArrowLeft size={14} aria-hidden="true" /> Projeler</button>
        <div className="request-tabs" data-tour="proje.sekmeler" role="tablist" aria-label="Proje sayfası" ref={tabs}>
          {TABS.map(({ id, label, icon: Icon }, index) => (
            <button key={id} type="button" role="tab" data-tour="proje.sekme" data-tour-key={id} id={`project-tab-${id}`} aria-controls={`project-panel-${id}`} aria-selected={tab === id} tabIndex={tab === id ? 0 : -1} onClick={() => open(id)} onKeyDown={(event) => move(event, index)}><Icon size={15} aria-hidden="true" /> {label}</button>
          ))}
        </div>
        <span className="plan-toolbar-gap" />
        <div className="project-links" data-tour="proje.baglanti">
          <button type="button" className="btn" onClick={() => onOpenView(DECISION_VIEW, { question: 'outlook', focus: 'all', organization: createEmptyOrgFilter() })}><Icons.Compass size={14} className="tone-amber" aria-hidden="true" /> Öngörü</button>
          <button type="button" className="btn" onClick={() => onOpenView('gantt')}><Icons.Gantt size={14} className="tone-blue" aria-hidden="true" /> Gantt</button>
          <button type="button" className="btn" onClick={() => onOpenView('yapi')}><Icons.Hierarchy size={14} className="tone-violet" aria-hidden="true" /> Yapı</button>
        </div>
      </div>
      {TABS.map(({ id }) => (
        <div key={id} role="tabpanel" id={`project-panel-${id}`} aria-labelledby={`project-tab-${id}`} className={`plan-sheet project-panel is-${id}`} hidden={tab !== id}>{visited.has(id) && content[id]}</div>
      ))}
    </div>
  );
}
