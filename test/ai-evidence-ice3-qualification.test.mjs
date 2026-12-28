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
import { accountAnswer, descriptorCardSelections, descriptorCitationIds, descriptorProblems, fixtureTaskExpectation, ice3ExpectationProblems, qualificationPresentation, qualificationTerminalOutcomes, qualificationTurn, recordQualificationTurn } from './helpers/evidenceCoverage.mjs';

const { bindingMark, normalizeEvidenceCards } = await import('../src/domain/ai/evidenceCards.js');

const corpus = JSON.parse(readFileSync(new URL('./fixtures/bilgin-ice3-qualification.json', import.meta.url), 'utf8'));
const TODAY = corpus.today;
const SEEDS = Object.freeze({ ice3: ice3QualificationSeed, temporal: temporalBenchmarkSeed });
const DATE_KEYS = new Set(['dateFrom', 'dateTo', 'compareFrom', 'compareTo']);
const relativeDay = (value) => {
  const match = /^T([+-]\d+)?$/.exec(value);
  return match ? new Date(Date.parse(`${TODAY}T00:00:00Z`) + Number(match[1] || 0) * 86400000).toISOString().slice(0, 10) : value;
};
const resolve = (plan) => JSON.parse(JSON.stringify(plan), (key, value) => (DATE_KEYS.has(key) && typeof value === 'string' ? relativeDay(value) : value));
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

