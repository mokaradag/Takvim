'use client';
import { assistantMarkdownText } from './assistantMarkdown.js';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Icons } from '../../../components/icons';
import { ASSISTANT_MODES, assistantModeLabel } from '../../../domain/ai/assistantContract.js';
import { Avatar } from '../../../components/ui';
import { AssistantMark } from '../../../components/AssistantMark.jsx';
import { AssistantMarkdown } from './AssistantMarkdown.jsx';
import { SourceList } from './EvidenceSource.jsx';
import { FillingStone, PhaseLine, StepList } from './AnswerProgress.jsx';
import { ConversationGuide } from './ConversationGuide.jsx';
import { resolveAssistantAppearance } from './assistantAppearance.js';
import { elapsedLabel } from '../../../lib/elapsed.js';
import { copyTextToClipboard } from './assistantInteraction.js';
import {
  answerBasis,
  evidenceSummaryLabel,
  HEADING_QUESTION_CHARS,
  isGroundingFailure,
  isHeadingQuestion,
  passedStepLabels,
  shownFinishNote,
  UNANSWERED_NOTICE
} from './assistantPresentation.js';
import { useConversationFollow } from './useConversationFollow.js';

/**
 * Konuşma akışı. Her tur bir rapor bölümüdür: soru başlıktır, yanıt kutusuz
 * okunur, tek satırlık künye yanıtı kapatır. Yanıt hazırlanırken aynı satır
 * sunucunun bildirdiği evreyi gösterir. Sorunun yanıttan nasıl ayrıldığı
 * görünüm tercihidir ve yalnızca biçim dosyasındadır.
 *
 * Akan metin canlı bölge DEĞİLDİR (her parça okunmaz); anlamlı durum
 * değişiklikleri panelin tek canlı bölgesinden duyurulur. Kaydırma yalnızca
 * kullanıcı en alttayken yeni metni izler; yukarı kaydıran kullanıcı geri
 * çekilmez, sağ alttaki düğmeyle en yeniye döner.
 */

const DEFAULT_APPEARANCE = resolveAssistantAppearance(null);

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
    <button type="button" className="rota-assistant-foot-action" data-tour="bilgin.kopyala" onClick={copy} aria-label={copied ? 'Yanıt kopyalandı' : 'Yanıtı kopyala'}>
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

/** Yanıtın künyesi: dayanak, veri zamanı, kaynaklar ve kopyalama. */
function AnswerLine({ answer, evidence, listId, listed, onList, trail }) {
  const basis = answerBasis(answer, evidence);
  const note = shownFinishNote(answer.finishReason);
  return (
    <>
      {basis && <span>{basis}</span>}
      {evidence.length > 0 && (
        <button type="button" className="rota-assistant-foot-action" data-tour="bilgin.kaynak" aria-expanded={listed} aria-controls={listed ? listId : undefined} onClick={onList}>
          <Icons.Database size={14} aria-hidden="true" />{evidenceSummaryLabel(evidence)}
        </button>
      )}
      {!isGroundingFailure(answer.finishReason) && <CopyAnswerButton source={answer.content} evidence={answer.evidence} rotaData={answer.rotaData} />}
      {trail}
      {answer.mode === ASSISTANT_MODES.DEEP && <span>{assistantModeLabel(ASSISTANT_MODES.DEEP)}</span>}
      {note && <span className="rota-assistant-finish-note">{note}</span>}
    </>
  );
}

/**
 * Yanıtın tek satırı. Hazırlanırken im çalışır; tamamlanınca aynı im taşa döner ve satır yanıtın künyesi olur.
 * Adım izinde geride kalan adımlar satırın altında birikir: soru ile süren evre arasında boş yer açılmaz, yanıt gelince künyedeki düğmeye toplanır.
 */
