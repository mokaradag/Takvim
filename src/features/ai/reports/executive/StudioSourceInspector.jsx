'use client';
import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Icons } from '../../../../components/icons';
import { useModalFocusTrap } from '../../../../hooks/useModalFocusTrap.js';
import { inspectReportSource } from './studioClient.js';
import {
  inspectionConsequence, inspectionFacts, inspectionResultMessage, inspectionScopeRequest, PAGE_STATE_LABELS,
  pdfExtendRange, pdfRangeCheck, pdfRangeSummary, pdfSelectionFrom, xlsxGrid, xlsxRangeCheck, xlsxRangeFromCells, xlsxSelectionFrom
} from './studioSourceInspection.js';

/**
 * Bilgin Aşama 4I-E4B — kaynak inceleme penceresi.
 *
 * Sunucunun çıkardığı sınırlı metni ve hücre değerlerini düz metin olarak gösterir: ham dosya, HTML, görsel, bağlantı
 * ya da etkin içerik yoktur. İnceleme model çağırmaz ve taslağı değiştirmez. Kapsam (PDF sayfa aralığı, Excel çalışma
 * sayfası ve hücre aralığı) yalnızca düzenlenebilir kipte ve açık onayla değiştirilir; sonucunu sunucu ölçer.
 */

const NUMBER = new Intl.NumberFormat('tr-TR');
const SESSION_GONE = new Set(['SOURCE_SESSION_EXPIRED', 'SOURCE_SESSION_NOT_FOUND']);
const missingSource = ({ code }) => SESSION_GONE.has(code) || code === 'SOURCE_DOCUMENT_NOT_FOUND';
const ACCESS_LOST = new Set(['UNAUTHORIZED', 'SESSION_REQUIRED', 'SOURCES_DISABLED']);

function problemText(result) {
  if (SESSION_GONE.has(result.code)) return 'Kaynak oturumunun süresi doldu ya da oturum kapatıldı. Belgeyi yeniden yükleyin.';
  if (result.code === 'SOURCE_DOCUMENT_NOT_FOUND') return 'Belge artık oturumda değil.';
  return result.message || 'Önizleme alınamadı.';
}

