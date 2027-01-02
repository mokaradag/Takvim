'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import ReactDOM from 'react-dom';
import { appZoom } from '../lib/zoom';
import { clampOverlayToViewport } from './overlayPlacement.js';
import { measureNaturalRect } from './overlayMeasurement.js';
import { ColumnFilterHead } from './ColumnFilterHead.jsx';
import { useColumnPlace } from './ColumnOrder.jsx';
import { ColumnHeading, ariaSort, useColumnFilterState } from './ColumnHeading.jsx';
import { DateInput } from './DateInput';
import { isOwnedDatePickerEvent } from './datePickerOwnership.js';
import { DATE_FILTER_PRESETS } from './dateMatchesFilter.js';
import { Icons } from './icons';

/** `presets`: gösterilecek hazır seçimler; verilmezse hepsi. */
export function DateFilterableTH({ label, title, align, sortKey, firstSort, onSort, filter, onFilter, style, presets, columnId }) {
  const { open, mounted, toggle, close } = useColumnFilterState(filter);
  const anchorRef = useRef(null);
  const active = !!filter;
  const { shortcuts } = useColumnPlace(columnId);

  return (
    <th data-tour="sutun" className={`filterable-th${open ? ' is-filter-open' : ''}`} style={style} scope="col" data-column={columnId} data-align={align} aria-sort={ariaSort(sortKey)}>
      <ColumnHeading label={label} title={title} sort={sortKey} firstSort={firstSort} onSort={onSort} filtered={active} open={open} onToggle={toggle} anchorRef={anchorRef} shortcuts={shortcuts} />
      {mounted && (
        <DateColumnFilter
          label={title || label}
          anchor={open ? anchorRef.current : null}
          value={filter}
          onChange={onFilter}
          onClose={close}
          sort={sortKey}
          onSort={onSort}
          presets={presets}
          columnId={columnId}
        />
      )}
    </th>
  );
}

