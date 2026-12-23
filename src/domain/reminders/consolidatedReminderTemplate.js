import { resolvePriority } from '../constants/index.js';
import { extractActualId } from '../identity/actualId.js';
import { REMINDER_CATEGORY, reminderCalendarTiming } from './reminderPolicy.js';
import { reminderStatusLabel } from './reminderValues.js';
import {
  applyReminderPlaceholders, escapeHtml, htmlToPlainText, sanitizeReminderFragment
} from './reminderTemplate.js';

export const MAX_CONSOLIDATED_EMAIL_TASKS = 150;
export const MAX_CONSOLIDATED_EMAIL_CHARS = 700000;
export const DEFAULT_CONSOLIDATED_SUBJECT = 'MERGEN Rota | {{summary}}';
export const DEFAULT_CONSOLIDATED_BODY = '<p>Sayın {{recipient_name}},</p><p>Sorumluluğunuzdaki görevlerin güncel termin ve öncelik bilgileri aşağıda yer almaktadır.</p>';
export const CONSOLIDATED_PLACEHOLDERS = Object.freeze([
  { key: 'recipient_name', label: 'Alıcının adı' },
  { key: 'task_count', label: 'Görev sayısı' },
  { key: 'overdue_count', label: 'Geciken görev sayısı' },
  { key: 'today_count', label: 'Bugün terminli görev sayısı' },
  { key: 'upcoming_count', label: 'Termini yaklaşan görev sayısı' },
  { key: 'summary', label: 'Gönderim özeti' }
]);
const keys = CONSOLIDATED_PLACEHOLDERS.map(({ key }) => key);

const CATEGORIES = Object.freeze([
  { id: REMINDER_CATEGORY.OVERDUE, title: 'Geciken Görevler', bit: 1 },
  { id: REMINDER_CATEGORY.TODAY, title: 'Bugün Terminli Görevler', bit: 2 },
  { id: REMINDER_CATEGORY.UPCOMING, title: 'Termini Yaklaşan Görevler', bit: 4 },
  { id: REMINDER_CATEGORY.UNDATED, title: 'Termini Belirtilmemiş Görevler', bit: 8 }
]);
const PRIORITY_ORDER = ['critical', 'high', 'medium', 'low'];
const turkish = new Intl.Collator('tr');
const number = new Intl.NumberFormat('tr-TR');
const cell = 'padding:10px 8px;border-bottom:1px solid #dce4ef;vertical-align:top;';
const ACTION_LABEL = "MERGEN Rota'da Görevlerimi Görüntüle";
const UPDATE_TASKS = 'Görevlerin durumunu gözden geçirmenizi ve gerekli güncellemeleri MERGEN Rota üzerinden yapmanızı rica ederiz.';
const FOOTER = 'MERGEN Rota · Görev hatırlatma hizmeti';
const headings = ['Görev / Proje', 'Termin', 'Süre', 'Öncelik', 'Durum'];

export const REMINDER_CATEGORY_LABELS = Object.freeze(Object.fromEntries(
  CATEGORIES.map(({ id, title }) => [id, title])
));

export const REMINDER_CATEGORY_BITS = new Map(CATEGORIES.map(({ id, bit }) => [id, bit]));

export function reminderCategoryLabels(mask) {
  return CATEGORIES.filter(({ bit }) => (mask & bit) !== 0).map(({ title }) => title);
}

class ReminderHtml {
  constructor(markup) {
    this.markup = markup;
  }
}

function html(parts, ...values) {
  let markup = parts[0];
  for (const [index, value] of values.entries()) {
    markup += value instanceof ReminderHtml ? value.markup : escapeHtml(value);
    markup += parts[index + 1];
  }
  return new ReminderHtml(markup);
}

function joinHtml(fragments) {
  return new ReminderHtml(fragments.map((fragment) => fragment.markup).join(''));
}

