/**
 * Bilgin'in öngörü aracı: sayılar Karar Destek sayfasındaki hesapla birebir aynıdır,
 * yetki kapsamı genişlemez, yetersiz geçmişte sayı üretilmez.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createAiStack } from './helpers/aiStack.mjs';
import { callRotaTool } from './helpers/aiToolFixtures.mjs';
import { DECISION_PROFILES, decisionSupportSeed, decisionSupportSnapshot } from './helpers/decisionSupportSeed.mjs';
import { phase4eConversation } from './helpers/phase4eScenario.mjs';
import { parsedRequest, verifyRequested } from './helpers/requestScenario.mjs';

const { evidenceNotes } = await import('../src/features/ai/assistant/assistantPresentation.js');
const { narrativeValue } = await import('../src/domain/ai/evidenceNarrative.js');
const { normalizeAnalysisContext } = await import('../src/domain/ai/analysisContext.js');
const { analysisHints, expandAnalysis, parseAnalysis, plannedReads } = await import('../src/server/ai/tools/analysisPlan.js');
const { derivedReads, requestCapabilityProblems } = await import('../src/server/ai/tools/requestPopulation.js');
const { createToolScope } = await import('../src/server/ai/tools/toolScope.js');
const { flowOutlook, reasonText } = await import('../src/scheduling/flow/outlook.js');

const planCall = (plan) => ({ type: 'tool-calls', calls: [{ name: 'rota_plan', arguments: plan }] });
const TODAY = '2026-11-18';
const NOW = new Date(`${TODAY}T09:00:00Z`);
const { lead, member, director, newcomer, projectLead } = DECISION_PROFILES;
const SEED = decisionSupportSeed(TODAY);
const { tasks: TASKS } = decisionSupportSnapshot(TODAY);
// Bilgin'in "ekip"i bütün araçlarında yöneticinin kendisini saymaz.
const teamOf = (manager) => new Set(SEED.executiveScope.filter((row) => row.ManagerSicil === manager && row.EmployeeSicil !== manager).map((row) => String(row.EmployeeSicil)));
const workOf = (ids) => TASKS.filter((task) => task.assigneeIds.some((id) => ids.has(id)));

const forecastFor = async (t, sicil, args) => {
  const stack = createAiStack(t, { sicil, seed: decisionSupportSeed(TODAY) });
  return (await callRotaTool(stack, sicil, 'rota_work_forecast', args, { now: NOW })).result;
};
// Sayfa da araç da kurumun veritabanındaki takvimini kullanır; Rota'nın yerleşik tatilleri bu kurumda yoktur.
const { WorkingDays: workingDays, Holidays: holidays } = SEED.calendars[0];
const pageOutlook = (tasks, { horizon = 8, partial = 0 } = {}) => flowOutlook({ tasks, today: TODAY, calendar: { workingDays, holidays, timezone: 'Europe/Istanbul' }, horizon, partial });
const projectsOf = (tasks) => new Set(tasks.map((task) => task.projectId));
/** Sorumlusu olduğu proje dışındaki projeler yöneticiye kısmi görünür. */
const partialFor = (sicil, tasks) => [...projectsOf(tasks)].filter((id) => SEED.projects.find((project) => project.ProjectId === id).LeadSicil !== sicil).length;

function assertSameAsPage(data, outlook) {
  const end = outlook.forecast.at(-1).open;
  const { pace } = outlook;
  assert.deepEqual(
    [data.openNow, data.forecastOpen, data.forecastOpenLow, data.forecastOpenHigh, data.incomingPerWeek, data.completedPerWeek, data.dueNext14Days, data.expectedLateLow, data.expectedLateHigh],
    [outlook.open.length, ...[end[2], end[0], end[4]].map(Math.round), ...[pace.incoming, pace.done].map((value) => Math.round(value * 10) / 10), outlook.soon.total, outlook.soon.low, outlook.soon.high]
  );
  assert.equal(data.readiness, outlook.readiness.reasons[0]?.id ?? 'ready');
  for (const reason of outlook.readiness.reasons) assert.ok(data.notes.includes(reasonText(reason)), reason.id);
}

test('ekip liderinin öngörüsü sayfadaki hesapla aynıdır ve ne kadar okunursa okunsun değişmez', async (t) => {
  const first = await forecastFor(t, lead, { assignee: 'team' });
  const again = await forecastFor(t, lead, { assignee: 'team' });
  assert.equal(first.ok, true, JSON.stringify(first));
  const work = workOf(teamOf(lead));
  assertSameAsPage(first.data, pageOutlook(work, { partial: partialFor(lead, work) }));
  assert.deepEqual(again.data, first.data);
});

test('direktörün öngörüsü bütün direktörlüğünü, istenen süre boyunca sayar', async (t) => {
  const { data } = await forecastFor(t, director, { assignee: 'team', dateTo: '2027-02-10' });
  assert.equal(data.horizonWeeks, 12);
  const work = workOf(teamOf(director));
  assertSameAsPage(data, pageOutlook(work, { horizon: 12, partial: partialFor(director, work) }));
});

test('proje ve kişi süzgeci yalnızca o işleri sayar', async (t) => {
  const project = SEED.projects.find((row) => row.LeadSicil === projectLead);
  const inProject = await forecastFor(t, projectLead, { projectId: project.ProjectId });
  assertSameAsPage(inProject.data, pageOutlook(TASKS.filter((task) => task.projectId === project.ProjectId)));
  const ofPerson = await forecastFor(t, lead, { personSicil: member });
  const work = workOf(new Set([String(member)]));
  assertSameAsPage(ofPerson.data, pageOutlook(work, { partial: partialFor(lead, work) }));
});

test('çalışan ekip öngörüsü alamaz; görmediği işler kendi öngörüsüne ve notlarına sızmaz', async (t) => {
  const team = await forecastFor(t, member, { assignee: 'team' });
  assert.deepEqual([team.ok, team.error?.code], [false, 'UNSUPPORTED_SCOPE']);
  const own = await forecastFor(t, member, {});
  const work = workOf(new Set([String(member)]));
  const partial = partialFor(member, work);
  assert.ok(partial > 0);
  assertSameAsPage(own.data, pageOutlook(work, { partial }));
  const colleague = await forecastFor(t, member, { personSicil: projectLead });
  assert.deepEqual([colleague.ok, colleague.data?.openNow], [true, 0]);
});

test('gecikebilecek teslimler kişi adı taşımaz, olasılığa göre sıralıdır ve kesildiği açıkça bildirilir', async (t) => {
  const { data, returnedCount, complete, truncated } = await forecastFor(t, lead, { assignee: 'team', limit: 5 });
  const shares = data.atRisk.map((row) => row.lateProbabilityPercent);
  assert.deepEqual([shares.length, returnedCount, complete, truncated], [5, 5, false, true]);
  assert.deepEqual(shares, [...shares].sort((left, right) => right - left));
  assert.ok(shares.every((share) => share >= 0 && share <= 100));
  assert.ok(data.measuredDeliveries > shares.length);
  for (const { DisplayName, Sicil } of SEED.people) {
    const text = JSON.stringify(data);
    assert.ok(!text.includes(DisplayName) && !text.includes(String(Sicil)), DisplayName);
  }
});

test('geçmişi olmayan kullanıcıya sıfır değil "bilinmiyor" döner', async (t) => {
  const { data } = await forecastFor(t, newcomer, { assignee: 'me' });
  assert.equal(data.openNow, 0);
  assert.equal(data.readiness, 'weeks');
  for (const field of ['forecastOpen', 'forecastOpenLow', 'forecastOpenHigh', 'incomingPerWeek', 'completedPerWeek', 'expectedLateLow', 'expectedLateHigh']) assert.equal(data[field], null, field);
});

