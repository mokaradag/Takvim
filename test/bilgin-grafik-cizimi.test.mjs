import assert from 'node:assert/strict';
import test from 'node:test';
import { act } from 'react';
import { click, key, mountDom } from './helpers/clientDomHarness.mjs';
import { answerChartText, normalizeAnswerChart } from '../src/domain/ai/answerChart.js';
import { pointerSentence } from '../src/domain/ai/groundedPropositions.js';
import { axisLabels, axisTicks, scheduleGeometry, seriesGeometry, spreadLabels } from '../src/features/ai/assistant/grafikGeometrisi.js';
import { donutSlicePath } from '../src/components/charts/donutGeometry.js';

const { AnswerChart } = await import('../src/features/ai/assistant/AnswerChart.jsx');
const base = { version: 1, locale: 'tr', title: 'Görevler', unit: 'count', evidence: ['R1'] };

function draw(t, spec) {
  const normalized = normalizeAnswerChart(spec);
  assert.ok(normalized, spec.type);
  const { host, unmount } = mountDom(AnswerChart, { spec: normalized });
  t.after(unmount);
  return host;
}

test('yüzde yığınları ham sayıları ve payları korur, boş satırda pay üretmez', t => {
  const items = [[19999, 1], [20000, 0], [0, 0], [1, 1]].map((values, i) => ({ label: 'ABCD'[i], values }));
  for (const type of ['percentColumn', 'percentStacked']) {
    const spec = { ...base, type, series: ['Açık', 'Biten'], items };
    const rows = draw(t, spec).querySelectorAll('.assistant-chart-row');
    const copy = answerChartText(spec);
    for (const [i, a, b] of [[0, '19.999 (<%100)', '1 (%0,005)'], [1, '20.000 (%100)', '0 (%0)'],
      [2, '0 (—)', '0 (—)'], [3, '1 (%50)', '1 (%50)']]) {
      assert.equal(rows[i].getAttribute('aria-label'), `${items[i].label}: Açık ${a}, Biten ${b}, Toplam ${['20.000', '20.000', '0 (—)', '2'][i]}`);
      assert.equal(copy.split('\n')[i + 2], `${items[i].label}\t${a}\t${b}\t${['20.000', '20.000', '0', '2'][i]}`);
    }
    assert.equal(rows[2].querySelector('.assistant-chart-stack'), null, 'boş grupta çubuk çizilmez');
    assert.equal(rows[2].querySelector('.assistant-chart-value').textContent, '0 (—)');
    assert.equal(rows[1].querySelectorAll('.assistant-chart-stack-part').length, 1, 'sıfır değer ince bir dilim gibi görünmez');
    assert.equal(normalizeAnswerChart({ ...spec, items: items.map(item => ({ ...item, values: [0, 0] })) }), null);
    assert.match(answerChartText({ ...spec, locale: 'en' }), /19,999 \(<100%\)\t1 \(0.005%\)/);
    assert.doesNotMatch(answerChartText({ ...spec, type: 'stacked' }), /%/);
  }
});

test('tek pozitif pay tam pasta olur ve küçük pasta diliminden ayırıcı açısı düşülmez', t => {
  const slices = (type, a, b) => draw(t, { ...base, type, items: [{ label: 'A', value: a }, { label: 'B', value: b }] })
    .querySelectorAll('.assistant-chart-slice');
  const full = slices('pie', 0, 6);
  assert.equal(full.length, 1);
  assert.equal(full[0].getAttribute('d'), donutSlicePath(66, 66, 66, 0, -90, 270));
  assert.equal(slices('pie', 99, 1)[1].getAttribute('d'), donutSlicePath(66, 66, 66, 0, 266.4, 270));
  assert.equal(slices('donut', 99, 1)[1].getAttribute('d'), donutSlicePath(66, 66, 66, 48, 267.2, 269.2));
});

