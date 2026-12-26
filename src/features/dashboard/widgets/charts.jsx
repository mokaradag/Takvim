'use client';
import { useMemo, useState } from 'react';
import { Icons } from '../../../components/icons.jsx';
import { TR_DAYS, TR_MONTHS, TR_MONTHS_LONG, fmt, fmtAxisDate } from '../../../scheduling/dates/index.js';
import { HEALTH_LABELS, monthGrid, percent, weeklyDeliveries } from '../homeMetrics.js';
import { EmptyNote, NumberTip, StackBar, TaskMark, VIZ_COLOR, loadSegments, rowSegment, useCategoryRows, useFit, useHome, useSize } from './parts.jsx';

const roundedColumn = (x, y, width, height, radius) => {
  const r = Math.min(radius, width / 2, height);
  return `M${x} ${y + height}v${-(height - r)}q0 ${-r} ${r} ${-r}h${width - 2 * r}q${r} 0 ${r} ${r}v${height - r}z`;
};

/** Haftalık tamamlanan işler; ince çizgi aynı hafta termini gelen iş sayısıdır. */
export function TrendChart({ model }) {
  const { widgetStyle } = useHome();
  const [ref, width, height] = useSize();
  const weeks = model.weeks.slice(width && width < 420 ? -7 : -10);
  if (!weeks.length) return <EmptyNote missing>Bu kapsamda görev yok.</EmptyNote>;
  const ticks = countTicks(0, Math.max(4, ...weeks.map((week) => Math.max(week.done.length, week.due.length))), 2);
  const top = 22;
  const maxTick = String(ticks.at(-1));
  const left = Math.max(26, Math.ceil(maxTick.length * 7.2) + 12);
  const plot = Math.max(40, height - top - 24);
  const step = Math.max(0, width - left) / weeks.length;
  const y = (value) => top + plot - (value / ticks.at(-1)) * plot;
  const center = (index) => left + (index + 0.5) * step;
  const line = weeks.map((week, index) => `${index ? 'L' : 'M'}${center(index)} ${y(week.done.length)}`).join('');
  const lastLabel = 'Son 7 gün';
  let labelEdge = width - textWidth(lastLabel) - 8;
  const labels = weeks.map(() => '');
  for (let index = weeks.length - 3; index >= 0; index -= 2) {
    const label = fmtAxisDate(weeks[index].end);
    const half = textWidth(label) / 2;
    if (center(index) + half > labelEdge || center(index) - half < left - 6) continue;
    labels[index] = label;
    labelEdge = center(index) - half - 8;
  }
  const asLine = widgetStyle === 'levha';
  const bar = asLine ? Math.min(14, step * 0.3) : Math.min(34, step * 0.56);
  return (
    <div className="viz" ref={ref}>
      {width > 0 && <>
        <svg width={width} height={height} aria-hidden="true">
          {ticks.map((value, index) => (
            <g key={value}>
              <line x1={left} x2={width} y1={y(value)} y2={y(value)} className={index ? 'viz-grid' : 'viz-base'} />
              <text x={left - 8} y={y(value) + 4} className="is-end">{value}</text>
            </g>
          ))}
          {asLine && <path d={line} className="viz-line" />}
          {weeks.map((week, index) => {
            const last = index === weeks.length - 1;
            const x = center(index);
            const doneY = y(week.done.length);
            const dueY = y(week.due.length);
            const above = doneY - dueY < 24 && doneY >= dueY ? dueY : doneY;
            return (
              <g key={index}>
                {asLine
                  ? <circle cx={x} cy={doneY} r={last ? 4.5 : 3} className={`viz-dot${last ? ' is-last' : ''}`} />
                  : week.done.length > 0 && <path d={roundedColumn(x - bar / 2, doneY, bar, top + plot - doneY, widgetStyle === 'karo' ? 7 : 2)} className={`viz-column${last ? ' is-last' : ''}`} />}
                <line x1={x - bar / 2 - 4} x2={x + bar / 2 + 4} y1={dueY} y2={dueY} className="viz-target" />
                {last && week.done.length > 0 && <text x={x} y={above - 8} className="viz-value">{week.done.length}</text>}
                <text x={last ? width : x} y={height - 6} className={last ? 'is-last is-end' : undefined}>{last ? lastLabel : labels[index]}</text>
              </g>
            );
          })}
        </svg>
        {weeks.map((week, index) => (
          <TaskMark
            key={+week.end}
            className="is-band"
            title={`${fmtAxisDate(week.start)}–${fmtAxisDate(week.end)} arasında tamamlanan`}
            items={week.done}
            find={(_, home) => weeklyDeliveries(home.tasks, week.end, 1)[0].done}
            label={`${fmtAxisDate(week.start)} – ${fmtAxisDate(week.end)}: ${week.done.length} görev tamamlandı, ${week.due.length} görevin termini vardı`}
            style={{ left: left + index * step, width: step }}
            summary={<NumberTip rows={[['Tamamlanan', week.done.length, 'is-done'], ['Termini gelen', week.due.length, 'is-target']]} />}
          />
        ))}
      </>}
    </div>
  );
}

