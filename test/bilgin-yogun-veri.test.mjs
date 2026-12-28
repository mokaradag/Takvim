/**
 * Yoğun veri: çok işi olan kişi, kalabalık ekip ve çok projeli yönetici yanıtsız kalmaz.
 * Yanıt kesin toplamı ve sıranın başını verir; eksik liste tam gösterilmez, yetki denetimi gevşemez.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { captureConsole, createAiStack, loadAssistantConversation, sendTurn } from './helpers/aiStack.mjs';
import { temporalBenchmarkSeed, P } from './helpers/temporalBenchmarkSeed.mjs';

const { shownPartSentence } = await import('../src/domain/ai/shownPart.js');
const { rowKey, collectionHead } = await import('../src/domain/ai/evidencePopulation.js');
const { getRotaTool, toolCatalogForModel } = await import('../src/server/ai/tools/toolRegistry.js');
const { requestRowOrder } = await import('../src/server/ai/tools/requestPopulation.js');
const { orderRows } = await import('../src/server/ai/tools/rota/rowOrder.js');
const { deflateEvidenceData, restoreEvidenceData } = await import('../src/server/ai/tools/evidenceAuthorization.js');
const { fitToolResult } = await import('../src/server/ai/tools/toolResultPolicy.js');

const BUGUN = '2026-12-26';
const gun = (kayma) => new Date(Date.parse(`${BUGUN}T00:00:00Z`) + kayma * 864e5).toISOString().slice(0, 10);
const numara = (on, sira) => `${on}-${String(sira).padStart(12, '0')}`;
const TASK_SEARCH = 'rota_task_search';

/** Yöneticinin (P.B) sorumlu olduğu projeler ve kişiler ile her kişiye dağıtılan geciken, yaklaşan ve biten işler. */
function yogunVeri({ kisi = 60, proje = 80, takim = 60, kimlik = numara } = {}) {
  const seed = temporalBenchmarkSeed(BUGUN);
  const { CalendarId } = seed.tasks[0];
  const projeler = seed.projects.map((row) => row.ProjectId);
  const kisiler = [P.SELIN, P.MEHMET_KAYA, P.MEHMET_YILDIZ, P.BURAK];
  for (let i = 0; i < proje; i += 1) {
    const ProjectId = numara('12000000-0000-4000-8000', i + 1);
    seed.projects.push({ ProjectId, SourceType: 'MANUAL', ProjectCode: `P${i}`, ProjectName: `Kurumsal Dönüşüm Projesi ${i + 1}`, LeadSicil: P.B, CalendarId });
    projeler.push(ProjectId);
  }
  for (let i = 0; i < kisi; i += 1) {
    const Sicil = 930000 + i;
    seed.people.push({ Sicil, DisplayName: `Yoğun Çalışan ${i + 1}`, Username: `yc${i}`, Unit: `Birim ${i % 20}`, Department: `Müdürlük ${i % 10}`, Directorate: 'Bilgi Sistemleri' });
    for (const ScopeType of ['UNIT', 'DEPARTMENT', 'DIRECTORATE']) seed.executiveScope.push({ ManagerSicil: P.B, EmployeeSicil: Sicil, ScopeType });
    kisiler.push(Sicil);
  }
  const TURLER = [[(i) => -1 - (i % 30)], [() => 2], [(i) => i % 30], [(i) => -(i % 6), true]];
  for (let i = 0; i < takim; i += 1) {
    TURLER.forEach(([kayma, bitti], tur) => {
      const TaskId = kimlik(`2900000${tur}-0000-4000-8000`, i + 1);
      const termin = gun(kayma(i));
      seed.tasks.push({ TaskId, ProjectId: projeler[i % projeler.length], Title: `Yoğun iş ${tur}-${i + 1}`, Status: bitti ? 'done' : 'planned', Priority: 'medium', IsMilestone: 0,
        TargetFinish: termin, PlannedStart: gun(kayma(i) - 10), PlannedFinish: termin, CalendarId, Progress: bitti ? 100 : 0, PlannedHours: 8,
        ...(bitti ? { ActualStart: gun(kayma(i) - 5), ActualFinish: termin } : {}) });
      seed.taskAssignees.push({ TaskId, Sicil: kisiler[i % kisiler.length] });
      if (i % 4) seed.taskAssignees.push({ TaskId, Sicil: P.SELIN });
    });
  }
  return seed;
}

async function sor(t, plan, { sicil = P.B, seed = yogunVeri(), message = 'Yoğun veri sorusu', beforeSend } = {}) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(`${BUGUN}T09:00:00Z`) });
  const stack = await createAiStack(t, { sicil, env: { MERGEN_ROTA_AI_TOOLS_ENABLED: 'true' }, seed });
  captureConsole(t);
  beforeSend?.(stack.db);
  stack.provider.enqueue({ type: 'tool-calls', calls: [{ name: 'rota_plan', arguments: { intent: 'rota', language: 'tr', ...plan } }] });
  const response = await sendTurn({ turnId: randomUUID(), message });
  const done = response.events.find((event) => event.event === 'done')?.data;
  assert.ok(done, response.text);
  t.mock.timers.reset();
  return { stack, done, answer: done.assistantMessage };
}

const liste = (metrics, filters, sort) => ({ request: { operation: 'list', metrics, population: { tool: TASK_SEARCH, collection: 'tasks', ...(sort ? { sort } : {}) }, filters } });
const sira = (tool, collection, metric, { filters, population = {}, limit = 5, order = 'desc', ad = null } = {}) => ({ request: {
  operation: 'rank', metrics: [...(ad ? [ad] : []), metric], population: { tool, collection, ...population }, ...(filters ? { filters } : {}), rank: { metric, order, limit } } });

/** Yanıttaki sıralı maddelerin sayıları. */
const siraDegerleri = (content) => content.split('\n').filter((line) => line.startsWith('- ')).map((line) => Number(/(?:: |— )\*\*([\d.]+)/u.exec(line)?.[1].replace('.', '')));
const azalan = (values) => values.every((value, index) => index === 0 || values[index - 1] >= value);

/** Sunucunun kayıtlardan bağımsız sayımı: kişinin açık ve terminini geçmiş işleri. */
function gecikenler(seed, sicil) {
  const ids = new Set(seed.taskAssignees.filter((row) => row.Sicil === sicil).map((row) => row.TaskId));
  return seed.tasks.filter((task) => ids.has(task.TaskId) && !task.IsDeleted && task.Status !== 'done' && task.TargetFinish && String(task.TargetFinish).slice(0, 10) < BUGUN);
}

/* ── Baştaki kayıtlar ─────────────────────────────────────── */

test('çok işi olan kişiye geciken işlerinin kesin sayısı ve en uzun gecikenler tek model çağrısıyla verilir', async (t) => {
  const seed = yogunVeri({ takim: 120 });
  const beklenen = gecikenler(seed, P.SELIN).length;
  const { stack, answer } = await sor(t, liste(['tasks.total', 'task.title', 'task.overdueDays'], { assignee: 'me', deadline: 'overdue' }), { sicil: P.SELIN, seed });
  assert.equal(answer.finishReason, 'stop', answer.content);
  assert.equal(stack.provider.calls.length, 1);
  assert.ok(answer.content.includes(`**${beklenen}** gecikmiş`), answer.content);
  const ilk = Number(/en uzun süredir gecikenden başlayarak ilk (\d+) tanesi/u.exec(answer.content)?.[1]);
  assert.ok(ilk >= 10 && ilk < beklenen, answer.content);
  const saved = JSON.parse(stack.db.aiMessageEvidence[0].EvidenceJson);
  assert.equal(saved.resultScope, undefined, 'yalnız başı gösterilen küme sonraki sorunun göndergesi olmaz');
  assert.deepEqual([saved.totalCount, saved.complete], [beklenen, false]);
});

test('yanıta sığan nüfusta kapsam cümlesi kurulmaz', async (t) => {
  const { answer } = await sor(t, liste(['tasks.total', 'task.title', 'task.overdueDays'], { assignee: 'me', deadline: 'overdue' }), { sicil: P.SELIN, seed: yogunVeri({ kisi: 0, proje: 0, takim: 4 }) });
  assert.equal(answer.finishReason, 'stop', answer.content);
  assert.doesNotMatch(answer.content, /ilk \d+ tanesi/u);
});

