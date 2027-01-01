'use client';
import { Icons } from '../../components/icons.jsx';
import { StatusIcon } from '../../components/ui.jsx';
import { fmt } from '../../scheduling/dates/index.js';
import { getStatus } from '../../scheduling/metrics/index.js';
import { similarItems } from '../../scheduling/flow/deadlines.js';
import { reasonText } from '../../scheduling/flow/outlook.js';
import { EmptyNote, TaskMark, useCategoryRows, useDrawnPart, useFit, useHome, useSize } from '../dashboard/widgets/parts.jsx';
import { BREAKDOWNS } from './decisionScope.js';
import { chanceOf, decimal, lacksDueDates, percentOf, signed, signedPercent, whole } from './decisionText.js';
import { controlLane, flowLane, openLane } from './flowLanes.jsx';
import { TimeChart } from './TimeChart.jsx';

/** Grafiğe sığan geçmiş: geniş alanda yarım yıl, telefonda üç ay. */
const pastFor = (width) => (width < 480 ? 12 : 26);

export function Insufficient({ outlook }) {
  return <div className="decision-missing"><EmptyNote missing>Yetersiz veri</EmptyNote>{outlook.readiness.reasons.map((reason) => <p key={reason.id}>{reasonText(reason)}</p>)}</div>;
}

export function OutlookChart({ model, scenario = null, scenarioName, target = null }) {
  const { today } = useHome();
  const [ref, width] = useSize();
  const { outlook } = model;
  if (outlook.flow.firstWeek >= outlook.flow.weeks.length) return <Insufficient outlook={outlook} />;
  const past = pastFor(width);
  return (
    <div className="decision-chart" ref={ref}>
      {width > 0 && <TimeChart past={past} horizon={outlook.forecast?.length ?? 0} today={today} label="Açık iş: geçmiş haftalar ve öngörü. Haftalar arasında sol ve sağ ok tuşlarıyla gezinin."
        lanes={[openLane({ outlook, scenario, scenarioName, past, target })]} />}
    </div>
  );
}

export function RatesChart({ model }) {
  const { today } = useHome();
  const [ref, width] = useSize();
  const { outlook } = model;
  const past = pastFor(width);
  useDrawnPart('past', past);
  return (
    <div className="decision-chart" ref={ref}>
      {width > 0 && <TimeChart past={past} horizon={outlook.forecast?.length ?? 0} today={today} label="Haftalara göre gelen ve biten iş" lanes={[flowLane({ outlook, past })]} />}
    </div>
  );
}

export function ChangeChart({ model }) {
  const { today } = useHome();
  const [ref, width] = useSize();
  const { outlook } = model;
  const past = Math.min(pastFor(width), outlook.recent.length);
  useDrawnPart('past', past);
  if (!outlook.control) return <Insufficient outlook={outlook} />;
  return (
    <div className="decision-chart" ref={ref}>
      {width > 0 && <TimeChart past={past} horizon={0} today={today} gap={28} label="Haftalık gelen ve biten işin olağan aralığı"
        lanes={['incoming', 'done'].map((measure) => controlLane({ outlook, measure, past }))} />}
    </div>
  );
}

const riskTone = (value) => (value >= 0.5 ? 'is-high' : value >= 0.25 ? 'is-some' : 'is-low');
const dueNote = (item) => (item.due === 0 ? 'bugün' : item.due === 1 ? 'yarın' : `${item.due} gün`);

/** Olasılık çizgisi: nokta tahmin, kalın bölüm %80 aralık. */
function Likelihood({ risk }) {
  return (
    <span className={`likelihood ${riskTone(risk.probability)}`} aria-hidden="true">
      <i style={{ left: `${risk.low * 100}%`, right: `${100 - risk.high * 100}%` }} />
      <b style={{ '--at': `${risk.probability * 100}%` }} />
    </span>
  );
}

