'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icons } from '../../components/icons';
import { InfoButton } from '../../components/ui-extras';
import { createEmptyOrgFilter, hasOrgSelection } from '../../domain/organization/organizationHierarchy.js';
import { modalTrapDepth } from '../../hooks/useModalFocusTrap.js';
import { useTodayKey } from '../../hooks/useTodayKey.js';
import { holidayFor } from '../../scheduling/calendars';
import { TR_MONTHS_LONG, addDays, endOfMonth, endOfWeek, fmtISO, parseDate, startOfMonth, startOfWeek } from '../../scheduling/dates';
import { usePeople, usePortfolioSchedule, useTaskActions, useTasks } from '../../state/hooks';
import { PlanViewSwitch } from '../gantt/PlanControls.jsx';
import { TaskOrganizationFilterControls } from '../tasks/TaskOrganizationFilterControls.jsx';
import { useSharedTaskOrganizationFilter } from '../tasks/TaskOrganizationFilterContext.jsx';
import { useTaskOrganizationFilter } from '../tasks/useTaskOrganizationFilter.js';
import { CalendarDayPopover } from './CalendarDayPopover.jsx';
import { CalendarGrid, dayTitle } from './CalendarGrid.jsx';
import { DateJumpPopover } from './DateJumpPopover.jsx';
import { CALENDAR_VIEWS, calendarSpans, resolveCalendarView, spansBetween } from './calendarLayout.js';

const monthOf = (value) => new Date(value.getFullYear(), value.getMonth(), 1);
const UNDATED = { termin: 'termini', plan: 'plan tarihi', renkli: 'termini' };

/**
 * Yıl seçenekleri: bugünün çevresindeki on bir yıl ve pencerenin dışındaysa
 * seçili yıl. Aradaki her yılı üretmek uzak bir ayda sayfayı kilitlerdi.
 */
function yearOptions(base, selected) {
  const years = Array.from({ length: 11 }, (_, index) => base - 5 + index);
  return years.includes(selected) ? years : [...years, selected].sort((left, right) => left - right);
}

