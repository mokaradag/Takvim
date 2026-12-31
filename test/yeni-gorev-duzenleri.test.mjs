import assert from 'node:assert/strict';
import { act } from 'react';
import test from 'node:test';

import { COMPOSER_LAYOUTS, DETAILED_COLUMNS, SHORT_FIELDS, resolveComposerLayout } from '../src/features/task-detail/composerLayout.js';
import { stripFrame, stripFreeDays, tickHidden } from '../src/features/task-detail/taskDateStrip.js';
import { DEFAULT_CALENDAR, isWorkingDay } from '../src/scheduling/calendars/index.js';
import { addDays, diffDays } from '../src/scheduling/dates/index.js';
import { continueNoteList, toggleNoteList } from '../src/features/task-detail/noteList.js';
import { planGroupSummaries } from '../src/features/task-detail/planDetailsSummary.js';
import { TWEAK_DEFAULTS, mergeTweakPreferences } from '../src/lib/tweaks-defaults.js';
import { button, click, enter, key, mountDom } from './helpers/clientDomHarness.mjs';

const { rangeRatio } = await import('../src/components/RangeInput.jsx');
const { TaskDetailOverlay } = await import('../src/features/task-detail/TaskDetailOverlay.jsx');
const { TaskDateStrip } = await import('../src/features/task-detail/TaskDateStrip.jsx');
const { SettingsView } = await import('../src/features/settings/SettingsView.jsx');

const people = ['100', '200', '300', '400', '500', '600'].map((id, index) => ({ id, employeeNo: id, name: `Kişi ${index + 1}` }));
const wbs = [
  { id: 'kok', projectId: 'p1', parentId: null, code: '1', name: 'Kök' },
  { id: 'paket', projectId: 'p1', parentId: 'kok', code: '1.1', name: 'Saha entegrasyon ve sistem doğrulama testlerinin hazırlanması, yürütülmesi ve raporlanması' }
];
const draft = {
  id: 'yeni', task: 'Rapor', projectId: 'p1', wbsId: 'kok', assigneeIds: ['100'], sorumlu: ['Kişi 1'], keyword: '',
  status: 'todo', priority: 'medium', deps: [], plannedStart: '2026-12-22', plannedFinish: '2026-12-24', targetFinish: '2026-12-24'
};

function openWindow(t, { layout, task = draft, tasks = [], access = {}, actions = {}, detailed = true } = {}) {
  const saved = [];
  const state = {
    selectedTask: task, taskCreationDraft: { task }, tasks, projects: [{ id: 'p1', code: 'P-1', name: 'Test Projesi', accessLevel: 'FULL', tags: [], ...access }], people, wbs,
    calendars: [], baselines: [], taskBaselineSnapshots: [], scheduleRequests: [], assignableProjects: [], assignmentScopeSicils: [], currentUser: people[0], canCreateProjects: true,
    actions: {
      updateTaskDraft: (_id, patch) => {
        state.selectedTask = { ...state.selectedTask, ...patch };
        state.taskCreationDraft = { task: state.selectedTask };
        view.render();
        return { ok: true };
      },
      saveTaskDraft: async (input) => { saved.push(input); return { ok: true, value: input }; },
      closeTask: async () => ({ ok: true }),
      ...actions
    }
  };
  const view = mountDom(TaskDetailOverlay, { planDetailsOpen: detailed, composerLayout: layout }, state);
  t.after(() => view.unmount());
  return { view, state, saved, field: (label) => view.host.querySelector(`[aria-label="${label}"]`) };
}

const group = (view, title) => [...view.host.querySelectorAll('.composer-group > h3 > button')].find((node) => node.querySelector('b').textContent === title);

