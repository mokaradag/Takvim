'use client';
import { useMemo, useRef, useState } from 'react';
import { Icons } from '../../../components/icons.jsx';
import { InfoButton } from '../../../components/ui-extras.jsx';
import { EmptyRow, useTableColumns } from '../../../components/useTableColumns.jsx';
import { useModalFocusTrap } from '../../../hooks/useModalFocusTrap.js';
import { useSelectedTask } from '../../../state/hooks/index.js';
import { sizeOf, widgetById } from '../homeLayout.js';
import { WIDGET_VIEWS } from './index.jsx';
import { HiddenRowsContext, useHome } from './parts.jsx';

/** Grafiğin tablosu; aynı sayılar, her sütunda sıralama ve süzgeçle. */
function DataTable({ rows, columns }) {
  const { today } = useHome();
  const table = useTableColumns(rows, columns, { referenceDay: today });
  return (
    <div className="widget-scroll" role="region" tabIndex={0} aria-label="Tablo">
      <table className="widget-table">
        <thead><tr>{columns.map((column) => table.heading(column.key))}</tr></thead>
        <tbody>
          {table.rows.map((row, index) => (
            <tr key={index}>{columns.map((column) => <td key={column.key} data-align={column.align}>{column.render ? column.render(row) : column.value(row)}</td>)}</tr>
          ))}
          {!table.rows.length && <EmptyRow table={table} columns={columns.length} />}
        </tbody>
      </table>
    </div>
  );
}

function Legend({ items }) {
  return <ul className="widget-legend">{items.map(([key, label]) => <li key={key}><i className={`viz-key ${key}`} aria-hidden="true" />{label}</li>)}</ul>;
}

/** Kartın altı: grafiğin açıklaması ve sığmayan satırların sayısı. */
function Foot({ legend, hidden, name, onMore }) {
  if (!legend && !hidden) return null;
  return (
    <footer className="widget-foot">
      {legend && <Legend items={legend} />}
      {hidden > 0 && <button type="button" className="widget-more" aria-label={`${name}: ${hidden} satır daha göster`} onClick={onMore}>{hidden} satır daha</button>}
    </footer>
  );
}

function useWidget(id) {
  const home = useHome();
  const view = WIDGET_VIEWS[id];
  const { select } = view;
  const model = useMemo(() => select(home), [select, home]);
  const resolve = (value) => (typeof value === 'function' ? value(model, home) : value);
  return { home, view, model, name: widgetById(id).name, finding: resolve(view.finding), about: resolve(view.about) };
}

function Tools({ id, name, about, view, table, onTable, onEnlarge }) {
  return (
    <span className="widget-tools">
      {about && <InfoButton title={name} size={16}><p>{about}</p></InfoButton>}
      {view.table && (
        <button type="button" aria-pressed={table} aria-label={`${name}: ${table ? 'grafiği' : 'tabloyu'} göster`} title={table ? 'Grafiği göster' : 'Tabloyu göster'} onClick={onTable}>
          {table ? <Icons.Chart size={15} /> : <Icons.Table size={15} />}
        </button>
      )}
      {onEnlarge && (
        <button type="button" aria-label={`${name}: büyüt`} title="Büyüt" data-widget-enlarge={id} onClick={(event) => onEnlarge(id, event.currentTarget)}>
          <Icons.Maximize size={14} />
        </button>
      )}
    </span>
  );
}

/**
 * Tek bir ana sayfa bileşeni. Başlıkta bileşenin adı ve o anki bulgusu okunur;
 * tanım, tablo ve büyütme araçları üzerine gelince ya da odakla belirir.
 */
export function WidgetCard({ id, size, onEnlarge, editing = false, dragging = false, controls = null }) {
  const { view, model, name, finding, about } = useWidget(id);
  const [table, setTable] = useState(false);
  const [hidden, setHidden] = useState(0);
  const { columns, rows } = sizeOf(size);
  const { View } = view;
  return (
    <section
      className={`widget is-${id}${view.bare ? ' is-bare' : ''}${dragging ? ' is-dragging' : ''}`}
      data-widget={id}
      aria-label={name}
      style={{ '--columns': columns, '--rows': rows, '--half': columns <= 4 ? 3 : 6 }}
    >
      {!view.bare && (
        <header className="widget-head">
          <div><h3>{name}</h3><p>{finding}</p></div>
          {!editing && <Tools {...{ id, name, about, view, table, onEnlarge }} onTable={() => setTable((value) => !value)} />}
        </header>
      )}
      <div className="widget-body" inert={editing ? '' : undefined}>
        {table ? <DataTable {...view.table(model)} /> : <HiddenRowsContext.Provider value={setHidden}><View model={model} /></HiddenRowsContext.Provider>}
      </div>
      {!table && <Foot legend={view.legend} hidden={editing ? 0 : hidden} name={name} onMore={(event) => onEnlarge(id, event.currentTarget)} />}
      {controls}
    </section>
  );
}

/** Bileşenin geniş görünümü: satır sınırı olmadan, aynı tanım ve tabloyla. */
export function WidgetWindow({ id, opener, onClose, blocked = false }) {
  const { home, view, model, name, finding, about } = useWidget(id);
  const [table, setTable] = useState(false);
  const ref = useRef(null);
  const restoreFocusRef = useRef(opener);
  const selectedTask = useSelectedTask();
  useModalFocusTrap({ containerRef: ref, restoreFocusRef, onClose, enabled: !selectedTask && !blocked });
  const { View } = view;
  const more = view.more?.(model);
  return (
    <div className="schedule-modal-layer" hidden={Boolean(selectedTask)}>
      <button type="button" className="schedule-modal-backdrop" aria-label={`${name} penceresini kapat`} tabIndex={-1} onClick={onClose} />
      <section ref={ref} className={`widget-window${view.fluid || table ? ' is-fluid' : ''}`} role="dialog" aria-modal="true" aria-labelledby="widget-window-title" tabIndex={-1}>
        <header className="widget-head">
          <div><h3 id="widget-window-title">{name}</h3><p>{finding}</p></div>
          {more?.items.length > 0 && <button type="button" className="btn ghost sm" onClick={(event) => home.openDetail(more.title, more.items, { current: event.currentTarget })}>Ayrıntılı liste</button>}
          <Tools {...{ id, name, about, view, table }} onTable={() => setTable((value) => !value)} />
          <button type="button" className="icon-btn" aria-label="Kapat" onClick={onClose}><Icons.Close size={16} /></button>
        </header>
        <div className="widget-body">{table ? <DataTable {...view.table(model)} /> : <View model={model} large />}</div>
        {!table && <Foot legend={view.legend} />}
      </section>
    </div>
  );
}
