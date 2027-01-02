'use client';
/* Ek arayüz öğeleri: Tooltip, InfoButton, ColumnFilter, AnimatedBar, ChartTooltip.*/
import React, { useCallback as useCb, useState as useSx, useEffect as useEx, useLayoutEffect as useLx, useRef as useRx, useId as useIx } from 'react';
import ReactDOM from 'react-dom';
import { FOCUSABLE_SELECTOR, PopoversSuspended, keyboardOwnedElsewhere, modalTrapDepth } from '../hooks/useModalFocusTrap.js';
import { DATE_FILTER_PRESETS } from './dateMatchesFilter.js';
import { ColumnFilterHead } from './ColumnFilterHead.jsx';
import { useColumnPlace } from './ColumnOrder.jsx';
import { ColumnHeading, ariaSort, useColumnFilterState } from './ColumnHeading.jsx';
import { DateInput } from './DateInput';
import { isOwnedDatePickerEvent } from './datePickerOwnership.js';
import { Icons } from './icons';
import { appZoom } from '../lib/zoom';
import { clampOverlayToViewport } from './overlayPlacement.js';
import { anchorVisible, measureNaturalRect } from './overlayMeasurement.js';
import { OPTION_SEARCH_THRESHOLD, matchesOptionQuery } from './columnFilterSearch.js';

export { OPTION_SEARCH_THRESHOLD, matchesOptionQuery };

// Zengin ipucu: portal içinde imleci izler ve üstte kalır.
/** Zengin ipucunun tek satırı: solda ad, sağda değer. */
export const TooltipRow = ({ label, late, children }) => (
  <div className="rt-row"><span className="rt-label">{label}</span><span className={`rt-val${late ? ' is-late' : ''}`}>{children}</span></div>
);

/**
 * `focusable` bilgi taşıyan ipuçları içindir.
 *
 * Varsayılan sarmalayıcı `<span>` odaklanabilir DEĞİLDİR: yalnızca fareyle
 * ulaşılabilen bir ipucunun içinde başka hiçbir yerde bulunmayan bilgi
 * durduğunda (örneğin gecikme yaşlandırma kartlarının payı ve görev adları) bu
 * bilgi klavye kullanıcısına hiç açılmıyordu. Her ipucunu sekme durağı yapmak
 * ise klavye gezinmesini bozardı; bu yüzden davranış açıkça seçilir.
 */
