import assert from 'node:assert/strict';
import test from 'node:test';
import React, { useState } from 'react';
import { button, click, columnFilter, enter, key, mountDom } from './helpers/clientDomHarness.mjs';
import { dateMatchesFilter } from '../src/components/dateMatchesFilter.js';
import { calendarMonthLabel, todayIso } from '../src/components/datePickerCalendar.js';
import { addDays, fmtISO, setAppDateDisplayFormat } from '../src/scheduling/dates/index.js';
import { filterState, tasks } from './helpers/columnFilterFixtures.mjs';
const { parseDisplayDate } = await import('../src/components/dateInputFormat.js');
const { DateFilterableTH } = await import('../src/components/DateFilterableTH.jsx');
const { FilterableTH } = await import('../src/components/ui-extras.jsx');

function FilterTable({ generic = false, initialFilter = null, dates = ['2026-09-10', '2026-09-20'] }) {
  const [filter, setFilter] = useState(initialFilter);
  const Header = generic ? FilterableTH : DateFilterableTH;
  return React.createElement(
    'table',
    null,
    React.createElement(
      'thead',
      null,
      React.createElement(
        'tr',
        null,
        React.createElement(Header, {
          label: 'Tarih',
          filterType: 'date',
          filter,
          onFilter: setFilter
        })
      )
    ),
    React.createElement(
      'tbody',
      null,
      dates
        .filter((date) => dateMatchesFilter(date, filter))
        .map((date) =>
          React.createElement('tr', { key: date }, React.createElement('td', null, date))
        )
    )
  );
}

function selectDay(iso, inputIndex = 0) {
  const shell = document.querySelectorAll('.col-filter-pop .date-input-shell')[inputIndex];
  click(button('Takvimden tarih seç', shell));
  const panel = document.querySelector('.date-picker-panel');
  assert.ok(panel, 'Takvim açılmalıdır');
  const month = `${iso.slice(0, 7)}-01`;
  const targetLabel = calendarMonthLabel(month);
  for (let count = 0; panel.querySelector('strong').textContent !== targetLabel; count++) {
    assert.ok(count < 120, 'Hedef aya ulaşılmalıdır');
    const current = parseDisplayDate(`1 ${panel.querySelector('strong').textContent}`);
    click(button(current < month ? 'Sonraki ay' : 'Önceki ay', panel));
    assert.ok(panel.isConnected, 'Ay gezinmesi üst süzgeci kapatmamalıdır');
  }
  const dayLabel = `${Number(iso.slice(8))} ${targetLabel}`;
  click(button(dayLabel, panel));
  assert.ok(document.querySelector('.col-filter-pop'), 'Gün seçimi üst süzgeci kapatmamalıdır');
  assert.equal(
    document.querySelector('.date-picker-panel'),
    null,
    'Seçimden sonra yalnızca takvim kapanmalıdır'
  );
  assert.equal(parseDisplayDate(shell.querySelector('input').value), iso);
  assert.equal(document.activeElement, shell.querySelector('input'));
}

for (const generic of [false, true])
  test(`${generic ? 'Genel' : 'Tarih'} sütun süzgeci takvim seçimini Uygula işlemine kadar korur`, () => {
    const view = mountDom(FilterTable, { generic });
    try {
      click(columnFilter('Tarih'));
      click(button('Önce'));
      selectDay(todayIso());
      assert.equal(document.querySelectorAll('tbody tr').length, 2);
      click(button('Uygula'));
      assert.equal(
        document.querySelector('tbody').textContent,
        ['2026-09-10', '2026-09-20'].filter((day) => day <= todayIso()).join('')
      );
    } finally {
      view.unmount();
    }
  });

