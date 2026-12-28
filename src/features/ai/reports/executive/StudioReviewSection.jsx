'use client';
import React, { useEffect, useRef, useState } from 'react';
import { Icons } from '../../../../components/icons';
import { richTextSectionText } from '../../../../domain/ai/report/reportRichText.js';
import { ReportComponents } from './StudioComponents.jsx';
import { revealStudioElement } from './studioModel.js';
import { claimIssueFlags, claimIssueHighlight, ClaimIssueHover, ClaimIssueList, ClaimSummary, ClaimTextBlock, DiffView, EvidenceItem, ReviewDisclosure, RichBlocks } from './StudioVisuals.jsx';

/**
 * İncelenen tek bölümün parçaları: anlatı, bütünlük açıklamaları ve kanıt. Üç inceleme düzeni de aynı parçaları kullanır;
 * düzen yalnızca bunların yerini belirler. Bölümün verisi `useStudioReview` içindeki `describe` ile gelir.
 */

/**
 * Bölümün başlığı, işaretli kayıtları ve metni; istenirse model taslağıyla farkı. `number` verilen belge düzeninde
 * metnin kaynağı yalnızca düzenlenen bölümde yazılır; ötekilerde bölüm listesi söyler.
 */
export function ReviewNarrative({ review, view, active = true, number = null, headingId, headingRef = null, onEvidence }) {
  const { section, meta, unsaved, original, issues, canCompare, separate } = view;
  const [mode, setMode] = useState('metin');
  const textRef = useRef(null);
  const issueCardRef = useRef(null);
  useEffect(() => { if (!canCompare) setMode('metin'); }, [canCompare]);
  const comparing = canCompare && mode === 'fark';
  const before = comparing ? richTextSectionText(original) : '';
  const after = comparing ? richTextSectionText(section) : '';
  const sameHighlight = original?.one_cikan_tespit === section.one_cikan_tespit;
  const blocksChanged = comparing && JSON.stringify(original.bloklar) !== JSON.stringify(section.bloklar);
  const componentProps = { captions: review.captions, partialRefs: review.partialRefs, report: review.report };
  const renderComponents = (position) => separate ? null : <ReportComponents showCardPeriods key={`yer-${position}`} layout={section.bilesenler}
    components={view.components.filter((block) => (block.konum ?? section.bloklar.length) === position)} {...componentProps} />;
  const modeName = `ers-review-mode-${section.kimlik}`;
  return <>
    <header className="ers-review-card-head">
      <div>
        {(!number || unsaved || meta.duzenlendi) && <span className="ers-review-kicker">{unsaved ? 'Yönetici düzenledi · Kaydedilmedi'
          : meta.duzenlendi ? 'Yönetici tarafından düzenlenmiş anlatı' : 'Bilgin tarafından yazılmış anlatı (model taslağı)'}</span>}
        <h4 id={headingId} ref={headingRef} tabIndex={-1}>{number && <span className="ers-review-number" aria-hidden="true">{number}</span>}{meta.baslik}</h4>
      </div>
      {canCompare && <div className="seg" role="radiogroup" aria-label={`Görünüm: ${meta.baslik}`}>
        <label className={mode === 'metin' ? 'is-active' : ''}><input type="radio" name={modeName} checked={mode === 'metin'} onChange={() => setMode('metin')} /><span><Icons.Notes size={13} aria-hidden="true" />Güncel metin</span></label>
        <label className={mode === 'fark' ? 'is-active' : ''}><input type="radio" name={modeName} checked={mode === 'fark'} onChange={() => setMode('fark')} /><span><Icons.Columns size={13} aria-hidden="true" />Model taslağıyla karşılaştır</span></label>
      </div>}
    </header>
    <ClaimIssueList issues={issues} label={meta.baslik} readOnly={review.decisionsLocked} saved={!unsaved} onKeep={review.keepIssue}
      canShow={(issue) => !comparing || (sameHighlight && claimIssueHighlight(issue, section.one_cikan_tespit))}
      onShow={(issue, trigger) => Boolean(issueCardRef.current?.reveal(issue.kimlik, { trigger }))} />
    <div className="ers-review-text" ref={textRef}>
      {comparing && original.one_cikan_tespit !== section.one_cikan_tespit
        ? <section><strong>Öne Çıkan Tespit</strong>
          <DiffView before={original.one_cikan_tespit ?? ''} after={section.one_cikan_tespit ?? ''} labelBefore="Model taslağı" labelAfter="Güncel metin" />
        </section>
        : section.one_cikan_tespit && <ReviewHighlight text={section.one_cikan_tespit} issues={issues} />}
      {!comparing && <RichBlocks blocks={section.bloklar} atBoundary={renderComponents} flags={claimIssueFlags(issues)} />}
      {comparing && before !== after && <DiffView before={before} after={after} labelBefore="Model taslağı" labelAfter="Güncel metin" />}
      {separate && <section>
        <strong>Son kayıttaki bileşenler (kaydedilmemiş metinden ayrı)</strong>
        <ReportComponents showCardPeriods components={view.components} layout={view.savedSection?.bilesenler} {...componentProps} />
      </section>}
      {blocksChanged && <details open={before === after || view.components.length > 0 || undefined}>
        <summary>Biçimli metinleri karşılaştır</summary>
        <div className="ers-diff">
          <section><strong>Model taslağı</strong><RichBlocks blocks={original.bloklar} /></section>
          <section><strong>Güncel metin</strong><RichBlocks blocks={section.bloklar} atBoundary={renderComponents} /></section>
        </div>
      </details>}
      {comparing && !blocksChanged && before === after && <RichBlocks blocks={section.bloklar} atBoundary={renderComponents} />}
    </div>
    {active && (!comparing || sameHighlight) && issues.length > 0 && <ClaimIssueHover scopeRef={textRef} issues={issues} total={review.issues.length}
      readOnly={review.decisionsLocked} saved={!unsaved} onKeep={review.keepIssue} onEvidence={onEvidence}
      ownerRef={review.cardOwner} controlRef={issueCardRef} idPrefix={`ers-issue-card-incele-${section.kimlik}`} />}
  </>;
}

