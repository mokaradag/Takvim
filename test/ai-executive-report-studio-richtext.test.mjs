/**
 * Bilgin Aşama 4I-D — zengin metin sözleşmesi (`4i-zengin-metin-1`), düzenleyici yardımcıları, yapıştırma güvenliği
 * ve Bilgin ile düzeltme sözleşmesi (`4i-duzeltme-1`). Sentetik metinler kullanılır.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { baseKeymap } from 'prosemirror-commands';
import { DOMParser } from 'prosemirror-model';
import { AllSelection, EditorState, TextSelection } from 'prosemirror-state';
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
  blockRangeInEditor,
  blocksFromDoc,
  COMPONENT_DRAG_TYPE, COMPONENT_SLOTS_TO_END,
  componentSlotPlacements, cursorPlacement, livePlacement, setComponentSlots,
  editorBoundaries,
  createSectionEditor,
  docFromBlocks,
  editorCommands,
  findMatchInParagraph,
  findMatches,
  findTextMatches,
  historyDepth, pendingNoteCount,
  reportSchema,
  replaceAll,
  replaceEditorBlocks,
  replaceMatch,
  selectionInBlock,
  setFlaggedBlocks,
  clearFormattingCommand,
  setBlockCommand,
  setFindQuery,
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

async function withSectionEditor(blocks, run, callbacks = {}) {
  const { window } = new JSDOM('<div id="editor" style="white-space: pre-wrap"></div>');
  globalThis.window = window;
  globalThis.document = window.document;
  globalThis.getComputedStyle = window.getComputedStyle.bind(window);
  let editor;
  try {
    editor = createSectionEditor(window.document.querySelector('#editor'), { blocks, label: 'Rapor', editable: () => true, ...callbacks });
    await run(editor, window);
  } finally {
    editor?.destroy();
    window.close();
    delete globalThis.getComputedStyle;
    delete globalThis.window;
    delete globalThis.document;
  }
}

test('Boş canlı blok paragraf sırasını değiştirmez ve değişmeyen işaretli metin tek kez dizinlenir', async (t) => {
  const alintilar = ['ışıklandırma', 'İzmir', 'güvenlik', 'süreç', 'öncelik'];
  const metin = `${'Döneme ait sentetik çalışma açıklaması. '.repeat(67)}${alintilar.join(', ')}.`;
  const blok = { tur: 'paragraf', parcalar: [{ metin }] };
  const segment = Intl.Segmenter.prototype.segment;
  let tarama = 0;
  t.mock.method(Intl.Segmenter.prototype, 'segment', function (value) {
    if (value === metin) tarama += 1;
    return segment.call(this, value);
  });
  await withSectionEditor([{ tur: 'paragraf', parcalar: [{ metin: 'Giriş.' }] }, blok, { tur: 'paragraf', parcalar: [{ metin: 'Son bölüm.' }] }], (editor, window) => {
    setFlaggedBlocks(editor, alintilar.map((alinti, index) => ({ kimlik: `S${index + 1}`, metin, alinti, durum: 'acik' })));
    assert.equal(tarama, 1, 'beş alıntı aynı dizini kullanır');
    editor.dispatch(editor.state.tr.insert(0, reportSchema.nodes.paragraph.create()));
    editor.dispatch(editor.state.tr.insertText('Yeni ', editor.state.doc.content.size - 3));
    const paragraflar = [...window.document.querySelectorAll('#editor p')];
    assert.equal(paragraflar.length, 4);
    assert.equal(paragraflar[1].dataset.ersSorun, undefined);
    assert.deepEqual([...paragraflar[2].querySelectorAll('[data-ers-sorun-hedef]')].map((item) => item.textContent), alintilar);
    assert.equal(tarama, 1, 'başka bloklar düzenlenirken aynı paragraf yeniden dizinlenmez');
  });
});

test('Özdeş liste öğeleri tahminle işaretlenmez; geri alma ve yineleme süslemeyi güncel metinden yeniden hesaplar', async () => {
  const metin = 'Bakım tamamlandı.';
  const numara = { tur: 'numara', parcalar: [{ metin }] };
  const bloklar = [numara, { tur: 'paragraf', parcalar: [] }, numara, { tur: 'paragraf', parcalar: [{ metin: 'Ek açıklama.' }] }];
  await withSectionEditor(bloklar, (editor) => {
    setFlaggedBlocks(editor, [{ kimlik: 'S2', metin, durum: 'acik' }]);
    const isaretler = () => [...editor.dom.querySelectorAll('p')].map((node) => node.dataset.ersSorunHedef ?? null);
    assert.deepEqual(isaretler(), [null, null, null, null], 'iki özdeş öğeden hiçbiri seçilmez');
    assert.deepEqual(blocksFromDoc(editor.state.doc), bloklar);
    const ikinciListe = editor.state.doc.child(0).nodeSize + editor.state.doc.child(1).nodeSize;
    editor.dispatch(editor.state.tr.insertText('Y', ikinciListe + 3, ikinciListe + 4));
    assert.deepEqual(isaretler(), ['S2', null, null, null], 'özgün metin artık tek blokta');
    assert.equal(editorCommands.undo(editor.state, editor.dispatch), true);
    assert.deepEqual(isaretler(), [null, null, null, null]);
    assert.equal(editorCommands.redo(editor.state, editor.dispatch), true);
    assert.deepEqual(isaretler(), ['S2', null, null, null]);
  });
});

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
  const unchanged = Array.from({ length: 1601 }, () => 'iş').join(' ');
  assert.deepEqual(wordDiff(unchanged, unchanged), { parcalar: [{ tur: 'ayni', metin: unchanged }], kesildi: false });
});

test('sözcük farkı: toplam sınıra boşluklar girmez ve karşılaştırılan metinler kayıpsız kalır', () => {
  const words = Array.from({ length: 900 }, (_, index) => `iş${index}`);
  const before = '  ' + words.join('\n ') + ' ';
  words[450] = 'görev450';
  const after = '  ' + words.join('\n ') + ' ';
  const { parcalar, kesildi } = wordDiff(before, after);
  assert.equal(kesildi, false);
  assert.deepEqual(parcalar.filter(({ tur }) => tur !== 'ayni').map(({ tur, metin }) => [tur, metin.trim()]),
    [['silinen', 'iş450'], ['eklenen', 'görev450']]);
  assert.equal(parcalar.filter(({ tur }) => tur !== 'eklenen').map(({ metin }) => metin).join(''), before);
  assert.equal(parcalar.filter(({ tur }) => tur !== 'silinen').map(({ metin }) => metin).join(''), after);
  assert.deepEqual(wordDiff('Bir\n iş', 'Bir iş').parcalar, [
    { tur: 'ayni', metin: 'Bir' }, { tur: 'silinen', metin: '\n ' },
    { tur: 'eklenen', metin: ' ' }, { tur: 'ayni', metin: 'iş' }
  ]);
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

test('bul ve değiştir: Yunanca son sigma özgün metin aralığıyla eşleşir', () => {
  const metin = 'Ekip ΛΟΓΟΣ ile görüştü.';
  const pmDoc = docFromBlocks([{ tur: 'paragraf', parcalar: [{ metin }] }]);
  const [match] = findMatches(pmDoc, 'ΛΟΓΟΣ');
  assert.deepEqual(match, { from: 6, to: 11 });
  assert.deepEqual(findTextMatches(metin, 'λογος'), [{ from: 5, to: 10 }]);
  const view = { state: EditorState.create({ doc: pmDoc }), dispatch(tr) { this.state = this.state.apply(tr); } };
  assert.equal(replaceAll(view, 'ΛΟΓΟΣ', 'Deniz'), 1);
  assert.equal(view.state.doc.textContent, 'Ekip Deniz ile görüştü.');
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
  assert.deepEqual(parseRefinementResponse(JSON.stringify({ sozlesme: REPORT_REFINEMENT_CONTRACT,
    paragraflar: [{ metin: '  Sonuç. ' }] }), { scope: 'bolum' }).paragraflar, ['  Sonuç. ']);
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

test('düzeltme önerisi metin içindeki boşlukları ve seçim kenarlarını korur', () => {
  const raw = JSON.stringify({ sozlesme: REPORT_REFINEMENT_CONTRACT, metin: '  Proje  A\r\ntamamlandı.  ' });
  const result = parseRefinementResponse(raw, { scope: 'secim', selectionText: ' Eski metin  ' });
  assert.equal(result.metin, ' Proje  A tamamlandı.  ');
});

test('yapıştırma: makale, açıklama listesi ve şekil metinleri ayrı blok kalır', () => {
  const { document } = new JSDOM().window;
  const cleaned = transformPastedHTML('<article>Birinci metin</article><article>İkinci metin</article><dl><dt>Terim</dt><dd>Tanım</dd></dl><figure><figcaption>Şekil</figcaption></figure>', document);
  assert.equal(cleaned, '<div>Birinci metin</div><div>İkinci metin</div><div><div>Terim</div><div>Tanım</div></div><div><div>Şekil</div></div>');
});

test('düzeltme isteği: güvenilmez serbest metin 400 kod noktası ve yasak karakter kuralıyla sınırlıdır', () => {
  assert.equal(normalizeRefinementRequest('  Riskleri öne al. '), 'Riskleri öne al.');
  assert.throws(() => normalizeRefinementRequest('ğ'.repeat(401)), ReportRefinementError);
  assert.throws(() => normalizeRefinementRequest('gizli\u{2067}yönerge'), ReportRefinementError);
  assert.throws(() => normalizeRefinementRequest('\u3164'), ReportRefinementError);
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

test('yapıştırma: belge sınırını aşan pano metni ayrıştırılmadan reddedilir', async () => {
  let rejected = 0;
  await withSectionEditor([{ tur: 'paragraf', parcalar: [{ metin: 'Mevcut metin' }] }], (editor, window) => {
    const formats = [];
    const event = new window.Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', { value: { getData(format) {
      formats.push(format);
      return format === 'text/plain' ? 'a'.repeat(RICH_TEXT_LIMITS.maxDocumentChars + 1) : '<p>Yeni metin</p>';
    } } });

    editor.dom.dispatchEvent(event);

    assert.equal(event.defaultPrevented, true);
    assert.deepEqual(formats, ['text/plain']);
    assert.equal(rejected, 1);
    assert.equal(editor.state.doc.textContent, 'Mevcut metin');
  }, { onPasteLimit: () => { rejected += 1; } });
});

test('yapıştırma: desteklenen içerik yoksa seçili metin korunur', async () => {
  await withSectionEditor([{ tur: 'paragraf', parcalar: [{ metin: 'Mevcut metin' }] }], (editor, window) => {
    editor.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 1, 7)));

    for (const html of ['<img alt="Rapor görseli">', '<p><img alt="Rapor görseli"></p>']) {
      editor.pasteHTML(html, new window.Event('paste'));
      assert.equal(editor.state.doc.textContent, 'Mevcut metin');
      assert.equal(editor.state.selection.from, 1);
      assert.equal(editor.state.selection.to, 7);
    }
    editor.pasteHTML('<p>Güncel</p>', new window.Event('paste'));
    assert.equal(editor.state.doc.textContent, 'Güncel metin');
  });
});

test('yapıştırma: kalıtılan işaretler korunur ve açık normal biçim işaretleri kaldırır', async () => {
  await withSectionEditor([], (editor, window) => {
    editor.pasteHTML('<p><strong><em><span style="font-weight:inherit;font-style:inherit">Önemli</span>'
      + '<span style="font-weight:normal;font-style:normal"> metin</span></em></strong></p>', new window.Event('paste'));
    assert.deepEqual(blocksFromDoc(editor.state.doc)[0].parcalar, [
      { metin: 'Önemli', kalin: true, italik: true }, { metin: ' metin' }
    ]);
  });
});

test('yapıştırma: büyük biçimli içerik HTML ayrıştırılmadan seçimi koruyarak reddedilir', async (t) => {
  let rejected = 0;
  await withSectionEditor([{ tur: 'paragraf', parcalar: [{ metin: 'Mevcut metin' }] }], (editor, window) => {
    editor.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 1, 7)));
    const createElement = t.mock.method(window.document, 'createElement');
    const event = new window.Event('paste', { bubbles: true, cancelable: true });
    const html = `<p title="${' '.repeat(2 * 1024 * 1024)}">Kısa not</p>`;
    Object.defineProperty(event, 'clipboardData', { value: { getData(format) {
      return format === 'text/html' ? html : 'Kısa not';
    } } });

    editor.dom.dispatchEvent(event);

    assert.equal(event.defaultPrevented, true);
    assert.equal(rejected, 1);
    assert.equal(createElement.mock.calls.some(({ arguments: [tag] }) => tag === 'template'), false);
    assert.equal(editor.state.doc.textContent, 'Mevcut metin');
    assert.equal(editor.state.selection.from, 1);
    assert.equal(editor.state.selection.to, 7);
  }, { onPasteLimit: () => { rejected += 1; } });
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
  const beforeNormalization = [{ tur: 'alt_baslik', parcalar: [{ metin: `ex${'z'.repeat(198)}` }] }];
  const one = viewOf(beforeNormalization);
  const all = viewOf(beforeNormalization);
  assert.equal(replaceMatch(one, findMatches(one.state.doc, 'x')[0], '\u0301b'), true);
  assert.equal(replaceAll(all, 'x', '\u0301b'), 1);
  assert.deepEqual(blocksFromDoc(one.state.doc), blocksFromDoc(all.state.doc));
  assert.equal(blocksFromDoc(all.state.doc)[0].parcalar[0].metin, `éb${'z'.repeat(198)}`);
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
  const state = EditorState.create({ doc: editorDoc });
  const blank = reportSchema.nodes.paragraph.create(null, reportSchema.text('\u2800'));
  const withPhantomParagraph = state.tr.insert(0, blank).doc;
  assert.deepEqual(blocksFromDoc(withPhantomParagraph), blocksFromDoc(editorDoc));
  assert.equal(findMatchInParagraph(withPhantomParagraph, 'Önce', 1), 0);
  assert.equal(findMatchInParagraph(withPhantomParagraph, 'ortak alıntı', 2), 1);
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

test('listenin sonraki öğesinin başında biten seçim bitişik numaraları ve metni korur', () => {
  const source = docFromBlocks(['İlk', 'Orta', 'Son'].map((metin) => ({ tur: 'numara', parcalar: [{ metin }] })));
  const [{ from: first }] = findMatches(source, 'lk');
  const [{ from: next }] = findMatches(source, 'Orta');
  for (const kind of ['madde', 'numara']) {
    let state = EditorState.create({ doc: source, selection: TextSelection.create(source, next, first) });
    assert.equal(toggleListCommand(kind)(state, (tr) => { state = state.apply(tr); }), true);
    assert.ok(state.selection.anchor > state.selection.head);
    assert.equal(state.doc.textBetween(state.selection.from, state.selection.to), 'lk');
    const typed = state.tr.insertText('L');
    assert.deepEqual(blocksFromDoc(typed.doc).map((block) => block.parcalar[0].metin), ['İL', 'Orta', 'Son']);
  }
});

test('Ctrl+A ile seçilen bölümün bütün paragrafları madde imli veya numaralı liste olur', () => {
  const source = docFromBlocks(['İlk', 'Son'].map((metin) => ({ tur: 'paragraf', parcalar: [{ metin }] })));
  for (const kind of ['madde', 'numara']) {
    let state = EditorState.create({ doc: source });
    const dispatch = (tr) => { state = state.apply(tr); };
    assert.equal(baseKeymap['Mod-a'](state, dispatch), true);
    assert.equal(toggleListCommand(kind)(state, dispatch), true);
    assert.deepEqual(blocksFromDoc(state.doc), ['İlk', 'Son'].map((metin) => ({ tur: kind, parcalar: [{ metin }] })));
  }
});

test('yan yana yapıştırılan numaralı listeler düzenleyicide de tek sıra olarak görünür', async () => {
  await withSectionEditor([], (editor, window) => {
    editor.pasteHTML('<ol><li><p>Bir</p></li></ol><ol><li><p>İki</p></li></ol>', new window.Event('paste'));
    assert.equal(editor.dom.querySelectorAll('ol').length, 1);
    assert.equal(editor.state.doc.firstChild.childCount, 2);
    assert.deepEqual(docFromBlocks(blocksFromDoc(editor.state.doc)).toJSON(), editor.state.doc.toJSON());
  });
});

test('bir liste öğesi silinmeden boşaltılabilir; kalan numaralar kanonik belgeyi izler', async () => {
  const blocks = ['Bir', 'İki', 'Üç'].map((metin) => ({ tur: 'numara', parcalar: [{ metin }] }));
  blocks.push({ tur: 'paragraf', parcalar: [] }, { tur: 'numara', parcalar: [{ metin: 'Yeni liste' }] });
  await withSectionEditor(blocks, (editor) => {
    const [second] = findMatches(editor.state.doc, 'İki');
    editor.dispatch(editor.state.tr.delete(second.from, second.to));
    const renderedItems = [...editor.dom.querySelectorAll('li')];
    assert.equal(renderedItems.length, 4);
    assert.equal(renderedItems[1].classList.contains('ers-list-item-empty'), true);
    assert.deepEqual(renderedItems.map((item) => item.getAttribute('value')), ['1', null, '2', '1']);
    assert.deepEqual(blocksFromDoc(editor.state.doc), [blocks[0], blocks[2], blocks[3], blocks[4]]);
    editor.dispatch(editor.state.tr.insertText('İki', second.from));
    assert.deepEqual([...editor.dom.querySelectorAll('li')].map((item) => item.value), [1, 2, 3, 1]);
  });
});

test('normal yazım kanonik başlık sınırını aşamaz; silme ve geri alma kullanılabilir', async () => {
  let rejected = 0;
  const metin = 'e' + 'a'.repeat(RICH_TEXT_LIMITS.maxHeadingChars - 1);
  await withSectionEditor([{ tur: 'alt_baslik', parcalar: [{ metin }] }], async (editor) => {
    const heading = editor.dom.querySelector('h5');
    heading.firstChild.data += 'b';
    await new Promise(setImmediate);
    assert.equal(rejected, 1);
    assert.equal(editor.state.doc.textContent, metin);
    assert.equal(editor.dom.querySelector('h5').textContent, metin);
    editor.dispatch(editor.state.tr.insertText('\u0301', 2));
    assert.equal(blocksFromDoc(editor.state.doc)[0].parcalar[0].metin, 'é' + metin.slice(1));
    editor.dispatch(editor.state.tr.delete(3, 4));
    assert.equal(blocksFromDoc(editor.state.doc)[0].parcalar[0].metin.length, 199);
    assert.equal(editorCommands.undo(editor.state, editor.dispatch), true);
    assert.equal(editor.state.doc.textContent, metin);
  }, { onChangeLimit() { rejected += 1; } });
});

test('sunucu belgesi yüklenince eski düzenlemeler geri alınamaz veya yinelenemez', async () => {
  const blocks = (metin) => [{ tur: 'paragraf', parcalar: [{ metin }] }];
  let edits = 0;
  await withSectionEditor(blocks('Eski metin'), (editor) => {
    replaceEditorBlocks(editor, blocks('Yerel metin'));
    assert.deepEqual(historyDepth(editor.state), { undo: 1, redo: 0 });
    assert.equal(editorCommands.undo(editor.state, editor.dispatch), true);
    assert.deepEqual(historyDepth(editor.state), { undo: 0, redo: 1 });
    setFindQuery(editor, 'Yeni');
    replaceEditorBlocks(editor, blocks('Yeni metin'), { fromServer: true });
    assert.deepEqual(historyDepth(editor.state), { undo: 0, redo: 0 });
    assert.equal(editorCommands.redo(editor.state, editor.dispatch), false);
    assert.equal(editor.dom.querySelector('.ers-find-hit').textContent, 'Yeni');
    replaceEditorBlocks(editor, blocks('Başka yerel metin'));
    assert.deepEqual(historyDepth(editor.state), { undo: 1, redo: 0 });
    replaceEditorBlocks(editor, blocks('Yeni metin'), { fromServer: true });
    assert.equal(editorCommands.undo(editor.state, editor.dispatch), false);
    assert.equal(editor.state.doc.textContent, 'Yeni metin');
    assert.equal(edits, 3);
  }, { onDocChange() { edits += 1; } });
});

test('pasaj yanıtı boş, eksik ya da sözleşme dışı kapsamla kabul edilmez', () => {
  const raw = JSON.stringify({ sozlesme: REPORT_REFINEMENT_CONTRACT, metin: 'Öneri' });
  for (const options of [{ scope: 'secim' }, { scope: 'secim', selectionText: null }, { scope: 'secim', selectionText: '  ' }, { scope: 'bilinmeyen' }]) {
    assert.throws(() => parseRefinementResponse(raw, options), { code: 'REFINEMENT_INVALID' });
  }
});

test('yapıştırma: Stüdyo diliminde boşluklar, dış içerikte satır ayırıcıları korunur', async () => {
  await withSectionEditor([], (editor, window) => {
    editor.pasteHTML('<p data-pm-slice="1 1 []">Proje  A</p>', new window.Event('paste'));
    assert.equal(editor.state.doc.textContent, 'Proje  A');
    editor.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 1, 9)));
    editor.pasteHTML('<p><em>İlk satır<br></em>İkinci satır<span><br></span></p>', new window.Event('paste'));
    assert.equal(editor.state.doc.textContent, 'İlk satır İkinci satır');
  });
});

test('yapıştırma: kanonik içerik sınırda olsa bile geçici boş bloklar sınırlıdır', async () => {
  let rejected = 0;
  await withSectionEditor([], (editor, window) => {
    editor.pasteText(' \n'.repeat(120) + 'Son', new window.Event('paste'));
    assert.equal(editor.state.doc.textContent, '');
    assert.equal(editor.state.doc.childCount, 1);
    assert.equal(rejected, 1);
    editor.dispatch(editor.state.tr.insertText('\u00a0'.repeat(4001), 1));
    assert.equal(editor.state.doc.textContent, '');
    assert.equal(rejected, 2);
    editor.pasteText(' \nSon', new window.Event('paste'));
    assert.equal(editor.state.doc.textContent.trim(), 'Son');
  }, { onPasteLimit: () => { rejected += 1; }, onChangeLimit: () => { rejected += 1; } });
});

test('beyan alıntısı, büyük küçük harfi farklı önceki eşleşme yerine birebir alıntıya gider', () => {
  const document = docFromBlocks([{ tur: 'paragraf', parcalar: [{ metin: 'RİSK arttı; risk azaldı.' }] }]);
  const index = findMatchInParagraph(document, 'risk', 1);
  const exact = findMatches(document, 'risk', undefined, true)[index];
  assert.equal(document.textBetween(exact.from, exact.to), 'risk');
  assert.equal(findMatches(document, 'risk').length, 2);
  const block = reportSchema.node('paragraph', null, reportSchema.text('Cafe\u0301'));
  const live = reportSchema.node('doc', null, block);
  const quote = findMatches(live, 'Café', undefined, true);
  assert.deepEqual(quote, [{ from: 1, to: 6 }]);
});

test('beyan alıntısı grafemin içini bulur ve bul-değiştir grafemi parçalamaz', async () => {
  await withSectionEditor([{ tur: 'paragraf', parcalar: [{ metin: 'Durum: 👍🏽' }] }], (editor) => {
    const { doc: document } = editor.state;
    const index = findMatchInParagraph(document, '👍', 1);
    assert.equal(index, 0);
    const match = findMatches(document, '👍', undefined, true)[index];
    assert.equal(document.textBetween(match.from, match.to), '👍🏽');
    assert.equal(replaceMatch(editor, match, 'hazır'), false);
    assert.equal(replaceAll(editor, '👍', 'hazır'), 0);
    assert.equal(editor.state.doc, document);
  });
});

test('kanıt alıntısının kanonik konumu aynı paragraftaki önceki benzer metni atlar', () => {
  const source = 'Café ve Café teslim edildi.';
  const document = docFromBlocks([{ tur: 'paragraf', parcalar: [{ metin: source }] }]);
  const match = findMatches(document, 'Café', undefined, true)[findMatchInParagraph(document, 'Café', 1, 'Café ve '.length)];
  assert.equal(match.from, 1 + 'Café ve '.length);
  assert.equal(document.textBetween(match.from, match.to), 'Café');
});

test('değiştirme canlı belgeye uygulanmayan boşluklar için başarı bildirmez', async () => {
  const blocks = ['x'.repeat(2500), 'korunan'].map((metin) => ({ tur: 'paragraf', parcalar: [{ metin }] }));
  await withSectionEditor(blocks, (editor) => {
    const initial = editor.state.doc;
    const [match] = findMatches(initial, 'x'.repeat(2500));
    assert.equal(replaceMatch(editor, match, ' '.repeat(4001)), false);
    assert.equal(replaceAll(editor, 'x', '  '), -1);
    assert.equal(editor.state.doc, initial);
    assert.equal(replaceMatch(editor, match, ' '), true);
    assert.equal(editor.state.doc.firstChild.textContent, ' ');
    assert.ok(historyDepth(editor.state).undo > 0);
  });
});

test('tarayıcıdaki sınır dışı yazım reddedilince gözlemci metni geri çizer', async () => {
  let rejected = 0;
  await withSectionEditor([{ tur: 'alt_baslik', parcalar: [{ metin: 'Sınırdaki başlık' }] }], async (editor) => {
    editor.dom.querySelector('h5').firstChild.data += 'x'.repeat(201);
    await Promise.resolve();
    assert.equal(rejected, 1);
    assert.equal(editor.state.doc.textContent, 'Sınırdaki başlık');
    assert.equal(editor.dom.querySelector('h5').textContent, 'Sınırdaki başlık');
  }, { onChangeLimit: () => { rejected += 1; } });
});

test('karma seçimde paragraf ve biçimi temizle komutları bütün seçili liste maddelerini dönüştürür', () => {
  const blocks = [
    { tur: 'paragraf', parcalar: [{ metin: 'Giriş', kalin: true }] },
    { tur: 'numara', parcalar: [{ metin: 'Bir', italik: true }] },
    { tur: 'numara', parcalar: [{ metin: 'İki' }] },
    { tur: 'alt_baslik', parcalar: [{ metin: 'Sonuç' }] }
  ];
  for (const command of [setBlockCommand('paragraf'), clearFormattingCommand]) {
    let state = EditorState.create({ doc: docFromBlocks(blocks) });
    const dispatch = (tr) => { state = state.apply(tr); };
    dispatch(state.tr.setSelection(new AllSelection(state.doc)));
    assert.equal(command(state, dispatch), true);
    assert.deepEqual(blocksFromDoc(state.doc).map(({ tur }) => tur), Array(4).fill('paragraf'));
    assert.equal(blocksFromDoc(state.doc)[1].parcalar[0].italik, command === clearFormattingCommand ? undefined : true);
  }
});

test('tek eşleşmenin değiştirilmesi önceki yazımı geri almaz', async () => {
  await withSectionEditor([{ tur: 'paragraf', parcalar: [{ metin: 'görev' }] }], (editor) => {
    editor.dispatch(editor.state.tr.insertText('A', 1));
    assert.equal(replaceMatch(editor, findMatches(editor.state.doc, 'görev')[0], 'iş'), true);
    assert.equal(editor.state.doc.textContent, 'Aiş');
    editor.dispatch(editor.state.tr.insertText('!', 4));
    assert.equal(editorCommands.undo(editor.state, editor.dispatch), true);
    assert.equal(editor.state.doc.textContent, 'Aiş');
    assert.equal(editorCommands.undo(editor.state, editor.dispatch), true);
    assert.equal(editor.state.doc.textContent, 'Agörev');
  });
});

test('biçimli pano ön biçimli satırları ve liste maddesi sınırlarını korur', () => {
  const { document } = new JSDOM().window;
  const fragment = document.createElement('template');
  fragment.innerHTML = transformPastedHTML('<pre>Ad: Kuzey\nDurum: Tamamlandı</pre><ol><li><p>İlk madde</p><p>Ek açıklama</p></li><li>İkinci madde</li></ol>', document);
  const blocks = blocksFromDoc(DOMParser.fromSchema(reportSchema).parse(fragment.content));
  assert.deepEqual(blocks.map(({ tur, parcalar }) => [tur, parcalar.map(({ metin }) => metin).join('')]), [
    ['paragraf', 'Ad: Kuzey'], ['paragraf', 'Durum: Tamamlandı'],
    ['numara', 'İlk madde Ek açıklama'], ['numara', 'İkinci madde']
  ]);
});

test('pano, ön biçimli satır işaretlerini ve iç içe listeden sonraki dış madde türünü korur', async () => {
  await withSectionEditor([], (editor, window) => {
    const html = '<pre><strong>Durum: Kritik\n<em>İnceleme gerekli</em></strong>\n<u>Sonuç</u></pre>'
      + '<ol><li>Bir<ul><li>Alt A</li><li>Alt B</li></ul></li><li>İki</li></ol>';
    editor.pasteHTML(html, new window.Event('paste'));
    assert.deepEqual(blocksFromDoc(editor.state.doc), [
      { tur: 'paragraf', parcalar: [{ metin: 'Durum: Kritik', kalin: true }] },
      { tur: 'paragraf', parcalar: [{ metin: 'İnceleme gerekli', kalin: true, italik: true }] },
      { tur: 'paragraf', parcalar: [{ metin: 'Sonuç', alti_cizili: true }] },
      { tur: 'numara', parcalar: [{ metin: 'Bir' }] },
      { tur: 'madde', parcalar: [{ metin: 'Alt A' }] },
      { tur: 'madde', parcalar: [{ metin: 'Alt B' }] },
      { tur: 'numara', parcalar: [{ metin: 'İki' }] }
    ]);
  });
});

test('yapıştırma ön biçimli satır sonlarını ve alt listeden sonraki metnin sırasını korur', async () => {
  await withSectionEditor([], (editor, window) => {
    editor.pasteHTML('<pre><strong>İlk satır<br>İkinci satır</strong></pre>'
      + '<ol><li><p><em>Hazırlık</em></p><ul><li>Kontrol</li></ul><p><u>Onay</u></p></li><li>Teslim</li></ol>',
    new window.Event('paste'));
    assert.deepEqual(blocksFromDoc(editor.state.doc), [
      { tur: 'paragraf', parcalar: [{ metin: 'İlk satır', kalin: true }] },
      { tur: 'paragraf', parcalar: [{ metin: 'İkinci satır', kalin: true }] },
      { tur: 'numara', parcalar: [{ metin: 'Hazırlık', italik: true }] },
      { tur: 'madde', parcalar: [{ metin: 'Kontrol' }] },
      { tur: 'numara', parcalar: [{ metin: 'Onay', alti_cizili: true }] },
      { tur: 'numara', parcalar: [{ metin: 'Teslim' }] }
    ]);
  });
});

test('listeye yapıştırılan çok sayıda biçimli parça tek parça olarak taşınır ve sınırı aşarsa reddedilir', async (t) => {
  let rejected = 0;
  await withSectionEditor([], (editor, window) => {
    const replace = window.Element.prototype.replaceWith;
    t.mock.method(window.Element.prototype, 'replaceWith', function (...nodes) {
      assert.ok(nodes.length < 64, 'düğüm sayısı çağrı argümanlarının sayısını büyütmemeli');
      return Reflect.apply(replace, this, nodes);
    });
    const html = '<ol><li><p>' + '<strong>Sentetik görev açıklaması.</strong>'.repeat(220) + '</p></li></ol>';
    editor.pasteHTML(html, new window.Event('paste'));
    assert.equal(editor.state.doc.textContent, '');
    assert.equal(rejected, 1);
  }, { onPasteLimit: () => { rejected += 1; } });
});

test('ham metin sınırı aşıldığında yapıştırma mevcut seçimi korur ve bir kez bildirim verir', async () => {
  let rejected = 0;
  await withSectionEditor([{ tur: 'paragraf', parcalar: [{ metin: 'Korunan metin' }] }], (editor, window) => {
    editor.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 1, 8)));
    editor.pasteText('a'.repeat(2 * RICH_TEXT_LIMITS.maxDocumentChars + 1), new window.Event('paste'));
    assert.equal(editor.state.doc.textContent, 'Korunan metin');
    assert.equal(editor.state.selection.from, 1);
    assert.equal(editor.state.selection.to, 8);
    assert.equal(rejected, 1);
  }, { onPasteLimit: () => { rejected += 1; } });
});

test('tekli ve toplu değiştirmeyi izleyen bitişik yazım ayrı bir geri alma adımıdır', async () => {
  for (const replaceEverywhere of [false, true]) {
    await withSectionEditor([{ tur: 'paragraf', parcalar: [{ metin: 'görev' }] }], (editor) => {
      if (replaceEverywhere) assert.equal(replaceAll(editor, 'görev', 'iş'), 1);
      else assert.equal(replaceMatch(editor, findMatches(editor.state.doc, 'görev')[0], 'iş'), true);
      editor.dispatch(editor.state.tr.insertText('!', 3));
      assert.equal(editor.state.doc.textContent, 'iş!');
      assert.equal(editorCommands.undo(editor.state, editor.dispatch), true);
      assert.equal(editor.state.doc.textContent, 'iş');
      assert.equal(editorCommands.undo(editor.state, editor.dispatch), true);
      assert.equal(editor.state.doc.textContent, 'görev');
    });
  }
});

test('İddia alıntısı yalnız birebir ve tek konumda bulunur; sayısal, birim ve boşluk eşdeğerliği yorumlanmaz', async () => {
  const { claimPhraseRange, findTextMatches } = await import('../src/features/ai/reports/executive/studioTextSearch.js');
  assert.equal(claimPhraseRange('ababa', 'aba'), null, 'örtüşen tekrar belirsizdir');
  assert.deepEqual(claimPhraseRange('Önce: bütçe onaylandı.', 'BÜTÇE ONAYLANDI'), { from: 6, to: 21 });
  assert.deepEqual(claimPhraseRange('Sonuç: ΑΣΒ.', 'ασβ'), { from: 7, to: 10 });
  assert.deepEqual(claimPhraseRange('Toplam 200 kayıt.', '200 kayıt'), { from: 7, to: 16 });
  for (const [metin, alinti] of [
    ['Önce: bütçe   onaylandı.', 'bütçe onaylandı'],
    ['Tutar 2,50 TL olarak kaydedildi.', '2,5 TL'],
    ['Bütçe 1.200,00 ₺ oldu.', '1.200,00 TL'],
    ['Alan 100 m^2 oldu.', '100 m²'],
    ['Bakım için ½ saat ayrıldı.', '1/2 saat'],
    ['Tarih 8.1.2026 oldu.', '08.01.2026']
  ]) {
    assert.equal(claimPhraseRange(metin, alinti), null, `${alinti} → ${metin}`);
  }
  assert.deepEqual(findTextMatches('Tutar 2,50 TL olarak kaydedildi.', '2,5 TL'), []);
});


test('numaralı listeleri ayıran paragraf sınırları tek kanonik geçişte hesaplanır', () => {
  const item = (metin) => ({ tur: 'numara', parcalar: [{ metin }] });
  const doc = docFromBlocks([item('A'), { tur: 'paragraf', parcalar: [] }, item('B')]);
  assert.deepEqual(editorBoundaries(doc).map(({ count }) => count), [0, 1, 2, 3]);
  assert.equal(editorBoundaries(doc), editorBoundaries(doc));
});

test('silme ve bölüm önerisi geri alındığında ayrı bileşen konumları da geri gelir', async () => {
  const paragraph = (metin) => ({ tur: 'paragraf', parcalar: [{ metin }] });
  const slots = { initial: () => [{ kimlik: 'a', konum: 1 }, { kimlik: 'b', konum: 2 }], host: () => document.createElement('div') };
  for (const whole of [false, true]) await withSectionEditor(['A', 'B', 'C'].map(paragraph), (editor) => {
    const positions = () => componentSlotPlacements(editor).map((item) => item.konum);
    const tr = editor.state.tr;
    if (whole) tr.replaceWith(0, tr.doc.content.size, docFromBlocks(['D', 'E'].map(paragraph)).content).setMeta(COMPONENT_SLOTS_TO_END, true);
    else tr.delete(2, 7);
    editor.dispatch(tr);
    assert.deepEqual(positions(), whole ? [2, 2] : [1, 1]);
    assert.ok(editorCommands.undo(editor.state, editor.dispatch));
    assert.deepEqual(positions(), [1, 2]);
    assert.ok(editorCommands.redo(editor.state, editor.dispatch));
    assert.deepEqual(positions(), whole ? [2, 2] : [1, 1]);
    setComponentSlots(editor, [{ kimlik: 'a', konum: 0 }, { kimlik: 'b', konum: whole ? 2 : 1 }]);
    assert.ok(editorCommands.undo(editor.state, editor.dispatch));
    assert.deepEqual(positions(), [0, 2]);
  }, { componentSlots: slots });
});

test('biçim temizleme, dönüşüm ve geri alma aynı anlatı sınırlarını korur', async () => {
  const blocks = ['A', 'B', 'C'].map((metin, i) => ({ tur: i ? 'paragraf' : 'alt_baslik', parcalar: [{ metin }] }));
  const initial = () => [{ kimlik: 'a', konum: 1 }, { kimlik: 'b', konum: 2 }];
  await withSectionEditor(blocks, (view) => {
    const positions = () => componentSlotPlacements(view).map(({ konum }) => konum);
    view.dispatch(view.state.tr.setSelection(new AllSelection(view.state.doc)));
    clearFormattingCommand(view.state, view.dispatch);
    assert.deepEqual(positions(), [1, 2]);
    view.dispatch(view.state.tr.delete(2, 7));
    assert.deepEqual(positions(), [1, 1]);
    setComponentSlots(view, [{ kimlik: 'c', konum: 1 }, initial()[0]], { from: 'b', to: 'c' });
    editorCommands.undo(view.state, view.dispatch);
    assert.deepEqual(componentSlotPlacements(view), [{ kimlik: 'a', konum: 1 }, { kimlik: 'c', konum: 2 }]);
    editorCommands.redo(view.state, view.dispatch);
    assert.deepEqual(componentSlotPlacements(view), [{ kimlik: 'c', konum: 1 }, { kimlik: 'a', konum: 1 }]);
  }, { componentSlots: { initial, host: () => document.createElement('div') } });
});

test('liste birleşmesini geri alma ve yineleme iki bağımsız sınırı korur', async () => {
  const blocks = ['A', '', 'B'].map((metin) => ({ tur: metin ? 'numara' : 'paragraf', parcalar: metin ? [{ metin }] : [] }));
  const initial = () => [{ kimlik: 'a', konum: 1 }, { kimlik: 'b', konum: 2 }];
  await withSectionEditor(blocks, (view) => {
    const positions = () => componentSlotPlacements(view).map(({ konum }) => konum);
    const start = view.state.doc.firstChild.nodeSize;
    view.dispatch(view.state.tr.delete(start, start + 2));
    assert.deepEqual(positions(), [2, 2]);
    editorCommands.undo(view.state, view.dispatch);
    assert.deepEqual(positions(), [1, 2]);
    editorCommands.redo(view.state, view.dispatch);
    assert.deepEqual(positions(), [2, 2]);
  }, { componentSlots: { initial, host: () => document.createElement('div') } });
});

test('değiştirme, tümünü değiştirme ve tam yapıştırma ön denetimleri eşlenmiş başlığı görür', async () => {
  const blocks = ['A', 'B', 'C'].map((metin) => ({ tur: 'paragraf', parcalar: [{ metin }] }));
  const initial = () => [{ kimlik: 'riskler:alt_baslik.1', konum: 2 }];
  const check = (doc, positions) => positions[0].konum < blocksFromDoc(doc).length;
  await withSectionEditor(blocks, (view) => {
    assert.ok(replaceMatch(view, findMatches(view.state.doc, 'B')[0], '', check));
    const headingAt = (konum) => assert.deepEqual(componentSlotPlacements(view), [{ kimlik: 'riskler:alt_baslik.1', konum }]);
    headingAt(1);
    editorCommands.undo(view.state, view.dispatch);
    assert.equal(replaceAll(view, 'B', '', check), 1);
    headingAt(1);
    editorCommands.undo(view.state, view.dispatch);
    view.dispatch(view.state.tr.setSelection(new AllSelection(view.state.doc)));
    view.pasteHTML('<p>Yapıştırılan metin</p>', new window.Event('paste'));
    assert.equal(view.state.doc.textContent, 'Yapıştırılan metin');
    headingAt(0);
  }, { canPaste: check, componentSlots: { initial, host: () => document.createElement('div') } });
});

const narrativeBlocks = (...texts) => texts.map((metin) => ({ tur: 'paragraf', parcalar: metin ? [{ metin }] : [] }));
const slot = (konum, kimlik = 'a') => ({ kimlik, konum });
const withSlots = (...entries) => ({ componentSlots: {
  initial: () => entries, host: (id) => Object.assign(document.createElement('div'), { id })
} });

test('aynı konuma dönen elle taşıma ve silip geri ekleme eski geçmiş anahtarını kullanmaz', async () => {
  for (const action of ['taşı', 'geri ekle', 'koru']) await withSectionEditor(narrativeBlocks('A', 'B', 'C'), (view) => {
    view.dispatch(view.state.tr.delete(3, 6));
    assert.deepEqual(componentSlotPlacements(view), [slot(1)]);
    if (action !== 'koru') {
      setComponentSlots(view, action === 'taşı' ? [slot(2)] : []);
      setComponentSlots(view, [slot(1)]);
    }
    editorCommands.undo(view.state, view.dispatch);
    assert.deepEqual(componentSlotPlacements(view), [slot(action === 'koru' ? 2 : 1)]);
    editorCommands.redo(view.state, view.dispatch);
    assert.deepEqual(componentSlotPlacements(view), [slot(1)]);
  }, withSlots(slot(2)));
});

test('boş paragrafın canlı sınırı ilk eklemede ve ortak yuvada belge sırasını korur', async () => {
  await withSectionEditor(narrativeBlocks('A', '', 'B'), (view) => {
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 4)));
    const { konum, cursor } = cursorPlacement(view);
    setComponentSlots(view, [slot(konum)], { insert: 'a', cursor });
    view.dispatch(view.state.tr.insertText('X'));
    assert.deepEqual(componentSlotPlacements(view), [slot(2)]);
    setComponentSlots(view, [slot(1, 'b'), slot(2)]);
    view.dispatch(view.state.tr.delete(4, 5));
    setComponentSlots(view, [slot(1), slot(1, 'b')], { moved: 'a' });
    assert.deepEqual([...view.dom.querySelectorAll('div')].map((node) => node.id), ['a', 'b']);
  }, withSlots());
});

test('liste ayırıcısı silinip doldurulduğunda canlı çapa ve kanonik konum korunur', async () => {
  for (const tur of ['madde', 'numara']) for (const separator of ['paragraf', 'alt_baslik']) {
    const blocks = narrativeBlocks('A', 'X', 'B', 'C');
    blocks[0].tur = blocks[2].tur = tur;
    blocks[1].tur = separator;
    await withSectionEditor(blocks, (view) => {
      const start = view.state.doc.firstChild.nodeSize + 1;
      view.dispatch(view.state.tr.delete(start, start + 1));
      const kept = tur === 'numara' && separator === 'paragraf';
      assert.deepEqual(componentSlotPlacements(view), [slot(kept ? 1 : 2), slot(kept ? 3 : 2, 'b')]);
      view.dispatch(view.state.tr.insertText('Y', start));
      assert.deepEqual(componentSlotPlacements(view), [slot(1), slot(3, 'b')]);
      view.dispatch(view.state.tr.setSelection(new AllSelection(view.state.doc)));
      clearFormattingCommand(view.state, view.dispatch);
      assert.deepEqual(componentSlotPlacements(view), [slot(1), slot(3, 'b')]);
    }, withSlots(slot(1), slot(3, 'b')));
  }
});

test('numaralı listeyi kaldırmak ayırıcıdan sonraki metni geçmez, bölüm yenileme kanonik sonu kullanır', async () => {
  const blocks = narrativeBlocks('A', '', 'B', 'C');
  blocks[0].tur = blocks[2].tur = 'numara';
  for (const all of [true, false]) await withSectionEditor(blocks, (view) => {
    const doc = view.state.doc;
    view.dispatch(view.state.tr.setSelection(all ? new AllSelection(doc) : TextSelection.create(doc, 3)));
    clearFormattingCommand(view.state, view.dispatch);
    assert.deepEqual(componentSlotPlacements(view), [slot(2)]);
    editorCommands.undo(view.state, view.dispatch);
    assert.deepEqual(componentSlotPlacements(view), [slot(3)]);
    const next = narrativeBlocks('X', 'Y', 'Z', '');
    next[0].tur = next[1].tur = 'madde';
    view.dispatch(view.state.tr.replaceWith(0, doc.content.size, docFromBlocks(next).content).setMeta(COMPONENT_SLOTS_TO_END, true));
    assert.deepEqual(componentSlotPlacements(view), [slot(3)]);
    const id = 'riskler:alt_baslik.1';
    setComponentSlots(view, [slot(0, id)]);
    view.dispatch(view.state.tr.replaceWith(0, view.state.doc.content.size, docFromBlocks(next).content).setMeta(COMPONENT_SLOTS_TO_END, true));
    assert.deepEqual(componentSlotPlacements(view), [slot(2, id)]);
  }, withSlots(slot(3)));
});

test('bitişik liste dönüşümleri birbirinin geçmiş adımını yutmaz, normal yazı birlikte geri alınır', async () => {
  await withSectionEditor(narrativeBlocks('Bir', 'İki', 'Üç'), (view) => {
    toggleListCommand('numara')(view.state, view.dispatch);
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 10, 17)));
    toggleListCommand('madde')(view.state, view.dispatch);
    assert.equal(view.state.doc.childCount, 2);
    editorCommands.undo(view.state, view.dispatch);
    assert.equal(view.state.doc.childCount, 3);
    assert.deepEqual(componentSlotPlacements(view), [slot(2)]);
    editorCommands.undo(view.state, view.dispatch);
    assert.deepEqual(componentSlotPlacements(view), [slot(2)]);
    view.dispatch(view.state.tr.insertText('x', 1));
    view.dispatch(view.state.tr.insertText('y', 2));
    editorCommands.undo(view.state, view.dispatch);
    assert.equal(view.state.doc.textContent, 'BirİkiÜç');
  }, withSlots(slot(2)));
});

test('birleşen listede imleç ve korunan başlık yeni bileşeni liste içine zorlamaz', async () => {
  const blocks = narrativeBlocks('A', 'X', 'B');
  blocks[0].tur = blocks[2].tur = 'madde';
  const heading = slot(1, 'riskler:alt_baslik.1');
  await withSectionEditor(blocks, (view) => {
    const at = view.state.doc.firstChild.nodeSize + 1;
    view.dispatch(view.state.tr.delete(at, at + 1));
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, at)));
    assert.equal(cursorPlacement(view).konum, 2);
    const layout = [{ ...heading, konum: 0 }, slot(0)];
    setComponentSlots(view, layout, { insert: 'a' });
    assert.deepEqual(componentSlotPlacements(view), layout);
  }, withSlots(heading));
});

test('geçici yazı silindiğinde imleçte boş paragrafın doğru tarafı korunur', async () => {
  await withSectionEditor(narrativeBlocks('A', '', 'B'), (view) => {
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 4)));
    const { cursor } = cursorPlacement(view);
    view.dispatch(view.state.tr.insertText('X'));
    view.dispatch(view.state.tr.delete(4, 5));
    setComponentSlots(view, [slot(1)], { insert: 'a', cursor });
    view.dispatch(view.state.tr.insertText('Y', 4));
    assert.deepEqual(componentSlotPlacements(view), [slot(2)]);
  }, withSlots());
});

test('paragraflar tek tek listeye çevrilince başlık birleşen listenin önünde kalır', async () => {
  const id = 'riskler:alt_baslik.1';
  await withSectionEditor(narrativeBlocks('A', 'B'), (view) => {
    for (const pos of [1, 8]) {
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)));
      toggleListCommand('madde')(view.state, view.dispatch);
    }
    assert.deepEqual(componentSlotPlacements(view), [slot(0, id)]);
    editorCommands.undo(view.state, view.dispatch);
    assert.deepEqual(componentSlotPlacements(view), [slot(1, id)]);
    editorCommands.redo(view.state, view.dispatch);
    assert.deepEqual(componentSlotPlacements(view), [slot(0, id)]);
  }, withSlots(slot(1, id)));
});

test('ilk yazıyı geri almak notu ters adıma bağlar, boşaltmadan hemen sonraki yazım ayrı kalır', async () => {
  let entries = [];
  const options = withSlots();
  options.componentSlots.explicit = () => entries;
  await withSectionEditor(narrativeBlocks(''), (view) => {
    view.dispatch(view.state.tr.insertText('X', 1));
    entries = [{ ...slot(1, 'riskler:vurgu_kutusu.1'), kaynak: { tur: 'yonetici', metin: 'Karar' } }];
    setComponentSlots(view, entries);
    const note = entries[0];
    const clear = () => { entries = []; setComponentSlots(view, entries); };
    editorCommands.undo(view.state, view.dispatch);
    assert.equal(view.state.doc.textContent, '');
    clear();
    assert.equal(pendingNoteCount(view), 1);
    editorCommands.redo(view.state, view.dispatch);
    assert.equal(pendingNoteCount(view), 0);
    assert.deepEqual(componentSlotPlacements(view), [note]);
    entries = [note];
    view.dispatch(view.state.tr.delete(1, 2));
    clear();
    view.dispatch(view.state.tr.insertText('Y', 1));
    editorCommands.undo(view.state, view.dispatch);
    assert.equal(view.state.doc.textContent, '');
    assert.deepEqual(componentSlotPlacements(view), []);
    editorCommands.undo(view.state, view.dispatch);
    assert.equal(view.state.doc.textContent, 'X');
    assert.equal(pendingNoteCount(view), 0);
    assert.deepEqual(componentSlotPlacements(view), [note]);
  }, options);
});

test('geri gelen yönetici notu yeni rapor kimliğiyle önceki metin geçmişini izler', async () => {
  const old = 'riskler:vurgu_kutusu.1';
  const fresh = 'riskler:vurgu_kutusu.2';
  const options = withSlots(slot(2, old));
  let entries = [{ ...slot(2, old), kaynak: { tur: 'yonetici', metin: 'Karar' } }];
  options.componentSlots.explicit = () => entries;
  await withSectionEditor(narrativeBlocks('A', 'B', 'C'), (view) => {
    view.dispatch(view.state.tr.delete(3, 6));
    entries = [{ ...entries[0], konum: 1 }];
    view.dispatch(view.state.tr.delete(0, view.state.doc.content.size));
    entries = [];
    setComponentSlots(view, []);
    editorCommands.undo(view.state, view.dispatch);
    assert.equal(componentSlotPlacements(view)[0].kaynak.metin, 'Karar');
    setComponentSlots(view, [slot(1, fresh)], { renamed: new Map([[fresh, old]]) });
    editorCommands.undo(view.state, view.dispatch);
    assert.deepEqual(componentSlotPlacements(view), [slot(2, fresh)]);
  }, options);
});

test('bölüm önerisi birleşen listede görünür sırayı korur, başlık ve not sona birlikte geçer', async () => {
  const heading = 'riskler:alt_baslik.1';
  const blocks = narrativeBlocks('A', 'X', 'B');
  blocks[0].tur = blocks[2].tur = 'madde';
  await withSectionEditor(blocks, (view) => {
    const start = view.state.doc.firstChild.nodeSize + 1;
    view.dispatch(view.state.tr.delete(start, start + 1));
    assert.deepEqual(componentSlotPlacements(view), [slot(0, heading), slot(2)]);
    view.dispatch(view.state.tr.replaceWith(0, view.state.doc.content.size, docFromBlocks(narrativeBlocks('Yeni')).content).setMeta(COMPONENT_SLOTS_TO_END, true));
    assert.deepEqual(componentSlotPlacements(view), [slot(1, heading), slot(1)]);
    editorCommands.undo(view.state, view.dispatch);
    assert.deepEqual(componentSlotPlacements(view), [slot(0, heading), slot(2)]);
    editorCommands.redo(view.state, view.dispatch);
    assert.deepEqual(componentSlotPlacements(view), [slot(1, heading), slot(1)]);
  }, withSlots(slot(1), slot(2, heading)));
});

test('boş paragrafın iki yanındaki notlar yazım sonrasında imleç sırasını izler', async () => {
  const { insertLayoutEntry } = await import('../src/domain/ai/report/reportCompositionEditing.js');
  await withSectionEditor(narrativeBlocks('A', '', 'B'), (view) => {
    const at = (pos) => {
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)));
      return livePlacement(view, cursorPlacement(view).cursor);
    };
    setComponentSlots(view, [slot(1)], { insert: 'a', cursor: at(4) });
    const cursor = at(2);
    const layout = insertLayoutEntry([slot(1)], slot(1, 'b'), blocksFromDoc(view.state.doc), 1, cursor);
    assert.deepEqual(layout, [slot(1, 'b'), slot(1)]);
    setComponentSlots(view, layout, { insert: 'b', cursor });
    view.dispatch(view.state.tr.insertText('X', 4));
    assert.deepEqual(componentSlotPlacements(view), [slot(1, 'b'), slot(2)]);
    assert.equal(livePlacement(view, cursor), null);
  }, withSlots());
});

test('tam ve kısmi liste biçimi seçilmeyen metni ve aradaki bileşenin sırasını korur', async () => {
  for (const partial of [false, true]) {
    const blocks = narrativeBlocks('A', 'B', 'C', 'D');
    if (partial) blocks[0].tur = blocks[1].tur = 'madde';
    const before = partial ? 2 : 1;
    await withSectionEditor(blocks, (view) => {
      const positions = () => componentSlotPlacements(view).map((item) => item.konum);
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, partial ? 8 : 1, partial ? 14 : 5)));
      toggleListCommand('numara')(view.state, view.dispatch);
      assert.equal(view.state.doc.textContent, 'ABCD');
      assert.deepEqual(positions(), [0, before + 1]);
      editorCommands.undo(view.state, view.dispatch);
      assert.deepEqual(positions(), [0, before]);
      editorCommands.redo(view.state, view.dispatch);
      assert.deepEqual(positions(), [0, before + 1]);
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, partial ? 10 : 3)));
      toggleListCommand('numara')(view.state, view.dispatch);
      assert.deepEqual(positions(), [0, before + 1]);
    }, withSlots(slot(0, 'ilk'), slot(before, 'tablo')));
  }
});

test('boş paragrafı aşan kart diğer komşuların canlı sınırını değiştirmez', async () => {
  for (const moved of ['a', 'b']) await withSectionEditor(narrativeBlocks('A', 'X', 'B'), (view) => {
    view.dispatch(view.state.tr.delete(4, 5));
    setComponentSlots(view, [slot(1, 'ilk'), slot(1, 'b'), slot(1, 'a'), slot(1, 'son')], { moved });
    view.dispatch(view.state.tr.insertText('Y', 4));
    const at = moved === 'a' ? 2 : 1;
    assert.deepEqual(componentSlotPlacements(view), [slot(1, 'ilk'), slot(at, 'b'), slot(at, 'a'), slot(2, 'son')]);
  }, withSlots(slot(1, 'ilk'), slot(1, 'a'), slot(2, 'b'), slot(2, 'son')));
});

test('reddedilen değiştirme ve yapıştırma aday metni ve başlığı denetler, düzeni korur', async () => {
  const heading = slot(2, 'riskler:alt_baslik.1');
  const seen = [];
  const reject = (doc, placements) => { seen.push([doc.textContent, placements[0].konum]); return false; };
  await withSectionEditor(narrativeBlocks('A', 'B', 'C'), (view) => {
    const initial = view.state.doc;
    const unchanged = () => {
      assert.equal(view.state.doc, initial);
      assert.deepEqual(componentSlotPlacements(view), [heading]);
    };
    assert.equal(replaceMatch(view, findMatches(initial, 'B')[0], '', reject), false);
    unchanged();
    assert.equal(replaceAll(view, 'B', '', reject), -1);
    unchanged();
    view.dispatch(view.state.tr.setSelection(new AllSelection(initial)));
    view.pasteHTML('<p>Yeni</p>', new window.Event('paste'));
    unchanged();
    assert.deepEqual(seen, [['AC', 1], ['AC', 1], ['Yeni', 0]]);
  }, { ...withSlots(heading), canPaste: reject });
});

test('bırakma çizgisi başlık için tablonun önünü, not için boş satırın altını gösterir', async () => {
  for (const heading of [true, false]) {
    const id = heading ? 'riskler:alt_baslik.1' : 'riskler:vurgu_kutusu.1';
    const entries = heading ? [slot(0, id), slot(1, 'tablo')] : [slot(0, id)];
    const options = withSlots(...entries);
    let dropped;
    options.componentSlots.onDrop = (kimlik, konum, cursor) => { dropped = { kimlik, konum, cursor }; };
    await withSectionEditor(heading ? narrativeBlocks('A') : narrativeBlocks('A', '', 'B'), (view, win) => {
      const workspace = view.dom.parentElement;
      workspace.className = 'ers-workspace';
      const card = document.getElementById(id);
      card.className = 'ers-lc is-dragging';
      card.dataset.ersYer = id;
      const start = heading ? 0 : 3;
      view.posAtCoords = () => ({ inside: start, pos: start + 1 });
      const paragraph = view.nodeDOM(start);
      paragraph.getBoundingClientRect = () => ({ top: 0, height: 20 });
      const fire = (type) => paragraph.dispatchEvent(Object.assign(new win.MouseEvent(type, { clientY: 16, bubbles: true, cancelable: true }),
        { dataTransfer: { types: [COMPONENT_DRAG_TYPE], getData: () => id } }));
      globalThis.Element = win.Element;
      try {
        fire('dragover');
        const line = view.dom.querySelector('.ers-slot-drop');
        assert.equal(line.previousElementSibling, paragraph);
        if (heading) assert.equal(line.nextElementSibling.id, 'tablo');
        fire('drop');
      } finally { delete globalThis.Element; }
      assert.equal(dropped.kimlik, id);
      assert.equal(dropped.konum, 1);
      assert.equal(dropped.cursor.pos, heading ? 3 : 5);
      setComponentSlots(view, [slot(1, id), ...entries.slice(1)], { moved: id, cursor: dropped.cursor });
      if (!heading) view.dispatch(view.state.tr.insertText('Y', 4));
      assert.deepEqual(componentSlotPlacements(view), [slot(heading ? 1 : 2, id), ...entries.slice(1)]);
    }, options);
  }
});

test('blok seçiminde metnine dokunulmayan komşu ve kanonik listenin yarısı dönüştürülmez', () => {
  const make = (tur, metin) => ({ tur, parcalar: [{ metin }] });
  const range = (doc, from, to) => blockRangeInEditor({ state: { doc, selection: TextSelection.create(doc, from, to) } });
  const doc = docFromBlocks(['Bir', 'İki', 'Üç'].map((text) => make('paragraf', text)));
  const selected = range(doc, 4, 11);
  assert.deepEqual([selected.ilk, selected.son, selected.from, selected.to], [1, 1, 5, 10]);
  assert.equal(range(doc, 4, 6), null);
  const spaces = docFromBlocks(narrativeBlocks('Bir ', ' İki'));
  assert.equal(range(spaces, 4, 8), null);
  assert.equal(range(spaces, 4, 4).ilk, 0);
  assert.equal(range(spaces, 4, 9).ilk, 1);
  assert.equal(range(spaces, 3, 8).son, 0);
  const split = docFromBlocks([make('madde', 'A'), make('paragraf', ''), make('madde', 'B')]);
  assert.equal(range(split, 3, 4).eksikListe, true);
  assert.equal(range(split, 3, split.content.size - 3).bloklar.length, 2);
});

test('listeye dönüşen paragrafın alt başlığı ve bileşenleri geri almada kimlik ve sıralarını korur', async () => {
  const { layoutAfterBlockRangeReplace } = await import('../src/domain/ai/report/reportCompositionEditing.js');
  const item = (metin) => ({ tur: 'madde', parcalar: [{ metin }] });
  const blocks = [...narrativeBlocks('A', 'B'), item('C')];
  const entries = [slot(1, 'riskler:alt_baslik.1'), slot(2, 'riskler:tablo.1')];
  await withSectionEditor(blocks, (view) => {
    const replacement = [item('B1'), item('B2')];
    const layout = layoutAfterBlockRangeReplace(entries, { ilk: 1, son: 1 }, replacement.length, [blocks[0], ...replacement, blocks[2]]);
    view.dispatch(view.state.tr.replaceWith(3, 6, docFromBlocks(replacement).content).setMeta('ersBlokYerlesimi', layout));
    assert.deepEqual(componentSlotPlacements(view), [slot(1, entries[0].kimlik), slot(4, entries[1].kimlik)]);
    assert.ok(editorCommands.undo(view.state, view.dispatch));
    assert.deepEqual(componentSlotPlacements(view), entries);
    assert.ok(editorCommands.redo(view.state, view.dispatch));
    assert.deepEqual(componentSlotPlacements(view), layout);
  }, withSlots(...entries));
});

test('boş numara ayırıcısında imleç hedef oluşturmaz ve tüm bölüm dönüşümü başlığı listenin önüne koyar', async () => {
  const numbered = (metin) => ({ tur: 'numara', parcalar: [{ metin }] });
  const doc = docFromBlocks([numbered('A'), ...narrativeBlocks(''), numbered('B')]);
  assert.equal(blockRangeInEditor({ state: { doc, selection: TextSelection.create(doc, doc.firstChild.nodeSize + 1) } }), null);
  const id = 'riskler:alt_baslik.1';
  await withSectionEditor(narrativeBlocks('A', 'B'), (view) => {
    const list = docFromBlocks([numbered('A'), numbered('B')]);
    view.dispatch(view.state.tr.replaceWith(0, view.state.doc.content.size, list.content).setMeta(COMPONENT_SLOTS_TO_END, true));
    assert.deepEqual(componentSlotPlacements(view), [slot(0, id)]);
    assert.ok(editorCommands.undo(view.state, view.dispatch));
    assert.deepEqual(componentSlotPlacements(view), [slot(1, id)]);
  }, withSlots(slot(1, id)));
});

test('aralık dışındaki iki boş paragraf arasındaki bileşen canlı konumunu korur', async () => {
  await withSectionEditor(narrativeBlocks('A', '', '', 'B'), (view) => {
    setComponentSlots(view, [slot(1)], { moved: 'a', cursor: { pos: 5, doc: view.state.doc } });
    view.dispatch(view.state.tr.replaceWith(7, 10, docFromBlocks(narrativeBlocks('Yeni')).content).setMeta('ersBlokYerlesimi', [slot(1)]));
    view.dispatch(view.state.tr.insertText('Y', 4));
    assert.deepEqual(componentSlotPlacements(view), [slot(2)]);
  }, withSlots(slot(1)));
});

test('boş satırın iki canlı sınırında aynı konuma gelen çapa sırası geri alma ve yinelemede korunur', async () => {
  const entries = [slot(1, 'riskler:tablo.1'), slot(2, 'riskler:vurgu_kutusu.1')];
  const item = (metin) => ({ tur: 'madde', parcalar: [{ metin }] });
  const target = entries.map(({ kimlik }) => slot(1, kimlik));
  await withSectionEditor([...narrativeBlocks('A', 'B'), item('C')], (view) => {
    view.dispatch(view.state.tr.split(2));
    view.dispatch(view.state.tr.replaceWith(5, 8, docFromBlocks([item('Bir'), item('İki')]).content).setMeta('ersBlokYerlesimi', target));
    assert.deepEqual(componentSlotPlacements(view), target);
    assert.ok(editorCommands.undo(view.state, view.dispatch));
    assert.deepEqual(componentSlotPlacements(view), entries);
    assert.ok(editorCommands.redo(view.state, view.dispatch));
    assert.deepEqual(componentSlotPlacements(view), target);
  }, withSlots(...entries));
});

test('listeyi düzyazıya dönüştürürken başlık ve tablo görünür sırayla eşlenir', async () => {
  const heading = 'riskler:alt_baslik.1';
  const table = 'riskler:tablo.1';
  await withSectionEditor(narrativeBlocks('A', 'B', 'C'), (view) => {
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 1, 8)));
    toggleListCommand('madde')(view.state, view.dispatch);
    const list = [slot(0, heading), slot(3, table)];
    assert.deepEqual(componentSlotPlacements(view), list);
    const target = [slot(0, heading), slot(2, table)];
    view.dispatch(view.state.tr.replaceWith(0, view.state.doc.content.size, docFromBlocks(narrativeBlocks('X', 'Y')).content).setMeta('ersBlokYerlesimi', target));
    assert.deepEqual(componentSlotPlacements(view), target);
    editorCommands.undo(view.state, view.dispatch);
    assert.deepEqual(componentSlotPlacements(view), list);
    editorCommands.redo(view.state, view.dispatch);
    assert.deepEqual(componentSlotPlacements(view), target);
  }, withSlots(slot(1, table), slot(1, heading)));
});
