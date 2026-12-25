'use client';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { SearchableSelect } from '../../components/SearchableSelect.jsx';
import { appZoom } from '../../lib/zoom.js';
import { Icons } from '../../components/icons.jsx';
import { useDismissableMenu } from '../../hooks/useDismissableMenu.js';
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

/** Katlı süzgeç panelini araç çubuğunun, rapor şeridinin ve pencerenin içinde tutar. */
function placePanel(menu) {
  if (!menu?.open) return;
  const panel = menu.querySelector('.task-org-overflow-panel');
  if (!panel) return;
  panel.style.translate = 'none';
  const area = menu.closest('.plan-toolbar, .report-bar, .content-rapor, .content')?.getBoundingClientRect();
  const left = Math.max(8, area?.left ?? 8);
  const right = Math.min(window.innerWidth - 8, area?.right ?? window.innerWidth - 8);
  const scale = appZoom();
  const availableWidth = Math.max(0, right - left) / scale;
  panel.style.maxWidth = `${availableWidth}px`;
  panel.dataset.stacked = String(availableWidth < 520);
  const top = Math.max(8, menu.closest('.content')?.getBoundingClientRect().top ?? 8);
  panel.style.maxHeight = `${Math.max(0, window.innerHeight - top - 8) / scale}px`;
  const box = panel.getBoundingClientRect();
  const dx = Math.max(left - box.left, Math.min(0, right - box.right));
  const dy = Math.max(top - box.top, Math.min(0, window.innerHeight - box.bottom - 8));
  panel.style.translate = `${dx / scale}px ${dy / scale}px`;
}

function CompactFilters({ activeCount, children }) {
  const menuRef = useRef(null);
  const triggerRef = useRef(null);
  useDismissableMenu(menuRef, triggerRef);
  useEffect(() => {
    const place = () => placePanel(menuRef.current);
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, []);
  useLayoutEffect(() => {
    if (menuRef.current?.open) placePanel(menuRef.current);
  }, [activeCount]);
  return (
    <details ref={menuRef} onToggle={(event) => placePanel(event.currentTarget)} className={`task-org-overflow${activeCount ? ' is-active' : ''}`}>
      <summary ref={triggerRef} className="btn ghost sm" aria-label="Kurumsal görev filtrelerini aç">
        <Icons.Filter size={12} /> Kurumsal filtre{activeCount ? ` (${activeCount})` : ''}
      </summary>
      <div className="task-org-overflow-panel">{children}</div>
    </details>
  );
}

/**
 * @param {object} props
 * @param {object} props.organization kurumsal filtre durumu
 * @param {boolean} [props.compact] geniş ekranda da katlı biçim: görev penceresi
 *   yanda açıkken ve araç çubuğunda başka denetimler olan sayfalarda
 */
export function TaskOrganizationFilterControls({ organization, compact = false }) {
  const narrowScreen = useMediaQuery(COMPACT_LAYOUT_QUERY);
  const compactLayout = compact || narrowScreen;
  const activeCount = ['directorate', 'department', 'unit']
    .filter((level) => Boolean(organization.selection[level])).length;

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
    </div>
  );

  if (compactLayout) {
    return <CompactFilters activeCount={activeCount}>{controls('compact')}</CompactFilters>;
  }
  return controls('direct');
}