function taskLink(link, taskId = null) {
  if (!link) return '';
  try {
    const url = new URL(link);
    const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
    if (url.username || url.password || (url.protocol !== 'https:' && !(local && url.protocol === 'http:'))) return '';
    url.search = '';
    url.hash = '';
    url.searchParams.set('gorunum', 'gorevler');
    const id = extractActualId(taskId);
    if (id) url.searchParams.set('gorev', id);
    return url.href;
  } catch {
    return '';
  }
}

function dateLabel(date) {
  return date ? date.split('-').reverse().join('.') : '—';
}

function durationLabel(row) {
  if (row.daysLate === 0) return 'Bugün';
  if (row.daysLate === null) return '—';
  return row.daysLate > 0 ? `${number.format(row.daysLate)} gün` : `${number.format(-row.daysLate)} gün kaldı`;
}

function taskRow(task, index, link) {
  const href = taskLink(link, task.id);
  const title = task.task || task.title || 'Adsız görev';
  const project = taskProject(task) || '—';
  const name = href ? html`<a href="${href}" style="color:#174d94;text-decoration:underline;">${title}</a>` : title;
  const bg = index % 2 ? '#f2f6fb' : '#ffffff';
  const durationColor = task.daysLate > 0 ? '#912c24' : '#34445c';
  const status = reminderStatusLabel(task.status) || '—';
  return html`<tr bgcolor="${bg}"><td style="${cell}overflow-wrap:anywhere;"><strong>${name}</strong><br><span style="color:#475569;font-size:12px;">${project}</span></td>
    <td style="${cell}white-space:nowrap;">${taskDateLabel(task)}</td>
    <td style="${cell}color:${durationColor};">${durationLabel(task)}</td>
    <td style="${cell}">${task.priorityOption.label}</td>
    <td style="${cell}">${status}</td></tr>`;
}

function taskProject(task) {
  return [task.projectCode, task.projectName].filter(Boolean).join(' · ');
}

function taskDateLabel(task) {
  return dateLabel(task.daysLate === null ? null : task.targetFinish);
}

const tableHeadings = joinHtml(headings.map((label, index) => {
  const width = index === 0 ? 'width:41%;' : '';
  return html`<th scope="col" align="left" style="${cell}${width}color:#152e50;">${label}</th>`;
}));

function table({ title, tasks }, link) {
  const rows = joinHtml(tasks.map((task, index) => taskRow(task, index, link)));
  return html`<h2 style="margin:22px 0 9px;color:#152e50;font-size:17px;">${title}</h2>
    <table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;font-size:13px;">
    <thead><tr bgcolor="#e5edf7">${tableHeadings}</tr></thead><tbody>${rows}</tbody></table>`;
}

function summaryTitle(overdue, today, upcoming, total) {
  if (overdue === total) return `Geciken ${number.format(total)} Göreviniz Bulunmaktadır`;
  if (today === total) return `Bugün Terminli ${number.format(total)} Göreviniz Bulunmaktadır`;
  if (upcoming === total) return `Termini Yaklaşan ${number.format(total)} Göreviniz Bulunmaktadır`;
  return `${number.format(total)} Görev İçin Hatırlatma`;
}

function orderedTasks(tasks, today) {
  return [...new Map(tasks.map((task) => [task.id, task])).values()].map((task) => ({
    ...task,
    ...reminderCalendarTiming(task.targetFinish, today),
    priorityOption: resolvePriority(task.priority)
  })).sort((a, b) => (b.daysLate ?? -Infinity) - (a.daysLate ?? -Infinity)
    || PRIORITY_ORDER.indexOf(a.priorityOption.id) - PRIORITY_ORDER.indexOf(b.priorityOption.id)
    || turkish.compare(a.task, b.task) || String(a.id).localeCompare(String(b.id)));
}

