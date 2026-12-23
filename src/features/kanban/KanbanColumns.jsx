'use client';
import { useState } from 'react';
import { GrowingList } from '../../components/GrowingList.jsx';
import { Icons } from '../../components/icons';
import { Avatar, PriorityIcon, StatusIcon } from '../../components/ui';
import { projectColorVar } from '../../lib/colors';
import { countLate } from './KanbanCard.jsx';
import { KANBAN_SORT_LABELS, finishOf, sortKanbanTasks } from './kanbanBoardPolicy.js';

const LANE_CARDS = 6;

export function StageIcon({ stage, size = 15 }) {
  if (!stage.icon) return <StatusIcon id={stage.status} size={size} />;
  const Icon = Icons[stage.icon];
  return <Icon size={size} className={`tone-${stage.tone}`} aria-hidden="true" />;
}

const sortItems = (stage, items, direction) => (stage.status === 'done' ? sortKanbanTasks(items, direction, finishOf) : sortKanbanTasks(items, direction));

function StageHead({ stage, items, todayKey, sort, onSort, compact }) {
  const late = countLate(items, todayKey);
  const sortLabel = stage.status === 'done' ? KANBAN_SORT_LABELS[sort].replace('Termin', 'Bitiş') : KANBAN_SORT_LABELS[sort];
  return (
    <header className="kanban-col-head">
      <h3 id={`kanban-${stage.id}`} title={stage.help}><StageIcon stage={stage} /> {stage.title} <span className="count">{items.length}</span></h3>
      {late > 0 && (compact
        ? <span className="kanban-late" title={`${late} geciken`}><Icons.Alert size={12} aria-hidden="true" />{late}<span className="sr-only"> geciken</span></span>
        : <span className="kanban-late">{late} geciken</span>)}
      <button type="button" className="icon-btn kanban-sort-toggle" aria-label={sortLabel} title={sortLabel} onClick={() => onSort(stage.id)}>
        {sort === 'desc' ? <Icons.ArrowDown size={13} aria-hidden="true" /> : <Icons.ArrowUp size={13} aria-hidden="true" />}
      </button>
    </header>
  );
}

/** Kapalı sütun: adı ve sayısı kalır, basınca açılır; iş bırakmaya da açıktır. */
const ClosedStage = ({ stage, count, onOpen }) => (
  <button type="button" className="kanban-closed" aria-label={`${stage.title}: ${count} iş, sütunu aç`} onClick={() => onOpen(stage.id)}>
    <StageIcon stage={stage} /><b>{count}</b><span>{stage.title}</span>
  </button>
);

const dropState = (drag, over, key) => (over === key ? ' drop-target' : drag ? ' is-droppable' : '');

/** Kulvarsız pano: her sütun kendi içinde kayar. */
export function KanbanColumns({ stages, groups, closed = [], sortState, onSort, onOpenStage, todayKey, renderCard, drag, over, compact, emptyText }) {
  return stages.map((stage) => {
    const items = groups.get(stage.id);
    if (closed.includes(stage.id)) return <section key={stage.id} data-stage={stage.id} className={`kanban-col is-closed${dropState(drag, over, stage.id)}`}><ClosedStage stage={stage} count={items.length} onOpen={onOpenStage} /></section>;
    const sort = sortState[stage.id];
    return (
      <section key={stage.id} data-stage={stage.id} className={`kanban-col${dropState(drag, over, stage.id)}`} aria-labelledby={`kanban-${stage.id}`}>
        <StageHead stage={stage} items={items} todayKey={todayKey} sort={sort} onSort={onSort} compact={compact} />
        <ul className="kanban-list">
          <GrowingList items={sortItems(stage, items, sort)}>{(task, index) => renderCard(task, index === 0, stage)}</GrowingList>
          {!items.length && <li className="kanban-empty">{emptyText}</li>}
        </ul>
      </section>
    );
  });
}

/** Kulvarın bir sütunu; uzun hücre ilk işlerini gösterir, gerisi istenince açılır. */
function LaneCell({ lane, stage, items, sort, className, renderCard }) {
  const [open, setOpen] = useState(false);
  const sorted = sortItems(stage, items, sort);
  const shown = open ? sorted : sorted.slice(0, LANE_CARDS);
  return (
    <ul className={`kanban-cell${className}`} data-stage={stage.id} data-lane={lane.id} aria-label={`${lane.title}, ${stage.title}: ${items.length} iş`}>
      {shown.map((task, index) => renderCard(task, index === 0, stage, lane))}
      {items.length > LANE_CARDS && <li><button type="button" className="btn ghost sm" onClick={() => setOpen(!open)}>{open ? 'Kısalt' : `${items.length - LANE_CARDS} iş daha`}</button></li>}
    </ul>
  );
}

function LaneTitle({ lane }) {
  return (
    <>
      {lane.person && <Avatar name={lane.title} person={lane.person} size="sm" />}
      {lane.project && <i className="kanban-dot" style={{ background: projectColorVar(lane.project) }} aria-hidden="true" />}
      {lane.priority && <PriorityIcon id={lane.priority} />}
      {lane.code && <span className="plan-code">{lane.code}</span>}
      <b>{lane.title}</b>
    </>
  );
}

/** Kulvarlı pano: sütun başlıkları üstte sabit kalır, kulvarlar alt alta kayar. */
export function KanbanLanes({ lanes, stages, stageOf, groups, closed, sortState, onSort, onOpenStage, todayKey, renderCard, drag, over, compact, limit, activeOf }) {
  const [folded, setFolded] = useState(() => new Set());
  const fold = (id) => setFolded((current) => {
    const next = new Set(current);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  return (
    <div className="kanban-lanes">
      <div className="kanban-lane-row is-head">
        {stages.map((stage) => (closed.includes(stage.id)
          ? <ClosedStage key={stage.id} stage={stage} count={groups.get(stage.id).length} onOpen={onOpenStage} />
          : <StageHead key={stage.id} stage={stage} items={groups.get(stage.id)} todayKey={todayKey} sort={sortState[stage.id]} onSort={onSort} compact={compact} />))}
      </div>
      <GrowingList items={lanes} step={12}>{(lane) => {
        const open = !folded.has(lane.id);
        const late = countLate(lane.tasks, todayKey);
        const active = lane.person && limit ? activeOf(lane.id) : null;
        return (
          <section key={lane.id} className="kanban-lane" aria-label={lane.title}>
            <h4>
              <button type="button" aria-expanded={open} onClick={() => fold(lane.id)}>
                <Icons.ChevronDown size={14} aria-hidden="true" />
                <LaneTitle lane={lane} />
                <small>{lane.tasks.length} iş</small>
                {late > 0 && <small className="kanban-late">{late} geciken</small>}
                {active != null && <small className={active > limit ? 'kanban-over' : undefined}>Devam eden {active} / {limit}{active > limit && ', sınırın üstünde'}</small>}
              </button>
            </h4>
            {open && (
              <div className="kanban-lane-row">
                {stages.map((stage) => (closed.includes(stage.id)
                  ? <span key={stage.id} className="kanban-cell is-closed">{lane.tasks.filter((task) => stageOf(task) === stage.id).length || ''}</span>
                  : <LaneCell key={stage.id} lane={lane} stage={stage} items={lane.tasks.filter((task) => stageOf(task) === stage.id)} sort={sortState[stage.id]} className={drag && drag.lane !== lane.id ? '' : dropState(drag, over, `${lane.id}|${stage.id}`)} renderCard={renderCard} />))}
              </div>
            )}
          </section>
        );
      }}</GrowingList>
    </div>
  );
}
