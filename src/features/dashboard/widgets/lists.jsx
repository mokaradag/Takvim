'use client';
import { useMediaQuery } from '../../../hooks/useMediaQuery.js';
import { useMemo } from 'react';
import { Avatar, StatusIcon, StatusPill } from '../../../components/ui.jsx';
import { Icons } from '../../../components/icons.jsx';
import { HoverListCard } from '../../../components/ui-extras.jsx';
import { EmptyRow, useTableColumns } from '../../../components/useTableColumns.jsx';
import { TR_DAYS, TR_MONTHS, addDays, diffDays, fmt, fmtAxisDate, parseDate } from '../../../scheduling/dates/index.js';
import { describeRecurrenceRule } from '../../../scheduling/recurrence/index.js';
import { Horizon } from '../Horizon.jsx';
import { HEALTH_LABELS, numberCards, percent } from '../homeMetrics.js';
import { sortByDue } from '../horizon.js';
import { EmptyNote, NumberTip, StackBar, TaskLine, TaskMark, VIZ_COLOR, fitRows, relativeDue, rowSegment, useCategoryRows, useFit, useHome, useOpenDetail, useSize } from './parts.jsx';

const NUMBER_ICONS = { all: Icons.Briefcase, overdue: Icons.Alert, in_progress: Icons.Clock, todo: Icons.Circle, done: Icons.Check };

/** Durum sayıları: üzerine gelince ilk görevler, tıklayınca ayrıntı penceresi açılır. */
export function NumberCards({ model }) {
  const { openDetail } = useHome();
  return (
    <div className="number-cards">
      {model.cards.map((card) => {
        const Icon = NUMBER_ICONS[card.id];
        // Pencere açıkken gün değişirse ya da görev kaydedilirse liste kartla birlikte yenilenir.
        const open = (opener) => openDetail(card.label, card.items, opener, (home) => numberCards(home).find((item) => item.id === card.id).items);
        return (
          <HoverListCard
            key={card.id}
            childIsTrigger
            // Dar panoda üst satırda duran iki sayı: toplam ve geciken.
            wrapperClass={`number-card-wrap${card.id === 'all' || card.id === 'overdue' ? ' is-lead' : ''}`}
            title={card.label}
            items={sortByDue(card.items)}
            limit={8}
            hideListHead
            summary={<p>{card.about}</p>}
            emptyText="Bu kümede görev yok."
            onActivate={open}
            onViewAll={open}
            renderItem={(task) => <TaskLine key={task.id} task={task} />}
          >
            <button type="button" data-tour="sayi" data-tour-key={card.id} className={`number-card is-${card.id}`} aria-haspopup="dialog">
              <span className="number-card-label"><Icon size={14} aria-hidden="true" />{card.label}</span>
              <b>{card.items.length}</b>
              <small>{card.note}</small>
              <span className="number-card-share" aria-hidden="true">
                {card.parts.map((part) => <i key={part.id} style={{ width: `${part.share}%`, background: VIZ_COLOR[part.id] }} />)}
              </span>
            </button>
          </HoverListCard>
        );
      })}
    </div>
  );
}

export function HorizonWidget({ large }) {
  const { focus, horizonTasks, people, teamIds, today, openTask, navigate, currentUserId } = useHome();
  const [ref, , height] = useSize();
  return (
    <div className="widget-fill" ref={ref}>
      <Horizon
        key={focus}
        focus={focus}
        tasks={horizonTasks}
        people={people}
        teamIds={teamIds}
        today={today}
        // Başlık, dipnot ve küme adlarının yeri düşülür; kalanı satırlardır.
        visibleRows={large ? Infinity : fitRows(height ? Math.max(120, height - (focus === 'mine' ? 172 : 68)) : 0, 42, undefined)}
        onOpenTask={openTask}
        onShowAll={() => (focus === 'mine'
          ? navigate('veri', { assigneeId: currentUserId, openOnly: true })
          : navigate(focus === 'team' ? 'kisi' : 'wbs'))}
      />
    </div>
  );
}

