'use client';
import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Icons } from '../../../../components/icons';
import { normalizeReportSourceName, reportSourceDeclaredType, reportSourceNoteLength } from '../../../../domain/ai/report/reportSources.js';
import { createReportSourceSession, deleteReportSource, listReportSourceSessions, readFileAsBase64, readReportSourceSession, uploadReportSource } from './studioClient.js';
import { studioSourceNoteError, studioSourcesPending, studioSourceSummaries } from './studioModel.js';
import { StudioSourceInspector } from './StudioSourceInspector.jsx';

/**
 * Bilgin Aşama 4I-E1 — Yapılandır aşamasındaki "Ek kaynaklar" kartı (asgari arayüz).
 *
 * Yönetici isteğe bağlı ek bilgi yazar ve DOCX, metin tabanlı PDF ya da XLSX belgeleri sırayla yükler. Sınırların
 * kararı sunucunundur; buradaki ön denetimler yalnızca gereksiz aktarımı önler. Belge içeriği tarayıcı depolamasına
 * yazılmaz; sunucu belleğinde en çok 60 dakika tutulur. Kaynak kullanılmazsa kart üretim isteğini değiştirmez.
 */

const NUMBER = new Intl.NumberFormat('tr-TR');
const SESSION_DATE = new Intl.DateTimeFormat('tr-TR', { dateStyle: 'short', timeStyle: 'medium' });
const FILE_TYPE_LABELS = Object.freeze({ docx: 'Word', pdf: 'PDF', xlsx: 'Excel' });
const ACCEPT = '.docx,.pdf,.xlsx';
const SESSION_GONE = new Set(['SOURCE_SESSION_EXPIRED', 'SOURCE_SESSION_NOT_FOUND']);
const SOURCE_ACCESS_LOST = new Set(['UNAUTHORIZED', 'SESSION_REQUIRED', 'SOURCES_DISABLED']);
const UNCERTAIN_RESULT = new Set(['NETWORK', 'REQUEST_TIMEOUT', 'REQUEST_FAILED', 'INVALID_RESPONSE', 'REQUEST_CANCELLED', 'SOURCE_BUSY', 'SOURCE_DOCUMENT_NOT_FOUND']);
const EXPIRED_SESSION = 'Önceki kaynak oturumu kullanılamıyor. Gerekirse belgeleri yeniden yükleyin.';

function localUploadProblem(file, current, limits) {
  if ((current?.belgeler.length ?? 0) >= limits.belge) return `en çok ${NUMBER.format(limits.belge)} belge eklenebilir.`;
  if ((current?.butce.boyut.kullanilan ?? 0) + file.size > limits.toplamBoyut) return `toplam ${formatBytes(limits.toplamBoyut)} sınırı aşılır.`;
  return null;
}