test('Gantt başlangıç ve bitişi kapsar, tek günlük işi tam gün gösterir', t => {
  const first = '2026-01-01', last = '2026-01-02';
  const items = [[first, first], [first, last], [last, last]].map(([start, date], i) => ({ label: String(i), start, date }));
  assert.deepEqual(scheduleGeometry(items).spans, [{ left: 0, width: 50 }, { left: 0, width: 100 }, { left: 50, width: 50 }]);
  const gantt = draw(t, { ...base, type: 'gantt', locale: 'en', items: [items[0]] });
  assert.equal(gantt.querySelector('.assistant-chart-dates .assistant-chart-span').style.width, '100%');
  assert.equal(gantt.querySelector('.assistant-chart-meta').textContent, '1 value · Source 1');
  const milestone = draw(t, { ...base, type: 'milestone', locale: 'en', items: [{ label: 'A', date: last }] });
  assert.equal(milestone.querySelector('.assistant-chart-meta').textContent, '1 value · Source 1');
});

test('bugün çizgisi yalnız takvim bugüne yakınsa ölçeğe girer', () => {
  const plan = [{ start: '2026-03-01', date: '2026-03-10' }];
  const inside = scheduleGeometry(plan, '2026-03-05');
  assert.deepEqual(inside.spans, [{ left: 0, width: 100 }]);
  assert.ok(Math.abs(inside.today - 45) < 1e-9, 'günün ortası gösterilir');
  const soon = scheduleGeometry(plan, '2026-03-15');
  assert.ok(soon.spans[0].width < 100 && soon.today > soon.spans[0].width && soon.today < 100);
  assert.equal(scheduleGeometry(plan, '2027-03-05').today, null, 'uzak bugün takvimi sıkıştırmaz');
  assert.deepEqual(scheduleGeometry(plan, '2027-03-05').spans, [{ left: 0, width: 100 }]);
  assert.equal(scheduleGeometry(plan).today, null);
});

test('eksen kılavuzları sıfırdan başlar, en büyük değeri kapsar ve sayımlarda kesir üretmez', () => {
  assert.deepEqual(axisTicks(12), [0, 5, 10, 15]);
  assert.deepEqual(axisTicks(1, true), [0, 1]);
  assert.deepEqual(axisTicks(7, true), [0, 5, 10]);
  for (const max of [Number.MIN_VALUE, 1e-320, 0.3, 1, 2, 3, 9, 10, 33, 99, 100, 101, 20000, 1234567]) {
    const ticks = axisTicks(max, max >= 1);
    assert.equal(ticks[0], 0);
    assert.ok(ticks.at(-1) > 0 && ticks.every(Number.isFinite));
    assert.ok(ticks.at(-1) >= max - 1e-9 && ticks.at(-2) < max, `${max}: ${ticks}`);
    assert.ok(ticks.length <= 5, `${max}: ${ticks}`);
    if (max >= 1) assert.ok(ticks.every(Number.isInteger), `${max}: ${ticks}`);
  }
});

test('çizgi sonu etiketleri sıralarını korur, birbirine binmez ve alanda kalır', () => {
  assert.deepEqual(spreadLabels([20, 120], 30, 10, 150), [20, 120]);
  for (const positions of [[50, 50, 50], [148, 149, 150], [10, 11, 12], [90, 40, 91]]) {
    const placed = spreadLabels(positions, 32, 10, 150);
    const sorted = [...placed].sort((a, b) => a - b);
    assert.ok(sorted.every((y, i) => !i || y - sorted[i - 1] >= 32 - 1e-9), `${placed}`);
    assert.ok(sorted[0] >= 10 - 1e-9 && sorted.at(-1) <= 150 + 1e-9, `${placed}`);
    positions.forEach((a, i) => positions.forEach((b, j) => { if (a < b) assert.ok(placed[i] < placed[j]); }));
  }
});

