'use client';
import { useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Icons } from '../../components/icons.jsx';
import { Spinner } from '../../components/Loader.jsx';
import { useModalFocusTrap } from '../../hooks/useModalFocusTrap.js';

export function TaskActionDialog({
  title, icon: Icon, children, onClose, secondary, primary, destructive = false,
  busy = false, busyLabel, error, restoreFocusRef
}) {
  const titleId = useId();
  const descriptionId = useId();
  const dialogRef = useRef(null);
  const initialFocusRef = useRef(null);
  useModalFocusTrap({ containerRef: dialogRef, initialFocusRef, restoreFocusRef, onClose, blocked: busy });

  return createPortal(
    <div className="schedule-modal-layer" role="presentation">
      <div className="schedule-modal-backdrop" aria-hidden="true" />
      <div
        className="schedule-modal task-action-dialog"
        role={destructive ? 'alertdialog' : 'dialog'}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        tabIndex={-1}
        ref={dialogRef}
      >
        <header className="task-action-heading">
          <span className={`task-action-icon${destructive ? ' destructive' : ''}`} aria-hidden="true"><Icon size={19} /></span>
          <h2 id={titleId}>{title}</h2>
          {!destructive && (
            <button className="icon-btn" type="button" onClick={onClose} aria-label="Pencereyi kapat">
              <Icons.Close size={16} />
            </button>
          )}
        </header>
        <div className="task-action-description" id={descriptionId}>{children}</div>
        {error && <p className="task-action-error" role="alert"><Icons.Alert size={16} aria-hidden="true" />{error}</p>}
        <div className="schedule-modal-actions task-action-buttons">
          <button className="btn" type="button" ref={destructive ? initialFocusRef : null} onClick={secondary.onClick} disabled={busy || secondary.disabled}>
            {secondary.label}
          </button>
          <button
            className={`btn ${destructive ? 'danger' : 'primary'}`}
            type="button"
            ref={destructive ? null : initialFocusRef}
            onClick={primary.onClick}
            disabled={busy || primary.disabled}
            aria-busy={busy}
          >
            {busy ? <Spinner size={14} /> : primary.icon}
            {busy ? busyLabel : primary.label}
          </button>
        </div>
        {busy && <span className="sr-only" role="status">{busyLabel}</span>}
      </div>
    </div>,
    document.body
  );
}
