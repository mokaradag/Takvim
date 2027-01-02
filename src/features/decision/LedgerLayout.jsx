'use client';
import { useEffect, useRef, useState } from 'react';
import { DataTable } from '../../components/DataTable.jsx';
import { Icons } from '../../components/icons.jsx';
import { StickyTop } from '../../components/StickyTop.jsx';
import { removeWidget } from '../dashboard/widgetCatalog.js';
import { DrawnPartContext, Legend, SelectContext, useDrawnLegend, useHome } from '../dashboard/widgets/parts.jsx';
import { AskAssistant } from './AskAssistant.jsx';
import { BalancePart, BalanceRows, Frontier, MoveList, useBalanceRequest } from './BalancePanel.jsx';
import { DecisionHost } from './DecisionHost.jsx';
import { AREAS, DECISION_VIEWS } from './decisionViews.jsx';
import { RecoveryPlan, ScenarioLevers, ScenarioTable } from './ScenarioPanel.jsx';

const PAGE = 'defter';

/** Yanıttan sonraki adım. */
const NEXT = Object.freeze({
  outlook: ['scenario', 'Senaryo dene'], rates: ['scenario', 'Senaryo dene'], risk: ['balance', 'Dağılımı dengele'], aging: ['balance', 'Dağılımı dengele'],
  pressure: ['recovery', 'Toparlanmayı hesapla'], change: ['drivers', 'Etkenleri karşılaştır'], drivers: ['scenario', 'Senaryo dene'], recovery: ['balance', 'Dağılımı dengele'], comparison: ['scenario', 'Senaryoyu değiştir']
});

function Evidence({ id, view, model }) {
  const home = useHome();
  const { View } = view;
  if (id === 'scenario') {
    return (
      <div className="stage-scenario">
        <ScenarioLevers scenarios={home.scenarios} horizon={home.horizon} people={home.people} />
        <div>
          <div className="stage-body"><View model={model} large /></div>
          <ScenarioTable outlook={home.outlook} scenarios={home.scenarios} target={home.goal.target} />
          <RecoveryPlan outlook={home.outlook} goal={home.goal} />
        </div>
      </div>
    );
  }
  if (id === 'balance') {
    return (
      <BalancePart balance={home.balance}>
        <div className="stage-balance"><BalanceRows balance={home.balance} /><Frontier balance={home.balance} /><div className="stage-moves"><h3>Önerilen taşımalar</h3><MoveList balance={home.balance} /></div></div>
      </BalancePart>
    );
  }
  return <div className="stage-body"><View model={model} large /></div>;
}

function Stage({ id, onOpen, available, focused }) {
  const home = useHome();
  const heading = useRef(null);
  // Bölüm her soruda yeniden kurulur; geçişi yapan düğme söküldüğü için odak yeni sorunun başlığına geçer.
  useEffect(() => { if (focused) heading.current.focus(); }, [focused]);
  const view = DECISION_VIEWS[id];
  useBalanceRequest(home.balance, view.area === 'balance');
  const model = view.select(home);
  const [table, setTable] = useState(false);
  const about = typeof view.about === 'function' ? view.about(model) : view.about;
  const [next, label] = NEXT[id] ?? [];
  const [legend, onDrawn] = useDrawnLegend(view.legend, model);
  return (
    <section data-tour="karar.soru" className={`stage-question is-${id}`} aria-labelledby="karar-soru">
      <header>
        <div><h2 id="karar-soru" ref={heading} tabIndex={-1}>{view.question}</h2><p>{view.finding(model, home)}</p></div>
        {view.table && <button type="button" className="btn ghost sm" aria-pressed={table} onClick={() => setTable(!table)}>{table ? <Icons.Chart size={14} /> : <Icons.Table size={14} />}{table ? 'Grafik' : 'Tablo'}</button>}
      </header>
      <SelectContext.Provider value={view.select}>
        {table ? <div className="stage-table" role="region" tabIndex={0} aria-label="Tablo"><DataTable className="widget-table" {...view.table(model)} referenceDay={home.today} /></div>
          : <DrawnPartContext.Provider value={onDrawn}><Evidence id={id} view={view} model={model} /></DrawnPartContext.Provider>}
      </SelectContext.Provider>
      {legend && !table && <Legend items={legend} />}
      <footer className="stage-actions">
        {available(next) && <button type="button" className="btn primary" onClick={() => onOpen(next)}>{label}<Icons.ArrowRight size={14} aria-hidden="true" /></button>}
        <AskAssistant data={home} question={id} className="btn" />
        {about && <details><summary>Nasıl hesaplandı?</summary><p>{about}</p></details>}
      </footer>
    </section>
  );
}

/** Soru defteri: solda sorular ve o anki yanıtları, sağda seçilen sorunun kanıtı. */
export function LedgerLayout({ scope, data, question, onQuestion, catalog, layout, onLayoutChange }) {
  const [editing, setEditing] = useState(false);
  const [stepped, setStepped] = useState(null);
  const available = (id) => Boolean(id) && catalog.available(catalog.widgetById(id), PAGE);
  const items = catalog.layoutFor(layout, PAGE);
  const chosen = items.map((item) => item.id).filter(available);
  const active = available(question) ? question : chosen[0] ?? 'outlook';
  const shown = catalog.widgets.map((item) => item.id).filter((id) => available(id) && (editing || chosen.includes(id) || id === active));
  const toggle = (id) => onLayoutChange(catalog.storeLayout(layout, PAGE, chosen.includes(id) ? removeWidget(items, id) : catalog.addWidget(items, id)));
  return <>
    <StickyTop>{scope}</StickyTop>
    <DecisionHost data={data}>
      <div className="ledger">
        <nav className="ledger-list" data-tour="karar.sorular" aria-label="Sorular">
          {AREAS.map(([area, label]) => {
            const ids = shown.filter((id) => DECISION_VIEWS[id].area === area);
            return ids.length > 0 && (
              <div key={area}>
                <h3>{label}</h3>
                {ids.map((id) => {
                  const view = DECISION_VIEWS[id];
                  const Icon = Icons[view.icon];
                  return (
                    <div key={id} className={`ledger-row${active === id ? ' is-active' : ''}`}>
                      <button type="button" aria-current={active === id ? 'true' : undefined} onClick={() => { setStepped(null); onQuestion(id); }}><Icon size={16} aria-hidden="true" /><span><b>{view.question}</b><small>{view.finding(view.select(data), data)}</small></span></button>
                      {editing && <button type="button" className="icon-btn" aria-pressed={chosen.includes(id)} aria-label={`${view.question} listede dursun`} onClick={() => toggle(id)}>{chosen.includes(id) ? <Icons.Check size={14} /> : <Icons.Plus size={14} />}</button>}
                    </div>
                  );
                })}
              </div>
            );
          })}
          <div className="ledger-edit">
            <button type="button" className="btn ghost sm" aria-pressed={editing} onClick={() => setEditing(!editing)}>{editing ? <Icons.Check size={13} /> : <Icons.Edit size={13} />}{editing ? 'Bitti' : 'Soruları seç'}</button>
            {editing && !catalog.matchReadyLayout(items, PAGE) && <button type="button" className="btn ghost sm" onClick={() => onLayoutChange(catalog.storeLayout(layout, PAGE, catalog.readyLayout(PAGE)))}><Icons.Undo size={13} aria-hidden="true" />Önerilene dön</button>}
          </div>
        </nav>
        <Stage key={active} id={active} onOpen={(id) => { setStepped(id); onQuestion(id); }} available={available} focused={stepped === active} />
      </div>
    </DecisionHost>
  </>;
}
