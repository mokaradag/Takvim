'use client';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Icons } from '../../components/icons.jsx';
import { Segmented } from '../../components/Segmented.jsx';
import { StickyTop } from '../../components/StickyTop.jsx';
import { useDismissableMenu } from '../../hooks/useDismissableMenu.js';
import { forecastFlow } from '../../scheduling/flow/forecast.js';
import { hasKnownArrivals, hasUnknownArrivals } from '../../scheduling/flow/outlook.js';
import { Legend, useHome, useSize } from '../dashboard/widgets/parts.jsx';
import { WidgetPage } from '../dashboard/WidgetPage.jsx';
import { AskAssistant } from './AskAssistant.jsx';
import { BalancePart, Frontier, balanceAnswer, limitsText, useBalanceRequest } from './BalancePanel.jsx';
import { decisionPage } from './decisionCatalog.js';
import { DecisionHost } from './DecisionHost.jsx';
import { LANES, resolveLanes } from './decisionLayouts.js';
import { BREAKDOWNS } from './decisionScope.js';
import { changeAnswer, changeSignals, outlookAnswer, pressureAnswer, riskAnswer, weekLabel } from './decisionText.js';
import { AREAS, DECISION_VIEWS, MAIN_QUESTIONS } from './decisionViews.jsx';
import { deliveryLane, flowLane, groupLane, openLane, personLane, weekOffset } from './flowLanes.jsx';
import { ScenarioLevers } from './ScenarioPanel.jsx';
import { TimeChart } from './TimeChart.jsx';

const PAST_WEEKS = 26;
const PAST_NARROW = 10;
const BALANCE_WEEKS = 8;
const GROUP_LIMIT = 8;

function LaneMenu({ lanes, chosen, offered, onChange }) {
  const ref = useRef(null);
  const trigger = useRef(null);
  useDismissableMenu(ref, trigger);
  return (
    <details className="lane-menu" ref={ref}>
      <summary ref={trigger} data-tour="karar.katman" className="btn ghost sm"><Icons.Layers size={13} aria-hidden="true" />Katmanlar</summary>
      <div data-tour="karar.katmanlar" role="group" aria-label="Çizimin katmanları">
        {LANES.filter(([id]) => offered.includes(id)).map(([id, label]) => (
          <label key={id}>
            <input type="checkbox" checked={lanes.includes(id)} disabled={id === 'open'} onChange={() => onChange((lanes.includes(id) ? lanes.filter((item) => item !== id) : [...lanes, id]).join(','))} />{label}
          </label>
        ))}
        {chosen && <button type="button" className="btn ghost sm" onClick={() => { trigger.current.focus(); onChange(''); }}><Icons.Undo size={13} aria-hidden="true" />Önerilene dön</button>}
      </div>
    </details>
  );
}

/** Kişinin son haftalarda bitirdiği işler; dengeleme satırlarının geçmişi. */
function finishedByPerson(items, past) {
  const rows = new Map();
  for (const { task, finish } of items) {
    if (finish == null || weekOffset(finish) <= -past) continue;
    for (const id of task.assigneeIds || []) {
      if (!rows.has(String(id))) rows.set(String(id), new Array(past).fill(0));
      rows.get(String(id))[past - 1 + weekOffset(finish)] += 1;
    }
  }
  return rows;
}

/** Haftanın arkasındaki işler: geçmişte bitenler, ileride termini gelen açık işler. Bugün teslim edilecek iş, bugün biten haftadadır. */
function weekTasks(items, problem) {
  const weeks = new Map();
  for (const { task, finish, due } of items) {
    const offset = finish != null ? weekOffset(finish) : !problem && due != null && due >= 0 ? weekOffset(due) : null;
    if (offset == null) continue;
    if (!weeks.has(offset)) weeks.set(offset, []);
    weeks.get(offset).push(task);
  }
  if (problem) {
    const unique = new Set();
    for (const { item, week } of problem.jobs) {
      if (unique.has(item.task.id)) continue;
      unique.add(item.task.id);
      if (!weeks.has(week + 1)) weeks.set(week + 1, []);
      weeks.get(week + 1).push(item.task);
    }
  }
  return weeks;
}

