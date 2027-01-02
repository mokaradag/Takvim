'use client';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { DateInput } from '../../components/DateInput';
import { isOwnedDatePickerEvent } from '../../components/datePickerOwnership.js';
import { Icons } from '../../components/icons';
import { anchorVisible, measureNaturalRect, overlayViewport } from '../../components/overlayMeasurement.js';
import { clampOverlayToViewport } from '../../components/overlayPlacement.js';
import { FOCUSABLE_SELECTOR, modalTrapDepth } from '../../hooks/useModalFocusTrap.js';
import { appZoom } from '../../lib/zoom';
import { addDays, fmtISO, parseDate, today } from '../../scheduling/dates';

/** Takvimi yazılan tarihin ayına götürür. */
export function DateJumpPopover({ anchor, nextRef, calendarScrollRef, onClose, onJump }) {
  const [pos, setPos] = useState(null);
  const ref = useRef(null);
  const cancelRef = useRef(null);
  const today_ = today();
  const [val, setVal] = useState(fmtISO(today_));

  useLayoutEffect(() => {
    if (!anchor) return undefined;
    const konumlandir = () => {
      if (!anchorVisible(anchor)) {
        if (ref.current?.contains(document.activeElement) || isOwnedDatePickerEvent(ref.current, document.activeElement)) {
          const target = [nextRef.current, calendarScrollRef.current].find(anchorVisible);
          target?.focus({ preventScroll: true });
        }
        onClose();
        return;
      }
      const scale = appZoom();
      const anchorBox = anchor.getBoundingClientRect();
      const box = measureNaturalRect(ref.current);
      if (!box) return;
      const next = clampOverlayToViewport(
        { left: anchorBox.left / scale, top: anchorBox.top / scale, bottom: anchorBox.bottom / scale, width: anchorBox.width / scale },
        { width: box.width / scale, height: box.height / scale },
        overlayViewport(scale)
      );
      setPos((current) => current?.left === next.left && current?.top === next.top
        && current?.maxHeight === next.maxHeight ? current : next);
    };
    konumlandir();
    const kaydirma = (event) => {
      if (event.target instanceof Node && (ref.current?.contains(event.target) || isOwnedDatePickerEvent(ref.current, event.target))) return;
      konumlandir();
    };
    window.addEventListener('resize', konumlandir);
    window.addEventListener('scroll', kaydirma, true);
    return () => {
      window.removeEventListener('resize', konumlandir);
      window.removeEventListener('scroll', kaydirma, true);
    };
  }, [anchor, nextRef, calendarScrollRef, onClose]);
  const positioned = Boolean(pos);
  useLayoutEffect(() => {
    if (positioned) ref.current?.querySelector('input')?.focus({ preventScroll: true });
  }, [positioned]);

  useEffect(() => {
    const onDown = (event) => {
      if (!ref.current?.contains(event.target) && !anchor?.contains(event.target) && !isOwnedDatePickerEvent(ref.current, event.target)) onClose();
    };
    // Üstteki tarih seçici veya kipli pencere kendi Escape olayını işler.
    const depth = modalTrapDepth();
    const onKey = (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented || modalTrapDepth() > depth
        || isOwnedDatePickerEvent(ref.current, event.target)) return;
      event.preventDefault();
      onClose();
      anchor?.focus({ preventScroll: true });
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [anchor, onClose]);

  const sec = (date) => {
    onJump(date);
    anchor?.focus({ preventScroll: true });
  };
  const iptal = () => {
    onClose();
    anchor?.focus({ preventScroll: true });
  };

  // Panel gövdeye taşındığı (portal) için DOM sırası Takvim araç çubuğundan
  // kopuktur. Sekme sınırları araç çubuğunun mantıksal sırasına bağlanır:
  // ilk denetimden geri gidince tetikleyiciye, son denetimden ileri gidince
  // tetikleyiciden sonraki denetime geçilir; her iki durumda panel kapanır.
  const sekmeSiniri = (event) => {
    if (event.key !== 'Tab' || event.defaultPrevented || !ref.current) return;
    const icerik = [...ref.current.querySelectorAll(FOCUSABLE_SELECTOR)]
      .filter((el) => el.tabIndex >= 0 && el.getClientRects().length && getComputedStyle(el).visibility === 'visible');
    if (!icerik.length) return;
    const geri = event.shiftKey;
    if (document.activeElement !== (geri ? icerik[0] : icerik[icerik.length - 1])) return;
    event.preventDefault();
    onClose();
    const hedef = geri ? anchor : nextRef.current;
    hedef?.focus({ preventScroll: true });
    if (geri && document.activeElement !== anchor) nextRef.current?.focus({ preventScroll: true });
  };
  // Odak başka bir yolla (fare, ekran okuyucu) panelden ayrılırsa panel açık kalmaz. Rehberli tur ise
  // odağı kendi bandında tutarken paneli anlatır.
  const odakAyrildi = (event) => {
    const sonraki = event.relatedTarget;
    if (!(sonraki instanceof Node) || ref.current?.contains(sonraki) || anchor?.contains(sonraki)
      || isOwnedDatePickerEvent(ref.current, sonraki) || (sonraki instanceof Element && sonraki.closest('.tour'))) return;
    onClose();
  };

  const quick = [
    { l: 'Bugün', d: today_ },
    { l: 'Sonraki ay', d: new Date(today_.getFullYear(), today_.getMonth() + 1, 1) },
    { l: 'Sonraki çeyrek', d: addDays(today_, 90) },
    { l: 'Önceki ay', d: new Date(today_.getFullYear(), today_.getMonth() - 1, 1) }
  ];

  return createPortal(
    <div
      ref={ref}
      data-tour="acilan"
      role="dialog"
      aria-label="Bir tarihe atla"
      className="col-filter-pop calendar-jump-popover"
      style={pos ? { left: pos.left, top: pos.top, maxHeight: pos.maxHeight } : { visibility: 'hidden' }}
      onKeyDown={sekmeSiniri}
      onBlur={odakAyrildi}
    >
      <div className="col" style={{ gap: 8 }}>
        <span className="dff-label">Bir tarihe atla</span>
        <DateInput value={val} onChange={setVal} allowEmpty={false} pickerTabExitRef={cancelRef} anchorLayout={pos} />
        <div className="row" style={{ gap: 6 }}>
          <button ref={cancelRef} className="btn ghost sm" onClick={iptal}>İptal</button>
          <div style={{ flex: 1 }} />
          <button className="btn primary sm" onClick={() => {
            const invalid = ref.current?.querySelector('input:invalid');
            if (invalid) {
              invalid.reportValidity();
              invalid.focus();
              return;
            }
            sec(parseDate(val));
          }}>
            <Icons.ArrowRight size={12} /> Git
          </button>
        </div>
        <div style={{ height: 1, background: 'var(--border)', margin: '4px 0' }} />
        <span className="dff-label">Hızlı atla</span>
        <div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
          {quick.map(q => (
            <button key={q.l} className="btn ghost sm" onClick={() => sec(q.d)}>{q.l}</button>
          ))}
        </div>
      </div>
    </div>,
    document.body
  );
}
