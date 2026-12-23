'use client';
import { useWorkspace } from '../../state/hooks';
import { GanttBoard } from './GanttBoard.jsx';

/** Gantt sayfası. Proje değişince görünüm durumu sıfırlanır; aynı projede veri yenilenince korunur. */
export function WorkspaceGanttView(props) {
  const { selectedProjectId } = useWorkspace();
  return <GanttBoard key={selectedProjectId || 'portfoy'} {...props} />;
}
