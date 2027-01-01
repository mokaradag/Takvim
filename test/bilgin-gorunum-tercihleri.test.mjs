/** Bilgin'in görünüm tercihleri, bekleme görünümleri ve geçmişteki aynı adlı konuşmaların zamanı. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { act } from 'react';
import { button, click, mountDom } from './helpers/clientDomHarness.mjs';
import { ASSISTANT_APPEARANCE, resolveAssistantAppearance } from '../src/features/ai/assistant/assistantAppearance.js';
import { conversationStamp } from '../src/features/ai/assistant/assistantPresentation.js';
import { TWEAK_DEFAULTS } from '../src/lib/tweaks-defaults.js';

const { AssistantAppearanceSettings } = await import('../src/features/ai/AssistantAppearanceSettings.jsx');
const { AssistantConversationList } = await import('../src/features/ai/assistant/AssistantConversationList.jsx');
const { AssistantTurn } = await import('../src/features/ai/assistant/AssistantThread.jsx');

const VARSAYILAN = { layout: 'masa', messages: 'zemin', navigation: 'serit', waiting: 'iz', voiceWindow: 'alan', voiceFeedback: 'iz', voiceEntry: 'yan' };

test('onaylanan görünümler varsayılandır; tanınmayan saklı değer yalnızca kendi tercihini varsayılana döndürür', () => {
  assert.deepEqual(resolveAssistantAppearance(TWEAK_DEFAULTS), VARSAYILAN);
  assert.deepEqual(resolveAssistantAppearance(null), VARSAYILAN);
  assert.deepEqual(resolveAssistantAppearance({ assistantLayout: 'odak', assistantMessages: 'eski', assistantNavigation: 7, assistantWaiting: 'tas', assistantVoiceWindow: 'sahne', assistantVoiceFeedback: 'dalga' }),
    { ...VARSAYILAN, layout: 'odak', waiting: 'tas', voiceWindow: 'sahne' });
  for (const { key, options } of Object.values(ASSISTANT_APPEARANCE)) {
    assert.equal(options.length, 3);
    assert.equal(TWEAK_DEFAULTS[key], options[0].id, key);
  }
});

test('Ayarlar her tercihi önizlemesiyle sunar, varsayılanı seçili gösterir ve yalnızca seçileni yazar', (t) => {
  const yazilan = [];
  const view = mountDom(AssistantAppearanceSettings, { t: TWEAK_DEFAULTS, setTweak: (...girdi) => yazilan.push(girdi) });
  t.after(() => view.unmount());
  const gruplar = [...view.host.querySelectorAll('[role="group"]')];
  assert.deepEqual(gruplar.map((grup) => [...grup.querySelectorAll('[aria-pressed="true"]')].map((node) => node.textContent.trim())), [
    ['Konuşma masası'], ['Zeminli soru'], ['İleti şeridi'], ['Adım izi'], ['Yazma alanında'], ['Konuşma izi'], ['Gönderin yanında']
  ]);
  for (const grup of gruplar) assert.equal(grup.querySelectorAll('button svg').length, 3, 'her seçeneğin önizlemesi vardır');
  for (const ad of [
    'Kaynak yanında', 'Odak', 'Sağda soru', 'Kenarda soru', 'Soru dizini', 'Sabit soru satırı', 'Tek satır', 'Dolan taş',
    'Ortada pencere', 'Sahne', 'Dinleyen taş', 'Ses düzeyi', 'Gönderin yerinde', 'Adıyla'
  ]) click(button(ad, view.host));
  assert.deepEqual(yazilan, [
    ['assistantLayout', 'kaynak'], ['assistantLayout', 'odak'], ['assistantMessages', 'sag'], ['assistantMessages', 'kenar'],
    ['assistantNavigation', 'dizin'], ['assistantNavigation', 'sabit'], ['assistantWaiting', 'satir'], ['assistantWaiting', 'tas'],
    ['assistantVoiceWindow', 'pencere'], ['assistantVoiceWindow', 'sahne'], ['assistantVoiceFeedback', 'tas'], ['assistantVoiceFeedback', 'duzey'],
    ['assistantVoiceEntry', 'yuva'], ['assistantVoiceEntry', 'etiket']
  ]);
});

test('sorulardaki fotoğraf varsayılan olarak açıktır ve Ayarlar’dan kapatılır', (t) => {
  const yazilan = [];
  const view = mountDom(AssistantAppearanceSettings, { t: {}, setTweak: (...girdi) => yazilan.push(girdi) });
  t.after(() => view.unmount());
  const anahtar = () => view.host.querySelector('[role="switch"][aria-label="Sorularda fotoğrafım"]');
  assert.equal(TWEAK_DEFAULTS.assistantPhoto, true);
  assert.equal(anahtar().getAttribute('aria-checked'), 'true', 'eski kayıtta bulunmayan tercih açıktır');
  click(anahtar());
  view.render({ t: { assistantPhoto: false }, setTweak() {} });
  assert.equal(anahtar().getAttribute('aria-checked'), 'false');
  assert.deepEqual(yazilan, [['assistantPhoto', false]]);
});

const ADIMLAR = [{ phase: 'thinking', topic: null }, { phase: 'tools', topic: 'tasks' }, { phase: 'verifying', topic: null }];
function turCiz(t, answer, props = {}) {
  const view = mountDom(AssistantTurn, { turn: { key: 'a', user: { content: props.soru ?? 'Soru' }, answer: { content: '', evidence: [], ...answer } }, onRetry() {}, onAction() {}, ...props });
  t.after(() => view.unmount());
  return view.host;
}

test('durdurulan yanıt sonradan bulununca odak kaybolan düğmeden soruya döner', (t) => {
  const turn = { key: 'a', user: { content: 'Soru' }, answer: { status: 'stopped', error: { title: 'Durduruldu' } } };
  const view = mountDom(AssistantTurn, { turn, canRetry: true, reconciling: true });
  t.after(view.unmount);
  const retry = view.host.querySelector('.rota-assistant-notice-actions button');
  retry.focus();
  assert.equal(document.activeElement, retry);
  view.render({ turn: { ...turn, answer: { status: 'complete', content: 'Yanıt', evidence: [] } } });
  assert.equal(document.activeElement, view.host.querySelector('.rota-assistant-user'));
});

test('Adım izi yalnızca geride kalan evreleri yazar; süren evre onların üstündedir', (t) => {
  const host = turCiz(t, { status: 'waiting' }, { progress: { phase: 'verifying', topic: null, steps: ADIMLAR.slice(0, 2), startedAt: Date.now(), grounded: true } });
  assert.equal(host.querySelector('.rota-assistant-phase').textContent, 'Yanıt kaynaklarla doğrulanıyor…');
  assert.deepEqual([...host.querySelectorAll('.rota-assistant-steps li')].map((node) => node.textContent), ['Derin düşünüldü', 'Görevlere bakıldı']);
  assert.equal(host.querySelector('.rota-assistant-foot').nextElementSibling, host.querySelector('.rota-assistant-steps'), 'sorunun hemen altında süren evre durur');
  assert.ok(host.querySelector('.rota-assistant-steps').classList.contains('is-reserved'), 'satırlar gelirken konuşma sıçramaz');
  assert.doesNotMatch(host.textContent, /%|kalan/u, 'oran ve kalan süre uydurulmaz');
});

test('tamamlanan yanıtta adımlar künyedeki düğmeye toplanır; kayıttan açılan yanıtta adım uydurulmaz', (t) => {
  const host = turCiz(t, { status: 'complete', content: 'Yanıt', steps: ADIMLAR, durationMs: 12400 });
  assert.equal(host.querySelector('.rota-assistant-steps'), null);
  const dugme = button('3 adım, 12 sn', host);
  click(dugme);
  assert.equal(dugme.getAttribute('aria-expanded'), 'true');
  assert.equal(document.getElementById(dugme.getAttribute('aria-controls')).children.length, 3);
  click(dugme);
  assert.equal(host.querySelector('.rota-assistant-steps'), null);
  assert.doesNotMatch(turCiz(t, { status: 'complete', content: 'Yanıt' }).textContent, /adım/u);
  assert.doesNotMatch(turCiz(t, { status: 'complete', content: 'Yanıt', steps: ADIMLAR, durationMs: 12400 }, { waiting: 'satir' }).textContent, /adım/u);
});

test('Tek satır yalnızca süren evreyi gösterir; Dolan taş geride kalan evre kadar yüz doldurur ve bütünüyle dolmaz', (t) => {
  const progress = { phase: 'verifying', topic: null, steps: ADIMLAR.slice(0, 2), startedAt: Date.now(), grounded: true };
  const satir = turCiz(t, { status: 'waiting' }, { progress, waiting: 'satir' });
  assert.deepEqual([satir.querySelector('.rota-assistant-steps'), satir.querySelector('.rota-fill-stone')], [null, null]);
  const dolu = (steps) => turCiz(t, { status: 'waiting' }, { progress: { ...progress, steps }, waiting: 'tas' }).querySelectorAll('.is-filled').length;
  assert.equal(dolu(ADIMLAR.slice(0, 2)), 2);
  assert.equal(dolu(Array.from({ length: 12 }, (_, i) => ({ phase: 'tools', topic: `t${i}` }))), 6, 'turuncu yüz yanıt gelene kadar boştur');
  const yazilan = turCiz(t, { status: 'streaming', content: 'Metin' }, { progress: { ...progress, phase: 'streaming' }, waiting: 'tas' });
  assert.equal(yazilan.querySelector('.rota-fill-stone'), null, 'metin gelince büyük taş kalkar');
});

test('sığmayan uzun soru kısalır, düğmeyle açılıp daralır; sığan uzun soruda düğme yoktur', (t) => {
  let olc = () => {};
  globalThis.ResizeObserver = class { constructor(geri) { olc = () => act(() => geri([])); } observe() {} disconnect() {} };
  t.after(() => { delete globalThis.ResizeObserver; });
  const host = turCiz(t, { status: 'complete', content: 'Yanıt' }, { soru: 'Uzun soru metni. '.repeat(40) });
  const metin = host.querySelector('p.rota-assistant-user-text');
  const boy = (deger) => { Object.defineProperties(metin, { scrollHeight: { configurable: true, value: deger }, clientHeight: { configurable: true, value: 100 } }); olc(); };
  boy(100);
  assert.equal(host.querySelector('.rota-assistant-user-more'), null);
  boy(400);
  click(button('Tamamını göster', host));
  assert.equal(metin.classList.contains('is-short'), false);
  click(button('Daralt', host));
  assert.equal(metin.classList.contains('is-short'), true);
});

const yerel = (...parcalar) => new Date(...parcalar).toISOString();
const SIMDI = new Date(2026, 10, 12, 15, 0).getTime();

test('konuşma zamanı gün grubunun söylediğini yinelemez', () => {
  const zaman = (...parcalar) => conversationStamp(yerel(...parcalar), SIMDI);
  assert.equal(zaman(2026, 10, 12, 14, 32), '14:32');
  assert.equal(zaman(2026, 10, 11, 9, 5), '09:05');
  assert.equal(zaman(2026, 10, 9, 14, 32), 'Pazartesi 14:32');
  assert.equal(zaman(2026, 9, 3, 8, 0), '3 Ekim 08:00');
  assert.equal(zaman(2025, 9, 3, 8, 0), '3 Ekim 2025 08:00');
  assert.deepEqual([conversationStamp(null), conversationStamp('bozuk')], ['', '']);
});

test('yalnızca aynı adlı konuşmalar zaman taşır; zaman başlığın altındadır ve silme onayında da yazar', (t) => {
  const satir = (id, title, ...zaman) => ({ id, title, updatedAt: yerel(2026, 10, 12, ...zaman) });
  const items = [satir('a', 'İş yükü', 14, 32, 40), satir('b', 'İş yükü', 14, 32, 10), satir('c', 'Kritik yol', 13, 0), satir('d', 'İş yükü', 9, 5)];
  const view = mountDom(AssistantConversationList, { list: { items, nextCursor: null, loading: false, loadingMore: false, error: null }, now: SIMDI, onOpen() {}, onDelete: async () => ({ ok: true }), onLoadMore() {}, onReload() {} });
  t.after(() => view.unmount());
  const adlar = [...view.host.querySelectorAll('.rota-assistant-history-name')].map((node) => [...node.children].map((parca) => parca.textContent));
  assert.deepEqual(adlar, [['İş yükü', '14:32'], ['İş yükü', '14:32 · 2'], ['Kritik yol'], ['İş yükü', '09:05']]);
  click(button('“İş yükü” (Bugün · 09:05) konuşmasını sil', view.host));
  assert.match(view.host.querySelector('.rota-assistant-history-confirm').textContent, /^“İş yükü” \(Bugün · 09:05\) silinsin mi\?/);
});
