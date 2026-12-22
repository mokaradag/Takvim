'use client';
import { cloneElement, memo, useEffect, useMemo, useRef, useState } from 'react';
import { Tooltip } from '../../../components/ui-extras';
import { Icons } from '../../../components/icons';
import { EVIDENCE_CARD_LIMITS, evidenceCardsExpired } from '../../../domain/ai/evidenceCards.js';
import { ANSWER_CHART_FENCE, parseAnswerChart } from '../../../domain/ai/answerChart.js';
import { AnswerChart } from './AnswerChart.jsx';
import { copyTextToClipboard } from './assistantInteraction.js';
import { createAssistantMarkdownParser, inlineText } from './assistantMarkdown.js';
import { blockStrongStarts } from './evidenceCardAnchors.js';
import { evidenceTimeLabel } from './assistantPresentation.js';
import { EvidenceReference } from './EvidenceCard.jsx';

/**
 * Rota AI yanıtının çizimi. Ağaç `assistantMarkdown.js` tarafından üretilir;
 * burada yalnızca React öğelerine çevrilir. Metin her zaman kaçışlı metin
 * düğümüdür, HTML enjekte edilmez. Bağlantılar yeni sekmede, yönlendiren
 * bilgisi gönderilmeden açılır ve hedef adres başlıkta görünür (yanıltıcı
 * bağlantı metnine karşı). Görsel yüklenmez; görsel bağlantısı açıkça
 * "Görsel:" önekiyle gösterilir.
 */

const HEADING_TAGS = { 1: 'h3', 2: 'h3', 3: 'h4' };

function CodeBlock({ language, text }) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef(null);
  useEffect(() => () => clearTimeout(timerRef.current), []);
  const copy = async () => {
    const ok = await copyTextToClipboard(text);
    setCopied(ok);
    clearTimeout(timerRef.current);
    if (ok) timerRef.current = setTimeout(() => setCopied(false), 2000);
  };
  return (
    <figure className="assistant-md-code">
      <figcaption className="assistant-md-code-head">
        <span>{language || 'kod'}</span>
        <button type="button" className="assistant-md-code-copy" onClick={copy} aria-label={copied ? 'Kod kopyalandı' : 'Kodu kopyala'}>
          {copied ? <Icons.Check size={12} aria-hidden="true" /> : <Icons.Copy size={12} aria-hidden="true" />}
          <span>{copied ? 'Kopyalandı' : 'Kopyala'}</span>
        </button>
      </figcaption>
      <pre tabIndex={0}><code>{text}</code></pre>
    </figure>
  );
}

// Aynı anda yalnız son etkileşimin kaynağı görünür. Çıpa kaydırma alanından çıkınca bağı bırak.
function SourceTooltip({ children, content }) {
  const [anchor, setAnchor] = useState(null);
  useEffect(() => {
    if (!anchor) return;
    const release = event => { if (event.target !== anchor) setAnchor(null); };
    const observer = typeof IntersectionObserver === 'function' && new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) setAnchor(null);
    });
    observer?.observe?.(anchor);
    document.addEventListener('rota-source-focus', release);
    return () => {
      observer?.disconnect?.();
      document.removeEventListener('rota-source-focus', release);
    };
  }, [anchor]);
  const claim = event => {
    event.currentTarget.dispatchEvent(new Event('rota-source-focus', { bubbles: true }));
    setAnchor(event.currentTarget);
  };
  return <Tooltip asChild disabled={!anchor} title="Doğrulanmış Rota kaynağı" content={content}>
    {cloneElement(children, { onFocus: claim, onMouseEnter: claim, onKeyDown: e => {
      if (!anchor && e.key !== 'Escape' && e.key !== 'Tab' && !e.altKey && !e.ctrlKey && !e.metaKey) claim(e);
    }, onMouseLeave: e => {
      if (e.currentTarget !== document.activeElement) setAnchor(null);
    }, onBlur: () => setAnchor(null) })}
  </Tooltip>;
}

const sourceDescription = source => [source.id, source.label, evidenceTimeLabel(source.generatedAt)].filter(Boolean).join(' · ');

/**
 * Satır içi düğümler → React öğeleri. `bindings` (yalnızca geçici kanıt kartı olan canlı yanıtta) kalın düğümleri çizim
 * sırasıyla sayar; sunucunun bağladığı sıradaki düğüm, görünen metni bağın metniyle birebir aynıysa kart tetikleyicisine
 * sarılır. Metin değişmez; uyuşmazlıkta düğüm olağan kalın metindir.
 */
