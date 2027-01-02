import test from 'node:test';
import assert from 'node:assert/strict';
import { welcomeAreas } from '../src/components/shell/welcomeAreas.js';
import { canOpenView, navigationAccess } from '../src/components/shell/navigation.js';
import { audiencesOf, stepFits } from '../src/features/help/tour/tourAudience.js';
import { journeyOf } from '../src/features/help/tour/tourCatalogue.js';
import { nextTour } from './helpers/rehberliTur.mjs';

const kisi = { id: '000123', role: 'Uzman' };
const baskan = { id: '7', role: 'Genel Müdür Yardımcısı ve Sektör Başkanı' };
const projesi = [{ leadId: '000123' }];

test('kitle, uygulamanın düzey kaydından ve proje sorumluluğundan gelir', () => {
  const kitle = (currentUser, managementLevels, projects) => audiencesOf({ currentUser, managementLevels, projects });
  assert.deepEqual(kitle(kisi, []), ['member']);
  assert.deepEqual(kitle(kisi, ['unit']), ['lead']);
  assert.deepEqual(kitle(kisi, ['unit', 'department']), ['manager']);
  assert.deepEqual(kitle(kisi, ['directorate', 'unit']), ['director']);
  assert.deepEqual(kitle(baskan, ['directorate']), ['sector']);
  assert.deepEqual(kitle(null, undefined), ['member']);
});

test('Proje Sorumlusu her düzeyle birlikte bulunabilir ve düzeyin yerine geçmez', () => {
  for (const [duzeyler, ad] of [[[], 'member'], [['unit'], 'lead'], [['department'], 'manager'], [['directorate'], 'director']]) {
    assert.deepEqual(audiencesOf({ currentUser: kisi, managementLevels: duzeyler, projects: projesi }), [ad, 'projectLead']);
  }
  assert.deepEqual(audiencesOf({ currentUser: kisi, managementLevels: [], projects: [{ leadId: '9' }, { leadId: null }, {}] }), ['member']);
  // Unvan ya da yöneticilik bayrağı sorumluluk sayılmaz.
  assert.deepEqual(audiencesOf({ currentUser: { ...kisi, role: 'Proje Sorumlusu', isExecutive: true }, managementLevels: [], projects: [] }), ['member']);
});

test('ek sorumluluk rotayı uzatır, ortak turu yinelemez', () => {
  const rota = (...kitleler) => journeyOf(kitleler).map(({ id }) => id);
  const ikisi = rota('manager', 'projectLead');
  assert.deepEqual(ikisi.slice(0, rota('manager').length), rota('manager'));
  assert.equal(new Set(ikisi).size, ikisi.length);
  for (const id of rota('projectLead')) assert.ok(ikisi.includes(id), id);
});

test('kitleye yazılmış adım yalnızca o kitleye, öteki adımlar herkese görünür', () => {
  assert.equal(stepFits({}, ['member']), true);
  assert.equal(stepFits({ for: ['lead'] }, ['member']), false);
  assert.equal(stepFits({ for: ['projectLead'] }, ['member', 'projectLead']), true);
});

test('bitince sıradaki izlenmemiş tur önerilir; hepsi bittiyse öneri yoktur', () => {
  const [a, b, c] = journeyOf(['member']);
  const durum = (kayit) => (tur) => kayit[tur.id] ?? 'done';
  assert.equal(nextTour(a, [a, b, c], durum({ [b.id]: 'new', [c.id]: 'new' })), b);
  assert.equal(nextTour(b, [a, b, c], durum({ [a.id]: 'started' })), a);
  assert.equal(nextTour(a, [a, b, c], durum({ [a.id]: 'new' })), null);
  // Rotada olmayan turdan sonra rotanın ilk izlenmemişi gelir.
  assert.equal(nextTour({ id: 'baska' }, [a, b, c], durum({ [b.id]: 'new' })), b);
});

test('karşılama üç sayfa önerir; açılamayan sayfa önerilmez', () => {
  const ac = (yetki) => (id) => canOpenView(id, navigationAccess(yetki, true));
  const idler = (kitleler, yetki = {}) => welcomeAreas(kitleler, ac(yetki)).map(({ id }) => id);
  assert.deepEqual(idler(['member']), ['plan', 'talepler', 'wbs']);
  assert.deepEqual(idler(['lead']), ['kisi', 'talepler', 'plan']);
  assert.deepEqual(idler(['manager', 'projectLead']), ['kisi', 'wbs', 'rapor']);
  assert.deepEqual(idler(['member', 'projectLead']), ['plan', 'wbs', 'talepler']);
  assert.deepEqual(idler(['sector'], { isExecutive: true }), ['yonetici-raporu', 'rapor', 'karar']);
  // Rapor stüdyosu kapalıysa yerine düzeyin sonraki sayfası gelir.
  assert.deepEqual(idler(['sector']), ['rapor', 'karar', 'kisi']);
  for (const sayfa of welcomeAreas(['director'], () => true)) assert.ok(sayfa.label && sayfa.icon && sayfa.gives, sayfa.id);
});
