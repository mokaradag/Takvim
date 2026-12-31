import { decimal, range, usualRange, whole } from './decisionText.js';
import { niceTicks } from './TimeChart.jsx';
import { arrivedIn } from '../../scheduling/flow/outlook.js';

/**
 * Zaman çizgisinin şeritleri. Renk ve çizgi her yerde aynı işi anlatır:
 * dolu mavi gözlenen, kesikli mavi öngörü, altın rengi varsayım (senaryo);
 * turuncu yalnız bugün, kırmızı yalnız gecikmedir.
 */

/** Bilinmeyen (`null`) nokta çizgiyi böler; iki yanındaki noktalar birleşmez. */
const path = (points) => points.map((point, index) => (point ? `${points[index - 1] ? 'L' : 'M'}${point[0].toFixed(1)} ${point[1].toFixed(1)}` : '')).join('');
const ribbon = (upper, lower) => `${path(upper)}${path([...lower].reverse()).replace('M', 'L')}Z`;

function Grid({ ticks, y, left, right }) {
  return ticks.map((value, index) => (
    <g key={value}>
      <line x1={left} x2={right} y1={y(value)} y2={y(value)} className={index ? 'viz-grid' : 'viz-base'} />
      <text x={left - 8} y={y(value) + 4} textAnchor="end">{value}</text>
    </g>
  ));
}

/** Öngörünün iki aralığı ve orta çizgisi; bugünkü gerçek değerden açılır. */
function Fan({ forecast, open, xEnd, y, now, kind }) {
  const at = (level) => [[now, y(open)], ...forecast.map((week, index) => [xEnd(index + 1), y(week.open[level])])];
  return (
    <g className={`flow-fan is-${kind}`}>
      <path d={ribbon(at(4), at(0))} className="is-wide" />
      <path d={ribbon(at(3), at(1))} className="is-half" />
      <path d={path(at(2))} className="is-middle" />
    </g>
  );
}

const TOP = 14;

/** Açık iş: geçmişte gözlenen, ileride öngörülen ve istenirse varsayımlı düzey. */
export function openLane({ outlook, scenario = null, scenarioName = 'Senaryo', past, height, target = null }) {
  const { weeks, firstWeek } = outlook.flow;
  const { forecast } = outlook;
  const shown = Math.min(past, weeks.length - firstWeek);
  const observed = weeks.slice(weeks.length - shown);
  const max = Math.max(4, ...observed.map((week) => week.open), ...(forecast ?? []).map((week) => week.open[4]), ...(scenario ?? []).map((week) => week.open[4]), target ?? 0);
  return {
    id: 'open', title: 'Açık iş', height,
    rows: (offset) => {
      if (offset > 0) {
        const week = forecast?.[offset - 1];
        if (!week) return [];
        const other = scenario?.[offset - 1];
        return [['Orta değer', whole(week.open[2]), 'is-forecast'], ['%80 aralık', range(week.open)],
          ...(other ? [[scenarioName, whole(other.open[2]), 'is-scenario'], ['%80 aralık ', range(other.open)]] : [])];
      }
      const week = weeks[weeks.length - 1 + offset];
      return week && weeks.length - 1 + offset >= firstWeek ? [['Açık iş', week.open, 'is-open']] : [['Açık iş', 'Kayıt yok']];
    },
    draw: ({ xEnd, height: size, left, right, now, active }) => {
      const ticks = niceTicks(max);
      const y = (value) => size - (value / ticks.at(-1)) * (size - TOP);
      const line = observed.map((week, index) => [xEnd(index - shown + 1), y(week.open)]);
      const last = observed.at(-1);
      const end = forecast?.at(-1);
      const dot = active > 0 ? forecast?.[active - 1]?.open[2] : active > -shown ? weeks[weeks.length - 1 + active]?.open : null;
      return (
        <>
          <Grid ticks={ticks} y={y} left={left} right={right} />
          {line.length > 1 && <path d={`${path(line)}L${now} ${size}L${line[0][0]} ${size}Z`} className="flow-area" />}
          {forecast && <Fan kind="forecast" forecast={forecast} open={last.open} {...{ xEnd, y, now }} />}
          {scenario && <Fan kind="scenario" forecast={scenario} open={last.open} {...{ xEnd, y, now }} />}
          {target != null && <><line x1={now} x2={right} y1={y(target)} y2={y(target)} className="flow-target" /><text x={right} y={y(target) - 6} textAnchor="end" className="viz-label">{`Hedef ${target}`}</text></>}
          <path d={path(line)} className="flow-line" />
          <circle cx={now} cy={y(last.open)} r="4.5" className="flow-dot" />
          <text x={now - 9} y={y(Math.max(last.open, observed.at(-2)?.open ?? 0)) - 9} textAnchor="end" className="viz-label">{last.open}</text>
          {end && !scenario && <text x={right} y={Math.max(12, y(end.open[4]) - 6)} textAnchor="end" className="viz-label is-planned">{range(end.open)}</text>}
          {active != null && dot != null && <circle cx={xEnd(active)} cy={y(dot)} r="4.5" className="flow-dot is-hover" />}
        </>
      );
    }
  };
}

