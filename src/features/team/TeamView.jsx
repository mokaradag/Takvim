'use client';
import { useCallback, useMemo, useRef, useState } from 'react';
import { Icons } from '../../components/icons';
import { SearchableSelect } from '../../components/SearchableSelect';
import { InfoButton } from '../../components/ui-extras';
import { useTableColumns } from '../../components/useTableColumns.jsx';
import {
  applyOrgSelection, createEmptyOrgFilter, hasOrgSelection, matchesOrgFilter, organizationValue, orgLevelOptions,
  pruneOrgSelectionForPeople, unitKey
} from '../../domain/organization/organizationHierarchy.js';
import { useMediaQuery } from '../../hooks/useMediaQuery.js';
import { useTodayKey } from '../../hooks/useTodayKey';
import { fmtAxisDate, parseDate } from '../../scheduling/dates';
import { useAllProjects, useCalendars, useCurrentUser, usePeople, useTaskActions, useTasks } from '../../state/hooks';
import { KpiTaskModal } from '../dashboard/KpiTaskModal.jsx';
import { HomeProvider, TaskMark } from '../dashboard/widgets/parts.jsx';
import { AssignSelect } from './AssignSelect.jsx';
import { LoadMap } from './LoadMap.jsx';
import { PeopleTable } from './PeopleTable.jsx';
import { PersonDesk } from './PersonDesk.jsx';
import { PersonDetailDialog } from './PersonDetailDialog.jsx';
import { PersonSummary } from './PersonSummary.jsx';
import { TeamDirectory } from './TeamDirectory.jsx';
import { loadMapColumns, peopleColumns } from './teamColumns.js';
import { loadFrame, ownOrgFilter, personSearchText, teamRows, unownedTasks } from './teamLoad.js';
import { TEAM_VIEWS, resolveTeamView } from './teamViews.js';
import { useQuickAssign } from './useQuickAssign.js';

const PERSON_PAGE_SIZE = 80;
/** Kişi özetinin haritayı ezmeden yanında durduğu en dar ekran. */
const SIDE_PANEL_QUERY = '(min-width: 1180px)';
const LEVELS = [
  ['directorate', 'Direktörlük', 'Tüm direktörlükler'],
  ['department', 'Müdürlük', 'Tüm müdürlükler'],
  ['unit', 'Birim', 'Tüm birimler']
];

const distinct = (rows, field) => [...new Set(rows.flatMap((row) => row[field]))];

