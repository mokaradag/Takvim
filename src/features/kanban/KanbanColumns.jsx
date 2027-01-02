'use client';
import { useLayoutEffect, useRef, useState } from 'react';
import { GrowingList } from '../../components/GrowingList.jsx';
import { Icons } from '../../components/icons';
import { Avatar, PriorityIcon, StatusIcon } from '../../components/ui';
import { projectColorVar } from '../../lib/colors';
import { countLate } from './KanbanCard.jsx';
import { KANBAN_SORT_LABELS } from './kanbanBoardPolicy.js';

const LANE_CARDS = 6;

export function StageIcon({ stage, size = 15 }) {
  if (!stage.icon) return <StatusIcon id={stage.status} size={size} />;
  const Icon = Icons[stage.icon];
  return <Icon size={size} className={`tone-${stage.tone}`} aria-hidden="true" />;
}

function StageHead({ stage, items, todayKey, sort, onSort, compact }) {
  const late = countLate(items, todayKey);
  const sortLabel = stage.status === 'done' ? KANBAN_SORT_LABELS[sort].replace('Termin', 'Bitiş') : KANBAN_SORT_LABELS[sort];
  return (
    <header className="kanban-col-head" data-tour="kanban.baslik">
      <h3 id={`kanban-${stage.id}`} title={stage.help}><StageIcon stage={stage} /> {stage.title} <span className="count">{items.length}</span></h3>
      {late > 0 && <span className="kanban-late" title={`${late} geciken`}><Icons.Alert size={12} aria-hidden="true" />{late}<span className={compact ? 'sr-only' : undefined}> geciken</span></span>}
      <button type="button" className="icon-btn kanban-sort-toggle" data-tour="kanban.sirala" aria-label={sortLabel} title={sortLabel} onClick={() => onSort(stage.id)}>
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

/** Kulvarsız pano: her sütun kendi içinde kayar. `groups` sıralanmış gelir. */
export function KanbanColumns({ activeId, stages, groups, closed = [], sortState, onSort, onOpenStage, todayKey, renderCard, drag, over, compact, emptyText }) {
  return stages.map((stage) => {
    const items = groups.get(stage.id);
    if (closed.includes(stage.id)) return <section key={stage.id} data-stage={stage.id} className={`kanban-col is-closed${dropState(drag, over, stage.id)}`}><ClosedStage stage={stage} count={items.length} onOpen={onOpenStage} /></section>;
    const sort = sortState[stage.id];
    const activeAt = items.findIndex((task) => String(task.id) === String(activeId));
    return (
      <section key={stage.id} data-tour="kanban.sutun" data-tour-key={stage.id} data-stage={stage.id} className={`kanban-col${dropState(drag, over, stage.id)}`} aria-labelledby={`kanban-${stage.id}`}>
        <StageHead stage={stage} items={items} todayKey={todayKey} sort={sort} onSort={onSort} compact={compact} />
        <ul className="kanban-list">
          <GrowingList items={items} step={30}>{(task, index, drawn) => renderCard(task, index === (activeAt < drawn.length ? Math.max(0, activeAt) : 0), stage)}</GrowingList>
          {!items.length && <li className="kanban-empty">{emptyText}</li>}
        </ul>
      </section>
    );
  });
}

/** Kulvarın bir sütunu; uzun hücre ilk işlerini gösterir, gerisi istenince açılır. */
function LaneCell({ activeId, lane, stage, items, className, renderCard }) {
  const [limit, setLimit] = useState(LANE_CARDS);
  const shown = items.slice(0, limit);
  const more = items.length > limit;
  // Basılan düğme kalkarsa odak ötekine geçer.
  const refocus = useRef(false);
  const moreRef = useRef(null);
  const lessRef = useRef(null);
  const resize = (next) => { refocus.current = true; setLimit(next); };
  useLayoutEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    (moreRef.current || lessRef.current)?.focus({ preventScroll: true });
  }, [limit]);
  const stop = Math.max(0, shown.findIndex((task) => String(task.id) === String(activeId)));
  return (
    <ul className={`kanban-cell${className}`} data-stage={stage.id} data-lane={lane.id} aria-label={`${laneName(lane)}, ${stage.title}: ${items.length} iş`}>
      {shown.map((task, index) => renderCard(task, index === stop, stage, lane))}
      {items.length > LANE_CARDS && (
        <li>
          {more && <button ref={moreRef} type="button" className="btn ghost sm" onClick={() => resize(limit + 100)}>{Math.min(100, items.length - limit)} iş daha</button>}
          {limit > LANE_CARDS && <button ref={lessRef} type="button" className="btn ghost sm" onClick={() => resize(LANE_CARDS)}>Kısalt</button>}
        </li>
      )}
    </ul>
  );
}

const laneNumber = (lane) => lane.person && (lane.person.employeeNo || lane.person.id);
/** Aynı adlı kişiler görünen Sicil ile ayrılır. */
const laneName = (lane) => [lane.title, laneNumber(lane)].filter(Boolean).join(' ');

function LaneTitle({ lane }) {
  return (
    <>
      {lane.person && <Avatar name={lane.title} person={lane.person} size="sm" />}
      {lane.project && <i className="kanban-dot" style={{ background: projectColorVar(lane.project) }} aria-hidden="true" />}
      {lane.priority && <PriorityIcon id={lane.priority} />}
      {lane.code && <span className="plan-code">{lane.code}</span>}
      <b>{lane.title}</b>
      {lane.person && <small>{laneNumber(lane)}</small>}
    </>
  );
}

/** Kulvarlı pano: sütun başlıkları üstte sabit kalır, kulvarlar alt alta kayar. */
export function KanbanLanes({ activeId, scrollRef, lanes, stages, stageOf, groups, closed, sortState, onSort, onOpenStage, todayKey, renderCard, drag, over, compact, limit, activeOf, emptyText }) {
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
      <GrowingList rootRef={scrollRef} items={lanes} step={12}>{(lane) => {
        const open = !folded.has(lane.id);
        const late = countLate(lane.tasks, todayKey);
        const active = lane.person && limit ? activeOf(lane.id) : null;
        return (
          <section key={lane.id} className="kanban-lane" aria-label={laneName(lane)}>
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
                  ? <span key={stage.id} data-stage={stage.id} data-lane={lane.id} className={`kanban-cell is-closed${drag && drag.lane !== lane.id ? '' : dropState(drag, over, `${lane.id}|${stage.id}`)}`}>{lane.tasks.filter((task) => stageOf(task) === stage.id).length || ''}</span>
                  : <LaneCell activeId={activeId} key={stage.id} lane={lane} stage={stage} items={lane.tasks.filter((task) => stageOf(task) === stage.id)} className={drag && drag.lane !== lane.id ? '' : dropState(drag, over, `${lane.id}|${stage.id}`)} renderCard={renderCard} />))}
              </div>
            )}
          </section>
        );
      }}</GrowingList>
      {!lanes.length && <p className="kanban-empty">{emptyText}</p>}
    </div>
  );
}
