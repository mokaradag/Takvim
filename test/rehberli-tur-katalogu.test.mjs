import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AUDIENCES } from '../src/features/help/tour/tourAudience.js';
import { JOURNEYS, TOURS } from '../src/features/help/tour/tourCatalogue.js';
import { topicOfView } from '../src/features/help/guideTopics.js';

const kimlikler = new Set(TOURS.map(({ id }) => id));

test('her turun tek bir kimliği, adı, amacı, süresi, sürümü ve bölümü vardır', () => {
  assert.equal(kimlikler.size, TOURS.length);
  for (const tur of TOURS) {
    assert.match(tur.id, /^[a-z][a-z-]*$/, tur.id);
    for (const alan of ['title', 'summary']) assert.ok(tur[alan].trim().length > 3, `${tur.id}: ${alan}`);
    assert.ok(Number.isInteger(tur.version) && tur.version > 0, tur.id);
    assert.ok(tur.minutes >= 1 && tur.minutes <= 3, tur.id);
    assert.ok(tur.chapters.length > 0 && tur.views.length > 0, tur.id);
    assert.ok(['baslangic', 'akis', 'sayfa'].includes(tur.kind), tur.id);
  }
});

test('sistem yönetiminin turu yoktur ve hiçbir tur oradan geçmez', () => {
  assert.ok(!kimlikler.has('sistem'));
  assert.ok(TOURS.every(({ views }) => !views.includes('sistem')));
  assert.ok(AUDIENCES.every(({ id }) => id !== 'admin'));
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

test('turu olan her sayfanın rehberde yazısı da vardır', () => {
  for (const { id, views } of TOURS.filter(({ kind }) => kind === 'sayfa')) assert.ok(topicOfView(views[0]), id);
});

test('tur dosyaları ağ isteği yapmaz ve yazıyı HTML olarak basmaz', () => {
  for (const dosya of ['GuidedTour.jsx', 'TourStage.jsx', 'TourDemo.jsx', 'TourStone.jsx', 'useTourScene.js', 'tourAnchors.js', 'tourCatalogue.js', 'tourAudience.js', 'tourProgress.js', 'tourGeometry.js']) {
    const kaynak = readFileSync(new URL(`../src/features/help/tour/${dosya}`, import.meta.url), 'utf8');
    assert.doesNotMatch(kaynak, /\bfetch\(|XMLHttpRequest|WebSocket|dangerouslySetInnerHTML|innerHTML|\beval\(|new Function/, dosya);
  }
});
