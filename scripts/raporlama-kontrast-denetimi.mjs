import assert from 'node:assert/strict';
import { ayarSekmesi, bolumleriIncele, gorevGorunumuAdimi, olusturDugmesi, olusturVeBekle, raporStudyosuTamAkis, sayfayiAc } from './kurumsal-arayuz-davranislari.mjs';
import { kontrastEksikleri } from './planlama-kontrast-denetimi.mjs';

/** Ölçümleri durum adıyla biriktirir. Hareketler bitmeden ölçülmez; kayan alan bütün boyunca gezilir. */
export function olcumDefteri(page) {
  const eksikler = new Map();
  const dur = () => page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))));
  const olc = async (ad, { kapsam = 'body', kayan = null, enAz = 20 } = {}) => {
    // Kaydırırken imlecin altına gelen denetim geçişin ortasında ölçülmesin.
    if (kayan) await page.mouse.move(0, 0);
    let olculen = 0;
    const konumlar = kayan ? await page.locator(kayan).first().evaluate((el) => {
      const adim = Math.max(1, el.clientHeight - 60);
      return Array.from({ length: Math.max(1, Math.ceil((el.scrollHeight - el.clientHeight) / adim) + 1) }, (_, i) => i * adim);
    }) : [0];
    for (const konum of konumlar) {
      if (kayan) await page.locator(kayan).first().evaluate((el, y) => { el.scrollTop = y; }, konum);
      await dur();
      const sonuc = await kontrastEksikleri(page, kapsam);
      olculen += sonuc.olculen;
      for (const e of sonuc.eksikler) eksikler.set(`${e.tur}|${e.yol}|${e.oran}`, `${ad}: ${e.tur} ${e.oran} < ${e.sinir}, ${e.yol} “${e.metin}”`);
    }
    assert.ok(olculen >= enAz, `${ad}: ölçüm ekranı görmeli (${olculen} öğe).`);
  };
  return { olc, bitir: () => assert.deepEqual([...eksikler.values()], [], 'Karşıtlık eksiği olmamalı.') };
}

const icerik = { kapsam: '.app', kayan: '.content' };

/** Çözümleme: dört sayfa, tablo ve geniş görünüm, düzenleme kataloğu, Karo biçimi, grafik ipucu. */
export async function cozumlemeKarsitligi(page) {
  const { olc, bitir } = olcumDefteri(page);
  const sayfaSec = (ad) => page.getByRole('group', { name: 'Rapor sayfası' }).getByRole('button', { name: ad, exact: true }).click();
  const duzenle = page.locator('.board-page .board-head').getByRole('button', { name: /^(?:Düzenle|Bitti)$/u });
  for (const ad of ['Teslim', 'Risk', 'Projeler', 'Genel']) {
    await sayfaSec(ad);
    await olc(`Çözümleme ${ad}`, icerik);
  }
  await duzenle.click();
  const katalog = page.getByRole('complementary', { name: 'Sayfa düzeni' });
  await katalog.getByRole('button', { name: 'Ayrıntılı', exact: true }).click();
  await olc('Bileşen kataloğu', { kayan: '.widget-catalog' });
  await katalog.locator('fieldset button').first().hover();
  await olc('Katalog satırı', { kapsam: '.widget-catalog' });
  await katalog.getByRole('button', { name: 'Karo', exact: true }).click();
  await duzenle.click();
  await olc('Karo biçimi', icerik);
  await page.locator('.board-page .widget:not(.is-bare) .widget-head').first().hover();
  await olc('Bileşen araçları', { kapsam: '.board-page' });
  // Basılan düğmenin adı değişir; sıradaki her seferinde yeniden aranır.
  const hepsiniCevir = async (ad) => {
    const dugmeler = page.locator(`.board-page [aria-label$=": ${ad} göster"]`);
    assert.ok(await dugmeler.count(), `${ad}: çevrilecek bileşen bulunmalı.`);
    while (await dugmeler.count()) await dugmeler.first().click();
  };
  await hepsiniCevir('tabloyu');
  await olc('Tablo görünümü', icerik);
  await hepsiniCevir('grafiği');
  const grafik = page.locator('.board-page .viz-scrub').first();
  await grafik.scrollIntoViewIfNeeded();
  await grafik.hover();
  await olc('Grafik ipucu', { kapsam: '.board-page' });
  await page.locator('.board-page [data-widget-enlarge]').first().click();
  await page.getByRole('dialog').waitFor();
  await olc('Geniş görünüm', { kapsam: '[role="dialog"]', enAz: 10 });
  bitir();
}

/** Görev Hareketleri: seçili düzen, süzgeç ve görev geçmişi paneli. */
export async function hareketKarsitligi(page) {
  const { olc, bitir } = olcumDefteri(page);
  await page.getByRole('tab', { name: 'Görev Hareketleri' }).click();
  await page.locator('.activity-task').first().waitFor();
  await olc('Hareketler', icerik);
  await page.getByRole('group', { name: 'Hareket türü' }).getByRole('button', { name: 'Tümü' }).hover();
  if (await page.locator('.activity-ledger .col-th-filter').count()) {
    await page.locator('.activity-ledger .col-th-filter').first().click();
    await olc('Sütun süzgeci', { kapsam: '.col-filter-pop', enAz: 3 });
    await page.keyboard.press('Escape');
  }
  await page.locator('.activity-task').first().click();
  await olc('Görev geçmişi', { kapsam: '.task-history', enAz: 5 });
  bitir();
}

