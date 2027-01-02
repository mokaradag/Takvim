import assert from 'node:assert/strict';
import test from 'node:test';
import { act, createElement, useState } from 'react';
import { button, click, enter, mountDom } from './helpers/clientDomHarness.mjs';
import { bekle } from './helpers/rehberliTur.mjs';

const { default: LearningCenter } = await import('../src/features/help/LearningCenter.jsx');
const { PageHelp } = await import('../src/features/help/PageHelp.jsx');
const { topicOfView, guideTopics } = await import('../src/features/help/guideTopics.js');
const { TOURS, findTour, journeyOf, pageTours } = await import('../src/features/help/tour/tourCatalogue.js');
const { completeTour, saveTourStep } = await import('../src/features/help/tour/tourProgress.js');
const { AUDIENCES } = await import('../src/features/help/tour/tourAudience.js');
const { canOpenView, navigationAccess, EXECUTIVE_REPORT_VIEW } = await import('../src/components/shell/navigation.js');

const kisi = { id: '42', name: 'Ada Yılmaz' };
const acar = (yetki = {}, bilgin = true) => (id) => (id === 'bilgin' ? bilgin : canOpenView(id, navigationAccess(yetki, true)));
const ogrenen = (managementLevels = [], projects = []) => ({ currentUser: kisi, managementLevels, projects });

function merkez({ initial = null, ...props } = {}) {
  const turlar = [];
  let hazir = 0;
  function Sayfa(ozellik) {
    const [target, setTarget] = useState(initial);
    return createElement(LearningCenter, { canOpen: acar(), learner: ogrenen(), progress: '', actions: { can: () => true, go() {} }, onTour: (tur) => turlar.push(tur), onReady: () => { hazir += 1; }, ...props, ...ozellik, target: ozellik.target ?? target, onTarget: setTarget });
  }
  const view = mountDom(Sayfa, {});
  const bolum = (ad) => view.host.querySelector(`.learning-index section[aria-label="${ad}"]`);
  return {
    view, turlar, bolum, hazir: () => hazir,
    baslik: () => view.host.querySelector('#ogrenme-baslik').textContent,
    adlar: (ad) => [...(bolum(ad)?.querySelectorAll('button > span:not(.sr-only)') ?? [])].map((oge) => oge.textContent)
  };
}

test('rehber kişinin rotasıyla açılır; turlar türlerine, tek başına yazılar kendi başlığına ayrılır', () => {
  const sayfa = merkez({ learner: ogrenen(['unit']) });
  try {
    const rota = journeyOf(['lead']).map(({ title }) => title);
    assert.deepEqual(sayfa.adlar('Sizin rotanız'), rota);
    assert.equal(sayfa.baslik(), rota[0]);
    assert.match(sayfa.bolum('Sizin rotanız').querySelector('h2').textContent, new RegExp(`0 / ${rota.length}$`));
    for (const ad of ['İş akışları', 'Sayfalar', 'Yazılar']) assert.ok(sayfa.adlar(ad).length, ad);
    const hepsi = ['Sizin rotanız', 'İş akışları', 'Sayfalar'].flatMap(sayfa.adlar);
    assert.equal(new Set(hepsi).size, hepsi.length, 'Bir tur iki yerde listelenmez.');
    assert.equal(sayfa.hazir() > 0, true);
  } finally { sayfa.view.unmount(); }
});

test('her yazı ya bir turun altında ya da Yazılar başlığında bulunur', () => {
  const sayfa = merkez();
  try {
    const turda = new Set(TOURS.flatMap(({ topics }) => topics));
    const tek = sayfa.adlar('Yazılar');
    for (const { id, title } of guideTopics(acar())) assert.ok(turda.has(id) || tek.includes(title), id);
  } finally { sayfa.view.unmount(); }
});

test('seçilen turun bölümleri, süresi ve yazılı anlatımı görünür; tur baştan ya da bölümden başlar', () => {
  const sayfa = merkez();
  const { host } = sayfa.view;
  try {
    const gantt = findTour('gantt');
    click(button(gantt.title, sayfa.bolum('Sayfalar')));
    assert.equal(sayfa.baslik(), gantt.title);
    assert.equal(sayfa.bolum('Sayfalar').querySelector('[aria-current="true"] > span').textContent, gantt.title);
    assert.match(host.querySelector('.learning-tour').textContent, new RegExp(`${gantt.minutes} dakika`));
    assert.ok(host.querySelectorAll('.learning-topic details').length > 0);
    click(button(gantt.chapters[1], host.querySelector('.learning-tour')));
    click(button('Başlat', host));
    assert.deepEqual(sayfa.turlar, [
      { id: 'gantt', from: { chapter: 1 }, audience: undefined },
      { id: 'gantt', from: null, audience: undefined }
    ]);
  } finally { sayfa.view.unmount(); }
});