export function RiskList({ model, large = false }) {
  const { today, openTask } = useHome();
  const { rows } = model;
  const fit = useCategoryRows(rows, large, 46, 6);
  if (!rows.length) return lacksDueDates(model.outlook) ? <EmptyNote missing>Açık işlerin hiçbirinde termin yok.</EmptyNote> : <EmptyNote>Termini yaklaşan açık iş yok.</EmptyNote>;
  return (
    <><ul className={large ? "risk-list is-large" : "risk-list"} ref={fit.ref}>
      {fit.rows.map(({ item, risk }) => (
        <li key={item.task.id}>
          <button type="button" className="risk-task" onClick={() => openTask(item.task)}>
            <StatusIcon id={getStatus(item.task, today).id} />
            <span><b>{item.task.task}</b><small>{fmt(item.task.targetFinish)}, {dueNote(item)} · {(item.task.sorumlu || []).join(', ') || (item.task.assigneeCount ? 'Sorumlu bilgisi görünmüyor' : 'Sorumlusu yok')}</small></span>
          </button>
          {risk ? (
            <TaskMark
              className="risk-evidence" title={`${item.task.task}: benzer işler`} items={() => similarItems(model.outlook.history, item, risk).map((row) => row.task)}
              find={(current) => {
                const row = current.outlook.risks.find((entry) => entry.item.task.id === item.task.id);
                return row?.risk ? similarItems(current.outlook.history, row.item, row.risk).map((entry) => entry.task) : [];
              }}
              label={`Gecikme olasılığı ${chanceOf(risk.probability)}, aralık ${chanceOf(risk.low)}–${chanceOf(risk.high)}; benzer işleri göster`}
              summary={<p>Bu işe {item.planned ? 'tekrarlayan iş olarak ' : ''}benzeyen ve terminine {risk.left} iş günü kala açık olan <b>{risk.size}</b> işin <b>{risk.late}</b> tanesi gecikti. Genel oran dört gözlem ağırlığıyla eklendi.</p>}
            >
              <Likelihood risk={risk} /><em>{chanceOf(risk.probability)}</em>
            </TaskMark>
          ) : <span className="risk-evidence is-missing">Benzer iş yok</span>}
        </li>
      ))}
    </ul>{fit.pagination}</>
  );
}

export function AgingList({ model, large = false }) {
  const { openTask } = useHome();
  const { rows } = model;
  const fit = useCategoryRows(rows, large, 40, 6);
  useDrawnPart('rows', fit.rows);
  if (!rows.length) return model.outlook.open.length ? <EmptyNote missing>Geldiği gün bilinmeyen işin yaşı hesaplanamaz.</EmptyNote> : <EmptyNote>Yaşı izlenecek iş yok.</EmptyNote>;
  const max = Math.max(...fit.rows.map((row) => Math.max(row.age, row.half ?? 0, row.most ?? 0))) * 1.06;
  const at = (value) => `${(value / max) * 100}%`;
  return (
    <div className={`age-list${large ? ' is-large' : ''}`} ref={fit.ref}>
      <ul>
        {fit.rows.map((row) => (
          <li key={row.item.task.id}>
            <button type="button" onClick={() => openTask(row.item.task)} aria-label={`${row.item.task.task}: ${row.lowerBound ? 'en az ' : ''}${row.age} iş günüdür açık${row.share == null ? '' : `, benzer işlerin ${percentOf(row.share)} payı bu kadar sürdü`}`}>
              <span className="age-name">{row.item.task.task}</span>
              <span className="age-track">
                {row.half != null && <i className="is-half" style={{ width: at(row.half) }} />}
                {row.most != null && <i className="is-most" style={{ left: at(row.half ?? 0), width: at(row.most - (row.half ?? 0)) }} />}
                <b className={row.unusual ? 'is-unusual' : undefined} style={{ width: at(row.age) }} />
              </span>
              <em>{row.age}{row.lowerBound && '+'} gün</em>
              {large && <small>{row.share == null ? 'karşılaştırma yok' : row.unusual ? `benzerlerin ${percentOf(row.share)} payı bu kadar sürdü` : 'olağan'}</small>}
            </button>
          </li>
        ))}
      </ul>{fit.pagination}
    </div>
  );
}

const PRESSURE = Object.freeze({
  growing: ['birikiyor', 'TrendUp'], shrinking: ['eriyor', 'ArrowDown'], steady: ['dengede', 'Minus'], unknown: ['yetersiz veri', 'Info']
});

