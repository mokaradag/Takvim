/**
 * Bilgin ICE-3 · kanıt kartı deneyimi: grafik sözleşmesi, sunucu kurucusu, çizim ve etkileşim (JSDOM, gerçek React).
 *
 * Sınananlar:
 *   - Yeni isteğe bağlı alanlar (görev koleksiyonunun durum bileşimi, ölçünün tam sayısı, varlık kartının bileşen çubukları)
 *     katı doğrulanır; tutarsız ya da bozuk alan bütün tanımlayıcıyı düşürür (kapalı ret).
 *   - Sunucu bileşimi yalnızca bütün nüfus gösterildiğinde, bileşen çubuklarını yalnızca aracın alt küme tanımı ve parça ≤ taban
 *     eşitsizliğiyle kurar; grafik alanları kimlik, Sicil ya da alan yolu taşımaz.
 *   - Grafikler yardımcı teknolojiden gizlidir; her çubuğun etiketi ve doğrulanmış sayısı metin olarak okunur; tarayıcı yeni sayı
 *     yazmaz. Tek görevli ya da tek durumlu nüfusta bileşim şeridi çizilmez. Yön simgesi değer yargısı taşıyan renk kullanmaz.
 *   - Kart tetikleyicisine bağlı kalır: tetikleyici görünürken dış kaydırma kartı kapatmaz, görünür alandan çıkınca kapatır.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import React, { act } from 'react';
import { click, key, mountDom } from './helpers/clientDomHarness.mjs';
import { registerServerOnlyShim } from './helpers/serverOnlyShim.mjs';

registerServerOnlyShim();

const { EvidenceReference, EvidenceCardActionsContext } = await import('../src/features/ai/assistant/EvidenceCard.jsx');
const { EVIDENCE_CARD_LIMITS, EVIDENCE_CARD_VERSION, bindingMark, normalizeEvidenceCards } = await import('../src/domain/ai/evidenceCards.js');
const { buildEvidenceCards, settleEvidenceBindings } = await import('../src/server/ai/assistant/evidenceCards.js');

const GENERATED_AT = '2026-11-27T08:00:00.000Z';
const taskId = (n) => `21000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const item = (n, overrides = {}) => ({ id: taskId(n), title: `Görev ${n}`, project: 'Altyapı', status: 'in_progress', overdue: false, overdueDays: null, due: '2026-12-10',
  finished: null, progress: 30, assignees: ['Ayşe Demir'], hiddenAssignees: 0, assignment: 'visible', ...overrides });
const tasksCard = (overrides = {}) => ({ id: 'c1', kind: 'tasks', title: 'Görevler', tone: 'neutral', generatedAt: GENERATED_AT, scopePartial: false, total: 4,
  items: [item(1, { status: 'done', finished: '2026-11-20', progress: 100 }), item(2), item(3, { status: 'todo', overdue: true, overdueDays: 3, due: '2026-11-24' }), item(4, { status: 'todo' })],
  people: [{ name: 'Ayşe Demir', tasks: 4 }], unassigned: 0, undisclosed: 0, breakdown: { todo: 2, inProgress: 1, done: 1, overdue: 1 }, ...overrides });
const describe = (cards, anchors = cards.map((entry, index) => ({ strong: index, text: String(index + 1), card: entry.id }))) => normalizeEvidenceCards({ v: EVIDENCE_CARD_VERSION, cards, anchors });
const entityCard = (overrides = {}) => ({ id: 'c1', kind: 'person', title: 'Ayşe Demir', tone: 'neutral', generatedAt: GENERATED_AT, scopePartial: false,
  metrics: [{ label: 'Açık görev', value: '8', n: 8 }, { label: 'Devam eden', value: '3', n: 3 }, { label: 'Gecikmiş', value: '6', n: 6 }, { label: '7 gün içinde terminli', value: '0', n: 0 }],
  total: 0, items: [], share: { base: 0, parts: [1, 2, 3], tones: ['progress', 'overdue', 'due'] }, ...overrides });

/* ── Sözleşme ─────────────────────────────────────────────── */