// Keep the reads and descriptors intact while removing or corrupting the requested part of a verified answer.
const omitLine = pattern => content => content.split('\n').filter(line => !pattern.test(line)).join('\n');
const change = (pattern, replacement) => content => content.replace(pattern, replacement);
const negatives = new Map([
  ['q01', [change(/\*\*\d+\*\* açık görev/u, '**Açık görevlerim**')]],
  ['q02', [change(/\*\*Güvenlik taraması\*\*/u, '**Bir görev**'),
    change(/26 Eylül 2026/u, '23 Eylül 2026'), change(/4\*\* gündür gecikmiş/u, '8** gündür gecikmiş')]],
  ['q04', [change(/\*\*\d+\*\* görev/u, '**Sorumlusuz görevler**'),
    change(/bulunuyor \(ölçüt: Sorumlu: Sorumlusuz\)/u, 'bana atanmış')]],
  ['q05', [change(/: en uzun süredir geciken görev/u, ': öncelikli görev')]],
  ['q06', [change(/\| Kişi \| Açık görev/u, '| Kişi | İş sayısı'),
    content => content + '\n\nIlgaz TAN açık görevlerde ilk sırada. 【R1】']],
  ['q07', [change(/\| Kişi \| Açık görev \| Gecikmiş görev/u, '| Kişi | Açık görev | İş sayısı')]],
  ['q08', [change(/görünür açık görev ataması var/u, 'tamamlanmış görevi var')]],
  ['q10', [omitLine(/en yoğun.*payını/u)]],
  ['q11', [change(/\| Tamamlanan görev \|/u, '| İş sayısı |')]],
  ['q13', [change(/\| Grup \|/u, '| Veri |')]],
  ['q14', [change(/\| Gecikmiş görev \|/u, '| İş sayısı |')]],
  ['q15', [omitLine(/^\| (?:Saha pilotu|Canlıya geçiş) ·/u),
    change(/(^\| Saha pilotu[^\n]+$)/mu, '$1\n| Başka kayıt · BGS | 12 Ekim 2026 | Yapılacak | Gecikmemiş | — |')]],
  ['q16', [change(/toplam değişim yorumlanmadı/u, 'toplam değişim arttı')]],
  ['q18', [change(/; bunların \*\*\d+\*\* tanesi şimdiden tamamlandı, \*\*\d+\*\* tanesi açık/u, '')]],
  ['q24', [content => content + '\n\nEn yoğun 3 ekip üyesi, açık iş atamalarının %98 payını taşıyor. 【R1】',
    change(/(%\d+) payını/u, (_text, percent) => `${percent}5 payını`), change(/payını taşıyor/u, 'payını taşımıyor'), change(/açık iş atamalarının/u, 'gecikmiş işlerin')]],
  ['q27', [omitLine(/Öncelik listesinin başında/u)]],
  ['q29', [omitLine(/yönetim dikkatini|ilk sırada|en çok gecikmiş işi taşıyan|göstergelerin birlikte/u)]],
  ['q30', [omitLine(/yönetim dikkatini|ilk sırada|gecikmiş işler de en çok|göstergelerin birlikte/u)]],
  ['q40', [content => content + '\n\nALT · Altyapı Yenileme en çok gecikmiş işi taşıyan projedir. 【R3】',
    change(/\| Grup \|/u, '| Veri |'), omitLine(/^\| BVE · Büyük Veri Envanteri/u),
    change(/projeler arasında ilk sırada\./u, 'projeler arasında ilk sırada değil.')]],
  ['q41', [change(/\*\*12\*\* gecikmiş görev/u, '**Gecikmiş görevler**')]],
  ['q45', [content => content + '\n\n| Durum | Görev |\n| --- | --- |\n| Yapılacak | 12 |\n| Devam ediyor | 28 |\n\n_Kaynak:_ 【R2】',
    omitLine(/^- \*\*Devam ediyor/u)]],
  ['q46', [omitLine(/^\| Mehmet Kaya \| 1 \|/u)]],
  ['q49', [change(/\| Kişi \| Açık görev \| Gecikmiş görev/u, '| Kişi | Açık görev | İş sayısı')]],
  ['q50', [content => content + '\n\nEn az açık görevi Selin Çelik taşıyor. 【R1】',
    change(/— Açık görev:/u, 'var, diğer kişinin açık görev sayısı:'),
    content => content + '\n\nSelin Çelik — Açık görev: 0. 【R1】']],
  ['q51', [change(/\*\*\d+\*\* terminsiz açık görev/u, '**Terminsiz açık görevler**'),
    change(/terminsiz açık görev/u, 'açık görev')]],
  ['q53', [change(/#### Biriminiz\b/u, '#### Bölümünüz')]],
  ['q55', [change(/Belirtilmemiş/u, '15.000'), content => content + '\n\nProjenin harcaması 15.000 olarak saptandı. 【R2】']],
  ['q58', [change(/\| Yedi gün içinde terminli görev \|/u, '| İş sayısı |')]],
  ['q59', [change(/\*\*\d+\*\* yeni görev oluşturulmuştu/u, '**0** yeni görev oluşturulmuştu')]],
  ['q60', [omitLine(/^- \*\*Kapsam onayı/u), omitLine(/^- \*\*Yönlendirme/u)]],
  ['q61', [change(/Your team currently has (\*\*\d+\*\*) overdue tasks/u, 'Ekibinizde $1 overdue tasks var'),
    change(/Your team currently has (\*\*\d+\*\*) overdue tasks/u, 'Ekibinizde $1 gecikmiş görev var')]],
  ['q63', [() => 'Veriler okundu. 【R2】']],
  ['q62', [change(/gecikmiş durumda/u, 'tamamlanmış durumda'), change(/bugün başlayan yedi günlük dönemde/u, 'bu tarihte'),
    content => content + '\n\nGecikmiş görevi yok. 【R2】']],
  ['q65', [change(/(^\| Ağ yapılandırması[^\n]+)Selin Çelik/mu, '$1Nehir SÜRMELİOĞLU'),
    change(/_Kaynak:_ 【R1】/u, 'Başka sonuç bu okumadan geldi. 【R1】')]],
  ['q66', [omitLine(/^\| Envanter kalemi 11 doğrulaması/u),
    change(/(\| Envanter kalemi 11 doğrulaması[^\n]+\| )31 \|/u, (_text, lead) => lead + '41 |'),
    change(/(^\| Envanter kalemi 12 doğrulaması[^\n]+)\n\| Envanter kalemi 11 doğrulaması[^\n]+/mu, '$1\n$1')]],
  ['q67', [change(/Büyük Veri Envanteri\*\* projesinde \*\*40\*\*, \*\*KAP TOOL/u, 'KAP TOOL** projesinde **40**, **Büyük Veri Envanteri'),
    change(/\*\*8\*\* açık görev var/u, '**8** gün var')]],
  ['q68', [change(/(^\| Ağ yapılandırması[^\n]+)Selin Çelik/mu, '$1Nehir SÜRMELİOĞLU')]],
  ['q69', [change(/gecikmiş görev bulunuyor/u, 'gecikmiş görevi olduğu doğru değil'), change(/\*\*\d+\*\* gecikmiş görev/u, '**Gecikmiş görevler**')]],
  ['q71', [change(/\*\*2\*\* görev fazla/u, '**2** görev fazla değil')]]
]);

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
    const base = item.variantOf ? scenarios.get(item.variantOf) : null;
    if (item.variantOf) assert.ok(base, 'temel vaka bulunamadı: ' + item.variantOf);
    const expect = { ...base?.expect, ...item.expect };
    let last = null;
    for await (const { index, count, result } of scenarioTurns(t, item, seed)) {
      const content = String(result.answer.content || '');
      const finish = result.answer.finishReason;
      const raw = result.done.evidenceCards || null;
      const cards = raw ? normalizeEvidenceCards(raw) : null;
      const prefix = count > 1 ? `tur ${index + 1}: ` : '';
      problems.push(...descriptorProblems(content, raw).map((problem) => `${prefix}${problem}`));
      // Bağımsız kâhin: her kart satırı ham sentetik veriyle aynıdır.
      const oracle = descriptorOracleProblems(cards, view, result.evidence, descriptorCitationIds(content, cards), descriptorCardSelections(content, cards));
      problems.push(...oracle.problems.map((problem) => `${prefix}kâhin: ${problem}`));
      // Kalın iddia muhasebesi (yanlış bağ ve gerekçesiz bağsız görev sayısı yok).
      const expectedClaim = fixtureTaskExpectation({ evidence: result.evidence, seed, sicil, today: TODAY });
      const claims = accountAnswer({ content, cards: raw, finish, names, expectedClaim });
      for (const claim of claims.filter((value) => value.result === 'yanlış-bağlı')) problems.push(`${prefix}yanlış bağ: ${claim.text} — ${claim.reason}`);
      for (const claim of claims.filter((value) => value.result === 'beklenmedik-bağsız')) problems.push(`${prefix}gerekçesiz bağsız görev sayısı: ${claim.text} — ${claim.sentence}`);
      const turnExpect = index === count - 1 ? expect : item.turns[index].expect || {};
      problems.push(...ice3ExpectationProblems({ expect: turnExpect, finish, cards, evidence: result.evidence, view, content, claims })
        .map(problem => `${prefix}${problem}`));
      const kinds = {};
      for (const card of cards?.cards || []) kinds[card.kind] = (kinds[card.kind] || 0) + 1;
      entry.turns.push({ finish, final: index === count - 1, anchors: cards?.anchors.length || 0, cards: cards?.cards.length || 0, kinds, oracleItems: oracle.items,
        claims: claims.reduce((sum, claim) => { const key = `${claim.category}|${claim.result}`; sum[key] = (sum[key] || 0) + 1; return sum; }, {}),
        ...(process.env.ICE3_QUALIFICATION_TEXT ? { content } : {}) });
      if (index === count - 1 && !problems.length) {
        const check = (answer, evidence = result.evidence) => ice3ExpectationProblems({ expect: turnExpect, finish, cards, evidence, view,
          content: answer, claims: accountAnswer({ content: answer, cards: raw, finish, names, expectedClaim }) });
        const answerMutations = ['q55', 'q63'].includes(item.id) && finish !== 'stop' ? [] : negatives.get(item.id) || [];
        for (const mutation of answerMutations) {
          const answer = mutation(content);
          assert.notEqual(answer, content, 'negatif kontrol gerçek yanıtı değiştirmeli');
          assert.ok(check(answer).length, 'yapısal beklenti bozuk yanıtı reddetmeli');
        }
        if (item.id === 'q02') {
          const incomplete = result.evidence.map(source => source.tool === 'rota_task_search' ? { ...source, complete: false } : source);
          assert.ok(check(content, incomplete).some(problem => /görev satırları/u.test(problem)));
        }
        if (item.id === 'q06') {
          assert.deepEqual(check(content + "\n\nEn fazla açık görevi Mehmet Kaya taşıyor; Ilgaz TAN'ın açık görevi yok. 【R1】"), []);
        }
        if (item.id === 'q67') {
          const sentence = content.split('. 【R3】【R4】')[0];
          const split = sentence + '. 【R3】\n\n' + sentence + '. 【R4】';
          assert.ok(check(split).length, 'aynı metnin ayrı oluşumları tek atıflı karşılaştırma değildir');
        }
        if (item.id === 'q44' || item.id === 'q45') {
          const changed = structuredClone(result.evidence);
          const source = changed.find(row => row.tool === 'rota_task_analytics');
          if (item.id === 'q44') source.data.filters.statuses = ['todo'];
          else source.data.groups.find(group => group.key === 'todo').count += 1;
          assert.ok(check(content, changed).length);
        }
        if (item.id === 'q14') {
          assert.deepEqual(check(content + '\n\nGecikmiş görevler tek projede yoğunlaşmıyor. 【R1】'), []);
        }
        if (item.id === 'q20') {
          assert.ok(ice3ExpectationProblems({ expect: turnExpect, finish: 'stop', evidence: [{ evidenceId: 'R1' }],
            view, content: 'Veriler okundu. 【R1】' }).some(problem => /bitiş stop/u.test(problem)));
        }
        if (item.id === 'q55' && finish === 'stop') {
          const unrelated = result.evidence.map(source => ({ ...source, data: { ...source.data, filters: {} } }));
          assert.ok(check(content, unrelated).some(problem => /harcaması/u.test(problem)));
        }
        if (item.id === 'q50' || item.id === 'q63') {
          const tool = item.id === 'q50' ? 'rota_workload_summary' : 'rota_task_analytics';
          const narrower = result.evidence.map(source => source.tool !== tool ? source : { ...source, data: { ...source.data,
            filters: { ...source.data.filters, projectId: '11000000-0000-4000-8000-000000000091' } } });
          assert.ok(check(content, narrower).length, 'farklı proje kapsamı aynı cevabı doğrulamaz');
        }
      }
      last = cards ? shape(raw) : null;
    }
    if (base) {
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
    terminalOutcomes: qualificationTerminalOutcomes(report), anchors, cards, kinds, oracleItems, totals, report }, null, 1));
});

