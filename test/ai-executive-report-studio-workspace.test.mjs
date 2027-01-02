import assert from 'node:assert/strict';
import test from 'node:test';
import React, { act } from 'react';
import { findElement, mountComponent } from './helpers/clientComponentHarness.mjs';
import { button, click, enter, key, mountDom } from './helpers/clientDomHarness.mjs';

const { default: LazyPanel } = await import('../src/components/LazyPanel.jsx');
const { default: StudioWorkspace } = await import('../src/features/ai/reports/executive/StudioWorkspace.jsx');
const { ProjectTable } = await import('../src/features/ai/reports/executive/StudioVisuals.jsx');
const { RICH_TEXT_SCHEMA, richTextNarrativeKey, richTextSectionKey } = await import('../src/domain/ai/report/reportRichText.js');
const SOURCE_OPTIONS = { durum: 'acik', sinirlar: { ekBilgi: 8000, belge: 5, dosyaBoyutu: 10485760, toplamBoyut: 31457280, omurDakika: 60 } };
const SOURCE_SESSION = 'AbCdEfGhIjKlMnOpQrStUvWx';

function sourceSession(documents, overrides = {}) {
  const pair = (kullanilan, sinir) => ({ kullanilan, sinir });
  return {
    oturum: SOURCE_SESSION, kalanMs: 30000, isleniyor: false,
    belgeler: documents.map((kimlik) => ({ kimlik, ad: 'durum.pdf', dosyaTuru: 'pdf', boyut: 1024, karakter: 8, uyarilar: [] })),
    butce: { belge: pair(documents.length, 5), boyut: pair(documents.length * 1024, 31457280), karakter: pair(8, 100000),
      pdfSayfa: pair(0, 100), calismaSayfasi: pair(0, 10), hucre: pair(0, 10000) },
    ...overrides
  };
}

function selectSourceFiles(host, ...names) {
  const input = host.querySelector('input[type="file"]');
  Object.defineProperty(input, 'files', { configurable: true, value: names.map((name) => new window.File(['PDF'], name)) });
  act(() => input.dispatchEvent(new Event('change', { bubbles: true })));
}

test('Stüdyo parçası yüklenemezse çevre gezinme çalışır ve yeniden deneme parçayı tekrar ister', async (t) => {
  const first = Promise.withResolvers();
  const second = Promise.withResolvers();
  let attempts = 0;
  const load = () => (++attempts === 1 ? first.promise : second.promise);
  const fallback = React.createElement('p', { role: 'status' }, 'Stüdyo yükleniyor…');
  function Fixture() {
    const [label, setLabel] = React.useState('Performans');
    return React.createElement(React.Fragment, null,
      React.createElement('button', { onClick: () => setLabel('Görev Hareketleri') }, label),
      React.createElement(LazyPanel, { load, fallback, errorTitle: 'Stüdyo yüklenemedi' })
    );
  }
  // React geliştirme paketi, sınırda yakalanan beklenen yükleme hatasını da kaydeder.
  t.mock.method(console, 'error', () => {});
  const view = mountDom(Fixture);
  try {
    assert.equal(attempts, 1);
    assert.equal(view.host.querySelector('[role="status"]').textContent, 'Stüdyo yükleniyor…');
    await act(async () => first.reject(new Error('Stüdyo parçası alınamadı')));
    assert.match(view.host.querySelector('[role="alert"]').textContent, /Stüdyo yüklenemedi/u);
    click(button('Performans', view.host));
    assert.ok(button('Görev Hareketleri', view.host));
    click(button('Yeniden dene', view.host));
    assert.equal(attempts, 2);
    await act(async () => second.resolve({ default: () => React.createElement('p', null, 'Yönetici Raporu hazır') }));
    assert.match(view.host.textContent, /Yönetici Raporu hazır/u);
    assert.equal(view.host.querySelector('[role="alert"]'), null);
    assert.ok(button('Görev Hareketleri', view.host));
  } finally { view.unmount(); }
});

test('Bir kez inen parça yeniden açılınca yer tutucu göstermeden çizilir', async () => {
  let attempts = 0;
  const load = async () => { attempts += 1; return { default: ({ name }) => React.createElement('p', null, `${name} hazır`) }; };
  const fallback = React.createElement('p', { role: 'status' }, 'Yükleniyor…');
  function Fixture() {
    const [open, setOpen] = React.useState(true);
    return React.createElement(React.Fragment, null,
      React.createElement('button', { onClick: () => setOpen(!open) }, 'Aç'),
      open && React.createElement(LazyPanel, { load, fallback, errorTitle: 'Yüklenemedi', panelProps: { name: 'Rehber' } })
    );
  }
  const view = mountDom(Fixture);
  try {
    assert.match(view.host.textContent, /Yükleniyor…/u);
    await act(async () => {});
    assert.match(view.host.textContent, /Rehber hazır/u);
    click(button('Aç', view.host));
    assert.doesNotMatch(view.host.textContent, /Rehber hazır/u);
    click(button('Aç', view.host));
    assert.match(view.host.textContent, /Rehber hazır/u);
    assert.equal(attempts, 1);
  } finally { view.unmount(); }
});

test('Stüdyo araması seçimin durumunu, düzenlenen bölümü ve geri alma geçmişini doğru tutar', async () => {
  const originalGetClientRects = window.Range.prototype.getClientRects;
  const originalGetBoundingClientRect = window.Range.prototype.getBoundingClientRect;
  window.Range.prototype.getClientRects = () => [];
  window.Range.prototype.getBoundingClientRect = () => ({ left: 0, right: 0, top: 0, bottom: 0 });
  const section = (kimlik, metin) => ({ kimlik, bloklar: [{ tur: 'paragraf', parcalar: [{ metin }] }] });
  const initialDoc = { sema: RICH_TEXT_SCHEMA, bolumler: [section('faaliyetler', 'Alfa'), section('riskler', 'Beta Beta')] };
  const draft = {
    rapor: {}, sunum: { kartlar: [], kaynakNotu: '' }, iddialar: [], kanitlar: [],
    tasinabilirBolumler: ['faaliyetler', 'riskler'],
    kompozisyon: { rapor: { donem: { baslangic: '2026-11-02', bitis: '2026-11-08' } },
      bolumler: [{ kimlik: 'riskler', bloklar: [{ kimlik: 'riskler:tablo.1', tur: 'tablo', icerik: 'bilesen', kaynaklar: ['E1'],
        veri: { baslik: 'Durum', sutunlar: [{ tur: 'metin', kimlik: 'not', baslik: 'Not' }],
          satirlar: [{ hucreler: [{ tur: 'metin', metin: 'Beklemede' }], kanitlar: ['E1'] }] } }] }] },
    bolumler: initialDoc.bolumler.map(({ kimlik }) => ({ kimlik, baslik: kimlik, kanitlar: [], aciklamalar: [] }))
  };
  const announcements = [];
  function Fixture({ documentEpoch, outlineOverlay = false }) {
    const [doc, onDocChange] = React.useState(initialDoc);
    return React.createElement(StudioWorkspace, { draft, doc, documentEpoch, outlineOverlay, onDocChange, announce: (text) => announcements.push(text) });
  }
  let view;
  const control = (label) => button(label, view.host);
  const frame = () => act(async () => { await new Promise(requestAnimationFrame); });
  const editor = (id) => view.host.querySelector(`#ers-editor-${id}`);
  const count = () => view.host.querySelector('.ers-find-count').textContent;
  try {
    view = mountDom(Fixture, { documentEpoch: 1, outlineOverlay: true });
    const outlineItems = view.host.querySelectorAll('.ers-outline-item');
    click(control('Anahattı göster'));
    assert.equal(document.activeElement, outlineItems[0]);
    click(outlineItems[1]);
    assert.equal(document.activeElement.id, 'ers-h-riskler');
    view.render({ documentEpoch: 1 });
    click(outlineItems[0]);
    assert.equal(document.activeElement, outlineItems[0]);

    click(control('Bul ve değiştir'));
    const query = view.host.querySelector('input[type="search"]');
    const replacement = view.host.querySelector('.ers-find input[type="text"]');
    enter(query, 'a');
    assert.equal(control('Değiştir').disabled, false);
    key('ArrowDown', outlineItems[0], { altKey: true });
    assert.match(announcements.at(-1), /aşağı taşındı/u);
    assert.equal(control('Değiştir').disabled, true, 'Sıra değişince eski eşleşme kullanılmamalı.');
    key('ArrowUp', outlineItems[0], { altKey: true });
    enter(query, 'Alfa');
    enter(replacement, 'Gamma');
    click(control('Değiştir'));
    assert.equal(editor('faaliyetler').textContent, 'Gamma');
    enter(query, 'Beta');
    enter(replacement, 'Betamax');
    click(control('Değiştir'));
    assert.equal(editor('riskler').textContent, 'Betamax Beta');
    assert.equal(count(), '2/2', 'aynı metni içeren değiştirme sonraki özgün eşleşmeye ilerler');
    assert.equal(editor('riskler').querySelector('.ers-find-active').textContent, 'Beta');
    assert.equal(view.host.querySelector('[role="toolbar"]').getAttribute('aria-controls'), 'ers-editor-riskler');
    await frame();
    assert.equal(control('Geri al').disabled, false);
    const table = view.host.querySelector('.ers-rc-table');
    assert.equal(view.host.querySelector('.ers-rc-note'), null, 'rapor dönemindeki tam görünür ölçüde not yazılmaz');
    assert.doesNotMatch(view.host.querySelector('.ers-rc-origin').title, /sunucu/u);
    act(() => table.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })));
    assert.equal(control('Kalın').disabled, true);
    assert.equal(control('Geri al').disabled, true);
    click(control('Kalın'));
    act(() => table.closest('.ers-table-scroll').focus());
    assert.equal(control('Kalın').disabled, true);
    assert.equal(editor('riskler').querySelector('strong'), null);
    assert.equal(editor('riskler').textContent, 'Betamax Beta');
    act(() => editor('riskler').focus());
    assert.equal(control('Kalın').disabled, false);
    click(control('Geri al'));
    assert.equal(editor('riskler').textContent, 'Beta Beta');
    assert.equal(editor('faaliyetler').textContent, 'Gamma');

    click(outlineItems[0]);
    click(control('Tümünü değiştir'));
    assert.equal(view.host.querySelector('[role="toolbar"]').getAttribute('aria-controls'), 'ers-editor-riskler');
    assert.equal(count(), '2 eşleşme');
    assert.equal(control('Değiştir').disabled, true);
    click(control('Önceki eşleşme'));
    assert.equal(count(), '2/2');
    click(control('Sonraki eşleşme'));
    assert.equal(count(), '1/2');
    const chrome = view.host.querySelector('.ers-canvas-chrome');
    chrome.style.position = 'sticky';
    chrome.style.top = '40px';
    chrome.getBoundingClientRect = () => ({ height: 128 });
    view.host.style.overflowY = 'auto';
    view.host.getBoundingClientRect = () => ({ top: 0, height: 800 });
    let scrollOffset;
    view.host.scrollBy = ({ top }) => { scrollOffset = top; };
    view.host.querySelector('#ers-sec-riskler').getBoundingClientRect = () => ({ top: 200 });
    click(outlineItems[1]);
    assert.equal(scrollOffset, 24, 'anahat hedefi araç çubuğu ile arama çubuğunun altında kalır');
    await frame();
    assert.equal(control('Geri al').disabled, false, 'yerel içerik ve üst bileşen güncellemeleri geçmişi korur');
    view.render({ documentEpoch: 2 });
    await frame();
    assert.equal(editor('riskler').textContent, 'Betamax Betamax');
    assert.equal(control('Geri al').disabled, true, 'aynı içerikteki sunucu sürümü geçmişi temizler');
  } finally {
    view?.unmount();
    window.Range.prototype.getClientRects = originalGetClientRects;
    window.Range.prototype.getBoundingClientRect = originalGetBoundingClientRect;
  }
});

test('öne çıkan tespit belge sınırını aşamaz ve anlatı geçmişini kullanmaz', async () => {
  const { RICH_TEXT_LIMITS } = await import('../src/domain/ai/report/reportRichText.js');
  const { maxBlockChars, maxDocumentChars } = RICH_TEXT_LIMITS;
  const blockCount = Math.ceil((maxDocumentChars - 1) / maxBlockChars);
  const section = { kimlik: 'yonetici_degerlendirmesi', bloklar: Array.from({ length: blockCount }, (_, index) => ({
    tur: 'paragraf', parcalar: [{ metin: 'A'.repeat(Math.min(maxBlockChars, maxDocumentChars - 1 - index * maxBlockChars)) }]
  })) };
  const doc = { sema: RICH_TEXT_SCHEMA, bolumler: [section] };
  const draft = { rapor: {}, sunum: { kartlar: [], kaynakNotu: '' }, iddialar: [], kanitlar: [],
    bolumler: [{ kimlik: section.kimlik, baslik: 'Yönetici Değerlendirmesi', kanitlar: [], aciklamalar: [] }] };
  function Fixture() {
    const [document, onDocChange] = React.useState(doc);
    return React.createElement(StudioWorkspace, { draft, doc: document, onDocChange });
  }
  const originalResizeObserver = globalThis.ResizeObserver;
  const originalGetClientRects = window.Range.prototype.getClientRects;
  const originalGetBoundingClientRect = window.Range.prototype.getBoundingClientRect;
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  window.Range.prototype.getClientRects = () => [];
  window.Range.prototype.getBoundingClientRect = () => ({ left: 0, right: 0, top: 0, bottom: 0 });
  let view;
  try {
    view = mountDom(Fixture);
    const highlight = view.host.querySelector('#ers-highlight-input');
    const narrative = view.host.querySelector('.ProseMirror');
    const writeHighlight = (value) => act(() => {
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(highlight, value);
      highlight.dispatchEvent(new window.Event('input', { bubbles: true }));
    });
    act(() => narrative.focus());
    const frame = () => act(async () => { await new Promise(requestAnimationFrame); });
    await frame();
    assert.equal(button('Paragraf', view.host).disabled, false);
    click(button('Madde imli liste', view.host));
    await frame();
    assert.equal(button('Geri al', view.host).disabled, false, 'anlatıda geri alınabilir biçim değişikliği vardır');
    act(() => highlight.focus());
    writeHighlight('AB');
    assert.equal(highlight.value, '');
    assert.match(view.host.querySelector('[role="status"]').textContent, /Metin sınırı/u);
    writeHighlight('A');
    assert.equal(highlight.value, 'A');
    assert.equal(button('Paragraf', view.host).disabled, true);
    assert.equal(button('Geri al', view.host).disabled, true);
    act(() => narrative.focus());
    await frame();
    assert.equal(button('Geri al', view.host).disabled, false);
  } finally {
    view?.unmount();
    globalThis.ResizeObserver = originalResizeObserver;
    window.Range.prototype.getClientRects = originalGetClientRects;
    window.Range.prototype.getBoundingClientRect = originalGetBoundingClientRect;
  }
});

test('boş bloklarla birlikte eski seçim konumu kaybolursa pasaj önerisi belgeyi değiştirmez', async (t) => {
  const section = { kimlik: 'riskler', bloklar: [{ tur: 'paragraf', parcalar: [{ metin: 'Mevcut inceleme' }] }] };
  const blanks = Array.from({ length: 9 }, () => ({ tur: 'paragraf', parcalar: [] }));
  const initialDoc = { sema: RICH_TEXT_SCHEMA, bolumler: [{ ...section, bloklar: [...blanks, ...section.bloklar] }] };
  const reloadedDoc = { sema: RICH_TEXT_SCHEMA, bolumler: [section] };
  const draft = {
    kimlik: 'taslak', surum: 1, rapor: {}, model: { kalanDuzeltme: 1 }, sunum: { kartlar: [], kaynakNotu: '' },
    iddialar: [], kanitlar: [], bolumler: [{ kimlik: 'riskler', baslik: 'Riskler', kanitlar: [], aciklamalar: [] }]
  };
  const props = {
    draft, doc: initialDoc, documentEpoch: 1, flushSave: async () => draft,
    onDocChange: () => assert.fail('Eski seçimde belgeye yazılamaz'), onRefinementQuota() {}, announce() {}
  };
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    requests.push(JSON.parse(init.body));
    return Response.json({ oneri: {
      bolumAnahtari: richTextSectionKey(section), oneri: { metin: 'Güncel' }, model: { kalanDuzeltme: 0 }
    } });
  });
  let view;
  try {
    view = mountDom(StudioWorkspace, props);
    const editor = () => view.host.querySelector('#ers-editor-riskler');
    act(() => {
      editor().focus();
      const text = editor().lastElementChild.firstChild;
      document.getSelection().setBaseAndExtent(text, 0, text, 6);
      document.dispatchEvent(new Event('selectionchange'));
    });
    click(button('Bilgin ile düzenle', view.host));
    await act(async () => click(button('Öneri iste', view.host)));
    assert.equal(requests[0]?.secim, 'Mevcut');
    assert.deepEqual(requests[0]?.secimKonumu, { blok: 0, baslangic: 0 });
    view.render({ ...props, doc: reloadedDoc, documentEpoch: 2 });
    click(button('Öneriyi uygula', view.host));
    assert.match(view.host.querySelector('[role="alert"]').textContent, /Seçili metin öneri istendikten sonra değişti/u);
    assert.equal(editor().textContent, 'Mevcut inceleme');
  } finally {
    view?.unmount();
  }
});

test('Düzenleyici: Alt+F10 odağı araç çubuğuna taşır; etkin bölüm ve seçim korunur, araya başka bölüm girmez', () => {
  // Klavye kullanıcısı sonraki bir bölümde paragraf seçtiğinde Shift+Tab ile araç çubuğuna dönerse önceki bölüm
  // düzenleyicilerinden geçer ve etkin bölüm değişir. Alt+F10 (düzenleyici araç çubuğu kalıbı) doğrudan araç çubuğuna gider.
  const originalResizeObserver = globalThis.ResizeObserver;
  const originalGetClientRects = window.Range.prototype.getClientRects;
  const originalGetBoundingClientRect = window.Range.prototype.getBoundingClientRect;
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  window.Range.prototype.getClientRects = () => [];
  window.Range.prototype.getBoundingClientRect = () => ({ left: 0, right: 0, top: 0, bottom: 0 });
  const paragraph = (metin) => ({ tur: 'paragraf', parcalar: [{ metin }] });
  const doc = { sema: RICH_TEXT_SCHEMA, bolumler: [
    { kimlik: 'yonetici_degerlendirmesi', one_cikan_tespit: '', bloklar: [paragraph('Birinci bölüm.')] },
    { kimlik: 'proje_faaliyetleri', bloklar: [paragraph('İkinci bölümün ilk paragrafı.'), paragraph('İkinci bölümün ikinci paragrafı.')] }
  ] };
  const draft = {
    kimlik: 'taslak', surum: 1, rapor: {}, model: { kalanDuzeltme: 3 }, sunum: { kartlar: [], kaynakNotu: '' }, iddialar: [], kanitlar: [],
    bolumler: [
      { kimlik: 'yonetici_degerlendirmesi', baslik: 'Yönetici Değerlendirmesi', kanitlar: [], aciklamalar: [] },
      { kimlik: 'proje_faaliyetleri', baslik: 'Proje Faaliyetleri', kanitlar: [], aciklamalar: [] }
    ]
  };
  let view;
  try {
    view = mountDom(StudioWorkspace, { draft, doc, documentEpoch: 1, flushSave: async () => draft, onDocChange() {}, onRefinementQuota() {}, announce() {} });
    const editor = view.host.querySelector('#ers-editor-proje_faaliyetleri');
    assert.equal(editor.getAttribute('aria-keyshortcuts'), 'Alt+F10', 'kısayol yardımcı teknolojiye bildirilir');
    act(() => editor.focus());
    const toolbar = view.host.querySelector('[role="toolbar"]');
    assert.equal(toolbar.getAttribute('aria-controls'), 'ers-editor-proje_faaliyetleri');
    const event = key('F10', editor, { altKey: true });
    assert.equal(event.defaultPrevented, true, 'kısayol düzenleyicide işlenir');
    assert.ok(toolbar.contains(document.activeElement), 'odak araç çubuğundadır');
    assert.equal(document.activeElement, toolbar.querySelector('button:not([disabled])'), 'odak alabilen ilk etkin düğme');
    assert.equal(toolbar.getAttribute('aria-controls'), 'ers-editor-proje_faaliyetleri', 'etkin bölüm değişmez');
    assert.equal(button('Bilgin ile düzenle', view.host).disabled, false);
  } finally {
    view?.unmount();
    globalThis.ResizeObserver = originalResizeObserver;
    window.Range.prototype.getClientRects = originalGetClientRects;
    window.Range.prototype.getBoundingClientRect = originalGetBoundingClientRect;
  }
});

test('Bölüm sekmesi: odak öne çıkan tespitteyken de "Bölümü yeniden sentezle" bölümün tamamı için pencereyi açar', () => {
  // Öne çıkan tespit ya da bileşen odaktayken düzenleyici araçları kapalıdır; bölüm panelindeki açık yeniden sentez
  // eylemi ise anlatı seçimine bağlı değildir ve sessizce yutulmamalıdır.
  const originalResizeObserver = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  const paragraph = (metin) => ({ tur: 'paragraf', parcalar: [{ metin }] });
  const section = { kimlik: 'yonetici_degerlendirmesi', one_cikan_tespit: 'Tek tespit.', bloklar: [paragraph('Birinci paragraf.'), paragraph('İkinci paragraf.')] };
  const doc = { sema: RICH_TEXT_SCHEMA, bolumler: [section] };
  const draft = {
    kimlik: 'taslak', surum: 1, rapor: {}, model: { kalanDuzeltme: 3 }, sunum: { kartlar: [], kaynakNotu: '' }, iddialar: [], kanitlar: [],
    bolumler: [{ kimlik: 'yonetici_degerlendirmesi', baslik: 'Yönetici Değerlendirmesi', kanitlar: [], aciklamalar: [] }]
  };
  let view;
  try {
    view = mountDom(StudioWorkspace, { draft, doc, documentEpoch: 1, flushSave: async () => draft, onDocChange() {}, onRefinementQuota() {}, announce() {} });
    act(() => view.host.querySelector('#ers-highlight-input').focus());
    assert.equal(button('Paragraf', view.host).disabled, true, 'odak anlatı dışında');
    click(view.host.querySelector('.ers-panel-trigger'));
    click(view.host.querySelector('#ers-ptab-bolum'));
    click(button('Bölümü yeniden sentezle…', view.host));
    const dialog = view.host.querySelector('[role="dialog"].ers-refine, [role="dialog"][aria-labelledby*="refine"]') ?? [...view.host.querySelectorAll('[role="dialog"]')].at(-1);
    assert.ok(dialog?.textContent.includes('Bilgin ile düzenle'), 'düzenleme penceresi açılır');
    assert.equal(dialog.querySelector('input[name="ers-refine-action"]:checked').nextElementSibling.textContent, 'Bölümü yeniden sentezle');
    assert.ok(dialog.querySelector('input[name="ers-refine-scope"]:checked').nextElementSibling.textContent.startsWith('Bölüm'), 'kapsam bölümün tamamıdır');
  } finally {
    view?.unmount();
    globalThis.ResizeObserver = originalResizeObserver;
  }
});