const segmentItems = ({ id }) => ({ segments }) => segments.find((segment) => segment.id === id)?.items || [];

/** Durum dağılımı: Levha tek yığın çubuk, diğer biçimler her noktası bir iş olan alan. */
export function StatusChart({ model }) {
  const { widgetStyle, openTask } = useHome();
  const [ref, width, height] = useSize();
  const [focused, setFocused] = useState(null);
  const { segments, total } = model;
  const legend = (
    <ul className="viz-legend-list">
      {segments.map((segment) => (
        <li key={segment.id}>
          <TaskMark title={segment.label} items={segment.items} find={segmentItems(segment)} label={`${segment.label}: ${segment.value} görev, yüzde ${percent(segment.value, total)}`} summary={<p>{segment.explain}</p>}>
            <i style={{ background: VIZ_COLOR[segment.id] }} aria-hidden="true" />
            <span>{segment.label}</span>
            <b>{segment.value}</b>
            <em>%{percent(segment.value, total)}</em>
          </TaskMark>
        </li>
      ))}
    </ul>
  );
  if (widgetStyle === 'levha') {
    return (
      <div className="viz-status">
        <span className="viz-stack is-tall">
          {segments.map((segment) => (
            <TaskMark key={segment.id} title={segment.label} items={segment.items} find={segmentItems(segment)} label={`${segment.label}: ${segment.value} görev`} style={{ flexGrow: segment.value, flexBasis: 0 }} buttonStyle={{ '--mark': VIZ_COLOR[segment.id] }} />
          ))}
        </span>
        {legend}
      </div>
    );
  }
  let size = 22;
  while (size > 6 && Math.floor((width + 4) / (size + 4)) * Math.floor((height + 4) / (size + 4)) < total) size -= 1;
  const dense = size <= 6;
  return (
    <div className="viz-status is-dots">
      <div className="viz-dots" ref={ref} style={{ '--dot': `${size}px` }} onMouseLeave={() => setFocused(null)}>
        {width > 0 && !dense && segments.flatMap((segment) => segment.items.map((task) => (
          <button
            key={task.id}
            type="button"
            tabIndex={-1}
            aria-hidden="true"
            title={task.task}
            className={focused && focused !== segment.id ? 'is-faint' : undefined}
            style={{ background: VIZ_COLOR[segment.id] }}
            onMouseEnter={() => setFocused(segment.id)}
            onClick={() => openTask(task)}
          />
        )))}
        {/* Noktalar sayılamayacak kadar çoksa oran çubuğu daha doğru anlatır. */}
        {width > 0 && dense && <span className="viz-stack is-tall">{segments.map((segment) => <i key={segment.id} style={{ flexGrow: segment.value, background: VIZ_COLOR[segment.id] }} />)}</span>}
      </div>
      {legend}
    </div>
  );
}

/** Kişi ya da birim başına açık iş yükü. */
export function LoadChart({ model, large, renderHead }) {
  const { ref, rows, pagination } = useCategoryRows(model.rows, large, (width) => width <= 380 ? 52 : 42, 6);
  const peak = Math.max(1, ...rows.map((row) => row.items.length));
  if (!model.rows.length) {
    if (model.hiddenAssignedCount > 0) {
      return <EmptyNote missing>Kişi veya birim kırılımı bu yetkiyle ölçülemiyor ({model.hiddenAssignedCount} açık görevde görünmeyen sorumlu var).</EmptyNote>;
    }
    return <EmptyNote>Atanmış açık iş yok.</EmptyNote>;
  }
  return (
    <div className="widget-fill">
      <><ul className="viz-rows" ref={ref}>
        {rows.map((row) => (
          <li key={row.id}>
            {renderHead(row)}
            <StackBar name={row.name} segments={loadSegments(row)} find={({ rows: next }, id) => rowSegment(next, row, loadSegments, id)} scale={row.items.length / peak} />
            <b>{row.items.length}</b>
          </li>
        ))}
      </ul>{pagination}</>
      {model.hiddenAssignedCount > 0 && (
        <p className="activity-note">{model.hiddenAssignedCount} açık görevde yalnızca görünen sorumlular sayılır.</p>
      )}
    </div>
  );
}

