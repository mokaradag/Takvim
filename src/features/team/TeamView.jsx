'use client';
import { useCallback, useMemo, useRef, useState } from 'react';
import { Icons } from '../../components/icons';
import { useTableColumns } from '../../components/useTableColumns.jsx';
import {
  applyOrgSelection, createEmptyOrgFilter, hasOrgSelection, matchesOrgFilter, organizationValue, orgLevelOptions,
  pruneOrgSelectionForPeople
} from '../../domain/organization/organizationHierarchy.js';
import { useMediaQuery } from '../../hooks/useMediaQuery.js';
import { useTodayKey } from '../../hooks/useTodayKey';
import { DEFAULT_CALENDAR } from '../../scheduling/calendars';
import { parseDate } from '../../scheduling/dates';
import { useAllProjects, useCalendars, useCurrentUser, usePeople, useTaskActions, useTasks } from '../../state/hooks';
import { KpiTaskModal } from '../dashboard/KpiTaskModal.jsx';
import { HomeProvider } from '../dashboard/widgets/parts.jsx';
import { LoadMap } from './LoadMap.jsx';
import { PeopleTable } from './PeopleTable.jsx';
import { PersonDesk } from './PersonDesk.jsx';
import { PersonDetailDialog } from './PersonDetailDialog.jsx';
import { PersonSummary } from './PersonSummary.jsx';
import { TeamDirectory, useDirectoryTable } from './TeamDirectory.jsx';
import { ActionNotice } from '../../components/ActionNotice.jsx';
import { ORG_LEVELS as LEVELS, TeamFacts, TeamToolbar, UnownedPool } from './TeamParts.jsx';
import { loadMapColumns, peopleColumns } from './teamColumns.js';
import { loadFrame, ownOrgFilter, personSearchText, teamRows, teamUnitId, unownedTasks } from './teamLoad.js';
import { resolveTeamView } from './teamViews.js';
import { useQuickAssign } from './useQuickAssign.js';

const PERSON_PAGE_SIZE = 80;
/** Kişi özetinin haritayı ezmeden yanında durduğu en dar ekran. */
const SIDE_PANEL_QUERY = '(min-width: 1180px)';

const distinct = (rows, field) => [...new Set(rows.flatMap((row) => row[field]))];

/**
 * Ekip: kimin üzerinde ne kadar iş var, hangi hafta doluyor, hangi işin sahibi
 * yok. Üç görünüm aynı kişileri ve aynı süzgeçleri kullanır; sayılar yalnızca
 * kullanıcının yetkili olduğu görevlerden hesaplanır.
 */
