'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { canUseFullscreen, leaveBrowserFullscreen, useBrowserFullscreen } from '../../hooks/useBrowserFullscreen.js';
import { modalTrapDepth } from '../../hooks/useModalFocusTrap.js';
import { resolveScreenView } from './screenView.js';

const TYPING = 'textarea, select, [contenteditable="true"], input:not([type="checkbox"], [type="radio"], [type="range"], [type="button"])';

/** Açılışta tam ekran her sayfa yüklemesinde bir kez denenir; kabuk yeniden kurulunca yinelenmez. */
let openedAtStart = false;

/**
 * Tam ekran: tarayıcının tam ekranı, yalnızca sayfayı bırakan odak görünümü ya da ikisi birlikte.
 *
 * Açılışta tam ekran önce hemen istenir: girişteki tıklama hâlâ geçerliyse ya da kurum siteye izin verdiyse tarayıcı kabul
 * eder. Reddederse ilk tıklama ya da tuş beklenir; tarayıcılar bunun dışında kendiliğinden başlatmaya izin vermez.
 * Tarayıcı tam ekranı açamıyorsa odak görünümü açılır. Çıkış her zaman ekrandaki düğmeden ve Esc ile yapılır.
 */
export function useScreenView({ preference, openAtStart, ready, headingRef }) {
  const mode = resolveScreenView(preference);
  const latestMode = useRef(mode);
  useEffect(() => { latestMode.current = mode; }, [mode]);
  const fullscreen = useBrowserFullscreen();
  const [focused, setFocused] = useState(false);
  const [refused, setRefused] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const pending = useRef(false);
  const active = fullscreen || focused;

  const enter = useCallback(async (view = mode) => {
    if (pending.current) return;
    setRefused(false);
    if (view === 'odak' || !canUseFullscreen()) {
      setFocused(true);
      return;
    }
    pending.current = true;
    try {
      await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
      if (view === 'ikisi' && document.fullscreenElement) setFocused(true);
    } catch {
      setRefused(true);
    } finally {
      pending.current = false;
    }
  }, [mode]);

  const exit = useCallback(() => {
    setFocused(false);
    return leaveBrowserFullscreen();
  }, []);

  // Tarayıcının tam ekranından Esc, F11 ya da sistem hareketiyle çıkılınca odak görünümü de kapanır.
  const wasFullscreen = useRef(fullscreen);
  useEffect(() => {
    if (wasFullscreen.current && !fullscreen) setFocused(false);
    wasFullscreen.current = fullscreen;
  }, [fullscreen]);

  // Basılan düğme (hesap menüsü, çıkış) görünümle birlikte kalktıysa odak sayfa başlığına geçer.
  const shown = useRef({ active, focused });
  useEffect(() => {
    const before = shown.current;
    if (before.active === active && before.focused === focused) return undefined;
    shown.current = { active, focused };
    if (before.active !== active) {
      const opened = focused ? 'Odak görünümü açıldı.' : 'Tam ekran açıldı.';
      setAnnouncement(active ? `${opened} Çıkmak için Esc tuşuna basın.` : 'Tam ekran kapandı.');
    }
    const frame = requestAnimationFrame(() => {
      const current = document.activeElement;
      if (!current || current === document.body || current.closest('[hidden], [inert]')) {
        (document.querySelector?.('.stage:not([aria-hidden="true"]) .stage-main h1[tabindex]') ?? headingRef.current)?.focus({ preventScroll: true });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [active, focused, headingRef]);

  // Tarayıcının tam ekranında Esc tarayıcınındır. Odak görünümünde açık pencere, menü, yandaki Bilgin ve yazı alanı
  // Esc'i önce kullanır; bu yüzden karar, olayı dinleyen herkes işini bitirdikten sonra verilir.
  useEffect(() => {
    if (!focused || fullscreen || !ready) return undefined;
    const onKey = (event) => {
      if (event.key !== 'Escape' || event.repeat || event.isComposing || event.keyCode === 229 || modalTrapDepth() || event.target.closest?.(TYPING)) return;
      setTimeout(() => { if (!event.defaultPrevented) setFocused(false); });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [focused, fullscreen, ready]);

  const [starting, setStarting] = useState(() => Boolean(openAtStart) && !openedAtStart);
  useEffect(() => {
    if (!ready) return undefined;
    openedAtStart = true;
    if (!starting) return undefined;
    const start = (event) => {
      if (event?.type === 'keydown' && (event.isComposing || event.keyCode === 229 || event.repeat || event.key === 'Escape' || /^F\d/.test(event.key) || event.ctrlKey || event.metaKey || event.altKey)) return;
      // Sayfanın kendi ürettiği tıklama (dosya indirme gibi) kullanıcı eylemi sayılmaz; tarayıcı onu reddeder.
      if (event && navigator.userActivation?.isActive === false) return;
      setStarting(false);
      if (!document.fullscreenElement) enter();
    };
    if (mode === 'odak' || !canUseFullscreen()) {
      start();
      return undefined;
    }
    // Hemen yapılan bu denemenin reddi kullanıcıya bildirilmez; aşağıdaki dinleyiciler bekler. Etki bu sırada yeniden
    // kurulsa da başarı geçerlidir: tarayıcı aynı tıklamayla ikinci isteği kabul etmez.
    document.documentElement.requestFullscreen({ navigationUI: 'hide' }).then(() => {
      if (!document.fullscreenElement) return;
      setStarting(false);
      if (latestMode.current === 'ikisi') setFocused(true);
    }, () => {});
    // Pencere sürükleme tıklamasını bastırdıktan sonra, iç denetimlerden önce yakala.
    document.addEventListener('click', start, true);
    window.addEventListener('keydown', start, true);
    return () => {
      document.removeEventListener('click', start, true);
      window.removeEventListener('keydown', start, true);
    };
  }, [starting, ready, mode, enter]);

  return { active, focused, refused, announcement, enter, exit, dismiss: () => setRefused(false) };
}
