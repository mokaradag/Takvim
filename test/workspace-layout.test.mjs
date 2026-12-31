import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import postcss from 'postcss';
import { CLIENT_STATE, findElement, mountComponent } from './helpers/clientComponentHarness.mjs';

const { contentClassName, navigationItems } = await import('../src/components/shell/navigation.js');
const { DashboardView } = await import('../src/features/dashboard/DashboardView.jsx');
const { ReportsView } = await import('../src/features/reports/ReportsView.jsx');
const { TaskActivitiesView } = await import('../src/features/reports/activities/TaskActivitiesView.jsx');
const { ActivityLedger } = await import('../src/features/reports/activities/ActivityLedger.jsx');
const { ScheduleRequestsView } = await import('../src/features/schedule-change/ScheduleRequestsView.jsx');
const { RequestDesk } = await import('../src/features/schedule-change/RequestDesk.jsx');
const { RequestTable } = await import('../src/features/schedule-change/RequestList.jsx');
const { AssignmentCoordinationView } = await import('../src/features/assignment-coordination/AssignmentCoordinationView.jsx');
const { StickyTop } = await import('../src/components/StickyTop.jsx');
const { DateRangeFilter } = await import('../src/components/DateRangeFilter.jsx');
const { TaskOrganizationFilterProvider } = await import('../src/features/tasks/TaskOrganizationFilterContext.jsx');
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const css = postcss.parse(['features', 'requests', 'reports'].map((name) => read(`src/app/styles/${name}.css`)).join('\n'));
function declaration(selector, property) {
  let value;
  css.walkRules(selector, (rule) => rule.walkDecls(property, (decl) => { value = decl.value; }));
  return value;
}
function state(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  globalThis[CLIENT_STATE] = { workspace: { tasks: [], projects: [], wbs: [] }, tasks: [], projects: [], wbs: [], people: [], calendars: [], session: { dataMode: 'demo' }, currentUser: {}, scheduleRequests: [] };
  t.after(() => { delete globalThis[CLIENT_STATE]; });
}

test('Ana sayfa ve Raporlar süzgeç, sekme ve sayfa seçimini tek sabit alanda tutar; dar ya da kısa görünümde alan sayfayla kayar', (t) => {
  state(t);
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  globalThis.document = new EventTarget();
  t.after(() => {
    if (previousDocument) Object.defineProperty(globalThis, 'document', previousDocument);
    else delete globalThis.document;
  });
  const home = mountComponent(DashboardView, {});
  const top = findElement(home.output, (node) => node.type === StickyTop);
  assert.equal(findElement(top, (node) => node.type === DateRangeFilter).props.sticky, true, 'alan çözülünce süzgeç tek başına üstte kalır');
  assert.equal(typeof findElement(top, (node) => node.type === 'div' && node.ref).ref, 'function', 'sayfa başı aynı alana çizilir');
  home.unmount();
  const reports = mountComponent(ReportsView, {});
  const bar = findElement(findElement(reports.output, (node) => node.type === StickyTop), (node) => node.props?.className === 'report-bar');
  // Sekmeler ile dönem süzgeci aynı şerittedir; ikinci bir yapışkan katman ve ölçüm yoktur.
  assert.ok(findElement(bar, (node) => node.props?.role === 'tablist'));
  assert.equal(findElement(bar, (node) => node.type === DateRangeFilter).props.sticky, undefined);
  reports.unmount();
  const release = [];
  css.walkAtRules('media', (media) => media.walkRules('.page-top', (rule) => release.push([media.params, rule.toString()])));
  assert.equal(release.length, 1);
  assert.match(release[0][0], /width <= 900px.*height <= 620px/);
  assert.match(release[0][1], /display: contents/);
  const provider = mountComponent(TaskOrganizationFilterProvider, {});
  const context = provider.output.type._context;
  const previous = context._currentValue;
  context._currentValue = provider.output.props.value;
  const filter = mountComponent(DateRangeFilter, { sticky: true, value: { preset: 'all' }, onChange() {} });
  t.after(() => { filter.unmount(); provider.unmount(); context._currentValue = previous; });
  assert.ok(filter.output.props.className.split(' ').includes('workspace-sticky'));
  assert.equal(declaration('.workspace-sticky', 'position'), 'sticky');
  assert.equal(declaration('.workspace-sticky', 'top'), '0');
});

test('plan görünümlerinin sekmeleri kaydırılan içeriğin dışında durur', () => {
  const shell = read('src/components/shell/AppShell.jsx');
  const tabs = shell.indexOf('<PlanViewTabs');
  assert.ok(tabs > 0 && tabs < shell.indexOf('className={contentClassName('), 'sekme şeridi içerikle birlikte kaymaz');
  assert.equal(declaration('.workspace-sticky', 'position'), 'sticky');
  assert.equal(declaration('.project-workspace-page', 'overflow'), undefined);
});