test('her düzen aynı alanları birer kez yerleştirir; geçersiz tercih geniş pencereye döner', () => {
  const placed = Object.fromEntries(Object.entries(DETAILED_COLUMNS).map(([id, columns]) => [
    id, columns.flatMap((column) => [...(column.fields ?? []), ...(column.groups ?? []).flatMap((item) => item.fields)])
  ]));
  assert.deepEqual(Object.keys(placed), COMPOSER_LAYOUTS.map(({ id }) => id));
  for (const [id, fields] of Object.entries(placed)) {
    assert.equal(new Set(fields).size, fields.length, `${id} bir alanı iki kez yazmamalı`);
    assert.deepEqual([...fields].sort(), [...placed.genis].sort(), id);
  }
  for (const field of SHORT_FIELDS.filter((item) => item !== 'planSummary')) assert.ok(placed.genis.includes(field), field);
  assert.equal(TWEAK_DEFAULTS.composerLayout, 'genis');
  for (const value of [undefined, null, 'yok', 3, '__proto__']) assert.equal(resolveComposerLayout(value), 'genis');
  assert.equal(mergeTweakPreferences(TWEAK_DEFAULTS, { composerLayout: 'akilli' }).composerLayout, 'akilli');
});

test('geniş pencerede özellikler solda, not ve plan sağdadır; odak yine başlıkla başlar', (t) => {
  const { view, field } = openWindow(t);
  const [props, work] = view.host.querySelectorAll('.composer-column');
  for (const label of ['Proje', 'Sorumlu ekle', 'Termin', 'Görev önceliği', 'Görev durumu', 'Etiket', 'İş dağılım ağacı (WBS)', 'İlerleme', 'Kilometre taşı']) {
    assert.ok(props.contains(field(label)), label);
  }
  assert.ok(work.contains(view.host.querySelector('#yeni-gorev-not')));
  for (const label of ['Planlanan başlangıç', 'Gerçekleşen bitiş', 'Tekrar sıklığı', 'İlişki yönü']) assert.ok(work.contains(field(label)), label);
  assert.equal(document.activeElement, field('Görev başlığı'));
  assert.equal(view.host.querySelectorAll('#yeni-gorev-not').length, 1);
});

test('görev penceresi proje oluşturma düğmesi taşımaz', (t) => {
  for (const detailed of [true, false]) {
    const { view } = openWindow(t, { detailed });
    assert.doesNotMatch(view.host.textContent, /Yeni proje/);
    view.unmount();
  }
});

test('açılır bölümlü düzen kapalı bölümün özetini yazar, tek bölümü açık tutar ve değeri korur', async (t) => {
  const { view, field, saved, state } = openWindow(t, { layout: 'akilli', task: { ...draft, wbsId: 'paket', deps: [{ predecessorId: 'x', type: 'FS', lagDays: 0 }] } });
  assert.equal(group(view, 'Tarihler').getAttribute('aria-expanded'), 'true');
  assert.match(group(view, 'İş paketi').textContent, /1\.1 Saha entegrasyon/);
  assert.match(group(view, 'İlişkiler').textContent, /1 öncül/);
  click(group(view, 'Durum ve ilerleme'));
  assert.equal(group(view, 'Tarihler').getAttribute('aria-expanded'), 'false');
  enter(field('İlerleme'), '40');
  assert.match(group(view, 'Durum ve ilerleme').textContent, /Yapılacak, %40/);
  click(group(view, 'Durum ve ilerleme'));
  assert.equal(field('İlerleme'), null);
  await act(async () => { click(button('Oluştur', view.host)); });
  assert.deepEqual([saved[0].progress, saved[0].wbsId, saved[0].plannedFinish], [40, 'paket', '2026-12-24']);
  assert.equal(state.selectedTask.progress, 40);
});

test('yarım yazılmış tarih bölüm kapatılarak gizlenemez', (t) => {
  const { view, field } = openWindow(t, { layout: 'akilli' });
  enter(field('Planlanan bitiş'), '31/02/2026');
  click(group(view, 'Tekrar'));
  assert.equal(group(view, 'Tarihler').getAttribute('aria-expanded'), 'true');
  assert.equal(document.activeElement, field('Planlanan bitiş'));
});

