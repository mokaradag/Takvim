import assert from 'node:assert/strict';
import test from 'node:test';
import React, { act } from 'react';
import { findElement, mountComponent } from './helpers/clientComponentHarness.mjs';
import { button, click, enter, mountDom } from './helpers/clientDomHarness.mjs';

const { default: StudioLazyPanel } = await import('../src/features/reports/StudioLazyPanel.jsx');
const { default: StudioWorkspace } = await import('../src/features/ai/reports/executive/StudioWorkspace.jsx');
const { ProjectTable } = await import('../src/features/ai/reports/executive/StudioVisuals.jsx');
const { RICH_TEXT_SCHEMA, richTextSectionKey } = await import('../src/domain/ai/report/reportRichText.js');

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
      React.createElement(StudioLazyPanel, { load, fallback, errorTitle: 'Stüdyo yüklenemedi' })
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

test('Stüdyo araması seçimin durumunu, düzenlenen bölümü ve geri alma geçmişini doğru tutar', async () => {
  const originalMatchMedia = window.matchMedia;
  const originalGetClientRects = window.Range.prototype.getClientRects;
  const originalGetBoundingClientRect = window.Range.prototype.getBoundingClientRect;
  let drawer = true;
  window.matchMedia = (query) => ({ matches: drawer && query === '(max-width: 1500px)', addEventListener() {}, removeEventListener() {} });
  window.Range.prototype.getClientRects = () => [];
  window.Range.prototype.getBoundingClientRect = () => ({ left: 0, right: 0, top: 0, bottom: 0 });
  const section = (kimlik, metin) => ({ kimlik, bloklar: [{ tur: 'paragraf', parcalar: [{ metin }] }] });
  const initialDoc = { sema: RICH_TEXT_SCHEMA, bolumler: [section('faaliyetler', 'Alfa'), section('riskler', 'Beta Beta')] };
  const draft = {
    rapor: {}, sunum: { kartlar: [], kaynakNotu: '' }, iddialar: [], kanitlar: [],
    bolumler: initialDoc.bolumler.map(({ kimlik }) => ({ kimlik, baslik: kimlik, kanitlar: [], aciklamalar: [] }))
  };
  function Fixture({ documentEpoch }) {
    const [doc, onDocChange] = React.useState(initialDoc);
    return React.createElement(StudioWorkspace, { draft, doc, documentEpoch, onDocChange });
  }
  const view = mountDom(Fixture, { documentEpoch: 1 });
  const control = (label) => button(label, view.host);
  const frame = () => act(async () => { await new Promise(requestAnimationFrame); });
  const editor = (id) => view.host.querySelector(`#ers-editor-${id}`);
  const count = () => view.host.querySelector('.ers-find-count').textContent;
  try {
    const outlineItems = view.host.querySelectorAll('.ers-outline-item');
    click(control('Anahattı göster'));
    assert.equal(document.activeElement, outlineItems[0]);
    click(outlineItems[1]);
    assert.equal(document.activeElement.id, 'ers-h-riskler');
    drawer = false;
    click(outlineItems[0]);
    assert.equal(document.activeElement, outlineItems[0]);

    click(control('Bul ve değiştir'));
    const query = view.host.querySelector('input[type="search"]');
    const replacement = view.host.querySelector('.ers-find input[type="text"]');
    enter(query, 'Alfa');
    enter(replacement, 'Gamma');
    click(control('Değiştir'));
    assert.equal(editor('faaliyetler').textContent, 'Gamma');
    enter(query, 'Beta');
    enter(replacement, 'Betamax');
    click(control('Değiştir'));
    assert.equal(editor('riskler').textContent, 'Betamax Beta');
    assert.equal(view.host.querySelector('[role="toolbar"]').getAttribute('aria-controls'), 'ers-editor-riskler');
    await frame();
    assert.equal(control('Geri al').disabled, false);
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
    await frame();
    assert.equal(control('Geri al').disabled, false, 'yerel içerik ve üst bileşen güncellemeleri geçmişi korur');
    view.render({ documentEpoch: 2 });
    await frame();
    assert.equal(editor('riskler').textContent, 'Betamax Betamax');
    assert.equal(control('Geri al').disabled, true, 'aynı içerikteki sunucu sürümü geçmişi temizler');
  } finally {
    view.unmount();
    window.matchMedia = originalMatchMedia;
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
  const originalMatchMedia = window.matchMedia;
  const originalResizeObserver = globalThis.ResizeObserver;
  window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  const view = mountDom(Fixture);
  try {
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
    act(() => highlight.focus());
    writeHighlight('AB');
    assert.equal(highlight.value, '');
    assert.match(view.host.querySelector('[role="status"]').textContent, /Metin sınırı/u);
    writeHighlight('A');
    assert.equal(highlight.value, 'A');
    assert.equal(button('Paragraf', view.host).disabled, true);
    assert.equal(button('Geri al', view.host).disabled, true);
  } finally {
    view.unmount();
    window.matchMedia = originalMatchMedia;
    globalThis.ResizeObserver = originalResizeObserver;
  }
});

test('boş bloklarla birlikte eski seçim konumu kaybolursa pasaj önerisi belgeyi değiştirmez', async (t) => {
  const originalMatchMedia = window.matchMedia;
  window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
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
  const view = mountDom(StudioWorkspace, props);
  try {
    const editor = () => view.host.querySelector('#ers-editor-riskler');
    act(() => {
      editor().focus();
      const text = editor().lastElementChild.firstChild;
      document.getSelection().setBaseAndExtent(text, 0, text, 6);
      document.dispatchEvent(new Event('selectionchange'));
    });
    click(button('Bilgin ile düzelt', view.host));
    await act(async () => click(button('Öneri iste', view.host)));
    assert.equal(requests[0]?.secim, 'Mevcut');
    view.render({ ...props, doc: reloadedDoc, documentEpoch: 2 });
    click(button('Öneriyi uygula', view.host));
    assert.match(view.host.querySelector('[role="alert"]').textContent, /Seçili metin öneri istendikten sonra değişti/u);
    assert.equal(editor().textContent, 'Mevcut inceleme');
  } finally {
    view.unmount();
    window.matchMedia = originalMatchMedia;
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
