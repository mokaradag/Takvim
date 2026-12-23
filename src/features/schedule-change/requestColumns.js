import { datePresetRange } from '../../components/dateMatchesFilter.js';
import { COORDINATION_STATUS_LABELS } from '../../domain/assignment/assignmentCoordination.js';
import { REQUEST_CATEGORY_FILTER_OPTIONS, REQUEST_STATUS_FILTER_OPTIONS } from './requestInboxPresentation.js';

/** Kayıt tarihi geçmiştir; gelecek günlerin hazır seçimleri burada anlamsızdır. */
const PAST_PRESETS = ['today', 'thisWeek', 'lastWeek', 'thisMonth', 'lastMonth', 'last7', 'last30'];

/**
 * Sunucuda süzülen talep listelerinin süzgeçleri. Aynı tanım gelen kutusunda
 * süzgeç bölmesini, karar tablosunda sütun başlıklarını besler; iki görünüm tek
 * sorguyu paylaşır.
 */
const projectField = (options) => ({ key: 'projectId', label: 'Proje', type: 'single', options });
const dateField = { key: 'from', label: 'Tarih', type: 'date' };

export function inboxFields(projectOptions) {
  return [
    projectField(projectOptions),
    { key: 'category', label: 'Tür', type: 'single', options: [{ value: '', label: 'Tüm türler' }, ...REQUEST_CATEGORY_FILTER_OPTIONS] },
    { key: 'requester', label: 'Talep eden', type: 'text', placeholder: 'Ad veya sicil' },
    dateField,
    { key: 'status', label: 'Durum', type: 'single', options: [{ value: '', label: 'Tüm durumlar' }, ...REQUEST_STATUS_FILTER_OPTIONS] }
  ];
}

export function coordinationFields(projectOptions, scopes) {
  return [
    { key: 'tab', label: 'Kapsam', type: 'single', options: scopes, initial: 'all', pinned: true },
    projectField(projectOptions),
    { key: 'assignee', label: 'Görevlendirilen', type: 'text', placeholder: 'Ad veya sicil' },
    { key: 'organization', label: 'Birim', type: 'text', placeholder: 'Direktörlük, müdürlük veya birim' },
    { key: 'requester', label: 'Talep eden', type: 'text', placeholder: 'Ad veya sicil' },
    dateField,
    {
      key: 'status', label: 'Durum', type: 'single',
      options: [{ value: '', label: 'Tüm durumlar' }, ...Object.entries(COORDINATION_STATUS_LABELS).map(([value, label]) => ({ value, label }))]
    }
  ];
}

/** Alanın o anki sorguda daralttığı bir şey var mı? */
export function isFieldActive(field, query) {
  if (field.type === 'date') return Boolean(query.from || query.to);
  return (query[field.key] || '') !== (field.initial || '');
}

function dateSpec({ from, to }) {
  if (from && to) return { mode: 'range', from, to };
  if (from) return { mode: 'after', from };
  return to ? { mode: 'before', to } : null;
}

/** Karar tablosunun sütunu: süzgeci aynı adlı sorgu alanını yazar. */
export function fieldColumn(key, label, field, query, change) {
  const control = field.type === 'date'
    ? {
      type: 'date',
      presets: PAST_PRESETS,
      value: dateSpec(query),
      onChange: (spec) => {
        const range = spec?.mode === 'preset' ? datePresetRange(spec.preset) : spec;
        change({ from: range?.from || '', to: range?.to || '' });
      }
    }
    : { type: field.type, options: field.options, value: query[field.key], onChange: (value) => change({ [field.key]: value || '' }) };
  return { key, label, control };
}
