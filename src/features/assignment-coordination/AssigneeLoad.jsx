'use client';
import { DEFAULT_CALENDAR } from '../../scheduling/calendars/index.js';
import { useMemo } from 'react';
import { useTodayKey } from '../../hooks/useTodayKey.js';
import { parseDate } from '../../scheduling/dates/index.js';
import { useAllPeople, useAllProjects, useAllTasks, useCalendars } from '../../state/hooks/index.js';
import { LoadSpark } from '../team/PersonDesk.jsx';
import { teamRows } from '../team/teamLoad.js';

/** Görevlendirilecek kişinin, karar verenin zaten görebildiği işlerden hesaplanan yükü. */
export function AssigneeLoad({ sicil }) {
  const people = useAllPeople();
  const tasks = useAllTasks();
  const projects = useAllProjects();
  const calendars = useCalendars();
  const todayKey = useTodayKey(DEFAULT_CALENDAR.timezone);
  const row = useMemo(() => {
    const person = people?.find((item) => String(item.employeeNo ?? item.id) === String(sicil));
    if (!person || !tasks?.length) return null;
    return teamRows({ people: [person], tasks, projects, calendars, today: parseDate(todayKey) })[0];
  }, [people, tasks, projects, calendars, todayKey, sicil]);
  if (!row?.open.length) return null;
  return (
    <span className="assignee-load">
      <LoadSpark row={row} />
      Görebildiğiniz {row.open.length} açık iş{row.late.length > 0 && `, ${row.late.length} geciken`}
    </span>
  );
}
