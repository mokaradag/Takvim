'use client';
import { useId, useMemo } from 'react';
import { Icons } from '../../components/icons.jsx';
import { RangeInput } from '../../components/RangeInput.jsx';
import { SearchableSelect } from '../../components/SearchableSelect.jsx';
import { Avatar } from '../../components/ui.jsx';
import { recovery } from '../../scheduling/flow/scenario.js';
import { chanceOf, percentOf, range, signed, signedPercent, whole } from './decisionText.js';
import { SCENARIO_LIMIT } from './useScenarios.js';

function Lever({ icon, label, value, text, ...input }) {
  const id = useId();
  const Icon = Icons[icon];
  return (
    <div className={`lever${Number(value) ? ' is-set' : ''}`}>
      <label htmlFor={id}><Icon size={15} aria-hidden="true" />{label}</label>
      <output htmlFor={id}>{text}</output>
      <RangeInput id={id} value={value} aria-valuetext={text} {...input} />
    </div>
  );
}

/** Ek iş sürgüsünün sonu, geçmişte görülen en büyük yığının iki katıdır; küçük ekipte de okunur kalır. */
const burstLimit = (drivers) => Math.max(20, Math.ceil((drivers.find((driver) => driver.id === 'burst')?.range[1] ?? 0) / 5) * 10);

/** Hazır başlangıçlar geçmişte görülen oynamadan kurulur; keyfî yüzde değildir. */
function presetsOf({ drivers }) {
  const byId = new Map(drivers.map((driver) => [driver.id, driver]));
  const rows = [
    byId.get('demand')?.range[1] > 0 && ['Gelen iş en yoğun dönemdeki gibi', { demand: byId.get('demand').range[1] }],
    byId.get('tempo')?.range[0] < 0 && ['Tempo en yavaş dönemdeki gibi', { tempo: byId.get('tempo').range[0] }],
    byId.get('burst') && [`Bir haftada ${byId.get('burst').range[1]} ek iş`, { burst: byId.get('burst').range[1] }],
    byId.get('away') && [`${byId.get('away').name ?? 'Bir kişi'} 4 hafta yok`, { away: [byId.get('away').person], awayWeeks: 4 }]
  ];
  return rows.filter(Boolean);
}

/** Yokluğu birlikte denenen kişiler; süre hepsi için ortaktır. Tempo, kişilerin biten işteki payı kadar düşer. */
function AwayPeople({ scenarios, horizon, people }) {
  const { shares, names, change, current: { assumption: { away, awayWeeks } } } = scenarios;
  const byId = useMemo(() => new Map(people.map((person) => [String(person.id), person])), [people]);
  const options = useMemo(() => [...shares].filter(([id]) => byId.has(id) && !away.includes(id)).sort((left, right) => right[1] - left[1])
    .map(([id, share]) => ({ value: id, label: names.get(id), keywords: [id, byId.get(id).employeeNo], description: `Biten işin ${percentOf(share)} payı`, icon: <Icons.User size={13} /> })), [shares, names, byId, away]);
  if (!options.length && !away.length) return null;
  const lost = Math.min(1, away.reduce((sum, id) => sum + (shares.get(id) ?? 0), 0));
  return (
    <div className={`lever${away.length ? ' is-set' : ''}`} role="group" aria-label="Yokluğu denenen kişiler">
      <span className="lever-label"><Icons.Users size={15} aria-hidden="true" />Yokluğu denenen kişiler</span>
      <output>{away.length ? `${awayWeeks} hafta` : 'Yok'}</output>
      {away.length > 0 && (
        <ul className="away-people">
          {away.map((id) => {
            const name = names.get(id) ?? 'Kişi';
            return (
              <li key={id}>
                <Avatar name={name} person={byId.get(id)} size="xs" /><span>{name}</span><small>{percentOf(shares.get(id) ?? 0)}</small>
                <button type="button" className="icon-btn" aria-label={`${name}: çıkar`} onClick={() => change({ away: away.filter((entry) => entry !== id), ...(away.length > 1 ? {} : { awayWeeks: 0 }) })}><Icons.Close size={12} /></button>
              </li>
            );
          })}
        </ul>
      )}
      {options.length > 0 && (
        <SearchableSelect value="" options={options} compact ariaLabel="Yokluğu denenecek kişi ekle" placeholder={away.length ? 'Kişi ekle' : 'Kişi seçin'} searchPlaceholder="Ad ya da sicil ile ara"
          onChange={(id) => change({ away: [...away, id], ...(awayWeeks ? {} : { awayWeeks: Math.min(4, horizon) }) })} />
      )}
      {away.length > 0 && <>
        <RangeInput aria-label="Yokluk süresi" aria-valuetext={`${awayWeeks} hafta`} min={1} max={horizon} value={Math.min(horizon, awayWeeks)} onChange={(event) => change({ awayWeeks: Number(event.target.value) })} />
        <small className="lever-note">Bu süre boyunca tempo {percentOf(lost)} azalır.</small>
      </>}
    </div>
  );
}

