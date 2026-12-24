import assert from 'node:assert/strict';
import test from 'node:test';
import { CLIENT_STATE, findElement, mountComponent } from './helpers/clientComponentHarness.mjs';
const { ReportsView } = await import('../src/features/reports/ReportsView.jsx');
const { TaskActivitiesView } = await import('../src/features/reports/activities/TaskActivitiesView.jsx');

test('Raporlar sekmeleri klavyeyle gezilir; açılan hareket sekmesi bağlı kalır ama arka planda istek göndermez', () => {
  globalThis[CLIENT_STATE] = { workspace: { tasks: [], projects: [] }, tasks: [], projects: [], people: [], session: { dataMode: 'demo' } };
  const view = mountComponent(ReportsView, {});
  try {
    const tab = (id) => findElement(view.output, (node) => node.props?.id === `report-tab-${id}`);
    const panel = (id) => findElement(view.output, (node) => node.props?.id === `report-panel-${id}`);
    const activities = () => findElement(view.output, (node) => node.type === TaskActivitiesView);
    const press = (id, key) => { tab(id).props.onKeyDown({ key, preventDefault() {} }); view.render(); };
    assert.equal(tab('analysis').props['aria-selected'], true);
    assert.equal(activities(), null, 'hareketler sekme açılmadan okunmaz');
    press('analysis', 'End');
    assert.equal(tab('activities').props['aria-selected'], true);
    assert.equal(panel('analysis').props.hidden, true);
    assert.equal(activities().props.active, true);
    press('activities', 'ArrowLeft');
    assert.equal(tab('analysis').props['aria-selected'], true);
    assert.equal(activities().props.active, false);
    press('analysis', 'ArrowLeft');
    assert.equal(tab('activities').props['aria-selected'], true, 'ok tuşları sekmeler arasında döner');
  } finally { view.unmount(); delete globalThis[CLIENT_STATE]; }
});

test('iç içe pencerelerde Escape yalnızca üst pencereyi kapatır; portal tarih seçicide Tab içeride kalır', async () => {
  const { useModalFocusTrap } = await import('../src/hooks/useModalFocusTrap.js');
  const listeners = new Set(), closed = [];
  const element = () => ({ attributes: {}, isConnected: true, offsetParent: {},
    setAttribute(name, value) { this.attributes[name] = value; }, removeAttribute(name) { delete this.attributes[name]; },
    getAttribute(name) { return this.attributes[name]; }, focus() { document.activeElement = this; },
    querySelectorAll() { return []; }, contains(active) { return active === this; } });
  const opener = element();
  globalThis.document = { activeElement: opener, addEventListener(type, fn) { listeners.add(fn); }, removeEventListener(type, fn) { listeners.delete(fn); } };
  function Trap(props) { useModalFocusTrap(props); return null; }
  const parentElement = element(), childElement = element();
  const parent = mountComponent(Trap, { containerRef: { current: parentElement }, initialFocusRef: { current: parentElement }, onClose: () => closed.push('parent') });
  const child = mountComponent(Trap, { containerRef: { current: childElement }, initialFocusRef: { current: childElement }, onClose: () => closed.push('child') });
  const press = (key) => { const event = { key, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } }; for (const handler of listeners) handler(event); return event; };
  try {
    press('Escape'); assert.deepEqual(closed, ['child']);
    child.unmount();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(document.activeElement, parentElement);
    const portal = element(), first = element(), last = element();
    portal.setAttribute('data-modal-owner', parentElement.getAttribute('data-focus-scope'));
    portal.querySelectorAll = () => [first, last]; portal.contains = () => true;
    last.closest = () => portal; document.activeElement = last;
    assert.equal(press('Tab').defaultPrevented, true); assert.equal(document.activeElement, first);
    press('Escape'); assert.deepEqual(closed, ['child', 'parent']);
  } finally { parent.unmount(); await new Promise((resolve) => setTimeout(resolve, 0)); delete globalThis.document; }
});
