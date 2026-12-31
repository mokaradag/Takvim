'use client';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Icons } from '../../../../components/icons';
import { useReducedMotion } from '../../../../hooks/useReducedMotion';
import { useModalFocusTrap } from '../../../../hooks/useModalFocusTrap';
import { isReportTransformAction, REPORT_REFINEMENT_ACTION_GROUPS, REPORT_REFINEMENT_ACTIONS, REPORT_REFINEMENT_REQUEST_MAX_CHARS, REPORT_REFINEMENT_SELECTION_MAX_CHARS, reportRefinementScopeAllowed, reportRefinementSectionFits, reportTransformFreeChars, reportTransformTarget } from '../../../../domain/ai/report/reportRefinementActions.js';
import { normalizeUntrustedShortText } from '../../../../domain/ai/report/reportEditorial.js';
import { compactRichTextBlocks, hasRichTextBody, RICH_TEXT_MARKS, RICH_TEXT_LIMITS, richTextNarrativeKey, richTextSectionKey, richTextSectionText, richTextWordCount, RichTextError, sanitizeRichTextInput, validateRichTextDocument } from '../../../../domain/ai/report/reportRichText.js';
import { isTrendMeasure } from '../../../../domain/ai/report/reportRequest.js';
import { reportApprovalNote, reportRecordsChangedNote } from '../../../../domain/ai/report/reportStudioConfig.js';
import { captionNumberFor, ReportComponents, sectionFreeComponents, StudioMeasureProvider, studioPartialRefs } from './StudioComponents.jsx';
import { ComponentPanel, InsertMenu, LayoutPortals, insertionKey, useCompositionEditing } from './StudioComposition.jsx';
import { clearComponentDrop, COMPONENT_SLOTS_TO_END, componentSlotPlacements, cursorPlacement, setComponentSlots } from './richTextEditor.js';
import { defaultLayoutEntries, layoutAfterBlockRangeReplace, layoutAfterNarrativeReplace, normalizeLayoutPosition, ReportLayoutError } from '../../../../domain/ai/report/reportCompositionEditing.js';
import { refineStudioDraft } from './studioClient.js';
import { REFINE_ACTION_ICONS } from './studioIcons.js';
import { StudioSectionPanel } from './StudioSectionPanel.jsx';
import { StudioSourceInspector } from './StudioSourceInspector.jsx';
import { findStudioScrollContainer, formatApprovalTime, limitStudioText, PROTECTED_BLOCK_AFTER, revealStudioElement, sectionNumber, SOURCE_FILE_LABELS, studioErrorTitle, studioPendingSections } from './studioModel.js';
import {
  blockRangeInEditor,
  withinLiveBlockLimit,
  blockTypeAt,
  blocksFromDoc,
  clearFormattingCommand,
  createSectionEditor,
  dispatchReplacement,
  docFromBlocks,
  editorCommands,
  findMatchInParagraph,
  findMatches,
  findTextMatches,
  historyDepth,
  markActive,
  replaceAll,
  replaceEditorBlocks,
  replaceMatch,
  selectionInBlock,
  setBlockCommand,
  setFindQuery,
  setFlaggedBlocks,
  toggleListCommand,
  toggleMarkCommand
} from './richTextEditor.js';
import { AppendixTable, issueGroupLabel, claimEvidenceCandidates, claimIssueFlags, claimIssueHighlight, claimIssueSection, ClaimIssueHover, ClaimIssueList, ClaimSummary, DiffView, ReviewDisclosure, EvidenceItem, DEFAULT_REPORT_TITLE, KpiCards, OpenTaskChart, ProjectTable, SourceNote } from './StudioVisuals.jsx';
import { CoverBand, PanelTabs, StageActions } from './StudioFrame.jsx';
import { OutlineSources, StudioFootline } from './StudioDraft.jsx';

/**
 * Düzenle aşaması: belge tuvali, anahat, biçim araç çubuğu, bağlamsal kanıt/geçmiş paneli, bul-değiştir ve yöneticinin
 * açıkça istediği yapay zekâ düzeltmesi. Her anlatı bölümü ayrı ProseMirror düzenleyicisidir; sunucuya ait bloklar
 * düzenleyicilerin dışında korumalı gösterilir. Düzenlemeler üst bileşene kanonik zengin metin olarak bildirilir ve
 * sürümlü olarak kaydedilir; geç dönen düzeltme önerisi yeni düzenlemenin üzerine yazılamaz.
 */

const PANEL_TABS = Object.freeze([
  Object.freeze({ id: 'kanit', label: 'Kanıt', icon: 'Link' }),
  Object.freeze({ id: 'bolum', label: 'Bölüm', icon: 'Notes' }),
  Object.freeze({ id: 'bilesen', label: 'Bileşen', icon: 'Chart' }),
  Object.freeze({ id: 'gecmis', label: 'Geçmiş', icon: 'History' })
]);
const NO_MATCHES = Object.freeze([]);
const NO_ISSUES = Object.freeze([]);
const EMPTY_TOOLBAR = Object.freeze({ kalin: false, italik: false, alti_cizili: false, blok: 'paragraf', undo: 0, redo: 0 });

function collectStudioMatches(doc, views, find) {
  if (!find.open || !find.query) return NO_MATCHES;
  const out = [];
  for (const section of doc.bolumler) {
    if (find.sectionId && find.sectionId !== section.kimlik) continue;
    if (!find.sectionId && section.one_cikan_tespit) {
      const text = section.one_cikan_tespit;
      for (const match of findTextMatches(text, find.query)) out.push({ ...match, sectionId: section.kimlik, highlight: text });
    }
    const view = views.get(section.kimlik);
    if (view) {
      const editorDoc = view.state.doc;
      findMatches(editorDoc, find.query, undefined, Boolean(find.sectionId)).forEach((match, localIndex) => {
        out.push({ ...match, sectionId: section.kimlik, editorDoc, localIndex });
      });
    }
  }
  return out;
}

function scrollStudioSection(sectionId, reducedMotion, target = null) {
  const section = document.getElementById(`ers-sec-${sectionId}`);
  if (!section) return;
  const scroller = findStudioScrollContainer(section);
  if (!scroller) return;
  const box = target ?? section.getBoundingClientRect();
  const viewport = scroller.getBoundingClientRect();
  const scale = (scroller.offsetHeight && viewport.height / scroller.offsetHeight) || 1;
  const chrome = section.closest('.ers-canvas')?.querySelector('.ers-canvas-chrome');
  const sticky = [chrome, chrome?.querySelector('.ers-find')].find((element) => element && getComputedStyle(element).position === 'sticky');
  const margin = sticky
    ? ((parseFloat(getComputedStyle(sticky).top) || 0) + 8) * scale + sticky.getBoundingClientRect().height : 0;
  const offset = box.top - viewport.top - (target ? margin + Math.max(0, (viewport.height - margin - (box.bottom - box.top)) / 2) : margin);
  scroller.scrollBy({ top: offset / scale, behavior: reducedMotion ? 'instant' : 'smooth' });
}