test('dönem adları üst üste binmeden seyrelir; ilk ve son dönem her zaman yazılır', () => {
  const labels = Array.from({ length: 24 }, (_, i) => `${i + 1}. hafta`);
  const positions = labels.map((_, i) => 20 + i * 14);
  const measure = (text) => text.length * 6;
  const shown = axisLabels(labels, positions, { min: 0, max: 360, measure });
  assert.equal(shown[0].index, 0);
  assert.equal(shown.at(-1).index, 23);
  assert.ok(shown.length > 2 && shown.length < 24);
  assert.ok(shown.every((item, i) => !i || item.left - shown[i - 1].right >= 12));
  assert.ok(shown.every((item) => item.left >= 0 && item.right <= 360));
  const long = axisLabels(['29–31 Ekim 2026 (kısmi)', '1–3 Aralık 2026 (kısmi)'], [20, 180], { min: 0, max: 200, measure });
  assert.deepEqual(long.map((item) => item.index), [0, 1]);
  assert.ok(long[0].right <= long[1].left, 'sığmayan iki uç yarıya kısalır');
  assert.equal(axisLabels(['Tek'], [100], { min: 0, max: 200, measure }).length, 1);
});

test('gecikme anlatan seri her türde aynı renktedir; öteki seriler sıra rengini korur', t => {
  const items = ['A', 'B', 'C'].map((label) => ({ label, values: [2, 3, 4] }));
  for (const type of ['stacked', 'stackedColumn', 'multiLine']) {
    const host = draw(t, { ...base, type, items, series: ['Açık', 'Gecikmiş', 'Biten'] });
    const swatches = [...host.querySelectorAll('.assistant-chart-series-legend .assistant-chart-swatch, svg g[class*="assistant-chart-series"]')].slice(0, 3);
    assert.ok(swatches[1].getAttribute('class').includes('assistant-chart-series-late'), type);
    assert.ok(!swatches[0].getAttribute('class').includes('series-late'), type);
  }
  const plain = draw(t, { ...base, type: 'stacked', items: items.map((item) => ({ ...item, values: item.values.slice(1) })), series: ['Gecikmemiş', 'Zamanında'] });
  assert.equal(plain.querySelector('.assistant-chart-series-late'), null, 'olumsuzu gecikme değildir');
});

test('zaman serisinin değer tablosu kapalı başlar, her dönemi ve değeri taşır', t => {
  const items = Array.from({ length: 24 }, (_, i) => ({ label: `${i + 1}. hafta`, value: i }));
  const host = draw(t, { ...base, type: 'line', items });
  assert.ok(host.querySelector('polyline'));
  assert.equal(host.querySelector('polygon'), null);
  const table = host.querySelector('.assistant-chart-data');
  assert.equal(table.tagName, 'DETAILS');
  assert.equal(table.open, false);
  assert.equal(table.querySelector('summary').textContent, 'Değer tablosu');
  assert.equal(table.querySelectorAll('.assistant-chart-measures[role]').length, 24);
  assert.equal(host.querySelectorAll('.assistant-chart-dot').length, 1, 'sık dizide yalnız son dönem işaretlenir');
  assert.equal(host.querySelectorAll('.assistant-chart-hit').length, 24);
});

test('plan ve gerçekleşen sayaçları yalnız bitiş gününde değişir, tek gün yalnız nokta üretir', t => {
  for (const type of ['burnup', 'burndown']) {
    const days = ['2026-01-01', '2026-01-11', '2026-01-13'];
    const items = days.map((label, i) => ({ label, values: [[1, 0], [2, 1], [3, 3]][i].map(v => type === 'burnup' ? v : 3 - v) }));
    const spec = { ...base, type, items, series: ['Plan', 'Gerçekleşen'] };
    for (const { path, points: [a, b, c] } of seriesGeometry(spec).lines) {
      assert.equal(path, `${a.x},${a.y} ${b.x},${a.y} ${b.x},${b.y} ${c.x},${b.y} ${c.x},${c.y}`);
      assert.ok(Math.abs((b.x - a.x) / (c.x - a.x) - 10 / 12) < 1e-9);
    }
    const host = draw(t, spec);
    assert.match(host.querySelector('svg').textContent, /1 Ocak 2026/);
    assert.match(host.querySelector('.assistant-chart-measures[role]').getAttribute('aria-label'), /^1 Ocak 2026,/);
    assert.match(answerChartText(spec), /11 Ocak 2026\t/);
    const single = { ...spec, locale: 'en', items: items.slice(-1) };
    const dot = draw(t, single);
    assert.equal(dot.querySelector('polyline'), null);
    assert.equal(dot.querySelectorAll('circle').length, 2);
    assert.doesNotMatch(dot.innerHTML, /NaN|Infinity|2026-01-13/);
    assert.match(answerChartText(single), /13 January 2026/);
    assert.equal(normalizeAnswerChart({ ...single, items: [{ label: '2026-02-30', values: [1, 1] }] }), null);
  }
});

