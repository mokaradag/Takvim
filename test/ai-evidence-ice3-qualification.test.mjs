/**
 * Bilgin ICE-3 — endüstriyel nitelendirme soru kümesi (Aşama A: belirlenimci, model çağrısı yok).
 *
 * test/fixtures/bilgin-ice3-qualification.json içindeki Türkçe senaryolar (temel, iş yükü, proje ve örgüt, dönemsel, analitik,
 * yönetici, doğal Türkçe çeşitlilik, takip soruları ve sınır durumları) altın planla ÜRETİMDEKİ asistan hizmetinden geçer:
 * yetki, araçlar, canlı nüfus kaydı, sunucu ve model düzeni (belirlenimci kapsayan düzen), son yetki doğrulaması ve teslim.
 * Planlayıcı ve düzen turları benzetimdir; bu sınama canlı model nitelendirmesi DEĞİLDİR.
 *
 * Her turda üç bağımsız denetim uygulanır:
 *   1. Tanımlayıcı istemcinin katı doğrulamasından geçer ve her çapa teslim edilen metnin aynı kalın düğümündedir.
 *   2. Bağımsız kâhin (test/helpers/evidenceOracle.mjs) her kart satırını ham sentetik veriyle karşılaştırır: görünürlük, başlık,
 *      proje, durum, gecikme, termin, sorumlular; tonlu görev kartında ölçüye uymayan satır olamaz.
 *   3. Kalın iddia muhasebesi (test/helpers/evidenceCoverage.mjs): yanlış bağ ve gerekçesiz bağsız görev sayısı sıfırdır.
 * Senaryonun yapısal beklentisi varsa (ör. "kendi gecikmiş görevleri" nüfusu) teslim edilen kartlardan biri o nüfusun KESİN
 * büyüklüğünü taşımalı ve satırları o nüfusa ait olmalıdır. Çeşitlilik vakaları aynı planın farklı söyleyişleridir ve temel
 * vakayla aynı kart tanımlayıcısını üretmelidir (kanıt yolu soru metnine bağlı değildir).
 *
 * Rapor: ICE3_QUALIFICATION_OUT=rapor.json node --test test/ai-evidence-ice3-qualification.test.mjs (yalnızca sentetik veri).
 */
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import test from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { phase4eConversation } from './helpers/phase4eScenario.mjs';
import { ICE3_PROFILES, ice3QualificationSeed } from './helpers/ice3QualificationSeed.mjs';
import { temporalBenchmarkSeed } from './helpers/temporalBenchmarkSeed.mjs';
import { descriptorOracleProblems, oracleScope, oracleView } from './helpers/evidenceOracle.mjs';
import { accountAnswer, descriptorCitationIds, descriptorProblems, fixtureTaskExpectation, ice3ExpectationProblems } from './helpers/evidenceCoverage.mjs';

const { normalizeEvidenceCards, hasBindingMarks } = await import('../src/domain/ai/evidenceCards.js');

const corpus = JSON.parse(readFileSync(new URL('./fixtures/bilgin-ice3-qualification.json', import.meta.url), 'utf8'));
const TODAY = corpus.today;
const SEEDS = Object.freeze({ ice3: ice3QualificationSeed, temporal: temporalBenchmarkSeed });
const DATE_KEYS = new Set(['dateFrom', 'dateTo', 'compareFrom', 'compareTo']);
const relativeDay = (value) => {
  const match = /^T([+-]\d+)?$/.exec(value);
  return match ? new Date(Date.parse(`${TODAY}T00:00:00Z`) + Number(match[1] || 0) * 86400000).toISOString().slice(0, 10) : value;
};
const resolve = (plan) => JSON.parse(JSON.stringify(plan), (key, value) => (DATE_KEYS.has(key) && typeof value === 'string' ? relativeDay(value) : value));
/** Görünen metinde yön denetimi ve C0 denetim karakteri (satır sonu ve sekme dışında) bulunmamalıdır. */
const UNSAFE_VISIBLE = /[\p{Bidi_Control}\u0000-\u0008\u000b\u000c\u000e-\u001f]/u;
/** Kart tanımlayıcısının söyleyişten bağımsız biçimi: üretim anı dışında bütün alanlar. */
const shape = descriptor => descriptor ? { ...descriptor, cards: descriptor.cards.map(({ generatedAt, ...card }) => card) } : null;

