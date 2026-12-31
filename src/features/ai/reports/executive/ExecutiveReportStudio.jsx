'use client';
import '../../../../app/styles/executive-report.css';
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Icons } from '../../../../components/icons';
import { applyStudioPreset, defaultStudioConfig, reportApprovalNote, STUDIO_PRESETS, studioPresetKeepsClosedSections } from '../../../../domain/ai/report/reportStudioConfig.js';
import { sectionPresentationConflicts } from '../../../../domain/ai/report/reportComponentComposition.js';
import { REPORT_CUSTOM_SECTION_ID } from '../../../../domain/ai/report/reportStructure.js';
import { REPORT_SOURCE_NOTE_ID } from '../../../../domain/ai/report/reportSources.js';
import { RichTextError, hasRichTextBody, validateRichTextDocument } from '../../../../domain/ai/report/reportRichText.js';
import { appZoom } from '../../../../lib/zoom.js';
import { useReportScopeKey } from '../../../../state/hooks/index.js';
import { useAppState } from '../../../../state/AppStateProvider';
import {
  approveStudioDraft,
  discardStudioDraft,
  downloadStudioDocument,
  listStudioDrafts,
  loadStudioDraft,
  loadStudioOptions,
  readReportSourceSession,
  saveStudioDraft,
  streamStudioGeneration
} from './studioClient.js';
import {
  completedStages,
  draftStatus,
  EMPTY_STUDIO_SOURCES,
  findStudioScrollContainer,
  formatRemaining,
  preflightStudioConfig,
  recordGenerationStage,
  reconcileStudioComponents,
  sameStudioConfig,
  setStudioComponents,
  stageAvailability,
  startingStudioModel,
  studioErrorTitle,
  studioSourceNoteError,
  studioBoundScopeChanged,
  studioSourceSummaries,
  studioSessionSelection,
  olderStudioSession,
  studioSourceRequest,
  studioSourcesDiffer
} from './studioModel.js';
import { dropSourceMappings, renameStructureSection, setStructureApproach, setStructureMode, staleSourceMappings, structureInput, structureSections, structureSourceAvailability, withSourceMapping } from './studioStructureModel.js';
import { StageActionSlot, StudioStepper } from './StudioFrame.jsx';
import { REPORT_TYPE_COVER_LABELS } from './StudioVisuals.jsx';
import { StudioDraft } from './StudioDraft.jsx';
import { studioReportPlan } from './studioPlan.js';
import { resolveStudioProgressLayout, resolveStudioView } from '../../../reports/studioViews.js';
import { useStudioRoom } from './useStudioRoom.js';
import { StudioConfigure } from './StudioConfigure.jsx';
import { StudioGenerating } from './StudioGenerating.jsx';
import { StudioReview } from './StudioReview.jsx';
import { StudioDownload } from './StudioDownload.jsx';
import StudioLazyPanel from '../../../reports/StudioLazyPanel.jsx';

// ProseMirror düzenleyicisi yalnızca Düzenle aşamasına girildiğinde yüklenir (Raporlar ve diğer sayfalar etkilenmez).
const loadStudioWorkspace = () => import('./StudioWorkspace.jsx');

/**
 * Bilgin Aşama 4I-D — Yönetici Rapor Stüdyosu.
 *
 * Akış: Yapılandır → Oluştur → Düzenle → İncele ve Onayla → İndir. Kanıt, yetki, sayılar, tablolar, grafik ve belge
 * yapısı sunucunundur; anlatıyı model yazar; düzenleme, inceleme ve onay yöneticinindir. Taslağın korunan içeriği
 * yalnızca bellekte tutulur; taslak kimliği de tarayıcı deposuna yazılmaz. Yenilemede taslak sunucuda güncel
 * yetkiyle yeniden doğrulanarak açılır. Onay, yetki ve indirme kararları her zaman sunucudadır.
 */

function missingNarrative(document, draft) {
  return draft?.bolumler.find((item) => item.zorunlu && document.bolumler.some((section) =>
    section.kimlik === item.kimlik && !hasRichTextBody(section)));
}

const HELD = Symbol('Yerel anlatı eksik');
const SAVE_DEBOUNCE_MS = 1200;
const TICK_MS = 15000;
const EXPIRY_WARNING_MS = 10 * 60 * 1000;
const SOURCE_DRAFT_UNAVAILABLE = 'Rapora eklenen kaynaklar değişti, kaldırıldı ya da süreleri doldu. Yeniden oluşturmadan önce sayfa veya hücre kapsamını denetleyin.';

// Açık taslağın kimliği yalnızca sekme belleğinde tutulur (uygulama içi gezinmede kaybolmaz); tarayıcı deposuna
// yazılmaz. Sayfa yenilendiğinde kullanıcının kendi etkin taslağı sunucudan, içeriksiz üstveriyle bulunur.
let rememberedDraft = null;
let rememberedGeneration = null;
let navigationSave = null;
let rememberedSource = null;
let rememberedPlacement = null;
let interruptedSourceUpload = null;
const consentWithdrawals = new Map();
const EMPTY_SAVE_STATE = { pending: false, saving: false, error: null, conflictVersion: null };

function clearNavigationSave(record) {
  if (!record || navigationSave !== record) return;
  clearTimeout(record.timer);
  navigationSave = null;
}

function matchesSavedDocument(local, saved) {
  try {
    const canonical = validateRichTextDocument(local, { sectionIds: saved.bolumler.map(({ kimlik }) => kimlik) });
    return JSON.stringify(canonical) === JSON.stringify(saved);
  } catch (error) {
    if (error instanceof RichTextError) return false;
    throw error;
  }
}

function confirmsSave(attempt, draft) {
  return attempt && (draft.surum === attempt.version || draft.surum === attempt.version + 1)
    && matchesSavedDocument(attempt.body, draft.belge);
}

function takeNavigationRecovery(owner, draft) {
  const record = navigationSave;
  if (!record?.recovery || record.owner !== owner || record.id !== draft.kimlik || record.expiresAt <= performance.now()) return null;
  clearNavigationSave(record);
  const recovery = record.recovery;
  if (matchesSavedDocument(recovery.document, draft.belge)) return null;
  return confirmsSave(recovery.unconfirmed, draft) ? { ...recovery, version: draft.surum, unconfirmed: null } : recovery;
}

function consentNotice(result) {
  return result.ok
    ? { ton: 'bilgi', baslik: 'Rıza geri çekildi', metin: 'Notlarla hazırlanmış taslak artık sunucuda bulunmuyor. Yeni rapor notlar olmadan oluşturulacak.' }
    : { ton: 'hata', baslik: 'Rıza geri çekme işlemi doğrulanamadı', metin: result.message };
}

/** Sunucunun durum yanıtını ve varsa aynı sürümün kompozisyonunu taslak görünümüne işler. */
function snapshotState(draft, status) {
  if (draft.kayitlarDegisti || status.kayitlarDegisti === undefined) return draft.kayitlarDegisti;
  return status.kayitlarDegisti;
}

function mergeStatus(draft, status) {
  if (!draft || !status || status.surum < draft.surum
    || (status.surum === draft.surum && status.incelemeSurumu < draft.incelemeSurumu)) return draft;
  const byId = new Map(status.bolumler.map((section) => [section.kimlik, section]));
  const duzen = status.duzen ?? (draft.duzen && status.kimlikler
    ? { ...draft.duzen, kimlikler: status.kimlikler, duzenlendi: status.yerlesimDegisti } : draft.duzen);
  const onayNotu = reportApprovalNote(status.durum === 'onaylandi', status.bolumler.filter((section) => section.duzenlendi).length, Boolean(draft.yapilandirma?.sunum.bilesenler), duzen?.duzenlendi);
  const previousOrderNote = draft.sunum.yapiDuzeniNotu;
  const orderNote = status.yapiDuzeniNotu ?? status.sunum?.yapiDuzeniNotu ?? previousOrderNote;
  let kaynakNotu = status.sunum?.kaynakNotu ?? draft.sunum.kaynakNotu.replace(draft.sunum.onayNotu, onayNotu);
  if (!status.sunum && orderNote !== previousOrderNote) {
    kaynakNotu = previousOrderNote
      ? kaynakNotu.replace(` ${previousOrderNote}`, orderNote ? ` ${orderNote}` : '')
      : orderNote ? `${kaynakNotu} ${orderNote}` : kaynakNotu;
  }
  const issueStatuses = new Map(status.sorunluIddialar?.map((issue) => [issue.kimlik, issue]));
  const issues = draft.sorunluIddialar?.map((issue) => {
    const update = issueStatuses.get(issue.kimlik);
    if (!update) return issue;
    const { korunmaAni, ...details } = issue;
    return { ...details, durum: update.durum, ...(update.korunmaAni ? { korunmaAni: update.korunmaAni } : {}) };
  });
  return {
    ...draft,
    ...(duzen ? { duzen } : {}),
    surum: status.surum,
    incelemeSurumu: status.incelemeSurumu ?? draft.incelemeSurumu,
    durum: status.durum,
    onay: status.onay,
    kayitlarDegisti: snapshotState(draft, status),
    sunum: { ...draft.sunum, onayNotu, kaynakNotu, ...(orderNote === undefined ? {} : { yapiDuzeniNotu: orderNote }) },
    revizyonlar: status.revizyonlar ?? draft.revizyonlar,
    kompozisyon: status.kompozisyon ?? draft.kompozisyon,
    ...(issues ? { sorunluIddialar: issues } : {}),
    ...(status.kalanMs == null ? {} : { kalanMs: status.kalanMs, kalanOlcumAni: performance.now() }),
    bolumler: status.bolumler.map((section) => ({ ...draft.bolumler.find((item) => item.kimlik === section.kimlik), ...section })),
    // Düzenlenen bölümün yazar beyanları düzenlenen metne taşınmaz (sunucu görünümüyle aynı kural).
    iddialar: draft.ozgunIddialar.filter((claim) => !byId.get(claim.bolum)?.duzenlendi),
    model: status.cagrilar && status.cagrilar.kalanDuzeltme < draft.model.kalanDuzeltme
      ? { ...draft.model, ...status.cagrilar } : draft.model
  };
}

function hasIssueDecision(draft, issueId, keep) {
  return draft?.sorunluIddialar?.some(({ kimlik, durum }) => kimlik === issueId && durum === (keep ? 'korundu' : 'acik'));
}

function isUncertainWrite({ code }) {
  return ['NETWORK', 'REQUEST_TIMEOUT', 'REQUEST_FAILED', 'INVALID_RESPONSE'].includes(code);
}

function invalidFromFailure(failure) {
  if (failure.code === 'STUDIO_DRAFT_EXPIRED') return { kind: 'expired', message: failure.message, purge: true };
  if (failure.code === 'STUDIO_DRAFT_NOT_FOUND') return { kind: 'missing', message: failure.message, purge: true };
  if (failure.code === 'STUDIO_DRAFT_INVALIDATED') {
    return { kind: failure.details?.neden === 'kaynak' ? 'source' : 'authorization', message: failure.message, purge: true };
  }
  if (['AUTHORIZATION_CHANGED', 'UNAUTHORIZED', 'SESSION_REQUIRED'].includes(failure.code)) return { kind: 'authorization', message: failure.message, purge: true };
  return null;
}

function generationSourceFailure(result) {
  if (result.code === 'SOURCES_DISABLED') return 'kapali';
  if (['SOURCE_SESSION_EXPIRED', 'SOURCE_SESSION_NOT_FOUND'].includes(result.code)) return 'oturum_yok';
  if (['SOURCE_SELECTION_CHANGED', 'SOURCE_MAPPING_UNKNOWN'].includes(result.code)
    || (result.code === 'STUDIO_DRAFT_INVALIDATED' && result.details?.neden === 'kaynak')
    || (result.code === 'STUDIO_GENERATION_SCOPE_CHANGED' && result.details?.neden === 'kaynak')) return 'degisti';
  return null;
}

function sourceSelection(session) {
  return { oturum: session.oturum, belgeKimlikleri: session.belgeler.map(({ kimlik }) => kimlik),
    belgeOzetleri: studioSourceSummaries(session.belgeler) };
}

// Sunucudan gelen bağ aynı belgenin daha yeni sürümünü taşıyorsa eski kart özeti onu geçersiz kılamaz.
function currentSourceSummary(bound, selected) {
  if (!bound?.oturum || bound.oturum !== selected.oturum || !selected.belgeOzetleri) return selected;
  let changed = false;
  const belgeOzetleri = selected.belgeOzetleri.map((item) => {
    const document = bound.belgeler.find(({ kimlik }) => kimlik === item.kimlik);
    if (!document || (document.kapsamSurumu ?? 0) <= (item.kapsamSurumu ?? 0)) return item;
    changed = true;
    return { ...item, kapsamSurumu: document.kapsamSurumu, kapsamAnahtari: document.kapsamAnahtari };
  });
  return changed ? { ...selected, belgeOzetleri } : selected;
}

function boundSourceChanged(bound, selected) {
  return bound?.oturum && selected.oturum === bound.oturum
    && (bound.belgeler.some(({ kimlik }) => !selected.belgeKimlikleri?.includes(kimlik))
      || studioBoundScopeChanged(bound.belgeler, selected.belgeOzetleri));
}

function placementScopeKey(scope) {
  return JSON.stringify([scope?.tur, [...(scope?.kimlikler ?? [])].sort()]);
}

function samePlacementScope(left, right) {
  return placementScopeKey(left) === placementScopeKey(right);
}

function placementDecisionKey(scope, source, session) {
  return JSON.stringify([placementScopeKey(scope), source, session ?? null]);
}

function placementMappingKey({ kaynak, karar, bolumler }) {
  return JSON.stringify([kaynak, karar, [...(bolumler ?? [])].sort()]);
}

function placementCustomTargets(config, mappings) {
  const targets = new Set(mappings.flatMap(({ bolumler }) => bolumler ?? []).filter((id) => REPORT_CUSTOM_SECTION_ID.test(id)));
  return structureSections(config).filter(({ kimlik }) => targets.has(kimlik))
    .map(({ kimlik, baslik, rol, amac }) => JSON.stringify([kimlik, baslik, rol, amac])).sort();
}

function placementConfirmationKey(config, session, draftId) {
  const mappings = structureInput(config).kaynak_esleme ?? [];
  const custom = placementCustomTargets(config, mappings);
  return JSON.stringify([placementScopeKey(config.istek.kapsam), session, mappings.map(placementMappingKey).sort(), custom.length ? draftId : null, custom]);
}

function localSourcePlacement(config, decisions, source, session, draftId) {
  const decision = decisions.get(placementDecisionKey(config.istek.kapsam, source, source === REPORT_SOURCE_NOTE_ID ? null : session));
  if (!decision?.mapping) return [];
  const targets = placementCustomTargets(config, [decision.mapping]);
  const available = new Set(structureSections(config).map(({ kimlik }) => kimlik));
  const stale = decision.mapping.bolumler?.some((id) => !available.has(id) || config.yazim.kapali_bolumler.includes(id))
    || (targets.length > 0 && (decision.draftId !== draftId || JSON.stringify(decision.targets) !== JSON.stringify(targets)));
  return [stale ? { ...decision.mapping, bolumler: [] } : decision.mapping];
}

function draftPlacementSession(draft) {
  return draft?.yerlesimOturumu ?? draft?.kaynaklar?.oturum ?? null;
}

/**
 * Kayıtlı taslağın kapsamındaki yerleşim kararlarını kaynak bazında geri getirir. Bu kapsamda açıkça verilmiş karar
 * (Otomatik dahil) korunur. Belge kararları yalnızca taslağın kaynak oturumu seçiliyken, ek bilgi (Y0) kararı ise
 * belge oturumundan bağımsız olarak geri gelir.
 */
function savedSourcePlacements(config, draft, session, decisions, edits) {
  if (!draft) return [];
  const documents = Boolean(session) && session === draftPlacementSession(draft);
  const current = new Set(structureSections(config).map(({ kimlik }) => kimlik));
  const closed = new Set(config.yazim.kapali_bolumler);
  return (structureInput(draft.yapilandirma).kaynak_esleme ?? []).filter(({ kaynak }) => (kaynak === REPORT_SOURCE_NOTE_ID || documents)
    && !decisions.has(placementDecisionKey(config.istek.kapsam, kaynak, kaynak === REPORT_SOURCE_NOTE_ID ? null : session)))
    .map((entry) => entry.bolumler?.some((id) => closed.has(id) || !current.has(id) || edits.newCustom?.has(id))
      ? { ...entry, bolumler: [] } : entry);
}

const CONFIG_GROUPS = ['istek', 'yazim', 'sunum', 'kunye'];

function applyConfigChanges(config, changes) {
  return Object.fromEntries([...Object.entries(config), ...CONFIG_GROUPS.map((key) => {
    const group = { ...config[key] };
    for (const [field, value] of changes.get(key) ?? []) {
      if (value === undefined) delete group[field];
      else group[field] = value;
    }
    return [key, group];
  })]);
}

function rememberPlacement(owner, config, session, decided, structureEdits, changes, scopePending, draftId) {
  const confirmed = rememberedPlacement?.owner === owner ? rememberedPlacement.confirmed : null;
  rememberedPlacement = { owner, session, decided, structureEdits, changes, scopePending, scope: config.istek.kapsam,
    yapi: config.yapi, closed: config.yazim.kapali_bolumler, draftId, confirmed };
}