test('ICE-3 durum bileşimi yalnızca tam nüfusta ve kartın satırlarıyla birebir aynıysa kabul edilir', () => {
  assert.deepEqual(describe([tasksCard()]).cards[0].breakdown, { todo: 2, inProgress: 1, done: 1, overdue: 1 });
  for (const [name, breakdown, overrides] of [
    ['satırlarla çelişen durum', { todo: 1, inProgress: 2, done: 1, overdue: 1 }, {}],
    ['satırlarla çelişen gecikme', { todo: 2, inProgress: 1, done: 1, overdue: 2 }, {}],
    ['toplamı tutmayan bileşim', { todo: 3, inProgress: 1, done: 1, overdue: 1 }, {}],
    ['eksi değer', { todo: -1, inProgress: 1, done: 1, overdue: 1 }, {}],
    ['kısmi önizlemede bileşim', { todo: 2, inProgress: 1, done: 1, overdue: 1 }, { total: 9 }],
    ['nesne olmayan bileşim', [2, 1, 1, 1], {}]
  ]) {
    assert.equal(describe([tasksCard({ breakdown, ...overrides })]), null, name);
  }
  const single = { ...tasksCard(), kind: 'task', total: 1, items: [item(1)], breakdown: { todo: 0, inProgress: 1, done: 0, overdue: 0 } };
  assert.equal(describe([single]), null, 'tekil görev kartı bileşim taşıyamaz');
  assert.equal(describe([entityCard({ breakdown: tasksCard().breakdown })]), null, 'varlık kartı bileşim taşıyamaz');
  assert.equal(describe([tasksCard({ share: entityCard().share })]), null, 'görev kartı varlık payı taşıyamaz');
  const withoutBreakdown = tasksCard();
  delete withoutBreakdown.breakdown;
  assert.equal(describe([withoutBreakdown]).cards[0].breakdown, undefined, 'alan isteğe bağlıdır');
});

test('ICE-3 ölçünün tam sayısı görünen değerin Türkçe ya da İngilizce biçimi değilse tanımlayıcı düşer', () => {
  const calc = (metrics) => ({ id: 'c1', kind: 'calc', title: 'Oran', tone: 'neutral', generatedAt: GENERATED_AT, scopePartial: false, metrics, result: '%50', formula: '1.234 / 2.468 × 100 = %50' });
  assert.equal(describe([calc([{ label: 'Pay', value: '1', n: 1 }])]), null);
  assert.ok(describe([calc([{ label: 'Pay', value: '1.234', n: 1234 }, { label: 'Payda', value: '2.468', n: 2468 }])]));
  assert.ok(describe([calc([{ label: 'Pay', value: '1,234', n: 1234 }, { label: 'Payda', value: '2,468', n: 2468 }])]), 'İngilizce biçim');
  for (const [name, metric] of [['farklı sayı', { label: 'Pay', value: '12', n: 13 }], ['biçimsiz binlik', { label: 'Pay', value: '1234', n: 1234 }],
    ['ondalık', { label: 'Pay', value: '1,5', n: 1.5 }], ['eksi', { label: 'Pay', value: '-1', n: -1 }], ['metin sayı', { label: 'Pay', value: '12', n: '12' }]]) {
    assert.equal(describe([calc([metric, { label: 'Payda', value: '40', n: 40 }])]), null, name);
  }
});

test('ICE-3 bileşen çubuğunda parça tabanı aşamaz; sıra, ton ve taban doğrulanır', () => {
  assert.deepEqual(describe([entityCard()]).cards[0].share, { base: 0, parts: [1, 2, 3], tones: ['progress', 'overdue', 'due'] });
  const metrics = entityCard().metrics;
  for (const [name, share, overrides] of [
    ['parça tabanı aşıyor', { base: 1, parts: [0], tones: ['neutral'] }, {}],
    ['taban parçada yineleniyor', { base: 0, parts: [0, 1], tones: ['neutral', 'progress'] }, {}],
    ['yinelenen parça', { base: 0, parts: [1, 1], tones: ['progress', 'progress'] }, {}],
    ['aralık dışı sıra', { base: 0, parts: [9], tones: ['neutral'] }, {}],
    ['bilinmeyen ton', { base: 0, parts: [1], tones: ['red'] }, {}],
    ['ton sayısı tutmuyor', { base: 0, parts: [1, 2], tones: ['progress'] }, {}],
    ['boş parça listesi', { base: 0, parts: [], tones: [] }, {}],
    ['sayısız taban', { base: 0, parts: [1], tones: ['progress'] }, { metrics: [{ label: 'Açık görev', value: '8' }, ...metrics.slice(1)] }],
    ['sıfır taban', { base: 3, parts: [1], tones: ['progress'] }, {}]
  ]) {
    assert.equal(describe([entityCard({ share, ...overrides })]), null, name);
  }
});

/* ── Sunucu kurucusu ─────────────────────────────────────── */

const summary = (id) => ({ id, kind: 'task-analytics', label: 'Görev özeti', generatedAt: GENERATED_AT, complete: true, truncated: false, partial: false, counts: { returned: 1, total: 1 }, highlights: [] });
const row = (n, overrides = {}) => ({ taskId: taskId(n), title: `Görev ${n}`, project: { projectId: '30000000-0000-4000-8000-000000000001', name: 'Altyapı' }, status: 'in_progress',
  overdue: false, targetFinish: '2026-12-10', assignees: [{ name: 'Ayşe Demir', sicil: 900100 }], assignment: 'visible', ...overrides });

