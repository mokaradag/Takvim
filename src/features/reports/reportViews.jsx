'use client';
import { DataTable } from '../../components/DataTable.jsx';
import { Icons } from '../../components/icons.jsx';
import { HoverListCard } from '../../components/ui-extras.jsx';
import { StatusIcon } from '../../components/ui.jsx';
import { diffDays, fmt, fmtAxisDate, fmtISO } from '../../scheduling/dates/index.js';
import { taskCompletionDate } from '../../scheduling/metrics/index.js';
import { HEALTH_LABELS, isLate, percent } from '../dashboard/homeMetrics.js';
import { sortByDue } from '../dashboard/horizon.js';
import { UrgencyMatrix, bandPath, linePath, linePlot, PlotGrid, ScrubTip, useScrub } from '../dashboard/widgets/charts.jsx';
import { HOME_VIEWS, count, share, text } from '../dashboard/widgets/index.jsx';
import { OnTimeColumns, healthOption } from '../dashboard/widgets/lists.jsx';
import {
  EmptyNote, StackBar, TaskLine, TaskMark, VIZ_COLOR, rowSegment, useFit, useHome, useOpenDetail, useSize
} from '../dashboard/widgets/parts.jsx';
import {
  completionCurve, cumulativeFlow, deliveryDelays, labelTotals, monthlyMeasures, periodMeasures, projectScorecard, riskByState
} from './reportMetrics.js';

/** Küçük eğilim çizgisi: son aylar. Ölçülemeyen ayda çizgi kopar, sıfıra inmez. */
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
      <circle cx={last[0]} cy={last[1]} r="3.5" />
    </svg>
  );
}

