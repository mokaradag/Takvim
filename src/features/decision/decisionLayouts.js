import { MANAGEMENT_LEVELS } from '../../domain/organization/managementLevel.js';

/** Karar Destek'in üç düzeni; sorular, sayılar ve yetki üçünde de aynıdır. */
export const DECISION_LAYOUTS = Object.freeze([
  Object.freeze({ id: 'ufuk', label: 'Ufuk' }),
  Object.freeze({ id: 'defter', label: 'Soru defteri' }),
  Object.freeze({ id: 'pano', label: 'Pano' })
]);

export const resolveDecisionLayout = (value) => (DECISION_LAYOUTS.some(({ id }) => id === value) ? value : 'ufuk');

/** Ufuk çiziminin katmanları; açık iş her zaman çizilir. */
export const LANES = Object.freeze([['open', 'Açık iş ve öngörü'], ['flow', 'Gelen ve biten'], ['delivery', 'Teslimler'], ['groups', 'Kolların yükü']]);

const LEVEL_LANES = Object.freeze({
  member: ['open', 'delivery'], lead: ['open', 'flow', 'delivery'], manager: ['open', 'delivery', 'groups'], director: ['open', 'groups', 'flow'], sector: ['open', 'groups']
});

/** Kullanıcının seçtiği katmanlar; seçim yoksa düzeyin önerisi. */
export function resolveLanes(value, level) {
  const chosen = value ? String(value).split(',') : LEVEL_LANES[MANAGEMENT_LEVELS.includes(level) ? level : 'member'];
  return LANES.map(([id]) => id).filter((id) => id === 'open' || chosen.includes(id));
}