function build(parts, entries, locale = 'tr') {
  const list = parts.map(([, bind]) => bind);
  const text = parts.map(([shown], index) => `**${bindingMark(index + 1)}${shown}**`).join(' ve ');
  const settled = settleEvidenceBindings({ normalized: `${text}.` }, list);
  return buildEvidenceCards({ evidenceBindings: settled.evidenceBindings, finalText: settled.normalized, entries, locale, summaries: entries.map((entry) => summary(entry.id)), citedIds: entries.map((entry) => entry.id) });
}

function analyticsEntry({ total, ids, rows, field = 'data.totals.open' }) {
  const leaf = field.split('.').at(-1);
  return { id: 'R1', tool: 'rota_task_analytics', args: {}, round: 1,
    cardPopulation: { sets: new Map([[field, Object.freeze({ size: total, ids: ids.map(taskId) })]]), rows: new Map(rows.map((entry) => [entry.taskId, entry])), assignments: new Map() },
    payload: { tool: 'rota_task_analytics', data: { totals: { [leaf]: total } }, complete: true, truncated: false, returnedCount: total, totalCount: total } };
}

test('ICE-3 sunucu durum bileşimini yalnızca bütün nüfus gösterildiğinde kurar', () => {
  const rows = [row(1), row(2, { status: 'todo', overdue: true, overdueDays: 2, targetFinish: '2026-11-25' }), row(3, { status: 'todo' })];
  const bind = { type: 'tasks', evidenceId: 'R1', field: 'data.totals.open', count: 3, title: 'Açık görevler', tone: 'neutral' };
  const full = build([['3', bind]], [analyticsEntry({ total: 3, ids: [1, 2, 3], rows })]).descriptor.cards[0];
  assert.deepEqual(full.breakdown, { todo: 2, inProgress: 1, done: 0, overdue: 1 });
  const partial = build([['40', { ...bind, count: 40 }]], [analyticsEntry({ total: 40, ids: [1, 2, 3], rows })]).descriptor.cards[0];
  assert.equal(partial.items.length, 3);
  assert.equal(partial.breakdown, undefined, 'kısmi önizlemenin bileşimi nüfusun bileşimi değildir');
});

test('ICE-3 varlık kartı bileşen çubuklarını aracın alt küme tanımıyla kurar; çelişkili parçada çubuk göndermez', () => {
  const person = (values) => ({ sicil: 900100, name: 'Ayşe Demir', openTasks: 8, inProgress: 3, overdue: 6, dueNext7Days: 0, ...values });
  const entry = (values) => ({ id: 'R2', tool: 'rota_workload_summary', args: {}, round: 1, cardPopulation: { sets: new Map(), rows: new Map(), assignments: new Map() },
    payload: { tool: 'rota_workload_summary', data: { people: [person(values)] }, complete: true, truncated: false, returnedCount: 1, totalCount: 1 } });
  const bind = { type: 'entity', evidenceId: 'R2', row: 'data.people.0', entity: 'person' };
  const card = build([['Ayşe Demir', bind]], [{ ...entry({}), id: 'R2' }]).descriptor.cards[0];
  assert.equal(card.kind, 'person');
  assert.deepEqual(card.metrics.map((metric) => [metric.label, metric.value, metric.n]), [['Açık görev', '8', 8], ['Devam eden', '3', 3], ['Gecikmiş', '6', 6], ['7 gün içinde terminli', '0', 0]]);
  assert.deepEqual(card.share, { base: 0, parts: [1, 2, 3], tones: ['progress', 'overdue', 'due'] });
  const inconsistent = build([['Ayşe Demir', bind]], [entry({ overdue: 9 })]).descriptor.cards[0];
  assert.equal(inconsistent.share, undefined, 'parça tabanı aşınca çubuk yoktur; ölçüler yine gösterilir');
  assert.equal(inconsistent.metrics.length, 4);
  const large = build([['Ayşe Demir', bind]], [entry({ openTasks: 1200000 })], 'en').descriptor.cards[0];
  assert.equal(large.locale, 'en');
  assert.equal(large.share, undefined);
  assert.deepEqual(large.metrics[0], { label: 'Open tasks', value: '1,200,000' });
  assert.doesNotMatch(JSON.stringify(card), /sicil|900100|data\.people|R2/u, 'grafik alanları kimlik ya da alan yolu taşımaz');
});

