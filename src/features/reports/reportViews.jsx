'use client';
import { useMemo } from 'react';
import { DataTable } from '../../components/DataTable.jsx';
import { Icons } from '../../components/icons.jsx';
import { HoverListCard } from '../../components/ui-extras.jsx';
import { StatusIcon } from '../../components/ui.jsx';
import { orgKeyParentLabel } from '../../domain/organization/organizationHierarchy.js';
import { diffDays, fmt, fmtAxisDate, fmtISO } from '../../scheduling/dates/index.js';
import { taskCompletionDate } from '../../scheduling/metrics/index.js';
import { HEALTH_LABELS, isLate, isOpen, percent, projectHealth } from '../dashboard/homeMetrics.js';
import { sortByDue } from '../dashboard/horizon.js';
import { UrgencyMatrix, bandPath, linePath, linePlot, PlotGrid, ScrubTip, useScrub } from '../dashboard/widgets/charts.jsx';
import { HOME_VIEWS, count, share, text } from '../dashboard/widgets/index.jsx';
import { OnTimeColumns, healthOption } from '../dashboard/widgets/lists.jsx';
import {
  EmptyNote, StackBar, TaskLine, TaskMark, VIZ_COLOR, rowSegment, useFit, useHome, useOpenDetail, useSize
} from '../dashboard/widgets/parts.jsx';
import { personIndexes, taskAssigneeEntries } from '../dashboard/workloadProjection.js';
import { TaskTablePagination, useTaskTablePagination } from '../tasks/TaskTablePagination.jsx';
import {
  completionCurve, cumulativeFlow, cycleTimes, deliveryDelays, labelTotals, monthlyMeasures, partialProjectIds, periodMeasures, projectScorecard, riskByState, weeklyAverage
} from './reportMetrics.js';

/** Küçük eğilim çizgisi: son aylar. Ölçülemeyen ayda çizgi kopar, tek kalan ölçüm nokta olarak gösterilir. */
function Spark({ values, format }) {
  const known = values.filter((value) => value != null);
  if (known.length < 2) return null;
  const low = Math.min(...known);
  const range = Math.max(...known) - low || 1;
  const points = values.map((value, index) => (value == null ? null : [3 + (index / (values.length - 1)) * 82, 25 - ((value - low) / range) * 20]));
  const path = points.map((point, index) => (point ? `${points[index - 1] ? 'L' : 'M'}${point.join(' ')}` : '')).join('');
  const last = points.findLast(Boolean);
  return (
    <svg className="spark" viewBox="0 0 92 30" width="92" height="30" role="img" aria-label={`Son ${values.length} ay: ${values.map((value) => (value == null ? 'veri yok' : format(value))).join(', ')}`}>
      <path d={path} />
      {points.map((point, index) => (point && point !== last && !points[index - 1] && !points[index + 1]
        ? <circle key={index} cx={point[0]} cy={point[1]} r="2.2" />
        : null))}
      <circle cx={last[0]} cy={last[1]} r="3.5" />
    </svg>
  );
}

const MEASURE_ICONS = { completion: Icons.Check, onTime: Icons.Target, cycle: Icons.Clock, open: Icons.Briefcase };

// Ayrıntı penceresi yenilenirken yalnızca ilgili kartın görev kümesini seçer;
// diğer ölçüleri (aylık seriler, çevrim süresi vb.) gereksiz yere yeniden hesaplamaz.
const MEASURE_PICKERS = {
  completion: (home) => home.tasks.filter((task) => !isOpen(task)),
  onTime: (home) => deliveryDelays(home.tasks).filter((row) => row.days === 0).map((row) => row.task),
  cycle: (home) => [...cycleTimes(home.tasks)].sort((left, right) => right.days - left.days).map((row) => row.task),
  open: (home) => home.tasks.filter(isOpen)
};

const measureCards = ({ measures, months }) => {
  const { completion, onTime, cycle, open } = measures;
  return [
    {
      id: 'completion', label: 'Tamamlama oranı', value: completion.rate == null ? null : `%${completion.rate}`,
      note: completion.total ? `${completion.done.length} / ${completion.total} görev` : 'Bu kapsamda görev yok',
      list: 'Tamamlanan görevler', items: completion.done, bar: [[VIZ_COLOR.done, completion.rate]],
      about: 'Tamamlanan görevlerin bütün görevlere oranı.'
    },
    {
      id: 'onTime', label: 'Zamanında teslim', value: onTime.rate == null ? null : `%${onTime.rate}`,
      note: onTime.total ? `${onTime.onTime} / ${onTime.total} teslim` : 'Termini ve bitişi bilinen teslim yok',
      list: 'Zamanında teslim edilen görevler', items: onTime.items,
      spark: { values: months.map((row) => row.onTime), format: (value) => `%${value}` },
      about: 'Termininde ya da daha erken biten işlerin payı. Termini veya gerçekleşen bitişi bilinmeyen iş sayılmaz.'
    },
    {
      id: 'cycle', label: 'Ortalama çevrim süresi', value: cycle.average == null ? null : cycle.average, unit: 'gün',
      note: cycle.average == null ? 'Başlangıcı ve bitişi bilinen iş yok' : `En kısa ${cycle.shortest}, en uzun ${cycle.longest} gün`,
      list: 'Süresi ölçülen işler', items: cycle.items, ordered: true,
      spark: { values: months.map((row) => row.cycle), format: (value) => `${value} gün` },
      about: `Gerçekleşen başlangıçtan gerçekleşen bitişe geçen takvim günü; iki gün de sayılır.${cycle.excluded ? ` Bu iki tarihi bilinmeyen ${cycle.excluded} tamamlanmış iş ortalamaya girmez.` : ''}`
    },
    {
      id: 'open', label: 'Açık iş', value: open.items.length,
      note: open.late.length ? `${open.late.length} geciken` : 'Geciken yok', late: open.late.length > 0,
      list: 'Açık işler', items: open.items,
      bar: open.items.length ? [[VIZ_COLOR.overdue, percent(open.late.length, open.items.length)], [VIZ_COLOR.in_progress, 100 - percent(open.late.length, open.items.length)]] : [],
      about: 'Henüz tamamlanmamış görevler. Kırmızı pay termini geçenlerdir.'
    }
  ];
};