const NO_RUN = () => {};

/**
 * `active`: sayfa görünür. Üretim sürerken sayfadan çıkılırsa Stüdyo bağlı kalır ve durumu `onRunChange` ile
 * (`running`, `ready`, `failed`) bildirir; sonuç görüldüğünde bildirim `null` olur. `studioView`: düzen tercihi
 * (`belge` ya da `atolye`); dar ekranda her zaman Belge kullanılır. `progressLayout` hazırlanma, `reviewLayout` inceleme
 * ekranının düzenidir (bkz. `features/reports/studioViews.js`).
 */
export default function ExecutiveReportStudio({ active = true, onRunChange = NO_RUN, onRetainChange = NO_RUN, studioView, progressLayout, reviewLayout, onOutlook = null }) {
  const { session, currentUser } = useAppState();
  const scope = useReportScopeKey();
  // Rızayı geri çekme işlemi kullanıcıya, yerel taslak ve seçenekler yetki kapsamına aittir.
  const account = String(session?.dataMode ?? '').toLowerCase() === 'actual' && currentUser?.id != null
    ? String(currentUser.id) : null;
  const owner = account === null ? null : JSON.stringify([account, scope]);
  const ownerRef = useRef(owner);
  ownerRef.current = owner;
  return <StudioSession key={owner ?? 'demo'} owner={owner} account={account} ownerRef={ownerRef} active={active} onRunChange={onRunChange} onRetainChange={onRetainChange} studioView={studioView}
    progressLayout={resolveStudioProgressLayout(progressLayout)} reviewLayout={reviewLayout} onOutlook={onOutlook} />;
}