test('tek seri üç dönemle alan oluşturur, çok çizgili grafik için ikinci seri gerekir', t => {
  const spec = { ...base, type: 'area', series: ['Biten'], items: ['Ocak', 'Şubat', 'Mart'].map((label, i) => ({ label, values: [i] })) };
  assert.equal(draw(t, spec).querySelectorAll('polygon').length, 1);
  assert.equal(normalizeAnswerChart({ ...spec, type: 'multiLine' }), null);
  assert.equal(normalizeAnswerChart({ ...spec, items: spec.items.slice(1) }), null);
});

test('sıfır alanlı balonlarda fare vurgusu sekme durağını taşımaz, ok tuşları artı işaretini vurgular', t => {
  const items = [[2, 1, 0], [3, 2, 0], [4, 3, 2]].map((values, i) => ({ label: String(i), values }));
  const spec = { ...base, items, type: 'bubble', series: ['Açık', 'Geciken', 'Yaklaşan'] };
  const host = draw(t, spec);
  const rows = [...host.querySelectorAll('.assistant-chart-measures[role]')];
  const widths = () => [...host.querySelectorAll('svg .assistant-chart-empty-dot')].map(node => node.getAttribute('stroke-width'));
  act(() => rows[0].focus());
  assert.deepEqual(widths(), ['2.5', '1.5']);
  act(() => rows[1].dispatchEvent(new MouseEvent('mouseover', { bubbles: true })));
  assert.deepEqual(widths(), ['1.5', '2.5']);
  assert.equal(document.activeElement, rows[0]);
  assert.deepEqual(rows.map(row => row.tabIndex), [0, -1, -1]);
  act(() => rows[1].dispatchEvent(new MouseEvent('mouseout', { bubbles: true })));
  assert.deepEqual(widths(), ['2.5', '1.5']);
  key('ArrowDown');
  assert.equal(document.activeElement, rows[1]);
  assert.deepEqual(widths(), ['1.5', '2.5']);
  assert.equal(host.querySelectorAll('circle').length, 1);
  const heat = draw(t, { ...spec, type: 'heatmap' });
  assert.equal(heat.querySelector('.assistant-chart-swatch'), null);
  assert.deepEqual([...heat.querySelectorAll('strong')].map(node => node.textContent), spec.series);
});

test('grafik yönlendirmesi her iki dilde de tarih, zaman ve durum ailelerini ayırır', () => {
  for (const locale of ['tr', 'en']) {
    const pointer = chartType => pointerSentence({ type: 'chart', chartType }, locale);
    for (const [family, types] of [['timeline', ['milestone', 'gantt']], ['line', ['burnup', 'burndown', 'area', 'multiLine']],
      ['stacked', ['stackedColumn', 'percentStacked', 'percentColumn']]]) {
      assert.notEqual(pointer(family), pointer('bar'));
      for (const type of types) assert.equal(pointer(type), pointer(family));
    }
  }
});

test('satırlar sıralanınca odaklanan ölçüm ve tek sekme durağı korunur', t => {
  const items = [[2, 1], [3, 2], [4, 3]].map(values => ({ label: 'Aynı başlık', values }));
  const spec = normalizeAnswerChart({ ...base, items, type: 'heatmap', series: ['Açık', 'Geciken'] });
  const { host, render, unmount } = mountDom(AnswerChart, { spec });
  t.after(unmount);
  const rows = () => [...host.querySelectorAll('.assistant-chart-measures[role]')];
  const last = rows()[2];
  act(() => last.focus());
  render({ spec: normalizeAnswerChart({ ...spec, items: [items[2], items[1]] }) });
  assert.equal(rows()[0], last);
  assert.equal(document.activeElement, last);
  assert.deepEqual(rows().map(row => row.tabIndex), [0, -1]);
  assert.match(last.getAttribute('aria-label'), /Açık 4/);
});

