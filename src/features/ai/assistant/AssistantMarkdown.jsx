'use client';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Icons } from '../../../components/icons';
import { EVIDENCE_CARD_LIMITS, evidenceCardsExpired } from '../../../domain/ai/evidenceCards.js';
import { ANSWER_CHART_FENCE, parseAnswerChart } from '../../../domain/ai/answerChart.js';
import { AnswerChart } from './AnswerChart.jsx';
import { copyTextToClipboard } from './assistantInteraction.js';
import { createAssistantMarkdownParser, hasTopHeading, isNoteParagraph } from './assistantMarkdown.js';
import { AnswerSheet, RankedList } from './AnswerSheet.jsx';
import { renderInline } from './AssistantInline.jsx';
import { blockStrongStarts } from './evidenceCardAnchors.js';
import { answerSections, rankedList } from './yanitTablosu.js';

export { renderInline };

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

const DATE_CELL = /^\s*\d{1,2} \p{L}{3,9} \d{4}\s*$/u;

/** Hizası ve tek tarihten oluşan hücrenin bölünmezliği. */
function cellClass(align, cell) {
  const date = cell.length === 1 && cell[0].type === 'text' && DATE_CELL.test(cell[0].value);
  return [align && `is-${align}`, date && 'is-date'].filter(Boolean).join(' ') || undefined;
}

const CALLOUT_ICONS = { info: Icons.Info, warning: Icons.Alert, success: Icons.Check };

/** Kutunun tonu simgeyle de okunur; ilk söz tonu zaten yazar. */
function CalloutMark({ tone }) {
  const Icon = CALLOUT_ICONS[tone] || Icons.Info;
  return <span className="assistant-md-callout-mark" aria-hidden="true"><Icon size={18} /></span>;
}

