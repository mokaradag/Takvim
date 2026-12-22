/**
 * Görünüm tercihlerinin İLK BOYAMADAN önce uygulanması.
 *
 * `useApplyTweaks` gövde sınıflarını bir React etkisinde yazar ve yalnızca
 * `AppShell` monte edildikten sonra çalışır. `ApplicationRoot` ise ondan önce
 * Veri Kipi penceresini, kurumsal oturum kapısını ve yükleme ekranını çizer:
 * yüksek karşıtlığı açmış bir kullanıcı, bu uzun ömürlü ekranlar boyunca
 * erişilebilirlik ayarını kaybediyordu. Animasyon tercihi ise daha da geç
 * uygulandığı için, animasyonları kapatmış kullanıcı giriş geçişini her
 * açılışta bir kez görüyordu.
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

// ── Vurgu aileleri ────────────────────────────────────────────────────
// Kullanıcı bir RENK AİLESİ seçer; açık ve koyu yüzeyler için ayrı ayrı
// ayarlanmış işlevsel tonlar bu tek katalogdan gelir. Saklanan değer (`value`)
// tercih biçimini değiştirmemek için onaltılık renk olarak kalır: Mavi, Mor,
// Gül ve Kehribar önceki sürümlerin saklanan değerleriyle aynıdır, dolayısıyla
// kayıtlı seçimler kendiliğinden yeni aileye eşlenir.
//   fill — birincil düğme, seçili dolgu ve ince göstergeler (yüzeyde ≥ 3:1).
//   fg   — dolgu üzerindeki metin ve simge (dolguya karşı ≥ 4.5:1).
//   ink  — vurgu renginde metin, bağlantı, etkin simge ve odak halkası;
//          zemin, üzerine gelme ve seçim tonu üzerinde ≥ 4.5:1.
// Ayarlar sayfası yalnızca ACCENT_FAMILIES listesini gösterir.
export const ACCENT_FAMILIES = [
  { value: '#003087', name: 'Kurumsal Mavi',
    light: { fill: '#003087', fg: '#ffffff', ink: '#003087' },
    dark: { fill: '#8fb1f5', fg: '#14161c', ink: '#a5c1f8' } },
  { value: '#ff5620', name: 'Turuncu',
    light: { fill: '#c2411c', fg: '#ffffff', ink: '#a33718' },
    dark: { fill: '#ff885e', fg: '#14161c', ink: '#ff9a76' } },
  { value: '#3b82f6', name: 'Mavi',
    light: { fill: '#1d4ed8', fg: '#ffffff', ink: '#1d4ed8' },
    dark: { fill: '#60a5fa', fg: '#14161c', ink: '#84b9fb' } },
  { value: '#077780', name: 'Petrol Mavisi',
    light: { fill: '#077780', fg: '#ffffff', ink: '#06666e' },
    dark: { fill: '#4dc5cb', fg: '#14161c', ink: '#5fcdd2' } },
  { value: '#f59e0b', name: 'Kehribar',
    light: { fill: '#a16207', fg: '#ffffff', ink: '#875206' },
    dark: { fill: '#fbbf24', fg: '#14161c', ink: '#fbbf24' } },
  { value: '#8b5cf6', name: 'Mor',
    light: { fill: '#6d28d9', fg: '#ffffff', ink: '#6d28d9' },
    dark: { fill: '#a78bfa', fg: '#14161c', ink: '#bea9fb' } },
  { value: '#f43f5e', name: 'Gül',
    light: { fill: '#9d3565', fg: '#ffffff', ink: '#9d3565' },
    dark: { fill: '#f08ab5', fg: '#14161c', ink: '#f29abf' } }
];

// Artık listelenmeyen önceki ön ayarlar: saklanmışsa aynı özenle çizilir ve
// Ayarlar'da "önceki seçim" olarak tanınır; kullanıcının seçimi sıfırlanmaz.
export const LEGACY_ACCENT_FAMILIES = [
  { value: '#10b981', name: 'Zümrüt',
    light: { fill: '#047857', fg: '#ffffff', ink: '#046c4e' },
    dark: { fill: '#34d399', fg: '#14161c', ink: '#34d399' } },
  { value: '#0ea5e9', name: 'Camgöbeği',
    light: { fill: '#0369a1', fg: '#ffffff', ink: '#036397' },
    dark: { fill: '#38bdf8', fg: '#14161c', ink: '#40c0f8' } }
];

/** Saklanan değer → { light, dark } ton eşlemesi (açılış betiğine gömülür). */
export const ACCENT_PRESETS = Object.fromEntries([...ACCENT_FAMILIES, ...LEGACY_ACCENT_FAMILIES]
  .map(({ value, light, dark }) => [value, { light, dark }]));