test('yetkinin sunmadığı bölüm açılır düzende de görünmez', (t) => {
  const own = { id: 'kendi', projectId: 'p1', assigneeIds: ['100'], isCurrentUserAssignee: true };
  const { view } = openWindow(t, { layout: 'akilli', access: { accessLevel: 'PARTIAL' }, tasks: [own] });
  assert.ok(group(view, 'Tarihler'));
  assert.equal(group(view, 'İlişkiler'), undefined);
});

test('silinmiş iş paketi uyarısından dönen kullanıcı açılır düzende iş paketi seçimine gider', async (t) => {
  const { view, field, saved } = openWindow(t, { layout: 'akilli', task: { ...draft, wbsId: 'silinmis' } });
  await act(async () => { click(button('Oluştur', view.host)); });
  assert.equal(saved.length, 0);
  click(button('İDA Seç'));
  assert.equal(group(view, 'İş paketi').getAttribute('aria-expanded'), 'true');
  assert.equal(document.activeElement, field('İş dağılım ağacı (WBS)'));
});

test('uzun iş paketi adı seçimde ve listede kesilmeden satıra bölünür', (t) => {
  const { field } = openWindow(t, { task: { ...draft, wbsId: 'paket' } });
  const trigger = field('İş dağılım ağacı (WBS)');
  assert.match(trigger.textContent, /yürütülmesi ve raporlanması/);
  assert.ok(trigger.closest('.searchable-select.is-wrapping'));
  trigger.getBoundingClientRect = () => new window.DOMRect(120, 80, 340, 60);
  click(trigger);
  assert.ok(document.querySelector('.searchable-select-panel.is-wrapping'));
});

test('ilerleme kaydırıcısı yüzdesini yazar, rengi değeri izler ve aralık dışı değer çizimi taşırmaz', (t) => {
  const { view, field } = openWindow(t);
  const ratio = (node) => Number(node.style.getPropertyValue('--range-ratio'));
  const wrapper = field('İlerleme').closest('.progress-input');
  assert.deepEqual([ratio(field('İlerleme')), ratio(wrapper), wrapper.textContent], [0, 0, '%0']);
  enter(field('İlerleme'), '65');
  assert.deepEqual([ratio(field('İlerleme')), ratio(wrapper), wrapper.textContent], [0.65, 0.65, '%65']);
  assert.equal(field('İlerleme').getAttribute('aria-valuetext'), 'Yüzde 65');
  assert.ok(field('İlerleme').classList.contains('is-toned'));
  view.unmount();
  const done = openWindow(t, { task: { ...draft, status: 'done', progress: 100 } });
  assert.deepEqual([done.field('İlerleme').disabled, ratio(done.field('İlerleme'))], [true, 1]);
  assert.deepEqual([rangeRatio(-5, 0, 100), rangeRatio(140, 0, 100), rangeRatio('yok', 0, 100), rangeRatio(1.1, 0.8, 1.4).toFixed(2)], [0, 1, 0, '0.50']);
});

test('altı sorumlulu görevde bütün kişiler kaldırılabilir biçimde durur', (t) => {
  const { view } = openWindow(t, { task: { ...draft, assigneeIds: people.map(({ id }) => id), sorumlu: people.map(({ name }) => name) } });
  assert.equal(view.host.querySelectorAll('.composer-person').length, 6);
  for (const { name } of people) assert.equal(view.host.querySelector(`[aria-label="${name} kaldır"]`).disabled, false, name);
});

test('kapalı bölüm özetleri boş ve dolu görevi doğru anlatır', () => {
  assert.deepEqual(planGroupSummaries({ status: 'todo' }), { dates: 'Plan tarihi yok', state: 'Yapılacak, %0', wbs: 'Kök düzey', recurrence: 'Yok', relations: 'Yok' });
  const full = planGroupSummaries({ status: 'in_progress', milestone: true, wbsId: 'paket', recurrence: 'FREQ=WEEKLY;COUNT=3', deps: [{}, {}] }, wbs, { successorCount: 1 });
  assert.equal(full.state, 'Devam ediyor, Kilometre taşı');
  assert.match(full.recurrence, /hafta/i);
  assert.equal(full.relations, '2 öncül, 1 ardıl');
});

