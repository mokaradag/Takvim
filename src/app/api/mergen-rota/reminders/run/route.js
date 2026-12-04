import { reminderRunOutcome, reminderFailureMessage } from '../../../../../domain/reminders/reminderRunOutcome.js';
import { loadAuthorizationContext } from '../../../../../server/authorization/loadAuthorizationContext.js';
import { getSqlPool } from '../../../../../server/db/pool.js';
import { safeErrorResponse, ServerPersistenceError } from '../../../../../server/errors.js';
import { assertBrowserMutationIntent } from '../../../../../server/identity/sameOriginRequest.js';
import { runOutlookCalendarOutbox } from '../../../../../server/outlook/outlookCalendarService.js';
import { isOutlookCalendarEnabled, outlookApplicationLink, outlookMaxAttempts, outlookRunBudgetMs } from '../../../../../server/outlook/outlookConfig.js';
import { outlookFailureCode } from '../../../../../server/outlook/outlookFailure.js';
import { outlookFailureMessage, safeOutlookFailureCode } from '../../../../../domain/outlook/outlookFailures.js';
import { outlookWorkerStatus } from '../../../../../server/outlook/outlookWorker.js';
import { outlookQueueStatus } from '../../../../../server/outlook/outlookStore.js';
import { outlookDeadline, outlookExecutor } from '../../../../../server/outlook/outlookExecution.js';
import { hasReminderSchedulerKey } from '../../../../../server/reminders/reminderAccess.js';
import { runAutomaticReminders } from '../../../../../server/reminders/reminderService.js';
import { confirmedReminderSettingsVersion, loadReminderSettings } from '../../../../../server/reminders/reminderStore.js';
import { observeOutcome, withRouteObservability } from '../../../../../server/observability/observeOperation.js';
import { COMPONENTS } from '../../../../../domain/observability/eventModel.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const revalidate = 0;

function runErrorResponse(error) {
  if (error instanceof ServerPersistenceError) return safeErrorResponse(error);
  const code = outlookFailureCode(error);
  console.error('[reminders] tur ucu işlenemedi', { code });
  return Response.json({ error: { code, message: outlookFailureMessage(code) } }, { status: 503 });
}

function observeReminderDelivery(work) {
  return observeOutcome('background.reminders.delivery', work, { component: COMPONENTS.REMINDER });
}

