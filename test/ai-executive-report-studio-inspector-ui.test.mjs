/**
 * Bilgin Aşama 4I-E4B — kaynak inceleme penceresi ve bağlamsal "Bölüm" sekmesi (JSDOM). İnceleme yalnızca belge
 * kimliğini gönderir; kapsam isteği sonucu açıklanıp iki adımlı onaydan sonra gider, "Geri dön" hiçbir istek
 * göndermez. Salt okunur kipte kapsam denetimi yoktur. Excel ızgarasında boş hücre boş kalır. Bölüm sekmesi başlık,
 * amaç, kaynaklar ve eylemleri taslak görünümünden okur. Sunucu yanıtları sentetiktir.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import React, { act } from 'react';
import { button, click, enter, key, mountDom } from './helpers/clientDomHarness.mjs';

const { StudioSourceInspector } = await import('../src/features/ai/reports/executive/StudioSourceInspector.jsx');
const { StudioSectionPanel } = await import('../src/features/ai/reports/executive/StudioSectionPanel.jsx');
const { RICH_TEXT_SCHEMA } = await import('../src/domain/ai/report/reportRichText.js');

const SESSION = 'AbCdEfGhIjKlMnOpQrStUvWx';
const pair = (kullanilan, sinir) => ({ kullanilan, sinir });
const session = (kapsam = null) => ({
  oturum: SESSION, kalanMs: 1_800_000, isleniyor: false,
  belgeler: [{ kimlik: 'Y1', ad: 'durum.pdf', dosyaTuru: 'pdf', boyut: 2048, karakter: 120, uyarilar: [], ...(kapsam ? { kapsam } : {}) }],
  butce: { belge: pair(1, 5), boyut: pair(2048, 31457280), karakter: pair(120, 100000), pdfSayfa: pair(3, 100), calismaSayfasi: pair(0, 10), hucre: pair(0, 10000) }
});
const pdfPreview = (kapsam = null) => ({
  kimlik: 'Y1', ad: 'durum.pdf', dosyaTuru: 'pdf', karakter: 120, ozet: { sayfa: 3, okunan_sayfa: 2 },
  uyarilar: [{ kod: 'okunamayan_sayfa', sayi: 1, metin: '1 sayfada okunabilir metin bulunamadı.' }], kapsam, kapsanabilir: true,
  sayfalar: [
    { sayfa: 1, durum: 'okundu', metin: 'Birinci sayfa özeti', kapsamda: true },
    { sayfa: 2, durum: 'metinsiz', metin: '', kapsamda: !kapsam },
    { sayfa: 3, durum: 'okundu', metin: 'Üçüncü sayfa notu', kapsamda: !kapsam }
  ]
});
const xlsxPreview = () => ({
  kimlik: 'Y1', ad: 'tablo.xlsx', dosyaTuru: 'xlsx', karakter: 60, ozet: { calisma_sayfasi: 2, hucre: 4 }, uyarilar: [], kapsam: null, kapsanabilir: true,
  calismaSayfalari: [
    { ad: 'Bütçe', aralik: 'A1:B2', kapsamda: true, satirlar: [{ satir: 1, hucreler: [{ sutun: 1, deger: 'Kalem' }, { sutun: 2, deger: 'Tutar' }] }, { satir: 2, hucreler: [{ sutun: 1, deger: 'Donanım' }] }] },
    { ad: 'Notlar', aralik: 'A1', kapsamda: true, satirlar: [{ satir: 1, hucreler: [{ sutun: 1, deger: 'Not' }] }] }
  ]
});

/**
 * PATCH isteklerini kaydeder; kapsamlı istekte verilen önizleme ve değişiklik bilgisini döndürür. React StrictMode
 * geliştirme kipinde etkiyi iki kez bağladığı için ilk önizleme isteği iptal edilir; dizi yalnızca iptal edilmeyen
 * istekleri verir.
 */
function inspectorServer(t, { preview, scoped = null }) {
  const all = [];
  const requests = new Proxy(all, { get: (target, property) => Reflect.get(target.filter(({ signal }) => !signal?.aborted), property) });
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const body = JSON.parse(init.body);
    all.push({ url, method: init.method, body, signal: init.signal });
    const changed = 'kapsam' in body;
    return Response.json({ belge: changed && scoped ? scoped : preview, kaynakOturumu: session(changed && scoped ? scoped.kapsam : null), degisti: changed, gecersizTaslak: changed ? 1 : 0 });
  });
  return requests;
}

async function settle() {
  for (let turn = 0; turn < 5; turn += 1) await act(async () => { await new Promise(setImmediate); });
}