for (const generic of [false, true]) {
  for (const [mode, from, to, expected] of [
    ['Önce', '2026-09-15', null, '2026-09-10'],
    ['Sonra', '2026-09-15', null, '2026-09-20'],
    ['Arası', '2026-09-10', '2026-09-20', '2026-09-102026-09-20'],
    ['Arası', '2026-09-20', '2026-09-20', '2026-09-20']
  ])
    test(`${generic ? 'Genel' : 'Tarih'} süzgecinde ${mode} tarihleri ve kapsanan uçlar uygulanır, Temizle geri alır (${from})`, () => {
      const view = mountDom(FilterTable, { generic });
      try {
        click(columnFilter('Tarih'));
        click(button(mode));
        selectDay(from);
        if (to) selectDay(to, 1);
        click(button('Uygula'));
        assert.equal(document.querySelector('tbody').textContent, expected);
        const anchor = columnFilter('Tarih');
        assert.equal(document.activeElement, anchor);
        assert.ok(anchor.classList.contains('has-filter'));
        click(anchor);
        click(button('Temizle'));
        assert.equal(document.querySelectorAll('tbody tr').length, 2);
        assert.ok(!columnFilter('Tarih').classList.contains('has-filter'));
      } finally {
        view.unmount();
      }
    });

  test(`${generic ? 'Genel' : 'Tarih'} süzgeci iç içe Escape, odak ve dış tıklamayı korur`, () => {
    const view = mountDom(FilterTable, { generic });
    try {
      const anchor = columnFilter('Tarih');
      click(anchor);
      click(button('Önce'));
      click(button('Takvimden tarih seç'));
      assert.equal(document.activeElement, document.querySelector('.date-picker-panel'));
      assert.equal(key('Escape').defaultPrevented, true);
      assert.ok(document.querySelector('.col-filter-pop'));
      assert.equal(document.querySelector('.date-picker-panel'), null);
      assert.equal(document.activeElement, document.querySelector('.date-input-shell input'));
      key('Escape');
      assert.equal(document.querySelector('.col-filter-pop'), null);
      assert.equal(document.activeElement, anchor);
      click(anchor);
      click(button('Önce'));
      click(button('Takvimden tarih seç'));
      click(document.body);
      assert.equal(document.querySelector('.col-filter-pop'), null);
      assert.equal(document.querySelector('.date-picker-panel'), null);
    } finally {
      view.unmount();
    }
  });

  test(`${generic ? 'Genel' : 'Tarih'} süzgeci elle tarihi okur, geçersiz taslağı reddeder ve hızlı ayarı uygular`, () => {
    const view = mountDom(FilterTable, { generic });
    try {
      setAppDateDisplayFormat('dd/mm/yyyy');
      click(columnFilter('Tarih'));
      click(button('Önce'));
      const input = document.querySelector('.date-input-shell input');
      enter(input, '31/02/2026');
      key('Enter');
      assert.equal(input.getAttribute('aria-invalid'), 'true');
      enter(input, '15/09/2026');
      // Uygula tıklamasındaki bulanıklık, taslağı uygulamadan önce işler.
      click(button('Uygula'));
      assert.equal(document.querySelector('tbody').textContent, '2026-09-10');
      click(columnFilter('Tarih'));
      click(button('Hızlı'));
      click(button('Bugün'));
      click(button('Uygula'));
      assert.equal(
        document.querySelectorAll('tbody tr').length,
        ['2026-09-10', '2026-09-20'].filter((day) => day === todayIso()).length
      );
      click(columnFilter('Tarih'));
      click(button('Temizle'));
      assert.equal(document.querySelectorAll('tbody tr').length, 2);
    } finally {
      view.unmount();
      setAppDateDisplayFormat('pattern');
    }
  });
}

const { TasksView } = await import('../src/features/tasks/TasksView.jsx');
const { KpiTaskModal } = await import('../src/features/dashboard/KpiTaskModal.jsx');
const { TaskOrganizationFilterProvider } = await import(
  '../src/features/tasks/TaskOrganizationFilterContext.jsx'
);
const { DateInput } = await import('../src/components/DateInput.jsx');

test('iç tarih seçicisinden ileri sekme üst paneldeki hedefi kaydırarak görünür kılabilir', () => {
  const cikis = React.createRef();
  function TarihGirdisi() {
    const [value, setValue] = useState('2026-09-15');
    return React.createElement(React.Fragment, null,
      React.createElement(DateInput, { value, onChange: setValue, allowEmpty: false, pickerTabExitRef: cikis }),
      React.createElement('button', { ref: cikis }, 'İptal')
    );
  }
  const view = mountDom(TarihGirdisi);
  try {
    click(button('Takvimden tarih seç'));
    const panel = document.querySelector('.date-picker-panel');
    assert.ok(panel);
    const son = button('Bugün', panel);
    // JSDOM yerleşim ölçmez; sınırdaki denetimin çizildiğini belirtiriz.
    son.getClientRects = () => [{}];
    son.focus();
    const hedef = cikis.current;
    const odaklan = hedef.focus.bind(hedef);
    const cagrilar = [];
    hedef.focus = (...args) => { cagrilar.push(args); odaklan(...args); };
    assert.equal(key('Tab', son).defaultPrevented, true);
    assert.equal(document.activeElement, hedef);
    assert.equal(document.querySelector('.date-picker-panel'), null);
    assert.ok(cagrilar.length > 0);
    assert.notEqual(cagrilar[0][0]?.preventScroll, true, 'Odak hedefini görünür kılan kaydırma engellenmemeli.');
  } finally {
    view.unmount();
  }
});

function TasksScreen() {
  return React.createElement(
    TaskOrganizationFilterProvider,
    null,
    React.createElement(TasksView)
  );
}

