import 'server-only';
import { recentTaskCutoff } from '../../../../domain/calendar/businessDate.js';
import { isCompleteTaskView } from './rotaScope.js';
import { flowOutlook, reasonText, RISK_DAYS } from '../../../../scheduling/flow/outlook.js';
import { flowPressure } from '../../../../scheduling/flow/pressure.js';
import { invalidArguments } from '../toolErrors.js';
import { buildCardPopulation } from './cardPopulation.js';
import { readCalendar } from './rotaToolStore.js';
import { DATE_PROPERTY, dataText, ID_PROPERTY, LIMIT_PROPERTY, PERSON_SICIL_PROPERTY, projectRef, searchedScope, workingCalendar } from './rotaToolSupport.js';
import { orderRows } from './rowOrder.js';
import { loadFilteredFacts } from './taskTools.js';
import { addDays, daysBetween, normalizeTaskFilters, TEAM_LEVELS } from './taskFacts.js';

/* ── rota_work_forecast ───────────────────────────────────── */

const DEFAULT_WEEKS = 8;
const MAX_WEEKS = 12;
/** İş günü sayımının geriye ve ileriye okuduğu takvim aralığı; Karar Destek sayfasındaki sayaçla aynıdır. */
const CALENDAR_REACH = 800;

/** Hesaba uygun geçmişin durumu; gerekçesi Karar Destek sayfasındaki cümledir. */
const READINESS = Object.freeze({ ready: 'Yeterli geçmiş var', limited: 'Sınırlı güven', insufficient: 'Yetersiz geçmiş' });

/** Teslim satırlarının istekten kurulabilen sırası; verilmezse en olası gecikme başta kalır. */
const RISK_ORDERS = Object.freeze({ 'task.lateProbability': ({ risk }) => risk.probability * 100 });

const oneDecimal = (value) => Math.round(value * 10) / 10;

