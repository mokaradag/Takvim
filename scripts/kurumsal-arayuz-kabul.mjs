// Kurumsal arayüz görsel kabulü: gerçek üretim derlemesini Demo verisiyle açar,
// sayfaları, temaları, vurgu renklerini ve görünüm boyutlarını gezer; ekran
// görüntüsü ile kabuk yerleşim ölçümlerini depo DIŞINDAKİ bir dizine yazar.
//
// Ön koşul: npm run build. Tarayıcı: ortamdaki Playwright/Chromium kullanılır;
// yoksa npm install --no-save --package-lock=false playwright ile kurulur.
// Kullanım: node scripts/kurumsal-arayuz-kabul.mjs <çıktı-dizini> [küme]
// Kümeler: temel (varsayılan), vurgular, gorunumler, etkilesim, varyantlar, tumu.
// Logo denetimi için mevcut MERGEN_ROTA_COMPANY_LOGO_PATH değişkeni depo dışındaki
// sentetik bir SVG'ye yöneltilebilir; betik yeni bir logo kaynağı tanımlamaz.
// Gerçek veri tabanı, kimlik sağlayıcısı veya yapay zekâ çağrısı yapılmaz.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { waitForServerReady, stopServer } from './browser-check-server.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = fileURLToPath(new URL('..', import.meta.url));
const outDir = path.resolve(process.argv[2] || '');
assert.ok(process.argv[2], 'Çıktı dizini gerekir: node scripts/kurumsal-arayuz-kabul.mjs <dizin> [küme]');
assert.ok(!outDir.startsWith(path.resolve(root) + path.sep), 'Kanıtlar depo içine yazılmaz.');
const suite = process.argv[3] || 'temel';
const port = Number(process.env.MERGEN_ROTA_ARAYUZ_KABUL_PORT || 18019);
mkdirSync(outDir, { recursive: true });

/** Ayarlar sayfasındaki mevcut vurgu ön ayarlarıyla birebir aynıdır. */
const VURGU_RENKLERI = {
  mavi: '#3b82f6', mor: '#8b5cf6', gul: '#f43f5e', zumrut: '#10b981', kehribar: '#f59e0b', camgobegi: '#0ea5e9'
};

const SAYFALAR = [
  ['ozet', 'Özet'], ['veri', 'Görevler'], ['talepler', 'Talepler'], ['wbs', 'Proje Yapısı'], ['takvim', 'Takvim'],
  ['gantt', 'Gantt'], ['kanban', 'Kanban'], ['rapor', 'Raporlar'], ['kisi', 'Ekip'],
  ['yardim', 'Kullanım Rehberi'], ['ayarlar', 'Ayarlar'], ['sistem', 'Sistem Yönetimi']
];

const GORUNUMLER = {
  genis: [2560, 1440], masaustu: [1920, 1080], dizustu: [1536, 864], dizustu2: [1440, 900],
  kurumsal: [1366, 768], kisa: [1366, 600], kompakt: [1280, 720], kucuk: [1024, 768],
  tablet: [768, 1024], yatay: [844, 390], mobil: [390, 844], kucukmobil: [360, 640], akis: [320, 640]
};
/** Yalnızca varyant kümesinde kullanılan ek görünümler (görünüm matrisine girmez). */
const EK_GORUNUMLER = { yakinlastirma200: [683, 384] };

function senaryo(ad, ayar) {
  return {
    ad,
    gorunum: 'kurumsal',
    tema: 'dark',
    vurgu: 'mavi',
    kip: 'advanced',
    kenar: 'sabit',
    sayfalar: ['ozet'],
    ...ayar
  };
}

