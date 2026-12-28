import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
// JSX modüllerini yükleyen ortak sınama düzeni.
import { findElement, mountComponent } from './helpers/clientComponentHarness.mjs';

// Bilgin'in görsel kimliği (yedi yüzlü taş, karşılama) ve uygulama
// amblemi (kutusuz pusula) için sunum sözleşmesi. Yalnız kaynak ve stil
// metni denetlenir; davranış ve veri akışı değişmez.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relativePath) => fs.readFileSync(path.join(ROOT, relativePath), 'utf8');

const mark = read('src/components/AssistantMark.jsx');
const components = read('src/app/styles/components.css');
const assistant = read('src/features/ai/assistant/RotaAssistant.jsx');
const welcome = read('src/features/ai/assistant/AssistantWelcome.jsx');
const thread = read('src/features/ai/assistant/AssistantThread.jsx');
const assistantCss = read('src/app/styles/assistant.css');
const logo = read('src/components/shell/AppLogo.jsx');
const globals = read('src/app/globals.css');
const favicon = read('src/lib/appFavicon.js');

test('Bilgin işareti kurumsal yedigenin yedi yüzüdür; tek yüzü turuncudur ve çizim ekran okuyucuya kapalıdır', async () => {
  const { AssistantMark } = await import('../src/components/AssistantMark.jsx');
  for (const size of [20, 48]) {
    const view = mountComponent(AssistantMark, { size });
    const faces = findElement(view.output, node => node.props?.className === 'assistant-mark-spin').props.children;
    assert.equal(faces.length, 7);
    assert.equal(faces.filter(face => face.props.className.split(' ').includes('is-node')).length, 1);
    view.unmount();
  }
  const { STONE_SIDES, stoneFacets } = await import('../src/components/assistantStone.js');
  assert.equal(STONE_SIDES, 7);
  const ayarlar = [...mark.matchAll(/const (?:SMALL|LARGE) = \{ facets: stoneFacets\(\{ outer: ([\d.]+), inner: ([\d.]+), gap: ([\d.]+), corner: ([\d.]+), node: ([\d.]+) \}/g)];
  assert.equal(ayarlar.length, 2);
  for (const match of ayarlar) {
    const [, outer, inner, gap, corner, node] = match.map(Number);
    const facets = stoneFacets({ outer, inner, gap, corner, node });
    assert.equal(facets.length, 7);
    assert.equal(new Set(facets.map(({ path }) => path)).size, 7);
    for (const { path: line, node: [x, y], way } of facets) {
      assert.match(line, /^M[^a-z]+Z$/, 'yüz kapalı bir yoldur');
      const numbers = line.match(/-?\d+(\.\d+)?/g).map(Number);
      assert.ok(numbers.every((value) => value >= 0 && value <= 24), 'yüz 24 birimlik alanın içindedir');
      assert.ok(Math.abs(Math.hypot(x - 12, y - 12) - node) < .02, 'noktalar aynı uzaklıktadır');
      assert.ok(Math.abs(Math.hypot(...way) - 1) < .02);
    }
  }
  assert.match(components, /--mark-node:\s*var\(--stone-node\)/);
  for (const [theme, color] of [['dark', '#ff6b3a'], ['light', '#ee4a12']]) {
    const rules = globals.split('.theme-' + theme + ',').slice(1).map(rule => rule.split('}')[0]);
    assert.ok(rules.some(rule => rule.includes('--stone-node: ' + color)), theme);
  }
  assert.match(components, /\.assistant-mark-facet\.is-node :is\(path, circle\) \{ fill: var\(--mark-node\); \}/);
  assert.match(mark, /aria-hidden="true"\s+focusable="false"/);
  // Çizim sabit yollardan oluşur; dışarıdan HTML veya SVG enjekte edilmez.
  assert.doesNotMatch(mark + assistant + thread, /dangerouslySetInnerHTML/);
});

test('işaret ada eşlik eder; erişilebilir ad gerçek metindir ve karşılamada arkasına çizim konmaz', () => {
  assert.match(assistant, /<AssistantMark size=\{20\} working=\{generating && !open\} \/>\s*<span className="assistant-launcher-label">/);
  assert.match(assistant, /<h2 id=\{titleId\}[^>]*>\s*<span className="sr-only">Bilgin\{actual \? ': ' : ''\}<\/span>/);
  assert.doesNotMatch(assistant + welcome, /HeptagonContour|Sparkles/);
});

test('karşılamanın taşı Bilgin işaretiyle aynı geometridendir; yüzler ve örnek sorular düğmedir', () => {
  assert.match(welcome, /const FACETS = stoneFacets\(/);
  assert.match(welcome, /role=\{pick \? 'button' : 'img'\}\s+aria-label=\{face\.name\}/);
  assert.match(welcome, /<button key=\{text\} type="button" className="rota-assistant-suggestion"/);
  // Taş bir kez yerine oturur; karşılamada süren hareket yoktur.
  for (const [, selector, body] of assistantCss.matchAll(/(\.rota-(?:week|assistant-welcome)[^{]*)\{([^}]*)\}/g)) assert.doesNotMatch(body, /infinite/, selector);
});

test('Bilgin canlandırmaları hareket tercihine ve uygulama içi "hareketi azalt" seçeneğine uyar', () => {
  assert.ok(assistantCss.includes('@media (prefers-reduced-motion: reduce) {\n  .rota-assistant,'), 'işletim sistemi tercihi');
  assert.ok(assistantCss.includes('body.reduce-motion .rota-assistant *'), 'uygulama tercihi');
  assert.match(components, /body\.reduce-motion \.assistant-mark \* \{ animation: none !important; \}/);
  assert.match(components, /@media \(prefers-reduced-motion: reduce\) \{\s*\.assistant-mark \* \{ animation: none !important; \}/);
  // İşaret yalnız çalışırken döner: sonsuz canlandırma çalışma durumunun dışında tanımlanmaz.
  for (const [, selector, body] of components.matchAll(/(\.assistant-mark[^{]*)\{([^}]*)\}/g)) {
    if (/infinite/.test(body)) assert.match(selector, /\[data-state='working'\]/, selector);
  }
  // Hareket kapalıyken çalışma durumu durağan yedi noktadır.
  assert.match(components, /\[data-state='working'\] path \{ transform: scale\(0\);/);
  assert.match(components, /\[data-state='working'\] circle \{ transform: none;/);
  // assistant.css sayısal z-index kullanmaz (katman sözleşmesi).
  assert.doesNotMatch(assistantCss, /z-index:\s*-?\d/);
});

test('Bilgin yüksek karşıtlık ve zorunlu renk kipinde sistem renklerine döner', () => {
  assert.match(components, /@media \(forced-colors: active\) \{\s*\.assistant-mark, \.sidebar \.assistant-mark \{ --mark-face: CanvasText; --mark-shade: Canvas; --mark-node: Highlight; \}/);
  const forced = assistantCss.slice(assistantCss.indexOf('@media (forced-colors: active) {'));
  assert.match(forced, /\.rota-assistant \{ background: Canvas; \}/);
  assert.match(forced, /\.assistant-md-cite \{ outline: 1px solid ButtonText; \}/);
});

test('uygulama amblemi kutusuz pusuladır; kuzey yarısı turuncu, iğne kuzeyde durur', () => {
  assert.match(logo, /<svg viewBox="0 0 24 24"[^>]*aria-hidden="true" focusable="false">/);
  assert.match(logo, /<g className="brand-mark-needle">/);
  assert.match(logo, /className="brand-mark-north" points="12 5\.78 14\.12 12 9\.88 12"/);
  assert.doesNotMatch(logo, /Heptagon|<rect|linearGradient/);
  assert.match(globals, /\.brand-mark \{\s*--mark-ring: var\(--selection-ink\);\s*--mark-north: var\(--brand-orange\);/);
  // Durağan hâlde dönüş yoktur; dönüş yalnız canlandırma kareleriyle gelir.
  assert.match(globals, /\.brand-mark-needle,\n\.brand-mark-needle-seek \{ transform-box: view-box; transform-origin: 12px 12px; \}/);
  // Açılış ve yenileme salınımları ayrı öğelerdedir: yenileme bitince açılış
  // canlandırması yeniden başlamaz.
  assert.match(logo, /<g className="brand-mark-needle">\s*<g className="brand-mark-needle-seek">/);
  assert.doesNotMatch(globals, /\.brand-mark-needle \{[^}]*brand-mark-seek /);
  assert.match(globals, /@keyframes brand-mark-find-north \{[\s\S]*?100% \{ transform: rotate\(0deg\); \}/);
  // İmza düzeni: ürün adına ince ayraç, rengi yazı renginden türer.
  assert.match(globals, /\.brand-mark \+ \* \{[^}]*border-left: 1px solid color-mix\(in oklab, currentColor 28%, transparent\);/);
});

test('pusula canlandırması yalnız hareket tercihi açıkken tanımlanır ve !important gerektirmez', () => {
  const start = globals.indexOf('@media (prefers-reduced-motion: no-preference) {\n  body:not(.reduce-motion) .brand-mark-needle');
  assert.ok(start > 0, 'canlandırma hareket tercihi bloğunda olmalı');
  const block = globals.slice(start, globals.indexOf('\n}', start));
  assert.doesNotMatch(block, /!important/);
  const outside = globals.slice(0, start) + globals.slice(start + block.length);
  assert.doesNotMatch(outside, /animation:\s*brand-mark/);
  // Zorunlu renk kipinde amblem ve ayraç sistem metin rengini kullanır.
  assert.match(globals, /\.brand-mark \{ --mark-ring: CanvasText; --mark-north: CanvasText; --mark-south: CanvasText; \}/);
});

test('sekme simgesi satır içi veridir; uzak kaynak veya yazı tipi indirilmez', () => {
  assert.match(favicon, /data:image\/svg\+xml/);
  assert.match(favicon, /M16 7\.4 18\.6 16H13\.4Z/);
  assert.doesNotMatch(favicon, /https?:\/\/(?!www\.w3\.org)/);
});

test('simge yolları yeniden çizimde baştan yazılmaz; fare basılıyken tıklama kaybolmaz', async () => {
  const { Icons } = await import('../src/components/icons.jsx');
  // React iç HTML nesnesini kimliğiyle karşılaştırır: iki çizimde aynı nesne
  // gelmelidir, yoksa yollar silinip yeniden eklenir.
  const ic = (props) => {
    const element = Icons.Download(props);
    const svg = element.type(element.props);
    const g = [svg.props.children].flat().find((child) => child?.type === 'g');
    return g.props.dangerouslySetInnerHTML;
  };
  const once = ic({ size: 18 });
  const sonra = ic({ size: 18, className: 'is-open' });
  assert.equal(once, sonra);
  assert.ok(Object.isFrozen(once));
  // Farklı simgeler kendi yol verisini taşır.
  const arti = Icons.Plus({});
  const artiSvg = arti.type(arti.props);
  const artiYolu = [artiSvg.props.children].flat().find((child) => child?.type === 'g').props.dangerouslySetInnerHTML;
  assert.notEqual(artiYolu, once);
  assert.match(artiYolu.__html, /M12 5v14/);
});

test('yenileme durumu canlandırmaya bağlı olmadan görünür; son güncelleme dokunarak okunur', async () => {
  const control = read('src/components/shell/DataRefreshControl.jsx');
  const shell = read('src/app/styles/shell.css');
  const { dataRefreshCompletedLabel, dataRefreshLabel, dataRefreshLabelParts } = await import('../src/components/shell/dataRefreshLabel.js');
  // Geniş görünümde etiket görünürdür (görsel olarak gizlenmez).
  assert.match(shell, /\.topbar \.data-refresh-control \.data-refresh-label \{[^}]*position: static;[^}]*clip-path: none;/);
  assert.match(control, /\{busy \? 'Yenileniyor…' : refreshFailure \? 'Yenileme başarısız' : labelParts/);
  // Orta genişlikte yalnız önek görsel olarak gizlenir; saat görünür kalır ve
  // erişilebilir ad tam metni taşımaya devam eder (display: none kullanılmaz).
  assert.match(control, /<span className="data-refresh-label-prefix">\{`\$\{labelParts\.prefix\} `\}<\/span>\{labelParts\.time\}/);
  const orta = shell.slice(shell.indexOf('@media (max-width: 1179.98px) {'));
  assert.match(orta, /^@media \(max-width: 1179\.98px\) \{\s*\.topbar \.data-refresh-label-prefix \{[^}]*clip-path: inset\(50%\);/);
  assert.doesNotMatch(orta.slice(0, orta.indexOf('}\n}')), /display: none/);
  // Dar görünümde kullanıcının başlattığı yenileme durağan bir balonla bildirilir.
  assert.match(control, /role="status"\s*aria-live="polite"/);
  assert.match(control, /const COMPLETION_NOTICE_MS = 6000;/);
  const narrow = shell.slice(shell.indexOf('@media (max-width: 760px) {\n  .topbar .data-refresh-control .data-refresh-label'));
  assert.match(narrow, /\.data-refresh-status\.is-visible \{[^}]*clip-path: none;/);
  assert.doesNotMatch(narrow.slice(0, narrow.indexOf('.topbar-copy')), /animation/);
  // Yenileme davranışı değişmez: dokunmak yine veriyi yeniler.
  assert.match(control, /onClick=\{refresh\}/);
  const saat = new Date(2026, 11, 5, 12, 14);
  assert.equal(dataRefreshLabel(saat, new Date(2026, 11, 5, 13, 0)), 'Son güncelleme 12:14');
  assert.equal(dataRefreshCompletedLabel(saat, new Date(2026, 11, 5, 13, 0)), 'Güncellendi 12:14');
  assert.equal(dataRefreshCompletedLabel(null), 'Veriler güncellendi');
  const dunku = dataRefreshLabelParts(saat, new Date(2026, 11, 6, 9, 0));
  assert.equal(dunku.prefix, 'Son güncelleme');
  assert.match(dunku.time, /^05\D12 12:14$/, 'önceki günde gün ve saat birlikte görünür');
  assert.equal(dataRefreshLabelParts(null), null);
});
