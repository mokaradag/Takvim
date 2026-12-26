'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icons } from '../../components/icons';
import {
  paginateTaskRows,
  synchronizeTaskTablePageState,
  taskTablePageForReset
} from './taskTablePagination.js';

export { TASK_TABLE_PAGE_SIZE, paginateTaskRows } from './taskTablePagination.js';

export function useTaskTablePagination(rows, resetKey, pageSize) {
  const [pageState, setPageState] = useState(() => ({ page: 0, resetKey }));
  const requestedPage = taskTablePageForReset(pageState.page, pageState.resetKey, resetKey);
  const result = useMemo(() => paginateTaskRows(rows, requestedPage, pageSize), [rows, requestedPage, pageSize]);
  useEffect(() => {
    setPageState((current) => synchronizeTaskTablePageState(current, resetKey, result.page));
  }, [resetKey, result.page]);
  const setPage = useCallback((update) => {
    setPageState((current) => {
      const requested = taskTablePageForReset(current.page, current.resetKey, resetKey);
      const visiblePage = Math.min(requested, result.page);
      const page = typeof update === 'function' ? update(visiblePage) : update;
      return { resetKey, page };
    });
  }, [resetKey, result.page]);
  return { ...result, setPage };
}

function DialogPaginationNav(props) {
  const navigationRef = useRef(null);
  const bindNavigation = useCallback((node) => {
    const previous = navigationRef.current;
    if (!node && previous?.contains(document.activeElement)) {
      previous.closest('[role="dialog"]')?.focus({ preventScroll: true });
    }
    navigationRef.current = node;
  }, []);
  return <nav {...props} ref={bindNavigation} />;
}

export function TaskTablePagination({ page, pageCount, setPage, showDateLegend = false, label = 'Görev sayfaları', busy = false, keepFocus = false }) {
  const Navigation = keepFocus ? DialogPaginationNav : 'nav';
  const pageLabel = label === 'Talep sayfaları'
    ? 'talep sayfası'
    : label === 'Hareket sayfaları'
      ? 'hareket sayfası'
      : 'görev sayfası';
  // Tek sayfalık listede gezinecek yer yoktur; devre dışı düğmeler yer kaplamaz.
  if (pageCount <= 1 && !showDateLegend) return null;
  const navigation = (boundary, update) => ({
    onClick: () => { if (!busy && !boundary) setPage(update); },
    disabled: !keepFocus && boundary,
    'aria-disabled': busy || (keepFocus && boundary) || undefined
  });
  return (
    <div className="task-table-footer">
      {showDateLegend && <span className="task-date-legend"><Icons.Check size={11} /> Gerçekleşen tarih <span>· İşaretsiz tarih planlanandır</span></span>}
      {pageCount > 1 && <Navigation className="row task-table-pagination" aria-label={label}>
        <button type="button" className="btn ghost sm" {...navigation(page === 0, 0)} aria-label="İlk sayfa"><Icons.ChevronsLeft size={13} aria-hidden="true" /> İlk</button>
        <button type="button" className="btn ghost sm" {...navigation(page === 0, (value) => Math.max(0, value - 1))} aria-label={`Önceki ${pageLabel}`}><Icons.ChevronLeft size={13} /> Önceki</button>
        <span className="muted tabular" aria-live="polite">Sayfa {page + 1} / {pageCount}</span>
        <button type="button" className="btn ghost sm" {...navigation(page >= pageCount - 1, (value) => Math.min(pageCount - 1, value + 1))} aria-label={`Sonraki ${pageLabel}`}>Sonraki <Icons.ChevronRight size={13} /></button>
        <button type="button" className="btn ghost sm" {...navigation(page >= pageCount - 1, pageCount - 1)} aria-label="Son sayfa">Son <Icons.ChevronsRight size={13} aria-hidden="true" /></button>
      </Navigation>}
    </div>
  );
}