function kume(adi) {
  const liste = [];
  if (adi === 'temel' || adi === 'tumu') {
    for (const tema of ['dark', 'light']) {
      liste.push(senaryo(`sayfalar-${tema}`, { tema, gorunum: 'masaustu', sayfalar: SAYFALAR.map(([id]) => id) }));
      liste.push(senaryo(`daraltilmis-${tema}`, { tema, kenar: 'daraltilmis', sayfalar: ['ozet', 'veri'] }));
      liste.push(senaryo(`temel-kip-${tema}`, { tema, kip: 'simple', sayfalar: ['ozet', 'veri', 'takvim'] }));
    }
  }
  if (adi === 'vurgular' || adi === 'tumu') {
    for (const tema of ['dark', 'light']) {
      for (const vurgu of Object.keys(VURGU_RENKLERI)) {
        liste.push(senaryo(`vurgu-${tema}-${vurgu}`, { tema, vurgu, gorunum: 'dizustu', sayfalar: ['ozet', 'veri', 'ayarlar'] }));
      }
    }
  }
  if (adi === 'gorunumler' || adi === 'tumu') {
    for (const [gorunum] of Object.entries(GORUNUMLER)) {
      for (const kenar of ['sabit', 'daraltilmis']) {
        liste.push(senaryo(`gorunum-${gorunum}-${kenar}`, { gorunum, kenar, tema: kenar === 'sabit' ? 'light' : 'dark', sayfalar: ['ozet', 'veri'] }));
      }
    }
  }
  if (adi === 'etkilesim' || adi === 'tumu') {
    for (const tema of ['dark', 'light']) {
      liste.push(senaryo(`etkilesim-${tema}`, { tema, gorunum: 'dizustu', etkilesim: true, sayfalar: ['ozet'] }));
      liste.push(senaryo(`etkilesim-ray-${tema}`, { tema, gorunum: 'kurumsal', kenar: 'daraltilmis', etkilesim: true, sayfalar: ['ozet'] }));
      liste.push(senaryo(`etkilesim-mobil-${tema}`, { tema, gorunum: 'mobil', etkilesim: true, sayfalar: ['ozet'] }));
    }
  }
  if (adi === 'varyantlar' || adi === 'tumu') {
    liste.push(senaryo('varyant-amblemsiz', { tweaks: { showEmblem: false }, sayfalar: ['ozet', 'veri'] }));
    liste.push(senaryo('varyant-buyuk-yazi', { tema: 'light', tweaks: { fontScale: 1.25 }, sayfalar: ['ozet', 'veri'] }));
    liste.push(senaryo('varyant-sik-yogunluk', { tweaks: { density: 'compact' }, sayfalar: ['ozet', 'veri'] }));
    // %200 yakınlaştırma: 1366 genişliğindeki ekranın CSS görünümü yarıya iner.
    liste.push(senaryo('varyant-yakinlastirma-200', { gorunum: 'yakinlastirma200', tema: 'light', sayfalar: ['ozet', 'veri'] }));
    liste.push(senaryo('varyant-temel-ray', { kip: 'simple', kenar: 'daraltilmis', tema: 'light', sayfalar: ['ozet', 'takvim'] }));
  }
  return liste;
}

async function kabukOlcumu(page) {
  return page.evaluate(() => {
    const rect = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
    };
    const nav = document.querySelector('.sidebar .nav');
    const sidebar = document.querySelector('.sidebar');
    const icons = [...document.querySelectorAll('.sidebar .nav-item .nav-icon')].map((icon) => {
      const r = icon.getBoundingClientRect();
      return Math.round((r.left + r.width / 2) * 10) / 10;
    });
    const doc = document.scrollingElement;
    return {
      sidebar: rect(sidebar),
      nav: nav ? { scrollHeight: nav.scrollHeight, clientHeight: nav.clientHeight, taşma: nav.scrollHeight - nav.clientHeight } : null,
      sidebarTaşma: sidebar ? sidebar.scrollHeight - sidebar.clientHeight : null,
      simgeMerkezleri: icons,
      simgeSapması: icons.length ? Math.round((Math.max(...icons) - Math.min(...icons)) * 10) / 10 : null,
      yatayTaşma: doc.scrollWidth - doc.clientWidth,
      topbar: rect(document.querySelector('.topbar')),
      logo: rect(document.querySelector('.topbar-company-logo img')),
      dönenÖğe: [...document.querySelectorAll('*')].filter((el) => {
        const s = getComputedStyle(el);
        return s.animationName && s.animationName !== 'none' && s.animationIterationCount === 'infinite'
          && s.animationPlayState === 'running' && el.getClientRects().length > 0;
      }).map((el) => `${el.tagName.toLowerCase()}.${String(el.className?.baseVal ?? el.className).split(' ').join('.')}`)
    };
  });
}

