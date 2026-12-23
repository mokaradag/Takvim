import { reminderFailureMessage } from '../../../../../domain/reminders/reminderRunOutcome.js';
import { describeReminderSchedule } from '../../../../../domain/reminders/reminderPolicy.js';
import { REMINDER_PLACEHOLDERS } from '../../../../../domain/reminders/reminderTemplate.js';
import { loadAuthorizationContext } from '../../../../../server/authorization/loadAuthorizationContext.js';
import { getSqlPool } from '../../../../../server/db/pool.js';
import { safeErrorResponse, ServerPersistenceError } from '../../../../../server/errors.js';
import { assertBrowserMutationIntent } from '../../../../../server/identity/sameOriginRequest.js';
import { withRouteObservability } from '../../../../../server/observability/observeOperation.js';
import { boundedExecutor, probeDeadline, raceWithSignal } from '../../../../../server/observability/boundedExecution.js';
import { assertReminderAdmin } from '../../../../../server/reminders/reminderAccess.js';
import { readBoundedJsonBody } from '../../../../../server/http/boundedJsonBody.js';
import { outlookApplicationLink } from '../../../../../server/outlook/outlookConfig.js';
import { probeSmtp } from '../../../../../server/observability/healthProbes.js';
import { INTEGRATIONS, history as integrationHistory } from '../../../../../server/observability/integrationsService.js';
import { sendReminderSelfTest, simulateReminderRun } from '../../../../../server/reminders/consolidatedReminderService.js';
import { CONSOLIDATED_RUN_LIMITS, loadReminderOperations } from '../../../../../server/reminders/consolidatedReminderStore.js';
import { runAutomaticReminders } from '../../../../../server/reminders/reminderService.js';
import { isSmtpConfigured, smtpConfigurationProblem } from '../../../../../server/mail/smtpConfig.js';
import {
  confirmedReminderSettingsVersion,
  loadReminderHistory,
  loadReminderSettings,
  saveReminderSettings
} from '../../../../../server/reminders/reminderStore.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const revalidate = 0;

/**
 * Hatırlatma yapılandırması — YALNIZCA sistem yöneticisi.
 *
 * Yetki gezinme öğesini gizlemekle sağlanmaz: bu uç, oturumdan türetilen
 * yetkiyi her istekte yeniden denetler. SMTP kullanıcı adı/parolası hiçbir
 * yanıtta yer almaz; yalnızca "yapılandırıldı mı" bilgisi döner.
 */
function reminderOperationalSettings(settings) {
  const { automaticEnabled, overdueEnabled, rowVersion } = settings;
  return { automaticEnabled, overdueEnabled, rowVersion: rowVersion ?? null };
}

function settingsResponse(settings) {
  return {
    settings: {
      automaticEnabled: settings.automaticEnabled,
      windowValue: settings.windowValue,
      windowUnit: settings.windowUnit,
      frequencyValue: settings.frequencyValue,
      frequencyUnit: settings.frequencyUnit,
      overdueEnabled: settings.overdueEnabled,
      overdueFrequencyDays: settings.overdueFrequencyDays,
      consolidatedSubject: settings.consolidatedSubject,
      consolidatedBody: settings.consolidatedBody,
      subject: settings.subject,
      body: settings.body,
      updatedAt: settings.updatedAt,
      updatedBySicil: settings.updatedBySicil,
      // Satır sürümü düzenleyiciye kadar taşınır ve kaydederken geri gelir:
      // iki yöneticinin aynı şablonu ayrı ayrı kaydetmesi sessiz kayıp üretmez.
      rowVersion: settings.rowVersion ?? null
    },
    policies: reminderOperationalSettings(settings),
    summary: describeReminderSchedule(settings),
    placeholders: REMINDER_PLACEHOLDERS,
    smtpConfigured: isSmtpConfigured(),
    schemaReady: settings.schemaReady !== false,
    consolidationReady: Boolean(settings.consolidationReady),
    deliveryLinksConfigured: Boolean(outlookApplicationLink())
  };
}

async function handleLoadReminderSettings(request) {
  try {
    const pool = await getSqlPool();
    const actor = await loadAuthorizationContext(pool);
    assertReminderAdmin(actor);
    const settings = await loadReminderSettings(pool);
    const query = new URLSearchParams(request?.url ? new URL(request.url).search : '');
    const statusOnly = query.get('durum') === '1';
    const operations = statusOnly && settings.consolidationReady ? await loadReminderOperations(pool, {
      page: query.get('sayfa'), trigger: query.get('tetikleyici'), cursor: query.get('imlec'), settings,
      filters: {
        from: query.get('ilk'), to: query.get('son'), category: query.get('kategori'), result: query.get('sonuc'),
        emails: query.get('eposta'), tasks: query.get('gorev'), recipients: query.get('alici')
      }
    }) : null;
    const history = statusOnly && !settings.consolidationReady ? await loadReminderHistory(pool, 20) : [];
    const smtp = { ...probeSmtp(), problem: smtpConfigurationProblem(), ...integrationHistory(INTEGRATIONS.SMTP) };
    const schedulerKeyConfigured = Boolean(process.env.MERGEN_ROTA_REMINDER_CRON_SECRET?.trim());
    return Response.json({
      ...(statusOnly ? { history, smtpConfigured: isSmtpConfigured(),
        schemaReady: settings.schemaReady !== false, consolidationReady: Boolean(settings.consolidationReady),
        policies: reminderOperationalSettings(settings) } : settingsResponse(settings)),
      operations, smtp, schedulerKeyConfigured
    }, {
      headers: { 'cache-control': 'no-store' }
    });
  } catch (error) {
    return safeErrorResponse(error);
  }
}

