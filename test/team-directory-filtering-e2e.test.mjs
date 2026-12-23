/**
 * Ekip sayfası süzgeç/sıralama — UÇTAN UCA davranış testleri.
 *
 * "Kurumsal ekip dizini" açılır listeleri ile tablo başlığı süzgeçlerinin TEK
 * bir durumu paylaştığı, hiyerarşinin bozulmadığı ve sıralamanın Türkçe yerel
 * ayarla çalıştığı doğrulanır. Test gerçek ilke modülünü, gerçek sütun
 * tanımlarını ve gerçek sayfayı çalıştırır.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

import { sortByColumn } from '../src/components/tableColumns.js';
import {
  UNASSIGNED_DIRECTORATE,
  applyOrgSelection,
  createEmptyOrgFilter,
  departmentKey,
  directorateKey,
  hasOrgSelection,
  matchesOrgFilter,
  orgKeyLabel,
  orgKeyParentLabel,
  orgLevelOptions,
  pruneOrgSelection,
  unitKey
} from '../src/domain/organization/organizationHierarchy.js';
import { peopleColumns } from '../src/features/team/teamColumns.js';
import { teamRows } from '../src/features/team/teamLoad.js';
import { TWEAK_DEFAULTS } from '../src/lib/tweaks-defaults.js';
import { button, click, columnFilter, enter, mountDom } from './helpers/clientDomHarness.mjs';

const { TeamView } = await import('../src/features/team/TeamView.jsx');

const read = (relativePath) => readFileSync(new URL(`../${relativePath}`, import.meta.url), 'utf8');

/** İki farklı direktörlükte AYNI ADLI müdürlük ve birim bilinçli olarak vardır. */
const PEOPLE = [
  person('900001', 'Çiğdem Arslan', 'Yazılım Direktörlüğü', 'Planlama Müdürlüğü', 'Bütçe Birimi', 'Uzman'),
  person('900002', 'Ahmet Öztürk', 'Yazılım Direktörlüğü', 'Planlama Müdürlüğü', 'Raporlama Birimi', 'Mühendis'),
  person('900003', 'Işıl Yaman', 'Yazılım Direktörlüğü', 'Test Müdürlüğü', 'Otomasyon Birimi', 'Mühendis'),
  person('900004', 'Zeki Bulut', 'Donanım Direktörlüğü', 'Planlama Müdürlüğü', 'Bütçe Birimi', 'Uzman'),
  person('900005', 'Ömer Kaya', 'Donanım Direktörlüğü', 'Üretim Müdürlüğü', 'Montaj Birimi', 'Teknisyen'),
  person('900006', 'Bora Şen', '', '', '', 'Danışman')
];

function person(employeeNo, name, directorate, department, unit, role) {
  return {
    id: employeeNo,
    employeeNo,
    name,
    role,
    team: unit,
    organization: { sector: 'Test Sektörü', directorate, department, unit }
  };
}

function row(personRecord, overrides = {}) {
  return { person: personRecord, total: 0, open: [], active: [], late: [], peak: 0, upcomingSort: '', ...overrides };
}

const COLUMNS = peopleColumns(createEmptyOrgFilter(), () => ({}));
const sortRows = (rows, sort) => sortByColumn(rows, COLUMNS, sort);

const ROWS = PEOPLE.map((item) => row(item));
const keyFor = (name, level) => {
  const target = PEOPLE.find((item) => item.name === name);
  return level === 'directorate' ? directorateKey(target) : level === 'department' ? departmentKey(target) : unitKey(target);
};

/* ── Tek durum, tek seçim ───────────────────────────────── */

test('kurumsal düzeyler tek seçimlidir ve tek durumda tutulur', () => {
  const empty = createEmptyOrgFilter();
  assert.deepEqual(empty, { directorate: '', department: '', unit: '' });
  assert.equal(hasOrgSelection(empty), false);

  const selection = applyOrgSelection(empty, 'directorate', 'Yazılım Direktörlüğü');
  assert.equal(selection.directorate, 'Yazılım Direktörlüğü');
  assert.equal(typeof selection.directorate, 'string', 'düzey başına yalnızca tek değer');
  assert.equal(hasOrgSelection(selection), true);

  // İkinci bir direktörlük seçmek öncekini DEĞİŞTİRİR, eklemez.
  const replaced = applyOrgSelection(selection, 'directorate', 'Donanım Direktörlüğü');
  assert.equal(replaced.directorate, 'Donanım Direktörlüğü');
});

