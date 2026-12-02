/**
 * Bilgin Aşama 4I-D — zengin metin sözleşmesi (`4i-zengin-metin-1`), düzenleyici yardımcıları, yapıştırma güvenliği
 * ve Bilgin ile düzeltme sözleşmesi (`4i-duzeltme-1`). Sentetik metinler kullanılır.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { DOMParser } from 'prosemirror-model';
import { EditorState, TextSelection } from 'prosemirror-state';
import {
  draftToRichTextDocument,
  RICH_TEXT_LIMITS,
  RichTextError,
  richTextBlocksToDraftParagraphs,
  richTextSectionKey,
  richTextSectionText,
  richTextWordCount,
  sanitizeRichTextInput,
  validateRichTextDocument,
  wordDiff
} from '../src/domain/ai/report/reportRichText.js';
import {
  blocksFromDoc,
  createSectionEditor,
  docFromBlocks,
  findMatchInParagraph,
  findMatches,
  reportSchema,
  replaceAll,
  replaceMatch,
  selectionInBlock,
  clearFormattingCommand,
  setBlockCommand,
  toggleListCommand,
  toggleMarkCommand,
  transformPastedHTML
} from '../src/features/ai/reports/executive/richTextEditor.js';
import {
  normalizeRefinementRequest,
  parseRefinementResponse,
  REPORT_REFINEMENT_CONTRACT,
  ReportRefinementError
} from '../src/domain/ai/report/reportRefinement.js';

const IDS = ['yonetici_degerlendirmesi', 'genel_sonuc'];
const doc = (sections) => ({ sema: '4i-zengin-metin-1', bolumler: sections });
const section = (kimlik, bloklar, extra = {}) => ({ kimlik, bloklar, ...extra });

test('zengin metin: geçerli belge kanonik biçime çevrilir; boş parçalar düşer, aynı biçimli parçalar birleşir', () => {
  const result = validateRichTextDocument(doc([
    section('yonetici_degerlendirmesi', [
      { tur: 'paragraf', parcalar: [{ metin: 'Dönemde ' }, { metin: '' }, { metin: 'ilerleme', kalin: true }, { metin: ' sağlandı', kalin: true }, { metin: '.' }] },
      { tur: 'paragraf', parcalar: [{ metin: '   ' }] }
    ], { one_cikan_tespit: '  En önemli tespit.  ' }),
    section('genel_sonuc', [{ tur: 'alt_baslik', parcalar: [{ metin: 'Sonuç', kalin: true }] }])
  ]), { sectionIds: IDS });
  assert.deepEqual(result.bolumler[0].bloklar, [{ tur: 'paragraf', parcalar: [{ metin: 'Dönemde ' }, { metin: 'ilerleme sağlandı', kalin: true }, { metin: '.' }] }]);
  assert.equal(result.bolumler[0].one_cikan_tespit, 'En önemli tespit.');
  assert.deepEqual(result.bolumler[1].bloklar[0].parcalar, [{ metin: 'Sonuç' }], 'alt başlıkta biçim tutulmaz');
  assert.ok(Object.isFrozen(result.bolumler[0].bloklar[0].parcalar[0]));
  // İdempotentlik: kanonik belge yeniden doğrulandığında aynı kalır.
  assert.deepEqual(validateRichTextDocument(JSON.parse(JSON.stringify(result)), { sectionIds: IDS }), result);
});

test('zengin metin: kapalı şema; bilinmeyen alan, tür, biçim değeri ve HTML benzeri alanlar reddedilir', () => {
  const cases = [
    doc([section('yonetici_degerlendirmesi', [{ tur: 'paragraf', parcalar: [{ metin: 'a', renk: 'kırmızı' }] }]), section('genel_sonuc', [])]),
    doc([section('yonetici_degerlendirmesi', [{ tur: 'tablo', parcalar: [{ metin: 'a' }] }]), section('genel_sonuc', [])]),
    doc([section('yonetici_degerlendirmesi', [{ tur: 'paragraf', parcalar: [{ metin: 'a', kalin: 'evet' }] }]), section('genel_sonuc', [])]),
    doc([section('yonetici_degerlendirmesi', [{ tur: 'paragraf', parcalar: [{ metin: 'a' }], html: '<b>a</b>' }]), section('genel_sonuc', [])]),
    { ...doc([section('yonetici_degerlendirmesi', []), section('genel_sonuc', [])]), kanitlar: ['E1'] },
    doc([section('genel_sonuc', []), section('yonetici_degerlendirmesi', [])]),
    doc([section('yonetici_degerlendirmesi', [])]),
    doc([section('yonetici_degerlendirmesi', []), section('genel_sonuc', [], { one_cikan_tespit: 'yalnızca ilk bölümde' })])
  ];
  for (const value of cases) assert.throws(() => validateRichTextDocument(value, { sectionIds: IDS }), RichTextError, JSON.stringify(value).slice(0, 120));
});

test('zengin metin: denetim, çift yönlü ve görünmez karakterler ile sınır aşımı reddedilir', () => {
  for (const metin of ['satır\nsonu', 'ters\u{202E}yön', 'sıfır\u{200B}genişlik', '\u{D800}']) {
    assert.throws(() => validateRichTextDocument(doc([section('yonetici_degerlendirmesi', [{ tur: 'paragraf', parcalar: [{ metin }] }]), section('genel_sonuc', [])]), { sectionIds: IDS }), RichTextError);
  }
  const long = 'ş'.repeat(RICH_TEXT_LIMITS.maxBlockChars + 1);
  assert.throws(() => validateRichTextDocument(doc([section('yonetici_degerlendirmesi', [{ tur: 'paragraf', parcalar: [{ metin: long }] }]), section('genel_sonuc', [])]), { sectionIds: IDS }),
    (error) => error.code === 'RICH_TEXT_LIMIT');
  const many = Array.from({ length: RICH_TEXT_LIMITS.maxBlocksPerSection + 1 }, () => ({ tur: 'paragraf', parcalar: [{ metin: 'a' }] }));
  assert.throws(() => validateRichTextDocument(doc([section('yonetici_degerlendirmesi', many), section('genel_sonuc', [])]), { sectionIds: IDS }), (error) => error.code === 'RICH_TEXT_LIMIT');
  assert.equal(sanitizeRichTextInput('a\r\nb\tc\u{200B}d'), 'a b cd');
});

test('zengin metin: yazar taslağı düzenleyici belgesine dönüşür; çok paragraflı Öncelikler madde imli liste olur', () => {
  const draft = { bolumler: [
    { kimlik: 'yonetici_degerlendirmesi', paragraflar: [{ metin: 'Birinci\nsatır.', kanitlar: ['E1'] }], one_cikan_tespit: { metin: 'Tespit.', kanitlar: ['E1'] } },
    { kimlik: 'oncelikler', paragraflar: [{ metin: 'Bir.', kanitlar: ['E2'] }, { metin: 'İki.', kanitlar: ['E3'] }] }
  ] };
  const result = draftToRichTextDocument(draft);
  assert.deepEqual(result.bolumler[0].bloklar, [{ tur: 'paragraf', parcalar: [{ metin: 'Birinci satır.' }] }]);
  assert.equal(result.bolumler[0].one_cikan_tespit, 'Tespit.');
  assert.deepEqual(result.bolumler[1].bloklar.map((block) => block.tur), ['madde', 'madde']);
  const paragraphs = richTextBlocksToDraftParagraphs(result.bolumler[1].bloklar);
  assert.deepEqual(paragraphs.map((paragraph) => [paragraph.metin, paragraph.bicim.blok, paragraph.kanitlar.length]), [['Bir.', 'madde', 0], ['İki.', 'madde', 0]]);
  // Düzenlenmiş taslak (biçimli paragraflar) geri dönüşte biçimini korur.
  const roundTrip = draftToRichTextDocument({ bolumler: [{ kimlik: 'oncelikler', paragraflar: paragraphs }] });
  assert.deepEqual(roundTrip.bolumler[0].bloklar, result.bolumler[1].bloklar);
});

test('zengin metin: düz metin, sözcük sayısı ve kanonik anahtar biçim farkını yansıtır', () => {
  const sectionValue = { kimlik: 'oncelikler', bloklar: [
    { tur: 'numara', parcalar: [{ metin: 'Bir' }] }, { tur: 'numara', parcalar: [{ metin: 'İki' }] }, { tur: 'madde', parcalar: [{ metin: 'Üç' }] }
  ], one_cikan_tespit: null };
  assert.equal(richTextSectionText(sectionValue), '1. Bir\n\n2. İki\n\n• Üç');
  assert.equal(richTextWordCount(sectionValue), 3);
  const bold = { ...sectionValue, bloklar: [{ tur: 'numara', parcalar: [{ metin: 'Bir', kalin: true }] }, ...sectionValue.bloklar.slice(1)] };
  assert.notEqual(richTextSectionKey(sectionValue), richTextSectionKey(bold), 'yalnızca biçim değişikliği de düzenlemedir');
});

test('sözcük farkı: eklenen ve silinen sözcükler ayrılır; çok uzun metinde bütün metin değişimi bildirilir', () => {
  const diff = wordDiff('Kalan işler takvime bağlıdır.', 'Kalan kritik işler takvime bağlıdır.');
  assert.deepEqual(diff.parcalar.filter((part) => part.tur !== 'ayni').map((part) => [part.tur, part.metin.trim()]), [['eklenen', 'kritik']]);
  assert.equal(wordDiff('a '.repeat(50), 'b '.repeat(50), { maxTokens: 10 }).kesildi, true);
});

test('sözcük farkı: sınırı aşan değişmemiş metin tek eşit parça olarak gösterilir', () => {
  const unchanged = Array.from({ length: 801 }, () => 'iş').join(' ');
  assert.deepEqual(wordDiff(unchanged, unchanged), { parcalar: [{ tur: 'ayni', metin: unchanged }], kesildi: false });
});

test('düzenleyici modeli: bloklar ProseMirror belgesine ve geri kayıpsız çevrilir; ardışık madde ve numaralar tek liste olur', () => {
  const blocks = [
    { tur: 'alt_baslik', parcalar: [{ metin: 'Başlık' }] },
    { tur: 'paragraf', parcalar: [{ metin: 'Düz ' }, { metin: 'kalın', kalin: true }, { metin: ' ve ' }, { metin: 'altı çizili', alti_cizili: true }] },
    { tur: 'numara', parcalar: [{ metin: 'Bir' }] },
    { tur: 'numara', parcalar: [{ metin: 'İki', italik: true }] },
    { tur: 'madde', parcalar: [{ metin: 'Madde' }] }
  ];
  const pmDoc = docFromBlocks(blocks);
  assert.deepEqual(pmDoc.content.content.map((node) => node.type.name), ['heading', 'paragraph', 'ordered_list', 'bullet_list']);
  assert.equal(pmDoc.child(2).childCount, 2);
  assert.deepEqual(blocksFromDoc(pmDoc), blocks);
  assert.equal(docFromBlocks([]).childCount, 1, 'boş bölüm tek boş paragrafla açılır');
});

test('düzenleyici komutları: kalın biçim, liste türü değişimi ve blok türü kanonik bloklara yansır', () => {
  let state = EditorState.create({ schema: reportSchema, doc: docFromBlocks([{ tur: 'paragraf', parcalar: [{ metin: 'Rapor metni' }] }]) });
  const dispatch = (tr) => { state = state.apply(tr); };
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 1, 6)));
  assert.equal(toggleMarkCommand('kalin')(state, dispatch), true);
  assert.deepEqual(blocksFromDoc(state.doc)[0].parcalar, [{ metin: 'Rapor', kalin: true }, { metin: ' metni' }]);
  assert.equal(toggleListCommand('madde')(state, dispatch), true);
  assert.equal(blocksFromDoc(state.doc)[0].tur, 'madde');
  assert.equal(toggleListCommand('numara')(state, dispatch), true);
  assert.equal(blocksFromDoc(state.doc)[0].tur, 'numara', 'madde listesi numaralı listeye dönüşür');
  assert.equal(toggleListCommand('numara')(state, dispatch), true);
  assert.equal(blocksFromDoc(state.doc)[0].tur, 'paragraf', 'aynı liste düğmesi listeyi kaldırır');
  assert.equal(setBlockCommand('alt_baslik')(state, dispatch), true);
  assert.deepEqual(blocksFromDoc(state.doc)[0], { tur: 'alt_baslik', parcalar: [{ metin: 'Rapor metni' }] }, 'alt başlıkta biçim düşer');
});

test('bul: Türkçe büyük/küçük harf duyarsız eşleşme konumları metinle hizalıdır', () => {
  const pmDoc = docFromBlocks([{ tur: 'paragraf', parcalar: [{ metin: 'İŞ planı ve iş takvimi; IŞIK' }] }]);
  const matches = findMatches(pmDoc, 'iş');
  assert.equal(matches.length, 2);
  assert.equal(pmDoc.textBetween(matches[0].from, matches[0].to), 'İŞ');
  assert.equal(pmDoc.textBetween(matches[1].from, matches[1].to), 'iş');
  assert.equal(findMatches(pmDoc, 'ışık').length, 1, 'noktasız ı ile I eşleşir');
  assert.deepEqual(findMatches(pmDoc, ''), []);
});

test('yapıştırma güvenliği: betik, gömülü içerik, olay öznitelikleri ve bağlantılar atılır', () => {
  const { document } = new JSDOM().window;
  const cleaned = transformPastedHTML('<p onclick="x()" style="color:red">Metin <a href="javascript:alert(1)">bağ</a><img src="x" onerror="y()"></p><script>alert(1)</script><iframe src="//x"></iframe><svg><circle/></svg>', document);
  assert.equal(/script|iframe|svg|onclick|onerror|javascript|style=|<img/iu.test(cleaned), false, cleaned);
  assert.match(cleaned, /Metin/u);
  const formatted = transformPastedHTML('<p><b style="font-weight: normal">Düz <span style="font-weight: 700; font-style: italic; text-decoration: underline">Biçimli</span></b></p>', document);
  assert.equal(formatted, '<p>Düz <strong><em><u>Biçimli</u></em></strong></p>');
});

test('düzeltme sözleşmesi: yalnızca kapalı JSON kabul edilir; kod çiti tek başına izinlidir, satır sonları boşluğa döner', () => {
  const ok = parseRefinementResponse(`\`\`\`json\n{"sozlesme":"${REPORT_REFINEMENT_CONTRACT}","paragraflar":[{"metin":"Birinci\\nparagraf."},{"metin":"İkinci."}]}\n\`\`\``, { scope: 'bolum' });
  assert.deepEqual(ok.paragraflar, ['Birinci paragraf.', 'İkinci.']);
  assert.equal(parseRefinementResponse(`{"sozlesme":"${REPORT_REFINEMENT_CONTRACT}","metin":"Kısa pasaj."}`, { scope: 'secim', selectionText: ' Uzun pasaj. ' }).metin, ' Kısa pasaj. ');
  const invalid = [
    ['bolum', 'Metin: {"sozlesme":"4i-duzeltme-1","paragraflar":[{"metin":"x"}]}'],
    ['bolum', `{"sozlesme":"${REPORT_REFINEMENT_CONTRACT}","paragraflar":[{"metin":"x","kanitlar":["E1"]}]}`],
    ['bolum', `{"sozlesme":"${REPORT_REFINEMENT_CONTRACT}","paragraflar":[]}`],
    ['bolum', `{"sozlesme":"${REPORT_REFINEMENT_CONTRACT}","paragraflar":[{"metin":"x"}],"paragraflar":[{"metin":"y"}]}`],
    ['bolum', `{"sozlesme":"4i-yazim-1","paragraflar":[{"metin":"x"}]}`],
    ['secim', `{"sozlesme":"${REPORT_REFINEMENT_CONTRACT}","metin":"ters\u{202E}yön"}`],
    ['secim', `{"sozlesme":"${REPORT_REFINEMENT_CONTRACT}","paragraflar":[{"metin":"x"}]}`],
    ['secim', '']
  ];
  for (const [scope, raw] of invalid) assert.throws(() => parseRefinementResponse(raw, { scope, selectionText: 'Bir pasaj.' }), ReportRefinementError, raw.slice(0, 80));
});

test('düzeltme isteği: güvenilmez serbest metin 400 kod noktası ve yasak karakter kuralıyla sınırlıdır', () => {
  assert.equal(normalizeRefinementRequest('  Riskleri öne al. '), 'Riskleri öne al.');
  assert.throws(() => normalizeRefinementRequest('ğ'.repeat(401)), ReportRefinementError);
  assert.throws(() => normalizeRefinementRequest('gizli\u{2067}yönerge'), ReportRefinementError);
});

test('zengin metin: parçalar arasında bölünen birleşik karakter ilk doğrulamada kanonikleşir', () => {
  const original = doc([section(IDS[0], [{ tur: 'paragraf', parcalar: [{ metin: 'e' }, { metin: '\u0301' }] }]), section(IDS[1], [])]);
  const canonical = validateRichTextDocument(original, { sectionIds: IDS });
  assert.equal(canonical.bolumler[0].bloklar[0].parcalar[0].metin, 'é');
  assert.deepEqual(validateRichTextDocument(canonical, { sectionIds: IDS }), canonical);
});

test('tümünü değiştir: arama vurgusunun sınırını aşan eşleşmeler de değiştirilir', () => {
  const document = docFromBlocks([{ tur: 'paragraf', parcalar: [{ metin: 'x'.repeat(600) }] }]);
  const view = { state: EditorState.create({ doc: document }), dispatch(tr) { this.state = this.state.apply(tr); } };
  assert.equal(findMatches(document, 'x').length, 600);
  assert.equal(replaceAll(view, 'x', 'y'), 600);
  assert.equal(view.state.doc.textContent, 'y'.repeat(600));
});

test('yapıştırma: tablo hücrelerinin metin ve temel biçim sınırları korunur', () => {
  const { document } = new JSDOM().window;
  const cleaned = transformPastedHTML('<table><tr><th>Ad</th><th>Soyad</th></tr><tr><td><b>Deniz</b></td><td><p>Akın</p></td></tr></table>', document);
  const fragment = document.createElement('template');
  fragment.innerHTML = cleaned;
  const parsed = DOMParser.fromSchema(reportSchema).parse(fragment.content);
  assert.deepEqual(blocksFromDoc(parsed), [
    { tur: 'paragraf', parcalar: [{ metin: 'Ad' }] },
    { tur: 'paragraf', parcalar: [{ metin: 'Soyad' }] },
    { tur: 'paragraf', parcalar: [{ metin: 'Deniz', kalin: true }] },
    { tur: 'paragraf', parcalar: [{ metin: 'Akın' }] }
  ]);
});

test('Bul: ayrışık Unicode dizisi seçimin özgün konumlarına eşlenir', () => {
  const text = 'I\u0307S\u0327';
  const document = docFromBlocks([{ tur: 'paragraf', parcalar: [{ metin: text }] }]);
  const [match] = findMatches(document, 'iş');
  assert.equal(document.textBetween(match.from, match.to), text);
});

test('Değiştir: tek işlem başlık sınırını, toplu işlem belge sınırını korur', () => {
  function viewOf(blocks) {
    return { state: EditorState.create({ doc: docFromBlocks(blocks) }), dispatch(tr) { this.state = this.state.apply(tr); } };
  }
  const headingView = viewOf([{ tur: 'alt_baslik', parcalar: [{ metin: 'a'.repeat(200) }] }]);
  const [match] = findMatches(headingView.state.doc, 'a');
  assert.equal(replaceMatch(headingView, match, 'ab'), false);
  assert.equal(headingView.state.doc.textContent.length, 200);
  const large = viewOf(Array.from({ length: 16 }, () => ({ tur: 'paragraf', parcalar: [{ metin: 'a'.repeat(1900) }] })));
  assert.equal(replaceAll(large, 'a', 'aa'), -1);
  assert.equal(large.state.doc.textContent.length, 30400);
  const selectionView = viewOf([{ tur: 'paragraf', parcalar: [{ metin: 'a'.repeat(2001) }] }]);
  selectionView.dispatch(selectionView.state.tr.setSelection(TextSelection.create(selectionView.state.doc, 1, 2002)));
  assert.equal(selectionInBlock(selectionView), null);
});

test('Liste türü değişikliği aynı tür komşuyu birleştirir; karma seçimde başlık dönüştürülür', () => {
  const blocks = (types) => types.map((tur) => ({ tur, parcalar: [{ metin: 'Satır' }] }));
  let state = EditorState.create({ doc: docFromBlocks(blocks(['numara', 'madde'])) });
  const dispatch = (tr) => { state = state.apply(tr); };
  dispatch(state.tr.setSelection(TextSelection.create(state.doc, state.doc.child(0).nodeSize + 3)));
  assert.equal(toggleListCommand('numara')(state, dispatch), true);
  assert.equal(state.doc.childCount, 1);
  assert.equal(state.doc.child(0).childCount, 2);
  assert.equal(setBlockCommand('paragraf')(state, dispatch), true);
  assert.ok(blocksFromDoc(state.doc).some((block) => block.tur === 'paragraf'));

  for (const [command, expected] of [[toggleListCommand('madde'), 'madde'], [clearFormattingCommand, 'paragraf']]) {
    state = EditorState.create({ doc: docFromBlocks(blocks(['paragraf', 'alt_baslik'])) });
    dispatch(state.tr.setSelection(TextSelection.create(state.doc, 2, state.doc.child(0).nodeSize + 2)));
    assert.equal(command(state, dispatch), true);
    assert.deepEqual(blocksFromDoc(state.doc).map((block) => block.tur), [expected, expected]);
  }
});

test('Seçim düzeltmesi pasajın özgün kenar boşluklarını korur', () => {
  const raw = JSON.stringify({ sozlesme: REPORT_REFINEMENT_CONTRACT, metin: ' yeni öneri  ' });
  assert.equal(parseRefinementResponse(raw, { scope: 'secim', selectionText: ' eski pasaj  ' }).metin, ' yeni öneri  ');
});


test('biçim komutları uzun başlığı ve farklı türde komşu listeye katılmayı önler', () => {
  const text = 'x'.repeat(RICH_TEXT_LIMITS.maxHeadingChars + 1);
  const blocks = [
    { tur: 'madde', parcalar: [{ metin: 'Üst liste' }] },
    { tur: 'paragraf', parcalar: [{ metin: text }] },
    { tur: 'madde', parcalar: [{ metin: 'Alt liste' }] }
  ];
  let state = EditorState.create({ doc: docFromBlocks(blocks) });
  const dispatch = (tr) => { state = state.apply(tr); };
  dispatch(state.tr.setSelection(TextSelection.create(state.doc, state.doc.child(0).nodeSize + 1)));
  assert.equal(setBlockCommand('alt_baslik')(state, dispatch), false);
  assert.equal(toggleListCommand('numara')(state, dispatch), true);
  assert.deepEqual(blocksFromDoc(state.doc).map(({ tur }) => tur), ['madde', 'numara', 'madde']);
});

test('boş paragraf düzenleyicide kalır ve ikinci pasajın kanonik konumunu değiştirmez', () => {
  const blocks = ['İlk pasaj', 'İkinci pasaj'].map((metin) => ({ tur: 'paragraf', parcalar: [{ metin }] }));
  let state = EditorState.create({ doc: docFromBlocks(blocks) });
  const endOfFirst = state.doc.child(0).nodeSize;
  state = state.apply(state.tr.insert(endOfFirst, reportSchema.nodes.paragraph.create()));
  const [first, second] = findMatches(state.doc, 'pasaj');
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, second.from, second.to)));
  assert.equal(state.doc.childCount, 3);
  assert.deepEqual(blocksFromDoc(state.doc), blocks);
  assert.deepEqual(selectionInBlock({ state }).position, { blok: 1, baslangic: 'İkinci '.length });
  assert.ok(first.from < second.from);
});

test('alıntı gezinmesi liste içindeki doğru paragrafı, ilk eşleşme aynı olsa da seçer', () => {
  const editorDoc = docFromBlocks(['Önce ortak alıntı', 'Sonra ortak alıntı'].map((metin) => ({ tur: 'madde', parcalar: [{ metin }] })));
  assert.equal(findMatchInParagraph(editorDoc, 'ortak alıntı', 2), 1);
  assert.equal(findMatchInParagraph(editorDoc, 'Sonra', 1), -1);
});

test('biçim sınırındaki birleşik karakter seçim isteğinin kaydedilmiş konumunu değiştirmez', () => {
  const editorDoc = docFromBlocks([{ tur: 'paragraf', parcalar: [{ metin: 'e', kalin: true }, { metin: '\u0301 hedef' }] }]);
  const [{ from, to }] = findMatches(editorDoc, 'hedef');
  const state = EditorState.create({ doc: editorDoc, selection: TextSelection.create(editorDoc, from, to) });
  const selection = selectionInBlock({ state });
  assert.deepEqual(selection.position, { blok: 0, baslangic: 3 });
  assert.equal(selection.canonicalText, 'hedef');
});

test('karma liste seçimi çevredeki öğeleri ve seçim yönünü korur', () => {
  const source = docFromBlocks([
    ['numara', 'İlk'], ['numara', 'İkinci'], ['paragraf', 'Düz'], ['paragraf', 'Son']
  ].map(([tur, metin]) => ({ tur, parcalar: [{ metin }] })));
  const [{ from }] = findMatches(source, 'İkinci');
  const [{ to }] = findMatches(source, 'Düz');
  let state = EditorState.create({ doc: source, selection: TextSelection.create(source, to, from) });
  assert.equal(toggleListCommand('madde')(state, (tr) => { state = state.apply(tr); }), true);
  assert.deepEqual(blocksFromDoc(state.doc).map(({ tur }) => tur), ['numara', 'madde', 'madde', 'paragraf']);
  assert.equal(state.doc.textBetween(state.selection.from, state.selection.to, ' / '), 'İkinci / Düz');
  assert.ok(state.selection.anchor > state.selection.head);
});

test('bitişi sonraki blok başında olan seçim o paragrafı listeye almaz', () => {
  const source = docFromBlocks(['İlk', 'Son'].map((metin) => ({ tur: 'paragraf', parcalar: [{ metin }] })));
  const [{ from }] = findMatches(source, 'Son');
  let state = EditorState.create({ doc: source, selection: TextSelection.create(source, 1, from) });
  assert.equal(toggleListCommand('numara')(state, (tr) => { state = state.apply(tr); }), true);
  assert.deepEqual(blocksFromDoc(state.doc).map(({ tur }) => tur), ['numara', 'paragraf']);
  assert.equal(state.selection.$to.parentOffset, 0);
});

test('yan yana yapıştırılan numaralı listeler düzenleyicide de tek sıra olarak görünür', () => {
  const { window } = new JSDOM('<div id="editor"></div>');
  globalThis.window = window;
  globalThis.document = window.document;
  const editor = createSectionEditor(window.document.querySelector('#editor'), { blocks: [], label: 'Rapor', editable: () => true });
  try {
    editor.pasteHTML('<ol><li><p>Bir</p></li></ol><ol><li><p>İki</p></li></ol>', new window.Event('paste'));
    assert.equal(editor.dom.querySelectorAll('ol').length, 1);
    assert.equal(editor.state.doc.firstChild.childCount, 2);
    assert.deepEqual(docFromBlocks(blocksFromDoc(editor.state.doc)).toJSON(), editor.state.doc.toJSON());
  } finally {
    editor.destroy();
    window.close();
    delete globalThis.window;
    delete globalThis.document;
  }
});

test('pasaj yanıtı boş, eksik ya da sözleşme dışı kapsamla kabul edilmez', () => {
  const raw = JSON.stringify({ sozlesme: REPORT_REFINEMENT_CONTRACT, metin: 'Öneri' });
  for (const options of [{ scope: 'secim' }, { scope: 'secim', selectionText: null }, { scope: 'secim', selectionText: '  ' }, { scope: 'bilinmeyen' }]) {
    assert.throws(() => parseRefinementResponse(raw, options), { code: 'REFINEMENT_INVALID' });
  }
});
