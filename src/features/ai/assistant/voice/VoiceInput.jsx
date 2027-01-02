'use client';
import { forwardRef, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Icons } from '../../../../components/icons';
import { PopoversSuspended } from '../../../../hooks/useModalFocusTrap.js';
import { createVoiceSession } from './voiceSession.js';
import { ignoreHeldEnter, VoiceWindow } from './VoiceWindow.jsx';

/** Kapanış geçişinin süresi; biçim dosyasındaki `voice-layer[data-closing]` geçişini kapsar. */
const EXIT_MS = 150;

/** Mikrofon düğmesi. `labelled` adını da yazar; `prominent` gönder düğmesinin yerindeyken onun ağırlığını taşır. */
export const VoiceButton = forwardRef(function VoiceButton({ labelled = false, prominent = false, open = false, disabled = false, onClick }, ref) {
  return (
    <button
      ref={ref}
      type="button"
      data-tour="bilgin.mikrofon"
      className={`voice-button${labelled ? ' is-labelled' : ''}${prominent ? ' is-prominent' : ''}`}
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-label={labelled ? undefined : 'Sesle yaz'}
      title={labelled ? undefined : 'Sesle yaz'}
      disabled={disabled}
      onKeyDown={ignoreHeldEnter}
      onClick={onClick}
    >
      <Icons.Mic size={labelled ? 15 : 18} aria-hidden="true" />
      {labelled && <span>Sesle yaz</span>}
    </button>
  );
});

/** Açık pencere ve onun kaydı. Bileşen hangi yolla kapanırsa kapansın mikrofon bırakılır ve süren istek kesilir. */
export function VoiceLayer({ voice, anchorRef, returnRef, appends, onText, onClosed }) {
  const suspended = useContext(PopoversSuspended);
  const [closing, setClosing] = useState(false);
  const [hadDraft] = useState(appends);
  const latest = useRef(null);
  const [session] = useState(() => createVoiceSession({
    transcribe: voice.transcribe,
    onText: (text) => latest.current.onText(text),
    onClose: () => latest.current.close()
  }));
  // Vazgeçmek oturumu hemen bitirir: çizim beklenirken gelen yanıt taslağa giremez.
  const close = useCallback(() => {
    session.dispose();
    setClosing(true);
  }, [session]);
  latest.current = { onText, onClosed, close };
  useEffect(() => {
    void session.start();
    return session.dispose;
  }, [session]);
  // Bilgin'in üstüne başka bir yüzey açılırsa görünmeyen bir kayıt sürmez.
  useEffect(() => { if (suspended) close(); }, [suspended, close]);
  useEffect(() => {
    if (!closing) return undefined;
    const timer = setTimeout(() => latest.current.onClosed(), EXIT_MS);
    return () => clearTimeout(timer);
  }, [closing]);
  return <VoiceWindow layout={voice.window} feedback={voice.feedback} session={session} anchorRef={anchorRef} returnRef={returnRef} closing={closing || suspended} appends={hadDraft} onCancel={close} />;
}
