'use client';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Icons } from '../../components/icons.jsx';
import { MAX_MANUAL_REMINDER_TASKS } from '../../domain/reminders/reminderPolicy.js';
import { useTaskActions } from '../../state/hooks';
import { BulkNotice } from '../tasks/BulkNotice.jsx';
import { TaskActionDialog } from '../tasks/TaskActionDialog.jsx';
import { deliveryRunMessage } from './deliveryRunPresentation.js';
import { loadBulkReminderAvailability, sendBulkTaskRemindersRequest } from './reminderClient.js';

function availabilityMessage(response) {
  if (!response) return 'Toplu hatırlatma kullanılabilirliği denetleniyor…';
  if (!response.ok) return 'Toplu hatırlatma kullanılabilirliği doğrulanamadı.';
  return response.consolidationReady ? null : 'Toplu hatırlatma için 0021 veritabanı yükseltmesi gerekir.';
}

export function BulkReminderAction({ tasks }) {
  const { flushTaskEdits } = useTaskActions();
  const [selection, setSelection] = useState(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [availability, setAvailability] = useState(null);
  const [availabilityAttempt, setAvailabilityAttempt] = useState(0);
  const hintId = useId();
  const button = useRef(null);
  useEffect(() => {
    const controller = new AbortController();
    loadBulkReminderAvailability({ signal: controller.signal }).then((response) => {
      if (!controller.signal.aborted) setAvailability(response);
    });
    return () => controller.abort();
  }, [availabilityAttempt]);
  const available = availability?.ok === true && availability.consolidationReady === true;
  const ids = tasks.map(({ id }) => id).sort();
  const selectionKey = JSON.stringify(ids);
  const currentSelection = useRef(selectionKey);
  useLayoutEffect(() => {
    currentSelection.current = selectionKey;
    return () => { currentSelection.current = null; };
  }, [selectionKey]);
  const limitExceeded = ids.length > MAX_MANUAL_REMINDER_TASKS;
  const limitHint = limitExceeded ? `En fazla ${MAX_MANUAL_REMINDER_TASKS} görev seçebilirsiniz.` : null;
  const hint = [availabilityMessage(availability), limitHint].filter(Boolean).join(' ');
  const changed = selection && selectionKey !== JSON.stringify(selection);
  const close = () => setSelection(null);
  const send = async () => {
    if (!selection || changed || busy || !available) return;
    setBusy(true);
    try {
      const saved = await Promise.all(selection.map((id) => flushTaskEdits(id)));
      if (saved.some((item) => item?.ok === false)) {
        setResult({ type: 'error', text: 'Görev değişiklikleri kaydedilemedi. Hatırlatmalar gönderilmedi.' });
        return;
      }
      if (currentSelection.current !== selectionKey) {
        setResult({ type: 'warning', text: 'Görev seçimi değişti. Gönderim için güncel seçimi onaylayın.' });
        return;
      }
      setResult(deliveryRunMessage(await sendBulkTaskRemindersRequest(selection)));
    } catch {
      setResult({ type: 'error', text: 'Hatırlatmalar gönderilemedi. Lütfen yeniden deneyin.' });
    } finally {
      setBusy(false);
      close();
    }
  };
  return (
    <>
      <button type="button" className="btn ghost sm" ref={button} disabled={limitExceeded || busy || !available}
        aria-describedby={hint ? hintId : undefined} title={hint || 'Seçili görevler için hatırlatma gönder'}
        onClick={() => { setResult(null); setSelection(ids); }}>
        <Icons.Mail size={14} aria-hidden="true" /> <span>Hatırlat</span>
      </button>
      {availability && !available && <button type="button" className="icon-btn" aria-label="Hatırlatma kullanılabilirliğini yeniden denetle" title="Yeniden denetle" onClick={() => {
        setAvailability(null);
        setAvailabilityAttempt((attempt) => attempt + 1);
      }}><Icons.Refresh size={13} aria-hidden="true" /></button>}
      {hint && <p id={hintId} className={availability || limitExceeded ? 'tasks-bulk-hint' : 'sr-only'} role="status" title={hint}>{hint}</p>}
      {result && <BulkNotice trigger={button} tone={result.type} text={result.text} onDismiss={() => setResult(null)} />}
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