test('Bilgin ile düzenle: iki paragraf blok olarak dönüşür; seçeneklere dönüş istek göndermez, kabul yalnızca seçili blokları değiştirir', async (t) => {
  const paragraph = (metin) => ({ tur: 'paragraf', parcalar: [{ metin }] });
  const section = { kimlik: 'riskler', bloklar: [paragraph('Giriş kalır.'), paragraph('Tedarik gecikti.'), paragraph('Sınama ertelendi.')] };
  section.bloklar[1].parcalar[0].kalin = true;
  const initialDoc = { sema: RICH_TEXT_SCHEMA, bolumler: [section] };
  const draft = {
    kimlik: 'taslak', surum: 1, rapor: {}, model: { kalanDuzeltme: 3 }, sunum: { kartlar: [], kaynakNotu: '' },
    iddialar: [], kanitlar: [], bolumler: [{ kimlik: 'riskler', baslik: 'Riskler', kanitlar: [], aciklamalar: [] }]
  };
  const changes = [];
  const props = { draft, doc: initialDoc, documentEpoch: 1, flushSave: async () => draft, onDocChange: (doc) => changes.push(doc), onRefinementQuota() {}, announce() {} };
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    requests.push(JSON.parse(init.body));
    return Response.json({ oneri: {
      eylem: 'maddele', istemSurumu: 'duzeltme-istemi-2', bloklar: { ilk: 1, son: 2 }, bolumAnahtari: richTextSectionKey(section),
      oneri: { bloklar: [{ tur: 'madde', metin: 'Tedarik gecikti.' }, { tur: 'madde', metin: 'Sınama ertelendi.' }] }, model: { kalanDuzeltme: 2 }
    } });
  });
  let view;
  try {
    view = mountDom(StudioWorkspace, props);
    const editor = () => view.host.querySelector('#ers-editor-riskler');
    act(() => {
      editor().focus();
      const [, second, third] = editor().children;
      document.getSelection().setBaseAndExtent(second.firstChild, 0, third.firstChild, 5);
      document.dispatchEvent(new Event('selectionchange'));
    });
    click(button('Bilgin ile düzenle', view.host));
    const dialog = () => view.host.querySelector('[role="dialog"]');
    assert.ok(dialog().querySelector('input[name="ers-refine-scope"]:checked').nextElementSibling.textContent.startsWith('Seçili'), 'iki paragraf seçimi blok kapsamıdır');
    assert.equal(dialog().querySelector('input[name="ers-refine-action"]:checked').nextElementSibling.textContent, 'Madde işaretli listeye dönüştür');
    // Blok kapsamında yalnızca blok çıktılı dönüşümler seçilebilir; ifade eylemleri, serbest istek ve yalnızca bölüme
    // özgü yeniden sentez kapalıdır. Tek kapalı radyo yetmez: etkin kümenin tamamı denetlenir.
    assert.deepEqual([...dialog().querySelectorAll('input[name="ers-refine-action"]:not([disabled])')].map((input) => input.nextElementSibling.textContent),
      ['Madde işaretli listeye dönüştür', 'Düzyazıya dönüştür', 'Kanıtlara dayanarak detaylandır'], 'blok kapsamında yalnızca dönüşümler seçilebilir');
    await act(async () => click(button('Öneri iste', view.host)));
    assert.deepEqual(requests.at(-1), { surum: 1, bolum: 'riskler', kapsam: 'blok', eylem: 'maddele', bloklar: { ilk: 1, son: 2 } });
    assert.match(dialog().textContent, /Kabul ederseniz yalnızca seçili bloklar/u);
    assert.match(dialog().textContent, /kalın, italik ve altı çizili biçimler kaldırılır/u);
    // Yapısal karşılaştırma: mevcut paragraflar ve önerilen madde listesi gerçek liste olarak yan yana gösterilir.
    const panes = [...dialog().querySelectorAll('.ers-block-pane')];
    assert.deepEqual(panes.map((pane) => pane.getAttribute('aria-label')), ['Mevcut metin', 'Bilgin önerisi']);
    assert.deepEqual([...panes[0].querySelectorAll('.ers-block-preview > *')].map((node) => node.tagName), ['P', 'P']);
    assert.deepEqual([...panes[1].querySelectorAll('li')].map((node) => node.textContent), ['Tedarik gecikti.', 'Sınama ertelendi.']);
    assert.equal(dialog().querySelector('.ers-block-shape').textContent, 'Yapı: 2 paragraf yerine 2 madde');
    assert.equal(dialog().querySelector('.ers-block-words').open, false, 'sözcük farkı isteğe bağlı açılır');
    click(button('Seçeneklere dön', view.host));
    assert.equal(requests.length, 1, 'seçeneklere dönüş model çağırmaz');
    assert.equal(document.activeElement.textContent.trim(), 'Öneri iste', 'odak öneri isteme düğmesine geçer');
    assert.equal(changes.length, 0, 'öneri bırakılınca taslak değişmez');
    await act(async () => click(button('Öneri iste', view.host)));
    click(button('Öneriyi uygula', view.host));
    assert.deepEqual([...editor().children].map((node) => node.tagName), ['P', 'UL']);
    assert.deepEqual([...editor().querySelectorAll('li')].map((node) => node.textContent), ['Tedarik gecikti.', 'Sınama ertelendi.']);
    assert.equal(editor().firstElementChild.textContent, 'Giriş kalır.', 'seçim dışındaki paragraf değişmez');
    assert.deepEqual(changes.at(-1).bolumler[0].bloklar.map(({ tur }) => tur), ['paragraf', 'madde', 'madde']);
  } finally {
    view?.unmount();
  }
});

test('proje tablosu aynı görünen ada sahip iki satırı da ayrı anahtarla gösterir', () => {
  const row = { proje: 'Radar', degerMetni: '1', kapsam: 'Tam' };
  const view = mountComponent(ProjectTable, { table: { baslik: 'Dönemde tamamlanan görevler', satirlar: [row, { ...row, degerMetni: '2' }], notlar: [] } });
  try {
    const rows = findElement(view.output, (node) => node.type === 'tbody').props.children;
    assert.equal(rows.length, 2);
    assert.notEqual(rows[0].key, rows[1].key);
    assert.deepEqual(rows.map((item) => item.props.children[0].props.children), ['Radar', 'Radar']);
  } finally { view.unmount(); }
});

test('bulunan tespit odak aramada kalırken görünür ve boş anlatıda değiştirilebilir', async () => {
  const originalResizeObserver = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  const section = { kimlik: 'yonetici_degerlendirmesi', bloklar: [], one_cikan_tespit: 'risk ve risk' };
  const other = { kimlik: 'riskler', bloklar: [{ tur: 'paragraf', parcalar: [{ metin: 'Gövde' }] }],
    bilesenler: [{ kimlik: 'riskler:vurgu_kutusu.1', konum: 1, kaynak: { tur: 'yonetici', nitelik: 'bilgi', metin: 'İzle' } }] };
  const draft = { kimlik: 'rapor', rapor: {}, sunum: { kartlar: [], kaynakNotu: '' }, iddialar: [], kanitlar: [], belge: { bolumler: [section] },
    bolumler: [{ kimlik: section.kimlik, baslik: 'Yönetici Değerlendirmesi', zorunlu: true, incelendi: true, kanitlar: [], aciklamalar: [] }] };
  draft.belge.bolumler.push(other);
  draft.bolumler.push({ kimlik: 'riskler', baslik: 'Riskler', kanitlar: [], aciklamalar: [] });
  draft.kompozisyon = { bolumler: [] };
  draft.duzen = { izinler: [{ bolum: 'riskler', izinli: [{ tur: 'vurgu_kutusu', en_cok: 2 }] }] };
  function Fixture() {
    const [doc, onDocChange] = React.useState({ sema: RICH_TEXT_SCHEMA, bolumler: [section, other] });
    return React.createElement(StudioWorkspace, { draft, doc, onDocChange });
  }
  let view;
  try {
    view = mountDom(Fixture);
    const highlight = view.host.querySelector('#ers-highlight-input');
    act(() => {
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(highlight, 'risk ve risk ');
      highlight.dispatchEvent(new Event('input', { bubbles: true }));
    });
    assert.equal(highlight.value, 'risk ve risk ');
    assert.ok(view.host.querySelector('.ers-badge.is-reviewed'));
    click(button('Bul ve değiştir', view.host));
    const query = view.host.querySelector('input[type="search"]');
    enter(query, 'risk');
    assert.equal(document.activeElement, query);
    assert.equal(view.host.querySelector('.ers-highlight-match mark').textContent, 'risk');
    assert.equal(view.host.querySelector('#ers-highlight-input').selectionStart, 0);
    enter(view.host.querySelector('.ers-find input[type="text"]'), 'önemli risk');
    click(button('Değiştir', view.host));
    assert.equal(view.host.querySelector('#ers-highlight-input').value, 'önemli risk ve risk ');
    assert.equal(view.host.querySelector('.ers-badge.is-reviewed'), null);
    assert.equal(view.host.querySelector('#ers-highlight-input').selectionStart, 'önemli risk ve '.length);
    assert.equal(view.host.querySelector('.ers-highlight-match mark').previousSibling.textContent, 'önemli risk ve ');
    const writeHighlight = (value, inputType) => act(() => {
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(highlight, value);
      highlight.dispatchEvent(new window.InputEvent('input', { bubbles: true, inputType }));
    });
    writeHighlight('önemli risk ve risk Yeni not.', 'insertText');
    assert.equal(view.host.querySelector('.ers-highlight button'), null);
    writeHighlight('önemli risk ve risk ', 'historyUndo');
    click(button('Tespit değişikliğini geri al', view.host));
    assert.equal(highlight.value, 'risk ve risk ');
    assert.ok(view.host.querySelector('.ers-badge.is-reviewed'));
    assert.equal(document.activeElement, highlight);

    writeHighlight('Kuzey', 'insertText');
    enter(query, 'Kuzey');
    enter(view.host.querySelector('.ers-find input[type="text"]'), '');
    click(button('Değiştir', view.host));
    assert.equal(highlight.value, '');
    writeHighlight('Yeni not', 'insertText');
    assert.equal(view.host.querySelector('.ers-highlight button'), null);
    writeHighlight('', 'historyUndo');
    click(button('Tespit değişikliğini geri al', view.host));
    assert.equal(highlight.value, 'Kuzey');

    writeHighlight('Risk arttı', 'insertText');
    enter(query, 'arttı');
    click(button('Değiştir', view.host));
    assert.equal(highlight.value, 'Risk ');
    const editor = view.host.querySelector('#ers-editor-riskler');
    click(editor.querySelector('.ers-lc-btn'));
    assert.ok(editor.firstElementChild.querySelector('.ers-lc'));
    assert.equal(highlight.value, 'Risk ');
    click(button('Tespit değişikliğini geri al', view.host));
    assert.equal(highlight.value, 'Risk arttı');
  } finally {
    view?.unmount();
    globalThis.ResizeObserver = originalResizeObserver;
  }
});

test('kayıt bekleyen yönetici metni önceki yazar beyanını ve ek kaynağı gizler, yetkili kanıtı korur', async () => {
  const getClientRects = window.Range.prototype.getClientRects;
  const getBoundingClientRect = window.Range.prototype.getBoundingClientRect;
  window.Range.prototype.getClientRects = () => [];
  window.Range.prototype.getBoundingClientRect = () => ({ left: 0, right: 0, top: 0, bottom: 0 });
  const section = { kimlik: 'riskler', bloklar: [{ tur: 'paragraf', parcalar: [{ metin: 'Model saptaması' }] }] };
  const belge = { sema: RICH_TEXT_SCHEMA, bolumler: [section] };
  const draft = { belge, rapor: {}, sunum: { kartlar: [], kaynakNotu: '' },
    iddialar: [{ bolum: 'riskler', paragraf: 1, alinti: 'Model saptaması', bulundu: true, kanitlar: ['E1'] }],
    kompozisyon: { bolumler: [{ kimlik: 'riskler', bloklar: [{ kimlik: 'riskler:vurgu_kutusu.1', tur: 'vurgu_kutusu',
      icerik: 'bilesen', kaynaklar: ['B2'], veri: { nitelik: 'bilgi', metin: 'İzleme notu', kanitlar: ['B2'] } }] }] },
    kanitlar: [{ kimlik: 'E1', tur: 'olcu', etiket: 'Açık görev', deger: 2 },
      { kimlik: 'B2', tur: 'kaynak', kaynakAdi: 'İzleme', metin: 'Sabit bileşen dayanağı' },
      { kimlik: 'B1', tur: 'kaynak', kaynakAdi: 'Bütçe.xlsx', metin: 'Önceki tutar: 250 TL.' }],
    bolumler: [{ kimlik: 'riskler', baslik: 'Riskler', kanitlar: ['E1', 'B1', 'B2'], aciklamalar: [],
      duzenlendi: false, incelendi: true, sozcuk: 2, sozcukAraligi: [1, 3] }] };
  function Fixture() {
    const [doc, onDocChange] = React.useState(belge);
    return React.createElement(StudioWorkspace, { doc, draft, documentSaved: doc === belge, onDocChange });
  }
  let view;
  try {
    view = mountDom(Fixture);
    const badge = () => view.host.querySelector('.ers-doc-badges');
    const claim = () => view.host.querySelector('button.ers-claim');
    const evidence = () => view.host.querySelector('.ers-evidence-list').textContent;
    assert.ok(claim());
    assert.match(evidence(), /Önceki tutar: 250 TL/u);
    assert.equal(key('f', view.host.querySelector('.ers-callout'), { ctrlKey: true }).defaultPrevented, false);
    assert.equal(view.host.querySelector('input[type="search"]'), null);
    assert.match(badge().textContent, /Model taslağı.*İncelendi/u);
    click(button('Bul ve değiştir', view.host));
    enter(view.host.querySelector('input[type="search"]'), 'Model saptaması');
    enter(view.host.querySelector('.ers-find input[type="text"]'), 'Yönetici değerlendirmesi bu hafta güncellendi');
    click(button('Değiştir', view.host));
    assert.equal(view.host.querySelector('.ProseMirror').textContent, 'Yönetici değerlendirmesi bu hafta güncellendi');
    assert.equal(view.host.querySelector('.ers-words.is-over').textContent, '5 sözcük · plan 1–3');
    assert.match(badge().textContent, /Yönetici düzenledi.*Kaydedilmedi/u);
    assert.doesNotMatch(badge().textContent, /Model taslağı|İncelendi/u);
    assert.equal(claim(), null);
    assert.match(evidence(), /Açık görev: 2/u);
    assert.doesNotMatch(evidence(), /Önceki tutar/u);
    assert.match(evidence(), /Sabit bileşen dayanağı/u);
    const callout = view.host.querySelector('.ers-callout').textContent;
    assert.doesNotMatch(callout, /Dayanak|Önceki tutar|Sabit bileşen dayanağı/u, 'dayanak metni belge yüzeyine yazılmaz');
    assert.match(callout, /yöneticinin sağladığı ek kaynaklar/u, 'sabit bileşenin kaynak türü görünür kalır');

    await act(async () => { await new Promise(requestAnimationFrame); });
    click(button('Geri al', view.host));
    assert.equal(view.host.querySelector('.ProseMirror').textContent, 'Model saptaması');
    assert.equal(view.host.querySelector('.ers-words:not(.is-over)').textContent, '2 sözcük · plan 1–3');
    assert.ok(claim());
    assert.match(evidence(), /Önceki tutar: 250 TL/u);
    assert.match(badge().textContent, /Model taslağı.*İncelendi/u);
  } finally {
    view?.unmount();
    window.Range.prototype.getClientRects = getClientRects;
    window.Range.prototype.getBoundingClientRect = getBoundingClientRect;
  }
});

test('kapak önizlemesi boş başlığı tamamlar, kapsam yazmaz ve uzun başlığın tamamını erişilebilir adda korur', async () => {
  const { CoverPreview, DEFAULT_REPORT_TITLE } = await import('../src/features/ai/reports/executive/StudioVisuals.jsx');
  const view = mountDom(CoverPreview, { reportType: 'Haftalık Faaliyet Raporu', title: '  ', subtitle: '   ', period: '2–8 Kasım 2026' });
  try {
    assert.ok(view.host.querySelector('svg').getAttribute('aria-label').endsWith(DEFAULT_REPORT_TITLE));
    const texts = () => [...view.host.querySelectorAll('text')].map((node) => node.textContent);
    for (const line of ['Haftalık Faaliyet Raporu', '2–8 Kasım 2026', 'Sektör İçi']) assert.ok(texts().includes(line), line);
    assert.doesNotMatch(texts().join(' '), /Kapsam|Veri [Aa]nı|Dayanak/u);
    const title = 'Değerlendirilemeyenlerden '.repeat(6).trim();
    view.render({ title });
    assert.ok(view.host.querySelector('svg').getAttribute('aria-label').endsWith(title));
    assert.ok(texts().some((text) => text.endsWith('…')));
  } finally { view.unmount(); }
});

test('daralan bağlamsal panel düzeltme kutusunu etkisiz bırakmaz', async () => {
  const originalResizeObserver = globalThis.ResizeObserver;
  const originalGetClientRects = window.Range.prototype.getClientRects;
  const originalGetBoundingClientRect = window.Range.prototype.getBoundingClientRect;
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  window.Range.prototype.getClientRects = () => [];
  window.Range.prototype.getBoundingClientRect = () => ({ left: 0, right: 0, top: 0, bottom: 0 });
  const kimlik = 'yonetici_degerlendirmesi';
  const section = { kimlik, bloklar: [{ tur: 'paragraf', parcalar: [{ metin: 'Risk özeti' }] }], one_cikan_tespit: 'Tespit metni' };
  const draft = { rapor: {}, sunum: { kartlar: [], kaynakNotu: '' }, model: { kalanDuzeltme: 1 }, kanitlar: [],
    iddialar: [
      { bolum: kimlik, paragraf: 'one_cikan_tespit', alinti: 'Tespit', bulundu: true, kanitlar: [] },
      { bolum: kimlik, paragraf: 1, alinti: 'Risk', bulundu: true, kanitlar: [] }
    ],
    bolumler: [{ kimlik, baslik: 'Değerlendirme', kanitlar: [], aciklamalar: [] }] };
  const doc = { sema: RICH_TEXT_SCHEMA, bolumler: [section] };
  let view;
  try {
    const props = { draft, doc, onDocChange() {} };
    const resize = (panelDrawer) => view.render({ ...props, panelDrawer });
    view = mountDom(StudioWorkspace, { ...props, panelDrawer: true });
    const panel = view.host.querySelector('#ers-context-panel');
    const trigger = view.host.querySelector('.ers-panel-trigger');
    click(trigger);
    assert.equal(panel.getAttribute('aria-modal'), 'true');
    click(panel.querySelectorAll('button.ers-claim')[1]);
    const search = view.host.querySelector('.ers-find input[type="search"]');
    assert.equal(document.activeElement, search);
    key('Escape', search);
    assert.equal(document.activeElement, trigger, 'çekmecedeki alıntının ardından odak görünür düğmeye döner');
    click(trigger);
    const close = button('Paneli kapat', view.host);
    act(() => close.focus());
    resize(false);
    assert.equal(document.activeElement.id, 'ers-ptab-kanit');
    click(panel.querySelector('button.ers-claim'));
    const previousFocus = document.activeElement;
    resize(true);
    click(button('Paneli kapat', view.host));
    await act(async () => { await new Promise(requestAnimationFrame); });
    assert.ok(document.activeElement === previousFocus, 'panel kapandığında önceki odak geri yüklenir');

    resize(false);
    click(trigger);
    const editor = view.host.querySelector('.ProseMirror');
    act(() => {
      editor.focus();
      const text = editor.querySelector('p').firstChild;
      document.getSelection().setBaseAndExtent(text, 0, text, 4);
      document.dispatchEvent(new Event('selectionchange'));
    });
    act(() => view.host.querySelector('#ers-highlight-input').focus());
    assert.ok(button('Bilgin ile düzenle', view.host).disabled);
    act(() => {
      editor.focus();
      document.getSelection().setBaseAndExtent(editor.querySelector('p').firstChild, 0, editor.querySelector('p').firstChild, 4);
      document.dispatchEvent(new Event('selectionchange'));
    });
    click(button('Bilgin ile düzenle', view.host));
    const backdrop = view.host.querySelector('.ers-modal-backdrop');
    assert.equal(backdrop.querySelector('input[name="ers-refine-scope"]:checked')?.parentElement.textContent, 'Seçili metin');
    resize(true);
    assert.equal(backdrop.closest('[inert]'), null);
    assert.equal(panel.hasAttribute('aria-modal'), false);
    click(button('Kapat', backdrop));
    assert.equal(view.host.querySelector('.ers-modal-backdrop'), null);
    assert.equal(panel.getAttribute('aria-modal'), 'true');
  } finally {
    view?.unmount();
    globalThis.ResizeObserver = originalResizeObserver;
    window.Range.prototype.getClientRects = originalGetClientRects;
    window.Range.prototype.getBoundingClientRect = originalGetBoundingClientRect;
  }
});

test('inceleme biçim farkını gösterir ve eski onayı geçersiz taslakta etkin saymaz', async () => {
  const { StudioReview } = await import('../src/features/ai/reports/executive/StudioReview.jsx');
  const original = { kimlik: 'riskler', bloklar: [{ tur: 'paragraf', parcalar: [{ metin: 'Risk özeti' }] }] };
  const section = structuredClone(original);
  section.bloklar[0].parcalar[0].kalin = true;
  const draft = { kimlik: 'inceleme', surum: 2, incelemeSurumu: 2, durum: 'onaylandi',
    ozgun: { bolumler: [original] }, kanitlar: [], iddialar: [],
    bolumler: [{ kimlik: original.kimlik, baslik: 'Riskler', duzenlendi: true, incelendi: true, aciklamalar: [] }] };
  const props = { draft, doc: { bolumler: [section] }, readOnly: true, invalid: { kind: 'recheck' } };
  const view = mountDom(StudioReview, props);
  try {
    assert.equal(view.host.querySelector('#ers-approval-title').textContent, 'Geçerli onay yok');
    click(view.host.querySelectorAll('input[type="radio"]')[1]);
    const versions = [...view.host.querySelectorAll('.ers-diff .ers-prose')];
    assert.equal(versions.length, 2);
    assert.equal(versions[0].querySelector('strong'), null);
    assert.equal(versions[1].querySelector('strong').textContent, 'Risk özeti');
    const saved = { ...section, bloklar: [...section.bloklar, { tur: 'paragraf', parcalar: [{ metin: 'Sonraki adım' }] }] };
    const block = { kimlik: 'riskler:alt_baslik.1', konum: 1, icerik: 'bilesen', tur: 'alt_baslik', veri: { metin: 'Risk detayı' } };
    const belge = { bolumler: [saved] };
    const current = { ...draft, belge, kompozisyon: { bolumler: [{ kimlik: 'riskler', bloklar: [block] }] } };
    view.render({ ...props, doc: belge, draft: current });
    const pane = view.host.querySelectorAll('details[open] .ers-diff .ers-prose')[1];
    assert.deepEqual([...pane.querySelectorAll('p, .ers-rc-subheading')].map((node) => node.textContent), ['Risk özeti', 'Bileşen, alt başlık: Risk detayı', 'Sonraki adım']);
    view.render({ ...props, draft: current });
    assert.match(view.host.textContent, /Son kayıttaki bileşenler/u);
    assert.equal(view.host.querySelectorAll('.ers-rc-subheading').length, 1);
    view.render({ ...props, doc: { bolumler: [original] }, draft: { ...draft, bolumler: [{ ...draft.bolumler[0], duzenlendi: false }] } });
    assert.equal(view.host.querySelector('.ers-diff'), null);
    assert.equal(view.host.querySelector('.ers-review-text .ers-prose').textContent, 'Risk özeti');
  } finally { view.unmount(); }
});

test('kaynak kartı: önceki oturum seçilebilir, okuma ve kaldırma sırasında yükleme bekler', async (t) => {
  const { StudioSources } = await import('../src/features/ai/reports/executive/StudioSources.jsx');
  const { studioSourcesPending } = await import('../src/features/ai/reports/executive/studioModel.js');
  const restore = Promise.withResolvers();
  const removal = Promise.withResolvers();
  const bias = sourceSession(['Y1', 'Y3']);
  const calls = [];
  t.mock.method(globalThis, 'fetch', (url, init) => {
    calls.push([url, init.method]);
    if (url.endsWith('/sources') && init.method === 'GET') return Promise.resolve(Response.json({ kaynakOturumlari: [bias] }));
    if (init.method === 'GET') return restore.promise.then((response) => response.clone());
    if (init.method === 'DELETE') return removal.promise;
    assert.fail('Oturum hazır olmadan kaynak yüklenmemeli.');
  });
  let current;
  function Fixture() {
    const [value, onChange] = React.useState({ oturum: null, ekBilgi: '', belgeSayisi: 0 });
    current = value;
    return React.createElement(StudioSources, { value, onChange, options: SOURCE_OPTIONS });
  }
  const fixture = mountDom(Fixture);
  try {
    await act(async () => {});
    assert.match(fixture.host.textContent, /Önceki kaynak oturumları \(1\)/u);
    assert.equal(current.oturum, null, 'kullanıcı seçmeden önceki belge yeni rapora bağlanmaz');
    fixture.host.querySelector('details').open = true;
    click(button('Oturumu aç', fixture.host));
    assert.equal(document.activeElement, fixture.host.querySelector('h3'));
    const file = fixture.host.querySelector('input[type="file"]');
    assert.equal(file.disabled, true);
    assert.equal(studioSourcesPending(current, performance.now()), true);
    await act(async () => restore.resolve(Response.json({ kaynakOturumu: bias })));
    assert.equal(file.disabled, false);
    assert.match(fixture.host.textContent, /çalışma sayfası, 0\/10\.000 hücre/u);
    assert.deepEqual([...fixture.host.querySelectorAll('.ers-source-name')].map((node) => node.textContent),
      ['durum.pdf · Belge 1', 'durum.pdf · Belge 3']);
    const confirm = t.mock.method(window, 'confirm', () => false);
    click(button('durum.pdf, belge 1, kaldır', fixture.host));
    assert.match(confirm.mock.calls[0].arguments[0], /belgeye bağlı rapor taslakları/iu);
    assert.equal(calls.some(([, method]) => method === 'DELETE'), false);
    assert.equal(current.belgeSayisi, 2);
    confirm.mock.mockImplementation(() => true);
    click(button('durum.pdf, belge 1, kaldır', fixture.host));
    assert.equal(file.disabled, true);
    assert.equal(studioSourcesPending(current, performance.now()), true);
    await act(async () => removal.resolve(Response.json({ silindi: true, kaynakOturumu: sourceSession(['Y3']) })));
    assert.equal(file.disabled, false);
    assert.equal(current.belgeSayisi, 1);
    assert.equal(document.activeElement, button('durum.pdf, belge 3, kaldır', fixture.host));
    assert.equal(calls.at(-1)[1], 'DELETE');
    assert.ok(calls.length >= 2 && calls.slice(0, -1).every(([, method]) => method === 'GET'));
  } finally {
    fixture.unmount();
  }
});

