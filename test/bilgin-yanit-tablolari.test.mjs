/**
 * Kanıtlı yanıtın tabloları: tablo aynı hücrelerden grafiğe dönüşür, veri eklenmez,
 * eksik hücre sıfır sayılmaz; tablo her görünümde yerinde kalır.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import React, { act } from 'react';
import { button, click, mountDom } from './helpers/clientDomHarness.mjs';
import { createAssistantMarkdownParser } from '../src/features/ai/assistant/assistantMarkdown.js';
import { ANSWER_CHART_FENCE } from '../src/domain/ai/answerChart.js';
import { answerSections, isoDate, rankedList, readAnswerTable, sourceIds, tableForms } from '../src/features/ai/assistant/yanitTablosu.js';

const { AssistantMarkdown } = await import('../src/features/ai/assistant/AssistantMarkdown.jsx');
const { AssistantTurn } = await import('../src/features/ai/assistant/AssistantThread.jsx');

const parse = createAssistantMarkdownParser({ rotaData: true });
const KAYNAK = '\n\n_Kaynak:_ 【R1】';
const EVIDENCE = [{ id: 'R1', kind: 'task-list', label: 'Görev listesi', generatedAt: '2026-12-26T08:00:00.000Z', highlights: [] }];
const tablo = (...satirlar) => satirlar.map((hucreler) => `| ${hucreler.join(' | ')} |`).toSpliced(1, 0, `|${' --- |'.repeat(satirlar[0].length)}`).join('\n');
const GRUPLAR = [['Grup', 'Açık görev', 'Gecikmiş görev', 'Tamamlanan görev'], ['Yazılım', 33, 12, 14], ['Altyapı', 28, 12, 4], ['Kalite', 2, 0, 1], ['Satın Alma', 4, 1, 2]];
const GOREVLER = [['Görev', 'Gecikme (gün)', 'Termin', 'Sorumlular'], ['Yük testi · ALT · Altyapı', 21, '5 Aralık 2026', 'Mehmet Kaya'], ['Belge · KAP · KAP TOOL', 3, '1 Aralık 2026', 'Selin Çelik, Elif Arslan']];

function gorunumler(satirlar, son = KAYNAK) {
  const blocks = parse(tablo(...satirlar) + son);
  const section = answerSections(blocks).find((item) => item.sheet);
  return tableForms(readAnswerTable(blocks[section.index]), sourceIds(blocks[section.source]));
}
const turler = (...girdi) => gorunumler(...girdi).map(({ id, spec }) => `${id}:${spec.type}`);

function ciz(t, text, props = {}) {
  const view = mountDom(AssistantMarkdown, { text, rotaData: true, evidence: EVIDENCE, ...props });
  t.after(() => view.unmount());
  return view;
}

test('tarih ve tablo hücreleri iki dilde okunur, geçersiz tarih tarih sayılmaz', () => {
  assert.equal(isoDate('5 Aralık 2026'), '2026-12-05');
  assert.equal(isoDate('29 February 2028', 'en'), '2028-02-29');
  for (const text of ['31 Şubat 2026', '05 Aralık 2026', '5 Aralık', '5 aralık 2026', 'Terminsiz', '—']) assert.equal(isoDate(text), null, text);
  const [block] = parse(tablo(...GOREVLER));
  const table = readAnswerTable(block);
  assert.deepEqual(table.columns.map((column) => column.kind), ['late', 'date', 'people']);
  assert.deepEqual(table.rows[0], { name: 'Yük testi', detail: 'ALT · Altyapı' });
  const english = readAnswerTable(parse(tablo(['Group', 'Open tasks'], ['A', '1,250'], ['B', 3]))[0]);
  assert.deepEqual([english.locale, english.columns[0].values], ['en', [1250, 3]]);
});

test('açık ve gecikmiş görev tek yığında bölünür; toplam tablodaki açık görevdir', () => {
  const [bar] = gorunumler(GRUPLAR);
  assert.deepEqual(turler(GRUPLAR), ['cubuk:stacked', 'sutun:stackedColumn', 'nokta:scatter', 'isi:heatmap']);
  assert.deepEqual(bar.spec.series, ['Gecikmiş görev', 'Diğer açık görev']);
  assert.deepEqual(bar.spec.items.map(({ values }) => values[0] + values[1]), [33, 28, 2, 4]);
  // Gecikmiş sayısı açık sayısını aşıyorsa biri ötekinin parçası değildir.
  const uymaz = GRUPLAR.map((satir, i) => (i === 1 ? ['Yazılım', 5, 12, 14] : satir));
  assert.equal(gorunumler(uymaz)[0].spec.type, 'bar');
});

test('eksik hücre sıfır sayılmaz; kaynaksız, tek satırlı ve kalabalık tablo grafiğe çevrilmez', () => {
  const eksik = GRUPLAR.map((satir, i) => (i === 2 ? ['Altyapı', '—', 12, 4] : satir));
  for (const { spec } of gorunumler(eksik)) assert.ok(!JSON.stringify(spec).includes('Açık görev'), 'eksik sütun çizilmez');
  assert.deepEqual(turler([['Grup', 'Açık görev'], ['A', '—'], ['B', 3]]), []);
  assert.deepEqual(turler([['Grup', 'Açık görev'], ['A', 0], ['B', 0]]), [], 'tümü sıfır olan ölçü çizilmez');
  assert.deepEqual(turler(GRUPLAR, ''), []);
  assert.deepEqual(turler(GRUPLAR.slice(0, 2)), []);
  assert.deepEqual(turler([GRUPLAR[0], ...Array.from({ length: 25 }, (_, i) => [`Birim ${i}`, 3, 1, 2])]), []);
});

test('kalabalık ekip de grafiğe dönüşür: satır düşmez, sütunlar sıkışmaz, uzun tablo önce okunur', (t) => {
  const ekip = (kisi) => [['Kişi', 'Açık görev', 'Gecikmiş görev'], ...Array.from({ length: kisi }, (_, i) => [`Kişi ${i}`, i, Math.min(i, 2)])];
  for (const kisi of [11, 12, 13, 21, 24]) {
    const gorunen = gorunumler(ekip(kisi));
    assert.deepEqual(gorunen.map(({ id }) => id), kisi <= 12 ? ['cubuk', 'sutun', 'nokta', 'isi'] : ['cubuk', 'nokta', 'isi'], String(kisi));
    for (const { spec } of gorunen) assert.deepEqual(spec.items.map((item) => item.label), ekip(kisi).slice(1).map(([ad]) => ad));
  }
  assert.ok(ciz(t, tablo(...ekip(12)) + KAYNAK).host.querySelector('.answer-sheet-chart'));
  const uzun = ciz(t, tablo(...ekip(13)) + KAYNAK).host;
  assert.equal(uzun.querySelector('.answer-sheet-chart'), null);
  click(button('Çubuk', uzun));
  assert.equal(uzun.querySelectorAll('.answer-sheet-chart .assistant-chart-row').length, 13);
});

test('kişi satırı adıyla ve gizli işaretiyle başlar; tablonun metni değişmez', (t) => {
  const { host } = ciz(t, tablo(['Kişi', 'Açık görev'], ['Selin Çelik', 5], ['Mehmet Kaya', 3]) + KAYNAK);
  const adlar = [...host.querySelectorAll('tbody td.is-name')];
  assert.deepEqual(adlar.map((hucre) => hucre.querySelector('.answer-name').textContent), ['Selin Çelik', 'Mehmet Kaya']);
  for (const hucre of adlar) assert.equal(hucre.querySelector('.answer-person-mark').getAttribute('aria-hidden'), 'true');
});

test('yalnız ardışık aylar çizgiyle birleştirilir', () => {
  const aylar = (...adlar) => turler([['Ay', 'Tamamlanan görev'], ...adlar.map((ad, i) => [ad, i + 2])]);
  assert.deepEqual(aylar('Kasım 2026', 'Aralık 2026', 'Ocak 2027'), ['cizgi:line', 'cubuk:bar', 'sutun:column']);
  assert.deepEqual(aylar('Ağustos 2026', 'Ekim 2026', 'Kasım 2026'), ['cubuk:bar', 'sutun:column']);
});

test('görev listesi takvime ve gecikme çubuğuna dönüşür; satırlar tarih sırasındadır', () => {
  const [takvim, cubuk] = gorunumler(GOREVLER);
  assert.deepEqual(takvim.spec.items, [{ label: 'Belge · KAP · KAP TOOL', date: '2026-12-01' }, { label: 'Yük testi · ALT · Altyapı', date: '2026-12-05' }]);
  assert.deepEqual(takvim.extra.rowNumbers, [2, 1]);
  assert.deepEqual(takvim.extra.late, [3, 21], 'gecikme satırıyla birlikte sıralanır');
  assert.deepEqual([cubuk.id, cubuk.spec.unit, cubuk.spec.items.map((item) => item.value)], ['cubuk', 'days', [21, 3]]);
  const plan = [['Proje', 'Planlanan başlangıç', 'Planlanan bitiş'], ['A', '1 Ekim 2026', '31 Ocak 2027'], ['B', '1 Mayıs 2026', '20 Aralık 2026']];
  assert.ok(turler(plan).includes('zaman:gantt'));
  const terminsiz = GOREVLER.map((satir, i) => (i === 1 ? [satir[0], satir[1], '—', satir[3]] : satir));
  assert.deepEqual(turler(terminsiz), ['cubuk:bar'], 'terminsiz görev takvimde bir güne konmaz');
});

test('gecikebilecek teslimler görev satırıdır; uçtaki olasılık sütunu oran olarak kalır', () => {
  const satirlar = [['Teslim', 'Termin', 'Gecikme olasılığı (%)'], ['Yük testi · ALT · Altyapı', '5 Aralık 2026', '>%99,99'], ['Belge · KAP · KAP TOOL', '1 Aralık 2026', '%42,5']];
  const blocks = parse(tablo(...satirlar) + KAYNAK);
  const { index } = answerSections(blocks).find((item) => item.sheet);
  const table = readAnswerTable(blocks[index]);
  assert.equal(table.rowKind, 'task');
  assert.deepEqual(table.rows[0], { name: 'Yük testi', detail: 'ALT · Altyapı' });
  assert.deepEqual(table.columns.map((column) => [column.kind, column.values]), [['date', ['2026-12-05', '2026-12-01']], ['percent', [99.99, 42.5]]]);
  assert.ok(turler(satirlar).some((ad) => ad.startsWith('takvim')));
});

test('sınır değerli olasılık grafikte kesin sayıya dönüşmez; bütün değerler kesinse çubuk sunulur', () => {
  const teslimler = (...oranlar) => [['Teslim', 'Termin', 'Gecikme olasılığı (%)'], ['Yük testi · ALT · Altyapı', '5 Aralık 2026', oranlar[0]], ['Belge · KAP · KAP TOOL', '1 Aralık 2026', oranlar[1]]];
  assert.deepEqual(turler(teslimler('%80', '%42,5')), ['takvim:milestone', 'cubuk:bar']);
  assert.deepEqual(turler(teslimler('>%99,99', '%42,5')), ['takvim:milestone']);
  assert.deepEqual(turler(teslimler('%80', '<%0,01')), ['takvim:milestone']);
});

test('aynı adlı görevler grafikte bağlamlarıyla ayrılır', () => {
  const [takvim] = gorunumler([['Görev', 'Termin'], ['Test · ALT · Altyapı', '5 Aralık 2026'], ['Test · KAP · Kapı', '6 Aralık 2026']]);
  assert.deepEqual(takvim.spec.items.map((item) => item.label), ['Test · ALT · Altyapı', 'Test · KAP · Kapı']);
});

test('ölçüt ve kaynak satırı tablonun sayfasına girer, yanındaki metin girmez', () => {
  const blocks = parse(`Giriş.\n\n_Ölçüt: Müdürlük_\n\n${tablo(...GRUPLAR)}${KAYNAK}\n\n_Not: kapsam sınırlıdır._\n\n${tablo(...GOREVLER)}\n\nSonuç.`);
  assert.deepEqual(answerSections(blocks), [
    { index: 0 }, { index: 2, sheet: true, criteria: 1, source: 3 }, { index: 4 }, { index: 5, sheet: true, criteria: null, source: null }, { index: 6 }
  ]);
});

test('ölçü tablosu grafiğiyle, görev listesi tablosuyla açılır; tablo her görünümde kalır', (t) => {
  const view = ciz(t, tablo(...GRUPLAR) + KAYNAK);
  const { host } = view;
  assert.ok(host.querySelector('.answer-sheet-chart.is-stacked'));
  assert.equal(button('Çubuk', host).getAttribute('aria-pressed'), 'true');
  click(button('Isı', host));
  assert.ok(host.querySelector('.answer-sheet-chart.is-heatmap'));
  view.render({ text: tablo(...GOREVLER) + KAYNAK, rotaData: true, evidence: EVIDENCE });
  assert.equal(button('Tablo', host).getAttribute('aria-pressed'), 'true');
  view.render({ text: tablo(...GRUPLAR) + KAYNAK, rotaData: true, evidence: EVIDENCE });
  assert.equal(host.querySelectorAll('table').length, 1);
  click(button('Tablo', host));
  assert.equal(host.querySelector('.answer-sheet-chart'), null);
  assert.equal(host.querySelectorAll('tbody tr').length, 4);

  const liste = ciz(t, tablo(...GOREVLER) + KAYNAK).host;
  assert.equal(liste.querySelector('.answer-sheet-chart'), null);
  click(button('Takvim', liste));
  assert.match(liste.querySelector('.answer-sheet-chart').textContent, /21 gün gecikti/u);
});

test('yanıtta grafik varsa tablo sade açılır, seçim yine sunulur', (t) => {
  const metin = tablo(...GRUPLAR) + KAYNAK;
  const grafik = '```rota-chart\n' + JSON.stringify({ version: 1, type: 'bar', locale: 'tr', title: 'Açık', unit: 'count', evidence: ['R1'], items: [{ label: 'A', value: 1 }, { label: 'B', value: 2 }] }) + '\n```\n\n';
  for (const gecersiz of [grafik.replace('R1', 'R8'), grafik.replace('"bar"', '"?"')]) {
    assert.ok(ciz(t, gecersiz + metin).host.querySelector('.answer-sheet-chart'));
  }
  const { host } = ciz(t, grafik + metin);
  assert.equal(host.querySelector('.answer-sheet-chart'), null);
  assert.ok(button('Çubuk', host));
});

test('eksik değer tabloda çizgi, sıfır sıfırdır; hücre rolleri ve sütun adları dar görünümde de vardır', (t) => {
  const { host } = ciz(t, tablo(...GRUPLAR.map((satir, i) => (i === 2 ? ['Altyapı', '—', 12, 4] : satir))) + KAYNAK);
  const hucreler = [...host.querySelectorAll('tbody tr')].map((satir) => [...satir.children].map((hucre) => hucre.textContent));
  assert.deepEqual(hucreler[1], ['Altyapı', '—', '12', '4']);
  assert.deepEqual(hucreler[2], ['Kalite', '2', '0', '1']);
  const hucre = host.querySelector('tbody td:nth-child(2)');
  assert.deepEqual([hucre.getAttribute('role'), hucre.dataset.label], ['cell', 'Açık görev']);
});

test('genel sohbetin tabloları ve listeleri olduğu gibi kalır', (t) => {
  const { host } = ciz(t, `${tablo(...GRUPLAR)}\n\n- **A** — **5** görev\n- **B** — **3** görev\n- **C** — **1** görev`, { rotaData: false, evidence: null });
  assert.equal(host.querySelector('.answer-sheet, .answer-ranks'), null);
  assert.ok(host.querySelector('.assistant-md-table table'));
});

test('grafiği çizilen sıralı liste aynı çubukları yinelemez; sayıları farklıysa çubuklar kalır', (t) => {
  const liste = '- **Yüksek** — **2** görev 【R1】\n- **Düşük** — **1** görev 【R1】\n- **Kritik** — **1** görev 【R1】';
  const grafik = (kritik) => `\`\`\`${ANSWER_CHART_FENCE}\n${JSON.stringify({ version: 1, locale: 'tr', type: 'bar', title: 'Açık görev', unit: 'count', evidence: ['R1'],
    items: [{ label: 'Kritik', value: kritik }, { label: 'Yüksek', value: 2 }, { label: 'Düşük', value: 1 }] })}\n\`\`\``;
  const ayni = ciz(t, `${grafik(1)}\n\n${liste}`).host;
  assert.ok(ayni.querySelector('figure.assistant-chart'));
  assert.equal(ayni.querySelector('.answer-ranks'), null);
  assert.deepEqual([...ayni.querySelectorAll('.assistant-md-list > li')].map((satir) => satir.textContent), ['Yüksek — 2 görev 1', 'Düşük — 1 görev 1', 'Kritik — 1 görev 1']);
  assert.equal(ciz(t, `${grafik(3)}\n\n${liste}`).host.querySelectorAll('.answer-ranks > li').length, 3);
});

test('sıralı liste oranlı çubuklarla çizilir; biçimi farklı liste sade kalır', (t) => {
  const satir = (ad, sayi) => `- **${ad}** — **${sayi}** görev 【R1】`;
  const { host } = ciz(t, [satir('Selin Çelik', 5), satir('Mehmet Kaya', 3), satir('Elif Arslan', 0)].join('\n'));
  assert.deepEqual([...host.querySelectorAll('.answer-rank-bar b')].map((bar) => bar.style.width), ['100%', '60%', '0%']);
  assert.equal(host.querySelector('.answer-ranks > li').textContent, 'Selin Çelik — 5 görev 1');
  for (const metin of [`${satir('A', 5)}\n${satir('B', 3)}`, `${satir('A', 5)}\n${satir('B', 3)}\n- **C** — belirsiz`, `${satir('A', 0)}\n${satir('B', 0)}\n${satir('C', 0)}`]) assert.equal(rankedList(parse(metin)[0]), null);
});

test('kanıt kartları görünüm değişince doğru ifadede kalır', (t) => {
  const metin = `**5** kişi var.\n\n${tablo(['Grup', 'Açık görev'], ['**Yazılım**', 33], ['Altyapı', 28])}${KAYNAK}\n\nToplam **61** görev.`;
  const sourceLinks = [{ index: 1, text: 'Yazılım', ids: ['R1'] }, { index: 2, text: '61', ids: ['R1'] }];
  const { host } = ciz(t, metin, { sourceLinks });
  const bagli = () => [...host.querySelectorAll('.assistant-source-ref, .ice-ref, [class*="source-ref"]')].map((node) => node.textContent);
  const once = bagli();
  assert.deepEqual(once, ['Yazılım', '61']);
  click(button('Tablo', host));
  click(button('Sütun', host));
  assert.deepEqual(bagli(), once);
});

test('doğrulanmış yanıt gelince bölümler bir kez belirir; geçmişte ve genel sohbette hareket yoktur', (t) => {
  const tur = (status, ek = {}) => ({ key: 'a', user: { content: 'Durum?' }, answer: { status, content: status === 'waiting' ? '' : 'Bir.\n\nİki.', rotaData: true, evidence: EVIDENCE, ...ek } });
  const kur = (turn) => { const view = mountDom(AssistantTurn, { turn, onRetry() {}, onAction() {} }); t.after(() => view.unmount()); return view; };
  const gelen = (view) => view.host.querySelector('.assistant-md').className;
  const yeni = kur(tur('waiting'));
  yeni.render({ turn: tur('complete'), onRetry() {}, onAction() {} });
  assert.equal(gelen(yeni), 'assistant-md is-arriving');
  assert.equal(yeni.host.querySelector('.assistant-md').textContent, 'Bir.İki.', 'metnin tamamı ilk çizimde yerindedir');
  const bitir = (node) => act(() => node.dispatchEvent(new window.Event('animationend', { bubbles: true })));
  bitir(yeni.host.querySelector('.assistant-md > :first-child'));
  assert.equal(gelen(yeni), 'assistant-md is-arriving');
  bitir(yeni.host.querySelector('.assistant-md > :last-child'));
  assert.equal(gelen(yeni), 'assistant-md');
  assert.equal(gelen(kur(tur('complete'))), 'assistant-md');
  const genel = kur(tur('waiting', { rotaData: false }));
  genel.render({ turn: tur('complete', { rotaData: false }), onRetry() {}, onAction() {} });
  assert.equal(gelen(genel), 'assistant-md');
});

test('uzun eksen ve alan adları çizimin dışında, eksiksiz yazılır', (t) => {
  const series = ['Planlanan tarihte tamamlanması gereken görev sayısı', 'Gerçekleşen tarihte tamamlanmış olan toplam görev sayısı', 'Faaliyetteki toplam açık iş paketi sayısı'];
  const spec = { version: 1, type: 'bubble', locale: 'tr', title: 'Dağılım', unit: 'count', evidence: ['R1'], series, items: [{ label: 'A', values: [30, 12, 3] }, { label: 'B', values: [25, 10, 5] }] };
  const { host } = ciz(t, `\`\`\`rota-chart\n${JSON.stringify(spec)}\n\`\`\``);
  assert.deepEqual([...host.querySelectorAll('.is-axes li')].map((node) => node.textContent), [`Yatay: ${series[0]}`, `Dikey: ${series[1]}`, `Alan: ${series[2]}`]);
  assert.ok(![...host.querySelectorAll('svg text')].some((node) => series.some((name) => node.textContent.includes(name))));
});

test('sayısal kod ve tarih görünümlü açıklama ölçüye dönüşmez, eksik durumlar yığılmaz', () => {
  const rows = [['Proje', 'Kod', 'Açıklama'], ['Rota', '124', '5 Aralık 2026'], ['Takvim', '203', '7 Aralık 2026']];
  assert.deepEqual(readAnswerTable(parse(tablo(...rows))[0]).columns.map((column) => column.kind), ['text', 'text']);
  assert.deepEqual(gorunumler(rows), []);
  assert.ok(!gorunumler([['Proje', 'Yapılacak görev', 'Tamamlanan görev'], ['Rota', 2, 4], ['Takvim', 2, 0]])
    .some(({ spec }) => spec.type === 'stacked'));
  assert.equal(isoDate('31 Şubat 2026'), null);
});

test('birim kodu, kapsamı bilinmeyen hareket serisi ve farklı kaynaklar sıralama oluşturmaz', () => {
  assert.deepEqual(turler([['Kişi', 'Birim'], ['A', 12], ['B', 34]]), []);
  assert.deepEqual(turler([['Ay', 'Hareket sayısı'], ['Haziran 2026', 8], ['Temmuz 2026', 2], ['Ağustos 2026', 9]]), []);
  assert.equal(rankedList(parse('- **A** — **2** görev 【R1】\n- **B** — **1** görev 【R1】\n- **C** — **3** görev 【R2】')[0]), null);
  const [form] = gorunumler([['Proje', 'Açık görev', 'Gecikmiş görev', 'Tamamlanan görev'], ['A', 0, 0, 20], ['B', 0, 0, 10]]);
  assert.deepEqual(form.spec.items.map(item => item.value), [20, 10]);
});

test('Sayılardan oluşan unvan ve hareket etiketleri ölçü değildir', () => {
  for (const baslik of ['Unvan', 'Etiket / Önceki değer', 'Etiket / Sonraki değer']) {
    assert.deepEqual(turler([['Ad', baslik], ['Ali', 123], ['Veli', 456], ['Ayşe', 789]]), []);
  }
  assert.ok(turler([['Grup', 'Açık görev'], ['Ali', 123], ['Veli', 456], ['Ayşe', 789]]).length);
});

for (const [satir, dogrudan, alt, dugum] of [
  ['Düğüm', 'Doğrudan görev', 'Alt ağaç görevleri', 'Alt düğüm'],
  ['Node', 'Direct tasks', 'Subtree tasks', 'Child nodes']
]) test(`Isı ve saçılım yalnız aynı birimdeki farklı ölçüleri kullanır (${satir})`, () => {
  const satirlar = [['A', 6, 8], ['B', 1, 2], ['C', 1, 1], ['D', 0, 1]];
  const cizimler = ikinci => turler([[satir, dogrudan, ikinci], ...satirlar]);
  for (const ikinci of [dugum, 'Bilinmeyen', 'Hareket sayısı']) {
    assert.deepEqual(cizimler(ikinci), ['cubuk:bar', 'sutun:column']);
  }
  assert.deepEqual(cizimler(alt), ['cubuk:bar', 'sutun:column', 'nokta:scatter', 'isi:heatmap']);
});

test('Portföy ve kapsam tablolarında görev sayımları aynı ölçekte kalır', async () => {
  const { FACT_LABELS } = await import('../src/domain/ai/answerLabels.js');
  const { claimableContract, metricEntry } = await import('../src/domain/ai/claimableEvidence.js');
  for (const tool of ['rota_portfolio_summary', 'rota_task_analytics', 'rota_dependency_inspect', 'rota_baseline_compare', 'rota_workload_summary', 'rota_data_quality']) {
    for (const path of claimableContract(tool).paths) {
      const key = path.split('.').at(-1);
      if (!FACT_LABELS[key] || metricEntry(tool, path)?.measure !== 'tasks') continue;
      for (const dil of [0, 1]) {
        const diger = key === 'milestonesOpen' ? 'doneWithoutActualFinish' : 'milestonesOpen';
        const baslik = key === 'count' ? ['Grup', 'Group'] : ['Proje', 'Project'];
        const satirlar = [[baslik[dil], FACT_LABELS[key][dil], FACT_LABELS[diger][dil]],
          ['A', 3, 1], ['B', 2, 1], ['C', 1, 0], ['D', 4, 2]];
        assert.deepEqual(turler(satirlar).slice(-2), ['nokta:scatter', 'isi:heatmap'], path);
      }
    }
  }
});

test('Sayı görünümündeki talep ve karar iletileri ölçü değildir', () => {
  for (const alan of ['Talep iletisi', 'Karar iletisi', 'Requester message', 'Decision message']) {
    const satirlar = [['Grup', alan], ['A', 101], ['B', 305]];
    const tur = baslik => readAnswerTable(parse(tablo(['Grup', baslik], ...satirlar.slice(1)))[0]).columns[0].kind;
    assert.equal(tur(alan), 'text');
    assert.equal(tur('Açık görev'), 'count');
    assert.deepEqual(turler(satirlar), []);
  }
});

test('ilgisiz grafik ve adaş satırları sıralama çubuklarını kaldırmaz', () => {
  const blok = parse('- **Ali** — **5** görev 【R1】\n- **Ali** — **3** görev 【R1】\n- **Ayşe** — **2** görev 【R1】')[0];
  const items = [{ label: 'Ali', value: 3 }, { label: 'Ayşe', value: 2 }];
  assert.deepEqual(rankedList(blok, [{ evidence: ['R2'], items }]), [1, 0.6, 0.4]);
  const tekil = parse('- **A** — **5** görev 【R1】\n- **B** — **3** görev 【R1】\n- **C** — **2** görev 【R1】')[0];
  assert.deepEqual(rankedList(tekil, [{ evidence: ['R1'], items: ['X', 'Y', 'Z'].map(label => ({ label })) }]), [1, 0.6, 0.4]);
});
