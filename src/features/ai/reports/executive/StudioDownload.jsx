'use client';
import React, { useEffect, useRef, useState } from 'react';
import { Icons } from '../../../../components/icons';
import { STUDIO_LABELS } from '../../../../domain/ai/report/reportStudioConfig.js';
import { formatApprovalTime } from './studioModel.js';
import { CoverPreview } from './StudioVisuals.jsx';

/**
 * İndir aşaması. Belge onaydan sonra sunucuda kurumsal şablonla, dondurulmuş kanıt kesitinden üretilir; her indirmede
 * onay bağı, yetki ve kanıt yeniden doğrulanır. Başarılı indirme anlatıdaki her ifadenin doğru olduğunun kanıtı değildir.
 */

export function StudioDownload({ draft, onDownload, onNew, onEdit }) {
  const [state, setState] = useState({ busy: false, result: null });
  const requestRef = useRef(null);
  useEffect(() => () => requestRef.current?.abort(), []);
  const config = draft.yapilandirma;
  const edited = draft.bolumler.filter((section) => section.duzenlendi);
  const download = async () => {
    if (requestRef.current) return;
    const controller = new AbortController();
    requestRef.current = controller;
    setState({ busy: true, result: null });
    try {
      const result = await onDownload({ signal: controller.signal });
      if (requestRef.current === controller && !controller.signal.aborted) setState({ busy: false, result });
    } finally {
      if (requestRef.current === controller) {
        requestRef.current = null;
        setState((current) => ({ ...current, busy: false }));
      }
    }
  };
  const cancel = () => {
    requestRef.current?.abort();
    setState({ busy: false, result: null });
  };
  return <div className="ers-download">
    <div className="ers-download-cover">
      <CoverPreview variant={config.sunum.kapak} reportType={config.istek.rapor_turu} title={draft.rapor.baslik || ''} subtitle={draft.rapor.altBaslik} period={draft.rapor.donem} scope={draft.rapor.kapsam} size="lg" />
    </div>
    <div className="ers-download-copy">
      <span className="ers-eyebrow"><span className="ers-eyebrow-mark" aria-hidden="true" />Onaylı kurumsal rapor</span>
      <h3>{draft.rapor.baslik || 'Yönetici Değerlendirmesi ve Dönem Özeti'}</h3>
      <dl className="ers-download-facts">
        <div><dt>Dönem</dt><dd>{draft.rapor.donem}</dd></div>
        <div><dt>Kapsam</dt><dd>{draft.rapor.kapsam}</dd></div>
        <div><dt>Onay</dt><dd>{draft.onay ? `Sürüm ${draft.onay.surum} · ${formatApprovalTime(draft.onay.an)}` : '—'}</dd></div>
        <div><dt>Yönetici düzenlemesi</dt><dd>{edited.length ? edited.map((section) => section.baslik).join(', ') : 'Yok'}</dd></div>
        <div><dt>Kapak ve sunum</dt><dd>{STUDIO_LABELS.kapak[config.sunum.kapak]} · {STUDIO_LABELS.gorseller[config.sunum.gorseller]}</dd></div>
        <div><dt>Model</dt><dd>{draft.model.profil}{draft.model.bildirilenModel ? ` · ${draft.model.bildirilenModel}` : ''} · yazım 1, düzeltme {draft.model.duzeltmeCagrisi}</dd></div>
      </dl>
      <button type="button" className="ers-generate ers-download-button" onClick={download} disabled={state.busy || draft.durum !== 'onaylandi'}>
        {state.busy ? <span className="ers-save-spinner" aria-hidden="true" /> : <Icons.ArrowDown size={16} aria-hidden="true" />}
        <span>{state.busy ? 'Belge hazırlanıyor' : 'Word belgesini indir'}</span>
      </button>
      {state.busy && <button type="button" className="btn" onClick={cancel}>İndirmeyi iptal et</button>}
      <div role="status" aria-live="polite">
        {state.result?.ok && <p className="ers-success"><Icons.Check size={14} aria-hidden="true" /> {state.result.fileName} tarayıcıya gönderildi ({Math.round(state.result.size / 1024)} KB).</p>}
        {state.result && !state.result.ok && <p className="ers-field-error"><Icons.Alert size={13} aria-hidden="true" /> {state.result.message}</p>}
      </div>
      <ul className="ers-download-notes">
        <li>Belge kurumsal şablonla sunucuda üretilir; her indirmede onay, yetki ve kanıt yeniden doğrulanır.</li>
        <li>Kaynak ve Yöntem Notu yapay zekâ desteğini, kanıt sınırlarını ve onayın kapsamını bildirir.</li>
        <li>Belge sunucuda saklanmaz; taslak en çok 60 dakika geçici olarak tutulur.</li>
      </ul>
      <div className="ers-download-actions">
        <button type="button" className="btn" onClick={() => {
          if (window.confirm('Metni düzenlerseniz mevcut onay düşer ve rapor yeniden incelenip onaylanmalıdır. Devam edilsin mi?')) onEdit();
        }}><Icons.Edit size={14} aria-hidden="true" /> Düzenlemeye dön</button>
        <button type="button" className="btn ghost" onClick={onNew}><Icons.Plus size={14} aria-hidden="true" /> Yeni rapor yapılandır</button>
      </div>
    </div>
  </div>;
}