const report = corpus.scenarios.map(({ id, category }) => ({ id, category, turns: [], status: 'koşulmadı', problems: [] }));
const scenarios = new Map(corpus.scenarios.map(item => [item.id, item]));

test('ICE-3 soru kümesi en az 60 senaryo ve her zorunlu kategoriyi içerir', () => {
  assert.ok(corpus.scenarios.length >= 60, `senaryo sayısı ${corpus.scenarios.length}`);
  const categories = new Set(corpus.scenarios.map((item) => item.category));
  for (const category of ['temel', 'iş-yükü', 'proje-örgüt', 'dönemsel', 'analitik', 'yönetici', 'çeşitlilik', 'sınır']) {
    assert.ok(categories.has(category), `kategori eksik: ${category}`);
  }
  assert.equal(new Set(corpus.scenarios.map((item) => item.id)).size, corpus.scenarios.length, 'senaryo kimlikleri tekil olmalı');
});

async function* scenarioTurns(t, item, seed) {
  const expect = item.expect || {};
  const sicil = ICE3_PROFILES[item.profile];
  // The provider requests clarification only after the real lookup returned ambiguous task candidates.
  const planner = expect.ambiguousTask ? (input, turn) => {
    const reads = input.messages.filter(message => message.role === 'tool').map(message => JSON.parse(message.content));
    const lookup = reads.find(row => row.tool === 'rota_task_search' && row.data?.titleResolution === 'ambiguous');
    return lookup ? { type: 'reply', text: JSON.stringify({ kind: 'clarification' }) }
      : { type: 'tool-calls', calls: [{ name: 'rota_plan', arguments: turn.plan }] };
  } : null;
  const { ask } = phase4eConversation(t, { sicil, seed, now: new Date(`${TODAY}T09:00:00Z`), planner });
  const turns = item.turns || [{ text: item.text, plan: item.plan }];
  for (const [index, turn] of turns.entries()) {
    const result = await ask({ text: turn.text, plan: resolve(turn.plan) }, item.detail ? { detail: item.detail } : {});
    yield { index, count: turns.length, result };
  }
}