const MEASURE_ICONS = { completion: Icons.Check, onTime: Icons.Target, cycle: Icons.Clock, open: Icons.Briefcase };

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
      list: 'Terminini aşan teslimler', items: onTime.late,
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
  const openDetail = useOpenDetail();
  return (
    <div className="number-cards is-measures">
      {measureCards(model).map((card) => {
        const Icon = MEASURE_ICONS[card.id];
        const open = (opener) => openDetail(card.list, card.items, opener, (next) => measureCards(next).find((item) => item.id === card.id).items);
        return (
          <HoverListCard
            key={card.id}
            childIsTrigger
            wrapperClass="number-card-wrap"
            title={card.list}
            items={card.ordered ? card.items : sortByDue(card.items)}
            limit={8}
            hideListHead
            summary={<p>{card.about}</p>}
            emptyText="Bu kümede görev yok."
            onActivate={open}
            onViewAll={open}
            renderItem={(task) => <TaskLine key={task.id} task={task} />}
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

/** Gün ekseni: sığdığı kadar etiket, sonuncusu her zaman bugündür. */
function DayTicks({ points, plot }) {
  const every = Math.max(1, Math.ceil(points.length / Math.max(2, Math.floor((plot.right - plot.left) / 62))));
  const last = points.length - 1;
  return points.map((point, index) => {
    if ((last - index) % every) return null;
    return <text key={+point.date} x={index === last ? plot.right : plot.x(point.offset)} y={plot.bottom + 20} className={index === last ? 'is-end is-last' : undefined}>{index === last ? 'Bugün' : fmtAxisDate(point.date)}</text>;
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
  const { days } = model.flow;
  const plot = linePlot({ width, height, span: days.at(-1).offset, high: Math.max(1, ...days.map(flowTotal)) });
  const { point, slider } = useScrub(days, plot);
  if (!flowTotal(days.at(-1))) return <EmptyNote missing>Planı başlamış görev yok.</EmptyNote>;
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

function TaskRows({ rows: all, large, empty, line }) {
  const { ref, rows } = useFit(all, { rowHeight: 46, fallback: 6, large });
  if (!all.length) return <EmptyNote>{empty}</EmptyNote>;
  return <div className="widget-fill" ref={ref}>{rows.map(line)}</div>;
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

function ProgressTrack({ row }) {
  return <span className="progress-track" aria-hidden="true"><i style={{ width: `${row.progress}%` }} /><u style={{ left: `${row.expected}%` }} /></span>;
}

/** En çok ilgi isteyen projeler başta; çubuk tamamlananı, dikey çizgi plana göre olması gerekeni gösterir. */
function AttentionList({ model, large }) {
  const openDetail = useOpenDetail();
  const { ref, rows } = useFit(model.rows, { rowHeight: 58, fallback: 5, large });
  if (!model.rows.length) return <EmptyNote missing>Bu kapsamda proje yok.</EmptyNote>;
  const pending = (row) => (row.overdue.length ? row.overdue : row.open);
  return (
    <ul className="attention-list" ref={ref}>
      {rows.map((row) => (
        <li key={row.id}>
          <button type="button" onClick={(event) => openDetail(`${row.name}: ${row.overdue.length ? 'geciken' : 'açık'}`, pending(row), { current: event.currentTarget }, projectFinder(row, pending))}>
            <StatusIcon id={row.health} />
            <b>{row.name}</b>
            <em className={row.overdue.length ? 'is-late' : undefined}>{row.overdue.length ? `${row.overdue.length} geciken` : 'Gecikme yok'}</em>
            <ProgressTrack row={row} />
            <span className="sr-only">Tamamlanan yüzde {row.progress}, plana göre yüzde {row.expected}, {HEALTH_LABELS[row.health]}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

const gapText = (gap) => (gap === 0 ? 'Planında' : `${Math.abs(gap)} iş ${gap < 0 ? 'geride' : 'önde'}`);
const unknown = <span className="is-quiet" aria-label="Hesaplanamıyor">—</span>;

/** Proje karnesi: her ölçü yan yana; her sütun sıralanır ve süzülür. */
function Scorecard({ model }) {
  const { today } = useHome();
  const openDetail = useOpenDetail();
  if (!model.rows.length) return <EmptyNote missing>Bu kapsamda proje yok.</EmptyNote>;
  const names = new Map(model.rows.map((row) => [row.id, row.name]));
  const columns = [
    {
      key: 'name', label: 'Proje', type: 'multi', value: (row) => row.id, sortValue: (row) => row.name, options: (id) => ({ label: names.get(id) }),
      render: (row) => (
        <button type="button" className="table-name" onClick={(event) => openDetail(row.name, row.items, { current: event.currentTarget }, projectFinder(row, (next) => next.items))}>
          <span><b>{row.name}</b>{row.code && <small>{row.code}</small>}</span>
        </button>
      )
    },
    { key: 'health', label: 'Durum', type: 'multi', value: (row) => row.health, order: ['risk', 'watch', 'good'], options: healthOption, render: (row) => <span className="with-mark">{healthOption(row.health).icon}{HEALTH_LABELS[row.health]}</span> },
    count('total', 'Toplam', (row) => row.items.length),
    count('done', 'Tamamlanan', (row) => row.done),
    count('overdue', 'Geciken', (row) => row.overdue.length, {
      render: (row) => (row.overdue.length
        ? <TaskMark title={`${row.name}: geciken`} items={row.overdue} find={projectFinder(row, (next) => next.overdue)} label={`${row.name}: ${row.overdue.length} geciken görev`} className="is-count">{row.overdue.length}</TaskMark>
        : <span className="is-quiet">0</span>)
    }),
    {
      key: 'progress', label: 'İlerleme', title: 'Tamamlanan görev payı; dikey çizgi plana göre olması gereken', type: 'number', unit: '%', firstSort: 'desc', className: 'is-wide', value: (row) => row.progress,
      render: (row) => <span className="progress-pair" title={`Tamamlanan ${row.done}/${row.items.length}, plana göre %${row.expected}`}><ProgressTrack row={row} /><span>%{row.progress}</span></span>
    },
    { key: 'gap', label: 'Plana göre', type: 'number', firstSort: 'asc', align: 'number', value: (row) => row.gap, render: (row) => <span className={row.gap < 0 ? 'is-late' : undefined}>{gapText(row.gap)}</span> },
    { key: 'onTime', label: 'Zamanında', title: 'Termini ve bitişi bilinen teslimlerden zamanında olanlar', type: 'number', unit: '%', firstSort: 'desc', align: 'number', value: (row) => row.onTime, render: (row) => (row.onTime == null ? unknown : `%${row.onTime}`) },
    { key: 'cycle', label: 'Ort. süre', title: 'Ortalama çevrim süresi, gün', type: 'number', align: 'number', value: (row) => row.cycle, render: (row) => (row.cycle == null ? unknown : `${row.cycle} gün`) },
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
    { id: 'open', label: 'açık', items: row.items.filter((task) => !late.has(task) && !done.has(task)), color: VIZ_COLOR.in_progress },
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

const reused = (id, view) => ({ ...HOME_VIEWS[id], ...view });
const FLOW_LEGEND = [...FLOW_BANDS].reverse().map((band) => [band.key, band.label]);

/** Rapor bileşenlerinin görünümü; alanlar için bkz. dashboard/widgets/index.jsx · HOME_VIEWS. */
export const REPORT_VIEWS = Object.freeze({
  measures: {
    bare: true,
    View: MeasureStrip,
    select: ({ tasks, today }) => ({ measures: periodMeasures(tasks, today), months: monthlyMeasures(tasks, today) })
  },
  status: HOME_VIEWS.status,
  completions: {
    View: CompletionChart,
    select: ({ tasks, today }) => ({ points: completionCurve(tasks, today), undated: tasks.filter((task) => task.status === 'done' && !taskCompletionDate(task)).length }),
    finding: ({ points }) => `Son 30 günde ${points.at(-1).done - points[0].done} iş bitti`,
    about: ({ undated }) => `Her güne kadar tamamlanmış işlerin toplamı; gerçekleşen bitiş tarihine göre. Eğri dikleşirse tempo artmıştır.${undated ? ` Bitiş tarihi girilmemiş ${undated} tamamlanmış görev eğride yer almaz.` : ''}`,
    table: ({ points }) => ({
      rows: [...points].reverse(),
      columns: [{ key: 'date', label: 'Gün', type: 'date', value: (point) => fmtISO(point.date), firstSort: 'desc', render: (point) => fmt(point.date) }, count('done', 'Tamamlanan', (point) => point.done)]
    })
  },
  flow: {
    View: FlowChart,
    select: ({ tasks, today }) => ({ flow: cumulativeFlow(tasks, today) }),
    finding: ({ flow }) => `Bugün ${flow.days.at(-1).progress} iş sürüyor, ${flow.days.at(-1).todo} iş başlamayı bekliyor`,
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
    finding: ({ weeks }) => `Son 7 günde ${weeks.at(-1).done.length} iş bitti, haftalık ortalama ${Math.round(weeks.reduce((sum, week) => sum + week.done.length, 0) / weeks.length)}`
  }),
  // Oran, Dönem ölçülerinde zaten okunur; burada aylara dağılımı gösterilir.
  ontime: reused('ontime', {
    View: OnTimeColumns,
    finding: ({ delivery }) => {
      if (!delivery.total) return 'Karşılaştırılabilir teslim yok';
      return delivery.late.length ? `Son altı ayda ${delivery.total} teslimin ${delivery.late.length} tanesi gecikti` : 'Son altı ayın bütün teslimleri termininde';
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
  milestones: HOME_VIEWS.milestones,
  density: HOME_VIEWS.density,
  baseline: HOME_VIEWS.baseline,
  aging: reused('aging', {
    finding: ({ aging }) => {
      if (!aging.total) return 'Geciken iş yok';
      const total = aging.buckets.flatMap((bucket) => bucket.items).reduce((sum, task) => sum + task.lateBy, 0);
      return `En eskisi ${aging.worstDays} gün, ortalama ${Math.round(total / aging.total)} gün gecikti`;
    }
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
  critical: HOME_VIEWS.critical,
  dependencies: HOME_VIEWS.dependencies,
  hygiene: HOME_VIEWS.hygiene,
  scorecard: {
    View: Scorecard,
    fluid: true,
    select: ({ tasks, today }) => ({ rows: projectScorecard(tasks, today) }),
    finding: ({ rows }) => {
      const behind = rows.filter((row) => row.gap < 0).length;
      return behind ? `${rows.length} projenin ${behind} tanesi planının gerisinde` : 'Bütün projeler planında';
    },
    legend: [['is-done', 'Tamamlanan'], ['is-tick', 'Plana göre']],
    about: 'Plana göre: bugüne kadar bitmesi gereken iş ile biten iş arasındaki fark. Planlanan bitişi olmayan görevde termin okunur. Zamanında ve ortalama süre, gerçekleşen tarihi bilinen işlerden hesaplanır; ölçülemeyen değer çizgiyle gösterilir.'
  },
  attention: {
    View: AttentionList,
    fluid: true,
    select: ({ tasks, today }) => ({ rows: projectScorecard(tasks, today) }),
    finding: ({ rows }) => {
      const risky = rows.filter((row) => row.health === 'risk').length;
      const watch = rows.filter((row) => row.health === 'watch').length;
      if (risky) return `${risky} proje riskli`;
      return watch ? `${watch} proje dikkat istiyor` : 'Riskli proje yok';
    },
    legend: [['is-done', 'Tamamlanan'], ['is-tick', 'Plana göre']],
    about: 'Geciken görev payı en yüksek projeler başta. Payı %30’u aşan proje riskli, %10’u aşan dikkat gerektirir.'
  },
  health: HOME_VIEWS.health,
  workload: HOME_VIEWS.workload,
  units: HOME_VIEWS.units,
  labels: {
    View: LabelTotals,
    select: ({ tasks, today }) => ({ rows: labelTotals(tasks, today) }),
    finding: ({ rows }) => {
      const first = rows.find((row) => row.id !== '' && row.open);
      return first ? `En çok açık iş: ${first.label}, ${first.open}` : 'Etiketli açık iş yok';
    },
    legend: [['is-late', 'Geciken'], ['is-progress', 'Açık'], ['is-done', 'Tamamlanan']],
    about: ({ rows }) => `Görevlerin etiketlere dağılımı; ${rows.filter((row) => row.id !== '').length} farklı etiket. En çok açık iş taşıyan başta gelir.`,
    table: ({ rows }) => ({
      rows,
      columns: [
        text('label', 'Etiket', (row) => row.label), count('total', 'Toplam', (row) => row.items.length), count('done', 'Tamamlanan', (row) => row.done.length),
        count('open', 'Açık', (row) => row.open), count('late', 'Geciken', (row) => row.late.length), share('rate', 'Tamamlanma', (row) => row.rate)
      ]
    })
  }
});
