'use client';
import { decisionLink } from './decisionLink.js';
import { sharedOutlook } from './sharedOutlook.js';
import { DECISION_VIEWS } from './decisionViews.jsx';

const fromHome = (question) => ({
  ...DECISION_VIEWS[question],
  select: (home) => ({ ...DECISION_VIEWS[question].select({ ...home, outlook: sharedOutlook({ ...home, tasks: home.horizonTasks }) }) }),
  finding: (model, home) => {
    const partial = model.outlook.readiness.reasons.some((reason) => reason.id === 'partial');
    return DECISION_VIEWS[question].finding(model, home) + (partial ? '. Kısmi erişim, yalnız görünen işler' : '');
  },
  link: decisionLink(question)
});

/** Ana sayfadaki öngörü bileşenleri: Karar Destek ile aynı hesap, aynı çizim. */
export const OUTLOOK_WIDGETS = Object.freeze({ outlook: fromHome('outlook'), lateness: fromHome('risk') });