export function renderInline(nodes = [], keyPrefix = 'i', evidenceIds = null, bindings = null) {
  return nodes.map((node, index) => {
    const key = `${keyPrefix}-${index}`;
    switch (node.type) {
      case 'text':
        return node.value;
      case 'break':
        return <br key={key} />;
      case 'code':
        return <code key={key} className="assistant-md-inline-code">{node.value}</code>;
      case 'strong': {
        // Sıra, çocuklardan ÖNCE alınır (sunucunun gezintisiyle aynı: önce düğüm, sonra çocukları).
        const ordinal = bindings ? bindings.counter.next++ : -1;
        const element = <strong key={key}>{renderInline(node.children, key, evidenceIds, bindings)}</strong>;
        const link = bindings?.sources?.get(ordinal);
        if (link && inlineText(node.children) === link.text) {
          return <SourceTooltip key={key} content={link.description}>
            <span className="ice-ref" tabIndex={0}>{element}</span>
          </SourceTooltip>;
        }
        const anchor = bindings?.anchors.get(ordinal);
        const card = anchor ? bindings.cards.get(anchor.card) : null;
        if (!card || inlineText(node.children) !== anchor.text) return element;
        return <EvidenceReference key={key} card={card} receivedAt={bindings.receivedAt} expiresAt={bindings.expiresAt} focusFallbackRef={bindings.focusFallbackRef} text={anchor.text}>{element}</EvidenceReference>;
      }
      case 'em':
        return <em key={key}>{renderInline(node.children, key, evidenceIds, bindings)}</em>;
      case 'del':
        return <del key={key}>{renderInline(node.children, key, evidenceIds, bindings)}</del>;
      case 'link':
        return (
          <a key={key} href={node.href} target="_blank" rel="noopener noreferrer nofollow" referrerPolicy="no-referrer" title={node.href}>
            {node.image ? 'Görsel: ' : null}
            {renderInline(node.children, key, evidenceIds, bindings)}
          </a>
        );
      case 'group':
        return <span key={key}>{renderInline(node.children, key, evidenceIds, bindings)}</span>;
      case 'cite':
        // Yalnızca sunucunun bu yanıta bağladığı kanıt kimliği kaynak rozeti olur.
        if (!evidenceIds?.has(node.id)) return `【${node.id}】`;
        // Sayı içermeyen kapsam ve kayıt eksikliği cümlelerinde de gerçek atıf açılabilir.
        if (evidenceIds.get?.(node.id)?.label) {
          return <SourceTooltip key={key} content={sourceDescription(evidenceIds.get(node.id))}>
            <sup tabIndex={0} className="assistant-md-cite" aria-label={`Kaynak ${node.id}`}>{node.id}</sup>
          </SourceTooltip>;
        }
        return <sup key={key} className="assistant-md-cite" title={`Kaynak ${node.id}`} aria-label={`Kaynak ${node.id}`}>{node.id}</sup>;
      default:
        return null;
    }
  });
}

/** Yalnızca eğik yazıdan oluşan paragraf (kapsam ya da eksiklik notu) yanıttan ikincil görünür. */
function isNote(children = []) {
  const meaningful = children.filter((node) => !(node.type === 'text' && !String(node.value || '').trim()));
  return meaningful.length === 1 && meaningful[0].type === 'em';
}

