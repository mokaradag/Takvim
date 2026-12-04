import assert from 'node:assert/strict';

export async function sentetikBildirim(context) {
  const { createMockRepository } = await import('../src/data/mock/createMockRepository.js');
  const { RUNTIME_FEATURES_COOKIE } = await import('../src/lib/runtimeFeatures.js');
  await context.addInitScript((ad) => { document.cookie = ad + '=enabled; path=/'; }, RUNTIME_FEATURES_COOKIE);
  const depo = createMockRepository();
  const snapshot = await depo.loadSnapshot();
  const session = {
    ...await depo.loadSessionContext(), dataMode: 'actual', authenticated: true,
    currentUser: { id: '10001', employeeNo: 10001, name: 'Sentetik Kullanıcı', color: '#64748b' }
  };
  const bildirimler = {
    scheduleRequests: [{
      id: '1', status: 'PENDING', isDecisionOwner: true, taskAvailable: true, unread: true,
      taskTitle: 'Sentetik kabul görevi', requesterName: 'Sentetik talep sahibi', createdAt: '2026-11-05T09:00:00Z'
    }],
    scheduleRequestSummary: { pendingCount: 1, unreadCount: 1 }
  };
  const yanitlar = {
    'auth/status': { authenticated: true },
    session,
    snapshot: { ...snapshot, session, ...bildirimler }
  };
  // Sentetik oturumun hiçbir veri isteği yerel sunucuya veya başka bir sisteme ulaşmaz.
  await context.route('**/api/mergen-rota/**', (route) => {
    const uc = new URL(route.request().url()).pathname.split('/api/mergen-rota/')[1];
    if (uc === 'company-logo') return route.fallback();
    return route.fulfill({ json: yanitlar[uc] ?? {} });
  });
}

export async function sentetikLogo(context) {
  let ilkIstek = true;
  await context.route('**/api/mergen-rota/company-logo', (route) => {
    if (ilkIstek) {
      ilkIstek = false;
      return route.fulfill({ status: 503, headers: { 'cache-control': 'no-store' } });
    }
    return route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 168 32"><rect width="168" height="32" fill="white"/></svg>'
    });
  });
}

async function alanIcineSigiyor(dis, ic) {
  await ic.waitFor();
  const alan = await dis.boundingBox();
  const oge = await ic.boundingBox();
  assert.ok(alan && oge && oge.x >= alan.x - 1 && oge.x + oge.width <= alan.x + alan.width + 1,
    'Denetim çalışma alanı dışına taşmamalı.');
}

export async function projeSec(page) {
  await page.locator('.sidebar-workspace-context .searchable-select-trigger').click();
  const secenek = page.locator('.searchable-select-panel').getByRole('option')
    .filter({ hasNotText: /Portföy/ }).first();
  await secenek.click();
  await page.locator('.workspace-back-btn').waitFor();
}

