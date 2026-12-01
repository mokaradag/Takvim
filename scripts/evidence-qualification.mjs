/**
 * Bilgin ICE-2 — canlı kanıt kartı nitelendirmesi (geliştirme aracı; `npm test` bu dosyayı çalıştırmaz).
 *
 *   PLANNER_CLAUDE_MODEL=claude-haiku-5-5 PLANNER_CLAUDE_EFFORT=low PLANNER_CLAUDE_THINKING=allow \
 *   PLANNER_CLAUDE_LOG=cagri.jsonl PLANNER_CLAUDE_MAX_CALLS=60 PLANNER_CLAUDE_MAX_UNCACHED=250000 \
 *   EVIDENCE_QUALIFICATION_OUT=rapor.json EVIDENCE_QUALIFICATION_RECORD=kayit.json node --test scripts/evidence-qualification.mjs
 *
 * ICE-3: `ice3` veri kümesi ve ICE-3 soru kümesinin vakaları (i01…) eklendi; her canlı yanıtın her kart satırı ayrıca bağımsız kâhinle
 * (test/helpers/evidenceOracle.mjs) ham sentetik veriye karşı denetlenir ve vakanın yapısal nüfus beklentisi (varsa) doğrulanır.
 * Varsayılan seçim değişmedi (ICE-2 vakaları); ICE-3 vakaları EVIDENCE_QUALIFICATION_CASES ile seçilir.
 *
 * Planlayıcı ve yanıt düzeni modeldir (uçtan uca, sentetik veri ve vakanın profili). Her canlı yanıtın kanıt kartı kapsamı
 * belirlenimci sınamayla aynı kurallarla ölçülür (test/helpers/evidenceCoverage.mjs): yanlış bağ ve gerekçesiz bağsız görev
 * sayısı sıfır olmalıdır. Model çağrısı, belirteç ve düşünme bağdaştırıcının kaydından (PLANNER_CLAUDE_LOG) okunur. Derin
 * modele devir modele gitmez ve başarısızlık sayılır. EVIDENCE_QUALIFICATION_CASES=id,… alt küme seçer. Kayıt dosyası canlı
 * yanıtları (yalnızca sentetik veri) görsel kabul ve gerileme için yeniden oynatmaya saklar; depoya eklenmez.
 */
import { configuredPlannerModel } from './planner-model-adapter.mjs';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { captureConsole } from '../test/helpers/aiStack.mjs';
import { businessDate } from '../src/domain/calendar/businessDate.js';
import { uiRunDay } from './ui-acceptance/uiSeed.mjs';
import { NOW } from '../test/helpers/aiToolFixtures.mjs';
import { canonicalStatus } from '../test/helpers/aiToolSql.mjs';
import { analysisBenchmarkSeed, BENCH_PROFILES } from '../test/helpers/analysisBenchmarkSeed.mjs';
import { executiveBenchmarkSeed, EXEC_PROFILES } from '../test/helpers/executiveBenchmarkSeed.mjs';
import { temporalBenchmarkSeed, TEMPORAL_PROFILES } from '../test/helpers/temporalBenchmarkSeed.mjs';
import { ice3QualificationSeed, ICE3_PROFILES } from '../test/helpers/ice3QualificationSeed.mjs';
import { descriptorOracleProblems, oracleView } from '../test/helpers/evidenceOracle.mjs';
import { accountAnswer, claimNumber, descriptorCardSelections, descriptorCitationIds, descriptorProblems, fixtureTaskExpectation, ice3ExpectationProblems, qualificationPresentation, qualificationTerminalOutcomes, qualificationTurn, recordQualificationTurn, selectEvidenceCases, taskClaimProblems } from '../test/helpers/evidenceCoverage.mjs';
import { temporalViolations, temporalPopulationViolations } from '../test/helpers/temporalScenario.mjs';
import { expectedAnalysisLayers, phase4eConversation, turnViolations } from '../test/helpers/phase4eScenario.mjs';
import { qualificationProvider } from './answer-composition-qualification.mjs';
import { normalizeEvidenceCards } from '../src/domain/ai/evidenceCards.js';