test('inceleme penceresi: ilk istek yalnızca belge kimliğidir; PDF kapsamı sonucu açıklanıp iki adımlı onayla gönderilir', async (t) => {
  const scoped = pdfPreview({ tur: 'sayfa', sayfa: [1, 1], etiket: 'Sayfa 1', karakter: 40 });
  const requests = inspectorServer(t, { preview: pdfPreview(), scoped });
  const adopted = [];
  let closed = 0;
  const view = mountDom(StudioSourceInspector, {
    sessionId: SESSION, documentId: 'Y1', documentName: 'durum.pdf', editable: true, placement: 'Bilgin uygun bölümlere yerleştirir', remainingMinutes: 30,
    onSession: (value, meta) => adopted.push(meta), onFailure: () => assert.fail('hata beklenmez'), onClose: () => { closed += 1; }
  });
  try {
    await settle();
    assert.deepEqual(requests.map(({ method, body }) => [method, body]), [['PATCH', { belge: 'Y1' }]], 'açılış yalnızca inceleme ister');
    assert.ok(requests[0].url.endsWith(`/sources/${SESSION}`));
    const dialog = view.host.querySelector('[role="dialog"]');
    assert.equal(dialog.getAttribute('aria-modal'), 'true');
    assert.equal(document.activeElement.getAttribute('aria-label'), 'Kapat', 'odak kapatma düğmesindedir');
    assert.match(dialog.textContent, /3 sayfa · 2 sayfası okundu/u);
    assert.match(dialog.textContent, /30 dakika sonra silinir/u);
    assert.match(dialog.textContent, /İnceleme model çağırmaz ve taslağı değiştirmez/u);
    const pages = [...dialog.querySelectorAll('.ers-inspector-page')];
    assert.deepEqual(pages.map((page) => page.getAttribute('aria-label')), ['Sayfa 1, Okundu, kapsamda', 'Sayfa 2, Metin yok, kapsamda', 'Sayfa 3, Okundu, kapsamda']);
    const before = dialog.querySelector('.ers-inspector-text');
    before.scrollTop = 110;
    click(pages[2]);
    assert.equal(dialog.querySelector('.ers-inspector-text').scrollTop, 0);
    click(pages[1]);
    assert.match(dialog.querySelector('.ers-inspector-preview').textContent, /okunabilir metin bulunamadı/u, 'metinsiz sayfa için metin uydurulmaz');
    assert.equal(dialog.querySelector('.ers-inspector-consequence'), null, 'değişiklik yokken sonuç kutusu yoktur');
    const apply = button('Kapsamı uygula…', dialog);
    assert.equal(apply.getAttribute('aria-disabled'), 'true');

    click(dialog.querySelectorAll('input[type="radio"]')[1]);
    const [first, last] = dialog.querySelectorAll('.ers-inspector-range input');
    enter(last, '2');
    enter(first, '2');
    assert.match(dialog.textContent, /Seçilen sayfalarda okunabilir metin yok/u, 'okunamaz aralık uygulanamaz');
    assert.equal(button('Kapsamı uygula…', dialog).getAttribute('aria-disabled'), 'true');
    enter(first, '1');
    enter(last, '1');
    assert.equal(pages[2].getAttribute('aria-label'), 'Sayfa 3, Okundu, kapsam dışında');
    const consequence = dialog.querySelector('.ers-inspector-consequence');
    assert.match(consequence.textContent, /Kapsam daraltılacak/u);
    assert.match(consequence.textContent, /yalnızca 1\. sayfayı/u);
    assert.match(consequence.textContent, /yeniden üretmeniz gerekir/u);

    click(button('Kapsamı uygula…', dialog));
    assert.match(dialog.textContent, /Kapsam değiştirilsin mi\?/u);
    assert.ok(document.activeElement.classList.contains('ers-inspector-confirm'), 'onay sorusu odağa alınır');
    assert.equal(document.activeElement.tabIndex, 0);
    click(button('Geri dön', dialog));
    assert.equal(document.activeElement, button('Kapsamı uygula…', dialog));
    assert.equal(requests.length, 1, '"Geri dön" istek göndermez');
    click(button('Kapsamı uygula…', dialog));
    const yes = button('Evet, kapsamı değiştir', dialog);
    const warning = document.getElementById(yes.getAttribute('aria-describedby'));
    assert.match(warning.textContent, /1\. sayfayı.*taslakları kullanılamaz/u);
    assert.ok(warning.closest('footer'));
    click(yes);
    await settle();
    assert.deepEqual(requests.at(-1).body, { belge: 'Y1', kapsamSurumu: 0, kapsam: { tur: 'sayfa', sayfa: [1, 1] } });
    assert.deepEqual(adopted.at(-1), { changed: true, invalidated: 1 });
    assert.equal(dialog.querySelector('.ers-inspector-status').textContent, 'Kapsam güncellendi: Sayfa 1. 1 rapor taslağı geçersiz kılındı.');
    assert.equal(document.activeElement, dialog.querySelector('.ers-inspector-status'), 'sonuç ekran okuyucuya duyurulur');
    key('Escape', dialog);
    assert.equal(closed, 1, 'Escape pencereyi kapatır');
  } finally { view.unmount(); }
});

