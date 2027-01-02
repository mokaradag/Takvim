'use client';
import { useMemo, useState } from 'react';
import { Icons } from '../../components/icons';
import { SearchableSelect } from '../../components/SearchableSelect';
import { Avatar } from '../../components/ui';
import { Tooltip, TooltipRow } from '../../components/ui-extras';
import { ColumnHeadRow, useColumnOrder } from '../../components/ColumnOrder.jsx';
import { EmptyRow, useTableColumns } from '../../components/useTableColumns.jsx';
import { useMediaQuery } from '../../hooks/useMediaQuery.js';
import { COLOR_MAP } from '../../lib/colors';
import { diffDays, fmt, parseDate } from '../../scheduling/dates';
import { TaskMark } from '../dashboard/widgets/parts.jsx';
import { PlanViewSwitch } from '../gantt/PlanControls.jsx';
import { dateRange, varianceText } from '../gantt/ganttFigures.js';
import { resolvePlanView } from '../gantt/planViews.js';
import { treeSpan } from '../wbs/wbsNodeFigures.js';
import { Meter, PlanSpan } from '../wbs/WbsRow.jsx';
import { ProjectOverview } from './ProjectOverview.jsx';
import { projectColumns } from './projectColumns.js';
import { criticalGap, groupRowsByType, projectRowText, spanTicks } from './projectRows.js';

const PAGE = 60;
const day = (value) => (value ? fmt(value, 'dd MMM yyyy') : '');

export const ProjectColor = ({ project }) => <i className="project-color" style={{ background: COLOR_MAP[project.color] || COLOR_MAP.blue }} aria-hidden="true" />;

function ProjectTip({ row }) {
  return (
    <div className="wbs-tip">
      <TooltipRow label="Tür">{row.type.name}</TooltipRow>
      {row.lead && <TooltipRow label="Sorumlu">{row.lead.name}</TooltipRow>}
      <TooltipRow label="Görev">{row.total}{row.total > 0 && `, ${row.done} tamamlandı`}</TooltipRow>
      {row.start && <TooltipRow label="Plan">{dateRange(row.start, row.finish)}</TooltipRow>}
      {row.variance != null && <TooltipRow label="Baz plana göre">{varianceText(row.variance)}</TooltipRow>}
      {row.critical > 0 && <TooltipRow label="Kritik yolda">{row.critical}</TooltipRow>}
      {row.partial && <TooltipRow label="Kapsam">Yalnızca size açık görevler</TooltipRow>}
    </div>
  );
}

function ProjectName({ row, showCode = true, onOpen }) {
  const { project } = row;
  return (
    <Tooltip asChild delay={420} title={project.name} content={<ProjectTip row={row} />}>
      <button type="button" data-tour="proje.ad" data-tour-open="kenar.portfoy" className="project-name" onClick={() => onOpen(project.id)}>
        <ProjectColor project={project} />
        {showCode && project.code && <span className="plan-code">{project.code}</span>}
        <b>{project.name}</b>
        {row.partial && <Icons.Lock size={12} aria-label="Yalnızca size açık görevler sayılır" />}
      </button>
    </Tooltip>
  );
}

const Lead = ({ person }) => (person ? <span className="project-lead"><Avatar name={person.name} person={person} size="sm" /><span>{person.name}</span></span> : null);

const Late = ({ row }) => (row.late ? (
  <TaskMark className="is-count" title={`${row.project.name}: geciken`} items={row.lateTasks} find={(list) => list.row(row.project.id)?.lateTasks} label={`${row.project.name}: ${row.late} geciken görev`}>{row.late}</TaskMark>
) : <span className="is-quiet">0</span>);

const CELLS = {
  code: (row) => row.project.code,
  type: (row) => <span title={row.type.name}>{row.type.code}</span>,
  lead: (row) => <Lead person={row.lead} />,
  late: (row) => <Late row={row} />,
  critical: (row) => row.critical ?? <span className="is-quiet" title={row.total ? criticalGap(row) : 'Projede görev yok.'}>—</span>,
  start: (row) => day(row.start),
  finish: (row) => day(row.finish),
  variance: (row) => (row.variance > 0 ? `+${row.variance}` : row.variance),
  progress: (row) => <Meter value={row.progress} />
};

/** Tıklanabilir satır: düğme ve sayı kendi işini yapar, boş yer projeyi açar. */
const openFromRow = (onOpen, id) => (event) => {
  if (!event.currentTarget.contains(event.target) || event.target.closest('button, a') || String(window.getSelection?.() || '')) return;
  onOpen(id);
};

