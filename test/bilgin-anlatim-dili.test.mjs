/**
 * Yanıtın dili: açılış bölümlerin kesin sayılarıyla başlar, kapsam cümlesi sayımı sürdürür, kapanış öncelikleri cümleyle sıralar.
 * Her sayı kendi kanıtına bağlıdır; söylenemeyen nüfusta cümle kurulmaz.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { captureConsole, createAiStack, sendTurn } from './helpers/aiStack.mjs';
import { temporalBenchmarkSeed, P } from './helpers/temporalBenchmarkSeed.mjs';

const { openingCounts } = await import('../src/domain/ai/groundedPropositions.js');
const { synthesisNarrative } = await import('../src/domain/ai/analyticalFindings.js');
const { completedListLead } = await import('../src/domain/ai/temporalFindings.js');

const ACIK = ['todo', 'in_progress'];
const KENDI = { assignee: 'me' };
const EKIP = { assignee: 'team', teamLevel: 'unit' };
const sayim = (evidenceId, value, filters) => ({ evidenceId, tool: 'rota_task_search', fact: { field: 'totalCount', value, semantic: { complete: true, filters } } });

test('açılış bölümlerin kesin sayılarını tek cümlede verir; öncelik durumdan önce söylenir', () => {
  const acilis = openingCounts([
    sayim('R1', 7, { ...KENDI, deadline: 'overdue' }),
    sayim('R2', 22, { ...KENDI, deadline: 'due_next_7_days', statuses: ACIK }),
    sayim('R3', 3, { ...KENDI, priorities: ['critical', 'high'], statuses: ACIK })
  ], 'tr');
  assert.equal(acilis.markdown, 'Şu anda **7** gecikmiş, bugün dahil yedi gün içinde terminli **22** açık ve **3** kritik ya da yüksek öncelikli açık göreviniz var.');
  assert.deepEqual(acilis.evidenceIds, ['R1', 'R2', 'R3']);
});

test('açılışta olmayan iş açıkça söylenir; ekip kendi yer adıyla anılır', () => {
  const acilis = openingCounts([sayim('R1', 0, { ...EKIP, deadline: 'overdue' }), sayim('R2', 5, { ...EKIP, statuses: ACIK })], 'tr');
  assert.equal(acilis.markdown, 'Biriminizde şu anda gecikmiş görev yok; **5** açık görev var.');
});

test('açılış karışık, yinelenen ya da adlandırılamayan nüfustan kurulmaz', () => {
  const geciken = sayim('R1', 7, { ...KENDI, deadline: 'overdue' });
  const acik = { ...KENDI, statuses: ACIK };
  assert.equal(openingCounts([geciken], 'tr'), null, 'tek sayım açılış değildir');
  assert.equal(openingCounts([geciken, sayim('R2', 5, { ...EKIP, statuses: ACIK })], 'tr'), null, 'iki sahibin işleri tek cümlede toplanmaz');
  assert.equal(openingCounts([geciken, sayim('R2', 7, geciken.fact.semantic.filters)], 'tr'), null, 'aynı nüfus iki kez sayılmaz');
  assert.equal(openingCounts([geciken, sayim('R2', 5, { ...acik, projectId: 'p1', project: 'Alfa' })], 'tr'), null, 'projeyle daralan sayı genel sayı gibi okunmaz');
  assert.equal(openingCounts([geciken, sayim('R2', 5, { ...acik, text: 'rapor' })], 'tr'), null, 'söylenemeyen süzgeç gizlenmez');
  assert.equal(openingCounts([sayim('R1', 0, geciken.fact.semantic.filters), sayim('R2', 0, acik)], 'tr'), null);
  assert.equal(openingCounts([sayim('R1', 7, { deadline: 'overdue' }), sayim('R2', 5, { statuses: ACIK })], 'tr'), null, 'sahibi söylenmeyen nüfus kişinin işi gibi yazılmaz');
});

test('kapanış öncelikleri sırayla ve gerekçesiyle anlatır; tek öncelik tek cümledir', () => {
  const bulgu = (kind, name, evidenceId, metrics) => ({ kind, entity: { name }, metrics, filters: KENDI, evidenceIds: [evidenceId] });
  const geciken = bulgu('longestOverdue', 'Denetim; teslimi — son', 'R1', { days: 7 });
  const yakin = bulgu('nearestDelivery', 'Ağ kurulumu', 'R2', { due: '2026-12-28', sole: true });
  const cumleler = synthesisNarrative([geciken, yakin]).conclusion.items;
  assert.equal(cumleler[0].markdown, 'Öncelik listesinin başında **Denetim; teslimi — son** var: kendi işlerinizde en uzun süredir geciken görev (**7** gün).');
  assert.equal(cumleler[1].markdown, 'Ardından **Ağ kurulumu** geliyor: kendi işlerinizde en yakın teslim (**28 Aralık 2026**).');
  assert.deepEqual(cumleler.map((item) => item.evidenceIds), [['R1'], ['R2']]);
  const [ortak] = synthesisNarrative([{ ...yakin, metrics: { due: '2026-12-28', sole: false } }]).conclusion.items;
  assert.equal(ortak.markdown, 'İlk bakılacak konu **28 Aralık 2026** terminli işler: kendi işlerinizde en yakın teslim tarihi (**Ağ kurulumu** dahil).');
  const [english] = synthesisNarrative([geciken], { locale: 'en' }).conclusion.items;
  assert.equal(english.markdown, 'The first thing to look at is **Denetim; teslimi — son**: in your own work, the longest-overdue task (**7** days).');
});

test('tamamlananların girişi sırayı da söyler; tamamı gösteriliyorsa sıra iddiası kurulmaz', () => {
  assert.equal(completedListLead(8, 47, 'tr', null, [], 'en son tamamlanandan başlayarak').markdown,
    'Toplam **47** tamamlanmış görevden, en son tamamlanandan başlayarak **8** tanesi aşağıda listeleniyor.');
  assert.doesNotMatch(completedListLead(8, 8, 'tr', null, [], 'en son tamamlanandan başlayarak').markdown, /başlayarak/);
});

test('gerçek yanıtta sayılar açılışta ve kendi bölümünde aynıdır; kapsam cümlesi ayrı paragraf açmaz', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-26T09:00:00Z') });
  const seed = temporalBenchmarkSeed('2026-12-26');
  const [kalip] = seed.tasks;
  for (let i = 0; i < 40; i += 1) {
    const TaskId = `2800000${i % 2}-0000-4000-8000-${String(i + 1).padStart(12, '0')}`;
    seed.tasks.push({ TaskId, ProjectId: kalip.ProjectId, CalendarId: kalip.CalendarId, Title: `Dil işi ${i + 1}`, Status: 'planned', Priority: 'medium', IsMilestone: 0, Progress: 0,
      TargetFinish: i % 2 ? '2026-12-28' : '2026-12-20' });
    seed.taskAssignees.push({ TaskId, Sicil: P.SELIN });
  }
  const stack = await createAiStack(t, { sicil: P.SELIN, env: { MERGEN_ROTA_AI_TOOLS_ENABLED: 'true' }, seed });
  captureConsole(t);
  stack.provider.enqueue({ type: 'tool-calls', calls: [{ name: 'rota_plan', arguments: { intent: 'rota', language: 'tr', analysis: { scope: 'self', focus: ['overdue', 'upcoming'] } } }] });
  const { content } = (await sendTurn({ turnId: randomUUID(), message: 'Önce hangi görevlerime odaklanmalıyım?' })).events.find((event) => event.event === 'done').data.assistantMessage;
  const [acilis] = content.split('\n\n');
  const [, geciken, yakin] = /^Şu anda \*\*(\d+)\*\* gecikmiş ve bugün dahil yedi gün içinde terminli \*\*(\d+)\*\* açık göreviniz var\. 【R1】【R2】$/.exec(acilis) || [];
  assert.ok(Number(geciken) >= 20 && Number(yakin) >= 20, content);
  assert.ok(content.includes(`\n\nŞu anda **${geciken}** gecikmiş göreviniz var. 【R1】 Aşağıda en uzun süredir gecikenden başlayarak ilk `), content);
  assert.match(content, / Aşağıda en uzun süredir gecikenden başlayarak ilk \d+ tanesi yer alıyor\./);
  assert.match(content, /\n\nÖncelik listesinin başında \*\*[^\n]+\*\* var: [^\n]+ 【R1】 Ardından \*\*[^\n]+ geliyor: [^\n]+ 【R2】/);
  assert.doesNotMatch(content, /Özetle öncelik sırası|açısından özetledim/);
});

/** Tek kayıtlı bir listenin modelsiz yanıtı: plan verilir, cümleyi sunucu yazar. */
async function tekKayit(t, metrics, filters, { language = 'tr', message = 'Gecikmiş görevim var mı?' } = {}) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-26T09:00:00Z') });
  const stack = await createAiStack(t, { sicil: P.SELIN, env: { MERGEN_ROTA_AI_TOOLS_ENABLED: 'true' }, seed: temporalBenchmarkSeed('2026-12-26') });
  captureConsole(t);
  const request = { operation: 'list', metrics, population: { tool: 'rota_task_search', collection: 'tasks' }, filters: { ...KENDI, ...filters } };
  stack.provider.enqueue({ type: 'tool-calls', calls: [{ name: 'rota_plan', arguments: { intent: 'rota', language, request } }] });
  const { content } = (await sendTurn({ turnId: randomUUID(), message })).events.find((event) => event.event === 'done').data.assistantMessage;
  return content.split('\n\n')[0];
}

