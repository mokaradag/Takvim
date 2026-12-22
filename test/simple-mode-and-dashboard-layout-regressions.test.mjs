import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function read(relativePath) {
  return fs.readFileSync(path.join(ROOT, relativePath), 'utf8');
}

test('üst çubuk yedigeni ve proje kimliği tek shell sahibi altında kabul edilen son durumu korur', () => {
  const shell = read('src/components/shell/AppShell.jsx');
  const css = read('src/app/styles/shell.css');
  const globalCss = read('src/app/globals.css');

  assert.match(shell, /topbar-project-code/);
  assert.match(shell, /topbar-project-name/);
  // Üst çubuk amblemi ürün kimliğinin yanında sabit, kırpılmış bir kontur kanadıdır; dönmez.
  assert.match(shell, /<div className="topbar-emblem-clip"><HeptagonContour variant="masthead" \/><\/div>/);
  assert.match(css, /\.topbar-emblem-clip \.hept-contour-masthead\s*\{[^}]*left:\s*0;[^}]*width:\s*var\(--topbar-motif-w\);/s);
  assert.doesNotMatch(globalCss, /heptSpin|hept-spin/);
  assert.match(css, /\.topbar-project-code\s*\{[^}]*color:\s*var\(--text-muted\)/s);
  assert.match(css, /\.topbar-project-context strong\.topbar-project-name\s*\{[^}]*color:\s*var\(--text\)/s);
});

test('Özet hizalaması semantik grid ve kart sınıflarıyla tanımlanır', () => {
  const css = read('src/app/styles/dashboard.css');
  const dashboard = read('src/features/dashboard/DashboardView.jsx');

  assert.match(dashboard, /className="dashboard-main-grid"/);
  assert.match(dashboard, /className="card dashboard-trend-card"/);
  assert.match(dashboard, /className="card dashboard-status-card"/);
  assert.match(dashboard, /dashboard-bottom-grid/);
  assert.match(css, /\.dashboard-main-grid\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1\.1fr\) minmax\(0, 0\.9fr\) minmax\(0, 1fr\);/s);
  assert.match(css, /\.dashboard-trend-card\s*\{\s*grid-column:\s*1 \/ 3;/s);
  assert.match(css, /\.dashboard-status-card\s*\{[^}]*grid-column:\s*3;/s);
  assert.doesNotMatch(css, /\[style\*=/);
  assert.doesNotMatch(css, /\.card:nth-child/);
});

test('orta genişlikte trend ve durum kartlarının ikisi de tam satıra yayılır', () => {
  const css = read('src/app/styles/dashboard.css');

  assert.match(
    css,
    /@media \(max-width: 1280px\)[\s\S]*?\.dashboard-trend-card,[\s\S]*?\.dashboard-status-card\s*\{\s*grid-column:\s*1 \/ -1;/s
  );
});

test('kök stil yükleme sırası sorumluluk tabanlıdır ve rehber tek arayüzü açıklar', () => {
  const layout = read('src/app/layout.js');
  const help = read('src/features/help/HelpView.jsx');

  assert.match(layout, /import '\.\/styles\/shell\.css';/);
  assert.match(layout, /import '\.\/styles\/dashboard\.css';/);
  assert.match(layout, /import '\.\/styles\/task-editor\.css';\s*import '\.\/styles\/stage\.css';/);
  assert.doesNotMatch(layout, /fixes\.css|followup-fixes\.css|topbar-dashboard-polish\.css/);
  assert.match(help, /Yeni görev düğmesi her sayfada kısa bir pencere açar/);
  assert.match(help, /ad veya personel numarasıyla/i);
});
