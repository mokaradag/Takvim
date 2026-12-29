/**
 * Konuşmayı dışa aktarma: belge yalnızca ekrandaki iletilerden, yanıtlardan ve kaynak künyelerinden kurulur; sunucuya
 * istek gitmez, hazırlanan yanıt ya da kanıtsız grafik belgeye girmez.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { act } from 'react';
import { button, click, mountDom } from './helpers/clientDomHarness.mjs';
import { readZipEntries } from './helpers/docxPackage.mjs';
import { answerChartRows, answerChartText } from '../src/domain/ai/answerChart.js';
import { conversationWordDocument, exportedTurns, exportFileName, hasExportableAnswer } from '../src/features/ai/assistant/konusmaBelgesi.js';

const { ConversationExport } = await import('../src/features/ai/assistant/ConversationExport.jsx');

const AT = new Date('2026-12-26T09:00:00Z');
const KAYNAK = { id: 'R1', kind: 'task-list', label: 'Görev listesi', generatedAt: '2026-12-26T08:00:00.000Z', highlights: [], partial: true };
const GRAFIK = { version: 1, type: 'stacked', locale: 'tr', title: 'Projelere göre durum', unit: 'count', evidence: ['R1'], series: ['Açık görev', 'Tamamlanan görev'],
  items: [{ label: 'Altyapı', values: [3, 0] }, { label: 'Portal', values: [1, 2] }] };
const cit = (spec) => `\`\`\`rota-chart\n${JSON.stringify(spec)}\n\`\`\``;
const yanit = (content, extra = {}) => ({ status: 'complete', content, evidence: [KAYNAK], rotaData: true, finishReason: 'stop', ...extra });
const tur = (key, content, answer) => ({ key, user: { content }, answer });

const parcalar = (bytes) => Object.fromEntries([...readZipEntries(Buffer.from(bytes))].map(([name, data]) => [name, data.toString('utf8')]));
const belge = (turns, title = 'Öncelikli işlerim') => parcalar(conversationWordDocument({ title, turns, exportedAt: AT }));
const metin = (xml) => [...xml.matchAll(/<w:t [^>]*>([^<]*)<\/w:t>/g)].map((match) => match[1]).join('|');

test('Word belgesinin bütün parçaları geçerli XML’dir; yanıtın metni işaretleme sayılmaz', () => {
  const files = belge([tur('a', 'Açık & <gecikmiş> işlerim?', yanit('**Işık <kabul> & "test"** hazır. 【R1】\n\n- bir\n  1. iç\n- iki\n\n3. üç\n4. dört\n\n> alıntı\n\n---\n\n`kod`\u0007'))]);
  const { window } = globalThis;
  for (const [name, xml] of Object.entries(files)) {
    const parsed = new window.DOMParser().parseFromString(xml, 'application/xml');
    assert.equal(parsed.getElementsByTagName('parsererror').length, 0, name);
  }
  const body = files['word/document.xml'];
  assert.match(metin(body), /Açık &amp; &lt;gecikmiş&gt; işlerim\?/);
  assert.match(metin(body), /Işık &lt;kabul&gt; &amp; &quot;test&quot;\| hazır\. \|\[1\]/);
  assert.match(files['word/numbering.xml'], /<w:startOverride w:val="3"\/>/, 'sıralı liste kendi numarasından sürer');
  assert.deepEqual(Object.keys(files).filter((name) => /vba|\.bin|externalLink/i.test(name)), []);
});

test('bağlantı yalnızca çözücünün kabul ettiği adrese verilir; başka dış ilişki yoktur', () => {
  const files = belge([tur('a', 'Bağlantı', yanit('[Belge](https://ornek.test/?a=1&b=2) ve [kötü](javascript:alert(1)) ![resim](https://ornek.test/r.png)', { rotaData: false, evidence: [] }))]);
  const external = files['word/_rels/document.xml.rels'].match(/<Relationship [^>]*TargetMode="External"\/>/g);
  assert.equal(external.length, 2);
  assert.ok(external.every((relation) => /relationships\/hyperlink" Target="https:\/\/ornek\.test\//.test(relation)));
  assert.doesNotMatch(files['word/_rels/document.xml.rels'], /javascript/);
  assert.match(metin(files['word/document.xml']), /Görsel: \|resim/);
});

test('tablo ve grafik verisi hücre hücre yazılır; art arda tablolar birleşmez, sayı sütunu sağdadır', () => {
  const xml = belge([tur('a', 'Durum', yanit(`| Görev | Gecikme (gün) |\n| --- | ---: |\n| Yük testi | 21 |\n\n${cit(GRAFIK)}`))])['word/document.xml'];
  assert.equal(xml.match(/<w:tbl>/g).length, 2);
  assert.doesNotMatch(xml, /<\/w:tbl><w:tbl>/);
  assert.match(metin(xml), /Görev\|Gecikme \(gün\)\|Yük testi\|21\|Projelere göre durum\|\[1\]\|\|Açık görev\|Tamamlanan görev\|Toplam\|Altyapı\|3\|0\|3\|Portal\|1\|2\|3/);
  assert.equal(xml.match(/<w:tblHeader\/>/g).length, 2, 'başlık satırı her sayfada yinelenir');
  assert.match(xml, /<w:pStyle w:val="Tablo"\/><w:jc w:val="right"\/><\/w:pPr><w:r><w:t xml:space="preserve">21</);
});

test('belgede soru yanıtından, tablo başlığından ayrı sayfada kalmaz', () => {
  const turn = { ...tur('a', 'Durum', yanit(`Giriş.\n\n_Ölçüt: Durum: Açık_\n\n| Görev | Gün |\n| --- | ---: |\n| Yük testi | 21 |\n\nSonuç.\n\n${cit(GRAFIK)}`)), contextTrimmed: true };
  const xml = belge([turn])['word/document.xml'];
  const bagli = [...xml.matchAll(/<w:p>.*?<\/w:p>/g)].filter(([paragraf]) => paragraf.includes('<w:keepNext/>')).map(([paragraf]) => metin(paragraf));
  assert.deepEqual(bagli.map((satir) => satir.replace(/ · .*$/, '')), [
    'Konuşma uzun olduğu için en eski iletiler bu yanıtın bağlamına alınmadı.', 'Ölçüt: Durum: Açık', 'Projelere göre durum|[1]', 'Rota verisi'
  ]);
});

test('Word listesinde ilk paragraf izleyen tabloyla aynı sayfada tutulur', () => {
  const xml = belge([tur('a', 'Durum', yanit('- Durum özeti\n\n  | Görev | Gün |\n  | --- | ---: |\n  | Deneme | 21 |'))])['word/document.xml'];
  const caption = xml.match(/<w:p>.*?<\/w:p>/g).find(row => row.includes('Durum özeti'));
  assert.match(caption, /<w:numPr>/);
  assert.match(caption, /<w:keepNext\/>/);
  assert.match(xml, /<w:tbl>/);
});

test('kanıtı yanıta bağlı olmayan grafik ve atıf belgede de kaynak gibi görünmez', () => {
  const xml = belge([tur('a', 'Durum', yanit(`Bir görev var. 【R4】\n\n${cit({ ...GRAFIK, evidence: ['R4'] })}`))])['word/document.xml'];
  assert.doesNotMatch(xml, /Projelere göre durum|<w:tbl>|\[4\]/);
  assert.match(metin(xml), /【R4】/);
});

test('hazırlanan yanıt belgeye girmez; yanıtsız kalan soru ve yarım yanıt açıkça belirtilir', () => {
  const turns = [
    tur('a', 'Bitti', yanit('Tamam. 【R1】', { evidenceCards: { value: { cards: [{ title: 'Kart ayrıntısı' }], anchors: [] } } })),
    tur('b', 'Yanıtsız', { status: 'unanswered', content: '' }),
    tur('c', 'Yarım', { status: 'interrupted', content: 'Bir bölüm', error: { title: 'Bağlantı kesildi' } }),
    tur('d', 'Hazırlanan', { status: 'streaming', content: 'Henüz' })
  ];
  assert.deepEqual(exportedTurns(turns).map(({ key }) => key), ['a', 'b', 'c']);
  const body = metin(belge(turns)['word/document.xml']);
  assert.match(body, /Yanıtsız\|Bu iletiye yanıt kaydedilmedi\.\|Yarım\|Bir bölüm\|Bağlantı kesildi\.\|Yanıtın bu bölümü tamamlanmadı\./);
  assert.match(body, /Rota verisi · 26 Ara 2026 11:00\|\[1\] Görev listesi — [^|]+ · 26 Ara 2026 11:00 · Yalnızca yetkili kayıtlar/);
  assert.match(body, /^Öncelikli işlerim\|MERGEN Rota · Bilgin · 26 Ara 2026 12:00\|Yanıtlar, hazırlandıkları andaki görüntüleme yetkisine göre verilmiştir\./);
  assert.doesNotMatch(body, /Hazırlanan|Henüz|Kart ayrıntısı/);
  assert.equal(hasExportableAnswer(turns.slice(1, 2)), false);
});

test('grafiğin satırları ile düz metni aynı kaynaktan gelir', () => {
  assert.deepEqual(answerChartRows(GRAFIK), { title: 'Projelere göre durum', header: ['', 'Açık görev', 'Tamamlanan görev', 'Toplam'], rows: [['Altyapı', '3', '0', '3'], ['Portal', '1', '2', '3']] });
  assert.equal(answerChartText(GRAFIK), 'Projelere göre durum\n\tAçık görev\tTamamlanan görev\tToplam\nAltyapı\t3\t0\t3\nPortal\t1\t2\t3');
  assert.equal(answerChartRows({ type: 'bar' }), null);
});

/* ── Denetim ───────────────────────────────────────────────────── */