export function StudioSourceInspector({ sessionId, documentId, documentName, editable = false, restoreFocusRef = null, sessionBusy = false, placement = null, remainingMinutes = null, onSession, onFailure, onClose }) {
  const id = useId();
  const containerRef = useRef(null);
  const closeRef = useRef(null);
  const confirmRef = useRef(null);
  const applyRef = useRef(null);
  const statusRef = useRef(null);
  const [state, setState] = useState({ status: 'loading', preview: null, problem: null });
  const [attempt, setAttempt] = useState(0);
  const [pdf, setPdf] = useState(null);
  const [viewSheet, setViewSheet] = useState(null);
  const [xlsx, setXlsx] = useState(null);
  const [focusPage, setFocusPage] = useState(1);
  const [anchor, setAnchor] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const controllerRef = useRef(null);
  const preserveSelection = useRef(null);
  const stalePreview = useRef(false);
  const returning = useRef(false);
  // Çağıranın her çizimde yeni işlev vermesi önizlemeyi yeniden istemesin diye geri çağrılar ref üzerinden okunur.
  const callbacks = useRef({ onSession, onFailure, onClose });
  callbacks.current = { onSession, onFailure, onClose };
  const busy = saving || state.status === 'loading';
  useModalFocusTrap({ containerRef, restoreFocusRef, initialFocusRef: closeRef, onClose, blocked: saving, priority: 500 });

  const adoptPreview = useCallback((preview) => {
    setState({ status: 'ready', preview, problem: null });
    setViewSheet(null);
    if (preview.dosyaTuru === 'pdf') {
      setPdf(pdfSelectionFrom(preview));
      setFocusPage(preview.kapsam?.tur === 'sayfa' ? preview.kapsam.sayfa[0] : 1);
    }
    if (preview.dosyaTuru === 'xlsx') setXlsx(xlsxSelectionFrom(preview));
    setAnchor(null);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setState((current) => ({ ...current, status: 'loading', problem: null }));
    // İstek başladığındaki kart görünümüyle karşılaştır. Arada üyelik değişmişse önizlemeyi yeniden oku.
    const acceptSession = callbacks.current.onSession;
    inspectReportSource(sessionId, documentId, {}, { signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) return;
      if (result.ok) {
        if (acceptSession?.(result.kaynakOturumu, { changed: false }) === false) {
          if (!stalePreview.current) {
            stalePreview.current = true;
            setAttempt((value) => value + 1);
          } else setState({ status: 'error', preview: null, problem: 'Kaynak kapsamı değişti. Önizlemeyi yeniden yükleyin.' });
          return;
        }
        stalePreview.current = false;
        setMessage((current) => current ? 'Sunucudaki güncel kapsam okundu.' : '');
        // Meşgul oturumda yazma yapılmadı. Sunucu özetini yenilerken girilen aralığı koru.
        if (preserveSelection.current !== null && preserveSelection.current === (result.belge.kapsamSurumu ?? 0)) setState({ status: 'ready', preview: result.belge, problem: null });
        else adoptPreview(result.belge);
        if (!result.kaynakOturumu.isleniyor) preserveSelection.current = null;
      } else if (ACCESS_LOST.has(result.code)) {
        callbacks.current.onFailure?.(result);
        callbacks.current.onClose();
      } else {
        if (missingSource(result)) callbacks.current.onFailure?.(result, true);
        setState({ status: 'error', preview: null, problem: problemText(result) });
      }
    });
    return () => controller.abort();
  }, [sessionId, documentId, attempt, adoptPreview]);

  useEffect(() => () => controllerRef.current?.abort(), []);
  useEffect(() => {
    if (confirming) confirmRef.current?.focus();
    else if (returning.current) {
      returning.current = false;
      applyRef.current?.focus();
    } else if (message) statusRef.current?.focus();
  }, [confirming, message]);

  const preview = state.preview;
  const facts = preview ? inspectionFacts(preview) : null;
  const visibleSheet = editable ? xlsx?.sayfa : viewSheet ?? preview?.kapsam?.sayfa ?? xlsx?.sayfa;
  const sheet = preview?.dosyaTuru === 'xlsx' ? preview.calismaSayfalari.find((item) => item.ad === visibleSheet) ?? null : null;
  const check = !preview ? { ok: false } : preview.dosyaTuru === 'pdf' && pdf ? pdfRangeCheck(editable ? pdf : pdfSelectionFrom(preview), preview.sayfalar.length)
    : preview.dosyaTuru === 'xlsx' && xlsx ? xlsxRangeCheck(editable ? xlsx : xlsxSelectionFrom(preview), sheet) : { ok: true };
  const pdfSummary = preview?.dosyaTuru === 'pdf' && check.ok ? pdfRangeSummary(preview, check.sayfa) : null;
  const unreadableRange = Boolean(pdfSummary && !pdfSummary.okunabilir);
  const requested = editable && preview && preview.kapsanabilir && !unreadableRange ? inspectionScopeRequest(preview, check) : undefined;
  const consequence = preview ? inspectionConsequence(preview, requested) : null;
  const selectedBounds = preview?.dosyaTuru === 'xlsx' && (editable || sheet?.ad === preview.kapsam?.sayfa) && check.ok ? check.bounds : null;

  const gridRange = anchor ? anchor.gridRange : editable && check.ok ? check.kapsam?.aralik : sheet?.secim;
  const grid = useMemo(() => xlsxGrid(sheet && { ...sheet, secim: gridRange }), [sheet, gridRange]);

  const changeSelection = (update) => {
    if (busy) return;
    if (pdf) setAnchor(null);
    setViewSheet(null);
    setConfirming(false);
    setMessage('');
    update();
  };

  const apply = async () => {
    // Kayıt sürerken ya da önizleme yeniden yüklenirken eski görünümden türeyen kapsam gönderilmez.
    if (requested === undefined || busy) return;
    const controller = new AbortController();
    controllerRef.current = controller;
    setSaving(true);
    const result = await inspectReportSource(sessionId, documentId, { kapsam: requested, kapsamSurumu: preview.kapsamSurumu ?? 0 }, { signal: controller.signal });
    if (controller.signal.aborted) return;
    controllerRef.current = null;
    setSaving(false);
    setConfirming(false);
    if (result.ok) {
      if (onSession?.(result.kaynakOturumu, { changed: result.degisti, invalidated: result.gecersizTaslak }) === false) {
        setAttempt((value) => value + 1);
        return;
      }
      adoptPreview(result.belge);
      setMessage(inspectionResultMessage(result));
    } else if (ACCESS_LOST.has(result.code)) {
      onFailure?.(result);
      onClose();
    } else {
      setMessage(problemText(result));
      preserveSelection.current = result.code === 'SOURCE_BUSY' ? preview.kapsamSurumu ?? 0 : null;
      if (missingSource(result)) {
        onFailure?.(result, true);
        setState({ status: 'error', preview: null, problem: problemText(result) });
      } else if (preserveSelection.current !== null || ['SOURCE_SELECTION_CHANGED', 'REQUEST_TIMEOUT', 'NETWORK', 'INVALID_RESPONSE', 'REQUEST_FAILED', 'REQUEST_CANCELLED'].includes(result.code)) {
        onFailure?.(result);
        setAttempt((value) => value + 1);
      }
    }
  };

  const recheck = () => {
    if (busy) return;
    closeRef.current?.focus();
    setAttempt((value) => value + 1);
  };

  const pagePick = (page, extend) => {
    if (busy) return;
    setFocusPage(page);
    if (!editable || !preview.kapsanabilir) return;
    if (!extend || (check.sayfa && page >= check.sayfa[0] && page <= check.sayfa[1])) return;
    changeSelection(() => {
      const start = check.sayfa ? (page < check.sayfa[0] ? check.sayfa[1] : check.sayfa[0]) : focusPage;
      const [first, last] = pdfExtendRange(start, page);
      setPdf({ kip: 'aralik', ilk: String(first), son: String(last) });
    });
  };

  const cellPick = (cell, extend) => {
    if (!editable) return;
    changeSelection(() => {
      if (extend || anchor) {
        const from = anchor ?? (check.bounds ? { sutun: check.bounds.ilkSutun, satir: check.bounds.ilkSatir } : cell);
        setXlsx((current) => ({ ...current, kip: 'aralik', aralik: xlsxRangeFromCells(from, cell) }));
        setAnchor(null);
      } else {
        setXlsx((current) => ({ ...current, kip: 'aralik', aralik: xlsxRangeFromCells(cell, cell) }));
        setAnchor({ ...cell, gridRange });
      }
    });
  };

  const focusedPage = preview?.dosyaTuru === 'pdf' ? preview.sayfalar[focusPage - 1] ?? preview.sayfalar[0] : null;
  const inRange = (page) => (check.ok && check.sayfa ? page >= check.sayfa[0] && page <= check.sayfa[1] : true);

  return <div className="ers-modal-backdrop">
    <div ref={containerRef} className="ers-modal ers-inspector" role="dialog" aria-modal="true" aria-labelledby={`${id}-baslik`} aria-describedby={`${id}-alt`} aria-busy={busy || undefined}>
      <header className="ers-modal-head">
        <span className="ers-modal-icon" aria-hidden="true"><Icons.Search size={16} /></span>
        <div><h3 id={`${id}-baslik`}>Kaynağı incele</h3><p id={`${id}-alt`}>{documentName} · Belge {documentId.slice(1)}</p></div>
        <button ref={closeRef} type="button" className="icon-btn" onClick={onClose} disabled={saving} aria-label="Kapat"><Icons.Close size={15} /></button>
      </header>
      <div className="ers-modal-body ers-inspector-body">
        {state.status === 'loading' && !preview && <p className="ers-inspector-loading" role="status"><span className="ers-save-spinner" aria-hidden="true" /> Önizleme hazırlanıyor…</p>}
        {state.status === 'error' && <div className="ers-sources-problems" role="alert">
          <Icons.Alert size={13} aria-hidden="true" />
          <div><p>{state.problem}</p><button type="button" className="btn ghost" onClick={recheck}><Icons.Refresh size={14} aria-hidden="true" /> Yeniden dene</button></div>
        </div>}
        {preview && <>
          {sessionBusy && <div role="status">Kaynak oturumu meşgul. <button type="button" className="btn ghost sm" aria-disabled={busy}
            onClick={recheck}><Icons.Refresh size={13} aria-hidden="true" /> Kaynak oturumunu yeniden denetle</button></div>}
          <InspectorFacts facts={facts} placement={placement} remainingMinutes={remainingMinutes} />
          {preview.uyarilar.length > 0 && <ul className="ers-source-warnings ers-inspector-warnings" aria-label="Çıkarım uyarıları">
            {preview.uyarilar.map((warning) => <li key={warning.kod}>{warning.metin}</li>)}
          </ul>}
          <p ref={statusRef} tabIndex={-1} className="ers-inspector-status" role="status">{message}</p>

          {preview.dosyaTuru === 'pdf' && pdf && <PdfPane id={id} preview={preview} pdf={pdf} setPdf={setPdf} check={check} summary={pdfSummary} unreadable={unreadableRange}
            editable={editable} saving={saving} focusedPage={focusedPage} inRange={inRange} onPick={pagePick} changeSelection={changeSelection} />}

          {preview.dosyaTuru === 'xlsx' && xlsx && <SheetPane id={id} preview={preview} xlsx={editable ? xlsx : { ...xlsx, sayfa: visibleSheet }} setXlsx={setXlsx} setViewSheet={setViewSheet} sheet={sheet} grid={grid} check={check}
            selectedBounds={selectedBounds} anchor={editable ? anchor : null} setAnchor={setAnchor} editable={editable} saving={saving} onPick={cellPick} changeSelection={changeSelection} />}

          {preview.dosyaTuru === 'docx' && <DocxPane id={id} preview={preview} />}

          {consequence && <section className="ers-inspector-consequence" aria-labelledby={`${id}-sonuc`}>
            <h4 id={`${id}-sonuc`}><Icons.Info size={14} aria-hidden="true" /> {consequence.baslik}</h4>
            <ul>{consequence.maddeler.map((line) => <li key={line}>{line}</li>)}</ul>
          </section>}
        </>}
      </div>
      <InspectorFooter consequence={consequence} confirming={confirming && Boolean(consequence)} confirmRef={confirmRef} applyRef={applyRef} saving={saving} busy={busy} canApply={Boolean(editable && preview?.kapsanabilir)}
        requested={requested} onBack={() => { returning.current = true; setConfirming(false); }} onApply={apply} onAsk={() => setConfirming(true)} onClose={onClose} />
    </div>
  </div>;
}

