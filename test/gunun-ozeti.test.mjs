import assert from 'node:assert/strict';
import test from 'node:test';
import { act } from 'react';

import {
  DAILY_BRIEF_STORAGE_KEY, buildDailyBrief, dailyBriefDue, dailyBriefSentence, markDailyBriefShown
} from '../src/features/daily-brief/dailyBrief.js';
import { memoryStorage } from './helpers/actualStack.mjs';
import { button, click, key, mountDom } from './helpers/clientDomHarness.mjs';

const { DailyBrief } = await import('../src/features/daily-brief/DailyBrief.jsx');

// 16 Eylül 2026 Çarşamba.
const TODAY = new Date(2026, 8, 16);
const people = [{ id: '1', name: 'Ada' }, { id: '2', name: 'Bora' }, { id: '3', name: 'Cem' }];
const task = (id, assigneeId, targetFinish, status = 'todo') => ({ id, task: `İş ${id}`, proje: 'Proje', assigneeIds: [assigneeId], targetFinish, status });
const build = (tasks, extra = {}) => buildDailyBrief({ tasks, people, currentUserId: '1', teamIds: null, manager: false, today: TODAY, ...extra });

test('önce en uzun süredir geciken, sonra bugünkü işler gelir; liste beş satırla sınırlıdır', () => {
  const own = [
    task('bugun', '1', '2026-09-16'), task('eski', '1', '2026-08-01'), task('yeni', '1', '2026-09-15'),
    task('cuma', '1', '2026-09-18'), task('biten', '1', '2026-08-01', 'done'), task('baskasi', '2', '2026-08-01')
  ];
  const brief = build(own);
  assert.deepEqual(brief.first.map((item) => item.id), ['eski', 'yeni', 'bugun']);
  assert.deepEqual(brief.counts, { open: 4, overdue: 2, today: 1, week: 1 });
  assert.deepEqual(brief.week.map((day) => [day.key, day.count, day.today]), [
    ['2026-09-14', 0, false], ['2026-09-15', 1, false], ['2026-09-16', 1, true], ['2026-09-17', 0, false], ['2026-09-18', 1, false],
    ['2026-09-19', 0, false], ['2026-09-20', 0, false]
  ]);
  const many = Array.from({ length: 9 }, (_, index) => task(String(index), '1', `2026-09-0${index + 1}`));
  assert.equal(build(many).first.length, 5);
});

test('bakılacak bir şey yoksa özet hiç açılmaz', () => {
  assert.equal(build([]), null);
  assert.equal(build([task('cuma', '1', '2026-09-18'), task('terminsiz', '1', null)]), null);
  // Başkasının gecikmesi yönetici olmayan kullanıcının önüne çıkmaz.
  assert.equal(build([task('baskasi', '2', '2026-08-01')]), null);
  assert.equal(build([], { pendingDecisions: 2 }).pendingDecisions, 2);
});

test('yönetici haftalık şerit yerine ekibinde dikkat isteyenleri görür', () => {
  const tasks = [
    task('a', '2', '2026-09-18'), task('b', '3', '2026-09-01'), task('c', '3', '2026-10-30'), task('d', '1', '2026-09-01')
  ];
  const brief = build(tasks, { manager: true });
  assert.equal(brief.week, null);
  assert.deepEqual(brief.team.map((row) => [row.name, row.overdue, row.dueThisWeek]), [['Cem', 1, 0], ['Bora', 0, 1]]);
  assert.equal(brief.teamOverdueCount, 1);
  // Kapsam dışındaki kişi listeye girmez.
  assert.deepEqual(build(tasks, { manager: true, teamIds: new Set(['2']) }).team.map((row) => row.name), ['Bora']);
});

test('gün tek cümlede anlatılır', () => {
  const counts = { overdue: 0, today: 0 };
  assert.equal(dailyBriefSentence({ counts: { overdue: 2, today: 1 }, pendingDecisions: 3, teamOverdueCount: 4 }), '2 işiniz gecikti, bugün 1 teslim var ve 3 talep kararınızı bekliyor');
  assert.equal(dailyBriefSentence({ counts, pendingDecisions: 0, teamOverdueCount: 4 }), 'ekibinizde 4 kişinin geciken işi var');
  assert.equal(dailyBriefSentence({ counts, pendingDecisions: 1, teamOverdueCount: 0 }), '1 talep kararınızı bekliyor');
});

test('özet günde bir kez açılır; tarayıcıda yalnızca gün saklanır', () => {
  const storage = memoryStorage();
  assert.equal(dailyBriefDue('2026-09-16', storage), true);
  markDailyBriefShown('2026-09-16', storage);
  assert.equal(dailyBriefDue('2026-09-16', storage), false);
  assert.equal(dailyBriefDue('2026-09-17', storage), true);
  assert.equal(storage.getItem(DAILY_BRIEF_STORAGE_KEY), '2026-09-16');
  const blocked = { getItem() { throw new Error('kapalı'); }, setItem() { throw new Error('kapalı'); } };
  assert.equal(dailyBriefDue('2026-09-16', blocked), false);
  assert.doesNotThrow(() => markDailyBriefShown('2026-09-16', blocked));
});

test('satır kaydını açar; Escape, Enter ve Güne başla özeti kapatır; gösterme tercihi kapatılabilir', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 8, 16, 9) });
  const calls = [];
  const brief = build([task('eski', '1', '2026-09-14'), task('bugun', '1', '2026-09-16')], { pendingDecisions: 1 });
  const props = {
    brief, currentUser: { id: '1', name: 'Ada Yılmaz' },
    onClose: () => calls.push('kapat'), onOpenTask: (item) => calls.push(item.id),
    onOpenRequests: () => calls.push('talepler'), onOpenPerson: (id) => calls.push(id), onTurnOff: () => calls.push('gösterme')
  };
  const view = mountDom(DailyBrief, props);
  try {
    const heading = view.host.querySelector('h1');
    assert.equal(heading.textContent, 'Günaydın Ada, 1 işiniz gecikti, bugün 1 teslim var ve 1 talep kararınızı bekliyor.');
    assert.equal(document.activeElement, heading);
    assert.equal(view.host.querySelector('.stage-head button'), null);
    assert.deepEqual([...view.host.querySelectorAll('.stage-foot > button')].map((node) => node.textContent), ['Güne başla', 'Bir daha gösterme']);
    const rows = [...view.host.querySelectorAll('.brief-list button')];
    assert.match(rows[0].textContent, /İş eski.*2 gün gecikti/);
    await act(async () => { click(rows[0]); });
    click(rows[2]);
    key('Escape'); key('Enter', heading);
    click(button('Güne başla')); click(button('Bir daha gösterme'));
    assert.deepEqual(calls, ['eski', 'kapat', 'kapat', 'talepler', 'kapat', 'kapat', 'kapat', 'kapat', 'gösterme']);
  } finally { view.unmount(); }
});

test('özetten açılamayan görev için uyarı kalır ve yeniden denenebilir', async (t) => {
  let closed = 0;
  let attempts = 0;
  const view = mountDom(DailyBrief, {
    brief: build([task('bugun', '1', '2026-09-16')]),
    currentUser: { id: '1', name: 'Ada' },
    onClose: () => { closed++; },
    onOpenTask: async () => ({ ok: ++attempts > 1 })
  });
  t.after(() => view.unmount());
  const open = () => act(async () => { click(view.host.querySelector('.brief-list button')); });
  await open();
  assert.match(view.host.querySelector('[role="alert"]').textContent, /Görev açılamadı/);
  assert.equal(closed, 0);
  await open();
  assert.equal(closed, 1);
});