test('geçersiz süre ve çelişen kapsam reddedilir', async (t) => {
  for (const args of [{ dateTo: TODAY }, { dateTo: '2026-11-01' }, { dateTo: '2027-02-11' }, { assignee: 'me', personSicil: member }, { teamLevel: 'unit' }, { limit: 11 }, { horizon: 8 }]) {
    const result = await forecastFor(t, lead, args);
    assert.equal(result.ok, false, JSON.stringify(args));
    assert.equal(result.error.code, 'INVALID_ARGUMENTS', JSON.stringify(args));
  }
});

const answerTo = async (t, sicil, analysis, language) => {
  const { ask } = phase4eConversation(t, { sicil, seed: decisionSupportSeed(TODAY), now: NOW });
  const result = await ask({ text: 'Bu hızla giderse bekleyen iş iki ayda nereye varır?', plan: { intent: 'rota', language, analysis } });
  return { answer: result.answer.content, data: result.evidence.find((entry) => entry.data?.atRisk)?.data };
};

test('yanıt aralığı söz gibi değil olasılık olarak söyler ve kesilen listeyi ölçüsüyle adlandırır', async (t) => {
  const { data } = await forecastFor(t, lead, { assignee: 'team' });
  const { answer } = await answerTo(t, lead, { scope: 'team', focus: ['forecast'] }, 'tr');
  assert.ok(answer.includes(`Bugün ekibinizde **${data.openNow}** açık iş var; geçmişteki akış sürerse **8** hafta sonra açık iş sayısı büyük olasılıkla **${data.forecastOpenLow}** ile **${data.forecastOpenHigh}** arasında olur, orta tahmin **${data.forecastOpen}**. Yalnızca size ait işler bu sayılara girmez. Kilometre taşları bu sayılara girmez.`), answer);
  assert.ok(answer.includes(`Toplam ${data.measuredDeliveries} görevden, gecikme olasılığı en yüksek olandan başlayarak ilk 5 tanesi aşağıda.`), answer);
  assert.ok(data.atRisk.slice(0, 5).every((row) => answer.includes(`%${row.lateProbabilityPercent.toLocaleString('tr-TR', { maximumFractionDigits: 2 })}`)));
  assert.ok(answer.includes('yalnızca bugünkü gidişi anlatır. Kişi sayısı, tempo ya da iş miktarı değişirse ne olacağını Karar Destek sayfasındaki Senaryolar bölümünde'), 'koşullu bir sorunun yanıtı sanılmaz');
});

test('İngilizce yanıtın öngörü cümlelerinde Türkçe metin kalmaz', async (t) => {
  const { answer, data } = await answerTo(t, lead, { scope: 'team', focus: ['forecast'], dateFrom: TODAY, dateTo: '2027-02-28' }, 'en');
  assert.equal(data.horizonWeeks, 12);
  assert.ok([data.openNow, data.forecastOpenLow, data.forecastOpenHigh].every(Number.isSafeInteger));
  assert.ok(answer.includes(`Your team has **${data.openNow}** open tasks today; if past flow continues, there will probably be between **${data.forecastOpenLow}** and **${data.forecastOpenHigh}** open tasks in **12** weeks`), answer);
  assert.ok(answer.includes('Confidence in this forecast is **limited; '));
  const prose = answer.split('\n').filter((line) => !line.startsWith('|')).join('\n').split('Karar Destek').join('');
  assert.ok(Array.from(prose).every((character) => !'çğıöşüÇĞİÖŞÜ'.includes(character)));
});

test('geçmiş yetersizken yanıt nedenini söyler, sayı uydurmaz', async (t) => {
  const { answer } = await answerTo(t, newcomer, { scope: 'self', focus: ['forecast'] }, 'tr');
  assert.ok(answer.includes('Bugün sorumlusu olduğunuz kilometre taşları dışında açık iş yok; öngörü için geçmiş **yetersiz; kayıtlar 12 haftadan kısa**.'), answer);
  assert.ok(!answer.includes('orta tahmin') && !answer.includes('büyük olasılıkla'));
});

test('proje ile kişi birlikte seçilince kesişim ve istenen kısmi hafta korunur', async (t) => {
  const work = workOf(new Set([String(member)]));
  const projectId = work[0].projectId;
  const selected = work.filter((task) => task.projectId === projectId);
  const { data } = await forecastFor(t, lead, { projectId, personSicil: member, dateTo: '2026-11-20' });
  assert.equal(data.horizonEnd, '2026-11-25');
  assert.equal(data.filters.dateTo, '2026-11-20');
  assertSameAsPage(data, pageOutlook(selected, { horizon: 1, partial: partialFor(lead, selected) }));
});

test('yalnız eksiksiz risk sıralamasının görevleri gösterim sırasıyla takip kümesine alınır', async (t) => {
  const { data } = await forecastFor(t, lead, { assignee: 'team' });
  // Yedi teslimin tümü okunur, yanıt ilk beşini gösterir: "bunlar" gösterilen beşidir.
  for (const [name, count] of [['tam liste', 2], ['ilk beşi gösterilen tam liste', 7], ['kesilmiş liste', null]]) await t.test(name, async (inner) => {
    const seed = decisionSupportSeed(TODAY);
    const complete = count != null;
    const ids = data.atRisk.slice(0, count ?? 0).map((row) => row.taskId);
    assert.equal(ids.length, count ?? 0);
    if (complete) {
      for (const task of seed.tasks) {
        if (task.Status !== 'done' && task.TargetFinish >= TODAY && !ids.includes(task.TaskId)) task.TargetFinish = '2027-01-12';
      }
    }
    const { ask } = phase4eConversation(inner, { sicil: lead, seed, now: NOW });
    const result = await ask({ text: 'Ekibimin öngörüsü nedir?', plan: { intent: 'rota', language: 'tr', analysis: { scope: 'team', focus: ['forecast'] } } });
    const row = result.evidence.find((entry) => entry.data?.atRisk);
    assert.equal(row.complete, complete);
    assert.deepEqual(result.evidence.find((entry) => entry.resultScope)?.resultScope?.taskIds, complete ? ids.slice(0, 5) : undefined);
  });
});

test('tek ölçülebilir teslimde gecikme beklenmese de kalan dokuz teslimin belirsizliği söylenir', async (t) => {
  const seed = decisionSupportSeed(TODAY);
  const visible = new Set(workOf(teamOf(lead)).map((task) => task.id));
  seed.tasks = seed.tasks.filter((task) => visible.has(task.TaskId) && !task.IsMilestone && !task.RecurrenceParentTaskId && !task.RecurrenceRule).slice(0, 50);
  seed.taskAssignees = seed.taskAssignees.filter(({ TaskId }) => seed.tasks.some((task) => task.TaskId === TaskId));
  seed.tasks.forEach((task, i) => {
    const past = i >= 10;
    const due = past ? '2026-11-11' : TODAY;
    Object.assign(task, {
      CreatedAt: i > 0 && !past ? '2022-01-03T09:00:00Z' : past ? '2026-11-09T09:00:00Z' : '2026-11-16T09:00:00Z',
      TargetFinish: due, Status: past ? 'done' : 'planned', ActualFinish: past ? due : null
    });
  });
  const { ask } = phase4eConversation(t, { sicil: lead, seed, now: NOW });
  const result = await ask({ text: 'Ekibimin öngörüsü nedir?', plan: { intent: 'rota', language: 'tr', analysis: { scope: 'team', focus: ['forecast'] } } });
  const { data } = result.evidence.find((entry) => entry.data?.atRisk);
  assert.deepEqual([data.dueNext14Days, data.measuredDeliveries, data.expectedLateHigh], [10, 1, 0]);
  assert.ok(result.answer.content.includes('ölçülebilen **1** işte gecikme beklenmiyor. Kalan teslimler için gecikme tahmini yok.'), result.answer.content);
});

/* ── Seçilen ölçüler ve istenen dönem ────────────────────────── */

