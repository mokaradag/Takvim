import { DEFAULT_TASK_FINISH_OFFSET, normalizeTaskFinishOffset } from '../domain/calendar/taskCreationDates.js';

export function taskCreationPreferenceKey({ session, currentUser } = {}) {
  const account = currentUser?.id;
  if (account == null || account === '') return null;
  const mode = session?.dataMode === 'actual' ? 'actual' : 'demo';
  return `mergen-rota.task-creation.v1:${mode}:${encodeURIComponent(account)}`;
}

export function readTaskFinishOffset(key, storage) {
  if (!key) return DEFAULT_TASK_FINISH_OFFSET;
  try {
    const target = storage || globalThis.localStorage;
    return normalizeTaskFinishOffset(JSON.parse(target?.getItem(key) ?? 'null'));
  } catch {
    return DEFAULT_TASK_FINISH_OFFSET;
  }
}

export function writeTaskFinishOffset(key, value, storage) {
  if (!key) return;
  try {
    const target = storage || globalThis.localStorage;
    target?.setItem(key, JSON.stringify(normalizeTaskFinishOffset(value)));
  } catch {
    // Tarayıcı depolaması kapalıysa tercih açık oturumda kullanılabilir.
  }
}

export function subscribeToTaskFinishOffset(key, onChange, browser = globalThis.window) {
  let storage;
  try {
    storage = browser?.localStorage;
  } catch {
    return undefined;
  }
  if (!storage) return undefined;

  const onStorage = (event) => {
    if (event.storageArea !== storage || (event.key !== null && event.key !== key)) return;
    onChange(readTaskFinishOffset(key, storage));
  };
  browser.addEventListener('storage', onStorage);
  onChange(readTaskFinishOffset(key, storage));
  return () => browser.removeEventListener('storage', onStorage);
}