for (const [scenarioIndex, item] of corpus.scenarios.entries()) {
  test(`ICE-3 nitelendirme ${item.id} (${item.category}): ${(item.text || item.turns[0].text).slice(0, 70)}`, async (t) => {
    const entry = report[scenarioIndex];
    entry.status = 'denendi';
    const problems = entry.problems;
    t.after(() => {
      if (entry.status === 'denendi') {
        entry.status = 'kaldı';
        if (!problems.length) problems.push('senaryo doğrulama tamamlanmadan durdu');
      }
    });
    const seed = SEEDS[item.seed](TODAY);
    const sicil = ICE3_PROFILES[item.profile];
    const view = oracleView({ seed, sicil, today: TODAY });
    const names = new Set([...seed.people.map((person) => person.DisplayName), ...seed.projects.map((project) => project.ProjectName), ...seed.tasks.map((task) => task.Title)].filter(Boolean));
    const expect = item.expect || {};
    let last = null;
    for await (const { index, count, result } of scenarioTurns(t, item, seed)) {
      const content = String(result.answer.content || '');
      const finish = result.answer.finishReason;
      const raw = result.done.evidenceCards || null;
      const cards = raw ? normalizeEvidenceCards(raw) : null;
      const prefix = count > 1 ? `tur ${index + 1}: ` : '';
      if (hasBindingMarks(content)) problems.push(`${prefix}teslim edilen metin işaret taşıyor`);
      problems.push(...descriptorProblems(content, raw).map((problem) => `${prefix}${problem}`));
      // Bağımsız kâhin: her kart satırı ham sentetik veriyle aynıdır.
      const oracle = descriptorOracleProblems(cards, view, result.evidence, descriptorCitationIds(content, cards));
      problems.push(...oracle.problems.map((problem) => `${prefix}kâhin: ${problem}`));
      // Kalın iddia muhasebesi (yanlış bağ ve gerekçesiz bağsız görev sayısı yok).
      const expectedClaim = fixtureTaskExpectation({ evidence: result.evidence, seed, sicil, today: TODAY });
      const claims = accountAnswer({ content, cards: raw, finish, names, expectedClaim });
      for (const claim of claims.filter((value) => value.result === 'yanlış-bağlı')) problems.push(`${prefix}yanlış bağ: ${claim.text} — ${claim.reason}`);
      for (const claim of claims.filter((value) => value.result === 'beklenmedik-bağsız')) problems.push(`${prefix}gerekçesiz bağsız görev sayısı: ${claim.text} — ${claim.sentence}`);
      const turnExpect = index === count - 1 ? expect : item.turns[index].expect || {};
      problems.push(...ice3ExpectationProblems({ expect: turnExpect, finish, cards, evidence: result.evidence, view, content, claims })
        .map(problem => `${prefix}${problem}`));
      if (UNSAFE_VISIBLE.test(content)) problems.push(`${prefix}görünen yanıt metninde denetim ya da yön karakteri var`);
      const kinds = {};
      for (const card of cards?.cards || []) kinds[card.kind] = (kinds[card.kind] || 0) + 1;
      entry.turns.push({ finish, anchors: cards?.anchors.length || 0, cards: cards?.cards.length || 0, kinds, oracleItems: oracle.items,
        claims: claims.reduce((sum, claim) => { const key = `${claim.category}|${claim.result}`; sum[key] = (sum[key] || 0) + 1; return sum; }, {}),
        ...(process.env.ICE3_QUALIFICATION_TEXT ? { content } : {}) });
      last = cards ? shape(raw) : null;
    }
    if (item.variantOf) {
      const base = scenarios.get(item.variantOf);
      assert.ok(base, `temel vaka bulunamadı: ${item.variantOf}`);
      t.mock.timers.reset();
      let descriptor = null;
      for await (const { result } of scenarioTurns(t, base, SEEDS[base.seed](TODAY))) {
        descriptor = shape(result.done.evidenceCards);
      }
      if (!isDeepStrictEqual(last, descriptor)) problems.push(`söyleyiş çeşitlemesi temel vakadan farklı kart üretti (${item.variantOf})`);
    }
    assert.deepEqual(problems, [], 'senaryo nitelendirmesi');
    entry.status = 'geçti';
  });
}

test.after(() => {
  if (!process.env.ICE3_QUALIFICATION_OUT) return;
  const totals = {};
  const kinds = {};
  let anchors = 0;
  let cards = 0;
  let oracleItems = 0;
  for (const entry of report) {
    for (const turn of entry.turns) {
      anchors += turn.anchors;
      cards += turn.cards;
      oracleItems += turn.oracleItems;
      for (const [key, count] of Object.entries(turn.claims)) totals[key] = (totals[key] || 0) + count;
      for (const [key, count] of Object.entries(turn.kinds)) kinds[key] = (kinds[key] || 0) + count;
    }
  }
  writeFileSync(process.env.ICE3_QUALIFICATION_OUT, JSON.stringify({ scenarios: report.length, passed: report.filter((entry) => entry.status === 'geçti').length,
    failed: report.filter((entry) => entry.status === 'kaldı').length, skipped: report.filter((entry) => entry.status === 'koşulmadı').length,
    turns: report.reduce((sum, entry) => sum + entry.turns.length, 0),
    terminalOutcomes: report.reduce((counts, entry) => {
      const outcome = entry.turns.at(-1)?.finish;
      if (outcome) counts[outcome] = (counts[outcome] || 0) + 1;
      return counts;
    }, {}), anchors, cards, kinds, oracleItems, totals, report }, null, 1));
});

