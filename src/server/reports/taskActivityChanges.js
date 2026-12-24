import { PRIORITIES, normalizePriorityId, normalizeTaskStatus } from '../../domain/constants/index.js';

const FIELDS = [
  ['Title', 'task', 'Görev adı'], ['Description', 'description', 'Notlar'], ['Keyword', 'keyword', 'Etiket'],
  ['Status', 'status', 'Durum'], ['Progress', 'progress', 'İlerleme'], ['Priority', 'priority', 'Öncelik'],
  ['PlannedStart', 'plannedStart', 'Planlanan başlangıç'], ['PlannedFinish', 'plannedFinish', 'Planlanan bitiş'],
  ['TargetFinish', 'targetFinish', 'Termin'], ['ActualStart', 'actualStart', 'Gerçekleşen başlangıç'],
  ['ActualFinish', 'actualFinish', 'Gerçekleşen bitiş'], ['PlannedDurationDays', 'plannedDurationDays', 'Planlanan süre'],
  ['RemainingDurationDays', 'remainingDurationDays', 'Kalan süre'], ['IsMilestone', 'milestone', 'Kilometre taşı'],
  ['RecurrenceRule', 'recurrenceRule', 'Yineleme']
];
const STATUS_LABELS = { todo: 'Yapılacak', in_progress: 'Devam ediyor', done: 'Tamamlandı' };
function snapshot(value) {
  if (!value) return {};
  try { const result = typeof value === 'string' ? JSON.parse(value) : value; return result && !Array.isArray(result) && typeof result === 'object' ? result : {}; }
  catch { return {}; }
}
function field(data, column, name) {
  if (Object.hasOwn(data, column)) return data[column];
  if (Object.hasOwn(data, name)) return data[name];
  if (column === 'Title' && Object.hasOwn(data, 'title')) return data.title;
  if (column === 'IsMilestone' && Object.hasOwn(data, 'isMilestone')) return data.isMilestone;
  return undefined;
}
function display(value, column) {
  if (value == null || value === '') return '—';
  if (column === 'Status') return STATUS_LABELS[normalizeTaskStatus(value)];
  if (column === 'Priority') return PRIORITIES[normalizePriorityId(value)].label;
  if (column === 'Progress') return `%${Number(value)}`;
  if (column.endsWith('Start') || column.endsWith('Finish')) {
    const date = new Date(value);
    return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat('tr-TR', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(date) : '—';
  }
  if (column === 'IsMilestone') return value ? 'Evet' : 'Hayır';
  if (column === 'RecurrenceRule') return value ? 'Tanımlı' : '—';
  return String(value).slice(0, 500);
}
function normalized(value, column) {
  if (column === 'Priority') return normalizePriorityId(value);
  if (column === 'Status') return normalizeTaskStatus(value);
  if (column.endsWith('Start') || column.endsWith('Finish')) return value ? String(value).slice(0, 10) : '';
  return String(value ?? '');
}
function canonicalChangeValue(value, column) {
  if (value == null || value === '') return null;
  if (column === 'Status') return normalizeTaskStatus(value);
  if (column === 'Priority') return normalizePriorityId(value);
  if (column === 'IsMilestone') return Boolean(value);
  if (['Progress', 'PlannedDurationDays', 'RemainingDurationDays'].includes(column)) return Number.isFinite(Number(value)) ? Number(value) : null;
  if (column.endsWith('Start') || column.endsWith('Finish')) return String(value).slice(0, 10);
  return String(value).slice(0, 500);
}
const shown = (value, column) => (value == null || value === '' ? null : display(value, column));
const changed = (change) => normalized(change.before, change.column) !== normalized(change.after, change.column);

// Yeni görevde önceki değer yoktur; başlangıçtaki termin, öncelik ve sorumlular yazılır.
const INITIAL_FIELDS = FIELDS.filter(([column]) => ['TargetFinish', 'Priority'].includes(column));

/**
 * `changes` satırlarındaki alan, önceki ve sonraki değer ayrı parçalar olarak. Aynı denetim kayıtlarından kurulur ve sorumlu
 * adları aynı görünürlük kuralına uyar; boş değer `null` kalır.
 */
function fieldParts({ changes, assignees, initial }, people, restrictAssignees) {
  const parts = [];
  const add = (field, label, before, after) => { if (before !== null || after !== null) parts.push({ field, label, before, after }); };
  const skip = new Set(initial ? INITIAL_FIELDS.map(([column]) => column) : []);
  for (const change of changes.values()) {
    if (skip.has(change.column) || !changed(change)) continue;
    if (change.column === 'RecurrenceRule') add(change.name, change.label, null, 'Düzen değiştirildi');
    else add(change.name, change.label, shown(change.before, change.column), shown(change.after, change.column));
  }
  const visible = (id) => !restrictAssignees || people.has(id);
  const names = (ids) => ids.filter(visible).map((id) => people.get(id) || `Çalışan ${id}`).join(', ') || null;
  if (initial) {
    for (const [column, name, label] of INITIAL_FIELDS) {
      add(name, label, null, shown(changes.has(column) ? changes.get(column).after : field(initial, column, name), column));
    }
    const members = new Set((Array.isArray(initial.assigneeIds) ? initial.assigneeIds : []).map(String));
    for (const [id, change] of assignees) members[change.after ? 'add' : 'delete'](id);
    add('assigneeIds', 'Sorumlu', null, names([...members]));
    if (![...members].every(visible)) add('assigneeIds', 'Sorumlu', null, 'Gizli sorumlu bilgisi var');
    return parts;
  }
  const moved = [...assignees].filter(([, change]) => change.before !== change.after);
  add('assigneeIds', 'Sorumlu çıkarıldı', names(moved.filter(([, change]) => !change.after).map(([id]) => id)), null);
  add('assigneeIds', 'Sorumlu eklendi', null, names(moved.filter(([, change]) => change.after).map(([id]) => id)));
  if (!moved.every(([id]) => visible(id))) add('assigneeIds', 'Sorumlu', null, 'Gizli sorumlu bilgisi değişti');
  return parts;
}

export function taskActivityChanges(events, people = new Map(), { includeStructuredChanges = false, includeFieldParts = false, restrictAssignees = false } = {}) {
  const changes = new Map();
  let initial = null;
  let created = false, deleted = false, completed = false;
  let title = '', projectName = '', projectCode = '';
  const assignees = new Map();
  for (const event of events) {
    const before = snapshot(event.BeforeJson), after = snapshot(event.AfterJson);
    const current = event.ActionCode === 'DELETE' ? before : after;
    title = field(current, 'Title', 'task') || title || field(before, 'Title', 'task') || '';
    projectName = current.ProjectName || current.projectName || projectName || before.ProjectName || '';
    projectCode = current.ProjectCode || current.projectCode || projectCode || before.ProjectCode || '';
    if (event.ActionCode === 'CREATE') initial = after;
    created ||= event.ActionCode === 'CREATE'; deleted ||= event.ActionCode === 'DELETE';
    const oldStatus = field(before, 'Status', 'status'), newStatus = field(after, 'Status', 'status');
    completed ||= normalizeTaskStatus(newStatus) === 'done' && normalizeTaskStatus(oldStatus) !== 'done';
    if (event.ActionCode !== 'UPDATE') continue;
    for (const [column, name, label] of FIELDS) {
      const oldValue = field(before, column, name), newValue = field(after, column, name);
      if (newValue === undefined || oldValue === undefined) continue;
      const existing = changes.get(column);
      const startValue = existing ? existing.before : oldValue;
      changes.set(column, { column, name, label, before: startValue, after: newValue });
    }
    if (Array.isArray(before.assigneeIds) && Array.isArray(after.assigneeIds)) {
      const oldIds = new Set(before.assigneeIds.map(String)), newIds = new Set(after.assigneeIds.map(String));
      for (const id of new Set([...oldIds, ...newIds])) {
        const existing = assignees.get(id);
        assignees.set(id, { before: existing ? existing.before : oldIds.has(id), after: newIds.has(id) });
      }
    }
  }
  const lines = [];
  const structuredChanges = [];
  if (created) lines.push('Yeni görev oluşturuldu');
  if (deleted) lines.push('Görev silindi');
  if (completed) lines.push('Tamamlandı');
  for (const change of changes.values()) {
    const before = canonicalChangeValue(change.before, change.column);
    const after = canonicalChangeValue(change.after, change.column);
    if (!changed(change)) continue;
    if (includeStructuredChanges && before !== after) structuredChanges.push({ field: change.name, before, after });
    if (change.column === 'RecurrenceRule') lines.push('Yineleme düzeni değiştirildi');
    else lines.push(`${change.label}: ${display(change.before, change.column)} → ${display(change.after, change.column)}`);
  }
  let hiddenAssigneeChange = false;
  for (const [id, change] of assignees) {
    if (change.before === change.after) continue;
    if (restrictAssignees && !people.has(id)) { hiddenAssigneeChange = true; continue; }
    lines.push(`Sorumlu ${change.after ? 'eklendi' : 'çıkarıldı'}: ${people.get(id) || `Çalışan ${id}`}`);
  }
  if (hiddenAssigneeChange) lines.push('Gizli sorumlu bilgisi değişti.');
  return { title, projectName, projectCode, changes: lines.length ? lines : ['Görev güncellendi'],
    ...(includeStructuredChanges ? { structuredChanges } : {}),
    ...(includeFieldParts ? { parts: fieldParts({ changes, assignees, initial }, people, restrictAssignees) } : {}),
    kind: deleted ? 'deleted' : created ? 'created' : completed ? 'completed' : 'updated' };
}
export function auditAssigneeIds(events) {
  const ids = new Set();
  for (const event of events) for (const json of [event.BeforeJson, event.AfterJson]) {
    const members = snapshot(json).assigneeIds;
    for (const id of Array.isArray(members) ? members : []) if (/^\d+$/.test(String(id))) ids.add(String(id));
  }
  return [...ids];
}