const PATHS = { 'forecast.now': 'openNow', 'forecast.open': 'forecastOpen', 'forecast.low': 'forecastOpenLow', 'forecast.high': 'forecastOpenHigh', 'forecast.incoming': 'incomingPerWeek',
  'forecast.completed': 'completedPerWeek', 'forecast.weeks': 'horizonWeeks', 'forecast.readiness': 'readiness', 'forecast.due14': 'dueNext14Days', 'forecast.measured': 'measuredDeliveries',
  'forecast.lateLow': 'expectedLateLow', 'forecast.lateHigh': 'expectedLateHigh' };

/** Yalnız seçilen ölçülerin sunucu cümlesi. */
async function sentencesFor(t, sicil, args) {
  const stack = createAiStack(t, { sicil, seed: decisionSupportSeed(TODAY) });
  const { ledger, result } = await callRotaTool(stack, sicil, 'rota_work_forecast', args, { now: NOW });
  assert.equal(result.ok, true);
  const { projectId, personSicil, ...filters } = args;
  const entities = [...(projectId ? [{ type: 'project', id: projectId }] : []), ...(personSicil ? [{ type: 'person', id: String(personSicil) }] : [])];
  return { data: result.data, say: (metrics, locale = 'tr') => {
    const verdict = verifyRequested(ledger, metrics.map((metric) => `data.${PATHS[metric]}`), { operation: 'value', metrics, population: { tool: 'rota_work_forecast' }, filters, ...(entities.length ? { entities } : {}) }, { locale, today: TODAY });
    assert.equal(verdict.ok, true, JSON.stringify(verdict.issues));
    return verdict.normalized;
  } };
}

test('tek başına istenen her öngörü ölçüsü adı, değeri ve kapsamıyla yazılır', async (t) => {
  const { data, say } = await sentencesFor(t, member, { assignee: 'me' });
  for (const [metric, path] of Object.entries(PATHS)) {
    const text = say([metric]);
    assert.ok(text.includes('sorumlusu olduğunuz') || text.includes('Sorumlusu olduğunuz'), `${metric}: ${text}`);
    if (Number.isFinite(data[path]) && data[path] !== 0) assert.ok(text.includes(`**${data[path].toLocaleString('tr-TR')}**`), `${metric}: ${text}`);
    const english = say([metric], 'en');
    assert.ok(english.includes('tasks assigned to you') || english.includes('You have'), `${metric}: ${english}`);
    if (Number.isFinite(data[path]) && data[path] !== 0) assert.ok(english.includes(`**${data[path].toLocaleString('en')}**`), `${metric}: ${english}`);
  }
  const ortalama = ['forecast.incoming', 'forecast.completed'];
  assert.ok(say(ortalama).includes('Kayıtlı son haftalarda (en çok 12) ortalama haftada'), 'dört haftalık kayıtta da doğru dönem yazılır');
  assert.ok(say(ortalama, 'en').includes('Over the recorded weeks (up to the last 12)'));
});

test('aralığın ya da gecikmenin tek ucu istenince de iki dilde tam cümle kurulur', async (t) => {
  const { data, say } = await sentencesFor(t, lead, { assignee: 'team' });
  const { openNow: now, forecastOpen: middle, forecastOpenLow: low, forecastOpenHigh: high, expectedLateLow: lateLow, expectedLateHigh: lateHigh } = data;
  assert.ok([now, middle, low, high, lateLow, lateHigh].every((value) => value > 1));
  const cases = [
    [['forecast.weeks', 'forecast.open'], `Geçmişteki akış sürerse **8** hafta sonra açık iş için orta tahmin **${middle}**.`,
      `If past flow continues, the middle estimate is **${middle}** open tasks in **8** weeks.`],
    [['forecast.now', 'forecast.low'], `Bugün ekibinizde **${now}** açık iş var; geçmişteki akış sürerse 13 Ocak 2027 sonunda açık iş sayısı büyük olasılıkla en az **${low}** olur.`,
      `Your team has **${now}** open tasks today; if past flow continues, there will probably be at least **${low}** open tasks by the end of`],
    [['forecast.weeks', 'forecast.open', 'forecast.high'], `Geçmişteki akış sürerse **8** hafta sonra açık iş sayısı büyük olasılıkla en çok **${high}** olur, orta tahmin **${middle}**.`,
      `If past flow continues, there will probably be at most **${high}** open tasks in **8** weeks, with a middle estimate of **${middle}**.`],
    [['forecast.lateLow'], `Önümüzdeki 14 günün ölçülebilen teslimlerinde geciken sayısı büyük olasılıkla en az **${lateLow}** olur.`,
      `Among measured deliveries due in the next 14 days, at least **${lateLow}** will probably be late.`],
    [['forecast.lateHigh'], `Önümüzdeki 14 günün ölçülebilen teslimlerinde geciken sayısı büyük olasılıkla en çok **${lateHigh}** olur.`,
      `Among measured deliveries due in the next 14 days, at most **${lateHigh}** will probably be late.`]
  ];
  for (const [metrics, turkish, english] of cases) {
    assert.ok(say(metrics).includes(turkish), say(metrics));
    assert.ok(say(metrics, 'en').includes(english), say(metrics, 'en'));
  }
});

test('yüklemi olmayan kapsam satırı kapsamı ad olarak yazar', async (t) => {
  const project = SEED.projects.find((row) => row.LeadSicil === projectLead);
  const person = SEED.people.find((row) => row.Sicil === member).DisplayName;
  for (const [sicil, args, turkish, english] of [
    [member, { assignee: 'me' }, 'sorumlusu olduğunuz işler', 'tasks assigned to you'],
    [lead, { assignee: 'team' }, 'ekibinizin işleri', 'your team'],
    [lead, { assignee: 'team', teamLevel: 'unit' }, 'biriminizin işleri', 'your unit'],
    [projectLead, { projectId: project.ProjectId }, `**${project.ProjectName}** projesinin işleri`, `the **${project.ProjectName}** project`],
    [lead, { personSicil: member }, `**${person}** sorumluluğundaki işler`, `tasks assigned to **${person}**`],
    [member, {}, 'görebildiğiniz görevler', 'your visible tasks']
  ]) {
    const { say } = await sentencesFor(t, sicil, args);
    assert.ok(say(['forecast.weeks']).includes(`Kapsam: ${turkish}`), say(['forecast.weeks']));
    assert.ok(say(['forecast.weeks'], 'en').includes(`Scope: ${english}`), say(['forecast.weeks'], 'en'));
  }
});

test('kişi öngörüsü kişiyi adıyla anar; kullanıcının görebildiği bütün işler gibi yazılmaz', async (t) => {
  const { data, say } = await sentencesFor(t, lead, { personSicil: member });
  const person = SEED.people.find((row) => row.Sicil === member).DisplayName;
  assert.equal(data.filters.assignee, 'person');
  assert.ok(say(['forecast.now']).includes(`Bugün **${person}** sorumluluğunda **${data.openNow}** açık iş var`), say(['forecast.now']));
  assert.ok(say(['forecast.now'], 'en').includes(`**${person}** has **${data.openNow}** open`), say(['forecast.now'], 'en'));
});

test('seçilmeyen gecikme sınırı geçmiş eksikliği, seçilmeyen ölçülen sayı genel aralık diye yazılmaz', async (t) => {
  const { data, say } = await sentencesFor(t, lead, { assignee: 'team' });
  assert.ok(data.measuredDeliveries > 0 && data.expectedLateHigh > 0);
  const counts = say(['forecast.due14', 'forecast.measured']);
  assert.ok(!counts.includes('karşılaştırılacak geçmiş iş yok') && counts.includes(`**${data.measuredDeliveries}**`), counts);
  const range = say(['forecast.due14', 'forecast.lateLow', 'forecast.lateHigh']);
  assert.ok(range.includes('karşılaştırılabilir geçmişi olanlardan geciken sayısı') && !range.includes('bunlardan'), range);
  assert.ok(say(['forecast.lateLow', 'forecast.lateHigh']).includes(`**${data.expectedLateHigh}**`));
});