export function Tooltip({ children, content, icon, title, delay = 90, asChild = false, wrapperStyle, accent, focusable = false, ariaLabel, disabled = false, onFocusOwnershipChange, requestOwner, tipClass = '' }) {
  const [show, setShow] = useSx(false);
  const [hovered, setHovered] = useSx(false);
  // Odak hedefi ile kalıcı ipucu sahipliği ayrıdır; fare odağı yalnızca hover kullanır.
  const [focus, setFocus] = useSx(null);
  const focused = Boolean(focus?.persistent);
  const focusListener = useRx(onFocusOwnershipChange);
  focusListener.current = onFocusOwnershipChange;
  // Grafik vurgusu da aynı kalıcı odak sahibini izler; pointer odağını yeniden yorumlamaz.
  useEx(() => {
    focusListener.current?.(focused);
    return () => focusListener.current?.(false);
  }, [focused]);
  const pointerOrigin = useRx(null);
  const [dismissed, setDismissed] = useSx(false);
  const tooltipId = useIx();
  const requested = !disabled && !dismissed && (hovered || focused);
  const visible = requested && show;
  const [pos, setPos] = useSx({ x: 0, y: 0, ready: false });
  const tipRef = useRx(null);
  const timer = useRx(null);
  // Gösterilmeyi bekleyen ipucu da Esc ile iptal edilir; kapalı ipucu Esc'i tüketmez.
  const pending = useRx(false);
  const lastMouse = useRx({ x: 0, y: 0 });

  const place = (x, y) => {
    const el = tipRef.current;
    const OFF = 16; // İmleçten uzaklık.
    // Yazı boyutu denetimi bütün uygulamayı body zoom ile ölçekler.
    // Yakınlaştırma sabit konumlu çocuğun koordinat çerçevesini de çarpar.
    // Fiziksel imleç ve dikdörtgen koordinatları ölçek öncesi düzene çevrilir.
    // Sabit ipucu bu düzende yaşar; dönüşüm yapılmazsa yakınlaştırmada
    // ipucu imleçten uzaklaşır.
    const Z = appZoom();
    const vw = window.innerWidth / Z;
    const vh = window.innerHeight / Z;
    const mx = x / Z, my = y / Z;
    if (!el) { setPos({ x: mx + OFF, y: my + OFF, ready: false }); return; }
    const r = el.getBoundingClientRect();
    const w = r.width / Z, h = r.height / Z;
    let nx = mx + OFF;
    let ny = my + OFF;
    // Sağdan taşacaksa yatay çevrilir.
    if (nx + w > vw - 10) nx = mx - OFF - w;
    // Alttan taşacaksa dikey çevrilir.
    if (ny + h > vh - 10) ny = my - OFF - h;
    // Sınır içinde tutulur.
    if (nx < 8) nx = 8;
    if (ny < 8) ny = 8;
    if (nx + w > vw - 8) nx = Math.max(8, vw - w - 8);
    if (ny + h > vh - 8) ny = Math.max(8, vh - h - 8);
    setPos({ x: nx, y: ny, ready: true });
  };

  const enter = (e) => {
    if (!focused) lastMouse.current = { x: e.clientX, y: e.clientY };
    setHovered(true);
    setDismissed(false);
  };
  const move = (e) => {
    if (focused) return;
    lastMouse.current = { x: e.clientX, y: e.clientY };
    if (visible) place(e.clientX, e.clientY);
  };

  // Devre dışıyken niyet korunur; odak sahibi ayrılınca süren fare teması yeniden açılır.
  useEx(() => {
    if (requested) {
      if (requestOwner) requestOwner.current = tooltipId;
      pending.current = true;
      timer.current = setTimeout(() => { pending.current = false; setShow(true); }, delay);
    } else {
      setShow(false);
      setPos(p => ({ ...p, ready: false }));
    }
    return () => {
      clearTimeout(timer.current);
      pending.current = false;
      if (requestOwner?.current === tooltipId) requestOwner.current = null;
    };
  }, [requested, delay, requestOwner, tooltipId]);

  useEx(() => {
    if (!visible || !tipRef.current) return;
    const reposition = () => {
      const rect = focus?.target?.getBoundingClientRect?.();
      if (focused && rect) lastMouse.current = { x: rect.left + rect.width / 2, y: rect.bottom };
      place(lastMouse.current.x, lastMouse.current.y);
    };
    reposition();
    if (tipClass !== 'answer-tip') return;
    const scroll = () => setDismissed(true);
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', scroll, true);
    return () => {
      window.removeEventListener('resize', reposition);
      window.removeEventListener('scroll', scroll, true);
    };
  }, [visible, focused, focus?.target, tipClass]);

  // Sarmalayıcının içindeki gerçek odak hedefi açıklanır; diğer açıklamalar korunur.
  useEx(() => {
    const target = focus?.target;
    if (!visible || !focus?.nested || !target?.getAttribute) return;
    const ids = () => (target.getAttribute('aria-describedby') || '').split(' ').filter(Boolean);
    target.setAttribute('aria-describedby', [...new Set([...ids(), tooltipId])].join(' '));
    return () => {
      const remaining = ids().filter(id => id !== tooltipId).join(' ');
      if (remaining) target.setAttribute('aria-describedby', remaining);
      else target.removeAttribute('aria-describedby');
    };
  }, [visible, focus?.target, focus?.nested, tooltipId]);

  // Dokunuş odağı olmayan tarayıcılarda da açılır; dış dokunuş sahipliği bırakır.
  useEx(() => {
    if (!focus?.touchRoot) return;
    const outside = (event) => {
      if (!focus.touchRoot.contains(event.target)) { setFocus(null); setHovered(false); }
    };
    document.addEventListener('pointerdown', outside, true);
    return () => document.removeEventListener('pointerdown', outside, true);
  }, [focus?.touchRoot]);

  const anchor = (target) => {
    const r = target?.getBoundingClientRect?.();
    if (r) lastMouse.current = { x: r.left + r.width / 2, y: r.bottom };
  };
  const handlers = {
    onPointerDownCapture: (e) => {
      pointerOrigin.current = e.pointerType;
      if (e.pointerType !== 'touch') setFocus(current => current ? { ...current, persistent: false, touchRoot: null } : null);
    },
    onPointerCancel: () => { pointerOrigin.current = null; },
    onClick: (e) => {
      if (pointerOrigin.current === 'touch') {
        const root = e.currentTarget;
        const target = e.target?.closest?.('button, a[href], input, select, textarea, [tabindex]');
        if (target && root.contains(target)) {
          target.focus();
          if (document.activeElement === target) {
            anchor(target);
            setFocus({ target, nested: target !== root, persistent: true, touchRoot: root });
            setDismissed(false);
          }
        }
      }
      pointerOrigin.current = null;
    },
    onMouseEnter: enter,
    onMouseLeave: () => { setHovered(false); if (pointerOrigin.current !== 'touch') pointerOrigin.current = null; },
    onMouseMove: move,
    onFocus: (e) => {
      const target = e.target || e.currentTarget;
      const persistent = !pointerOrigin.current || pointerOrigin.current === 'touch';
      if (persistent) anchor(target);
      setFocus({ target, nested: target !== e.currentTarget, persistent });
      setDismissed(false);
    },
    onBlur: () => { setFocus(null); pointerOrigin.current = null; },
    onKeyDown: (e) => {
      pointerOrigin.current = null;
      if (e.key !== 'Escape' && !e.altKey && !e.ctrlKey && !e.metaKey) {
        if (focus && !focus.persistent) {
          anchor(focus.target);
          setFocus({ ...focus, persistent: true });
        }
      }
      // Kapalı ipucu Esc'i tüketmez; kapatılan ipucu yeni etkileşime kadar açılmaz.
      if (e.key === 'Escape' && (visible || pending.current)) { e.preventDefault(); setDismissed(true); }
    }
  };

  const tip = visible && ReactDOM.createPortal(
    (
      <div
        ref={tipRef}
        id={tooltipId}
        role="tooltip"
        className={`rich-tip${tipClass ? ` ${tipClass}` : ''}`}
        style={{
          position: 'fixed',
          ...(tipClass === 'answer-tip' ? { maxHeight: window.innerHeight / appZoom() - 16, maxWidth: window.innerWidth / appZoom() - 16 } : {}),
          left: pos.x,
          top: pos.y,
          zIndex: 'var(--z-tooltip)',
          visibility: pos.ready ? 'visible' : 'hidden',
          pointerEvents: 'none',
          ...(accent ? { '--tip-accent': accent } : {})
        }}
      >
        {(title || icon) && (
          <div className="rich-tip-head">
            {icon && <span className="rich-tip-icon">{icon}</span>}
            {title && <span className="rich-tip-title">{title}</span>}
          </div>
        )}
        <div className="rich-tip-body">{content}</div>
      </div>
    ),
    document.body
  );

  if (asChild && React.isValidElement(children)) {
    // Dinleyiciler ek sarmalayıcı olmadan mevcut çocuğa bağlanır.
    // Çocuğun kendi işleyicileri (ör. klavyeyle gezinme) de korunur: ikisi birlikte çalışır.
    const composed = Object.fromEntries(Object.entries(handlers).map(([name, handler]) => [name, (e) => {
      // Tıklama içindeki programatik odak da aynı pointer etkileşimine aittir.
      if (name === 'onClick') children.props[name]?.(e);
      handler(e);
      if (name !== 'onClick') children.props[name]?.(e);
    }]));
    const describedBy = [children.props['aria-describedby'], visible && !focus?.nested ? tooltipId : null].filter(Boolean).join(' ') || undefined;
    return (
      <>
        {React.cloneElement(children, { ...composed, 'aria-describedby': describedBy })}
        {tip}
      </>
    );
  }

  return (
    <>
      <span
        {...handlers}
        aria-describedby={visible && focusable && !focus?.nested ? tooltipId : undefined}
        {...(focusable ? { tabIndex: 0, role: 'button', 'aria-label': ariaLabel || title } : null)}
        style={{ display: 'inline-flex', alignItems: 'center', ...wrapperStyle }}
      >
        {children}
      </span>
      {tip}
    </>
  );
}

// Bilgi düğmesi üstüne gelince veya tıklanınca zengin ipucu açar.
export function InfoButton({ title, children, icon, size = 13, corner = false, accent }) {
  return (
    <Tooltip title={title} content={children} icon={icon || <Icons.Info size={12} />} accent={accent}>
      <button className={`info-btn${corner ? ' corner' : ''}`} type="button" aria-label="Bilgi">
        <Icons.Info size={size - 1} />
      </button>
    </Tooltip>
  );
}

/**
 * Sütun başlığının sıralama ve çoklu/tarih/sayısal filtre menüsünü gösterir.
 * preserveOptionOrder ile dışarıdan verilen Sicil sırası korunabilir. Panel tetikleyicisinin
 * yanına çizilmeyen sayfada `focusOnOpen` odağı ilk denetime taşır.
 */
