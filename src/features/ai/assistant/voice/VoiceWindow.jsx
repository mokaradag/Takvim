'use client';
import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { Icons } from '../../../../components/icons';
import { keyboardOwnedElsewhere, useModalFocusTrap } from '../../../../hooks/useModalFocusTrap.js';
import { VoiceFeedback } from './VoiceFeedback.jsx';

/** Kalan süre ancak sınıra yaklaşınca yazılır. */
const REMAINING_FROM_MS = 20_000;
/** Yazma kutusu bundan darsa şerit sıkışık düzene geçer. */
const NARROW_PX = 480;
/** Bundan da darsa durum yazısı düğmelerle aynı satıra sığmaz. */
const TIGHT_PX = 285;
/** Çift tıklamanın ikincisi, ilkinin yerinde yeni beliren düğmeye (Bitir, Vazgeç) düşer; bu süre içinde sayılmaz. */
const DOUBLE_CLICK_MS = 500;
const clock = (ms) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;

/** Basılı tutulan Enter, odağın geçtiği yeni düğmeye de basar; bir basış tek işlemdir. */
export function ignoreHeldEnter(event) {
  if (event.key === 'Enter' && event.repeat) event.preventDefault();
}

const HEARD = {
  listening: 'Dinliyorum',
  paused: 'Dinliyorum',
  silent: 'Sesiniz duyulmuyor',
  faint: 'Sesiniz kısık geliyor',
  loud: 'Sesiniz çok yüksek'
};

function statusText({ phase, heard, problem }) {
  if (phase === 'requesting') return 'Mikrofon izni bekleniyor';
  if (phase === 'processing') return 'Yazıya çevriliyor';
  if (phase === 'completed') return 'Metin eklendi';
  return phase === 'error' ? problem.title : HEARD[heard];
}

/** Süre saniyede bir değişir; pencerenin kalanı yeniden çizilmez. */
function VoiceClock({ session, phase }) {
  const [second, setSecond] = useState(() => Math.floor(session.signal.elapsed / 1000));
  useEffect(() => {
    setSecond(Math.floor(session.signal.elapsed / 1000));
    if (phase !== 'recording') return undefined;
    const timer = setInterval(() => setSecond(Math.floor(session.signal.elapsed / 1000)), 200);
    return () => clearInterval(timer);
  }, [session, phase]);
  const left = session.maxMs - second * 1000;
  const ending = phase === 'recording' && left <= REMAINING_FROM_MS;
  // Kalan süre bir kez, ilk yazıldığı andaki değeriyle duyurulur; arka plandan dönüldüyse 20 saniyeden azdır.
  const announced = useRef(null);
  announced.current = ending ? announced.current ?? Math.max(0, Math.round(left / 1000)) : null;
  return (
    <span className="voice-clock" data-ending={ending || undefined}>
      <b>{clock(second * 1000)}</b>
      <small>{ending ? `${clock(Math.max(0, left))} kaldı` : `en çok ${clock(session.maxMs)}`}</small>
      <span className="sr-only" role="status">{ending ? `Kaydın bitmesine ${announced.current} saniye kaldı.` : ''}</span>
    </span>
  );
}

/**
 * Yazma alanından açılan pencereyi yazma kutusunun tam üstüne oturtur. Kutu boyutu değişmeden de yer değiştirir (ekran
 * klavyesi kapanır, üstündeki içerik uzar); bu yüzden yeri her karede, çizimden önce ölçülür ve React yeniden çizilmeden
 * yazılır. Kutu ekrana sığmıyorsa pencere yine ekranda kalır.
 */
function useAnchorPlace(anchorRef, layer, panel, enabled) {
  useLayoutEffect(() => {
    if (!enabled) return undefined;
    let frame = 0;
    const follow = () => {
      frame = requestAnimationFrame(follow);
      const box = anchorRef.current?.getBoundingClientRect();
      if (!box) return;
      const node = panel.current;
      const view = layer.current.getBoundingClientRect();
      // Ekrandaki ölçü yazı boyutu ölçeğini de içerir; yerleşim değerleri ölçeksizdir.
      const zoom = view.width / layer.current.offsetWidth || 1;
      const highest = Math.max(0, view.height / zoom - node.offsetHeight);
      const place = { left: (box.left - view.left) / zoom, width: box.width / zoom, bottom: Math.min(highest, Math.max(0, (view.bottom - box.bottom) / zoom)) };
      for (const [name, value] of Object.entries(place)) {
        const text = `${Math.round(value * 100) / 100}px`;
        if (node.style[name] !== text) node.style[name] = text;
      }
      node.toggleAttribute('data-narrow', place.width < NARROW_PX);
      node.toggleAttribute('data-tight', place.width < TIGHT_PX);
    };
    follow();
    return () => cancelAnimationFrame(frame);
  }, [anchorRef, layer, panel, enabled]);
}

