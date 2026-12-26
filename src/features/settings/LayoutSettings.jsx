'use client';
import { useLayoutEffect, useRef } from 'react';
import { Icons } from '../../components/icons';
import { WIDGET_STYLES, resolveWidgetStyle } from '../dashboard/widgetStyles.js';
import { CALENDAR_VIEWS, resolveCalendarView } from '../calendar/calendarLayout.js';
import { PLAN_VIEWS, resolvePlanView } from '../gantt/planViews.js';
import { KANBAN_VIEWS, resolveKanbanView } from '../kanban/kanbanViews.js';
import { STUDIO_VIEWS, resolveStudioView } from '../reports/studioViews.js';
import { canOpenView, EXECUTIVE_REPORT_VIEW } from '../../components/shell/navigation';
import { REQUESTS_VIEWS, resolveRequestsView } from '../schedule-change/requestsViews.js';
import { ACTIVITY_VIEWS, resolveActivityView } from '../reports/activities/activityViews.js';
import { TASK_WINDOWS, taskWindowLayout } from '../task-detail/taskWindowLayout.js';
import { TEAM_VIEWS, resolveTeamView } from '../team/teamViews.js';
import { SettingsRow } from './SettingsRow.jsx';

const rows = (x, y, width, count, step = 7) => Array.from({ length: count }, (_, index) => ['line', x, y + index * step, width, 2]);

// Takvim çizimlerinin ortak ay ızgarası.
const MONTH = [...[8, 19, 30].map((y) => ['rule', 0, y, 72, 1]), ...[1, 2, 3, 4, 5].map((day) => ['rule', day * 12 - 1, 8, 1, 38])];

