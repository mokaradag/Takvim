import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
// JSX modüllerini yükleyen ortak sınama düzeni.
import './helpers/clientComponentHarness.mjs';

// Bilgin'in görsel kimliği (im, tek çizgili ad, karşılama) ve uygulama
// amblemi (kutusuz pusula) için sunum sözleşmesi. Yalnız kaynak ve stil
// metni denetlenir; davranış ve veri akışı değişmez.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relativePath) => fs.readFileSync(path.join(ROOT, relativePath), 'utf8');

const brand = read('src/features/ai/assistant/AssistantBrand.jsx');
const assistant = read('src/features/ai/assistant/RotaAssistant.jsx');
const thread = read('src/features/ai/assistant/AssistantThread.jsx');
const assistantCss = read('src/app/styles/assistant.css');
const logo = read('src/components/shell/AppLogo.jsx');
const globals = read('src/app/globals.css');
const favicon = read('src/lib/appFavicon.js');

test('Bilgin adı çizim olarak gösterilir ama erişilebilir adı gerçek metin olarak kalır', () => {
  assert.match(brand, /<svg viewBox="0 0 40 20" fill="none" focusable="false" aria-hidden="true">/);
  assert.match(brand, /<span className="sr-only">Bilgin<\/span>/);
  assert.match(brand, /<path key=\{d\} d=\{d\} pathLength="1" style=\{\{ '--stroke-i': index \}\} \/>/);
  // Çizim sabit yollardan oluşur; dışarıdan HTML veya SVG enjekte edilmez.
  assert.doesNotMatch(brand + assistant + thread, /dangerouslySetInnerHTML/);
  assert.match(assistant, /<h2[^>]*>[\s\S]*?<AssistantMark size=\{18\} \/>[\s\S]*?<BilginWordmark \/>/);
});

test('Bilgin imi parıltı simgesidir; yedigen yalnız kenardan giren dekoratif kontur olarak kullanılır', () => {
  assert.match(brand, /<Icons\.Sparkles size=\{size\} \/>/);
  assert.doesNotMatch(brand, /Heptagon/);
  assert.match(assistant, /\{welcoming && <HeptagonContour variant="assistant" className="rota-assistant-motif" \/>\}/);
  const ui = read('src/components/ui.jsx');
  assert.match(ui, /assistant: \{ viewBox: '-150 120 150 155', aspect: 'xMaxYMin meet'/);
});

test('karşılama ekranı kapsamı sessiz bir satırla bildirir ve önerileri düğme olarak sunar', () => {
  assert.match(assistant, /className="rota-assistant-scope"/);
  assert.match(assistant, /<strong>Rota verisi<\/strong> · görüntüleme yetkiniz olan görev, proje ve ekip verileri/);
  assert.match(assistant, /<strong>Genel sohbet<\/strong> · Rota’daki verilerinize erişim yok/);
  assert.match(assistant, /<h4 className="rota-assistant-section-label" aria-hidden="true">\{rotaSelected && !dataReady \? 'Genel sohbet örnekleri' : 'Başlamak için'\}<\/h4>/);
  // Kapsam satırında yanıp sönen nokta yoktur.
  assert.doesNotMatch(assistantCss, /\.rota-assistant-scope[^{]*\{[^}]*animation/);
});

test('Bilgin canlandırmaları hareket tercihine ve uygulama içi "hareketi azalt" seçeneğine uyar', () => {
  for (const selector of ['.rota-assistant *', '.rota-assistant-launcher *']) {
    assert.ok(assistantCss.includes(`@media (prefers-reduced-motion: reduce) {\n  .rota-assistant,`), 'işletim sistemi tercihi');
    assert.ok(assistantCss.includes(`body.reduce-motion ${selector}`), `uygulama tercihi: ${selector}`);
  }
  // Hareket kapalıyken ad tam çizili durur ve üretim durumu durağan noktayla gösterilir.
  assert.match(assistantCss, /\.rota-assistant-wordmark path \{\s*stroke-dasharray: 1;\s*stroke-dashoffset: 0;/);
  assert.match(assistantCss, /body\.reduce-motion \.rota-assistant-launcher\.is-generating \.rota-assistant-launcher-dot \{ display: block; \}/);
  // assistant.css sayısal z-index kullanmaz (katman sözleşmesi).
  assert.doesNotMatch(assistantCss, /z-index:\s*-?\d/);
});

test('Bilgin yüksek karşıtlık ve zorunlu renk kipinde sistem renklerine döner', () => {
  const forced = assistantCss.slice(assistantCss.indexOf('@media (forced-colors: active) {'));
  assert.match(forced, /\.rota-assistant-mark/);
  assert.match(forced, /GrayText/);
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
  assert.match(control, /\{busy \? 'Yenileniyor…' : outcome\?\.failure \? 'Yenileme başarısız' : labelParts/);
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
  assert.doesNotMatch(narrow.slice(0, narrow.indexOf('.topbar-project-context')), /animation/);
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
