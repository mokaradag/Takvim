'use client';
import { HoverListCard } from '../../../components/ui-extras';
import { Icons } from '../../../components/icons';
import { evidenceOrdinal } from '../../../domain/ai/evidenceContract.js';
import { CardTitle } from './CardTitle.jsx';
import { evidenceKindLabel, evidenceNotes, evidenceTime, evidenceValue } from './assistantPresentation.js';

/**
 * Yanıtın Rota kaynağı: numarası, künyesi ve numaranın yanında açılan kartı.
 *
 * Yalnızca sunucunun güvenli künyesi gösterilir: tür, etiket, veri zamanı, kapsam ve kısaltma notu, birkaç öne çıkan
 * değer. Kayıt içeriği, sorgu ya da araç adı gösterilmez. Aynı künye yanıtın altındaki kaynak listesinde de kullanılır.
 */

export function SourceFacts({ source }) {
  const time = evidenceTime(source.generatedAt);
  const notes = evidenceNotes(source);
  return (
    <dl className="ice-facts rota-source-facts">
      <div><dt>Tür</dt><dd>{evidenceKindLabel(source.kind)}</dd></div>
      {time && <div><dt>Veri zamanı</dt><dd className="ice-num">{time}</dd></div>}
      {notes.length > 0 && <div><dt>Kapsam</dt><dd>{notes.join(' · ')}</dd></div>}
      {(source.highlights || []).map((highlight, index) => (
        <div key={`${highlight.label}-${index}`} className="is-figure"><dt>{highlight.label}</dt><dd className="ice-num">{evidenceValue(highlight.value, highlight.label, source.kind)}</dd></div>
      ))}
    </dl>
  );
}

const sourceName = (source) => `Kaynak ${evidenceOrdinal(source.id)}: ${source.label}`;

/** Kaynağa bağlı numara ya da ifade. `text` verilirse tetikleyicinin erişilebilir adı o ifadeyle başlar. */
export function SourceReference({ sources, text = '', className, children }) {
  const name = sources.map(sourceName).join(', ');
  const single = sources.length === 1;
  return (
    <HoverListCard
      title={<CardTitle mark={<Icons.Database size={15} />} eyebrow={`Kaynak ${sources.map((source) => evidenceOrdinal(source.id)).join(', ')}`} title={single ? sources[0].label : 'Bu ifadenin kaynakları'} />}
      hideList
      summary={sources.map((source) => (
        <div key={source.id} className="rota-source">
          {!single && <strong>{sourceName(source)}</strong>}
          <SourceFacts source={source} />
        </div>
      ))}
      wrapperClass={className}
      cardClass="ice-card is-single is-source"
      cardLabel={name}
      scrollLabel={`${name} künyesi`}
      triggerLabel={text ? `${text} — ${name}` : name}
      manageFocus
      closable
      closeOnScroll
      restoreFocusOnScroll={false}
    >
      {children}
    </HoverListCard>
  );
}

/** Yanıtın kaynakları; numara yanıttaki numaranın aynısıdır. */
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
