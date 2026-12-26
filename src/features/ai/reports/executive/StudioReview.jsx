'use client';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Icons } from '../../../../components/icons';
import { richTextSectionText } from '../../../../domain/ai/report/reportRichText.js';
import { reportCompositionCaptions } from '../../../../domain/ai/report/reportComponentComposition.js';
import { ReportComponents, sectionFreeComponents, StudioMeasureProvider, studioPartialRefs } from './StudioComponents.jsx';
import { StageActions } from './StudioFrame.jsx';
import { formatApprovalTime, revealStudioElement, revealStudioHorizontal, sectionNumber, studioPendingSections } from './studioModel.js';
import { claimEvidenceCandidates, claimIssueFlags, claimIssueHighlight, claimIssueSection, ClaimIssueHover, ClaimIssueList, ClaimSummary, ClaimTextBlock, DiffView, EvidenceItem, ReviewDisclosure, RichBlocks } from './StudioVisuals.jsx';

function revealReviewItem(button) {
  const list = button?.closest('ol');
  if (list) revealStudioHorizontal(button, list.scrollWidth > list.clientWidth ? list : list.closest('.ers-review-nav'));
}

/**
 * İncele ve Onayla aşaması. "İncelendi" yöneticinin gerekli insan incelemesini yaptığı anlamına gelir; Bilgin'in her
 * cümleyi bağımsız doğruladığı anlamına gelmez. Model taslağı, yönetici düzenlemesi, sunucuya ait olgular, inceleme ve
 * son onay ayrı ayrı gösterilir. Onay sunucuda güncel sürüme ve kanıt kesitine bağlanır.
 */

