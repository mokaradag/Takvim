'use client';
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { appZoom } from '../lib/zoom.js';
import { isOwnedDatePickerEvent } from './datePickerOwnership.js';
import { measureNaturalRect } from './overlayMeasurement.js';
import { clampOverlayToViewport } from './overlayPlacement.js';
import { keyboardOwnedElsewhere, PopoversSuspended, useModalFocusTrap } from '../hooks/useModalFocusTrap.js';

const pointRect = ({ x, y }) => ({ left: x, right: x, top: y, bottom: y, width: 0, height: 0 });

/**
 * Bir öğeye ya da imlecin bulunduğu noktaya bağlı açılır panel.
 *
 * Gövdeye taşınır, görünüm alanının içinde kalır, dışına basınca ve Escape ile
 * kapanır; odak ortak tuzakla içeride kalır ve kapanınca açan öğeye döner.
 *
 * @param {HTMLElement | {x: number, y: number}} props.anchor panelin bağlandığı öğe ya da nokta
 * @param {'start'|'end'} [props.align] panelin hangi kenarı bağlandığı öğeyle hizalanır
 * @param {boolean} [props.locked] kayıt sürerken panel kapanmaz
 */
export function AnchoredPopover({ anchor, align = 'start', role = 'dialog', label, className = '', onClose, locked = false, restoreFocusRef = null, onKeyDown, children, dismissOnSuspend = role === 'menu' }) {
  const suspended = useContext(PopoversSuspended);
  const panelRef = useRef(null);
  const contentRef = useRef(null);
  const [place, setPlace] = useState(null);
  const close = useRef(onClose);
  useLayoutEffect(() => {
    close.current = locked || suspended ? null : onClose;
    // Geçici menüler kapanır. Düzenleyiciler taslaklarını koruyarak bekler.
    if (suspended && dismissOnSuspend && !locked) onClose?.();
  }, [locked, onClose, suspended, dismissOnSuspend]);
  useModalFocusTrap({ containerRef: panelRef, initialFocusRef: panelRef, restoreFocusRef, onClose, blocked: locked, enabled: !suspended, priority: 200 });

  const measure = useCallback(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const target = !anchor || (anchor.getBoundingClientRect && !anchor.isConnected) ? restoreFocusRef?.current : anchor;
    if (!target) return;
    const zoom = appZoom();
    const source = target.getBoundingClientRect ? target.getBoundingClientRect() : pointRect(target);
    const { scrollTop, scrollLeft } = panel;
    const box = measureNaturalRect(panel);
    panel.scrollTop = scrollTop;
    panel.scrollLeft = scrollLeft;
    const width = box.width / zoom;
    setPlace(clampOverlayToViewport(
      { left: align === 'end' ? source.right / zoom - width : source.left / zoom, top: source.top / zoom, bottom: source.bottom / zoom, width: source.width / zoom },
      { width, height: box.height / zoom },
      { width: window.innerWidth / zoom, height: window.innerHeight / zoom }
    ));
  }, [anchor, align, restoreFocusRef]);

  useLayoutEffect(() => {
    if (suspended) return undefined;
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    // Kutunun yüksekliği ölçüsüyle sınırlıdır; içinde açılan bölümü ancak içerik bildirir.
    observer?.observe(contentRef.current);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [measure, suspended]);

  // Panel yerleştikten sonra ilk denetim odağı alır; görünmeyen öğe odaklanamaz.
  const placed = !suspended && Boolean(place);
  useEffect(() => {
    // Üstte açık bir pencere varsa odak ondadır; panel onu çalmaz.
    if (placed && !keyboardOwnedElsewhere(panelRef.current)) (panelRef.current?.querySelector('[data-autofocus]:not(:disabled, [aria-disabled="true"])') || panelRef.current?.querySelector(':is([role="menuitem"], input, button):not(:disabled, [aria-disabled="true"])') || panelRef.current)?.focus({ preventScroll: true });
  }, [placed]);

  useEffect(() => {
    if (suspended) return undefined;
    const outside = (event) => {
      const panel = panelRef.current;
      const target = event.target;
      if (!panel || panel.contains(target) || anchor?.contains?.(target) || isOwnedDatePickerEvent(panel, target)) return;
      const portal = target.closest?.('[data-modal-owner]');
      if (portal && portal.getAttribute('data-modal-owner') === panel.getAttribute('data-focus-scope')) return;
      close.current?.();
    };
    document.addEventListener('pointerdown', outside, true);
    return () => document.removeEventListener('pointerdown', outside, true);
  }, [anchor, suspended]);

  return createPortal(
    <div
      ref={panelRef}
      hidden={suspended}
      className={`anchored-popover ${className}`}
      role={role}
      aria-label={label}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      style={suspended ? { display: 'none' } : place
        ? { left: place.left, top: place.top, maxWidth: place.maxWidth, maxHeight: place.maxHeight }
        : { left: 0, top: 0, visibility: 'hidden' }}
    >
      <div ref={contentRef} role="presentation">{children}</div>
    </div>,
    document.body
  );
}