test('hafta sayısı seçilmeyen öngörü bitiş gününü yazar', async (t) => {
  const texts = [];
  for (const dateTo of ['2026-11-25', '2027-01-13']) {
    const { data, say } = await sentencesFor(t, lead, { assignee: 'team', dateTo });
    texts.push(say(['forecast.low', 'forecast.high']));
    assert.equal(data.horizonEnd, dateTo);
  }
  assert.ok(texts[0].includes('25 Kasım 2026 sonunda') && texts[1].includes('13 Ocak 2027 sonunda'), texts.join('\n'));
});

test('teslim cümlesine girmeyen gecikme sayısı 14 gününü ve ölçülebilenlerle sınırlı olduğunu yazar', async (t) => {
  const { data, say } = await sentencesFor(t, lead, { assignee: 'team' });
  assert.ok(data.expectedLateHigh > 0);
  for (const metrics of [['forecast.lateLow', 'forecast.lateHigh'], ['forecast.lateLow'], ['forecast.lateHigh'], ['forecast.measured', 'forecast.lateLow', 'forecast.lateHigh'],
    ['forecast.due14', 'forecast.lateLow'], ['forecast.due14', 'forecast.lateHigh'], ['forecast.due14', 'forecast.measured', 'forecast.lateHigh']]) {
    const [turkish, english] = [say(metrics), say(metrics, 'en')];
    assert.ok(turkish.toLocaleLowerCase('tr-TR').includes('önümüzdeki 14 günün ölçülebilen teslimlerinde'), turkish);
    assert.ok(english.toLowerCase().includes('among measured deliveries due in the next 14 days'), english);
    if (metrics.includes('forecast.lateHigh')) assert.ok(turkish.includes(`**${data.expectedLateHigh}**`), turkish);
  }
});

test('tek başına istenen ölçülebilen teslim sayısı kendi 14 gününü yazar', async (t) => {
  const { data, say } = await sentencesFor(t, lead, { assignee: 'team' });
  assert.ok(say(['forecast.measured']).includes(`Önümüzdeki 14 günde terminli işlerden **${data.measuredDeliveries}** tanesi için gecikme tahmini var.`), say(['forecast.measured']));
  assert.ok(say(['forecast.measured'], 'en').includes(`**${data.measuredDeliveries}** open tasks due in the next 14 days have a delay estimate.`), say(['forecast.measured'], 'en'));
});

test('hafta ortasında biten dönemde tek öngörü ucu da haftanın son gününü yazar', async (t) => {
  const { data, say } = await sentencesFor(t, lead, { assignee: 'team', dateTo: '2026-11-20' });
  assert.equal(data.horizonEnd, '2026-11-25');
  for (const metric of ['forecast.open', 'forecast.low', 'forecast.high']) assert.ok(say(['forecast.weeks', metric]).includes('haftanın son günü olan'), say(['forecast.weeks', metric]));
});

test('öngörünün okuduğu kayıt sayısı görev toplamı ya da eksik okuma gibi yazılmaz', async (t) => {
  const stack = createAiStack(t, { sicil: lead, seed: decisionSupportSeed(TODAY) });
  const { ledger, result } = await callRotaTool(stack, lead, 'rota_work_forecast', { assignee: 'team' }, { now: NOW });
  const verdict = verifyRequested(ledger, ['totalCount'], { operation: 'value', metrics: ['tasks.total'], population: { tool: 'rota_work_forecast' }, filters: { assignee: 'team' } }, { locale: 'tr', today: TODAY });
  assert.equal(verdict.ok, false, 'öngörünün sayısı görev toplamı sorusuna yanıt olmaz');
  assert.ok(result.totalCount > result.returnedCount);
  const counts = { total: 240, returned: 3 };
  assert.ok(evidenceNotes({ kind: 'tasks', counts }).some((note) => note.includes('240')));
  assert.ok(!evidenceNotes({ kind: 'forecast', counts }).some((note) => note.includes('240')));
});

test('öngörünün okuduğu görev sayısı ufkun son gününe bağlanmaz', async (t) => {
  const stack = createAiStack(t, { sicil: lead, seed: decisionSupportSeed(TODAY) });
  const args = { assignee: 'team', dateTo: '2026-11-25' };
  const { ledger } = await callRotaTool(stack, lead, 'rota_work_forecast', args, { now: NOW });
  for (const [locale, acilis, tarih] of [['tr', 'Öngörü hesabında', 'Kasım'], ['en', 'The forecast read', 'November']]) {
    const { ok, normalized } = verifyRequested(ledger, ['data.openNow', 'totalCount'], { operation: 'value', metrics: ['forecast.now'], population: { tool: 'rota_work_forecast' }, filters: args }, { locale, today: TODAY });
    assert.equal(ok, true);
    const cumle = normalized.slice(normalized.indexOf(acilis)).split(' 【')[0];
    assert.ok(cumle.startsWith(acilis) && !cumle.includes(tarih) && !cumle.includes('2026'), normalized);
  }
});

test('uçtaki olasılık çelişkili yüzde gibi yazılmaz', () => {
  const fact = (value) => ({ field: 'data.atRisk.0.lateProbabilityPercent', value, semantic: { metric: 'task.lateProbability' } });
  assert.deepEqual([99.999, 0.001, 42.5].map((value) => narrativeValue(fact(value), 'tr')), ['>%99,99', '<%0,01', '%42,5']);
  assert.deepEqual([99.999, 0.001, 42.5].map((value) => narrativeValue(fact(value), 'en')), ['>99.99%', '<0.01%', '42.5%']);
});

test('öngörü satırlarının ölçütü istenen bitişi değil yakın teslim aralığını yazar', async (t) => {
  const { answer, data } = await answerTo(t, lead, { scope: 'team', focus: ['forecast'], dateFrom: TODAY, dateTo: '2026-11-25' }, 'tr');
  assert.ok(data.atRisk.some((row) => row.targetFinish > '2026-11-25'), 'liste istenen bitişten sonraki teslimleri de taşır');
  assert.ok(!answer.includes('25 Kasım 2026 ve öncesinde') && answer.includes('önümüzdeki 14 gün'), answer);
  assert.ok(answer.includes('Kilometre taşları bu sayılara girmez.'));
});

test('öngörünün süresi yanındaki durum okumalarını daraltmaz, onlarla birlikte de korunur', () => {
  const forecastOf = (parts) => parts.filter((part) => part.population.tool === 'rota_work_forecast');
  const plan = (analysis) => [...expandAnalysis(analysis, { today: TODAY })];
  const window = { dateFrom: TODAY, dateTo: '2026-12-02' };
  for (const analysis of [{ focus: ['forecast', 'overview'] }, { focus: ['forecast', 'status', 'workload'] }, { focus: ['forecast', 'status'], compare: 'previous' }]) {
    const parts = plan({ scope: 'team', ...window, ...analysis });
    assert.ok(forecastOf(parts).length === 3 && forecastOf(parts).every((part) => part.filters.dateTo === '2026-12-02'), JSON.stringify(parts));
    const rest = parts.filter((part) => part.population.tool !== 'rota_work_forecast');
    assert.ok(rest.length && rest.every((part) => !part.filters.dateFrom && !part.filters.dateTo), JSON.stringify(rest));
  }
  const upcoming = plan({ scope: 'team', ...window, focus: ['forecast', 'upcoming'] });
  assert.ok(upcoming.some((part) => part.population.tool !== 'rota_work_forecast' && part.filters.dateTo === '2026-12-02'), 'dönemi kendisi isteyen yön süzgecini korur');
});

test('öngörünün gelecek dönemi, yanındaki kritik iş ve kilometre taşı okumasını da sınırlar', () => {
  const window = { dateFrom: TODAY, dateTo: '2026-12-02' };
  for (const focus of ['critical', 'milestones']) {
    const parts = [...expandAnalysis({ scope: 'team', ...window, focus: ['forecast', focus] }, { today: TODAY })].filter((part) => part.population.tool !== 'rota_work_forecast');
    assert.ok(parts.some((part) => part.filters.dateTo === '2026-12-02'), `${focus}: ${JSON.stringify(parts)}`);
  }
});

