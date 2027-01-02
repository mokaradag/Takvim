import test from 'node:test';
import assert from 'node:assert/strict';
import { completeTour, saveTourStep, tourState } from '../src/features/help/tour/tourProgress.js';

const liste = { id: 'liste', version: 1 };
const yeniListe = { id: 'liste', version: 2 };
const gantt = { id: 'gantt', version: 1 };

test('hiç açılmamış tur yenidir; yarım kalan tur kaldığı adımı ve bölümü bilir', () => {
  assert.deepEqual(tourState('', 'u1', liste), { status: 'new' });
  const kayit = saveTourStep('', 'u1', liste, { step: 4, chapter: 1 });
  assert.deepEqual(tourState(kayit, 'u1', liste), { status: 'started', step: 4, chapter: 1 });
  assert.deepEqual(tourState(saveTourStep(kayit, 'u1', liste, { step: 6, chapter: 2 }), 'u1', liste), { status: 'started', step: 6, chapter: 2 });
});

test('biten tur yeniden açılıp bırakılınca bitmiş kalır', () => {
  const biten = completeTour(saveTourStep('', 'u1', liste, { step: 3, chapter: 0 }), 'u1', liste);
  assert.equal(tourState(biten, 'u1', liste).status, 'done');
  assert.equal(saveTourStep(biten, 'u1', liste, { step: 2, chapter: 0 }), biten);
});

test('içeriği yenilenen biten tur yenilendi görünür, yarım kalan tur baştan başlar', () => {
  const biten = completeTour('', 'u1', liste);
  assert.equal(tourState(biten, 'u1', yeniListe).status, 'updated');
  assert.equal(tourState(completeTour(biten, 'u1', yeniListe), 'u1', yeniListe).status, 'done');
  assert.deepEqual(tourState(saveTourStep('', 'u1', liste, { step: 4, chapter: 1 }), 'u1', yeniListe), { status: 'new' });
});

test('aynı tarayıcıdaki iki kişinin ve iki turun ilerlemesi karışmaz', () => {
  let kayit = saveTourStep('', 'ali~1 2', liste, { step: 2, chapter: 0 });
  kayit = completeTour(kayit, 'ayse', liste);
  kayit = saveTourStep(kayit, 'ali~1 2', gantt, { step: 5, chapter: 1 });
  assert.deepEqual(tourState(kayit, 'ali~1 2', liste), { status: 'started', step: 2, chapter: 0 });
  assert.deepEqual(tourState(kayit, 'ali~1 2', gantt), { status: 'started', step: 5, chapter: 1 });
  assert.equal(tourState(kayit, 'ayse', liste).status, 'done');
  assert.equal(tourState(kayit, 'ayse', gantt).status, 'new');
});

test('bozuk kayıt ilerlemeyi bozmaz ve yazarken temizlenir', () => {
  const bozuk = 'çöp u1~liste u1~liste.1.x u1~liste.1.4 <script> u1~gantt.1.3-1';
  assert.equal(tourState(bozuk, 'u1', liste).status, 'new');
  assert.equal(tourState(null, 'u1', liste).status, 'new');
  assert.equal(saveTourStep(bozuk, 'u1', liste, { step: 1, chapter: 0 }), 'u1~gantt.1.3-1 u1~liste.1.1-0');
});