const bar = (x, y, width, height) => {
  const r = Math.min(2.5, width / 2, height);
  return height > 0 ? `M${x} ${y + height}v${-(height - r)}q0 ${-r} ${r} ${-r}h${Math.max(0, width - 2 * r)}q${r} 0 ${r} ${r}v${height - r}z` : '';
};

/** Gelen ve biten iş: geçmişte sayılan, ileride beklenen sütunlar (kesikli çerçeve). */
export function flowLane({ outlook, past, height, scenario = null }) {
  const { weeks, firstWeek } = outlook.flow;
  const future = scenario ?? outlook.forecast ?? [];
  const at = (offset) => (offset > 0 ? null : weeks.length - 1 + offset >= firstWeek ? weeks[weeks.length - 1 + offset] : null);
  const max = Math.max(3, ...weeks.slice(-past).map((week) => Math.max(week.incoming + week.planned, week.done)), ...future.map((week) => Math.max(week.incoming[2], week.done[2])));
  return {
    id: 'flow', title: 'Gelen ve biten', height,
    rows: (offset) => {
      const week = at(offset);
      if (week) return [['Gelen', arrivedIn(outlook, week) ?? '—', 'is-incoming'], ['Biten', week.done, 'is-done']];
      const next = future[offset - 1];
      return next ? [['Beklenen gelen', range(next.incoming), 'is-incoming'], ['Beklenen biten', range(next.done), 'is-done']] : [['Gelen, biten', 'Kayıt yok']];
    },
    draw: ({ xEnd, step, height: size, left, right }) => {
      const ticks = niceTicks(max, 2);
      const y = (value) => size - (value / ticks.at(-1)) * (size - TOP);
      const column = Math.max(1.5, Math.min(11, step * 0.36));
      const pair = (offset, incoming, done, planned) => {
        const middle = xEnd(offset) - step / 2;
        const kind = planned ? ' is-expected' : '';
        return (
          <g key={offset}>
            {incoming == null ? <line x1={middle - column - 1} x2={middle - 1} y1={size - 2} y2={size - 2} className="flow-unknown" />
              : <path d={bar(middle - column - 1, y(incoming), column, size - y(incoming))} className={`flow-column is-incoming${kind}`} />}
            <path d={bar(middle + 1, y(done), column, size - y(done))} className={`flow-column is-done${kind}`} />
          </g>
        );
      };
      return (
        <>
          <Grid ticks={ticks} y={y} left={left} right={right} />
          {Array.from({ length: past }, (_, index) => index - past + 1).map((offset) => { const week = at(offset); return week && pair(offset, arrivedIn(outlook, week), week.done, false); })}
          {future.map((week, index) => pair(index + 1, week.incoming[2], week.done[2], true))}
        </>
      );
    }
  };
}

/** Gün hangi haftanın içinde: 0 bugün biten hafta, 1 yarın başlayan. */
export const weekOffset = (day) => Math.ceil(day / 7) || 0;

const NO_DELIVERY = Object.freeze({ due: 0, late: 0, waiting: 0, expected: 0, unknown: 0 });

/**
 * Termini gelen işler. `late` geçmişte kesinleşen gecikmedir; `waiting` termini daha geçmemiş açık işleri,
 * `expected` onların beklenen gecikmesini sayar. Bugün biten haftada ikisi birlikte bulunabilir.
 */