test('ICE-3 yapısal beklentileri ekip kartını, eksik kart türünü ve bilinmeyen nüfusu yakalar', () => {
  const view = oracleView({ seed: ice3QualificationSeed(TODAY), sicil: ICE3_PROFILES.B, today: TODAY });
  const evidence = [{ data: { filters: { assignee: 'team' } } }];
  const cards = { cards: [{ kind: 'people' }] };
  const expect = { noTeamData: true, cards: ['project'], minCards: 2, populations: [{ filters: {}, metric: 'unsupported' }] };
  assert.equal(ice3ExpectationProblems({ expect, finish: 'stop', cards, evidence, view }).length, 4);
  assert.deepEqual(ice3ExpectationProblems({ expect: { finish: 'unsupported', noTeamData: true }, finish: 'unsupported', evidence: [], view }), []);
  assert.ok(ice3ExpectationProblems({ expect: { scopeComparison: [] }, finish: 'stop', evidence: [], view }).some(problem => /karşılaştırmada/u.test(problem)));
  const noTeam = (content, evidence = []) => ice3ExpectationProblems({ expect: { noTeamData: true }, finish: 'stop', view, evidence, content });
  assert.deepEqual(noTeam('Bu ekip için yönetim kapsamınız bulunmuyor.'), []);
  assert.deepEqual(noTeam('You do not have a management scope for this team or organizational level, so Bilgin cannot analyze it. You can ask about your own tasks or about projects you can access.'), []);
  assert.ok(noTeam('Ekibinizin 2 gecikmiş görevi var. 【R1】', evidence).length);
  assert.ok(noTeam('Ekibinizin gecikmiş görevleri yok.').length);
  assert.ok(noTeam('Bu ekip için yönetim kapsamınız bulunmuyor. Ekibinizin gecikmiş görevleri yok.').length);
});

