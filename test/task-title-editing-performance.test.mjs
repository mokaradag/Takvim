import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('görev düzenleyicileri başlığı yalnızca Kaydet ya da Oluştur ile gönderir', () => {
  const drawer = read('src/features/task-detail/TaskDrawer.jsx');
  assert.match(drawer, /value=\{titleDraft\}/);
  assert.match(drawer, /const primaryAction = \(wbsId = local\.wbsId\) => onSave/);
  assert.match(drawer, /disabled=\{isSaving \|\| !titleValid\}/);
  assert.doesNotMatch(drawer, /onBlur=\{flushTitle\}|useTaskTitleDraft\(/);
  // Kısa pencerede boş başlık kaydedilmez, alanın yanında açıklanır.
  assert.match(read('src/features/task-detail/TaskComposer.jsx'), /if \(!title\.trim\(\)\)/);
});