for (const label of ['Başlangıç', 'Bitiş', 'Termin']) {
  test(`Liste ${label} takvim süzgeci gerçek satırları daraltır`, () => {
    const view = mountDom(TasksScreen, {}, filterState());
    try {
      click(columnFilter(label));
      click(button('Arası'));
      selectDay('2026-09-10');
      selectDay('2026-09-20', 1);
      click(button('Uygula'));
      const rows = [...document.querySelectorAll('tbody tr')].map((row) => row.textContent);
      const expected =
        label === 'Başlangıç'
          ? ['Çizelgesiz görev', 'Sıfır süreli görev']
          : label === 'Bitiş'
            ? ['Çizelgesiz görev', 'Gama görevi', 'Sıfır süreli görev']
            : ['Alfa görevi', 'Çizelgesiz görev', 'Beta görevi', 'Sıfır süreli görev'];
      assert.equal(rows.length, expected.length);
      for (const name of expected)
        assert.ok(
          rows.some((row) => row.includes(name)),
          name
        );
      click(columnFilter(label));
      click(button('Temizle'));
      assert.equal(document.querySelectorAll('tbody tr').length, tasks.length);
    } finally {
      view.unmount();
    }
  });
}

for (const category of ['Toplam Görev', 'Tamamlanan', 'Devam eden', 'Yapılacak', 'Geciken']) {
  test(`${category} KPI penceresi tarihleri, odak tuzağı ve Escape sırasını korur`, (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 10, 5, 12) });
    let closed = 0;
    const data = tasks.filter(
      (task) =>
        category === 'Toplam Görev' ||
        (category === 'Tamamlanan'
          ? task.status === 'done'
          : category === 'Devam eden'
            ? task.status === 'in_progress'
            : category === 'Geciken'
              ? task.status !== 'done' && task.targetFinish < todayIso()
              : task.status === 'todo')
    );
    const view = mountDom(
      KpiTaskModal,
      {
        title: category,
        tasks: data,
        onClose() {
          closed++;
        },
        onOpenTask() {}
      },
      filterState()
    );
    try {
      for (const label of ['Başlangıç', 'Bitiş', 'Termin']) {
        click(columnFilter(label));
        click(button('Arası'));
        selectDay('2026-09-10');
        selectDay('2026-09-20', 1);
        click(button('Uygula'));
        const field =
          label === 'Başlangıç'
            ? 'plannedStart'
            : label === 'Bitiş'
              ? 'plannedFinish'
              : 'targetFinish';
        const expected = data.filter(
          (task) => task[field] >= '2026-09-10' && task[field] <= '2026-09-20'
        );
        assert.equal(document.querySelectorAll('tbody tr').length, expected.length);
        for (const task of expected)
          assert.ok(document.querySelector('tbody').textContent.includes(task.task));
        click(columnFilter(label));
        click(button('Temizle'));
        assert.equal(document.querySelectorAll('tbody tr').length, data.length);
      }
      const label = 'Başlangıç';
      const anchor = columnFilter(label);
      click(anchor);
      click(button('Önce'));
      click(button('Takvimden tarih seç'));
      const panel = document.querySelector('.date-picker-panel');
      assert.equal(
        panel.getAttribute('data-modal-owner'),
        document.querySelector('.kpi-task-modal').getAttribute('data-focus-scope')
      );
      const last = [...panel.querySelectorAll('button')].at(-1);
      last.focus();
      key('Tab');
      assert.equal(document.activeElement, panel.querySelector('button'));
      key('Tab', document.activeElement, { shiftKey: true });
      assert.equal(document.activeElement, last);
      key('Escape');
      assert.equal(closed, 0);
      assert.ok(document.querySelector('.col-filter-pop'));
      key('Escape');
      assert.equal(closed, 0);
      assert.equal(document.activeElement, anchor);
      key('Escape');
      assert.equal(closed, 1);
    } finally {
      view.unmount();
    }
  });
}

function SeparatePickers() {
  const [value, setValue] = useState('2026-09-10');
  return React.createElement(
    React.Fragment,
    null,
    React.createElement(FilterTable),
    React.createElement(DateInput, { value, onChange: setValue, ariaLabel: 'Bağımsız tarih' })
  );
}

test('Başka tarih girdisinin portalı üst süzgecin içi sayılmaz; bağımsız alan klavyeyle çalışır', () => {
  const view = mountDom(SeparatePickers);
  try {
    click(columnFilter('Tarih'));
    click(button('Önce'));
    const separate = document.querySelector('[aria-label="Bağımsız tarih"]');
    click(button('Takvimden tarih seç', separate.parentElement));
    assert.equal(document.querySelector('.col-filter-pop'), null);
    assert.ok(document.querySelector('.date-picker-panel'));
    key('Escape');
    assert.equal(document.activeElement, separate);
    key('ArrowDown', separate, { altKey: true });
    const panel = document.querySelector('.date-picker-panel');
    const day = button('15 Eylül 2026', panel);
    click(day);
    assert.equal(parseDisplayDate(separate.value), '2026-09-15');
  } finally {
    view.unmount();
  }
});

