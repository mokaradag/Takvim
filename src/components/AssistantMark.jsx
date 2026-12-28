'use client';
import { useEffect, useRef, useState } from 'react';
import { STONE_SIDES, stoneFacets } from './assistantStone.js';

const SMALL = { facets: stoneFacets({ outer: 11.6, inner: 3.6, gap: .7, corner: .5, node: 8.7 }), nodeRadius: 2.15 };
const LARGE = { facets: stoneFacets({ outer: 11.4, inner: 3.9, gap: .4, corner: .32, node: 8.2 }), nodeRadius: 1.9 };
const SMALL_LIMIT = 30;
/* assistant-mark kuralları (components.css) bu adı kullanır; bir tekrarı bir köşelik adımdır. */
const STEP_ANIMATION = 'assistant-mark-gather';
/* Işık sabittir, taş döner: yüzün tonu taştaki sırasına değil, durduğu yere bağlıdır. */
const TONES = [1, .9, .76, .62, .5, .42, .58];

/**
 * Bilgin'in işareti: yedi yüzlü kesme taş; bir yüzü turuncudur.
 *
 * Bilgin çalışırken yüzler yedi noktaya iner, noktalar toplanıp her adımda bir
 * köşe döner. Yanıt bitince süren adım tamamlanır ve noktalar, kaldıkları yönde
 * yeniden taşa açılır. Hareket yalnız CSS'tedir ve yalnız çalışırken sürer;
 * "hareketi azalt" tercihinde çalışma durumu durağan yedi noktadır.
 */
export function AssistantMark({ size = 20, working = false, className = '' }) {
  const node = useRef(null);
  const steps = useRef(0);
  const [phase, setPhase] = useState('idle');
  const [turn, setTurn] = useState(0);
  const settle = (next) => {
    const done = steps.current;
    steps.current = 0;
    if (done) setTurn((current) => (current + done) % STONE_SIDES);
    setPhase(next);
  };
  useEffect(() => {
    if (working) { setPhase('working'); return; }
    // Süren hareket varsa adımın bitişi beklenir; yoksa (hareket kapalı, im görünmüyor) taşa hemen dönülür.
    if (node.current?.getAnimations?.({ subtree: true }).length) setPhase((current) => (current === 'working' ? 'finishing' : 'idle'));
    else settle('idle');
  }, [working]);
  useEffect(() => {
    if (phase !== 'finishing' && phase !== 'done') return undefined;
    const mark = node.current;
    const cancel = (event) => {
      if ((phase === 'finishing' && event.animationName === STEP_ANIMATION) || (phase === 'done' && event.animationName === 'assistant-mark-grow')) settle('idle');
    };
    mark?.addEventListener('animationcancel', cancel);
    return () => mark?.removeEventListener('animationcancel', cancel);
  }, [phase]);
  const onStep = (event) => {
    if (event.animationName !== STEP_ANIMATION || !event.target.classList.contains('is-node')) return;
    steps.current += 1;
    if (phase === 'finishing') settle('done');
  };
  const { facets, nodeRadius } = size < SMALL_LIMIT ? SMALL : LARGE;
  const state = phase === 'finishing' ? 'working' : phase;
  return (
    <svg
      ref={node}
      className={`assistant-mark${className ? ` ${className}` : ''}`}
      data-state={state}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      onAnimationIteration={onStep}
    >
      <g className="assistant-mark-stone" style={{ '--turn': turn }}>
        <g className="assistant-mark-spin">
          {facets.map(({ path, node: [x, y], way: [dx, dy] }, index) => (
            <g
              key={path}
              className={`assistant-mark-facet${index ? '' : ' is-node'}`}
              style={{ '--i': index, '--tone': TONES[(index + turn) % STONE_SIDES], '--x': `${dx}px`, '--y': `${dy}px`, '--cx': `${x}px`, '--cy': `${y}px` }}
            >
              <path d={path} onAnimationEnd={phase === 'done' && index === facets.length - 1
                ? event => { if (event.animationName === 'assistant-mark-grow') settle('idle'); } : undefined} />
              {state !== 'idle' && <circle cx={x} cy={y} r={nodeRadius} />}
            </g>
          ))}
        </g>
      </g>
    </svg>
  );
}
