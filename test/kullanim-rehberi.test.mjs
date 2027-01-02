import assert from 'node:assert/strict';
import test from 'node:test';
import { button, click, enter, key, mountDom } from './helpers/clientDomHarness.mjs';

globalThis.window.HTMLElement.prototype.scrollIntoView = () => {};
const { default: GuidePanel } = await import('../src/features/help/GuidePanel.jsx');
const { GUIDE_GROUPS, GUIDE_TOPICS, guideTopics, searchGuide, topicOfView } = await import('../src/features/help/guideTopics.js');
const { GUIDE_LAYOUTS, resolveGuideLayout } = await import('../src/features/help/guideLayouts.js');
const { EXECUTIVE_REPORT_VIEW, PAGE_META, canOpenView, navigationAccess } = await import('../src/components/shell/navigation.js');

const user = navigationAccess({}, true);
const admin = navigationAccess({ isSystemAdmin: true }, true);
const opens = (access, assistant = true) => (id) => (id === 'bilgin' ? assistant : canOpenView(id, access));
const topicsFor = (access, assistant) => guideTopics(opens(access, assistant));
const actions = { can: () => true, go: () => {} };
const yanda = (props) => mountDom(GuidePanel, { view: 'veri', topicId: null, part: null, requested: true, canOpen: opens(user), actions, onTarget() {}, onAll() {}, onClose() {}, ...props });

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

test('yalnızca girişte eşleşen konu bölümleriyle görünür', () => {
  const topic = { ...GUIDE_TOPICS[0], intro: 'Özgün giriş' };
  assert.deepEqual(searchGuide([topic], 'Özgün'), [{ topic, parts: topic.parts }]);
});

test('sayfanın yanındaki rehber Esc ile kapanır ve Kullanım Rehberi’ne geçer', () => {
  const calls = [];
  const view = yanda({ onTarget: (target) => calls.push(target), onAll: (target) => calls.push(['bütün', target.topic]), onClose: () => calls.push('kapat') });
  try {
    assert.equal(document.activeElement.textContent, 'Liste');
    assert.equal(view.host.querySelector('article').tabIndex, 0, 'Kayan yazıya klavyeyle girilebilmelidir.');
    click(button('Turlar ve bütün konular', view.host));
    enter(view.host.querySelector('[type="search"]'), 'kanban');
    click(button('Kanban', view.host));
    key('Escape', view.host.querySelector('h2'));
    assert.deepEqual(calls, [['bütün', 'veri'], { topic: 'kanban', part: null }, 'kapat']);
  } finally { view.unmount(); }
});

test('istenen bölüm görünür yere gelir ve odağı alır', () => {
  const scrolled = [];
  const own = globalThis.window.HTMLElement.prototype.scrollIntoView;
  globalThis.window.HTMLElement.prototype.scrollIntoView = function scrollIntoView() { scrolled.push(this.textContent); };
  const part = topicOfView('veri').parts[1];
  const view = yanda({ topicId: 'veri', part });
  try {
    assert.equal(document.activeElement.textContent, part.title);
    assert.ok(scrolled.includes(part.title));
  } finally { globalThis.window.HTMLElement.prototype.scrollIntoView = own; view.unmount(); }
});

test('yan rehberde arama temizlenince odak arama alanında kalır', () => {
  const view = yanda({ topicId: 'veri', part: topicOfView('veri').parts[1] });
  try {
    const field = view.host.querySelector('[type="search"]');
    assert.ok(document.activeElement.matches('h3'));
    field.focus();
    enter(field, 'zzz');
    assert.match(view.host.querySelector('.guide-empty').textContent, /“zzz” için bir şey bulunamadı/);
    enter(field, '');
    assert.ok(view.host.querySelector('article'));
    assert.equal(document.activeElement, field);
  } finally { view.unmount(); }
});

test('sayfa değişince yandaki rehber konuyu izler, odağı çalışılan yerden almaz', () => {
  const menu = document.body.appendChild(document.createElement('button'));
  menu.focus();
  const view = yanda({ view: 'kanban', requested: false });
  try {
    assert.equal(view.host.querySelector('article h2').textContent, 'Kanban');
    assert.equal(document.activeElement, menu);
  } finally { view.unmount(); menu.remove(); }
});

test('yan rehber açılamayan sayfanın yazısını göstermez', () => {
  const view = yanda({ view: 'sistem', requested: false });
  try {
    assert.notEqual(view.host.querySelector('article h2').textContent, 'Sistem Yönetimi');
  } finally { view.unmount(); }
});

test('yazının yeri iki seçenektir; tanınmayan ya da kaldırılmış seçim kendi sayfasında açılır', () => {
  assert.deepEqual(['kitap', 'sorular', undefined].map(resolveGuideLayout), ['konular', 'konular', 'konular']);
  assert.deepEqual(GUIDE_LAYOUTS.map(({ id }) => resolveGuideLayout(id)), ['konular', 'yanda']);
});
