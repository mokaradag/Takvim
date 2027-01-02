import assert from 'node:assert/strict';
import path from 'node:path';
import { calismaAlaniTasmasi, hesapMenusu, raporStudyosuTamAkis, sayfayiAc } from './kurumsal-arayuz-davranislari.mjs';
import { olcumDefteri } from './raporlama-kontrast-denetimi.mjs';

/*
 * Bütün sayfaların paylaştığı yüzeyler: yardım menüsü, Kullanım Rehberi, yandaki yazı, rehberli tur, tam ekranın üç
 * görünümü, hesap menüsü, bildirimler ve arama penceresi.
 */

async function rehberDuzeni(page, ad) {
  await sayfayiAc(page, 'ayarlar', 'Ayarlar');
  await page.locator('#ayar-sekme-duzen').click();
  await page.getByRole('group', { name: 'Kullanım Rehberi' }).getByRole('button', { name: ad, exact: true }).click();
}

async function yardimMenusunuAc(page) {
  await page.getByRole('button', { name: 'Bu sayfayı öğren' }).click();
  const menu = page.locator('.help-menu');
  await menu.waitFor();
  return menu;
}

const yazisiniAc = async (page) => (await yardimMenusunuAc(page)).getByRole('button', { name: /yazısı$/u }).click();

/** Turun açılışı sayfadaki denetimleri bekler; düğme o zaman etkindir. */
async function turuAc(page) {
  await (await yardimMenusunuAc(page)).getByRole('button', { name: /^Turu /u }).first().click();
  const basla = page.locator('.tour-opening .btn.primary:not([aria-busy="true"])');
  await basla.waitFor();
  return basla;
}

/** Adımın bölgesi yerine oturana dek bekler: çerçeve art arda üç ölçümde aynı yerdedir ve süren hareket yoktur. */
const adimYerlesti = (page) => page.evaluate(() => new Promise((resolve, reject) => {
  let onceki = null;
  let ayni = 0;
  let deneme = 0;
  const bak = () => {
    const tur = document.querySelector('.tour');
    const r = tur?.querySelector('.tour-frame')?.getBoundingClientRect();
    const simdi = r && [r.left, r.top, r.width, r.height].join();
    const sakin = simdi && !tur.getAnimations({ subtree: true }).some((hareket) => hareket.playState === 'running');
    ayni = sakin && simdi === onceki ? ayni + 1 : 0;
    onceki = simdi;
    if (ayni >= 2) { resolve(); return; }
    if ((deneme += 1) > 80) { reject(new Error(`Adımın sahnesi yerleşmedi: ${tur?.textContent.slice(0, 80)}`)); return; }
    setTimeout(bak, 100);
  };
  bak();
}));

/** Yatay taşma, ekran dışına çıkan panel ve üst üste binen üst çubuk öğesi olmamalı. */
async function yerlesimSaglam(page, ad, seciciler) {
  assert.equal(await calismaAlaniTasmasi(page), 0, `${ad}: çalışma alanı yatay kaymamalı.`);
  const sorunlar = await page.evaluate((liste) => {
    const sorun = [];
    const kok = document.scrollingElement;
    if (kok.scrollWidth > kok.clientWidth + 1) sorun.push(`sayfa yatay taşıyor: ${kok.scrollWidth - kok.clientWidth}`);
    for (const secici of liste) for (const oge of document.querySelectorAll(secici)) {
      const r = oge.getBoundingClientRect();
      if (!r.width) continue;
      if (oge.scrollWidth > oge.clientWidth + 1) sorun.push(`${secici} yatay taşıyor: ${oge.scrollWidth - oge.clientWidth}`);
      if (r.left < -1 || r.right > innerWidth + 1 || r.top < -1 || r.bottom > innerHeight + 1) sorun.push(`${secici} ekran dışında: ${[r.left, r.top, r.right, r.bottom].map(Math.round)}`);
    }
    return sorun;
  }, seciciler);
  assert.deepEqual(sorunlar, [], `${ad}: yerleşim bozulmamalı.`);
}

