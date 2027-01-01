/**
 * Bilgin · sesle yazma, tarayıcı tarafı: kayıt, pencere, metnin yazma alanına eklenmesi ve tercihler.
 *
 * Gerçek bileşenler ve gerçek kayıt kodu çalışır; mikrofon, kaydedici ve yazıya çevirme ikizdir. Gerçek ses ve gerçek
 * model burada sınanmaz.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import React, { act, useRef, useState } from 'react';
import { button, click, enter, key, mountDom } from './helpers/clientDomHarness.mjs';
import { konusmaOrnekleri } from './helpers/konusmaKaydi.mjs';
import { sahteMikrofon } from './helpers/sahteMikrofon.mjs';
import { inspectSpeechWav, SPEECH_INPUT } from '../src/domain/ai/speechInput.js';
import { ASSISTANT_APPEARANCE } from '../src/features/ai/assistant/assistantAppearance.js';
import { speechTimeoutMs, transcribeSpeechRequest } from '../src/features/ai/assistant/assistantClient.js';
import { trimSilence } from '../src/features/ai/assistant/voice/voiceRecorder.js';
import { advanceSignal, createSignal, hearing, levelOf } from '../src/features/ai/assistant/voice/voiceSignal.js';
import { PopoversSuspended, useModalFocusTrap } from '../src/hooks/useModalFocusTrap.js';

const { AssistantComposer } = await import('../src/features/ai/assistant/AssistantComposer.jsx');
const { insertTranscript } = await import('../src/features/ai/assistant/voice/VoiceInput.jsx');
const { RotaAssistantPanel } = await import('../src/features/ai/assistant/RotaAssistant.jsx');
const { createAssistantController } = await import('../src/features/ai/assistant/assistantController.js');

const SOZ = 'Pompa istasyonu projesinde geciken görevler hangileri?';
const pencere = () => document.querySelector('.voice-window');
const evre = () => pencere()?.dataset.phase ?? null;
/** Gerçek süre bekler; `setTimeout` sınamalarda durdurulmuştur. */
const bekle = (ms) => act(() => new Promise((resolve) => { const son = Date.now() + ms; (function dene() { if (Date.now() >= son) resolve(); else requestAnimationFrame(dene); })(); }));
const durumAlani = () => pencere().querySelector('.voice-status');
/** Görünen durum; yalnızca ekran okuyucuya yazılan neden ayrıca sınanır. */
const durum = () => [...durumAlani().childNodes].filter((node) => node.nodeType === 3).map((node) => node.data).join('');
const ipucu = (ev) => ev.view.host.querySelector('.rota-assistant-composer-hint').textContent;
const secenekler = (ad) => ASSISTANT_APPEARANCE[ad].options.map(({ id }) => id);

/** Bekleyen sözleri ve React güncellemelerini bitirir. */
const yerles = () => act(async () => { for (let tur = 0; tur < 20; tur += 1) await new Promise((resolve) => setImmediate(resolve)); });

/** Gerçek yazma alanı, taslağını tutan küçük bir ev sahibiyle. */
function kur(t, { taslak = '', ses = {}, askida = false, ...ek } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const gonderilen = [];
  const cevrilen = [];
  const istekler = [];
  let yaz;
  const voice = {
    window: 'alan', feedback: 'iz', entry: 'yan',
    transcribe: (wav, { signal }) => new Promise((resolve) => {
      cevrilen.push(new Uint8Array(wav));
      istekler.push({ signal, yanit: resolve });
    }),
    ...ses
  };
  function Ev({ voice: guncelVoice, askida: kapali, ...props }) {
    const inputRef = useRef(null);
    const [value, setValue] = useState(taslak);
    yaz = setValue;
    return React.createElement(PopoversSuspended.Provider, { value: kapali },
      React.createElement(AssistantComposer, {
        value, onChange: setValue, onSubmit: (metin) => { gonderilen.push(metin); setValue(''); return { ok: true }; }, onStop() {},
        mode: 'standard', modes: [], maxChars: 8000, inputRef, voice: guncelVoice, ...props
      }));
  }
  const view = mountDom(Ev, { voice, askida, ...ek });
  t.after(() => view.unmount());
  const alan = () => view.host.querySelector('textarea');
  return {
    view, voice, gonderilen, cevrilen, istekler, alan,
    /** Taslağı dışarıdan (konuşma değişimi, geri dönen soru) değiştirir. */
    yaz: (metin) => yaz(metin),
    async ac(ad = 'Sesle yaz') { click(button(ad, view.host)); await yerles(); },
    async bitir() { click(button('Bitir')); await yerles(); },
    async yanitla(sonuc) { istekler.at(-1).yanit(sonuc); await yerles(); },
    async gec(ms) { act(() => t.mock.timers.tick(ms)); await yerles(); },
    async kapanis() { await this.gec(650); await this.gec(150); }
  };
}

/* ── Asıl akış ───────────────────────────────────────────── */

