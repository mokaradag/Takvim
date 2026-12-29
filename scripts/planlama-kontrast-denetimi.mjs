import assert from 'node:assert/strict';
import { projeSec } from './kurumsal-arayuz-davranislari.mjs';

/**
 * Ekranda gerçekten boyanan renklerle karşıtlık ölçümü.
 *
 * Her metnin ortasındaki katmanlar alttan üste bir tuvale boyanır; yarı saydam
 * zemin, `color-mix` ve üst üste binen çubuklar böylece çözülmüş rengiyle
 * ölçülür. Metin 4,5:1, büyük metin ve simge 3:1, giriş kenarı 3:1 ister.
 * Etkin olmayan denetimler ve üzerine gelinmeden görünmeyenler ölçütün dışındadır.
 */
export async function kontrastEksikleri(page, kapsam = 'body') {
  return page.evaluate((secici) => {
    const isaretci = document.createElement('style');
    isaretci.textContent = '* { pointer-events: auto !important; }';
    document.head.append(isaretci);
    const tuval = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true });
    const dogrusal = (kanal) => { const s = kanal / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
    const parlaklik = ([r, g, b]) => 0.2126 * dogrusal(r) + 0.7152 * dogrusal(g) + 0.0722 * dogrusal(b);
    const opaklik = (oge) => { let sonuc = 1; for (let e = oge; e; e = e.parentElement) sonuc *= Number(getComputedStyle(e).opacity); return sonuc; };
    const boya = (renk, alfa) => { tuval.globalAlpha = alfa; tuval.fillStyle = renk; tuval.fillRect(0, 0, 1, 1); };
    const piksel = () => [...tuval.getImageData(0, 0, 1, 1).data];
    const saydam = (renk) => { tuval.clearRect(0, 0, 1, 1); boya(renk, 1); return piksel()[3] === 0; };
    /** Noktadaki zemin ve üzerine boyanan rengin karşıtlığı; örtülü ya da ölçülemeyen nokta null döner. */
    const oran = (oge, renk, x, y, isaret = false, alfa = 1, dolgu = null) => {
      const yigin = document.elementsFromPoint(x, y);
      const yer = yigin.findIndex((e) => e === oge || oge.contains(e));
      if (yer < 0) return null;
      if (!opaklik(oge)) return null;
      // SVG biçimi zeminini `fill` ile boyar; ölçülen simgenin kendi parçaları zemin sayılmaz.
      const katman = (e) => {
        const stil = getComputedStyle(e);
        if (!e.ownerSVGElement) return { renk: stil.backgroundColor, alfa: opaklik(e) };
        const boyar = e.matches('rect, path, circle, ellipse, polygon') && !oge.contains(e) && !/^(?:none|url)/u.test(stil.fill);
        return { renk: boyar ? stil.fill : 'transparent', alfa: opaklik(e) * Number(stil.fillOpacity) };
      };
      const ustte = yigin.slice(0, yer).filter((e) => !e.contains(oge)).map(katman).filter((k) => !saydam(k.renk));
      if (ustte.length) return null;
      const alt = yigin.slice(isaret ? yigin.indexOf(oge) + 1 : yer).map(katman).reverse();
      const zemin = () => { tuval.clearRect(0, 0, 1, 1); boya('white', 1); alt.forEach((k) => boya(k.renk, k.alfa)); };
      zemin();
      if (dolgu) boya(dolgu, opaklik(oge));
      const arka = parlaklik(piksel());
      boya(renk, opaklik(oge) * alfa);
      const on = parlaklik(piksel());
      return (Math.max(on, arka) + 0.05) / (Math.min(on, arka) + 0.05);
    };
    const eksik = new Map();
    let olculen = 0;
    const kaydet = (tur, oge, metin, deger, sinir) => {
      if (deger == null) return;
      olculen += 1;
      if (deger >= sinir - 0.005) return;
      const yol = [oge.ownerSVGElement?.parentElement, oge.parentElement, oge].filter(Boolean).map((e) => e.localName + [...e.classList].slice(0, 3).map((c) => `.${c}`).join('')).join(' > ');
      const anahtar = `${tur}|${yol}|${deger.toFixed(2)}`;
      if (!eksik.has(anahtar)) eksik.set(anahtar, { tur, yol, metin: metin.trim().slice(0, 40), oran: Number(deger.toFixed(2)), sinir });
    };
    const kapali = (oge) => Boolean(oge.closest(':disabled, [aria-disabled="true"], [inert], .sr-only'));
    const icinde = (r) => r.width > 1 && r.height > 1 && r.left >= 0 && r.top >= 0 && r.left < innerWidth && r.top + r.height / 2 < innerHeight;
    const kok = document.querySelector(secici);
    try {
      const gezgin = document.createTreeWalker(kok, NodeFilter.SHOW_TEXT);
      for (let dugum = gezgin.nextNode(); dugum; dugum = gezgin.nextNode()) {
        const oge = dugum.parentElement;
        if (!dugum.data.trim() || !oge || kapali(oge) || ['STYLE', 'SCRIPT', 'OPTION'].includes(oge.tagName)) continue;
        const aralik = document.createRange();
        aralik.selectNodeContents(dugum);
        const r = [...aralik.getClientRects()].find(icinde);
        if (!r) continue;
        const stil = getComputedStyle(oge);
        if (stil.visibility !== 'visible') continue;
        const punto = parseFloat(stil.fontSize);
        const buyuk = punto >= 24 || (punto >= 18.66 && Number(stil.fontWeight) >= 700);
        const renk = oge instanceof SVGElement ? stil.fill : stil.color;
        kaydet('metin', oge, dugum.data, oran(oge, renk, r.left + Math.min(r.width / 2, 12), r.top + r.height / 2), buyuk ? 3 : 4.5);
      }
      for (const alan of kok.querySelectorAll('input:not([type=range]):not([type=checkbox]):not([type=radio]), select, textarea')) {
        const r = alan.getBoundingClientRect();
        if (kapali(alan) || !icinde(r) || getComputedStyle(alan).visibility !== 'visible') continue;
        const bos = alan.tagName !== 'SELECT' && !alan.value;
        if (!bos || alan.placeholder) kaydet('alan metni', alan, alan.value || alan.placeholder || '', oran(alan, bos ? getComputedStyle(alan, '::placeholder').color : getComputedStyle(alan).color, r.left + 14, r.top + r.height / 2), 4.5);
        const cerceve = [alan, alan.parentElement].find((e) => parseFloat(getComputedStyle(e).borderTopWidth) > 0);
        if (cerceve) {
          const c = cerceve.getBoundingClientRect();
          kaydet('alan kenarı', cerceve, 'kenar', oran(cerceve.parentElement, getComputedStyle(cerceve).borderTopColor, c.left + c.width / 2, c.top - 1), 3);
        }
      }
      for (const simge of kok.querySelectorAll('svg')) {
        const r = simge.getBoundingClientRect();
        if (kapali(simge) || !icinde(r) || r.width > 40 || getComputedStyle(simge).visibility !== 'visible') continue;
        for (const parca of simge.querySelectorAll('path, circle, rect, line, polyline, polygon, ellipse')) {
          const stil = getComputedStyle(parca);
          if (stil.visibility !== 'visible' || !opaklik(parca)) continue;
          const kutu = parca.getBoundingClientRect();
          if (!kutu.width && !kutu.height) continue;
          for (const tip of ['stroke', 'fill']) {
            if (tip === 'fill' && parca.localName === 'line') continue;
            const renk = stil[tip];
            const alfa = Number(stil[`${tip}Opacity`]) * opaklik(parca) / opaklik(simge);
            if (!alfa || renk === 'none' || renk.startsWith('url') || saydam(renk)) continue;
            const deger = oran(simge, renk, kutu.left + kutu.width / 2, kutu.top + kutu.height / 2, false, alfa,
              parca.matches('.is-cut') && parca.previousElementSibling?.matches('.is-solid') ? getComputedStyle(parca.previousElementSibling).fill : null);
            const sahip = simge.closest('button, a, td, li, div');
            kaydet('simge', parca, sahip?.getAttribute('aria-label') || sahip?.textContent || '', deger, 3);
          }
        }
      }
      for (const oge of kok.querySelectorAll('.gantt-bar, .gantt-baseline, .gantt-due, .gantt-point, .plan-summary, .cal-item.is-plan > i')) {
        const r = oge.getBoundingClientRect();
        const stil = getComputedStyle(oge);
        if (!r.width || !r.height || stil.visibility !== 'visible' || !opaklik(oge)) continue;
        const renk = parseFloat(stil.borderLeftWidth) && !saydam(stil.borderLeftColor) ? stil.borderLeftColor : stil.backgroundColor;
        if (saydam(renk)) continue;
        kaydet('işaret', oge, oge.className, oran(oge, renk, r.left + r.width / 2, r.top + r.height / 2, true), 3);
      }
      // İlerleme dolgusu, durduğu çubuğun zemininden ayrışmalıdır; payı ancak böyle okunur.
      for (const dolgu of kok.querySelectorAll('.gantt-bar > i, .plan-summary > i')) {
        const r = dolgu.getBoundingClientRect();
        const stil = getComputedStyle(dolgu);
        if (!r.width || !r.height || stil.visibility !== 'visible' || !opaklik(dolgu)) continue;
        kaydet('ilerleme', dolgu, dolgu.parentElement.className, oran(dolgu, stil.backgroundColor, r.left + r.width / 2, r.top + r.height / 2, true), 3);
      }
    } finally {
      isaretci.remove();
    }
    return { olculen, eksikler: [...eksik.values()].sort((a, b) => a.oran - b.oran) };
  }, kapsam);
}