test('ICE-3 beklentisi kısmi önizlemeyi kendi atfına, boş nüfusu açık sıfır kanıtına bağlar', () => {
  const view = oracleView({ seed: ice3QualificationSeed(TODAY), sicil: ICE3_PROFILES.B, today: TODAY });
  const projectId = '11000000-0000-4000-8000-000000000091';
  const preview = [...view.tasks.values()].filter(task => task.projectId === projectId && task.open).slice(0, 5);
  const scope = { projectId };
  const source = (evidenceId, filters, open) => ({ evidenceId, tool: 'rota_task_analytics', data: { filters, totals: { open } } });
  const expect = { populations: [{ metric: 'open', filters: scope }] };
  const card = { id: 'c1', kind: 'tasks', total: 40, items: preview.map(({ id }) => ({ id })) };
  const cards = { cards: [card], anchors: [{ strong: 0, text: '40', card: 'c1' }] };
  const check = (options) => ice3ExpectationProblems({ expect, finish: 'stop', cards, view, content: '**40** açık görev. 【R1】', ...options });
  const sources = [source('R1', { assignee: 'team' }, 40), source('R2', scope, 40)];
  assert.ok(check({ evidence: sources, content: '**40** açık görev. 【R1】 Diğer okuma. 【R2】' }).length);
  assert.deepEqual(check({ evidence: sources, content: '**40** açık görev. 【R2】' }), []);
  assert.ok(check({ evidence: sources, cards: { ...cards, cards: [{ ...card, items: card.items.slice(0, 1) }] },
    content: '**40** açık görev. 【R2】' }).length);
  assert.ok(check({ evidence: sources, content: '**40** açık görev. Başka kapsam 【R1】. Proje sonucu 【R2】.' }).length);
  assert.ok(check({ evidence: sources, content: '**40** açık görev\n【R2】 Başka sonuç.' }).length);
  assert.ok(check({ evidence: [], content: 'Bu soruyu yanıtlayamıyorum.', cards: null }).some(problem => /atıflı veri/u.test(problem)));

  const emptyScope = { projectId: '11000000-0000-4000-8000-000000000093', deadline: 'overdue' };
  const empty = { populations: [{ metric: 'open', filters: emptyScope }] };
  const evidence = [source('R1', emptyScope, 0)];
  const project = view.projects.get(emptyScope.projectId).ProjectName;
  const projectClaim = claim => `${project}: ${claim}`;
  assert.ok(check({ expect: empty, cards: null, evidence: [source('R1', { ...emptyScope, assignee: 'me' }, 0)],
    content: 'Gecikmiş açık görev yok. 【R1】' }).length);
  assert.deepEqual(check({ expect: empty, cards: null, evidence, content: projectClaim('Gecikmiş açık görev yok. 【R1】') }), []);
  assert.ok(check({ expect: empty, cards: null, evidence, content: 'Büyük Veri Envanterinde gecikmiş görev yok. 【R1】' }).length);
  for (const content of ['Yanıt yok. 【R1】', 'Açık görev yok. 【R1】', '10 gecikmiş açık görev var. 【R1】', 'Gecikmiş görev: 01. 【R1】',
    'No proof of overdue tasks. 【R1】', 'No overdue tasks are assigned to me. 【R1】',
    'Gecikmiş görev yok. 【R1】 10 gecikmiş görev var. 【R1】',
    'Tamamlanmış görev yok ve gecikmiş görevler var. 【R1】',
    'Gecikmiş görev yok. 【R1】 Gecikmiş görevler var.',
    'Gecikmiş görev yok. 【R1】 Gecikmiş görev var. 【R1】', 'Gecikmiş açık görev yok. Başka sonuç. 【R1】']) {
    assert.ok(check({ expect: empty, cards: null, evidence, content: projectClaim(content) })
      .some(problem => problem.startsWith('beklenen boş nüfus')), content);
  }
  for (const content of ['**0** gecikmiş görev. 【R1】', 'No overdue tasks. 【R1】', 'Gecikmiş görev: 0. 【R1】']) {
    assert.deepEqual(check({ expect: empty, cards: null, evidence, content: projectClaim(content) }), []);
  }
  const teamScope = { ...emptyScope, assignee: 'team' };
  assert.ok(check({ expect: { populations: [{ metric: 'open', filters: teamScope }] },
    cards: null, evidence: [source('R1', teamScope, 0)], content: 'No overdue tasks are assigned to me. 【R1】' }).length);
  assert.deepEqual(descriptorProblems(bindingMark(1), null), ['teslim edilen metin işaret taşıyor']);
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
  const previous = metrics[0].label + ' döneminde **9** görev tamamlandı';
  const current = metrics[1].label + ' döneminde **11** görev tamamlandı';
  const content = previous + '; ' + current + ' (**2** görev fazla). 【R1】【R2】';
  const check = (overrides = {}, answer = content) => ice3ExpectationProblems({ expect, finish: 'stop', view, evidence, content: answer,
    claims: accountAnswer({ content: answer, finish: 'stop' }),
    cards: { anchors: [{ strong: 2, card: 'c1' }], cards: [{ id: 'c1', kind: 'compare', metrics, result: 'Fark: +2', ...overrides }] } });
  assert.deepEqual(check(), []);
  assert.deepEqual(check({}, content + ' Görev tamamlama sayısı %22 arttı. 【R1】【R2】'), []);
  assert.ok(check({}, content + ' Görev tamamlama sayısı %99 arttı. 【R1】【R2】').length);
  assert.ok(check({ result: 'Fark: −2' }).length);
  assert.deepEqual(check({ result: 'Fark: +2 (artış %22)', formula: '|11 − 9| / 9 × 100 ≈ %22' }), []);
  assert.ok(check({ result: 'Fark: +2 (artış %22)', formula: '|11 − 9| / 11 × 100 ≈ %22' }).length);
  assert.ok(check({ result: 'Fark: +2 (azalış %22)', formula: '|11 − 9| / 9 × 100 ≈ %22' }).length);
  assert.ok(check({ result: 'Fark: +2 (artış %22, diğer oran %99)', formula: '|11 − 9| / 9 × 100 ≈ %22' }).length);
  assert.ok(check({}, content.replace('**2** görev fazla', 'dönem farkı **+2** görev az')).length);
  assert.ok(check({ metrics: [metrics[1], metrics[0]] }).length);
  assert.ok(check({}, content.replace('**2**', '**99**')).length);
  assert.ok(check({}, content.replace('görev fazla', 'görev az')).length);
  assert.ok(check({}, content.replace('【R2】', '')).length);
  assert.ok(check({}, current.replace('**11**', '**9**') + '; ' + previous.replace('**9**', '**11**') + ' (**2** görev fazla). 【R1】【R2】').length);

});