/* ── Not listeleri ──────────────────────────────────────────── */

const applied = (text, edit) => text.slice(0, edit.from) + edit.insert + text.slice(edit.to);

test('liste düğmesi seçili satırları işaretler, ikinci basış işareti kaldırır', () => {
  const text = 'Başlık\nBir\n\nİki';
  const on = toggleNoteList(text, 7, text.length, 'bullet');
  assert.equal(applied(text, on), 'Başlık\n• Bir\n\n• İki');
  assert.deepEqual([on.start, on.end], [7, applied(text, on).length]);
  const listed = applied(text, on);
  assert.equal(applied(listed, toggleNoteList(listed, on.start, on.end, 'bullet')), text);
  // Maddeden numaraya geçiş işareti değiştirir, çoğaltmaz.
  assert.equal(applied(listed, toggleNoteList(listed, on.start, on.end, 'number')), 'Başlık\n1. Bir\n\n2. İki');
});

test('tek satırda imleç yazının aynı yerinde kalır; satır sonunda biten seçim sonraki satıra taşmaz', () => {
  for (const line of ['    ', '    İş']) assert.equal(toggleNoteList(line, 0, 0, 'number').start, 7);
  const years = '2025. yıl\n2026. yıl';
  assert.equal(applied(years, toggleNoteList(years, 0, years.length, 'bullet')), '• 2025. yıl\n• 2026. yıl');
  assert.equal(continueNoteList(years, years.length), null);
  const one = toggleNoteList('Bir', 1, 1, 'bullet');
  assert.deepEqual([applied('Bir', one), one.start, one.end], ['• Bir', 3, 3]);
  const back = toggleNoteList('• Bir', 1, 1, 'bullet');
  assert.deepEqual([applied('• Bir', back), back.start], ['Bir', 0]);
  const empty = toggleNoteList('', 0, 0, 'number');
  assert.deepEqual([applied('', empty), empty.start], ['1. ', 3]);
  assert.equal(applied('Bir\nİki', toggleNoteList('Bir\nİki', 0, 4, 'bullet')), '• Bir\nİki');
});

test('Enter listeyi sürdürür, sonraki numaraları ilerletir, boş maddede bitirir', () => {
  const next = (text, caret = text.length) => { const edit = continueNoteList(text, caret); return edit && [applied(text, edit), edit.start]; };
  assert.equal(next('1. A\n2. \n3. B', 8)[0], '1. A\n\n2. B');
  assert.equal(next('1.\u00a0A\n  devam\n2. B', 4)[0], '1.\u00a0A\n2. \n  devam\n3. B');
  assert.deepEqual(next('• Bir'), ['• Bir\n• ', 8]);
  assert.deepEqual(next('- Bir'), ['- Bir\n- ', 8]);
  assert.deepEqual(next('  2) Bir'), ['  2) Bir\n  3) ', 14]);
  assert.deepEqual(next('1. Bir\n2. İki\n3. Üç\nSon', 6), ['1. Bir\n2. \n3. İki\n4. Üç\nSon', 10]);
  assert.deepEqual(next('1. Birİki', 6), ['1. Bir\n2. İki', 10]);
  assert.deepEqual(next('• Bir\n• '), ['• Bir\n', 6]);
  for (const [text, caret] of [['Düz yazı', 8], ['• Bir', 0], ['2026. yıl', 9], ['28 Aralık', 9]]) assert.equal(continueNoteList(text, caret), null, text);
});