test('ICE-3 portföy projesinin kartı bütün görünür görevleri taban alır', () => {
  const project = { projectId: '30000000-0000-4000-8000-000000000001', name: 'Altyapı', code: 'ALT', tasks: { total: 10, open: 7, overdue: 2, dueNext7Days: 1, done: 3 } };
  const entry = { id: 'R3', tool: 'rota_portfolio_summary', args: {}, round: 1, cardPopulation: { sets: new Map(), rows: new Map(), assignments: new Map() },
    payload: { tool: 'rota_portfolio_summary', data: { projects: [project] }, complete: true, truncated: false, returnedCount: 1, totalCount: 1 } };
  const card = build([['Altyapı', { type: 'entity', evidenceId: 'R3', row: 'data.projects.0', entity: 'project' }]], [entry]).descriptor.cards[0];
  assert.equal(card.kind, 'project');
  assert.equal(card.metrics[card.share.base].n, 10);
  assert.deepEqual(card.share.parts.map((index) => card.metrics[index].n), [7, 2, 1, 3]);
});

/* ── Çizim ve etkileşim ───────────────────────────────────── */

function Harness({ shown, text = '4', openTask = () => {} }) {
  return React.createElement(EvidenceCardActionsContext.Provider, { value: { openTask } },
    React.createElement('p', null, 'Değer ', React.createElement(EvidenceReference, { card: shown, receivedAt: Date.now(), text }, React.createElement('strong', null, text)), '.'),
    React.createElement('button', { type: 'button', id: 'disari' }, 'Dışarı'));
}
const cardNode = () => document.querySelector('.ice-card');
const open = (view) => click(view.host.querySelector('.ice-ref'));
const viewportChange = (event = 'scroll') => act(async () => {
  window.dispatchEvent(new window.Event(event));
  await new Promise(resolve => window.requestAnimationFrame(resolve));
});

test('ICE-3 görev kartının bileşim şeridi yardımcı teknolojiden gizlidir; durum ve gecikme sayıları metin olarak okunur', () => {
  const view = mountDom(Harness, { shown: describe([tasksCard()]).cards[0] });
  try {
    open(view);
    const track = cardNode().querySelector('.ice-compose-track');
    assert.equal(track.getAttribute('aria-hidden'), 'true');
    assert.equal(cardNode().querySelector('.ice-compose-overdue').getAttribute('aria-hidden'), 'true');
    const legend = [...cardNode().querySelectorAll('.ice-legend li')].map((node) => node.textContent);
    assert.deepEqual(legend, ['Tamamlandı1', 'Devam ediyor1', 'Yapılacak2', 'Gecikmiş1']);
    assert.equal(cardNode().querySelector('.ice-eyebrow').textContent, 'Görev kanıtı');
    assert.equal(cardNode().getAttribute('aria-label'), 'Görevler: 4 görev', 'erişilebilir ad değişmez');
    // Kişi listesi tek kişide çubuk taşımaz (karşılaştırma yoktur).
    assert.equal(cardNode().querySelectorAll('.ice-chip-bar').length, 0);
  } finally {
    view.unmount();
  }
});

test('ICE-3 tek görevli ya da tek durumlu nüfusta durum şeridi çizilmez; gecikme yalnızca tondan çıkmıyorsa gösterilir', () => {
  const allDone = tasksCard({ total: 2, items: [item(1, { status: 'done', finished: '2026-11-20' }), item(2, { status: 'done', finished: '2026-11-21' })],
    people: [{ name: 'Ayşe Demir', tasks: 2 }], breakdown: { todo: 0, inProgress: 0, done: 2, overdue: 0 }, tone: 'done' });
  const lateTodo = tasksCard({ total: 2, items: [item(1, { status: 'todo', overdue: true, overdueDays: 2, due: '2026-11-25' }), item(2, { status: 'todo' })],
    people: [{ name: 'Ayşe Demir', tasks: 1 }, { name: 'Can Er', tasks: 1 }], breakdown: { todo: 2, inProgress: 0, done: 0, overdue: 1 } });
  const allLate = { ...lateTodo, tone: 'overdue', items: lateTodo.items.map((entry) => ({ ...entry, overdue: true, overdueDays: 2, due: '2026-11-25' })), breakdown: { todo: 2, inProgress: 0, done: 0, overdue: 2 } };
  for (const [shown, track, overdue] of [[allDone, false, false], [lateTodo, false, true], [allLate, false, false]]) {
    const view = mountDom(Harness, { shown: describe([shown]).cards[0] });
    try {
      open(view);
      assert.equal(Boolean(cardNode().querySelector('.ice-compose-track')), track);
      assert.equal(Boolean(cardNode().querySelector('.ice-compose-overdue')), overdue);
    } finally {
      view.unmount();
    }
  }
  // İki kişili tam listede kişi çubukları çizilir.
  const view = mountDom(Harness, { shown: describe([lateTodo]).cards[0] });
  try {
    open(view);
    assert.equal(cardNode().querySelectorAll('.ice-chip-bar[aria-hidden="true"]').length, 2);
  } finally {
    view.unmount();
  }
});

