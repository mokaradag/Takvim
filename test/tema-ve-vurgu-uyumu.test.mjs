import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Tema ve vurgu uyumu: kurumsal renk katmanları ile kullanıcı vurgusunun
// türetilmiş tonları, GERÇEK CSS belirteçlerinden okunur ve WCAG 2.2 kontrast
// oranları burada hesaplanır. Böylece bir ton değiştiğinde sınama gerçek
// okunabilirliği denetler, yalnızca metin eşleşmesini değil.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relativePath) => fs.readFileSync(path.join(ROOT, relativePath), 'utf8');

const globals = read('src/app/globals.css');
const shellCss = read('src/app/styles/shell.css');
const tweaksSource = read('src/hooks/useApplyTweaks.js');

// ── Renk dönüşümleri (sRGB ⇄ OKLab/OKLCH) ─────────────────────────────
const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const clamp01 = (v) => Math.min(1, Math.max(0, v));

function hexToLinear(hex) {
  const value = hex.replace('#', '');
  const full = value.length === 3 ? value.split('').map((c) => c + c).join('') : value;
  return [0, 2, 4].map((i) => toLinear(parseInt(full.slice(i, i + 2), 16) / 255));
}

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
  const oklch = text.match(/^oklch\(([\d.]+)%\s+([\d.]+)\s+([\d.]+)\)$/);
  if (oklch) {
    const L = Number(oklch[1]) / 100;
    const C = Number(oklch[2]);
    const H = (Number(oklch[3]) * Math.PI) / 180;
    return oklabToLinear([L, C * Math.cos(H), C * Math.sin(H)]);
  }
  throw new Error(`Çözümlenemeyen renk: ${text}`);
}

/** CSS color-mix(in oklab, A p%, B) karşılığı. */
function mixOklab(a, b, weightA) {
  const la = linearToOklab(a);
  const lb = linearToOklab(b);
  return oklabToLinear(la.map((v, i) => v * weightA + lb[i] * (1 - weightA)));
}

const luminance = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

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

function accentPresets() {
  const block = tweaksSource.slice(tweaksSource.indexOf('export const ACCENT_PRESETS'), tweaksSource.indexOf('};', tweaksSource.indexOf('export const ACCENT_PRESETS')));
  return [...block.matchAll(/'(#[0-9a-f]{6})': \{ fg: '([^']+)', fill: '([^']+)', inkLight: '([^']+)', inkDark: '([^']+)' \}/g)]
    .map(([, accent, fg, fill, inkLight, inkDark]) => ({ accent, fg, fill, inkLight, inkDark }));
}

test('kurumsal sabit renkler belirteç olarak tanımlıdır ve kullanıcı vurgusundan bağımsızdır', () => {
  assert.equal(token(rootBlock, '--brand-blue'), '#003087');
  assert.equal(token(rootBlock, '--brand-orange'), '#ff5620');
  assert.equal(token(rootBlock, '--brand-teal'), '#077780');
  assert.equal(token(rootBlock, '--brand-orange-support'), '#ff8022');
  assert.equal(token(rootBlock, '--brand-grey'), '#ebebee');
  assert.equal(token(rootBlock, '--topbar-bg'), 'var(--brand-blue)');
  // Kabuk yüzeyleri vurgudan türetilmez: vurgu değişince üst çubuk ve kenar çubuğu aynı kalır.
  for (const block of [dark, light]) {
    for (const name of ['--chrome-bg', '--sidebar-bg', '--header-band-bg']) {
      assert.doesNotMatch(token(block, name), /--accent/, `${name} vurguya bağlı olmamalı`);
    }
  }
  assert.doesNotMatch(shellCss.match(/\n\.topbar \{[^}]*\}/s)[0], /--accent\b(?!-)/);
});

