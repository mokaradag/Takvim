import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import postcss from 'postcss';
import {
  ACCENT_FAMILIES, ACCENT_PRESETS, LEGACY_ACCENT_FAMILIES, accentFamilyFor, applyAccent, normalizeAccent, TWEAKS_BOOTSTRAP_SCRIPT
} from '../src/lib/tweaksBootstrap.js';
import { TWEAK_DEFAULTS } from '../src/lib/tweaks-defaults.js';

// Tema ve vurgu uyumu: kurumsal renk katmanları ile kullanıcı vurgusunun
// türetilmiş tonları, GERÇEK CSS belirteçlerinden okunur ve WCAG 2.2 kontrast
// oranları burada hesaplanır. Böylece bir ton değiştiğinde sınama gerçek
// okunabilirliği denetler, yalnızca metin eşleşmesini değil.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const satirSonlariniDuzelt = (metin) => metin.replace(/\r\n/g, '\n');
const read = (relativePath) => satirSonlariniDuzelt(fs.readFileSync(path.join(ROOT, relativePath), 'utf8'));

const globals = read('src/app/globals.css');
const shellCss = read('src/app/styles/shell.css');

test('Windows ve Unix satır sonları aynı tema belirteçlerini verir', () => {
  assert.equal(satirSonlariniDuzelt(globals.replace(/\n/g, '\r\n')), globals);
});

// ── Renk dönüşümleri (sRGB ⇄ OKLab/OKLCH) ─────────────────────────────
const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const clamp01 = (v) => Math.min(1, Math.max(0, v));

function hexToLinear(hex) {
  const value = hex.replace('#', '');
  const full = value.length === 3 ? value.split('').map((c) => c + c).join('') : value;
  return [0, 2, 4].map((i) => toLinear(parseInt(full.slice(i, i + 2), 16) / 255));
}

function oklabToLinear([L, a, b]) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s
  ].map(clamp01);
}

function parseColor(value) {
  const text = value.trim();
  if (text === 'white' || text === '#fff') return hexToLinear('#ffffff');
  if (text.startsWith('#')) return hexToLinear(text);
  const oklch = text.match(/^oklch\(([\d.]+)%\s+([\d.]+)\s+([\d.]+)(?:deg)?\)$/);
  if (oklch) {
    const L = Number(oklch[1]) / 100;
    const C = Number(oklch[2]);
    const H = (Number(oklch[3]) * Math.PI) / 180;
    return oklabToLinear([L, C * Math.cos(H), C * Math.sin(H)]);
  }
  throw new Error(`Çözümlenemeyen renk: ${text}`);
}

const luminance = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test('özel vurgu metni açık yüksek karşıtlığın üzerine gelme zemininde okunur', () => {
  const katman = read('src/app/styles/experience.css');
  const zemin = parseColor(token(katman.slice(katman.indexOf('body.high-contrast.theme-light,')), '--bg-hover'));
  for (const value of [' #777 ', '#777799']) {
    const properties = new Map();
    applyAccent({ setProperty: (name, tone) => properties.set(name, tone) }, value, ACCENT_PRESETS, TWEAK_DEFAULTS.accent);
    assert.equal(properties.get('--accent-base'), normalizeAccent(value));
    const murekkep = parseColor(properties.get('--accent-light-ink'));
    assert.ok(contrast(murekkep, zemin) >= 4.5, value);
  }
});

// ── Belirteç okuma ────────────────────────────────────────────────────
function themeBlock(theme) {
  const start = globals.indexOf(`.theme-${theme},\n.theme-${theme} .chrome-popover {`);
  assert.ok(start >= 0, `${theme} tema bloğu bulunmalı`);
  return globals.slice(start, globals.indexOf('\n}', start));
}

// Belirteç değeri satır taramasıyla okunur; dinamik düzenli ifade kurulmaz.
function token(block, name) {
  const marker = `${name}:`;
  const line = block.split('\n').map((entry) => entry.trim()).find((entry) => entry.startsWith(marker));
  assert.ok(line, `${name} tanımlı olmalı`);
  return line.slice(marker.length, line.indexOf(';')).trim();
}