/** Termine göre günlere ayrılmış yaklaşan teslimler. */
export function UpcomingList({ model, large }) {
  const { today } = useHome();
  const { ref, rows: tasks } = useFit(model.tasks, { rowHeight: 56, fallback: 6, large });
  const days = [];
  for (const task of tasks) {
    const last = days.at(-1);
    if (last?.date === task.targetFinish) last.tasks.push(task);
    else days.push({ date: task.targetFinish, tasks: [task] });
  }
  if (!tasks.length) return <EmptyNote>Yaklaşan teslim yok.</EmptyNote>;
  return (
    <ol className="agenda" ref={ref}>
      {days.map(({ date, tasks: items }) => {
        const day = parseDate(date);
        const isToday = diffDays(day, today) === 0;
        return (
          <li key={date} className={isToday ? 'is-today' : undefined}>
            <div className="agenda-day">
              <b>{day.getDate()}</b>
              <small>{isToday ? 'Bugün' : `${TR_MONTHS[day.getMonth()]}, ${TR_DAYS[(day.getDay() + 6) % 7]}`}</small>
            </div>
            <div>{items.map((task) => <TaskLine key={task.id} task={task} people note={isToday ? '' : relativeDue(task, today)} />)}</div>
          </li>
        );
      })}
    </ol>
  );
}

export function TodayList({ model, large }) {
  const lines = model.groups.flatMap((group) => group.tasks.map((task) => ({ group, task })));
  const autoHeight = useMediaQuery('(max-width: 760px)');
  const { ref, rows } = useFit(lines, { autoHeight, rowHeight: 46, fallback: 6, large, reserved: model.groups.length * 28 });
  if (!lines.length) return <EmptyNote>Bugün için planlı iş yok.</EmptyNote>;
  return (
    <div className="line-groups" ref={autoHeight ? null : ref}>
      {model.groups.map((group) => {
        const shown = rows.filter((row) => row.group === group);
        return shown.length > 0 && (
          <section key={group.id}>
            <h4>{group.label}<span>{group.tasks.length}</span></h4>
            {shown.map(({ task }) => <TaskLine key={task.id} task={task} note={group.id === 'running' && task.plannedFinish ? `Bitiş ${fmtAxisDate(task.plannedFinish)}` : ''} />)}
          </section>
        );
      })}
    </div>
  );
}

export function StartingList({ model, large }) {
  const { ref, rows } = useFit(model.tasks, { rowHeight: 46, fallback: 6, large });
  if (!rows.length) return <EmptyNote>Yedi gün içinde başlayacak iş yok.</EmptyNote>;
  return <div className="widget-fill" ref={ref}>{rows.map((task) => <TaskLine key={task.id} task={task} people note={fmtAxisDate(task.plannedStart)} />)}</div>;
}

export function RecurringList({ model, large }) {
  const { ref, rows } = useFit(model.series, { rowHeight: 46, fallback: 6, large });
  if (!rows.length) return <EmptyNote>Açık tekrarlayan iş yok.</EmptyNote>;
  return (
    <div className="widget-fill" ref={ref}>
      {rows.map(({ task, date, rule, open }) => (
        <TaskLine key={task.id} task={task} meta={[rule && describeRecurrenceRule(rule), `${open} açık`].filter(Boolean).join(' · ')} note={date ? fmt(date) : 'Tarihsiz'} />
      ))}
    </div>
  );
}

export function DecisionList({ model, large }) {
  const { navigate } = useHome();
  const { ref, rows } = useFit(model.items, { rowHeight: 48, fallback: 6, large });
  if (!model.items.length) {
    return <EmptyNote missing={!model.connected}>{model.connected ? 'Bekleyen karar yok.' : 'Talepler Gerçek Sistem kipinde gelir.'}</EmptyNote>;
  }
  return (
    <ul className="decision-list" ref={ref}>
      {rows.map((item) => (
        <li key={`${item.source}:${item.requestId || item.coordinationId || item.id}`}>
          <button type="button" onClick={() => navigate('talepler', { request: { source: item.source, id: item.requestId || item.coordinationId || item.id } })}>
            <Avatar name={item.requesterName} employeeNo={item.requesterSicil} size="sm" />
            <span className="decision-text"><b>{item.taskTitle || 'Silinen görev'}</b><small>{item.requesterName}</small></span>
            <Icons.ChevronRight size={15} aria-hidden="true" />
          </button>
        </li>
      ))}
    </ul>
  );
}

