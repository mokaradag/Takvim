import assert from 'node:assert/strict';
import { calismaAlaniTasmasi, hesapMenusu, sayfayiAc } from './kurumsal-arayuz-davranislari.mjs';
import { olcumDefteri } from './raporlama-kontrast-denetimi.mjs';

/*
 * Bütün sayfaların paylaştığı yüzeyler: Kullanım Rehberi'nin üç yerleşimi, sayfa açıklaması, tam ekranın üç
 * görünümü, hesap menüsü, bildirimler ve arama penceresi.
 */

async function rehberDuzeni(page, ad) {
  await sayfayiAc(page, 'ayarlar', 'Ayarlar');
  await page.locator('#ayar-sekme-duzen').click();
  await page.getByRole('group', { name: 'Kullanım Rehberi' }).getByRole('button', { name: ad, exact: true }).click();
}

async function sayfaAciklamasiniAc(page) {
  await page.locator('.topbar .page-help').click();
  const kart = page.locator('.page-help-card');
  await kart.waitFor();
  return kart;
}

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
      // Sayfayla kayan soru listesi ekrandan uzundur; genişliği denetlenir.
      const kayar = oge.matches('.guide-questions');
      if (r.left < -1 || r.right > innerWidth + 1 || (!kayar && (r.top < -1 || r.bottom > innerHeight + 1))) sorun.push(`${secici} ekran dışında: ${[r.left, r.top, r.right, r.bottom].map(Math.round)}`);
    }
    return sorun;
  }, seciciler);
  assert.deepEqual(sorunlar, [], `${ad}: yerleşim bozulmamalı.`);
}

/** Ortak yüzeyler boyanan renklerle ölçülür. */
export async function kabukKarsitligi(page) {
  const { olc, bitir } = olcumDefteri(page);
  await olc('Ana sayfa', { kapsam: '.app' });
  const kart = await sayfaAciklamasiniAc(page);
  await olc('Sayfa açıklaması', { kapsam: '.page-help-card', enAz: 5 });
  await kart.getByRole('button', { name: 'Rehberde aç' }).click();
  await page.locator('.guide-article').waitFor();
  await olc('Rehber konusu', { kapsam: '.guide', kayan: '.guide-article' });
  await page.getByRole('searchbox', { name: 'Rehberde ara' }).fill('görev');
  await olc('Rehber araması', { kapsam: '.guide', kayan: '.guide-topics' });
  await page.getByRole('searchbox', { name: 'Rehberde ara' }).fill('zzzz');
  await olc('Bulunamayan konu', { kapsam: '.guide', enAz: 5 });

  await rehberDuzeni(page, 'Soru listesi');
  await sayfayiAc(page, 'yardim', 'Kullanım Rehberi');
  await page.locator('.guide-questions summary').first().click();
  await olc('Soru listesi', { kapsam: '.guide-questions', kayan: '.content' });

  await rehberDuzeni(page, 'Sayfanın yanında');
  await sayfayiAc(page, 'ozet', 'Ana sayfa');
  await (await sayfaAciklamasiniAc(page)).getByRole('button', { name: 'Rehberde aç' }).click();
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

/** Rehber ve sayfa açıklaması her genişlikte sığar; yanda yer yoksa rehber kendi sayfasında açılır. */
export async function rehberYerlesimi(page) {
  const kart = await sayfaAciklamasiniAc(page);
  await yerlesimSaglam(page, 'Sayfa açıklaması', ['.page-help-card']);
  await kart.getByRole('button', { name: 'Rehberde aç' }).click();
  await page.locator(':is(.guide-article, .guide-questions)').first().waitFor();
  const yanda = await page.locator('.guide-panel').count();
  await yerlesimSaglam(page, 'Rehber', yanda ? ['.guide-panel', '.guide-panel > header', '.guide-panel > footer'] : ['.guide', '.guide-index']);
  const odakKayboldu = () => page.waitForFunction(() => document.activeElement !== document.body, null, { timeout: 2000 }).then(() => false, () => true);
  assert.equal(await odakKayboldu(), false, 'Rehber açılınca odak kaybolmamalı.');
  const arama = page.getByRole('searchbox', { name: 'Rehberde ara' });
  await arama.fill('termin');
  if (await page.locator('.guide-questions').count()) {
    const soru = page.locator('.guide-questions summary').first();
    await soru.click();
    assert.equal(await page.locator('.guide-questions details[open]').count(), 1);
    await yerlesimSaglam(page, 'Açılan soru', ['.guide-questions']);
    return;
  }
  await yerlesimSaglam(page, 'Rehber araması', [yanda ? '.guide-panel' : '.guide-index']);
  await page.locator('.guide-topics .is-part').first().click();
  await page.waitForFunction(() => document.activeElement?.localName === 'h3');
  assert.ok(await page.evaluate(() => {
    const r = document.activeElement.getBoundingClientRect();
    return r.top >= 0 && r.bottom <= innerHeight;
  }), 'Seçilen bölüm görünür yerde olmalı.');
  if (yanda) {
    await page.keyboard.press('Escape');
    await page.locator('.guide-panel').waitFor({ state: 'detached' });
    assert.equal(await odakKayboldu(), false, 'Rehber kapanınca odak kaybolmamalı.');
  }
}