/** Seçeneklerin 72 × 46 birimlik küçük çizimleri: [tür, x, y, en, boy]. */
const PREVIEWS = {
  levha: [['sheet', 5, 5, 62, 36], ['rule', 5, 18, 62, 1], ['rule', 25, 5, 1, 13], ['rule', 46, 5, 1, 13], ['rule', 40, 18, 1, 23], ['mark', 9, 9, 8, 4], ['line', 29, 10, 8, 3], ['line', 50, 10, 8, 3], ...rows(9, 23, 26, 3, 6), ...rows(44, 23, 18, 3, 6)],
  karo: [['sheet', 5, 5, 18, 12], ['sheet', 27, 5, 18, 12], ['sheet', 49, 5, 18, 12], ['sheet', 5, 21, 40, 20], ['sheet', 49, 21, 18, 20], ['mark', 9, 9, 8, 4], ['line', 31, 10, 8, 3], ['line', 53, 10, 8, 3], ...rows(9, 26, 30, 2, 7), ...rows(53, 26, 10, 2, 7)],
  sayfa: [['mark', 5, 6, 10, 5], ['line', 28, 7, 10, 3], ['line', 51, 7, 10, 3], ['rule', 5, 17, 62, 1], ['line', 5, 22, 18, 3], ...rows(5, 30, 34, 2, 7), ['line', 49, 22, 12, 3], ...rows(49, 30, 18, 2, 7)],
  yan: [...rows(5, 8, 30, 5), ['sheet', 42, 0, 30, 46], ['mark', 47, 7, 14, 4], ...rows(47, 16, 19, 4, 6)],
  orta: [...rows(5, 8, 62, 5), ['sheet', 17, 6, 38, 34], ['mark', 22, 11, 16, 4], ...rows(22, 19, 27, 3, 6)],
  bolunmus: [...rows(4, 8, 27, 5), ['rule', 36, 0, 1, 46], ['mark', 41, 7, 14, 4], ...rows(41, 16, 26, 4, 6)],
  cizelge: [...rows(5, 14, 14, 4, 8), ['rule', 24, 0, 1, 46], ['rule', 0, 8, 72, 1], ['mark', 29, 13, 16, 4], ['soft', 38, 21, 18, 4], ['mark', 46, 29, 12, 4], ['soft', 56, 37, 12, 4]],
  cetvel: [...[0, 1, 2, 3, 4, 5].flatMap((row) => [['line', 4, 11 + row * 5, 12, 2], ['line', 20, 11 + row * 5, 6, 2], ['line', 29, 11 + row * 5, 6, 2], [row % 2 ? 'soft' : 'mark', 42 + row * 4, 11 + row * 5, 9, 2]]), ['rule', 38, 0, 1, 40], ['rule', 0, 8, 72, 1], ['rule', 0, 40, 72, 1], ['line', 4, 42, 20, 2]],
  odak: [...rows(5, 5, 14, 3, 7), ['rule', 24, 0, 1, 25], ['soft', 29, 4, 14, 4], ['mark', 36, 11, 16, 4], ['soft', 48, 18, 16, 4], ['rule', 0, 25, 72, 1], ['mark', 5, 30, 14, 4], ...rows(5, 37, 16, 1), ...rows(29, 30, 14, 2, 6), ...rows(51, 30, 16, 2, 6)],
  pano: [0, 1, 2].flatMap((column) => [['line', 4 + column * 23, 5, 11, 2], ...[0, 1, 2].slice(column ? column - 1 : 0).map((row) => ['sheet', 4 + column * 23, 11 + row * 11, 18, 8])]),
  akis: [0, 1, 2, 3, 4].flatMap((column) => [['line', 3 + column * 14, 5, 8, 2], ['rule', 1 + column * 14, 3, 1, 42], ...[0, 1, 2, 3].slice(column % 3).map((row) => ['soft', 3 + column * 14, 11 + row * 8, 10, 5])]),
  renkli: [0, 1, 2].flatMap((column) => [['line', 4 + column * 23, 5, 11, 2], ...[0, 1].map((row) => ['sheet', 4 + column * 23, 11 + row * 16, 18, 13]), ...[0, 1].map((row) => ['mark', 4 + column * 23, 11 + row * 16, 2, 13])]),
  termin: [...MONTH, ...[[4, 11], [27, 11], [50, 11], [4, 22], [38, 22], [27, 33], [50, 33]].flatMap(([x, y]) => [['mark', x, y, 2, 2], ['line', x + 3, y, 5, 2]])],
  takvimPlan: [...MONTH, ['soft', 3, 11, 31, 3], ['mark', 26, 15, 20, 3], ['soft', 49, 22, 23, 3], ['soft', 0, 33, 22, 3], ['mark', 38, 33, 19, 3]],
  takvimRenkli: [...MONTH, ...[[3, 11], [26, 11], [49, 11], [3, 22], [37, 22], [26, 33], [49, 33]].flatMap(([x, y]) => [['soft', x, y, 9, 4], ['mark', x, y, 1, 4]])],
  proje: [['line', 5, 4, 16, 2], ['rule', 0, 9, 72, 1], ...[0, 1, 2, 3].flatMap((row) => [['mark', 5, 14 + row * 8, 3, 3], ['line', 10, 14 + row * 8, 15, 2], ['line', 30, 14 + row * 8, 4, 2], ['soft', 40 + row * 5, 13 + row * 8, 12 + row * 3, 4]])],
  harita: [0, 1, 2, 3].flatMap((row) => [['line', 5, 8 + row * 9, 12, 3], ...[0, 1, 2, 3, 4].map((column) => [
    ['soft', 'mark', 'soft', 'none', 'soft'][(row * 2 + column) % 5], 22 + column * 9, 6 + row * 9, 8, 7,
  ])]),
  masa: [...rows(5, 8, 14, 5), ['rule', 24, 0, 1, 46], ['mark', 30, 7, 9, 9], ['line', 43, 8, 18, 3], ['line', 43, 13, 12, 2], ...rows(30, 23, 36, 3, 6)],
  tablo: [['line', 5, 6, 62, 3], ...[0, 1, 2, 3].flatMap((row) => [['rule', 5, 13 + row * 8, 62, 1], ['line', 5, 17 + row * 8, 18, 2], ['line', 29, 17 + row * 8, 10, 2], ['mark', 46, 17 + row * 8, [20, 13, 17, 9][row], 2]])],
  kutu: [['sheet', 0, 0, 27, 46], ['soft', 0, 9, 27, 10], ...rows(5, 5, 16, 5, 9), ['mark', 33, 7, 18, 4], ...rows(33, 16, 34, 2, 6), ['mark', 33, 34, 13, 6], ['line', 49, 34, 13, 6]],
  hareketAkisi: [['rule', 0, 9, 72, 1], ['line', 5, 4, 20, 2], ...[0, 1, 2].flatMap((row) => [['soft', 5, 14 + row * 11, 6, 6], ['line', 15, 14 + row * 11, 34, 2], ['none', 15, 18 + row * 11, 11, 2], ['mark', 29, 18 + row * 11, 11, 2]])],
  defter: [['line', 5, 5, 62, 3], ...[0, 1, 2, 3, 4].flatMap((row) => [...(row % 2 ? [] : [['rule', 5, 11 + row * 7, 62, 1], ['line', 5, 14 + row * 7, 12, 2], ['line', 20, 14 + row * 7, 10, 2]]), ['none', 36, 14 + row * 7, 12, 2], ['mark', 53, 14 + row * 7, 13, 2]])],
  belge: [['mark', 9, 5, 28, 11], ['sheet', 9, 19, 28, 27], ...rows(13, 24, 20, 3, 6), ['rule', 48, 0, 1, 46], ['mark', 53, 5, 6, 3], ['line', 62, 5, 6, 3], ...rows(53, 14, 15, 4, 7)],
  atolye: [...rows(3, 6, 9, 4, 6), ['rule', 15, 0, 1, 46], ...rows(3, 34, 9, 2, 5), ['rule', 0, 30, 15, 1], ['mark', 21, 5, 22, 9], ['sheet', 21, 17, 22, 29], ...rows(24, 22, 16, 3, 6), ['rule', 49, 0, 1, 46], ...[5, 19, 33].flatMap((y) => [['mark', 53, y, 9, 3], ['line', 53, y + 6, 15, 2]])],
  sade: [['sheet', 14, 4, 44, 32], ['mark', 19, 9, 20, 4], ...rows(19, 17, 30, 2, 5), ['rule', 14, 28, 44, 1], ['line', 19, 31, 12, 2]],
  ayrintili: [['sheet', 3, 2, 66, 42], ['mark', 8, 6, 20, 4], ['rule', 8, 13, 56, 1], ...rows(8, 18, 22, 5, 5), ['mark', 38, 18, 15, 3], ...[0, 1, 2].flatMap((row) => [['soft', 38, 24 + row * 6, 12, 4], ['soft', 52, 24 + row * 6, 12, 4]])],
  karar: [['line', 5, 6, 62, 3], ...[0, 1, 2, 3].flatMap((row) => [['rule', 5, 13 + row * 8, 62, 1], ['line', 5, 17 + row * 8, 30, 2], ['mark', 47, 16 + row * 8, 8, 4], ['line', 58, 16 + row * 8, 8, 4]])],
};

