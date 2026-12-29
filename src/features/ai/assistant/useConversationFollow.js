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
const isControl = (target) => Boolean(target?.closest?.('button, a, summary, [role="button"], .assistant-chart [tabindex], .answer-sheet-chart [tabindex]'));

const UP_KEYS = new Set(['ArrowUp', 'PageUp', 'Home']);
const isUpKey = ({ key, shiftKey }) => UP_KEYS.has(key) || (key === ' ' && shiftKey);

/** İç alanın hareket yönünde kaydırma payı var mı? */
function scrollsWithin(target, node, down = false) {
  for (let inner = target; inner && inner !== node; inner = inner.parentElement) {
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
  const touchRef = useRef(0);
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

  const onUse = (event) => {
    if (['Shift', 'Control', 'Alt', 'Meta'].includes(event.key) || !isControl(event.target)) return;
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
    placeRef.current.navigating = false;
    if (deltaY < 0) leave(target);
    else resumeAtEnd(target);
  };

  const onTouchStart = ({ touches }) => { touchRef.current = touches[0].clientY; };

  const onTouchMove = ({ touches, target }) => {
    if (touches.length !== 1 || !scrollRef.current?.contains(target)) return;
    placeRef.current.navigating = false;
    const delta = touches[0].clientY - touchRef.current;
    touchRef.current = touches[0].clientY;
    if (delta > MOVE_PX) leave(target);
    if (delta < -MOVE_PX) resumeAtEnd(target);
  };

  const onKeyDown = (event) => {
    if (event.defaultPrevented || event.altKey || event.nativeEvent?.isComposing || !scrollRef.current?.contains(event.target)) return;
    if (isUpKey(event) || ['PageDown', 'ArrowDown', 'End', ' '].includes(event.key)) placeRef.current.navigating = false;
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

  return { scrollRef, following, jump, goTo, handlers: { onScroll, onFocus: () => { placeRef.current.gliding = false; }, onWheel, onTouchStart, onTouchMove, onKeyDown, onPointerDownCapture: onUse, onKeyDownCapture: onUse } };
}