test('kaynak saati geç gelen başarılı okumada belgeleri bırakmaz ve sunucudan süreyi yeniden doğrular', async (t) => {
  const { StudioSources } = await import('../src/features/ai/reports/executive/StudioSources.jsx');
  let elapsed = 1000;
  t.mock.method(performance, 'now', () => elapsed);
  const first = Promise.withResolvers();
  const second = Promise.withResolvers();
  let reads = 0;
  t.mock.method(globalThis, 'fetch', (url) => url.endsWith('/sources')
    ? Promise.resolve(Response.json({ kaynakOturumlari: [sourceSession(['Y1'])] }))
    : (++reads === 1 ? first.promise : second.promise));
  const unavailable = [];
  let state;
  function Fixture() {
    const [value, setValue] = React.useState({ oturum: null, ekBilgi: '', belgeSayisi: 0 });
    state = value;
    return React.createElement(StudioSources, { value, options: SOURCE_OPTIONS, onChange: React.useCallback((next, context) => {
      if (context?.unavailable) unavailable.push(context.unavailable);
      setValue(next);
    }, []) });
  }
  const view = mountDom(Fixture);
  try {
    await act(async () => {});
    click(button('Oturumu aç', view.host));
    elapsed = 9500;
    await act(async () => first.resolve(Response.json({ kaynakOturumu: sourceSession(['Y1'], { kalanMs: 8000 }) })));
    assert.equal(reads, 2);
    assert.equal(state.oturum, SOURCE_SESSION);
    assert.equal(state.dogrulandi, false, 'sunucu doğrulayana kadar yeni üretim bekler');
    assert.deepEqual(unavailable, []);
    elapsed = 9600;
    await act(async () => second.resolve(Response.json({ kaynakOturumu: sourceSession(['Y1'], { kalanMs: 7400 }) })));
    assert.equal(state.sureSonu, 16900);
    assert.equal(state.dogrulandi, true);
    assert.match(view.host.textContent, /durum\.pdf/u);
    assert.deepEqual(unavailable, []);
  } finally { view.unmount(); }
});

test('kaynak yüklemesi, dolu görünen kotayı diğer sekmedeki silmeden sonra günceller', async (t) => {
  const { StudioSources } = await import('../src/features/ai/reports/executive/StudioSources.jsx');
  const full = sourceSession(['Y1', 'Y2', 'Y3', 'Y4', 'Y5']);
  const freed = sourceSession(['Y1', 'Y2', 'Y3', 'Y4']);
  const uploaded = sourceSession(['Y1', 'Y2', 'Y3', 'Y4', 'Y6']);
  let selected = false;
  let sessionReads = 0;
  let posts = 0;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url.endsWith('/sources')) return Response.json({ kaynakOturumlari: [full] });
    if (init.method === 'GET') return Response.json({ kaynakOturumu: ++sessionReads === 1 ? full : freed });
    posts += 1;
    assert.equal(JSON.parse(init.body).ad, 'yeni.pdf');
    return Response.json({ kaynakOturumu: uploaded });
  });
  const previousReader = globalThis.FileReader;
  globalThis.FileReader = class {
    readAsDataURL() {
      this.result = 'data:application/pdf;base64,UERG';
      this.onload();
    }
  };
  function Fixture() {
    const [value, setValue] = React.useState({ oturum: null, ekBilgi: '' });
    selected = value.belgeKimlikleri?.includes('Y6');
    return React.createElement(StudioSources, { value, onChange: setValue, options: SOURCE_OPTIONS });
  }
  const view = mountDom(Fixture);
  try {
    await act(async () => {});
    click(button('Oturumu aç', view.host));
    await act(async () => {});
    assert.equal(sessionReads, 1);
    selectSourceFiles(view.host, 'yeni.pdf');
    await act(async () => {});
    assert.equal(sessionReads, 2);
    assert.equal(posts, 1);
    assert.ok(selected);
    assert.doesNotMatch(view.host.textContent, /en çok 5 belge eklenebilir/u);
  } finally {
    view.unmount();
    globalThis.FileReader = previousReader;
  }
});

test('önceki son kaynak oturumu sona erdiğinde durum ve klavye odağı güncellenir', async (t) => {
  const { StudioSources } = await import('../src/features/ai/reports/executive/StudioSources.jsx');
  let elapsed = 1000;
  t.mock.method(performance, 'now', () => elapsed);
  let expire;
  const schedule = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', (callback, delay, ...args) => {
    if (delay === 8000) expire = callback;
    return schedule(callback, delay, ...args);
  });
  t.mock.method(globalThis, 'fetch', async () => Response.json({ kaynakOturumlari: [sourceSession(['Y1'], { kalanMs: 8000 })] }));
  const view = mountDom(StudioSources, { options: SOURCE_OPTIONS, value: { oturum: null, ekBilgi: '' }, onChange() {} });
  try {
    await act(async () => {});
    const summary = view.host.querySelector('summary');
    summary.focus();
    assert.equal(summary.ownerDocument.activeElement, summary);
    assert.equal(typeof expire, 'function');
    elapsed = 9000;
    await act(async () => expire());
    assert.equal(view.host.querySelector('summary'), null);
    assert.match(view.host.textContent, /Açık önceki kaynak oturumu bulunamadı/u);
    assert.equal(document.activeElement, view.host.querySelector('h3'));
  } finally { view.unmount(); }
});

test('tüm kaynakları temizleme onayı bağlı taslakların etkileneceğini açıklar', async (t) => {
  const { StudioSources } = await import('../src/features/ai/reports/executive/StudioSources.jsx');
  let deletions = 0;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (init.method === 'DELETE') {
      deletions += 1;
      return Response.json({ silindi: true });
    }
    if (url.endsWith('/sources')) return Response.json({ kaynakOturumlari: [] });
    return Response.json({ kaynakOturumu: sourceSession(['Y1']) });
  });
  function Fixture() {
    const [value, onChange] = React.useState({ oturum: SOURCE_SESSION, ekBilgi: '' });
    return React.createElement(StudioSources, { value, onChange, options: SOURCE_OPTIONS });
  }
  const view = mountDom(Fixture);
  try {
    const confirm = t.mock.method(window, 'confirm', () => false);
    await act(async () => {});
    click(button('Tümünü temizle', view.host));
    assert.match(confirm.mock.calls[0].arguments[0], /bağlı rapor taslakları da kullanılamaz/u);
    assert.equal(deletions, 0);
    confirm.mock.mockImplementation(() => true);
    click(button('Tümünü temizle', view.host));
    await act(async () => {});
    assert.equal(deletions, 1);
  } finally { view.unmount(); }
});

test('aynı adlı yükleme grubunda başarısız dosya seçim sırasıyla gösterilir', async (t) => {
  const { StudioSources } = await import('../src/features/ai/reports/executive/StudioSources.jsx');
  const previousReader = globalThis.FileReader;
  globalThis.FileReader = class {
    readAsDataURL() { this.result = 'data:application/pdf;base64,UERG'; this.onload(); }
  };
  let uploads = 0;
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    if (init.method === 'GET') return Response.json({ kaynakOturumu: sourceSession(uploads ? ['Y1'] : []) });
    if (++uploads === 1) return Response.json({ kaynakOturumu: sourceSession(['Y1']) });
    return Response.json({ error: { code: 'SOURCE_CORRUPT', message: 'Dosya okunamadı.' } }, { status: 422 });
  });
  function Fixture() {
    const [value, onChange] = React.useState({ oturum: SOURCE_SESSION, ekBilgi: '' });
    return React.createElement(StudioSources, { value, onChange, options: SOURCE_OPTIONS });
  }
  const view = mountDom(Fixture);
  try {
    await act(async () => {});
    selectSourceFiles(view.host, 'bütçe.pdf', 'bütçe.pdf');
    await act(async () => {});
    assert.equal(uploads, 2);
    assert.match(view.host.querySelector('.ers-sources-problems').textContent, /bütçe\.pdf \(seçim 2\): Dosya okunamadı/u);
  } finally {
    view.unmount();
    globalThis.FileReader = previousReader;
  }
});

test('kaynak yüklemesi iptalde gönderilmeyen ilk dosyayı ve oturum denetimi hatasını korur', async (t) => {
  const { StudioSources } = await import('../src/features/ai/reports/executive/StudioSources.jsx');
  const originalReader = globalThis.FileReader;
  t.after(() => { globalThis.FileReader = originalReader; });
  for (const interrupted of ['dosya okunurken', 'yükleme yanıtı beklenirken']) await t.test(interrupted, async (subtest) => {
    globalThis.FileReader = class {
      readAsDataURL(file) {
        if (interrupted === 'dosya okunurken' && file.name === 'ikinci.pdf') return;
        this.result = 'data:application/pdf;base64,UERG';
        this.onload();
      }
      abort() { this.onabort(); }
    };
    let posts = 0;
    subtest.mock.method(globalThis, 'fetch', async (url, init) => {
      if (url.endsWith('/sources') && init.method === 'GET') return Response.json({ kaynakOturumlari: [] });
      if (url.endsWith('/sources')) return Response.json({ kaynakOturumu: sourceSession([]) });
      if (init.method === 'GET') return Response.json({ error: { code: 'DATABASE_UNAVAILABLE', message: 'Oturum okunamadı.' } }, { status: 503 });
      if (++posts === 1) return Response.json({ kaynakOturumu: sourceSession(['Y1']) });
      return new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true });
      });
    });
    function Fixture() {
      const [value, onChange] = React.useState({ oturum: null, ekBilgi: '' });
      return React.createElement(StudioSources, { value, onChange, options: SOURCE_OPTIONS });
    }
    const view = mountDom(Fixture);
    try {
      selectSourceFiles(view.host, 'ilk.pdf', 'ikinci.pdf', 'üçüncü.pdf');
      await act(async () => {});
      assert.match(view.host.textContent, /ikinci\.pdf işleniyor/u);
      click(button('Durdur', view.host));
      await act(async () => {});
      const problems = view.host.querySelector('.ers-sources-problems').textContent;
      if (interrupted === 'dosya okunurken') {
        assert.equal(posts, 1);
        assert.match(problems, /gönderilmeyen dosyalar: ikinci\.pdf, üçüncü\.pdf/u);
      } else {
        assert.equal(posts, 2);
        assert.match(problems, /Oturum okunamadı/u);
        assert.match(problems, /oturumu yeniden denetleyin/u);
        assert.match(problems, /gönderilmeyen dosyalar: üçüncü\.pdf/u);
        click(button('Oturum seçimini kaldır', view.host));
        assert.equal(document.activeElement, view.host.querySelector('h3'));
      }
    } finally { view.unmount(); }
  });
});

test('incelemede değiştirilen bölümün kaynağı yalnızca özgün metnin kaynağı olarak gösterilir', async () => {
  const { StudioReview } = await import('../src/features/ai/reports/executive/StudioReview.jsx');
  const original = { kimlik: 'riskler', bloklar: [{ tur: 'paragraf', parcalar: [{ metin: 'İlk tutar' }] }] };
  const edited = { ...original, bloklar: [{ tur: 'paragraf', parcalar: [{ metin: 'Gözden geçirilmiş tutar' }] }] };
  const doc = { bolumler: [edited] };
  const draft = { kimlik: 'inceleme', surum: 2, incelemeSurumu: 2, durum: 'taslak', belge: doc,
    ozgun: { bolumler: [original] }, iddialar: [],
    kanitlar: [{ kimlik: 'B1', tur: 'kaynak', kaynakAdi: 'durum.xlsx', dosyaTuru: 'xlsx', konum: 'Proje  A · A1', metin: 'İlk tutar: 12 TL.' }],
    bolumler: [{ kimlik: original.kimlik, baslik: 'Riskler', duzenlendi: true, kanitlar: [], ozgunEkKaynakAtiflari: ['B1'], ekKaynakAtfi: true, aciklamalar: [] }] };
  const view = mountDom(StudioReview, { layout: 'kart', draft, doc, readOnly: false });
  try {
    click(button('Yetkili kanıtlar (0)', view.host));
    const originalPanel = view.host.querySelector('.ers-review-block details');
    assert.equal(originalPanel.querySelector('summary').textContent, 'Özgün metnin kaynakları (1)');
    assert.equal(originalPanel.querySelector('.ers-ev-source').textContent, 'İlk tutar: 12 TL.');
    assert.equal(originalPanel.querySelector('.ers-ev-source-meta').textContent, 'durum.xlsx · Excel · Proje  A · A1');
    assert.equal(view.host.querySelector('.ers-review-block > .ers-evidence-list'), null, 'özgün kaynak güncel metnin kanıtı sayılmaz');
  } finally { view.unmount(); }
});

test('inceleme: ek kaynak uyarıları onaydan önce kaynak adı ve belge numarasıyla gösterilir', async () => {
  const { StudioReview } = await import('../src/features/ai/reports/executive/StudioReview.jsx');
  const section = { kimlik: 'riskler', bloklar: [{ tur: 'paragraf', parcalar: [{ metin: 'Risk özeti' }] }] };
  const draft = {
    kimlik: 'inceleme', surum: 1, incelemeSurumu: 1, durum: 'taslak', ozgun: { bolumler: [section] }, iddialar: [],
    kanitlar: [{ kimlik: 'B1', tur: 'kaynak', kaynakAdi: 'durum.pdf', konum: 'Sayfa 1', metin: 'İş durumu.' }],
    bolumler: [{ kimlik: section.kimlik, baslik: 'Riskler', kanitlar: ['B1'], aciklamalar: [] }],
    kaynaklar: { belgeler: [{ kimlik: 'Y1', ad: 'durum.pdf', uyarilar: [{ kod: 'okunamayan_sayfa', metin: 'Bir PDF sayfası okunamadı.' }] }] }
  };
  const view = mountDom(StudioReview, { draft, doc: { bolumler: [section] }, readOnly: false });
  try {
    assert.match(view.host.querySelector('.ers-approval').textContent, /Ek kaynak uyarıları.*durum\.pdf · Belge 1.*Bir PDF sayfası okunamadı\./u);
    assert.ok([...view.host.querySelectorAll('.ers-review-block h5')].some((heading) => heading.textContent === 'Kanıt ve kaynaklar (1)'));
  } finally {
    view.unmount();
  }
});

for (const layout of ['yanyana', 'kart']) test(`inceleme yalnızca başarılı otomatik geçişte yeni bölümün adını duyurur (${layout})`, async (t) => {
  const { StudioReview } = await import('../src/features/ai/reports/executive/StudioReview.jsx');
  const sections = ['faaliyetler', 'riskler', 'genel_sonuc'].map((kimlik) => ({
    kimlik, bloklar: [{ tur: 'paragraf', parcalar: [{ metin: kimlik }] }]
  }));
  const doc = { bolumler: sections };
  const draft = { kimlik: 'inceleme', durum: 'taslak', surum: 1, incelemeSurumu: 1, ozgun: doc, iddialar: [], kanitlar: [],
    bolumler: sections.map(({ kimlik }, index) => ({ kimlik, baslik: ['Faaliyetler', 'Riskler', 'Sonuç'][index], incelendi: false, aciklamalar: [] })) };
  let saved = Promise.withResolvers();
  // Bölüm değişince başlık yeniden kurulur; ölçü bu yüzden ögeye değil kimliğe bağlanır.
  const measure = window.Element.prototype.getBoundingClientRect;
  t.mock.method(window.Element.prototype, 'getBoundingClientRect', function olcu() {
    return this.id === 'ers-review-section-title' ? { top: -420, bottom: -400 } : measure.call(this);
  });
  let confirmed;
  const view = mountDom(StudioReview, { layout, draft, doc, onReviewed: (id, value, version, accept) => {
    if (confirmed) accept(confirmed);
    return saved.promise;
  } });
  const status = () => view.host.querySelector('.ers-visually-hidden[role="status"]').textContent;
  const section = () => view.host.querySelector('#ers-review-section-title').textContent;
  try {
    view.host.style.overflowY = 'auto';
    view.host.getBoundingClientRect = () => ({ top: 0, bottom: 900 });
    // Liste görünür taşar; yana kayan öge bölüm şeridinin kendisidir.
    Object.defineProperties(view.host.querySelector('.ers-review-nav ol'), { scrollWidth: { value: 470 }, clientWidth: { value: 150 } });
    const outline = view.host.querySelector('.ers-review-nav');
    Object.defineProperties(outline, { scrollWidth: { value: 480 }, clientWidth: { value: 160 } });
    outline.getBoundingClientRect = () => ({ left: 0, right: 160 });
    outline.querySelectorAll('button')[1].getBoundingClientRect = () => ({ left: 160, right: 320 });
    view.host.scrollTop = 650;
    click(button('Bu bölümü inceledim', view.host));
    await act(async () => saved.resolve(false));
    assert.equal(section(), 'Faaliyetler');
    assert.equal(status(), '');
    assert.equal(view.host.scrollTop, 650);
    assert.equal(document.activeElement, button('Bu bölümü inceledim', view.host));

    saved = Promise.withResolvers();
    click(button('Bu bölümü inceledim', view.host));
    await act(async () => saved.resolve(true));
    assert.equal(section(), 'Riskler');
    assert.equal(status(), 'Sıradaki bölüm: Riskler');
    assert.equal(view.host.scrollTop, 230);
    assert.equal(outline.scrollLeft, 160);
    assert.ok(!outline.contains(document.activeElement));
    assert.equal(document.activeElement.id, 'ers-review-section-title');

    saved = Promise.withResolvers();
    click(button('Bu bölümü inceledim', view.host));
    click([...view.host.querySelectorAll('.ers-review-item')].at(-1));
    await act(async () => saved.resolve(true));
    assert.equal(section(), 'Sonuç');
    assert.equal(status(), '');
    assert.equal(view.host.scrollTop, 230);

    confirmed = draft.bolumler.map((item, index) => ({ ...item, incelendi: index < 2 }));
    click(view.host.querySelector('.ers-review-item'));
    const reviewButton = button('Bu bölümü inceledim', view.host);
    reviewButton.focus();
    await act(async () => click(reviewButton));
    assert.equal(section(), 'Sonuç', 'Sunucuda incelenmiş ikinci bölüm yeniden açılmaz');
    assert.equal(status(), 'Sıradaki bölüm: Sonuç');
  } finally { view.unmount(); }
});

test('kanıt geçersizleşince inceleme yerel anlatıya eski beyan veya onay bağlamaz', async () => {
  const { StudioReview } = await import('../src/features/ai/reports/executive/StudioReview.jsx');
  const kimlik = 'yonetici_degerlendirmesi';
  const doc = (metin) => ({ bolumler: [{ kimlik, bloklar: [{ tur: 'paragraf', parcalar: [{ metin }] }] }] });
  const saved = doc('Modelin kayıtlı beyanı');
  const draft = { kimlik: 'inceleme', durum: 'onaylandi', surum: 1, incelemeSurumu: 1, belge: saved, ozgun: saved, kanitlar: [],
    iddialar: [{ bolum: kimlik, alinti: 'Modelin kayıtlı beyanı' }],
    bolumler: [{ kimlik, baslik: 'Yönetici Değerlendirmesi', incelendi: true, duzenlendi: false, aciklamalar: [] }] };
  const view = mountDom(StudioReview, { draft, doc: doc('Yöneticinin kayıt bekleyen metni'), readOnly: true, invalid: { kind: 'recheck' } });
  try {
    assert.equal(view.host.querySelector('.ers-review-kicker').textContent, 'Yönetici düzenledi · Kaydedilmedi');
    assert.equal(view.host.querySelector('[role="progressbar"]').getAttribute('aria-valuenow'), '0');
    assert.equal(view.host.querySelector('.ers-claims'), null);
    assert.equal(view.host.querySelector('#ers-approval-title').textContent, 'Geçerli onay yok');
    assert.match(view.host.querySelector('.ers-review-text').textContent, /Yöneticinin kayıt bekleyen metni/u);
  } finally { view.unmount(); }
});

test('dar anahattan Bul açıldığında anahat kapanır ve Escape görünür düğmeye döner', () => {
  const section = { kimlik: 'riskler', bloklar: [{ tur: 'paragraf', parcalar: [{ metin: 'Risk özeti' }] }] };
  const draft = { rapor: {}, sunum: { kartlar: [], kaynakNotu: '' }, iddialar: [], kanitlar: [],
    bolumler: [{ kimlik: 'riskler', baslik: 'Riskler', kanitlar: [], aciklamalar: [] }] };
  let view;
  try {
    view = mountDom(StudioWorkspace, { draft, doc: { sema: RICH_TEXT_SCHEMA, bolumler: [section] }, onDocChange() {}, outlineOverlay: true });
    const toggle = button('Anahattı göster', view.host);
    click(toggle);
    const outline = view.host.querySelector('.ers-outline');
    assert.ok(outline.contains(document.activeElement));
    assert.ok(key('f', document.activeElement, { ctrlKey: true }).defaultPrevented);
    const search = view.host.querySelector('input[type="search"]');
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(document.activeElement, search);
    key('Escape', search);
    assert.equal(document.activeElement, toggle);
  } finally {
    view?.unmount();
  }
});

test('değişiklik yapmayan öneri incelemeyi düşürmez ve öneri hazırlanırken odak pencerede kalır', async (t) => {
  const section = { kimlik: 'riskler', bloklar: [{ tur: 'paragraf', parcalar: [{ metin: 'Risk özeti' }] }] };
  const doc = { sema: RICH_TEXT_SCHEMA, bolumler: [section] };
  const draft = { kimlik: 'taslak', surum: 1, rapor: {}, model: { kalanDuzeltme: 1 }, sunum: { kartlar: [], kaynakNotu: '' },
    iddialar: [], kanitlar: [], belge: doc, bolumler: [{ kimlik: 'riskler', baslik: 'Riskler', kanitlar: [], aciklamalar: [], incelendi: true }] };
  const reply = Promise.withResolvers();
  const messages = [];
  t.mock.method(globalThis, 'fetch', () => reply.promise);
  let view;
  try {
    view = mountDom(StudioWorkspace, { draft, doc, flushSave: async () => draft, onRefinementQuota() {},
      announce: (message) => messages.push(message), onDocChange: () => assert.fail('Aynı metin için kayıt başlatılmamalı') });
    click(button('Bilgin ile düzenle', view.host));
    await act(async () => click(button('Öneri iste', view.host)));
    assert.equal(document.activeElement, button('İptal et', view.host));
    await act(async () => reply.resolve(Response.json({ oneri: {
      bolumAnahtari: richTextSectionKey(section), oneri: { paragraflar: ['Risk özeti'] }, model: { kalanDuzeltme: 0 }
    } })));
    assert.equal(document.activeElement.textContent, 'Öneriyi karşılaştır');
    click(button('Öneriyi uygula', view.host));
    assert.ok(view.host.querySelector('.ers-badge.is-reviewed'));
    assert.equal(messages.at(-1), 'Öneri bölümde bir değişiklik yapmadı.');
  } finally {
    view?.unmount();
  }
});

