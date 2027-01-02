'use client';
import React, { useEffect, useRef, useState } from 'react';
import { Icons } from '../../../../components/icons';
import { STUDIO_LABELS } from '../../../../domain/ai/report/reportStudioConfig.js';
import { formatApprovalDay, formatApprovalTime } from './studioModel.js';
import { StageActions } from './StudioFrame.jsx';
import { CoverPreview, DEFAULT_REPORT_TITLE } from './StudioVisuals.jsx';

/**
 * İndir aşaması. Belge onaydan sonra sunucuda kurumsal şablonla, dondurulmuş kanıt kesitinden üretilir; her indirmede
 * onay bağı, yetki ve kanıt yeniden doğrulanır. Başarılı indirme anlatıdaki her ifadenin doğru olduğunun kanıtı değildir.
 */

export function StudioDownload({ verified = true, draft, headingRef, onDownload, onNew, onEdit, onBusyChange = null }) {
  const [state, setState] = useState({ busy: false, checking: false, cancelling: false, result: null });
  const requestRef = useRef(null);
  const downloadButton = useRef(null);
  const cancelButton = useRef(null);
  useEffect(() => {
    onBusyChange?.(state.busy);
    return () => onBusyChange?.(false);
  }, [onBusyChange, state.busy]);
  useEffect(() => () => {
    requestRef.current?.abort();
    requestRef.current = null;
  }, []);
  const config = draft.yapilandirma;
  const edits = draft.bolumler.filter((section) => section.duzenlendi).map((section) => section.baslik);
  if (draft.belge?.bolumler.some((item) => item.bilesenler)) edits.push('Bileşen düzeni');
  if (draft.ozgun && draft.bolumler.some((item, i) => item.kimlik !== draft.ozgun.bolumler[i]?.kimlik)) edits.push('Bölüm sırası');
  const restoreDownloadFocus = () => {
    const button = cancelButton.current;
    if (button?.ownerDocument.activeElement === button) downloadButton.current?.focus({ preventScroll: true });
  };
  const download = async () => {
    if (!verified || requestRef.current || draft.durum !== 'onaylandi') return;
    const controller = new AbortController();
    requestRef.current = controller;
    setState({ busy: true, checking: false, cancelling: false, result: null });
    try {
      const result = await onDownload({ signal: controller.signal, onApprovalRecheck: () => {
        if (requestRef.current === controller) setState((current) => ({ ...current, checking: true }));
      } });
      if (requestRef.current === controller && !controller.signal.aborted) setState((current) => ({ ...current, result }));
    } finally {
      if (requestRef.current === controller) {
        requestRef.current = null;
        restoreDownloadFocus();
        setState((current) => ({ ...current, busy: false, checking: false, cancelling: false }));
      }
    }
  };
  const cancel = () => {
    requestRef.current?.abort();
    restoreDownloadFocus();
    setState((current) => ({ ...current, cancelling: true, result: null }));
  };
  const downloadLabel = state.checking ? 'Belge onayı denetleniyor'
    : state.cancelling ? 'İndirme iptal ediliyor' : state.busy ? 'Belge hazırlanıyor' : 'Word belgesini indir';
  const cancelAction = state.busy && !state.cancelling && <button ref={cancelButton} type="button" className="btn ers-download-cancel" onClick={cancel}><Icons.Stop size={13} aria-hidden="true" /> İndirmeyi iptal et</button>;
  if (!verified) return <StageActions>{cancelAction}</StageActions>;
  return <div className="ers-frame ers-download">
    <div className="ers-canvas ers-download-cover" role="region" aria-label="Belge kapağı" tabIndex={0}>
      <CoverPreview variant={config.sunum.kapak} reportType={config.istek.rapor_turu} title={draft.rapor.baslik || ''} subtitle={draft.rapor.altBaslik} period={draft.rapor.donem}
        unit={draft.rapor.birim ?? ''} preparer={draft.rapor.hazirlayan} prepared={draft.onay ? formatApprovalDay(draft.onay.an) : ''} size="lg" />
    </div>
    <aside className="ers-side" aria-label="Belgeyi indir">
      <div className="ers-side-body">
        <p className="ers-download-state"><Icons.Shield size={13} aria-hidden="true" /> Onaylı kurumsal rapor</p>
        <h3 ref={headingRef} tabIndex={-1}>{draft.rapor.baslik || DEFAULT_REPORT_TITLE}</h3>
        <button ref={downloadButton} type="button" className="ers-generate ers-download-button" onClick={download}
          disabled={!verified || draft.durum !== 'onaylandi'} aria-disabled={state.busy || undefined}>
          {state.busy ? <span className="ers-save-spinner" aria-hidden="true" /> : <Icons.Download size={16} aria-hidden="true" />}
          <span>{downloadLabel}</span>
        </button>
        {cancelAction}
        <div role="status" aria-live="polite">
          {state.busy && <span className="ers-visually-hidden">{downloadLabel}</span>}
          {state.result?.ok && <p className="ers-success"><Icons.Check size={14} aria-hidden="true" /> {state.result.fileName} tarayıcıya gönderildi ({Math.round(state.result.size / 1024)} KB).</p>}
          {state.result && !state.result.ok && <p className="ers-field-error"><Icons.Alert size={13} aria-hidden="true" /> {state.result.message}</p>}
        </div>
        <dl className="ers-summary-list">
          {draft.rapor.altBaslik?.trim() && <div><dt>Alt başlık</dt><dd>{draft.rapor.altBaslik.trim()}</dd></div>}
          <div><dt>Dönem</dt><dd>{draft.rapor.donem}</dd></div>
          <div><dt>Kapsam</dt><dd>{draft.rapor.kapsam}</dd></div>
          {draft.rapor.birim?.trim() && <div><dt>Birim / Müdürlük</dt><dd>{draft.rapor.birim.trim()}</dd></div>}
          {draft.rapor.hazirlayan?.trim() && <div><dt>Hazırlayan</dt><dd>{draft.rapor.hazirlayan.trim()}</dd></div>}
          <div><dt>Sınıflandırma</dt><dd>Sektör İçi</dd></div>
          <div><dt>Onay</dt><dd>{draft.onay ? `Sürüm ${draft.onay.surum} · ${formatApprovalTime(draft.onay.an)}` : '—'}</dd></div>
          <div><dt>Yönetici düzenlemesi</dt><dd>{edits.join(', ') || 'Yok'}</dd></div>
          <div><dt>Kapak ve sunum</dt><dd>{STUDIO_LABELS.kapak[config.sunum.kapak]} · {STUDIO_LABELS.gorseller[config.sunum.gorseller]}</dd></div>
          <div><dt>Model</dt><dd>{draft.model.profil}{draft.model.bildirilenModel ? ` · ${draft.model.bildirilenModel}` : ''} · yazım {draft.model.yazimCagrisi}, düzeltme {draft.model.duzeltmeCagrisi}</dd></div>
        </dl>
        <ul className="ers-download-notes">
          <li>Belge kurumsal şablonla sunucuda üretilir; her indirmede onay, yetki ve kanıt yeniden doğrulanır.</li>
          <li>Kaynak ve Yöntem Notu yapay zekâ desteğini, kanıt sınırlarını ve onayın kapsamını bildirir.</li>
          <li>Belge sunucuda saklanmaz; taslak en çok 60 dakika geçici olarak tutulur.</li>
        </ul>
      </div>
    </aside>
    {verified && <StageActions>
      <button type="button" className="btn" onClick={(event) => {
        if (window.confirm('Metni düzenlerseniz mevcut onay düşer ve rapor yeniden incelenip onaylanmalıdır. Devam edilsin mi?')) onEdit(event);
      }}><Icons.Edit size={14} aria-hidden="true" /> Düzenlemeye dön</button>
      <button type="button" className="btn" onClick={onNew}><Icons.Plus size={14} aria-hidden="true" /> Yeni rapor yapılandır</button>
    </StageActions>}
  </div>;
}
