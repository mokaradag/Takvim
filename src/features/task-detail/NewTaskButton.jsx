'use client';
import { useId, useState } from 'react';
import { Icons } from '../../components/icons';

/**
 * "Yeni görev" eylemi: üst çubukta sessiz artı simgesi, listede adıyla düğme.
 * Yetkili proje yokken kapalıdır; nedeni odakta ve tıklamada okunur.
 *
 * @param {object} props.newTask bkz. useNewTask.jsx
 */
export function NewTaskButton({ newTask, labelled = false }) {
  const [showReason, setShowReason] = useState(false);
  const reasonId = useId();
  const { available, unavailableReason } = newTask;
  return (
    <span className="new-task">
      <button
        type="button"
        className={labelled ? 'btn' : 'icon-btn'}
        onClick={() => (available ? newTask.open() : setShowReason(true))}
        onFocus={() => setShowReason(!available)}
        onBlur={() => setShowReason(false)}
        onKeyDown={(event) => { if (event.key === 'Escape') setShowReason(false); }}
        aria-disabled={!available}
        aria-describedby={available ? undefined : reasonId}
        aria-label="Yeni görev"
        title={available ? 'Yeni görev' : unavailableReason}
      >
        <Icons.Plus size={labelled ? 15 : 18} aria-hidden="true" />{labelled && ' Yeni görev'}
      </button>
      {!available && <span id={reasonId} className={showReason ? 'task-restriction' : 'sr-only'}>{unavailableReason}</span>}
    </span>
  );
}