test('ICE-3 yapısal beklentileri ekip kartını, eksik kart türünü ve bilinmeyen nüfusu yakalar', () => {
  const view = oracleView({ seed: ice3QualificationSeed(TODAY), sicil: ICE3_PROFILES.B, today: TODAY });
  const evidence = [{ data: { filters: { assignee: 'team' } } }];
  const cards = { cards: [{ kind: 'people' }] };
  const expect = { noTeamCards: true, cards: ['project'], minCards: 2, populations: [{ filters: {}, metric: 'unsupported' }] };
  assert.equal(ice3ExpectationProblems({ expect, finish: 'stop', cards, evidence, view }).length, 5);
  assert.deepEqual(ice3ExpectationProblems({ expect: { finish: 'unsupported', noTeamCards: true }, finish: 'unsupported', cards, evidence: [], view }), []);
});

test('ICE-3 beklentisi kısmi önizlemeyi kendi atfına, boş nüfusu açık sıfır kanıtına bağlar', () => {
  const view = oracleView({ seed: ice3QualificationSeed(TODAY), sicil: ICE3_PROFILES.B, today: TODAY });
  const projectId = '11000000-0000-4000-8000-000000000091';
  const preview = [...view.tasks.values()].find(task => task.projectId === projectId && task.open);
  const scope = { projectId };
  const source = (evidenceId, filters, open) => ({ evidenceId, tool: 'rota_task_analytics', data: { filters, totals: { open } } });
  const expect = { populations: [{ metric: 'open', filters: scope }] };
  const card = { id: 'c1', kind: 'tasks', total: 40, items: [{ id: preview.id }] };
  const cards = { cards: [card], anchors: [{ strong: 0, text: '40', card: 'c1' }] };
  const check = (options) => ice3ExpectationProblems({ expect, finish: 'stop', cards, view, content: '**40** açık görev. 【R1】', ...options });
  const sources = [source('R1', { assignee: 'team' }, 40), source('R2', scope, 40)];
  assert.ok(check({ evidence: sources, content: '**40** açık görev. 【R1】 Diğer okuma. 【R2】' }).length);
  assert.deepEqual(check({ evidence: sources, content: '**40** açık görev. 【R2】' }), []);
  assert.ok(check({ evidence: sources, content: '**40** açık görev. Başka kapsam 【R1】. Proje sonucu 【R2】.' }).length);
  assert.ok(check({ evidence: [], content: 'Bu soruyu yanıtlayamıyorum.', cards: null }).some(problem => /atıflı veri/u.test(problem)));

  const emptyScope = { projectId: '11000000-0000-4000-8000-000000000093', deadline: 'overdue' };
  const empty = { populations: [{ metric: 'open', filters: emptyScope }] };
  const evidence = [source('R1', emptyScope, 0)];
  assert.deepEqual(check({ expect: empty, cards: null, evidence, content: 'Gecikmiş açık görev yok. 【R1】' }), []);
  for (const content of ['Yanıt yok. 【R1】', 'Açık görev yok. 【R1】', '10 gecikmiş açık görev var. 【R1】', 'Gecikmiş görev: 01. 【R1】',
    'No proof of overdue tasks. 【R1】', 'Gecikmiş açık görev yok. Başka sonuç. 【R1】']) {
    assert.ok(check({ expect: empty, cards: null, evidence, content }).some(problem => problem.startsWith('beklenen boş nüfus')), content);
  }
  for (const content of ['**0** gecikmiş görev. 【R1】', 'No overdue tasks. 【R1】', 'Gecikmiş görev: 0. 【R1】']) {
    assert.deepEqual(check({ expect: empty, cards: null, evidence, content }), []);
  }
  assert.ok(check({ expect: {}, cards: null, evidence, content: 'Sonuç: `【R1】`.' }).some(problem => /atıflı veri/u.test(problem)));
});

test('ICE-3 beklenen görev kimliğini yanıtta boşlukları daraltılmış başlıkla bulur', () => {
  const seed = ice3QualificationSeed(TODAY);
  const task = seed.tasks.find(row => row.Title === 'Tekil kayıt incelemesi');
  task.Title = 'Tekil  kayıt\tincelemesi';
  const expected = fixtureTaskExpectation({ evidence: [], seed, sicil: ICE3_PROFILES.B, today: TODAY });
  assert.deepEqual(expected({ category: 'name', text: 'Tekil kayıt incelemesi' }), { kind: 'task', taskIds: [task.TaskId] });
});