async function denetimKarsitligi(hedef, kural) {
  return hedef.evaluate((el, kural) => {
    const hesaplanan = getComputedStyle(el);
    const renk = kural === 'odak' ? hesaplanan.outlineColor : hesaplanan.backgroundColor;
    const yuzey = kural === 'anahtar' ? el.closest('.settings-switch') : el.closest('.topbar');
    const zemin = getComputedStyle(yuzey).backgroundColor;
    const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    const parlaklik = (renkler) => {
      context.clearRect(0, 0, 1, 1);
      for (const renk of renkler) {
        context.fillStyle = renk;
        context.fillRect(0, 0, 1, 1);
      }
      const [r, g, b] = [...context.getImageData(0, 0, 1, 1).data].slice(0, 3).map((kanal) => {
        const s = kanal / 255;
        return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const a = parlaklik([renk]);
    const b = kural === 'gosterge' ? parlaklik([zemin, getComputedStyle(el.parentElement).backgroundColor]) : parlaklik([zemin]);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  }, kural);
}

export async function ayarAnahtari(page) {
  const anahtar = page.getByRole('switch', { name: 'Tamamlanan ve kapatılanları göster' });
  await anahtar.click();
  assert.equal(await anahtar.getAttribute('aria-checked'), 'true');
  const oran = await denetimKarsitligi(anahtar.locator('span'), 'anahtar');
  assert.ok(oran >= 3, `Ayar anahtarının düğmesi seçili izden ayrılmalı (${oran.toFixed(2)}:1).`);
}

export async function ustCubuk(page) {
  const bar = page.locator('.topbar');
  const bilgin = page.locator('.rota-assistant-launcher');
  await bilgin.waitFor();
  const logo = bar.locator('.topbar-company-logo img');
  await page.waitForFunction(() => document.querySelector('.topbar-company-logo img')?.naturalWidth > 0);
  assert.equal(await page.getByAltText('Kurum logosu').count(), 1);
  await alanIcineSigiyor(bar, logo);
  await page.locator('.data-refresh-control span').filter({ hasText: /Son güncelleme/ }).waitFor();
  const yan = page.locator('.sidebar');
  const kenarKarsitligi = () => yan.evaluate((el) => getComputedStyle(el).getPropertyValue('--control-border').trim());
  const yuksek = await kenarKarsitligi();
  const panel = bar.getByRole('dialog', { name: 'Bildirimler' });
  const zil = bar.locator('.schedule-request-toggle');
  await page.keyboard.press('Tab');
  await bilgin.focus();
  assert.ok(await denetimKarsitligi(bilgin, 'odak') >= 3, 'Bilgin odak halkası görünür olmalı.');
  const nokta = zil.locator('.schedule-action-dot');
  assert.ok(await denetimKarsitligi(nokta, 'gosterge') >= 3, 'Bekleyen karar göstergesi görünür olmalı.');
  await zil.hover();
  assert.ok(await denetimKarsitligi(nokta, 'gosterge') >= 3, 'Bekleyen karar göstergesi üzerine gelince görünür kalmalı.');
  await zil.click();
  await panel.getByText('Sentetik kabul görevi', { exact: false }).waitFor();
  await panel.getByRole('button', { name: /Tüm talepleri gör/ }).click({ trial: true });
  await alanIcineSigiyor(bar, panel);
  const panelSiniri = () => panel.evaluate((el) => getComputedStyle(el).getPropertyValue('--border').trim());
  assert.equal(await panelSiniri(), await page.locator('body').evaluate((el) => getComputedStyle(el).getPropertyValue('--border').trim()));
  const panelYuksek = await panelSiniri();
  await page.locator('body').evaluate((el) => el.classList.remove('high-contrast'));
  assert.notEqual(await panelSiniri(), panelYuksek, 'Bildirim paneli yüksek karşıtlığı uygulamalı.');
  assert.notEqual(await kenarKarsitligi(), yuksek, 'Kenar çubuğu yüksek karşıtlığı uygulamalı.');
  await page.locator('body').evaluate((el) => el.classList.add('high-contrast'));
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'hidden' });
  await page.waitForFunction(() => document.activeElement?.matches('.schedule-request-toggle'));

  await projeSec(page);
  const künye = bar.locator('.topbar-project-context');
  await künye.waitFor();
  const kutu = await künye.boundingBox();
  for (const denetim of await bar.locator('.topbar-actions > *').all()) {
    const hedef = await denetim.boundingBox();
    assert.ok(!hedef || kutu.x + kutu.width <= hedef.x + 1 || hedef.x + hedef.width <= kutu.x + 1
      || kutu.y + kutu.height <= hedef.y + 1 || hedef.y + hedef.height <= kutu.y + 1,
    'Proje künyesi üst çubuk denetimlerini örtmemeli.');
  }
}

export async function darMenu(page) {
  const menu = page.locator('.sidebar-compact-menu');
  await menu.tap();
  const logo = page.locator('.sidebar-company-logo img');
  await logo.waitFor();
  await page.waitForFunction(() => document.querySelector('.sidebar-company-logo img')?.naturalWidth > 0);
  assert.equal(await page.getByAltText('Kurum logosu').count(), 1);
  await projeSec(page);
  const tema = page.getByRole('button', { name: 'Temayı değiştir' });
  await tema.tap();
  await page.locator('body.theme-light').waitFor();
}

export async function klavyeRayi(page) {
  const yan = page.locator('.sidebar');
  assert.ok(await yan.locator('.user-chip-copy').isHidden());
  const avatarSatiri = await yan.locator('.user-chip').boundingBox();
  assert.ok(avatarSatiri.height <= 41, 'Gizli kullanıcı bilgisi avatar satırını büyütmemeli.');
  const calisma = yan.locator('.sidebar-workspace-context button');
  await calisma.locator('span svg').waitFor();
  await yan.hover();
  const tema = page.getByRole('button', { name: 'Temayı değiştir' });
  // Klavyeden gelen odağın işaretçi ayrılırken korunmasını gerçek Tab ile sınar.
  await tema.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await page.mouse.move(600, 100);
  assert.ok(await tema.isVisible(), 'Fare ayrıldığında odaklanmış tema düğmesi görünür kalmalı.');
  assert.ok(await tema.evaluate((el) => document.activeElement === el), 'Klavye odağı tema düğmesinde kalmalı.');
  await page.locator('.topbar .data-refresh-control').focus();
  assert.ok(await tema.isHidden(), 'Odak dışarı çıktığında ray daralmalı.');
}

export async function darGorevler(page) {
  const info = page.locator('.topbar .info-btn');
  await alanIcineSigiyor(page.locator('.topbar'), info);
  await info.tap({ trial: true });
}

export async function kisaTakvim(page) {
  const alan = page.locator('.calendar-scroll');
  await alan.scrollIntoViewIfNeeded();
  const gun = await alan.locator('.cal-cell').first().boundingBox();
  const baslik = await alan.locator('.cal-head').boundingBox();
  const pencere = await alan.boundingBox();
  assert.ok(gun && baslik && pencere.y + pencere.height > baslik.y + baslik.height + 24,
    'Yapışkan hafta başlığı en az bir gün satırının görünür bölümünü bırakmalı.');
  const buyuk = page.getByRole('button', { name: 'Büyük', exact: true });
  await buyuk.click();
  assert.equal(await buyuk.getAttribute('aria-pressed'), 'true');
  assert.equal(await page.getByRole('button', { name: 'Normal', exact: true }).getAttribute('aria-pressed'), 'false');
}

export async function darRapor(page) {
  const altBaslik = page.locator('.card-head-sub').filter({ hasText: /En eski.*ortalama/i }).first();
  await altBaslik.waitFor();
  assert.ok(await altBaslik.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1),
    'Gecikme ölçümleri ipucuna gerek kalmadan okunabilmeli.');
  await page.locator('.sidebar .nav').getByRole('button', { name: 'Özet', exact: true }).evaluate((el) => el.click());
  await page.locator('.content-ozet').waitFor();
  const satirlar = page.locator('.pm-row');
  assert.ok(await satirlar.count(), 'Kişi ölçüm tablosu sınama verisinde bulunmalı.');
  for (const satir of await satirlar.all()) {
    assert.ok(await satir.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      'Kişi ölçüm sütunları dar karta sığmalı.');
  }
}