const TURLAR = [tur('a', 'Önce ne yapmalıyım?', yanit(`Bir görev var. 【R1】\n\n${cit(GRAFIK)}`))];
const TETIK = 'Konuşmayı dışa aktar';

function kur(t, props = {}) {
  const { window } = globalThis;
  const saved = { fetch: globalThis.fetch, create: URL.createObjectURL, revoke: URL.revokeObjectURL, print: window.print };
  const kayit = { istek: 0, blob: null, ad: null, yazdir: 0 };
  globalThis.fetch = () => { kayit.istek += 1; throw new Error('istek beklenmiyor'); };
  URL.createObjectURL = (blob) => { kayit.blob = blob; return 'blob:belge'; };
  URL.revokeObjectURL = () => {};
  window.print = () => { kayit.yazdir += 1; };
  const tikla = (event) => { if (event.target.download) { kayit.ad = event.target.download; event.preventDefault(); } };
  document.addEventListener('click', tikla);
  const view = mountDom(ConversationExport, { title: 'Öncelikli işlerim', turns: TURLAR, ...props });
  t.after(() => {
    view.unmount();
    document.removeEventListener('click', tikla);
    globalThis.fetch = saved.fetch;
    URL.createObjectURL = saved.create;
    URL.revokeObjectURL = saved.revoke;
    window.print = saved.print;
  });
  return { view, kayit };
}
const secenek = (ad) => [...document.querySelectorAll('.rota-assistant-export button')].find((item) => item.querySelector('strong').textContent === ad);