const dugme = (page, ad) => page.locator('.content').getByRole('button', { name: ad, exact: true }).first();
const duzen = (page, ad) => page.locator('.plan-view-switch').getByRole('button', { name: ad, exact: true });

async function ipucu(page, hedef) {
  await hedef.hover();
  await page.locator('.rich-tip').first().waitFor();
}

/** Her planlama sayfasının düzenleri ve üstünde açılan yüzeyleri: [durum adı, açan işlem]. */
const DURUMLAR = {
  gantt: [
    ...['Çizelge', 'Cetvel', 'Odak'].map((ad) => [ad, (page) => duzen(page, ad).click()]),
    ['görünüm paneli', async (page) => { await duzen(page, 'Çizelge').click(); await dugme(page, 'Görünüm').click(); }],
    ['seçili görev', async (page) => { await page.keyboard.press('Escape'); await page.locator('.gantt-row[aria-selected] .gantt-name').nth(1).click(); }],
    ['ipucu', (page) => ipucu(page, page.locator('.gantt-bar').first())],
    ['sütun süzgeci', (page) => page.locator('.gantt-head .col-th-filter').first().click()]
  ],
  yapi: [
    ['ağaç', async (page) => { await projeSec(page); await page.locator('.wbs-row[data-row]').first().waitFor(); }],
    ...['Cetvel', 'Odak', 'Çizelge'].map((ad) => [ad, (page) => duzen(page, ad).click()]),
    ['seçili dal', (page) => page.locator('.wbs-row[data-row] .wbs-title').nth(1).click()],
    ['dal menüsü', (page) => page.locator('.wbs-row[data-row] .plan-more').nth(1).click()]
  ],
  kanban: [
    ...['Pano', 'Renkli', 'Akış'].map((ad) => [ad, (page) => duzen(page, ad).click()]),
    ['görünüm paneli', (page) => dugme(page, 'Görünüm').click()],
    ['ipucu', async (page) => { await page.keyboard.press('Escape'); await ipucu(page, page.locator('.k-card').first()); }],
    ['kart menüsü', (page) => page.locator('.k-card').first().click({ button: 'right' })]
  ],
  takvim: [
    ...['Termin', 'Renkli', 'Plan'].map((ad) => [ad, (page) => duzen(page, ad).click()]),
    ['ipucu', (page) => ipucu(page, page.locator('.cal-item').first())],
    ['gün penceresi', (page) => page.locator('.cal-cell.has-tasks .dnum').first().click()],
    ['tarihe git', async (page) => { await page.keyboard.press('Escape'); await dugme(page, 'Tarihe git').click(); }]
  ],
  wbs: [
    ...['Cetvel', 'Odak', 'Çizelge'].map((ad) => [ad, (page) => duzen(page, ad).click()]),
    ['özet', async (page) => { await page.locator('.project-name').first().click(); await page.locator('.project-overview').waitFor(); }],
    ['ekip', (page) => page.locator('#project-tab-ekip').click()],
    ['tanım', (page) => page.locator('#project-tab-tanim').click()]
  ]
};

