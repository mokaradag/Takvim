import { appZoom } from '../lib/zoom.js';
import { dropIndex } from './columnOrder.js';

const START_DISTANCE = 6;
/** Dokunuşta kaydırma ile taşımayı ayıran basılı tutma süresi. */
const HOLD_MS = 380;
const HOLD_SLOP = 10;
const EDGE = 56;
const EDGE_SPEED = 16;

const cellsOf = (row) => [...row.children].filter((cell) => cell.dataset.column);

/** Olayın başladığı sütun; başlığın içinde açılan süzgeç kutusu başlık sayılmaz. */
const cellOf = (row, target) => {
  const cell = target.closest('.col-filter-pop') ? null : target.closest('[data-column]');
  return cell?.parentElement === row ? cell : null;
};

/** Yatay kayan kap ve sabit sütunların arasında kalan görünür aralık. */
function frameOf(row) {
  let scroller = row.parentElement;
  while (scroller && !/auto|scroll/.test(getComputedStyle(scroller).overflowX)) scroller = scroller.parentElement;
  const box = (scroller || row).getBoundingClientRect();
  let { left, right } = box;
  for (const cell of row.children) {
    if (cell.dataset.pinned === 'start' || (cell === row.firstElementChild && row.closest('[data-pin-first]'))) {
      left = Math.max(left, cell.getBoundingClientRect().right);
    }
    if (cell.dataset.pinned === 'end') right = Math.min(right, cell.getBoundingClientRect().left);
  }
  return { scroller, left, right, bottom: box.bottom };
}

/** Taşınan sütunu, sabit sütunların altında kalmadan görünür alana getirir. */
export function revealColumn(row, id) {
  const cell = cellsOf(row).find((item) => item.dataset.column === id);
  if (!cell || (cell === row.firstElementChild && row.closest('[data-pin-first]'))) return;
  const { scroller, left, right } = frameOf(row);
  if (!scroller) return;
  const focused = row.ownerDocument.activeElement;
  const rect = (cell.contains(focused) && cell.offsetWidth * appZoom() > right - left ? focused : cell).getBoundingClientRect();
  if (rect.left < left) {
    scroller.scrollLeft -= (left - rect.left) / appZoom();
    // Yapışkan Gantt bölmesinin sınırına takıldıysa doğal konumuna dön.
    const remaining = cell.getBoundingClientRect().left - left;
    if (remaining < -1 && row.closest('.gantt-table')) {
      scroller.scrollLeft = Math.max(0, (rect.left - row.getBoundingClientRect().left) / appZoom());
    }
  }
  else if (rect.right > right) scroller.scrollLeft += Math.min(rect.right - right, rect.left - left) / appZoom();
}

function floating(row, className, text) {
  const node = row.ownerDocument.createElement('div');
  node.className = className;
  node.setAttribute('aria-hidden', 'true');
  if (text) node.textContent = text;
  row.ownerDocument.body.append(node);
  return node;
}

/**
 * Başlık satırına sürükleyerek taşıma ve Alt + ok kısayollarını bağlar.
 *
 * Fare altı pikselden sonra, dokunuş basılı tutunca taşımaya geçer; daha kısa
 * hareket sıralama ya da kaydırma olarak kalır. Sürerken yalnızca bırakma çizgisi
 * ve etiket yürür: tablo, bırakılana dek yeniden çizilmez.
 *
 * @param {HTMLElement} row sütun başlıkları `data-column` taşıyan satır
 * @param {{ move: (id: string, before: string|null) => void, step: (id: string, direction: number) => void }} actions
 * @returns {() => void} dinleyicileri kaldıran işlev
 */