test('ICE-3 varlık kartı ana sayıyı ve tabana oranlanan bileşen çubuklarını etiket ve sayıyla gösterir', () => {
  const view = mountDom(Harness, { shown: describe([entityCard()]).cards[0], text: 'Ayşe Demir' });
  try {
    open(view);
    assert.equal(cardNode().querySelector('.ice-hero-value').textContent, '8');
    assert.equal(cardNode().querySelector('.ice-hero-unit').textContent, 'açık görev');
    const bars = [...cardNode().querySelectorAll('.ice-bars li')];
    assert.deepEqual(bars.map((node) => [node.className, node.querySelector('.ice-bar-label').textContent, node.querySelector('.ice-bar-value').textContent]),
      [['is-progress', 'Devam eden', '3'], ['is-overdue', 'Gecikmiş', '6'], ['is-due', '7 gün içinde terminli', '0']]);
    assert.ok(bars.every((node) => node.querySelector('.ice-bar-track').getAttribute('aria-hidden') === 'true'));
    const widths = bars.map((node) => node.querySelector('.ice-bar-track > span').style.width);
    assert.equal(widths[2], '0%', 'sıfır değer boş çubuktur');
    assert.match(widths[1], /75\.000%/u, 'parça tabana oranlanır (6 / 8)');
  } finally {
    view.unmount();
  }
});

test('ICE-3 hesap kartı pay ve paydayı tek şeritte, karşılaştırma kartı iki değeri ortak ölçekte ve nötr yön simgesiyle çizer', () => {
  const calc = { id: 'c1', kind: 'calc', title: 'Açık işlerde gecikme oranı', tone: 'overdue', generatedAt: GENERATED_AT, scopePartial: false,
    metrics: [{ label: 'Gecikmiş görev', value: '12', n: 12 }, { label: 'Açık görev', value: '40', n: 40 }], result: '%30', formula: '12 / 40 × 100 = %30' };
  const compare = { id: 'c2', kind: 'compare', title: 'Dönem karşılaştırması', tone: 'neutral', generatedAt: GENERATED_AT, scopePartial: false,
    metrics: [{ label: 'Ağustos 2026', value: '8', n: 8 }, { label: 'Eylül 2026', value: '6', n: 6 }], result: 'Fark: −2 (azalış %25)', formula: '|6 − 8| / 8 × 100 ≈ %25' };
  const descriptor = describe([calc, compare]);
  let view = mountDom(Harness, { shown: descriptor.cards[0], text: '%30' });
  try {
    open(view);
    assert.match(cardNode().querySelector('.ice-ratio-track > span').style.width, /30\.000%/u);
    assert.equal(cardNode().querySelector('.ice-ratio-track').getAttribute('aria-hidden'), 'true');
    assert.deepEqual([...cardNode().querySelectorAll('.ice-ratio-legend span')].map((node) => node.textContent), ['12 Gecikmiş görev', '40 Açık görev']);
    assert.equal(cardNode().querySelector('.ice-facts.is-metrics'), null, 'işlenenler şerit açıklamasında yazılır; liste yinelenmez');
    assert.equal(cardNode().querySelector('.ice-formula-text').textContent, '12 / 40 × 100 = %30');
  } finally {
    view.unmount();
  }
  view = mountDom(Harness, { shown: descriptor.cards[1], text: '%25' });
  try {
    open(view);
    const widths = [...cardNode().querySelectorAll('.ice-bars.is-compare .ice-bar-track > span')].map((node) => node.style.width);
    assert.match(widths[0], /100\.000%/u);
    assert.match(widths[1], /75\.000%/u, 'iki değer aynı sıfır tabanlı ölçektedir');
    const icon = cardNode().querySelector('.ice-hero-icon');
    assert.equal(icon.getAttribute('aria-hidden'), 'true');
    assert.doesNotMatch(cardNode().querySelector('.ice-hero').className, /is-up|is-down/u, 'yön değer yargısı taşıyan sınıf almaz');
    assert.equal(cardNode().querySelector('.ice-hero-value').textContent, 'Fark: −2 (azalış %25)');
  } finally {
    view.unmount();
  }
});