export function ColumnFilter({ label, anchor: trigger, type = 'text', options = [], preserveOptionOrder = false, value, onChange, onClose, sort, onSort, numericMin, numericMax, numericUnit, focusOnOpen = false, columnId }) {
  const { sequence } = useColumnPlace(columnId);
  const anchor = React.useContext(PopoversSuspended) ? null : trigger;
  const [q, setQ] = useSx(typeof value === 'string' ? value : '');
  const [sel, setSel] = useSx(Array.isArray(value) ? new Set(value) : new Set());
  // Tarih biçimi: { preset, from, to, mode }; mode değerleri range, preset, before veya after olur.
  const initialDate = (value && typeof value === 'object' && !Array.isArray(value)) ? value : {};
  const [dateMode, setDateMode] = useSx(initialDate.mode || 'preset');
  const [datePreset, setDatePreset] = useSx(initialDate.preset || '');
  const [dateFrom, setDateFrom] = useSx(initialDate.from || '');
  const [dateTo, setDateTo] = useSx(initialDate.to || '');
  // Sayı biçimi: { mode, from, to, eq }; mode değerleri between, before, after veya equals olur.
  const initialNum = (value && typeof value === 'object' && !Array.isArray(value) && (value.mode === 'between' || value.mode === 'before' || value.mode === 'after' || value.mode === 'equals')) ? value : {};
  const [numMode, setNumMode] = useSx(initialNum.mode || 'between');
  const [numFrom, setNumFrom] = useSx(initialNum.from != null ? String(initialNum.from) : '');
  const [numTo, setNumTo] = useSx(initialNum.to != null ? String(initialNum.to) : '');
  const [numEq, setNumEq] = useSx(initialNum.eq != null ? String(initialNum.eq) : '');
  // Çoklu/tekli seçim listelerinde canlı arama. Sorumlu ve proje gibi sütunlar
  // binlerce seçenek taşıyabiliyor; arama olmadan listeyi kaydırarak aramak tek
  // yoldu ve pratikte kullanılamıyordu.
  const [optionQuery, setOptionQuery] = useSx('');
  const ref = useRx(null);
  const portaled = Boolean(anchor?.closest('.widget-table'));
  const closeAndRestoreFocus = useCb(() => {
    onClose();
    // Başlık yapışkandır; kaydırmalı odak tabloyu başa götürürdü.
    if (anchor?.isConnected && !anchor.closest('[hidden], [inert]') && (!portaled || anchorVisible(anchor))) {
      anchor.focus({ preventScroll: true });
    }
  }, [anchor, onClose, portaled]);

  useLx(() => {
    if (anchor && (focusOnOpen || portaled || anchor.closest('[data-focus-scope]'))) {
      ref.current?.querySelector(FOCUSABLE_SELECTOR)?.focus({ preventScroll: true });
    }
  }, [anchor, focusOnOpen, portaled]);

  useEx(() => {
    if (!anchor) return undefined;
    const onDown = (e) => {
      if (ref.current && !ref.current.contains(e.target) && !anchor?.contains(e.target) && !isOwnedDatePickerEvent(ref.current, e.target)) closeAndRestoreFocus();
    };
    const onKey = (e) => {
      if (isOwnedDatePickerEvent(ref.current, e.target) || (portaled && keyboardOwnedElsewhere(anchor.closest('[data-focus-scope], [role="dialog"]')))) return;
      if (e.key === 'Tab' && portaled && ref.current?.contains(e.target)) {
        const controls = [...ref.current.querySelectorAll(FOCUSABLE_SELECTOR)].filter((node) => node.getClientRects().length);
        if (e.target === (e.shiftKey ? controls[0] : controls.at(-1))) {
          closeAndRestoreFocus();
          if (e.shiftKey) e.preventDefault();
        }
        return;
      }
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      e.stopPropagation();
      closeAndRestoreFocus();
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey, true);
    return () => { document.removeEventListener('mousedown', onDown); window.removeEventListener('keydown', onKey, true); };
  }, [anchor, closeAndRestoreFocus, portaled]);

  // Çapaya göre yerleşim; kutu her zaman görünüm alanının içinde kalır.
  const [pos, setPos] = useSx({ left: 0, top: 0, maxWidth: null, maxHeight: null });
  useEx(() => {
    if (!anchor) return undefined;
    const place = () => {
      if (portaled && (!anchor.isConnected || anchor.closest('[hidden], [inert]'))) { onClose(); return; }
      const Z = appZoom();
      const r = anchor.getBoundingClientRect();
      // Ölçüm DOĞAL boyutla yapılır; önceki kırpma yeniden ölçülmez.
      const box = measureNaturalRect(ref.current);
      setPos(clampOverlayToViewport(
        { left: r.left / Z, top: r.top / Z, bottom: r.bottom / Z, width: r.width / Z },
        { width: box ? box.width / Z : 300, height: box ? box.height / Z : 320 },
        { width: window.innerWidth / Z, height: window.innerHeight / Z }
      ));
    };
    place();
    const observer = portaled && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => {
      if (!anchorVisible(anchor)) onClose();
    }) : null;
    observer?.observe(anchor);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
    // Kip değişince kutunun YÜKSEKLİĞİ değişir (hazır ayar ızgarası tek girişli
    // kiplerden çok daha yüksektir). Yerleşim yeniden ölçülmezse görünüm
    // alanının altında kalan yüksek kip kırpılıyor ve düğmelerine
    // erişilemiyordu (bkz. DateFilterableTH · DateColumnFilter, aynı kural).
  }, [anchor, type, dateMode, numMode, portaled, onClose, sequence]);

  if (!anchor && type !== 'date') return null;

  const apply = () => {
    if (type === 'text' || type === 'single') onChange(q);
    else if (type === 'multi') onChange([...sel]);
    else if (type === 'date') {
      const invalid = ref.current?.querySelector('input:invalid');
      if (invalid) {
        invalid.reportValidity();
        invalid.focus();
        return;
      }
      if (dateMode === 'preset' && datePreset) onChange({ mode: 'preset', preset: datePreset });
      else if (dateMode === 'range' && (dateFrom || dateTo)) onChange({ mode: 'range', from: dateFrom, to: dateTo });
      else if (dateMode === 'before' && dateTo) onChange({ mode: 'before', to: dateTo });
      else if (dateMode === 'after' && dateFrom) onChange({ mode: 'after', from: dateFrom });
      else onChange(null);
    }
    else if (type === 'number') {
      const f = numFrom !== '' ? parseFloat(numFrom) : null;
      const t = numTo !== '' ? parseFloat(numTo) : null;
      const e = numEq !== '' ? parseFloat(numEq) : null;
      if (numMode === 'between' && (f != null || t != null)) onChange({ mode: 'between', from: f, to: t });
      else if (numMode === 'before' && t != null) onChange({ mode: 'before', to: t });
      else if (numMode === 'after' && f != null) onChange({ mode: 'after', from: f });
      else if (numMode === 'equals' && e != null) onChange({ mode: 'equals', eq: e });
      else onChange(null);
    }
    closeAndRestoreFocus();
  };
  const clear = () => {
    if (type === 'text' || type === 'single') { setQ(''); onChange(''); }
    else if (type === 'multi') { setSel(new Set()); onChange([]); }
    else if (type === 'date') {
      setDatePreset(''); setDateFrom(''); setDateTo('');
      onChange(null);
    }
    else if (type === 'number') {
      setNumFrom(''); setNumTo(''); setNumEq('');
      onChange(null);
    }
    closeAndRestoreFocus();
  };

  // Çoklu seçim seçenekleri sıralıdır.
  const sortedOptions = type === 'multi' && !preserveOptionOrder
    ? [...options].sort((a, b) => (a.label || '').localeCompare(b.label || '', 'tr'))
    : options;

  // Seçili değerler aramada elense bile GÖRÜNÜR kalır: aksi hâlde kullanıcı
  // arama yazdığında neyi seçtiğini göremez ve farkında olmadan kaldırır.
  const searchableOptions = (type === 'multi' || type === 'single') && optionQuery.trim()
    ? sortedOptions.filter((option) => matchesOptionQuery(option, optionQuery)
      || (type === 'multi' ? sel.has(option.value) : String(option.value) === String(q ?? '')))
    : sortedOptions;
  const searchable = (type === 'multi' || type === 'single') && options.length > OPTION_SEARCH_THRESHOLD;

  const panel = (
    // `?? undefined` bilinçlidir: sıfır GEÇERLİ bir sınırdır. `|| undefined`
    // yazıldığında "hiç yer yok" sonucu "sınır yok"a dönüşüyor ve kutu tam da
    // bu kırpmanın engellemesi gereken biçimde görünüm alanının dışına taşıyordu.
    <div
      ref={ref}
      hidden={!anchor}
      data-tour="suzgec"
      className={anchor ? 'col-filter-pop chrome-popover' : undefined}
      data-modal-owner={anchor?.closest('[data-focus-scope]')?.getAttribute('data-focus-scope')}
      style={{
        position: 'fixed',
        left: pos.left,
        top: pos.top,
        maxWidth: pos.maxWidth ?? undefined,
        maxHeight: pos.maxHeight ?? undefined
      }}
    >
      <ColumnFilterHead label={label} type={type} sort={sort} columnId={columnId} onSort={onSort && ((dir) => { onSort(dir); closeAndRestoreFocus(); })} />
      <div className="col-filter-body" data-tour="suzgec.secenek">
        {type === 'text' && (
          <div className="row" style={{ gap: 6 }}>
            <Icons.Search size={13} className="muted" />
            <input
              autoFocus
              className="input"
              placeholder={`${label} ara...`}
              value={q}
              onChange={e => setQ(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') apply(); }}
              style={{ padding: '5px 8px', fontSize: 12.5 }}
            />
          </div>
        )}
        {searchable && (
          <label className="col-filter-search">
            <Icons.Search size={12} />
            <input
              autoFocus
              value={optionQuery}
              aria-label={`${label} seçeneklerinde ara`}
              placeholder={`${label} ara...`}
              onChange={(e) => setOptionQuery(e.target.value)}
              // Enter aramadaki seçeneği uygular. Tek seçimli süzgeçte genel
              // `apply()` çağrılırsa ARANAN değil, ÖNCEDEN seçili radyo değeri
              // uygulanır: kullanıcı arayıp Enter'a bastığında süzgeç eskisi gibi
              // kalır. Tek eşleşme varsa o seçilir, yoksa hiçbir şey uygulanmaz.
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return;
                e.preventDefault();
                if (type !== 'single') { apply(); return; }
                if (searchableOptions.length !== 1) return;
                const [only] = searchableOptions;
                setQ(only.value);
                onChange(only.value);
                closeAndRestoreFocus();
              }}
            />
            {optionQuery && (
              <button type="button" onClick={() => setOptionQuery('')} aria-label="Aramayı temizle">
                <Icons.Close size={11} />
              </button>
            )}
          </label>
        )}
        {type === 'multi' && (
          <div className="col" style={{ gap: 2, maxHeight: 220, overflowY: 'auto' }}>
            {!searchableOptions.length && (
              <span className="col-filter-empty">Eşleşen seçenek yok.</span>
            )}
            {searchableOptions.map(o => {
              const checked = sel.has(o.value);
              return (
                <label key={o.value} className="col-filter-opt">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => {
                      const next = new Set(sel);
                      if (checked) next.delete(o.value); else next.add(o.value);
                      setSel(next);
                    }}
                  />
                  {o.icon && <span style={{ display: 'inline-flex' }}>{o.icon}</span>}
                  <span>{o.label}</span>
                  {o.count != null && <b>{o.count}</b>}
                </label>
              );
            })}
          </div>
        )}
        {type === 'single' && (
          /* Tek seçimli (radyo) süzgeç: kurumsal kırılım düzeyleri aynı anda
             yalnızca BİR değer taşıyabilir. Seçim anında uygulanır; böylece
             tablo başlığı ile üstteki dizin açılır listeleri eşzamanlı kalır. */
          <div className="col" role="radiogroup" aria-label={label} style={{ gap: 2, maxHeight: 240, overflowY: 'auto', minWidth: 220 }}>
            {!searchableOptions.length && (
              <span className="col-filter-empty">Eşleşen seçenek yok.</span>
            )}
            {searchableOptions.map((o) => {
              const checked = String(o.value) === String(q ?? '');
              return (
                <label key={o.value || '__all__'} className="col-filter-opt">
                  <input
                    type="radio"
                    name={`col-filter-single-${label}`}
                    checked={checked}
                    onChange={() => { setQ(o.value); onChange(o.value); closeAndRestoreFocus(); }}
                  />
                  {o.icon && <span style={{ display: 'inline-flex' }}>{o.icon}</span>}
                  <span style={{ minWidth: 0 }}>
                    <span style={{ display: 'block' }}>{o.label}</span>
                    {o.description && <small className="muted" style={{ display: 'block' }}>{o.description}</small>}
                  </span>
                </label>
              );
            })}
          </div>
        )}
        {type === 'date' && (
          <div className="col" style={{ gap: 8, minWidth: 280 }}>
            <div className="date-filter-mode">
              <button className={dateMode === 'preset' ? 'active' : ''} onClick={() => setDateMode('preset')}>Hızlı</button>
              <button className={dateMode === 'before' ? 'active' : ''} onClick={() => setDateMode('before')}>Önce</button>
              <button className={dateMode === 'after' ? 'active' : ''} onClick={() => setDateMode('after')}>Sonra</button>
              <button className={dateMode === 'range' ? 'active' : ''} onClick={() => setDateMode('range')}>Arası</button>
            </div>
            {dateMode === 'preset' && (
              <div className="date-filter-preset">
                {DATE_FILTER_PRESETS.map(([k, l]) => (
                  <button key={k} className={datePreset === k ? 'active' : ''} onClick={() => setDatePreset(datePreset === k ? '' : k)}>{l}</button>
                ))}
              </div>
            )}
            {dateMode === 'before' && (
              <div className="col" style={{ gap: 4 }}>
                <span className="dff-label">Bu tarihten önce</span>
                <DateInput value={dateTo} onChange={setDateTo} allowEmpty />
                <span className="dff-hint">‘{dateTo || 'tarih'}’ tarihinden öncesi listelenir.</span>
              </div>
            )}
            {dateMode === 'after' && (
              <div className="col" style={{ gap: 4 }}>
                <span className="dff-label">Bu tarihten sonra</span>
                <DateInput value={dateFrom} onChange={setDateFrom} allowEmpty />
                <span className="dff-hint">‘{dateFrom || 'tarih'}’ tarihinden sonrası listelenir.</span>
              </div>
            )}
            {dateMode === 'range' && (
              <div className="col" style={{ gap: 6 }}>
                <div className="col" style={{ gap: 4 }}>
                  <span className="dff-label">Başlangıç (dahil)</span>
                  <DateInput value={dateFrom} onChange={setDateFrom} allowEmpty maxDate={dateTo} />
                </div>
                <div className="col" style={{ gap: 4 }}>
                  <span className="dff-label">Bitiş (dahil)</span>
                  <DateInput value={dateTo} onChange={setDateTo} allowEmpty minDate={dateFrom} />
                </div>
              </div>
            )}
          </div>
        )}
        {type === 'number' && (
          <div className="col" style={{ gap: 8, width: 248, maxWidth: '100%' }}>
            <div className="date-filter-mode">
              <button className={numMode === 'between' ? 'active' : ''} onClick={() => setNumMode('between')}>Arası</button>
              <button className={numMode === 'before' ? 'active' : ''} onClick={() => setNumMode('before')}>Az</button>
              <button className={numMode === 'after' ? 'active' : ''} onClick={() => setNumMode('after')}>Çok</button>
              <button className={numMode === 'equals' ? 'active' : ''} onClick={() => setNumMode('equals')}>Eşit</button>
            </div>
            {(numericMin != null && numericMax != null) && (
              <div className="dff-hint" style={{ textAlign: 'center' }}>Aralık: {numericMin} – {numericMax}{numericUnit || ''}</div>
            )}
            {numMode === 'between' && (
              <div className="row" style={{ gap: 6 }}>
                <div className="col" style={{ gap: 3, flex: 1 }}>
                  <span className="dff-label">En az</span>
                  <input type="number" className="input" value={numFrom} onChange={(e) => setNumFrom(e.target.value)} placeholder={numericMin != null ? String(numericMin) : 'min'} style={{ padding: '5px 8px', fontSize: 12.5 }} />
                </div>
                <div className="col" style={{ gap: 3, flex: 1 }}>
                  <span className="dff-label">En çok</span>
                  <input type="number" className="input" value={numTo} onChange={(e) => setNumTo(e.target.value)} placeholder={numericMax != null ? String(numericMax) : 'max'} style={{ padding: '5px 8px', fontSize: 12.5 }} />
                </div>
              </div>
            )}
            {numMode === 'before' && (
              <div className="col" style={{ gap: 4 }}>
                <span className="dff-label">Şu değerden az</span>
                <input type="number" className="input" value={numTo} onChange={(e) => setNumTo(e.target.value)} placeholder="ör. 50" style={{ padding: '5px 8px', fontSize: 12.5 }} />
              </div>
            )}
            {numMode === 'after' && (
              <div className="col" style={{ gap: 4 }}>
                <span className="dff-label">Şu değerden çok</span>
                <input type="number" className="input" value={numFrom} onChange={(e) => setNumFrom(e.target.value)} placeholder="ör. 50" style={{ padding: '5px 8px', fontSize: 12.5 }} />
              </div>
            )}
            {numMode === 'equals' && (
              <div className="col" style={{ gap: 4 }}>
                <span className="dff-label">Tam olarak eşit</span>
                <input type="number" className="input" value={numEq} onChange={(e) => setNumEq(e.target.value)} placeholder="ör. 100" style={{ padding: '5px 8px', fontSize: 12.5 }} />
              </div>
            )}
          </div>
        )}
      </div>
      <div className="col-filter-foot">
        <button className="btn ghost sm" data-tour="suzgec.temizle" onClick={clear}><Icons.Close size={13} aria-hidden="true" /> Temizle</button>
        <div style={{ flex: 1 }} />
        <button className="btn primary sm" data-tour="suzgec.uygula" onClick={apply}><Icons.Check size={13} aria-hidden="true" /> Uygula</button>
      </div>
    </div>
  );
  return portaled ? ReactDOM.createPortal(panel, anchor.ownerDocument.body) : panel;
}