test('yanıt yokken dışa aktarma görünmez; ilk yanıt hazırlanırken de görünmez', (t) => {
  for (const status of ['waiting', 'streaming']) {
    const { view } = kur(t, { turns: [tur('a', 'Soru', { status, content: status === 'streaming' ? 'Yarım' : '' })] });
    assert.equal(view.host.querySelector('button'), null, status);
  }
});

const YARIM = 'Doğrulanmamış yarım metin';
const suren = (status = 'streaming') => [...TURLAR, tur('b', 'Süren soru', { status, content: YARIM, rotaData: true, evidence: [] })];

test('yanıt hazırlanırken alınan Word belgesi yalnız tamamlananları taşır ve eksiğini kendisi yazar', async (t) => {
  const { view, kayit } = kur(t, { turns: suren() });
  click(button(TETIK, view.host));
  assert.match(document.querySelector('.rota-assistant-export').textContent, /Son yanıt henüz tamamlanmadı\./);
  click(secenek('Word belgesi'));
  const body = metin(parcalar(new Uint8Array(await kayit.blob.arrayBuffer()))['word/document.xml']);
  assert.match(body, /Önce ne yapmalıyım\?/);
  assert.match(body, /son yanıt henüz tamamlanmamıştı/);
  assert.ok(!body.includes(YARIM) && !body.includes('Süren soru'));
  assert.equal(kayit.istek, 0);
});