test('ICE-3 açık görev sıralamasında doğru projeleri ve sınırdaki eşitleri doğrular', () => {
  const view = oracleView({ seed: ice3QualificationSeed(TODAY), sicil: ICE3_PROFILES.B, today: TODAY });
  const { expect } = scenarios.get('q12');
  const top = [['Büyük Veri Envanteri', 40], ['Altyapı Yenileme', 12], ['Mobil Uygulama', 9], ['KAP TOOL', 8], ['Veri Ambarı Göçü', 8]];
  const projects = [...top, ['Tekil Kayıt Projesi', 1]].map(([name, open]) => {
    const [projectId, project] = [...view.projects].find(([, item]) => item.ProjectName === name);
    return { projectId, code: project.ProjectCode, name, tasks: { open } };
  });
  const heading = name => [projects.find(project => project.name === name)?.code, name].filter(Boolean).join(' · ');
  const evidence = [{ evidenceId: 'R1', tool: 'rota_portfolio_summary', data: { projects } }];
  const check = (rows, expected = expect, label = 'Açık görev') => ice3ExpectationProblems({ expect: expected, finish: 'stop', view, evidence,
    content: rows.map(([name, open]) => `- **${heading(name)}** — ${label}: **${open}** 【R1】`).join('\n') });
  assert.deepEqual(check(top), []);
  assert.deepEqual(check(top, { openProjectRank: 4 }), []);
  assert.ok(check([top[1], top[0], ...top.slice(2)]).length);
  assert.ok(check([...top.slice(0, -1), ['Tekil Kayıt Projesi', 1]]).length);
  assert.ok(check(top.slice(0, -1)).length);
  assert.ok(check(top, expect, 'Tamamlanan görev').length);
  assert.ok(ice3ExpectationProblems({ expect, finish: 'stop', view, evidence, content: 'Tekil Kayıt Projesi. 【R1】' }).length);
});

