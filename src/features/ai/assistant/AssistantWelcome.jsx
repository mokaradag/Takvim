'use client';
import { useMemo, useState } from 'react';
import { Icons } from '../../../components/icons';
import { Spinner } from '../../../components/Loader';
import { AssistantMark } from '../../../components/AssistantMark.jsx';
import { corner, stoneFacets } from '../../../components/assistantStone.js';
import { greetingForHour } from '../../../components/shell/welcomeGreeting.js';
import { assistantWelcome } from './assistantWelcome.js';

/**
 * Bilgin'in karşılaması: selam, bir cümle ve yedi yüzü önümüzdeki yedi dönemi
 * taşıyan taş. Yüzler ve örnek sorular yalnız yazma alanını doldurur; hiçbir
 * şey gönderilmez. Rota verisi seçili değilse taş sayı taşımaz.
 */

const GENERAL_QUESTIONS = Object.freeze([
  ['Notes', 'Bir toplantı gündemi taslağı hazırlamama yardım et.'],
  ['Edit', 'Bu metni daha resmî ve kısa bir dille yeniden yaz: '],
  ['Lightbulb', 'Bir Excel formülünün nasıl çalıştığını adım adım açıkla.']
]);

const VIEW = { width: 380, height: 288, x: 190, y: 142, scale: 10.4 };
const FACETS = stoneFacets({ outer: 11, inner: 4.3, gap: .34, corner: .3, node: 7.55 });
const place = ([x, y]) => [VIEW.x + x * VIEW.scale, VIEW.y + y * VIEW.scale];
const NUMBERS = FACETS.map((_, index) => place(corner(7.55, index + .72, 0)));
const LABELS = FACETS.map((_, index) => place(corner(12.1, index + .5, 0)));
const anchorOf = (x) => (Math.abs(x - VIEW.x) < 12 ? 'middle' : x > VIEW.x ? 'start' : 'end');

/** Yedi dönemi taşıyan taş. Sekme sırasında tek duraktır; ok tuşları yüzler arasında gezer. */
function StoneWeek({ group, faces, onPick }) {
  const [current, setCurrent] = useState(0);
  const move = (event) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    const next = step ? (current + step + faces.length) % faces.length : { Home: 0, End: faces.length - 1 }[event.key];
    if (next == null) return;
    event.preventDefault();
    setCurrent(next);
    event.currentTarget.querySelectorAll('[role="button"]')[next]?.focus();
  };
  return (
    <svg className="rota-week" viewBox={`0 0 ${VIEW.width} ${VIEW.height}`} role="group" aria-label={group} onKeyDown={move}>
      {faces.map((face, index) => {
        const { path, way: [x, y] } = FACETS[index];
        const pick = onPick ? () => onPick(face.question) : undefined;
        return (
          <g
            key={face.key}
            className={`rota-week-face ${index ? `is-tone-${face.tone}` : 'is-now'}`}
            role={pick ? 'button' : 'img'}
            aria-label={face.name}
            tabIndex={pick ? (index === current ? 0 : -1) : undefined}
            style={{ '--i': index, '--x': `${x}px`, '--y': `${y}px` }}
            onFocus={() => setCurrent(index)}
            onClick={pick}
            onKeyDown={(event) => {
              if (!pick || (event.key !== 'Enter' && event.key !== ' ')) return;
              event.preventDefault();
              pick();
            }}
          >
            <path d={path} transform={`translate(${VIEW.x - 12 * VIEW.scale} ${VIEW.y - 12 * VIEW.scale}) scale(${VIEW.scale})`} />
            <text className="rota-week-count" textLength={face.count >= 1000 ? 42 : undefined} lengthAdjust="spacingAndGlyphs" x={NUMBERS[index][0]} y={NUMBERS[index][1]} dy=".36em" textAnchor="middle">{face.count}</text>
            <text className="rota-week-label" x={LABELS[index][0]} y={LABELS[index][1]} dy=".36em" textAnchor={anchorOf(LABELS[index][0])}>{face.label}</text>
          </g>
        );
      })}
    </svg>
  );
}

function welcomeGreeting(firstName) {
  const greeting = greetingForHour(new Date().getHours());
  return firstName ? `${greeting}, ${firstName}.` : `${greeting}.`;
}

/** Rota verisi seçili değilken ya da kullanılamıyorken Bilgin'in neye dayandığı. */
function sourceSentence({ rotaSelected, dataReady }) {
  if (rotaSelected) return 'Rota verisi şu anda kullanılamıyor. Genel sorular için yazma alanından Genel sohbet’i seçebilirsiniz.';
  return dataReady
    ? 'Genel sohbettesiniz; Rota kayıtları okunmaz. Yazma alanından Rota verisine geçebilirsiniz.'
    : 'Rota’daki kayıtlarınıza erişim yok; gereken bilgiyi sorunuzda paylaşabilirsiniz.';
}

/** Karşılamanın içeriği; yalnız çalışma alanı değişince yeniden hesaplanır. */
export function useAssistantWelcome(workspace) {
  return useMemo(() => (workspace?.today ? assistantWelcome(workspace) : null), [workspace]);
}

export function AssistantWelcome({ content, firstName = '', pending = false, rotaSelected = true, dataReady = true, onPick }) {
  const week = content && rotaSelected && (dataReady || pending) ? content : null;
  return (
    <div className="rota-assistant-welcome">
      <div className="rota-assistant-welcome-copy">
        <h3>{welcomeGreeting(firstName)}</h3>
        <p className="rota-assistant-welcome-sub">{week ? week.sentence : pending || (rotaSelected && dataReady) ? 'Görev, proje ve ekip kayıtlarınızdan yanıtlar.' : sourceSentence({ rotaSelected, dataReady })}</p>
      </div>
      {week ? <StoneWeek group={week.group} faces={week.faces} onPick={pending ? null : onPick} /> : <AssistantMark size={148} />}
    </div>
  );
}

/** Yazma alanının altındaki örnek sorular; hazırlık sürerken yerleri boş kalır, ekran sıçramaz. */
export function AssistantQuestions({ content, pending = false, rotaSelected = true, dataReady = true, onPick }) {
  const questions = rotaSelected && (dataReady || pending) && content ? content.questions : GENERAL_QUESTIONS;
  return (
    <div className="rota-assistant-suggestions" role="group" aria-label={questions === GENERAL_QUESTIONS ? 'Genel sohbet örnekleri' : 'Örnek sorular'}>
      {questions.map(([icon, text]) => {
        const Glyph = Icons[icon];
        return (
          <button key={text} type="button" className="rota-assistant-suggestion" disabled={pending} onClick={() => onPick(text)}>
            <Glyph size={16} aria-hidden="true" />
            <span>{text}</span>
          </button>
        );
      })}
      {pending && <p className="rota-assistant-pending" role="status"><Spinner size={14} /> Bilgin hazırlanırken sorunuzu yazabilirsiniz.</p>}
    </div>
  );
}
