'use client';
import React, { useEffect, useRef, useState } from 'react';
import { Icons } from '../../../../components/icons';
import { STUDIO_LABELS } from '../../../../domain/ai/report/reportStudioConfig.js';
import { formatElapsed, GENERATION_STAGES } from './studioModel.js';
import { StageActions } from './StudioFrame.jsx';

/**
 * Oluştur aşamasının paneli: yalnızca sunucunun bildirdiği gerçek evreler gösterilir; yüzde ya da kalan süre
 * uydurulmaz, modelin iç akıl yürütmesi gösterilmez. Aynı evreler ortadaki belgeye de işlenir (`StudioDocumentPreview`).
 * Geçen süre gerçek ölçümdür. Durum duyuruları yalnızca evre değiştiğinde yapılır (ekran okuyucuyu boğmaz). İptal her
 * zaman görünür ve klavyeyle erişilebilirdir.
 */

export function StudioGenerating({ generation, onCancel, config }) {
  const [now, setNow] = useState(() => performance.now());
  const cancelRef = useRef(null);
  useEffect(() => {
    const timer = setInterval(() => setNow(performance.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => { cancelRef.current?.focus({ preventScroll: true }); }, []);
  const states = generation.stages ?? {};
  const activeIndex = GENERATION_STAGES.reduce((index, item, position) => (states[item.kimlik] ? position : index), -1);
  const active = states[GENERATION_STAGES[activeIndex]?.kimlik] === 'basladi' ? GENERATION_STAGES[activeIndex] : null;
  const allDone = GENERATION_STAGES.every((item) => states[item.kimlik] === 'tamamlandi');
  const announcement = allDone ? 'Taslak hazırlandı.' : active ? active.etiket + '…'
    : activeIndex >= 0 ? 'Sonraki aşama bekleniyor.' : 'Sunucudan ilk durum bilgisi bekleniyor.';
  const elapsed = formatElapsed(now - generation.startedAt);
  return <aside className="ers-side ers-generating" aria-label="Oluşturma durumu">
    <StageActions>
      <button ref={cancelRef} type="button" className="btn ers-cancel" onClick={onCancel}>
        <Icons.Stop size={14} aria-hidden="true" /> Oluşturmayı iptal et
      </button>
    </StageActions>
    <div className="ers-side-body">
      <h3 className="ers-generating-title">Yönetici raporunuz hazırlanıyor</h3>
      <p className="ers-generating-lede" role="status" aria-live="polite">{announcement}</p>
      <ol className="ers-generating-steps">
        {GENERATION_STAGES.map((item) => {
          const state = states[item.kimlik];
          const status = state === 'tamamlandi' ? 'done' : state === 'basladi' ? 'active' : 'pending';
          return <li key={item.kimlik} className={`ers-gstep is-${status}`}>
            <span className="ers-gstep-mark" aria-hidden="true">{status === 'done' && <Icons.Check size={11} />}</span>
            <span className="ers-gstep-label">{item.etiket}</span>
            <span className="ers-visually-hidden">{status === 'done' ? 'tamamlandı' : status === 'active' ? 'sürüyor' : 'bekliyor'}</span>
          </li>;
        })}
      </ol>
      <p className="ers-generating-time" aria-label={`Geçen süre ${elapsed}`}><Icons.Clock size={13} aria-hidden="true" /> Geçen süre <strong>{elapsed}</strong></p>
      <p className="ers-hint">
        {STUDIO_LABELS.ayrinti[config.istek.ayrinti ?? 'standart']} ayrıntıda tek bir yazım çağrısı yapılır. Yazım evresinin süresi modelin yanıt süresine bağlıdır; ilerleme yüzdesi bu nedenle gösterilmez.
      </p>
      <p className="ers-hint">Başka sayfaya geçebilirsiniz. Rapor hazır olduğunda burada açılır.</p>
    </div>
  </aside>;
}