/** Dönemin dört ölçüsü; her sayı arkasındaki görevleri açar. */
function MeasureStrip({ model }) {
  const { openDetail } = useHome();
  const cards = useMemo(
    () => measureCards(model).map((card) => ({ ...card, preview: card.ordered ? card.items : sortByDue(card.items) })),
    [model]
  );
  return (
    <div className="number-cards is-measures">
      {cards.map((card) => {
        const Icon = MEASURE_ICONS[card.id];
        const open = (opener) => openDetail(card.list, card.items, opener, MEASURE_PICKERS[card.id]);
        return (
          <HoverListCard
            key={card.id}
            childIsTrigger
            wrapperClass="number-card-wrap"
            title={card.list}
            items={card.preview}
            limit={8}
            hideListHead
            summary={<p>{card.about}</p>}
            emptyText="Bu kümede görev yok."
            onActivate={open}
            onViewAll={open}
            renderItem={(task, _index, close) => <TaskLine key={task.id} task={task} onActivate={close} />}
          >
            <button type="button" className={`number-card is-${card.id}`} aria-haspopup="dialog">
              <span className="number-card-label"><Icon size={14} aria-hidden="true" />{card.label}</span>
              <span className="measure-value">
                {card.value == null ? <b className="is-unknown" aria-label="Hesaplanamıyor">—</b> : <b>{card.value}{card.unit && <i>{card.unit}</i>}</b>}
                {card.spark && <Spark {...card.spark} />}
              </span>
              <small className={card.late ? 'is-late' : undefined}>{card.note}</small>
              {card.bar && <span className="number-card-share" aria-hidden="true">{card.bar.map(([color, width]) => <i key={color} style={{ width: `${width ?? 0}%`, background: color }} />)}</span>}
            </button>
          </HoverListCard>
        );
      })}
    </div>
  );
}

/** Gün ekseni: sığdığı kadar etiket, sonuncusu her zaman bugündür ve önceki etiketle çakışmaz. */
function DayTicks({ points, plot }) {
  const maxLabels = Math.max(1, Math.floor((plot.right - plot.left) / 62));
  const every = Math.max(1, Math.ceil(points.length / maxLabels));
  const last = points.length - 1;
  return points.map((point, index) => {
    if ((last - index) % every) return null;
    const x = index === last ? plot.right : plot.x(point.offset);
    if (index !== last && plot.right - x < 54) return null;
    return <text key={+point.date} x={x} y={plot.bottom + 20} className={index === last ? 'is-end is-last' : undefined}>{index === last ? 'Bugün' : fmtAxisDate(point.date)}</text>;
  });
}

/** Son 30 günde tamamlanan işlerin birikimli sayısı. Eksen sıfırdan başlamaz, bu yüzden altı doldurulmaz. */
function CompletionChart({ model }) {
  const [ref, width, height] = useSize();
  const { points } = model;
  const plot = linePlot({ width, height, span: points.at(-1).offset, low: points[0].done, high: points.at(-1).done });
  const { point, slider } = useScrub(points, plot);
  const value = (item) => item.done;
  const shown = point || points.at(-1);
  return (
    <div className="viz" ref={ref}>
      {width > 0 && <>
        <svg width={width} height={height} aria-hidden="true">
          <PlotGrid plot={plot} />
          <DayTicks points={points} plot={plot} />
          {point && <line x1={plot.x(point.offset)} x2={plot.x(point.offset)} y1={plot.top} y2={plot.bottom} className="viz-cross" />}
          <path d={linePath(points, plot, value)} className="viz-line" />
          <circle cx={plot.x(shown.offset)} cy={plot.y(shown.done)} r="4" className="viz-dot is-last" />
        </svg>
        <div {...slider} aria-label="Grafikte gün seçin" aria-valuetext={point ? `${fmt(point.date)}: toplam ${point.done} tamamlanan` : 'Gün seçilmedi'} />
        {point && <ScrubTip point={point} plot={plot} width={width} rows={[['Tamamlanan', point.done, 'is-done']]} />}
      </>}
    </div>
  );
}

const FLOW_BANDS = [
  { id: 'done', label: 'Tamamlanan', key: 'is-done', upper: (day) => day.done, lower: () => 0 },
  { id: 'progress', label: 'Devam eden', key: 'is-progress', upper: (day) => day.done + day.progress, lower: (day) => day.done },
  { id: 'todo', label: 'Yapılacak', key: 'is-todo', upper: (day) => day.done + day.progress + day.todo, lower: (day) => day.done + day.progress }
];
const flowTotal = (day) => day.done + day.progress + day.todo;