test('konuşma kaydedilir, yazıya çevrilir ve yazma alanına eklenir; kendiliğinden gönderilmez', async (t) => {
  const mikrofon = sahteMikrofon(t);
  const ev = kur(t);
  await ev.ac();
  assert.equal(evre(), 'recording');
  assert.equal(mikrofon.acik(), 1);
  assert.ok(document.activeElement === button('Bitir'), 'klavyeyle bitirmek tek tuştur');
  assert.equal(ev.cevrilen.length, 0, 'kayıt sürerken ses gönderilmez');
  await ev.bitir();
  assert.equal(evre(), 'processing');
  assert.equal(mikrofon.acik(), 0, 'mikrofon çeviri beklenmeden bırakılır');
  const denetim = inspectSpeechWav(ev.cevrilen[0]);
  assert.equal(denetim.ok, true, 'sunucunun kabul ettiği biçimdir');
  assert.equal(denetim.durationMs, 2000, 'konuşmanın çevresindeki pay korunur');
  await ev.yanitla({ ok: true, text: SOZ });
  assert.deepEqual([evre(), durum()], ['completed', 'Metin eklendi']);
  await ev.kapanis();
  assert.equal(pencere(), null);
  assert.equal(ev.alan().value, SOZ);
  assert.ok(document.activeElement === ev.alan());
  assert.equal(ev.alan().selectionStart, SOZ.length);
  assert.equal(ev.view.host.querySelector('.rota-assistant-composer-hint').textContent, 'Metin eklendi. Göndermeden önce düzenleyebilirsiniz.');
  assert.deepEqual(ev.gonderilen, [], 'metin yalnızca taslaktır');
  enter(ev.alan(), `${SOZ} Yalnızca bu ay.`);
  assert.equal(ev.view.host.querySelector('.rota-assistant-composer-hint').textContent, '');
  key('Enter', ev.alan());
  assert.deepEqual(ev.gonderilen, [`${SOZ} Yalnızca bu ay.`], 'düzenlenmiş metni kullanıcı gönderir');
});

test('metin imlecin yerine eklenir; seçili metin silinmez ve sözcükler yapışmaz', async (t) => {
  sahteMikrofon(t);
  const ev = kur(t, { taslak: 'Önce bakın sonra yazın' });
  const alan = ev.alan();
  act(() => { alan.focus(); alan.setSelectionRange(5, 10); });
  await ev.ac();
  await ev.bitir();
  await ev.yanitla({ ok: true, text: 'şu kayıtlara' });
  await ev.kapanis();
  assert.equal(alan.value, 'Önce bakın şu kayıtlara sonra yazın');
  assert.equal(alan.selectionStart, 'Önce bakın şu kayıtlara'.length);
});

test('sağdan sola seçimde metin imlecin durduğu uca, seçimin başına eklenir', async (t) => {
  sahteMikrofon(t);
  const ev = kur(t, { taslak: 'Önce bakın sonra yazın' });
  act(() => { ev.alan().focus(); ev.alan().setSelectionRange(5, 10, 'backward'); });
  await ev.ac();
  await ev.bitir();
  await ev.yanitla({ ok: true, text: 'şimdi' });
  await ev.kapanis();
  assert.equal(ev.alan().value, 'Önce şimdi bakın sonra yazın');
});

test('yeniden açılan taslakta alan odaklanıp geçilse de metin sona eklenir', async (t) => {
  sahteMikrofon(t);
  const ev = kur(t, { taslak: 'Kaldığım yerden:' });
  // Panel alanı kendisi odaklar; kullanıcı imleci oynatmadan Tab ile mikrofona geçer.
  act(() => ev.alan().focus());
  key('Tab', ev.alan());
  act(() => { document.dispatchEvent(new window.Event('selectionchange')); });
  await ev.ac();
  assert.match(pencere().querySelector('.voice-note').textContent, /taslağınıza eklenir/);
  await ev.bitir();
  await ev.yanitla({ ok: true, text: 'devam' });
  await ev.kapanis();
  assert.equal(ev.alan().value, 'Kaldığım yerden: devam');
});

test('kayıt sürerken taslak değişirse metin eski imlece değil sona eklenir', async (t) => {
  sahteMikrofon(t);
  const ev = kur(t);
  act(() => { ev.alan().focus(); ev.alan().dispatchEvent(new window.Event('select', { bubbles: true })); });
  await ev.ac();
  // Reddedilen ilk soru boş taslağa geri döner.
  act(() => ev.yaz('Önceki soru'));
  await ev.bitir();
  await ev.yanitla({ ok: true, text: 'yeni soru' });
  await ev.kapanis();
  assert.equal(ev.alan().value, 'Önceki soru yeni soru');
});

