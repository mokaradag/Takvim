/**
 * Bilgin ICE-3 — endüstriyel nitelendirme soru kümesi (Aşama A: belirlenimci, model çağrısı yok).
 *
 * test/fixtures/bilgin-ice3-qualification.json içindeki 68 Türkçe senaryo (temel, iş yükü, proje ve örgüt, dönemsel, analitik,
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
import { phase4eConversation } from './helpers/phase4eScenario.mjs';
import { ICE3_PROFILES, ice3QualificationSeed } from './helpers/ice3QualificationSeed.mjs';
import { temporalBenchmarkSeed } from './helpers/temporalBenchmarkSeed.mjs';
import { descriptorOracleProblems, oraclePopulation, oracleView } from './helpers/evidenceOracle.mjs';
import { accountAnswer, descriptorProblems, fixtureTaskExpectation } from './helpers/evidenceCoverage.mjs';

const { normalizeEvidenceCards, hasBindingMarks } = await import('../src/domain/ai/evidenceCards.js');
const { strongTexts } = await import('../src/features/ai/assistant/evidenceCardAnchors.js');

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
const shape = (descriptor) => descriptor ? JSON.stringify(descriptor, (key, value) => (key === 'generatedAt' ? undefined : value)) : null;

const report = [];
const descriptors = new Map();

test('ICE-3 soru kümesi en az 60 senaryo ve her zorunlu kategoriyi içerir', () => {
  assert.ok(corpus.scenarios.length >= 60, `senaryo sayısı ${corpus.scenarios.length}`);
  const categories = new Set(corpus.scenarios.map((item) => item.category));
  for (const category of ['temel', 'iş-yükü', 'proje-örgüt', 'dönemsel', 'analitik', 'yönetici', 'çeşitlilik', 'sınır']) {
    assert.ok(categories.has(category), `kategori eksik: ${category}`);
  }
  assert.equal(new Set(corpus.scenarios.map((item) => item.id)).size, corpus.scenarios.length, 'senaryo kimlikleri tekil olmalı');
});

for (const item of corpus.scenarios) {
  test(`ICE-3 nitelendirme ${item.id} (${item.category}): ${(item.text || item.turns[0].text).slice(0, 70)}`, async (t) => {
    const seed = SEEDS[item.seed](TODAY);
    const sicil = ICE3_PROFILES[item.profile];
    const view = oracleView({ seed, sicil, today: TODAY });
    const names = new Set([...seed.people.map((person) => person.DisplayName), ...seed.projects.map((project) => project.ProjectName), ...seed.tasks.map((task) => task.Title)].filter(Boolean));
    const { ask } = phase4eConversation(t, { sicil, seed, now: new Date(`${TODAY}T09:00:00Z`) });
    const turns = item.turns || [{ text: item.text, plan: item.plan }];
    const expect = item.expect || {};
    const problems = [];
    const entry = { id: item.id, category: item.category, turns: [] };
    let last = null;
    for (const [index, turn] of turns.entries()) {
      const result = await ask({ text: turn.text, plan: resolve(turn.plan) }, item.detail ? { detail: item.detail } : {});
      const content = String(result.answer.content || '');
      const finish = result.answer.finishReason;
      const raw = result.done.evidenceCards || null;
      const cards = raw ? normalizeEvidenceCards(raw) : null;
      const prefix = turns.length > 1 ? `tur ${index + 1}: ` : '';
      if (hasBindingMarks(content)) problems.push(`${prefix}teslim edilen metin işaret taşıyor`);
      if (raw && !cards) problems.push(`${prefix}tanımlayıcı istemcinin katı doğrulamasından geçmedi`);
      problems.push(...descriptorProblems(content, raw).map((problem) => `${prefix}${problem}`));
      const strong = strongTexts(content);
      for (const anchor of cards?.anchors || []) if (strong[anchor.strong] !== anchor.text) problems.push(`${prefix}çapa kalın düğümle uyuşmuyor`);
      // Bağımsız kâhin: her kart satırı ham sentetik veriyle aynıdır.
      const oracle = descriptorOracleProblems(cards, view);
      problems.push(...oracle.problems.map((problem) => `${prefix}kâhin: ${problem}`));
      // Kalın iddia muhasebesi (yanlış bağ ve gerekçesiz bağsız görev sayısı yok).
      const expectedClaim = fixtureTaskExpectation({ evidence: result.evidence, seed, sicil, today: TODAY });
      const claims = accountAnswer({ content, cards: raw, finish, names, expectedClaim });
      for (const claim of claims.filter((value) => value.result === 'yanlış-bağlı')) problems.push(`${prefix}yanlış bağ: ${claim.text} — ${claim.reason}`);
      for (const claim of claims.filter((value) => value.result === 'beklenmedik-bağsız')) problems.push(`${prefix}gerekçesiz bağsız görev sayısı: ${claim.text} — ${claim.sentence}`);
      if (UNSAFE_VISIBLE.test(content)) problems.push(`${prefix}görünen yanıt metninde denetim ya da yön karakteri var`);
      const kinds = {};
      for (const card of cards?.cards || []) kinds[card.kind] = (kinds[card.kind] || 0) + 1;
      entry.turns.push({ finish, anchors: cards?.anchors.length || 0, cards: cards?.cards.length || 0, kinds, oracleItems: oracle.items,
        claims: claims.reduce((sum, claim) => { const key = `${claim.category}|${claim.result}`; sum[key] = (sum[key] || 0) + 1; return sum; }, {}),
        ...(process.env.ICE3_QUALIFICATION_TEXT ? { content } : {}) });
      last = { result, content, finish, cards, raw };
    }
    // Senaryonun yapısal beklentileri yalnızca son turda değerlendirilir.
    const allowed = Array.isArray(expect.finish) ? expect.finish : [expect.finish || 'stop'];
    if (!allowed.includes(last.finish)) problems.push(`bitiş ${last.finish}; beklenen ${allowed.join('|')}`);
    const delivered = last.cards?.cards || [];
    for (const kind of expect.cards || []) if (!delivered.some((card) => card.kind === kind)) problems.push(`beklenen kart türü yok: ${kind}`);
    if (expect.noCards && delivered.length) problems.push('kart beklenmiyordu');
    if (expect.minCards && delivered.length < expect.minCards) problems.push(`kart sayısı ${delivered.length} < ${expect.minCards}`);
    for (const spec of expect.populations || []) {
      const ids = oraclePopulation(view, spec.filters, spec.metric);
      assert.ok(ids, `kâhin nüfusu kuramadı: ${JSON.stringify(spec)}`);
      if (!ids.size) continue;
      // Tek görevli nüfus tekil görev kartıyla da doğru temsil edilir.
      const match = delivered.some((card) => (card.kind === 'tasks' && card.total === ids.size && card.items.every((row) => ids.has(row.id.toLowerCase()))
        && (card.items.length < card.total || card.items.length === ids.size)) || (card.kind === 'task' && ids.size === 1 && ids.has(card.items[0].id.toLowerCase())));
      if (!match) problems.push(`beklenen nüfusun kartı yok: ${spec.metric} ${JSON.stringify(spec.filters)} (${ids.size} görev)`);
    }
    if (item.variantOf) {
      const base = descriptors.get(item.variantOf);
      assert.ok(base !== undefined, `temel vaka önce koşmalı: ${item.variantOf}`);
      if (shape(last.raw) !== base) problems.push(`söyleyiş çeşitlemesi temel vakadan farklı kart üretti (${item.variantOf})`);
    }
    descriptors.set(item.id, shape(last.raw));
    entry.problems = problems;
    report.push(entry);
    assert.deepEqual(problems, [], 'senaryo nitelendirmesi');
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
  writeFileSync(process.env.ICE3_QUALIFICATION_OUT, JSON.stringify({ scenarios: report.length, passed: report.filter((entry) => !entry.problems.length).length,
    turns: report.reduce((sum, entry) => sum + entry.turns.length, 0), anchors, cards, kinds, oracleItems, totals, report }, null, 1));
});
