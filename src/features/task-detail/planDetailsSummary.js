import { TASK_STATUS_FILTER_OPTIONS } from '../../domain/constants/index.js';
import { fmt } from '../../scheduling/dates/index.js';
import { describeRecurrenceRule, normalizeRecurrenceRule } from '../../scheduling/recurrence/index.js';

function dateRange(start, finish) {
  if (!start && !finish) return 'Plan tarihi yok';
  if (!start || !finish || start === finish) return fmt(start || finish, 'dd MMM yyyy');
  return `${fmt(start, String(start).slice(0, 4) === String(finish).slice(0, 4) ? 'dd MMM' : 'dd MMM yyyy')} – ${fmt(finish, 'dd MMM yyyy')}`;
}

/**
 * Kapalı "Plan ayrıntıları" bölümünün tek satırlık özeti.
 *
 * Bölüm kapalı olsa da görevin taşıdığı plan bilgisi saklı kalmaz: tarih, iş
 * paketi ve varsa ilerleme, tekrar ve öncül sayısı okunur. `status`: durum alanı
 * da bölümle birlikte kapanıyorsa başlamış ya da bitmiş görevin durumu yazılır.
 */
export function planDetailsSummary(task = {}, wbs = [], { status = false } = {}) {
  const node = wbs.find((item) => item.id === task.wbsId);
  const milestone = Boolean(task.milestone || task.isMilestone);
  const rule = normalizeRecurrenceRule(task.recurrence);
  const predecessorCount = (task.deps || []).length;
  return [
    status && task.status !== 'todo' ? TASK_STATUS_FILTER_OPTIONS.find((option) => option.value === task.status)?.label : null,
    dateRange(task.plannedStart, task.plannedFinish),
    milestone ? 'Kilometre taşı' : null,
    node && node.parentId != null ? [node.code, node.name].filter(Boolean).join(' ') : null,
    !milestone && Number(task.progress) > 0 ? `%${task.progress}` : null,
    rule ? describeRecurrenceRule(rule) : null,
    predecessorCount ? `${predecessorCount} öncül` : null
  ].filter(Boolean).join(' · ');
}