// VeriView tarih süzgeciyle eşleşme yardımcısı.
// Uygulama `./dateMatchesFilter.js` içindedir (düz Node'dan sınanabilmesi için);
// burada yalnızca yeniden dışa aktarılır, çağıranların içe aktarımı değişmez.
export { dateMatchesFilter } from './dateMatchesFilter.js';

// Sayısal süzgeç eşleşme yardımcısı.
// Uygulama `./numericMatchesFilter.js` içindedir (düz Node'dan sınanabilmesi
// için); burada yalnızca yeniden dışa aktarılır, çağıranların içe aktarımı
// değişmez.
export { numericMatchesFilter } from './numericMatchesFilter.js';

/**
 * Sıralanabilir tablo başlığını ve sütuna özgü filtre menüsünü oluşturur.
 * Önceden sıralanmış filtre seçeneklerini gerektiğinde aynen aktarır.
 */
export function FilterableTH({ label, title, align, sortKey, firstSort, onSort, filter, onFilter, filterType = 'text', filterOptions, preserveOptionOrder = false, style, numericMin, numericMax, numericUnit, columnId }) {
  const { shortcuts } = useColumnPlace(columnId);
  const { open, mounted, toggle, close } = useColumnFilterState(filter);
  const anchorRef = useRx(null);
  const active = (filterType === 'text' || filterType === 'single')
    ? !!filter
    : Array.isArray(filter) ? filter.length > 0 : !!filter;
  return (
    <th data-tour="sutun" className={`filterable-th${open ? ' is-filter-open' : ''}`} style={style} scope="col" data-column={columnId} data-align={align} aria-sort={ariaSort(sortKey)}>
      <ColumnHeading label={label} title={title} sort={sortKey} firstSort={firstSort} onSort={onSort} filtered={active} open={open} onToggle={toggle} anchorRef={anchorRef} shortcuts={shortcuts} />
      {mounted && (
        <ColumnFilter
          label={title || label}
          anchor={open ? anchorRef.current : null}
          type={filterType}
          options={filterOptions || []}
          preserveOptionOrder={preserveOptionOrder}
          value={filter}
          onChange={onFilter}
          onClose={close}
          sort={sortKey}
          onSort={onSort}
          numericMin={numericMin}
          numericMax={numericMax}
          numericUnit={numericUnit}
          columnId={columnId}
        />
      )}
    </th>
  );
}

