/**
 * Gantt'ta plan tarihi değiştirme: sürükleme yalnızca taslak üretir, kayıt
 * onayla ve tek istekle yapılır. Sınamalar gerçek bileşeni sürer.
 */
import assert from 'node:assert/strict';
import { act } from 'react';
import test from 'node:test';
import { button, click, enter, key } from './helpers/clientDomHarness.mjs';
import { taskRow } from './helpers/ganttBoardHarness.mjs';
import { TASKS, openGantt } from './helpers/ganttProjectFixture.mjs';

const { planConsequences, planDateChange } = await import('../src/features/gantt/ganttPlanChange.js');
const { successorIndex } = await import('../src/features/gantt/ganttLinks.js');

const DAY = 28;
const saves = (calls) => calls.filter(([name]) => name === 'saveTaskEdits');
const fire = (target, type, options = {}) => act(() => {
  const event = new window.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...options });
  if (options.pointerType) Object.defineProperty(event, 'pointerType', { value: options.pointerType });
  target.dispatchEvent(event);
});
const select = (name) => click(taskRow(name).querySelector('.gantt-name'));
const grip = (part) => document.querySelector(`[data-grip="${part}"]`);
/** Sürükler, bırakmaz. */
function pull(part, days, options = {}) {
  fire(grip(part), 'pointerdown', { clientX: 400, clientY: 100, ...options });
  fire(window, 'pointermove', { buttons: 1, clientX: 400 + days * DAY, clientY: 100 });
}
const drop = (days) => fire(window, 'pointerup', { clientX: 400 + days * DAY, clientY: 100 });
const editor = () => document.querySelector('.plan-editor');
const submit = () => act(async () => { editor().querySelector('form').requestSubmit(); });
const field = (label) => document.querySelector(`.plan-editor input[aria-label="${label}"]`);

test('çubuk sürüklenince yeni tarihler görünür, bırakınca onay paneli açılır; onaydan önce hiçbir şey yazılmaz', async (t) => {
  const { calls } = openGantt(t);
  assert.equal(document.querySelectorAll('[data-grip]').length, 0, 'seçilmemiş görev sürüklenemez');
  select('Kart çizimi');
  assert.equal(document.querySelectorAll('[data-grip]').length, 3);

  pull('whole', 3);
  // 6–10 Temmuz üç gün ileri: araya giren hafta sonu ve 15 Temmuz tatili süreyi (5 iş günü) kısaltmaz.
  assert.match(taskRow('Kart çizimi').textContent, /09 Tem – 16 Tem, 5 iş günü/);
  assert.ok(document.querySelector('.gantt-ghost'));
  drop(3);
  assert.equal(saves(calls).length, 0);
  assert.equal(field('Planlanan başlangıç').value, '09 Tem 2026');
  assert.equal(field('Planlanan bitiş').value, '16 Tem 2026');
  assert.match(editor().textContent, /Süre 5 iş günü, değişmez\./);
  assert.match(editor().textContent, /Termin 13 Tem olarak kalır; yeni bitiş terminden sonra\./);
  assert.match(editor().textContent, /Yeni plan tarihleriyle ilişkisi ihlal edilen ardıl: “Kart üretimi”\. Tarihleri kendiliğinden kaymaz\./);

  await submit();
  assert.equal(saves(calls).length, 1);
  const [, edits, options] = saves(calls)[0];
  // Yalnızca plan tarihleri, görevin açıldığı sürümle gider; termin ve ardıl gönderilmez.
  assert.deepEqual(edits, [{ id: 'cizim', version: 's-cizim', patch: { plannedStart: '2026-07-09', plannedFinish: '2026-07-16' } }]);
  assert.deepEqual(options, { taskId: 'cizim', external: true, intent: { tasks: [TASKS[0]] } });
  assert.equal(editor(), null);
  assert.match(document.querySelector('.action-notice').textContent, /“Kart çizimi” 09 Tem – 16 Tem olarak kaydedildi\./);
});

test('uçtan çekmek yalnızca o ucu değiştirir; uçlar birbirini aşamaz', async (t) => {
  const { calls } = openGantt(t);
  select('Kart çizimi');
  pull('finish', -2);
  drop(-2);
  await submit();
  assert.deepEqual(saves(calls)[0][1][0].patch, { plannedFinish: '2026-07-08' });

  select('Kart üretimi');
  pull('start', 30);
  drop(30);
  await submit();
  const [{ patch }] = saves(calls)[1][1];
  assert.deepEqual(patch, { plannedStart: '2026-07-17' });
});

