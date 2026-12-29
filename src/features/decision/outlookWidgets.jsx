'use client';
import { decisionLink } from './decisionLink.js';
import { sharedOutlook } from './sharedOutlook.js';
import { DECISION_VIEWS } from './decisionViews.jsx';

const fromHome = (question) => ({
  ...DECISION_VIEWS[question],
  select: (home) => ({ ...DECISION_VIEWS[question].select({ ...home, outlook: sharedOutlook({ ...home, tasks: home.horizonTasks }) }) }),
  link: decisionLink(question)
});

/** Ana sayfadaki öngörü bileşenleri: Karar Destek ile aynı hesap, aynı çizim. */
export const OUTLOOK_WIDGETS = Object.freeze({ outlook: fromHome('outlook'), lateness: fromHome('risk') });
