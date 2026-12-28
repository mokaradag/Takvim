'use client';
import { assistantMarkdownText } from './assistantMarkdown.js';
import { useEffect, useId, useRef, useState } from 'react';
import { Icons } from '../../../components/icons';
import { ASSISTANT_MODES, assistantModeLabel } from '../../../domain/ai/assistantContract.js';
import { AssistantMark } from '../../../components/AssistantMark.jsx';
import { AssistantMarkdown } from './AssistantMarkdown.jsx';
import { evidenceOrdinal } from '../../../domain/ai/evidenceContract.js';
import { SourceFacts } from './EvidenceSource.jsx';
import { copyTextToClipboard } from './assistantInteraction.js';
import {
  answerBasis,
  elapsedLabel,
  evidenceSummaryLabel,
  finishReasonNote,
  generationPhaseLabel,
  HEADING_QUESTION_CHARS,
  isGroundingFailure,
  isHeadingQuestion,
  UNANSWERED_NOTICE
} from './assistantPresentation.js';
import { useConversationFollow } from './useConversationFollow.js';

/**
 * Konuşma akışı. Her tur bir rapor bölümüdür: soru başlıktır, yanıt altında
 * kutusuz okunur, tek satırlık künye yanıtı kapatır. Yanıt hazırlanırken aynı
 * satır sunucunun bildirdiği evreyi gösterir.
 *
 * Akan metin canlı bölge DEĞİLDİR (her parça okunmaz); anlamlı durum
 * değişiklikleri panelin tek canlı bölgesinden duyurulur. Kaydırma yalnızca
 * kullanıcı en alttayken yeni metni izler; yukarı kaydıran kullanıcı geri
 * çekilmez, "En yeni" düğmesiyle döner.
 */

export const FAILURE_ACTION_LABELS = Object.freeze({
  settings: 'Ayarlar’ı aç',
  'new-conversation': 'Yeni konuşma başlat',
  'refresh-conversation': 'Konuşmayı yenile',
  reload: 'Sayfayı yenile'
});

/**
 * Kopyalanan metin (görünen yanıt) yalnızca tıklanınca çıkarılır: akış
 * sürerken her çizimde önceki bütün yanıtlar yeniden çözümlenmez.
 */
function CopyAnswerButton({ source, evidence = null, rotaData = false }) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef(null);
  useEffect(() => () => clearTimeout(timerRef.current), []);
  const copy = async () => {
    const evidenceIds = new Set((Array.isArray(evidence) ? evidence : []).map((item) => item?.id).filter(Boolean));
    const ok = await copyTextToClipboard(assistantMarkdownText(source, { evidenceIds, rotaData }));
    setCopied(ok);
    clearTimeout(timerRef.current);
    if (ok) timerRef.current = setTimeout(() => setCopied(false), 2000);
  };
  return (
    <button type="button" className="rota-assistant-foot-action" onClick={copy} aria-label={copied ? 'Yanıt kopyalandı' : 'Yanıtı kopyala'}>
      {copied ? <Icons.Check size={14} aria-hidden="true" /> : <Icons.Copy size={14} aria-hidden="true" />}
      <span className="is-optional">{copied ? 'Kopyalandı' : 'Kopyala'}</span>
    </button>
  );
}

/** Yarım kalan ya da başarısız turun tek satırlık açıklaması ve çıkış yolu. */
function AnswerNotice({ failure, partial, retryable, onRetry, onAction }) {
  const [now, setNow] = useState(Date.now);
  const remaining = Math.max(0, Math.ceil(((failure.retryAt || 0) - now) / 1000));
  useEffect(() => {
    setNow(Date.now());
    if (!retryable || !(failure.retryAt > Date.now())) return undefined;
    const timer = setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (current >= failure.retryAt) clearInterval(timer);
    }, 1000);
    timer.unref?.();
    return () => clearInterval(timer);
  }, [failure.retryAt, retryable]);
  return (
    <div className="rota-assistant-interruption">
      <p><strong>{failure.title}.</strong> {failure.message}{partial && ' Yanıtın bu bölümü tamamlanmadı.'}</p>
      {(retryable || failure.action) && (
        <div className="rota-assistant-notice-actions">
          {retryable && (
            <button type="button" className="btn sm" onClick={onRetry} disabled={remaining > 0}>
              <Icons.Refresh size={12} aria-hidden="true" /> {remaining > 0 ? `${remaining} sn sonra yeniden dene` : 'Yeniden dene'}
            </button>
          )}
          {/* Yanıtlanmamış son tur yeni ileti göndermeyi kapatır; kullanıcıya her zaman bir çıkış yolu kalır. */}
          <button type="button" className="btn ghost sm" onClick={() => onAction(failure.action || 'new-conversation')}>
            {FAILURE_ACTION_LABELS[failure.action || 'new-conversation']}
          </button>
        </div>
      )}
    </div>
  );
}