/** Kollar: açık iş kaç haftalık, net akış sıfırın hangi yanında? */
export function PressureList({ model, large = false }) {
  const { groups, breakdown, breakdowns, setBreakdown } = model;
  const fit = useFit(groups, { rowHeight: 50, fallback: 5, large, reserved: 34 });
  if (!groups.length) return <EmptyNote missing>Karşılaştırılacak ikinci bir kol yok.</EmptyNote>;
  const reach = Math.max(1, ...groups.filter((group) => group.net != null).map((group) => Math.max(Math.abs(group.low), Math.abs(group.high))));
  const longest = Math.max(1, ...groups.map((group) => group.weeksOfWork ?? 0));
  const at = (value) => `${50 + (value / reach) * 48}%`;
  return (
    <div className={large ? "pressure is-large" : "pressure"} ref={fit.ref}>
      <div className="pressure-head">
        <select className="input" aria-label="Karşılaştırma" value={breakdown} onChange={(event) => setBreakdown(event.target.value)}>{breakdowns.map((id) => <option key={id} value={id}>{BREAKDOWNS[id].label}</option>)}</select>
        <span aria-hidden="true">Açık iş, kendi temposuyla</span><span aria-hidden="true"><i>eriyor</i><i>birikiyor</i></span><span />
      </div>
      <ul>
        {fit.rows.map((group) => {
          const [word, icon] = PRESSURE[group.state];
          const Icon = Icons[icon];
          return (
            <li key={group.id} className={`is-${group.state}`}>
              <TaskMark title={group.name} items={group.base.open.map((item) => item.task)} find={(current) => current.groups.find((entry) => entry.id === group.id)?.base.open.map((item) => item.task) ?? []} label={`${group.name}: ${group.open} açık iş${group.weeksOfWork == null ? '' : `, ${decimal(group.weeksOfWork)} haftalık`}; ${word}${group.net == null ? '' : `, haftada ${signed(group.net)}`}`}
                summary={group.net == null ? <p>{group.done == null ? 'Kayıtlar on iki haftadan kısa; net akış hesaplanmaz.' : `Haftada ${decimal(group.done)} iş bitti; bazı işlerin geldiği gün yazılı olmadığından net akış bilinmiyor.`}</p> : <p>Haftada {decimal(group.incoming)} iş geldi, {decimal(group.done)} iş bitti. Net akış {signed(group.net)} ({signed(group.low)} ile {signed(group.high)} arası).</p>}>
                <span className="pressure-name">{group.name}</span>
                <span className="pressure-load"><i style={{ '--share': (group.weeksOfWork ?? 0) / longest }} /><em>{group.weeksOfWork == null ? '—' : `${decimal(group.weeksOfWork)} hafta`}</em></span>
                <span className="pressure-net">{group.net != null && <><i style={{ left: at(group.low), right: `calc(100% - ${at(group.high)})` }} /><b style={{ left: at(group.net) }} /></>}</span>
                <span className="pressure-word"><Icon size={13} aria-hidden="true" />{word}</span>
              </TaskMark>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const DRIVERS = Object.freeze({
  demand: ['Gelen iş', ([low, high]) => `${signedPercent(low)} ile ${signedPercent(high)}`], tempo: ['Tamamlama temposu', ([low, high]) => `${signedPercent(low)} ile ${signedPercent(high)}`],
  burst: ['Tek seferlik ek iş', ([, high]) => `${high} iş`], away: ['Bir kişinin yokluğu', ([, high]) => `${high} hafta`]
});

/** Duyarlılık: her çubuk, tek bir varsayımın geçmişte görülen iki ucuna çekilmesidir. */
export function DriversChart({ model }) {
  const { drivers, base } = model;
  if (!drivers.length) return <EmptyNote missing>Duyarlılık için yeterli geçmiş yok.</EmptyNote>;
  const values = drivers.flatMap((driver) => driver.outcomes);
  const low = Math.min(base, ...values);
  const span = Math.max(1, Math.max(base, ...values) - low);
  const at = (value) => ((value - low) / span) * 100;
  return (
    <ul className="drivers">
      {drivers.map((driver) => {
        const [name, text] = DRIVERS[driver.id];
        const [from, to] = [Math.min(...driver.outcomes), Math.max(...driver.outcomes)];
        return (
          <li key={driver.id}>
            <span className="drivers-name"><b>{name}</b><small>{driver.name ? `${driver.name}, ` : ''}{text(driver.range)}</small></span>
            <span className="drivers-track">
              <i style={{ left: `${at(from)}%`, width: `${at(to) - at(from)}%` }} />
              <u style={{ left: `${at(base)}%` }} />
            </span>
            <em>{whole(from)}–{whole(to)}</em>
          </li>
        );
      })}
    </ul>
  );
}
