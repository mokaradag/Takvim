'use client';
import { useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icons } from '../../../components/icons';
import { PopoversSuspended } from '../../../hooks/useModalFocusTrap.js';
import { fold } from './AssistantConversationList.jsx';
import { SourceList } from './EvidenceSource.jsx';

/**
 * Konuşmanın içinde gezinme: okunan soru, sorular arasında geçiş ve aranabilir soru listesi. Yalnızca ekrandaki
 * konuşmayı kullanır; istek atmaz, modele gitmez. Turlar sıra numarasıyla değil kalıcı anahtarlarıyla bilinir.
 *
 * Üç görünümün listesi ve klavyesi aynıdır, yalnızca açan denetim değişir: `serit` sağ kenardaki çizgiler, `dizin`
 * başlıktaki düğme, `sabit` üstte duran soru satırı. Okunan yer yalnızca bu bileşeni yeniden çizer.
 */

/** Bir soru, üst kenarı görünümün bu kadar altına inince okunan soru olur. */
const READING_LINE_PX = 72;
/** Gidilen sorunun üstünde kalan boşluk. */
const QUESTION_GAP_PX = 14;
/** Sabit satır görünürken soru onun altında durur. */
const PINNED_ROW_PX = 46;
/** Bundan az soruda gezinme denetimi yer kaplamaz; klavye kısayolu yine çalışır. */
const GUIDE_FROM = 3;
const PEEK_OPEN_MS = 90;
const PEEK_CLOSE_MS = 220;

const coarsePointer = () => Boolean(globalThis.window?.matchMedia?.('(pointer: coarse)')?.matches);

/** Okunan turun sırası: okuma çizgisinin üstündeki son soru; alt kenarda her zaman son tur. */
export function readingIndex(sections, { scrollTop, clientHeight, scrollHeight }) {
  if (scrollHeight - clientHeight - scrollTop < 2) return sections.length - 1;
  let low = 0;
  let high = sections.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (sections[middle].offsetTop <= scrollTop + READING_LINE_PX) low = middle;
    else high = middle - 1;
  }
  return low;
}

/** Okunan soru, onun sabit satırın altında kalıp kalmadığı ve konuşmanın başından ayrılıp ayrılmadığı. Gidilen soru (`chosen`), okur konuşmayı kendi kaydırana kadar okunan sorudur. */
function useReadingPlace(scrollRef, turns, reading) {
  const [place, setPlace] = useState({ key: null, passed: false, scrolled: false });
  const chosen = useRef(null);
  const turnNodes = useRef([]);
  const read = useCallback((release = false) => {
    if (release === true) chosen.current = null;
    const node = scrollRef.current;
    const sections = turnNodes.current;
    if (!sections.length) return;
    const section = chosen.current ?? sections[readingIndex(sections, node)];
    const question = section.firstElementChild;
    const key = section.dataset.turn;
    const passed = node.scrollTop > 0 && question.offsetTop + question.offsetHeight <= node.scrollTop + PINNED_ROW_PX;
    const scrolled = node.scrollTop > 4;
    setPlace((current) => (current.key === key && current.passed === passed && current.scrolled === scrolled ? current : { key, passed, scrolled }));
  }, [scrollRef]);
  useLayoutEffect(() => {
    if (!reading) return undefined;
    reading.current = read;
    return () => { reading.current = null; };
  }, [reading, read]);
  useLayoutEffect(() => {
    const node = scrollRef.current;
    turnNodes.current = node ? [...node.children].filter(child => child.hasAttribute('data-turn')) : [];
    if (chosen.current && chosen.current.parentElement !== node) chosen.current = null;
    read();
  }, [turns, scrollRef, read]);
  useEffect(() => {
    const node = scrollRef.current;
    if (!node?.addEventListener) return undefined;
    let frame = 0;
    const schedule = () => { frame ||= requestAnimationFrame(() => { frame = 0; read(); }); };
    const focus = event => {
      const section = event.target.closest?.('[data-turn]');
      if (section?.parentElement !== node || chosen.current === section) return;
      chosen.current = section;
      read();
    };
    node.addEventListener('focusin', focus);
    node.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    return () => {
      cancelAnimationFrame(frame);
      node.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      node.removeEventListener('focusin', focus);
    };
  }, [scrollRef, read]);
  return { ...place, chosen, turnNodes, read };
}