test('kritik iş ya da kilometre taşı da istenince dönem yalnız onlara uygulanır; bugünkü durum daralmaz', () => {
  const window = { dateFrom: TODAY, dateTo: '2026-12-02' };
  const reads = (focus, extra = {}) => [...expandAnalysis({ scope: 'team', ...window, focus, ...extra }, { today: TODAY })].filter((part) => part.population.tool !== 'rota_work_forecast');
  const dated = (part) => part.filters.dateFrom === TODAY && part.filters.dateTo === '2026-12-02';
  for (const deadline of ['critical', 'milestones', 'upcoming', 'schedule']) for (const state of ['overview', 'workload', 'status', 'overdue']) {
    const alone = reads([state]).length ? [...expandAnalysis({ scope: 'team', focus: [state] }, { today: TODAY })] : [];
    const parts = reads(['forecast', deadline, state]);
    assert.equal(parts.filter(dated).length, 1, `${deadline} + ${state}: ${JSON.stringify(parts)}`);
    assert.ok(alone.every((part) => parts.some((other) => JSON.stringify(other) === JSON.stringify(part))), `${deadline} + ${state}: ${JSON.stringify(parts)}`);
  }
  const [self, team] = ['me', 'team'].map((assignee) => [...expandAnalysis({ scope: 'self', focus: ['forecast', 'critical'], ...window, also: [{ scope: 'team' }] }, { today: TODAY })]
    .filter((part) => part.population.tool !== 'rota_work_forecast' && part.filters.assignee === assignee));
  for (const parts of [self, team]) {
    assert.ok(parts.some((part) => part.filters.priority && dated(part)), JSON.stringify(parts));
    assert.ok(parts.filter((part) => !part.filters.priority).every((part) => !part.filters.dateTo), JSON.stringify(parts));
  }
});

test('öngörünün aynı okumadan gelen bölümleri bütçede tek yer tutar; başka okumaların sınırı değişmez', async (t) => {
  const people = SEED.people.filter((row) => teamOf(lead).has(String(row.Sicil))).slice(0, 2).map((row) => row.DisplayName);
  const wide = [
    { scope: 'team', focus: ['forecast', 'overdue', 'upcoming', 'workload', 'status'] },
    { scope: 'person', names: people, focus: ['forecast', 'overdue'] },
    { scope: 'self', also: [{ scope: 'team' }], focus: ['forecast', 'overdue'] }
  ];
  for (const analysis of wide) await t.test(analysis.scope, async (inner) => {
    const parts = [...expandAnalysis(parseAnalysis(analysis), { today: TODAY })];
    assert.ok(parts.length > 6, JSON.stringify(parts));
    const { ask } = phase4eConversation(inner, { sicil: lead, seed: decisionSupportSeed(TODAY), now: NOW });
    const { answer } = await ask({ text: `${people.join(' ve ')} için gecikenler ve gidişat`, plan: { intent: 'rota', language: 'tr', analysis } });
    assert.equal(answer.finishReason, 'stop', JSON.stringify(analysis) + answer.content);
    assert.ok(answer.content.includes('büyük olasılıkla'), answer.content);
  });
  // Bölümler ve ad çözümleri toplandığında çağrı sınırı aşılıyor görünse de gerçek okumalar sığıyorsa yanıt verilir.
  const project = SEED.projects.find((row) => row.LeadSicil === projectLead);
  const layered = { scope: 'self', also: [{ scope: 'person', names: [people[0]] }, { scope: 'project', names: [project.ProjectName] }], focus: ['forecast', 'status'] };
  assert.equal([...expandAnalysis(parseAnalysis(layered), { today: TODAY })].length, 12);
  const { ask } = phase4eConversation(t, { sicil: lead, seed: decisionSupportSeed(TODAY), now: NOW });
  const { answer } = await ask({ text: `Benim, ${people[0]} ve ${project.ProjectName} işleri nereye gidiyor?`, plan: { intent: 'rota', language: 'tr', analysis: layered } });
  assert.equal(answer.finishReason, 'stop', answer.content);
  assert.throws(() => expandAnalysis({ scope: 'person', names: ['A', 'B'], focus: ['forecast', 'priority', 'schedule', 'deadlines'] }, { today: TODAY }),
    (error) => error.details.includes('$.analysis.focus:requestBudget'));
});

test('teslimleri ters sırada isteyen öngörü bölümü bütçede ayrı okuma sayılır', () => {
  const bolum = (extra) => ({ entities: [], filters: { assignee: 'team' }, population: { tool: 'rota_work_forecast', collection: 'atRisk' }, ...extra });
  const sirali = (order) => bolum({ operation: 'rank', rank: { metric: 'task.lateProbability', order, limit: 3 } });
  assert.equal(plannedReads([bolum({ operation: 'value' }), sirali('desc')]), 1, 'araç zaten en olasıyı başa alır');
  assert.equal(plannedReads([bolum({ operation: 'value' }), sirali('asc')]), 2);
  assert.equal(plannedReads([sirali('asc'), sirali('asc')]), 1);
});

test('aynı öngörüyü paylaşan açık istekler için tek okumalık yer ayrılır; sığan yönler düşmez', async () => {
  const { unpackTypedPlan } = await import('../src/server/ai/tools/executionSet.js');
  const bolum = (extra) => ({ operation: 'value', entities: [], filters: { assignee: 'team' }, population: { tool: 'rota_work_forecast' }, ...extra });
  const analysis = { scope: 'self', focus: ['overview', 'priority', 'deadlines', 'schedule', 'critical'], also: [{ scope: 'team', focus: ['overview'] }] };
  const riskli = bolum({ operation: 'rank', metrics: ['task.lateProbability'], population: { tool: 'rota_work_forecast', collection: 'atRisk' }, rank: { metric: 'task.lateProbability', order: 'desc', limit: 3 } });
  const plan = { intent: 'rota', language: 'tr', analysis, request: bolum({ metrics: ['forecast.now'] }), additionalRequests: [bolum({ metrics: ['forecast.measured'] }), riskli] };
  const { plan: kurulan } = unpackTypedPlan({ toolCalls: [{ id: '1', name: 'rota_plan', arguments: JSON.stringify(plan) }] }, { today: TODAY });
  assert.deepEqual(kurulan.analysis.omitted, [{ layer: 0, focus: 'critical' }]);
  assert.equal(plannedReads([kurulan.request, ...kurulan.additionalRequests]), 6);
});

test('koşulları farklı sırada yazılan aynı öngörü bütçede tek okuma sayılır', () => {
  const bolum = (filters, entities = []) => ({ operation: 'value', entities, filters, population: { tool: 'rota_work_forecast' } });
  assert.equal(plannedReads([bolum({ assignee: 'team', dateTo: '2027-01-12' }), bolum({ dateTo: '2027-01-12', assignee: 'team' })]), 1);
  assert.equal(plannedReads([bolum({}, [{ type: 'project', id: 'p' }]), bolum({}, [{ id: 'p', type: 'project' }])]), 1);
  assert.equal(plannedReads([bolum({ assignee: 'team', dateTo: '2027-01-12' }), bolum({ assignee: 'team', dateTo: '2027-01-19' })]), 2);
});