export default function StudioWorkspace({ visible = true, arriving = false, workshop = false, outlineOverlay = false, panelDrawer: narrow = false, dismissForm, draft, doc, documentSaved, documentEpoch, onDocChange, readOnly, flushSave, onFailure, onInspectedSession, onSourceFailure, onRefinementQuota, refreshRefinementQuota, onRestore, restoring, historyPending, historySaveError, onNext, onConfigure = null, announce, onKeepIssue = null }) {
  const views = useRef(new Map());
  const [viewRevision, setViewRevision] = useState(0);
  const updateSearchViews = useCallback(() => setViewRevision((revision) => revision + 1), []);
  const reducedMotion = useReducedMotion();
  const docRef = useRef(doc);
  const [active, setActive] = useState(doc.bolumler[0]?.kimlik ?? null);
  const activeRef = useRef(active);
  const [toolbar, setToolbar] = useState(EMPTY_TOOLBAR);
  const [activeTarget, setActiveTarget] = useState('anlati');
  const outsideNarrative = activeTarget !== 'anlati';
  const [focusMode, setFocusMode] = useState(false);
  const [panelTab, setPanelTab] = useState('kanit');
  const [panelOpen, setPanelOpen] = useState(false);
  const panelRef = useRef(null);
  const panelTriggerRef = useRef(null);
  const panelCloseRef = useRef(null);
  const restorePanelFocus = useRef(true);
  const focusAfterPanel = useRef(null);
  const [find, setFind] = useState({ open: false, query: '', replace: '', index: -1, navigation: 0 });
  const findNavigated = useRef(0);
  const [editorNotice, setEditorNotice] = useState('');
  const [refine, setRefine] = useState(null);
  // 4I-E4B: bölüm panelinden salt okunur kaynak incelemesi (kapsam değişikliği Yapılandır aşamasındadır).
  const [inspection, setInspectingSource] = useState(null);
  const inspectingSource = visible && inspection?.oturum === draft.kaynaklar?.oturum ? inspection : null;
  useEffect(() => {
    if (inspection && !inspectingSource) setInspectingSource(null);
  }, [inspection, inspectingSource]);
  const refinementRequest = useRef(null);
  useEffect(() => () => refinementRequest.current?.abort(), []);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [highlightReplacement, setHighlightReplacement] = useState(null);
  const outlineRef = useRef(null);
  const outlineTrigger = useRef(null);
  useLayoutEffect(() => {
    if (!outlineOpen) return;
    const outline = outlineRef.current;
    (outline?.querySelector('[aria-current="location"]') ?? outline?.querySelector('button'))?.focus();
  }, [outlineOpen]);

  const selectedTabRef = useRef(null);
  // Düzenleyici araç çubuğu klavye kalıbı: Alt+F10 odağı araç çubuğunun odak alabilen ilk etkin düğmesine taşır (geniş
  // görünümde gizlenen anahat düğmesi atlanır). Düzenleyici seçimi ve etkin bölüm korunur; Shift+Tab ile geri dönerken
  // araya başka bölüm düzenleyicisi girmez.
  const toolbarRef = useRef(null);
  const focusToolbar = useCallback(() => {
    for (const button of toolbarRef.current?.querySelectorAll('button:not([disabled])') ?? []) {
      button.focus();
      if (document.activeElement === button) return;
    }
  }, []);
  // Panel veya anahat çekmeceye dönüşürken gizlenen denetimdeki odak görünür karşılığına geçer.
  const wasNarrow = useRef(narrow);
  const wasOutlineOverlay = useRef(outlineOverlay);
  useLayoutEffect(() => {
    const focused = document.activeElement;
    if (wasOutlineOverlay.current !== outlineOverlay) {
      wasOutlineOverlay.current = outlineOverlay;
      if (outlineOverlay && !outlineOpen && outlineRef.current?.contains(focused)) {
        outlineTrigger.current?.focus({ preventScroll: true });
      }
    }
    if (wasNarrow.current === narrow) return;
    wasNarrow.current = narrow;
    if (!narrow && (focused === panelTriggerRef.current || focused === panelCloseRef.current)) {
      restorePanelFocus.current = false;
      focusAfterPanel.current = () => selectedTabRef.current?.focus({ preventScroll: true });
    }
    if (narrow && panelRef.current?.contains(focused) && !panelRef.current.closest('.has-panel')) {
      focusAfterPanel.current = () => panelTriggerRef.current?.focus({ preventScroll: true });
    }
  }, [narrow, outlineOverlay, outlineOpen]);
  const closePanel = useCallback(() => setPanelOpen(false), []);
  const panelTrap = visible && narrow && panelOpen && !focusMode;
  const modalPanel = panelTrap && !inspectingSource && !refine;
  useLayoutEffect(() => {
    if (!modalPanel) {
      const focus = focusAfterPanel.current;
      focusAfterPanel.current = null;
      focus?.();
      return;
    }
    restorePanelFocus.current = true;
    // Panelin dışındaki uygulama kabuğu da fare ve klavye etkileşimine kapalıdır.
    const background = [];
    for (let branch = panelRef.current; branch?.parentElement && branch !== document.body; branch = branch.parentElement) {
      for (const sibling of branch.parentElement.children) {
        if (sibling === branch || sibling.hasAttribute('inert')) continue;
        sibling.setAttribute('inert', '');
        background.push(sibling);
      }
    }
    return () => { for (const sibling of background) sibling.removeAttribute('inert'); };
  }, [modalPanel, narrow]);
  useModalFocusTrap({ containerRef: panelRef, initialFocusRef: selectedTabRef, restoreFocusRef: panelTriggerRef, restoreFocusEnabledRef: restorePanelFocus,
    enabled: panelTrap, onClose: closePanel, priority: 310, blocksCommandPalette: true });
  const findInputRef = useRef(null);
  const findOriginRef = useRef(null);
  const restoredFindFocus = useRef(null);
  const toolbarFrame = useRef(0);

  useLayoutEffect(() => { docRef.current = doc; }, [doc]);

  const sectionMeta = useMemo(() => new Map(draft.bolumler.map((section) => [section.kimlik, section])), [draft.bolumler]);
  const savedSections = useMemo(() => new Map(draft.belge?.bolumler.map((section) => [section.kimlik, section])), [draft.belge]);
  const evidenceById = useMemo(() => new Map(draft.kanitlar.map((item) => [item.kimlik, item])), [draft.kanitlar]);
  // Doğrulanamayan iddia kayıtları: bölüme bağlı olanlar bölümün üstünde, bağlanamayanlar belge başında listelenir.
  const issues = draft.sorunluIddialar ?? NO_ISSUES;
  const paperRef = useRef(null);
  const issueCardRef = useRef(null);
  // 4I-E3B/C: tablo ve şekil numaraları Word belgesiyle aynı kompozisyon sırasından türetilir.

  const partialRefs = useMemo(() => studioPartialRefs(draft.kanitlar), [draft.kanitlar]);
  const issuesBySection = useMemo(() => {
    const grouped = new Map();
    for (const issue of issues) {
      const key = claimIssueSection(issue) ?? '';
      grouped.set(key, [...(grouped.get(key) ?? []), issue]);
    }
    return grouped;
  }, [issues]);

  const refreshToolbar = useCallback((view) => {
    if (toolbarFrame.current) cancelAnimationFrame(toolbarFrame.current);
    toolbarFrame.current = requestAnimationFrame(() => {
      toolbarFrame.current = 0;
      const depth = historyDepth(view.state);
      setToolbar({
        kalin: markActive(view.state, 'kalin'),
        italik: markActive(view.state, 'italik'),
        alti_cizili: markActive(view.state, 'alti_cizili'),
        blok: blockTypeAt(view.state),
        undo: depth.undo,
        redo: depth.redo
      });
    });
  }, []);
  useEffect(() => () => { if (toolbarFrame.current) cancelAnimationFrame(toolbarFrame.current); }, []);

  const emitDocument = useCallback((next) => {
    docRef.current = next;
    setEditorNotice('');
    onDocChange(next);
  }, [onDocChange]);

  const emitSection = useCallback((sectionId, patch) => {
    const current = docRef.current;
    const next = { ...current, bolumler: current.bolumler.map((section) => (section.kimlik === sectionId ? { ...section, ...patch } : section)) };
    emitDocument(next);
  }, [emitDocument]);

  // 4I-E4A: özel yapıda açılış ile kapanış arasındaki bölümler anahattan yeniden sıralanır (düğmeler ve Alt+↑/↓ aynı
  // işlemi çağırır). Sunucu sırayı kayıtta yeniden doğrular; Word aynı sırayla yazılır.
  const movableSections = useMemo(() => {
    const ids = doc.bolumler.map(({ kimlik }) => kimlik).filter((id) => draft.tasinabilirBolumler?.includes(id));
    return new Set(ids.length > 1 ? ids : []);
  }, [doc.bolumler, draft.tasinabilirBolumler]);
  const sectionMoveTarget = useCallback((sectionId, delta) => {
    const ids = docRef.current.bolumler.map((section) => section.kimlik);
    const index = ids.indexOf(sectionId);
    return !readOnly && index >= 0 && movableSections.has(sectionId) && movableSections.has(ids[index + delta]) ? index + delta : -1;
  }, [movableSections, readOnly]);
  const moveSection = useCallback((sectionId, delta) => {
    const target = sectionMoveTarget(sectionId, delta);
    if (target < 0) return false;
    const current = docRef.current;
    const index = current.bolumler.findIndex((section) => section.kimlik === sectionId);
    const bolumler = [...current.bolumler];
    [bolumler[index], bolumler[target]] = [bolumler[target], bolumler[index]];
    const next = { ...current, bolumler };
    setFind((state) => ({ ...state, index: -1 }));
    emitDocument(next);
    const number = numbersFor(bolumler, sectionMeta).get(sectionId);
    announce(`${sectionMeta.get(sectionId)?.baslik ?? 'Bölüm'} ${delta < 0 ? 'yukarı' : 'aşağı'} taşındı. ${number ? `Rapor numarası ${number}.` : 'Boş bölüm rapora dahil değil.'}`);
    return true;
  }, [announce, emitDocument, sectionMeta, sectionMoveTarget]);
  const outlineFocus = useRef(null);
  useLayoutEffect(() => {
    if (!outlineFocus.current) return;
    const { id, part } = outlineFocus.current;
    outlineFocus.current = null;
    const item = outlineRef.current?.querySelector(`[data-ers-bolum="${id}"]`);
    const target = part === 'item' ? item?.querySelector('.ers-outline-item') : item?.querySelector(`[data-ers-tasi="${part}"]:not(:disabled)`) ?? item?.querySelector('.ers-outline-item');
    target?.focus({ preventScroll: true });
  }, [doc]);

  // 4I-E4A: bileşen düzeni; tablo ve şekil numaraları düzen önizlemesinden (Word ile aynı kural) gelir.
  const [adding, setAdding] = useState(null);
  const canDismissForm = useCallback(() => {
    if (!adding) return true;
    const panel = panelRef.current;
    const dirty = panel?.querySelector('.ers-cp textarea, .ers-cp-picker input[type="text"]')?.value
      || panel?.querySelector('.ers-cp-measures input:checked');
    return !dirty || window.confirm('Eklenmemiş içerik silinecek. Vazgeçmek istiyor musunuz?');
  }, [adding]);
  useLayoutEffect(() => {
    if (!dismissForm) return;
    dismissForm.current = canDismissForm;
    return () => { dismissForm.current = null; };
  }, [dismissForm, canDismissForm]);
  const openComponentPanel = useCallback(() => {
    if (!canDismissForm()) return false;
    setFocusMode(false);
    setPanelTab('bilesen');
    setAdding(null);
    setPanelOpen(true);
    if (!narrow) requestAnimationFrame(() => selectedTabRef.current?.focus());
    return true;
  }, [narrow, canDismissForm]);
  const editing = useCompositionEditing({
    getView: (id) => views.current.get(id), draft, doc, docRef, emitDocument, readOnly, announce, onNotice: setEditorNotice, onEdit: openComponentPanel,
    onMove: (id) => selectSection(id, 'bilesen'),
    onRemove: () => { if (panelRef.current?.contains(document.activeElement)) selectedTabRef.current?.focus(); },
    onPlacement: (id, layout, change) => {
      const view = views.current.get(id);
      if (view) setComponentSlots(view, layout, change);
    },
    onDragEnd: () => views.current.forEach(clearComponentDrop)
  });
  const captions = editing.captions;
  const pendingContent = useMemo(() => studioPendingSections(doc, draft.belge, draft.kompozisyon, editing.enabled ? captions : null),
    [doc, draft.belge, draft.kompozisyon, editing.enabled, captions]);
  const pendingSections = new Set(pendingContent);
  doc.bolumler.forEach(({ kimlik }, index) => {
    if (draft.belge && draft.belge.bolumler[index]?.kimlik !== kimlik) pendingSections.add(kimlik);
  });
  const isReviewed = (section) => sectionMeta.get(section.kimlik)?.incelendi
    && draft.belge?.bolumler.some(({ kimlik }) => kimlik === section.kimlik) && !pendingContent.has(section.kimlik);
  const arranged = new Set(doc.bolumler.filter((section, index) => section.bilesenler
    || (draft.ozgun && draft.ozgun.bolumler[index]?.kimlik !== section.kimlik)).map(({ kimlik }) => kimlik));
  const isEdited = (id) => sectionMeta.get(id)?.duzenlendi || pendingSections.has(id) || arranged.has(id);
  const activeComponents = [...editing.previews].filter(([, item]) => item.section === active);
  const panelNotice = !focusMode && (!narrow || panelOpen) && panelTab === 'bilesen';
  const panelTabs = editing.enabled ? PANEL_TABS : PANEL_TABS.filter(({ id }) => id !== 'bilesen');
  const [inserting, setInserting] = useState(null);
  const insertTriggerRef = useRef(null);
  const operation = useRef(0);
  useLayoutEffect(() => {
    setAdding(null);
    setInserting(null);
  }, [documentEpoch]);
  const closeInsert = (restore) => {
    setInserting(null);
    if (restore) insertTriggerRef.current?.focus();
  };
  const finishInsert = () => {
    setAdding(null);
    (modalPanel ? selectedTabRef : insertTriggerRef).current?.focus();
  };
  const openInsert = () => {
    const sectionId = active ?? doc.bolumler[0]?.kimlik;
    const section = doc.bolumler.find((item) => item.kimlik === sectionId);
    if (!section) return;
    const view = views.current.get(sectionId);
    setInserting({ sectionId, narrative: insertionKey(section), ...(view && activeTarget === 'anlati' ? cursorPlacement(view) : { konum: section.bloklar.length }) });
  };
  const pickInsert = (choice) => {
    const target = inserting;
    const reselect = !choice.kaynak && adding?.tur === choice.tur && editing.insertionTarget(adding).stale;
    if (!target || (!reselect && !canDismissForm())) return;
    setInserting(null);
    if (choice.kaynak) {
      if (editing.insert(target.sectionId, choice, target.konum, target.narrative, target.cursor)) finishInsert();
      else insertTriggerRef.current?.focus();
      return;
    }
    if (narrow) insertTriggerRef.current?.focus();
    setAdding({ ...target, drawer: narrow, tur: choice.tur, operation: reselect ? adding.operation : ++operation.current });
    if (reselect) {
      setEditorNotice('');
      if (!narrow) requestAnimationFrame(() => panelRef.current?.querySelector('.ers-cp textarea, .ers-cp-picker input:not(:disabled)')?.focus());
    }
    setFocusMode(false);
    setPanelTab('bilesen');
    setPanelOpen(true);
  };
  const layoutPatch = (sectionId, blocks, placements, renamed) => {
    const current = docRef.current.bolumler.find((item) => item.kimlik === sectionId);
    const originals = editing.originals.get(sectionId);
    if (!blocks.length && !editing.required.has(sectionId)) {
      return { bilesenler: originals?.length && current.bilesenler ? [] : undefined };
    }
    if (!current.bloklar.length && placements.some((item) => item.kaynak)) {
      const restored = editing.restoreEntries(sectionId, placements, renamed, blocks);
      return { bilesenler: restored.length || originals?.length ? restored : undefined };
    }
    if (!current.bilesenler) {
      if (current.bloklar.length || !originals?.length) return {};
      const entries = editing.availableEntries(sectionId, defaultLayoutEntries(originals, blocks.length), blocks);
      return entries.length === originals.length ? {} : { bilesenler: entries };
    }
    const mapped = new Map(placements.map((item, i) => [item.kimlik, { konum: item.konum, order: i }]));
    return { bilesenler: current.bilesenler.map((entry) => ({
      ...entry, konum: normalizeLayoutPosition(blocks, mapped.get(entry.kimlik)?.konum ?? entry.konum)
    })).sort((a, b) => a.konum - b.konum || (mapped.get(a.kimlik)?.order ?? 0) - (mapped.get(b.kimlik)?.order ?? 0)) };
  };

  const selectSection = (sectionId, target = 'anlati') => {
    activeRef.current = sectionId;
    setActive(sectionId);
    setActiveTarget(target);
    const view = views.current.get(sectionId);
    if (view) refreshToolbar(view);
  };
  const activeView = () => views.current.get(activeRef.current) ?? null;
  const run = (command) => {
    const view = activeView();
    if (!view || readOnly || outsideNarrative) return;
    command(view.state, view.dispatch, view);
    view.focus();
  };

  // ---- bul ve değiştir (bütün bölüm düzenleyicilerinde)
  const allMatches = useMemo(() => collectStudioMatches(doc, views.current, find),
  // Dış belge düzenleyiciye layout effect içinde uygulandığında görünüm sürümü de ilerler.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [find.open, find.query, find.sectionId, doc, viewRevision]);
  const findTotal = allMatches.length;
  const matchIndex = Math.min(find.index, findTotal - 1);
  const findCount = matchIndex < 0 ? `${findTotal} eşleşme` : `${matchIndex + 1}/${findTotal}`;

  const currentMatch = allMatches[matchIndex] ?? null;
  useEffect(() => {
    const current = currentMatch;
    for (const [sectionId, view] of views.current) {
      const localIndex = current && current.sectionId === sectionId
        ? current.localIndex : -1;
      setFindQuery(view, find.open && (!find.sectionId || find.sectionId === sectionId) ? find.query : '', localIndex, Boolean(find.sectionId));
    }
    if (current && find.navigation !== findNavigated.current) {
      if (current.highlight) {
        const field = document.getElementById('ers-highlight-input');
        if (field?.value !== current.highlight) return;
        findNavigated.current = find.navigation;
        field.setSelectionRange(current.from, current.to);
        scrollStudioSection(current.sectionId, reducedMotion, field.getBoundingClientRect());
        return;
      }
      const view = views.current.get(current.sectionId);
      if (view?.state.doc !== current.editorDoc) return;
      findNavigated.current = find.navigation;
      scrollStudioSection(current.sectionId, reducedMotion, view.coordsAtPos(current.from));
    }
  }, [currentMatch, allMatches, find.open, find.query, find.sectionId, find.navigation, reducedMotion]);

  const closeOutlineForFind = useCallback(() => {
    if (!outlineOpen || !outlineOverlay) return;
    if (outlineRef.current?.contains(document.activeElement)) findOriginRef.current = outlineTrigger.current;
    setOutlineOpen(false);
  }, [outlineOpen, outlineOverlay]);
  const openFind = useCallback(() => {
    if (!findInputRef.current) findOriginRef.current = document.activeElement;
    closeOutlineForFind();
    setFind((state) => ({ ...state, open: true, sectionId: null, index: state.query ? 0 : -1, navigation: state.navigation + 1 }));
    // Çubuk zaten açıksa yeniden render olmaz; odak doğrudan arama alanına taşınır.
    findInputRef.current?.focus();
  }, [closeOutlineForFind]);
  // Bul/Değiştir açıldığı anda odak arama alanındadır (kısayol, araç çubuğu düğmesi ya da beyan alıntısından açılış).
  useEffect(() => {
    if (find.open) findInputRef.current?.focus();
  }, [find.open]);

  useEffect(() => {
    const onKey = (event) => {
      if (!visible || modalPanel || refine || inspectingSource) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLocaleLowerCase('tr-TR') === 'f' && event.target.closest?.('.ers-workspace')) {
        if (event.target.closest('[data-ers-bilesen], [data-ers-yer]')) return;
        event.preventDefault();
        openFind();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [inspectingSource, modalPanel, openFind, refine, visible]);

  useLayoutEffect(() => {
    if (find.open) return;
    const target = restoredFindFocus.current;
    restoredFindFocus.current = null;
    if (target && document.activeElement === target) revealStudioElement(target);
  }, [find.open]);

  const closeFind = () => {
    setFind((state) => ({ ...state, open: false }));
    const origin = findOriginRef.current;
    findOriginRef.current = null;
    if (origin instanceof HTMLElement && origin !== document.body && origin.isConnected && !origin.closest('[inert]')) {
      origin.focus({ preventScroll: true });
      if (document.activeElement === origin) {
        restoredFindFocus.current = origin;
        return;
      }
    }
    activeView()?.focus();
  };
  const stepFind = (delta) => {
    if (!findTotal) return;
    const start = matchIndex < 0 && delta < 0 ? 0 : matchIndex;
    const index = (start + delta + findTotal) % findTotal;
    setFind((state) => ({ ...state, navigation: state.navigation + 1, index }));
  };
  const validSectionChange = (sectionId, patch, allowEmptyRequired = false) => {
    const current = docRef.current;
    const bolumler = current.bolumler.map((section) => section.kimlik === sectionId ? { ...section, ...patch } : section);
    try {
      const canonical = editing.validateLocal({ ...current, bolumler });
      const updated = canonical.bolumler.find((section) => section.kimlik === sectionId);
      return allowEmptyRequired || !sectionMeta.get(sectionId)?.zorunlu || hasRichTextBody(updated);
    } catch (error) {
      if (error instanceof RichTextError) return false;
      throw error;
    }
  };
  const validCandidate = (sectionId, editorDoc, allowEmptyRequired, placements = []) => {
    const blocks = blocksFromDoc(editorDoc);
    try {
      const layout = layoutPatch(sectionId, blocks, placements);
      return validSectionChange(sectionId, { bloklar: blocks, ...layout }, allowEmptyRequired);
    } catch (error) {
      if (error instanceof ReportLayoutError) return false;
      throw error;
    }
  };
  const clearProblem = (section) => {
    try {
      editing.restoreEntries(section.kimlik, section.bilesenler ?? []);
      return null;
    } catch (error) {
      if (!(error instanceof ReportLayoutError)) throw error;
      return 'Notları geri almak için yeterli yeni kimlik kalmadı. Bölümü boşaltmadan önce notları taşıyın veya kaldırın.';
    }
  };
  const allowNarrativeChange = (section, next, placements) => {
    if (!validCandidate(section.kimlik, next, true, placements)) {
      if (!blocksFromDoc(next).length && editing.required.has(section.kimlik)) {
        setEditorNotice('Bölüm boşaltılamadı. Alt başlıklar bitişik kalır. Önce aralarındaki metni değiştirin veya başlıklardan birini taşıyın.');
        return null;
      }
      return false;
    }
    if (blocksFromDoc(next).length || sectionMeta.get(section.kimlik)?.zorunlu) return true;
    const problem = clearProblem(section);
    if (problem) { setEditorNotice(problem); return null; }
    if (section.bilesenler?.length && !window.confirm('Bölümü boşaltmak yerleştirilen bileşenleri ve varsa yönetici notlarını da kaldırır. Devam edilsin mi?')) return null;
    return true;
  };
  const replaceHighlight = (sectionId, matches) => {
    const text = docRef.current.bolumler.find((section) => section.kimlik === sectionId)?.one_cikan_tespit;
    if (!text || matches.some((match) => match.highlight !== text)) return false;
    const replacement = sanitizeRichTextInput(find.replace);
    const removedLength = matches.reduce((sum, match) => sum + match.to - match.from, 0);
    const length = text.length - removedLength + matches.length * replacement.length;
    if (length > RICH_TEXT_LIMITS.maxHighlightChars * 2) return false;
    let next = text;
    for (const match of [...matches].reverse()) next = next.slice(0, match.from) + replacement + next.slice(match.to);
    const patch = { one_cikan_tespit: next || null };
    if (!validSectionChange(sectionId, patch, true)) return false;
    if (next !== text) {
      setHighlightReplacement({ sectionId, previous: text, next: patch.one_cikan_tespit, epoch: documentEpoch });
      emitSection(sectionId, patch);
    }
    return true;
  };
  const undoHighlightReplacement = () => {
    const { sectionId, previous, next, epoch } = highlightReplacement;
    const section = docRef.current.bolumler.find(({ kimlik }) => kimlik === sectionId);
    if (readOnly || epoch !== documentEpoch || !section || (section.one_cikan_tespit || null) !== next) return;
    const patch = { one_cikan_tespit: previous };
    if (!validSectionChange(sectionId, patch, true)) {
      setEditorNotice('Metin sınırı nedeniyle tespit geri alınamadı.');
      return;
    }
    document.getElementById('ers-highlight-input')?.focus({ preventScroll: true });
    emitSection(sectionId, patch);
    setHighlightReplacement(null);
    setEditorNotice('Öne Çıkan Tespit değişikliği geri alındı.');
  };
  const replaceCurrent = () => {
    const current = currentMatch;
    if (!current || current.replaceable === false || readOnly) return;
    const view = views.current.get(current.sectionId);
    if (!current.highlight && view?.state.doc !== current.editorDoc) return;
    const replaced = current.highlight ? replaceHighlight(current.sectionId, [current])
      : replaceMatch(view, current, find.replace, (next, placements) => validCandidate(current.sectionId, next, false, placements));
    if (replaced === null) return;
    setEditorNotice(replaced ? '' : 'Metin sınırı veya bileşen yerleşimi nedeniyle eşleşme değiştirilmedi.');
    if (!replaced) return;
    selectSection(current.sectionId, current.highlight ? 'tespit' : 'anlati');
    const updated = docRef.current;
    const sectionOrder = updated.bolumler.map(({ kimlik }) => kimlik);
    const currentOrder = sectionOrder.indexOf(current.sectionId);
    const after = current.from + sanitizeRichTextInput(find.replace).length;
    const remaining = collectStudioMatches(updated, views.current, find);
    const index = remaining.findIndex((match) => {
      if (match.sectionId !== current.sectionId) return sectionOrder.indexOf(match.sectionId) > currentOrder;
      if (current.highlight) return !match.highlight || match.from >= after;
      return !match.highlight && match.from >= after;
    });
    setFind((state) => ({ ...state, index: index < 0 && remaining.length ? 0 : index, navigation: state.navigation + 1 }));
  };
  const replaceEverywhere = () => {
    if (readOnly || !find.query) return;
    let count = 0;
    let limitExceeded = false;
    let refusal = '';
    const changedSections = [];
    const highlighted = allMatches.filter((match) => match.highlight);
    let changedHighlight = null;
    if (highlighted.length) {
      if (replaceHighlight(highlighted[0].sectionId, highlighted)) {
        count += highlighted.length;
        changedHighlight = highlighted[0].sectionId;
      }
      else limitExceeded = true;
    }
    for (const section of docRef.current.bolumler) {
      const id = section.kimlik;
      const view = views.current.get(id);
      if (!view) continue;
      if (find.sectionId && find.sectionId !== id) continue;
      const replaced = replaceAll(view, find.query, find.replace, (next, placements) => {
        if (!blocksFromDoc(next).length && !editing.required.has(id)) {
          const problem = clearProblem(section);
          if (problem) { refusal = problem; return false; }
        }
        return validCandidate(id, next, false, placements);
      }, Boolean(find.sectionId));
      if (replaced < 0) limitExceeded = true;
      else if (replaced > 0) {
        count += replaced;
        changedSections.push(id);
      }
    }
    if (changedSections.length) selectSection(changedSections[0]);
    else if (changedHighlight) selectSection(changedHighlight, 'tespit');
    setEditorNotice(count + ' eşleşme değiştirildi.'
      + (changedSections.length > 1 ? ' Anlatı değişiklikleri her bölümde ayrı geri alınır.' : '')
      + (refusal ? ' ' + refusal : limitExceeded ? ' Metin sınırı veya bileşen yerleşimi nedeniyle bazı bölümlerde değişiklik uygulanmadı.' : ''));
    setFind((state) => ({ ...state, index: -1 }));
  };

  // ---- yapay zekâ düzeltmesi
  // 4I-E4B: pencere bağlama göre açılır. Tek paragraf içindeki seçim pasaj, paragraflar arası seçim ya da imlecin
  // bulunduğu paragraf/liste blok kapsamı olur; `action` verilirse (ör. bölüm panelinden yeniden sentez) o eylem seçilir.
  const openRefine = (sectionId, { action = null } = {}) => {
    // Bölüm panelinden açıkça istenen yeniden sentez bölümün tamamını kapsar; düzenleyicideki hedef (bileşen, öne
    // çıkan tespit) ya da seçim bu isteği engellemez.
    if (action === 'yeniden_sentezle') {
      setEditorNotice('');
      setRefine({ sectionId, scope: 'bolum', selection: null, blocks: null, action, request: '', status: 'idle', proposal: null, error: null });
      return;
    }
    if (outsideNarrative) return;
    const view = views.current.get(sectionId);
    const selection = view ? selectionInBlock(view) : null;
    // Seçim, araç çubuğuna Tab ile geçen klavye kullanıcısı için de korunur (ProseMirror seçimi odak gidince kalır).
    const range = view ? blockRangeInEditor(view) : null;
    const blocks = range && !range.altBaslik && !range.eksikListe ? { ...range, secili: !view.state.selection.empty } : null;
    const live = view?.state.selection;
    const partial = live && live.$from.sameParent(live.$to) && (live.$from.parentOffset > 0 || live.$to.parentOffset < live.$to.parent.content.size);
    if (live && !live.empty && !selection && (!blocks || partial)) {
      setEditorNotice(range?.eksikListe ? 'Aradaki boş satırlar listeyi bölmez. Birlikte kaydedilen listenin tamamını seçin.'
        : range?.altBaslik
          ? 'Seçim bir alt başlık içeriyor. Bilgin ile düzenlemek için paragrafları ya da listeyi seçin.'
          : `Düzeltme için tek paragraftan en çok ${REPORT_REFINEMENT_SELECTION_MAX_CHARS} karakterlik bir metin seçin.`);
      return;
    }
    setEditorNotice('');
    const section = docRef.current.bolumler.find((item) => item.kimlik === sectionId);
    const oversized = !reportRefinementSectionFits(richTextSectionText(section));
    const scope = selection ? 'secim' : blocks && (!live.empty || oversized) ? 'blok' : 'bolum';
    if (scope === 'bolum' && oversized) {
      setEditorNotice('Bölüm metni düzeltme boyutu sınırını aşıyor. Bir pasaj veya paragraf seçin.');
      return;
    }
    let initialAction = action ?? 'netlestir';
    if (scope === 'blok') {
      const target = reportTransformTarget(section.bloklar, blocks, section.bilesenler, reportTransformFreeChars(docRef.current));
      const problem = target.problem('duzyaziya');
      if (problem) { setEditorNotice(problem); return; }
      initialAction = target.problem('maddele') ? 'duzyaziya' : 'maddele';
    }
    setRefine({ sectionId, scope,
      selection: selection ? { ...selection, sourceDoc: view.state.doc } : null,
      blocks,
      action: initialAction, request: '', status: 'idle', proposal: null, error: null });
  };

  const requestRefine = async () => {
    if (!refine || readOnly || refinementRequest.current) return;
    const request = normalizeUntrustedShortText(refine.request, REPORT_REFINEMENT_REQUEST_MAX_CHARS);
    if (refine.action === 'ozel' && (!request.ok || !request.value)) return;
    const controller = new AbortController();
    refinementRequest.current = controller;
    setRefine((state) => ({ ...state, status: 'loading', error: null }));
    const saved = await flushSave();
    if (controller.signal.aborted) return;
    if (!saved || saved.kimlik !== draft.kimlik) {
      refinementRequest.current = null;
      setRefine((state) => ({ ...state, status: 'error', error: { title: 'Taslak kaydedilemedi', text: 'Düzeltme istemeden önce son değişiklikleri kaydedin.' } }));
      return;
    }
    if (refine.scope === 'blok' && refine.blocks.sourceDoc !== views.current.get(refine.sectionId)?.state.doc) {
      refinementRequest.current = null;
      setRefine(null);
      setEditorNotice('Seçili bloklar değişti. Dönüştürmek istediğiniz metni yeniden seçin.');
      return;
    }
    const result = await refineStudioDraft(saved.kimlik, {
      surum: saved.surum,
      bolum: refine.sectionId,
      kapsam: refine.scope,
      eylem: refine.action,
      ...(refine.action === 'ozel' ? { istek: request.value } : {}),
      ...(refine.scope === 'secim' ? { secim: refine.selection.canonicalText, secimKonumu: refine.selection.position } : {}),
      ...(refine.scope === 'blok' ? { bloklar: { ilk: refine.blocks.ilk, son: refine.blocks.son } } : {})
    }, { signal: controller.signal });
    if (!result.ok) void refreshRefinementQuota(saved.kimlik);
    if (controller.signal.aborted) return;
    refinementRequest.current = null;
    if (!result.ok) {
      if (result.code === 'REQUEST_CANCELLED') { setRefine((state) => state && ({ ...state, status: 'idle' })); return; }
      if (onFailure(result, 'refine')) { setRefine(null); return; }
      setRefine((state) => state && ({ ...state, status: 'error', error: { title: studioErrorTitle(result.code), text: result.message } }));
      return;
    }
    onRefinementQuota(saved.kimlik, result.oneri.model.kalanDuzeltme, result.oneri);
    setRefine((state) => state && ({ ...state, status: 'ready', proposal: result.oneri, key: result.oneri.bolumAnahtari }));
    announce('Düzeltme önerisi hazır. Karşılaştırıp kabul edebilir ya da reddedebilirsiniz.');
  };

  const refineStale = (() => {
    if (!refine?.proposal) return false;
    const section = doc.bolumler.find((item) => item.kimlik === refine.sectionId);
    try {
      const canonical = validateRichTextDocument(doc, { sectionIds: doc.bolumler.map((item) => item.kimlik) });
      return richTextNarrativeKey(canonical.bolumler.find((item) => item.kimlik === section.kimlik)) !== refine.key;
    } catch (error) {
      if (error instanceof RichTextError) return true;
      throw error;
    }
  })();

  const acceptRefine = () => {
    if (!refine?.proposal || refineStale || readOnly) return;
    const view = views.current.get(refine.sectionId);
    if (!view) return;
    let transaction;
    const proposedBlocks = refine.proposal.oneri.bloklar?.map(({ tur, metin }) => ({ tur, parcalar: [{ metin }] }));
    if (refine.scope === 'blok') {
      // Seçili paragraflar ve listeler yerinde değişir; bileşen yerleri düzenleyicinin eşlemesiyle korunur.
      if (refine.blocks.sourceDoc !== view.state.doc) {
        setRefine((state) => ({ ...state, applyError: 'Seçili bloklar öneri istendikten sonra değişti. Yeni bir öneri isteyin.' }));
        return;
      }
      transaction = view.state.tr.replaceWith(refine.blocks.from, refine.blocks.to, docFromBlocks(proposedBlocks).content);
    } else if (refine.scope === 'bolum') {
      const replacement = docFromBlocks(proposedBlocks ?? refine.proposal.oneri.paragraflar.map((text) => ({ tur: 'paragraf', parcalar: [{ metin: text }] })));
      // 4I-E4A: bölümün tamamı değiştiğinde bileşenler sırasını koruyarak anlatının sonuna geçer.
      transaction = view.state.tr.replaceWith(0, view.state.doc.content.size, replacement.content).setMeta(COMPONENT_SLOTS_TO_END, true);
    } else {
      const { from, to, sourceDoc } = refine.selection;
      const editorDoc = view.state.doc;
      // Boş bloklar kanonik anahtarı değiştirmeden ProseMirror konumlarını kaydırabilir.
      if (sourceDoc !== editorDoc) {
        setRefine((state) => ({ ...state, applyError: 'Seçili metin öneri istendikten sonra değişti. Yeni bir öneri isteyin.' }));
        return;
      }
      const replacement = refine.proposal.oneri.metin;
      if (typeof replacement !== 'string' || !replacement.trim()) {
        setRefine((state) => ({ ...state, applyError: 'Öneride uygulanabilecek bir metin yok.' }));
        return;
      }
      const marks = editorDoc.resolve(from).marksAcross(editorDoc.resolve(to)) ?? [];
      transaction = view.state.tr.replaceWith(from, to, view.state.schema.text(replacement, marks));
    }
    const section = docRef.current.bolumler.find(({ kimlik }) => kimlik === refine.sectionId);
    const blocks = blocksFromDoc(transaction.doc);
    const layout = {};
    if (section.bilesenler && refine.scope === 'bolum') {
      layout.bilesenler = layoutAfterNarrativeReplace(section.bilesenler, blocks);
    } else if (section.bilesenler && refine.scope === 'blok') {
      layout.bilesenler = blockProposalLayout(section, refine.blocks, proposedBlocks).layout;
      if (!layout.bilesenler) {
        setRefine((state) => ({ ...state, applyError: 'Öneri, seçimin dışındaki başlığı veya bileşen sırasını koruyamıyor. Seçimi değiştirin.' }));
        return;
      }
      transaction.setMeta('ersBlokYerlesimi', layout.bilesenler);
    }
    if (!validSectionChange(refine.sectionId, { bloklar: blocks, ...layout })) {
      setRefine((state) => ({ ...state, applyError: 'Öneri metin sınırlarına veya bileşen yerleşimine uymuyor. Bölümdeki alt başlıkları ve metin uzunluğunu denetleyin.' }));
      return;
    }
    if (richTextSectionKey({ ...section, bloklar: blocks }) === richTextSectionKey({ ...section, bloklar: blocksFromDoc(view.state.doc) })) {
      announce('Öneri bölümde bir değişiklik yapmadı.');
      setEditorNotice('Öneri bölümde bir değişiklik yapmadı.');
      setRefine(null);
      view.focus();
      return;
    }
    if (!withinLiveBlockLimit(transaction.doc)) {
      setRefine((state) => ({ ...state, applyError: 'Düzenleyicinin blok sınırı aşılıyor. Öneriyi kapatın, gereksiz boş satırları silin ve yeniden deneyin.' }));
      return;
    }
    if (!dispatchReplacement(view, transaction)) {
      setRefine((state) => ({ ...state, applyError: 'Öneri uygulanamadı. Pencereyi kapatıp bölümün güncel içeriğini ve bileşen konumlarını denetleyin.' }));
      return;
    }
    announce('Öneri uygulandı. Bölümün incelemesi yenilenmelidir.');
    setRefine(null);
    view.focus();
  };

  const closeRefine = useCallback(() => {
    refinementRequest.current?.abort();
    refinementRequest.current = null;
    setRefine(null);
  }, []);

  useEffect(() => {
    if (readOnly || !visible) closeRefine();
    if (!visible) closePanel();
  }, [readOnly, visible, closeRefine, closePanel]);

  const scrollToSection = (sectionId) => {
    selectSection(sectionId);
    if (outlineOpen && outlineOverlay) {
      document.getElementById(`ers-h-${sectionId}`)?.focus({ preventScroll: true });
    }
    setOutlineOpen(false);
    scrollStudioSection(sectionId, reducedMotion);
  };

  const sectionNumbers = numbersFor(doc.bolumler, sectionMeta);
  const activeTitle = sectionMeta.get(active)?.baslik ?? '';
  const editedCount = draft.bolumler.filter(({ kimlik }) => isEdited(kimlik)).length;
  const savedApproval = draft.durum === 'onaylandi' && documentSaved;

  // İşaretin canlı düzenleyicideki hedefi kullanılır. Hedef yoksa odak ve görünüm yerinde kalır; liste durumu bildirir.
  const showIssue = (issue, trigger) => {
    if (!claimIssueSection(issue) || !issueCardRef.current?.reveal(issue.kimlik, { trigger })) return false;
    selectSection(claimIssueSection(issue));
    return true;
  };
  // Karttaki “Bölüm kanıtları”: bölümü etkinleştirir ve bağlamsal paneli kanıt sekmesinde açar.
  const showIssueEvidence = (issue) => {
    if (!claimIssueSection(issue)) return;
    selectSection(claimIssueSection(issue));
    setFocusMode(false);
    setPanelTab('kanit');
    restorePanelFocus.current = true;
    setPanelOpen(true);
    if (!narrow) requestAnimationFrame(() => panelRef.current?.querySelector('#ers-ptab-kanit')?.focus({ preventScroll: true }));
  };

  const findClaim = (claim) => {
    if (modalPanel) closePanel();
    const focusOutsidePanel = (focus) => {
      if (modalPanel) {
        restorePanelFocus.current = false;
        focusAfterPanel.current = focus;
      } else focus();
    };
    const query = claim.aramaKonumu?.metin ?? sanitizeRichTextInput(claim.alinti);
    if (claim.paragraf === 'one_cikan_tespit') {
      const field = document.getElementById('ers-highlight-input');
      const from = claim.aramaKonumu?.baslangic ?? field?.value.indexOf(query) ?? -1;
      if (from >= 0 && query && field?.value.startsWith(query, from)) {
        closeOutlineForFind();
        focusOutsidePanel(() => {
          field.focus({ preventScroll: true });
          field.setSelectionRange(from, from + query.length);
          scrollStudioSection(claim.bolum, reducedMotion, field.getBoundingClientRect());
        });
        return;
      }
      setEditorNotice('Alıntı güncel Öne Çıkan Tespit metninde bulunamadı.');
      return;
    }
    const editorDoc = views.current.get(claim.bolum)?.state.doc;
    const index = findMatchInParagraph(editorDoc, query, claim.paragraf, claim.aramaKonumu?.baslangic);
    if (index < 0) {
      setEditorNotice('Alıntı doğrulandığı paragrafta bulunamadı.');
      return;
    }
    if (modalPanel) findOriginRef.current = panelTriggerRef.current;
    else if (!findInputRef.current) findOriginRef.current = document.activeElement;
    closeOutlineForFind();
    setFind((state) => ({ ...state, open: true, query, replace: '', index, sectionId: claim.bolum, navigation: state.navigation + 1 }));
    focusOutsidePanel(() => findInputRef.current?.focus());
  };

  const boundSources = [
    ...(draft.kaynaklar?.ekBilgi ? [{ kimlik: 'Y0', ad: 'Yöneticinin ek bilgisi', tur: 'Not' }] : []),
    ...(draft.kaynaklar?.belgeler ?? []).map((document) => ({ kimlik: document.kimlik, ad: document.ad, tur: SOURCE_FILE_LABELS[document.dosyaTuru] ?? 'Belge' }))
  ];
  const inspectSource = (item) => setInspectingSource({ oturum: draft.kaynaklar.oturum, kimlik: item.kimlik, ad: item.ad });
  const inspectorFallbackRef = useRef(null);
  inspectorFallbackRef.current = narrow ? panelTriggerRef.current : (outlineOverlay ? outlineTrigger.current : selectedTabRef.current);

  return <StudioMeasureProvider evidence={draft.kanitlar}><div className={`ers-frame ers-workspace${workshop ? ' is-atolye' : ''}${focusMode ? ' is-focus' : ''}${panelOpen ? ' has-panel' : ''}`}>
    {visible && <StageActions>
      <button type="button" className="btn primary" disabled={restoring} onClick={onNext}>İncelemeye geç <Icons.ArrowRight size={14} aria-hidden="true" /></button>
    </StageActions>}
    <aside ref={outlineRef} onKeyDown={(event) => {
      if (event.key !== 'Escape' || !outlineOpen || !outlineOverlay) return;
      event.stopPropagation();
      setOutlineOpen(false);
      outlineTrigger.current?.focus({ preventScroll: true });
    }} className={`ers-outline${outlineOpen ? ' is-open' : ''}`} aria-label="Belge anahattı">
      <h3 className="ers-outline-head">Anahat <span className="ers-outline-count">{editedCount ? `${editedCount} düzenlendi` : 'Model taslağı'}</span></h3>
      <ol className="ers-outline-list">
        {doc.bolumler.map((section) => {
          const meta = sectionMeta.get(section.kimlik);
          const issues = (issuesBySection.get(section.kimlik) ?? NO_ISSUES).filter((issue) => issue.durum === 'acik');
          const flag = issues.length ? issueGroupLabel(issues) : null;
          const movable = movableSections.has(section.kimlik);
          const moveBy = (delta, part) => {
            outlineFocus.current = { id: section.kimlik, part };
            if (!moveSection(section.kimlik, delta)) outlineFocus.current = null;
          };
          return <li key={section.kimlik} data-ers-bolum={section.kimlik} className={movable ? 'is-movable' : undefined}>
            <button type="button" className={`ers-outline-item${active === section.kimlik ? ' is-active' : ''}`} onClick={() => scrollToSection(section.kimlik)}
              aria-current={active === section.kimlik ? 'location' : undefined}
              aria-keyshortcuts={movable && !readOnly ? 'Alt+ArrowUp Alt+ArrowDown' : undefined}
              onKeyDown={movable ? (event) => {
                if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
                event.preventDefault();
                moveBy(event.key === 'ArrowUp' ? -1 : 1, 'item');
              } : undefined}>
              <span className="ers-outline-num">{sectionNumbers.get(section.kimlik) ?? '—'}</span>
              <span className="ers-outline-title">{meta?.baslik}</span>
              <span className="ers-outline-flags">
                {isEdited(section.kimlik) && <span className="ers-flag is-edited" title="Yönetici düzenledi"><Icons.Edit size={11} aria-hidden="true" /><span className="ers-visually-hidden">
                  {pendingSections.has(section.kimlik) ? 'düzenlendi, kaydedilmedi' : 'düzenlendi'}
                </span></span>}
                {isReviewed(section) && <span className="ers-flag is-reviewed" title="İncelendi"><Icons.Check size={11} aria-hidden="true" /><span className="ers-visually-hidden">incelendi</span></span>}
                {flag && <span className="ers-flag is-issue" title={flag}>
                  <Icons.Alert size={11} aria-hidden="true" /><span className="ers-visually-hidden">{flag}</span></span>}
              </span>
            </button>
            {movable && !readOnly && <span className="ers-outline-move">
              <button type="button" data-ers-tasi="yukari" disabled={sectionMoveTarget(section.kimlik, -1) < 0} onClick={() => moveBy(-1, 'yukari')}
                aria-label={`${meta?.baslik ?? 'Bölüm'} bölümünü yukarı taşı`} title="Bölümü yukarı taşı (Alt+↑)"><Icons.ArrowUp size={12} aria-hidden="true" /></button>
              <button type="button" data-ers-tasi="asagi" disabled={sectionMoveTarget(section.kimlik, 1) < 0} onClick={() => moveBy(1, 'asagi')}
                aria-label={`${meta?.baslik ?? 'Bölüm'} bölümünü aşağı taşı`} title="Bölümü aşağı taşı (Alt+↓)"><Icons.ArrowDown size={12} aria-hidden="true" /></button>
            </span>}
          </li>;
        })}
      </ol>
      <div className="ers-outline-protected" aria-label="Korumalı bileşenler">
        <span className="ers-outline-subhead"><Icons.Shield size={11} aria-hidden="true" /> Korumalı bileşenler</span>
        <ul>
          {draft.sunum.kartlar.length > 0 && <li>Gösterge kartları</li>}
          {draft.sunum.sekil1 && <li>Şekil {captionNumberFor(draft.kompozisyon, captions, 'sekil_1', 1)}</li>}
          {draft.sunum.tablo1 && <li>Tablo {captionNumberFor(draft.kompozisyon, captions, 'tablo_1', 1)}</li>}
          <li>Kaynak ve Yöntem Notu</li>
          {draft.sunum.ekler && <li>Ekler</li>}
        </ul>
      </div>
      {workshop && <OutlineSources sources={boundSources} onInspect={inspectSource} />}
    </aside>

    <div className="ers-canvas">
      {/* Kısa görünümde yalnızca Bul ve Değiştir denetimleri yapışkan kalır. */}
      <div className="ers-canvas-chrome">
      <div ref={toolbarRef} className="ers-toolbar" role="toolbar" aria-label="Biçim araç çubuğu" aria-controls={active ? `ers-editor-${active}` : undefined}>
        <button type="button" ref={outlineTrigger} className="ers-tool ers-outline-trigger" onClick={() => {
          if (!outlineOpen && find.open) closeFind();
          setOutlineOpen(!outlineOpen);
        }} aria-expanded={outlineOpen} aria-label="Anahattı göster">
          <Icons.Menu size={15} aria-hidden="true" />
        </button>
        <div className="ers-tool-group" role="group" aria-label="Blok biçimi">
          <ToolButton label="Paragraf" shortcut="Ctrl+Alt+0" active={toolbar.blok === 'paragraf'} disabled={readOnly || outsideNarrative} onRun={() => run(setBlockCommand('paragraf'))}><span className="ers-tool-glyph" aria-hidden="true">¶</span><span className="ers-tool-text is-optional">Paragraf</span></ToolButton>
          <ToolButton label="Alt başlık" shortcut="Ctrl+Alt+2" active={toolbar.blok === 'alt_baslik'} disabled={readOnly || outsideNarrative} onRun={() => run(setBlockCommand('alt_baslik'))}><Icons.TextSize size={15} aria-hidden="true" /><span className="ers-tool-text is-optional">Alt başlık</span></ToolButton>
        </div>
        <div className="ers-tool-group" role="group" aria-label="Metin biçimi">
          <ToolButton label="Kalın" shortcut="Ctrl+B" active={toolbar.kalin} disabled={readOnly || outsideNarrative} onRun={() => run(toggleMarkCommand('kalin'))}><strong className="ers-tool-glyph">K</strong></ToolButton>
          <ToolButton label="İtalik" shortcut="Ctrl+I" active={toolbar.italik} disabled={readOnly || outsideNarrative} onRun={() => run(toggleMarkCommand('italik'))}><em className="ers-tool-glyph">İ</em></ToolButton>
          <ToolButton label="Altı çizili" shortcut="Ctrl+U" active={toolbar.alti_cizili} disabled={readOnly || outsideNarrative} onRun={() => run(toggleMarkCommand('alti_cizili'))}><u className="ers-tool-glyph">A</u></ToolButton>
        </div>
        <div className="ers-tool-group" role="group" aria-label="Listeler">
          <ToolButton label="Madde imli liste" shortcut="Ctrl+Shift+8" active={toolbar.blok === 'madde'} disabled={readOnly || outsideNarrative} onRun={() => run(toggleListCommand('madde'))}><BulletGlyph /></ToolButton>
          <ToolButton label="Numaralı liste" shortcut="Ctrl+Shift+7" active={toolbar.blok === 'numara'} disabled={readOnly || outsideNarrative} onRun={() => run(toggleListCommand('numara'))}><NumberGlyph /></ToolButton>
          <ToolButton label="Biçimi temizle" shortcut="Ctrl+\" disabled={readOnly || outsideNarrative} onRun={() => run(clearFormattingCommand)}><Icons.Close size={14} aria-hidden="true" /></ToolButton>
        </div>
        <div className="ers-tool-group" role="group" aria-label="Geçmiş">
          <ToolButton label="Geri al" shortcut="Ctrl+Z" disabled={readOnly || outsideNarrative || !toolbar.undo} onRun={() => run(editorCommands.undo)}><Icons.Undo size={14} aria-hidden="true" /></ToolButton>
          <ToolButton label="Yinele" shortcut="Ctrl+Y" disabled={readOnly || outsideNarrative || !toolbar.redo} onRun={() => run(editorCommands.redo)}><Icons.Redo size={14} aria-hidden="true" /></ToolButton>
        </div>
        {editing.enabled && <div className="ers-tool-group ers-insert-anchor" role="group" aria-label="Bileşen">
          <button ref={insertTriggerRef} type="button" className="ers-tool ers-tool-insert" disabled={readOnly} aria-haspopup="menu" aria-expanded={Boolean(inserting)} aria-label="Bileşen ekle"
            onMouseDown={(event) => event.preventDefault()} onClick={() => (inserting ? closeInsert(true) : openInsert())}
            title="Etkin bölümde imlecin bulunduğu yere tablo, grafik, kart ya da yönetici vurgusu ekle">
            <Icons.Plus size={14} aria-hidden="true" /><span className="ers-tool-text">Bileşen<span className="is-optional"> ekle</span></span>
          </button>
          {inserting && <InsertMenu editing={editing} sectionId={inserting.sectionId} konum={inserting.konum}
            sectionTitle={sectionMeta.get(inserting.sectionId)?.baslik ?? 'Bölüm'} onPick={pickInsert}
            onClose={closeInsert} />}
        </div>}
        <span className="ers-tool-spacer" />
        <ToolButton label="Bul ve değiştir" shortcut="Ctrl+F" active={find.open} onRun={() => (find.open ? closeFind() : openFind())}><Icons.Search size={14} aria-hidden="true" /></ToolButton>
        <button type="button" className="ers-tool ers-tool-ai" aria-label="Bilgin ile düzenle" disabled={readOnly || outsideNarrative || !doc.bolumler.some((section) => section.kimlik === active && section.bloklar.length > 0)} onMouseDown={(event) => event.preventDefault()} onClick={() => openRefine(active)}
          title={activeTarget === 'bilesen' ? 'Salt okunur bileşen için Bilgin ile düzenleme kullanılamaz.'
            : activeTarget === 'tespit' ? 'Öne Çıkan Tespit için Bilgin ile düzenleme kullanılamaz.'
            : "Seçili metni, paragrafları ya da etkin bölümü Bilgin ile dönüştür veya iyileştir"}>
          <Icons.Wand size={14} aria-hidden="true" /><span className="ers-tool-text">Bilgin<span className="is-optional"> ile düzenle</span></span>
        </button>
        <ToolButton label={focusMode ? 'Odak kipinden çık' : 'Odak kipi'} active={focusMode} onRun={() => setFocusMode((value) => !value)}>
          {focusMode ? <Icons.Minimize size={14} aria-hidden="true" /> : <Icons.Maximize size={14} aria-hidden="true" />}
        </ToolButton>
        <button ref={panelTriggerRef} type="button" className="ers-tool ers-panel-trigger" onClick={() => { restorePanelFocus.current = true; setPanelOpen((value) => !value); }} aria-expanded={panelOpen} aria-controls="ers-context-panel" aria-label="Panel">
          <Icons.Columns size={14} aria-hidden="true" /><span className="ers-tool-text is-optional">Panel</span>
        </button>
      </div>

      {find.open && <div className="ers-find" role="search" aria-label="Bul ve değiştir" onKeyDown={(event) => {
        if (!event.nativeEvent.isComposing && event.key === 'Escape') { event.stopPropagation(); closeFind(); }
      }}>
        <label className="ers-find-field"><Icons.Search size={13} aria-hidden="true" /><span className="ers-visually-hidden">Bul</span>
          <input ref={findInputRef} type="search" value={find.query} placeholder="Bul" onChange={(event) => setFind((state) => ({ ...state, query: event.target.value, sectionId: null, index: event.target.value ? 0 : -1, navigation: state.navigation + 1 }))}
            onKeyDown={(event) => { if (!event.nativeEvent.isComposing && event.key === 'Enter') { event.preventDefault(); stepFind(event.shiftKey ? -1 : 1); } }} />
        </label>
        <span className="ers-find-count" aria-live="polite">{find.query && (findTotal ? findCount : 'Sonuç yok')}</span>
        <button type="button" className="ers-tool" onClick={() => stepFind(-1)} disabled={!findTotal} aria-label="Önceki eşleşme"><Icons.ChevronUp size={14} /></button>
        <button type="button" className="ers-tool" onClick={() => stepFind(1)} disabled={!findTotal} aria-label="Sonraki eşleşme"><Icons.ChevronDown size={14} /></button>
        {!readOnly && <>
          <label className="ers-find-field"><span className="ers-visually-hidden">Şununla değiştir</span>
            <input type="text" value={find.replace} placeholder="Şununla değiştir" onChange={(event) => setFind((state) => ({ ...state, replace: event.target.value }))} />
          </label>
          <button type="button" className="btn sm" onClick={replaceCurrent} disabled={!currentMatch || currentMatch.replaceable === false}><Icons.Edit size={13} aria-hidden="true" /> Değiştir</button>
          <button type="button" className="btn sm" onClick={replaceEverywhere} disabled={!allMatches.some((match) => match.replaceable !== false)}><Icons.Layers size={13} aria-hidden="true" /> Tümünü değiştir</button>
        </>}
        <button type="button" className="ers-tool" onClick={closeFind} aria-label="Bul ve değiştiri kapat"><Icons.Close size={14} /></button>
      </div>}
      </div>

      {editorNotice && !panelNotice && <p className="ers-hint" role="status">{editorNotice}</p>}
      <article className={`ers-paper ers-document${arriving ? ' is-arriving' : ''}`} aria-label="Rapor belgesi" ref={paperRef}>
        <CoverBand variant={draft.yapilandirma?.sunum.kapak} reportType={draft.yapilandirma?.istek?.rapor_turu ?? draft.rapor.raporTuru} title={draft.rapor.baslik || DEFAULT_REPORT_TITLE}
          subtitle={draft.rapor.altBaslik} period={draft.rapor.donem} />
        <div className="ers-page">
        <header className="ers-paper-head">
          {restoring ? <p className="ers-paper-readonly" role="status">Sürüm geri yükleniyor…</p>
            : readOnly && <p className="ers-paper-readonly"><Icons.Shield size={12} aria-hidden="true" /> Salt okunur: taslak artık düzenlenemiyor.</p>}
          {!readOnly && savedApproval && <p className="ers-paper-readonly is-approved"><Icons.Check size={12} aria-hidden="true" /> Bu taslak onaylı. Metni değiştirirseniz onay düşer ve değişen bölümler yeniden incelenmelidir.</p>}
          <ClaimIssueList issues={issuesBySection.get('') ?? NO_ISSUES} label="Belgenin geneli" readOnly={readOnly || !onKeepIssue} saved={documentSaved}
            onKeep={(id, keep) => onKeepIssue?.(id, keep, draft.surum)} />
        </header>
        {doc.bolumler.map((section, order) => {
          const meta = sectionMeta.get(section.kimlik);
          const after = PROTECTED_BLOCK_AFTER[section.kimlik];
          return <section key={section.kimlik} id={`ers-sec-${section.kimlik}`} className={`ers-doc-section${active === section.kimlik ? ' is-active' : ''}`}
            style={arriving ? { '--ers-order': Math.min(order, 5) } : undefined}
            onFocusCapture={(event) => { if (event.target.closest('[data-ers-bilesen], [data-ers-yer]')) selectSection(section.kimlik, 'bilesen'); }}
            onPointerDownCapture={(event) => { if (event.target.closest('[data-ers-bilesen], [data-ers-yer]')) selectSection(section.kimlik, 'bilesen'); }}
            aria-labelledby={`ers-h-${section.kimlik}`}>
            <div className="ers-doc-heading-row">
              <h4 className="ers-doc-heading" id={`ers-h-${section.kimlik}`} tabIndex={-1}><span className="ers-doc-num">{sectionNumbers.get(section.kimlik) ?? '—'}</span>{meta?.baslik}</h4>
              <span className="ers-doc-badges">
                {isEdited(section.kimlik) ? <span className="ers-badge is-edited">Yönetici düzenledi{pendingSections.has(section.kimlik) && ' · Kaydedilmedi'}</span>
                  : <span className="ers-badge is-model">Model taslağı</span>}
                {isReviewed(section) && <span className="ers-badge is-reviewed">İncelendi</span>}
              </span>
            </div>
            <ClaimIssueList issues={issuesBySection.get(section.kimlik) ?? NO_ISSUES} label={meta?.baslik ?? 'Bölüm'} readOnly={readOnly || !onKeepIssue} saved={documentSaved}
              onKeep={(id, keep) => onKeepIssue?.(id, keep, draft.surum)} onShow={showIssue} />
            {section.kimlik === 'yonetici_degerlendirmesi' && <HighlightEditor value={section.one_cikan_tespit} readOnly={readOnly}
              flags={(issuesBySection.get(section.kimlik) ?? NO_ISSUES).filter((issue) => claimIssueHighlight(issue, section.one_cikan_tespit))}
              match={currentMatch?.highlight && currentMatch.sectionId === section.kimlik ? currentMatch : null}
              onUndo={!readOnly && highlightReplacement?.sectionId === section.kimlik && highlightReplacement.epoch === documentEpoch
                && highlightReplacement.next === (section.one_cikan_tespit || null) ? undoHighlightReplacement : null}
              onFocus={() => selectSection(section.kimlik, 'tespit')} onChange={(value) => {
                const patch = { one_cikan_tespit: value };
                if (validSectionChange(section.kimlik, patch, true)) {
                  emitSection(section.kimlik, patch);
                  setEditorNotice('');
                } else setEditorNotice('Metin sınırını veya bileşenlerin yerleşimini ihlal eden değişiklik uygulanmadı.');
              }} />}
            {/* Kartlar Word şablonundaki gibi öne çıkan tespitten sonra, anlatıdan önce gelir. */}
            {section.kimlik === 'yonetici_degerlendirmesi' && <KpiCards cards={draft.sunum.kartlar} />}
            <SectionEditor section={section} documentEpoch={documentEpoch} label={`${meta?.baslik ?? 'Bölüm'} metni`} editable={!readOnly}
              flags={claimIssueFlags(issuesBySection.get(section.kimlik))}
              onBlocks={(blocks, placements) => {
                const renamed = new Map();
                const patch = layoutPatch(section.kimlik, blocks, placements, renamed);
                if (renamed.size) setComponentSlots(views.current.get(section.kimlik), patch.bilesenler, { renamed });
                emitSection(section.kimlik, { bloklar: blocks, ...patch });
                if (!section.bloklar.length && blocks.length && patch.bilesenler
                  && patch.bilesenler.length < (placements.length || (!section.bilesenler && editing.originals.get(section.kimlik)?.length))) {
                  setEditorNotice('Başka bölüme taşınmış bileşenler yerinde kaldı. İçeriksiz kalan alt başlıkları Bileşen ekle menüsünden geri ekleyebilirsiniz.');
                }
              }}
              editing={editing} layout={editing.layoutOf(section)} partialRefs={partialRefs} report={draft.kompozisyon?.rapor}
              onView={(view) => {
                if (view) { views.current.set(section.kimlik, view); updateSearchViews(); }
                else views.current.delete(section.kimlik);
              }}
              onExternalChange={updateSearchViews}
              canChange={(next, placements) => allowNarrativeChange(section, next, placements)}
              onChangeLimit={() => setEditorNotice('Metin sınırını veya bileşenlerin yerleşimini ihlal eden değişiklik uygulanmadı. Alt başlıklar bitişik veya içeriksiz kalamaz.')}
              canPaste={(next, placements) => validCandidate(section.kimlik, next, false, placements)}
              onPasteLimit={() => setEditorNotice('Boyut sınırı veya bileşen yerleşimi nedeniyle içerik eklenmedi.')}
              onActivate={() => selectSection(section.kimlik)}
              onToolbar={focusToolbar}
              onSelection={(view) => { if (activeRef.current === section.kimlik) refreshToolbar(view); }} />
            {(meta?.zorunlu ? !hasRichTextBody(section) : !section.bloklar.length) && <p className="ers-hint ers-section-empty">{meta?.zorunlu ? 'Zorunlu bölüm boş bırakılamaz. Kaydetmeden önce başlık dışında gövde metni ekleyin.' : 'Boş isteğe bağlı bölüm, başlığı ve varsa üretilen bileşenleriyle birlikte belgeden kaldırılır.'}</p>}
            {!editing.enabled && <ReportComponents components={sectionFreeComponents(draft.kompozisyon, section.kimlik)} captions={captions} partialRefs={partialRefs} report={draft.kompozisyon?.rapor} />}
            {after === 'sekil1' && <OpenTaskChart chart={draft.sunum.sekil1} number={captionNumberFor(draft.kompozisyon, captions, 'sekil_1', 1)} />}
            {after === 'tablo1' && <ProjectTable table={draft.sunum.tablo1} number={captionNumberFor(draft.kompozisyon, captions, 'tablo_1', 1)} />}
          </section>;
        })}
        {(draft.kayitlarDegisti || draft.kayitlarDegisti === null) && <p className="ers-source-note"><u>{reportRecordsChangedNote(draft.rapor.veriAni, draft.kayitlarDegisti)}</u></p>}
        <SourceNote text={savedApproval ? draft.sunum.kaynakNotu : draft.sunum.kaynakNotu.replace(draft.sunum.onayNotu, reportApprovalNote(false, 0, Boolean(draft.yapilandirma?.sunum.bilesenler), Boolean(draft.duzen && arranged.size)))} />
        <AppendixTable appendix={draft.sunum.ekler} />
        <p className="ers-paper-foot">Tarayıcı önizlemesidir; Word sayfalamasını birebir göstermez. Son belge onaydan sonra kurumsal şablonla üretilir.</p>
        </div>
      </article>
    </div>

    <aside ref={panelRef} id="ers-context-panel" className="ers-side ers-panel" aria-label="Bağlamsal panel"
      role={modalPanel ? 'dialog' : undefined} aria-modal={modalPanel || undefined} tabIndex={modalPanel ? -1 : undefined}>
      <PanelTabs label="Panel" prefix="ers-p" tabs={panelTabs} active={panelTab} onSelect={setPanelTab} activeRef={selectedTabRef}>
        <button type="button" ref={panelCloseRef} className="icon-btn ers-panel-close" onClick={closePanel} aria-label="Paneli kapat"><Icons.Close size={14} /></button>
      </PanelTabs>
      {panelTab === 'bolum' && <div role="tabpanel" id="ers-ppanel-bolum" aria-labelledby="ers-ptab-bolum" className="ers-side-body">
        <StudioSectionPanel draft={draft} doc={doc} sectionId={active} number={sectionNumbers.get(active) ?? ''} edited={isEdited(active)} readOnly={readOnly}
          reviewed={Boolean(isReviewed({ kimlik: active }))} componentsAvailable={editing.enabled}
          components={activeComponents.map(([, item]) => item.component)}
          onResynthesize={() => openRefine(active, { action: 'yeniden_sentezle' })}
          onComponents={() => {
            if (!openComponentPanel()) return;
            if (editing.previews.get(editing.selected)?.section !== active) {
              editing.setSelected(activeComponents.length === 1 ? activeComponents[0][0] : null);
            }
            panelRef.current?.querySelector('#ers-ptab-bilesen')?.focus();
          }}
          onConfigure={(event) => onConfigure?.(event)}
          onInspectSource={inspectSource} />
      </div>}
      {panelTab === 'kanit' && <div role="tabpanel" id="ers-ppanel-kanit" aria-labelledby="ers-ptab-kanit" className="ers-side-body">
        <EvidencePanel title={activeTitle} meta={sectionMeta.get(active)} evidenceById={evidenceById}
          issues={issuesBySection.get(active) ?? NO_ISSUES}
          allowedSources={draft.yapi?.bolumler?.find(({ kimlik }) => kimlik === active)?.kaynaklar}
          pending={pendingSections.has(active)} components={sectionFreeComponents(draft.kompozisyon, active)}
          words={richTextWordCount(doc.bolumler.find((section) => section.kimlik === active))}
          claims={draft.iddialar.filter((claim) => claim.bolum === active)}
          onFindQuote={findClaim} />
      </div>}
      {editing.enabled && (adding || panelTab === 'bilesen') && <div hidden={panelTab !== 'bilesen'} role="tabpanel" id="ers-ppanel-bilesen" aria-labelledby="ers-ptab-bilesen" className="ers-side-body">
        {editorNotice && panelNotice && <p className="ers-cp-reason" role="status">{editorNotice}</p>}
        {narrow && !adding && activeComponents.length > 0 && <div className="ers-chips" role="group" aria-label="Bölüm bileşenleri">
          {activeComponents.map(([id], index) => <button key={id} type="button" className="ers-chip"
            aria-pressed={editing.selected === id} onClick={() => editing.edit(id)}>{index + 1}. {editing.describe(id)}</button>)}
        </div>}
        <ComponentPanel key={adding?.operation ?? 'secim'} editing={editing} sections={doc.bolumler.map((section) => ({ kimlik: section.kimlik, baslik: sectionMeta.get(section.kimlik)?.baslik ?? section.kimlik }))}
          adding={adding} onAddingDone={finishInsert} evidenceById={evidenceById} />
      </div>}
      {panelTab === 'gecmis' && <div role="tabpanel" id="ers-ppanel-gecmis" aria-labelledby="ers-ptab-gecmis" className="ers-side-body">
        <HistoryPanel draft={draft} readOnly={readOnly} restoring={restoring} pending={historyPending} saveError={historySaveError} onRestore={onRestore} />
      </div>}
    </aside>
    {workshop && !focusMode && <StudioFootline items={[`${sectionNumbers.size} bölüm`, `${boundSources.length} ek kaynak`,
      issues.length > 0 && `${issues.filter((issue) => issue.durum === 'acik').length} açık işaret`, `Sürüm ${draft.surum}`]} />}

    {visible && !refine && !modalPanel && issues.length > 0 && <ClaimIssueHover scopeRef={paperRef} issues={issues} readOnly={readOnly || !onKeepIssue} saved={documentSaved}
      onKeep={(id, keep) => onKeepIssue?.(id, keep, draft.surum)} onEvidence={showIssueEvidence} controlRef={issueCardRef} idPrefix="ers-issue-card-duzenle" />}
    {visible && refine && !readOnly && <RefineDialog refine={refine} setRefine={setRefine} draft={draft} doc={doc} stale={refineStale}
      onRequest={requestRefine} onAccept={acceptRefine} onClose={closeRefine} />}
    {inspectingSource && <StudioSourceInspector sessionId={draft.kaynaklar.oturum} documentId={inspectingSource.kimlik}
      documentName={inspectingSource.ad} editable={false} restoreFocusRef={inspectorFallbackRef} onSession={onInspectedSession}
      onFailure={(result, missing) => missing ? onInspectedSession?.(null) : onSourceFailure?.(result)} onClose={() => setInspectingSource(null)} />}
  </div></StudioMeasureProvider>;
}

function ToolButton({ label, shortcut, active, disabled = false, onRun, children }) {
  return <button type="button" className={`ers-tool${active ? ' is-active' : ''}`} aria-pressed={active} aria-label={label} title={shortcut ? `${label} (${shortcut})` : label}
    disabled={disabled} onMouseDown={(event) => event.preventDefault()} onClick={onRun}>{children}</button>;
}

function BulletGlyph() {
  return <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true"><circle cx="3" cy="4" r="1.3" fill="currentColor" /><circle cx="3" cy="8" r="1.3" fill="currentColor" /><circle cx="3" cy="12" r="1.3" fill="currentColor" />
    <path d="M6 4h8M6 8h8M6 12h8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>;
}

function numbersFor(sections, meta) {
  return new Map(sections.filter((section) => section.bloklar.length || meta.get(section.kimlik)?.zorunlu)
    .map((section, index) => [section.kimlik, sectionNumber(index)]));
}

function NumberGlyph() {
  return <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true"><text x="0.5" y="5.5" fontSize="5" fill="currentColor" fontWeight="700">1</text><text x="0.5" y="9.5" fontSize="5" fill="currentColor" fontWeight="700">2</text>
    <text x="0.5" y="13.5" fontSize="5" fill="currentColor" fontWeight="700">3</text><path d="M6 4h8M6 8h8M6 12h8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>;
}

/** Tek bölüm düzenleyicisi: sunucudan yüklenen sürüm kendi geri alma geçmişiyle başlar. */
function SectionEditor({ section, documentEpoch, label, editable, flags = NO_ISSUES, onBlocks, onView, onExternalChange, canChange, onChangeLimit, canPaste, onPasteLimit, onActivate, onSelection,
  onToolbar = null, editing = null, layout = NO_ISSUES, partialRefs, report }) {
  const mountRef = useRef(null);
  const viewRef = useRef(null);
  const lastKey = useRef(richTextSectionKey(section));
  const lastEpoch = useRef(documentEpoch);
  const callbacks = useRef(null);
  callbacks.current = { section, onView, onBlocks, onExternalChange, canChange, onChangeLimit, canPaste, onPasteLimit, onActivate, onSelection, onToolbar, editable, layout, editing };
  const sectionId = section.kimlik;
  // 4I-E4A: her bileşenin editör içindeki kalıcı kökü (widget DOM'u yeniden kullanılır; içerik React portalıyla gelir).
  const hosts = useRef(new Map());
  const hostFor = (kimlik) => {
    let host = hosts.current.get(kimlik);
    if (!host) {
      host = document.createElement('div');
      host.className = 'ers-slot';
      host.contentEditable = 'false';
      hosts.current.set(kimlik, host);
    }
    return host;
  };
  if (typeof document !== 'undefined') for (const entry of layout) hostFor(entry.kimlik);
  const slotsEnabled = Boolean(editing?.enabled);

  useLayoutEffect(() => {
    const editorMount = callbacks.current;
    const view = createSectionEditor(mountRef.current, {
      blocks: editorMount.section.bloklar,
      label,
      editable: () => callbacks.current.editable,
      onDocChange: (current) => {
        const blocks = blocksFromDoc(current.state.doc);
        lastKey.current = richTextSectionKey({ ...callbacks.current.section, bloklar: blocks });
        callbacks.current.onBlocks(blocks, componentSlotPlacements(current));
      },
      componentSlots: slotsEnabled ? {
        initial: () => callbacks.current.layout,
        explicit: () => callbacks.current.editing.required.has(sectionId) ? null : callbacks.current.section.bilesenler ?? [],
        host: hostFor,
        onDrop: (kimlik, konum, cursor) => callbacks.current.editing?.place(kimlik, sectionId, konum, cursor)
      } : null,
      onSelection: (current) => callbacks.current.onSelection(current),
      onFocus: (current) => callbacks.current.onActivate(current),
      onToolbar: () => callbacks.current.onToolbar?.(),
      canChange: (current, placements) => callbacks.current.canChange(current, placements),
      onChangeLimit: () => callbacks.current.onChangeLimit(),
      canPaste: (current, placements) => callbacks.current.canPaste(current, placements),
      onPasteLimit: () => callbacks.current.onPasteLimit()
    });
    view.dom.id = `ers-editor-${sectionId}`;
    viewRef.current = view;
    editorMount.onView(view);
    return () => { editorMount.onView(null); view.destroy(); viewRef.current = null; };
  }, [sectionId, label, slotsEnabled]);

  // Düzen dışarıdan değiştiğinde (düğme, klavye, panel, sürükleme) editördeki yerler yeniden kurulur.
  useLayoutEffect(() => {
    const view = viewRef.current;
    if (!view || !slotsEnabled) return;
    const current = componentSlotPlacements(view);
    const same = current.length === layout.length && current.every((item, index) => item.kimlik === layout[index].kimlik && item.konum === layout[index].konum);
    if (!same) setComponentSlots(view, layout);
  }, [layout, slotsEnabled, section.bloklar]);

  useLayoutEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const key = richTextSectionKey(section);
    const sameEpoch = documentEpoch === lastEpoch.current;
    if (sameEpoch && (key === lastKey.current || key === richTextSectionKey({ ...section, bloklar: blocksFromDoc(view.state.doc) }))) return;
    lastEpoch.current = documentEpoch;
    lastKey.current = key;
    replaceEditorBlocks(view, section.bloklar, { fromServer: true });
    callbacks.current.onExternalChange();
  }, [section, documentEpoch]);

  useEffect(() => { viewRef.current?.setProps({ editable: () => editable }); }, [editable]);
  useLayoutEffect(() => { if (viewRef.current) setFlaggedBlocks(viewRef.current, flags); }, [flags, section, documentEpoch]);

  return <>
    <div className="ers-editor" ref={mountRef} />
    {slotsEnabled && <LayoutPortals layout={layout} hosts={hosts.current} editing={editing} captions={editing.captions} partialRefs={partialRefs} report={report} />}
  </>;
}

/** Öne çıkan tespit: kısa, tek satırlık düz metin (kurumsal vurgu notu biçimi). */
function HighlightEditor({ value, readOnly, onChange, onFocus, match, onUndo, flags }) {
  const primaryFlag = flags.find((flag) => flag.durum === 'acik') ?? flags[0];
  const flagState = primaryFlag?.durum;
  const ref = useRef(null);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const resize = () => {
      node.style.height = 'auto';
      node.style.height = node.scrollHeight + 'px';
    };
    resize();
    if (typeof ResizeObserver !== 'function') return;
    let width = node.getBoundingClientRect().width;
    const observer = new ResizeObserver(() => {
      const nextWidth = node.getBoundingClientRect().width;
      if (nextWidth !== width) { width = nextWidth; resize(); }
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [value]);
  return <div className={`ers-highlight${flagState ? ` has-claim-flag is-${flagState}` : ''}`}>
    <label className="ers-highlight-label" htmlFor="ers-highlight-input">Öne Çıkan Tespit{flagState === 'acik' ? ' · doğrulanamayan ifade' : ''}</label>
    <div className="ers-highlight-field" data-ers-sorun={flags.length ? flags.map((flag) => flag.kimlik).join(' ') : undefined}
      data-ers-sorun-hedef={primaryFlag?.kimlik}>
      {match?.highlight === value && value && <div className="ers-highlight-match" aria-hidden="true">
        {value.slice(0, match.from)}<mark>{value.slice(match.from, match.to)}</mark>{value.slice(match.to)}
      </div>}
      <textarea id="ers-highlight-input" ref={ref} className="ers-highlight-input" rows={1} readOnly={readOnly}
        value={value ?? ''} placeholder="Tek cümlelik en önemli tespit (isteğe bağlı)" aria-describedby={flagState ? 'ers-highlight-flag' : undefined}
        onChange={(event) => onChange(Array.from(sanitizeRichTextInput(event.target.value)).slice(0, RICH_TEXT_LIMITS.maxHighlightChars).join('') || null)}
        onFocus={onFocus}
        onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault(); }} />
    </div>
    {flagState && <span id="ers-highlight-flag" className="ers-visually-hidden">{flags.map((flag) => flag.metin).join(' ')}</span>}
    {onUndo && <button type="button" className="btn sm" onClick={onUndo}><Icons.Undo size={13} aria-hidden="true" /> Tespit değişikliğini geri al</button>}
  </div>;
}


