import { Icons } from '../../components/icons';
import { Tooltip } from '../../components/ui-extras';
import { holidayFor } from '../../scheduling/calendars';
import { TR_DAYS, TR_MONTHS, TR_MONTHS_LONG, isSameDay, isWeekend } from '../../scheduling/dates';
import { isLongScale } from './GanttZoom.jsx';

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

/** Uzak ölçek: üstte yıllar, altta aylar; ay başlarında ince çizgi. */
function GanttMonths({ days, range, zoom, today }) {
  const months = spans(days, range, sameMonth);
  return (
    <>
      <div className="gantt-day-strip gantt-month-strip" style={{ width: days.length * zoom }}>
        {spans(days, range, sameYear).map(({ from, to, date }) => (
          <div key={from} className="gantt-year" style={cell(from, to, zoom)}><span>{date.getFullYear()}</span></div>
        ))}
        {months.map(({ from, to, date }) => (
          <div key={from} className={`gantt-month${sameMonth(date, today) ? ' is-current' : ''}`} style={cell(from, to, zoom)}>
            {(to - from) * zoom >= 30 && (zoom > 4 ? TR_MONTHS_LONG : TR_MONTHS)[date.getMonth()]}
          </div>
        ))}
      </div>
      {months.map(({ from, date }) => (
        <div key={from} className={`gantt-month-line${date.getMonth() === 0 ? ' is-year' : ''}`} style={{ left: from * zoom }} />
      ))}
    </>
  );
}

/** Gantt'ın zaman başlığı ile hafta sonu ve tatil şeritleri; yalnızca çizilen günler. */
export function GanttDays(props) {
  return isLongScale(props.zoom) ? <GanttMonths {...props} /> : <GanttDayCells {...props} />;
}

function GanttDayCells({ days, range, zoom, today }) {
  const [first, last] = range;
  const visible = days.slice(first, last).map((date, offset) => ({
    date,
    index: first + offset,
    weekend: isWeekend(date),
    holiday: holidayFor(date)
  }));

  return (
    <>
      <div className="gantt-day-strip" style={{ gridTemplateColumns: `repeat(${days.length}, ${zoom}px)` }}>
        {visible.map(({ date, index, weekend, holiday }) => (
          <div
            key={index}
            className={`gantt-day-cell${weekend ? ' weekend' : ''}${holiday ? ' holiday' : ''}${isSameDay(date, today) ? ' today' : ''}`}
            style={{ gridColumn: index + 1, gridRow: 1 }}
          >
            {(index === 0 || date.getDate() === 1) && (
              <div className="dmon">{TR_MONTHS_LONG[date.getMonth()]} {date.getFullYear()}</div>
            )}
            <div className="ddow">{TR_DAYS[(date.getDay() + 6) % 7][0]}</div>
            <div className="dnum">{date.getDate()}</div>
          </div>
        ))}
      </div>

      {visible.map(({ index, weekend, holiday }) => (weekend && !holiday
        ? <div key={`w-${index}`} className="gantt-weekend-stripe" style={{ left: index * zoom, width: zoom }} />
        : null))}

      {visible.map(({ index, holiday }) => (holiday
        ? (
          <Tooltip
            key={`h-${index}`}
            title={holiday.name}
            icon={<Icons.Gift size={12} />}
            content={<div className="rt-row"><span className="rt-label">Resmi tatil</span><span className="rt-val">{holiday.short}</span></div>}
          >
            <span className="gantt-holiday-stripe" style={{ position: 'absolute', left: index * zoom, width: zoom }} />
          </Tooltip>
        )
        : null))}
    </>
  );
}
