import assert from 'node:assert/strict';
import { sayfayiAc, suzgecHunisi } from './kurumsal-arayuz-davranislari.mjs';
import { olcumDefteri } from './raporlama-kontrast-denetimi.mjs';

const TERCIH = 'mergen_rota_tweaks_v1';
const siralar = (tablo) => tablo.locator('thead [data-column]').evaluateAll((l) => l.map((el) => el.dataset.column));
const kayitlar = (page) => page.locator('.tasks-table tbody tr[data-task-id]').evaluateAll((l) => l.map((el) => el.dataset.taskId));
const saklanan = (page) => page.evaluate((anahtar) => JSON.parse(localStorage.getItem(anahtar) || '{}').columnOrders ?? '', TERCIH);

/** Başlıkla gövde aynı sütun izlerini paylaşır; taşınan başlık kendi hücrelerini götürür. */
async function esitHiza(tablo, baglam) {
  const kayma = await tablo.evaluate((el) => {
    const satir = el.querySelector('tbody tr[data-task-id], tbody tr');
    return Math.max(...[...el.querySelectorAll('thead [data-column]')].map((th) => Math.abs(th.getBoundingClientRect().left - satir.cells[th.cellIndex].getBoundingClientRect().left)));
  });
  assert.ok(kayma < 1, `${baglam}: başlık ile hücreler ${kayma} px ayrık.`);
}

/** Başlığı fareyle tutup hedef sütunun sol ya da sağ yarısına götürür. */
async function tut(page, tablo, id, hedef, { yarim = 'sol', birak = true } = {}) {
  // Hedefi önce görünür alana al. Kenar kaydırması ayrı senaryoda sınanır.
  await tablo.locator('thead [data-column="' + hedef + '"]').evaluate(node => {
    const limit = node.parentElement.querySelector('[data-pinned="end"]')?.getBoundingClientRect().left;
    if (limit && node.getBoundingClientRect().right > limit - 56) node.scrollIntoView({ inline: 'center', block: 'nearest' });
  });
  const kaynak = await tablo.locator(`thead [data-column="${id}"]`).boundingBox();
  const varis = await tablo.locator(`thead [data-column="${hedef}"]`).boundingBox();
  await page.mouse.move(kaynak.x + 14, kaynak.y + kaynak.height / 2);
  await page.mouse.down();
  await page.mouse.move(kaynak.x + 24, kaynak.y + kaynak.height / 2 + 4, { steps: 3 });
  await page.mouse.move(varis.x + varis.width * (yarim === 'sol' ? 0.25 : 0.75), varis.y + varis.height / 2, { steps: 10 });
  if (birak) await page.mouse.up();
}

/** Liste: sürükleme, iptal, klavye, süzgeç kutusu ve menü aynı sırayı yazar; yenilemede korunur. */
export async function sutunTasima(page) {
  const tablo = page.locator('.tasks-table');
  await tablo.locator('tbody tr').first().waitFor();
  const acilis = await siralar(tablo);
  const satirlar = await kayitlar(page);
  const siralama = await tablo.locator('thead [aria-sort]').evaluateAll((l) => l.map((el) => el.dataset.column + el.ariaSort));

  await tut(page, tablo, 'keyword', 'status', { yarim: 'sag', birak: false });
  const cizgi = page.locator('.column-drop-line');
  await cizgi.waitFor();
  const [sinir, cizgiKutusu] = await tablo.evaluate(el =>
    [el.querySelector('thead [data-column="status"]'), document.querySelector('.column-drop-line')].map(node => {
      const { x, width } = node.getBoundingClientRect();
      return { x, width };
    }));
  assert.ok(Math.abs(cizgiKutusu.x + cizgiKutusu.width / 2 - (sinir.x + sinir.width)) <= 2, 'Bırakma çizgisi iki sütunun arasında durmalı.');
  assert.deepEqual(await siralar(tablo), acilis, 'Tablo bırakılana dek yeniden dizilmez.');
  await page.keyboard.press('Escape');
  await cizgi.waitFor({ state: 'detached' });
  await page.mouse.up();
  assert.deepEqual(await siralar(tablo), acilis, 'Escape sütunu eski yerinde bırakmalı.');

  await tut(page, tablo, 'keyword', 'status', { yarim: 'sag' });
  const beklenen = acilis.filter((id) => id !== 'keyword');
  beklenen.splice(beklenen.indexOf('status') + 1, 0, 'keyword');
  assert.deepEqual(await siralar(tablo), beklenen);
  await esitHiza(tablo, 'Liste');
  assert.deepEqual(await kayitlar(page), satirlar, 'Sütun taşımak kayıtları sıralamaz.');
  assert.deepEqual(await tablo.locator('thead [aria-sort]').evaluateAll((l) => l.map((el) => el.dataset.column + el.ariaSort)), siralama);

  const ad = tablo.locator('thead [data-column="keyword"] .col-th-btn');
  await ad.focus();
  await page.keyboard.press('Alt+ArrowLeft');
  assert.equal(await page.evaluate(() => document.activeElement.closest('[data-column]')?.dataset.column), 'keyword', 'Odak taşınan başlıkta kalmalı.');
  assert.equal((await siralar(tablo)).indexOf('keyword'), beklenen.indexOf('status'));

  await suzgecHunisi(tablo, 'Etiket').click();
  await page.locator('.col-filter-pop').getByRole('button', { name: 'Sütunu sağa taşı' }).click();
  assert.deepEqual(await siralar(tablo), beklenen);
  const kutu = await page.locator('.col-filter-pop').boundingBox();
  const gorunum = page.viewportSize();
  assert.ok(kutu.x >= 0 && kutu.x + kutu.width <= gorunum.width + 1, 'Süzgeç kutusu taşınan sütunla birlikte görünür kalmalı.');
  await page.keyboard.press('Escape');

  await page.reload();
  await sayfayiAc(page, 'veri', 'Liste');
  await tablo.locator('tbody tr').first().waitFor();
  assert.deepEqual(await siralar(tablo), beklenen, 'Sıra yenilemede korunmalı.');
  assert.match(await saklanan(page), /^liste=/u);
  await page.locator('.column-menu > summary').click();
  await page.getByRole('button', { name: 'Açılış sırasına dön', exact: true }).click();
  assert.deepEqual(await siralar(tablo), acilis);
  assert.equal(await saklanan(page), '');
}

