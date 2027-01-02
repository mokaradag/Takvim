'use client';
import { Icons } from '../../components/icons.jsx';
import { StickyTop } from '../../components/StickyTop.jsx';
import { WidgetPage } from '../dashboard/WidgetPage.jsx';
import { AskAssistant } from './AskAssistant.jsx';
import { balanceAnswer, useBalanceRequest } from './BalancePanel.jsx';
import { decisionPage } from './decisionCatalog.js';
import { outlookAnswer } from './decisionText.js';
import { AREAS, DECISION_VIEWS, MAIN_QUESTIONS } from './decisionViews.jsx';
import { ScenarioLevers } from './ScenarioPanel.jsx';

const TAB_ICONS = Object.freeze({ forecast: 'TrendUp', scenario: 'Sliders', balance: 'Users' });

const headlineOf = (area, data) => (area === 'forecast' ? outlookAnswer(data.outlook) : area === 'balance' ? balanceAnswer(data.balance)
  : DECISION_VIEWS.scenario.finding({ outlook: data.outlook, current: data.scenarios.current }));

/** Pano: bilinen bileşen panosu; her alanın düzeni ayrı saklanır. */
export function BoardLayout({ scope, data, area, areas, onArea, ...board }) {
  const page = decisionPage('pano', area);
  useBalanceRequest(data.balance, area === 'balance');
  // Ana sorunun bileşeni panodaysa yanıtı kendi başlığındadır; aynı cümle üstte yinelenmez.
  const answered = board.catalog.layoutFor(board.layout, page).some((item) => item.id === MAIN_QUESTIONS[area]);
  return (
    <div className={`decision-board is-${area}`}>
      <StickyTop>
        {scope}
        {areas.length > 1 && (
          <div className="decision-tabs" data-tour="karar.alanlar" role="group" aria-label="Karar Destek alanları">
            {AREAS.filter(([id]) => areas.includes(id)).map(([id, label]) => {
              const Icon = Icons[TAB_ICONS[id]];
              return <button key={id} type="button" data-tour="karar.alan" data-tour-key={id} data-tour-open="secenek" aria-pressed={area === id} onClick={() => onArea(id)}><Icon size={15} aria-hidden="true" />{label}</button>;
            })}
          </div>
        )}
      </StickyTop>
      <div className="decision-board-body">
        {area === 'scenario' && <aside className="decision-side" aria-label="Varsayımlar"><ScenarioLevers scenarios={data.scenarios} horizon={data.horizon} people={data.people} /></aside>}
        <div className="board-page">
          <WidgetPage data={data} views={DECISION_VIEWS} page={page} {...board} head={<>
            <div><h2 className={answered ? 'sr-only' : undefined}>{headlineOf(area, data)}</h2></div>
            <AskAssistant data={data} question={MAIN_QUESTIONS[area]} />
          </>} />
        </div>
      </div>
    </div>
  );
}
