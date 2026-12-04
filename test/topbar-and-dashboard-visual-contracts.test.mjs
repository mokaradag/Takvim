import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function read(relativePath) {
  return fs.readFileSync(path.join(ROOT, relativePath), 'utf8');
}

function readAppCss() {
  const stylesDir = path.join(ROOT, 'src/app/styles');
  return [read('src/app/globals.css'), ...fs.readdirSync(stylesDir)
    .filter((name) => name.endsWith('.css'))
    .sort()
    .map((name) => read(`src/app/styles/${name}`))].join('\n');
}

test("üst çubuk ve pano görsel sözleşmesi kronolojik yamalar yerine anlamsal sahibe aittir", () => {
  const layout = read('src/app/layout.js');

  assert.match(layout, /import '\.\/styles\/shell\.css';/);
  assert.match(layout, /import '\.\/styles\/dashboard\.css';/);
  assert.doesNotMatch(layout, /enhancements\.css|fixes\.css|followup-fixes\.css|topbar-dashboard-polish\.css/);
});

test("üst çubuk açılırı görünür tutar; yedigen konturunu yalnız dekoratif katman kırpar", () => {
  const shell = read('src/components/shell/AppShell.jsx');
  const css = read('src/app/styles/shell.css');

  assert.match(shell, /<header className="topbar">[\s\S]*?<div className="topbar-emblem-clip"><HeptagonContour variant="masthead" \/><\/div>/);
  assert.match(css, /\.topbar\s*\{[^}]*overflow:\s*visible;/s);
  assert.doesNotMatch(css, /\.topbar\s*\{[^}]*overflow:\s*hidden;/s);
  assert.match(css, /\.topbar-emblem-clip\s*\{[^}]*position:\s*absolute;[^}]*inset:\s*0;[^}]*overflow:\s*hidden;[^}]*pointer-events:\s*none;/s);
  // Kontur ürün kimliğinin hemen yanında, üst çubuğun sol kenarına yaslı sabit bir kanattır;
  // başlık metni kanadın genişliği kadar içeriden başlar ve konturla çakışmaz.
  assert.match(css, /\.topbar-emblem-clip \.hept-contour-masthead\s*\{[^}]*position:\s*absolute;[^}]*left:\s*0;[^}]*width:\s*var\(--topbar-motif-w\);/s);
  assert.match(css, /\.topbar\s*\{[^}]*padding:\s*0 20px 0 calc\(var\(--topbar-motif-w\) \+ 12px\);/s);
});