/** Taşan tabloda kenara götürülen sütun kabı kaydırır; sabit sütunların altına düşmez. */
export async function sutunKenardaKaydirir(page) {
  const tablo = page.locator('.tasks-table');
  const kap = page.locator('.tasks-table-scroll');
  await tablo.locator('tbody tr').first().waitFor();
  assert.ok(await kap.evaluate((el) => el.scrollWidth > el.clientWidth + 40), 'Senaryo yatay taşan tablo ister.');
  const kaynak = await tablo.locator('thead [data-column="proje"]').boundingBox();
  const alan = await kap.boundingBox();
  const islem = await tablo.locator('thead [data-pinned="end"]').boundingBox();
  await page.mouse.move(kaynak.x + 14, kaynak.y + 12);
  await page.mouse.down();
  await page.mouse.move(kaynak.x + 40, kaynak.y + 14, { steps: 4 });
  await page.mouse.move(islem.x - 6, kaynak.y + 14, { steps: 8 });
  await page.waitForFunction(() => { const el = document.querySelector('.tasks-table-scroll'); return el.scrollLeft + el.clientWidth >= el.scrollWidth - 1; });
  await page.mouse.up();
  const sira = await siralar(tablo);
  assert.equal(sira.at(-1), 'proje');
  const son = await tablo.locator('thead [data-column="proje"]').boundingBox();
  assert.ok(son.x >= alan.x && son.x + son.width <= islem.x + 1, 'Bırakılan sütun görünür alanda kalmalı.');
  await esitHiza(tablo, 'Kaydırılmış liste');
}

/** Dokunmatik ekranda kısa hareket kaydırır, basılı tutunca sütun taşınır. */
export async function sutunDokunmatik(page) {
  const tablo = page.locator('.tasks-table');
  const kap = page.locator('.tasks-table-scroll');
  await tablo.locator('tbody tr').first().waitFor();
  assert.equal(page.context().browser().browserType().name(), 'chromium', 'Dokunmatik kabulü Chromium CDP kullanır.');
  const menu = page.locator('.column-menu > summary');
  await menu.tap();
  const panel = page.locator('.column-menu-pop');
  await panel.waitFor();
  await page.waitForFunction(() => {
    const box = document.querySelector('.column-menu-pop').getBoundingClientRect();
    return box.top >= 0 && box.bottom <= innerHeight;
  });
  for (const selector of ['.column-menu-grip', 'input[type="checkbox"]']) {
    const reachable = await panel.locator(selector).first().evaluate(node => {
      const box = node.getBoundingClientRect();
      return node.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
    });
    assert.ok(reachable, 'Sütun menüsündeki seçim ve taşıma alanları erişilebilir olmalı.');
  }
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'hidden' });
  const cdp = await page.context().newCDPSession(page);
  const dokun = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  const proje = await tablo.locator('thead [data-column="proje"]').boundingBox();
  const y = proje.y + proje.height / 2;
  const acilis = await siralar(tablo);
  // Parmağın sürüklenmesi tabloyu yana kaydırır.
  await dokun('touchStart', proje.x + 90, y);
  for (const adim of [20, 40, 60, 80]) await dokun('touchMove', proje.x + 90 - adim, y);
  // Parmak durduktan sonra kalkar; savrulma sonraki dokunuşa taşmaz.
  await page.waitForTimeout(250);
  await dokun('touchMove', proje.x + 10, y);
  await dokun('touchEnd');
  assert.ok(await kap.evaluate((el) => el.scrollLeft > 20), 'Kısa hareket tabloyu kaydırmalı.');
  assert.deepEqual(await siralar(tablo), acilis, 'Kaydırma sütun taşımamalı.');
  await kap.evaluate((el) => { el.scrollLeft = 0; });
  await page.waitForFunction(() => { const el = document.querySelector('.tasks-table-scroll'); return el.scrollLeft === 0; });

  await dokun('touchStart', proje.x + 14, y);
  await page.locator('.column-ghost').waitFor();
  const gorev = await tablo.locator('thead [data-column="task"]').boundingBox();
  for (const oran of [0.3, 0.6, 1]) await dokun('touchMove', proje.x + 14 + (gorev.x + gorev.width * 0.7 - proje.x - 14) * oran, y);
  await dokun('touchEnd');
  await page.locator('.column-ghost').waitFor({ state: 'detached' });
  const sira = await siralar(tablo);
  assert.ok(sira.indexOf('proje') > sira.indexOf('task'), `Basılı tutulan sütun taşınmalı: ${sira.join()}`);
}