test('tablo başlığından müdürlük seçimi üstteki direktörlük açılır listesini de günceller', () => {
  const departmentSelection = keyFor('Işıl Yaman', 'department');
  const selection = applyOrgSelection(createEmptyOrgFilter(), 'department', departmentSelection);

  // İki yönlü eşitleme: müdürlük seçildiğinde direktörlük de yansır.
  assert.equal(selection.directorate, 'Yazılım Direktörlüğü');
  assert.equal(selection.department, departmentSelection);
  assert.equal(orgKeyLabel(selection.department, 'department'), 'Test Müdürlüğü');
});

test('tablo başlığından birim seçimi müdürlük ve direktörlüğü birlikte doldurur', () => {
  const unitSelection = keyFor('Ömer Kaya', 'unit');
  const selection = applyOrgSelection(createEmptyOrgFilter(), 'unit', unitSelection);

  assert.equal(selection.directorate, 'Donanım Direktörlüğü');
  assert.equal(orgKeyLabel(selection.department, 'department'), 'Üretim Müdürlüğü');
  assert.equal(orgKeyLabel(selection.unit, 'unit'), 'Montaj Birimi');
});

test('bir düzeyi temizlemek diğer konumda da temizler', () => {
  let selection = applyOrgSelection(createEmptyOrgFilter(), 'unit', keyFor('Ömer Kaya', 'unit'));
  selection = applyOrgSelection(selection, 'department', '');
  assert.equal(selection.department, '');
  assert.equal(selection.unit, '', 'geçersiz kalan birim de temizlenmelidir');

  selection = applyOrgSelection(selection, 'directorate', '');
  assert.deepEqual(selection, createEmptyOrgFilter());
});

/* ── Hiyerarşik bütünlük ────────────────────────────────── */

test('direktörlük değişince geçersiz kalan müdürlük ve birim temizlenir', () => {
  const yazilim = applyOrgSelection(createEmptyOrgFilter(), 'unit', keyFor('Işıl Yaman', 'unit'));
  assert.equal(yazilim.directorate, 'Yazılım Direktörlüğü');

  const donanim = applyOrgSelection(yazilim, 'directorate', 'Donanım Direktörlüğü');
  assert.equal(donanim.directorate, 'Donanım Direktörlüğü');
  assert.equal(donanim.department, '', 'başka dala ait müdürlük açık kalmamalıdır');
  assert.equal(donanim.unit, '', 'başka dala ait birim açık kalmamalıdır');
});

test('müdürlük değişince geçersiz birim temizlenir', () => {
  const planlama = applyOrgSelection(createEmptyOrgFilter(), 'unit', keyFor('Çiğdem Arslan', 'unit'));
  const test_ = applyOrgSelection(planlama, 'department', keyFor('Işıl Yaman', 'department'));
  assert.equal(test_.unit, '');
  assert.equal(orgKeyLabel(test_.department, 'department'), 'Test Müdürlüğü');
});

test('gizli kalmış tutarsız seçim temizlenir', () => {
  const inconsistent = {
    directorate: 'Donanım Direktörlüğü',
    department: keyFor('Işıl Yaman', 'department'),
    unit: keyFor('Işıl Yaman', 'unit')
  };
  assert.deepEqual(pruneOrgSelection(inconsistent), {
    directorate: 'Donanım Direktörlüğü',
    department: '',
    unit: ''
  });
});