test('ICE-3 canlı özeti her iddiayı geldiği turun sunum kipine yazar', () => {
  const line = presentation => JSON.stringify({ code: 'AI_GROUNDED_TURN', context: { presentation } });
  const first = qualificationTurn('stop', [{ category: 'taskCount', result: 'biçim-doğrulandı' }], null, [line({ mode: 'composed' })]);
  const second = qualificationTurn('stop', [{ category: 'taskCount', result: 'beklenmedik-bağsız' }], null,
    [line({ mode: 'composed', server: true, reason: 'MODEL_LAYOUT_REPLACED' })]);
  const report = qualificationPresentation([{ turns: [first, second, second] }]);
  assert.deepEqual(report['model düzeni kabul edildi'], { cases: 1, turns: 1, bound: 1, shapeOnly: 1, missing: 0, wrong: 0 });
  assert.deepEqual(report['sunucu anlatımı'], { cases: 1, turns: 2, bound: 0, shapeOnly: 0, missing: 2, wrong: 0 });
  assert.equal(second.compositionRejected, true);
  assert.equal(qualificationTurn('stop', [], null, ['[mergen-rota] turn only']).presentation, 'sunum kipi doğrulanamadı');
  assert.deepEqual(qualificationTerminalOutcomes([{ turns: [first] }, { turns: [first, { final: true, finish: 'clarification' }] }]),
    { clarification: 1 });
  const replay = { id: 'follow-up', turns: [] };
  const earlier = { text: 'İlk soru', finish: 'stop', content: 'İlk yanıt', evidenceCards: { cards: [] } };
  const final = { text: 'Son soru', finish: 'clarification', content: 'Son yanıt', evidenceCards: null };
  recordQualificationTurn(replay, 1, earlier);
  recordQualificationTurn(replay, 2, final, true);
  assert.deepEqual(replay, { id: 'follow-up', turns: [{ turn: 1, ...earlier, final: false }, { turn: 2, ...final, final: true }], ...final });
  assert.deepEqual(qualificationTerminalOutcomes([replay]), { clarification: 1 });
  assert.ok(ice3ExpectationProblems({ expect: {}, finish: 'stop', evidence: [{ evidenceId: 'R1' }], content: 'Yanıt. 【R1】 \u202e' })
    .some(problem => /yön karakteri/u.test(problem)));
  for (const malformed of [{}, { cards: 'not an array', anchors: {} }]) {
    const stats = qualificationTurn('stop', [], malformed, []);
    assert.deepEqual([stats.cards, stats.anchors], [0, 0]);
    assert.ok(descriptorProblems('Yanıt.', malformed).some(problem => /tanımlayıcısı istemcide geçersiz/u.test(problem)));
  }
});

