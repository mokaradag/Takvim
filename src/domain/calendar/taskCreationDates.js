import { businessDate } from './businessDate.js';
import { addDays, fmtISO } from '../../scheduling/dates/index.js';

export const DEFAULT_TASK_FINISH_OFFSET = 0;
export const MAX_TASK_FINISH_OFFSET = 30;

export function normalizeTaskFinishOffset(value) {
  return Number.isInteger(value) && value >= 0 && value <= MAX_TASK_FINISH_OFFSET
    ? value : DEFAULT_TASK_FINISH_OFFSET;
}

export function taskCreationDates({ offset, calendar, referenceDate }) {
  if (referenceDate === undefined) throw new TypeError('referenceDate is required');
  const plannedStart = typeof referenceDate === 'string'
    ? fmtISO(referenceDate)
    : businessDate(referenceDate, calendar?.timezone);
  const finish = fmtISO(addDays(plannedStart, normalizeTaskFinishOffset(offset)));
  return { plannedStart, plannedFinish: finish, targetFinish: finish };
}