test('kalabalık ekibin iş yükü ve kişi listesi yanıtsız kalmaz', async (t) => {
  const { stack, answer } = await sor(t, { request: { operation: 'list', metrics: ['person.name', 'tasks.open', 'tasks.overdue'],
    population: { tool: 'rota_workload_summary', collection: 'people' }, filters: { assignee: 'team' } } });
  assert.equal(answer.finishReason, 'stop', answer.content);
  assert.equal(stack.provider.calls.length, 1);
  const [, toplam, ilk] = /Toplam (\d+) kişi[^\n]*ilk (\d+) tanesi/u.exec(answer.content) || [];
  assert.ok(Number(toplam) > 50 && Number(ilk) < Number(toplam), answer.content);
});

test('kapsam cümlesi kesin toplamı, sırayı ve eşitliği söyler; iddiasını kanıtta olmayanla genişletmez', () => {
  const part = { evidenceId: 'R1', collection: 'data.tasks', shown: 20, total: 124, rest: 0, sortedBy: { metric: 'task.overdueDays', order: 'desc' } };
  assert.equal(shownPartSentence(part), 'Bu ölçüte uyan 124 görevden, en uzun süredir gecikenden başlayarak ilk 20 tanesi aşağıda.');
  assert.match(shownPartSentence({ ...part, tied: true }), /Son sıradakiyle aynı değerde başka kayıtlar da var\.$/u);
  assert.match(shownPartSentence({ ...part, collection: 'data.groups', rest: 104 }), /kalan 104 tanesi tek satırda/u);
  assert.equal(shownPartSentence(null), '');
  assert.match(shownPartSentence({ ...part, tied: null, shown: 1 }), /ilk 1 tanesi/);
  assert.doesNotMatch(shownPartSentence({ ...part, tied: null, shown: 1 }), /budur/);
  assert.match(shownPartSentence({ ...part, hours: true }), /kayıtlı plan saatlerine/);
  assert.equal(shownPartSentence({ ...part, tied: true }, { introduced: true }), 'Son sıradakiyle aynı değerde başka kayıtlar da var.', 'kaç kaydın gösterildiği yinelenmez');
  assert.doesNotMatch(shownPartSentence({ ...part, shown: 1 }), /budur/);
  assert.equal(shownPartSentence({ ...part, shown: 1, tied: false }), 'Bu ölçüte uyan 124 görev arasında en uzun süredir geciken görev budur.');
  assert.equal(shownPartSentence({ ...part, shown: 1, tied: true }), 'Bu ölçüte uyan 124 görev arasında en uzun süredir gecikenlerden biri budur; aynı değerde başka kayıtlar da var.');
  assert.match(shownPartSentence({ ...part, shown: 1, sortedBy: null }), /124 görevden.*ilk 1/, 'sırası bilinmeyen tek kayıt birinci sayılmaz');
});

test('baş, yalnız ilk sayfadan ve bilinen toplamdan kurulur; tam koleksiyon baş değildir', () => {
  const kaynak = (ek = {}, satir = 2) => ({ tool: TASK_SEARCH, firstPage: true, envelope: { totalCount: 5, data: { tasks: Array(satir).fill({}) } }, ...ek });
  assert.deepEqual(collectionHead(kaynak(), 'tasks'), { shown: 2, total: 5, rest: 0 });
  assert.equal(collectionHead(kaynak({ firstPage: false }), 'tasks'), null);
  assert.equal(collectionHead(kaynak({}, 5), 'tasks'), null);
  assert.equal(collectionHead(kaynak({}, 0), 'tasks'), null);
  assert.equal(collectionHead(kaynak({ envelope: { data: { tasks: [{}] } } }), 'tasks'), null, 'toplam bilinmiyorsa baş yoktur');
});

test('boyut sınırı satırları oranınca kısaltır: sığan baş gereksiz yere yarılanmaz', () => {
  const rows = Array.from({ length: 50 }, (_, index) => ({ id: index, title: 'Görev adı '.repeat(8) }));
  const envelope = { ok: true, tool: TASK_SEARCH, totalCount: 50, data: { tasks: rows } };
  const sinir = Math.floor(Buffer.byteLength(JSON.stringify(envelope)) * 0.8);
  const { data } = JSON.parse(fitToolResult(envelope, sinir, 'R1'));
  assert.ok(data.tasks.length > 25 && data.tasks.length < 50, String(data.tasks.length));
  assert.deepEqual(data.tasks.map((row) => row.id), rows.slice(0, data.tasks.length).map((row) => row.id));
});

/* ── Sıralama ─────────────────────────────────────────────── */

const KISILER = { filters: { assignee: 'team' }, ad: 'person.name' };
for (const [ad, plan] of Object.entries({
  'kimde en çok gecikme var': sira('rota_workload_summary', 'people', 'tasks.overdue', KISILER),
  'kimin planlanan saati en çok': sira('rota_workload_summary', 'people', 'tasks.plannedHours', KISILER),
  'hangi projede en çok iş bitti': sira('rota_portfolio_summary', 'projects', 'tasks.done', { ad: 'project.name' }),
  'gecikme hangi projelerde toplanıyor': sira('rota_task_analytics', 'groups', 'tasks.overdue', { population: { groupBy: 'project' } }),
  'gecikme hangi kişilerde toplanıyor': sira('rota_task_analytics', 'groups', 'tasks.overdue', { population: { groupBy: 'assignee' }, filters: { assignee: 'team' } }),
  'gecikme hangi birimlerde toplanıyor': sira('rota_task_analytics', 'groups', 'tasks.overdue', { population: { groupBy: 'unit' }, filters: { assignee: 'team' } })
})) {
  test(`sınıra sığmayan nüfusta sıralama tek model çağrısıyla yanıtlanır: ${ad}`, async (t) => {
    const { stack, answer } = await sor(t, plan);
    assert.equal(answer.finishReason, 'stop', answer.content);
    assert.equal(stack.provider.calls.length, 1);
    const degerler = siraDegerleri(answer.content);
    assert.ok(degerler.length >= 5 && azalan(degerler), `${degerler}\n${answer.content}`);
  });
}

test('kişi grubu sıralamasının birincisi kayıtlardan bağımsız sayılan en çok gecikendir', async (t) => {
  const seed = yogunVeri();
  const enCok = Math.max(...seed.people.map((row) => gecikenler(seed, row.Sicil).length));
  const { answer } = await sor(t, sira('rota_task_analytics', 'groups', 'tasks.overdue', { population: { groupBy: 'assignee' }, filters: { assignee: 'team' } }), { seed });
  assert.equal(siraDegerleri(answer.content)[0], enCok, answer.content);
});

test('satır sırası sunucunundur: bayt sınırından önce uygulanır, değeri olmayan sona gider, eşitler aracın sırasını korur', () => {
  const rows = [{ id: 'a', n: 2 }, { id: 'b', n: null }, { id: 'c', n: 5 }, { id: 'd', n: 2 }];
  const values = { olcu: (row) => row.n };
  const sirala = (order, limit = 3) => orderRows(rows, { limit, order: { metric: 'olcu', order }, values });
  assert.deepEqual(sirala('desc').rows.map((row) => row.id), ['c', 'a', 'd', 'b']);
  assert.deepEqual(sirala('asc').rows.map((row) => row.id), ['a', 'd', 'c', 'b']);
  assert.deepEqual(sirala('desc', 4).rows.map((row) => row.id), ['c', 'a', 'd', 'b']);
  assert.deepEqual(sirala('desc', 4).order, { metric: 'olcu', order: 'desc' });
  assert.deepEqual(orderRows(rows, { limit: 1, order: { metric: 'başka', order: 'desc' }, values }).order, null, 'kayıtlı olmayan ölçü sıra kurmaz');
  const { rows: sirali, boundary } = sirala('desc');
  assert.deepEqual(boundary(sirali.slice(0, 2), 'satirlar'), { rankingBoundary: { collection: 'satirlar', metric: 'olcu', order: 'desc', returnedCount: 2, nextValue: 2 } });
  const saat = orderRows([{ h: '9.5' }, { h: '10.25' }], { limit: 1, order: { metric: 'saat', order: 'desc' }, values: { saat: (row) => row.h }, keys: { saat: Number } });
  assert.deepEqual(saat.rows.map((row) => row.h), ['10.25', '9.5'], 'ondalık saat metin olarak karşılaştırılmaz');
});