test('ekleme ipucu yalnızca metnin eklendiği taslakta görünür', async (t) => {
  sahteMikrofon(t);
  const ev = kur(t, { maxChars: 15 });
  const ekle = async (text) => { await ev.ac(); await ev.bitir(); await ev.yanitla({ ok: true, text }); await ev.kapanis(); };
  await ekle('kısa söz');
  assert.match(ipucu(ev), /^Metin eklendi/);
  act(() => ev.yaz(''));
  assert.equal(ipucu(ev), '', 'yeni konuşmanın boş taslağına metin eklenmedi');
  await ekle('sınırı aşan uzun söz');
  assert.match(ipucu(ev), /en fazla 15/);
  enter(ev.alan(), 'kısaltıldı');
  assert.equal(ipucu(ev), '', 'düzenlenmiş metin yeni eklenmiş sayılmaz');
});

test('eklemeden sonra odak, üstte açılan pencereden ve kapanan alandan alınmaz', async (t) => {
  sahteMikrofon(t);
  const ev = kur(t);
  const kullan = async () => { await ev.ac(); await ev.bitir(); await ev.yanitla({ ok: true, text: 'söz' }); };
  await kullan();
  function Ust() {
    const ref = useRef(null);
    useModalFocusTrap({ containerRef: ref, initialFocusRef: ref, onClose() {} });
    return React.createElement('div', { ref, tabIndex: -1, id: 'ust' });
  }
  const ust = mountDom(Ust);
  await ev.kapanis();
  assert.equal(document.activeElement.id, 'ust');
  ust.unmount();
  await kullan();
  ev.view.render({ voice: ev.voice, askida: false, disabled: true });
  await ev.kapanis();
  assert.equal(ev.alan().value, 'söz söz', 'metin kaybolmaz');
  assert.notEqual(document.activeElement, ev.alan());
  assert.equal(ipucu(ev), '', 'düzenlenemeyen alanda düzenleme önerilmez');
});

test('eklenen metin ileti sınırını aşarsa hiçbir şey kırpılmaz ve sınır söylenir', async (t) => {
  sahteMikrofon(t);
  const ev = kur(t, { taslak: 'Uzun taslak', maxChars: 15 });
  await ev.ac();
  await ev.bitir();
  await ev.yanitla({ ok: true, text: 'eklenen söz' });
  await ev.kapanis();
  const ipucu = ev.view.host.querySelector('.rota-assistant-composer-hint');
  assert.equal(ev.alan().value, 'Uzun taslak eklenen söz');
  assert.equal(ipucu.textContent, 'İleti en fazla 15 karakter olabilir.');
  assert.ok(ipucu.classList.contains('is-warn'));
});

test('ekleme kuralı boşlukları yinelemez', () => {
  assert.deepEqual(insertTranscript('', 'metin'), { value: 'metin', caret: 5 });
  assert.deepEqual(insertTranscript('a ', 'b'), { value: 'a b', caret: 3 });
  assert.deepEqual(insertTranscript('satır\n', 'b'), { value: 'satır\nb', caret: 7 });
  assert.deepEqual(insertTranscript('ab', 'x', 1), { value: 'a x b', caret: 3 });
  assert.deepEqual(insertTranscript('a b', 'x', 1), { value: 'a x b', caret: 3 });
});

/* ── Vazgeçme, hata ve yeniden deneme ────────────────────── */

test('vazgeçmek her evrede taslağı korur, mikrofonu bırakır ve süren isteği keser', async (t) => {
  const mikrofon = sahteMikrofon(t);
  const ev = kur(t, { taslak: 'Yarım kalan' });
  await ev.ac();
  key('Escape');
  assert.equal(mikrofon.acik(), 0);
  await ev.gec(150);
  assert.equal(pencere(), null);
  await ev.ac();
  await ev.bitir();
  click(button('Vazgeç'));
  assert.equal(ev.istekler[0].signal.aborted, true);
  // Kesilen isteğin geç gelen yanıtı uygulanmaz.
  await ev.yanitla({ ok: true, text: 'geç kalan' });
  await ev.gec(150);
  assert.equal(pencere(), null);
  assert.equal(ev.alan().value, 'Yarım kalan');
  assert.equal(mikrofon.acikBaglam, 0);
});

test('kayıt durdurulurken ya da hazırlanırken vazgeçilirse ses çözülmez ve gönderilmez', async (t) => {
  const ses = konusmaOrnekleri(2000);
  const cozulenler = [];
  const mikrofon = sahteMikrofon(t, { coz: () => new Promise((resolve) => {
    cozulenler.push(() => resolve({ numberOfChannels: 1, getChannelData: () => ses }));
  }) });
  const ev = kur(t);
  await ev.ac();
  // Kaydedicinin `stop` olayı gelmeden vazgeçilir.
  act(() => { button('Bitir').click(); button('Vazgeç').click(); });
  await yerles();
  assert.deepEqual([cozulenler.length, ev.cevrilen.length, mikrofon.acik()], [0, 0, 0]);
  await ev.gec(150);
  await ev.ac();
  await ev.bitir();
  assert.deepEqual([evre(), cozulenler.length, ev.cevrilen.length], ['processing', 1, 0]);
  click(button('Vazgeç'));
  cozulenler[0]();
  await yerles();
  assert.equal(ev.cevrilen.length, 0);
});