test('altı vurgu ön ayarının saklanan değerleri korunur ve her biri için türetilmiş ton vardır', () => {
  const settings = read('src/features/settings/SettingsView.jsx');
  const stored = [...settings.matchAll(/\['(#[0-9a-f]{6})', '([^']+)'\]/g)].map(([, hex, label]) => [hex, label]);
  assert.deepEqual(stored, [
    ['#3b82f6', 'Mavi'], ['#8b5cf6', 'Mor'], ['#f43f5e', 'Gül'],
    ['#10b981', 'Zümrüt'], ['#f59e0b', 'Kehribar'], ['#0ea5e9', 'Camgöbeği']
  ]);
  assert.deepEqual(accentPresets().map((preset) => preset.accent), stored.map(([hex]) => hex));
  for (const name of ['--accent', '--accent-fill', '--accent-fg', '--accent-ink-light', '--accent-ink-dark', '--accent-soft', '--accent-strong']) {
    assert.ok(tweaksSource.includes(`setProperty('${name}'`), `${name} uygulanmalı`);
  }
});

test('vurgu dolgusundaki metin her ön ayarda en az 4.5:1 kontrast sağlar', () => {
  for (const preset of accentPresets()) {
    const ratio = contrast(parseColor(preset.fg), parseColor(preset.fill));
    assert.ok(ratio >= 4.5, `${preset.accent}: dolgu metni ${ratio.toFixed(2)}:1`);
  }
});

test('vurgu rengindeki metin açık ve koyu temanın zemin ve kart yüzeylerinde en az 4.5:1 okunur', () => {
  const surfaces = {
    light: [token(light, '--bg'), token(light, '--bg-elev')].map(parseColor),
    dark: [token(dark, '--bg'), token(dark, '--bg-elev')].map(parseColor)
  };
  for (const preset of accentPresets()) {
    for (const surface of surfaces.light) {
      const ratio = contrast(parseColor(preset.inkLight), surface);
      assert.ok(ratio >= 4.5, `${preset.accent}: açık tema metni ${ratio.toFixed(2)}:1`);
    }
    for (const surface of surfaces.dark) {
      const ratio = contrast(parseColor(preset.inkDark), surface);
      assert.ok(ratio >= 4.5, `${preset.accent}: koyu tema metni ${ratio.toFixed(2)}:1`);
    }
  }
  assert.equal(token(light, '--accent-ink'), 'var(--accent-ink-light)');
  assert.equal(token(dark, '--accent-ink'), 'var(--accent-ink-dark)');
});

test('kenar çubuğu göstergeleri iki temada da her vurguyla en az 3:1, etkin metin 4.5:1 ayrışır', () => {
  assert.match(shellCss, /\.sidebar \{[^}]*--accent-ink: var\(--accent-ink-dark\);[^}]*--accent-indicator: var\(--accent\);/s);
  for (const block of [dark, light]) {
    const sidebar = parseColor(token(block, '--sidebar-bg'));
    for (const preset of accentPresets()) {
      const indicator = contrast(parseColor(preset.accent), sidebar);
      const ink = contrast(parseColor(preset.inkDark), sidebar);
      assert.ok(indicator >= 3, `${preset.accent}: kenar göstergesi ${indicator.toFixed(2)}:1`);
      assert.ok(ink >= 4.5, `${preset.accent}: kenar etkin simgesi ${ink.toFixed(2)}:1`);
    }
  }
});

test('açık temada seçim göstergesi ve form kenarlığı kart yüzeyinde en az 3:1 ayrışır', () => {
  const lightCard = parseColor(token(light, '--bg-elev'));
  const darkCard = parseColor(token(dark, '--bg-elev'));
  assert.equal(token(light, '--accent-indicator'), 'var(--accent-ink-light)');
  for (const preset of accentPresets()) {
    assert.ok(contrast(parseColor(preset.inkLight), lightCard) >= 3, `${preset.accent}: açık tema göstergesi`);
    assert.ok(contrast(parseColor(preset.accent), darkCard) >= 3, `${preset.accent}: koyu tema göstergesi`);
  }
  assert.ok(contrast(parseColor(token(light, '--control-border')), lightCard) >= 3, 'açık tema form kenarlığı');
  assert.ok(contrast(parseColor(token(dark, '--control-border')), darkCard) >= 3, 'koyu tema form kenarlığı');
});

