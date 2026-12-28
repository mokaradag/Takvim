import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Kenar çubuğu ve kurum logosu görsel sözleşmesi: daraltılmış ray bilinçli bir
// tasarımdır (tek eksende simgeler, boşa alan yok, yalnızca gerçek taşmada
// kaydırma); logo mevcut marka ucundan gelir ve yüklenemezse yerleşim bozulmaz.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relativePath) => fs.readFileSync(path.join(ROOT, relativePath), 'utf8');

const shell = read('src/components/shell/AppShell.jsx');
const panel = read('src/components/shell/SidebarUserPanel.jsx');
const logo = read('src/components/shell/CompanyLogo.jsx');
const css = read('src/app/styles/shell.css');
const globals = read('src/app/globals.css');

const RAIL_STATE = ':where(.sidebar-is-collapsed.sidebar-is-pinned .sidebar, .sidebar-is-unpinned .sidebar:not(:hover):not([data-keyboard-open="true"]))';

function railRule(fragment) {
  const start = css.indexOf(`${RAIL_STATE} ${fragment}`);
  assert.ok(start >= 0, `ray kuralı bulunmalı: ${fragment}`);
  return css.slice(start, css.indexOf('}', start) + 1);
}

test('ray simgeleri ray genişliğinden hesaplanan tek dikey eksende hizalanır', () => {
  assert.match(globals, /--rail-w: 64px;/);
  assert.match(css, /\.sidebar \{[^}]*--rail-pad: 8px;[^}]*--nav-icon: 18px;[^}]*--rail-inset: calc\(\(var\(--rail-w\) - 2 \* var\(--rail-pad\) - var\(--nav-icon\)\) \/ 2\);/s);
  assert.match(css, /\.sidebar \.nav-item \{[^}]*padding: 8px 10px 8px var\(--rail-inset\);/s);
  assert.match(css, /\.nav \{[^}]*padding: 8px var\(--rail-pad\) 10px;/s);
  // Simge merkezi = rail-pad + rail-inset + nav-icon / 2 = rail-w / 2. Değerler
  // doğrudan stil dosyalarından okunur; biri değişirse eksen hesabı yeniden denetlenir.
  const px = (source, name) => Number.parseFloat(source.slice(source.indexOf(`${name}: `) + name.length + 2));
  const railW = px(globals, '--rail-w'); const pad = px(css, '--rail-pad'); const icon = px(css, '--nav-icon');
  assert.ok(railW > 0 && pad > 0 && icon > 0, 'ray ölçüleri stil dosyalarından okunmalı');
  const inset = (railW - 2 * pad - icon) / 2;
  assert.equal(pad + inset + icon / 2, railW / 2);
  assert.ok(inset >= 0, 'simge ray içine sığmalı');
  assert.match(shell, /<Icon className="nav-icon" size=\{18\} \/>/);
});

test('proje seçimi ve arama simgeleri rayda çerçevelerinin ortasındadır', () => {
  // Çerçeve = rail-w - 24px; iç alan = çerçeve - 2px kenarlık; simge 14px'tir.
  assert.match(css, /\.sidebar :is\(\.searchable-select-trigger, \.cmd-trigger\) \{ padding-left: calc\(\(var\(--rail-w\) - 26px - 14px\) \/ 2\); \}/);
  assert.match(railRule(':is(.searchable-select-trigger, .cmd-trigger, .assistant-launcher)'), /width: calc\(var\(--rail-w\) - 24px\);/);
  // Ortak boşluğu ezen ikinci bir sol iç boşluk yoktur.
  for (const selector of ['.sidebar .searchable-select-trigger {', '.sidebar .cmd-trigger {']) {
    const start = css.indexOf(selector);
    assert.doesNotMatch(css.slice(start, css.indexOf('}', start)), /padding(-left|-inline)?:/, selector);
  }
  assert.match(shell, /className="cmd-trigger"[\s\S]{0,240}<Icons\.Search size=\{14\} \/>/);
  // Bilgin'in 20 piksellik imi aynı eksendedir; arama ile alt alta durur.
  assert.match(css, /\.sidebar \.assistant-launcher \{[^}]*padding: 0 11px 0 calc\(\(var\(--rail-w\) - 26px - 20px\) \/ 2\);/);
  assert.match(railRule('.sidebar-ask {'), /flex-direction: column;/);
  assert.match(shell, /icon: <Icons\.Layers size=\{14\} \/>/);
  assert.match(shell, /icon: <ProjectIcon size=\{14\} \/>/);
});