async function handleSaveReminderSettings(request) {
  try {
    assertBrowserMutationIntent(request, { json: true });
    const pool = await getSqlPool();
    const actor = await loadAuthorizationContext(pool);
    assertReminderAdmin(actor);

    const body = await readBoundedJsonBody(request, {
      maxBytes: 830000,
      sizeMessage: 'Hatırlatma yapılandırması boyut sınırını aşıyor.',
      invalidMessage: 'Geçerli bir hatırlatma yapılandırması gönderin.'
    });
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new ServerPersistenceError('MUTATION_FAILED', 'Geçerli bir yapılandırma gönderilmelidir.', { status: 400 });
    }
    const saved = await saveReminderSettings(pool, actor.sicil, body);
    return Response.json(
      { ...settingsResponse(saved), saved: true, appliedSubject: saved.subject },
      { headers: { 'cache-control': 'no-store' } }
    );
  } catch (error) {
    return safeErrorResponse(error);
  }
}

// Ölçüm sarmalayıcısı imzayı ve yanıtı DEĞİŞTİRMEZ; yalnızca süreyi, sonucu ve
// ilişkilendirme kimliğini kaydeder (bkz. server/observability).
export const GET = withRouteObservability('api.admin.reminder-settings', handleLoadReminderSettings);
export const PUT = withRouteObservability('api.admin.reminder-settings.save', handleSaveReminderSettings);


export const POST = withRouteObservability('api.admin.reminder-settings.action', async (request) => {
  const budget = probeDeadline(CONSOLIDATED_RUN_LIMITS.runMs);
  const response = (result, status = 200) => Response.json(result, { status, headers: { 'cache-control': 'no-store' } });
  try {
    assertBrowserMutationIntent(request, { json: true });
    const { pool, actor, body } = await raceWithSignal(async () => {
      const pool = await getSqlPool();
      const actor = await loadAuthorizationContext(boundedExecutor(pool, budget.signal));
      assertReminderAdmin(actor);
      const body = await readBoundedJsonBody(request, {
        maxBytes: 512,
        signal: budget.signal,
        sizeMessage: 'Hatırlatma işlemi isteği çok büyük.',
        invalidMessage: 'Geçerli bir hatırlatma işlemi gönderin.'
      });
      return { pool, actor, body };
    }, budget.signal);
    if (body?.action === 'deliver' && body.confirmDelivery === true) {
      const result = await runAutomaticReminders(pool, {
        actorSicil: actor.sicil, expectedSettingsVersion: confirmedReminderSettingsVersion(body.settingsVersion), signal: budget.signal
      });
      return response({ ...result, reminders: result }, result.ok ? 200 : result.reason === 'SETTINGS_CHANGED' ? 409 : 503);
    }
    if (body?.action === 'simulate' || body?.action === 'test-self') {
      const signal = budget.signal;
      const settings = await loadReminderSettings(boundedExecutor(pool, signal));
      const result = body.action === 'simulate'
        ? await raceWithSignal(() => simulateReminderRun(pool, settings, new Date(), signal), signal)
        : await sendReminderSelfTest(pool, actor, settings, signal);
      const status = result.ok ? 200 : result.reason === 'SELF_TEST_BLOCKED' ? 429
        : ['REMINDER_RUN_LIMIT', 'NO_RECIPIENTS', 'REMINDER_RENDER_TOO_LARGE', 'REMINDER_TEMPLATE_TOO_LARGE'].includes(result.reason)
          ? 422 : 503;
      return response(result.ok ? result : {
        ...result, error: { code: result.reason, message: reminderFailureMessage(result.reason) }
      }, status);
    }
    throw new ServerPersistenceError('MUTATION_FAILED', 'Geçerli ve gerekliyse onaylanmış bir hatırlatma işlemi gönderin.', { status: 400 });
  } catch (error) {
    if (budget.signal.aborted) {
      const code = 'REMINDER_RUN_TIMEOUT';
      return response({ error: { code, message: reminderFailureMessage(code) } }, 503);
    }
    return safeErrorResponse(error);
  } finally {
    budget.close();
  }
});
