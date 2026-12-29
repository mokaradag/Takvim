'use client';
import { useEffect, useState } from 'react';
import { STONE_SIDES, STONE_TONES, stoneFacets } from '../../../components/assistantStone.js';
import { Icons } from '../../../components/icons';
import { elapsedLabel } from '../../../lib/elapsed.js';
import { generationPhaseLabel, passedStepLabels } from './assistantPresentation.js';

/**
 * Yanıt hazırlanırken gösterilenler. Üç görünüm de yalnızca sunucunun bildirdiği evreleri kullanır: oran, kalan süre
 * ya da tahmin yazılmaz. Süren hareket yanıt gelince biter.
 */

/** Bekleme uzarsa geçen süre yazılır; kısa beklemede sayaç görünmez. */
const ELAPSED_FROM_MS = 5000;

function Elapsed({ startedAt, startedTick }) {
  const [now, setNow] = useState(() => startedTick == null ? Date.now() : performance.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(startedTick == null ? Date.now() : performance.now()), 1000);
    timer.unref?.();
    return () => clearInterval(timer);
  }, [startedTick]);
  return now - (startedTick ?? startedAt) >= ELAPSED_FROM_MS ? <span className="rota-assistant-elapsed" aria-hidden="true">{elapsedLabel(now - (startedTick ?? startedAt))}</span> : null;
}

/** Sunucunun bildirdiği evre ve uzayan beklemede geçen süre. */
export function PhaseLine({ written, phase, topic, startedAt, startedTick }) {
  const label = generationPhaseLabel(phase || (written ? null : 'sending'), topic) || (written ? 'Yanıt yazılıyor…' : 'Yanıt bekleniyor…');
  return (
    <>
      <span key={label} className="rota-assistant-phase">{label}</span>
      {startedAt && <Elapsed startedTick={startedTick} key={startedTick ?? startedAt} startedAt={startedAt} />}
    </>
  );
}

/** Geride kalan adımlar. `reserved` yeri baştan ayırır: Rota kayıtlarıyla hazırlanan yanıtta satırlar gelirken konuşma sıçramaz. */
export function StepList({ id, steps, reserved = false }) {
  return (
    <ol id={id} className={`rota-assistant-steps${reserved ? ' is-reserved' : ''}`} aria-label="Tamamlanan adımlar">
      {passedStepLabels(steps).map((label) => <li key={label}><Icons.Check size={14} aria-hidden="true" />{label}</li>)}
    </ol>
  );
}

const FACETS = stoneFacets({ outer: 11.4, inner: 3.9, gap: .4, corner: .32, node: 8.2 });

/** Tamamlanan her evrede bir yüzü dolan taş. Turuncu yüz sona kalır: yanıt gelene kadar taş bütünüyle dolmaz. */
export function FillingStone({ passed = 0 }) {
  const filled = Math.min(passed, STONE_SIDES - 1);
  return (
    <svg className="rota-fill-stone" width="44" height="44" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {FACETS.map(({ path, node: [x, y] }, index) => {
        const order = (index + STONE_SIDES - 1) % STONE_SIDES;
        const state = order < filled ? ' is-filled' : order === filled ? ' is-current' : '';
        return (
          <g key={path} className={`rota-fill-facet${index ? '' : ' is-node'}${state}`} style={{ '--tone': STONE_TONES[index], '--cx': `${x}px`, '--cy': `${y}px` }}>
            <path className="rota-fill-bed" d={path} />
            <path className="rota-fill-face" d={path} />
          </g>
        );
      })}
    </svg>
  );
}
