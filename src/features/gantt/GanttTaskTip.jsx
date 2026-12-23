'use client';
import { useMemo } from 'react';
import { useTodayKey } from '../../hooks/useTodayKey.js';
import { fmt } from '../../scheduling/dates';
import { useAllProjects, useCalendars } from '../../state/hooks';
import { taskProgressValue } from '../tasks/taskDisplayValues.js';
import { TaskDateStrip } from '../task-detail/TaskDateStrip.jsx';
import { GanttAssignees } from './GanttAssignees.jsx';
import { dateRange, daysText, taskFigures } from './ganttFigures.js';

const Row = ({ label, late, children }) => (
  <div className="rt-row"><span className="rt-label">{label}</span><span className={`rt-val${late ? ' is-late' : ''}`}>{children}</span></div>
);

/** Çubuğun ipucu: tarihleri tek ölçekte gösterir, altında plan ve kritik yol değerlerini yazar. */
export function GanttTaskTip({ task, schedule, snapshot, place }) {
  const projects = useAllProjects();
  const calendars = useCalendars();
  const todayKey = useTodayKey();
  const figures = useMemo(
    () => taskFigures(task, { schedule, snapshot, projects, calendars, todayKey }),
    [task, schedule, snapshot, projects, calendars, todayKey]
  );
  return (
    <div className="gantt-tip">
      {place && <p>{place}</p>}
      <TaskDateStrip ticks={4} task={task} calendar={figures.calendar} baseline={snapshot} />
      <Row label="Durum" late={figures.status.id === 'overdue'}>{figures.status.label}, %{taskProgressValue(task)}</Row>
      <Row label={task.milestone ? 'Kilometre taşı' : 'Plan'}>{dateRange(task.plannedStart, task.plannedFinish)}{figures.duration != null && `, ${daysText(figures.duration)}`}</Row>
      {task.targetFinish && <Row label="Termin" late={figures.lateDays > 0}>{fmt(task.targetFinish, 'dd MMM yyyy')}{figures.lateDays > 0 && `, ${daysText(figures.lateDays, 'gün')} geçti`}</Row>}
      {figures.variance && <Row label="Baz plana göre">{figures.variance}</Row>}
      {schedule && (
        <>
          <div className="rt-sep" />
          <Row label="En erken">{dateRange(schedule.earlyStart, schedule.earlyFinish)}</Row>
          <Row label="En geç">{dateRange(schedule.lateStart, schedule.lateFinish)}</Row>
          <Row label="Toplam bolluk">{figures.float}</Row>
          <Row label="Serbest bolluk">{daysText(schedule.freeFloatDays)}</Row>
        </>
      )}
      <div className="rt-sep" />
      <GanttAssignees task={task} />
    </div>
  );
}

/** Dalın ipucu: altındaki bütün görevlerin toplamı. */
export function GanttBranchTip({ summary }) {
  return (
    <>
      <Row label="Görev">{summary.total}, {summary.done} tamamlandı</Row>
      {summary.progress != null && <Row label="İlerleme">%{summary.progress}</Row>}
      <Row label="Plan">{dateRange(summary.start, summary.finish)}</Row>
      {summary.critical > 0 && <Row label="Kritik yolda">{summary.critical}</Row>}
    </>
  );
}
