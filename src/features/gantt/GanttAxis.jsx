import { memo } from 'react';
import { Tooltip } from '../../components/ui-extras';
import { holidayFor } from '../../scheduling/calendars';
import { TR_MONTHS, TR_MONTHS_LONG, isWeekend } from '../../scheduling/dates';
import { isLongScale } from './ganttZooms.js';

/** Günlerin yerine yılların ve ayların yazıldığı en uzak ölçek. */
const isYearScale = (zoom) => zoom < 5;
const cell = (from, to, zoom) => ({ left: from * zoom, width: (to - from) * zoom });

/** Görünen günleri ay ya da yıl dilimlerine ayırır; dilim bütün boyuyla döner. */
function spans(days, [first, last], sameSpan) {
  const list = [];
  let from = first;
  while (from > 0 && first < days.length && sameSpan(days[from - 1], days[first])) from -= 1;
  while (from < last) {
    let to = from + 1;
    while (to < days.length && sameSpan(days[to], days[from])) to += 1;
    list.push({ from, to, date: days[from] });
    from = to;
  }
  return list;
}

const sameYear = (left, right) => left.getFullYear() === right.getFullYear();
const sameMonth = (left, right) => sameYear(left, right) && left.getMonth() === right.getMonth();

function DayNumbers({ days, range: [first, last], zoom, todayIndex }) {
  return days.slice(first, last).map((date, offset) => {
    const index = first + offset;
    const holiday = holidayFor(date);
    const className = `gantt-day${index === todayIndex ? ' is-today' : ''}${isWeekend(date) ? ' is-weekend' : ''}${holiday ? ' is-holiday' : ''}`;
    const day = <span key={index} className={className} style={{ left: index * zoom, width: zoom }}><i>{date.getDate()}</i></span>;
    return holiday
      ? <Tooltip key={index} asChild title={holiday.name} content={<div className="rt-row"><span className="rt-label">Resmi tatil</span></div>}>{day}</Tooltip>
      : day;
  });
}

/** Zaman başlığı: üstte ay, altta günler; uzak ölçekte üstte yıl, altta aylar. */
export const GanttAxisHead = memo(function GanttAxisHead({ axis, range, todayIndex }) {
  const { days, zoom } = axis;
  const years = isYearScale(zoom);
  const months = spans(days, range, sameMonth);
  const today = todayIndex >= 0 && todayIndex < days.length ? days[todayIndex] : null;
  return (
    <>
      {(years ? spans(days, range, sameYear) : months).map(({ from, to, date }) => (
        <span key={from} className="gantt-month" style={cell(from, to, zoom)}>
          <b>{years ? date.getFullYear() : (to - from) * zoom > 24 && `${TR_MONTHS_LONG[date.getMonth()]}${(to - from) * zoom > 120 ? ` ${date.getFullYear()}` : ''}`}</b>
        </span>
      ))}
      {years && months.map(({ from, to, date }) => (
        <span key={from} className={`gantt-day${today && sameMonth(date, today) ? ' is-today' : ''}`} style={cell(from, to, zoom)}>
          <i>{(to - from) * zoom >= 30 && TR_MONTHS[date.getMonth()]}</i>
        </span>
      ))}
      {!years && isLongScale(zoom) && days.slice(range[0], range[1]).map((date, offset) => {
        const index = range[0] + offset;
        if (date.getDay() !== 1 || Math.abs(index - todayIndex) * zoom < 40) return null;
        return <span key={index} className="gantt-day is-week" style={{ left: index * zoom }}><i>{date.getDate()}</i></span>;
      })}
      {!years && isLongScale(zoom) && today && <span className="gantt-day is-week is-today" style={{ left: (todayIndex + 0.5) * zoom }}><i>Bugün</i></span>}
      {!isLongScale(zoom) && <DayNumbers days={days} range={range} zoom={zoom} todayIndex={todayIndex} />}
    </>
  );
});

/** Satırların arkasındaki ay çizgileri ile hafta sonu ve tatil şeritleri. */
export const GanttAxisGrid = memo(function GanttAxisGrid({ axis, range, todayIndex }) {
  const { days, zoom } = axis;
  const marks = days.slice(range[0], range[1]).flatMap((date, offset) => {
    const index = range[0] + offset;
    const list = [];
    if (date.getDate() === 1 && index) list.push(<i key={`a${index}`} className={`gantt-line${date.getMonth() === 0 ? ' is-year' : ''}`} style={{ left: index * zoom }} />);
    if (isYearScale(zoom)) return list;
    if (holidayFor(date)) list.push(<i key={`t${index}`} className="gantt-stripe is-holiday" style={{ left: index * zoom, width: zoom }} />);
    else if (!isLongScale(zoom) && isWeekend(date)) list.push(<i key={`h${index}`} className="gantt-stripe" style={{ left: index * zoom, width: zoom }} />);
    return list;
  });
  return (
    <>
      {marks}
      {todayIndex >= 0 && todayIndex < days.length && <i className="gantt-today" data-tour="gantt.bugun" style={{ left: (todayIndex + 0.5) * zoom }} />}
    </>
  );
});
