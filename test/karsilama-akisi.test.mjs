import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { act } from 'react';

import { TWEAK_DEFAULTS } from '../src/lib/tweaks-defaults.js';
import { button, click, enter, key, mountDom } from './helpers/clientDomHarness.mjs';

const { WelcomeFlow } = await import('../src/components/shell/WelcomeFlow.jsx');

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const person = { id: '1', name: 'Ada Yılmaz' };
const task = { id: 'g', task: 'Geciken iş', projectId: 'p1', proje: 'Proje', assigneeIds: ['1'], sorumlu: ['Ada Yılmaz'], status: 'todo', targetFinish: '2026-09-10' };

function openFlow(t, { returning = false, demoData = false, tasks = [task], state = {}, available = true } = {}) {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 8, 16, 9) });
  const written = [];
  const opened = [];
  let closed = 0;
  let tweaks = { ...TWEAK_DEFAULTS };
  const props = () => ({
    t: tweaks, currentUser: person, demoData, returning,
    setTweak: (name, value) => { written.push([name, value]); tweaks = { ...tweaks, [name]: value }; },
    onClose: () => { closed += 1; },
    newTask: { available, unavailableReason: 'Yazılabilir proje yok.', open: (input) => { opened.push(input); return { ok: true }; } }
  });
  const view = mountDom(WelcomeFlow, props(), {
    tasks, projects: [], people: [person], currentUser: person, assignmentScopeSicils: [], isExecutive: false, actions: {}, ...state
  });
  t.after(() => view.unmount());
  return {
    view, written, opened, closed: () => closed, refresh: () => view.render(props()),
    heading: () => view.host.querySelector('h1').textContent,
    drawn: () => view.host.querySelectorAll('.stage-heptagon .is-drawn').length
  };
}

test('selamlama kişiyi ve o günkü işini anlatır; sürüm haberi taşımaz', (t) => {
  const flow = openFlow(t);
  assert.equal(flow.heading(), 'Günaydın Ada, MERGEN\u00a0Rota’ya hoş geldiniz.');
  assert.match(flow.view.host.textContent, /Üzerinizde 1 geciken iş var\./);
  assert.doesNotMatch(flow.view.host.textContent, /yenilendi|yeni sürüm|artık tek arayüz|güncellendi/i);
  // Metin zamanla eskimemelidir: sürüm adı ya da tarih kaynakta da sabitlenmez.
  assert.doesNotMatch(read('src/components/shell/WelcomeFlow.jsx'), /yenilendi|\b20\d\d\b|[Ss]ürüm \d/);
});

test('eski kip kaydı olan kişiye birleşme bir cümleyle anlatılır', (t) => {
  const flow = openFlow(t, { returning: true, demoData: true });
  assert.equal(flow.heading(), 'Günaydın Ada, tekrar hoş geldiniz.');
  assert.match(flow.view.host.textContent, /Temel ve Kapsamlı kip artık tek arayüz/);
  assert.match(flow.view.host.textContent, /Örnek verilerle çalışıyorsunuz/);
});

test('dört adım ilerler ve geri döner; her adımda yedigene bir hat eklenir', (t) => {
  const flow = openFlow(t);
  const seen = [flow.drawn()];
  for (let step = 0; step < 3; step += 1) { click(button('Devam')); seen.push(flow.drawn()); }
  assert.deepEqual(seen, [2, 3, 4, 5]);
  assert.equal(flow.heading(), 'İlk görevinizi yazın.');
  click(button('Geri'));
  assert.equal(flow.heading(), 'Görünümü seçin.');
  assert.equal(flow.view.host.querySelector('.stage-steps').getAttribute('aria-label'), 'Adım 3 / 4');
  assert.equal(document.activeElement, flow.view.host.querySelector('h1'));
});

test('kurum logosu her adımda sağ üsttedir; Atla ana düğmenin yanındadır', (t) => {
  const flow = openFlow(t);
  for (let step = 0; step < 4; step += 1) {
    const head = flow.view.host.querySelector('.stage-head');
    // Üst satırda yalnızca marka ve logo vardır; hiçbir eylem logoyla aynı köşeyi paylaşmaz.
    assert.equal(head.lastElementChild.querySelector('img').alt, 'Kurum logosu');
    assert.equal(head.querySelector('button'), null);
    assert.deepEqual([...flow.view.host.querySelectorAll('.stage-foot > button')].map((node) => node.textContent).slice(-2),
      [step < 3 ? 'Devam' : 'Başla', 'Atla']);
    if (step < 3) click(button('Devam'));
  }
  click(button('Atla'));
  assert.equal(flow.closed(), 1);
});

