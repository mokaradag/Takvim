'use client';
import { useId, useMemo, useRef, useState } from 'react';
import { Icons } from '../../components/icons.jsx';
import { matchesTaskDeletionTarget, taskDeletionAccessIssue, taskDeletionTarget } from '../../state/taskDeletion.js';
import { BulkReminderAction } from '../reminders/BulkReminderAction.jsx';
import { OutlookBulkAction } from '../outlook/OutlookBulkAction.jsx';
import { TaskActionDialog } from './TaskActionDialog.jsx';

function deletionSelectionChanged(confirmation, selectedTasks, scope) {
  if (!confirmation) return false;
  if (confirmation.scope !== scope || confirmation.targets.length !== selectedTasks.length) return true;
  const selectedById = new Map(selectedTasks.map((task) => [String(task.id), task]));
  return confirmation.targets.some((target) => !matchesTaskDeletionTarget(selectedById.get(target.id), target));
}

function BulkDeleteDialog({ confirmation, actualDataMode, restoreFocusRef, cancel, submit, busy, warning, disabled }) {
  const { targets, projectCount, seriesCount } = confirmation;
  return (
    <TaskActionDialog
      title="Seçili görevler silinsin mi?"
      icon={Icons.Trash}
      destructive
      onClose={cancel}
      restoreFocusRef={restoreFocusRef}
      secondary={{ label: 'Vazgeç', onClick: cancel }}
      primary={{
        label: `${targets.length} Görevi Sil`,
        onClick: submit,
        disabled,
        icon: <Icons.Trash size={14} aria-hidden="true" />
      }}
      busy={busy}
      busyLabel="Görevler siliniyor…"
      error={busy ? null : warning}
    >
      <p>Seçtiğiniz <strong>{targets.length} görev</strong> kalıcı olarak silinecek ve ilgili görev bağımlılıkları kaldırılacak.</p>
      {actualDataMode && <p>Varsa Outlook takvim kayıtlarının iptali gönderim kuyruğuna alınacak.</p>}
      {(projectCount > 1 || seriesCount > 0) && (
        <ul className="task-action-details">
          {projectCount > 1 && <li>{projectCount} proje</li>}
          {seriesCount > 0 && <li>{seriesCount} tekrar şablonu · Seçilmeyen yinelemeler korunur.</li>}
        </ul>
      )}
      <p className="task-action-warning"><Icons.Alert size={15} aria-hidden="true" /> Bu işlem geri alınamaz.</p>
    </TaskActionDialog>
  );
}

function SelectedTaskActions({ selectedTasks, actualDataMode, clear, clearIfUnchanged, blocked, open }) {
  const reasonId = useId();
  return (
    <div className="tasks-bulk-bar" role="region" aria-label="Seçili görev işlemleri">
      <span className="tasks-bulk-count tabular" role="status">{selectedTasks.length} görev seçildi</span>
      <div className="tasks-bulk-actions">
        {actualDataMode && <BulkReminderAction tasks={selectedTasks} />}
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
  );
}

export function TaskBulkActions({ selection, projects, onDelete, actualDataMode, restoreFocusRef }) {
  const { selectedTasks, scope, clear, clearIfUnchanged } = selection;
  const [confirmation, setConfirmation] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const busyRef = useRef(false);
  const blocked = useMemo(() => taskDeletionAccessIssue(selectedTasks, projects), [selectedTasks, projects]);
  const selectionChanged = deletionSelectionChanged(confirmation, selectedTasks, scope);
  const submissionBlocked = Boolean(selectionChanged || blocked || error?.code === 'CONFLICT');
  const hasSelection = selectedTasks.length > 0;

  if (notice && (hasSelection || notice.scope !== scope)) setNotice(null);

  const open = () => {
    if (!hasSelection || blocked) return;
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
    if (busyRef.current || !confirmation || submissionBlocked) return;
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
      {hasSelection && (
        <SelectedTaskActions {...{ selectedTasks, actualDataMode, clear, clearIfUnchanged, blocked, open }} />
      )}
      {notice && (
        <div className="tasks-bulk-result" role="status"><Icons.Check size={15} aria-hidden="true" />{notice.message}</div>
      )}
      {confirmation && (
        <BulkDeleteDialog
          {...{ confirmation, actualDataMode, restoreFocusRef, cancel, submit, busy, warning }}
          disabled={submissionBlocked}
        />
      )}
    </>
  );
}