test('inceleme penceresi: meşgul yanıttan sonra önizleme yeniden yüklenirken eski görünümden kapsam uygulanamaz', async (t) => {
  // Kapsam isteği SOURCE_BUSY alınca pencere önizlemeyi yeniden ister. Yanıt gelene kadar görünüm eskidir; bu sırada
  // "Kapsamı uygula…" ne onay adımını açar ne de istek gönderir.
  const bodies = [];
  t.mock.method(globalThis, 'fetch', (url, init) => {
    const body = JSON.parse(init.body);
    if (init.signal?.aborted) return Promise.reject(new DOMException('İptal', 'AbortError'));
    bodies.push(body);
    if ('kapsam' in body) return Promise.resolve(Response.json({ error: { code: 'SOURCE_BUSY', message: 'Kaynak oturumunda süren bir işlem var.' } }, { status: 409 }));
    if (bodies.filter((item) => !('kapsam' in item)).length > 2) {
      return new Promise((resolve, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('İptal', 'AbortError'))));
    }
    return Promise.resolve(Response.json({ belge: pdfPreview(), kaynakOturumu: session(), degisti: false, gecersizTaslak: 0 }));
  });
  const view = mountDom(StudioSourceInspector, { sessionId: SESSION, documentId: 'Y1', documentName: 'durum.pdf', editable: true, onClose() {} });
  try {
    await settle();
    const dialog = view.host.querySelector('[role="dialog"]');
    click(dialog.querySelectorAll('input[type="radio"]')[1]);
    const [first, last] = dialog.querySelectorAll('.ers-inspector-range input');
    enter(first, '1');
    enter(last, '1');
    click(button('Kapsamı uygula…', dialog));
    click(button('Evet, kapsamı değiştir', dialog));
    await settle();
    assert.equal(bodies.filter((item) => 'kapsam' in item).length, 1, 'tek kapsam isteği gönderildi');
    assert.match(dialog.querySelector('.ers-inspector-status').textContent, /süren bir işlem var/u);
    assert.equal(dialog.getAttribute('aria-busy'), 'true', 'önizleme yeniden yükleniyor');
    const apply = button('Kapsamı uygula…', dialog);
    assert.equal(apply.getAttribute('aria-disabled'), 'true', 'yükleme sürerken kapsam uygulanamaz');
    click(apply);
    assert.equal(dialog.textContent.includes('Kapsam değiştirilsin mi?'), false, 'onay adımı açılmaz');
    assert.equal(bodies.filter((item) => 'kapsam' in item).length, 1, 'yeni kapsam isteği gönderilmez');
  } finally { view.unmount(); }
});

test('inceleme penceresi: salt okunur kipte kapsam denetimi yoktur ve kapsamlı istek gönderilemez', async (t) => {
  const requests = inspectorServer(t, { preview: pdfPreview({ tur: 'sayfa', sayfa: [1, 1], etiket: 'Sayfa 1', karakter: 40 }) });
  const view = mountDom(StudioSourceInspector, { sessionId: SESSION, documentId: 'Y1', documentName: 'durum.pdf', editable: false, onClose() {} });
  try {
    await settle();
    const dialog = view.host.querySelector('[role="dialog"]');
    assert.equal(dialog.querySelector('input[type="radio"]'), null);
    assert.equal([...dialog.querySelectorAll('button')].some((node) => node.textContent === 'Kapsamı uygula…'), false);
    assert.match(dialog.textContent, /Kayıtlı kapsam gösteriliyor/u);
    assert.match(dialog.textContent, /Kullanılan kapsamSayfa 1/u);
    assert.match(dialog.textContent, /40 \/ 120 karakter kullanılıyor/u);
    click(dialog.querySelectorAll('.ers-inspector-page')[2], { shiftKey: true });
    assert.deepEqual(requests.map(({ body }) => body), [{ belge: 'Y1' }]);
  } finally { view.unmount(); }
});

test('inceleme penceresi: Excel ızgarası boş hücreyi boş gösterir, hücre tıklaması ve yazılan aralık denetlenir', async (t) => {
  const requests = inspectorServer(t, { preview: xlsxPreview() });
  const view = mountDom(StudioSourceInspector, { sessionId: SESSION, documentId: 'Y1', documentName: 'tablo.xlsx', editable: true, onClose() {} });
  try {
    await settle();
    const dialog = view.host.querySelector('[role="dialog"]');
    const cells = () => [...dialog.querySelectorAll('.ers-inspector-grid tbody td')];
    assert.deepEqual(cells().map((cell) => cell.textContent), ['Kalem', 'Tutar', 'Donanım', '']);
    assert.ok(cells()[3].classList.contains('is-empty'), 'eksik hücre sıfır değil, boştur');
    assert.match(dialog.textContent, /Formüller çalıştırılmaz; boş hücre sıfır sayılmaz/u);
    const sheets = dialog.querySelectorAll('.ers-chip');
    click(sheets[1]);
    click(dialog.querySelectorAll('input[type="radio"]')[1]);
    assert.equal(dialog.querySelector('.ers-inspector-cells').value, 'A1');
    click(sheets[0]);
    assert.equal(dialog.querySelector('.ers-inspector-cells').value, 'A1:B2');
    click(cells()[0]);
    assert.equal(dialog.querySelector('.ers-inspector-cells').value, 'A1');
    assert.ok(cells()[0].classList.contains('is-anchor'));
    click(cells()[2]);
    assert.equal(dialog.querySelector('.ers-inspector-cells').value, 'A1:A2');
    assert.deepEqual(cells().map((cell) => cell.classList.contains('is-selected')), [true, false, true, false]);
    enter(dialog.querySelector('.ers-inspector-cells'), 'A1:C9');
    assert.match(dialog.querySelector('.ers-field-error').textContent, /dolu alanın \(A1:B2\) içinde/u);
    assert.equal(button('Kapsamı uygula…', dialog).getAttribute('aria-disabled'), 'true');
    enter(dialog.querySelector('.ers-inspector-cells'), 'b1:b2');
    assert.match(dialog.querySelector('.ers-inspector-consequence').textContent, /“Bütçe” çalışma sayfasındaki B1:B2 aralığını/u);
    click([...dialog.querySelectorAll('.ers-chip')].find((chip) => chip.textContent.startsWith('Notlar')));
    assert.equal(dialog.querySelector('.ers-inspector-cells').value, 'A1', 'sayfa değişince aralık o sayfanın dolu alanına geçer');
    assert.deepEqual(requests.map(({ body }) => body), [{ belge: 'Y1' }], 'seçim değişiklikleri istek göndermez');
  } finally { view.unmount(); }
});