function StudioSession({ owner, account, ownerRef, active, onRunChange, onRetainChange, studioView, progressLayout, reviewLayout, onOutlook }) {
  const rootRef = useRef(null);
  const [room, measureRoom] = useStudioRoom(rootRef);
  const outlineOverlay = room.includes('anahat-ustte');
  // Atölye'nin dört bölmesi yalnızca anahat da belgenin yanına sığdığında açılır; aksi hâlde Belge düzeni kullanılır.
  const workshop = !outlineOverlay && resolveStudioView(studioView) === 'atolye';
  const [actionSlot, setActionSlot] = useState(null);
  // Yapılandır panelinde açık sekme ve belgeden seçilen hedef; aşama değişse de sekme korunur.
  const [configurePanel, setConfigurePanel] = useState(null);
  const openConfigurePanel = useCallback((tab, target = 'baslik') => setConfigurePanel({ tab, target }), []);
  // Yeni üretilen taslak belgeye bir kez yerleşerek gelir; aşamadan çıkılınca işaret kalkar.
  const [arrivedDraft, setArrivedDraft] = useState(null);
  const actualMode = owner !== null;
  const [options, setOptions] = useState({ loading: true, data: null, error: null });
  const [optionsAttempt, setOptionsAttempt] = useState(0);
  const structureHeadingsRef = useRef(null);
  const [resumeAttempt, setResumeAttempt] = useState(null);
  const [resumeFailure, setResumeFailure] = useState(null);
  const newReportFocus = useRef(false);
  const generateButton = useRef(null);
  const configurePanelRef = useRef(null);
  useEffect(() => {
    if (resumeFailure || !newReportFocus.current) return;
    newReportFocus.current = false;
    const button = generateButton.current;
    (button?.disabled ? configurePanelRef.current : button)?.focus();
  }, [resumeFailure]);
  const resumeFailed = useRef(false);
  const [resumePending, setResumePending] = useState(true);
  const resumePendingRef = useRef(true);
  const [{ config, session: placementSession }, setConfiguration] = useState(() => {
    // 4I-E3B/C: yeni raporlarda akıllı bileşen önerisi açık başlar; yönetici Sunum kartından kapatabilir.
    const defaults = setStudioComponents(defaultStudioConfig(), true);
    const pending = rememberedPlacement?.owner === owner ? rememberedPlacement : null;
    const restored = pending ? applyConfigChanges(defaults, pending.changes) : defaults;
    return { session: pending?.session ?? null, config: pending
      ? { ...restored, istek: { ...restored.istek, kapsam: pending.scope }, yapi: pending.yapi,
        yazim: { ...restored.yazim, kapali_bolumler: pending.closed } }
      : defaults };
  });
  const configurationRef = useRef({ config, session: placementSession });
  const [stage, setStage] = useState('yapilandir');
  const [draft, setDraft] = useState(null);
  const [doc, setDoc] = useState(null);
  const [invalid, setInvalid] = useState(null);
  const [notice, setNotice] = useState(() => rememberedGeneration?.owner === owner && rememberedGeneration.expiresAt > performance.now()
    ? { ton: 'bilgi', baslik: 'Önceki üretimin sonucu bekleniyor', metin: 'Önceki üretimde sunucunun kabul ettiği taslağı denetleyebilirsiniz.',
      draftId: rememberedGeneration.id } : null);
  const [generation, setGeneration] = useState(null);
  const [preparing, setPreparing] = useState(false);
  const [runOutcome, setRunOutcome] = useState(null);
  const [downloading, setDownloading] = useState(false);
  // Uygulama içi gezinmede yalnızca kaynak oturumu kimliği bellekte tutulur.
  const [sources, setSources] = useState(() => rememberedSource?.owner === owner
    ? { ...EMPTY_STUDIO_SOURCES, oturum: rememberedSource.oturum } : EMPTY_STUDIO_SOURCES);
  const [showInterruptedUpload, setShowInterruptedUpload] = useState(() => owner !== null && interruptedSourceUpload === owner);
  const sourcesRef = useRef(sources);
  const sourcesOpen = useRef(false);
  sourcesOpen.current = options.data?.kaynaklar?.durum === 'acik';
  const submittedSourceNote = useRef(null);
  const acceptedSourceNote = useRef(null);
  const sourceSelectionEpoch = useRef(0);
  const resumeSourceCheck = useRef(null);
  const [saveState, renderSaveState] = useState(EMPTY_SAVE_STATE);
  const [clock, setClock] = useState(() => ({ wall: Date.now(), elapsed: performance.now() }));
  const now = clock.wall;
  const generationRef = useRef(null);
  const preparingGeneration = useRef(false);
  const leftDuringPreparation = useRef(false);
  const saveTimer = useRef(null);
  const saveStateRef = useRef(EMPTY_SAVE_STATE);
  const saveChain = useRef(Promise.resolve());
  const [reviewPending, setReviewPending] = useState(false);
  const reviewChain = useRef(Promise.resolve());
  const pendingIssueDecisions = useRef(new Set());
  const restoreRef = useRef(false);
  const [restoring, setRestoring] = useState(false);
  const docRef = useRef(null);
  const savedDocRef = useRef(null);
  const uncertainSave = useRef(null);
  const configEdited = useRef(rememberedPlacement?.owner === owner);
  const configChanges = useRef(rememberedPlacement?.owner === owner ? rememberedPlacement.changes : new Map());
  const structureEdits = useRef((rememberedPlacement?.owner === owner && rememberedPlacement.structureEdits) || {});
  const [placementScopePending, setPlacementScopePending] = useState(() => Boolean(rememberedPlacement?.owner === owner && rememberedPlacement.scopePending));
  const placementScopePendingRef = useRef(placementScopePending);
  const updatePlacementScopePending = useCallback((value) => {
    placementScopePendingRef.current = value;
    setPlacementScopePending(value);
  }, []);
  // Otomatiğe dönülen belgeler de açık karardır; aynı kısa kimlik başka oturumda bu kararı devralmaz.
  const placementDecided = useRef(rememberedPlacement?.owner === owner ? rememberedPlacement.decided : new Map());
  const sourcesEdited = useRef(false);
  const sourceSelectionEdited = useRef(false);
  const draftRef = useRef(null);
  const draftLifecycle = useRef(0);
  const documentEpoch = useRef(0);
  const invalidRef = useRef(null);
  const loadRef = useRef(null);
  const discardRef = useRef(null);
  const [withdrawing, setWithdrawing] = useState(false);
  const liveRef = useRef(null);
  const downloadHeadingRef = useRef(null);
  const focusDownload = useRef(false);
  const stageFocusOrigin = useRef(null);
  const previousStage = useRef(null);
  const stageRequest = useRef(0);
  const dismissForm = useRef(null);
  const mounted = useRef(true);

  const installConfig = useCallback((next, session) => {
    configurationRef.current = { config: next, session };
    setConfiguration(configurationRef.current);
  }, []);

  // Kayıt zinciri ve gezinme temizliği, React yeniden çizmeden önce de son çakışmayı görmelidir.
  const setSaveState = useCallback((change) => {
    const next = typeof change === 'function' ? change(saveStateRef.current) : change;
    saveStateRef.current = next;
    renderSaveState(next);
  }, []);
  const installDoc = useCallback((next) => {
    docRef.current = next;
    setDoc(next);
  }, []);
  const installDraft = useCallback((next) => {
    draftRef.current = next;
    setDraft(next);
    if (next && next.durum !== 'onaylandi') setStage((current) => current === 'indir' ? 'incele' : current);
  }, []);
  const modelStarted = useRef(false);
  const markInvalid = useCallback((next) => {
    if (next) draftLifecycle.current += 1;
    invalidRef.current = next;
    setInvalid(next);
    if (!next) return;
    if (next.kind === 'recheck') {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
      return;
    }
    if (rememberedDraft?.owner === owner) rememberedDraft = null;
    if (rememberedGeneration?.owner === owner && ['authorization', 'consent'].includes(next.kind)) {
      const { id } = rememberedGeneration;
      rememberedGeneration = null;
      setNotice((current) => current?.draftId === id ? null : current);
    }
    if (navigationSave?.owner === owner) clearNavigationSave(navigationSave);
    clearTimeout(saveTimer.current);
    saveTimer.current = null;
    setSaveState(EMPTY_SAVE_STATE);
    uncertainSave.current = null;
    submittedSourceNote.current = null;
    if (next.kind === 'authorization' || next.kind === 'consent') acceptedSourceNote.current = null;
    savedDocRef.current = null;
    installDraft(null);
    installDoc(null);
    if (!generationRef.current) setStage('yapilandir');
  }, [installDoc, installDraft, owner, setSaveState]);

  const changeSources = useCallback((next, { edited = false, unavailable = null, synced = false, cleanup = false, interrupted = false, noteEdited = false } = {}) => {
    if (interrupted && owner !== null) interruptedSourceUpload = owner;
    const previous = sourcesRef.current;
    if (synced && olderStudioSession(previous, next.oturum, next.belgeOzetleri)) return;
    if (cleanup) next = { ...previous, yukleniyor: false };
    if (edited) {
      sourcesEdited.current = true;
      if (!noteEdited) sourceSelectionEdited.current = true;
    }
    const previousDocuments = previous.belgeKimlikleri ?? [];
    const nextDocuments = next.belgeKimlikleri ?? [];
    if (unavailable || previous.oturum !== next.oturum || previousDocuments.length !== nextDocuments.length
      || previousDocuments.some((id) => !nextDocuments.includes(id)) || studioBoundScopeChanged(previous.belgeOzetleri, next.belgeOzetleri)
      || previous.ekBilgi !== next.ekBilgi) sourceSelectionEpoch.current += 1;
    sourcesRef.current = next;
    setSources(next);
    const sessionChanged = edited && !noteEdited && next.oturum !== previous.oturum;
    // Önceki oturum açılırken önce kimliği, ardından sunucunun doğruladığı belge listesi gelir.
    const documentsLoaded = synced && next.dogrulandi && !previousDocuments.length && nextDocuments.length > 0;
    if (sessionChanged || documentsLoaded) {
      const { config: current, session } = configurationRef.current;
      if (session === next.oturum || !staleSourceMappings(current, [REPORT_SOURCE_NOTE_ID]).length) {
        const savedDraft = draftRef.current;
        const draftId = savedDraft?.kimlik ?? (rememberedPlacement?.owner === owner ? rememberedPlacement.draftId : null);
        const local = next.oturum ? nextDocuments.flatMap((id) =>
          localSourcePlacement(current, placementDecided.current, id, next.oturum, draftId)) : [];
        const restored = savedSourcePlacements(current, savedDraft, next.oturum, placementDecided.current, structureEdits.current);
        const config = withSourceMapping(current, [...local, ...restored]);
        if (config !== current) {
          if (restored.length && !samePlacementScope(config.istek.kapsam, savedDraft.yapilandirma.istek.kapsam)) updatePlacementScopePending(true);
          const documentSession = staleSourceMappings(config, [REPORT_SOURCE_NOTE_ID]).length ? next.oturum : null;
          installConfig(config, documentSession);
          rememberPlacement(owner, config, documentSession, placementDecided.current, structureEdits.current,
            configChanges.current, placementScopePendingRef.current, draftId);
        }
      }
    }
    if (owner !== null && (next.oturum || (previous.oturum && (edited || unavailable)))) {
      rememberedSource = { owner, oturum: next.oturum };
    }
    const invalidated = (bound) => bound?.oturum
      && (unavailable === bound.oturum || (synced && boundSourceChanged(bound, next)));
    const checking = resumeSourceCheck.current;
    if (checking) {
      if (unavailable) checking.unavailable.add(unavailable);
      if (checking.source?.oturum && synced && !(next.gorunum?.measuredAt < checking.startedAt)
        && boundSourceChanged(checking.source, currentSourceSummary(checking.source, next))) checking.invalidated = true;
    }
    if (invalidated(draftRef.current?.kaynaklar)) {
      markInvalid({ kind: 'source', message: SOURCE_DRAFT_UNAVAILABLE, purge: true });
    }
  }, [installConfig, markInvalid, owner, updatePlacementScopePending]);

  const handleSourceFailure = useCallback((result) => {
    if (result.code === 'SOURCES_DISABLED') {
      if (resumeSourceCheck.current) resumeSourceCheck.current.sourcesDisabled = true;
      if (draftRef.current?.kaynaklar) markInvalid({ kind: 'source', message: SOURCE_DRAFT_UNAVAILABLE, purge: true });
    } else {
      const failure = invalidFromFailure(result);
      if (failure) {
        if (resumeSourceCheck.current) resumeSourceCheck.current.accessFailure = result;
        markInvalid(failure);
      }
    }
    changeSources({ ...EMPTY_STUDIO_SOURCES, ekBilgi: sourcesRef.current.ekBilgi });
    sourcesOpen.current = false;
    setOptions((current) => ({ ...current, data: current.data && { ...current.data, kaynaklar: { durum: 'kapali' } } }));
  }, [changeSources, markInvalid]);

  const announce = useCallback((text) => {
    if (liveRef.current) liveRef.current.textContent = text;
  }, []);

  // ---- seçenekler ve varsayılan kapsam
  useEffect(() => {
    if (!actualMode) return undefined;
    const controller = new AbortController();
    loadStudioOptions({ signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) return;
      if (!result.ok) {
        const clearOptions = ['SESSION_REQUIRED', 'UNAUTHORIZED', 'FORBIDDEN', 'AUTHORIZATION_CHANGED', 'STUDIO_DISABLED', 'AI_DISABLED'].includes(result.code);
        if (clearOptions) structureHeadingsRef.current = null;
        setOptions((current) => ({
          loading: false,
          data: clearOptions ? null : current.data,
          error: result
        }));
        return;
      }
      structureHeadingsRef.current = result.yapiBasliklari;
      setOptions({ loading: false, data: result, error: null });
      if (result.kaynaklar?.durum !== 'acik' && (sourcesRef.current.oturum || draftRef.current?.kaynaklar)) {
        handleSourceFailure({ code: 'SOURCES_DISABLED' });
      }
      const { config: loaded, session } = configurationRef.current;
      // Başlangıç modeli bir kez uygulanır; seçenekler yeniden yüklenince seçilen ya da taslaktan gelen model, sunuldukça korunur.
      const starting = !modelStarted.current || !result.modeller?.some(({ kimlik }) => kimlik === loaded.yazim.model);
      const model = starting && !draftRef.current && !configChanges.current.get('yazim')?.has('model') && startingStudioModel(result.modeller);
      modelStarted.current = true;
      const current = model && model !== loaded.yazim.model ? { ...loaded, yazim: { ...loaded.yazim, model } } : loaded;
      if (current !== loaded) installConfig(current, session);
      if (!current.istek.kapsam) {
        const scopes = result.kapsam ?? {};
        const kapsam = scopes.ekip?.length
          ? { tur: 'ekip', kimlikler: [scopes.ekip[0].deger] }
          : scopes.proje?.length
            ? { tur: 'proje', kimlikler: [scopes.proje[0].deger] }
            : scopes.kisi?.length ? { tur: 'kisi', kimlikler: [scopes.kisi[0].deger] } : null;
        if (kapsam) installConfig({ ...current, istek: { ...current.istek, kapsam } }, session);
      }
    });
    return () => controller.abort();
  }, [actualMode, handleSourceFailure, installConfig, optionsAttempt]);

  // ---- taslağı sürdürme (sunucudaki içerik yeniden doğrulanır)
  const adoptDraft = useCallback((incoming, measuredAt, { preserveDocument = false, restoreSources = true } = {}) => {
    if (!mounted.current) return false;
    const source = incoming.kaynaklar;
    const sourceSession = draftPlacementSession(incoming);
    const selected = currentSourceSummary(source, sourcesRef.current);
    if (selected.dogrulandi && boundSourceChanged(source, selected)) {
      if (!draftRef.current || draftRef.current.kimlik === incoming.kimlik) {
        markInvalid({ kind: 'source', message: SOURCE_DRAFT_UNAVAILABLE, purge: true });
      }
      return false;
    }
    if (selected !== sourcesRef.current) changeSources({ ...selected, dogrulandi: false, gorunum: null });
    if (navigationSave?.owner === owner && navigationSave.id !== incoming.kimlik) clearNavigationSave(navigationSave);
    draftLifecycle.current += 1;
    setClock({ wall: Date.now(), elapsed: performance.now() });
    uncertainSave.current = null;
    installDraft({ ...incoming, kalanOlcumAni: measuredAt, ozgunIddialar: incoming.ozgunIddialar ?? incoming.iddialar });
    if (restoreSources && sourceSession && !selected.yukleniyor
      && (!selected.oturum || (selected.oturum === sourceSession && !selected.dogrulandi))) {
      const documents = source?.belgeler ?? [];
      changeSources({ ...selected, oturum: sourceSession, belgeSayisi: documents.length,
        belgeKimlikleri: documents.map(({ kimlik }) => kimlik), dogrulandi: false });
    }
    if (!preserveDocument) {
      documentEpoch.current += 1;
      installDoc(incoming.belge);
      savedDocRef.current = incoming.belge;
    }
    rememberedDraft = { owner, id: incoming.kimlik };
    if (acceptedSourceNote.current?.draftId === incoming.kimlik) {
      submittedSourceNote.current = acceptedSourceNote.current;
      acceptedSourceNote.current = null;
    }
    if (rememberedGeneration?.owner === owner && rememberedGeneration.id === incoming.kimlik) {
      rememberedGeneration = null;
      setNotice((current) => current?.draftId === incoming.kimlik ? null : current);
    }
    markInvalid(null);
    setSaveState(EMPTY_SAVE_STATE);
    return true;
  }, [changeSources, installDoc, installDraft, markInvalid, owner, setSaveState]);

  const handleOpenFailure = useCallback((draftId, result, purpose, operation) => {
    const invalid = invalidFromFailure(result);
    const sessionLost = ['SESSION_REQUIRED', 'UNAUTHORIZED'].includes(result.code);
    if (invalid && (purpose !== 'generation' || sessionLost)) {
      if (purpose !== 'resume' || sessionLost) markInvalid(invalid);
      if (rememberedDraft?.owner === owner && rememberedDraft.id === draftId) rememberedDraft = null;
      if (navigationSave?.owner === owner && navigationSave.id === draftId) clearNavigationSave(navigationSave);
    } else if (purpose === 'resume') {
      rememberedDraft = { owner, id: draftId };
      resumeFailed.current = true;
      setResumeFailure(result);
    } else {
      // Üretim kabul edilmiş olsa da kayıt, ilk doğrulama anında henüz oluşturulmamış olabilir.
      const canRetryGeneration = purpose === 'generation' && (!invalid || invalid.kind === 'missing');
      setNotice((previous) => ({ ton: 'hata',
        baslik: canRetryGeneration && invalid?.kind === 'missing' ? 'Üretimin taslağı henüz bulunamadı' : studioErrorTitle(result.code),
        metin: result.message,
        ...(canRetryGeneration ? { draftId } : {}), operation, reload: previous?.reload }));
    }
  }, [markInvalid, owner]);

  const openDraft = useCallback(async (draftId, {
    purpose = 'reload', signal, canAdopt = () => true, minimumVersion = 0, preserveMatchingDocument = false, operation, sourceCheck
  } = {}) => {
    const active = () => mounted.current && !signal?.aborted && ownerRef.current === owner;
    const result = await loadStudioDraft(draftId, { signal });
    if (!active()) return null;
    if (!result.ok && ['authorization', 'source'].includes(invalidFromFailure(result)?.kind)
      && (['UNAUTHORIZED', 'SESSION_REQUIRED'].includes(result.code) || draftRef.current?.kimlik === draftId)) {
      markInvalid(invalidFromFailure(result));
      return result;
    }
    if (!canAdopt()) return null;
    if (!result.ok) {
      handleOpenFailure(draftId, result, purpose, operation);
      return result;
    }
    if (discardRef.current || consentWithdrawals.has(account)
      || (purpose !== 'generation' && draftRef.current && draftRef.current.kimlik !== draftId)) return null;
    if (sourceCheck?.accessFailure) return sourceCheck.accessFailure;
    const incoming = result.taslak;
    if (incoming.surum < minimumVersion) return null;
    if (sourceCheck && incoming.kaynaklar) {
      const source = incoming.kaynaklar;
      sourceCheck.source = source;
      const confirmedLoss = () => sourceCheck.sourcesDisabled || sourceCheck.invalidated || sourceCheck.unavailable.has(source.oturum);
      const sourceInvalid = () => ({ ok: false, code: 'STUDIO_DRAFT_INVALIDATED', details: { neden: 'kaynak' },
        message: SOURCE_DRAFT_UNAVAILABLE });
      let failure = confirmedLoss() ? sourceInvalid() : null;
      if (!failure && source.oturum) {
        const lifecycle = draftLifecycle.current;
        // Kaynak kartının sorgusu ekran değişirken iptal edilebilir. Taslağı açmadan ayrı bir doğrulama tamamlanır.
        sourceCheck.startedAt = performance.now();
        const verified = await readReportSourceSession(source.oturum, { signal });
        if (!active() || !canAdopt() || lifecycle !== draftLifecycle.current || draftRef.current || discardRef.current
          || consentWithdrawals.has(account)) return null;
        const session = verified.kaynakOturumu;
        const selected = sourcesRef.current;
        // Daha önce başlayan kart okuması yeni bir belgeyi henüz içermeyebilir. Daha yeni kartı ise geri alma.
        const useVerified = session && selected.oturum === session.oturum && !selected.yukleniyor
          && !(selected.gorunum?.measuredAt > session.measuredAt) && !olderStudioSession(selected, session.oturum, session.belgeler);
        if (confirmedLoss() || ['SOURCE_SESSION_NOT_FOUND', 'SOURCE_SESSION_EXPIRED', 'SOURCES_DISABLED'].includes(verified.code)
          || (session && boundSourceChanged(source, sourceSelection(session)))
          || (!useVerified && selected.dogrulandi && boundSourceChanged(source, currentSourceSummary(source, selected)))) failure = sourceInvalid();
        else if (!verified.ok) failure = verified;
        else if (session.oturum !== source.oturum || session.kalanMs <= performance.now() - session.measuredAt) {
          failure = { ok: false, code: 'INVALID_RESPONSE', message: 'Kaynak oturumu doğrulanamadı. Yeniden deneyin.' };
        } else if (useVerified) {
          changeSources({ ...selected, ...studioSessionSelection(selected, session) }, { synced: true });
        }
      }
      if (failure) {
        handleOpenFailure(draftId, failure, purpose, operation);
        return failure;
      }
    }
    const recovery = purpose === 'resume' ? takeNavigationRecovery(owner, incoming) : null;
    const preserveDocument = preserveMatchingDocument && incoming.surum === draftRef.current?.surum
      && matchesSavedDocument(docRef.current, incoming.belge);
    const sourceDeselected = rememberedSource?.owner === owner && rememberedSource.oturum === null;
    const pendingPlacement = purpose === 'resume' && rememberedPlacement?.owner === owner ? rememberedPlacement : null;
    const priorDraftId = pendingPlacement ? pendingPlacement.draftId : rememberedDraft?.id;
    const pendingPresentation = configChanges.current.get('sunum')?.has('bilesenler');
    const differentDraft = purpose === 'resume' && (priorDraftId || pendingPresentation) && priorDraftId !== incoming.kimlik;
    if (!adoptDraft(incoming, result.measuredAt, { preserveDocument, restoreSources: !sourceSelectionEdited.current && !sourceDeselected })) return null;
    if (purpose === 'reload') return result;
    const recovered = purpose === 'generation';
    if (recovered) {
      configEdited.current = false;
      configChanges.current = new Map();
      structureEdits.current = {};
      updatePlacementScopePending(false);
      placementDecided.current = new Map();
      sourcesEdited.current = false;
      sourceSelectionEdited.current = false;
      if (rememberedPlacement?.owner === owner) rememberedPlacement = null;
    }
    const saved = incoming.yapilandirma;
    const savedMappings = structureInput(saved).kaynak_esleme ?? [];
    const { config: edited, session: previousSession } = configurationRef.current;
    const discardedStructure = differentDraft && (structureEdits.current.layout || structureEdits.current.titles?.size);
    if (differentDraft) {
      // Kaynak kararları aşağıda oturum ve kapsam bağlarıyla denetlenir. Diğer düzenlemeler taslağa aittir.
      configChanges.current = new Map();
      structureEdits.current = {};
    }
    const edits = structureEdits.current;
    let base = configEdited.current ? applyConfigChanges(saved, configChanges.current) : saved;
    const confirmedPresentation = priorDraftId === incoming.kimlik && pendingPresentation;
    if (!confirmedPresentation && sectionPresentationConflicts(base.sunum.bilesenler?.bolumler, {
      gorseller: base.sunum.gorseller, oncekiGorseller: saved.sunum.gorseller
    }).length) {
      base = { ...base, sunum: { ...base.sunum, gorseller: saved.sunum.gorseller } };
      configChanges.current.get('sunum')?.delete('gorseller');
      setNotice({ ton: 'uyari', baslik: 'Kayıtlı sunum korundu',
        metin: 'Genel sunumu değiştirmek için kayıtlı bölüm tercihlerini gözden geçirin.' });
    }
    if (edits.resetComparison && base.istek.karsilastirma === 'ozel_donem') {
      const istek = { ...base.istek, karsilastirma: 'yok' };
      delete istek.karsilastirma_donemi;
      base = { ...base, istek };
    }
    // Seçilmiş kaynak yerleşimi verildiği kapsama bağlıdır.
    if (configEdited.current && [...placementDecided.current.values()].some(({ scope }) => scope === placementScopeKey(edited.istek.kapsam))) {
      base.istek.kapsam = edited.istek.kapsam;
    }
    const editedSession = configEdited.current ? previousSession : null;
    const savedSession = draftPlacementSession(incoming);
    const sameScope = samePlacementScope(saved.istek.kapsam, base.istek.kapsam);
    // Doğrulanamayan eski yerleşim, oturumu boş bırakılarak kaldırılmayı bekleyen karar olarak gösterilir.
    const canKeepDocumentMappings = !editedSession || savedSession === editedSession;
    const localMappings = configEdited.current ? (structureInput(edited).kaynak_esleme ?? []).filter(({ kaynak }) =>
      placementDecided.current.has(placementDecisionKey(edited.istek.kapsam, kaynak, kaynak === REPORT_SOURCE_NOTE_ID ? null : editedSession)))
      .map((entry) => differentDraft
        && entry.bolumler?.some((id) => REPORT_CUSTOM_SECTION_ID.test(id)) ? { ...entry, bolumler: [] } : entry) : [];
    const restoredMapping = savedMappings.filter(({ kaynak }) => !localMappings.some((entry) => entry.kaynak === kaynak)
      && (kaynak === REPORT_SOURCE_NOTE_ID || canKeepDocumentMappings)
      && !placementDecided.current.has(placementDecisionKey(base.istek.kapsam, kaynak, kaynak === REPORT_SOURCE_NOTE_ID ? null : savedSession)));
    const ignored = savedMappings.filter((entry) => !restoredMapping.includes(entry)).map(({ kaynak }) => kaynak);
    const savedStructure = ignored.length ? dropSourceMappings(saved, ignored) : saved;
    base = { ...base, yapi: savedStructure.yapi };
    if (edits.smartReset) base = setStructureMode(base, 'akilli');
    if (edits.layout) {
      // Yerel özel bölümü kayıtlı bölümle aynı kısa kimlikten tanıyamayız.
      base = { ...base, yapi: { ...edited.yapi, yaklasim: structureInput(base).yaklasim } };
    } else if (edits.mode) base = setStructureMode(base, edits.mode);
    for (const [id, title] of edits.titles ?? []) {
      base = renameStructureSection(base, id, title);
    }
    if (discardedStructure || (differentDraft && localMappings.some(({ bolumler }) => bolumler?.length === 0))) {
      setNotice({ ton: 'uyari', baslik: 'Farklı rapor taslağı açıldı',
        metin: 'Bölüm değişiklikleri yeni taslağa taşınmadı. Bölüm düzenini ve kaynak hedeflerini gözden geçirin.', discardedLayout: true });
    }
    if (edits.approach) base = setStructureApproach(base, structureInput(edited).yaklasim);
    const localTargets = new Set(localMappings.flatMap(({ bolumler }) => bolumler ?? []));
    let presetBase = edits.resetVisibility?.smartReset ? setStructureMode(saved, 'akilli') : saved;
    if (edits.resetVisibility?.approach !== undefined) presetBase = setStructureApproach(presetBase, edits.resetVisibility.approach);
    if (structureInput(presetBase).kip === 'ozel') {
      for (const [id, title] of edits.resetVisibility?.titles ?? []) {
        presetBase = renameStructureSection(presetBase, id, title);
      }
    }
    const headings = structureHeadingsRef.current;
    const preserveVisibility = headings ? studioPresetKeepsClosedSections(presetBase, headings) : Boolean(presetBase.yapi);
    const resetVisibility = edits.resetVisibility && !preserveVisibility;
    const closed = new Set(resetVisibility ? [] : saved.yazim.kapali_bolumler);
    const visibility = new Map([...(resetVisibility ? [] : edits.visibilityBeforeReset ?? []), ...(edits.visibility ?? [])]);
    for (const [id, open] of visibility) {
      if (open) closed.delete(id);
      else closed.add(id);
    }
    for (const id of localTargets) closed.delete(id);
    const safeMapping = restoredMapping.map((entry) => entry.bolumler?.some((id) => closed.has(id) || edits.newCustom?.has(id)
      || (edits.layout && !structureSections(base).some(({ kimlik }) => kimlik === id)))
      ? { ...entry, bolumler: [] } : entry);
    base = { ...base, yazim: { ...base.yazim, kapali_bolumler: [...closed] } };
    const existingMappings = (structureInput(base).kaynak_esleme ?? []).map(({ kaynak }) => kaynak);
    const next = reconcileStudioComponents(existingMappings.length || localMappings.length || safeMapping.length
      ? withSourceMapping(dropSourceMappings(base, existingMappings), [...localMappings, ...safeMapping]) : base);
    const session = staleSourceMappings(next, [REPORT_SOURCE_NOTE_ID]).length ? (editedSession ?? savedSession) : null;
    const confirmed = pendingPlacement?.confirmed === placementConfirmationKey(next, session, incoming.kimlik);
    const scopePending = !confirmed && (placementScopePendingRef.current || Boolean(!sameScope && restoredMapping.length));
    updatePlacementScopePending(scopePending);
    installConfig(next, session);
    if (pendingPlacement || scopePending || (configEdited.current && safeMapping.length)) {
      rememberPlacement(owner, next, session, placementDecided.current, edits, configChanges.current, scopePending, incoming.kimlik);
    }
    if (recovery) {
      installDoc(recovery.document);
      if (recovery.version === incoming.surum) uncertainSave.current = recovery.unconfirmed;
      setSaveState({ ...EMPTY_SAVE_STATE, pending: true, error: { message: 'Önceki düzenleme kaydedilemedi.' },
        conflictVersion: recovery.version === incoming.surum ? null : recovery.version });
    }
    if (purpose === 'generation') setStage('duzenle');
    else {
      const next = incoming.durum === 'onaylandi' && !recovery ? 'indir' : 'duzenle';
      if (!configEdited.current && !sourcesEdited.current && !pendingPlacement && !scopePending) setStage((current) => current === 'yapilandir' ? next : current);
    }
    return result;
  }, [account, adoptDraft, changeSources, handleOpenFailure, installConfig, installDoc, markInvalid, owner, ownerRef, setSaveState, updatePlacementScopePending]);

  useEffect(() => {
    if (rememberedDraft?.owner !== owner) rememberedDraft = null;
    if (rememberedSource?.owner !== owner) rememberedSource = null;
    if (rememberedPlacement?.owner !== owner) rememberedPlacement = null;
    if (interruptedSourceUpload !== owner) interruptedSourceUpload = null;
    if (rememberedGeneration?.owner !== owner || rememberedGeneration.expiresAt <= performance.now()) rememberedGeneration = null;
    if (navigationSave?.owner !== owner) clearNavigationSave(navigationSave);
    if (!actualMode) return undefined;
    const controller = new AbortController();
    loadRef.current = controller;
    const { signal } = controller;
    async function resume() {
      resumeFailed.current = false;
      setResumeFailure(null);
      const withdrawal = consentWithdrawals.get(account);
      if (withdrawal) {
        discardRef.current = withdrawal.id;
        setWithdrawing(true);
        const result = await withdrawal.promise;
        if (signal.aborted) return;
        discardRef.current = null;
        setWithdrawing(false);
        setNotice(consentNotice(result));
        if (result.ok) return;
      }
      const record = navigationSave;
      if (record?.owner === owner) await record.promise;
      if (signal.aborted) return;
      let unavailable = resumeAttempt?.failure ?? null;
      const requirePlacementConfirmation = () => {
        if (unavailable?.kind !== 'source') return;
        resumeFailed.current = true;
        setResumeFailure(unavailable);
      };
      const tryOpen = async (id) => {
        const sourceCheck = { source: null, unavailable: new Set(), invalidated: false, sourcesDisabled: false };
        resumeSourceCheck.current = sourceCheck;
        let result;
        try {
          result = await openDraft(id, { purpose: 'resume', signal, sourceCheck });
        } finally {
          if (resumeSourceCheck.current === sourceCheck) resumeSourceCheck.current = null;
        }
        if (result?.ok && unavailable && !signal.aborted) {
          requirePlacementConfirmation();
          setNotice((previous) => ({ ton: 'uyari', baslik: 'Önceki taslak yerine başka bir taslak açıldı',
            metin: [unavailable.message, `Açılan taslak: ${result.taslak.rapor.baslik || 'Yönetici Raporu'}.`,
              previous?.discardedLayout && previous.metin].filter(Boolean).join(' ') }));
        }
        const failure = result && !result.ok ? invalidFromFailure(result) : null;
        if (['expired', 'source'].includes(failure?.kind)) unavailable ??= failure;
        return !result || result.ok || !invalidFromFailure(result) || ['SESSION_REQUIRED', 'UNAUTHORIZED'].includes(result.code);
      };
      const stored = resumeAttempt?.skip ?? (navigationSave?.owner === owner ? navigationSave.id : null) ?? rememberedDraft?.id;
      if (!resumeAttempt?.skip && stored && await tryOpen(stored)) return;
      if (signal.aborted) return;
      const result = await listStudioDrafts({ signal });
      if (signal.aborted) return;
      if (!result.ok) {
        const nextInvalid = invalidFromFailure(result);
        if (nextInvalid) markInvalid(nextInvalid);
        else {
          resumeFailed.current = true;
          setResumeFailure(result);
        }
        return;
      }
      for (const item of result.taslaklar ?? []) {
        if (signal.aborted) return;
        if (item.kimlik !== stored && await tryOpen(item.kimlik)) return;
      }
      if (!signal.aborted && unavailable) {
        markInvalid(unavailable);
        requirePlacementConfirmation();
      }
    }
    resumePendingRef.current = true;
    setResumePending(true);
    void resume().finally(() => {
      if (loadRef.current === controller && !signal.aborted) {
        resumePendingRef.current = false;
        setResumePending(false);
      }
    });
    return () => controller.abort();
  }, [account, actualMode, markInvalid, openDraft, owner, resumeAttempt]);

  useEffect(() => {
    const timer = setInterval(() => setClock({ wall: Date.now(), elapsed: performance.now() }), TICK_MS);
    return () => clearInterval(timer);
  }, []);

  const remainingMs = draft ? Math.max(0, (draft.kalanMs ?? 0) - Math.max(0, clock.elapsed - draft.kalanOlcumAni)) : null;
  useEffect(() => {
    if (draft && remainingMs === 0 && !invalid?.purge) {
      const sourceExpired = Boolean(draft.kaynaklar?.sonaErme && draft.kaynaklar.sonaErme === draft.sonaErme);
      markInvalid(sourceExpired ? { kind: 'source', message: SOURCE_DRAFT_UNAVAILABLE, purge: true }
        : { kind: 'expired', message: 'Taslağın 60 dakikalık geçici süresi doldu. Raporu yeniden oluşturun.', purge: true });
    }
  }, [draft, remainingMs, invalid, markInvalid]);

  useEffect(() => {
    if (invalid) announce(invalid.message);
  }, [invalid, announce]);

  const handleFailure = useCallback((result, operation) => {
    const nextInvalid = invalidFromFailure(result);
    if (nextInvalid) {
      markInvalid(nextInvalid);
      return true;
    }
    if (result.code === 'STUDIO_VERSION_CONFLICT') {
      const version = draftRef.current?.surum;
      if (version == null) return true;
      setSaveState((current) => ({ ...current, conflictVersion: current.conflictVersion ?? version, saving: false }));
      setStage((current) => current === 'indir' ? 'duzenle' : current);
      return true;
    }
    if (operation !== 'download' && operation !== 'refine') {
      setNotice({ ton: 'hata', baslik: studioErrorTitle(result.code), metin: result.message, operation });
    }
    return false;
  }, [markInvalid, setSaveState]);

  // ---- kaydetme (zincirli, sürümlü; geç kalan yanıt yeni düzenlemenin üzerine yazmaz)
  const flushSave = useCallback(({ replacement = null } = {}) => {
    clearTimeout(saveTimer.current);
    saveTimer.current = null;
    const draftId = draftRef.current?.kimlik;
    const lifecycle = draftLifecycle.current;
    const sameDraft = () => draftId && draftLifecycle.current === lifecycle && draftRef.current?.kimlik === draftId
      && !invalidRef.current && saveStateRef.current.conflictVersion === null && ownerRef.current === owner;
    const active = () => sameDraft() && !discardRef.current;
    const reconcile = async () => {
      const attempt = uncertainSave.current;
      const checked = await loadStudioDraft(draftId);
      if (!sameDraft()) return null;
      if (!checked.ok) {
        if (invalidFromFailure(checked)) handleFailure(checked);
        else setSaveState((state) => ({ ...state, saving: false, error: checked }));
        return null;
      }
      const incoming = checked.taslak;
      const confirmed = confirmsSave(attempt, incoming);
      if (!confirmed && (incoming.surum !== attempt.version || !matchesSavedDocument(savedDocRef.current, incoming.belge))) {
        handleFailure({ code: 'STUDIO_VERSION_CONFLICT' });
        return null;
      }
      const latest = draftRef.current;
      if (incoming.surum > latest.surum || (incoming.surum === latest.surum && incoming.incelemeSurumu >= latest.incelemeSurumu)) {
        installDraft({ ...incoming, kalanOlcumAni: checked.measuredAt, ozgunIddialar: incoming.ozgunIddialar ?? incoming.iddialar });
      }
      if (confirmed) savedDocRef.current = attempt.body;
      uncertainSave.current = null;
      return confirmed ? 'confirmed' : 'unchanged';
    };
    const save = async () => {
      // Sonucu belirsiz yazımın tabanı doğrulanana kadar sonraki yerel belgeyi aynı sürümle göndermeyiz.
      let previousAttempt = uncertainSave.current;
      if (active() && !generationRef.current && previousAttempt) {
        const checked = await reconcile();
        if (!checked) return null;
        if (checked === 'confirmed') previousAttempt = null;
      }
      while (active() && !generationRef.current) {
        const current = draftRef.current;
        const body = docRef.current;
        if (body === savedDocRef.current) {
          setSaveState(EMPTY_SAVE_STATE);
          return current;
        }
        if (missingNarrative(body, current)) {
          setSaveState((state) => ({ ...state, saving: false, pending: true }));
          return replacement === body ? HELD : null;
        }
        setSaveState((state) => ({ ...state, saving: true, error: null }));
        const result = await saveStudioDraft(draftId, { surum: current.surum, belge: body });
        if (!sameDraft()) return null;
        if (!result.ok) {
          if (generationRef.current) return null;
          if (result.code === 'STUDIO_VERSION_CONFLICT' && previousAttempt?.version === current.surum) {
            uncertainSave.current = previousAttempt;
            previousAttempt = null;
            const checked = await reconcile();
            if (checked === 'confirmed') continue;
            if (!checked) return null;
          }
          if (isUncertainWrite(result)) {
            uncertainSave.current = { body, version: current.surum };
            const checked = await reconcile();
            if (checked === 'confirmed') continue;
            if (!checked) return null;
          }
          if (result.code === 'STUDIO_EDIT_INVALID' && body !== docRef.current) continue;
          setSaveState((state) => ({ ...state, saving: false, error: result }));
          if (invalidFromFailure(result) || result.code === 'STUDIO_VERSION_CONFLICT') handleFailure(result);
          return null;
        }
        uncertainSave.current = null;
        // Sunucu kabul ettiği belgenin bölüm sırasını (özel yapıda yöneticinin sırası) korur.
        const canonical = validateRichTextDocument(body, { sectionIds: body.bolumler.map((section) => section.kimlik) });
        installDraft({ ...mergeStatus(draftRef.current, result.durum), belge: canonical });
        savedDocRef.current = body;
        if (discardRef.current && body === docRef.current) setSaveState(EMPTY_SAVE_STATE);
      }
      return null;
    };
    saveChain.current = saveChain.current.then(save, save);
    return saveChain.current;
  }, [handleFailure, installDraft, owner, ownerRef, setSaveState]);

  const updateDoc = useCallback((nextDoc) => {
    if (invalidRef.current || discardRef.current || restoreRef.current || saveStateRef.current.conflictVersion !== null) return;
    installDoc(nextDoc);
    setSaveState((state) => ({ ...state, pending: true, error: null }));
    clearTimeout(saveTimer.current);
    // Anlatısı geçici olarak boşaltılan yerleşimi yeniden yazılana kadar yerelde tut.
    if (!missingNarrative(nextDoc, draftRef.current)) {
      saveTimer.current = setTimeout(flushSave, SAVE_DEBOUNCE_MS);
    }
  }, [flushSave, installDoc, setSaveState]);

  useEffect(() => () => {
    const current = draftRef.current;
    const canRetainEdits = () => (!invalidRef.current || invalidRef.current.kind === 'recheck')
      && docRef.current !== savedDocRef.current && ownerRef.current === owner;
    if (!current || !canRetainEdits()) return;
    clearNavigationSave(navigationSave);
    const expiresAt = current.kalanOlcumAni + current.kalanMs;
    if (expiresAt <= performance.now()) return;
    const record = { owner, id: current.kimlik, expiresAt, recovery: null };
    navigationSave = record;
    record.timer = setTimeout(() => clearNavigationSave(record), expiresAt - performance.now());
    const retainOnFailure = (saved) => {
      if (navigationSave !== record) return;
      if (saved || !canRetainEdits()) clearNavigationSave(record);
      else record.recovery = {
        document: docRef.current, version: saveStateRef.current.conflictVersion ?? draftRef.current.surum, unconfirmed: uncertainSave.current
      };
    };
    const withdrawal = consentWithdrawals.get(account);
    const save = withdrawal ? withdrawal.promise.then((result) => result.ok ? current : flushSave()) : flushSave();
    record.promise = save.then(retainOnFailure, () => retainOnFailure(null));
  }, [account, flushSave, owner, ownerRef]);

  // ---- sayfadan ayrılma koruması (süren üretim, kaynak işlemi veya kaydedilmemiş düzenleme)
  useEffect(() => {
    const guard = (event) => {
      const currentSources = sourcesRef.current;
      const note = studioSourceRequest(currentSources)?.ekBilgi;
      const unsubmittedNote = sourcesOpen.current
        && ((note && note !== submittedSourceNote.current?.note) || studioSourceNoteError(currentSources.ekBilgi));
      const { config: currentConfig, session } = configurationRef.current;
      const saved = draftRef.current;
      const mappings = structureInput(currentConfig).kaynak_esleme ?? [];
      const savedMappings = structureInput(saved?.yapilandirma ?? currentConfig).kaynak_esleme ?? [];
      const unsubmittedPlacement = sourcesOpen.current && (placementDecided.current.size > 0 || placementScopePendingRef.current
        || Boolean(savedMappings.length))
        && (saved ? (Boolean(mappings.length) && !samePlacementScope(currentConfig.istek.kapsam, saved.yapilandirma.istek.kapsam))
          || mappings.length !== savedMappings.length || mappings.some((entry) => !savedMappings.some((candidate) =>
            placementMappingKey(candidate) === placementMappingKey(entry)
            && (entry.kaynak === REPORT_SOURCE_NOTE_ID || (session === draftPlacementSession(saved) && session === currentSources.oturum))))
          : mappings.length > 0);
      if (!generationRef.current && !currentSources.yukleniyor && !saveStateRef.current.pending && !saveStateRef.current.saving
        && !unsubmittedNote && !unsubmittedPlacement) return undefined;
      event.preventDefault();
      event.returnValue = '';
      return '';
    };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, []);

  // Bileşen kaldırılırken (başka sayfaya geçiş) süren üretim iptal edilir; sahipsiz iş bırakılmaz.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      stageRequest.current += 1;
      generationRef.current?.controller.abort();
      loadRef.current?.abort();
    };
  }, []);

  // ---- üretim
  const recheckDraft = useCallback(async (current, { signal, request, resume = false } = {}) => {
    if (!current) return;
    const hold = { kind: 'recheck', pending: true, resume, message: 'Önceki taslak yeniden doğrulanıyor.' };
    // Görünümü hemen kapat. Kendi kayıt ve onaylarımız tamamlanmadan yaşam döngüsünü değiştirme.
    setInvalid(hold);
    await Promise.allSettled([saveChain.current, reviewChain.current, restoreRef.current]);
    if (!mounted.current || ownerRef.current !== owner || draftRef.current?.kimlik !== current.kimlik
      || (invalidRef.current && invalidRef.current.kind !== 'recheck')) return;
    if (discardRef.current) {
      markInvalid({ ...hold, pending: false, message: 'Rıza işlemi sonrasında taslak yeniden doğrulanmalı.' });
      return;
    }
    if (signal?.aborted) {
      if (!invalidRef.current || generationRef.current?.controller.signal === signal) markInvalid({ ...hold, pending: false, message: 'Taslak yeniden doğrulanmalı.' });
      return;
    }
    current = draftRef.current;
    markInvalid(hold);
    const checked = await loadStudioDraft(current.kimlik, { signal });
    if (!mounted.current || ownerRef.current !== owner
      || draftRef.current?.kimlik !== current.kimlik || invalidRef.current !== hold) return;
    if (checked.ok && !signal?.aborted) {
      const pendingDocument = docRef.current !== savedDocRef.current && !matchesSavedDocument(docRef.current, checked.taslak.belge);
      const previousSave = saveStateRef.current;
      const unconfirmed = uncertainSave.current;
      const adopted = adoptDraft(checked.taslak, checked.measuredAt, { restoreSources: false, preserveDocument: pendingDocument });
      if (adopted && pendingDocument) {
        savedDocRef.current = checked.taslak.belge;
        const conflictVersion = current.surum === checked.taslak.surum || confirmsSave(unconfirmed, checked.taslak)
          ? previousSave.conflictVersion : (previousSave.conflictVersion ?? current.surum);
        if (current.surum === checked.taslak.surum) uncertainSave.current = unconfirmed;
        setSaveState({ ...previousSave, saving: false, pending: true, conflictVersion });
        if (conflictVersion === null) saveTimer.current = setTimeout(flushSave, SAVE_DEBOUNCE_MS);
      }
      if (adopted && resume && request === stageRequest.current && !sourcesRef.current.yukleniyor) {
        setStage(checked.taslak.durum === 'onaylandi' && !pendingDocument ? 'indir' : 'duzenle');
      }
      return;
    }
    const failure = !signal?.aborted && !checked.ok ? invalidFromFailure(checked) : null;
    markInvalid(failure ?? { kind: 'recheck', message: 'Önceki taslak doğrulanamadı. Yeniden deneyin.' });
    if (!generationRef.current && ['source', 'missing', 'expired'].includes(failure?.kind)) {
      setResumeAttempt({ skip: current.kimlik, failure });
    }
  }, [adoptDraft, flushSave, markInvalid, owner, ownerRef, setSaveState]);

  const generate = useCallback(async (event) => {
    const check = preflightStudioConfig(config, { now: new Date(now), structureHeadings: options.data?.yapiBasliklari });
    const sourcesOpen = options.data?.kaynaklar?.durum === 'acik';
    if (generationRef.current || preparingGeneration.current || discardRef.current || restoreRef.current
      || invalidRef.current?.pending || resumePendingRef.current || (sourcesOpen && resumeFailed.current)) return;
    const request = ++stageRequest.current;
    leftDuringPreparation.current = false;
    const selectionEpoch = sourceSelectionEpoch.current;
    const origin = event?.currentTarget;
    const returnToConfiguration = () => {
      stageFocusOrigin.current = origin && origin.ownerDocument.activeElement === origin ? origin : null;
      setStage('yapilandir');
    };
    const blockedSources = () => {
      const selection = structureSourceAvailability(config, sourcesRef.current, sourcesOpen, placementSession, performance.now());
      return placementScopePendingRef.current || selection.verifying || selection.staleIds.length > 0 || (sourcesOpen && studioSourceNoteError(sourcesRef.current.ekBilgi));
    };
    if (!check.ok || !options.data?.modeller?.some((model) => model.kimlik === config.yazim.model)
      || blockedSources()) {
      returnToConfiguration();
      return;
    }
    if (draftRef.current) {
      const touched = docRef.current !== savedDocRef.current || draftRef.current.duzen?.duzenlendi
        || draftRef.current.bolumler.some((section, index) => section.duzenlendi || section.kimlik !== draftRef.current.ozgun.bolumler[index]?.kimlik) || draftRef.current.durum === 'onaylandi';
      const replacement = docRef.current;
      const missing = missingNarrative(replacement, draftRef.current);
      const warning = missing ? `“${missing.baslik}” bölümünde gövde metni eksik. Bekleyen düzenlemeler kaydedilmeden bırakılacak. ` : '';
      if (touched && !window.confirm(warning + 'Yeni rapor önceki taslağın düzenlemelerini ve onayını devralmaz. Devam edilsin mi?')) return;
      if (!invalidRef.current && docRef.current !== savedDocRef.current
        && saveStateRef.current.conflictVersion === null && saveStateRef.current.error?.code !== 'STUDIO_EDIT_INVALID') {
        preparingGeneration.current = true;
        setPreparing(true);
        setRunOutcome(null);
        try {
          const saved = await flushSave({ replacement });
          if (saved === HELD && replacement !== docRef.current) return;
          if (request !== stageRequest.current || restoreRef.current || discardRef.current || ownerRef.current !== owner) return;
          if (!saved && saveStateRef.current.conflictVersion === null && saveStateRef.current.error?.code !== 'STUDIO_EDIT_INVALID') {
            setRunOutcome({ kind: 'failed' });
            return;
          }
        } finally {
          preparingGeneration.current = false;
          setPreparing(false);
        }
      }
    }
    if (blockedSources()) { returnToConfiguration(); return; }
    if (selectionEpoch !== sourceSelectionEpoch.current) return;
    const submittedSources = sourcesOpen ? studioSourceRequest(sourcesRef.current) : null;
    if (sourcesOpen && draftRef.current?.kaynaklar?.ekBilgi && !submittedSources?.ekBilgi
      && !window.confirm('Önceki taslakta ek bilgi var. Yeni rapor ek bilgi olmadan oluşturulsun mu?')) return;
    loadRef.current?.abort();
    const controller = new AbortController();
    const generationRun = { controller, background: leftDuringPreparation.current };
    generationRef.current = generationRun;
    clearTimeout(saveTimer.current);
    saveTimer.current = null;
    setNotice(null);
    setResumeFailure(null);
    setRunOutcome(null);
    if (invalidRef.current?.purge) markInvalid(null);
    // Sunucuya gönderilen çözülmüş dönem ve saat üretim boyunca dondurulur; hafta sınırında kapak kaymaz.
    const { baslangic, bitis } = check.normalized.istek.donem;
    const submitted = { ...config, istek: { ...config.istek, donem: { baslangic, bitis } } };
    setGeneration({ startedAt: performance.now(), stages: {}, times: {}, error: null, config: submitted, now });
    setStage('olustur');
    announce('Rapor oluşturma başladı.');
    let acceptedId = null;
    let result = await streamStudioGeneration(submitted, {
      signal: controller.signal,
      sources: submittedSources,
      onAccepted: (id) => {
        if (request !== stageRequest.current || ownerRef.current !== owner) return;
        acceptedId = id;
        acceptedSourceNote.current = { draftId: id, note: submittedSources?.ekBilgi };
        rememberedGeneration = { owner, id, expiresAt: performance.now() + 60 * 60 * 1000 };
      },
      onStage: (stageEvent) => {
        // Evre yalnızca kendi üretiminin göstergesine yazılır; yerine yenisi başlayan üretiminki atılır.
        if (generationRef.current !== generationRun) return;
        const at = performance.now();
        setGeneration((current) => current && recordGenerationStage(current, stageEvent, at));
      }
    });
    if (request !== stageRequest.current || ownerRef.current !== owner) return;
    if (result.uncertain && result.draftId && !controller.signal.aborted) {
      const candidate = await loadStudioDraft(result.draftId, { signal: controller.signal });
      if (request !== stageRequest.current || ownerRef.current !== owner) return;
      const candidateInvalid = !candidate.ok && invalidFromFailure(candidate);
      if (!controller.signal.aborted && (candidate.ok || ['authorization', 'source'].includes(candidateInvalid?.kind))) {
        result = candidate;
      }
    }
    if (controller.signal.aborted) result = { ...result, ok: false, cancelled: true };
    if (!result.ok) {
      if (!result.uncertain && !result.cancelled && rememberedGeneration?.owner === owner && rememberedGeneration.id === acceptedId) {
        rememberedGeneration = null;
        if (acceptedSourceNote.current?.draftId === acceptedId) acceptedSourceNote.current = null;
      }
      const nextInvalid = invalidFromFailure(result);
      if (nextInvalid?.purge && (nextInvalid.kind !== 'source' || draftRef.current?.kimlik === acceptedId)) markInvalid(nextInvalid);
      const sourceFailure = !result.cancelled && generationSourceFailure(result);
      const selected = sourcesRef.current;
      const bound = draftRef.current?.kaynaklar;
      if (sourceFailure === 'kapali') {
        handleSourceFailure(result);
      } else if (submittedSources?.oturum) {
        const sameSession = submittedSources.oturum === selected.oturum;
        if (sourceFailure === 'oturum_yok') {
          if (sameSession) changeSources({ ...EMPTY_STUDIO_SOURCES, ekBilgi: selected.ekBilgi }, { unavailable: selected.oturum });
          else if (bound?.oturum === submittedSources.oturum) markInvalid({ kind: 'source', message: SOURCE_DRAFT_UNAVAILABLE, purge: true });
        } else if (sourceFailure === 'degisti' && sameSession) {
          changeSources({ ...selected, dogrulandi: false });
        }
      }
      if (draftRef.current && !invalidRef.current
        && !(result.code === 'STUDIO_GENERATION_SCOPE_CHANGED' && result.details?.neden === 'yetki')
        && (generationRun.background || (nextInvalid?.kind === 'source' && bound
          && (bound.oturum ?? null) === (submittedSources?.oturum ?? null)))) {
        await recheckDraft(draftRef.current, { signal: controller.signal.aborted ? undefined : controller.signal, request });
        if (request !== stageRequest.current || ownerRef.current !== owner) return;
      }
      if (result.code === 'STUDIO_GENERATION_SCOPE_CHANGED' && result.details?.neden === 'yetki' && draftRef.current) {
        const draftId = draftRef.current.kimlik;
        markInvalid({ kind: 'authorization', message: 'Önceki taslağın yetkisi yeniden doğrulanıyor.', purge: true });
        const rechecked = await loadStudioDraft(draftId, { signal: controller.signal });
        if (request !== stageRequest.current || ownerRef.current !== owner) return;
        if (rechecked.ok && !controller.signal.aborted) {
          adoptDraft(rechecked.taslak, rechecked.measuredAt, { restoreSources: false });
        } else {
          const failure = !controller.signal.aborted && !rechecked.ok ? invalidFromFailure(rechecked) : null;
          markInvalid({ kind: failure?.kind ?? 'authorization',
            message: failure?.message ?? 'Önceki taslağın yetkisi doğrulanamadı.', purge: true });
        }
      }
      generationRef.current = null;
      if (!invalidRef.current && draftRef.current && saveStateRef.current.error?.code !== 'STUDIO_EDIT_INVALID') void flushSave();
      setGeneration(null);
      setStage(sourceFailure || !draftRef.current || invalidRef.current?.kind === 'recheck' ? 'yapilandir' : 'duzenle');
      if (result.cancelled || controller.signal.aborted) {
        setRunOutcome({ kind: 'cancelled' });
        const title = result.uncertain ? 'Oluşturma isteği durduruldu' : 'Oluşturma iptal edildi';
        announce(title);
        setNotice({ ton: 'bilgi', baslik: title, draftId: result.draftId,
          metin: result.uncertain ? 'Bağlantı kesilmeden önce taslak kaydedilmiş olabilir. Yapılandırmanız korundu.'
            : 'Yapılandırmanız korundu. Hazır olduğunuzda yeniden oluşturabilirsiniz.' });
      } else {
        setRunOutcome({ kind: 'failed' });
        announce('Rapor oluşturulamadı.');
        const code = sourceFailure === 'degisti' && result.code !== 'SOURCE_MAPPING_UNKNOWN' ? 'SOURCE_SELECTION_CHANGED' : result.code;
        if (['STUDIO_ASSETS_UNAVAILABLE', 'STUDIO_MODEL_UNAVAILABLE'].includes(code)) setOptionsAttempt((attempt) => attempt + 1);
        const kept = result.retryable && !sourceFailure && !result.draftId && !invalidRef.current?.purge
          ? ` ${submittedSources ? 'Yapılandırmanız ve kaynaklarınız' : 'Yapılandırmanız'} duruyor. Yeniden denemek üretimi baştan başlatır.` : '';
        setNotice({ ton: 'hata', baslik: studioErrorTitle(code, result.details?.neden), metin: result.message + kept, secenekleriYenile: ['STUDIO_ASSETS_UNAVAILABLE', 'STUDIO_MODEL_UNAVAILABLE'].includes(code),
          yeniden: Boolean(result.retryable), draftId: result.draftId });
      }
      return;
    }
    generationRef.current = null;
    submittedSourceNote.current = { draftId: result.taslak.kimlik, note: submittedSources?.ekBilgi };
    if (!adoptDraft(result.taslak, result.measuredAt)) {
      setRunOutcome({ kind: 'failed' });
      setGeneration(null);
      setStage('yapilandir');
      setNotice({ ton: 'hata', baslik: studioErrorTitle('SOURCE_SELECTION_CHANGED'), metin: SOURCE_DRAFT_UNAVAILABLE });
      return;
    }
    configEdited.current = false;
    configChanges.current = new Map();
    structureEdits.current = {};
    updatePlacementScopePending(false);
    placementDecided.current = new Map();
    sourcesEdited.current = false;
    sourceSelectionEdited.current = false;
    if (rememberedPlacement?.owner === owner) rememberedPlacement = null;
    installConfig(result.taslak.yapilandirma, draftPlacementSession(result.taslak) ?? submittedSources?.oturum ?? null);
    if (options.data?.yapiBasliklari === null) setOptionsAttempt((attempt) => attempt + 1);
    setGeneration(null);
    setRunOutcome({ kind: 'ready', draftId: result.taslak.kimlik });
    setArrivedDraft(result.taslak.kimlik);
    setStage('duzenle');
    announce('Rapor taslağı hazır. Düzenleme aşamasındasınız.');
  }, [config, now, options.data, placementSession, adoptDraft, announce, changeSources, flushSave, handleSourceFailure, installConfig, markInvalid, owner, ownerRef, recheckDraft, updatePlacementScopePending]);

  const cancelGeneration = useCallback(() => generationRef.current?.controller.abort(), []);

  // Yalnızca açık sonuç ve hâlâ geçerli taslak hazır sayılır; iptal veya süre dolumu işareti temizler.
  const generating = generation !== null || preparing;
  const readyDraftValid = runOutcome?.kind === 'ready' && Boolean(draft) && draft.kimlik === runOutcome.draftId && !invalid;
  useEffect(() => {
    if (generating) onRunChange('running');
    else if (active) {
      onRunChange(null);
      if (runOutcome) setRunOutcome(null);
    } else if (readyDraftValid) onRunChange('ready');
    else if (runOutcome?.kind === 'failed') onRunChange('failed');
    else onRunChange(null);
  }, [active, generating, onRunChange, readyDraftValid, runOutcome]);
  useEffect(() => () => onRunChange(null), [onRunChange]);

  // Gönderilmemiş ek bilgi, süren belge yüklemesi, kayıt veya Word indirmesi varken gezinme Stüdyoyu sökmez.
  const hasUnsavedNote = Boolean(options.data?.kaynaklar?.durum === 'acik' && sources.ekBilgi?.trim()
    && (sourcesEdited.current || !draft));
  const retained = Boolean(reviewPending || restoring || withdrawing || configEdited.current || downloading || sources.yukleniyor || hasUnsavedNote || saveState.pending || saveState.saving);
  useEffect(() => {
    onRetainChange(retained);
  }, [onRetainChange, retained]);
  useEffect(() => () => onRetainChange(false), [onRetainChange]);

  // Arka planda bağlı kalmış bir taslağa dönüldüğünde yetki ve geçerlilik sunucudan yeniden doğrulanır.
  const wasActiveRef = useRef(active);
  const returningToDraft = !wasActiveRef.current && active && Boolean(draft) && !invalid
    && !generation && !preparing && !resumePending;
  useEffect(() => {
    const wasActive = wasActiveRef.current;
    wasActiveRef.current = active;
    if (!active && preparingGeneration.current) leftDuringPreparation.current = true;
    if (!active && generationRef.current) generationRef.current.background = true;
    if (!wasActive && active && draftRef.current && !invalidRef.current
      && !generationRef.current && !preparingGeneration.current && !resumePendingRef.current) {
      if (!restoreRef.current) loadRef.current?.abort();
      const controller = new AbortController();
      loadRef.current = controller;
      void recheckDraft(draftRef.current, { signal: controller.signal, request: ++stageRequest.current, resume: false });
    }
  }, [active, recheckDraft]);

  const recoverGeneration = useCallback(async (draftId) => {
    if (generationRef.current || preparingGeneration.current || discardRef.current || restoreRef.current || sourcesRef.current.yukleniyor) return;
    const request = ++stageRequest.current;
    if (draftRef.current && docRef.current !== savedDocRef.current && !await flushSave()) {
      if (request !== stageRequest.current || !mounted.current || ownerRef.current !== owner || invalidRef.current?.purge) return;
      const unsavable = saveStateRef.current.conflictVersion !== null
        || saveStateRef.current.error?.code === 'STUDIO_EDIT_INVALID';
      if (!unsavable || !window.confirm('Önceki taslağın kaydedilemeyen düzenlemeleri bırakılacak. Yeni taslak açılsın mı?')) return;
    }
    const previousDocument = docRef.current;
    const selectionEpoch = sourceSelectionEpoch.current;
    if (request !== stageRequest.current || !mounted.current || ownerRef.current !== owner || sourcesRef.current.yukleniyor) return;
    loadRef.current?.abort();
    const controller = new AbortController();
    loadRef.current = controller;
    try {
      const result = await openDraft(draftId, { signal: controller.signal, purpose: 'generation', canAdopt: () =>
        request === stageRequest.current && docRef.current === previousDocument && !sourcesRef.current.yukleniyor
        && sourceSelectionEpoch.current === selectionEpoch
      });
      if (result?.ok && draftRef.current?.kimlik === draftId) {
        resumeFailed.current = false;
        setResumeFailure(null);
        setNotice(null);
        announce('Üretime ait taslak açıldı.');
      } else if (resumePendingRef.current && loadRef.current === controller && !controller.signal.aborted) {
        resumeFailed.current = true;
        setResumeFailure({ message: 'Kayıtlı taslağın kaynak kararları doğrulanamadı.' });
      }
    } finally {
      if (loadRef.current === controller && !controller.signal.aborted) {
        resumePendingRef.current = false;
        setResumePending(false);
      }
    }
  }, [announce, flushSave, openDraft, owner, ownerRef]);

  // ---- inceleme, onay, indirme
  const isCurrent = useCallback((current) => mounted.current && current && !invalidRef.current && !discardRef.current
    && draftRef.current?.kimlik === current.kimlik && ownerRef.current === owner, [owner, ownerRef]);

  // Onay ve inceleme aynı kuyrukta yürür; geç gelen yanıt sonraki inceleme değişikliğini geri alamaz.
  const queueReview = useCallback((operation) => {
    setReviewPending(true);
    const pending = reviewChain.current.then(operation, operation).finally(() => {
      if (reviewChain.current === pending && mounted.current) setReviewPending(false);
    });
    reviewChain.current = pending;
    return pending;
  }, []);
  const setReviewed = useCallback((sectionId, reviewed, version, onConfirmed) => {
    const lifecycle = draftLifecycle.current;
    return queueReview(async () => {
      if (draftLifecycle.current !== lifecycle) return false;
      const current = await flushSave();
      if (!isCurrent(current) || current.incelemeEski || current.surum !== version || draftLifecycle.current !== lifecycle || restoreRef.current) return false;
      const result = await saveStudioDraft(current.kimlik, {
        surum: version, incelemeSurumu: current.incelemeSurumu, inceleme: [{ bolum: sectionId, incelendi: reviewed }]
      });
      const stillCurrent = () => isCurrent(current) && draftLifecycle.current === lifecycle
        && draftRef.current.surum === version && draftRef.current.incelemeSurumu === current.incelemeSurumu;
      if (!isCurrent(current) || draftLifecycle.current !== lifecycle) return false;
      if (!result.ok && invalidFromFailure(result)) { handleFailure(result); return false; }
      if (!stillCurrent()) return false;
      if (!result.ok) {
        if (!isUncertainWrite(result) && result.code !== 'STUDIO_VERSION_CONFLICT') {
          handleFailure(result, 'review');
          return false;
        }
        const checked = await loadStudioDraft(current.kimlik);
        if (!isCurrent(current) || draftLifecycle.current !== lifecycle) return false;
        if (!checked.ok && invalidFromFailure(checked)) { handleFailure(checked); return false; }
        if (!stillCurrent()) return false;
        const confirmed = checked.taslak;
        if (confirmed?.surum === version && confirmed.incelemeSurumu >= current.incelemeSurumu
          && confirmed.bolumler.some((section) => section.kimlik === sectionId && section.incelendi === reviewed)) {
          installDraft(mergeStatus(draftRef.current, { ...confirmed, kalanMs: undefined }));
        } else {
          const diverged = confirmed && (confirmed.surum !== version || confirmed.incelemeSurumu > current.incelemeSurumu);
          handleFailure(diverged ? { code: 'STUDIO_VERSION_CONFLICT' } : result, 'review');
          return false;
        }
      } else {
        if (version !== result.durum.surum) return false;
        installDraft(mergeStatus(draftRef.current, result.durum));
      }
      setNotice((previous) => previous?.operation === 'review' ? null : previous);
      onConfirmed?.(draftRef.current.bolumler);
      return true;
    });
  }, [flushSave, handleFailure, installDraft, isCurrent, queueReview]);

  // İşaretli iddia kaydı kararı: yönetici kaydı inceleyip kararını onaylar ya da geri alır (inceleme kuyruğunda).
  const setIssueKept = useCallback((issueId, keep, version) => {
    const lifecycle = draftLifecycle.current;
    const key = `${lifecycle}/${version}/${issueId}`;
    const pending = pendingIssueDecisions.current;
    if (pending.has(key)) return Promise.resolve(false);
    pending.add(key);
    return queueReview(async () => {
      if (draftLifecycle.current !== lifecycle) return false;
      const current = await flushSave();
      if (!isCurrent(current) || current.incelemeEski || current.surum !== version || draftLifecycle.current !== lifecycle || restoreRef.current) return false;
      if (hasIssueDecision(current, issueId, keep)) return true;
      const result = await saveStudioDraft(current.kimlik, {
        surum: version, incelemeSurumu: current.incelemeSurumu, sorunKararlari: [{ kimlik: issueId, korundu: keep }]
      });
      const stillCurrent = () => isCurrent(current) && draftLifecycle.current === lifecycle
        && draftRef.current.surum === version && draftRef.current.incelemeSurumu === current.incelemeSurumu;
      if (!isCurrent(current) || draftLifecycle.current !== lifecycle) return false;
      if (!result.ok && invalidFromFailure(result)) { handleFailure(result); return false; }
      const reportRejected = () => {
        if (!result.ok && !hasIssueDecision(draftRef.current, issueId, keep)) {
          const message = 'İşaret kararı kaydedilemedi. Güncel taslakta yeniden deneyin.';
          setNotice({ ton: 'uyari', baslik: 'İşaret kararı uygulanmadı', metin: message, operation: 'review' });
          announce(message);
        }
        return false;
      };
      if (!stillCurrent()) return reportRejected();
      if (!result.ok) {
        if (!isUncertainWrite(result) && result.code !== 'STUDIO_VERSION_CONFLICT') {
          handleFailure(result, 'review');
          return false;
        }
        const checked = await loadStudioDraft(current.kimlik);
        if (!isCurrent(current) || draftLifecycle.current !== lifecycle) return false;
        if (!checked.ok && invalidFromFailure(checked)) { handleFailure(checked); return false; }
        if (!stillCurrent()) return reportRejected();
        const confirmed = checked.taslak;
        if (confirmed?.surum !== version || confirmed.incelemeSurumu < current.incelemeSurumu || !hasIssueDecision(confirmed, issueId, keep)) {
          const diverged = confirmed && (confirmed.surum !== version || confirmed.incelemeSurumu > current.incelemeSurumu);
          handleFailure(diverged ? { code: 'STUDIO_VERSION_CONFLICT' } : result, 'review');
          return false;
        }
        installDraft(mergeStatus(draftRef.current, { ...confirmed, kalanMs: undefined }));
      } else {
        if (version !== result.durum.surum) return false;
        installDraft(mergeStatus(draftRef.current, result.durum));
      }
      if (!hasIssueDecision(draftRef.current, issueId, keep)) return false;
      setNotice((previous) => previous?.operation === 'review' ? null : previous);
      const component = draftRef.current?.sorunluIddialar?.find((issue) => issue.kimlik === issueId)?.tur === 'bilesen';
      announce(component
        ? (keep ? 'Bileşenin rapor dışında bırakılması onaylandı.' : 'Bileşen kararı geri alındı.')
        : (keep ? 'İşaretli ifade incelendi ve korundu.' : 'İfadenin koruma kararı geri alındı.'));
      return true;
    }).finally(() => pending.delete(key));
  }, [announce, flushSave, handleFailure, installDraft, isCurrent, queueReview]);

  const approve = useCallback((version, reviewVersion, focusOrigin) => {
    const lifecycle = draftLifecycle.current;
    const request = stageRequest.current;
    return queueReview(async () => {
      if (draftLifecycle.current !== lifecycle) return false;
      const current = await flushSave();
      if (!isCurrent(current) || current.incelemeEski || current.surum !== version || current.incelemeSurumu !== reviewVersion
        || draftLifecycle.current !== lifecycle || restoreRef.current) return false;
      const result = await approveStudioDraft(current.kimlik, { surum: version, incelemeSurumu: reviewVersion, beyan: true });
      if (!isCurrent(current) || draftLifecycle.current !== lifecycle) return false;
      if (!result.ok && invalidFromFailure(result)) { handleFailure(result); return false; }
      const latest = draftRef.current;
      if (restoreRef.current || latest.surum !== version || latest.incelemeSurumu !== reviewVersion) return false;
      if (!result.ok) {
        if (result.code === 'STUDIO_REVIEW_INCOMPLETE' && Array.isArray(result.details?.bolumler)) {
          const pending = new Set(result.details.bolumler);
          const reviewable = new Set(latest.belge.bolumler.filter((section) => section.bloklar.length).map((section) => section.kimlik));
          installDraft(mergeStatus(latest, {
            surum: version, durum: 'taslak', onay: null,
            bolumler: latest.bolumler.map((section) => ({ ...section, incelendi: reviewable.has(section.kimlik) && !pending.has(section.kimlik) }))
          }));
        }
        handleFailure(result, 'approval');
        return false;
      }
      if (version !== result.durum.surum) return false;
      installDraft(mergeStatus(latest, result.durum));
      setNotice((previous) => previous?.operation === 'approval' ? null : previous);
      if (generationRef.current || request !== stageRequest.current || docRef.current !== savedDocRef.current) return true;
      announce('Rapor onaylandı. İndirme aşamasına geçebilirsiniz.');
      focusDownload.current = Boolean(focusOrigin && focusOrigin.ownerDocument.activeElement === focusOrigin);
      setStage('indir');
      return true;
    });
  }, [announce, flushSave, handleFailure, installDraft, isCurrent, queueReview]);

  const reloadDraft = useCallback(async ({ replacingContent = false, discardConflict = false, minimumVersion = 0, operation } = {}) => {
    let current = draftRef.current;
    if (!isCurrent(current)) return false;
    if (docRef.current !== savedDocRef.current) {
      if (discardConflict) {
        if (!window.confirm('Kaydedilmemiş değişiklikler silinecek. Güncel taslak yüklensin mi?')) return false;
      } else {
        current = await flushSave();
        if (!isCurrent(current)) return false;
      }
    }
    loadRef.current?.abort();
    const controller = new AbortController();
    loadRef.current = controller;
    const document = docRef.current;
    const lifecycle = draftLifecycle.current;
    const result = await openDraft(current.kimlik, {
      signal: controller.signal, minimumVersion, preserveMatchingDocument: replacingContent, operation, canAdopt: () =>
        isCurrent(current) && draftLifecycle.current === lifecycle && docRef.current === document
        && draftRef.current.surum === current.surum && (replacingContent || draftRef.current.incelemeSurumu === current.incelemeSurumu)
    });
    return result?.ok ? result.taslak : null;
  }, [flushSave, isCurrent, openDraft]);

  const download = useCallback(async ({ signal, onApprovalRecheck } = {}) => {
    const request = stageRequest.current;
    const current = await flushSave();
    if (signal?.aborted) return null;
    if (!isCurrent(current) || current.durum !== 'onaylandi') {
      return { ok: false, message: 'İndirmek için son değişiklikleri kaydedip raporu yeniden onaylayın.' };
    }
    const lifecycle = draftLifecycle.current;
    const result = await downloadStudioDocument(current.kimlik, current.surum, { signal, incelemeSurumu: current.incelemeSurumu });
    if (result.ok && isCurrent(current) && draftLifecycle.current === lifecycle && draftRef.current.surum === current.surum) {
      const live = draftRef.current;
      installDraft({ ...live, kayitlarDegisti: snapshotState(live, result) });
    }
    if (!result.ok && isCurrent(current)) {
      if (['STUDIO_NOT_APPROVED', 'STUDIO_VERSION_CONFLICT', 'STUDIO_EXPORT_RECHECK'].includes(result.code)) {
        onApprovalRecheck?.();
        const reloaded = await reloadDraft();
        if (!reloaded && isCurrent(current) && draftLifecycle.current === lifecycle && draftRef.current.surum === current.surum
          && draftRef.current.incelemeSurumu === current.incelemeSurumu) {
          if (result.code !== 'STUDIO_VERSION_CONFLICT') {
            const latest = draftRef.current;
            const sections = latest.bolumler.map((section) => ({ ...section, incelendi: false }));
            installDraft({ ...mergeStatus(latest, { surum: latest.surum, durum: 'taslak', onay: null, bolumler: sections }), incelemeEski: true });
            setNotice({ ton: 'uyari', baslik: studioErrorTitle(result.code), metin: result.message });
          } else handleFailure(result);
        } else if (reloaded && !signal?.aborted && request === stageRequest.current) {
          setNotice({ ton: 'uyari', baslik: studioErrorTitle(result.code), metin: result.message });
          announce('Belge indirilemedi. İnceleme aşamasına dönüldü.');
          setStage('incele');
        }
      } else if (!signal?.aborted || invalidFromFailure(result)) handleFailure(result, 'download');
    }
    return result;
  }, [announce, flushSave, handleFailure, installDraft, isCurrent, reloadDraft]);

  const restoreRevision = useCallback(async (surum) => {
    if (restoreRef.current) return;
    stageRequest.current += 1;
    let complete;
    restoreRef.current = new Promise((resolve) => { complete = resolve; });
    setRestoring(true);
    try {
      const current = await flushSave();
      if (!isCurrent(current)) return;
      if (!current.revizyonlar.some((revision) => revision.surum === surum)) {
        setNotice({ ton: 'uyari', baslik: 'Sürüm artık mevcut değil', metin: 'Güncel geçmiş listesinden başka bir sürüm seçin.' });
        return;
      }
      if (!window.confirm(`Sürüm ${surum} geri yüklensin mi? İçerik değişirse yeni bir sürüm oluşturulur ve değişen bölümlerin incelemesi düşer.`)) return;
      const result = await saveStudioDraft(current.kimlik, { surum: current.surum, geriYukle: surum });
      if (!isCurrent(current)) return;
      if (!result.ok && !isUncertainWrite(result)) { handleFailure(result, 'restore'); return; }
      const reloaded = await reloadDraft({ replacingContent: true, minimumVersion: result.ok ? result.durum.surum : current.surum, operation: 'restore' });
      if (reloaded) {
        if (!result.ok) {
          announce('Geri yükleme yanıtı alınamadı. Sunucudaki güncel taslak açıldı.');
          handleFailure(result, 'restore');
        } else if (reloaded.surum > result.durum.surum) {
          const message = `Geri yükleme doğrulandı. Ardından kaydedilen daha yeni sürüm ${reloaded.surum} açıldı.`;
          setNotice({ ton: 'bilgi', baslik: 'Daha yeni sürüm açıldı', metin: message, operation: 'restore' });
          announce(message);
        } else {
          setNotice((previous) => previous?.operation === 'restore' ? null : previous);
          announce(result.durum.surum === current.surum
            ? 'Seçilen sürüm güncel içerikle aynı. Yeni sürüm oluşturulmadı.' : `Sürüm ${surum} geri yüklendi.`);
        }
      } else if (isCurrent(current)) {
        setSaveState((state) => ({ ...state, conflictVersion: current.surum }));
      }
    } finally {
      complete();
      restoreRef.current = false;
      setRestoring(false);
    }
  }, [flushSave, handleFailure, isCurrent, reloadDraft, announce, setSaveState]);

  // Kalan hak yalnız azalır, her yanıttan işlenir. Kayıt durumu ise yalnız ekrandaki sürüme aitse alınır.
  const updateRefinementQuota = useCallback((draftId, quota, status = {}) => {
    const current = draftRef.current;
    if (!isCurrent(current) || current.kimlik !== draftId) return;
    const sameVersion = (status.taslakSurumu ?? status.surum) === current.surum;
    quota = Math.min(quota, current.model.kalanDuzeltme);
    installDraft({ ...current, kayitlarDegisti: sameVersion ? snapshotState(current, status) : current.kayitlarDegisti, model: { ...current.model, kalanDuzeltme: quota, duzeltmeCagrisi: current.model.duzeltmeCagrisi + current.model.kalanDuzeltme - quota } });
  }, [installDraft, isCurrent]);

  const refreshRefinementQuota = useCallback(async (id) => {
    const current = draftRef.current;
    if (!isCurrent(current) || current.kimlik !== id) return;
    const result = await loadStudioDraft(id);
    if (!isCurrent(current)) return;
    // Beklerken taslağın durumu yenilendiyse bu okuma eskimiştir; yalnız kalan hakkı ve geri dönmeyen değişiklik bilgisi geçerlidir.
    if (result.ok) updateRefinementQuota(id, result.taslak.model.kalanDuzeltme, draftRef.current === current || result.taslak.kayitlarDegisti ? result.taslak : {});
    else if (invalidFromFailure(result)) handleFailure(result);
  }, [handleFailure, isCurrent, updateRefinementQuota]);

  const changeConfig = useCallback(async (requested, presetId = null, requestedFields = []) => {
    if (discardRef.current || consentWithdrawals.has(account)) return;
    if (config.sunum.bilesenler?.bolumler.length && !requested.sunum.bilesenler
      && !window.confirm('Akıllı bileşenler kapatılırsa bölüm biçimi tercihleri silinecek. Devam edilsin mi?')) return;
    const conflicts = sectionPresentationConflicts(requested.sunum.bilesenler?.bolumler, {
      gorseller: requested.sunum.gorseller, oncekiGorseller: config.sunum.gorseller
    });
    if (conflicts.length && !window.confirm(`Genel sunum değişirse ${conflicts.length} bölümün görsel bileşen tercihleri daralacak. Devam edilsin mi?`)) return;
    let next = reconcileStudioComponents(requested);
    const scopeChanged = !samePlacementScope(config.istek.kapsam, next.istek.kapsam);
    const current = draftRef.current;
    const selectedSession = sourcesRef.current.oturum;
    const targetScope = next.istek.kapsam;
    const targetDraft = current?.kimlik ?? (rememberedPlacement?.owner === owner ? rememberedPlacement.draftId : null);
    const sourceSession = placementSession ?? selectedSession;
    const scopedDecision = (id) => placementDecided.current.get(placementDecisionKey(targetScope, id, id === REPORT_SOURCE_NOTE_ID ? null : sourceSession));
    if (scopeChanged) {
      const previous = structureInput(next).kaynak_esleme ?? [];
      const knownSources = new Set([REPORT_SOURCE_NOTE_ID, ...(sourcesRef.current.belgeKimlikleri ?? []), ...previous.map(({ kaynak }) => kaynak)]);
      const restored = [...knownSources].flatMap((id) => localSourcePlacement(next, placementDecided.current, id, sourceSession, targetDraft));
      const inherited = previous.filter(({ kaynak }) => !scopedDecision(kaynak));
      if (inherited.length && !window.confirm('Kapsam değişiyor. Kaynak yerleşimi kararları yeni kapsamda da kullanılsın mı?')) return;
      next = withSourceMapping(dropSourceMappings(next, previous.map(({ kaynak }) => kaynak)), [...restored, ...inherited]);
    }
    const nextMappings = structureInput(next).kaynak_esleme ?? [];
    stageRequest.current += 1;
    // Yapılandırma düzeni taslak okumasının sahibi değildir. Dönüş denetimi tamamlanır.
    if (current?.yapilandirma.istek.notlar === 'dahil' && config.istek.notlar === 'dahil' && next.istek.notlar !== 'dahil') {
      if (!window.confirm('Görev notu rızasını geri çekmek, notlarla hazırlanmış mevcut taslağı siler. Devam edilsin mi?')) return;
      discardRef.current = current.kimlik;
      if (invalidRef.current?.kind === 'recheck') {
        markInvalid({ ...invalidRef.current, pending: false, message: 'Rıza işlemi sonrasında taslak yeniden doğrulanmalı.' });
      }
      setWithdrawing(true);
      const promise = discardStudioDraft(current.kimlik, { reason: 'riza_geri_cekildi' }).then((result) => {
        if (result.ok) {
          if (rememberedDraft?.owner === owner && rememberedDraft.id === current.kimlik) rememberedDraft = null;
          if (navigationSave?.owner === owner && navigationSave.id === current.kimlik) clearNavigationSave(navigationSave);
        }
        return result;
      }).finally(() => consentWithdrawals.delete(account));
      consentWithdrawals.set(account, { id: current.kimlik, promise });
      const result = await promise;
      discardRef.current = null;
      if (!mounted.current || ownerRef.current !== owner) return;
      setWithdrawing(false);
      setNotice(consentNotice(result));
      if (!result.ok) {
        if (docRef.current !== savedDocRef.current) {
          clearTimeout(saveTimer.current);
          saveTimer.current = setTimeout(flushSave, SAVE_DEBOUNCE_MS);
        }
        return;
      }
      markInvalid({ kind: 'consent', message: 'Görev notu rızası geri çekildi.', purge: true });
      markInvalid(null);
    }
    configEdited.current = true;
    const preset = STUDIO_PRESETS.find(({ kimlik }) => kimlik === presetId)?.ayarlar;
    const monthly = preset?.istek.rapor_turu === 'aylik';
    for (const key of CONFIG_GROUPS) {
      const fields = new Map(configChanges.current.get(key));
      for (const field of new Set([...Object.keys(config[key]), ...Object.keys(next[key])])) {
        if (key === 'yazim' && field === 'kapali_bolumler') continue;
        if (JSON.stringify(config[key][field]) !== JSON.stringify(next[key][field])) fields.set(field, next[key][field]);
      }
      for (const field of Object.keys(preset?.[key] ?? {})) {
        if (field !== 'kapali_bolumler') fields.set(field, next[key][field]);
      }
      if (key === 'istek') {
        for (const field of requestedFields) fields.set(field, next.istek[field]);
        if (monthly) fields.set('donem', undefined);
      }
      // Açık "tümü" tercihi daraltma sonrasında aynı kalır. Onaylanan sunumu aynı taslakla birlikte geri yükle.
      if (key === 'sunum' && conflicts.length && current) fields.set('bilesenler', next.sunum.bilesenler);
      configChanges.current.set(key, fields);
    }
    const beforeStructure = structureInput(config);
    const afterStructure = structureInput(next);
    const autoPromoted = beforeStructure.kip !== 'ozel' && afterStructure.kip === 'ozel' && nextMappings.some(({ karar }) => karar === 'ata');
    const edits = { ...structureEdits.current };
    if (preset && !studioPresetKeepsClosedSections(config, options.data?.yapiBasliklari)) {
      edits.resetVisibility = {
        smartReset: Boolean(edits.smartReset),
        approach: edits.approach ? beforeStructure.yaklasim : undefined,
        // Hazır ayar seçildiği andaki başlık düzenlemeleri; sonraki düzenlemeler geriye dönük uygulanmaz.
        titles: new Map(edits.titles ?? [])
      };
      edits.visibilityBeforeReset = new Map([...(edits.visibilityBeforeReset ?? []), ...(edits.visibility ?? [])]);
      edits.visibility = new Map();
    } else if (config.yazim.kapali_bolumler !== next.yazim.kapali_bolumler) {
      const previous = new Set(config.yazim.kapali_bolumler);
      const current = new Set(next.yazim.kapali_bolumler);
      const visibility = new Map(edits.visibility);
      for (const id of new Set([...previous, ...current])) {
        if (previous.has(id) !== current.has(id)) visibility.set(id, !current.has(id));
      }
      edits.visibility = visibility;
    }
    if (beforeStructure.yaklasim !== afterStructure.yaklasim) edits.approach = true;
    if (beforeStructure.kip !== afterStructure.kip && !autoPromoted) {
      edits.mode = afterStructure.kip;
      if (edits.mode === 'akilli') edits.smartReset = true;
    }
    // Son atama kaldırılmış olsa da açık biçim tercihi özelleştirilmiş yapıya bağlıdır.
    if (next.sunum.bilesenler?.bolumler.length && next.sunum.bilesenler !== config.sunum.bilesenler) edits.mode = 'ozel';
    if (beforeStructure.bolumler !== afterStructure.bolumler && afterStructure.bolumler) {
      const before = structureSections(config);
      const after = afterStructure.bolumler;
      const previousById = new Map(before.map((section) => [section.kimlik, section]));
      const added = after.filter(({ kimlik }) => REPORT_CUSTOM_SECTION_ID.test(kimlik) && !before.some((section) => section.kimlik === kimlik));
      if (added.length) edits.newCustom = new Set([...(edits.newCustom ?? []), ...added.map(({ kimlik }) => kimlik)]);
      edits.layout ||= before.length !== after.length || before.some(({ kimlik, rol, amac }, i) =>
        kimlik !== after[i].kimlik || rol !== after[i].rol || amac !== after[i].amac);
      const retainedIds = new Set(after.map(({ kimlik }) => kimlik));
      edits.titles = new Map([...(edits.titles ?? [])].filter(([id]) => retainedIds.has(id)));
      for (const { kimlik, baslik } of after) {
        if (previousById.has(kimlik) && previousById.get(kimlik).baslik !== baslik) edits.titles.set(kimlik, baslik ?? '');
      }
    } else if (!afterStructure.bolumler) {
      edits.layout = false;
      edits.titles = new Map();
    }
    if (monthly) edits.resetComparison = true;
    else if (config.istek.karsilastirma !== next.istek.karsilastirma || config.istek.karsilastirma_donemi !== next.istek.karsilastirma_donemi) edits.resetComparison = false;
    structureEdits.current = edits;
    const decisions = (value) => new Map((structureInput(value).kaynak_esleme ?? []).map((entry) => [entry.kaynak, placementMappingKey(entry)]));
    const [before, after] = [decisions(config), decisions(next)];
    const decided = new Map(placementDecided.current);
    const hadDocumentPlacement = staleSourceMappings(config, [REPORT_SOURCE_NOTE_ID]).length > 0;
    const hasDocumentPlacement = staleSourceMappings(next, [REPORT_SOURCE_NOTE_ID]).length > 0;
    const documentSession = hadDocumentPlacement ? placementSession : selectedSession;
    // Silinen özel bölüme bağlı kararlar aynı kimlikle yeniden oluşturulan bölüme aktarılmaz; hedef yeniden seçilir.
    const nextSectionIds = new Set(structureSections(next).map(({ kimlik }) => kimlik));
    const removedCustom = new Set(structureSections(config).map(({ kimlik }) => kimlik)
      .filter((id) => REPORT_CUSTOM_SECTION_ID.test(id) && !nextSectionIds.has(id)));
    const revertedToSmart = beforeStructure.kip !== 'akilli' && afterStructure.kip === 'akilli';
    for (const [key, decision] of decided) {
      const mapping = decision.mapping;
      if (mapping?.karar !== 'ata') continue;
      const note = mapping.kaynak === REPORT_SOURCE_NOTE_ID;
      const inContext = !scopeChanged && (note || (documentSession && documentSession === selectedSession))
        && key === placementDecisionKey(targetScope, mapping.kaynak, note ? null : documentSession);
      if (revertedToSmart && inContext) {
        decided.set(key, { ...decision, mapping: null, targets: [] });
      } else if (decision.draftId === targetDraft && decision.targets.length
        && JSON.stringify(decision.targets) === JSON.stringify(placementCustomTargets(config, [mapping]))) {
        if (mapping.bolumler?.some((id) => removedCustom.has(id))) {
          decided.set(key, { ...decision, mapping: { ...mapping, bolumler: [] }, targets: [] });
        } else {
          decided.set(key, { ...decision, targets: placementCustomTargets(next, [mapping]) });
        }
      }
    }
    for (const id of new Set([...before.keys(), ...after.keys()])) {
      if (before.get(id) !== after.get(id) || (scopeChanged && after.has(id))) {
        const scope = after.has(id) ? next.istek.kapsam : config.istek.kapsam;
        const session = id === REPORT_SOURCE_NOTE_ID ? null : documentSession;
        if (!session || after.has(id) || session === sourcesRef.current.oturum || revertedToSmart) {
          if (!scopeChanged || after.has(id)) {
            const mapping = nextMappings.find(({ kaynak }) => kaynak === id) ?? null;
            decided.set(placementDecisionKey(scope, id, session), {
              scope: placementScopeKey(scope), mapping, draftId: targetDraft, targets: mapping ? placementCustomTargets(next, [mapping]) : []
            });
          }
        }
      }
    }
    placementDecided.current = decided;
    // Eksik kararlar kaynak bazında geri gelir; başka bir kaynağın ataması kalsa da geri yükleme atlanmaz. Farklı
    // oturumun belge atamaları tek yapılandırmada karıştırılmaz.
    const restorable = (!hasDocumentPlacement || documentSession === selectedSession)
      && ((hadDocumentPlacement && documentSession !== selectedSession)
        || (scopeChanged && current && samePlacementScope(next.istek.kapsam, current.yapilandirma.istek.kapsam)));
    const restored = restorable ? savedSourcePlacements(next, current, selectedSession, decided, edits) : [];
    const local = restorable && selectedSession ? (sourcesRef.current.belgeKimlikleri ?? []).flatMap((id) =>
      localSourcePlacement(next, decided, id, selectedSession, targetDraft)) : [];
    const nextConfig = withSourceMapping(next, [...local, ...restored]);
    const nextSession = hasDocumentPlacement ? documentSession
      : staleSourceMappings(nextConfig, [REPORT_SOURCE_NOTE_ID]).length ? selectedSession : null;
    if (restored.length && !samePlacementScope(next.istek.kapsam, current.yapilandirma.istek.kapsam)) updatePlacementScopePending(true);
    else if (scopeChanged || !(structureInput(nextConfig).kaynak_esleme ?? []).length) updatePlacementScopePending(false);
    installConfig(nextConfig, nextSession);
    const pendingLayout = edits.mode || edits.layout || edits.approach || edits.titles?.size || edits.visibility?.size || edits.resetVisibility;
    if (owner !== null && (pendingLayout || configChanges.current.get('sunum')?.has('bilesenler') || nextMappings.length || restored.length || decided.size || placementScopePendingRef.current)) {
      rememberPlacement(owner, nextConfig, nextSession, decided, edits, configChanges.current, placementScopePendingRef.current,
        current?.kimlik ?? rememberedPlacement?.draftId);
    } else if (rememberedPlacement?.owner === owner) rememberedPlacement = null;
  }, [account, config, flushSave, installConfig, markInvalid, options.data?.yapiBasliklari, owner, ownerRef, placementSession, updatePlacementScopePending]);

  const applyPreset = useCallback((presetId) => changeConfig(applyStudioPreset(config, presetId, options.data?.yapiBasliklari), presetId),
    [changeConfig, config, options.data?.yapiBasliklari]);

  const unverifiedSourcePlacement = Boolean(resumeFailure && options.data?.kaynaklar?.durum === 'acik');
  const draftConfig = draft?.yapilandirma;
  const submittedNote = submittedSourceNote.current?.draftId === draft?.kimlik ? submittedSourceNote.current?.note : null;
  const dirtyConfig = Boolean(draftConfig && (!sameStudioConfig(draftConfig, config, { now: new Date(now), structureHeadings: options.data?.yapiBasliklari })
    || (options.data?.kaynaklar?.durum === 'acik' && studioSourcesDiffer(sources, draft.kaynaklar, submittedNote, draft.yapi?.haricKaynaklar ?? [], draft.yerlesimOturumu))));
  const conflict = saveState.conflictVersion !== null;
  // Onaylı taslak da düzenlenebilir: ilk içerik değişikliği sunucuda onayı düşürür.
  const readOnly = Boolean(invalid || withdrawing || restoring || conflict);
  const verifyingDraftSources = stage === 'yapilandir' && Boolean(draft?.kaynaklar?.oturum)
    && sources.oturum === draft.kaynaklar.oturum && !sources.dogrulandi;
  const availability = stageAvailability({ draft, generating: Boolean(generation), restoring,
    blocked: Boolean(withdrawing || sources.yukleniyor || verifyingDraftSources || invalid), readOnly });
  const done = completedStages({ draft, stage, invalid, generating: Boolean(generation) });
  const status = draftStatus({ draft, doc, savedDoc: savedDocRef.current, invalid, generating: Boolean(generation), dirtyConfig });

  const goTo = useCallback((next, origin) => {
    if (!availability[next] || generationRef.current || restoreRef.current || sourcesRef.current.yukleniyor) return;
    const request = ++stageRequest.current;
    const select = (target) => {
      if (stage === 'duzenle' && target !== stage && dismissForm.current?.() === false) return;
      stageFocusOrigin.current = origin && document.activeElement === origin ? origin : null;
      if (target === 'yapilandir' && stage !== 'yapilandir' && sourcesRef.current.oturum) {
        changeSources({ ...sourcesRef.current, dogrulandi: false });
      }
      setStage(target);
    };
    if ((next === 'incele' && !invalidRef.current && saveStateRef.current.conflictVersion === null) || next === 'indir') {
      void flushSave().then((saved) => {
        if (!saved && request === stageRequest.current && docRef.current && !saveStateRef.current.error) {
          const missing = missingNarrative(docRef.current, draftRef.current);
          if (missing) announce(`“${missing.baslik}” bölümüne başlık dışında gövde metni ekleyin.`);
        }
        if (request !== stageRequest.current || !isCurrent(saved) || generationRef.current || sourcesRef.current.yukleniyor) return;
        select(next === 'indir' && draftRef.current.durum !== 'onaylandi' ? 'incele' : next);
      });
      return;
    }
    select(next);
  }, [announce, availability, changeSources, flushSave, isCurrent, stage]);

  const missing = doc && saveState.pending && missingNarrative(doc, draft);
  const recheckingDraft = invalid?.kind === 'recheck';
  // Sayfa adı üst çubuktadır; burada hazırlanan raporun kendi başlığı, yoksa türü yazar.
  const headerTitle = (!recheckingDraft && draft?.rapor?.baslik) || (REPORT_TYPE_COVER_LABELS[config?.istek?.rapor_turu] ?? 'Yönetici Raporu');

  // Aşama değiştiğinde başlık ve aşama çizgisi görünür kalır: kök, en yakın kaydırma kabının görünür alanının üstüne
  // kaydıysa yalnızca o kap kaydırılır. `scrollIntoView` kullanılmaz: taşması gizli uygulama kabuğunu da kaydırıp üst
  // çubuğu görünümden çıkarır. İlk açılışta kaydırma yapılmaz.
  useEffect(() => {
    const before = previousStage.current;
    previousStage.current = stage;
    if (stage !== 'duzenle') setArrivedDraft(null);
    if (stage === 'indir' && focusDownload.current) {
      focusDownload.current = false;
      const heading = downloadHeadingRef.current;
      if (heading && heading.ownerDocument.activeElement === heading.ownerDocument.body) heading.focus({ preventScroll: true });
    }
    const node = rootRef.current;
    const origin = stageFocusOrigin.current;
    stageFocusOrigin.current = null;
    if (before && before !== stage && origin && (!origin.isConnected || origin.closest('[hidden]'))
      && [document.body, origin].includes(document.activeElement)) {
      node?.querySelector('.ers-stepper [aria-current="step"]')?.focus({ preventScroll: true });
    }
    if (!before || before === stage || !node?.getClientRects().length) return;
    const scroller = findStudioScrollContainer(node);
    if (!scroller) return;
    const offset = node.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    if (offset < 0) scroller.scrollTop += offset / appZoom();
  }, [stage]);

  // Yapışkan araç/sekme/alt çubukların gerçek yüksekliğini Stüdyo kaydırma kabının
  // scroll-padding değerlerine yansıt; klavye odağı ve metin imleci hiçbir aşamada örtülmez.
  useLayoutEffect(() => {
    const node = rootRef.current;
    if (!node || typeof getComputedStyle !== 'function') return undefined;
    const scroller = findStudioScrollContainer(node);
    if (!scroller) return undefined;
    const stickyHeight = (selector) => {
      let max = 0;
      for (const el of node.querySelectorAll(selector)) {
        if (!el.getClientRects().length) continue;
        if (getComputedStyle(el).position !== 'sticky') continue;
        max = Math.max(max, el.offsetHeight || 0);
      }
      return max;
    };
    const apply = () => {
      const topBar = stickyHeight('.ers-canvas-chrome, .ers-configure .ers-panel-tabs');
      const bottomBar = stickyHeight('.ers-review-card-foot');
      scroller.style.setProperty('--studio-sticky-top', topBar > 0 ? `${topBar + 12}px` : '0px');
      scroller.style.setProperty('--studio-sticky-bottom', bottomBar > 0 ? `${bottomBar + 12}px` : '0px');
      const header = node.querySelector('.ers-header');
      const actions = header?.querySelector('.ers-header-actions');
      if (header && actions) {
        header.dataset.twoActions = String(actions.querySelectorAll('button, a').length >= 2);
      }
    };
    apply();
    if (typeof ResizeObserver !== 'function') {
      return () => {
        scroller.style.removeProperty('--studio-sticky-top');
        scroller.style.removeProperty('--studio-sticky-bottom');
      };
    }
    const observer = new ResizeObserver(apply);
    observer.observe(node);
    observer.observe(scroller);
    const mutation = typeof MutationObserver === 'function' ? new MutationObserver(apply) : null;
    const actionsEl = node.querySelector('.ers-header-actions');
    if (mutation && actionsEl) mutation.observe(actionsEl, { childList: true });
    return () => {
      observer.disconnect();
      mutation?.disconnect();
      scroller.style.removeProperty('--studio-sticky-top');
      scroller.style.removeProperty('--studio-sticky-bottom');
    };
  }, [stage, room, active, draft?.kimlik]);

  if (!actualMode) {
    return <StudioState icon="Database" title="Yönetici Rapor Stüdyosu Gerçek Sistem gerektirir"
      text="Yönetici raporları yetkili kurumsal kayıtlardan sunucuda hazırlanır. Demo Kipindeki örnek verilerle rapor oluşturulamaz." />;
  }
  if (options.loading) return <StudioLoading />;
  if (options.error && !options.data) {
    return <StudioState icon="Alert" title={options.error.code === 'AI_TIMEOUT' ? 'Seçenekler zamanında yüklenemedi' : studioErrorTitle(options.error.code)} text={options.error.message} onRetry={() => {
      setOptions({ loading: true, data: null, error: null });
      setOptionsAttempt((value) => value + 1);
    }} />;
  }
  if (options.data.durum !== 'acik') {
    const reason = options.data.neden;
    return <StudioState icon="Shield" title="Yönetici Rapor Stüdyosu bu kurulumda etkin değil"
      text={reason === 'yapay_zeka_kapali' ? 'Bilgin yapay zekâ özellikleri bu kurulumda kapalı. Sistem yöneticiniz etkinleştirdiğinde Stüdyo kullanılabilir.'
        : reason === 'yapilandirma_hatali' ? 'Yapay zekâ yapılandırması eksik ya da hatalı. Sistem yöneticinize başvurun.'
          : 'Stüdyo özellik bayrağı kapalı. Sistem yöneticiniz etkinleştirdiğinde kullanılabilir.'} />;
  }

  const loadingSaved = resumePending || unverifiedSourcePlacement;
  const verifyingDraft = recheckingDraft || returningToDraft;
  const drafting = stage === 'yapilandir' || (stage === 'olustur' && generation);
  const report = drafting
    ? studioReportPlan({
      config: stage === 'olustur' && generation?.config ? generation.config : config,
      options: options.data,
      sources,
      placementSession,
      now: stage === 'olustur' && generation?.now != null ? generation.now : now
    })
    : null;
  const draftLabel = draft && !generating && !verifyingDraft ? `${status.etiket} · ${draft.rapor.donem}` : status.etiket;

  return <section ref={measureRoom} className="ers-root" data-stage={stage} data-ers-alan={room || undefined} aria-labelledby="ers-title"><StageActionSlot value={actionSlot}>
    <div className="ers-visually-hidden" aria-live="polite" ref={liveRef} />
    <header className="ers-header">
      <div className="ers-header-main">
        <h2 id="ers-title" className="ers-title" title={headerTitle}>{headerTitle}</h2>
        <div className="ers-header-meta">
          <span className={`ers-status ers-tone-${status.ton}`}><span className="ers-status-dot" aria-hidden="true" />{status.etiket}</span>
          {draft && !invalid && <span className={`ers-timer${remainingMs < EXPIRY_WARNING_MS ? ' is-warning' : ''}`} title="Taslak geçici olarak en çok 60 dakika saklanır">
            <Icons.Clock size={12} aria-hidden="true" /> Kalan süre {formatRemaining(remainingMs)}
          </span>}
          {draft && stage === 'duzenle' && <SaveIndicator state={saveState} />}
        </div>
      </div>
      <StudioStepper stage={stage} availability={availability} done={done} onSelect={goTo} />
      <div className="ers-header-actions" ref={setActionSlot} />
    </header>
    {showInterruptedUpload && <Banner tone="uyari" title="Belge yükleme grubu yarıda kesildi" onClose={() => {
      if (interruptedSourceUpload === owner) interruptedSourceUpload = null;
      setShowInterruptedUpload(false);
    }}>Tamamlanan belgeler kaynak oturumunda kalır. Raporu oluşturmadan önce belge listesini denetleyin.</Banner>}
    {notice && <Banner tone={notice.ton} title={notice.baslik} onClose={() => {
      if (rememberedGeneration?.owner === owner && rememberedGeneration.id === notice.draftId) rememberedGeneration = null;
      setNotice(null);
    }}
      action={notice.draftId && (rememberedGeneration?.id !== notice.draftId || rememberedGeneration.expiresAt > clock.elapsed)
        ? { label: 'Bu üretimin taslağını denetle', onClick: () => recoverGeneration(notice.draftId), disabled: sources.yukleniyor }
        : notice.secenekleriYenile ? { label: 'Rapor seçeneklerini yenile', onClick: () => setOptionsAttempt((attempt) => attempt + 1) }
          : notice.yeniden ? { label: 'Yeniden dene', onClick: generate } : null}>{notice.metin}</Banner>}
    {draft?.incelemeEski && !conflict && !verifyingDraft && <Banner tone="uyari" title="Onay durumu yeniden doğrulanmalı"
      action={{ label: 'Güncel sürümü yükle', onClick: async () => { if (await reloadDraft()) setNotice(null); } }}>
      İncelemeye devam etmek için sunucudaki güncel taslağı yükleyin.
    </Banner>}
    {resumeFailure && (!draft || unverifiedSourcePlacement) && <Banner tone="uyari" title="Mevcut taslak açılamadı"
      action={resumeFailure.kind === 'source' ? null : { label: 'Taslağı açmayı yeniden dene', onClick: () => setResumeAttempt({}) }}>
      {resumeFailure.message}{' '}
      {unverifiedSourcePlacement && <button type="button" className="btn sm" disabled={resumePending} onClick={() => {
        if (resumePendingRef.current || !resumeFailed.current
          || !window.confirm('Kayıtlı taslağın kaynak yerleşimi kullanılmadan yeni rapor yapılandırılsın mı?')) return;
        const { config: current, session } = configurationRef.current;
        const scope = current.istek.kapsam;
        const draftId = draftRef.current?.kimlik ?? (rememberedPlacement?.owner === owner ? rememberedPlacement.draftId : null);
        const decided = new Map(placementDecided.current);
        const discarded = [];
        for (const { kaynak } of structureInput(current).kaynak_esleme ?? []) {
          const key = placementDecisionKey(scope, kaynak, kaynak === REPORT_SOURCE_NOTE_ID ? null : session);
          if (decided.has(key)) continue;
          // Boş eşleme, kayıtlı kararın yeniden yüklenmesini engelleyen açık Otomatik kararıdır.
          decided.set(key, { scope: placementScopeKey(scope), mapping: null, draftId, targets: [] });
          discarded.push(kaynak);
        }
        placementDecided.current = decided;
        const next = dropSourceMappings(current, discarded);
        const nextSession = staleSourceMappings(next, [REPORT_SOURCE_NOTE_ID]).length ? session : null;
        installConfig(next, nextSession);
        updatePlacementScopePending(false);
        if (rememberedPlacement?.owner === owner || decided.size) {
          rememberPlacement(owner, next, nextSession, decided, structureEdits.current, configChanges.current, false, draftId);
        }
        resumeFailed.current = false;
        newReportFocus.current = true;
        setResumeFailure(null);
      }}><Icons.Notes size={13} aria-hidden="true" /> Kayıtlı kararlar olmadan yeni rapor</button>}
    </Banner>}
    {options.error && <Banner tone="uyari" title="Rapor seçenekleri yenilenemedi"
      action={{ label: 'Seçenekleri yeniden yükle', onClick: () => setOptionsAttempt((attempt) => attempt + 1) }}>
      {options.error.message}
    </Banner>}
    {missing && !generation && !invalid && !conflict && !saveState.error && <Banner tone="uyari" title="Kayıt bekliyor">
      “{missing.baslik}” zorunlu bölümüne Düzenle adımında başlık dışında gövde metni ekleyin. Ardından incelemeye geçebilirsiniz.
    </Banner>}
    {saveState.error && !conflict && !verifyingDraft && <Banner tone="uyari" title="Düzenleme kaydedilemedi"
      action={{ label: 'Yeniden kaydet', onClick: flushSave }}>{saveState.error.message}</Banner>}
    {invalid && (!invalid.pending || invalid.resume) && !generation && <Banner tone={invalid.pending ? 'bilgi' : invalid.kind === 'expired' ? 'uyari' : 'hata'}
      title={invalid.pending ? 'Taslak doğrulanıyor' : invalid.kind === 'expired' ? 'Taslağın süresi doldu' : 'Taslak kullanılamıyor'}
      action={invalid.kind === 'recheck'
        ? { label: 'Taslağı yeniden doğrula', disabled: invalid.pending || sources.yukleniyor,
          onClick: () => !sourcesRef.current.yukleniyor && recheckDraft(draftRef.current, { request: ++stageRequest.current, resume: true }) }
        : { label: 'Yeniden oluştur', onClick: () => goTo('yapilandir') }}>
      {invalid.message}
    </Banner>}
    {(draft?.kayitlarDegisti || draft?.kayitlarDegisti === null) && stage !== 'yapilandir' && !invalid && !generation && !verifyingDraft && <Banner tone="uyari"
      title={<><u>{draft.rapor.veriAni}</u> verileriyle yazıldı</>} action={{ label: 'Yeniden oluştur', onClick: () => goTo('yapilandir') }}>
      {draft.kayitlarDegisti ? 'Kapsamdaki kayıtlar bu andan sonra değişti.' : 'Güncel kayıtlarla karşılaştırma tamamlanamadı.'} Taslağı kullanmaya devam edebilirsiniz; bu not Word belgesinde de yer alır.
    </Banner>}
    {conflict && !verifyingDraft && <Banner tone="uyari" title="Taslak başka bir pencerede değişti" action={{ label: 'Güncel sürümü yükle', onClick: () => reloadDraft({ discardConflict: true }) }}>
      {saveState.pending ? 'Çakışmayı önlemek için bu penceredeki son düzenleme kaydedilmedi.'
        : 'Taslağın sürümü veya inceleme durumu değişti. Bekleyen işlem uygulanmadı.'} Güncel sürümü yükleyip devam edin.
    </Banner>}
    {dirtyConfig && stage !== 'yapilandir' && !invalid && !generation && <Banner tone="bilgi" title="Yapılandırma değişti"
      action={{ label: 'Yeniden oluştur', onClick: generate }}>Mevcut taslak önceki yapılandırmayla hazırlandı. Yeni seçeneklerin etkisi için raporu yeniden oluşturun.</Banner>}

    {placementScopePending && stage === 'yapilandir' && <Banner tone="uyari" title="Kaynak yerleşimi yeni kapsam için onay bekliyor"
      action={{ label: 'Yeni kapsam için yerleşimi onayla', onClick: () => {
        updatePlacementScopePending(false);
        if (rememberedPlacement?.owner === owner) {
          rememberedPlacement.scopePending = false;
          rememberedPlacement.confirmed = placementConfirmationKey(config, placementSession, draftRef.current?.kimlik ?? rememberedPlacement.draftId);
        }
      } }}>
      Kayıtlı kaynak kararlarını inceleyin ve gerekiyorsa değiştirin. Yeni rapor için bu kararları onaylayın.
    </Banner>}

    <div className="ers-stage">
      {verifyingDraft && !generation && stage !== 'yapilandir' && <StudioLoading label="Taslak yetkisi doğrulanıyor" />}
      {drafting && <StudioDraft report={report} workshop={workshop} loading={loadingSaved} scopeMissing={!config.istek.kapsam?.kimlikler?.length}
        stages={generation?.stages ?? null} progress={stage === 'olustur' ? progressLayout : null} onOpen={withdrawing ? null : openConfigurePanel} draftLabel={draftLabel}>
        {stage === 'yapilandir' ? <StudioConfigure report={report} options={options.data} config={config} onChange={changeConfig}
          onPreset={applyPreset} onGenerate={generate} generateButton={generateButton} panelRef={configurePanelRef} panel={configurePanel} onPanel={setConfigurePanel} workshop={workshop}
          busy={withdrawing || !active} verifying={returningToDraft || Boolean(invalid?.pending)} now={now} hasDraft={Boolean(draft) && !invalid} dirtyConfig={dirtyConfig}
          sources={sources} placementSession={placementSession} placementScopePending={placementScopePending || loadingSaved} loadingDraft={loadingSaved} onSourcesChange={changeSources} onSourceFailure={handleSourceFailure} onOutlook={onOutlook} canResume={availability.duzenle}
          configurationDraftId={draft?.kimlik ?? (rememberedPlacement?.owner === owner ? rememberedPlacement.draftId : null)}
          onReloadStructure={() => setOptionsAttempt((attempt) => attempt + 1)}
          onResume={(event) => goTo('duzenle', event?.currentTarget)} />
          : <StudioGenerating generation={generation} onCancel={cancelGeneration} layout={progressLayout} />}
      </StudioDraft>}
      {(stage === 'duzenle' || (stage === 'yapilandir' && saveState.pending)) && !verifyingDraft && draft && doc && <div className="ers-stage-pane" hidden={stage !== 'duzenle'}><StudioLazyPanel load={loadStudioWorkspace}
        fallback={<StudioLoading label="Düzenleyici yükleniyor" />} errorTitle="Düzenleyici yüklenemedi" panelProps={{
          visible: active && stage === 'duzenle', arriving: arrivedDraft === draft.kimlik, workshop, outlineOverlay, panelDrawer: room.includes('panel-cekmece'), draft, doc, documentSaved: doc === savedDocRef.current && !conflict && !invalid, documentEpoch: documentEpoch.current,
          dismissForm, onDocChange: updateDoc, readOnly, flushSave, onFailure: handleFailure, onRefinementQuota: updateRefinementQuota,
          onInspectedSession: (session) => {
            if (draftRef.current?.kimlik === draft.kimlik && (!session || boundSourceChanged(draft.kaynaklar, sourceSelection(session)))) {
              markInvalid({ kind: 'source', message: SOURCE_DRAFT_UNAVAILABLE, purge: true });
            }
          },
          onSourceFailure: handleSourceFailure,
          refreshRefinementQuota, onRestore: restoreRevision, restoring, historyPending: saveState.pending || saveState.saving,
          historySaveError: saveState.error && !saveState.saving,
          onNext: (event) => goTo('incele', event?.currentTarget), onConfigure: (event) => goTo('yapilandir', event?.currentTarget), announce, onKeepIssue: draft.incelemeEski ? undefined : setIssueKept
        }} /></div>}
      {stage === 'incele' && !verifyingDraft && draft && doc && <StudioReview layout={reviewLayout} active={active} draft={draft} doc={invalid ? doc : draft.belge} readOnly={readOnly || Boolean(draft.incelemeEski)} invalid={invalid}
        onReviewed={setReviewed} onApprove={approve} onKeepIssue={setIssueKept} onEdit={(event) => goTo('duzenle', event?.currentTarget)}
        onNext={availability.indir ? (event) => goTo('indir', event?.currentTarget) : null} />}
      {stage === 'indir' && draft && (availability.indir || (verifyingDraft && draft.durum === 'onaylandi')) && <div className="ers-stage-pane" hidden={verifyingDraft}>
        <StudioDownload key={draft.kimlik} draft={draft} headingRef={downloadHeadingRef} verified={!verifyingDraft && availability.indir} onDownload={download} onBusyChange={setDownloading}
          onNew={(event) => goTo('yapilandir', event?.currentTarget)} onEdit={(event) => goTo('duzenle', event?.currentTarget)} />
      </div>}
    </div>
  </StageActionSlot></section>;
}