function Preview({ id }) {
  return (
    <svg viewBox="0 0 72 46" aria-hidden="true" focusable="false">
      {PREVIEWS[id].map(([kind, x, y, width, height], index) => (
        <rect key={index} className={`is-${kind}`} x={x} y={y} width={width} height={height} rx={kind === 'sheet' ? 2 : .8} />
      ))}
    </svg>
  );
}

const CHOICES = [
  {
    key: 'widgetStyle',
    icon: Icons.Dashboard,
    tone: 'blue',
    title: 'Ana sayfa ve Raporlar bileşenleri',
    desc: 'Kartların ve grafiklerin görünümü.',
    options: WIDGET_STYLES,
    current: resolveWidgetStyle,
  },
  {
    key: 'taskWindow',
    icon: Icons.Notes,
    tone: 'teal',
    title: 'Görev penceresi',
    desc: 'Bölünmüş, geniş ekranda Plan sayfalarında çalışır.',
    options: TASK_WINDOWS,
    current: (value) => taskWindowLayout(value, { plan: true, wide: true }),
  },
  {
    key: 'planView',
    icon: Icons.Gantt,
    tone: 'violet',
    title: 'Gantt ve Proje Yapısı',
    desc: 'Sayfa içinden de değiştirilir.',
    options: PLAN_VIEWS,
    current: resolvePlanView,
  },
  {
    key: 'kanbanView',
    icon: Icons.Kanban,
    tone: 'violet',
    title: 'Kanban',
    desc: 'Akış; işleri hazır, bekleyen ve son aşama olarak ayırır.',
    options: KANBAN_VIEWS,
    current: resolveKanbanView,
    preview: { pano: 'pano', akis: 'akis', renkli: 'renkli' },
  },
  {
    key: 'calendarView',
    icon: Icons.Calendar,
    tone: 'blue',
    title: 'Takvim',
    desc: 'Plan, çok günlük işi kesintisiz gösterir.',
    options: CALENDAR_VIEWS,
    current: resolveCalendarView,
    preview: { termin: 'termin', plan: 'takvimPlan', renkli: 'takvimRenkli' },
  },
  {
    key: 'projectView',
    icon: Icons.Briefcase,
    tone: 'teal',
    title: 'Proje listesi',
    desc: 'Sayfa içinden de değiştirilir.',
    options: PLAN_VIEWS,
    current: resolvePlanView,
    preview: { cizelge: 'proje', cetvel: 'tablo', odak: 'masa' },
  },
  {
    key: 'teamView',
    icon: Icons.Users,
    tone: 'amber',
    title: 'Ekip sayfası',
    desc: 'Sayfa içinden de değiştirilir.',
    options: TEAM_VIEWS,
    current: resolveTeamView,
  },
  {
    key: 'requestsView',
    icon: Icons.Inbox,
    tone: 'blue',
    title: 'Talepler sayfası',
    desc: 'Sayfa içinden de değiştirilir.',
    options: REQUESTS_VIEWS,
    current: resolveRequestsView,
    preview: { tablo: 'karar' },
  },
  {
    key: 'activityView',
    icon: Icons.History,
    tone: 'teal',
    title: 'Görev Hareketleri',
    desc: 'Defter, değişen her alana ayrı bir satır verir.',
    options: ACTIVITY_VIEWS,
    current: resolveActivityView,
    preview: { akis: 'hareketAkisi' },
  },
  {
    key: 'studioView',
    view: EXECUTIVE_REPORT_VIEW,
    icon: Icons.Sparkles,
    tone: 'violet',
    title: 'Yönetici Raporu',
    desc: 'Atölye, geniş ekranda anahat, kaynaklar, belge ve ayarları bir arada açar.',
    options: STUDIO_VIEWS,
    current: resolveStudioView,
  },
];

