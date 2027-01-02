'use client';
import { useEffect, useRef } from 'react';
import { STONE_TONES, stoneFacets } from '../../../../components/assistantStone.js';
import { useReducedMotion } from '../../../../hooks/useReducedMotion.js';
import { BUCKET_MS, GOOD_RANGE, SPEECH_LEVEL } from './voiceSignal.js';

/**
 * Sesin gösterimi. Üç görünüm de aynı gerçek sinyali çizer; kayıt yokken hiçbiri ses varmış gibi kıpırdamaz.
 * Kare kare değişen ölçü doğrudan DOM'a yazılır, React yeniden çizmez. Her evre en az bir kez çizilir; `paint` `false`
 * dönerse çizim o evre için bitmiştir ve kareler durur.
 */
function useFrames(phase, active, paint) {
  const latest = useRef(paint);
  latest.current = paint;
  useEffect(() => {
    if (!active) { latest.current(performance.now()); return undefined; }
    let frame = 0;
    const loop = (now) => { if (latest.current(now) !== false) frame = requestAnimationFrame(loop); };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [phase, active]);
}

const FIRST_SPAN_MS = 9_000;
const SETTLE_MS = 520;
const fixed = (value) => value.toFixed(1);

/** Kaydın tamamı tek çizgide: öbekler kalınlaşır, duraklar ince kalır. Kayıt uzadıkça çizgi sıkışır, baştan sona görünür. */
function tracePath(history, width, height, span, settle) {
  const middle = height / 2;
  const tallest = height / 2 - 2;
  const step = Math.max(3, (BUCKET_MS / span) * width);
  const perStep = (step / width) * span / BUCKET_MS;
  const count = Math.ceil(history.length / perStep);
  const tops = [];
  for (let index = 0; index < count; index += 1) {
    let peak = 0;
    for (let bucket = Math.floor(index * perStep); bucket < Math.min(history.length, Math.ceil((index + 1) * perStep)); bucket += 1) peak = Math.max(peak, history[bucket] || 0);
    tops.push(peak);
  }
  const smooth = tops.map((value, index) => (value * 3 + (tops[index - 1] ?? 0) + (tops[index + 1] ?? 0)) / 5);
  const thickness = (level) => {
    const live = 0.9 + level ** 1.5 * (tallest - 0.9);
    const line = level > SPEECH_LEVEL ? 1.7 : 0;
    return live + (line - live) * settle;
  };
  const points = smooth.map((level, index) => [Math.min(width, (index + 0.5) * step), thickness(level)]);
  if (!points.length) return { path: '', end: 0 };
  const edge = (sign) => points.map(([x, half]) => `${fixed(x)} ${fixed(middle + sign * half)}`);
  return { path: `M0 ${fixed(middle)}L${edge(-1).join('L')}L${edge(1).reverse().join('L')}Z`, end: Math.min(width, (history.length * BUCKET_MS / span) * width) };
}

function VoiceTrace({ phase, session }) {
  const box = useRef(null);
  const ink = useRef(null);
  const sweep = useRef(null);
  const rest = useRef(null);
  const now = useRef(null);
  const size = useRef({ width: 0, height: 0 });
  const settled = useRef(0);
  const reduced = useReducedMotion();
  const live = phase === 'recording';
  const settling = phase === 'processing' || phase === 'completed';
  useEffect(() => { settled.current = settling ? settled.current || performance.now() : 0; }, [settling]);
  const paint = (time) => {
    const { width, height } = size.current;
    if (!width) return true;
    const { history, elapsed } = session.signal;
    const span = Math.max(FIRST_SPAN_MS, elapsed / 0.94);
    const part = settling ? (reduced || !settled.current ? 1 : Math.min(1, Math.max(0, (time - settled.current) / SETTLE_MS))) : 0;
    const { path, end } = tracePath(history, width, height, span, 1 - (1 - part) ** 3);
    ink.current.setAttribute('d', path);
    sweep.current.setAttribute('d', path);
    rest.current.setAttribute('x1', fixed(end));
    rest.current.setAttribute('x2', fixed(width));
    now.current.setAttribute('cx', fixed(Math.max(4, Math.min(width - 4, end))));
    return part < 1;
  };
  useFrames(phase, live || settling, paint);
  const draw = useRef(paint);
  draw.current = paint;
  useEffect(() => {
    const node = box.current;
    const observer = new ResizeObserver(() => {
      size.current = { width: node.clientWidth, height: node.clientHeight };
      node.setAttribute('viewBox', `0 0 ${node.clientWidth} ${node.clientHeight}`);
      for (const name of ['y1', 'y2']) rest.current.setAttribute(name, node.clientHeight / 2);
      now.current.setAttribute('cy', node.clientHeight / 2);
      draw.current(performance.now());
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return (
    <svg ref={box} className="voice-trace" data-phase={phase} aria-hidden="true" focusable="false">
      <line ref={rest} className="voice-trace-rest" />
      <path ref={ink} className="voice-trace-ink" />
      <path ref={sweep} className="voice-trace-sweep" />
      <circle ref={now} className="voice-trace-now" r="4" />
    </svg>
  );
}

const FACETS = stoneFacets({ outer: 11.4, inner: 3.9, gap: 0.4, corner: 0.32, node: 8.2 });
const STONE_STATE = { processing: 'working', completed: 'done' };

/** Bilgin'in taşı dinler: yüzleri konuştukça açılır, susunca kapanır. Yazıya çevrilirken Bilgin'in bilinen çalışma hareketidir. */
function VoiceStone({ phase, session }) {
  const stone = useRef(null);
  useFrames(phase, phase === 'recording', () => {
    const level = phase === 'recording' ? session.signal.level : 0;
    stone.current?.style.setProperty('--voice', level < 0.06 ? '0' : level.toFixed(3));
  });
  return (
    <svg ref={stone} className="voice-stone assistant-mark" data-phase={phase} data-state={STONE_STATE[phase] || 'idle'} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <g className="assistant-mark-stone" style={{ '--turn': 0 }}>
        <g className="assistant-mark-spin">
          {FACETS.map(({ path, node: [x, y], way: [dx, dy] }, index) => (
            <g key={path} className={`assistant-mark-facet${index ? '' : ' is-node'}`}
              style={{ '--i': index, '--tone': STONE_TONES[index], '--x': `${dx}px`, '--y': `${dy}px`, '--cx': `${x}px`, '--cy': `${y}px` }}>
              <path d={path} />
              {STONE_STATE[phase] && <circle cx={x} cy={y} r="1.9" />}
            </g>
          ))}
        </g>
      </g>
    </svg>
  );
}

/** Ses düzeyi: ortadan iki yana uzayan çizgi. İşaretli bölüm, sesin iyi duyulduğu aralıktır. */
function VoiceLevel({ phase, session, heard }) {
  const scale = useRef(null);
  useFrames(phase, phase === 'recording', () => {
    scale.current?.style.setProperty('--voice', phase === 'recording' ? session.signal.level.toFixed(3) : '0');
  });
  return (
    <div ref={scale} className="voice-level" data-phase={phase} data-heard={heard} style={{ '--from': GOOD_RANGE[0], '--to': GOOD_RANGE[1] }} aria-hidden="true">
      <span className="voice-level-good" /><span className="voice-level-good is-right" />
      <span className="voice-level-fill" />
      <span className="voice-level-dots"><i /><i /><i /><i /></span>
      <svg className="voice-level-done" viewBox="0 0 24 24"><path d="M19 7 10 17l-5-5" pathLength="1" /></svg>
    </div>
  );
}

const FEEDBACK = { iz: VoiceTrace, tas: VoiceStone, duzey: VoiceLevel };

export function VoiceFeedback({ kind, ...props }) {
  const View = FEEDBACK[kind] || VoiceTrace;
  return <View {...props} />;
}
