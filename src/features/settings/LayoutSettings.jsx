'use client';
import { Icons } from '../../components/icons';
import { WIDGET_STYLES, resolveWidgetStyle } from '../dashboard/widgetStyles.js';
import { PLAN_VIEWS, resolvePlanView } from '../gantt/planViews.js';
import { REQUESTS_VIEWS, resolveRequestsView } from '../schedule-change/requestsViews.js';
import { TASK_WINDOWS, taskWindowLayout } from '../task-detail/taskWindowLayout.js';
import { TEAM_VIEWS, resolveTeamView } from '../team/teamViews.js';
import { SettingsRow } from './SettingsRow.jsx';

const rows = (x, y, width, count, step = 7) => Array.from({ length: count }, (_, index) => ['line', x, y + index * step, width, 2]);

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
  proje: [['line', 5, 4, 16, 2], ['rule', 0, 9, 72, 1], ...[0, 1, 2, 3].flatMap((row) => [['mark', 5, 14 + row * 8, 3, 3], ['line', 10, 14 + row * 8, 15, 2], ['line', 30, 14 + row * 8, 4, 2], ['soft', 40 + row * 5, 13 + row * 8, 12 + row * 3, 4]])],
  harita: [0, 1, 2, 3].flatMap((row) => [['line', 5, 8 + row * 9, 12, 3], ...[0, 1, 2, 3, 4].map((column) => [
    ['soft', 'mark', 'soft', 'none', 'soft'][(row * 2 + column) % 5], 22 + column * 9, 6 + row * 9, 8, 7,
  ])]),
  masa: [...rows(5, 8, 14, 5), ['rule', 24, 0, 1, 46], ['mark', 30, 7, 9, 9], ['line', 43, 8, 18, 3], ['line', 43, 13, 12, 2], ...rows(30, 23, 36, 3, 6)],
  tablo: [['line', 5, 6, 62, 3], ...[0, 1, 2, 3].flatMap((row) => [['rule', 5, 13 + row * 8, 62, 1], ['line', 5, 17 + row * 8, 18, 2], ['line', 29, 17 + row * 8, 10, 2], ['mark', 46, 17 + row * 8, [20, 13, 17, 9][row], 2]])],
  kutu: [['sheet', 0, 0, 27, 46], ['soft', 0, 9, 27, 10], ...rows(5, 5, 16, 5, 9), ['mark', 33, 7, 18, 4], ...rows(33, 16, 34, 2, 6), ['mark', 33, 34, 13, 6], ['line', 49, 34, 13, 6]],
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
    title: 'Ana sayfa bileşenleri',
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
];

/** Sayfa düzeni tercihleri. Yalnızca sunumu değiştirir; veri ve yetki aynı kalır. */
export function LayoutSettings({ t, setTweak }) {
  return CHOICES.map(({ key, icon, tone, title, desc, options, current, preview = {} }) => (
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
      <div className="layout-options">
        {options.map((option) => (
          <button key={option.id} type="button" aria-pressed={current(t[key]) === option.id} onClick={() => setTweak(key, option.id)}>
            <Preview id={preview[option.id] ?? option.id} />
            <span>{option.label}</span>
          </button>
        ))}
      </div>
    </SettingsRow>
  ));
}
