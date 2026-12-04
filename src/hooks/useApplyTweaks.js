'use client';
import { useEffect } from 'react';
import { fontScaleStyleForTweaks } from '../lib/tweaksBootstrap.js';
import { setAppDateDisplayFormat } from '../scheduling/dates';

// Vurgu ön ayarlarının SAKLANAN değerleri değişmez. Her ön ayar için,
// kontrast güvenli türetilmiş tonlar burada tanımlanır:
//   fill    — dolgulu yüzeyler (birincil düğme, seçili bölüm); `fg` ile en az 4.5:1.
//   inkLight/inkDark — açık ve koyu yüzeylerde vurgu renginde METİN için 4.5:1 tonu.
// Göstergelerde (seçim çubuğu, odak halkası) vurgunun kendisi kullanılır.
export const ACCENT_PRESETS = {
  '#3b82f6': { fg: 'white', fill: '#2563eb', inkLight: '#1d4ed8', inkDark: '#60a5fa' },
  '#8b5cf6': { fg: 'white', fill: '#7c3aed', inkLight: '#6d28d9', inkDark: '#a78bfa' },
  '#f43f5e': { fg: 'white', fill: '#e11d48', inkLight: '#be123c', inkDark: '#fb7185' },
  '#10b981': { fg: 'white', fill: '#047857', inkLight: '#047857', inkDark: '#34d399' },
  '#f59e0b': { fg: '#1c1400', fill: '#f59e0b', inkLight: '#b45309', inkDark: '#fbbf24' },
  '#0ea5e9': { fg: 'white', fill: '#0369a1', inkLight: '#0369a1', inkDark: '#38bdf8' }
};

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
    const root = document.documentElement;
    const preset = ACCENT_PRESETS[tweaks.accent] || {};
    root.style.setProperty('--accent', tweaks.accent);
    root.style.setProperty('--accent-strong', preset.fill || tweaks.accent);
    root.style.setProperty('--accent-soft', tweaks.accent + '20');
    root.style.setProperty('--accent-fg', preset.fg || 'white');
    root.style.setProperty('--accent-fill', preset.fill || tweaks.accent);
    root.style.setProperty('--accent-ink-light', preset.inkLight || tweaks.accent);
    root.style.setProperty('--accent-ink-dark', preset.inkDark || tweaks.accent);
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
