'use client';
import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useReducedMotion } from '../../hooks/useReducedMotion.js';
import { LEAVE_MS, drawTerrain } from './bootTerrain.js';
import { Stage } from './Stage.jsx';

function BootTerrain({ moving, leaving }) {
  const canvasRef = useRef(null);
  const openedAt = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext?.('2d');
    if (!context) return undefined;
    openedAt.current ??= performance.now();
    // Uygulama kurulurken geçen süre harekete sayılmaz; çıkış ilk çizilen kareden sonra başlar.
    let leftAt = null;
    let drawn = false;
    let frame = 0;

    const draw = () => {
      const now = performance.now();
      const { clientWidth: width, clientHeight: height } = canvas;
      if (moving) frame = requestAnimationFrame(draw);
      if (!width || !height) return;
      if (leaving && drawn) leftAt ??= now;
      drawn = true;
      const density = Math.min(2, window.devicePixelRatio || 1);
      const [pixelWidth, pixelHeight] = [Math.round(width * density), Math.round(height * density)];
      if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
        canvas.width = pixelWidth;
        canvas.height = pixelHeight;
      }
      context.setTransform(density, 0, 0, density, 0, 0);
      drawTerrain(context, {
        width,
        height,
        moving,
        time: now - openedAt.current,
        leave: leftAt === null ? 0 : Math.min(1, (now - leftAt) / LEAVE_MS),
      });
    };

    draw();
    // Durağan arazi kendiliğinden yeniden çizilmez; boyut değişince çizilir.
    const resized = moving || typeof ResizeObserver !== 'function' ? null : new ResizeObserver(draw);
    resized?.observe(canvas);
    return () => {
      cancelAnimationFrame(frame);
      resized?.disconnect();
    };
  }, [leaving, moving]);

  return <canvas ref={canvasRef} className="app-boot-terrain" aria-hidden="true" />;
}

/**
 * Perdenin çizimi. Arazi oturum doğrulandıktan sonra (`terrain`) bir kez yükselir: eş yükselti
 * haritası eğilir, rota veriler gelince zirveye tamamlanır. `leaving`
 * verildiğinde uygulama altta çalışmaya başlamıştır: ekran tıklamaları geçirir
 * ve zirveye yaklaşıp kaybolur.
 */
function Curtain({ title, message, actions = null, terrain = true, leaving = false, onLeft }) {
  const titleId = useId();
  const reduced = useReducedMotion();

  useEffect(() => {
    if (!leaving) return undefined;
    if (reduced) { onLeft(); return undefined; }
    let timer;
    // Süre ilk kareden sayılır: uygulama kurulurken geçen zaman geçişi yarıda kesmez.
    const frame = requestAnimationFrame(() => { timer = setTimeout(onLeft, LEAVE_MS); });
    return () => { cancelAnimationFrame(frame); clearTimeout(timer); };
  }, [leaving, onLeft, reduced]);

  return (
    <Stage
      className={`app-boot${leaving ? ' is-leaving' : ''}`}
      labelledBy={titleId}
      inert={leaving ? '' : undefined}
      aria-hidden={leaving || undefined}
      backdrop={terrain ? <BootTerrain moving={!reduced && !actions} leaving={leaving} /> : null}
    >
      <div className="stage-copy" role={actions ? 'alert' : 'status'}>
        <h1 id={titleId}>{title}</h1>
        <p>{message}</p>
      </div>
      {actions
        ? <div className="app-boot-actions">{actions}</div>
        : (
          <div className="app-boot-progress" role="progressbar" aria-label={title} aria-busy="true">
            <span />
          </div>
        )}
    </Stage>
  );
}

const BootContext = createContext(null);

/**
 * Açılış perdesinin tek sahibi. Oturum kapısı ile veri sınırı ayrı bileşenlerdir;
 * perde ikisinin üstünde yaşadığı için oturum denetiminden veri yüklemeye
 * geçerken sökülüp yeniden kurulmaz, canlandırması baştan başlamaz.
 */
export function BootCurtain({ children }) {
  const [screen, setScreen] = useState(null);
  const show = useCallback((next) => {
    setScreen((current) => next ?? (current && { ...current, leaving: true }));
  }, []);
  const drop = useCallback(() => setScreen(null), []);

  return (
    <BootContext.Provider value={show}>
      {children}
      {screen && <Curtain {...screen} onLeft={drop} />}
    </BootContext.Provider>
  );
}

/**
 * Uygulama hazır olana kadar gösterilen açılış ekranı. Yerinde bir şey çizmez,
 * perdenin ne göstereceğini bildirir; söküldüğünde perde uygulamanın üzerinden
 * çekilir. Aynı anda yerine başka bir açılış ekranı gelirse perde kesintisiz kalır.
 */
export function BootScreen(screen) {
  const show = useContext(BootContext);
  // Boyamadan önce bildirilir: iki adım arasında boş kare görünmez.
  useLayoutEffect(() => { show(screen); });
  useLayoutEffect(() => () => show(null), [show]);
  return null;
}
