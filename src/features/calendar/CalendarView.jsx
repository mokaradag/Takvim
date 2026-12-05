'use client';
import { useState, useMemo, useEffect, useLayoutEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { DateInput } from '../../components/DateInput';
import { clampOverlayToViewport } from '../../components/overlayPlacement.js';
import { anchorVisible, measureNaturalRect } from '../../components/overlayMeasurement.js';
import { isOwnedDatePickerEvent } from '../../components/datePickerOwnership.js';
import { Icons } from '../../components/icons';
import { TR_MONTHS_LONG, TR_DAYS, parseDate, fmtISO, fmt, addDays, startOfMonth, endOfMonth, startOfWeek, endOfWeek, isSameDay, isWeekend, today, eachDay } from '../../scheduling/dates';
import { DEFAULT_CALENDAR, holidayFor } from '../../scheduling/calendars';
import { projectColorVar } from '../../lib/colors';
import { AvatarStack, StatusPill } from '../../components/ui';
import { TaskKeyword } from '../../components/TaskKeyword';
import { Tooltip, InfoButton } from '../../components/ui-extras';
import { appZoom } from '../../lib/zoom';
import { FOCUSABLE_SELECTOR, modalTrapDepth, useModalFocusTrap } from '../../hooks/useModalFocusTrap.js';
import { usePeople, useTasks, useTaskActions } from '../../state/hooks';
import { bucketCalendarTasks, taskCalendarDate } from './calendarTaskBucketing.js';
import { TaskOrganizationFilterControls } from '../tasks/TaskOrganizationFilterControls.jsx';
import { useSharedTaskOrganizationFilter } from '../tasks/TaskOrganizationFilterContext.jsx';
import { useTaskOrganizationFilter } from '../tasks/useTaskOrganizationFilter.js';
import { createEmptyOrgFilter, hasOrgSelection } from '../../domain/organization/organizationHierarchy.js';

/* Takvim görünümü.*/
export function CalendarView({
  t,
  setTweak,
  leadingControls = null,
  month: controlledMonth = null,
  onMonthChange = null,
  panelId = null,
  panelLabelledBy = null
}) {
  const tasks = useTasks();
  const people = usePeople();
  const { selection, setSelection } = useSharedTaskOrganizationFilter();
  const organization = useTaskOrganizationFilter(tasks, people, selection, setSelection);
  const { openTask: onOpenTask } = useTaskActions();
  const today_ = today();
  const calLarge = !!(t && t.calLarge);
  const [localMonth, setLocalMonth] = useState(new Date(today_.getFullYear(), today_.getMonth(), 1));
  const month = controlledMonth ?? localMonth;
  const setMonth = (nextMonth) => {
    const next = typeof nextMonth === 'function' ? nextMonth(month) : nextMonth;
    if (controlledMonth == null) setLocalMonth(next);
    onMonthChange?.(next);
  };
  const [dayOpen, setDayOpen] = useState(null); // ISO tarih metni.
  const [jumpOpen, setJumpOpen] = useState(false);
  const jumpAnchorRef = useRef(null);
  const jumpNextRef = useRef(null);
  const calendarScrollRef = useRef(null);
  const closeJump = useCallback(() => setJumpOpen(false), []);

  const days = useMemo(() => {
    const start = startOfWeek(startOfMonth(month));
    const end = endOfWeek(endOfMonth(month));
    return eachDay(start, end);
  }, [month]);

  const eventsByDay = useMemo(() => {
    return bucketCalendarTasks(organization.filteredTasks);
  }, [organization.filteredTasks]);

  const goPrev = () => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1));
  const goNext = () => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1));
  const goToday = () => setMonth(new Date(today_.getFullYear(), today_.getMonth(), 1));

  useEffect(() => {
    const onKey = (e) => {
      if (dayOpen || jumpOpen || e.defaultPrevented) return;
      if (document.activeElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) return;
      if (e.key === 'ArrowLeft') goPrev();
      else if (e.key === 'ArrowRight') goNext();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [month, dayOpen, jumpOpen]);

  return (
    <div
      id={panelId || undefined}
      className="calendar-view"
      role={panelId ? 'tabpanel' : undefined}
      aria-labelledby={panelLabelledBy || undefined}
    >
      <div className="calendar-toolbar">
        <div className="calendar-toolbar-main">
          {leadingControls}
          <div className="calendar-navigation">
          <button className="icon-btn" onClick={goPrev} title="Önceki ay (←)"><Icons.ChevronLeft size={16} /></button>
          <button className="icon-btn" onClick={goNext} title="Sonraki ay (→)"><Icons.ChevronRight size={16} /></button>
          <div className="cal-month-picker">
            <select
              className="cal-mp-select"
              value={month.getMonth()}
              onChange={(e) => setMonth(new Date(month.getFullYear(), parseInt(e.target.value), 1))}
              aria-label="Ay"
            >
              {TR_MONTHS_LONG.map((m, i) => <option key={i} value={i}>{m}</option>)}
            </select>
            <select
              className="cal-mp-select"
              value={month.getFullYear()}
              onChange={(e) => setMonth(new Date(parseInt(e.target.value), month.getMonth(), 1))}
              aria-label="Yıl"
            >
              {/* Seçenek aralığı `month` değerini de KAPSAR. Sabit ±5 yıllık
                  pencere, ok tuşlarıyla ya da denetimli bir `month` prop'uyla
                  aşılabiliyor; hiçbir seçenek değere uymadığında tarayıcı ilk
                  seçeneği gösteriyor ve ızgara doğru ayı çizerken açılır kutu
                  yanlış yılı bildiriyordu. */}
              {/* Pencere SINIRLI kalır: aradaki her yıl için seçenek üretmek,
                  uzak ama geçerli bir `month` değerinde yüz binlerce DOM
                  düğümü oluşturup görünümü kilitlerdi. Pencere dışındaki
                  seçili yıl TEK bir ek seçenek olarak katılır. */}
              {(() => {
                const base = today_.getFullYear();
                const years = Array.from({ length: 11 }, (_, i) => base - 5 + i);
                const selected = month.getFullYear();
                if (!years.includes(selected)) years.push(selected);
                years.sort((a, b) => a - b);
                return years.map(y => <option key={y} value={y}>{y}</option>);
              })()}
            </select>
          </div>
          <button ref={jumpAnchorRef} className="btn sm" onClick={() => setJumpOpen(o => !o)} aria-haspopup="dialog" aria-expanded={jumpOpen} title="Tarihe git">
            <Icons.Calendar size={13} /> Tarihe git
          </button>
          <button ref={jumpNextRef} className="btn sm" onClick={goToday}>Bugün</button>
          {jumpOpen && (
            <DateJumpPopover anchor={jumpAnchorRef.current} nextRef={jumpNextRef} calendarScrollRef={calendarScrollRef} onClose={closeJump} onJump={(d) => { setMonth(new Date(d.getFullYear(), d.getMonth(), 1)); setJumpOpen(false); }} />
          )}
          </div>
        </div>
        <div className="calendar-organization-toolbar">
          <TaskOrganizationFilterControls organization={organization} />
          {hasOrgSelection(organization.selection) && (
            <button className="btn ghost sm" onClick={() => setSelection(createEmptyOrgFilter())}>
              <Icons.Close size={12} /> Filtreleri temizle
            </button>
          )}
          <span className="muted tabular">{organization.filteredTasks.length} / {tasks.length} görev</span>
        </div>
        <div className="calendar-toolbar-end">
          <div className="seg" title="Gün kutusu boyutu">
            <button aria-pressed={!calLarge} className={!calLarge ? 'active' : ''} onClick={() => setTweak && setTweak('calLarge', false)}>Normal</button>
            <button aria-pressed={calLarge} className={calLarge ? 'active' : ''} onClick={() => setTweak && setTweak('calLarge', true)}>Büyük</button>
          </div>
          <span className="muted tabular" style={{ fontSize: 12.5 }}>
            <Icons.Gift size={11} style={{ verticalAlign: 'middle', marginRight: 4, color: 'var(--status-overdue-ink)' }} />
            {DEFAULT_CALENDAR.holidays.filter((holiday) => {
              const holidayDate = parseDate(holiday.date);
              return holidayDate.getFullYear() === month.getFullYear()
                && holidayDate.getMonth() === month.getMonth();
            }).length} resmi tatil
          </span>
          <InfoButton title="Takvim görünümü" icon={<Icons.Calendar size={12} />} corner accent="var(--accent)">
            <p>Aylık takvim bir termin görünümüdür. Her görev yalnızca hedef bitiş gününde görünür; hedef bitişi olmayan eski görevlerde planlanan bitiş kullanılır.</p>
            <p>Görev süresini günlere yayılmış görmek için Gantt görünümünü kullanın.</p>
            <div className="rt-sep" />
            <div className="rt-row"><Icons.Calendar size={12} className="rt-ico" /><span><strong>Hafta sonu:</strong> mavi-gri dolgu</span></div>
            <div className="rt-row"><Icons.Gift size={12} className="rt-ico" /><span><strong>Resmi tatil:</strong> kırmızı dolgu</span></div>
            <div className="rt-row"><Icons.Target size={12} className="rt-ico" /><span><strong>Bugün:</strong> renkli daire</span></div>
            <div className="rt-sep" />
            <div className="rt-row"><span className="rt-label">Tıklama</span><span className="rt-val">Günü genişlet</span></div>
            <div className="rt-row"><span className="rt-label">Ok tuşları</span><span className="rt-val">Ay değiştir</span></div>
          </InfoButton>
        </div>
      </div>


      <div className="calendar-scroll" ref={calendarScrollRef} tabIndex={-1} role="region" aria-label="Takvim ızgarası">
        <div className={`cal anim-in${calLarge ? ' cal-lg' : ''}`}>
          <div className="cal-head">
            {TR_DAYS.map(d => <div className="dow" key={d}>{d}</div>)}
          </div>
          <div className="cal-body">
            {days.map(d => {
            const inMonth = d.getMonth() === month.getMonth();
            const isToday_ = isSameDay(d, today_);
            const k = fmtISO(d);
            const events = eventsByDay[k] || [];
            const visible = events.slice(0, calLarge ? 6 : 3);
            const extra = events.length - visible.length;
            const hol = holidayFor(d);
            const weekend = isWeekend(d);
            return (
              <div
                key={k}
                className={`cal-cell${inMonth ? '' : ' other'}${isToday_ ? ' today' : ''}${weekend ? ' weekend' : ''}${hol ? ' holiday' : ''}`}
                onClick={(e) => {
                  if (e.target.closest('.cal-event') || e.target.closest('.info-btn') || e.target.closest('.rich-tip')) return;
                  if (events.length > 0) setDayOpen(k);
                }}
                style={{ cursor: events.length > 0 ? 'pointer' : 'default' }}
              >
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <div className="dnum">{d.getDate()}</div>
                  {hol && inMonth && (
                    <Tooltip
                      title={hol.name}
                      icon={<Icons.Gift size={12} />}
                      content={<div className="rt-row"><span className="rt-label">Resmi tatil</span><span className="rt-val">{hol.short}</span></div>}
                    >
                      <span style={{ fontSize: 9.5, padding: '1px 5px', background: 'color-mix(in oklab, var(--status-overdue) 15%, transparent)', color: 'var(--status-overdue-ink)', borderRadius: 3, fontWeight: 700 }}>{hol.short}</span>
                    </Tooltip>
                  )}
                </div>
                <div className="events">
                  {visible.map(t => (
                    <Tooltip
                      key={t.id}
                      title={t.task}
                      icon={<span style={{ width: 10, height: 8, borderRadius: 2, background: projectColorVar(t.proje), display: 'inline-block' }} />}
                      content={
                        <>
                          <div className="rt-row"><span className="rt-label">Proje</span><span className="rt-val">{t.proje}</span></div>
                          <div className="rt-row"><span className="rt-label">Etiket</span><span className="rt-val">{t.keyword}</span></div>
                          <div className="rt-row"><span className="rt-label">Sorumlu</span><span className="rt-val">{t.sorumlu.join(', ')}</span></div>
                          <div className="rt-row"><span className="rt-label">Termin</span><span className="rt-val">{fmt(taskCalendarDate(t))}</span></div>
                          <div className="rt-sep" />
                          <div className="rt-row"><span className="rt-label">Durum</span><span className="rt-val"><StatusPill task={t} size={10.5} /></span></div>
                        </>
                      }
                    >
                      <div className="cal-event"
                        style={{ '--ev-color': projectColorVar(t.proje) }}
                        onClick={(e) => { e.stopPropagation(); onOpenTask(t); }}
                      >
                        {t.keyword} · {t.task}
                      </div>
                    </Tooltip>
                  ))}
                  {extra > 0 && (
                    <button
                      style={{
                        fontSize: 10.5, color: 'var(--accent-ink)', padding: '2px 6px', textAlign: 'left',
                        background: 'transparent', border: 0, cursor: 'pointer', fontWeight: 600, borderRadius: 4
                      }}
                      onClick={(e) => { e.stopPropagation(); setDayOpen(k); }}
                      onMouseEnter={(e) => e.currentTarget.style.background = 'var(--accent-soft)'}
                      onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}
                    >
                      +{extra} daha…
                    </button>
                  )}
                </div>
              </div>
            );
            })}
          </div>
        </div>
      </div>

      {dayOpen && (
        <DayExpandModal
          iso={dayOpen}
          events={eventsByDay[dayOpen] || []}
          onClose={() => setDayOpen(null)}
          onOpenTask={(t) => { onOpenTask(t); setDayOpen(null); }}
        />
      )}
    </div>
  );
}

