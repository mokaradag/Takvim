'use client';
import { evidenceOrdinal } from '../../../domain/ai/evidenceContract.js';
import { inlineText } from './assistantMarkdown.js';
import { EvidenceReference } from './EvidenceCard.jsx';
import { SourceReference } from './EvidenceSource.jsx';

function containsLink(nodes) {
  return nodes.some(node => node.type === 'link' || node.children && containsLink(node.children));
}

/** Düğümlerin içinde (iç içe de olsa) atıf var mı? */
function containsCitation(nodes, evidenceIds) {
  return nodes.some((node) => (node.type === 'cite' && evidenceIds?.has(node.id)) || (node.children && containsCitation(node.children, evidenceIds)));
}

/** Kalın düğüm: sıra çocuklardan ÖNCE alınır (sunucunun gezintisiyle aynı: önce düğüm, sonra çocukları). */
function renderStrong(node, key, evidenceIds, bindings) {
  const ordinal = bindings ? bindings.counter.next++ : -1;
  const element = <strong key={key}>{renderInline(node.children, key, evidenceIds, bindings)}</strong>;
  if (bindings?.insideLink || containsLink(node.children) || containsCitation(node.children, evidenceIds)) return element;
  const link = bindings?.sources?.get(ordinal);
  if (link && inlineText(node.children) === link.text) {
    return <SourceReference key={key} sources={link.sources} text={link.text} className="ice-ref">{element}</SourceReference>;
  }
  const anchor = bindings?.anchors.get(ordinal);
  const card = anchor ? bindings.cards.get(anchor.card) : null;
  if (!card || inlineText(node.children) !== anchor.text) return element;
  return <EvidenceReference key={key} card={card} receivedAt={bindings.receivedAt} expiresAt={bindings.expiresAt} focusFallbackRef={bindings.focusFallbackRef} text={anchor.text}>{element}</EvidenceReference>;
}

/** Çözümleyicinin doğruladığı bağlantı; içinde atıf varsa kaynak düğmesinin yanında ayrı durur. */
function renderLink(node, key, evidenceIds, bindings) {
  const separate = containsCitation(node.children, evidenceIds);
  const label = renderInline(node.children, key, evidenceIds, bindings && !separate ? { ...bindings, insideLink: true } : bindings);
  const link = (
    <a key={key} href={node.href} aria-label={separate ? 'Bağlantıyı aç: ' + inlineText(node.children) : undefined} target="_blank" rel="noopener noreferrer nofollow" referrerPolicy="no-referrer" title={node.href}>
      {node.image ? 'Görsel: ' : null}
      {separate ? 'Bağlantıyı aç' : label}
    </a>
  );
  return separate ? <span key={key}>{label} {link}</span> : link;
}

/** Atıf: yalnızca sunucunun bu yanıta bağladığı kanıt kimliği kaynak numarası olur; sayısız cümlelerde de gerçek atıf açılabilir. */
function renderCitation(node, key, evidenceIds) {
  if (!evidenceIds?.has(node.id)) return `【${node.id}】`;
  const source = evidenceIds.get?.(node.id);
  const number = evidenceOrdinal(node.id);
  return source?.label
    ? <SourceReference key={key} sources={[source]} className="assistant-md-cite">{number}</SourceReference>
    : <span key={key} role="img" className="assistant-md-cite" aria-label={`Kaynak ${number}`}>{number}</span>;
}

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
      case 'strong':
        return renderStrong(node, key, evidenceIds, bindings);
      case 'em':
        return <em key={key}>{renderInline(node.children, key, evidenceIds, bindings)}</em>;
      case 'del':
        return <del key={key}>{renderInline(node.children, key, evidenceIds, bindings)}</del>;
      case 'link':
        return renderLink(node, key, evidenceIds, bindings);
      case 'group':
        return <span key={key}>{renderInline(node.children, key, evidenceIds, bindings)}</span>;
      case 'cite':
        return renderCitation(node, key, evidenceIds);
      default:
        return null;
    }
  });
}