/** Çizimli seçenekler: her düğme, seçince ekranın alacağı biçimi gösterir. */
export function LayoutOptions({ options, value, onSelect, preview = {}, className = '' }) {
  const root = useRef(null);
  useLayoutEffect(() => () => {
    const node = root.current;
    if (!node?.contains(document.activeElement)) return;
    const options = [...node.closest('.settings-body, .content, [role="dialog"]')?.querySelectorAll('.layout-options') ?? []];
    const target = options.filter((item) => item !== node && !item.closest('[hidden], [inert]')).at(-1);
    target?.querySelector('button[aria-pressed="true"]')?.focus();
  }, []);
  return (
    <div ref={root} className={`layout-options${className ? ` ${className}` : ''}`}>
      {options.map((option) => (
        <button key={String(option.id)} type="button" aria-pressed={value === option.id} onClick={() => onSelect(option.id)}>
          <Preview id={preview[option.id] ?? option.id} />
          <span>{option.label}</span>
        </button>
      ))}
    </div>
  );
}

/** Sayfa düzeni tercihleri. Yalnızca sunumu değiştirir; veri ve yetki aynı kalır. Açılamayan sayfanın satırı gösterilmez. */
export function LayoutSettings({ t, setTweak, access = {} }) {
  return CHOICES.filter(({ view }) => !view || canOpenView(view, access)).map(({ key, icon, tone, title, desc, options, current, preview = {} }) => (
    <SettingsRow
      key={key}
      icon={icon}
      tone={tone}
      title={title}
      titleId={`layout-${key}`}
      desc={desc}
      descId={`layout-${key}-desc`}
      role="group"
      aria-labelledby={`layout-${key}`}
      aria-describedby={`layout-${key}-desc`}
    >
      <LayoutOptions options={options} value={current(t[key])} onSelect={(id) => setTweak(key, id)} preview={preview} />
    </SettingsRow>
  ));
}
