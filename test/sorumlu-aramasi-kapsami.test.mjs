import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { assigneeCandidates, searchAssignees } from '../src/features/task-detail/assigneeSearch.js';
import { taskPersonnelScope } from '../src/state/taskPersonnelScope.js';

const people = Array.from({ length: 12 }, (_, index) => ({
  id: `person-${index}`,
  name: `Görevli ${index}`,
  employeeNo: `SICIL-${index}`,
  role: index === 9 ? 'Takım Lideri' : 'Uzman',
  team: 'Operasyon',
  organization: { department: index === 10 ? 'Planlama' : 'Üretim' }
}));

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('boş sorumlu araması kişi önermez', () => {
  assert.deepEqual(searchAssignees(people, ''), []);
  assert.deepEqual(searchAssignees(people, '   '), []);
});

test('sorumlu araması verilen sınır kadar eşleşme gösterir ve seçilenleri dışarıda tutar', () => {
  const matches = searchAssignees(people, 'görevli', ['person-0'], 8);
  assert.equal(matches.length, 8);
  assert.equal(matches.some((person) => person.id === 'person-0'), false);
  assert.equal(searchAssignees(people, 'takım lideri')[0].id, 'person-9');
  assert.equal(searchAssignees(people, 'planlama')[0].id, 'person-10');
});

test('yönetici atama kapsamındaki projede yalnızca izinli sorumlular adaydır', () => {
  const restricted = assigneeCandidates(people, ['SICIL-2', 'SICIL-7']);
  assert.deepEqual(restricted.map((person) => person.id), ['person-2', 'person-7']);
  assert.deepEqual(assigneeCandidates(people, []), []);
  assert.equal(assigneeCandidates(people, null).length, people.length);
  assert.deepEqual([...taskPersonnelScope({ project: { accessLevel: 'ASSIGN' }, isExecutive: true, assignmentScopeSicils: ['SICIL-2'] })], ['SICIL-2']);

  // Kısa pencere ve çekmece adayları aynı kancadan, aynı kapsamla alır.
  const fields = read('src/features/task-detail/useTaskEditorFields.jsx');
  assert.match(fields, /taskPersonnelScope\(\{[\s\S]*?isExecutive,\s*isSystemAdmin,\s*assignmentScopeSicils/);
  assert.match(fields, /assigneeCandidates\(/);
  for (const file of ['TaskComposer', 'TaskDrawer']) {
    const editor = read(`src/features/task-detail/${file}.jsx`);
    assert.match(editor, /useTaskEditorFields\(/);
    assert.doesNotMatch(editor, /assignmentScopeSicils/);
  }
});

test('atama kapsamı küçük harfli sicil alanıyla da eşleşir', () => {
  const scopedPeople = [
    { id: 'person-a', sicil: 'SICIL-A', name: 'Ayşe' },
    { id: 'person-b', sicil: 'SICIL-B', name: 'Bora' }
  ];
  assert.deepEqual(
    assigneeCandidates(scopedPeople, ['SICIL-B']).map((person) => person.id),
    ['person-b']
  );
});