/** Hatırlatma zamanlayıcısı ve yöneticinin tanı turu. */
async function handleReminderRun(request) {
  const automatic = hasReminderSchedulerKey(request);
  try {
    // Zamanlayıcı kendi anahtarıyla doğrulanır; yöneticinin çerezle başlattığı
    // tur ise tarayıcı niyetini kanıtlamalıdır.
    if (!automatic) assertBrowserMutationIntent(request);
    const runSafely = async (name, operation) => {
      try { return await operation(); }
      catch (error) {
        const reason = outlookFailureCode(error);
        console.error(`[${name}] tur işlenemedi`, { reason });
        return { ok: false, reason };
      }
    };

    // Turun tamamı — veritabanı havuzunun alınması dahil — tek parçadır.
    // Havuz alınamadığında tur hiç çalışmamıştır; bu, arka plan hata oranında
    // görünmesi gereken bir başarısızlıktır.
    const runPass = async () => {
      let pool;
      try { pool = await getSqlPool(); }
      catch (error) {
        if (automatic) await observeReminderDelivery(() => { throw error; });
        throw error;
      }
      let actorSicil = null;
      let expectedSettingsVersion;

      if (!automatic) {
        const actor = await loadAuthorizationContext(pool);
        if (!actor.isSystemAdmin) {
          throw new ServerPersistenceError('FORBIDDEN', 'Otomatik hatırlatma turu yalnızca zamanlayıcı anahtarıyla ya da sistem yöneticisiyle çalıştırılabilir.');
        }
        if (request.headers.get('x-mergen-rota-confirm-delivery') !== '1') {
          throw new ServerPersistenceError('MUTATION_FAILED', 'Gerçek gönderimi başlatmak için onay gereklidir.', { status: 400 });
        }
        const version = request.headers.get('x-mergen-rota-settings-version');
        expectedSettingsVersion = confirmedReminderSettingsVersion(version === 'null' ? null : version ?? undefined);
        if ((await loadReminderSettings(pool)).rowVersion !== expectedSettingsVersion) {
          throw new ServerPersistenceError('SETTINGS_CHANGED', reminderFailureMessage('SETTINGS_CHANGED'), { status: 409 });
        }
        actorSicil = actor.sicil;
      }

      const outlookEnabled = isOutlookCalendarEnabled();
      const runReminders = () => runSafely('reminders', () => {
        const run = () => runAutomaticReminders(pool, { actorSicil, expectedSettingsVersion });
        return automatic ? observeReminderDelivery(run) : run();
      });
      const runOutlook = () => outlookEnabled ? runSafely('outlook', () => runOutlookCalendarOutbox(pool, {
          link: outlookApplicationLink(),
          budgetMs: automatic ? outlookRunBudgetMs() : Math.min(10000, outlookRunBudgetMs())
        })) : Promise.resolve({ ok: true });
      let reminderResult, outlookResult;
      if (automatic) [reminderResult, outlookResult] = await Promise.all([runReminders(), runOutlook()]);
      else {
        reminderResult = await runReminders();
        outlookResult = reminderResult.reason === 'SETTINGS_CHANGED' ? { ok: true, skipped: true } : await runOutlook();
      }
      return {
        ok: reminderResult?.ok !== false && outlookResult?.ok !== false,
        reason: outlookResult?.ok === false ? safeOutlookFailureCode(outlookResult.reason) : reminderResult?.reason,
        reminderResult,
        outlookResult,
        outlookEnabled
      };
    };

    // `background.reminders.run` ölçümü YALNIZCA zamanlayıcı çağrısında
    // kaydedilir. Performans sorgusu yalnızca `Operation` alanına göre
    // gruplar; yöneticinin tanı turu aynı ada yazılırsa otomatik turun sayısı
    // ve hata oranı yanlış görünür. Yönetici çağrısı `api.reminders.run`
    // ölçümüyle zaten izlenir.
    const pass = automatic
      ? await observeOutcome('background.reminders.run', runPass, { component: COMPONENTS.REMINDER })
      : await runPass();
    const { reminderResult, outlookResult, outlookEnabled } = pass;
    const reminders = reminderRunOutcome(reminderResult);
    const outlook = { ...outlookResult, enabled: outlookEnabled };
    const ok = reminders.ok !== false && outlook.ok !== false;
    const reason = outlook.ok === false ? safeOutlookFailureCode(outlook.reason) : reminders.reason;
    const message = outlook.ok === false ? outlookFailureMessage(reason) : reminderFailureMessage(reason);
    return Response.json({
      ...reminders, ok, reminders, outlook,
      ...(!ok ? { error: { code: reason, message } } : {})
    }, {
      status: ok ? 200 : reason === 'SETTINGS_CHANGED' ? 409 : 503,
      headers: { 'cache-control': 'no-store' }
    });
  } catch (error) { return runErrorResponse(error); }
}

async function handleDeliveryStatus() {
  try {
    const pool = await getSqlPool();
    const actor = await loadAuthorizationContext(pool);
    if (!actor.isSystemAdmin) throw new ServerPersistenceError('FORBIDDEN', 'Gönderim durumu yalnızca sistem yöneticisine açıktır.');
    const outlook = outlookWorkerStatus();
    const execution = outlookDeadline(5000);
    try {
      outlook.queue = await outlookQueueStatus(outlookExecutor(pool, execution.signal), outlookMaxAttempts());
    } catch (error) {
      const caughtCode = outlookFailureCode(error);
      outlook.reason = execution.signal.aborted && error === execution.signal.reason ? 'DATABASE_TIMEOUT' : caughtCode;
    } finally { execution.close(); }
    return Response.json({ outlook }, { status: outlook.reason ? 503 : 200, headers: { 'cache-control': 'no-store' } });
  } catch (error) { return runErrorResponse(error); }
}

// Ölçüm sarmalayıcısı imzayı ve yanıtı DEĞİŞTİRMEZ; yalnızca süreyi, sonucu ve
// ilişkilendirme kimliğini kaydeder (bkz. server/observability).
export const POST = withRouteObservability('api.reminders.run', handleReminderRun);
export const GET = withRouteObservability('api.reminders.status', handleDeliveryStatus);