async function hazirla(browser, s) {
  const [width, height] = GORUNUMLER[s.gorunum] || EK_GORUNUMLER[s.gorunum];
  const context = await browser.newContext({ viewport: { width, height }, timezoneId: 'Europe/Istanbul', locale: 'tr-TR', deviceScaleFactor: 1 });
  const tweaks = { appMode: s.kip, reduceMotion: true, theme: s.tema, accent: VURGU_RENKLERI[s.vurgu], ...(s.tweaks || {}) };
  await context.addInitScript(({ tweaks, kenar }) => {
    localStorage.setItem('mergen_rota_data_mode_v1', 'demo');
    localStorage.setItem('mergen_rota_mode_selected_v1', '1');
    localStorage.setItem('mp_seen_welcome_v2', '1');
    localStorage.setItem('mergen_rota_tweaks_v1', JSON.stringify(tweaks));
    localStorage.setItem('mergen_rota_sidebar_v1', JSON.stringify(kenar === 'sabit' ? { pinned: true, collapsed: false } : { pinned: false, collapsed: true }));
  }, { tweaks, kenar: s.kenar });
  const page = await context.newPage();
  const hatalar = [];
  page.on('pageerror', (error) => hatalar.push(error.message));
  await page.clock.install({ time: new Date('2026-11-05T09:00:00Z') });
  await page.goto(`http://127.0.0.1:${port}`);
  await page.waitForSelector('.app .topbar', { timeout: 60000 });
  await page.waitForTimeout(600);
  return { context, page, hatalar };
}

async function sayfayaGit(page, id) {
  const etiket = SAYFALAR.find(([key]) => key === id)?.[1];
  const dugme = page.locator(`.sidebar .nav-item[aria-label="${etiket}"]`);
  if (!(await dugme.count())) return false;
  // Tıklama DOM üzerinden verilir: daraltılmış rayda işaretçi üzerine gelince
  // genişleme geçişi tıklama konumunu kaydırmasın.
  await dugme.first().evaluate((element) => element.click());
  await imleciDinlendir(page);
  await page.waitForTimeout(700);
  return true;
}

// Açılır öğeyi yalnızca görünür ve etkinse tıklar; demo verisinde devre dışı
// kalan denetimler (örn. boş bildirim kutusu) kabul turunu durdurmaz.
async function guvenliTikla(locator) {
  const hedef = locator.first();
  if (!(await hedef.count())) return false;
  if (!(await hedef.isVisible()) || !(await hedef.isEnabled())) return false;
  if ((await hedef.getAttribute('aria-disabled')) === 'true') return false;
  await hedef.click({ timeout: 5000 });
  return true;
}

// İmleç grafik ipuçlarını tetiklemeyen nötr bir noktaya (üst çubuk başlığı) taşınır.
async function imleciDinlendir(page) {
  await page.mouse.move(page.viewportSize().width / 2, 20);
}