export function TeamView({ view: viewPreference = 'harita', onViewChange }) {
  const tasks = useTasks();
  const people = usePeople();
  const projects = useAllProjects();
  const calendars = useCalendars();
  const currentUser = useCurrentUser();
  const { openTask } = useTaskActions();
  const quickAssign = useQuickAssign();
  const view = resolveTeamView(viewPreference);
  const roomForPanel = useMediaQuery(SIDE_PANEL_QUERY);
  const todayKey = useTodayKey(DEFAULT_CALENDAR.timezone);
  const today = useMemo(() => parseDate(todayKey), [todayKey]);
  const frame = useMemo(() => loadFrame(today), [today]);

  const [query, setQuery] = useState('');
  const [orgSelection, setOrgFilter] = useState(() => ownOrgFilter(people, currentUser?.id));
  // Çalışma alanı değişince o alanda bulunmayan birim seçili kalmaz.
  const orgFilter = useMemo(() => pruneOrgSelectionForPeople(orgSelection, people), [orgSelection, people]);
  // Açık kişi KİMLİKLE tutulur: görev kaydedilince özet de tazelenir.
  const [openPersonId, setOpenPersonId] = useState(null);
  const searchRef = useRef(null);
  const openerRef = useRef(null);
  const [detail, setDetail] = useState(null);

  const rows = useMemo(() => teamRows({ people, tasks, projects, calendars, today }), [people, tasks, projects, calendars, today]);
  const scoped = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase('tr-TR');
    return rows.filter(({ person }) => matchesOrgFilter(person, orgFilter) && (!needle || personSearchText(person).includes(needle)));
  }, [rows, query, orgFilter]);
  const options = useMemo(
    () => Object.fromEntries(LEVELS.map(([level]) => [level, orgLevelOptions(people, level, orgFilter)])),
    [people, orgFilter]
  );
  const usedLevels = useMemo(
    () => LEVELS.map(([level]) => level).filter((level) => people.some((person) => organizationValue(person, level))),
    [people]
  );
  /* Kurumsal düzey seçimi TEK giriş noktasından geçer: araç çubuğundaki liste de
     tablo başlığı da aynı durumu günceller. */
  const selectOrgLevel = useCallback(
    (level) => (value) => setOrgFilter(applyOrgSelection(orgFilter, level, value)),
    [orgFilter]
  );
  const columns = useMemo(() => {
    if (view === 'harita') return loadMapColumns(frame);
    if (view === 'masa') return loadMapColumns(frame).slice(0, 3);
    return view === 'tablo'
      ? peopleColumns(orgFilter, (level) => ({
        value: orgFilter[level],
        onChange: selectOrgLevel(level),
        options: [{ value: '', label: LEVELS.find(([id]) => id === level)[2] }, ...options[level]]
      }), usedLevels)
      : [];
  }, [view, frame, orgFilter, options, selectOrgLevel, usedLevels]);
  const table = useTableColumns(scoped, columns, { initialSort: { key: 'open', dir: 'desc' }, referenceDay: today });
  // Kişi masasında sütun başlığı yoktur; en çok açık işi olan kişi başta durur.
  const listed = useMemo(
    () => view === 'masa' ? [...table.rows].sort((a, b) => b.open.length - a.open.length) : table.rows, [table.rows, view]
  );

  const narrowed = Boolean(query.trim()) || hasOrgSelection(orgFilter);
  const showDirectory = !narrowed && options.directorate.length > 1;
  const pageKey = JSON.stringify([view, query, orgFilter, table.filters]);
  const [page, setPage] = useState({ key: pageKey, limit: PERSON_PAGE_SIZE });
  const limit = page.key === pageKey ? page.limit : PERSON_PAGE_SIZE;

  const unowned = useMemo(() => unownedTasks(tasks), [tasks]);
  const uncertain = useMemo(() => {
    const known = new Set(rows.flatMap((row) => row.open.map((task) => task.id)));
    return tasks.filter((task) => task.status !== 'done' && !task.assigneeIds?.length
      && task.sorumlu?.length && !known.has(task.id));
  }, [tasks, rows]);
  const directory = useDirectoryTable(rows, options.directorate);
  const summaryRows = showDirectory ? directory.rows : listed;
  const open = distinct(summaryRows, 'open');
  const late = distinct(summaryRows, 'late');
  const clashes = listed.flatMap((row) => row.clashes);

  const panel = roomForPanel && view !== 'tablo';
  const openRow = (!showDirectory && openPersonId && listed.find((row) => row.person.id === openPersonId))
    || (view === 'masa' && panel ? listed[0] : null) || null;
  const openPerson = (id, opener) => {
    openerRef.current = opener;
    setOpenPersonId((current) => (current === id && view === 'harita' ? null : id));
  };
  const closePerson = () => {
    setOpenPersonId(null);
    openerRef.current?.focus();
  };
  const openDetail = useCallback((title, items, opener, pick = null) => setDetail({ title, opener, pick, ids: new Set(items.map((task) => task.id)) }), []);
  const context = useMemo(() => ({ today, openTask: (task) => {
    if (!panel) setOpenPersonId(null);
    setDetail(null);
    return openTask(task);
  }, openDetail }), [today, openTask, openDetail, panel]);
  const team = {
    open, late, unowned, uncertain, rows, frame,
    clashes: [...new Set(clashes.flatMap((clash) => clash.items))],
    row: (id) => rows.find((item) => item.person.id === id)
  };
  const summary = openRow && { row: openRow, frame, quickAssign };

  return (
    <HomeProvider value={context}>
      <div className="team-page">
        <TeamToolbar
          searchRef={searchRef}
          query={query}
          onQuery={setQuery}
          orgFilter={orgFilter}
          options={options}
          onSelectLevel={selectOrgLevel}
          view={view}
          onView={(next) => { setOpenPersonId(null); onViewChange(next); }}
        />

        <TeamFacts
          open={open}
          late={late}
          unowned={unowned}
          uncertain={uncertain}
          clashes={showDirectory ? null : { items: team.clashes, count: clashes.length }}
          peopleCount={showDirectory ? directory.rows.reduce((total, row) => total + row.people, 0) : listed.length}
          onClear={narrowed || table.active > 0 || directory.active > 0 ? () => { setQuery(''); setOrgFilter(createEmptyOrgFilter()); table.clear(); directory.clear(); } : null}
        />

        <ActionNotice notice={quickAssign.notice} onDismiss={quickAssign.dismiss} />

        <div className={`team-body is-${view}`}>
          <div className="team-surface">
            {showDirectory && <TeamDirectory table={directory} onSelect={(value) => { selectOrgLevel('directorate')(value); searchRef.current?.focus(); }} />}
            {!showDirectory && view === 'harita' && <LoadMap table={table} frame={frame} limit={limit} ownUnit={teamUnitId(people.find((person) => String(person.id) === String(currentUser?.id)))} openId={openRow?.person.id} onOpen={openPerson} />}
            {!showDirectory && view === 'masa' && <PersonDesk rows={listed.slice(0, limit)} openId={openRow?.person.id} onOpen={openPerson} />}
            {!showDirectory && view === 'tablo' && <PeopleTable table={table} columns={columns} frame={frame} limit={limit} openId={openRow?.person.id} onOpen={openPerson} />}
            {!showDirectory && listed.length > limit && (
              <button type="button" className="btn team-more" onClick={() => setPage({ key: pageKey, limit: limit + PERSON_PAGE_SIZE })}>
                <Icons.Plus size={13} /> Daha fazla göster ({Math.min(PERSON_PAGE_SIZE, listed.length - limit)})
              </button>
            )}
            {!showDirectory && view === 'harita' && <UnownedPool tasks={unowned} quickAssign={quickAssign} openTask={openTask} openDetail={openDetail} />}
          </div>
          {!showDirectory && panel && summary && (
            <aside className="team-surface team-panel" aria-label="Kişi özeti">
              <PersonSummary key={openRow.person.id} {...summary} wide={view === 'masa'} onClose={view === 'harita' ? closePerson : null} onOpenTask={openTask} />
            </aside>
          )}
        </div>

        {!panel && summary && (
          <PersonDetailDialog {...summary} onClose={() => setOpenPersonId(null)} onOpenTask={(task) => { setOpenPersonId(null); openTask(task); }} />
        )}
        {detail && (
          <KpiTaskModal
            referenceDay={today}
            title={detail.title}
            tasks={detail.pick ? detail.pick(team) ?? [] : tasks.filter((task) => detail.ids.has(task.id))}
            onClose={() => setDetail(null)}
            onOpenTask={context.openTask}
            restoreFocusRef={detail.opener}
          />
        )}
      </div>
    </HomeProvider>
  );
}
