'use client';
import React, { useEffect, useRef, useState } from 'react';
import { Icons } from '../../../../components/icons';
import { formatElapsed, generationElapsed, generationSteps } from './studioModel.js';
import { StageActions } from './StudioFrame.jsx';

/**
 * Oluştur aşamasının göstergesi: yalnızca sunucunun bildirdiği gerçek evreler ve ölçülen süreler gösterilir; yüzde ya da
 * kalan süre uydurulmaz, modelin iç akıl yürütmesi gösterilmez. Aynı evreler ortadaki belgeye de işlenir
 * (`StudioDocumentPreview`). Durum duyuruları yalnızca evre değiştiğinde yapılır (ekran okuyucuyu boğmaz). İptal her
 * zaman görünür ve klavyeyle erişilebilirdir. Düzen (`yanda`, `ustte`, `kapak`) yalnızca yerleşimi değiştirir.
 */
export function StudioGenerating({ generation, onCancel, layout = 'yanda' }) {
  const [now, setNow] = useState(() => performance.now());
  const cancelRef = useRef(null);
  useEffect(() => {
    const timer = setInterval(() => setNow(performance.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => { cancelRef.current?.focus({ preventScroll: true }); }, []);
  const steps = generationSteps(generation, now);
  const elapsed = generationElapsed(generation, now);
  const reached = steps.findLastIndex(({ status }) => status !== 'pending');
  const active = steps[reached]?.status === 'active' ? steps[reached] : null;
  const announcement = steps.every(({ status }) => status === 'done') ? 'Taslak hazırlandı.' : active ? `${active.label}…`
    : reached >= 0 ? 'Sonraki aşama bekleniyor.' : 'Sunucudan ilk durum bilgisi bekleniyor.';
  const View = VIEWS[layout];
  return <>
    <StageActions>
      <button ref={cancelRef} type="button" className="btn ers-cancel" onClick={onCancel}>
        <Icons.Stop size={14} aria-hidden="true" /> Oluşturmayı iptal et
      </button>
    </StageActions>
    <View steps={steps} position={active ? reached + 1 : 0} elapsed={formatElapsed(Math.round(elapsed / 1000) * 1000)}
      status={<p className={`ers-generating-lede${layout === 'yanda' ? ' ers-visually-hidden' : ''}`} role="status" aria-live="polite">{announcement}</p>} />
  </>;
}

const VIEWS = { yanda: Timeline, ustte: Strip, kapak: CoverNote };
const STATE_NAMES = { done: 'tamamlandı', active: 'sürüyor', pending: 'bekliyor' };
const LEAVE_NOTE = 'Başka sayfaya geçebilirsiniz; rapor hazır olduğunda burada açılır.';

function Elapsed({ value, children = null }) {
  return <p className="ers-generating-time">{children}<span className={children ? undefined : 'ers-visually-hidden'}>Geçen süre</span> <strong role="timer">{value}</strong></p>;
}

/** Belgenin yanındaki zaman çizgisi: biten adım geçmiş zamanla ve gerçek süresiyle yazılır. */
function Timeline({ steps, elapsed, status }) {
  return <aside className="ers-side ers-generating" aria-label="Oluşturma durumu">
    <div className="ers-side-body" tabIndex={0}>
      <h3>Rapor hazırlanıyor</h3>
      {status}
      <Elapsed value={elapsed}><Icons.Clock size={13} aria-hidden="true" /> </Elapsed>
      <ol className="ers-generating-steps">
        {steps.map((step) => <li key={step.id} className={`ers-gstep is-${step.status}`}>
          <span className="ers-gstep-mark" aria-hidden="true">{step.status === 'done' && <Icons.Check size={11} />}</span>
          <span className="ers-gstep-label">{step.label}</span>
          <span className="ers-visually-hidden">{STATE_NAMES[step.status]}</span>
          <span className="ers-gstep-time">{step.time}</span>
        </li>)}
      </ol>
      <p className="ers-hint ers-generating-note">{LEAVE_NOTE}</p>
    </div>
  </aside>;
}

/** Belgenin üstünde tek satır: o anki adım, geçen süre ve beş parçalı çizgi. */
function Strip({ steps, position, elapsed, status }) {
  return <section className="ers-genstrip" aria-label="Oluşturma durumu" title={LEAVE_NOTE}>
    <span className="ers-visually-hidden">{LEAVE_NOTE}</span>
    {status}
    {position > 0 && <span className="ers-genstrip-step">{position}. adım, toplam {steps.length}</span>}
    <Elapsed value={elapsed} />
    <ol>{steps.map((step) => <li key={step.id} className={`is-${step.status}`} title={[step.label, step.time].filter(Boolean).join(' · ')}>
      <span className="ers-visually-hidden">{step.label}, {STATE_NAMES[step.status]}{step.time && ' · ' + step.time}</span>
    </li>)}</ol>
  </section>;
}

/** Yalnızca kapak ve tek satır durum. */
function CoverNote({ elapsed, status }) {
  return <section className="ers-gencover" aria-label="Oluşturma durumu">
    {status}
    <Elapsed value={elapsed} />
    <p className="ers-hint">{LEAVE_NOTE}</p>
  </section>;
}
