'use client';
import { reasonText } from '../../scheduling/flow/outlook.js';
import { EmptyNote } from '../dashboard/widgets/parts.jsx';
import { decisionLink } from './decisionLink.js';
import { sharedOutlook } from './sharedOutlook.js';
import { DECISION_VIEWS } from './decisionViews.jsx';

const NO_TEAM = 'Ekip kapsamı belirlenemedi';

/** Ana sayfada güven göstergesi yoktur; öngörünün sınırlı olduğu ve nedeni kartta, tablosunda da yazılır. */
const limits = ({ forecast, readiness }) => (forecast && readiness.state === 'limited' ? readiness.reasons.map(reasonText) : []);

function Limits({ outlook }) {
  const reasons = limits(outlook);
  return reasons.length > 0 && <p className="forecast-limits"><b>Sınırlı güven.</b> {reasons.join(' ')}</p>;
}

function fromHome(question, noted = false) {
  const view = DECISION_VIEWS[question];
  const { View } = view;
  return {
    ...view,
    View: function HomeForecast({ model, ...rest }) {
      if (model.unavailable) return <EmptyNote missing>{NO_TEAM}.</EmptyNote>;
      return <><View model={model} {...rest} />{noted && <Limits outlook={model.outlook} />}</>;
    },
    ...(noted ? { table: (model) => ({ ...view.table(model), note: <Limits outlook={model.outlook} /> }) } : {}),
    select: (home) => ({
      ...view.select({ ...home, outlook: sharedOutlook({ ...home, tasks: home.forecastTasks ?? [] }) }), unavailable: !home.forecastTasks
    }),
    finding: (model, home) => {
      if (model.unavailable) return NO_TEAM;
      const partial = model.outlook.readiness.reasons.some((reason) => reason.id === 'partial');
      return view.finding(model, home) + (partial ? '. Kısmi erişim, yalnız görünen işler' : '');
    },
    link: decisionLink(question)
  };
}

/** Ana sayfadaki öngörü bileşenleri: Karar Destek ile aynı hesap, aynı çizim. */
export const OUTLOOK_WIDGETS = Object.freeze({ outlook: fromHome('outlook', true), lateness: fromHome('risk') });