let textContext;
function textWidth(text) {
  if (textContext === undefined) {
    textContext = typeof document === 'undefined' ? null : document.createElement('canvas').getContext?.('2d') || null;
    if (textContext) textContext.font = `12px ${getComputedStyle(document.body).fontFamily}`;
  }
  return textContext ? textContext.measureText(text).width : String(text).length * 6.5;
}

/** Ad, noktasının yanında dört yönden boş olana yazılır; yer yoksa ipucu ve tablo taşır. */
function placeLabels(projects, { x, y, left, right, narrow, bottom }) {
  const taken = projects.map((project) => ({ y: y(project.progress) + 4, from: x(project.expected) - 8, to: x(project.expected) + 8 }));
  return projects.filter((project) => !narrow || project.health === 'risk').flatMap((project) => {
    const cx = x(project.expected);
    const cy = y(project.progress);
    const width = textWidth(project.name) + 2;
    const spots = [[cx + 12, 4], [cx - 12 - width, 4], [cx - width / 2, 22], [cx - width / 2, -14]];
    const spot = spots.find(([from, dy]) => cy + dy > 28 && cy + dy < bottom && from > left && from + width <= right
      && !taken.some((box) => Math.abs(box.y - cy - dy) < 14 && box.from < from + width && box.to > from));
    if (!spot) return [];
    taken.push({ y: cy + spot[1], from: spot[0], to: spot[0] + width });
    return [{ project, x: spot[0], y: cy + spot[1] }];
  });
}

const healthItems = (row) => row.members.flatMap((item) => item.overdue.length ? item.overdue : item.open);

const planDifference = (row) => row.gap ? `, ${Math.abs(row.gap)} iş ${row.gap < 0 ? 'geride' : 'önde'}` : '';

function healthPoints(rows) {
  const points = new Map();
  // Sıralama risk düzeyine göredir. Kısmi erişim tam proje hükmü vermez.
  for (const row of rows) {
    const key = [row.expected, row.progress].join('/');
    if (!points.has(key)) points.set(key, { ...row, members: [] });
    const point = points.get(key);
    point.members.push(row);
  }
  return Array.from(points.values(), (point) => ({
    ...point,
    health: point.members.find((row) => !row.partial)?.health ?? 'partial',
    name: point.members.map((row) => row.name).join(', ')
  }));
}

/** Plana göre beklenen ile gerçekleşen tamamlanma. Köşegenin altı planın gerisidir. */
export function HealthChart({ model }) {
  const [ref, width, height] = useSize();
  const rows = healthPoints(model.rows.filter((row) => row.expected != null));
  const left = 38;
  const plotWidth = width - left - 12;
  const plotHeight = height - 36;
  const peak = Math.min(100, Math.max(20, Math.ceil((Math.max(0, ...rows.map((row) => Math.max(row.expected, row.progress))) + 12) / 10) * 10));
  const x = (value) => left + (value / peak) * plotWidth;
  const y = (value) => 8 + plotHeight - (value / peak) * plotHeight;
  const narrow = width < 380;
  if (!rows.length) return <EmptyNote missing>{model.rows.length ? 'Plan karşılaştırması yapılamıyor.' : 'Bu kapsamda proje yok.'}</EmptyNote>;
  return (
    <div className="viz" ref={ref}>
      {width > 0 && <>
        <svg width={width} height={height} aria-hidden="true">
          <path d={`M${x(0)} ${y(0)}L${x(peak)} ${y(peak)}V${y(0)}Z`} className="viz-behind" />
          <line x1={x(0)} y1={y(0)} x2={x(peak)} y2={y(peak)} className="viz-diagonal" />
          <line x1={left} x2={width - 12} y1={y(0)} y2={y(0)} className="viz-base" />
          {[0, peak / 2, peak].map((value) => <text key={value} x={left - 8} y={y(value) + 4} className="is-end">%{value}</text>)}
          <text x={width - 12} y={height - 8} className="is-end">%{peak}</text>
          <text x={x(0)} y={height - 8} className="is-start">{narrow ? 'Plan' : 'Plana göre bitmesi gereken'}</text>
          <text x={x(0) + 8} y={y(peak) + 6} className="is-start">{narrow ? 'Biten' : 'Tamamlanan'}</text>
          {placeLabels(rows, { x, y, left, right: width, narrow, bottom: y(0) + 6 }).map((label) => <text key={label.project.id} x={label.x} y={label.y} className="is-start is-name">{label.project.name}</text>)}
        </svg>
        {rows.map((row) => {
          const multi = row.members.length > 1;
          const risk = HEALTH_LABELS[row.health] ?? 'Kısmi görünüm';
          const difference = planDifference(row);
          const singleStatus = row.partial ? 'Kısmi görünüm' : HEALTH_LABELS[row.health] + difference;
          const label = multi
            ? `${row.members.length} proje (${row.members.map((item) => item.name + planDifference(item)).join('; ')}): tamamlanan yüzde ${row.progress}, plana göre yüzde ${row.expected}, en yüksek risk (tam erişim): ${risk}`
            : `${row.name}: tamamlanan yüzde ${row.progress}, plana göre yüzde ${row.expected}, ${singleStatus}`;
          const tipRows = multi
            ? [
              ['Tamamlanan', `%${row.progress}`],
              ['Plana göre', `%${row.expected}`],
              ['En yüksek risk (tam erişim)', risk],
              ...row.members.map((member) => [
                member.name + planDifference(member),
                `${member.overdue.length}/${member.items.length} geciken · ${member.partial ? 'Kısmi görünüm' : HEALTH_LABELS[member.health]}`
              ])
            ]
            : [
              ['Tamamlanan', `%${row.progress}`],
              ['Plana göre', `%${row.expected}`],
              ['Geciken', `${row.overdue.length} / ${row.items.length} görev`],
              ['Durum', singleStatus]
            ];
          return (
            <TaskMark
              key={row.id}
              className={`is-point is-${row.health}`}
              title={row.name}
              items={healthItems(row)}
              find={(next) => {
                const ids = new Set(row.members.map((item) => item.id));
                const members = next.rows.filter((item) => ids.has(item.id));
                return { title: members.map((item) => item.name).join(', '), items: healthItems({ members }) };
              }}
              label={label}
              style={{ left: x(row.expected), top: y(row.progress) }}
              summary={<NumberTip rows={tipRows} />}
            />
          );
        })}
      </>}
    </div>
  );
}