// ------------------------------------------------------------------ Bölüm sekmesi

const block = (tur, metin) => ({ tur, parcalar: [{ metin }] });
const sectionDraft = ({ restricted = false, heading = false } = {}) => ({
  bolumler: [{ kimlik: 'ozel_1', baslik: 'Tedarik Durumu', rol: 'genel', ozel: true, amac: 'Tedarik gecikmelerini özetler.', zorunlu: false, duzenlendi: false, incelendi: true, sozcuk: 4, sozcukAraligi: [80, 140] }],
  kompozisyon: { duzen: [] },
  kaynaklar: { oturum: SESSION, ekBilgi: true, belgeler: [
    { kimlik: 'Y1', ad: 'durum.pdf', dosyaTuru: 'pdf', kapsam: 'Sayfa 1–3' },
    { kimlik: 'Y2', ad: 'tablo.xlsx', dosyaTuru: 'xlsx' }
  ] },
  yapi: { kaynakYerlesimi: restricted ? 'atamali' : 'otomatik', bolumler: [{ kimlik: 'ozel_1', rol: 'genel', ozel: true, ...(restricted ? { kaynaklar: ['Y1'] } : {}) }] },
  _doc: { sema: RICH_TEXT_SCHEMA, bolumler: [{ kimlik: 'ozel_1', bloklar: heading ? [block('alt_baslik', 'Ara'), block('paragraf', 'Bir iki üç dört.')] : [block('paragraf', 'Bir iki üç dört.')] }] }
});

function mountPanel(options = {}, handlers = {}) {
  const draft = sectionDraft(options);
  return mountDom(StudioSectionPanel, { draft, doc: draft._doc, sectionId: 'ozel_1', number: '3', edited: Boolean(options.edited), readOnly: false,
    reviewed: options.reviewed ?? true, componentsAvailable: options.componentsAvailable ?? true,
    onResynthesize() {}, onConfigure() {}, onComponents() {}, onInspectSource() {}, ...handlers });
}

test('bölüm sekmesi: başlık, rol, amaç, uzunluk ve kaynak kapsamı tek yerde; eylemler yalnızca yöneticinin tıklamasıyla çalışır', () => {
  const calls = [];
  const view = mountPanel({ edited: true }, {
    onResynthesize: () => calls.push('sentez'), onConfigure: () => calls.push('yapilandir'), onComponents: () => calls.push('bilesen'), onInspectSource: (item) => calls.push(`incele:${item.kimlik}`)
  });
  try {
    const text = view.host.textContent;
    assert.match(text, /Tedarik Durumu/u);
    assert.match(text, /Düzenlendi/u);
    assert.match(text, /İncelendi/u);
    assert.match(text, /Tedarik gecikmelerini özetler\./u);
    assert.match(text, /4 sözcük · önerilen 80–140/u);
    assert.match(text, /Bu bölümde bileşen yok/u);
    assert.match(text, /Bilgin, rapordaki ek kaynakları uygun bölümlere kendisi yerleştirdi/u);
    assert.deepEqual([...view.host.querySelectorAll('.ers-sp-sources strong')].map((node) => node.textContent), ['Yöneticinin ek bilgisi', 'durum.pdf', 'tablo.xlsx']);
    assert.match(text, /Kapsam: Sayfa 1–3/u);
    assert.match(text, /Kapsam: Tüm belge/u);
    assert.equal(calls.length, 0, 'sekme açılışı hiçbir eylem başlatmaz');
    click(button('durum.pdf kaynağını incele, belge 1', view.host));
    click(button('Bölümü yeniden sentezle…', view.host));
    click(button('Bileşenleri düzenle', view.host));
    click(button('Başlık, amaç ve kaynakları yapılandır', view.host));
    assert.deepEqual(calls, ['incele:Y1', 'sentez', 'bilesen', 'yapilandir']);
    assert.match(text, /Kaynak kapsamı ya da kaynağın kaldırılması/u);
    assert.match(text, /Bölüm sırası \(Özelleştirilmiş yapıda\): anahattan değişir; yeniden üretim gerekmez/u, 'sıra değişikliği yeniden üretim istemez');
    assert.equal(/amaç, sıra/u.test(text), false);
  } finally { view.unmount(); }
});