function EvidencePanel({ title, meta, evidenceById, claims, issues, allowedSources, onFindQuote, pending, components, words }) {
  if (!meta) return <p className="ers-hint">Bir bölüme tıklayın; o bölümün kanıtları burada görünür.</p>;
  const retained = new Set(components.flatMap((block) => block.kaynaklar));
  // Zaman grafiğinin günlük değerleri grafiğin ekseninde ve imleç bilgisindedir; kanıt listesini uzatmaz.
  const items = meta.kanitlar.map((id) => evidenceById.get(id)).filter((item) => item && !isTrendMeasure(item.olcu) && (!pending || item.tur !== 'kaynak' || retained.has(item.kimlik)));
  const candidates = claimEvidenceCandidates(issues, items.map(({ kimlik }) => kimlik), evidenceById, allowedSources);
  const [min, max] = meta.sozcukAraligi ?? [0, 0];
  return <div className="ers-evidence">
    <div className="ers-evidence-head">
      <span className="ers-evidence-kicker">Etkin bölüm</span>
      <strong>{title}</strong>
      <span className={`ers-words${max && words > max ? ' is-over' : ''}`}>{words} sözcük{max ? ` · plan ${min}–${max}` : ''}</span>
    </div>
    {meta.aciklamalar.length > 0 && <section className="ers-evidence-block">
      <h5>Bu bölümde karşılanması gereken açıklamalar</h5>
      <ul className="ers-disclosures">{meta.aciklamalar.map((item) => <li key={item.kimlik}><Icons.Shield size={11} aria-hidden="true" /><ReviewDisclosure item={item} /></li>)}</ul>
    </section>}
    {!pending && claims.length > 0 && <section className="ers-evidence-block">
      <h5>Yazarın kanıt beyanları</h5>
      <p className="ers-hint">Yazarın beyanıdır; bağımsız doğrulama değildir. Alıntıya tıklayarak metinde bulun.</p>
      <ul className="ers-claims">{claims.map((claim, index) => <li key={index}>
        {claim.bulundu
          ? <button type="button" className="ers-claim" onClick={() => onFindQuote(claim)}><ClaimSummary claim={claim} /></button>
          : <div className="ers-claim is-static"><ClaimSummary claim={claim} /></div>}
      </li>)}</ul>
    </section>}
    <section className="ers-evidence-block">
      <h5>{items.some((item) => item.tur === 'kaynak') ? 'İlgili kanıt ve kaynaklar' : 'İlgili yetkili kanıt'} <span className="ers-count">{items.length}</span></h5>
      {!items.length && <p className="ers-hint">Bu bölüm için ayrılmış kanıt yok.</p>}
      <ul className="ers-evidence-list">{items.map((item) => <li key={item.kimlik}><EvidenceItem item={item} evidenceById={evidenceById} /></li>)}</ul>
    </section>
    {candidates.length > 0 && <section className="ers-evidence-block">
      <h5>İşaretli ifadeler için kanıt adayları <span className="ers-count">{candidates.length}</span></h5>
      <ul className="ers-evidence-list">{candidates.map((item) => <li key={item.kimlik}><EvidenceItem item={item} evidenceById={evidenceById} /></li>)}</ul>
    </section>}
    {pending && <p className="ers-hint"><Icons.Edit size={12} aria-hidden="true" /> Bu bölümde kaydedilmemiş yönetici düzenlemeleri var.</p>}
    {!pending && meta.duzenlendi && <p className="ers-hint"><Icons.Edit size={12} aria-hidden="true" /> Bu bölüm düzenlendi: yazarın bu bölüm için beyanları ve önceki inceleme düzenlenen metne taşınmaz.</p>}
  </div>;
}