const HEALTH_ORDER = ['risk', 'watch', 'partial', 'good'];
export const healthOption = (value) => value === 'partial'
  ? { label: 'Kısmi görünüm', icon: <Icons.Info size={13} aria-hidden="true" /> }
  : { label: HEALTH_LABELS[value], icon: <StatusIcon id={value} /> };
const PROJECT_COLUMNS = [
  { key: 'name', label: 'Proje', type: 'multi', value: (row) => row.id, sortValue: (row) => row.name },
  { key: 'health', label: 'Durum', type: 'multi', value: (row) => row.partial ? 'partial' : row.health, order: HEALTH_ORDER, options: healthOption },
  { key: 'progress', label: 'İlerleme', title: 'Tamamlanan görev payı', type: 'number', value: (row) => row.progress, unit: '%', firstSort: 'desc' },
  { key: 'overdue', label: 'Geciken', type: 'number', value: (row) => row.overdue.length, firstSort: 'desc', align: 'number' },
  { key: 'finish', label: 'Bitiş', title: 'Son planlanan bitiş', type: 'date', value: (row) => row.finish, align: 'number' }
];

const projectItems = (row, field) => ({ rows }) => {
  const next = rows.find((item) => item.id === row.id);
  return next ? { title: next.name + (field === 'overdue' ? ': geciken' : ''), items: next[field] } : [];
};

/** Proje tablosu: ilerleme çubuğu tamamlananı, dikey çizgi plana göre olması gerekeni gösterir. */
export function ProjectTable({ model, large }) {
  const { today } = useHome();
  const openDetail = useOpenDetail();
  const columns = useMemo(() => {
    const names = new Map(model.rows.map((row) => [row.id, row.name]));
    const [name, ...rest] = PROJECT_COLUMNS;
    return [{ ...name, options: (id) => ({ label: names.get(id) }) }, ...rest];
  }, [model.rows]);
  const table = useTableColumns(model.rows, columns, { referenceDay: today });
  const { ref, width, rows: visible } = useFit(table.rows, { rowHeight: 43, fallback: 5, large, reserved: 40 });
  // Dar kartta durum yalnızca simgesiyle, ad sütununda okunur; büyütülünce bütün sütunlar gelir.
  const narrow = !large && !table.filters.health?.length && !table.filters.finish && width > 0 && width < 560;
  const shown = narrow ? columns.filter((column) => !['health', 'finish'].includes(column.key)) : columns;
  if (!model.rows.length) return <EmptyNote missing>Bu kapsamda proje yok.</EmptyNote>;
  return (
    <div className="widget-fill" ref={ref}>
      <table className={narrow && width < 320 ? 'widget-table is-tight' : 'widget-table'}>
        <thead><tr>{shown.map((column) => table.heading(column.key))}</tr></thead>
        <tbody>
          {visible.map((row) => (
            <tr key={row.id}>
              <td>
                <button type="button" className="table-name" onClick={(event) => openDetail(row.name, row.items, { current: event.currentTarget }, projectItems(row, 'items'))}>
                  {narrow && healthOption(row.partial ? 'partial' : row.health).icon}
                  <span><b>{row.name}</b>{row.code && <small>{row.code}</small>}</span>
                  {narrow && <span className="sr-only">{row.historyMissing ? 'Geçmiş eksik' : row.partial ? 'Kısmi görünüm' : HEALTH_LABELS[row.health]}</span>}
                </button>
              </td>
              {!narrow && <td><span className="with-mark">{healthOption(row.partial ? 'partial' : row.health).icon}{row.historyMissing ? 'Geçmiş eksik' : row.partial ? 'Kısmi görünüm' : HEALTH_LABELS[row.health]}</span></td>}
              <td className="is-wide">
                 {row.progress == null ? '—' : <span className="progress-pair" title={`Tamamlanan ${row.comparableDone}/${row.comparableCount}${row.partial ? '' : `, plana göre %${row.expected}`}`}>
                  <span className="progress-track" aria-hidden="true"><i style={{ width: `${row.progress}%` }} />{!row.partial && <u style={{ left: `${row.expected}%` }} />}</span>
                  <span>%{row.progress}</span>
                </span>}
              </td>
              <td data-align="number">
                {row.overdue.length
                  ? <TaskMark title={`${row.name}: geciken`} items={row.overdue} find={projectItems(row, 'overdue')} label={`${row.name}: ${row.overdue.length} geciken görev`} className="is-count">{row.overdue.length}</TaskMark>
                  : <span className="is-quiet">0</span>}
              </td>
              {!narrow && <td data-align="number" className="is-quiet">{row.finish ? fmt(row.finish) : '—'}</td>}
            </tr>
          ))}
          {!visible.length && <EmptyRow table={table} columns={shown.length} />}
        </tbody>
      </table>
    </div>
  );
}