test('Süzgeç ve takvim açılıp kapanınca yerel dinleyiciler temizlenir', () => {
  const registrations = new Map();
  const restores = [];
  for (const target of [document, window]) {
    const add = target.addEventListener;
    const remove = target.removeEventListener;
    const active = new Set();
    registrations.set(target, active);
    target.addEventListener = function (type, listener, options) {
      if (['mousedown', 'keydown', 'scroll', 'resize'].includes(type)) active.add(listener);
      return add.call(this, type, listener, options);
    };
    target.removeEventListener = function (type, listener, options) {
      active.delete(listener);
      return remove.call(this, type, listener, options);
    };
    restores.push(() => {
      target.addEventListener = add;
      target.removeEventListener = remove;
    });
  }
  const view = mountDom(FilterTable);
  try {
    for (let i = 0; i < 3; i++) {
      click(columnFilter('Tarih'));
      click(button('Önce'));
      click(button('Takvimden tarih seç'));
      key('Escape');
      key('Escape');
    }
  } finally {
    view.unmount();
    restores.forEach((restore) => restore());
  }
  for (const active of registrations.values()) assert.equal(active.size, 0);
});

const { DashboardView } = await import('../src/features/dashboard/DashboardView.jsx');
function DashboardScreen(props) {
  return React.createElement(
    TaskOrganizationFilterProvider,
    null,
    React.createElement(DashboardView, props)
  );
}

/** Sayı kartına basmak ayrıntı penceresini doğrudan açar. */
function openNumberCard(name) {
  const card = [...document.querySelectorAll('.number-card')].find((node) => node.querySelector('.number-card-label').textContent.trim() === name);
  assert.ok(card, `${name} kartı bulunmalıdır`);
  click(card);
}

for (const [category, initial, filtered] of [
  ['Toplam Görev', 5, 2],
  ['Tamamlanan', 2, 1],
  ['Devam eden', 1, 0],
  ['Yapılacak', 1, 0],
  ['Geciken', 1, 1]
])
  test(`Özet ${category} kartından açılan ayrıntı penceresi tarih süzgecini kullanır`, () => {
    const today = todayIso();
    const data = ['done', 'done', 'in_progress', 'todo', 'todo'].map((status, index) => ({
      ...tasks[0],
      id: String(index),
      task: `Özet görevi ${index}`,
      status,
      plannedStart: today,
      plannedFinish: today,
      targetFinish: fmtISO(addDays(today, [0, 3, 1, 2, -1][index])),
      actualFinish: status === 'done' ? today : null
    }));
    const view = mountDom(DashboardScreen, { focusPreference: 'projects', layout: 'projects:counts' }, filterState(data));
    try {
      openNumberCard(category === 'Toplam Görev' ? 'Toplam görev' : category);
      assert.equal(
        document.querySelector('.kpi-task-modal h2').textContent,
        category === 'Toplam Görev' ? 'Toplam görev' : category
      );
      assert.equal(document.querySelectorAll('.kpi-task-modal tbody tr').length, initial);
      const dateLabel = 'Termin';
      click(columnFilter(dateLabel));
      click(button('Önce'));
      selectDay(today);
      click(button('Uygula'));
      assert.equal(document.querySelectorAll('.kpi-task-modal tbody tr').length, filtered);
      click(columnFilter(dateLabel));
      click(button('Temizle'));
      assert.equal(document.querySelectorAll('.kpi-task-modal tbody tr').length, initial);
    } finally {
      view.unmount();
    }
  });

for (const modal of [false, true])
  test(`${modal ? 'KPI' : 'Liste'} tarih süzgeci sayfayı sıfırlar ve Temizle tüm sayfaları geri getirir`, () => {
    const data = Array.from({ length: 105 }, (_, index) => ({
      ...tasks[0],
      id: String(index),
      task: `Sayfalı görev ${index}`,
      targetFinish: index < 100 ? '2026-09-10' : '2026-09-20'
    }));
    const Component = modal ? KpiTaskModal : TasksScreen;
    const props = modal
      ? {
          title: 'Sayfalı görevler',
          tasks: data,
          onClose() {},
          onOpenTask() {}
        }
      : {};
    const view = mountDom(Component, props, filterState(data));
    try {
      click(button('Sonraki görev sayfası'));
      assert.equal(document.querySelectorAll('tbody tr').length, 5);
      click(columnFilter('Termin'));
      click(button('Önce'));
      selectDay('2026-09-15');
      click(button('Uygula'));
      assert.equal(document.querySelectorAll('tbody tr').length, 100);
      assert.equal(document.querySelector('.task-table-pagination'), null, 'tek sayfada gezinme gösterilmez');
      click(columnFilter('Termin'));
      click(button('Temizle'));
      assert.ok(
        document.querySelector('.task-table-pagination').textContent.includes('Sayfa 1 / 2')
      );
      click(button('Sonraki görev sayfası'));
      assert.equal(document.querySelectorAll('tbody tr').length, 5);
    } finally {
      view.unmount();
    }
  });