/** Eşit aralıklı sütunlar; değer sütunun üstünde yazılıdır. */
export function ColumnRow({ columns, find }) {
  const peak = Math.max(1, ...columns.map((column) => column.items.length));
  return (
    <ol className="viz-columns">
      {columns.map((column) => (
        <li key={column.id}>
          <TaskMark title={column.title} items={column.items} find={(model) => find(model, column.id)} label={`${column.title}: ${column.items.length} görev`} summary={column.summary}>
            <b>{column.items.length}</b>
            <span className="viz-column-track">{column.items.length > 0 && <i style={{ height: `${(column.items.length / peak) * 100}%`, background: column.color, opacity: column.opacity }} />}</span>
            <small>{column.label}</small>
          </TaskMark>
        </li>
      ))}
    </ol>
  );
}

/** Teslim yoğunluğu: önümüzdeki dört haftanın iş günleri. */
export function DensityChart({ model }) {
  const { today } = useHome();
  const [ref, width, height] = useSize();
  const { days } = model;
  const step = width / Math.max(1, days.length);
  const peak = Math.max(4, ...days.map((day) => day.items.length));
  const plot = Math.max(40, height - 46);
  const bar = Math.min(26, step * 0.62);
  let nextLabel = 0;
  const labels = days.map(({ date }, index) => {
    if (index && date.getDay() !== 1) return null;
    const label = +date === +today ? 'Bugün' : fmtAxisDate(date);
    const start = index * step + 2;
    const end = start + textWidth(label);
    if (start < nextLabel || end > width) return null;
    nextLabel = end + 8;
    return label;
  });
  return (
    <div className="viz" ref={ref}>
      {width > 0 && <>
        <svg width={width} height={height} aria-hidden="true">
          {[0.5, 1].map((part) => <line key={part} x1="0" x2={width} y1={22 + plot * part} y2={22 + plot * part} className={part === 1 ? 'viz-base' : 'viz-grid'} />)}
          {days.map((day, index) => {
            const x = (index + 0.5) * step;
            const barHeight = (day.items.length / peak) * plot;
            const busiest = model.busiest && day.items.length === model.busiest.items.length;
            const monday = index === 0 || day.date.getDay() === 1;
            return (
              <g key={index}>
                {monday && index > 0 && <line x1={index * step} x2={index * step} y1="8" y2={22 + plot} className="viz-grid" />}
                {barHeight > 0 && <path d={roundedColumn(x - bar / 2, 22 + plot - barHeight, bar, barHeight, 4)} className={`viz-column is-plan${busiest ? ' is-last' : ''}`} />}
                {busiest && <text x={x} y={16 + plot - barHeight} className="viz-value">{day.items.length}</text>}
                {labels[index] && <text x={index * step + 2} y={height - 6} className="is-start">{labels[index]}</text>}
              </g>
            );
          })}
        </svg>
        {days.map((day, index) => (
          <TaskMark key={+day.date} className="is-band" title={`${fmt(day.date)} teslimleri`} items={day.items} find={(next) => next.days.find((item) => +item.date === +day.date)?.items} label={`${fmt(day.date)}: ${day.items.length} teslim`} style={{ left: index * step, width: step }} />
        ))}
      </>}
    </div>
  );
}

