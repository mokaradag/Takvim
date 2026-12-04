import { businessDate, CALENDAR_DAY_MS } from '../calendar/businessDate.js';
import { renderConsolidatedReminder } from './consolidatedReminderTemplate.js';
import { renderReminderEmail } from './reminderTemplate.js';
import { buildReminderValues } from './reminderValues.js';

const PREVIEW_PROJECTS = ['Ürün Geliştirme', 'Kalite ve Doğrulama', 'Operasyonel Hazırlık'];
const PREVIEW_TITLES = [
  'Teknik şartnamenin hazırlanması',
  'Risk analizinin tamamlanması',
  'Test sonuçlarının raporlanması',
  'Kabul planının gözden geçirilmesi',
  'Saha hazırlık toplantısının planlanması'
];
const SCENARIOS = { single: [2], overdue: [-8, -5, -2], today: [0], upcoming: [2, 5, 9], mixed: [-8, -5, 0, 2, 5] };

export const REMINDER_PREVIEW_SCENARIOS = Object.freeze([
  ['single', 'Tek görev'], ['overdue', 'Geciken görevler'], ['upcoming', 'Yaklaşan görevler'], ['mixed', 'Karma gönderim']
]);
export const INDIVIDUAL_REMINDER_PREVIEW_SCENARIOS = Object.freeze([
  ['upcoming', 'Yaklaşan görev'], ['today', 'Bugün terminli görev'], ['overdue', 'Geciken görev']
]);

export function renderReminderPreview(settings, {
  mode = 'consolidated', scenario = 'mixed', now = new Date(), link = 'https://rota.example.test/'
} = {}) {
  const today = businessDate(now);
  const start = Date.parse(today);
  const recipientName = 'Deniz Yılmaz';
  const tasks = (SCENARIOS[scenario] || SCENARIOS.mixed).map((days, i) => ({
    id: `a0000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
    task: PREVIEW_TITLES[i], projectName: PREVIEW_PROJECTS[i % PREVIEW_PROJECTS.length], projectCode: `MR-${24 + (i % 3)}`,
    status: i % 2 === 0 ? 'in-progress' : 'planned', priority: i < 2 ? 'high' : 'medium',
    targetFinish: new Date(start + days * CALENDAR_DAY_MS).toISOString().slice(0, 10),
    keyword: 'İnceleme', description: 'Gereksinimleri gözden geçirin ve proje ekibiyle paylaşın.'
  }));
  if (mode === 'individual') {
    return renderReminderEmail(settings, buildReminderValues(tasks[0], { assigneeNames: [recipientName], now }));
  }
  return renderConsolidatedReminder({ subject: settings.consolidatedSubject, body: settings.consolidatedBody }, {
    tasks, recipientName, today, link
  });
}
