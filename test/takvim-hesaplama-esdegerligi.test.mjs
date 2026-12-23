import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CalendarScanBudgetExceededError, addWorkingDays, diffWorkingDays, isWorkingDay, meterCalendarScans
} from '../src/scheduling/calendars/index.js';
import { buildPortfolioSchedule } from '../src/state/selectors/scheduleSelectors.js';
import { planCurve } from '../src/features/dashboard/homeMetrics.js';

const indexed = (work) => meterCalendarScans({ weeklyArithmetic: true, remainingDays: 100 }, work);

test('tatil dizini kurulmadan önce kalan iş bütçesi korunur', () => {
  const meter = { remainingDays: 2, weeklyArithmetic: true };
  const calendar = { workingDays: [1, 2, 3, 4, 5], holidays: [{}, {}, {}] };
  assert.throws(() => meterCalendarScans(meter, () => isWorkingDay('2026-01-02', calendar)), CalendarScanBudgetExceededError);
  assert.equal(meter.remainingDays, 1);
  assert.equal(meter.indexes.size, 0);
});

test('iki yönde uzun aralıklar ve boş takvim günlük taramayla aynı sonucu verir', () => {
  const calendar = { workingDays: [0, 1, 2, 3, 4, 5, 6], holidays: [] };
  for (const [a, b] of [['2500-01-01', '2000-01-01'], ['2000-01-01', '2500-01-01']]) {
    assert.equal(indexed(() => diffWorkingDays(a, b, calendar)), diffWorkingDays(a, b, calendar));
  }
  for (const work of [
    () => isWorkingDay('2026-01-01', null),
    () => addWorkingDays('2025-12-31', 1, null),
    () => diffWorkingDays('2026-01-05', '2025-12-31', null)
  ]) assert.deepEqual(indexed(work), work());
});

test('eksik geçmiş yalnız ilgili projenin kritik yolunu durdurur', () => {
  const projects = [{ id: 'a' }, { id: 'b' }];
  const schedule = buildPortfolioSchedule({ projects, unloadedTasks: { projects: [{ projectId: 'a', count: 1 }] } });
  assert.equal(schedule.projects.a.error.code, 'HISTORY_REQUIRED');
  assert.ok(!schedule.projects.b.error);
  assert.ok(!buildPortfolioSchedule({ projects }).projects.a.error);
});

test('plan eğrisi gelecekteki planı gösterir ve plansız bitişleri gerçekleşmeye eklemez', () => {
  const today = new Date(2026, 9, 15);
  for (const plannedFinish of ['2026-10-15', '2026-11-05']) {
    const curve = planCurve([{ plannedFinish }, { plannedFinish }, { status: 'done', actualFinish: '2026-10-14' }], today);
    const point = curve.points.find(({ offset }) => offset === curve.todayOffset);
    assert.equal(point.actual, 0);
    assert.equal(point.planned, plannedFinish === '2026-10-15' ? 2 : 0);
    assert.equal(curve.points.at(-1).planned, 2);
  }
});

test('uzak veya bozuk termin planı Gantt ekseninden çıkarmaz', async () => {
  const { calculateTaskDateRange } = await import('../src/scheduling/metrics/index.js');
  const planned = { plannedStart: '2026-12-10', plannedFinish: '2026-12-21' };
  const range = calculateTaskDateRange([{ targetFinish: 'bozuk' }, { targetFinish: '2006-12-21' }, planned]);
  assert.equal(range.truncated, true);
  assert.equal(range.start.getFullYear(), 2026);
  assert.ok(range.end >= new Date(2026, 11, 21));
  assert.ok(calculateTaskDateRange([planned, { targetFinish: '2027-01-05' }]).end >= new Date(2027, 0, 5));
});