/** Bekleme uzarsa geçen süre yazılır; kısa beklemede sayaç görünmez. */
const ELAPSED_FROM_MS = 5000;

function Elapsed({ startedAt }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    timer.unref?.();
    return () => clearInterval(timer);
  }, []);
  return now - startedAt >= ELAPSED_FROM_MS ? <span className="rota-assistant-elapsed" aria-hidden="true">{elapsedLabel(now - startedAt)}</span> : null;
}

/** Sunucunun bildirdiği evre ve uzayan beklemede geçen süre. */
function PendingLine({ answer, phase, topic, startedAt }) {
  const written = Boolean(answer?.content);
  const label = generationPhaseLabel(phase || (written ? null : 'sending'), topic) || (written ? 'Yanıt yazılıyor…' : 'Yanıt bekleniyor…');
  return (
    <>
      <span className="rota-assistant-phase">{label}</span>
      {startedAt && <Elapsed key={startedAt} startedAt={startedAt} />}
    </>
  );
}

/** Yanıtın künyesi: dayanak, veri zamanı, kaynaklar ve kopyalama. */
function AnswerLine({ answer, evidence, listId, listed, onList }) {
  const basis = answerBasis(answer, evidence);
  const note = finishReasonNote(answer.finishReason);
  return (
    <>
      {basis && <span>{basis}</span>}
      {evidence.length > 0 && (
        <button type="button" className="rota-assistant-foot-action" aria-expanded={listed} aria-controls={listed ? listId : undefined} onClick={onList}>
          <Icons.Database size={14} aria-hidden="true" />{evidenceSummaryLabel(evidence)}
        </button>
      )}
      {!isGroundingFailure(answer.finishReason) && <CopyAnswerButton source={answer.content} evidence={answer.evidence} rotaData={answer.rotaData} />}
      {answer.mode === ASSISTANT_MODES.DEEP && <span>{assistantModeLabel(ASSISTANT_MODES.DEEP)}</span>}
      {note && <span className="rota-assistant-finish-note">{note}</span>}
    </>
  );
}

export function SourceList({ id, evidence }) {
  return (
    <ul id={id} className="rota-assistant-sources" aria-label="Yanıtın kaynakları">
      {evidence.map((item) => (
        <li key={item.id}>
          <strong><span className="sr-only">Kaynak </span><span className="assistant-md-cite">{evidenceOrdinal(item.id)}</span> {item.label}</strong>
          <SourceFacts source={item} />
        </li>
      ))}
    </ul>
  );
}

/** Yanıtın tek satırı. Hazırlanırken im çalışır; tamamlanınca aynı im taşa döner ve satır yanıtın künyesi olur. */
function AnswerFoot({ answer, active, phase, topic, startedAt }) {
  const [listed, setListed] = useState(false);
  const listId = useId();
  const evidence = (!active && answer.evidence) || [];
  const shown = listed && evidence.length > 0;
  return (
    <>
      <div className="rota-assistant-foot">
        <AssistantMark size={20} working={active} />
        {active ? <PendingLine answer={answer} phase={phase} topic={topic} startedAt={startedAt} />
          : <AnswerLine answer={answer} evidence={evidence} listId={listId} listed={shown} onList={() => setListed((open) => !open)} />}
      </div>
      {shown && <SourceList id={listId} evidence={evidence} />}
    </>
  );
}

function answerState(answer, reconciling) {
  const status = answer?.status || 'waiting';
  const active = status === 'waiting' || status === 'streaming';
  const complete = status === 'complete';
  const hasText = Boolean(answer?.content);
  const failure = status === 'unanswered' ? UNANSWERED_NOTICE : answer?.error;
  const partial = hasText && ['stopped', 'interrupted', 'failed'].includes(status);
  const notice = Boolean(failure) && !active && !reconciling;
  return { status, active, complete, hasText, partial, failure, notice, unfinished: unfinishedNote({ reconciling, partial, notice }) };
}

function unfinishedNote({ reconciling, partial, notice }) {
  if (reconciling) return 'Yanıtın sonucu kontrol ediliyor; tamamlanmış yanıt sunucuda kaydedilmiş olabilir.';
  return partial && !notice ? 'Yanıtın bu bölümü tamamlanmadı.' : null;
}