function AnswerFoot({ answer, active, view, progress }) {
  const [listed, setListed] = useState(false);
  const [trailOpen, setTrailOpen] = useState(false);
  const listId = useId();
  const evidence = (!active && answer.evidence) || [];
  const shown = listed && evidence.length > 0;
  const written = Boolean(answer?.content);
  const line = active && <PhaseLine written={written} phase={progress?.phase} topic={progress?.topic} startedAt={progress?.startedAt} startedTick={progress?.startedTick} />;
  const passed = view === 'iz' && !active ? passedStepLabels(answer.steps).length : 0;
  const trail = passed > 0 && (
    <button type="button" className="rota-assistant-foot-action" aria-expanded={trailOpen} aria-controls={trailOpen ? `${listId}-adim` : undefined} onClick={() => setTrailOpen((open) => !open)}>
      <Icons.TextMedium size={14} aria-hidden="true" />{passed} adım, {elapsedLabel(Math.max(1000, answer.durationMs))}
    </button>
  );
  return (
    <>
      {active && view === 'tas' && !written ? <div className="rota-assistant-filling"><FillingStone passed={progress?.steps?.length} /><div>{line}</div></div> : (
        <div className="rota-assistant-foot" data-tour="bilgin.kunye">
          <AssistantMark size={20} working={active} />
          {line || <AnswerLine answer={answer} evidence={evidence} listId={listId} listed={shown} onList={() => setListed((open) => !open)} trail={trail} />}
        </div>
      )}
      {active && view === 'iz' && !written && <StepList steps={progress?.steps} reserved={progress?.grounded} />}
      {trail && trailOpen && <StepList id={`${listId}-adim`} steps={answer.steps} />}
      {shown && <SourceList id={listId} evidence={evidence} />}
    </>
  );
}

/**
 * Kopan akışın sonucu sunucudan okunana kadar bildirim ve yeniden deneme bekletilir. Kullanıcının kendi durdurduğu yanıtta
 * bekletilmez: okuma arkada sürer, kayıtlı yanıt bulunursa yerine konur; aynı turu yeniden denemek sunucuda da güvenlidir.
 */