test('örtüşen plan çizgisi, kaydırılabilir ölçüler ve kısmi dönem adı erişilebilir kalır', t => {
  const items = ['2026-01-01', '2026-01-03'].map((label, i) => ({ label, values: [i, i] }));
  const host = draw(t, { ...base, type: 'burnup', items, series: ['Plan', 'Gerçekleşen'] });
  const lines = host.querySelectorAll('polyline');
  assert.equal(lines[0].getAttribute('points'), lines[1].getAttribute('points'));
  assert.ok(lines[1].getAttribute('stroke-dasharray'));
  assert.equal(host.querySelector('.assistant-chart-matrix').tabIndex, 0);
  const labels = ['29–31 Ekim 2026 (kısmi)', 'Kasım', '1–3 Aralık 2026 (kısmi)'];
  const area = draw(t, { ...base, type: 'area', series: ['Biten'], items: labels.map((label, i) => ({ label, values: [i] })) });
  assert.ok(area.querySelector('svg').textContent.includes(labels[0]));
  assert.ok(area.querySelector('svg').textContent.includes(labels[2]));
});

test('halka ve pasta açıklaması sıralamada odağı izler, silinen satırın vurgusunu kaldırır', t => {
  for (const type of ['donut', 'pie']) {
    const items = ['Bir', 'İki', 'Üç'].map((label, i) => ({ label, value: i + 1 }));
    const spec = normalizeAnswerChart({ ...base, items, type });
    const { host, render, unmount } = mountDom(AnswerChart, { spec });
    t.after(unmount);
    const rows = () => [...host.querySelectorAll('.assistant-chart-legend-item')];
    const active = () => [...host.querySelectorAll('.assistant-chart-slice')].map(item => item.classList.contains('is-active'));
    const last = rows()[2];
    act(() => last.focus());
    assert.deepEqual(active(), [false, false, true]);
    render({ spec: { ...spec, items: [items[2], items[1], items[0]] } });
    assert.equal(document.activeElement, last);
    assert.equal(rows()[0], last);
    assert.deepEqual(active(), [true, false, false]);
    render({ spec: { ...spec, items: items.slice(0, 2) } });
    assert.deepEqual(active(), [false, false]);
    assert.equal(rows().filter(row => row.tabIndex === 0).length, 1);
  }
});

test('kaynak numarası kartını klavyeyle açar; aynı anda tek kart açıktır ve sabit kartı imleç örtmez', async t => {
  const { AssistantMarkdown } = await import('../src/features/ai/assistant/AssistantMarkdown.jsx');
  const evidence = ['R1', 'R2'].map(id => ({ id, label: 'Doğrulanmış kayıt ' + id, highlights: [{ label: 'Açık görev', value: '62' }] }));
  const { host, unmount } = mountDom(AssistantMarkdown, { text: 'Bir 【R1】 ve iki 【R2】', evidence, rotaData: true });
  t.after(unmount);
  const [a, b] = host.querySelectorAll('.assistant-md-cite');
  const cards = () => [...document.querySelectorAll('.rich-tip.is-source')];
  const wait = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 200)); });
  assert.deepEqual([a.textContent, b.textContent], ['1', '2']);
  assert.equal(a.getAttribute('aria-label'), 'Kaynak 1: Doğrulanmış kayıt R1');
  act(() => a.focus());
  key('Enter', a);
  await wait();
  assert.equal(cards().length, 1);
  assert.equal(cards()[0].getAttribute('role'), 'dialog');
  assert.match(cards()[0].textContent, /Doğrulanmış kayıt R1.*Açık görev62/);
  act(() => b.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })));
  await wait();
  assert.equal(cards().length, 1);
  assert.match(cards()[0].textContent, /R1/, 'okunan kart imleç geçince değişmez');
  click(b);
  await wait();
  assert.equal(cards().length, 1);
  assert.match(cards()[0].textContent, /R2/, 'tıklanan kaynak öncekinin yerini alır');
  key('Escape');
  assert.equal(cards().length, 0);
  assert.equal(document.activeElement === b, true, 'odak numaraya döner');
});