function useWeeks(items, problem = null) {
  const { today, openDetail } = useHome();
  const weeks = useMemo(() => weekTasks(items, problem), [items, problem]);
  const kindOf = (offset) => {
    if (offset > 0) return problem && offset === 1 ? 'gecikenler ve ilk haftanın teslimleri' : 'termini gelen açık işler';
    const waiting = weeks.get(offset).filter((task) => task.status !== 'done').length;
    if (!waiting) return 'biten işler';
    return waiting === weeks.get(offset).length ? 'bugün teslim edilecek işler' : 'biten ve bugün teslim edilecek işler';
  };
  const noteOf = (offset, tasks) => {
    if (offset > 0) return `Termini gelen ${tasks.length} işi aç`;
    const waiting = tasks.filter((task) => task.status !== 'done').length;
    const done = tasks.length - waiting;
    return `${[done && `Biten ${done}`, waiting && `${done ? 'bugün' : 'Bugün'} teslim edilecek ${waiting}`].filter(Boolean).join(', ')} işi aç`;
  };
  return {
    note: (offset) => (weeks.has(offset) ? noteOf(offset, weeks.get(offset)) : null),
    open: (offset, element) => openDetail(
      `${weekLabel(today, offset * 7)}: ${kindOf(offset)}`, weeks.get(offset), { current: element },
      (next) => {
        if (next.today.getTime() !== today.getTime()) return [];
        const source = problem ? next.balance : next.outlook;
        if (problem && !source.problem) return [];
        return weekTasks(source.items, source.problem).get(offset) ?? [];
      }
    )
  };
}

const CHART_LABEL = 'Haftalar arasında sol ve sağ ok tuşlarıyla gezinin, Enter o haftanın işlerini açar.';

function FlowCanvas({ mode, lanes, onPast }) {
  const { outlook, groups, today, horizon, scenarios, goal } = useHome();
  const [ref, width] = useSize();
  const narrow = width < 640;
  const past = narrow ? PAST_NARROW : PAST_WEEKS;
  useLayoutEffect(() => onPast(past), [onPast, past]);
  const left = narrow ? 34 : 164;
  const week = useWeeks(outlook.items);
  const scenario = mode === 'scenario' ? scenarios.current.forecast : null;
  const loads = useMemo(() => (lanes.includes('groups') && mode === 'forecast' ? [...groups].sort((a, b) => Number(b.state === 'growing') - Number(a.state === 'growing') || (b.net ?? 0) - (a.net ?? 0)).slice(0, GROUP_LIMIT).map((group) => ({
    group, forecast: group.base.fit ? forecastFlow(group.base.fit, group.base.options) : null
  })) : []), [groups, lanes, mode]);
  const list = [
    openLane({ outlook, scenario, scenarioName: scenarios.current.name, past, height: mode === 'scenario' ? 372 : 210, target: mode === 'scenario' ? goal.target : null }),
    lanes.includes('flow') && flowLane({ outlook, past, height: 86, scenario }),
    lanes.includes('delivery') && mode === 'forecast' && deliveryLane({ outlook, past, horizon, height: 78 }),
    ...loads.map(({ group, forecast }) => groupLane({ group, forecast, past, height: 24 }))
  ].filter(Boolean);
  return (
    <div className={`course-canvas is-${mode}`} ref={ref} style={{ '--left': `${left}px` }}>
      {width > 0 && <TimeChart lanes={list} past={past} horizon={outlook.forecast || lanes.includes('delivery') || loads.some((row) => row.forecast) ? horizon : 0} today={today} week={week} fill={false} gap={20} left={left} names={narrow ? 'above' : 'beside'} label={`Geçmişten geleceğe iş akışı. ${CHART_LABEL}`} />}
    </div>
  );
}