/** Sürekli dönmeyen bütün geçişler biter; yarı saydam ya da yolda olan öğe ölçülmez. */
const hareketBitsin = (page) => page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))));

/** Senaryonun açtığı son sayfanın bütün durumlarını gezer ve ölçer. */
export async function planlamaKarsitligi(page, { senaryo }) {
  const eksikler = [];
  for (const [ad, ac] of DURUMLAR[senaryo.sayfalar.at(-1)]) {
    await ac(page);
    await hareketBitsin(page);
    const hedef = {
      'görünüm paneli': '.gantt-menu', 'seçili görev': '.gantt-row.is-selected .gantt-name',
      ipucu: '.rich-tip', 'sütun süzgeci': '.col-filter-pop', 'ağaç': '.wbs-row',
      'seçili dal': '.wbs-row.is-active .wbs-title', 'dal menüsü': '.action-menu', 'kart menüsü': '.action-menu',
      'gün penceresi': '.cal-day-pop', 'tarihe git': '.calendar-jump-popover',
      özet: '.project-overview', ekip: '.project-team', tanım: '.project-definition'
    }[ad] || '.plan-view-switch button[aria-pressed="true"]';
    const alan = page.locator(hedef).first();
    await alan.waitFor({ state: 'visible', timeout: 4000 });
    if (hedef.startsWith('.plan-view-switch')) assert.equal((await alan.innerText()).trim(), ad);
    assert.ok(await alan.evaluate((oge) => {
      const r = oge.getBoundingClientRect();
      const x = (Math.max(0, r.left) + Math.min(innerWidth, r.right)) / 2;
      const y = (Math.max(0, r.top) + Math.min(innerHeight, r.bottom)) / 2;
      const once = oge.style.pointerEvents;
      oge.style.pointerEvents = 'auto';
      try { return oge.contains(document.elementFromPoint(x, y)); }
      finally { oge.style.pointerEvents = once; }
    }), `${ad}: hedef örtülü veya ekran dışında.`);
    const sonuc = await kontrastEksikleri(page);
    assert.ok(sonuc.olculen > 40, `${ad}: ölçüm ekranı görmeli (${sonuc.olculen} öğe).`);
    eksikler.push(...sonuc.eksikler.map((e) => `${ad}: ${e.tur} ${e.oran} < ${e.sinir}, ${e.yol} “${e.metin}”`));
  }
  assert.deepEqual(eksikler, [], 'Planlama ekranlarında karşıtlık eksiği olmamalı.');
  // Olumsuz denetim: ölçüm, zemine yaklaşan bir metni yakalamalıdır.
  const soluk = await page.addStyleTag({ content: '.nav-item { color: color-mix(in srgb, currentColor 20%, transparent) !important; }' });
  try {
    assert.ok((await kontrastEksikleri(page, '.sidebar')).eksikler.length > 0, 'Soluk metin ölçümde yakalanmalı.');
  } finally {
    await soluk.evaluate((el) => el.remove());
  }
  if (senaryo.sayfalar.at(-1) !== 'gantt') return;
  await duzen(page, 'Çizelge').click();
  // Düzen değişimi bitmeden ölçülürse denetlenecek çubuk henüz çizilmemiş olur.
  const dolgu = page.locator('.gantt-scroll .gantt-bar > i').first();
  await dolgu.waitFor();
  await hareketBitsin(page);
  // Tarih aralığına göre bütün dolgular yatay görünümün dışında kalabilir.
  await dolgu.evaluate((oge) => oge.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }));
  assert.deepEqual((await kontrastEksikleri(page, '.gantt-scroll')).eksikler.filter((e) => e.tur === 'ilerleme'), []);
  // Dolgu çubuğun rengine boyanınca ilerleme okunmaz; ölçüm bunu da yakalamalıdır.
  const gorunmez = await page.addStyleTag({ content: '.gantt-bar { background: #444 !important; } .gantt-bar > i { background: #444 !important; }' });
  try {
    assert.ok((await kontrastEksikleri(page, '.gantt-scroll')).eksikler.some((e) => e.tur === 'ilerleme'), 'Görünmeyen ilerleme dolgusu ölçümde yakalanmalı.');
  } finally {
    await gorunmez.evaluate((el) => el.remove());
  }
}