test('kapanış geçişi sürerken basılan düğme yeni kayıt başlatmaz ve hata göstermez', async (t) => {
  const mikrofon = sahteMikrofon(t);
  const ev = kur(t);
  await ev.ac();
  const bitir = button('Bitir');
  key('Escape');
  click(bitir);
  await yerles();
  assert.notEqual(evre(), 'error');
  await ev.gec(150);
  await ev.ac();
  await ev.bitir();
  await ev.yanitla({ ok: false, code: 'AI_BUSY', message: null });
  const kayitSayisi = mikrofon.kaydediciler.length;
  const yeniden = button('Yeniden dene');
  key('Escape');
  click(yeniden);
  await yerles();
  assert.deepEqual([mikrofon.kaydediciler.length, mikrofon.acik(), ev.cevrilen.length], [kayitSayisi, 0, 1]);
});

test('mikrofona çift tıklamak kaydı bitirmez; klavye ve sonraki tıklama bitirir', async (t) => {
  sahteMikrofon(t);
  const ev = kur(t);
  const tikla = (detail) => act(() => { button('Bitir').dispatchEvent(new window.MouseEvent('click', { bubbles: true, detail })); });
  const simdi = t.mock.method(performance, 'now', () => 1000);
  await ev.ac();
  tikla(2);
  await yerles();
  assert.equal(evre(), 'recording');
  simdi.mock.mockImplementation(() => 1600);
  await act(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  tikla(1);
  await yerles();
  assert.equal(evre(), 'processing');
});

test('izin istenirken vazgeçilirse sonradan açılan mikrofon hemen bırakılır', async (t) => {
  const mikrofon = sahteMikrofon(t);
  let izinVer;
  mikrofon.izinBekler = new Promise((resolve) => { izinVer = resolve; });
  const ev = kur(t);
  await ev.ac();
  assert.deepEqual([evre(), durum()], ['requesting', 'Mikrofon izni bekleniyor']);
  key('Escape');
  izinVer();
  await yerles();
  assert.ok(mikrofon.akislar.length > 0);
  assert.equal(mikrofon.acik(), 0);
});

test('çeviri başarısız olursa kayıt durur: yeniden denemek aynı sesi gönderir, yeniden konuşturmaz', async (t) => {
  const mikrofon = sahteMikrofon(t);
  const ev = kur(t, { taslak: 'Taslak' });
  await ev.ac();
  const kayitSayisi = mikrofon.kaydediciler.length;
  await ev.bitir();
  await ev.yanitla({ ok: false, code: 'AI_BUSY', message: 'Yapay zekâ hizmeti şu anda yoğun.' });
  assert.deepEqual([evre(), durum()], ['error', 'Ses yazıya çevrilemedi']);
  assert.equal(pencere().querySelector('.voice-note').textContent, 'Yapay zekâ hizmeti şu anda yoğun. Kaydınız duruyor.');
  assert.ok(document.activeElement === button('Yeniden dene'));
  click(button('Yeniden dene'));
  await yerles();
  assert.equal(mikrofon.kaydediciler.length, kayitSayisi);
  assert.deepEqual(ev.cevrilen[1], ev.cevrilen[0]);
  await ev.yanitla({ ok: true, text: 'tamam' });
  await ev.kapanis();
  assert.equal(ev.alan().value, 'Taslak tamam');
});

test('ağ ve yapılandırma hataları ayrı anlatılır; iç ayrıntı gösterilmez', async (t) => {
  sahteMikrofon(t);
  const ev = kur(t);
  await ev.ac();
  await ev.bitir();
  await ev.yanitla({ ok: false, code: 'NETWORK', message: 'ECONNREFUSED 10.0.0.1' });
  assert.equal(pencere().querySelector('.voice-note').textContent, 'Sunucuya ulaşılamadı. Bağlantınızı denetleyip yeniden deneyin. Kaydınız duruyor.');
  click(button('Yeniden dene'));
  await yerles();
  await ev.yanitla({ ok: false, code: 'AI_CONFIGURATION_ERROR', message: null });
  assert.doesNotMatch(pencere().querySelector('.voice-note').textContent, /Kaydınız duruyor/, 'yeniden denemenin çözmeyeceği hata umut vermez');
  click(button('Kapat'));
  await ev.gec(150);
  assert.equal(pencere(), null);
});

test('yeniden deneme yalnızca sonucu değiştirebilecekse önerilir; neden ekran okuyucuya da söylenir', async (t) => {
  sahteMikrofon(t);
  const ev = kur(t);
  for (const [sonuc, yeniden, neden] of [
    [{ code: 'AI_CONFIGURATION_ERROR', httpStatus: 503 }, false, /yapılandırması/],
    [{ code: 'AI_REQUEST_INVALID', httpStatus: 400 }, false, /geçersiz/],
    [{ code: 'REQUEST_FAILED', httpStatus: 413 }, false, /kabul ettiği boyutu aşıyor/],
    [{ code: 'UNAUTHORIZED', httpStatus: 401, message: 'Oturumunuz bulunamadı.' }, false, /Oturumunuz bulunamadı/],
    [{ code: 'FORBIDDEN', httpStatus: 403, message: 'Erişim yok.' }, false, /Erişim yok/],
    [{ code: 'AI_TIMEOUT', httpStatus: 504, message: 'Kayıt sunucuya zamanında yüklenemedi.' }, true, /zamanında yüklenemedi/],
    [{ code: 'DATABASE_UNAVAILABLE', httpStatus: 503, message: 'Kaynak yanıt vermedi.' }, true, /Kaynak yanıt vermedi/],
    [{ code: 'REQUEST_FAILED', httpStatus: 502 }, true, /tamamlanamadı/],
    [{ code: 'REQUEST_TIMEOUT' }, true, /süre sınırında/]
  ]) {
    await ev.ac();
    await ev.bitir();
    await ev.yanitla({ ok: false, message: null, ...sonuc });
    const ad = `${sonuc.code} ${sonuc.httpStatus}`;
    const aciklama = pencere().querySelector('.voice-note').textContent;
    assert.equal([...pencere().querySelectorAll('button')].some((node) => node.textContent === 'Yeniden dene'), yeniden, ad);
    assert.equal(/Kaydınız duruyor/.test(aciklama), yeniden, ad);
    assert.match(aciklama, neden, ad);
    assert.equal(durumAlani().getAttribute('role'), 'status');
    assert.ok(durumAlani().textContent.includes(aciklama), ad);
    click(button('Kapat'));
    await ev.gec(150);
  }
});

test('mikrofon sorunları nedeniyle anlatılır ve yazmaya dönülebilir', async (t) => {
  const mikrofon = sahteMikrofon(t);
  const ev = kur(t, { taslak: 'Yazı' });
  for (const [hata, baslik] of [['NotAllowedError', 'Mikrofon izni verilmedi'], ['NotFoundError', 'Mikrofon bulunamadı'], ['NotReadableError', 'Mikrofon açılamadı']]) {
    mikrofon.hata = hata;
    await ev.ac();
    assert.deepEqual([evre(), durum()], ['error', baslik]);
    click(button('Kapat'));
    await ev.gec(150);
  }
  mikrofon.hata = 'NotAllowedError';
  await ev.ac();
  mikrofon.hata = null;
  click(button('Yeniden dene'));
  await yerles();
  assert.equal(evre(), 'recording', 'izin verilince aynı pencereden sürer');
  key('Escape');
  await ev.gec(150);
  globalThis.navigator = {};
  await ev.ac();
  assert.equal(durum(), 'Mikrofon bu bağlantıda açılamaz');
  assert.equal([...pencere().querySelectorAll('button')].map((node) => node.textContent).join(), 'Kapat', 'çözmeyecek bir düğme gösterilmez');
  assert.equal(ev.alan().value, 'Yazı');
});

test('sessiz kayıt modele gönderilmez; boş döküm de konuşma duyulmadı sayılır', async (t) => {
  const mikrofon = sahteMikrofon(t, { kanallar: [new Float32Array(32_000)], duzey: 0 });
  const ev = kur(t);
  await ev.ac();
  await ev.bitir();
  assert.equal(durum(), 'Konuşma duyulmadı');
  assert.equal(ev.cevrilen.length, 0);
  mikrofon.kanallar = [konusmaOrnekleri(1500)];
  click(button('Yeniden dene'));
  await yerles();
  await ev.bitir();
  await ev.yanitla({ ok: true, text: '' });
  assert.equal(durum(), 'Konuşma duyulmadı');
  assert.equal(ev.alan().value, '');
});

test('okunamayan kayıt pencereyi takılı bırakmaz', async (t) => {
  const mikrofon = sahteMikrofon(t, { coz: async () => { throw new Error('çözülemedi'); } });
  const ev = kur(t);
  await ev.ac();
  await ev.bitir();
  assert.deepEqual([evre(), durum(), mikrofon.acik()], ['error', 'Kayıt alınamadı', 0]);
});

test('kaydedicinin hatası normal bitiş sayılmaz: eksik ses yazıya çevrilmez', async (t) => {
  const mikrofon = sahteMikrofon(t);
  const ev = kur(t);
  await ev.ac();
  act(() => mikrofon.bozul());
  await yerles();
  assert.deepEqual([evre(), durum(), mikrofon.acik(), ev.cevrilen.length], ['error', 'Kayıt alınamadı', 0, 0]);
});

/* ── Sınırlar ve yaşam döngüsü ───────────────────────────── */

test('süre sınırında kayıt kendiliğinden biter ve yalnızca bir kez gönderilir', async (t) => {
  sahteMikrofon(t);
  const ev = kur(t);
  await ev.ac();
  assert.match(pencere().querySelector('.voice-clock').textContent, /en çok 2:00/);
  await ev.gec(SPEECH_INPUT.maxRecordingMs);
  assert.equal(evre(), 'processing');
  assert.equal(pencere().querySelector('.voice-clock b').textContent, '2:00', 'son kare sınırdan önce çizilmiş olsa da süre sınırdır');
  await ev.gec(SPEECH_INPUT.maxRecordingMs);
  assert.equal(ev.cevrilen.length, 1);
});

test('son 20 saniye ekran okuyucuya bir kez söylenir', async (t) => {
  sahteMikrofon(t);
  const ev = kur(t);
  let an = 0;
  t.mock.method(performance, 'now', () => an);
  await ev.ac();
  const duyuru = () => pencere().querySelector('.voice-clock [role="status"]').textContent;
  // Sayaç saniyeyi 200 ms'de bir okur.
  const sure = async (ms) => { an = ms; await bekle(300); return duyuru(); };
  assert.equal(await sure(99_000), '');
  const soz = await sure(101_000);
  assert.match(soz, /20 saniye kaldı/);
  assert.equal(await sure(104_000), soz, 'her saniye yeniden okunmaz');
});

test('kayıt sürerken çıkarılan mikrofonun o ana kadarki sesi yazıya çevrilir', async (t) => {
  const mikrofon = sahteMikrofon(t);
  const ev = kur(t);
  await ev.ac();
  act(() => mikrofon.cikar());
  await yerles();
  assert.equal(evre(), 'processing');
  assert.equal(ev.cevrilen.length, 1);
});

test('sayfadan ayrılmak kaydı ve çeviriyi bırakır', async (t) => {
  const mikrofon = sahteMikrofon(t);
  const ev = kur(t);
  await ev.ac();
  ev.view.render({ voice: null, askida: false, disabled: true });
  assert.equal(evre(), 'recording', 'hazırlık bilgisi yenilenirken süren kayıt kesilmez');
  await ev.bitir();
  ev.view.unmount();
  assert.equal(ev.istekler[0].signal.aborted, true);
  assert.deepEqual([mikrofon.acik(), mikrofon.acikBaglam, pencere()], [0, 0, null]);
});

test('Bilgin’in üstüne başka bir yüzey açılınca görünmeyen kayıt sürmez', async (t) => {
  const mikrofon = sahteMikrofon(t);
  const ev = kur(t);
  await ev.ac();
  ev.view.render({ voice: ev.voice, askida: true });
  await ev.gec(150);
  assert.deepEqual([mikrofon.acik(), pencere()], [0, null]);
});

test('yazıya çevirme bildirilmemişse mikrofon yoktur; yanıt sürerken konuşulabilir, kapalı alanda konuşulamaz', (t) => {
  const ev = kur(t);
  const mikrofon = () => ev.view.host.querySelector('.voice-button');
  ev.view.render({ voice: ev.voice, askida: false, generating: true });
  assert.equal(mikrofon().disabled, false);
  ev.view.render({ voice: ev.voice, askida: false, disabled: true });
  assert.equal(mikrofon().disabled, true);
  ev.view.render({ voice: null, askida: false });
  assert.equal(mikrofon(), null);
});

test('Bilgin paneli mikrofonu sunucunun bildirimine ve kullanıcının tercihlerine göre çizer; taslak konuşmada kalır', async (t) => {
  sahteMikrofon(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const gonderilen = [];
  t.mock.method(globalThis, 'fetch', async () => Response.json({ text: SOZ }));
  const hazirliklar = [];
  const controller = createAssistantController({ api: {
    loadAssistantReadinessRequest: () => new Promise((resolve) => hazirliklar.push(resolve)),
    listAssistantConversationsRequest: async () => ({ ok: true, conversations: [], nextCursor: null }),
    streamAssistantTurnRequest: ({ message }) => { gonderilen.push(message); return new Promise(() => {}); }
  } });
  const assistant = { controller, open: true, actual: true, focused: true, focusRequest: 1, launcherRef: { current: null }, close() {} };
  const view = mountDom(RotaAssistantPanel, { assistant, tweaks: { assistantVoiceWindow: 'sahne', assistantVoiceFeedback: 'duzey', assistantVoiceEntry: 'etiket' } });
  t.after(() => { view.unmount(); controller.dispose(); });
  const hazir = (speech) => act(async () => {
    void controller.activate({ refresh: true });
    hazirliklar.pop()({ ok: true, assistant: { available: true, modes: [{ id: 'standard', available: true }], speech } });
  });
  await hazir({ available: false });
  assert.equal(view.host.querySelector('.voice-button'), null);
  await hazir({ available: true, timeoutMs: 180_000 });
  assert.equal(view.host.querySelector('.voice-button').textContent, 'Sesle yaz');
  click(view.host.querySelector('.voice-button'));
  await yerles();
  assert.ok(document.querySelector('.voice-layer.is-sahne .voice-level'));
  click(button('Bitir'));
  await yerles();
  for (const ms of [650, 150]) { act(() => t.mock.timers.tick(ms)); await yerles(); }
  assert.equal(view.host.querySelector('textarea').value, SOZ);
  assert.deepEqual([gonderilen, fetch.mock.callCount()], [[], 1]);
});

test('yazma alanı ses penceresi açıkken kalkarsa odak Bilgin panelinde kalır', async (t) => {
  sahteMikrofon(t);
  const hazirliklar = [];
  const controller = createAssistantController({ api: {
    loadAssistantReadinessRequest: () => new Promise((resolve) => hazirliklar.push(resolve)),
    listAssistantConversationsRequest: async () => ({ ok: true, conversations: [], nextCursor: null })
  } });
  const assistant = { controller, open: true, actual: true, focused: true, focusRequest: 1, launcherRef: { current: null }, close() {} };
  const view = mountDom(RotaAssistantPanel, { assistant });
  t.after(() => { view.unmount(); controller.dispose(); });
  const hazir = (ek) => act(async () => {
    void controller.activate({ refresh: true });
    hazirliklar.pop()({ ok: true, assistant: { available: true, modes: [{ id: 'standard', available: true }], speech: { available: true, timeoutMs: 1000 }, ...ek } });
  });
  await hazir();
  click(view.host.querySelector('.voice-button'));
  await yerles();
  assert.ok(pencere().contains(document.activeElement));
  await hazir({ available: false });
  await act(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(pencere(), null);
  assert.ok(view.host.contains(document.activeElement) && document.activeElement !== document.body, document.activeElement.tagName);
});

/* ── Seçenekler ──────────────────────────────────────────── */

test('her pencere ve her ses gösterimi aynı akışı tamamlar', async (t) => {
  sahteMikrofon(t);
  const ev = kur(t);
  for (const window of secenekler('voiceWindow')) {
    for (const feedback of secenekler('voiceFeedback')) {
      ev.view.render({ voice: { ...ev.voice, window, feedback }, askida: false });
      await ev.ac();
      assert.ok(document.querySelector(`.voice-layer.is-${window}`));
      assert.ok(pencere().querySelector({ iz: '.voice-trace', tas: '.voice-stone', duzey: '.voice-level' }[feedback]), `${window} ${feedback}`);
      assert.equal(pencere().getAttribute('aria-modal'), 'true');
      assert.equal(document.getElementById(pencere().getAttribute('aria-labelledby')).textContent, 'Sesle yaz');
      await ev.bitir();
      await ev.yanitla({ ok: true, text: 'x' });
      await ev.kapanis();
      assert.equal(pencere(), null);
    }
  }
  assert.equal(ev.alan().value, Array(9).fill('x').join(' '));
});

test('gönderin yerindeki mikrofon alan boşken görünür; yazı varken gönder düğmesi yerindedir', (t) => {
  const ev = kur(t, { ses: { entry: 'yuva' } });
  const gonder = () => ev.view.host.querySelector('.rota-assistant-composer-action');
  const mikrofon = () => ev.view.host.querySelector('.voice-button');
  assert.deepEqual([gonder().hidden, mikrofon().classList.contains('is-prominent')], [true, true]);
  enter(ev.alan(), 'yazı');
  assert.deepEqual([gonder().hidden, mikrofon().classList.contains('is-prominent')], [false, false]);
  ev.view.render({ voice: { ...ev.voice, entry: 'etiket' }, askida: false });
  assert.equal(mikrofon().textContent, 'Sesle yaz');
});

test('konuşma izi yerine oturunca çizim durur; yeni kayıtta eski iz kalmaz', async (t) => {
  sahteMikrofon(t);
  globalThis.ResizeObserver = class {
    constructor(bildir) { this.bildir = bildir; }
    observe(node) { for (const [ad, deger] of [['clientWidth', 300], ['clientHeight', 54]]) Object.defineProperty(node, ad, { value: deger }); this.bildir(); }
    disconnect() {}
  };
  const ev = kur(t, { ses: { window: 'pencere' } });
  const iz = () => pencere().querySelector('.voice-trace-ink').getAttribute('d');
  await ev.ac();
  await bekle(200);
  assert.notEqual(iz(), '');
  await ev.bitir();
  let yazim = 0;
  const cizgi = pencere().querySelector('.voice-trace-ink');
  const asil = cizgi.setAttribute.bind(cizgi);
  cizgi.setAttribute = (...args) => { yazim += 1; asil(...args); };
  for (let deneme = 0, onceki = -1; deneme < 50 && yazim !== onceki; deneme += 1) { onceki = yazim; await bekle(150); }
  assert.ok(yazim > 1, 'iz yerine kare kare oturur');
  yazim = 0;
  await bekle(150);
  assert.equal(yazim, 0, 'yerine oturmuş iz yeniden hesaplanmaz');
  await ev.yanitla({ ok: true, text: '' });
  assert.equal(evre(), 'error');
  assert.notEqual(iz(), '');
  globalThis.navigator.mediaDevices.getUserMedia = () => new Promise(() => {});
  click(button('Yeniden dene'));
  await yerles();
  assert.deepEqual([evre(), iz()], ['requesting', '']);
});

/* ── Ses sinyali ─────────────────────────────────────────── */

test('ses düzeyi yalnızca gerçek örneklerden gelir; sessizlik sıfırdır ve duyulmayınca söylenir', () => {
  assert.equal(levelOf(new Float32Array(1024)), 0);
  assert.ok(levelOf(konusmaOrnekleri(64)) > 0.5);
  const signal = createSignal();
  for (let ms = 0; ms <= 2600; ms += 20) advanceSignal(signal, 0, ms);
  assert.equal(hearing(signal), 'silent');
  assert.ok(signal.history.every((deger) => deger === 0), 'konuşma yokken iz düz kalır');
  for (let ms = 2620; ms <= 3200; ms += 20) advanceSignal(signal, 0.7, ms);
  assert.equal(hearing(signal), 'listening');
});

test('normal sesin ilk hecesi kısık sayılmaz; gerçekten kısık ses ekran hızından bağımsız söylenir', () => {
  const duyulanlar = (kare, tepe) => {
    const signal = createSignal();
    const liste = new Map();
    for (let ms = 0; ms <= 4000; ms += kare) {
      advanceSignal(signal, ms < 1500 ? 0 : Math.min(tepe, 0.17 + (ms - 1500) / 60 * tepe), ms);
      const duyulan = hearing(signal);
      if (!liste.has(duyulan)) liste.set(duyulan, ms);
    }
    return liste;
  };
  for (const kare of [1000 / 60, 1000 / 144]) {
    assert.deepEqual([...duyulanlar(kare, 0.62).keys()], ['listening'], `${kare}`);
    const kisik = duyulanlar(kare, 0.25).get('faint');
    assert.ok(kisik >= 1950 && kisik <= 2100, `${kare}: ${kisik}`);
  }
});

test('baştaki ve sondaki sessizlik atılır, konuşma payıyla kalır; tek tıklama sesi konuşma değildir', () => {
  const ms = (samples) => samples.length / 16;
  const sessizlikli = trimSilence(konusmaOrnekleri(10_000, { bas: 3000, son: 5000 }));
  assert.ok(ms(sessizlikli) >= 2700 && ms(sessizlikli) <= 2900, `${ms(sessizlikli)}`);
  assert.equal(trimSilence(konusmaOrnekleri(3000, { bas: 1000, son: 1060 })), null);
  assert.equal(trimSilence(new Float32Array(0)), null);
  const dolu = konusmaOrnekleri(2000);
  assert.equal(trimSilence(dolu).length, dolu.length);
});

test('çok kanallı kayıt tek kanala iner', async (t) => {
  const sol = konusmaOrnekleri(1000);
  sahteMikrofon(t, { kanallar: [sol, new Float32Array(sol.length)] });
  const ev = kur(t);
  await ev.ac();
  await ev.bitir();
  const ornek = new DataView(ev.cevrilen[0].buffer).getInt16(44 + 2 * 200, true);
  assert.ok(Math.abs(ornek - Math.round(sol[200] / 2 * 32767)) <= 1);
});

/* ── İstek ───────────────────────────────────────────────── */

test('kayıt yalnızca Rota sunucusuna, ham ses olarak gider; beklenmeyen yanıt metin sayılmaz', async (t) => {
  const cagrilar = [];
  const yanitlar = [Response.json({ text: SOZ }), Response.json({ baska: 1 }), new Response('<html>', { status: 413 })];
  t.mock.method(globalThis, 'fetch', async (url, init) => { cagrilar.push([url, init]); return yanitlar.shift(); });
  const ses = new Uint8Array([1, 2, 3]).buffer;
  assert.deepEqual(await transcribeSpeechRequest(ses), { ok: true, text: SOZ });
  const [url, init] = cagrilar[0];
  assert.match(url, /\/api\/mergen-rota\/ai\/assistant\/transcriptions$/);
  assert.deepEqual([init.method, init.headers['content-type'], init.body], ['POST', 'audio/wav', ses]);
  assert.equal((await transcribeSpeechRequest(ses)).code, 'INVALID_RESPONSE');
  const vekil = await transcribeSpeechRequest(ses);
  assert.deepEqual([vekil.ok, vekil.code, vekil.httpStatus], [false, 'REQUEST_FAILED', 413]);
});

test('tarayıcı sunucunun bildirdiği süreden biraz uzun bekler; tanınmayan bildirim özelliği kapalı sayar', () => {
  assert.equal(speechTimeoutMs({ speech: { available: true, timeoutMs: 180_000 } }), 185_000);
  for (const speech of [undefined, null, { available: false }, { available: true }, { available: true, timeoutMs: '5' }, { available: true, timeoutMs: -1 }]) {
    assert.equal(speechTimeoutMs({ speech }), null);
  }
  assert.equal(speechTimeoutMs(null), null);
});