test('öngörüyü paylaşan bölümün varlık özelliği için yaptığı ek okuma bütçeye girer; sığmayan plan okumaya başlamaz', async (t) => {
  const { runGroundedTurn } = await import('../src/server/ai/assistant/groundedAnswer.js');
  const { buildGroundedContext } = await import('../src/server/ai/assistant/groundedPrompt.js');
  const { createToolTurnContext } = await import('../src/server/ai/tools/toolContext.js');
  const { toolCatalogForModel } = await import('../src/server/ai/tools/toolRegistry.js');
  const { TOOL_LIMITS } = await import('../src/server/ai/tools/toolLimits.js');
  const project = SEED.projects.find((row) => row.LeadSicil === projectLead);
  const [bagli, adla] = [{ type: 'project', id: project.ProjectId }, { type: 'project', text: project.ProjectName }];
  const oteki = { type: 'project', id: SEED.projects.find((row) => row !== project).ProjectId };
  const araca = { fields: [{ metric: 'project.code', tool: 'rota_project_detail', path: 'data.project.code' }] };
  const ikiOngoru = { entities: [adla, oteki], bindings: [{ metric: 'forecast.now', entity: 0 }, { metric: 'forecast.now', entity: 1 }] };
  const arananin = { entities: [adla, oteki], bindings: [{ metric: 'forecast.measured', entity: 0 }, { metric: 'forecast.measured', entity: 1 }, { metric: 'project.code', entity: 0 }] };
  const otekinin = { entities: [adla, oteki], bindings: [{ metric: 'forecast.measured', entity: 0 }, { metric: 'project.code', entity: 1 }] };
  // Ad araması proje kodunu taşır; kod yalnız öngörüsü önceki bölümde okunmuşsa yeniden okunmaz. Etiketler her durumda okunur.
  // Alan ayrıntı aracına bağlandıysa ya da kod bağlı ikinci projenin koduysa arama onu karşılamaz; aranan projenin kodunu ikinci proje varken de karşılar.
  for (const [ad, varlik, ilk, ikinci, maxTotalCalls, expected, ek, ilkEk] of [
    ['bağlı proje', bagli, [], ['project.code'], 2, ['clarification', 0]], ['bağlı proje', bagli, [], ['project.code'], 3, ['stop', 3]],
    ['adla kod', adla, [], ['project.code'], 2, ['clarification', 0]], ['adla kod', adla, [], ['project.code'], 3, ['stop', 3]],
    ['adla kod ilk bölümde', adla, ['project.code'], [], 3, ['clarification', 0]], ['adla kod ilk bölümde', adla, ['project.code'], [], 4, ['stop', 4]],
    ['adla etiket', adla, [], ['project.tags'], 3, ['clarification', 0]], ['adla etiket', adla, [], ['project.tags'], 4, ['stop', 4]],
    ['araca bağlı kod', adla, [], ['project.code'], 3, ['clarification', 0], araca], ['araca bağlı kod', adla, [], ['project.code'], 4, ['stop', 4], araca],
    ['iki projeden aranan projenin kodu', adla, [], ['project.code'], 3, ['clarification', 0], arananin, ikiOngoru], ['iki projeden aranan projenin kodu', adla, [], ['project.code'], 4, ['stop', 4], arananin, ikiOngoru],
    ['öteki projenin kodu', adla, [], ['project.code'], 3, ['clarification', 0], otekinin], ['öteki projenin kodu', adla, [], ['project.code'], 4, ['stop', 4], otekinin]
  ]) await t.test(`${ad}, ${maxTotalCalls} okuma`, async (inner) => {
    const bolum = (metrics) => ({ operation: 'value', metrics, entities: [varlik], population: { tool: 'rota_work_forecast' } });
    const plan = { intent: 'rota', language: 'tr', analysis: { scope: 'self', focus: ['forecast'] }, request: { ...bolum(['forecast.now', ...ilk]), ...ilkEk }, additionalRequests: [{ ...bolum(['forecast.measured', ...ikinci]), ...ek }] };
    inner.mock.timers.enable({ apis: ['Date'], now: NOW });
    createAiStack(inner, { sicil: projectLead, seed: decisionSupportSeed(TODAY) });
    const result = await runGroundedTurn({ signal: new AbortController().signal, round: async () => ({ text: '', toolCalls: [{ id: 'p1', name: 'rota_plan', arguments: JSON.stringify(plan) }], finishReason: 'tool_calls' }) }, {
      messages: buildGroundedContext({ userContent: varlik.id ? 'İşlerim ve bu proje nereye gidiyor?' : `İşlerim ve ${project.ProjectName} projesi nereye gidiyor?`, now: NOW }).messages,
      previousAnalysis: varlik.id || ek?.entities ? normalizeAnalysisContext({ v: 2, scope: 'project', focus: ['status'], subjects: [varlik.id ? varlik : oteki] }) : null,
      catalog: toolCatalogForModel(), context: createToolTurnContext({ sicil: projectLead, now: NOW }), limits: { ...TOOL_LIMITS, maxTotalCalls }, onText: async () => {}
    });
    assert.deepEqual([result.finishReason, result.stats.attempted], expected, result.text);
  });
});

test('bitmiş dönemle sorulan öngörü ipucuyla onarılır; önceki sorunun geçmiş dönemi öngörü takibine geçmez', async (t) => {
  assert.ok(analysisHints(['$.analysis.dateTo:futureWindow']).some((hint) => hint.includes('forecast') && hint.includes('kaldırılmalı')));
  const past = { scope: 'self', focus: ['forecast'], relativeWindow: 'last_week' };
  for (const repaired of [{ scope: 'self', focus: ['forecast'] }, { scope: 'self', focus: ['forecast'], dateTo: '2026-12-16' }]) await t.test(repaired.dateTo ?? 'dönemsiz', async (inner) => {
    const plans = [past, repaired];
    const { ask } = phase4eConversation(inner, { sicil: lead, seed: decisionSupportSeed(TODAY), now: NOW, planner: () => planCall({ intent: 'rota', language: 'tr', analysis: plans.shift() }) });
    const { answer } = await ask({ text: 'İşlerim nereye gidiyor?' });
    assert.equal(answer.finishReason, 'stop', answer.content);
    assert.equal(plans.length, 0);
  });
  await t.test('çakışan iki geçmiş dönemden kalan da kaldırılabilir', async (inner) => {
    const plans = [{ ...past, dateFrom: '2026-10-01', dateTo: '2026-10-07' }, past, { scope: 'self', focus: ['forecast'] }];
    const { ask } = phase4eConversation(inner, { sicil: lead, seed: decisionSupportSeed(TODAY), now: NOW, planner: () => planCall({ intent: 'rota', language: 'tr', analysis: plans.shift() }) });
    const { answer } = await ask({ text: 'İşlerim nereye gidiyor?' });
    assert.equal(answer.finishReason, 'stop', answer.content);
    assert.ok(answer.content.includes('geçmişteki akış sürerse'), answer.content);
    assert.equal(plans.length, 0);
  });
  const follow = (previous, focus) => [...expandAnalysis(parseAnalysis({ scope: 'previous', focus }), { today: TODAY, previous: normalizeAnalysisContext({ v: 2, scope: 'self', subjects: [], ...previous }) })];
  for (const window of [{ relativeWindow: 'last_month' }, { relativeWindow: 'today' }, { dateFrom: '2026-10-01', dateTo: '2026-10-31' }]) {
    const parts = follow({ focus: ['completed'], ...window }, ['forecast']);
    assert.ok(parts.length === 3 && parts.every((part) => part.filters.assignee === 'me' && !part.filters.dateTo), JSON.stringify(parts));
  }
  assert.ok(follow({ focus: ['upcoming'], dateFrom: TODAY, dateTo: '2026-12-16' }, ['forecast']).every((part) => part.filters.dateTo === '2026-12-16'), 'gelecekteki dönem takipte sürer');
});

test('öngörünün listesi istenen ilk sekizi ve en düşük üçü karşılayacak kadar okunur', () => {
  const reads = (rank) => derivedReads(parsedRequest({ operation: 'rank', metrics: ['task.title', 'task.lateProbability'], rank: { metric: 'task.lateProbability', ...rank },
    population: { tool: 'rota_work_forecast', collection: 'atRisk' }, filters: { assignee: 'team' } }, { today: TODAY }), [], { today: TODAY });
  for (const rank of [{ order: 'desc', limit: 8 }, { order: 'asc', limit: 3 }]) assert.deepEqual(reads(rank), [{ name: 'rota_work_forecast', args: { assignee: 'team' } }]);
});