test('sonucu sunucudan kontrol edilen yanıt belgeye tamamlanmış gibi girmez', async (t) => {
  const { view, kayit } = kur(t, { turns: suren('interrupted'), reconciling: true });
  click(button(TETIK, view.host));
  click(secenek('Word belgesi'));
  const body = metin(parcalar(new Uint8Array(await kayit.blob.arrayBuffer()))['word/document.xml']);
  assert.ok(!body.includes(YARIM) && !body.includes('Süren soru'));
});

test('durdurulan ve bağlantısı kesilen yanıt belgeye yarım kaldığı yazılarak girer; süren yanıt uyarısı yoktur', async (t) => {
  for (const status of ['stopped', 'interrupted']) {
    const { view, kayit } = kur(t, { turns: suren(status) });
    click(button(TETIK, view.host));
    assert.doesNotMatch(document.querySelector('.rota-assistant-export').textContent, /henüz tamamlanmadı/);
    click(secenek('Word belgesi'));
    const body = metin(parcalar(new Uint8Array(await kayit.blob.arrayBuffer()))['word/document.xml']);
    assert.match(body, /Doğrulanmamış yarım metin.*Yanıtın bu bölümü tamamlanmadı\./, status);
    assert.doesNotMatch(body, /henüz tamamlanmamıştı/);
  }
});

test('yazdırma açıkken gelen yanıt kopyayı değiştirmez; yeni kopya tamamlanan yanıtı da taşır', (t) => {
  const { view } = kur(t, { turns: suren() });
  click(button(TETIK, view.host));
  click(secenek('PDF'));
  const kopya = document.querySelector('.conversation-print');
  assert.equal(kopya.querySelectorAll('.rota-assistant-turn').length, 1);
  assert.match(kopya.querySelector('.conversation-print-meta').textContent, /henüz tamamlanmamıştı/);
  view.render({ title: 'Öncelikli işlerim', turns: suren('complete') });
  assert.equal(document.querySelector('.conversation-print'), kopya);
  assert.equal(kopya.querySelectorAll('.rota-assistant-turn').length, 1);
  assert.ok(!kopya.textContent.includes(YARIM));
  act(() => { window.dispatchEvent(new window.Event('afterprint')); });
  click(button(TETIK, view.host));
  click(secenek('PDF'));
  assert.equal(document.querySelectorAll('.conversation-print .rota-assistant-turn').length, 2);
  assert.ok(document.querySelector('.conversation-print').textContent.includes(YARIM));
});

