'use client';
import { useMemo } from 'react';
import { Icons } from '../../components/icons';
import { StatusIcon } from '../../components/ui';
import { diffDays, fmt, fmtAxisDate } from '../../scheduling/dates';
import { getStatus } from '../../scheduling/metrics';
import { depId } from '../../scheduling/dependencies';
import { taskProgressValue } from '../tasks/taskDisplayValues.js';
import { axisRange, daysText, taskFigures } from './ganttFigures.js';

const Fact = ({ label, late, children }) => <span>{label} <b className={late ? 'is-late' : undefined}>{children}</b></span>;
const LIST_LENGTH = 4;

function TaskActions({ actions, primary }) {
  return (
    <div className="gantt-task-actions">
      <button type="button" className={`btn sm${primary ? ' primary' : ''}`} onClick={actions.open}>Görevi aç</button>
      {actions.edit && <button type="button" className="btn sm" onClick={(event) => actions.edit(event.currentTarget)}>Tarihleri değiştir</button>}
      {actions.move && <button type="button" className="btn sm" onClick={(event) => actions.move(event.currentTarget)}>Taşı</button>}
      <button type="button" className="icon-btn" aria-label="Seçimi kaldır" onClick={actions.clear}><Icons.Close size={14} /></button>
    </div>
  );
}

/** Cetvel düzeninin alt satırı: seçim yokken planın toplamı, seçiliyken görevin kritik yol değerleri. */
export function GanttFootline({ task, schedule, snapshot, totals, context, actions }) {
  if (!task) {
    return (
      <footer className="plan-footline">
        <Fact label="Görev">{totals.total}</Fact>
        {totals.progress != null && <Fact label="İlerleme">%{totals.progress}</Fact>}
        <Fact label="Kritik açık">{totals.incomplete ? (totals.critical ? `En az ${totals.critical}` : 'Hesaplanamadı') : totals.critical}</Fact>
        <Fact label="Geciken" late={totals.late > 0}>{totals.late}</Fact>
        {totals.finish && <Fact label="Planlanan bitiş">{fmt(totals.finish, 'dd MMM yyyy')}</Fact>}
        {totals.variance && <Fact label="Baz plana göre">{totals.variance}</Fact>}
      </footer>
    );
  }
  const figures = taskFigures(task, { schedule, snapshot, ...context });
  return (
    <footer className="plan-footline">
      <strong>{task.task}</strong>
      {schedule && <Fact label="En erken">{axisRange(schedule.earlyStart, schedule.earlyFinish)}</Fact>}
      {schedule && <Fact label="En geç">{axisRange(schedule.lateStart, schedule.lateFinish)}</Fact>}
      {schedule && <Fact label="Serbest bolluk">{daysText(schedule.freeFloatDays)}</Fact>}
      {figures.variance && snapshot.plannedFinish !== task.plannedFinish && <Fact label="Baz plana göre">{figures.variance}</Fact>}
      <TaskActions actions={actions} />
    </footer>
  );
}

function TaskList({ title, items, empty, note, onSelect, value }) {
  return (
    <div>
      <h3>{title}</h3>
      {items.length ? (
        <ul>
          {items.slice(0, LIST_LENGTH).map((item) => (
            <li key={`${item.note || ''}${item.task.id}`}>
              <button type="button" onClick={() => onSelect(item.task.id)}>
                {item.note ? <em>{item.note}</em> : <StatusIcon id={item.status} size={14} />}
                <span>{item.task.task}</span>
                <small>{value(item)}</small>
              </button>
            </li>
          ))}
          {items.length > LIST_LENGTH && <li className="is-more">{items.length - LIST_LENGTH} görev daha</li>}
        </ul>
      ) : <p>{empty}</p>}
      {note && items.length > 0 && <p>{note}</p>}
    </div>
  );
}