test('not alanında Enter ve düğmeler düz metin yazar; bileşim sırasında Enter karışmaz', (t) => {
  const { view, state } = openWindow(t);
  const note = view.host.querySelector('#yeni-gorev-not');
  enter(note, 'Bir');
  click(button('Madde işaretli liste', view.host));
  assert.equal(state.selectedTask.description, '• Bir');
  note.setSelectionRange(5, 5);
  assert.equal(key('Enter', note).defaultPrevented, true);
  assert.equal(state.selectedTask.description, '• Bir\n• ');
  assert.equal(note.selectionStart, 8);
  assert.equal(key('Enter', note, { isComposing: true }).defaultPrevented, false);
  assert.equal(key('Enter', note, { shiftKey: true }).defaultPrevented, false);
  key('Enter', note);
  assert.equal(state.selectedTask.description, '• Bir\n');
});

test('yerel düzenleme komutu yoksa son liste değişikliği geri alınır, sonraki yazım tarayıcıya bırakılır', (t) => {
  const { view, state } = openWindow(t);
  const note = view.host.querySelector('#yeni-gorev-not');
  enter(note, 'Metin');
  note.setSelectionRange(0, 5);
  click(button('Numaralı liste', view.host));
  assert.equal(note.value, '1. Metin');
  assert.equal(key('z', note, { ctrlKey: true }).defaultPrevented, true);
  assert.equal(state.selectedTask.description, 'Metin');
  assert.deepEqual([note.selectionStart, note.selectionEnd], [0, 5]);
  click(button('Numaralı liste', view.host));
  enter(note, 'Metin');
  assert.equal(state.selectedTask.description, note.value);
  click(button('Numaralı liste', view.host));
  enter(note, '1. Metin değişti');
  assert.equal(key('z', note, { ctrlKey: true }).defaultPrevented, false);
});

test('sade ve ayrıntılı görünüm arasında not alanı ile son düzenleme korunur', (t) => {
  const { view, state } = openWindow(t, { detailed: false });
  const note = view.host.querySelector('#yeni-gorev-not');
  enter(note, 'Metin');
  click(button('Numaralı liste', view.host));
  view.render({ planDetailsOpen: true });
  assert.equal(view.host.querySelector('#yeni-gorev-not'), note);
  assert.equal(key('z', note, { ctrlKey: true }).defaultPrevented, true);
  assert.equal(state.selectedTask.description, 'Metin');
});

test('not alanının ortasına yazmak imleci sona atmaz', (t) => {
  const { view, state } = openWindow(t, { task: { ...draft, description: 'Başlangıç sonu' } });
  const note = view.host.querySelector('#yeni-gorev-not');
  note.focus();
  note.setSelectionRange(9, 9);
  act(() => {
    note.setRangeText('ş', 9, 9, 'end');
    note.dispatchEvent(new window.Event('input', { bubbles: true }));
  });
  assert.equal(state.selectedTask.description, 'Başlangıçş sonu');
  assert.deepEqual([note.value, note.selectionStart], ['Başlangıçş sonu', 10]);
});

/* ── Tarih şeridi ───────────────────────────────────────────── */

test('şerit çalışılmayan günleri birleşik parçalarla verir; uzun sürede çizmez', () => {
  const frame = stripFrame(['2026-12-21', '2026-12-24']);
  const free = stripFreeDays(frame, DEFAULT_CALENDAR);
  assert.ok(free.length >= 3);
  for (const part of free) for (let offset = part.offset; offset < part.offset + part.days; offset += 1) {
    assert.equal(isWorkingDay(addDays(frame.start, offset), DEFAULT_CALENDAR), false);
  }
  assert.equal(free.reduce((sum, part) => sum + part.days, 0),
    Array.from({ length: frame.days }, (_, offset) => offset).filter((offset) => !isWorkingDay(addDays(frame.start, offset), DEFAULT_CALENDAR)).length);
  assert.deepEqual(stripFreeDays(stripFrame(['2026-01-01', '2026-12-24']), DEFAULT_CALENDAR), []);
  assert.deepEqual(stripFreeDays(null), []);
});

