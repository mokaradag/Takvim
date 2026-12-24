'use client';
import { useMemo } from 'react';
import { useTodayKey } from '../../hooks/useTodayKey.js';
import { DEFAULT_CALENDAR, resolveProjectCalendar } from '../../scheduling/calendars';
import { parseDate } from '../../scheduling/dates';
import { useAppState } from '../../state/AppStateProvider';
import { useAllPeople, useAllProjects, useCalendars, usePortfolioSchedule, useTaskActions, useTasks } from '../../state/hooks';
import { homeCalendar } from './homeMetrics.js';

/**
 * Bileşen panolarının ortak kaynağı: çalışma alanının yetkili görevleri, kişileri,
 * projeleri, takvimi ve planı. Sayfa bunun üstüne kendi süzülmüş görevlerini
 * (`tasks`, `horizonTasks`) ekler; yeni veri istenmez.
 *
 * Gün sınırı izlenir: sayfa gece yarısını açık geçtiğinde yeniden çizilir ve
 * tarihe duyarlı bütün ölçümler tazelenir.
 */
export function useBoardData() {
  const workspaceTasks = useTasks();
  const people = useAllPeople();
  const projects = useAllProjects();
  const calendars = useCalendars();
  const schedule = usePortfolioSchedule();
  const { workspace, currentUser, baselines, taskBaselineSnapshots: snapshots } = useAppState();
  const { openTask } = useTaskActions();
  const todayKey = useTodayKey(DEFAULT_CALENDAR.timezone);
  const today = useMemo(() => parseDate(todayKey), [todayKey]);
  const selectedProject = workspace?.selectedProject;
  const currentUserId = currentUser?.id;
  return useMemo(() => ({
    workspaceTasks, people, projects, calendars, schedule, baselines, snapshots, today, currentUserId, openTask,
    calendar: resolveProjectCalendar(selectedProject, calendars, homeCalendar(calendars)),
    historyMissing: Boolean(schedule?.warnings?.some((warning) => warning.code === 'HISTORY_REQUIRED'
      && (!selectedProject || String(warning.projectId) === String(selectedProject.id))))
  }), [workspaceTasks, people, projects, calendars, schedule, baselines, snapshots, today, currentUserId, openTask, selectedProject]);
}