test('ICE-3 çok ölçülü hesap ve karşılaştırma kartları her ölçüyü ve doğru yönü gösterir', () => {
  const common = { id: 'c1', title: 'Çok ölçülü kanıt', tone: 'neutral', generatedAt: GENERATED_AT, scopePartial: false };
  const metric = (label, n) => ({ label, value: String(n), n });
  for (const card of [
    { ...common, kind: 'calc', result: '%50', metrics: [metric('Parça', 2), metric('Taban', 4), metric('Ek ölçü', 1)] },
    { ...common, kind: 'compare', result: 'Fark: −2', metrics: [metric('Önceki', 8), metric('Ara', 11), metric('Güncel', 6)] }
  ]) {
    const view = mountDom(Harness, { shown: describe([card]).cards[0] });
    try {
      open(view);
      if (card.kind === 'calc') {
        assert.ok(cardNode().querySelector('.ice-ratio'));
        assert.match(cardNode().querySelector('.ice-facts.is-metrics').textContent, /Ek ölçü.*1/u);
      } else {
        assert.equal(cardNode().querySelectorAll('.ice-bars.is-compare li').length, 3);
        assert.match(cardNode().querySelector('.is-current').textContent, /Güncel.*6/u);
        assert.match(cardNode().querySelector('.ice-hero-icon path').getAttribute('d'), /^M12 5v14/u);
      }
    } finally {
      view.unmount();
    }
  }
});

test('ICE-3 koleksiyon tablosunun ilk sayı sütunundaki çubuk yalnızca görseldir; sayı metni değişmez', () => {
  const projects = { id: 'c1', kind: 'projects', title: 'Projeler', tone: 'neutral', generatedAt: GENERATED_AT, scopePartial: false, total: 3,
    columns: ['Açık', 'Gecikmiş'], rows: [{ name: 'Altyapı', values: [1200, 5] }, { name: 'Mobil', values: [600, 3] }, { name: 'Veri', values: [null, 1] }] };
  const view = mountDom(Harness, { shown: describe([projects]).cards[0], text: '3' });
  try {
    open(view);
    const leads = [...cardNode().querySelectorAll('td.is-lead')];
    assert.deepEqual(leads.map((node) => node.querySelector('.ice-cell-value').textContent), ['1.200', '600', '—']);
    assert.equal(leads[2].querySelector('.ice-cell-bar'), null, 'bilinmeyen değerin çubuğu yoktur');
    assert.match(leads[1].querySelector('.ice-cell-bar > span').style.width, /50\.000%/u);
    assert.ok(leads.slice(0, 2).every((node) => node.querySelector('.ice-cell-bar').getAttribute('aria-hidden') === 'true'));
  } finally {
    view.unmount();
  }
});

test('ICE-3 kartın alt şeridi kaynağı ve yanıt anını klavyeyle kaydırılabilen gövdeye dahil eder', () => {
  const view = mountDom(Harness, { shown: describe([tasksCard()]).cards[0] });
  try {
    open(view);
    const foot = cardNode().querySelector('.rich-tip-foot');
    assert.ok(foot);
    assert.equal(cardNode().querySelector('.rich-tip-body[tabindex="0"]').contains(foot), true);
    assert.match(foot.textContent, /Doğrulanmış Rota verisi/u);
    assert.match(foot.textContent, /Veri zamanı: .* · yanıt anındaki değerler/u);
  } finally {
    view.unmount();
  }
});

test('ICE-3 tetikleyici görünür kaldıkça dış kaydırma kartı kapatmaz; tetikleyici görünür alandan çıkınca kapatır', async () => {
  const view = mountDom(Harness, { shown: describe([tasksCard()]).cards[0] });
  try {
    const trigger = view.host.querySelector('.ice-ref');
    let rect = { top: 100, left: 40, bottom: 118, right: 70, width: 30, height: 18, x: 40, y: 100 };
    trigger.getBoundingClientRect = () => rect;
    view.host.style.overflowX = 'clip';
    view.host.style.overflowY = 'visible';
    view.host.getBoundingClientRect = () => ({ left: 0, right: 300, top: 150, bottom: 300 });
    act(() => trigger.focus());
    key('Enter', trigger);
    assert.ok(cardNode(), 'kart açık');
    await viewportChange();
    assert.ok(cardNode(), 'yatay kırpma ana kapsayıcının dikey taşmasını gizlemez');
    const wrapper = trigger.parentElement;
    wrapper.style.display = 'contents';
    wrapper.style.overflow = 'hidden';
    await viewportChange();
    assert.ok(cardNode(), 'kutu üretmeyen ata tetikleyiciyi kırpmaz');
    wrapper.style.display = '';
    wrapper.style.overflow = '';
    view.host.style.overflowY = 'hidden';
    view.host.getBoundingClientRect = () => ({ left: 0, right: 300, width: 300, top: 0, bottom: 110, height: 110 });
    Object.defineProperties(view.host, { offsetHeight: { value: 110 }, clientHeight: { value: 90 }, clientTop: { value: 10 } });
    trigger.parentElement.style.position = 'fixed';
    await viewportChange();
    assert.ok(cardNode(), 'sabit tetikleyicinin dışında kalan taşma onu kırpmaz');
    trigger.parentElement.style.position = '';
    await viewportChange('resize');
    assert.equal(cardNode(), null, 'taşma kabının yalnız sınırı içinde kalan tetikleyici kartı kapatır');
  } finally {
    view.unmount();
  }
});

