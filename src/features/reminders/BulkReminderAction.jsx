'use client';
import { useRef, useState } from 'react';
import { Icons } from '../../components/icons.jsx';
import { MAX_MANUAL_REMINDER_TASKS } from '../../domain/reminders/reminderPolicy.js';
import { TaskActionDialog } from '../tasks/TaskActionDialog.jsx';
import { deliveryRunMessage } from './deliveryRunPresentation.js';
import { sendBulkTaskRemindersRequest } from './reminderClient.js';

export function BulkReminderAction({ tasks }) {
  const [selection, setSelection] = useState(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const button = useRef(null);
  const ids = tasks.map(({ id }) => id).sort();
  const changed = selection && JSON.stringify(ids) !== JSON.stringify(selection);
  const limitExceeded = ids.length > MAX_MANUAL_REMINDER_TASKS;
  const close = () => setSelection(null);
  const send = async () => {
    if (!selection || changed || busy) return;
    setBusy(true);
    const response = await sendBulkTaskRemindersRequest(selection);
    setResult(deliveryRunMessage(response));
    setBusy(false);
    close();
  };
  return (
    <>
      <button type="button" className="btn sm" ref={button} disabled={limitExceeded || busy}
        title={limitExceeded ? `En fazla ${MAX_MANUAL_REMINDER_TASKS} görev seçebilirsiniz.` : 'Seçili görevler için hatırlatma gönder'}
        onClick={() => { setResult(null); setSelection(ids); }}>
        <Icons.Mail size={14} aria-hidden="true" /> Hatırlatma Gönder
      </button>
      {result && <p className={`reminder-message ${result.type}`} role="status">{result.text}</p>}
      {selection && <TaskActionDialog title="Seçili görevler hatırlatılsın mı?" icon={Icons.Mail} destructive
        onClose={close} restoreFocusRef={button} busy={busy} busyLabel="Hatırlatmalar gönderiliyor…"
        error={changed ? 'Görev seçimi değişti. Gönderim için güncel seçimi onaylayın.' : null}
        secondary={{ label: 'Vazgeç', onClick: close }}
        primary={{ label: 'Hatırlatma gönder', onClick: send, disabled: changed }}>
        <p>Seçtiğiniz {selection.length} görev için her sorumluya kendi görevlerini içeren bir e-posta gönderilecek.</p>
      </TaskActionDialog>}
    </>
  );
}