test('bölüm sekmesi: kaydedilmemiş düzenlemesi olan bölüm incelenmiş görünmez; bileşen düzenleme kapalıysa eylemi yoktur', () => {
  // Anahat kaydedilmemiş düzenlemesi olan bölümü incelenmemiş sayar; sekme aynı değeri çalışma alanından alır.
  // Bileşen düzenleme kapalı raporda "Bileşenleri düzenle" boş bir panele götürmemelidir.
  const view = mountPanel({ edited: true, reviewed: false, componentsAvailable: false });
  try {
    assert.equal(view.host.querySelector('.ers-badge.is-reviewed'), null, 'İncelendi rozeti gösterilmez');
    assert.match(view.host.textContent, /Düzenlendi/u);
    assert.equal([...view.host.querySelectorAll('button')].some((node) => node.textContent.includes('Bileşenleri düzenle')), false);
    assert.ok(button('Bölümü yeniden sentezle…', view.host), 'diğer eylemler kalır');
  } finally { view.unmount(); }
});

test('bölüm sekmesi: atamalı yapıda yalnızca izin verilen kaynak görünür; alt başlıklı bölüm bütün olarak yeniden sentezlenemez', () => {
  const view = mountPanel({ restricted: true, heading: true });
  try {
    assert.deepEqual([...view.host.querySelectorAll('.ers-sp-sources strong')].map((node) => node.textContent), ['durum.pdf']);
    assert.match(view.host.textContent, /Bu bölümün kullanmasına izin verilen kaynaklar/u);
    assert.equal(button('Bölümü yeniden sentezle…', view.host).disabled, true);
    assert.match(view.host.textContent, /Alt başlıklı bölüm bütün olarak yeniden sentezlenemez/u);
  } finally { view.unmount(); }
});

test('meşgul oturumda giriş korunur, sonucu belirsiz yazmada sunucudaki kapsam geri gelir', async (t) => {
  let busy = true;
  let writes = 0;
  const updated = { tur: 'sayfa', sayfa: [3, 3], etiket: 'Sayfa 3', karakter: 40 };
  const views = [];
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    if ('kapsam' in JSON.parse(init.body)) {
      writes += 1;
      if (busy) return Response.json({ error: { code: 'SOURCE_BUSY', message: 'Oturum meşgul.' } }, { status: 409 });
      throw new TypeError('Bağlantı kesildi');
    }
    const scope = busy ? null : updated;
    return Response.json({ belge: pdfPreview(scope), kaynakOturumu: session(scope), degisti: false, gecersizTaslak: 0 });
  });
  const view = mountDom(StudioSourceInspector, { sessionId: SESSION, documentId: 'Y1', documentName: 'durum.pdf', editable: true,
    onSession: (value) => views.push(value), onClose() {} });
  try {
    await settle();
    const dialog = view.host.querySelector('[role="dialog"]');
    click(dialog.querySelectorAll('input[type="radio"]')[1]);
    const range = () => [...dialog.querySelectorAll('.ers-inspector-range input')].map((input) => input.value);
    enter(dialog.querySelectorAll('.ers-inspector-range input')[1], '1');
    for (const expected of [['1', '1'], ['3', '3']]) {
      click(button('Kapsamı uygula…', dialog));
      click(button('Evet, kapsamı değiştir', dialog));
      await settle();
      assert.deepEqual(range(), expected);
      assert.equal(dialog.querySelector('.ers-inspector-status').textContent, 'Sunucudaki güncel kapsam okundu.');
      if (busy) {
        view.render({ sessionId: SESSION, documentId: 'Y1', documentName: 'durum.pdf', editable: false, onClose() {} });
        assert.equal(dialog.querySelectorAll('.ers-inspector-page.is-out').length, 0, 'uygulanmamış seçim kayıtlı kapsam gibi gösterilmez');
        view.render();
        assert.deepEqual(range(), expected, 'düzenleme açılınca aynı sürümdeki bekleyen aralık korunur');
      }
      busy = false;
    }
    assert.equal(writes, 2, 'yalnızca yöneticinin iki onayı yazma isteği gönderir');
    assert.deepEqual(views.at(-1).belgeler[0].kapsam, updated);
  } finally { view.unmount(); }
});

test('bölüm sekmesi dönüştürme iletisine sığmayan bölüm için yeniden sentez önermez', () => {
  const doc = sectionDraft()._doc;
  doc.bolumler[0].bloklar = Array.from({ length: 9 }, () => block('paragraf', 'a'.repeat(3620)));
  const view = mountPanel({}, { doc });
  try {
    assert.equal(button('Bölümü yeniden sentezle…', view.host).disabled, true);
    assert.match(view.host.textContent, /Önce bölümü kısaltın/u);
    assert.doesNotMatch(view.host.textContent, /Daha az blok seçin/u);
  } finally { view.unmount(); }
});

