'use client';
import React, { useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Icons } from '../../../../components/icons';
import { useReducedMotion } from '../../../../hooks/useReducedMotion.js';
import { resolveStudioReviewLayout } from '../../../reports/studioViews.js';
import { StudioMeasureProvider } from './StudioComponents.jsx';
import { CoverBand, PanelTabs, StageActions } from './StudioFrame.jsx';
import { formatApprovalTime, revealStudioElement } from './studioModel.js';
import { ReviewEvidence, ReviewNarrative, ReviewNotes, ReviewSection, ReviewToggle, revealControl } from './StudioReviewSection.jsx';
import { ClaimIssueList, DEFAULT_REPORT_TITLE } from './StudioVisuals.jsx';
import { revealReviewItem, useReviewSelection, useStudioReview } from './useStudioReview.js';

/**
 * İncele ve Onayla aşaması. "İncelendi" yöneticinin gerekli insan incelemesini yaptığı anlamına gelir; Bilgin'in her
 * cümleyi bağımsız doğruladığı anlamına gelmez. Model taslağı, yönetici düzenlemesi, sunucuya ait olgular, inceleme ve
 * son onay ayrı ayrı gösterilir. Onay sunucuda güncel sürüme ve kanıt kesitine bağlanır.
 *
 * Üç düzen vardır: metin ile kanıt yan yana (varsayılan), kesintisiz belge ve kanıtı kapalı gelen tek kart. Kurallar
 * `useStudioReview` içinde tektir; düzen yalnızca parçaların yerini değiştirir.
 */
const LAYOUTS = { yanyana: SideBySideReview, belge: DocumentReview, kart: CardReview };

export function StudioReview({ layout, active = true, onEdit, onNext = null, ...input }) {
  const review = useStudioReview(input);
  const Layout = LAYOUTS[resolveStudioReviewLayout(layout)];
  return <StudioMeasureProvider evidence={input.draft.kanitlar} grafikOlcusu={input.draft.yapilandirma?.sunum?.grafik_olcusu}>
    <StageActions>
      <button type="button" className="btn" onClick={onEdit}><Icons.Edit size={14} aria-hidden="true" /> Düzenlemeye dön</button>
      {review.approved && onNext && <button type="button" className="btn primary" onClick={onNext}>İndirmeye geç <Icons.ArrowRight size={14} aria-hidden="true" /></button>}
    </StageActions>
    <Layout review={review} active={active} />
  </StudioMeasureProvider>;
}

const TITLE_ID = 'ers-review-section-title';

