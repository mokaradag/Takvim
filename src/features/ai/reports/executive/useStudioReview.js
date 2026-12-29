import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { reportCompositionCaptions } from '../../../../domain/ai/report/reportComponentComposition.js';
import { sectionFreeComponents, studioPartialRefs } from './StudioComponents.jsx';
import { revealStudioElement, revealStudioHorizontal, sectionNumber, studioPendingSections } from './studioModel.js';
import { claimEvidenceCandidates, claimIssueSection } from './StudioVisuals.jsx';

/**
 * İnceleme aşamasının düzenden bağımsız durumu: hangi bölüm incelendi, hangi işaretli kayıt karar bekliyor, son onay
 * verilebilir mi. Üç düzen de aynı kuralları buradan okur; kararı ve onayı her zaman sunucu kaydeder.
 */
export function useStudioReview({ draft, doc, readOnly, invalid = null, onReviewed, onApprove, onKeepIssue = null }) {
  const sections = doc.bolumler;
  const edited = useMemo(() => studioPendingSections(doc, draft.ozgun), [doc, draft.ozgun]);
  const metaById = useMemo(() => new Map(draft.bolumler.map((section) => [section.kimlik, section])), [draft.bolumler]);
  const originalById = useMemo(() => new Map(draft.ozgun.bolumler.map((section) => [section.kimlik, section])), [draft.ozgun]);
  const evidenceById = useMemo(() => new Map(draft.kanitlar.map((item) => [item.kimlik, item])), [draft.kanitlar]);
  const captions = useMemo(() => reportCompositionCaptions(draft.kompozisyon), [draft.kompozisyon]);
  const partialRefs = useMemo(() => studioPartialRefs(draft.kanitlar), [draft.kanitlar]);
  const pendingSections = useMemo(() => studioPendingSections(doc, draft.belge, draft.kompozisyon), [doc, draft.belge, draft.kompozisyon]);
  const [statement, setStatement] = useState(null);
  const [busy, setBusy] = useState(false);
  const [announcement, setAnnouncement] = useState('');

  const isReviewed = (id) => !pendingSections.has(id) && Boolean(metaById.get(id)?.incelendi);
  const reviewable = sections.filter((section) => section.bloklar.length || (pendingSections.has(section.kimlik) && metaById.get(section.kimlik)?.zorunlu));
  const reviewedCount = reviewable.filter((section) => isReviewed(section.kimlik)).length;
  const approved = !invalid && draft.durum === 'onaylandi';
  const allReviewed = !invalid && reviewedCount === reviewable.length && reviewable.length > 0;
  const statementKey = `${draft.kimlik}/${draft.surum}/${draft.incelemeSurumu}`;
  const statementAccepted = allReviewed && statement === statementKey;
  // Doğrulanamayan iddia kayıtları: her biri için yöneticinin açık inceleme kararı onaydan önce gerekir.
  const issues = useMemo(() => draft.sorunluIddialar ?? [], [draft.sorunluIddialar]);
  const openIssues = issues.filter((issue) => issue.durum === 'acik');
  const issuesResolved = !invalid && openIssues.length === 0;
  const sectionIssues = (id) => issues.filter((issue) => claimIssueSection(issue) === id);
  const numbers = new Map(reviewable.map((section, index) => [section.kimlik, sectionNumber(index)]));
  useEffect(() => { setStatement(null); }, [statementKey]);

  /** Bölümün incelemede gösterilen her şeyi. Taslakta künyesi olmayan bölüm için `null` döner. */
  const describe = (section) => {
    const meta = metaById.get(section.kimlik);
    if (!meta) return null;
    const unsaved = pendingSections.has(section.kimlik);
    const original = originalById.get(section.kimlik);
    const own = sectionIssues(section.kimlik);
    const components = sectionFreeComponents(draft.kompozisyon, section.kimlik);
    const evidence = (meta.kanitlar ?? []).map((id) => evidenceById.get(id)).filter((item) => item && (!unsaved || item.tur !== 'kaynak'));
    const allowedSources = draft.yapi?.bolumler?.find(({ kimlik }) => kimlik === section.kimlik)?.kaynaklar;
    return {
      section, meta, unsaved, original, components, evidence, issues: own,
      reviewed: isReviewed(section.kimlik),
      number: numbers.get(section.kimlik),
      savedSection: draft.belge?.bolumler.find((item) => item.kimlik === section.kimlik),
      separate: components.length > 0 && unsaved,
      canCompare: Boolean((unsaved || meta.duzenlendi) && original),
      claims: unsaved ? [] : draft.iddialar.filter((claim) => claim.bolum === section.kimlik),
      candidates: claimEvidenceCandidates(own, evidence.map(({ kimlik }) => kimlik), evidenceById, allowedSources),
      originalSources: (unsaved || meta.duzenlendi ? meta.ozgunEkKaynakAtiflari ?? [] : [])
        .map((id) => evidenceById.get(id)).filter((item) => item?.tur === 'kaynak' && !evidence.includes(item))
    };
  };

  /** Bölümün incelendi işaretini değiştirir. Sunucu kabul ederse ve bölüm yeni işaretlendiyse `true` döner. */
  const toggle = async (view, onConfirmed) => {
    if (busy || readOnly) return false;
    setBusy(true);
    try {
      const saved = await onReviewed(view.section.kimlik, !view.reviewed, draft.surum, onConfirmed);
      if (saved && view.reviewed) setAnnouncement('Bölüm incelemesi geri alındı.');
      return !view.reviewed && saved;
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

  const itemState = (item) => {
    const own = sectionIssues(item.kimlik);
    const empty = !numbers.has(item.kimlik);
    const reviewed = isReviewed(item.kimlik);
    const meta = metaById.get(item.kimlik);
    return {
      id: item.kimlik, title: meta?.baslik, number: numbers.get(item.kimlik) ?? '—', empty, reviewed,
      label: pendingSections.has(item.kimlik) ? 'Kaydedilmedi' : empty ? 'Kaldırılacak' : reviewed ? 'İncelendi'
        : meta?.duzenlendi || edited.has(item.kimlik) ? 'Düzenlendi' : 'Model taslağı',
      issue: own.some((issue) => issue.durum === 'acik') && (own.some((issue) => issue.tur === 'bilesen') ? 'İşaretli kayıt' : 'İşaretli ifade')
    };
  };

  return {
    draft, invalid, readOnly, approved, allReviewed, busy, announcement, setAnnouncement,
    items: sections.map(itemState), reviewable, reviewedCount, waiting: reviewable.length - reviewedCount,
    isReviewed, describe, toggle, titleOf: (id) => metaById.get(id)?.baslik,
    evidenceById, captions, partialRefs, report: draft.kompozisyon?.rapor,
    issues, openIssues, issuesResolved, issueSection: claimIssueSection,
    // Bileşen kaydı varsa genel ad "kayıt"tır; yalnızca ifade işaretlerinde bugünkü metin korunur.
    issueNoun: issues.some((issue) => issue.tur === 'bilesen') ? 'kayıt' : 'ifade',
    // Bölümü olmayan ya da incelenecek bölümler arasında yer almayan (ör. metni boşaltılan) kayıtlar rapor düzeyinde listelenir.
    reportIssues: issues.filter((issue) => !numbers.has(claimIssueSection(issue))),
    sourceWarnings: (draft.kaynaklar?.belgeler ?? []).filter((document) => document.uyarilar.length),
    decisionsLocked: readOnly || approved || !onKeepIssue,
    keepIssue: (id, keep) => onKeepIssue?.(id, keep, draft.surum),
    statementAccepted, acceptStatement: (accepted) => setStatement(accepted ? statementKey : null), approve
  };
}

/** Listede dizilen düğmeyi, dar ekranda yana kayan bölüm şeridinde görünür tutar. */
export function revealReviewItem(button) {
  revealStudioHorizontal(button, button?.closest('.ers-review-nav'));
  if (button && !button.closest('[data-ers-alan~="panel-cekmece"]')) revealStudioElement(button);
}

/** Bölümleri tek tek gösteren düzenlerin seçimi: işaretlenen bölümden sonra bekleyen ilk bölüm açılır. */
export function useReviewSelection(review, active) {
  const { reviewable, isReviewed } = review;
  const [selected, setSelected] = useState(() => (reviewable.find((section) => !isReviewed(section.kimlik)) ?? reviewable[0])?.kimlik);
  const canvasRef = useRef(null);
  const headingRef = useRef(null);
  const selection = useRef(0);
  const advance = useRef(null);
  const section = reviewable.find((item) => item.kimlik === selected) ?? reviewable[0];
  const view = section ? review.describe(section) : null;

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.scrollTop = 0;
    if (selection.current && headingRef.current && canvas.closest('[data-ers-alan~="tek-sutun"]')) {
      revealStudioElement(headingRef.current, { alignStart: true });
    }
  }, [selected]);
  useLayoutEffect(() => {
    if (active) revealReviewItem(canvasRef.current?.closest('.ers-review')?.querySelector('.ers-review-nav [aria-current="true"]'));
    const pending = advance.current;
    if (pending?.section !== selected) return;
    advance.current = null;
    const heading = headingRef.current;
    if (pending.moveFocus) heading?.focus({ preventScroll: true });
    if (heading) revealStudioElement(heading);
  }, [active, selected]);

  const select = (id) => {
    selection.current += 1;
    advance.current = null;
    setSelected(id);
    review.setAnnouncement('');
  };
  const toggle = async (event) => {
    const origin = event.currentTarget;
    const started = selection.current;
    let confirmed;
    const saved = await review.toggle(view, sections => { confirmed = sections; });
    if (!saved) return;
    // Odak inceleme düğmesinden başka bir denetime (işaret listesi, açıklama kartı) geçtiyse bölüm değiştirilmez.
    if (selection.current !== started || ![origin, document.body, null].includes(document.activeElement)) return;
    const reviewed = confirmed ? new Set(confirmed.filter(item => item.incelendi).map(item => item.kimlik)) : null;
    const next = reviewable.find(item => item.kimlik !== section.kimlik && !(reviewed ? reviewed.has(item.kimlik) : isReviewed(item.kimlik)));
    review.setAnnouncement(next ? `Sıradaki bölüm: ${review.titleOf(next.kimlik)}` : 'Bütün bölümler incelendi.');
    if (!next) return;
    // Bölüm değişince inceleme düğmesi yenilenebilir; odağın orada olduğu bu yüzden şimdi okunur.
    advance.current = { section: next.kimlik, moveFocus: document.activeElement === origin };
    setSelected(next.kimlik);
  };
  const index = reviewable.indexOf(section);
  return { section, view, canvasRef, headingRef, select, toggle, previous: reviewable[index - 1]?.kimlik, next: reviewable[index + 1]?.kimlik };
}