const GECIKEN = { deadline: 'overdue' };
const BITEN = { status: ['done'], dateField: 'actualFinish', dateFrom: '2026-12-19', dateTo: '2026-12-26' };

test('tek gecikmiş görev adı, projesi ve gecikmesiyle söylenir; ad hiçbir ölçü seçiminde düşmez', async (t) => {
  const beklenen = 'Şu anda **1** gecikmiş göreviniz var. 【R1】 **MUY · Mevzuat Uyum** projesindeki **Denetim teslimi** **7** gündür gecikmiş. 【R1】';
  for (const metrics of [['tasks.total', 'task.title', 'task.overdueDays'], ['task.title', 'task.overdueDays']]) {
    await t.test(metrics.join(' + '), async (t) => assert.equal(await tekKayit(t, metrics, GECIKEN), beklenen));
  }
  await t.test('yalnız ad', async (t) => assert.equal(await tekKayit(t, ['task.title'], GECIKEN),
    'Şu anda **1** gecikmiş göreviniz var. 【R1】 **Denetim teslimi** görevi **MUY · Mevzuat Uyum** projesindedir. 【R1】'));
  await t.test('İngilizce', async (t) => assert.equal(await tekKayit(t, ['task.title', 'task.overdueDays'], GECIKEN, { language: 'en' }),
    'You currently have **1** overdue task. 【R1】 The **Denetim teslimi** task in the **MUY · Mevzuat Uyum** project is **7** days overdue. 【R1】'));
});