/** Stüdyo: beş aşama, bütün panel sekmeleri ve hata bildirimi gerçek hizmet akışıyla. */
export async function studyoKarsitligi(page, { url }) {
  const { componentGateway } = await import('../test/helpers/reportComponentScenario.mjs');
  const haftalik = await import('../test/helpers/weeklyTeamReportScenario.mjs');
  const { AiError } = await import('../src/server/ai/aiErrors.js');
  const { olc, bitir } = olcumDefteri(page);
  const temel = componentGateway({ faulty: false });
  let hata = 'AI_TIMEOUT';
  const agGecidi = { ...temel, completeChat: async (secenekler) => {
    if (hata) { const kod = hata; hata = null; throw new AiError(kod); }
    return temel.completeChat(secenekler);
  } };
  const asama = { kapsam: '.ers-root' };
  await raporStudyosuTamAkis(page, url, async () => {
    await olc('Yapılandır', asama);
    if (await page.locator('.ers-frame.is-atolye').count()) await olc('Atölye bölmeleri', { ...asama, kayan: '.ers-side-body' });
    else for (const ad of ['Rapor', 'Kaynaklar', 'Yapı', 'Sunum', 'Gelişmiş']) {
      const panel = await ayarSekmesi(page, ad);
      await panel.waitFor();
      await olc(`Yapılandır · ${ad}`, asama);
    }
    await olusturDugmesi(page).click();
    await page.locator('.ers-banner[role="alert"]').waitFor();
    await olc('Üretim hatası', asama);
    await olusturVeBekle(page);
    await page.locator('[data-ers-bilesen]').first().waitFor();
    await olc('Düzenle', { ...asama, kayan: '.ers-canvas' });
    for (const sekme of await page.locator('.ers-workspace [role="tab"]:visible').all()) {
      await sekme.click();
      await olc(`Düzenle · ${(await sekme.innerText()).trim()}`, asama);
    }
    await page.getByRole('button', { name: /^4\. İncele ve Onayla/u }).click();
    await olc('İncele', asama);
    await bolumleriIncele(page);
    await olc('Onay', asama);
    await page.locator('.ers-statement input[type="checkbox"]').check();
    await page.getByRole('button', { name: 'Raporu onayla', exact: true }).click();
    await page.getByRole('button', { name: 'Word belgesini indir' }).waitFor();
    await olc('İndir', asama);
  }, { kaynaklar: true, agGecidi, studyoAyarlari: { sicil: haftalik.WEEKLY_TEAM_LEADER, seed: haftalik.weeklyTeamReportSeed(), now: haftalik.WEEKLY_TEAM_NOW } });
  bitir();
}

/**
 * Rapor hazırlanırken ve Bölüm onayı seçenekleri: iş sürerken Ayarlar'dan değiştirilir; süren üretim, incelenen bölümler ve
 * verilen onay yerinde kalır, her düzen kendi durumlarıyla ölçülür.
 */