for (const generic of [false, true])
  test(`${generic ? 'Genel' : 'Tarih'} aralık süzgeci ters bitişi ve geçersiz günü reddeder`, () => {
    const view = mountDom(FilterTable, { generic });
    try {
      click(columnFilter('Tarih'));
      click(button('Arası'));
      selectDay('2026-09-20');
      const to = document.querySelectorAll('.date-input-shell input')[1];
      enter(to, '10/09/2026');
      key('Enter');
      assert.equal(to.getAttribute('aria-invalid'), 'true');
      enter(to, '31/02/2026');
      key('Enter');
      assert.equal(to.getAttribute('aria-invalid'), 'true');
      selectDay('2026-09-20', 1);
      click(button('Uygula'));
      assert.equal(document.querySelector('tbody').textContent, '2026-09-20');
    } finally {
      view.unmount();
    }
  });

for (const generic of [false, true]) {
  for (const [mode, field, draft] of [
    ['Önce', 0, '31/02/2026'],
    ['Sonra', 0, '15/09'],
    ['Arası', 0, '21/09/2026'],
    ['Arası', 1, '09/09/2026'],
    ['Arası', 1, '31/02/2026']
  ])
    test(`${generic ? 'Genel' : 'Tarih'} ${mode} süzgeci ${field + 1}. geçersiz taslağı eski değerle uygulamaz (${draft})`, () => {
      const view = mountDom(FilterTable, {
        generic,
        initialFilter: { mode: 'range', from: '2026-09-10', to: '2026-09-20' }
      });
      try {
        click(columnFilter('Tarih'));
        click(button(mode));
        const input = document.querySelectorAll('.date-input-shell input')[field];
        enter(input, draft);
        click(button('Uygula'));
        assert.ok(document.querySelector('.col-filter-pop'), 'Geçersiz taslakta süzgeç açık kalmalıdır');
        assert.equal(document.querySelectorAll('tbody tr').length, 2);
        assert.equal(input.getAttribute('aria-invalid'), 'true');
        assert.equal(document.activeElement, input);
        enter(input, '15/09/2026');
        key('Enter');
        assert.equal(document.querySelectorAll('tbody tr').length, 2);
        click(button('Uygula'));
        assert.equal(document.querySelector('.col-filter-pop'), null);
        assert.equal(document.querySelectorAll('tbody tr').length, 1);
      } finally {
        view.unmount();
      }
    });

  test(`${generic ? 'Genel' : 'Tarih'} süzgeci kiplerden taşınan ters aralığı reddeder ve Temizle çalışır`, () => {
    const view = mountDom(FilterTable, { generic });
    try {
      click(columnFilter('Tarih'));
      click(button('Sonra'));
      enter(document.querySelector('.date-input-shell input'), '20/09/2026');
      click(button('Önce'));
      enter(document.querySelector('.date-input-shell input'), '10/09/2026');
      click(button('Arası'));
      click(button('Uygula'));
      assert.ok(document.querySelector('.col-filter-pop'));
      assert.equal(document.querySelectorAll('tbody tr').length, 2);
      click(button('Temizle'));
      assert.equal(document.querySelector('.col-filter-pop'), null);
      assert.equal(document.querySelectorAll('tbody tr').length, 2);
    } finally {
      view.unmount();
    }
  });
}