test('bugün ve termin aynı güne gelince ikisi de kendi yerinde okunur; bugüne değen tarih yazılmaz', (t) => {
  const frame = stripFrame(['2026-12-21', '2026-12-28']);
  assert.equal(tickHidden(frame, { offset: diffDays('2026-12-21', frame.start) }, '2026-12-21'), true);
  assert.equal(tickHidden(frame, { offset: diffDays('2026-12-28', frame.start) }, '2026-12-21'), false);
  const view = mountDom(TaskDateStrip, { task: { ...draft, plannedStart: '2026-12-21', plannedFinish: '2026-12-21', targetFinish: '2026-12-21' }, referenceDay: '2026-12-21' });
  t.after(() => view.unmount());
  assert.deepEqual([...view.host.querySelectorAll('.date-strip-mark')].map((node) => [node.textContent, node.classList.contains('is-today')]), [['Bugün', true], ['Termin', false]]);
  assert.doesNotMatch(view.host.querySelector('.date-strip-scale').textContent, /21 Ara/);
});

test('boyut gözlemcisi olmadan tarih yazıları pencereyle yeniden ölçülür', (t) => {
  const view = mountDom(TaskDateStrip, { task: { ...draft, plannedStart: '2026-12-21', plannedFinish: '2027-02-20' }, referenceDay: '2026-12-21' });
  t.after(view.unmount);
  const strip = view.host.querySelector('.date-strip');
  const label = strip.querySelector('.date-strip-scale > span');
  label.getBoundingClientRect = () => ({ left: 160, right: 200 });
  for (const width of [180, 540, 180]) {
    strip.getBoundingClientRect = () => ({ left: 0, right: width });
    window.dispatchEvent(new window.Event('resize'));
    assert.equal(label.firstElementChild.style.visibility, width < 200 ? 'hidden' : '');
  }
});

test('sürüklerken yeni tarihler çubuğun üstünde yazar, bırakınca kalkar', (t) => {
  const patches = [];
  const view = mountDom(TaskDateStrip, { task: { ...draft, plannedStart: '2026-12-21', plannedFinish: '2026-12-23' }, referenceDay: '2026-12-21', onChange: (patch) => patches.push(patch) });
  t.after(() => view.unmount());
  view.host.querySelector('.date-strip').getBoundingClientRect = () => ({ width: 210 });
  const bar = view.host.querySelector('button.date-strip-bar');
  bar.setPointerCapture = () => {};
  const send = (type, clientX) => act(() => bar.dispatchEvent(Object.assign(new window.MouseEvent(type, { bubbles: true, clientX }), { pointerId: 1 })));
  assert.equal(view.host.querySelector('.date-strip-live'), null);
  send('pointerdown', 20);
  send('pointermove', 60);
  assert.match(view.host.querySelector('.date-strip-live').textContent, /2026/);
  send('pointerup', 60);
  assert.equal(view.host.querySelector('.date-strip-live'), null);
  assert.equal(patches.length, 1);
});

test('sürüklerken Esc yalnız sürüklemeyi bırakır', (t) => {
  const patches = [];
  const reached = [];
  const view = mountDom(TaskDateStrip, { task: { ...draft, plannedStart: '2026-12-21', plannedFinish: '2026-12-23' }, referenceDay: '2026-12-21', onChange: (patch) => patches.push(patch) });
  const listen = (event) => reached.push(event.key);
  document.addEventListener('keydown', listen);
  t.after(() => { document.removeEventListener('keydown', listen); view.unmount(); });
  view.host.querySelector('.date-strip').getBoundingClientRect = () => ({ width: 210 });
  const bar = view.host.querySelector('button.date-strip-bar');
  bar.setPointerCapture = () => {};
  act(() => { bar.dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true, cancelable: true, clientX: 0 })); });
  act(() => { bar.dispatchEvent(new window.MouseEvent('pointermove', { bubbles: true, clientX: 40 })); });
  assert.ok(view.host.querySelector('.date-strip-live'));
  assert.equal(key('Escape', bar).defaultPrevented, true);
  assert.equal(view.host.querySelector('.date-strip-live'), null);
  act(() => { bar.dispatchEvent(new window.MouseEvent('pointerup', { bubbles: true, clientX: 40 })); });
  assert.deepEqual([patches, reached], [[], []]);
  key('Escape', bar, { repeat: true });
  assert.deepEqual(reached, [], 'Basılı tutulan Esc pencereye geçmez.');
  key('Escape', bar);
  assert.deepEqual(reached, ['Escape'], 'sürükleme yokken Esc pencereye ulaşır');
});