export async function tabloSecimi(page) {
  const kutu = page.getByRole('checkbox', { name: 'Sayfadaki görevleri seç' });
  await page.emulateMedia({ forcedColors: 'active' });
  assert.equal(await kutu.evaluate((el) => getComputedStyle(el).appearance), 'auto');
  const bos = await kutu.screenshot();
  const satir = page.locator('.tbl tbody .tasks-select-box').first();
  await satir.check();
  assert.ok(await kutu.evaluate((el) => el.indeterminate));
  const kismi = await kutu.screenshot();
  await kutu.check();
  assert.ok(await kutu.isChecked());
  const tam = await kutu.screenshot();
  assert.ok(!bos.equals(kismi) && !bos.equals(tam) && !kismi.equals(tam), 'Üç seçim durumu farklı görünmeli.');

  await page.emulateMedia({ forcedColors: 'none' });
  const proje = page.locator('.tbl').getByRole('button', { name: 'Proje', exact: true });
  await proje.click();
  const panel = page.locator('.col-filter-pop');
  const secenek = panel.getByRole('checkbox').first();
  assert.equal(await secenek.evaluate((el) => getComputedStyle(el).appearance), 'auto');
  await page.keyboard.press('Tab');
  assert.ok(await panel.locator(':focus-visible').count(), 'Süzgeç klavye odağını göstermeli.');
}
