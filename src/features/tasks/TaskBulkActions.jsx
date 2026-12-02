'use client';
import { useId, useMemo, useRef, useState } from 'react';
import { Icons } from '../../components/icons.jsx';
import { matchesTaskDeletionTarget, taskDeletionAccessIssue, taskDeletionTarget } from '../../state/taskDeletion.js';
import { OutlookBulkAction } from '../outlook/OutlookBulkAction.jsx';
import { TaskActionDialog } from './TaskActionDialog.jsx';

export function TaskBulkActions({ selection, projects, onDelete, actualDataMode, restoreFocusRef }) {
  const { selectedTasks, scope, clear, clearIfUnchanged } = selection;
  const [confirmation, setConfirmation] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const busyRef = useRef(false);
  const reasonId = useId();
  const blocked = useMemo(() => taskDeletionAccessIssue(selectedTasks, projects), [selectedTasks, projects]);
  const selectedById = useMemo(() => new Map(selectedTasks.map((task) => [String(task.id), task])), [selectedTasks]);
  const selectionChanged = confirmation && (confirmation.scope !== scope || confirmation.targets.length !== selectedTasks.length
    || confirmation.targets.some((target) => !matchesTaskDeletionTarget(selectedById.get(target.id), target)));

  const open = () => {
    if (!selectedTasks.length || blocked) return;
    setNotice(null);
    setError(null);
    setConfirmation({
      scope,
      targets: selectedTasks.map(taskDeletionTarget),
      projectCount: new Set(selectedTasks.map((task) => task.projectId)).size,
      seriesCount: selectedTasks.filter((task) => task.recurrence && !task.recurrenceParentId).length
    });
  };
  const cancel = () => {
    if (!busyRef.current) setConfirmation(null);
  };
  const submit = async () => {
    if (busyRef.current || !confirmation || selectionChanged || blocked || error?.code === 'CONFLICT') return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const result = await onDelete(confirmation.targets, confirmation.scope);
      if (!result?.ok) {
        setError(result?.error || { message: 'Görevler silinemedi. İşlemi yeniden deneyin.' });
        return;
      }
      clearIfUnchanged();
      setConfirmation(null);
      setNotice({ scope, message: `${confirmation.targets.length} görev silindi.` });
    } catch {
      setError({ message: 'Silme işleminin sonucu alınamadı. Yeniden denemeden önce listeyi yenileyin.' });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const warning = selectionChanged
    ? 'Seçim veya görevlerin durumu değişti. Pencereyi kapatıp seçimi yeniden onaylayın.'
    : blocked || error?.message;
  return (
    <>
      {selectedTasks.length > 0 && (
        <div className="tasks-bulk-bar" role="region" aria-label="Seçili görev işlemleri">
          <span className="tasks-bulk-count tabular" role="status">{selectedTasks.length} görev seçildi</span>
          <div className="tasks-bulk-actions">
            {actualDataMode && <OutlookBulkAction tasks={selectedTasks} onCompleted={clearIfUnchanged} />}
            <button
              type="button"
              className="btn sm task-delete-action"
              disabled={Boolean(blocked)}
              aria-describedby={blocked ? reasonId : undefined}
              onClick={open}
            >
              <Icons.Trash size={14} aria-hidden="true" /> Seçilenleri Sil
            </button>
            <button type="button" className="btn ghost sm" onClick={clear}>
              <Icons.Close size={13} aria-hidden="true" /> Seçimi temizle
            </button>
          </div>
          {blocked && <p id={reasonId} className="tasks-bulk-hint">{blocked}</p>}
        </div>
      )}
      {!selectedTasks.length && notice?.scope === scope && (
        <div className="tasks-bulk-result" role="status"><Icons.Check size={15} aria-hidden="true" />{notice.message}</div>
      )}
      {confirmation && (
        <TaskActionDialog
          title="Seçili görevler silinsin mi?"
          icon={Icons.Trash}
          destructive
          onClose={cancel}
          restoreFocusRef={restoreFocusRef}
          secondary={{ label: 'Vazgeç', onClick: cancel }}
          primary={{
            label: `${confirmation.targets.length} Görevi Sil`,
            onClick: submit,
            disabled: Boolean(selectionChanged || blocked || error?.code === 'CONFLICT'),
            icon: <Icons.Trash size={14} aria-hidden="true" />
          }}
          busy={busy}
          busyLabel="Görevler siliniyor…"
          error={busy ? null : warning}
        >
          <p>Seçtiğiniz <strong>{confirmation.targets.length} görev</strong> kalıcı olarak silinecek ve ilgili görev bağımlılıkları kaldırılacak.</p>
          {actualDataMode && <p>Varsa Outlook takvim kayıtlarının iptali gönderim kuyruğuna alınacak.</p>}
          {(confirmation.projectCount > 1 || confirmation.seriesCount > 0) && (
            <ul className="task-action-details">
              {confirmation.projectCount > 1 && <li>{confirmation.projectCount} proje</li>}
              {confirmation.seriesCount > 0 && <li>{confirmation.seriesCount} tekrar şablonu · Seçilmeyen yinelemeler korunur.</li>}
            </ul>
          )}
          <p className="task-action-warning"><Icons.Alert size={15} aria-hidden="true" /> Bu işlem geri alınamaz.</p>
        </TaskActionDialog>
      )}
    </>
  );
}