/** Aranabilir soru listesi. Kipsizdir: konuşma arkasında kaydırılabilir, Esc ve dışına basmak kapatır. */
function QuestionList({ id, view, turns, currentKey, focused, listRef, onPick, ...events }) {
  const [search, setSearch] = useState('');
  const rows = useRef(null);
  const query = fold(search.trim());
  const shown = turns.map((turn, index) => ({ key: turn.key, order: index + 1, text: turn.user.content })).filter(({ text }) => !query || fold(text).includes(query) || text.normalize('NFC').toLowerCase().includes(search.trim().normalize('NFC').toLowerCase()));
  useLayoutEffect(() => {
    if (query) { rows.current.scrollTop = 0; return; }
    const row = rows.current.querySelector('[aria-current]');
    if (row) rows.current.scrollTop = row.offsetTop - rows.current.clientHeight / 2;
  }, [query, search]);
  useEffect(() => {
    if (!focused) return;
    const row = rows.current.querySelector('[aria-current]') || rows.current.querySelector('button');
    (coarsePointer() && row ? row : listRef.current.querySelector('input')).focus({ preventScroll: true });
  }, [focused, listRef]);
  const move = (event) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229 || event.altKey || !['ArrowDown', 'ArrowUp', 'Home', 'End', 'Enter'].includes(event.key)) return;
    const buttons = [...rows.current.querySelectorAll('button')];
    const index = buttons.indexOf(document.activeElement);
    if (index < 0 && ['Home', 'End'].includes(event.key)) return;
    if (event.key === 'Enter') {
      if (index < 0 && query && buttons.length) { event.preventDefault(); buttons[0].click(); }
      return;
    }
    event.preventDefault();
    if (index === 0 && event.key === 'ArrowUp') { listRef.current.querySelector('input').focus(); return; }
    const next = index < 0 ? Math.max(0, buttons.findIndex((node) => node.hasAttribute('aria-current')))
      : { ArrowDown: Math.min(index + 1, buttons.length - 1), ArrowUp: index - 1, Home: 0, End: buttons.length - 1 }[event.key];
    buttons[next]?.focus();
  };
  return (
    <div ref={listRef} id={id} className={`rota-guide-list is-${view}`} role="dialog" aria-label="Konuşmadaki sorular" onKeyDown={move} {...events}>
      <label className="rota-guide-search">
        <Icons.Search size={15} aria-hidden="true" />
        <input type="text" value={search} placeholder="Sorularda ara" aria-label="Sorularda ara" autoComplete="off" onChange={(event) => setSearch(event.target.value)} />
      </label>
      <ol ref={rows}>
        {shown.map(({ key, order, text }) => (
          <li key={key}>
            <button type="button" aria-current={key === currentKey ? 'true' : undefined} onClick={() => onPick(key)}><span>{order}</span><span>{text}</span></button>
          </li>
        ))}
      </ol>
      {shown.length === 0 && <p role="status">Aramanızla eşleşen soru yok.</p>}
      <p className="rota-guide-keys" aria-hidden="true"><kbd>Alt</kbd> <kbd>↑</kbd> <kbd>↓</kbd> soru soru gezinir</p>
    </div>
  );
}

/** Okunan yanıtın kaynakları: geniş sayfada konuşmanın yanında durur. */
function ReadingSources({ answer }) {
  const evidence = (answer?.status === 'complete' && answer.evidence) || [];
  const preparing = answer?.status === 'waiting' || answer?.status === 'streaming';
  return (
    <>
      <h3>Kaynaklar</h3>
      <p>{evidence.length ? 'Okuduğunuz yanıtın dayandığı kayıtlar' : preparing ? 'Yanıt tamamlanınca kaynakları burada görünür.' : 'Bu yanıtta gösterilecek Rota kaynağı yok.'}</p>
      {evidence.length > 0 && <SourceList evidence={evidence} />}
    </>
  );
}

/**
 * @param {'serit'|'dizin'|'sabit'} props.view gezinme görünümü (bkz. assistantAppearance.js)
 * @param {(section: HTMLElement, clearance: number) => void} props.goTo turu görünümün başına getirir, izlemeyi durdurur
 * @param {(options: {focus: boolean}) => void} props.onLatest en yeni iletiye döner
 */
