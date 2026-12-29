'use client';
import { depId } from '../../../scheduling/dependencies/index.js';
import { StatusIcon } from '../../../components/ui.jsx';
import { diffDays, endOfWeek, fmt, fmtAxisDate, fmtISO, parseDate } from '../../../scheduling/dates/index.js';
import { decisionLink } from '../../decision/decisionLink.js';
import { notificationCenterCounts, notificationCenterItems } from '../../notifications/notificationCenterItems.js';
import {
  URGENCY_BANDS, availablePeople, baselineSlips, deliveryDensity, dependencyRisks, floatRanking, isLate, isOpen,
  labelBreakdown, nextRecurrences, numberCards, onTimeDelivery, openMilestones, percent, planCurve, planStanding, distinctRows, projectComparison, startingSoon,
  loadBreakdown, partialProjectIds, teamLoad, todayPlan, unitLoad, urgencyMatrix, weeklyDeliveries
} from '../homeMetrics.js';
import { selectOverdueAging, selectPlanHygiene } from '../planHealth.js';
import { STATUS_DISTRIBUTION_BUCKETS, selectStatusDistribution } from '../statusDistribution.js';
import { sortByDue } from '../horizon.js';
import { ColumnRow, CurveChart, DensityChart, HealthChart, LoadChart, MonthCalendar, SlipChart, StatusChart, TrendChart, UrgencyMatrix } from './charts.jsx';
import {
  AvailableList, CriticalList, DecisionList, DependencyChain, HorizonWidget, HygieneList, LabelBars, MilestoneList, NumberCards,
  OnTimeChart, ProjectTable, RecurringList, StartingList, TodayList, UpcomingList, healthOption, personHead, unitHead
} from './lists.jsx';
import { EmptyNote, NumberTip, VIZ_COLOR } from './parts.jsx';

const LOAD_LEGEND = [['is-late', 'Geciken'], ['is-progress', 'Bu hafta teslim'], ['is-todo', 'Sonra veya terminsiz']];

const WorkloadChart = (props) => <LoadChart {...props} renderHead={personHead} />;
const UnitChart = (props) => <LoadChart {...props} renderHead={unitHead} />;

const STATUS_ORDER = ['overdue', 'in_progress', 'todo', 'done'];
const AGING_LABELS = { fresh: '1–7 gün', stale: '8–30', critical: '31–90', chronic: '91+' };

function AgingColumns({ model }) {
  if (!model.aging.total) return <EmptyNote>Termini geçmiş açık iş yok.</EmptyNote>;
  return (
    <ColumnRow find={(next, id) => next.aging.buckets.find((bucket) => bucket.id === id)?.items} columns={model.aging.buckets.map((bucket, index) => ({
      id: bucket.id,
      title: `${bucket.label} geciken`,
      label: AGING_LABELS[bucket.id],
      items: bucket.items,
      color: VIZ_COLOR.overdue,
      opacity: 0.45 + index * 0.18,
      summary: <NumberTip rows={[['Pay', `%${percent(bucket.value, model.aging.total)}`]]} />
    }))} />
  );
}

function projectModel({ tasks, today, projects, missingProjects, historyMissing }) {
  const rows = projectComparison(tasks, today, projects, missingProjects);
  const names = distinctRows(rows, (row) => row.code);
  return { rows: names, historyMissing };
}

function planFinding({ rows, historyMissing }) {
  if (historyMissing || rows.some((row) => row.historyMissing)) return 'Geçmiş eksik. Plan karşılaştırması için eski görevleri yükleyin.';
  if (!rows.length) return 'Bu kapsamda proje yok';
  const full = rows.filter((row) => !row.partial);
  const comparable = full.filter((row) => row.gap != null);
  const behind = comparable.filter((row) => row.gap < 0).length;
  const notes = [
    full.length > comparable.length && `${full.length - comparable.length} proje karşılaştırılamıyor`,
    rows.length > full.length && `${rows.length - full.length} kısmi erişim hariç`
  ].filter(Boolean);
  const finding = !comparable.length ? 'Plan karşılaştırması yapılamıyor'
    : behind ? `${comparable.length} projenin ${behind} tanesi planının gerisinde`
      : `${comparable.length} proje planında`;
  return notes.length ? `${finding} (${notes.join(', ')})` : finding;
}

