/** Görev adı görevin geçmişini açar; silinmiş görevin açılacak kaydı kalmaz. */
export function ActivityTaskName({ item, onOpen }) {
  if (!item.taskAvailable) return <span className="activity-task is-deleted">{item.taskTitle} <span className="muted">(silinmiş)</span></span>;
  return (
    <button type="button" className="activity-task" data-tour="hareket.gorev" aria-haspopup="dialog" onClick={(event) => onOpen(item, event.currentTarget)}>
      {item.taskTitle}
    </button>
  );
}