test('satır sırası modele açılmaz; yalnız istekteki sıralamadan ve ilk sayfa için kurulur', () => {
  assert.ok(getRotaTool('rota_workload_summary').rowOrders.includes('tasks.overdue'));
  assert.ok(!JSON.stringify(toolCatalogForModel()).includes('rowOrder'));
  const request = { operation: 'rank', population: { tool: 'rota_workload_summary' }, rank: { metric: 'tasks.overdue', order: 'desc', limit: 5 } };
  assert.deepEqual(requestRowOrder(request, 'rota_workload_summary', {}), { metric: 'tasks.overdue', order: 'desc' });
  assert.equal(requestRowOrder(request, 'rota_workload_summary', { cursor: 'x' }), null);
  assert.equal(requestRowOrder(request, 'rota_portfolio_summary', {}), null, 'başka aracın okuması sıralanmaz');
  assert.equal(requestRowOrder({ ...request, operation: 'list' }, 'rota_workload_summary', {}), null);
  assert.equal(requestRowOrder({ ...request, rank: { ...request.rank, metric: 'person.name' } }, 'rota_workload_summary', {}), null);
});

test('aynı nüfusun iki ayrı ölçüye göre başı birbirini eskitmez; aynı sıranın yeni okuması eskitir', () => {
  const kaynak = (rowOrder) => ({ tool: 'rota_workload_summary', facets: { assignee: 'team' }, selectors: [], snapshotDimensions: {}, rowOrder });
  const geciken = { metric: 'tasks.overdue', order: 'desc' };
  assert.notEqual(rowKey(kaynak(geciken), 'people'), rowKey(kaynak({ metric: 'tasks.plannedHours', order: 'desc' }), 'people'));
  assert.equal(rowKey(kaynak(geciken), 'people'), rowKey(kaynak({ ...geciken }), 'people'));
  assert.equal(rowKey(kaynak(null), 'people'), rowKey(kaynak(undefined), 'people'));
});

/* ── Kayıtlı kanıt ve yetki ───────────────────────────────── */

test('büyük kanıt verisi sıkıştırılarak saklanır, aynen açılır; bozulan kayıt verisiz ve daha katı kalır', () => {
  const data = { groups: Array.from({ length: 200 }, (_, index) => ({ key: `sicil:${index}`, count: index })) };
  const dataDeflated = deflateEvidenceData(data);
  const kayit = { ok: true, tool: 'rota_task_analytics', data: null, dataOmitted: 'size', dataDeflated };
  const budget = { remainingBytes: Buffer.byteLength(JSON.stringify(data)) };
  assert.deepEqual(restoreEvidenceData(kayit, budget), { ok: true, tool: 'rota_task_analytics', data });
  assert.equal(budget.remainingBytes, 0);
  assert.equal(restoreEvidenceData(kayit, budget).data, null);
  const dar = { remainingBytes: Buffer.byteLength(JSON.stringify(data)) - 1 };
  assert.equal(restoreEvidenceData(kayit, dar).data, null);
  assert.equal(dar.remainingBytes, 0);
  const verisiz = { ok: true, tool: 'rota_task_analytics', data: null, dataOmitted: 'size' };
  for (const bozuk of [dataDeflated.slice(0, -8), `${dataDeflated}AAAA`, 'bozuk', '', 7, deflateEvidenceData([1]), deflateEvidenceData(null)]) {
    assert.deepEqual(restoreEvidenceData({ ...kayit, dataDeflated: bozuk }), verisiz, String(bozuk).slice(0, 20));
  }
  assert.deepEqual(restoreEvidenceData(verisiz), verisiz);
  assert.equal(deflateEvidenceData({ metin: 'a'.repeat(64 * 1024) }), null, 'okunabilecek boyutu aşan veri saklanmaz');
});

const GRUPLU = sira('rota_task_analytics', 'groups', 'tasks.overdue', { population: { groupBy: 'assignee' }, filters: { assignee: 'team' } });

test('kısmi erişimli kişinin çok büyük yanıtı kendisine verilir ve yeniden açılınca yerindedir', async (t) => {
  // Rastgele kimlikler iyi sıkışmaz: kanıt verisi açık metin olarak kayda sığmaz.
  const seed = yogunVeri({ kisi: 0, takim: 260, kimlik: () => randomUUID() });
  const { stack, done, answer } = await sor(t, liste(['tasks.total', 'task.title', 'task.targetFinish'], { assignee: 'me', status: ['todo', 'in_progress'] }), { sicil: P.SELIN, seed });
  assert.equal(answer.finishReason, 'stop', answer.content);
  const saved = JSON.parse(stack.db.aiMessageEvidence[0].EvidenceJson);
  assert.deepEqual([saved.data, saved.dataOmitted, typeof saved.dataDeflated], [null, 'size', 'string']);
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(`${BUGUN}T10:00:00Z`) });
  assert.equal((await loadAssistantConversation(done.conversation.id)).body.messages.at(-1).content, answer.content);
});

test('kalabalık yanıt konuşma yeniden açıldığında da yerindedir; erişim kalkınca metni ve kaynağı gösterilmez', async (t) => {
  const { stack, done, answer } = await sor(t, GRUPLU);
  assert.equal(answer.finishReason, 'stop', answer.content);
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(`${BUGUN}T10:00:00Z`) });
  const yeniden = async () => (await loadAssistantConversation(done.conversation.id)).body.messages.at(-1);
  const acik = await yeniden();
  assert.equal(acik.content, answer.content);
  // Yönetim kapsamı kalkar: kişilerin kimliği artık bu kullanıcıya açık değildir.
  stack.db.executiveScope = [];
  stack.db.projects = stack.db.projects.map((row) => ({ ...row, LeadSicil: P.SELIN }));
  const kapali = await yeniden();
  assert.ok(!kapali.content?.includes('Yoğun Çalışan') && !kapali.content?.includes('Selin'), kapali.content);
  assert.deepEqual(kapali.evidence || [], []);
});

test('sıralama yuvarlanmış oranları, boş projeyi ve başlamamış dönemi ölçü saymaz', async () => {
  const { rankedRowIndexes } = await import('../src/domain/ai/requestContract.js');
  const projects = [[0, 0], [2, 4], [51, 101]].map(([done, total]) => ({ tasks: { done, total, completionRatePercent: total ? 50 : 0 } }));
  for (const [order, expected] of [['asc', 1], ['desc', 2]]) {
    const rank = { metric: 'tasks.completionRatePercent', order, limit: 1 };
    assert.deepEqual(rankedRowIndexes({ rank }, 'rota_portfolio_summary', { data: { projects } }, 'projects'), [expected]);
  }
  const groups = ['2026-11-01', '2026-12-01', '2027-01-01'].map((dateFrom, i) => ({ dateFrom, count: i === 1 ? 2 : 0 }));
  const data = { filters: { dateField: 'createdAt' }, groups };
  assert.deepEqual(rankedRowIndexes({ rank: { metric: 'tasks.total', order: 'asc', limit: 1 } }, 'rota_task_analytics', { today: BUGUN, data }, 'groups'), [0]);
});

test('eksik ekip, eksik saat ve sınır eşitliği birlikte söylenir, grup proje evreni değildir', () => {
  const part = { collection: 'data.people', shown: 1, total: 3, limited: true, hours: true, tied: true };
  assert.match(shownPartSentence(part), /Eksik saatler.*tüm ekibin.*aynı değerde/);
  const single = { collection: 'data.groups', shown: 1, total: 3, tied: false, sortedBy: { metric: 'tasks.todo', order: 'desc' } };
  assert.match(shownPartSentence(single, { groupBy: 'project' }), /Temsil edilen 3 proje.*Yapılacak/);
  assert.match(shownPartSentence({ ...single, sortedBy: { metric: 'task.actualFinish', order: 'desc' } }), /gerçekleşen bitişi/);
  for (const sort of ['priority', 'name_asc', 'title_asc']) assert.match(shownPartSentence({ ...single, collection: 'data.tasks', sortedBy: null, sort }), /sıra/);
});

test('aynı adlı kişiler ilk sayfa kesilmeden önce ayırt edilir', async () => {
  const { distinguishLabels } = await import('../src/server/ai/tools/rota/taskTools.js');
  const people = [9, 3, 6].map(sicil => ({ sicil, name: 'Deniz Adaş' }));
  distinguishLabels(people, 'name', 'sicil');
  assert.deepEqual(people.map(row => row.name), ['Deniz Adaş · 3', 'Deniz Adaş · 1', 'Deniz Adaş · 2']);
});