test("marka amblemi statik kırpılmış konturdur; dönüş, filtre veya sonsuz animasyon taşımaz", () => {
  const ui = read('src/components/ui.jsx');
  const allCss = readAppCss();

  assert.match(ui, /export function HeptagonContour\(\{ variant = 'masthead', className = '' \}\)/);
  assert.match(ui, /<span className=\{`hept-contour hept-contour-\$\{variant\}[\s\S]{0,80}?\} aria-hidden="true">/);
  assert.match(ui, /<svg viewBox=\{crop\.viewBox\} preserveAspectRatio=\{crop\.aspect\} fill="none" focusable="false">/);
  assert.doesNotMatch(ui, /hept-spin|export function Heptagon\(/);

  for (const removed of ['heptSpin', 'hept-spin', 'brand-dot', 'brandPulse', 'rotaSpin', 'logo-compass-needle']) {
    assert.equal(allCss.includes(removed), false, `${removed} kaldırılmış kalmalıdır`);
  }
  assert.doesNotMatch(allCss, /\.hept-[a-z-]+\s*\{[^}]*(?:animation|filter|transform):/s);
  assert.match(allCss, /\.hept-p\s*\{[^}]*fill:\s*none;[^}]*vector-effect:\s*non-scaling-stroke;/s);
});

test("marka amblemi tercihi yedigen motiflerini gizler, kurum ve ürün logolarını gizlemez", () => {
  const tweaks = read('src/hooks/useApplyTweaks.js');
  const globalCss = read('src/app/globals.css');
  const shellCss = read('src/app/styles/shell.css');

  assert.match(tweaks, /classList\.toggle\('no-emblem',\s*!tweaks\.showEmblem\)/);
  assert.match(globalCss, /body\.no-emblem \.hept-contour\s*\{\s*display:\s*none;\s*\}/);
  // Motif kalkınca başlık boşluğu da kapanır; logolar tercihten etkilenmez.
  assert.match(shellCss, /body\.no-emblem \.topbar\s*\{\s*--topbar-motif-w:\s*12px;\s*\}/);
  assert.doesNotMatch(globalCss + shellCss, /no-emblem[^{]*(?:company-logo|brand-mark)/);
});

test("seçili proje kimliği ayrı kod ve ad biçimiyle gerçek yatay merkezde kalır", () => {
  const shell = read('src/components/shell/AppShell.jsx');
  const css = read('src/app/styles/shell.css');

  assert.match(shell, /topbar-project-code/);
  assert.match(shell, /topbar-project-separator/);
  assert.match(shell, /topbar-project-name/);

  assert.match(css, /\.topbar-project-context\s*\{[^}]*position:\s*absolute;[^}]*right:\s*auto;[^}]*left:\s*50%;[^}]*transform:\s*translate\(-50%, -50%\);[^}]*height:\s*32px;/s);
  assert.match(css, /\.topbar-project-code\s*\{[^}]*display:\s*inline-flex;[^}]*align-items:\s*center;[^}]*color:\s*var\(--text-muted\);/s);
  assert.match(css, /\.topbar-project-separator\s*\{[^}]*width:\s*1px;[^}]*height:\s*15px;[^}]*font-size:\s*0;/s);
  // Üst çubuk iki temada da kurumsal mavidir: proje adı vurgu rengine değil,
  // mavi zemindeki beyaz metin belirtecine bağlıdır ve her vurguda okunur kalır.
  assert.match(css, /\.topbar-project-context strong\.topbar-project-name\s*\{[^}]*display:\s*inline-flex;[^}]*align-items:\s*center;[^}]*color:\s*var\(--text\);[^}]*line-height:\s*1;/s);
  assert.doesNotMatch(css, /\.theme-light \.topbar-project-context strong\.topbar-project-name/);
});

test("durum dağılımı kabul edilmiş tam boyutlarla anlamsal pano yapısını kullanır", () => {
  const css = read('src/app/styles/dashboard.css');
  const dashboard = read('src/features/dashboard/DashboardView.jsx');
  const ui = read('src/components/ui.jsx');
  const allCss = readAppCss();

  assert.match(dashboard, /className="dashboard-main-grid"/);
  assert.match(dashboard, /className="card dashboard-status-card"/);
  assert.match(dashboard, /className="dashboard-status-body"/);
  assert.match(dashboard, /className="dashboard-status-chart"/);
  assert.match(dashboard, /className="col dashboard-status-legend"/);
  assert.match(dashboard, /\{tasks\.length > 0 && \(\s*<div className="dashboard-status-center">/s);

  assert.match(css, /\.dashboard-status-body\s*\{[^}]*display:\s*grid;[^}]*grid-template-columns:\s*minmax\(168px, 1fr\) minmax\(132px, 188px\);[^}]*min-height:\s*214px;/s);
  assert.match(css, /\.dashboard-status-chart\s*\{[^}]*width:\s*clamp\(174px, 13vw, 190px\);[^}]*height:\s*clamp\(174px, 13vw, 190px\);/s);
  assert.match(css, /\.dashboard-status-chart > svg\s*\{[^}]*width:\s*100%;[^}]*height:\s*100%;/s);
  assert.match(css, /\.dashboard-status-legend\s*\{[^}]*max-width:\s*188px;/s);
  assert.match(css, /\.dashboard-status-card \.donut-leg-row\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\) auto;[^}]*gap:\s*12px;[^}]*padding:\s*5px 6px;/s);

  assert.doesNotMatch(css, /\[style\*=/);
  assert.doesNotMatch(css, /\.card:nth-child/);
  assert.doesNotMatch(css, /svg\[viewBox=/);

  // Halka dilimleri kapalı YOL olarak çizilir. Kesik desenli çizim (dash) ve
  // seçili dilimi dışarı öteleyen "patlatma" kaldırıldı: ikisi de dilimi
  // halkadan koparıp bölünmüş gösteriyordu.
  assert.match(ui, /donutSlicePath\(/);
  assert.match(ui, /donutSegments\(data\)/);
  assert.doesNotMatch(ui, /strokeDasharray=\{dash\}/);
  assert.doesNotMatch(ui, /DONUT_LIFT/);
  // Vurgu yalnızca İÇ yarıçapı değiştirir; dış çap sabit kaldığı için dilim
  // ne kırpılır ne de komşusunun üstüne biner.
  assert.match(ui, /const emphasisedInner = Math\.max\(2, inner - DONUT_EMPHASIS\);/);

  // Reddedilmiş zorunlu bölüm sabitlemesi veya SVG genişlik değişimi geri gelemez.
  assert.doesNotMatch(allCss, /> svg > g\s*\{[^}]*transform:\s*none\s*!important;/s);
  assert.doesNotMatch(allCss, /> div:first-child > svg\s*\{[^}]*width:\s*214px\s*!important;/s);
});

test("sıkı pano kabul edilmiş durum kartı eşik genişliğini korur", () => {
  const css = read('src/app/styles/dashboard.css');

  assert.match(
    css,
    /@media \(max-width: 1280px\)[\s\S]*?\.dashboard-trend-card,[\s\S]*?\.dashboard-status-card\s*\{\s*grid-column:\s*1 \/ -1;/s
  );
  assert.match(
    css,
    /@media \(max-width: 1280px\)[\s\S]*?\.dashboard-status-body\s*\{[^}]*grid-template-columns:\s*minmax\(184px, 220px\) minmax\(160px, 220px\);[^}]*gap:\s*28px;/s
  );
  assert.doesNotMatch(css, /@media \(max-width: 1500px\)[\s\S]*?donut-leg-row/s);
});
