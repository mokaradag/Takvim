'use client';
import { GrowingList } from '../../components/GrowingList.jsx';
import { useMemo, useRef, useState } from 'react';
import { ActionNotice } from '../../components/ActionNotice.jsx';
import { EmptyRow, useTableColumns } from '../../components/useTableColumns.jsx';
import { parseDate } from '../../scheduling/dates';
import { useAllPeople, useAllProjects, useAllTasks, useCalendars, useTaskActions, useWorkspacePeople, useWorkspaceTasks } from '../../state/hooks';
import { TaskListHost } from '../dashboard/TaskListHost.jsx';
import { TaskMark } from '../dashboard/widgets/parts.jsx';
import { LateCount, LoadCell, LoadScale, PersonButton } from '../team/LoadMap.jsx';
import { PersonDetailDialog } from '../team/PersonDetailDialog.jsx';
import { loadMapColumns } from '../team/teamColumns.js';
import { loadFrame, teamRows, unownedTasks } from '../team/teamLoad.js';
import { useQuickAssign } from '../team/useQuickAssign.js';

/**
 * Projede açık görevi olan kişiler ve sekiz haftalık yükleri. Hesap Ekip sayfasıyla
 * aynıdır: hücredeki sayı kişinin bütün projelerdeki yükü, alt kenarındaki çizgi
 * bu projenin payıdır; açık ve geciken yalnızca bu projeyi sayar.
 */
export function ProjectTeam({ todayKey }) {
  const directory = useAllPeople();
  const people = useWorkspacePeople();
  const tasks = useWorkspaceTasks();
  const allTasks = useAllTasks();
  const projects = useAllProjects();
  const calendars = useCalendars();
  const { openTask } = useTaskActions();
  const quickAssign = useQuickAssign();
  const today = useMemo(() => parseDate(todayKey), [todayKey]);
  const frame = useMemo(() => loadFrame(today), [today]);
  const [openId, setOpenId] = useState(null);

  const root = useRef(null);
  const whole = useMemo(() => new Map(teamRows({ people, directory, projects, calendars, today, tasks: allTasks })
    .map((row) => [row.person.id, row])), [people, directory, projects, calendars, today, allTasks]);
  const rows = useMemo(() => {
    const ids = new Set(tasks.map((task) => String(task.id)));
    const inProject = (task) => ids.has(String(task.id));
    return [...whole.values()].flatMap((row) => {
      const open = row.open.filter(inProject);
      if (!open.length) return [];
      const share = row.weeks.map((week) => row.daily[week.peakDay].filter(inProject).length);
      return [{ ...row, open, late: row.late.filter(inProject), share }];
    });
  }, [tasks, whole]);
  const table = useTableColumns(rows, useMemo(() => loadMapColumns(frame), [frame]), { initialSort: { key: 'open', dir: 'desc' }, referenceDay: today });
  const unowned = useMemo(() => unownedTasks(tasks), [tasks]);
  const byId = (id) => rows.find((row) => row.person.id === id);
  const model = { frame, unowned, row: (id) => whole.get(id), projectLate: (id) => byId(id)?.late };
  const person = openId != null && model.row(openId);

  const openFromTeam = async (task) => {
    const result = await openTask(task);
    if (result?.ok !== false) setOpenId((current) => current === openId ? null : current);
    return result;
  };
  return (
    <TaskListHost today={today} tasks={allTasks} model={model} onOpenTask={openFromTeam}>
      <ActionNotice notice={quickAssign.notice} onDismiss={quickAssign.dismiss} />
      <div ref={root} className="team-surface project-team">
        <table className="widget-table team-map">
          <caption className="sr-only">Projede açık görevi olan kişilerin önümüzdeki sekiz haftadaki yükü</caption>
          <thead><tr>{['name', 'open', 'late', ...frame.weeks.map((week) => `week${week.index}`)].map(table.heading)}</tr></thead>
          <tbody>
            <GrowingList rootRef={root} tableColumns={3 + frame.weeks.length} items={table.rows} step={30}>{(row) => (
              <tr key={row.person.id}>
                <td><PersonButton row={row} note={row.person.role || row.person.employeeNo || row.person.id} open={openId === row.person.id} onOpen={setOpenId} /></td>
                <td data-align="number"><b>{row.open.length}</b></td>
                <td data-align="number"><LateCount row={row} /></td>
                {frame.weeks.map((week) => <LoadCell key={+week.start} row={row} week={week} share={row.share[week.index]} />)}
              </tr>
            )}</GrowingList>
            {!rows.length && <EmptyRow table={table} columns={3 + frame.weeks.length}>{tasks.some((task) => task.status !== 'done' && (task.assigneeCount || task.assigneeIds?.length || task.sorumlu?.length)) ? 'Açık görevlerin sorumlu bilgileri görünmüyor.' : 'Bu projede açık görevi olan kişi yok.'}</EmptyRow>}
            {rows.length > 0 && !table.rows.length && <EmptyRow table={table} columns={3 + frame.weeks.length} />}
          </tbody>
        </table>
        <div className="team-legend">
          <span>Kişinin bütün projelerde aynı gün taşıdığı en çok iş</span>
          <LoadScale />
          <span><span className="team-share" aria-hidden="true" /> Bu projenin payı</span>
          {unowned.length > 0 && <TaskMark className="project-unowned" title="Sorumlusu olmayan işler" items={unowned} find={(list) => list.unowned}>{unowned.length} işin sorumlusu yok</TaskMark>}
        </div>
      </div>
      {person && <PersonDetailDialog row={person} frame={frame} quickAssign={quickAssign} onClose={() => setOpenId(null)} onOpenTask={openFromTeam} />}
    </TaskListHost>
  );
}