function reminderContent(tasks, today, recipientName) {
  const ordered = orderedTasks(tasks, today);
  const groups = CATEGORIES.map((section) => ({
    ...section, tasks: ordered.filter((task) => task.category === section.id)
  }));
  const [overdue, dueToday, upcoming] = groups.map((section) => section.tasks.length);
  const total = ordered.length;
  const title = summaryTitle(overdue, dueToday, upcoming, total);
  const high = ordered.filter((task) => ['high', 'critical'].includes(task.priorityOption.id)).length;
  const longest = groups[0].tasks[0]?.daysLate;
  const values = {
    summary: title, recipient_name: recipientName || 'Kullanıcımız', task_count: number.format(total),
    overdue_count: number.format(overdue), today_count: number.format(dueToday), upcoming_count: number.format(upcoming)
  };
  return {
    title, values, groups: groups.filter((group) => group.tasks.length),
    metrics: [values.task_count, values.overdue_count, number.format(high), longest ? `${number.format(longest)} gün` : '—']
  };
}

function renderMetrics(metrics) {
  const labels = ['Görev', 'Geciken', 'Yüksek / kritik', 'En uzun gecikme'];
  return joinHtml(metrics.map((value, index) => html`<td width="25%" style="padding:11px 7px;color:#27446c;vertical-align:top;"><strong style="font-size:18px;">${value}</strong><br><span style="font-size:11px;">${labels[index]}</span></td>`));
}

function renderAction(href) {
  if (!href) return '';
  return html`<table role="presentation" cellspacing="0" cellpadding="0"><tr><td bgcolor="#174d94" style="padding:12px 14px;"><a href="${href}" style="color:#ffffff;font-weight:bold;text-decoration:underline;">${ACTION_LABEL}</a></td></tr></table>`;
}

function renderHtmlMessage({ title, groups, metrics }, safeIntro, link, href) {
  const sections = joinHtml(groups.map((section) => table(section, link)));
  // Düzenleyiciden gelen giriş yalnızca temizlendikten sonra HTML olarak eklenir.
  const intro = new ReminderHtml(safeIntro);
  return html`<!DOCTYPE html><html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
    <body style="margin:0;background-color:#f0f4f9;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#f0f4f9"><tr><td align="center" style="padding:12px 4px;">
    <!--[if mso]><table role="presentation" width="690" cellspacing="0" cellpadding="0"><tr><td><![endif]-->
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#ffffff" style="max-width:690px;border-collapse:collapse;font-family:Segoe UI,Arial,sans-serif;">
    <tr bgcolor="#102944"><td style="padding:21px 20px;color:#ffffff;"><strong style="font-size:18px;letter-spacing:1px;">MERGEN ROTA</strong><br><span style="font-size:12px;color:#dbe7f7;">Proje ve Görev Yönetim Sistemi</span></td></tr>
    <tr><td style="padding:22px 16px;color:#24354b;font-size:14px;">
    <h1 style="margin:0 0 16px;font-size:23px;color:#102944;">${title}</h1>
    ${intro}
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#eef3fa" style="margin-top:18px;border-collapse:collapse;"><tr>
    ${renderMetrics(metrics)}
    </tr></table>
    ${sections}
    <p style="margin:22px 0 14px;">${UPDATE_TASKS}</p>
    ${renderAction(href)}
    </td></tr><tr bgcolor="#eaf0f7"><td style="padding:13px 16px;color:#475569;font-size:12px;">${FOOTER}</td></tr></table>
    <!--[if mso]></td></tr></table><![endif]--></td></tr></table></body></html>`.markup;
}

function plainTaskLine(task) {
  return [task.task || task.title, taskProject(task), taskDateLabel(task), durationLabel(task),
    task.priorityOption.label, reminderStatusLabel(task.status)].filter(Boolean).join(' | ');
}

function renderPlainMessage({ title, groups, metrics }, safeIntro, link, href) {
  const [total, overdue, high, longest] = metrics;
  const text = [title, htmlToPlainText(safeIntro, { preserveLinks: true }),
    `${total} görev · ${overdue} geciken · ${high} yüksek / kritik · En uzun gecikme: ${longest}`,
    ...groups.flatMap((group) => [group.title, ...group.tasks.map((task) => [plainTaskLine(task), taskLink(link, task.id)].filter(Boolean).join('\n'))])
  ];
  text.push(UPDATE_TASKS);
  if (href) text.push(`${ACTION_LABEL} — ${href}`);
  text.push(FOOTER);
  return text.join('\n\n');
}

