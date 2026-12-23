'use client';
import { useCallback, useEffect, useState } from 'react';
import { useUnloadedTasks } from '../../state/hooks';
import { Spinner } from '../Loader';

/** Sayıları bütün geçmişe dayanan sayfalar; açıldıklarında eski görevler de yüklenir. */
const FULL_HISTORY_VIEWS = new Set(['rapor', 'wbs', 'yapi']);
const TASK_VIEWS = new Set(['ozet', 'veri', 'gantt', 'kanban', 'takvim', 'kisi', ...FULL_HISTORY_VIEWS]);

/** Yüklenmemiş eski bitmiş görevleri sayısıyla bildirir ve istendiğinde yükler. */
export function OldTasksNotice({ view }) {
  const { count, load } = useUnloadedTasks();
  const [phase, setPhase] = useState('idle');
  const visible = count > 0 && TASK_VIEWS.has(view);
  const required = visible && FULL_HISTORY_VIEWS.has(view);

  const start = useCallback(async () => {
    setPhase('loading');
    const result = await load();
    setPhase(result?.ok === false ? 'failed' : 'idle');
  }, [load]);

  useEffect(() => {
    if (required) start();
  }, [required, start]);

  if (!visible) return null;
  const amount = count.toLocaleString('tr-TR');
  return (
    <div className="old-tasks-notice" role="status">
      {phase === 'loading'
        ? <><Spinner size={12} /> <span>Bir yıldan eski tamamlanmış {amount} görev yükleniyor…</span></>
        : <>
          <span>{phase === 'failed'
            ? `Bir yıldan eski tamamlanmış ${amount} görev yüklenemedi; sayılara dahil değil.`
            : `Bir yıldan eski tamamlanmış ${amount} görev yüklenmedi; sayılara dahil değil.`}</span>
          <button type="button" onClick={start}>{phase === 'failed' ? 'Yeniden dene' : 'Yükle'}</button>
        </>}
    </div>
  );
}
