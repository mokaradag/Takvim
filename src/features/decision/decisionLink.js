import { DECISION_VIEW } from '../../components/shell/navigation.js';

/** Ana sayfadaki odağın Karar Destek'teki karşılığı; Raporlar ve proje sayfaları bütün kapsamı sorar. */
const focusOf = (home) => (home.focus === 'mine' || home.focus === 'team' ? home.focus : 'all');

/** Bir bileşenden, aynı sorunun Karar Destek'teki çözümlemesine geçiş; kapsam korunur. */
export const decisionLink = (question, label = 'Karar Destek') => ({
  label, view: DECISION_VIEW, intent: (home) => ({ question, focus: focusOf(home) })
});