test('daraltılmış ray gizli blokları yerleşimden tümüyle kaldırır; yalnızca gerçek taşmada kayar', () => {
  const removed = railRule(':is(.user-chip-copy');
  for (const name of ['.user-chip-copy', '.sidebar-workspace-meta', '.workspace-back-btn', '.user-chip-caret', '.sidebar-section-title', '.sidebar-company-logo']) {
    assert.ok(removed.includes(name), `${name} rayda yer kaplamamalı`);
  }
  assert.match(removed, /display: none;/);
  const faded = railRule(':is(.brand-copy');
  for (const name of ['.nav-label', '.nav-count', '.cmd-trigger-label', '.assistant-launcher-label']) {
    assert.ok(faded.includes(name), `${name} rayda saydamlaşmalı`);
  }
  // Olağan yüksekliklerde gezinme bölgesi kalan yüksekliği alır.
  assert.match(css, /\.sidebar \{[^}]*overflow: hidden auto;/s);
  assert.match(css, /\.nav \{[^}]*flex: 1 1 0;[^}]*min-height: calc\(36px \+ 18px\);[^}]*overflow: hidden auto;/s);
  assert.match(css, /\.sidebar-footer \{[^}]*flex: 0 0 auto;/s);
});

test('kısa görünümlerde satırlar sıkışır ama dokunma hedefi 28px altına inmez', () => {
  const heights = [...css.matchAll(/@media \(height <= (\d+)px\) \{[^@]*?\.sidebar \.nav-item \{\s+min-height: (\d+)px;/gs)]
    .map(([, viewport, row]) => [Number(viewport), Number(row)]);
  assert.deepEqual(heights, [[800, 32], [660, 28]]);
  for (const [, row] of heights) assert.ok(row >= 24, 'WCAG 2.5.8 hedef boyutu');
  assert.match(css, /@media \(height <= 480px\) \{[^@]*\.sidebar-workspace-meta \{ display: none; \}/s);
});

test('çalışma alanı, arama, tema ve çıkış denetimleri erişilebilir adlarla korunur', () => {
  assert.match(shell, /className="cmd-trigger"[^>]*type="button"|type="button"[^>]*className="cmd-trigger"/);
  assert.match(shell, /aria-label="Ara veya komut çalıştır \(Ctrl K\)"/);
  assert.match(shell, /aria-current=\{active \? 'page' : undefined\}/);
  // Tema, oturum kapatma ve seyrek sayfalar adın arkasındaki hesap menüsündedir.
  assert.match(panel, /aria-label=\{`\$\{name\} \$\{department\}, hesap menüsü`\}/);
  assert.match(panel, /aria-haspopup="menu"/);
  assert.match(panel, /<ActionMenu anchor=\{anchor\} label="Hesap menüsü"/);
  // Sabitleme düğmesi adın yanındadır; rayda görünür kalır ve avatarın altında
  // ortalanır: dokunmatik tablette menüye ulaşmanın yoludur.
  assert.ok(panel.indexOf('className={`user-chip') > 0);
  assert.ok(panel.indexOf('className={`user-chip') < panel.indexOf('sidebar-pin-button'));
  assert.match(css, /\.sidebar-pin-button \{[^}]*width: 30px;[^}]*height: 30px;[^}]*background: transparent;[^}]*border: 1px solid transparent;/s);
  assert.match(railRule('.sidebar-user-row {'), /flex-direction: column;/);
  assert.match(railRule('.sidebar-user-row > .sidebar-pin-button {'), /align-self: center;/);
  assert.doesNotMatch(css, /sidebar-meta-row/);
  // Etkin gezinme öğesi yalnız renge değil, yarı kalın yazıya ve yuvarlatılmış sol
  // gösterge çubuğuna da dayanır.
  assert.match(css, /\.sidebar \.nav-item\.active \{[^}]*background: var\(--accent-soft\);[^}]*font-weight: 600;/s);
  assert.match(css, /\.sidebar \.nav-item\.active::before \{[^}]*position: absolute;[^}]*left: 0;[^}]*width: 3px;[^}]*background: var\(--accent-indicator\);/s);
});

