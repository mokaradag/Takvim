'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { followState } from './assistantInteraction.js';

/** Bu orandan büyük büyüme (tek parça gelen yanıt) kayarak, akan metnin satırları anında izlenir. */
const GLIDE_SHARE = 0.35;
/** Bir pikselden küçük oynama yön sayılmaz: tarayıcı kesirli konumu yuvarlar. */
const MOVE_PX = 1;

const remaining = (node) => node.scrollHeight - node.clientHeight - node.scrollTop;
const atBottom = (node) => remaining(node) < 1;
/** Konuşmanın içindeki denetimler (grafik görünümü, kaynak listesi) yanıtın boyunu okurun isteğiyle değiştirir. */
const isControl = (target) => Boolean(target?.closest?.('button, summary, [role="button"], .assistant-chart [tabindex], .answer-sheet-chart [tabindex]'));

const UP_KEYS = new Set(['ArrowUp', 'PageUp', 'Home']);
const isUpKey = ({ key, shiftKey }) => UP_KEYS.has(key) || (key === ' ' && shiftKey);

/** İç alanın hareket yönünde kaydırma payı var mı? */
function scrollsWithin(target, node, down = false) {
  for (let inner = target; inner && inner !== node; inner = inner.parentElement) {
    const style = window.getComputedStyle(inner);
    const overflow = style.overflowY || style.overflow;
    if (overflow && !['auto', 'scroll', 'overlay'].includes(overflow)) continue;
    if (down ? remaining(inner) >= MOVE_PX : inner.scrollTop > 0) return true;
  }
  return false;
}

/**
 * Konuşmanın alt kenarını izler: yeni soru, akan metin ve sonradan yerleşen bölümler (tablo, grafik, künye, büyüyen
 * yazma alanı) görünümü en altta tutar. Okur yukarı kaydırınca ya da konuşmadaki bir denetimi kullanınca izleme durur;
 * alt kenara dönünce, en yeniye dönme düğmesiyle ya da yeni bir yanıt istenince sürer. Yukarı yönelim (tekerlek, dokunma, klavye)
 * konum değişmeden de izlemeyi durdurur: akan her satırın yenilediği kayma, okurun hareketini yutardı.
 */
