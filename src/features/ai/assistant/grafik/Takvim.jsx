'use client';
import { answerChartDate } from '../../../../domain/ai/answerChart.js';
import { useContext } from 'react';
import { businessDate, CALENDAR_DAY_MS } from '../../../../domain/calendar/businessDate.js';
import { TodayKeyContext } from '../../../../hooks/useTodayKey.js';
import { scheduleGeometry } from '../grafikGeometrisi.js';
import { chartRowKeys } from './ortak.jsx';

const DISTANCE = Object.freeze({
  tr: { late: (days) => `${days} gün gecikti`, before: (days) => `${days} gün önce`, today: 'Bugün', after: (days) => `${days} gün sonra` },
  en: { late: (days) => `${days} ${days === 1 ? 'day' : 'days'} overdue`, before: (days) => `${days} ${days === 1 ? 'day' : 'days'} ago`, today: 'Today', after: (days) => `in ${days} ${days === 1 ? 'day' : 'days'}` }
});

/** Kaydın bugüne uzaklığı. Gecikme hükmü yalnızca satırın kendi gecikme ölçüsü varsa verilir. */
function distance(day, today, late, locale) {
  const words = DISTANCE[locale] || DISTANCE.tr;
  if (late > 0) return words.late(late);
  if (!today) return null;
  const days = Math.round((Date.parse(day) - Date.parse(today)) / CALENDAR_DAY_MS);
  if (days === 0) return words.today;
  return days < 0 ? words.before(-days) : words.after(days);
}

function Mark({ plan, type, left, width, tail }) {
  const point = left + width / 2;
  if (plan) return <span className="assistant-chart-span" style={{ left: `min(${left}%, calc(100% - 3px))`, width: `${width}%` }} />;
  return (
    <>
      {tail !== null && tail > point && <span className="assistant-chart-tail" style={{ left: `${point}%`, width: `${tail - point}%` }} />}
      <span className={`assistant-chart-day is-${type}`} style={{ left: `${point}%` }} />
    </>
  );
}

function When({ item, spread, date }) {
  return (
    <span className="assistant-chart-when">
      {spread && <><time dateTime={item.start}>{date(item.start)}</time>{' – '}</>}
      <time dateTime={item.date}>{date(item.date)}</time>
    </span>
  );
}

/**
 * Takvim grafiği: her satır bir kayıttır; ad solda, tarih sağda, yeri ortak ölçektedir. Kayıtlara yakınsa bugün
 * turuncu çizgiyle gösterilir. Grafik tanımı kaydın durumunu taşımaz: geçmiş tarihli kayıt için gecikme hükmü verilmez.
 * `late`, aynı tablonun doğrulanmış gecikme sütunudur (gün); iz yalnızca bugünkü uzaklıkla örtüşüyorsa çizilir.
 */
export function DateChart({ spec, copy, late = null, rowNumbers = null }) {
  const plan = spec.type === 'gantt';
  const day = useContext(TodayKeyContext) ?? businessDate();
  const { spans, today } = scheduleGeometry(spec.items, day);
  const keys = chartRowKeys(spec.items);
  const date = (value) => answerChartDate(value, spec.locale);
  return (
    <ol className={`assistant-chart-dates${today === null ? '' : ' has-today'}`} style={today === null ? undefined : { '--today': today }}>
      {today !== null && <li className="assistant-chart-date-row is-head" aria-hidden="true"><span className="assistant-chart-track"><b>{copy.today}</b></span></li>}
      {spec.items.map((item, index) => {
        const spread = plan && item.start !== item.date;
        const label = rowNumbers ? `${spec.locale === 'en' ? 'Row' : 'Satır'} ${rowNumbers[index]} · ${item.label}` : item.label;
        const when = spread ? `${date(item.start)} – ${date(item.date)}` : date(item.date);
        const lateDays = late?.[index] ?? 0;
        const away = plan ? null : distance(item.date, day, lateDays, spec.locale);
        return (
          <li key={keys[index]} className={`assistant-chart-date-row${lateDays > 0 ? ' is-late' : ''}`} aria-label={`${when}: ${label}${away ? `, ${away}` : ''}`}>
            <span className="assistant-chart-label" aria-hidden="true">{label}</span>
            <span className="assistant-chart-track" aria-hidden="true">
              <Mark plan={plan} type={spec.type} {...spans[index]} tail={lateDays > 0 && Date.parse(day) - Date.parse(item.date) === lateDays * CALENDAR_DAY_MS ? today : null} />
            </span>
            <span className="assistant-chart-date" aria-hidden="true">
              <When item={item} spread={spread} date={date} />
              {away && <small>{away}</small>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