test('en düşük gecikme olasılığı sorulunca liste en düşükten başlar', async (t) => {
  const { data: { measuredDeliveries } } = await forecastFor(t, lead, { assignee: 'team' });
  assert.ok(measuredDeliveries > 10, 'liste kesilmiyorsa sınama bir şey göstermez');
  for (const [order, name] of [['asc', 'en düşük'], ['desc', 'en yüksek']]) await t.test(order, async (inner) => {
    const { ask } = phase4eConversation(inner, { sicil: lead, seed: decisionSupportSeed(TODAY), now: NOW });
    const result = await ask({ text: 'Gecikmesi beklenen işler', plan: { intent: 'rota', language: 'tr', request: { operation: 'rank', metrics: ['task.title', 'task.lateProbability'], rank: { metric: 'task.lateProbability', order, limit: 3 },
      population: { tool: 'rota_work_forecast', collection: 'atRisk' }, filters: { assignee: 'team' } } } });
    assert.equal(result.answer.finishReason, 'stop', result.answer.content);
    const shares = result.evidence.find((entry) => entry.data?.atRisk).data.atRisk.map((row) => row.lateProbabilityPercent);
    assert.deepEqual(shares, [...shares].sort((left, right) => (order === 'asc' ? left - right : right - left)));
    assert.ok(result.answer.content.includes(`gecikme olasılığı ${name}`), result.answer.content);
    if (order === 'asc') assert.ok(shares[0] < 50, String(shares));
  });
});

test('ölçülen teslimlerin tamamı aracın kendi sınırında okunur', async (t) => {
  const { data } = await forecastFor(t, lead, { assignee: 'team' });
  assert.equal(data.atRisk.length, Math.min(10, data.measuredDeliveries));
  assert.ok(data.atRisk.length > 5);
});

test('öngörünün desteklemediği sorumlu koşulu okuma yapılmadan nedeniyle reddedilir', () => {
  const problemsOf = (assignee) => requestCapabilityProblems(parsedRequest({ operation: 'value', metrics: ['forecast.now'], population: { tool: 'rota_work_forecast' }, filters: { assignee } }, { today: TODAY }));
  const rejected = problemsOf('unassigned');
  assert.ok(rejected.problems.includes('$.filters.assignee:unsupported') && rejected.hints.some((hint) => hint.includes('rota_work_forecast')));
  for (const assignee of ['me', 'team']) assert.deepEqual(problemsOf(assignee).problems, []);
});

test('kendi işlerinin öngörüsünden sonra görev okuması bütün görünür işlere genişleyemez', () => {
  const after = (args) => {
    const scope = createToolScope({ today: TODAY });
    scope.establish([{ name: 'rota_work_forecast', arguments: JSON.stringify(args) }], [{ content: '{"ok":true,"data":{}}' }]);
    return (next, tool = 'rota_task_search') => scope.validate(tool, next);
  };
  for (const root of [{ assignee: 'me' }, { assignee: 'team' }, { assignee: 'team', teamLevel: 'unit' }]) for (const tool of ['rota_task_search', 'rota_task_analytics']) {
    assert.doesNotThrow(() => after(root)(root, tool), JSON.stringify(root));
    assert.doesNotThrow(() => after(root)({ ...root, deadline: 'overdue' }, tool), JSON.stringify(root));
    assert.throws(() => after(root)({}, tool), { code: 'UNSUPPORTED_SCOPE' }, JSON.stringify(root));
  }
  assert.throws(() => after({ assignee: 'team', teamLevel: 'unit' })({ assignee: 'team' }), { code: 'UNSUPPORTED_SCOPE' });
  assert.doesNotThrow(() => after({})({}));
});

test('geçmiş dönem yalnız bütün çözümleme öngörüyse reddedilir', () => {
  const layered = { scope: 'self', focus: ['completed'], relativeWindow: 'last_month', also: [{ scope: 'team', focus: ['forecast'] }] };
  const parts = [...expandAnalysis(layered, { today: TODAY })];
  assert.ok(parts.filter((part) => part.population.tool === 'rota_work_forecast').every((part) => !part.filters.dateTo));
  for (const analysis of [{ scope: 'self', focus: ['forecast'], dateTo: '2026-10-31' }, { scope: 'self', focus: ['forecast'], relativeWindow: 'last_month', also: [{ scope: 'team', focus: ['forecast'] }] }]) {
    assert.throws(() => expandAnalysis(analysis, { today: TODAY }), (error) => JSON.stringify(error.details ?? error).includes('dateTo:futureWindow'));
  }
});

test('okuma bütçesi: kişi ve projeyi ayrı ölçülerle soran bölüm ile iki projeli öngörü gerçekte yaptığı okumalarla sayılır', async (t) => {
  const { runGroundedTurn } = await import('../src/server/ai/assistant/groundedAnswer.js');
  const { buildGroundedContext } = await import('../src/server/ai/assistant/groundedPrompt.js');
  const { createToolTurnContext } = await import('../src/server/ai/tools/toolContext.js');
  const { toolCatalogForModel } = await import('../src/server/ai/tools/toolRegistry.js');
  const { TOOL_LIMITS } = await import('../src/server/ai/tools/toolLimits.js');
  const project = SEED.projects.find((row) => row.LeadSicil === projectLead);
  const other = SEED.projects.find((row) => row !== project);
  const kisi = SEED.people.find((row) => teamOf(lead).has(String(row.Sicil)));
  const ongoru = (extra) => ({ operation: 'value', population: { tool: 'rota_work_forecast' }, ...extra });
  const bagla = (...ciftler) => ciftler.map(([metric, entity]) => ({ metric, entity }));
  const kisiProje = [{ type: 'project', text: project.ProjectName }, { type: 'person', id: String(kisi.Sicil) }];
  const projeler = [project, other].map(({ ProjectId }) => ({ type: 'project', id: ProjectId }));
  const planlar = {
    'kişi ve proje': { sinirlar: [[4, 'clarification', 0], [5, 'stop', 5]], analysis: { scope: 'self', focus: ['forecast'] }, request: ongoru({ metrics: ['forecast.now'], entities: kisiProje }),
      additionalRequests: [ongoru({ metrics: ['forecast.measured', 'project.code'], entities: kisiProje, bindings: bagla(['forecast.measured', 1], ['project.code', 0]) })] },
    'iki proje': { sinirlar: [[6, 'stop', 6], [7, 'stop', 7]], analysis: { scope: 'self', focus: ['overview', 'priority', 'deadlines', 'schedule', 'critical'], also: [{ scope: 'team', focus: ['overview'] }] },
      request: ongoru({ metrics: ['forecast.now'], entities: projeler, bindings: bagla(['forecast.now', 0], ['forecast.now', 1]) }),
      additionalRequests: [ongoru({ metrics: ['forecast.measured'], entities: projeler, bindings: bagla(['forecast.measured', 0], ['forecast.measured', 1]) }),
        ongoru({ operation: 'rank', metrics: ['task.lateProbability'], filters: { assignee: 'team' }, population: { tool: 'rota_work_forecast', collection: 'atRisk' }, rank: { metric: 'task.lateProbability', order: 'desc', limit: 3 } })] }
  };
  const [, sirali] = planlar['iki proje'].additionalRequests;
  planlar['iki proje, tek öngörü'] = { ...planlar['iki proje'], additionalRequests: [sirali], sinirlar: [[6, 'stop', 6]] };
  planlar['iki proje, yalnız öngörü'] = { ...planlar['iki proje'], additionalRequests: [], sinirlar: [[6, 'stop', 6]] };
  for (const [ad, { sinirlar, ...plan }] of Object.entries(planlar)) for (const [maxTotalCalls, ...beklenen] of sinirlar) await t.test(`${ad}, ${maxTotalCalls} okuma`, async (inner) => {
    inner.mock.timers.enable({ apis: ['Date'], now: NOW });
    createAiStack(inner, { sicil: lead, seed: decisionSupportSeed(TODAY) });
    const result = await runGroundedTurn({ signal: new AbortController().signal, round: async () => ({ text: '', toolCalls: [{ id: 'p1', name: 'rota_plan', arguments: JSON.stringify({ intent: 'rota', language: 'tr', ...plan }) }], finishReason: 'tool_calls' }) }, {
      messages: buildGroundedContext({ userContent: `İşlerim ve ${project.ProjectName} ile ${other.ProjectName} projeleri, ${kisi.DisplayName} nereye gidiyor?`, now: NOW }).messages,
      previousAnalysis: normalizeAnalysisContext({ v: 2, scope: ad.startsWith('iki proje') ? 'project' : 'person', focus: ['status'], subjects: ad.startsWith('iki proje') ? projeler : [{ type: 'person', id: String(kisi.Sicil) }] }),
      catalog: toolCatalogForModel(), context: createToolTurnContext({ sicil: lead, now: NOW }), limits: { ...TOOL_LIMITS, maxTotalCalls }, onText: async () => {}
    });
    assert.deepEqual([result.finishReason, result.stats.attempted], beklenen, result.text);
  });
});