const { calendarTasks } = await import('./helpers/columnFilterFixtures.mjs');
const { getStatus } = await import('../src/scheduling/metrics/index.js');
for (const category of [null, 'Toplam Görev', 'Tamamlanan', 'Devam eden', 'Yapılacak', 'Geciken'])
  test(`${category || 'Liste'} geçen takvim dönemlerini tüm tarih sütunlarında uygular`, (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 10, 5, 12) });
    const status = { Tamamlanan: 'done', 'Devam eden': 'in_progress', Yapılacak: 'todo', Geciken: 'overdue' }[category];
    const data = status ? calendarTasks.filter((task) => getStatus(task).id === status) : calendarTasks;
    assert.ok(data.length, 'KPI başlangıç kümesi boş olmamalıdır');
    const view = mountDom(category ? KpiTaskModal : TasksScreen, category ? {
      title: category, tasks: data, onClose() {}, onOpenTask() {}
    } : {}, filterState(data));
    try {
      for (const [label, field] of [
        ['Başlangıç', 'plannedStart'], ['Bitiş', 'plannedFinish'], ['Termin', 'targetFinish']
      ])
        for (const [text, from, to] of [
          ['Geçen hafta', '2026-10-26', '2026-11-01'],
          ['Geçen ay', '2026-10-01', '2026-10-31']
        ]) {
          click(columnFilter(label));
          click(button('Hızlı'));
          click(button(text));
          assert.ok(button(text).classList.contains('active'));
          assert.equal(document.querySelectorAll('tbody tr').length, data.length, 'Uygula öncesi satırlar değişmemelidir');
          click(button('Uygula'));
          const expected = data.filter((task) => task[field] >= from && task[field] <= to);
          assert.equal(document.querySelectorAll('tbody tr').length, expected.length);
          for (const task of expected) assert.ok(document.querySelector('tbody').textContent.includes(task.task));
          click(columnFilter(label));
          assert.ok(button(text).classList.contains('active'), 'Seçili dönem yeniden açılınca korunmalıdır');
          click(button('Temizle'));
          assert.equal(document.querySelectorAll('tbody tr').length, data.length);
        }
    } finally {
      view.unmount();
    }
  });

const { useModalFocusTrap } = await import('../src/hooks/useModalFocusTrap.js');
function VisibilityTrap() {
  const containerRef = React.useRef(null);
  const initialFocusRef = React.useRef(null);
  useModalFocusTrap({ containerRef, initialFocusRef, onClose() {} });
  return React.createElement('div', { ref: containerRef },
    React.createElement('style', null, '.sinama-gizli { display: none; }'),
    React.createElement('div', { hidden: true }, React.createElement('button', null, 'Gizli ata')),
    React.createElement('button', { ref: initialFocusRef }, 'İlk görünür'),
    React.createElement('button', { hidden: true }, 'Gizli öge'),
    React.createElement('button', null, 'Son görünür'),
    React.createElement('div', { className: 'sinama-gizli' }, React.createElement('button', null, 'Sınıfla gizli')),
    React.createElement('div', { style: { display: 'none' } }, React.createElement('button', null, 'Biçemle gizli'))
  );
}

test('Odak tuzağı gizli ögeleri ve gizli ataların altındaki düğmeleri sekme sınırına almaz', () => {
  const view = mountDom(VisibilityTrap);
  try {
    click(button('Son görünür'));
    key('Tab');
    assert.equal(document.activeElement?.textContent, 'İlk görünür');
    key('Tab', document.activeElement, { shiftKey: true });
    assert.equal(document.activeElement?.textContent, 'Son görünür');
    for (const text of ['Gizli ata', 'Gizli öge', 'Sınıfla gizli', 'Biçemle gizli'])
      assert.equal(button(text).offsetParent, null, text);
  } finally {
    view.unmount();
  }
});

for (const generic of [false, true])
  for (const [from, to, expected] of [['10/09/2026', '', 2], ['', '10/09/2026', 1], ['', '', 2]])
    test(`${generic ? 'Genel' : 'Tarih'} süzgeci boş aralık uçlarının mevcut anlamını korur (${from}, ${to})`, () => {
      const view = mountDom(FilterTable, { generic });
      try {
        click(columnFilter('Tarih'));
        click(button('Arası'));
        const inputs = document.querySelectorAll('.date-input-shell input');
        enter(inputs[0], from);
        enter(inputs[1], to);
        click(button('Uygula'));
        assert.equal(document.querySelector('.col-filter-pop'), null);
        assert.equal(document.querySelectorAll('tbody tr').length, expected);
      } finally {
        view.unmount();
      }
    });

for (const dashboard of [false, true])
  for (const [now, preset, before, after] of [
    ['2026-11-08', 'Geçen hafta', 2, 3],
    ['2026-11-30', 'Geçen ay', 1, 4]
  ])
    test(`${dashboard ? 'Özet KPI' : 'Liste'} ${preset} süzgeci açıkken dönem sınırını yeniler`, (t) => {
      // Ana sayfa ve liste aynı İstanbul gece yarısında yeni döneme geçer.
      t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: new Date(`${now}T23:59:59+03:00`) });
      const view = mountDom(dashboard ? DashboardScreen : TasksScreen, dashboard ? { focusPreference: 'projects', layout: 'projects:counts' } : {}, filterState(calendarTasks));
      try {
        if (dashboard) {
          openNumberCard('Toplam görev');
        }
        click(columnFilter('Termin'));
        click(button(preset));
        click(button('Uygula'));
        assert.equal(document.querySelectorAll('tbody tr').length, before);
        React.act(() => t.mock.timers.tick(2000));
        assert.equal(document.querySelectorAll('tbody tr').length, after);
      } finally {
        view.unmount();
      }
    });

