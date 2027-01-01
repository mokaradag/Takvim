'use client';
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Icons } from '../../../../components/icons';
import { PopoversSuspended } from '../../../../hooks/useModalFocusTrap.js';
import { createVoiceSession } from './voiceSession.js';
import { VoiceWindow } from './VoiceWindow.jsx';

/** Kapanış geçişinin süresi; biçim dosyasındaki `voice-layer[data-closing]` geçişini kapsar. */
const EXIT_MS = 150;

/** Mikrofon düğmesi. `labelled` adını da yazar; `prominent` gönder düğmesinin yerindeyken onun ağırlığını taşır. */
export function VoiceButton({ labelled = false, prominent = false, open = false, disabled = false, onClick }) {
  return (
    <button
      type="button"
      className={`voice-button${labelled ? ' is-labelled' : ''}${prominent ? ' is-prominent' : ''}`}
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-label={labelled ? undefined : 'Sesle yaz'}
      title={labelled ? undefined : 'Sesle yaz'}
      disabled={disabled}
      onClick={onClick}
    >
      <Icons.Mic size={labelled ? 15 : 18} aria-hidden="true" />
      {labelled && <span>Sesle yaz</span>}
    </button>
  );
}

/** Açık pencere ve onun kaydı. Bileşen hangi yolla kapanırsa kapansın mikrofon bırakılır ve süren istek kesilir. */
export function VoiceLayer({ voice, anchorRef, appends, onText, onClosed }) {
  const suspended = useContext(PopoversSuspended);
  const [closing, setClosing] = useState(false);
  const [hadDraft] = useState(appends);
  const latest = useRef(null);
  latest.current = { onText, onClosed };
  const close = useCallback(() => setClosing(true), []);
  const [session] = useState(() => createVoiceSession({
    transcribe: voice.transcribe,
    onText: (text) => latest.current.onText(text),
    onClose: close
  }));
  useEffect(() => {
    void session.start();
    return session.dispose;
  }, [session]);
  // Bilgin'in üstüne başka bir yüzey açılırsa görünmeyen bir kayıt sürmez.
  useEffect(() => { if (suspended) setClosing(true); }, [suspended]);
  useEffect(() => {
    if (!closing) return undefined;
    session.dispose();
    const timer = setTimeout(() => latest.current.onClosed(), EXIT_MS);
    return () => clearTimeout(timer);
  }, [closing, session]);
  return <VoiceWindow layout={voice.window} feedback={voice.feedback} session={session} anchorRef={anchorRef} closing={closing} appends={hadDraft} onCancel={close} />;
}

/** Metni imlecin yerine ekler. Var olan taslaktan hiçbir şey silinmez ve sözcükler birbirine yapışmaz. */
export function insertTranscript(draft, text, caret = draft.length) {
  const before = draft.slice(0, caret);
  const after = draft.slice(caret);
  const lead = before && !/\s$/.test(before) ? ' ' : '';
  const tail = after && !/^\s/.test(after) ? ' ' : '';
  return { value: `${before}${lead}${text}${tail}${after}`, caret: before.length + lead.length + text.length };
}
