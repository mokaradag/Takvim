'use client';
import { useRef } from 'react';
import { useModalFocusTrap } from '../../hooks/useModalFocusTrap.js';
import { ActionNotice } from '../../components/ActionNotice.jsx';
import { PersonSummary } from './PersonSummary.jsx';

/** Kişi özeti, yanında yer olmayan görünümlerde (zengin tablo, dar ekran) pencerede açılır. */
export function PersonDetailDialog({ onClose, ...summary }) {
  const closeRef = useRef(null);
  const dialogRef = useRef(null);
  useModalFocusTrap({ containerRef: dialogRef, initialFocusRef: closeRef, onClose });
  return (
    <div className="person-dialog-backdrop" role="presentation" onClick={onClose}>
      <section
        ref={dialogRef}
        tabIndex={-1}
        className="person-dialog"
        data-tour="ekip.ozet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="person-dialog-title"
        onClick={(event) => event.stopPropagation()}
      >
        <ActionNotice notice={summary.quickAssign?.notice} onDismiss={summary.quickAssign?.dismiss} />
        <PersonSummary {...summary} titleId="person-dialog-title" closeRef={closeRef} onClose={onClose} />
      </section>
    </div>
  );
}