function BalanceCanvas({ proposed }) {
  const { balance, today } = useHome();
  const [ref, width] = useSize();
  const narrow = width < 640;
  const past = narrow ? PAST_NARROW : PAST_WEEKS;
  const left = narrow ? 118 : 164;
  const { items } = balance;
  const finished = useMemo(() => finishedByPerson(items, past), [items, past]);
  const week = useWeeks(items, balance.problem);
  const none = new Array(past).fill(0);
  return (
    <div className="course-canvas is-balance" ref={ref} style={{ '--left': `${left}px` }}>
      {width > 0 && <TimeChart past={past} horizon={BALANCE_WEEKS} today={today} week={week} fill={false} gap={12} left={left} names="beside" label={`Kişilerin bitirdiği ve sıradaki işleri. ${CHART_LABEL}`}
        lanes={balance.plan.rows.map((row) => personLane({ row, queue: proposed ? row.after : row.before, horizon: BALANCE_WEEKS, past, finished: finished.get(row.id) ?? none }))} />}
    </div>
  );
}

function answersOf(data, mode) {
  if (mode === 'balance') return [['Users', balanceAnswer(data.balance)], ['Info', limitsText(data.balance)]].filter(([, text]) => text);
  if (mode === 'scenario') return [['Sliders', DECISION_VIEWS.scenario.finding({ outlook: data.outlook, current: data.scenarios.current })]];
  const upper = ['manager', 'director', 'sector'].includes(data.level);
  return [
    ['TrendUp', outlookAnswer(data.outlook)], ['Alert', riskAnswer(data.outlook)],
    upper && data.groups.length > 1 && ['Hierarchy', pressureAnswer(data.groups, BREAKDOWNS[data.breakdown].noun, data.ungrouped)],
    !upper && changeSignals(data.outlook).length > 0 && ['Points', changeAnswer(data.outlook, data.today)]
  ].filter(Boolean);
}

/** Yalnız çizilenler: öngörü ya da senaryo yoksa adı da yazılmaz. */
const legendOf = (mode, lanes, { outlook, scenarios }, past) => (mode === 'balance' ? [['is-done', 'Bitirdiği iş'], ['is-load', 'Termini gelen'], ['is-late', 'Gecikecek iş']] : [
  ['is-open', 'Gözlenen'],
  ...(outlook.forecast ? [['is-forecast', mode === 'scenario' ? 'Bugünkü gidiş' : 'Öngörü']] : []),
  ...(mode === 'scenario' ? [...(scenarios.current.forecast ? [['is-scenario', 'Senaryo']] : []), ['is-goal', 'Hedef']] : outlook.forecast ? [['is-band', '%50 ve %80 aralık']] : []),
  ...(lanes.includes('flow') ? [...(outlook.forecast || hasKnownArrivals(outlook, past) ? [['is-incoming', 'Gelen']] : []), ['is-done', 'Biten'], ...(hasUnknownArrivals(outlook, past) ? [['is-unknown', 'Gelişi bilinmeyen']] : [])] : []),
  ...(mode === 'forecast' && lanes.includes('delivery') ? [['is-load', 'Termini gelen'], ['is-late', 'Geciken ya da gecikmesi beklenen']] : []),
  ...(mode === 'forecast' && lanes.includes('groups') ? [['is-heat', 'Kolun kaç haftalık işi var, az → çok']] : [])
]);

const MODE_ICONS = Object.freeze({ forecast: 'TrendUp', scenario: 'Sliders', balance: 'Users' });
const BOARD_TITLES = Object.freeze({ forecast: 'Kanıtlar', scenario: 'Senaryonun sonucu', balance: 'Öneriler' });

function BalanceSide({ data, proposed, onProposed }) {
  return (
    <div className="course-balance">
      <Segmented label="Dağılım" value={proposed} onChange={onProposed} options={[[false, 'Bugün', Icons.Calendar], [true, 'Öneri', Icons.Lightbulb]]} />
      <Frontier balance={data.balance} />
      <p>Herkes işini termin sırasıyla ve kendi temposuyla yapar. Birim iş sayısıdır, saat değildir.</p>
    </div>
  );
}

