import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { button, click, enter, key, mountDom } from './helpers/clientDomHarness.mjs';

globalThis.window.HTMLElement.prototype.scrollIntoView = () => {};
const { GuidePanel, HelpView } = await import('../src/features/help/HelpView.jsx');
const { PageHelp } = await import('../src/features/help/GuideParts.jsx');
const { GUIDE_GROUPS, GUIDE_TOPICS, guideTopics, searchGuide, topicOfView } = await import('../src/features/help/guideTopics.js');
const { GUIDE_LAYOUTS, resolveGuideLayout } = await import('../src/features/help/guideLayouts.js');
const { EXECUTIVE_REPORT_VIEW, PAGE_META, canOpenView, navigationAccess } = await import('../src/components/shell/navigation.js');

const user = navigationAccess({}, true);
const admin = navigationAccess({ isSystemAdmin: true }, true);
const topicsFor = (access, assistant = true) => guideTopics((id) => (id === 'bilgin' ? assistant : canOpenView(id, access)));
const actions = { can: () => true, go: () => {} };

function Sayfa({ initial = null, ...props }) {
  const [target, setTarget] = React.useState(initial);
  return React.createElement(HelpView, { topics: topicsFor(admin), layout: 'konular', actions, ...props, target, onTarget: setTarget });
}

test('her sayfanın ve Bilgin’in bir konusu vardır; konular ve bölümler tektir', () => {
  for (const view of [...Object.keys(PAGE_META).filter((id) => id !== 'yardim'), 'bilgin']) assert.ok(topicOfView(view), view);
  const ids = GUIDE_TOPICS.map(({ id }) => id);
  assert.equal(new Set(ids).size, ids.length);
  const questions = GUIDE_TOPICS.flatMap(({ parts }) => parts.map(({ question }) => question));
  assert.equal(new Set(questions).size, questions.length);
  for (const topic of GUIDE_TOPICS) {
    assert.ok(GUIDE_GROUPS.some(({ id }) => id === topic.group), topic.id);
    for (const { go } of topic.parts) if (go?.view) assert.ok(PAGE_META[go.view], `${topic.id}: ${go.view}`);
  }
});

test('açılamayan sayfanın konusu rehberde görünmez', () => {
  const ids = (list) => list.map(({ id }) => id);
  for (const id of ['sistem', EXECUTIVE_REPORT_VIEW]) {
    assert.ok(!ids(topicsFor(user)).includes(id), id);
    assert.ok(ids(topicsFor(admin)).includes(id), id);
  }
  assert.deepEqual(ids(topicsFor(user, false)).filter((id) => ['bilgin', 'kaynaklar'].includes(id)), []);
});

test('arama Türkçe harfleri ve birden çok sözcüğü eşler, yalnızca eşleşen bölümü getirir', () => {
  for (const [sorgu, karsilik] of [["Bilgin'e", 'Bilgin’e'], ['Ctrl+K', 'Ctrl K']]) {
    const beklenen = searchGuide(topicsFor(user), karsilik);
    assert.ok(beklenen.length);
    assert.deepEqual(searchGuide(topicsFor(user), sorgu), beklenen);
  }
  const found = searchGuide(topicsFor(user), 'SÜTUN taşı');
  assert.deepEqual(searchGuide(topicsFor(user), 'SÜTUN taşı'.normalize('NFD')), found);
  assert.ok(searchGuide(topicsFor(user), 'insert alt').some(({ parts }) => parts.some(part => part.title === 'Ağacı düzenleme')));
  assert.ok(searchGuide(topicsFor(user), 'RISK').some(({ topic }) => topic.title === 'Raporlar'));
  assert.deepEqual(found.map(({ topic, parts }) => [topic.id, parts.map(({ title }) => title)]).filter(([id]) => id === 'veri'),
    [['veri', ['Sütunları gizleme ve taşıma']]]);
  assert.deepEqual(searchGuide(topicsFor(user), 'olmayanbirsözcük'), []);
  assert.deepEqual(searchGuide(topicsFor(user), 'SÜTUN taşı'.normalize('NFD')), found);
});