const REASON_LABELS = Object.freeze({ olusturma: 'Model taslağı', elle: 'Elle düzenleme', geri_yukleme: 'Geri yükleme' });

function HistoryPanel({ draft, readOnly, restoring, pending, saveError, onRestore }) {
  const currentRef = useRef(null);
  const triggerRef = useRef(null);
  useLayoutEffect(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    if (!trigger.isConnected && document.activeElement === document.body) currentRef.current?.focus();
    if (!restoring) triggerRef.current = null;
  }, [draft.surum, restoring]);
  const revisions = [...(draft.revizyonlar ?? [])].reverse();
  return <div className="ers-history">
    <p className="ers-hint">Bu oturumdaki son {revisions.length} sürüm geçici olarak tutulur; kalıcı sürüm geçmişi yoktur.</p>
    {pending && !readOnly && <p className="ers-hint">{saveError
      ? 'Önce kaydedilemeyen düzenlemeyi düzeltin veya geri alın, ardından yeniden kaydedin.'
      : 'Bir sürümü geri yüklemeden önce düzenlemelerin kaydedilmesini bekleyin.'}</p>}
    <ol className="ers-history-list">{revisions.map((revision) => <li key={revision.surum}
      ref={revision.surum === draft.surum ? currentRef : null}
      tabIndex={revision.surum === draft.surum ? -1 : undefined} className={revision.surum === draft.surum ? 'is-current' : ''}>
      <span className="ers-history-ver">Sürüm {revision.surum}</span>
      <span className="ers-history-meta"><span>{REASON_LABELS[revision.neden] ?? revision.neden}</span> · <time dateTime={revision.an}>{formatApprovalTime(revision.an)}</time>
        {revision.bolumler.length ? <> · <span>{revision.bolumler.length} bölüm</span></> : null}</span>
      {revision.surum === draft.surum ? <span className="ers-badge is-reviewed">Güncel</span>
        : (!readOnly || restoring) && <button type="button" className="btn sm" disabled={pending} aria-disabled={restoring || undefined}
          aria-label={`Sürüm ${revision.surum} için geri yükleme`} onClick={(event) => {
            if (readOnly || pending || restoring) return;
            triggerRef.current = document.activeElement === event.currentTarget ? event.currentTarget : null;
            void onRestore(revision.surum);
          }}><Icons.Undo size={13} aria-hidden="true" /> Geri yükle</button>}
    </li>)}</ol>
  </div>;
}