function SaveIndicator({ state }) {
  if (state.conflictVersion !== null) return <span className="ers-save is-error" role="status"><Icons.Alert size={13} aria-hidden="true" /> Sürüm çakışması</span>;
  if (state.error) return <span className="ers-save is-error" role="status"><Icons.Alert size={13} aria-hidden="true" /> Kaydedilemedi</span>;
  if (state.saving) return <span className="ers-save" role="status"><span className="ers-save-spinner" aria-hidden="true" /> Kaydediliyor</span>;
  if (state.pending) return <span className="ers-save" role="status">Kaydedilmemiş değişiklik</span>;
  return <span className="ers-save is-saved" role="status"><Icons.Check size={13} aria-hidden="true" /> Kaydedildi</span>;
}

export function Banner({ tone = 'bilgi', title, children, action = null, onClose = null }) {
  const Icon = tone === 'hata' ? Icons.Alert : tone === 'uyari' ? Icons.Clock : tone === 'basari' ? Icons.Check : Icons.Info;
  return <div className={`ers-banner ers-tone-${tone}`} role={tone === 'hata' ? 'alert' : 'status'}>
    <Icon size={16} aria-hidden="true" />
    <div className="ers-banner-copy"><strong>{title}</strong>{children ? <span>{children}</span> : null}</div>
    {action && <button type="button" className="btn sm" onClick={action.onClick} disabled={action.disabled}>{action.label}</button>}
    {onClose && <button type="button" className="icon-btn ers-banner-close" onClick={onClose} aria-label="Bildirimi kapat"><Icons.Close size={14} /></button>}
  </div>;
}

function StudioState({ icon, title, text, onRetry }) {
  const Icon = Icons[icon] ?? Icons.Info;
  return <section className="ers-root ers-empty-state">
    <div className="ers-empty-card">
      <span className="ers-empty-icon" aria-hidden="true"><Icon size={22} /></span>
      <h2>{title}</h2>
      <p>{text}</p>
      {onRetry && <button type="button" className="btn" onClick={onRetry}><Icons.Refresh size={14} aria-hidden="true" /> Yeniden dene</button>}
    </div>
  </section>;
}

function StudioLoading({ label = 'Stüdyo hazırlanıyor' }) {
  return <div className="ers-loading" role="status">
    <span className="ers-loading-bar" aria-hidden="true"><span /></span>
    <span>{label}…</span>
  </div>;
}