function PersonHead({ row, note }) {
  const { navigate } = useHome();
  const body = (
    <>
      <Avatar name={row.name} person={row.person} personId={row.personId} size="sm" />
      <span><b>{row.name}</b>{note && <small>{note}</small>}</span>
    </>
  );
  // Sicili bu kullanıcıya kapalı olan kişi süzgece verilemez; yalnızca adı okunur.
  return row.personId
    ? <button type="button" className="person-head" onClick={() => navigate('veri', { assigneeId: row.personId })}>{body}</button>
    : <span className="person-head">{body}</span>;
}

export const personHead = (row) => <PersonHead row={row} />;
export const unitHead = (row) => <span className="person-head"><span><b>{row.name}</b><small>{row.people} kişi</small></span></span>;

/** Önümüzdeki on iş gününde en rahat kişiler; koyu kutu dolu gün, açık kutu boş gündür. */
export function AvailableList({ model, large }) {
  const { today } = useHome();
  const { ref, rows } = useFit(model.rows, { rowHeight: 48, fallback: 5, large });
  if (!rows.length) return <EmptyNote missing>Ekipte kişi bulunamadı.</EmptyNote>;
  return (
    <ul className="free-list" ref={ref}>
      {rows.map((row) => (
        <li key={row.id}>
          <PersonHead row={row} note={`${row.items.length} açık iş`} />
          <span className="free-days" aria-hidden="true">
            {row.daily.map((count, day) => {
              const date = addDays(today, day);
              return count || row.free[day] ? <i key={day} title={`${fmt(date)}: ${count} iş`} className={count ? (count > 2 ? 'is-full' : 'is-busy') : ''} /> : null;
            })}
          </span>
          <em>{row.freeDays ? `${row.freeDays} gün boş` : 'Boş gün yok'}</em>
        </li>
      ))}
    </ul>
  );
}

export function MilestoneList({ model, large }) {
  const { today } = useHome();
  const autoHeight = useMediaQuery('(max-width: 760px)');
  const { ref, rows } = useFit(model.rows, { rowHeight: (width) => width <= 380 ? 76 : 46, fallback: 6, large, autoHeight });
  if (!rows.length) {
    return <EmptyNote missing={Boolean(model.undatedCount)}>
      {model.undatedCount
        ? `Tarihi belirlenmiş açık kilometre taşı yok (${model.undatedCount} tarihsiz açık kilometre taşı tarih sıralamasına girmez).`
        : 'Açık kilometre taşı yok.'}
    </EmptyNote>;
  }
  return (
    <div className="widget-fill">
      <ul className="milestone-list" ref={ref}>
        {rows.map(({ task, date }) => <li key={task.id} className={diffDays(date, today) < 0 ? 'is-late' : undefined}><i aria-hidden="true" /><time>{fmtAxisDate(date)}</time><TaskLine task={task} note={diffDays(date, today) < 0 ? `${-diffDays(date, today)} gün geçti` : diffDays(date, today) === 0 ? 'Bugün' : `${diffDays(date, today)} gün`} /></li>)}
      </ul>
      {model.undatedCount > 0 && <p className="activity-note">Tarihi belirlenmemiş {model.undatedCount} açık kilometre taşı bu sıralamaya girmez.</p>}
    </div>
  );
}