/** Ortak yüzeyler boyanan renklerle ölçülür. */
export async function kabukKarsitligi(page) {
  const { olc, bitir } = olcumDefteri(page);
  await olc('Ana sayfa', { kapsam: '.app' });
  const menu = await yardimMenusunuAc(page);
  await olc('Yardım menüsü', { kapsam: '.help-menu', enAz: 8 });
  await menu.getByRole('button', { name: 'Bütün turlar' }).click();
  await page.locator('.learning-article').waitFor();
  await olc('Kullanım Rehberi', { kapsam: '.learning', kayan: '.learning-article' });
  await olc('Rehberin dizini', { kapsam: '.learning', kayan: '.learning-index' });
  await page.locator('.learning-topic summary').first().click();
  await olc('Açılan soru', { kapsam: '.learning', kayan: '.learning-article' });
  const arama = page.getByRole('searchbox', { name: 'Rehberde ara' });
  await arama.fill('görev');
  await olc('Rehber araması', { kapsam: '.learning', kayan: '.learning-index' });
  await arama.fill('zzzz');
  await olc('Bulunamayan konu', { kapsam: '.learning', enAz: 5 });
  await page.locator('.learning-preview select').selectOption({ label: 'Müdür' });
  await page.locator('.learning-steps li').first().waitFor();
  await olc('İçerik önizlemesi', { kapsam: '.learning', kayan: '.learning-article' });

  await sayfayiAc(page, 'veri', 'Liste');
  const basla = await turuAc(page);
  await olc('Turun açılışı', { kapsam: '.tour', enAz: 5 });
  await basla.click();
  for (let adim = 1; adim <= 7; adim += 1) {
    await adimYerlesti(page);
    await olc(`Tur adımı ${adim}`, { kapsam: '.tour', enAz: 8 });
    if (adim < 7) await page.locator('.tour-band .btn.primary').click();
  }
  await page.locator('.tour').getByRole('button', { name: 'Küçült ve dene' }).click();
  await olc('Küçülmüş tur', { kapsam: '.tour', enAz: 3 });
  await page.getByRole('button', { name: 'Turu kapat' }).click();

  await rehberDuzeni(page, 'Sayfanın yanında');
  await sayfayiAc(page, 'ozet', 'Ana sayfa');
  await yazisiniAc(page);
  await page.locator('.guide-panel').waitFor();
  await olc('Yandaki rehber', { kapsam: '.guide-panel', kayan: '.guide-panel .guide-article', enAz: 10 });
  await page.locator('.guide-panel').getByRole('searchbox').fill('görev');
  await olc('Yandaki rehberde arama', { kapsam: '.guide-panel', enAz: 5 });
  await page.getByRole('button', { name: 'Rehberi kapat' }).click();

  await hesapMenusu(page, 'Tam ekran');
  await olc('Hesap menüsü', { kapsam: '[role="menu"]', enAz: 5 });
  await page.keyboard.press('Escape');
  await page.locator('.schedule-request-toggle').click();
  await page.getByRole('dialog', { name: 'Bildirimler' }).waitFor();
  await olc('Bildirimler', { kapsam: '[role="dialog"]', enAz: 5 });
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+k');
  await page.locator('.cmd-panel').waitFor();
  await olc('Arama penceresi', { kapsam: '.cmd-panel', kayan: '.cmd-results', enAz: 10 });
  await page.keyboard.type('proje');
  await olc('Arama sonuçları', { kapsam: '.cmd-panel', kayan: '.cmd-results', enAz: 5 });
  await page.keyboard.press('Escape');

  await (await hesapMenusu(page, 'Tam ekran')).click();
  await page.locator('.app.is-focus-view .screen-exit').waitFor();
  await olc('Odak görünümü', { kapsam: '.app' });
  bitir();
}

/** Tam ekran: seçilen görünüm açılır, çıkış düğmesi görünür ve odaklanır; çıkınca odak hesap menüsüne döner. */
export async function tamEkranDavranisi(page) {
  const tamMi = () => page.evaluate(() => Boolean(document.fullscreenElement));
  const cikis = page.locator('.screen-exit');
  for (const [ad, tarayici, odak] of [['Tarayıcı tam ekranı', true, false], ['Odak görünümü', false, true], ['İkisi birlikte', true, true]]) {
    await sayfayiAc(page, 'ayarlar', 'Ayarlar');
    await page.locator('#ayar-sekme-duzen').click();
    const secenek = page.getByRole('group', { name: 'Tam ekran' }).getByRole('button', { name: ad, exact: true });
    await secenek.click();
    assert.equal(await secenek.getAttribute('aria-pressed'), 'true');
    for (const kapat of [() => cikis.click(), ...(tarayici ? [] : [() => page.keyboard.press('Escape')])]) {
      await (await hesapMenusu(page, 'Tam ekran')).click();
      await cikis.waitFor();
      await page.waitForFunction((beklenen) => Boolean(document.fullscreenElement) === beklenen, tarayici);
      assert.equal(await page.locator('.app.is-focus-view').count(), odak ? 1 : 0, ad);
      await yerlesimSaglam(page, ad, ['.screen-exit', '.topbar']);
      assert.ok(await cikis.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
      }), `${ad}: çıkış düğmesinin üstü örtülmemeli.`);
      await kapat();
      await cikis.waitFor({ state: 'detached' });
      assert.equal(await tamMi(), false, `${ad}: çıkınca tarayıcı tam ekranı kapanmalı.`);
      assert.equal(await page.locator('.app.is-focus-view').count(), 0);
    }
  }
}

