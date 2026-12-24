'use client';
import { useMemo, useRef } from 'react';
import { GrowingList } from '../../components/GrowingList.jsx';
import { Icons } from '../../components/icons';
import { StatusIcon } from '../../components/ui';
import { fmt } from '../../scheduling/dates';
import { getStatus } from '../../scheduling/metrics';
import { dateRange, varianceText } from '../gantt/ganttFigures.js';
import { taskProgressValue } from '../tasks/taskDisplayValues.js';

const Fact = ({ label, late, children }) => <div><dt>{label}</dt><dd className={late ? 'is-late' : undefined}>{children}</dd></div>;

const byStart = (a, b) => String(a.plannedStart || '9').localeCompare(String(b.plannedStart || '9')) || a.task.localeCompare(b.task, 'tr');

/** Odak düzeninde seçili düğüm: toplamları, eylemleri ve altındaki bütün görevler. */
export function WbsNodePanel({ available, node, path, figures, nodes, tasks, todayKey, actions, onOpenTask }) {
  const root = useRef(null);
  const branch = useMemo(() => tasks.filter((task) => nodes.has(task.wbsId)).sort(byStart), [tasks, nodes]);
  const source = [node.outlineCode && `PYP ${node.outlineCode}`, node.elementTypeCode, node.statusCode].filter(Boolean).join(', ');
  return (
    <section ref={root} className="wbs-panel" aria-label={node.name}>
      <header>
        {path && <p>{path}</p>}
        <h2><span className="plan-code">{node.code}</span> {node.name}</h2>
        <dl>
          <Fact label="Görev">{figures.total}</Fact>
          {figures.progress != null && <Fact label="Tamamlanma">%{figures.progress}</Fact>}
          <Fact label="Geciken" late={figures.late > 0}>{figures.late}</Fact>
          <Fact label="Kritik yolda">{available ? figures.critical : 'Hesaplanamadı'}</Fact>
          {figures.start && <Fact label="Plan">{dateRange(figures.start, figures.finish)}</Fact>}
          {figures.variance != null && <Fact label="Baz plana göre">{varianceText(figures.variance)}</Fact>}
          {source && <Fact label="Kaynak">{source}</Fact>}
        </dl>
        {actions.length > 0 && (
          <div className="wbs-panel-actions">
            {actions.map(({ label, icon: Icon, tone, onSelect }) => (
              <button key={label} type="button" className="btn sm" onClick={(event) => onSelect(event.currentTarget)}><Icon size={14} className={`tone-${tone}`} aria-hidden="true" /> {label}</button>
            ))}
          </div>
        )}
      </header>
      {branch.length ? (
        <ul key={node.id}>
          <GrowingList rootRef={root} items={branch}>{(task) => {
            const status = getStatus(task, todayKey);
            return (
              <li key={task.id}>
                <button type="button" onClick={() => onOpenTask(task)}>
                  {task.milestone ? <Icons.Diamond size={14} aria-label="Kilometre taşı" /> : <StatusIcon id={status.id} size={14} />}
                  <span>{task.task}<span className="sr-only">, {status.label}</span></span>
                  {task.wbsId !== node.id && <small className="wbs-panel-code">{nodes.get(task.wbsId)}</small>}
                  <small className="wbs-panel-person">{task.sorumlu?.[0]}{task.sorumlu?.length > 1 && ` +${task.sorumlu.length - 1}`}</small>
                  <small className={status.id === 'overdue' ? 'is-late' : undefined}>{task.plannedFinish && fmt(task.plannedFinish, 'dd MMM yyyy')}</small>
                  <small>%{taskProgressValue(task)}</small>
                </button>
              </li>
            );
          }}</GrowingList>
        </ul>
      ) : <p className="wbs-panel-empty">Bu dalda görev yok.</p>}
    </section>
  );
}
