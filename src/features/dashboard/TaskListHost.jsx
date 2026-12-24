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
  const context = useMemo(() => ({
    today, openDetail,
    openTask: async (task) => {
      const result = await onOpenTask(task);
      if (result?.ok !== false) setDetail((current) => current === detail ? null : current);
      return result;
    }
  }), [today, openDetail, onOpenTask, detail]);
  return (
    <HomeProvider value={context}>
      {children}
      {detail && (
        <KpiTaskModal key={detail.title}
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