function DayExpandModal({ iso, events, onClose, onOpenTask }) {
  const d = parseDate(iso);
  const hol = holidayFor(d);
  const isWeekend_ = isWeekend(d);

  const dialogRef = useRef(null);
  const closeRef = useRef(null);
  useModalFocusTrap({ containerRef: dialogRef, initialFocusRef: closeRef, onClose });

  const byProj = useMemo(() => {
    const m = {};
    events.forEach(e => { m[e.proje] = m[e.proje] || []; m[e.proje].push(e); });
    return Object.entries(m).sort((a, b) => a[0].localeCompare(b[0], 'tr'));
  }, [events]);

  return (
    <div className="day-expand-backdrop" onClick={onClose}>
      <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Günün görevleri" className="day-expand-panel" onClick={(e) => e.stopPropagation()}>
        <div className="day-expand-head">
          <div className="day-num">{d.getDate()}</div>
          <div className="col" style={{ flex: 1, gap: 2 }}>
            <div style={{ fontSize: 15, fontWeight: 600, letterSpacing: '-0.015em' }}>
              {fmt(d, 'MMM yyyy')} · {TR_DAYS[(d.getDay() + 6) % 7]}
            </div>
            <div className="muted" style={{ fontSize: 12.5 }}>
              {events.length} aktif görev{isWeekend_ ? ' · Hafta sonu' : ''}{hol ? ` · ${hol.name}` : ''}
            </div>
          </div>
          <button ref={closeRef} aria-label="Kapat" className="icon-btn" onClick={onClose}><Icons.Close size={15} /></button>
        </div>
        <div className="day-expand-list">
          {byProj.length === 0 && <div className="empty" style={{ padding: 32 }}>Bu gün için görev yok.</div>}
          {byProj.map(([proj, list]) => (
            <div key={proj} className="col" style={{ gap: 2, marginBottom: 6 }}>
              <div style={{ padding: '6px 10px 4px', fontSize: 10.5, fontWeight: 700, letterSpacing: '0.01em', color: 'var(--text-dim)', display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ width: 8, height: 8, borderRadius: 2, background: projectColorVar(proj) }} />
                {proj} · {list.length}
              </div>
              {list.map(t => (
                <button key={t.id} className="day-event-row" onClick={() => onOpenTask(t)}>
                  <span className="de-bar" style={{ background: projectColorVar(t.proje) }} />
                  <div className="col" style={{ gap: 3, flex: 1, minWidth: 0, alignItems: 'flex-start' }}>
                    <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--text)' }}>{t.task}</div>
                    <div className="row" style={{ gap: 6 }}>
                      <TaskKeyword task={t} />
                      <StatusPill task={t} size={10.5} />
                    </div>
                  </div>
                  <div className="col" style={{ alignItems: 'flex-end', gap: 4 }}>
                    <AvatarStack names={t.sorumlu} personIds={t.assigneeIds} people={t.assigneeAvatarIdentities} max={2} size="sm" />
                    <span className="muted tabular" style={{ fontSize: 10.5 }}>Termin · {fmt(taskCalendarDate(t))}</span>
                  </div>
                </button>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function DateJumpPopover({ anchor, nextRef, calendarScrollRef, onClose, onJump }) {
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
        { width: window.innerWidth / scale, height: window.innerHeight / scale }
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
  // Odak başka bir yolla (fare, ekran okuyucu) panelden ayrılırsa panel açık kalmaz.
  const odakAyrildi = (event) => {
    const sonraki = event.relatedTarget;
    if (!(sonraki instanceof Node) || ref.current?.contains(sonraki) || anchor?.contains(sonraki)
      || isOwnedDatePickerEvent(ref.current, sonraki)) return;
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