/** Tam sayı eksen: sıfırdan ya da `low` altından başlayan yuvarlak adımlar. */
function countTicks(low, high, parts = 4) {
  const raw = Math.max(1, (high - low) / parts);
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].find((unit) => unit * power >= raw) * power;
  const ticks = [Math.floor(low / step) * step];
  do ticks.push(ticks.at(-1) + step); while (ticks.at(-1) < high);
  return ticks;
}

/** Çizgi grafiğinin çizim alanı: değer ve gün konumları, sayı ekseni ve yatay çizgiler. */
export function linePlot({ width, height, span, low = 0, high }) {
  const right = width - 8;
  const top = 12;
  const plot = Math.max(40, height - top - 26);
  const ticks = countTicks(low, high, plot < 150 ? 2 : 4);
  const left = Math.max(38, labelWidth(String(ticks.at(-1))) + 12);
  const y = (value) => top + plot - ((value - ticks[0]) / (ticks.at(-1) - ticks[0])) * plot;
  return { left, right, top, bottom: top + plot, ticks, x: (offset) => left + (offset / span) * (right - left), y };
}

export function PlotGrid({ plot }) {
  return plot.ticks.map((value, index) => (
    <g key={value}>
      <line x1={plot.left} x2={plot.right} y1={plot.y(value)} y2={plot.y(value)} className={index ? 'viz-grid' : 'viz-base'} />
      <text x={plot.left - 8} y={plot.y(value) + 4} className="is-end">{value}</text>
    </g>
  ));
}

export const linePath = (points, plot, value) => points.map((point, index) => `${index ? 'L' : 'M'}${plot.x(point.offset)} ${plot.y(value(point))}`).join('');

export const bandPath = (points, plot, upper, lower) => `${linePath(points, plot, upper)}${[...points].reverse().map((point) => `L${plot.x(point.offset)} ${plot.y(lower(point))}`).join('')}Z`;

/**
 * Çizgi grafiğinde gün seçimi: fare, dokunma ve ok tuşları aynı noktayı seçer.
 * Nokta `offset` (gün) taşır; seçim noktanın tarihiyle tutulur, veri yenilenince kaymaz.
 */
export function useScrub(points, plot, start = points.length - 1) {
  const [selected, setSelected] = useState(null);
  const index = selected == null ? -1 : points.findIndex((point) => +point.date === selected);
  const initialIndex = points.length ? Math.max(0, Math.min(points.length - 1, start)) : 0;
  const move = (event) => {
    const box = event.currentTarget.getBoundingClientRect();
    const offset = ((event.clientX - box.left) / box.width) * points.at(-1).offset;
    setSelected(+points.reduce((best, point) => (Math.abs(point.offset - offset) < Math.abs(best.offset - offset) ? point : best)).date);
  };
  return {
    point: index < 0 ? null : points[index],
    slider: {
      className: 'viz-scrub',
      role: 'slider',
      tabIndex: 0,
      'aria-valuemin': 0,
      'aria-valuemax': Math.max(0, points.length - 1),
      'aria-valuenow': index < 0 ? initialIndex : index,
      style: { left: plot.left, right: 8 },
      onPointerMove: move,
      onPointerDown: move,
      onPointerLeave: (event) => { if (event.pointerType !== 'touch') setSelected(null); },
      onPointerCancel: () => setSelected(null),
      onBlur: () => setSelected(null),
      onKeyDown: (event) => {
        if (!points.length) return;
        let next = null;
        if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') next = (index < 0 ? initialIndex : index) - 1;
        else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') next = (index < 0 ? initialIndex : index) + 1;
        else if (event.key === 'Home') next = 0;
        else if (event.key === 'End') next = points.length - 1;
        if (next === null) return;
        event.preventDefault();
        setSelected(+points[Math.max(0, Math.min(points.length - 1, next))].date);
      }
    }
  };
}

/** Seçilen günün değerleri; dar kartlarda sol/sağ sınırdan taşmadan çizim alanı içinde kalır. */
export function ScrubTip({ point, plot, width, rows }) {
  const x = plot.x(point.offset);
  const margin = 6;
  const maxAllowed = Math.max(110, width - margin * 2);
  const openLeft = x > width / 2;
  const sideSpace = openLeft ? x - margin - 8 : width - x - margin - 8;
  const style = sideSpace >= 165
    ? (openLeft ? { left: x, maxWidth: sideSpace } : { left: x, maxWidth: sideSpace })
    : { left: Math.max(margin, Math.min(width - Math.min(maxAllowed, 180) - margin, x - 90)), maxWidth: maxAllowed };
  const useLeftShift = sideSpace >= 165 && openLeft;
  return (
    <div className={`viz-tip${useLeftShift ? ' is-left' : ''}${sideSpace < 165 ? ' is-clamped' : ''}`} style={style} aria-hidden="true">
      <strong>{fmt(point.date)}</strong>
      <NumberTip rows={rows} />
    </div>
  );
}

