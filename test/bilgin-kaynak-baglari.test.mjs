import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { captureConsole, loadAssistantConversation, sendTurn } from './helpers/aiStack.mjs';
import { phase4eConversation } from './helpers/phase4eScenario.mjs';

const { getSqlPool } = await import('../src/server/db/pool.js');
const { TOOL_LIMITS } = await import('../src/server/ai/tools/toolLimits.js');

const question = {
  text: 'Portföyün durum dağılımını göster.',
  plan: { intent: 'rota', language: 'tr', analysis: { scope: 'projects', focus: ['status', 'projects'] } }
};

test('aynı turun teslimi güncel yetki, yanıt metni ve doğrulanan kaynak konumları gerektirir', async t => {
  const logs = captureConsole(t);
  const { ask, stack } = phase4eConversation(t);
  const { done, answer } = await ask(question);
  const conversationId = done.conversation.id;
  const [user, stored] = stack.db.aiConversationMessages;
  const history = async () => (await loadAssistantConversation(conversationId)).body.messages.at(-1);
  const replay = async () => {
    const result = await sendTurn({ turnId: user.ClientTurnId, conversationId, message: question.text });
    const delivered = result.events.find(event => event.event === 'done')?.data;
    assert.equal(delivered?.replayed, true, result.text);
    assert.equal(delivered.evidenceCards, undefined);
    assert.doesNotMatch(result.text, /sourcePositions|evidenceCards|cardPopulation/);
    return delivered.assistantMessage;
  };
  const saved = await history();
  assert.ok(saved.sourceLinks?.length);
  assert.equal(saved.sourceLinks.length, done.evidenceCards.anchors.length);
  assert.deepEqual(saved.evidence, answer.evidence);
  assert.deepEqual((await replay()).sourceLinks, saved.sourceLinks);
  assert.equal(answer.sourceLinks, undefined);
  const row = stack.db.aiMessageEvidence.find(entry => JSON.parse(entry.SummaryJson).sourcePositions);
  const { sourcePositions, ...summary } = JSON.parse(row.SummaryJson);
  assert.ok(row.SummaryJson.length <= 4000);
  assert.doesNotMatch(JSON.stringify(saved), /sourcePositions|evidenceCards|cardPopulation/);
  const original = stored.Content;
  stored.Content += '!';
  assert.equal((await replay()).sourceLinks, undefined);
  assert.equal((await history()).sourceLinks, undefined);
  stored.Content = original.replace('【R2】', '【R1】');
  assert.notEqual(stored.Content, original);
  assert.equal((await history()).rotaData, false);
  stored.Content = original;
  const [first] = sourcePositions.positions;
  for (const positions of [[[first[0], first[1] === 'R1' ? 'R2' : 'R1'], ...sourcePositions.positions.slice(1)], [first, first], [[-1, 'R1']], [[0, 'R16']], [[0, 'R1', 'R1']]]) {
    row.SummaryJson = JSON.stringify({ ...summary, sourcePositions: { ...sourcePositions, positions } });
    const invalid = await replay();
    assert.equal(invalid.sourceLinks, undefined);
    assert.deepEqual(invalid.evidence, saved.evidence);
  }
  for (const invalid of [null, {}, { positions: [first], digest: 'bozuk' }]) {
    row.SummaryJson = JSON.stringify({ ...summary, sourcePositions: invalid });
    for (const answer of [await replay(), await history()]) {
      assert.notEqual(answer.rotaData, true);
      assert.equal(answer.sourceLinks, undefined);
      assert.deepEqual(answer.evidence, saved.evidence);
    }
  }
  for (const [positions, expected] of [[[[4000, 'R1']], true], [[[0, 'R16']], false]]) {
    const digest = createHash('sha256').update(JSON.stringify([original, positions])).digest('hex');
    row.SummaryJson = JSON.stringify({ ...summary, sourcePositions: { positions, digest } });
    for (const answer of [await replay(), await history()]) {
      assert.equal(answer.rotaData === true, expected);
      assert.equal(answer.sourceLinks, undefined);
      assert.deepEqual(answer.evidence, saved.evidence);
    }
  }
  row.SummaryJson = JSON.stringify(summary);
  for (const answer of [await replay(), await history()]) {
    assert.equal(answer.rotaData, true);
    assert.equal(answer.sourceLinks, undefined);
  }
  // Önceki biçimdeki konumlar da aynı son yetki denetimine tabidir.
  row.EvidenceJson = JSON.stringify({ ...JSON.parse(row.EvidenceJson), sourcePositions });
  assert.deepEqual((await replay()).sourceLinks, saved.sourceLinks);
  stack.db.projectAccess = [];
  stack.db.taskAssignees = [];
  for (const denied of [await replay(), await history()]) {
    assert.equal(denied.sourceLinks, undefined);
    assert.deepEqual(denied.evidence, []);
    assert.notEqual(denied.rotaData, true);
  }
  assert.doesNotMatch(logs.join('\n'), /sourcePositions|sourceLinks/);
});