test('ICE-3 aynı kartın her çapası kendi kişi seçimini taşır', () => {
  const cards = { anchors: [{ strong: 1, card: 'c1' }, { strong: 3, card: 'c1' }] };
  const selections = descriptorCardSelections('**Mehmet Kaya** and **1** more people. 【R1】\n\n**Selin Çelik** and **1** more people. 【R1】', cards);
  assert.deepEqual(selections.get('c1'), [{ excluded: ['Mehmet Kaya'] }, { excluded: ['Selin Çelik'] }]);
});

test('ICE-3 saklanan yüzdede aynı sayılar yanlış dönem etiketini veya düz metin oranını doğrulamaz', () => {
  const view = oracleView({ seed: temporalBenchmarkSeed(TODAY), sicil: ICE3_PROFILES.B, today: TODAY });
  const { expect } = scenarios.get('q22');
  const scopes = expect.arithmetic.operands.map(({ filters }) => oracleScope(view, filters));
  const evidence = expect.arithmetic.operands.map(({ filters }, i) => ({
    evidenceId: 'R' + (i + 1), tool: 'rota_task_analytics', data: { filters, totals: { total: scopes[i].length } }
  }));
  const cards = {
    cards: scopes.flatMap((tasks, i) => tasks.length ? [{ id: 'c' + i, kind: 'tasks', total: tasks.length, items: tasks.map(({ id }) => ({ id })) }] : []),
    anchors: scopes.flatMap((tasks, i) => tasks.length ? [{ strong: i, card: 'c' + i }] : [])
  };
  const content = 'Ağustos 2026 döneminde **' + scopes[0].length + '** görev tamamlandı. 【R1】 '
    + 'Eylül 2026 döneminde **' + scopes[1].length + '** görev tamamlandı (bitiş tarihi eksik görevler sayılara girmediğinden toplam değişim yorumlanmadı). 【R2】 Yüzde değişim hesaplanmadı.';
  const check = (answer = content, descriptor = cards) => ice3ExpectationProblems({ expect, finish: 'stop', view, evidence, cards: descriptor, content: answer,
    claims: accountAnswer({ content: answer, finish: 'stop' }) });
  assert.deepEqual(check(), []);
  assert.ok(check(content.replace('Ağustos', 'Eylül')).length);
  assert.ok(check(content.replace('【R1】', '【R2】')).length);
  assert.ok(check(content + ' Artış %100. 【R2】').length);
  assert.ok(check(content + ' The increase was 100 percent. 【R2】').length);
  assert.ok(check(content.replace('görev tamamlandı', 'görev tamamlanmadı')).length);
  assert.ok(check(content + ' Toplam tamamlanan görev sayısının azaldığı kesin olarak doğrulandı.').length);
  assert.ok(check(content, { ...cards, cards: [...cards.cards,
    { kind: 'compare', result: 'Fark: +2 (%22)', formula: '|11 − 9| / 9 × 100 ≈ %22', metrics: [] }] }).length);
});