/** Metin ortada, o bölümün kanıtı sağda; ilerleme, bölüm kararı ve son onay alttaki çubukta. */
function SideBySideReview({ review, active }) {
  const { view, canvasRef, headingRef, select, toggle, previous, next } = useReviewSelection(review, active);
  const [tab, setTab] = useState('kanit');
  const evidenceRef = useRef(null);
  const tabsRef = useRef(null);
  const step = (id) => id && (() => select(id));
  const openReportIssues = review.reportIssues.some((issue) => issue.durum === 'acik');
  const tabs = [
    { id: 'kanit', label: 'Bölümün kanıtları', icon: 'Link', count: view ? view.evidence.length + view.candidates.length : 0, countLabel: 'kayıt' },
    { id: 'rapor', label: 'Raporun geneli', icon: 'FileText', alert: openReportIssues, count: review.sourceWarnings.length, countLabel: 'kaynak uyarısı' }
  ].map((item) => ({ ...item, countLabel: `${item.count} ${item.countLabel}` }));
  return <div className="ers-frame ers-review is-yanyana">
    <ReviewOutline review={review} current={view?.section.kimlik} onSelect={select} />
    <div className="ers-canvas" ref={canvasRef} role="region" aria-label="İnceleme metni" tabIndex={0}>
      <ReviewAnnouncement review={review} />
      {view && <article className="ers-review-card" key={view.section.kimlik} aria-labelledby={TITLE_ID}>
        <ReviewNarrative review={review} view={view} active={active} headingId={TITLE_ID} headingRef={headingRef} onEvidence={() => {
          flushSync(() => setTab('kanit'));
          revealControl(evidenceRef.current);
        }} />
      </article>}
    </div>
    <aside className="ers-side" aria-label="Kanıt ve rapor bilgileri">
      <PanelTabs label="Kanıt ve rapor bilgileri" prefix="ers-review-" tabs={tabs} active={tab} onSelect={setTab} activeRef={tabsRef} />
      <div className="ers-side-body" key={view?.section.kimlik} role="tabpanel" tabIndex={0} id="ers-review-panel-kanit" aria-labelledby="ers-review-tab-kanit" hidden={tab !== 'kanit'}>
        {view && <>
          <ReviewNotes view={view} />
          <ReviewEvidence review={review} view={view} controlRef={evidenceRef} />
        </>}
      </div>
      <div className="ers-side-body ers-approval" role="tabpanel" tabIndex={0} id="ers-review-panel-rapor" aria-labelledby="ers-review-tab-rapor" hidden={tab !== 'rapor'}>
        <ReviewScope review={review} />
        <ReportNotes review={review} />
        <ApprovalState review={review} />
      </div>
    </aside>
    <ReviewBar review={review} onIssue={(id) => {
      if (id) {
        flushSync(() => { select(id); setTab('kanit'); });
        revealControl(canvasRef.current?.querySelector('.ers-claim-issue.is-acik button:not(:disabled)') ?? headingRef.current);
        return;
      }
      flushSync(() => setTab('rapor'));
      const issue = canvasRef.current?.parentElement?.querySelector('#ers-review-panel-rapor .ers-claim-issue.is-acik');
      revealControl(issue?.querySelector('button:not(:disabled)') ?? issue ?? tabsRef.current);
    }}>
      <button type="button" className="icon-btn" onClick={step(previous)} aria-disabled={!previous} aria-label="Önceki bölüm" title="Önceki bölüm"><Icons.ChevronLeft size={16} aria-hidden="true" /></button>
      <button type="button" className="icon-btn" onClick={step(next)} aria-disabled={!next} aria-label="Sonraki bölüm" title="Sonraki bölüm"><Icons.ChevronRight size={16} aria-hidden="true" /></button>
      {view && <ReviewToggle review={review} view={view} onToggle={toggle} />}
    </ReviewBar>
  </div>;
}

