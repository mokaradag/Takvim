import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Başlık bandı mürekkepleri, seçili denetim durumları, dar görünüm yerleşimi ve
// gövdeye taşınan panellerin katmanı için kaynak sözleşmesi. Ölçümler kabul
// betiğinde gerçek tarayıcıda yapılır; burada yalnız kuralların yeri korunur.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relativePath) => fs.readFileSync(path.join(ROOT, relativePath), 'utf8').replace(/\r\n/g, '\n');

const globals = read('src/app/globals.css');
const components = read('src/app/styles/components.css');
const features = read('src/app/styles/features.css');
const experience = read('src/app/styles/experience.css');
const shell = read('src/app/styles/shell.css');

test('zorunlu renk kipinde yerel seçim kutusu yerel oka döner; olağan temada çizgi ok kalır', () => {
  assert.match(components, /select\.input:not\(\[multiple\]\) \{\s*appearance: none;[^}]*background-image:\s*linear-gradient/s);
  assert.match(components, /@media \(forced-colors: active\) \{\s*select\.input:not\(\[multiple\]\) \{\s*appearance: auto;[^}]*background-image: none;/s);
});

test('başlıktaki rozetler ham veri rengi değil mürekkep belirteçlerini kullanır', () => {
  const reports = read('src/features/reports/ReportsView.jsx');
  const widgets = read('src/app/styles/widgets.css');
  assert.match(reports, /className="badge" style=\{\{ color: aging\.total \? 'var\(--status-overdue-ink\)' : 'var\(--status-done-ink\)' \}\}/);
  // Ana sayfada yazı yalnızca gecikmede renklenir ve mürekkep tonunu kullanır.
  assert.match(widgets, /\.is-late \{ color: var\(--status-overdue-ink\); \}/);
  // Ham durum rengi yalnızca simgede durur, yazıda değil.
  const rawInk = [...widgets.matchAll(/([^{}]+)\{[^{}]*(?:^|[\s;])color:\s*var\(--(?:status-(?:overdue|done|progress|watch)|c-[a-z]+)\)/gm)]
    .map((match) => match[1].trim());
  assert.deepEqual(rawInk.filter((selector) => !/svg$/.test(selector)), []);
});

test('rapor durum metinleri okunabilir mürekkep belirteçlerini kullanır', () => {
  const reports = read('src/features/reports/ReportsView.jsx');
  // Geciken sayısı yalnızca sıfırdan büyükse renklenir; biçim sınıftan gelir.
  assert.match(reports, /row\.late > 0 \? <span className="report-late">/);
  assert.match(read('src/app/styles/reports.css'), /\.report-late \{ color: var\(--status-overdue-ink\); \}/);
  assert.match(reports, /Ort\. fark<\/span><span[^\n]*var\(--status-done-ink\)[^\n]*var\(--status-overdue-ink\)/);
});

test('seçili tür süzgeci ve hızlı süzgeç aynı yumuşak seçim tonunu paylaşır', () => {
  const css = read('src/app/styles/components.css');
  assert.match(css, /\.quick-filter\[aria-pressed="true"\],\s*\.btn\.project-type-filter\.is-selected \{[^}]*background: color-mix\(in oklab, var\(--selection-line\) \d+%, var\(--bg-elev\)\);[^}]*color: var\(--selection-ink\);/s);
  assert.doesNotMatch(features, /\.project-type-filter\.is-selected/);
});

test('veri mürekkebi oranı belirteçten gelir; açık yüksek karşıtlıkta düşürülür', async () => {
  const { dataInk } = await import('../src/lib/colors.js');
  assert.equal(dataInk('red'), 'color-mix(in oklab, red var(--data-ink-mix, 60%), var(--text))');
  assert.match(experience, /body\.high-contrast\.theme-light,\s*body\.high-contrast\.theme-light \.chrome-popover \{[^}]*--data-ink-mix: 48%;/s);
});

test('koyu temada Gantt çubuğu açık tonlu dış çizgiyle zaman çizelgesinden ayrılır', () => {
  assert.match(globals, /\.theme-dark \.gantt-bar \{\s*outline: 1px solid color-mix\(in oklab, var\(--bar-color\) \d+%, white\);\s*outline-offset: -1px;/);
});

test('ayar satırları dar yerde sarar; yüzey denetimin asgari genişliğiyle büyümez', () => {
  const settings = read('src/features/settings/SettingsView.jsx');
  const css = read('src/app/styles/settings.css');
  assert.match(css, /\.settings \{\s*display: grid;\s*grid-template-columns: 216px minmax\(0, 1fr\);/);
  assert.match(css, /@media \(max-width: \d+px\) \{\s*\.settings \{[^}]*grid-template-columns: minmax\(0, 1fr\);/);
  assert.match(css, /\.set-row \{\s*display: flex;\s*flex-wrap: wrap;/);
  assert.match(css, /\.set-row-control \.seg \{ max-width: 100%; \}/);
  assert.match(css, /\.set-row-text \{\s*flex: 1 1 220px;\s*min-width: 0;/);
  assert.match(read('src/app/styles/components.css'), /\.seg \{[^}]*flex-wrap: wrap;/s);
  assert.doesNotMatch(settings, /className="col" style=\{\{ gap: 3, flex: 1, minWidth: 0 \}\}/);
});

test('gövdeye taşınan Tarihe git paneli araç çubuğunun üstünde, seçicinin altında çizilir', () => {
  assert.match(globals, /\.col-filter-pop\.calendar-jump-popover \{\s*position: fixed;\s*z-index: var\(--z-popover\);/);
  assert.match(components, /\.date-picker-panel \{\s*z-index: var\(--z-select-popover\);/);
});

test('yenileme balonu üst çubuğu yalnız dar görünümde açılır panel katmanına çıkarır', () => {
  const narrow = shell.slice(shell.indexOf('@media (max-width: 760px) {\n  .topbar .data-refresh-control .data-refresh-label'));
  assert.match(narrow.slice(0, narrow.indexOf('.topbar-project-context')), /\.topbar:has\(\.data-refresh-status\.is-visible\) \{ z-index: var\(--z-popover\); \}/);
  const wide = shell.slice(0, shell.indexOf('@media (max-width: 760px) {\n  .topbar .data-refresh-control .data-refresh-label'));
  assert.doesNotMatch(wide, /\.topbar:has\(\.data-refresh-status/);
  assert.match(narrow, /\.data-refresh-status\.is-visible \{[^}]*white-space: normal;[^}]*\}/s);
});

test('kabul betiği doğrudan çalıştırmayı import.meta.main olmadan da saptar', () => {
  const script = read('scripts/kurumsal-arayuz-kabul.mjs');
  assert.match(script, /if \(typeof import\.meta\.main === 'boolean'\) return import\.meta\.main;/);
  assert.match(script, /realpathSync\(giris\) === realpathSync\(fileURLToPath\(import\.meta\.url\)\)/);
  assert.match(script, /^if \(dogrudanCalisiyor\(\)\) \{/m);
  assert.doesNotMatch(script, /^if \(import\.meta\.main\) \{/m);
});

test('yüksek karşıtlık ortak girdi sınırlarını da güçlendirir; mavi adalar kendi değerini korur', () => {
  const light = experience.slice(experience.indexOf('body.high-contrast.theme-light,\nbody.high-contrast.theme-light .chrome-popover {'));
  const dark = experience.slice(experience.indexOf('body.high-contrast.theme-dark,\nbody.high-contrast.theme-dark .chrome-popover {'));
  assert.match(light.slice(0, light.indexOf('}')), /--control-border: oklch\(4\d% [^)]*\);\s*--control-border-hover: oklch\(3\d% [^)]*\);/);
  assert.match(dark.slice(0, dark.indexOf('}')), /--control-border: oklch\(6\d% [^)]*\);\s*--control-border-hover: oklch\(7\d% [^)]*\);/);
  assert.match(globals, /\.input \{[^}]*border: 1px solid var\(--control-border\);/s);
  assert.match(shell, /body\.high-contrast \.sidebar \{[^}]*--control-border: var\(--border-strong\);/s);
});
