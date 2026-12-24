'use client';
import { GrowingList } from '../../components/GrowingList.jsx';
import { useMemo, useRef, useState } from 'react';
import { ActionNotice } from '../../components/ActionNotice.jsx';
import { Icons } from '../../components/icons';
import { EmptyRow, useTableColumns } from '../../components/useTableColumns.jsx';
import { useGizliykenBeklet } from '../../hooks/useGizliykenBeklet.js';
import { parseDate } from '../../scheduling/dates';
import { useAllPeople, useAllProjects, useAllTasks, useCalendars, useTaskActions, useWorkspaceTasks } from '../../state/hooks';
import { TaskListHost } from '../dashboard/TaskListHost.jsx';
import { TaskMark } from '../dashboard/widgets/parts.jsx';
import { LateCount, LoadCell, LoadScale, PersonButton } from '../team/LoadMap.jsx';
import { PersonDetailDialog } from '../team/PersonDetailDialog.jsx';
import { loadMapColumns } from '../team/teamColumns.js';
import { loadFrame, peakShare, tasksByPerson, teamRows, unownedTasks } from '../team/teamLoad.js';
import { useQuickAssign } from '../team/useQuickAssign.js';

/**
 * Projede açık görevi olan kişiler ve sekiz haftalık yükleri. Hesap Ekip sayfasıyla
 * aynıdır: hücredeki sayı kişinin bütün projelerdeki yükü, alt kenarındaki çizgi
 * bu projenin payıdır; açık ve geciken yalnızca bu projeyi sayar.
 *
 * Sekme gizliyken (`active` değilken) sıralama, süzgeç ve süren atama durur; hesap
 * yenilenmez, pencere açılmaz.
 */
export function ProjectTeam({ active = true, todayKey: currentDay }) {
  const directory = useGizliykenBeklet(useAllPeople(), active);
  const tasks = useGizliykenBeklet(useWorkspaceTasks(), active);
  const allTasks = useGizliykenBeklet(useAllTasks(), active);
  const projects = useGizliykenBeklet(useAllProjects(), active);
  const calendars = useGizliykenBeklet(useCalendars(), active);
  const todayKey = useGizliykenBeklet(currentDay, active);
  const { openTask } = useTaskActions();
  const quickAssign = useQuickAssign();
  const today = useMemo(() => parseDate(todayKey), [todayKey]);
  const frame = useMemo(() => loadFrame(today), [today]);
  const [openId, setOpenId] = useState(null);

  const root = useRef(null);
  // Sorumlular bütün rehberde çözülür (yalnız adıyla kayıtlı olan da satır alır), yük ise
  // yalnız bu projenin sorumluları için kurulur. Son işi başka projeye taşınan kişinin
  // açık ayrıntısı boşalmasın diye başka bir kişinin yükü istendiğinde hesaplanır.
  const whole = useMemo(() => {
    const load = (people) => teamRows({ people, directory, projects, calendars, today, tasks: allTasks });
    const owners = tasksByPerson(tasks.filter((task) => task.status !== 'done'), directory);
    const team = load(directory.filter((person) => owners.has(String(person.id))));
    const byPerson = new Map(team.map((row) => [row.person.id, row]));
    const row = (id) => {
      if (!byPerson.has(id)) byPerson.set(id, load(directory.filter((person) => person.id === id))[0]);
      return byPerson.get(id);
    };
    return { team, row };
  }, [directory, projects, calendars, today, allTasks, tasks]);
  const rows = useMemo(() => {
    const ids = new Set(tasks.map((task) => String(task.id)));
    const inProject = (task) => ids.has(String(task.id));
    return whole.team.flatMap((row) => {
      const open = row.open.filter(inProject);
      if (!open.length) return [];
      return [{ ...row, open, late: row.late.filter(inProject), share: peakShare(row, inProject) }];
    });
  }, [tasks, whole]);
  const table = useTableColumns(rows, useMemo(() => loadMapColumns(frame), [frame]), { initialSort: { key: 'open', dir: 'desc' }, referenceDay: today });
  const unowned = useMemo(() => unownedTasks(tasks), [tasks]);
  const unseen = useMemo(() => {
    const seen = new Map();
    for (const row of rows) for (const task of row.open) seen.set(task.id, (seen.get(task.id) || 0) + 1);
    return tasks.filter((task) => task.status !== 'done'
      && Math.max(Number(task.assigneeCount ?? 0), task.assigneeIds?.length || 0, task.sorumlu?.length || 0) > (seen.get(task.id) || 0)).length;
  }, [rows, tasks]);
  const byId = (id) => rows.find((row) => row.person.id === id);
  const model = { frame, unowned, row: whole.row, projectLate: (id) => byId(id)?.late };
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
        <table className="widget-table team-map" aria-rowcount={table.rows.length + 1}>
          <caption className="sr-only">Projede açık görevi olan kişilerin önümüzdeki sekiz haftadaki yükü</caption>
          <thead><tr aria-rowindex={1}>{['name', 'open', 'late', ...frame.weeks.map((week) => `week${week.index}`)].map(table.heading)}</tr></thead>
          <tbody>
            <GrowingList manual rootRef={root} tableColumns={3 + frame.weeks.length} items={table.rows} step={30}>{(row, index) => (
              <tr key={row.person.id} aria-rowindex={index + 2}>
                <td><PersonButton row={row} note={row.person.role || row.person.employeeNo || row.person.id} open={openId === row.person.id} onOpen={setOpenId} /></td>
                <td data-align="number"><b>{row.open.length}</b></td>
                <td data-align="number"><LateCount row={row} /></td>
                {frame.weeks.map((week) => <LoadCell key={+week.start} row={row} week={week} share={row.share[week.index]} />)}
              </tr>
            )}</GrowingList>
            {!rows.length && <EmptyRow table={table} columns={3 + frame.weeks.length}>{unseen ? 'Açık görevlerin sorumlu bilgileri görünmüyor.' : 'Bu projede açık görevi olan kişi yok.'}</EmptyRow>}
            {rows.length > 0 && !table.rows.length && <EmptyRow table={table} columns={3 + frame.weeks.length} />}
          </tbody>
        </table>
        {rows.length > 0 && unseen > 0 && <p className="project-note"><Icons.Lock size={13} aria-hidden="true" /> {unseen} açık görevin sorumlularından bir bölümü görünmüyor; onların yükü tabloda yer almaz.</p>}
        <div className="team-legend">
          <span>Kişinin bütün projelerde aynı gün taşıdığı en çok iş</span>
          <LoadScale />
          <span><span className="team-share" aria-hidden="true" /> Bu projenin payı</span>
          {unowned.length > 0 && <TaskMark className="project-unowned" title="Sorumlusu olmayan işler" items={unowned} find={(list) => list.unowned}>{unowned.length} işin sorumlusu yok</TaskMark>}
        </div>
      </div>
      {active && person && <PersonDetailDialog row={person} frame={frame} quickAssign={quickAssign} onClose={() => setOpenId(null)} onOpenTask={openFromTeam} />}
    </TaskListHost>
  );
}
