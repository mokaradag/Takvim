'use client';
import { useEffect, useId, useRef } from 'react';
import { useReducedMotion } from '../../hooks/useReducedMotion.js';
import { LEAVE_MS, drawTerrain } from './bootTerrain.js';
import { Stage } from './Stage.jsx';

/** Rotada geçilmiş durak: oturum denetlenirken ilk, veriler yüklenirken ikinci. */
export const BOOT_STEPS = { SESSION: 0, DATA: 1 };

// Oturum denetimi ve veri yükleme ayrı bileşenlerdir. Süre burada tutulur ki
// birinden diğerine geçerken arazi yeniden yükselmeye başlamasın.
let openedAt = null;

function BootTerrain({ reached, moving, leaving }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext?.('2d');
    if (!context) return undefined;
    openedAt ??= performance.now();
    const leftAt = leaving ? performance.now() : null;
    let frame = 0;

    const draw = () => {
      const now = performance.now();
      const { clientWidth: width, clientHeight: height } = canvas;
      if (moving) frame = requestAnimationFrame(draw);
      if (!width || !height) return;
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
        reached,
        moving,
        time: now - openedAt,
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
  }, [leaving, moving, reached]);

  return <canvas ref={canvasRef} className="app-boot-terrain" aria-hidden="true" />;
}

/**
 * Uygulama hazır olana kadar gösterilen açılış ekranı.
 *
 * Eş yükselti haritası eğilip araziye dönüşür; rota, gerçekten tamamlanan her
 * adımda bir sonraki durağa ilerler. `leaving` verildiğinde uygulama altta
 * çalışmaya başlamıştır: ekran tıklamaları geçirir ve zirveye yaklaşıp kaybolur.
 */
export function BootScreen({ step, title, message, progressLabel = null, actions = null, leaving = false, onLeft }) {
  const titleId = useId();
  const reduced = useReducedMotion();

  useEffect(() => {
    if (!leaving) return undefined;
    const timer = setTimeout(() => {
      openedAt = null;
      onLeft();
    }, reduced ? 0 : LEAVE_MS);
    return () => clearTimeout(timer);
  }, [leaving, onLeft, reduced]);

  return (
    <Stage
      className={`app-boot${leaving ? ' is-leaving' : ''}`}
      labelledBy={titleId}
      aria-hidden={leaving || undefined}
      backdrop={<BootTerrain reached={step} moving={!reduced && !actions} leaving={leaving} />}
    >
      <div className="stage-copy" role={actions ? 'alert' : 'status'}>
        <h1 id={titleId}>{title}</h1>
        <p>{message}</p>
      </div>
      {actions
        ? <div className="app-boot-actions">{actions}</div>
        : (
          <div className="app-boot-progress" role="progressbar" aria-label={progressLabel ?? title} aria-busy="true">
            <span />
          </div>
        )}
    </Stage>
  );
}