test('kurum logosu yalnız mevcut marka ucundan gelir ve yüklenemezse hiçbir şey çizmez', () => {
  assert.match(logo, /publicRotaPath\('\/api\/mergen-rota\/company-logo'\)/);
  assert.match(logo, /onError=\{onLoadFailure\}/);
  assert.match(logo, /if \(!logoUrl \|\| attempt >= 2\) return null;/);
  assert.match(logo, /alt="Kurum logosu"/);
  // Yeni uç, uzak adres, satır içi SVG veya HTML enjeksiyonu yoktur.
  assert.doesNotMatch(logo, /dangerouslySetInnerHTML|https?:\/\/|fetch\(|<svg/);
  const route = read('src/server/branding/companyLogo.js');
  assert.match(route, /'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox"/);
  assert.match(route, /'X-Content-Type-Options': 'nosniff'/);
});

test('logo geniş ekranda üst çubuğun en sağında, dar ekranda yalnız açık menüde görünür', () => {
  const topbar = shell.slice(shell.indexOf('<header className="topbar"'), shell.indexOf('</header>'));
  assert.ok(topbar.indexOf('topbar-actions') < topbar.indexOf('<CompanyLogo className="topbar-company-logo"'), 'logo eylemlerden sonra, en sağdadır');
  assert.match(shell, /\{logoInSidebar && <CompanyLogo className="sidebar-company-logo"/);
  assert.match(css, /\.sidebar-company-logo \{\s+display: none;/);
  assert.match(css, /@media \(max-width: 760px\) \{[^@]*?:is\(\.sidebar-is-expanded \.sidebar, \.sidebar-is-unpinned \.sidebar:is\(:hover, \[data-keyboard-open="true"\]\)\) \.sidebar-company-logo \{ display: block; \}/s);
  // Logo yeniden renklendirilmez veya kırpılmaz; en-boy oranı korunur.
  assert.match(css, /\.topbar-company-logo img \{[^}]*width: auto;[^}]*object-fit: contain;/s);
  assert.doesNotMatch(css, /company-logo[^{]*\{[^}]*filter:/s);
});

test('kenar çubuğu ile üst çubuk arasında ayırıcı çizgi yoktur; çizgi mavi şeridin altından başlar', () => {
  assert.match(css, /\.sidebar \{[^}]*border-right: 0;[^}]*position: relative;/s);
  assert.match(css, /\.sidebar::after \{[^}]*position: absolute;[^}]*top: var\(--topbar-h\);[^}]*right: 0;[^}]*bottom: 0;[^}]*width: 1px;/s);
  assert.match(css, /\.sidebar-header \{[^}]*height: var\(--topbar-h\);[^}]*background: var\(--topbar-bg\);/s);
});

test('kenar çubuğu ve üst çubuk kurumsal laciverttir; dönen veya parlayan öğe taşımaz', () => {
  assert.match(css, /\.sidebar \{[^}]*background: var\(--sidebar-bg\);/s);
  assert.match(css, /\.topbar \{[^}]*background: var\(--topbar-bg\);/s);
  assert.doesNotMatch(shell, /brand-dot|<Heptagon\b/);
  // Özgün sol alt köşe amblemi yerinde ve durağandır; içeriğin altında kalır.
  assert.match(shell, /<HeptagonContour variant="sidebar" className="sidebar-emblem" \/>/);
  assert.match(css, /\.sidebar-emblem \{[^}]*position: absolute;[^}]*left: -150px;[^}]*bottom: -126px;[^}]*z-index: -1;/s);
  assert.doesNotMatch(css, /\.sidebar-emblem[^{]*\{[^}]*(?:animation|transform)/s);
  // Kabukta sonsuz canlandırma yalnızca işlem süren durum göstergelerinde kalır
  // (veri yenileme, kayıt, rapor üretimi, açılış perdesi); dekoratif amblem dönmez. Pusula
  // iğnesi yalnız veri yenilenirken sürekli salınır; açılıştaki salınımı tek seferliktir.
  const allowed = /^(?:data-refresh-spin|app-spin|nav-run|saving-sweep|app-boot-[a-z]+|brand-mark-seek)$/;
  assert.match(globals, /body:not\(\.reduce-motion\):has\(\.data-refresh-control\[aria-busy="true"\]\) \.sidebar \.brand-mark-needle-seek \{\s*animation: brand-mark-seek /);
  assert.match(globals, /\.brand-mark-needle \{ animation: brand-mark-find-north [^;]*both; \}/);
  assert.doesNotMatch(globals, /brand-mark-find-north[^;]*infinite/);
  const infinite = [...(css + globals).matchAll(/animation:\s*([a-zA-Z-]+)[^;]*infinite/g)].map((match) => match[1]);
  assert.ok(infinite.length > 0);
  for (const name of infinite) assert.match(name, allowed, `${name} dekoratif sonsuz canlandırma olmamalı`);
});