async function etkilesimler(page, s, kayit) {
  const cek = async (ad) => {
    await page.screenshot({ path: path.join(outDir, `${s.ad}-${ad}.png`) });
    kayit.push(ad);
  };
  // Dar ekranda menü düğmesiyle açılan kenar çubuğu (logo burada görünür).
  if (await guvenliTikla(page.locator('.sidebar-compact-menu'))) {
    await page.waitForTimeout(500);
    await cek('mobil-menu');
    await page.locator('.sidebar-compact-menu').first().click();
    await page.waitForTimeout(300);
    return;
  }
  // Kenar çubuğu üzerine gelindiğinde genişleme.
  await page.mouse.move(30, 300);
  await page.waitForTimeout(500);
  await cek('kenar-uzerinde');
  await imleciDinlendir(page);
  await page.waitForTimeout(400);
  // Çalışma alanı seçicisi açık.
  if (await guvenliTikla(page.locator('.sidebar-workspace-context button'))) {
    await page.waitForTimeout(400);
    await cek('calisma-alani-secici');
    await page.keyboard.press('Escape');
    await imleciDinlendir(page);
  }
  // Bildirim paneli (bildirim yoksa düğme devre dışıdır ve atlanır).
  if (await guvenliTikla(page.locator('.topbar .schedule-request-toggle'))) {
    await page.waitForTimeout(500);
    await cek('bildirim');
    await page.keyboard.press('Escape');
  } else {
    kayit.push('bildirim-devre-disi');
  }
  // Dışa aktarma menüsü.
  const disa = page.locator('.topbar .export-menu > summary');
  if (await guvenliTikla(disa)) {
    await page.waitForTimeout(300);
    await cek('disa-aktarma');
    await disa.first().click();
  }
  // Görevler: kurumsal açılır seçim, sütun süzgeci ve klavye odağı.
  if (await sayfayaGit(page, 'veri')) {
    await imleciDinlendir(page);
    if (await guvenliTikla(page.locator('.content .searchable-select-trigger'))) {
      await page.waitForTimeout(400);
      await cek('acilir-secim');
      await page.keyboard.press('Escape');
    }
    if (await guvenliTikla(page.locator('.tbl thead th .col-th-btn'))) {
      await page.waitForTimeout(400);
      await cek('sutun-suzgeci');
      await page.keyboard.press('Escape');
    }
    await page.locator('.content input').first().focus();
    await page.keyboard.press('Tab');
    await page.waitForTimeout(200);
    await cek('klavye-odagi');
  }
  // Komut paleti.
  await page.keyboard.press('Control+k');
  await page.waitForTimeout(400);
  await cek('komut-paleti');
  await page.keyboard.press('Escape');
}

const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', String(port)], {
  cwd: root,
  stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1' }
});
let browser;
const rapor = [];
try {
  await waitForServerReady(server, 60000);
  server.stdout.resume();
  server.stderr.resume();
  browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
  for (const s of kume(suite)) {
    const { context, page, hatalar } = await hazirla(browser, s);
    const kayit = { senaryo: s.ad, gorunum: GORUNUMLER[s.gorunum] || EK_GORUNUMLER[s.gorunum], tema: s.tema, vurgu: s.vurgu, kip: s.kip, kenar: s.kenar, sayfalar: {} };
    try {
      for (const id of s.sayfalar) {
        if (!(await sayfayaGit(page, id))) continue;
        await page.screenshot({ path: path.join(outDir, `${s.ad}-${id}.png`) });
        kayit.sayfalar[id] = await kabukOlcumu(page);
      }
      if (s.etkilesim) {
        kayit.etkilesimler = [];
        await etkilesimler(page, s, kayit.etkilesimler);
      }
    } catch (error) {
      kayit.hata = String(error?.message || error);
    }
    kayit.sayfaHatalari = hatalar;
    rapor.push(kayit);
    await context.close();
    process.stdout.write(`${s.ad} tamam\n`);
  }
} finally {
  writeFileSync(path.join(outDir, `olcumler-${suite}.json`), JSON.stringify(rapor, null, 2));
  await browser?.close();
  await stopServer(server);
}

// Başarısız senaryo rapora yazılır VE süreç sıfırdan farklı kodla biter; böylece
// bozuk bir kabul turu yeşil görünmez.
const basarisiz = rapor.filter((kayit) => kayit.hata || kayit.sayfaHatalari.length);
if (basarisiz.length) {
  process.stderr.write(`Başarısız senaryolar: ${basarisiz.map((kayit) => kayit.senaryo).join(', ')}\n`);
  process.exitCode = 1;
}