function Fact({ title, items, find, value = items.length, late = false, children }) {
  const body = <><b>{value}</b>{children}</>;
  if (!items.length) return <span className="team-fact">{body}</span>;
  return <TaskMark className={`team-fact${late ? ' is-late' : ''}`} title={title} items={items} find={find}>{body}</TaskMark>;
}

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
  const todayKey = useTodayKey();
  const today = useMemo(() => parseDate(todayKey), [todayKey]);
  const frame = useMemo(() => loadFrame(today), [today]);

  const [query, setQuery] = useState('');
  const [orgSelection, setOrgFilter] = useState(() => ownOrgFilter(people, currentUser?.id));
  // Çalışma alanı değişince o alanda bulunmayan birim seçili kalmaz.
  const orgFilter = useMemo(() => pruneOrgSelectionForPeople(orgSelection, people), [orgSelection, people]);
  // Açık kişi KİMLİKLE tutulur: görev kaydedilince özet de tazelenir.
  const [openPersonId, setOpenPersonId] = useState(null);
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
    () => (view === 'masa' ? [...scoped].sort((left, right) => right.open.length - left.open.length) : table.rows),
    [view, scoped, table.rows]
  );

  const narrowed = Boolean(query.trim()) || hasOrgSelection(orgFilter);
  const showDirectory = !narrowed && options.directorate.length > 1;
  const pageKey = JSON.stringify([view, query, orgFilter, table.filters]);
  const [page, setPage] = useState({ key: pageKey, limit: PERSON_PAGE_SIZE });
  const limit = page.key === pageKey ? page.limit : PERSON_PAGE_SIZE;

  const unowned = useMemo(() => unownedTasks(tasks), [tasks]);
  const open = distinct(showDirectory ? rows : listed, 'open');
  const late = distinct(showDirectory ? rows : listed, 'late');
  const clashes = listed.flatMap((row) => row.clashes);

  const panel = roomForPanel && view !== 'tablo';
  const openRow = (openPersonId && rows.find((row) => row.person.id === openPersonId))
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
  const context = useMemo(() => ({ today, openTask, openDetail }), [today, openTask, openDetail]);
  const team = {
    open, late, unowned, rows,
    clashes: [...new Set(clashes.flatMap((clash) => clash.items))],
    row: (id) => rows.find((item) => item.person.id === id)
  };
  const summary = openRow && { row: openRow, frame, quickAssign };

  return (
    <HomeProvider value={context}>
      <div className="team-page">
        <div className="team-toolbar">
          <label className="topbar-search">
            <Icons.Search size={14} aria-hidden="true" />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Ad, sicil, unvan veya birim" aria-label="Personel ara" />
            {query && <button type="button" className="icon-btn" aria-label="Aramayı temizle" onClick={() => setQuery('')}><Icons.Close size={11} /></button>}
          </label>
          {LEVELS.map(([level, label, all]) => (
            <SearchableSelect
              key={level}
              value={orgFilter[level]}
              options={[{ value: '', label: all }, ...options[level]]}
              onChange={selectOrgLevel(level)}
              searchPlaceholder={`${label} ara`}
              ariaLabel={`${label} süzgeci`}
              disabled={!options[level].length}
              compact
            />
          ))}
          <div className="seg" role="group" aria-label="Ekip görünümü">
            {TEAM_VIEWS.map((item) => (
              <button key={item.id} type="button" className={view === item.id ? 'active' : ''} aria-pressed={view === item.id} onClick={() => { setOpenPersonId(null); onViewChange(item.id); }}>{item.label}</button>
            ))}
          </div>
        </div>

        <div className="team-facts">
          <Fact title="Açık iş" items={open} find={(next) => next.open}>açık iş, {(showDirectory ? rows : listed).length} kişi</Fact>
          <Fact title="Geciken" items={late} find={(next) => next.late} late>geciken</Fact>
          <Fact title="Sorumlusu olmayan" items={unowned} find={(next) => next.unowned}>sorumlusuz iş</Fact>
          {!showDirectory && <Fact title="Aynı güne düşen teslimler" items={team.clashes} find={(next) => next.clashes} value={clashes.length}>teslim çakışması</Fact>}
          {(narrowed || table.active > 0) && (
            <button type="button" className="btn ghost sm" onClick={() => { setQuery(''); setOrgFilter(createEmptyOrgFilter()); table.clear(); }}>
              <Icons.Close size={12} /> Filtreleri temizle
            </button>
          )}
          <InfoButton title="Ekip sayıları" icon={<Icons.Users size={12} />}>
            <p>Yük, bir kişinin aynı iş gününde taşıdığı açık görev sayısıdır; haftanın değeri en dolu günüdür.</p>
            <div className="rt-sep" />
            <div className="rt-row"><Icons.Calendar size={12} className="rt-ico" /><span>Planı olmayan iş yalnızca termin gününde sayılır</span></div>
            <div className="rt-row"><Icons.Clock size={12} className="rt-ico" /><span>Planı geçmiş açık iş ilk iş gününe yazılır</span></div>
            <div className="rt-row"><Icons.Users size={12} className="rt-ico" /><span>İzinler bu hesapta yoktur</span></div>
          </InfoButton>
        </div>

        {quickAssign.notice && (
          <p className={`team-notice${quickAssign.notice.failed ? ' is-failed' : ''}`} role={quickAssign.notice.failed ? 'alert' : 'status'}>
            <span>{quickAssign.notice.text}</span>
            {quickAssign.notice.undo && <button type="button" className="btn ghost sm" onClick={quickAssign.notice.undo}>Geri al</button>}
            <button type="button" className="icon-btn" aria-label="Bildirimi kapat" onClick={quickAssign.dismiss}><Icons.Close size={12} /></button>
          </p>
        )}

        <div className={`team-body is-${view}`}>
          <div className="team-surface">
            {showDirectory && <TeamDirectory rows={rows} options={options.directorate} onSelect={selectOrgLevel('directorate')} />}
            {!showDirectory && view === 'harita' && <LoadMap table={table} frame={frame} limit={limit} ownUnit={unitKey(people.find((person) => String(person.id) === String(currentUser?.id)))} openId={openRow?.person.id} onOpen={openPerson} />}
            {!showDirectory && view === 'masa' && <PersonDesk rows={listed.slice(0, limit)} openId={openRow?.person.id} onOpen={openPerson} />}
            {!showDirectory && view === 'tablo' && <PeopleTable table={table} columns={columns} frame={frame} limit={limit} openId={openRow?.person.id} onOpen={openPerson} />}
            {!showDirectory && listed.length > limit && (
              <button type="button" className="btn team-more" onClick={() => setPage({ key: pageKey, limit: limit + PERSON_PAGE_SIZE })}>
                <Icons.Plus size={13} /> Daha fazla göster ({Math.min(PERSON_PAGE_SIZE, listed.length - limit)})
              </button>
            )}
            {!showDirectory && view === 'harita' && unowned.length > 0 && (
              <section className="team-pool" aria-labelledby="team-pool-title">
                <h2 id="team-pool-title">Sorumlusu olmayan işler</h2>
                <ul>
                  {unowned.slice(0, 20).map((task) => (
                    <li key={task.id}>
                      <button type="button" className="team-task" onClick={() => openTask(task)}>
                        <span><b>{task.task}</b><small>{[task.proje, [task.plannedStart, task.plannedFinish].filter(Boolean).map(fmtAxisDate).join(' – ')].filter(Boolean).join(' · ')}</small></span>
                      </button>
                      <AssignSelect task={task} quickAssign={quickAssign} />
                    </li>
                  ))}
                </ul>
                {unowned.length > 20 && <button type="button" className="btn ghost sm" onClick={(event) => openDetail('Sorumlusu olmayan', unowned, { current: event.currentTarget }, (next) => next.unowned)}>Tümünü göster ({unowned.length})</button>}
              </section>
            )}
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
            tasks={detail.pick?.(team) ?? tasks.filter((task) => detail.ids.has(task.id))}
            onClose={() => setDetail(null)}
            onOpenTask={openTask}
            restoreFocusRef={detail.opener}
          />
        )}
      </div>
    </HomeProvider>
  );
}