test('oran sıralamasında proje toplamı ve bilinen ölçü sayısı iki dilde ayrı belirtilir', () => {
  const part = { collection: 'data.projects', shown: 2, population: 30, total: 30, qualified: true,
    sortedBy: { metric: 'tasks.completionRatePercent', order: 'desc' } };
  assert.match(shownPartSentence(part), /Toplam 30 proje\. Ölçüsü belirli kayıtlar arasından .*ilk 2 .*yuvarlanmamış/);
  assert.match(shownPartSentence(part, { locale: 'en' }), /30 projects in total\. Showing the first 2 records .*unrounded/);
  const tam = { ...part, population: 4, total: 3 };
  assert.match(shownPartSentence(tam), /Toplam 4 proje\. Ölçüsü belirli 3 kayıt arasından/);
  assert.match(shownPartSentence(tam, { locale: 'en' }), /4 projects in total\. Showing the first 2 of 3 records/);
});

test('ortak proje ölçüsündeki çelişki yanıtı engeller, istenmeyen gecikme değişikliği engellemez', async () => {
  const { consistentGroupMeasures } = await import('../src/server/ai/assistant/groundedAnswer.js');
  const bolum = (id, metric, group, metrics = [metric]) => ({
    request: { rank: { metric }, metrics }, verdict: { citedIds: [id] },
    entries: [{ id, tool: 'rota_task_analytics', args: { groupBy: 'project' }, payload: { data: { groups: [group] } } }]
  });
  const ilk = { key: 'P0', count: 27, open: 12, done: 15, overdue: 12 };
  const son = { ...ilk, overdue: 11 };
  const uyumlu = (group, metrics) => consistentGroupMeasures([
    bolum('R1', 'tasks.open', ilk, metrics), bolum('R2', 'tasks.done', group, metrics)
  ], BUGUN);
  assert.ok(uyumlu(son));
  assert.equal(uyumlu({ ...son, open: 8, done: 19 }), false);
  const a = bolum('R1', 'tasks.open', ilk);
  const b = bolum('R2', 'tasks.done', { ...son, key: 'P3' });
  a.entries[0].payload.data.totals = { open: 51 };
  b.entries[0].payload.data.totals = { open: 50 };
  assert.equal(consistentGroupMeasures([a, b], BUGUN), false);
  assert.ok(uyumlu(son, ['tasks.open', 'tasks.done']));
  assert.equal(uyumlu(son, ['tasks.overdue']), false);
  assert.equal(uyumlu({ ...son, open: 8, done: 19 }, ['tasks.open', 'tasks.done']), false);
});

test('portföy ve iş yükü sıralamaları aynı kimliğin değişen ölçüsünü yakalar', async () => {
  const { consistentGroupMeasures } = await import('../src/server/ai/assistant/groundedAnswer.js');
  for (const [tool, collection, row] of [
    ['rota_portfolio_summary', 'projects', n => ({ projectId: 'p1', tasks: { open: n } })],
    ['rota_workload_summary', 'people', n => ({ sicil: 123, openTasks: n })]
  ]) {
    const bolum = (id, metric, n) => ({ request: { metrics: [metric], rank: { metric } }, verdict: { citedIds: [id] },
      entries: [{ tool, id, args: {}, payload: { data: { [collection]: [row(n)] } } }] });
    const a = bolum('R1', 'tasks.open', 12);
    assert.ok(consistentGroupMeasures([a, bolum('R2', 'tasks.overdue', 12)], BUGUN));
    assert.equal(consistentGroupMeasures([a, bolum('R2', 'tasks.overdue', 8)], BUGUN), false);
  }
});

test('adaş ayrımı aynı turda kimliğe bağlıdır, kısaltma son ekten sonra da görünür', async () => {
  const { distinguishLabels } = await import('../src/server/ai/tools/rota/taskTools.js');
  const { trackResultText } = await import('../src/server/ai/tools/toolResultText.js');
  const aliases = new Map();
  const ad = 'Deniz Ölçüm';
  const ilk = [{ key: 'sicil:1', label: ad }, { key: 'sicil:2', label: ad.normalize('NFD') }];
  distinguishLabels(ilk, 'label', 'key', aliases, 'assignee');
  const sonra = [2, 3].map(sicil => ({ sicil, name: ad }));
  distinguishLabels(sonra, 'name', 'sicil', aliases, 'assignee');
  assert.notEqual(ilk[0].label, sonra[0].name);
  assert.equal(ilk[1].label.normalize('NFC'), sonra[0].name.normalize('NFC'));
  assert.match(sonra[1].name, / · 3$/);
  const guncel = [{ sicil: 3, name: 'Yeni Ad' }];
  distinguishLabels(guncel, 'name', 'sicil', aliases, 'assignee');
  assert.equal(guncel[0].name, 'Yeni Ad · 3');
  const result = await trackResultText(() => {
    const data = { people: [1, 2].map(sicil => ({ sicil, name: ad.repeat(20) })) };
    distinguishLabels(data.people, 'name', 'sicil');
    return { data };
  });
  assert.ok(result.truncated && result.data.textClipped);
});

test('kesin toplamı bilinmeyen baş sıfır yazılmaz, eksik dönem ve plan saati yönleri açıklanır', () => {
  const part = { collection: 'data.mostConnected', population: null, total: 3, shown: 1, qualified: true };
  assert.doesNotMatch(shownPartSentence(part), /Toplam 0/);
  assert.doesNotMatch(shownPartSentence(part, { locale: 'en' }), /0 tasks|, \./);
  assert.match(shownPartSentence({ ...part, collection: 'data.groups', population: 3, qualified: false, undated: true }), /Tarihi eksik/);
  for (const order of ['asc', 'desc']) {
    const hours = { ...part, collection: 'data.people', population: 5, hours: true, sortedBy: { metric: 'tasks.plannedHours', order } };
    assert.match(shownPartSentence(hours), order === 'asc' ? /en az/ : /en çok/);
    assert.match(shownPartSentence(hours, { locale: 'en' }), order === 'asc' ? /fewest/ : /most/);
  }
});

test('tek satırlı oran sıralamasında projenin adı ve oranı birlikte söylenir', async t => {
  const { answer } = await sor(t, sira('rota_portfolio_summary', 'projects', 'tasks.completionRatePercent', { ad: 'project.name', limit: 1 }));
  assert.equal(answer.finishReason, 'stop', answer.content);
  assert.match(answer.content, /BGS Şube Çalışmaları.*%47/);
});

for (const language of ['tr', 'en']) test(`Kayda sığmayan kanıtın uyarısı yanıt dilini ve teslim ölçümünü korur (${language})`, async t => {
  const { aiTelemetrySnapshot, resetAiTelemetryForTests } = await import('../src/server/ai/aiTelemetry.js');
  resetAiTelemetryForTests();
  const seed = yogunVeri({ kisi: 0, takim: 430, kimlik: () => randomUUID() });
  const { stack, done, answer } = await sor(t, { language, request: { operation: 'value', metrics: ['tasks.total'], population: { tool: TASK_SEARCH },
    filters: { assignee: 'me', status: ['todo', 'in_progress'] } } }, { sicil: P.SELIN, seed });
  const saved = JSON.parse(stack.db.aiMessageEvidence[0].EvidenceJson);
  assert.equal(saved.dataOmitted, 'size');
  assert.equal(saved.dataDeflated, undefined);
  assert.equal(answer.finishReason, 'stop', answer.content);
  assert.match(answer.content, language === 'tr' ? /geçmişten yeniden doğrulanamayabilir/ : /may not be verifiable when reopened/);
  const { disclosed, serverSelected, evidence } = aiTelemetrySnapshot().grounding;
  assert.deepEqual([disclosed, serverSelected, evidence.p50Count], [1, 1, 1]);
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(`${BUGUN}T10:00:00Z`) });
  const onceki = (await loadAssistantConversation(done.conversation.id)).body.messages.at(-1);
  assert.equal(onceki.finishReason, 'unavailable');
  assert.deepEqual(onceki.evidence || [], []);
});

