/** Liste ve Gantt'ın paylaştığı seçmeli sütun süzgeci seçenekleri. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import './helpers/clientDomHarness.mjs';

const { taskColumnOptions } = await import('../src/features/tasks/taskColumnOptions.jsx');

const people = [
  { id: 'k2', employeeNo: '10000', name: 'Deniz Kaya', username: 'dkaya', role: 'Mühendis', team: 'Aviyonik', organization: { department: 'Sistem', unit: 'Entegrasyon' } },
  { id: 'k1', employeeNo: '9000', name: 'Deniz Kaya' }
];
const projects = [
  { id: 'p1', code: 'B-1', name: 'Aynı Ad', projectTypeCode: 'AR', projectTypeName: 'Araştırma' },
  { id: 'p2', code: 'A-1', name: 'Aynı Ad' }
];
const values = (...input) => taskColumnOptions(...input).map((option) => option.value);

test('aynı adlı kişiler ve projeler ayrı seçenektir; değer kimliktir', () => {
  assert.deepEqual(values('sorumlu', ['k1', 'k2'], [], { people }), ['k1', 'k2'], 'kişiler sayısal Sicil sırasındadır');
  assert.deepEqual(values('proje', ['p1', 'p2'], [], { projects }), ['p2', 'p1'], 'projeler kod ve ada göre sıralıdır');
});

test('satırlardan kalkan ama hâlen seçili değer menüde kalır; seçili olmayan kalmaz', () => {
  assert.deepEqual(values('sorumlu', ['k1'], ['k2'], { people }), ['k1', 'k2']);
  assert.deepEqual(values('sorumlu', ['k1'], [], { people }), ['k1']);
  assert.deepEqual(values('proje', [], ['p1'], { projects }), ['p1']);
  assert.deepEqual(values('status', ['todo'], ['done']), ['todo', 'done']);
  assert.deepEqual(values('priority', [], ['high']), ['high']);
  assert.deepEqual(values('keyword', ['Zemin', 'Çizim'], ['Analiz']), ['Analiz', 'Çizim', 'Zemin']);
});

test('kişi ve proje seçenekleri Sicil, birim ve proje türüyle de aranır', () => {
  const [, person] = taskColumnOptions('sorumlu', ['k1', 'k2'], [], { people });
  for (const word of ['10000', 'dkaya', 'Mühendis', 'Aviyonik', 'Sistem', 'Entegrasyon']) assert.ok(person.keywords.includes(word), word);
  const project = taskColumnOptions('proje', ['p1'], [], { projects })[0];
  for (const word of ['B-1', 'Aynı Ad', 'AR', 'Araştırma']) assert.ok(project.keywords.includes(word), word);
});

test('Liste ve Gantt seçenekleri aynı işlevden, öteki süzgeçlerden geçen satırlarla alır', () => {
  const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  for (const path of ['src/features/tasks/TasksView.jsx', 'src/features/gantt/GanttBoard.jsx']) {
    assert.match(read(path), /taskColumnOptions\(/, path);
    assert.match(read(path), /taskTableFacetValues\(/, path);
  }
});
