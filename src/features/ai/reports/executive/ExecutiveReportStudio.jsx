'use client';
import '../../../../app/styles/executive-report.css';
import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icons } from '../../../../components/icons';
import { applyStudioPreset, defaultStudioConfig } from '../../../../domain/ai/report/reportStudioConfig.js';
import { useAppState } from '../../../../state/AppStateProvider';
import {
  approveStudioDraft,
  discardStudioDraft,
  downloadStudioDocument,
  listStudioDrafts,
  loadStudioDraft,
  loadStudioOptions,
  saveStudioDraft,
  streamStudioGeneration
} from './studioClient.js';
import {
  completedStages,
  draftStatus,
  formatRemaining,
  preflightStudioConfig,
  sameStudioConfig,
  stageAvailability,
  STUDIO_STAGES,
  studioErrorTitle
} from './studioModel.js';
import { StudioConfigure } from './StudioConfigure.jsx';
import { StudioGenerating } from './StudioGenerating.jsx';
import { StudioReview } from './StudioReview.jsx';
import { StudioDownload } from './StudioDownload.jsx';

// ProseMirror düzenleyicisi yalnızca Düzenle aşamasına girildiğinde yüklenir (Raporlar ve diğer sayfalar etkilenmez).
const StudioWorkspace = lazy(() => import('./StudioWorkspace.jsx'));

/**
 * Bilgin Aşama 4I-D — Yönetici Rapor Stüdyosu.
 *
 * Akış: Yapılandır → Oluştur → Düzenle → İncele ve Onayla → İndir. Kanıt, yetki, sayılar, tablolar, grafik ve belge
 * yapısı sunucunundur; anlatıyı model yazar; düzenleme, inceleme ve onay yöneticinindir. Taslağın korunan içeriği
 * yalnızca bellekte tutulur; oturum depolamasına yalnızca taslak KİMLİĞİ yazılır ve yenilemede taslak sunucuda güncel
 * yetkiyle yeniden doğrulanarak açılır. Onay, yetki ve indirme kararları her zaman sunucudadır.
 */

const SAVE_DEBOUNCE_MS = 1200;
const TICK_MS = 15000;
const EXPIRY_WARNING_MS = 10 * 60 * 1000;

// Açık taslağın kimliği yalnızca sekme belleğinde tutulur (uygulama içi gezinmede kaybolmaz); tarayıcı deposuna
// yazılmaz. Sayfa yenilendiğinde kullanıcının kendi etkin taslağı sunucudan, içeriksiz üstveriyle bulunur.
let rememberedDraftId = null;

function readStoredDraftId() {
  return rememberedDraftId;
}

function storeDraftId(id) {
  rememberedDraftId = id || null;
}

/** Sunucunun içeriksiz durum yanıtını taslak görünümüne işler (içerik alanları korunur). */
function mergeStatus(draft, status) {
  if (!draft || !status) return draft;
  const byId = new Map(status.bolumler.map((section) => [section.kimlik, section]));
  return {
    ...draft,
    surum: status.surum,
    durum: status.durum,
    onay: status.onay,
    revizyonlar: status.revizyonlar,
    kalanMs: status.kalanMs,
    bolumler: draft.bolumler.map((section) => ({ ...section, ...(byId.get(section.kimlik) ?? {}) })),
    // Düzenlenen bölümün yazar beyanları düzenlenen metne taşınmaz (sunucu görünümüyle aynı kural).
    iddialar: draft.iddialar.filter((claim) => !byId.get(claim.bolum)?.duzenlendi),
    model: status.cagrilar ? { ...draft.model, ...status.cagrilar } : draft.model
  };
}

