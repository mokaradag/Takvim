/**
 * Kenar çubuğundaki arama ile Bilgin'in sınırı ve hesap menüsü.
 *
 * Arama yereldir: sayfa, komut ve yüklenmiş görev adlarını bulur, istek
 * göndermez. Bilgin'e sormak ayrı satırdır; kendiliğinden seçilmez ve soruyu
 * yalnızca yazma alanına taşır.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { button, click, enter, key, mountDom } from './helpers/clientDomHarness.mjs';

const { CommandPalette } = await import('../src/components/shell/CommandPalette.jsx');
const { SidebarUserPanel } = await import('../src/components/shell/SidebarUserPanel.jsx');
const { AssistantMark } = await import('../src/components/AssistantMark.jsx');
const { accountNavigationItems, navigationGroups, navigationAccess, navigationItems } = await import('../src/components/shell/navigation.js');
HTMLElement.prototype.scrollIntoView ||= () => {};

const gorev = (id, task, proje = 'Altyapı Yenileme') => ({ id, task, proje, keyword: '' });

function mountPalette(t, { tasks = [gorev('g1', 'Ağ yapılandırması')], bilgin = true, ...props } = {}) {
  const calls = { ask: [], navigate: [], open: [], theme: [], close: 0 };
  const requests = t.mock.method(globalThis, 'fetch', () => { throw new Error('arama istek göndermez'); });
  const view = mountDom(CommandPalette, {
    tasks,
    navItems: navigationItems(navigationAccess()),
    onClose: () => { calls.close += 1; },
    onNavigate: (id) => calls.navigate.push(id),
    onOpenTask: (task) => calls.open.push(task.id),
    onSetTheme: (theme) => calls.theme.push(theme),
    onOpenAssistant: bilgin ? (text) => calls.ask.push(text) : null,
    ...props
  }, { currentUser: null });
  t.after(() => view.unmount());
  const input = () => view.host.ownerDocument.querySelector('.cmd-input');
  return {
    calls, requests, input,
    type: (value) => enter(input(), value),
    submit: () => act(() => input().form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }))),
    rows: () => [...document.querySelectorAll('.cmd-results [role="option"]')],
    selected: () => document.querySelector('.cmd-results [aria-selected="true"]')
  };
}

test('arama yereldir: yazmak ve sonuç açmak istek göndermez, Bilgin’i çağırmaz', (t) => {
  const { calls, requests, type, submit, selected } = mountPalette(t);
  for (const text of ['a', 'ağ', 'AĞ YAP']) type(text);
  assert.match(selected().textContent, /Ağ yapılandırması/);
  submit();
  assert.deepEqual(calls.open, ['g1']);
  type('talepler');
  submit();
  assert.deepEqual(calls.navigate, ['talepler']);
  assert.deepEqual(calls.ask, []);
  assert.equal(requests.mock.callCount(), 0);
});

test('eşleşme yoksa Bilgin satırı kendiliğinden seçilmez; boş aramada ve sonuçsuz aramada Enter hiçbir şey sormaz', async (t) => {
  const { calls, type, submit, rows, selected, input } = mountPalette(t);
  assert.equal(rows().at(-1).textContent.startsWith('Bilgin’i aç'), true);
  type('bütçem neden aştı');
  assert.equal(rows().length, 1);
  assert.match(rows()[0].textContent, /^Bilgin’e sor: “bütçem neden aştı”/);
  assert.equal(selected(), null);
  assert.equal(input().hasAttribute('aria-activedescendant'), false);
  assert.match(document.querySelector('.cmd-empty').textContent, /Eşleşen sayfa, görev veya komut yok/);
  submit();
  assert.deepEqual(calls.ask, []);
  assert.equal(calls.close, 0);

  // Kullanıcı satırı ok tuşuyla seçerse ya da Ctrl Enter'a basarsa soru taşınır.
  key('ArrowDown', input());
  assert.equal(input().getAttribute('aria-activedescendant'), rows()[0].id);
  await act(async () => { submit(); });
  assert.deepEqual(calls.ask, ['bütçem neden aştı']);
  assert.equal(calls.close, 1);
});

test('Ctrl Enter sonuç varken de Bilgin’e sorar; giriş yöntemi birleştirmesi sürerken sormaz', (t) => {
  const { calls, type, input } = mountPalette(t);
  type('ağ');
  key('Enter', input(), { ctrlKey: true, isComposing: true });
  assert.deepEqual(calls.ask, []);
  key('Enter', input(), { ctrlKey: true });
  assert.deepEqual(calls.ask, ['ağ']);
  assert.deepEqual(calls.open, []);
});

test('Bilgin kapalı kurulumda aramada Bilgin satırı yoktur ve Ctrl Enter bir şey yapmaz', (t) => {
  const { calls, type, rows, input } = mountPalette(t, { bilgin: false });
  type('ağ');
  assert.ok(rows().every((row) => !row.textContent.includes('Bilgin')));
  key('Enter', input(), { ctrlKey: true });
  assert.equal(calls.close, 0);
});

test('çok sayıda eşleşmede ilk 50 görev çizilir, kalan sayı yazılır; ok tuşları listenin ucunda durur', (t) => {
  const tasks = Array.from({ length: 10_000 }, (_, index) => gorev(`g${index}`, `Test kaydı ${index}`));
  const { type, rows, input, selected } = mountPalette(t, { tasks });
  type('test kaydı');
  assert.equal(rows().length, 51);
  assert.match(document.querySelector('.cmd-more').textContent, /^9\.950 görev daha eşleşiyor/);
  assert.equal(document.querySelector('.cmd-panel [role="status"]').textContent, '10.000 sonuç');
  key('ArrowUp', input());
  assert.equal(selected(), rows()[0]);
  for (let step = 0; step < 60; step += 1) key('ArrowDown', input());
  assert.equal(selected() === rows().at(-1), true);
  key('ArrowUp', input());
  assert.equal(selected() === rows().at(-2), true, 'uçtan sonra ilk yukarı ok seçimi oynatır');
});

test('Enter yazılan adı açar: adı eşleşen grup, yalnız açıklaması eşleşenden önce gelir', (t) => {
  const tasks = [gorev('g1', 'Saha gezisi', 'Ağ Projesi'), gorev('g2', 'Ağ yapılandırması')];
  const { calls, type, submit, rows } = mountPalette(t, { tasks });
  const titles = () => [...document.querySelectorAll('.cmd-group-title')].map((node) => node.textContent);
  // "ağ" Gantt sayfasının açıklamasında ("bağımlılıklar") da geçer.
  type('ağ');
  assert.deepEqual(titles(), ['Görevler', 'Sayfalar']);
  assert.deepEqual(rows().slice(0, 2).map((row) => row.querySelector('.cmd-label').textContent), ['Ağ yapılandırması', 'Saha gezisi']);
  assert.ok(rows().some((row) => /Gantt/.test(row.textContent)), 'açıklaması eşleşen sayfa listede kalır');
  submit();
  assert.deepEqual(calls.open, ['g2']);
  type('gantt');
  assert.deepEqual(titles(), ['Sayfalar']);
});

test('aranan bölüm adın içinde metin olarak kalır; Türkçe büyük harfle de eşleşir', (t) => {
  const { type, rows } = mountPalette(t, { tasks: [gorev('g1', 'İstanbul <b>ılık</b> ofis'), gorev('g2', 'IŞIK')] });
  type('istanbul <b>');
  assert.equal(rows()[0].querySelector('mark').textContent, 'İstanbul <b>');
  assert.equal(rows()[0].querySelector('b'), null);
  type('ışık');
  assert.equal(rows()[0].querySelector('mark').textContent, 'IŞIK');
});

test('hesap sayfaları ana gezinmede değil hesap menüsündedir; yetki kuralı değişmez', () => {
  const items = (access) => accountNavigationItems(navigationAccess(access)).map((item) => item.id);
  assert.deepEqual(items(), ['ayarlar', 'yardim']);
  assert.deepEqual(items({ isSystemAdmin: true }), ['ayarlar', 'yardim', 'sistem']);
  const listed = navigationGroups(navigationAccess({ isSystemAdmin: true })).flatMap((group) => group.items.map((item) => item.id));
  for (const id of ['ayarlar', 'yardim', 'sistem']) assert.equal(listed.includes(id), false, id);
});

test('hesap menüsü sayfaları açar, temayı değiştirir ve oturumu kapatır; sabitleme düğmesi yanında kalır', (t) => {
  const calls = [];
  const view = mountDom(SidebarUserPanel, {
    theme: 'light',
    onToggleTheme: () => calls.push('tema'),
    pages: accountNavigationItems(navigationAccess()),
    onNavigate: (id) => calls.push(id),
    onMenuChange: (open) => calls.push(open ? 'açık' : 'kapalı'),
    sidebarPinned: true,
    onToggleSidebarPin: () => calls.push('sabitle'),
    signOutState: { canSignOut: true, signOut: () => calls.push('çıkış'), signingOut: false, signOutError: 'Oturum kapatılamadı.' }
  }, { currentUser: { name: 'Kerem Aydın', department: 'Teknoloji', employeeNo: '920002' } });
  t.after(() => view.unmount());
  const chip = () => view.host.querySelector('.user-chip');
  const choose = (label) => {
    click(chip());
    assert.equal(chip().getAttribute('aria-expanded'), 'true');
    const item = [...document.querySelectorAll('[role="menuitem"]')].find((node) => node.textContent.trim() === label);
    assert.ok(item, label);
    click(item);
    assert.equal(chip().getAttribute('aria-expanded'), 'false', 'seçimden sonra menü kapanır');
  };
  assert.equal(chip().getAttribute('aria-label'), 'Kerem Aydın Teknoloji, hesap menüsü');
  for (const label of ['Ayarlar', 'Kullanım Rehberi', 'Koyu temaya geç', 'Oturumu kapat']) choose(label);
  assert.deepEqual(calls.filter((call) => !['açık', 'kapalı'].includes(call)), ['ayarlar', 'yardim', 'tema', 'çıkış']);
  assert.equal(calls.filter((call) => call === 'açık').length, 4);
  for (const shiftKey of [false, true]) {
    click(chip());
    const event = key('Tab', document.querySelector('[role="menuitem"]'), { shiftKey });
    assert.equal(event.defaultPrevented, false, 'tarayıcının doğal sekme sırası korunur');
    assert.equal(chip().getAttribute('aria-expanded'), 'false');
    assert.equal(document.activeElement, chip());
  }
  click(button('Kenar çubuğu sabitlemesini kaldır', view.host));
  assert.equal(calls.at(-1), 'sabitle');
  assert.equal(view.host.querySelector('[role="alert"]').textContent, 'Oturum kapatılamadı.');
});

test('hesap sayfası açıkken avatar ve menüdeki öğe seçili görünür', (t) => {
  const panel = (activePage) => {
    const view = mountDom(SidebarUserPanel, {
      theme: 'light', pages: accountNavigationItems(navigationAccess()), activePage, onNavigate() {},
      signOutState: { canSignOut: false }
    }, { currentUser: { name: 'Kerem Aydın' } });
    t.after(() => view.unmount());
    const chip = view.host.querySelector('.user-chip');
    click(chip);
    const current = [...document.querySelectorAll('[role="menuitem"][aria-current="page"]')].map((node) => node.textContent.trim());
    click(chip);
    return [chip.classList.contains('is-current'), current];
  };
  assert.deepEqual(panel('ayarlar'), [true, ['Ayarlar']]);
  assert.deepEqual(panel('ozet'), [false, []]);
  assert.deepEqual(panel(null), [false, []]);
});

test('işaret çalışınca noktalara iner; iş bitince süren adımı tamamlayıp taşa döner', (t) => {
  let running = [{}];
  const view = mountDom(AssistantMark, { size: 20 }, {});
  t.after(() => view.unmount());
  const svg = view.host.querySelector('svg');
  svg.getAnimations = () => running;
  const step = (selector = '.is-node') => act(() => {
    const event = new window.Event('animationiteration', { bubbles: true });
    event.animationName = 'assistant-mark-gather';
    svg.querySelector(selector).dispatchEvent(event);
  });
  assert.equal(svg.dataset.state, 'idle');
  assert.equal(svg.querySelectorAll('path').length, 7);
  assert.equal(svg.querySelectorAll('circle').length, 0, 'duran işaret nokta çizmez');
  view.render({ size: 20, working: true });
  assert.equal(svg.dataset.state, 'working');
  assert.equal(svg.querySelectorAll('circle').length, 7);
  step();
  step('.assistant-mark-facet:not(.is-node)');
  view.render({ size: 20, working: false });
  assert.equal(svg.dataset.state, 'working', 'süren adım tamamlanır');
  step();
  act(() => {
    const event = new window.Event('animationcancel', { bubbles: true });
    event.animationName = 'assistant-mark-gather';
    svg.querySelector('.is-node').dispatchEvent(event);
  });
  assert.equal(svg.dataset.state, 'done');
  assert.equal(svg.querySelector('.assistant-mark-stone').style.getPropertyValue('--turn'), '2', 'taş, noktaların kaldığı yönde açılır');

  act(() => {
    const event = new window.Event('animationend', { bubbles: true });
    event.animationName = 'assistant-mark-grow';
    svg.querySelectorAll('path')[6].dispatchEvent(event);
  });
  assert.equal(svg.dataset.state, 'idle');
  assert.equal(svg.querySelectorAll('circle').length, 0);

  // Hareket kapalıyken beklenecek adım yoktur; taşa hemen dönülür.
  running = [];
  view.render({ size: 20, working: true });
  view.render({ size: 20, working: false });
  assert.equal(svg.dataset.state, 'idle');
});

test('tam başlık elli kısmi eşleşmenin önündedir', (t) => {
  const tasks = Array.from({ length: 50 }, (_, i) => gorev(String(i), 'API geçişi ' + i));
  const { type, submit, calls } = mountPalette(t, { tasks: [...tasks, gorev('tam', 'API')] });
  type('api');
  submit();
  assert.deepEqual(calls.open, ['tam']);
});

test('Türkçe tam eşleşme genel eşleşmenin ve kısmi komutun önüne geçer, dizin yeniden kullanılır', (t) => {
  let okuma = 0;
  const tasks = [gorev('a', 'I'), gorev('b', 'İ'), gorev('c', 'Tema'), gorev('d', 'API'), gorev('e', 'Ağ'),
    ...Array.from({ length: 10000 }, (_, i) => ({ id: i, get task() { okuma++; return 'Kayıt'; } }))];
  const { type, submit, calls, selected } = mountPalette(t, { tasks });
  assert.equal(okuma, 0);
  for (const name of ['i', '', 'I\u0307', 'Tema', 'api']) {
    type(name);
    if (name) submit();
  }
  assert.equal(selected().querySelector('mark').textContent, 'API');
  assert.deepEqual(calls.open, ['b', 'b', 'c', 'd']);
  assert.equal(okuma, 10000);
});

test('Türkçe sözcük ile İngilizce kısaltma birlikte aranır ve Enter tam adı açar', t => {
  const { type, submit, calls, selected } = mountPalette(t, { tasks: [
    ...Array.from({ length: 50 }, (_, i) => gorev(String(i), `Eski ik api dosyası ${i}`)),
    { ...gorev('tam', 'İK API'), keyword: 'ik api' }] });
  type('ik api');
  assert.equal(selected().querySelector('mark').textContent, 'İK API');
  submit();
  assert.deepEqual(calls.open, ['tam']);
});

test('Kısa çizgili ve yalın kısaltmalar özgün yazılarıyla vurgulanır', t => {
  const { type, selected } = mountPalette(t, { tasks: [gorev('g1', 'İK-API'), gorev('g2', 'API')] });
  for (const [sorgu, metin] of [['ik-api', 'İK-API'], ['api', 'API']]) {
    type(sorgu);
    assert.equal(selected().querySelector('mark').textContent, metin);
  }
});

for (const ok of [true, false]) test(`Eski görevleri fareyle çağırınca yazma odağı korunur (başarı ${ok})`, async t => {
  const { input, rows, type, calls } = mountPalette(t, { oldTasks: { count: 2, load: async () => ({ ok }) } });
  type('eskiler');
  assert.equal(document.querySelector('.cmd-empty'), null);
  assert.equal(input().closest('form').querySelector('[role="status"]').textContent, '1 sonuç');
  const eski = rows().find(row => row.textContent.includes('Bir yıldan eski'));
  await act(async () => { input().blur(); eski.click(); });
  assert.equal(document.activeElement, input());
  type('arama sürüyor');
  assert.equal(input().value, 'arama sürüyor');
  assert.deepEqual(calls.ask, []);
});

test('Tam ad eşleşmesi karma harf dönüşümünün önünde kalır', t => {
  const { type, submit, calls, rows } = mountPalette(t, { tasks: [gorev('a', 'Dış çap ISO'), gorev('b', 'Diş çap ISO')] });
  type('diş çap iso');
  assert.deepEqual(rows().slice(0, 2).map(row => row.querySelector('.cmd-label').textContent), ['Diş çap ISO', 'Dış çap ISO']);
  submit();
  assert.deepEqual(calls.open, ['b']);
});

test('komut paletindeki tam ekran seçimi etiket değişince başka bir komuta kaymaz', () => {
  const props = screenActive => ({ screenActive, onToggleScreen() {}, onClose() {}, tasks: [] });
  const view = mountDom(CommandPalette, props(false), { currentUser: null });
  try {
    const input = document.querySelector('.cmd-input');
    const selected = () => document.querySelector('.cmd-results [aria-selected="true"]')?.textContent;
    for (let i = 0; i < 40 && !selected()?.includes('Tam ekran'); i++) key('ArrowDown', input);
    assert.match(selected(), /Tam ekran/);
    view.render(props(true));
    assert.match(selected(), /Tam ekrandan çık/);
  } finally { view.unmount(); }
});