export function deliveryLane({ outlook, past, horizon, height }) {
  const weeks = new Map();
  const add = (offset, counts) => {
    const week = { ...(weeks.get(offset) ?? NO_DELIVERY) };
    week.due += 1;
    for (const [key, value] of Object.entries(counts)) week[key] += value;
    weeks.set(offset, week);
  };
  // Bugün teslim edilecek açık iş henüz gecikmedi; geçmiş haftanın sayısına termini gelen olarak girer.
  for (const { due, finish } of outlook.items) if (due != null && (due < 0 || (due === 0 && finish != null))) add(weekOffset(due), { late: (finish == null ? due < 0 : finish > due) ? 1 : 0 });
  for (const { item, risk } of outlook.risks) if (item.due <= horizon * 7) add(weekOffset(item.due), { waiting: 1, ...(risk ? { expected: risk.probability } : { unknown: 1 }) });
  const max = Math.max(3, ...[...weeks].filter(([offset]) => offset > -past && offset <= horizon).map(([, week]) => week.due));
  return {
    id: 'delivery', title: 'Teslimler', height,
    rows: (offset) => {
      const week = weeks.get(offset) ?? NO_DELIVERY;
      const estimate = week.waiting && week.unknown === week.waiting ? '—' : decimal(week.expected);
      return [['Termini gelen', week.due, 'is-load'], ...(offset > 0 ? [] : [['Geciken', week.late, 'is-late']]),
        ...(offset > 0 || week.waiting ? [['Ölçülenlerde beklenen gecikme', estimate, 'is-late']] : []),
        ...(week.unknown ? [['Ölçülemeyen', week.unknown]] : [])];
    },
    draw: ({ xEnd, step, height: size, left, right }) => {
      const ticks = niceTicks(max, 2);
      const y = (value) => size - (value / ticks.at(-1)) * (size - TOP);
      const column = Math.max(3, Math.min(20, step * 0.62));
      return (
        <>
          <Grid ticks={ticks} y={y} left={left} right={right} />
          {Array.from({ length: past + horizon }, (_, index) => index - past + 1).map((offset) => {
            const week = weeks.get(offset);
            if (!week) return null;
            const x = xEnd(offset) - step / 2 - column / 2;
            const known = size - y(week.late);
            const lateHeight = size - y(week.late + week.expected);
            return (
              <g key={offset}>
                <path d={bar(x, y(week.due), column, size - y(week.due) - (lateHeight ? lateHeight + 2 : 0))} className="flow-column is-load" />
                {known > 0 && <rect x={x} y={size - known} width={column} height={known} className="flow-column is-late" />}
                {lateHeight > known && <rect x={x} y={size - lateHeight} width={column} height={lateHeight - known} className="flow-column is-late is-expected" />}
              </g>
            );
          })}
        </>
      );
    }
  };
}

const NOTE_WIDTH = 150;

/** Haftalık sayının alışılmış aralığı; dışına çıkan hafta halkayla ve sayısıyla işaretlenir. Çoğu haftası boş geçen sayıda aralık çizilmez. */
export function controlLane({ outlook, measure, past, height }) {
  const limits = outlook.control?.[measure];
  // Olağan aralık görünen haftalardan değil kaydın bütününden kurulur; kurulamamasının nedeni de orada aranır.
  const recorded = outlook.recent.map((week) => (measure === 'incoming' ? arrivedIn(outlook, week) : week.done));
  const values = recorded.slice(-past);
  const skipped = outlook.recent.length - values.length;
  const max = Math.max(limits?.high ?? 0, ...values);
  const signals = new Map((limits?.signals ?? []).map((signal) => [signal.index - skipped, signal]));
  const label = measure === 'incoming' ? 'Gelen iş' : 'Biten iş';
  return {
    id: `control-${measure}`, title: label, height,
    rows: (offset) => {
      const value = values[values.length - 1 + offset];
      const signal = signals.get(values.length - 1 + offset);
      return value !== undefined ? [[label, value ?? '—', measure === 'incoming' ? 'is-incoming' : 'is-done'], ...(limits ? [['Olağan aralık', usualRange(limits)]] : []), ...(signal ? [['Durum', signal.kind === 'spike' ? 'Olağan aralığın dışında' : 'Sekiz hafta aynı yanda']] : [])] : [[label, 'Kayıt yok']];
    },
    draw: ({ xEnd, step, height: size, left, right }) => {
      const ticks = niceTicks(max);
      const y = (value) => size - (value / ticks.at(-1)) * (size - TOP);
      const points = values.map((value, index) => [xEnd(index - values.length + 1) - step / 2, y(value)]);
      const spikes = [...signals].filter(([index, signal]) => signal.kind === 'spike' && points[index]);
      // Aralığın adı, işaretli haftanın bulunmadığı kenarda durur; iki kenar da doluysa ipucunda okunur.
      const free = (from, to) => !spikes.some(([index]) => points[index][0] > from && points[index][0] < to);
      const side = free(left, left + NOTE_WIDTH) ? 'start' : free(right - NOTE_WIDTH, right) ? 'end' : null;
      return (
        <>
          <Grid ticks={ticks} y={y} left={left} right={right} />
          {limits ? (
            <>
              <rect x={left} width={right - left} y={y(limits.high)} height={y(limits.low) - y(limits.high)} className="flow-usual" />
              <line x1={left} x2={right} y1={y(limits.center)} y2={y(limits.center)} className="flow-center" />
              {side && <text x={side === 'end' ? right - 6 : left + 6} y={y(limits.high) - 5} textAnchor={side} className="viz-label is-planned">{`Olağan aralık ${usualRange(limits)}`}</text>}
            </>
          ) : <text x={left + 6} y={TOP - 5} className="viz-label is-planned">{recorded.includes(null) ? 'Gelişi bilinmeyen haftalar var; olağan aralık hesaplanmaz' : 'Olağan aralık için çok seyrek'}</text>}
          <path d={path(points.map((point, index) => (values[index] == null ? null : point)))} className={`flow-measure is-${measure}`} />
          {points.map(([x, top], index) => {
            if (values[index] == null) return null; // Gelişi bilinmeyen hafta sıfır çizgisine konmaz.
            const signal = signals.get(index);
            return <circle key={index} cx={x} cy={top} r={signal ? 5.5 : 3} className={`flow-point is-${measure}${signal ? ' is-signal' : ''}`} />;
          })}
          {spikes.map(([index]) => <text key={index} x={points[index][0]} y={points[index][1] - 11} textAnchor="middle" className="viz-value">{values[index]}</text>)}
        </>
      );
    }
  };
}