/** Aylık takvim: terminler, plan aralıkları ya da proje renkli terminler. */
export function CalendarView({ suspended = false, t = {}, setTweak, monthRef }) {
  const view = resolveCalendarView(t.calendarView);
  const large = Boolean(t.calLarge);
  const tasks = useTasks();
  const people = usePeople();
  const schedules = usePortfolioSchedule()?.tasks;
  const { selection, setSelection } = useSharedTaskOrganizationFilter();
  const organization = useTaskOrganizationFilter(tasks, people, selection, setSelection);
  const { openTask } = useTaskActions();
  const todayKey = useTodayKey();
  const today = parseDate(todayKey);
  const [month, setMonth] = useState(() => monthRef?.current ?? monthOf(today));
  useEffect(() => { if (monthRef) monthRef.current = month; }, [month, monthRef]);
  const [day, setDay] = useState(null);
  const [jumpOpen, setJumpOpen] = useState(false);
  const jumpAnchorRef = useRef(null);
  const jumpNextRef = useRef(null);
  const scrollRef = useRef(null);
  useEffect(() => {
    if (suspended) { setDay(null); setJumpOpen(false); }
  }, [suspended]);
  const closeJump = useCallback(() => setJumpOpen(false), []);

  const weeks = useMemo(() => {
    const last = endOfWeek(endOfMonth(month));
    const list = [];
    for (let date = startOfWeek(startOfMonth(month)); date <= last; date = addDays(date, 7)) list.push(fmtISO(date));
    return list;
  }, [month]);
  const { spans, undated } = useMemo(() => calendarSpans(organization.filteredTasks, view), [organization.filteredTasks, view]);
  const visible = useMemo(() => spansBetween(spans, weeks[0], fmtISO(addDays(weeks.at(-1), 6))), [spans, weeks]);

  const restoreGrid = useRef(false);
  const go = useCallback((step) => {
    setMonth((current) => new Date(current.getFullYear(), current.getMonth() + step, 1));
  }, []);
  useEffect(() => {
    if (!restoreGrid.current) return;
    restoreGrid.current = false;
    const grid = scrollRef.current;
    (grid?.querySelector('[data-stop][tabindex="0"]') || grid)?.focus();
  }, [month]);
  useEffect(() => {
    const onKey = (event) => {
      // Bilgin sayfası açıkken takvim gizlidir; dokta odak Bilgin'deyse ok tuşları onundur. Kipli pencere açıkken arkadaki ay değişmez.
      if (suspended || day || jumpOpen || modalTrapDepth() > 0 || event.defaultPrevented || scrollRef.current?.closest?.('[hidden]')
        || event.target?.closest?.('.plan-views, .task-window, .anchored-popover, .ice-card, .rota-assistant')) return;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
      if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      restoreGrid.current = scrollRef.current?.contains(document.activeElement);
      if (restoreGrid.current) event.preventDefault();
      go(event.key === 'ArrowLeft' ? -1 : 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go, day, jumpOpen, suspended]);

  return (
    <div className="plan-page calendar-view">
      <div className="plan-toolbar calendar-toolbar">
        <div className="calendar-navigation" data-tour="takvim.gezin">
          <button type="button" className="icon-btn" onClick={() => go(-1)} aria-label="Önceki ay" title="Önceki ay (←)"><Icons.ChevronLeft size={16} /></button>
          <button type="button" className="icon-btn" onClick={() => go(1)} aria-label="Sonraki ay" title="Sonraki ay (→)"><Icons.ChevronRight size={16} /></button>
          <select className="cal-mp-select" value={month.getMonth()} onChange={(event) => setMonth(new Date(month.getFullYear(), Number(event.target.value), 1))} aria-label="Ay">
            {TR_MONTHS_LONG.map((name, index) => <option key={name} value={index}>{name}</option>)}
          </select>
          <select className="cal-mp-select" value={month.getFullYear()} onChange={(event) => setMonth(new Date(Number(event.target.value), month.getMonth(), 1))} aria-label="Yıl">
            {yearOptions(today.getFullYear(), month.getFullYear()).map((year) => <option key={year} value={year}>{year}</option>)}
          </select>
          <button ref={jumpAnchorRef} type="button" data-tour="takvim.git" className="btn sm" onClick={() => setJumpOpen((open) => !open)} aria-haspopup="dialog" aria-expanded={jumpOpen}>
            <Icons.Calendar size={14} className="tone-blue" aria-hidden="true" /> Tarihe git
          </button>
          <button ref={jumpNextRef} type="button" className="btn sm" onClick={() => setMonth(monthOf(today))}>Bugün</button>
          {!suspended && jumpOpen && <DateJumpPopover anchor={jumpAnchorRef.current} nextRef={jumpNextRef} calendarScrollRef={scrollRef} onClose={closeJump} onJump={(date) => { setMonth(monthOf(date)); setJumpOpen(false); }} />}
        </div>
        <TaskOrganizationFilterControls compact organization={organization} />
        {hasOrgSelection(organization.selection) && (
          <span className="plan-count">
            <span role="status">{organization.filteredTasks.length} / {tasks.length} görev</span>
            <button type="button" className="icon-btn" aria-label="Filtreleri temizle" title="Filtreleri temizle" onClick={() => setSelection(createEmptyOrgFilter())}><Icons.Close size={13} aria-hidden="true" /></button>
          </span>
        )}
        {undated > 0 && <span className="calendar-undated">{undated} görevin {UNDATED[view]} yok</span>}
        <span className="plan-toolbar-gap" />
        <PlanViewSwitch views={CALENDAR_VIEWS} view={view} onViewChange={(value) => setTweak?.('calendarView', value)} label="Takvim düzeni" />
        <button type="button" className="icon-btn" data-tour="takvim.buyut" aria-pressed={large} aria-label="Büyük gün kutuları" title="Büyük gün kutuları" onClick={() => setTweak?.('calLarge', !large)}>{large ? <Icons.Minimize size={15} className="tone-blue" /> : <Icons.Maximize size={15} className="tone-blue" />}</button>
        <InfoButton title="Takvim">
          <p><strong>Termin</strong> ve <strong>Renkli</strong> görevi hedef bitiş gününde gösterir; hedef bitişi yoksa planlanan bitiş kullanılır. <strong>Plan</strong>, işi planlanan başlangıcından bitişine kadar uzatır.</p>
          <p>Güne basınca o günün bütün işleri açılır. Sol ve sağ oklar ayı, yukarı ve aşağı oklar işi değiştirir.</p>
        </InfoButton>
      </div>
      <div className="calendar-scroll" ref={scrollRef} tabIndex={-1} role="region" aria-label="Takvim ızgarası">
        <CalendarGrid month={month.getMonth()} weeks={weeks} spans={visible} view={view} large={large} schedules={schedules} todayKey={todayKey} onOpenTask={openTask} onOpenDay={(key, anchor) => setDay({ key, anchor })} />
      </div>
      {day && (
        <CalendarDayPopover
          day={day.key} title={dayTitle(parseDate(day.key))} note={holidayFor(day.key)?.name} anchor={day.anchor} view={view} todayKey={todayKey}
          spans={visible.filter((span) => span.start <= day.key && day.key <= span.finish)} onOpenTask={openTask} onClose={() => setDay((current) => current === day ? null : current)}
        />
      )}
    </div>
  );
}
