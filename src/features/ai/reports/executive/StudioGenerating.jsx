'use client';
import React, { useEffect, useRef, useState } from 'react';
import { Icons } from '../../../../components/icons';
import { useReducedMotion } from '../../../../hooks/useReducedMotion';
import { STUDIO_LABELS } from '../../../../domain/ai/report/reportStudioConfig.js';
import { formatElapsed, GENERATION_STAGES } from './studioModel.js';
import { HeptagonMotion } from './StudioVisuals.jsx';

/**
 * Oluştur aşaması: yalnızca sunucunun bildirdiği gerçek evreler gösterilir; yüzde ya da kalan süre uydurulmaz,
 * modelin iç akıl yürütmesi gösterilmez. Geçen süre gerçek ölçümdür. Durum duyuruları yalnızca evre değiştiğinde
 * yapılır (ekran okuyucuyu boğmaz). İptal her zaman görünür ve klavyeyle erişilebilirdir.
 */

export function StudioGenerating({ generation, onCancel, config }) {
  const reducedMotion = useReducedMotion();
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
  return <div className="ers-generating">
    <div className="ers-generating-visual">
      <HeptagonMotion phase={Math.max(0, activeIndex)} reduced={reducedMotion} />
      <div className="ers-generating-core">
        <span className="ers-generating-kicker">Bilgin</span>
        <span className="ers-generating-time" aria-label={`Geçen süre ${formatElapsed(now - generation.startedAt)}`}>{formatElapsed(now - generation.startedAt)}</span>
      </div>
    </div>
    <div className="ers-generating-copy">
      <h3 className="ers-generating-title">Yönetici raporunuz hazırlanıyor</h3>
      <p className="ers-generating-lede" role="status" aria-live="polite">{announcement}</p>
      <ol className="ers-generating-steps">
        {GENERATION_STAGES.map((item, index) => {
          const state = states[item.kimlik];
          const status = state === 'tamamlandi' ? 'done' : state === 'basladi' ? 'active' : 'pending';
          return <li key={item.kimlik} className={`ers-gstep is-${status}`} style={{ '--ers-step': index }}>
            <span className="ers-gstep-mark" aria-hidden="true">{status === 'done' ? <Icons.Check size={12} /> : status === 'active' ? <span className="ers-gstep-pulse" /> : null}</span>
            <span className="ers-gstep-label">{item.etiket}</span>
            <span className="ers-visually-hidden">{status === 'done' ? 'tamamlandı' : status === 'active' ? 'sürüyor' : 'bekliyor'}</span>
          </li>;
        })}
      </ol>
      <p className="ers-generating-note">
        {STUDIO_LABELS.ayrinti[config.istek.ayrinti ?? 'standart']} ayrıntıda tek bir yazım çağrısı yapılır. Yazım evresinin süresi modelin yanıt süresine bağlıdır; ilerleme yüzdesi bu nedenle gösterilmez.
      </p>
      <button ref={cancelRef} type="button" className="btn ers-cancel" onClick={onCancel}>
        <Icons.Stop size={14} aria-hidden="true" /> Oluşturmayı iptal et
      </button>
    </div>
  </div>;
}
