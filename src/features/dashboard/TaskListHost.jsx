'use client';
import { useCallback, useMemo, useState } from 'react';
import { KpiTaskModal } from './KpiTaskModal.jsx';
import { HomeProvider } from './widgets/parts.jsx';

/**
 * Bir sayının arkasındaki görevleri açan ortak bağlam: `TaskMark` ve `TaskLine`
 * bunun içinde çalışır. Tam liste penceresi `model` değerinden yeniden okunur;
 * görev kaydedilince ya da gün değişince liste de tazelenir.
 */
export function TaskListHost({ today, tasks, model = null, onOpenTask, children }) {
  const [detail, setDetail] = useState(null);
  const openDetail = useCallback((title, items, opener, pick = null) => setDetail({ title, opener, pick, ids: new Set(items.map((task) => task.id)) }), []);
  const context = useMemo(() => ({ today, openDetail, openTask: (task) => { setDetail(null); return onOpenTask(task); } }), [today, openDetail, onOpenTask]);
  return (
    <HomeProvider value={context}>
      {children}
      {detail && (
        <KpiTaskModal
          referenceDay={today}
          title={detail.title}
          tasks={detail.pick ? detail.pick(model) ?? [] : tasks.filter((task) => detail.ids.has(task.id))}
          onClose={() => setDetail(null)}
          onOpenTask={context.openTask}
          restoreFocusRef={detail.opener}
        />
      )}
    </HomeProvider>
  );
}
