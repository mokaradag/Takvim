'use client';
import { useMemo, useRef, useState } from 'react';
import { Icons } from '../../../components/icons.jsx';
import { InfoButton } from '../../../components/ui-extras.jsx';
import { DataTable } from '../../../components/DataTable.jsx';
import { useModalFocusTrap } from '../../../hooks/useModalFocusTrap.js';
import { useSelectedTask } from '../../../state/hooks/index.js';
import { sizeOf } from '../widgetCatalog.js';
import { DrawnPartContext, HiddenRowsContext, Legend, SelectContext, useDrawnLegend, useHome } from './parts.jsx';

/** Grafiğin tablosu; aynı sayılar, her sütunda sıralama ve süzgeçle. `note`, sayılarla birlikte okunması gereken uyarıdır. */
function ChartTable({ rows, columns, hiddenAssignedCount, note = null }) {
  const { today } = useHome();
  return (
    <div className="widget-scroll" role="region" tabIndex={0} aria-label="Tablo">
      {hiddenAssignedCount > 0 && <p className="activity-note">{hiddenAssignedCount} açık görevde yalnızca görünen sorumlular sayılır.</p>}
      {note}
      <DataTable className="widget-table" rows={rows} columns={columns} referenceDay={today} />
    </div>
  );
}

/** Kartın altı: grafiğin açıklaması ve sığmayan satırların sayısı. */
function Foot({ inert, legend, hidden, name, onMore, link = null }) {
  const home = useHome();
  if (!legend && !hidden && !link) return null;
  return (
    <footer className="widget-foot" inert={inert}>
      {legend && <Legend items={legend} />}
      {hidden > 0 && <button type="button" className="widget-more" aria-label={`${name}: ${hidden} satır daha göster`} onClick={onMore}>{hidden} satır daha<Icons.ArrowRight size={12} aria-hidden="true" /></button>}
      {link && home.navigate && <button type="button" className="widget-more" onClick={() => home.navigate(link.view, link.intent(home))}>{link.label}<Icons.ArrowRight size={12} aria-hidden="true" /></button>}
    </footer>
  );
}

function useWidgetModel(view) {
  const home = useHome();
  const { select } = view;
  const model = useMemo(() => select(home), [select, home]);
  const texts = useMemo(() => {
    const resolve = (value) => (typeof value === 'function' ? value(model, home) : value);
    return { finding: resolve(view.finding), about: resolve(view.about) };
  }, [view, model, home]);
  const [legend, onDrawn] = useDrawnLegend(view.legend, model);
  return { home, model, legend, onDrawn, ...texts };
}

function Tools({ id, name, about, view, table, onTable, onEnlarge }) {
  return (
    <span className="widget-tools" data-tour="bilesen.araclar">
      {about && <InfoButton title={name} size={16}><p>{about}</p></InfoButton>}
      {view.table && (
        <button type="button" data-tour="bilesen.tablo" aria-label={`${name}: ${table ? 'grafiği' : 'tabloyu'} göster`} title={table ? 'Grafiği göster' : 'Tabloyu göster'} onClick={onTable}>
          {table ? <Icons.Chart size={15} /> : <Icons.Table size={15} />}
        </button>
      )}
      {onEnlarge && (
        <button type="button" aria-label={`${name}: büyüt`} title="Büyüt" data-tour="bilesen.buyut" data-tour-open="" data-widget-enlarge={id} onClick={(event) => onEnlarge(id, event.currentTarget)}>
          <Icons.Maximize size={14} />
        </button>
      )}
    </span>
  );
}

/**
 * Panodaki tek bir bileşen. Başlıkta bileşenin adı ve o anki bulgusu okunur;
 * tanım, tablo ve büyütme araçları üzerine gelince ya da odakla belirir.
 */