/** Blok listesinin karşılaştırma metni: madde ve numaralar işaretle, bloklar boş satırla ayrılır. */
function blocksDiffText(blocks) {
  return blocks.map((block) => {
    const text = block.metin ?? block.parcalar.map(({ metin }) => metin).join('');
    return block.tur === 'paragraf' ? text : `• ${text}`;
  }).join('\n\n');
}

const BLOCK_KIND_LABELS = { paragraf: 'paragraf', madde: 'madde', numara: 'numaralı madde', alt_baslik: 'alt başlık' };

/** Blok listesinin içeriksiz yapı özeti: "2 paragraf", "1 paragraf · 3 madde". */
function blockShape(blocks) {
  const counts = new Map();
  for (const block of blocks) if (blockText(block)) counts.set(block.tur, (counts.get(block.tur) ?? 0) + 1);
  return [...counts].map(([kind, count]) => `${count} ${BLOCK_KIND_LABELS[kind] ?? kind}`).join(' · ') || 'boş';
}

/** Bloğun düz metni (biçim işaretleri olmadan); sözcük karşılaştırması yalnızca ifade farkını gösterir. */
const blockText = (block) => block.metin ?? block.parcalar.map(({ metin }) => metin).join('');

/**
 * Blok önerisinin yapısal karşılaştırması: mevcut ve önerilen bloklar gerçek paragraf ve listelerle yan yana (dar
 * ekranda alt alta) gösterilir. Sözcük düzeyindeki fark isteğe bağlı açılır ve liste işaretlerini içermez.
 */