test('birden küçük değerler çizgi ve dağılım eksenlerinde ayrışır', () => {
  const items = [[0, 0], [0.001, 0.002]].map((values, i) => ({ label: String(i), values }));
  const frame = { top: 0, bottom: 100, left: 0, right: 100 };
  for (const type of ['scatter', 'bubble', 'multiLine']) {
    const spec = type === 'bubble'
      ? { items: items.map((row) => ({ ...row, values: [...row.values, 1] })), series: ['A', 'B', 'C'] }
      : { items, series: ['A', 'B'] };
    const geometry = seriesGeometry({ type, ...spec }, frame);
    const [a, b] = geometry.points || geometry.lines[1].points;
    assert.ok(b.x - a.x >= 50 && a.y - b.y >= 50);
  }
});

test('uzun toplam halkanın üzerine taşmadan açıklamada eksiksiz görünür', t => {
  const items = [{ label: 'İlk dönem', value: 1e12 }, { label: 'Son dönem', value: 999999999999 }];
  const host = draw(t, { ...base, type: 'donut', items });
  assert.equal(host.querySelector('.assistant-chart-ring-total'), null);
  assert.equal(host.querySelector('.assistant-chart-donut-sum').textContent, 'Toplam 1.999.999.999.999');
  assert.equal(host.querySelectorAll('.assistant-chart-legend-item').length, 2);
});

test('kaynaklı dış bağlantıların erişilebilir adları birbirinden ayrılır', async t => {
  const { AssistantMarkdown } = await import('../src/features/ai/assistant/AssistantMarkdown.jsx');
  const evidence = [{ id: 'R1', label: 'Kayıt' }];
  const text = '[Proje raporu 【R1】](https://example.test/p) ve [Görev açıklaması 【R1】](https://example.test/g)';
  const { host, unmount } = mountDom(AssistantMarkdown, { text, evidence, rotaData: true });
  t.after(unmount);
  const links = [...host.querySelectorAll('a')];
  assert.equal(links.length, 2);
  assert.match(links[0].getAttribute('aria-label'), /Proje raporu/);
  assert.match(links[1].getAttribute('aria-label'), /Görev açıklaması/);
  assert.equal(host.querySelector('a .assistant-md-cite'), null);
  assert.equal(host.querySelectorAll('.assistant-md-cite').length, 2);
});

test('çizgi etiketleri ölçü hassasiyetini ve üç dizinin çizgi türünü korur', t => {
  const items = [0, 0.011, 0.014].map((value, i) => ({ label: String(i), value }));
  const spec = { ...base, items, type: 'line', unit: 'days' };
  assert.match(answerChartText(spec), /0,011 gün[\s\S]*0,014 gün/);
  assert.match(draw(t, spec).querySelector('svg').textContent, /0,014 gün/);
  const multi = draw(t, { ...base, type: 'multiLine', series: ['A', 'B', 'C'], items: items.map(({ label }) => ({ label, values: [1, 2, 3] })) });
  assert.equal(multi.querySelectorAll('.assistant-chart-swatch.is-dashed').length, 2);
});

test('çakışan balonlar ipucunu paylaşır, komşu merkez büyük balonun altında kalmaz', t => {
  const items = [[1, 1, 3], [1, 1, 4], [2, 2, 5], [10000, 10000, 2]].map((values, i) => ({ label: String(i), values }));
  const host = draw(t, { ...base, items, type: 'bubble', series: ['Açık', 'Geciken', 'Yaklaşan'] });
  assert.equal(host.querySelectorAll('svg .assistant-chart-dot').length, 4);
  const hedefler = [...host.querySelectorAll('.assistant-chart-hit')].map(node => node.getAttribute('d'));
  assert.equal(hedefler.length, 5);
  assert.equal(new Set(hedefler).size, 5);
});