/** Rapor kesintisiz akar; her bölümün kanıtı ve kararı kendi altındadır. */
function DocumentReview({ review, active }) {
  const { draft } = review;
  const canvasRef = useRef(null);
  const reducedMotion = useReducedMotion();
  const [current, setCurrent] = useState(null);
  const cardOwner = useRef(null);
  const go = (id, showIssue = false) => {
    cardOwner.current?.(null);
    setCurrent(id);
    const heading = canvasRef.current?.querySelector(`[id="${TITLE_ID}-${id}"]`);
    if (showIssue) {
      const decision = heading?.closest('.ers-review-part')?.querySelector('.ers-claim-issue.is-acik button:not(:disabled)');
      if (decision) return revealControl(decision);
    }
    heading?.focus({ preventScroll: true });
    if (heading) revealStudioElement(heading, { alignStart: true, behavior: reducedMotion ? 'instant' : 'smooth' });
  };
  const waiting = review.reviewable.find((section) => !review.isReviewed(section.kimlik));
  return <div className="ers-frame ers-review is-belge">
    <ReviewOutline review={review} current={current} onSelect={go} />
    <div className="ers-canvas" ref={canvasRef} role="region" aria-label="İnceleme metni" tabIndex={0}>
      <ReviewAnnouncement review={review} />
      <article className="ers-document" aria-label="İncelenen rapor">
        <CoverBand variant={draft.yapilandirma?.sunum.kapak} reportType={draft.yapilandirma?.istek?.rapor_turu ?? draft.rapor?.raporTuru}
          title={draft.rapor?.baslik || DEFAULT_REPORT_TITLE} subtitle={draft.rapor?.altBaslik} period={draft.rapor?.donem} />
        <div className="ers-page ers-review-document">
          {review.reviewable.map((section) => {
            const view = review.describe(section);
            if (!view) return null;
            const headingId = `${TITLE_ID}-${section.kimlik}`;
            return <section key={section.kimlik} className={`ers-review-part${view.reviewed ? ' is-reviewed' : ''}`} aria-labelledby={headingId}>
              <ReviewSection review={{ ...review, cardOwner }} view={view} active={active} number={view.number} headingId={headingId} action={<ReviewToggle review={review} view={view} onToggle={async () => {
                let waitingAfter = review.waiting > 1;
                const saved = await review.toggle(view, sections => {
                  const reviewed = new Set(sections.filter(item => item.incelendi).map(item => item.kimlik));
                  waitingAfter = review.reviewable.some(item => !reviewed.has(item.kimlik));
                });
                if (saved) review.setAnnouncement(waitingAfter ? `${view.meta.baslik} incelendi.` : 'Bütün bölümler incelendi.');
              }} />} />
            </section>;
          })}
          <section className="ers-review-part is-report ers-approval" aria-labelledby={`${TITLE_ID}-rapor`}>
            <h4 id={`${TITLE_ID}-rapor`} tabIndex={-1} className="ers-review-part-title">Raporun geneli</h4>
            <ReviewScope review={review} />
            <ReportNotes review={review} />
            <ApprovalState review={review} />
          </section>
        </div>
      </article>
    </div>
    <ReviewBar review={review} onIssue={(id) => go(id ?? 'rapor', true)}>
      {waiting && <button type="button" className="btn" onClick={() => go(waiting.kimlik)}>Sıradaki bölüme git <Icons.ChevronDown size={14} aria-hidden="true" /></button>}
    </ReviewBar>
  </div>;
}

/** Tek bölüm, kapalı gelen kanıt; sağda yalnızca ilerleme ve son onay. */
function CardReview({ review, active }) {
  const { view, canvasRef, headingRef, select, toggle } = useReviewSelection(review, active);
  return <div className="ers-frame ers-review">
    <ReviewOutline review={review} current={view?.section.kimlik} onSelect={select} />
    <div className="ers-canvas" ref={canvasRef} role="region" aria-label="İnceleme metni" tabIndex={0}>
      <ReviewAnnouncement review={review} />
      {view && <article className="ers-review-card" key={view.section.kimlik} aria-labelledby={TITLE_ID}>
        <ReviewSection review={review} view={view} active={active} headingId={TITLE_ID} headingRef={headingRef}
          action={<ReviewToggle review={review} view={view} onToggle={toggle} />} />
      </article>}
    </div>
    <aside className="ers-side ers-approval" aria-label="İnceleme ve onay">
      <div className="ers-side-body" tabIndex={0}>
        <section className="ers-review-status">
          <h3>İnsan incelemesi</h3>
          <ReviewProgress review={review} />
          <ReviewScope review={review} />
        </section>
        <ReportNotes review={review} />
        <ApprovalState review={review}>
          <ApprovalStatement review={review} />
          <ApproveButton review={review} className="ers-generate" />
        </ApprovalState>
      </div>
    </aside>
  </div>;
}

function ReviewOutline({ review, current = null, onSelect }) {
  return <nav className="ers-outline ers-review-nav" aria-label="İncelenecek bölümler">
    <h3 className="ers-outline-head">Bölümler</h3>
    <ol>
      {review.items.map((item) => <li key={item.id}>
        <button type="button" className={`ers-review-item${current === item.id ? ' is-active' : ''}${item.reviewed ? ' is-reviewed' : ''}`}
          onFocus={(event) => revealReviewItem(event.currentTarget)} onClick={() => onSelect(item.id)}
          disabled={item.empty} aria-current={current === item.id ? 'true' : undefined}>
          <span className="ers-review-check" aria-hidden="true">{item.reviewed ? <Icons.Check size={12} /> : item.number}</span>
          <span className="ers-review-title">{item.title}</span>
          <span className="ers-review-tag">{item.label}</span>
          {item.issue && <span className="ers-review-tag is-issue">{item.issue}</span>}
        </button>
      </li>)}
    </ol>
  </nav>;
}