test('Word indirme iptal ve onay denetimi sırasında yeni isteği önler ve klavye odağını korur', async () => {
  const { StudioDownload } = await import('../src/features/ai/reports/executive/StudioDownload.jsx');
  const draft = { durum: 'onaylandi', yapilandirma: { istek: {}, sunum: { kapak: 'koyu', gorseller: 'temel' } }, rapor: {}, bolumler: [], model: { profil: 'Dengeli', yazimCagrisi: 2, duzeltmeCagrisi: 1 } };
  const response = Promise.withResolvers();
  let recheck;
  let requests = 0;
  const view = mountDom(StudioDownload, { draft, onDownload: ({ onApprovalRecheck }) => {
    requests += 1;
    recheck = onApprovalRecheck;
    return response.promise;
  } });
  try {
    assert.match(view.host.textContent, /Dengeli · yazım 2, düzeltme 1/u, 'yeniden yazım özette sayılır');
    const download = button('Word belgesini indir', view.host);
    click(download);
    assert.equal(document.activeElement, download);
    assert.equal(download.getAttribute('aria-disabled'), 'true');
    act(recheck);
    assert.match(download.textContent, /onayı denetleniyor/u);
    click(button('İndirmeyi iptal et', view.host));
    assert.equal(document.activeElement, download);
    assert.equal(download.getAttribute('aria-disabled'), 'true');
    click(download);
    assert.equal(requests, 1);
    await act(async () => response.resolve({ ok: false, message: 'İptal' }));
    assert.equal(download.getAttribute('aria-disabled'), null);
    assert.equal(document.activeElement, download);
    assert.doesNotMatch(view.host.textContent, /İptal/u);
  } finally { view.unmount(); }
});

test('kanıt bağları yetkili görev adlarını kullanır ve geçmişte İstanbul zamanı ile satır odağı korunur', async (t) => {
  const previousZone = process.env.TZ;
  process.env.TZ = 'America/Los_Angeles';
  const section = { kimlik: 'riskler', bloklar: [{ tur: 'paragraf', parcalar: [{ metin: 'Risk özeti' }] }] };
  const history = Promise.withResolvers();
  const draft = { rapor: {}, sunum: { kartlar: [], kaynakNotu: '' }, surum: 2, iddialar: [],
    kanitlar: [{ kimlik: 'E1', tur: 'gorev', baslik: 'Uygulama', isaretler: [], bagimliliklar: { oncul: ['E2'], ardil: ['E3'] } },
      { kimlik: 'E2', tur: 'gorev', baslik: 'Ön tasarım', isaretler: [] }],
    bolumler: [{ kimlik: 'riskler', baslik: 'Riskler', kanitlar: ['E1'], aciklamalar: [] }],
    revizyonlar: [{ surum: 1, an: '2026-11-09T05:30:00Z', bolumler: [], neden: 'olusturma' }]
  };
  let attempts = 0;
  function Fixture() {
    const [restoring, setRestoring] = React.useState(false);
    return React.createElement(StudioWorkspace, { draft, doc: { sema: RICH_TEXT_SCHEMA, bolumler: [section] }, restoring, readOnly: restoring,
      onDocChange() {}, async onRestore() {
        attempts += 1;
        setRestoring(true);
        await history.promise;
        setRestoring(false);
      } });
  }
  let view;
  t.after(() => {
    if (previousZone === undefined) delete process.env.TZ;
    else process.env.TZ = previousZone;
  });
  try {
    view = mountDom(Fixture);
    const evidence = view.host.querySelector('.ers-evidence-list');
    assert.match(evidence.textContent, /Öncül: E2 · Ön tasarım/u);
    assert.match(evidence.textContent, /Ardıl: E3/u);
    click(button('Geçmiş', view.host));
    assert.equal(view.host.querySelector('time').textContent, '9 Kas 2026 08:30');
    const restore = view.host.querySelector('[aria-label="Sürüm 1 için geri yükleme"]');
    click(restore);
    assert.equal(restore.getAttribute('aria-disabled'), 'true');
    assert.equal(document.activeElement, restore);
    click(restore);
    assert.equal(attempts, 1);
    await act(async () => history.resolve());
    assert.equal(restore.getAttribute('aria-disabled'), null);
    assert.equal(document.activeElement, restore);
  } finally { view?.unmount(); }
});

test('yapılandırma geçersiz metin alanlarını belirtir ve rıza işlemi sırasında denetimleri kilitler', async () => {
  const { mountConfigureStage } = await import('./helpers/studioConfigureHarness.mjs');
  const { defaultStudioConfig } = await import('../src/domain/ai/report/reportStudioConfig.js');
  const config = defaultStudioConfig();
  config.istek.kapsam = { tur: 'projeler', kimlikler: ['PROJE-1'] };
  config.kunye = { baslik: 'Baş\u200Blık', alt_baslik: 'Alt\u200B başlık' };
  config.yazim.yonetici_istegi = 'Metin\u200B';
  const props = { now: Date.now(), initialConfig: config, options: { modeller: [{ kimlik: 'dengeli' }], kapsam: {
    projeler: [{ deger: 'PROJE-1', etiket: 'Birinci proje' }, { deger: 'PROJE-2', etiket: 'İkinci proje' }]
  } } };
  const view = mountConfigureStage(props);
  try {
    const invalidFields = [...view.host.querySelectorAll('[aria-invalid="true"]')];
    assert.equal(invalidFields.length, 3);
    for (const input of invalidFields) {
      assert.match(document.getElementById(input.getAttribute('aria-describedby')).textContent, /Görünmez/u);
    }
    const project = button('Proje ekle', view.host);
    assert.equal(project.disabled, false);
    view.render({ ...props, busy: true });
    assert.equal(project.disabled, true);
    assert.equal(view.host.querySelector('.ers-preset').matches(':disabled'), true);
    assert.equal(view.host.querySelector('.ers-select').matches(':disabled'), true);
    view.render({ ...props, busy: false });
    assert.equal(project.disabled, false);
  } finally { view.unmount(); }
});

test('yapılandırma: yazım modeli açık seçeneklerden seçilir, kapalı seçim raporu oluşturmaz', async () => {
  const { mountConfigureStage } = await import('./helpers/studioConfigureHarness.mjs');
  const { defaultStudioConfig, STUDIO_LABELS, STUDIO_MODEL_CHOICES } = await import('../src/domain/ai/report/reportStudioConfig.js');
  const { startingStudioModel } = await import('../src/features/ai/reports/executive/studioModel.js');
  const config = defaultStudioConfig();
  config.istek.kapsam = { tur: 'ekip', kimlikler: ['tum_ekip'] };
  const modeller = STUDIO_MODEL_CHOICES.map((kimlik) => ({ kimlik, etiket: STUDIO_LABELS.model[kimlik], aciklama: STUDIO_LABELS.modelAciklama[kimlik] }));
  const kapsam = { ekip: [{ deger: 'tum_ekip', etiket: 'Ekibim' }] };
  const view = mountConfigureStage({ now: Date.now(), initialConfig: config, options: { modeller, kapsam } });
  const group = () => [...view.host.querySelectorAll('[role="radiogroup"]')].find((node) => node.querySelector('input[value="dengeli"]') && node.querySelector('input[value="guclu"]'));
  const generate = () => button('Rapor oluştur', view.host);
  try {
    assert.equal(document.getElementById(group().getAttribute('aria-labelledby')).textContent, 'Yazım modeli');
    assert.deepEqual([...group().querySelectorAll('label')].map((label) => label.textContent), ['Hızlı', 'Dengeli', 'Güçlü']);
    assert.equal(group().querySelectorAll('label svg[aria-hidden="true"]').length, 3);
    assert.equal(group().querySelector('input:checked').value, 'dengeli');
    const described = () => document.getElementById(group().getAttribute('aria-describedby')).textContent;
    assert.equal(described(), STUDIO_LABELS.modelAciklama.dengeli);
    click(group().querySelector('input[value="guclu"]'));
    assert.equal(group().querySelector('input:checked').value, 'guclu');
    assert.equal(described(), STUDIO_LABELS.modelAciklama.guclu);
    assert.equal(generate().disabled, false);
    // Kaydedilmiş taslağın modeli artık kurulumda yoksa seçim sessizce değişmez.
    view.render({ now: Date.now(), initialConfig: config, options: { modeller: modeller.slice(0, 2), kapsam } });
    assert.equal(group()?.querySelector('input:checked') ?? null, null);
    assert.equal(generate().disabled, true);
    assert.ok(document.getElementById(generate().getAttribute('aria-describedby')).textContent.includes('Başka bir model seçin'));
  } finally { view.unmount(); }
  // Yeni raporun başlangıcı: varsayılan yoksa açık olan en güçlü seçenek.
  assert.equal(startingStudioModel(modeller), 'dengeli');
  assert.equal(startingStudioModel([modeller[0], modeller[2]]), 'guclu');
  assert.equal(startingStudioModel([modeller[0]]), 'hizli');
  assert.equal(startingStudioModel([]), null);
});

test('yapılandırma tarihleri, proje bilgilerini ve eklerin etkin durumunu ayırır, sınırda metni korur', async () => {
  const { mountConfigureStage } = await import('./helpers/studioConfigureHarness.mjs');
  const { defaultStudioConfig } = await import('../src/domain/ai/report/reportStudioConfig.js');
  const config = defaultStudioConfig();
  config.istek = { ...config.istek, kapsam: { tur: 'projeler', kimlikler: ['A', 'B'] },
    rapor_turu: 'ozel', donem: { baslangic: '2026-11-23', bitis: '2026-11-29' }, ayrinti: 'kapsamli',
    karsilastirma: 'ozel_donem', karsilastirma_donemi: { baslangic: '2026-11-16', bitis: '2026-11-22' } };
  config.sunum.gorseller = 'duzyazi_agirlikli';
  const original = 'Ç'.repeat(194) + ' SONUÇ';
  config.kunye = { alt_baslik: original };
  const title = 'Çok uzun ortak proje adı';
  const options = { yapiBasliklari: { appendixHeading: 'Ek A' }, modeller: [{ kimlik: 'dengeli' }], kapsam: { projeler: [
    { deger: 'A', etiket: title, ust: 'P01', erisim: 'okuma' },
    { deger: 'B', etiket: title, ust: 'P02', erisim: 'kismi' }
  ] } };
  const view = mountConfigureStage({ initialConfig: config, options, now: Date.parse('2026-12-02') });
  try {
    assert.deepEqual([...view.host.querySelectorAll('input[type="date"]')].map((input) => input.getAttribute('aria-label')), [
      'Raporlama dönemi başlangıcı', 'Raporlama dönemi bitişi', 'Karşılaştırma dönemi başlangıcı', 'Karşılaştırma dönemi bitişi'
    ]);
    const chips = [...view.host.querySelectorAll('.ers-token')];
    assert.deepEqual(chips.map((chip) => chip.querySelector('.ers-token-code').textContent), ['P01', 'P02']);
    assert.deepEqual(chips.map((chip) => chip.querySelector('small')?.textContent), [undefined, 'Kısmi']);
    const switches = [...view.host.querySelectorAll('[role="switch"]')];
    const label = (control) => document.getElementById(control.getAttribute('aria-labelledby')).textContent;
    const risk = switches.find((control) => label(control).startsWith('Riskler'));
    const riskName = label(risk);
    const riskDescription = document.getElementById(risk.getAttribute('aria-describedby'));
    const before = riskDescription.textContent;
    click(risk);
    assert.equal(label(risk), riskName);
    assert.notEqual(riskDescription.textContent, before);
    assert.equal(risk.getAttribute('aria-checked'), 'false');
    const appendix = switches.find((control) => label(control) === 'Ekler');
    assert.equal(appendix.disabled, true);
    assert.equal(appendix.getAttribute('aria-checked'), 'false');
    assert.match(view.host.querySelector('.ers-summary').textContent, /Ekler uygulanmaz/u);
    click(appendix);
    assert.equal(appendix.getAttribute('aria-checked'), 'false');
    click(view.host.querySelector('input[value="ayrintili"]'));
    assert.equal(appendix.disabled, false);
    assert.equal(appendix.getAttribute('aria-checked'), 'true');
    assert.match(view.host.querySelector('.ers-summary').textContent, /Ekler, uygun görev varsa/u);
    click(appendix);
    assert.match(view.host.querySelector('.ers-summary').textContent, /Ekler kapalı/u);
    click(view.host.querySelector('input[value="duzyazi_agirlikli"]'));
    click(view.host.querySelector('input[value="ayrintili"]'));
    assert.equal(appendix.getAttribute('aria-checked'), 'false');
    assert.match(view.host.querySelector('.ers-summary').textContent, /Ekler kapalı/u);

    const subtitle = view.host.querySelector('input[placeholder="İsteğe bağlı"]');
    const type = (text, position) => act(() => {
      subtitle.focus();
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(subtitle, text);
      subtitle.setSelectionRange(position, position);
      subtitle.dispatchEvent(new Event('input', { bubbles: true }));
    });
    type('ÖN ' + original, 3);
    assert.equal(subtitle.value, original);
    assert.equal(subtitle.selectionStart, 0);
    assert.match(view.host.textContent, /Karakter sınırına ulaşıldı/u);
    const replacement = 'ÖN ' + original.slice(3);
    type(replacement, 3);
    assert.equal(subtitle.value, replacement);
    assert.equal(subtitle.selectionStart, 3);
    assert.doesNotMatch(view.host.textContent, /Karakter sınırına ulaşıldı/u);
  } finally { view.unmount(); }
});

test('geçmiş reddedilen kaydı açıklar ve geri yüklenen en eski sürüm kalktığında odağı güncele taşır', async () => {
  const section = { kimlik: 'riskler', bloklar: [{ tur: 'paragraf', parcalar: [{ metin: 'Risk özeti' }] }] };
  const doc = { sema: RICH_TEXT_SCHEMA, bolumler: [section] };
  const revision = (surum) => ({ surum, an: '2026-11-09T05:30:00Z', bolumler: [], neden: 'elle' });
  const initial = { belge: doc, surum: 12, rapor: {}, sunum: { kartlar: [], kaynakNotu: '' },
    iddialar: [], kanitlar: [], bolumler: [{ kimlik: 'riskler', baslik: 'Riskler', kanitlar: [], aciklamalar: [] }],
    revizyonlar: Array.from({ length: 12 }, (_, index) => revision(index + 1)) };
  const restore = Promise.withResolvers();
  function Fixture({ failed }) {
    const [draft, setDraft] = React.useState(initial);
    const [restoring, setRestoring] = React.useState(false);
    return React.createElement(StudioWorkspace, { draft, doc, restoring, readOnly: restoring, historyPending: failed,
      historySaveError: failed, onDocChange() {}, async onRestore(surum) {
        assert.equal(surum, 1);
        setRestoring(true);
        await restore.promise;
        setDraft({ ...initial, surum: 13, revizyonlar: [...initial.revizyonlar.slice(1), revision(13)] });
        setRestoring(false);
      } });
  }
  let view;
  try {
    view = mountDom(Fixture, { failed: true });
    click(button('Geçmiş', view.host));
    assert.match(view.host.querySelector('.ers-history').textContent, /düzenlemeyi düzeltin veya geri alın/u);
    assert.equal(button('Sürüm 1 için geri yükleme', view.host).disabled, true);
    view.render({ failed: false });
    click(button('Sürüm 1 için geri yükleme', view.host));
    assert.equal(button('İncelemeye geç', view.host).disabled, true);
    assert.match(view.host.querySelector('.ers-paper-readonly').textContent, /Sürüm geri yükleniyor/u);
    await act(async () => restore.resolve());
    assert.equal(document.activeElement, view.host.querySelector('.ers-history-list .is-current'));
    assert.match(document.activeElement.textContent, /Sürüm 13/u);
    assert.equal(button('İncelemeye geç', view.host).disabled, false);
  } finally {
    view?.unmount();
  }
});

test('kaynak seçimi: yeniden açılan taslakta ek bilgi veya belge değişikliği ayırt edilir', async () => {
  const { studioSourceRequest, studioSourcesDiffer } = await import('../src/features/ai/reports/executive/studioModel.js');
  const selected = { oturum: 'kaynak-oturumu', belgeSayisi: 1, belgeKimlikleri: ['Y1'], ekBilgi: '' };
  const bound = { oturum: selected.oturum, ekBilgi: true, belgeler: [{ kimlik: 'Y1' }] };
  assert.equal(studioSourcesDiffer(selected, bound, null), true, 'taslağın belleğe dönmeyen ek bilgisi eksik kabul edilir');
  assert.equal(studioSourcesDiffer(selected, { ...bound, ekBilgi: false }, null), false);
  assert.equal(studioSourcesDiffer({ ...selected, ekBilgi: 'Yeni karar' }, bound, null), true);
  assert.equal(studioSourcesDiffer({ ...selected, ekBilgi: '  Aynı karar  ' }, bound, 'Aynı karar'), false);
  assert.equal(studioSourcesDiffer({ ...selected, belgeKimlikleri: ['Y2'] }, bound, null), true);
  assert.deepEqual(studioSourceRequest(selected), { oturum: selected.oturum, belgeKimlikleri: ['Y1'] });
  const scoped = { ...selected, belgeOzetleri: [{ kimlik: 'Y1', kapsamAnahtari: 'sayfa:3-3' }] };
  assert.deepEqual(studioSourceRequest(scoped).kapsamlar, ['sayfa:3-3']);
  assert.deepEqual(studioSourceRequest({ ...selected, belgeOzetleri: [{ kimlik: 'Y1' }] }).kapsamlar, [null]);
  const scopedBound = { ...bound, ekBilgi: false, belgeler: scoped.belgeOzetleri };
  assert.equal(studioSourcesDiffer(scoped, scopedBound, null), false);
  assert.equal(studioSourcesDiffer(scoped, { ...scopedBound, belgeler: [{ kimlik: 'Y1', kapsamAnahtari: 'sayfa:2-3' }] }, null), true);
});

test('geç gelen oturum listesi açık seçimi gösterir ve seçim kaldırılınca belge silinmez', async (t) => {
  const { StudioSources } = await import('../src/features/ai/reports/executive/StudioSources.jsx');
  const pending = Promise.withResolvers();
  let elapsed = 1000;
  let lists = 0;
  const commands = [];
  t.mock.method(performance, 'now', () => elapsed);
  t.mock.method(globalThis, 'fetch', (url, init) => {
    commands.push(init.method);
    const session = sourceSession(['Y1'], { kalanMs: 8000 });
    if (url.endsWith('/sources')) return lists++ === 0 ? pending.promise : Promise.resolve(Response.json({ kaynakOturumlari: [session] }));
    return Promise.resolve(Response.json({ kaynakOturumu: session }));
  });
  let selection;
  function Fixture() {
    const [value, onChange] = React.useState({ oturum: null, ekBilgi: 'Kalan not' });
    selection = value;
    return React.createElement(StudioSources, { value, onChange, options: SOURCE_OPTIONS });
  }
  const fixture = mountDom(Fixture);
  try {
    elapsed = 9500;
    await act(async () => pending.resolve(Response.json({ kaynakOturumlari: [sourceSession(['Y1'], { kalanMs: 8000 })] })));
    click(button('Oturumu aç', fixture.host));
    await act(async () => {});
    assert.equal(selection.oturum, SOURCE_SESSION);
    click(button('Oturum seçimini kaldır', fixture.host));
    await act(async () => {});
    assert.equal(selection.oturum, null);
    assert.equal(selection.ekBilgi, 'Kalan not');
    assert.ok(commands.every((method) => method === 'GET'));
  } finally { fixture.unmount(); }
});

test('kaynak alıntısı klavyeyle erişilebilir ve aynı adlı belgenin numarasını gösterir', async () => {
  const { EvidenceItem } = await import('../src/features/ai/reports/executive/StudioVisuals.jsx');
  const fixture = mountDom(() => React.createElement(EvidenceItem, { item: {
    kimlik: 'B4', kaynak: 'Y2', tur: 'kaynak', dosyaTuru: 'pdf', kaynakAdi: 'durum.pdf', konum: 'Sayfa 1', metin: 'Alıntı'
  } }));
  try {
    const quote = fixture.host.querySelector('blockquote');
    assert.equal(quote.tabIndex, 0);
    assert.equal(quote.getAttribute('aria-label'), 'Kaynak alıntısı B4');
    assert.match(fixture.host.textContent, /durum\.pdf · Belge 2/u);
  } finally { fixture.unmount(); }
});

test('inceleme: işaretli ifade dalgalı çizgiyle gösterilir; kart karar, kapatma, odak ve kanıta geçişi destekler', async () => {
  const { StudioReview } = await import('../src/features/ai/reports/executive/StudioReview.jsx');
  const text = 'Kuzey hattında tedarik takvimi ikinci kez gözden geçirildi.';
  const section = { kimlik: 'riskler', bloklar: [{ tur: 'paragraf', parcalar: [
    { metin: 'Kuzey hattında tedarik ' }, { metin: 'takvimi', kalin: true }, { metin: ' ikinci kez gözden geçirildi.' }
  ] }] };
  const sectionIssue = { kimlik: 'S2', bolum: 'riskler', paragraf: 1, metin: 'Sabit açıklama metni.', alinti: 'TAKVİMİ İKİNCİ KEZ', paragrafMetni: text, durum: 'acik', kanitAdaylari: ['B1'] };
  const reportIssue = { kimlik: 'S1', bolum: null, paragraf: null, metin: 'Rapor düzeyi açıklama.', alinti: null, durum: 'acik' };
  const draft = { kimlik: 'inceleme', surum: 3, incelemeSurumu: 4, durum: 'taslak', ozgun: { bolumler: [section] }, iddialar: [],
    kanitlar: [{ kimlik: 'B1', tur: 'kaynak', kaynakAdi: 'Ek belge', metin: 'Sentetik dayanak metni.' }],
    bolumler: [{ kimlik: 'riskler', baslik: 'Riskler', incelendi: true, kanitlar: [], aciklamalar: [] }], sorunluIddialar: [reportIssue, sectionIssue] };
  const kept = [];
  const view = mountDom(StudioReview, { layout: 'kart', draft, doc: { bolumler: [section] }, readOnly: false, onKeepIssue: (...args) => kept.push(args) });
  const hover = async (node) => {
    act(() => node.dispatchEvent(new Event('pointerover', { bubbles: true })));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 220)); });
  };
  try {
    const phrase = view.host.querySelector('.ers-claim-phrase');
    assert.equal(phrase.textContent, 'takvimi ikinci kez', 'alıntı Türkçe harf duyarsız bulunur ve biçimli parçaları aşar');
    assert.equal(phrase.querySelector('strong').textContent, 'takvimi', 'kalın biçim korunur');
    assert.equal(view.host.querySelector('.ers-claim-flag').dataset.ersSorun, 'S2');
    assert.match(view.host.querySelector('.ers-approval-checks').textContent, /2 işaretli ifade için karar bekleniyor/u);
    assert.equal(button('Raporu onayla', view.host).disabled, true);
    assert.equal(document.querySelector('.ers-issue-card'), null);

    await hover(phrase);
    const card = document.querySelector('.ers-issue-card');
    assert.ok(card, 'kart açılır');
    assert.equal(card.getAttribute('role'), 'dialog');
    assert.equal(card.getAttribute('aria-modal'), 'false');
    assert.match(card.querySelector('.rich-tip-head').textContent, /Dayanağı doğrulanamayan ifade.*İşaret 2 \/ 2/u);
    assert.equal(card.querySelector('.ers-issue-card-reason').textContent, 'Sabit açıklama metni.');
    assert.equal(card.querySelector('blockquote').textContent, 'TAKVİMİ İKİNCİ KEZ');
    assert.match(card.textContent, /Ne yapabilirsiniz\?.*Düzeltin, niteleyin ya da kaldırın.*kendiliğinden kapatmaz.*Kanıtla karşılaştırın/u);
    assert.match(card.textContent, /Word belgesine yazılmaz/u);
    click(button('İnceledim, kararımı verdim', card));
    assert.deepEqual(kept, [['S2', true, 3]]);

    key('Escape', document.body);
    assert.equal(document.querySelector('.ers-issue-card'), null, 'Esc kartı kapatır');
    await hover(phrase);
    assert.equal(document.querySelector('.ers-issue-card'), null, 'kapatılan kart aynı etkileşimde yeniden açılmaz');
    act(() => phrase.dispatchEvent(new Event('pointerout', { bubbles: true })));
    await hover(phrase);
    assert.ok(document.querySelector('.ers-issue-card'), 'imleç ayrılıp dönünce kart yeniden açılır');

    // Korunan kayıt: kart kararı ve geri alma düğmesini gösterir.
    view.render({ layout: 'kart', draft: { ...draft, sorunluIddialar: [reportIssue, { ...sectionIssue, durum: 'korundu', korunmaAni: '2026-12-07T07:00:00.000Z' }] }, doc: { bolumler: [section] }, readOnly: false, onKeepIssue: (...args) => kept.push(args) });
    const keptCard = document.querySelector('.ers-issue-card');
    assert.match(keptCard.querySelector('.rich-tip-head').textContent, /İncelendi, karar verildi/u);
    assert.match(keptCard.textContent, /Yönetici inceleme kararı · 7 Ara 2026 10:00\. Bu karar ifadenin doğrulandığı anlamına gelmez/u, 'karar anı İstanbul saatiyle okunur biçimde yazılır');
    click(button('Kararı geri al', keptCard));
    assert.deepEqual(kept.at(-1), ['S2', false, 3]);
    assert.equal(view.host.querySelector('.ers-claim-phrase').className, 'ers-claim-phrase is-korundu');

    const show = button('Metinde göster', view.host);
    click(show);
    const ownCard = () => document.querySelector('.ers-issue-card');
    assert.ok(document.activeElement === ownCard(), 'odağı kart devralır');
    act(() => button('Kararı geri al', ownCard()).focus());
    key('Escape');
    assert.equal(ownCard(), null);
    assert.ok(document.activeElement === show, 'Escape odağı tetikleyiciye geri verir');

    click(show);
    click(button('Bölüm kanıtları', ownCard()));
    assert.equal(ownCard(), null);
    assert.equal(document.activeElement.getAttribute('aria-expanded'), 'true');
    assert.match(document.activeElement.textContent, /Kanıt ve kaynaklar \(1\)/u);
    assert.match(view.host.textContent, /İşaretli ifadeler için kanıt adayları.*Sentetik dayanak metni/u);

    click(show);
    const viewportHeight = window.innerHeight;
    Object.defineProperty(ownCard(), 'offsetHeight', { value: 224 });
    view.host.querySelector('.ers-claim-phrase').getBoundingClientRect = () => ({ top: 640, bottom: 656, left: 16, width: 80 });
    try {
      window.innerHeight = 240;
      await act(async () => {
        window.dispatchEvent(new Event('resize'));
        await new Promise((resolve) => requestAnimationFrame(resolve));
      });
      assert.equal(ownCard().style.top, '8px', 'daralan görünümde aşağıda kalan ifade kartı ekranın dışına taşımaz');
    } finally {
      window.innerHeight = viewportHeight;
    }

    const touch = new Event('pointerdown', { bubbles: true });
    Object.defineProperty(touch, 'pointerType', { value: 'touch' });
    act(() => view.host.querySelector('.ers-review-card-head').dispatchEvent(touch));
    assert.equal(ownCard(), null);
    assert.equal(kept.length, 2, 'kanıta gitmek ve kapatmak karar vermez');
  } finally { view.unmount(); }
  assert.equal(document.querySelector('.ers-issue-card'), null, 'bileşen kaldırılınca kart da kalkar');
});

