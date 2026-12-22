import { addDays, diffDays, fmtISO, startOfWeek } from '../../scheduling/dates/index.js';
import { dueCounts, focusTasks } from '../dashboard/homeFocus.js';
import { personRows, sortByDue } from '../dashboard/horizon.js';

const TASK_LIMIT = 5;
const PERSON_LIMIT = 5;

/** Son gösterildiği gün; yalnızca bir tarih saklanır, görev ya da kişi verisi değil. */
export const DAILY_BRIEF_STORAGE_KEY = 'mergen_rota_brief_day_v1';

function dayKey(mode) {
  return mode === 'actual' ? `${DAILY_BRIEF_STORAGE_KEY}_actual` : DAILY_BRIEF_STORAGE_KEY;
}

export function dailyBriefDue(todayKey, storage, mode) {
  try { return (storage ?? globalThis.localStorage).getItem(dayKey(mode)) !== todayKey; } catch { return false; }
}

export function markDailyBriefShown(todayKey, storage, mode) {
  try { (storage ?? globalThis.localStorage).setItem(dayKey(mode), todayKey); } catch { /* depolama kapalı olabilir */ }
}

/**
 * Günün özeti: yalnızca bugün bakılması gereken işler.
 *
 * Yeni veri istemez; ekranda zaten bulunan yetkili görevlerden ve karar bekleyen
 * talep sayısından türer. Söyleyecek bir şey yoksa `null` döner ve özet açılmaz.
 */
export function buildDailyBrief({ tasks, people, currentUserId, teamIds, manager, pendingDecisions = 0, today }) {
  const own = focusTasks(tasks, 'mine', { currentUserId }).filter((task) => task.status !== 'done');
  const counts = dueCounts(own, today);
  const first = sortByDue(own.filter((task) => task.targetFinish && diffDays(task.targetFinish, today) <= 0)).slice(0, pendingDecisions > 0 ? TASK_LIMIT - 1 : TASK_LIMIT);

  const rows = manager
    ? personRows(tasks, people, today, teamIds).filter((row) => row.id !== String(currentUserId))
      // Bu hafta teslimi ya da gecikeni olmayan kişi listeyi uzatmaz.
      .map((row) => {
        const due = dueCounts(row.tasks, today);
        return { ...row, dueThisWeek: due.today + due.week };
      })
      .filter((row) => row.overdue || row.dueThisWeek)
      .sort((left, right) => right.overdue - left.overdue || right.dueThisWeek - left.dueThisWeek)
    : [];
  const teamOverdue = rows.filter((row) => row.overdue > 0);

  if (!first.length && !pendingDecisions && !teamOverdue.length) return null;

  const monday = startOfWeek(today);
  return {
    counts,
    today,
    first,
    pendingDecisions,
    team: rows.slice(0, PERSON_LIMIT),
    teamOverdueCount: teamOverdue.length,
    week: manager ? null : Array.from({ length: 7 }, (_, index) => {
      const day = addDays(monday, index);
      const key = fmtISO(day);
      return { key, day, today: diffDays(day, today) === 0, count: own.filter((task) => String(task.targetFinish || '').slice(0, 10) === key).length };
    })
  };
}

/** Günü tek cümlede anlatır. */
export function dailyBriefSentence({ counts, pendingDecisions, teamOverdueCount }) {
  const parts = [
    counts.overdue ? `${counts.overdue} işiniz gecikti` : null,
    counts.today ? `bugün ${counts.today} teslim var` : null,
    !counts.overdue && !counts.today && teamOverdueCount ? `ekibinizde ${teamOverdueCount} kişinin geciken işi var` : null,
    pendingDecisions ? `${pendingDecisions} talep kararınızı bekliyor` : null
  ].filter(Boolean);
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} ve ${parts.at(-1)}` : parts[0];
}