const odakKayboldu = (page) => page.waitForFunction(() => document.activeElement !== document.body, null, { timeout: 2000 }).then(() => false, () => true);

/** Yardım menüsü ve yazı her genişlikte sığar; yanda yer yoksa yazı Kullanım Rehberi'nde açılır. */
export async function rehberYerlesimi(page) {
  await yardimMenusunuAc(page);
  await yerlesimSaglam(page, 'Yardım menüsü', ['.help-menu']);
  await page.locator('.help-menu').getByRole('button', { name: /yazısı$/u }).click();
  await page.locator(':is(.guide-article, .learning-article)').first().waitFor();
  const yanda = await page.locator('.guide-panel').count();
  await yerlesimSaglam(page, 'Rehber', yanda ? ['.guide-panel', '.guide-panel > header', '.guide-panel > footer'] : ['.learning', '.learning-article']);
  assert.equal(await odakKayboldu(page), false, 'Rehber açılınca odak kaybolmamalı.');
  // Dar ekranda dizin ve yazı sırayla görünür.
  const geri = page.locator('.learning-back');
  const dar = !yanda && await geri.isVisible();
  if (dar) await geri.click();
  await page.getByRole('searchbox', { name: 'Rehberde ara' }).fill('termin');
  await yerlesimSaglam(page, 'Rehber araması', [yanda ? '.guide-panel' : '.learning-index']);
  await page.locator('.is-part').first().click();
  await page.waitForFunction((aranan) => document.activeElement?.matches(aranan), yanda ? 'h3' : 'summary');
  assert.ok(await page.evaluate(() => {
    const r = document.activeElement.getBoundingClientRect();
    return r.top >= 0 && r.bottom <= innerHeight;
  }), 'Seçilen bölüm görünür yerde olmalı.');
  if (yanda) {
    await page.keyboard.press('Escape');
    await page.locator('.guide-panel').waitFor({ state: 'detached' });
    assert.equal(await odakKayboldu(page), false, 'Rehber kapanınca odak kaybolmamalı.');
  }
}

/** Sahnenin ölçüsü: bant ve adlar ekranda durur, adlar banda binmez, yazı kesilmez, odak turdadır. */
const sahneSorunlari = (page) => page.evaluate(() => {
  const sorun = [];
  const kutu = (oge) => oge.getBoundingClientRect();
  const tur = document.querySelector('.tour');
  const bant = kutu(tur.querySelector('.tour-band'));
  const icinde = (r) => r.left >= -1 && r.right <= innerWidth + 1 && r.top >= -1 && r.bottom <= innerHeight + 1;
  if (!icinde(bant)) sorun.push('bant ekran dışında');
  for (const oge of tur.querySelectorAll('.tour-text, .tour-band footer, .tour-corner')) if (!icinde(kutu(oge))) sorun.push(`${oge.className || oge.localName} ekran dışında`);
  const kose = kutu(tur.querySelector('.tour-corner'));
  for (const oge of tur.querySelectorAll('.tour-chapters, .tour-text h2')) {
    const r = kutu(oge);
    if (r.right > kose.left + 1 && r.top < kose.bottom - 1 && r.bottom > kose.top + 1) sorun.push(`${oge.className || oge.localName} köşedeki düğmelerin altında`);
  }
  const adlar = [...tur.querySelectorAll('.tour-callout span')].map((oge) => [oge.textContent, kutu(oge)]);
  for (const [ad, r] of adlar) if (!icinde(r) || r.bottom > bant.top + 1) sorun.push(`“${ad}” yerinde değil`);
  for (const [sira, [ad, a]] of adlar.entries()) for (const [oteki, b] of adlar.slice(sira + 1)) {
    if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) sorun.push(`“${ad}” ile “${oteki}” üst üste`);
  }
  if (!tur.contains(document.activeElement)) sorun.push('odak turun dışında');
  if (tur.querySelector('.tour-missing')) sorun.push('anlatılan bölüm sayfada yok');
  return sorun;
});