function expandReminderTemplate(template, values) {
  const subject = applyReminderPlaceholders(template?.subject || DEFAULT_CONSOLIDATED_SUBJECT, values, {
    keys, escape: String, maxChars: 1000
  });
  const intro = applyReminderPlaceholders(template?.body || DEFAULT_CONSOLIDATED_BODY, values, { keys, maxChars: 65536 });
  return { subject, intro };
}

export function consolidatedTemplateCanFit(template, recipientName, singleCategory) {
  // Etkin ilkelerin üretebildiği en kısa özetle görev ve alıcı kotası hesaplanır.
  const overdue = Number(singleCategory === REMINDER_CATEGORY.OVERDUE);
  const today = Number(singleCategory === REMINDER_CATEGORY.TODAY);
  const upcoming = Number(singleCategory === REMINDER_CATEGORY.UPCOMING);
  const { subject, intro } = expandReminderTemplate(template, {
    summary: summaryTitle(overdue, today, upcoming, 1), recipient_name: recipientName || 'Kullanıcımız',
    task_count: '1', overdue_count: String(overdue), today_count: String(today), upcoming_count: String(upcoming)
  });
  return subject.text != null && intro.text != null;
}

export function renderConsolidatedReminder(template, { tasks, recipientName, today, link = null }) {
  const failure = { ok: false, code: 'REMINDER_RENDER_TOO_LARGE', unknownPlaceholders: [] };
  if (!tasks.length || tasks.length > MAX_CONSOLIDATED_EMAIL_TASKS) return failure;
  const content = reminderContent(tasks, today, recipientName);
  const { subject, intro } = expandReminderTemplate(template, content.values);
  const safeIntro = intro.text == null ? null : sanitizeReminderFragment(intro.text);
  if (safeIntro == null || subject.text == null) return failure;
  const href = taskLink(link);
  const markup = renderHtmlMessage(content, safeIntro, link, href);
  const text = renderPlainMessage(content, safeIntro, link, href);
  if (markup.length + text.length > MAX_CONSOLIDATED_EMAIL_CHARS) return failure;
  const subjectLine = subject.text.replace(/[\r\n]+/g, ' ').trim().slice(0, 400).replace(/[\uD800-\uDBFF]$/u, '');
  return {
    ok: true, html: markup, text, subject: subjectLine || content.title,
    categoryMask: content.groups.reduce((mask, section) => mask | section.bit, 0),
    unknownPlaceholders: [...new Set([...subject.unknown, ...intro.unknown])]
  };
}

function fitReminderGroup(render, ordered, minimum) {
  let tasks = ordered.slice(0, MAX_CONSOLIDATED_EMAIL_TASKS);
  for (;;) {
    const message = render(tasks);
    if (message.ok || tasks.length <= minimum) return { message, tasks };
    tasks = tasks.slice(0, Math.max(minimum, Math.ceil(tasks.length / 2)));
  }
}

export function renderConsolidatedReminderBatch(template, { tasks, recipientName, today, link, automatic }) {
  const render = (items) => renderConsolidatedReminder(template, { tasks: items, recipientName, today, link });
  if (!automatic) return { message: render(tasks), tasks, deferred: 0 };
  let outcome = fitReminderGroup(render, tasks, 1);
  if (!outcome.message.ok) {
    const other = tasks.find((task) => task.category !== tasks[0].category);
    if (other) {
      // Karma özet, tek kategorinin özetinden daha kısa olabilir.
      outcome = fitReminderGroup(render, [tasks[0], other, ...tasks.slice(1).filter((task) => task !== other)], 2);
    }
  }
  return { ...outcome, deferred: tasks.length - outcome.tasks.length };
}