test('ICE-3 oran iddiası karttaki işlenenlerin anlamını ve kendi atıflarını doğrular', () => {
  const view = oracleView({ seed: ice3QualificationSeed(TODAY), sicil: ICE3_PROFILES.B, today: TODAY });
  const { expect } = scenarios.get('q21');
  const tasks = [...view.tasks.values()];
  const overdue = tasks.filter(task => task.overdue).length;
  const open = tasks.filter(task => task.open).length;
  const rate = Math.round(100 * overdue / open);
  const evidence = [
    { evidenceId: 'R1', tool: 'rota_task_analytics', data: { totals: { overdue } } },
    { evidenceId: 'R2', tool: 'rota_task_analytics', data: { totals: { open } } }
  ];
  const metrics = [{ label: 'Gecikmiş görev', value: String(overdue) }, { label: 'Açık görev', value: String(open) }];
  const card = { id: 'c1', kind: 'calc', metrics, result: '%' + rate, formula: overdue + ' / ' + open + ' × 100 ≈ %' + rate };
  const ratio = 'Açık ' + open + ' görevin ' + overdue + ' tanesi (**%' + rate + '**) gecikmiş. ';
  const check = (content, shown = card) => ice3ExpectationProblems({ expect, finish: 'stop', view, evidence, content,
    cards: { anchors: [{ strong: 0, card: 'c1' }, { strong: 1, card: 'c1' }], cards: [shown] },
    claims: accountAnswer({ content, finish: 'stop' }) });
  assert.deepEqual(check(ratio + '【R1】【R2】'), []);
  assert.ok(check(ratio + '【R1】【R2】', { ...card, formula: card.formula.replace('× 100', '× 1000') }).length);
  assert.ok(check(ratio.replace(`Açık ${open} görevin ${overdue}`, 'Açık 999 görevin 998') + '【R1】【R2】').length);
  assert.ok(check(ratio + '【R1】 Diğer **ölçü**. 【R2】').length);
  assert.ok(check(ratio + '【R1】【R2】', { ...card, metrics: metrics.map((metric, index) => ({ ...metric, label: metrics[1 - index].label })) }).length);
});