test('İncelemede açık ve incelenmiş kayıtlar listede kalır, yalnız güvenilir alıntıların hedefi gösterilir', async () => {
  const { StudioReview } = await import('../src/features/ai/reports/executive/StudioReview.jsx');
  const same = 'Kuzey hattında tedarik takvimi gözden geçirildi.';
  const third = 'Üçüncü paragraf iki ayrı kayıt taşır.';
  const highlight = 'Alfa tamamlandı. Beta gecikti.';
  const section = { kimlik: 'riskler', one_cikan_tespit: highlight, bloklar: [same, same, third].map((metin, index) => ({ tur: index === 2 ? 'alt_baslik' : 'paragraf', parcalar: [{ metin }] })) };
  const issue = (kimlik, fields) => ({ kimlik, bolum: 'riskler', metin: `Açıklama ${kimlik}.`, alinti: null, durum: 'acik', ...fields });
  const issues = [
    issue('S1', { paragraf: 2, paragrafMetni: same, alinti: 'takvimi' }),
    issue('S2', { paragraf: 3, paragrafMetni: third, alinti: 'iki ayrı' }),
    issue('S3', { paragraf: 3, paragrafMetni: third, alinti: 'kayıt taşır' }),
    issue('S4', { paragraf: 3, paragrafMetni: third, durum: 'korundu', korunmaAni: '2026-12-07T07:00:00.000Z' }),
    issue('S5', { paragraf: 'one_cikan_tespit', alinti: 'Alfa tamamlandı', durum: 'korundu' }),
    issue('S6', { bolum: 'oncelikler', paragraf: null }),
    issue('S7', { paragraf: 'one_cikan_tespit', alinti: 'Beta gecikti' })
  ];
  const draft = { kimlik: 'inceleme', surum: 3, incelemeSurumu: 4, durum: 'taslak', ozgun: { bolumler: [section] }, iddialar: [], kanitlar: [], sorunluIddialar: issues,
    bolumler: [{ kimlik: 'riskler', baslik: 'Riskler', incelendi: true, kanitlar: [], aciklamalar: [] }, { kimlik: 'oncelikler', baslik: 'Öncelikler', incelendi: false, kanitlar: [], aciklamalar: [] }] };
  const view = mountDom(StudioReview, { draft, doc: { bolumler: [section, { kimlik: 'oncelikler', bloklar: [] }] }, readOnly: false, onKeepIssue: () => {} });
  const target = (id) => view.host.querySelector(`[data-ers-sorun-hedef="${id}"]`);
  try {
    const paragraphs = [...view.host.querySelectorAll('.ers-review-text .ers-prose :is(p, h5)')];
    assert.equal(paragraphs[0].className, '', 'özdeş paragraflardan hiçbiri tahminle işaretlenmez');
    assert.equal(paragraphs[1].className, '');
    assert.equal(target('S1'), null, 'belirsiz kayıt yalnızca listede kalır');
    assert.equal(paragraphs[2].dataset.ersSorun, 'S2 S3 S4', 'aynı paragraftaki bütün kayıtlar korunur');
    assert.equal(paragraphs[2].className, 'ers-subheading ers-claim-flag is-acik is-whole');
    assert.equal(target('S4'), paragraphs[2], 'alıntısız kayıt alt başlığın kendisini hedefler');
    assert.equal(target('S2').textContent, 'iki ayrı');
    assert.equal(target('S3').textContent, 'kayıt taşır');
    assert.ok(target('S3').classList.contains('is-acik'));
    const highlighted = target('S5');
    assert.equal(highlighted.textContent, 'Alfa tamamlandı');
    assert.equal(target('S7').textContent, 'Beta gecikti', 'açık tespit ayrı ifadeyi hedefler');
    assert.equal(highlighted.closest('.ers-review-highlight').className, 'ers-review-highlight ers-claim-flag is-acik');
    // Metni boş, incelenmeyecek bölümün kaydı rapor düzeyindeki listede görünür ve karar verilebilir.
    const reportList = view.host.querySelector('[aria-label="Belgenin geneli: doğrulanamayan ifadeler"]');
    assert.match(reportList.textContent, /Açıklama S6\./u);
    assert.ok(button('İnceledim, kararımı verdim', reportList));

    const sectionList = view.host.querySelector('[aria-label="Riskler: doğrulanamayan ifadeler"]');
    for (const id of ['S3', 'S5', 'S7']) {
      const item = [...sectionList.querySelectorAll('li')].find((node) => node.textContent.includes(`Açıklama ${id}.`));
      click(button('Metinde göster', item));
      assert.equal(document.querySelector('.ers-issue-card .ers-issue-card-reason').textContent, `Açıklama ${id}.`, `${id} kendi kartını açar`);
    }
    key('Escape');
    act(() => target('S5').dispatchEvent(new Event('pointerover', { bubbles: true })));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 220)); });
    assert.equal(document.querySelector('.ers-issue-card .ers-issue-card-reason').textContent, 'Açıklama S5.');
  } finally { view.unmount(); }
});

test('İncelemede örtüşen kayıtların süslemesi kalkar, her kayıt için yönetici kararı verilebilir', async () => {
  const { ClaimIssueList, ClaimTextBlock, claimIssueFlags } = await import('../src/features/ai/reports/executive/StudioVisuals.jsx');
  const metin = 'test cihazı teslimi iki hafta gecikti. Son ifade.';
  const issues = ['test cihazı teslimi iki hafta gecikti', 'test cihazı teslimi iki hafta', 'teslimi iki hafta gecikti', 'Son ifade'].map((alinti, index) =>
    ({ kimlik: `S${index + 1}`, bolum: 'riskler', paragraf: 1, alinti, durum: 'acik', metin: 'İnceleme gerekiyor.' }));
  issues.push({ ...issues[3], kimlik: 'S5', paragraf: null, alinti: 'test cihazı' });
  const onKeep = [];
  const view = mountDom(() => React.createElement(React.Fragment, null,
    React.createElement(ClaimIssueList, { issues, label: 'Riskler', saved: true, onKeep: (id) => onKeep.push(id) }),
    React.createElement(ClaimTextBlock, { runs: [{ metin }], flags: claimIssueFlags(issues) })
  ), {});
  try {
    assert.deepEqual([...view.host.querySelectorAll('[data-ers-sorun-hedef]')].map((node) => node.dataset.ersSorunHedef), ['S4']);
    assert.equal(view.host.querySelector('p.ers-claim-flag').textContent, metin);
    await act(async () => view.host.querySelectorAll('.ers-claim-issue button').forEach(click));
    assert.deepEqual(onKeep, ['S1', 'S2', 'S3', 'S4', 'S5']);
  } finally { view.unmount(); }
});

test('Açık yerleşim kararı başka taslağın aynı kısa kimliğine taşınmaz', async () => {
  const { StudioStructure } = await import('../src/features/ai/reports/executive/StudioStructure.jsx');
  const { defaultStudioConfig } = await import('../src/domain/ai/report/reportStudioConfig.js');
  const { addCustomStructureSection, setSourceDecision } = await import('../src/features/ai/reports/executive/studioStructureModel.js');
  const config = (baslik) => setSourceDecision(addCustomStructureSection(defaultStudioConfig(), { baslik }).config, 'Y0', 'ata', ['riskler']);
  const props = { config: config('Bütçe'), configurationDraftId: 'butce', loadingDraft: true, onChange: () => assert.fail('Geçersiz karar uygulanamaz.') };
  const view = mountDom(StudioStructure, { ...props, availability: { sourceItems: [{ kimlik: 'Y0', ad: 'Ek bilgi' }] } });
  try {
    assert.ok([...view.host.querySelectorAll('button[data-ers-focus$=":asagi"]')].every((node) => node.disabled));
    assert.equal(view.host.querySelector('button[data-ers-focus="riskler:dahil"]').disabled, true);
    props.loadingDraft = false;
    view.render({ ...props, availability: { sourceItems: [{ kimlik: 'Y0', ad: 'Ek bilgi' }] } });
    click(view.host.querySelector('button[data-ers-focus="riskler:dahil"]'));
    const panel = view.host.querySelector('.ers-structure-resolve');
    assert.ok(panel);
    click([...panel.querySelectorAll('label')].find((node) => node.textContent.includes('Başka bölüme ata')).querySelector('input'));
    const select = panel.querySelector('select');
    act(() => {
      select.value = 'ozel_1';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const apply = button('Uygula ve bölümü kapat', panel);
    assert.equal(apply.disabled, false);
    view.render({ ...props, invalidNote: true });
    assert.match(panel.textContent, /Ek bilgi \(düzeltme bekliyor\)/u);
    assert.equal(apply.disabled, false, 'Geçici not hatası hedef kimliğini değiştirmez.');
    click([...panel.querySelectorAll('label')].find((node) => node.textContent.includes('Rapora dahil etme')).querySelector('input'));
    assert.equal(apply.disabled, false);
    view.render({ ...props, config: config('Hizmetler'), configurationDraftId: 'hizmetler', invalidNote: true, loadingDraft: false });
    assert.equal(view.host.querySelector('.ers-structure-resolve'), null);
    click(view.host.querySelector('button[data-ers-focus="riskler:dahil"]'));
    const replacement = view.host.querySelector('.ers-structure-resolve');
    assert.equal(replacement.querySelector('input:checked'), null);
    assert.equal(button('Uygula ve bölümü kapat', replacement).disabled, true);
    assert.ok([...view.host.querySelectorAll('button[data-ers-focus$=":asagi"]')].some((node) => !node.disabled));
  } finally { view.unmount(); }
});

test('Özel bölüm kaldırma paneli aynı kısa kimliği kullanan başka taslağa taşınmaz', async () => {
  const { StudioStructure } = await import('../src/features/ai/reports/executive/StudioStructure.jsx');
  const { defaultStudioConfig } = await import('../src/domain/ai/report/reportStudioConfig.js');
  const { addCustomStructureSection, setSourceDecision } = await import('../src/features/ai/reports/executive/studioStructureModel.js');
  const config = (baslik) => setSourceDecision(addCustomStructureSection(defaultStudioConfig(), { baslik }).config, 'Y0', 'ata', ['ozel_1']);
  const props = { config: config('Bütçe'), configurationDraftId: 'butce', loadingDraft: true,
    availability: { sourceItems: [{ kimlik: 'Y0', ad: 'Ek bilgi' }] }, onChange: () => assert.fail('Bekleyen kaldırma uygulanamaz.') };
  const view = mountDom(StudioStructure, props);
  try {
    assert.equal(view.host.querySelector('button[data-ers-focus="ozel_1:kaldir"]').disabled, true);
    view.render({ ...props, loadingDraft: false });
    click(view.host.querySelector('button[data-ers-focus="ozel_1:kaldir"]'));
    const panel = view.host.querySelector('.ers-structure-resolve');
    assert.ok(panel);
    click([...panel.querySelectorAll('label')].find((node) => node.textContent.includes('Rapora dahil etme')).querySelector('input'));
    assert.equal(button('Uygula ve bölümü kaldır', panel).disabled, false);
    view.render({ ...props, config: config('Hizmetler'), configurationDraftId: 'hizmetler', loadingDraft: false });
    assert.equal(view.host.querySelector('.ers-structure-resolve'), null);
    assert.equal(view.host.querySelector('button[data-ers-focus="ozel_1:kaldir"]').disabled, false);
  } finally { view.unmount(); }
});

test('İşaret kartı uygulama içi hareket tercihini ve salt okunur geçişte odağı korur', async () => {
  const { ClaimIssueHover } = await import('../src/features/ai/reports/executive/StudioVisuals.jsx');
  const issue = { kimlik: 'S1', durum: 'acik', bolum: 'riskler', metin: 'Açıklama.' };
  const hareket = [];
  function Fixture({ readOnly }) {
    const scopeRef = React.useRef(null);
    const controlRef = React.useRef(null);
    return React.createElement('div', { ref: scopeRef },
      React.createElement('span', { 'data-ers-sorun-hedef': 'S1' }, 'İşaretli ifade'),
      React.createElement('button', { type: 'button', onClick: (event) => controlRef.current.reveal('S1', { trigger: event.currentTarget }) }, 'Metinde göster'),
      React.createElement(ClaimIssueHover, { scopeRef, controlRef, readOnly, saved: true, onKeep: () => {}, issues: [issue] }));
  }
  const view = mountDom(Fixture, { readOnly: false });
  try {
    view.host.querySelector('[data-ers-sorun-hedef]').scrollIntoView = ({ behavior }) => hareket.push(behavior);
    click(button('Metinde göster', view.host));
    await act(async () => { document.body.classList.add('reduce-motion'); });
    click(button('Metinde göster', view.host));
    assert.deepEqual(hareket, ['smooth', 'instant']);
    const card = document.querySelector('.ers-issue-card');
    act(() => button('İnceledim, kararımı verdim', card).focus());
    view.render({ readOnly: true });
    assert.equal(document.activeElement, button('Açıklama kartını kapat', card));
  } finally {
    view.unmount();
    document.body.classList.remove('reduce-motion');
  }
});

test('İmleç işaretli ifadeden ayrıldığında bekleyen kart açılmaz', async () => {
  const { ClaimIssueHover } = await import('../src/features/ai/reports/executive/StudioVisuals.jsx');
  function Fixture() {
    const scopeRef = React.useRef(null);
    return React.createElement('div', { ref: scopeRef },
      React.createElement('span', { 'data-ers-sorun-hedef': 'S1' }, 'İşaretli ifade'),
      React.createElement('span', { id: 'isaretsiz' }, 'Başka ifade'),
      React.createElement(ClaimIssueHover, { scopeRef, readOnly: true, issues: [{ kimlik: 'S1', durum: 'acik' }] }));
  }
  const view = mountDom(Fixture);
  const choose = (selector) => act(() => {
    const selection = document.getSelection();
    selection.collapse(view.host.querySelector(selector).firstChild, 1);
    document.dispatchEvent(new Event('selectionchange'));
  });
  try {
    choose('[data-ers-sorun-hedef]');
    choose('#isaretsiz');
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 350)); });
    assert.equal(document.querySelectorAll('.ers-issue-card').length, 0);
  } finally { view.unmount(); }
});

test('Düzenle adımında güncel paragraf ve iki ayrı tespit işareti hedeflenir, kanıt odak kipini kapatır', async () => {
  const resizeObserver = globalThis.ResizeObserver;
  const clientRects = window.Range.prototype.getClientRects;
  const boundingRect = window.Range.prototype.getBoundingClientRect;
  window.Range.prototype.getClientRects = () => [];
  window.Range.prototype.getBoundingClientRect = () => ({ left: 0, right: 0, top: 0, bottom: 0 });
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  const kimlik = 'yonetici_degerlendirmesi';
  const paragraph = (metin) => ({ tur: 'paragraf', parcalar: [{ metin }] });
  const alfa = 'Alfa teslimat gecikti.';
  const beta = 'Beta teslimat tamamlandı.';
  const saved = { kimlik, one_cikan_tespit: 'Alfa tamamlandı. Beta gecikti.', bloklar: [paragraph('Giriş.'), paragraph(alfa), paragraph(beta)] };
  const issue = (id, fields) => ({ kimlik: id, bolum: kimlik, durum: 'acik', metin: `Açıklama ${id}.`, ...fields });
  const issues = [
    issue('S1', { paragraf: 2, guncelParagraflar: [2], paragrafMetni: alfa, alinti: 'teslimat' }),
    issue('S2', { paragraf: 'one_cikan_tespit', alinti: 'Alfa tamamlandı', durum: 'korundu' }),
    issue('S3', { paragraf: 'one_cikan_tespit', alinti: 'Beta gecikti' })
  ];
  const belge = { sema: RICH_TEXT_SCHEMA, bolumler: [saved] };
  const doc = { sema: RICH_TEXT_SCHEMA, bolumler: [{ ...saved, bloklar: saved.bloklar.slice(1) }] };
  const draft = { rapor: {}, sunum: { kartlar: [], kaynakNotu: '' }, iddialar: [], kanitlar: [],
    belge, sorunluIddialar: issues, bolumler: [{ kimlik, baslik: 'Yönetici Değerlendirmesi', kanitlar: [], aciklamalar: [] }] };
  const view = mountDom(StudioWorkspace, { draft, doc, documentSaved: true, documentEpoch: 1, onDocChange: () => {} });
  const show = (id) => button('Metinde göster', [...view.host.querySelectorAll('.ers-claim-issue')].find((item) => item.textContent.includes(`Açıklama ${id}.`)));
  const card = () => document.querySelector('.ers-issue-card');
  try {
    const marked = view.host.querySelector('[data-ers-sorun-hedef="S1"]');
    assert.equal(marked.closest('p').textContent, alfa);
    let scrolled = false;
    marked.scrollIntoView = () => { scrolled = true; };
    click(show('S1'));
    assert.equal(scrolled, true);
    assert.equal(card().querySelector('blockquote').textContent, 'teslimat');
    key('Escape');
    assert.ok(document.activeElement === show('S1'), 'Escape taşınan işaretin tetikleyicisine döner');

    const highlighted = view.host.querySelector('.ers-highlight');
    assert.ok(highlighted.classList.contains('is-acik'));
    assert.match(highlighted.querySelector('#ers-highlight-flag').textContent, /Açıklama S2\. Açıklama S3\./u);
    for (const id of ['S2', 'S3']) {
      click(show(id));
      assert.equal(card().querySelector('.ers-issue-card-reason').textContent, `Açıklama ${id}.`);
      key('Escape');
    }

    click(button('Odak kipi', view.host));
    assert.ok(view.host.querySelector('.ers-workspace.is-focus'));
    click(show('S3'));
    click(button('Bölüm kanıtları', card()));
    await act(async () => { await new Promise((resolve) => requestAnimationFrame(resolve)); });
    assert.equal(card(), null);
    assert.equal(view.host.querySelector('.ers-workspace.is-focus'), null);
    assert.equal(document.activeElement.id, 'ers-ptab-kanit');
  } finally {
    view.unmount();
    window.Range.prototype.getClientRects = clientRects;
    window.Range.prototype.getBoundingClientRect = boundingRect;
    globalThis.ResizeObserver = resizeObserver;
  }
});

test('İşaretin kanıt adayları kendi bölümünün kaynak izinlerine göre görünür', async () => {
  const { StudioReview } = await import('../src/features/ai/reports/executive/StudioReview.jsx');
  const section = { kimlik: 'riskler', bloklar: [{ tur: 'paragraf', parcalar: [{ metin: 'Takvim yeniden değerlendirildi.' }] }] };
  const issue = {
    kimlik: 'S1', bolum: 'riskler', paragraf: 1,
    metin: 'İşaret açıklaması.', alinti: 'Takvim', durum: 'acik', kanitAdaylari: ['E1', 'B1', 'B2']
  };
  const base = {
    kimlik: 'tasinan-iddia', surum: 2, incelemeSurumu: 2, durum: 'taslak', ozgun: { bolumler: [section] }, iddialar: [],
    kanitlar: [
      { kimlik: 'E1', tur: 'turetilmis', etiket: 'Rota kanıt adayı', ozet: 'Kurum içi kayıt.' },
      { kimlik: 'B1', tur: 'kaynak', kaynak: 'Y1', kaynakAdi: 'Birinci ek kaynak', metin: 'Birinci ek bilgi.' },
      { kimlik: 'B2', tur: 'kaynak', kaynak: 'Y2', kaynakAdi: 'İkinci ek kaynak', metin: 'İkinci ek bilgi.' }
    ],
    bolumler: [{ kimlik: 'riskler', baslik: 'Riskler', incelendi: false, kanitlar: [], aciklamalar: [] }], sorunluIddialar: [issue]
  };
  const currentDraft = (kaynaklar) => ({ ...base, yapi: { bolumler: [{ kimlik: 'riskler', kaynaklar }] } });
  const doc = { bolumler: [section] };
  const view = mountDom(StudioReview, { draft: currentDraft(['Y1']), doc, readOnly: true });
  try {
    assert.match(view.host.textContent, /Rota kanıt adayı/u);
    assert.match(view.host.textContent, /Birinci ek bilgi/u);
    assert.doesNotMatch(view.host.textContent, /İkinci ek bilgi/u);
    view.render({ draft: currentDraft([]), doc, readOnly: true });
    assert.match(view.host.textContent, /Rota kanıt adayı/u);
    assert.doesNotMatch(view.host.textContent, /Birinci ek bilgi|İkinci ek bilgi/u);
  } finally { view.unmount(); }
});

test('Normalleştirilmiş yapıştırma yinelendikten sonra geri alındığında özgün imleç yine geri gelir', async (t) => {
  const { useStudioTextEdit } = await import('../src/features/ai/reports/executive/studioTextEdit.js');
  function Field() {
    const [value, setValue] = React.useState('Kale masa');
    const { inputProps } = useStudioTextEdit(value, 80, setValue);
    return React.createElement('input', { 'aria-label': 'Özel başlık', ...inputProps });
  }
  const { host, unmount } = mountDom(Field);
  t.after(unmount);
  const input = host.querySelector('input');
  const setNative = (value) => Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, value);
  const history = (value, inputType) => act(() => {
    setNative(value);
    input.dispatchEvent(new window.InputEvent('input', { bubbles: true, inputType }));
  });
  // Tarayıcıdaki yerel metin ekleme: değer değişir ve insertText türünde giriş olayı yayımlanır.
  document.execCommand = (command, _ui, text) => {
    const target = document.activeElement;
    target.setRangeText(text, target.selectionStart, target.selectionEnd, 'end');
    target.dispatchEvent(new window.InputEvent('input', { bubbles: true, inputType: 'insertText' }));
    return command === 'insertText';
  };
  t.after(() => { delete document.execCommand; });
  act(() => input.focus());
  input.setSelectionRange(4, 4);
  // Birleşen vurgu işareti NFC biçimine çevrilir; yapıştırma yerine normalleştirilmiş metin yazılır.
  const paste = new window.Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(paste, 'clipboardData', { value: { getData: () => '́' } });
  act(() => input.dispatchEvent(paste));
  assert.equal(input.value, 'Kalé masa');

  history('Kale masa', 'historyUndo');
  assert.deepEqual([input.selectionStart, input.selectionEnd], [4, 4], 'ilk geri alma özgün imleci getirir');
  history('Kalé masa', 'historyRedo');
  assert.equal(input.value, 'Kalé masa');
  history('Kale masa', 'historyUndo');
  assert.deepEqual([input.selectionStart, input.selectionEnd], [4, 4], 'yinelemeden sonraki geri alma da özgün imleci getirir');

  // Yeni bir düzenleme bekleyen yineleme kaydını siler; eski kayıt sonraki geçmiş adımlarına uygulanmaz.
  history('Kalé masa', 'historyRedo');
  history('Kalé masaZ', 'insertText');
  input.setSelectionRange(10, 10);
  history('Kalé masa', 'historyUndo');
  assert.equal(input.value, 'Kalé masa');
});