function BlockComparison({ before, after }) {
  const panes = [['is-before', 'Mevcut metin', before], ['is-after', 'Bilgin önerisi', after]];
  return <div className="ers-block-compare">
    <p className="ers-block-shape"><span className="ers-visually-hidden">Yapı: </span><span>{blockShape(before)}</span>
      <Icons.ArrowRight size={13} aria-hidden="true" /><span className="ers-visually-hidden"> yerine </span><span>{blockShape(after)}</span></p>
    <div className="ers-block-panes">
      {panes.map(([tone, label, blocks]) => <section key={tone} className={`ers-block-pane ${tone}`} aria-label={label}>
        <h5 className="ers-block-pane-title">{label}</h5>
        <BlockPreview blocks={blocks} />
      </section>)}
    </div>
    <details className="ers-block-words">
      <summary tabIndex={0}>Sözcük düzeyindeki farkları göster</summary>
      <DiffView before={before.map(blockText).join('\n\n')} after={after.map(blockText).join('\n\n')} labelBefore="Mevcut metin" labelAfter="Bilgin önerisi" />
    </details>
  </div>;
}

/** Blokları salt okunur gösterir: ardışık madde ve numaralı öğeler tek listede toplanır. */
function BlockPreview({ blocks }) {
  const groups = [];
  for (const block of blocks) {
    const last = groups.at(-1);
    if ((block.tur === 'madde' || block.tur === 'numara') && last?.tur === block.tur) last.items.push(block);
    else groups.push({ tur: block.tur, items: [block] });
  }
  return <div className="ers-block-preview">
    {groups.map((group, index) => {
      if (group.tur === 'madde') return <ul key={index}>{group.items.map((block, item) => <li key={item}>{blockText(block)}</li>)}</ul>;
      if (group.tur === 'numara') return <ol key={index}>{group.items.map((block, item) => <li key={item}>{blockText(block)}</li>)}</ol>;
      if (group.tur === 'alt_baslik') return <p key={index} className="ers-block-subheading">{blockText(group.items[0])}</p>;
      return <p key={index}>{blockText(group.items[0])}</p>;
    })}
  </div>;
}

