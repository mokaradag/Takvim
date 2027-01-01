'use client';
import { useLayoutEffect, useRef } from 'react';
import { Icons } from '../../components/icons';
import { DECISION_LAYOUTS, resolveDecisionLayout } from '../decision/decisionLayouts.js';
import { WIDGET_STYLES, resolveWidgetStyle } from '../dashboard/widgetStyles.js';
import { CALENDAR_VIEWS, resolveCalendarView } from '../calendar/calendarLayout.js';
import { PLAN_VIEWS, resolvePlanView } from '../gantt/planViews.js';
import { KANBAN_VIEWS, resolveKanbanView } from '../kanban/kanbanViews.js';
import { resolveScreenView, SCREEN_VIEWS } from '../../components/shell/screenView.js';
import { resolveStudioProgressLayout, resolveStudioReviewLayout, resolveStudioView, STUDIO_PROGRESS_LAYOUTS, STUDIO_REVIEW_LAYOUTS, STUDIO_VIEWS } from '../reports/studioViews.js';
import { canOpenView, EXECUTIVE_REPORT_VIEW } from '../../components/shell/navigation';
import { REQUESTS_VIEWS, resolveRequestsView } from '../schedule-change/requestsViews.js';
import { ACTIVITY_VIEWS, resolveActivityView } from '../reports/activities/activityViews.js';
import { COMPOSER_LAYOUTS, resolveComposerLayout } from '../task-detail/composerLayout.js';
import { TASK_WINDOWS, taskWindowLayout } from '../task-detail/taskWindowLayout.js';
import { COLUMN_ORDERINGS, resolveColumnOrdering } from '../../components/columnOrder.js';
import { BULK_PLACEMENTS, resolveBulkPlacement } from '../tasks/bulkPlacement.js';
import { GUIDE_LAYOUTS, resolveGuideLayout } from '../help/guideLayouts.js';
import { TEAM_VIEWS, resolveTeamView } from '../team/teamViews.js';
import { SettingsRow } from './SettingsRow.jsx';

const rows = (x, y, width, count, step = 7) => Array.from({ length: count }, (_, index) => ['line', x, y + index * step, width, 2]);

// Takvim çizimlerinin ortak ay ızgarası.
const MONTH = [...[8, 19, 30].map((y) => ['rule', 0, y, 72, 1]), ...[1, 2, 3, 4, 5].map((day) => ['rule', day * 12 - 1, 8, 1, 38])];

// Bilgin çizimlerinin ortak öğesi: zeminli soru ve altındaki yanıt satırları.
const turn = (x, y, width, count, step = 5) => [['soft', x, y, width, 7], ...rows(x, y + 11, width - 6, count, step)];

// Sesle yazma çizimlerinin ortak öğeleri: konuşmanın izi ve yazma kutusu.
const trace = (x, y, heights, step = 3) => heights.map((height, index) => ['mark', x + index * step, y - height / 2, step - 1, height]);
const SPEECH = [3, 7, 11, 6, 9, 13, 8, 2, 2, 6, 12, 9, 5];
const composerBox = [['sheet', 4, 10, 64, 26], ['line', 9, 16, 30, 2]];