test('Ayarlar yeni görev düzenini küçük çizimlerle sunar ve tercihi yazar', (t) => {
  const written = [];
  const view = mountDom(SettingsView, { t: TWEAK_DEFAULTS, setTweak: (name, value) => written.push([name, value]), access: {}, initialSection: 'gorev' }, { actions: {} });
  t.after(() => view.unmount());
  const choice = document.querySelector('[aria-labelledby="layout-composerLayout"]');
  assert.deepEqual([...choice.querySelectorAll('button')].map((node) => [node.textContent, node.getAttribute('aria-pressed'), node.querySelectorAll('rect').length > 5]),
    [['Geniş pencere', 'true', true], ['İki bölüm', 'false', true], ['Açılır bölümler', 'false', true]]);
  click(button('Açılır bölümler', choice));
  assert.deepEqual(written, [['composerLayout', 'akilli']]);
});

test('yılla başlayan satır numaralı madde sayılmaz, yıl silinmez', () => {
  const cevir = (metin, tur, son = metin.length) => applied(metin, toggleNoteList(metin, 0, son, tur));
  assert.equal(cevir('2026. yıl hedefleri', 'bullet'), '• 2026. yıl hedefleri');
  assert.equal(cevir('2026. yıl hedefleri', 'number'), '1. 2026. yıl hedefleri');
  assert.equal(cevir('Hedef\n2026. yıl', 'bullet'), '• Hedef\n• 2026. yıl');
  const uzun = Array.from({ length: 4000 }, (_, i) => (i + 1) + '. Madde').join('\n');
  assert.equal(cevir(uzun, 'bullet'), Array(4000).fill('• Madde').join('\n'));
  const parca = toggleNoteList(uzun, uzun.indexOf('2000. Madde'), uzun.length, 'number');
  assert.equal(parca.insert, Array(2001).fill('Madde').join('\n'));
  assert.equal(cevir('999. A\n1000. B', 'number'), 'A\nB');
  assert.equal(cevir('15. madde', 'bullet'), '• madde');
});

test('boş ilk satır, sıfır, bininci madde ve alt listeler düz metinde korunur', () => {
  const ilk = toggleNoteList('\nMetin', 0, 0, 'number');
  assert.deepEqual([ilk.from, ilk.to], [0, 0]);
  assert.equal(applied('\nMetin', ilk), '1. \nMetin');
  const devam = (s, i = s.length) => applied(s, continueNoteList(s, i));
  assert.equal(devam('000. A'), '000. A\n1. ');
  assert.equal(devam('1. A\n\n2. B', 4), '1. A\n2. \n\n3. B');
  assert.equal(devam('999. A\n \n1000. B'), '999. A\n \n1000. B\n1001. ');
  assert.equal(devam('1. A\n2. \n\n3. C', 8), '1. A\n\n\n2. C');
  assert.equal(devam(devam('999. A') + 'B'), '999. A\n1000. B\n1001. ');
  assert.equal(devam('1. A\n  1. B\n2. C', 4), '1. A\n2. \n  1. B\n3. C');
  for (const alt of ['  1. Alt', '  • Alt\n    2. İç']) {
    const liste = '999. Üst\n' + alt + '\n1000. Son';
    assert.equal(devam(liste), liste + '\n1001. ');
  }
  const yil = '  2025. Alt\n2026. Yıl';
  assert.equal(continueNoteList(yil, yil.length), null);
  assert.match(planGroupSummaries({ wbsId: 'eski' }).wbs, /erişilemiyor/);
  assert.match(planGroupSummaries({ recurrence: 'FREQ=DAILY;COUNT=5' }, [], { generateSeries: true }).recurrence, /hazırlanmış/);
});