const { CalendarView } = await import('../src/features/calendar/CalendarView.jsx');
function CalendarScreen() {
  return React.createElement(TaskOrganizationFilterProvider, null, React.createElement(CalendarView, { t: {}, setTweak() {} }));
}

function openDateJump() {
  const trigger = button('Tarihe git');
  // JSDOM yerleşim yapmaz. Açma işlemi görünür bir araç çubuğu düğmesinden başlar.
  trigger.getBoundingClientRect = () => new window.DOMRect(120, 80, 110, 30);
  click(trigger);
}

test('Tarihe git penceresi kendi takvim seçimini ve Escape sırasını korur', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 10, 5, 12) });
  const view = mountDom(CalendarScreen, {}, filterState());
  try {
    openDateJump();
    click(button('Takvimden tarih seç'));
    click(button('Sonraki ay', document.querySelector('.date-picker-panel')));
    assert.ok(document.querySelector('.col-filter-pop'), 'Ay gezinmesi atlama penceresini kapatmamalıdır');
    click(button('10 Aralık 2026', document.querySelector('.date-picker-panel')));
    assert.ok(document.querySelector('.col-filter-pop'));
    click(button('Takvimden tarih seç'));
    key('Escape');
    assert.ok(document.querySelector('.col-filter-pop'));
    assert.equal(document.querySelector('.date-picker-panel'), null);
    click(button('Git'));
    assert.equal(document.querySelector('[aria-label="Ay"]').value, '11');
    assert.equal(document.querySelector('.col-filter-pop'), null);
    openDateJump();
    click(document.body);
    assert.equal(document.querySelector('.col-filter-pop'), null);
  } finally {
    view.unmount();
  }
});

for (const draft of ['31/02/2026', '10/12'])
  test(`Tarihe git geçersiz ${draft} taslağını önceki değerle uygulamaz ve düzeltmeye izin verir`, (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 10, 5, 12) });
    const view = mountDom(CalendarScreen, {}, filterState());
    try {
      openDateJump();
      const input = document.querySelector('.col-filter-pop .date-input-shell input');
      enter(input, draft);
      click(button('Git'));
      assert.ok(document.querySelector('.col-filter-pop'), 'Geçersiz taslakta atlama penceresi açık kalmalıdır');
      assert.equal(input.getAttribute('aria-invalid'), 'true');
      assert.equal(document.activeElement, input);
      assert.equal(document.querySelector('[aria-label="Ay"]').value, '10');
      enter(input, '10/12/2026');
      click(button('Git'));
      assert.equal(document.querySelector('.col-filter-pop'), null);
      assert.equal(document.querySelector('[aria-label="Ay"]').value, '11');
    } finally {
      view.unmount();
    }
  });

function TypedCalendar({ onCommit }) {
  const [value, setValue] = useState('2026-09-10');
  return React.createElement(React.Fragment, null,
    React.createElement(DateInput, {
      value, minDate: '2026-09-01', maxDate: '2026-10-31', ariaLabel: 'Yazılan tarih',
      onChange(next) { onCommit(next); setValue(next); }
    }),
    React.createElement('button', null, 'Sonraki alan')
  );
}

for (const method of ['enter', 'blur'])
  test(`Açık tarih seçici ${method === 'enter' ? 'Enter' : 'odak değişimi'} ile işlenen tarihin ayını ve seçimini gösterir`, () => {
    const changes = [];
    const view = mountDom(TypedCalendar, { onCommit: (date) => changes.push(date) });
    try {
      click(button('Takvimden tarih seç'));
      const panel = document.querySelector('.date-picker-panel');
      assert.equal(panel.querySelector('strong').textContent, 'Eylül 2026');
      const input = document.querySelector('[aria-label="Yazılan tarih"]');
      click(input);
      enter(input, '15/10/2026');
      if (method === 'enter') key('Enter', input);
      else React.act(() => button('Sonraki alan').focus());
      assert.ok(panel.isConnected, 'Elle tarih işlenirken açık seçici korunmalıdır');
      assert.equal(panel.querySelector('strong').textContent, 'Ekim 2026');
      assert.equal(button('15 Ekim 2026', panel).getAttribute('aria-pressed'), 'true');
      assert.equal(button('Sonraki ay', panel).disabled, true);
      assert.deepEqual(changes, ['2026-10-15']);
    } finally {
      view.unmount();
    }
  });