/** Ay başları: maliyet tarih aralığına değil yalnızca çizilen etiket sayısına bağlıdır. */
function MonthTicks({ curve, plot }) {
  const { start, end, span } = curve;
  const firstMonth = start.getFullYear() * 12 + start.getMonth() + 1;
  const endMonth = end.getFullYear() * 12 + end.getMonth();
  const totalMonths = endMonth >= firstMonth ? endMonth - firstMonth + 1 : 0;
  const y = plot.bottom + 20;
  if (totalMonths < 3) {
    return <><text x={plot.left} y={y} className="is-start">{fmtAxisDate(start)}</text><text x={plot.right} y={y} className="is-end">{fmtAxisDate(end)}</text></>;
  }
  const every = Math.ceil(totalMonths / Math.max(1, Math.floor((plot.right - plot.left) / 54)));
  const ticks = [];
  for (let i = 0; i < totalMonths; i += every) {
    const abs = firstMonth + i;
    const month = new Date(Math.floor(abs / 12), abs % 12, 1);
    if (month > end) break;
    const x = plot.x((month - start) / 864e5);
    if (x > plot.right - 20) continue;
    ticks.push(
      <g key={+month}>
        <line x1={x} x2={x} y1={plot.bottom} y2={plot.bottom + 4} className="viz-base" />
        <text x={x} y={y}>{TR_MONTHS[month.getMonth()]}{span > 330 && month.getMonth() < every ? ` ${String(month.getFullYear()).slice(2)}` : ''}</text>
      </g>
    );
  }
  return ticks;
}

/** 12 piksellik etiketin yaklaşık genişliği. */
const labelWidth = (text) => text.length * 6.8;

/** Etiketi çizim alanının sol ve sağ sınırları içine yerleştirir. */
function clampLabelX(preferredX, alignEnd, text, plot) {
  const w = labelWidth(text);
  const minLeft = Math.max(3, plot.left);
  const maxRight = plot.right - 3;
  if (alignEnd) {
    const leftEdge = preferredX - w;
    if (leftEdge >= minLeft && preferredX <= maxRight) return { x: preferredX, cls: 'is-end' };
    return { x: Math.max(minLeft, Math.min(maxRight - w, preferredX - w)), cls: 'is-start' };
  }
  const rightEdge = preferredX + w;
  if (preferredX >= minLeft && rightEdge <= maxRight) return { x: preferredX, cls: 'is-start' };
  return { x: Math.max(minLeft, Math.min(maxRight - w, preferredX)), cls: 'is-start' };
}

/**
 * Bugünkü iki değer çizginin yanına yazılır: büyük olan solda ve üstte, küçük
 * olan sağda ve altta. Sınır yetmediğinde etiket çizim alanı içine sıkıştırılır.
 */
function CurveLabels({ points, now, plot, offCurve }) {
  const x = plot.x(now.offset);
  const planned = { key: 'planned', value: now.planned, text: `Plan ${now.planned}` };
  const actual = { key: 'actual', value: now.actual, text: `Tamamlanan ${now.actual}` };
  const [upper, lower] = now.actual <= now.planned ? [planned, actual] : [actual, planned];
  const full = `${actual.text} (+${offCurve} çizgi dışında)`;
  const room = plot.right - x - 8;
  if (offCurve && room >= labelWidth(full)) actual.text = full;
  const onLeft = x - plot.left - 8 >= labelWidth(upper.text);
  const onRight = room >= labelWidth(lower.text);
  const under = onRight ? plot.y(lower.value) : Math.max(...points.filter((point) => plot.x(point.offset) >= x - labelWidth(lower.text) - 60).map((point) => plot.y(point[lower.key])));
  const lowerY = Math.min(plot.bottom - 6, Math.max(under + 18, plot.y(upper.value) + 14));
  const upperY = Math.max(plot.top + 4, Math.min(plot.y(upper.value) - 10, lowerY - 18));
  const upperPos = clampLabelX(onLeft ? x - 8 : x + 8, onLeft, upper.text, plot);
  const lowerPos = clampLabelX(onRight ? x + 8 : x - 8, !onRight, lower.text, plot);
  return (
    <>
      <text x={upperPos.x} y={upperY} className={`viz-label is-${upper.key} ${upperPos.cls}`}>{upper.text}</text>
      <text x={lowerPos.x} y={lowerY} className={`viz-label is-${lower.key} ${lowerPos.cls}`}>{lower.text}</text>
    </>
  );
}