function ScopeLockedHint() {
  return <p className="ers-hint">Kayıtlı kapsam gösteriliyor. Salt okunur incelemede kapsam değiştirilemez.</p>;
}

/** Belgenin türü, çıkarım durumu, kullanılan kapsamı, rapordaki yeri ve kalan saklama süresi. */
function InspectorFacts({ facts, placement, remainingMinutes }) {
  return <dl className="ers-inspector-facts">
    <div><dt>Tür</dt><dd>{facts.tur}<small>{facts.olcu}</small></dd></div>
    <div><dt>Çıkarım</dt><dd className={facts.kismi ? 'is-warning' : undefined}>{facts.durum}</dd></div>
    <div><dt>Kullanılan kapsam</dt><dd>{facts.kapsam}<small>{facts.karakter}</small></dd></div>
    {placement && <div><dt>Rapordaki yeri</dt><dd>{placement}</dd></div>}
    {remainingMinutes !== null && <div><dt>Saklama</dt><dd>{remainingMinutes > 0 ? `${NUMBER.format(remainingMinutes)} dakika sonra silinir` : 'Süre doğrulanmalı'}</dd></div>}
  </dl>;
}

/** PDF sayfa durumları, sayfa aralığı kapsamı ve seçili sayfanın salt metin önizlemesi. */
function PdfPane({ id, preview, pdf, setPdf, check, summary, unreadable, editable, saving, focusedPage, inRange, onPick, changeSelection }) {
  return <section className="ers-inspector-pane" aria-labelledby={`${id}-pdf`}>
    <h4 id={`${id}-pdf`}>Kullanılacak sayfalar</h4>
    {editable ? <fieldset className="ers-inspector-scope" disabled={saving}>
      <legend className="ers-visually-hidden">Sayfa kapsamı</legend>
      <div className="seg">
        <label className={pdf.kip === 'tum' ? 'is-active' : ''}><input type="radio" name={`${id}-pdf-kip`} checked={pdf.kip === 'tum'}
          onChange={() => changeSelection(() => setPdf({ kip: 'tum', ilk: '1', son: String(preview.sayfalar.length) }))} /><span><Icons.FileText size={13} aria-hidden="true" />Tüm belge</span></label>
        <label className={pdf.kip === 'aralik' ? 'is-active' : ''}><input type="radio" name={`${id}-pdf-kip`} checked={pdf.kip === 'aralik'}
          onChange={() => changeSelection(() => setPdf((current) => ({ ...current, kip: 'aralik' })))} /><span><Icons.Columns size={13} aria-hidden="true" />Sayfa aralığı</span></label>
      </div>
      {pdf.kip === 'aralik' && <div className="ers-inspector-range">
        <label className="ers-field"><span className="ers-field-label">İlk sayfa</span>
          <input className="ers-input" inputMode="numeric" autoComplete="off" value={pdf.ilk} aria-invalid={!check.ok || undefined} aria-describedby={`${id}-pdf-ipucu`}
            onChange={(event) => { const value = event.target.value.slice(0, 4); changeSelection(() => setPdf((current) => ({ ...current, ilk: value }))); }} /></label>
        <span aria-hidden="true" className="ers-inspector-dash">–</span>
        <label className="ers-field"><span className="ers-field-label">Son sayfa</span>
          <input className="ers-input" inputMode="numeric" autoComplete="off" value={pdf.son} aria-invalid={!check.ok || undefined} aria-describedby={`${id}-pdf-ipucu`}
            onChange={(event) => { const value = event.target.value.slice(0, 4); changeSelection(() => setPdf((current) => ({ ...current, son: value }))); }} /></label>
        <span className="ers-inspector-total">/ {NUMBER.format(preview.sayfalar.length)} sayfa</span>
      </div>}
      {!check.ok ? <small className="ers-field-error" id={`${id}-pdf-ipucu`}>{check.mesaj}</small>
        : <small className="ers-hint" id={`${id}-pdf-ipucu`}>
          {summary && `${NUMBER.format(summary.sayfa)} sayfa seçili · ${NUMBER.format(summary.okundu)} okundu${summary.kismi ? ` · ${NUMBER.format(summary.kismi)} kısmen` : ''}${summary.metinsiz ? ` · ${NUMBER.format(summary.metinsiz)} metinsiz` : ''}. `}
          Sayfaya tıklayıp önizleyin; Shift ile tıklayarak aralığı o sayfaya uzatın.
        </small>}
      {unreadable && <small className="ers-field-error" role="alert">Seçilen sayfalarda okunabilir metin yok; bu aralık kapsam olamaz.</small>}
    </fieldset> : <ScopeLockedHint />}
    <ol className="ers-inspector-pages" aria-label="Sayfalar">
      {preview.sayfalar.map((page) => <li key={page.sayfa}>
        <button type="button" className={`ers-inspector-page is-${page.durum}${inRange(page.sayfa) ? ' is-in' : ' is-out'}${focusedPage?.sayfa === page.sayfa ? ' is-current' : ''}`}
          aria-pressed={focusedPage?.sayfa === page.sayfa} aria-label={`Sayfa ${page.sayfa}, ${PAGE_STATE_LABELS[page.durum]}, ${inRange(page.sayfa) ? 'kapsamda' : 'kapsam dışında'}`}
          onClick={(event) => onPick(page.sayfa, event.shiftKey)}>
          <span className="ers-inspector-page-number">{page.sayfa}</span>
          {!inRange(page.sayfa) && <span className="ers-inspector-page-state" aria-hidden="true">Dışarıda</span>}
          <span className="ers-inspector-page-state" aria-hidden="true">{page.durum === 'okundu' ? '' : page.durum === 'kismi' ? 'Kısmi' : 'Metin yok'}</span>
        </button>
      </li>)}
    </ol>
    {focusedPage && <article className="ers-inspector-preview" aria-labelledby={`${id}-sayfa`}>
      <header><h5 id={`${id}-sayfa`}>Sayfa {focusedPage.sayfa}</h5>
        <span className={`ers-inspector-tag is-${focusedPage.durum}`}>{PAGE_STATE_LABELS[focusedPage.durum]}</span>
        <span className={`ers-inspector-tag${inRange(focusedPage.sayfa) ? ' is-in' : ' is-out'}`}>{inRange(focusedPage.sayfa) ? 'Kapsamda' : 'Kapsam dışında'}</span></header>
      {focusedPage.metin ? <div key={focusedPage.sayfa} className="ers-inspector-text" tabIndex={0}>{focusedPage.metin}</div>
        : <p className="ers-hint">Bu sayfada okunabilir metin bulunamadı (taranmış görüntü ya da desteklenmeyen yazı tipi olabilir). Sayfa rapora katkı vermez.</p>}
      {focusedPage.durum === 'kismi' && focusedPage.metin && <p className="ers-hint">Bu sayfanın metni yalnızca kısmen okunabildi; görseldeki ya da okunamayan bölümler rapora yansımaz.</p>}
    </article>}
  </section>;
}