function ProjectTable({ view, table, columns: definitions, rows, span, today, emptyText, onOpen }) {
  const grouped = view === 'cizelge';
  // Çizelgede plan şeridi grup satırlarıyla hizalıdır; sütunların yeri sabittir.
  const order = useColumnOrder(grouped ? undefined : 'projeler', definitions);
  const { columns } = order;
  const strip = grouped && columns.some((column) => column.key === 'finish');
  const ticks = strip ? spanTicks(span) : [];
  const lines = ticks.map(({ left, label }) => <i key={`${left}-${label}`} className="project-tick" style={{ left: `${left}%` }} />);
  // Sayı kümenin tamamıdır; liste bölüm bölüm açılsa da değişmez.
  const groups = grouped ? groupRowsByType(rows) : [{ rows }];
  const sizes = new Map(grouped ? groupRowsByType(table.rows).map(({ type, rows: items }) => [type.code, items.length]) : []);
  return (
    <table className={`widget-table project-table is-${view}`}>
      <caption className="sr-only">Projeler</caption>
      <thead><ColumnHeadRow order={order}>{columns.map(({ key }) => table.heading(key))}</ColumnHeadRow></thead>
      {groups.map((group) => (
        <tbody key={group.type?.code || 'tum'}>
          {grouped && (
            <tr className="project-type">
              <th scope="rowgroup" colSpan={columns.length - Number(strip)}>{group.type.name}<small>{sizes.get(group.type.code)} proje</small></th>
              {strip && <td className="project-span" aria-hidden="true"><div>{ticks.map(({ left, label }) => <span key={`${left}-${label}`} style={{ left: `${left}%` }}>{label}</span>)}</div></td>}
            </tr>
          )}
          {group.rows.map((row) => (
            <tr key={row.project.id} data-tour="proje.satir" className="project-row" onClick={openFromRow(onOpen, row.project.id)}>
              {columns.map(({ key, align }) => {
                if (key === 'name') return <th key={key} scope="row"><ProjectName row={row} showCode={grouped} onOpen={onOpen} /></th>;
                if (strip && key === 'finish') return <td key={key} className="project-span"><span className="sr-only">{dateRange(row.start, row.finish)}</span><div>{lines}{span && <PlanSpan span={span} figures={row} today={today} />}</div></td>;
                return <td key={key} data-tour="proje.deger" data-tour-key={key} data-align={align} className={`is-${key}`}>{CELLS[key] ? CELLS[key](row) : row[key]}</td>;
              })}
            </tr>
          ))}
        </tbody>
      ))}
      {!rows.length && <tbody><EmptyRow table={table} columns={columns.length}>{emptyText}</EmptyRow></tbody>}
    </table>
  );
}

function ProjectPicks({ rows, activeId, emptyText, onSelect, onOpen, onOpenNode }) {
  const active = rows.find((row) => row.project.id === activeId) || rows[0];
  return (
    <div className="project-focus">
      <ul aria-label="Projeler">
        {rows.map((row) => (
          <li key={row.project.id}>
            <button type="button" aria-current={row === active || undefined} onClick={() => onSelect(row.project.id)} onDoubleClick={() => onOpen(row.project.id)}>
              <ProjectColor project={row.project} />
              <span><b>{row.project.name}</b><small>{[row.project.code, `${row.open} açık`].filter(Boolean).join(', ')}</small></span>
              {row.late > 0 && <em>{row.late} geciken</em>}
            </button>
          </li>
        ))}
        {!rows.length && <li className="project-empty">{emptyText}</li>}
      </ul>
      {active && (
        <section aria-label={active.project.name}>
          <header>
            <h2><span className="plan-code">{active.project.code}</span> {active.project.name}</h2>
            <button type="button" data-tour="proje.ad" data-tour-open="kenar.portfoy" className="btn primary" onClick={() => onOpen(active.project.id)}><Icons.ArrowRight size={14} aria-hidden="true" /> Projeyi aç</button>
          </header>
          <ProjectOverview key={active.project.id} row={active} onOpenNode={(nodeId) => onOpenNode(active.project.id, nodeId)} />
        </section>
      )}
    </div>
  );
}

/**
 * Portföy listesi. Üç düzen de aynı satırları, aramayı ve tür süzgecini
 * kullanır; tamamlanan ve kapatılan projeler istenince gelir.
 * @param {React.ReactNode} props.action araç çubuğunun sağındaki eylem
 */
