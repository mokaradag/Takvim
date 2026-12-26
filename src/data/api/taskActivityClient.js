import { requestJson } from './scheduleChangeClient.js';

const displayValue = (value) => value == null || typeof value === 'string' || typeof value === 'number';

function validActivity(item) {
  if (!item || typeof item.occurredAt !== 'string' || !Number.isFinite(Date.parse(item.occurredAt))) return false;
  if (![item.actorName, item.taskTitle, item.projectCode, item.projectName, item.taskId, item.actorId].every(displayValue)) return false;
  if (!['created', 'updated', 'completed', 'deleted'].includes(item.kind)) return false;
  if (item.parts == null) return Array.isArray(item.changes) && item.changes.every(displayValue);
  return Array.isArray(item.parts) && item.parts.every((part) => part && typeof part.label === 'string'
    && displayValue(part.before) && displayValue(part.after));
}

export async function fetchTaskActivities(query = {}, { signal } = {}) {
  const params = new URLSearchParams(Object.entries(query).filter(([, value]) => value != null && value !== ''));
  const result = await requestJson(`/api/mergen-rota/reports/task-activities?${params}`, { method: 'GET', ...(signal ? { signal } : {}) });
  if (!result.ok) return result;
  const { items, filters, summary, total, page, pageSize } = result.value ?? {};
  const valid = Array.isArray(items) && items.every(validActivity)
    && Array.isArray(filters?.people) && Array.isArray(filters.projects)
    && [...filters.people, ...filters.projects].every((entry) => entry?.id != null && displayValue(entry.id) && typeof entry.name === 'string' && displayValue(entry.code))
    && [total, page, pageSize, summary?.tasks, summary?.people, summary?.completed].every((n) => Number.isInteger(n) && n >= 0) && pageSize > 0;
  return valid ? result : { ok: false, code: 'INVALID_RESPONSE', message: 'Hareket yanıtı okunamadı.' };
}
