'use client';
import { useState } from 'react';
import { AnchoredPopover } from './AnchoredPopover.jsx';

/** Kaydı bekler; başarısızsa panel açık kalır ve nedeni yazılır. */
export function useSubmit(onClose) {
  const [error, setError] = useState('');
  const submit = async (write) => {
    setError('');
    const result = await write();
    if (result?.ok) onClose();
    else if (!result?.busy) setError(result?.error?.message || 'Kayıt tamamlanamadı.');
  };
  return [error, submit];
}

/** Eylemin açıldığı öğeye bağlı onay ve düzenleme paneli. */
export function ActionPanel({ anchor, label, title, busy, error, action, icon: Icon, danger, disabled, restoreFocusRef, onSubmit, onClose, children }) {
  return (
    <AnchoredPopover anchor={anchor} label={label} className="plan-editor" onClose={onClose} locked={busy} restoreFocusRef={restoreFocusRef}>
      <h3>{title}</h3>
      {children}
      {error && <p className="plan-editor-error" role="alert">{error}</p>}
      <footer>
        <button type="button" className="btn ghost" disabled={busy} onClick={onClose}>Vazgeç</button>
        <button type="button" className={`btn ${danger ? 'danger' : 'primary'}`} disabled={busy || disabled} aria-busy={busy} onClick={onSubmit}><Icon size={14} aria-hidden="true" /> {busy ? 'Kaydediliyor…' : action}</button>
      </footer>
    </AnchoredPopover>
  );
}