/** Ekip tablosu ve Gantt başlığı aynı taşımayı kullanır, birbirinin sırasını bozmaz. */
export async function oteTablolardaTasima(page) {
  await sayfayiAc(page, 'kisi', 'Ekip');
  const ekip = page.locator('.team-page table').first();
  await ekip.locator('tbody tr').first().waitFor();
  const [ilk, ikinci] = await siralar(ekip);
  await ekip.locator(`thead [data-column="${ilk}"] .col-th-btn`).focus();
  await page.keyboard.press('Alt+ArrowRight');
  assert.deepEqual((await siralar(ekip)).slice(0, 2), [ikinci, ilk]);
  await esitHiza(ekip, 'Ekip');

  await sayfayiAc(page, 'gantt', 'Gantt');
  const baslik = page.locator('.gantt-table[data-movable]');
  await baslik.locator(':scope > [data-column]').nth(1).waitFor();
  const sirasi = () => baslik.locator(':scope > [data-column]').evaluateAll((l) => l.map((el) => el.dataset.column));
  const gantt = await sirasi();
  await baslik.locator(`:scope > [data-column="${gantt[1]}"] .col-th-btn`).focus();
  await page.keyboard.press('Alt+ArrowLeft');
  assert.deepEqual((await sirasi()).slice(0, 2), [gantt[1], gantt[0]]);
  assert.match(await saklanan(page), /ekip=.*;gantt=/u);
}

/** Toplu işlem çubuğunun üç yeri, taşıma denetimleri ve Ayarlar satırları boyanan renklerle ölçülür. */
export async function tabloKarsitligi(page) {
  const { olc, bitir } = olcumDefteri(page);
  const tablo = page.locator('.tasks-table');
  for (const yer of ['Altta', 'Süzgeç satırında', 'Başlık satırında']) {
    await sayfayiAc(page, 'ayarlar', 'Ayarlar');
    await page.locator('#ayar-sekme-duzen').click();
    await page.locator('.settings').getByRole('button', { name: yer, exact: true }).click();
    if (yer === 'Altta') await olc('Ayarlar · Düzen', { kapsam: '.settings', kayan: '.content', enAz: 12 });
    await sayfayiAc(page, 'veri', 'Liste');
    const kutular = tablo.locator('tbody .tasks-select-box');
    for (const sira of [0, 1]) await kutular.nth(sira).check();
    await olc(`Toplu işlem · ${yer}`, { kapsam: '.tasks-page', enAz: 20 });
    await tablo.locator('tbody tr').first().hover();
    await olc(`Seçili satır · ${yer}`, { kapsam: '.tasks-page', enAz: 20 });
    await page.getByRole('button', { name: 'Seçimi temizle', exact: true }).click();
  }
  await tut(page, tablo, 'status', 'keyword', { birak: false });
  await olc('Sürüklenen sütun', { kapsam: 'body' });
  await page.mouse.up();
  await suzgecHunisi(tablo, 'Durum').click();
  await olc('Süzgeç kutusunda taşıma', { kapsam: '.col-filter-pop', enAz: 5 });
  await page.keyboard.press('Escape');
  await page.locator('.column-menu > summary').click();
  await page.locator('.column-menu-pop li').nth(2).hover();
  await olc('Sütunlar menüsü', { kapsam: '.column-menu-pop', enAz: 12 });
  bitir();
}