test('Görev Hareketleri yalnız etkin paneli esnetir ve satırlar için kaydırma payı ayırır', (t) => {
  state(t);
  const reports = mountComponent(ReportsView, {});
  t.after(() => reports.unmount());
  findElement(reports.output, (node) => node.props?.id === 'report-tab-activities').props.onClick();
  reports.render();
  assert.equal(reports.output.props['data-report-tab'], 'activities');
  assert.equal(findElement(reports.output, (node) => node.props?.id === 'report-panel-analysis').props.hidden, true);
  assert.equal(findElement(reports.output, (node) => node.props?.id === 'report-panel-activities').props.hidden, false);
  globalThis[CLIENT_STATE].session = { dataMode: 'actual' };
  const scope = mountComponent(TaskActivitiesView, {});
  t.after(() => scope.unmount());
  const filters = mountComponent(scope.output.type, scope.output.props);
  t.after(() => filters.unmount());
  const view = mountComponent(filters.output.type, filters.output.props);
  t.after(() => view.unmount());
  const region = findElement(view.output, (node) => node.props?.role === 'region');
  assert.equal(region.props.tabIndex, 0);
  assert.ok(region.props.className.split(' ').includes('activity-scroll'));
  assert.equal(declaration('.activity-scroll', 'overflow'), 'auto');
  assert.equal(declaration('.activity-scroll', 'min-height'), 'var(--workspace-scroll-min)');
  // Kabuk içerik sınıfını gezinme KİMLİĞİNDEN üretir; rapor sayfasının kimliği
  // `rapor`'dur. Bağ kopar da sınıf başka bir adla üretilirse aşağıdaki CSS
  // kuralı hiçbir öğeyle eşleşmez ve tablo boş alan bırakır. Bu yüzden kimlik
  // ve seçici ayrı ayrı değil, kabuğun GERÇEK üreticisiyle birlikte denetlenir.
  const reportsNavItem = navigationItems().find((item) => item.id === 'rapor');
  assert.ok(reportsNavItem, 'rapor gezinme öğesi bulunmalıdır');
  assert.ok(contentClassName(reportsNavItem.id).split(' ').includes('content-rapor'));
  assert.match(read('src/components/shell/AppShell.jsx'), /className=\{contentClassName\(view\)\}/);
  assert.match(read('src/app/globals.css'), /\.content\s*\{[^}]*overflow:\s*auto/s);
  assert.notEqual(declaration('.content-rapor:has([data-report-tab="activities"])', 'overflow'), 'hidden');
  assert.equal(declaration('.activity-day > h3', 'position'), 'sticky');
  assert.equal(declaration('.activity-ledger thead th', 'position'), 'sticky');
  assert.equal(declaration('.activity-ledger', 'border-collapse'), 'separate');
  assert.equal(declaration('.reports-module > [hidden],\n.report-bar > [hidden]', 'display'), 'none');
});

test('Talepler bütün sekmelerinde Görev Hareketleri ile aynı tema tablosunu korur', (t) => {
  state(t);
  globalThis[CLIENT_STATE].session = { dataMode: 'actual' };
  const requests = mountComponent(ScheduleRequestsView, {});
  const activities = mountComponent(ActivityLedger, { items: [], columns: [], onOpenHistory() {} });
  t.after(() => { requests.unmount(); activities.unmount(); });
  const tabs = findElement(requests.output, (node) => node.props?.role === 'tablist').props.children;
  for (const tab of tabs) {
    tab.props.onClick(); requests.render();
    // Atama Koordinasyonu sekmesi kendi sorgusunu taşır; liste ve tablo dört
    // sekmede de aynı ortak yüzeydedir.
    assert.ok(findElement(requests.output, (node) => [RequestDesk, AssignmentCoordinationView].includes(node.type)));
  }
  const coordination = mountComponent(AssignmentCoordinationView, {});
  t.after(() => coordination.unmount());
  const desk = findElement(coordination.output, (node) => node.type === RequestDesk);
  const table = mountComponent(RequestTable, { rows: [], columns: desk.props.columns });
  t.after(() => table.unmount());
  assert.ok(findElement(table.output, (node) => node.type === 'table').props.className.split(' ').includes('enterprise-table'));
  assert.ok(findElement(activities.output, (node) => node.type === 'table').props.className.split(' ').includes('enterprise-table'));
  // Tablo başlığı ortak kurumsal başlık belirtecini, seçim dili ise kurumsal mavi
  // seçim belirteçlerini kullanır; vurgu ailesi değişse de tablo dili değişmez.
  assert.equal(declaration('.enterprise-table thead th', 'background'), 'var(--table-head-bg)');
  assert.equal(declaration('.enterprise-table thead th', 'color'), 'var(--table-head-fg)');
  assert.equal(declaration('.request-tabs button[aria-selected="true"]', 'border-bottom-color'), 'var(--selection-line)');
  assert.equal(declaration('.request-tabs button[aria-selected="true"]', 'color'), 'var(--selection-ink)');
  assert.equal(declaration('.enterprise-table tbody tr:hover, .enterprise-table tbody tr:focus-within', 'background'), 'var(--enterprise-hover)');
  assert.match(declaration('.requests-view, .reports-module', '--enterprise-selected'), /var\(--selection-line\).*var\(--bg-elev\)/);
});