test('okuma bütçesi: iki projede de bulunan görev adı her projede ayrı aranır ve ayrı okunur; adla verilen projenin araması da sayılır', async (t) => {
  const { runGroundedTurn } = await import('../src/server/ai/assistant/groundedAnswer.js');
  const { buildGroundedContext } = await import('../src/server/ai/assistant/groundedPrompt.js');
  const { createToolTurnContext } = await import('../src/server/ai/tools/toolContext.js');
  const { toolCatalogForModel } = await import('../src/server/ai/tools/toolRegistry.js');
  const { TOOL_LIMITS } = await import('../src/server/ai/tools/toolLimits.js');
  const project = SEED.projects.find((row) => row.LeadSicil === projectLead);
  const projeler = [project, SEED.projects.find((row) => row !== project)];
  const gorev = 'Ortak Kabul Provası';
  // Kendi işlerinin öngörüsüyle birlikte proje başına: görev araması, öngörü ve istenirse görev ayrıntısı; proje adla verildiyse proje araması da.
  // Aynı projedeki görevin adı başka harf büyüklüğüyle yazılsa da aynı aramadır: arama, öngörü ve ayrıntı bir kez yapılır.
  for (const [ad, adla, ayrinti, gereken, adlar = [gorev, gorev], secilen = projeler] of [['bağlı proje', false, false, 5], ['adla proje', true, false, 7], ['bağlı proje, görev ayrıntısı', false, true, 7], ['adla proje, görev ayrıntısı', true, true, 9],
    ['aynı projede aynı ad, başka yazım', false, true, 4, [gorev, 'ORTAK KABUL PROVASI'], [project, project]]])
    for (const maxTotalCalls of [gereken - 1, gereken]) await t.test(`${ad}, ${maxTotalCalls} okuma`, async (inner) => {
      const seed = decisionSupportSeed(TODAY);
      for (const { ProjectId } of projeler) seed.tasks.find((row) => row.ProjectId === ProjectId).Title = gorev;
      const bolum = ({ ProjectId, ProjectName }, sira) => ({ operation: 'value', metrics: [sira ? 'forecast.measured' : 'forecast.now', 'task.title'], entities: [{ type: 'project', ...(adla ? { text: ProjectName } : { id: ProjectId }) }, { type: 'task', text: adlar[sira] }],
        population: { tool: 'rota_work_forecast' }, bindings: [{ metric: sira ? 'forecast.measured' : 'forecast.now', entity: 0 }], ...(ayrinti ? { fields: [{ metric: 'task.title', tool: 'rota_task_detail', path: 'data.task.title' }] } : {}) });
      const plan = { intent: 'rota', language: 'tr', analysis: { scope: 'self', focus: ['forecast'] }, request: bolum(secilen[0], 0), additionalRequests: [bolum(secilen[1], 1)] };
      inner.mock.timers.enable({ apis: ['Date'], now: NOW });
      createAiStack(inner, { sicil: lead, seed });
      const result = await runGroundedTurn({ signal: new AbortController().signal, round: async () => ({ text: '', toolCalls: [{ id: 'p1', name: 'rota_plan', arguments: JSON.stringify(plan) }], finishReason: 'tool_calls' }) }, {
        messages: buildGroundedContext({ userContent: `${[...new Set(secilen)].map((row) => row.ProjectName).join(' ve ')} projelerinde ${[...new Set(adlar)].join(' ve ')} nereye gidiyor?`, now: NOW }).messages,
        previousAnalysis: adla ? null : normalizeAnalysisContext({ v: 2, scope: 'project', focus: ['status'], subjects: [...new Set(secilen)].map(({ ProjectId }) => ({ type: 'project', id: ProjectId })) }),
        catalog: toolCatalogForModel(), context: createToolTurnContext({ sicil: lead, now: NOW }), limits: { ...TOOL_LIMITS, maxTotalCalls }, onText: async () => {}
      });
      assert.deepEqual([result.finishReason, result.stats.attempted], maxTotalCalls < gereken ? ['clarification', 0] : ['stop', gereken], result.text);
    });
});

test('adı çözülecek kişi, sicili 1 olan kişiyle bütçede aynı okuma sayılmaz', async (t) => {
  const { runGroundedTurn } = await import('../src/server/ai/assistant/groundedAnswer.js');
  const { buildGroundedContext } = await import('../src/server/ai/assistant/groundedPrompt.js');
  const { createToolTurnContext } = await import('../src/server/ai/tools/toolContext.js');
  const { toolCatalogForModel } = await import('../src/server/ai/tools/toolRegistry.js');
  const { TOOL_LIMITS } = await import('../src/server/ai/tools/toolLimits.js');
  const kisi = SEED.people.find((row) => teamOf(lead).has(String(row.Sicil)));
  for (const [maxTotalCalls, okuma] of [[3, 0], [4, 4]]) await t.test(`${maxTotalCalls} okuma`, async (inner) => {
    const seed = decisionSupportSeed(TODAY);
    seed.people.push({ ...kisi, Sicil: 1, DisplayName: 'Birinci Çalışan' });
    seed.executiveScope.push({ ...seed.executiveScope.find((row) => String(row.EmployeeSicil) === String(kisi.Sicil) && row.ManagerSicil === lead), EmployeeSicil: 1 });
    const bolum = (entity) => ({ operation: 'value', metrics: ['forecast.now'], entities: [{ type: 'person', ...entity }], population: { tool: 'rota_work_forecast' } });
    const plan = { intent: 'rota', language: 'tr', analysis: { scope: 'self', focus: ['forecast'] }, request: bolum({ id: '1' }), additionalRequests: [bolum({ text: kisi.DisplayName })] };
    inner.mock.timers.enable({ apis: ['Date'], now: NOW });
    createAiStack(inner, { sicil: lead, seed });
    const result = await runGroundedTurn({ signal: new AbortController().signal, round: async () => ({ text: '', toolCalls: [{ id: 'p1', name: 'rota_plan', arguments: JSON.stringify(plan) }], finishReason: 'tool_calls' }) }, {
      messages: buildGroundedContext({ userContent: `Sicil 1 ve ${kisi.DisplayName} işleri nereye gidiyor?`, now: NOW }).messages, previousAnalysis: null,
      catalog: toolCatalogForModel(), context: createToolTurnContext({ sicil: lead, now: NOW }), limits: { ...TOOL_LIMITS, maxTotalCalls }, onText: async () => {}
    });
    assert.equal(result.stats.attempted, okuma, `${result.finishReason} ${result.text}`);
  });
});