test('halka ve pasta payı kalıcı erişilebilir satır adındadır', t => {
  for (const type of ['donut', 'pie']) {
    const host = draw(t, { ...base, type, items: [{ label: 'A', value: 3 }, { label: 'B', value: 1 }] });
    assert.match(host.querySelector('.assistant-chart-legend-item').getAttribute('aria-label'), /A: 3, Pay %75/);
  }
});

test('fareyle başka satıra geçilen çubukta ilk Escape ipucunu kapatır, kaydırma eski konumu kaldırır', async t => {
  const host = draw(t, { ...base, type: 'bar', items: [{ label: 'A', value: 3 }, { label: 'B', value: 1 }] });
  const [a, b] = host.querySelectorAll('.assistant-chart-row');
  const bekle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 120)); });
  act(() => a.focus()); await bekle();
  assert.ok(document.querySelector('.answer-tip'));
  act(() => host.dispatchEvent(new window.Event('scroll')));
  assert.equal(document.querySelector('.answer-tip'), null);
  const kapali = new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  act(() => a.dispatchEvent(kapali));
  assert.equal(kapali.defaultPrevented, false);
  act(() => b.dispatchEvent(new window.MouseEvent('mouseover', { bubbles: true }))); await bekle();
  assert.match(document.querySelector('.answer-tip').textContent, /B/);
  const escape = new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  act(() => a.dispatchEvent(escape));
  assert.ok(escape.defaultPrevented);
  assert.equal(document.querySelector('.answer-tip'), null);
  act(() => b.focus()); await bekle();
  assert.match(document.querySelector('.answer-tip').textContent, /B/);
});

test('aynı merkezdeki on balonun ortak ölçüleri tek ipucunda, alanların tümü tabloda okunur', async t => {
  const items = Array.from({ length: 10 }, (_, i) => ({ label: `Proje ${i + 1}`, values: [20, 5, i + 1] }));
  const host = draw(t, { ...base, items, type: 'bubble', series: ['Açık', 'Geciken', 'Biten'] });
  const hedef = host.querySelector('.assistant-chart-hit');
  act(() => hedef.focus());
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 120)); });
  const ipucu = document.querySelector('.answer-tip');
  assert.match(ipucu.textContent, /10 kayıt aynı konumda.*tabloya/);
  assert.equal(ipucu.querySelectorAll('.rt-row').length, 2);
  assert.match(host.querySelector('.assistant-chart-matrix').lastElementChild.getAttribute('aria-label'), /Proje 10.*Biten 10/);
});

test('Halkada ve pastada yalnız ilk Escape etkin ipucuna aittir', async t => {
  for (const type of ['donut', 'pie']) {
    const host = draw(t, { ...base, type, items: [{ label: 'A', value: 3 }, { label: 'B', value: 1 }] });
    const hedef = host.querySelector('.assistant-chart-legend-item');
    act(() => hedef.focus());
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 120)); });
    assert.ok(document.querySelector('.answer-tip'));
    for (const kapat of [true, false]) {
      const escape = new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
      act(() => hedef.dispatchEvent(escape));
      assert.equal(escape.defaultPrevented, kapat);
      assert.equal(document.querySelector('.answer-tip'), null);
    }
  }
});

test('Kaydırmayla kapatılan halka ve pasta ipucu odağı korur, Escape tuşunu bırakır', async t => {
  for (const type of ['donut', 'pie']) {
    const host = draw(t, { ...base, type, items: [{ label: 'A', value: 3 }, { label: 'B', value: 1 }] });
    const hedef = host.querySelector('.assistant-chart-legend-item');
    act(() => hedef.focus());
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 120)); });
    assert.ok(document.querySelector('.answer-tip'));
    act(() => window.dispatchEvent(new window.Event('scroll')));
    assert.equal(document.querySelector('.answer-tip'), null);
    assert.equal(document.activeElement, hedef);
    const escape = new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    act(() => hedef.dispatchEvent(escape));
    assert.equal(escape.defaultPrevented, false);
  }
});