/** Odak düzeninin alt bölümü: seçim yokken dikkat isteyen işler, seçiliyken görevin tarihleri ve zinciri. */
export function GanttDock({ task, tasks, taskById, successors, schedules, snapshots, totals, context, actions, onSelect }) {
  const lists = useMemo(() => {
    if (task) return null;
    const open = tasks.filter((item) => item.status !== 'done');
    const late = open.filter((item) => getStatus(item, context.todayKey).id === 'overdue')
      .sort((a, b) => (a.targetFinish < b.targetFinish ? -1 : 1)).map((item) => ({ task: item, status: 'overdue' }));
    const next = open.filter((item) => schedules[item.id]?.isCritical && item.plannedFinish)
      .sort((a, b) => (a.plannedFinish < b.plannedFinish ? -1 : 1)).map((item) => ({ task: item, status: getStatus(item, context.todayKey).id }));
    return { late, next };
  }, [tasks, schedules, context.todayKey, task]);
  if (!task) {
    const { late, next } = lists;
    return (
      <section className="gantt-dock" aria-label="Plan özeti">
        <div>
          <h2>{totals.total} görev{totals.progress != null && `, %${totals.progress} tamamlandı`}</h2>
          {totals.finish && <p>Planlanan bitiş {fmt(totals.finish, 'dd MMM yyyy')}.{totals.variance && ` Baz plana göre ${totals.variance.toLocaleLowerCase('tr')}.`}</p>}
        </div>
        <TaskList title="Geciken" items={late} empty="Geciken görev yok." onSelect={onSelect} value={({ task: item }) => `${diffDays(context.todayKey, item.targetFinish)} gün`} />
        <TaskList title="Kritik yolda sıradaki" items={next} empty={totals.incomplete ? 'Kritik yol hesaplanamadı.' : 'Kritik yolda açık görev yok.'} note={totals.incomplete && 'Bazı görevlerin kritik yolu hesaplanamadı; liste eksik olabilir.'} onSelect={onSelect} value={({ task: item }) => fmtAxisDate(item.plannedFinish)} />
      </section>
    );
  }
  const schedule = schedules[task.id];
  const snapshot = snapshots.get(task.id);
  const figures = taskFigures(task, { schedule, snapshot, ...context });
  const chain = [
    ...(task.deps || []).map((dependency) => taskById.get(String(depId(dependency)))).filter(Boolean).map((item) => ({ task: item, note: 'Önce' })),
    ...(successors.get(String(task.id)) || []).map(({ task: item }) => ({ task: item, note: 'Sonra' }))
  ];
  const dates = [
    ['Plan', task.plannedStart, task.plannedFinish],
    snapshot && ['Baz plan', snapshot.plannedStart, snapshot.plannedFinish],
    schedule && ['En erken', schedule.earlyStart, schedule.earlyFinish],
    schedule && ['En geç', schedule.lateStart, schedule.lateFinish],
    task.targetFinish && ['Termin', null, task.targetFinish]
  ].filter(Boolean);
  return (
    <section className="gantt-dock" aria-label="Seçili görev">
      <div>
        <h2>{task.task}</h2>
        <p>{figures.status.label}, %{taskProgressValue(task)}{task.sorumlu?.length ? `. ${task.sorumlu.join(', ')}` : ''}</p>
        {figures.float && <p>{schedule.isCritical ? 'Kritik yolda; gecikmesi proje bitişini kaydırır.' : `Proje bitişini etkilemeden ${figures.float} kayabilir.`}</p>}
        <TaskActions actions={actions} primary />
      </div>
      <div>
        <table>
          <caption className="sr-only">Görevin tarihleri</caption>
          <thead><tr><th scope="col"><span className="sr-only">Tarih türü</span></th><th scope="col">Başlangıç</th><th scope="col">Bitiş</th></tr></thead>
          <tbody>
            {dates.map(([label, start, finish]) => (
              <tr key={label} className={label === 'Termin' && figures.lateDays ? 'is-late' : undefined}>
                <th scope="row">{label}</th><td>{start ? fmt(start, 'dd MMM yyyy') : ''}</td><td>{finish ? fmt(finish, 'dd MMM yyyy') : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <TaskList title="Bağlı görevler" items={chain} empty={task.deps?.length || context.successors.get(String(task.id))?.length ? 'Bağlı görev bu görünümde bulunmuyor.' : 'Bağlı görev yok.'} onSelect={onSelect} value={({ task: item }) => (item.plannedFinish ? fmtAxisDate(item.plannedFinish) : '—')} />
    </section>
  );
}