export function ScenarioLevers({ scenarios, horizon, people }) {
  const { current, results, selected, change } = scenarios;
  const { assumption } = current;
  const presets = presetsOf(scenarios);
  return (
    <div className="levers" data-tour="karar.kollar">
      <div className="levers-tabs" data-tour="karar.senaryolar" role="group" aria-label="Senaryolar">
        {results.map((result) => (
          <button key={result.index} type="button" className={result.index === selected ? 'is-active' : undefined} aria-pressed={result.index === selected} onClick={() => scenarios.select(result.index)}>{result.name}</button>
        ))}
        {results.length < SCENARIO_LIMIT && <button type="button" onClick={scenarios.add} aria-label="Senaryo ekle" title="Senaryo ekle"><Icons.Plus size={14} /></button>}
      </div>
      <Lever icon="Inbox" label="Gelen iş" value={assumption.demand} min={Math.min(-50, assumption.demand)} max={Math.max(100, assumption.demand, ...presets.map(([, values]) => values.demand ?? 0))} step={1} origin={0} text={assumption.demand ? signedPercent(assumption.demand) : 'Bugünkü gibi'} onChange={(event) => change({ demand: Number(event.target.value) })} />
      <Lever icon="Activity" label="Tempo" value={assumption.tempo} min={-100} max={Math.max(100, assumption.tempo)} step={1} origin={0} text={assumption.tempo ? signedPercent(assumption.tempo) : 'Bugünkü gibi'} onChange={(event) => change({ tempo: Number(event.target.value) })} />
      <Lever icon="Layers" label="Tek seferlik ek iş" value={assumption.burst} min={0} max={Math.max(assumption.burst, burstLimit(scenarios.drivers))} step={1} text={assumption.burst ? `${assumption.burst} iş, ${assumption.burstWeek}. hafta` : 'Yok'} onChange={(event) => change({ burst: Number(event.target.value) })} />
      {assumption.burst > 0 && <Lever icon="Calendar" label="Ek işin haftası" value={Math.min(horizon, assumption.burstWeek)} min={1} max={horizon} text={`${assumption.burstWeek}. hafta`} onChange={(event) => change({ burstWeek: Number(event.target.value) })} />}
      <AwayPeople scenarios={scenarios} horizon={horizon} people={people} />
      {presets.length > 0 && (
        <div className="levers-presets" data-tour="karar.hazir"><span>Geçmişten başlangıçlar</span>
          {presets.map(([name, patch]) => <button key={name} type="button" onClick={() => scenarios.start(patch)}>{name}</button>)}
        </div>
      )}
      <div className="levers-foot">
        <button type="button" className="btn ghost sm" disabled={current.neutral} onClick={() => scenarios.start({})}><Icons.Undo size={13} />Sıfırla</button>
        {results.length > 1 && <button type="button" className="btn ghost sm" onClick={scenarios.remove}><Icons.Trash size={13} />Kaldır</button>}
      </div>
    </div>
  );
}