test('aynı adlı müdürlükler farklı direktörlüklerde karışmaz', () => {
  const yazilimPlanlama = keyFor('Çiğdem Arslan', 'department');
  const donanimPlanlama = keyFor('Zeki Bulut', 'department');
  assert.notEqual(yazilimPlanlama, donanimPlanlama, 'yol anahtarı üst kırılımı taşımalıdır');
  assert.equal(orgKeyLabel(yazilimPlanlama, 'department'), orgKeyLabel(donanimPlanlama, 'department'));

  const selection = applyOrgSelection(createEmptyOrgFilter(), 'department', yazilimPlanlama);
  const matched = PEOPLE.filter((item) => matchesOrgFilter(item, selection)).map((item) => item.name);
  assert.deepEqual(matched, ['Çiğdem Arslan', 'Ahmet Öztürk']);
  assert.equal(orgKeyParentLabel(yazilimPlanlama, 'department'), 'Yazılım Direktörlüğü');
});

test('seçenek listeleri üst seçime göre daralır', () => {
  const empty = createEmptyOrgFilter();
  assert.deepEqual(
    orgLevelOptions(PEOPLE, 'directorate', empty).map((option) => option.label),
    ['Direktörlük tanımsız', 'Donanım Direktörlüğü', 'Yazılım Direktörlüğü']
  );

  const yazilim = applyOrgSelection(empty, 'directorate', 'Yazılım Direktörlüğü');
  assert.deepEqual(
    orgLevelOptions(PEOPLE, 'department', yazilim).map((option) => option.label),
    ['Planlama Müdürlüğü', 'Test Müdürlüğü']
  );

  const planlama = applyOrgSelection(yazilim, 'department', keyFor('Çiğdem Arslan', 'department'));
  assert.deepEqual(
    orgLevelOptions(PEOPLE, 'unit', planlama).map((option) => option.label),
    ['Bütçe Birimi', 'Raporlama Birimi']
  );
});

test('direktörlüğü tanımsız personel birinci sınıf seçenek olarak kalır', () => {
  const selection = applyOrgSelection(createEmptyOrgFilter(), 'directorate', UNASSIGNED_DIRECTORATE);
  const matched = PEOPLE.filter((item) => matchesOrgFilter(item, selection)).map((item) => item.name);
  assert.deepEqual(matched, ['Bora Şen']);
});

/* ── Sıralama ───────────────────────────────────────────── */

test('personel adı Türkçe yerel ayarla sıralanır', () => {
  const sorted = sortRows(ROWS, { key: 'name', dir: 'asc' }).map((item) => item.person.name);
  assert.deepEqual(sorted, ['Ahmet Öztürk', 'Bora Şen', 'Çiğdem Arslan', 'Işıl Yaman', 'Ömer Kaya', 'Zeki Bulut']);

  const descending = sortRows(ROWS, { key: 'name', dir: 'desc' }).map((item) => item.person.name);
  assert.deepEqual(descending, [...sorted].reverse());
});

test('sayısal sütunlar sayısal olarak sıralanır', () => {
  const rows = [
    row(PEOPLE[0], { total: 9 }),
    row(PEOPLE[1], { total: 10 }),
    row(PEOPLE[2], { total: 2 })
  ];
  assert.deepEqual(sortRows(rows, { key: 'total', dir: 'asc' }).map((item) => item.total), [2, 9, 10]);
  assert.deepEqual(sortRows(rows, { key: 'total', dir: 'desc' }).map((item) => item.total), [10, 9, 2]);
});

test('eksik değerler yön ne olursa olsun sona gider', () => {
  const rows = [
    row(PEOPLE[0], { upcomingSort: '' }),
    row(PEOPLE[1], { upcomingSort: '2026-01-10|Görev' }),
    row(PEOPLE[2], { upcomingSort: '2026-02-01|Görev' })
  ];
  for (const dir of ['asc', 'desc']) {
    const sorted = sortRows(rows, { key: 'upcoming', dir });
    assert.equal(sorted[sorted.length - 1].person.name, 'Çiğdem Arslan', `eksik değer sonda kalmalı (${dir})`);
  }
});

