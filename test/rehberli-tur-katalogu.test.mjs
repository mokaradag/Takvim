import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import './helpers/clientComponentHarness.mjs';
import { PAGE_META, canOpenView, navigationAccess } from '../src/components/shell/navigation.js';
import { GUIDED_PAGES } from '../src/features/help/guidePages.js';
import { GUIDE_TOPICS, topicOfView } from '../src/features/help/guideTopics.js';
import { anchorSelectors } from '../src/features/help/tour/tourAnchors.js';
import { AUDIENCES } from '../src/features/help/tour/tourAudience.js';
import { JOURNEYS, TOURS, findTour, pageTours, tourOpens } from '../src/features/help/tour/tourCatalogue.js';
import { TOUR_STEPS, loadTourSteps } from '../src/features/help/tour/tourSteps.js';

const { TOUR_DRAWINGS } = await import('../src/features/help/tour/tourDrawings.jsx');
const kimlikler = new Set(TOURS.map(({ id }) => id));
const kok = new URL('../src/', import.meta.url);
const kaynaklar = readdirSync(kok, { recursive: true }).map((ad) => ad.replaceAll('\\', '/')).filter((ad) => /\.jsx?$/.test(ad) && statSync(new URL(ad, kok)).isFile());
const oku = (ad) => readFileSync(new URL(ad, kok), 'utf8');

const icerikler = new Map(await Promise.all(TOURS.map(async ({ id }) => [id, await loadTourSteps(id)])));
const adimlar = TOURS.flatMap((tur) => icerikler.get(tur.id).chapters.flatMap(({ steps }) => steps.map((adim) => ({ tur, adim }))));
/** Bir yolun andığı işaret adları: `a > b:anahtar | c` → a, b, c. */
const adlar = (yol) => yol.split(/[>|]/).map((parca) => parca.trim().split(':')[0]);
const yollar = (adim) => [adim.anchor, ...(adim.lit ?? []), ...(adim.open ?? []), ...(adim.needs ? [adim.needs] : []), ...adim.marks.map(({ at }) => at)];

test('her turun tek bir kimliği, adı, amacı, süresi, sürümü ve bölümü vardır', () => {
  assert.equal(kimlikler.size, TOURS.length);
  for (const tur of TOURS) {
    assert.match(tur.id, /^[a-z][a-z-]*$/, tur.id);
    for (const alan of ['title', 'summary']) assert.ok(tur[alan].trim().length > 3, `${tur.id}: ${alan}`);
    assert.ok(Number.isInteger(tur.version) && tur.version > 0, tur.id);
    assert.ok(tur.minutes >= 1 && tur.minutes <= 3, tur.id);
    assert.ok(tur.chapters.length > 0 && tur.views.length > 0, tur.id);
    assert.ok(['baslangic', 'akis', 'sayfa'].includes(tur.kind), tur.id);
    for (const sayfa of tur.views) assert.ok(sayfa === 'bilgin' || PAGE_META[sayfa], `${tur.id}: ${sayfa}`);
    for (const konu of tur.topics) assert.ok(GUIDE_TOPICS.some(({ id }) => id === konu), `${tur.id}: ${konu}`);
  }
});

test('her turun adımları vardır; bölümleri katalogla aynıdır ve kazanımı yazılıdır', () => {
  assert.deepEqual(Object.keys(TOUR_STEPS).sort(), [...kimlikler].sort());
  for (const tur of TOURS) {
    const { chapters, outcome } = icerikler.get(tur.id);
    assert.deepEqual(chapters.map(({ title }) => title), tur.chapters, tur.id);
    assert.ok(chapters.every(({ steps }) => steps.length > 0), tur.id);
    assert.match(outcome, /\.$/, tur.id);
    const ids = chapters.flatMap(({ steps }) => steps.map(({ id }) => id));
    assert.equal(new Set(ids).size, ids.length, `${tur.id}: yinelenen adım`);
  }
});

test('adımlar turun kendi sayfalarında geçer, kısadır ve en çok dört işaret taşır', () => {
  const kitleler = new Set(AUDIENCES.map(({ id }) => id));
  for (const { tur, adim } of adimlar) {
    const yer = `${tur.id}/${adim.id}`;
    assert.ok(!adim.view || tur.views.includes(adim.view), yer);
    assert.ok(adim.title.length <= 52 && adim.text.length <= 215, `${yer}: uzun yazı`);
    assert.ok(adim.marks.length <= 4 && adim.marks.every(({ label }) => label.length <= 34), `${yer}: işaret`);
    assert.ok(!adim.demo || TOUR_DRAWINGS[adim.demo], `${yer}: ${adim.demo}`);
    assert.ok(!adim.for || adim.for.every((id) => kitleler.has(id)), yer);
  }
});

