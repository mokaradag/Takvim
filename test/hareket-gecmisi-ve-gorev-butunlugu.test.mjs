import assert from 'node:assert/strict';
import test from 'node:test';
import { act } from 'react';
import { click, mountDom } from './helpers/clientDomHarness.mjs';
import { taskActivityChanges } from '../src/server/reports/taskActivityChanges.js';

const { targetSteps, targetTimeline } = await import('../src/features/reports/activities/activityModel.js');
const { ActivityChanges } = await import('../src/features/reports/activities/ActivityChanges.jsx');
const { ActivityLedger } = await import('../src/features/reports/activities/ActivityLedger.jsx');
const { DateInput } = await import('../src/components/DateInput.jsx');

test('oluşturma hareketi gizli sorumlu varlığını sızdırmaz ve tamamlanmış açılışı bildirir', () => {
  const hiddenCreate = {
    ActionCode: 'CREATE',
    BeforeJson: null,
    AfterJson: JSON.stringify({
      Title: 'Gizli atamalı görev',
      Status: 'done',
      assigneeIds: [9001, 9002]
    })
  };
  const result = taskActivityChanges([hiddenCreate], new Map([['1001', 'Ada']]), {
    includeFieldParts: true,
    restrictAssignees: true
  });

  const joined = result.parts.map((part) => `${part.label}:${part.after}`).join(' | ');
  assert.doesNotMatch(joined, /Gizli sorumlu/i);
  assert.ok(result.parts.some((part) => part.field === 'status' && part.after === 'Tamamlandı'));
});

test('tekrarlama kuralı eklendiğinde, kaldırıldığında ve değiştiğinde ayrı önceki/sonraki değer üretir', () => {
  const events = [
    {
      ActionCode: 'UPDATE',
      BeforeJson: JSON.stringify({ RecurrenceRule: null }),
      AfterJson: JSON.stringify({ RecurrenceRule: 'FREQ=WEEKLY;INTERVAL=1' })
    },
    {
      ActionCode: 'UPDATE',
      BeforeJson: JSON.stringify({ RecurrenceRule: 'FREQ=WEEKLY;INTERVAL=1' }),
      AfterJson: JSON.stringify({ RecurrenceRule: null })
    },
    {
      ActionCode: 'UPDATE',
      BeforeJson: JSON.stringify({ RecurrenceRule: 'FREQ=WEEKLY;INTERVAL=1' }),
      AfterJson: JSON.stringify({ RecurrenceRule: 'FREQ=MONTHLY;INTERVAL=1' })
    }
  ];
  const [added, removed, changed] = events.map((event) => taskActivityChanges([event], new Map(), { includeFieldParts: true }));

  assert.equal(added.parts[0].before, null);
  assert.ok(added.parts[0].after);
  assert.ok(removed.parts[0].before);
  assert.equal(removed.parts[0].after, null);
  assert.notEqual(changed.parts[0].before, changed.parts[0].after);
});

test('500 karakteri aşan not değişiklikleri kısaltılmış bayrağı taşır ve arayüzde önizleme notu gösterir', () => {
  const longText = 'A'.repeat(620);
  const entry = taskActivityChanges([{
    ActionCode: 'UPDATE',
    BeforeJson: JSON.stringify({ Description: '' }),
    AfterJson: JSON.stringify({ Description: longText })
  }], new Map(), { includeFieldParts: true });

  assert.equal(entry.parts[0].truncated, true);
  const mounted = mountDom(ActivityChanges, { item: { parts: entry.parts, changes: entry.changes } });
  assert.match(mounted.host.textContent, /500 karakter/i);
  mounted.unmount();
});

test('termin zaman çizelgesi boş önceki değeri korur ve ara kopuklukta zinciri uydurmaz', () => {
  const withEmptyBefore = [{
    id: 'e1',
    occurredAt: '2026-09-10T10:00:00Z',
    actorName: 'Ada',
    detailsLimited: false,
    parts: [{ field: 'targetFinish', label: 'Termin', before: null, after: '20 Eyl 2026' }]
  }];
  const steps = targetSteps(withEmptyBefore);
  assert.equal(steps.length, 2);
  assert.equal(steps[0].value, 'boş');
  assert.equal(steps[1].value, '20 Eyl 2026');

  const gapped = [
    {
      id: 'e2',
      occurredAt: '2026-09-12T10:00:00Z',
      actorName: 'Can',
      detailsLimited: false,
      parts: [{ field: 'targetFinish', label: 'Termin', before: '25 Eyl 2026', after: '30 Eyl 2026' }]
    },
    {
      id: 'e1',
      occurredAt: '2026-09-10T10:00:00Z',
      actorName: 'Ada',
      detailsLimited: false,
      parts: [{ field: 'targetFinish', label: 'Termin', before: '10 Eyl 2026', after: '20 Eyl 2026' }]
    }
  ];
  const timeline = targetTimeline(gapped);
  assert.equal(timeline.steps.length, 0);
  assert.equal(timeline.incomplete, true);
});

test('eski sunucu yanıtında parts alanı yokken Akış ve Defter bileşenleri changes yedeğiyle hatasız çizilir', () => {
  const legacyItem = {
    id: 'legacy-1',
    occurredAt: '2026-09-08T10:00:00Z',
    actorName: 'Ayşe Kaya',
    projectCode: 'KOD-1',
    projectName: 'Rota',
    taskId: 'g1',
    taskTitle: 'Eski sunucu görevi',
    taskAvailable: true,
    kind: 'updated',
    changes: ['Termin: 18 Eyl 2026 → 25 Eyl 2026'],
    detailsLimited: false
  };

  const flowMount = mountDom(ActivityChanges, { item: legacyItem });
  assert.match(flowMount.host.textContent, /18 Eyl 2026/);
  flowMount.unmount();

  const ledgerMount = mountDom(ActivityLedger, {
    items: [legacyItem], onOpenHistory: () => {},
    columns: [['period', 'Zaman'], ['person', 'Kişi'], ['projectId', 'Proje'], ['taskText', 'Görev'], ['kind', 'İşlem']].map(([key, label]) => ({ key, label }))
  });
  assert.match(ledgerMount.host.textContent, /Eski sunucu görevi/);
  assert.match(ledgerMount.host.textContent, /18 Eyl 2026/);
  ledgerMount.unmount();
});

test('DateInput henüz onaylanmamış geçerli metin girildiğinde data-uncommitted işaretler', () => {
  let committed = '2026-09-10';
  const { host, unmount } = mountDom(DateInput, {
    value: committed,
    onChange: (next) => { committed = next; },
    ariaLabel: 'Termin'
  });
  const input = host.querySelector('input');
  assert.equal(input.hasAttribute('data-uncommitted'), false);

  act(() => {
    const descriptor = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
    descriptor.set.call(input, '15.09.2026');
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
  });
  assert.equal(input.hasAttribute('data-uncommitted'), true);
  click(input);
  unmount();
});