test('eşit değerlerde ad ve sicil ile kararlı ikincil sıralama uygulanır', () => {
  const duplicated = [
    person('900101', 'Aynı Ad', 'D', 'M', 'B', 'Uzman'),
    person('900100', 'Aynı Ad', 'D', 'M', 'B', 'Uzman'),
    person('900099', 'Başka Ad', 'D', 'M', 'B', 'Uzman')
  ];
  const order = (people) => sortRows(teamRows({ people, tasks: [], projects: [], calendars: [], today: new Date(2026, 11, 22) }), { key: 'total', dir: 'desc' })
    .map((item) => item.person.employeeNo);
  assert.deepEqual(order(duplicated), order([...duplicated].reverse()), 'aynı değere sahip satırlar sıçramamalıdır');
  assert.deepEqual(order(duplicated), ['900100', '900101', '900099']);
});

test('sıralama kaynak veriyi değiştirmez', () => {
  const original = ROWS.map((item) => item.person.name);
  sortRows(ROWS, { key: 'name', dir: 'desc' });
  assert.deepEqual(ROWS.map((item) => item.person.name), original);
});

test('süzgeçleme kaynak kişi verisini değiştirmez', () => {
  const snapshot = JSON.stringify(PEOPLE);
  const selection = applyOrgSelection(createEmptyOrgFilter(), 'directorate', 'Yazılım Direktörlüğü');
  PEOPLE.filter((item) => matchesOrgFilter(item, selection));
  orgLevelOptions(PEOPLE, 'department', selection);
  assert.equal(JSON.stringify(PEOPLE), snapshot);
});

/* ── Sayfa davranışı ────────────────────────────────────── */

const gorev = (id, assignee, patch = {}) => ({
  id, task: `Görev ${id}`, projectId: 'p1', proje: 'Proje', status: 'todo', priority: 'medium', progress: 0, deps: [],
  assigneeIds: [assignee], sorumlu: [PEOPLE.find((item) => item.id === assignee).name], ...patch
});
const GOREVLER = [
  gorev('a', '900001', { status: 'in_progress', targetFinish: '2020-01-10' }),
  gorev('b', '900001'),
  gorev('c', '900003', { status: 'done' })
];

function mountTeam(t, { people = PEOPLE, tasks = GOREVLER, view = 'tablo' } = {}) {
  const state = {
    workspace: { tasks, people }, tasks, people, projects: [{ id: 'p1', name: 'Proje' }], calendars: [],
    currentUser: null, assignableProjects: [], assignmentScopeSicils: [], actions: { openTask() {}, saveTaskEdits: async () => ({ ok: true }) }
  };
  const mounted = mountDom(TeamView, { view, onViewChange() {} }, state);
  t.after(() => mounted.unmount());
  return mounted.host;
}
const names = (host) => [...host.querySelectorAll('.team-person-button b')].map((node) => node.textContent);
const trigger = (host, label) => {
  const node = host.querySelector(`[aria-label="${label} süzgeci"]`);
  return node.matches('button') ? node : node.querySelector('button');
};
const option = (text) => [...document.querySelectorAll('.col-filter-opt')].find((node) => node.textContent.trim().startsWith(text));

test('Ekip araç çubuğu ile sütun süzgeci aynı kurumsal seçimi değiştirir', (t) => {
  const host = mountTeam(t);
  // Kapsam seçilmeden direktörlükler gösterilir; tanımsız olan da kendi satırıyla.
  assert.equal(host.querySelectorAll('.team-directory tbody tr').length, 3);
  assert.match(host.querySelector('.team-directory').textContent, /Direktörlük tanımsız/);

  click(button('Yazılım Direktörlüğü', host.querySelector('.team-directory')));
  assert.deepEqual(names(host).sort(), ['Ahmet Öztürk', 'Işıl Yaman', 'Çiğdem Arslan'].sort());
  assert.match(trigger(host, 'Direktörlük').textContent, /Yazılım Direktörlüğü/);

  // Sütun başlığından birim seçimi müdürlüğü araç çubuğunda da doldurur.
  click(columnFilter('Birim', host));
  click(option('Otomasyon Birimi'));
  assert.deepEqual(names(host), ['Işıl Yaman']);
  assert.match(trigger(host, 'Müdürlük').textContent, /Test Müdürlüğü/);
  assert.match(trigger(host, 'Birim').textContent, /Otomasyon Birimi/);

  click(button('Filtreleri temizle', host));
  assert.equal(host.querySelectorAll('.team-directory tbody tr').length, 3);
  assert.equal(trigger(host, 'Birim').textContent.includes('Otomasyon'), false);
});