for (const [name, cancel] of [
  ['Escape', () => key('Escape', window)],
  ['iptal edilen işaretçi', () => fire(window, 'pointercancel')],
  ['odağın kaybı', () => fire(window, 'blur')],
  ['başlangıç yerine geri bırakma', () => { fire(window, 'pointermove', { buttons: 1, clientX: 400, clientY: 100 }); drop(0); }]
]) {
  test(`sürükleme ${name} ile iptal olur: taslak silinir, panel açılmaz, kayıt gitmez`, (t) => {
    const { calls } = openGantt(t);
    select('Kart çizimi');
    pull('whole', 4);
    cancel();
    drop(4);
    assert.equal(document.querySelector('.gantt-ghost'), null);
    assert.equal(editor(), null);
    assert.equal(saves(calls).length, 0);
    assert.match(taskRow('Kart çizimi').textContent, /06 Tem – 10 Tem/);
  });
}

test('dokunma ve sağ tuş sürüklemeyi başlatmaz', (t) => {
  openGantt(t);
  select('Kart çizimi');
  for (const options of [{ pointerType: 'touch' }, { button: 2 }]) {
    pull('whole', 5, options);
    assert.equal(document.querySelector('.gantt-ghost'), null);
    drop(5);
    assert.equal(editor(), null);
  }
});

test('panelden vazgeçmek taslağı siler, görev yerinde kalır', (t) => {
  const { calls } = openGantt(t);
  select('Kart çizimi');
  pull('whole', 2);
  drop(2);
  assert.ok(document.querySelector('.gantt-ghost'), 'panel açıkken yeni yer çizelgede görünür');
  click(button('Vazgeç', editor()));
  assert.equal(document.querySelector('.gantt-ghost'), null);
  assert.equal(calls.length, 0);
});

test('başkası görevi değiştirdiyse çakışma yazılır, panel ve taslak korunur', async (t) => {
  const { calls } = openGantt(t, { answers: { saveTaskEdits: async () => ({ ok: false, error: { code: 'CONFLICT', message: 'Görev başka bir kullanıcı tarafından değiştirildi.' } }) } });
  select('Kart çizimi');
  pull('whole', 1);
  drop(1);
  await submit();
  assert.equal(saves(calls).length, 1);
  assert.match(editor().querySelector('[role="alert"]').textContent, /başka bir kullanıcı/);
  assert.equal(field('Planlanan başlangıç').value, '07 Tem 2026');
  assert.equal(document.querySelector('.action-notice'), null);
});

test('kayıt sürerken ikinci onay yeni istek üretmez ve panel kapanmaz', async (t) => {
  let finish;
  const { calls } = openGantt(t, { answers: { saveTaskEdits: () => new Promise((resolve) => { finish = resolve; }) } });
  select('Kart çizimi');
  pull('whole', 1);
  drop(1);
  await submit();
  await submit();
  key('Escape');
  assert.equal(saves(calls).length, 1);
  assert.equal(button('Kaydediliyor…', editor()).disabled, true);
  await act(async () => finish({ ok: true }));
  assert.equal(editor(), null);
});

test('geri alma önceki tarihleri güncel sürümle yazar; görev bu arada değiştiyse sunulmaz', async (t) => {
  const { calls, state, view } = openGantt(t, { answers: {
    saveTaskEdits: async () => ({ ok: true, confirmed: { tasks: [{ id: 'cizim', version: 's-yeni' }], nodes: [] } })
  } });
  const replace = (patch) => {
    const tasks = state.tasks.map((task) => (task.id === 'cizim' ? { ...task, ...patch } : task));
    state.tasks = tasks;
    state.workspace = { ...state.workspace, tasks };
    view.render();
  };
  select('Kart çizimi');
  pull('whole', 1);
  drop(1);
  await submit();
  assert.equal([...document.querySelectorAll('.action-notice button')].some((node) => node.textContent === 'Geri al'), false, 'kayıt veriye yansımadan geri alınamaz');

  replace({ plannedStart: '2026-07-07', plannedFinish: '2026-07-13', version: 's-yeni' });
  await act(async () => button('Geri al').click());
  assert.deepEqual(saves(calls)[1][1], [{ id: 'cizim', version: 's-yeni', patch: { plannedStart: '2026-07-06', plannedFinish: '2026-07-10' } }]);

  pull('whole', 1);
  drop(1);
  await submit();
  replace({ plannedStart: '2026-08-03', plannedFinish: '2026-08-07', version: 's-baskasi' });
  assert.equal([...document.querySelectorAll('.action-notice button')].some((node) => node.textContent === 'Geri al'), false);
});

test('klavyeyle: satır menüsünden panel açılır, tarih yazılır ve aynı yoldan kaydedilir', async (t) => {
  const { calls } = openGantt(t);
  const tree = document.querySelector('[role="treegrid"]');
  act(() => tree.focus());
  key('ArrowDown', tree);
  key('ArrowDown', tree);
  assert.match(tree.getAttribute('aria-activedescendant'), /cizim$/);
  key('F10', tree, { shiftKey: true });
  click(button('Tarihleri değiştir', document.querySelector('[role="menu"]')));
  assert.equal(button('Kaydet', editor()).disabled, true, 'değişiklik yokken kaydedilmez');

  enter(field('Planlanan bitiş'), '14/07/2026');
  key('Enter');
  assert.match(editor().textContent, /Süre 5 iş günü yerine 7 iş günü olur\./);
  await submit();
  assert.deepEqual(saves(calls)[0][1][0].patch, { plannedFinish: '2026-07-14' });
});

