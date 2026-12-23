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

test('Özet hizalaması semantik grid ve bileşen sınıflarıyla tanımlanır', () => {
  const css = read('src/app/styles/widgets.css');
  const board = read('src/features/dashboard/HomeBoard.jsx');
  const card = read('src/features/dashboard/widgets/WidgetCard.jsx');

  assert.match(board, /className="home-grid"/);
  // Bileşenin yeri ve boyu kayıtlı düzenden gelir; sayfa kart sırasına biçim bağlamaz.
  assert.match(card, /'--columns': columns, '--rows': rows/);
  assert.match(css, /\.widget \{[^}]*grid-column:\s*span var\(--columns\);/s);
  assert.doesNotMatch(css, /\[style\*=/);
  assert.doesNotMatch(css, /\.(?:card|widget):nth-child/);
});

test('orta genişlikte bileşenler okunur kalacak kadar genişler', () => {
  const css = read('src/app/styles/widgets.css');
  const card = read('src/features/dashboard/widgets/WidgetCard.jsx');

  assert.match(card, /'--half': columns <= 4 \? 3 : 6/);
  assert.match(css, /@media \(max-width: 1240px\) \{[\s\S]*?grid-column:\s*span calc\(var\(--half\) \* 2\);/);
});

test('kök stil yükleme sırası sorumluluk tabanlıdır ve rehber tek arayüzü açıklar', () => {
  const layout = read('src/app/layout.js');
  const help = read('src/features/help/HelpView.jsx');

  assert.match(layout, /import '\.\/styles\/shell\.css';/);
  assert.match(layout, /import '\.\/styles\/dashboard\.css';/);
  assert.match(layout, /import '\.\/styles\/task-editor\.css';\s*import '\.\/styles\/task-window\.css';\s*import '\.\/styles\/team\.css';\s*import '\.\/styles\/requests\.css';\s*import '\.\/styles\/settings\.css';\s*import '\.\/styles\/stage\.css';/);
  assert.doesNotMatch(layout, /fixes\.css|followup-fixes\.css|topbar-dashboard-polish\.css/);
  assert.match(help, /artı simgesi her sayfada, Liste araç çubuğundaki Yeni görev düğmesi listede kısa bir pencere açar/);
  assert.match(help, /ad veya personel numarasıyla/i);
});