test('IME kullanılmadan sınırı aşan değişiklik reddedilince özgün seçim korunur', async (t) => {
  const { useStudioTextEdit } = await import('../src/features/ai/reports/executive/studioTextEdit.js');
  function Field() {
    const [value, setValue] = React.useState('Kale');
    return React.createElement('input', useStudioTextEdit(value, 4, setValue).inputProps);
  }
  const { host, unmount } = mountDom(Field);
  t.after(unmount);
  const input = host.querySelector('input');
  const apply = (value, caret) => act(() => {
    input.dispatchEvent(new window.InputEvent('beforeinput', { bubbles: true, inputType: 'insertText' }));
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, value);
    input.setSelectionRange(caret, caret);
    input.dispatchEvent(new window.InputEvent('input', { bubbles: true, inputType: 'insertText' }));
  });
  input.focus();
  input.setSelectionRange(1, 3, 'backward');
  apply('K👩‍💻e', 6);
  assert.equal(input.value, 'Kale');
  assert.deepEqual([input.selectionStart, input.selectionEnd, input.selectionDirection], [1, 3, 'backward']);
  apply('Köe', 2);
  assert.equal(input.value, 'Köe');
});

test('sınırı aşan üç öneri tek karar kaydı olarak özetlenir', async () => {
  const { ClaimIssueList } = await import('../src/features/ai/reports/executive/StudioVisuals.jsx');
  const { assembleSectionComponents } = await import('../src/domain/ai/report/reportComponentComposition.js');
  const proposals = Array.from({ length: 15 }, (_, i) => i % 2 === 0 ? { tur: 'alt_baslik', veri: { metin: 'Kayıtlar' } }
    : { tur: i < 6 ? 'madde_listesi' : 'numarali_liste', veri: { ogeler: [{ metin: 'İş', kanitlar: ['E1'] }] } });
  const { bilesenler, sorunlar } = assembleSectionComponents(proposals, { bolum: { kimlik: 'faaliyetler', rol: 'faaliyet_ilerleme' },
    izinli: ['alt_baslik', 'madde_listesi', 'numarali_liste'].map((tur) => ({ tur, en_cok: 8 })), knownRefs: new Set(['E1']), evidencePackage: { kanitlar: [{ id: 'E1', tur: 'gorev' }] } });
  assert.equal(bilesenler.length, 12);
  assert.deepEqual(sorunlar.map(({ kod }) => kod), ['SINIR']);
  const issues = sorunlar.map((issue) => ({ ...issue, durum: 'acik', kimlik: 'S1' }));
  const view = mountDom(() => React.createElement(ClaimIssueList, { issues, label: 'Faaliyetler', saved: true }), {});
  try {
    assert.match(view.host.querySelector('.ers-claim-issues-head').textContent, /1 bileşen kaydı karar bekliyor/u);
  } finally { view.unmount(); }
});

const { useCompositionEditing, ComponentPanel, InsertMenu } = await import('../src/features/ai/reports/executive/StudioComposition.jsx');

test('Bölümler arası taşıma ve geri ekleme, belge iznini ve kullanılan kimlikleri tek işlemde korur', () => {
  const tur = 'madde_listesi';
  const kimlik = 'faaliyetler:madde_listesi.1';
  const bilesen = { kimlik, tur, sahip: 'model', icerik: 'bilesen', kaynaklar: ['B1'],
    veri: { ogeler: [{ metin: 'Teslimat', kanitlar: ['B1'] }] } };
  const sectionIds = ['faaliyetler', 'riskler'];
  const doc = { sema: RICH_TEXT_SCHEMA, bolumler: sectionIds.map((id) => ({ kimlik: id,
    bloklar: ['Bir', 'İki'].map((metin) => ({ tur: 'madde', parcalar: [{ metin }] })) })) };
  const draft = { kimlik: 'taslak', kompozisyon: { bolumler: [] }, kanitlar: [{ tur: 'kaynak', kimlik: 'B1', kaynak: 'Y1' }],
    duzen: { taslakBilesenleri: [{ bolum: 'faaliyetler', bilesen }], kimlikler: [kimlik, 'riskler:vurgu_kutusu.99'],
      izinler: sectionIds.map((bolum) => ({ bolum, izinli: [{ tur, en_cok: 4 }, { tur: 'vurgu_kutusu', en_cok: 2 }] })) },
    yapi: { bolumler: [{ kimlik: 'faaliyetler', kaynaklar: ['Y1'] }, { kimlik: 'riskler', kaynaklar: [] }] } };
  const docRef = { current: doc };
  const changes = [];
  const notices = [];
  const props = { draft, doc, docRef, readOnly: false, announce: (text) => notices.push(text),
    emitDocument(next) { changes.push(next); docRef.current = next; } };
  const view = mountComponent(useCompositionEditing, props);
  const spec = { tur, kaynak: { tur: 'taslak', bilesen: kimlik } };
  assert.equal(view.output.moveToSection(kimlik, 'riskler'), null);
  assert.match(notices.at(-1), /dayanak/u);
  assert.equal(view.output.insert('riskler', { tur: 'vurgu_kutusu', kaynak: { tur: 'yonetici', nitelik: 'bilgi', metin: 'Not' } }, 0), null);
  assert.match(notices.at(-1), /kimliği kalmadı/u);
  assert.equal(changes.length, 0);
  assert.equal(docRef.current, doc);
  view.output.remove(kimlik);
  assert.equal(view.output.insert('riskler', spec, 1), null);
  assert.equal(changes.length, 1);
  assert.equal(view.output.insert('faaliyetler', spec, 1), kimlik);
  assert.equal(view.output.layoutOf(docRef.current.bolumler[0])[0].konum, 2);
  const yapi = { bolumler: sectionIds.map((id) => ({ kimlik: id, kaynaklar: ['Y1'] })) };
  view.render({ ...props, doc: docRef.current, draft: { ...draft, yapi } });
  const moved = view.output.moveToSection(kimlik, 'riskler', 1);
  assert.equal(moved, 'riskler:madde_listesi.1');
  assert.equal(changes.length, 3);
  assert.deepEqual(docRef.current.bolumler[0].bilesenler, []);
  assert.equal(docRef.current.bolumler[1].bilesenler[0].konum, 2);
  assert.equal(view.output.moveToSection(moved, 'faaliyetler'), 'faaliyetler:madde_listesi.2');
  assert.equal(changes.length, 4);
  view.unmount();
});