test('ICE-3 ekip iş yükü beklentisi, belirli bir birime daraltılmış doğru kartı reddeder', () => {
  const view = oracleView({ seed: ice3QualificationSeed(TODAY), sicil: ICE3_PROFILES.B, today: TODAY });
  const expect = { cards: ['people'], workloadScope: { assignee: 'team' } };
  const cards = { cards: [{ id: 'c1', kind: 'people' }], anchors: [{ strong: 0, card: 'c1', text: '13' }] };
  const check = filters => ice3ExpectationProblems({ expect, finish: 'stop', cards, view, content: '**13** kişilik ekip. 【R1】',
    evidence: [{ evidenceId: 'R1', tool: 'rota_workload_summary', data: { filters } }] });
  assert.deepEqual(check({ assignee: 'team' }), []);
  assert.deepEqual(check({ assignee: 'team', teamLevel: 'unit' }), ['istenen iş yükü kapsamı doğrulanmadı']);
});

test('ICE-3 dönem karşılaştırmasının değerlerini doğru tarih etiketine bağlar', () => {
  const view = oracleView({ seed: ice3QualificationSeed(TODAY), sicil: ICE3_PROFILES.B, today: TODAY });
  const { expect } = scenarios.get('q71');
  const evidence = expect.arithmetic.operands.map(({ filters }, index) => ({
    evidenceId: `R${index + 1}`, tool: 'rota_task_analytics', data: {
      filters, totals: { total: oracleScope(view, filters).length }
    }
  }));
  const metrics = expect.arithmetic.operands.map(({ labels }, index) => ({ label: labels.tr, value: String(evidence[index].data.totals.total) }));
  const check = labels => ice3ExpectationProblems({ expect, finish: 'stop', view, evidence, content: 'Dönem farkı **2**. 【R1】【R2】',
    cards: { anchors: [{ strong: 0, card: 'c1' }], cards: [{ id: 'c1', kind: 'compare', metrics: labels }] } });
  assert.deepEqual(check(metrics), []);
  assert.ok(check([{ ...metrics[0], label: metrics[1].label }, { ...metrics[1], label: metrics[0].label }]).length);
});

test('ICE-3 açık görev sıralamasında doğru projeleri ve sınırdaki eşitleri doğrular', () => {
  const view = oracleView({ seed: ice3QualificationSeed(TODAY), sicil: ICE3_PROFILES.B, today: TODAY });
  const { expect } = scenarios.get('q12');
  const top = [['Büyük Veri Envanteri', 40], ['Altyapı Yenileme', 12], ['Mobil Uygulama', 9], ['KAP TOOL', 8], ['Veri Ambarı Göçü', 8]];
  const projects = [...top, ['Tekil Kayıt Projesi', 1]].map(([name, open]) => ({
    projectId: [...view.projects].find(([, project]) => project.ProjectName === name)?.[0], name, tasks: { open }
  }));
  const evidence = [{ evidenceId: 'R1', tool: 'rota_portfolio_summary', data: { projects } }];
  const check = (rows, expected = expect) => ice3ExpectationProblems({ expect: expected, finish: 'stop', view, evidence,
    content: rows.map(([name, open]) => `- **${name}** — Açık görev: **${open}** 【R1】`).join('\n') });
  assert.deepEqual(check(top), []);
  assert.deepEqual(check(top, { openProjectRank: 4 }), []);
  assert.ok(check([top[1], top[0], ...top.slice(2)]).length);
  assert.ok(check([...top.slice(0, -1), ['Tekil Kayıt Projesi', 1]]).length);
  assert.ok(check(top.slice(0, -1)).length);
  assert.ok(ice3ExpectationProblems({ expect, finish: 'stop', view, evidence, content: 'Tekil Kayıt Projesi. 【R1】' }).length);
});