const workForecast = {
  name: 'rota_work_forecast',
  version: 1,
  topic: 'forecast',
  evidenceKind: 'forecast',
  rowOrders: Object.keys(RISK_ORDERS),
  authorization: 'Yalnızca görünür görevler; ekip kapsamı yönetim kapsamı ister. Sorumlu kimliği dönmez; kısmi projede proje bütününü temsil etmez.',
  description: 'Geçmiş akıştan ÖNGÖRÜ: açık iş sayısının önümüzdeki haftalarda nereye varacağı (ortanca ve %80 aralık), haftada gelen ve biten iş, 14 gün içindeki teslimlerin gecikme olasılığı ve kaçının gecikebileceği. "İşler birikecek mi", "yetişir miyiz", "hangi teslim gecikebilir", "tempo yeterli mi" gibi geleceğe dönük sorularda kullanın. Hesap Karar Destek sayfasıyla ortaktır; geçmiş yetersizse öngörü dönmez. Kesin tarih ya da neden söylemez.',
  parameters: {
    type: 'object',
    additionalProperties: false,
    properties: {
      projectId: ID_PROPERTY('Yalnızca bu proje.'),
      personSicil: PERSON_SICIL_PROPERTY,
      assignee: { type: 'string', enum: ['me', 'team'], description: 'me = kendi görevleriniz; team = yönetim kapsamınızdaki çalışanlar (yalnızca yöneticiler).' },
      teamLevel: { type: 'string', enum: Object.keys(TEAM_LEVELS), description: 'Yalnızca assignee team ile: unit = birim, department = müdürlük/bölüm, directorate = direktörlük.' },
      dateTo: DATE_PROPERTY(`Öngörünün son günü (verilmezse ${DEFAULT_WEEKS} hafta sonrası, en çok ${MAX_WEEKS} hafta).`),
      limit: LIMIT_PROPERTY(10, 10)
    }
  },
  async handler(args, call) {
    const { limit = 10, dateTo = null, ...selectors } = args;
    if (selectors.assignee && selectors.personSicil != null) throw invalidArguments(['$.personSicil:conflict']);
    const days = dateTo ? daysBetween(call.today, dateTo) : DEFAULT_WEEKS * 7;
    if (days < 1 || days > MAX_WEEKS * 7) throw invalidArguments(['$.dateTo:range']);
    const horizon = Math.ceil(days / 7);
    const filters = normalizeTaskFilters(selectors);
    const { scope } = await call.authorization();
    const { facts, projects, assignees } = await loadFilteredFacts(call, scope, filters, { withAssignees: true, completedSince: recentTaskCutoff(new Date(call.today)) });
    const calendar = workingCalendar(await call.sql((executor) => readCalendar(executor, scope, {
      projectId: filters.projectId ?? null, from: addDays(call.today, -CALENDAR_REACH), to: addDays(call.today, CALENDAR_REACH)
    })));
    const used = new Set(facts.map((fact) => fact.projectId));
    const outlook = flowOutlook({
      tasks: facts.map((fact) => ({ ...fact, recurrence: fact.recurrenceRule })), today: call.today, calendar, horizon,
      partial: [...projects.values()].filter((project) => used.has(project.projectId) && !isCompleteTaskView(project)).length
    });
    const { open, forecast, soon, readiness } = outlook;
    const pace = flowPressure(outlook.flow);
    const end = forecast?.at(-1).open;
    const due = outlook.risks.filter(({ item }) => item.due < RISK_DAYS);
    const measured = due.filter(({ risk }) => risk);
    const ordering = orderRows(measured, { order: call.rowOrder, values: RISK_ORDERS });
    const head = ordering.rows.slice(0, limit);
    const page = head.map(({ item, risk }) => ({
      taskId: item.task.id, title: dataText(item.task.title, 160), project: projectRef(projects.get(item.task.projectId), item.task.projectId),
      targetFinish: item.task.targetFinish, lateProbabilityPercent: risk.probability * 100
    }));
    const complete = page.length === measured.length;
    return {
      cardPopulation: (optionalSql, cardScope) => buildCardPopulation(optionalSql, cardScope, { projects, assignees, today: call.today, sets: [
        ['data.openNow', open.map(({ task }) => task)], ['data.dueNext14Days', due.map(({ item }) => item.task)]
      ] }),
      ...(ordering.order ? { rowOrder: ordering.order, ...ordering.boundary(head, 'atRisk') } : complete ? {} : { rankingBoundary: {
        collection: 'atRisk', metric: 'task.lateProbability', order: 'desc', returnedCount: page.length, nextValue: measured[page.length].risk.probability * 100
      } }),
      data: {
        filters: {
          ...(filters.assignee !== 'any' ? { assignee: filters.assignee } : {}), ...(filters.teamLevel ? { teamLevel: filters.teamLevel } : {}),
          ...(filters.projectId ? { projectId: filters.projectId, project: filters.project } : {}),
          ...(filters.personSicil != null ? { personSicil: filters.personSicil, person: filters.person } : {}), ...(dateTo ? { dateTo } : {})
        },
        partialAccess: readiness.reasons.some(({ id }) => id === 'partial'),
        missingDeadlines: outlook.quality.withoutDue > 0,
        horizonWeeks: horizon,
        horizonEnd: addDays(call.today, horizon * 7),
        readiness: readiness.reasons[0]?.id ?? 'ready',
        openNow: open.length,
        // Bilinmeyen öngörü `null`dır; sıfır yazılmaz.
        forecastOpen: end ? Math.round(end[2]) : null, forecastOpenLow: end ? Math.round(end[0]) : null, forecastOpenHigh: end ? Math.round(end[4]) : null,
        incomingPerWeek: pace.state === 'unknown' ? null : oneDecimal(pace.incoming), completedPerWeek: pace.state === 'unknown' ? null : oneDecimal(pace.done),
        dueNext14Days: soon.total,
        measuredDeliveries: measured.length,
        expectedLateLow: measured.length ? soon.low : null, expectedLateHigh: measured.length ? soon.high : null,
        atRisk: page,
        notes: [
          ...readiness.reasons.map(reasonText),
          ...(days !== horizon * 7 ? [`İstenen ${dateTo} günü yerine haftanın sonu olan ${addDays(call.today, horizon * 7)} için öngörü verildi.`] : []),
          ...(outlook.quality.withoutDue ? ['Termini belirtilmeyen açık işler risk hesabına girmez.'] : []),
          'Öngörü geçmiş akışın süreceğini varsayar; söz ya da plan değildir. Aralık, gerçekleşenin yaklaşık on durumdan sekizinde içinde kaldığı sınırlardır.',
          'Gecikme olasılığı, terminine aynı süre kala hâlâ açık olan benzer geçmiş işlerin gecikme payına genel oranın dört gözlem ağırlığıyla eklenmesinden hesaplanır.',
          'Kilometre taşları ve günü gelmemiş tekrarlar açık iş sayısına girmez.',
          ...(filters.assignee === 'team' ? ['Ekip sayısı yönettiğiniz çalışanların işleridir; yalnızca size ait işler girmez.'] : []),
          ...(due.length > measured.length ? [`${due.length - measured.length} teslim için karşılaştırılacak geçmiş iş yok; bu teslimlerin olasılığı bilinmiyor.`] : [])
        ]
      },
      scope: searchedScope(scope, filters.projectId),
      complete,
      truncated: !complete,
      returnedCount: page.length,
      totalCount: facts.length,
      nextCursor: null,
      evidence: {
        label: `Akış öngörüsü · ${horizon} hafta`,
        entity: filters.projectId ? { type: 'project', id: filters.projectId, name: filters.project } : null,
        highlights: [
          `Açık iş: ${open.length}`,
          ...(end ? [`${horizon} hafta sonra: ${Math.round(end[0])}–${Math.round(end[4])}`] : [READINESS[readiness.state]]),
          ...(measured.length ? [`Gecikebilecek teslim: ${soon.low === soon.high ? soon.low : `${soon.low}–${soon.high}`}`] : [])
        ]
      }
    };
  }
};

export const FORECAST_TOOLS = Object.freeze([workForecast]);
