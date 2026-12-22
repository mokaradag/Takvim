import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  normalizePersonReferences,
  normalizeProjectReferences
} from '../src/domain/validation/index.js';
import {
  prepareProjectCreation,
  validateProjectCreationInput
} from '../src/state/projectCreation.js';
import { fmt, fmtDisplayDate } from '../src/scheduling/dates/index.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function read(relativePath) {
  return fs.readFileSync(path.join(ROOT, relativePath), 'utf8');
}

test("veritabanı proje ve kişi satırı kanonik kod ad ve sicil alanına dönüşür", () => {
  const person = normalizePersonReferences({ SicilNo: '4711', AdSoyad: 'Ada Yılmaz' });
  assert.equal(person.id, '4711');
  assert.equal(person.employeeNo, '4711');
  assert.equal(person.name, 'Ada Yılmaz');

  const project = normalizeProjectReferences({ ProjeKodu: 'PRJ-42', ProjeAdi: 'Radar Yenileme' }, [person]);
  assert.equal(project.id, 'PRJ-42');
  assert.equal(project.code, 'PRJ-42');
  assert.equal(project.name, 'Radar Yenileme');
  assert.equal(project.source, 'corporate');
});

test("proje oluşturma isteğe bağlı kodu saklar; yinelenen dolu kodu reddeder", () => {
  const people = [{ id: 'u1', name: 'Ada Yılmaz' }];
  const calendars = [{ id: 'cal1', name: 'Takvim' }];
  const projects = [{ id: 'p1', code: 'PRJ-42', name: 'Mevcut', color: 'blue' }];

  const duplicateIssues = validateProjectCreationInput({
    code: 'prj-42',
    name: 'Başka Proje',
    leadId: 'u1',
    calendarId: 'cal1',
    dataDate: '2026-07-22',
    color: 'blue'
  }, { projects, people, calendars });
  assert.ok(duplicateIssues.some((issue) => issue.code === 'PROJECT_CODE_DUPLICATE'));

  const created = prepareProjectCreation({
    code: 'prj-99',
    name: 'Yeni Proje',
    source: 'manual',
    leadId: 'u1',
    calendarId: 'cal1',
    dataDate: '2026-07-22',
    color: 'cyan',
    tags: ['Teslim']
  }, { projects: [], people, calendars, wbs: [] }, { projectId: 'p99', rootWbsId: 'w99' });

  assert.equal(created.ok, true);
  assert.equal(created.project.code, 'PRJ-99');
  assert.equal(created.project.source, 'manual');
  assert.deepEqual(created.project.tags.map((tag) => tag.name), ['Teslim']);
});

test("görünür tarih gün ay yıl biçimindedir; eksik tarih bugün çizilmez", () => {
  assert.equal(fmtDisplayDate('2026-07-22'), '22/07/2026');
  assert.equal(fmt(null), '—');

  const page = read('src/app/page.js');
  const project = read('src/features/project/ProjectWorkspaceView.jsx');
  const createProject = read('src/components/shell/ProjectCreateDialog.jsx');
  const wbs = read('src/features/wbs/WbsView.jsx');
  const taskFields = read('src/features/task-detail/taskFields.jsx');
  const tasks = read('src/features/tasks/TasksView.jsx');
  const gantt = read('src/features/gantt/WorkspaceGanttView.jsx');

  assert.match(page, /setAppDateDisplayFormat\('dd\/mm\/yyyy'\)/);
  assert.match(project, /<DateInput value=\{form\.dataDate\}/);
  assert.match(createProject, /<DateInput value=\{form\.dataDate\}/);
  assert.match(wbs, /fmtDisplayDate\(rollup\.plannedStart\)/);
  assert.match(wbs, /fmtDisplayDate\(rollup\.plannedFinish\)/);
  assert.match(taskFields, /<DateInput/);
  assert.match(tasks, /DateFilterableTH/);
  assert.match(gantt, /<DateInput value=\{rangeStart\}/);
});

test("üst çubuk proje bağlamını akışta tutar ve yedigen kendi başlık sarmalayıcısında kırpılır", () => {
  const shell = read('src/components/shell/AppShell.jsx');
  const css = read('src/app/styles/shell.css');

  assert.doesNotMatch(shell, />Aktif Proje</);
  assert.match(shell, /topbar-emblem-clip/);
  assert.match(css, /\.topbar-project-context\s*\{[^}]*flex:\s*0 1 auto;[^}]*min-width:\s*0;[^}]*overflow:\s*hidden;/s);
  assert.match(css, /\.topbar-project-context strong\.topbar-project-name\s*\{[^}]*font-size:\s*14\.5px;/s);
  assert.match(css, /\.topbar-emblem-clip\s*\{[^}]*overflow:\s*hidden;/s);
  assert.match(css, /\.topbar\s*\{[^}]*overflow:\s*visible;/s);
});

test("karşılama ve günün özeti alttaki uygulama kabuğu olmadan çizilir", () => {
  const shell = read('src/components/shell/AppShell.jsx');
  const welcome = shell.indexOf('<WelcomeFlow');
  const brief = shell.indexOf('<DailyBrief');
  const app = shell.indexOf('<div className={`app');

  assert.ok(welcome > 0 && brief > welcome && app > brief);
  assert.doesNotMatch(shell.slice(app), /<WelcomeFlow|<DailyBrief/);
});

test("görev ve Gantt iç kaydırıcıları dar çalışma alanında veri satırları için yer ayırır", () => {
  const components = read('src/app/styles/components.css');
  const features = read('src/app/styles/features.css');
  const gantt = read('src/features/gantt/WorkspaceGanttView.jsx');

  // Bilgi düğmesi köşeye değil, başlık metninin ardına yerleşir; köşe kuralı kalmaz.
  assert.match(components, /\.card-title \.info-btn\s*\{[^}]*margin-left:\s*2px/s);
  assert.doesNotMatch(components, /card-info-corner/);
  assert.match(components, /\.tasks-table-card\s*\{[^}]*min-height:\s*var\(--workspace-scroll-min\)/s);
  assert.match(features, /\.gantt-chart-host \.gantt-wrap\s*\{[^}]*min-height:\s*var\(--workspace-scroll-min\)/s);
  assert.match(read('src/app/globals.css'), /\.content\s*\{[^}]*overflow:\s*auto/s);
  assert.match(features, /\.gantt-holiday-stripe\s*\{[^}]*z-index:\s*12/s);
  assert.match(features, /\.drawer\s*\{[^}]*z-index:\s*var\(--z-drawer\)/s);
  assert.match(read('src/app/styles/task-window.css'), /\.rel-item\s*\{[^}]*grid-template-columns/s);
  assert.match(features, /\.wbs-tree-table/);
  assert.match(gantt, /gantt-chart-host/);
});