export function UserMessage({ content, contextTrimmed, printing = false }) {
  const heading = printing || isHeadingQuestion(content);
  const Question = printing ? 'h2' : heading ? 'h3' : 'p';
  return (
    <div className="rota-assistant-user">
      {!heading && <h3 className="sr-only">{content.slice(0, HEADING_QUESTION_CHARS)}{content.length > HEADING_QUESTION_CHARS ? '…' : ''}</h3>}
      <Question className="rota-assistant-user-text"><span className="sr-only">Siz: </span>{content}</Question>
      {contextTrimmed && (
        <small className="rota-assistant-context-note">Konuşma uzun olduğu için en eski iletiler bu yanıtın bağlamına alınmadı.</small>
      )}
    </div>
  );
}

/**
 * Yanıtın metni. Bu oturumda hazırlanan Rota yanıtı doğrulandıktan sonra bütün olarak gelir ve bölüm bölüm yerleşir;
 * geçmişten açılan yanıt yerindedir.
 */
function AnswerText({ answer, arriving, complete }) {
  const grounded = answer.rotaData === true;
  return (
    <AssistantMarkdown sourceLinks={complete ? answer.sourceLinks : null} text={answer.content} evidence={answer.evidence} rotaData={answer.rotaData}
      cards={complete && grounded ? answer.evidenceCards || null : null} arriving={grounded && arriving} />
  );
}

/** Tek tur: kullanıcı iletisi ve yanıtın o anki durumu. */
export function AssistantTurn({ turn, reducedMotion = false, phase = null, topic = null, startedAt = null, canRetry = false, reconciling = false, onRetry, onAction }) {
  const { user, answer } = turn;
  const { status, active, complete, hasText, partial, failure, notice, unfinished } = answerState(answer, reconciling);
  // Yanıt bu görünüm açıkken hazırlandı mı? Metin ve tamamlanma aynı anda gelse de bilinir.
  const [prepared, setPrepared] = useState(active);
  if (active && !prepared) setPrepared(true);
  return (
    <section className="rota-assistant-turn">
      <UserMessage content={user.content} contextTrimmed={turn.contextTrimmed} />
      <div className={`rota-assistant-answer is-${status}`} aria-busy={active || undefined}>
        <span className="sr-only">Bilgin: </span>
        {hasText && <AnswerText answer={answer} arriving={prepared && !reducedMotion} complete={complete} />}
        {unfinished && <p className="rota-assistant-partial-note">{unfinished}</p>}
        {(active || complete) && <AnswerFoot answer={answer} active={active} phase={phase} topic={topic} startedAt={startedAt} />}
        {notice && (
          <AnswerNotice
            failure={failure}
            partial={partial}
            retryable={canRetry && failure.retryable !== false}
            onRetry={() => onRetry(turn.key)}
            onAction={onAction}
          />
        )}
      </div>
    </section>
  );
}

/** Konuşma akışı; alt kenarın izlenmesi `useConversationFollow` içindedir. */
export function AssistantThread({ conversationKey, turns, phase = null, topic = null, startedAt = null, retryKey = null, reconciling = false, onRetry, onAction, reducedMotion = false, children = null }) {
  const last = turns[turns.length - 1];
  const status = last?.answer?.status || '';
  const { scrollRef, following, jump, handlers } = useConversationFollow({
    conversationKey,
    turnCount: turns.length,
    hasNotice: Boolean(children),
    growth: `${status}:${last?.answer?.content?.length || 0}`,
    waiting: status === 'waiting' || status === 'streaming',
    reducedMotion
  });

  return (
    <div className="rota-assistant-thread-wrap">
      {/* Kaydırılabilir bölge klavyeyle odaklanabilir: yalnızca metinden oluşan yanıt da ok tuşlarıyla okunur. */}
      <div ref={scrollRef} className="rota-assistant-thread" {...handlers} tabIndex={0} role="region" aria-label="Konuşma">
        {children}
        {turns.map((turn) => (
          <AssistantTurn
            key={turn.key}
            turn={turn}
            reducedMotion={reducedMotion}
            phase={turn === last ? phase : null}
            topic={turn === last ? topic : null}
            startedAt={turn === last ? startedAt : null}
            canRetry={retryKey === turn.key}
            reconciling={turn === last && reconciling}
            onRetry={onRetry}
            onAction={onAction}
          />
        ))}
      </div>
      {!following && turns.length > 0 && (
        <button type="button" className="rota-assistant-jump" onClick={jump}>
          <Icons.ArrowDown size={13} aria-hidden="true" /> En yeni
        </button>
      )}
    </div>
  );
}