/** Açılıştan bitişe bütün adımlar yalnız klavyeyle gezilir; her adımda sahne ölçülür. */
async function turuIzle(page, adimda = async () => {}) {
  await page.keyboard.press('Enter');
  const baslik = page.locator('.tour-text h2');
  for (let bitti = false; !bitti;) {
    await adimYerlesti(page);
    const ad = await baslik.textContent();
    assert.deepEqual(await sahneSorunlari(page), [], `${ad}: sahne bozulmamalı.`);
    await adimda(ad);
    bitti = await page.locator('.tour-count').textContent().then((sayi) => new Set(sayi.split(' / ')).size === 1);
    await page.keyboard.press('Enter');
    if (!bitti) await page.waitForFunction((eski) => document.querySelector('.tour-text h2')?.textContent !== eski, ad);
  }
  await page.locator('.tour-opening.is-done').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.tour').waitFor({ state: 'detached' });
  // Odak, sahne kalktıktan bir kare sonra yardım düğmesine döner.
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Bu sayfayı öğren', null, { timeout: 2000 });
}

/** Yönetici Raporu turu gerçek hizmet akışıyla açılan stüdyoda gezilir; taslak oluşturmaz. */
export async function studyoTuru(page, { url, senaryo, cikti }) {
  await raporStudyosuTamAkis(page, url, async () => {
    await turuAc(page);
    let adim = 0;
    await turuIzle(page, () => page.screenshot({ path: path.join(cikti, `${senaryo.ad}-${adim += 1}.png`) }));
    assert.match(await page.locator('.ers-stepper [aria-current]').textContent(), /Yapılandır/u, 'Tur raporu oluşturmamalı.');
  });
}

/** Liste turu yalnız klavyeyle baştan sona izlenir; küçülür, sürer, kapanır ve ardında açık menü ya da seçim bırakmaz. */
export async function turDavranisi(page) {
  await sayfayiAc(page, 'veri', 'Liste');
  await turuAc(page);
  await turuIzle(page, async (ad) => {
    if (ad !== 'Her sütunun kendi süzgeci var') return;
    await page.locator('.col-filter-pop').waitFor();
    await page.locator('.tour').getByRole('button', { name: 'Küçült ve dene' }).focus();
    await page.keyboard.press('Enter');
    await page.locator('.tour[data-resting]').waitFor();
    assert.equal(await page.locator('.col-filter-pop').count(), 0, 'Küçülen tur açtığı süzgeci kapatmalı.');
    assert.equal(await odakKayboldu(page), false, 'Küçülünce odak kaybolmamalı.');
    await yerlesimSaglam(page, 'Küçülmüş tur', ['.tour-band']);
    const serit = await page.locator('.tour-band').evaluate((oge) => oge.offsetHeight);
    assert.ok(serit <= 90, `Küçülen tur sayfayı ince bir şerit dışında kişiye bırakmalı: ${serit} piksel.`);
    await page.locator('.tour').getByRole('button', { name: 'Sürdür' }).focus();
    await page.keyboard.press('Enter');
    await adimYerlesti(page);
    assert.equal(await page.locator('.tour-text h2').textContent(), ad, 'Tur küçüldüğü adımdan sürmeli.');
    await page.locator('.tour-band .btn.primary').focus();
  });
  assert.deepEqual(await page.evaluate(() => ({
    menu: document.querySelectorAll('.col-filter-pop, .searchable-select-panel').length,
    secili: document.querySelectorAll('.tasks-select-box:checked').length,
    suzgec: document.querySelectorAll('.col-th-filter.has-filter').length,
    iz: document.body.hasAttribute('data-touring') || Boolean(document.body.style.getPropertyValue('--tour-band'))
  })), { menu: 0, secili: 0, suzgec: 0, iz: false }, 'Tur sayfada iz bırakmamalı.');
  await (await yardimMenusunuAc(page)).getByText('Turu yeniden izle').waitFor();
  await page.keyboard.press('Escape');

  // Karşılama yeniden açılınca küçülmüş tur biter; dönüşte kişi bıraktığı sayfadadır.
  await turuAc(page);
  await page.keyboard.press('Enter');
  await adimYerlesti(page);
  await page.locator('.tour').getByRole('button', { name: 'Küçült ve dene' }).press('Enter');
  await sayfayiAc(page, 'ayarlar', 'Ayarlar');
  await page.locator('#ayar-sekme-baslangic').click();
  await page.locator('#ayar-karsilama').click();
  await page.locator('.stage-skip').click();
  await page.locator('#ayar-karsilama').waitFor();
  await page.waitForTimeout(300);
  assert.equal(await page.locator('.tour').count(), 0, 'Karşılamadan dönünce tur kendiliğinden başlamamalı.');
  assert.equal(await page.locator('.app').getAttribute('data-view'), 'ayarlar');
}