test('kesik ilerleme sıralamasında aynı projedeki aynı başlıklı görevler ayrılır', async t => {
  const seed = yogunVeri({ proje: 0, takim: 40 });
  const gorevler = seed.tasks.filter(row => row.Title.startsWith('Yoğun iş 0-'));
  for (const [i, row] of gorevler.entries()) Object.assign(row, { ProjectId: gorevler[0].ProjectId, Title: 'Haftalık kontrol', Progress: i === 0 ? 90 : 80, Status: 'in_progress' });
  const { answer } = await sor(t, sira(TASK_SEARCH, 'tasks', 'task.progressPercent', { ad: 'task.title', limit: 2, filters: { status: ['in_progress'] } }), { seed });
  assert.equal(answer.finishReason, 'stop', answer.content);
  assert.ok(new Set(answer.content.match(/Haftalık kontrol · \d+/g)).size >= 2, answer.content);
});

test('kesik gerçekleşen başlangıç sıralaması yalnız tarihi bilinen görevlerle sınırlanır', async t => {
  const seed = yogunVeri({ takim: 50 });
  const gorevler = seed.tasks.filter(row => row.Title.startsWith('Yoğun iş 0-'));
  for (const [i, row] of gorevler.entries()) Object.assign(row, { ActualStart: i < 2 ? gun(-i - 1) : null, Status: 'in_progress' });
  const { answer } = await sor(t, sira(TASK_SEARCH, 'tasks', 'task.actualStart', { ad: 'task.title', limit: 1, filters: { status: ['in_progress'] } }), { seed });
  assert.equal(answer.finishReason, 'stop', answer.content);
  assert.match(answer.content, /Ölçüsü belirli/);
});

test('tarihsiz tamamlanmış işler ay sıralamasının kesinliğini sınırlar', async t => {
  const seed = yogunVeri({ takim: 9 });
  seed.tasks.filter(row => row.Title.startsWith('Yoğun iş 3-')).forEach((row, i) => { row.ActualFinish = i < 3 ? '2026-10-05' : i < 5 ? '2026-11-05' : null; });
  const { answer } = await sor(t, sira('rota_task_analytics', 'groups', 'tasks.done', { limit: 1, population: { groupBy: 'date_month' },
    filters: { status: ['done'], dateField: 'actualFinish', dateFrom: '2026-10-01', dateTo: '2026-11-30' } }), { seed });
  assert.equal(answer.finishReason, 'stop', answer.content);
  assert.match(answer.content, /Tarihi eksik görevler/);
});

test('kodsuz adaş projeler tam kapsamda sayfalama öncesi ayrılır', async t => {
  const seed = yogunVeri({ proje: 40 });
  for (const row of seed.projects) Object.assign(row, { ProjectCode: null, ProjectName: 'Ortak Proje' });
  const { answer } = await sor(t, sira('rota_portfolio_summary', 'projects', 'tasks.done', { ad: 'project.name', limit: 2 }), { seed });
  assert.equal(answer.finishReason, 'stop', answer.content);
  assert.ok(new Set(answer.content.match(/Ortak Proje · \d+/g)).size >= 2, answer.content);
});

test('varsayılan iş yükü sırası aynı adlı kişileri ilk sayfada ayırır', async t => {
  const seed = yogunVeri({ kisi: 35 });
  for (const row of seed.people) row.DisplayName = 'Deniz Adaş';
  const { answer } = await sor(t, sira('rota_workload_summary', 'people', 'tasks.open', KISILER), { seed });
  assert.equal(answer.finishReason, 'stop', answer.content);
  assert.ok(new Set(answer.content.match(/Deniz Adaş · \d+/g)).size >= 2, answer.content);
});

test('aynı nüfusta görev ilerlemesi, grup sayısı ve yuvarlanmamış proje oranı değişemez', async () => {
  const { consistentGroupMeasures } = await import('../src/server/ai/assistant/groundedAnswer.js');
  const okuma = (tool, metric, data, args = {}) => ({
    request: { rank: { metric }, metrics: [metric] }, verdict: { citedIds: ['R1'] },
    entries: [{ tool, id: 'R1', args, payload: { totalCount: 40, data } }]
  });
  const gorev = (progressPercent, args) => okuma(TASK_SEARCH, 'task.progressPercent', { tasks: [{ taskId: 'g', progressPercent }] }, args);
  const ilk = gorev(90, { sort: 'planned_start_asc' });
  assert.ok(consistentGroupMeasures([ilk, gorev(90)], BUGUN));
  assert.ok(consistentGroupMeasures([ilk, gorev(20, { assignee: 'me' })], BUGUN));
  assert.equal(consistentGroupMeasures([ilk, gorev(20)], BUGUN), false);
  const grup = groupCount => okuma('rota_task_analytics', 'tasks.open', { groupCount, groups: [] }, { groupBy: 'project' });
  assert.equal(consistentGroupMeasures([grup(35), grup(36)], BUGUN), false);
  const oran = done => okuma('rota_portfolio_summary', 'tasks.completionRatePercent',
    { projects: [{ projectId: 'a', tasks: { total: 201, done, completionRatePercent: 50 } }] });
  assert.equal(consistentGroupMeasures([oran(100), oran(101)], BUGUN), false);
});

test('kısmi kişi sırası yönü açıklar ve eksik tarihler yalnız dönemleri nitelemez', () => {
  for (const order of ['asc', 'desc']) {
    const part = { collection: 'data.people', total: 35, shown: 1, limited: true, sortedBy: { metric: 'tasks.overdue', order } };
    assert.match(shownPartSentence(part), order === 'asc' ? /en az/ : /en çok/);
    assert.match(shownPartSentence(part, { locale: 'en' }), order === 'asc' ? /fewest/ : /most/);
    assert.doesNotMatch(shownPartSentence(part), /aşağıda/);
  }
  const proje = { collection: 'data.groups', total: 20, population: 20, shown: 2, undated: true };
  assert.match(shownPartSentence(proje, { groupBy: 'project' }), /bu sıralamayı/);
  assert.match(shownPartSentence(proje, { groupBy: 'assignee', locale: 'en' }), /this ranking/);
});

test('tek satırda seçilen adaş projenin adını kodu tamamlar', async t => {
  const seed = yogunVeri({ proje: 35 });
  seed.projects.forEach((row, i) => Object.assign(row, { ProjectName: 'Ortak Platform', ProjectCode: `KOD${i}` }));
  const { answer } = await sor(t, sira('rota_portfolio_summary', 'projects', 'tasks.completionRatePercent', { ad: 'project.name', limit: 1 }), { seed });
  assert.equal(answer.finishReason, 'stop', answer.content);
  assert.match(answer.content, /KOD\d+ · Ortak Platform/);
});

test('aracın kendi sırasında da aynı başlıklı görevler ayırt edilir', async t => {
  const seed = yogunVeri({ proje: 0, takim: 40 });
  const gorevler = seed.tasks.filter(row => row.Title.startsWith('Yoğun iş 0-'));
  for (const [i, row] of gorevler.entries()) Object.assign(row, { ProjectId: gorevler[0].ProjectId, Title: 'Haftalık kontrol',
    TargetFinish: gun(i - 80), Progress: [90, 99][i] ?? 10, Status: 'in_progress' });
  const secim = { ad: 'task.title', limit: 2, filters: { status: ['in_progress'] } };
  const { answer } = await sor(t, { ...sira(TASK_SEARCH, 'tasks', 'task.progressPercent', secim),
    additionalRequests: [sira(TASK_SEARCH, 'tasks', 'task.targetFinish', { ...secim, order: 'asc' }).request] }, { seed });
  assert.equal(answer.finishReason, 'stop', answer.content);
  const etiketler = answer.content.match(/Haftalık kontrol · \d+/g);
  assert.equal(etiketler?.length, 4, answer.content);
  assert.notEqual(etiketler[0], etiketler[1]);
  assert.deepEqual(etiketler.slice(2), etiketler.slice(0, 2).reverse());
});

test('ikinci projedeki gerçek ad önceki bölümde başka kişiye verilen etiketi devralamaz', async () => {
  const { distinguishLabels } = await import('../src/server/ai/tools/rota/taskTools.js');
  for (const ad of ['Ali Veli · 2', 'Ali Veli', 'Farklı Kişi']) {
    const tur = new Map();
    const goster = rows => {
      distinguishLabels(rows, 'label', 'key', tur, 'assignee');
      return rows.map(row => row.label);
    };
    const ilk = goster([1, 2].map(i => ({ key: 'sicil:' + i, label: 'Ali Veli' })));
    const ikinci = goster([{ key: 'sicil:3', label: ad }, { key: 'sicil:2', label: 'Ali Veli' }]);
    assert.deepEqual(ilk, ['Ali Veli · 1', 'Ali Veli · 2']);
    assert.equal(ikinci[1], ilk[1]);
    assert.ok(!ilk.includes(ikinci[0]));
    if (ad === 'Farklı Kişi') assert.equal(ikinci[0], ad);
    assert.deepEqual(goster([{ key: 'sicil:3', label: ad }]), [ikinci[0]]);
  }
});