function DateColumnFilter({ label, anchor, value, onChange, onClose, sort, onSort, presets, columnId }) {
  const { sequence } = useColumnPlace(columnId);
  const initial = value && typeof value === 'object' ? value : {};
  const [mode, setMode] = useState(initial.mode || 'preset');
  const [preset, setPreset] = useState(initial.preset || '');
  const [from, setFrom] = useState(initial.from || '');
  const [to, setTo] = useState(initial.to || '');
  const [pos, setPos] = useState({ left: 0, top: 0, maxWidth: null, maxHeight: null });
  const ref = useRef(null);
  const closeAndRestoreFocus = useCallback(() => {
    onClose();
    // Başlık yapışkandır; kaydırmalı odak tabloyu başa götürürdü.
    anchor?.focus({ preventScroll: true });
  }, [anchor, onClose]);

  // Yerleşim kutunun GERÇEK ölçüsüyle yapılır: sayfanın altına yakın açılan
  // süzgeç kutusunun alt kısmı daha önce ekranın dışında kalıyordu.
  useEffect(() => {
    if (anchor?.closest('[data-focus-scope]')) ref.current?.querySelector('input, button')?.focus();
  }, [anchor]);

  useEffect(() => {
    if (!anchor) return undefined;
    const place = () => {
      const zoom = appZoom();
      const rect = anchor.getBoundingClientRect();
      // Ölçüm DOĞAL boyutla yapılır; önceki kırpma yeniden ölçülmez.
      const box = measureNaturalRect(ref.current);
      setPos(clampOverlayToViewport(
        { left: rect.left / zoom, top: rect.top / zoom, bottom: rect.bottom / zoom, width: rect.width / zoom },
        { width: box ? box.width / zoom : 300, height: box ? box.height / zoom : 320 },
        { width: window.innerWidth / zoom, height: window.innerHeight / zoom }
      ));
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [anchor, mode, sequence]);

  useEffect(() => {
    if (!anchor) return undefined;
    const onPointerDown = (event) => {
      if (ref.current?.contains(event.target) || anchor?.contains(event.target) || isOwnedDatePickerEvent(ref.current, event.target)) return;
      closeAndRestoreFocus();
    };
    const onKey = (event) => {
      if (event.key !== 'Escape') return;
      if (isOwnedDatePickerEvent(ref.current, event.target)) return;
      event.preventDefault();
      event.stopPropagation();
      closeAndRestoreFocus();
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [anchor, closeAndRestoreFocus]);


  const clear = () => {
    setPreset('');
    setFrom('');
    setTo('');
    onChange(null);
    closeAndRestoreFocus();
  };

  const apply = () => {
    const invalid = ref.current?.querySelector('input:invalid');
    if (invalid) {
      invalid.reportValidity();
      invalid.focus();
      return;
    }
    if (mode === 'preset' && preset) onChange({ mode: 'preset', preset });
    else if (mode === 'range' && (from || to)) onChange({ mode: 'range', from, to });
    else if (mode === 'before' && to) onChange({ mode: 'before', to });
    else if (mode === 'after' && from) onChange({ mode: 'after', from });
    else onChange(null);
    closeAndRestoreFocus();
  };

  return ReactDOM.createPortal(
    <div
      ref={ref}
      hidden={!anchor}
      data-tour="suzgec"
      className={anchor ? 'col-filter-pop date-column-filter-pop' : undefined}
      data-modal-owner={anchor?.closest('[data-focus-scope]')?.getAttribute('data-focus-scope')}
      // `?? undefined`: sıfır GEÇERLİ bir sınırdır, "sınır yok" demek değildir.
      style={{
        position: 'fixed',
        left: pos.left,
        top: pos.top,
        maxWidth: pos.maxWidth ?? undefined,
        maxHeight: pos.maxHeight ?? undefined
      }}
    >
      <ColumnFilterHead label={label} type="date" sort={sort} columnId={columnId} onSort={onSort && ((dir) => { onSort(dir); closeAndRestoreFocus(); })} />
      <div className="col-filter-body">
        <div className="col" style={{ gap: 8, minWidth: 280 }}>
          <div className="date-filter-mode" data-tour="suzgec.tarih">
            <button className={mode === 'preset' ? 'active' : ''} onClick={() => setMode('preset')}>Hızlı</button>
            <button className={mode === 'before' ? 'active' : ''} onClick={() => setMode('before')}>Önce</button>
            <button className={mode === 'after' ? 'active' : ''} onClick={() => setMode('after')}>Sonra</button>
            <button className={mode === 'range' ? 'active' : ''} onClick={() => setMode('range')}>Arası</button>
          </div>

          {mode === 'preset' && (
            <div className="date-filter-preset" data-tour="suzgec.hazir">
              {DATE_FILTER_PRESETS.filter(([key]) => !presets || presets.includes(key)).map(([key, text]) => (
                <button key={key} className={preset === key ? 'active' : ''} onClick={() => setPreset(preset === key ? '' : key)}>{text}</button>
              ))}
            </div>
          )}

          {mode === 'before' && (
            <div className="col" style={{ gap: 4 }}>
              <span className="dff-label">Bu tarihten önce</span>
              <DateInput value={to} onChange={setTo} />
              <span className="dff-hint">‘{to ? displayDate(to) : 'tarih'}’ tarihinden öncesi listelenir.</span>
            </div>
          )}

          {mode === 'after' && (
            <div className="col" style={{ gap: 4 }}>
              <span className="dff-label">Bu tarihten sonra</span>
              <DateInput value={from} onChange={setFrom} />
              <span className="dff-hint">‘{from ? displayDate(from) : 'tarih'}’ tarihinden sonrası listelenir.</span>
            </div>
          )}

          {mode === 'range' && (
            <div className="col" style={{ gap: 6 }}>
              <div className="col" style={{ gap: 4 }}>
                <span className="dff-label">Başlangıç (dahil)</span>
                <DateInput value={from} onChange={setFrom} maxDate={to} />
              </div>
              <div className="col" style={{ gap: 4 }}>
                <span className="dff-label">Bitiş (dahil)</span>
                <DateInput value={to} onChange={setTo} minDate={from} />
              </div>
            </div>
          )}
        </div>
      </div>
      <div className="col-filter-foot">
        <button className="btn ghost sm" onClick={clear}><Icons.Close size={13} aria-hidden="true" /> Temizle</button>
        <div style={{ flex: 1 }} />
        <button className="btn primary sm" data-tour="suzgec.uygula" onClick={apply}><Icons.Check size={13} aria-hidden="true" /> Uygula</button>
      </div>
    </div>,
    document.body
  );
}

function displayDate(iso) {
  const [year, month, day] = String(iso).split('-');
  return year && month && day ? `${day}/${month}/${year}` : iso;
}
