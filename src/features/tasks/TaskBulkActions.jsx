'use client';
import { watchLayoutFallback } from '../../lib/zoom.js';
import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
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

/** Seçim sürdükçe görünen işlem çubuğu. Uyarılar düğmelerden sonra, aynı satırda durur. */
function SelectedTaskActions({ selectedTasks, placement, actualDataMode, clear, clearIfUnchanged, blocked, open }) {
  const reasonId = useId();
  const barRef = useRef(null);
  useLayoutEffect(() => {
    const bar = barRef.current;
    const page = bar?.closest('.tasks-page');
    if (!page || placement === 'suzgec') return undefined;
    const measure = () => page.style.setProperty('--bulk-size', bar.offsetHeight + 'px');
    measure();
    const fallback = typeof ResizeObserver !== 'function';
    const observer = fallback ? new MutationObserver(measure) : new ResizeObserver(measure);
    const stop = fallback ? watchLayoutFallback(bar, measure) : null;
    observer.observe(bar, fallback ? { subtree: true, childList: true, characterData: true } : undefined);
    return () => {
      observer.disconnect();
      stop?.();
      page.style.removeProperty('--bulk-size');
    };
  }, [placement]);
  return (
    <div ref={barRef} data-tour="toplu" className="tasks-bulk-bar" data-placement={placement} role="region" aria-label="Seçili görev işlemleri">
      <button type="button" className="icon-btn" data-tour="toplu.temizle" aria-label="Seçimi temizle" title="Seçimi temizle" onClick={clear}><Icons.Close size={15} aria-hidden="true" /></button>
      <span className="tasks-bulk-count tabular" role="status">{selectedTasks.length} görev seçildi</span>
      {actualDataMode && <BulkReminderAction tasks={selectedTasks} />}
      {actualDataMode && <OutlookBulkAction tasks={selectedTasks} onCompleted={clearIfUnchanged} />}
      <button
        type="button"
        className="btn ghost sm task-delete-action"
        data-tour="toplu.sil"
        disabled={Boolean(blocked)}
        aria-describedby={blocked ? reasonId : undefined}
        title={blocked || 'Seçili görevleri sil'}
        aria-label="Seçili görevleri sil"
        onClick={open}
      >
        <Icons.Trash size={14} aria-hidden="true" /> <span>Sil</span>
      </button>
      {blocked && <p id={reasonId} className="tasks-bulk-hint" title={blocked}>{blocked}</p>}
    </div>
  );
}

/**
 * Seçili görevlerin toplu işlemleri. Çubuğun yeri kişinin seçimidir (bkz.
 * `bulkPlacement.js`); silme onayı, yetki ve sonuç her yerde aynı yoldan geçer.
 *
 * @param {(notice: {scope: string, message: string}) => void} props.onDeleted silinen görevlerin duyurusu
 * @param {() => void} props.onCleared seçim düğmeyle temizlendi; çubuk kalkarken odağa yer verir
 */
export function TaskBulkActions({ selection, projects, onDelete, onDeleted, onCleared, placement, actualDataMode, restoreFocusRef }) {
  const { selectedTasks, scope, clear, clearIfUnchanged } = selection;
  const [confirmation, setConfirmation] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const busyRef = useRef(false);
  const blocked = useMemo(() => taskDeletionAccessIssue(selectedTasks, projects), [selectedTasks, projects]);
  const selectionChanged = deletionSelectionChanged(confirmation, selectedTasks, scope);
  const submissionBlocked = Boolean(selectionChanged || blocked || error?.code === 'CONFLICT');
  const hasSelection = selectedTasks.length > 0;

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
      onDeleted({ scope, message: `${confirmation.targets.length} görev silindi.` });
    } catch {
      setError({ message: 'Silme işleminin sonucu alınamadı. Yeniden denemeden önce sayfayı yenileyin.' });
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
        <SelectedTaskActions {...{ selectedTasks, placement, actualDataMode, clearIfUnchanged, blocked, open }} clear={() => { clear(); onCleared(); }} />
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