test('iki proje sıralamasında gerçek son ek önceki projenin kişi etiketini değiştirmez', async t => {
  const seed = yogunVeri({ proje: 2, kisi: 3, takim: 18 });
  const projeler = seed.projects.slice(-2);
  const kisiler = seed.people.slice(-3);
  kisiler.forEach((row, i) => { row.DisplayName = i === 2 ? 'Ali Veli · 2' : 'Ali Veli'; });
  const isler = seed.tasks.filter(row => row.Title.startsWith('Yoğun iş 0-'));
  seed.tasks = isler;
  seed.taskAssignees = isler.map((row, i) => {
    row.ProjectId = projeler[i < 9 ? 0 : 1].ProjectId;
    return { TaskId: row.TaskId, Sicil: kisiler[i < 5 ? 0 : i < 15 ? 1 : 2].Sicil };
  });
  const [request, ek] = projeler.map(row => ({
    ...sira('rota_task_analytics', 'groups', 'tasks.overdue', { population: { groupBy: 'assignee' }, limit: 2 }).request,
    entities: [{ type: 'project', text: row.ProjectName }]
  }));
  const message = `${projeler[0].ProjectName} ve ${projeler[1].ProjectName} projelerinde en çok gecikmiş görevi olan ikişer kişi kim?`;
  const { answer } = await sor(t, { request, additionalRequests: [ek] }, { seed, message });
  assert.equal(answer.finishReason, 'stop', answer.content);
  assert.match(answer.content, /Ali Veli · 2[^\n]*4[\s\S]*Ali Veli · 2[^\n]*6[\s\S]*Ali Veli · 2 · 3[^\n]*3/);
});

test('ayrık sıralama başlarının doğrulanmış uçları aynı nüfusta ters düşemez', async () => {
  const { consistentGroupMeasures } = await import('../src/server/ai/assistant/groundedAnswer.js');
  const uc = (order, fark, args = {}) => ({
    request: { operation: 'rank', metrics: ['task.progressPercent'], rank: { metric: 'task.progressPercent', order, limit: 2 },
      population: { tool: TASK_SEARCH, collection: 'tasks' } },
    entries: [{ id: 'R1', tool: TASK_SEARCH, args, payload: { totalCount: 60, complete: false, truncated: true,
      data: { tasks: Array.from({ length: 20 }, (_, i) => ({ taskId: order + i,
        progressPercent: fark == null ? null : fark + (order === 'asc' ? 1 + Math.floor(i / 2) : 30 - Math.floor(i / 2)) })) } } }],
    verdict: { citedIds: ['R1'] }
  });
  for (const ters of [false, true]) {
    const uyum = (a, b) => consistentGroupMeasures(ters ? [b, a] : [a, b], BUGUN);
    const buyuk = uc('desc', 0);
    assert.ok(uyum(buyuk, uc('asc', 0)));
    assert.ok(uyum(buyuk, uc('asc', null)));
    assert.ok(uyum(buyuk, uc('asc', 50, { assignee: 'me' })));
    assert.equal(uyum(buyuk, uc('asc', 50)), false);
    assert.equal(uyum(buyuk, uc('asc', 25)), false);
    assert.equal(uyum(buyuk, uc('asc', 15)), false);
    const esit = [uc('asc', 0), uc('desc', 0)];
    for (const bolum of esit) for (const row of bolum.entries[0].payload.data.tasks) row.progressPercent = 30;
    assert.ok(uyum(...esit));
  }
});

for (const ters of [false, true]) for (const degisti of [false, true]) test(`Proje ayırıcıları ve ölçüleri araçlar arasında tutarlıdır (ters sıra: ${ters}, değişim: ${degisti})`, async t => {
  const seed = yogunVeri({ proje: 35, kisi: 0, takim: 35 });
  seed.projects = seed.projects.slice(-35);
  for (const row of seed.projects) Object.assign(row, { ProjectName: 'Ortak Proje', ProjectCode: null });
  seed.tasks = seed.tasks.filter(row => row.Title.startsWith('Yoğun iş ')).slice(0, 117);
  seed.tasks.forEach((row, i) => {
    row.ProjectId = seed.projects[i < 25 ? 1 : i < 50 ? 2 : 3 + (i % 32)].ProjectId;
    row.Status = i < 12 || (i >= 25 && i < 35) || i >= 50 ? 'planned' : 'done';
  });
  seed.taskAssignees = seed.tasks.map(row => ({ TaskId: row.TaskId, Sicil: P.SELIN }));
  const bolumler = [
    sira('rota_portfolio_summary', 'projects', 'tasks.open', { ad: 'project.name', limit: 2 }).request,
    sira('rota_task_analytics', 'groups', 'tasks.done', { population: { groupBy: 'project' }, limit: 2 }).request
  ];
  if (ters) bolumler.reverse();
  const beforeSend = db => {
    db.queryBarrier = { released: Promise.resolve(), entered: 0, match(sql) {
      if (sql.includes(ters ? 'rota-ai-tool:portfolio' : 'rota-ai-tool:task-facts')) {
        for (const row of db.tasks.slice(0, 4)) row.Status = 'done';
      }
      return false;
    } };
  };
  const { answer } = await sor(t, { request: bolumler[0], additionalRequests: bolumler.slice(1) },
    { seed, beforeSend: degisti ? beforeSend : undefined });
  if (degisti) {
    assert.equal(answer.finishReason, 'unavailable', answer.content);
    assert.doesNotMatch(answer.content, /Ortak Proje/);
    return;
  }
  assert.equal(answer.finishReason, 'stop', answer.content);
  const adlar = [...answer.content.matchAll(/Ortak Proje · \d+/g)].map(m => m[0]);
  assert.equal(adlar.length, 4, answer.content);
  assert.notEqual(adlar[0], adlar[1]);
  assert.deepEqual(adlar.slice(0, 2), adlar.slice(2).reverse());
});

test('aynı görevin çok değerli sorumlu alanı bütün sıralama başlarında tutarlı kalır', async () => {
  const { consistentGroupMeasures } = await import('../src/server/ai/assistant/groundedAnswer.js');
  const okuma = (metric, names, goster = true) => ({
    request: { metrics: goster ? [metric, 'task.assignees'] : [metric], rank: { metric } }, verdict: { citedIds: ['R1'] },
    entries: [{ tool: TASK_SEARCH, id: 'R1', args: {}, payload: { totalCount: 40, data: {
      tasks: [{ taskId: 'g', progressPercent: 90, plannedFinish: BUGUN,
        ...(names ? { assignees: names.map((name, sicil) => ({ sicil, name })) } : {}) }]
    } } }]
  });
  const uyum = (a, b, goster) => consistentGroupMeasures([
    okuma('task.progressPercent', a, goster), okuma('task.plannedFinish', b, goster)
  ], BUGUN);
  const adlar = ['Seda', 'Mehmet Demir'];
  assert.ok(uyum(adlar, [...adlar].reverse()));
  assert.equal(uyum(adlar, [...adlar, adlar[0]]), false);
  assert.ok(uyum([], []));
  assert.ok(uyum(adlar, ['Seda', 'Yeni Soyadı'], false));
  assert.equal(uyum(adlar, ['Seda', 'Yeni Soyadı']), false);
  assert.equal(uyum(adlar, ['Seda']), false);
  assert.equal(uyum([], undefined), false);
});