/** Excel çalışma sayfası seçimi, hücre aralığı kapsamı ve dolu hücrelerin tablo önizlemesi. */
function SheetPane({ id, preview, xlsx, setXlsx, setViewSheet, sheet, grid, check, selectedBounds, anchor, setAnchor, editable, saving, onPick, changeSelection }) {
  return <section className="ers-inspector-pane" aria-labelledby={`${id}-xlsx`}>
    <h4 id={`${id}-xlsx`}>Çalışma sayfası ve hücre aralığı</h4>
    <div className="ers-chips" role="group" aria-label="Çalışma sayfaları">
      {preview.calismaSayfalari.map((item) => <button key={item.ad} type="button" className={`ers-chip${item.ad === xlsx.sayfa ? ' is-active' : ''}`} aria-pressed={item.ad === xlsx.sayfa}
        disabled={saving} onClick={() => !editable ? setViewSheet(item.ad) : changeSelection(() => { setAnchor(null); setXlsx((current) => ({ ...current, sayfa: item.ad, aralik: current.sayfa === item.ad ? current.aralik : (item.aralik ?? '') })); })}>
        {item.ad}<span className="ers-chip-meta">{item.aralik ?? 'boş'}{preview.kapsam && !item.kapsamda ? ' · kapsam dışında' : ''}</span>
      </button>)}
    </div>
    {editable ? <fieldset className="ers-inspector-scope" disabled={saving}>
      <legend className="ers-visually-hidden">Hücre kapsamı</legend>
      <div className="seg">
        <label className={xlsx.kip === 'tum' ? 'is-active' : ''}><input type="radio" name={`${id}-xlsx-kip`} checked={xlsx.kip === 'tum'}
          onChange={() => changeSelection(() => { setAnchor(null); setXlsx((current) => ({ ...current, kip: 'tum' })); })} /><span><Icons.Table size={13} aria-hidden="true" />Tüm çalışma kitabı</span></label>
        <label className={xlsx.kip === 'aralik' ? 'is-active' : ''}><input type="radio" name={`${id}-xlsx-kip`} checked={xlsx.kip === 'aralik'}
          onChange={() => changeSelection(() => setXlsx((current) => ({ ...current, kip: 'aralik', aralik: current.aralik || sheet?.aralik || '' })))} /><span><Icons.HeatGrid size={13} aria-hidden="true" />Bu sayfada aralık</span></label>
      </div>
      {xlsx.kip === 'aralik' && <div className="ers-inspector-range">
        <label className="ers-field"><span className="ers-field-label">Hücre aralığı</span>
          <input className="ers-input ers-inspector-cells" autoComplete="off" spellCheck={false} value={xlsx.aralik} maxLength={32} placeholder="A2:H51"
            aria-invalid={!check.ok || undefined} aria-describedby={`${id}-xlsx-ipucu`}
            onChange={(event) => { const value = event.target.value; changeSelection(() => { setAnchor(null); setXlsx((current) => ({ ...current, aralik: value })); }); }} /></label>
        {sheet?.aralik && <button type="button" className="btn ghost sm" onClick={() => changeSelection(() => { setAnchor(null); setXlsx((current) => ({ ...current, aralik: sheet.aralik })); })}><Icons.Maximize size={13} aria-hidden="true" /> Dolu alanın tamamı ({sheet.aralik})</button>}
      </div>}
      {!check.ok ? <small className="ers-field-error" id={`${id}-xlsx-ipucu`}>{check.mesaj}</small>
        : <small className="ers-hint" id={`${id}-xlsx-ipucu`}>
          {xlsx.kip === 'aralik' && check.hucre ? `${NUMBER.format(check.hucre)} dolu hücre seçili. ` : ''}
          {anchor ? 'Aralığın son hücresine tıklayın.' : 'İlk hücreye, sonra son hücreye tıklayın ya da aralığı yazın.'} Formüller çalıştırılmaz; boş hücre sıfır sayılmaz.
        </small>}
    </fieldset> : <ScopeLockedHint />}
    {grid.satirlar.length ? <div key={sheet.ad} className="ers-inspector-grid-wrap" tabIndex={0} role="region" aria-label={`${xlsx.sayfa} çalışma sayfası önizlemesi`}>
      <table className="ers-inspector-grid">
        <thead><tr><th scope="col"><span className="ers-visually-hidden">Satır</span></th>{grid.sutunlar.map((column) => <th key={column.sutun} scope="col">{column.harf}</th>)}</tr></thead>
        <tbody>
          {grid.satirlar.map((row) => <tr key={row.satir}>
            <th scope="row">{row.satir}</th>
            {row.hucreler.map((cell) => {
              const selected = selectedBounds && row.satir >= selectedBounds.ilkSatir && row.satir <= selectedBounds.sonSatir
                && cell.sutun >= selectedBounds.ilkSutun && cell.sutun <= selectedBounds.sonSutun;
              const isAnchor = anchor && anchor.satir === row.satir && anchor.sutun === cell.sutun;
              return <td key={cell.sutun} className={`${cell.deger === null ? 'is-empty' : ''}${selected ? ' is-selected' : ''}${isAnchor ? ' is-anchor' : ''}`}
                onClick={editable ? (event) => onPick({ satir: row.satir, sutun: cell.sutun }, event.shiftKey) : undefined}>{cell.deger}</td>;
            })}
          </tr>)}
        </tbody>
      </table>
    </div> : <p className="ers-hint">Bu çalışma sayfasında işlenmiş hücre yok.</p>}
    {grid.kesildi && <p className="ers-hint">Önizlemede {NUMBER.format(grid.satirlar.length)} satır ve {NUMBER.format(grid.sutunlar.length)} sütun gösteriliyor. Daha geniş bir aralığı yazarak seçebilirsiniz.</p>}
  </section>;
}