function invalidFromFailure(failure) {
  if (failure.code === 'STUDIO_DRAFT_EXPIRED') return { kind: 'expired', message: failure.message, purge: true };
  if (failure.code === 'STUDIO_DRAFT_NOT_FOUND') return { kind: 'missing', message: failure.message, purge: true };
  if (failure.code === 'STUDIO_DRAFT_INVALIDATED') {
    // Kanıt değiştiyse yöneticinin kendi metni salt okunur başvuru olarak kalır; yetki değiştiyse içerik hemen bırakılır.
    const evidenceOnly = failure.details?.neden === 'kanit';
    return { kind: evidenceOnly ? 'evidence' : 'authorization', message: failure.message, purge: !evidenceOnly };
  }
  if (failure.code === 'AUTHORIZATION_CHANGED' || failure.code === 'UNAUTHORIZED') return { kind: 'authorization', message: failure.message, purge: true };
  return null;
}

export default function ExecutiveReportStudio() {
  const { session } = useAppState();
  const actualMode = String(session?.dataMode || '').toLowerCase() === 'actual';
  const [options, setOptions] = useState({ loading: true, data: null, error: null });
  const [config, setConfig] = useState(defaultStudioConfig);
  const [stage, setStage] = useState('yapilandir');
  const [draft, setDraft] = useState(null);
  const [doc, setDoc] = useState(null);
  const [invalid, setInvalid] = useState(null);
  const [notice, setNotice] = useState(null);
  const [generation, setGeneration] = useState(null);
  const [saveState, setSaveState] = useState({ pending: false, saving: false, error: null, conflict: false });
  const [now, setNow] = useState(() => Date.now());
  const generationRef = useRef(null);
  const saveTimer = useRef(null);
  const saveChain = useRef(Promise.resolve());
  const docRef = useRef(null);
  const draftRef = useRef(null);
  const loadedAt = useRef(0);
  const liveRef = useRef(null);
  const rootRef = useRef(null);
  const previousStage = useRef(null);

  useEffect(() => { docRef.current = doc; }, [doc]);
  useEffect(() => { draftRef.current = draft; }, [draft]);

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
        setOptions({ loading: false, data: null, error: result });
        return;
      }
      setOptions({ loading: false, data: result, error: null });
      setConfig((current) => {
        if (current.istek.kapsam) return current;
        const scopes = result.kapsam ?? {};
        const kapsam = scopes.ekip?.length
          ? { tur: 'ekip', kimlikler: [scopes.ekip[0].deger] }
          : scopes.proje?.length
            ? { tur: 'proje', kimlikler: [scopes.proje[0].deger] }
            : scopes.kisi?.length ? { tur: 'kisi', kimlikler: [scopes.kisi[0].deger] } : null;
        return kapsam ? { ...current, istek: { ...current.istek, kapsam } } : current;
      });
    });
    return () => controller.abort();
  }, [actualMode]);

  // ---- taslağı sürdürme (yalnızca kimlik saklanır; içerik sunucuda yeniden doğrulanır)
  const openDraft = useCallback(async (draftId, { quiet = false } = {}) => {
    const result = await loadStudioDraft(draftId);
    if (!result.ok) {
      const nextInvalid = invalidFromFailure(result);
      storeDraftId(null);
      if (!quiet && nextInvalid) setInvalid(nextInvalid);
      else if (!quiet) setNotice({ ton: 'hata', baslik: studioErrorTitle(result.code), metin: result.message });
      return false;
    }
    loadedAt.current = Date.now();
    setDraft(result.taslak);
    setDoc(result.taslak.belge);
    setConfig(result.taslak.yapilandirma);
    setInvalid(null);
    setStage((current) => (current === 'yapilandir' || current === 'olustur' ? (result.taslak.durum === 'onaylandi' ? 'indir' : 'duzenle') : current));
    return true;
  }, []);

  useEffect(() => {
    if (!actualMode) return undefined;
    const stored = readStoredDraftId();
    if (stored) {
      openDraft(stored, { quiet: true });
      return undefined;
    }
    // Yenilenen sayfa: kullanıcının en son etkin taslağı (sahiplik ve süre sunucuda denetlenir) yeniden açılır.
    let cancelled = false;
    listStudioDrafts().then((result) => {
      const latest = result.ok ? result.taslaklar?.[0]?.kimlik : null;
      if (!cancelled && latest && !readStoredDraftId()) openDraft(latest, { quiet: true });
    });
    return () => { cancelled = true; };
  }, [actualMode, openDraft]);

  // ---- kalan süre (tek süreölçer)
  useEffect(() => {
    if (!draft) return undefined;
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, [draft]);
  const remainingMs = draft ? Math.max(0, (draft.kalanMs ?? 0) - (now - loadedAt.current)) : null;
  useEffect(() => {
    if (draft && remainingMs === 0 && !invalid) {
      setInvalid({ kind: 'expired', message: 'Taslağın 60 dakikalık geçici süresi doldu. Raporu yeniden oluşturun.', purge: true });
    }
  }, [draft, remainingMs, invalid]);

  // ---- geçersizlik: korunan içerik gerekiyorsa bellekten de bırakılır
  useEffect(() => {
    if (!invalid) return;
    storeDraftId(null);
    if (invalid.purge) {
      setDraft(null);
      setDoc(null);
      setStage('yapilandir');
    }
    announce(invalid.message);
  }, [invalid, announce]);

  const handleFailure = useCallback((result) => {
    const nextInvalid = invalidFromFailure(result);
    if (nextInvalid) {
      setInvalid(nextInvalid);
      return true;
    }
    if (result.code === 'STUDIO_VERSION_CONFLICT') {
      setSaveState((current) => ({ ...current, conflict: true, saving: false }));
      return true;
    }
    setNotice({ ton: 'hata', baslik: studioErrorTitle(result.code), metin: result.message });
    return false;
  }, []);

  // ---- kaydetme (zincirli, sürümlü; geç kalan yanıt yeni düzenlemenin üzerine yazmaz)
  const flushSave = useCallback(() => {
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    saveChain.current = saveChain.current.then(async () => {
      const current = draftRef.current;
      const body = docRef.current;
      if (!current || !body || invalid) return;
      if (body === current.belge) { setSaveState((state) => ({ ...state, pending: false })); return; }
      setSaveState((state) => ({ ...state, saving: true, error: null }));
      const result = await saveStudioDraft(current.kimlik, { surum: current.surum, belge: body });
      if (!result.ok) {
        setSaveState((state) => ({ ...state, saving: false, error: result.message }));
        handleFailure(result);
        return;
      }
      setDraft((latest) => {
        const merged = mergeStatus(latest, result.durum);
        // Kaydedilen belge sunucudaki son içerik olarak işaretlenir; araya giren yeni düzenleme bir sonraki kayda kalır.
        return merged ? { ...merged, belge: body } : merged;
      });
      draftRef.current = { ...draftRef.current, surum: result.durum.surum, belge: body };
      setSaveState({ pending: docRef.current !== body, saving: false, error: null, conflict: false });
    });
    return saveChain.current;
  }, [handleFailure, invalid]);

  const updateDoc = useCallback((nextDoc) => {
    setDoc(nextDoc);
    docRef.current = nextDoc;
    setSaveState((state) => ({ ...state, pending: true }));
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => { flushSave(); }, SAVE_DEBOUNCE_MS);
  }, [flushSave]);

  useEffect(() => () => { if (saveTimer.current) clearTimeout(saveTimer.current); }, []);

  // ---- sayfadan ayrılma koruması (süren üretim ya da kaydedilmemiş düzenleme)
  useEffect(() => {
    const guard = (event) => {
      if (!generationRef.current && !saveState.pending && !saveState.saving) return undefined;
      event.preventDefault();
      event.returnValue = '';
      return '';
    };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [saveState.pending, saveState.saving]);

  // Bileşen kaldırılırken (başka sayfaya geçiş) süren üretim iptal edilir; sahipsiz iş bırakılmaz.
  useEffect(() => () => generationRef.current?.abort(), []);

  // ---- üretim
  const generate = useCallback(async () => {
    const check = preflightStudioConfig(config);
    if (!check.ok || generationRef.current) return;
    if (draftRef.current) {
      // Yeni üretim eski taslağı değiştirir; onaylanmış ya da düzenlenmiş içerik sessizce kaybolmasın.
      const touched = draftRef.current.bolumler.some((section) => section.duzenlendi) || draftRef.current.durum === 'onaylandi';
      if (touched && !window.confirm('Yeni rapor oluşturulursa mevcut taslaktaki düzenlemeler ve onay kullanılmaz. Devam edilsin mi?')) return;
    }
    const controller = new AbortController();
    generationRef.current = controller;
    setNotice(null);
    setInvalid(null);
    setGeneration({ startedAt: Date.now(), stages: {}, error: null });
    setStage('olustur');
    announce('Rapor oluşturma başladı.');
    const previous = draftRef.current;
    const result = await streamStudioGeneration(config, {
      signal: controller.signal,
      onStage: ({ asama, durum }) => {
        setGeneration((current) => current && ({ ...current, stages: { ...current.stages, [asama]: durum } }));
      }
    });
    generationRef.current = null;
    if (!result.ok) {
      setGeneration(null);
      setStage(previous ? 'duzenle' : 'yapilandir');
      if (result.cancelled) {
        announce('Rapor oluşturma iptal edildi.');
        setNotice({ ton: 'bilgi', baslik: 'Oluşturma iptal edildi', metin: 'Yapılandırmanız korundu. Hazır olduğunuzda yeniden oluşturabilirsiniz.' });
      } else {
        announce('Rapor oluşturulamadı.');
        setNotice({ ton: 'hata', baslik: studioErrorTitle(result.code), metin: result.message, yeniden: Boolean(result.retryable) });
      }
      return;
    }
    if (previous && previous.kimlik !== result.taslak.kimlik) discardStudioDraft(previous.kimlik).catch(() => {});
    loadedAt.current = Date.now();
    storeDraftId(result.taslak.kimlik);
    setDraft(result.taslak);
    setDoc(result.taslak.belge);
    setGeneration(null);
    setSaveState({ pending: false, saving: false, error: null, conflict: false });
    setStage('duzenle');
    announce('Rapor taslağı hazır. Düzenleme aşamasındasınız.');
  }, [config, announce]);

  const cancelGeneration = useCallback(() => generationRef.current?.abort(), []);

  // ---- inceleme, onay, indirme
  const setReviewed = useCallback(async (sectionId, reviewed) => {
    await flushSave();
    const current = draftRef.current;
    if (!current) return;
    const result = await saveStudioDraft(current.kimlik, { surum: current.surum, inceleme: [{ bolum: sectionId, incelendi: reviewed }] });
    if (!result.ok) { handleFailure(result); return; }
    setDraft((latest) => mergeStatus(latest, result.durum));
  }, [flushSave, handleFailure]);

  const approve = useCallback(async () => {
    await flushSave();
    const current = draftRef.current;
    if (!current) return false;
    const result = await approveStudioDraft(current.kimlik, { surum: current.surum, beyan: true });
    if (!result.ok) { handleFailure(result); return false; }
    setDraft((latest) => mergeStatus(latest, result.durum));
    announce('Rapor onaylandı. İndirme aşamasına geçebilirsiniz.');
    setStage('indir');
    return true;
  }, [flushSave, handleFailure, announce]);

  const download = useCallback(async () => {
    const current = draftRef.current;
    if (!current) return null;
    const result = await downloadStudioDocument(current.kimlik, current.surum);
    if (!result.ok) handleFailure(result);
    return result;
  }, [handleFailure]);

  const restoreRevision = useCallback(async (surum) => {
    await flushSave();
    const current = draftRef.current;
    if (!current) return;
    const result = await saveStudioDraft(current.kimlik, { surum: current.surum, geriYukle: surum });
    if (!result.ok) { handleFailure(result); return; }
    await openDraft(current.kimlik);
    announce(`Sürüm ${surum} geri yüklendi.`);
  }, [flushSave, handleFailure, openDraft, announce]);

  const reloadDraft = useCallback(async () => {
    const current = draftRef.current;
    if (!current) return;
    setSaveState({ pending: false, saving: false, error: null, conflict: false });
    await openDraft(current.kimlik);
  }, [openDraft]);

  const discard = useCallback(async ({ reason = null } = {}) => {
    const current = draftRef.current;
    if (current) await discardStudioDraft(current.kimlik, { reason });
    storeDraftId(null);
    setDraft(null);
    setDoc(null);
    setInvalid(null);
    setStage('yapilandir');
  }, []);

  const changeConfig = useCallback((next) => {
    const current = draftRef.current;
    // Not rızasının geri çekilmesi, rızayla üretilmiş taslağı hemen geçersiz kılar (rıza sözleşmesi).
    if (current && current.yapilandirma?.istek?.notlar === 'dahil' && next.istek.notlar !== 'dahil') {
      if (!window.confirm('Görev notu rızasını geri çekmek, notlarla hazırlanmış mevcut taslağı siler. Devam edilsin mi?')) return;
      discard({ reason: 'riza_geri_cekildi' });
      setNotice({ ton: 'bilgi', baslik: 'Rıza geri çekildi', metin: 'Notlarla hazırlanmış taslak silindi. Yeni rapor notlar olmadan oluşturulacak.' });
    }
    setConfig(next);
  }, [discard]);

  const applyPreset = useCallback((presetId) => changeConfig(applyStudioPreset(config, presetId)), [changeConfig, config]);

  const dirtyConfig = Boolean(draft && !sameStudioConfig(draft.yapilandirma, config));
  const availability = stageAvailability({ draft, generating: Boolean(generation), blocked: Boolean(invalid && invalid.kind !== 'evidence') });
  const done = completedStages({ draft, stage });
  const status = draftStatus({ draft, invalid, generating: Boolean(generation), dirtyConfig });
  // Onaylı taslak da düzenlenebilir: ilk içerik değişikliği sunucuda onayı düşürür (çalışma alanı bunu açıkça bildirir).
  const readOnly = Boolean(invalid);

  const goTo = useCallback((next) => {
    if (!availability[next]) return;
    if (stage === 'duzenle' && next !== 'duzenle') flushSave();
    setStage(next);
  }, [availability, flushSave, stage]);

  const headerTitle = useMemo(() => draft?.rapor?.baslik || 'Yönetici Raporu', [draft]);

  // Aşama değiştiğinde başlık ve adım göstergesi görünür kalır: kök, en yakın kaydırma kabının görünür alanının üstüne
  // kaydıysa yalnızca o kap kaydırılır (yapışkan sekme çubuğu payı CSS `scroll-margin-top` değeridir). `scrollIntoView`
  // kullanılmaz: taşması gizli uygulama kabuğunu da kaydırıp üst çubuğu görünümden çıkarır. İlk açılışta kaydırma yapılmaz.
  useEffect(() => {
    const before = previousStage.current;
    previousStage.current = stage;
    const node = rootRef.current;
    if (!before || before === stage || !node) return;
    let scroller = node.parentElement;
    while (scroller && !/^(auto|scroll)$/u.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
    if (!scroller) return;
    const margin = parseFloat(getComputedStyle(node).scrollMarginTop) || 0;
    const offset = node.getBoundingClientRect().top - scroller.getBoundingClientRect().top - margin;
    if (offset < 0) scroller.scrollTop += offset;
  }, [stage]);

  if (!actualMode) {
    return <StudioState icon="Database" title="Yönetici Rapor Stüdyosu Gerçek Sistem gerektirir"
      text="Yönetici raporları yetkili kurumsal kayıtlardan sunucuda hazırlanır. Demo Kipindeki örnek verilerle rapor oluşturulamaz." />;
  }
  if (options.loading) return <StudioLoading />;
  if (options.error) {
    return <StudioState icon="Alert" title={studioErrorTitle(options.error.code)} text={options.error.message} />;
  }
  if (options.data.durum !== 'acik') {
    const reason = options.data.neden;
    return <StudioState icon="Shield" title="Yönetici Rapor Stüdyosu bu kurulumda etkin değil"
      text={reason === 'yapay_zeka_kapali' ? 'Bilgin yapay zekâ özellikleri bu kurulumda kapalı. Sistem yöneticiniz etkinleştirdiğinde Stüdyo kullanılabilir.'
        : reason === 'yapilandirma_hatali' ? 'Yapay zekâ yapılandırması eksik ya da hatalı. Sistem yöneticinize başvurun.'
          : 'Stüdyo özellik bayrağı kapalı. Sistem yöneticiniz etkinleştirdiğinde kullanılabilir.'} />;
  }

  return <section ref={rootRef} className="ers-root" data-stage={stage} aria-labelledby="ers-title">
    <div className="ers-visually-hidden" aria-live="polite" ref={liveRef} />
    <header className="ers-header">
      <div className="ers-header-main">
        <div className="ers-eyebrow"><span className="ers-eyebrow-mark" aria-hidden="true" />Bilgin · Yönetici Rapor Stüdyosu</div>
        <h2 id="ers-title" className="ers-title">{headerTitle}</h2>
        {draft && <p className="ers-subtitle">{draft.rapor.raporTuru} · {draft.rapor.donem} · {draft.rapor.kapsam}</p>}
      </div>
      <div className="ers-header-meta">
        <span className={`ers-status ers-tone-${status.ton}`}><span className="ers-status-dot" aria-hidden="true" />{status.etiket}</span>
        {draft && !invalid && <span className={`ers-timer${remainingMs < EXPIRY_WARNING_MS ? ' is-warning' : ''}`} title="Taslak geçici olarak en çok 60 dakika saklanır">
          <Icons.Clock size={13} aria-hidden="true" /> Kalan süre {formatRemaining(remainingMs)}
        </span>}
        {draft && stage === 'duzenle' && <SaveIndicator state={saveState} />}
      </div>
    </header>
    <StudioStepper stage={stage} availability={availability} done={done} onSelect={goTo} />
    {notice && <Banner tone={notice.ton} title={notice.baslik} onClose={() => setNotice(null)}
      action={notice.yeniden ? { label: 'Yeniden dene', onClick: generate } : null}>{notice.metin}</Banner>}
    {invalid && <Banner tone={invalid.kind === 'expired' ? 'uyari' : 'hata'}
      title={invalid.kind === 'expired' ? 'Taslağın süresi doldu' : invalid.kind === 'evidence' ? 'Kayıtlar değişti' : 'Taslak kullanılamıyor'}
      action={{ label: 'Yeniden oluştur', onClick: () => { setInvalid(null); setStage('yapilandir'); } }}>
      {invalid.message}{invalid.kind === 'evidence' ? ' Düzenlediğiniz metin yalnızca başvuru için salt okunur gösteriliyor.' : ''}
    </Banner>}
    {saveState.conflict && <Banner tone="uyari" title="Taslak başka bir pencerede değişti" action={{ label: 'Güncel sürümü yükle', onClick: reloadDraft }}>
      Çakışmayı önlemek için bu penceredeki son düzenleme kaydedilmedi. Güncel sürümü yükleyip devam edin.
    </Banner>}
    {dirtyConfig && stage !== 'yapilandir' && !invalid && <Banner tone="bilgi" title="Yapılandırma değişti"
      action={{ label: 'Yeniden oluştur', onClick: generate }}>Mevcut taslak önceki yapılandırmayla hazırlandı. Yeni seçeneklerin etkisi için raporu yeniden oluşturun.</Banner>}

    <div className="ers-stage">
      {stage === 'yapilandir' && <StudioConfigure options={options.data} config={config} onChange={changeConfig}
        onPreset={applyPreset} onGenerate={generate} hasDraft={Boolean(draft) && !invalid} dirtyConfig={dirtyConfig}
        onResume={() => goTo('duzenle')} />}
      {stage === 'olustur' && generation && <StudioGenerating generation={generation} onCancel={cancelGeneration} config={config} options={options.data} />}
      {stage === 'duzenle' && draft && doc && <Suspense fallback={<StudioLoading label="Düzenleyici yükleniyor" />}>
        <StudioWorkspace draft={draft} doc={doc} onDocChange={updateDoc} readOnly={readOnly} flushSave={flushSave}
          onFailure={handleFailure} onRestore={restoreRevision} onNext={() => goTo('incele')} announce={announce} />
      </Suspense>}
      {stage === 'incele' && draft && doc && <StudioReview draft={draft} doc={doc} readOnly={Boolean(invalid)}
        onReviewed={setReviewed} onApprove={approve} onEdit={() => goTo('duzenle')} />}
      {stage === 'indir' && draft && <StudioDownload draft={draft} onDownload={download} onNew={() => { setStage('yapilandir'); }}
        onEdit={() => goTo('duzenle')} />}
    </div>
  </section>;
}

function StudioStepper({ stage, availability, done, onSelect }) {
  const activeIndex = STUDIO_STAGES.findIndex((item) => item.kimlik === stage);
  return <nav className="ers-stepper" aria-label="Rapor aşamaları">
    <ol>
      {STUDIO_STAGES.map((item, index) => {
        const current = item.kimlik === stage;
        const complete = done.has(item.kimlik);
        const enabled = availability[item.kimlik] && !current;
        return <li key={item.kimlik} className={`ers-step${current ? ' is-current' : ''}${complete ? ' is-done' : ''}${!availability[item.kimlik] && !current ? ' is-locked' : ''}`}>
          <button type="button" onClick={() => onSelect(item.kimlik)} disabled={!enabled && !current}
            aria-current={current ? 'step' : undefined}
            aria-label={`${index + 1}. ${item.etiket}${current ? ' (geçerli aşama)' : complete ? ' (tamamlandı)' : !availability[item.kimlik] ? ' (henüz kullanılamaz)' : ''}`}>
            <span className="ers-step-index" aria-hidden="true">{complete && !current ? <Icons.Check size={13} /> : index + 1}</span>
            <span className="ers-step-copy">
              <span className="ers-step-label">{item.etiket}</span>
              <span className="ers-step-desc">{item.aciklama}</span>
            </span>
          </button>
          {index < STUDIO_STAGES.length - 1 && <span className={`ers-step-rail${index < activeIndex ? ' is-passed' : ''}`} aria-hidden="true" />}
        </li>;
      })}
    </ol>
    {/* Dar görünümde adım etiketleri gizlenir; geçerli aşama tek satırda yazılır (ekran okuyucu düğme adlarını zaten okur). */}
    <p className="ers-stepper-current" aria-hidden="true">Adım {activeIndex + 1}/{STUDIO_STAGES.length} · <strong>{STUDIO_STAGES[activeIndex]?.etiket}</strong> · {STUDIO_STAGES[activeIndex]?.aciklama}</p>
  </nav>;
}

function SaveIndicator({ state }) {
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
    {action && <button type="button" className="btn sm" onClick={action.onClick}>{action.label}</button>}
    {onClose && <button type="button" className="icon-btn ers-banner-close" onClick={onClose} aria-label="Bildirimi kapat"><Icons.Close size={14} /></button>}
  </div>;
}

function StudioState({ icon, title, text }) {
  const Icon = Icons[icon] ?? Icons.Info;
  return <section className="ers-root ers-empty-state">
    <div className="ers-empty-card">
      <span className="ers-empty-icon" aria-hidden="true"><Icon size={22} /></span>
      <h2>{title}</h2>
      <p>{text}</p>
    </div>
  </section>;
}

function StudioLoading({ label = 'Stüdyo hazırlanıyor' }) {
  return <div className="ers-loading" role="status">
    <span className="ers-loading-bar" aria-hidden="true"><span /></span>
    <span>{label}…</span>
  </div>;
}