function answerState(answer, resultPending) {
  const status = answer?.status || 'waiting';
  const reconciling = resultPending && status !== 'stopped';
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

/** Uzun ileti birkaç satıra kısalır; gerçekten sığmıyorsa bütünü düğmeyle açılır. */
function LongQuestion({ content }) {
  const text = useRef(null);
  const [open, setOpen] = useState(false);
  const [clamped, setClamped] = useState(false);
  useEffect(() => {
    const node = text.current;
    if (open || !node || typeof ResizeObserver !== 'function') return undefined;
    const observer = new ResizeObserver(() => {
      const clipped = node.scrollHeight > node.clientHeight + 1;
      if (!clipped && node.nextElementSibling === document.activeElement) node.closest('.rota-assistant-user')?.focus();
      setClamped(clipped);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [content, open]);
  useLayoutEffect(() => {
    const more = text.current?.nextElementSibling;
    if (!open && more && more === document.activeElement) more.scrollIntoView?.({ block: 'nearest' });
  }, [open]);
  return (
    <>
      <p ref={text} className={`rota-assistant-user-text${open || typeof ResizeObserver !== 'function' ? '' : ' is-short'}`}><span className="sr-only">Siz: </span>{content}</p>
      {(clamped || open) && (
        <button type="button" className="rota-assistant-user-more" aria-expanded={open} onClick={() => setOpen((shown) => !shown)}>{open ? 'Daralt' : 'Tamamını göster'}</button>
      )}
    </>
  );
}

/** @param {{ name: string, employeeNo: string|null }|null} [props.asker] soruyu soran; fotoğrafı sorunun solunda durur, ekran okuyucu "Siz" der */
export function UserMessage({ content, contextTrimmed, asker = null, printing = false }) {
  const heading = printing || isHeadingQuestion(content);
  const Question = printing ? 'h2' : 'h3';
  return (
    <div className="rota-assistant-user" tabIndex={printing ? undefined : -1}>
      {asker && !printing && <span className="rota-assistant-user-photo" aria-hidden="true"><Avatar name={asker.name} employeeNo={asker.employeeNo} lookupPerson={false} size="sm" /></span>}
      <div className="rota-assistant-user-copy">
        {heading ? <Question className="rota-assistant-user-text"><span className="sr-only">Siz: </span>{content}</Question> : (
          <>
            <h3 className="sr-only">{content.slice(0, HEADING_QUESTION_CHARS)}{content.length > HEADING_QUESTION_CHARS ? '…' : ''}</h3>
            <LongQuestion content={content} />
          </>
        )}
        {contextTrimmed && (
          <small className="rota-assistant-context-note">Konuşma uzun olduğu için en eski iletiler bu yanıtın bağlamına alınmadı.</small>
        )}
      </div>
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

/**
 * Tek tur: kullanıcı iletisi ve yanıtın o anki durumu.
 *
 * @param {{ phase: string, topic: string|null, steps?: object[], startedAt?: number, grounded?: boolean }|null} [props.progress] süren üretimin bildirilen durumu
 * @param {'iz'|'satir'|'tas'} [props.waiting] yanıt hazırlanırken gösterilen (bkz. assistantAppearance.js)
 */
export function AssistantTurn({ turn, asker = null, reducedMotion = false, progress = null, waiting = 'iz', canRetry = false, reconciling = false, onRetry, onAction }) {
  const { user, answer } = turn;
  const { status, active, complete, hasText, partial, failure, notice, unfinished } = answerState(answer, reconciling);
  // Yanıt bu görünüm açıkken hazırlandı mı? Metin ve tamamlanma aynı anda gelse de bilinir.
  const section = useRef(null);
  const noticeFocused = useRef(false);
  useLayoutEffect(() => {
    if (!notice && noticeFocused.current) {
      noticeFocused.current = false;
      if (complete && document.activeElement === document.body) {
        section.current?.querySelector('.rota-assistant-user')?.focus({ preventScroll: true });
      }
    }
  }, [notice, complete]);
  const [prepared, setPrepared] = useState(active);
  if (active && !prepared) setPrepared(true);
  return (
    <section className="rota-assistant-turn" data-tour="bilgin.yanit" data-turn={turn.key} ref={section}
      onFocusCapture={event => { noticeFocused.current = Boolean(event.target.closest('.rota-assistant-notice-actions')); }}
      onBlurCapture={event => { if (event.relatedTarget || (event.target.isConnected && !event.target.disabled)) noticeFocused.current = false; }}>
      <UserMessage content={user.content} contextTrimmed={turn.contextTrimmed} asker={asker} />
      <div className={`rota-assistant-answer is-${status}`} aria-busy={active || undefined}>
        <span className="sr-only">Bilgin: </span>
        {hasText && <AnswerText answer={answer} arriving={prepared && !reducedMotion} complete={complete} />}
        {unfinished && <p className="rota-assistant-partial-note">{unfinished}</p>}
        {(active || complete) && <AnswerFoot answer={answer} active={active} view={waiting} progress={progress} />}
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

/**
 * Konuşma akışı; alt kenarın izlenmesi `useConversationFollow`, sorular arasında gezinme `ConversationGuide` içindedir.
 *
 * @param {{ messages: string, navigation: string, waiting: string }} [props.appearance] görünüm tercihleri
 * @param {HTMLElement|null} [props.headSlot] başlıkta soru dizini düğmesinin yeri
 * @param {HTMLElement|null} [props.sourceSlot] okunan yanıtın kaynaklarının yeri; yoksa kaynaklar yalnız künyeden açılır
 */
export function AssistantThread({ conversationKey, turns, asker = null, progress = null, retryKey = null, reconciling = false, onRetry, onAction, reducedMotion = false, appearance = DEFAULT_APPEARANCE, headSlot = null, sourceSlot = null, children = null }) {
  const last = turns[turns.length - 1];
  const status = last?.answer?.status || '';
  const reading = useRef(null);
  const { scrollRef, following, jump, goTo, handlers } = useConversationFollow({
    conversationKey,
    reading, turnCount: turns.length,
    hasNotice: Boolean(children),
    growth: `${status}:${last?.answer?.content?.length || 0}:${progress?.steps?.length || 0}`,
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
            asker={asker}
            reducedMotion={reducedMotion}
            progress={turn === last ? progress : null}
            waiting={appearance.waiting}
            canRetry={retryKey === turn.key}
            reconciling={turn === last && reconciling}
            onRetry={onRetry}
            onAction={onAction}
          />
        ))}
      </div>
      {/* Soru listesi düğmenin üstünde açılır: sıra, boyama sırasıdır. */}
      {!following && turns.length > 0 && (
        <button type="button" className="rota-assistant-jump" aria-label="En yeni iletiye dön" title="En yeni iletiye dön" onClick={() => jump()}>
          <Icons.ArrowDown size={17} aria-hidden="true" />
        </button>
      )}
      <ConversationGuide key={conversationKey} turns={turns} reading={reading} scrollRef={scrollRef} view={appearance.navigation} goTo={goTo} following={following} onLatest={jump} headSlot={headSlot} sourceSlot={sourceSlot} />
    </div>
  );
}
