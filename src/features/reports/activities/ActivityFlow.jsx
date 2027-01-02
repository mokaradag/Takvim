import { Avatar } from '../../../components/ui.jsx';
import { ActivityChanges } from './ActivityChanges.jsx';
import { ACTIVITY_KINDS, activityTime, groupByDay } from './activityModel.js';
import { ActivityTaskName } from './ActivityTaskName.jsx';

/** Akış: hareketler güne göre; kim, neyi, ne zaman değiştirdi. */
export function ActivityFlow({ items, todayKey, onOpenHistory }) {
  return groupByDay(items, todayKey).map((day) => (
    <section key={day.key} className="activity-day" aria-labelledby={`activity-day-${day.key}`}>
      <h3 id={`activity-day-${day.key}`}>{day.title}</h3>
      <ol>
        {day.items.map((item) => (
          <li key={item.id} className="activity-row" data-tour="hareket.satir">
            <time dateTime={item.occurredAt}>{activityTime(item.occurredAt)}</time>
            <Avatar name={item.actorName} employeeNo={item.actorId} />
            <div>
              <p>
                <b>{item.actorName}</b> <ActivityTaskName item={item} onOpen={onOpenHistory} /> görevini <span className={`activity-kind is-${item.kind}`}>{ACTIVITY_KINDS[item.kind].verb}</span>
              </p>
              <ActivityChanges item={item} />
            </div>
            <span className="activity-project" title={item.projectName}>{item.projectCode ? `${item.projectCode} · ${item.projectName}` : item.projectName}</span>
          </li>
        ))}
      </ol>
    </section>
  ));
}