/** Plan eğrisi: planlanan ve gerçekleşen bitişlerin birikimli sayısı; aradaki alan geride kalınan iştir. */
export function CurveChart({ model }) {
  const { widgetStyle } = useHome();
  const [ref, width, height] = useSize();
  const { curve, now, standing } = model;
  const points = curve?.points || [];
  const plot = linePlot({ width, height, span: curve?.span || 1, high: Math.max(1, curve?.plannedTotal || 0, ...points.map((point) => point.actual || 0)) });
  const scrub = useScrub(points, plot, Math.max(0, points.indexOf(now)));
  if (!curve) return <EmptyNote missing>Eğri için en az iki görevin planlanan bitişi gerekir.</EmptyNote>;
  const known = points.filter((point) => point.actual != null);
  const { point } = scrub;
  const today = plot.x(curve.todayOffset);
  return (
    <div className="viz" ref={ref}>
      {width > 0 && <>
        <svg width={width} height={height} aria-hidden="true">
          <PlotGrid plot={plot} />
          <MonthTicks curve={curve} plot={plot} />
          <path d={bandPath(known, plot, (item) => item.planned, (item) => Math.min(item.planned, item.actual))} className="viz-behind" />
          {widgetStyle === 'karo' && <path d={bandPath(known, plot, (item) => item.actual, () => 0)} className="viz-area" />}
          {curve.todayOffset < curve.span && <line x1={today} x2={today} y1={plot.top - 6} y2={plot.bottom} className="viz-today" />}
          <path d={linePath(points, plot, (item) => item.planned)} className="viz-line is-plan" />
          <path d={linePath(known, plot, (item) => item.actual)} className="viz-line" />
          {!point && now && <>
            <circle cx={today} cy={plot.y(now.actual)} r="4" className="viz-dot is-last" />
            <CurveLabels points={known} now={now} plot={plot} offCurve={standing.offCurve} />
          </>}
          {point && <>
            <line x1={plot.x(point.offset)} x2={plot.x(point.offset)} y1={plot.top} y2={plot.bottom} className="viz-cross" />
            <circle cx={plot.x(point.offset)} cy={plot.y(point.planned)} r="4" className="viz-dot is-plan" />
            {point.actual != null && <circle cx={plot.x(point.offset)} cy={plot.y(point.actual)} r="4" className="viz-dot is-last" />}
          </>}
        </svg>
        <div {...scrub.slider} aria-label="Eğride gün seçin" aria-valuetext={point ? `${fmt(point.date)}: planlanan ${point.planned}${point.actual == null ? '' : `, tamamlanan ${point.actual}`}` : 'Gün seçilmedi'} />
        {point && <ScrubTip point={point} plot={plot} width={width} rows={[['Planlanan', point.planned, 'is-plan'], ...(point.actual == null ? [] : [['Tamamlanan', point.actual, 'is-done']])]} />}
      </>}
    </div>
  );
}

/** Ay ızgarası: teslim sayısı, tatil ve kilometre taşları. */
export function MonthCalendar() {
  const { horizonTasks, today, calendar, shift = 0, setShift } = useHome();
  const month = new Date(today.getFullYear(), today.getMonth() + shift, 1);
  const days = monthGrid(horizonTasks, month, today, calendar);
  const holidays = days.filter((day) => day.inMonth && day.holiday);
  return (
    <div className="mini-month">
      <div className="mini-month-nav">
        <button type="button" aria-label="Önceki ay" onClick={() => setShift(shift - 1)}><Icons.ChevronLeft size={15} /></button>
        <strong aria-live="polite">{TR_MONTHS_LONG[month.getMonth()]} {month.getFullYear()}</strong>
        <button type="button" aria-label="Sonraki ay" onClick={() => setShift(shift + 1)}><Icons.ChevronRight size={15} /></button>
        {shift !== 0 && <button type="button" className="is-text" onClick={() => setShift(0)}>Bugün</button>}
      </div>
      <div className="mini-month-week" aria-hidden="true">{TR_DAYS.map((day) => <span key={day}>{day}</span>)}</div>
      <div className="mini-month-days" style={{ '--weeks': days.length / 7 }}>
        {days.map((day) => {
          const className = `mini-day${day.inMonth ? '' : ' is-out'}${day.today ? ' is-today' : ''}${day.working ? '' : ' is-off'}`;
          const text = [fmt(day.date), day.holiday?.name, day.items.length ? `${day.items.length} teslim` : null].filter(Boolean).join(', ');
          if (!day.items.length) return <span key={day.key} className={className} title={day.holiday?.name} aria-label={day.holiday || day.today ? text : undefined} role={day.holiday || day.today ? 'img' : undefined}>{day.date.getDate()}</span>;
          return (
            <TaskMark key={day.key} className={className} title={`${fmt(day.date)} teslimleri`} items={day.items} find={(_model, home) => monthGrid(home.horizonTasks, month, home.today, home.calendar).find((item) => item.key === day.key)?.items} label={text} summary={day.holiday && <p>{day.holiday.name}</p>}>
              {day.date.getDate()}
              <i className={`${day.milestone ? 'is-milestone' : ''}${day.late ? ' is-late' : ''}`} aria-hidden="true">{day.milestone ? '' : day.items.length}</i>
            </TaskMark>
          );
        })}
      </div>
      {holidays.length > 0 && <p className="mini-month-note">{holidays.map((day) => `${day.date.getDate()} ${day.holiday.short || day.holiday.name}`).join(' · ')}</p>}
    </div>
  );
}

