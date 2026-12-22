import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareProjectUpdateChanges } from '../src/state/projectCreation.js';
import { canWriteProject, writableProjects } from '../src/state/projectWritePolicy.js';
import { newTaskProjectId } from '../src/features/task-detail/newTaskProject.js';

const calendar = { id: 'calendar-1', name: 'Default' };
const lead = { id: '900002', name: 'Project Lead' };
const corporateProject = {
  id: 'project-corporate',
  source: 'corporate',
  code: 'CORP-001',
  name: 'Corporate Project',
  color: 'blue',
  leadId: lead.id,
  lead: lead.name,
  calendarId: calendar.id,
  dataDate: '2026-07-24',
  tags: ['Plan'],
  accessLevel: 'FULL',
  version: 'AAAAAAAAAAA='
};
const corporateRoot = {
  id: 'wbs-root',
  projectId: corporateProject.id,
  parentId: null,
  code: '1',
  name: corporateProject.name,
  sortOrder: 1,
  version: 'AAAAAAAAAAA='
};

function projectContext(project = corporateProject) {
  return {
    projects: [project],
    people: [lead],
    calendars: [calendar],
    tasks: [],
    wbs: [{ ...corporateRoot, projectId: project.id, name: project.name }]
  };
}

test("kurumsal proje kimlik düzenlemesi kök WBS veya kaynak denetimli alanı değiştiremez", () => {
  const prepared = prepareProjectUpdateChanges(corporateProject.id, {
    name: 'Client-Spoofed Name',
    code: 'CLIENT-CODE',
    source: 'manual',
    leadId: lead.id,
    calendarId: calendar.id,
    dataDate: corporateProject.dataDate,
    color: corporateProject.color,
    tags: corporateProject.tags
  }, projectContext());

  assert.equal(prepared.ok, true);
  assert.equal(prepared.project.name, corporateProject.name);
  assert.equal(prepared.project.code, corporateProject.code);
  assert.equal(prepared.project.source, 'corporate');
  assert.deepEqual(prepared.changes.wbsUpserts, []);
});

test("kısmi proje üstveri güncellemesi kalıcılıktan önce reddedilir", () => {
  const partialProject = { ...corporateProject, accessLevel: 'PARTIAL' };
  const prepared = prepareProjectUpdateChanges(partialProject.id, {
    color: 'emerald'
  }, projectContext(partialProject));

  assert.equal(prepared.ok, false);
  assert.equal(prepared.error.code, 'PROJECT_WRITE_FORBIDDEN');
});

test("yalnızca tam yetkili proje yazılabilir sayılır", () => {
  const projects = [
    { id: 'full', accessLevel: 'FULL' },
    { id: 'partial', accessLevel: 'PARTIAL' },
    { id: 'read', accessLevel: 'READ' },
    { id: 'demo' }
  ];

  assert.equal(canWriteProject(projects[0]), true);
  assert.equal(canWriteProject(projects[1]), false);
  assert.equal(canWriteProject(projects[2]), false);
  assert.equal(canWriteProject(projects[3]), true);
  assert.deepEqual(writableProjects(projects).map((project) => project.id), ['full', 'demo']);
});

test('yeni görevin projesi yalnızca verilen yetkili kümeden seçilir', () => {
  const projects = [{ id: 'ilk' }, { id: 'ikinci' }];
  assert.equal(newTaskProjectId(projects), 'ilk');
  assert.equal(newTaskProjectId(projects, { workspaceProjectId: 'ikinci', lastProjectId: 'ilk' }), 'ikinci');
  assert.equal(newTaskProjectId(projects, { lastProjectId: 'ikinci' }), 'ikinci');
  // Yetkisi kalmayan ya da silinen proje eski seçimle geri gelmez.
  assert.equal(newTaskProjectId(projects, { workspaceProjectId: 'kaldirilan', lastProjectId: 'kaldirilan' }), 'ilk');
  assert.equal(newTaskProjectId([], { lastProjectId: 'ilk' }), null);
});