function blockScopeLabel(range) {
  if (!range) return 'Seçili bloklar';
  const visible = range.bloklar.filter(blockText);
  const lists = visible.filter((block) => block.tur !== 'paragraf').length;
  if (!lists) return visible.length > 1 ? `Seçili ${visible.length} paragraf` : range.secili ? 'Seçili paragraf' : 'İmlecin bulunduğu paragraf';
  return lists === visible.length ? (range.secili ? 'Seçili liste' : 'İmlecin bulunduğu liste') : `Seçili ${visible.length} blok`;
}

function blockProposalLayout(section, range, proposed) {
  const raw = [...section.bloklar.slice(0, range.ilk), ...proposed, ...section.bloklar.slice(range.son + 1)];
  return { raw, layout: layoutAfterBlockRangeReplace(section.bilesenler, range, proposed.length, raw) };
}

function proposalMovesComponents(section, range, proposal) {
  if (!proposal || !section.bilesenler?.length) return false;
  const proposed = proposal.map(({ tur, metin }) => ({ tur, parcalar: [{ metin }] }));
  const { raw, layout } = range ? blockProposalLayout(section, range, proposed)
    : { raw: proposed, layout: layoutAfterNarrativeReplace(section.bilesenler, proposed) };
  const blocks = compactRichTextBlocks(raw);
  if (!layout || richTextSectionKey({ ...section, bloklar: blocks }) === richTextSectionKey(section)) return false;
  // Blok sayısı değişse de aynı metnin aynı tarafında kalan bileşen taşınmış sayılmaz.
  return layout.some(({ konum }, i) => {
    const before = section.bilesenler[i].konum;
    if (!range) return before !== konum && (before !== section.bloklar.length || konum !== blocks.length);
    return section.bloklar.some((block, index) => {
      if (index >= range.ilk && index <= range.son) return false;
      const after = blocks.indexOf(block);
      return after >= 0 && (index < before) !== (after < konum);
    });
  });
}