/** Öncelik × aciliyet: koyuluk iş sayısını gösterir. */
/**
 * Hücrenin koyuluğu. Orta tonlarda ne koyu ne açık yazı 4,5:1 karşıtlığa ulaşır;
 * ölçek bu aralığı atlar: koyu yazılı açık tonlar, ardından açık yazılı tam ton.
 */
function cellShade(value, peak) {
  const share = value / peak;
  const strong = share > 0.7;
  return { strong, level: `${Math.round(strong ? 80 + share * 20 : 16 + share * 74)}%` };
}

export function UrgencyMatrix({ model }) {
  const peak = Math.max(1, ...model.rows.flatMap((row) => row.cells.map((cell) => cell.items.length)));
  return (
    <div className="widget-scroll viz-matrix-scroll" role="region" tabIndex={0} aria-label="Öncelik matrisi">
      <table className="viz-matrix">
        <thead><tr><td />{model.rows[0].cells.map(({ band }) => <th key={band.id} scope="col">{band.label}</th>)}</tr></thead>
        <tbody>
          {model.rows.map(({ priority, cells }) => (
            <tr key={priority.id}>
              <th scope="row">{priority.label}</th>
              {cells.map(({ band, items }) => {
                const { strong, level } = cellShade(items.length, peak);
                return (
                  <td key={band.id}>
                    {items.length
                      ? <TaskMark title={`${priority.label} · ${band.label}`} items={items} find={(next) => next.rows.find((row) => row.priority.id === priority.id)?.cells.find((cell) => cell.band.id === band.id)?.items} label={`${priority.label} öncelik, ${band.label}: ${items.length} görev`} buttonStyle={{ '--level': level }} className={strong ? 'is-strong' : ''}>{items.length}</TaskMark>
                      : <span aria-label="Görev yok">·</span>}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Baz plana göre kayma: sağ geriye kalan, sol öne çekilen. */
export function SlipChart({ model, large }) {
  const { openTask } = useHome();
  const slips = useMemo(() => model.slips.filter((row) => row.slipDays !== 0), [model.slips]);
  const { ref, rows } = useFit(slips, { rowHeight: (width) => width <= 380 ? 48 : 40, fallback: 6, large });
  const peak = Math.max(1, ...rows.map((row) => Math.abs(row.slipDays)));
  if (!rows.length) {
    const text = !model.slips.length
      ? 'Karşılaştırılacak baz plan yok.'
      : model.uncomparable > 0
        ? `Karşılaştırılan ${model.slips.length} açık iş baz plana uygun (${model.uncomparable} açık işin baz planı ölçülemiyor).`
        : 'Açık işler baz plana uygun.';
    return <EmptyNote missing={!model.slips.length || model.uncomparable > 0}>{text}</EmptyNote>;
  }
  return (
    <ul className="viz-slips" ref={ref}>
      {rows.map(({ task, slipDays, baseFinish }) => (
        <li key={task.id}>
          <button type="button" onClick={() => openTask(task)} title={`Baz ${fmt(baseFinish)}, plan ${fmt(task.plannedFinish)}`}>
            <span><b>{task.task}</b><small>{task.proje}</small></span>
            <span className="viz-slip-track" aria-hidden="true">
              <i className={slipDays > 0 ? 'is-late' : 'is-early'} style={{ width: `${(Math.abs(slipDays) / peak) * 50}%`, [slipDays > 0 ? 'left' : 'right']: '50%' }} />
            </span>
            <em className={slipDays > 0 ? 'is-late' : undefined}>{slipDays > 0 ? `${slipDays} gün geride` : `${-slipDays} gün önde`}</em>
          </button>
        </li>
      ))}
    </ul>
  );
}