/** Birikimli akış: genişleyen bant, o aşamada iş biriktiğini gösterir. */
function FlowChart({ model }) {
  const [ref, width, height] = useSize();
  const { days, excluded } = model.flow;
  const plot = linePlot({ width, height, span: days.at(-1).offset, high: Math.max(1, ...days.map(flowTotal)) });
  const { point, slider } = useScrub(days, plot);
  if (!flowTotal(days.at(-1))) {
    return (
      <EmptyNote missing>
        {excluded > 0
          ? `Plan başlangıcı veya bitiş tarihi bilinen görev yok (${excluded} görev ölçüm dışında).`
          : 'Planı başlamış görev yok.'}
      </EmptyNote>
    );
  }
  return (
    <div className="viz" ref={ref}>
      {width > 0 && <>
        <svg width={width} height={height} aria-hidden="true">
          <PlotGrid plot={plot} />
          <DayTicks points={days} plot={plot} />
          {FLOW_BANDS.map((band) => <path key={band.id} d={bandPath(days, plot, band.upper, band.lower)} className={`viz-band ${band.key}`} />)}
          {point && <line x1={plot.x(point.offset)} x2={plot.x(point.offset)} y1={plot.top} y2={plot.bottom} className="viz-cross" />}
        </svg>
        <div {...slider} aria-label="Grafikte gün seçin" aria-valuetext={point ? `${fmt(point.date)}: ${FLOW_BANDS.map((band) => `${band.label.toLocaleLowerCase('tr-TR')} ${point[band.id]}`).join(', ')}` : 'Gün seçilmedi'} />
        {point && <ScrubTip point={point} plot={plot} width={width} rows={[...FLOW_BANDS].reverse().map((band) => [band.label, point[band.id], band.key])} />}
      </>}
    </div>
  );
}

const EXPANDED_ROWS_PAGE_SIZE = 50;

function TaskRows({ rows: all, large, empty, line }) {
  const paginate = large && all.length > EXPANDED_ROWS_PAGE_SIZE;
  const paged = useTaskTablePagination(all, paginate ? all.length : 0, EXPANDED_ROWS_PAGE_SIZE);
  const { ref, rows } = useFit(paginate ? paged.rows : all, { rowHeight: 46, fallback: 6, large });
  if (!all.length) return <EmptyNote>{empty}</EmptyNote>;
  return (
    <div className="widget-fill" ref={ref}>
      {rows.map(line)}
      {paginate && <TaskTablePagination page={paged.page} pageCount={paged.pageCount} setPage={paged.setPage} />}
    </div>
  );
}

const OverdueList = ({ model, large }) => (
  <TaskRows rows={model.tasks} large={large} empty="Termini geçmiş açık iş yok." line={(task) => <TaskLine key={task.id} task={task} people />} />
);

const SlippedList = ({ model, large }) => (
  <TaskRows
    rows={model.rows}
    large={large}
    empty="Terminini aşan teslim yok."
    line={({ task, days }) => <TaskLine key={task.id} task={task} people meta={`${task.proje} · ${fmt(taskCompletionDate(task))} tarihinde bitti`} note={<span className="is-late">{days} gün geç</span>} />}
  />
);

const projectFinder = (row, items) => ({ rows }) => { const next = rows.find((item) => item.id === row.id); return next ? items(next) : []; };

/** Aynı adlı projeleri proje koduyla ayırt eden etiket haritası. */
function disambiguateProjectNames(entries) {
  const counts = new Map();
  for (const entry of entries) {
    const name = entry.name || entry.id;
    counts.set(name, (counts.get(name) || 0) + 1);
  }
  const labels = new Map();
  for (const entry of entries) {
    const name = entry.name || entry.id;
    const code = entry.code || entry.projectCode;
    labels.set(String(entry.id), counts.get(name) > 1 && code ? `${name} (${code})` : name);
  }
  return labels;
}

function ProgressTrack({ row }) {
  return <span className="progress-track" aria-hidden="true"><i style={{ width: `${row.progress}%` }} /><u style={{ left: `${row.expected}%` }} /></span>;
}