test('ICE-3 dış kaydırma, tetikleyici görünür olsa da süresi dolan kartı kapatır', async (t) => {
  const now = Date.now();
  t.mock.timers.enable({ apis: ['Date'], now });
  const view = mountDom(Harness, { shown: describe([tasksCard()]).cards[0] });
  try {
    const trigger = view.host.querySelector('.ice-ref');
    trigger.getBoundingClientRect = () => ({ top: 100, left: 40, bottom: 118, right: 70, width: 30, height: 18 });
    open(view);
    assert.ok(cardNode());
    t.mock.timers.setTime(now + EVIDENCE_CARD_LIMITS.ttlMs);
    await viewportChange();
    assert.equal(cardNode(), null);
  } finally {
    view.unmount();
  }
});

/* ── Güvenlik ve yaşam döngüsü ────────────────────────────── */

const { phase4eConversation } = await import('./helpers/phase4eScenario.mjs');
const { captureConsole } = await import('./helpers/aiStack.mjs');
const { ICE3_PROFILES, ice3QualificationSeed } = await import('./helpers/ice3QualificationSeed.mjs');
const VALUE_PLAN = { intent: 'rota', language: 'tr', request: { layout: 'auto', operation: 'value', metrics: ['tasks.open'], population: { tool: 'rota_task_analytics' }, filters: { assignee: 'me' } } };

test('ICE-3 yalın değer yanıtının kartı yalnızca done olayındadır; kalıcı ileti, kalıcı kanıt ve günlük kart ya da grafik alanı taşımaz', async (t) => {
  const lines = captureConsole(t);
  const { ask, stack } = phase4eConversation(t, { sicil: ICE3_PROFILES.B, seed: ice3QualificationSeed('2026-09-30'), now: new Date('2026-09-30T09:00:00Z') });
  const result = await ask({ text: 'Kaç açık görevim var?', plan: VALUE_PLAN });
  const cards = normalizeEvidenceCards(result.done.evidenceCards);
  assert.ok(cards, 'yalın değer yanıtı kart taşımalı');
  assert.equal(cards.cards[0].kind, 'tasks');
  assert.ok(cards.cards[0].breakdown, 'tam nüfuslu kart durum bileşimini taşır');
  const persisted = JSON.stringify([stack.db.aiConversationMessages, stack.db.aiMessageEvidence]);
  assert.doesNotMatch(persisted, /evidenceCards|breakdown|"share"|"anchors"|\u001e|\u001f/u, 'kalıcı kayıt kart verisi taşımaz');
  assert.doesNotMatch(lines.join('\n'), /breakdown|evidenceCards|"share"/u, 'günlük kart verisi taşımaz');
  assert.doesNotMatch(JSON.stringify(result.done.evidenceCards), /sicil|evidenceId|data\.totals|R1|access/iu, 'tanımlayıcı kimlik, alan yolu ya da erişim düzeyi taşımaz');
});

test('ICE-3 model düzeni kapalı yapılandırmada yalın doğrulanmış anlatım bağsız kalır (belgelenmiş sınır korunur)', async (t) => {
  captureConsole(t);
  const { ask } = phase4eConversation(t, { sicil: ICE3_PROFILES.B, seed: ice3QualificationSeed('2026-09-30'), now: new Date('2026-09-30T09:00:00Z'), composition: false });
  const result = await ask({ text: 'Kaç açık görevim var?', plan: VALUE_PLAN });
  assert.equal(result.answer.finishReason, 'stop');
  assert.equal(result.done.evidenceCards, undefined);
});

test('ICE-3 grafik alanlarındaki kötü niyetli ya da beklenmeyen değerler bütün tanımlayıcıyı düşürür', () => {
  const polluted = JSON.parse('{"todo":2,"inProgress":1,"done":1,"overdue":1,"__proto__":{"todo":9}}');
  assert.ok(describe([tasksCard({ breakdown: polluted })]), 'yalnızca bilinen alanlar okunur; prototip anahtarı değer değiştirmez');
  assert.equal(describe([tasksCard({ breakdown: Object.assign(Object.create({ evil: true }), { todo: 2, inProgress: 1, done: 1, overdue: 1 }) })]), null, 'düz nesne olmayan bileşim');
  assert.equal(describe([entityCard({ share: { base: 0, parts: [1], tones: ['overdue"><img src=x onerror=alert(1)>'] } })]), null, 'bilinmeyen ton');
  assert.equal(describe([entityCard({ metrics: [{ label: 'Açık\u202Egörev', value: '8', n: 8 }, ...entityCard().metrics.slice(1)] })]), null, 'yön denetimli etiket');
  assert.equal(describe([entityCard({ share: { base: '0', parts: [1], tones: ['progress'] } })]), null, 'metin sıra');
  const huge = entityCard({ metrics: [{ label: 'Açık görev', value: '1.000.001', n: 1000001 }, ...entityCard().metrics.slice(1)] });
  assert.equal(describe([huge]), null, 'üst sınırı aşan sayı');
});

