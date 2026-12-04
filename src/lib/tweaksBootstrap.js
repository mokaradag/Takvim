/**
 * Görünüm tercihlerinin İLK BOYAMADAN önce uygulanması.
 *
 * `useApplyTweaks` gövde sınıflarını bir React etkisinde yazar ve yalnızca
 * `AppShell` monte edildikten sonra çalışır. `ApplicationRoot` ise ondan önce
 * Veri Kipi penceresini, kurumsal oturum kapısını ve yükleme ekranını çizer:
 * yüksek karşıtlığı açmış bir kullanıcı, bu uzun ömürlü ekranlar boyunca
 * erişilebilirlik ayarını kaybediyordu. "Hareketi azalt" ise daha da geç
 * uygulandığı için kip seçim penceresinin giriş animasyonu her açılışta bir kez
 * görünüyordu.
 *
 * Yazı ÖLÇEĞİ de aynı nedenle burada uygulanır: yalnızca `useApplyTweaks`
 * içinde yazıldığında, büyütülmüş yazı seçen kullanıcı bu ekranları %100'de
 * görüyor ve `AppShell` monte olduğunda ekran bir kez zıplıyordu.
 *
 * Bu yüzden saklanan tercihler, uygulama paketi çalışmadan ÖNCE gövdeye
 * yazılır. Betik `<body>` etiketinin İLK ÇOCUĞU olarak engelleyici çalışır
 * (bkz. app/layout.js); `document.body` o anda vardır. Tek yaptığı
 * `localStorage` okuyup sınıf/stil yazmaktır.
 */

import { mergeTweakPreferences, TWEAK_DEFAULTS } from './tweaks-defaults.js';

export const TWEAKS_STORAGE_KEY = 'mergen_rota_tweaks_v1';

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
  '#f59e0b': { fg: '#1c1400', fill: '#f59e0b', inkLight: '#92400e', inkDark: '#fbbf24' },
  '#0ea5e9': { fg: 'white', fill: '#0369a1', inkLight: '#0369a1', inkDark: '#38bdf8' }
};

/** Saklanan özel renkleri korur ve ön plan ile dolgu tonlarını okunur tutar. */
export function applyAccent(style, value, presets, defaultAccent) {
  const hex = typeof value === 'string' ? value.trim().toLowerCase() : '';
  const accent = /^#[0-9a-f]{6}$/.test(hex) ? hex
    : /^#[0-9a-f]{3}$/.test(hex) ? '#' + [...hex.slice(1)].map((digit) => digit.repeat(2)).join('')
    : defaultAccent;
  const preset = presets[accent];

  function luminance(rgb) {
    const [red, green, blue] = rgb.map((channel) => {
      const srgb = channel / 255;
      return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  }

  function accessibleInk(rgb, background, endpoint) {
    const base = luminance(background);
    for (let step = 0; step <= 20; step++) {
      const candidate = rgb.map((channel) => Math.round(channel + (endpoint - channel) * step / 20));
      const light = luminance(candidate);
      if ((Math.max(light, base) + 0.05) / (Math.min(light, base) + 0.05) >= 4.5) {
        return '#' + candidate.map((channel) => channel.toString(16).padStart(2, '0')).join('');
      }
    }
  }

  let tones = preset;
  if (!tones) {
    const rgb = accent.slice(1).match(/../g).map((channel) => parseInt(channel, 16));
    tones = {
      fg: 'white',
      fill: accessibleInk(rgb, [255, 255, 255], 0),
      inkLight: accessibleInk(rgb, [223, 229, 239], 0),
      inkDark: accessibleInk(rgb, [42, 50, 64], 255)
    };
  }
  style.setProperty('--accent', accent);
  style.setProperty('--accent-strong', tones.fill);
  style.setProperty('--accent-soft', accent + '20');
  style.setProperty('--accent-fg', tones.fg);
  style.setProperty('--accent-fill', tones.fill);
  style.setProperty('--accent-ink-light', tones.inkLight);
  style.setProperty('--accent-ink-dark', tones.inkDark);
  style.setProperty('--accent-indicator-dark', preset ? accent : tones.inkDark);
}

/** Gövde sınıflarını saklanan tercihlerden türetir. */
export function bodyClassesForTweaks(tweaks = {}) {
  tweaks = mergeTweakPreferences(TWEAK_DEFAULTS, tweaks);
  const classes = [tweaks.theme === 'light' ? 'theme-light' : 'theme-dark'];
  if (tweaks.reduceMotion) classes.push('reduce-motion');
  if (tweaks.highContrast) classes.push('high-contrast');
  if (tweaks.showEmblem === false) classes.push('no-emblem');
  return classes;
}

/** Yazı ölçeğinin gövde/kök değişkenleri (bkz. hooks/useApplyTweaks.js). */
export function fontScaleStyleForTweaks(tweaks = {}) {
  const scale = Number(tweaks.fontScale) || 1;
  return {
    zoom: String(scale),
    // `zoom` genişliği de ölçekler; görünüm alanı değişkenleri bu yüzden aynı
    // oranda geri bölünür.
    viewportHeight: `calc(100vh / ${scale})`,
    viewportWidth: `calc(100vw / ${scale})`
  };
}

/**
 * `<body>` etiketinin ilk çocuğu olarak gömülen engelleyici betik.
 *
 * Kaynak metin olarak tutulur çünkü paket yüklenmeden çalışması gerekir.
 * Depolama okunamıyorsa (gizli sekme, kapalı çerezler) sessizce varsayılanla
 * devam eder: erişilebilirlik ayarı bir hata yüzünden uygulamayı kilitlemez.
 */
export const TWEAKS_BOOTSTRAP_SCRIPT = `(function(){try{
var t=${JSON.stringify(TWEAK_DEFAULTS)};
try{
var raw=localStorage.getItem(${JSON.stringify(TWEAKS_STORAGE_KEY)});
var p=raw?JSON.parse(raw):{};
t=(${mergeTweakPreferences.toString()})(t,p);
}catch(e){}
var c=document.body.classList;
c.toggle('theme-light',t.theme==='light');
c.toggle('theme-dark',t.theme!=='light');
c.toggle('reduce-motion',!!t.reduceMotion);
c.toggle('high-contrast',!!t.highContrast);
c.toggle('no-emblem',t.showEmblem===false);
var s=Number(t.fontScale)||1;
document.body.style.zoom=String(s);
var r=document.documentElement.style;
(${applyAccent.toString()})(r,t.accent,${JSON.stringify(ACCENT_PRESETS)},${JSON.stringify(TWEAK_DEFAULTS.accent)});
r.setProperty('--app-viewport-h','calc(100vh / '+s+')');
r.setProperty('--app-viewport-w','calc(100vw / '+s+')');
}catch(e){}})();`;
