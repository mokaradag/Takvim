'use client';
import React, { useEffect, useId, useRef, useState } from 'react';
import { Icons } from '../../../../components/icons';
import { normalizeReportSourceNote, REPORT_SOURCE_LIMITS, reportSourceDeclaredType, reportSourceNoteLength } from '../../../../domain/ai/report/reportSources.js';
import { createReportSourceSession, deleteReportSource, readFileAsBase64, readReportSourceSession, uploadReportSource } from './studioClient.js';

/**
 * Bilgin Aşama 4I-E1 — Yapılandır aşamasındaki "Ek kaynaklar" kartı (asgari arayüz).
 *
 * Yönetici isteğe bağlı ek bilgi yazar ve DOCX, metin tabanlı PDF ya da XLSX belgeleri sırayla yükler. Sınırların
 * kararı sunucunundur; buradaki ön denetimler yalnızca gereksiz aktarımı önler. Belge içeriği tarayıcı depolamasına
 * yazılmaz; sunucu belleğinde en çok 60 dakika tutulur. Kaynak kullanılmazsa kart üretim isteğini değiştirmez.
 */

export const EMPTY_STUDIO_SOURCES = Object.freeze({ oturum: null, ekBilgi: '', belgeSayisi: 0, yukleniyor: false });

const NUMBER = new Intl.NumberFormat('tr-TR');
const FILE_TYPE_LABELS = Object.freeze({ docx: 'Word', pdf: 'PDF', xlsx: 'Excel' });
const ACCEPT = '.docx,.pdf,.xlsx';
const SESSION_GONE = new Set(['SOURCE_SESSION_EXPIRED', 'SOURCE_SESSION_NOT_FOUND']);
const NOTE_ERRORS = Object.freeze({
  uzunluk: `Ek bilgi en çok ${NUMBER.format(REPORT_SOURCE_LIMITS.maxNoteChars)} karakter olabilir. Metin kırpılmaz; lütfen kısaltın.`,
  karakter: 'Ek bilgide görünmez ya da desteklenmeyen karakterler var. Lütfen kaldırın.',
  bicim: 'Ek bilgi okunabilir metin içermelidir.'
});

