'use client';
import { TaskListHost } from '../dashboard/TaskListHost.jsx';
import { HomeProvider, useHome } from '../dashboard/widgets/parts.jsx';

/** Karar Destek bölümlerinin ortak bağlamı: sayfanın verisi ve bir sayının arkasındaki görev listesi. */
export function DecisionHost({ data, children }) {
  return (
    <TaskListHost today={data.today} tasks={data.workspaceTasks} model={data} onOpenTask={data.openTask}>
      <WithData data={data}>{children}</WithData>
    </TaskListHost>
  );
}

function WithData({ data, children }) {
  const host = useHome();
  return <HomeProvider value={{ ...data, ...host }}>{children}</HomeProvider>;
}