/** Bölümün karşılaması gereken bütünlük açıklamaları ve yazarın kanıt beyanları. */
export function ReviewNotes({ view }) {
  const { meta, claims } = view;
  return <>
    {meta.aciklamalar.length > 0 && <section className="ers-review-block">
      <h5><Icons.Shield size={12} aria-hidden="true" /> Bu bölümde karşılanması gereken bütünlük açıklamaları</h5>
      <ul className="ers-disclosures">{meta.aciklamalar.map((item) => <li key={item.kimlik}><ReviewDisclosure item={item} /></li>)}</ul>
      <p className="ers-hint">Metnin bu açıklamaları hâlâ doğal dille karşıladığını kontrol edin; özellikle düzenlenen bölümlerde.</p>
    </section>}
    {claims.length > 0 && <section className="ers-review-block">
      <h5>Yazarın kanıt beyanları ({claims.length})</h5>
      <p className="ers-hint">Beyan edilen kanıt göndergeleri inceleme yardımıdır; olgusal doğruluğun kanıtı değildir.</p>
      <ul className="ers-claims">{claims.map((claim, index) => <li key={index} className="ers-claim is-static">
        <ClaimSummary claim={claim} />
      </li>)}</ul>
    </section>}
  </>;
}

/** Bölümün yetkili kanıtları, işaretli ifadelerin adayları ve özgün metnin kaynakları. `onToggle` yoksa liste hep açıktır. */
export function ReviewEvidence({ review, view, open = true, onToggle = null, controlRef, action = null }) {
  const { meta, evidence, candidates, originalSources } = view;
  const name = [...evidence, ...candidates].some((item) => item.tur === 'kaynak') ? 'Kanıt ve kaynaklar' : 'Yetkili kanıtlar';
  const count = evidence.length + candidates.length;
  const list = (items) => <ul className="ers-evidence-list">{items.map((item) => <li key={item.kimlik}><EvidenceItem item={item} evidenceById={review.evidenceById} /></li>)}</ul>;
  return <section className="ers-review-block">
    {(view.unsaved || meta.duzenlendi) && meta.ekKaynakAtfi && <p className="ers-hint">
      Değişen metnin ek kaynak atıfları otomatik olarak doğrulanamaz. Bölümü onaylamadan önce ilgili kaynağı yeniden karşılaştırın.
    </p>}
    {onToggle ? <div className="ers-review-evidence-head">
      <button type="button" ref={controlRef} className="ers-disclosure-toggle" aria-expanded={open} onClick={onToggle}>
        <Icons.ChevronDown size={14} aria-hidden="true" /> {name} ({count})
      </button>
      {action}
    </div> : <h5 ref={controlRef} tabIndex={-1}>{name} ({count})</h5>}
    {open && <>
      {evidence.length > 0 && list(evidence)}
      {candidates.length > 0 && <>
        <h5>İşaretli ifadeler için kanıt adayları</h5>
        {list(candidates)}
      </>}
      {count === 0 && <p className="ers-hint">Bu bölüme bağlı kanıt yok.</p>}
    </>}
    {originalSources.length > 0 && <details>
      <summary>Özgün metnin kaynakları ({originalSources.length})</summary>
      {list(originalSources)}
    </details>}
  </section>;
}

/** Kanıtı ve kararı kendi altında duran bölüm: kart ve belge düzenleri bunu kullanır. */
export function ReviewSection({ review, view, active, number, headingId, headingRef, action }) {
  const [open, setOpen] = useState(false);
  const toggleRef = useRef(null);
  return <>
    <ReviewNarrative review={review} view={view} active={active} number={number} headingId={headingId} headingRef={headingRef} onEvidence={() => {
      setOpen(true);
      revealControl(toggleRef.current);
    }} />
    <ReviewNotes view={view} />
    <ReviewEvidence review={review} view={view} open={open} onToggle={() => setOpen((value) => !value)} controlRef={toggleRef} action={number && action} />
    {!number && <footer className="ers-review-card-foot">{action}</footer>}
  </>;
}

export function revealControl(element) {
  element?.focus({ preventScroll: true });
  if (element) revealStudioElement(element);
}

/** Bölümün inceleme kararı. */
export function ReviewToggle({ review, view, onToggle }) {
  return <button type="button" className={`ers-review-toggle${view.reviewed ? ' is-on' : ''}`} onClick={onToggle} disabled={review.readOnly} aria-disabled={review.busy || undefined} aria-pressed={view.reviewed}>
    <Icons.Check size={15} aria-hidden="true" /> {view.reviewed ? 'İncelendi' : 'Bu bölümü inceledim'}
  </button>;
}

/**
 * İncelemedeki öne çıkan tespit. Kapanmamış işaretli kaydı varsa tespit metni işaretlenir ve “Metinde göster” için hedef
 * taşır; aynı tespiti gösteren her kayıt kendi kapsayıcısıyla ayrı hedef olur.
 */
function ReviewHighlight({ text, issues }) {
  const flagged = issues.filter((issue) => claimIssueHighlight(issue, text));
  return <ClaimTextBlock className="ers-review-highlight" runs={[{ metin: text }]} flags={flagged} label={<span className="ers-visually-hidden">Öne Çıkan Tespit: </span>} />;
}