test('tek tamamlanan görevin dönemi sayımla, projesi görevin adıyla söylenir; kullanıcının istemediği süzgeç yazılmaz', async (t) => {
  const beklenen = '**26 Aralık 2026** itibarıyla **19 Aralık 2026** tarihinden bu yana tamamlanan (gerçekleşen bitiş tarihi olmayan kayıtlar hariç) **1** göreviniz var. 【R1】 '
    + '**MPO · Müşteri Portalı** projesindeki **Veri taşıma betiği** görevinin gerçekleşen bitişi **24 Aralık 2026**. 【R1】';
  for (const metrics of [['task.title', 'task.actualFinish'], ['tasks.total', 'task.title', 'task.actualFinish']]) {
    await t.test(metrics.join(' + '), async (t) => assert.equal(await tekKayit(t, metrics, BITEN), beklenen));
  }
});

test('doğal söylenemeyen arama metni ölçütte kalır ve sayım iki kez yazılmaz', async (t) => {
  const yanit = await tekKayit(t, ['task.title'], { ...GECIKEN, text: 'Denetim' }, { message: 'Denetim geçen gecikmiş görevim var mı?' });
  assert.equal(yanit, '**Denetim teslimi** görevi **MUY · Mevzuat Uyum** projesindedir (ölçüt: Arama metni: "Denetim"; Termin: Gecikmiş; Sorumlu: Ben). 【R1】');
});

test('gelecekteki bitiş dönemine sıfır tamamlanma atfedilmez', async t => {
  const yanit = await tekKayit(t, ['tasks.total', 'task.title', 'task.actualFinish'], {
    ...BITEN, dateFrom: '2027-01-01', dateTo: '2027-01-31'
  }, { message: 'Ocak döneminde hangi görevlerimi bitirdim?' });
  assert.match(yanit, /henüz başlamadı/);
  assert.doesNotMatch(yanit, /göreviniz yok/);
});