test('ters PDF seçimi ilk tıklamayı korur ve kayıt sırasında yeni aralık seçilemez', async (t) => {
  const preview = pdfPreview();
  preview.sayfalar = Array.from({ length: 6 }, (_, i) => ({ sayfa: i + 1, metin: 'Sayfa metni', durum: 'okundu', kapsamda: true }));
  const pending = Promise.withResolvers();
  t.mock.method(globalThis, 'fetch', async (_url, init) => 'kapsam' in JSON.parse(init.body) ? pending.promise
    : Response.json({ belge: preview, kaynakOturumu: session(), degisti: false, gecersizTaslak: 0 }));
  const view = mountDom(StudioSourceInspector, { sessionId: SESSION, documentId: 'Y1', documentName: 'durum.pdf', editable: true, onClose() {} });
  try {
    await settle();
    const pages = view.host.querySelectorAll('.ers-inspector-page');
    const extend = (n) => act(() => { pages[n - 1].dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true })); });
    const range = () => [...view.host.querySelectorAll('.ers-inspector-range input')].map((input) => input.value);
    assert.equal(view.host.querySelector('.ers-inspector-text').tabIndex, 0);
    click(pages[4]);
    extend(3);
    extend(2);
    assert.deepEqual(range(), ['2', '5']);
    extend(4);
    extend(2);
    assert.deepEqual(range(), ['2', '5'], 'Seçili sayfaya uzatma aralığı daraltmaz.');
    click(pages[3]);
    extend(6);
    assert.deepEqual(range(), ['2', '6'], 'önizleme aralığın başını değiştirmez');
    click(button('Kapsamı uygula…', view.host));
    click(button('Evet, kapsamı değiştir', view.host));
    extend(1);
    assert.deepEqual(range(), ['2', '6']);
    assert.equal(button('Uygulanıyor…', view.host).disabled, true);
    await act(async () => pending.resolve(Response.json({ belge: preview, kaynakOturumu: session(), degisti: false, gecersizTaslak: 0 })));
  } finally { view.unmount(); }
});

test('kaynak kartı taslak açılırken yazmaz, meşgul oturumu yeniden denetler ve belirsiz yazmayı doğrulanmış saymaz', async (t) => {
  const { StudioSources } = await import('../src/features/ai/reports/executive/StudioSources.jsx');
  let current;
  let busy = true;
  let lost = false;
  let missing = false;
  const options = { durum: 'acik', sinirlar: { ekBilgi: 8000, belge: 5, dosyaBoyutu: 10485760, toplamBoyut: 31457280, omurDakika: 60 } };
  function Fixture({ loadingDraft }) {
    const [value, onChange] = React.useState({ oturum: SESSION, ekBilgi: '', belgeSayisi: 0 });
    current = value;
    return React.createElement(StudioSources, { value, onChange, options, loadingDraft });
  }
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    if (init.method === 'GET') return Response.json({ kaynakOturumu: missing ? { ...session(), belgeler: [] } : session() });
    if (missing) return Response.json({ error: { code: 'SOURCE_DOCUMENT_NOT_FOUND', message: 'Belge kaldırıldı.' } }, { status: 404 });
    if ('kapsam' in JSON.parse(init.body)) lost = true;
    if (lost) throw new TypeError('Bağlantı kesildi');
    return Response.json({ belge: pdfPreview(), kaynakOturumu: { ...session(), isleniyor: busy }, degisti: false, gecersizTaslak: 0 });
  });
  const view = mountDom(Fixture, { loadingDraft: true });
  try {
    await settle();
    click(view.host.querySelector('.ers-source-inspect'));
    await settle();
    const dialog = view.host.querySelector('.ers-inspector');
    assert.equal(current.dogrulandi, false);
    busy = false;
    button('Kaynak oturumunu yeniden denetle', dialog).focus();
    click(button('Kaynak oturumunu yeniden denetle', dialog));
    await settle();
    assert.equal(current.dogrulandi, true);
    assert.ok(dialog.contains(document.activeElement), 'yeniden denetleme odağı pencerede tutar');
    assert.equal(dialog.querySelector('fieldset'), null);
    view.render({ loadingDraft: false });
    click(dialog.querySelectorAll('input[type="radio"]')[1]);
    enter(dialog.querySelectorAll('.ers-inspector-range input')[1], '1');
    click(button('Kapsamı uygula…', dialog));
    click(button('Evet, kapsamı değiştir', dialog));
    await settle();
    assert.equal(current.dogrulandi, false);
    missing = true;
    click(button('Yeniden dene', dialog));
    await settle();
    assert.equal(view.host.querySelector('.ers-inspector'), null);
    assert.equal(current.dogrulandi, true);
    assert.deepEqual(current.belgeKimlikleri, []);
    assert.match(view.host.textContent, /Belge artık kaynak oturumunda değil/u);
    await act(async () => new Promise(requestAnimationFrame));
    assert.ok(document.activeElement === view.host.querySelector('h3'), 'belge kaldırılınca odak kart başlığına döner');
  } finally { view.unmount(); }
});