/** Blok düğümü → React öğesi. */
export function renderBlock(block, key = 'b', evidenceIds = null, bindings = null) {
  switch (block.type) {
    case 'paragraph':
      return <p key={key} className={isNote(block.children) ? 'assistant-md-note' : undefined}>{renderInline(block.children, key, evidenceIds, bindings)}</p>;
    case 'heading': {
      const Tag = HEADING_TAGS[block.level] || 'h5';
      return <Tag key={key} className="assistant-md-heading">{renderInline(block.children, key, evidenceIds, bindings)}</Tag>;
    }
    case 'code': {
      if (block.language === ANSWER_CHART_FENCE) {
        // Grafik yalnızca bu yanıtın sunucuya bağlı kanıtlarına dayanıyorsa çizilir; aksi hâlde hiç gösterilmez.
        const spec = parseAnswerChart(block.text);
        return spec && evidenceIds && spec.evidence.every((id) => evidenceIds.has(id)) ? <AnswerChart key={key} spec={spec} /> : null;
      }
      return <CodeBlock key={key} language={block.language} text={block.text} />;
    }
    case 'rule':
      return <hr key={key} />;
    case 'quote':
      return (
        <blockquote key={key} className={block.tone ? `assistant-md-callout is-${block.tone}` : undefined}>
          {block.children.map((child, index) => renderBlock(child, `${key}-${index}`, evidenceIds, bindings))}
        </blockquote>
      );
    case 'list': {
      const Tag = block.ordered ? 'ol' : 'ul';
      return (
        <Tag key={key} className={`assistant-md-list${block.tight ? ' is-tight' : ''}`} start={block.ordered && block.start !== 1 ? block.start : undefined}>
          {block.items.map((item, index) => (
            <li key={`${key}-${index}`}>{item.map((child, childIndex) => renderBlock(child, `${key}-${index}-${childIndex}`, evidenceIds, bindings))}</li>
          ))}
        </Tag>
      );
    }
    case 'table':
      return (
        <div key={key} className="assistant-md-table" tabIndex={0} role="group" aria-label="Tablo">
          <table>
            <thead>
              <tr>
                {block.header.map((cell, index) => (
                  <th key={index} scope="col" className={block.align[index] ? `is-${block.align[index]}` : undefined}>{renderInline(cell, `${key}-h${index}`, evidenceIds, bindings)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {row.map((cell, index) => (
                    <td key={index} className={block.align[index] ? `is-${block.align[index]}` : undefined}>{renderInline(cell, `${key}-${rowIndex}-${index}`, evidenceIds, bindings)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    default:
      return null;
  }
}

/**
 * Üst düzey blok; kaynak metni değişmediyse yeniden çizilmez. Akış sürerken
 * yalnızca büyüyen son blok yeniden çizilir, önceki paragraflar ve kod
 * blokları sabit kalır.
 */
const MarkdownBlock = memo(
  function MarkdownBlock({ block, blockKey, evidenceIds, bindings = null, start = 0 }) {
    // Her çizim kendi sayacıyla başlar: blok yeniden çizilse de sıra kaymaz.
    return renderBlock(block, blockKey, evidenceIds, bindings ? { ...bindings, counter: { next: start } } : null);
  },
  (previous, next) => previous.blockKey === next.blockKey
    && previous.block.source === next.block.source
    && previous.rotaData === next.rotaData
    && previous.evidenceIds === next.evidenceIds
    && previous.bindings === next.bindings
    && previous.start === next.start
);

/**
 * `cards`: yalnızca bu oturumda yeni üretilmiş kanıta dayalı yanıtın geçici kanıt kartları (`{ value, receivedAt }`).
 * Kart yoksa çizim yolu eskisiyle aynıdır.
 */
export function AssistantMarkdown({ text, evidence = null, rotaData = false, cards = null, sourceLinks = null }) {
  const parse = useMemo(() => createAssistantMarkdownParser({ rotaData }), [rotaData]);
  const blocks = useMemo(() => parse(text), [parse, text]);
  const evidenceIds = useMemo(
    () => new Map((Array.isArray(evidence) ? evidence : []).filter(item => item?.id).map(item => [item.id, rotaData ? item : null])),
    [evidence, rotaData]
  );
  const focusFallbackRef = useRef(null);
  const [expiredAt, setExpiredAt] = useState(null);
  const receivedAt = rotaData ? cards?.receivedAt : undefined;
  const expiresAt = cards?.expiresAt;
  const expired = expiredAt === receivedAt || evidenceCardsExpired(receivedAt, Date.now(), expiresAt);
  useEffect(() => {
    if (expired || expiresAt !== undefined) return undefined;
    // Her yanıt için tek zamanlayıcı; askıdan dönüşte de duvar saati denetlenir.
    let timer;
    const check = () => {
      clearTimeout(timer);
      if (evidenceCardsExpired(receivedAt)) setExpiredAt(receivedAt);
      else timer = setTimeout(check, receivedAt + EVIDENCE_CARD_LIMITS.ttlMs - Date.now());
    };
    check();
    document.addEventListener('visibilitychange', check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, [expired, expiresAt, receivedAt]);
  // Geçmişte yalnızca bu yanıta yeniden teslim edilen özetler kullanılabilir.
  const history = useMemo(() => {
    if (!rotaData || !Array.isArray(sourceLinks) || sourceLinks.length > EVIDENCE_CARD_LIMITS.maxAnchors || !Array.isArray(evidence)) return null;
    const known = evidenceIds;
    const sources = new Map();
    for (const link of sourceLinks) {
      if (!Number.isSafeInteger(link?.index) || sources.has(link.index) || !Array.isArray(link.ids)
        || !link.ids.length || link.ids.length > 2 || !link.ids.every(id => known.get(id)?.label)) return null;
      const description = link.ids.map(id => sourceDescription(known.get(id))).join(' / ');
      sources.set(link.index, { text: link.text, description });
    }
    return { sources, anchors: new Map() };
  }, [evidence, evidenceIds, sourceLinks, rotaData]);
  const bindings = useMemo(() => (!expired && cards?.value ? {
    anchors: new Map(cards.value.anchors.map((anchor) => [anchor.strong, anchor])),
    cards: new Map(cards.value.cards.map((card) => [card.id, card])),
    receivedAt, expiresAt, focusFallbackRef
  } : history), [cards, expired, expiresAt, receivedAt, history]);
  const starts = useMemo(() => (bindings ? blockStrongStarts(blocks) : null), [bindings, blocks]);
  return (
    <div className="assistant-md" ref={focusFallbackRef} tabIndex={-1}>
      {blocks.map((block, index) => <MarkdownBlock key={index} blockKey={`b${index}`} block={block} evidenceIds={evidenceIds} rotaData={rotaData}
        bindings={bindings} start={starts ? starts[index] : 0} />)}
    </div>
  );
}