test('kurumsal mavi üst çubuk ve tablo başlığında beyaz metin iki temada da en az 4.5:1 okunur', () => {
  assert.ok(contrast(WHITE, brandBlue) >= 7, 'üst çubuk metni AAA düzeyindedir');
  assert.equal(token(light, '--table-head-bg'), 'var(--brand-blue)');
  assert.equal(token(light, '--table-head-fg'), '#fff');
  assert.equal(token(dark, '--table-head-fg'), '#fff');
  assert.match(token(dark, '--table-head-bg'), /^color-mix\(in oklab, var\(--brand-blue\) 62%, var\(--bg-elev\)\)$/);
  const darkHead = mixOklab(brandBlue, parseColor(token(dark, '--bg-elev')), 0.62);
  assert.ok(contrast(WHITE, darkHead) >= 4.5, `koyu tema tablo başlığı ${contrast(WHITE, darkHead).toFixed(2)}:1`);
});

test('tablo başlığındaki "tümünü seç" kutusu beyaz delik bırakmaz; kenarı şeritte en az 3:1 seçilir', () => {
  const components = read('src/app/styles/components.css');
  const rule = components.slice(components.indexOf('.tbl thead th input[type="checkbox"] {'));
  const box = rule.slice(0, rule.indexOf('}'));
  assert.match(box, /appearance: none;/);
  assert.match(box, /border: 1\.5px solid color-mix\(in oklab, white 78%, var\(--table-head-bg\)\);/);
  assert.match(box, /background: color-mix\(in oklab, white 14%, var\(--table-head-bg\)\);/);
  assert.match(components, /\.tbl thead th input\[type="checkbox"\]:is\(:checked, :indeterminate\) \{[^}]*background: var\(--brand-orange-support\);/s);
  assert.match(components, /\.tbl thead th input\[type="checkbox"\]:indeterminate::before \{/);
  // WCAG 1.4.11: denetim kenarı bitişik şerit rengine karşı en az 3:1.
  const darkHead = mixOklab(brandBlue, parseColor(token(dark, '--bg-elev')), 0.62);
  for (const [label, head] of [['açık', brandBlue], ['koyu', darkHead]]) {
    const edge = mixOklab(WHITE, head, 0.78);
    assert.ok(contrast(edge, head) >= 3, `${label} tema kutu kenarı ${contrast(edge, head).toFixed(2)}:1`);
  }
});

test('kart başlık şeridi hafif kurumsal tondadır; başlık metni iki temada da en az 4.5:1 okunur', () => {
  // Açık tema: lacivert başlık metni, kart yüzeyine %6 karışmış mavi şerit üzerinde.
  assert.match(token(light, '--header-band-bg'), /^color-mix\(in oklab, var\(--brand-blue\) 6%, var\(--bg-elev\)\)$/);
  assert.equal(token(light, '--header-band-ink'), 'var(--brand-blue)');
  const lightBand = mixOklab(brandBlue, parseColor(token(light, '--bg-elev')), 0.06);
  assert.ok(contrast(brandBlue, lightBand) >= 4.5, `açık tema kart başlığı ${contrast(brandBlue, lightBand).toFixed(2)}:1`);
  assert.ok(contrast(parseColor(token(light, '--text-dim')), lightBand) >= 4.5, 'açık tema alt başlık');
  // Koyu tema: tema metni, yüzeye %14 karışmış mavi şerit üzerinde.
  assert.match(token(dark, '--header-band-bg'), /^color-mix\(in oklab, var\(--brand-blue\) 14%, var\(--bg-elev\)\)$/);
  assert.equal(token(dark, '--header-band-ink'), 'var(--text)');
  const darkBand = mixOklab(brandBlue, parseColor(token(dark, '--bg-elev')), 0.14);
  assert.ok(contrast(parseColor(token(dark, '--text')), darkBand) >= 4.5, 'koyu tema kart başlığı');
  assert.ok(contrast(parseColor(token(dark, '--text-dim')), darkBand) >= 4.5, 'koyu tema alt başlık');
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