const rootBlock = globals.slice(globals.indexOf(':root {'), globals.indexOf('\n}', globals.indexOf(':root {')));
const dark = themeBlock('dark');
const light = themeBlock('light');
const brandBlue = parseColor(token(rootBlock, '--brand-blue'));
const WHITE = parseColor('#ffffff');

// Vurgu türetme blokları: tema sınıfları (ve koyu ada olan kenar çubuğu) kök
// değişkenlerden işlevsel --accent* belirteçlerini seçer.
function accentBlock(selectorHead) {
  const start = globals.indexOf(selectorHead);
  assert.ok(start >= 0, `${selectorHead} vurgu bloğu bulunmalı`);
  return globals.slice(start, globals.indexOf('\n}', start));
}
const lightAccent = accentBlock('.theme-light,\n.theme-light .chrome-popover {\n  --accent:');
const darkAccent = accentBlock('.theme-dark,\n.theme-dark .chrome-popover,\n.sidebar {');

/** Listelenen altı aile ve saklanmış olabilecek önceki ön ayarlar. */
const ALL_FAMILIES = [...ACCENT_FAMILIES, ...LEGACY_ACCENT_FAMILIES];

test('kurumsal sabit renkler belirteç olarak tanımlıdır ve kullanıcı vurgusundan bağımsızdır', () => {
  assert.equal(token(rootBlock, '--brand-blue'), '#003087');
  assert.equal(token(rootBlock, '--brand-orange'), '#ff5620');
  assert.equal(token(rootBlock, '--brand-teal'), '#077780');
  assert.equal(token(rootBlock, '--brand-orange-support'), '#ff8022');
  assert.equal(token(rootBlock, '--brand-grey'), '#ebebee');
  assert.equal(token(rootBlock, '--topbar-bg'), 'var(--brand-blue)');
  // Kabuk yüzeyleri vurgudan türetilmez: vurgu değişince üst çubuk ve kenar çubuğu aynı kalır.
  for (const block of [dark, light]) {
    for (const name of ['--chrome-bg', '--sidebar-bg']) {
      assert.doesNotMatch(token(block, name), /--accent/, `${name} vurguya bağlı olmamalı`);
    }
  }
  assert.equal(bildirimDegeri(shellCss, '.topbar', 'background'), 'var(--topbar-bg)');
});

