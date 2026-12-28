import assert from 'node:assert/strict';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const SENTETIK_LOGO = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 168 32"><rect width="168" height="32" fill="white"/></svg>';

export async function sentetikOturum(context, raporVerisi) {
  const { createMockRepository } = await import('../src/data/mock/createMockRepository.js');
  const depo = createMockRepository();
  const snapshot = await depo.loadSnapshot();
  if (raporVerisi) {
    snapshot.projects = Array.from({ length: 9 }, (_, i) => ({
      ...snapshot.projects[0], id: `11111111-1111-4111-8111-00000000000${i}`, code: `KUR-00${i + 1}`,
      name: i === 5 ? 'Sentetik Fırat' : `Yetkili proje ${i + 1}`, accessLevel: 'FULL'
    }));
    snapshot.tasks = Array.from({ length: raporVerisi }, (_, i) => {
      const project = snapshot.projects[i % snapshot.projects.length];
      return { ...snapshot.tasks[0], id: `gorev-${i}`, projectId: project.id, proje: project.name, projectCode: project.code,
        task: `Gecikmiş görev ${i + 1}`, status: 'todo', progress: 0, deps: [], actualFinish: null,
        plannedStart: '2026-09-01', plannedFinish: '2026-10-31', targetFinish: '2026-10-31' };
    });
  }
  const session = {
    ...await depo.loadSessionContext(), dataMode: 'actual', authenticated: true, isSystemAdmin: true,
    currentUser: { id: '10001', employeeNo: 10001, name: 'Sentetik Kullanıcı', color: '#64748b' }
  };
  const zaman = '2026-11-05T09:00:00.000Z';
  const scheduleRequests = Array.from({ length: 8 }, (_, i) => ({
    id: String(i + 1), status: 'PENDING', isDecisionOwner: true, taskAvailable: true, unread: true,
    taskTitle: `Sentetik kabul görevi ${i + 1}`, requesterName: 'Sentetik talep sahibi', createdAt: zaman
  }));
  const hareketler = snapshot.tasks.slice(0, 12).map((gorev, i) => ({
    id: String(i + 1), taskId: gorev.id, taskTitle: gorev.task, taskAvailable: true,
    occurredAt: zaman, actorId: '950001', actorName: 'Sentetik Kullanıcı', projectName: gorev.proje, kind: 'updated', detailsLimited: false,
    parts: [{ field: 'task', label: 'Görev adı', before: 'Eski ad', after: gorev.task }]
  }));
  const yanitlar = {
    'auth/status': { authenticated: true },
    session,
    snapshot: { ...snapshot, session, scheduleRequests, scheduleRequestSummary: { pendingCount: 8, unreadCount: 8 } },
    'ai/assistant': { assistant: {
      available: true, modes: [{ id: 'standard', label: 'Standart', available: true }],
      limits: { maxMessageChars: 4000, maxConversationMessages: 20 }
    } },
    'ai/assistant/conversations': { conversations: [] },
    'admin/system/performance': { range: { id: '24h' },
      operations: [{ operation: 'Sentetik işlem', count: 1, avgMs: 10, p95Ms: 12, p99Ms: 13, lastSeenAt: zaman }] },
    'reports/task-activities': {
      items: hareketler, total: hareketler.length, page: 0, pageSize: 25,
      summary: { tasks: hareketler.length, people: 1, completed: 0 }, filters: { people: [], projects: [] }
    }
  };
  // Sentetik oturumdaki veri istekleri sunucuya geçmez. Logo mevcut uçta kalır.
  await context.route('**/api/mergen-rota/**', (route) => {
    const uc = new URL(route.request().url()).pathname.split('/api/mergen-rota/')[1];
    if (uc === 'company-logo') return route.fallback();
    return route.fulfill({ json: { ok: true, ...yanitlar[uc] } });
  });
}

export async function sentetikLogo(context) {
  let ilkIstek = true;
  await context.route(/\/api\/mergen-rota\/company-logo(?:\?.*)?$/, (route) => {
    if (ilkIstek) {
      ilkIstek = false;
      return route.fulfill({ status: 503, headers: { 'cache-control': 'no-store' } });
    }
    return route.fulfill({
      contentType: 'image/svg+xml',
      body: SENTETIK_LOGO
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

async function denetimKarsitligi(hedef, { kural = 'dolgu', yuzey } = {}) {
  return hedef.evaluate(async (el, { kural, yuzey }) => {
    // Hover veya seçim sonrası CSS geçişi sürüyorsa ara renk değil son renk
    // ölçülür ("hareketi azalt" geçişleri kapatmaz). Sonsuz canlandırmalar
    // geçiş değildir ve beklenmez; en fazla 2 sn beklenir.
    const gecisler = document.getAnimations().filter((anim) => anim instanceof CSSTransition);
    await Promise.race([
      Promise.all(gecisler.map((anim) => anim.finished.catch(() => {}))),
      new Promise((bitti) => setTimeout(bitti, 2000))
    ]);
    // Anahtarın düğmesi izin `::after` parçasıdır; zemini izin kendisidir.
    const stil = getComputedStyle(el, kural === 'anahtar-dugmesi' ? '::after' : null);
    if (!el.getClientRects().length || stil.display === 'none' || stil.visibility !== 'visible') return 1;
    if (kural === 'odak' && (!el.matches(':focus-visible') || ['none', 'hidden'].includes(stil.outlineStyle)
      || parseFloat(stil.outlineWidth) <= 0)) return 1;
    // Seçim çizgisi, içe dönük ve dikey kaydırmalı (veya yayılmalı) bir gölgedir;
    // metin rengi değil gölgenin kendi rengi ölçülür. Saydam veya zeminle aynı
    // renkli gölge 1:1 verir.
    let cizgiRengi = null;
    if (kural === 'ic-cizgi') {
      const golgeler = [];
      let derinlik = 0; let parca = '';
      for (const harf of stil.boxShadow) {
        if (harf === '(') derinlik += 1;
        if (harf === ')') derinlik -= 1;
        if (harf === ',' && derinlik === 0) { golgeler.push(parca.trim()); parca = ''; } else parca += harf;
      }
      golgeler.push(parca.trim());
      for (const golge of golgeler) {
        if (golge === 'none' || !/\binset\b/.test(golge)) continue;
        const renk = golge.match(/^(?:[a-z-]+\([^)]*\)|#[0-9a-f]+|[a-z]+)/i)?.[0];
        const [, y = 0, , yayilma = 0] = (golge.replace(renk, '').match(/-?[\d.]+px/g) || []).map(parseFloat);
        if (renk && (Math.abs(y) > 0 || yayilma > 0)) { cizgiRengi = renk; break; }
      }
      if (!cizgiRengi) return 1;
    }
    const zemin = yuzey ? el.closest(yuzey) : ['metin', 'ic-cizgi', 'anahtar-dugmesi'].includes(kural) ? el : el.parentElement;
    if (!zemin) return 1;
    const renk = kural === 'odak' ? stil.outlineColor
      : kural === 'secim' ? stil.accentColor
      : kural === 'ic-cizgi' ? cizgiRengi
        : kural === 'metin' ? stil.color : stil.backgroundColor;
    const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    const parlaklik = (isaretli) => {
      context.clearRect(0, 0, 1, 1);
      context.globalCompositeOperation = 'source-over';
      context.fillStyle = isaretli ? renk : 'transparent';
      context.fillRect(0, 0, 1, 1);
      let zemineUlasti = false;
      for (let katman = el; katman; katman = katman.parentElement) {
        const gorunum = getComputedStyle(katman);
        zemineUlasti ||= katman === zemin;
        if (zemineUlasti) {
          context.globalCompositeOperation = 'destination-over';
          context.fillStyle = gorunum.backgroundColor;
          context.fillRect(0, 0, 1, 1);
        }
        // Bir atanın opaklığı, kendi zeminiyle birlikte tüm içeriğine uygulanır.
        context.globalCompositeOperation = 'destination-in';
        context.fillStyle = `rgba(0,0,0,${gorunum.opacity})`;
        context.fillRect(0, 0, 1, 1);
      }
      context.globalCompositeOperation = 'destination-over';
      context.fillStyle = '#fff';
      context.fillRect(0, 0, 1, 1);
      const [r, g, b] = [...context.getImageData(0, 0, 1, 1).data].slice(0, 3).map((kanal) => {
        const s = kanal / 255;
        return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const a = parlaklik(true);
    const b = parlaklik(false);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  }, { kural, yuzey });
}

async function karsitligiDogrula(hedef, mesaj, enAz, secenekler) {
  const oran = await denetimKarsitligi(hedef, secenekler);
  assert.ok(oran >= enAz, `${mesaj} (${oran.toFixed(2)}:1, beklenen ≥ ${enAz}:1).`);
}

async function tabIleOdaklan(page, hedef) {
  for (let i = 0; i < 70; i++) {
    if (await hedef.evaluate((el) => document.activeElement === el && el.matches(':focus-visible'))) return;
    await page.keyboard.press('Tab');
  }
  assert.fail('Denetime Tab ile odaklanılamadı.');
}

const PLAN_GORUNUMLERI = new Set(['veri', 'gantt', 'kanban', 'takvim', 'yapi']);
/** Ana gezinmede değil, kullanıcı adının arkasındaki hesap menüsünde bulunan sayfalar. */
const HESAP_SAYFALARI = new Set(['ayarlar', 'yardim', 'sistem']);

/** Hesap menüsünü açar ve adı verilen öğeyi döndürür. */
export async function hesapMenusu(page, ad) {
  const dugme = page.locator('.sidebar .user-chip');
  const dokunmatik = await page.evaluate(() => navigator.maxTouchPoints > 0);
  await (dokunmatik ? dugme.tap() : dugme.click());
  const menu = page.getByRole('menu', { name: 'Hesap menüsü' });
  await menu.waitFor();
  return menu.getByRole('menuitem', { name: ad, exact: true });
}

export async function sayfayiAc(page, id, etiket) {
  const menu = page.locator('.sidebar-compact-menu');
  const dokunmatik = await page.evaluate(() => navigator.maxTouchPoints > 0);
  if (await menu.isVisible() && await menu.getAttribute('aria-expanded') === 'false') {
    await (dokunmatik ? menu.tap() : menu.click());
  }
  const gezinme = page.locator('.sidebar .nav');
  let dugme = HESAP_SAYFALARI.has(id)
    ? await hesapMenusu(page, etiket)
    : gezinme.getByRole('button', { name: etiket, exact: true });
  // Plan görünümleri kenar çubuğunda tek öğedir; görünüm üst sekmeden seçilir.
  if (PLAN_GORUNUMLERI.has(id)) {
    const plan = gezinme.getByRole('button', { name: 'Plan', exact: true });
    await (dokunmatik ? plan.tap() : plan.click());
    // Geçici genişleyen kenar çubuğu işaretçi üzerindeyken sekmeleri örter; kullanıcı gibi dışarı çıkılır.
    if (!dokunmatik) await page.mouse.move(page.viewportSize().width / 2, 20);
    dugme = page.getByRole('navigation', { name: 'Plan görünümleri' }).getByRole('button', { name: etiket, exact: true });
  }
  await (dokunmatik ? dugme.tap() : dugme.click());
  await page.locator(`.app[data-view="${id}"] .content-${id}`).waitFor();
  // Hesap menüsü seçimle kapanır; seçili sayfa yeniden açılan menüde okunur.
  if (HESAP_SAYFALARI.has(id)) dugme = await hesapMenusu(page, etiket);
  assert.equal(await dugme.getAttribute('aria-current'), 'page');
  if (HESAP_SAYFALARI.has(id)) await page.keyboard.press('Escape');
}

const yoneticiRaporunuAc = (page) => sayfayiAc(page, 'yonetici-raporu', 'Yönetici Raporu');

export async function ayarAnahtari(page) {
  await ayarBolumu(page, 'Görev ve takvim');
  const anahtar = page.getByRole('switch', { name: 'Tamamlanan ve kapatılanları göster' });
  await anahtar.click();
  assert.equal(await anahtar.getAttribute('aria-checked'), 'true');
  const iz = anahtar.locator('.switch-track');
  await karsitligiDogrula(iz, 'Açık anahtarın izi karttan ayrılmalı', 3);
  await karsitligiDogrula(iz, 'Ayar anahtarının düğmesi seçili izden ayrılmalı', 3, { kural: 'anahtar-dugmesi' });
  const bozucular = [
    '.switch-track::after { background: transparent !important; box-shadow: none !important; }',
    '.switch-track::after { visibility: hidden !important; }'
  ];
  for (const content of bozucular) {
    const kural = await page.addStyleTag({ content });
    try {
      await assert.rejects(karsitligiDogrula(iz, 'Görünmeyen anahtar', 3, { kural: 'anahtar-dugmesi' }), /Görünmeyen anahtar/);
    } finally {
      await kural.evaluate((el) => el.remove());
    }
  }
}

export async function ustCubuk(page) {
  const bar = page.locator('.topbar');
  const bilgin = page.locator('button.rota-assistant-launcher');
  await bilgin.waitFor();
  const logo = bar.locator('.topbar-company-logo img');
  await page.waitForFunction(() => document.querySelector('.topbar-company-logo img')?.naturalWidth > 0);
  assert.equal(await page.getByAltText('Kurum logosu').count(), 1);
  await alanIcineSigiyor(bar, logo);
  await page.locator('.data-refresh-control .data-refresh-label').filter({ hasText: /Son güncelleme/ }).waitFor();
  const yan = page.locator('.sidebar');
  const kenarKarsitligi = () => yan.evaluate((el) => getComputedStyle(el).getPropertyValue('--control-border').trim());
  const yuksek = await kenarKarsitligi();
  const panel = bar.getByRole('dialog', { name: 'Bildirimler' });
  const zil = bar.locator('.schedule-request-toggle');
  // Bilgin düğmesi klavye sırasında aramadan hemen sonradır.
  await page.locator('.sidebar .cmd-trigger').focus();
  await tabIleOdaklan(page, bilgin);
  const odak = { kural: 'odak', yuzey: '.sidebar' };
  await karsitligiDogrula(bilgin, 'Bilgin odak halkası görünür olmalı', 3, odak);
  const odakKutusu = await bilgin.boundingBox();
  const { width, height } = page.viewportSize();
  const x = Math.max(0, Math.floor(odakKutusu.x - 5)), y = Math.max(0, Math.floor(odakKutusu.y - 5));
  const clip = { x, y, width: Math.min(width, Math.ceil(odakKutusu.x + odakKutusu.width + 5)) - x,
    height: Math.min(height, Math.ceil(odakKutusu.y + odakKutusu.height + 5)) - y };
  const cizilmis = await page.screenshot({ clip, animations: 'disabled' });
  const bozucu = await page.addStyleTag({ content: '.assistant-launcher { outline-style: none !important; }' });
  try {
    await assert.rejects(karsitligiDogrula(bilgin, 'Görünmeyen odak halkası', 3, odak), /Görünmeyen odak halkası/);
    const halkasiz = await page.screenshot({ clip, animations: 'disabled' });
    assert.ok(!cizilmis.equals(halkasiz), 'Odak halkası gerçek görüntüde çizilmeli.');
  } finally {
    await bozucu.evaluate((el) => el.remove());
  }
  const nokta = zil.locator('.schedule-action-dot');
  await karsitligiDogrula(nokta, 'Bekleyen karar göstergesi görünür olmalı', 3);
  await zil.hover();
  await karsitligiDogrula(nokta, 'Bekleyen karar göstergesi üzerine gelince görünür kalmalı', 3);
  await zil.click();
  await panel.getByText('Sentetik talep sahibi · Sentetik kabul görevi 1', { exact: true }).waitFor();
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
  const künye = bar.locator('.topbar-project-name');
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
  await (await hesapMenusu(page, 'Açık temaya geç')).tap();
  await page.locator('body.theme-light').waitFor();
}

/** Daraltılmış rayda bütün simgeler ve avatar aynı düşey eksendedir. */
async function rayEkseniOrtada(page) {
  await page.locator('.sidebar .assistant-launcher .assistant-mark').waitFor();
  const sapan = await page.locator('.sidebar').evaluate((yan) => {
    const orta = (el) => { const r = el.getBoundingClientRect(); return r.left + r.width / 2; };
    const eksen = orta(yan);
    return ['.cmd-trigger svg', '.assistant-mark', '.nav-item svg', '.user-chip .avatar', '.sidebar-pin-button, .sidebar-compact-menu']
      .flatMap((secici) => {
        const simgeler = [...yan.querySelectorAll(secici)].filter(el => el.getClientRects().length);
        return simgeler.length ? simgeler.map(el => [secici, el]) : [[secici, null]];
      })
      .filter(([, el]) => !el || Math.abs(orta(el) - eksen) > 1)
      .map(([secici, el]) => `${secici}: ${el ? (orta(el) - eksen).toFixed(1) : 'yok'}`);
  });
  assert.deepEqual(sapan, [], 'Ray simgeleri ortalı olmalı.');
}

export async function klavyeRayi(page) {
  const yan = page.locator('.sidebar');
  await rayEkseniOrtada(page);
  assert.ok(await yan.locator('.user-chip-copy').isHidden());
  const avatarSatiri = await yan.locator('.user-chip').boundingBox();
  assert.ok(avatarSatiri.height <= 41, 'Gizli kullanıcı bilgisi avatar satırını büyütmemeli.');
  const calisma = yan.locator('.sidebar-workspace-context button');
  await calisma.locator('span svg').waitFor();
  await yan.hover();
  const hesap = yan.locator('.user-chip');
  const ad = hesap.locator('.user-chip-copy');
  // Klavyeden gelen odağın işaretçi ayrılırken korunmasını gerçek Tab ile sınar.
  await hesap.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await page.mouse.move(600, 100);
  assert.ok(await ad.isVisible(), 'Fare ayrıldığında odaklanmış hesap düğmesinin adı görünür kalmalı.');
  assert.ok(await hesap.evaluate((el) => document.activeElement === el), 'Klavye odağı hesap düğmesinde kalmalı.');
  // Açık menü odağı alır; ray menünün altından daralıp düğmeyi kaydırmaz.
  await page.keyboard.press('Enter');
  await page.getByRole('menu', { name: 'Hesap menüsü' }).waitFor();
  await kareyiBekle(page);
  assert.ok(await ad.isVisible(), 'Hesap menüsü açıkken ray daralmamalı.');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.activeElement?.matches('.user-chip'));
  await page.locator('.topbar .data-refresh-control').focus();
  await ad.waitFor({ state: 'hidden' });
}

export async function darGorevler(page) {
  const suzgec = page.locator('.quick-filter').filter({ hasText: 'Geciken' });
  await suzgec.evaluate((el) => el.scrollIntoView({ inline: 'center', block: 'nearest' }));
  await erisVeTikla(page, suzgec);
  assert.equal(await suzgec.getAttribute('aria-pressed'), 'true');
  await erisVeTikla(page, page.locator('.column-menu > summary'));
  const menu = page.locator('.column-menu-pop');
  await alanIcineSigiyor(page.locator('.app'), menu);
  const sutun = suzgecHunisi(page.locator('.tbl thead'), 'Etiket');
  await sutun.waitFor({ state: 'attached' });
  await erisVeTikla(page, menu.getByText('Etiket', { exact: true }));
  await sutun.waitFor({ state: 'detached' });
}

export async function kisaTakvim(page) {
  const alan = page.locator('.calendar-scroll');
  // İşi olan ilk günün numarası: tıklanınca günün işleri açılır.
  const gunNumarasi = alan.locator('.cal-cell.has-tasks .dnum').first();
  const nokta = await tekerlekleUlas(page, gunNumarasi);
  // Yalnız isabet sınaması değil: gerçek tıklama gün ayrıntısını açmalıdır.
  await page.mouse.click(nokta.x, nokta.y);
  const gunPenceresi = page.getByRole('dialog', { name: /işleri$/ });
  await gunPenceresi.waitFor();
  await page.keyboard.press('Escape');
  await gunPenceresi.waitFor({ state: 'hidden' });
  const gun = await gunNumarasi.boundingBox();
  const baslik = await alan.locator('.cal-head').boundingBox();
  const pencere = await alan.boundingBox();
  assert.ok(gun && baslik && pencere.y + pencere.height > baslik.y + baslik.height + 24,
    'Yapışkan hafta başlığı en az bir gün satırının görünür bölümünü bırakmalı.');
  const buyuk = page.getByRole('button', { name: 'Büyük gün kutuları', exact: true });
  await erisVeTikla(page, buyuk);
  assert.equal(await buyuk.getAttribute('aria-pressed'), 'true');
}

// "Tarihe git" paneli gövdeye taşınır (portal); klavye sırası yine de Takvim
// araç çubuğunu izlemelidir: geri sekme tetikleyiciye, son düğmeden ileri
// sekme "Bugün" düğmesine gider ve panel her iki durumda kapanır.
export async function takvimTarihKlavyesi(page) {
  const tetik = page.getByRole('button', { name: 'Tarihe git', exact: true });
  const panel = page.getByRole('dialog', { name: 'Bir tarihe atla', exact: true });
  const panelde = () => page.waitForFunction(() => document.activeElement?.closest('[role="dialog"][aria-label="Bir tarihe atla"]'));
  await tetik.focus();
  await page.keyboard.press('Enter');
  await panel.waitFor();
  await panelde();
  await page.keyboard.press('Tab');
  assert.ok(await panel.isVisible(), 'Panel içindeki sekme paneli kapatmamalı.');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  await panel.waitFor({ state: 'hidden' });
  assert.ok(await tetik.evaluate((el) => document.activeElement === el), 'İlk denetimden geri sekme tetikleyiciye dönmeli.');

  await page.keyboard.press('Enter');
  await panel.waitFor();
  await panelde();
  const seciciDugmesi = panel.getByRole('button', { name: 'Takvimden tarih seç' });
  const secici = page.getByRole('dialog', { name: 'Tarih seçici', exact: true });
  await seciciDugmesi.focus();
  await page.keyboard.press('Enter');
  await secici.getByRole('button', { name: 'Önceki ay' }).focus();
  await page.keyboard.press('Shift+Tab');
  await secici.waitFor({ state: 'hidden' });
  assert.ok(await seciciDugmesi.evaluate((el) => document.activeElement === el));
  await page.keyboard.press('Enter');
  await secici.getByRole('button', { name: 'Bugün', exact: true }).focus();
  await page.keyboard.press('Tab');
  await secici.waitFor({ state: 'hidden' });
  assert.ok(await panel.getByRole('button', { name: 'İptal' }).evaluate((el) => document.activeElement === el));
  await page.keyboard.press('Tab');
  assert.ok(await panel.getByRole('button', { name: 'Git', exact: true }).evaluate((el) => document.activeElement === el));

  await panel.getByRole('button').last().focus();
  await page.keyboard.press('Tab');
  await panel.waitFor({ state: 'hidden' });
  assert.ok(await tetik.evaluate((el) => document.activeElement === el.nextElementSibling
    && el.nextElementSibling.textContent.trim() === 'Bugün'), 'Son düğmeden ileri sekme "Bugün" düğmesine geçmeli.');

  // Yeniden çizimde tetikleyici sekme sırasından çıkarsa ardındaki Takvim denetimi kullanılır.
  await tetik.focus();
  await page.keyboard.press('Enter');
  await panelde();
  await tetik.evaluate((el) => { el.disabled = true; });
  try {
    await panel.getByRole('button').last().focus();
    await page.keyboard.press('Tab');
    await panel.waitFor({ state: 'hidden' });
    assert.ok(await tetik.evaluate((el) => document.activeElement === el.nextElementSibling));
  } finally {
    await tetik.evaluate((el) => { el.disabled = false; });
  }
}

// Gövdeye taşınan Tarihe git paneli araç çubuğunun üstünde çizilir: araç
// çubuğuyla çakışan bölgede tarih girişine gerçek işaretçiyle tıklanabilir.
export async function takvimTarihPaneliIsaretci(page) {
  const tetik = page.getByRole('button', { name: 'Tarihe git', exact: true });
  const panel = page.getByRole('dialog', { name: 'Bir tarihe atla', exact: true });
  await erisVeTikla(page, tetik);
  await panel.waitFor();
  const geometri = () => panel.evaluate((el) => {
    const p = el.getBoundingClientRect();
    const cakisan = [...document.querySelectorAll('.calendar-toolbar')]
      .some((t) => { const r = t.getBoundingClientRect(); return r.bottom > p.top + 2 && r.top < p.bottom && r.right > p.left && r.left < p.right; });
    const ust = Math.min(p.bottom - 2, p.top + 12);
    const noktalar = [0.15, 0.5, 0.85].map((x) => document.elementFromPoint(p.left + p.width * x, ust));
    return { cakisan, ustte: noktalar.every((n) => n && el.contains(n)) };
  });
  const { cakisan, ustte } = await geometri();
  assert.ok(cakisan, 'Sınama, panelin araç çubuğuyla çakıştığı yerleşimde yapılmalı.');
  assert.ok(ustte, 'Panelin üst bölgesi araç çubuğunun arkasında kalmamalı.');
  const giris = panel.locator('input').first();
  await giris.click();
  assert.ok(await giris.evaluate((el) => document.activeElement === el), 'Tarih girişi gerçek tıklamayla odak almalı.');
  // Olumsuz denetim: panel katmanı kaldırılırsa araç çubuğu üstte kalır ve sınama bunu yakalar.
  const kural = await page.addStyleTag({ content: '.col-filter-pop.calendar-jump-popover { z-index: auto !important; }' });
  try {
    assert.equal((await geometri()).ustte, false, 'Katmansız panel sınamada yakalanmalı.');
  } finally {
    await kural.evaluate((el) => el.remove());
  }
  await page.keyboard.press('Escape');

  await page.setViewportSize({ width: 820, height: 320 });
  await erisVeTikla(page, tetik);
  await panel.waitFor();
  const icerik = page.locator('.content-takvim');
  const kaydirma = await icerik.evaluate((el) => el.scrollHeight - el.clientHeight);
  assert.ok(kaydirma > 0, 'Kısa Takvim ekranının kaydırma payı olmalı.');
  await icerik.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  assert.equal(await isaretciNoktasi(tetik), null, 'Kaydırma tetikleyiciyi görünür alandan çıkarmalı.');
  await panel.waitFor({ state: 'hidden' });
}

// Dar Ayarlar: altı bölümün her denetimi yatay kaydırma olmadan bütünüyle
// görünür; bir denetimin asgari genişliği yüzeyi genişletmez.
export async function ayarlarDarTasmaz(page) {
  const yuzey = page.locator('.settings');
  const bolumler = yuzey.getByRole('tablist', { name: 'Ayar bölümleri' }).getByRole('tab');
  await bolumler.first().waitFor();
  const adlar = await bolumler.allTextContents();
  assert.equal(adlar.length, 6, 'Ayarlar altı bölüm göstermeli.');
  for (const ad of adlar) {
    await ayarBolumu(page, ad);
    const sonuc = await yuzey.evaluate((el) => {
      const kaydirici = el.closest('.main-scroll, .content, main') || document.scrollingElement;
      const tasan = [...el.querySelectorAll('.settings-body :is(button, select, input)')]
        .filter((d) => d.getClientRects().length)
        .filter((d) => { const r = d.getBoundingClientRect(); return r.right > innerWidth + 0.5 || r.left < -0.5; })
        .map((d) => (d.textContent || d.getAttribute('aria-label') || d.tagName).trim().slice(0, 24));
      return { tasan, yatay: kaydirici.scrollWidth - kaydirici.clientWidth, yuzey: el.scrollWidth - el.clientWidth };
    });
    assert.deepEqual(sonuc.tasan, [], `${ad} denetimleri ekrana sığmalı: ${sonuc.tasan.join(', ')}`);
    assert.ok(sonuc.yuzey <= 1 && sonuc.yatay <= 1, `${ad} yatay kaydırma gerektirmemeli (${sonuc.yuzey}px / ${sonuc.yatay}px).`);
  }
  const gorunum = await ayarBolumu(page, 'Görünüm');
  for (const ad of ['Açık', 'Koyu']) await gorunum.getByRole('button', { name: ad, exact: true }).waitFor();
  const yazi = gorunum.locator('.set-row').filter({ has: page.getByText('Yazı tipi boyutu', { exact: true }) });
  for (const ad of ['Küçük', 'Normal', 'Büyük', 'Çok büyük']) {
    await alanIcineSigiyor(yazi, yazi.getByRole('button', { name: ad, exact: true }));
  }
}

/** Ayarlar bölümünü adıyla açar ve görünen paneli döndürür. */
async function ayarBolumu(page, ad) {
  const sekme = page.getByRole('tab', { name: ad, exact: true });
  await sekme.click();
  assert.equal(await sekme.getAttribute('aria-selected'), 'true');
  const panel = page.getByRole('tabpanel', { name: ad, exact: true });
  await panel.waitFor();
  return panel;
}

// Çalışma alanının kendi yatay taşması: `.app` ve `.main` taşmayı keser,
// `.content` sayfayı kaydırır; bu yüzden belge taşması 0 iken çalışma alanı
// yatay kayabilir. Gantt ve tablo gibi amaçlanan iç kaydırıcılar kendi
// içlerinde kırptığından bu ölçüte katılmaz.
export function calismaAlaniTasmasi(page) {
  return page.evaluate(() => {
    const alan = document.querySelector('.main .content');
    return alan ? Math.max(0, alan.scrollWidth - alan.clientWidth) : 0;
  });
}

// Ölçümün kendisini sınar: taşan sentetik içerik yakalanır, yalnız iç
// kaydırıcısı taşan içerik çalışma alanı taşması sayılmaz.
export async function yatayTasmaOlcumu(page) {
  assert.equal(await calismaAlaniTasmasi(page), 0, 'Olağan sayfada çalışma alanı yatay kaymamalı.');
  const ekle = (icKaydirici) => page.evaluate((kaydirici) => {
    const kutu = document.createElement('div');
    kutu.dataset.sentetikTasma = '1';
    const icerik = document.createElement('div');
    icerik.style.cssText = 'width:4000px;height:20px';
    kutu.append(icerik);
    if (kaydirici) kutu.style.cssText = 'overflow:auto;max-width:100%';
    document.querySelector('.main .content').appendChild(kutu);
  }, icKaydirici);
  const temizle = () => page.evaluate(() => document.querySelectorAll('[data-sentetik-tasma]').forEach((el) => el.remove()));
  await ekle(true);
  assert.equal(await calismaAlaniTasmasi(page), 0, 'Yalnız iç kaydırıcının taşması çalışma alanı taşması sayılmamalı.');
  await temizle();
  await ekle(false);
  assert.ok(await calismaAlaniTasmasi(page) > 1000, 'Taşan çalışma alanı ölçümde yakalanmalı.');
  const belge = await page.evaluate(() => document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth);
  assert.equal(belge, 0, 'Belge taşması bu durumda 0 kalır; ayrı ölçüt bu yüzden gereklidir.');
  await temizle();
}

export async function darRapor(page) {
  // Her rapor sayfasında ölçü ve bulgu dar ekranda kesilmeden okunur; bileşenler tek sütuna iner.
  const secim = page.getByRole('group', { name: 'Rapor sayfası' });
  for (const ad of ['Teslim', 'Risk', 'Projeler', 'Genel']) {
    await secim.getByRole('button', { name: ad, exact: true }).click();
    await page.locator('.widget-board .widget').first().waitFor();
    const sorunlar = await page.evaluate(() => {
      const kesik = [...document.querySelectorAll('.widget-head :is(h3, p), .number-card :is(b, span)')]
        .filter((el) => getComputedStyle(el).overflow !== 'visible' && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1));
      const sol = new Set([...document.querySelectorAll('.widget')].map((el) => Math.round(el.getBoundingClientRect().left)));
      return { kesik: kesik.map((el) => el.textContent), sutun: sol.size };
    });
    assert.deepEqual(sorunlar, { kesik: [], sutun: 1 }, `${ad} sayfası dar ekranda okunabilmeli.`);
  }
  await sayfayiAc(page, 'ozet', 'Ana sayfa');
  await page.locator('.board-head').getByRole('button', { name: 'Ekibim' }).click();
  const kart = page.locator('[data-widget="projects"]');
  const tablo = kart.locator('table');
  await tablo.waitFor();
  for (const width of [390, 490, 510]) {
    await page.setViewportSize({ width, height: 844 });
    const olcum = await tablo.evaluate((el) => {
      const kenarlar = (satir) => Array.from(satir.cells, (hucre) => hucre.getBoundingClientRect().right);
      return {
        tasma: el.getBoundingClientRect().right - el.closest('[data-widget]').getBoundingClientRect().right,
        basliklar: Array.from(el.tHead.rows[0].cells, (hucre) => hucre.textContent.trim()),
        baslik: kenarlar(el.tHead.rows[0]),
        satirlar: Array.from(el.tBodies[0].rows, kenarlar)
      };
    });
    assert.ok(olcum.satirlar.length, 'Proje tablosunda değerler bulunmalı.');
    assert.deepEqual(olcum.basliklar, ['Proje', 'İlerleme', 'Geciken'], 'Dar kartta beklenen sütunlar çizilmeli.');
    assert.ok(olcum.tasma <= 0, 'Proje sütunları dar karta sığmalı.');
    for (const satir of olcum.satirlar) assert.deepEqual(satir, olcum.baslik, 'Başlıkla değerler aynı sütun izlerini paylaşmalı.');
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
  const proje = suzgecHunisi(page.locator('.tbl'), 'Proje');
  await proje.click();
  const panel = page.locator('.col-filter-pop');
  const secenek = panel.getByRole('checkbox').first();
  assert.equal(await secenek.evaluate((el) => getComputedStyle(el).appearance), 'auto');
  await page.keyboard.press('Tab');
  const odak = panel.locator(':focus-visible');
  assert.equal(await odak.count(), 1, 'Klavye odağı süzgeç panelinin içinde olmalı.');
  assert.ok(await isaretciNoktasi(odak), 'Odaklanan süzgeç denetimi görünür olmalı.');
  await karsitligiDogrula(odak, 'Süzgecin klavye odak halkası görünür olmalı', 3, { kural: 'odak' });
}

async function isaretciNoktasi(hedef) {
  return hedef.evaluate((el) => {
    const { left, right, top, bottom } = el.getBoundingClientRect();
    const x1 = Math.max(0, left), x2 = Math.min(innerWidth, right);
    const y1 = Math.max(0, top), y2 = Math.min(innerHeight, bottom);
    if (x1 >= x2 || y1 >= y2) return null;
    for (const y of [(y1 + y2) / 2, y1 + 2, y2 - 2]) {
      for (const x of [(x1 + x2) / 2, x1 + 4, x2 - 4]) {
        if (x >= x1 && x < x2 && y >= y1 && y < y2 && el.contains(document.elementFromPoint(x, y))) return { x, y };
      }
    }
    return null;
  });
}

async function kareyiBekle(page) {
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
}

/*
 * Tekerlek planı: hedefin kaydırılabilir ataları dıştan içe sırayla ele alınır
 * (ör. dış çalışma alanı, sonra iç takvim ızgarası). Hedefi henüz tam
 * göstermeyen ve o yönde kaydırma payı kalan İLK düzey seçilir; adım, hedefin
 * o düzeyin görünür ortasına uzaklığıdır ve kalan paya göre kırpılır. Böylece
 * adım hedefe yaklaştıkça küçülür ve arama hedefin iki yanında gidip gelmez.
 * İşaretçi, tekerlek olayını gerçekten o düzeyin alacağı bir noktaya konur
 * (içteki başka bir kaydırıcının üstüne değil).
 */
function tekerlekPlani(el, deneme) {
  const kaydirilabilir = (n) => /(auto|scroll|overlay)/.test(getComputedStyle(n).overflowY) && n.scrollHeight > n.clientHeight + 1;
  const payVar = (n, yon) => (yon > 0 ? n.scrollTop + n.clientHeight < n.scrollHeight - 1 : n.scrollTop > 0);
  const zincir = [];
  for (let n = el.parentElement; n; n = n.parentElement) if (kaydirilabilir(n)) zincir.unshift(n);
  if (!zincir.length) return null;
  const r = el.getBoundingClientRect();
  let ust = { top: 0, bottom: innerHeight, left: 0, right: innerWidth };
  const duzeyler = zincir.map((n) => {
    const b = n.getBoundingClientRect();
    ust = { top: Math.max(b.top, ust.top), bottom: Math.min(b.bottom, ust.bottom), left: Math.max(b.left, ust.left), right: Math.min(b.right, ust.right) };
    return { n, gorunur: ust };
  });
  const adim = ({ n, gorunur }) => {
    const yukseklik = gorunur.bottom - gorunur.top;
    if (yukseklik <= 8) return 0;
    let fark = r.height > yukseklik - 16 ? r.top - (gorunur.top + 8) : (r.top + r.bottom) / 2 - (gorunur.top + gorunur.bottom) / 2;
    const pay = fark > 0 ? n.scrollHeight - n.clientHeight - n.scrollTop : -n.scrollTop;
    fark = fark > 0 ? Math.min(fark, pay) : Math.max(fark, pay);
    return Math.trunc(fark);
  };
  const tamGorunur = ({ gorunur }) => r.top >= gorunur.top - 1 && r.bottom <= gorunur.bottom + 1;
  const isaretci = ({ n, gorunur }, yon) => {
    const xs = [0.5, 0.25, 0.75, 0.1, 0.9].map((k) => gorunur.left + (gorunur.right - gorunur.left) * k);
    const ys = [0.5, 0.25, 0.75, 0.1, 0.9].map((k) => gorunur.top + (gorunur.bottom - gorunur.top) * k);
    for (const y of ys) {
      for (const x of xs) {
        let alici = document.elementFromPoint(x, y);
        while (alici && !(kaydirilabilir(alici) && payVar(alici, yon))) alici = alici.parentElement;
        if (alici === n) return { x, y };
      }
    }
    return null;
  };
  // Önce hedefi tam göstermeyen düzeyler (dıştan içe); hiçbiri yoksa hedef
  // yapışkan bir başlığın altında kalmıştır: en içteki düzey ortalanır.
  const adaylar = new Set([...duzeyler.filter((d) => !tamGorunur(d)), duzeyler.at(-1)]);
  for (const duzey of adaylar) {
    const fark = adim(duzey);
    if (!fark) continue;
    const nokta = isaretci(duzey, Math.sign(fark));
    if (nokta) return { ...nokta, fark };
  }
  // Ortada bir yapışkan şerit varsa, merkezin iki yanında artan aralıklarla dene.
  const katsayi = [-0.25, 0.25, -0.5, 0.5, -0.75, 0.75][deneme];
  if (!katsayi) return null;
  for (const duzey of [...duzeyler].reverse()) {
    const { n, gorunur } = duzey;
    const istenen = (gorunur.bottom - gorunur.top) * katsayi;
    const fark = Math.trunc(Math.max(-n.scrollTop, Math.min(istenen, n.scrollHeight - n.clientHeight - n.scrollTop)));
    const nokta = fark && isaretci(duzey, Math.sign(fark));
    if (nokta) return { ...nokta, fark, yoklama: true };
  }
  return { yoklama: true };
}

/*
 * Tekerlekten sonra hedefin kaydırılabilir atalarının konumu oturana dek
 * beklenir: art arda üç karede değişmeyen scrollTop (en fazla 1,5 sn). Yük
 * altında tekerlek olayı birkaç karede işlenir; iki kare beklemek yetmezse bir
 * sonraki plan eski konumdan hesaplanır ve arama hedefin iki yanında gidip
 * gelir. Bekleme yalnız ölçüm zamanlamasını değiştirir, ulaşılabilirlik
 * ölçütünü gevşetmez.
 */
async function kaydirmaninOturmasiniBekle(hedef) {
  await hedef.evaluate((el) => new Promise((done) => {
    const zincir = [];
    for (let n = el.parentElement; n; n = n.parentElement) zincir.push(n);
    zincir.push(document.scrollingElement);
    const konum = () => zincir.map((n) => n.scrollTop).join(',');
    const bitis = performance.now() + 1500;
    let onceki = konum();
    let sabit = 0;
    const kare = () => {
      const simdi = konum();
      sabit = simdi === onceki ? sabit + 1 : 0;
      onceki = simdi;
      if (sabit >= 3 || performance.now() > bitis) done();
      else requestAnimationFrame(kare);
    };
    requestAnimationFrame(kare);
  }));
}

async function tekerlekleUlas(page, hedef) {
  await hedef.waitFor({ state: 'attached' });
  let yoklama = 0;
  for (let i = 0; i < 16; i++) {
    const nokta = await isaretciNoktasi(hedef);
    if (nokta) return nokta;
    const plan = await hedef.evaluate(tekerlekPlani, yoklama);
    if (!plan) break;
    if (plan.yoklama) yoklama++;
    if (!plan.fark) continue;
    await page.mouse.move(plan.x, plan.y);
    await page.mouse.wheel(0, plan.fark);
    await kaydirmaninOturmasiniBekle(hedef);
  }
  // Plan kalmadıysa son bir kez ölçülür: son tekerlek hedefi göstermiş olabilir.
  const nokta = await isaretciNoktasi(hedef);
  if (nokta) return nokta;
  throw new Error(`Tekerlekle işaretçi hedefine ulaşılamadı: ${hedef}.`);
}

async function erisVeTikla(page, hedef) {
  const nokta = await tekerlekleUlas(page, hedef);
  await page.mouse.click(nokta.x, nokta.y);
}

/** Sütunun süzgeç hunisi; adın kendisi sıralar. */
export function suzgecHunisi(kok, sutun) {
  return kok.getByRole('button', { name: new RegExp(`^${sutun} sütununu süz`) });
}

async function gorevAyrintisi(page) {
  await page.getByRole('dialog', { name: 'Görev ayrıntısı', exact: true }).waitFor();
}

export async function kisaGorevTablosu(page) {
  const satir = page.locator('.tasks-table tbody tr').first();
  await erisVeTikla(page, satir);
  await gorevAyrintisi(page);
}

export async function kisaHareketler(page) {
  await page.getByRole('tab', { name: 'Görev Hareketleri' }).click();
  const gorev = page.locator('.activity-row .activity-task').first();
  await erisVeTikla(page, gorev);
  const gecmis = page.getByRole('dialog', { name: /geçmişi$/u });
  await gecmis.getByRole('button', { name: 'Görevi aç' }).click();
  await gorevAyrintisi(page);
}

export async function kisaEkip(page) {
  await page.getByRole('textbox', { name: 'Personel ara' }).fill('Ahmet');
  const kisi = page.locator('.team-page table .team-person-button').filter({ hasText: /Ahmet/ }).first();
  await erisVeTikla(page, kisi);
  assert.equal(await kisi.getAttribute('aria-expanded'), 'true');
  const ozet = page.getByRole('complementary', { name: 'Kişi özeti' }).or(page.getByRole('dialog'));
  await ozet.filter({ hasText: /Ahmet/ }).waitFor();
}

export async function kisaKanban(page) {
  const kart = page.locator('.kanban-col[data-stage="todo"] .k-card').first();
  await erisVeTikla(page, kart);
  await gorevAyrintisi(page);
}

export async function darKanbanBasligi(page) {
  const baslik = (ad) => page.locator('.kanban-col-head').filter({ has: page.getByRole('heading', { name: new RegExp(`^${ad}`) }) });
  const devam = baslik('Devam ediyor');
  assert.ok(await devam.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), 'Dar sütunun başlığı taşmamalı.');
  const geciken = devam.locator('.kanban-late');
  assert.match(await geciken.getAttribute('title'), /geciken/, 'Geciken sayısının anlamı dar sütunda da okunmalı.');
  for (const kart of await page.locator('.k-card').all()) {
    assert.ok(await kart.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), 'Dar kartın içeriği kartı aşmamalı.');
  }
  const sirala = devam.locator('.kanban-sort-toggle');
  const yon = await sirala.getAttribute('aria-label');
  await erisVeTikla(page, sirala);
  assert.notEqual(await sirala.getAttribute('aria-label'), yon, 'Sıralama yönü gerçek tıklamayla değişmeli.');
}

export async function kisaProjeSecimi(page) {
  const ilk = page.locator('.project-table .project-name').first();
  await erisVeTikla(page, ilk);
  await page.locator('.project-overview').waitFor();
  await page.locator('.content').getByRole('button', { name: 'Projeler', exact: true }).click();
  await ilk.waitFor();
  await page.setViewportSize({ width: 1024, height: 520 });
  await kareyiBekle(page);
  await erisVeTikla(page, page.locator('.project-table .project-name').last());
  await page.locator('.project-overview').waitFor();
  await page.locator('.content').getByRole('button', { name: 'Projeler', exact: true }).click();
  await page.setViewportSize({ width: 320, height: 700 });
  const tablo = page.locator('.project-scroll');
  await tablo.waitFor();
  await alanIcineSigiyor(page.locator('.content'), page.getByRole('textbox', { name: 'Proje ara' }));
  assert.ok(await page.locator('.content').evaluate((el) => el.scrollWidth <= el.clientWidth + 1), 'Dar ekranda sayfa yana kaymamalı; geniş tablo kendi içinde kayar.');
  await erisVeTikla(page, ilk);
  await page.locator('.project-overview').waitFor();
}

export async function takvimKayarSecim(page) {
  const secim = page.locator('.calendar-toolbar .plan-view-switch');
  const duzen = (ad) => secim.getByRole('button', { name: ad, exact: true });
  for (const ad of ['Plan', 'Termin']) {
    await duzen(ad).click();
    assert.equal(await duzen(ad).getAttribute('aria-pressed'), 'true');
    await karsitligiDogrula(duzen(ad), 'Seçili Takvim düzeninin çizgisi ayrışmalı', 3, { kural: 'ic-cizgi' });
  }
  const kural = await page.addStyleTag({ content: '.calendar-toolbar .seg button.active { box-shadow: none !important; }' });
  try {
    assert.equal(await denetimKarsitligi(duzen('Termin'), { kural: 'ic-cizgi' }), 1);
  } finally {
    await kural.evaluate((el) => el.remove());
  }
}

export async function kisaGantt(page) {
  const gorev = page.locator('.gantt-row[aria-selected] .gantt-name').first();
  await erisVeTikla(page, gorev);
  await page.locator('.gantt-row.is-selected').waitFor();
  await page.keyboard.press('Enter');
  await gorevAyrintisi(page);
}

export async function kisaDagilimAgaci(page) {
  await projeSec(page);
  const dallar = page.locator('.wbs-row[data-row]');
  const dal = page.locator('.wbs-row[aria-expanded="true"] .plan-fold').first();
  await dal.waitFor();
  const acikSatirlar = await dallar.count();
  assert.ok(acikSatirlar > 1, 'Ağaçta sınanacak bir alt dal bulunmalı.');
  await erisVeTikla(page, dal);
  assert.ok(await dallar.count() < acikSatirlar, 'Dal işaretçiyle daraltılabilmeli.');
}

export async function kisaRaporFiltresi(page) {
  await erisVeTikla(page, page.getByRole('radio', { name: 'Özel', exact: true }));
  await karsitligiDogrula(page.locator('.date-range-hint'), 'Eksik tarih aralığı uyarısı okunmalı', 4.5, { kural: 'metin' });
  for (const [ad, deger] of [['Aralık başlangıcı', '04/11/2026'], ['Aralık bitişi', '05/11/2026']]) {
    const tarih = page.getByRole('textbox', { name: ad });
    await erisVeTikla(page, tarih);
    await tarih.fill(deger);
    await page.keyboard.press('Tab');
  }
  await page.locator('.date-range-summary').filter({ hasText: '2026-11-04 – 2026-11-05 ·' }).waitFor();
  const sifirla = page.getByRole('button', { name: 'Filtreleri Temizle', exact: true });
  await erisVeTikla(page, sifirla);
  assert.equal(await page.getByRole('radio', { name: 'Tümü', exact: true }).getAttribute('aria-checked'), 'true');
}

export async function kisaTarihSecici(page) {
  const tetikleyici = page.getByRole('button', { name: 'Tarihe git' });
  await tetikleyici.tap();
  const panel = page.getByRole('dialog', { name: 'Bir tarihe atla' });
  const ay = page.getByRole('combobox', { name: 'Ay', exact: true });
  const yil = page.getByRole('combobox', { name: 'Yıl', exact: true });
  assert.equal(await ay.inputValue(), '11');
  assert.equal(await yil.inputValue(), '2026');
  await panel.getByRole('button', { name: 'Sonraki ay' }).tap();
  await panel.waitFor({ state: 'hidden' });
  assert.equal(await ay.inputValue(), '0');
  assert.equal(await yil.inputValue(), '2027');
  assert.ok(await tetikleyici.evaluate((el) => document.activeElement === el), 'Tarih seçilince odak Takvim denetimine dönmeli.');
}

export async function kisaDisaAktarma(page) {
  const menu = page.locator('.topbar .export-menu > summary');
  await menu.click();
  const panel = page.locator('.export-menu-pop');
  const csv = panel.getByRole('button', { name: /Görev listesi/ });
  const [dosya] = await Promise.all([page.waitForEvent('download'), erisVeTikla(page, csv)]);
  await csvIndirmesiniDogrula(dosya);
}

export async function csvIndirmesiniDogrula(dosya) {
  assert.match(dosya.suggestedFilename(), /_Gorevler\.csv$/);
  assert.equal(await dosya.failure(), null, 'CSV indirmesi tamamlanmalı.');
}

export async function kisaBildirimler(page) {
  const zil = page.locator('.schedule-request-toggle');
  const menu = page.locator('.topbar .export-menu');
  await menu.locator('summary').click();
  assert.equal(await menu.getAttribute('open'), '');
  await zil.click();
  assert.equal(await menu.getAttribute('open'), null);
  const panel = page.getByRole('dialog', { name: 'Bildirimler' });
  assert.equal(await panel.locator('.schedule-request-card').count(), 8);
  const indirilenler = [];
  const indirildi = (dosya) => indirilenler.push(dosya.suggestedFilename());
  page.on('download', indirildi);
  try {
    await erisVeTikla(page, panel.locator('.schedule-request-card').first());
    await page.locator('.schedule-modal-layer [role="dialog"]').waitFor();
    assert.deepEqual(indirilenler, []);
  } finally {
    page.off('download', indirildi);
  }
  await page.keyboard.press('Escape');
  await zil.click();
  await erisVeTikla(page, panel.getByRole('button', { name: /Tüm talepleri gör/ }));
  await page.locator('.content-talepler').waitFor();
}

export async function kisaBilgin(page) {
  await page.locator('button.rota-assistant-launcher').click();
  const panel = page.locator('.rota-assistant');
  await panel.locator('textarea').fill('Sentetik kabul iletisi');
  const gonder = panel.getByRole('button', { name: /^Gönder/ });
  const akis = '**/ai/assistant/turns';
  const metin = 'Sentetik yanıt. '.repeat(130).trim();
  const ikinciYanit = 'Aynı konuşmadaki ikinci sentetik yanıt.';
  const konusmaKimligi = '6f1c2d3e-4a5b-4c6d-8e7f-001122334455';
  let sira = 0;
  await page.route(akis, (route) => {
    const { turnId, message, mode } = route.request().postDataJSON();
    const yanit = sira === 0 ? metin : ikinciYanit;
    const kullaniciSirasi = sira * 2 + 1;
    sira += 1;
    const zaman = '2026-11-05T09:00:00.000Z';
    const conversation = { id: konusmaKimligi, title: 'Sentetik konuşma', createdAt: zaman, updatedAt: zaman, messageCount: kullaniciSirasi };
    const userMessage = { id: crypto.randomUUID(), sequence: kullaniciSirasi, role: 'user', content: message,
      turnId, replyToId: null, mode: null, finishReason: null, createdAt: zaman, length: message.length };
    const assistantMessage = { id: crypto.randomUUID(), sequence: kullaniciSirasi + 1, role: 'assistant', turnId: null,
      replyToId: userMessage.id, mode, finishReason: 'stop', createdAt: zaman, length: yanit.length };
    const olaylar = [
      ['accepted', { v: 1, conversation, userMessage, mode, replay: false, context: { trimmed: false, omittedMessages: 0 } }],
      ['delta', { text: yanit }],
      ['done', { conversation: { ...conversation, messageCount: assistantMessage.sequence }, assistantMessage, replayed: false }]
    ];
    return route.fulfill({
      headers: { 'content-type': 'text/event-stream', 'x-mergen-rota-assistant-protocol': '1' },
      body: olaylar.map(([ad, veri]) => 'event: ' + ad + '\ndata: ' + JSON.stringify(veri) + '\n\n').join('')
    });
  }, { times: 2 });
  const istekBekle = () => page.waitForRequest((req) => req.method() === 'POST' && new URL(req.url()).pathname.endsWith('/ai/assistant/turns'));
  const [istek] = await Promise.all([istekBekle(), erisVeTikla(page, gonder)]);
  assert.match(istek.postData(), /Sentetik kabul iletisi/);
  const thread = panel.locator('.rota-assistant-thread');
  await thread.getByText(metin, { exact: true }).waitFor({ state: 'attached' });
  await page.waitForFunction(() => !document.querySelector('.rota-assistant-answer[aria-busy]'));
  await panel.locator('textarea').fill('İkinci sentetik ileti\n'.repeat(8).trim());
  await kareyiBekle(page);
  const sutun = panel.locator('.rota-assistant-main');
  assert.ok(await sutun.evaluate((el) => el.scrollHeight > el.clientHeight), 'Kısa Bilgin panelinde yazma alanı alt kenarı aşmalı.');
  await thread.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await sutun.evaluate((el) => { el.scrollTop = 0; });
  const nokta = await isaretciNoktasi(thread);
  assert.ok(nokta, 'Konuşma akışı görünür olmalı.');
  await page.mouse.move(nokta.x, nokta.y);
  await page.mouse.wheel(0, 350);
  await page.waitForFunction(() => document.querySelector('.rota-assistant-main').scrollTop > 0);
  const gonderNoktasi = await isaretciNoktasi(gonder);
  assert.ok(gonderNoktasi, 'Konuşmanın sınırındaki tekerlek girdisi Gönder düğmesini göstermeli.');
  const [ikinci] = await Promise.all([istekBekle(), page.mouse.click(gonderNoktasi.x, gonderNoktasi.y)]);
  assert.match(ikinci.postData(), /İkinci sentetik ileti/);
  assert.equal(ikinci.postDataJSON().conversationId, konusmaKimligi);
  await thread.getByText(ikinciYanit, { exact: true }).waitFor({ state: 'visible' });
  await page.waitForFunction(() => !document.querySelector('.rota-assistant-answer[aria-busy]'));
}

export async function ustCubukDenetimleri(page) {
  const baslik = page.getByRole('heading', { level: 1 });
  const yenile = page.locator('.data-refresh-control');
  await alanIcineSigiyor(page.locator('.topbar'), yenile);
  await alanIcineSigiyor(yenile, yenile.locator('svg'));
  assert.ok(await baslik.evaluate((el) => el.clientWidth > 0 && Boolean(el.textContent)));
  await yenile.tap();
  await page.locator('.data-refresh-status').filter({ hasText: /^(Güncellendi |Veriler güncellendi)/ }).waitFor();
}

// Yenileme yanıtını sınama bitene kadar bekletir; bırakma işlevini döndürür.
async function yenilemeyiBeklet(page) {
  let birak;
  const bekle = new Promise((done) => { birak = done; });
  await page.route('**/api/mergen-rota/snapshot', async (route) => { await bekle; await route.fallback(); });
  return async () => { birak(); await page.waitForFunction(() => document.querySelector('.data-refresh-control')?.getAttribute('aria-busy') === 'false'); };
}

async function yenilemeyiBaslat(page) {
  const dugme = page.locator('.topbar .data-refresh-control');
  const dokunmatik = await page.evaluate(() => navigator.maxTouchPoints > 0);
  await (dokunmatik ? dugme.tap() : dugme.click());
  await page.waitForFunction(() => document.querySelector('.data-refresh-control')?.getAttribute('aria-busy') === 'true');
}

// Hareket azaltılmışken yenileme: istek sürerken ve tamamlanınca durum,
// canlandırmaya bağlı olmadan görünür. Veri güncelken geniş görünümde yalnız
// simge vardır, son güncelleme zamanı ipucundadır; yenileme sürerken ve bitince
// etiket açılır. Dar görünümde durum balonu belirir.
export async function yenilemeDurumuGorunur(page) {
  const dar = page.viewportSize().width <= 760;
  const dugme = page.locator('.topbar .data-refresh-control');
  const etiket = dugme.locator('.data-refresh-label');
  const balon = page.locator('.topbar .data-refresh-status');
  const gorunur = (konum) => konum.evaluate((el) => {
    const gorunum = getComputedStyle(el);
    if (gorunum.clipPath !== 'none' || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    let sol = 0, sag = innerWidth, ust = 0, alt = innerHeight;
    // Durum balonu işaretçi almaz; kırpan ataların iç alanlarını geometriyle ölç.
    for (let ata = el; ata; ata = ata.parentElement) {
      const stil = getComputedStyle(ata);
      if (stil.display === 'inline' || (stil.overflowX === 'visible' && stil.overflowY === 'visible')) continue;
      const r = ata.getBoundingClientRect();
      const sx = ata.offsetWidth ? r.width / ata.offsetWidth : 1;
      const sy = ata.offsetHeight ? r.height / ata.offsetHeight : 1;
      if (stil.overflowX !== 'visible') {
        const x = r.left + ata.clientLeft * sx;
        sol = Math.max(sol, x);
        sag = Math.min(sag, x + ata.clientWidth * sx);
      }
      if (stil.overflowY !== 'visible') {
        const y = r.top + ata.clientTop * sy;
        ust = Math.max(ust, y);
        alt = Math.min(alt, y + ata.clientHeight * sy);
      }
    }
    const metin = document.createRange();
    // Kapsayıcı içindeki doğrudan metin saat veya durumdur; önek ayrıca ölçülür.
    const parcalar = [...el.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim())
      .flatMap((node) => {
        metin.selectNodeContents(node);
        return [...metin.getClientRects()];
      });
    // Range kutusu font ölçülerini içerir; satır kutusu daha kısa olabilir.
    const satirYuksekligi = parseFloat(gorunum.lineHeight) * (Number(gorunum.zoom) || 1);
    return parcalar.length > 0 && parcalar.every((r) => {
      const fontPayi = Math.max(0, (r.height - satirYuksekligi) / 2) || 0;
      return r.left >= sol - 1 && r.right <= sag + 1 && r.top + fontPayi >= ust - 1 && r.bottom - fontPayi <= alt + 1;
    });
  });
  await etiket.filter({ hasText: /^Son güncelleme / }).waitFor();
  const eskiSaat = (await etiket.textContent()).trim().replace(/^Son güncelleme /, '');
  if (!dar) {
    assert.equal(await gorunur(etiket), false, 'Veri güncelken üst çubukta yalnız simge görünmeli.');
    assert.ok((await dugme.getAttribute('title')).includes(eskiSaat), 'Son güncelleme zamanı ipucunda okunmalı.');
  }
  const birak = await yenilemeyiBeklet(page);
  // Yalnız duvar saatini değiştir; otomatik yenileme zamanlayıcısını çalıştırma.
  await page.clock.setSystemTime(new Date('2026-11-05T09:02:05Z'));
  assert.equal((await etiket.textContent()).trim(), `Son güncelleme ${eskiSaat}`);
  await yenilemeyiBaslat(page);
  const durum = dar ? balon : etiket;
  assert.equal((await durum.textContent()).trim(), 'Yenileniyor…');
  const gorunurluguDogrula = async (mesaj) => {
    assert.ok(await gorunur(durum), mesaj);
    const kural = await page.addStyleTag({ content: '.data-refresh-status, .data-refresh-label { transform: translateX(-200vw); }' });
    try {
      assert.equal(await gorunur(durum), false, 'Pencerenin dışındaki durum görünür sayılmamalı.');
    } finally {
      await kural.evaluate((el) => el.remove());
    }
    const serit = await page.addStyleTag({ content: '.data-refresh-status.is-visible, .topbar .data-refresh-control .data-refresh-label { overflow: hidden; max-width: 12px; white-space: nowrap; }' });
    try {
      assert.equal(await gorunur(durum), false, 'Metnin dar bir şeridi okunabilir sayılmamalı.');
    } finally {
      await serit.evaluate((el) => el.remove());
    }
    if (dar) {
      const kirpma = await page.addStyleTag({ content: '.topbar { overflow: hidden; }' });
      try {
        assert.equal(await gorunur(durum), false, 'Üst çubuk tarafından kırpılan durum görünür sayılmamalı.');
      } finally {
        await kirpma.evaluate((el) => el.remove());
      }
    }
  };
  await gorunurluguDogrula('İstek sürerken durum görünür olmalı.');
  assert.equal(await dugme.locator('svg').evaluate((el) => getComputedStyle(el).animationName), 'none',
    'Hareket azaltılmışken simge dönmemeli.');
  // Bekletilen istek sürerken dakika değişir; yazılan saat tamamlanma saatidir.
  await page.clock.setSystemTime(new Date('2026-11-05T09:03:05Z'));
  const yeniSaat = await page.evaluate(() => new Intl.DateTimeFormat('tr-TR', { hour: '2-digit', minute: '2-digit' }).format(new Date()));
  assert.notEqual(yeniSaat, eskiSaat, 'Sınama saati önceki güncellemeden farklı olmalı.');
  await birak();
  const beklenen = `${dar ? 'Güncellendi' : 'Son güncelleme'} ${yeniSaat}`;
  await durum.filter({ hasText: beklenen }).waitFor();
  assert.equal((await durum.textContent()).trim(), beklenen);
  await gorunurluguDogrula('Tamamlanan yenilemenin yeni zamanı görünür olmalı.');
  // Önek yalnız geniş görünümde görünür; orta genişlikte saat tek başına kalır.
  if (!dar) assert.equal(await gorunur(etiket.locator('.data-refresh-label-prefix')), page.viewportSize().width >= 1180);
  const kural = await page.addStyleTag({ content: '.topbar { opacity: 0 !important; }' });
  try {
    assert.equal(await gorunur(durum), false, 'Saydam bir atanın içindeki durum görünür sayılmamalı.');
  } finally {
    await kural.evaluate((el) => el.remove());
  }
  await page.unroute('**/api/mergen-rota/snapshot');
}

export async function mobilYenilemeHatasi(page) {
  const ileti = 'Sentetik yenileme başarısız. Veri kaynağına ulaşılamadı; kısa süre sonra yeniden deneyin.';
  await page.route('**/api/mergen-rota/snapshot', (route) => route.fulfill({
    status: 503, json: { error: { code: 'DATABASE_UNAVAILABLE', message: ileti } }
  }));
  const balon = page.locator('.topbar .data-refresh-status');
  const dugme = page.locator('.topbar .data-refresh-control');
  await dugme.tap();
  await balon.filter({ hasText: ileti }).waitFor();
  assert.equal(await dugme.getAttribute('aria-busy'), 'false');
  await alanIcineSigiyor(page.locator('.topbar'), balon);
  await karsitligiDogrula(balon, 'Mobil hata metni mavi zeminde okunmalı', 4.5, { kural: 'metin' });

  await page.locator('.schedule-request-toggle').tap();
  const panel = page.getByRole('dialog', { name: 'Bildirimler' });
  await panel.locator('.schedule-request-card').first().waitFor();
  // Balon normalde işaretçiyi tutmaz. Bu sınama, çakışmada panelin gerçekten üstte boyandığını da ölçer.
  const kural = await page.addStyleTag({ content: '.data-refresh-status.is-visible { pointer-events: auto !important; }' });
  try {
    const sonuc = await panel.evaluate((el) => {
      const p = el.getBoundingClientRect();
      const b = document.querySelector('.data-refresh-status').getBoundingClientRect();
      const sol = Math.max(p.left, b.left), sag = Math.min(p.right, b.right);
      const ust = Math.max(p.top, b.top), alt = Math.min(p.bottom, b.bottom);
      const cakisir = sag > sol && alt > ust;
      return { cakisir, onde: cakisir && el.contains(document.elementFromPoint((sol + sag) / 2, (ust + alt) / 2)) };
    });
    assert.deepEqual(sonuc, { cakisir: true, onde: true });
  } finally {
    await kural.evaluate((el) => el.remove());
  }
}

export async function ozelVurguBildirimKarsitligi(page) {
  await page.locator('.schedule-request-toggle').click();
  const kart = page.getByRole('dialog', { name: 'Bildirimler' }).locator('.schedule-request-card').first();
  await kart.hover();
  await karsitligiDogrula(kart.getByText('Yeni', { exact: true }), 'Özel renkli Yeni etiketi okunmalı', 4.5, { kural: 'metin' });
  await karsitligiDogrula(kart.locator(':scope > span:not(.request-status)'), 'Özel renkli bildirim ayrıntısı okunmalı', 4.5, { kural: 'metin' });
}

export async function saklananVurguSecimi(page, { senaryo }) {
  const secili = page.locator('.accent-dots [aria-pressed="true"]');
  await secili.waitFor();
  assert.equal(await secili.getAttribute('title'), senaryo.beklenenVurgu);
  assert.equal(await page.locator('.accent-dots button').count(), senaryo.beklenenVurgu === 'Özel renk' ? 8 : 7);
}

// Açılış salınımı sayfaya girişte başlar; gezinme onu beklemeden olayları kaydet.
export function pusulaAcilisiniKaydet(context) {
  return context.addInitScript(() => {
    window.pusulaAcilisOlaylari = [];
    for (const type of ['animationstart', 'animationend']) {
      document.addEventListener(type, (event) => {
        if (event.animationName === 'brand-mark-find-north' && event.target.matches('.sidebar .brand-mark-needle')) {
          window.pusulaAcilisOlaylari.push(type);
        }
      });
    }
  });
}

export async function pusulaYenilemeSonrasiDurur(page) {
  const igne = page.locator('.sidebar .brand-mark-needle');
  const calisan = () => igne.evaluate((el) => el.getAnimations({ subtree: true }).filter((a) => a.playState === 'running').length);
  await page.waitForFunction(() => window.pusulaAcilisOlaylari.includes('animationend'), null, { timeout: 6000 });
  assert.deepEqual(await page.evaluate(() => window.pusulaAcilisOlaylari), ['animationstart', 'animationend']);
  const birak = await yenilemeyiBeklet(page);
  await yenilemeyiBaslat(page);
  assert.ok(await calisan() > 0, 'Yenileme sürerken iğne salınmalı.');
  await birak();
  for (let i = 0; i < 5; i++) {
    await page.waitForTimeout(450);
    assert.equal(await calisan(), 0, 'Yenileme bittikten sonra iğne durağan kalmalı.');
    const yon = await igne.locator('.brand-mark-needle-seek').evaluate((el) => {
      const { b, d } = el.ownerSVGElement.getCTM().inverse().multiply(el.getCTM());
      return { yatay: -b, dikey: -d };
    });
    assert.ok(Math.abs(yon.yatay) < 1e-3 && yon.dikey < 0, 'Çizilen iğne kuzeyi göstermeli.');
  }
  assert.deepEqual(await page.evaluate(() => window.pusulaAcilisOlaylari), ['animationstart', 'animationend']);
  await page.unroute('**/api/mergen-rota/snapshot');
}

export async function seciciYenidenBoyutlanir(page) {
  const dugme = page.locator('.sidebar-workspace-context .searchable-select-trigger');
  const panel = page.locator('.searchable-select-panel');
  await page.waitForFunction(() => document.querySelector('.topbar-company-logo img')?.naturalWidth > 0);
  await dugme.click();
  const oge = panel.getByRole('option', { name: /Altyapı/ }).first();
  await oge.hover();
  assert.equal(await oge.getAttribute('data-active'), 'true');
  await page.keyboard.press('ArrowDown');
  assert.equal(await panel.locator('.is-active').count(), 1);
  assert.equal(await oge.getAttribute('data-active'), 'false');
  assert.equal(await oge.evaluate((el) => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)');
  for (const width of [760, 650, 761]) {
    await page.setViewportSize({ width, height: 850 });
    await page.waitForFunction((dar) => Boolean(document.querySelector('.sidebar-company-logo img')) === dar, width <= 760);
    await page.waitForFunction(() => {
      const el = document.querySelector('.sidebar-workspace-context .searchable-select-trigger');
      const { x, y, width, height } = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    }, undefined, { timeout: 2000 });
    await kareyiBekle(page);
    assert.ok(await isaretciNoktasi(oge), `Açık seçenek ${width} px genişliğe geçince tıklanabilir kalmalı.`);
    const kutu = await dugme.boundingBox();
    await page.mouse.click(kutu.x + kutu.width / 2, kutu.y + kutu.height / 2);
    await panel.waitFor({ state: 'hidden' });
    await dugme.click();
  }
  await page.waitForFunction(() => document.activeElement?.matches('.searchable-select-search input'));
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'hidden' });
}

export async function mobilMenuTekrar(page) {
  const menu = page.locator('.sidebar-compact-menu');
  await rayEkseniOrtada(page);
  await menu.tap();
  const projeler = page.locator('.sidebar .nav').getByRole('button', { name: 'Projeler', exact: true });
  const nav = page.locator('.sidebar .nav');
  const cdp = await page.context().newCDPSession(page);
  try {
    for (let i = 0; i < 6 && !await isaretciNoktasi(projeler); i++) {
      const { x, y, width, height } = await nav.boundingBox();
      const dokunmaX = Math.round(x + width / 2);
      const alt = Math.floor(Math.min(y + height, page.viewportSize().height) - 8);
      const ust = Math.ceil(Math.max(y, 0) + 6);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: dokunmaX, y: alt }] });
      for (let j = 1; j <= 5; j++) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: dokunmaX, y: Math.round(alt - (alt - ust) * j / 5) }] });
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await kareyiBekle(page);
    }
  } finally {
    await cdp.detach();
  }
  const nokta = await isaretciNoktasi(projeler);
  assert.ok(nokta, 'Projeler menüde kaydırarak bulunabilmeli.');
  await projeler.tap();
  await page.locator('.content-wbs').waitFor();
  assert.equal(await menu.getAttribute('aria-expanded'), 'false');
  const tetikleyici = await isaretciNoktasi(menu);
  assert.ok(tetikleyici, 'Daralan menünün düğmesi ters kaydırma olmadan görünmeli.');
  await page.touchscreen.tap(tetikleyici.x, tetikleyici.y);
  assert.equal(await menu.getAttribute('aria-expanded'), 'true');
}

export async function yakinPenceredeBaslik(page) {
  await projeSec(page);
  const baslik = page.locator('.topbar h1');
  for (const width of [1280, 1281, 1310, 1366]) {
    await page.setViewportSize({ width, height: 850 });
    const genislik = await baslik.evaluate((el) => ({ gorunen: el.clientWidth, gereken: el.scrollWidth }));
    assert.ok(genislik.gorunen > 0 && genislik.gorunen >= genislik.gereken, 'Seçili projenin yanında sayfa başlığı okunabilmeli.');
  }
}

export async function onbellektekiLogo(page, { url, logo }) {
  const adres = new URL('api/mergen-rota/company-logo', url).href;
  const bozuk = '<svg xmlns="http://www.w3.org/2000/svg"';
  writeFileSync(logo, bozuk);
  try {
    // Uygulama bağlanmadan önce Chromium önbelleğine bozuk 200 yanıtını koyar.
    await page.goto(new URL('kabul-logo-kaynagi', url).href);
    const [yanit, bozukGorsel] = await Promise.all([
      page.waitForResponse(adres),
      page.evaluate((src) => new Promise((done) => {
        const img = new Image();
        img.onload = () => done(false);
        img.onerror = () => done(true);
        img.src = src;
      }), adres)
    ]);
    assert.equal(bozukGorsel, true);
    assert.equal(yanit.status(), 200);
    assert.match(yanit.headers()['cache-control'], /public, max-age=300/);
    writeFileSync(logo, SENTETIK_LOGO);

    await page.addInitScript((ilkAdres) => {
      window.addEventListener('error', (event) => {
        if (event.target instanceof HTMLImageElement && event.target.src === ilkAdres
          && event.target.alt === 'Kurum logosu') document.documentElement.dataset.logoCozulemedi = 'true';
      }, true);
    }, adres);
    await Promise.all([
      page.waitForResponse((res) => res.url().startsWith(adres + '?') && res.status() === 200),
      page.goto(url)
    ]);
    await page.waitForFunction(() => document.querySelector('.topbar-company-logo img')?.naturalWidth > 0
      && document.documentElement.dataset.logoCozulemedi === 'true');
    assert.equal(await page.getByAltText('Kurum logosu').count(), 1);
  } finally {
    rmSync(logo, { force: true });
  }
}

export async function tabloVeRehberKarsitligi(page) {
  // İşareti tarayıcı çizer: dolgu rengi ölçülür, üç durumun çizimi karşılaştırılır.
  const secim = page.getByRole('checkbox', { name: 'Sayfadaki görevleri seç' });
  const cizim = async () => { await page.mouse.move(page.viewportSize().width / 2, 10); return secim.screenshot(); };
  const bos = await cizim();
  await page.locator('.tbl tbody .tasks-select-box').first().check();
  assert.equal(await secim.evaluate((el) => el.indeterminate), true);
  await karsitligiDogrula(secim, 'Seçim kutusunun dolgusu başlıkta görünür kalmalı', 3, { kural: 'secim', yuzey: 'th' });
  const karisik = await cizim();
  await secim.check();
  const tam = await cizim();
  assert.ok(!bos.equals(karisik) && !karisik.equals(tam) && !bos.equals(tam), 'Boş, karışık ve tam seçim birbirinden ayırt edilmeli.');

  const proje = suzgecHunisi(page.locator('.tbl'), 'Proje');
  await proje.click();
  const suzgec = page.locator('.col-filter-pop');
  await suzgec.getByRole('checkbox').first().check();
  await suzgec.getByRole('button', { name: 'Uygula', exact: true }).click();
  await proje.click();
  await suzgec.getByRole('button', { name: /Artan/ }).click();
  assert.equal(await page.locator('.tbl').getByRole('columnheader').filter({ has: suzgecHunisi(page, 'Proje') }).getAttribute('aria-sort'), 'ascending');
  await proje.hover();
  await karsitligiDogrula(proje, 'Sıralı sütunda etkin süzgeç işareti görünür kalmalı', 3, { kural: 'metin' });

  if (await page.locator('body.theme-dark').count()) {
    await proje.click();
    await suzgec.getByRole('button', { name: 'Temizle', exact: true }).click();
    for (const durum of ['progress', 'done']) {
      const rozet = page.locator(`.tasks-table tbody .status-pill.status-${durum}`).first();
      await page.mouse.move(page.viewportSize().width / 2, 10);
      await karsitligiDogrula(rozet, 'Durum rozeti okunabilmeli', 4.5, { kural: 'metin' });
      await rozet.hover();
      await karsitligiDogrula(rozet, 'Üzerine gelinen durum rozeti okunabilmeli', 4.5, { kural: 'metin' });
    }
  }

  await sayfayiAc(page, 'yardim', 'Kullanım Rehberi');
  const sekmeler = page.locator('.help-page-switch').getByRole('tab');
  await sekmeler.nth(1).click();
  const secili = page.locator('.help-page-switch [aria-selected="true"]');
  await karsitligiDogrula(secili, 'Rehberde seçili bölümün çizgisi görünür olmalı', 3, { kural: 'ic-cizgi' });
  // Olumsuz denetimler: saydam, zeminle aynı renkli veya hiç olmayan çizgi geçemez.
  const bozucular = [
    '.help-page-switch button.active { box-shadow: inset 0 0 0 1px transparent !important; }',
    '.help-page-switch button.active { box-shadow: inset 0 0 0 1px var(--segment-thumb) !important; }',
    '.help-page-switch button.active { box-shadow: none !important; }'
  ];
  for (const content of bozucular) {
    const kural = await page.addStyleTag({ content });
    try {
      await assert.rejects(karsitligiDogrula(secili, 'Görünmeyen seçim çizgisi', 3, { kural: 'ic-cizgi' }), /Görünmeyen seçim çizgisi/);
    } finally {
      await kural.evaluate((el) => el.remove());
    }
  }
}

export async function yonetimOdakHalkasi(page) {
  await page.getByRole('tab', { name: 'Performans', exact: true }).click();
  const tablo = page.getByRole('table', { name: 'Yavaş işlemler' });
  await tablo.getByText('Sentetik işlem').waitFor();
  const sirala = tablo.locator('thead button').first();
  await tabIleOdaklan(page, sirala);
  const secenek = { kural: 'odak', yuzey: 'th' };
  await karsitligiDogrula(sirala, 'Tablo başlığında sıralama odağı görünür olmalı', 3, secenek);
  const kural = await page.addStyleTag({ content: '.col-th-btn:focus-visible { opacity: .15 !important; }' });
  try {
    assert.ok(await denetimKarsitligi(sirala, secenek) < 3, 'Kısmen saydam halka karşıtlığı sağlamamalı.');
  } finally {
    await kural.evaluate((el) => el.remove());
  }
  const sutun = tablo.getByRole('columnheader').first();
  await page.keyboard.press('Enter');
  assert.equal(await sutun.getAttribute('aria-sort'), 'ascending');
  await page.keyboard.press('Enter');
  assert.equal(await sutun.getAttribute('aria-sort'), 'descending');
}

export async function gezinmeIsaretciDenetimi(page) {
  const cdp = await page.context().newCDPSession(page);
  try {
    const { root } = await cdp.send('DOM.getDocument');
    for (const [ad, sayacli] of [['Plan', true], ['Ana sayfa', false]]) {
      const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: `.nav-item[aria-label="${ad}"]` });
      const { nodes: [dugme] } = await cdp.send('Accessibility.getPartialAXTree', { nodeId, fetchRelatives: false });
      assert.equal(dugme.name.value, ad);
      if (sayacli) assert.match(dugme.description?.value, /Toplam \d+/);
      else assert.equal(dugme.description, undefined);
    }
  } finally {
    await cdp.detach();
  }
  const kural = await page.addStyleTag({
    content: '.sidebar .nav-item[aria-label="Plan"] { pointer-events: none; }'
  });
  const context = page.context();
  context.setDefaultTimeout(900);
  try {
    await assert.rejects(sayfayiAc(page, 'veri', 'Liste'), /intercepts pointer events/);
    assert.equal(await page.locator('.app').getAttribute('data-view'), 'ozet');
  } finally {
    context.setDefaultTimeout(8000);
    await kural.evaluate((el) => el.remove());
  }
  await sayfayiAc(page, 'veri', 'Liste');
}

export async function darTakvimOdakVeKonum(page) {
  const eskiBoyut = page.viewportSize();
  const filtre = page.locator('.calendar-toolbar .task-org-overflow > summary');
  for (const [width, height] of [[390, 844], [844, 390]]) {
    await page.setViewportSize({ width, height });
    await filtre.click();
    await kareyiBekle(page);
    const secimler = page.locator('.calendar-toolbar .task-org-overflow-panel .searchable-select-trigger');
    const gorunen = await secimler.evaluateAll((dugmeler) => dugmeler.map((dugme) => {
      const r = dugme.getBoundingClientRect();
      return dugme.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
    }));
    assert.deepEqual(gorunen, [true, true, true], 'Kurumsal seçicileri yan menü veya yapışkan gün başlığı örtmemeli.');
    await filtre.click();
  }
  await page.setViewportSize(eskiBoyut);
  await kareyiBekle(page);
  const tetik = page.getByRole('button', { name: 'Tarihe git', exact: true });
  const panel = page.getByRole('dialog', { name: 'Bir tarihe atla', exact: true });
  const secici = page.getByRole('dialog', { name: 'Tarih seçici', exact: true });
  await tetik.focus();
  await page.keyboard.press('Enter');
  await panel.getByRole('button', { name: 'Takvimden tarih seç' }).click();
  await secici.waitFor();
  const { computePopoverPlacement } = await import('../src/components/searchableSelectPlacement.js');
  const capayiOlc = () => panel.locator('.date-input-shell').evaluate((el) => {
    const { left, top, bottom, width } = el.getBoundingClientRect();
    return { anchor: { left, top, bottom, width }, viewport: { width: innerWidth, height: innerHeight } };
  });
  const onceki = await capayiOlc();
  await page.setViewportSize({ width: 600, height: 680 });
  await kareyiBekle(page);
  const { anchor, viewport } = await capayiOlc();
  assert.notEqual(anchor.left, onceki.anchor.left, 'Yeniden boyutlandırma tarih alanını taşımalı.');
  const beklenen = computePopoverPlacement(anchor, viewport);
  const konum = await secici.boundingBox();
  assert.ok(Math.abs(konum.x - beklenen.left) <= 1, 'İç seçici yeni tarih alanına yatayda hizalanmalı.');
  const dikeyFark = beklenen.openUp
    ? konum.y + konum.height - (viewport.height - beklenen.bottom)
    : konum.y - beklenen.top;
  assert.ok(Math.abs(dikeyFark) <= 1, 'İç seçicinin açıldığı kenar tarih alanına hizalanmalı.');

  for (const icSeciciAcik of [false, true]) {
    await page.keyboard.press('Escape');
    if (await panel.isVisible()) await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 820, height: 320 });
    const alan = page.locator('.content-takvim');
    await alan.evaluate((el) => { el.scrollTop = 0; });
    await erisVeTikla(page, tetik);
    await panel.waitFor();
    if (icSeciciAcik) {
      await panel.getByRole('button', { name: 'Takvimden tarih seç' }).click();
      await secici.waitFor();
    }
    const kaydirma = await alan.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
      return el.scrollTop;
    });
    await panel.waitFor({ state: 'hidden' });
    await secici.waitFor({ state: 'hidden' });
    const izgara = page.getByRole('region', { name: 'Takvim ızgarası' });
    assert.ok(await isaretciNoktasi(izgara), 'Takvim ızgarasının bir bölümü görünür kalmalı.');
    assert.ok(await izgara.evaluate((el) => document.activeElement === el), 'Odak görünür Takvim ızgarasına geçmeli.');
    assert.equal(await alan.evaluate((el) => el.scrollTop), kaydirma, 'Odak devri kaydırma yerini korumalı.');
  }
}

export async function darBildirimHatasi(page) {
  await page.route('**/api/mergen-rota/snapshot', (route) => route.fulfill({
    status: 503, json: { error: { code: 'REQUEST_FAILED', message: 'Sentetik yenileme hatası' } }
  }));
  await page.locator('.data-refresh-control').click();
  await page.locator('.persistence-status.is-error').waitFor();
  const zil = page.locator('.schedule-request-toggle');
  await zil.click();
  const altEylem = page.getByRole('button', { name: /Tüm talepleri gör/ });
  await erisVeTikla(page, altEylem);
  await page.locator('.content-talepler').waitFor();
  const tekrar = page.locator('.persistence-status.is-error').getByRole('button', { name: /yeniden/i });
  assert.ok(await isaretciNoktasi(tekrar), 'Panel kapanınca yenileme yeniden denenebilmeli.');
}

export async function darDisaAktarmaHatasi(page) {
  const menu = page.locator('.topbar .export-menu > summary');
  await menu.click();
  const panel = page.locator('.export-menu-pop');
  await page.evaluate(() => {
    const uret = URL.createObjectURL;
    URL.createObjectURL = () => {
      URL.createObjectURL = uret;
      throw new Error('Sentetik dışa aktarma hatası');
    };
  });
  const excel = panel.getByRole('button', { name: /Excel çalışma kitabı/ });
  await erisVeTikla(page, excel);
  const uyari = panel.getByRole('alert');
  await uyari.waitFor();
  assert.ok(await isaretciNoktasi(uyari), 'Dışa aktarma hatası kaydırmadan okunabilmeli.');
  await page.keyboard.press('Escape');
  assert.ok(await menu.evaluate((el) => document.activeElement === el), 'Escape odağı dışa aktarma düğmesine döndürmeli.');
  await menu.click();
  await excel.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await kareyiBekle(page);
  const erisilebilirYukseklik = await excel.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const x = (r.left + r.right) / 2;
    let yukseklik = 0;
    for (let y = Math.max(0, Math.ceil(r.top)); y < Math.min(innerHeight, r.bottom); y++) {
      if (el.contains(document.elementFromPoint(x, y))) yukseklik++;
    }
    return { yukseklik, gereken: Math.min(24, Math.floor(r.height)) };
  });
  assert.ok(erisilebilirYukseklik.gereken > 0 && erisilebilirYukseklik.yukseklik >= erisilebilirYukseklik.gereken,
    'Uyarı kaydırılınca yeniden deneme düğmesinin erişilebilir alanı korunmalı.');
  const nokta = await isaretciNoktasi(excel.locator('strong'));
  assert.ok(nokta, 'Excel düğmesinin başlığı uyarı altında kalmamalı.');
  const [dosya] = await Promise.all([page.waitForEvent('download'), page.mouse.click(nokta.x, nokta.y)]);
  assert.match(dosya.suggestedFilename(), /_Raporu\.xlsx$/);
  assert.equal(await dosya.failure(), null, 'Hata sonrasında Excel yeniden indirilebilmeli.');

  await menu.focus();
  await page.keyboard.press('Enter');
  const csv = panel.getByRole('button', { name: /Görev listesi/ });
  for (let adim = 0; adim < 3; adim++) await page.keyboard.press('Tab');
  assert.ok(await csv.evaluate((el) => el === document.activeElement));
  await page.evaluate(() => {
    const uret = URL.createObjectURL;
    URL.createObjectURL = () => {
      URL.createObjectURL = uret;
      throw new Error('Sentetik dışa aktarma hatası');
    };
  });
  await page.keyboard.press('Enter');
  await uyari.waitFor();
  const odak = panel.locator(':focus');
  assert.equal(await odak.count(), 1);
  assert.ok(await isaretciNoktasi(odak), 'Dışa aktarma hatasından sonra klavye odağı görünür olmalı.');
  for (let adim = 0; adim < 3 && !(await csv.evaluate((el) => el === document.activeElement)); adim++) {
    await page.keyboard.press('Tab');
  }
  assert.ok(await csv.evaluate((el) => el === document.activeElement), 'Menüyü kapatmadan CSV eylemine dönülebilmeli.');
  const [csvDosyasi] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Enter')]);
  await csvIndirmesiniDogrula(csvDosyasi);
}

export async function zorunluRenkSecimIsaretleri(page) {
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ forcedColors: 'active', colorScheme });
    const sistemRengi = await page.evaluate(() => {
      const button = document.createElement('button');
      button.style.color = 'ButtonText';
      document.body.append(button);
      const renk = getComputedStyle(button).color;
      button.remove();
      return renk;
    });
    const etkin = page.locator('.sidebar .nav-item[aria-current="page"]');
    const pasif = page.locator('.sidebar .nav-item:not([aria-current])').first();
    for (const oge of [etkin, pasif]) {
      assert.equal(await oge.locator('.nav-icon').evaluate((el) => getComputedStyle(el).stroke), sistemRengi);
    }
    assert.deepEqual(await etkin.evaluate((el) => {
      const isaret = getComputedStyle(el, '::before');
      return [
        isaret.borderInlineStartStyle, isaret.borderInlineStartColor,
        !['none', 'normal'].includes(isaret.content) && isaret.display !== 'none'
          && isaret.visibility === 'visible' && parseFloat(isaret.height) > 0
          && parseFloat(isaret.borderInlineStartWidth) > 0
      ];
    }), ['solid', sistemRengi, true], 'Etkin gezinme işareti gerçekten çizilmeli.');
    await page.locator('.sidebar').hover();
    await projeSec(page);
    await page.locator('.sidebar-workspace-context .searchable-select-trigger').click();
    const secili = page.getByRole('option', { selected: true }).locator('.searchable-select-option-check');
    assert.equal(await secili.evaluate((el) => getComputedStyle(el).stroke), sistemRengi);
    await page.keyboard.press('Escape');
  }
}

async function raporStudyosunda(page, url, denetle, { kaynaklar = false } = {}) {
  const { withStudioStack } = await import('../test/helpers/executiveStudioHarness.mjs');
  const { generateStudioDraft, loadStudioOptions, saveStudioDraft } = await import('../src/server/ai/report/reportStudioService.js');
  return withStudioStack({}, async ({ deps: temel }) => {
    // 4I-E1: ek kaynak uçları gerçek hizmet ve gerçek sınırlı çıkarıcıyla, aynı saat ve bayraklarla yanıtlanır.
    const deps = kaynaklar ? { ...temel, sourcesFlag: () => true } : temel;
    const kaynakUclari = kaynaklar ? await ekKaynakUclari(deps) : null;
    const secenekler = await loadStudioOptions({ deps });
    const taslak = await generateStudioDraft({ deps, body: { yapilandirma: {
      sema: '4i-studyo-1',
      istek: { rapor_turu: 'haftalik', kapsam: { tur: 'ekip', kimlikler: ['tum_ekip'] }, ayrinti: 'standart' },
      yazim: { hedef_kitle: 'ust_yonetim', uslup: 'analitik' },
      sunum: { gorseller: 'temel', kapak: 'koyu' }
    } } });
    const onEk = new URL(url).pathname.slice(0, -1);
    await page.addInitScript((ek) => {
      document.cookie = 'mergen-rota-rapor-studyosu' + encodeURIComponent(ek) + '=enabled; path=/';
    }, onEk);
    await page.route('**/ai/reports/executive/**', async (route) => {
      const istek = route.request();
      const yol = new URL(istek.url()).pathname;
      if (kaynakUclari && yol.includes('/executive/sources')) return kaynakUclari(route, istek, yol);
      if (yol.endsWith('/options')) {
        if (istek.method() !== 'GET') return route.fulfill({ status: 405, headers: { Allow: 'GET' } });
        return route.fulfill({ json: secenekler });
      }
      if (yol.endsWith('/drafts')) return route.fulfill({ json: { taslaklar: [{ kimlik: taslak.kimlik }] } });
      if (yol.endsWith('/drafts/' + taslak.kimlik)) {
        if (istek.method() === 'PATCH') {
          const durum = await saveStudioDraft({ deps, draftId: taslak.kimlik, body: istek.postDataJSON() });
          return route.fulfill({ json: { ok: true, durum } });
        }
        return route.fulfill({ json: { taslak } });
      }
      return route.fallback();
    });
    await page.reload();
    await yoneticiRaporunuAc(page);
    await denetle();
  });
}

/** Ek kaynak uçlarını gerçek hizmete bağlar; hata gövdesi rota katmanındaki içeriksiz biçimle aynıdır. */
async function ekKaynakUclari(deps) {
  const kaynak = await import('../src/server/ai/report/reportSourceService.js');
  const { resetSourceStoreForTests } = await import('../src/server/ai/report/reportSourceStore.js');
  resetSourceStoreForTests();
  const kaynakDeps = { readConfig: deps.readConfig, studioFlag: deps.studioFlag, sourcesFlag: () => true, now: deps.now };
  return async (route, istek, yol) => {
    const oturum = decodeURIComponent(yol.split('/executive/sources/')[1] ?? '');
    try {
      let sonuc;
      if (!oturum && istek.method() === 'POST') sonuc = await kaynak.createReportSourceSession({ deps: kaynakDeps });
      else if (!oturum && istek.method() === 'GET') sonuc = await kaynak.listReportSourceSessions({ deps: kaynakDeps });
      else if (oturum && istek.method() === 'GET') sonuc = await kaynak.readReportSourceSession({ sessionId: oturum, deps: kaynakDeps });
      else if (oturum && istek.method() === 'POST') sonuc = await kaynak.uploadReportSource({ sessionId: oturum, deps: kaynakDeps, readBody: async () => istek.postDataJSON() });
      else if (oturum && istek.method() === 'DELETE') sonuc = await kaynak.deleteReportSource({ sessionId: oturum, body: istek.postDataJSON(), deps: kaynakDeps });
      // 4I-E4B: belge önizlemesi ve kapsam kararı aynı kaynak adresinde PATCH ile yapılır.
      else if (oturum && istek.method() === 'PATCH') sonuc = await kaynak.inspectReportSource({ sessionId: oturum, body: istek.postDataJSON(), deps: kaynakDeps });
      else return route.fulfill({ status: 405, json: { error: { code: 'METHOD', message: 'Desteklenmeyen istek.', details: null } } });
      return route.fulfill({ json: { ok: true, ...sonuc } });
    } catch (error) {
      return route.fulfill({ status: error.status ?? 500, json: { error: { code: error.code, message: error.message, details: error.details ?? null } } });
    }
  };
}

/**
 * 4I-E1 ek kaynak kartı: ek bilgi sayacı ve sınır uyarısı (kırpmadan), klavyeyle dosya alanına ulaşma ve görünür odak,
 * sentetik DOCX/PDF yükleme, belge özeti, klavyeyle kaldırma ve yatay taşma olmaması. Belgeler depodaki sentetik
 * sınama dosyalarıdır.
 */
export async function raporStudyosuEkKaynaklari(page, { url }) {
  await raporStudyosunda(page, url, async () => {
    await page.getByRole('button', { name: /^1\. Yapılandır/ }).click();
    const kart = await kaynakKarti(page);
    await kart.waitFor();
    const not = kart.getByRole('textbox', { name: /Ek bilgi/ });
    const ekBilgi = 'Tedarikçi onayı gecikti; entegrasyon testi Aralık ortasına kaydı.';
    await not.fill(ekBilgi);
    await kart.getByText(`${Array.from(ekBilgi).length}/8.000`, { exact: true }).waitFor();
    await not.focus();
    await page.keyboard.press('Tab');
    const dosya = kart.locator('input[type="file"]');
    assert.ok(await dosya.evaluate((el) => el === document.activeElement), 'Ek bilgiden sonra Tab dosya seçimine geçmeli.');
    const alan = kart.locator('.ers-dropzone');
    assert.notEqual(await alan.evaluate((el) => getComputedStyle(el).outlineStyle), 'none', 'Dosya alanı klavye odağını göstermeli.');
    assert.ok(await isaretciNoktasi(alan), 'Odaklanan dosya alanı görünür olmalı.');
    const ornek = (ad) => fileURLToPath(new URL(`../test/fixtures/report-sources/${ad}`, import.meta.url));
    const wordBelgesi = 'sentetik-rapor-libreoffice.docx';
    const pdfBelgesi = 'sentetik-rapor-chromium.pdf';
    await dosya.setInputFiles([ornek(wordBelgesi), ornek(pdfBelgesi)]);
    const liste = kart.getByRole('list', { name: 'Yüklenen belgeler' });
    await liste.locator(':scope > li').nth(1).waitFor();
    assert.match(await liste.locator(':scope > li').first().textContent(), /karakter/u);
    await liste.getByText(`${wordBelgesi} · Belge 1`, { exact: true }).waitFor();
    await liste.getByText(`${pdfBelgesi} · Belge 2`, { exact: true }).waitFor();
    await kart.getByText(/Belge 2\/5/u).waitFor();
    assert.equal(await calismaAlaniTasmasi(page), 0, 'Ek kaynak kartı çalışma alanını yatay kaydırmamalı.');
    assert.ok(await kart.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), 'Ek kaynak kartı kendi içinde taşmamalı.');
    const olustur = page.getByRole('button', { name: /^(?:Rapor oluştur|Raporu yeniden oluştur)$/u });
    await not.fill('ğ'.repeat(8001));
    await kart.getByRole('status').filter({ hasText: /8\.000/u }).waitFor();
    assert.equal(await not.inputValue(), 'ğ'.repeat(8001), 'Sınırı aşan ek bilgi sessizce kırpılmamalı.');
    assert.equal(await olustur.isDisabled(), true, 'Sınırı aşan ek bilgiyle rapor oluşturulamamalı.');
    await not.fill('Kısa ek bilgi.');
    const kaldir = liste.getByRole('button', { name: `${wordBelgesi}, belge 1, kaldır`, exact: true });
    await kaldir.focus();
    page.once('dialog', (dialog) => dialog.accept());
    await page.keyboard.press('Enter');
    await liste.locator(':scope > li').nth(1).waitFor({ state: 'detached' });
    const kalan = liste.getByRole('button', { name: `${pdfBelgesi}, belge 2, kaldır`, exact: true });
    await page.waitForFunction(() => document.activeElement?.classList.contains('ers-source-remove'));
    assert.ok(await kalan.evaluate((el) => el === document.activeElement), 'Kaldırma sonrası odak kalan belgenin kaldırma düğmesine geçmeli.');
    page.once('dialog', (dialog) => dialog.accept());
    await page.keyboard.press('Enter');
    await liste.waitFor({ state: 'detached' });
    await page.waitForFunction(() => document.activeElement?.type === 'file');
    assert.notEqual(await alan.evaluate((el) => getComputedStyle(el).outlineStyle), 'none', 'Liste boşalınca odak görünür dosya alanına dönmeli.');
    // Kayıtlı formül değeri olmayan sentetik çalışma kitabı: uyarılar belge satırında görünür.
    await dosya.setInputFiles(ornek('sentetik-butce-onbelleksiz.xlsx'));
    await liste.locator('.ers-source-warnings li').first().waitFor();
    // Özet ve üretim isteği belge sayısını kaybetmemeli (ardışık güncellemeler birbirini ezmez).
    await (await raporOzeti(page, 'Ek kaynaklar')).filter({ hasText: '1 belge' }).waitFor();
    await kaynakKarti(page);
    const kalanDakika = Number((await kart.locator('.ers-sources-foot').textContent()).match(/(\d+) dakika sonra silinir/u)?.[1]);
    assert.ok(kalanDakika >= 1 && kalanDakika <= 60, `Kalan süre 60 dakikalık ömrü aşmamalı (${kalanDakika}).`);
    assert.equal(await calismaAlaniTasmasi(page), 0, 'Uyarılı belge satırı yatay taşma üretmemeli.');
    await liste.scrollIntoViewIfNeeded();
  }, { kaynaklar: true });
}

export async function darRaporStudyosuAramasi(page, { url }) {
  await raporStudyosunda(page, url, async () => {
    const ac = page.getByRole('button', { name: 'Bul ve değiştir', exact: true });
    await ac.focus();
    await page.keyboard.press('Enter');
    const arama = page.getByRole('search', { name: 'Bul ve değiştir' });
    const hedef = page.locator('.ers-prose p').filter({ hasText: 'çalışmaları' }).first();
    await hedef.waitFor({ state: 'attached' });
    await arama.getByRole('searchbox').focus();
    // İlk eşleşmenin ekran dışında olduğu bir başlangıç durumu oluştur.
    const scrollerVar = await hedef.evaluate((el) => {
      let ata = el.parentElement;
      while (ata && !/^(auto|scroll)$/.test(getComputedStyle(ata).overflowY)) ata = ata.parentElement;
      if (!ata) return false;
      ata.scrollTop = ata.scrollHeight;
      return true;
    });
    assert.ok(scrollerVar, 'Rapor kaydırma alanı bulunmalı.');
    await kareyiBekle(page);
    assert.equal(await hedef.evaluate((el) => {
      let ata = el.parentElement;
      while (ata && !/^(auto|scroll)$/.test(getComputedStyle(ata).overflowY)) ata = ata.parentElement;
      return Boolean(ata && el.getBoundingClientRect().bottom <= Math.max(0, ata.getBoundingClientRect().top));
    }), true, 'İlk eşleşme aramadan önce kaydırma alanının dışında olmalı.');
    await page.keyboard.insertText('çalışmaları');
    const sayac = arama.locator('.ers-find-count');
    await sayac.filter({ hasText: /^1\/(?:[2-9]|\d{2,})$/ }).waitFor();
    const onceki = await sayac.textContent();
    const sonraki = arama.getByRole('button', { name: 'Sonraki eşleşme' });
    await page.waitForFunction(() => {
      const eslesme = document.querySelector('.ers-prose .ers-find-active');
      if (!eslesme) return false;
      let ata = eslesme.parentElement;
      while (ata && !/^(auto|scroll)$/.test(getComputedStyle(ata).overflowY)) ata = ata.parentElement;
      if (!ata) return false;
      const alan = ata.getBoundingClientRect();
      return Array.from(eslesme.getClientRects()).some((r) => {
        const sol = Math.max(r.left, alan.left, 0), sag = Math.min(r.right, alan.right, innerWidth);
        const ust = Math.max(r.top, alan.top, 0), alt = Math.min(r.bottom, alan.bottom, innerHeight);
        return sol < sag && ust < alt && eslesme.contains(document.elementFromPoint((sol + sag) / 2, (ust + alt) / 2));
      });
    });
    const nokta = await isaretciNoktasi(sonraki);
    assert.ok(nokta, 'Sonraki eşleşme, belge eşleşmeye kaydıktan sonra tıklanabilir kalmalı.');
    await page.mouse.click(nokta.x, nokta.y);
    assert.notEqual(await sayac.textContent(), onceki);
    await arama.getByRole('searchbox').focus();
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.press('Shift+Enter');
    await kareyiBekle(page);
    await page.keyboard.press('Escape');
    await arama.waitFor({ state: 'hidden' });
    assert.ok(await ac.evaluate((el) => el === document.activeElement), 'Escape odağı aramayı açan düğmeye döndürmeli.');
    assert.ok(await isaretciNoktasi(ac), 'Arama kapanınca klavye odağı görünür olmalı.');
  });
}

export async function darRaporStudyosuIncelemesi(page, { url }) {
  await raporStudyosunda(page, url, async () => {
    await page.getByRole('button', { name: /^4\. İncele ve Onayla/ }).click();
    const baslik = page.locator('#ers-review-section-title');
    const incele = page.getByRole('button', { name: 'Bu bölümü inceledim' });
    for (let adim = 0; adim < 2; adim++) {
      const onceki = await baslik.textContent();
      await incele.focus();
      await page.keyboard.press('Space');
      await baslik.filter({ hasNotText: onceki }).waitFor();
      assert.ok(await baslik.evaluate((el) => el === document.activeElement), 'Klavye odağı sıradaki bölümün başlığına geçmeli.');
      assert.ok(await isaretciNoktasi(baslik), 'Sıradaki bölümün odaklanan başlığı görünür olmalı.');
    }
  });
}

export async function darRaporStudyosuYapilandirmasi(page, { url }) {
  await raporStudyosunda(page, url, async () => {
    await page.getByRole('button', { name: /^1\. Yapılandır/ }).click();
    await page.getByText('Özel dönem', { exact: true }).first().click();
    await page.getByLabel('Raporlama dönemi bitişi').focus();
    // Sekme çubuğu kaydırırken üstte kalır; Tab ile ulaşılan hiçbir denetimi örtmemelidir.
    for (let adim = 0; adim < 14; adim++) {
      await page.keyboard.press('Tab');
      const ortulen = await page.locator('.ers-configure :focus').evaluateAll(([el]) => {
        if (!el) return null;
        const r = (el.type === 'radio' ? el.closest('label') : el).getBoundingClientRect();
        const ust = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
        return ust?.closest('.ers-panel-tabs') && !el.closest('.ers-panel-tabs') ? el.outerHTML.slice(0, 160) : null;
      });
      assert.equal(ortulen, null, 'Ayar sekmeleri odaklanan denetimin üstünü kapatmamalı.');
    }
    const sekmeler = page.getByRole('tablist', { name: 'Rapor ayarları' });
    assert.deepEqual(await sekmeler.evaluate((liste) => {
      const tasan = [...liste.querySelectorAll('[role=tab]')].filter((sekme) => sekme.scrollWidth > sekme.clientWidth + 1).map((sekme) => `sekme: ${sekme.textContent}`);
      const plan = document.querySelector('.ers-plan').getBoundingClientRect();
      return [...tasan, ...[...document.querySelectorAll('.ers-plan-tag')].filter((etiket) => etiket.getBoundingClientRect().right > plan.right).map((etiket) => `etiket: ${etiket.textContent}`)];
    }), [], 'Dar alanda sekme adları komşusuna, plan etiketleri sayfanın dışına taşmamalı.');
    const gelismis = sekmeler.getByRole('tab', { name: /^Gelişmiş/u });
    await page.getByRole('button', { name: /^1\. Yapılandır/ }).focus();
    await tabIleOdaklan(page, sekmeler.getByRole('tab', { selected: true }));
    await page.keyboard.press('End');
    assert.ok(await gelismis.evaluate((el) => el === document.activeElement && el.getAttribute('aria-selected') === 'true'), 'End tuşu son ayar sekmesini açmalı.');
    assert.ok(await isaretciNoktasi(gelismis), 'Odaklanan sekme tıklanabilir olmalı.');
    await page.getByRole('radiogroup', { name: 'Dönem karşılaştırması' }).waitFor();
  });
}

// ── 4I-E2 rapor yapısı ve kaynak yerleşimi: gerçek Stüdyo hizmetiyle uçtan uca akış ─────────────────────────

/**
 * Stüdyo uçlarını süreç içindeki gerçek hizmete bağlar: seçenekler, taslak listesi, akışlı üretim, okuma/kaydetme,
 * onay ve Word belgesi. Yazar belirlenimci sahte ağ geçididir; kanıt kurucusu, plan, sözleşme doğrulaması, kompozisyon
 * ve belge üreticisi gerçektir. Kaynak uçları istenirse gerçek çıkarıcıyla yanıtlanır.
 */
export async function raporStudyosuTamAkis(page, url, denetle, { kaynaklar = false, agGecidi = null, ilkKorumaYanitsiz = false, kurumsalBasliklar, eksizSablon = false, studyoAyarlari, uretimAkisi = null } = {}) {
  const { withStudioStack } = await import('../test/helpers/executiveStudioHarness.mjs');
  const studyo = await import('../src/server/ai/report/reportStudioService.js');
  const { studioDocumentResponse, studioGenerationResponse } = await import('../src/server/ai/report/reportStudioRoutes.js');
  return withStudioStack({ ...studyoAyarlari, ...(agGecidi ? { gateway: agGecidi } : {}) }, async ({ deps: temel, advance }) => {
    const deps = kaynaklar ? { ...temel, sourcesFlag: () => true } : temel;
    const kaynakUclari = kaynaklar ? await ekKaynakUclari(deps) : null;
    let korumaYanitiKesildi = false;
    const onEk = new URL(url).pathname.slice(0, -1);
    await page.addInitScript((ek) => {
      document.cookie = 'mergen-rota-rapor-studyosu' + encodeURIComponent(ek) + '=enabled; path=/';
    }, onEk);
    const govde = (istek) => {
      try { return istek.postDataJSON(); } catch { return null; }
    };
    await page.route('**/ai/reports/executive/**', async (route) => {
      const istek = route.request();
      const yol = new URL(istek.url()).pathname;
      const yontem = istek.method();
      try {
        if (kaynakUclari && yol.includes('/executive/sources')) return await kaynakUclari(route, istek, yol);
        if (yol.endsWith('/options')) {
          if (yontem !== 'GET') return await route.fulfill({ status: 405, headers: { Allow: 'GET' } });
          const secenekler = await studyo.loadStudioOptions({ deps });
          if (kurumsalBasliklar === null) secenekler.yapiBasliklari = null;
          else if (kurumsalBasliklar) Object.assign(secenekler.yapiBasliklari.headings, kurumsalBasliklar);
          if (eksizSablon) secenekler.yapiBasliklari.appendixHeading = null;
          return await route.fulfill({ json: secenekler });
        }
        if (yol.endsWith('/drafts') && yontem === 'GET') return await route.fulfill({ json: { ok: true, ...(await studyo.listStudioDrafts({ deps })) } });
        if (yol.endsWith('/drafts') && yontem === 'POST') {
          // Akış köprüsü olayları gerçek HTTP parçalarıyla ve sınamanın izin verdiği sırada iletir.
          if (uretimAkisi) return await route.continue({ url: uretimAkisi.hazirla((signal) => studioGenerationResponse({ body: govde(istek), deps, signal })) });
          const yanit = studioGenerationResponse({ body: govde(istek), deps });
          // Köprü yoksa tarayıcı bütün olayları toplu alır.
          return await route.fulfill({ status: yanit.status, headers: Object.fromEntries(yanit.headers), body: await yanit.text() });
        }
        const eslesme = /\/drafts\/([^/]+)(\/approval|\/document|\/refinements)?$/u.exec(yol);
        if (eslesme) {
          const draftId = decodeURIComponent(eslesme[1]);
          if (!eslesme[2] && yontem === 'GET') return await route.fulfill({ json: { ok: true, taslak: await studyo.readStudioDraft({ draftId, deps }) } });
          if (!eslesme[2] && yontem === 'PATCH') {
            const istekGovdesi = govde(istek);
            const durum = await studyo.saveStudioDraft({ draftId, body: istekGovdesi, deps });
            if (ilkKorumaYanitsiz && !korumaYanitiKesildi && istekGovdesi.sorunKararlari?.some((karar) => karar.korundu)) {
              korumaYanitiKesildi = true;
              return await route.abort('connectionreset');
            }
            return await route.fulfill({ json: { ok: true, durum } });
          }
          if (!eslesme[2] && yontem === 'DELETE') return await route.fulfill({ json: { ok: true, ...(await studyo.discardStudioDraft({ draftId, body: govde(istek), deps })) } });
          if (eslesme[2] && yontem !== 'POST') return await route.fulfill({ status: 405, headers: { Allow: 'POST' } });
          if (eslesme[2] === '/approval') return await route.fulfill({ json: { ok: true, durum: await studyo.approveStudioDraft({ draftId, body: govde(istek), deps }) } });
          // 4I-E4B: yöneticinin istediği tek düzeltme ya da dönüşüm çağrısı (yeniden deneme yok).
          if (eslesme[2] === '/refinements') return await route.fulfill({ json: { ok: true, oneri: await studyo.refineStudioDraft({ draftId, body: govde(istek), deps }) } });
          if (eslesme[2] === '/document') {
            const { buffer, dosyaAdi } = await studyo.exportStudioDraft({ draftId, body: govde(istek), deps });
            const yanit = studioDocumentResponse({ buffer, dosyaAdi });
            return await route.fulfill({ status: yanit.status, headers: Object.fromEntries(yanit.headers), body: Buffer.from(await yanit.arrayBuffer()) });
          }
        }
        return await route.fallback();
      } catch (error) {
        // İstemcinin iptal ettiği istek (ör. düzeltme önerisini iptal) artık yanıtlanamaz; bu beklenen durumdur.
        return route.fulfill({ status: error.status ?? 500, json: { error: { code: error.code ?? 'HATA', message: error.message, details: error.details ?? null } } }).catch(() => {});
      }
    });
    await page.reload();
    await yoneticiRaporunuAc(page);
    await page.locator('.ers-configure').waitFor();
    // Yeni rapor içinde bulunulan haftayla açılır; sentetik kayıtlar kapanan haftadadır.
    const donemler = page.getByRole('group', { name: 'Dönem kısayolları' });
    assert.match(await donemler.locator('[aria-pressed="true"]').innerText(), /^Bu hafta/u);
    await donemler.getByRole('button', { name: /^Geçen hafta/u }).click();
    await denetle({ advance, deps });
  });
}

/**
 * Üretim yanıtını yerel bir HTTP sunucusundan parça parça ileten köprü. Olay içeriği değiştirilmez; `ilerlet(asama, durum)`
 * verilen evreye kadarki olayları, `bitir()` kalanların tümünü bırakır. İstemci bağlantıyı keserse sunucu tarafı da iptal edilir.
 */
export async function uretimAkisiKoprusu() {
  const { createServer } = await import('node:http');
  let yanitla = null;
  let hedef = null;
  let uyandir = () => {};
  let iptalSayisi = 0;
  const izinBekle = async (kapandi) => {
    while (!hedef && !kapandi.aborted) await new Promise((resolve) => { uyandir = resolve; });
  };
  const sunucu = createServer(async (istek, cevap) => {
    const kesinti = new AbortController();
    cevap.on('close', () => { if (!cevap.writableFinished) { iptalSayisi += 1; kesinti.abort(); uyandir(); } });
    const yanit = yanitla(kesinti.signal);
    cevap.writeHead(yanit.status, Object.fromEntries(yanit.headers));
    let tampon = '';
    const cozucu = new TextDecoder();
    try {
      for await (const parca of yanit.body) {
        tampon += cozucu.decode(parca, { stream: true });
        const olaylar = tampon.split('\n\n');
        tampon = olaylar.pop();
        for (const olay of olaylar) {
          await izinBekle(kesinti.signal);
          if (kesinti.signal.aborted) return;
          cevap.write(`${olay}\n\n`);
          if (hedef?.eslesir(olay)) { hedef.coz(); hedef = null; }
        }
      }
    } catch (error) {
      if (!kesinti.signal.aborted) throw error;
    } finally {
      cevap.end();
      hedef?.coz();
      hedef = null;
    }
  });
  await new Promise((resolve) => { sunucu.listen(0, '127.0.0.1', resolve); });
  const origin = `http://127.0.0.1:${sunucu.address().port}`;
  const birak = (eslesir) => new Promise((coz) => { hedef = { eslesir, coz }; uyandir(); });
  return {
    origin,
    hazirla: (uret) => { yanitla = uret; return `${origin}/`; },
    ilerlet: (asama, durum) => birak((olay) => olay.includes(`"asama":"${asama}","durum":"${durum}"`)),
    bitir: () => birak(() => false),
    iptalSayisi: () => iptalSayisi,
    kapat: () => new Promise((resolve) => { sunucu.close(resolve); sunucu.closeAllConnections(); })
  };
}

/**
 * Üretim geçişleri: belge yalnızca sunucunun bildirdiği evrelerle değişir. İptal, hata ve yeniden denemede yapılandırma
 * ile kaynaklar durur; başka sayfadayken biten üretim menüde bildirilir; hareket kapalıyken aynı bilgi hareketsiz verilir.
 */
export async function raporStudyosuGecisleri(page, { url, cikti, senaryo, kopru }) {
  const { studioGateway } = await import('../test/helpers/executiveStudioHarness.mjs');
  const { AiError } = await import('../src/server/ai/aiErrors.js');
  let agHatasi = null;
  const temelAgGecidi = studioGateway();
  const agGecidi = { calls: temelAgGecidi.calls, completeChat: async (secenekler) => {
    if (agHatasi) { const hata = agHatasi; agHatasi = null; throw new AiError(hata); }
    return temelAgGecidi.completeChat(secenekler);
  } };
  const hareketli = senaryo.tweaks?.animations !== false && !senaryo.hareketAzalt;
  const studyoKoku = page.locator('.ers-root');
  const belge = page.locator('.ers-preview .ers-document');
  const dayanaklar = belge.locator('.ers-plan-tag.is-dayanak');
  const acikBolumler = belge.locator('.ers-plan-item.is-acik:not(.is-server)');
  const durum = page.locator('.ers-generating-lede');
  const goruntu = async (ad) => { if (cikti) await page.screenshot({ path: `${cikti}/${senaryo.ad}-${ad}.png` }); };
  const satirHareketi = () => belge.locator('.ers-plan-lines i').first().evaluate((el) => {
    const stil = getComputedStyle(el);
    return stil.animationName !== 'none' && parseFloat(stil.animationDuration) > 0.01;
  });
  const yuzdeYok = async (an) => assert.doesNotMatch(await studyoKoku.innerText(), /%\s?\d|\d\s?%|yüzde \d/u, `${an}: uydurma ilerleme yüzdesi gösterilmemeli.`);
  const EK_BILGI = 'Tedarikçi onayı bu hafta bekleniyor.';
  const yapilandirmaDuruyor = async (an) => {
    const kaynaklar = await kaynakKarti(page);
    assert.equal(await kaynaklar.getByRole('textbox', { name: /Ek bilgi/u }).inputValue(), EK_BILGI, `${an}: ek bilgi korunmalı.`);
    assert.equal(await olusturDugmesi(page).isDisabled(), false, `${an}: yeniden üretim açık olmalı.`);
  };
  await raporStudyosuTamAkis(page, url, async () => {
    await (await kaynakKarti(page)).getByRole('textbox', { name: /Ek bilgi/u }).fill(EK_BILGI);
    const basliklar = await belge.locator('.ers-plan-title').allTextContents();

    // 1. Evreler: belge aynı kalır, yalnızca bildirilen evrenin işareti eklenir.
    await olusturDugmesi(page).click();
    await kopru.ilerlet('yapilandirma', 'basladi');
    await durum.filter({ hasText: 'Rapor yapılandırması doğrulanıyor' }).waitFor();
    assert.deepEqual(await belge.locator('.ers-plan-title').allTextContents(), basliklar, 'Üretim başlayınca belge planı değişmemeli.');
    assert.equal(await dayanaklar.count(), 0, 'Kanıt hazırlanmadan dayanak işareti gösterilmemeli.');
    assert.equal(await belge.evaluate((el) => el.classList.contains('is-settled')), false);
    assert.ok(await page.getByRole('button', { name: 'Oluşturmayı iptal et' }).evaluate((el) => el === document.activeElement), 'Üretim başlayınca odak iptal düğmesinde olmalı.');
    const solukBaslik = await acikBolumler.first().locator('.ers-plan-title').evaluate((el) => getComputedStyle(el).color);
    await yuzdeYok('Yapılandırma');
    await goruntu('1-yapilandirma');

    await kopru.ilerlet('kanit', 'tamamlandi');
    await dayanaklar.first().waitFor();
    assert.equal(await dayanaklar.count(), await acikBolumler.count(), 'Kanıt hazır olunca açık anlatı bölümlerinin tümü dayanak işareti almalı.');
    await goruntu('2-kanit');

    await kopru.ilerlet('plan', 'tamamlandi');
    await belge.and(page.locator('.is-settled')).waitFor();
    await page.waitForFunction((soluk) => getComputedStyle(document.querySelector('.ers-plan-item.is-acik:not(.is-server) .ers-plan-title')).color !== soluk, solukBaslik);

    await kopru.ilerlet('yazim', 'basladi');
    await belge.and(page.locator('.is-writing')).waitFor();
    await durum.filter({ hasText: 'Yönetici anlatısı yazılıyor' }).waitFor();
    assert.equal(await satirHareketi(), hareketli, 'Yazım hareketi, hareket tercihine uymalı.');
    assert.equal(await page.getByRole('button', { name: /^3\. Düzenle/u }).isDisabled(), true, 'Taslak gelmeden Düzenle açılmamalı.');
    assert.equal(await page.getByText(/taslağı hazır|Taslak hazırlandı/u).count(), 0, 'Taslak gelmeden tamamlandı izlenimi verilmemeli.');
    await yuzdeYok('Yazım');
    await goruntu('3-yazim');

    // 2. İptal: bağlantı kesilir, yapılandırma ve ek bilgi durur.
    await page.getByRole('button', { name: 'Oluşturmayı iptal et' }).click();
    await page.getByText(/^Oluşturma (?:isteği durduruldu|iptal edildi)$/u).first().waitFor();
    await yapilandirmaDuruyor('İptal');
    for (let i = 0; i < 40 && kopru.iptalSayisi() === 0; i++) await new Promise((resolve) => { setTimeout(resolve, 50); });
    assert.equal(kopru.iptalSayisi(), 1, 'İptal sunucudaki üretimi de durdurmalı.');

    // 3. Hata ve yeniden deneme.
    agHatasi = 'AI_TIMEOUT';
    await olusturDugmesi(page).click();
    await kopru.bitir();
    const hata = page.locator('.ers-banner[role="alert"]');
    await hata.getByText('Model süre sınırında yanıt vermedi', { exact: true }).waitFor();
    await hata.getByText('Yapılandırmanız ve kaynaklarınız duruyor. Yeniden denemek üretimi baştan başlatır.', { exact: false }).waitFor();
    assert.equal(await dayanaklar.count(), 0, 'Başarısız üretimin evre işaretleri belgede kalmamalı.');
    await yapilandirmaDuruyor('Hata');
    await goruntu('4-hata');
    await hata.getByRole('button', { name: 'Yeniden dene' }).click();
    await kopru.ilerlet('yazim', 'basladi');
    assert.equal(await hata.count(), 0, 'Yeniden deneme eski hatayı kaldırmalı.');

    // 4. Başka sayfadayken süren ve biten üretim menüde bildirilir; dönünce taslak açılır.
    const menuIsareti = page.locator('#nav-studio-run');
    await sayfayiAc(page, 'rapor', 'Raporlar');
    await menuIsareti.getByText('Rapor oluşturuluyor', { exact: true }).waitFor({ state: 'attached' });
    await kopru.bitir();
    await menuIsareti.getByText('Rapor taslağı hazır', { exact: true }).waitFor({ state: 'attached' });
    await yoneticiRaporunuAc(page);
    assert.equal(await menuIsareti.count(), 0, 'Sayfa açılınca menü bildirimi kalkmalı.');
    const kagit = page.locator('.ers-paper');
    await kagit.waitFor();
    assert.ok(await page.getByRole('button', { name: /^3\. Düzenle/u }).getAttribute('aria-current'), 'Biten üretim Düzenle aşamasını açmalı.');
    const bolum = kagit.locator('.ers-doc-section').first();
    const hareketAdi = await bolum.evaluate((el) => { const stil = getComputedStyle(el); return parseFloat(stil.animationDuration) > 0.01 ? stil.animationName : 'none'; });
    assert.equal(hareketAdi !== 'none', hareketli, 'Taslağın yerleşme hareketi, hareket tercihine uymalı.');
    await page.waitForFunction(() => [...document.querySelectorAll('.ers-paper .ers-doc-section')].every((el) => getComputedStyle(el).opacity === '1'));
    await goruntu('5-taslak');
  }, { kaynaklar: true, agGecidi, uretimAkisi: kopru });
}

/** Açık karşılamada görev görünümü adımına kadar ilerler. */
export async function gorevGorunumuAdimi(page) {
  const ornek = page.locator('.stage-task-preview');
  for (let adim = 0; adim < 5 && !await ornek.count(); adim += 1) {
    await page.locator('.stage-next').click();
    await page.clock.runFor(1500);
  }
  await ornek.waitFor({ state: 'attached' });
}

/** Sade ve Ayrıntılı: taslak korunur, tercih yalnızca istenince yazılır; Ayarlar ve karşılama aynı tercihi kullanır. */
export async function gorevOlusturmaAyrintiTercihi(page) {
  const pencere = page.locator('.task-composer');
  const dugme = (ad) => pencere.getByRole('button', { name: ad, exact: true });
  const planAlanlari = pencere.locator('.composer-plan-fields');
  const tercih = () => page.evaluate(() => JSON.parse(localStorage.getItem('mergen_rota_tweaks_v1')).planDetails);
  const pencereyiAc = async () => {
    await page.locator('.topbar').getByRole('button', { name: 'Yeni görev', exact: true }).click();
    await pencere.waitFor();
  };
  const seciliGorunum = async (ad) => assert.equal(await dugme(ad).getAttribute('aria-pressed'), 'true', `Pencere ${ad} açılmalı.`);

  await pencereyiAc();
  await seciliGorunum('Ayrıntılı');
  const baslik = pencere.getByRole('combobox', { name: 'Görev başlığı' });
  await baslik.fill('Saha kabul testini planla');
  for (const ad of ['Görev durumu', 'Planlanan bitiş', 'Gerçekleşen bitiş', 'İlerleme', 'Tekrar sıklığı', 'İlişki yönü']) {
    assert.equal(await pencere.getByLabel(ad, { exact: true }).count(), 1, `Ayrıntılı görünüm ${ad} alanını açmalı.`);
  }
  assert.equal(await page.locator('.task-window').count(), 0, 'Bütün alanlar aynı pencerede kalmalı.');
  const baslangic = planAlanlari.getByLabel('Planlanan başlangıç', { exact: true });
  await baslangic.fill('04/11/2026');
  await baslangic.press('Tab');
  const yazilan = await baslangic.inputValue();
  const kayitli = await tercih();
  await dugme('Sade').click();
  await planAlanlari.waitFor({ state: 'detached' });
  assert.equal(await baslik.inputValue(), 'Saha kabul testini planla', 'Görünüm değişince başlık korunmalı.');
  await dugme('Ayrıntılı').click();
  assert.equal(await baslangic.inputValue(), yazilan, 'Gizlenen plan alanının değeri korunmalı.');
  assert.equal(await tercih(), kayitli, 'Geçiş tek başına tercihi yazmamalı.');

  await dugme('Sade').click();
  await dugme('Varsayılan yap').click();
  assert.equal(await tercih(), false, 'Varsayılan yap tercihi yazmalı.');
  await dugme('Oluştur').click();
  await pencere.waitFor({ state: 'detached' });
  await pencereyiAc();
  await seciliGorunum('Sade');
  assert.equal(await planAlanlari.count(), 0);
  await page.keyboard.press('Escape');
  await pencere.waitFor({ state: 'detached' });

  await sayfayiAc(page, 'ayarlar', 'Ayarlar');
  await page.locator('#ayar-sekme-gorev').click();
  const ayar = page.getByRole('group', { name: 'Görev penceresi görünümü' });
  assert.equal(await ayar.getByRole('button', { name: 'Sade' }).getAttribute('aria-pressed'), 'true', 'Ayarlar aynı tercihi göstermeli.');
  await ayar.getByRole('button', { name: 'Ayrıntılı' }).click();
  assert.equal(await tercih(), true);

  await page.locator('#ayar-sekme-baslangic').click();
  await page.locator('#ayar-karsilama').click();
  await gorevGorunumuAdimi(page);
  const secenek = (ad) => page.locator('.stage-options').getByRole('radio', { name: new RegExp(`^${ad}`, 'u') });
  assert.equal(await secenek('Ayrıntılı').isChecked(), true, 'Karşılama saklanan tercihle açılmalı.');
  // Dar ekranda örnek pencere yerine yalnız seçenekler durur.
  const satirlar = page.locator('.stage-task-preview');
  const satirSayisi = () => satirlar.locator('dl > div').count();
  assert.equal(await satirlar.isVisible(), page.viewportSize().width > 1000);
  const ayrintili = await satirSayisi();
  await secenek('Sade').check();
  assert.ok(await satirSayisi() < ayrintili, 'Örnek pencere seçimle birlikte sadeleşmeli.');
  assert.equal(await tercih(), false, 'Karşılamadaki seçim tercihi yazmalı.');
  await page.locator('.stage-skip').click();
  await page.locator('.app').waitFor();
}

/** Yapılandır panelinin sekmesini açar; açık sekmeye yeniden basılmaz. */
export async function ayarSekmesi(page, ad) {
  const sekme = page.getByRole('tablist', { name: 'Rapor ayarları' }).getByRole('tab', { name: new RegExp(`^${ad}(?: \\(|$)`, 'u') });
  if (await sekme.getAttribute('aria-selected') !== 'true') await sekme.click();
  return page.locator(`#${await sekme.getAttribute('aria-controls')}`);
}
async function yapiKarti(page) {
  await ayarSekmesi(page, 'Yapı');
  return page.getByRole('region', { name: 'Rapor yapısı ve kaynak yerleşimi' });
}
async function kaynakKarti(page) {
  await ayarSekmesi(page, 'Kaynaklar');
  return page.getByRole('region', { name: /^Ek kaynaklar/u });
}
async function sunumKarti(page) {
  await ayarSekmesi(page, 'Sunum');
  return page.getByRole('region', { name: 'Sunum ve kapak' });
}
/** Rapor özetindeki satırın değeri; özet Rapor sekmesindedir. */
async function raporOzeti(page, alan) {
  const panel = await ayarSekmesi(page, 'Rapor');
  return panel.locator('dt').filter({ hasText: new RegExp(`^${alan}$`, 'u') }).locator('xpath=following-sibling::dd[1]');
}
export const olusturDugmesi = (page) => page.getByRole('button', { name: /^(?:Rapor oluştur|Raporu yeniden oluştur)$/u });
const ornekKaynak = (ad) => fileURLToPath(new URL(`../test/fixtures/report-sources/${ad}`, import.meta.url));
const uretimIstegiMi = (istek) => istek.method() === 'POST' && new URL(istek.url()).pathname.endsWith('/executive/drafts');

async function yaklasimSec(page, etiket) {
  await (await yapiKarti(page)).locator('label.ers-option-card').filter({ has: page.getByText(etiket, { exact: true }) }).click();
}

async function kipSec(page, etiket) {
  await (await yapiKarti(page)).locator('.seg > label').filter({ hasText: etiket }).click();
}

/** Kartın ve çalışma alanının yatay taşmadığını ve odaklanan denetimin görünür olduğunu doğrular. */
async function yapiKartiSigiyor(page, ad) {
  assert.equal(await calismaAlaniTasmasi(page), 0, `${ad}: rapor yapısı kartı çalışma alanını yatay kaydırmamalı.`);
  assert.ok(await (await yapiKarti(page)).evaluate((el) => el.scrollWidth <= el.clientWidth + 1), `${ad}: rapor yapısı kartı kendi içinde taşmamalı.`);
  const tasanlar = await (await yapiKarti(page)).evaluate((kart) => {
    const sinir = kart.getBoundingClientRect();
    return [...kart.querySelectorAll('input, select, button, .ers-structure-row, .ers-structure-source')]
      .filter((el) => el.getClientRects().length && el.type !== 'radio' && el.getBoundingClientRect().right > sinir.right + 1)
      .map((el) => el.localName + '.' + [...el.classList].join('.'));
  });
  assert.deepEqual(tasanlar, [], `${ad}: kart denetimleri kart sınırını aşmamalı.`);
}

/** Kartın tamamının görüntüsü (depo dışındaki kanıt dizinine). */
async function kartGoruntusu(page, cikti, ad) {
  if (!cikti) return;
  // Çalışma alanı kendi içinde kaydığı için öğe görüntüsü kırpılır: görünüm geçici olarak kart boyunca uzatılır.
  const onceki = page.viewportSize();
  const yukseklik = await (await yapiKarti(page)).evaluate((el) => Math.ceil(el.getBoundingClientRect().height));
  await page.setViewportSize({ width: onceki.width, height: Math.min(8000, Math.max(onceki.height, yukseklik + 240)) });
  try {
    await (await yapiKarti(page)).evaluate((el) => el.scrollIntoView({ block: 'start' }));
    await kareyiBekle(page);
    const kutu = await (await yapiKarti(page)).boundingBox();
    assert.ok(kutu, 'Rapor yapısı kartı görüntü için görünür olmalı.');
    await page.screenshot({ path: `${cikti}/${ad}.png`, clip: { x: Math.max(0, kutu.x - 8), y: Math.max(0, kutu.y - 8), width: Math.min(onceki.width, kutu.width + 16), height: kutu.height + 16 } });
  } finally {
    await page.setViewportSize(onceki);
  }
}

// Sayfa başına son üretilen taslak kimliği: yeniden üretimin önceki taslağı göstermesi başarı sayılmaz.
const sonTaslakKimligi = new WeakMap();

/**
 * Sayfadaki `fetch` üretim isteğinin (POST …/executive/drafts) akışını ikiye böler: uygulama akışı canlı okur, kopyası
 * bittiğinde `window.__rotaUretimYanitlari` dizisine yazılır. Playwright akış gövdesini ağ katmanından okuyamadığı
 * için sonuç sayfa içinde yakalanır. Yalnızca kabul tarayıcısında kurulur; uygulama davranışı değişmez.
 */
async function uretimYakalayicisiKur(page) {
  return page.evaluate(() => {
    if (!window.__rotaUretimYakalayici) {
      window.__rotaUretimYakalayici = true;
      window.__rotaUretimYanitlari = [];
      const ozgun = window.fetch.bind(window);
      window.fetch = async (girdi, secenekler) => {
        const yanit = await ozgun(girdi, secenekler);
        const adres = new URL(typeof girdi === 'string' ? girdi : girdi.url, location.href);
        const yontem = String(secenekler?.method ?? (typeof girdi === 'string' ? 'GET' : girdi.method)).toUpperCase();
        if (yontem !== 'POST' || !adres.pathname.endsWith('/executive/drafts') || !yanit.body) return yanit;
        const [uygulama, kopya] = yanit.body.tee();
        new Response(kopya).text().then(
          (govde) => window.__rotaUretimYanitlari.push({ durum: yanit.status, govde }),
          () => window.__rotaUretimYanitlari.push({ durum: yanit.status, govde: null })
        );
        return new Response(uygulama, { status: yanit.status, statusText: yanit.statusText, headers: yanit.headers });
      };
    }
    return window.__rotaUretimYanitlari.length;
  });
}

/** Üretim yanıtının (SSE) olayları; yalnızca `event:` ve `data:` satırları okunur. */
function uretimOlaylari(govde) {
  return govde.split('\n\n').map((blok) => {
    const satirlar = blok.split('\n');
    const olay = satirlar.find((satir) => satir.startsWith('event: '))?.slice(7) ?? null;
    const veri = satirlar.find((satir) => satir.startsWith('data: '))?.slice(6) ?? null;
    return olay && veri ? { olay, veri: JSON.parse(veri) } : null;
  }).filter(Boolean);
}

/**
 * Üretimi başlatır; üretim yanıtının yeni bir taslakla (`taslak` olayı, önceki üretimden farklı kimlik) bittiğini ve
 * tuvalin bu taslağın başlıklarını gösterdiğini doğrular; tuval başlıklarını döndürür. Başarısız yeniden üretimde
 * Stüdyo önceki taslağa döndüğü için yalnızca başlık beklemek yeterli değildir.
 */
export async function olusturVeBekle(page, sema, taslagiAl) {
  const dugme = olusturDugmesi(page);
  assert.equal(await dugme.isDisabled(), false, 'Geçerli yapıyla rapor oluşturulabilmeli.');
  const onceki = await uretimYakalayicisiKur(page);
  // Yakalayıcı tıklamadan önce kurulur. Yanıt bütçesi düğme etkinleştirildikten sonra başlar.
  const timeout = 30000;
  await dugme.click({ timeout });
  await page.waitForFunction((sayi) => window.__rotaUretimYanitlari.length > sayi, onceki, { timeout });
  const { durum, govde } = await page.evaluate((sira) => window.__rotaUretimYanitlari[sira], onceki);
  assert.equal(durum, 200, 'Üretim isteği kabul edilmeli.');
  assert.equal(typeof govde, 'string', 'Üretim yanıtı okunabilmeli.');
  const son = uretimOlaylari(govde).filter(({ olay }) => olay === 'taslak' || olay === 'hata').at(-1);
  assert.equal(son?.olay, 'taslak', `Üretim yeni taslakla bitmeli (${son?.veri?.kod ?? 'sonlandırıcı olay yok'}).`);
  const taslak = son.veri.taslak;
  if (sema) assert.equal(taslak.kompozisyon?.sema, sema, 'Taslak beklenen kompozisyon sözleşmesini kullanmalı.');
  assert.match(String(taslak?.kimlik ?? ''), /\S/u, 'Üretilen taslağın kimliği olmalı.');
  assert.notEqual(taslak.kimlik, sonTaslakKimligi.get(page), 'Yeniden üretim yeni bir taslak kimliği döndürmeli.');
  sonTaslakKimligi.set(page, taslak.kimlik);
  taslagiAl?.(taslak);
  const beklenen = taslak.bolumler.map((bolum) => bolum.baslik);
  const basliklar = await page.waitForFunction((liste) => {
    const okunan = [...document.querySelectorAll('.ers-paper .ers-doc-heading')].map((baslik) => {
      const kopya = baslik.cloneNode(true);
      kopya.querySelector('.ers-doc-num')?.remove();
      return kopya.textContent.trim();
    });
    return okunan.length === liste.length && okunan.every((baslik, sira) => baslik === liste[sira]) ? okunan : null;
  }, beklenen, { timeout: 30000 });
  return basliklar.jsonValue();
}

/** Her bölümü inceler, beyanı işaretler, onaylar ve Word belgesini depo dışındaki kanıt dizinine indirir. */
async function inceleOnaylaIndir(page, cikti, ad, basliklar, { sonBilesen = false, kanitGorseli = true, kapak, ekGorevi, kapakBasligi } = {}) {
  await page.getByRole('button', { name: /^4\. İncele ve Onayla/u }).click();
  const ilerleme = page.getByRole('progressbar', { name: /^İncelenen bölüm/u });
  await ilerleme.waitFor();
  for (let adim = 0; adim < 16; adim++) {
    const [simdi, toplam] = [Number(await ilerleme.getAttribute('aria-valuenow')), Number(await ilerleme.getAttribute('aria-valuemax'))];
    if (simdi === toplam) break;
    await page.getByRole('button', { name: 'Bu bölümü inceledim', exact: true }).click();
    await page.waitForFunction(([onceki]) => Number(document.querySelector('.ers-progress')?.getAttribute('aria-valuenow')) > onceki, [simdi]);
  }
  const beyan = page.locator('.ers-statement input[type="checkbox"]');
  await beyan.check();
  const onay = page.getByRole('button', { name: 'Raporu onayla', exact: true });
  if (sonBilesen) {
    await page.locator('.ers-approval-checks .is-blocking').filter({ hasText: '1 işaretli kayıt' }).waitFor();
    assert.ok(await onay.isDisabled(), 'Beyan verilse bile açık bileşen kaydı onayı engellemeli.');
    await page.locator('.ers-review-item').filter({ hasText: 'İşaretli kayıt' }).click();
    const karar = page.getByRole('button', { name: /^Bileşensiz devam et — İşaret /u }).first();
    await karar.focus();
    await page.keyboard.press('Enter');
    await page.locator('.ers-approval-checks .is-blocking').waitFor({ state: 'detached' });
    await beyan.check();
  }
  await onay.click();
  const indir = page.getByRole('button', { name: 'Word belgesini indir', exact: true });
  await indir.waitFor({ timeout: 20000 });
  const [dosya] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), indir.click()]);
  const hedef = `${cikti}/${ad}.docx`;
  await dosya.saveAs(hedef);
  const { readZipEntries } = await import('../test/helpers/docxPackage.mjs');
  const { all, attr, child, children, parseDocxXml, readDocxStringProperties } = await import('../test/helpers/docxXml.mjs');
  const paket = readZipEntries(readFileSync(hedef));
  const belge = parseDocxXml(paket.get('word/document.xml').toString('utf8'), 'word/document.xml');
  const paragraflar = all(belge, 'w:p');
  const metin = (paragraf) => all(paragraf, 'w:t').map((parca) => parca.textContent).join('');
  const stil = (p) => attr(child(child(p, 'w:pPr'), 'w:pStyle'));
  const wordBasliklari = paragraflar.filter((p) => stil(p) === 'Heading1').map(metin);
  assert.deepEqual(wordBasliklari, basliklar, 'Word anlatı başlıkları tuvaldeki başlık ve sırayı korumalı.');
  const kanitTablosu = all(belge, 'w:tbl').some((tablo) => attr(child(child(tablo, 'w:tblPr'), 'w:tblStyle')) === 'BilginTablo');
  const grafikSayisi = all(belge, 'c:chart').length;
  // 4I-E3A: anlatı odaklı sunumda sunucu görseli hiç oluşturulmaz; diğer sunumlarda en az biri korunur.
  if (kanitGorseli) {
    assert.ok((grafikSayisi > 0 && paket.has('word/charts/chart1.xml')) || kanitTablosu, 'Word sunucuya ait kanıt grafiğini veya tablosunu korumalı.');
  } else {
    assert.equal(grafikSayisi, 0, 'Anlatı odaklı sunumda Word belgesinde grafik işaretlemesi olmamalı.');
    assert.equal(kanitTablosu, false, 'Anlatı odaklı sunumda Word belgesinde kanıt tablosu olmamalı.');
    assert.ok(paragraflar.every((p) => stil(p) !== 'BilginGostergeDegeri'), 'Anlatı odaklı Word belgesinde gösterge kartı olmamalı.');
  }
  if (kapak) {
    const ozellikler = readDocxStringProperties(paket.get('docProps/custom.xml').toString('utf8'));
    assert.equal(ozellikler.get('BilginKapakVaryanti'), kapak, 'Word belgesinde seçilen kapak varyantı bulunmalı.');
    assert.equal(paket.has('word/media/kapak-yedigen-acik.png'), kapak === 'acik', 'Açık kapak görselinin varlığı varyantla uyuşmalı.');
    assert.equal([...paket.keys()].some((ad) => ad.includes('logo-ust')), false, 'Logo yalnızca kapakta yer alır.');
    assert.equal(paket.has('word/media/kapak-yedigen.png'), kapak === 'koyu', 'Koyu kapak görselinin varlığı varyantla uyuşmalı.');
  }
  if (kapakBasligi) {
    assert.ok(paragraflar.some((p) => stil(p) === 'BilginKapakBasligi' && metin(p) === kapakBasligi),
      'Uzun kapak başlığı Word kapağında aynen yer almalı.');
  }
  if (ekGorevi) {
    const baslik = paragraflar.find((p) => stil(p) === 'BilginEkBasligi' && metin(p) === 'Ek A. Kanıt paketindeki görevler');
    assert.ok(baslik, 'Word belgesinde Ek A başlığı yer almalı.');
    const govde = [...baslik.parentElement.children];
    const tablo = govde.slice(govde.indexOf(baslik) + 1).find((node) => node.localName === 'tbl');
    const [proje, sutunlar, ...satirlar] = children(tablo, 'w:tr');
    for (const satir of [proje, sutunlar]) {
      assert.ok(child(child(satir, 'w:trPr'), 'w:tblHeader'), 'Ek A proje ve sütun başlıkları her sayfada yinelenmeli.');
    }
    assert.deepEqual(children(sutunlar, 'w:tc').map(metin), ['Görev', 'Durum', 'Gecikme', 'Hedef bitiş', 'Gerçekleşen'],
      'Ek A başlığından sonraki tablo görev sütunlarını içermeli.');
    assert.equal(stil(child(child(proje, 'w:tc'), 'w:p')), 'BilginTabloGrubu', 'Ek A görevleri proje satırı altında gruplanmalı.');
    assert.ok(satirlar.some((satir) => metin(child(satir, 'w:tc')) === ekGorevi),
      'Ek A tablosunda beklenen sentetik görev satırı bulunmalı.');
  }
  return hedef;
}

/** S1 · Akıllı oluşturma ve kapsam türünden öneri; faaliyet odaklı başlık tuvalde ve Word belgesinde. */
export async function raporYapisiAkilliOneri(page, { url, cikti, senaryo }) {
  await raporStudyosuTamAkis(page, url, async () => {
    const kart = await yapiKarti(page);
    const oneri = kart.locator('label.ers-option-card').filter({ has: page.getByText('Önerilen', { exact: true }) });
    assert.equal(await oneri.count(), 1, 'Tek yaklaşım önerilmeli.');
    assert.match(await oneri.textContent(), /^Faaliyet odaklı/u, 'Ekip kapsamı için faaliyet odaklı yaklaşım önerilmeli.');
    assert.match(await kart.getByText(/Bu kapsam için önerilen/u).textContent(), /Faaliyet odaklı/u);
    assert.ok(await kart.locator('label.ers-option-card.is-active').filter({ hasText: /^Mevcut yapı/u }).count(), 'Varsayılan mevcut yapıdır (öneri kendiliğinden uygulanmaz).');
    await yaklasimSec(page, 'Faaliyet odaklı');
    await kart.locator('details.ers-structure-preview > summary').click();
    await kart.locator('.ers-structure-preview li').filter({ hasText: 'Ekip Faaliyetleri ve İlerleme' }).waitFor();
    const ozet = await raporOzeti(page, 'Rapor yapısı');
    await ozet.filter({ hasText: 'Faaliyet odaklı · Akıllı rapor oluşturma' }).waitFor();
    assert.match(await ozet.textContent(), /açık bölüm tercihi/u);
    await yapiKarti(page);
    await kart.getByText('Önümüzdeki Dönem Öncelikleri (ilgili kanıt varsa)', { exact: true }).waitFor();
    await yapiKartiSigiyor(page, senaryo.ad);
    await kartGoruntusu(page, cikti, `${senaryo.ad}-kart`);
    const basliklar = await olusturVeBekle(page);
    assert.ok(basliklar.some((metin) => metin.includes('Ekip Faaliyetleri ve İlerleme')), `Tuvalde faaliyet başlığı görünmeli: ${basliklar.join(' | ')}`);
    assert.ok(!basliklar.some((metin) => metin.includes('Proje Faaliyetleri ve İlerleme')), 'Eski proje başlığı kalmamalı.');
    await inceleOnaylaIndir(page, cikti, senaryo.ad, basliklar);
  });
}

/** S2 · Özelleştirilmiş yapı: başlık değiştirme, özel faaliyet bölümü, amaç, rol ve sıra; onay ve Word. */
export async function raporYapisiOzelBolumler(page, { url, cikti, senaryo }) {
  await raporStudyosuTamAkis(page, url, async () => {
    const kart = await yapiKarti(page);
    await yaklasimSec(page, 'Faaliyet odaklı');
    await kipSec(page, 'Özelleştirilmiş');
    const faaliyet = kart.getByRole('textbox', { name: 'Ekip Faaliyetleri ve İlerleme bölümünün başlığı' });
    await faaliyet.fill('İnsan Kaynakları Faaliyetleri');
    await kart.getByText('Varsayılan: Ekip Faaliyetleri ve İlerleme').waitFor();
    await kart.getByRole('button', { name: 'Özel bölüm ekle' }).click();
    const ozelBaslik = kart.getByRole('textbox', { name: /^Özel bölüm başlığı/u });
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-describedby') && document.activeElement?.closest('.ers-structure-row.is-custom'));
    await ozelBaslik.fill('Teknik Destek Faaliyetleri');
    await kart.getByRole('textbox', { name: /Bölümün amacı/u }).fill('Teknik destek ekibinin dönem içindeki çalışmalarını ve hizmet sürekliliğini özetle.');
    await kart.getByRole('combobox', { name: /^Bölüm türü/u }).selectOption('faaliyet_ilerleme');
    await kart.getByRole('button', { name: 'Teknik Destek Faaliyetleri bölümünü yukarı taşı' }).click();
    const ozelSatir = kart.locator('.ers-structure-row.is-custom');
    const sonrakiSatir = ozelSatir.locator('xpath=following-sibling::li[1]');
    await sonrakiSatir.getByText('Varsayılan: Önümüzdeki Dönem Öncelikleri', { exact: true }).waitFor();
    await kart.getByText('1/6 özel bölüm · 7/12 anlatı bölümü').waitFor();
    await yapiKartiSigiyor(page, senaryo.ad);
    await kartGoruntusu(page, cikti, `${senaryo.ad}-kart`);
    const zorunlu = (await ayarSekmesi(page, 'Gelişmiş')).locator('[aria-label="Zorunlu bölümler"]');
    await zorunlu.getByText('Teknik Destek Faaliyetleri', { exact: true }).waitFor();
    assert.equal(await zorunlu.getByText('Önümüzdeki Dönem Öncelikleri', { exact: true }).count(), 0,
      'İsteğe bağlı bölüm zorunlu listesinde yer almamalı.');
    const [istek, basliklar] = await Promise.all([page.waitForRequest(uretimIstegiMi), olusturVeBekle(page)]);
    const ozelBolum = istek.postDataJSON()?.yapilandirma?.yapi?.bolumler.find(({ kimlik }) => kimlik === 'ozel_1');
    assert.equal(ozelBolum?.rol, 'faaliyet_ilerleme');
    assert.equal(ozelBolum?.amac, 'Teknik destek ekibinin dönem içindeki çalışmalarını ve hizmet sürekliliğini özetle.');
    const konum = (metin) => basliklar.findIndex((baslik) => baslik.includes(metin));
    assert.ok(konum('İnsan Kaynakları Faaliyetleri') >= 0, `Yeniden adlandırılan başlık tuvalde olmalı: ${basliklar.join(' | ')}`);
    assert.ok(konum('Teknik Destek Faaliyetleri') > konum('İnsan Kaynakları Faaliyetleri'), 'Özel bölüm faaliyetlerden sonra gelmeli.');
    assert.ok(konum('Önümüzdeki Dönem Öncelikleri') > konum('Teknik Destek Faaliyetleri'), 'Üretim, özel bölümü önceliklerin önünde tutmalı.');
    assert.ok(konum('Genel Sonuç ve Değerlendirme') > konum('Teknik Destek Faaliyetleri'), 'Genel sonuç son anlatı bölümü kalmalı.');
    await inceleOnaylaIndir(page, cikti, senaryo.ad, basliklar);
  });
}

/** S3 · Kaynak yerleşimi: yeni özel bölüme atama, rapor dışı bırakma, ek bilgiyi mevcut bölüme atama; onay ve Word. */
export async function raporYapisiKaynakAtama(page, { url, cikti, senaryo }) {
  await raporStudyosuTamAkis(page, url, async () => {
    const kaynaklar = await kaynakKarti(page);
    await kaynaklar.getByRole('textbox', { name: /Ek bilgi/u }).fill('Tedarikçi onayı gecikti; entegrasyon testi Aralık ortasına kaydı.');
    await kaynaklar.locator('input[type="file"]').setInputFiles([ornekKaynak('sentetik-rapor-libreoffice.docx'), ornekKaynak('sentetik-rapor-chromium.pdf')]);
    const kart = await yapiKarti(page);
    await kart.getByRole('combobox', { name: /^sentetik-rapor-chromium\.pdf.* yerleşimi$/u }).waitFor();
    const belgeSecimi = kart.getByRole('combobox', { name: /^sentetik-rapor-libreoffice\.docx.* yerleşimi$/u });
    await belgeSecimi.press('ArrowDown');
    assert.equal(await kart.getByRole('textbox', { name: /^Özel bölüm başlığı/u }).count(), 0);
    await kart.getByRole('button', { name: /^Özel bölüm oluştur ve ata — sentetik-rapor-libreoffice/u }).click();
    const ozelBaslik = kart.getByRole('textbox', { name: /^Özel bölüm başlığı/u });
    await ozelBaslik.waitFor();
    await ozelBaslik.fill('Tedarik ve Entegrasyon Süreci');
    assert.equal(await kart.locator('.seg > label.is-active').textContent(), 'Özelleştirilmiş', 'Bölüme atama özelleştirilmiş yapıya geçirmeli.');
    await kart.getByRole('combobox', { name: /^sentetik-rapor-chromium\.pdf.* yerleşimi$/u }).selectOption('haric');
    await kart.getByText('Kaynak bu rapora ve modele gönderilmez; kaynak oturumunda kalır.').waitFor();
    await kart.getByRole('combobox', { name: 'Ek bilgi yerleşimi' }).selectOption('ata');
    await kart.getByText('En az bir bölüm seçin ya da başka bir yerleşim kararı verin.').waitFor();
    assert.equal(await olusturDugmesi(page).isDisabled(), true, 'Bölümsüz atamayla rapor oluşturulamamalı.');
    const notHedefleri = kart.getByRole('group', { name: 'Ek bilgi için bölümler' });
    const gelismeler = notHedefleri.getByRole('button', { name: 'Dönemin Öne Çıkan Gelişmeleri' });
    const tedarik = notHedefleri.getByRole('button', { name: 'Tedarik ve Entegrasyon Süreci' });
    await gelismeler.click();
    await tedarik.click();
    assert.equal(await gelismeler.getAttribute('aria-pressed'), 'true');
    assert.equal(await tedarik.getAttribute('aria-pressed'), 'true');
    await kart.getByText(/Atanan kaynak: sentetik-rapor-libreoffice\.docx/u).waitFor();
    await (await raporOzeti(page, 'Kaynak yerleşimi')).filter({ hasText: '2 kaynak bölüme atandı · 1 kaynak rapor dışı' }).waitFor();
    await yapiKartiSigiyor(page, senaryo.ad);
    await kartGoruntusu(page, cikti, `${senaryo.ad}-kart`);
    const [istek, basliklar] = await Promise.all([page.waitForRequest(uretimIstegiMi), olusturVeBekle(page)]);
    const kararlar = istek.postDataJSON()?.yapilandirma?.yapi?.kaynak_esleme;
    const kaynakKararlari = (eslemeler) => eslemeler?.map(({ bolumler, ...karar }) => ({
      ...karar, ...(bolumler ? { bolumler: [...bolumler].sort() } : {})
    })).sort((a, b) => a.kaynak.localeCompare(b.kaynak));
    assert.deepEqual(kaynakKararlari(kararlar), [
      { kaynak: 'Y0', karar: 'ata', bolumler: ['one_cikan_gelismeler', 'ozel_1'] },
      { kaynak: 'Y1', karar: 'ata', bolumler: ['ozel_1'] },
      { kaynak: 'Y2', karar: 'haric' }
    ], 'Üretim isteği ek bilginin iki hedefini, Word belgesinin atamasını ve PDF dışlamasını taşımalı.');
    assert.ok(basliklar.some((metin) => metin.includes('Tedarik ve Entegrasyon Süreci')), `Kaynak atanan özel bölüm tuvalde olmalı: ${basliklar.join(' | ')}`);
    await inceleOnaylaIndir(page, cikti, senaryo.ad, basliklar);
    const taslakYolu = new RegExp('/executive/drafts/' + sonTaslakKimligi.get(page) + '$', 'u');
    const devam = Promise.withResolvers();
    const geciktir = async (route) => {
      if (route.request().method() === 'GET') {
        await devam.promise;
      }
      await route.fallback();
    };
    await page.route(taslakYolu, geciktir);
    try {
      await page.reload();
      await Promise.all([
        page.waitForRequest((request) => request.method() === 'GET' && taslakYolu.test(request.url()), { timeout: 15000 }),
        yoneticiRaporunuAc(page)
      ]);
      const kapsam = page.getByRole('combobox', { name: 'Yetkili kapsam', exact: true });
      await ayarSekmesi(page, 'Rapor');
      await kapsam.selectOption('proje');
      await (await kaynakKarti(page)).getByRole('textbox', { name: /Ek bilgi/u }).fill('Tedarikçi onayı gecikti; entegrasyon testi Aralık ortasına kaydı.');
      assert.equal(await olusturDugmesi(page).isDisabled(), true, 'Kayıtlı yerleşim okunmadan üretim başlamamalı.');
      devam.resolve();
      const onay = page.getByRole('button', { name: 'Yeni kapsam için yerleşimi onayla', exact: true });
      await onay.waitFor();
      await yapiKarti(page);
      const pdf = kart.getByRole('combobox', { name: /^sentetik-rapor-chromium\.pdf.* yerleşimi$/u });
      await pdf.waitFor();
      assert.equal(await pdf.inputValue(), 'haric', 'Kayıtlı dışlama yeni kapsam seçilince otomatiğe dönmemeli.');
      assert.equal(await olusturDugmesi(page).isDisabled(), true, 'Yeni kapsamda üretim açık yerleşim onayını beklemeli.');
      await ayarSekmesi(page, 'Rapor');
      assert.equal(await kapsam.inputValue(), 'proje');
      await onay.click();
      page.once('dialog', (dialog) => dialog.accept());
      const [yeniden] = await Promise.all([page.waitForRequest(uretimIstegiMi), olusturVeBekle(page)]);
      const secim = yeniden.postDataJSON().yapilandirma;
      assert.equal(secim.istek.kapsam.tur, 'proje');
      assert.deepEqual(kaynakKararlari(secim.yapi.kaynak_esleme), kaynakKararlari(kararlar));
    } finally {
      devam.resolve();
      await page.unroute(taslakYolu, geciktir);
    }

  }, { kaynaklar: true });
}

/** S4 · Kaynak atanmış özel bölüm kaldırılırken açık karar istenir; kaynak sessizce taşınmaz. */
export async function raporYapisiBolumKaldirma(page, { url, cikti, senaryo }) {
  await raporStudyosuTamAkis(page, url, async () => {
    await (await kaynakKarti(page)).locator('input[type="file"]').setInputFiles(ornekKaynak('sentetik-rapor-libreoffice.docx'));
    const kart = await yapiKarti(page);
    const secim = kart.getByRole('combobox', { name: /^sentetik-rapor-libreoffice\.docx.* yerleşimi$/u });
    await kart.getByRole('button', { name: /^Özel bölüm oluştur ve ata/u }).click();
    await kart.getByRole('textbox', { name: /^Özel bölüm başlığı/u }).fill('Mevzuat ve Uyum');
    await kart.getByRole('button', { name: 'Mevzuat ve Uyum bölümünü kaldır' }).click();
    const panel = kart.locator('.ers-structure-resolve');
    await panel.waitFor();
    assert.match(await panel.textContent(), /Yalnızca bu bölüme atanmış kaynaklar/u);
    await page.waitForFunction(() => document.activeElement?.dataset?.ersFocus === 'ozel_1:karar');
    await yapiKartiSigiyor(page, senaryo.ad);
    await kartGoruntusu(page, cikti, `${senaryo.ad}-karar-paneli`);
    assert.equal(await kart.getByRole('textbox', { name: /^Özel bölüm başlığı/u }).count(), 1, 'Karar verilmeden bölüm kaldırılmamalı.');
    await panel.getByRole('radio', { name: 'Rapora dahil etme' }).check();
    const uygula = panel.getByRole('button', { name: 'Uygula ve bölümü kaldır' });
    await (await kaynakKarti(page)).getByRole('textbox', { name: /Ek bilgi/u }).fill('Sonradan eklenen sentetik kaynak.');
    await yapiKarti(page);
    await kart.getByRole('combobox', { name: 'Ek bilgi yerleşimi' }).selectOption('ata');
    await kart.getByRole('group', { name: 'Ek bilgi için bölümler' }).getByRole('button', { name: 'Mevzuat ve Uyum' }).click();
    assert.equal(await uygula.isDisabled(), true, 'Etkilenen kaynaklar değişince önceki dışlama uygulanmamalı.');
    assert.equal(await panel.getByRole('radio', { name: 'Rapora dahil etme' }).isChecked(), false);
    await panel.getByRole('radio', { name: 'Rapora dahil etme' }).check();
    await uygula.click();
    assert.equal(await kart.getByRole('combobox', { name: 'Ek bilgi yerleşimi' }).inputValue(), 'haric');
    await kart.getByRole('textbox', { name: /^Özel bölüm başlığı/u }).waitFor({ state: 'detached' });
    assert.equal(await secim.inputValue(), 'haric', 'Kaynak yöneticinin kararıyla rapor dışı bırakılmalı.');
    await page.waitForFunction(() => document.activeElement?.dataset?.ersFocus === 'ekle');
    await yapiKartiSigiyor(page, senaryo.ad);
  }, { kaynaklar: true });
}

/** S5 · İsteğe bağlı bölüm kapatma: kaynak atanmışsa karar paneli; Vazgeç odağı korur; gelişmiş anahtar kilitli. */
export async function raporYapisiIstegeBagliKapatma(page, { url, senaryo }) {
  await raporStudyosuTamAkis(page, url, async () => {
    await (await kaynakKarti(page)).locator('input[type="file"]').setInputFiles(ornekKaynak('sentetik-rapor-chromium.pdf'));
    const kart = await yapiKarti(page);
    await kart.getByRole('combobox', { name: /^sentetik-rapor-chromium\.pdf.* yerleşimi$/u }).selectOption('ata');
    await kart.getByRole('group', { name: /^sentetik-rapor-chromium\.pdf.* için bölümler$/u }).getByRole('button', { name: 'Riskler, Engeller ve Bağımlılıklar' }).click();
    const anahtar = kart.getByRole('switch', { name: 'Riskler, Engeller ve Bağımlılıklar bölümü raporda' });
    await anahtar.click();
    const panel = kart.locator('.ers-structure-resolve');
    await panel.waitFor();
    await panel.getByRole('button', { name: 'Vazgeç' }).click();
    await panel.waitFor({ state: 'detached' });
    assert.equal(await anahtar.getAttribute('aria-checked'), 'true', 'Vazgeçince bölüm açık kalmalı.');
    await anahtar.and(page.locator(':focus')).waitFor();
    const gelismisAyarlar = await ayarSekmesi(page, 'Gelişmiş');
    const gelismis = gelismisAyarlar.getByRole('switch', { name: /Riskler/u });
    assert.equal(await gelismis.isDisabled(), true, 'Kaynak atanmış bölüm gelişmiş seçeneklerden kapatılamamalı.');
    await gelismisAyarlar.getByText(/Bu bölüme kaynak atanmış/u).waitFor();
    await yapiKarti(page);
    await anahtar.click();
    await panel.getByRole('radio', { name: 'Otomatik yerleştir' }).check();
    await panel.getByRole('button', { name: 'Uygula ve bölümü kapat' }).click();
    assert.equal(await anahtar.getAttribute('aria-checked'), 'false');
    assert.equal(await kart.getByRole('combobox', { name: /^sentetik-rapor-chromium\.pdf.* yerleşimi$/u }).inputValue(), 'otomatik');
    await yapiKartiSigiyor(page, senaryo.ad);
  }, { kaynaklar: true });
}

/** S6 · Teknik başlık doğrulaması: yinelenen ve ayrılmış başlık Türkçe hatayla reddedilir; üretim kapalıdır. */
export async function raporYapisiGecersizBaslik(page, { url, cikti, senaryo }) {
  const kurumsalBaslik = 'Bölgesel Faaliyetlerin Kurumsal Koordinasyon, İzleme, İlerleme ve Dönem Sonu Değerlendirmesi';
  await raporStudyosuTamAkis(page, url, async () => {
    const kart = await yapiKarti(page);
    await kipSec(page, 'Özelleştirilmiş');
    const oneCikan = kart.getByRole('textbox', { name: 'Dönemin Öne Çıkan Gelişmeleri bölümünün başlığı' });
    const cakisma = kart.getByText(/^Bu başlık başka bir bölümde/u);
    await oneCikan.fill('genel sonuç   ve DEĞERLENDİRME');
    await cakisma.nth(1).waitFor();
    assert.equal(await cakisma.count(), 2, 'Teknik olarak eşdeğer iki başlığın ikisi de işaretlenmeli.');
    assert.equal(await oneCikan.getAttribute('aria-invalid'), 'true', 'Düzenlenen alan geçersiz olarak bildirilmeli.');
    await page.getByText(/Her bölüm başlığı raporda tek olmalıdır/u).first().waitFor();
    assert.equal(await olusturDugmesi(page).isDisabled(), true, 'Yinelenen başlıkla rapor oluşturulamamalı.');
    await kartGoruntusu(page, cikti, `${senaryo.ad}-yinelenen`);
    await oneCikan.fill('Ekler');
    await page.waitForFunction(() => [...document.querySelectorAll('.ers-structure .ers-field-error')].filter((el) => el.textContent.startsWith('Bu başlık başka bir bölümde')).length === 1);
    assert.equal(await olusturDugmesi(page).isDisabled(), true, 'Ayrılmış başlıkla rapor oluşturulamamalı.');
    await oneCikan.fill('x'.repeat(100));
    assert.equal(await oneCikan.inputValue(), 'x'.repeat(100));
    await oneCikan.press('End');
    await page.keyboard.type('y');
    assert.equal(await oneCikan.inputValue(), 'x'.repeat(100), 'Başlık sınırı aşılmamalı; metin sessizce kırpılmamalı, giriş reddedilmeli.');
    await kart.getByText('Karakter sınırına ulaşıldı.').waitFor();
    assert.notEqual(await oneCikan.getAttribute('aria-invalid'), 'true');
    assert.deepEqual(await oneCikan.evaluate((input) => {
      input.setSelectionRange(12, 24);
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', 'İ'.repeat(20));
      const kabul = input.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
      return [kabul, input.selectionStart, input.selectionEnd];
    }), [false, 12, 24]);
    const satirliMetin = `${'S\u0327'.repeat(49)}\n\n\n${'G\u0306'.repeat(50)}`;
    assert.deepEqual(await oneCikan.evaluate((input, text) => {
      input.select();
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', text);
      const kabul = input.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
      return [kabul, input.selectionStart, input.selectionEnd];
    }, satirliMetin), [false, 100, 100]);
    assert.equal(await oneCikan.inputValue(), satirliMetin.replace(/\n+/u, ' ').normalize('NFC'));
    await oneCikan.fill('');
    await page.waitForFunction(() => !document.querySelector('.ers-structure .ers-field-error'));
    await kart.getByRole('button', { name: 'Özel bölüm ekle' }).click();
    const ozel = kart.getByRole('textbox', { name: /^Özel bölüm başlığı/u });
    await ozel.fill('Özel bölüm');
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(url).origin });
    await page.evaluate(() => navigator.clipboard.writeText(' yeni\nsatır'));
    await ozel.press('End');
    await ozel.press('ControlOrMeta+v');
    assert.equal(await ozel.inputValue(), 'Özel bölüm yeni satır', 'Pano satır sonları tek boşluğa dönüşmeli.');
    await ozel.press('ControlOrMeta+z');
    assert.equal(await ozel.inputValue(), 'Özel bölüm', 'Yapıştırma tek yerel geri alma işlemi olmalı.');
    for (const pano of ['Ş', 'S\u0327']) {
      await ozel.fill('ABCD');
      await ozel.evaluate((input) => input.setSelectionRange(2, 2));
      await page.evaluate((text) => navigator.clipboard.writeText(text), pano);
      await ozel.press('ControlOrMeta+v');
      assert.equal(await ozel.inputValue(), 'ABŞCD');
      await ozel.press('ControlOrMeta+z');
      assert.equal(await ozel.inputValue(), 'ABCD', 'Tek satırlı yapıştırma da geri alınabilmeli.');
    }
    await ozel.fill('Santiye işleri');
    await ozel.evaluate((input) => input.setSelectionRange(1, 1));
    await page.evaluate(() => navigator.clipboard.writeText('\u0327'));
    await ozel.press('ControlOrMeta+v');
    assert.equal(await ozel.inputValue(), 'Şantiye işleri');
    await ozel.press('ControlOrMeta+z');
    assert.equal(await ozel.inputValue(), 'Santiye işleri');
    assert.deepEqual(await ozel.evaluate((input) => [input.selectionStart, input.selectionEnd]), [1, 1]);
    await ozel.fill('Santiye, Santiye');
    for (const imlec of [1, 10]) {
      await ozel.evaluate((input, offset) => input.setSelectionRange(offset, offset), imlec);
      await ozel.press('ControlOrMeta+v');
    }
    assert.equal(await ozel.inputValue(), 'Şantiye, Şantiye');
    await ozel.press('ControlOrMeta+z');
    await ozel.press('ControlOrMeta+z');
    assert.equal(await ozel.inputValue(), 'Santiye, Santiye');
    assert.deepEqual(await ozel.evaluate((input) => [input.selectionStart, input.selectionEnd]), [1, 1]);
    await ozel.press('a');
    assert.equal(await ozel.inputValue(), 'Saantiye, Santiye');
    const uzunBaslik = 'x'.repeat(99);
    await ozel.fill(uzunBaslik);
    await ozel.press('End');
    const cdp = await page.context().newCDPSession(page);
    try {
      for (const text of ['z', 'zh', 'zho', 'zhon', 'zhong']) {
        await cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
      }
      assert.equal(await ozel.inputValue(), `${uzunBaslik}zhong`, 'IME ön düzenlemesi sınırda kesilmemeli.');
      await cdp.send('Input.insertText', { text: '中' });
      assert.equal(await ozel.inputValue(), `${uzunBaslik}中`, 'IME tamamlandığında sınıra uyan karakter saklanmalı.');
      await ozel.evaluate((input) => input.setSelectionRange(2, 4));
      await cdp.send('Input.imeSetComposition', { text: '三字符', selectionStart: 3, selectionEnd: 3 });
      await cdp.send('Input.insertText', { text: '三字符' });
      assert.deepEqual(await ozel.evaluate((input) => [input.value, input.selectionStart, input.selectionEnd]),
        [uzunBaslik + '中', 2, 4], 'IME sınırı aşınca özgün seçim geri gelmeli.');
    } finally {
      await cdp.detach();
    }
    await ozel.fill('Ekip Faaliyetleri ve İlerleme');
    const yaklasimlar = kart.locator('.ers-structure-approaches');
    await yaklasimlar.locator('input[value="mevcut"]').focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await yaklasimlar.locator('input:focus').inputValue(), 'faaliyet');
    assert.equal(await ozel.getAttribute('aria-invalid'), 'true');
    await page.keyboard.press('ArrowRight');
    assert.equal(await yaklasimlar.locator('input:focus').inputValue(), 'proje');
    assert.notEqual(await ozel.getAttribute('aria-invalid'), 'true');
    await ozel.fill('Program ve Portföy Performansı');
    await yaklasimSec(page, 'Program ve portföy odaklı');
    await page.waitForFunction(() => document.activeElement?.dataset?.ersFocus === 'ozel_1:baslik');
    await ozel.fill('Program değerlendirmesi');
    const amac = kart.getByRole('textbox', { name: /Bölümün amacı.*Özel bölüm 1/u });
    await amac.fill('Geçersiz\u034F amaç');
    assert.equal(await amac.getAttribute('aria-invalid'), 'true');
    assert.notEqual(await ozel.getAttribute('aria-invalid'), 'true');
    await amac.fill('Geçerli amaç');
    const risk = kart.getByRole('textbox', { name: 'Riskler, Engeller ve Bağımlılıklar bölümünün başlığı' });
    await risk.fill('Ekler');
    await kart.getByRole('switch', { name: 'Ekler bölümü raporda' }).click();
    assert.equal(await olusturDugmesi(page).isDisabled(), true);
    assert.equal(await risk.isEnabled(), true);
    await risk.fill('');
    assert.equal(await kart.getByRole('switch', { name: 'Riskler, Engeller ve Bağımlılıklar bölümü raporda' }).getAttribute('aria-checked'), 'false');
    assert.equal(await olusturDugmesi(page).isDisabled(), false, 'Geçerli yapıyla üretim açılmalı.');
    const oncekiGorunum = page.viewportSize();
    await page.setViewportSize({ width: 840, height: oncekiGorunum.height });
    const varsayilan = kart.getByText(`Varsayılan: ${kurumsalBaslik}`, { exact: true });
    await varsayilan.waitFor();
    assert.equal(await varsayilan.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), true, 'Kurumsal başlığın tümü orta genişlikte okunmalı.');
    await yapiKartiSigiyor(page, senaryo.ad);
    await page.setViewportSize(oncekiGorunum);
  }, { kurumsalBasliklar: { yonetici_degerlendirmesi: kurumsalBaslik } });
}

/** S7 · Özel bölüm sınırı: altı özel bölüm, on iki anlatı bölümü; dar ekranda taşma yok. */
export async function raporYapisiSinir(page, { url, cikti, senaryo }) {
  await raporStudyosuTamAkis(page, url, async () => {
    const kart = await yapiKarti(page);
    await kipSec(page, 'Özelleştirilmiş');
    const ekle = kart.getByRole('button', { name: 'Özel bölüm ekle' });
    for (let adim = 0; adim < 6; adim++) await ekle.click();
    await kart.getByText('6/6 özel bölüm · 12/12 anlatı bölümü').waitFor();
    assert.equal(await ekle.isDisabled(), true, 'Sınırda özel bölüm eklenememeli.');
    await kart.getByText('Özel bölüm sınırına ulaşıldı.').waitFor();
    assert.equal(await kart.getByRole('textbox', { name: /^Özel bölüm başlığı/u }).count(), 6);
    for (const kimlik of [1, 6]) {
      await kart.getByRole('textbox', { name: `Özel bölüm başlığı (Özel bölüm ${kimlik})`, exact: true }).waitFor();
      await kart.getByRole('combobox', { name: `Bölüm türü — Özel bölüm ${kimlik}`, exact: true }).waitFor();
    }
    assert.equal(await olusturDugmesi(page).isDisabled(), false, 'Sınırdaki geçerli yapı üretilebilmeli.');
    await yapiKartiSigiyor(page, senaryo.ad);
    await kartGoruntusu(page, cikti, `${senaryo.ad}-kart`);
    const [istek, basliklar] = await Promise.all([page.waitForRequest(uretimIstegiMi), olusturVeBekle(page)]);
    const kimlikler = istek.postDataJSON()?.yapilandirma?.yapi?.bolumler.map(({ kimlik }) => kimlik);
    assert.deepEqual(kimlikler.filter((kimlik) => kimlik.startsWith('ozel_')), Array.from({ length: 6 }, (_, i) => 'ozel_' + (i + 1)));
    assert.equal(basliklar.filter((baslik) => /^Yeni Bölüm [1-6]$/u.test(baslik)).length, 6);
  });
}

/** S8 · Akıllı oluşturmaya dönüş özelleştirmeleri kaldıracaksa önce sorulur; Vazgeç değişiklik yapmaz. */
export async function raporYapisiKipDonusu(page, { url, cikti, senaryo }) {
  await raporStudyosuTamAkis(page, url, async () => {
    const kart = await yapiKarti(page);
    await kipSec(page, 'Özelleştirilmiş');
    await kart.getByRole('textbox', { name: 'Genel Sonuç ve Değerlendirme bölümünün başlığı' }).fill('Sonuç ve Öneriler');
    await kipSec(page, 'Akıllı rapor oluşturma');
    const onay = kart.getByRole('alertdialog');
    await onay.waitFor();
    await page.waitForFunction(() => document.activeElement?.dataset?.ersFocus === 'kip:vazgec');
    await page.keyboard.press('Control+k');
    assert.equal(await page.locator('.cmd-panel').count(), 0, 'kipli onay penceresi açıkken komut paleti açılmaz');
    await page.keyboard.press('Shift+Tab');
    assert.ok(await onay.getByRole('button', { name: 'Akıllı oluşturmaya geç' }).evaluate((button) => button === document.activeElement));
    await page.keyboard.press('Tab');
    await kart.locator('input[data-ers-focus="genel_sonuc:baslik"]').evaluate((input) => input.focus());
    await page.waitForFunction(() => document.activeElement?.dataset?.ersFocus === 'kip:vazgec');
    await yapiKartiSigiyor(page, senaryo.ad);
    await kartGoruntusu(page, cikti, `${senaryo.ad}-onay`);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.activeElement?.dataset?.ersFocus === 'kip:ozel');
    assert.equal(await kart.getByRole('textbox', { name: 'Genel Sonuç ve Değerlendirme bölümünün başlığı' }).inputValue(), 'Sonuç ve Öneriler');
    await kipSec(page, 'Akıllı rapor oluşturma');
    await kart.getByRole('alertdialog').getByRole('button', { name: 'Akıllı oluşturmaya geç' }).click();
    await page.waitForFunction(() => document.activeElement?.dataset?.ersFocus === 'kip:akilli');
    await kart.locator('details.ers-structure-preview > summary').click();
    await kart.locator('.ers-structure-preview li').filter({ hasText: 'Genel Sonuç ve Değerlendirme' }).waitFor();
    const ozet = await raporOzeti(page, 'Rapor yapısı');
    await ozet.filter({ hasText: 'Mevcut kurumsal yapı' }).waitFor();
    await yapiKarti(page);
    await page.emulateMedia({ forcedColors: 'active' });
    const seciliKip = kart.locator('.seg > label.is-active');
    assert.notEqual(await seciliKip.evaluate((el) => getComputedStyle(el).outlineStyle), 'none', 'Zorlanmış renklerde seçili kip dış çizgiyle görünür olmalı.');
    await yapiKartiSigiyor(page, senaryo.ad);
  });
}

/** S9 · Yerleşim gezinmede korunur, yalnızca geçerli oturumdaki belgeler için uygulanır. */
export async function raporYapisiEskimisYerlesim(page, { url, cikti, senaryo }) {
  await raporStudyosuTamAkis(page, url, async () => {
    await (await kaynakKarti(page)).locator('input[type="file"]').setInputFiles([
      ornekKaynak('sentetik-rapor-libreoffice.docx'), ornekKaynak('sentetik-rapor-chromium.pdf')
    ]);
    const kart = await yapiKarti(page);
    const wordYerlesimi = kart.getByRole('combobox', { name: /^sentetik-rapor-libreoffice\.docx.* yerleşimi$/u });
    const pdfYerlesimi = kart.getByRole('combobox', { name: /^sentetik-rapor-chromium\.pdf.* yerleşimi$/u });
    await pdfYerlesimi.waitFor();
    await page.waitForFunction(() => window.dispatchEvent(new Event('beforeunload', { cancelable: true })));
    await wordYerlesimi.selectOption('haric');
    await pdfYerlesimi.selectOption('haric');
    assert.ok(await page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }))),
      'Gönderilmemiş dışlama tarayıcı ayrılma uyarısını etkinleştirmeli.');
    const studyoyaDon = async () => {
      await sayfayiAc(page, 'ozet', 'Ana sayfa');
      await yoneticiRaporunuAc(page);
    };
    await studyoyaDon();
    await yapiKarti(page);
    assert.equal(await wordYerlesimi.inputValue(), 'haric', 'İlk üretimden önce gezinince belge kararı korunmalı.');
    const oncekiBasliklar = await olusturVeBekle(page);
    await studyoyaDon();
    await page.locator('.ers-paper').waitFor();
    await page.getByRole('button', { name: /^1\. Yapılandır/u }).click();
    await yapiKarti(page);
    assert.equal(await wordYerlesimi.inputValue(), 'haric', 'Taslak sürdürülünce aynı oturumdaki dışlama korunmalı.');
    assert.equal(await olusturDugmesi(page).isDisabled(), false, 'Geçerli dışlama yeniden üretime izin vermeli.');

    let okumayiSurdur;
    const okumaKapisi = new Promise((resolve) => { okumayiSurdur = resolve; });
    const taslakYolu = /\/executive\/drafts\/[^/?]+$/u;
    let okumaSayisi = 0;
    const geciktir = async (route) => {
      if (route.request().method() === 'GET') {
        okumaSayisi += 1;
        await okumaKapisi;
      }
      await route.fallback();
    };
    await page.route(taslakYolu, geciktir);
    const notAlani = page.getByRole('region', { name: /^Ek kaynaklar/u }).getByRole('textbox', { name: /Ek bilgi/u });
    try {
      await Promise.all([
        page.waitForRequest((request) => request.method() === 'GET' && taslakYolu.test(request.url())),
        studyoyaDon()
      ]);
      await kipSec(page, 'Özelleştirilmiş');
      assert.ok(await kart.getByRole('radio', { name: 'Akıllı rapor oluşturma' }).isDisabled(), 'Taslak okunurken Akıllı kip seçilemez.');
      assert.ok(await kart.getByRole('button', { name: 'Özel bölüm ekle' }).isDisabled(), 'Kayıtlı bölüm sayısı okunmadan yeni bölüm eklenmez.');
      await pdfYerlesimi.selectOption('haric');
      await pdfYerlesimi.selectOption('otomatik');
      await studyoyaDon();
      await kaynakKarti(page);
      assert.equal(okumaSayisi, 1, 'Tutulan yapılandırma bekleyen taslak okumasını çoğaltmamalı.');
      await notAlani.fill('Taslak açılırken yazılan not.');
    } finally {
      okumayiSurdur();
      await page.unroute(taslakYolu, geciktir);
    }
    await page.getByRole('button', { name: /^(Mevcut taslağa dön|Taslağa dön)/u }).waitFor();
    assert.equal(await notAlani.inputValue(), 'Taslak açılırken yazılan not.');
    await yapiKarti(page);
    assert.equal(await wordYerlesimi.inputValue(), 'haric', 'İkinci bağlamada kaydedilmiş ve dokunulmamış dışlama korunmalı.');
    assert.equal(await pdfYerlesimi.inputValue(), 'otomatik', 'İlk taslak okuması beklerken otomatiğe döndürülen karar korunmalı.');

    await wordYerlesimi.selectOption('otomatik');
    await studyoyaDon();
    await page.getByRole('button', { name: /^(Mevcut taslağa dön|Taslağa dön)/u }).waitFor();
    await yapiKarti(page);
    assert.equal(await wordYerlesimi.inputValue(), 'otomatik', 'Mevcut taslak sürdürülünce son karar korunmalı.');
    await wordYerlesimi.selectOption('haric');
    await studyoyaDon();
    await page.getByRole('button', { name: /^(Mevcut taslağa dön|Taslağa dön)/u }).waitFor();
    await yapiKarti(page);
    assert.equal(await wordYerlesimi.inputValue(), 'haric', 'Yeniden üretim için verilen dışlama kaybolmamalı.');
    page.once('dialog', (dialog) => dialog.accept());
    await (await kaynakKarti(page)).getByRole('button', { name: 'sentetik-rapor-libreoffice.docx, belge 1, kaldır', exact: true }).click();
    await page.getByRole('button', { name: 'Yapı sekmesini aç' }).click();
    const uyari = kart.locator('.ers-structure-stale');
    await uyari.waitFor();
    assert.match(await uyari.textContent(), /artık bulunmayan 1 kaynak/u);
    assert.equal(await olusturDugmesi(page).isDisabled(), true, 'Eskimiş yerleşimle rapor oluşturulamamalı.');
    await page.getByText('Kaynak yerleşiminde artık bulunmayan kaynak var.', { exact: false }).first().waitFor();
    await yapiKartiSigiyor(page, senaryo.ad);
    await kartGoruntusu(page, cikti, `${senaryo.ad}-uyari`);
    await uyari.getByRole('button', { name: 'Yerleşimden kaldır' }).click();
    await uyari.waitFor({ state: 'detached' });
    assert.equal(await olusturDugmesi(page).isDisabled(), false, 'Yerleşim temizlenince üretim açılmalı.');
    const kaynaklar = await kaynakKarti(page);
    const temizle = kaynaklar.getByRole('button', { name: 'Tümünü temizle' });
    page.once('dialog', (dialog) => dialog.accept());
    await temizle.click();
    await temizle.waitFor({ state: 'detached' });
    await kaynaklar.locator('input[type="file"]').setInputFiles(ornekKaynak('sentetik-rapor-libreoffice.docx'));
    await yapiKarti(page);
    await kart.getByRole('combobox', { name: /libreoffice\.docx \(Y1\) yerleşimi/u }).selectOption('haric');
    await kaynakKarti(page);
    await kaynaklar.getByRole('button', { name: 'Oturum seçimini kaldır' }).click();
    await kaynaklar.locator('input[type="file"]').setInputFiles(ornekKaynak('sentetik-rapor-chromium.pdf'));
    await kaynaklar.getByRole('button', { name: 'sentetik-rapor-chromium.pdf, belge 1, kaldır', exact: true }).waitFor();
    await yapiKarti(page);
    await uyari.waitFor();
    assert.equal(await kart.getByRole('combobox', { name: /chromium\.pdf.*yerleşimi/u }).count(), 0, 'Başka oturumdaki Y1 önceki yerleşimi devralmamalı.');
    await page.getByRole('button', { name: 'Mevcut taslağa dön', exact: true }).waitFor();
    await uyari.getByRole('button', { name: 'Yerleşimden kaldır' }).click();
    assert.equal(await kart.getByRole('combobox', { name: /chromium\.pdf \(Y1\) yerleşimi/u }).inputValue(), 'otomatik');

    await pdfYerlesimi.selectOption('haric');
    await kipSec(page, 'Özelleştirilmiş');
    const yeniBaslik = 'Yeni Kaynak Oturumunun Sonuçları';
    assert.ok(!oncekiBasliklar.includes(yeniBaslik), 'Yeni taslak önceki tuvalden farklı bir başlık taşımalı.');
    await kart.getByRole('textbox', { name: 'Genel Sonuç ve Değerlendirme bölümünün başlığı' }).fill(yeniBaslik);
    const yeniBasliklar = await olusturVeBekle(page);
    assert.ok(yeniBasliklar.includes(yeniBaslik), 'Tarayıcı yeniden üretimden dönen yeni taslağı tuvale yerleştirmeli.');
    await page.getByRole('button', { name: /^1\. Yapılandır/u }).click();
    await kaynakKarti(page);
    await notAlani.fill('Sentetik ek bilgi.');
    await yapiKarti(page);
    await kart.getByRole('combobox', { name: 'Ek bilgi yerleşimi' }).selectOption('haric');
    await kaynakKarti(page);
    await notAlani.fill('');
    await yapiKarti(page);
    await uyari.waitFor();
    await page.getByRole('button', { name: 'Mevcut taslağa dön', exact: true }).click();
    await page.locator('.ers-paper').waitFor();
    const uretimIstekleri = [];
    const izle = (istek) => {
      if (uretimIstegiMi(istek)) uretimIstekleri.push(istek);
    };
    page.on('request', izle);
    try {
      const yenidenOlustur = page.getByRole('button', { name: 'Yeniden oluştur', exact: true });
      await yenidenOlustur.focus();
      await yenidenOlustur.press('Enter');
      await uyari.waitFor();
      assert.equal(await olusturDugmesi(page).isDisabled(), true);
      assert.equal(await page.getByRole('button', { name: /^1\. Yapılandır/u }).evaluate((dugme) => dugme === document.activeElement),
        true, 'Eskimiş yerleşim yeniden üretimi engellerse klavye odağı Yapılandır adımına geçmeli.');
      assert.equal(uretimIstekleri.length, 0, 'Eskimiş yerleşimle üretim isteği gönderilmemeli.');
    } finally {
      page.off('request', izle);
    }
  }, { kaynaklar: true });
}

/** Kayıtlı oturum doğrulanınca yerel dışlama ve açık Otomatik kararı birlikte geri gelir. */
export async function raporYapisiKaynakOturumunaDonus(page, { url, cikti, senaryo }) {
  await raporStudyosuTamAkis(page, url, async () => {
    const kart = await yapiKarti(page);
    const kaynak = await kaynakKarti(page);
    const word = kart.getByRole('combobox', { name: /libreoffice\.docx \(Y1\) yerleşimi/u });
    const pdf = kart.getByRole('combobox', { name: /chromium\.pdf \(Y2\) yerleşimi/u });
    await kaynak.locator('input[type="file"]').setInputFiles([
      ornekKaynak('sentetik-rapor-libreoffice.docx'), ornekKaynak('sentetik-rapor-chromium.pdf')
    ]);
    await yapiKarti(page);
    await pdf.selectOption('haric');
    await olusturVeBekle(page);
    await page.getByRole('button', { name: /^1\. Yapılandır/u }).click();
    await word.selectOption('haric');
    await pdf.selectOption('otomatik');
    await kaynakKarti(page);
    await kaynak.getByRole('button', { name: 'Oturum seçimini kaldır' }).click();
    await yapiKarti(page);
    await kart.getByRole('button', { name: 'Yerleşimden kaldır' }).click();
    await kaynakKarti(page);
    await kaynak.locator('summary').filter({ hasText: 'Önceki kaynak oturumları' }).click();
    await kaynak.getByRole('button', { name: 'Oturumu aç' }).click();
    await yapiKarti(page);
    await pdf.waitFor();
    assert.equal(await word.inputValue(), 'haric', 'doğrulanan oturumda yerel dışlama geri gelir');
    assert.equal(await pdf.inputValue(), 'otomatik', 'eski kayıt açık Otomatik kararını ezemez');
    await kartGoruntusu(page, cikti, `${senaryo.ad}-kararlar`);
  }, { kaynaklar: true });
}

export async function raporYapisiOncekiTaslak(page, { url, cikti, senaryo }) {
  await raporStudyosuTamAkis(page, url, async () => {
    const kart = await yapiKarti(page);
    const kaynak = await kaynakKarti(page);
    const word = kart.getByRole('combobox', { name: /libreoffice\.docx \(Y1\) yerleşimi/u });
    const pdf = kart.getByRole('combobox', { name: /chromium\.pdf \(Y2\) yerleşimi/u });
    await kaynak.locator('input[type="file"]').setInputFiles([
      ornekKaynak('sentetik-rapor-libreoffice.docx'), ornekKaynak('sentetik-rapor-chromium.pdf')
    ]);
    await yapiKarti(page);
    await word.selectOption('haric');
    await pdf.selectOption('ata');
    await kart.getByRole('group', { name: /chromium\.pdf.* için bölümler/u })
      .getByRole('button', { name: 'Riskler, Engeller ve Bağımlılıklar' }).click();
    await olusturVeBekle(page);
    const onceki = sonTaslakKimligi.get(page);
    const yapilandir = page.getByRole('button', { name: /^1\. Yapılandır/u });
    await yapilandir.click();
    const baslik = kart.getByRole('textbox', { name: /Genel Sonuç.* bölümünün başlığı/u });
    await baslik.fill('Sonraki taslağın sonuçları');
    await olusturVeBekle(page);
    const son = sonTaslakKimligi.get(page);
    await yapilandir.click();
    await baslik.fill('Bekleyen başlık değişikliği');

    const okuma = Promise.withResolvers();
    const eski = new RegExp(`/executive/drafts/${onceki}$`, 'u');
    await page.route(new RegExp(`/executive/drafts/${son}$`, 'u'), (route) => route.request().method() === 'GET'
      ? route.fulfill({ status: 409, json: { error: { code: 'STUDIO_DRAFT_INVALIDATED', message: 'Kaynak artık kullanılamıyor.', details: { neden: 'kaynak' } } } })
      : route.fallback());
    await page.route(eski, async (route) => {
      if (route.request().method() === 'GET') await okuma.promise;
      await route.fallback();
    });
    const anahtar = kart.getByRole('switch', { name: 'Riskler, Engeller ve Bağımlılıklar bölümü raporda' });
    const panel = kart.locator('.ers-structure-resolve');
    const uygula = panel.getByRole('button', { name: 'Uygula ve bölümü kapat' });
    try {
      await sayfayiAc(page, 'ozet', 'Ana sayfa');
      await Promise.all([
        page.waitForRequest((request) => request.method() === 'GET' && eski.test(request.url())),
        yoneticiRaporunuAc(page)
      ]);
      await yapiKarti(page);
      assert.equal(await anahtar.isDisabled(), true);
    } finally {
      okuma.resolve();
    }

    const vazgec = page.getByRole('button', { name: 'Kayıtlı kararlar olmadan yeni rapor' });
    await vazgec.waitFor();
    assert.equal(await anahtar.isDisabled(), true, 'Kaynak kararları doğrulanmadan bölüm kapatılamaz.');
    await panel.waitFor({ state: 'detached' });
    assert.equal(await anahtar.getAttribute('aria-checked'), 'true');
    assert.equal(await pdf.inputValue(), 'ata');
    assert.equal(await word.inputValue(), 'haric');
    page.once('dialog', (dialog) => dialog.accept());
    await vazgec.click();
    await kaynakKarti(page);
    await kaynak.getByRole('button', { name: 'Oturum seçimini kaldır' }).click();
    await kaynak.locator('summary').filter({ hasText: 'Önceki kaynak oturumları' }).click();
    await kaynak.getByRole('button', { name: 'Oturumu aç' }).click();
    await yapiKarti(page);
    await pdf.waitFor();
    assert.equal(await word.inputValue(), 'otomatik', 'Vazgeçilen dışlama yeniden yüklenmemeli.');
    assert.equal(await pdf.inputValue(), 'otomatik', 'Vazgeçilen bölüm ataması yeniden yüklenmemeli.');
    await pdf.selectOption('ata');
    await kart.getByRole('group', { name: /chromium\.pdf.* için bölümler/u })
      .getByRole('button', { name: 'Riskler, Engeller ve Bağımlılıklar' }).click();
    await anahtar.click();
    await panel.getByRole('radio', { name: 'Rapora dahil etme' }).check();
    assert.equal(await uygula.isEnabled(), true);
    await uygula.click();
    await panel.waitFor({ state: 'detached' });
    assert.equal(await anahtar.getAttribute('aria-checked'), 'false');
    assert.equal(await pdf.inputValue(), 'haric');
    await kartGoruntusu(page, cikti, `${senaryo.ad}-yenilenen-kararlar`);
  }, { kaynaklar: true });
}

export async function raporYapisiSecenekYenileme(page, { url, cikti, senaryo }) {
  await raporStudyosuTamAkis(page, url, async () => {
    const kapsam = page.getByRole('combobox', { name: 'Yetkili kapsam' });
    const secenekler = await kapsam.locator('option').allTextContents();
    const secim = await kapsam.inputValue();
    await page.route('**/executive/options', (route) => route.fulfill({ status: 503,
      json: { error: { code: 'DATABASE_UNAVAILABLE', message: 'Sentetik geçici veritabanı hatası.' } } }), { times: 1 });
    await ayarSekmesi(page, 'Yapı');
    await page.getByRole('button', { name: 'Rapor yapısını yeniden yükle' }).click();
    await page.getByText('Rapor seçenekleri yenilenemedi', { exact: true }).waitFor();
    await ayarSekmesi(page, 'Rapor');
    assert.deepEqual(await kapsam.locator('option').allTextContents(), secenekler);
    assert.equal(await kapsam.inputValue(), secim);
    const tekrar = page.getByRole('button', { name: 'Seçenekleri yeniden yükle' });
    assert.ok(await tekrar.isEnabled());
    await page.screenshot({ path: `${cikti}/${senaryo.ad}-yeniden-deneme.png` });
    await tekrar.click();
    await tekrar.waitFor({ state: 'detached' });
  }, { kurumsalBasliklar: null });
}

/** S10 · Büyük yazı ve özel bölüm: kart sığar; karma yaklaşımla üretim, onay ve Word. */
export async function raporYapisiBuyukYazi(page, { url, cikti, senaryo }) {
  await raporStudyosuTamAkis(page, url, async () => {
    const kart = await yapiKarti(page);
    await yaklasimSec(page, 'Karma');
    await kipSec(page, 'Özelleştirilmiş');
    await kart.getByRole('button', { name: 'Özel bölüm ekle' }).click();
    await kart.getByRole('textbox', { name: /^Özel bölüm başlığı/u }).fill('Hizmet Sürekliliği ve Kullanıcı Destek Talepleri');
    await kart.getByRole('textbox', { name: 'Faaliyetler, Projeler ve Performans bölümünün başlığı' }).waitFor();
    await yapiKartiSigiyor(page, senaryo.ad);
    await kartGoruntusu(page, cikti, `${senaryo.ad}-kart`);
    const basliklar = await olusturVeBekle(page);
    assert.ok(basliklar.some((metin) => metin.includes('Faaliyetler, Projeler ve Performans')), `Karma başlık tuvalde olmalı: ${basliklar.join(' | ')}`);
    await inceleOnaylaIndir(page, cikti, senaryo.ad, basliklar);
  });
}

/** S11 · %200 yakınlaştırma: özelleştirilmiş kart ve kaynak yerleşimi sığar. */
export async function raporYapisiYakinlastirma(page, { url, cikti, senaryo }) {
  await raporStudyosuTamAkis(page, url, async () => {
    await (await kaynakKarti(page)).getByRole('textbox', { name: /Ek bilgi/u }).fill('Sentetik bütçe notu.');
    const kart = await yapiKarti(page);
    await kart.getByRole('combobox', { name: 'Ek bilgi yerleşimi' }).selectOption('ata');
    await kart.getByRole('group', { name: 'Ek bilgi için bölümler' }).getByRole('button', { name: 'Proje Faaliyetleri ve İlerleme' }).click();
    await kipSec(page, 'Özelleştirilmiş');
    await kart.getByRole('button', { name: 'Özel bölüm ekle' }).click();
    await kart.getByRole('textbox', { name: /^Özel bölüm başlığı/u }).fill('İ'.repeat(100));
    await kart.getByRole('textbox', { name: /Bölümün amacı/u }).fill('Dönem içi satın alma süreçlerini ve bütçe kullanımını özetle.');
    await yapiKartiSigiyor(page, senaryo.ad);
    await kartGoruntusu(page, cikti, `${senaryo.ad}-kart`);
    await kart.getByRole('button', { name: `${'İ'.repeat(100)} bölümünü kaldır` }).click();
    await page.waitForFunction(() => document.activeElement?.dataset?.ersFocus === 'ekle');
  }, { kaynaklar: true });
}

/** S12 · Klavye: sıra düğmeleriyle taşıma odağı korur; kenara gelince karşı düğmeye geçer; odak görünür. */
export async function raporYapisiKlavye(page, { url, senaryo }) {
  await raporStudyosuTamAkis(page, url, async () => {
    const kart = await yapiKarti(page);
    await tabIleOdaklan(page, kart.locator('input[data-ers-focus="kip:akilli"]'));
    await page.keyboard.press('ArrowRight');
    await kart.locator('.seg > label.is-active').filter({ hasText: 'Özelleştirilmiş' }).waitFor();
    const yukari = kart.getByRole('button', { name: 'Önümüzdeki Dönem Öncelikleri bölümünü yukarı taşı' });
    await tabIleOdaklan(page, yukari);
    for (let adim = 0; adim < 2; adim++) await page.keyboard.press('Enter');
    await page.keyboard.down('Enter');
    await page.keyboard.down('Enter');
    await page.keyboard.up('Enter');
    const ikinciSatir = kart.locator('.ers-structure-row').nth(1);
    await ikinciSatir.getByText('Varsayılan: Önümüzdeki Dönem Öncelikleri', { exact: true }).waitFor();
    await kart.getByRole('status').filter({ hasText: /2\. sıraya taşındı/u }).waitFor();
    const aktif = await page.evaluate(() => document.activeElement?.getAttribute('aria-label'));
    assert.equal(aktif, 'Önümüzdeki Dönem Öncelikleri bölümünü aşağı taşı', 'Kenara gelince odak aşağı taşı düğmesine geçmeli.');
    const odak = kart.locator(':focus-visible');
    assert.ok(await odak.isVisible(), 'Odaktaki taşıma düğmesi görünür olmalı.');
    assert.ok(await odak.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      return rect.top >= 0 && rect.left >= 0 && rect.bottom <= innerHeight && rect.right <= innerWidth;
    }), 'Odaktaki taşıma düğmesi görünüm alanına sığmalı.');
    assert.notEqual(await odak.evaluate((el) => getComputedStyle(el).outlineStyle), 'none', 'Odak görünür olmalı.');
    assert.equal(await kart.getByRole('button', { name: 'Yönetici Değerlendirmesi bölümünü yukarı taşı' }).count(), 0, 'Açılış bölümü taşınamaz.');
    await yapiKartiSigiyor(page, senaryo.ad);
  });
}

/** S13 · Geriye uyum: yapıya dokunulmayan rapor bugünkü başlıklarla üretilir, onaylanır ve indirilir. */
export async function raporYapisiGeriyeUyum(page, { url, cikti, senaryo }) {
  await raporStudyosuTamAkis(page, url, async () => {
    await (await raporOzeti(page, 'Rapor yapısı')).filter({ hasText: 'Mevcut kurumsal yapı' }).waitFor();
    const anahtar = (await sunumKarti(page)).getByRole('switch', { name: 'Akıllı rapor bileşenleri' });
    await anahtar.click();
    assert.equal(await anahtar.getAttribute('aria-checked'), 'false');
    const basliklar = await olusturVeBekle(page, '4i-kompozisyon-1');
    assert.ok(basliklar.some((metin) => metin.includes('Proje Faaliyetleri ve İlerleme')), `Bugünkü başlık korunmalı: ${basliklar.join(' | ')}`);
    await inceleOnaylaIndir(page, cikti, senaryo.ad, basliklar);
  });
}

/** S14 · Program ve portföy odaklı yaklaşım ve tablet görünümü; onay ve Word. */
export async function raporYapisiPortfoy(page, { url, cikti, senaryo }) {
  const { REPORT_BENCH_PROJECTS } = await import('../test/helpers/executiveReportBenchmarkSeed.mjs');
  await raporStudyosuTamAkis(page, url, async () => {
    await page.getByRole('combobox', { name: 'Yetkili kapsam', exact: true }).selectOption('projeler');
    for (const proje of ['Kuzey', 'Meltem']) {
      await page.getByRole('button', { name: 'Proje ekle', exact: true }).click();
      await page.getByRole('option').filter({ has: page.getByText(proje, { exact: true }) }).click();
    }
    assert.equal(await page.getByRole('list', { name: 'Seçili projeler' }).getByRole('listitem').count(), 2);
    await yaklasimSec(page, 'Program ve portföy odaklı');
    await yapiKartiSigiyor(page, senaryo.ad);
    const [istek, basliklar] = await Promise.all([page.waitForRequest(uretimIstegiMi), olusturVeBekle(page)]);
    const { tur, kimlikler } = istek.postDataJSON().yapilandirma.istek.kapsam;
    assert.equal(tur, 'projeler');
    assert.deepEqual([...kimlikler].sort(), [REPORT_BENCH_PROJECTS.KUZEY, REPORT_BENCH_PROJECTS.MELTEM].sort());
    assert.ok(basliklar.some((metin) => metin.includes('Program ve Portföy Performansı')), `Portföy başlığı tuvalde olmalı: ${basliklar.join(' | ')}`);
    await inceleOnaylaIndir(page, cikti, senaryo.ad, basliklar);
  });
}

export async function raporGrafikOdagi(page) {
  const grafik = page.locator('[data-widget="curve"]').getByRole('slider');
  await grafik.focus();
  await page.keyboard.press('ArrowLeft');
  const ipucu = page.locator('[data-widget="curve"] .viz-tip');
  await ipucu.waitFor();
  const kutu = await ipucu.boundingBox();
  const { width, height } = page.viewportSize();
  assert.ok(kutu.x >= 0 && kutu.y >= 0 && kutu.x + kutu.width <= width + 1 && kutu.y + kutu.height <= height + 1, 'Klavyeyle açılan değer penceresi ekranda kalmalı.');
  await page.keyboard.press('Tab');
  assert.ok(await grafik.evaluate((el) => el !== document.activeElement), 'Grafik klavye odağını tutmamalı.');
}

export async function tekerlekYapisikAlan(page) {
  const duzenek = page.locator('#kabul-tekerlek-alani');
  for (const [hedefY, hedefH, engeller] of [
    [190, 20, [[0, 120]]],
    [202, 2, [[0, 99], [101, 99]]]
  ]) {
    await page.evaluate(({ hedefY, hedefH, engeller }) => {
      const alan = document.createElement('div');
      alan.id = 'kabul-tekerlek-alani';
      alan.style.cssText = 'position:fixed;z-index:1000;left:20px;top:100px;width:240px;height:200px;background:white';
      const kaydirici = document.createElement('div');
      kaydirici.style.cssText = 'position:relative;height:100%;overflow:auto';
      const govde = document.createElement('div');
      govde.style.height = '500px';
      const hedef = document.createElement('button');
      hedef.style.cssText = 'position:absolute;left:30px;width:40px;padding:0;border:0;top:' + hedefY + 'px;height:' + hedefH + 'px';
      hedef.addEventListener('click', () => { alan.dataset.tiklandi = 'true'; });
      govde.append(hedef);
      kaydirici.append(govde);
      alan.append(kaydirici);
      for (const [top, height] of engeller) {
        const engel = document.createElement('div');
        engel.style.cssText = 'position:absolute;left:0;width:100px;top:' + top + 'px;height:' + height + 'px;background:#ccc';
        alan.append(engel);
      }
      document.body.append(alan);
      kaydirici.scrollTop = 100;
    }, { hedefY, hedefH, engeller });
    try {
      const hedef = duzenek.getByRole('button');
      assert.equal(await isaretciNoktasi(hedef), null, 'Başlangıçta hedef örtülü olmalı.');
      await erisVeTikla(page, hedef);
      assert.equal(await duzenek.getAttribute('data-tiklandi'), 'true');
    } finally {
      await duzenek.evaluate((el) => el.remove());
    }
  }
}

/**
 * İddia ekinde doğrulanamayan kayıtlar taşıyan belirlenimci yazar: canlı vekil koşularında görülen hata türlerini
 * (paragrafta olmayan kanıt göndergesi, raporda olmayan bölüme bağlanan ama alıntısı tek paragrafta geçen kayıt,
 * hiçbir yere bağlanamayan kayıt, kanıt paketinde olmayan gönderge) sentetik taslağa ekler. Yapı ve paragraf kanıtları geçerlidir; taslak kurtarılır.
 */
async function isaretliIddiaAgGecidi() {
  const { studioGateway, writerResponseFor } = await import('../test/helpers/executiveStudioHarness.mjs');
  return studioGateway((options) => {
    const taslak = JSON.parse(writerResponseFor(options.messages, {
      paragraphText: (bolum) => `${bolum.baslik} döneminde Kuzey hattında saha hazırlığı tamamlandı; test cihazı teslimi iki hafta gecikti.`
    }));
    const [ilk, ikinci, ucuncu] = taslak.bolumler;
    const ilkKanit = ilk.paragraflar[0].kanitlar[0];
    ilk.paragraflar.push({ metin: 'Tedarikçi, gecikmenin gümrük işlemlerinden kaynaklandığını ve yeni teslim tarihinin kesinleştiğini bildirdi.', kanitlar: [ilkKanit] });
    const yabanci = ['E1', 'E2', 'E3', 'E4', 'E5'].find((kimlik) => !ikinci.paragraflar[0].kanitlar.includes(kimlik));
    taslak.iddialar.push(
      { bolum: ikinci.kimlik, paragraf: 1, alinti: 'test cihazı teslimi iki hafta gecikti', sinif: 'nesnel_olgu', kanitlar: [yabanci] },
      { bolum: 'tedarik_durumu', paragraf: 1, alinti: 'yeni teslim tarihinin kesinleştiğini', sinif: 'nesnel_olgu', kanitlar: [ilkKanit] },
      { bolum: 'tedarik_durumu', paragraf: 2, alinti: 'bütçe revizyonu onaylandı', sinif: 'nesnel_olgu', kanitlar: [] },
      { bolum: ucuncu.kimlik, paragraf: 1, alinti: 'saha hazırlığı tamamlandı', sinif: 'nesnel_olgu', kanitlar: ['E9999'] }
    );
    return { text: JSON.stringify(taslak) };
  });
}

/** Kartın ve kartı tetikleyen ifadenin birlikte görüntüsü (depo dışındaki kanıt dizinine). */
async function isaretKartiGoruntusu(page, cikti, ad, ifade) {
  if (!cikti) return;
  const kart = page.locator('.ers-issue-card');
  const [a, b] = [await ifade.boundingBox(), await kart.boundingBox()];
  assert.ok(a && b, 'İşaretli ifade ve açıklama kartı görünür olmalı.');
  const gorunum = page.viewportSize();
  const x = Math.max(0, Math.min(a.x, b.x) - 40);
  const y = Math.max(0, Math.min(a.y, b.y) - 40);
  await page.screenshot({ path: `${cikti}/${ad}.png`, clip: {
    x, y, width: Math.min(gorunum.width - x, Math.max(a.x + a.width, b.x + b.width) - x + 40), height: Math.min(gorunum.height - y, Math.max(a.y + a.height, b.y + b.height) - y + 40)
  } });
}

/** Kartın görünüm içinde kaldığını, ifadenin hemen altında ya da üstünde durduğunu ve içeriğini doğrular. */
async function isaretKartiAcik(page, ifade, ad) {
  const kart = page.locator('.ers-issue-card');
  await kart.waitFor({ timeout: 5000 });
  assert.equal(await kart.getAttribute('role'), 'dialog', `${ad}: kart etkileşimli iletişim kutusu olmalı.`);
  assert.equal(await kart.getAttribute('aria-modal'), 'false', `${ad}: kart odağı hapsetmemeli.`);
  assert.match(await kart.locator('.rich-tip-head').textContent(), /Dayanağı doğrulanamayan ifade.*İşaret \d+ \/ 4/u);
  assert.match(await kart.textContent(), /Modelin işaret ettiği özgün ifade.*Ne yapabilirsiniz\?.*Word belgesine yazılmaz/u);
  await page.waitForFunction(() => document.querySelector('.ers-issue-card')?.style.visibility === 'visible');
  const [a, b, gorunum] = [await ifade.boundingBox(), await kart.boundingBox(), page.viewportSize()];
  assert.ok(a && b, `${ad}: işaretli ifade ve açıklama kartı görünür olmalı.`);
  const close = await kart.getByRole('button', { name: 'Açıklama kartını kapat' }).boundingBox();
  assert.ok(close && close.x >= b.x && close.x + close.width <= b.x + b.width + 1, `${ad}: kapatma düğmesi kart sınırları içinde olmalı.`);
  assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.width <= gorunum.width + 1 && b.y + b.height <= gorunum.height + 1, `${ad}: kart görünüm içinde kalmalı.`);
  assert.ok(Math.abs(b.y - (a.y + a.height)) < 24 || Math.abs(b.y + b.height - a.y) < 24, `${ad}: kart ifadenin hemen altında ya da üstünde açılmalı.`);
  return kart;
}

/**
 * S15 · Doğrulanamayan iddia kayıtları: taslak düşmez; ifade dalgalı çizgiyle işaretlenir, üzerine gelince açıklama
 * kartı açılır; işaretli ifadeyi düzenlemek kaydı kapatmaz (yalnızca metin içi süsleme düşer ve liste bunu bildirir);
 * açık kayıt onayı engeller; “İnceledim, kararımı verdim” kararıyla onay ve indirme açılır; karardan sonraki içerik
 * değişikliği kararları geçersiz kılar; Word belgesi işaret izi taşımaz.
 */
export async function raporYapisiIsaretliIddia(page, { url, cikti, senaryo }) {
  const ilkKorumaYanitsiz = senaryo.ilkKorumaYanitsiz === true;
  await raporStudyosuTamAkis(page, url, async () => {
    const basliklar = await olusturVeBekle(page);
    const kagit = page.locator('.ers-paper');
    await kagit.locator('.ers-claim-issues.has-open').first().waitFor();
    assert.equal(await kagit.locator('.ers-claim-issue').count(), 4, 'Dört kayıt işaretlenmeli (üçü bölümde, biri belgenin genelinde).');
    const ifadeler = kagit.locator('.ers-claim-phrase.is-acik');
    assert.equal(await ifadeler.count(), 3, 'Bölüme bağlanan üç ifade işaretlenmeli.');
    assert.ok(await ifadeler.evaluateAll((nodes) => nodes.every((node) => {
      const style = getComputedStyle(node);
      return style.textDecorationLine.includes('underline') && style.textDecorationStyle === 'wavy';
    })), 'Her açık ifadenin görünür dalgalı alt çizgisi olmalı.');
    assert.ok(await page.locator('.ers-outline .ers-flag.is-issue').count() >= 1, 'Anahat işaretli bölümü göstermeli.');

    // Üzerine gelince kart açılır; Esc kapatır.
    const ifade = kagit.locator('.ers-claim-phrase.is-acik').first();
    await ifade.scrollIntoViewIfNeeded();
    await ifade.hover();
    await isaretKartiAcik(page, ifade, senaryo.ad);
    await isaretKartiGoruntusu(page, cikti, `${senaryo.ad}-duzenle-kart`, ifade);
    if (cikti) await page.screenshot({ path: `${cikti}/${senaryo.ad}-duzenle.png` });
    await page.keyboard.press('Escape');
    await page.locator('.ers-issue-card').waitFor({ state: 'detached' });

    if (senaryo.dokunmatik) {
      const acikKayit = kagit.locator('.ers-claim-issue.is-acik').filter({ has: page.getByRole('button', { name: /^Metinde göster — İşaret /u }) }).first();
      await acikKayit.getByRole('button', { name: /^Metinde göster — İşaret /u }).tap();
      const acikKart = page.locator('.ers-issue-card');
      const gorunum = page.viewportSize();
      try {
        await page.setViewportSize({ width: 844, height: 240 });
        await page.waitForFunction(() => {
          const kart = document.querySelector('.ers-issue-card');
          const govde = kart?.querySelector('.rich-tip-body');
          if (!govde) return false;
          const kutu = kart.getBoundingClientRect();
          return kutu.top >= 0 && kutu.bottom <= innerHeight && govde.clientHeight >= 64 && govde.scrollHeight > govde.clientHeight;
        });
        await page.touchscreen.tap(2, 2);
        await acikKart.waitFor({ state: 'detached' });
      } finally {
        await page.setViewportSize(gorunum);
      }
      await acikKayit.getByRole('button', { name: /^Metinde göster — İşaret /u }).tap();
      await acikKart.getByRole('button', { name: 'Açıklama kartını kapat', exact: true }).tap();
      await acikKart.waitFor({ state: 'detached' });
      assert.equal(await kagit.locator('.ers-claim-issue.is-acik').count(), 4, 'Dokunarak kapatma kararları değiştirmemeli.');
    }

    // İşaretli ifadeyi düzenlemek kaydı kapatmaz: alt çizgi kalkar, kayıt kaydedildikten sonra da açık kalır.
    await page.mouse.move(0, 0);
    const duzenlenen = kagit.locator('.ers-claim-phrase.is-acik').filter({ hasText: 'yeni teslim tarihinin kesinleştiğini' });
    await duzenlenen.click();
    await duzenlenen.evaluate((ifade) => {
      const aralik = document.createRange();
      aralik.selectNodeContents(ifade);
      const secim = window.getSelection();
      secim.removeAllRanges();
      secim.addRange(aralik);
    });
    await page.keyboard.insertText('yeni teslim tarihinin henüz kesinleşmediğini');
    await page.waitForFunction(() => document.querySelectorAll('.ers-paper .ers-claim-phrase.is-acik').length === 2, null, { timeout: 5000 });
    await page.locator('.ers-save.is-saved').first().waitFor({ timeout: 15000 });
    assert.equal(await kagit.locator('.ers-claim-issue.is-acik').count(), 4, 'Metin düzenlemesi hiçbir işareti kapatmamalı.');
    const bulunamayan = kagit.locator('.ers-claim-issue').filter({ hasText: 'yeni teslim tarihinin kesinleştiğini' });
    await bulunamayan.getByRole('button', { name: /^Metinde göster — İşaret /u }).click();
    await bulunamayan.getByText('Son gösterme denemesinde ifade için güvenilir bir konum bulunamadı', { exact: false }).waitFor();
    if (cikti) await page.screenshot({ path: `${cikti}/${senaryo.ad}-bulunamayan.png` });

    // İncele: açık kayıt onayı engeller; kart incelemede de açılır.
    await page.getByRole('button', { name: /^4\. İncele ve Onayla/u }).click();
    const ilerleme = page.getByRole('progressbar', { name: /^İncelenen bölüm/u });
    await ilerleme.waitFor();
    for (let adim = 0; adim < 16; adim++) {
      const [simdi, toplam] = [Number(await ilerleme.getAttribute('aria-valuenow')), Number(await ilerleme.getAttribute('aria-valuemax'))];
      if (simdi === toplam) break;
      await page.getByRole('button', { name: 'Bu bölümü inceledim', exact: true }).click();
      await page.waitForFunction(([onceki]) => Number(document.querySelector('.ers-progress')?.getAttribute('aria-valuenow')) > onceki, [simdi]);
    }
    await page.locator('.ers-statement input[type="checkbox"]').check();
    const onay = page.getByRole('button', { name: 'Raporu onayla', exact: true });
    assert.equal(await onay.isDisabled(), true, 'Açık işaret varken onay düğmesi devre dışı olmalı.');
    await page.locator('.ers-approval-checks .is-blocking').filter({ hasText: '4 işaretli ifade için karar bekleniyor' }).waitFor();
    // Düzenlenen ifade güncel metinde bulunmaz ve satır içinde işaretlenmez; karar bekleyen ifadesi görünen bölüm seçilir.
    const isaretliBolumler = page.locator('.ers-review-item').filter({ has: page.locator('.ers-review-tag.is-issue') });
    const incelemeIfadesi = page.locator('.ers-review-text .ers-claim-phrase.is-acik').first();
    for (let sira = 0, adet = await isaretliBolumler.count(); sira < adet; sira++) {
      await isaretliBolumler.nth(sira).click();
      if (await incelemeIfadesi.count()) break;
    }
    await incelemeIfadesi.hover();
    const kart = await isaretKartiAcik(page, incelemeIfadesi, `${senaryo.ad} inceleme`);
    if (cikti) await page.screenshot({ path: `${cikti}/${senaryo.ad}-incele-engel.png` });
    const metinde = page.locator('.ers-review-card').getByRole('button', { name: /^Metinde göster — İşaret /u }).first();
    const kanitlar = kart.getByRole('button', { name: 'Bölüm kanıtları', exact: true });
    await metinde.focus();
    await page.keyboard.press('Enter');
    await kart.waitFor();
    await kanitlar.focus();
    await page.keyboard.press('Escape');
    await kart.waitFor({ state: 'detached' });
    assert.equal(await metinde.evaluate((dugme) => document.activeElement === dugme), true, 'Escape odağı işaretin düğmesine döndürmeli.');
    await page.keyboard.press('Enter');
    await kart.waitFor();
    await kanitlar.focus();
    await page.keyboard.press('Enter');
    await kart.waitFor({ state: 'detached' });
    assert.equal(await page.locator('.ers-review-card .ers-disclosure-toggle').evaluate((dugme) => document.activeElement === dugme && dugme.getAttribute('aria-expanded') === 'true'),
      true, 'Kanıta geçerken odak açılan bölümün düğmesine taşınmalı.');
    await metinde.focus();
    await page.keyboard.press('Enter');
    const taslakYolu = `/executive/drafts/${sonTaslakKimligi.get(page)}`;
    const korumaOkumasi = ilkKorumaYanitsiz ? page.waitForResponse((yanit) => yanit.request().method() === 'GET'
      && new URL(yanit.url()).pathname.endsWith(taslakYolu)) : null;
    const [okuma] = await Promise.all([korumaOkumasi, kart.getByRole('button', { name: 'İnceledim, kararımı verdim' }).click()]);
    if (ilkKorumaYanitsiz) assert.ok(okuma.ok(), 'Yanıtı kaybolan koruma kararı gerçek taslak okunarak doğrulanmalı.');
    await page.locator('.ers-review-text .ers-claim-phrase.is-korundu').first().waitFor();
    await page.locator('.ers-approval-checks .is-blocking').filter({ hasText: '3 işaretli ifade için karar bekleniyor' }).waitFor();
    await page.mouse.move(0, 0);

    // Kalan kararlar Düzenle aşamasındaki listeden klavyeyle verilir.
    await page.getByRole('button', { name: /^3\. Düzenle/u }).click();
    const kararVer = async (kalan) => {
      for (; kalan > 0; kalan -= 1) {
        const dugme = kagit.getByRole('button', { name: /^İnceledim, kararımı verdim — İşaret /u }).first();
        await dugme.focus();
        await page.keyboard.press('Enter');
        await page.waitForFunction((beklenen) => document.querySelectorAll('.ers-paper .ers-claim-issue.is-acik').length === beklenen, kalan - 1);
        assert.equal(await page.evaluate(() => document.activeElement?.closest('.ers-paper') !== null), true, 'Karar odağı belgeden çıkarmamalı.');
      }
    };
    await kararVer(3);
    assert.equal(await kagit.locator('.ers-claim-issues.has-open').count(), 0, 'Bütün işaretler için karar verilmeli.');
    if (cikti) await page.screenshot({ path: `${cikti}/${senaryo.ad}-kararlar.png` });
    // Karardan sonraki gerçek içerik değişikliği bütün kararları geçersiz kılar (sözleşmenin bilinçli tutucu ödünleşimi).
    const ilkParagraf = kagit.locator('.ProseMirror p').first();
    await ilkParagraf.click();
    await page.keyboard.press('End');
    await page.keyboard.insertText(' Ek not.');
    await page.waitForFunction(() => document.querySelectorAll('.ers-paper .ers-claim-issue.is-acik').length === 4, null, { timeout: 15000 });
    await kararVer(4);

    const hedef = await inceleOnaylaIndir(page, cikti, senaryo.ad, basliklar);
    const { readZipEntries } = await import('../test/helpers/docxPackage.mjs');
    const xml = [...readZipEntries(readFileSync(hedef)).entries()].filter(([ad]) => ad.endsWith('.xml')).map(([, veri]) => veri.toString('utf8')).join('\n');
    for (const iz of ['İnceledim', 'Karar bekliyor', 'doğrulanamadı', 'Modelin işaret ettiği', 'bütçe revizyonu onaylandı']) {
      assert.equal(xml.includes(iz), false, `Word belgesi işaret izi taşımamalı: ${iz}`);
    }
    assert.match(xml, /yeni teslim tarihinin henüz kesinleşmediğini/u, 'Yöneticinin düzeltmesi belgede yer almalı.');
  }, { agGecidi: await isaretliIddiaAgGecidi(), ilkKorumaYanitsiz });
}


// ── 4I-E3A sunum kartı ve rapor planı: gerçek Stüdyo hizmetiyle uçtan uca ───────────────────────────────────

const raporPlani = (page) => page.getByRole('region', { name: 'Rapor planı' });
const SUNUM_ETIKETLERI = Object.freeze({ duzyazi_agirlikli: 'Anlatı odaklı', temel: 'Dengeli', ayrintili: 'Veri zengin' });
const AYRINTI_ETIKETLERI = Object.freeze({ kisa: 'Yönetici Özeti', standart: 'Standart', kapsamli: 'Kapsamlı' });

/**
 * Seçili sunum ve ayrıntıda bileşen durumlarının beklenen metni (uygulamadan bağımsız, sözleşmeden yazılmış). Kanonik
 * stilin gösterge kartları açık, geciken ve yaklaşan görev sayılarını gösterdiğinden Şekil 1 aynı dağılımı ayrıca
 * çizmez (son kabul kapısı: aynı değer raporda bir kez gösterilir).
 */
function beklenenBilesenDurumlari(gorsel, ayrinti, ekler = true) {
  if (gorsel === 'duzyazi_agirlikli') return ['Bu sunumda yok', 'Bu sunumda yok', 'Bu sunumda yok', 'Bu sunumda yok', 'Dahil'];
  const ek = ekler && (gorsel === 'ayrintili' || ayrinti === 'kapsamli') ? 'Veriye bağlı' : 'Bu sunumda yok';
  return ['Veriye bağlı', 'Bu sunumda yok', 'Veriye bağlı', ek, 'Dahil'];
}

/** Bir bölgenin tamamının görüntüsü (çalışma alanı kendi içinde kaydığı için görünüm geçici olarak uzatılır). */
async function bolgeGoruntusu(page, bolge, cikti, ad) {
  if (!cikti) return;
  const onceki = page.viewportSize();
  const yukseklik = await bolge.evaluate((el) => Math.ceil(el.getBoundingClientRect().height));
  await page.setViewportSize({ width: onceki.width, height: Math.min(8000, Math.max(onceki.height, yukseklik + 240)) });
  try {
    await bolge.evaluate((el) => el.scrollIntoView({ block: 'start' }));
    await kareyiBekle(page);
    const kutu = await bolge.boundingBox();
    assert.ok(kutu, `${ad}: bölge görüntü için görünür olmalı.`);
    await page.screenshot({ path: `${cikti}/${ad}.png`, clip: { x: Math.max(0, kutu.x - 8), y: Math.max(0, kutu.y - 8), width: Math.min(onceki.width, kutu.width + 16), height: kutu.height + 16 } });
  } finally {
    await page.setViewportSize(onceki);
  }
}

/** Bölge ve çalışma alanı yatay taşmaz; bölgedeki görünür öğeler bölge sınırını aşmaz. */
async function bolgeSigiyor(page, bolge, ad) {
  assert.equal(await calismaAlaniTasmasi(page), 0, `${ad}: çalışma alanı yatay kaymamalı.`);
  const tasanlar = await bolge.evaluate((kart) => {
    const sinir = kart.getBoundingClientRect();
    return [...kart.querySelectorAll('input:not([type="radio"]), button, label, li, strong, small, span, div')]
      .filter((el) => el.getClientRects().length && el.getBoundingClientRect().right > sinir.right + 1)
      .map((el) => `${el.localName}.${[...el.classList].join('.')} (${Math.round(el.getBoundingClientRect().right - sinir.right)} px)`);
  });
  assert.deepEqual(tasanlar, [], `${ad}: bölgedeki öğeler sınırı aşmamalı.`);
  assert.ok(await bolge.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), `${ad}: bölge kendi içinde taşmamalı.`);
}

/** Seçeneği klavyeyle (Tab ile gruba girip ok tuşlarıyla) ya da işaretçiyle seçer; odak halkasını doğrular. */
async function radyoSec(page, grup, etiket, { klavye = false, dokunmatik = false } = {}) {
  const ad = new RegExp(`^${etiket}`, 'u');
  const hedef = grup.getByRole('radio', { name: ad });
  if (!klavye) {
    // `has` konumlayıcısı etikete göreli çözülür; bu yüzden sayfa kökünden başlayan kısa konumlayıcı verilir.
    const kart = grup.locator('label').filter({ has: page.getByRole('radio', { name: ad }) });
    await (dokunmatik ? kart.tap() : kart.click());
  } else {
    await tabIleOdaklan(page, grup.locator('input[type="radio"]:checked'));
    for (let adim = 0; adim < 4 && !(await hedef.isChecked()); adim++) await page.keyboard.press('ArrowRight');
    assert.ok(await hedef.evaluate((el) => document.activeElement === el && el.matches(':focus-visible')), `${etiket}: ok tuşu sonrası odak seçili seçenekte olmalı.`);
    const halka = await hedef.evaluate((el) => getComputedStyle(el.closest('label')).outlineStyle);
    assert.notEqual(halka, 'none', `${etiket}: klavye odağı görünür halkayla gösterilmeli.`);
  }
  assert.ok(await hedef.isChecked(), `${etiket} seçilmeli.`);
}

/**
 * S-E3A · Sunum kartı ve rapor planı. Senaryonun `sunumAyari` alanı sunum, ayrıntı, özel yapı, kaynak, klavye, zorunlu
 * renk ve belge indirme adımlarını belirler. Bileşen durumları metinle (renk değil) ve gerçek yapılandırmadan
 * doğrulanır; isteğe bağlı olarak rapor oluşturulur, onaylanır ve Word belgesi depo dışındaki kanıt dizinine yazılır.
 */
export async function raporSunumPlani(page, { url, cikti, senaryo }) {
  const ayar = senaryo.sunumAyari ?? {};
  const gorsel = ayar.gorsel ?? 'temel';
  const ayrinti = ayar.ayrinti ?? 'standart';
  const giris = { klavye: Boolean(ayar.klavye), dokunmatik: Boolean(senaryo.dokunmatik) };
  if (ayar.zorunluRenk) await page.emulateMedia({ forcedColors: 'active' });
  await raporStudyosuTamAkis(page, url, async () => {
    const sunum = await sunumKarti(page);
    await sunum.waitFor();
    if (ayar.stilYok) {
      assert.equal(await raporPlani(page).locator('.ers-plan-item').count(), 0, 'Kurumsal stil yüklenemezse bölüm planı gösterilmemeli.');
      await (await ayarSekmesi(page, 'Yapı')).getByText(/Kurumsal rapor stili yüklenemediği için/u).waitFor();
      await sunumKarti(page);
      await radyoSec(page, sunum.getByRole('radiogroup', { name: 'Görsel sunum' }), SUNUM_ETIKETLERI[gorsel], giris);
      assert.equal(await sunum.getByRole('switch', { name: 'Ekler' }).isDisabled(), true);
      assert.equal(await sunum.locator('.ers-anatomy .is-appendix').count(), 0);
      await bolgeSigiyor(page, sunum, senaryo.ad);
      await bolgeGoruntusu(page, sunum, cikti, `${senaryo.ad}-sunum`);
      return;
    }
    const plan = raporPlani(page);
    await plan.waitFor();
    await ayarSekmesi(page, 'Rapor');
    if (ayrinti !== 'standart') {
      await radyoSec(page, page.getByRole('radiogroup', { name: 'Ayrıntı düzeyi' }), AYRINTI_ETIKETLERI[ayrinti], giris);
    }
    const sinir = { kisa: '24', standart: '45', kapsamli: '60' }[ayrinti];
    await page.getByRole('radiogroup', { name: 'Ayrıntı düzeyi' }).locator('label.is-active .ers-option-meta')
      .filter({ hasText: `Anlatı için en çok ${sinir} görev` }).waitFor();
    await sunumKarti(page);
    if (gorsel !== 'temel') await radyoSec(page, sunum.getByRole('radiogroup', { name: 'Görsel sunum' }), SUNUM_ETIKETLERI[gorsel], giris);
    if (ayar.kapak === 'acik') await radyoSec(page, sunum.getByRole('radiogroup', { name: 'Kurumsal kapak' }), 'Beyaz kapak', giris);
    // Uzun kapak başlığı: kartta kırpılmadan sığmalı ve Word belgesine aynen taşınmalı.
    if (ayar.kapakBasligi) await sunum.getByRole('textbox', { name: 'Kapak başlığı' }).fill(ayar.kapakBasligi);
    const durumlar = sunum.locator('.ers-component-state');
    const beklenenDurumlar = beklenenBilesenDurumlari(gorsel, ayrinti);
    if (ayar.eksizSablon) beklenenDurumlar[3] = 'Bu sunumda yok';
    assert.deepEqual(await durumlar.allTextContents(), beklenenDurumlar, `${senaryo.ad}: bileşen durumları`);
    assert.ok(await sunum.locator('.ers-anatomy').evaluateAll((items) => items.every((el) => el.getAttribute('aria-hidden') === 'true')),
      'Şematik sayfa çizimi ekran okuyucudan gizlenmeli.');
    await (await raporOzeti(page, 'Sunum')).filter({ hasText: SUNUM_ETIKETLERI[gorsel] }).waitFor();

    if (ayar.ozelYapi) {
      const kart = await yapiKarti(page);
      await kipSec(page, 'Özelleştirilmiş');
      await kart.getByRole('button', { name: 'Özel bölüm ekle' }).click();
      await kart.getByRole('textbox', { name: /^Özel bölüm başlığı/u }).fill(ayar.ozelBaslik);
      await kart.getByRole('textbox', { name: /Bölümün amacı/u }).fill('Dönem içindeki tedarik kararlarını ve bekleyen onayları özetle.');
      if (ayar.kaynak) {
        await (await kaynakKarti(page)).locator('input[type="file"]').setInputFiles(ornekKaynak('sentetik-rapor-chromium.pdf'));
        await yapiKarti(page);
        await kart.getByRole('combobox', { name: /^sentetik-rapor-chromium\.pdf.* yerleşimi$/u }).selectOption('ata');
        await kart.getByRole('group', { name: /^sentetik-rapor-chromium\.pdf.* için bölümler$/u }).getByRole('button', { name: ayar.ozelBaslik }).click();
      }
      const ozelSatir = plan.locator('.ers-plan-item.is-custom');
      await ozelSatir.locator('.ers-plan-title').filter({ hasText: ayar.ozelBaslik }).waitFor();
      await ozelSatir.getByText('Özel bölüm', { exact: true }).waitFor();
      if (ayar.kaynak) await ozelSatir.getByRole('button', { name: 'sentetik-rapor-chromium.pdf', exact: true }).waitFor();
    }
    if (ayar.riskleriKapat) {
      await (await ayarSekmesi(page, 'Gelişmiş')).getByRole('switch', { name: /^Riskler/u }).click();
      const kapali = plan.locator('.ers-plan-item.is-kapali').filter({ hasText: /^–Riskler/u });
      await kapali.getByText('Kapalı', { exact: true }).waitFor();
    }
    await sunumKarti(page);

    const satirlar = plan.locator('.ers-plan-item');
    const basliklar = await satirlar.locator('.ers-plan-title').allTextContents();
    assert.deepEqual(basliklar.slice(-2), ['Kaynak ve Yöntem Notu', ayar.eksizSablon ? 'Ekler' : 'Ek A. Kanıt paketindeki görevler'], 'Sunucu bölümleri planın sonunda yer almalı.');
    const ilk = await satirlar.first().textContent();
    if (gorsel === 'duzyazi_agirlikli') assert.doesNotMatch(ilk, /Kartlar/u, 'Anlatı odaklı sunumda kart planlanmamalı.');
    else assert.match(ilk, /Kartlar \(veriye bağlı\)/u, 'Veriye bağlı kart ekran okuyucuya metinle bildirilmeli.');
    const ekSatiri = await satirlar.last().textContent();
    const ekBeklenen = beklenenDurumlar[3];
    const ekler = sunum.getByRole('switch', { name: 'Ekler' });
    const ekUygulanabilir = ekBeklenen !== 'Bu sunumda yok';
    assert.equal(await ekler.getAttribute('aria-checked'), String(ekUygulanabilir), 'Anahtar eklerin uygulanabilirliğini göstermeli.');
    assert.equal(await ekler.isDisabled(), !ekUygulanabilir, 'Ekler anahtarı şablona ve seçili sunuma uygun olmalı.');
    assert.match(ekSatiri, ekUygulanabilir ? /Ek A \(veriye bağlı\)/u : /Bu sunumda yok/u, `${senaryo.ad}: Ekler satırı`);

    if (ayar.eksizSablon) {
      const tercihiKapat = sunum.getByRole('button', { name: 'Ek tercihini kapat' });
      await tabIleOdaklan(page, tercihiKapat);
      await page.keyboard.press('Enter');
      await tercihiKapat.waitFor({ state: 'hidden' });
      const seciliKapak = sunum.getByRole('radiogroup', { name: 'Kurumsal kapak' }).getByRole('radio', { checked: true });
      assert.equal(await seciliKapak.evaluate((input) => input.ownerDocument.activeElement === input),
        true, 'Ek tercihi kapatılınca odak seçili kapakta kalmalı.');
      assert.equal(await ekler.getAttribute('aria-checked'), 'false');
      assert.equal(await ekler.isDisabled(), true);
    }
    if (ayar.klavye) {
      assert.equal(await ekler.isEnabled(), true, 'Klavye senaryosunda Ekler anahtarı etkin olmalı.');
      await tabIleOdaklan(page, ekler);
      await page.keyboard.press('Space');
      assert.equal(await ekler.getAttribute('aria-checked'), 'false');
      await satirlar.last().getByText('Bu sunumda yok', { exact: true }).waitFor();
      await page.keyboard.press('Space');
      assert.equal(await ekler.getAttribute('aria-checked'), 'true');
    }
    if (!ayar.zorunluRenk) {
      await karsitligiDogrula(plan.locator('.ers-plan-item.is-server .ers-plan-title').first(), 'Kaynak notu başlığı okunmalı', 4.5, { kural: 'metin' });
      if (ayar.riskleriKapat) {
        await karsitligiDogrula(plan.getByText('Kapalı', { exact: true }), 'Kapalı bölüm rozeti okunmalı', 4.5, { kural: 'metin' });
      }
    }
    await bolgeSigiyor(page, sunum, `${senaryo.ad} sunum`);
    await bolgeSigiyor(page, plan, `${senaryo.ad} plan`);
    await bolgeGoruntusu(page, sunum, cikti, `${senaryo.ad}-sunum`);
    await bolgeGoruntusu(page, plan, cikti, `${senaryo.ad}-plan`);
    if (ayar.belge) {
      const [istek, tuval] = await Promise.all([page.waitForRequest(uretimIstegiMi), olusturVeBekle(page)]);
      const yapilandirma = istek.postDataJSON()?.yapilandirma;
      assert.equal(yapilandirma?.sunum?.gorseller, gorsel, 'Üretim isteği seçili sunumu taşımalı.');
      assert.equal(yapilandirma?.istek?.ayrinti, ayrinti, 'Üretim isteği seçili ayrıntıyı taşımalı.');
      assert.equal(yapilandirma?.sunum?.ekler, !ayar.eksizSablon, 'Üretim isteği yöneticinin ek tercihini taşımalı.');
      assert.deepEqual(Object.keys(yapilandirma).sort(), ['istek', 'kunye', 'sema', 'sunum', 'yapi', 'yazim'].filter((alan) => alan in yapilandirma).sort(),
        'Üretim isteği E3A için yeni yapılandırma alanı taşımamalı.');
      assert.equal('bolum_sunumu' in yapilandirma || 'bilesenler' in yapilandirma, false, 'Bölüm sunum tercihleri üretime etkinleştirilmemeli.');
      if (ayar.kapak) assert.equal(yapilandirma?.sunum?.kapak, ayar.kapak, 'Üretim isteği seçilen kapak varyantını taşımalı.');
      if (ayar.kapakBasligi) assert.equal(yapilandirma?.kunye?.baslik, ayar.kapakBasligi, 'Üretim isteği uzun kapak başlığını aynen taşımalı.');
      await inceleOnaylaIndir(page, cikti, senaryo.ad, tuval, {
        kanitGorseli: gorsel !== 'duzyazi_agirlikli', kapak: ayar.kapak, ekGorevi: ayar.ekGorevi, kapakBasligi: ayar.kapakBasligi
      });
    }
  }, { kaynaklar: Boolean(ayar.kaynak), kurumsalBasliklar: ayar.stilYok ? null : undefined, eksizSablon: ayar.eksizSablon });
}


// ── 4I-E3B/C akıllı rapor bileşenleri: gerçek Stüdyo hizmetiyle uçtan uca ───────────────────────────────────

/** Stüdyo ve Word başlıklarından "Tablo n" / "Şekil n" numaraları (kompozisyon sırasıyla). */
function baslikNumaralari(metinler) {
  const sonuc = { Tablo: [], Şekil: [] };
  for (const metin of metinler) {
    const eslesme = /^(Tablo|Şekil) (\d+)[:.]/u.exec(metin.trim());
    if (eslesme) sonuc[eslesme[1]].push(Number(eslesme[2]));
  }
  return sonuc;
}

/**
 * Akıllı bileşen akışı: Yapılandır'da öneri açık başlar; tek üretim `4i-kompozisyon-3` taslağı verir; bileşenler
 * anlatıdan sonra, sunucu bloklarından önce görünür; tablo ve şekil numaraları kesintisizdir; geçersiz öneriler bileşen
 * kaydı olarak listelenir ve klavyeyle "Bileşensiz devam et" kararı verilir; onaydan sonra indirilen Word belgesi aynı
 * numaraları ve bileşen sayısını taşır.
 */
export async function raporBilesenleri(page, { url, cikti, senaryo }) {
  const ayar = senaryo.bilesenAyari ?? {};
  const giris = { klavye: Boolean(ayar.klavye), dokunmatik: Boolean(senaryo.dokunmatik) };
  const { componentGateway, evidenceOf } = await import('../test/helpers/reportComponentScenario.mjs');
  const dortSeri = senaryo.gorunum[0] <= 360;
  const agGecidi = componentGateway({ faulty: ayar.sorunlu !== false, fourSeries: dortSeri });
  const haftalik = ayar.haftalik ? await import('../test/helpers/weeklyTeamReportScenario.mjs') : null;
  const studyoAyarlari = haftalik && { sicil: haftalik.WEEKLY_TEAM_LEADER, seed: haftalik.weeklyTeamReportSeed(), now: haftalik.WEEKLY_TEAM_NOW };
  await raporStudyosuTamAkis(page, url, async () => {
    const sunum = await sunumKarti(page);
    await sunum.waitFor();
    const anahtar = sunum.getByRole('switch', { name: 'Akıllı rapor bileşenleri' });
    assert.equal(await anahtar.getAttribute('aria-checked'), 'true', 'Yeni raporda akıllı bileşen önerisi açık başlamalı.');
    if (ayar.eski) {
      await anahtar.click();
      const basliklar = await olusturVeBekle(page, '4i-kompozisyon-1');
      assert.equal(await page.locator('[data-ers-bilesen]').count(), 0, 'Eski yol serbest bileşen göstermemeli.');
      const hedef = await inceleOnaylaIndir(page, cikti, senaryo.ad, basliklar, { kanitGorseli: true });
      const { readZipEntries } = await import('../test/helpers/docxPackage.mjs');
      const ozellikler = readZipEntries(readFileSync(hedef)).get('docProps/custom.xml').toString('utf8');
      assert.doesNotMatch(ozellikler, /BilginKompozisyonSurumu|BilginBilesenSayisi/u);
      return;
    }
    if (ayar.gorsel && ayar.gorsel !== 'temel') await radyoSec(page, sunum.getByRole('radiogroup', { name: 'Görsel sunum' }), SUNUM_ETIKETLERI[ayar.gorsel], giris);
    if (haftalik) {
      await radyoSec(page, (await ayarSekmesi(page, 'Rapor')).getByRole('radiogroup', { name: 'Ayrıntı düzeyi' }), 'Kapsamlı', giris);
      await kipSec(page, 'Özelleştirilmiş');
      await sunumKarti(page);
      const tablo = sunum.getByRole('button', { name: /Faaliyet.*: Tablo$/iu });
      const faaliyet = sunum.locator('.ers-smart-section').filter({ has: page.locator('summary strong', { hasText: /Faaliyet/u }) });
      await faaliyet.locator('summary').click();
      await tablo.click();
      await tablo.click();
      await faaliyet.getByText('Bütün uygun biçimler', { exact: true }).waitFor();
      const altBaslik = sunum.getByRole('button', { name: /Faaliyet.*: Alt başlık$/iu });
      const diger = faaliyet.locator('.ers-smart-chip').filter({ hasNotText: 'Alt başlık' });
      for (const secim of await diger.all()) await secim.click();
      assert.equal(await altBaslik.isDisabled(), true);
      assert.equal(await altBaslik.getAttribute('aria-pressed'), 'false');
      for (const secim of await diger.all()) await secim.click();
      assert.equal(await altBaslik.getAttribute('aria-pressed'), 'true');
      await altBaslik.click();
      const gorseller = sunum.getByRole('radiogroup', { name: 'Görsel sunum' });
      page.once('dialog', (dialog) => dialog.dismiss());
      await gorseller.getByText('Anlatı odaklı', { exact: true }).click();
      assert.equal(await tablo.getAttribute('aria-pressed'), 'true', 'İptal tablo tercihini korumalı.');
      page.once('dialog', (dialog) => dialog.accept());
      await radyoSec(page, gorseller, 'Anlatı odaklı', giris);
      await radyoSec(page, gorseller, SUNUM_ETIKETLERI[ayar.gorsel], giris);
      assert.equal(await tablo.getAttribute('aria-pressed'), 'false', 'Onay, tablo tercihini daraltmalı.');
    }
    if (ayar.kapak === 'acik') await radyoSec(page, sunum.getByRole('radiogroup', { name: 'Kurumsal kapak' }), 'Beyaz kapak', giris);
    if (ayar.kapakBasligi) await sunum.getByRole('textbox', { name: 'Kapak başlığı' }).fill(ayar.kapakBasligi);
    await bolgeGoruntusu(page, sunum, cikti, `${senaryo.ad}-sunum`);
    const basliklar = await olusturVeBekle(page, '4i-kompozisyon-3');
    if (haftalik) {
      const kanit = evidenceOf(agGecidi.calls[0].messages);
      assert.equal(kanit.kanitlar.filter(({ tur }) => tur === 'gorev').length, 50, 'Haftalık ekibin 50 görevi pakette olmalı.');
    }
    const kagit = page.locator('.ers-paper');
    // 4I-E4A: düzenleme tuvalinde bileşenler ayrı bir grupta değil, anlatının içinde çizilir.
    await kagit.locator('[data-ers-bilesen]').first().waitFor();
    assert.equal(await calismaAlaniTasmasi(page), 0, `${senaryo.ad}: çalışma alanı yatay kaymamalı.`);
    const tasanlar = await kagit.evaluate((alan) => {
      const sinir = alan.getBoundingClientRect();
      return [...alan.querySelectorAll('.ers-rc, .ers-callout, .ers-rc-subheading')]
        .filter((el) => el.getBoundingClientRect().right > sinir.right + 1).map((el) => el.dataset.ersBilesen ?? el.className);
    });
    assert.deepEqual(tasanlar, [], `${senaryo.ad}: bileşenler belge sınırını aşmamalı.`);
    const metinTasmasi = await kagit.locator('.ers-rc-caption, .ers-rc-note').evaluateAll((items) =>
      items.filter((el) => {
        const tasiyor = () => el.scrollWidth > el.clientWidth + 1;
        if (tasiyor()) return true;
        if (window.innerWidth > 320) return false;
        const kod = document.createTextNode(' PROJE_KOORDİNASYON_RAPORU_UYGULAMA_ÇALIŞMALARI_2026_V3');
        el.append(kod);
        const sonuc = tasiyor();
        kod.remove();
        return sonuc;
      }).map((el) => el.className));
    assert.deepEqual(metinTasmasi, [], 'Bileşen başlıkları ve kaynak notları kesilmemeli.');
    const studyoBasliklari = baslikNumaralari(await kagit.locator('.ers-rc-caption, .ers-protected .ers-caption').allTextContents());
    for (const [etiket, numaralar] of Object.entries(studyoBasliklari)) {
      assert.deepEqual(numaralar, numaralar.map((_, sira) => sira + 1), `${senaryo.ad}: ${etiket} numaraları kesintisiz olmalı.`);
    }
    // Kartlar açık görev dağılımını gösterdiğinden sunucu Şekil 1'i çizmez; proje tablosunu yineleyen grafik düşer, dönem
    // hareketini gösteren bileşen grafiği Şekil 1 olur.
    if (ayar.gorsel !== 'duzyazi_agirlikli') assert.deepEqual(studyoBasliklari.Şekil, [1], 'Bileşen grafiği numaralanmalı.');
    // Erişilebilirlik: veri bileşenleri ad taşır; grafik metin açıklamasıyla okunur.
    const grafikler = kagit.locator('.ers-rc-chart');
    if (ayar.gorsel !== 'duzyazi_agirlikli') assert.ok(await grafikler.count(), 'Bileşen grafiği görünmeli.');
    assert.ok(await grafikler.evaluateAll((items) => items.every((el) => el.getAttribute('role') === 'img'
      && /^Şekil \d+\. /u.test(el.getAttribute('aria-label') ?? ''))));
    if (dortSeri) {
      const kaydirma = kagit.locator('.ers-column-scroll');
      await kaydirma.scrollIntoViewIfNeeded();
      assert.equal(await kaydirma.getAttribute('role'), 'region');
      await tabIleOdaklan(page, kaydirma);
      for (let i = 0; i < 16; i++) await page.keyboard.press('ArrowRight');
      await page.waitForFunction(() => {
        const alan = document.querySelector('.ers-paper .ers-column-scroll');
        return alan.scrollLeft > 0 && alan.scrollLeft + alan.clientWidth >= alan.scrollWidth - 1;
      }, null, { timeout: 3000 });
      const cubuklar = kagit.locator('.ers-vchart-bar');
      assert.equal(await cubuklar.count(), 4);
      for (const cubuk of await cubuklar.all()) await karsitligiDogrula(cubuk, 'Seri zeminden ayrılmalı', 3);
      await page.emulateMedia({ forcedColors: 'active' });
      try {
        for (const secici of ['.ers-vchart:not(.is-line)']) {
          const grafik = kagit.locator('.ers-rc-body').filter({ has: page.locator(secici) });
          const dolu = grafik.locator('.is-positive');
          assert.ok(await dolu.count() > 0);
          assert.ok(await dolu.evaluateAll((items) => items.every((el) => parseFloat(getComputedStyle(el).borderTopWidth) > 0)));
          const satirlar = grafik.locator('.ers-bar-values li:visible');
          assert.equal(await satirlar.count(), 4);
          const aciklama = await grafik.locator('[role="img"]').getAttribute('aria-label');
          for (const satir of await satirlar.all()) {
            const ad = await satir.locator('strong').textContent();
            const deger = await satir.locator('span').textContent();
            assert.ok(aciklama.includes(ad + ' — ' + deger.replace(': ', ' ')));
          }
        }
      } finally { await page.emulateMedia({ forcedColors: 'none' }); }
    }
    const studyoBilesenSayisi = await kagit.locator('[data-ers-bilesen]').count();
    if (ayar.gorsel === 'duzyazi_agirlikli') assert.equal(await kagit.locator('.ers-rc.is-data, .ers-rc.is-tablo').count(), 0, 'Anlatı odaklı sunumda veri bileşeni olmamalı.');
    if (cikti) {
      await page.screenshot({ path: `${cikti}/${senaryo.ad}-calisma.png` });
      const veri = kagit.locator('.ers-rc.is-data').first();
      if (await veri.count()) {
        await veri.scrollIntoViewIfNeeded();
        await veri.screenshot({ path: `${cikti}/${senaryo.ad}-veri-bileseni.png` });
      }
      const grafik = kagit.locator('.ers-rc.is-grafik').first();
      if (await grafik.count()) {
        await grafik.scrollIntoViewIfNeeded();
        await grafik.screenshot({ path: `${cikti}/${senaryo.ad}-grafik.png` });
      }
      // Bütün bileşenlerin tek tek görüntüsü (görsel inceleme için; tablo, yatay çubuk, çizgi, listeler, vurgu).
      if (ayar.tumBilesenler) {
        const hepsi = kagit.locator('[data-ers-bilesen]');
        for (let sira = 0, adet = await hepsi.count(); sira < adet; sira++) {
          const oge = hepsi.nth(sira);
          await oge.scrollIntoViewIfNeeded();
          await oge.screenshot({ path: `${cikti}/${senaryo.ad}-bilesen-${String(sira + 1).padStart(2, '0')}.png` });
        }
      }
    }
    // Yerel sorunlar: her geçersiz öneri bir bileşen kaydıdır; karar klavyeyle verilir, odak belgede kalır.
    const kayitlar = kagit.locator('.ers-claim-issue.is-component');
    const toplam = await kayitlar.count();
    assert.ok(toplam > 0, 'Geçersiz öneriler bileşen kaydı olarak listelenmeli.');
    assert.equal(await kagit.locator('.ers-claim-issue.is-component').getByRole('button', { name: /^Metinde göster/u }).count(), 0, 'Bileşen kaydında metinde göster yok.');
    const ilk = kayitlar.first();
    await ilk.scrollIntoViewIfNeeded();
    if (cikti) await ilk.locator('xpath=ancestor::*[contains(@class,"ers-claim-issues")]').screenshot({ path: `${cikti}/${senaryo.ad}-bilesen-kaydi.png` });
    for (let kalan = toplam; kalan > 0; kalan -= 1) {
      const dugme = kagit.getByRole('button', { name: /^Bileşensiz devam et — İşaret /u }).first();
      await dugme.focus();
      await page.keyboard.press('Enter');
      await page.waitForFunction((beklenen) => document.querySelectorAll('.ers-paper .ers-claim-issue.is-component.is-acik').length === beklenen, kalan - 1, { timeout: 15000 });
    }
    await kagit.locator('.ers-claim-issue.is-component .ers-claim-issue-state').filter({ hasText: 'Rapor dışında bırakılması onaylandı' }).first().waitFor();
    const hedef = await inceleOnaylaIndir(page, cikti, senaryo.ad, basliklar, { kanitGorseli: ayar.gorsel !== 'duzyazi_agirlikli', kapak: ayar.kapak, kapakBasligi: ayar.kapakBasligi });
    const { readZipEntries } = await import('../test/helpers/docxPackage.mjs');
    const { readDocxStringProperties } = await import('../test/helpers/docxXml.mjs');
    const paket = readZipEntries(readFileSync(hedef));
    const xml = paket.get('word/document.xml').toString('utf8');
    const wordBasliklari = [...xml.matchAll(/<w:p[ >][\s\S]*?<\/w:p>/gu)].map((p) => p[0])
      .filter((p) => p.includes('<w:pStyle w:val="Caption"/>'))
      .map((p) => [...p.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/gu)].map((parca) => parca[1]).join(''));
    assert.deepEqual(baslikNumaralari(wordBasliklari), studyoBasliklari, `${senaryo.ad}: Word ve Stüdyo tablo/şekil numaraları aynı olmalı.`);
    const ozellikler = readDocxStringProperties(paket.get('docProps/custom.xml').toString('utf8'));
    assert.equal(ozellikler.get('BilginKompozisyonSurumu'), '4i-kompozisyon-3');
    assert.equal(Number(ozellikler.get('BilginBilesenSayisi')), studyoBilesenSayisi, 'Word bileşen sayısı Stüdyo ile aynı olmalı.');
    for (const iz of ['GİZLİ-', 'Bileşensiz devam et', 'rapora eklenmedi', 'Karar bekliyor']) assert.equal(xml.includes(iz), false, `Word belgesi iz taşımamalı: ${iz}`);
  }, { agGecidi: ayar.eski ? null : agGecidi, studyoAyarlari });
}


// ── 4I son kabul: akıllı görselleştirme (dokuz grafik türü, kart varyantları, boyut ve dönüşüm) ─────────────────────

/** Word grafik parçasındaki çizim öğesinden grafik türü (Stüdyo `data-ers-cizim` adlarıyla). */
function wordGrafikTuru(cizim, { all }) {
  if (all(cizim, 'c:pieChart').length) return 'pasta';
  if (all(cizim, 'c:doughnutChart').length) return 'halka';
  if (all(cizim, 'c:lineChart').length) return 'cizgi';
  assert.equal(all(cizim, 'c:barChart').length, 1);
  const yon = all(cizim, 'c:barDir')[0]?.getAttribute('val');
  assert.ok(['bar', 'col'].includes(yon), 'Word grafik yönü açıkça belirtilmeli.');
  const gruplama = all(cizim, 'c:grouping')[0]?.getAttribute('val');
  const onEk = { clustered: '', stacked: 'yigilmis_', percentStacked: 'yuzde_yigilmis_' }[gruplama];
  return onEk === undefined ? null : `${onEk}${yon === 'bar' ? 'yatay_cubuk' : 'cubuk'}`;
}

/** Şekil açıklamasının değer kısmı (numara ve tür adı dışarıda): dönüşümden sonra değerler aynı kalmalıdır. */
const sekilDegerleri = (aciklama) => aciklama.replace(/^Şekil \d+\. [^.]+\. /u, '');

/** Aynı değerleri koruyan eş çizim: dönüşüm adımı her kümenin ilk kabul edilen grafiğinde bu çifti kullanır. */
const ES_CIZIM = Object.freeze({
  cubuk: 'yatay_cubuk', yatay_cubuk: 'cubuk', pasta: 'halka', halka: 'pasta', yigilmis_cubuk: 'yigilmis_yatay_cubuk',
  yigilmis_yatay_cubuk: 'yigilmis_cubuk', yuzde_yigilmis_cubuk: 'yuzde_yigilmis_yatay_cubuk', yuzde_yigilmis_yatay_cubuk: 'yuzde_yigilmis_cubuk'
});
const BOYUT_ORANI = Object.freeze({ kompakt: 55, standart: 75, tam: 100 });
// Word metin alanı genişliği (A4, kurumsal kenar boşlukları; EMU).
const WORD_METIN_GENISLIGI = 5731510;

/**
 * Aylık ekip senaryosunda (64 görev, Kasım–Ekim karşılaştırması) grafik uygunluğu ve tekrarsızlık: senaryonun kümesi
 * (`rapor` gerçekçi rapor, `katalog-*` tür kapsamı) tek yazım çağrısıyla üretilir. Az veri taşıyan (iki noktalı çizgi,
 * tek kategorili yığın) ve sunucu kartlarını ya da önceki bir grafiği yineleyen öneriler kendi yerinde düşer ve
 * yöneticiye gerekçesiyle gösterilir; kabul edilen grafikler kompakt ya da standart genişlikte ortalanır, belgeden
 * taşmaz. Grafik boyutu (işaretçi ve klavye), değerleri koruyan biçim dönüşümü ve gerekçeli uygun olmayan biçim
 * (dönemsiz veriye çizgi) model çağırmaz. Onaydan sonra Word belgesinde aynı türler yerel grafik ve gömülü çalışma
 * kitabı olarak, Stüdyodaki boyutla ve aynı numaralarla bulunur; kartların gösterdiği dağılım için Şekil 1 çizilmez.
 */
export async function raporGorsellestirme(page, { url, cikti, senaryo }) {
  const ayar = senaryo.gorselAyari ?? {};
  const giris = { klavye: Boolean(ayar.klavye), dokunmatik: await page.evaluate(() => navigator.maxTouchPoints > 0) };
  const { componentGateway, VISUALIZATION_SETS } = await import('../test/helpers/reportComponentScenario.mjs');
  const aylik = await import('../test/helpers/monthlyTeamReportScenario.mjs');
  const { REPORT_CHART_KIND_LABELS, REPORT_COMPONENT_ISSUE_TEXT } = await import('../src/domain/ai/report/reportComponentComposition.js');
  const kume = ayar.kume ?? 'rapor';
  const beklenen = VISUALIZATION_SETS[kume];
  assert.ok(beklenen, `Bilinmeyen görselleştirme kümesi: ${kume}`);
  const agGecidi = componentGateway({ gorsellestirme: kume });
  const seed = aylik.monthlyTeamReportSeed({ negatifler: !ayar.projeSayisi });
  if (ayar.projeSayisi) {
    const [ilk, ikinci] = seed.projects;
    const acik = seed.tasks.find((task) => task.ProjectId === ilk.ProjectId && task.Status === 'in-progress');
    const ekle = (ProjectId) => {
      const TaskId = '75000000-0000-4000-9000-' + String(seed.tasks.length).padStart(12, '0');
      seed.tasks.push({ ...acik, ProjectId, TaskId, TargetFinish: null, UpdatedAt: acik.CreatedAt, ActualStart: null, Title: 'Planlanan iş ' + seed.tasks.length });
      seed.taskAssignees.push({ TaskId, Sicil: seed.taskAssignees[0].Sicil });
    };
    for (let i = 5; i <= ayar.projeSayisi; i++) {
      const ProjectId = '74000000-0000-4000-9000-' + String(i).padStart(12, '0');
      seed.projects.push({ ...ilk, ProjectId, ProjectCode: 'P' + String(i).padStart(2, '0'), ProjectName: 'Proje ' + i });
      ekle(ProjectId);
    }
    for (const task of seed.tasks) if (task.ProjectId === ikinci.ProjectId && task.Status !== 'done') task.TargetFinish = null;
    for (let i = 5; i < 1000; i++) ekle(ilk.ProjectId);
    for (let i = 6; i < 1000; i++) ekle(ikinci.ProjectId);
  }
  const studyoAyarlari = { sicil: aylik.MONTHLY_TEAM_LEADER, seed, now: aylik.MONTHLY_TEAM_NOW };
  const goruntu = async (ad) => { if (cikti) await page.screenshot({ path: `${cikti}/${senaryo.ad}-${ad}.png` }); };
  await raporStudyosuTamAkis(page, url, async ({ deps }) => {
    const studyo = await import('../src/server/ai/report/reportStudioService.js');
    // Dönem ve karşılaştırma bölmeli seçimdir: odak halkası etiketin içindeki yazıda çizilir.
    const bolmeSec = async (grup, etiket) => {
      const hedef = grup.getByRole('radio', { name: etiket, exact: true });
      if (!giris.klavye) {
        await grup.locator('label').filter({ has: page.getByRole('radio', { name: etiket, exact: true }) }).click();
      } else {
        await tabIleOdaklan(page, grup.locator('input[type="radio"]:checked'));
        for (let adim = 0; adim < 4 && !(await hedef.isChecked()); adim++) await page.keyboard.press('ArrowRight');
        assert.ok(await hedef.evaluate((el) => document.activeElement === el && el.matches(':focus-visible')), `${etiket}: odak seçili seçenekte olmalı.`);
        assert.notEqual(await hedef.evaluate((el) => getComputedStyle(el.nextElementSibling).outlineStyle), 'none', `${etiket}: klavye odağı görünür halkayla gösterilmeli.`);
      }
      assert.ok(await hedef.isChecked(), `${etiket} seçilmeli.`);
    };
    await bolmeSec(page.getByRole('radiogroup', { name: 'Raporlama dönemi' }), 'Aylık');
    await page.getByText('1–30 Kasım 2026', { exact: true }).first().waitFor();
    if (ayar.ayrinti) await radyoSec(page, page.getByRole('radiogroup', { name: 'Ayrıntı düzeyi' }), AYRINTI_ETIKETLERI[ayar.ayrinti], giris);
    await bolmeSec((await ayarSekmesi(page, 'Gelişmiş')).getByRole('radiogroup', { name: 'Dönem karşılaştırması' }), 'Önceki dönem');
    await radyoSec(page, (await sunumKarti(page)).getByRole('radiogroup', { name: 'Görsel sunum' }), SUNUM_ETIKETLERI.ayrintili, giris);
    const basliklar = await olusturVeBekle(page, '4i-kompozisyon-3');
    assert.equal(agGecidi.calls.length, 1, 'Görselleştirme ikinci bir model çağrısı yapmamalı.');
    const kagit = page.locator('.ers-paper');
    await kagit.locator('[data-ers-cizim]').first().waitFor();
    assert.equal(await calismaAlaniTasmasi(page), 0, `${senaryo.ad}: çalışma alanı yatay kaymamalı.`);
    await goruntu('01-calisma');

    // (1) Uygunluk ve tekrarsızlık: düşen öneriler gerekçeleriyle yöneticiye gösterilir; kartlar açık görev dağılımını
    // gösterdiğinden sunucu Şekil 1'i çizmez, tamamlanan kartı önceki dönemi taşır.
    const kayitlar = kagit.locator('.ers-claim-issue.is-component');
    const sorunMetinleri = await kayitlar.allTextContents();
    const beklenenSorun = Object.values(beklenen.sorunlar).reduce((toplam, adet) => toplam + adet, 0);
    assert.equal(sorunMetinleri.length, beklenenSorun, `${kume}: düşen öneri sayısı.`);
    for (const [kod, adet] of Object.entries(beklenen.sorunlar)) {
      const metin = REPORT_COMPONENT_ISSUE_TEXT[kod];
      assert.equal(sorunMetinleri.filter((kayit) => kayit.includes(metin)).length, adet, `${kume}: ${kod} kaydı gerekçesiyle görünmeli.`);
    }
    assert.equal(await kagit.locator('.ers-chart[role="img"]').count(), 0, 'Kartlar açık, geciken ve yaklaşan görevleri gösterdiğinden Şekil 1 çizilmemeli.');
    const tamamlanan = kagit.locator('.ers-kpi').filter({ has: page.getByText('Tamamlanan Görev', { exact: true }) });
    const onceki = tamamlanan.locator('.ers-kpi-desc');
    assert.ok(await onceki.isVisible(), 'Tamamlanan kartının açıklaması görünmeli.');
    assert.match(await onceki.innerText(), /Önceki dönem: 14 · artış \+8 \(\+%57,1\)/u);
    const payCubugu = kagit.locator('.ers-kpi').filter({ hasText: 'Geciken Görev' }).locator('.ers-kpi-track span');
    assert.ok(await payCubugu.isVisible());
    const paylar = await payCubugu.evaluate((el) => [el.getBoundingClientRect().width, el.parentElement.getBoundingClientRect().width]);
    const hedefPay = ayar.projeSayisi ? 3 / (25 + 1989 + ayar.projeSayisi - 4) : 0.2;
    assert.ok(paylar[0] > 0 && Math.abs(paylar[0] - paylar[1] * hedefPay) < 0.1, 'Gecikme çubuğu doğrulanmış payı göstermeli.');
    if (ayar.projeSayisi === 5) {
      await page.emulateMedia({ forcedColors: 'active' });
      try {
        assert.ok(Math.abs((await payCubugu.boundingBox()).width - paylar[1] * hedefPay) < 0.1);
      } finally { await page.emulateMedia({ forcedColors: 'none' }); }
    }
    if (cikti && sorunMetinleri.length) {
      const ilk = kayitlar.first();
      await ilk.scrollIntoViewIfNeeded();
      await ilk.locator('xpath=ancestor::*[contains(@class,"ers-claim-issues")]').screenshot({ path: `${cikti}/${senaryo.ad}-02-dusen-oneriler.png` });
    }

    // (2) Kabul edilen grafikler: küme türleri bir kez çizilir; seyrek grafik dar, hepsi ortalanmış ve belge içindedir.
    const sekilOlc = () => kagit.locator('[data-ers-cizim]').evaluateAll((ogeler) => ogeler.map((el) => {
      const kutu = el.getBoundingClientRect();
      // Üst öğenin iç (içerik) kutusu: dolgu dışarıda bırakılır.
      const ustKutu = el.parentElement.getBoundingClientRect();
      const stil = getComputedStyle(el.parentElement);
      const ust = { left: ustKutu.left + parseFloat(stil.paddingLeft), right: ustKutu.right - parseFloat(stil.paddingRight) };
      const kagitKutusu = el.closest('.ers-paper').getBoundingClientRect();
      return {
        cizim: el.dataset.ersCizim, boyut: el.dataset.ersBoyut, kimlik: el.closest('[data-ers-yer]')?.dataset.ersYer ?? null,
        // Oran yerleşim (CSS) pikseliyle ölçülür: büyük yazı ölçeği CSS yakınlaştırmasıyla uygulanır, sınır değerler CSS pikselidir.
        oran: el.offsetWidth / (el.parentElement.clientWidth - parseFloat(stil.paddingLeft) - parseFloat(stil.paddingRight)),
        icGenislik: el.parentElement.clientWidth - parseFloat(stil.paddingLeft) - parseFloat(stil.paddingRight),
        // Boyut sınırı çizimin kendisi içindir; kutu başlık ve notları da taşır.
        yukseklik: el.querySelector('.ers-rc-chart').getBoundingClientRect().height, merkezFarki: Math.abs((kutu.left + kutu.right) / 2 - (ust.left + ust.right) / 2),
        tasma: Math.max(0, kutu.right - kagitKutusu.right, kagitKutusu.left - kutu.left)
      };
    }));
    const sekiller = await sekilOlc();
    const modelSekilleri = sekiller.filter((sekil) => sekil.kimlik);
    assert.deepEqual(modelSekilleri.map((sekil) => sekil.cizim).sort(), [...beklenen.kabul].sort(), `${kume}: kabul edilen grafik türleri.`);
    assert.equal(modelSekilleri.some((sekil) => sekil.cizim === 'cizgi'), false, 'İki noktalı çizgi grafik çizilmemeli.');
    for (const sekil of sekiller) {
      assert.ok(sekil.merkezFarki <= 1.5, `${sekil.cizim}: şekil ortalanmalı (${sekil.merkezFarki.toFixed(1)} px).`);
      assert.equal(sekil.tasma, 0, `${sekil.cizim}: şekil belge sınırını aşmamalı.`);
      assert.ok(sekil.yukseklik <= 560, `${sekil.cizim}: az veriye büyük grafik çizilmemeli (${Math.round(sekil.yukseklik)} px).`);
    }
    // Biçem kuralı: kompakt %55, standart %75 genişliktedir; okunabilirlik için en az 340 ve 440 piksel (dar belgede tam).
    const beklenenOran = { kompakt: (w) => Math.max(0.55, Math.min(1, 340 / w)), standart: (w) => Math.max(0.75, Math.min(1, 440 / w)), tam: () => 1 };
    for (const sekil of modelSekilleri) {
      const oran = beklenenOran[sekil.boyut](sekil.icGenislik);
      assert.ok(Math.abs(sekil.oran - oran) <= 0.02, `${sekil.cizim}: ${sekil.boyut} genişlik oranı ${sekil.oran.toFixed(2)}, beklenen ${oran.toFixed(2)}.`);
      if (sekil.icGenislik >= 640 && sekil.boyut !== 'tam') assert.ok(sekil.oran < 0.8, `${sekil.cizim}: geniş belgede seyrek grafik metin genişliğinden dar olmalı.`);
    }
    if (kume === 'rapor' && !ayar.projeSayisi) {
      assert.equal(modelSekilleri.find((item) => item.cizim === 'yigilmis_yatay_cubuk').boyut, 'standart');
    }
    // Bağımsız aylık cetvel ve yoğun senaryoda eklenen terminsiz görevler.
    const sayimlar = ayar.projeSayisi === 12
      ? { 'PRJ-PORTAL': [1, 999], 'PRJ-ENTEG': [0, 1000], 'PRJ-ANALIZ': [1, 6], 'PRJ-ALTYAPI': [1, 6],
        ...Object.fromEntries(Array.from({ length: 8 }, (_, i) => ['P' + String(i + 5).padStart(2, '0'), [0, 1]])) }
      : { 'PRJ-PORTAL': [1, 4], 'PRJ-ENTEG': [2, 4], 'PRJ-ANALIZ': [1, 6], 'PRJ-ALTYAPI': [1, 6] };
    const yiginlar = await kagit.locator('.ers-stack').evaluateAll((charts, expected) => charts.map((chart) => {
      const horizontal = chart.classList.contains('is-horizontal');
      const tracks = [...chart.querySelectorAll('.ers-stack-track')].map((track) => track.getBoundingClientRect());
      const parts = [...chart.querySelectorAll('.ers-stack-part')];
      const totals = [...chart.querySelectorAll('.ers-stack-total')].map((el) => Number(el.textContent.split(' ')[0].replaceAll('.', '')));
      const groups = [...chart.querySelectorAll('.ers-stack-group')];
      const codes = groups.map((group) => group.querySelector('.ers-stack-label').firstChild.textContent);
      const lengths = groups.map((group, i) => {
        const bars = group.querySelectorAll('.ers-stack-bar');
        if (bars.length !== 1 || !Object.hasOwn(expected, codes[i])) return false;
        const bar = bars[0];
        const size = horizontal ? 'width' : 'height';
        const ratio = chart.classList.contains('is-percent') ? 1 : totals[i] / Math.max(...totals);
        const length = bar.getBoundingClientRect()[size];
        const values = expected[codes[i]].filter(Boolean);
        const labels = [...bar.querySelectorAll('.ers-stack-value')].map((label) => Number(label.textContent.replaceAll('.', '')));
        if (labels.length !== values.length || labels.some((value, j) => value !== values[j]) || bar.children.length !== values.length) return false;
        return Math.abs(length - tracks[i][size] * ratio) <= 1.5 && values.reduce((sum, n) => sum + n, 0) === totals[i]
          && [...bar.children].every((part, j) => Math.abs(part.getBoundingClientRect()[size] - length * values[j] / totals[i]) <= 1);
      });
      const paper = getComputedStyle(chart.closest('.ers-paper')).backgroundColor;
      return {
        scaled: new Set(codes).size === Object.keys(expected).length && codes.length === Object.keys(expected).length && lengths.every(Boolean),
        aligned: tracks.every((track) => horizontal ? track.width === tracks[0].width : track.bottom === tracks[0].bottom),
        visible: parts.length > 0 && parts.every((part) => {
          const rect = part.getBoundingClientRect();
          const style = getComputedStyle(part);
          return part.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && rect.width > 0 && rect.height > 0
            && style.backgroundColor !== paper && style.backgroundColor !== 'rgba(0, 0, 0, 0)'
            && style.borderLeftWidth === '0px' && style.borderTopWidth === '0px';
        }),
        fits: [...chart.querySelectorAll('.ers-stack-value')].every((label) => !label.offsetWidth
          || (label.scrollWidth <= label.parentElement.clientWidth && label.scrollHeight <= label.parentElement.clientHeight))
      };
    }), sayimlar);
    assert.equal(yiginlar.length, beklenen.kabul.filter((tur) => tur.includes('yigilmis')).length, 'Her yığının çizimi olmalı.');
    if (senaryo.forcedColors) assert.ok(yiginlar.length > 0 && await page.evaluate(() => matchMedia('(forced-colors: active)').matches));
    for (const yigin of yiginlar) assert.deepEqual(yigin, { scaled: true, aligned: true, visible: true, fits: true }, 'Yığınlar hizalı, parçalar görünür ve etiketler eksiksiz olmalı.');
    for (const merkez of await kagit.locator('.ers-slices-total').all()) {
      assert.ok(await merkez.evaluate((el) => {
        const kutu = el.parentElement.querySelector('.ers-slices-hole').getBoundingClientRect();
        return [...el.children].every((satir) => {
          const alan = satir.getBoundingClientRect();
          return Math.hypot(alan.width / 2, Math.max(alan.bottom - kutu.y - kutu.height / 2, kutu.y + kutu.height / 2 - alan.top)) < kutu.width / 2;
        });
      }), 'Toplam ve açıklaması halka boşluğuna sığmalı.');
    }
    if (yiginlar.length && !senaryo.forcedColors && await page.locator('body.theme-light:not(.high-contrast)').count()) {
      await page.locator('body').evaluate((el) => el.classList.add('high-contrast'));
      try {
        const parca = kagit.locator('.ers-stack-part.is-tone-dikkat').first();
        await karsitligiDogrula(parca, 'Geciken görev dolgusu karttan ayrılmalı', 3);
      } finally { await page.locator('body').evaluate((el) => el.classList.remove('high-contrast')); }
    }
    if (kume === 'katalog-b') {
      await page.emulateMedia({ forcedColors: 'active' });
      try {
        const cubuklar = kagit.locator('.ers-rc-hbars .ers-chart-bar.is-positive');
        assert.ok(await cubuklar.count() > 0);
        assert.ok(await cubuklar.evaluateAll((items) => items.every((el) => {
          const box = el.getBoundingClientRect();
          const fill = getComputedStyle(el).backgroundColor;
          return el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && box.width > 0 && box.height > 0
            && fill !== 'rgba(0, 0, 0, 0)' && fill !== getComputedStyle(el.parentElement).backgroundColor;
        })));
      } finally { await page.emulateMedia({ forcedColors: 'none' }); }
    }
    if (senaryo.forcedColors) {
      for (const colorScheme of ['dark', 'light']) {
        await page.emulateMedia({ forcedColors: 'active', colorScheme });
        const parcalar = kagit.locator('.ers-stack-part');
        for (const parca of await parcalar.all()) await karsitligiDogrula(parca, 'Yığın parçası çizim zemininden ayrılmalı', 3);
        const renkler = (secici) => kagit.locator(secici).evaluateAll((items) => items.map((el) => getComputedStyle(el).backgroundColor));
        const anahtarlar = await renkler('.ers-rc-figure:has(.ers-stack) .ers-chart-legend span');
        assert.equal(new Set(anahtarlar).size, 2);
        assert.deepEqual(new Set(anahtarlar), new Set(await renkler('.ers-stack-part')));
        for (const [i, ton] of ['dikkat', 'diger'].entries()) {
          const dolgular = await renkler('.ers-stack-part.is-tone-' + ton);
          assert.ok(dolgular.length && dolgular.every((renk) => renk === anahtarlar[i]));
        }
      }
    }
    const aciklamalar = await kagit.locator('.ers-rc-chart').evaluateAll((items) => items.map((el) => el.getAttribute('aria-label')));
    for (const tur of beklenen.kabul) assert.ok(aciklamalar.some((metin) => metin.includes(`. ${REPORT_CHART_KIND_LABELS[tur]}. `)), `${tur}: şekil türü ekran okuyucuya söylenmeli.`);
    if (cikti) {
      // Dar görünümde yapışkan araç çubukları bileşenin üstünü örtmesin: görünüm geçici olarak uzatılır ve bileşen ortalanır.
      const bilesenGoruntusu = async (oge, ad) => {
        const onceki = page.viewportSize();
        const yukseklik = await oge.evaluate((el) => Math.ceil(el.getBoundingClientRect().height));
        await page.setViewportSize({ width: onceki.width, height: Math.min(6000, Math.max(onceki.height, yukseklik * 2 + 700)) });
        try {
          await oge.evaluate((el) => el.scrollIntoView({ block: 'center' }));
          await kareyiBekle(page);
          await oge.screenshot({ path: `${cikti}/${senaryo.ad}-${ad}.png` });
        } finally {
          await page.setViewportSize(onceki);
        }
      };
      for (const sekil of modelSekilleri) await bilesenGoruntusu(page.locator(`[data-ers-yer="${sekil.kimlik}"] .ers-rc`), `grafik-${sekil.cizim}`);
      await bilesenGoruntusu(kagit.locator('.ers-kpis, .ers-protected').filter({ hasText: /Önceki dönem: \d+/u }).first(), 'kartlar');
    }

    // (3) Boyut: ilk grafik işaretçiyle tam genişliğe (ya da otomatik tamsa kompakta), klavyeyle standarda; değerler değişmez.
    const kartAc = async (kimlik) => {
      const duzenle = page.locator(`[data-ers-yer="${kimlik}"]`).getByRole('button', { name: /bileşenini düzenle$/u });
      await duzenle.scrollIntoViewIfNeeded();
      await (giris.dokunmatik ? duzenle.tap() : duzenle.click());
      const panel = page.locator('#ers-ppanel-bilesen');
      await panel.locator('.ers-cp-title').waitFor();
      return panel;
    };
    const panelKapat = async () => {
      if (await page.locator('.ers-panel[role="dialog"]').count()) await page.getByRole('button', { name: 'Paneli kapat' }).click();
    };
    const secili = ayar.projeSayisi === 5 ? modelSekilleri.find(({ cizim }) => cizim === 'halka') : modelSekilleri[0];
    const seciliSekil = page.locator(`[data-ers-yer="${secili.kimlik}"]`);
    const degerler = async () => sekilDegerleri(await seciliSekil.locator('.ers-rc-chart').getAttribute('aria-label'));
    const ilkDegerler = await degerler();
    const dilim = seciliSekil.locator('.ers-slices-figure');
    if (!senaryo.forcedColors) {
      for (const label of await kagit.locator('.ers-vchart-value, .ers-chart-value, .ers-stack-total, .ers-slices-number').all()) {
        if (await label.isVisible()) await karsitligiDogrula(label, 'Dış etiket kâğıt üzerinde okunabilmeli', 4.5, { kural: 'metin' });
      }
    }
    const ilkCap = ayar.projeSayisi === 5 ? (await dilim.boundingBox()).width : null;
    if (ilkCap) {
      assert.ok(ilkDegerler.includes('P05 1') && ilkDegerler.includes('P05 %0,1’den az'));
    }
    for (const { kimlik, cizim } of modelSekilleri) {
      const sekil = page.locator(`[data-ers-yer="${kimlik}"]`);
      if (['halka', 'pasta'].includes(cizim)) {
        const adet = ayar.projeSayisi ?? 4;
        assert.ok(await sekil.locator('.ers-slices-figure svg').evaluate((svg, count) =>
          svg.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && svg.getBoundingClientRect().width > 0
          && svg.querySelectorAll('path').length === count && [...svg.querySelectorAll('path')].every((path) =>
            path.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && path.getTotalLength() > 0
            && getComputedStyle(path).fill !== 'none'), adet));
      }
      if (ilkCap && cizim === 'halka') {
        const sira = await sekil.locator('.ers-slices-number').evaluateAll((items) =>
          items.findIndex((item) => item.parentElement.textContent.includes('P05')));
        assert.ok(sira >= 0);
        // Kapalı yolun iki yarıçapı dışındaki yay uzunluğu. Uçlar binde bir SVG birimine yuvarlanır.
        const yay = await sekil.locator('.ers-slices-figure path').nth(sira).evaluate((path) => path.getTotalLength() - 92);
        const toplam = 1000 + 1000 + 7 + 7 + 1;
        assert.ok(Math.abs(yay - 2 * Math.PI * 46 / toplam) < 0.004, 'Küçük dilim yalnız bir görevi göstermeli.');
      }
      if (cizim.startsWith('yuzde_yigilmis')) {
        const liste = sekil.locator('.ers-line-values li').filter({ hasText: 'Geciken görev' });
        assert.ok(await liste.isVisible());
        assert.ok((await liste.innerText()).includes('PRJ-PORTAL: 1 (%20)'));
      }
    }
    if (ayar.projeSayisi === 12) {
      assert.equal(await seciliSekil.locator('.ers-stack-group').count(), 12);
      const liste = seciliSekil.locator('.ers-line-values li').filter({ hasText: 'Geciken görev' });
      assert.ok(await liste.isVisible());
      assert.match(await liste.innerText(), /PRJ-PORTAL: 1\b/u);
      assert.ok(await seciliSekil.locator('.ers-stack-small[title="Geciken görev: 1"]').first().isVisible());
      assert.equal(await seciliSekil.locator('.ers-stack-small[title$=": 0"]').count(), 0);
    }
    const boyutBekle = async (boyut) => {
      await page.waitForFunction(([kimlik, deger]) => document.querySelector(`[data-ers-yer="${kimlik}"] [data-ers-cizim]`)?.dataset.ersBoyut === deger, [secili.kimlik, boyut]);
      const sekil = (await sekilOlc()).find((item) => item.kimlik === secili.kimlik);
      assert.ok(Math.abs(sekil.oran - beklenenOran[boyut](sekil.icGenislik)) <= 0.02, `${boyut}: seçilen genişlik uygulanmalı.`);
    };
    let panel = await kartAc(secili.kimlik);
    const boyutlar = panel.getByRole('radiogroup', { name: 'Grafik boyutu' });
    assert.equal(await boyutlar.getByRole('radio', { checked: true }).textContent(), `Otomatik (${{ kompakt: 'kompakt', standart: 'standart', tam: 'tam genişlik' }[secili.boyut]})`);
    const otomatik = boyutlar.getByRole('radio', { name: /^Otomatik/u });
    if (!senaryo.forcedColors) {
      await karsitligiDogrula(otomatik, 'Otomatik boyut okunmalı', 4.5, { kural: 'metin' });
      assert.equal(await otomatik.locator('small').evaluate((el) => getComputedStyle(el).opacity), '1');
    }
    const isaretci = secili.boyut === 'tam' ? ['Kompakt', 'kompakt', 'ArrowRight'] : ['Tam genişlik', 'tam', 'ArrowLeft'];
    await boyutlar.getByRole('radio', { name: isaretci[0] }).click();
    await boyutBekle(isaretci[1]);
    if (ilkCap) {
      assert.ok((await dilim.boundingBox()).width > ilkCap, 'Tam genişlikte halka çapı büyümeli.');
      assert.equal(await seciliSekil.locator('.ers-slices-share').last().innerText(), '%0,1’den az');
    }
    if (!giris.dokunmatik && !senaryo.forcedColors) {
      const etkin = boyutlar.getByRole('radio', { checked: true });
      await etkin.hover();
      await karsitligiDogrula(etkin, 'Seçili boyut işaretçi altındayken okunmalı', 4.5, { kural: 'metin' });
    }
    await page.locator('.ers-visually-hidden[aria-live="polite"]').filter({ hasText: new RegExp(`Grafik boyutu: ${isaretci[0]}; değerler değişmedi\\.`, 'u') }).first().waitFor({ state: 'attached' });
    await goruntu('03-boyut');
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    assert.ok(await boyutlar.getByRole('radio', { checked: true }).evaluate((el) => document.activeElement === el && el.matches(':focus-visible')));
    if (senaryo.forcedColors) {
      assert.ok(await boyutlar.getByRole('radio', { checked: true }).evaluate((el) => {
        const style = getComputedStyle(el);
        return style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2 && style.outlineColor !== 'transparent';
      }), 'Zorla renk kipinde klavye odağı çizilmeli.');
    }
    await page.keyboard.press(isaretci[2]);
    await boyutBekle('standart');
    await page.waitForFunction(() => document.activeElement?.textContent === 'Standart' && document.activeElement.getAttribute('aria-checked') === 'true',
      null, { timeout: 3000 }).catch(() => assert.fail('Klavye odağı seçilen boyutta kalmalı.'));
    assert.equal(await degerler(), ilkDegerler, 'Boyut değişimi değerleri değiştirmemeli.');
    if (senaryo.forcedColors) {
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('Tab');
      await boyutBekle('tam');
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
      assert.ok(await boyutlar.evaluate((group) => !group.contains(document.activeElement)), 'Tab ile ayrılan odak geri çekilmemeli.');
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('ArrowLeft');
      await boyutBekle('standart');
    }

    // (4) Dönüşüm: eş çizime dönüşüm aynı bileşende yapılır (kimlik ve değerler korunur); dönemsiz veriye çizgi grafik
    // gerekçesiyle kapalıdır.
    const cizgi = panel.getByRole('button', { name: REPORT_CHART_KIND_LABELS.cizgi, exact: true });
    assert.equal(await cizgi.isDisabled(), true, 'Dönemsiz veri çizgi grafiğe dönüşmemeli.');
    const gerekce = await cizgi.getAttribute('aria-describedby');
    assert.ok(gerekce && /zaman sırası|eğilim|en az üç/u.test(await page.locator(`#${gerekce}`).textContent()), 'Çizgi grafiğin kapalı olma nedeni söylenmeli.');
    const es = ES_CIZIM[secili.cizim];
    const cizimBekle = (cizim) => page.waitForFunction(([kimlik, deger]) => document.querySelector(`[data-ers-yer="${kimlik}"] [data-ers-cizim]`)?.dataset.ersCizim === deger, [secili.kimlik, cizim]);
    await panel.getByRole('button', { name: REPORT_CHART_KIND_LABELS[es], exact: true }).click();
    await cizimBekle(es);
    const cizimSecici = (tur) => {
      if (tur === 'halka') return '.ers-slices.is-ring .ers-slices-hole';
      if (tur === 'pasta') return '.ers-slices:not(.is-ring) path';
      if (tur === 'cubuk') return '.ers-vchart-plot';
      if (tur === 'yatay_cubuk') return '.ers-rc-hbars';
      return tur.includes('yatay') ? '.ers-stack.is-horizontal' : '.ers-stack.is-vertical';
    };
    assert.ok(await seciliSekil.locator(cizimSecici(es)).first().isVisible());
    assert.equal(await seciliSekil.locator(cizimSecici(secili.cizim)).count(), 0);
    const seciliBicim = panel.getByRole('button', { name: REPORT_CHART_KIND_LABELS[es], exact: true });
    if (senaryo.forcedColors) {
      await seciliBicim.focus();
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Tab');
      assert.ok(await seciliBicim.evaluate((el) => {
        const style = getComputedStyle(el);
        const sample = document.createElement('span');
        sample.style.color = 'CanvasText';
        el.append(sample);
        const ink = getComputedStyle(sample).color;
        sample.remove();
        return el.matches(':focus-visible') && style.outlineColor === ink && style.outlineStyle !== 'none';
      }), 'Seçili grafik biçiminin klavye odağı sistem renginde görünmeli.');
    }
    await seciliBicim.hover();
    if (!senaryo.forcedColors) await karsitligiDogrula(seciliBicim, 'Seçili biçim işaretçi altındayken okunmalı', 4.5, { kural: 'metin' });
    if (ayar.projeSayisi === 12) assert.ok((await seciliSekil.locator('.ers-rc-chart').boundingBox()).height <= 560, 'Yatay yığın çizim sınırını aşmamalı.');
    await boyutBekle('standart');
    assert.equal(await panel.getByRole('button', { name: REPORT_CHART_KIND_LABELS[es], exact: true }).getAttribute('aria-pressed'), 'true');
    assert.equal(await degerler(), ilkDegerler, 'Dönüşüm değerleri korumalı.');
    await page.locator('.ers-visually-hidden[aria-live="polite"]').filter({ hasText: `${REPORT_CHART_KIND_LABELS[es]} seçildi; değerler değişmedi.` }).first().waitFor({ state: 'attached' });
    await goruntu('04-donusum');
    await page.getByText('Kaydedildi', { exact: true }).first().waitFor({ timeout: 20000 });
    const [taslak] = (await studyo.listStudioDrafts({ deps })).taslaklar;
    const kayit = await studyo.readStudioDraft({ draftId: taslak.kimlik, deps });
    const grafik = kayit.kompozisyon.bolumler.flatMap((bolum) => bolum.bloklar).find((blok) => blok.kimlik === secili.kimlik);
    assert.equal(grafik.veri.cizim, es, 'Geri çevirmeden önce yeni tür sunucuda kayıtlı olmalı.');
    assert.equal(grafik.veri.boyut, 'standart');
    await panel.getByRole('button', { name: REPORT_CHART_KIND_LABELS[secili.cizim], exact: true }).click();
    await cizimBekle(secili.cizim);
    assert.equal(await degerler(), ilkDegerler);
    await panelKapat();
    await page.getByText('Kaydedildi', { exact: true }).first().waitFor({ timeout: 20000 });
    assert.equal(agGecidi.calls.length, 1, 'Boyut ve dönüşüm model çağrısı yapmamalı.');

    // (5) Yönetici kararı: düşen her öneri için "Bileşensiz devam et" klavyeyle seçilir; karar verilmeden onay yoktur.
    for (let kalan = sorunMetinleri.length; kalan > 1; kalan -= 1) {
      const dugme = kagit.getByRole('button', { name: /^Bileşensiz devam et — İşaret /u }).first();
      await dugme.focus();
      await page.keyboard.press('Enter');
      await page.waitForFunction((sayi) => document.querySelectorAll('.ers-paper .ers-claim-issue.is-component.is-acik').length === sayi, kalan - 1, { timeout: 15000 });
    }

    // (6) Onay ve Word: aynı türler yerel grafik ve gömülü çalışma kitabıyla, Stüdyodaki boyut ve numaralarla.
    const sonSekiller = Object.fromEntries((await sekilOlc()).filter((sekil) => sekil.kimlik).map((sekil) => [sekil.cizim, sekil.boyut]));
    assert.equal(sonSekiller[secili.cizim], 'standart', 'Yöneticinin seçtiği boyut korunmalı.');
    const studyoMetinleri = await kagit.locator('.ers-rc-caption, .ers-protected .ers-caption').allTextContents();
    const studyoBasliklari = baslikNumaralari(studyoMetinleri);
    for (const [etiket, numaralar] of Object.entries(studyoBasliklari)) {
      assert.deepEqual(numaralar, numaralar.map((_, sira) => sira + 1), `${senaryo.ad}: ${etiket} numaraları kesintisiz olmalı.`);
    }
    const studyoBilesenSayisi = await kagit.locator('.ers-lc').count();
    const hedef = await inceleOnaylaIndir(page, cikti, senaryo.ad, basliklar, { kanitGorseli: true, sonBilesen: sorunMetinleri.length > 0 });
    const { readZipEntries } = await import('../test/helpers/docxPackage.mjs');
    const docxXml = await import('../test/helpers/docxXml.mjs');
    const paket = readZipEntries(readFileSync(hedef));
    const xml = paket.get('word/document.xml').toString('utf8');
    const metin = (p) => [...p.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/gu)].map((parca) => parca[1]).join('');
    const wordBasliklari = [...xml.matchAll(/<w:p[ >][\s\S]*?<\/w:p>/gu)].map((p) => p[0]).filter((p) => p.includes('<w:pStyle w:val="Caption"/>')).map(metin);
    assert.deepEqual(baslikNumaralari(wordBasliklari), studyoBasliklari, `${senaryo.ad}: Word ve Stüdyo tablo/şekil numaraları aynı olmalı.`);
    assert.equal(Number(docxXml.readDocxStringProperties(paket.get('docProps/custom.xml').toString('utf8')).get('BilginBilesenSayisi')), studyoBilesenSayisi);
    assert.equal(paket.has('word/charts/chart1.xml'), false, 'Kartların gösterdiği dağılım için Şekil 1 grafiği eklenmemeli.');
    const cizimler = [...xml.matchAll(/<w:drawing>[\s\S]*?<\/w:drawing>/gu)].map(([parca]) => parca).filter((parca) => /r:id="rIdBilesenGrafik\d*"/u.test(parca));
    const sekilBasliklari = (liste) => liste.filter((item) => /^Şekil \d+[:.]/u.test(item)).map((item) => item.replace(/^Şekil (\d+)[:.]\s*/u, '$1 '));
    assert.deepEqual(sekilBasliklari(wordBasliklari), sekilBasliklari(studyoMetinleri));
    const baglar = docxXml.componentChartLinks(paket);
    assert.equal(baglar.length, cizimler.length);
    if (ayar.projeSayisi === 12) {
      const notlar = [...xml.matchAll(/<w:p[ >][\s\S]*?<\/w:p>/gu)].map(([p]) => metin(p)).join('\n');
      assert.match(notlar, /PRJ-PORTAL: Geciken görev 1\b/u);
      assert.match(notlar, /PRJ-ENTEG: Geciken görev 0\b/u);
      assert.match(notlar, /PRJ-PORTAL 1\.000/u);
      assert.doesNotMatch(notlar, /Yüzdeler bir ondalığa/u);
    }
    if (ayar.projeSayisi === 5) {
      const dilimler = docxXml.all(baglar[1].doc, 'c:dPt');
      assert.equal(dilimler.length, 5);
      for (const parca of dilimler) assert.equal(docxXml.all(docxXml.all(parca, 'a:ln')[0], 'a:noFill').length, 1);
      assert.equal(docxXml.all(baglar[1].doc, 'c:dLbl').length, 3);
      assert.ok([...xml.matchAll(/<w:p[ >][\s\S]*?<\/w:p>/gu)].some(([p]) => metin(p).includes('P05 1 (%0,1’den az)')));
    }
    const wordSekilleri = cizimler.map((parca, sira) => {
      const { name: ad, doc } = baglar[sira];
      const iliski = paket.get(`word/charts/_rels/chart-bilesen${sira + 1}.xml.rels`).toString('utf8');
      assert.doesNotMatch(iliski, /TargetMode="External"/u, `${ad}: dış bağlantı olmamalı.`);
      assert.ok(paket.has(`word/embeddings/bilesen-verisi${sira + 1}.xlsx`), `${ad}: gömülü çalışma kitabı olmalı.`);
      const kitap = readZipEntries(paket.get(baglar[sira].workbookName));
      const seri = kayit.kompozisyon.bolumler.flatMap((bolum) => bolum.bloklar)
        .find((blok) => blok.kimlik === modelSekilleri[sira].kimlik).veri.seriler;
      if (ayar.projeSayisi === 12) assert.ok(seri.every((item) => item.noktalar.length === 12));
      docxXml.checkChartWorkbook(doc, kitap, seri);
      if (ayar.projeSayisi === 5 && wordGrafikTuru(doc, docxXml) === 'halka') {
        assert.equal(seri[0].noktalar.find((nokta) => nokta.etiket === 'P05').olcu.deger, 1);
      }
      return { tur: wordGrafikTuru(doc, docxXml), genislik: Number(parca.match(/<wp:extent cx="(\d+)"/u)[1]) };
    });
    assert.deepEqual(wordSekilleri.map(({ tur }) => tur), modelSekilleri.map(({ cizim }) => cizim), 'Word belgesinde aynı türler yerel grafik olarak bulunmalı.');
    for (const { tur, genislik } of wordSekilleri) {
      assert.equal(Math.round((genislik / WORD_METIN_GENISLIGI) * 100), BOYUT_ORANI[sonSekiller[tur]], `${tur}: Word genişliği Stüdyo boyutuyla (${sonSekiller[tur]}) aynı olmalı.`);
    }
    assert.equal([...paket.keys()].some((ad) => /vbaProject|activeX|oleObject|externalLink/iu.test(ad)), false);
    for (const iz of ['GİZLİ-', 'data-ers', 'bileşenini düzenle', 'Grafik boyutu', 'Bileşensiz devam et', 'rapora eklenmedi']) assert.equal(xml.includes(iz), false, `Word belgesi iz taşımamalı: ${iz}`);
    assert.equal(agGecidi.calls.length, 1);
  }, { agGecidi, studyoAyarlari });
}

// ── 4I-E4A etkileşimli kompozisyon: yönetici düzenleme yolculuğu (gerçek Stüdyo hizmeti, model çağrısı yok) ──────────

/** Bölümdeki anlatı paragrafları ve bileşen kartlarının belge sırası (editör kökünün doğrudan çocukları). */
async function bolumAkisi(page, bolum) {
  return page.locator(`#ers-editor-${bolum}`).evaluate((kok) => [...kok.children].map((el) => (el.classList.contains('ers-slot')
    ? `B:${el.querySelector('[data-ers-yer]')?.dataset.ersYer ?? '?'}` : `P:${el.textContent.trim().slice(0, 24)}`)));
}

/** İmleci paragrafın metin sonuna koyar (End tuşu satır kaydıran paragrafta yalnızca görsel satırın sonuna gider). */
async function imleciParagrafSonunaKoy(paragraf) {
  await paragraf.click();
  await paragraf.evaluate((p) => {
    const aralik = document.createRange();
    aralik.selectNodeContents(p);
    aralik.collapse(false);
    const secim = window.getSelection();
    secim.removeAllRanges();
    secim.addRange(aralik);
  });
  await paragraf.page().waitForTimeout(50);
}

/** HTML5 sürükle-bırak: tutamaktan hedef paragrafın alt kenarına (Chromium'da gerçek DataTransfer olaylarıyla). */
async function bileseniSurukle(page, kimlik, hedef) {
  const tutamak = page.locator(`[data-ers-yer="${kimlik}"] .ers-lc-grip`);
  await hedef.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await tutamak.scrollIntoViewIfNeeded();
  const kutu = await hedef.boundingBox();
  await tutamak.dragTo(hedef, { targetPosition: { x: Math.max(8, kutu.width / 2), y: Math.max(2, kutu.height - 2) } });
}

/**
 * Yönetici yolculuğu: (1) Kapsamlı ayrıntı ve ayrıntılı sunumla tek üretim, (2) bileşenler anlatının içinde, (3) seçim ve
 * Bileşen paneli, (4) klavyeyle taşıma, (5) sürükleyerek paragraflar arasına yerleştirme, (6) tablo↔grafik dönüşümü ve
 * yeni kimlik, (7) tablo başlığını yeniden adlandırma, (8) yönetici vurgusu ekleme, (9) yetkili ölçülerden grafik ekleme,
 * (10) kaldırma ve geri ekleme menüsü, (11) kaydetme, (12) sekme değiştirip yeniden açma, (13) sorun kararları, inceleme
 * ve onay, (14) Word indirme ve Stüdyo–Word numara, sıra ve sayı eşliği. (15) LibreOffice çizimi betik dışındadır.
 */
export async function raporKompozisyonDuzenleme(page, { url, cikti, senaryo }) {
  const ayar = senaryo.kompozisyonAyari ?? {};
  if (ayar.eskiGrafik) return raporStudyosuTamAkis(page, url, async ({ deps }) => {
    const { findStudioDraft } = await import('../src/server/ai/report/reportStudioStore.js');
    const { REPORT_BENCH_USERS } = await import('../test/helpers/executiveReportBenchmarkSeed.mjs');
    const { layoutDerivationKey } = await import('../src/domain/ai/report/reportCompositionEditing.js');
    const { saveStudioDraft } = await import('../src/server/ai/report/reportStudioService.js');
    let taslak;
    await olusturVeBekle(page, '4i-kompozisyon-3', (value) => { taslak = value; });
    const eski = { kimlik: 'oncelikler:grafik.1', konum: 1, kaynak: { tur: 'olcu', olculer: ['E3', 'E4'] },
      cizim: 'cubuk', baslik: 'Açık ve geciken görevler' };
    const belge = structuredClone(taslak.belge);
    belge.bolumler.find((item) => item.kimlik === 'oncelikler').bilesenler = [eski];
    await assert.rejects(saveStudioDraft({ draftId: taslak.kimlik, deps, body: { belge, surum: taslak.surum } }),
      (error) => error.details?.kod === 'STUDIO_EDIT_LAYOUT');
    // Önceki sürümden alınan kaydı yalnız bellek içindeki sınama verisine yerleştir.
    const kayit = findStudioDraft(taslak.kimlik, REPORT_BENCH_USERS.YONETICI, deps.now().getTime()).entry;
    kayit.belge = kayit.revizyonlar[0].belge = belge;
    kayit.duzenKimlikleri.set(eski.kimlik, layoutDerivationKey(eski));
    const grafik = page.locator('[data-ers-yer="oncelikler:grafik.1"]');
    const ac = async () => {
      await page.reload();
      await yoneticiRaporunuAc(page);
      await grafik.locator('.ers-rc-chart').waitFor({ timeout: 12000 });
    };
    const kaydet = async (islem) => {
      const cevap = page.waitForResponse((r) => r.request().method() === 'PATCH' && r.url().endsWith(taslak.kimlik), { timeout: 15000 });
      const [yanit] = await Promise.all([cevap, Promise.resolve().then(islem)]);
      assert.equal(yanit.status(), 200);
      await page.getByText('Kaydedildi', { exact: true }).first().waitFor();
      return yanit.request().postDataJSON();
    };
    await ac();
    const once = await grafik.locator('.ers-rc-chart').getAttribute('aria-label');
    const alan = page.locator('#ers-editor-oncelikler > p').first();
    const diger = page.locator('#ers-editor-faaliyetler > p').first();
    await imleciParagrafSonunaKoy(alan);
    await page.keyboard.press('ControlOrMeta+a');
    page.once('dialog', (dialog) => dialog.accept());
    await kaydet(() => page.keyboard.press('Backspace'));
    assert.equal(await grafik.count(), 0);
    await imleciParagrafSonunaKoy(diger);
    await kaydet(() => page.keyboard.insertText(' İzleme sürmektedir.'));
    await alan.click();
    await kaydet(() => page.keyboard.press('ControlOrMeta+z'));
    await ac();
    assert.equal(await grafik.locator('.ers-rc-chart').getAttribute('aria-label'), once);
    assert.ok((await diger.textContent()).endsWith('İzleme sürmektedir.'));
    await grafik.locator('.ers-lc-btn.is-edit').click();
    await kaydet(() => page.getByRole('textbox', { name: 'Şekil yazısı' }).fill('Görev özeti'));
    await kaydet(() => page.getByRole('radio', { name: 'Tam genişlik', exact: true }).click());
    await ac();
    assert.ok(await grafik.locator('[data-ers-boyut="tam"]').isVisible());
    assert.equal(await grafik.locator('.ers-rc-chart').getAttribute('aria-label'), once.replace(eski.baslik, 'Görev özeti'));
    if (cikti) await grafik.screenshot({ path: `${cikti}/kayitli-grafik.png` });
    await imleciParagrafSonunaKoy(alan);
    await page.keyboard.press('ControlOrMeta+a');
    page.once('dialog', (dialog) => dialog.accept());
    await kaydet(() => page.keyboard.press('Backspace'));
    await kaydet(() => page.keyboard.insertText('Sonraki dönem planlanmaktadır.'));
    await kaydet(() => page.keyboard.press('ControlOrMeta+z'));
    await kaydet(() => page.keyboard.press('ControlOrMeta+z'));
    assert.ok(await grafik.locator('[data-ers-boyut="tam"]').isVisible());
    page.once('dialog', (dialog) => dialog.accept());
    await kaydet(() => page.keyboard.press('ControlOrMeta+Shift+z'));
    assert.equal(await grafik.count(), 0);
    const surum = kayit.surum;
    // Geri alma ve taşıma aynı kayıt penceresinde kalır; üretim zamanlayıcısı değişmez.
    await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 1000)));
    const gonderilen = await kaydet(async () => {
      await page.keyboard.press('ControlOrMeta+z');
      await grafik.locator('.ers-lc-btn.is-edit').click();
      const tasi = page.getByRole('combobox', { name: 'Başka bölüme taşı' });
      await tasi.selectOption('faaliyetler');
      await tasi.selectOption('oncelikler');
      assert.ok(await grafik.isVisible());
      await tasi.selectOption('faaliyetler');
      await page.clock.resume();
    });
    const kaynak = gonderilen.belge.bolumler.find((item) => item.kimlik === 'oncelikler');
    const hedef = gonderilen.belge.bolumler.find((item) => item.kimlik === 'faaliyetler');
    assert.ok(kaynak.bloklar.length && !kaynak.bilesenler?.length);
    assert.equal(hedef.bilesenler.filter((item) => item.baslik === 'Görev özeti' && item.boyut === 'tam').length, 1);
    assert.equal(kayit.surum, surum + 1);
    assert.equal(await grafik.count(), 0);
    assert.ok(await page.locator('[data-ers-yer^="faaliyetler:grafik."] [data-ers-boyut="tam"]').isVisible());
  });
  const giris = { klavye: Boolean(ayar.klavye), dokunmatik: await page.evaluate(() => navigator.maxTouchPoints > 0) };
  const { componentGateway, evidenceOf } = await import('../test/helpers/reportComponentScenario.mjs');
  const haftalik = ayar.haftalik ? await import('../test/helpers/weeklyTeamReportScenario.mjs') : null;
  const agGecidi = componentGateway({ faulty: true, fourSeries: senaryo.gorunum[0] <= 360, haftalik });
  const studyoAyarlari = haftalik && { sicil: haftalik.WEEKLY_TEAM_LEADER, seed: haftalik.weeklyTeamReportSeed(), now: haftalik.WEEKLY_TEAM_NOW };
  const goruntu = async (ad) => { if (cikti) await page.screenshot({ path: `${cikti}/${senaryo.ad}-${ad}.png` }); };
  await raporStudyosuTamAkis(page, url, async ({ deps }) => {
    const sunum = await sunumKarti(page);
    await sunum.waitFor();
    await radyoSec(page, sunum.getByRole('radiogroup', { name: 'Görsel sunum' }), SUNUM_ETIKETLERI.ayrintili, giris);
    if (ayar.kapak === 'acik') await radyoSec(page, sunum.getByRole('radiogroup', { name: 'Kurumsal kapak' }), 'Beyaz kapak', giris);
    if (haftalik) await radyoSec(page, (await ayarSekmesi(page, 'Rapor')).getByRole('radiogroup', { name: 'Ayrıntı düzeyi' }), 'Kapsamlı', giris);
    if (ayar.ozelYapi) await kipSec(page, 'Özelleştirilmiş');
    if (haftalik) {
      await radyoSec(page, (await ayarSekmesi(page, 'Gelişmiş')).getByRole('radiogroup', { name: 'Dönem karşılaştırması' }), 'Önceki dönem');
      const { files, ekBilgi } = haftalik.weeklyTeamReportSources();
      const kaynak = await kaynakKarti(page);
      await kaynak.getByRole('textbox', { name: /Ek bilgi/u }).fill(ekBilgi);
      await kaynak.locator('input[type="file"]').setInputFiles([{ name: files[0].ad, buffer: files[0].icerik,
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }]);
      await (await yapiKarti(page)).getByRole('combobox', { name: new RegExp(files[0].ad, 'u') }).waitFor();
    }
    let ilkTaslak;
    const basliklar = await olusturVeBekle(page, '4i-kompozisyon-3', (value) => { ilkTaslak = value; });
    if (haftalik) {
      const paket = evidenceOf(agGecidi.calls[0].messages);
      const { findStudioDraft } = await import('../src/server/ai/report/reportStudioStore.js');
      const kayit = findStudioDraft(ilkTaslak.kimlik, haftalik.WEEKLY_TEAM_LEADER, deps.now().getTime()).entry;
      const gorevler = kayit.evidencePackage.kanitlar.filter(({ tur }) => tur === 'gorev');
      assert.equal(gorevler.length, 50);
      assert.deepEqual(gorevler.map((item) => item.gorev).sort(), [...haftalik.ledgerTaskIndex().keys()].sort());
      assert.deepEqual(paket.kanitlar.filter(({ tur }) => tur === 'gorev').map((item) => item.id).sort(),
        gorevler.map((item) => item.id).sort(), 'Yazara gönderilen tüm görev göndergeleri cetvelle eşleşmeli.');
      assert.deepEqual(paket.turetilmis.find(({ tur }) => tur === 'karsilastirma').deger, { mevcut: 15, onceki: 4, fark: 11, yuzde_degisim: 275 });
    }
    const kagit = page.locator('.ers-paper');
    // (2) Bileşenler editörün içinde, paragraf sınırında çizilir; denetimler erişilebilir adlar taşır.
    await kagit.locator('.ers-prose .ers-slot .ers-lc').first().waitFor();
    assert.equal(await kagit.locator('.ers-rc-group').count(), 0, 'Bileşenler artık anlatıdan ayrı bir grupta değil, anlatının içinde çizilmeli.');
    assert.equal(await calismaAlaniTasmasi(page), 0, `${senaryo.ad}: çalışma alanı yatay kaymamalı.`);
    const kartlar = kagit.locator('.ers-lc');
    const ilkSayi = await kartlar.count();
    assert.ok(ilkSayi >= 4, 'Üretilen bileşenler düzenlenebilir kart olarak görünmeli.');
    await goruntu('01-calisma');
    const faaliyet = 'faaliyetler';
    const akis = await bolumAkisi(page, faaliyet);
    const ekle = page.getByRole('button', { name: /^Bileşen ekle/u });
    const faaliyetKartlari = akis.filter((oge) => oge.startsWith('B:')).map((oge) => oge.slice(2));
    assert.ok(faaliyetKartlari.length >= 2, `Faaliyet bölümünde en az iki bileşen olmalı: ${akis.join(' | ')}`);
    assert.ok(akis.indexOf(`B:${faaliyetKartlari[0]}`) > akis.findLastIndex((oge) => oge.startsWith('P:')), 'Varsayılan düzen: bileşenler anlatıdan sonra.');

    if (haftalik) {
      const anlatim = page.locator('#ers-editor-faaliyetler > p');
      const metinler = await anlatim.allTextContents();
      await imleciParagrafSonunaKoy(anlatim.first());
      await page.keyboard.press('ControlOrMeta+a');
      await page.keyboard.press('Backspace');
      assert.deepEqual(await anlatim.allTextContents(), ['']);
      await page.keyboard.press('ControlOrMeta+z');
      assert.deepEqual(await anlatim.allTextContents(), metinler);
      assert.deepEqual(await bolumAkisi(page, faaliyet), akis, 'Boşaltma geri alınınca özgün bileşenlerin sırası korunmalı.');
    }

    // (3) Seçim ve Bileşen paneli.
    // Faaliyet bölümünün proje grafiği Tablo 1'i yinelediğinden üretimde düşer; yolculuk bölümün tablosuyla yürür.
    const grafikKimligi = faaliyetKartlari.find((kimlik) => kimlik.includes(':tablo.'));
    assert.ok(grafikKimligi, 'Dönüştürülebilir tablo bulunmalı.');
    const kart = (kimlik) => page.locator(`[data-ers-yer="${kimlik}"]`);
    if (haftalik) await page.getByRole('button', { name: 'Odak kipi', exact: true }).click();
    await kart(grafikKimligi).getByRole('button', { name: /bileşenini düzenle$/u }).click();
    const panel = page.locator('#ers-ppanel-bilesen');
    await panel.waitFor();
    assert.equal(await page.getByRole('tab', { name: 'Bileşen' }).getAttribute('aria-selected'), 'true');
    await panel.locator('.ers-cp-title').waitFor();
    if (haftalik) await page.waitForFunction(() => document.activeElement.id === 'ers-ptab-bilesen');
    await goruntu('02-panel');
    const panelKapat = async () => {
      if (await page.locator('.ers-panel[role="dialog"]').count()) await page.getByRole('button', { name: 'Paneli kapat' }).click();
    };

    // (4) Klavye: Alt+↑ ile bir adım yukarı (son paragraftan önceye ya da komşu bileşenin üstüne).
    await panelKapat();
    await kart(grafikKimligi).focus();
    const onceKlavye = await bolumAkisi(page, faaliyet);
    await page.keyboard.press('Alt+ArrowUp');
    await page.waitForFunction(([bolum, onceki]) => {
      const kok = document.getElementById(`ers-editor-${bolum}`);
      return [...kok.children].map((el) => el.querySelector('[data-ers-yer]')?.dataset.ersYer ?? 'P').join('|') !== onceki;
    }, [faaliyet, onceKlavye.map((oge) => (oge.startsWith('B:') ? oge.slice(2) : 'P')).join('|')]);
    const sira = onceKlavye.indexOf('B:' + grafikKimligi);
    assert.ok(sira > 0);
    [onceKlavye[sira - 1], onceKlavye[sira]] = [onceKlavye[sira], onceKlavye[sira - 1]];
    assert.deepEqual(await bolumAkisi(page, faaliyet), onceKlavye, 'Alt+↑ yalnız önceki öğeyle yer değiştirmeli.');
    assert.equal(await page.evaluate(() => document.activeElement?.closest('[data-ers-yer]')?.dataset.ersYer), grafikKimligi, 'Klavyeyle taşınan kart odağı korumalı.');
    await page.locator('.ers-visually-hidden[aria-live="polite"]').filter({ hasText: /taşındı/u }).first().waitFor({ state: 'attached' });

    // (5) Yönetici ilk paragrafın ardına yeni bir paragraf yazar; bileşenler anlatının sonunda kalır. Ardından grafik
    // sürüklenerek iki paragrafın arasına bırakılır.
    const ilkParagraf = page.locator(`#ers-editor-${faaliyet} > p`).first();
    const ilkMetin = (await ilkParagraf.textContent()).trim();
    await imleciParagrafSonunaKoy(ilkParagraf);
    await page.keyboard.press('Enter');
    await page.keyboard.type('Yönetici notu: saha kurulumunda kalan işler önümüzdeki hafta tamamlanacak.');
    await page.waitForFunction((bolum) => document.querySelectorAll(`#ers-editor-${bolum} > p`).length >= 2, faaliyet);
    assert.ok((await bolumAkisi(page, faaliyet)).at(-1).startsWith('B:'), 'Yeni paragraf bileşenleri yerinden oynatmamalı (anlatı sonunda kalırlar).');
    assert.equal((await ilkParagraf.textContent()).trim(), ilkMetin, 'İlk paragraf bölünmeden korunmalı.');
    if (ayar.dugmeyleTasi) {
      const hedefler = kart(grafikKimligi).locator('.ers-lc-btn');
      assert.equal(await hedefler.count(), 3);
      assert.ok(await hedefler.evaluateAll((buttons) => buttons.every((el) => el.offsetWidth >= 32 && el.offsetHeight >= 32 && el.closest('.ers-lc-bar').scrollWidth <= el.closest('.ers-lc').clientWidth)));
      // Dar dokunmatik görünüm: HTML5 sürükle-bırak dokunmayla çalışmaz; kartın ↑ düğmesi aynı taşıma işlemini çağırır.
      for (let adim = 0; adim < 12; adim++) {
        const akisSimdi = await bolumAkisi(page, faaliyet);
        if (akisSimdi.indexOf(`B:${grafikKimligi}`) <= 1) break;
        const yukari = kart(grafikKimligi).getByRole('button', { name: /bileşenini yukarı taşı$/u });
        await (giris.dokunmatik ? yukari.tap() : yukari.click());
        await page.waitForFunction(([bolum, onceki]) => [...document.getElementById(`ers-editor-${bolum}`).children]
          .map((el) => el.querySelector('[data-ers-yer]')?.dataset.ersYer ?? 'P').join('|') !== onceki,
        [faaliyet, akisSimdi.map((oge) => (oge.startsWith('B:') ? oge.slice(2) : 'P')).join('|')]);
      }
    } else {
      await bileseniSurukle(page, grafikKimligi, ilkParagraf);
    }
    await page.waitForFunction(([bolum, kimlik]) => {
      const kok = document.getElementById(`ers-editor-${bolum}`);
      const cocuklar = [...kok.children];
      const yer = cocuklar.findIndex((el) => el.querySelector(`[data-ers-yer="${kimlik}"]`));
      return yer === 1;
    }, [faaliyet, grafikKimligi], { timeout: 5000 });
    await kart(grafikKimligi).scrollIntoViewIfNeeded();
    await goruntu('03-surukle-birak');

    // (6) Dönüşüm: tablo → grafik → tablo; her dönüşüm yeni kimlik alır, değerler aynı, numaralar kesintisiz.
    const satirlarOnce = await kart(grafikKimligi).locator('tbody tr').evaluateAll((rows) =>
      rows.map((row) => [...row.cells].map((cell) => cell.textContent)));
    assert.ok(satirlarOnce.length >= 3 && satirlarOnce.every((row) => row.length > 1));
    await kart(grafikKimligi).getByRole('button', { name: /bileşenini düzenle$/u }).click();
    await panel.waitFor();
    const grafikDugmesi = panel.getByRole('button', { name: 'Yatay çubuk grafik', exact: true });
    assert.ok(await grafikDugmesi.isEnabled(), 'Tablo grafiğe dönüşebilmeli.');
    await page.waitForFunction(() => document.activeElement.id === 'ers-ptab-bilesen');
    await grafikDugmesi.press('Enter');
    await page.waitForFunction((eski) => !document.querySelector(`[data-ers-yer="${eski}"]`), grafikKimligi);
    assert.equal(await grafikDugmesi.evaluate((el) => el === document.activeElement ? 'Yatay çubuk grafik' : document.activeElement.tagName + document.activeElement.id), 'Yatay çubuk grafik');
    await page.keyboard.press('Tab');
    assert.ok(await panel.evaluate((el) => el.contains(document.activeElement) && document.activeElement.id !== 'ers-ptab-kanit'));
    let donusenKimlik = await page.locator('.ers-lc.is-selected').getAttribute('data-ers-yer');
    assert.match(donusenKimlik, /^faaliyetler:grafik\.\d+$/u, 'Dönüşen bileşen yeni grafik kimliği almalı.');
    assert.notEqual(donusenKimlik, grafikKimligi);
    const degerler = await kart(donusenKimlik).locator('.ers-chart-group').evaluateAll((groups) =>
      groups.map((group) => Array.from(group.querySelectorAll('.ers-chart-label, .ers-chart-value'), (el) => el.textContent)));
    const projeSatirlari = satirlarOnce.map(([ad, ...sayilar]) => {
      assert.ok(ad.startsWith('Proje '));
      return [ad.slice('Proje '.length), ...sayilar];
    });
    assert.deepEqual(degerler, projeSatirlari, 'Grafik tablo satırlarının proje kodu ve değerlerini korumalı.');
    // Ters dönüşüm de yeni kimlik alır.
    await panel.getByRole('button', { name: 'Tablo', exact: true }).click();
    await page.waitForFunction((eski) => !document.querySelector(`[data-ers-yer="${eski}"]`), donusenKimlik);
    donusenKimlik = await page.locator('.ers-lc.is-selected').getAttribute('data-ers-yer');
    assert.match(donusenKimlik, /^faaliyetler:tablo\.\d+$/u);
    assert.notEqual(donusenKimlik, grafikKimligi);
    assert.deepEqual(await kart(donusenKimlik).locator('tbody tr').evaluateAll((rows) => rows.map((row) => [...row.cells].map((cell) => cell.textContent))), satirlarOnce);
    // (7) Tablo başlığı (dönüşümden sonra bileşen yeniden tablodur).
    const yazi = panel.getByRole('textbox', { name: /Şekil yazısı|Tablo başlığı/u });
    await yazi.waitFor();
    if (giris.klavye) {
      await yazi.fill('Geçici şekil yazısı');
      await panel.getByRole('button', { name: 'Başlığı sıfırla' }).press('Enter');
      assert.ok(await yazi.evaluate((el) => el === document.activeElement));
    }
    await yazi.fill('Yönetici düzeni: iş akışına göre görünüm');
    if (haftalik) {
      await page.getByText('Kaydedildi', { exact: true }).first().waitFor({ timeout: 20000 });
      assert.ok(await yazi.evaluate((field) => field === document.activeElement), 'Başlık odak kaybetmeden kaydedilmeli.');
      assert.ok(await panel.getByRole('button', { name: 'Gösterge kartı', exact: true }).isDisabled());
    }
    await yazi.press('Enter');
    await kart(donusenKimlik).locator('.ers-rc-caption').filter({ hasText: 'Yönetici düzeni: iş akışına göre görünüm' }).waitFor();
    await goruntu('04-donusum-yeniden-adlandirma');
    await panelKapat();

    // Önce başka bir bölümün kartını aç. Ekleme çekmecesi bu eski tetikleyiciye dönmemeli.
    if (giris.klavye) {
      await page.locator('.ProseMirror:not(#ers-editor-faaliyetler) .ers-lc-btn.is-edit').first().click();
      await panel.waitFor();
      await page.keyboard.press('Escape');
      await panel.waitFor({ state: 'hidden' });
    }
    // (8) Yönetici vurgusu: imleç ilk paragrafın sonunda; araç çubuğundan ekle.
    await imleciParagrafSonunaKoy(ilkParagraf);
    await page.getByRole('button', { name: /^Bileşen ekle/u }).click();
    const menu = page.getByRole('menu', { name: /bölümüne bileşen ekle$/u });
    await menu.waitFor();
    if (senaryo.forcedColors) {
      await page.keyboard.press('ArrowDown');
      assert.notEqual(await menu.locator('button:focus').evaluate((node) => getComputedStyle(node).outlineStyle), 'none');
    }
    await ekle.click();
    await menu.waitFor({ state: 'hidden' });
    assert.ok(await ekle.evaluate((el) => document.activeElement === el));
    await ekle.click();
    await menu.waitFor();
    // Yalnız ekran değil, menüyü kırpan her kapsayıcı denetlenir: menü yan panelin altında kesilmemelidir.
    const kesilen = await menu.evaluate((node) => {
      const kutu = node.getBoundingClientRect();
      let [sol, sag] = [0, innerWidth];
      for (let ust = node.parentElement; ust; ust = ust.parentElement) {
        if (getComputedStyle(ust).overflowX === 'visible') continue;
        const sinir = ust.getBoundingClientRect();
        [sol, sag] = [Math.max(sol, sinir.left), Math.min(sag, sinir.right)];
      }
      return Math.max(0, sol - kutu.left, kutu.right - sag);
    });
    assert.ok(kesilen <= 1, `Ekleme menüsü bütünüyle görünmeli; ${kesilen} piksel kesiliyor.`);
    await goruntu('05-ekleme-menusu');
    await menu.getByRole('menuitem', { name: /^Yönetici vurgusu/u }).click();
    const metinAlani = panel.getByRole('textbox', { name: /^Metin/u });
    await metinAlani.fill('İlk satır\nİkinci satır');
    assert.ok(await panel.getByRole('button', { name: 'Ekle', exact: true }).isDisabled());
    if (haftalik) {
      await metinAlani.fill('Bekleyen karar');
      const iptal = page.waitForEvent('dialog').then(async (dialog) => {
        const message = dialog.message();
        await dialog.dismiss();
        assert.match(message, /Eklenmemiş içerik/u);
      });
      await page.getByRole('button', { name: 'İncelemeye geç', exact: true }).click();
      await iptal;
      assert.equal(await metinAlani.inputValue(), 'Bekleyen karar');
      await page.getByRole('tab', { name: 'Kanıt', exact: true }).click();
      await page.getByRole('tab', { name: 'Bileşen', exact: true }).click();
      assert.equal(await metinAlani.inputValue(), 'Bekleyen karar');
      page.once('dialog', (dialog) => dialog.dismiss());
      await kart(donusenKimlik).getByRole('button', { name: /bileşenini düzenle$/u }).click();
      assert.equal(await metinAlani.inputValue(), 'Bekleyen karar');
      await imleciParagrafSonunaKoy(ilkParagraf);
      page.once('dialog', (dialog) => dialog.accept());
      await ekle.click();
      await menu.getByRole('menuitem', { name: /^Yönetici vurgusu/u }).click();
      assert.equal(await metinAlani.inputValue(), '', 'Yeni işlem önceki notu taşımamalı.');
    }
    await metinAlani.fill('Saha kurulumu için ek ekip kararı bu hafta verilmelidir.');
    await panel.getByRole('button', { name: 'Ekle', exact: true }).click();
    const vurgu = page.locator('.ers-lc .ers-callout').filter({ hasText: 'Saha kurulumu için ek ekip kararı' });
    await vurgu.waitFor();
    if (await page.locator('.ers-panel[role="dialog"]').count()) assert.equal(await page.evaluate(() => document.activeElement.id), 'ers-ptab-bilesen');
    assert.match(await vurgu.textContent(), /\(Yönetici notu\)/u);
    if (giris.klavye) {
      await page.keyboard.press('Escape');
      await panel.waitFor({ state: 'hidden' });
      assert.ok(await ekle.evaluate((el) => document.activeElement === el));
    } else await panelKapat();

    // (9) Yetkili ölçülerden grafik: aynı dönem ve birimde üç proje ölçüsü. İki değer grafik için azdır: neden
    // söylenir, ekleme kapalıdır. Dönem ölçüsü ile anlık ölçü aynı grafikte birleşmez.
    await page.getByRole('button', { name: /^Bileşen ekle/u }).click();
    const etkinBaslik = ilkTaslak.bolumler.find((item) => item.kimlik === faaliyet).baslik;
    assert.equal(await menu.getAttribute('aria-label'), etkinBaslik + ' bölümüne bileşen ekle');
    const grafikSecenegi = menu.getByRole('menuitem', { name: /^Grafik/u });
    assert.ok(await grafikSecenegi.isEnabled(), 'Yetkili ölçülerden grafik eklenebilmeli.');
    await grafikSecenegi.click();
    const katalog = ilkTaslak.duzen.olcuKatalogu;
    const secilenler = katalog.filter((item) => item.olcu.tur === 'deger' && item.olcu.kapsam?.tur === 'proje').slice(0, 3);
    assert.equal(secilenler.length, 3, 'Katalogda en az üç yetkili proje değeri olmalı.');
    for (const [i, item] of secilenler.entries()) {
      const kutu = panel.locator('.ers-cp-measures input[type="checkbox"]').nth(katalog.indexOf(item));
      assert.ok((await kutu.locator('..').textContent()).includes(item.etiket));
      await kutu.check();
      if (i === 1) {
        await panel.locator('.ers-cp-reason').filter({ hasText: /en az üç değer/u }).waitFor();
        assert.ok(await panel.getByRole('button', { name: 'Ekle', exact: true }).isDisabled(), 'İki değerle grafik eklenmemeli.');
      }
    }
    assert.equal(await panel.locator('.ers-cp-reason').count(), 0, 'Üç değerle grafik eklenebilmeli.');
    await panel.getByRole('textbox', { name: /Şekil yazısı/u }).fill('Seçilen Rota göstergeleri');
    await panel.getByRole('button', { name: 'Ekle', exact: true }).click();
    const eklenenGrafik = page.locator('.ers-lc').filter({ has: page.locator('.ers-rc-caption').filter({ hasText: 'Seçilen Rota göstergeleri' }) });
    await eklenenGrafik.waitFor();
    const eklenenKimlik = await eklenenGrafik.getAttribute('data-ers-yer');
    await panelKapat();

    await eklenenGrafik.getByRole('button', { name: /bileşenini düzenle$/u }).click();
    for (const name of ['Pasta grafik', 'Halka grafik']) {
      assert.ok(await panel.getByRole('button', { name, exact: true }).isDisabled(), `${name}: dönem sayımları parça–bütün değildir.`);
    }
    await panelKapat();

    // (10) Kaldırma ve geri ekleme menüsü. Liste bölümün sonunda bir alt başlığın tek içeriğiyse kaldırma reddedilir
    // (alt başlık içeriksiz kalmaz) ve neden söylenir; önce alt başlık kaldırılır, sonra liste.
    const kaldirmaAkisi = await bolumAkisi(page, faaliyet);
    const kaldirilacak = kaldirmaAkisi.filter((oge) => oge.startsWith('B:')).map((oge) => oge.slice(2))
      .find((kimlik) => kimlik.includes('madde_listesi')) ?? null;
    assert.ok(kaldirilacak, 'Kaldırılacak madde listesi bulunmalı.');
    const listeYeri = kaldirmaAkisi.indexOf(`B:${kaldirilacak}`);
    const oncekiOge = kaldirmaAkisi[listeYeri - 1] ?? '';
    const kaldir = async (kimlik) => {
      await kart(kimlik).getByRole('button', { name: /bileşenini düzenle$/u }).click();
      await panel.getByRole('button', { name: /Rapordan kaldır/u }).click();
    };
    if (oncekiOge.startsWith('B:') && oncekiOge.includes(':alt_baslik.') && listeYeri === kaldirmaAkisi.length - 1) {
      await kaldir(kaldirilacak);
      await page.getByRole('status').filter({ hasText: /alt başlıktan sonra içerik gelmeli/u }).waitFor();
      assert.equal(await kart(kaldirilacak).count(), 1, 'Alt başlığı içeriksiz bırakan kaldırma uygulanmamalı.');
      const altBaslik = oncekiOge.slice(2);
      // Dar görünümde panel iletişim kutusudur ve kartların üstünü örter; sonraki kart için kapatılır.
      await panelKapat();
      await kaldir(altBaslik);
      await page.waitForFunction((kimlik) => !document.querySelector(`[data-ers-yer="${kimlik}"]`), altBaslik);
      await panelKapat();
    }
    await kaldir(kaldirilacak);
    await page.waitForFunction((kimlik) => !document.querySelector(`[data-ers-yer="${kimlik}"]`), kaldirilacak);
    if (haftalik) assert.equal(await page.evaluate(() => document.activeElement.id), 'ers-ptab-bilesen');
    await panelKapat();
    await page.getByRole('button', { name: /^Bileşen ekle/u }).click();
    await menu.getByRole('menuitem', { name: /^Geri ekle: Madde işaretli liste/u }).waitFor();
    if (page.viewportSize().width <= 390) {
      const kutu = await menu.boundingBox();
      assert.ok(kutu.y + kutu.height <= page.viewportSize().height, 'Geri ekleme seçenekleri menü içinde kaydırılabilmeli.');
    }
    await menu.getByRole('menuitem', { name: /^Geri ekle: Madde işaretli liste/u }).click();
    await kart(kaldirilacak).waitFor();
    assert.ok(await ekle.evaluate((el) => document.activeElement === el), 'Geri ekleme odağı menü düğmesine dönmeli.');
    if (haftalik) {
      const once = await bolumAkisi(page, faaliyet);
      await kart(kaldirilacak).evaluate((kart) => {
        const tutamak = kart.querySelector('.ers-lc-grip');
        const dataTransfer = new DataTransfer();
        const olay = (tur) => new DragEvent(tur, { dataTransfer, bubbles: true, cancelable: true });
        tutamak.dispatchEvent(olay('dragstart'));
        kart.dispatchEvent(olay('dragover'));
        if (!document.querySelector('.ers-slot-drop')?.getClientRects().length) throw new Error('Bırakma çizgisi görünmedi.');
        tutamak.dispatchEvent(olay('dragend'));
        if (document.querySelector('.ers-slot-drop')) throw new Error('İptal edilen sürükleme çizgisi kaldı.');
        tutamak.dispatchEvent(olay('dragstart'));
        kart.dispatchEvent(olay('drop'));
      });
      assert.deepEqual(await bolumAkisi(page, faaliyet), once, 'Kendi üzerine bırakma düzeni değiştirmemeli.');
      await ilkParagraf.scrollIntoViewIfNeeded();
      await ilkParagraf.evaluate((p, id) => {
        const dataTransfer = new DataTransfer();
        dataTransfer.setData('application/x-mergen-rapor-bileseni', id);
        const { x, y, width, height } = p.getBoundingClientRect();
        p.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true, clientX: x + width / 2, clientY: y + height / 4 }));
      }, kaldirilacak);
      assert.deepEqual(await bolumAkisi(page, faaliyet), once, 'Etkin sürükleme olmadan başa bırakma düzeni değiştirmemeli.');
      // İki bölüm aynı ekrana sığmadığı için aynı DataTransfer ile kart üzerindeki olay yolunu sınarız.
      const hedef = page.locator('#ers-editor-oncelikler .ers-lc').first();
      await hedef.scrollIntoViewIfNeeded();
      await hedef.evaluate((kart, id) => {
        const tutamak = document.querySelector(`[data-ers-yer="${id}"] .ers-lc-grip`);
        const dataTransfer = new DataTransfer();
        const { x, y, width, height } = kart.getBoundingClientRect();
        const olay = (tur) => new DragEvent(tur, { dataTransfer, bubbles: true, cancelable: true, clientX: x + width / 2, clientY: y + height / 2 });
        tutamak.dispatchEvent(olay('dragstart'));
        kart.dispatchEvent(olay('dragover'));
        kart.dispatchEvent(olay('drop'));
      }, kaldirilacak);
      await page.locator('[data-ers-yer^="oncelikler:madde_listesi."]').waitFor({ timeout: 5000 });
      assert.equal(await kart(kaldirilacak).count(), 0);
      assert.equal(await page.locator('html.ers-dragging-component').count(), 0);
    }

    // (10b) Özel yapıda bölüm sırası: anahattaki düğme ve Alt+↑/↓ aynı işlemi çağırır; açılış ve kapanış sabittir,
    // tuval ve numaralar yeni sırayı izler. Akıllı yapıda sıralama denetimi görünmez.
    const anahatSirasi = () => page.locator('.ers-outline-list > li').evaluateAll((ogeler) => ogeler.map((oge) => oge.dataset.ersBolum));
    const tuvalSirasi = () => page.locator('.ers-paper [id^="ers-sec-"]').evaluateAll((ogeler) => ogeler.map((oge) => oge.id.slice('ers-sec-'.length)));
    let bolumSirasi = null;
    if (ayar.ozelYapi) {
      const anahat = page.locator('.ers-outline');
      if (!(await anahat.isVisible())) await page.getByRole('button', { name: 'Anahattı göster' }).click();
      await anahat.locator('.ers-outline-list').waitFor();
      const once = await anahatSirasi();
      const tasinabilir = anahat.locator('.ers-outline-list > li.is-movable');
      assert.ok(await tasinabilir.count() >= 2, 'Özel yapıda en az iki bölüm taşınabilmeli.');
      assert.equal(await anahat.locator('.ers-outline-list > li').first().locator('.ers-outline-move').count(), 0, 'Açılış bölümü taşınamaz.');
      assert.equal(await anahat.locator('.ers-outline-list > li').last().locator('.ers-outline-move').count(), 0, 'Kapanış bölümü taşınamaz.');
      const kimlik = await tasinabilir.first().getAttribute('data-ers-bolum');
      const yerinde = (sira) => page.waitForFunction(([id, beklenen]) => [...document.querySelectorAll('.ers-outline-list > li')].map((oge) => oge.dataset.ersBolum).indexOf(id) === beklenen, [kimlik, sira]);
      const ilkYer = once.indexOf(kimlik);
      await tasinabilir.first().getByRole('button', { name: /bölümünü aşağı taşı$/u }).click();
      await yerinde(ilkYer + 1);
      const oge = anahat.locator(`.ers-outline-list > li[data-ers-bolum="${kimlik}"] .ers-outline-item`);
      await oge.focus();
      await page.keyboard.press('Alt+ArrowUp');
      await yerinde(ilkYer);
      assert.equal(await page.evaluate(() => document.activeElement?.closest('li')?.dataset.ersBolum), kimlik, 'Klavyeyle taşınan bölümde odak korunmalı.');
      await page.keyboard.press('Alt+ArrowDown');
      await yerinde(ilkYer + 1);
      bolumSirasi = await anahatSirasi();
      assert.deepEqual(await tuvalSirasi(), bolumSirasi, 'Tuval anahattaki sırayı izlemeli.');
      const numaralar = await anahat.locator('.ers-outline-num').allTextContents();
      assert.deepEqual(numaralar.filter((n) => n !== '—'), numaralar.filter((n) => n !== '—').map((_, sira) => String(sira + 1).padStart(2, '0')), 'Bölüm numaraları yeni sırayla kesintisiz olmalı.');
      await goruntu('07-bolum-sirasi');
      if (await page.locator('[data-ers-alan~="anahat-ustte"] .ers-outline.is-open').count()) await page.keyboard.press('Escape');
    } else {
      assert.equal(await page.locator('.ers-outline-move').count(), 0, 'Akıllı yapıda bölüm sırası değiştirilemez.');
    }

    // (11) Kayıt ve inceleme. (12) Bellekteki belgeyi bırakıp sunucudan yeniden oku.
    await page.getByText('Kaydedildi', { exact: true }).first().waitFor({ timeout: 20000 });
    let sonAkis = await bolumAkisi(page, faaliyet);
    if (haftalik) {
      await imleciParagrafSonunaKoy(ilkParagraf);
      await page.keyboard.type(' İzleme sürüyor.');
      await page.keyboard.press('ControlOrMeta+z');
      await page.waitForFunction((text) => document.querySelector('#ers-editor-faaliyetler > p').textContent.trim() === text, ilkMetin);
      await page.keyboard.press('ControlOrMeta+Shift+z');
      await page.waitForFunction(() => document.querySelector('#ers-editor-faaliyetler > p').textContent.endsWith('İzleme sürüyor.'));
      await page.keyboard.press('ControlOrMeta+z');
      assert.deepEqual(await bolumAkisi(page, faaliyet), sonAkis);
    }
    await page.getByRole('button', { name: /^4\. İncele ve Onayla/u }).click();
    await page.locator('.ers-review-item').filter({ hasText: /Faaliyet/u }).first().click();
    const inceleme = await page.locator('.ers-review-text').innerText();
    const sirali = (metin) => {
      const ilk = metin.indexOf(ilkMetin);
      const ikinci = metin.indexOf('Yönetici notu: saha kurulumunda kalan işler');
      for (const aranan of ['Yönetici düzeni: iş akışına göre görünüm', 'Saha kurulumu için ek ekip kararı']) {
        const yer = metin.indexOf(aranan);
        assert.ok(ilk >= 0 && ilk < yer && yer < ikinci, aranan + ' iki paragraf arasında olmalı.');
      }
    };
    sirali(inceleme);
    await page.getByRole('button', { name: /^3\. Düzenle/u }).click();
    await kart(donusenKimlik).waitFor();
    assert.deepEqual(await bolumAkisi(page, faaliyet), sonAkis);
    const duzeltilenNot = 'Saha kurulumu için ek ekip kararı cuma günü verilmelidir.';
    const ilkNot = await vurgu.getAttribute('data-ers-bilesen');
    if (haftalik) {
      const eski = ilkNot;
      await kart(eski).getByRole('button', { name: /bileşenini düzenle$/u }).click();
      await metinAlani.fill(duzeltilenNot);
      await page.getByText('Kaydedildi', { exact: true }).first().waitFor({ timeout: 20000 });
      assert.ok(await metinAlani.evaluate((field) => field === document.activeElement), 'Not odak kaybetmeden kaydedilmeli.');
      await metinAlani.press('Tab');
      await vurgu.filter({ hasText: 'cuma günü' }).waitFor();
      await imleciParagrafSonunaKoy(ilkParagraf);
      await ekle.click();
      await menu.getByRole('menuitem', { name: /^Yönetici vurgusu/u }).click();
      await metinAlani.fill('Ekip lideri teslim tarihini satın alma ile teyit edecek.');
      await panel.getByRole('button', { name: 'Ekle', exact: true }).click();
      const yeni = page.locator('.ers-callout').filter({ hasText: 'satın alma ile teyit' });
      await yeni.waitFor();
      assert.notEqual(await yeni.getAttribute('data-ers-bilesen'), eski);
      await page.getByText('Kaydedildi', { exact: true }).first().waitFor({ timeout: 20000 });
      sonAkis = await bolumAkisi(page, faaliyet);
    }
    await page.reload();
    const okuma = page.waitForResponse((response) => response.request().method() === 'GET'
      && new URL(response.url()).pathname.endsWith('/executive/drafts/' + sonTaslakKimligi.get(page)));
    await yoneticiRaporunuAc(page);
    const { taslak } = await (await okuma).json();
    const kayit = taslak.belge.bolumler.find((section) => section.kimlik === faaliyet);
    if (haftalik) {
      assert.equal(kayit.bilesenler.filter((item) => item.kaynak.tur === 'yonetici').length, 2);
      assert.equal(kayit.bilesenler.find((item) => item.kimlik === ilkNot).kaynak.metin, duzeltilenNot);
      assert.ok(taslak.belge.bolumler.find((item) => item.kimlik === 'oncelikler').bilesenler.some((item) => item.kaynak.bilesen === kaldirilacak));
    }
    assert.equal(kayit.bilesenler.find((item) => item.kimlik === donusenKimlik).konum, 1);
    assert.equal(kayit.bilesenler.find((item) => item.kimlik === donusenKimlik).kaynak.bilesen, grafikKimligi);
    const olcuKaynagi = kayit.bilesenler.find((item) => item.kimlik === eklenenKimlik).kaynak;
    assert.deepEqual(olcuKaynagi, { tur: 'olcu', olculer: secilenler.map((item) => item.kimlik) });
    const grafik = taslak.kompozisyon.bolumler.find((item) => item.kimlik === faaliyet).bloklar.find((item) => item.kimlik === eklenenKimlik);
    assert.deepEqual(grafik.veri.seriler[0].noktalar, secilenler.map(({ etiket, olcu }) => ({ etiket, olcu })));
    await page.getByRole('button', { name: /^3\. Düzenle/u }).click();
    await kagit.locator('.ers-lc').first().waitFor();
    assert.deepEqual(await bolumAkisi(page, faaliyet), sonAkis, 'Yeniden açılan Stüdyo aynı yerleşimi göstermeli.');
    if (bolumSirasi) assert.deepEqual(await tuvalSirasi(), bolumSirasi, 'Yeniden açılan Stüdyo aynı bölüm sırasını göstermeli.');
    await page.locator(`#ers-sec-${faaliyet}`).scrollIntoViewIfNeeded();
    await goruntu('06-son-yerlesim');
    const studyoBasliklari = baslikNumaralari(await kagit.locator('.ers-rc-caption, .ers-protected .ers-caption').allTextContents());
    for (const [etiket, numaralar] of Object.entries(studyoBasliklari)) {
      assert.deepEqual(numaralar, numaralar.map((_, sira) => sira + 1), `${senaryo.ad}: ${etiket} numaraları kesintisiz olmalı.`);
    }
    const studyoBilesenSayisi = await kagit.locator('.ers-lc').count();

    // (13) Sorun kararları, inceleme ve onay; (14) Word.
    for (let kalan = await kagit.locator('.ers-claim-issue.is-component.is-acik').count(); kalan > 0; kalan -= 1) {
      const dugme = kagit.getByRole('button', { name: /^Bileşensiz devam et — İşaret /u }).first();
      await dugme.focus();
      await page.keyboard.press('Enter');
      await page.waitForFunction((beklenen) => document.querySelectorAll('.ers-paper .ers-claim-issue.is-component.is-acik').length === beklenen, kalan - 1, { timeout: 15000 });
    }
    // Word anlatı başlıkları tuvaldeki (özel yapıda yöneticinin seçtiği) sırayla denetlenir.
    const guncelBasliklar = await kagit.locator('.ers-doc-heading').evaluateAll((ogeler) => ogeler.map((baslik) => {
      const kopya = baslik.cloneNode(true);
      kopya.querySelector('.ers-doc-num')?.remove();
      return kopya.textContent.trim();
    }));
    assert.equal(guncelBasliklar.length, basliklar.length);
    if (!bolumSirasi) assert.deepEqual(guncelBasliklar, basliklar);
    else assert.notDeepEqual(guncelBasliklar, basliklar, 'Özel yapıda bölüm sırası değişmiş olmalı.');
    const hedef = await inceleOnaylaIndir(page, cikti, senaryo.ad, guncelBasliklar, { kanitGorseli: true, kapak: ayar.kapak });
    const { readZipEntries } = await import('../test/helpers/docxPackage.mjs');
    const { readDocxStringProperties } = await import('../test/helpers/docxXml.mjs');
    const paket = readZipEntries(readFileSync(hedef));
    const xml = paket.get('word/document.xml').toString('utf8');
    const paragraflar = [...xml.matchAll(/<w:p[ >][\s\S]*?<\/w:p>/gu)].map((p) => p[0]);
    const metin = (p) => [...p.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/gu)].map((parca) => parca[1]).join('');
    const wordBasliklari = paragraflar.filter((p) => p.includes('<w:pStyle w:val="Caption"/>')).map(metin);
    assert.deepEqual(baslikNumaralari(wordBasliklari), studyoBasliklari, `${senaryo.ad}: Word ve Stüdyo tablo/şekil numaraları aynı olmalı.`);
    const ozellikler = readDocxStringProperties(paket.get('docProps/custom.xml').toString('utf8'));
    assert.equal(Number(ozellikler.get('BilginBilesenSayisi')), studyoBilesenSayisi, 'Word bileşen sayısı Stüdyo ile aynı olmalı.');
    const vurguSirasi = paragraflar.findIndex((p) => metin(p).includes('Saha kurulumu için ek ekip kararı'));
    assert.ok(vurguSirasi > 0 && metin(paragraflar[vurguSirasi]).endsWith('(Yönetici notu)'), 'Yönetici vurgusu Word belgesinde "Yönetici notu" olarak yazılmalı.');
    // Stüdyo–Word sıra eşliği: taşınan şekil ve yönetici vurgusu, yöneticinin yazdığı paragraftan önce gelir.
    const yeniParagraf = paragraflar.findIndex((p) => metin(p).includes('Yönetici notu: saha kurulumunda kalan işler'));
    const tasinanSekil = paragraflar.findIndex((p) => metin(p).includes('Yönetici düzeni: iş akışına göre görünüm'));
    assert.ok(yeniParagraf > 0, 'Yöneticinin yazdığı paragraf Word belgesinde olmalı.');
    const ilkSira = paragraflar.findIndex((p) => metin(p) === ilkMetin);
    assert.ok(ilkSira >= 0 && ilkSira < tasinanSekil && tasinanSekil < yeniParagraf, 'Taşınan şekil Word belgesinde de iki paragrafın arasında olmalı.');
    assert.ok(ilkSira < vurguSirasi && vurguSirasi < yeniParagraf, 'Yönetici vurgusu Word belgesinde Stüdyodaki yerinde olmalı.');
    const { all, attr, parseDocxXml } = await import('../test/helpers/docxXml.mjs');
    const belge = parseDocxXml(xml, 'word/document.xml');
    const satirlarWord = all(belge, 'w:p');
    const etiketSirasi = satirlarWord.findIndex((p) => p.textContent.endsWith(': Seçilen Rota göstergeleri'));
    assert.ok(etiketSirasi > 0);
    const bag = attr(all(satirlarWord[etiketSirasi - 1], 'c:chart')[0], 'r:id');
    const iliskiler = parseDocxXml(paket.get('word/_rels/document.xml.rels').toString(), 'word/_rels/document.xml.rels');
    const grafikYolu = 'word/' + [...iliskiler.documentElement.children].find((el) => el.getAttribute('Id') === bag).getAttribute('Target');
    const cizim = parseDocxXml(paket.get(grafikYolu).toString(), grafikYolu);
    const noktalar = (tur) => all(all(cizim, tur)[0], 'c:v').map((v) => v.textContent);
    assert.deepEqual(noktalar('c:cat'), grafik.veri.seriler[0].noktalar.map((item) => item.etiket));
    assert.deepEqual(noktalar('c:val').map(Number), secilenler.map((item) => item.olcu.deger));
    const notKimligi = kayit.bilesenler.find((item) => item.kaynak.metin?.includes('Saha kurulumu için ek ekip kararı')).kimlik;
    const kartSirasi = sonAkis.filter((item) => item === 'B:' + donusenKimlik || item === 'B:' + notKimligi);
    assert.deepEqual(kartSirasi, (tasinanSekil < vurguSirasi ? [donusenKimlik, notKimligi] : [notKimligi, donusenKimlik]).map((id) => 'B:' + id));
    for (const iz of ['GİZLİ-', 'Bileşensiz devam et', 'data-ers', 'bileşenini düzenle', 'Geri ekle:']) assert.equal(xml.includes(iz), false, `Word belgesi iz taşımamalı: ${iz}`);
    if (haftalik) {
      assert.ok(metin(paragraflar[vurguSirasi]).includes(duzeltilenNot));
      const oge = ilkTaslak.duzen.taslakBilesenleri.find((item) => item.bilesen.kimlik === kaldirilacak).bilesen.veri.ogeler[0].metin;
      const hedefBaslik = taslak.bolumler.find((item) => item.kimlik === 'oncelikler').baslik;
      const baslangic = paragraflar.findIndex((p) => p.includes('w:val="Heading1"') && metin(p) === hedefBaslik);
      const bitis = paragraflar.findIndex((p, i) => i > baslangic && p.includes('w:val="Heading1"'));
      const eslesen = paragraflar.flatMap((p, i) => metin(p).includes(oge) ? [i] : []);
      assert.equal(eslesen.length, 1);
      assert.ok(baslangic >= 0 && baslangic < eslesen[0] && eslesen[0] < bitis, 'Liste yalnız Öncelikler bölümünde olmalı.');
      const cetvel = haftalik.WEEKLY_TEAM_LEDGER;
      const olgular = [...cetvel.basarilar, ...cetvel.riskler, ...cetvel.kilometre_taslari, ...cetvel.kararlar, ...cetvel.celiskiler];
      const icerik = paragraflar.map(metin);
      for (const { ref } of cetvel.kritik_olgular) {
        const olgu = olgular.find((item) => item.kod === ref);
        assert.ok(icerik.includes(olgu.ozet), ref + ' kritik olgusu korunmalı.');
      }
    }
    assert.ok(xml.includes('Seçilen Rota göstergeleri'));
    assert.ok(xml.includes('rapor düzeni, eklenen ölçüler ve değiştirilen başlıklar yöneticinin seçimidir.'));
    assert.equal(agGecidi.calls.length, 1);
  }, { agGecidi, studyoAyarlari, kaynaklar: Boolean(haftalik) });
}

// ── 4I-E4B kaynak inceleme, Bilgin ile düzenle ve Bölüm sekmesi ─────────────────────────────────────────────────

// Kapsam dışında kalması gereken sentetik işaretler: yazar ve dönüşüm iletilerine, Word belgesine ve önizleme dışı
// hiçbir yere sızmamalıdır.
const E4B_DIS_SAYFA = 'KAPSAMDISISAYFAISARETI';
const E4B_DIS_TABLO = 'KAPSAMDISITABLOISARETI';
// Seçilen çalışma sayfasında aralığın dışında kalan hücre (Ölçümler!A1): sayfa dışlaması değil, aralık dışlaması sınanır.
const E4B_DIS_HUCRE = 'KAPSAMDISIHUCRE';
/** İleti ya da belge, PDF sayfası, çalışma sayfası veya hücre aralığı kapsamı dışındaki işaretlerden birini taşıyor mu? */
const e4bKapsamDisiVar = (metin) => [E4B_DIS_SAYFA, E4B_DIS_TABLO, E4B_DIS_HUCRE].some((iz) => metin.includes(iz));
const E4B_KAPSAM_CUMLESI = 'belgenin yalnızca yöneticinin seçtiği sayfa ya da hücre aralığı kullanılmıştır';

/** Türkçe karakterli, sayfası denetlenen sentetik PDF: her dizi bir sayfadır; boş dizi yalnız görüntü çizer. */
async function e4bSayfaliPdf(sayfalar) {
  const { minimalPdf, toUnicodeFont } = await import('../test/helpers/reportSourceFixtures.mjs');
  const karakterler = [...new Set(sayfalar.flat().join(''))];
  const kodlar = new Map(karakterler.map((karakter, sira) => [karakter, (sira + 1).toString(16).toUpperCase().padStart(4, '0')]));
  const yaziTipi = toUnicodeFont(Object.fromEntries([...kodlar].map(([karakter, kod]) => [kod, karakter])));
  const ciz = (satirlar) => satirlar.map((satir, sira) => `BT /F2 11 Tf 56 ${760 - sira * 18} Td <${Array.from(satir, (karakter) => kodlar.get(karakter)).join('')}> Tj ET`).join(' ');
  return minimalPdf(sayfalar.map((satirlar) => (satirlar.length ? { akis: ciz(satirlar) } : { gorsel: true })),
    { fonts: { F2: (ekle) => yaziTipi(ekle).replace('/DW 500', '/DW 560') } });
}

/** E4B kaynakları: dört sayfalı PDF (2. sayfa taranmış, 4. sayfa kapsam dışı) ve iki çalışma sayfalı Excel kitabı. */
async function e4bKaynakDosyalari() {
  const { minimalXlsx } = await import('../test/helpers/reportSourceFixtures.mjs');
  const pdf = await e4bSayfaliPdf([
    ['Saha tedarik takvimi özeti', 'Kuzey hattı donanım teslimi tedarikçi onayına bağlı.', 'Yeni teslim tarihi bölge müdürlüğüyle teyit edilecek.'],
    [],
    ['Lisans yenileme notu', 'Lisans yenilemesi bütçe kararını bekliyor.'],
    ['Eski taslak sürümü', `Bu sayfa ${E4B_DIS_SAYFA} içerir ve rapora girmemelidir.`]
  ]);
  const xlsx = minimalXlsx([
    { ad: 'Ölçümler', satirlar: [[E4B_DIS_HUCRE, 'Değer'], ['Teslim edilen paket', 12], ['Bekleyen paket'], ['İptal edilen paket', 3]] },
    { ad: 'Arşiv', satirlar: [[E4B_DIS_TABLO, 99]] }
  ]);
  return [
    { name: 'saha-tedarik-ozeti.pdf', buffer: pdf, mimeType: 'application/pdf' },
    { name: 'paket-olcumleri.xlsx', buffer: xlsx, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }
  ];
}

/**
 * Kabul ağ geçidi: yazar çağrıları bileşen senaryosunun belirlenimci yazarına, dönüşümler ortak belirlenimci dönüşüm
 * yanıtına gider. `hata` verilirse ilk dönüşüm çağrısı sözleşme dışı metin döndürür (yeniden deneme yoktur; yönetici
 * yeniden ister). `bekletIlkDonusum` verilirse ilk dönüşüm çağrısı başladığında `ilkDonusumBasladi` çözülür ve yanıt
 * `ilkDonusumuBirak()` çağrılana dek bekletilir (iptal senaryosu: sabit gecikme yerine olaya bağlı eşzamanlama).
 */
function e4bAgGecidi(yazar, { hata = false, bekletIlkDonusum = false } = {}) {
  const { studioGateway, TRANSFORM_PROMPT_MARKER, transformRequestOf, transformResponseFor } = yazar.yardimci;
  let donusumSayisi = 0;
  let basladi;
  let birak;
  let yanitlandi;
  const birakildi = new Promise((coz) => { birak = coz; });
  const kayit = {
    donusumler: [],
    ilkDonusumBasladi: new Promise((coz) => { basladi = coz; }),
    ilkDonusumYanitlandi: new Promise((coz) => { yanitlandi = coz; }),
    ilkDonusumuBirak: () => birak()
  };
  const gecit = studioGateway(async (options) => {
    if (!options.messages[0].content.includes(TRANSFORM_PROMPT_MARKER)) {
      return yazar.gecit.completeChat({ ...options, beforeDispatch: undefined, onProviderAttempt: undefined });
    }
    donusumSayisi += 1;
    kayit.donusumler.push({ eylem: transformRequestOf(options.messages).eylem, iletiler: options.messages.map(({ content }) => content) });
    if (bekletIlkDonusum && donusumSayisi === 1) {
      basladi();
      await birakildi;
      setImmediate(yanitlandi);
      const geciken = JSON.parse(transformResponseFor(options.messages));
      geciken.bloklar[0].metin = 'İptal edilen ilk öneri';
      return { text: JSON.stringify(geciken) };
    }
    if (hata && donusumSayisi === 1) return { text: 'Elbette! Bölümü madde listesine dönüştürdüm.' };
    const text = transformResponseFor(options.messages);
    kayit.donusumler.at(-1).bloklar = JSON.parse(text).bloklar;
    return { text };
  });
  return Object.assign(gecit, kayit);
}

export function e4bWordBolumunuDogrula({ all, attr, child, parseDocxXml }, xml, { hedefBaslik, girisMetni, beklenenMaddeler, maddeler, sentez, bilesenMaddeleri = [] }) {
  const paragrafMetni = (p) => all(p, 'w:t').map((parca) => parca.textContent).join('');
  const paragrafStili = (p) => attr(child(child(p, 'w:pPr'), 'w:pStyle'));
  const paragraflar = all(parseDocxXml(xml, 'word/document.xml'), 'w:p');
  const baslangic = paragraflar.findIndex((p) => paragrafStili(p) === 'Heading1' && paragrafMetni(p) === hedefBaslik);
  assert.ok(baslangic >= 0, 'Word belgesinde dönüştürülen bölümün başlığı bulunmalı.');
  const icerik = paragraflar.slice(baslangic + 1);
  const bitis = icerik.findIndex((p) => ['Heading1', 'BilginEkBasligi'].includes(paragrafStili(p)));
  const bolumIcerigi = bitis < 0 ? icerik : icerik.slice(0, bitis);
  if (beklenenMaddeler.length) {
    // Aynı bölümdeki bağımsız bileşen listesi de aynı stili kullanır. Önerinin girişini izleyen diziyi karşılaştır.
    const girisSirasi = bolumIcerigi.findIndex((p) => paragrafStili(p) === 'BilginGovde' && paragrafMetni(p) === girisMetni);
    assert.ok(girisSirasi >= 0, 'Önerinin girişi hedef bölümde olmalı.');
    const liste = [];
    for (const p of bolumIcerigi.slice(girisSirasi + 1)) {
      if (paragrafStili(p) !== 'BilginListeMaddesi') break;
      liste.push(paragrafMetni(p));
    }
    // Bileşen listesi araya başka paragraf girmeden başlayabilir. Yalnızca kayıtlı bileşen metinlerini ayır.
    const beklenen = liste.length > beklenenMaddeler.length ? [...beklenenMaddeler, ...bilesenMaddeleri] : beklenenMaddeler;
    assert.deepEqual(liste, beklenen, 'Maddeler hedef bölümde ve aynı sırada olmalı.');
  } else {
    const metinler = bolumIcerigi.map(paragrafMetni);
    assert.ok(metinler.some((metin) => metin.includes(sentez)), 'Word belgesi kabul edilen yeniden sentezi taşımalı.');
    for (const madde of maddeler) assert.ok(!metinler.includes(madde), 'Önceki öneri maddesi sentezden sonra kalmamalı.');
  }
}

/** Ağ geçidi olayını sınırlı süre bekler; olay gelmezse kabul askıda kalmaz, adlı hatayla düşer. */
function e4bSureli(soz, ms, ileti) {
  let zamanlayici;
  return Promise.race([soz, new Promise((_, reddet) => { zamanlayici = setTimeout(() => reddet(new Error(ileti)), ms); })])
    .finally(() => clearTimeout(zamanlayici));
}

const e4bIncele = (page) => page.getByRole('dialog', { name: 'Kaynağı incele' });
const e4bDuzenle = (page) => page.getByRole('dialog', { name: 'Bilgin ile düzenle' });

async function e4bTikla(konum, giris) {
  if (giris.klavye) {
    // Klavye kullanıcısı seçim düğmesine gelip Boşluk'la seçer; düğmeleri ve bağlantıları Enter'la etkinleştirir.
    const etiket = await konum.evaluate((el) => el.tagName === 'LABEL');
    const hedef = etiket ? konum.locator('input') : konum;
    await hedef.focus();
    await hedef.press(etiket ? 'Space' : 'Enter');
  } else if (giris.dokunmatik) await konum.tap();
  else await konum.click();
}

/** Pencerenin görünüm içinde kaldığını, yatay taşmadığını ve odağın içinde olduğunu doğrular. */
async function e4bPencereSigiyor(page, pencere, ad) {
  const kutu = await pencere.boundingBox();
  const { width, height } = page.viewportSize();
  assert.ok(kutu && kutu.x >= -1 && kutu.x + kutu.width <= width + 1, `${ad}: pencere yatayda görünüm içinde kalmalı.`);
  assert.ok(kutu.y >= -1 && kutu.y + kutu.height <= height + 1, `${ad}: pencere dikeyde görünüm içinde kalmalı.`);
  assert.ok(await pencere.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), `${ad}: pencere içeriği yatay taşmamalı.`);
  assert.ok(await pencere.evaluate((el) => el.contains(document.activeElement)), `${ad}: odak pencere içinde olmalı.`);
}

/** PDF kapsamını sayfa aralığına daraltır; sonuç açıklanır, "Geri dön" istek göndermez, onay iki adımlıdır. */
async function e4bPdfKapsami(page, kart, ad, giris, { goruntu, gecersiz = false, taslakVar = false }) {
  const incele = kart.getByRole('button', { name: new RegExp(`^${ad}, belge \\d+, incele ve kapsam seç$`, 'u') });
  await e4bTikla(incele, giris);
  const pencere = e4bIncele(page);
  await pencere.getByText(/^4 sayfa · 3 sayfası okundu$/u).waitFor();
  await e4bPencereSigiyor(page, pencere, 'PDF incelemesi');
  const sayfalar = pencere.locator('.ers-inspector-page');
  assert.deepEqual(await sayfalar.evaluateAll((ogeler) => ogeler.map((oge) => oge.getAttribute('aria-label'))),
    ['Sayfa 1, Okundu, kapsamda', 'Sayfa 2, Metin yok, kapsamda', 'Sayfa 3, Okundu, kapsamda', 'Sayfa 4, Okundu, kapsamda']);
  await e4bTikla(sayfalar.nth(1), giris);
  await pencere.getByText(/^Bu sayfada okunabilir metin bulunamadı/u).waitFor();
  await e4bTikla(sayfalar.nth(0), giris);
  await pencere.locator('.ers-inspector-text').filter({ hasText: 'Kuzey hattı donanım teslimi' }).waitFor();
  const uygula = pencere.getByRole('button', { name: 'Kapsamı uygula…' });
  assert.equal(await uygula.getAttribute('aria-disabled'), 'true', 'Değişiklik yokken kapsam uygulanamaz.');
  const aralik = pencere.locator('.seg > label').filter({ hasText: 'Sayfa aralığı' });
  if (giris.klavye) {
    await pencere.getByRole('radio', { name: 'Tüm belge' }).focus();
    await page.keyboard.press('ArrowRight');
  } else await e4bTikla(aralik, giris);
  const ilk = pencere.getByRole('textbox', { name: 'İlk sayfa' });
  const son = pencere.getByRole('textbox', { name: 'Son sayfa' });
  if (gecersiz) {
    await ilk.fill('3');
    await son.fill('2');
    await pencere.getByText('İlk sayfa son sayfadan sonra olamaz.').waitFor();
    await ilk.fill('2');
    await son.fill('2');
    await pencere.getByText(/Seçilen sayfalarda okunabilir metin yok/u).waitFor();
    assert.equal(await uygula.getAttribute('aria-disabled'), 'true', 'Okunamayan aralık uygulanamaz.');
    await son.fill('9');
    await pencere.getByText('Sayfalar 1 ile 4 arasında olmalı.').waitFor();
  }
  await ilk.fill('1');
  await son.fill('3');
  const sonuc = pencere.locator('.ers-inspector-consequence');
  await sonuc.filter({ hasText: 'yalnızca 1–3. sayfaları' }).waitFor();
  assert.match(await sonuc.textContent(), /yeniden üretmeniz gerekir/u);
  assert.match(await sonuc.textContent(), /model çağırmaz/u);
  assert.equal(await sayfalar.nth(3).getAttribute('aria-label'), 'Sayfa 4, Okundu, kapsam dışında');
  await goruntu('01-pdf-inceleme');
  await e4bTikla(uygula, giris);
  await pencere.getByText('Kapsam değiştirilsin mi?').waitFor();
  assert.ok(await pencere.getByRole('button', { name: 'Evet, kapsamı değiştir' }).evaluate((button) => {
    const warning = document.getElementById(button.getAttribute('aria-describedby'));
    const bounds = warning?.getBoundingClientRect();
    return bounds?.top >= 0 && bounds.bottom <= innerHeight && warning.textContent.includes('taslakları kullanılamaz');
  }), 'Geçersizleşme uyarısı son onayda görünür ve düğmeyle ilişkili olmalı.');
  if (giris.klavye) {
    for (const name of ['Geri dön', 'Evet, kapsamı değiştir']) {
      await page.keyboard.press('Tab');
      assert.ok(await pencere.getByRole('button', { name }).evaluate((el) => el === document.activeElement), 'Onay odağı ' + name + ' düğmesine geçmeli.');
    }
  }
  const istekler = [];
  const izle = (istek) => { if (istek.method() === 'PATCH' && istek.url().includes('/executive/sources/')) istekler.push(istek.postDataJSON()); };
  page.on('request', izle);
  await e4bTikla(pencere.getByRole('button', { name: 'Geri dön' }), giris);
  assert.ok(await uygula.evaluate((el) => el === document.activeElement), '"Geri dön" odağı uygulama düğmesine geri vermeli.');
  await e4bTikla(uygula, giris);
  await e4bTikla(pencere.getByRole('button', { name: 'Evet, kapsamı değiştir' }), giris);
  await pencere.locator('.ers-inspector-status').filter({ hasText: /^Kapsam güncellendi: Sayfa 1–3\./u }).waitFor();
  assert.ok(await pencere.locator('.ers-inspector-status').evaluate((el) => el === document.activeElement), 'Kapsam sonucu görünürken odak sonuçta olmalı.');
  page.off('request', izle);
  assert.deepEqual(istekler, [{ belge: istekler[0]?.belge, kapsamSurumu: 0, kapsam: { tur: 'sayfa', sayfa: [1, 3] } }], '"Geri dön" istek göndermez; onay tek kapsam isteği gönderir.');
  if (taslakVar) assert.match(await pencere.locator('.ers-inspector-status').textContent(), /1 rapor taslağı geçersiz kılındı/u);
  await page.keyboard.press('Escape');
  await pencere.waitFor({ state: 'hidden' });
  // Odak tuzağı odağı pencere kaldırıldıktan sonraki karede geri verir.
  if (!taslakVar) await incele.evaluate((el) => new Promise((tamam, hata) => {
    const bitis = performance.now() + 2000;
    const bak = () => (el === document.activeElement ? tamam() : performance.now() > bitis ? hata(new Error('Pencere kapanınca odak İncele düğmesine dönmeli.')) : requestAnimationFrame(bak));
    bak();
  }));
  await kart.getByText('Kapsam: Sayfa 1–3').waitFor();
}

/** Excel kapsamı: çalışma sayfası ve hücre aralığı; boş hücre boş kalır, sayı uydurulmaz. */
async function e4bExcelKapsami(page, kart, ad, giris, { goruntu, gecersiz = false }) {
  await e4bTikla(kart.getByRole('button', { name: new RegExp(`^${ad}, belge \\d+, incele ve kapsam seç$`, 'u') }), giris);
  const pencere = e4bIncele(page);
  // Gizli olmayan iki çalışma sayfası: Ölçümler (7 dolu hücre, B3 eksik) ve Arşiv (2 dolu hücre, kapsam dışı kalacak).
  await pencere.getByText('2 çalışma sayfası · 9 dolu hücre').waitFor();
  const hucreler = pencere.locator('.ers-inspector-grid tbody td');
  assert.deepEqual(await hucreler.allTextContents(), [E4B_DIS_HUCRE, 'Değer', 'Teslim edilen paket', '12', 'Bekleyen paket', '', 'İptal edilen paket', '3']);
  assert.ok(await hucreler.nth(5).evaluate((el) => el.classList.contains('is-empty')), 'Eksik hücre boş gösterilmeli, sıfır değil.');
  await pencere.getByText(/Formüller çalıştırılmaz; boş hücre sıfır sayılmaz/u).waitFor();
  const aralikKipi = pencere.locator('.seg > label').filter({ hasText: 'Bu sayfada aralık' });
  await e4bTikla(aralikKipi, giris);
  const yazi = pencere.getByRole('textbox', { name: 'Hücre aralığı' });
  if (gecersiz) {
    await yazi.fill('A0');
    await pencere.getByText('Hücre aralığını A2:H51 biçiminde yazın.').waitFor();
    await yazi.fill('A1:D20');
    await pencere.getByText('Aralık dolu alanın (A1:B4) içinde kalmalı.').waitFor();
    await yazi.fill('B3');
    await pencere.getByText('Seçilen aralıkta dolu hücre yok.').waitFor();
    assert.equal(await pencere.getByRole('button', { name: 'Kapsamı uygula…' }).getAttribute('aria-disabled'), 'true');
  }
  if (giris.klavye || giris.dokunmatik) await yazi.fill('a2:b4');
  else {
    await hucreler.nth(2).click();
    await hucreler.nth(7).click();
    assert.equal(await yazi.inputValue(), 'A2:B4');
  }
  await pencere.locator('.ers-inspector-consequence').filter({ hasText: '“Ölçümler” çalışma sayfasındaki A2:B4 aralığını' }).waitFor();
  await goruntu('02-excel-inceleme');
  await e4bTikla(pencere.getByRole('button', { name: 'Kapsamı uygula…' }), giris);
  const boyut = page.viewportSize();
  if (boyut.width === 320) await page.setViewportSize({ width: 320, height: 360 });
  const onay = pencere.getByRole('button', { name: 'Evet, kapsamı değiştir' });
  if (boyut.width === 320) {
    await onay.scrollIntoViewIfNeeded();
    await goruntu('02-excel-kisa-ekran-onayi');
  }
  await e4bTikla(onay, giris);
  if (boyut.width === 320) await page.setViewportSize(boyut);
  await pencere.locator('.ers-inspector-status').filter({ hasText: 'Kapsam güncellendi: “Ölçümler” çalışma sayfası · A2:B4.' }).waitFor();
  await page.keyboard.press('Escape');
  await pencere.waitFor({ state: 'hidden' });
  await kart.getByText('Kapsam: “Ölçümler” çalışma sayfası · A2:B4').waitFor();
}

/** Bölümde en az iki dolu paragrafı olan ilk düzenleyici (seçim için). */
async function e4bIkiParagrafliBolum(page) {
  const kimlik = await page.evaluate(() => [...document.querySelectorAll('.ers-paper .ProseMirror[id^="ers-editor-"]')]
    .find((kok) => [...kok.children].filter((el) => el.tagName === 'P' && el.textContent.trim()).length >= 2)?.id.slice('ers-editor-'.length) ?? null);
  assert.ok(kimlik, 'En az iki paragraflı bir bölüm bulunmalı.');
  return kimlik;
}

/**
 * Seçim imlecinin ilk iki dolu paragrafa göre yeri: `ilk-basi` (ilk paragrafın başı), `ilk`, `ikinci-sonu`
 * (ikinci paragrafın sonu), `ikinci` ya da `dis`. `uc`, seçimin `anchor` ya da `focus` ucudur.
 */
function e4bSecimUcu(page, bolum, uc) {
  return page.evaluate(([kimlik, ucAdi]) => {
    const paragraflar = [...document.getElementById(`ers-editor-${kimlik}`).children].filter((el) => el.tagName === 'P' && el.textContent.trim());
    const secim = window.getSelection();
    const dugum = secim[`${ucAdi}Node`];
    const konum = secim[`${ucAdi}Offset`];
    const bosMu = (baslangic, bitis) => { const aralik = document.createRange(); aralik.setStart(...baslangic); aralik.setEnd(...bitis); return aralik.toString() === ''; };
    for (const [sira, paragraf] of paragraflar.slice(0, 2).entries()) {
      if (!dugum || !paragraf.contains(dugum)) continue;
      if (sira === 0) return bosMu([paragraf, 0], [dugum, konum]) ? 'ilk-basi' : 'ilk';
      return bosMu([dugum, konum], [paragraf, paragraf.childNodes.length]) ? 'ikinci-sonu' : 'ikinci';
    }
    return 'dis';
  }, [bolum, uc]);
}

/**
 * Klavye kullanıcısı: düzenleyiciye gelir, imleci ilk paragrafın başına ok tuşlarıyla taşır, Shift+↓ ve Shift+End ile
 * ikinci paragrafın sonuna dek seçer, Alt+F10 ile biçim araç çubuğuna geçer ve Tab ile araç çubuğu içinde "Bilgin ile
 * düzenle" düğmesine ilerler. ProseMirror seçimi odak düzenleyiciden çıkınca korunur; odak araç çubuğundan çıkmaz.
 */
async function e4bKlavyeIleSec(page, bolum) {
  const duzenleyici = page.locator(`#ers-editor-${bolum}`);
  await duzenleyici.focus();
  await page.keyboard.press('Control+Home');
  for (let adim = 0; (await e4bSecimUcu(page, bolum, 'focus')) === 'dis'; adim += 1) {
    assert.ok(adim < 200, 'Klavye: imleç ilk paragrafa ulaşmalı.');
    await page.keyboard.press('ArrowDown');
  }
  await page.keyboard.press('Home');
  assert.equal(await e4bSecimUcu(page, bolum, 'anchor'), 'ilk-basi', 'Klavye: seçim ilk paragrafın başından başlamalı.');
  // İkinci paragrafa girince önce satır sonuna (Shift+End); sarılmış satırdaysa bir alt satıra inip yeniden satır sonuna.
  for (let adim = 0, sonTus = null; ; adim += 1) {
    const yer = await e4bSecimUcu(page, bolum, 'focus');
    if (yer === 'ikinci-sonu') break;
    assert.ok(adim < 200 && yer !== 'dis', 'Klavye: seçim ikinci paragrafın sonunda durmalı, onu aşmamalı.');
    sonTus = yer === 'ikinci' && sonTus !== 'Shift+End' ? 'Shift+End' : 'Shift+ArrowDown';
    await page.keyboard.press(sonTus);
  }
  assert.equal(await e4bSecimUcu(page, bolum, 'anchor'), 'ilk-basi', 'Klavye: seçimin başı korunmalı.');
  assert.equal(await duzenleyici.getAttribute('aria-keyshortcuts'), 'Alt+F10', 'Düzenleyici araç çubuğu kısayolunu bildirmeli.');
  await page.keyboard.press('Alt+F10');
  for (let adim = 0; !(await page.evaluate(() => document.activeElement?.matches('.ers-tool-ai'))); adim += 1) {
    assert.ok(await page.evaluate(() => Boolean(document.activeElement?.closest('.ers-toolbar'))), 'Klavye: odak araç çubuğunda kalmalı.');
    assert.ok(adim < 30, 'Klavye: Tab ile "Bilgin ile düzenle" düğmesine ulaşılmalı.');
    await page.keyboard.press('Tab');
  }
}

/**
 * İki komşu paragrafı seçer. Klavyede gerçek tuşlarla seçer ve araç çubuğuna gider; dokunmatikte imleç gerçek dokunuşla
 * ilk paragrafa konur. Sürükleme tutamaçlarıyla aralık seçimi otomatik tarayıcıda taklit edilemediğinden dokunmatik ve
 * fare varyantlarında aralık DOM seçimiyle genişletilir (ProseMirror seçimi okur).
 */
async function e4bParagraflariSec(page, bolum, giris) {
  const paragraflar = page.locator(`#ers-editor-${bolum} > p`);
  await paragraflar.first().scrollIntoViewIfNeeded();
  if (giris.klavye) {
    await e4bKlavyeIleSec(page, bolum);
    return;
  }
  if (giris.dokunmatik) await paragraflar.first().tap();
  else await paragraflar.first().click();
  await paragraflar.first().evaluate((p) => {
    const ilk = p;
    const ikinci = [...p.parentElement.children].slice([...p.parentElement.children].indexOf(p) + 1).find((el) => el.tagName === 'P');
    const secim = window.getSelection();
    if (!ikinci) throw new Error('İkinci paragraf yok.');
    const son = ikinci.lastChild ?? ikinci;
    secim.setBaseAndExtent(ilk.firstChild ?? ilk, 0, son, son.nodeType === Node.TEXT_NODE ? son.length : son.childNodes.length);
    document.dispatchEvent(new Event('selectionchange'));
  });
  await page.waitForTimeout(80);
}

/** Dönüşüm: seçili paragraflar madde listesine; öneri karşılaştırılır, seçeneklere dönülür ve uygulanır. */
async function e4bMaddeleDonusumu(page, bolum, giris, agGecidi, { goruntu, hata = false, iptal = false }) {
  const ac = async () => {
    await e4bParagraflariSec(page, bolum, giris);
    const dugme = page.locator('.ers-tool-ai');
    if (giris.klavye) await dugme.press('Enter');
    else await e4bTikla(dugme, giris);
    const pencere = e4bDuzenle(page);
    await pencere.waitFor();
    return pencere;
  };
  const onceMetin = await page.locator(`#ers-editor-${bolum}`).innerText();
  const paragraflar = page.locator(`#ers-editor-${bolum} > p`);
  const korunan = (await paragraflar.allTextContents()).slice(2);
  let pencere = await ac();
  assert.equal(await pencere.getByRole('radio', { name: 'Seçili 2 paragraf' }).isChecked(), true, 'İki paragraf seçimi blok kapsamı olmalı.');
  assert.equal(await pencere.getByRole('radio', { name: 'Madde işaretli listeye dönüştür' }).isChecked(), true);
  assert.equal(await pencere.getByRole('radio', { name: 'Daha açık ifade et' }).isDisabled(), true, 'Blok kapsamında ifade eylemleri seçilemez.');
  assert.deepEqual(await pencere.locator('input[name="ers-refine-action"]:not([disabled])').evaluateAll((girdiler) => girdiler.map((girdi) => girdi.nextElementSibling?.textContent)),
    ['Madde işaretli listeye dönüştür', 'Düzyazıya dönüştür', 'Kanıtlara dayanarak detaylandır'], 'Blok kapsamında yalnızca blok dönüşümleri etkin olmalı.');
  for (const grup of ['Biçimi dönüştür', 'İfadeyi iyileştir', 'Vurguyu değiştir', 'İçeriği zenginleştir', 'Serbest istek']) await pencere.getByRole('group', { name: grup }).waitFor();
  await e4bPencereSigiyor(page, pencere, 'Bilgin ile düzenle');
  if (giris.klavye) {
    await pencere.locator('.ers-refine-blocks').focus();
    await page.keyboard.press('Tab');
    assert.ok(await pencere.locator('input[name="ers-refine-action"]:checked').evaluate((el) => document.activeElement === el),
      'Önizlemeden Tab ile etkin eyleme geçilmeli.');
  }
  await goruntu('04-donusum-secenekleri');
  const cagri = agGecidi.calls.length;
  if (iptal) {
    const tamamlandi = Promise.withResolvers();
    let ilk;
    const izle = (request) => {
      if (!ilk && request.url().endsWith('/refinements')) ilk = request;
    };
    const bitir = (request) => {
      if (request === ilk) tamamlandi.resolve(request.failure()?.errorText);
    };
    page.on('request', izle);
    page.on('requestfailed', bitir);
    try {
      try {
        await e4bTikla(pencere.getByRole('button', { name: 'Öneri iste' }), giris);
        await pencere.getByText('Bilgin öneri hazırlıyor…').waitFor();
        // İptal, sunucu ilk dönüşümü ağ geçidine ilettikten sonra yapılır (kayıt yarışı yok); yanıt pencere kapanana dek bekletilir.
        await e4bSureli(agGecidi.ilkDonusumBasladi, 20000, 'İlk dönüşüm ağ geçidine ulaşmadı.');
        await e4bTikla(pencere.getByRole('button', { name: 'İptal et' }), giris);
        await pencere.waitFor({ state: 'hidden' });
        assert.equal(await page.locator(`#ers-editor-${bolum}`).innerText(), onceMetin, 'İptal edilen öneri taslağı değiştirmez.');
        assert.match(await e4bSureli(tamamlandi.promise, 20000, 'Bekletilen istek iptal edilmedi.'), /ERR_ABORTED/u);
      } finally {
        agGecidi.ilkDonusumuBirak();
      }
    } finally {
      page.off('requestfailed', bitir);
      page.off('request', izle);
    }
    await e4bSureli(agGecidi.ilkDonusumYanitlandi, 20000, 'Bekletilen dönüşüm yanıtı bırakılmadı.');
    assert.equal(await page.locator(`#ers-editor-${bolum}`).innerText(), onceMetin, 'Geç gelen yanıt uygulanmaz.');
    assert.equal(await e4bDuzenle(page).count(), 0, 'Geç gelen yanıt düzenleme penceresini yeniden açmaz.');
    pencere = await ac();
  }
  await e4bTikla(pencere.getByRole('button', { name: 'Öneri iste' }), giris);
  if (hata) {
    await pencere.getByRole('alert').waitFor({ timeout: 20000 });
    assert.equal(agGecidi.calls.length, cagri + 1, 'Geçersiz yanıt kendiliğinden yeniden denenmez.');
    assert.equal(await page.locator(`#ers-editor-${bolum}`).innerText(), onceMetin, 'Başarısız öneri taslağı değiştirmez.');
    await goruntu('05-yz-hatasi');
    await e4bTikla(pencere.getByRole('button', { name: 'Öneri iste' }), giris);
  }
  await pencere.getByRole('heading', { name: 'Öneriyi karşılaştır' }).waitFor({ timeout: 20000 });
  await pencere.getByText(/Kabul ederseniz yalnızca seçili bloklar/u).waitFor();
  if (giris.klavye) {
    await pencere.locator('summary').focus();
    await page.keyboard.press('Tab');
    assert.ok(await pencere.getByRole('button', { name: 'Reddet' }).evaluate((el) => document.activeElement === el),
      'Karşılaştırmadan Tab ile alt düğmelere geçilmeli.');
  }
  if (iptal) {
    assert.doesNotMatch(await pencere.innerText(), /İptal edilen ilk öneri/u);
    assert.match(await pencere.innerText(), /Öne çıkan noktalar/u);
  }
  await goruntu('05-donusum-onerisi');
  const istek = agGecidi.donusumler.at(-1);
  assert.equal(istek.eylem, 'maddele');
  for (const ileti of istek.iletiler) {
    assert.equal(e4bKapsamDisiVar(ileti), false, 'Dönüşüm iletisi kapsam dışı içerik taşımaz.');
    assert.equal(ileti.startsWith('EK KAYNAK İLETİSİ'), false, 'Biçim dönüşümü ek kaynak iletisi almaz.');
  }
  await e4bTikla(pencere.getByRole('button', { name: 'Seçeneklere dön' }), giris);
  await pencere.getByRole('button', { name: 'Öneri iste' }).waitFor();
  assert.ok(await pencere.getByRole('button', { name: 'Öneri iste' }).evaluate((el) => el === document.activeElement), 'Seçeneklere dönüşte odak öneri isteme düğmesinde olmalı.');
  assert.equal(await page.locator(`#ers-editor-${bolum}`).innerText(), onceMetin, 'Seçeneklere dönüş taslağı değiştirmez.');
  const oncekiCagri = agGecidi.calls.length;
  await e4bTikla(pencere.getByRole('button', { name: 'Öneri iste' }), giris);
  await pencere.getByRole('heading', { name: 'Öneriyi karşılaştır' }).waitFor({ timeout: 20000 });
  assert.equal(agGecidi.calls.length, oncekiCagri + 1, 'Yönetici yeniden istediğinde tek çağrı yapılır.');
  const [girisBlogu, ...onerilen] = agGecidi.donusumler.at(-1).bloklar;
  const maddeler = onerilen.map(({ metin }) => metin);
  await e4bTikla(pencere.getByRole('button', { name: 'Öneriyi uygula' }), giris);
  await pencere.waitFor({ state: 'hidden' });
  const liste = page.locator(`#ers-editor-${bolum} > ul > li`);
  await liste.first().waitFor();
  assert.ok(await liste.count() >= 2, 'Seçili paragraflar madde listesine dönüşmeli.');
  assert.deepEqual((await paragraflar.allTextContents()).slice(1), korunan, 'Girişten sonra seçilmeyen paragraflar aynı sırada kalmalı.');
  assert.deepEqual(await liste.allTextContents(), maddeler, 'Önerilen maddelerin metni ve sırası korunmalı.');
  return { maddeler, korunan, girisMetni: girisBlogu.metin };
}

/** Bağlamsal panelde Bölüm sekmesini açar (dar görünümde çekmece önce açılır). */
async function e4bBolumSekmesi(page, giris) {
  if (await page.locator('.ers-panel-trigger').isVisible()) {
    if ((await page.locator('.ers-panel-trigger').getAttribute('aria-expanded')) !== 'true') await e4bTikla(page.locator('.ers-panel-trigger'), giris);
  }
  const sekme = page.getByRole('tab', { name: 'Bölüm', exact: true });
  await e4bTikla(sekme, giris);
  const panel = page.locator('#ers-ppanel-bolum');
  await panel.waitFor();
  return panel;
}

async function e4bPaneliKapat(page) {
  if (await page.locator('.ers-panel[role="dialog"]').count()) await page.getByRole('button', { name: 'Paneli kapat' }).click();
}

/**
 * 4I-E4B yönetici yolculuğu. Kaynaklı senaryolarda: (1) sentetik PDF ve Excel yükleme, (2) PDF önizlemesi ve sayfa
 * durumları, (3) sayfa aralığı ve sonucun onaydan önce açıklanması, (4) iki adımlı onay ve "Geri dön", (5) Excel
 * önizlemesi ve boş hücre, (6) hücre aralığı, (7) kapsamlı üretim ve kapsam dışının yazara sızmaması, (8) iki
 * paragrafın seçilmesi, (9) "Bilgin ile düzenle" seçenekleri, (10) öneri ve karşılaştırma, (11) seçeneklere dönüş,
 * (12) kabul ve madde listesi, (13) Bölüm sekmesi ve kaynak kapsamı, (14) salt okunur kaynak incelemesi, (15) yeniden
 * sentez önerisi ve yalnız izinli kaynaklar, (16) reddetme ya da kabul, (17) kayıt, (18) yeniden açma, (19) inceleme,
 * (20) onay, (21) Word indirme, (22) Word'de liste ve kapsam notu, (23) kapsam dışının Word'e sızmaması, (24) model
 * çağrısı sayısı. Çeşitler: geçersiz girdi, iptal, yapay zekâ hatası, bayat öneri, süresi dolan kaynak, kaynaksız
 * rapor, üretimden sonra kapsam değişikliği.
 */
export async function raporKaynakDonusumu(page, { url, cikti, senaryo }) {
  const ayar = senaryo.donusumAyari ?? {};
  const giris = { klavye: Boolean(ayar.klavye), dokunmatik: await page.evaluate(() => navigator.maxTouchPoints > 0) };
  const { componentGateway } = await import('../test/helpers/reportComponentScenario.mjs');
  const yardimci = await import('../test/helpers/executiveStudioHarness.mjs');
  const haftalik = ayar.haftalik ? await import('../test/helpers/weeklyTeamReportScenario.mjs') : null;
  const agGecidi = e4bAgGecidi({ yardimci, gecit: componentGateway({ ikiParagraf: !haftalik, haftalik }) }, { hata: Boolean(ayar.yzHatasi), bekletIlkDonusum: Boolean(ayar.iptal) });
  const studyoAyarlari = haftalik && { sicil: haftalik.WEEKLY_TEAM_LEADER, seed: haftalik.weeklyTeamReportSeed(), now: haftalik.WEEKLY_TEAM_NOW };
  const kaynakli = !ayar.kaynaksiz;
  const goruntu = async (ad) => { if (cikti) await page.screenshot({ path: `${cikti}/${senaryo.ad}-${ad}.png` }); };
  if (senaryo.forcedColors) await page.emulateMedia({ forcedColors: 'active' });
  await raporStudyosuTamAkis(page, url, async ({ advance, deps }) => {
    const studyo = await import('../src/server/ai/report/reportStudioService.js');
    const sunum = await sunumKarti(page);
    await sunum.waitFor();
    if (ayar.gorsel) await radyoSec(page, sunum.getByRole('radiogroup', { name: 'Görsel sunum' }), SUNUM_ETIKETLERI[ayar.gorsel], giris);
    if (ayar.kapak === 'acik') await radyoSec(page, sunum.getByRole('radiogroup', { name: 'Kurumsal kapak' }), 'Beyaz kapak', giris);
    if (ayar.ayrinti || haftalik) await radyoSec(page, (await ayarSekmesi(page, 'Rapor')).getByRole('radiogroup', { name: 'Ayrıntı düzeyi' }), AYRINTI_ETIKETLERI[ayar.ayrinti ?? 'kapsamli'], giris);
    if (ayar.ozelYapi) await kipSec(page, 'Özelleştirilmiş');
    const kart = await kaynakKarti(page);
    let e4bDosyalar = [];
    if (kaynakli) {
      e4bDosyalar = await e4bKaynakDosyalari();
      const yuklenecek = [];
      if (haftalik) {
        const { files, ekBilgi } = haftalik.weeklyTeamReportSources();
        await kart.getByRole('textbox', { name: /Ek bilgi/u }).fill(ekBilgi);
        const turu = { docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', pdf: 'application/pdf', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
        yuklenecek.push(...files.slice(0, 3).map((dosya) => ({ name: dosya.ad, buffer: dosya.icerik, mimeType: turu[dosya.ad.split('.').at(-1)] })));
      }
      yuklenecek.push(...e4bDosyalar);
      await kart.locator('input[type="file"]').setInputFiles(yuklenecek);
      const liste = kart.getByRole('list', { name: 'Yüklenen belgeler' });
      await liste.locator(':scope > li').nth(yuklenecek.length - 1).waitFor({ timeout: 30000 });
      await kart.locator('.ers-source-inspect:not([disabled])').nth(yuklenecek.length - 1).waitFor({ timeout: 30000 });
      await e4bPdfKapsami(page, kart, e4bDosyalar[0].name, giris, { goruntu, gecersiz: Boolean(ayar.gecersiz) });
      await e4bExcelKapsami(page, kart, e4bDosyalar[1].name, giris, { goruntu, gecersiz: Boolean(ayar.gecersiz) });
      assert.equal(await calismaAlaniTasmasi(page), 0, `${senaryo.ad}: kaynak kartı çalışma alanını yatay kaydırmamalı.`);
      await goruntu('03-kaynak-karti');
    }

    // (7) Kapsamlı üretim: yazar yalnızca seçilen kapsamı görür.
    let taslak;
    const basliklar = await olusturVeBekle(page, null, (deger) => { taslak = deger; });
    assert.equal(agGecidi.calls.length, 1, 'Üretim tek model çağrısıdır.');
    const yazarIletileri = agGecidi.calls[0].messages.map(({ content }) => content).join('\n');
    assert.equal(e4bKapsamDisiVar(yazarIletileri), false, 'Yazar kapsam dışı içeriği görmez.');
    if (kaynakli) {
      assert.match(yazarIletileri, /"secilen_kapsam":"Sayfa 1–3"/u);
      assert.match(yazarIletileri, /Kuzey hattı donanım teslimi/u);
      assert.match(yazarIletileri, /Teslim edilen paket/u, 'Seçilen aralığın içi yazara gider.');
    }
    if (haftalik) {
      const { evidenceOf } = await import('../test/helpers/reportComponentScenario.mjs');
      assert.equal(evidenceOf(agGecidi.calls[0].messages).kanitlar.filter(({ tur }) => tur === 'gorev').length, 50);
    }
    await page.locator('.ers-paper .ProseMirror').first().waitFor();
    assert.equal(await calismaAlaniTasmasi(page), 0, `${senaryo.ad}: çalışma alanı yatay kaymamalı.`);

    if (ayar.gecersizlesme) {
      // Üretimden sonra kapsam değişikliği taslağı mevcut yaşam döngüsüyle kapatır; sonuç onaydan önce açıklanır.
      await page.getByRole('button', { name: /^1\. Yapılandır/u }).click();
      await kart.waitFor();
      await e4bTikla(kart.getByRole('button', { name: new RegExp(`^${e4bDosyalar[0].name}, belge \\d+, incele ve kapsam seç$`, 'u') }), giris);
      const pencere = e4bIncele(page);
      await pencere.locator('.ers-inspector-page').first().waitFor();
      await e4bTikla(pencere.locator('.seg > label').filter({ hasText: 'Tüm belge' }), giris);
      await pencere.locator('.ers-inspector-consequence').filter({ hasText: 'Belgenin tamamı kullanılacak' }).waitFor();
      assert.match(await pencere.locator('.ers-inspector-consequence').textContent(), /rapor taslakları kullanılamaz olur/u);
      await e4bTikla(pencere.getByRole('button', { name: 'Kapsamı uygula…' }), giris);
      await e4bTikla(pencere.getByRole('button', { name: 'Evet, kapsamı değiştir' }), giris);
      await pencere.locator('.ers-inspector-status').filter({ hasText: /1 rapor taslağı geçersiz kılındı/u }).waitFor();
      assert.ok(await page.getByRole('button', { name: /^3\. Düzenle/u }).isDisabled(), 'Geçersizleşen taslak düzenlenemez.');
      assert.ok(await page.getByRole('button', { name: /^4\. İncele/u }).isDisabled(), 'Geçersizleşen taslak onaylanamaz.');
      await goruntu('06-gecersizlesme');
      await page.keyboard.press('Escape');
      await assert.rejects(studyo.readStudioDraft({ draftId: taslak.kimlik, deps }), (error) => error.code === 'STUDIO_DRAFT_INVALIDATED');
      assert.equal(agGecidi.calls.length, 1, 'Kapsam değişikliği model çağırmaz.');
      return;
    }

    // (8–12) Dönüşüm.
    const bolum = await e4bIkiParagrafliBolum(page);
    const hedefBaslik = taslak.bolumler.find((item) => item.kimlik === bolum).baslik;
    const bilesenler = (kayit) => kayit.belge.bolumler.flatMap((item) => (item.bilesenler ?? []).map(({ kimlik }) => kimlik));
    const { maddeler, korunan, girisMetni } = await e4bMaddeleDonusumu(page, bolum, giris, agGecidi, { goruntu, hata: Boolean(ayar.yzHatasi), iptal: Boolean(ayar.iptal) });
    await page.getByText('Kaydedildi', { exact: true }).first().waitFor({ timeout: 20000 });
    await goruntu('06-donusum-uygulandi');

    // (13–14) Bölüm sekmesi: başlık, amaç, kaynaklar ve kapsam tek yerde; inceleme salt okunurdur.
    const panel = await e4bBolumSekmesi(page, giris);
    await panel.locator('.ers-sp-head h4').waitFor();
    if (kaynakli) {
      await panel.getByText('Kapsam: Sayfa 1–3').waitFor();
      await panel.getByText('Kapsam: “Ölçümler” çalışma sayfası · A2:B4').waitFor();
    } else await panel.getByText('Bu rapor ek kaynak kullanmadan hazırlandı.').waitFor();
    await goruntu('07-bolum-sekmesi');
    if (ayar.ozelYapi && page.viewportSize().width === 1366) {
      // Panel dar pencerede çekmeceye dönüşür ve belgeyi örter; bileşenler bu yüzden panelin içinden seçilir.
      const genis = page.viewportSize();
      await page.setViewportSize({ width: 1200, height: genis.height });
      await page.locator('.ers-panel-trigger').waitFor();
      const darPanel = await e4bBolumSekmesi(page, giris);
      await e4bTikla(darPanel.getByRole('button', { name: 'Bileşenleri düzenle' }), giris);
      const cekmece = page.locator('.ers-panel[role="dialog"]');
      const secenekler = cekmece.getByRole('group', { name: 'Bölüm bileşenleri' }).getByRole('button');
      assert.ok(await secenekler.count() >= 2, 'Dar panelde bölümün bileşenleri seçilebilmeli.');
      await e4bTikla(secenekler.first(), giris);
      const kimlik = cekmece.locator('.ers-cp-facts code');
      const ilk = await kimlik.textContent();
      await e4bTikla(secenekler.nth(1), giris);
      assert.notEqual(await kimlik.textContent(), ilk);
      await goruntu('07-bilesen-secimi');
      await e4bPaneliKapat(page);
      await page.setViewportSize(genis);
      if (genis.width > 1200) await page.locator('.ers-panel-trigger').waitFor({ state: 'hidden' });
      await e4bBolumSekmesi(page, giris);
    }
    if (ayar.suresiDolmus) {
      advance(61 * 60 * 1000);
      await e4bTikla(panel.getByRole('button', { name: `${e4bDosyalar[0].name} kaynağını incele` }), giris);
      await page.getByText(/Rapora eklenen kaynaklar değişti, kaldırıldı ya da süreleri doldu/u).first().waitFor({ timeout: 15000 });
      assert.equal(await page.locator('.ers-workspace').count(), 0, 'Süresi dolan kaynakla düzenleyici açık kalmamalı.');
      await goruntu('08-suresi-dolmus');
      // Kaynak oturumu ve taslak aynı 60 dakikalık geçici süreye sahiptir; hangisi önce süpürülürse taslak kapanır.
      await assert.rejects(studyo.readStudioDraft({ draftId: taslak.kimlik, deps }), (error) => ['STUDIO_DRAFT_INVALIDATED', 'STUDIO_DRAFT_EXPIRED'].includes(error.code), 'Kaynağı süresi dolan taslak kapanmalı.');
      assert.equal(agGecidi.calls.length, 3, 'Süresi dolan kaynak model çağrısı başlatmaz.');
      return;
    }
    if (kaynakli) {
      await e4bTikla(panel.getByRole('button', { name: `${e4bDosyalar[0].name} kaynağını incele` }), giris);
      const pencere = e4bIncele(page);
      await pencere.getByText(/Kayıtlı kapsam gösteriliyor/u).first().waitFor();
      if (giris.klavye) {
        const eski = page.viewportSize();
        await page.setViewportSize({ width: 1600, height: 900 });
        await page.locator('.ers-panel[role="dialog"]').waitFor({ state: 'hidden' });
        await page.keyboard.press('Control+f');
        await page.setViewportSize(eski);
        await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
        assert.ok(await pencere.evaluate((el) => el.contains(document.activeElement) && !el.closest('[inert]')),
          'Genişlik değişimi ve Ctrl+F inceleme penceresinin odağını bozmamalı.');
      }
      assert.equal(await pencere.getByRole('button', { name: 'Kapsamı uygula…' }).count(), 0, 'Düzenle aşamasında kapsam değiştirilemez.');
      await page.keyboard.press('Escape');
      await pencere.waitFor({ state: 'hidden' });
    }

    // (15–16) Yeniden sentez: yalnızca izinli ve kapsamlı kaynaklarla; reddedilen öneri taslağı değiştirmez.
    const sentezBolumu = await page.evaluate(() => document.querySelector('#ers-ppanel-bolum .ers-sp-head h4')?.textContent);
    assert.ok(sentezBolumu);
    const onceSentez = await page.locator('.ers-paper').innerText();
    await e4bTikla(panel.getByRole('button', { name: 'Bölümü yeniden sentezle…' }), giris);
    const sentez = e4bDuzenle(page);
    await sentez.waitFor();
    assert.equal(await sentez.getByRole('radio', { name: 'Bölümü yeniden sentezle' }).isChecked(), true);
    await sentez.getByText(/bu bölüme izin verilen ek kaynaklarla baştan yazılır/u).waitFor();
    await e4bTikla(sentez.getByRole('button', { name: 'Öneri iste' }), giris);
    await sentez.getByRole('heading', { name: 'Öneriyi karşılaştır' }).waitFor({ timeout: 20000 });
    const sentezIstegi = agGecidi.donusumler.at(-1);
    assert.equal(sentezIstegi.eylem, 'yeniden_sentezle');
    const sentezIletileri = sentezIstegi.iletiler.join('\n');
    assert.equal(e4bKapsamDisiVar(sentezIletileri), false, 'Yeniden sentez kapsam dışını görmez.');
    if (kaynakli) {
      assert.ok(sentezIstegi.iletiler.some((ileti) => ileti.startsWith('EK KAYNAK İLETİSİ')), 'Yeniden sentez izinli ek kaynakları görür.');
      assert.match(sentezIletileri, /Teslim edilen paket/u, 'Yeniden sentez seçilen aralığın içini görür.');
    }
    await goruntu('08-sentez-onerisi');
    if (ayar.bayatOneri) {
      // Öneri beklerken taslak başka pencerede değişir: bayat öneri yeni düzenlemenin üzerine yazılamaz.
      const guncel = await studyo.readStudioDraft({ draftId: taslak.kimlik, deps });
      const belge = JSON.parse(JSON.stringify(guncel.belge));
      const hedef = belge.bolumler.find((item) => item.kimlik === bolum);
      hedef.bloklar.find((blok) => blok.tur === 'paragraf').parcalar = [{ metin: 'Başka pencerede yapılan yeni düzenleme.' }];
      await studyo.saveStudioDraft({ draftId: taslak.kimlik, deps, body: { surum: guncel.surum, belge } });
      await e4bTikla(sentez.getByRole('button', { name: 'Öneriyi uygula' }), giris);
      await page.getByText('Taslak başka bir pencerede değişti').waitFor({ timeout: 20000 });
      const sunucu = await studyo.readStudioDraft({ draftId: taslak.kimlik, deps });
      assert.equal(sunucu.belge.bolumler.find((item) => item.kimlik === bolum).bloklar.find((blok) => blok.tur === 'paragraf').parcalar[0].metin,
        'Başka pencerede yapılan yeni düzenleme.', 'Yeniden sentezlenen bölümdeki yeni düzenleme korunmalı.');
      assert.doesNotMatch(JSON.stringify(sunucu.belge), /yöneticinin seçtiği kaynak kapsamı ve yetkili Rota kayıtlarıyla yeniden düzenlendi/u, 'Bayat öneri kaydedilmemeli.');
      await goruntu('09-bayat-oneri');
      return;
    }
    // Kabul edilen yeniden sentez aynı bölümü baştan yazar: önceki dönüşümün madde listesi yerine sentez paragrafları gelir.
    const SENTEZ_CUMLESI = 'yetkili Rota kayıtlarıyla yeniden düzenlendi';
    let beklenenMaddeler = maddeler;
    if (ayar.sentezKabul) {
      await e4bTikla(sentez.getByRole('button', { name: 'Öneriyi uygula' }), giris);
      await sentez.waitFor({ state: 'hidden' });
      await page.locator(`#ers-editor-${bolum}`).getByText(SENTEZ_CUMLESI, { exact: false }).first().waitFor();
      assert.equal(await page.locator(`#ers-editor-${bolum} > ul > li`).count(), 0, 'Yeniden sentez bölümü baştan yazar.');
      beklenenMaddeler = [];
    } else {
      await e4bTikla(sentez.getByRole('button', { name: 'Reddet' }), giris);
      await sentez.waitFor({ state: 'hidden' });
      assert.equal(await page.locator('.ers-paper').innerText(), onceSentez, 'Reddedilen öneri taslağı değiştirmez.');
    }
    await e4bPaneliKapat(page);

    // (17–18) Kayıt ve yeniden açma.
    await page.getByText('Kaydedildi', { exact: true }).first().waitFor({ timeout: 20000 });
    await page.reload();
    await yoneticiRaporunuAc(page);
    await page.getByRole('button', { name: /^3\. Düzenle/u }).click();
    const editor = page.locator(`#ers-editor-${bolum}`);
    await editor.waitFor({ timeout: 20000 });
    if (beklenenMaddeler.length) await editor.locator(':scope > ul > li').first().waitFor({ timeout: 20000 });
    else await editor.getByText(SENTEZ_CUMLESI, { exact: false }).first().waitFor({ timeout: 20000 });
    assert.deepEqual(await editor.locator(':scope > ul > li').allTextContents(), beklenenMaddeler, 'Yeniden açılan Stüdyo kabul edilen öneriyi korumalı.');

    if (beklenenMaddeler.length) assert.deepEqual((await editor.locator(':scope > p').allTextContents()).slice(1), korunan, 'Seçilmeyen paragraflar kayıtta korunmalı.');
    const tekrar = await studyo.readStudioDraft({ draftId: taslak.kimlik, deps });
    assert.deepEqual(bilesenler(tekrar), bilesenler(taslak), 'Bileşen kimlikleri ve sırası korunmalı.');

    // (19–23) İnceleme, onay ve Word.
    for (let kalan = await page.locator('.ers-paper .ers-claim-issue.is-component.is-acik').count(); kalan > 0; kalan -= 1) {
      await page.locator('.ers-paper').getByRole('button', { name: /^Bileşensiz devam et — İşaret /u }).first().click();
      await page.waitForFunction((beklenen) => document.querySelectorAll('.ers-paper .ers-claim-issue.is-component.is-acik').length === beklenen, kalan - 1, { timeout: 15000 });
    }
    const guncelBasliklar = await page.locator('.ers-paper .ers-doc-heading').evaluateAll((ogeler) => ogeler.map((baslik) => {
      const kopya = baslik.cloneNode(true);
      kopya.querySelector('.ers-doc-num')?.remove();
      return kopya.textContent.trim();
    }));
    if (!ayar.ozelYapi) assert.deepEqual(guncelBasliklar, basliklar);
    const hedef = await inceleOnaylaIndir(page, cikti, senaryo.ad, guncelBasliklar, { kanitGorseli: ayar.gorsel !== 'duzyazi_agirlikli', kapak: ayar.kapak });
    const { readZipEntries } = await import('../test/helpers/docxPackage.mjs');
    const paket = readZipEntries(readFileSync(hedef));
    const xml = paket.get('word/document.xml').toString('utf8');
    // Madde dönüşümü: her beklenen madde kendi paragrafında ve madde stilinde olmalı. Numaralandırma doğrudan `w:numPr`
    // ile değil, `BilginListeMaddesi` stilinden devralınır; bu yüzden stil tanımındaki numaralandırma ayrıca denetlenir.
    const yardimci = await import('../test/helpers/docxXml.mjs');
    const { all, attr, child, parseDocxXml } = yardimci;
    const bilesenMaddeleri = tekrar.kompozisyon.bolumler.find((item) => item.kimlik === bolum).bloklar
      .filter((item) => item.tur === 'madde_listesi')
      .flatMap((item) => item.veri.ogeler.map((oge) => oge.metin));
    assert.equal(/Dayanak:|Kurum İçi|Yönetim kapsamındaki/u.test(xml), false, 'Belgeye dayanak ya da kapsam kalıbı yazılmaz.');
    e4bWordBolumunuDogrula(yardimci, xml, { hedefBaslik, girisMetni, beklenenMaddeler, maddeler, bilesenMaddeleri, sentez: SENTEZ_CUMLESI });
    if (beklenenMaddeler.length) {
      const stiller = parseDocxXml(paket.get('word/styles.xml').toString('utf8'), 'word/styles.xml');
      const maddeStili = all(stiller, 'w:style').find((stil) => attr(stil, 'w:styleId') === 'BilginListeMaddesi');
      assert.ok(child(child(maddeStili, 'w:pPr'), 'w:numPr'), 'Madde stili numaralandırmayı (madde işaretini) taşımalı.');
    }
    assert.equal(e4bKapsamDisiVar(xml), false, 'Word belgesi kapsam dışı içerik taşımaz.');
    assert.equal(xml.includes(E4B_KAPSAM_CUMLESI), kaynakli, 'Kapsam notu yalnızca kapsamlı kaynakta yazılır.');
    for (const iz of ['Seçeneklere dön', 'Öneriyi uygula', 'data-ers', 'Bilgin ile düzenle']) assert.equal(xml.includes(iz), false, `Word belgesi arayüz izi taşımamalı: ${iz}`);
    // (24) Model çağrıları: üretim, iki dönüşüm isteği (seçeneklere dönüşten sonra yönetici yeniden ister) ve yeniden
    // sentez; iptal ya da hata varyantında yöneticinin istediği bir ek çağrı. Olağan düzenleme model çağırmaz.
    assert.equal(agGecidi.calls.length, 4 + (ayar.yzHatasi ? 1 : 0) + (ayar.iptal ? 1 : 0), 'Olağan düzenleme model çağırmaz; gizli yeniden deneme yoktur.');
  }, { agGecidi, studyoAyarlari, kaynaklar: kaynakli });
}

export async function raporPanoEtkilesimi(page) {
  const { width } = page.viewportSize();
  const sec = (name) => page.getByRole('group', { name: 'Rapor sayfası' }).getByRole('button', { name }).click();
  const grafik = page.locator('[data-widget="curve"] .viz-scrub');
  await grafik.scrollIntoViewIfNeeded();
  const alan = await grafik.boundingBox();
  await page.touchscreen.tap(alan.x + alan.width / 3, alan.y + alan.height / 2);
  await page.locator('[data-widget="curve"] .viz-tip').waitFor();
  assert.notEqual(await grafik.getAttribute('aria-valuetext'), 'Gün seçilmedi');
  await grafik.press('Home');
  assert.equal(await grafik.getAttribute('aria-valuenow'), '0');
  await sec('Projeler');
  const tarih = page.locator('.report-bar [aria-checked="true"]');
  const donem = await tarih.allTextContents();
  assert.ok(donem.length);
  await page.getByRole('button', { name: 'Proje sütununu süz', exact: true }).click();
  const ara = page.getByLabel('Proje seçeneklerinde ara');
  await ara.fill('KUR-006');
  const kutu = page.locator('.col-filter-opt input');
  await kutu.waitFor();
  assert.equal(await kutu.count(), 1);
  await kutu.scrollIntoViewIfNeeded();
  assert.ok(await kutu.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === el;
  }), 'Yapışkan şerit seçim kutusunu örtmemeli.');
  await kutu.click();
  assert.ok(await kutu.isChecked());
  await page.locator('.col-filter-pop').getByRole('button', { name: 'Uygula' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.is-scorecard .table-name').length === 1);
  assert.match(await page.locator('.is-scorecard .table-name').innerText(), /Fırat/u);
  assert.deepEqual(await tarih.allTextContents(), donem);
  await sec('Risk');
  const kart = page.locator('[data-widget="overdue"]');
  await kart.locator('.widget-more').waitFor();
  await kart.scrollIntoViewIfNeeded();
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  const satir = await kart.locator('.widget-fill > *').count();
  assert.ok(satir > 0 && satir < 20, 'Kart yüksekliği satır sayısıyla sınırsız büyümemeli.');
  await kart.locator('[data-widget-enlarge]').click();
  const ileri = page.getByRole('button', { name: 'Sonraki görev sayfası' });
  const geri = page.getByRole('button', { name: 'Önceki görev sayfası' });
  await ileri.focus();
  const son = width === 390 ? 5 : 2;
  for (let i = 1; i < son; i++) await page.keyboard.press('Enter');
  assert.equal(await ileri.getAttribute('aria-disabled'), 'true');
  assert.ok(await ileri.evaluate((el) => document.activeElement === el));
  await geri.focus();
  for (let i = 1; i < son; i++) await page.keyboard.press('Enter');
  assert.equal(await geri.getAttribute('aria-disabled'), 'true');
  assert.ok(await geri.evaluate((el) => document.activeElement === el));
}
