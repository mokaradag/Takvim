'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTodayKey } from '../../hooks/useTodayKey.js';
import { parseDate } from '../../scheduling/dates';
import { useAppState } from '../../state/AppStateProvider';
import {
  useAllPeople, useAllTasks, useAssignmentScopeSicils, useNotificationSummary, useScheduleRequestSummary
} from '../../state/hooks';
import { homeTeamIds } from '../dashboard/homeFocus.js';
import { notificationCenterCounts } from '../notifications/notificationCenterItems.js';
import { buildDailyBrief, dailyBriefDue, markDailyBriefShown } from './dailyBrief.js';

/**
 * Günün özetinin açılış kararı.
 *
 * Karar uygulama açılırken bir kez verilir. Sonradan gelen bir kayıt özeti
 * çalışan kullanıcının önüne açmaz.
 */
export function useDailyBrief({ enabled }) {
  const tasks = useAllTasks();
  const people = useAllPeople();
  const assignmentScopeSicils = useAssignmentScopeSicils();
  const scheduleSummary = useScheduleRequestSummary();
  const notificationSummary = useNotificationSummary();
  const { currentUser, isExecutive } = useAppState();
  const todayKey = useTodayKey();
  const [due, setDue] = useState(() => enabled && dailyBriefDue(todayKey));

  const brief = useMemo(() => (due ? buildDailyBrief({
    tasks,
    people,
    currentUserId: currentUser?.id,
    teamIds: homeTeamIds({ currentUser, people, assignmentScopeSicils }),
    manager: isExecutive,
    pendingDecisions: notificationCenterCounts(scheduleSummary, notificationSummary).pendingCount,
    today: parseDate(todayKey)
  }) : null), [due, tasks, people, currentUser, assignmentScopeSicils, isExecutive, scheduleSummary, notificationSummary, todayKey]);

  const close = useCallback(() => setDue(false), []);
  useEffect(() => {
    if (!due) return;
    if (brief) markDailyBriefShown(todayKey);
    else setDue(false);
  }, [brief, due, todayKey]);

  return { brief, close };
}
