'use client';
import { Icons } from './icons.jsx';

/**
 * Sayfadaki bir eylemin sonucu ve varsa geri alma düğmesi.
 * @param {{ text: string, failed?: boolean, undo?: (() => void) | null } | null} props.notice
 */
export function ActionNotice({ notice, onDismiss }) {
  if (!notice) return null;
  return (
    <p className={`action-notice${notice.failed ? ' is-failed' : ''}`} role={notice.failed ? 'alert' : 'status'}>
      <span>{notice.text}</span>
      {notice.undo && <button type="button" className="btn ghost sm" onClick={notice.undo}>Geri al</button>}
      <button type="button" className="icon-btn" aria-label="Bildirimi kapat" onClick={onDismiss}><Icons.Close size={12} /></button>
    </p>
  );
}