test('kilometre taşı bütün olarak taşınır ve tek tarihle değişir', async (t) => {
  const { calls } = openGantt(t, { tasks: TASKS.map((task) => (task.id === 'surucu' ? { ...task, milestone: true, plannedStart: '2026-07-15' } : task)) });
  select('Sürücü');
  assert.equal(document.querySelectorAll('[data-grip]').length, 1);
  assert.ok(document.querySelector('.gantt-point[data-grip="whole"]'));
  pull('whole', 1);
  drop(1);
  assert.ok(field('Kilometre taşının tarihi'));
  assert.equal(field('Planlanan bitiş'), null);
  await submit();
  assert.deepEqual(saves(calls)[0][1][0].patch, { plannedStart: '2026-07-16', plannedFinish: '2026-07-16' });
});

test('plan değişikliğinin sonuçları görev takvimiyle hesaplanır; hiçbir tarih kendiliğinden değişmez', () => {
  const byId = new Map(TASKS.map((task) => [task.id, task]));
  const context = { taskById: byId, successors: successorIndex(TASKS), projects: [{ id: 'p1', calendarId: 'k' }], calendars: [{ id: 'k', workingDays: [1, 2, 3, 4, 5], holidays: [{ date: '2026-07-15', name: 'Tatil' }] }] };
  const [drawing, production] = TASKS;
  assert.equal(planDateChange(drawing, { plannedStart: drawing.plannedStart, plannedFinish: drawing.plannedFinish }), null);
  const later = planConsequences(drawing, { plannedFinish: '2026-07-16' }, context);
  assert.equal(later.before, 5);
  assert.equal(later.after, 8, '15 Temmuz tatili sayılmaz');
  assert.equal(later.pastDue, true);
  assert.deepEqual(later.successors.map((task) => task.id), ['uretim']);
  const earlier = planConsequences(production, { plannedStart: '2026-07-08' }, context);
  assert.deepEqual(earlier.predecessors.map((task) => task.id), ['cizim']);
  // Biten ardılın sınırı artık bir uyarı konusu değildir.
  const finished = TASKS.map((task) => (task.id === 'uretim' ? { ...task, status: 'done' } : task));
  assert.deepEqual(planConsequences(drawing, { plannedFinish: '2026-07-16' }, { ...context, successors: successorIndex(finished) }).successors, []);
  assert.equal(byId.get('uretim').plannedStart, '2026-07-13');
});

test('sürükleme bırakışındaki tıklama görev penceresini onayın üstüne açmaz', (t) => {
  const { calls } = openGantt(t);
  select('Kart çizimi');
  pull('whole', 3);
  drop(3);
  fire(taskRow('Kart çizimi').querySelector('.gantt-bar'), 'click', { detail: 1 });
  assert.ok(editor());
  assert.equal(calls.filter(([name]) => name === 'openTask').length, 0);
});

test('Escape ile vazgeçilen sürüklemenin bırakış tıklaması görev penceresini açmaz; sonraki tıklama açar', (t) => {
  const { calls } = openGantt(t);
  const bar = () => taskRow('Kart çizimi').querySelector('.gantt-bar');
  select('Kart çizimi');
  pull('whole', 3);
  key('Escape', window);
  drop(3);
  fire(bar(), 'click', { detail: 1 });
  assert.equal(calls.filter(([name]) => name === 'openTask').length, 0);
  fire(bar(), 'pointerdown');
  fire(window, 'pointerup');
  fire(bar(), 'click', { detail: 1 });
  assert.equal(calls.filter(([name]) => name === 'openTask').length, 1);
});

test('düğme pencere dışında bırakılınca eski sürükleme biter; sonraki tıklama onay açmaz', (t) => {
  openGantt(t);
  select('Kart çizimi');
  pull('whole', 3);
  assert.ok(document.querySelector('.gantt-ghost'));
  fire(window, 'pointermove', { buttons: 0, clientX: 540, clientY: 100 });
  assert.ok(!document.querySelector('.gantt-ghost'));
  drop(4);
  assert.ok(!editor());
});

test('eksenin dışına taşınan taslak kenarda gösterilmez', (t) => {
  const milestone = { ...TASKS[0], milestone: true, plannedFinish: '2026-07-06', plannedDurationDays: 0 };
  openGantt(t, { tasks: [milestone, TASKS[1]] });
  select('Kart çizimi');
  click(taskRow('Kart çizimi').querySelector('[data-menu]'));
  click([...document.querySelectorAll('[role="menuitem"]')].find((node) => node.textContent.startsWith('Tarihleri değiştir')));
  const input = field('Kilometre taşı tarihi') || document.querySelector('.plan-editor .date-input-shell input');
  enter(input, '02/02/2026');
  act(() => input.blur());
  assert.equal(taskRow('Kart çizimi').querySelectorAll('.gantt-ghost').length, 0);
});