test('adımların kullandığı her yer işareti sayfaların kaynağında vardır', () => {
  const isaretler = new Set();
  for (const ad of kaynaklar.filter((dosya) => !dosya.startsWith('features/help/tour/'))) {
    for (const [tam, duz] of oku(ad).matchAll(/(?:data-tour|mark)=(?:"([^"]+)"|\{[^}]*?\})/g)) {
      const yazilar = duz ? [duz] : [...tam.matchAll(/'([a-z][\w. ]*)'/g)].map(([, yazi]) => yazi);
      for (const yazi of yazilar) for (const isaret of yazi.split(' ')) isaretler.add(isaret);
    }
  }
  for (const { tur, adim } of adimlar) {
    for (const yol of yollar(adim)) {
      for (const secenek of yol.split('|')) assert.doesNotThrow(() => anchorSelectors(secenek), `${tur.id}/${adim.id}: ${yol}`);
      for (const ad of adlar(yol)) assert.ok(isaretler.has(ad), `${tur.id}/${adim.id}: ${ad}`);
    }
  }
  for (const tur of TOURS) for (const ad of adlar(icerikler.get(tur.id).enter ?? 'sayfa.kapali')) assert.ok(isaretler.has(ad), `${tur.id}: ${ad}`);
});

test('tur mikrofonu açmaz, göndermez, kaydetmez ve silmez', () => {
  const dokunulmaz = /mikrofon|gonder|kaydet|olustur|sil\b|devret|yeni-proje/;
  for (const { tur, adim } of adimlar) for (const yol of adim.open ?? []) assert.doesNotMatch(yol, dokunulmaz, `${tur.id}/${adim.id}`);
});

test('yardım düğmesinin çıktığı sayfalar, turu olan sayfalardır', () => {
  assert.deepEqual([...GUIDED_PAGES].sort(), [...new Set(TOURS.filter(({ kind }) => kind === 'sayfa').map(({ views }) => views[0]))].sort());
  // Rehberin kendisinde ve sistem yönetiminde düğme yoktur; kalan bütün sayfalarda vardır.
  assert.deepEqual(Object.keys(PAGE_META).filter((id) => !GUIDED_PAGES.has(id)).sort(), ['sistem', 'yardim']);
  for (const sayfa of GUIDED_PAGES) {
    assert.ok(pageTours(sayfa).length > 0, sayfa);
    assert.ok(topicOfView(sayfa), `${sayfa}: yazısı yok`);
  }
});

test('sistem yönetiminin turu yoktur; hiçbir tur ya da kitle yöneticiye özel değildir', () => {
  assert.ok(!kimlikler.has('sistem'));
  assert.ok(TOURS.every(({ views, topics }) => !views.includes('sistem') && !topics.includes('sistem')));
  assert.deepEqual(AUDIENCES.map(({ label }) => label), ['Çalışan', 'Takım Lideri', 'Müdür', 'Direktör', 'Sektör Başkanı', 'Proje Sorumlusu']);
  for (const { tur, adim } of adimlar) assert.doesNotMatch(`${adim.title} ${adim.text}`, /Sistem Yönetimi/, `${tur.id}/${adim.id}`);
});

test('açılamayan sayfadan geçen tur sunulmaz', () => {
  const kisi = navigationAccess({}, true);
  const yonetici = navigationAccess({ isExecutive: true }, true);
  const ac = (erisim, bilgin = true) => (id) => (id === 'bilgin' ? bilgin : canOpenView(id, erisim));
  assert.equal(tourOpens(findTour('yonetici-raporu'), ac(kisi)), false);
  assert.equal(tourOpens(findTour('yonetici-raporu'), ac(yonetici)), true);
  assert.equal(tourOpens(findTour('yonetici-raporu'), ac(navigationAccess({ isExecutive: true }, false))), false);
  // Bilgin kapalıyken yalnızca onun turları düşer.
  assert.deepEqual(TOURS.filter((tur) => !tourOpens(tur, ac(yonetici, false))).map(({ id }) => id).sort(), ['bilgin', 'bilgin-soru', 'sesle-yazma']);
});

test('her düzeyin rotası var olan turlardan oluşur ve tanışmayla başlar', () => {
  assert.deepEqual(Object.keys(JOURNEYS).sort(), AUDIENCES.map(({ id }) => id).sort());
  for (const [duzey, rota] of Object.entries(JOURNEYS)) {
    assert.equal(new Set(rota).size, rota.length, duzey);
    for (const id of rota) assert.ok(kimlikler.has(id), `${duzey}: ${id}`);
    // Proje Sorumlusu ek bir sorumluluktur; kişinin kendi rotasına eklenir, tanışma yinelenmez.
    assert.equal(rota[0] === 'tanisma', duzey !== 'projectLead', duzey);
  }
});

test('öğrenme dosyaları ağ isteği yapmaz, model çağırmaz ve yazıyı HTML olarak basmaz', () => {
  const dosyalar = kaynaklar.filter((ad) => ad.startsWith('features/help/'));
  assert.ok(dosyalar.length > 30);
  for (const ad of dosyalar) {
    const kaynak = oku(ad);
    assert.doesNotMatch(kaynak, /\bfetch\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|\/api\/|https?:\/\//, ad);
    assert.doesNotMatch(kaynak, /dangerouslySetInnerHTML|innerHTML|insertAdjacentHTML|\beval\(|new Function|document\.write/, ad);
  }
});