const ReviewAnnouncement = ({ review }) => <div className="ers-visually-hidden" role="status">{review.announcement}</div>;

const issueWait = (review) => `${review.openIssues.length} işaretli ${review.issueNoun} için karar bekleniyor`;

function ReviewProgress({ review }) {
  const { reviewable, reviewedCount, waiting } = review;
  return <div className="ers-progress" role="progressbar" aria-valuemin={0} aria-valuemax={reviewable.length} aria-valuenow={reviewedCount}
    aria-label={`İncelenen bölüm ${reviewedCount} / ${reviewable.length}`}>
    <span className="ers-progress-track" aria-hidden="true">{reviewable.map((item) => <i key={item.kimlik} className={review.isReviewed(item.kimlik) ? 'is-done' : ''} />)}</span>
    <span className="ers-progress-label">{review.invalid ? 'İnceleme sürdürülemiyor' : review.approved ? 'Bütün bölümler incelendi ve onaylandı'
      : waiting ? `${reviewedCount} / ${reviewable.length} bölüm incelendi`
        : !review.issuesResolved ? issueWait(review) : 'Onaya hazır'}</span>
  </div>;
}

const ReviewScope = ({ review }) => <p className="ers-hint">{review.draft.yapilandirma?.sunum.bilesenler
  ? 'Sabit görseller ve tipli ölçüler sunucu tarafından yetkili kayıtlardan hesaplanır. Anlatıyı, Bilgin’in önerdiği tablo metinlerini ve etiketleri kaynaklarıyla karşılaştırın.'
  : 'Her bölümü yetkili kanıtla karşılaştırarak okuyun. Sayılar, tablolar ve grafik sunucunundur; anlatıdaki maddi ifadelerin doğruluğu sizin incelemenizle güvenceye alınır.'}</p>;

/** Tek bölüme bağlı olmayan kayıtlar: ek kaynakların uyarıları ve rapor düzeyindeki işaretler. */
function ReportNotes({ review }) {
  return <>
    {review.sourceWarnings.length > 0 && <section className="ers-review-block" aria-labelledby="ers-review-source-warnings">
      <h5 id="ers-review-source-warnings">Ek kaynak uyarıları</h5>
      <ul className="ers-source-warnings">
        {review.sourceWarnings.map((document) => <li key={document.kimlik}><strong>{document.ad} · Belge {document.kimlik.slice(1)}</strong>
          <ul>{document.uyarilar.map((warning) => <li key={warning.kod}>{warning.metin}</li>)}</ul>
        </li>)}
      </ul>
    </section>}
    <ClaimIssueList issues={review.reportIssues} label="Belgenin geneli" readOnly={review.decisionsLocked} saved onKeep={review.keepIssue} />
  </>;
}