for (const ters of [false, true]) test(`Kodlu proje ve aynı metinli kodsuz proje farklı liderler olarak saklanır (ters sıra: ${ters})`, async t => {
  const seed = yogunVeri({ proje: 2, kisi: 0, takim: 10 });
  seed.projects = seed.projects.slice(-2);
  Object.assign(seed.projects[0], { ProjectCode: 'PX', ProjectName: 'Ortak' });
  Object.assign(seed.projects[1], { ProjectCode: null, ProjectName: 'PX · Ortak' });
  seed.tasks = seed.tasks.slice(-38);
  seed.tasks.forEach((row, i) => {
    row.ProjectId = seed.projects[i < 13 ? 0 : 1].ProjectId;
    row.Status = i === 12 || i >= 23 ? 'done' : 'planned';
  });
  seed.taskAssignees = seed.tasks.map(row => ({ TaskId: row.TaskId, Sicil: P.SELIN }));
  const istekler = [
    sira('rota_portfolio_summary', 'projects', 'tasks.open', { ad: 'project.name', limit: 1 }).request,
    sira('rota_task_analytics', 'groups', 'tasks.done', { population: { groupBy: 'project' }, limit: 1 }).request
  ];
  if (ters) istekler.reverse();
  const { answer, done } = await sor(t, { language: ters ? 'en' : 'tr', request: istekler[0], additionalRequests: istekler.slice(1) }, { seed });
  assert.equal(answer.finishReason, 'stop', answer.content);
  const adlar = answer.content.match(/PX · Ortak · \d+/g);
  assert.deepEqual(adlar, ters ? ['PX · Ortak · 2', 'PX · Ortak · 1'] : ['PX · Ortak · 1', 'PX · Ortak · 2'], answer.content);
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(`${BUGUN}T10:00:00Z`) });
  const kayit = (await loadAssistantConversation(done.conversation.id)).body.messages.at(-1);
  assert.equal(kayit.content, answer.content);
});

for (const layout of ['list', 'table']) test(`Ayrı sıralama başlarında proje kodu korunur (${layout})`, async t => {
  const seed = yogunVeri({ proje: 35, kisi: 0, takim: 30 });
  seed.projects = seed.projects.slice(-35);
  Object.assign(seed.projects[0], { ProjectCode: 'PX', ProjectName: 'Ortak' });
  Object.assign(seed.projects[1], { ProjectCode: null, ProjectName: 'Ortak' });
  seed.tasks = seed.tasks.slice(-120);
  seed.tasks.forEach((row, i) => {
    const proje = i < 13 ? 0 : i < 29 ? 1 : i < 40 ? 2 : i < 54 ? 3 : 4 + i % 31;
    row.ProjectId = seed.projects[proje].ProjectId;
    row.Status = i === 12 || (i >= 14 && i < 29) || proje === 3 ? 'done' : 'planned';
  });
  seed.taskAssignees = seed.tasks.map(row => ({ TaskId: row.TaskId, Sicil: P.SELIN }));
  const bolumler = [
    sira('rota_portfolio_summary', 'projects', 'tasks.open', { ad: 'project.name', limit: 2 }).request,
    sira('rota_task_analytics', 'groups', 'tasks.done', { population: { groupBy: 'project' }, limit: 2 }).request
  ].map(request => ({ ...request, layout }));
  if (layout === 'table') bolumler.reverse();
  const { answer } = await sor(t, { language: layout === 'list' ? 'tr' : 'en', request: bolumler[0], additionalRequests: bolumler.slice(1) }, { seed });
  assert.equal(answer.finishReason, 'stop', answer.content);
  assert.match(answer.content, /PX · Ortak[^\n]*12/);
  assert.match(answer.content, layout === 'list' ? /\*\*Ortak\*\*[^\n]*15/ : /\| Ortak \| 15 /);
});

for (const ters of [false, true]) test(`Başların birleşimi kesin sayıya ve görünür kaynaklara uyar (ters sıra: ${ters})`, async () => {
  const { consistentGroupMeasures } = await import('../src/server/ai/assistant/groundedAnswer.js');
  const oku = (id, tool, metrics, data, args = {}, totalCount = 50) => ({
    request: { metrics }, entries: [{ id, tool, args, payload: { data, totalCount } }], verdict: { citedIds: [id] }
  });
  const uyum = (a, b, yetki) => consistentGroupMeasures(ters ? [b, a] : [a, b], BUGUN, yetki);
  const gorev = (taskId, progressPercent, args) => oku('R1', TASK_SEARCH, ['task.status', 'task.progressPercent'],
    { tasks: [{ taskId, progressPercent, status: 'done' }] }, args, 1);
  const ilk = gorev('a', 80);
  assert.ok(uyum(ilk, gorev('a', 80, { textFields: ['description'] })));
  assert.equal(uyum(ilk, gorev('a', 70, { textFields: ['description'] })), false);
  const notlu = description => oku('R3', TASK_SEARCH, ['task.note'],
    { tasks: [{ taskId: 'a', progressPercent: 80, status: 'done', description }] }, { textFields: ['description'] }, 1);
  assert.ok(uyum(ilk, notlu('Bilgi')));
  assert.equal(consistentGroupMeasures([notlu('Bilgi'), ilk, notlu(null)], BUGUN), false);
  assert.equal(uyum(ilk, gorev('b', 80)), false);
  assert.ok(uyum(ilk, gorev('b', 80, { assignee: 'me' })));
  const analiz = oku('R2', 'rota_task_analytics', ['tasks.open'], { totals: { open: 1, done: 0 }, groups: [] }, { groupBy: 'project' }, 1);
  assert.equal(uyum(ilk, analiz), false);
  assert.ok(uyum(ilk, analiz, [{ id: 'R1', authorizationEpoch: 'a' }, { id: 'R2', authorizationEpoch: 'b' }]));
  const portfoy = open => oku('R1', 'rota_portfolio_summary', ['project.name'], { totals: { open }, projects: [] });
  assert.ok(uyum(portfoy(1), analiz));
  assert.equal(uyum(portfoy(2), analiz), false);
  const isler = openTasks => oku('R1', 'rota_workload_summary', ['person.name'], { people: [{ sicil: 18, openTasks }] });
  assert.equal(uyum(isler(3), isler(4)), false);
  const kisi = oku('R2', 'rota_task_analytics', ['tasks.open'], { groups: [{ key: 'sicil:18', open: 3 }] },
    { groupBy: 'assignee', status: ['todo', 'in_progress'] });
  assert.ok(uyum(isler(3), kisi));
  assert.equal(uyum(isler(4), kisi), false);
});

for (const baslik of ['Günlük kontrol', 'G'.repeat(158)]) test(`Görev adının ayırıcısı tam listeyi bozmaz (uzunluk ${baslik.length})`, async t => {
  const seed = yogunVeri({ kisi: 0, proje: 0, takim: 2 });
  seed.tasks = seed.tasks.slice(-2);
  seed.tasks[0].Title = baslik;
  seed.tasks[1].Title = baslik.replace(' ', '   ');
  const { stack, answer } = await sor(t, liste(['task.title', 'task.status'], {}), { seed });
  assert.equal(answer.finishReason, 'stop', answer.content);
  const saved = JSON.parse(stack.db.aiMessageEvidence.at(-1).EvidenceJson);
  assert.deepEqual([saved.totalCount, saved.complete, saved.truncated], [2, true, false]);
  assert.equal(new Set(saved.data.tasks.map(row => row.title.replace(/\s+/g, ' '))).size, 2);
  assert.deepEqual(saved.resultScope.taskIds, saved.data.tasks.map(row => row.taskId));
});

test('Grafikte kodlu proje başlığındaki ayırıcı ikinci kez eklenmez', async () => {
  const { chartLabels } = await import('../src/domain/ai/verifiedTableCharts.js');
  const satir = (projectCode, ad) => ({ title: projectCode + ' · ' + ad, entries: [{ fact: { semantic: { row: { projectCode } } } }] });
  const adlar = ['ABC · '.repeat(13) + 'A', 'ABC · '.repeat(12) + 'B'];
  assert.deepEqual(chartLabels([satir('ABC', adlar[0]), satir('ABC · ABC', adlar[1])], 'tr'), adlar);
});

test('İki dilde ilk satırların seçimi, saat kaydı sayısı ve yuvarlanmamış oran açıklanır', () => {
  const metin = (metric, locale) => shownPartSentence({ collection: 'data.projects', population: 35, total: 35,
    shown: 2, qualified: true, sortedBy: { metric, order: 'desc' } }, { locale });
  assert.match(metin('tasks.withPlannedHours', 'tr'), /görev sayısı/);
  assert.match(metin('tasks.withPlannedHours', 'en'), /tasks with recorded planned hours/);
  assert.match(metin('tasks.completionRatePercent', 'tr'), /yuvarlanmamış/);
  assert.match(metin('tasks.completionRatePercent', 'en'), /unrounded/);
});

