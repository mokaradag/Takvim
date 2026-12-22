import assert from 'node:assert/strict';
import test from 'node:test';
import { act } from 'react';
import { key, mountDom } from './helpers/clientDomHarness.mjs';
import { answerChartText, normalizeAnswerChart } from '../src/domain/ai/answerChart.js';
import { pointerSentence } from '../src/domain/ai/groundedPropositions.js';
import { scheduleGeometry, seriesGeometry } from '../src/features/ai/assistant/grafikGeometrisi.js';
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
      assert.equal(rows[i].getAttribute('aria-label'), `${items[i].label}: Açık ${a}, Biten ${b}`);
      assert.equal(copy.split('\n')[i + 2], `${items[i].label}\t${a}\t${b}`);
    }
    assert.equal(rows[2].querySelector('.assistant-chart-stack').style.getPropertyValue('--chart-ratio'), '0');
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
  assert.deepEqual(scheduleGeometry(items), [{ left: 0, width: 50 }, { left: 0, width: 100 }, { left: 50, width: 50 }]);
  const gantt = draw(t, { ...base, type: 'gantt', locale: 'en', items: [items[0]] });
  assert.equal(gantt.querySelector('.assistant-chart-gantt .assistant-chart-span').style.width, '100%');
  assert.equal(gantt.querySelector('.assistant-chart-meta').textContent, '1 value · Source R1');
  const milestone = draw(t, { ...base, type: 'milestone', locale: 'en', items: [{ label: 'A', date: last }] });
  assert.equal(milestone.querySelector('.assistant-chart-meta').textContent, '1 value · Source R1');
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
  const widths = () => [...host.querySelectorAll('svg path[stroke-width]')].map(node => node.getAttribute('stroke-width'));
  act(() => rows[0].focus());
  assert.deepEqual(widths(), ['2', '1']);
  act(() => rows[1].dispatchEvent(new MouseEvent('mouseover', { bubbles: true })));
  assert.deepEqual(widths(), ['1', '2']);
  assert.equal(document.activeElement, rows[0]);
  assert.deepEqual(rows.map(row => row.tabIndex), [0, -1, -1]);
  act(() => rows[1].dispatchEvent(new MouseEvent('mouseout', { bubbles: true })));
  assert.deepEqual(widths(), ['2', '1']);
  key('ArrowDown');
  assert.equal(document.activeElement, rows[1]);
  assert.deepEqual(widths(), ['1', '2']);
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

test('odaklanan kaynak başka bir kaynağın üzerine gelindikten sonra klavyeyle ipucunu geri alır', async t => {
  const { AssistantMarkdown } = await import('../src/features/ai/assistant/AssistantMarkdown.jsx');
  const evidence = ['R1', 'R2'].map(id => ({ id, label: 'Doğrulanmış kayıt ' + id }));
  const { host, unmount } = mountDom(AssistantMarkdown, { text: 'Bir 【R1】 ve iki 【R2】', evidence, rotaData: true });
  t.after(unmount);
  const [a, b] = host.querySelectorAll('.assistant-md-cite');
  const wait = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 120)); });
  act(() => a.focus());
  await wait();
  assert.ok(a.hasAttribute('aria-describedby'));
  act(() => b.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })));
  await wait();
  assert.ok(b.hasAttribute('aria-describedby'));
  assert.ok(!a.hasAttribute('aria-describedby'));
  act(() => b.dispatchEvent(new MouseEvent('mouseout', { bubbles: true })));
  key('Enter', a);
  await wait();
  assert.equal(document.activeElement, a);
  assert.ok(a.hasAttribute('aria-describedby'));
  assert.equal(document.querySelectorAll('[role="tooltip"]').length, 1);
  key('Escape', a);
  assert.equal(document.querySelectorAll('[role="tooltip"]').length, 0);
});
