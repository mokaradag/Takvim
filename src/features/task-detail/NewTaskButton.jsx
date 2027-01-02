'use client';
import { useId, useState } from 'react';
import { Icons } from '../../components/icons';

/**
 * "Yeni görev" eylemi: üst çubukta sessiz artı simgesi, listede adıyla düğme.
 * Yetkili proje yokken kapalıdır; nedeni odakta ve tıklamada okunur. Açılamayan
 * taslağın nedeni düğmenin yanında yazar.
 *
 * @param {object} props.newTask bkz. useNewTask.jsx
 */
export function NewTaskButton({ newTask, labelled = false }) {
  const [showReason, setShowReason] = useState(false);
  const [failure, setFailure] = useState('');
  const reasonId = useId();
  const { available, unavailableReason } = newTask;
  const open = async () => {
    setFailure('');
    const result = await newTask.open();
    if (result && !result.ok && !result.pending) setFailure(result.error?.message || 'Görev taslağı açılamadı. Yeniden deneyin.');
  };
  return (
    <span className="new-task">
      <button
        type="button"
        className={labelled ? 'btn' : 'icon-btn'}
        data-tour="gorev.yeni"
        data-tour-open=""
        onClick={() => (available ? open() : setShowReason(true))}
        onFocus={() => setShowReason(!available)}
        onBlur={() => { setShowReason(false); setFailure(''); }}
        onKeyDown={(event) => { if (event.key === 'Escape') { setShowReason(false); setFailure(''); } }}
        aria-disabled={!available}
        aria-describedby={available ? undefined : reasonId}
        aria-label="Yeni görev"
        title={available ? 'Yeni görev' : unavailableReason}
      >
        <Icons.Plus size={labelled ? 15 : 18} aria-hidden="true" />{labelled && ' Yeni görev'}
      </button>
      {failure && <span role="alert" className="task-restriction">{failure}</span>}
      {!available && <span id={reasonId} className={showReason ? 'task-restriction' : 'sr-only'}>{unavailableReason}</span>}
    </span>
  );
}
