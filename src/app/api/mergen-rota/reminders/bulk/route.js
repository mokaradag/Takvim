import { extractActualId } from '../../../../../domain/identity/actualId.js';
import { reminderFailureMessage } from '../../../../../domain/reminders/reminderRunOutcome.js';
import { MAX_MANUAL_REMINDER_TASKS } from '../../../../../domain/reminders/reminderPolicy.js';
import { loadAuthorizationContext } from '../../../../../server/authorization/loadAuthorizationContext.js';
import { getSqlPool } from '../../../../../server/db/pool.js';
import { safeErrorResponse, ServerPersistenceError } from '../../../../../server/errors.js';
import { readBoundedJsonBody } from '../../../../../server/http/boundedJsonBody.js';
import { assertBrowserMutationIntent } from '../../../../../server/identity/sameOriginRequest.js';
import { withRouteObservability } from '../../../../../server/observability/observeOperation.js';
import { boundedExecutor, probeDeadline, raceWithSignal } from '../../../../../server/observability/boundedExecution.js';
import { sendSelectedReminders } from '../../../../../server/reminders/consolidatedReminderService.js';
import { CONSOLIDATED_RUN_LIMITS } from '../../../../../server/reminders/consolidatedReminderStore.js';
import { loadReminderSettings } from '../../../../../server/reminders/reminderStore.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function loadBulkReminderRequest(request, signal) {
  const pool = await getSqlPool();
  const actor = await loadAuthorizationContext(boundedExecutor(pool, signal));
  const body = await readBoundedJsonBody(request, {
    maxBytes: 8192,
    signal,
    sizeMessage: 'Görev seçimi boyut sınırını aşıyor.',
    invalidMessage: 'Geçerli bir görev seçimi gönderin.'
  });
  if (!Array.isArray(body?.taskIds) || body.taskIds.length < 1 || body.taskIds.length > MAX_MANUAL_REMINDER_TASKS ||
    body.confirmDelivery !== true || Object.keys(body).some((key) => !['taskIds', 'confirmDelivery'].includes(key))) {
    throw new ServerPersistenceError('MUTATION_FAILED', `En fazla ${MAX_MANUAL_REMINDER_TASKS} görev seçin ve gönderimi onaylayın.`, { status: 400 });
  }
  const ids = body.taskIds.map((id) => typeof id === 'string' ? extractActualId(id) : null);
  if (ids.includes(null)) throw new ServerPersistenceError('MUTATION_FAILED', 'Seçimde geçersiz görev kimliği var.', { status: 400 });
  return { pool, actor, ids: [...new Set(ids)].sort() };
}

async function handleBulkReminders(request) {
  const budget = probeDeadline(CONSOLIDATED_RUN_LIMITS.runMs);
  try {
    assertBrowserMutationIntent(request, { json: true });
    const { signal } = budget;
    const { pool, actor, ids } = await raceWithSignal(() => loadBulkReminderRequest(request, signal), signal);
    return bulkResponse(await sendSelectedReminders(pool, actor, ids, { signal }));
  } catch (error) {
    if (budget.signal.aborted) return bulkResponse({ ok: false, reason: 'REMINDER_RUN_TIMEOUT' });
    throw error;
  } finally {
    budget.close();
  }
}

function bulkResponse(result) {
  const status = result.ok ? 200 : result.reason === 'MANUAL_REMINDER_RATE_LIMITED' ? 429
    : ['NO_RECIPIENTS', 'BULK_RECIPIENT_LIMIT', 'REMINDER_RUN_LIMIT', 'TASK_CLOSED'].includes(result.reason) ? 422
      : ['SETTINGS_CHANGED', 'TASK_CHANGED', 'TASK_ACCESS_CHANGED', 'RECIPIENT_CHANGED', 'ALREADY_SENT'].includes(result.reason) ? 409 : 503;
  return Response.json({
    ...result, ...(!result.ok ? { error: { code: result.reason, message: reminderFailureMessage(result.reason) } } : {})
  }, { status, headers: {
    'cache-control': 'no-store',
    ...(status === 429 && result.retryAfterSeconds ? { 'retry-after': String(result.retryAfterSeconds) } : {})
  } });
}

async function handleBulkReminderAvailability() {
  const pool = await getSqlPool();
  await loadAuthorizationContext(pool);
  const { consolidationReady } = await loadReminderSettings(pool);
  return Response.json({ consolidationReady: Boolean(consolidationReady) }, { headers: { 'cache-control': 'no-store' } });
}

export const GET = withRouteObservability('api.reminders.bulk.availability', () => handleBulkReminderAvailability().catch(safeErrorResponse));
export const POST = withRouteObservability('api.reminders.bulk', (request) => handleBulkReminders(request).catch(safeErrorResponse));