function RefineDialog({ refine, setRefine, draft, doc, stale, onRequest, onAccept, onClose }) {
  const containerRef = useRef(null);
  const firstRef = useRef(null);
  const cancelRef = useRef(null);
  const comparisonRef = useRef(null);
  const requestRef = useRef(null);
  const returning = useRef(false);
  useModalFocusTrap({ containerRef, initialFocusRef: firstRef, onClose, priority: 500 });
  const section = doc.bolumler.find((item) => item.kimlik === refine.sectionId);
  const meta = draft.bolumler.find((item) => item.kimlik === refine.sectionId);
  const sectionText = richTextSectionText(section);
  const sectionFits = reportRefinementSectionFits(sectionText);
  const freeChars = useMemo(() => reportTransformFreeChars(doc), [doc]);
  const whole = useMemo(() => reportTransformTarget(section.bloklar, null, section.bilesenler, freeChars), [section.bloklar, section.bilesenler, freeChars]);
  const range = useMemo(() => refine.blocks && reportTransformTarget(section.bloklar, refine.blocks, section.bilesenler, freeChars), [section.bloklar, refine.blocks, section.bilesenler, freeChars]);
  const targetBlocks = refine.scope === 'blok' ? refine.blocks.bloklar : section.bloklar;
  const transform = isReportTransformAction(refine.action);
  const proposalBlocks = refine.proposal?.oneri.bloklar ?? null;
  const movesComponents = !stale && proposalMovesComponents(section, refine.scope === 'blok' ? refine.blocks : null, proposalBlocks);
  const before = refine.scope === 'secim' ? refine.selection?.text ?? ''
    : refine.scope === 'blok' ? blocksDiffText(refine.blocks?.bloklar ?? [])
      : proposalBlocks || transform ? blocksDiffText(section.bloklar) : sectionText;
  const after = refine.proposal ? (proposalBlocks ? blocksDiffText(proposalBlocks)
    : refine.scope === 'secim' ? refine.proposal.oneri.metin : refine.proposal.oneri.paragraflar.join('\n\n')) : '';
  const remaining = refine.proposal?.model?.kalanDuzeltme ?? draft.model.kalanDuzeltme;
  const loading = refine.status === 'loading';
  const request = normalizeUntrustedShortText(refine.request, REPORT_REFINEMENT_REQUEST_MAX_CHARS);
  const actionAllowed = (id, scope = refine.scope) => {
    if (!reportRefinementScopeAllowed(id, scope)) return false;
    if (!isReportTransformAction(id)) return scope !== 'bolum' || sectionFits;
    const target = scope === 'blok' ? range : whole;
    return Boolean(target && !target.problem(id));
  };
  const target = refine.scope === 'blok' ? range : whole;
  const problem = transform ? target.problem(refine.action) : null;
  const wholeDisabled = loading || (!sectionFits && !actionAllowed('duzyaziya', 'bolum'));
  const blockDisabled = loading || !actionAllowed('duzyaziya', 'blok');
  const canRequest = !loading && actionAllowed(refine.action)
    && (refine.action !== 'ozel' || (request.ok && request.value)) && remaining > 0;
  const chooseScope = (scope) => setRefine((state) => {
    const action = actionAllowed(state.action, scope) ? state.action
      : REPORT_REFINEMENT_ACTION_GROUPS.flatMap((group) => group.eylemler).find((id) => actionAllowed(id, scope));
    return { ...state, scope, action };
  });
  useLayoutEffect(() => {
    if (refine.proposal && document.activeElement === cancelRef.current) comparisonRef.current?.focus({ preventScroll: true });
    // Seçeneklere dönüşte odak, kaldırılan düğmeyle kaybolmasın diye öneri isteme düğmesine geçer.
    if (!refine.proposal && returning.current) {
      returning.current = false;
      (requestRef.current?.disabled ? cancelRef : requestRef).current?.focus({ preventScroll: true });
    }
  }, [refine.proposal]);
  // Öneri bırakılır, kapsam ve eylem korunur; model çağrılmaz. Yeni öneri ancak yöneticinin yeniden istemesiyle gelir.
  const backToOptions = () => {
    returning.current = true;
    setRefine((state) => ({ ...state, status: 'idle', proposal: null, key: undefined, applyError: null, error: null }));
  };
  return <div className="ers-modal-backdrop">
    <div ref={containerRef} className="ers-modal" role="dialog" aria-modal="true" aria-labelledby="ers-refine-title">
      <header className="ers-modal-head">
        <span className="ers-modal-icon" aria-hidden="true"><Icons.Wand size={16} /></span>
        <div><h3 id="ers-refine-title">Bilgin ile düzenle</h3><p>{meta?.baslik}</p></div>
        <button ref={firstRef} type="button" className="icon-btn" onClick={onClose} aria-label="Kapat"><Icons.Close size={15} /></button>
      </header>
      {!refine.proposal && <div className="ers-modal-body">
        <fieldset className="ers-group">
          <legend>Kapsam</legend>
          <div className="seg">
            <label className={`${refine.scope === 'bolum' ? ' is-active' : ''}${wholeDisabled ? ' is-disabled' : ''}`}><input type="radio" name="ers-refine-scope" checked={refine.scope === 'bolum'} onChange={() => chooseScope('bolum')} disabled={wholeDisabled} /><span><Icons.Notes size={13} aria-hidden="true" />Bölümün tamamı</span></label>
            <label className={`${refine.scope === 'blok' ? ' is-active' : ''}${blockDisabled ? ' is-disabled' : ''}`}><input type="radio" name="ers-refine-scope" checked={refine.scope === 'blok'} disabled={blockDisabled} onChange={() => chooseScope('blok')} /><span><Icons.Menu size={13} aria-hidden="true" />{blockScopeLabel(refine.blocks)}</span></label>
            <label className={`${refine.scope === 'secim' ? ' is-active' : ''}${!refine.selection || loading ? ' is-disabled' : ''}`}><input type="radio" name="ers-refine-scope" checked={refine.scope === 'secim'} disabled={!refine.selection || loading} onChange={() => chooseScope('secim')} /><span><Icons.Edit size={13} aria-hidden="true" />Seçili metin</span></label>
          </div>
          {!sectionFits && <p className="ers-hint">Bölüm metni düzeltme boyutu sınırını (32 KiB ileti) aşıyor. Tek paragraftan bir pasaj seçin.</p>}
          {!refine.selection && !refine.blocks && <p className="ers-hint">Pasajı ya da birkaç paragrafı düzenlemek için önce metinde seçim yapın; imleç bir paragraftaysa o paragraf da seçilebilir.</p>}
          {refine.scope === 'secim' && refine.selection && <blockquote className="ers-ev-note">{refine.selection.text}</blockquote>}
          {refine.scope === 'blok' && refine.blocks && <blockquote tabIndex={0} className="ers-ev-note ers-refine-blocks">{blocksDiffText(refine.blocks.bloklar)}</blockquote>}
        </fieldset>
        {REPORT_REFINEMENT_ACTION_GROUPS.map((group) => <fieldset key={group.etiket} className="ers-group ers-refine-group">
          <legend>{group.etiket}</legend>
          <div className="ers-action-grid">
            {group.eylemler.map((id) => {
              const allowed = actionAllowed(id);
              const [icon, tone] = REFINE_ACTION_ICONS[id];
              const ActionIcon = Icons[icon];
              const reason = !allowed && isReportTransformAction(id) && reportRefinementScopeAllowed(id, refine.scope) ? target?.problem(id) : undefined;
              return <label key={id} title={reason} className={`ers-action${refine.action === id ? ' is-active' : ''}${allowed ? '' : ' is-disabled'}`}>
                <input type="radio" name="ers-refine-action" aria-label={reason ? `${REPORT_REFINEMENT_ACTIONS[id].etiket} — ${reason}` : undefined} checked={refine.action === id} disabled={loading || !allowed} onChange={() => setRefine((state) => ({ ...state, action: id }))} />
                <span><ActionIcon size={15} className={`tone-${tone}`} aria-hidden="true" />{REPORT_REFINEMENT_ACTIONS[id].etiket}</span>
              </label>;
            })}
          </div>
        </fieldset>)}
        {refine.scope === 'secim' && <p className="ers-hint">Dönüşümler ve içerik zenginleştirme paragraf ya da bölüm düzeyinde çalışır; seçili pasaj için ifade ve vurgu eylemlerini kullanın.</p>}
        {problem && <p className="ers-hint" role="status">{problem}</p>}
        {refine.scope !== 'blok' && range?.problem('duzyaziya') && <p className="ers-hint">{range.problem('duzyaziya')}</p>}
        {refine.action === 'yeniden_sentezle' && <p className="ers-hint">Bölüm; rehberi, amacı, yetkili kanıtı ve varsa bu bölüme izin verilen ek kaynaklarla baştan yazılır. Diğer bölümler değişmez.</p>}
        {refine.action === 'ayrintilandir' && <p className="ers-hint">Yalnızca bu bölümün kanıtında ve izin verilen ek kaynaklarında bulunan ayrıntılar eklenebilir; yeni sayı uydurulmaz.</p>}
        {refine.action === 'ozel' && <label className="ers-field">
          <span className="ers-field-head"><span className="ers-field-label">İsteğiniz</span><span className="ers-field-hint">{Array.from(refine.request).length}/{REPORT_REFINEMENT_REQUEST_MAX_CHARS}</span></span>
          <textarea className="ers-textarea" rows={2} value={refine.request} disabled={loading}
            onChange={(event) => setRefine((state) => ({ ...state, request: limitStudioText(sanitizeRichTextInput(event.target.value), REPORT_REFINEMENT_REQUEST_MAX_CHARS) }))}
            placeholder="Örn. İkinci paragrafı yönetim kararı gerektiren konuya odakla." />
          {!request.ok && <small className="ers-field-error">İstekte geçersiz karakter var. Metni denetleyip yeniden deneyin.</small>}
          <small className="ers-hint">Yalnızca üslup ve vurgu için uygulanır; yeni olgu ekletemez.</small>
        </label>}
        {refine.status === 'error' && <p className="ers-field-error" role="alert"><Icons.Alert size={13} aria-hidden="true" /> <strong>{refine.error.title}.</strong> {refine.error.text}</p>}
        {loading && <p className="ers-refine-loading" role="status"><span className="ers-save-spinner" aria-hidden="true" /> Bilgin öneri hazırlıyor…</p>}
      </div>}
      {refine.proposal && <div className="ers-modal-body">
        <h4 ref={comparisonRef} tabIndex={-1}>Öneriyi karşılaştır</h4>
        {proposalBlocks
          ? <BlockComparison before={refine.scope === 'blok' ? refine.blocks?.bloklar ?? [] : section.bloklar} after={proposalBlocks} />
          : <DiffView before={before} after={after} labelBefore="Mevcut metin" labelAfter="Bilgin önerisi" />}
        <p className="ers-hint">Öneri yalnızca bu bölümün yetkili kanıtıyla{proposalBlocks && ['ayrintilandir', 'yeniden_sentezle'].includes(refine.proposal.eylem) ? ' ve varsa bu bölüme gönderilen ek kaynaklarla' : ''} hazırlandı ve bağımsız olgu doğrulaması değildir. {refine.scope === 'blok' ? 'Kabul ederseniz yalnızca seçili bloklar önerideki paragraf ve maddelerle değişir.' : refine.scope === 'bolum' ? (proposalBlocks ? 'Kabul ederseniz bölüm metni önerideki paragraf ve maddelerle değişir.' : 'Kabul ederseniz bölümdeki biçimler düz paragraflara dönüşür.') : ''} Kabul edilen metin yönetici düzenlemesi sayılır ve bölüm yeniden incelenmelidir.</p>
        {movesComponents && <p className="ers-hint">Kabul ederseniz bölümdeki bazı bileşenlerin konumu değişecek. Yeni yerleşimi gözden geçirin.</p>}
        {proposalBlocks && targetBlocks.some((block) => block.parcalar.some((run) => RICH_TEXT_MARKS.some((mark) => run[mark]))) &&
          <p className="ers-hint">Kabul ederseniz değiştirilen metindeki kalın, italik ve altı çizili biçimler kaldırılır.</p>}
        {refine.scope !== 'secim' && targetBlocks.some((block) => block.tur === 'numara') &&
          <p className="ers-hint">Kabul ederseniz değiştirilen metindeki liste numaraları kaldırılır.</p>}
        {refine.applyError && <p className="ers-field-error" role="alert">{refine.applyError}</p>}
        {stale && <p className="ers-field-error" role="alert"><Icons.Alert size={13} aria-hidden="true" /> Bölüm öneri istendikten sonra değişti; yeni düzenlemeniz korunsun diye öneri uygulanamaz.</p>}
      </div>}
      <footer className="ers-modal-foot">
        <span className="ers-modal-note">{refine.proposal ? 'Bir model çağrısı yapıldı.' : `Tek model çağrısı yapılır · kalan hak ${remaining}`}</span>
        <button ref={cancelRef} type="button" className="btn" onClick={onClose}><Icons.Close size={14} aria-hidden="true" /> {refine.proposal ? 'Reddet' : loading ? 'İptal et' : 'Vazgeç'}</button>
        {refine.proposal && <button type="button" className="btn ghost" onClick={backToOptions}><Icons.ArrowLeft size={14} aria-hidden="true" /> Seçeneklere dön</button>}
        {refine.proposal
          ? <button type="button" className="btn primary" onClick={onAccept} disabled={stale || Boolean(refine.applyError)}><Icons.Check size={14} aria-hidden="true" /> Öneriyi uygula</button>
          : <button ref={requestRef} type="button" className="btn primary" onClick={(event) => {
            if (document.activeElement === event.currentTarget) cancelRef.current?.focus({ preventScroll: true });
            void onRequest();
          }} disabled={!canRequest}><Icons.Sparkles size={14} aria-hidden="true" /> Öneri iste</button>}
      </footer>
    </div>
  </div>;
}
