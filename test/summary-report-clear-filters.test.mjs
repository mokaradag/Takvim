import assert from 'node:assert/strict';
import test from 'node:test';
import { CLIENT_STATE, findElement, mountComponent } from './helpers/clientComponentHarness.mjs';
import { createEmptyOrgFilter, departmentKey, unitKey } from '../src/domain/organization/organizationHierarchy.js';
import { filterTasksByDateRange, resolveDateRangeSelection } from '../src/features/shared/dateRangeFilter.js';
const { DateRangeFilter } = await import('../src/components/DateRangeFilter.jsx');
const { TaskOrganizationFilterProvider } = await import('../src/features/tasks/TaskOrganizationFilterContext.jsx');
const { TaskOrganizationFilterControls } = await import('../src/features/tasks/TaskOrganizationFilterControls.jsx');

const clearButton = (tree) => findElement(tree, (node) => node.type === 'button' && JSON.stringify(node.props.children).includes('Filtreleri Temizle'));
const person = { id: '101', name: 'Ayşe', organization: { directorate: 'D', department: 'M', unit: 'B' } };
const org = { directorate: 'D', department: departmentKey(person), unit: unitKey(person) };

for (const [selection, range, visible] of [
  [createEmptyOrgFilter(), { preset: 'all', start: '', end: '' }, false],
  [createEmptyOrgFilter(), { preset: 'last30', start: '', end: '' }, true],
  [org, { preset: 'all', start: '', end: '' }, true],
  [org, { preset: 'custom', start: '2026-09-01', end: '2026-09-30' }, true],
  [createEmptyOrgFilter(), { preset: 'all', start: '2026-09-01', end: '' }, true]
]) {
  test(`Özet/Raporlar ortak filtre temizleme: ${JSON.stringify([selection, range])}`, (t) => {
    const tasks = [{ id: 'visible', assigneeIds: ['101'], targetFinish: '2026-09-15' }, { id: 'other', assigneeIds: ['102'], targetFinish: '2026-01-01' }];
    const session = { sicil: '101', projectAccess: [{ projectId: 'allowed', accessLevel: 'READ' }] };
    globalThis[CLIENT_STATE] = { workspace: { tasks }, tasks: [...tasks, { id: 'unauthorized', assigneeIds: ['101'] }], people: [person, { id: '102', organization: { directorate: 'E' } }], session };
    const provider = mountComponent(TaskOrganizationFilterProvider, { initialSelection: selection });
    const context = provider.output.type._context;
    const previous = context._currentValue;
    const syncContext = () => { provider.render(); context._currentValue = provider.output.props.value; };
    syncContext();
    let value = { ...range };
    const onChange = (next) => { value = next; };
    const view = mountComponent(DateRangeFilter, { value, onChange });
    const render = () => { syncContext(); view.render({ value, onChange }); };
    t.after(() => { view.unmount(); provider.unmount(); context._currentValue = previous; delete globalThis[CLIENT_STATE]; });
    render();
    assert.equal(Boolean(clearButton(view.output)), visible);
    if (!visible) return;
    const button = clearButton(view.output);
    assert.equal(button.props.type, 'button');
    assert.equal(button.props.className, 'btn ghost sm');
    assert.notEqual(button.props.tabIndex, -1);
    button.props.onClick(); render(); render();
    assert.deepEqual(value, { preset: 'all', start: '', end: '' });
    assert.deepEqual(context._currentValue.selection, createEmptyOrgFilter());
    assert.equal(clearButton(view.output), null);
    assert.equal(Object.hasOwn(value, 'organizationTaskIds'), false);
    assert.deepEqual(filterTasksByDateRange(tasks, resolveDateRangeSelection(value, '2026-09-10')), tasks);
    assert.equal(globalThis[CLIENT_STATE].session, session);
    assert.equal(globalThis[CLIENT_STATE].workspace.tasks, tasks);
    assert.equal(tasks.some((task) => task.id === 'unauthorized'), false);
  });
}