/** Saklanan altı veya üç basamaklı hex rengin standart gösterimi. */
export function normalizeAccent(value) {
  const hex = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (/^#[0-9a-f]{6}$/.test(hex)) return hex;
  if (/^#[0-9a-f]{3}$/.test(hex)) return '#' + [...hex.slice(1)].map((digit) => digit.repeat(2)).join('');
  return null;
}

/** Saklanan değeri katalogdaki aileye eşler; özel renkler için null döner. */
export function accentFamilyFor(value) {
  const hex = normalizeAccent(value);
  return [...ACCENT_FAMILIES, ...LEGACY_ACCENT_FAMILIES].find((family) => family.value === hex) || null;
}

/**
 * Seçili ailenin açık ve koyu yüzey tonlarını kök değişkenlere yazar.
 *
 * Hangi tonun kullanılacağına CSS karar verir (globals.css): tema sınıfı ve
 * kenar çubuğu gibi koyu "adalar" kendi yüzeylerine uygun tonu seçer. Bu
 * nedenle tema değişince yeniden hesaplama gerekmez ve aile korunur.
 *
 * Katalogda olmayan (özel) renkler korunur: tonlar burada, yüzeylere karşı
 * WCAG karşıtlığı sağlanana kadar koyulaştırılarak/açılarak türetilir.
 * Açılış betiği işlevi ve renk normalleştiricisini birlikte gömer.
 */
export function applyAccent(style, value, presets, defaultAccent, normalize = normalizeAccent) {
  const accent = normalize(value) ?? defaultAccent;

  function luminance(rgb) {
    const [red, green, blue] = rgb.map((channel) => {
      const srgb = channel / 255;
      return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  }

  // Rengi uç noktaya (0 siyah, 255 beyaz) doğru adım adım kaydırır; verilen
  // bütün yüzeylere karşı hedef karşıtlığa ulaşan ilk tonu döndürür.
  function accessibleTone(rgb, backgrounds, endpoint, target) {
    for (let step = 0; step <= 40; step++) {
      const candidate = rgb.map((channel) => Math.round(channel + (endpoint - channel) * step / 40));
      const light = luminance(candidate);
      const passes = backgrounds.every((background) => {
        const base = luminance(background);
        return (Math.max(light, base) + 0.05) / (Math.min(light, base) + 0.05) >= target;
      });
      if (passes) return '#' + candidate.map((channel) => channel.toString(16).padStart(2, '0')).join('');
    }
    return endpoint ? '#ffffff' : '#000000';
  }

  let tones = presets[accent];
  if (!tones) {
    const rgb = accent.slice(1).match(/../g).map((channel) => parseInt(channel, 16));
    // Açık yüzeyler: beyaz kart ve yüksek karşıtlıktaki hover zemini
    // (experience.css · oklch(90% 0.014 270), sRGB #dadee8).
    const lightInk = accessibleTone(rgb, [[255, 255, 255], [218, 222, 232]], 0, 4.6);
    // Koyu yüzeyler: üzerine gelinmiş koyu satır ve lacivert kenar çubuğu.
    const darkInk = accessibleTone(rgb, [[42, 50, 64], [10, 29, 76]], 255, 4.6);
    tones = {
      light: { fill: accessibleTone(rgb, [[255, 255, 255]], 0, 4.6), fg: '#ffffff', ink: lightInk },
      dark: { fill: darkInk, fg: '#14161c', ink: darkInk }
    };
  }
  style.setProperty('--accent-base', accent);
  for (const mode of ['light', 'dark']) {
    for (const role of ['fill', 'fg', 'ink']) style.setProperty(`--accent-${mode}-${role}`, tones[mode][role]);
  }
}

/** Gövde sınıflarını saklanan tercihlerden türetir. */
export function bodyClassesForTweaks(tweaks = {}) {
  tweaks = mergeTweakPreferences(TWEAK_DEFAULTS, tweaks);
  const classes = [tweaks.theme === 'light' ? 'theme-light' : 'theme-dark'];
  if (!tweaks.animations) classes.push('reduce-motion');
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
c.toggle('reduce-motion',!t.animations);
c.toggle('high-contrast',!!t.highContrast);
c.toggle('no-emblem',t.showEmblem===false);
var s=Number(t.fontScale)||1;
document.body.style.zoom=String(s);
var r=document.documentElement.style;
(${applyAccent.toString()})(r,t.accent,${JSON.stringify(ACCENT_PRESETS)},${JSON.stringify(TWEAK_DEFAULTS.accent)},(${normalizeAccent.toString()}));
r.setProperty('--app-viewport-h','calc(100vh / '+s+')');
r.setProperty('--app-viewport-w','calc(100vw / '+s+')');
}catch(e){}})();`;