test('yalnızca girişte eşleşen konu soru listesinde bölümleriyle görünür', () => {
  const topic = { ...GUIDE_TOPICS[0], intro: 'Özgün giriş' };
  assert.deepEqual(searchGuide([topic], 'Özgün'), [{ topic, parts: topic.parts }]);
});

test('konu seçilince yazı değişir, bölüm sonucu odağı o bölüme taşır', () => {
  const view = mountDom(Sayfa, {});
  try {
    assert.equal(view.host.querySelector('article h2').textContent, 'İlk adımlar');
    assert.equal(view.host.querySelector('article').tabIndex, 0, 'Kayan yazıya klavyeyle girilebilmelidir.');
    click(button('Gantt', view.host));
    assert.equal(view.host.querySelector('article h2').textContent, 'Gantt');
    assert.equal(view.host.querySelector('[aria-current]').textContent, 'Gantt');
    enter(view.host.querySelector('[type="search"]'), 'arka arkaya');
    click(button('Arka arkaya görev girme', view.host));
    assert.equal(view.host.querySelector('article h2').textContent, 'Görev oluşturma');
    assert.equal(document.activeElement.textContent, 'Arka arkaya görev girme');
    enter(view.host.querySelector('[type="search"]'), 'zzz');
    assert.match(view.host.querySelector('.guide-empty').textContent, /konu bulunamadı/);
  } finally { view.unmount(); }
});

test('açık konu ya da bölüm yeniden seçilince yazı yine oraya gelir', () => {
  const view = mountDom(Sayfa, {});
  const scrolled = [];
  const own = globalThis.window.HTMLElement.prototype.scrollIntoView;
  globalThis.window.HTMLElement.prototype.scrollIntoView = function scrollIntoView() { scrolled.push(this.textContent); };
  try {
    click(button('Gantt', view.host));
    view.host.querySelector('.guide-article').scrollTop = 300;
    click(button('Gantt', view.host.querySelector('.guide-topics')));
    assert.equal(view.host.querySelector('.guide-article').scrollTop, 0);
    enter(view.host.querySelector('[type="search"]'), 'arka arkaya');
    const bolum = () => click(button('Arka arkaya görev girme', view.host.querySelector('.guide-topics')));
    bolum();
    scrolled.length = 0;
    bolum();
    assert.deepEqual(scrolled, ['Arka arkaya görev girme']);
  } finally { globalThis.window.HTMLElement.prototype.scrollIntoView = own; view.unmount(); }
});

test('soru listesinde notun metni ve klavye kısayolu aranabilir', () => {
  const view = mountDom(Sayfa, { layout: 'sorular' });
  try {
    const search = view.host.querySelector('[type="search"]');
    assert.match(view.host.textContent, /Tüm görev tarihleri/);
    assert.match(view.host.textContent, /Bir sayı beklenmedik görünüyorsa/);
    assert.ok(view.host.querySelector('dl kbd'));
    enter(search, 'çevrim süresi');
    assert.match(view.host.textContent, /gerçekleşen başlangıçtan/);
    enter(search, 'Alt ↑');
    assert.match(view.host.textContent, /önceki ve sonraki soruya/);
  } finally { view.unmount(); }
});

test('soru listesi bütün soruları taşır ve istenen soruyu açık getirir', () => {
  const topics = topicsFor(user);
  const part = topics.find(({ id }) => id === 'veri').parts[1];
  const view = mountDom(Sayfa, { topics, layout: 'sorular', initial: { topic: 'veri', part } });
  try {
    assert.equal(view.host.querySelectorAll('details').length, topics.flatMap(({ parts }) => parts).length);
    assert.deepEqual([...view.host.querySelectorAll('details[open] summary')].map((node) => node.textContent), [part.question]);
  } finally { view.unmount(); }
});

