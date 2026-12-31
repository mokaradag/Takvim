'use client';
import { AnchoredPopover } from '../../components/AnchoredPopover.jsx';
import { Icons } from '../../components/icons';
import { OptionIcon } from '../../components/Segmented.jsx';
import { Switch } from '../../components/Switch.jsx';
import { InfoButton } from '../../components/ui-extras';
import { PlanStepper } from '../gantt/PlanControls.jsx';
import { StageIcon } from './KanbanColumns.jsx';
import { FLOW_STAGES } from './kanbanStages.js';
import { MAX_FLOW_LIMIT } from './kanbanViews.js';

/** Akış panosunun seçimleri; kullanıcının görünüm tercihi olarak saklanır. */
export function KanbanFlowMenu({ anchor, lanes, flow, onFlow, onClose }) {
  // En az bir sütun açık kalır.
  const toggle = (id) => {
    const closed = flow.closed.includes(id) ? flow.closed.filter((item) => item !== id) : [...flow.closed, id];
    if (closed.length < FLOW_STAGES.length) onFlow({ closed });
  };
  return (
    <AnchoredPopover dismissOnSuspend anchor={anchor} align="end" label="Akış görünümü" className="gantt-menu flow-menu" onClose={onClose}>
      <h3>Kulvar</h3>
      <div className="seg" role="group" aria-label="Kulvar">
        {lanes.map(({ id, label, icon }) => <button key={id} type="button" className={flow.lane === id ? 'active' : ''} aria-pressed={flow.lane === id} onClick={() => onFlow({ lane: id })}><OptionIcon name={icon} />{label}</button>)}
      </div>
      <h3>Devam eden iş sınırı</h3>
      <div className="gantt-menu-row">
        <Icons.Users size={16} className="tone-amber" aria-hidden="true" /><span>Kişi başına</span>
        <PlanStepper
          name="Kişi başına devam eden iş sınırı" value={flow.limit ? `${flow.limit} iş` : 'Yok'} lessLabel="Sınırı azalt" moreLabel="Sınırı artır"
          less={flow.limit ? flow.limit - 1 : null} more={flow.limit < MAX_FLOW_LIMIT ? flow.limit + 1 : null} onChange={(limit) => onFlow({ limit })}
        />
      </div>
      <h3>Açık sütunlar</h3>
      {FLOW_STAGES.map((stage) => {
        const open = !flow.closed.includes(stage.id);
        return (
          <div key={stage.id} className="gantt-menu-row">
            <StageIcon stage={stage} size={16} /><span>{stage.title}{stage.help && <InfoButton title={stage.title}>{stage.help}</InfoButton>}</span>
            <Switch label={stage.title} checked={open} onChange={() => toggle(stage.id)} />
          </div>
        );
      })}
    </AnchoredPopover>
  );
}
