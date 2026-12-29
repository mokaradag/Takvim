import assert from 'node:assert/strict';
import { sayfayiAc } from './kurumsal-arayuz-davranislari.mjs';

const SAYFALAR = [
  ['ozet', 'Ana sayfa'], ['veri', 'Liste'], ['gantt', 'Gantt'], ['kanban', 'Kanban'], ['takvim', 'Takvim'], ['yapi', 'Yapı'],
  ['talepler', 'Talepler'], ['rapor', 'Raporlar'], ['kisi', 'Ekip'], ['wbs', 'Projeler'],
  ['yardim', 'Kullanım Rehberi'], ['ayarlar', 'Ayarlar'], ['sistem', 'Sistem Yönetimi']
];
/** Bu yükseklikten kısa pencerede çalışma alanı da kayar: iç yüzeyin en az birkaç satırı görünür kalmalıdır. */
const TEK_KAYDIRMA_YUKSEKLIGI = 700;

/**
 * Sayfadaki dikey kaydırma sahipleri. `kok`, belgenin kendisinin kaydığı pikseldir. `kacak`, kaydıran bir yüzeyin
 * içinde duran ama konumunu yüzeyin dışından alan mutlak öğelerdir: yüzey onları kırpmaz, sayfayı uzatırlar.
 */
function olc(page) {
  return page.evaluate(() => {
    const ad = (el) => `${el.localName}.${[...el.classList].slice(0, 3).join('.')}`;
    const kaydirir = (el) => /auto|scroll/.test(getComputedStyle(el).overflowY);
    const kapsayan = (el) => {
      let ust = el.parentElement;
      while (ust && getComputedStyle(ust).position === 'static') ust = ust.parentElement;
      return ust;
    };
    const kacak = new Set();
    for (const el of document.querySelectorAll('.app *')) {
      if (getComputedStyle(el).position !== 'absolute' || !el.getClientRects().length) continue;
      const blok = kapsayan(el);
      for (let ust = el.parentElement; ust && ust !== blok; ust = ust.parentElement) {
        if (kaydirir(ust)) { kacak.add(`${ad(ust)} içinden ${ad(el)}`); break; }
      }
    }
    const kayan = [...document.querySelectorAll('.content, .content *')].filter((el) => el.localName !== 'textarea'
      && kaydirir(el) && el.clientHeight > 40 && el.scrollHeight > el.clientHeight + 1);
    const kok = document.scrollingElement;
    return {
      kok: kok.scrollHeight - kok.clientHeight,
      kacak: [...kacak],
      icIce: kayan.flatMap((ic) => kayan.filter((dis) => dis !== ic && dis.contains(ic)).map((dis) => `${ad(dis)} içinde ${ad(ic)}`))
    };
  });
}

async function tekKaydirma(page, ad) {
  const { kok, kacak, icIce } = await olc(page);
  assert.ok(kok <= 1, `${ad}: belgenin kendisi ${kok} px kayıyor.`);
  assert.deepEqual(kacak, [], `${ad}: mutlak öğe kaydırma yüzeyinden kaçmamalı.`);
  if (page.viewportSize().height >= TEK_KAYDIRMA_YUKSEKLIGI) assert.deepEqual(icIce, [], `${ad}: iç içe iki dikey kaydırma olmamalı.`);
}

/** Bütün sayfalar, sayfa içi sekmeler ve proje sayfası: her birinde tek dikey kaydırma sahibi vardır. */
export async function kaydirmaSahipleri(page) {
  for (const [id, etiket] of SAYFALAR) {
    await sayfayiAc(page, id, etiket);
    await page.mouse.move(page.viewportSize().width / 2, 20);
    await tekKaydirma(page, etiket);
    if (id === 'wbs') {
      const proje = page.locator('.project-table .project-name, .project-focus > ul button').first();
      await proje.click();
      if (await page.locator('.project-focus').count()) await tekKaydirma(page, 'Projeler › Odak');
      else await page.locator('.project-page').waitFor();
    }
    const sekmeler = page.locator('.content [role="tab"]:visible');
    for (let sira = 0; sira < await sekmeler.count(); sira += 1) {
      const sekme = sekmeler.nth(sira);
      const ad = (await sekme.innerText()).trim();
      await sekme.click();
      assert.equal(await sekme.getAttribute('aria-selected'), 'true');
      await tekKaydirma(page, `${etiket} › ${ad}`);
    }
  }
}

/** Ayarlar: bölüm adları yerinde kalır, yalnız bölüm kayar; yeni bölüm başından açılır ve etkin ad görünürdür. */
export async function ayarlarSutunu(page) {
  const govde = page.locator('.settings-body');
  const konum = () => page.locator('.settings-tabs').evaluate((el) => { const { x, y } = el.getBoundingClientRect(); return [Math.round(x), Math.round(y)]; });
  const sekme = (ad) => page.getByRole('tab', { name: ad, exact: true });
  await sekme('Düzen').click();
  const ilk = await konum();
  await govde.hover();
  const mesafe = await govde.evaluate(el => el.scrollHeight - el.clientHeight);
  assert.ok(mesafe > 0, 'Düzen bölümü kaydırılabilir olmalı.');
  await page.mouse.wheel(0, mesafe + 1);
  await page.waitForFunction(() => { const el = document.querySelector('.settings-body'); return el.scrollTop > 0 && el.scrollTop + el.clientHeight >= el.scrollHeight - 1; });
  assert.deepEqual(await konum(), ilk, 'Bölüm adları kaydırmayla yerinden oynamamalı.');
  assert.equal(await page.locator('.content').evaluate((el) => el.scrollTop), 0, 'Sayfanın kendisi kaymamalı.');
  await sekme('Görünüm').click();
  assert.equal(await govde.evaluate((el) => el.scrollTop), 0, 'Yeni bölüm başından açılmalı.');
  await sekme('Görünüm').press('End');
  await page.waitForFunction(() => {
    const secili = document.querySelector('.settings-tabs [aria-selected="true"]').getBoundingClientRect();
    const serit = document.querySelector('.settings-tabs').getBoundingClientRect();
    return document.activeElement.getAttribute('aria-selected') === 'true' && secili.left >= serit.left - 1 && secili.right <= serit.right + 1;
  });
  await tekKaydirma(page, 'Ayarlar › Veri kaynağı');
}
