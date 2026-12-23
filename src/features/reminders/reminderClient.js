import { businessDate } from '../../domain/calendar/businessDate.js';
import { parseDate } from '../../scheduling/dates/index.js';
import { datePresetRange } from '../../components/dateMatchesFilter.js';
import { countRangeText } from '../../domain/numbers/countRange.js';
import { requestJson } from '../shared/jsonRequest.js';

const settingsPath = '/api/mergen-rota/admin/reminder-settings';

function requireReminderResult(response, valid) {
  if (!response.ok || valid) return response;
  return { ok: false, code: 'INVALID_RESPONSE', message: 'Sunucu yanıtı doğrulanamadı. İşlemin sonucunu yeniden denetleyin.' };
}

export function sendTaskReminderRequest(taskId) {
  return requestJson(`/api/mergen-rota/tasks/${encodeURIComponent(taskId)}/reminder`, { method: 'POST' });
}

const bulkPath = '/api/mergen-rota/reminders/bulk';

export async function loadBulkReminderAvailability(options = {}) {
  const response = await requestJson(bulkPath, { method: 'GET' }, options);
  return requireReminderResult(response, typeof response.consolidationReady === 'boolean');
}

export function sendBulkTaskRemindersRequest(taskIds) {
  return requestJson(bulkPath, {
    method: 'POST', body: JSON.stringify({ taskIds, confirmDelivery: true })
  }, { timeoutMs: 110000 });
}

export function loadReminderSettingsRequest(options = {}) {
  return requestJson(settingsPath, { method: 'GET' }, options);
}

export function reminderHistoryDays(at, today = businessDate()) {
  return at?.mode === 'preset' ? datePresetRange(at.preset, parseDate(today)) : at;
}

export function currentHistoryQuery(query, today = businessDate()) {
  if (query.filters?.at?.mode !== 'preset') return query;
  const days = reminderHistoryDays(query.filters.at, today);
  if (query.days?.from === days?.from && query.days?.to === days?.to) return query;
  return { ...query, days, page: 1, previous: [], cursor: null };
}

export async function loadReminderOperationsRequest(page = 1, trigger = '', { cursor, filters = {}, ...options } = {}) {
  const query = new URLSearchParams({ durum: '1', sayfa: String(page) });
  if (trigger) query.set('tetikleyici', trigger);
  if (cursor) query.set('imlec', cursor);
  const days = reminderHistoryDays(filters.at);
  const narrowed = {
    ilk: days?.from, son: days?.to, kategori: filters.category, sonuc: filters.result,
    eposta: countRangeText(filters.emails), gorev: countRangeText(filters.tasks), alici: countRangeText(filters.recipients)
  };
  for (const [name, value] of Object.entries(narrowed)) if (value) query.set(name, value);
  const response = await requestJson(`${settingsPath}?${query}`, { method: 'GET' }, options);
  const history = response.consolidationReady === true ? response.operations?.history : response.history;
  return requireReminderResult(response, typeof response.consolidationReady === 'boolean' && Array.isArray(history));
}

export async function saveReminderSettingsRequest(settings) {
  const response = await requestJson(settingsPath, { method: 'PUT', body: JSON.stringify(settings) });
  return requireReminderResult(response, response.saved === true && response.settings && Object.hasOwn(response.settings, 'rowVersion'));
}

export async function runReminderActionRequest(action, settingsVersion) {
  const response = await requestJson(settingsPath, {
    method: 'POST', body: JSON.stringify({ action, ...(action === 'deliver' ? { confirmDelivery: true, settingsVersion } : {}) })
  }, { timeoutMs: action === 'simulate' ? 40000 : 110000 });
  if (action === 'test-self') return requireReminderResult(response, response.status === 'SENT');
  return response;
}

export function runAutomaticRemindersRequest(settingsVersion) {
  return runReminderActionRequest('deliver', settingsVersion);
}