/** Blok düğümü → React öğesi. */
export function renderBlock(block, key = 'b', evidenceIds = null, bindings = null, printing = false) {
  switch (block.type) {
    case 'paragraph':
      return <p key={key} className={isNoteParagraph(block) ? 'assistant-md-note' : undefined}>{renderInline(block.children, key, evidenceIds, bindings)}</p>;
    case 'heading': {
      const Tag = printing ? 'h' + Math.min(6, Math.max(3, block.level + Number(printing))) : HEADING_TAGS[block.level] || 'h6';
      return <Tag key={key} className="assistant-md-heading">{renderInline(block.children, key, evidenceIds, bindings)}</Tag>;
    }
    case 'code': {
      if (block.language === ANSWER_CHART_FENCE) {
        // Grafik yalnızca bu yanıtın sunucuya bağlı kanıtlarına dayanıyorsa çizilir; aksi hâlde hiç gösterilmez.
        const spec = verifiedChart(block, evidenceIds);
        return spec ? <AnswerChart printing={printing} key={key} spec={spec} sources={spec.evidence.map((id) => evidenceIds.get(id))} /> : null;
      }
      return <CodeBlock key={key} language={block.language} text={block.text} />;
    }
    case 'rule':
      return <hr key={key} />;
    case 'quote':
      return (
        <blockquote key={key} className={block.tone ? `assistant-md-callout is-${block.tone}` : undefined}>
          {block.tone && <CalloutMark tone={block.tone} />}
          {block.children.map((child, index) => renderBlock(child, `${key}-${index}`, evidenceIds, bindings, printing))}
        </blockquote>
      );
    case 'list': {
      const Tag = block.ordered ? 'ol' : 'ul';
      return (
        <Tag key={key} className={`assistant-md-list${block.tight ? ' is-tight' : ''}`} start={block.ordered && block.start !== 1 ? block.start : undefined}>
          {block.items.map((item, index) => (
            <li key={`${key}-${index}`}>{item.map((child, childIndex) => renderBlock(child, `${key}-${index}-${childIndex}`, evidenceIds, bindings, printing))}</li>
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
  function MarkdownBlock({ block, blockKey, printing, evidenceIds, bindings = null, start = 0 }) {
    // Her çizim kendi sayacıyla başlar: blok yeniden çizilse de sıra kaymaz.
    return renderBlock(block, blockKey, evidenceIds, bindings ? { ...bindings, counter: { next: start } } : null, printing);
  },
  (previous, next) => previous.blockKey === next.blockKey && previous.printing === next.printing
    && previous.block.source === next.block.source
    && previous.rotaData === next.rotaData
    && previous.evidenceIds === next.evidenceIds
    && previous.bindings === next.bindings
    && previous.start === next.start
);

/** Kanıtlı yanıtın tablosu ya da sıralı listesi; ölçüt ve kaynak satırları tablonun sayfasındadır. */
const AnswerSection = memo(
  function AnswerSection({ blocks, section, starts, evidenceIds, bindings, quiet }) {
    const block = blocks[section.index];
    const start = (index) => (index === null || !starts ? 0 : starts[index]);
    if (section.ratios) return <RankedList block={block} ratios={section.ratios} evidenceIds={evidenceIds} bindings={bindings} start={start(section.index)} />;
    return (
      <AnswerSheet block={block} criteria={blocks[section.criteria]} source={blocks[section.source]} evidenceIds={evidenceIds} bindings={bindings} quiet={quiet}
        starts={{ criteria: start(section.criteria), table: start(section.index), source: start(section.source) }} />
    );
  }
);

/** Blokların çizim birimleri. Genel sohbetin tabloları ve listeleri olduğu gibi kalır. */
function drawnSections(blocks, rotaData, charts) {
  if (!rotaData) return blocks.map((_, index) => ({ index }));
  return answerSections(blocks).map((section) => {
    const block = blocks[section.index];
    const ratios = block.type === 'list' ? rankedList(block, charts) : null;
    return ratios ? { ...section, ratios } : section;
  });
}

function verifiedChart(block, evidenceIds) {
  if (!evidenceIds || block.type !== 'code' || block.language !== ANSWER_CHART_FENCE) return null;
  const spec = parseAnswerChart(block.text);
  return spec?.evidence.every(id => evidenceIds.has(id)) ? spec : null;
}

/**
 * `cards`: yalnızca bu oturumda yeni üretilmiş kanıta dayalı yanıtın geçici kanıt kartları (`{ value, receivedAt }`).
 * Kart yoksa çizim yolu eskisiyle aynıdır. `arriving`: doğrulanmış yanıt şimdi
 * geldi; bütün metin yerindedir, bölümler sırayla belirir ve hareket bitince iz kalmaz.
 */
export function AssistantMarkdown({ text, printing = false, evidence = null, rotaData = false, cards = null, sourceLinks = null, arriving = false }) {
  const parse = useMemo(() => createAssistantMarkdownParser({ rotaData }), [rotaData]);
  const blocks = useMemo(() => parse(text), [parse, text]);
  const printOffset = printing && (hasTopHeading(blocks) ? 2 : 1);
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
  const charts = useMemo(() => blocks.map(block => verifiedChart(block, evidenceIds)).filter(Boolean), [blocks, evidenceIds]);
  const sections = useMemo(() => drawnSections(blocks, rotaData, charts), [blocks, rotaData, charts]);
  const [settled, setSettled] = useState(false);
  useEffect(() => { if (!arriving) setSettled(true); }, [arriving]);
  const onSettled = (event) => { if (event.target === event.currentTarget.lastElementChild) setSettled(true); };
  return (
    <div className={arriving && !settled ? 'assistant-md is-arriving' : 'assistant-md'} onAnimationEnd={arriving && !settled ? onSettled : undefined} ref={focusFallbackRef} tabIndex={-1}>
      {sections.map((section) => {
        const { index } = section;
        return section.sheet || section.ratios
          ? <AnswerSection key={index} blocks={blocks} section={section} starts={starts} evidenceIds={evidenceIds} bindings={bindings} quiet={charts.length > 0} />
          : <MarkdownBlock printing={printOffset} key={index} blockKey={`b${index}`} block={blocks[index]} evidenceIds={evidenceIds} rotaData={rotaData} bindings={bindings} start={starts ? starts[index] : 0} />;
      })}
    </div>
  );
}