test('kapsam kaydından sonra dönen eski oturum okuması yeni kapsamı ezmez', async (t) => {
  const { StudioSources } = await import('../src/features/ai/reports/executive/StudioSources.jsx');
  const write = Promise.withResolvers();
  const refresh = Promise.withResolvers();
  let clock = 0;
  let signal;
  let current;
  t.mock.method(performance, 'now', () => clock);
  const options = { durum: 'acik', sinirlar: { ekBilgi: 8000, belge: 5, dosyaBoyutu: 10485760, toplamBoyut: 31457280, omurDakika: 60 } };
  function Fixture() {
    const [value, onChange] = React.useState({ oturum: SESSION, ekBilgi: '', belgeSayisi: 0 });
    current = value;
    return React.createElement(StudioSources, { value, onChange, options });
  }
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    if (init.method === 'GET' && clock) {
      signal = init.signal;
      return refresh.promise;
    }
    if (init.method === 'GET') return Response.json({ kaynakOturumu: session() });
    if ('kapsam' in JSON.parse(init.body)) return write.promise;
    return Response.json({ belge: pdfPreview(), kaynakOturumu: session(), degisti: false, gecersizTaslak: 0 });
  });
  const view = mountDom(Fixture, {});
  try {
    await settle();
    click(view.host.querySelector('.ers-source-inspect'));
    await settle();
    const dialog = view.host.querySelector('.ers-inspector');
    click(dialog.querySelectorAll('input[type="radio"]')[1]);
    enter(dialog.querySelectorAll('.ers-inspector-range input')[1], '1');
    click(button('Kapsamı uygula…', dialog));
    click(button('Evet, kapsamı değiştir', dialog));
    clock = current.sureSonu + 1;
    view.render({});
    await settle();
    assert.equal(signal.aborted, false);
    const scope = { tur: 'sayfa', sayfa: [1, 1], etiket: 'Sayfa 1', karakter: 40 };
    await act(async () => write.resolve(Response.json({ belge: pdfPreview(scope), kaynakOturumu: session(scope), degisti: true, gecersizTaslak: 0 })));
    assert.equal(signal.aborted, true);
    await act(async () => refresh.resolve(Response.json({ kaynakOturumu: session() })));
    assert.equal(current.belgeOzetleri[0].kapsamAnahtari, 'sayfa:1-1');
  } finally { view.unmount(); }
});

test('salt okunur Excel gezintisi düzenleme açılınca başka sayfaya aralık taşımaz', async (t) => {
  const preview = xlsxPreview();
  preview.kapsam = { tur: 'hucre', sayfa: 'Bütçe', aralik: 'A1', etiket: 'Bütçe A1', karakter: 5 };
  preview.calismaSayfalari[1].kapsamda = false;
  inspectorServer(t, { preview });
  const props = { sessionId: SESSION, documentId: 'Y1', documentName: 'tablo.xlsx', editable: false, onClose() {} };
  const view = mountDom(StudioSourceInspector, props);
  try {
    await settle();
    click(view.host.querySelectorAll('.ers-chip')[1]);
    assert.equal(view.host.querySelector('td.is-selected'), null);
    view.render({ ...props, editable: true });
    assert.equal(button('Kapsamı uygula…', view.host).getAttribute('aria-disabled'), 'true');
    assert.match(view.host.querySelector('.ers-chip.is-active').textContent, /Bütçe/u);
    click(view.host.querySelectorAll('.ers-chip')[1]);
    view.render(props);
    assert.match(view.host.querySelector('.ers-chip.is-active').textContent, /Bütçe/u);
  } finally { view.unmount(); }
});

test('Excel önerisi kaydedilmeden uzak hücreyi gösterir, salt okuma kayıtlı aralığa döner', async (t) => {
  const preview = xlsxPreview();
  Object.assign(preview.calismaSayfalari[0], { aralik: 'A1:A201', secim: 'A1', satirlar: [
    { satir: 1, hucreler: [{ sutun: 1, deger: 'Yakın' }] }, { satir: 201, hucreler: [{ sutun: 1, deger: 'Uzak' }] }
  ] });
  preview.kapsam = { tur: 'hucre', sayfa: 'Bütçe', aralik: 'A1' };
  const requests = inspectorServer(t, { preview });
  const props = { sessionId: SESSION, documentId: 'Y1', documentName: 'tablo.xlsx', editable: true, onClose() {} };
  const view = mountDom(StudioSourceInspector, props);
  try {
    await settle();
    enter(view.host.querySelector('.ers-inspector-cells'), 'A201');
    assert.equal(view.host.querySelector('.ers-inspector-grid tbody td').textContent, 'Uzak');
    view.render({ ...props, editable: false });
    assert.equal(view.host.querySelector('.ers-inspector-grid tbody td').textContent, 'Yakın');
    assert.equal(requests.length, 1);
  } finally { view.unmount(); }
});

