import { requestJson } from '../shared/jsonRequest.js';

const settingsPath = '/api/mergen-rota/admin/reminder-settings';

export function sendTaskReminderRequest(taskId) {
  return requestJson(`/api/mergen-rota/tasks/${encodeURIComponent(taskId)}/reminder`, { method: 'POST' });
}

const bulkPath = '/api/mergen-rota/reminders/bulk';

export function loadBulkReminderAvailability(options = {}) {
  return requestJson(bulkPath, { method: 'GET' }, options);
}

export function sendBulkTaskRemindersRequest(taskIds) {
  return requestJson(bulkPath, {
    method: 'POST', body: JSON.stringify({ taskIds, confirmDelivery: true })
  }, { timeoutMs: 110000 });
}

export function loadReminderSettingsRequest(options = {}) {
  return requestJson(settingsPath, { method: 'GET' }, options);
}

export function loadReminderOperationsRequest(page = 1, trigger = '', { cursor, ...options } = {}) {
  const query = new URLSearchParams({ durum: '1', sayfa: String(page) });
  if (trigger) query.set('tetikleyici', trigger);
  if (cursor) query.set('imlec', cursor);
  return requestJson(`${settingsPath}?${query}`, { method: 'GET' }, options);
}

export function saveReminderSettingsRequest(settings) {
  return requestJson(settingsPath, { method: 'PUT', body: JSON.stringify(settings) });
}

export function runReminderActionRequest(action, settingsVersion) {
  return requestJson(settingsPath, {
    method: 'POST', body: JSON.stringify({ action, ...(action === 'deliver' ? { confirmDelivery: true, settingsVersion } : {}) })
  }, { timeoutMs: action === 'deliver' ? 110000 : 40000 });
}

export function runAutomaticRemindersRequest(settingsVersion) {
  return runReminderActionRequest('deliver', settingsVersion);
}