/** Son onayın durumu ve koşulları. `children`, onay verilebilecekken koşulların altında gösterilir. */
function ApprovalState({ review, children = null }) {
  const { invalid, approved, allReviewed, issues, issuesResolved, issueNoun, draft } = review;
  return <>
    <h4 id="ers-approval-title">{invalid ? 'Geçerli onay yok' : approved ? 'Rapor onaylandı' : 'Son onay'}</h4>
    {invalid ? <p className="ers-hint">Taslak geçersiz olduğu için yeniden oluşturulmalıdır.</p> : approved ? <>
      <p className="ers-approved-line"><Icons.Check size={14} aria-hidden="true" /> Sürüm {draft.onay?.surum} · {formatApprovalTime(draft.onay?.an)}</p>
      <p className="ers-hint">Onay bu sürüme ve kanıt kesitine bağlıdır. Metin değişirse veya bölüm incelemesi geri alınırsa onay kendiliğinden düşer.</p>
    </> : <>
      <ul className="ers-approval-checks">
        <li className={allReviewed ? 'is-ok' : ''}>{allReviewed ? <Icons.Check size={13} aria-hidden="true" /> : <Icons.Circle size={13} aria-hidden="true" />} Bütün bölümler incelendi</li>
        {issues.length > 0 && <li className={issuesResolved ? 'is-ok' : 'is-blocking'}>
          {issuesResolved ? <Icons.Check size={13} aria-hidden="true" /> : <Icons.Alert size={13} aria-hidden="true" />}
          {issuesResolved ? ` İşaretli ${issueNoun}${issueNoun === 'kayıt' ? 'ların' : 'lerin'} tümü için inceleme kararı verildi` : ` ${issueWait(review)} (açık inceleme kararı gerekir)`}
        </li>}
        <li className="is-ok"><Icons.Check size={13} aria-hidden="true" /> Kaynak ve Yöntem Notu belgede kalır</li>
        <li>Bölümlerdeki zorunlu bütünlük açıklamalarını incelemede doğrulayın</li>
        <li className="is-ok"><Icons.Check size={13} aria-hidden="true" /> Yetki ve kanıt onay anında sunucuda yeniden doğrulanır</li>
      </ul>
      {children}
    </>}
  </>;
}

function ApprovalStatement({ review }) {
  const { allReviewed, readOnly, busy } = review;
  return <label className={`ers-statement${!allReviewed ? ' is-disabled' : ''}`}>
    <input type="checkbox" checked={review.statementAccepted} disabled={!allReviewed || readOnly || busy} onChange={(event) => review.acceptStatement(event.target.checked)} />
    <span>Bölümleri ve maddi ifadeleri yetkili kanıtla karşılaştırarak inceledim. Onayın, metindeki her ifadenin Bilgin tarafından bağımsız doğrulandığı anlamına gelmediğini biliyorum.</span>
  </label>;
}

function ApproveButton({ review, className }) {
  return <button type="button" className={className} disabled={!review.statementAccepted || !review.issuesResolved || review.readOnly} aria-disabled={review.busy || undefined} onClick={review.approve}>
    <Icons.Shield size={15} aria-hidden="true" /><span>Raporu onayla</span>
  </button>;
}

/** Yan yana ve belge düzenlerinin alt çubuğu: önce ilerleme, bütün bölümler incelenince son onay. */
function ReviewBar({ review, onIssue, children }) {
  const { approved, allReviewed, issuesResolved, invalid, draft } = review;
  const ready = allReviewed && issuesResolved && !approved;
  const blocking = !invalid && !approved && allReviewed && review.openIssues[0];
  const issueSection = blocking && review.issueSection(blocking);
  const bar = useRef(null);
  const focused = useRef(false);
  useLayoutEffect(() => {
    if (focused.current && document.activeElement === document.body) {
      const control = bar.current?.querySelector('input:not(:disabled), button:not(:disabled)');
      revealControl(control ?? bar.current);
    }
  }, [ready, approved, blocking]);
  return <div ref={bar} tabIndex={-1} onFocus={() => { focused.current = true; }}
    onBlur={event => { if (event.relatedTarget || (event.target.isConnected && !event.target.disabled)) focused.current = false; }}
    className={`ers-review-bar${ready ? ' is-ready' : ''}`} role="group" aria-label="İnceleme ve onay">
    {ready ? <ApprovalStatement review={review} />
      : approved ? <p className="ers-approved-line"><Icons.Check size={14} aria-hidden="true" /> Rapor onaylandı · Sürüm {draft.onay?.surum} · {formatApprovalTime(draft.onay?.an)}</p>
        : <ReviewProgress review={review} />}
    <div className="ers-review-bar-actions">
      {blocking && <button type="button" className="btn" onClick={() => onIssue(review.reviewable.some((item) => item.kimlik === issueSection) ? issueSection : null)}>İşaretli kaydı göster</button>}
      {children}
      {ready && <ApproveButton review={review} className="btn primary" />}
    </div>
  </div>;
}