export function HygieneList({ model }) {
  const { hygiene } = model;
  if (!hygiene.openCount) return <EmptyNote>Açık görev yok.</EmptyNote>;
  return (
    <div className="hygiene">
      <p className="hygiene-score"><b>%{percent(hygiene.cleanCount, hygiene.openCount)}</b><small>{hygiene.cleanCount} / {hygiene.openCount} açık görev eksiksiz</small></p>
      <ul>
        {hygiene.checks.map((check) => (
          <li key={check.id}>
            <TaskMark title={check.label} items={check.items} find={(next) => next.hygiene.checks.find((item) => item.id === check.id)?.items} label={`${check.label}: ${check.value}`} summary={<p>{check.explain}</p>}>
              <StatusIcon id={check.value ? 'watch' : 'good'} />
              <span>{check.label}</span>
              <b>{check.value}</b>
            </TaskMark>
          </li>
        ))}
      </ul>
    </div>
  );
}

function gapText({ gapDays, early }) {
  if (early && gapDays === 0) return 'erken başlangıç';
  if (gapDays == null) return 'gün payı hesaplanamadı';
  if (gapDays < 0) return `${-gapDays} iş günü çakışıyor`;
  return gapDays ? `${gapDays} iş günü pay` : 'boşluk yok';
}