const load = (name) => JSON.parse(readFileSync(new URL(`../test/fixtures/${name}`, import.meta.url), 'utf8'));
const analysis = load('bilgin-analysis-benchmark.json');
const executive = load('bilgin-executive-benchmark.json');
const temporal = load('bilgin-temporal-benchmark.json');
const ice3 = load('bilgin-ice3-qualification.json');

const SEEDS = Object.freeze({
  analysis: { seed: analysisBenchmarkSeed, profiles: BENCH_PROFILES },
  executive: { seed: executiveBenchmarkSeed, profiles: EXEC_PROFILES },
  temporal: { seed: temporalBenchmarkSeed, profiles: TEMPORAL_PROFILES },
  ice3: { seed: ice3QualificationSeed, profiles: ICE3_PROFILES }
});

/**
 * Katmanlı, risk odaklı seçim (16 soru): karmaşık çok bölümlü analiz, kişi ve proje kanıtı, oran, dönem karşılaştırması,
 * eğilim, teslim ufku, kilometre taşı, İngilizce yanıt ve iki basit temel soru. Basit sorular sahibinin kümesinde yoktur; kısa
 * ve açık oldukları için burada tanımlanır (sentetik veri, B profili).
 */
const pick = (list, id) => list.find((item) => item.id === id);
export const LIVE_CASES = Object.freeze([
  ...['o01', 'o02', 'o11', 'o19'].map((id) => ({ id, data: 'analysis', ...pick(analysis.original, id) })),
  ...['g01', 'g09', 'g31', 'g45'].map((id) => ({ id, data: 'executive', ...pick(executive.scenarios, id) })),
  ...['t12', 't13', 't14', 't24', 't36', 't53'].map((id) => ({ id, data: 'temporal', ...pick(temporal.targeted, id) })),
  { id: 's01', data: 'executive', profile: 'B', direct: 'own-overdue', text: 'Kaç gecikmiş görevim var?' },
  { id: 's02', data: 'executive', profile: 'B', direct: 'team-done', text: 'Ekibimde kaç tamamlanmış görev var?' },
  // ICE-3: soru kümesinden temsilî ve hedefli vakalar (i01…); vakanın verisi kendi tohumudur (ice3 ya da temporal).
  ...[['i01', 'q01'], ['i02', 'q02'], ['i03', 'q04'], ['i04', 'q06'], ['i05', 'q14'], ['i06', 'q21'], ['i07', 'q71'], ['i08', 'q17'], ['i09', 'q26'], ['i10', 'q31'],
    ['i11', 'q44'], ['i12', 'q47'], ['i13', 'q33'], ['i14', 'q32'], ['i15', 'q61'], ['i16', 'q40'], ['i17', 'q41'], ['i18', 'q12'], ['i19', 'q24'], ['i20', 'q69']]
    .map(([id, source]) => {
      const item = pick(ice3.scenarios, source);
      const base = item.variantOf ? pick(ice3.scenarios, item.variantOf) : null;
      return { ...item, expect: { ...base?.expect, ...item.expect }, id, source, data: item.seed === 'temporal' ? 'temporal' : 'ice3',
        ice3: true, text: item.text || item.turns.at(-1).text };
    })
]);

const selected = selectEvidenceCases(LIVE_CASES, process.env.EVIDENCE_QUALIFICATION_CASES ?? LIVE_CASES.filter((item) => !item.ice3).map((item) => item.id).join(','));
const summary = { model: configuredPlannerModel(), effort: process.env.PLANNER_CLAUDE_EFFORT || null,
  thinkingAllowed: process.env.PLANNER_CLAUDE_THINKING === 'allow',
  expected: selected.length, attempted: 0, passed: 0, failed: 0, skipped: 0, rounds: 0, escalations: 0,
  results: selected.map(item => ({ id: item.id, status: 'koşulmadı' })) };