test('Açık seçici geçersiz veya sınır dışı taslakla ay değiştirmez; geçerli düzeltmeyi gösterir', () => {
  const changes = [];
  const view = mountDom(TypedCalendar, { onCommit: (date) => changes.push(date) });
  try {
    click(button('Takvimden tarih seç'));
    const panel = document.querySelector('.date-picker-panel');
    const input = document.querySelector('[aria-label="Yazılan tarih"]');
    for (const draft of ['31/02/2026', '01/11/2026']) {
      click(input);
      enter(input, draft);
      key('Enter', input);
      assert.equal(input.getAttribute('aria-invalid'), 'true');
      assert.equal(panel.querySelector('strong').textContent, 'Eylül 2026');
      assert.deepEqual(changes, []);
    }
    enter(input, '31/10/2026');
    key('Enter', input);
    assert.equal(panel.querySelector('strong').textContent, 'Ekim 2026');
    assert.equal(button('31 Ekim 2026', panel).getAttribute('aria-pressed'), 'true');
    assert.deepEqual(changes, ['2026-10-31']);
  } finally {
    view.unmount();
  }
});

for (const generic of [false, true]) test(`${generic ? 'Genel' : 'Tarih'} süzgecinde askı taslağı korur, uygulamaz ve Escape tuşunu almaz`, async () => {
  const { PopoversSuspended } = await import('../src/hooks/useModalFocusTrap.js');
  for (const initialFilter of [null, { mode: 'range', from: '2026-09-11', to: '2026-09-19' }]) {
    const tablo = ({ suspended }) => React.createElement(PopoversSuspended.Provider, { value: suspended },
      React.createElement(FilterTable, { generic, initialFilter }));
    const view = mountDom(tablo, { suspended: false });
    try {
      click(columnFilter('Tarih'));
      if (!initialFilter) click(button('Arası'));
      selectDay('2026-09-10');
      selectDay('2026-09-20', 1);
      view.render({ suspended: true });
      assert.equal(document.querySelector('.col-filter-pop'), null);
      assert.equal(key('Escape').defaultPrevented, false);
      view.render({ suspended: false });
      assert.equal(document.querySelector('.col-filter-pop'), null);
      assert.equal(document.querySelectorAll('tbody tr').length, initialFilter ? 0 : 2);
      click(columnFilter('Tarih'));
      assert.deepEqual([...document.querySelectorAll('.date-input-shell input')].map(input => parseDisplayDate(input.value)), ['2026-09-10', '2026-09-20']);
      click(button('Uygula'));
      assert.equal(document.querySelectorAll('tbody tr').length, 2);
    } finally {
      view.unmount();
    }
  }
});

for (const generic of [true, false]) test('yarım tarih askıda doğrulanmadan korunur • ' + (generic ? 'genel' : 'tarih'), async t => {
  const { PopoversSuspended } = await import('../src/hooks/useModalFocusTrap.js');
  const filter = { mode: 'range', from: '2026-09-11', to: '2026-09-19' };
  const Tablo = ({ suspended }) => React.createElement(PopoversSuspended.Provider, { value: suspended },
    React.createElement(FilterTable, { generic, initialFilter: filter }));
  const view = mountDom(Tablo, { suspended: false });
  t.after(view.unmount);
  click(columnFilter('Tarih'));
  const field = () => document.querySelector('.date-input-shell input');
  enter(field(), '25/12/2');
  view.render({ suspended: true });
  assert.equal(document.querySelector('.col-filter-pop'), null);
  view.render({ suspended: false });
  click(columnFilter('Tarih'));
  assert.equal(field().value, '25/12/2');
  assert.equal(field().validity.valid, false);
});

for (const generic of [true, false]) test('askıda dışarıdan temizlenen süzgeç eski aralığı açmaz • ' + (generic ? 'genel' : 'tarih'), async t => {
  const { PopoversSuspended } = await import('../src/hooks/useModalFocusTrap.js');
  const secili = { mode: 'range', from: '2026-09-11', to: '2026-09-19' };
  const Tablo = ({ suspended, filter }) => React.createElement(PopoversSuspended.Provider, { value: suspended },
    React.createElement('table', null, React.createElement('thead', null, React.createElement('tr', null,
      React.createElement(generic ? FilterableTH : DateFilterableTH, { label: 'Tarih', filterType: 'date', filter, onFilter: () => {} })))));
  const view = mountDom(Tablo, { filter: secili, suspended: false });
  t.after(view.unmount);
  click(columnFilter('Tarih'));
  assert.equal(document.querySelectorAll('.date-input-shell input').length, 2);
  view.render({ filter: secili, suspended: true });
  view.render({ filter: null, suspended: false });
  click(columnFilter('Tarih'));
  assert.ok(document.querySelector('.col-filter-pop'));
  assert.ok([...document.querySelectorAll('.date-input-shell input')].every(input => !input.value));
});