test('kaynak konumları ortak kanıt bütçesi tam doluyken eski yanıt için ek sayfa gerektirmez', async t => {
  captureConsole(t);
  const { ask, stack } = phase4eConversation(t);
  const turns = [];
  for (let i = 0; i < 3; i += 1) {
    const result = await ask(question);
    assert.doesNotMatch(JSON.stringify(result.inputs.map(input => input.messages)), /sourcePositions|sourceLinks/);
    turns.push(result);
    const rows = stack.db.aiMessageEvidence.filter(row => row.MessageId.toLowerCase() === result.answer.id);
    const template = rows.at(-1);
    const { sourcePositions: _positions, ...summary } = JSON.parse(template.SummaryJson);
    for (let ordinal = rows.length + 1; ordinal <= 12; ordinal += 1) {
      stack.db.aiMessageEvidence.push({ ...template, Ordinal: ordinal, SummaryJson: JSON.stringify({ ...summary, id: 'R' + ordinal }) });
    }
  }
  const rows = stack.db.aiMessageEvidence;
  let remaining = TOOL_LIMITS.maxHistoryEvidenceBytes / 2;
  for (const [index, row] of rows.entries()) {
    const size = Math.floor(remaining / (rows.length - index));
    const payload = { ...JSON.parse(row.EvidenceJson), padding: '' };
    assert.equal(payload.sourcePositions, undefined);
    payload.padding = 'x'.repeat(size - JSON.stringify(payload).length);
    row.EvidenceJson = JSON.stringify(payload);
    assert.ok(row.EvidenceJson.length <= 32000);
    remaining -= row.EvidenceJson.length;
  }
  assert.equal(remaining, 0);
  const pool = await getSqlPool();
  const request = pool.request.bind(pool);
  let pages = 0;
  t.mock.method(pool, 'request', () => {
    const value = request();
    const query = value.query.bind(value);
    value.query = sql => {
      if (sql.includes('AS EvidenceReady')) pages += 1;
      return query(sql);
    };
    return value;
  });
  const opened = await loadAssistantConversation(turns[0].done.conversation.id);
  assert.equal(pages, 1);
  const answers = opened.body.messages.filter(message => message.role === 'assistant');
  assert.equal(answers.length, turns.length);
  for (const [index, saved] of answers.entries()) {
    assert.equal(saved.content, turns[index].answer.content);
    assert.ok(saved.sourceLinks?.length);
  }
  // Tek bayt çifti fazlası en eski yanıtı kendi sayfasına taşır.
  const row = rows.find(item => item.MessageId.toLowerCase() === answers[0].id && JSON.parse(item.SummaryJson).sourcePositions);
  const { sourcePositions, ...plain } = JSON.parse(row.SummaryJson);
  row.EvidenceJson += ' ';
  for (const [summary, grounded, linked] of [[plain, true, false], [{ ...plain, sourcePositions: null }, false, false], [{ ...plain, sourcePositions }, true, true]]) {
    pages = 0;
    row.SummaryJson = JSON.stringify(summary);
    const loaded = await loadAssistantConversation(turns[0].done.conversation.id);
    const answer = loaded.body.messages.find(item => item.id === answers[0].id);
    assert.equal(pages, 2);
    assert.equal(answer.rotaData, grounded);
    assert.equal(Boolean(answer.sourceLinks?.length), linked);
    assert.deepEqual(answer.evidence, answers[0].evidence);
  }
});