/** En çok ilgi isteyen projeler başta; çubuk tamamlananı, dikey çizgi plana göre olması gerekeni gösterir. */
function AttentionList({ model, large }) {
  const openDetail = useOpenDetail();
  const { ref, rows } = useFit(model.rows, { rowHeight: 58, fallback: 5, large });
  const labels = useMemo(() => disambiguateProjectNames(model.rows), [model.rows]);
  if (!model.rows.length) return <EmptyNote missing>Bu kapsamda proje yok.</EmptyNote>;
  return (
    <ul className="attention-list" ref={ref}>
      {rows.map((row) => {
        const displayName = labels.get(String(row.id)) || row.name;
        const subsetKey = row.overdue.length ? 'overdue' : 'open';
        const statusLabel = row.partial ? 'Kısmi görünüm' : HEALTH_LABELS[row.health];
        return (
          <li key={row.id}>
            <button type="button" onClick={(event) => openDetail(`${displayName}: ${subsetKey === 'overdue' ? 'geciken' : 'açık'}`, row[subsetKey], { current: event.currentTarget }, projectFinder(row, (next) => next[subsetKey]))}>
              {row.partial ? <Icons.Info size={14} aria-hidden="true" /> : <StatusIcon id={row.health} />}
              <b>{displayName}</b>
              <em className={row.overdue.length ? 'is-late' : undefined}>{row.overdue.length ? `${row.overdue.length} geciken` : row.partial ? 'Kısmi görünüm' : 'Gecikme yok'}</em>
              <ProgressTrack row={row} />
              <span className="sr-only">Tamamlanan yüzde {row.progress}, plana göre yüzde {row.expected}, {statusLabel}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

const gapText = (gap) => (gap === 0 ? 'Planında' : `${Math.abs(gap)} iş ${gap < 0 ? 'geride' : 'önde'}`);
const unknown = <span className="is-quiet" aria-label="Hesaplanamıyor">—</span>;
const scorecardHealthOption = (id) => (id === 'partial'
  ? { label: 'Kısmi görünüm', icon: <Icons.Info size={13} aria-hidden="true" /> }
  : healthOption(id));

/** Proje karnesi: her ölçü yan yana; her sütun sıralanır ve süzülür. */
function Scorecard({ model }) {
  const { today, projects = [] } = useHome();
  const openDetail = useOpenDetail();
  const names = useMemo(() => {
    const merged = new Map();
    for (const project of projects) {
      merged.set(String(project.id), { id: String(project.id), name: project.name || project.code || String(project.id), code: project.code });
    }
    for (const row of model.rows) {
      merged.set(String(row.id), { id: String(row.id), name: row.name, code: row.code });
    }
    return disambiguateProjectNames([...merged.values()]);
  }, [projects, model.rows]);
  if (!model.rows.length) return <EmptyNote missing>Bu kapsamda proje yok.</EmptyNote>;
  const columns = [
    {
      key: 'name', label: 'Proje', type: 'multi', value: (row) => row.id, sortValue: (row) => names.get(String(row.id)) || row.name, options: (id) => ({ label: names.get(String(id)) || 'Seçili proje' }),
      render: (row) => (
        <button type="button" className="table-name" onClick={(event) => openDetail(names.get(String(row.id)) || row.name, row.items, { current: event.currentTarget }, projectFinder(row, (next) => next.items))}>
          <span><b>{row.name}</b>{row.code && <small>{row.code}</small>}</span>
        </button>
      )
    },
    {
      key: 'health', label: 'Durum', type: 'multi', value: (row) => (row.partial ? 'partial' : row.health), order: ['risk', 'watch', 'partial', 'good'], options: scorecardHealthOption,
      render: (row) => {
        const key = row.partial ? 'partial' : row.health;
        const opt = scorecardHealthOption(key);
        return <span className="with-mark">{opt.icon}{opt.label}</span>;
      }
    },
    count('total', 'Toplam', (row) => row.items.length),
    count('done', 'Tamamlanan', (row) => row.done),
    count('overdue', 'Geciken', (row) => row.overdue.length, {
      render: (row) => (row.overdue.length
        ? <TaskMark title={`${names.get(String(row.id)) || row.name}: geciken`} items={row.overdue} find={projectFinder(row, (next) => next.overdue)} label={`${row.name}: ${row.overdue.length} geciken görev`} className="is-count">{row.overdue.length}</TaskMark>
        : <span className="is-quiet">0</span>)
    }),
    {
      key: 'progress', label: 'İlerleme', title: 'Tamamlanan görev payı; dikey çizgi plana göre olması gereken', type: 'number', unit: '%', firstSort: 'desc', className: 'is-wide', value: (row) => row.progress,
      render: (row) => <span className="progress-pair" title={`Tamamlanan ${row.done}/${row.items.length}, plana göre %${row.expected}`}><ProgressTrack row={row} /><span>%{row.progress}</span></span>
    },
    {
      key: 'gap', label: 'Plana göre', type: 'number', firstSort: 'asc', align: 'number', value: (row) => row.gap,
      render: (row) => (row.gap == null ? unknown : <span className={row.gap < 0 ? 'is-late' : undefined}>{gapText(row.gap)}</span>)
    },
    {
      key: 'onTime', label: 'Zamanında', title: 'Termini ve bitişi bilinen teslimlerden zamanında olanlar', type: 'number', unit: '%', firstSort: 'desc', align: 'number', value: (row) => row.onTime,
      render: (row) => (row.onTime == null
        ? unknown
        : <span title={row.delivered < row.done ? `${row.delivered}/${row.done} tamamlanan görev ölçüldü` : undefined}>%{row.onTime}{row.delivered < row.done && <small className="is-quiet"> ({row.delivered}/{row.done})</small>}</span>)
    },
    {
      key: 'cycle', label: 'Ort. süre', title: 'Ortalama çevrim süresi, gün', type: 'number', align: 'number', value: (row) => row.cycle,
      render: (row) => (row.cycle == null
        ? unknown
        : <span title={row.cycleCount < row.done ? `${row.cycleCount}/${row.done} tamamlanan görev ölçüldü` : undefined}>{row.cycle} gün{row.cycleCount < row.done && <small className="is-quiet"> ({row.cycleCount}/{row.done})</small>}</span>)
    },
    { key: 'finish', label: 'Bitiş', title: 'Son planlanan bitiş', type: 'date', align: 'number', value: (row) => row.finish, render: (row) => (row.finish ? fmt(row.finish) : unknown) }
  ];
  return (
    <div className="widget-scroll" role="region" tabIndex={0} aria-label="Proje karnesi tablosu">
      <DataTable className="widget-table is-scorecard" rows={model.rows} columns={columns} rowKey={(row) => row.id} referenceDay={today} />
    </div>
  );
}

const labelSegments = (row) => {
  const late = new Set(row.late);
  const done = new Set(row.done);
  return [
    { id: 'late', label: 'geciken', items: row.late, color: VIZ_COLOR.overdue },
    { id: 'open', label: 'gecikmeyen açık', items: row.items.filter((task) => !late.has(task) && !done.has(task)), color: VIZ_COLOR.in_progress },
    { id: 'done', label: 'tamamlanan', items: row.done, color: VIZ_COLOR.done }
  ];
};

function LabelTotals({ model, large }) {
  const { ref, rows } = useFit(model.rows, { rowHeight: 36, fallback: 7, large });
  const peak = Math.max(1, ...rows.map((row) => row.items.length));
  if (!model.rows.length) return <EmptyNote missing>Bu kapsamda görev yok.</EmptyNote>;
  return (
    <ul className="viz-rows is-compact" ref={ref}>
      {rows.map((row) => (
        <li key={row.id}>
          <span className={row.id === '' ? 'is-quiet' : undefined} title={row.label}>{row.label}</span>
          <StackBar name={row.label} scale={row.items.length / peak} segments={labelSegments(row)} find={({ rows: next }, id) => rowSegment(next, row, labelSegments, id)} />
          <b>{row.items.length}</b>
        </li>
      ))}
    </ul>
  );
}

/** Görünmeyen sorumlulara atanmış açık görev sayısını kanonik assigneeCount üzerinden hesaplar. */
function countHiddenAssignedOpenTasks(tasks, people) {
  const indexes = personIndexes(people);
  let hidden = 0;
  for (const task of tasks) {
    if (!isOpen(task)) continue;
    const total = Number(task.assigneeCount);
    if (!Number.isFinite(total) || total <= 0) continue;
    if (total > taskAssigneeEntries(task, indexes).length) hidden += 1;
  }
  return hidden;
}

/** Aynı adlı kişi veya birim satırlarını kanonik anahtar/üst birimle ayırt eder. */
function disambiguatePersonRows(rows) {
  const counts = new Map();
  for (const row of rows) counts.set(row.name, (counts.get(row.name) || 0) + 1);
  return rows.map((row) => {
    if (counts.get(row.name) <= 1) return row;
    const hint = row.person?.unit || row.person?.department || (row.personId ? `#${row.personId}` : '');
    return hint ? { ...row, name: `${row.name} (${hint})` } : row;
  });
}

function disambiguateUnitRows(rows) {
  const counts = new Map();
  for (const row of rows) counts.set(row.name, (counts.get(row.name) || 0) + 1);
  return rows.map((row) => {
    if (counts.get(row.name) <= 1) return row;
    const parent = row.id && row.id !== '—' ? orgKeyParentLabel(row.id, 'unit') : '';
    return parent ? { ...row, name: `${row.name} (${parent})` } : row;
  });
}

/** Açık görevlerin kapsadığı kısmi erişimli proje sayısını döndürür. */
function countSuppressedOpenProjects(tasks, projects) {
  const partialIds = partialProjectIds(projects);
  const openProjects = new Set(tasks.filter(isOpen).map((task) => String(task.projectId)));
  let suppressedCount = 0;
  for (const id of openProjects) {
    if (partialIds.has(id)) suppressedCount += 1;
  }
  return { suppressedCount, totalOpenProjects: openProjects.size };
}

const reused = (id, view) => ({ ...HOME_VIEWS[id], ...view });
const FLOW_LEGEND = [...FLOW_BANDS].reverse().map((band) => [band.key, band.label]);

/** Rapor bileşenlerinin görünümü; alanlar için bkz. dashboard/widgets/index.jsx · HOME_VIEWS. */
export const REPORT_VIEWS = Object.freeze({
  measures: {
    bare: true,
    View: MeasureStrip,
    select: ({ tasks, today }) => {
      const shared = { delays: deliveryDelays(tasks), cycles: cycleTimes(tasks) };
      return {
        measures: periodMeasures(tasks, today, shared),
        months: monthlyMeasures(tasks, today, 6, shared)
      };
    }
  },
  status: reused('status', {
    finding: ({ completionRate, total }) => (total ? `Tamamlanma oranı %${completionRate}` : 'Tamamlanma oranı — (görev yok)')
  }),
  completions: {
    View: CompletionChart,
    select: ({ tasks, today }) => ({ ...completionCurve(tasks, today), undated: tasks.filter((task) => task.status === 'done' && !taskCompletionDate(task)).length }),
    finding: ({ finished, undated }) => (undated ? `Son 30 günde bilinen ${finished} bitiş (${undated} bitiş tarihi eksik)` : `Son 30 günde ${finished} iş bitti`),
    about: ({ undated }) => `Her güne kadar tamamlanmış işlerin toplamı; gerçekleşen bitiş tarihine göre. Eğri dikleşirse tempo artmıştır.${undated ? ` Bitiş tarihi girilmemiş ${undated} tamamlanmış görev eğride yer almaz.` : ''}`,
    table: ({ points }) => ({
      rows: [...points].reverse(),
      columns: [{ key: 'date', label: 'Gün', type: 'date', value: (point) => fmtISO(point.date), firstSort: 'desc', render: (point) => fmt(point.date) }, count('done', 'Tamamlanan', (point) => point.done)]
    })
  },
  flow: {
    View: FlowChart,
    select: ({ tasks, today }) => ({ flow: cumulativeFlow(tasks, today) }),
    finding: ({ flow }) => {
      const last = flow.days.at(-1);
      if (!flowTotal(last) && flow.excluded > 0) return `Ölçülebilen görev yok (${flow.excluded} görev tarih eksikliğiyle hariç)`;
      const base = `Bugün ${last.progress} iş sürüyor, ${last.todo} iş başlamayı bekliyor`;
      return flow.excluded > 0 ? `${base} (${flow.excluded} görev ölçüm dışında)` : base;
    },
    legend: FLOW_LEGEND,
    about: ({ flow }) => `Planlanan başlangıcı gelmiş görevlerin son 14 gündeki dağılımı. Genişleyen bant o aşamada iş biriktiğini gösterir. Geçmiş günler bugünkü durum ve tarihlerden kurulur.${flow.excluded ? ` Başlangıcı ya da bitiş tarihi bilinmeyen ${flow.excluded} görev sayılmaz.` : ''}`,
    table: ({ flow }) => ({
      rows: [...flow.days].reverse(),
      columns: [
        { key: 'date', label: 'Gün', type: 'date', value: (day) => fmtISO(day.date), firstSort: 'desc', render: (day) => fmt(day.date) },
        count('done', 'Tamamlanan', (day) => day.done), count('progress', 'Devam eden', (day) => day.progress), count('todo', 'Yapılacak', (day) => day.todo)
      ]
    })
  },
  curve: HOME_VIEWS.curve,
  trend: reused('trend', {
    finding: ({ weeks }) => `Son 7 günde ${weeks.at(-1).done.length} iş bitti, son ${weeks.length} haftanın ortalaması ${weeklyAverage(weeks).toLocaleString('tr-TR')}`,
    about: ({ unknown, weeks }) => `Yedi günlük dönemlerde tamamlanan görevler (dar kartta son 7 hafta çizilir, ortalama ${weeks.length} haftadandır). Bir görev, gerçekleşen bitiş tarihinde sayılır.${unknown ? ` Bitiş tarihi girilmemiş ${unknown} tamamlanmış görev grafikte yer almaz.` : ''}`
  }),
  // Oran, Dönem ölçülerinde zaten okunur; burada aylara dağılımı gösterilir.
  ontime: reused('ontime', {
    View: OnTimeColumns,
    finding: ({ delivery }) => {
      if (!delivery.total) return 'Karşılaştırılabilir teslim yok';
      return delivery.late.length
        ? `Son altı ayda karşılaştırılabilir ${delivery.total} teslimin ${delivery.late.length} tanesi gecikti`
        : `Son altı ayda karşılaştırılabilir ${delivery.total} teslimin tamamı termininde`;
    }
  }),
  slipped: {
    View: SlippedList,
    fluid: true,
    select: ({ tasks }) => ({ rows: deliveryDelays(tasks).filter((row) => row.days > 0).sort((left, right) => right.days - left.days) }),
    finding: ({ rows }) => (rows.length ? `${rows.length} iş terminini aşarak bitti` : 'Terminini aşan teslim yok'),
    more: ({ rows }) => ({ title: 'Terminini aşan teslimler', items: rows.map((row) => row.task) }),
    about: 'Gerçekleşen bitişi termininden sonra olan işler, en uzun gecikmeden başlayarak.'
  },
  milestones: reused('milestones', {
    select: (home) => {
      const base = HOME_VIEWS.milestones.select(home);
      const undatedCount = home.horizonTasks.filter((task) => Boolean(task.milestone || task.isMilestone) && isOpen(task) && !(task.targetFinish || task.plannedFinish || task.plannedStart)).length;
      return { ...base, undatedCount };
    },
    finding: ({ rows, undatedCount }, { today }) => {
      const next = rows.find((row) => diffDays(row.date, today) >= 0);
      if (next) return undatedCount ? `Sıradaki ${fmtAxisDate(next.date)}: ${next.task.task} (+${undatedCount} tarihsiz)` : `Sıradaki ${fmtAxisDate(next.date)}: ${next.task.task}`;
      return undatedCount ? `Tarihli kilometre taşı yok (${undatedCount} tarihsiz açık)` : 'Sırada kilometre taşı yok';
    }
  }),
  density: HOME_VIEWS.density,
  baseline: reused('baseline', {
    select: (home) => {
      const base = HOME_VIEWS.baseline.select(home);
      const openCount = home.tasks.filter(isOpen).length;
      return { ...base, openCount, uncomparable: Math.max(0, openCount - base.slips.length) };
    },
    finding: ({ slips, uncomparable }) => {
      if (!slips.length) return 'Karşılaştırılabilir baz plan yok';
      const late = slips.filter((row) => row.slipDays > 0).length;
      const suffix = uncomparable > 0 ? ` (${uncomparable} açık iş karşılaştırılamadı)` : '';
      return (late ? `${late} iş baz plandan geride` : `Karşılaştırılan ${slips.length} iş baz plana uygun`) + suffix;
    }
  }),
  aging: reused('aging', {
    finding: ({ aging }) => {
      if (!aging.total) return 'Geciken iş yok';
      const total = aging.buckets.flatMap((bucket) => bucket.items).reduce((sum, task) => sum + task.lateBy, 0);
      return `En eskisi ${aging.worstDays} gün, ortalama ${Math.round(total / aging.total)} gün gecikti`;
    },
    table: ({ aging }) => ({
      rows: aging.buckets,
      columns: [
        { ...text('label', 'Gecikme', (bucket) => bucket.label), sortValue: (bucket) => aging.buckets.indexOf(bucket) },
        count('value', 'Görev', (bucket) => bucket.value),
        {
          ...count('share', 'Pay', (bucket) => (aging.total ? percent(bucket.value, aging.total) : null)),
          unit: '%',
          render: (bucket) => (aging.total ? `%${percent(bucket.value, aging.total)}` : '—')
        }
      ]
    })
  }),
  matrix: HOME_VIEWS.matrix,
  riskMatrix: {
    View: UrgencyMatrix,
    select: ({ tasks, today }) => ({ rows: riskByState(tasks, today) }),
    finding: ({ rows }) => {
      const late = rows[0].cells.at(-1).items.length;
      return late ? `${late} kritik iş gecikti` : 'Geciken kritik iş yok';
    },
    about: 'Açık işler öncelik ve duruma göre. Koyu hücre daha çok iş demektir; kritik satırın geciken hücresine önce bakılır.',
    table: ({ rows }) => ({
      rows,
      columns: [
        { ...text('priority', 'Öncelik', (row) => row.priority.label), sortValue: (row) => rows.indexOf(row) },
        ...rows[0].cells.map(({ band }, index) => count(band.id, band.label, (row) => row.cells[index].items.length))
      ]
    })
  },
  overdue: {
    View: OverdueList,
    fluid: true,
    select: ({ tasks, today }) => ({ tasks: sortByDue(tasks.filter((task) => isLate(task, today))) }),
    finding: ({ tasks }, { today }) => {
      if (!tasks.length) return 'Geciken iş yok';
      const week = tasks.filter((task) => diffDays(task.targetFinish, today) >= -7).length;
      return week ? `${tasks.length} iş gecikti, ${week} tanesi son yedi günde` : `${tasks.length} iş gecikti`;
    },
    more: ({ tasks }) => ({ title: 'Geciken işler', items: tasks }),
    about: 'Termini geçmiş ve tamamlanmamış işler, en eski terminden başlayarak.'
  },
  critical: reused('critical', {
    select: (home) => {
      const base = HOME_VIEWS.critical.select(home);
      const { suppressedCount } = countSuppressedOpenProjects(home.tasks, home.projects);
      return { ...base, suppressedCount };
    },
    finding: ({ rows, historyMissing, openCount, suppressedCount }) => {
      if (historyMissing) return 'Kritik yol için eski görevleri yükleyin';
      if (!openCount) return 'Kritik yolda açık iş yok';
      if (!rows.length) return suppressedCount > 0 ? 'Kritik yol bu yetkiyle değerlendirilemiyor' : 'Kritik yol hesaplanamadı';
      const critical = rows.filter((row) => row.critical).length;
      const suffix = suppressedCount > 0 ? ` (${suppressedCount} kısmi erişimli proje hariç)` : '';
      return (critical ? `${critical} açık iş kritik yolda` : 'Kritik yolda açık iş yok') + suffix;
    }
  }),
  dependencies: reused('dependencies', {
    select: (home) => {
      const base = HOME_VIEWS.dependencies.select(home);
      const { suppressedCount, totalOpenProjects } = countSuppressedOpenProjects(home.tasks, home.projects);
      return { ...base, suppressedCount, allSuppressed: totalOpenProjects > 0 && suppressedCount === totalOpenProjects };
    },
    finding: ({ risks, suppressedCount, allSuppressed }) => {
      if (allSuppressed && !risks.length) return 'Bağımlılık ağı bu yetkiyle değerlendirilemiyor';
      const broken = risks.filter((risk) => risk.early).length;
      const suffix = suppressedCount > 0 ? ` (${suppressedCount} kısmi erişimli proje hariç)` : '';
      if (broken) return `${broken} işte çakışan bağımlılık var${suffix}`;
      return (risks.length ? `${risks.length} açık işin bitmemiş öncülü var` : 'Bitmemiş öncülü olan açık iş yok') + suffix;
    }
  }),
  hygiene: HOME_VIEWS.hygiene,
  scorecard: {
    View: Scorecard,
    fluid: true,
    select: ({ tasks, today, projects }) => ({ rows: projectScorecard(tasks, today, projects) }),
    finding: ({ rows }) => {
      if (!rows.length) return 'Bu kapsamda proje yok';
      const fullRows = rows.filter((row) => !row.partial);
      const partialCount = rows.length - fullRows.length;
      const comparable = fullRows.filter((row) => row.gap != null);
      const behind = comparable.filter((row) => row.gap < 0).length;
      if (behind) return `${comparable.length} tam erişimli projenin ${behind} tanesi planının gerisinde${partialCount ? ` (${partialCount} kısmi erişim hariç)` : ''}`;
      if (!comparable.length) return partialCount ? `${partialCount} proje kısmi erişimle görünüyor; tam plan durumu hesaplanamaz` : 'Plan karşılaştırması yapılabilen proje yok';
      return partialCount
        ? `Tam erişimli ${comparable.length} proje planında (${partialCount} kısmi erişim hariç)`
        : comparable.length < fullRows.length
          ? `Karşılaştırılabilen ${comparable.length}/${fullRows.length} proje planında`
          : 'Bütün projeler planında';
    },
    legend: [['is-done', 'Tamamlanan'], ['is-tick', 'Plana göre']],
    about: 'Plana göre: planlanan bitişi veya termini olan görevlerde bugüne kadar bitmesi gereken iş ile biten iş arasındaki fark. Kısmi erişimli projeler tam proje sağlığı olarak değerlendirilmez.'
  },
  attention: {
    View: AttentionList,
    fluid: true,
    select: ({ tasks, today, projects }) => {
      const partialIds = partialProjectIds(projects);
      const rows = projectHealth(tasks, today)
        .map((row) => ({ ...row, partial: partialIds.has(String(row.id)) }))
        .sort((left, right) => (right.overdue.length / right.items.length) - (left.overdue.length / left.items.length)
          || right.overdue.length - left.overdue.length
          || left.name.localeCompare(right.name, 'tr'));
      return { rows };
    },
    finding: ({ rows }) => {
      if (!rows.length) return 'Bu kapsamda proje yok';
      const fullRows = rows.filter((row) => !row.partial);
      const partialCount = rows.length - fullRows.length;
      const risky = fullRows.filter((row) => row.health === 'risk').length;
      const watch = fullRows.filter((row) => row.health === 'watch').length;
      const suffix = partialCount ? ` (${partialCount} kısmi erişim)` : '';
      if (risky) return `${risky} proje riskli${suffix}`;
      if (watch) return `${watch} proje dikkat istiyor${suffix}`;
      return fullRows.length ? `Tam erişimli projelerde risk yok${suffix}` : `${partialCount} proje kısmi erişimle görünüyor`;
    },
    legend: [['is-done', 'Tamamlanan'], ['is-tick', 'Plana göre']],
    about: 'Geciken görev payı en yüksek projeler başta. Payı %30’u aşan proje riskli, %10’u aşan dikkat gerektirir; kısmi erişimli projeler ayrıca işaretlenir.'
  },
  health: reused('health', {
    select: ({ tasks, today, projects }) => {
      const partialIds = partialProjectIds(projects);
      return { rows: projectHealth(tasks, today).map((row) => ({ ...row, partial: partialIds.has(String(row.id)) })) };
    },
    finding: ({ rows }) => {
      if (!rows.length) return 'Bu kapsamda proje yok';
      const fullRows = rows.filter((row) => !row.partial);
      const partialCount = rows.length - fullRows.length;
      const behind = fullRows.filter((row) => row.done < row.expectedCount).length;
      if (behind) return `${behind} proje planının gerisinde${partialCount ? ` (${partialCount} kısmi erişim hariç)` : ''}`;
      return fullRows.length
        ? (partialCount ? `Tam erişimli ${fullRows.length} proje planında (${partialCount} kısmi erişim hariç)` : 'Projeler planında')
        : `${partialCount} proje kısmi erişimle görünüyor`;
    },
    table: ({ rows }) => ({
      rows,
      columns: [
        text('name', 'Proje', (row) => row.name),
        share('progress', 'Tamamlanan', (row) => row.progress),
        share('expected', 'Plana göre', (row) => row.expected),
        count('late', 'Geciken', (row) => row.overdue.length),
        {
          key: 'health', label: 'Durum', type: 'multi',
          value: (row) => (row.partial ? 'partial' : row.health),
          order: ['risk', 'watch', 'partial', 'good'],
          options: scorecardHealthOption,
          render: (row) => {
            const opt = scorecardHealthOption(row.partial ? 'partial' : row.health);
            return <span className="with-mark">{opt.icon}{opt.label}</span>;
          }
        }
      ]
    })
  }),
  workload: reused('workload', {
    select: (home) => {
      const base = HOME_VIEWS.workload.select(home);
      return {
        rows: disambiguatePersonRows(base.rows),
        hiddenAssignedCount: countHiddenAssignedOpenTasks(home.tasks, home.people)
      };
    },
    finding: ({ rows, hiddenAssignedCount }) => {
      if (!rows.length) return hiddenAssignedCount > 0 ? `Kişi kırılımı ölçülemiyor (${hiddenAssignedCount} gizli sorumlu görev)` : 'Atanmış açık iş yok';
      const base = `En yoğun ${rows[0].name}, ${rows[0].items.length} açık iş`;
      return hiddenAssignedCount > 0 ? `${base} (+${hiddenAssignedCount} gizli sorumlu)` : base;
    }
  }),
  units: reused('units', {
    select: (home) => {
      const base = HOME_VIEWS.units.select(home);
      return {
        rows: disambiguateUnitRows(base.rows),
        hiddenAssignedCount: countHiddenAssignedOpenTasks(home.tasks, home.people)
      };
    },
    finding: ({ rows, hiddenAssignedCount }) => {
      if (!rows.length) return hiddenAssignedCount > 0 ? `Birim kırılımı ölçülemiyor (${hiddenAssignedCount} gizli sorumlu görev)` : 'Atanmış açık iş yok';
      const worst = [...rows].sort((left, right) => right.late.length - left.late.length)[0];
      const base = worst?.late.length ? `En çok geciken: ${worst.name}, ${worst.late.length}` : 'Birimlerde geciken iş yok';
      return hiddenAssignedCount > 0 ? `${base} (${hiddenAssignedCount} gizli sorumlu hariç)` : base;
    }
  }),
  labels: {
    View: LabelTotals,
    select: ({ tasks, today }) => ({ rows: labelTotals(tasks, today) }),
    finding: ({ rows }) => {
      const first = rows.find((row) => row.id !== '' && row.open);
      return first ? `En çok açık iş: ${first.label}, ${first.open}` : 'Etiketli açık iş yok';
    },
    legend: [['is-late', 'Geciken'], ['is-progress', 'Gecikmeyen açık'], ['is-done', 'Tamamlanan']],
    about: ({ rows }) => `Görevlerin etiketlere dağılımı; ${rows.filter((row) => row.id !== '').length} farklı etiket. En çok açık iş taşıyan başta gelir.`,
    table: ({ rows }) => ({
      rows,
      columns: [
        text('label', 'Etiket', (row) => row.label), count('total', 'Toplam', (row) => row.items.length), count('done', 'Tamamlanan', (row) => row.done.length),
        count('open', 'Açık (geciken dâhil)', (row) => row.open), count('late', 'Geciken', (row) => row.late.length), share('rate', 'Tamamlanma', (row) => row.rate)
      ]
    })
  }
});