test('sayfanın yanındaki rehber Esc ile kapanır ve bütün konulara geçer', () => {
  const calls = [];
  const topics = topicsFor(user);
  const view = mountDom(GuidePanel, { topics, topic: topicOfView('veri'), requested: true, actions, onTarget: ({ topic }) => calls.push(topic), onAll: () => calls.push('bütün'), onClose: () => calls.push('kapat') });
  try {
    assert.equal(document.activeElement.textContent, 'Liste');
    click(button('Bütün konular', view.host));
    enter(view.host.querySelector('[type="search"]'), 'kanban');
    click(button('Kanban', view.host));
    key('Escape', view.host.querySelector('h2'));
    assert.deepEqual(calls, ['bütün', 'kanban', 'kapat']);
  } finally { view.unmount(); }
});

test('yan rehberde arama temizlenince odak arama alanında kalır', () => {
  const topic = topicOfView('veri');
  const view = mountDom(GuidePanel, { topics: topicsFor(user), topic, part: topic.parts[1], requested: true, actions });
  try {
    const field = view.host.querySelector('[type="search"]');
    assert.ok(document.activeElement.matches('h3'));
    field.focus();
    enter(field, 'kanban');
    enter(field, '');
    assert.ok(view.host.querySelector('article'));
    assert.equal(document.activeElement, field);
  } finally { view.unmount(); }
});

test('dışarıdan gelen bölüm isteği açık konu listesinin arkasında kalmaz', () => {
  const topics = topicsFor(user);
  const part = topics.find(topic => topic.id === 'veri').parts[1];
  const props = { layout: 'konular', topics, actions };
  const view = mountDom(HelpView, props);
  try {
    const search = view.host.querySelector('[type="search"]');
    enter(search, 'başka');
    assert.ok(view.host.querySelector('.guide-index[data-open]'));
    view.render({ ...props, target: { topic: 'veri', part, revision: 1 } });
    assert.equal(view.host.querySelector('.guide-index[data-open]'), null);
    assert.equal(document.activeElement.textContent, part.title);
    assert.equal(search.value, 'başka');
  } finally { view.unmount(); }
});

test('aynı soruya yeni bir istek gelince önceki arama soruyu gizlemez', () => {
  const topics = topicsFor(user);
  const part = topics.find(topic => topic.id === 'veri').parts[1];
  const props = revision => ({ layout: 'sorular', topics, actions, target: { topic: 'veri', part, revision } });
  const view = mountDom(HelpView, props(1));
  try {
    enter(view.host.querySelector('[type="search"]'), 'eşleşmesizsorgu');
    assert.equal(view.host.querySelector('summary'), null);
    view.render(props(2));
    assert.equal(document.activeElement.textContent, part.question);
  } finally { view.unmount(); }
});

test('sayfa değişince yandaki rehber odağı çalışılan yerden almaz', () => {
  const menu = document.body.appendChild(document.createElement('button'));
  menu.focus();
  const view = mountDom(GuidePanel, { topics: topicsFor(user), topic: topicOfView('kanban'), requested: false, actions, onTarget() {}, onAll() {}, onClose() {} });
  try {
    assert.equal(view.host.querySelector('article h2').textContent, 'Kanban');
    assert.equal(document.activeElement, menu);
  } finally { view.unmount(); menu.remove(); }
});

test('sayfa başlığındaki açıklama sayfanın amacını yazar ve rehberde konusunu açar', () => {
  const opened = [];
  const topic = topicOfView('kanban');
  const view = mountDom(PageHelp, { topic, onOpen: (...args) => opened.push(args) });
  try {
    click(view.host.querySelector('.page-help'));
    const card = document.querySelector('.page-help-card');
    assert.match(card.textContent, /hangi aşamada biriktiğini/);
    click(button(topic.parts[0].title, card));
    click(view.host.querySelector('.page-help'));
    click(button('Rehberde aç', document.querySelector('.page-help-card')));
    assert.deepEqual(opened, [['kanban', topic.parts[0]], ['kanban', null]]);
  } finally { view.unmount(); }
});

test('tanınmayan rehber düzeni konu listesine döner', () => {
  assert.deepEqual(['kitap', undefined].map(resolveGuideLayout), ['konular', 'konular']);
  assert.deepEqual(GUIDE_LAYOUTS.map(({ id }) => resolveGuideLayout(id)), ['konular', 'sorular', 'yanda']);
});