export function WidgetCard({ widget, view, size, onEnlarge, editing = false, dragging = false, controls = null }) {
  const { id, name } = widget;
  const { model, finding, about, legend, onDrawn } = useWidgetModel(view);
  const [table, setTable] = useState(false);
  const [hidden, setHidden] = useState(0);
  const { columns, rows } = sizeOf(size);
  // Kabuk ya da pano yeniden çizildiğinde verisi değişmeyen içerik yeniden hesaplanmaz.
  const body = useMemo(() => {
    const { View } = view;
    return table ? <ChartTable hiddenAssignedCount={model.hiddenAssignedCount} {...view.table(model)} />
      : <SelectContext.Provider key={String(editing)} value={view.select}><HiddenRowsContext.Provider value={setHidden}><DrawnPartContext.Provider value={onDrawn}><View model={model} /></DrawnPartContext.Provider></HiddenRowsContext.Provider></SelectContext.Provider>;
  }, [table, view, model, editing, onDrawn]);
  // Düzenlerken içerik etkin olmayan bir önizlemedir; adı ve işlemleri düzenleme denetimleri taşır.
  const inert = editing ? '' : undefined;
  return (
    <section
      className={`widget is-${id}${view.bare ? ' is-bare' : ''}${dragging ? ' is-dragging' : ''}`}
      data-tour={view.table && !view.bare ? 'bilesen bilesen.cizim' : 'bilesen'}
      data-tour-key={id}
      data-widget={id}
      aria-label={name}
      style={{ '--columns': columns, '--rows': rows, '--half': columns <= 4 ? 3 : 6 }}
    >
      {!view.bare && (
        <header className="widget-head" inert={inert}>
          <div><h3>{name}</h3><p>{finding}</p></div>
          {!editing && <Tools {...{ id, name, about, view, table, onEnlarge }} onTable={() => setTable((value) => !value)} />}
        </header>
      )}
      <div className="widget-body" inert={inert}>
        {body}
      </div>
      {!table && <Foot inert={inert} legend={legend} link={view.link} hidden={editing ? 0 : hidden} name={name} onMore={(event) => onEnlarge(id, event.currentTarget)} />}
      {controls}
    </section>
  );
}

/**
 * Bileşenin geniş görünümü: satır sınırı olmadan, aynı tanım ve tabloyla. Başka sayfadan gelişte açan düğme yoktur;
 * kapanınca odak `fallbackFocusRef` ögesine geçer.
 */
export function WidgetWindow({ widget, view, opener, fallbackFocusRef, onClose, blocked = false }) {
  const { id, name } = widget;
  const { home, model, finding, about, legend, onDrawn } = useWidgetModel(view);
  const [table, setTable] = useState(false);
  const ref = useRef(null);
  const openerRef = useRef(opener);
  const resumeFocusRef = useRef(null);
  const selectedTask = useSelectedTask();
  useModalFocusTrap({ resumeFocusRef, containerRef: ref, initialFocusRef: ref, restoreFocusRef: opener ? openerRef : fallbackFocusRef, onClose, enabled: !selectedTask, blocked: Boolean(blocked) });
  const { View } = view;
  const more = view.more?.(model);
  return (
    <div className="schedule-modal-layer" hidden={Boolean(selectedTask)}>
      <button type="button" className="schedule-modal-backdrop" aria-label={`${name} penceresini kapat`} tabIndex={-1} onClick={onClose} />
      <section onFocusCapture={(event) => { resumeFocusRef.current = event.target; }} ref={ref} data-tour="pencere" className={`widget-window${view.fluid || table ? ' is-fluid' : ''}`} role="dialog" aria-modal="true" aria-labelledby="widget-window-title" tabIndex={-1}>
        <header className="widget-head">
          <div><h3 id="widget-window-title">{name}</h3><p>{finding}</p></div>
          {more?.items.length > 0 && <button type="button" className="btn ghost sm" onClick={(event) => home.openDetail(more.title, more.items, { current: event.currentTarget }, (next) => view.more(view.select(next)).items)}><Icons.Table size={13} aria-hidden="true" /> Ayrıntılı liste</button>}
          <Tools {...{ id, name, about, view, table }} onTable={() => setTable((value) => !value)} />
          <button type="button" className="icon-btn" data-tour="pencere.kapat" aria-label="Kapat" onClick={onClose}><Icons.Close size={16} /></button>
        </header>
        <div className="widget-body">{table ? <ChartTable hiddenAssignedCount={model.hiddenAssignedCount} {...view.table(model)} /> : <SelectContext.Provider value={view.select}><DrawnPartContext.Provider value={onDrawn}><View model={model} large /></DrawnPartContext.Provider></SelectContext.Provider>}</div>
        {!table && <Foot legend={legend} />}
      </section>
    </div>
  );
}