function formatBytes(bytes) {
  if (bytes === 0) return '0 KB';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toLocaleString('tr-TR', { maximumFractionDigits: 1 })} MB`;
  return `${NUMBER.format(Math.max(1, Math.round(bytes / 1024)))} KB`;
}

function documentSummary(document) {
  const summary = document.ozet ?? {};
  if (document.dosyaTuru === 'pdf') {
    const partial = summary.okunan_sayfa !== summary.sayfa ? ` · ${NUMBER.format(summary.okunan_sayfa ?? 0)} sayfası okundu` : '';
    return `${NUMBER.format(summary.sayfa ?? 0)} sayfa${partial}`;
  }
  if (document.dosyaTuru === 'xlsx') return `${NUMBER.format(summary.calisma_sayfasi ?? 0)} çalışma sayfası · ${NUMBER.format(summary.hucre ?? 0)} hücre`;
  return `${NUMBER.format(summary.paragraf ?? 0)} paragraf · ${NUMBER.format(summary.baslik ?? 0)} başlık · ${NUMBER.format(summary.tablo ?? 0)} tablo`;
}

export function StudioSources({ options, value, onChange, onFailure, locked = false, loadingDraft = false, describePlacement = null }) {
  const id = useId();
  const [session, setSession] = useState(null);
  const [availableSessions, setAvailableSessions] = useState([]);
  const [listAttempt, setListAttempt] = useState(0);
  const [listError, setListError] = useState(null);
  const [listing, setListing] = useState(false);
  const [listStatus, setListStatus] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [progress, setProgress] = useState(null);
  const [problems, setProblems] = useState([]);
  const [dragging, setDragging] = useState(false);
  // 4I-E4B: incelenen belge (kimlik ve ad); pencere kapanınca odak açan düğmeye döner.
  const [inspecting, setInspecting] = useState(null);
  const controllerRef = useRef(null);
  const uploadingRef = useRef(false);
  const refreshRef = useRef(null);
  const mounted = useRef(true);
  const checkedSession = useRef(null);
  const checkedExpiry = useRef(null);
  const valueRef = useRef(value);
  valueRef.current = value;
  const headingRef = useRef(null);
  const inputRef = useRef(null);
  const listRef = useRef(null);
  const retryListRef = useRef(null);
  const listSummaryRef = useRef(null);
  const previousListRef = useRef(null);
  const pendingFocusRef = useRef(null);
  const limits = options?.sinirlar;
  const open = options?.durum === 'acik' && limits;
  // Aynı eşzamansız akıştaki ardışık güncellemeler birbirini ezmesin diye son değer hemen yazılır.
  const update = useCallback((patch, context) => {
    valueRef.current = { ...valueRef.current, ...patch };
    onChange(valueRef.current, context);
  }, [onChange]);
  const adopt = useCallback((view, { unavailable = null, edited = false } = {}) => {
    if (view?.oturum !== valueRef.current.oturum) setInspecting(null);
    setSession(view);
    checkedSession.current = view?.oturum ?? null;
    const previous = view?.oturum === valueRef.current.oturum ? valueRef.current.sureSonu : null;
    const measuredNow = performance.now();
    const deadline = view ? Math.max(previous ?? 0, (view.measuredAt ?? measuredNow) + view.kalanMs) : null;
    update({
      oturum: view?.oturum ?? null, belgeSayisi: view?.belgeler.length ?? 0, belgeKimlikleri: view?.belgeler.map(({ kimlik }) => kimlik) ?? [],
      // 4I-E2: kaynak yerleşimi için belge kimliği, adı ve türü (üretimde yalnızca kimlik ve beklenen kapsam gönderilir).
      belgeOzetleri: studioSourceSummaries(view?.belgeler ?? []),
      dogrulandi: !view || (!view.isleniyor && deadline > measuredNow), sureSonu: deadline
    }, { unavailable, edited, synced: Boolean(view) });
  }, [update]);

  const refreshSession = useCallback(async (sessionId, { signal, onProblem = (message) => setProblems([message]) } = {}) => {
    refreshRef.current?.abort();
    const controller = new AbortController();
    refreshRef.current = controller;
    setRefreshing(true);
    update({ dogrulandi: false });
    try {
      const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
      const result = await readReportSourceSession(sessionId, { signal: combined });
      if (combined.aborted || !mounted.current || valueRef.current.oturum !== sessionId) return null;
      if (result.ok && result.kaynakOturumu.oturum === sessionId) {
        adopt(result.kaynakOturumu);
        return result.kaynakOturumu;
      }
      if (SOURCE_ACCESS_LOST.has(result.code)) onFailure?.(result);
      else if (SESSION_GONE.has(result.code)) {
        adopt(null, { unavailable: sessionId });
        onProblem(EXPIRED_SESSION);
      } else onProblem(result.message ?? 'Kaynak oturumu doğrulanamadı.');
      return null;
    } finally {
      if (refreshRef.current === controller) {
        refreshRef.current = null;
        if (mounted.current) setRefreshing(false);
      }
    }
  }, [adopt, onFailure, update]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      controllerRef.current?.abort();
      refreshRef.current?.abort();
      if (controllerRef.current && valueRef.current.yukleniyor) update({ yukleniyor: false }, { cleanup: true, interrupted: uploadingRef.current });
      checkedSession.current = null;
    };
  }, [update]);

  // Yenilemede yalnız bu sekmenin seçtiği kaynak oturumu yeniden okunur.
  useEffect(() => {
    if (!open || !value.oturum || checkedSession.current === value.oturum) return;
    checkedSession.current = value.oturum;
    void refreshSession(value.oturum);
  }, [open, value.oturum, refreshSession]);

  useEffect(() => {
    if (!open || value.oturum) return undefined;
    const controller = new AbortController();
    setListing(true);
    setListStatus('Önceki kaynak oturumları denetleniyor.');
    listReportSourceSessions({ signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) return;
      setListing(false);
      if (result.ok) {
        const now = performance.now();
        setAvailableSessions(result.kaynakOturumlari.filter((item) => (item.receivedAt ?? item.measuredAt) + item.kalanMs > now));
        const retry = retryListRef.current;
        if (retry && retry.ownerDocument.activeElement === retry) {
          pendingFocusRef.current = { kind: 'sessions' };
        }
        setListError(null);
        setListStatus('');
      } else if (SOURCE_ACCESS_LOST.has(result.code)) {
        onFailure?.(result);
      } else {
        setAvailableSessions([]);
        setListError(result.message);
        setListStatus('Önceki kaynak oturumları listelenemedi.');
      }
    });
    return () => controller.abort();
  }, [open, value.oturum, listAttempt, onFailure]);

  useEffect(() => {
    if (!open || value.oturum || !availableSessions.length) return undefined;
    const deadline = (item) => (item.receivedAt ?? item.measuredAt) + item.kalanMs;
    const nextExpiry = Math.min(...availableSessions.map(deadline));
    const timer = setTimeout(() => {
      const now = performance.now();
      const remaining = availableSessions.filter((item) => deadline(item) > now);
      const list = previousListRef.current;
      const active = list?.ownerDocument.activeElement;
      const activeRow = active?.closest('li');
      const activeIndex = list ? Array.from(list.querySelectorAll('li')).indexOf(activeRow) : -1;
      if (list?.contains(active) && (!remaining.length || (activeIndex >= 0 && !remaining.includes(availableSessions[activeIndex])))) {
        pendingFocusRef.current = { kind: 'sessions' };
      }
      setAvailableSessions(remaining);
    }, Math.max(1, Math.ceil(nextExpiry - performance.now())));
    return () => clearTimeout(timer);
  }, [availableSessions, open, value.oturum]);

  const expired = Boolean(value.oturum && value.sureSonu != null && value.sureSonu <= performance.now());
  useEffect(() => {
    if (!expired) checkedExpiry.current = null;
    else if (!value.yukleniyor && !refreshing && !refreshRef.current && checkedExpiry.current !== value.oturum) {
      // İstek başlangıcından hesaplanan süre, sunucudaki gerçek süreden önce bitebilir.
      checkedExpiry.current = value.oturum;
      void refreshSession(value.oturum);
    }
  }, [expired, value.oturum, value.yukleniyor, refreshing, refreshSession]);

  // İşlem odağı yerinde kaldıysa sonuca göre listeye, sonraki belgeye ya da kart başlığına aktarılır.
  useEffect(() => {
    const target = pendingFocusRef.current;
    if (!target || value.yukleniyor) return;
    pendingFocusRef.current = null;
    if (target.kind === 'sessions') {
      (listSummaryRef.current ?? headingRef.current)?.focus();
      return;
    }
    const buttons = listRef.current?.querySelectorAll('.ers-source-remove') ?? [];
    const button = buttons[Math.min(target.index, buttons.length - 1)];
    const fallback = inputRef.current?.disabled ? headingRef.current : inputRef.current;
    (button && !button.disabled ? button : fallback ?? headingRef.current)?.focus();
  });

  if (!open) return null;

  const noteText = value.ekBilgi ?? '';
  const noteError = studioSourceNoteError(noteText);
  const documents = session?.belgeler ?? [];
  const budget = session?.butce;
  const busy = locked || studioSourcesPending(value, performance.now());
  const currentTime = performance.now();
  const resumable = availableSessions;
  const visibleListStatus = listStatus || (resumable.length
    ? `${NUMBER.format(resumable.length)} önceki kaynak oturumu bulundu.` : 'Açık önceki kaynak oturumu bulunamadı.');
  const remainingMinutes = value.sureSonu != null
    ? Math.min(limits.omurDakika, Math.max(0, Math.ceil((value.sureSonu - performance.now()) / 60000)))
    : null;

  const upload = async (fileList) => {
    const files = [...fileList];
    if (locked || !files.length || controllerRef.current || (valueRef.current.oturum && !session)
      || studioSourcesPending(valueRef.current, performance.now())) return;
    const names = new Map();
    for (const { name } of files) names.set(name, (names.get(name) ?? 0) + 1);
    const displayName = ({ name }, index) => names.get(name) > 1 ? `${name} (seçim ${NUMBER.format(index + 1)})` : name;
    const controller = new AbortController();
    controllerRef.current = controller;
    uploadingRef.current = true;
    const issues = [];
    const recordProblem = (message) => issues.push(message);
    let current = session;
    let quotaRefreshed = false;
    let processed = 0;
    setProblems([]);
    update({ yukleniyor: true }, { edited: true });
    try {
      for (const [index, file] of files.entries()) {
        if (controller.signal.aborted) break;
        const label = displayName(file, index);
        const type = reportSourceDeclaredType(normalizeReportSourceName(file.name));
        const invalid = !type ? 'desteklenmeyen dosya türü. Yalnızca DOCX, metin tabanlı PDF ve XLSX yüklenebilir.'
          : file.size === 0 ? 'dosya boş.'
            : file.size > limits.dosyaBoyutu ? `dosya ${formatBytes(limits.dosyaBoyutu)} sınırını aşıyor.` : null;
        if (invalid) {
          issues.push(`${label}: ${invalid}`);
          processed = index + 1;
          continue;
        }
        setProgress({ ad: label, sira: index + 1, toplam: files.length });
        let quotaProblem = localUploadProblem(file, current, limits);
        if (quotaProblem && current && !quotaRefreshed) {
          // Bir başka sekme belgeleri kaldırmışsa yerel kota değerleri eski olabilir.
          quotaRefreshed = true;
          const refreshed = await refreshSession(current.oturum, { signal: controller.signal, onProblem: recordProblem });
          if (!refreshed || !valueRef.current.dogrulandi || controller.signal.aborted || !mounted.current) break;
          current = refreshed;
          quotaProblem = localUploadProblem(file, current, limits);
        }
        if (quotaProblem) {
          issues.push(`${label}: ${quotaProblem}`);
          processed = index + 1;
          continue;
        }
        let icerik;
        try {
          icerik = await readFileAsBase64(file, { signal: controller.signal });
        } catch {
          if (controller.signal.aborted) break;
          issues.push(`${label}: dosya okunamadı.`);
          processed = index + 1;
          continue;
        }
        if (controller.signal.aborted) break;
        if (!current) {
          const created = await createReportSourceSession({ signal: controller.signal });
          if (!mounted.current) break;
          if (!created.ok) {
            if (SOURCE_ACCESS_LOST.has(created.code)) {
              onFailure?.(created);
              break;
            }
            if (created.code !== 'REQUEST_CANCELLED') issues.push(created.message);
            setListAttempt((attempt) => attempt + 1);
            break;
          }
          current = created.kaynakOturumu;
          adopt(current);
        }
        if (controller.signal.aborted) break;
        processed = index + 1;
        const result = await uploadReportSource(current.oturum, { ad: file.name, icerik }, { signal: controller.signal });
        if (!mounted.current) break;
        if (result.ok) {
          current = result.kaynakOturumu;
          adopt(current);
        } else {
          if (SOURCE_ACCESS_LOST.has(result.code)) {
            onFailure?.(result);
            break;
          }
          if (SESSION_GONE.has(result.code)) {
            adopt(null, { unavailable: current.oturum });
            issues.push(EXPIRED_SESSION);
            break;
          }
          if (UNCERTAIN_RESULT.has(result.code)) {
            if (controller.signal.aborted) setProgress({ verifying: true });
            const refreshed = await refreshSession(current.oturum, { onProblem: recordProblem });
            if (valueRef.current.oturum === current.oturum && (!refreshed || !valueRef.current.dogrulandi)) {
              issues.push(`${label}: Yükleme sonucu doğrulanamadı. Devam etmeden önce oturumu yeniden denetleyin.`);
            } else if (refreshed && result.code !== 'REQUEST_CANCELLED') {
              issues.push(`${label}: Yükleme yanıtı doğrulanamadı. Sunucudaki güncel belge listesi getirildi.`);
            }
            break;
          }
          issues.push(`${label}: ${result.message}`);
          const refreshed = await refreshSession(current.oturum, { onProblem: recordProblem });
          if (!refreshed || !valueRef.current.dogrulandi) break;
          current = refreshed;
        }
      }
    } finally {
      if (controller.signal.aborted) issues.push('Yükleme durduruldu. Tamamlanan belgeler listede kalır.');
      if (processed < files.length) issues.push('Yükleme isteği gönderilmeyen dosyalar: ' + files.slice(processed).map((file, index) => displayName(file, processed + index)).join(', '));
      controllerRef.current = null;
      uploadingRef.current = false;
      if (mounted.current) {
        setProgress(null);
        setProblems(issues);
        update({ yukleniyor: false });
      }
    }
  };

  const remove = async (documentId, origin) => {
    if (locked || !session || controllerRef.current || studioSourcesPending(valueRef.current, performance.now())) return;
    const controller = new AbortController();
    controllerRef.current = controller;
    const ownerDocument = origin.ownerDocument;
    let restoreFocus = ownerDocument.activeElement === origin;
    const trackFocus = (event) => { if (event.target !== origin && event.target !== ownerDocument.body) restoreFocus = false; };
    ownerDocument.addEventListener('focusin', trackFocus);
    setProblems([]);
    update({ yukleniyor: true }, { edited: true });
    try {
      const result = await deleteReportSource(session.oturum, documentId, { signal: controller.signal });
      if (!mounted.current) return;
      if (SOURCE_ACCESS_LOST.has(result.code)) {
        onFailure?.(result);
      } else if (SESSION_GONE.has(result.code) || (result.ok && !documentId && result.silindi)) {
        adopt(null, { unavailable: session.oturum });
      } else if (result.ok && result.kaynakOturumu) {
        adopt(result.kaynakOturumu);
      } else if (result.ok || UNCERTAIN_RESULT.has(result.code)) {
        const refreshed = await refreshSession(session.oturum);
        if (!mounted.current) return;
        if (refreshed && (!documentId || refreshed.belgeler.some((item) => item.kimlik === documentId))) {
          setProblems([documentId ? 'Belge hâlâ oturumda. Gerekirse kaldırmayı yeniden deneyin.' : 'Kaynak oturumu hâlâ açık. Gerekirse temizlemeyi yeniden deneyin.']);
        }
      } else setProblems([result.message]);
    } finally {
      ownerDocument.removeEventListener('focusin', trackFocus);
      controllerRef.current = null;
      if (mounted.current) {
        if (restoreFocus) pendingFocusRef.current = { kind: 'document', index: Math.max(0, documents.findIndex((item) => item.kimlik === documentId)) };
        update({ yukleniyor: false });
      }
    }
  };

  const focusHeadingFrom = (origin) => {
    if (origin.ownerDocument.activeElement === origin) headingRef.current?.focus({ preventScroll: true });
  };

  return <section className="ers-card ers-sources" aria-labelledby={`${id}-baslik`}>
    <div className="ers-section-head">
      <h3 id={`${id}-baslik`} ref={headingRef} tabIndex={-1}>Ek kaynaklar <span className="ers-optional">isteğe bağlı</span></h3>
      <p>Rapora yöneticinin ek bilgisini ve destekleyici belgeleri ekleyin. Ek kaynaklar doğrulanmış Rota kaydı değildir; Bilgin bunları ayrı ve atıflı kanıt olarak kullanır, çelişkileri açıkça belirtir.</p>
    </div>

    <label className="ers-field">
      <span className="ers-field-head"><span className="ers-field-label">Ek bilgi</span>
        <span className={`ers-field-hint${noteError ? ' is-over' : ''}`}>{NUMBER.format(reportSourceNoteLength(noteText))}/{NUMBER.format(limits.ekBilgi)}</span></span>
      <textarea className="ers-textarea" rows={4} value={noteText}
        aria-invalid={noteError ? true : undefined} aria-describedby={noteError ? `${id}-not-hata` : `${id}-not-ipucu`}
        placeholder="Örn. Bu dönem tedarik gecikmesi nedeniyle iki proje yeniden planlandı."
        onChange={(event) => update({ ekBilgi: event.target.value }, { edited: true, noteEdited: true })} />
      {noteError ? <small className="ers-field-error" id={`${id}-not-hata`} role="status">{noteError}</small>
        : <small className="ers-hint" id={`${id}-not-ipucu`}>Talimat değil, bilgi olarak kullanılır; kapsamı, sayıları ve zorunlu açıklamaları değiştiremez.</small>}
    </label>

    <div className="ers-field">
      <div className="ers-field-head">
        <span className="ers-field-label" id={`${id}-belgeler`}>Belgeler</span>
        <span className="ers-field-hint">DOCX, metin tabanlı PDF, XLSX · dosya başına {formatBytes(limits.dosyaBoyutu)}</span>
      </div>
      {!value.oturum && <p role="status" className="ers-hint">{visibleListStatus}</p>}
      {!value.oturum && listError && <div>
        <p>{listError}</p>
        <button ref={retryListRef} type="button" className="btn btn-ghost" aria-disabled={listing}
          onClick={() => { if (!listing && !locked) setListAttempt((attempt) => attempt + 1); }}>Oturumları yeniden listele</button>
      </div>}
      {!value.oturum && resumable.length > 0 && <details ref={previousListRef}>
        <summary ref={listSummaryRef}>Önceki kaynak oturumları ({resumable.length})</summary>
        <ul className="ers-sources-list">
          {resumable.map((item) => <li key={item.oturum} className="ers-source-item">
            <span className="ers-source-copy">
              <strong>{item.belgeler[0]?.ad ?? 'Boş kaynak oturumu'}</strong>
              <small>{NUMBER.format(item.belgeler.length)} belge · {NUMBER.format(Math.ceil(((item.receivedAt ?? item.measuredAt) + item.kalanMs - currentTime) / 60000))} dakika</small>
              {Number.isFinite(Date.parse(item.olusturma)) && <small>Açılış: {SESSION_DATE.format(new Date(item.olusturma))}</small>}
              {item.belgeler.length > 1 && <small>{item.belgeler.slice(1).map(({ ad }) => ad).join(', ')}</small>}
            </span>
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={(event) => {
              if (controllerRef.current || valueRef.current.oturum) return;
              focusHeadingFrom(event.currentTarget);
              setProblems([]);
              update({ oturum: item.oturum, dogrulandi: false }, { edited: true });
            }}>Oturumu aç</button>
          </li>)}
        </ul>
      </details>}
      <label className={`ers-dropzone${dragging ? ' is-dragging' : ''}${busy ? ' is-busy' : ''}`}
        onDragOver={(event) => { event.preventDefault(); if (!busy) setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => { event.preventDefault(); setDragging(false); upload(event.dataTransfer.files); }}>
        <input ref={inputRef} type="file" className="ers-visually-hidden" multiple accept={ACCEPT} disabled={busy}
          aria-labelledby={`${id}-belgeler`} aria-describedby={`${id}-gorsel`} onChange={(event) => {
            const files = [...event.currentTarget.files];
            event.currentTarget.value = '';
            void upload(files);
          }} />
        <Icons.Upload size={18} aria-hidden="true" />
        <span><strong>Dosya seçin</strong> ya da buraya sürükleyin</span>
        <small>En çok {NUMBER.format(limits.belge)} belge, toplam {formatBytes(limits.toplamBoyut)}</small>
      </label>
      <p className="ers-hint" id={`${id}-gorsel`}><Icons.Info size={12} aria-hidden="true" /> Yalnızca metin ve tablolar okunur. Görseller, grafikler, diyagramlar ve taranmış sayfalar analiz edilmez.</p>
    </div>

    <div aria-live="polite" className="ers-sources-live">
      {progress && <div className="ers-sources-progress">
        <span className="ers-save-spinner" aria-hidden="true" />
        {progress.verifying ? <span>Yükleme durduruldu; sonuç denetleniyor.</span> : <>
          <span>{progress.ad} işleniyor ({NUMBER.format(progress.sira)}/{NUMBER.format(progress.toplam)})</span>
          <button type="button" className="btn ers-sources-cancel" onClick={(event) => {
            focusHeadingFrom(event.currentTarget);
            controllerRef.current?.abort();
            setProgress({ verifying: true });
          }}>Durdur</button>
        </>}
      </div>}
    </div>
    {problems.length > 0 && <div className="ers-sources-problems" role="alert">
      <Icons.Alert size={13} aria-hidden="true" />
      <ul>{problems.map((problem, index) => <li key={index}>{problem}</li>)}</ul>
    </div>}
    {value.oturum && !value.yukleniyor && <div>
      {!value.dogrulandi && (refreshing ? <p role="status">Kaynak oturumu denetleniyor.</p>
        : <button type="button" className="btn btn-ghost" onClick={(event) => {
          focusHeadingFrom(event.currentTarget);
          setProblems([]);
          if (!refreshRef.current) void refreshSession(value.oturum);
        }}>Kaynak oturumunu yeniden denetle</button>)}
      {!refreshing && <button type="button" className="btn btn-ghost" onClick={(event) => {
        focusHeadingFrom(event.currentTarget);
        adopt(null, { edited: true });
        setProblems([]);
      }}>Oturum seçimini kaldır</button>}
    </div>}

    {documents.length > 0 && <ul ref={listRef} className="ers-sources-list" aria-label="Yüklenen belgeler">
      {documents.map((document) => <li key={document.kimlik} className="ers-source-item">
        <span className="ers-source-type" aria-hidden="true">{FILE_TYPE_LABELS[document.dosyaTuru] ?? document.dosyaTuru}</span>
        <span className="ers-source-copy">
          <strong className="ers-source-name">{document.ad} · Belge {document.kimlik.slice(1)}</strong>
          <small>{[FILE_TYPE_LABELS[document.dosyaTuru], formatBytes(document.boyut), documentSummary(document), `${NUMBER.format(document.karakter)} karakter`].join(' · ')}</small>
          {document.kapsam && <span className="ers-source-scope"><Icons.Filter size={11} aria-hidden="true" /> Kapsam: {document.kapsam.etiket}</span>}
          {document.uyarilar.length > 0 && <ul className="ers-source-warnings">
            {document.uyarilar.map((warning) => <li key={warning.kod}>{warning.metin}</li>)}
          </ul>}
        </span>
        <button type="button" className="btn ghost sm ers-source-inspect" disabled={!value.dogrulandi || value.yukleniyor}
          aria-label={`${document.ad}, belge ${document.kimlik.slice(1)}, incele${document.dosyaTuru === 'docx' ? '' : ' ve kapsam seç'}`}
          onClick={() => setInspecting({ oturum: session.oturum, kimlik: document.kimlik, ad: document.ad })}>
          <Icons.Search size={13} aria-hidden="true" /> İncele
        </button>
        <button type="button" className="btn btn-ghost ers-source-remove" disabled={busy}
          aria-label={`${document.ad}, belge ${document.kimlik.slice(1)}, kaldır`} onClick={(event) => {
            if (window.confirm('Bu belge kaldırılacak. Belgeye bağlı rapor taslakları da kullanılamaz olacak. Devam edilsin mi?')) {
              void remove(document.kimlik, event.currentTarget);
            }
          }}>
          <Icons.Trash size={14} aria-hidden="true" />
        </button>
      </li>)}
    </ul>}

    {inspecting && inspecting.oturum === session?.oturum && inspecting.oturum === value.oturum && <StudioSourceInspector restoreFocusRef={headingRef} sessionId={session.oturum} documentId={inspecting.kimlik} documentName={inspecting.ad}
      editable={!busy && !loadingDraft} sessionBusy={session.isleniyor} placement={describePlacement?.(inspecting.kimlik) ?? null} remainingMinutes={remainingMinutes}
      onSession={(view, { changed }) => {
        const current = valueRef.current;
        if (current.oturum !== view.oturum || current.belgeOzetleri?.some((item) => {
          const incoming = view.belgeler.find(({ kimlik }) => kimlik === item.kimlik);
          return incoming && (incoming.kapsamSurumu ?? 0) < (item.kapsamSurumu ?? 0);
        })) return false;
        refreshRef.current?.abort();
        adopt(view, { edited: changed });
      }}
      onFailure={(result) => {
        if (valueRef.current.oturum !== inspecting.oturum) return;
        refreshRef.current?.abort();
        if (SESSION_GONE.has(result.code)) {
          adopt(null, { unavailable: inspecting.oturum });
          setProblems([EXPIRED_SESSION]);
        } else if (result.code === 'SOURCE_DOCUMENT_NOT_FOUND') {
          setProblems(['Belge artık kaynak oturumunda değil.']);
          setInspecting(null);
          void refreshSession(inspecting.oturum);
        } else if (result.code === 'SOURCE_SELECTION_CHANGED' || UNCERTAIN_RESULT.has(result.code)) update({ dogrulandi: false });
        else onFailure?.(result);
      }} onClose={() => setInspecting(null)} />}

    {session && <div className="ers-sources-foot">
      <span>
        {budget && `Belge ${NUMBER.format(budget.belge.kullanilan)}/${NUMBER.format(budget.belge.sinir)} · metin ${NUMBER.format(budget.karakter.kullanilan)}/${NUMBER.format(budget.karakter.sinir)} karakter · PDF ${NUMBER.format(budget.pdfSayfa.kullanilan)}/${NUMBER.format(budget.pdfSayfa.sinir)} sayfa · dosya boyutu ${formatBytes(budget.boyut.kullanilan)}/${formatBytes(budget.boyut.sinir)} · Excel ${NUMBER.format(budget.calismaSayfasi.kullanilan)}/${NUMBER.format(budget.calismaSayfasi.sinir)} çalışma sayfası, ${NUMBER.format(budget.hucre.kullanilan)}/${NUMBER.format(budget.hucre.sinir)} hücre`}
        {remainingMinutes !== null && ` · ${remainingMinutes > 0 ? `${NUMBER.format(remainingMinutes)} dakika sonra silinir` : 'kalan süre doğrulanmalı'}`}
      </span>
      {budget?.yukleme && <small>Yükleme denemesi {NUMBER.format(budget.yukleme.kullanilan)}/{NUMBER.format(budget.yukleme.sinir)}</small>}
      <button type="button" className="btn btn-ghost" disabled={busy} onClick={(event) => {
        if (window.confirm('Bu oturumdaki tüm belgeler silinecek. Kaynaklara bağlı rapor taslakları da kullanılamaz olacak. Devam edilsin mi?')) {
          void remove(null, event.currentTarget);
        }
      }}>Tümünü temizle</button>
    </div>}
  </section>;
}