function networkScope({ tasks, projects }) {
  const partial = partialProjectIds(projects);
  const visible = (task) => !partial.has(String(task.projectId));
  const open = tasks.filter(isOpen);
  const suppressedCount = new Set(open.filter((task) => !visible(task)).map((task) => task.projectId)).size;
  return { open, visible, suppressedCount };
}

function networkNote({ suppressedCount, missingCount }) {
  const notes = [
    suppressedCount && `${suppressedCount} kısmi erişimli proje hariç`,
    missingCount && `${missingCount} açık iş için kritik yol hesaplanamadı`
  ].filter(Boolean);
  return notes.length ? ` (${notes.join(', ')})` : '';
}

function assignedLoad({ tasks, people, today, teamIds, focus }) {
  const { rows, hiddenAssignedCount } = loadBreakdown(tasks, people, today, focus === 'team' ? teamIds : null);
  return { rows: rows.filter((row) => row.items.length), hiddenAssignedCount };
}

/* Tablo görünümünün sütunları; süzgeç türü sütunun taşıdığı değerden bellidir. */
export const text = (key, label, value) => ({ key, label, type: 'text', value });
export const count = (key, label, value, options) => ({ key, label, type: 'number', value, align: 'number', firstSort: 'desc', ...options });
export const share = (key, label, value) => count(key, label, value, { unit: '%', render: (row) => value(row) == null ? '—' : `%${value(row)}` });
const day = (key, label, value) => ({ key, label, type: 'date', value, align: 'number', render: (row) => (value(row) ? fmt(value(row)) : '—') });
const state = (key, label, value, order, options) => ({
  key, label, type: 'multi', value, order, options,
  render: (row) => <span className="with-mark">{options(value(row)).icon}{options(value(row)).label}</span>
});
const statusOption = (id) => ({ label: STATUS_DISTRIBUTION_BUCKETS.find((bucket) => bucket.id === id).label, icon: <StatusIcon id={id} /> });

/**
 * Ana sayfa bileşenlerinin görünümü. `select` sayfanın ortak verisinden modeli kurar,
 * `finding` başlıkta okunan tek cümlelik bulgudur, `about` ölçünün tanımıdır.
 * `table` olan bileşen aynı sayıları tablo olarak da gösterir.
 */
