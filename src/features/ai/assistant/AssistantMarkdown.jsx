'use client';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Icons } from '../../../components/icons';
import { EVIDENCE_CARD_LIMITS, evidenceCardsExpired } from '../../../domain/ai/evidenceCards.js';
import { ANSWER_CHART_FENCE, parseAnswerChart } from '../../../domain/ai/answerChart.js';
import { AnswerChart } from './AnswerChart.jsx';
import { copyTextToClipboard } from './assistantInteraction.js';
import { createAssistantMarkdownParser, inlineText } from './assistantMarkdown.js';
import { blockStrongStarts } from './evidenceCardAnchors.js';
import { evidenceOrdinal } from '../../../domain/ai/evidenceContract.js';
import { EvidenceReference } from './EvidenceCard.jsx';
import { SourceReference } from './EvidenceSource.jsx';

/**
 * Rota AI yanıtının çizimi. Ağaç `assistantMarkdown.js` tarafından üretilir;
 * burada yalnızca React öğelerine çevrilir. Metin her zaman kaçışlı metin
 * düğümüdür, HTML enjekte edilmez. Bağlantılar yeni sekmede, yönlendiren
 * bilgisi gönderilmeden açılır ve hedef adres başlıkta görünür (yanıltıcı
 * bağlantı metnine karşı). Görsel yüklenmez; görsel bağlantısı açıkça
 * "Görsel:" önekiyle gösterilir.
 */

/** Soru konuşmanın üçüncü düzey başlığıdır; yanıtın başlıkları onun altındadır. */
const HEADING_TAGS = { 1: 'h4', 2: 'h4', 3: 'h5' };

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

/**
 * Satır içi düğümler → React öğeleri. `bindings` (yalnızca geçici kanıt kartı olan canlı yanıtta) kalın düğümleri çizim
 * sırasıyla sayar; sunucunun bağladığı sıradaki düğüm, görünen metni bağın metniyle birebir aynıysa kart tetikleyicisine
 * sarılır. Metin değişmez; uyuşmazlıkta düğüm olağan kalın metindir.
 */
function containsCitation(nodes) {
  return nodes.some((node) => node.type === 'cite' || (node.children && containsCitation(node.children)));
}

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
          return <SourceReference key={key} sources={link.sources} text={link.text} className="ice-ref">{element}</SourceReference>;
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
        // Kaynak düğmesi ile dış bağlantının tıklama alanları birbirine girmez.
        if (containsCitation(node.children)) return (
          <span key={key}>
            {renderInline(node.children, key, evidenceIds, bindings)}
            {' '}<a href={node.href} target="_blank" rel="noopener noreferrer nofollow" referrerPolicy="no-referrer">Bağlantıyı aç</a>
          </span>
        );
        return (
          <a key={key} href={node.href} target="_blank" rel="noopener noreferrer nofollow" referrerPolicy="no-referrer" title={node.href}>
            {node.image ? 'Görsel: ' : null}
            {renderInline(node.children, key, evidenceIds, bindings)}
          </a>
        );
      case 'group':
        return <span key={key}>{renderInline(node.children, key, evidenceIds, bindings)}</span>;
      case 'cite': {
        // Yalnızca sunucunun bu yanıta bağladığı kanıt kimliği kaynak numarası olur.
        if (!evidenceIds?.has(node.id)) return `【${node.id}】`;
        const source = evidenceIds.get?.(node.id);
        const number = evidenceOrdinal(node.id);
        // Sayı içermeyen kapsam ve kayıt eksikliği cümlelerinde de gerçek atıf açılabilir.
        return source?.label
          ? <SourceReference key={key} sources={[source]} className="assistant-md-cite">{number}</SourceReference>
          : <span key={key} role="img" className="assistant-md-cite" aria-label={`Kaynak ${number}`}>{number}</span>;
      }
      default:
        return null;
    }
  });
}

const DATE_CELL = /^\s*\d{1,2} \p{L}{3,9} \d{4}\s*$/u;

/** Hizası ve tek tarihten oluşan hücrenin bölünmezliği. */
function cellClass(align, cell) {
  const date = cell.length === 1 && cell[0].type === 'text' && DATE_CELL.test(cell[0].value);
  return [align && `is-${align}`, date && 'is-date'].filter(Boolean).join(' ') || undefined;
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
      const Tag = HEADING_TAGS[block.level] || 'h6';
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
                    <td key={index} className={cellClass(block.align[index], cell)}>{renderInline(cell, `${key}-${rowIndex}-${index}`, evidenceIds, bindings)}</td>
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
      sources.set(link.index, { text: link.text, sources: link.ids.map(id => known.get(id)) });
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