test('yedi vurgu ailesi kurumsal maviyle başlar; önceki ön ayarlar korunur ve her aileye iki tema tonu vardır', () => {
  assert.deepEqual(ACCENT_FAMILIES.map(({ value, name }) => [value, name]), [
    ['#003087', 'Kurumsal Mavi'], ['#ff5620', 'Turuncu'], ['#3b82f6', 'Mavi'], ['#077780', 'Petrol Mavisi'],
    ['#f59e0b', 'Kehribar'], ['#8b5cf6', 'Mor'], ['#f43f5e', 'Gül']
  ]);
  assert.equal(TWEAK_DEFAULTS.accent, ACCENT_FAMILIES[0].value, 'varsayılan vurgu kurumsal mavidir');
  // Önceki sürümlerde saklanan Zümrüt ve Camgöbeği sıfırlanmaz; aynı özenle çizilir.
  assert.deepEqual(LEGACY_ACCENT_FAMILIES.map(({ value, name }) => [value, name]), [['#10b981', 'Zümrüt'], ['#0ea5e9', 'Camgöbeği']]);
  assert.equal(accentFamilyFor(' #10B981 ')?.name, 'Zümrüt');
  assert.equal(accentFamilyFor('#123456'), null);
  assert.equal(normalizeAccent(' #Bc5 '), '#bbcc55');
  assert.equal(normalizeAccent('kırmızı'), null);
  for (const family of ALL_FAMILIES) {
    for (const mode of ['light', 'dark']) {
      for (const role of ['fill', 'fg', 'ink']) assert.match(family[mode][role], /^#[0-9a-f]{6}$/, `${family.name} ${mode}.${role}`);
    }
  }
  // Ayarlar yalnız listelenen aileleri gösterir; katalog tek kaynaktır.
  const swatches = read('src/components/AccentDots.jsx');
  assert.match(swatches, /ACCENT_FAMILIES\.map\(/);
  // Kök yalnız ham değeri ve tema tonlarını taşır; --accent'i CSS türetir.
  const properties = new Map();
  applyAccent({ setProperty: (name, value) => properties.set(name, value) }, '#3B82F6', ACCENT_PRESETS, TWEAK_DEFAULTS.accent);
  assert.equal(properties.get('--accent-base'), '#3b82f6');
  assert.equal(properties.get('--accent-light-fill'), ACCENT_PRESETS['#3b82f6'].light.fill);
  assert.equal(properties.get('--accent-dark-ink'), ACCENT_PRESETS['#3b82f6'].dark.ink);
  assert.equal(properties.has('--accent'), false);
  assert.equal(token(rootBlock, '--accent-base'), TWEAK_DEFAULTS.accent);
});

test('vurgu dolgusundaki metin her ailede ve iki temada da en az 4.5:1 kontrast sağlar', () => {
  for (const family of ALL_FAMILIES) {
    for (const mode of ['light', 'dark']) {
      const ratio = contrast(parseColor(family[mode].fg), parseColor(family[mode].fill));
      assert.ok(ratio >= 4.5, `${family.name} ${mode}: dolgu metni ${ratio.toFixed(2)}:1`);
    }
  }
  assert.equal(token(lightAccent, '--accent-fill'), 'var(--accent-light-fill)');
  assert.equal(token(lightAccent, '--accent-fg'), 'var(--accent-light-fg)');
  assert.equal(token(darkAccent, '--accent-fill'), 'var(--accent-dark-fill)');
  assert.equal(token(darkAccent, '--accent-fg'), 'var(--accent-dark-fg)');
});

test('vurgu rengindeki metin açık ve koyu temanın zemin ve kart yüzeylerinde en az 4.5:1 okunur', () => {
  const surfaces = {
    light: [token(light, '--bg'), token(light, '--bg-elev')].map(parseColor),
    dark: [token(dark, '--bg'), token(dark, '--bg-elev')].map(parseColor)
  };
  for (const family of ALL_FAMILIES) {
    for (const mode of ['light', 'dark']) {
      for (const surface of surfaces[mode]) {
        const ratio = contrast(parseColor(family[mode].ink), surface);
        assert.ok(ratio >= 4.5, `${family.name} ${mode}: metin ${ratio.toFixed(2)}:1`);
      }
    }
  }
  assert.equal(token(lightAccent, '--accent-ink'), 'var(--accent-light-ink)');
  assert.equal(token(darkAccent, '--accent-ink'), 'var(--accent-dark-ink)');
});

test('kenar çubuğu koyu ada tonlarını kullanır; göstergesi her vurguyla en az 3:1, etkin metni 4.5:1 ayrışır', () => {
  // Kenar çubuğu iki temada da lacivert bir adadır; koyu tema tonlarını devralır.
  assert.equal(token(darkAccent, '--accent-indicator'), 'var(--accent-dark-fill)');
  for (const block of [dark, light]) {
    const sidebar = parseColor(token(block, '--sidebar-bg'));
    for (const family of ALL_FAMILIES) {
      const indicator = contrast(parseColor(family.dark.fill), sidebar);
      const ink = contrast(parseColor(family.dark.ink), sidebar);
      assert.ok(indicator >= 3, `${family.name}: kenar göstergesi ${indicator.toFixed(2)}:1`);
      assert.ok(ink >= 4.5, `${family.name}: kenar etkin simgesi ${ink.toFixed(2)}:1`);
    }
  }
});

test('seçim göstergesi ve form kenarlığı iki temada da kart yüzeyinde en az 3:1 ayrışır', () => {
  const lightCard = parseColor(token(light, '--bg-elev'));
  const darkCard = parseColor(token(dark, '--bg-elev'));
  assert.equal(token(lightAccent, '--accent-indicator'), 'var(--accent-light-fill)');
  for (const family of ALL_FAMILIES) {
    assert.ok(contrast(parseColor(family.light.fill), lightCard) >= 3, `${family.name}: açık tema göstergesi`);
    assert.ok(contrast(parseColor(family.dark.fill), darkCard) >= 3, `${family.name}: koyu tema göstergesi`);
  }
  assert.ok(contrast(parseColor(token(light, '--control-border')), lightCard) >= 3, 'açık tema form kenarlığı');
  assert.ok(contrast(parseColor(token(dark, '--control-border')), darkCard) >= 3, 'koyu tema form kenarlığı');
});

test('kurumsal mavi yalnız üst çubuktadır; tablo başlığı kendi yüzeyindedir ve metni en az 4.5:1 okunur', () => {
  assert.equal(token(rootBlock, '--topbar-bg'), 'var(--brand-blue)');
  assert.ok(contrast(WHITE, brandBlue) >= 4.5);
  for (const [label, theme] of [['açık', light], ['koyu', dark]]) {
    assert.equal(token(theme, '--table-head-bg'), 'var(--bg-elev)');
    assert.equal(token(theme, '--table-head-fg'), 'var(--text-dim)');
    const ratio = contrast(parseColor(token(theme, '--text-dim')), parseColor(token(theme, '--bg-elev')));
    assert.ok(ratio >= 4.5, `${label} tema tablo başlığı ${ratio.toFixed(2)}:1`);
  }
});

test('kart, grafik, tablo, Kanban ve takvim başlıklarında dolgulu mavi şerit yoktur', () => {
  const components = read('src/app/styles/components.css');
  for (const secici of ['.widget-head', '.band-head', '.kanban-col-head', '.stat .label']) {
    for (const css of [globals, components, read('src/app/styles/kanban.css')]) assert.equal(bildirimDegeri(css, secici, 'background'), undefined, secici);
  }
  for (const [css, secici] of [[globals, '.tbl thead th'], [read('src/app/styles/calendar.css'), '.cal-head'], [read('src/app/styles/plan.css'), '.gantt-head .gantt-time']]) {
    assert.equal(bildirimDegeri(css, secici, 'background'), 'var(--table-head-bg)', secici);
  }
  // Başlık yerel bir koyu yüzey değildir: tema belirteçlerini yeniden tanımlamaz.
  postcss.parse(components).walkDecls('--text', (bildirim) => assert.notEqual(bildirim.value, '#fff', bildirim.parent.selector));
});

test('bileşen başlığı ve ipucu metni kart yüzeyinde en az 4.5:1 okunur', () => {
  assert.equal(bildirimDegeri(read('src/app/styles/widgets.css'), '.widget-head h3', 'color'), 'var(--text-dim)');
  for (const theme of [light, dark]) {
    for (const ink of ['--text', '--text-muted', '--text-dim']) {
      assert.ok(contrast(parseColor(token(theme, ink)), parseColor(token(theme, '--bg-elev'))) >= 4.5, ink);
    }
  }
});

test('vurgu rengindeki metin ham vurgu yerine kontrast güvenli mürekkep tonunu kullanır', () => {
  const cssFiles = [path.join(ROOT, 'src/app/globals.css'), ...fs.readdirSync(path.join(ROOT, 'src/app/styles'))
    .filter((name) => name.endsWith('.css')).map((name) => path.join(ROOT, 'src/app/styles', name))];
  for (const file of cssFiles) {
    const css = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(css, /(?:^|[\s;{])color:\s*var\(--accent\)/m, `${path.relative(ROOT, file)} metin rengi için --accent-ink kullanmalı`);
  }
});

test('üst çubuk içinde çizilen açılır paneller temanın olağan yüzeyine döner', () => {
  assert.match(read('src/components/shell/ProjectExportMenu.jsx'), /className="export-menu-pop chrome-popover"/);
  assert.match(read('src/features/schedule-change/ScheduleRequestCenter.jsx'), /className="schedule-request-popover chrome-popover"/);
  // Üst çubuk adası beyaz metin belirteçleri tanımlar; açılır panel bunları devralmamalıdır.
  assert.match(shellCss, /\.topbar \{[^}]*--text: #fff;/s);
});


test('açılış betiği ve canlı tercih aynı vurgu tonlarını verir', () => {
  for (const accent of ['#FF5620', '#F59E0B', '#10b981', '#fff', '#000', '#e7c', '#ccaa33', 'geçersiz renk']) {
    const expected = new Map();
    const actual = new Map();
    const style = { setProperty: (name, value) => actual.set(name, value) };
    runInNewContext(TWEAKS_BOOTSTRAP_SCRIPT, {
      document: { body: { classList: { toggle() {} }, style: {} }, documentElement: { style } },
      localStorage: { getItem: () => JSON.stringify({ accent }) }
    });
    applyAccent({ setProperty: (name, value) => expected.set(name, value) }, accent, ACCENT_PRESETS, TWEAK_DEFAULTS.accent);
    assert.ok(expected.size >= 7);
    for (const [name, value] of expected) assert.equal(actual.get(name), value, `${accent} · ${name}`);
    for (const mode of ['light', 'dark']) {
      const ratio = contrast(parseColor(actual.get(`--accent-${mode}-fill`)), parseColor(actual.get(`--accent-${mode}-fg`)));
      assert.ok(ratio >= 4.5, `${accent} · ${mode} dolgu ${ratio.toFixed(2)}:1`);
    }
    assert.ok(contrast(parseColor(actual.get('--accent-light-ink')), WHITE) >= 4.5, `${accent} · açık metin`);
    assert.ok(contrast(parseColor(actual.get('--accent-dark-ink')), parseColor(token(dark, '--bg-elev'))) >= 4.5, `${accent} · koyu metin`);
  }
});

test('açık temada kehribar üzerine gelindiğinde renkli yüzeyde okunur', () => {
  const amber = ACCENT_PRESETS['#f59e0b'].light;
  const surface = parseColor(token(light, '--bg-elev-2'));
  const ink = parseColor(amber.ink);
  const tint = token(lightAccent, '--accent-soft');
  const match = /^color-mix\(in srgb, var\(--accent-light-ink\) ([\d.]+)%, transparent\)$/.exec(tint);
  assert.ok(match, 'Üzerine gelme tonu sRGB mürekkebinden elde edilmeli.');
  const opacity = Number(match[1]) / 100;
  const srgb = (linear) => linear <= 0.0031308 ? 12.92 * linear : 1.055 * linear ** (1 / 2.4) - 0.055;
  const tinted = ink.map((channel, i) => toLinear(srgb(channel) * opacity + srgb(surface[i]) * (1 - opacity)));
  assert.ok(contrast(ink, tinted) >= 4.5);
});

test('koyu temadaki gecikme metni normal ve üzerine gelinen satırda okunur', () => {
  const ink = parseColor(token(dark, '--status-overdue-ink'));
  for (const surface of ['--bg-elev', '--bg-hover']) {
    assert.ok(contrast(ink, parseColor(token(dark, surface))) >= 4.5, surface);
  }
});

function bildirimDegeri(css, secici, ozellik) {
  let deger;
  postcss.parse(css).walkRules((kural) => {
    if (!kural.selectors.includes(secici)) return;
    kural.walkDecls(ozellik, (bildirim) => { deger = bildirim.value; });
  });
  return deger;
}

test('sütun süzgecinin arama metni iki temada da okunur', () => {
  assert.equal(bildirimDegeri(globals, '.col-filter-pop', 'color'), 'var(--text)');
  assert.equal(bildirimDegeri(globals, '.col-filter-search', 'background'), 'var(--bg)');
  assert.equal(bildirimDegeri(globals, '.col-filter-search input', 'color'), 'var(--text)');
  for (const tema of [light, dark]) {
    assert.ok(contrast(parseColor(token(tema, '--text')), parseColor(token(tema, '--bg'))) >= 4.5);
  }
});

test('birincil düğme basılıyken dolgu karşıtlığını ve ayrı bir durum işaretini korur', () => {
  for (const [durum, dolgu] of [[':hover', undefined], [':active:not(:disabled)', 'var(--accent-fill)']]) {
    const secici = `.btn.primary${durum}`;
    assert.equal(bildirimDegeri(globals, secici, 'background'), dolgu);
    assert.equal(bildirimDegeri(globals, secici, 'color'), undefined);
    assert.match(bildirimDegeri(globals, secici, 'box-shadow'), /inset .*var\(--accent-fg\)/);
  }
  assert.equal(bildirimDegeri(globals, '.btn.primary', 'background'), 'var(--accent-fill)');
  assert.equal(bildirimDegeri(globals, '.btn.primary', 'color'), 'var(--accent-fg)');
});

function linearToOklab([r, g, b]) {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  ];
}

// Koyu temanın anahtar izi, vurgunun renk açısını koruyup açıklığını sabitler.
function koyuIz(tanim, dolgu) {
  const [, aciklik, oran] = /^oklch\(from var\(--accent-dark-fill\) (\d+)% calc\(c \* ([\d.]+)\) h\)$/.exec(tanim) ?? [];
  assert.ok(aciklik, `Beklenmeyen anahtar izi: ${tanim}`);
  const [, a, b] = linearToOklab(parseColor(dolgu));
  return oklabToLinear([Number(aciklik) / 100, a * oran, b * oran]);
}

test('aç/kapa anahtarının düğmesi izinden, izi karttan bütün vurgularda iki temada ayrılır', () => {
  const beyaz = parseColor('#fff');
  const destek = globals.slice(globals.indexOf('@supports (color: oklch(from red l c h))'));
  assert.match(globals, /--switch-on: var\(--accent-light-fill\);/);
  for (const [ad, tema] of [['light', light], ['dark', dark]]) {
    const kart = parseColor(token(tema, '--bg-elev'));
    const kapali = parseColor(token(tema, '--switch-off'));
    assert.ok(contrast(beyaz, kapali) >= 3, `kapalı düğme ${ad}`);
    assert.ok(contrast(kapali, kart) >= 3, `kapalı iz ${ad}: ${contrast(kapali, kart).toFixed(2)}`);
    for (const [vurgu, tonlar] of Object.entries(ACCENT_PRESETS)) {
      const iz = ad === 'light' ? parseColor(tonlar.light.fill) : koyuIz(token(destek, '--switch-on'), tonlar.dark.fill);
      assert.ok(contrast(beyaz, iz) >= 3, `açık düğme ${vurgu} ${ad}: ${contrast(beyaz, iz).toFixed(2)}`);
      assert.ok(contrast(iz, kart) >= 3, `açık iz ${vurgu} ${ad}: ${contrast(iz, kart).toFixed(2)}`);
    }
  }
});

test('bölümlü seçim ve aç/kapa anahtarı tek yerde tanımlanır; ayar satırları gerçek anahtar kullanır', () => {
  const css = read('src/app/styles/components.css');
  assert.equal(bildirimDegeri(css, '.seg > button.active', 'background'), 'var(--segment-thumb)');
  assert.equal(bildirimDegeri(css, '.seg > button.active', 'color'), 'var(--segment-ink)');
  // Seçim yalnız renge dayanmaz: dilimin içinde kesintisiz bir çizgi de vardır.
  assert.match(bildirimDegeri(css, '.seg > button.active', 'box-shadow'), /^inset 0 0 0 1px color-mix\(in oklab, var\(--segment-ink\) \d+%, transparent\)/);
  assert.match(css, /:is\(\[role="switch"\], \[role="menuitemcheckbox"\]\)\[aria-checked="true"\] > \.switch-track,\s*input:checked \+ \.switch-track \{ background: var\(--switch-on\); \}/);
  for (const dosya of ['src/app/globals.css', 'src/app/styles/features.css', 'src/app/styles/experience.css', 'src/app/styles/executive-report.css', 'src/app/styles/stage.css', 'src/app/styles/assistant.css']) {
    assert.doesNotMatch(read(dosya), /\.seg(?:mented)? button|-switch-track|\.switch-thumb|\.toggle-knob/, dosya);
  }
  const ayarlar = read('src/features/settings/SettingsView.jsx');
  assert.doesNotMatch(ayarlar, />Açık<|'Kapalı'/);
  for (const ad of ['Marka amblemi', 'Animasyonlar', 'Yüksek karşıtlık', 'Günün özeti']) assert.match(ayarlar, new RegExp(`<Switch label="${ad}"`));
});

test('başlıktaki seçim kutusu satırlardakiyle aynı yerel kutudur ve karşıtlığı korunan göstergeyi kullanır', () => {
  const css = read('src/app/styles/components.css');
  assert.equal(bildirimDegeri(css, "input[type='checkbox']", 'accent-color'), 'var(--accent-indicator)');
  assert.equal(bildirimDegeri(css, '.tasks-select-box', 'accent-color'), undefined);
  assert.doesNotMatch(css, /\.tbl thead th \.tasks-select-box/);
});

test('hatırlatma e-postasının beyaz düzenleme alanında odak çizgisi okunur', () => {
  const css = read('src/app/styles/features.css');
  const canvas = parseColor(bildirimDegeri(css, '.rich-editor-surface', 'background'));
  const outline = bildirimDegeri(css, '.rich-editor-surface:focus', 'outline');
  assert.equal(outline, '2px solid var(--accent-light-ink)');
  for (const family of ALL_FAMILIES) {
    assert.ok(contrast(parseColor(ACCENT_PRESETS[family.value].light.ink), canvas) >= 3, family.name);
  }
});

test('yönetim başlığındaki uyarılar kart yüzeyinde okunur', () => {
  const css = read('src/app/styles/system-admin.css');
  for (const secici of ['.sysadmin-notice', '.sysadmin-stale-note', '.sysadmin-confirm-text']) {
    assert.equal(bildirimDegeri(css, secici, 'color'), 'var(--status-blocked-ink)', secici);
  }
  for (const theme of [light, dark]) {
    assert.ok(contrast(parseColor(token(theme, '--status-blocked-ink')), parseColor(token(theme, '--bg-elev'))) >= 4.5);
  }
});

test('Gantt çubuğunun kenarı ve gecikme işareti iki temada da zeminden en az 3:1 ayrılır', () => {
  const plan = read('src/app/styles/plan.css');
  assert.equal(bildirimDegeri(plan, '.gantt-bar', 'border'), '1px solid var(--mark)');
  for (const [label, theme] of [['açık', light], ['koyu', dark]]) {
    const ground = parseColor(token(theme, '--bg-elev'));
    for (const mark of ['--viz-todo-line', '--status-progress', '--status-done', '--status-overdue']) {
      const ratio = contrast(parseColor(token(theme, mark)), ground);
      assert.ok(ratio >= 3, `${label} tema ${mark} ${ratio.toFixed(2)}:1`);
    }
  }
});

test('simge tonları iki temada da metin karşıtlığını sağlar', () => {
  for (const [label, theme] of [['açık', light], ['koyu', dark]]) {
    for (const tone of ['--tone-blue', '--tone-teal', '--tone-amber', '--tone-violet', '--tone-today']) {
      const ratio = contrast(parseColor(token(theme, tone)), parseColor(token(theme, '--bg-elev')));
      assert.ok(ratio >= 4.5, `${label} tema ${tone} ${ratio.toFixed(2)}:1`);
    }
  }
});

test('veri renkleri yazı ve simge rengi olarak doğrudan kullanılmaz', () => {
  // Açık temada kehribar kart yüzeyinde 2,6:1’de kalır; uyarı metni `-ink` belirtecini kullanır.
  const klasor = path.join(ROOT, 'src/app/styles');
  const dosyalar = ['src/app/globals.css', ...fs.readdirSync(klasor, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.css'))
    .map((entry) => path.join('src/app/styles', entry.name))];
  const ham = [];
  for (const dosya of dosyalar) {
    postcss.parse(read(dosya)).walkDecls('color', (bildirim) => {
      if (/^var\(--c-[\w-]+\)$/.test(bildirim.value.trim())) ham.push(`${dosya} ${bildirim.parent.selector}`);
    });
  }
  assert.deepEqual(ham, []);
});