const recorded = [];

/** Basit sorularda beklenen üyelik, araç çıktısına başvurmadan sentetik veri üzerinden kurulur. */
function directPopulation(item, seed, sicil, today) {
  if (!item.direct) return null;
  const people = new Set(item.direct === 'own-overdue' ? [sicil] : seed.executiveScope
    .filter(row => row.ManagerSicil === sicil && row.EmployeeSicil !== sicil).map(row => row.EmployeeSicil));
  const assigned = new Set(seed.taskAssignees.filter(row => people.has(row.Sicil)).map(row => row.TaskId));
  return seed.tasks.filter(task => assigned.has(task.TaskId) && (item.direct === 'own-overdue'
    ? canonicalStatus(task.Status) !== 'done' && task.TargetFinish && String(task.TargetFinish).slice(0, 10) < today
    : canonicalStatus(task.Status) === 'done')).map(task => task.TaskId);
}

for (const [index, item] of selected.entries()) {
  test(`canlı kanıt kapsamı ${item.id}: ${item.text.slice(0, 70)}`, async (t) => {
    const entry = summary.results[index];
    entry.status = 'denendi';
    summary.attempted += 1;
    const problems = entry.problems = [];
    const rounds = [];
    const turns = entry.turns = [];
    const replay = { id: item.id, data: item.data, profile: item.profile, turns: [] };
    recorded.push(replay);
    const routing = { planner: true, dry: false, escalations: 0 };
    try {
      const today = item.ice3 ? ice3.today : item.data === 'temporal' ? temporal.today : item.data === 'executive' ? executive.today : process.env.UI_RUN_DAY ? uiRunDay() : businessDate(NOW);
      const seed = SEEDS[item.data].seed(today);
      const sicil = SEEDS[item.data].profiles[item.profile];
      const names = new Set([...seed.people.map(person => person.DisplayName), ...seed.projects.map(project => project.ProjectName), ...seed.tasks.map(task => task.Title)].filter(Boolean));
      const expectedIds = directPopulation(item, seed, sicil, today);
      const provider = qualificationProvider(rounds, { provider: 'claude', routing, expectedModel: summary.model });
      const consoleLines = captureConsole(t);
      const { ask } = phase4eConversation(t, { sicil, seed, provider, now: new Date(`${today}T09:00:00Z`) });
      const view = item.ice3 ? oracleView({ seed, sicil, today }) : null;
      const earlierClaims = [];
      const turnOptions = { ...(item.detail ? { detail: item.detail } : {}), includeText: item.includeText === true };
      for (const [turnIndex, turn] of (item.turns || []).slice(0, -1).entries()) {
        const traceStart = consoleLines.length;
        const earlier = await ask({ text: turn.text }, turnOptions);
        const content = String(earlier.answer.content || '');
        const finish = earlier.answer.finishReason;
        const cards = earlier.done.evidenceCards || null;
        recordQualificationTurn(replay, turnIndex + 1, { text: turn.text, content, finish, evidenceCards: cards });
        if (!view) continue;
        const normalized = cards ? normalizeEvidenceCards(cards) : null;
        const turnProblems = [...descriptorProblems(content, cards), ...descriptorOracleProblems(normalized, view, earlier.evidence, descriptorCitationIds(content, normalized), descriptorCardSelections(content, normalized)).problems];
        const expectedClaim = fixtureTaskExpectation({ evidence: earlier.evidence, seed, sicil, today });
        const claims = accountAnswer({ content, cards, finish, names, expectedClaim });
        turnProblems.push(...ice3ExpectationProblems({ expect: turn.expect || {}, finish, cards: normalized, evidence: earlier.evidence, view, content, claims }));
        turns.push(qualificationTurn(finish, claims, cards, consoleLines.slice(traceStart)));
        earlierClaims.push(...claims.map(claim => ({ ...claim, turn: turnIndex + 1 })));
        problems.push(...turnProblems.map(problem => `tur ${turnIndex + 1}: ${problem}`));
      }
      const traceStart = consoleLines.length;
      const result = await ask({ text: item.text }, turnOptions);
      const content = String(result.answer.content || '');
      const finish = result.answer.finishReason;
      const cards = result.done.evidenceCards || null;
      recordQualificationTurn(replay, item.turns?.length || 1, { text: item.text, content, finish, evidenceCards: cards }, true);
      const expected = item.ice3 ? {} : item.expect || {};
      const analysisPlan = item.ice3 ? null : item.plan?.analysis;
      problems.push(...descriptorProblems(content, cards));
      if (item.ice3) {
        const normalizedCards = cards ? normalizeEvidenceCards(cards) : null;
        problems.push(...descriptorOracleProblems(normalizedCards, view, result.evidence, descriptorCitationIds(content, normalizedCards), descriptorCardSelections(content, normalizedCards)).problems.map(problem => `kâhin: ${problem}`));
      } else if (item.data === 'temporal') problems.push(...temporalViolations(result, expected, { includeText: item.includeText === true }),
        ...temporalPopulationViolations(result, analysisPlan, seed, expected));
      else {
        const planned = analysisPlan && finish === 'stop' ? expectedAnalysisLayers(analysisPlan, seed) : null;
        if (planned) problems.push(...planned.problems);
        problems.push(...turnViolations(result, {
          ...(planned ? { scope: analysisPlan.scope, layers: planned.layers } : {}), ...expected
        }, { live: true }));
      }
      if (item.direct && finish === 'stop') {
        const wanted = item.direct === 'own-overdue' ? 'me' : 'team';
        const reads = result.evidence.filter(row => ['rota_task_analytics', 'rota_task_search'].includes(row.tool));
        if (!reads.length || reads.some(row => row.data?.filters?.assignee !== wanted
          || row.data.filters.projectId || row.data.filters.personSicil || row.data.filters.dateFrom || row.data.filters.dateTo)) {
          problems.push('doğrudan sorunun sorumlu kapsamı tutulmadı');
        }
      }
      const directClaim = claim => expectedIds && claim.category === 'taskCount'
        && (item.direct === 'own-overdue' ? /gecikmiş/i : /tamamlanmış|tamamlandı/i).test(`${claim.before}${claim.after}`);
      const fromFixture = fixtureTaskExpectation({ evidence: result.evidence, seed, sicil, today, taskPopulations: expected.taskPopulations });
      const claims = accountAnswer({ content, cards, finish, names,
        expectedClaim: claim => directClaim(claim) ? { taskIds: expectedIds } : fromFixture(claim) });
      if (item.ice3) problems.push(...ice3ExpectationProblems({ expect: item.expect, finish,
        cards: cards ? normalizeEvidenceCards(cards) : null, evidence: result.evidence, view, content, claims }));
      const allClaims = [...earlierClaims, ...claims];
      if (expectedIds && !claims.some(claim => directClaim(claim) && claimNumber(claim.text) === expectedIds.length
        && (expectedIds.length === 0 ? !claim.bound : claim.identityVerified))) problems.push('istenen görev sayısı ve üyeliği doğrulanmadı');
      if (finish === 'stop') problems.push(...taskClaimProblems(claims, expected));
      if (!item.ice3 && finish === 'stop' && (!content.trim() || !result.evidence.length || !/【R\d+】/u.test(content))) problems.push('kanıtlı yanıt yok');
      if (finish === 'stop' && !item.ice3 && !claims.some(claim => ['taskCount', 'entityCount', 'percent'].includes(claim.category))) problems.push('beklenen sayısal iddia eksik');
      const finalTurn = qualificationTurn(finish, claims, cards, consoleLines.slice(traceStart));
      turns.push({ ...finalTurn, final: true });
      entry.finish = finish;
      entry.presentation = finalTurn.presentation;
      entry.compositionRejected = turns.some(turn => turn.compositionRejected)
        || rounds.some(round => round.purpose === 'compose' && round.infrastructure);
      entry.cards = turns.reduce((sum, turn) => sum + turn.cards, 0);
      entry.anchors = turns.reduce((sum, turn) => sum + turn.anchors, 0);
      entry.taskCounts = { identityVerified: allClaims.filter(claim => claim.category === 'taskCount' && claim.membership === 'tam').length,
        previewIdentityVerified: allClaims.filter(claim => claim.category === 'taskCount' && claim.membership === 'önizleme').length,
        bound: allClaims.filter(claim => claim.category === 'taskCount' && ['doğru-bağlı', 'biçim-doğrulandı'].includes(claim.result)).length,
        shapeOnly: allClaims.filter(claim => claim.category === 'taskCount' && claim.result === 'biçim-doğrulandı').length,
        justified: allClaims.filter(claim => claim.category === 'taskCount' && claim.result === 'gerekçeli-bağsız').length,
        missing: allClaims.filter(claim => claim.category === 'taskCount' && claim.result === 'beklenmedik-bağsız').length };
      entry.wrong = allClaims.filter(claim => claim.result === 'yanlış-bağlı').map(({ text, reason, turn }) => ({ text, reason, ...(turn ? { turn } : {}) }));
      entry.missing = allClaims.filter(claim => claim.result === 'beklenmedik-bağsız').map(({ text, sentence, turn }) => ({ text, sentence, ...(turn ? { turn } : {}) }));
      assert.equal(rounds.some(round => round.infrastructure && round.purpose !== 'compose'), false, 'planlayıcı altyapı hatası');
      assert.equal(routing.escalations, 0, 'derin modele devir nitelendirmeye girmez');
      if (!item.ice3) assert.equal(finish, expected.finish || 'stop', 'vaka beklenen biçimde tamamlanmalı');
      assert.deepEqual(entry.problems, [], 'sorunun kapsamı ve beklenen ölçüler doğrulanmalı');
      assert.deepEqual(entry.wrong, [], 'yanlış bağlı iddia olmamalı');
      assert.deepEqual(entry.missing, [], 'gerekçesiz bağsız görev sayısı olmamalı');
      entry.status = 'geçti';
    } catch (error) {
      entry.status = 'kaldı';
      entry.error = error.code || error.name;
      throw error;
    } finally {
      entry.rounds = rounds.map(round => ({ purpose: round.purpose, finish: round.finish ?? null, thinking: round.usage?.thinking ?? null,
        infrastructure: round.infrastructure || null }));
      entry.escalations = routing.escalations;
      summary.rounds += rounds.length;
      summary.escalations += routing.escalations;
    }
  });
}

test.after(() => {
  summary.passed = summary.results.filter(row => row.status === 'geçti').length;
  summary.skipped = summary.results.filter(row => row.status === 'koşulmadı').length;
  summary.failed = summary.expected - summary.passed - summary.skipped;
  summary.terminalOutcomes = qualificationTerminalOutcomes(summary.results);
  summary.presentation = qualificationPresentation(summary.results);
  if (process.env.EVIDENCE_QUALIFICATION_OUT) writeFileSync(process.env.EVIDENCE_QUALIFICATION_OUT, JSON.stringify(summary, null, 1));
  if (process.env.EVIDENCE_QUALIFICATION_RECORD) writeFileSync(process.env.EVIDENCE_QUALIFICATION_RECORD, JSON.stringify(recorded, null, 1));
  assert.equal(summary.attempted, summary.expected, 'seçilen vakaların tamamı çalışmalı');
  assert.equal(summary.passed, summary.expected, 'seçilen vakaların tamamı geçmeli');
});