export const HOME_VIEWS = Object.freeze({
  counts: {
    bare: true,
    View: NumberCards,
    select: (home) => ({ cards: numberCards(home) })
  },
  horizon: {
    View: HorizonWidget,
    select: ({ horizonTasks, today }) => ({ week: horizonTasks.filter((task) => isOpen(task) && task.targetFinish && diffDays(task.targetFinish, today) <= diffDays(endOfWeek(today), today) && !isLate(task, today)).length }),
    finding: ({ week }) => (week ? `Bu hafta ${week} iş teslim bekliyor` : 'Bu hafta teslim yok'),
    about: 'Geçen haftadan başlayan beş haftalık şerit. Bugüne bakar; tarih aralığından etkilenmez. Tarihler Gantt’ta ve görev penceresinde düzenlenir.'
  },
  upcoming: {
    View: UpcomingList,
    fluid: true,
    select: ({ horizonTasks, today }) => ({ tasks: sortByDue(horizonTasks.filter((task) => isOpen(task) && task.targetFinish && diffDays(task.targetFinish, today) >= 0)) }),
    finding: ({ tasks }, { today }) => {
      const soon = tasks.filter((task) => diffDays(task.targetFinish, today) < 3).length;
      return soon ? `Üç gün içinde ${soon} teslim` : 'Üç gün içinde teslim yok';
    },
    more: ({ tasks }) => ({ title: 'Yaklaşan teslimler', items: tasks }),
    about: 'Termini en yakın olan, henüz tamamlanmamış görevler.'
  },
  today: {
    View: TodayList,
    fluid: true,
    select: ({ horizonTasks, today }) => ({ groups: todayPlan(horizonTasks, today) }),
    finding: ({ groups }) => {
      const due = groups.find((group) => group.id === 'due')?.tasks.length || 0;
      return due ? `Bugün ${due} teslim var` : 'Bugün teslim yok';
    },
    about: 'Bugün teslim edilecek, bugün başlayan ve planı bugünü kapsayan işler.'
  },
  starting: {
    View: StartingList,
    fluid: true,
    select: ({ horizonTasks, today }) => ({ tasks: startingSoon(horizonTasks, today) }),
    finding: ({ tasks }) => (tasks.length ? `${tasks.length} iş başlamak üzere` : 'Sırada başlayacak iş yok'),
    about: 'Planlanan başlangıcı önümüzdeki yedi güne düşen, henüz başlamamış işler.'
  },
  calendar: {
    View: MonthCalendar,
    select: ({ horizonTasks, today, shift = 0 }) => ({ count: horizonTasks.filter((task) => {
      const due = task.targetFinish ? parseDate(task.targetFinish) : null;
      return due && isOpen(task) && due.getMonth() + 12 * due.getFullYear() === today.getMonth() + shift + 12 * today.getFullYear();
    }).length }),
    finding: ({ count }) => (count ? `Seçilen ayda ${count} açık teslim` : 'Seçilen ayda açık teslim yok'),
    about: 'Günün altındaki sayı o gün termini olan görevlerdir. Baklava kilometre taşını, soluk gün tatili gösterir.'
  },
  decisions: {
    View: DecisionList,
    fluid: true,
    select: ({ requests }) => {
      const { scheduleSummary, notificationSummary, connected, ...sources } = requests;
      return {
        connected,
        count: notificationCenterCounts(scheduleSummary, notificationSummary).pendingCount,
        items: notificationCenterItems(sources, 50).filter((item) => item.actionable)
      };
    },
    finding: ({ count }) => (count ? `${count} talep yanıt bekliyor` : 'Bekleyen talep yok'),
    about: 'Sizin kararınızı bekleyen tarih ve atama talepleri. Karar Talepler sayfasında verilir.'
  },
  recurring: {
    View: RecurringList,
    fluid: true,
    select: ({ horizonTasks }) => ({ series: nextRecurrences(horizonTasks) }),
    finding: ({ series }) => (series.length ? `${series.length} seri sürüyor` : 'Süren seri yok'),
    about: 'Her tekrar serisinin sıradaki açık işi.'
  },
  trend: {
    View: TrendChart,
    link: decisionLink('outlook', 'Öngörü'),
    select: ({ tasks, today }) => ({ weeks: weeklyDeliveries(tasks, today), unknown: tasks.filter((task) => task.status === 'done' && !task.actualFinish).length }),
    finding: ({ weeks }) => `Son 7 günde ${weeks.at(-1).done.length} iş bitti, önceki 7 günde ${weeks.at(-2).done.length}`,
    legend: [['is-done', 'Tamamlanan'], ['is-target', 'Termini gelen']],
    about: ({ unknown }) => `Yedi günlük dönemlerde tamamlanan görevler. Bir görev, gerçekleşen bitiş tarihinde sayılır.${unknown ? ` Bitiş tarihi girilmemiş ${unknown} tamamlanmış görev grafikte yer almaz.` : ''}`,
    table: ({ weeks }) => ({
      rows: [...weeks].reverse(),
      columns: [
        { key: 'start', label: 'Dönem', type: 'multi', sortValue: (week) => fmtISO(week.start), value: (week) => `${fmt(week.start)} – ${fmt(week.end)}`, align: undefined, firstSort: 'desc', render: (week) => `${fmtAxisDate(week.start)} – ${fmtAxisDate(week.end)}` },
        count('done', 'Tamamlanan', (week) => week.done.length),
        count('due', 'Termini gelen', (week) => week.due.length)
      ]
    })
  },
  status: {
    View: StatusChart,
    select: ({ tasks, today }) => selectStatusDistribution(tasks, today),
    finding: ({ completionRate }) => `Tamamlanma oranı %${completionRate}`,
    about: 'Her görev tek bir durumda sayılır; termini geçmiş açık görev “Geciken” olur.',
    table: ({ segments, total }) => ({
      rows: segments,
      columns: [
        state('id', 'Durum', (segment) => segment.id, STATUS_ORDER, statusOption),
        count('value', 'Görev', (segment) => segment.value),
        share('share', 'Pay', (segment) => percent(segment.value, total))
      ]
    })
  },
  curve: {
    View: CurveChart,
    select: ({ tasks, today, projects, historyMissing }) => {
      const partial = partialProjectIds(projects);
      const limited = tasks.some((task) => partial.has(String(task.projectId)));
      const curve = planCurve(tasks, today);
      return { curve, limited, historyMissing, standing: planStanding(tasks, today), now: curve?.points.findLast((point) => point.actual != null) || null };
    },
    finding: ({ now, limited, historyMissing, standing: { gap, offCurve } }) => {
      if (historyMissing) return 'Geçmiş eksik. Yalnız yüklenen görevler gösteriliyor.';
      if (limited) return 'Kısmi erişim. Yalnız görünür görevler gösteriliyor.';
      if (!now) return 'Plan tarihi yeterli değil';
      const suffix = offCurve > 0 ? ` · ${offCurve} bitiş çizgi dışında` : '';
      const base = gap === 0
        ? (offCurve > 0 ? 'Duruma göre planında' : 'Plan ile gerçekleşen aynı noktada')
        : `Planın ${Math.abs(gap)} iş ${gap < 0 ? 'gerisinde' : 'önünde'}`;
      return base + suffix;
    },
    legend: [['is-plan', 'Planlanan'], ['is-done', 'Tamamlanan']],
    about: ({ standing }) => ['Planlanan ve gerçekleşen bitişlerin birikimli sayısı.',
      standing.offCurve > 0 && `Bitiş tarihi girilmemiş ya da ileri tarihli ${standing.offCurve} tamamlanmış görev çizgide yer almaz ama bitmiş sayılır.`,
      standing.unplanned > 0 && `Planlanan bitişi olmayan ${standing.unplanned} görev bu karşılaştırmaya girmez.`].filter(Boolean).join(' '),
    table: ({ curve }) => ({
      rows: curve?.points || [],
      columns: [
        { ...day('date', 'Gün', (point) => fmtISO(point.date)), align: undefined },
        count('planned', 'Planlanan', (point) => point.planned),
        count('actual', 'Tamamlanan', (point) => point.actual, { render: (point) => point.actual ?? '—' })
      ]
    })
  },
  ontime: {
    View: OnTimeChart,
    select: ({ tasks, today }) => ({ delivery: onTimeDelivery(tasks, today) }),
    finding: ({ delivery }) => (!delivery.total ? 'Karşılaştırılabilir teslim yok' : delivery.late.length ? `${delivery.late.length} iş terminini aştı` : 'Biten işler termininde'),
    legend: [['is-done', 'Termininde'], ['is-late', 'Gecikmeli']],
    about: 'Son altı ayda biten işlerden gerçekleşen bitişi terminine yetişenlerin payı. Termini ya da bitişi bilinmeyen iş sayılmaz.',
    table: ({ delivery }) => ({
      rows: [...delivery.rows].reverse(),
      columns: [
        { key: 'date', label: 'Ay', type: 'multi', sortValue: (row) => fmtISO(row.date), value: (row) => row.date.toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' }), align: undefined, firstSort: 'desc', render: (row) => row.date.toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' }) },
        count('onTime', 'Termininde', (row) => row.onTime.length),
        count('late', 'Gecikmeli', (row) => row.late.length)
      ]
    })
  },
  labels: {
    View: LabelBars,
    select: ({ tasks, today }) => ({ rows: labelBreakdown(tasks, today) }),
    finding: ({ rows }) => {
      const first = rows.find((row) => row.id !== '');
      return first ? `En çok açık iş: ${first.label}, ${first.items.length}` : 'Etiketli açık iş yok';
    },
    legend: [['is-late', 'Geciken'], ['is-progress', 'Açık']],
    about: 'Açık görevlerin etiketlere dağılımı.',
    table: ({ rows }) => ({
      rows,
      columns: [text('label', 'Etiket', (row) => row.label), count('open', 'Açık', (row) => row.items.length), count('late', 'Geciken', (row) => row.late.length)]
    })
  },
  workload: {
    View: WorkloadChart,
    select: assignedLoad,
    finding: ({ rows, hiddenAssignedCount }) => rows.length ? `En yoğun ${rows[0].name}, ${rows[0].items.length} açık iş`
      : hiddenAssignedCount ? 'Kişi kırılımı ölçülemiyor' : 'Atanmış açık iş yok',
    legend: LOAD_LEGEND,
    about: 'Kişilerin açık görevleri. Birden çok sorumlusu olan görev her sorumluda sayılır.',
    table: ({ rows }) => ({
      rows,
      columns: [
        text('name', 'Kişi', (row) => row.name),
        count('open', 'Açık', (row) => row.items.length),
        count('late', 'Geciken', (row) => row.late.length),
        count('week', 'Bu hafta', (row) => row.week.length)
      ]
    })
  },
  available: {
    View: AvailableList,
    fluid: true,
    select: ({ horizonTasks, people, today, teamIds, availableTeam, focus, projects, calendars, calendar }) => ({
      rows: availablePeople(teamLoad(horizonTasks, people, today, focus === 'team' ? availableTeam || teamIds : null), today, projects, calendars, calendar)
    }),
    finding: ({ rows }) => (rows.length && rows[0].freeDays ? `${rows[0].name} en rahat kişi` : 'Boş günü olan kişi yok'),
    about: 'Önümüzdeki on iş gününde planlı işi en az olan kişiler. Planı olmayan iş yalnızca termin gününde sayılır; izinler bu hesapta yoktur.'
  },
  units: {
    View: UnitChart,
    select: (home) => {
      const { rows, hiddenAssignedCount, unplacedLate } = loadBreakdown(home.tasks, home.people, home.today, home.focus === 'team' ? home.teamIds : null);
      return { rows: unitLoad(rows), hiddenAssignedCount, unplacedLate };
    },
    finding: ({ rows, hiddenAssignedCount, unplacedLate }) => {
      const worst = rows.reduce((max, row) => !max || row.late.length > max.late.length ? row : max, null);
      const title = !worst ? (hiddenAssignedCount ? 'Birim kırılımı ölçülemiyor' : 'Atanmış açık iş yok')
        : worst.late.length ? `En çok geciken görünür birim: ${worst.name}, ${worst.late.length}`
        : 'Görünen birimlerde geciken iş yok';
      if (unplacedLate) return `${title} · ${unplacedLate} geciken görev birime bağlanamadı`;
      return hiddenAssignedCount ? `${title} (${hiddenAssignedCount} görevde gizli sorumlu)` : title;
    },
    legend: LOAD_LEGEND,
    about: 'Birimlerin açık görevleri. Birden çok birimden sorumlusu olan görev her birimde bir kez sayılır.',
    table: ({ rows }) => ({
      rows,
      columns: [
        text('name', 'Birim', (row) => row.name),
        count('people', 'Kişi', (row) => row.people),
        count('open', 'Açık', (row) => row.items.length),
        count('late', 'Geciken', (row) => row.late.length)
      ]
    })
  },
  projects: {
    View: ProjectTable,
    fluid: true,
    select: projectModel,
    finding: planFinding,
    legend: [['is-done', 'Tamamlanan'], ['is-tick', 'Plana göre']],
    about: 'Tamamlanan görevlerin payı ve plana göre bugüne kadar bitmesi gerekenler. Geciken görev payı %30’u aşan proje riskli, %10’u aşan dikkat gerektirir.'
  },
  health: {
    View: HealthChart,
    select: projectModel,
    finding: planFinding,
    legend: [['is-behind', 'Planın gerisi'], ['is-risk', 'Riskli'], ['is-watch', 'Dikkat'], ['is-good', 'Yolunda'], ['is-partial', 'Kısmi görünüm']],
    about: 'Noktalar yalnızca planlanan bitişi veya termini bilinen görevleri karşılaştırır. Karşılaştırılamayan projeler tabloda gösterilir. RAG değerlendirmesi: geciken görev payı %10’a kadar yolunda, %10–30 dikkat, %30 üzeri riskli.',
    table: ({ rows }) => ({
      rows,
      columns: [
        text('name', 'Proje', (row) => row.name),
        share('progress', 'Tamamlanan', (row) => row.progress),
        share('expected', 'Plana göre', (row) => row.expected),
        count('gap', 'Plan farkı (iş)', (row) => row.gap, { render: (row) => row.gap ?? '—' }),
        count('late', 'Geciken', (row) => row.overdue.length),
        state('health', 'Durum', (row) => row.partial ? 'partial' : row.health, ['risk', 'watch', 'partial', 'good'], healthOption)
      ]
    })
  },
  milestones: {
    View: MilestoneList,
    fluid: true,
    select: ({ horizonTasks }) => ({ rows: openMilestones(horizonTasks) }),
    finding: ({ rows }, { today }) => {
      const next = rows.find((row) => diffDays(row.date, today) >= 0);
      return next ? `Sıradaki ${fmtAxisDate(next.date)}: ${next.task.task}` : 'Sırada kilometre taşı yok';
    },
    more: ({ rows }) => ({ title: 'Kilometre taşları', items: rows.map((row) => row.task) }),
    about: 'Henüz ulaşılmamış kilometre taşları, tarihe göre.'
  },
  baseline: {
    View: SlipChart,
    select: ({ tasks, baselines, snapshots }) => ({ slips: baselineSlips(tasks, baselines, snapshots) }),
    finding: ({ slips }) => {
      if (!slips.length) return 'Karşılaştırılabilir baz plan yok';
      const late = slips.filter((row) => row.slipDays > 0).length;
      return late ? `${late} iş baz plandan geride` : 'Baz plandan geride iş yok';
    },
    about: 'Açık işin planlanan bitişi ile projenin birincil baz planındaki bitişinin farkı.',
    table: ({ slips }) => ({
      rows: slips,
      columns: [
        text('task', 'Görev', (row) => row.task.task),
        day('base', 'Baz bitiş', (row) => row.baseFinish),
        day('plan', 'Plan bitişi', (row) => row.task.plannedFinish),
        count('slip', 'Fark (gün)', (row) => row.slipDays)
      ]
    })
  },
  aging: {
    View: AgingColumns,
    link: decisionLink('risk', 'Gecikme olasılığı'),
    select: ({ tasks, today }) => ({ aging: selectOverdueAging(tasks, today) }),
    finding: ({ aging }) => (aging.total ? `${aging.total} iş gecikmiş, en eskisi ${aging.worstDays} gün` : 'Geciken iş yok'),
    about: 'Geciken görevler, terminin üzerinden geçen gün sayısına göre gruplanır.',
    table: ({ aging }) => ({
      rows: aging.buckets,
      columns: [
        { ...text('label', 'Gecikme', (bucket) => bucket.label), sortValue: (bucket) => aging.buckets.indexOf(bucket) },
        count('value', 'Görev', (bucket) => bucket.value),
        share('share', 'Pay', (bucket) => percent(bucket.value, aging.total))
      ]
    })
  },
  hygiene: {
    View: HygieneList,
    fluid: true,
    select: ({ tasks, people }) => ({ hygiene: selectPlanHygiene(tasks, people) }),
    finding: ({ hygiene }) => {
      const gaps = hygiene.openCount - hygiene.cleanCount;
      return gaps ? `${gaps} açık işin kaydı eksik` : 'Eksik kayıt yok';
    },
    about: 'Görünür sorumlu kişi iş yükü için, termin gecikme hesabı için, planlanan tarihler ise geçerli kritik yol hesabı için gereklidir.'
  },
  dependencies: {
    View: DependencyChain,
    fluid: true,
    select: (home) => {
      const { open, visible, suppressedCount } = networkScope(home);
      const candidates = open.filter(visible);
      const network = home.workspaceTasks.filter(visible);
      const projectByTask = new Map(network.map((task) => [task.id, task.projectId]));
      const unknown = (task) => home.missingProjects?.has(String(task.projectId));
      const incomplete = candidates.filter((task) => task.deps?.some((link) => projectByTask.has(depId(link))
        ? projectByTask.get(depId(link)) !== task.projectId : !unknown(task))).length;
      const historyMissing = candidates.some((task) => unknown(task) && task.deps?.some((link) => !projectByTask.has(depId(link))));
      const risks = dependencyRisks(candidates, network, home.today, home.projects, home.calendars);
      return { risks, historyMissing, incomplete, suppressedCount, allSuppressed: open.length > 0 && !candidates.length };
    },
    finding: (model) => {
      if (model.allSuppressed) return 'Bağımlılık ağı bu yetkiyle değerlendirilemiyor';
      if (model.historyMissing) return 'Geçmiş eksik. Yalnız yüklenmiş öncüller değerlendirildi.';
      if (model.incomplete && !model.risks.length) return `${model.incomplete} işin bağımlılık ağı değerlendirilemiyor` + networkNote(model);
      const broken = model.risks.filter((risk) => risk.early).length;
      const finding = broken ? `${broken} işte çakışan bağımlılık var`
        : model.risks.length ? `${model.risks.length} açık işin bitmemiş öncülü var` : 'Bitmemiş öncülü olan açık iş yok';
      return finding + networkNote(model) + (model.incomplete ? ` · ${model.incomplete} işin ağı eksik` : '');
    },
    more: ({ risks }) => ({ title: 'Bağımlılık riski olan görevler', items: risks.map((risk) => risk.task) }),
    about: 'Henüz bitmemiş bir işe bağlı görevler. Gün payı, öncülün planlanan bitişi ile işin planlanan başlangıcı arasındadır; geciken öncül bugün bitecekmiş gibi sayılır.'
  },
  critical: {
    View: CriticalList,
    fluid: true,
    select: (home) => {
      const { open, visible, suppressedCount } = networkScope(home);
      const candidates = open.filter(visible);
      const rows = floatRanking(candidates, home.schedule);
      return { rows, historyMissing: home.historyMissing, openCount: open.length, suppressedCount, missingCount: candidates.length - rows.length };
    },
    finding: (model) => {
      const { rows, historyMissing, openCount, suppressedCount, missingCount } = model;
      if (historyMissing) return 'Kritik yol için eski görevleri yükleyin';
      if (!openCount) return 'Kritik yolda açık iş yok';
      if (!rows.length && !missingCount && suppressedCount) return 'Kritik yol bu yetkiyle değerlendirilemiyor';
      if (!rows.length) return 'Kritik yol hesaplanamadı' + networkNote(model);
      const critical = rows.filter((row) => row.critical).length;
      return (critical ? `${critical} açık iş kritik yolda` : 'Hesaplanan işlerde kritik görev yok') + networkNote(model);
    },
    more: ({ rows }) => ({ title: 'Kritik işler', items: rows.filter((row) => row.critical).map((row) => row.task) }),
    about: 'Bolluk, işin proje bitişini etkilemeden kayabileceği iş günüdür. Kritik yol hesabı geçerli olan projeler gösterilir.'
  },
  matrix: {
    View: UrgencyMatrix,
    select: ({ horizonTasks, today }) => ({ rows: urgencyMatrix(horizonTasks, today) }),
    finding: ({ rows }) => {
      const hot = rows.slice(0, 2).flatMap((row) => row.cells.slice(0, 2)).reduce((sum, cell) => sum + cell.items.length, 0);
      return hot ? `${hot} öncelikli iş acil` : 'Acil öncelikli iş yok';
    },
    about: 'Açık işler öncelik ve termine göre. Koyu hücre daha çok iş demektir.',
    table: ({ rows }) => ({
      rows,
      columns: [
        { ...text('priority', 'Öncelik', (row) => row.priority.label), sortValue: (row) => rows.indexOf(row) },
        ...URGENCY_BANDS.map((band, index) => count(band.id, band.label, (row) => row.cells[index].items.length))
      ]
    })
  },
  density: {
    View: DensityChart,
    select: ({ horizonTasks, today, calendar }) => {
      const days = deliveryDensity(horizonTasks, today, calendar);
      const busiest = days.reduce((top, day) => (day.items.length > (top?.items.length || 0) ? day : top), null);
      return { days, busiest };
    },
    finding: ({ busiest }) => (busiest ? `En yoğun gün ${fmtAxisDate(busiest.date)}, ${busiest.items.length} teslim` : 'Dört hafta içinde teslim yok'),
    about: 'Önümüzdeki dört haftanın her iş günündeki açık teslimler. Üst üste gelen teslimleri erken gösterir.',
    table: ({ days }) => ({
      rows: days,
      columns: [{ ...day('date', 'Gün', (item) => fmtISO(item.date)), align: undefined }, count('items', 'Teslim', (item) => item.items.length)]
    })
  }
});
