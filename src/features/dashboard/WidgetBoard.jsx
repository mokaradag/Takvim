'use client';
import { useLayoutEffect, useRef, useState } from 'react';
import { appZoom } from '../../lib/zoom.js';
import { Icons } from '../../components/icons.jsx';
import { Segmented } from '../../components/Segmented.jsx';
import { useReducedMotion } from '../../hooks/useReducedMotion.js';
import { READY_LAYOUTS, moveWidget, removeWidget, sizeOf } from './widgetCatalog.js';
import { WIDGET_STYLES } from './widgetStyles.js';
import { WidgetGlyph } from './widgets/WidgetGlyph.jsx';
import { WidgetCard } from './widgets/WidgetCard.jsx';

const REORDER_PAUSE_MS = 110;
const STYLE_OPTIONS = WIDGET_STYLES.map(({ id, label, icon }) => [id, label, Icons[icon]]);

const sizeLabel = (size) => {
  const { columns, rows } = sizeOf(size);
  return `${columns} sütun, ${rows} satır`;
};

/** Yer değişince bileşen eski yerinden yenisine kayar; hareket kapalıysa doğrudan yerleşir. */
function useSlide(ref, dependencies, reduced, skipId) {
  const places = useRef(new Map());
  useLayoutEffect(() => {
    for (const element of ref.current?.querySelectorAll('[data-widget]') || []) {
      const id = element.dataset.widget;
      const place = { x: element.offsetLeft, y: element.offsetTop };
      const before = places.current.get(id);
      places.current.set(id, place);
      const selected = element.querySelector('.widget-sizes button:focus');
      if (selected) revealInLocalScroller(selected);
      if (selected || !before || reduced || id === skipId || (before.x === place.x && before.y === place.y)) continue;
      element.animate?.([{ transform: `translate(${before.x - place.x}px, ${before.y - place.y}px)` }, { transform: 'none' }], { duration: 240, easing: 'cubic-bezier(.2,.8,.2,1)' });
    }
    // Yerler yalnızca düzen değiştiğinde ölçülür.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, dependencies);
}

function EditControls({ item, widget, position, count, onMove, onResize, onRemove, grip }) {
  const { name, sizes } = widget;
  return (
    <div className="widget-edit">
      <button
        type="button"
        className="widget-grip"
        data-tour="duzenle.tut"
        aria-label={`${name}: ${count} bileşenin ${position + 1}. sırasında. Sürükleyin ya da ok tuşlarıyla taşıyın.`}
        onPointerDown={grip}
        onKeyDown={(event) => {
          const direction = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key];
          if (!direction) return;
          event.preventDefault();
          onMove(direction);
        }}
      >
        <Icons.Grip size={16} /><span>{name}</span>
      </button>
      {sizes.length > 1 && (
        <span className="widget-sizes" data-tour="duzenle.boyut" role="group" aria-label={`${name} boyutu`}>
          {[...sizes].sort((left, right) => sizeOf(left).columns - sizeOf(right).columns || sizeOf(left).rows - sizeOf(right).rows).map((size) => (
            <button key={size} type="button" aria-pressed={item.size === size} aria-label={sizeLabel(size)} title={sizeLabel(size)} onClick={() => onResize(size)}>
              <i style={{ width: 5 + sizeOf(size).columns * 1.3, height: 3 + sizeOf(size).rows * 2 }} />
            </button>
          ))}
        </span>
      )}
      <button type="button" className="widget-remove" data-tour="duzenle.kaldir" aria-label={`${name}: kaldır`} title="Kaldır" onClick={onRemove}><Icons.Close size={14} /></button>
    </div>
  );
}

function LayoutPreview({ items }) {
  return <span className="layout-preview" aria-hidden="true">{items.slice(0, 9).map((item) => <i key={item.id} style={{ gridColumn: `span ${sizeOf(item.size).columns}` }} />)}</span>;
}

/** Öğeyi dış belgeyi kaydırmadan yalnızca yerel pano kaydırıcısının görünür alanına getirir. */
function revealInLocalScroller(element, smooth = false) {
  if (!element) return;
  const scroller = element.closest('.content, .widget-window');
  if (!scroller || scroller === document.documentElement || scroller === document.body) return;
  const style = getComputedStyle(scroller);
  const padTop = parseFloat(style.scrollPaddingTop) || 0;
  const padBottom = parseFloat(style.scrollPaddingBottom) || 0;
  const view = scroller.getBoundingClientRect();
  const rect = element.getBoundingClientRect();
  const scale = appZoom();
  const safeTop = view.top + (padTop + 12) * scale;
  const safeBottom = view.bottom - (padBottom + 12) * scale;
  let delta = 0;
  if (rect.top < safeTop) delta = rect.top - safeTop;
  else if (rect.bottom > safeBottom) delta = rect.bottom - safeBottom;
  if (!delta) return;
  const nextTop = Math.max(0, scroller.scrollTop + delta / scale);
  if (typeof scroller.scrollTo === 'function') scroller.scrollTo({ top: nextTop, behavior: smooth ? 'smooth' : 'auto' });
  else scroller.scrollTop = nextTop;
}

/** Düzenleme paneli: hazır düzen, bileşen biçimi ve katalog. */
function EditPanel({ catalog, page, items, onChange, widgetStyle, onWidgetStyleChange, onUndo, onAdd }) {
  const ready = catalog.matchReadyLayout(items, page);
  const used = new Set(items.map((item) => item.id));
  return (
    <aside className="widget-catalog" data-tour="duzenle.katalog" aria-label="Sayfa düzeni">
      <header><strong>Sayfa düzeni</strong><button type="button" className="btn ghost sm" disabled={!onUndo} onClick={onUndo}><Icons.Undo size={13} aria-hidden="true" /> Geri al</button></header>
      <div className="ready-layouts" data-tour="duzenle.hazir" role="group" aria-label="Hazır düzenler">
        {READY_LAYOUTS.map((layout) => {
          const layoutItems = catalog.readyLayout(page, layout.id);
          return (
            <button
              key={layout.id}
              type="button"
              aria-pressed={ready === layout.id}
              onClick={(event) => {
                const button = event.currentTarget;
                onChange(layoutItems);
                requestAnimationFrame(() => revealInLocalScroller(button, false));
              }}
            >
              <LayoutPreview items={layoutItems.filter((item) => catalog.available(catalog.widgetById(item.id), page))} />
              {layout.label}
            </button>
          );
        })}
      </div>
      <div className="widget-catalog-style" data-tour="duzenle.bicim">
        <span id="widget-style-label">Biçim</span>
        <Segmented labelledBy="widget-style-label" options={STYLE_OPTIONS} value={widgetStyle} onChange={onWidgetStyleChange} />
      </div>
      {catalog.groups.map((group) => {
        const GroupIcon = Icons[group.icon];
        const widgets = catalog.widgets.filter((item) => item.group === group.id && catalog.available(item, page));
        return widgets.length > 0 && (
          <fieldset key={group.id} data-tour="duzenle.bilesenler">
            <legend><GroupIcon size={14} aria-hidden="true" />{group.label}</legend>
            {widgets.map((item) => (
              <button key={item.id} type="button" aria-pressed={used.has(item.id)} onClick={() => (used.has(item.id) ? onChange(removeWidget(items, item.id)) : onAdd(item.id))}>
                {item.glyph && <WidgetGlyph kind={item.glyph} />}
                <span>{item.name}{item.question && <small>{item.question}</small>}</span>
                {used.has(item.id) ? <Icons.Check size={14} /> : <Icons.Plus size={14} />}
              </button>
            ))}
          </fieldset>
        );
      })}
    </aside>
  );
}

/**
 * Bileşen ızgarası ve yerinde düzenleme: sürükleme, ok tuşları, boyut, ekleme ve
 * kaldırma. `catalog` sayfanın bileşenlerini (bkz. widgetCatalog.js), `views`
 * onların görünümünü verir.
 */
export function WidgetBoard({ catalog, views, page, items, editing, onChange, widgetStyle, onWidgetStyleChange, onEnlarge }) {
  const grid = useRef(null);
  const reduced = useReducedMotion();
  const [draggingId, setDraggingId] = useState(null);
  const [previous, setPrevious] = useState(null);
  const [message, setMessage] = useState('');
  const cleanup = useRef(null);
  const focusTimer = useRef(null);
  useLayoutEffect(() => {
    if (!editing) setDraggingId(null);
    return () => {
      cleanup.current?.();
      if (focusTimer.current) { clearTimeout(focusTimer.current); focusTimer.current = null; }
    };
  }, [editing]);
  const latest = useRef(items);
  latest.current = items;
  const { widgetById } = catalog;
  const visible = items.filter((item) => catalog.available(widgetById(item.id), page));
  useSlide(grid, [items, editing], reduced, draggingId);

  const change = (next) => {
    if (next === latest.current || JSON.stringify(next) === JSON.stringify(latest.current)) return;
    setPrevious(latest.current);
    onChange(next);
  };
  const moveTo = (id, targetId) => moveWidget(latest.current, id, latest.current.findIndex((item) => item.id === targetId));
  const focusGrip = (id) => requestAnimationFrame(() => {
    const grip = grid.current?.querySelector(`[data-widget="${id}"] .widget-grip`);
    if (!grip) return;
    grip.focus({ preventScroll: true });
    revealInLocalScroller(grip, false);
    if (focusTimer.current) { clearTimeout(focusTimer.current); focusTimer.current = null; }
    if (!reduced) {
      focusTimer.current = setTimeout(() => {
        focusTimer.current = null;
        if (grip.isConnected && document.activeElement === grip) revealInLocalScroller(grip, false);
      }, 260);
    }
  });

  const startDrag = (id) => (event) => {
    if (!editing || event.button || cleanup.current) return;
    const handle = event.currentTarget;
    const { pointerId } = event;
    const before = latest.current;
    handle.setPointerCapture(pointerId);
    setDraggingId(id);
    let active = true;
    let movedAt = 0;
    let ignored = null;
    const under = (point) => document.elementsFromPoint(point.clientX, point.clientY)
      .map((element) => element.closest?.('[data-widget]')).find(Boolean)?.dataset.widget;
    const move = (point) => {
      if (point.pointerId !== pointerId) return;
      if (performance.now() - movedAt < REORDER_PAUSE_MS) return;
      const target = under(point);
      if (target !== ignored) ignored = null;
      if (!target || target === id || target === ignored) return;
      movedAt = performance.now();
      onChange(moveTo(id, target));
      // Yerleşim değişince imlecin altına gelen bileşen hedef sayılmaz; yoksa sıra ileri geri atlar.
      requestAnimationFrame(() => {
        const next = under(point);
        ignored = next === id ? null : next;
        // Sıra değişirken yeri değişen tutamaç yakaladığı imleci bırakır.
        if (active && handle.isConnected) handle.setPointerCapture(pointerId);
      });
    };
    const end = (point) => {
      if (point.pointerId !== pointerId) return;
      cleanup.current();
      setDraggingId(null);
      if (JSON.stringify(latest.current) !== JSON.stringify(before)) setPrevious(before);
    };
    cleanup.current = () => {
      active = false;
      if (handle.hasPointerCapture?.(pointerId)) handle.releasePointerCapture(pointerId);
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', end);
      document.removeEventListener('pointercancel', end);
      cleanup.current = null;
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', end);
    document.addEventListener('pointercancel', end);
  };

  return (
    <div className={`widget-board${editing ? ' is-editing' : ''}`} data-widget-style={widgetStyle}>
      <div className="widget-grid" ref={grid}>
        {visible.map((item, index) => (
          <WidgetCard
            key={item.id}
            widget={widgetById(item.id)}
            view={views[item.id]}
            size={item.size}
            editing={editing}
            dragging={draggingId === item.id}
            onEnlarge={onEnlarge}
            controls={editing && (
              <EditControls
                item={item}
                widget={widgetById(item.id)}
                position={index}
                count={visible.length}
                grip={startDrag(item.id)}
                onMove={(direction) => {
                  const target = visible[index + direction];
                  if (!target) return;
                  change(moveTo(item.id, target.id));
                  setMessage(`${widgetById(item.id).name} ${index + direction + 1}. sıraya taşındı.`);
                  focusGrip(item.id);
                }}
                onResize={(size) => change(catalog.resizeWidget(items, item.id, size))}
                onRemove={() => {
                  change(removeWidget(items, item.id));
                  setMessage(`${widgetById(item.id).name} kaldırıldı.`);
                  const neighbour = visible[index + 1] || visible[index - 1];
                  if (neighbour) focusGrip(neighbour.id);
                  else requestAnimationFrame(() => grid.current?.querySelector('.widget-board-empty')?.focus());
                }}
              />
            )}
          />
        ))}
        {!visible.length && <p className="widget-board-empty" tabIndex={-1}>Bu sayfada bileşen yok. {editing ? 'Yandaki katalogdan ekleyin.' : '“Düzenle” ile ekleyebilirsiniz.'}</p>}
      </div>
      {editing && (
        <EditPanel
          catalog={catalog}
          page={page}
          items={items}
          onChange={change}
          onAdd={(id) => {
            change(catalog.addWidget(items, id));
            focusGrip(id);
          }}
          onUndo={previous && ((event) => {
            const aside = event.currentTarget.closest('aside');
            onChange(previous);
            setPrevious(null);
            setMessage('Son değişiklik geri alındı.');
            requestAnimationFrame(() => {
              const target = aside?.querySelector('.ready-layouts button[aria-pressed="true"], .ready-layouts button');
              if (!target) return;
              target.focus({ preventScroll: true });
              revealInLocalScroller(target, false);
            });
          })}
          widgetStyle={widgetStyle}
          onWidgetStyleChange={onWidgetStyleChange}
        />
      )}
      <p className="sr-only" role="status">{message}</p>
    </div>
  );
}