/** Word ve not belgelerinin çıkarılan bölümleri; bu türlerde kapsam seçilmez. */
function DocxPane({ id, preview }) {
  return <section className="ers-inspector-pane" aria-labelledby={`${id}-docx`}>
    <h4 id={`${id}-docx`}>Çıkarılan içerik</h4>
    <p className="ers-hint">Word belgelerinde kapsam seçilmez; işlenen metnin tamamı kullanılır.</p>
    <ol className="ers-inspector-sections" tabIndex={0}>
      {preview.bolumler.map((section, index) => <li key={index}>
        <span className="ers-inspector-tag">{section.etiket}{section.icerik === 'tablo' ? ' · tablo' : ''}</span>
        <div className="ers-inspector-text">{section.metin}</div>
      </li>)}
    </ol>
  </section>;
}

/** Kapat, kapsamı uygula ve açık onay adımı. */
function InspectorFooter({ consequence, confirming, confirmRef, applyRef, saving, busy, canApply, requested, onBack, onApply, onAsk, onClose }) {
  const warning = useId();
  return <footer className="ers-modal-foot">
    {confirming ? <strong id={warning} className="ers-inspector-warning">{consequence.maddeler.slice(0, 2).join(' ')}</strong>
      : <span className="ers-modal-note">İnceleme model çağırmaz ve taslağı değiştirmez.</span>}
    {confirming ? <>
      <span ref={confirmRef} aria-describedby={warning} tabIndex={0} className="ers-inspector-confirm">Kapsam değiştirilsin mi?</span>
      <button type="button" className="btn ghost" disabled={saving} onClick={onBack}><Icons.ArrowLeft size={14} aria-hidden="true" /> Geri dön</button>
      <button type="button" className="btn primary" aria-describedby={warning} disabled={busy} onClick={onApply}><Icons.Check size={14} aria-hidden="true" /> {saving ? 'Uygulanıyor…' : 'Evet, kapsamı değiştir'}</button>
    </> : <>
      <button type="button" className="btn ghost" onClick={onClose} disabled={saving}><Icons.Close size={14} aria-hidden="true" /> Kapat</button>
      {canApply && <button ref={applyRef} type="button" className="btn primary" aria-disabled={requested === undefined || busy || undefined}
        onClick={() => { if (requested !== undefined && !busy) onAsk(); }}><Icons.Check size={14} aria-hidden="true" /> Kapsamı uygula…</button>}
    </>}
  </footer>;
}
