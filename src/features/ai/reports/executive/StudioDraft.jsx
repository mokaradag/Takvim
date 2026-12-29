'use client';
import React from 'react';
import { Icons } from '../../../../components/icons';
import { sectionNumber } from './studioModel.js';
import { StudioDocumentPreview } from './StudioDocumentPreview.jsx';
import { CoverBand } from './StudioFrame.jsx';

/**
 * Taslak üretilene kadar geçen aşamaların (Yapılandır, Oluştur) ortak çalışma alanı: belge ortada durur, sağ panel
 * aşamaya göre değişir. Belge aynı kaldığı için üretim başladığında okunan yer kaybolmaz. Atölye düzeni soluna anahat
 * ile kaynakları, altına durum satırını ekler. `progress` üretim ekranının düzenidir: `ustte` durumu belgenin üstüne,
 * `kapak` ise kapağın altına koyar.
 */
export function StudioDraft({ report, workshop = false, loading = false, scopeMissing = false, stages = null, progress = null, onOpen = null, draftLabel = '', children }) {
  const { plan, availability, sourceNames, sourcesOpen, check } = report;
  const open = stages ? null : onOpen;
  const cover = progress === 'kapak';
  return <div className={`ers-frame${workshop ? ' is-atolye' : ''}${progress === 'ustte' ? ' has-strip' : cover ? ' is-cover' : ''}`}>
    {workshop && <DraftOutline plan={plan} sources={availability.sourceItems} sourcesOpen={sourcesOpen} onOpen={open} />}
    {progress === 'ustte' ? children : null}
    {cover ? <div className="ers-canvas ers-cover-stage" role="region" aria-label="Belge önizlemesi" tabIndex={0}><CoverBand {...report.cover} />{children}</div> : <StudioDocumentPreview plan={plan} cover={report.cover} sourceNames={sourceNames} loading={loading} scopeMissing={scopeMissing}
      structureError={!check.ok && check.field === 'yapi'} stages={stages} onOpen={open} />}
    {!cover && progress !== 'ustte' ? children : null}
    {workshop && <StudioFootline items={[
      plan && `${plan.filter((section) => section.durum !== 'kapali').length} bölüm`,
      sourcesOpen && `${availability.sourceItems.length} ek kaynak`,
      draftLabel
    ]} />}
  </div>;
}

/** Atölye düzeninin durum satırı. */
export function StudioFootline({ items }) {
  return <p className="ers-footline">{items.filter(Boolean).map((item) => <span key={item}>{item}</span>)}</p>;
}

function DraftOutline({ plan, sources, sourcesOpen, onOpen }) {
  let position = 0;
  return <aside className="ers-outline" aria-label="Belge anahattı">
    <h3 className="ers-outline-head">Anahat</h3>
    <ol className="ers-outline-list">
      {(plan ?? []).map((section) => {
        const closed = section.durum === 'kapali';
        if (!closed) position += 1;
        return <li key={section.kimlik}>
          <button type="button" className={`ers-outline-item${closed ? ' is-closed' : ''}`} disabled={!onOpen}
            onClick={() => onOpen(section.sunucu ? 'sunum' : 'yapi', section.kimlik)}>
            <span className="ers-outline-num">{closed ? '–' : sectionNumber(position - 1)}</span>
            <span className="ers-outline-title">{section.baslik || 'Adsız özel bölüm'}</span>
          </button>
        </li>;
      })}
    </ol>
    {sourcesOpen && <OutlineSources sources={sources}>
      <button type="button" className="ers-outline-add" disabled={!onOpen} onClick={() => onOpen('kaynaklar')}><Icons.Plus size={13} aria-hidden="true" /> Kaynak ekle</button>
    </OutlineSources>}
  </aside>;
}

export function OutlineSources({ sources, children = null, onInspect = null }) {
  return <section className="ers-outline-sources" aria-label="Kaynaklar">
    <h3 className="ers-outline-head">Kaynaklar</h3>
    {sources.length > 0 ? <ul className="ers-outline-list">
      {sources.map((item) => <li key={item.kimlik}>{onInspect && item.kimlik !== 'Y0'
        ? <button type="button" className="ers-outline-item" onClick={() => onInspect(item)}><SourceRow item={item} /></button>
        : <span className="ers-outline-item"><SourceRow item={item} /></span>}</li>)}
    </ul> : <p className="ers-hint">Ek kaynak yok.</p>}
    {children}
  </section>;
}

function SourceRow({ item }) {
  const docNo = item.kimlik && item.kimlik !== 'Y0' && /^Y\d+$/u.test(item.kimlik) ? item.kimlik.slice(1) : null;
  const label = docNo ? `${item.ad} · Belge ${docNo}` : item.ad;
  return <>
    <span className="ers-outline-kind">{item.tur}</span>
    <span className="ers-outline-title" title={label}>{label}</span>
  </>;
}