export function StudioReview({ active = true, draft, doc, readOnly, invalid = null, onReviewed, onApprove, onKeepIssue = null, onEdit, onNext = null }) {
  const sections = doc.bolumler;
  const edited = useMemo(() => studioPendingSections(doc, draft.ozgun), [doc, draft.ozgun]);
  const metaById = useMemo(() => new Map(draft.bolumler.map((section) => [section.kimlik, section])), [draft.bolumler]);
  const originalById = useMemo(() => new Map(draft.ozgun.bolumler.map((section) => [section.kimlik, section])), [draft.ozgun]);
  const evidenceById = useMemo(() => new Map(draft.kanitlar.map((item) => [item.kimlik, item])), [draft.kanitlar]);
  const captions = useMemo(() => reportCompositionCaptions(draft.kompozisyon), [draft.kompozisyon]);
  const partialRefs = useMemo(() => studioPartialRefs(draft.kanitlar), [draft.kanitlar]);
  // Bileşen kaydı varsa genel ad "kayıt"tır; yalnızca ifade işaretlerinde bugünkü metin korunur.
  const issueNoun = (draft.sorunluIddialar ?? []).some((issue) => issue.tur === 'bilesen') ? 'kayıt' : 'ifade';
  const pendingSections = useMemo(() => studioPendingSections(doc, draft.belge), [doc, draft.belge]);
  const isReviewed = (id) => !pendingSections.has(id) && Boolean(metaById.get(id)?.incelendi);
  const reviewable = sections.filter((section) => section.bloklar.length || (pendingSections.has(section.kimlik) && metaById.get(section.kimlik)?.zorunlu));
  const reviewedCount = reviewable.filter((section) => isReviewed(section.kimlik)).length;
  const firstPending = reviewable.find((section) => !isReviewed(section.kimlik))?.kimlik ?? reviewable[0]?.kimlik;
  const [selected, setSelected] = useState(firstPending);
  const sectionSelection = useRef(0);
  const sectionHeadingRef = useRef(null);
  const autoAdvance = useRef(null);
  const [reviewAdvance, setReviewAdvance] = useState('');
  const sectionNumbers = new Map(reviewable.map((section, index) => [section.kimlik, sectionNumber(index)]));
  const [mode, setMode] = useState('metin');
  const [showEvidence, setShowEvidence] = useState(false);
  const [statement, setStatement] = useState(false);
  const [busy, setBusy] = useState(false);
  const approved = !invalid && draft.durum === 'onaylandi';
  const allReviewed = !invalid && reviewedCount === reviewable.length && reviewable.length > 0;
  const statementKey = `${draft.kimlik}/${draft.surum}/${draft.incelemeSurumu}`;
  const statementAccepted = allReviewed && statement === statementKey;
  // Doğrulanamayan iddia kayıtları: her biri için yöneticinin açık inceleme kararı onaydan önce gerekir.
  const issues = useMemo(() => draft.sorunluIddialar ?? [], [draft.sorunluIddialar]);
  const openIssues = issues.filter((issue) => issue.durum === 'acik');
  const issuesResolved = !invalid && openIssues.length === 0;
  const sectionIssues = (id) => issues.filter((issue) => claimIssueSection(issue) === id);
  // Bölümü olmayan ya da incelenecek bölümler arasında yer almayan (ör. metni boşaltılan) kayıtlar rapor düzeyinde listelenir.
  const reportIssues = issues.filter((issue) => !reviewable.some((item) => item.kimlik === claimIssueSection(issue)));
  const reviewTextRef = useRef(null);
  const canvasRef = useRef(null);
  const evidenceToggleRef = useRef(null);
  const issueCardRef = useRef(null);

  useEffect(() => {
    setMode('metin');
    setShowEvidence(false);
    if (canvasRef.current) canvasRef.current.scrollTop = 0;
  }, [selected]);
  useEffect(() => { setStatement(null); }, [statementKey]);
  useLayoutEffect(() => {
    const outline = canvasRef.current?.closest('.ers-review')?.querySelector('.ers-review-nav');
    if (active) revealReviewItem(outline?.querySelector('[aria-current="true"]'));
    const advance = autoAdvance.current;
    if (advance?.section !== selected) return;
    autoAdvance.current = null;
    const heading = sectionHeadingRef.current;
    if (advance.origin && document.activeElement === advance.origin) heading?.focus({ preventScroll: true });
    if (heading) revealStudioElement(heading);
  }, [active, selected]);

  const section = reviewable.find((item) => item.kimlik === selected) ?? reviewable[0];
  const components = section ? sectionFreeComponents(draft.kompozisyon, section.kimlik) : [];
  const savedSection = draft.belge?.bolumler.find((item) => item.kimlik === section?.kimlik);
  const separate = components.length > 0 && pendingSections.has(section?.kimlik);
  const renderComponents = (position) => separate ? null : <ReportComponents showCardPeriods key={`yer-${position}`} layout={section.bilesenler}
    components={components.filter((block) => (block.konum ?? section.bloklar.length) === position)}
    captions={captions} partialRefs={partialRefs} report={draft.kompozisyon?.rapor} />;
  const meta = section ? metaById.get(section.kimlik) : null;
  const unsaved = pendingSections.has(section?.kimlik);
  const reviewed = isReviewed(section?.kimlik);
  const original = section ? originalById.get(section.kimlik) : null;
  const canCompare = Boolean((unsaved || meta?.duzenlendi) && original);
  const comparing = canCompare && mode === 'fark';
  const before = comparing ? richTextSectionText(original) : '';
  const after = comparing ? richTextSectionText(section) : '';
  const sameHighlight = original?.one_cikan_tespit === section?.one_cikan_tespit;
  const blocksChanged = comparing && JSON.stringify(original.bloklar) !== JSON.stringify(section.bloklar);
  useEffect(() => { if (!canCompare) setMode('metin'); }, [canCompare]);
  const claims = unsaved ? [] : draft.iddialar.filter((claim) => claim.bolum === section?.kimlik);
  const evidence = (meta?.kanitlar ?? []).map((id) => evidenceById.get(id)).filter((item) => item && (!unsaved || item.tur !== 'kaynak'));
  const allowedSources = draft.yapi?.bolumler?.find(({ kimlik }) => kimlik === section?.kimlik)?.kaynaklar;
  const candidates = claimEvidenceCandidates(sectionIssues(section?.kimlik), evidence.map(({ kimlik }) => kimlik), evidenceById, allowedSources);
  const originalSources = (unsaved || meta?.duzenlendi ? meta?.ozgunEkKaynakAtiflari ?? [] : [])
    .map((id) => evidenceById.get(id)).filter((item) => item?.tur === 'kaynak' && !evidence.includes(item));
  const hasSupplementaryEvidence = [...evidence, ...candidates].some((item) => item.tur === 'kaynak');
  const sourceWarnings = (draft.kaynaklar?.belgeler ?? []).filter((document) => document.uyarilar.length);

  const toggleReviewed = async (event) => {
    if (!section || busy || readOnly) return;
    const origin = event.currentTarget;
    const selection = sectionSelection.current;
    setBusy(true);
    try {
      const saved = await onReviewed(section.kimlik, !reviewed, draft.surum);
      // Odak inceleme düğmesinden başka bir denetime (işaret listesi, açıklama kartı) geçtiyse bölüm değiştirilmez.
      const focusStayed = [origin, document.body, null].includes(document.activeElement);
      if (saved && !reviewed && sectionSelection.current === selection && focusStayed) {
        const next = reviewable.find((item) => item.kimlik !== section.kimlik && !isReviewed(item.kimlik));
        if (next) {
          autoAdvance.current = { section: next.kimlik, origin };
          setSelected(next.kimlik);
          setReviewAdvance(`Sıradaki bölüm: ${metaById.get(next.kimlik).baslik}`);
        }
      }
    } finally {
      setBusy(false);
    }
  };

  const approve = async (event) => {
    if (!statementAccepted || !issuesResolved || busy || readOnly) return;
    setBusy(true);
    try {
      await onApprove(draft.surum, draft.incelemeSurumu, event.currentTarget);
    } finally {
      setBusy(false);
    }
  };

  const waiting = reviewable.length - reviewedCount;
  return <StudioMeasureProvider evidence={draft.kanitlar}><div className="ers-frame ers-review">
    <StageActions>
      <button type="button" className="btn" onClick={onEdit}><Icons.Edit size={14} aria-hidden="true" /> Düzenlemeye dön</button>
      {approved && onNext && <button type="button" className="btn primary" onClick={onNext}>İndirmeye geç <Icons.ArrowRight size={14} aria-hidden="true" /></button>}
    </StageActions>
      <nav className="ers-outline ers-review-nav" aria-label="İncelenecek bölümler">
        <h3 className="ers-outline-head">Bölümler</h3>
        <ol>
          {sections.map((item) => {
            const itemMeta = metaById.get(item.kimlik);
            const empty = !reviewable.includes(item);
            const itemReviewed = isReviewed(item.kimlik);
            return <li key={item.kimlik}>
              <button type="button" className={`ers-review-item${section?.kimlik === item.kimlik ? ' is-active' : ''}${itemReviewed ? ' is-reviewed' : ''}`}
                onFocus={(event) => revealReviewItem(event.currentTarget)}
                onClick={() => { sectionSelection.current += 1; autoAdvance.current = null; setSelected(item.kimlik); setReviewAdvance(''); }}
                disabled={empty} aria-current={section?.kimlik === item.kimlik ? 'true' : undefined}>
                <span className="ers-review-check" aria-hidden="true">{itemReviewed ? <Icons.Check size={12} /> : (sectionNumbers.get(item.kimlik) ?? '—')}</span>
                <span className="ers-review-title">{itemMeta?.baslik}</span>
                <span className="ers-review-tag">{pendingSections.has(item.kimlik) ? 'Kaydedilmedi'
                  : empty ? 'Kaldırılacak' : itemReviewed ? 'İncelendi' : itemMeta?.duzenlendi || edited.has(item.kimlik) ? 'Düzenlendi' : 'Model taslağı'}</span>
                {sectionIssues(item.kimlik).some((issue) => issue.durum === 'acik') && <span className="ers-review-tag is-issue">{sectionIssues(item.kimlik).some((issue) => issue.tur === 'bilesen') ? 'İşaretli kayıt' : 'İşaretli ifade'}</span>}
              </button>
            </li>;
          })}
        </ol>
      </nav>

      <div className="ers-canvas" ref={canvasRef}>
      <div className="ers-visually-hidden" role="status">{reviewAdvance}</div>
      {section && meta && <article className="ers-review-card" aria-labelledby="ers-review-section-title">
        <header className="ers-review-card-head">
          <div>
            <span className="ers-review-kicker">{unsaved ? 'Yönetici düzenledi · Kaydedilmedi'
              : meta.duzenlendi ? 'Yönetici tarafından düzenlenmiş anlatı' : 'Bilgin tarafından yazılmış anlatı (model taslağı)'}</span>
            <h4 id="ers-review-section-title" ref={sectionHeadingRef} tabIndex={-1}>{meta.baslik}</h4>
          </div>
          {canCompare && <div className="seg" role="radiogroup" aria-label="Görünüm">
            <label className={mode === 'metin' ? 'is-active' : ''}><input type="radio" name="ers-review-mode" checked={mode === 'metin'} onChange={() => setMode('metin')} /><span><Icons.Notes size={13} aria-hidden="true" />Güncel metin</span></label>
            <label className={mode === 'fark' ? 'is-active' : ''}><input type="radio" name="ers-review-mode" checked={mode === 'fark'} onChange={() => setMode('fark')} /><span><Icons.Columns size={13} aria-hidden="true" />Model taslağıyla karşılaştır</span></label>
          </div>}
        </header>
        <ClaimIssueList issues={sectionIssues(section.kimlik)} label={meta.baslik} readOnly={readOnly || approved || !onKeepIssue} saved={!unsaved}
          onKeep={(id, keep) => onKeepIssue?.(id, keep, draft.surum)}
          canShow={(issue) => !comparing || (sameHighlight && claimIssueHighlight(issue, section.one_cikan_tespit))}
          onShow={(issue, trigger) => Boolean(issueCardRef.current?.reveal(issue.kimlik, { trigger }))} />
        <div className="ers-review-text" ref={reviewTextRef}>
          {comparing && original.one_cikan_tespit !== section.one_cikan_tespit
            ? <section><strong>Öne Çıkan Tespit</strong>
              <DiffView before={original.one_cikan_tespit ?? ''} after={section.one_cikan_tespit ?? ''} labelBefore="Model taslağı" labelAfter="Güncel metin" />
            </section>
            : section.one_cikan_tespit && <ReviewHighlight text={section.one_cikan_tespit}
              issues={sectionIssues(section.kimlik)} />}
          {!comparing && <RichBlocks blocks={section.bloklar} atBoundary={renderComponents} flags={claimIssueFlags(sectionIssues(section.kimlik))} />}
          {comparing && before !== after && <DiffView before={before} after={after} labelBefore="Model taslağı" labelAfter="Güncel metin" />}
          {separate && <section>
            <strong>Son kayıttaki bileşenler (kaydedilmemiş metinden ayrı)</strong>
            <ReportComponents showCardPeriods components={components} layout={savedSection?.bilesenler} captions={captions}
              partialRefs={partialRefs} report={draft.kompozisyon?.rapor} />
          </section>}
          {blocksChanged && <details open={before === after || components.length > 0 || undefined}>
            <summary>Biçimli metinleri karşılaştır</summary>
            <div className="ers-diff">
              <section><strong>Model taslağı</strong><RichBlocks blocks={original.bloklar} /></section>
              <section><strong>Güncel metin</strong><RichBlocks blocks={section.bloklar} atBoundary={renderComponents} /></section>
            </div>
          </details>}
          {comparing && !blocksChanged && before === after && <RichBlocks blocks={section.bloklar} atBoundary={renderComponents} />}
        </div>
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
        <section className="ers-review-block">
          {(unsaved || meta.duzenlendi) && meta.ekKaynakAtfi && <p className="ers-hint">
            Değişen metnin ek kaynak atıfları otomatik olarak doğrulanamaz. Bölümü onaylamadan önce ilgili kaynağı yeniden karşılaştırın.
          </p>}
          <button type="button" ref={evidenceToggleRef} className="ers-disclosure-toggle" aria-expanded={showEvidence} onClick={() => setShowEvidence((value) => !value)}>
            <Icons.ChevronDown size={14} aria-hidden="true" /> {hasSupplementaryEvidence ? 'İlgili kanıt ve kaynakları' : 'İlgili yetkili kanıtı'} {showEvidence ? 'gizle' : 'göster'} ({evidence.length + candidates.length})
          </button>
          {showEvidence && <>
            <ul className="ers-evidence-list">{evidence.map((item) => <li key={item.kimlik}><EvidenceItem item={item} evidenceById={evidenceById} /></li>)}</ul>
            {candidates.length > 0 && <>
              <h5>İşaretli ifadeler için kanıt adayları</h5>
              <ul className="ers-evidence-list">{candidates.map((item) => <li key={item.kimlik}><EvidenceItem item={item} evidenceById={evidenceById} /></li>)}</ul>
            </>}
          </>}
          {originalSources.length > 0 && <details>
            <summary>Özgün metnin kaynakları ({originalSources.length})</summary>
            <ul className="ers-evidence-list">{originalSources.map((item) => <li key={item.kimlik}><EvidenceItem item={item} evidenceById={evidenceById} /></li>)}</ul>
          </details>}
        </section>
        <footer className="ers-review-card-foot">
          <button type="button" className={`ers-review-toggle${reviewed ? ' is-on' : ''}`} onClick={toggleReviewed} disabled={readOnly} aria-disabled={busy || undefined} aria-pressed={reviewed}>
            <Icons.Check size={15} aria-hidden="true" /> {reviewed ? 'İncelendi' : 'Bu bölümü inceledim'}
          </button>
        </footer>
      </article>}
      </div>

      <aside className={`ers-side ers-approval${approved ? ' is-approved' : ''}`} aria-label="İnceleme ve onay">
      <div className="ers-side-body">
        <section className="ers-review-status">
          <h3>İnsan incelemesi</h3>
          <div className="ers-progress" role="progressbar" aria-valuemin={0} aria-valuemax={reviewable.length} aria-valuenow={reviewedCount}
            aria-label={`İncelenen bölüm ${reviewedCount} / ${reviewable.length}`}>
            <span className="ers-progress-track" aria-hidden="true">{reviewable.map((item) => <i key={item.kimlik} className={isReviewed(item.kimlik) ? 'is-done' : ''} />)}</span>
            <span className="ers-progress-label">{invalid ? 'İnceleme sürdürülemiyor' : approved ? 'Bütün bölümler incelendi ve onaylandı'
              : waiting ? `${waiting} bölüm inceleme bekliyor`
                : !issuesResolved ? `${openIssues.length} işaretli ${issueNoun} için karar bekleniyor` : 'Onaya hazır'}</span>
          </div>
          <p className="ers-hint">{draft.yapilandirma?.sunum.bilesenler
            ? 'Sabit görseller ve tipli ölçüler sunucu tarafından yetkili kayıtlardan hesaplanır. Anlatıyı, Bilgin’in önerdiği tablo metinlerini ve etiketleri kaynaklarıyla karşılaştırın.'
            : 'Her bölümü yetkili kanıtla karşılaştırarak okuyun. Sayılar, tablolar ve grafik sunucunundur; anlatıdaki maddi ifadelerin doğruluğu sizin incelemenizle güvenceye alınır.'}</p>
        </section>
        {sourceWarnings.length > 0 && <section className="ers-review-block" aria-labelledby="ers-review-source-warnings">
          <h5 id="ers-review-source-warnings">Ek kaynak uyarıları</h5>
          <ul className="ers-source-warnings">
            {sourceWarnings.map((document) => <li key={document.kimlik}><strong>{document.ad} · Belge {document.kimlik.slice(1)}</strong>
              <ul>{document.uyarilar.map((warning) => <li key={warning.kod}>{warning.metin}</li>)}</ul>
            </li>)}
          </ul>
        </section>}
        <ClaimIssueList issues={reportIssues} label="Belgenin geneli" readOnly={readOnly || approved || !onKeepIssue} saved
          onKeep={(id, keep) => onKeepIssue?.(id, keep, draft.surum)} />
        <h4 id="ers-approval-title">{invalid ? 'Geçerli onay yok' : approved ? 'Rapor onaylandı' : 'Son onay'}</h4>
        {invalid ? <p className="ers-hint">Taslak geçersiz olduğu için yeniden oluşturulmalıdır.</p> : approved ? <>
          <p><Icons.Check size={14} aria-hidden="true" /> Sürüm {draft.onay?.surum} · {formatApprovalTime(draft.onay?.an)}</p>
          <p className="ers-hint">Onay bu sürüme ve kanıt kesitine bağlıdır. Metin değişirse veya bölüm incelemesi geri alınırsa onay kendiliğinden düşer.</p>
        </> : <>
          <ul className="ers-approval-checks">
            <li className={allReviewed ? 'is-ok' : ''}>{allReviewed ? <Icons.Check size={13} aria-hidden="true" /> : <Icons.Circle size={13} aria-hidden="true" />} Bütün bölümler incelendi</li>
            {issues.length > 0 && <li className={issuesResolved ? 'is-ok' : 'is-blocking'}>
              {issuesResolved ? <Icons.Check size={13} aria-hidden="true" /> : <Icons.Alert size={13} aria-hidden="true" />}
              {issuesResolved ? ` İşaretli ${issueNoun}${issueNoun === 'kayıt' ? 'ların' : 'lerin'} tümü için inceleme kararı verildi` : ` ${openIssues.length} işaretli ${issueNoun} için karar bekleniyor (açık inceleme kararı gerekir)`}
            </li>}
            <li className="is-ok"><Icons.Check size={13} aria-hidden="true" /> Kaynak ve Yöntem Notu belgede kalır</li>
            <li>Bölümlerdeki zorunlu bütünlük açıklamalarını incelemede doğrulayın</li>
            <li className="is-ok"><Icons.Check size={13} aria-hidden="true" /> Yetki ve kanıt onay anında sunucuda yeniden doğrulanır</li>
          </ul>
          <label className={`ers-statement${!allReviewed ? ' is-disabled' : ''}`}>
            <input type="checkbox" checked={statementAccepted} disabled={!allReviewed || readOnly || busy} onChange={(event) => setStatement(event.target.checked ? statementKey : null)} />
            <span>Bölümleri ve maddi ifadeleri yetkili kanıtla karşılaştırarak inceledim. Onayın, metindeki her ifadenin Bilgin tarafından bağımsız doğrulandığı anlamına gelmediğini biliyorum.</span>
          </label>
          <button type="button" className="ers-generate" disabled={!statementAccepted || !issuesResolved || readOnly} aria-disabled={busy || undefined} onClick={approve}>
            <Icons.Shield size={15} aria-hidden="true" /><span>Raporu onayla</span>
          </button>
        </>}
      </div>
      </aside>
    {active && section && (!comparing || sameHighlight) && sectionIssues(section.kimlik).length > 0 && <ClaimIssueHover key={section.kimlik} scopeRef={reviewTextRef} issues={sectionIssues(section.kimlik)} total={issues.length}
      readOnly={readOnly || approved || !onKeepIssue} saved={!unsaved} onKeep={(id, keep) => onKeepIssue?.(id, keep, draft.surum)}
      onEvidence={() => {
        setShowEvidence(true);
        const toggle = evidenceToggleRef.current;
        toggle?.focus({ preventScroll: true });
        if (toggle) revealStudioElement(toggle);
      }}
      controlRef={issueCardRef} idPrefix="ers-issue-card-incele" />}
  </div></StudioMeasureProvider>;
}

/**
 * İncelemedeki öne çıkan tespit. Kapanmamış işaretli kaydı varsa tespit metni işaretlenir ve “Metinde göster” için hedef
 * taşır; aynı tespiti gösteren her kayıt kendi kapsayıcısıyla ayrı hedef olur.
 */
function ReviewHighlight({ text, issues }) {
  const flagged = issues.filter((issue) => claimIssueHighlight(issue, text));
  return <ClaimTextBlock className="ers-review-highlight" runs={[{ metin: text }]} flags={flagged} label={<span className="ers-visually-hidden">Öne Çıkan Tespit: </span>} />;
}
