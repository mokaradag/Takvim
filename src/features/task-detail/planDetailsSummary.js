import { TASK_STATUS_FILTER_OPTIONS } from '../../domain/constants/index.js';
import { fmt } from '../../scheduling/dates/index.js';
import { describeRecurrenceRule, normalizeRecurrenceRule } from '../../scheduling/recurrence/index.js';

function dateRange(start, finish) {
  if (!start && !finish) return 'Plan tarihi yok';
  if (!start || !finish || start === finish) return fmt(start || finish, 'dd MMM yyyy');
  return `${fmt(start, String(start).slice(0, 4) === String(finish).slice(0, 4) ? 'dd MMM' : 'dd MMM yyyy')} – ${fmt(finish, 'dd MMM yyyy')}`;
}

const statusLabel = (status) => TASK_STATUS_FILTER_OPTIONS.find((option) => option.value === status)?.label || null;

const wbsLabel = (wbs, wbsId) => {
  const node = wbs.find((item) => item.id === wbsId);
  if (wbsId && !node) return 'İş paketine erişilemiyor';
  return node && node.parentId != null ? [node.code, node.name].filter(Boolean).join(' ') : null;
};

/**
 * Kapalı "Plan ayrıntıları" bölümünün tek satırlık özeti.
 *
 * Bölüm kapalı olsa da görevin taşıdığı plan bilgisi saklı kalmaz: tarih, iş
 * paketi ve varsa ilerleme, tekrar ve öncül sayısı okunur. `status`: durum alanı
 * da bölümle birlikte kapanıyorsa başlamış ya da bitmiş görevin durumu yazılır.
 */
export function planDetailsSummary(task = {}, wbs = [], { status = false, successorCount = 0, generateSeries = false } = {}) {
  const milestone = Boolean(task.milestone || task.isMilestone);
  const rule = normalizeRecurrenceRule(task.recurrence);
  const predecessorCount = (task.deps || []).length;
  return [
    status && task.status !== 'todo' ? statusLabel(task.status) : null,
    dateRange(task.plannedStart, task.plannedFinish),
    milestone ? 'Kilometre taşı' : null,
    wbsLabel(wbs, task.wbsId),
    !milestone && Number(task.progress) > 0 ? `%${task.progress}` : null,
    rule ? describeRecurrenceRule(rule) : null,
    predecessorCount ? `${predecessorCount} öncül` : null,
    successorCount ? `${successorCount} ardıl` : null,
    generateSeries && rule ? 'Tekrarlar hazırlanmış' : null
  ].filter(Boolean).join(' · ');
}

/** Yeni görev penceresinde kapalı duran her bölümün tek satırlık özeti (bkz. composerLayout.js). */
export function planGroupSummaries(task = {}, wbs = [], { successorCount = 0, generateSeries = false } = {}) {
  const milestone = Boolean(task.milestone || task.isMilestone);
  const rule = normalizeRecurrenceRule(task.recurrence);
  const predecessorCount = (task.deps || []).length;
  return {
    dates: dateRange(task.plannedStart, task.plannedFinish),
    state: [statusLabel(task.status || 'todo'), milestone ? 'Kilometre taşı' : `%${task.progress || 0}`].filter(Boolean).join(', '),
    wbs: wbsLabel(wbs, task.wbsId) || 'Kök düzey',
    recurrence: rule ? [describeRecurrenceRule(rule), generateSeries && 'Tekrarlar hazırlanmış'].filter(Boolean).join(' · ') : 'Yok',
    relations: [predecessorCount && `${predecessorCount} öncül`, successorCount && `${successorCount} ardıl`].filter(Boolean).join(', ') || 'Yok'
  };
}
