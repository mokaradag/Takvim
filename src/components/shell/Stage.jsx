'use client';
import { useEffect, useRef, useState } from 'react';
import { HEPT_PATHS } from '../ui';
import { AppLogo } from './AppLogo';
import { CompanyLogo, useCompanyLogo } from './CompanyLogo.jsx';
import { leaveBrowserFullscreen, useBrowserFullscreen } from '../../hooks/useBrowserFullscreen.js';
import { ScreenExitButton } from './ScreenExitButton.jsx';

/** Yedigenin hatları içten dışa: üç camgöbeği, ardından iki turuncu. */
const RINGS = [1, 0, 2, 3, 4];

/**
 * Köşedeki kurumsal yedigen.
 *
 * Merkezi ekranın sağ alt köşesindedir; yalnızca sol üst çeyreği görünür.
 * Şekil hiç yer değiştirmez: `rings` arttıkça yeni hat çizilir, çizilmiş olan
 * yerinde kalır. Sahneyle birlikte gelen hatlar sırayla başlar.
 */
export function StageHeptagon({ rings = RINGS.length }) {
  const [opening] = useState(rings);
  return (
    <span className="stage-heptagon" aria-hidden="true">
      <svg viewBox="-147.15 5.9 266.39 264.03" fill="none" focusable="false">
        {RINGS.map((path, index) => (
          <path
            key={path}
            pathLength="1"
            className={`is-${HEPT_PATHS[path].tone}${index < rings ? ' is-drawn' : ''}`}
            style={index && index < opening ? { '--ring-order': index } : undefined}
            d={HEPT_PATHS[path].d}
          />
        ))}
      </svg>
    </span>
  );
}

/**
 * Uygulama açılmadan gösterilen tam ekran sahne: karşılama, veri kaynağı seçimi
 * ve günün özeti aynı lacivert zemini kullanır. Sahnenin tonu temadan
 * bağımsızdır. Kurum logosu, uygulamanın üst çubuğundaki gibi sağ üst
 * köşededir; geçme ve kapatma seçenekleri ana düğmenin yanında durur.
 * Açılış ekranı köşe yedigeni yerine kendi sahnesini `backdrop` ile verir.
 */
export function Stage({
  labelledBy, exitFocus, rings, backdrop = <StageHeptagon rings={rings} />, footer = null, onKeyDown, children, className = '', ...rest
}) {
  const companyLogo = useCompanyLogo();
  const fullscreen = useBrowserFullscreen();
  const main = useRef(null);
  const exitFocused = useRef(false);
  useEffect(() => {
    if (fullscreen || exitFocus || !exitFocused.current) return;
    exitFocused.current = false;
    if (document.activeElement === document.body) (main.current?.querySelector('h1[tabindex]') ?? main.current)?.focus({ preventScroll: true });
  }, [fullscreen, exitFocus]);
  return (
    <div className={`stage theme-dark${className ? ` ${className}` : ''}`} onKeyDown={onKeyDown} {...rest}>
      {backdrop}
      <header className="stage-head" onFocus={event => { exitFocused.current = event.target.matches('.screen-exit'); }}
        onBlur={event => { if (event.target.isConnected) exitFocused.current = false; }}>
        <span className="stage-brand"><AppLogo size={26} /> MERGEN Rota</span>
        {(fullscreen || exitFocus) && !rest['aria-hidden'] && <ScreenExitButton label={exitFocus ? 'Görünümden çık' : undefined} onExit={exitFocus || leaveBrowserFullscreen} />}
        <CompanyLogo className="stage-company-logo" {...companyLogo} />
      </header>
      <main ref={main} tabIndex={-1} className="stage-main" aria-labelledby={labelledBy}>{children}</main>
      {footer && <footer className="stage-foot">{footer}</footer>}
    </div>
  );
}

/** Sahne başlığı; adım değişince odak başlığa geçer ve ekran okuyucu onu okur. */
export function StageTitle({ id, children }) {
  const ref = useRef(null);
  useEffect(() => { ref.current?.focus({ preventScroll: true }); }, []);
  return <h1 id={id} ref={ref} tabIndex={-1}>{children}</h1>;
}
