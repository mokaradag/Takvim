'use client';
import { useEffect } from 'react';
import { ACCENT_PRESETS, applyAccent, fontScaleStyleForTweaks } from '../lib/tweaksBootstrap.js';
import { TWEAK_DEFAULTS } from '../lib/tweaks-defaults.js';
import { setAppDateDisplayFormat } from '../scheduling/dates';

export function useApplyTweaks(tweaks) {
  // Tarih biçimi modül düzeyinde tutulur ve ÇİZİM SIRASINDA uygulanır: etki
  // olarak uygulansaydı seçim değiştikten sonraki ilk çizim boyunca eski biçim
  // görünür, tarihler bir kare geriden gelirdi. İşlem etkisizdir (idempotent).
  setAppDateDisplayFormat(tweaks.dateFormat || 'dd/mm/yyyy');

  useEffect(() => {
    const body = document.body;
    body.classList.toggle('theme-light', tweaks.theme === 'light');
    body.classList.toggle('theme-dark', tweaks.theme !== 'light');
  }, [tweaks.theme]);

  useEffect(() => {
    applyAccent(document.documentElement.style, tweaks.accent, ACCENT_PRESETS, TWEAK_DEFAULTS.accent);
  }, [tweaks.accent]);

  useEffect(() => {
    const density = tweaks.density === 'compact' ? 0.85 : tweaks.density === 'spacious' ? 1.15 : 1;
    document.documentElement.style.setProperty('--density', String(density));
  }, [tweaks.density]);

  useEffect(() => {
    // Değerler açılış betiğiyle ORTAKTIR (bkz. lib/tweaksBootstrap.js): aynı
    // ölçek AppShell monte olmadan önceki ekranlarda da uygulanır, böylece
    // büyütülmüş yazı seçen kullanıcı yerleşim zıplaması görmez.
    //
    // `zoom` yalnızca yüksekliği değil GENİŞLİĞİ de ölçekler: `100vw` ile
    // sınırlanan panel %125 ölçekte 500 pikselik bir görünüm alanında yaklaşık
    // 625 piksel genişliğinde çiziliyor ve sol kenarı kırpılıyordu.
    const { zoom, viewportHeight, viewportWidth } = fontScaleStyleForTweaks({ fontScale: tweaks.fontScale });
    document.body.style.zoom = zoom;
    document.documentElement.style.setProperty('--app-viewport-h', viewportHeight);
    document.documentElement.style.setProperty('--app-viewport-w', viewportWidth);
    return () => {
      // `zoom` da geri alınır: temizlik yalnızca telafi değişkenlerini
      // kaldırdığında gövde ölçekli kalıyor, `100vw` ile sınırlanan paneller
      // yeniden kırpılıyordu — yorumun önlemeyi amaçladığı durumun aynısı.
      document.body.style.removeProperty('zoom');
      document.documentElement.style.removeProperty('--app-viewport-h');
      document.documentElement.style.removeProperty('--app-viewport-w');
    };
  }, [tweaks.fontScale]);

  useEffect(() => {
    document.body.classList.toggle('reduce-motion', !!tweaks.reduceMotion);
  }, [tweaks.reduceMotion]);

  useEffect(() => {
    document.body.classList.toggle('high-contrast', !!tweaks.highContrast);
  }, [tweaks.highContrast]);

  useEffect(() => {
    document.body.classList.toggle('no-emblem', !tweaks.showEmblem);
  }, [tweaks.showEmblem]);

}