// HoverListCard imlece bağlı olmayan etkileşimli karttır;
// Tooltip öğesinden farklı olarak imleci izlemez ve işaretçi olaylarını alır,
// böylece içindeki uzun liste kaydırılabilir.
//
// İsteğe bağlı seçenekler (varsayılanları mevcut davranışı değiştirmez):
// - `renderItem(öğe, sıra, kapat)`: üçüncü bağımsız değişken kartı kapatır (ör. göreve tıklanınca).
// - `cardClass`, `cardLabel`: kartın ek sınıfı ve erişilebilir adı (ad verilirse kart `dialog` rolü alır).
// - `triggerLabel`: tetikleyicinin erişilebilir adı.
// - `manageFocus`: klavyeyle sabitlenen kartta odak ilk düğmeye taşınır; kart kapanınca tetikleyiciye döner,
//   odak kartın dışına çıkınca kart kapanır.
// - `canOpen`: açma yolunda yeniden denetlenen geçerlilik koşulu.
// - `closeOnScroll`: kart dışındaki kaydırmada kart tetikleyicisine bağlı kalır; tetikleyici görünür alandan çıkınca kart kapanır
//   (kaydırılan metinden kopmuş kart kalmaz; odak ya da dokunuşun kendi kaydırması kartı kapatmaz).
// - `hideListHead`: liste başlığı satırı çizilmez.
// - `hideList` (ICE-2): liste bölümü (başlık ve satırlar) hiç çizilmez; kart yalnızca özetten oluşur (ör. hesap kartı).
// - `footer` (ICE-3): kaydırılabilir gövdenin sonundaki bilgi şeridi (ör. kanıtın kaynağı ve zamanı).
// - `closable`: kart başlığında Kapat düğmesi (telefonda kart alt sayfadır, dışarısı küçüktür).
/** Açık odak yönetimli kart: aynı anda yalnız biri açıktır. */
let openManagedCard = null;