/** Bitmemiş öncül → pay → ardıl iş. */
export function DependencyChain({ model, large }) {
  const { openTask } = useHome();
  const { ref, rows } = useFit(model.risks, { rowHeight: 62, fallback: 4, large });
  if (!rows.length) {
    if (model.historyMissing) return <EmptyNote missing>Öncülleri doğrulamak için eski görevleri yükleyin.</EmptyNote>;
    if (model.incomplete) return <EmptyNote missing>Öncül bilgisi eksik veya geçersiz. Bağımlılık ağı değerlendirilemiyor.</EmptyNote>;
    if (model.allSuppressed) return <EmptyNote missing>Bağımlılık ağı bu yetkiyle değerlendirilemiyor.</EmptyNote>;
    if (model.suppressedCount) return <EmptyNote missing>Yetkili ağda bitmemiş öncül yok ({model.suppressedCount} kısmi erişimli proje değerlendirme dışı).</EmptyNote>;
    return <EmptyNote>Bitmemiş öncülü olan açık iş yok.</EmptyNote>;
  }
  return (
    <ul className="chain" ref={ref}>
      {rows.map((risk) => (
        <li key={risk.task.id}>
          <button type="button" onClick={() => openTask(risk.predecessor)}>
            <StatusPill task={risk.predecessor} />
            <b>{risk.predecessor.task}</b>
          </button>
          <span className={`chain-link${risk.early ? ' is-broken' : ''}`}><em>{gapText(risk)}</em></span>
          <button type="button" onClick={() => openTask(risk.task)}>
            <small>{risk.blockingCount} bitmemiş öncül{risk.task.plannedStart ? ` · ${fmtAxisDate(risk.task.plannedStart)} başlangıç` : ''}</small>
            <b>{risk.task.task}</b>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Bolluğu en az olan işler; bolluğu olmayanlar kritik yoldadır. */
export function CriticalList({ model, large }) {
  const { ref, rows } = useFit(model.rows, { rowHeight: 48, fallback: 6, large });
  if (!rows.length && model.historyMissing) return <EmptyNote missing>Geçmiş yüklenmeden kritik yol hesaplanamaz.</EmptyNote>;
  if (!rows.length && !model.missingCount && model.suppressedCount > 0) return <EmptyNote missing>Kritik yol bu yetkiyle değerlendirilemiyor.</EmptyNote>;
  if (!rows.length && model.openCount === 0) return <EmptyNote>Açık görev yok.</EmptyNote>;
  if (!rows.length) return <EmptyNote missing>Kritik yol hesabı için plan tarihleri ve bağımlılıklar gerekir.</EmptyNote>;
  return (
    <div className="widget-fill" ref={ref}>
      {rows.map(({ task, floatDays, critical }) => (
        <TaskLine key={task.id} task={task} people note={critical ? <span className="is-late">Bolluk yok</span> : `${floatDays} gün bolluk`} />
      ))}
    </div>
  );
}

const labelSegments = (row) => {
  const late = new Set(row.late);
  return [
    { id: 'late', label: 'geciken', items: row.late, color: VIZ_COLOR.overdue },
    { id: 'open', label: 'açık', items: row.items.filter((task) => !late.has(task)), color: VIZ_COLOR.in_progress }
  ];
};

export function LabelBars({ model, large }) {
  const { ref, rows, pagination } = useCategoryRows(model.rows, large, 36, 7);
  const peak = Math.max(1, ...rows.map((row) => row.items.length));
  if (!rows.length) return <EmptyNote>Açık görev yok.</EmptyNote>;
  return (
    <><ul className="viz-rows is-compact" ref={ref}>
      {rows.map((row) => (
        <li key={row.id}>
          <span className={row.id === '' ? 'is-quiet' : undefined} title={row.label}>{row.label}</span>
          <StackBar
            name={row.label}
            scale={row.items.length / peak}
            segments={labelSegments(row)}
            find={({ rows: next }, id) => rowSegment(next, row, labelSegments, id)}
          />
          <b>{row.items.length}</b>
        </li>
      ))}
    </ul>{pagination}</>
  );
}

/** Son altı ayda termininde ve gecikmeli biten işler, ay ay. */
export function OnTimeColumns({ model }) {
  const { delivery } = model;
  const peak = Math.max(1, ...delivery.rows.map((row) => row.items.length));
  if (!delivery.total) return <EmptyNote missing>Son altı ayda veri gününe kadar karşılaştırılabilir teslim yok.</EmptyNote>;
  return (
    <ol className="viz-columns">
      {delivery.rows.map((row) => {
        const label = TR_MONTHS[row.date.getMonth()];
        return (
          <li key={label}>
            <TaskMark title={`${label} ayında karşılaştırılabilir teslimler`} items={row.items} find={(next) => next.delivery.rows.find((item) => +item.date === +row.date)?.items} label={`${label}: ${row.items.length} karşılaştırılabilir teslim, ${row.onTime.length} iş termininde`} summary={<NumberTip rows={[['Termininde', row.onTime.length, 'is-done'], ['Gecikmeli', row.late.length, 'is-late']]} />}>
              <b>{row.items.length || ''}</b>
              <span className="viz-column-track is-split">
                {row.late.length > 0 && <i style={{ height: `${(row.late.length / peak) * 100}%`, background: VIZ_COLOR.overdue }} />}
                {row.onTime.length > 0 && <i style={{ height: `${(row.onTime.length / peak) * 100}%`, background: VIZ_COLOR.done }} />}
              </span>
              <small>{label}</small>
            </TaskMark>
          </li>
        );
      })}
    </ol>
  );
}

export function OnTimeChart({ model }) {
  const { delivery } = model;
  return (
    <div className="ontime">
      {delivery.total > 0 && <p className="hygiene-score"><b>%{percent(delivery.onTime, delivery.total)}</b><small>{delivery.onTime} / {delivery.total} iş termininde</small></p>}
      <OnTimeColumns model={model} />
    </div>
  );
}