test('Gecikme ölçüsü olmayan görevler sıralama nüfusuna katılmaz', async t => {
  const seed = yogunVeri({ kisi: 0, proje: 0, takim: 60 });
  seed.tasks = seed.tasks.slice(-60);
  seed.tasks.forEach((task, i) => Object.assign(task, { Status: 'in_progress', Progress: 30, TargetFinish: gun(i < 50 ? -i - 1 : 3) }));
  const { answer } = await sor(t, sira(TASK_SEARCH, 'tasks', 'task.overdueDays', { ad: 'task.title', order: 'asc', limit: 1 }), { seed });
  assert.equal(answer.finishReason, 'stop', answer.content);
  assert.match(answer.content, /Ölçüsü belirli/);
  assert.doesNotMatch(answer.content, /60 görev arasında/);
});

test('Sıkıştırılmış satırlar ortak sayfayı doldurunca eski ileti kendi sınırında açılır', async () => {
  const { loadConversationEvidence } = await import('../src/server/ai/assistant/conversationStore.js');
  const { TOOL_LIMITS } = await import('../src/server/ai/tools/toolLimits.js');
  const data = { metin: 'a'.repeat(15000) };
  const boy = Buffer.byteLength(JSON.stringify(data));
  const row = { ToolName: TASK_SEARCH, SummaryJson: null, EvidenceOmitted: false, EvidenceJson: JSON.stringify({
    tool: TASK_SEARCH, data: null, dataOmitted: 'size', dataDeflated: deflateEvidenceData(data),
    authorizationEpoch: 'a'.repeat(64), authorizationPopulation: { v: 1, complete: true, tasks: {} }
  }) };
  const adet = Math.floor(TOOL_LIMITS.maxHistoryInflatedBytes / boy) + 1;
  const ids = Array.from({ length: Math.ceil(adet / 12) }, () => randomUUID());
  const rows = Array.from({ length: adet }, (_, i) => ({ ...row, MessageId: ids[Math.floor(i / 12)], Ordinal: i % 12 + 1 }));
  const read = (items, messageId = null) => loadConversationEvidence({
    request: () => ({ input() { return this; }, query: async () => ({ recordsets: [[{ KnownSicil: 1, EvidenceReady: 1 }], items] }) })
  }, P.B, { conversationId: randomUUID(), messageId, maxEvidence: 1600 });
  const page = await read(rows);
  assert.deepEqual([...page.deferredMessages], [ids[0]]);
  assert.equal(page.authorizationByMessage.get(ids[0]).at(-1).parsedPayload.data, null);
  const single = await read(rows.slice(0, 12), ids[0]);
  assert.equal(single.deferredMessages.size, 0);
  assert.ok(single.authorizationByMessage.get(ids[0]).every(item => !item.unverifiable && item.parsedPayload.data.metin === data.metin));
});

for (const ters of [false, true]) test(`Kesin dağılım ve kapsam aynı görevlerin görünen satırlarıyla tutarlıdır (ters sıra: ${ters})`, async () => {
  const { consistentGroupMeasures } = await import('../src/server/ai/assistant/groundedAnswer.js');
  const oku = (id, tool, metrics, data, args = {}, complete = true) => ({
    request: { operation: 'list', metrics, population: { tool } }, verdict: { citedIds: [id] },
    entries: [{ id, tool, args, payload: { complete, truncated: !complete, totalCount: 40, data } }]
  });
  const satir = taskId => ({ taskId, title: 'Gerçek ad', status: 'in_progress', priority: 'high', progressPercent: 50 });
  const listele = (rows, args) => oku('R1', TASK_SEARCH, ['task.status', 'task.priority', 'task.progressPercent'], { tasks: rows }, args);
  const a = satir('a');
  const b = satir('b');
  const ilk = listele([a, b]);
  const denetle = (son, once = ilk, yetki) => consistentGroupMeasures(ters ? [son, once] : [once, son], BUGUN, yetki);
  const ozet = todo => oku('R2', 'rota_task_analytics', ['tasks.total', 'tasks.open', 'tasks.todo'], { totals: { open: 2, todo } });
  assert.ok(denetle(ozet(0)));
  assert.ok(denetle(ozet(undefined)));
  assert.equal(denetle(ozet(2)), false);
  const dagilim = (n, tam = true) => oku('R2', 'rota_task_analytics', ['tasks.total'], {
    groupCount: 2, groups: [{ key: 'low', count: 40 - n }, ...(n ? [{ key: 'high', count: n }] : [])]
  }, { groupBy: 'priority' }, tam);
  assert.ok(denetle(dagilim(2)));
  assert.ok(denetle(dagilim(1), listele([a, a])));
  assert.equal(denetle(dagilim(1)), false);
  const eksik = dagilim(0, false);
  assert.ok(denetle(eksik));
  const tam = dagilim(0);
  tam.entries[0].payload.data.groupCount = 1;
  assert.equal(denetle(tam), false);
  assert.ok(denetle(tam, listele([a], { assignee: 'me' })));
  const okuTek = degisim => oku('R2', TASK_SEARCH, ['task.progressPercent'], { tasks: [{ ...a, ...degisim }] });
  assert.equal(denetle(okuTek({ title: 'Yeni ad' })), false);
  const diger = okuTek({ title: 'Görünmeyen ad' });
  diger.verdict.presentation = { facts: [{ evidenceId: 'R2', fact: { field: 'totalCount' } }] };
  assert.ok(denetle(diger));
  const ad = name => ({ projectId: 'p', name });
  assert.equal(denetle(okuTek({ project: ad('Yeni') }), listele([{ ...a, project: ad('Eski') }])), false);
  const proje = (id, name) => oku(id, 'rota_portfolio_summary', ['tasks.open'], { projects: [{ projectId: 'p', name }] });
  assert.equal(denetle(proje('R2', 'Yeni'), proje('R1', 'Eski')), false);
  const taskReferences = Array.from({ length: 40 }, (_, i) => ({ taskId: [a.taskId, b.taskId][i] ?? String(i), projectId: 'p' }));
  const kanit = (id, epoch) => ({ id, authorizationEpoch: id, taskReferences,
    scopedAuthorization: { version: 1, epoch, projectIds: ['p'], taskIds: null } });
  const yetki = [kanit('R1', 'ortak'), kanit('R2', 'ortak')];
  const degisti = okuTek({ progressPercent: 33 });
  assert.ok(denetle(okuTek({}), ilk, yetki));
  assert.equal(denetle(degisti, ilk, yetki), false);
  assert.equal(denetle(ozet(2), ilk, yetki), false);
  assert.ok(denetle(degisti, ilk, [yetki[0], kanit('R2', 'farklı')]));
  assert.ok(denetle(degisti, ilk, [yetki[0], { ...yetki[1], scopedAuthorization: null }]));
  assert.ok(denetle(degisti, ilk, [yetki[0], { ...yetki[1], taskReferences: taskReferences.with(5, { taskId: 'farklı', projectId: 'p' }) }]));
});

test('Ayırıcı için kısalan ara ad başka kaydın gerçek adını kesik göstermez, kaynak kırpması korunur', async () => {
  const { distinguishLabels } = await import('../src/server/ai/tools/rota/taskTools.js');
  const { trackResultText, dataText } = await import('../src/server/ai/tools/toolResultText.js');
  for (const [kind, limit] of [['project', 160], ['assignee', 120], ['task', 160]]) for (const uzun of [true, false]) {
    const sonuc = await trackResultText(() => {
      const rows = [1, 2].map(id => ({ id, name: dataText('A'.repeat(limit + (uzun ? 2 : -2)), limit) }));
      const gercekAd = 'A'.repeat(limit - 5) + '…';
      rows.push({ id: 3, name: dataText(gercekAd, limit) });
      distinguishLabels(rows, 'name', 'id', new Map(), kind, limit);
      assert.equal(rows[2].name, gercekAd);
      assert.equal(rows[0].name, gercekAd + ' · 1');
      assert.notEqual(rows[0].name, rows[1].name);
      return { data: { rows }, complete: true, truncated: false };
    });
    assert.deepEqual([sonuc.complete, sonuc.truncated], [!uzun, uzun]);
  }
});

test('Tek satırlık kısmi liste okuru aşağıdaki bir kayda göndermez', () => {
  for (const locale of ['tr', 'en']) for (const totalStated of [true, false]) {
    const metin = shownPartSentence({ collection: 'data.tasks', shown: 1, total: 75 }, { locale, totalStated });
    assert.doesNotMatch(metin, /aşağı|below/iu);
    assert.match(metin, /1/);
    if (!totalStated) assert.match(metin, /75/);
  }
});