export function HoverListCard({
  children, title, icon, accent, summary, items: sourceItems = [], sortItems, renderItem, limit = Infinity,
  listLabel = 'Görevler', listHint, onViewAll, onActivate, emptyText = 'Kayıt yok.',
  wrapperStyle, wrapperClass = 'hovercard-trigger',
  cardClass = '', cardLabel, scrollLabel, triggerLabel, childIsTrigger = false, manageFocus = false, closeOnScroll = false, restoreFocusOnScroll = true, hideListHead = false, hideList = false, canOpen, focusFallbackRef, footer = null, closable = false
}) {
  const suspended = React.useContext(PopoversSuspended);
  const [show, setShow] = useSx(false);
  const [pos, setPos] = useSx({ x: 0, y: 0, ready: false });
  const wrapRef = useRx(null);
  const cardRef = useRx(null);
  const openT = useRx(null);
  const closeT = useRx(null);
  const scrollCheckPending = useRx(false);

  const place = useCb(() => {
    const trg = wrapRef.current, el = cardRef.current;
    if (!trg) return;
    const Z = appZoom();
    const vw = window.innerWidth / Z;
    const vh = window.innerHeight / Z;
    const r = trg.getBoundingClientRect();
    const rx = r.left / Z, ry = r.top / Z, rw = r.width / Z, rh = r.height / Z;
    const cr = el ? el.getBoundingClientRect() : null;
    const w = cr ? cr.width / Z : 300;
    const h = cr ? cr.height / Z : 220;
    const GAP = 8;
    let x = rx;
    let y = ry + rh + GAP;
    if (y + h > vh - 8) y = ry - h - GAP;       // Yukarı çevrilir.
    if (y < 8) y = 8;
    if (x + w > vw - 8) x = vw - w - 8;
    if (x < 8) x = 8;
    const ready = Boolean(el);
    setPos(previous => previous.x === x && previous.y === y && previous.ready === ready ? previous : { x, y, ready });
  }, []);

  // Sabitleme (pin): tıklama/klavye ile açılan kart, işaretçi ayrıldığında
  // KAPANMAZ. Dokunmatik ve klavye kullanıcısının listedeki görev düğmelerine
  // ulaşabilmesinin tek yolu budur.
  const [pinned, setPinned] = useSx(false);
  // Odak yönetimi (yalnızca `manageFocus`): klavyeyle açılışta odak karta taşınır; geri dönüşte yeniden açılmaz.
  const focusIntoCard = useRx(false);
  const suppressFocusOpen = useRx(false);

  // Açılmayı bekleyen kart da Esc ile iptal edilir; kapalı kart Esc'i tüketmez.
  const openPending = useRx(false);
  const open = () => {
    clearTimeout(closeT.current);
    if (suspended || show || (canOpen && !canOpen())) return;
    // Sabitlenmiş kart okunurken imlecin üzerinden geçtiği başka bir tetikleyici onu örtmez.
    if (manageFocus && openManagedCard?.isPinned()) return;
    clearTimeout(openT.current);
    openPending.current = true;
    openT.current = setTimeout(() => {
      openPending.current = false;
      if (manageFocus && openManagedCard?.isPinned()) return;
      if (!canOpen || canOpen()) setShow(true);
    }, 90);
  };
  const openNow = () => {
    if (suspended) return;
    clearTimeout(closeT.current);
    clearTimeout(openT.current);
    openPending.current = false;
    setShow(true);
  };
  const hoverId = useIx();
  const triggerRef = useCb(() => childIsTrigger
    ? { current: wrapRef.current?.querySelector('button, a[href], [tabindex]') }
    : wrapRef, [childIsTrigger]);
  const closeNow = useCb(({ restoreFocus = true } = {}) => {
    clearTimeout(openT.current);
    clearTimeout(closeT.current);
    openPending.current = false;
    focusIntoCard.current = false;
    const inside = manageFocus && cardRef.current?.contains(document.activeElement);
    setPinned(false);
    setShow(false);
    if (inside && !restoreFocus) {
      const surface = wrapRef.current?.closest('.widget-window, .widget, .content');
      if (surface && !surface.closest('[hidden], [inert]')) {
        const next = [...surface.querySelectorAll(FOCUSABLE_SELECTOR)].find((node) => anchorVisible(node));
        (next || surface.closest('.widget-window, .content'))?.focus({ preventScroll: true });
      }
    }
    if (inside && restoreFocus && wrapRef.current?.isConnected && !wrapRef.current.closest('[hidden], [inert]')) {
      suppressFocusOpen.current = true;
      triggerRef().current?.focus({ preventScroll: true });
      suppressFocusOpen.current = false;
    }
  }, [manageFocus, triggerRef]);
  const scheduleClose = () => {
    clearTimeout(openT.current);
    openPending.current = false;
    if (pinned) return;
    closeT.current = setTimeout(() => setShow(false), 160);
  };
  const toggle = () => {
    if (suspended) return;
    // Tetikleyicinin kendi eylemi varsa kart sabitlenmez; üzerine gelince yine açılır.
    if (onActivate) { closeNow(); onActivate(triggerRef()); return; }
    if (pinned || (canOpen && !canOpen())) { closeNow(); return; }
    setPinned(true);
    openNow();
  };

  useLx(() => {
    if (!show) {
      setPos((previous) => previous.ready ? { ...previous, ready: false } : previous);
      return undefined;
    }
    place();
    if (!manageFocus) return undefined;
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [manageFocus, show, place]);
  useEx(() => () => { clearTimeout(openT.current); clearTimeout(closeT.current); }, []);

  useEx(() => {
    if (!manageFocus || !show || !pos.ready || !focusIntoCard.current) return;
    focusIntoCard.current = false;
    // Önce etkileşimli satır/bağlantı, yoksa odaklanabilir liste, o da yoksa diyalog kökü odaklanır.
    (cardRef.current?.querySelector('.rich-tip-body :is(button:not([disabled]), a[href])')
      || cardRef.current?.querySelector('[tabindex="0"]')
      || cardRef.current)?.focus();
    // Odakla zaten açık kart Enter ile sabitlendiğinde de (yalnızca `pinned` değişir) odak karta taşınır.
  }, [manageFocus, show, pos.ready, pinned]);

  // Aynı anda tek odak yönetimli kart açıktır: yeni açılan öncekini kapatır.
  const pinnedNow = useRx(false);
  useLx(() => { pinnedNow.current = pinned; }, [pinned]);
  useLx(() => {
    if (!manageFocus || !show) return undefined;
    const card = { close: closeNow, isPinned: () => pinnedNow.current };
    openManagedCard?.close({ restoreFocus: false });
    openManagedCard = card;
    return () => { if (openManagedCard === card) openManagedCard = null; };
  }, [manageFocus, show, closeNow]);

  // Süre sonu ya da bellekten çıkarma tetikleyiciyi de silerse odak yanıt metnine döner.
  useLx(() => () => {
    const trigger = wrapRef.current;
    const active = document.activeElement;
    const fallback = focusFallbackRef?.current;
    if (fallback?.isConnected && (trigger?.contains(active) || cardRef.current?.contains(active))
      && !keyboardOwnedElsewhere(trigger?.closest('[data-focus-scope]'))) fallback.focus({ preventScroll: true });
  }, [focusFallbackRef]);

  // Kart dışındaki kaydırma (yalnızca `closeOnScroll`): kart tetikleyicisine bağlı kalır. Tetikleyici görünür alanda (pencere ve
  // kırpan kaydırma kapları içinde) kaldıkça kart yeniden konumlanır; tetikleyici görünür alandan çıkınca kart kapanır. ICE-3: odak
  // ya da dokunuşla açılan kartın tetikleyiciyi görünür alana getiren kaydırması kartı artık kendiliğinden kapatmaz.
  useEx(() => {
    if (!closeOnScroll || !show) {
      scrollCheckPending.current = false;
      return undefined;
    }
    let frame = null;
    const checkOnFrame = () => {
      if (frame !== null) return;
      scrollCheckPending.current = true;
      frame = window.requestAnimationFrame(() => {
        frame = null;
        scrollCheckPending.current = false;
        if ((!canOpen || canOpen()) && anchorVisible(wrapRef.current)) place();
        else closeNow({ restoreFocus: restoreFocusOnScroll });
      });
    };
    const onScroll = (event) => {
      if (cardRef.current && event.target instanceof Node && cardRef.current.contains(event.target)) return;
      checkOnFrame();
    };
    if (scrollCheckPending.current) checkOnFrame();
    window.addEventListener('resize', checkOnFrame);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('resize', checkOnFrame);
      window.removeEventListener('scroll', onScroll, true);
      if (frame !== null) window.cancelAnimationFrame(frame);
    };
  }, [closeOnScroll, restoreFocusOnScroll, show, closeNow, place, canOpen]);

  useLx(() => {
    if ((show || openPending.current) && (suspended || wrapRef.current?.closest('[hidden], [inert]'))) closeNow();
  });

  // Odak yönetimli kart, kendi penceresi klavyenin sahibiyken Esc'i pencere tuzağından önce işler.
  useEx(() => {
    if (!(manageFocus ? show : pinned)) return undefined;
    const depth = modalTrapDepth();
    const onKey = (event) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      if (event.key === 'Tab' && manageFocus && cardRef.current?.contains(document.activeElement)) {
        const trigger = wrapRef.current;
        if (!trigger?.isConnected || keyboardOwnedElsewhere(trigger.closest('[data-focus-scope]'))) return;
        const active = document.activeElement;
        const controls = [...cardRef.current.querySelectorAll(FOCUSABLE_SELECTOR)]
          .filter((element) => element.offsetParent !== null || element === active);
        const index = controls.indexOf(active);
        if (index < 0 && !event.shiftKey && controls.length) return;
        if (index >= 0 && index !== (event.shiftKey ? 0 : controls.length - 1)) return;
        // Portalın sonundan sonra tarayıcı tetikleyicinin ardından devam eder.
        // Geri yönde tetikleyicinin kendisi karttan önceki denetimdir.
        closeNow();
        if (event.shiftKey) event.preventDefault();
        return;
      }
      if (event.key !== 'Escape') return;
      if (manageFocus) {
        const owner = wrapRef.current?.closest('[data-focus-scope]');
        if (keyboardOwnedElsewhere(owner) || [...document.querySelectorAll('[data-hover-list-focus]')].at(-1) !== cardRef.current) return;
      } else if (modalTrapDepth() > depth) return;
      event.preventDefault();
      closeNow();
    };
    document.addEventListener('keydown', onKey, manageFocus);
    return () => document.removeEventListener('keydown', onKey, manageFocus);
  }, [manageFocus, pinned, show, closeNow]);

  useEx(() => {
    if (!pinned) return undefined;
    const onPointerDown = (event) => {
      if (wrapRef.current?.contains(event.target) || cardRef.current?.contains(event.target)) return;
      // Dış tıklama odağı tıklanan öğeye bırakır.
      closeNow({ restoreFocus: false });
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [pinned, closeNow]);

  const items = typeof sourceItems === 'function' ? (show && !suspended ? sourceItems() : []) : sourceItems;
  const card = !suspended && show && ReactDOM.createPortal(
    <div
      ref={cardRef}
      className={`rich-tip interactive${cardClass ? ` ${cardClass}` : ''}`}
      {...(cardLabel ? { role: 'dialog', 'aria-label': cardLabel } : {})}
      tabIndex={manageFocus || cardLabel ? -1 : undefined}
      data-hover-trigger={manageFocus && !childIsTrigger ? hoverId : undefined}
      data-hover-list-focus={manageFocus ? '' : undefined}
      data-modal-owner={manageFocus ? wrapRef.current?.closest('[data-focus-scope]')?.getAttribute('data-focus-scope') : undefined}
      style={{
        position: 'fixed', left: pos.x, top: pos.y,
        visibility: pos.ready ? 'visible' : 'hidden',
        ...(accent ? { '--tip-accent': accent } : {})
      }}
      onMouseEnter={() => clearTimeout(closeT.current)}
      onMouseLeave={scheduleClose}
      onFocus={() => clearTimeout(closeT.current)}
      onBlur={manageFocus ? (event) => {
        const next = event.relatedTarget;
        if (next && !cardRef.current?.contains(next) && !wrapRef.current?.contains(next)) closeNow({ restoreFocus: false });
      } : undefined}
    >
      {(title || icon) && (
        <div className="rich-tip-head">
          {icon && <span className="rich-tip-icon">{icon}</span>}
          {title && <span className="rich-tip-title">{title}</span>}
          {onViewAll && <span className="rich-tip-count">{items.length} görev</span>}
          {closable && <button type="button" className="icon-btn rich-tip-close" aria-label="Kapat" onClick={() => closeNow()}><Icons.Close size={15} aria-hidden="true" /></button>}
        </div>
      )}
      <div className="rich-tip-body" {...(scrollLabel ? { role: 'region', tabIndex: 0, 'aria-label': scrollLabel } : {})}>
        {summary}
        {!hideList && !hideListHead && (
          <div className="rt-list-head">
            <span>{listLabel} · {items.length}</span>
            {listHint && <span className="rt-list-hint">{listHint}</span>}
          </div>
        )}
        {!hideList && (
          <div className="rt-list">
            {items.length === 0
              ? <div className="rt-list-empty">{emptyText}</div>
              : (sortItems ? sortItems(items) : items).slice(0, limit).map((it, i) => renderItem(it, i, closeNow))}
          </div>
        )}
        {!hideList && onViewAll && items.length > 0 && (
          <button type="button" className="hover-list-all" onClick={() => { closeNow(); onViewAll(triggerRef(), items); }}>
            <Icons.Maximize size={13} aria-hidden="true" />
            {items.length > limit ? `${items.length} görevin tamamını aç` : 'Ayrıntılı listeyi aç'}
          </button>
        )}
        {footer && <div className="rich-tip-foot">{footer}</div>}
      </div>
    </div>,
    document.body
  );

  return (
    <>
      {/* Tetikleyici odaklanabilir ve tıklanabilirdir: eski `<span>` yalnızca
          `onMouseEnter` ile açılıyordu, dolayısıyla klavye kullanıcısı listeyi
          hiç açamıyor, dokunmatik kullanıcı ise ipucunun "Açmak için tıklayın"
          yönergesini izleyemiyordu. İçerik kendisi düğmeyse (`childIsTrigger`)
          odağı ve Enter'ı o alır; iç içe iki düğme oluşmaz. */}
      <span
        ref={wrapRef}
        id={manageFocus && !childIsTrigger ? hoverId : undefined}
        data-hover-owner={manageFocus && !childIsTrigger ? '' : undefined}
        className={wrapperClass}
        {...(childIsTrigger ? {} : { role: 'button', tabIndex: 0, 'aria-expanded': show })}
        {...(triggerLabel ? { 'aria-label': triggerLabel } : {})}
        {...(cardLabel ? { 'aria-haspopup': 'dialog' } : {})}
        // Sınıfı olan sarmalayıcının yerleşimi stil dosyasındadır.
        style={wrapperClass ? wrapperStyle : { display: 'block', ...wrapperStyle }}
        // Dokunmatik ekranda tarayıcı, dokunuştan sonra altta beliren öğeye yapay
        // bir üzerine gelme olayı gönderir; kart orada yalnızca dokunuşla açılır.
        onMouseEnter={() => { if (!window.matchMedia?.('(hover: none)').matches) open(); }}
        onMouseLeave={scheduleClose}
        onFocus={() => {
          if (suppressFocusOpen.current || (canOpen && !canOpen())) return;
          openNow();
        }}
        onBlur={(event) => {
          const next = event.relatedTarget;
          // Odak karta geçiyorsa (odak yönetimi) kart açık kalır; kart ve tetikleyici dışına geçince sabitlenmiş kart da kapanır.
          if (manageFocus) {
            if (next && (cardRef.current?.contains(next) || wrapRef.current?.contains(next))) return;
            if (next) {
              closeNow({ restoreFocus: false });
              return;
            }
          }
          scheduleClose();
        }}
        onClick={toggle}
        onKeyDown={(event) => {
          if ((!childIsTrigger || (manageFocus && !onActivate)) && (event.key === 'Enter' || event.key === ' ')) {
            if (event.defaultPrevented) return;
            event.preventDefault();
            if (event.repeat) return;
            if (manageFocus && !pinned) focusIntoCard.current = true;
            toggle();
          } else if (event.key === 'Escape' && (show || openPending.current)) {
            event.preventDefault();
            closeNow();
          }
        }}
      >
        {childIsTrigger ? React.cloneElement(children, { 'aria-expanded': show }) : children}
      </span>
      {card}
    </>
  );
}
