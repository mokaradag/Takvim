'use client';
import { resolvePriority } from '../../domain/constants/index.js';
import { useMemo } from 'react';
import { TooltipRow } from '../../components/ui-extras';
import { useTodayKey } from '../../hooks/useTodayKey.js';
import { fmt } from '../../scheduling/dates';
import { useAllProjects, useCalendars } from '../../state/hooks';
import { taskProgressValue } from '../tasks/taskDisplayValues.js';
import { TaskDateStrip } from '../task-detail/TaskDateStrip.jsx';
import { GanttAssignees } from './GanttAssignees.jsx';
import { dateRange, daysText, taskFigures } from './ganttFigures.js';

/** Çubuğun ipucu: tarihleri tek ölçekte gösterir, altında plan ve kritik yol değerlerini yazar. */
export function GanttTaskTip({ task, schedule, snapshot, place, todayKey: referenceDay }) {
  const projects = useAllProjects();
  const calendars = useCalendars();
  const currentDay = useTodayKey();
  const todayKey = referenceDay || currentDay;
  const figures = useMemo(
    () => taskFigures(task, { schedule, snapshot, projects, calendars, todayKey }),
    [task, schedule, snapshot, projects, calendars, todayKey]
  );
  return (
    <div className="gantt-tip">
      {place && <p>{place}</p>}
      <TaskDateStrip referenceDay={todayKey} ticks={4} task={task} calendar={figures.calendar} baseline={snapshot} />
      <TooltipRow label="Öncelik">{resolvePriority(task.priority).label}</TooltipRow>
      <TooltipRow label="Durum" late={figures.status.id === 'overdue'}>{figures.status.label}, %{taskProgressValue(task)}</TooltipRow>
      <TooltipRow label={task.milestone ? 'Kilometre taşı' : 'Plan'}>{dateRange(task.plannedStart, task.plannedFinish)}{figures.duration != null && `, ${daysText(figures.duration)}`}</TooltipRow>
      {task.targetFinish && <TooltipRow label="Termin" late={figures.lateDays > 0}>{fmt(task.targetFinish, 'dd MMM yyyy')}{figures.lateDays > 0 && `, ${daysText(figures.lateDays, 'gün')} geçti`}</TooltipRow>}
      {figures.variance && <TooltipRow label="Baz plana göre">{figures.variance}</TooltipRow>}
      {schedule && (
        <>
          <div className="rt-sep" />
          <TooltipRow label="En erken">{dateRange(schedule.earlyStart, schedule.earlyFinish)}</TooltipRow>
          <TooltipRow label="En geç">{dateRange(schedule.lateStart, schedule.lateFinish)}</TooltipRow>
          <TooltipRow label="Toplam bolluk">{figures.float}</TooltipRow>
          <TooltipRow label="Serbest bolluk">{daysText(schedule.freeFloatDays)}</TooltipRow>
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
      <TooltipRow label="Görev">{summary.total}, {summary.done} tamamlandı</TooltipRow>
      {summary.progress != null && <TooltipRow label="İlerleme">%{summary.progress}</TooltipRow>}
      {summary.fill != null && summary.fill !== summary.progress && <TooltipRow label="Planlanan iş">%{summary.fill}</TooltipRow>}
      <TooltipRow label="Plan">{dateRange(summary.start, summary.finish)}</TooltipRow>
      {summary.critical > 0 && <TooltipRow label="Kritik yolda">{summary.critical}</TooltipRow>}
    </>
  );
}