export function attachColumnDrag(row, actions) {
  const view = row.ownerDocument.defaultView;
  let session = null;

  const onCancel = event => { if (event.pointerId === session?.pointerId) release(); };
  const release = () => {
    if (!session) return;
    clearTimeout(session.timer);
    cancelAnimationFrame(session.frame);
    session.scroller?.removeEventListener('scroll', onScroll);
    session.line?.remove();
    session.ghost?.remove();
    session.cell.removeAttribute('data-moving');
    view.removeEventListener('pointermove', onMove);
    view.removeEventListener('pointerup', onUp);
    view.removeEventListener('pointercancel', onCancel);
    view.removeEventListener('blur', release);
    view.removeEventListener('keydown', onEscape, true);
    session = null;
  };

  // Kaydırma yalnız çizgiyi yeniler. Aynı karede gelen işaretçi hareketi kenar kaydırmasını da ister.
  const schedule = scroll => {
    session.scrollRequested ||= scroll;
    session.frame ||= requestAnimationFrame(() => {
      const requested = session.scrollRequested;
      session.scrollRequested = false;
      session.frame = 0;
      place(requested);
    });
  };

  const place = (scroll = true) => {
    if (!session || session.cell.dataset.column !== session.id || session.cell.parentElement !== row || !row.isConnected || cellsOf(row).length < 2) {
      release();
      return;
    }
    const { scroller, left, right, bottom } = frameOf(row);
    const zoom = session.zoom;
    const { x, y, id } = session;
    const pull = x < left + EDGE ? x - left - EDGE : x > right - EDGE ? x - right + EDGE : 0;
    const from = scroller?.scrollLeft;
    if (scroll && scroller && pull) scroller.scrollLeft += Math.max(-1, Math.min(1, pull / EDGE)) * EDGE_SPEED;
    const cells = cellsOf(row);
    const rects = cells.map((cell) => cell.getBoundingClientRect());
    const pinned = row.closest('[data-pin-first]') && cells[0] === row.firstElementChild;
    const index = pinned && x < left
      ? Number(x >= rects[0].left + rects[0].width / 2)
      : dropIndex(rects.map(rect => rect.left + rect.width / 2), x);
    const own = cells.findIndex((cell) => cell.dataset.column === id);
    session.before = index === own || index === own + 1 ? undefined : cells[index]?.dataset.column ?? null;
    const edge = index < rects.length ? rects[index].left : rects.at(-1).right;
    const top = row.getBoundingClientRect().top;
    const { line, ghost } = session;
    line.hidden = session.before === undefined;
    line.style.left = `${Math.min(right, Math.max(pinned && !index ? rects[0].left : left, edge)) / zoom}px`;
    line.style.top = `${top / zoom}px`;
    line.style.height = `${Math.max(0, bottom - top) / zoom}px`;
    ghost.style.left = `${x / zoom}px`;
    ghost.style.top = `${y / zoom}px`;
    if (scroller && scroller.scrollLeft !== from) schedule(true);
  };

  const onScroll = () => {
    if (!session || session.cancelled || session.frame || (session.touch && !session.moved)) return;
    schedule(false);
  };

  const begin = () => {
    session.scroller = frameOf(row).scroller;
    session.scroller?.addEventListener('scroll', onScroll, { passive: true });
    session.dragging = true;
    session.cell.setAttribute('data-moving', '');
    session.line = floating(row, 'column-drop-line');
    session.ghost = floating(row, 'column-ghost', session.cell.querySelector('.col-th-btn')?.textContent || session.cell.textContent);
    const { ghost } = session;
    // Üç piksellik çizgide alt piksel yuvarlaması büyür. Oranı tek seferde geniş bir izden ölç.
    session.line.style.width = '128px';
    const scale = session.line.getBoundingClientRect().width / 128;
    session.line.style.removeProperty('width');
    session.zoom = scale || appZoom();
    session.line.hidden = true;
    if (session.touch) {
      ghost.style.left = `${session.x / session.zoom}px`;
      ghost.style.top = `${session.y / session.zoom}px`;
    } else place();
  };

  function onMove(event) {
    if (event.pointerId !== session.pointerId) return;
    if (event.pointerType === 'mouse' && !(event.buttons & 1)) { release(); return; }
    if (session.cancelled) return;
    const distance = Math.hypot(event.clientX - session.startX, event.clientY - session.startY);
    session.x = event.clientX;
    session.y = event.clientY;
    if (!session.dragging) {
      if (session.touch) { if (distance > HOLD_SLOP) release(); return; }
      const dx = Math.abs(session.x - session.startX);
      if (dx < START_DISTANCE || dx <= Math.abs(session.y - session.startY)) return;
      begin();
    } else {
      if (session.touch && !session.moved && Math.abs(session.x - session.startX) < START_DISTANCE) return;
      session.moved = true;
      schedule(true);
    }
  }

  function onUp(event) {
    if (event.pointerId !== session.pointerId) return;
    const { dragging, id } = session;
    if (dragging && !session.cancelled && (!session.touch || session.moved)) {
      cancelAnimationFrame(session.frame);
      session.x = event.clientX;
      place(false);
    }
    if (!session) return;
    const before = session.cancelled ? undefined : session.before;
    release();
    if (!dragging) return;
    // Bırakma, altındaki başlığa basılmış sayılmaz.
    const swallow = (click) => { click.preventDefault(); click.stopPropagation(); };
    view.addEventListener('click', swallow, { capture: true, once: true });
    setTimeout(() => view.removeEventListener('click', swallow, true), 0);
    if (before !== undefined) actions.move(id, before);
  }

  function onEscape(event) {
    if (event.key !== 'Escape' || !session.dragging || session.cancelled) return;
    event.preventDefault();
    event.stopPropagation();
    // Bırakmanın ürettiği tıklama da bu işleme aittir.
    session.cancelled = true;
    cancelAnimationFrame(session.frame);
    session.line.remove();
    session.ghost.remove();
    session.cell.removeAttribute('data-moving');
  }

  const onDown = (event) => {
    const cell = cellOf(row, event.target);
    if (session && (!event.isPrimary || session.pointerId === event.pointerId)) release();
    if (session || !cell || !event.isPrimary || event.button !== 0 || event.target.closest('.col-th-filter') || cellsOf(row).length < 2) return;
    const touch = event.pointerType !== 'mouse';
    session = { id: cell.dataset.column, cell, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY, touch, frame: 0 };
    if (touch) session.timer = setTimeout(begin, HOLD_MS);
    view.addEventListener('pointermove', onMove);
    view.addEventListener('pointerup', onUp);
    view.addEventListener('pointercancel', onCancel);
    view.addEventListener('blur', release);
    view.addEventListener('keydown', onEscape, true);
  };
  // Tarayıcı kaydırmayı ancak ilk dokunuş hareketi engellenirse bırakır.
  const onTouchMove = (event) => {
    if (event.touches.length > 1) { release(); return; }
    if (session?.dragging && !session.cancelled && event.cancelable) event.preventDefault();
  };
  const onHeld = (event) => { if (session?.touch) event.preventDefault(); };
  const onSelect = (event) => { if (session) event.preventDefault(); };
  const onKey = (event) => {
    const direction = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!direction || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const cell = cellOf(row, event.target);
    if (!cell) return;
    const cells = cellsOf(row);
    if (!cells[cells.indexOf(cell) + direction]) return;
    event.preventDefault();
    actions.step(cell.dataset.column, direction);
  };

  row.addEventListener('pointerdown', onDown);
  row.addEventListener('touchmove', onTouchMove, { passive: false });
  row.addEventListener('contextmenu', onHeld);
  row.addEventListener('selectstart', onSelect);
  row.addEventListener('keydown', onKey);
  return () => {
    release();
    row.removeEventListener('pointerdown', onDown);
    row.removeEventListener('touchmove', onTouchMove);
    row.removeEventListener('contextmenu', onHeld);
    row.removeEventListener('selectstart', onSelect);
    row.removeEventListener('keydown', onKey);
  };
}