export async function studyoDuzenleriKarsitligi(page, { url, kopru, cikti, senaryo }) {
  const { olc, bitir } = olcumDefteri(page);
  const duzenle = async (baslik, secenek) => {
    await sayfayiAc(page, 'ayarlar', 'Ayarlar');
    await page.locator('#ayar-sekme-duzen').click();
    await page.getByRole('group', { name: baslik }).getByRole('button', { name: secenek, exact: true }).click();
    await sayfayiAc(page, 'yonetici-raporu', 'Yönetici Raporu');
  };
  const herDuzende = async (baslik, secenekler, durum, beklenen) => {
    for (const secenek of secenekler) {
      await duzenle(baslik, secenek);
      if (baslik === 'Bölüm onayı') await page.getByRole('button', { name: /^4\. İncele ve Onayla/u }).click();
      await beklenen(secenek);
      if (secenek === 'Belge üzerinde' && durum === 'inceleme') {
        const ust = () => page.locator('.topbar').evaluate((oge) => oge.getBoundingClientRect().top);
        const ilk = await ust();
        const bolumler = page.locator('.ers-review-nav button:enabled');
        for (const dugme of [bolumler.last(), bolumler.first()]) {
          await dugme.click();
          assert.equal(await ust(), ilk, 'Bölüm seçimi uygulamanın üst çubuğunu kaydırmamalı.');
        }
      }
      if (secenek === 'Sade kapak') {
        const kapak = page.getByRole('region', { name: 'Belge önizlemesi' });
        assert.equal(await kapak.getAttribute('tabindex'), '0', 'Kapak tuvali klavyeyle kaydırılabilmeli.');
      }
      if (secenek === 'Metin ve kanıt yan yana' && durum === 'inceleme') {
        await page.locator('#ers-review-tab-kanit').focus();
        await page.keyboard.press('Tab');
        assert.ok(await page.locator('#ers-review-panel-kanit').evaluate((alan) => alan === document.activeElement && alan.matches(':focus-visible')),
          'Sekmeden sonraki odak görünür kanıt paneline geçmeli.');
      }
      await olc(`${baslik} · ${secenek} · ${durum}`, { kapsam: '.ers-root', kayan: '.ers-canvas', enAz: 10 });
      if (cikti) await page.screenshot({ path: `${cikti}/${senaryo.ad}-${durum}-${secenek}.png`.replaceAll(' ', '-') });
    }
  };
  const incele = () => page.getByRole('button', { name: 'Bu bölümü inceledim', exact: true });
  await raporStudyosuTamAkis(page, url, async () => {
    await olusturDugmesi(page).click();
    await kopru.ilerlet('yazim', 'basladi');
    await herDuzende('Rapor hazırlanırken', ['Üstte ince şerit', 'Sade kapak', 'Yanda zaman çizgisi'], 'yazım',
      () => page.locator('.ers-generating-lede').filter({ hasText: 'Yönetici anlatısı yazılıyor' }).waitFor());
    await kopru.bitir();
    await page.locator('.ers-paper').waitFor();
    await page.getByRole('button', { name: /^4\. İncele ve Onayla/u }).click();
    await incele().click();
    const duzenler = ['Belge üzerinde', 'Tek bölüm', 'Metin ve kanıt yan yana'];
    await herDuzende('Bölüm onayı', duzenler, 'inceleme', () => page.getByText(/^1 \/ \d+ bölüm incelendi$/u).waitFor());
    await page.getByRole('tab', { name: 'Raporun geneli' }).click();
    await olc('Raporun geneli', { kapsam: '.ers-root' });
    await bolumleriIncele(page);
    const beyan = page.locator('.ers-statement input');
    await herDuzende('Bölüm onayı', duzenler, 'onay', async () => {
      await beyan.check();
      assert.ok(await page.getByRole('button', { name: 'Raporu onayla', exact: true }).isEnabled());
    });
    await page.getByRole('button', { name: 'Raporu onayla', exact: true }).click();
    await page.getByRole('button', { name: 'Word belgesini indir' }).waitFor();
    await herDuzende('Bölüm onayı', duzenler, 'onaylandı', () => page.locator('.ers-approved-line:visible').first().waitFor());
  }, { uretimAkisi: kopru });
  bitir();
}

/** Yeni görev penceresi, Ayarlar'daki seçim ve karşılamanın son adımı. */
export async function yeniGorevKarsitligi(page) {
  const { olc, bitir } = olcumDefteri(page);
  const pencere = page.locator('.task-composer');
  for (const duzen of ['Açılır bölümler', 'İki bölüm', 'Geniş pencere']) {
    await sayfayiAc(page, 'ayarlar', 'Ayarlar');
    await page.locator('#ayar-sekme-gorev').click();
    await page.locator('.settings').getByRole('button', { name: duzen, exact: true }).click();
    await page.locator('.topbar').getByRole('button', { name: 'Yeni görev', exact: true }).click();
    await pencere.getByRole('button', { name: 'Ayrıntılı', exact: true }).click();
    // Açılır düzende ilerleme kapalı bölümdedir; bölüm açılınca kaydırıcı ve yüzdesi de ölçülür.
    const bolum = pencere.locator('.composer-group button', { hasText: 'Durum ve ilerleme' });
    if (await bolum.count()) await bolum.click();
    for (const deger of ['0', '35', '65', '95']) {
      await pencere.getByRole('slider', { name: 'İlerleme' }).fill(deger);
      await olc(`Yeni görev · ${duzen} · %${deger}`, { kapsam: '.task-composer', kayan: '.composer-body', enAz: 12 });
    }
    if (duzen === 'Geniş pencere') {
      await pencere.getByRole('button', { name: 'Sade', exact: true }).click();
      await olc('Yeni görev · Sade', { kapsam: '.task-composer', kayan: '.composer-body', enAz: 12 });
    }
    page.once('dialog', (soru) => soru.accept());
    await page.keyboard.press('Escape');
    await pencere.waitFor({ state: 'detached' });
  }
  await sayfayiAc(page, 'ayarlar', 'Ayarlar');
  await page.locator('#ayar-sekme-gorev').click();
  await olc('Ayarlar · Görev', { kapsam: '.settings', enAz: 8 });
  await page.locator('#ayar-sekme-baslangic').click();
  await page.locator('#ayar-karsilama').click();
  await gorevGorunumuAdimi(page);
  for (const secim of await page.locator('.stage-options').getByRole('radio').all()) {
    await secim.check();
    await olc('Karşılama · görev görünümü', { kapsam: '.stage', enAz: 12 });
  }
  await page.locator('.stage-skip').click();
  await page.locator('.app').waitFor();
  bitir();
}
