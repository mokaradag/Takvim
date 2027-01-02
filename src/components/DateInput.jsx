'use client';
import { useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { getAppDateDisplayFormat } from '../scheduling/dates';
import { appZoom } from '../lib/zoom';
import { dateInputHint, formatEditableDate, maskDateDraft, parseDisplayDate } from './dateInputFormat.js';
import {
  TURKISH_CALENDAR_WEEKDAYS,
  buildCalendarMonth,
  calendarMonthHasSelectableDate,
  calendarMonthLabel,
  dateLimitMessage,
  isDateWithinLimits,
  resolveCalendarMonth,
  shiftCalendarMonth,
  todayIso
} from './datePickerCalendar.js';
import { Icons } from './icons';
import { FOCUSABLE_SELECTOR, PopoversSuspended } from '../hooks/useModalFocusTrap.js';
import { overlayViewport } from './overlayMeasurement.js';
import { computePopoverPlacement } from './searchableSelectPlacement.js';

/**
 * Tarih kutusu — uygulama genelindeki BİÇİM TERCİHİNE uyar.
 *
 * Biçimlendirme, okuma ve maskeleme kuralları `dateInputFormat.js` içindedir;
 * bu bileşen yalnızca taslak durumunu, doğrulamayı ve takvim düğmesini taşır.
 * Ayar "her ekrandaki tarih" derken düzenlenebilir alanlar `gg/aa/yyyy`
 * biçiminde donup kalıyordu.
 */
export function DateInput({
  value,
  onChange,
  allowEmpty = true,
  className = 'input',
  style,
  disabled = false,
  autoFocus = false,
  placeholder,
  ariaLabel,
  title,
  minDate = '',
  maxDate = '',
  pickerTabExitRef,
  anchorLayout
}) {
  const dateFormat = getAppDateDisplayFormat();
  const ownerId = useId();
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const inputRef = useRef(null);
  const panelRef = useRef(null);
  const [draft, setDraft] = useState(() => formatEditableDate(value));
  const [validationMessage, setValidationMessage] = useState('');
  const suspended = useContext(PopoversSuspended);
  const [open, setOpen] = useState(false);
  const [placement, setPlacement] = useState(null);
  const [month, setMonth] = useState(() => resolveCalendarMonth(value, { minDate, maxDate }));
  const hint = dateInputHint(dateFormat);
  const iso = parseDisplayDate(draft);
  const draftError = draft.trim()
    ? (iso ? dateLimitMessage(iso, { minDate, maxDate, formatDate: formatEditableDate }) : `Tarihi ${hint} biçiminde girin.`)
    : '';
  // Üst süzgeç, reddedilmiş taslak yerine eski değeri uygulamamalıdır.
  useLayoutEffect(() => {
    inputRef.current?.setCustomValidity(draftError);
  }, [draftError]);
  const calendarDays = useMemo(() => buildCalendarMonth(month), [month]);
  const previousMonth = shiftCalendarMonth(month, -1);
  const nextMonth = shiftCalendarMonth(month, 1);
  const currentDay = todayIso();

  // Biçim tercihi de bağımlılıktır: değer aynı kalırken tercih değiştiğinde
  // taslak eski biçimde donup kalıyordu.
  useEffect(() => {
    setDraft(formatEditableDate(value));
    setValidationMessage('');
  }, [value, dateFormat]);

  useEffect(() => {
    if (disabled || suspended) setOpen(false);
  }, [disabled, suspended]);

  // Odak panel açıldığında YAZILIMLA içeri taşınır.
  //
  // `tabIndex={-1}` paneli sekme sırasına ALMAZ; yalnızca yazılımla
  // odaklanabilir kılar. Odak girdide kaldığı sürece takvimin Escape
  // işleyicisi hiç çalışmıyor, panel içindeki Escape ulaşılamıyor ve gün
  // düğmeleri — panel `document.body`'ye taşındığı için — belge sekme sırasının
  // en sonunda kalıyordu.
  //
  // Odak AÇILIŞ BAŞINA BİR KEZ alınır. Etki `placement` bağımlılığını taşır
  // (panel ölçülmeden odaklanamaz), ama `placement` her yakalanan kaydırma ve
  // yeniden boyutlandırmada YENİDEN hesaplanır: koşulsuz odaklama, açık
  // seçicide sayfa kaydırıldığında odağı seçili gün düğmesinden çalıp panel
  // kabına geri sıçratıyor ve klavye gezinmesini kesiyordu.
  const panelFocusedRef = useRef(false);
  useEffect(() => {
    if (!open) {
      panelFocusedRef.current = false;
      return;
    }
    if (!placement || panelFocusedRef.current) return;
    panelFocusedRef.current = true;
    panelRef.current?.focus();
  }, [open, placement]);

  const measure = useCallback(() => {
    if (!rootRef.current || typeof window === 'undefined') return;
    const scale = appZoom();
    const rect = rootRef.current.getBoundingClientRect();
    setPlacement(computePopoverPlacement(
      {
        top: rect.top / scale,
        bottom: rect.bottom / scale,
        left: rect.left / scale,
        width: rect.width / scale
      },
      overlayViewport(scale)
    ));
  }, []);

  // Üst panel yer değiştirdiğinde yeni çapa, DOM güncellendikten sonra ölçülür.
  useLayoutEffect(() => {
    if (open) measure();
  }, [open, measure, anchorLayout]);

  useLayoutEffect(() => {
    if (!open) return undefined;
    const onViewportChange = () => measure();
    window.addEventListener('scroll', onViewportChange, true);
    window.addEventListener('resize', onViewportChange);
    return () => {
      window.removeEventListener('scroll', onViewportChange, true);
      window.removeEventListener('resize', onViewportChange);
    };
  }, [open, measure]);

  useEffect(() => {
    if (!open) return undefined;
    const closeOnOutsideClick = (event) => {
      if (rootRef.current?.contains(event.target) || panelRef.current?.contains(event.target)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', closeOnOutsideClick);
    return () => document.removeEventListener('mousedown', closeOnOutsideClick);
  }, [open]);

  const commit = () => {
    if (!draft.trim()) {
      setValidationMessage('');
      if (!value) {
        setDraft('');
        return;
      }
      if (!allowEmpty) setDraft(formatEditableDate(value));
      else onChange?.('');
      return;
    }

    if (draftError) {
      setValidationMessage(draftError);
      return;
    }

    setValidationMessage('');
    setDraft(formatEditableDate(iso));
    setMonth(resolveCalendarMonth(iso, { minDate, maxDate }));
    onChange?.(iso);
  };

  const togglePicker = () => {
    if (disabled || suspended) return;
    setMonth(resolveCalendarMonth(value, { minDate, maxDate }));
    setOpen((current) => !current);
  };

  const selectDate = (next) => {
    if (!isDateWithinLimits(next, { minDate, maxDate })) return;
    setValidationMessage('');
    setDraft(formatEditableDate(next));
    setOpen(false);
    onChange?.(next);
    inputRef.current?.focus();
  };

  const clearDate = () => {
    if (!allowEmpty) return;
    setValidationMessage('');
    setDraft('');
    setOpen(false);
    if (value) onChange?.('');
    inputRef.current?.focus();
  };

  const modalOwner = rootRef.current?.closest('[data-focus-scope], [data-modal-owner]');
  const picker = !suspended && open && placement && typeof document !== 'undefined' ? createPortal(
    <div
      ref={panelRef}
      data-date-input-owner={ownerId}
      data-modal-owner={modalOwner?.getAttribute('data-focus-scope') || modalOwner?.getAttribute('data-modal-owner')}
      className="date-picker-panel"
      role="dialog"
      aria-label="Tarih seçici"
      // Panel ODAK ALABİLİR: portala taşındığı için DOM sekme sırasında girdiden
      // sonra değil, sayfanın en sonunda yer alır; odak hiç içeri girmediğinde
      // kapsayıcıdaki Escape işleyicisi çalışmıyor ve gün düğmelerine klavyeyle
      // erişilemiyordu.
      tabIndex={-1}
      onKeyDown={pickerTabExitRef ? (event) => {
        if (event.key !== 'Tab' || event.defaultPrevented) return;
        const panel = event.currentTarget;
        const controls = [...panel.querySelectorAll(FOCUSABLE_SELECTOR)]
          .filter((el) => el.tabIndex >= 0 && el.getClientRects().length && getComputedStyle(el).visibility === 'visible');
        const focused = panel.ownerDocument.activeElement;
        const atBoundary = event.shiftKey ? focused === panel || focused === controls[0]
          : focused === controls.at(-1) || controls.length === 0;
        if (!atBoundary) return;
        const next = event.shiftKey ? triggerRef.current : pickerTabExitRef.current;
        if (!next) return;
        event.preventDefault();
        setOpen(false);
        // Kaydırılan üst panelde hedef denetim kırpılmış olabilir; odak onu görünür kılmalı.
        next.focus();
      } : undefined}
      // `preventDefault` yalnızca panelin BOŞ alanı için gerekir (girdinin odağı
      // korunsun). Düğmelerde engellenmesi, tıklanan günün odağı almasını da
      // engelliyordu.
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) event.preventDefault();
      }}
      style={{
        position: 'fixed',
        left: placement.left,
        width: placement.width,
        maxHeight: placement.panelMaxHeight,
        overflowY: placement.scrollPanel ? 'auto' : undefined,
        ...(placement.openUp ? { bottom: placement.bottom } : { top: placement.top })
      }}
    >
      <div className="date-picker-head">
        <button
          type="button"
          className="icon-btn"
          aria-label="Önceki ay"
          disabled={!calendarMonthHasSelectableDate(previousMonth, { minDate, maxDate })}
          onClick={() => setMonth(previousMonth)}
        >
          <Icons.ChevronLeft size={15} />
        </button>
        <strong>{calendarMonthLabel(month)}</strong>
        <button
          type="button"
          className="icon-btn"
          aria-label="Sonraki ay"
          disabled={!calendarMonthHasSelectableDate(nextMonth, { minDate, maxDate })}
          onClick={() => setMonth(nextMonth)}
        >
          <Icons.ChevronRight size={15} />
        </button>
      </div>
      <div className="date-picker-weekdays" aria-hidden="true">
        {TURKISH_CALENDAR_WEEKDAYS.map((weekday) => <span key={weekday}>{weekday}</span>)}
      </div>
      <div className="date-picker-grid">
        {calendarDays.map((day) => {
          const unavailable = !isDateWithinLimits(day.iso, { minDate, maxDate });
          return (
            <button
              key={day.iso}
              type="button"
              className={`${day.inCurrentMonth ? '' : 'other-month'}${day.iso === value ? ' selected' : ''}${day.iso === currentDay ? ' today' : ''}`.trim()}
              disabled={unavailable}
              aria-label={day.label}
              aria-pressed={day.iso === value}
              onClick={() => selectDate(day.iso)}
            >
              {day.day}
            </button>
          );
        })}
      </div>
      <div className="date-picker-foot">
        <button type="button" className="btn ghost sm" disabled={!isDateWithinLimits(currentDay, { minDate, maxDate })} onClick={() => selectDate(currentDay)}>
          Bugün
        </button>
        {allowEmpty && <button type="button" className="btn ghost sm" onClick={clearDate}><Icons.Close size={13} aria-hidden="true" /> Temizle</button>}
      </div>
    </div>,
    document.body
  ) : null;

  return (
    <div
      ref={rootRef}
      id={ownerId}
      data-date-picker-open={open ? '' : undefined}
      className={`date-input-shell${validationMessage ? ' invalid' : ''}`}
      style={style}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !open) return;
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        inputRef.current?.focus();
      }}
    >
      <input
        ref={inputRef}
        type="text"
        inputMode={dateFormat === 'dd/mm/yyyy' ? 'numeric' : 'text'}
        className={className}
        value={draft}
        disabled={disabled}
        autoFocus={autoFocus}
        placeholder={placeholder || hint}
        aria-label={ariaLabel}
        aria-invalid={validationMessage ? true : undefined}
        data-uncommitted={draft !== formatEditableDate(value) ? '' : undefined}
        title={validationMessage || title}
        onInvalid={(event) => {
          event.preventDefault();
          setValidationMessage(event.currentTarget.validationMessage);
        }}
        onChange={(event) => {
          setValidationMessage('');
          setDraft(maskDateDraft(event.target.value));
        }}
        // Odak SEÇİCİNİN İÇİNE geçtiğinde taslak işlenmez. Panel açılışta odağı
        // alır ve gün düğmesine basmak da odağı girdiden alır; koşulsuz `commit`
        // bu yüzden önce taslaktaki tarihi, hemen ardından `selectDate` seçilen
        // günü yazıyordu. İki `onChange` arka arkaya gittiği için ARADAKİ tarih
        // kalıcılaşabiliyordu.
        onBlur={(event) => {
          if (panelRef.current?.contains(event.relatedTarget)) return;
          commit();
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            commit();
          } else if (event.key === 'ArrowDown' && event.altKey) {
            event.preventDefault();
            togglePicker();
          }
        }}
      />
      <button
        ref={triggerRef}
        type="button"
        className="date-input-button"
        onMouseDown={(event) => event.preventDefault()}
        onClick={togglePicker}
        disabled={disabled}
        aria-label="Takvimden tarih seç"
        aria-haspopup="dialog"
        aria-expanded={Boolean(picker)}
      >
        <Icons.Calendar size={13} />
      </button>
      {validationMessage && <span className="date-input-error" role="alert">{validationMessage}</span>}
      {picker}
    </div>
  );
}

export { formatEditableDate, parseDisplayDate };