test('boş maddeyi kapatırken sonraki satırların ayraçları değişmez', () => {
  const metin = '1. A\n2.\tB\n3.\u00a0C';
  const ek = continueNoteList(metin, 4);
  assert.equal(ek.insert, '\n2. \n3.\tB\n4.\u00a0C');
  for (const bas of ['1. ', '• ']) {
    const satir = bas + 'Bir ';
    const ilk = continueNoteList(satir, satir.length - 1);
    assert.equal(continueNoteList(bas + 'Bir' + ilk.insert + ' ', ilk.start).insert, '');
  }
});

test('yapıştırılan not iki liste dönüşümünde geri ve ileri alınabilir', (t) => {
  const { view, state } = openWindow(t);
  const note = view.host.querySelector('#yeni-gorev-not');
  enter(note, 'Bir\nİki');
  note.setSelectionRange(0, 7);
  click(button('Madde işaretli liste', view.host));
  click(button('Numaralı liste', view.host));
  for (const [ileri, beklenen] of [[false, '• Bir\n• İki'], [false, 'Bir\nİki'], [true, '• Bir\n• İki'], [true, '1. Bir\n2. İki']]) {
    key('z', note, { ctrlKey: true, shiftKey: ileri });
    assert.equal(state.selectedTask.description, beklenen);
    assert.equal(note.value, beklenen);
  }
});

test('not geçmişi tek metin bileşimini bir adımda geri ve ileri alır', t => {
  const { view, state } = openWindow(t);
  const note = view.host.querySelector('#yeni-gorev-not');
  enter(note, 'A');
  click(button('Madde işaretli liste', view.host));
  const basla = () => act(() => note.dispatchEvent(new window.CompositionEvent('compositionstart', { bubbles: true })));
  const bitir = () => act(() => note.dispatchEvent(new window.CompositionEvent('compositionend', { bubbles: true })));
  const gir = metin => act(() => {
    const olay = { bubbles: true, inputType: 'insertCompositionText', isComposing: true };
    note.dispatchEvent(new window.InputEvent('beforeinput', olay));
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(note, metin);
    note.dispatchEvent(new window.InputEvent('input', olay));
  });
  basla();
  for (const harf of ['k', 'ka', 'か']) gir('• A' + harf);
  bitir();
  key('z', note, { ctrlKey: true });
  assert.equal(state.selectedTask.description, '• A');
  basla();
  gir('• Ab');
  gir('• A');
  bitir();
  key('z', note, { ctrlKey: true, shiftKey: true });
  assert.equal(note.value, '• Aか', 'İptal edilen bileşim ileri geçmişini silmez');
  key('z', note, { ctrlKey: true });
  key('z', note, { ctrlKey: true });
  assert.equal(note.value, 'A');
});

for (const ileri of [false, true]) test('ilk liste öncesinde yerleşik geçmiş korunur ' + (ileri ? '• ileri' : '• geri'), t => {
  const { view } = openWindow(t);
  const note = view.host.querySelector('#yeni-gorev-not');
  const degistir = (inputType, metin) => act(() => {
    const olay = { bubbles: true, inputType };
    note.dispatchEvent(new window.InputEvent('beforeinput', olay));
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(note, metin);
    note.dispatchEvent(new window.InputEvent('input', olay));
  });
  degistir('insertFromPaste', 'A');
  degistir('insertFromPaste', 'AB');
  degistir('historyUndo', 'A');
  if (ileri) degistir('historyRedo', 'AB');
  click(button('Madde işaretli liste', view.host));
  const dizi = ileri ? ['AB', 'A', ''] : ['A', ''];
  for (const metin of dizi) {
    key('z', note, { ctrlKey: true });
    assert.equal(note.value, metin);
  }
  for (let i = 0; i < dizi.length; i += 1) key('z', note, { ctrlKey: true, shiftKey: true });
  assert.equal(note.value, '• ' + dizi[0]);
});