export function ProjectList({ rows, todayKey, view: preference, onViewChange, onOpen, onOpenNode, action }) {
  const view = resolvePlanView(preference);
  const narrow = useMediaQuery('(max-width: 860px)');
  const [search, setSearch] = useState('');
  const [typeCode, setTypeCode] = useState('');
  const [archived, setArchived] = useState(false);
  const [activeId, setActiveId] = useState(null);
  const [page, setPage] = useState({ key: '', limit: PAGE });

  const archivedCount = useMemo(() => rows.filter((row) => row.archived).length, [rows]);
  const found = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase('tr-TR');
    return rows.filter((row) => (archived || !row.archived) && (!needle || projectRowText(row).includes(needle)));
  }, [rows, search, archived]);
  const typeOptions = useMemo(() => [
    { value: '', label: 'Bütün türler' },
    ...groupRowsByType(rows).map(({ type, rows: items }) => {
      const Icon = Icons[type.icon] || Icons.Layers;
      return { value: type.code, label: `${type.code} · ${type.name}`, description: `${items.length} proje`, icon: <Icon size={14} aria-hidden="true" /> };
    })
  ], [rows]);
  const type = rows.some((row) => row.type.code === typeCode) ? typeCode : '';
  // Son projesi kalkan türün seçimi saklanmaz; tür geri gelince süzgeç kendiliğinden dönmez.
  if (type !== typeCode) setTypeCode('');
  const scoped = useMemo(() => (type ? found.filter((row) => row.type.code === type) : found), [found, type]);
  const columns = useMemo(() => projectColumns(view, { narrow, type: { value: type, onChange: setTypeCode, options: typeOptions } }), [view, narrow, type, typeOptions]);
  const definitions = useMemo(() => projectColumns('cetvel', {
    narrow: false, type: { value: type, onChange: setTypeCode, options: typeOptions }, rows
  }).map((column) => columns.find((item) => item.key === column.key && item.key !== 'lead') || column), [columns, type, typeOptions, rows]);
  const referenceDay = useMemo(() => parseDate(todayKey), [todayKey]);
  const table = useTableColumns(scoped, definitions, { referenceDay });

  const pageKey = JSON.stringify([view, search, type, archived, table.filters]);
  const limit = page.key === pageKey ? page.limit : PAGE;
  const shown = table.rows.slice(0, limit);
  const span = useMemo(() => treeSpan(table.rows.map((row) => ({ plannedStart: row.start, plannedFinish: row.finish }))), [table.rows]);
  const offset = span ? diffDays(todayKey, span.start) : -1;
  const today = offset >= 0 && offset < span.days ? ((offset + 0.5) / span.days) * 100 : null;
  const emptyText = search || type || table.active ? 'Aramayla eşleşen proje bulunamadı.' : 'Gösterilecek proje yok.';
  const sum = (key) => table.rows.reduce((total, row) => total + row[key], 0);

  return (
    <div className="plan-page">
      <div className="plan-toolbar">
        <label className="topbar-search" data-tour="proje.ara">
          <Icons.Search size={14} aria-hidden="true" />
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Proje, kod veya sorumlu" aria-label="Proje ara" />
          {search && <button type="button" className="icon-btn" aria-label="Aramayı temizle" onClick={() => setSearch('')}><Icons.Close size={11} /></button>}
        </label>
        <div className="project-type-select" data-tour="proje.tur"><SearchableSelect value={type} options={typeOptions} onChange={setTypeCode} ariaLabel="Proje türü" searchPlaceholder="Tür ara" compact /></div>
        {archivedCount > 0 && <button type="button" className="quick-filter" data-tour="proje.biten" aria-pressed={archived} title="Tamamlanan ve kapatılan projeler" onClick={() => setArchived((value) => !value)}><Icons.Check size={13} className="tone-teal" aria-hidden="true" /> Tamamlananlar <span className="tabular">{archivedCount}</span></button>}
        <span className="plan-toolbar-gap" />
        <PlanViewSwitch view={view} onViewChange={onViewChange} label="Projeler düzeni" />
        {action}
      </div>
      <div className="plan-sheet project-sheet">
        {view === 'odak'
          ? <ProjectPicks rows={shown} activeId={activeId} emptyText={emptyText} onSelect={setActiveId} onOpen={onOpen} onOpenNode={onOpenNode} />
          : <div className="project-scroll" data-tour="proje.liste" tabIndex={-1}><ProjectTable view={view} table={table} columns={columns} rows={shown} span={span} today={today} emptyText={emptyText} onOpen={onOpen} /></div>}
        <footer className="plan-footline" data-tour="proje.toplam">
          <span><b>{table.rows.length}</b> proje</span>
          <span><b>{sum('open')}</b> açık görev</span>
          <span className={sum('late') ? 'is-late' : undefined}><b>{sum('late')}</b> geciken</span>
          {table.active > 0 && <button type="button" className="btn ghost sm" onClick={table.clear}>Sütun süzgeçlerini temizle</button>}
          {table.rows.length > limit && <button type="button" className="btn sm project-more" onClick={() => setPage({ key: pageKey, limit: limit + PAGE })}><Icons.Plus size={13} aria-hidden="true" /> Daha fazla göster ({Math.min(PAGE, table.rows.length - limit)})</button>}
        </footer>
      </div>
    </div>
  );
}