function formatBytes(bytes) {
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

/** Ek bilgi metninin geçerliliği (Yapılandır aşaması "Rapor oluştur" düğmesini de bu belirler). */
export function studioSourceNoteError(text) {
  const result = normalizeReportSourceNote(text || null);
  return result.ok ? null : (NOTE_ERRORS[result.reason] ?? NOTE_ERRORS.bicim);
}

/** Üretim isteğinin `kaynaklar` alanı; kaynak yoksa `null` (istek bugünküyle aynı kalır). */
export function studioSourceRequest(sources) {
  const note = normalizeReportSourceNote(sources?.ekBilgi || null);
  const ekBilgi = note.ok ? note.value : null;
  const oturum = sources?.oturum && sources.belgeSayisi > 0 ? sources.oturum : null;
  if (!ekBilgi && !oturum) return null;
  return { ...(oturum ? { oturum } : {}), ...(ekBilgi ? { ekBilgi } : {}) };
}

export function StudioSources({ options, value, onChange, now }) {
  const id = useId();
  const [session, setSession] = useState(null);
  const [expiry, setExpiry] = useState(null);
  const [progress, setProgress] = useState(null);
  const [problems, setProblems] = useState([]);
  const [removing, setRemoving] = useState(null);
  const [dragging, setDragging] = useState(false);
  const controllerRef = useRef(null);
  const valueRef = useRef(value);
  valueRef.current = value;
  const inputRef = useRef(null);
  const listRef = useRef(null);
  const pendingFocusRef = useRef(null);
  const limits = options?.sinirlar;
  const open = options?.durum === 'acik' && limits;
  // Aynı eşzamansız akıştaki ardışık güncellemeler birbirini ezmesin diye son değer hemen yazılır.
  const update = (patch) => {
    valueRef.current = { ...valueRef.current, ...patch };
    onChange(valueRef.current);
  };
  const adopt = (view) => {
    setSession(view);
    // Kalan süre, taslak sayacındaki gibi tekdüze saatle ölçülür; duvar saati kayması süreyi uzatmaz.
    setExpiry(view ? { kalanMs: view.kalanMs, olcumAni: performance.now() } : null);
    update({ oturum: view?.oturum ?? null, belgeSayisi: view?.belgeler.length ?? 0 });
  };

  // Aşamalar arasında dönüldüğünde var olan oturum yeniden okunur; süresi dolduysa kart sıfırlanır.
  useEffect(() => {
    if (!open || !value.oturum || session?.oturum === value.oturum) return undefined;
    const controller = new AbortController();
    readReportSourceSession(value.oturum, { signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) return;
      if (result.ok) adopt(result.kaynakOturumu);
      else if (SESSION_GONE.has(result.code)) {
        adopt(null);
        setProblems(['Önceki kaynak oturumunun süresi doldu; belgeler silindi. Gerekirse yeniden yükleyin.']);
      }
    });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- yalnızca oturum kimliği değiştiğinde okunur
  }, [open, value.oturum]);

  useEffect(() => () => controllerRef.current?.abort(), []);

  // Kaldırılan belgenin düğmesi kaybolunca klavye odağı sıradaki belgeye, liste boşsa dosya seçimine geçer.
  useEffect(() => {
    const target = pendingFocusRef.current;
    if (target === null) return;
    pendingFocusRef.current = null;
    const buttons = listRef.current?.querySelectorAll('.ers-source-remove') ?? [];
    (buttons[Math.min(target, buttons.length - 1)] ?? inputRef.current)?.focus();
  });

  if (!open) return null;

  const noteText = value.ekBilgi ?? '';
  const noteError = studioSourceNoteError(noteText);
  const documents = session?.belgeler ?? [];
  const budget = session?.butce;
  const busy = Boolean(progress);
  // `now` yalnızca periyodik yeniden çizimi tetikler; süre tekdüze ölçümden hesaplanır ve ömrü aşamaz.
  const remainingMinutes = expiry && now
    ? Math.min(limits.omurDakika, Math.max(0, Math.ceil((expiry.kalanMs - Math.max(0, performance.now() - expiry.olcumAni)) / 60000)))
    : null;

  const upload = async (fileList) => {
    const files = [...fileList];
    if (!files.length || busy) return;
    const controller = new AbortController();
    controllerRef.current = controller;
    const issues = [];
    let current = session;
    let usedBytes = current?.butce.boyut.kullanilan ?? 0;
    let count = current?.belgeler.length ?? 0;
    update({ yukleniyor: true });
    try {
      for (const [index, file] of files.entries()) {
        if (controller.signal.aborted) break;
        const type = reportSourceDeclaredType(file.name);
        if (!type) { issues.push(`${file.name}: desteklenmeyen dosya türü. Yalnızca DOCX, metin tabanlı PDF ve XLSX yüklenebilir.`); continue; }
        if (file.size === 0) { issues.push(`${file.name}: dosya boş.`); continue; }
        if (file.size > limits.dosyaBoyutu) { issues.push(`${file.name}: dosya ${formatBytes(limits.dosyaBoyutu)} sınırını aşıyor.`); continue; }
        if (count >= limits.belge) { issues.push(`${file.name}: en çok ${NUMBER.format(limits.belge)} belge eklenebilir.`); continue; }
        if (usedBytes + file.size > limits.toplamBoyut) { issues.push(`${file.name}: toplam ${formatBytes(limits.toplamBoyut)} sınırı aşılır.`); continue; }
        setProgress({ ad: file.name, sira: index + 1, toplam: files.length });
        if (!current) {
          const created = await createReportSourceSession({ signal: controller.signal });
          if (!created.ok) { if (created.code !== 'REQUEST_CANCELLED') issues.push(created.message); break; }
          current = created.kaynakOturumu;
          adopt(current);
        }
        let icerik;
        try {
          icerik = await readFileAsBase64(file, { signal: controller.signal });
        } catch {
          if (!controller.signal.aborted) issues.push(`${file.name}: dosya okunamadı.`);
          continue;
        }
        const result = await uploadReportSource(current.oturum, { ad: file.name, icerik }, { signal: controller.signal });
        if (result.ok) {
          current = result.kaynakOturumu;
          usedBytes = current.butce.boyut.kullanilan;
          count = current.belgeler.length;
          adopt(current);
        } else if (result.code === 'REQUEST_CANCELLED') {
          break;
        } else {
          issues.push(`${file.name}: ${result.message}`);
          if (SESSION_GONE.has(result.code)) { adopt(null); current = null; usedBytes = 0; count = 0; }
        }
      }
    } finally {
      if (controller.signal.aborted) issues.push('Yükleme durduruldu. Tamamlanan belgeler listede kalır.');
      controllerRef.current = null;
      setProgress(null);
      setProblems(issues);
      update({ yukleniyor: false });
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const removeDocument = async (document) => {
    if (!session || busy) return;
    const index = documents.findIndex((item) => item.kimlik === document.kimlik);
    setRemoving(document.kimlik);
    const result = await deleteReportSource(session.oturum, document.kimlik);
    pendingFocusRef.current = Math.max(0, index);
    setRemoving(null);
    if (result.ok && result.kaynakOturumu) adopt(result.kaynakOturumu);
    else if (!result.ok && SESSION_GONE.has(result.code)) adopt(null);
    setProblems(result.ok ? [] : [result.message]);
  };

  const clearAll = async () => {
    if (!session || busy) return;
    setRemoving('hepsi');
    const result = await deleteReportSource(session.oturum);
    pendingFocusRef.current = 0;
    setRemoving(null);
    if (result.ok || SESSION_GONE.has(result.code)) adopt(null);
    setProblems(result.ok || SESSION_GONE.has(result.code) ? [] : [result.message]);
  };

  return <section className="ers-card ers-sources" aria-labelledby={`${id}-baslik`}>
    <div className="ers-section-head">
      <h3 id={`${id}-baslik`}>Ek kaynaklar <span className="ers-optional">isteğe bağlı</span></h3>
      <p>Rapora yöneticinin ek bilgisini ve destekleyici belgeleri ekleyin. Ek kaynaklar doğrulanmış Rota kaydı değildir; Bilgin bunları ayrı ve atıflı kanıt olarak kullanır, çelişkileri açıkça belirtir.</p>
    </div>

    <label className="ers-field">
      <span className="ers-field-head"><span className="ers-field-label">Ek bilgi</span>
        <span className={`ers-field-hint${noteError ? ' is-over' : ''}`}>{NUMBER.format(reportSourceNoteLength(noteText))}/{NUMBER.format(limits.ekBilgi)}</span></span>
      <textarea className="ers-textarea" rows={4} value={noteText}
        aria-invalid={noteError ? true : undefined} aria-describedby={noteError ? `${id}-not-hata` : `${id}-not-ipucu`}
        placeholder="Örn. Bu dönem tedarik gecikmesi nedeniyle iki proje yeniden planlandı."
        onChange={(event) => update({ ekBilgi: event.target.value })} />
      {noteError ? <small className="ers-field-error" id={`${id}-not-hata`} role="status">{noteError}</small>
        : <small className="ers-hint" id={`${id}-not-ipucu`}>Talimat değil, bilgi olarak kullanılır; kapsamı, sayıları ve zorunlu açıklamaları değiştiremez.</small>}
    </label>

    <div className="ers-field">
      <div className="ers-field-head">
        <span className="ers-field-label" id={`${id}-belgeler`}>Belgeler</span>
        <span className="ers-field-hint">DOCX, metin tabanlı PDF, XLSX · dosya başına {formatBytes(limits.dosyaBoyutu)}</span>
      </div>
      <label className={`ers-dropzone${dragging ? ' is-dragging' : ''}${busy ? ' is-busy' : ''}`}
        onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => { event.preventDefault(); setDragging(false); upload(event.dataTransfer.files); }}>
        <input ref={inputRef} type="file" className="ers-visually-hidden" multiple accept={ACCEPT} disabled={busy}
          aria-labelledby={`${id}-belgeler`} aria-describedby={`${id}-gorsel`} onChange={(event) => upload(event.target.files)} />
        <Icons.Upload size={18} aria-hidden="true" />
        <span><strong>Dosya seçin</strong> ya da buraya sürükleyin</span>
        <small>En çok {NUMBER.format(limits.belge)} belge, toplam {formatBytes(limits.toplamBoyut)}</small>
      </label>
      <p className="ers-hint" id={`${id}-gorsel`}><Icons.Info size={12} aria-hidden="true" /> Yalnızca metin ve tablolar okunur. Görseller, grafikler, diyagramlar ve taranmış sayfalar analiz edilmez.</p>
    </div>

    <div aria-live="polite" className="ers-sources-live">
      {progress && <div className="ers-sources-progress">
        <span className="ers-save-spinner" aria-hidden="true" />
        <span>{progress.ad} işleniyor ({NUMBER.format(progress.sira)}/{NUMBER.format(progress.toplam)})</span>
        <button type="button" className="btn ers-sources-cancel" onClick={() => controllerRef.current?.abort()}>Durdur</button>
      </div>}
    </div>
    {problems.length > 0 && <div className="ers-sources-problems" role="alert">
      <Icons.Alert size={13} aria-hidden="true" />
      <ul>{problems.map((problem, index) => <li key={index}>{problem}</li>)}</ul>
    </div>}

    {documents.length > 0 && <ul ref={listRef} className="ers-sources-list" aria-label="Yüklenen belgeler">
      {documents.map((document) => <li key={document.kimlik} className="ers-source-item">
        <span className="ers-source-type" aria-hidden="true">{FILE_TYPE_LABELS[document.dosyaTuru] ?? document.dosyaTuru}</span>
        <span className="ers-source-copy">
          <strong className="ers-source-name">{document.ad}</strong>
          <small>{[FILE_TYPE_LABELS[document.dosyaTuru], formatBytes(document.boyut), documentSummary(document), `${NUMBER.format(document.karakter)} karakter`].join(' · ')}</small>
          {document.uyarilar.length > 0 && <ul className="ers-source-warnings">
            {document.uyarilar.map((warning) => <li key={warning.kod}>{warning.metin}</li>)}
          </ul>}
        </span>
        <button type="button" className="btn btn-ghost ers-source-remove" disabled={busy || Boolean(removing)}
          aria-label={`${document.ad} belgesini kaldır`} onClick={() => removeDocument(document)}>
          <Icons.Trash size={14} aria-hidden="true" />
        </button>
      </li>)}
    </ul>}

    {session && <div className="ers-sources-foot">
      <span>
        {budget && `Belge ${NUMBER.format(budget.belge.kullanilan)}/${NUMBER.format(budget.belge.sinir)} · metin ${NUMBER.format(budget.karakter.kullanilan)}/${NUMBER.format(budget.karakter.sinir)} karakter · PDF ${NUMBER.format(budget.pdfSayfa.kullanilan)}/${NUMBER.format(budget.pdfSayfa.sinir)} sayfa`}
        {remainingMinutes !== null && ` · ${remainingMinutes > 0 ? `${NUMBER.format(remainingMinutes)} dakika sonra silinir` : 'süresi doldu'}`}
      </span>
      <button type="button" className="btn btn-ghost" disabled={busy || Boolean(removing)} onClick={clearAll}>Tümünü temizle</button>
    </div>}
  </section>;
}