/** Bugünkü gidiş ile senaryoların sonuçları yan yana; fark ayrıca yazılır. */
export function ScenarioTable({ outlook, scenarios, target }) {
  const active = scenarios.results.filter((result) => result.forecast);
  const columns = [{ name: 'Bugünkü gidiş', forecast: outlook.forecast, base: true }, ...active];
  const base = outlook.forecast.at(-1).open[2];
  const rows = [
    ['Açık iş (orta değer)', ({ forecast, base: first }) => [whole(forecast.at(-1).open[2]), first ? null : signed(whole(forecast.at(-1).open[2]) - whole(base))]],
    ['%80 aralık', ({ forecast }) => [range(forecast.at(-1).open)]],
    ['Haftalık biten iş', ({ forecast }) => [whole(forecast.at(-1).weeklyDone)]],
    [`Açık işin en çok ${target} olma olasılığı`, ({ forecast }) => [chanceOf(recovery(forecast, target).probability)]]
  ];
  return (
    <div className="scenario-table" role="region" tabIndex={0} aria-label="Senaryo karşılaştırması">
      <table>
        <thead><tr><th scope="col">{outlook.forecast.length} hafta sonra</th>{columns.map((column) => <th scope="col" key={column.name}><i className={`viz-key ${column.base ? 'is-forecast' : 'is-scenario'}`} aria-hidden="true" />{column.name}</th>)}</tr></thead>
        <tbody>{rows.map(([label, read]) => <tr key={label}><th scope="row">{label}</th>{columns.map((column) => { const [value, delta] = read(column); return <td key={column.name}>{value}{delta && <small>{delta}</small>}</td>; })}</tr>)}</tbody>
      </table>
    </div>
  );
}

const goalRows = ({ target, chance, tempo, reached }) => [
  ['Bugünkü gidişle', chance.probability, 'is-forecast'],
  ...(chance.probability < 0.8 && tempo ? [[`Tempo ${signedPercent(tempo.percent)} olursa`, tempo.probability, 'is-scenario']] : [])
].map(([label, share, tone]) => ({ label, share, tone, text: `${label}, açık işin ${target} ${reached ? 'düzeyinde kalma' : 'düzeyine inme'} olasılığı ${chanceOf(share)}` }));

/** Toparlanma: hedefe %80 olasılıkla inmek için gereken tempo. */
export function RecoveryPlan({ outlook, goal }) {
  const id = useId();
  const { target, setTarget, chance, tempo, reached } = goal;
  return (
    <div className="recovery">
      <div className="recovery-goal">
        <label htmlFor={id}>Açık iş hedefi</label><output htmlFor={id}>{target}</output>
        <RangeInput id={id} min={0} max={Math.max(outlook.open.length, target)} value={target} onChange={(event) => setTarget(Number(event.target.value))} />
      </div>
      <ul>
        {goalRows(goal).map(({ label, share, tone, text }) => (
          <li key={label} className={tone}>
            <span>{label}</span><b>{chanceOf(share)}</b>
            <span className="recovery-bar" role="img" aria-label={text}><i style={{ width: `${share * 100}%` }} /><u /></span>
          </li>
        ))}
      </ul>
      <p>
        {reached ? 'Açık iş bugün bu düzeyde; olasılık orada kalmanın olasılığıdır. ' : chance.week ? `Orta yol bu düzeye ${chance.week}. haftada iniyor. ` : ''}
        {chance.probability < 0.8 && !tempo ? `Denenen tempo aralığında %80 olasılığa ulaşılamıyor; ${reached ? '' : 'hedefi yükseltin ya da '}gelen işi azaltmayı deneyin.` : 'Dik çizgi %80 olasılığı gösterir.'}
      </p>
    </div>
  );
}