export function ConversationGuide({ turns, scrollRef, reading, view, goTo, following, onLatest, headSlot = null, sourceSlot = null }) {
  const listId = useId();
  const suspended = useContext(PopoversSuspended);
  const { key: currentKey, passed, scrolled, chosen, turnNodes, read } = useReadingPlace(scrollRef, turns, reading);
  const [list, setList] = useState(null); // null | 'peek' (üzerine gelince) | 'open' (istekle)
  const [rowInUse, setRowInUse] = useState(false);
  const [spoken, setSpoken] = useState('');
  const listRef = useRef(null);
  const openerRef = useRef(null);
  const peekTimer = useRef(null);
  const ownedFocus = useRef(null);
  const trackFocus = event => { ownedFocus.current = event.target; };
  const releaseFocus = event => {
    if (event.target.isConnected) ownedFocus.current = null;
  };
  const found = turns.findIndex((turn) => turn.key === currentKey);
  const current = found < 0 ? turns.length - 1 : found;
  const available = turns.length >= (view === 'sabit' ? 1 : GUIDE_FROM);
  useLayoutEffect(() => {
    if (ownedFocus.current && !ownedFocus.current.isConnected && document.activeElement === document.body) {
      ownedFocus.current = null;
      (listRef.current?.querySelector('input') ?? scrollRef.current)?.focus({ preventScroll: true });
    }
    const rail = openerRef.current;
    if (!rail || view !== 'serit') return;
    const mark = rail.children[current];
    if (mark && (mark.offsetTop < rail.scrollTop || mark.offsetTop + mark.offsetHeight > rail.scrollTop + rail.clientHeight)) {
      rail.scrollTop = mark.offsetTop - rail.clientHeight / 2;
    }
  }, [available, current, list, scrollRef, view, turns]);
  const place = `Soru ${current + 1} / ${turns.length}`;
  // Sorunun kendisi ekrandayken satır onu yinelemez, yalnız yerini söyler: listeye her yerden ulaşılır.
  const rowShown = passed || rowInUse || Boolean(list) || (scrolled && turns.length >= GUIDE_FROM);

  const closeList = useCallback(() => {
    clearTimeout(peekTimer.current);
    if (listRef.current?.contains(document.activeElement)) openerRef.current?.focus({ preventScroll: true });
    setList(null);
  }, []);
  useEffect(() => () => clearTimeout(peekTimer.current), []);
  useLayoutEffect(() => {
    clearTimeout(peekTimer.current);
    setList(null);
  }, [view, suspended, available]);
  useLayoutEffect(() => {
    if (following && chosen.current) {
      chosen.current = null;
      read();
    }
  }, [following, chosen, read]);
  const answerKey = turns[current]?.key;
  useLayoutEffect(() => { if (sourceSlot) sourceSlot.scrollTop = 0; }, [answerKey, sourceSlot]);

  const go = (key, { focus = true } = {}) => {
    const section = turnNodes.current.find((item) => item.dataset.turn === key);
    if (!section) return;
    chosen.current = section;
    goTo(section, QUESTION_GAP_PX + (view === 'sabit' ? PINNED_ROW_PX : 0));
    read();
    const order = turns.findIndex((turn) => turn.key === key) + 1;
    if (focus) section.firstElementChild.focus({ preventScroll: true });
    setSpoken(focus ? '' : `Soru ${order} / ${turns.length}: ${turns[order - 1].user.content.slice(0, 160)}`);
  };

  /** Yukarı: okunan sorunun başı görünmüyorsa önce ona, görünüyorsa bir öncekine. Aşağı: sonraki soru, son soruda en yeni ileti. */
  const step = (direction, options) => {
    const node = scrollRef.current;
    const sections = turnNodes.current;
    if (!sections.length) return;
    const picked = sections.indexOf(chosen.current);
    const from = picked < 0 ? readingIndex(sections, node) : picked;
    if (direction > 0 && from === sections.length - 1) { chosen.current = null; onLatest({ focus: options?.focus !== false }); return; }
    const above = picked < 0 && sections[from].offsetTop < node.scrollTop + (view === 'sabit' ? PINNED_ROW_PX : 0);
    const next = direction > 0 ? from + 1 : above ? from : Math.max(0, from - 1);
    go(sections[next].dataset.turn, options);
  };
  const stepRef = useRef(step);
  useLayoutEffect(() => { stepRef.current = step; });

  // Alt+↑/↓ panelin her yerinde çalışır; yazılmakta olan metinde ve seçim kutularında tuşlar alanındır.
  useEffect(() => {
    const panel = scrollRef.current?.closest?.('.rota-assistant') ?? scrollRef.current;
    if (suspended || !panel?.addEventListener) return undefined;
    const onKeyDown = (event) => {
      const direction = { ArrowUp: -1, ArrowDown: 1 }[event.key];
      if (!direction || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.defaultPrevented || event.isComposing) return;
      const field = event.target.closest?.('input, textarea, select, [contenteditable="true"]');
      if (field && (field.tagName === 'SELECT' || field.isContentEditable || field.value)) return;
      event.preventDefault();
      stepRef.current(direction, { focus: !field });
    };
    panel.addEventListener('keydown', onKeyDown);
    return () => panel.removeEventListener('keydown', onKeyDown);
  }, [scrollRef, suspended]);

  useEffect(() => {
    if (!list) return undefined;
    const inside = (target) => listRef.current?.contains(target) || openerRef.current?.contains(target);
    const onKeyDown = (event) => {
      if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229 || event.defaultPrevented) return;
      if (suspended || !inside(event.target)) {
        setList(null);
        return;
      }
      event.preventDefault();
      closeList();
    };
    const onPointerDown = (event) => { if (!inside(event.target)) setList(null); };
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [list, closeList, suspended]);

  const peek = (event) => {
    if (suspended || event.pointerType !== 'mouse') return;
    clearTimeout(peekTimer.current);
    peekTimer.current = setTimeout(() => setList((shown) => shown ?? 'peek'), PEEK_OPEN_MS);
  };
  const leavePeek = () => {
    clearTimeout(peekTimer.current);
    if (list !== 'open' && !listRef.current?.contains(document.activeElement)) peekTimer.current = setTimeout(() => setList((shown) => (shown === 'peek' && !listRef.current?.contains(document.activeElement) ? null : shown)), PEEK_CLOSE_MS);
  };
  const toggleList = () => (list === 'open' ? closeList() : setList('open'));
  const opener = { type: 'button', ref: openerRef, onFocus: trackFocus, onBlur: event => {
    releaseFocus(event);
    if (!event.relatedTarget || listRef.current?.contains(event.relatedTarget)) return;
    if (list === 'open') setList(null);
    else if (!listRef.current?.matches(':hover')) leavePeek();
  }, 'aria-haspopup': 'dialog', 'aria-expanded': Boolean(list), 'aria-controls': list ? listId : undefined };
  const onPick = (key) => {
    if (list === 'open') setList(null);
    go(key);
  };

  return (
    <>
      {available && view === 'serit' && (
        <button
          {...opener}
          className="rota-guide-rail"
          aria-label={`${place}. Konuşmadaki soruları listele`}
          onPointerEnter={peek}
          onPointerLeave={leavePeek}
          onClick={(event) => {
            const tick = !coarsePointer() && event.target.closest('[data-tick]');
            if (tick) go(tick.dataset.tick);
            else toggleList();
          }}
        >
          {turns.map((turn, index) => <span key={turn.key} data-tick={turn.key} data-current={index === current || undefined} />)}
        </button>
      )}
      {available && view === 'dizin' && headSlot && createPortal(
        <button {...opener} className="rota-guide-index" aria-label={`${place}. Konuşmadaki soruları listele`} title="Sorular arasında gezin" onClick={toggleList}>
          <Icons.List size={15} aria-hidden="true" /><span><i>Soru </i>{current + 1} / {turns.length}</span><Icons.ChevronDown size={14} aria-hidden="true" />
        </button>,
        headSlot
      )}
      {available && view === 'sabit' && (
        <div className={`rota-guide-row${rowShown ? ' is-shown' : ''}`} inert={rowShown ? undefined : ''}
          onPointerEnter={() => setRowInUse(true)} onPointerLeave={(event) => setRowInUse(event.currentTarget.contains(document.activeElement))}
          onFocus={() => setRowInUse(true)} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setRowInUse(false); }}>
          <button {...opener} className="rota-guide-question" title="Bütün sorular" onClick={toggleList}>
            {passed && <span className="rota-guide-text">{turns[current].user.content}</span>}
            <span className="rota-guide-place">{passed ? `${current + 1} / ${turns.length}` : place}</span>
            <Icons.ChevronDown size={14} aria-hidden="true" />
          </button>
          {turns.length > 1 && (
            <>
              <button type="button" className="icon-btn" aria-label="Önceki soru" title="Önceki soru (Alt+↑)" onClick={() => step(-1, { focus: false })}><Icons.ChevronUp size={16} aria-hidden="true" /></button>
              <button type="button" className="icon-btn" aria-label="Sonraki soru" title="Sonraki soru (Alt+↓)" onClick={() => step(1, { focus: false })}><Icons.ChevronDown size={16} aria-hidden="true" /></button>
            </>
          )}
        </div>
      )}
      {list && available && (
        <QuestionList id={listId} view={view} turns={turns} currentKey={turns[current].key} focused={list === 'open'} listRef={listRef} onPick={onPick}
          onPointerEnter={() => clearTimeout(peekTimer.current)} onPointerLeave={leavePeek}
          onFocus={(event) => { trackFocus(event); if (event.target.tagName === 'INPUT') setList('open'); }}
          onBlur={(event) => {
            releaseFocus(event);
            if (event.currentTarget.contains(event.relatedTarget) || openerRef.current?.contains(event.relatedTarget)) return;
            if (list === 'peek' && !event.currentTarget.matches(':hover')) leavePeek();
            else if (list === 'open' && event.relatedTarget) setList(null);
          }} />
      )}
      {sourceSlot && turns.length > 0 && createPortal(<ReadingSources answer={turns[current].answer} />, sourceSlot)}
      <span className="sr-only" role="status">{spoken}</span>
    </>
  );
}