test('konum kaydı dolu özeti kısaltmaz ve kanıt yükünü değiştirmez', async () => {
  const { createEvidenceLedger } = await import('../src/server/ai/tools/evidenceLedger.js');
  const ledger = createEvidenceLedger();
  const field = '"'.repeat(80);
  const sourcePositions = { digest: 'a'.repeat(64), positions: Array.from({ length: 96 }, (_, index) => [1000 + index, 'R1', 'R2']) };
  for (const full of [true, true, false]) {
    const id = ledger.register({ tool: 'rota_task_search', populationReferences: [], kind: 'task-list', label: '"'.repeat(120),
      generatedAt: '2026-09-29T21:30:00.000Z', highlights: full ? Array(6).fill(field + ': ' + field) : [] });
    ledger.attachPayload(id, '{}');
  }
  const ids = ['R1', 'R2', 'R3'];
  const before = ledger.persistable(ids);
  const rows = ledger.persistable(ids, { sourcePositions });
  assert.deepEqual(rows.slice(0, 2), before.slice(0, 2));
  assert.equal(rows[2].evidenceJson, before[2].evidenceJson);
  assert.deepEqual(JSON.parse(rows[2].summaryJson), { ...JSON.parse(before[2].summaryJson), sourcePositions });
  assert.ok(rows.every(row => row.summaryJson.length <= 4000));
  assert.deepEqual(ledger.persistable(ids.slice(0, 2), { sourcePositions }), before.slice(0, 2));
});

test('Sıra başvuruları eklendiğinde görev kökeni kayıpsız sıkışır', async () => {
  const { createEvidenceLedger } = await import('../src/server/ai/tools/evidenceLedger.js');
  const { decodeAuthorizationPopulation } = await import('../src/server/ai/tools/evidenceAuthorization.js');
  const ledger = createEvidenceLedger();
  const populationReferences = Array.from({ length: 1162 }, (_, i) => ({
    taskId: '20000000-0000-4000-8000-' + String(i + 1).padStart(12, '0'),
    projectId: '10000000-0000-4000-8000-100000000001'
  }));
  const id = ledger.register({ tool: 'rota_task_search', populationReferences, authorizationEpoch: 'a'.repeat(64), kind: 'task-list', label: 'İlk görevler',
    generatedAt: '2026-09-29T21:30:00.000Z', highlights: [] });
  const tasks = populationReferences.slice(0, 20).map(({ taskId }) => ({ taskId, title: 'Görev' }));
  const payload = { evidenceId: id, data: { tasks, filters: {} }, truncated: true, complete: false };
  const kaydet = displayed => ledger.persistable([id], { displayed })[0].evidenceJson;
  ledger.attachPayload(id, JSON.stringify(payload));
  payload.data.filters.text = 'a'.repeat(31500 - kaydet().length);
  ledger.attachPayload(id, JSON.stringify(payload));
  const references = tasks.slice(0, 10).map(({ taskId }, ordinal) => ({ taskId, ordinal }));
  assert.ok(kaydet().length + JSON.stringify(references).length > 32000);
  const metin = kaydet({ evidenceId: id, references });
  assert.ok(metin.length <= 32000);
  const saved = JSON.parse(metin);
  assert.deepEqual(saved.clarificationContext, references);
  assert.equal(saved.resultScope, undefined);
  assert.deepEqual(decodeAuthorizationPopulation(saved.authorizationPopulation), populationReferences);
});