test('Ekip tablosunun her sütunu sıralanır ve süzülür', (t) => {
  const host = mountTeam(t, { people: PEOPLE.slice(0, 3) });
  const headings = [...host.querySelectorAll('.team-table .col-th')];
  assert.deepEqual(headings.map((node) => node.querySelector('.col-th-btn').textContent.trim()), [
    'Personel', 'Unvan', 'Direktörlük', 'Müdürlük', 'Birim', '8 haftalık yük', 'Açık', 'Devam', 'Geciken', 'Toplam', 'Yakın görevler'
  ]);
  for (const heading of headings) {
    assert.ok(heading.querySelector('.col-th-btn'), 'ada basmak sıralar');
    assert.ok(heading.querySelector('.col-th-filter'), 'huni süzgeci açar');
  }
  // Sicil personel adının altında görünmeye devam eder.
  assert.match(host.querySelector('.team-person-button small').textContent, /^9000\d\d$/);
});

test('hiç kimsede bilgisi olmayan kurumsal düzey tabloda boş sütun açmaz', (t) => {
  const people = PEOPLE.slice(0, 2).map((item) => ({ ...item, organization: {} }));
  const host = mountTeam(t, { people });
  const labels = [...host.querySelectorAll('.team-table .col-th-btn')].map((node) => node.textContent.trim());
  assert.equal(labels.includes('Direktörlük'), false);
  assert.equal(labels.includes('Müdürlük'), false);
  assert.ok(labels.includes('Birim'));
});

test('genel arama ve sütun süzgeci birlikte daraltır; temizleme ikisini de kaldırır', (t) => {
  const host = mountTeam(t, { people: PEOPLE.slice(0, 3) });
  const search = host.querySelector('[aria-label="Personel ara"]');
  enter(search, 'planlama');
  assert.deepEqual(names(host).sort(), ['Ahmet Öztürk', 'Çiğdem Arslan'].sort());

  click(columnFilter('Yakın görevler', host));
  enter(document.querySelector('.col-filter-pop input'), 'görev b');
  click(button('Uygula', document.querySelector('.col-filter-pop')));
  assert.deepEqual(names(host), ['Çiğdem Arslan']);

  click(button('Filtreleri temizle', host));
  assert.equal(names(host).length, 3);
  assert.equal(search.value, '');
});

test('uzun kadroda önce süzülür ve sıralanır, sonra sayfalanır', (t) => {
  const people = Array.from({ length: 95 }, (_, index) => person(String(910000 + index), `Kişi ${String(index).padStart(3, '0')}`, 'D', 'M', 'B', 'Uzman'));
  const host = mountTeam(t, { people, tasks: [{ ...gorev('z', '900001'), assigneeIds: ['910094'], sorumlu: ['Kişi 094'] }] });
  assert.equal(names(host).length, 80);
  assert.equal(names(host)[0], 'Kişi 094', 'en çok açık işi olan kişi sıranın sonunda da olsa ilk sayfadadır');
  click(button('Daha fazla göster (15)', host));
  assert.equal(names(host).length, 95);
  enter(host.querySelector('[aria-label="Personel ara"]'), 'kişi 09');
  assert.equal(names(host).length, 5);
});

test('Ekip görünümü varsayılan olarak yük haritasıdır', () => {
  assert.equal(TWEAK_DEFAULTS.teamView, 'harita');
});

test('paylaşılan sütun süzgeci tek seçimli türü destekler ve erişilebilir kalır', () => {
  const extras = read('src/components/ui-extras.jsx');
  assert.match(extras, /type === 'single'/);
  assert.match(extras, /role="radiogroup"/);
  assert.match(extras, /type="radio"/);
  // Tek seçimli süzgeç etkin göstergesi.
  assert.match(extras, /\(filterType === 'text' \|\| filterType === 'single'\)/);
});