test('yarım kalan tur sürer, biten tur işaretlenir, yenilenen tur söylenir', () => {
  const liste = findTour('liste');
  const gantt = findTour('gantt');
  const kanban = findTour('kanban');
  let kayit = saveTourStep('', kisi.id, liste, { step: 4, chapter: 1 });
  kayit = completeTour(kayit, kisi.id, gantt);
  kayit = completeTour(kayit, kisi.id, { ...kanban, version: kanban.version - 1 || 1 });
  const sayfa = merkez({ progress: kayit, initial: { tour: 'liste' } });
  const { host } = sayfa.view;
  try {
    assert.match(host.querySelector('.learning-status').textContent, new RegExp(`“${liste.chapters[1]}” bölümünde kaldınız`));
    click(button('Sürdür', host));
    click(button('Baştan başla', host));
    assert.deepEqual(sayfa.turlar.map(({ from }) => from), [{ step: 4 }, null]);
    click(button('GanttTamamlandı', host.querySelector('.learning-index')));
    assert.ok(button('Yeniden izle', host));
    assert.equal(host.querySelector('.learning-status.is-done').textContent, 'Tamamlandı');
  } finally { sayfa.view.unmount(); }
});

test('başka birinin ilerlemesi gösterilmez', () => {
  const sayfa = merkez({ progress: completeTour('', 'baska', findTour('tanisma')), initial: { tour: 'tanisma' } });
  try {
    assert.ok(button('Başlat', sayfa.view.host));
  } finally { sayfa.view.unmount(); }
});

test('arama turları ve soruları birlikte getirir; soru yazısında açık gelir ve odağı alır', () => {
  const sayfa = merkez();
  const { host } = sayfa.view;
  const ara = host.querySelector('[type="search"]');
  try {
    enter(ara, 'gantt');
    assert.ok(sayfa.adlar('Turlar').includes('Gantt'));
    const yazi = topicOfView('veri');
    const soru = yazi.parts[1];
    enter(ara, soru.question);
    click(button(soru.question, sayfa.bolum('Yazılar')));
    assert.deepEqual([...host.querySelectorAll('details[open] summary')].map((oge) => oge.textContent), [soru.question]);
    assert.equal(document.activeElement.textContent, soru.question);
    enter(ara, 'zzz');
    assert.match(host.querySelector('.guide-empty').textContent, /“zzz” için bir şey bulunamadı/);
  } finally { sayfa.view.unmount(); }
});

test('açılamayan sayfanın turu ve yazısı rehberde yoktur; sistem yönetiminin turu hiç yoktur', () => {
  const adlar = (canOpen) => {
    const sayfa = merkez({ canOpen });
    const sonuc = [...sayfa.view.host.querySelectorAll('.learning-index li button > span:not(.sr-only)')].map((oge) => oge.textContent);
    sayfa.view.unmount();
    return sonuc;
  };
  const yoneticiRaporu = pageTours(EXECUTIVE_REPORT_VIEW)[0].title;
  const sistem = topicOfView('sistem').title;
  assert.ok(!adlar(acar()).includes(yoneticiRaporu));
  assert.ok(!adlar(acar()).includes(sistem));
  assert.ok(adlar(acar({ isSystemAdmin: true })).includes(yoneticiRaporu));
  assert.ok(adlar(acar({ isSystemAdmin: true })).includes(sistem), 'Sistem Yönetimi yalnızca yazı olarak kalır.');
  const bilginsiz = adlar(acar({}, false));
  for (const tur of TOURS.filter(({ views }) => views.includes('bilgin'))) assert.ok(!bilginsiz.includes(tur.title), tur.id);
});