test('ICE-3 grafik çizilemeyen hesapta metrikleri gösterir ve İngilizce tablo sayısını yerelleştirir', () => {
  const calc = { id: 'c1', kind: 'calc', title: 'Ratio', tone: 'neutral', generatedAt: GENERATED_AT, scopePartial: false,
    metrics: [{ label: 'Count', value: '1', n: 1 }, { label: 'Count', value: '0', n: 0 }], result: 'Unavailable' };
  const projects = { id: 'c2', kind: 'projects', title: 'Projects', tone: 'neutral', generatedAt: GENERATED_AT, scopePartial: false,
    locale: 'en', total: 1200, columns: ['Open'], rows: [{ name: 'Project', values: [1200] }] };
  const [ratio, collection] = describe([calc, projects]).cards;
  const view = mountDom(Harness, { shown: ratio });
  try {
    open(view);
    assert.equal(cardNode().querySelector('.ice-ratio'), null);
    assert.deepEqual([...cardNode().querySelectorAll('.ice-facts.is-metrics dd')].map(node => node.textContent), ['1', '0']);
    assert.deepEqual([...cardNode().querySelectorAll('.ice-facts.is-metrics dt')].map(node => node.textContent), ['Count', 'Count']);
  } finally {
    view.unmount();
  }
  const english = mountDom(Harness, { shown: collection, text: '1,200' });
  try {
    open(english);
    assert.equal(cardNode().querySelector('.ice-hero-value').textContent, '1,200');
    assert.equal(cardNode().querySelector('.ice-cell-value').textContent, '1,200');
  } finally {
    english.unmount();
  }
});

test('ICE-3 gizli ortak sorumlu kişi listesini kısmi yapar', () => {
  const card = describe([tasksCard({
    people: [{ name: 'Ayşe Demir', tasks: 3 }, { name: 'Deniz Kaya', tasks: 1 }],
    items: tasksCard().items.map((task, index) => index === 0 ? { ...task, assignees: ['Deniz Kaya'], hiddenAssignees: 1 } : task)
  })]).cards[0];
  const view = mountDom(Harness, { shown: card });
  try {
    open(view);
    assert.match(cardNode().querySelector('.ice-people').textContent, /kısmi önizlemedir/u);
    assert.equal(cardNode().querySelector('.ice-chip-bar'), null);
  } finally {
    view.unmount();
  }
});


test('ICE-3 kişi özeti olmadığında satırdaki kırpılma açıklanır', () => {
  const input = tasksCard({ people: [], items: tasksCard().items.map((task, index) => index === 0 ? { ...task, assigneesClipped: true } : task) });
  const view = mountDom(Harness, { shown: describe([input]).cards[0] });
  try {
    open(view);
    assert.match(cardNode().querySelector('.ice-people').textContent, /kısmi önizlemedir/u);
    assert.equal(cardNode().querySelector('.ice-chip-bar'), null);
  } finally {
    view.unmount();
  }
});

test('ICE-3 tam kişi özeti, görev satırındaki adlar kırpılsa da kesin katkıları gösterir', () => {
  const card = describe([tasksCard({
    people: [{ name: 'Ayşe Demir', tasks: 4 }, { name: 'Deniz Kaya', tasks: 1 }],
    items: tasksCard().items.map((task, index) => index === 0
      ? { ...task, assigneesClipped: true } : task)
  })]).cards[0];
  const view = mountDom(Harness, { shown: card });
  try {
    open(view);
    assert.equal(cardNode().querySelectorAll('.ice-chip-bar').length, 2);
    assert.doesNotMatch(cardNode().querySelector('.ice-people').textContent, /kısmi önizlemedir|≥/u);
  } finally {
    view.unmount();
  }
});

test('ICE-3 İngilizce bileşen çubuğunun başlığında İngilizce küçük harf kullanılır', () => {
  const metrics = [{ label: 'In progress', value: '8', n: 8 }, ...entityCard().metrics.slice(1)];
  const card = describe([entityCard({ locale: 'en', metrics })]).cards[0];
  const view = mountDom(Harness, { shown: card });
  try {
    open(view);
    assert.equal(cardNode().querySelector('.ice-hero-unit').textContent, 'in progress');
  } finally {
    view.unmount();
  }
});
