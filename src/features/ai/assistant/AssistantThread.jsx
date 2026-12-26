'use client';
import { assistantMarkdownText } from './assistantMarkdown.js';
import { useEffect, useId, useRef, useState } from 'react';
import { Icons } from '../../../components/icons';
import { ASSISTANT_MODES, assistantModeLabel } from '../../../domain/ai/assistantContract.js';
import { AssistantMark } from '../../../components/AssistantMark.jsx';
import { AssistantMarkdown } from './AssistantMarkdown.jsx';
import { evidenceOrdinal } from '../../../domain/ai/evidenceContract.js';
import { SourceFacts } from './EvidenceSource.jsx';
import { copyTextToClipboard, followState } from './assistantInteraction.js';
import {
  elapsedLabel,
  evidenceSummaryLabel,
  evidenceTime,
  finishReasonNote,
  generationPhaseLabel,
  isGroundingFailure
} from './assistantPresentation.js';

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

const UNANSWERED_NOTICE = Object.freeze({
  tone: 'muted',
  title: 'Bu iletiye yanıt kaydedilmedi',
  message: 'Yanıt tamamlanmadan durdurulmuş ya da bağlantı kesilmiş olabilir.',
  retryable: true,
  action: null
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

function answerBasis(answer, evidence) {
  // Kabul olayı Rota yoluna yönlendirmeyi bildirir. Dayanak, tamamlanan
  // yanıtta gerçekten kullanılan ve kullanıcıya gösterilen kanıtı izler.
  const grounded = Boolean(answer.content) && answer.rotaData === true && evidence.length > 0;
  const latest = evidence.map((item) => item.generatedAt).filter(Boolean).sort().pop();
  return grounded ? ['Rota verisi', evidenceTime(latest)].filter(Boolean).join(' · ')
    : answer.content && answer.finishReason === 'general' ? 'Genel sohbet · Rota verisi okunmadı' : null;
}

/**
 * Yanıtın tek satırı. Hazırlanırken im çalışır ve yanında sunucunun bildirdiği
 * evre durur; tamamlanınca aynı im taşa döner ve satır yanıtın künyesi olur:
 * dayanak, veri zamanı, kaynaklar ve kopyalama.
 */
function AnswerFoot({ answer, active, phase, topic, startedAt }) {
  const [listed, setListed] = useState(false);
  const listId = useId();
  if (active) {
    const label = generationPhaseLabel(phase || (answer?.content ? null : 'sending'), topic)
      || (answer?.content ? 'Yanıt yazılıyor…' : 'Yanıt bekleniyor…');
    return (
      <>
      <div className="rota-assistant-foot">
        <AssistantMark size={20} working />
        <span className="rota-assistant-phase">{label}</span>
        {startedAt && <Elapsed key={startedAt} startedAt={startedAt} />}
      </div>
      </>
    );
  }
  const evidence = answer.evidence || [];
  const basis = answerBasis(answer, evidence);
  const note = finishReasonNote(answer.finishReason);
  return (
    <>
      <div className="rota-assistant-foot">
        <AssistantMark size={20} />
        {basis && <span>{basis}</span>}
        {evidence.length > 0 && (
          <button type="button" className="rota-assistant-foot-action" aria-expanded={listed} aria-controls={listed ? listId : undefined} onClick={() => setListed((shown) => !shown)}>
            <Icons.Database size={14} aria-hidden="true" />{evidenceSummaryLabel(evidence)}
          </button>
        )}
        {!isGroundingFailure(answer.finishReason) && <CopyAnswerButton source={answer.content} evidence={answer.evidence} rotaData={answer.rotaData} />}
        {answer.mode === ASSISTANT_MODES.DEEP && <span>{assistantModeLabel(ASSISTANT_MODES.DEEP)}</span>}
        {note && <span className="rota-assistant-finish-note">{note}</span>}
      </div>
      {listed && evidence.length > 0 && (
        <ul id={listId} className="rota-assistant-sources" aria-label="Yanıtın kaynakları">
          {evidence.map((item) => (
            <li key={item.id}>
              <strong><span className="sr-only">Kaynak </span><span className="assistant-md-cite">{evidenceOrdinal(item.id)}</span> {item.label}</strong>
              <SourceFacts source={item} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** Kısa soru başlık olur; uzun ya da çok satırlı ileti okuma metni olarak kalır. */
const HEADING_QUESTION_CHARS = 180;
const isHeading = (text) => text.length <= HEADING_QUESTION_CHARS && !text.includes('\n');

function answerState(answer, reconciling) {
  const status = answer?.status || 'waiting';
  const active = status === 'waiting' || status === 'streaming';
  const complete = status === 'complete';
  const hasText = Boolean(answer?.content);
  const failure = status === 'unanswered' ? UNANSWERED_NOTICE : answer?.error;
  const partial = hasText && ['stopped', 'interrupted', 'failed'].includes(status);
  const notice = Boolean(failure) && !active && !reconciling;
  return { status, active, complete, hasText, partial, failure, notice };
}

/** Tek tur: kullanıcı iletisi ve yanıtın o anki durumu. */
export function AssistantTurn({ turn, phase = null, topic = null, startedAt = null, canRetry = false, reconciling = false, onRetry, onAction }) {
  const { user, answer } = turn;
  const { status, active, complete, hasText, partial, failure, notice } = answerState(answer, reconciling);
  const Question = isHeading(user.content) ? 'h3' : 'p';
  return (
    <section className="rota-assistant-turn">
      <div className="rota-assistant-user">
        {Question === 'p' && <h3 className="sr-only">{user.content.slice(0, HEADING_QUESTION_CHARS)}{user.content.length > HEADING_QUESTION_CHARS ? '…' : ''}</h3>}
        <Question className="rota-assistant-user-text"><span className="sr-only">Siz: </span>{user.content}</Question>
        {turn.contextTrimmed && (
          <small className="rota-assistant-context-note">Konuşma uzun olduğu için en eski iletiler bu yanıtın bağlamına alınmadı.</small>
        )}
      </div>
      <div className={`rota-assistant-answer is-${status}`} aria-busy={active || undefined}>
        <span className="sr-only">Bilgin: </span>
        {hasText && <AssistantMarkdown sourceLinks={complete ? answer.sourceLinks : null} text={answer.content} evidence={answer.evidence} rotaData={answer.rotaData}
          cards={complete && answer.rotaData === true ? answer.evidenceCards || null : null} />}
        {(reconciling || (partial && !notice)) && (
          <p className="rota-assistant-partial-note">
            {reconciling
              ? 'Yanıtın sonucu kontrol ediliyor; tamamlanmış yanıt sunucuda kaydedilmiş olabilir.'
              : 'Yanıtın bu bölümü tamamlanmadı.'}
          </p>
        )}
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

function atBottom(node) {
  return node.scrollHeight - node.clientHeight - node.scrollTop < 1;
}

function scrollToEnd(node, lastTopRef, smooth = false) {
  if (!node) return;
  if (typeof node.scrollTo === 'function') node.scrollTo({ top: node.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
  else node.scrollTop = node.scrollHeight;
  lastTopRef.current = node.scrollTop;
}

/**
 * Konuşma akışı. `conversationKey` değişince (konuşma değişimi) ve yeni tur
 * eklenince en alta gidilir; akan metin yalnızca izleme sürerken kaydırır.
 */
export function AssistantThread({ conversationKey, turns, phase = null, topic = null, startedAt = null, retryKey = null, reconciling = false, onRetry, onAction, reducedMotion = false, children = null }) {
  const scrollRef = useRef(null);
  const followingRef = useRef(true);
  const lastTopRef = useRef(0);
  const [following, setFollowing] = useState(true);
  const last = turns[turns.length - 1];
  const growth = `${last?.answer?.status || ''}:${last?.answer?.content?.length || 0}`;

  const setFollow = (next) => {
    followingRef.current = next;
    setFollowing(next);
  };

  useEffect(() => {
    followingRef.current = followState({ following: followingRef.current, reason: 'open' });
    setFollowing(followingRef.current);
    scrollToEnd(scrollRef.current, lastTopRef);
  }, [conversationKey, turns.length]);

  useEffect(() => {
    const node = scrollRef.current;
    // Tarayıcı yukarı hareketi uygulamış ancak kaydırma olayını henüz iletmemiş olabilir.
    if (followingRef.current && node && (node.scrollTop >= lastTopRef.current || atBottom(node))) scrollToEnd(node, lastTopRef);
  }, [growth]);

  const onScroll = (event) => {
    const node = event.currentTarget;
    const scrolledUp = node.scrollTop < lastTopRef.current;
    lastTopRef.current = node.scrollTop;
    // Okur yalnız alt kenara ulaştığında izlemeye döner. İçerik kısalınca da tarayıcı burada durur.
    const next = atBottom(node) || (!scrolledUp && followingRef.current);
    if (next !== followingRef.current) setFollow(next);
  };

  return (
    <div className="rota-assistant-thread-wrap">
      {/* Kaydırılabilir bölge klavyeyle odaklanabilir: yalnızca metinden oluşan yanıt da ok tuşlarıyla okunur. */}
      <div ref={scrollRef} className="rota-assistant-thread" onScroll={onScroll} tabIndex={0} role="region" aria-label="Konuşma">
        {children}
        {turns.map((turn) => (
          <AssistantTurn
            key={turn.key}
            turn={turn}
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
        <button
          type="button"
          className="rota-assistant-jump"
          onClick={() => {
            setFollow(followState({ following: false, reason: 'jump' }));
            scrollToEnd(scrollRef.current, lastTopRef, !reducedMotion);
          }}
        >
          <Icons.ArrowDown size={13} aria-hidden="true" /> En yeni
        </button>
      )}
    </div>
  );
}