/**
 * Sesle yazma penceresi. Üç düzen aynı parçaları farklı önem sırasıyla dizer: `pencere` ortada küçük bir iletişim kutusu,
 * `alan` yazma kutusunun yerinde açılan şerit, `sahne` tam ekran. Metin her durumda yalnızca yazma alanına eklenir.
 * Kapanış geçişi başlayınca klavye ve fare arkadaki yüzeyindir; odak `returnRef` ögesine döner.
 */
export function VoiceWindow({ layout, feedback, session, anchorRef, returnRef, closing = false, appends = false, onCancel }) {
  const { phase, problem, heard } = useSyncExternalStore(session.subscribe, session.getState, session.getState);
  const titleId = useId();
  const noteId = useId();
  const layer = useRef(null);
  const panel = useRef(null);
  const primary = useRef(null);
  useAnchorPlace(anchorRef, layer, panel, layout === 'alan');
  // Metin eklendiyse odağı yazma alanı alır; araya mikrofon girmez.
  const returns = useRef(true);
  returns.current = phase !== 'completed';
  useModalFocusTrap({ containerRef: panel, initialFocusRef: panel, restoreFocusRef: returnRef, restoreFocusEnabledRef: returns, onClose: onCancel, enabled: !closing, priority: 500 });
  // Odak, o anda yapılabilecek asıl işlemdedir; işlem yokken penceredir, böylece Enter yanlışlıkla vazgeçmez. Evreyle
  // birlikte kalkan düğmedeki odak belgeye düşer; pencere onu geri alır.
  useEffect(() => {
    if (!keyboardOwnedElsewhere(panel.current)) (primary.current || panel.current).focus({ preventScroll: true });
  }, [phase]);

  const shownAt = useRef(0);
  useLayoutEffect(() => { shownAt.current = performance.now(); }, [phase]);
  const secondClick = (event) => event.detail > 1 && performance.now() - shownAt.current < DOUBLE_CLICK_MS;

  const failed = phase === 'error';
  let act = null;
  if (phase === 'recording') act = { label: 'Bitir', icon: Icons.Check, run: (event) => { if (!secondClick(event)) void session.finish(); } };
  else if (failed && !problem.final) act = { label: 'Yeniden dene', icon: Icons.Refresh, run: (event) => { if (!secondClick(event)) void session.retry(); } };
  const PrimaryIcon = act?.icon;
  const note = failed ? problem.message : appends ? 'Metin taslağınıza eklenir, siz göndermeden gönderilmez.' : 'Metin yazma alanına gelir, siz göndermeden gönderilmez.';
  const dismiss = phase !== 'completed' && (
    <button type="button" className="btn voice-cancel" onClick={(event) => { if (!secondClick(event)) onCancel(); }}><Icons.Close size={17} aria-hidden="true" /><span>{failed ? 'Kapat' : 'Vazgeç'}</span></button>
  );
  const proceed = act && (
    <button key={act.label} ref={primary} type="button" className="btn primary voice-finish" onClick={act.run}>
      <PrimaryIcon size={layout === 'sahne' ? 26 : 16} stroke={2} aria-hidden="true" /><span>{act.label}</span>
    </button>
  );
  return createPortal(
    <div ref={layer} className={`voice-layer is-${layout}`} data-closing={closing || undefined} inert={closing ? '' : undefined} role="presentation">
      <div className="voice-backdrop" aria-hidden="true" />
      <div
        ref={panel}
        className="voice-window"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={noteId}
        tabIndex={-1}
        data-phase={phase}
        data-feedback={feedback}
        onKeyDown={ignoreHeldEnter}
      >
        <h2 id={titleId}>Sesle yaz</h2>
        <div className="voice-view"><VoiceFeedback kind={feedback} phase={phase} session={session} heard={heard} /></div>
        <p className="voice-status" role="status" data-heard={phase === 'recording' ? heard : undefined}>
          {phase === 'recording' && <i aria-hidden="true" />}{statusText({ phase, heard, problem })}
          {failed && <span className="sr-only">. {problem.message}</span>}
        </p>
        <VoiceClock session={session} phase={phase} />
        <p id={noteId} className="voice-note">{note}</p>
        <div className="voice-actions">{dismiss}{proceed}</div>
      </div>
    </div>,
    document.body
  );
}