test('içerik önizlemesi yalnızca sistem yöneticisine sunulur ve altı kitleyi listeler', () => {
  const uye = merkez();
  assert.equal(uye.view.host.querySelector('.learning-preview'), null);
  uye.view.unmount();
  const sayfa = merkez({ canPreview: true });
  try {
    const secenekler = [...sayfa.view.host.querySelectorAll('.learning-preview option')].map((oge) => oge.textContent);
    assert.deepEqual(secenekler, ['Kendi rotam', 'Çalışan', 'Takım Lideri', 'Müdür', 'Direktör', 'Sektör Başkanı', 'Proje Sorumlusu']);
  } finally { sayfa.view.unmount(); }
});

test('önizleme yalnızca sırayı ve adımları değiştirir: sayfalar yöneticinin yetkisinde kalır, ilerleme okunmaz', async () => {
  const kayit = completeTour('', kisi.id, findTour('tanisma'));
  const canOpen = acar();
  const sayfa = merkez({ canPreview: true, progress: kayit, canOpen });
  const { host } = sayfa.view;
  const sec = (deger) => {
    const alan = host.querySelector('.learning-preview select');
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(alan), 'value').set.call(alan, deger);
    act(() => { alan.dispatchEvent(new window.Event('change', { bubbles: true })); });
  };
  try {
    for (const { id, label } of AUDIENCES) {
      sec(id);
      const beklenen = journeyOf([id]).filter(({ views }) => views.every(canOpen)).map(({ title }) => title);
      assert.deepEqual(sayfa.adlar(`${label} rotası`), beklenen, id);
      assert.match(host.querySelector('.learning-note').textContent, /Yetkiniz ve sayfalardaki veriler sizindir; önizlemede izlenen tur ilerlemenize yazılmaz/);
      assert.equal(host.querySelectorAll('.learning-index [data-status="done"]').length, 0);
    }
    await bekle(() => host.querySelector('.learning-steps ol li'), 'adım listesi');
    click(button('Başlat', host));
    assert.equal(sayfa.turlar.at(-1).audience, 'projectLead');
    sec('');
    assert.equal(host.querySelectorAll('.learning-note').length, 0);
    assert.ok(host.querySelector('.learning-index [data-status="done"]'));
  } finally { sayfa.view.unmount(); }
});

/** Üst çubuktaki yardım düğmesi ve sonradan inen menüsü. */
async function yardim(props = {}) {
  const istek = [];
  const view = mountDom(PageHelp, {
    view: 'veri', canOpen: acar(), userId: kisi.id, progress: '',
    onTour: (tur) => istek.push(['tur', tur]), onTopic: (id) => istek.push(['yazı', id]), onAll: () => istek.push(['bütün']), ...props
  });
  const dugme = view.host.querySelector('button[aria-label="Bu sayfayı öğren"]');
  const ac = async () => {
    click(dugme);
    return bekle(() => document.querySelector('.help-menu'), 'yardım menüsü');
  };
  return { view, dugme, istek, ac, menu: await ac() };
}

test('yardım menüsü sayfanın turunu, bölümlerini, yazısını ve bütün turları sunar; seçim menüyü kapatır', async () => {
  const { view, dugme, istek, ac, menu } = await yardim();
  try {
    const liste = findTour('liste');
    assert.equal(dugme.getAttribute('aria-expanded'), 'true');
    assert.equal(menu.getAttribute('role'), 'dialog');
    assert.ok(menu.getAttribute('aria-label') || menu.getAttribute('aria-labelledby'));
    click(button(`Turu başlat${liste.minutes} dk`, menu));
    assert.equal(document.querySelectorAll('.help-menu').length, 0);
    click(button(liste.chapters[2], await ac()));
    click(button(`${topicOfView('veri').title} yazısı`, await ac()));
    click(button('Bütün turlar', await ac()));
    assert.deepEqual(istek, [['tur', { id: 'liste', from: null }], ['tur', { id: 'liste', from: { chapter: 2 } }], ['yazı', topicOfView('veri').id], ['bütün']]);
  } finally { view.unmount(); }
});

test('yarım kalan turu yardım menüsü kaldığı adımdan sürdürür', async () => {
  const liste = findTour('liste');
  const { view, istek, menu } = await yardim({ progress: saveTourStep('', kisi.id, liste, { step: 5, chapter: 1 }) });
  try {
    click(button(`Turu sürdür${liste.chapters[1]}`, menu));
    assert.deepEqual(istek, [['tur', { id: 'liste', from: { step: 5 } }]]);
  } finally { view.unmount(); }
});
