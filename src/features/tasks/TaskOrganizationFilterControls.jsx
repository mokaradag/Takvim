'use client';

import { SearchableSelect } from '../../components/SearchableSelect.jsx';
import { Icons } from '../../components/icons.jsx';
import { useMediaQuery } from '../../hooks/useMediaQuery.js';
import { UNASSIGNED_DIRECTORATE } from '../../domain/organization/organizationHierarchy.js';

const COMPACT_LAYOUT_QUERY = '(max-width: 1280px)';

function optionList(options, allLabel) {
  return [
    { value: '', label: allLabel, icon: <Icons.Layers size={12} /> },
    ...options.map((option) => ({
      ...option,
      icon: option.value === UNASSIGNED_DIRECTORATE
        ? <Icons.Users size={12} />
        : <Icons.Briefcase size={12} />
    }))
  ];
}

/**
 * @param {object} props
 * @param {object} props.organization kurumsal filtre durumu
 * @param {import('react').ReactNode} [props.extraControls] aynı satırda duran ek
 *   süzgeç (örn. Kanban · Sorumlu). Dar ekranda aynı taşma paneline katlanır;
 *   araç çubuğuna ikinci bir satır eklenmez.
 * @param {number} [props.extraActiveCount] dar ekranda özet rozeti için etkin
 *   ek süzgeç sayısı
 * @param {boolean} [props.compact] görev penceresi yanda açıkken de katlı biçim
 */
export function TaskOrganizationFilterControls({
  organization,
  extraControls = null,
  extraActiveCount = 0,
  compact = false
}) {
  const narrowScreen = useMediaQuery(COMPACT_LAYOUT_QUERY);
  const compactLayout = compact || narrowScreen;
  const activeCount = ['directorate', 'department', 'unit']
    .filter((level) => Boolean(organization.selection[level])).length
    + Math.max(0, Number(extraActiveCount) || 0);
  const active = activeCount > 0;

  const controls = (variant) => (
    <div className={`task-org-filters task-org-filters-${variant}`} aria-label="Kurumsal görev filtreleri">
      <SearchableSelect
        className="task-org-select"
        value={organization.selection.directorate}
        options={optionList(organization.directorateOptions, 'Tüm direktörlükler')}
        onChange={(value) => organization.selectLevel('directorate', value)}
        searchPlaceholder="Direktörlük ara"
        ariaLabel="Direktörlük filtresi"
        compact
      />
      <SearchableSelect
        className="task-org-select"
        value={organization.selection.department}
        options={optionList(organization.departmentOptions, 'Tüm müdürlükler')}
        onChange={(value) => organization.selectLevel('department', value)}
        searchPlaceholder="Müdürlük ara"
        ariaLabel="Müdürlük filtresi"
        disabled={organization.departmentOptions.length === 0}
        compact
      />
      <SearchableSelect
        className="task-org-select"
        value={organization.selection.unit}
        options={optionList(organization.unitOptions, 'Tüm birimler')}
        onChange={(value) => organization.selectLevel('unit', value)}
        searchPlaceholder="Birim ara"
        ariaLabel="Birim filtresi"
        disabled={organization.unitOptions.length === 0}
        compact
      />
      {extraControls}
    </div>
  );

  if (compactLayout) {
    return (
      <details className={`task-org-overflow${active ? ' is-active' : ''}`}>
        <summary className="btn ghost sm" aria-label="Kurumsal görev filtrelerini aç">
          <Icons.Filter size={12} /> Kurumsal filtre{activeCount ? ` (${activeCount})` : ''}
        </summary>
        <div className="task-org-overflow-panel">{controls('compact')}</div>
      </details>
    );
  }
  return controls('direct');
}
