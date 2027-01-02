'use client';
import { useEffect, useMemo } from 'react';
import { DateInput } from './DateInput';
import { Icons } from './icons';
import { OptionIcon } from './Segmented.jsx';
import { DATE_RANGE_FIELDS, DATE_RANGE_PRESETS } from '../features/shared/dateRangeFilter.js';
import { useAllPeople, useTasks } from '../state/hooks';
import { createEmptyOrgFilter, hasOrgSelection } from '../domain/organization/organizationHierarchy.js';
import { TaskOrganizationFilterControls } from '../features/tasks/TaskOrganizationFilterControls.jsx';
import { useSharedTaskOrganizationFilter } from '../features/tasks/TaskOrganizationFilterContext.jsx';
import { useTaskOrganizationFilter } from '../features/tasks/useTaskOrganizationFilter.js';

function sameIds(left, right) {
  if (!Array.isArray(left) || !Array.isArray(right)) return left === right;
  if (left.length !== right.length) return false;
  return left.every((value, index) => value === right[index]);
}

function DateRangePresets({ preset, label, onSelect, onKeyDown }) {
  const keys = DATE_RANGE_PRESETS.map((item) => item.id);
  const hasKnown = keys.includes(preset);
  return (
    <div data-tour="donem.hazir" className="seg date-range-presets" role="radiogroup" aria-label={label}>
      {DATE_RANGE_PRESETS.map((item, index) => {
        const selected = preset === item.id;
        const tabStop = selected || (!hasKnown && index === 0);
        return (
          <button
            key={item.id}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={tabStop ? 0 : -1}
            className={selected ? 'active' : ''}
            onKeyDown={onKeyDown}
            onClick={() => onSelect(item.id)}
          >
            <OptionIcon name={item.icon} size={13} />{item.label}
          </button>
        );
      })}
    </div>
  );
}

function DateRangeCustomInputs({ value, onChange }) {
  return (
    <div className="date-range-custom">
      <DateInput
        value={value?.start || ''}
        onChange={(start) => onChange({ ...value, preset: 'custom', start })}
        ariaLabel="Aralık başlangıcı"
        allowEmpty
        maxDate={value?.end || ''}
      />
      <span className="date-range-dash">—</span>
      <DateInput
        value={value?.end || ''}
        onChange={(end) => onChange({ ...value, preset: 'custom', end })}
        ariaLabel="Aralık bitişi"
        allowEmpty
        minDate={value?.start || ''}
      />
    </div>
  );
}

function DateRangeLeading({ onFieldChange, field, compact, label }) {
  if (onFieldChange) {
    return (
      <select data-tour="donem.alan" className="input date-range-field" value={field} onChange={(event) => onFieldChange(event.target.value)} aria-label="Aralığın uygulanacağı tarih">
        {DATE_RANGE_FIELDS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
      </select>
    );
  }
  if (compact) return null;
  return (
    <span className="date-range-filter-label">
      <Icons.Calendar size={12} /> {label}
    </span>
  );
}

/**
 * Özet ve Raporlar sayfalarının ortak tarih + kurumsal kapsam denetimi.
 * Kurumsal seçim Görevler ile aynı oturumluk seçimi kullanır ve yalnızca
 * kullanıcının zaten görebildiği görev kümesini daraltır. `onFieldChange` verilen
 * sayfada aralığın hangi tarihe bakacağı da seçilir. `compact`, sekmelerle aynı
 * satırı paylaşan şeritte görünen etiketi bırakır ve kurumsal seçimi katlar.
 */
export function DateRangeFilter({ hidden = false, value, onChange, label = 'Tarih aralığı', summary = null, compact = false, field = null, onFieldChange = null }) {
  const preset = value?.preset || 'all';
  const keys = DATE_RANGE_PRESETS.map((item) => item.id);
  const allTasks = useTasks();
  const people = useAllPeople();
  const { selection, setSelection } = useSharedTaskOrganizationFilter();
  const organization = useTaskOrganizationFilter(allTasks, people, selection, setSelection);
  const organizationActive = hasOrgSelection(organization.selection);
  const organizationTaskIds = useMemo(
    () => organization.filteredTasks.map((task) => String(task.id)),
    [organization.filteredTasks]
  );

  useEffect(() => {
    const currentIds = Array.isArray(value?.organizationTaskIds) ? value.organizationTaskIds : null;
    const nextIds = organizationActive ? organizationTaskIds : null;
    if (sameIds(currentIds, nextIds)) return;
    const nextValue = { ...value };
    if (nextIds) nextValue.organizationTaskIds = nextIds;
    else delete nextValue.organizationTaskIds;
    onChange(nextValue);
  }, [onChange, organizationActive, organizationTaskIds, value]);

  const moveSelection = (offset, group) => {
    const current = keys.indexOf(preset);
    const nextIndex = ((current < 0 ? 0 : current) + offset + keys.length) % keys.length;
    onChange({ ...value, preset: keys[nextIndex] });
    group?.querySelectorAll('[role="radio"]')[nextIndex]?.focus();
  };

  const onKeyDown = (event) => {
    const offset = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!offset) return;
    event.preventDefault();
    moveSelection(offset, event.currentTarget.parentElement);
  };

  const showClear = Boolean(preset !== 'all' || value?.start || value?.end || organizationActive);
  const showCustomHint = preset === 'custom' && !(value?.start && value?.end);

  return (
    <div hidden={hidden} data-tour="donem" className="date-range-filter">
      <DateRangeLeading onFieldChange={onFieldChange} field={field} compact={compact} label={label} />
      <DateRangePresets preset={preset} label={label} onSelect={(id) => onChange({ ...value, preset: id })} onKeyDown={onKeyDown} />
      {preset === 'custom' && <DateRangeCustomInputs value={value} onChange={onChange} />}
      <TaskOrganizationFilterControls organization={organization} compact={compact} />
      {showCustomHint && (
        <span className="date-range-hint" role="status">
          Aralığı uygulamak için iki tarihi de seçin; şu an tüm zamanlar gösteriliyor.
        </span>
      )}
      {showClear && (
        <button type="button" className="btn ghost sm" onClick={() => {
          setSelection(createEmptyOrgFilter());
          onChange({ preset: 'all', start: '', end: '' });
        }}><Icons.Close size={12} /> Filtreleri Temizle</button>
      )}
      {summary && <span data-tour="donem.ozet" className="date-range-summary">{summary}</span>}
    </div>
  );
}