/** Menü klavyesi: ok tuşları, Home ve End öğeler arasında gezer; sekme menüden çıkarmaz. */
export function navigateMenu(event) {
  if (event.key === 'Tab') { event.preventDefault(); return; }
  const step = { ArrowDown: 1, ArrowUp: -1, Home: 'first', End: 'last' }[event.key];
  if (!step) return;
  event.preventDefault();
  const list = [...event.currentTarget.querySelectorAll('[role^="menuitem"]:not(:disabled, [aria-disabled="true"])')];
  const index = list.indexOf(document.activeElement);
  const next = step === 'first' || (index < 0 && step === 1) ? 0 : step === 'last' || index < 0 ? list.length - 1 : (index + step + list.length) % list.length;
  list[next]?.focus();
}

/**
 * Eylem menüsü. Ok tuşları, Home ve End öğeler arasında gezer.
 *
 * @param {({ label: string, icon?: Function, tone?: string, hint?: string, danger?: boolean, current?: boolean, disabled?: string, onSelect: () => void } | null)[]} props.items
 *   `null` ayraçtır; `disabled` neden yapılamadığını yazar ve öğeyi kapatır; `current` açık sayfadır
 * @param {string} [props.note] menünün altındaki seçilemeyen bilgi satırı
 */
export function ActionMenu({ anchor, align, label, items, note = null, dismissOnTab = false, onClose, restoreFocusRef }) {
  return (
    <AnchoredPopover anchor={anchor} align={align} role="menu" label={label} className="action-menu" onClose={onClose} restoreFocusRef={restoreFocusRef} onKeyDown={(event) => {
      if (dismissOnTab && event.key === 'Tab') {
        // Tarayıcı Tab yönünü portalın sonundan değil, menü düğmesinden sürdürür.
        event.stopPropagation();
        anchor.focus({ preventScroll: true });
        onClose();
      } else navigateMenu(event);
    }}>
      {items.map((item, index) => {
        if (!item) return <hr key={`ayrac-${index}`} role="separator" />;
        const Icon = item.icon;
        return (
          <button
            key={item.label}
            type="button"
            role="menuitem"
            tabIndex={-1}
            className={item.danger ? 'is-danger' : undefined}
            aria-disabled={item.disabled ? 'true' : undefined}
            aria-current={item.current ? 'page' : undefined}
            onClick={() => {
              if (item.disabled) return;
              onClose();
              item.onSelect();
            }}
          >
            {Icon && <Icon size={16} className={`tone-${item.tone || 'blue'}`} aria-hidden="true" />}
            <span>{item.label}{item.disabled && <small>{item.disabled}</small>}</span>
            {item.hint && <kbd>{item.hint}</kbd>}
          </button>
        );
      })}
      {note && <p className="action-menu-note" role="presentation">{note}</p>}
    </AnchoredPopover>
  );
}
