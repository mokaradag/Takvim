import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const APP = path.join(ROOT, 'src/app');
const STYLES = path.join(APP, 'styles');

function read(relativePath) {
  return fs.readFileSync(path.join(ROOT, relativePath), 'utf8');
}

function cssFiles() {
  return [path.join(APP, 'globals.css'), ...fs.readdirSync(STYLES)
    .filter((name) => name.endsWith('.css'))
    .map((name) => path.join(STYLES, name))];
}

function selectorOwners(selector) {
  return cssFiles()
    .filter((file) => fs.readFileSync(file, 'utf8').includes(selector))
    .map((file) => path.relative(ROOT, file).replaceAll('\\', '/'));
}

test("kök düzen sorumluluk temelli biçimleri yükler; eski kronolojik katman silinmiş kalır", () => {
  const layout = read('src/app/layout.js');
  const obsolete = [
    'src/app/enhancements.css',
    'src/app/fixes.css',
    'src/app/followup-fixes.css',
    'src/app/topbar-dashboard-polish.css'
  ];

  for (const file of obsolete) {
    assert.equal(fs.existsSync(path.join(ROOT, file)), false, `${file} must not return as a permanent override layer`);
  }

  assert.doesNotMatch(layout, /enhancements\.css|fixes\.css|followup-fixes\.css|topbar-dashboard-polish\.css/);
  assert.match(layout, /styles\/shell\.css/);
  assert.match(layout, /styles\/dashboard\.css/);
  assert.match(layout, /styles\/features\.css/);
});

test("çekirdek CSS serileştirilmiş satır içi biçimden düzen çıkarmaz", () => {
  for (const file of cssFiles()) {
    const css = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(css, /\[style\*=/, `${path.relative(ROOT, file)} must use semantic classes instead of style-string selectors`);
  }
});

test("ana üst çubuk seçicilerinin tek yetkili biçim sahibi vardır", () => {
  for (const selector of ['.topbar {', '.topbar-project-name {', '.topbar-emblem-clip {']) {
    assert.deepEqual(selectorOwners(selector), ['src/app/styles/shell.css'], `${selector} should have one shell owner`);
  }
});

test("pano yapısı kart konumu veya DOM çıkarımı yerine anlamsal sınıf kullanır", () => {
  const views = ['WidgetBoard.jsx', 'widgets/WidgetCard.jsx', 'widgets/charts.jsx', 'widgets/lists.jsx']
    .map((name) => read(`src/features/dashboard/${name}`)).join('\n');

  for (const sheet of ['src/app/styles/dashboard.css', 'src/app/styles/widgets.css']) {
    const css = read(sheet);
    assert.doesNotMatch(css, /:has\(/, sheet);
    assert.doesNotMatch(css, /nth-child\(/, sheet);
    assert.doesNotMatch(css, /\[style\*=/, sheet);
  }
  for (const className of ['widget-grid', 'widget', 'widget-head', 'widget-body', 'number-cards', 'viz-status', 'chain', 'widget-table']) {
    assert.match(views, new RegExp(`className=(?:"|\\{\`)[^"\`]*${className}`), className);
  }
});

test("uygulama katmanlaması açıklamasız dört haneli z-index yükseltmesinden kaçınır", () => {
  const sourceFiles = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(css|js|jsx|mjs)$/.test(entry.name)) sourceFiles.push(full);
    }
  };
  walk(path.join(ROOT, 'src'));

  for (const file of sourceFiles) {
    const source = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(source, /z-index:\s*[1-9]\d{3,}/, `${path.relative(ROOT, file)} contains a four-digit z-index`);
    assert.doesNotMatch(source, /zIndex:\s*[1-9]\d{3,}/, `${path.relative(ROOT, file)} contains a four-digit inline z-index`);
  }
});
