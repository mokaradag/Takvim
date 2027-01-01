'use client';
import { useMemo, useState } from 'react';
import { forecastFlow, tempoSamples } from '../../scheduling/flow/forecast.js';
import { NEUTRAL, completionShares, recovery, requiredTempo, scenarioInputs, sensitivity } from '../../scheduling/flow/scenario.js';
import { personLabels } from './decisionScope.js';

export const SCENARIO_LIMIT = 3;
/** Kişinin payı son on iki haftadan okunur. */
const SHARE_WINDOW = 1 - 12 * 7;
const letter = (index) => `Senaryo ${'ABC'[index]}`;

const isNeutral = (assumption) => !assumption.demand && !assumption.tempo && !assumption.burst && !(assumption.away.length && assumption.awayWeeks);

/** Senaryolar yalnız bu oturumda, bellekte yaşar; hiçbir kayda yazılmaz. */
export function useScenarios({ outlook, people }) {
  const [list, setList] = useState(() => [{ ...NEUTRAL }]);
  const [selected, setSelected] = useState(0);
  const shares = useMemo(() => completionShares(outlook.items, SHARE_WINDOW), [outlook]);
  const names = useMemo(() => personLabels(people), [people]);
  const results = useMemo(() => list.map((chosen, index) => {
    const { horizon, fit, options } = outlook;
    // Öngörü süresi kısaltılınca varsayım son haftaya çekilir; seçilen değer saklı kalır.
    const assumption = { ...chosen, burstWeek: Math.min(horizon, chosen.burstWeek), awayWeeks: Math.min(horizon, chosen.awayWeeks) };
    const neutral = isNeutral(assumption);
    return { index, name: letter(index), assumption, neutral, forecast: fit && !neutral ? forecastFlow(fit, { ...options, ...scenarioInputs(assumption, horizon, shares) }) : null };
  }), [list, outlook, shares]);
  const drivers = useMemo(() => (outlook.fit ? sensitivity(outlook.fit, outlook.options, { shares, names }) : []), [outlook, shares, names]);
  const patch = (next) => setList((current) => current.map((item, index) => (index === selected ? next(item) : item)));
  return {
    results, selected, current: results[selected], shares, names, drivers,
    select: setSelected,
    change: (values) => patch((item) => ({ ...item, ...values })),
    /** Seçili senaryoyu yalnız bu varsayımlarla yeniden kurar. */
    start: (values) => patch(() => ({ ...NEUTRAL, ...values })),
    add: () => { if (list.length < SCENARIO_LIMIT) { setList([...list, { ...list[selected] }]); setSelected(list.length); } },
    remove: () => { if (list.length > 1) { setList(list.filter((_, index) => index !== selected)); setSelected(Math.max(0, selected - 1)); } }
  };
}

/** Toparlanma hedefi; başlangıçta son yarım yılın orta düzeyidir. */
export function useGoal(outlook) {
  const { recent, open, fit, options, forecast } = outlook;
  const [chosen, setTarget] = useState(null);
  const usual = useMemo(() => {
    const levels = recent.map((week) => week.open).sort((left, right) => left - right);
    return levels[levels.length >> 1] ?? 0;
  }, [recent]);
  const target = Math.min(chosen ?? usual, open.length);
  const reached = target >= open.length;
  // Bütün tempoların denenmesi pahalıdır; yalnız gerekli tempo sorulduğunda hesaplanır ve hedef değişince yinelenmez.
  const samples = useMemo(() => {
    let found = null;
    return () => (found ??= tempoSamples(fit, options));
  }, [fit, options]);
  return useMemo(() => {
    if (!forecast) return { target, setTarget, reached, chance: null, tempo: null };
    const chance = recovery(forecast, target);
    let tempo;
    return {
      target, setTarget, reached, chance,
      get tempo() {
        if (tempo === undefined) tempo = chance.probability >= 0.8 ? null : requiredTempo(fit, options, { target, samples: samples() });
        return tempo;
      }
    };
  }, [fit, options, forecast, target, reached, samples]);
}
