import { PRIORITIES, normalizePriorityId, normalizeTaskStatus } from '../../domain/constants/index.js';

const DATE_FORMATTER = new Intl.DateTimeFormat('tr-TR', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
const TEXT_PREVIEW_LIMIT = 500;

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
const DATE_COLUMNS = new Set(['PlannedStart', 'PlannedFinish', 'TargetFinish', 'ActualStart', 'ActualFinish']);
const NUMERIC_COLUMNS = new Set(['Progress', 'PlannedDurationDays', 'RemainingDurationDays']);
const INITIAL_FIELDS = FIELDS.filter(([column]) => ['TargetFinish', 'Priority'].includes(column));
const INITIAL_COLUMN_SET = new Set(INITIAL_FIELDS.map(([column]) => column));

function snapshot(value) {
  if (!value) return {};
  try {
    const result = typeof value === 'string' ? JSON.parse(value) : value;
    return result && !Array.isArray(result) && typeof result === 'object' ? result : {};
  } catch { return {}; }
}

function field(data, column, name) {
  if (Object.hasOwn(data, column)) return data[column];
  if (Object.hasOwn(data, name)) return data[name];
  if (column === 'Title' && Object.hasOwn(data, 'title')) return data.title;
  if (column === 'IsMilestone' && Object.hasOwn(data, 'isMilestone')) return data.isMilestone;
  return undefined;
}

function formatFieldValue(value, column) {
  if (value == null || value === '') return { text: null, truncated: false };
  if (column === 'Status') return { text: STATUS_LABELS[normalizeTaskStatus(value)], truncated: false };
  if (column === 'Priority') return { text: PRIORITIES[normalizePriorityId(value)].label, truncated: false };
  if (column === 'Progress') return { text: `%${Number(value)}`, truncated: false };
  if (DATE_COLUMNS.has(column)) {
    const date = new Date(value);
    return { text: Number.isFinite(date.getTime()) ? DATE_FORMATTER.format(date) : null, truncated: false };
  }
  if (column === 'IsMilestone') return { text: value ? 'Evet' : 'Hayır', truncated: false };
  if (column === 'RecurrenceRule') return { text: value ? 'Tanımlı' : null, truncated: false };
  const raw = String(value);
  return raw.length > TEXT_PREVIEW_LIMIT
    ? { text: raw.slice(0, TEXT_PREVIEW_LIMIT), truncated: true }
    : { text: raw, truncated: false };
}

function normalized(value, column) {
  if (column === 'Priority') return normalizePriorityId(value);
  if (column === 'Status') return normalizeTaskStatus(value);
  if (DATE_COLUMNS.has(column)) return value ? String(value).slice(0, 10) : '';
  return String(value ?? '');
}

function canonicalChangeValue(value, column) {
  if (value == null || value === '') return null;
  if (column === 'Status') return normalizeTaskStatus(value);
  if (column === 'Priority') return normalizePriorityId(value);
  if (column === 'IsMilestone') return Boolean(value);
  if (NUMERIC_COLUMNS.has(column)) return Number.isFinite(Number(value)) ? Number(value) : null;
  if (DATE_COLUMNS.has(column)) return String(value).slice(0, 10);
  return String(value).slice(0, TEXT_PREVIEW_LIMIT);
}

const isChanged = (change) => normalized(change.before, change.column) !== normalized(change.after, change.column);

function recurrencePart(before, after) {
  const had = Boolean(before);
  const has = Boolean(after);
  if (!had && has) return { before: null, after: 'Tanımlı' };
  if (had && !has) return { before: 'Tanımlı', after: null };
  return { before: 'Önceki düzen', after: 'Yeni düzen' };
}

function collectEvents(events) {
  const changes = new Map();
  const assignees = new Map();
  let initial = null;
  let created = false;
  let deleted = false;
  let completed = false;
  let title = '';
  let projectName = '';
  let projectCode = '';
  for (const event of events) {
    const before = snapshot(event.BeforeJson);
    const after = snapshot(event.AfterJson);
    const current = event.ActionCode === 'DELETE' ? before : after;
    title = field(current, 'Title', 'task') || title || field(before, 'Title', 'task') || '';
    projectName = current.ProjectName || current.projectName || projectName || before.ProjectName || '';
    projectCode = current.ProjectCode || current.projectCode || projectCode || before.ProjectCode || '';
    if (event.ActionCode === 'CREATE') initial = after;
    created ||= event.ActionCode === 'CREATE';
    deleted ||= event.ActionCode === 'DELETE';
    const oldStatus = field(before, 'Status', 'status');
    const newStatus = field(after, 'Status', 'status');
    completed ||= normalizeTaskStatus(newStatus) === 'done' && normalizeTaskStatus(oldStatus) !== 'done';
    if (event.ActionCode !== 'UPDATE') continue;
    for (const [column, name, label] of FIELDS) {
      const oldValue = field(before, column, name);
      const newValue = field(after, column, name);
      if (newValue === undefined || oldValue === undefined) continue;
      const existing = changes.get(column);
      changes.set(column, { column, name, label, before: existing ? existing.before : oldValue, after: newValue });
    }
    if (Array.isArray(before.assigneeIds) && Array.isArray(after.assigneeIds)) {
      const oldIds = new Set(before.assigneeIds.map(String));
      const newIds = new Set(after.assigneeIds.map(String));
      for (const id of new Set([...oldIds, ...newIds])) {
        const existing = assignees.get(id);
        assignees.set(id, { before: existing ? existing.before : oldIds.has(id), after: newIds.has(id) });
      }
    }
  }
  return { changes, assignees, initial, created, deleted, completed, title, projectName, projectCode };
}

/**
 * `changes` satırlarındaki alan, önceki ve sonraki değer ayrı parçalar olarak kurulur.
 * CREATE kaydında görünmeyen sorumlu varlığı ifşa edilmez (ana dal sınırı korunur).
 */
function buildFieldParts({ formattedChanges, changes, assignees, initial, completed }, people, restrictAssignees) {
  const parts = [];
  const add = (fieldName, label, before, after, truncated = false) => {
    if (before !== null || after !== null) parts.push({ field: fieldName, label, before, after, ...(truncated ? { truncated: true } : {}) });
  };
  for (const entry of formattedChanges) {
    if (initial && INITIAL_COLUMN_SET.has(entry.column)) continue;
    if (entry.column === 'RecurrenceRule') {
      const rec = recurrencePart(entry.rawBefore, entry.rawAfter);
      add(entry.name, entry.label, rec.before, rec.after);
    } else {
      add(entry.name, entry.label, entry.beforeText, entry.afterText, entry.truncated);
    }
  }
  const visible = (id) => !restrictAssignees || people.has(id);
  const names = (ids) => ids.filter(visible).map((id) => {
    const name = people.get(id) || `Çalışan ${id}`;
    return /[",]/.test(name) ? JSON.stringify(name) : name;
  }).join(', ') || null;
  if (initial) {
    if (completed && !formattedChanges.some((entry) => entry.column === 'Status')) {
      add('status', 'Durum', null, STATUS_LABELS.done);
    }
    for (const [column, name, label] of INITIAL_FIELDS) {
      const raw = changes.has(column) ? changes.get(column).after : field(initial, column, name);
      const formatted = formatFieldValue(raw, column);
      add(name, label, null, formatted.text, formatted.truncated);
    }
    const members = new Set((Array.isArray(initial.assigneeIds) ? initial.assigneeIds : []).map(String));
    for (const [id, change] of assignees) members[change.after ? 'add' : 'delete'](id);
    add('assigneeIds', 'Sorumlu', null, names([...members]));
    return parts;
  }
  const moved = [...assignees].filter(([, change]) => change.before !== change.after);
  add('assigneeIds', 'Sorumlu çıkarıldı', names(moved.filter(([, change]) => !change.after).map(([id]) => id)), null);
  add('assigneeIds', 'Sorumlu eklendi', null, names(moved.filter(([, change]) => change.after).map(([id]) => id)));
  if (!moved.every(([id]) => visible(id))) add('assigneeIds', 'Sorumlu', null, 'Gizli sorumlu bilgisi değişti');
  return parts;
}

export function taskActivityChanges(events, people = new Map(), { includeStructuredChanges = false, includeFieldParts = false, restrictAssignees = false } = {}) {
  const group = collectEvents(events);
  const lines = [];
  const structuredChanges = [];
  const formattedChanges = [];
  if (group.created) lines.push('Yeni görev oluşturuldu');
  if (group.deleted) lines.push('Görev silindi');
  if (group.completed) lines.push('Tamamlandı');
  for (const change of group.changes.values()) {
    if (!isChanged(change)) continue;
    if (includeStructuredChanges) {
      const before = canonicalChangeValue(change.before, change.column);
      const after = canonicalChangeValue(change.after, change.column);
      if (before !== after) structuredChanges.push({ field: change.name, before, after });
    }
    const beforeFmt = formatFieldValue(change.before, change.column);
    const afterFmt = formatFieldValue(change.after, change.column);
    formattedChanges.push({
      column: change.column, name: change.name, label: change.label,
      rawBefore: change.before, rawAfter: change.after,
      beforeText: beforeFmt.text, afterText: afterFmt.text,
      truncated: beforeFmt.truncated || afterFmt.truncated
    });
    if (change.column === 'RecurrenceRule') lines.push('Yineleme düzeni değiştirildi');
    else lines.push(`${change.label}: ${beforeFmt.text ?? '—'} → ${afterFmt.text ?? '—'}`);
  }
  let hiddenAssigneeChange = false;
  for (const [id, change] of group.assignees) {
    if (change.before === change.after) continue;
    if (restrictAssignees && !people.has(id)) { hiddenAssigneeChange = true; continue; }
    lines.push(`Sorumlu ${change.after ? 'eklendi' : 'çıkarıldı'}: ${people.get(id) || `Çalışan ${id}`}`);
  }
  if (hiddenAssigneeChange) lines.push('Gizli sorumlu bilgisi değişti.');
  return {
    title: group.title, projectName: group.projectName, projectCode: group.projectCode,
    changes: lines.length ? lines : ['Görev güncellendi'],
    ...(includeStructuredChanges ? { structuredChanges } : {}),
    ...(includeFieldParts ? { parts: buildFieldParts({ ...group, formattedChanges }, people, restrictAssignees) } : {}),
    kind: group.deleted ? 'deleted' : group.created ? 'created' : group.completed ? 'completed' : 'updated'
  };
}

export function auditAssigneeIds(events) {
  const ids = new Set();
  for (const event of events) for (const json of [event.BeforeJson, event.AfterJson]) {
    const members = snapshot(json).assigneeIds;
    for (const id of Array.isArray(members) ? members : []) if (/^\d+$/.test(String(id))) ids.add(String(id));
  }
  return [...ids];
}