test('önizleme hatasında yeniden deneme odağı kalıcı kapatma düğmesine verir', async (t) => {
  let failed = true;
  t.mock.method(globalThis, 'fetch', async () => {
    if (failed) throw new TypeError('Bağlantı kesildi');
    return Response.json({ belge: pdfPreview(), kaynakOturumu: session(), degisti: false, gecersizTaslak: 0 });
  });
  const view = mountDom(StudioSourceInspector, { sessionId: SESSION, documentId: 'Y1', documentName: 'durum.pdf', onClose() {} });
  try {
    await settle();
    failed = false;
    const retry = button('Yeniden dene', view.host);
    retry.focus();
    click(retry);
    assert.equal(document.activeElement.getAttribute('aria-label'), 'Kapat');
    await settle();
    assert.ok(view.host.querySelector('.ers-inspector-page'));
    assert.equal(document.activeElement.getAttribute('aria-label'), 'Kapat');
  } finally { view.unmount(); }
});

for (const membership of [false, true]) test(membership
  ? 'yenilemede eklenen belgeyi geciken inceleme silemez, güncel silme kabul edilir'
  : 'süre yenilemesi daha yeni sürümü aldıysa geciken inceleme kartı ve önizlemeyi geriye götürmez', async (t) => {
  const { StudioSources } = await import('../src/features/ai/reports/executive/StudioSources.jsx');
  const pending = Promise.withResolvers();
  let clock = 0;
  let current;
  t.mock.method(performance, 'now', () => clock);
  function Fixture() {
    const [value, onChange] = React.useState({ oturum: SESSION, ekBilgi: '', belgeSayisi: 0 });
    current = value;
    return React.createElement(StudioSources, { value, onChange, options: { durum: 'acik', sinirlar: { ekBilgi: 8000, belge: 5, dosyaBoyutu: 10485760, toplamBoyut: 31457280, omurDakika: 60 } } });
  }
  const scope = membership ? null : { tur: 'sayfa', sayfa: [1, 1], etiket: 'Sayfa 1', karakter: 40 };
  const latest = session(scope);
  if (membership) latest.belgeler.push({ ...latest.belgeler[0], kimlik: 'Y2', ad: 'ikinci.pdf' });
  else latest.belgeler[0].kapsamSurumu = 1;
  let reads = 0;
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    if (init.method === 'GET') return Response.json({ kaynakOturumu: clock ? latest : session() });
    reads += 1;
    if (!clock) await pending.promise;
    else return Response.json({ belge: { ...pdfPreview(scope), kapsamSurumu: membership ? 0 : 1 }, kaynakOturumu: latest, degisti: false, gecersizTaslak: 0 });
    return Response.json({ belge: pdfPreview(), kaynakOturumu: session(), degisti: false, gecersizTaslak: 0 });
  });
  const view = mountDom(Fixture, {});
  try {
    await settle();
    click(view.host.querySelector('.ers-source-inspect'));
    await settle();
    clock = current.sureSonu + 1;
    view.render({});
    await settle();
    assert.deepEqual(current.belgeKimlikleri, membership ? ['Y1', 'Y2'] : ['Y1']);
    await act(async () => pending.resolve());
    await settle();
    assert.ok(reads >= 2);
    if (membership) {
      assert.deepEqual(current.belgeKimlikleri, ['Y1', 'Y2']);
      assert.match(view.host.textContent, /ikinci\.pdf/u);
      latest.belgeler.pop();
      clock = current.sureSonu + 1;
      view.render({});
      await settle();
      assert.deepEqual(current.belgeKimlikleri, ['Y1']);
      assert.equal(current.dogrulandi, true);
    } else {
      assert.equal(current.belgeOzetleri[0].kapsamSurumu, 1);
      assert.equal(view.host.querySelector('.ers-inspector-range input').value, '1');
    }
  } finally { view.unmount(); }
});

test('Excel aralığı uzak veya boş köşeden seçilirken görünüm sabit kalır, sayfa değişince başa döner', async (t) => {
  const preview = xlsxPreview();
  const sheet = preview.calismaSayfalari[0];
  sheet.aralik = 'A1:C302';
  sheet.satirlar.push({ satir: 301, hucreler: [{ sutun: 2, deger: 'Baş' }] }, { satir: 302, hucreler: [{ sutun: 3, deger: 'Son' }] });
  inspectorServer(t, { preview });
  const view = mountDom(StudioSourceInspector, { sessionId: SESSION, documentId: 'Y1', documentName: 'tablo.xlsx', editable: true, onClose() {} });
  try {
    await settle();
    click(view.host.querySelectorAll('input[type="radio"]')[1]);
    const input = view.host.querySelector('.ers-inspector-cells');
    const grid = () => view.host.querySelector('.ers-inspector-grid-wrap');
    for (const [index, expected] of [[5, 'B301:C302'], [4, 'B301:B302']]) {
      enter(input, 'B301:C302');
      grid().scrollTop = 80;
      grid().scrollLeft = 32;
      click(grid().querySelectorAll('td')[index]);
      assert.equal(grid().querySelector('tbody th').textContent, '301');
      click(grid().querySelectorAll('td')[1]);
      assert.equal(input.value, expected);
      assert.equal(grid().scrollTop, 80);
    }
    click(view.host.querySelectorAll('.ers-chip')[1]);
    assert.deepEqual([grid().scrollTop, grid().scrollLeft], [0, 0]);
  } finally { view.unmount(); }
});