test('Ekleme reddedildiğinde ve sürüm çakışmasında not korunur, menü odağı kayıtla sıfırlanmaz', () => {
  let attempts = 0;
  const editing = { readOnly: false, capacityProblem: () => null, removedDrafts: [], insert() { attempts += 1; return null; } };
  const props = { editing, sections: [], adding: { sectionId: 'riskler', konum: 0, tur: 'vurgu_kutusu' },
    onAddingDone: () => assert.fail('Başarısız işlem formu kapatmamalı') };
  const panel = mountDom(ComponentPanel, props);
  try {
    const field = panel.host.querySelector('textarea');
    act(() => {
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(field, 'Öncelikli karar');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    click(button('Ekle', panel.host));
    assert.equal(attempts, 1);
    panel.render({ ...props, editing: { ...editing, readOnly: true } });
    assert.equal(field.value, 'Öncelikli karar');
    assert.ok(field.disabled && button('Ekle', panel.host).disabled);
  } finally { panel.unmount(); }
  const menu = mountDom(InsertMenu, { editing, onClose() {} });
  try {
    const second = menu.host.querySelectorAll('button')[1];
    second.focus();
    menu.render({ editing, onClose() {} });
    assert.equal(document.activeElement, second);
  } finally { menu.unmount(); }
});

test('On iki bileşenli bölümde yeni ekleme reddedilir, tablo aynı yerde grafiğe dönüşür', async () => {
  const { reportMeasureCatalog } = await import('../src/domain/ai/report/reportCompositionEditing.js');
  const bolum = 'faaliyetler';
  const taslakBilesenleri = ['madde_listesi', 'numarali_liste'].flatMap((tur) =>
    Array.from({ length: 4 }, (_, i) => ({ bolum, bilesen: { kimlik: bolum + ':' + tur + '.' + (i + 1), tur,
      sahip: 'model', veri: { ogeler: [{ metin: 'Görev', kanitlar: ['E1'] }] } } })));
  // Her tablo üç proje ölçüsü taşır: grafiğe dönüşüm az veri sınırına takılmaz.
  const olcuKatalogu = reportMeasureCatalog({ kanitlar: [1, 2, 3, 4, 5, 6].map((i) => ({
    id: 'E' + i, tur: 'olcu', olcu: 'tamamlanan', kapsam: ['P' + i], tamlik: 'complete', deger: i,
    donem: { baslangic: '2026-11-02', bitis: '2026-11-08' }
  })) });
  const bilesenler = taslakBilesenleri.map(({ bilesen }) => ({ kimlik: bilesen.kimlik, konum: 0, kaynak: { tur: 'taslak', bilesen: bilesen.kimlik } }));
  for (const i of [1, 2]) {
    bilesenler.push({ kimlik: bolum + ':vurgu_kutusu.' + i, konum: 0, kaynak: { tur: 'yonetici', nitelik: 'bilgi', metin: 'Not ' + i } });
    bilesenler.push({ kimlik: bolum + ':tablo.' + i, konum: 1, kaynak: { tur: 'olcu', olculer: [1, 2, 3].map((j) => 'E' + ((i - 1) * 3 + j)) } });
  }
  bilesenler.sort((a, b) => a.konum - b.konum);
  const doc = { sema: RICH_TEXT_SCHEMA, bolumler: [{ kimlik: bolum, bloklar: [{ tur: 'paragraf', parcalar: [{ metin: 'Hafta' }] }], bilesenler }] };
  const izinler = [{ bolum, izinli: [{ tur: 'grafik', en_cok: 2 }] }];
  const draft = { kimlik: 'rapor', duzen: { taslakBilesenleri, olcuKatalogu, izinler }, kompozisyon: { bolumler: [] } };
  let result;
  const view = mountComponent(useCompositionEditing, { draft, doc, docRef: { current: doc }, emitDocument(next) { result = next; } });
  assert.match(view.output.capacityProblem(bolum, 'grafik'), /12/u);
  assert.equal(view.output.convert('faaliyetler:tablo.1', 'grafik', 'cubuk'), 'faaliyetler:grafik.1');
  assert.equal(result.bolumler[0].bilesenler.length, 12);
  const converted = result.bolumler[0].bilesenler.find(({ kimlik }) => kimlik === 'faaliyetler:grafik.1');
  assert.equal(converted.konum, 1);
  assert.deepEqual(converted.kaynak, bilesenler[10].kaynak);
  view.unmount();
});

test('ekleme hedefi eskidiğinde kayıt durur, not kanonikleşir ve kaydedilmeden silinemez', (t) => {
  const kimlik = 'riskler';
  const section = { kimlik, bloklar: [{ tur: 'paragraf', parcalar: [{ metin: 'Yeni' }] }] };
  const doc = { sema: RICH_TEXT_SCHEMA, bolumler: [section] };
  const docRef = { current: doc };
  const draft = { kimlik: 'rapor', belge: doc, bolumler: [{ kimlik, baslik: 'Riskler' }], kompozisyon: { bolumler: [] },
    duzen: { izinler: [{ bolum: kimlik, izinli: [{ tur: 'vurgu_kutusu', en_cok: 2 }] }] } };
  const notices = [];
  const view = mountComponent(useCompositionEditing, { doc, draft, docRef,
    onNotice: (notice) => notices.push(notice), emitDocument(next) { docRef.current = next; } });
  const note = { tur: 'vurgu_kutusu', kaynak: { tur: 'yonetici', nitelik: 'bilgi', metin: 'I\u0307ş' } };
  try {
    assert.equal(view.output.insert(kimlik, note, 1, 'eski'), null);
    assert.match(notices.at(-1), /yeniden seçin/u);
    const id = view.output.insert(kimlik, note, 1);
    assert.equal(docRef.current.bolumler[0].bilesenler[0].kaynak.metin, 'İş');
    t.mock.method(window, 'confirm', () => false);
    view.output.remove(id);
    assert.equal(docRef.current.bolumler[0].bilesenler.length, 1);
    assert.equal(window.confirm.mock.callCount(), 1);
  } finally { view.unmount(); }
});

test('tümü devre dışı ekleme menüsünde Escape çalışır ve tüm dayanaklar erişilebilir', () => {
  let closed = false;
  const editing = { removedDrafts: [], capacityProblem: () => 'Anlatı yok' };
  const menu = mountDom(InsertMenu, { editing, onClose(restore) { closed = restore; } });
  try {
    assert.equal(document.activeElement, menu.host.querySelector('[role="menu"]'));
    key('Escape');
    assert.ok(closed);
  } finally { menu.unmount(); }
  const id = 'riskler:madde_listesi.1';
  const entry = { kimlik: id, kaynak: { tur: 'taslak', bilesen: id } };
  const component = { kaynaklar: Array.from({ length: 13 }, (_, i) => 'E' + (i + 1)) };
  const panel = mountDom(ComponentPanel, { sections: [], evidenceById: new Map(),
    editing: { ...editing, selected: id, previews: new Map([[id, { entry, component }]]), describe: () => 'Liste', conversionOptions: () => [] } });
  try { assert.equal(panel.host.querySelectorAll('.ers-cp-evidence li').length, 13); } finally { panel.unmount(); }
});

test('özgün başlık ve çizim geri döner, özel başlık kart dönüşümünde sessizce silinmez', () => {
  const kimlik = 'riskler:grafik.1';
  const olcu = (deger, kanit) => ({ tur: 'deger', birim: 'adet', kapsam: { tur: 'rapor' }, donem: { baslangic: '2026-11-02', bitis: '2026-11-08' },
    deger, kanitlar: [kanit], kaynak: 'rota' });
  // Üç değerli grafik: çizim türü dönüşümü az veri sınırına takılmaz.
  const bilesen = { kimlik, tur: 'grafik', sahip: 'sunucu', veri: { baslik: 'İlk başlık', birim: 'adet', cizim: 'cubuk',
    seriler: [{ ad: 'Gecikme', noktalar: ['Saha', 'Ofis', 'Depo'].map((etiket, i) => ({ etiket, olcu: olcu(i + 1, 'E' + (i + 1)) })) }] } };
  const doc = { sema: RICH_TEXT_SCHEMA, bolumler: [{ kimlik: 'riskler', bloklar: [{ tur: 'paragraf', parcalar: [{ metin: 'İş' }] }] }] };
  const docRef = { current: doc };
  const draft = { kimlik: 'rapor', duzen: { taslakBilesenleri: [{ bolum: 'riskler', bilesen }], kimlikler: [kimlik],
    izinler: [{ bolum: 'riskler', izinli: [{ tur: 'gosterge_karti', en_cok: 1 }] }] },
    kompozisyon: { bolumler: [{ kimlik: 'riskler', bloklar: [{ ...bilesen, icerik: 'bilesen', veri: { ...bilesen.veri, baslik: 'Eski' } }] }] } };
  const props = { doc, docRef, draft, emitDocument(next) { docRef.current = next; } };
  const view = mountComponent(useCompositionEditing, props);
  try {
    assert.equal(view.output.previews.get(kimlik).component.veri.baslik, 'İlk başlık');
    assert.equal(view.output.convert(kimlik, 'grafik', 'yatay_cubuk'), kimlik);
    assert.equal(docRef.current.bolumler[0].bilesenler[0].cizim, 'yatay_cubuk');
    assert.equal(view.output.convert(kimlik, 'grafik', 'cubuk'), kimlik);
    assert.equal(docRef.current.bolumler[0].bilesenler, undefined);
    view.output.update(kimlik, { baslik: 'Yönetici' });
    assert.equal(view.output.convert(kimlik, 'gosterge_karti'), null);
    assert.equal(docRef.current.bolumler[0].bilesenler[0].baslik, 'Yönetici');
    view.output.update(kimlik, { baslik: null });
    assert.equal(view.output.convert(kimlik, 'gosterge_karti'), 'riskler:gosterge_karti.1');
  } finally { view.unmount(); }
});

test('boşaltma iptali, notun geri alınması, kayıtlı düzen ve revizyon aynı çalışma alanında korunur', async (t) => {
  const oldRects = window.Range.prototype.getClientRects;
  const oldBox = window.Range.prototype.getBoundingClientRect;
  window.Range.prototype.getClientRects = () => [];
  window.Range.prototype.getBoundingClientRect = () => ({ left: 0, right: 0, top: 0, bottom: 0 });
  const confirm = t.mock.method(window, 'confirm', () => false);
  const note = { kimlik: 'riskler:vurgu_kutusu.1', konum: 1, kaynak: { tur: 'yonetici', nitelik: 'bilgi', metin: 'Yönetici kararı' } };
  const section = { kimlik: 'riskler', bloklar: [{ tur: 'paragraf', parcalar: [{ metin: 'Deneme' }] }], bilesenler: [note] };
  const belge = { sema: RICH_TEXT_SCHEMA, bolumler: [section] };
  const draft = { kimlik: 'rapor', rapor: {}, sunum: { kartlar: [], kaynakNotu: 'Kaynak', onayNotu: 'Kaynak' }, iddialar: [], kanitlar: [],
    belge, ozgun: belge, tasinabilirBolumler: ['riskler', 'faaliyetler'], kompozisyon: { bolumler: [] },
    duzen: { duzenlendi: true, izinler: [{ bolum: 'riskler', izinli: [{ tur: 'vurgu_kutusu', en_cok: 2 }] }] },
    bolumler: [{ kimlik: 'riskler', baslik: 'Riskler', kanitlar: [], aciklamalar: [] }] };
  let current = belge;
  function Fixture({ documentEpoch }) {
    const [doc, update] = React.useState(belge);
    return React.createElement(StudioWorkspace, { draft, doc, documentEpoch, onDocChange(next) { current = next; update(next); } });
  }
  let view;
  try {
    view = mountDom(Fixture, { documentEpoch: 1 });
    const control = (label) => button(label, view.host);
    assert.ok(view.host.querySelector('.ers-badge.is-edited'));
    assert.equal(view.host.querySelector('.ers-outline-move'), null);
    assert.match(view.host.textContent, /rapor düzeni, eklenen ölçüler ve değiştirilen başlıklar yöneticinin seçimidir/u);
    click(control('Bul ve değiştir'));
    const query = view.host.querySelector('input[type="search"]');
    enter(query, 'Deneme');
    click(control('Değiştir'));
    click(control('Tümünü değiştir'));
    assert.equal(confirm.mock.callCount(), 2);
    assert.doesNotMatch(view.host.textContent, /Metin sınırı/u);
    assert.equal(current, belge);
    confirm.mock.mockImplementation(() => true);
    click(control('Tümünü değiştir'));
    assert.equal(current.bolumler[0].bilesenler, undefined, 'Özgün bileşeni olmayan bölümde boş düzen saklanmaz.');
    const editor = view.host.querySelector('.ProseMirror');
    act(() => editor.focus());
    await act(async () => { await new Promise(requestAnimationFrame); });
    click(control('Geri al'));
    const restored = current.bolumler[0].bilesenler[0];
    assert.equal(restored.konum, 1);
    assert.deepEqual(restored.kaynak, note.kaynak);
    assert.notEqual(restored.kimlik, note.kimlik);
    assert.match(editor.textContent, /Yönetici kararı/u);
    click(editor.querySelector('.ers-lc-btn.is-edit'));
    act(() => {
      const field = view.host.querySelector('.ers-cp textarea');
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(field, 'Değişen karar');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { editor.focus(); await new Promise(requestAnimationFrame); });
    click(control('Yinele'));
    await act(async () => { await new Promise(requestAnimationFrame); });
    assert.equal(current.bolumler[0].bloklar.length, 0);
    click(control('Geri al'));
    const again = current.bolumler[0].bilesenler[0];
    assert.equal(again.kaynak.metin, 'Değişen karar');
    assert.notEqual(again.kimlik, restored.kimlik);
    click(control('Bileşen ekle'));
    click(view.host.querySelector('[role="menuitem"]'));
    assert.ok(view.host.querySelector('.ers-cp textarea'));
    view.render({ documentEpoch: 2 });
    assert.equal(view.host.querySelector('.ers-cp textarea'), null);

    view.unmount();
    draft.bolumler[0].zorunlu = true;
    view = mountDom(Fixture, { documentEpoch: 3 });
    const required = view.host.querySelector('.ProseMirror');
    await act(async () => {
      required.focus();
      required.querySelector('p').textContent = '';
      await new Promise(requestAnimationFrame);
    });
    assert.deepEqual(current.bolumler[0].bloklar, []);
    assert.deepEqual(current.bolumler[0].bilesenler, [{ ...note, konum: 0 }]);
    assert.equal(confirm.mock.callCount(), 4);
    click(control('Geri al'));
    assert.deepEqual(current.bolumler[0].bilesenler, [note]);
    assert.match(required.textContent, /Deneme/u);

    view.unmount();
    draft.bolumler[0].zorunlu = false;
    draft.duzen.kimlikler = ['riskler:vurgu_kutusu.99'];
    view = mountDom(Fixture, { documentEpoch: 4 });
    const exhausted = view.host.querySelector('.ProseMirror');
    await act(async () => {
      exhausted.focus();
      exhausted.querySelector('p').textContent = '';
      await new Promise(requestAnimationFrame);
    });
    assert.match(view.host.textContent, /yeterli yeni kimlik kalmadı/u);
    assert.match(exhausted.textContent, /Deneme/u);
    click(control('Bul ve değiştir'));
    enter(view.host.querySelector('input[type="search"]'), 'Deneme');
    click(control('Tümünü değiştir'));
    assert.match(view.host.textContent, /yeterli yeni kimlik kalmadı/u);
    assert.match(exhausted.textContent, /Deneme/u);
    assert.equal(confirm.mock.callCount(), 4);

    view.unmount();
    note.kimlik = 'riskler:vurgu_kutusu.98';
    draft.duzen.kimlikler = [note.kimlik];
    draft.duzen.taslakBilesenleri = [{ bolum: 'riskler', bilesen: { kimlik: 'riskler:alt_baslik.1', tur: 'alt_baslik', veri: { metin: 'Başlık' } } }];
    view = mountDom(Fixture, { documentEpoch: 5 });
    const limited = view.host.querySelector('.ProseMirror');
    for (const text of ['', 'Yeni']) await act(async () => {
      limited.focus();
      limited.querySelector('p').textContent = text;
      await new Promise(requestAnimationFrame);
    });
    assert.doesNotMatch(view.host.textContent, /Başka bölüme taşınmış/u);
    click(control('Bileşen ekle'));
    click(view.host.querySelector('[role="menuitem"]'));
    const field = view.host.querySelector('.ers-cp textarea');
    act(() => {
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(field, 'Yeni not');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    click(control('Ekle'));
    assert.match(view.host.textContent, /Önceki notların geri alınabilmesi/u);
    assert.equal(field.value, 'Yeni not');
    assert.equal(current.bolumler[0].bilesenler.length, 0);
    await act(async () => { limited.focus(); await new Promise(requestAnimationFrame); });
    click(control('Geri al'));
    await act(async () => { await new Promise(requestAnimationFrame); });
    click(control('Geri al'));
    assert.equal(current.bolumler[0].bloklar[0].parcalar[0].metin, 'Deneme');
    assert.equal(current.bolumler[0].bilesenler[0].kimlik, 'riskler:vurgu_kutusu.99');
    assert.deepEqual(current.bolumler[0].bilesenler[0].kaynak, note.kaynak);
  } finally {
    view?.unmount();
    window.Range.prototype.getClientRects = oldRects;
    window.Range.prototype.getBoundingClientRect = oldBox;
  }
});

test('uzun proje kodları seçicide ve not sınırı normalleştirilmiş karakterlerle ayırt edilir', () => {
  const codes = ['A', 'B'].map((suffix) => 'Uzun'.repeat(10) + suffix);
  const editing = { capacityProblem: () => null, measures: codes.map((kimlik, i) => ({
    kimlik: 'E' + i, etiket: 'Görev · Uzun…', olcu: { tur: 'deger', deger: 3, birim: 'adet', kapsam: { tur: 'proje', kimlik } }
  })) };
  const props = { sections: [], editing, adding: { sectionId: 'riskler', tur: 'tablo' } };
  const view = mountDom(ComponentPanel, props);
  try {
    for (const code of codes) assert.ok(view.host.textContent.includes(code));
    view.render({ ...props, adding: { sectionId: 'riskler', tur: 'vurgu_kutusu' } });
    const field = view.host.querySelector('textarea');
    const fill = (value) => act(() => {
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(field, value);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    assert.equal(field.hasAttribute('maxlength'), false);
    fill('📌'.repeat(599) + 'I\u0307');
    assert.ok(!button('Ekle', view.host).disabled);
    fill('📌'.repeat(601));
    assert.ok(button('Ekle', view.host).disabled);
  } finally { view.unmount(); }
});

test('boş zorunlu bölümün notu bütçede kalır, diğer bölümde geçerli düzenleme yapılabilir', () => {
  const note = { tur: 'vurgu_kutusu', kaynak: { tur: 'yonetici', nitelik: 'bilgi', metin: 'Not' } };
  const doc = { sema: RICH_TEXT_SCHEMA, bolumler: [
    { kimlik: 'riskler', bloklar: [], bilesenler: [{ kimlik: 'riskler:vurgu_kutusu.1', konum: 0, kaynak: { ...note.kaynak, metin: 'A'.repeat(600) } }] },
    { kimlik: 'faaliyetler', bloklar: Array.from({ length: 30 }, () => ({ tur: 'paragraf', parcalar: [{ metin: 'B'.repeat(1979) }] })) }
  ] };
  const draft = { kimlik: 'rapor', bolumler: [{ kimlik: 'riskler', zorunlu: true }], kompozisyon: { bolumler: [] },
    duzen: { izinler: [{ bolum: 'faaliyetler', izinli: [{ tur: 'vurgu_kutusu', en_cok: 2 }] }] } };
  const docRef = { current: doc };
  const notices = [];
  const view = mountComponent(useCompositionEditing, { doc, draft, docRef,
    onNotice: (message) => notices.push(message), emitDocument(next) { docRef.current = next; } });
  try {
    assert.equal(view.output.insert('faaliyetler', note, 1), 'faaliyetler:vurgu_kutusu.1');
    assert.equal(docRef.current.bolumler[0].bloklar.length, 0);
    assert.equal(view.output.layoutOf(docRef.current.bolumler[0])[0].kaynak.metin.length, 600);
    assert.equal(view.output.insert('faaliyetler', { ...note, kaynak: { ...note.kaynak, metin: 'A'.repeat(101) } }, 1), null);
    assert.match(notices.at(-1), /sınırı/u);
  } finally { view.unmount(); }
});

test('boş isteğe bağlı bölümün başka yere eklenen kaynağı geri almada yeni yerinde kalır', () => {
  const kimlik = 'riskler:madde_listesi.1';
  const tur = 'madde_listesi';
  const bilesen = { kimlik, tur, sahip: 'model', icerik: 'bilesen', kaynaklar: ['E1'], veri: { ogeler: [{ metin: 'Karar', kanitlar: ['E1'] }] } };
  const doc = { sema: RICH_TEXT_SCHEMA, bolumler: [{ kimlik: 'riskler', bloklar: [] },
    { kimlik: 'faaliyetler', bloklar: [{ tur: 'paragraf', parcalar: [{ metin: 'A' }] }] }] };
  const draft = { kimlik: 'rapor', kompozisyon: { bolumler: [] }, duzen: { taslakBilesenleri: [{ bolum: 'riskler', bilesen }],
    izinler: [{ bolum: 'faaliyetler', izinli: [{ tur, en_cok: 2 }] }] } };
  const docRef = { current: doc };
  const view = mountComponent(useCompositionEditing, { draft, doc, docRef, emitDocument(next) { docRef.current = next; } });
  const kaynak = { tur: 'taslak', bilesen: kimlik };
  try {
    assert.equal(view.output.insert('faaliyetler', { tur, kaynak }, 0), 'faaliyetler:madde_listesi.1');
    const moved = { kimlik, konum: 2, kaynak };
    assert.deepEqual(view.output.restoreEntries('riskler', [moved]), []);
    const heading = (n, konum) => ({ kimlik: 'riskler:alt_baslik.' + n, konum,
      kaynak: { tur: 'taslak', bilesen: 'riskler:alt_baslik.' + n } });
    const note = { kimlik: 'riskler:vurgu_kutusu.1', konum: 1, kaynak: { tur: 'yonetici', metin: 'Karar', nitelik: 'bilgi' } };
    const blocks = [{ tur: 'alt_baslik', parcalar: [{ metin: 'A' }] }, { tur: 'paragraf', parcalar: [{ metin: 'B' }] }];
    const restored = view.output.restoreEntries('riskler', [note, heading(1, 1), heading(2, 2), moved], new Map(), blocks);
    assert.deepEqual(restored.map((item) => item.kaynak), [note.kaynak, heading(1, 1).kaynak]);
  } finally { view.unmount(); }
});

test('bileşensiz bölüm sırası, kayıtlı not ve tespit değişikliği doğru göstergeyi etkiler', async () => {
  const { completedStages, draftStatus } = await import('../src/features/ai/reports/executive/studioModel.js');
  const { insertionKey } = await import('../src/features/ai/reports/executive/StudioComposition.jsx');
  const { StudioReview } = await import('../src/features/ai/reports/executive/StudioReview.jsx');
  const sections = ['riskler', 'faaliyetler'].map((kimlik) => ({ kimlik, bloklar: [{ tur: 'paragraf', parcalar: [{ metin: 'Metin' }] }] }));
  const draft = { durum: 'taslak', ozgun: { bolumler: sections }, belge: { bolumler: [...sections].reverse() }, iddialar: [], kanitlar: [],
    bolumler: sections.map(({ kimlik }) => ({ kimlik, baslik: kimlik, kanitlar: [], aciklamalar: [] })) };
  assert.equal(draftStatus({ draft }).etiket, 'Düzenlendi');
  assert.ok(completedStages({ draft, stage: 'yapilandir' }).has('duzenle'));
  assert.equal(insertionKey(sections[0]), insertionKey({ ...sections[0], one_cikan_tespit: 'Yeni' }));
  const note = { kimlik: 'riskler:vurgu_kutusu.1', konum: 0, kaynak: { tur: 'yonetici', nitelik: 'bilgi', metin: 'Karar' } };
  draft.belge = { bolumler: [{ ...sections[0], bilesenler: [note] }, sections[1]] };
  const view = mountDom(StudioReview, { draft, doc: draft.belge, readOnly: true });
  try {
    assert.deepEqual([...view.host.querySelectorAll('.ers-review-tag')].map((el) => el.textContent), ['Düzenlendi', 'Model taslağı']);
  } finally { view.unmount(); }
});

test('rapor sınırında reddedilen not alanı kabul edilen değeri gösterir', () => {
  const kimlik = 'riskler:vurgu_kutusu.1';
  const entry = { kimlik, konum: 0, kaynak: { tur: 'yonetici', metin: 'ABC', nitelik: 'bilgi' } };
  const attempts = [];
  const editing = { selected: kimlik, previews: new Map([[kimlik, { section: 'riskler', entry }]]),
    describe: () => 'Not', conversionOptions: () => [], update(id, patch) { attempts.push([id, patch.kaynak.metin]); return false; } };
  const panel = mountDom(ComponentPanel, { editing, sections: [] });
  try {
    const field = panel.host.querySelector('textarea');
    act(() => {
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(field, 'ABCD');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    assert.deepEqual(attempts, [[kimlik, 'ABCD']]);
    assert.equal(field.value, 'ABC');
  } finally { panel.unmount(); }
});

test('iki serbest başlığı bitişik bırakacak zorunlu bölüm silinmez, mevcut metin yerinde yenilenir', async () => {
  const headings = [1, 2].map((i) => ({ kimlik: 'faaliyetler:alt_baslik.' + i, tur: 'alt_baslik', sahip: 'model',
    icerik: 'bilesen', kaynaklar: [], veri: { metin: 'Başlık ' + i } }));
  const section = { kimlik: 'faaliyetler', bloklar: ['Bir', 'İki'].map((metin) => ({ tur: 'paragraf', parcalar: [{ metin }] })),
    bilesenler: headings.map(({ kimlik }, konum) => ({ kimlik, konum, kaynak: { tur: 'taslak', bilesen: kimlik } })) };
  const belge = { sema: RICH_TEXT_SCHEMA, bolumler: [section] };
  const draft = { kimlik: 'rapor', rapor: {}, sunum: { kartlar: [], kaynakNotu: '', onayNotu: '' }, iddialar: [], kanitlar: [], belge, ozgun: belge,
    kompozisyon: { bolumler: [] }, duzen: { taslakBilesenleri: headings.map((bilesen) => ({ bolum: 'faaliyetler', bilesen })) },
    bolumler: [{ kimlik: 'faaliyetler', baslik: 'Faaliyetler', zorunlu: true, kanitlar: [], aciklamalar: [] }] };
  let current = belge;
  const view = mountDom(StudioWorkspace, { draft, doc: belge, documentEpoch: 1, onDocChange(next) { current = next; } });
  try {
    const editor = view.host.querySelector('.ProseMirror');
    await act(async () => {
      editor.replaceChildren(document.createElement('p'));
      await new Promise(requestAnimationFrame);
    });
    assert.deepEqual(current, belge);
    assert.match(view.host.textContent, /Alt başlıklar bitişik kalır/u);
    assert.equal(view.host.querySelectorAll('[role="status"].ers-hint').length, 1);
    await act(async () => {
      editor.querySelector(':scope > p').textContent = 'Yenilendi';
      await new Promise(requestAnimationFrame);
    });
    assert.equal(current.bolumler[0].bloklar[0].parcalar[0].metin, 'Yenilendi');
    assert.deepEqual(current.bolumler[0].bilesenler, section.bilesenler);
  } finally { view.unmount(); }
});

test('ekleme formu vazgeçme iptalinde odağı, konum yeniden seçildiğinde notu korur', async (t) => {
  const confirm = t.mock.method(window, 'confirm', () => false);
  const dismissForm = { current: null };
  const oldRects = window.Range.prototype.getClientRects;
  const oldBox = window.Range.prototype.getBoundingClientRect;
  window.Range.prototype.getClientRects = () => [];
  window.Range.prototype.getBoundingClientRect = () => ({ left: 0, right: 0, top: 0, bottom: 0 });
  t.after(() => {
    window.Range.prototype.getClientRects = oldRects;
    window.Range.prototype.getBoundingClientRect = oldBox;
  });
  const section = { kimlik: 'riskler', bloklar: [{ tur: 'paragraf', parcalar: [{ metin: 'Risk' }] }] };
  const belge = { sema: RICH_TEXT_SCHEMA, bolumler: [section] };
  const draft = { kimlik: 'rapor', rapor: {}, sunum: { kartlar: [], kaynakNotu: '' }, iddialar: [], kanitlar: [],
    belge, ozgun: belge, kompozisyon: { bolumler: [] },
    duzen: { izinler: [{ bolum: 'riskler', izinli: ['vurgu_kutusu', 'tablo'].map((tur) => ({ tur, en_cok: 2 })) }] },
    bolumler: [{ kimlik: 'riskler', baslik: 'Riskler', kanitlar: [], aciklamalar: [] }] };
  let current = belge;
  function Fixture() {
    const [doc, update] = React.useState(belge);
    return React.createElement(StudioWorkspace, { draft, doc, dismissForm, onDocChange(next) { current = next; update(next); } });
  }
  const view = mountDom(Fixture);
  try {
    const menu = () => click(button('Bileşen ekle', view.host));
    const note = () => click(view.host.querySelector('[role="menuitem"]'));
    menu();
    note();
    const field = view.host.querySelector('.ers-cp textarea');
    act(() => {
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(field, 'Karar');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    assert.equal(dismissForm.current(), false);
    menu();
    key('ArrowDown');
    const target = document.activeElement;
    assert.match(target.textContent, /Tablo/u);
    act(() => target.click());
    assert.equal(document.activeElement, target);
    assert.equal(confirm.mock.callCount(), 2);
    key('Escape');
    const editor = view.host.querySelector('.ProseMirror');
    await act(async () => {
      editor.focus();
      editor.querySelector('p').textContent = 'Yeni metin';
      await new Promise(requestAnimationFrame);
    });
    click(button('Ekle', view.host));
    assert.equal(current.bolumler[0].bloklar[0].parcalar[0].metin, 'Yeni metin');
    assert.match(view.host.textContent, /konumunu yeniden seçin/u);
    assert.equal(current.bolumler[0].bilesenler, undefined);
    menu();
    note();
    assert.equal(view.host.querySelector('.ers-cp textarea'), field);
    assert.equal(field.value, 'Karar');
    click(button('Ekle', view.host));
    assert.equal(current.bolumler[0].bilesenler[0].kaynak.metin, 'Karar');
    assert.equal(confirm.mock.callCount(), 2);
  } finally {
    view.unmount();
  }
});

test('başlığı tek paragrafa geri ekleme ve taşıma tespitin canlı metnini korur', () => {
  const id = 'riskler:alt_baslik.1';
  const bilesen = { kimlik: id, tur: 'alt_baslik', sahip: 'model', icerik: 'bilesen', kaynaklar: [], veri: { metin: 'Başlık' } };
  const bloklar = [{ tur: 'paragraf', parcalar: [{ metin: 'Gövde' }] }];
  const first = { kimlik: 'yonetici_degerlendirmesi', bloklar, one_cikan_tespit: 'Risk ' };
  const doc = { sema: RICH_TEXT_SCHEMA, bolumler: [first, { kimlik: 'riskler', bloklar, bilesenler: [] },
    { kimlik: 'oncelikler', bloklar: [...bloklar, { tur: 'alt_baslik', parcalar: [{ metin: 'Plan' }] }, ...bloklar] }] };
  const draft = { kimlik: 'rapor', kompozisyon: { bolumler: [] }, duzen: { taslakBilesenleri: [{ bolum: 'riskler', bilesen }],
    izinler: ['riskler', 'oncelikler'].map((bolum) => ({ bolum, izinli: [{ tur: 'alt_baslik', en_cok: 2 }] })) } };
  const docRef = { current: doc };
  const view = mountComponent(useCompositionEditing, { draft, doc, docRef, emitDocument(next) { docRef.current = next; } });
  try {
    assert.equal(view.output.insert('riskler', { tur: 'alt_baslik', kaynak: { tur: 'taslak', bilesen: id } }, 1), id);
    assert.equal(docRef.current.bolumler[1].bilesenler[0].konum, 0);
    assert.equal(view.output.moveToSection(id, 'oncelikler'), 'oncelikler:alt_baslik.1');
    assert.equal(docRef.current.bolumler[2].bilesenler[0].konum, 0);
    assert.equal(docRef.current.bolumler[0], first);
    assert.equal(first.one_cikan_tespit, 'Risk ');
  } finally { view.unmount(); }
});

test('alt başlıklı bölüme geçince etkin eylem seçilir, canlı blok sınırı aşılınca öneri özgün metni korur', async (t) => {
  const section = { kimlik: 'riskler', bloklar: Array.from({ length: 39 }, (_, index) => ({
    tur: index === 0 ? 'alt_baslik' : 'paragraf', parcalar: [{ metin: `Satır ${index}` }]
  })) };
  const doc = { sema: RICH_TEXT_SCHEMA, bolumler: [section] };
  const draft = {
    kimlik: 'taslak', surum: 1, rapor: {}, model: { kalanDuzeltme: 3 }, sunum: { kartlar: [], kaynakNotu: '' },
    iddialar: [], kanitlar: [], bolumler: [{ kimlik: 'riskler', baslik: 'Riskler', kanitlar: [], aciklamalar: [] }]
  };
  const changes = [];
  t.mock.method(globalThis, 'fetch', async () => Response.json({ oneri: {
    eylem: 'maddele', istemSurumu: 'duzeltme-istemi-2', bloklar: { ilk: 1, son: 1 }, bolumAnahtari: richTextSectionKey(section),
    oneri: { bloklar: [{ tur: 'madde', metin: 'Yeni madde.' }, { tur: 'madde', metin: 'Diğer madde.' }] }, model: { kalanDuzeltme: 2 }
  } }));
  const view = mountDom(StudioWorkspace, { draft, doc, documentEpoch: 1, flushSave: async () => draft,
    onDocChange: (next) => changes.push(next), onRefinementQuota() {}, announce() {} });
  try {
    const editor = view.host.querySelector('#ers-editor-riskler');
    await act(async () => {
      for (let i = 0; i < 42; i += 1) editor.append(document.createElement('p'));
      await new Promise(setImmediate);
    });
    assert.equal(editor.children.length, 81);
    act(() => {
      editor.focus();
      document.getSelection().setBaseAndExtent(editor.children[1].firstChild, 1, editor.children[1].firstChild, 1);
      document.dispatchEvent(new Event('selectionchange'));
    });
    click(button('Bilgin ile düzenle', view.host));
    const dialog = view.host.querySelector('[role="dialog"]');
    const scopes = dialog.querySelectorAll('input[name="ers-refine-scope"]');
    click(scopes[1]);
    assert.equal(dialog.querySelector('input[name="ers-refine-action"]:checked').nextElementSibling.textContent, 'Madde işaretli listeye dönüştür');
    click(scopes[0]);
    assert.equal(dialog.querySelector('input[name="ers-refine-action"]:checked').disabled, false);
    click(scopes[1]);
    const count = changes.length;
    await act(async () => click(button('Öneri iste', dialog)));
    click(button('Öneriyi uygula', dialog));
    assert.match(dialog.querySelector('[role="alert"]').textContent, /boş satırları silin/u);
    assert.equal(changes.length, count);
    assert.equal(editor.children[1].textContent, 'Satır 1');
  } finally {
    view.unmount();
  }
});

test('son öneriden seçeneklere dönünce odak etkin vazgeç düğmesine gider', async (t) => {
  const section = { kimlik: 'riskler', bloklar: [{ tur: 'paragraf', parcalar: [{ metin: 'Risk özeti' }] }] };
  const doc = { sema: RICH_TEXT_SCHEMA, bolumler: [section] };
  const draft = { kimlik: 'taslak', surum: 1, rapor: {}, model: { kalanDuzeltme: 1 }, sunum: { kartlar: [], kaynakNotu: '' },
    iddialar: [], kanitlar: [], belge: doc, bolumler: [{ kimlik: 'riskler', baslik: 'Riskler', kanitlar: [], aciklamalar: [] }] };
  t.mock.method(globalThis, 'fetch', async () => Response.json({ oneri: {
    bolumAnahtari: richTextSectionKey(section), oneri: { paragraflar: ['Yeni özet'] }, model: { kalanDuzeltme: 0 }
  } }));
  let view;
  try {
    view = mountDom(StudioWorkspace, { draft, doc, flushSave: async () => draft,
      onRefinementQuota: (_, remaining) => { draft.model.kalanDuzeltme = remaining; }, announce() {}, onDocChange: () => assert.fail() });
    click(button('Bilgin ile düzenle', view.host));
    await act(async () => click(button('Öneri iste', view.host)));
    click(button('Seçeneklere dön', view.host));
    assert.equal(button('Öneri iste', view.host).disabled, true);
    assert.equal(document.activeElement, button('Vazgeç', view.host));
  } finally {
    view?.unmount();
  }
});

test('dar panelde inceleme kapanınca odak aynı adlı doğru belgeye, bileşen geçişinde hedef sekmeye döner', async (t) => {
  const section = { kimlik: 'riskler', bloklar: [{ tur: 'paragraf', parcalar: [{ metin: 'Risk özeti' }] }],
    bilesenler: [1, 2].map((n) => ({ kimlik: 'riskler:vurgu_kutusu.' + n, konum: 1, kaynak: { tur: 'yonetici', nitelik: 'bilgi', metin: 'Karar ' + n } })) };
  const doc = { sema: RICH_TEXT_SCHEMA, bolumler: [section] };
  const session = sourceSession(['Y1', 'Y2']);
  const draft = { kimlik: 'taslak', surum: 1, rapor: {}, model: { kalanDuzeltme: 1 }, sunum: { kartlar: [], kaynakNotu: '' },
    iddialar: [], kanitlar: [], belge: { ...doc, bolumler: [{ ...section, bilesenler: [] }] }, kaynaklar: session,
    duzen: { izinler: [{ bolum: 'riskler', izinli: [{ tur: 'vurgu_kutusu', en_cok: 2 }] }] }, kompozisyon: { bolumler: [] },
    bolumler: [{ kimlik: 'riskler', baslik: 'Riskler', kanitlar: [], aciklamalar: [] }] };
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    requests.push(JSON.parse(init.body));
    return Response.json({ belge: { ...session.belgeler[1], ozet: { sayfa: 1 }, kapsam: null, kapsanabilir: true,
      sayfalar: [{ sayfa: 1, durum: 'okundu', metin: 'İkinci belge' }] }, kaynakOturumu: session, degisti: false, gecersizTaslak: 0 });
  });
  let view;
  try {
    const props = { draft, doc, flushSave: async () => draft, announce() {}, onDocChange() {}, outlineOverlay: true, panelDrawer: true };
    view = mountDom(StudioWorkspace, props);
    click(view.host.querySelector('.ers-panel-trigger'));
    click(view.host.querySelector('#ers-ptab-bolum'));
    assert.match(view.host.querySelector('.ers-sp-facts').textContent, /Vurgu kutusu/u, 'kaydedilmemiş bileşen görünür');
    const opener = button('durum.pdf kaynağını incele, belge 2', view.host);
    click(opener);
    await act(async () => {});
    assert.ok(requests.length && requests.every((item) => item.belge === 'Y2' && !('kapsam' in item)));
    key('Escape');
    await act(async () => { await new Promise(requestAnimationFrame); });
    assert.equal(document.activeElement, opener);
    const synth = button('Bölümü yeniden sentezle…', view.host);
    click(synth);
    key('Escape');
    await act(async () => new Promise(requestAnimationFrame));
    assert.ok(document.activeElement === synth, 'iç pencere kapanınca odak aynı eyleme döner');
    click(button('Bileşenleri düzenle', view.host));
    assert.equal(document.activeElement, view.host.querySelector('#ers-ptab-bilesen'));
    const choices = view.host.querySelectorAll('#ers-ppanel-bilesen .ers-chip');
    assert.equal(choices.length, 2);
    for (const i of [1, 0]) {
      click(choices[i]);
      assert.equal(view.host.querySelector('.ers-cp code').textContent, section.bilesenler[i].kimlik);
    }
    click(view.host.querySelector('#ers-ptab-bolum'));
    click(button('durum.pdf kaynağını incele, belge 2', view.host));
    await act(async () => {});
    view.render({ ...props, draft: { ...draft, kaynaklar: null } });
    assert.equal(view.host.querySelector('.ers-inspector'), null);
    assert.ok(view.host.querySelector('aside[aria-modal="true"]'));
    view.render(props);
    assert.equal(view.host.querySelector('.ers-inspector'), null);
    click(button('durum.pdf kaynağını incele, belge 2', view.host));
    await act(async () => {});
    view.render({ ...props, visible: false });
    view.render(props);
    assert.equal(view.host.querySelector('.ers-inspector'), null);
    assert.ok(key('f', view.host.querySelector('#ers-editor-riskler'), { ctrlKey: true }).defaultPrevented);
  } finally {
    view?.unmount();
  }
});

test('etkin bölümden açılan bileşen paneli önceki bölümün notunu silemez', async (t) => {
  let discard = false;
  t.mock.method(window, 'confirm', () => discard);
  const bolumler = ['faaliyetler', 'riskler'].map((kimlik) => ({ kimlik, bloklar: [{ tur: 'paragraf', parcalar: [{ metin: 'Gövde' }] }],
    bilesenler: [{ kimlik: kimlik + ':vurgu_kutusu.1', konum: 1, kaynak: { tur: 'yonetici', nitelik: 'bilgi', metin: kimlik + ' notu' } }] }));
  const doc = { sema: RICH_TEXT_SCHEMA, bolumler };
  const draft = { kimlik: 'taslak', rapor: {}, sunum: { kartlar: [], kaynakNotu: '' }, iddialar: [], kanitlar: [], belge: doc, ozgun: doc,
    kompozisyon: { bolumler: [] }, duzen: { izinler: bolumler.map(({ kimlik }) => ({ bolum: kimlik, izinli: [{ tur: 'vurgu_kutusu', en_cok: 2 }] })) },
    bolumler: bolumler.map(({ kimlik }) => ({ kimlik, baslik: kimlik, kanitlar: [], aciklamalar: [] })) };
  let current = doc;
  const view = mountDom(StudioWorkspace, { draft, doc, announce() {}, onDocChange(next) { current = next; } });
  try {
    click(view.host.querySelector('#ers-editor-faaliyetler .ers-lc-btn.is-edit'));
    act(() => view.host.querySelector('#ers-editor-faaliyetler').focus());
    click(button('Bileşen ekle', view.host));
    click(view.host.querySelector('[role="menuitem"]'));
    const field = view.host.querySelector('.ers-cp textarea');
    act(() => {
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(field, 'Karar');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => view.host.querySelector('#ers-editor-riskler').focus());
    click(view.host.querySelector('#ers-ptab-bolum'));
    click(button('Bileşenleri düzenle', view.host));
    assert.equal(view.host.querySelector('#ers-ptab-bolum').getAttribute('aria-selected'), 'true');
    assert.equal(view.host.querySelector('.ers-cp textarea').value, 'Karar');
    discard = true;
    click(button('Bileşenleri düzenle', view.host));
    assert.equal(view.host.querySelector('.ers-cp code').textContent, 'riskler:vurgu_kutusu.1');
    click(button('Rapordan kaldır', view.host));
    assert.deepEqual(current.bolumler[0], bolumler[0]);
    assert.equal(current.bolumler[1].bilesenler?.length ?? 0, 0);
  } finally { view.unmount(); }
});

test('pasaj sınırı aşılınca veya boşluk seçilince hedef büyümez, büyük bölümde imleç geçerli bloğu açar', () => {
  const section = { kimlik: 'riskler', bloklar: Array.from({ length: 8 }, () => ({ tur: 'paragraf', parcalar: [{ metin: 'A  B' + 'ş'.repeat(2696) }] })) };
  const doc = { sema: RICH_TEXT_SCHEMA, bolumler: [section] };
  const draft = { kimlik: 'taslak', rapor: {}, model: { kalanDuzeltme: 3 }, sunum: { kartlar: [], kaynakNotu: '' },
    iddialar: [], kanitlar: [], bolumler: [{ kimlik: 'riskler', baslik: 'Riskler', kanitlar: [], aciklamalar: [] }] };
  const view = mountDom(StudioWorkspace, { draft, doc, onDocChange() {}, announce() {} });
  try {
    const editor = view.host.querySelector('#ers-editor-riskler');
    const open = (from, to) => {
      act(() => {
        editor.focus();
        const text = editor.firstChild.firstChild;
        document.getSelection().setBaseAndExtent(text, from, text, to);
        document.dispatchEvent(new Event('selectionchange'));
      });
      click(button('Bilgin ile düzenle', view.host));
      return view.host.querySelector('[role="dialog"]');
    };
    assert.ok(!open(1, 3));
    assert.ok(!open(5, 2006));
    assert.equal(open(5, 2005).querySelector('input[name="ers-refine-scope"]:checked').nextElementSibling.textContent, 'Seçili metin');
    key('Escape');
    const dialog = open(5, 5);
    assert.ok(!dialog.querySelector('input:checked:disabled'));
    assert.ok(dialog.querySelector('input[name="ers-refine-scope"]:disabled').closest('label').classList.contains('is-disabled'));
    assert.equal(dialog.querySelector('.ers-refine-blocks').tabIndex, 0);
  } finally { view.unmount(); }
});

test('numaralı listelerin boş ayırıcısı sayılmaz ve düzyazıda detaylandırma uyarısı çıkmaz', async (t) => {
  const item = (metin) => ({ tur: 'numara', parcalar: [{ metin }] });
  const section = { kimlik: 'riskler', bloklar: [item('Bir'), item('İki'), { tur: 'paragraf', parcalar: [] }, item('Üç')] };
  const doc = { sema: RICH_TEXT_SCHEMA, bolumler: [section] };
  const draft = { kimlik: 'taslak', surum: 1, rapor: {}, model: { kalanDuzeltme: 3 }, sunum: { kartlar: [], kaynakNotu: '' },
    iddialar: [], kanitlar: [], bolumler: [{ kimlik: 'riskler', baslik: 'Riskler', kanitlar: [], aciklamalar: [] }] };
  t.mock.method(globalThis, 'fetch', async () => Response.json({ oneri: {
    eylem: 'duzyaziya', istemSurumu: 'duzeltme-istemi-2', bloklar: { ilk: 0, son: 3 }, bolumAnahtari: richTextSectionKey(section),
    oneri: { bloklar: [{ tur: 'paragraf', metin: 'Bir, iki ve üç.' }] }, model: { kalanDuzeltme: 2 }
  } }));
  const view = mountDom(StudioWorkspace, { draft, doc, flushSave: async () => draft, onDocChange() {}, onRefinementQuota() {}, announce() {} });
  try {
    const editor = view.host.querySelector('#ers-editor-riskler');
    act(() => {
      editor.focus();
      const items = editor.querySelectorAll('li p');
      document.getSelection().setBaseAndExtent(items[0].firstChild, 0, items[2].firstChild, 2);
      document.dispatchEvent(new Event('selectionchange'));
    });
    click(button('Bilgin ile düzenle', view.host));
    const dialog = view.host.querySelector('[role="dialog"]');
    assert.equal(dialog.querySelector('input[name="ers-refine-scope"]:checked').nextElementSibling.textContent, 'Seçili liste');
    click([...dialog.querySelectorAll('input[name="ers-refine-action"]')].find((input) => input.nextElementSibling.textContent === 'Düzyazıya dönüştür'));
    assert.doesNotMatch(dialog.textContent, /detaylandırmada korunamaz/u);
    const disabled = [...dialog.querySelectorAll('input[name="ers-refine-action"]:disabled')].find((input) => input.nextElementSibling.textContent.includes('detaylandır'));
    assert.match(disabled.parentElement.title, /detaylandırmada korunamaz/u);
    assert.ok(disabled.getAttribute('aria-label').endsWith(disabled.parentElement.title));
    await act(async () => click(button('Öneri iste', dialog)));
    assert.equal(dialog.querySelector('.ers-block-shape').textContent, 'Yapı: 3 numaralı madde yerine 1 paragraf');
    assert.equal(dialog.querySelectorAll('.is-before ol').length, 2);
  } finally { view.unmount(); }
});

test('kayıt beklerken yenilenen blok hedefi için öneri istenmez', async (t) => {
  const oldRects = window.Range.prototype.getClientRects;
  const oldBox = window.Range.prototype.getBoundingClientRect;
  window.Range.prototype.getClientRects = () => [];
  window.Range.prototype.getBoundingClientRect = () => ({ left: 0, right: 0, top: 0, bottom: 0 });
  t.after(() => {
    window.Range.prototype.getClientRects = oldRects;
    window.Range.prototype.getBoundingClientRect = oldBox;
  });
  const pending = Promise.withResolvers();
  const section = { kimlik: 'riskler', bloklar: ['İlk', 'Son'].map((metin) => ({ tur: 'paragraf', parcalar: [{ metin }] })) };
  const doc = { sema: RICH_TEXT_SCHEMA, bolumler: [section] };
  const draft = { kimlik: 'taslak', surum: 1, rapor: {}, model: { kalanDuzeltme: 3 }, sunum: { kartlar: [], kaynakNotu: '' },
    iddialar: [], kanitlar: [], bolumler: [{ kimlik: 'riskler', baslik: 'Riskler', kanitlar: [], aciklamalar: [] }] };
  const fetcher = t.mock.method(globalThis, 'fetch', async () => Response.json({}));
  const props = { draft, doc, documentEpoch: 1, flushSave: () => pending.promise, announce() {}, onDocChange() {} };
  const view = mountDom(StudioWorkspace, props);
  try {
    const editor = view.host.querySelector('#ers-editor-riskler');
    act(() => {
      editor.focus();
      document.getSelection().setBaseAndExtent(editor.firstChild.firstChild, 0, editor.lastChild.firstChild, 2);
      document.dispatchEvent(new Event('selectionchange'));
    });
    click(button('Bilgin ile düzenle', view.host));
    click(button('Öneri iste', view.host));
    const updated = structuredClone(doc);
    updated.bolumler[0].bloklar[0].parcalar[0].metin = 'Yeni';
    view.render({ ...props, doc: updated, documentEpoch: 2 });
    await act(async () => pending.resolve({ ...draft, surum: 2 }));
    assert.equal(fetcher.mock.callCount(), 0);
    assert.match(view.host.textContent, /yeniden seçin/u);
  } finally { view.unmount(); }
});

test('yeniden sentez karşılaştırması yalnız konumu değişen bileşen için uyarır', async (t) => {
  let response;
  let target;
  t.mock.method(globalThis, 'fetch', async () => Response.json({ oneri: {
    eylem: 'yeniden_sentezle', istemSurumu: 'duzeltme-istemi-2', bolumAnahtari: richTextNarrativeKey(target), oneri: { bloklar: [{ tur: 'paragraf', metin: response }] },
    model: { kalanDuzeltme: 2 }
  } }));
  for (const [konum, text] of [[0, 'Yeni anlatı.'], [1, 'Yeni anlatı.'], [0, 'Gövde']]) {
    const section = { kimlik: 'riskler', bloklar: [{ tur: 'paragraf', parcalar: [{ metin: 'Gövde' }] }],
      bilesenler: [{ kimlik: 'riskler:vurgu_kutusu.1', konum, kaynak: { tur: 'yonetici', nitelik: 'bilgi', metin: 'Karar' } }] };
    response = text;
    target = section;
    const doc = { sema: RICH_TEXT_SCHEMA, bolumler: [section] };
    const draft = { kimlik: 'taslak', surum: 1, rapor: {}, model: { kalanDuzeltme: 3 }, sunum: { kartlar: [], kaynakNotu: '' },
      iddialar: [], kanitlar: [], belge: doc, ozgun: doc, kompozisyon: { bolumler: [] },
      duzen: { izinler: [{ bolum: 'riskler', izinli: [{ tur: 'vurgu_kutusu', en_cok: 2 }] }] },
      bolumler: [{ kimlik: 'riskler', baslik: 'Riskler', kanitlar: [], aciklamalar: [] }] };
    const view = mountDom(StudioWorkspace, { draft, doc, flushSave: async () => draft, onDocChange() {}, onRefinementQuota() {}, announce() {} });
    try {
      click(view.host.querySelector('#ers-ptab-bolum'));
      click(button('Bölümü yeniden sentezle…', view.host));
      await act(async () => click(button('Öneri iste', view.host)));
      const dialog = view.host.querySelector('[role="dialog"]');
      assert.match(dialog.textContent, /Öneriyi uygula/u);
      assert.equal(dialog.textContent.includes('bileşenlerin konumu değişecek'), konum === 0 && text !== 'Gövde');
    } finally { view.unmount(); }
  }
});

test('blok önerisinde yalnız seçilmemiş metnin öbür tarafına geçen bileşen için uyarılır', async (t) => {
  let section;
  t.mock.method(globalThis, 'fetch', async () => Response.json({ oneri: {
    eylem: 'maddele', istemSurumu: 'duzeltme-istemi-2', bolumAnahtari: richTextNarrativeKey(section),
    bloklar: { ilk: 1, son: 1 }, oneri: { bloklar: ['Bir', 'İki'].map((metin) => ({ tur: 'madde', metin })) }, model: { kalanDuzeltme: 2 }
  } }));
  for (const last of ['madde', 'paragraf']) {
    section = { kimlik: 'riskler', bloklar: ['A', 'B', 'C'].map((metin, i) => ({ tur: i === 2 ? last : 'paragraf', parcalar: [{ metin }] })),
      bilesenler: [{ kimlik: 'riskler:vurgu_kutusu.1', konum: 2, kaynak: { tur: 'yonetici', nitelik: 'bilgi', metin: 'Karar' } }] };
    const doc = { sema: RICH_TEXT_SCHEMA, bolumler: [section] };
    const draft = { kimlik: 'taslak', surum: 1, rapor: {}, model: { kalanDuzeltme: 3 }, sunum: { kartlar: [], kaynakNotu: '' },
      iddialar: [], kanitlar: [], belge: doc, ozgun: doc, kompozisyon: { bolumler: [] },
      duzen: { izinler: [{ bolum: 'riskler', izinli: [{ tur: 'vurgu_kutusu', en_cok: 2 }] }] },
      bolumler: [{ kimlik: 'riskler', baslik: 'Riskler', kanitlar: [], aciklamalar: [] }] };
    let result;
    const view = mountDom(StudioWorkspace, { draft, doc, flushSave: async () => draft, onDocChange(next) { result = next; }, onRefinementQuota() {}, announce() {} });
    try {
      const editor = view.host.querySelector('#ers-editor-riskler');
      act(() => {
        editor.focus();
        const text = editor.querySelectorAll(':scope > p')[1].firstChild;
        document.getSelection().setBaseAndExtent(text, 0, text, 0);
        document.dispatchEvent(new Event('selectionchange'));
      });
      click(button('Bilgin ile düzenle', view.host));
      click(view.host.querySelectorAll('input[name="ers-refine-scope"]')[1]);
      await act(async () => click(button('Öneri iste', view.host)));
      const dialog = view.host.querySelector('[role="dialog"]');
      assert.equal(dialog.textContent.includes('bileşenlerin konumu değişecek'), last === 'madde');
      click(button('Öneriyi uygula', dialog));
      assert.equal(result.bolumler[0].bilesenler[0].konum, last === 'madde' ? 4 : 3);
    } finally { view.unmount(); }
  }
});

test('kayıtlı çizgide çakışan etiketlerden biri gizlenir, imleç bilgisi ve erişilebilir açıklama bütün değerleri korur', async (t) => {
  const observer = globalThis.ResizeObserver;
  t.after(() => { globalThis.ResizeObserver = observer; });
  let resize;
  globalThis.ResizeObserver = class {
    constructor(callback) { this.callback = callback; }
    observe(node) {
      if (node.classList.contains('ers-line-area')) resize = (height) => this.callback([{ contentRect: { height } }]);
    }
    disconnect() {}
  };
  const { ReportComponent } = await import('../src/features/ai/reports/executive/StudioComponents.jsx');
  const series = (ad, values) => ({ ad, noktalar: values.map((deger, i) => ({
    etiket: i ? 'Kasım' : 'Ekim', olcu: { tur: 'deger', birim: 'adet', deger, donem: { baslangic: i ? '2026-11-01' : '2026-10-01', bitis: i ? '2026-11-30' : '2026-10-31' }, kanitlar: ['E1'] }
  })) });
  const component = { kimlik: 'riskler:grafik.1', tur: 'grafik', kaynaklar: ['E1'], veri: {
    cizim: 'cizgi', baslik: 'Görevler', birim: 'adet', seriler: [series('A', [100, 70]), series('B', [99, 60])]
  } };
  const view = mountDom(ReportComponent, { component, captions: new Map([[component.kimlik, { numara: 1 }]]) });
  try {
    const labels = () => [...view.host.querySelectorAll('.ers-line-label')].filter((item) => item.style.visibility !== 'hidden').map((item) => item.textContent);
    act(() => resize(167));
    assert.deepEqual(labels(), ['100', '70', '60']);
    act(() => resize(127));
    assert.deepEqual(labels(), ['100', '70']);
    const nodes = [...view.host.querySelectorAll('.ers-line-label')];
    for (const [index, node] of nodes.entries()) node.getBoundingClientRect = () => ({ left: index % 2 * 45, top: 5, width: 68, height: 13.2 });
    act(() => resize(167));
    assert.deepEqual(labels(), ['100']);
    assert.equal(view.host.querySelectorAll('.ers-line-point').length, 4);
    // İki etiket birbirine değmese bile alt değer, üst serinin noktasını örtemez.
    const points = [...view.host.querySelectorAll('.ers-line-point')];
    const area = view.host.querySelector('.ers-line-area');
    for (const [i, point] of points.entries()) {
      const y = [25, 70, 26, 86][i];
      point.getBoundingClientRect = () => ({ left: i % 2 * 45 + 6, top: y - 4, width: 8, height: 8 });
      nodes[i].getBoundingClientRect = () => ({ left: i % 2 * 45, top: y + (nodes[i].classList.contains('is-below') ? 8 : -20), width: 20, height: 12 });
    }
    for (const bottom of [120, 120, 100, 120]) {
      area.getBoundingClientRect = () => ({ bottom });
      act(() => resize(bottom));
      assert.equal(nodes[3].classList.contains('is-below'), bottom === 120);
      assert.deepEqual(labels(), bottom === 120 ? ['100', '70', '60'] : ['100', '70']);
    }
    for (const value of ['100', '99', '70', '60']) {
      assert.ok([...view.host.querySelectorAll('.ers-line-hit')].some((item) => item.title.includes(value)));
      assert.ok(view.host.querySelector('[role="img"]').getAttribute('aria-label').includes(value));
    }
  } finally { view.unmount(); }
});

test('boyut gözlemcisi olmayan tarayıcıda çizgi grafiği ve eksik değer listesi açılır', async (t) => {
  const observer = globalThis.ResizeObserver;
  t.after(() => { globalThis.ResizeObserver = observer; });
  globalThis.ResizeObserver = undefined;
  const { ReportComponent } = await import('../src/features/ai/reports/executive/StudioComponents.jsx');
  const series = (ad, deger) => ({ ad, noktalar: [
    { etiket: 'Ekim', olcu: { tur: 'deger', birim: 'adet', deger, donem: { baslangic: '2026-10-01', bitis: '2026-10-31' }, kanitlar: ['E1'] } }, { etiket: 'Kasım', olcu: { tur: 'bos' } }
  ] });
  const component = { kimlik: 'riskler:grafik.1', tur: 'grafik', kaynaklar: ['E1'], veri: {
    cizim: 'cizgi', baslik: 'Görevler', birim: 'adet', seriler: [series('A', 100), series('B', 88)]
  } };
  const view = mountDom(ReportComponent, { component, captions: new Map([[component.kimlik, { numara: 1 }]]) });
  try {
    assert.equal(view.host.querySelectorAll('.ers-line-point').length, 2);
    assert.match(view.host.querySelector('.ers-line-values').textContent, /Veri yok/u);
    const area = view.host.querySelector('.ers-line-area');
    const region = view.host.querySelector('.ers-column-scroll, .ers-chart-scroll');
    const resize = async (height, width) => {
      Object.defineProperty(area, 'clientHeight', { configurable: true, value: height });
      Object.defineProperty(region, 'clientWidth', { configurable: true, value: width });
      await act(async () => {
        window.dispatchEvent(new window.Event('resize'));
        window.dispatchEvent(new window.Event('resize'));
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      });
    };
    Object.defineProperty(region, 'scrollWidth', { value: 350 });
    for (const width of [320, 768, 320, 1440]) {
      const narrow = width < 350;
      await resize(narrow ? 100 : 190, width);
      assert.equal(region.getAttribute('role'), narrow ? 'region' : null);
      assert.equal(region.getAttribute('aria-label'), narrow ? 'Görevler' : null);
      assert.equal(region.tabIndex, narrow ? 0 : -1);
      assert.equal(view.host.querySelectorAll('.ers-line-label')[1].style.visibility, narrow ? 'hidden' : '');
      assert.match(view.host.querySelector('.ers-line-values').textContent, /88/u);
    }
    for (const node of view.host.querySelectorAll('.ers-line-label')) assert.notEqual(node.style.visibility, 'hidden');
  } finally { view.unmount(); }
});

test('eski boşaltma geçmişten çıktığında sonraki taşımanın alternatif kimliği önizlemede kalmaz', () => {
  const olcuKatalogu = ['E1', 'E2'].map((kimlik, i) => ({ kimlik, etiket: kimlik,
    olcu: { tur: 'deger', deger: i + 1, birim: 'adet', kanitlar: [kimlik], donem: { baslangic: '2026-11-02', bitis: '2026-11-08' }, kapsam: { tur: 'rapor' } } }));
  const a = { kimlik: 'oncelikler:grafik.1', kaynak: { tur: 'olcu', olculer: ['E1', 'E2'] }, baslik: 'Plan', konum: 0, cizim: 'cubuk' };
  const c = { ...a, kimlik: 'riskler:grafik.1', baslik: 'Risk' };
  const moved = { ...a, kimlik: 'faaliyetler:grafik.1' };
  const layout = (...charts) => ({ bolumler: ['oncelikler', 'riskler', 'faaliyetler'].map((kimlik) => {
    const bilesenler = charts.filter((chart) => chart.kimlik.startsWith(kimlik + ':'));
    return { kimlik, bilesenler, bloklar: bilesenler.length || kimlik === 'faaliyetler' ? [{ tur: 'paragraf', parcalar: [{ metin: 'Bilgi' }] }] : [] };
  }) });
  const props = (surum, belge, doc = belge) => ({ draft: { kimlik: 'rapor', kompozisyon: { bolumler: [] }, duzen: { olcuKatalogu },
    belge, surum, revizyonlar: Array.from({ length: Math.min(12, surum) }, (_, i) => ({ surum: Math.max(1, surum - 11) + i })) }, doc, docRef: { current: doc } });
  const view = mountComponent(useCompositionEditing, props(1, layout(a, c)));
  try {
    view.render(props(2, layout(c)));
    for (let i = 3; i <= 12; i++) view.render(props(i, layout(moved), layout(a, moved)));
    assert.ok(view.output.previews.get(a.kimlik).component);
    view.render(props(13, layout(moved), layout(a, moved)));
    assert.equal(view.output.previews.get(a.kimlik).component, null);
    assert.ok(view.output.previews.get(moved.kimlik).component);
  } finally { view.unmount(); }
});

test('Rapor üzerinden üretimden sonra Sunum açılınca iki kapakta da geniş başlık yeniden sığdırılır', async () => {
  const { CoverPreview } = await import('../src/features/ai/reports/executive/StudioVisuals.jsx');
  for (const variant of ['koyu', 'acik']) {
    const props = { variant, title: 'W'.repeat(24), visible: false };
    const view = mountDom(CoverPreview, props);
    try {
      const line = view.host.querySelector('[data-fit-cover]');
      let width = 245;
      line.getComputedTextLength = () => width;
      view.render({ ...props, visible: true });
      assert.equal(line.getAttribute('textLength'), '119.6');
      width = 0;
      view.render({ ...props, visible: true, period: 'Aralık' });
      assert.equal(line.getAttribute('textLength'), '119.6');
      width = 60;
      view.render({ ...props, visible: true, title: 'Özet' });
      assert.equal(line.hasAttribute('textLength'), false);
    } finally { view.unmount(); }
  }
});

test('korumalı gösterge satırı kart sayısını yerleşim kuralına bildirir', async () => {
  const { KpiCards } = await import('../src/features/ai/reports/executive/StudioVisuals.jsx');
  const card = (name) => ({ name, etiket: name, degerMetni: '1', aciklama: '' });
  const view = mountDom(KpiCards, { cards: ['a', 'b', 'c', 'd'].map(card) });
  try {
    assert.equal(view.host.querySelector('.ers-kpis').dataset.ersKartSayisi, '4');
    view.render({ cards: [card('a')] });
    assert.equal(view.host.querySelector('.ers-kpis').dataset.ersKartSayisi, '1');
  } finally { view.unmount(); }
});

test('inceleme kartları kayıtlı ve bekleyen bölümde dönem ile veri gününü ayrı gösterir', async () => {
  const { StudioReview } = await import('../src/features/ai/reports/executive/StudioReview.jsx');
  const donem = { baslangic: '2026-11-02', bitis: '2026-11-08' };
  const card = (etiket, deger, period) => ({ etiket, olcu: { tur: 'deger', deger, birim: 'adet', donem: period,
    kapsam: { tur: 'proje', kimlik: 'PRJ-KUZEY' }, kanitlar: ['E1'] } });
  const cards = { kimlik: 'riskler:gosterge_karti.1', tur: 'gosterge_karti', icerik: 'bilesen', kaynaklar: ['E1'],
    veri: { kartlar: [card('Hareket', 4, donem), card('Diğer açık işler', 5, { baslangic: '2026-11-09', bitis: '2026-11-09' })] } };
  const doc = (metin) => ({ bolumler: [{ kimlik: 'riskler', bloklar: [{ tur: 'paragraf', parcalar: [{ metin }] }] }] });
  const belge = doc('İlk metin');
  const draft = { belge, ozgun: belge, durum: 'taslak', iddialar: [], kanitlar: [], sorunluIddialar: [],
    bolumler: [{ kimlik: 'riskler', baslik: 'Riskler', kanitlar: [], aciklamalar: [] }],
    kompozisyon: { rapor: { donem, veri_ani: '2026-11-09T05:30:00Z' }, bolumler: [{ kimlik: 'riskler', bloklar: [cards] }] } };
  for (const document of [belge, doc('Bekleyen metin')]) {
    const view = mountDom(StudioReview, { draft, doc: document, readOnly: false });
    try {
      assert.deepEqual([...view.host.querySelectorAll('.ers-kpi-desc')].map((node) => node.textContent),
        ['2–8 Kasım 2026 · PRJ-KUZEY', '9 Kasım 2026 · PRJ-KUZEY']);
    } finally { view.unmount(); }
  }
});