const LOAD_STEPS = [1, 2, 4, 6];
const loadLevel = (weeks) => (weeks == null ? null : LOAD_STEPS.filter((step) => weeks >= step).length);

/** Kolların yükü: hücre, o hafta sonunda açık işin kolun kendi temposuyla kaç haftalık olduğudur. */
export function groupLane({ group, forecast, past, height = 26 }) {
  const { flow: { weeks, firstWeek } } = group.base;
  const pace = group.done || null;
  const at = (offset) => {
    if (offset > 0) return forecast?.[offset - 1]?.open[2] ?? null;
    const index = weeks.length - 1 + offset;
    return index >= firstWeek ? weeks[index].open : null;
  };
  return {
    id: `group-${group.id}`, title: group.name, height,
    rows: (offset) => {
      const open = at(offset);
      return [[group.name, open == null ? 'Kayıt yok' : `${whole(open)} iş${pace ? `, ${decimal(open / pace)} haftalık` : ''}`, null, group.id]];
    },
    draw: ({ xEnd, step, height: size }) => (
      <>
        {Array.from({ length: past + (forecast?.length ?? 0) }, (_, index) => index - past + 1).map((offset) => {
          const open = at(offset);
          const level = open == null || !pace ? null : loadLevel(open / pace);
          // Renk iş miktarıdır; öngörü rengi soldurmaz, hücreyi inceltir.
          const inset = offset > 0 ? size * 0.2 : 0;
          return <rect key={offset} x={xEnd(offset - 1) + 1} y={inset} width={Math.max(1, step - 2)} height={size - inset * 2} rx={Math.min(3, step / 4)} className={`flow-cell is-${level ?? 'none'}`} />;
        })}
      </>
    )
  };
}

/** Kişinin geçmişte bitirdiği ve ileride termini gelen işleri; kırmızı, sırası gelene kadar gecikecek olandır. */
export function personLane({ row, queue, horizon, finished, past, height = 30 }) {
  const cells = Array.from({ length: horizon }, (_, week) => ({ count: queue.dues.filter((due) => due === week).length, late: queue.late[week] }));
  const peak = Math.max(3, ...finished, ...cells.map((cell) => cell.count));
  return {
    id: `person-${row.id}`, title: row.person.name, height,
    rows: (offset) => offset > 0
      ? cells[offset - 1] ? [[row.person.name, `${cells[offset - 1].count} teslim${cells[offset - 1].late ? `, ${cells[offset - 1].late} gecikir` : ''}`]] : []
      : [[row.person.name, `${finished[finished.length - 1 + offset] ?? 0} iş bitirdi`]],
    draw: ({ xEnd, step, height: size }) => {
      const unit = (value) => (value / peak) * (size - 4);
      const column = Math.max(2, Math.min(22, step * 0.62));
      return (
        <>
          <line x1={xEnd(-past)} x2={xEnd(cells.length)} y1={size} y2={size} className="viz-grid" />
          {finished.slice(-past).map((value, index, list) => value > 0 && <path key={`g${index}`} d={bar(xEnd(index - list.length + 1) - step / 2 - column / 2, size - unit(value), column, unit(value))} className="flow-column is-done is-soft" />)}
          {cells.map(({ count, late }, index) => {
            if (!count) return null;
            const x = xEnd(index + 1) - step / 2 - column / 2;
            const fits = unit(count - late);
            return <g key={index}><path d={bar(x, size - fits, column, fits)} className="flow-column is-load" />{late > 0 && <path d={bar(x, size - unit(count), column, Math.max(1, unit(late) - (fits ? 1.5 : 0)))} className="flow-column is-late" />}</g>;
          })}
        </>
      );
    }
  };
}