/** Ufuk: geçmiş, bugün ve gelecek tek zaman çizgisinde; varsayım ve dengeleme aynı çizimi değiştirir. */
export function HorizonLayout({ scope, data, area, areas, onArea, arrival, catalog, layout, onLayoutChange, lanes: laneChoice, onLanesChange, ...board }) {
  const [proposed, setProposed] = useState(true);
  const [past, setPast] = useState(PAST_WEEKS);
  useBalanceRequest(data.balance, area === 'balance');
  const lanes = useMemo(() => resolveLanes(laneChoice, data.level), [laneChoice, data.level]);
  // Verisi olmayan katman ne çizilir ne de menüde sunulur; kullanıcının seçimi yine de korunur.
  const offered = useMemo(() => {
    const drawable = { groups: data.groups.length > 1, delivery: data.outlook.items.some((item) => item.due != null) };
    return LANES.map(([id]) => id).filter((id) => drawable[id] ?? true);
  }, [data.groups, data.outlook]);
  const drawn = useMemo(() => lanes.filter((id) => offered.includes(id)), [lanes, offered]);
  const recorded = data.outlook.flow.firstWeek < data.outlook.flow.weeks.length;
  const solved = data.balance.plan;
  const side = area === 'scenario' ? <ScenarioLevers scenarios={data.scenarios} horizon={data.horizon} people={data.people} />
    : area === 'balance' && solved ? <BalanceSide data={data} proposed={proposed} onProposed={setProposed} /> : null;
  const [[, answer], ...details] = answersOf(data, area);
  return (
    <div className={`course-page is-${area}`}>
      <StickyTop>
        {scope}
        <header className="course-head" data-tour="karar.baslik">
          <h2>{answer}</h2>
          {areas.length > 1 && <Segmented label="Görünüm" mark="karar.alan" value={area} onChange={onArea} options={AREAS.filter(([id]) => areas.includes(id)).map(([id, label]) => [id, label, Icons[MODE_ICONS[id]]])} />}
        </header>
      </StickyTop>
      <DecisionHost data={data}>
        {details.length > 0 && (
          <div className="course-answers" data-tour="karar.yanitlar">
            {details.map(([icon, text]) => { const Icon = Icons[icon]; return <p key={icon}><Icon size={15} aria-hidden="true" />{text}</p>; })}
          </div>
        )}
        {(recorded || area === 'balance') && (
          <div className={`course-main${side ? ' has-side' : ''}`}>
            <div className="course-surface" data-tour="karar.cizim">
              {area === 'balance' ? <BalancePart balance={data.balance}><BalanceCanvas proposed={proposed} /></BalancePart> : <FlowCanvas mode={area} lanes={drawn} onPast={setPast} />}
              <footer>
                <Legend items={area === 'balance' && !solved ? [] : legendOf(area, drawn, data, past)} />
                {area !== 'balance' && <LaneMenu lanes={lanes} chosen={laneChoice} offered={area === 'scenario' ? ['open', 'flow'] : offered} onChange={onLanesChange} />}
                <AskAssistant data={data} question={MAIN_QUESTIONS[area]} className="btn ghost sm" />
              </footer>
            </div>
            {side && <aside className="course-side" aria-label={area === 'scenario' ? 'Varsayımlar' : 'Taşıma seçenekleri'}>{side}</aside>}
          </div>
        )}
      </DecisionHost>
      <div className="board-page">
        <WidgetPage data={data} catalog={catalog} views={DECISION_VIEWS} page={decisionPage('ufuk', area)} layout={layout} onLayoutChange={onLayoutChange} arrival={arrival} head={<div><h2>{BOARD_TITLES[area]}</h2></div>} {...board} />
      </div>
    </div>
  );
}