test('Word dosyası tarayıcıda hazırlanıp iner; hazırlanamazsa nedeni menüde görünür', async (t) => {
  const { view, kayit } = kur(t);
  click(button(TETIK, view.host));
  click(secenek('Word belgesi'));
  assert.equal(kayit.ad, 'Bilgin_Öncelikli_işlerim.docx');
  assert.equal(kayit.blob.type, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  assert.ok(parcalar(new Uint8Array(await kayit.blob.arrayBuffer()))['word/document.xml']);
  assert.equal(document.querySelector('.rota-assistant-export'), null, 'menü kapanır');
  assert.equal(kayit.istek, 0);

  t.mock.method(console, 'error', () => {});
  URL.createObjectURL = () => { throw new Error('alan yok'); };
  click(button(TETIK, view.host));
  click(secenek('Word belgesi'));
  assert.match(document.querySelector('.rota-assistant-export [role="alert"]').textContent, /^Belge hazırlanamadı\./);
});

test('PDF için açık temalı kopya bir kez yazdırılır ve yazdırma bitince kalkar', async (t) => {
  const { view, kayit } = kur(t);
  document.title = 'MERGEN Rota';
  click(button(TETIK, view.host));
  click(secenek('PDF'));
  const kopya = document.querySelector('body > .conversation-print');
  assert.ok(kopya.classList.contains('theme-light'));
  assert.equal(kopya.getAttribute('aria-hidden'), 'true');
  assert.ok(kopya.hasAttribute('inert'));
  assert.equal(kopya.querySelector('h1').textContent, 'Öncelikli işlerim');
  assert.ok(kopya.querySelector('.assistant-chart'), 'grafik çizimiyle basılır');
  assert.match(kopya.querySelector('.rota-assistant-sources').textContent, /Görev listesi/);
  await act(() => new Promise(resolve => requestAnimationFrame(resolve)));
  assert.equal(kayit.yazdir, 0);
  await act(() => new Promise(resolve => requestAnimationFrame(resolve)));
  assert.equal(kayit.yazdir, 1);
  assert.equal(document.title, 'Bilgin_Öncelikli_işlerim');
  act(() => { window.dispatchEvent(new window.Event('afterprint')); });
  assert.equal(document.querySelector('.conversation-print'), null);
  assert.equal(document.title, 'MERGEN Rota');
  assert.equal(kayit.istek, 0);
});

test('konuşmanın adı ilk sorunun kendisiyse belgede iki kez yazılmaz', () => {
  const body = metin(belge(TURLAR, 'Önce ne yapmalı')['word/document.xml']);
  assert.match(body, /^Bilgin konuşması\|/);
  assert.equal(body.split('Önce ne yapmalı').length, 2);
});

test('dosya adı güvenli ve boş kalmaz', () => {
  assert.equal(exportFileName('Ekip / proje: "durum"?'), 'Bilgin_Ekip_proje_durum');
  assert.equal(exportFileName(''), 'Bilgin_MERGEN_Rota');
});

test('parçalı Word çıktısı kaynak, başlık, ortalama ve bağlantı sınırlarını korur', async () => {
  const turns = [tur('a', 'Denetim', yanit('### Alt başlık\n\n[**Belge 【R1】**](https://ornek.test)\n\n| Ad | Ölçü |\n|:---:|---:|\n| Rota | 4 |',
    { evidence: [{ ...KAYNAK, highlights: [{ label: 'Açık görev', value: '42' }] }] }))];
  let durak = 0;
  const options = { title: 'Denetim', turns, exportedAt: AT };
  const bytes = await conversationWordDocument(options, async () => { durak += 1; });
  assert.ok(durak > 0);
  assert.deepEqual(bytes, conversationWordDocument(options));
  const xml = parcalar(bytes)['word/document.xml'];
  assert.match(xml, /Heading3/);
  assert.match(xml, /w:jc w:val="center"/);
  assert.match(xml, /Açık görev: 42/);
  assert.match(xml, /<w:hyperlink /);
  assert.doesNotMatch(xml.match(/<w:hyperlink .*?<\/w:hyperlink>/g).join(''), /superscript/);
});

test('Word yalnız atıftan oluşan bağlantıyı, notu, alıntı listesini ve başlık sırasını korur', () => {
  const soru = '**İşlerim**   neler?';
  const files = belge([tur('a', soru, yanit('# Üst\n\n## Alt\n\n[**【R1】**](https://ornek.test)\n\n> [!warning]\n> Eksik veri\n\n> 1. Alıntı\n\n| A | B |\n|---|---|\n| x | y |'))], 'İşlerim neler?');
  const xml = files['word/document.xml'];
  assert.match(xml, /Bilgin konuşması/);
  assert.match(xml, /Heading2.*Heading3/);
  assert.match(xml, /superscript.*<w:hyperlink .*Bağlantıyı aç/);
  assert.match(files['word/_rels/document.xml.rels'], /https:\/\/ornek.test/);
  assert.match(xml, /Uyarı.*Eksik veri.*w:numPr.*w:pBdr.*Alıntı/);
  assert.doesNotMatch(xml, /w:cantSplit/);
});

for (const degisti of [false, true]) test(`Word hazırlanırken ${degisti ? 'içerik değişince indirme durur' : 'yalnız kart silinirse indirme sürer'}`, async t => {
  const turns = Array.from({ length: 6 }, (_, i) => tur(String(i), 'Soru', yanit('Yanıt', { evidenceCards: { receivedAt: 1 } })));
  const { view, kayit } = kur(t, { turns });
  const onceki = globalThis.scheduler;
  let devam;
  globalThis.scheduler = { yield: () => new Promise(resolve => { devam = resolve; }) };
  t.after(() => { globalThis.scheduler = onceki; });
  click(button(TETIK, view.host));
  click(secenek('Word belgesi'));
  const next = turns.map(turn => {
    const { evidenceCards: _kart, ...answer } = turn.answer;
    return { ...turn, answer: { ...answer, content: degisti ? 'Başka' : answer.content } };
  });
  view.render({ title: 'Öncelikli işlerim', turns: next });
  globalThis.scheduler.yield = async () => {};
  await act(async () => { devam(); });
  assert.equal(Boolean(kayit.blob), !degisti);
  assert.equal(kayit.istek, 0);
});

test('yedi değerli grafik basılır ve geçici kart düştüğünde yazdırma kopyası korunur', t => {
  const chart = { ...GRAFIK, items: Array.from({ length: 7 }, (_, i) => ({ label: 'Satır ' + i, values: [i, 7 - i] })) };
  const answer = yanit(cit(chart));
  const turns = [tur('a', 'Dağılım', { ...answer, evidenceCards: { receivedAt: 1 } })];
  const { view } = kur(t, { turns });
  click(button(TETIK, view.host));
  click(secenek('PDF'));
  const sheet = document.querySelector('.conversation-print');
  assert.equal(sheet.querySelectorAll('.assistant-chart-row').length, 7);
  view.render({ title: 'Öncelikli işlerim', turns: [{ ...turns[0], answer }] });
  assert.equal(document.querySelector('.conversation-print'), sheet);
});

test('Word sınırı aşılınca yazıcı kalan turları istemez', async () => {
  const { buildWordTurns } = await import('../src/lib/docx/wordDocument.js');
  const blok = { type: 'code', text: 'Ş'.repeat(512 * 1024) };
  let adet = 0;
  function* turlar() {
    while (adet < 70) {
      adet += 1;
      yield [blok];
    }
  }
  await assert.rejects(buildWordTurns(turlar(), {}, async () => {}), { code: 'ZIP_ARCHIVE_TOO_LARGE' });
  assert.equal(adet, 64);
});

test('Word iki kaynak arasındaki boşluğu bağlantı yapmaz ve alıntı içindeki kod dilini korur', () => {
  const metin = '[【R1】 【R2】](https://ornek.test)\n\n> ```python\n> print(42)\n> ```\n>\n> ## Başlık\n>\n> *Notum*\n>\n> | A | B |\n> |---|---|\n> | 1 | 2 |';
  const cevap = yanit(metin, { evidence: [KAYNAK, { ...KAYNAK, id: 'R2' }] });
  const xml = belge([tur('a', 'Göster', cevap)])['word/document.xml'];
  assert.match(xml, /<w:hyperlink [^>]+>.*?Bağlantıyı aç.*?<\/w:hyperlink>/);
  assert.match(xml, /python.*?w:pBdr.*?print\(42\).*?Heading\d.*?w:pBdr.*?Başlık.*?Alinti.*?Notum.*?w:tblBorders.*?w:left/);
});

test('liste içindeki tablo, alt başlık ve ayırıcı aynı girintide sürer', () => {
  const xml = belge([tur('a', 'Göster', yanit('- İlk\n\n  | A | B |\n  |---|---|\n  | x | y |\n\n  ### Ayrıntı\n\n  ---\n\n- İkinci'))])['word/document.xml'];
  assert.match(xml, /w:tblInd w:w="360".*?Heading3.*?w:ind w:left="360".*?Ayrıntı.*?w:bottom.*?w:ind w:left="360".*?İkinci/);
});

test('Word halka ve pasta paylarını ekrandaki ölçüyle aynı tabloda taşır', () => {
  for (const type of ['donut', 'pie']) {
    const spec = { version: 1, locale: 'tr', title: 'Durum', type, unit: 'count', evidence: ['R1'], items: [{ label: 'A', value: 3 }, { label: 'B', value: 1 }] };
    const xml = belge([tur('a', 'Dağılım', yanit(cit(spec)))])['word/document.xml'];
    assert.match(xml, /Pay.*?%75.*?%25/);
    if (type === 'donut') assert.match(xml, /Toplam.*?>4</);
  }
});

test('Word alıntı ve liste başlıklarını yanıt başlığının altında korur', () => {
  const xml = belge([tur('a', 'Soru', yanit('# Ana\n\n> ## Alt\n\n- ### İç'))])['word/document.xml'];
  assert.deepEqual(xml.match(/Heading[1-7]/g), ['Heading1', 'Heading2', 'Heading3', 'Heading4']);
});

test('Arama metni gün biçiminde yazılsa da tarih gibi çevrilmez', async () => {
  const { evidenceValue } = await import('../src/features/ai/assistant/assistantPresentation.js');
  assert.equal(evidenceValue('2026-12-26', 'Metin'), '2026-12-26');
  assert.equal(evidenceValue('2026-12-26', 'Faz', 'project-list'), '2026-12-26');
  assert.match(evidenceValue('2026-12-26', 'Termin'), /26 Ara 2026/);
});

test('Yerel dosyanın adresi indirme tıklamasından sonra beş saniye korunur', async t => {
  const { downloadFile } = await import('../src/lib/downloadFile.js');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const release = t.mock.method(URL, 'revokeObjectURL', () => {});
  const clickLink = t.mock.method(window.HTMLAnchorElement.prototype, 'click', () => {});
  downloadFile('içerik', 'örnek.txt', 'text/plain');
  assert.equal(clickLink.mock.callCount(), 1);
  t.mock.timers.tick(4999);
  assert.equal(release.mock.callCount(), 0);
  t.mock.timers.tick(1);
  assert.equal(release.mock.callCount(), 1);
  assert.equal(release.mock.calls[0].arguments[0], clickLink.mock.calls[0].this.href);
});

test('Word iç içe alıntıda girintiyi artırır ve dış alıntıya döner', () => {
  const xml = belge([tur('a', 'Soru', yanit('> Bir\n>\n> > İki\n>\n> Son'))])['word/document.xml'];
  const paragraflar = xml.match(/<w:p>.*?<\/w:p>/gs).filter(p => />(Bir|İki|Son)</.test(p));
  assert.deepEqual(paragraflar.map(p => p.includes('w:left="360"')), [false, true, false]);
});

test('uzlaştırma sırasında kaydedilmiş tam yanıt dışa aktarılır', async (t) => {
  const { view, kayit } = kur(t, { turns: [tur('a', 'Durum', yanit('Kesinleşmiş yanıt'))], reconciling: true });
  click(button(TETIK, view.host));
  click(secenek('Word belgesi'));
  assert.match(metin(parcalar(new Uint8Array(await kayit.blob.arrayBuffer()))['word/document.xml']), /Kesinleşmiş yanıt/);
});

test('kısa Word tablosunun son satırı serbest, diğerleri bağlıdır; uzun tablo bölünebilir', () => {
  for (const adet of [4, 16]) {
    const tablo = '| Ad | Gün |\n| --- | --- |\n' + '| Görev | 2 |\n'.repeat(adet);
    const dosya = belge([tur('a', 'Durum', yanit(tablo))]);
    assert.equal(dosya['word/document.xml'].match(/w:val="TabloDevami"/g)?.length ?? 0, adet === 4 ? 6 : 0);
    assert.match(dosya['word/styles.xml'], /w:styleId="TabloDevami"[^]*?<w:keepNext\/>/);
  }
});