export function useConversationFollow({ conversationKey, turnCount, reading, hasNotice, growth, waiting, reducedMotion = false }) {
  const scrollRef = useRef(null);
  const placeRef = useRef({ following: true, top: 0, held: false, gliding: false });
  const touchRef = useRef(null);
  const [following, setFollowing] = useState(true);

  const setFollow = useCallback((next) => {
    placeRef.current.following = next;
    setFollowing(next);
  }, []);

  const toEnd = useCallback((smooth = false) => {
    const node = scrollRef.current;
    if (!node) return;
    if (typeof node.scrollTo === 'function') node.scrollTo({ top: node.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
    else node.scrollTop = node.scrollHeight;
    placeRef.current.top = node.scrollTop;
    placeRef.current.gliding = smooth && !atBottom(node);
    placeRef.current.destination = node.scrollHeight - node.clientHeight;
  }, []);

  const keepUp = useCallback(() => {
    const node = scrollRef.current;
    const place = placeRef.current;
    // Tarayıcı yukarı hareketi uygulamış ancak kaydırma olayını henüz iletmemiş olabilir.
    if (place.held || !place.following || !node || (node.scrollTop < place.top && !atBottom(node))) return;
    if (place.gliding && !reducedMotion) return;
    toEnd(!reducedMotion && remaining(node) > node.clientHeight * GLIDE_SHARE);
  }, [toEnd, reducedMotion]);

  const previous = useRef(null);
  useEffect(() => {
    const last = previous.current;
    previous.current = { conversationKey, turnCount, waiting };
    if (last?.conversationKey === conversationKey && (turnCount < last.turnCount
      || (turnCount === last.turnCount && (!waiting || last.waiting)))) return;
    placeRef.current.navigating = false;
    placeRef.current.held = false;
    setFollow(followState({ following: placeRef.current.following, reason: 'open' }));
    toEnd();
  }, [conversationKey, turnCount, waiting, setFollow, toEnd]);

  useEffect(() => { keepUp(); }, [growth, hasNotice, keepUp]);

  // Metin değişmeden de boy değişir: çizilen grafik, açılan künye, daralan pencere, büyüyen yazma alanı.
  useEffect(() => {
    const node = scrollRef.current;
    if (!node || typeof ResizeObserver !== 'function') return undefined;
    const observer = new ResizeObserver(() => {
      if (placeRef.current.held || atBottom(node)) setFollow(!placeRef.current.held);
      else keepUp();
      reading?.current?.();
    });
    observer.observe(node);
    for (const turn of node.children) observer.observe(turn);
    return () => observer.disconnect();
  }, [conversationKey, turnCount, hasNotice, keepUp, setFollow, reading]);

  const onScroll = (event) => {
    const node = event.currentTarget;
    const place = placeRef.current;
    const moved = node.scrollTop - place.top;
    place.top = node.scrollTop;
    if (moved < 0 || atBottom(node)) place.gliding = false;
    if (place.gliding && node.scrollTop >= place.destination - 1) toEnd();
    // Yanıt akarken alt kenar sürekli uzaklaşır: aşağı inen okur son satırlara varınca izleme döner.
    const arrived = moved > MOVE_PX && followState({ following: false, reason: 'scroll', metrics: node });
    const next = atBottom(node) || (moved >= 0 && (place.following || arrived));
    if (next && moved > 0 && !place.navigating) place.held = false;
    if ((next && !place.held) !== place.following) setFollow(next && !place.held);
  };

  const manual = () => {
    placeRef.current.navigating = false;
    reading?.current?.(true);
  };

  const onUse = (event) => {
    const surface = scrollRef.current;
    if (!surface?.contains(event.target)) return;
    if (event.type === 'pointerdown' && event.target === surface && event.nativeEvent.offsetX >= surface.clientWidth) manual();
    if (['Shift', 'Control', 'Alt', 'Meta'].includes(event.key) || !(isControl(event.target) || event.target.closest?.('a'))) return;
    placeRef.current.held = true;
    const node = scrollRef.current;
    if (placeRef.current.gliding) node.scrollTo({ top: node.scrollTop, behavior: 'auto' });
    placeRef.current.gliding = false;
    setFollow(false);
  };

  const leave = (target) => {
    const node = scrollRef.current;
    const place = placeRef.current;
    if (!place.following || (!place.gliding && node.scrollTop <= 0) || scrollsWithin(target, node)) return;
    if (place.gliding) node.scrollTo({ top: node.scrollTop, behavior: 'auto' });
    place.gliding = false;
    place.top = node.scrollTop;
    setFollow(false);
  };

  const resumeAtEnd = (target) => {
    const node = scrollRef.current;
    if (!atBottom(node) || scrollsWithin(target, node, true)) return;
    placeRef.current.held = false;
    setFollow(true);
  };

  const onWheel = ({ deltaX, deltaY, ctrlKey, shiftKey, target }) => {
    if (ctrlKey || shiftKey || !deltaY || Math.abs(deltaX) > Math.abs(deltaY) || !scrollRef.current?.contains(target)) return;
    if (scrollsWithin(target, scrollRef.current, deltaY > 0)) return;
    manual();
    if (deltaY < 0) leave(target);
    else resumeAtEnd(target);
  };

  const clearTouch = () => { touchRef.current = null; };
  const onTouchStart = ({ touches }) => {
    touchRef.current = touches.length === 1 ? { origin: touches[0], last: touches[0] } : null;
  };

  const onTouchMove = ({ touches, target }) => {
    const gesture = touchRef.current;
    if (!gesture || touches.length !== 1 || touches[0].identifier !== gesture.origin.identifier) return clearTouch();
    if (!scrollRef.current?.contains(target)) return;
    const point = touches[0];
    const delta = point.clientY - gesture.last.clientY;
    gesture.last = point;
    if (Math.abs(delta) <= MOVE_PX || Math.abs(point.clientX - gesture.origin.clientX) >= Math.abs(point.clientY - gesture.origin.clientY)) return;
    if (scrollsWithin(target, scrollRef.current, delta < 0)) return;
    manual();
    if (delta > 0) leave(target);
    else resumeAtEnd(target);
  };

  const onKeyDown = (event) => {
    if (event.defaultPrevented || event.altKey || event.nativeEvent?.isComposing || !scrollRef.current?.contains(event.target)) return;
    if (isControl(event.target) || event.target.closest?.('input, textarea, select') || scrollsWithin(event.target, scrollRef.current, !isUpKey(event))) return;
    if (isUpKey(event) || ['PageDown', 'ArrowDown', 'End', ' '].includes(event.key)) manual();
    if (event.key === 'End') resumeAtEnd(event.target);
    if (isUpKey(event)) leave(event.target);
    else if (['PageDown', 'ArrowDown', 'End', ' '].includes(event.key)) placeRef.current.gliding = false;
  };

  const jump = ({ focus = true } = {}) => {
    if (focus) scrollRef.current?.focus?.({ preventScroll: true });
    placeRef.current.navigating = false;
    placeRef.current.held = false;
    setFollow(followState({ following: false, reason: 'jump' }));
    toEnd(!reducedMotion);
  };

  /** Bir soruya gider ve izlemeyi durdurur: süren yanıt okuru geri çekmez. `clearance` sorunun üstünde kalan boşluktur. */
  const goTo = (section, clearance) => {
    const node = scrollRef.current;
    const top = Math.max(0, Math.min(section.offsetTop - clearance, node.scrollHeight - node.clientHeight));
    placeRef.current.held = true;
    placeRef.current.gliding = false;
    placeRef.current.navigating = true;
    setFollow(false);
    // Soru zaten yerindeyse kayacak bir şey yoktur; yanıt sonradan uzasa da görünüm burada kalır.
    const near = Math.abs(top - node.scrollTop) <= MOVE_PX;
    node.scrollTo({ top, behavior: reducedMotion || near ? 'auto' : 'smooth' });
  };

  return { scrollRef, following, jump, goTo, handlers: { onScroll, onFocus: () => { placeRef.current.gliding = false; }, onWheel, onTouchStart, onTouchMove, onTouchEnd: clearTouch, onTouchCancel: clearTouch, onKeyDown, onPointerDownCapture: onUse, onKeyDownCapture: onUse } };
}