test('seçimler anında tercihlere yazılır; akış yarıda bırakılsa da korunur', (t) => {
  const flow = openFlow(t);
  click(button('Devam'));
  click(flow.view.host.querySelector('input[value="projects"]'));
  click(button('Devam'));
  click(button('Açık')); click(button('Büyük')); click(button('Sıkışık')); click(button('Turuncu'));
  assert.deepEqual(flow.written, [['homeFocus', 'projects'], ['theme', 'light'], ['fontScale', 1.1], ['density', 'compact'], ['accent', '#ff5620']]);
  flow.refresh();
  assert.equal(button('Açık').getAttribute('aria-pressed'), 'true');
  assert.ok(flow.view.host.querySelector('.stage-preview.theme-light'));
  key('Escape');
  assert.equal(flow.closed(), 1);
  assert.deepEqual(flow.opened, []);
});

test('kurum kaydına göre önerilen odak işaretlenir; öneri yetki vermez', (t) => {
  const flow = openFlow(t, { state: { isExecutive: true } });
  click(button('Devam'));
  assert.equal(flow.view.host.querySelector('input:checked').value, 'team');
  assert.match(flow.view.host.querySelector('input:checked').closest('label').textContent, /Kurum kaydınıza göre önerilen/);
  assert.match(flow.view.host.textContent, /yetkinizi değiştirmez/);
  assert.deepEqual(flow.written, []);
});

test('ilk görev başlığı olağan yeni görev penceresine taşınır; burada kayıt yapılmaz', async (t) => {
  const flow = openFlow(t);
  for (let step = 0; step < 3; step += 1) click(button('Devam'));
  assert.ok(button('Başla'));
  enter(flow.view.host.querySelector('.stage-task'), '  Raporu gönder ');
  await act(async () => { key('Enter', flow.view.host.querySelector('.stage-task')); });
  assert.deepEqual(flow.opened, [{ task: 'Raporu gönder' }]);
  assert.equal(flow.closed(), 1);
});

test('adımlar simgeyle ayırt edilir ve ekran okuyucuya adıyla söylenir', (t) => {
  const flow = openFlow(t);
  const adimlar = [...flow.view.host.querySelectorAll('.stage-steps li')];
  assert.deepEqual(adimlar.map((adim) => adim.textContent), ['Karşılama', 'Ana sayfa', 'Görünüm', 'İlk görev']);
  for (const adim of adimlar) assert.equal(adim.querySelector('svg').getAttribute('aria-hidden'), 'true');
  assert.equal(new Set(adimlar.map((adim) => adim.querySelector('svg').innerHTML)).size, adimlar.length);
  click(button('Devam'));
  assert.deepEqual(adimlar.map((adim) => adim.getAttribute('aria-current')), [null, 'step', null, null]);
});

test('sahneyle gelen hatlar sırayla başlar; sonradan eklenen hat beklemeden çizilir', (t) => {
  const flow = openFlow(t);
  const sira = () => [...flow.view.host.querySelectorAll('.stage-heptagon .is-drawn')].map((hat) => hat.style.getPropertyValue('--ring-order'));
  assert.deepEqual(sira(), ['', '1']);
  click(button('Devam'));
  assert.deepEqual(sira(), ['', '1', '']);
});

test('görev açamayan kişiye başlık alanı sunulmaz', (t) => {
  const flow = openFlow(t, { available: false });
  for (let step = 0; step < 3; step += 1) click(button('Devam'));
  assert.equal(flow.heading(), 'Hazırsınız.');
  assert.equal(flow.view.host.querySelector('.stage-task'), null);
  assert.match(flow.view.host.textContent, /Yazılabilir proje yok\./);
});

test('yedigenin yalnızca bir çeyreği görünür ve şekil hiç yer değiştirmez', () => {
  const css = read('src/app/styles/stage.css');
  const box = css.match(/\.stage-heptagon \{([^}]*)\}/)[1];
  assert.match(box, /right: 0;\s*bottom: 0;/);
  assert.match(box, /overflow: hidden;/);
  assert.match(css, /\.stage-heptagon svg \{[^}]*top: 0;[^}]*left: 0;[^}]*width: 200%;[^}]*height: 200%;/);
  // Adım ilerledikçe yalnızca hat çizilir: konum, ölçek ve dönüş geçişi yoktur.
  for (const [rule] of css.matchAll(/[^{}]*\.stage-heptagon[^{}]*\{[^{}]*\}/g)) {
    assert.doesNotMatch(rule, /transform|translate|scale|rotate/, rule);
    const transition = rule.match(/transition:([^;]*);/)?.[1];
    if (transition) assert.match(transition, /^\s*stroke-dashoffset/);
  }
  // Her hat sakin çizilir; geri dönüşte daha kısa sürede silinir.
  const cizim = Number(css.match(/\.stage-heptagon \.is-drawn \{ transition: stroke-dashoffset ([\d.]+)s/)[1]);
  const silme = Number(css.match(/\.stage-heptagon path \{ transition: stroke-dashoffset ([\d.]+)s/)[1]);
  assert.ok(cizim >= 2.4, `çizim süresi ${cizim} sn`);
  assert.ok(silme < cizim);
  // Çizim yalnızca hareket istenen ortamda canlanır.
  assert.match(css, /@media \(prefers-reduced-motion: no-preference\) \{[\s\S]*body:not\(\.reduce-motion\) \.stage-heptagon path/);
});