// Tablo çizimlerinin ortak satırları.
const tableRows = (y, count) => Array.from({ length: count }, (_, row) => [
  ['none', 5, y + row * 7, 4, 4], ['line', 12, y + 1 + row * 7, 24, 2], ['line', 41, y + 1 + row * 7, 10, 2], ['line', 56, y + 1 + row * 7, 11, 2]
]).flat();
const columnRows = (y) => [0, 1, 2, 3].flatMap((row) => [['none', 5, y + row * 7, 12, 2], ['none', 20, y + row * 7, 12, 2], ['none', 51, y + row * 7, 14, 2]]);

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
  genis: [['soft', 0, 0, 28, 46], ...rows(5, 6, 18, 6, 6), ['mark', 34, 5, 24, 4], ['sheet', 34, 13, 33, 14], ['rule', 34, 32, 33, 1], ...rows(34, 36, 28, 2, 5)],
  bolumlu: [['mark', 5, 4, 26, 4], ['rule', 5, 11, 62, 1], ...rows(5, 16, 26, 3, 5), ['sheet', 5, 31, 28, 12], ...rows(39, 16, 28, 5, 6)],
  akilli: [['mark', 5, 4, 26, 4], ['rule', 5, 11, 62, 1], ...rows(5, 16, 26, 3, 5), ['sheet', 5, 31, 28, 12], ['soft', 39, 14, 28, 12], ...[29, 35, 41].flatMap((y) => [['line', 39, y, 13, 2], ['rule', 39, y + 3, 28, 1]])],
  uretimYanda: [['mark', 5, 5, 34, 11], ['sheet', 5, 19, 34, 27], ...rows(9, 24, 25, 3, 6), ['rule', 45, 0, 1, 46], ...[0, 1, 2, 3].flatMap((row) => [[row < 3 ? 'mark' : 'none', 50, 8 + row * 9, 4, 4], ['line', 57, 9 + row * 9, 11, 2]])],
  uretimUstte: [['line', 5, 4, 18, 2], ...[0, 1, 2, 3].map((part) => [part < 3 ? 'mark' : 'none', 42 + part * 6.5, 4, 5, 2]), ['rule', 0, 10, 72, 1], ['mark', 12, 15, 48, 11], ['sheet', 12, 29, 48, 17], ...rows(17, 34, 36, 2, 6)],
  uretimKapak: [['mark', 14, 8, 44, 19], ['line', 24, 33, 24, 3], ['none', 30, 39, 12, 2]],
  onayYanYana: [...rows(3, 6, 10, 5, 6), ['rule', 16, 0, 1, 37], ['mark', 21, 5, 17, 3], ...rows(21, 12, 24, 4, 6), ['rule', 48, 0, 1, 37], ...[0, 1, 2].flatMap((row) => [['soft', 52, 5 + row * 10, 6, 3], ['line', 52, 10 + row * 10, 16, 2]]), ['rule', 0, 37, 72, 1], ['line', 4, 41, 14, 2], ['mark', 52, 40, 16, 4]],
  onayBelge: [...rows(3, 6, 10, 5, 6), ['rule', 16, 0, 1, 37], ...[0, 1].flatMap((row) => [['mark', 23, 4 + row * 17, 17, 3], ['line', 23, 9 + row * 17, 42, 2], ['line', 23, 13 + row * 17, 34, 2], ['soft', 56, 16 + row * 17, 9, 3]]), ['rule', 0, 37, 72, 1], ['line', 4, 41, 14, 2], ['sheet', 52, 40, 16, 4]],
  onayKart: [...rows(3, 6, 10, 5, 6), ['rule', 16, 0, 1, 46], ['sheet', 20, 4, 27, 36], ...rows(24, 9, 18, 3, 5), ['rule', 20, 27, 27, 1], ['mark', 33, 32, 11, 4], ['rule', 51, 0, 1, 46], ['mark', 55, 6, 13, 2], ['line', 55, 12, 9, 2], ['soft', 55, 19, 13, 9], ['mark', 55, 32, 13, 5]],
  ekranTarayici: [['soft', 0, 0, 17, 46], ['mark', 3, 3, 3, 3], ...rows(3, 12, 10, 4, 6), ['mark', 17, 0, 55, 9], ['sheet', 57, 2, 12, 5], ...[0, 1, 2, 3].flatMap((row) => [['line', 22, 16 + row * 7, 22, 2], ['line', 49, 16 + row * 7, 17, 2]])],
  ekranOdak: [['none', 1, 1, 70, 8], ['line', 5, 4, 14, 2], ['mark', 5, 13, 3, 3], ['line', 11, 13.5, 14, 2], ['sheet', 55, 12, 13, 5], ['rule', 0, 19, 72, 1], ...tableRows(24, 3)],
  ekranIkisi: [['mark', 5, 4, 3, 3], ['line', 11, 4.5, 14, 2], ['sheet', 55, 3, 13, 5], ['rule', 0, 11, 72, 1], ...tableRows(17, 4)],
  rehberKonular: [['sheet', 4, 4, 17, 5], ...rows(5, 14, 13, 4, 7), ['soft', 4, 19, 17, 5], ['rule', 25, 0, 1, 46], ['mark', 31, 6, 18, 4], ...rows(31, 15, 34, 2, 6), ['line', 31, 29, 13, 3], ...rows(31, 36, 34, 1)],
  rehberSorular: [['mark', 13, 4, 24, 4], ['sheet', 13, 12, 46, 7], ...[0, 1, 2].flatMap((row) => [['line', 13, 25 + row * 7, 30 - row * 4, 2], ['mark', 57, 25 + row * 7, 2, 2], ['rule', 13, 29 + row * 7, 46, 1]])],
  rehberYanda: [...rows(5, 8, 32, 5), ['sheet', 43, 0, 29, 46], ['mark', 47, 6, 14, 4], ...rows(47, 15, 20, 4, 6)],
  baslikta: [['mark', 5, 7, 4, 4], ['soft', 12, 5, 55, 8], ['line', 15, 8, 16, 2], ['mark', 50, 8, 13, 2], ...tableRows(17, 4)],
  suzgecte: [['soft', 5, 3, 62, 8], ['line', 8, 6, 16, 2], ['mark', 50, 6, 13, 2], ['line', 5, 16, 62, 2], ...tableRows(21, 3)],
  altta: [['line', 5, 6, 62, 2], ...tableRows(11, 3), ['sheet', 14, 33, 44, 9], ['line', 18, 37, 14, 2], ['mark', 42, 37, 12, 2]],
  baslikSurukle: [['line', 5, 6, 12, 3], ['soft', 24, 3, 18, 9], ['mark', 27, 6, 12, 3], ['mark', 46, 3, 1, 40], ['line', 51, 6, 14, 3], ...columnRows(16)],
  menuSirala: [['line', 5, 6, 12, 3], ['line', 24, 6, 12, 3], ...columnRows(16), ['sheet', 37, 3, 31, 39], ...[9, 17, 25, 33].flatMap((y) => [['mark', 41, y, 3, 3], ['line', 47, y, 11, 3], ['line', 61, y, 4, 3]])],
  baslikVeMenu: [['line', 5, 6, 10, 3], ['soft', 17, 3, 15, 9], ['mark', 19, 6, 11, 3], ['mark', 34, 3, 1, 40], ...columnRows(16), ['sheet', 40, 3, 28, 39], ...[9, 17, 25, 33].flatMap((y) => [['mark', 44, y, 3, 3], ['line', 50, y, 9, 3], ['line', 62, y, 3, 3]])],
  konusmaMasasi: [['mark', 4, 5, 13, 4], ...rows(4, 14, 12, 5, 6), ['rule', 21, 0, 1, 46], ...turn(27, 6, 39, 2), ...turn(27, 28, 39, 1)],
  kaynakYaninda: [...turn(5, 6, 40, 2), ...turn(5, 28, 40, 1), ['rule', 50, 0, 1, 46], ['mark', 54, 6, 9, 3], ...[0, 1, 2].flatMap((row) => [['rule', 51, 13 + row * 11, 21, 1], ['line', 54, 17 + row * 11, 13, 2], ['none', 54, 20 + row * 11, 9, 2]])],
  odakKonusma: [['soft', 13, 6, 46, 9], ...rows(13, 20, 46, 3, 8).map(([kind, x, y, width]) => [kind, x, y, width, 3])],
  soruZemin: [...turn(6, 5, 60, 2), ...turn(6, 28, 60, 1)],
  soruSagda: [['soft', 34, 5, 32, 7], ...rows(6, 16, 50, 2, 5), ['soft', 26, 28, 40, 7], ...rows(6, 39, 50, 1)],
  soruKenarda: [0, 1].flatMap((row) => [['mark', 5, 6 + row * 22, 14, 3], ['mark', 5, 11 + row * 22, 10, 3], ...rows(26, 6 + row * 22, 40, 3, 5), ...(row ? [] : [['rule', 5, 23, 61, 1]])]),
  iletiSeridi: [...rows(6, 8, 44, 6, 6), ...[0, 1, 3, 4].map((row) => ['line', 61, 12 + row * 5, 6, 2]), ['mark', 57, 22, 10, 2]],
  soruDizini: [['mark', 47, 3, 20, 4], ['rule', 0, 10, 72, 1], ...rows(6, 16, 26, 5, 6), ['sheet', 38, 13, 29, 27], ...rows(42, 18, 20, 4, 5)],
  sabitSoru: [['soft', 0, 0, 72, 11], ['mark', 6, 4, 34, 3], ['line', 61, 4, 5, 3], ['rule', 0, 11, 72, 1], ...rows(6, 17, 56, 5, 6)],
  adimIzi: [['mark', 6, 7, 7, 7], ['line', 18, 9, 34, 3], ...[0, 1, 2].flatMap((row) => [['mark', 18, 20 + row * 7, 3, 3], ['line', 25, 20 + row * 7, [28, 22, 25][row], 2]])],
  tekSatir: [['mark', 6, 19, 7, 7], ['line', 18, 21, 34, 3]],
  dolanTas: [['mark', 8, 12, 9, 9], ['mark', 19, 12, 9, 9], ['soft', 8, 23, 9, 9], ['none', 19, 23, 9, 9], ['line', 36, 17, 28, 3], ['line', 36, 24, 15, 2]],
  sesAlanda: [...rows(6, 5, 50, 2, 6), ['sheet', 4, 20, 64, 22], ...trace(9, 28, SPEECH.map((height) => height * 0.8)), ['rule', 48, 28, 16, 1], ['line', 9, 36, 10, 2], ['mark', 54, 35, 10, 4]],
  sesPencerede: [...rows(4, 5, 64, 6), ['sheet', 13, 6, 46, 34], ...trace(17, 18, SPEECH), ['line', 18, 33, 9, 2], ['mark', 44, 32, 11, 4]],
  sesSahnede: [['soft', 0, 0, 72, 46], ['line', 31, 6, 10, 4], ...trace(11, 23, [...SPEECH, 10, 6, 11, 4], 3), ['mark', 32, 35, 8, 8]],
  konusmaIzi: [...trace(5, 23, [4, 10, 18, 12, 22, 16, 8, 2, 2, 9, 20, 26, 15, 7], 3.5), ['rule', 54, 23, 13, 1]],
  dinleyenTas: [[32, 5], [45, 11], [48, 25], [39, 35], [25, 35], [16, 25], [19, 11]].map(([x, y]) => ['mark', x, y, 8, 7]),
  sesDuzeyi: [['rule', 5, 22.5, 62, 1], ['soft', 9, 19, 14, 8], ['soft', 49, 19, 14, 8], ['mark', 17, 19, 38, 8]],
  mikrofonYaninda: [...composerBox, ['line', 9, 28, 14, 3], ['soft', 47, 26, 7, 7], ['mark', 57, 26, 7, 7]],
  mikrofonYerinde: [...composerBox, ['line', 9, 28, 14, 3], ['mark', 57, 26, 7, 7]],
  mikrofonAdiyla: [...composerBox, ['line', 9, 28, 10, 3], ['soft', 33, 26, 21, 7], ['line', 40, 28.5, 11, 2], ['mark', 57, 26, 7, 7]],
  kararUfuk: [['mark', 5, 4, 34, 3], ['sheet', 5, 10, 62, 22], ['soft', 36, 14, 31, 14], ['rule', 36, 10, 1, 22], ...[[9, 26], [15, 24], [21, 21], [27, 19], [33, 17]].map(([x, y]) => ['mark', x, y, 4, 2]), ...[[41, 18], [49, 19], [57, 20]].map(([x, y]) => ['line', x, y, 4, 2]), ...rows(5, 36, 28, 2, 5), ...rows(39, 36, 28, 2, 5)],
  kararDefter: [['sheet', 4, 4, 22, 9], ...[0, 1, 2, 3].flatMap((row) => [['mark', 7, 7 + row * 10, 3, 3], ['line', 13, 7.5 + row * 10, [10, 12, 9, 11][row], 2]]), ['sheet', 30, 4, 38, 38], ['mark', 34, 8, 22, 3], ['soft', 34, 15, 30, 16], ['line', 34, 35, 13, 3]],
  kararPano: [['mark', 5, 4, 12, 3], ['line', 22, 4, 12, 3], ['line', 39, 4, 12, 3], ['rule', 5, 9, 62, 1], ['sheet', 5, 13, 39, 14], ['sheet', 47, 13, 20, 14], ['sheet', 5, 30, 20, 12], ['sheet', 28, 30, 39, 12], ['mark', 9, 17, 14, 2], ['mark', 51, 17, 9, 2], ['mark', 9, 34, 9, 2], ['mark', 32, 34, 14, 2]],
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
    key: 'fullscreenView',
    icon: Icons.Maximize,
    tone: 'blue',
    title: 'Tam ekran',
    desc: 'Hesap menüsündeki Tam ekran komutunun açtığı görünüm. Odak görünümünde menü ve üst çubuk gizlenir. Çıkış düğmesi hep görünür, Esc de kapatır.',
    options: SCREEN_VIEWS,
    current: resolveScreenView,
    preview: { tarayici: 'ekranTarayici', odak: 'ekranOdak', ikisi: 'ekranIkisi' },
  },
  {
    key: 'widgetStyle',
    icon: Icons.Dashboard,
    tone: 'blue',
    title: 'Sayfa bileşenleri',
    desc: 'Ana sayfa, Raporlar ve Karar Destek kartlarının görünümü.',
    options: WIDGET_STYLES,
    current: resolveWidgetStyle,
  },
  {
    key: 'decisionView',
    icon: Icons.Compass,
    tone: 'blue',
    title: 'Karar Destek',
    desc: 'Ufuk; geçmişi, öngörüyü ve senaryoyu tek çizimde birleştirir. Sorular ve sayılar üçünde de aynıdır.',
    options: DECISION_LAYOUTS,
    current: resolveDecisionLayout,
    preview: { ufuk: 'kararUfuk', defter: 'kararDefter', pano: 'kararPano' },
  },
  {
    key: 'guideLayout',
    icon: Icons.Help,
    tone: 'teal',
    title: 'Kullanım Rehberi',
    desc: 'Sayfanın yanında, açık olan sayfanın konusunu gösterir. Dar ekranda rehber her zaman kendi sayfasında açılır.',
    options: GUIDE_LAYOUTS,
    current: resolveGuideLayout,
    preview: { konular: 'rehberKonular', sorular: 'rehberSorular', yanda: 'rehberYanda' },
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
    key: 'bulkActions',
    icon: Icons.Check,
    tone: 'blue',
    title: 'Toplu işlem çubuğu',
    desc: 'Listede görev seçince açılır. İşlemler üç yerde de aynıdır.',
    options: BULK_PLACEMENTS,
    current: resolveBulkPlacement,
    preview: { baslik: 'baslikta', suzgec: 'suzgecte', alt: 'altta' },
  },
  {
    key: 'columnOrdering',
    icon: Icons.Columns,
    tone: 'violet',
    title: 'Sütun sırası',
    desc: 'Başlık sürüklenir ya da Alt ve ok tuşlarıyla taşınır; menü, süzgeç kutusunda ve Listenin Sütunlar düğmesindedir.',
    options: COLUMN_ORDERINGS,
    current: resolveColumnOrdering,
    preview: { ikisi: 'baslikVeMenu', baslik: 'baslikSurukle', menu: 'menuSirala' },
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
  {
    key: 'studioProgress',
    view: EXECUTIVE_REPORT_VIEW,
    icon: Icons.Clock,
    tone: 'violet',
    title: 'Rapor hazırlanırken',
    desc: 'Adımların ve geçen sürenin yeri.',
    options: STUDIO_PROGRESS_LAYOUTS,
    current: resolveStudioProgressLayout,
    preview: { yanda: 'uretimYanda', ustte: 'uretimUstte', kapak: 'uretimKapak' },
  },
  {
    key: 'studioReview',
    view: EXECUTIVE_REPORT_VIEW,
    icon: Icons.Shield,
    tone: 'violet',
    title: 'Bölüm onayı',
    desc: 'Tek bölüm düzeninde kanıt kapalı gelir, son onay sağdadır.',
    options: STUDIO_REVIEW_LAYOUTS,
    current: resolveStudioReviewLayout,
    preview: { yanyana: 'onayYanYana', belge: 'onayBelge', kart: 'onayKart' },
  },
];

/** Yeni görev penceresinin düzeni; Görev bölümünde, görünüm seçiminin altında durur. */
export const COMPOSER_CHOICES = [{
  key: 'composerLayout',
  icon: Icons.Columns,
  tone: 'blue',
  title: 'Yeni görev düzeni',
  desc: 'Geniş ekranda, Ayrıntılı görünümde çalışır. Alanlar üçünde de aynıdır.',
  options: COMPOSER_LAYOUTS,
  current: resolveComposerLayout,
}];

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
  return <ChoiceRows choices={CHOICES.filter(({ view }) => !view || canOpenView(view, access))} t={t} setTweak={setTweak} />;
}

/** Çizimli seçenek satırları: her tercihin adı, açıklaması ve küçük örnekleri. */
export function ChoiceRows({ choices, t, setTweak }) {
  return choices.map(({ key, icon, tone, title, desc, options, current, preview = {} }) => (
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
