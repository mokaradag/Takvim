// Kurumsal arayüz görsel kabulü: gerçek üretim derlemesini Demo verisiyle açar,
// sayfaları, temaları, vurgu renklerini ve görünüm boyutlarını gezer; ekran
// görüntüsü ile kabuk yerleşim ölçümlerini depo DIŞINDAKİ bir dizine yazar.
//
// Ön koşul: npm run build. Tarayıcı: ortamdaki Playwright/Chromium kullanılır;
// yoksa npm install --no-save --package-lock=false playwright çalıştırın.
// Ardından npx playwright install chromium ile tarayıcıyı kurun veya yerel
// çalıştırılabilir dosyayı PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ile belirtin.
// Kullanım: node scripts/kurumsal-arayuz-kabul.mjs <çıktı-dizini> [küme]
// Kümeler: temel (varsayılan), vurgular, gorunumler, etkilesim, varyantlar, tumu.
// Logo denetimi için mevcut MERGEN_ROTA_COMPANY_LOGO_PATH değişkeni depo dışındaki
// sentetik bir SVG'ye yöneltilebilir; betik yeni bir logo kaynağı tanımlamaz.
// Gerçek veri tabanı, kimlik sağlayıcısı veya yapay zekâ çağrısı yapılmaz.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { waitForServerReady, stopServer } from './browser-check-server.mjs';
import { ayarAnahtari, darGorevler, darMenu, darRapor, kisaTakvim, klavyeRayi, sentetikBildirim, sentetikLogo, tabloSecimi, ustCubuk } from './kurumsal-arayuz-davranislari.mjs';

const root = realpathSync(fileURLToPath(new URL('..', import.meta.url)));

export function disDizin(dizin) {
  assert.ok(dizin, 'Çıktı dizini gerekir: node scripts/kurumsal-arayuz-kabul.mjs <dizin> [küme]');
  const hedef = path.resolve(dizin);
  let ust = hedef;
  while (!existsSync(ust)) ust = path.dirname(ust);
  const gercek = path.resolve(realpathSync(ust), path.relative(ust, hedef));
  const goreli = path.relative(root, gercek);
  assert.ok(goreli === '..' || goreli.startsWith('..' + path.sep) || path.isAbsolute(goreli),
    'Kanıtlar depo içine yazılmaz.');
  return gercek;
}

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
const EK_GORUNUMLER = {
  yakinlastirma200: [683, 384], panel: [920, 768], kisaMenu: [568, 320],
  bolunmus: [1366, 270]
};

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

const KUMELER = {
  temel(liste) {
    for (const tema of ['dark', 'light']) {
      liste.push(senaryo(`sayfalar-${tema}`, { tema, gorunum: 'masaustu', sayfalar: SAYFALAR.map(([id]) => id) }));
      liste.push(senaryo(`daraltilmis-${tema}`, { tema, kenar: 'daraltilmis', sayfalar: ['ozet', 'veri'] }));
      liste.push(senaryo(`temel-kip-${tema}`, { tema, kip: 'simple', sayfalar: ['ozet', 'veri', 'takvim'] }));
    }
  },
  vurgular(liste) {
    for (const tema of ['dark', 'light']) {
      for (const vurgu of Object.keys(VURGU_RENKLERI)) {
        liste.push(senaryo(`vurgu-${tema}-${vurgu}`, { tema, vurgu, gorunum: 'dizustu', sayfalar: ['ozet', 'veri', 'ayarlar'], dogrula: ayarAnahtari }));
      }
    }
  },
  gorunumler(liste) {
    for (const [gorunum] of Object.entries(GORUNUMLER)) {
      for (const kenar of ['sabit', 'daraltilmis']) {
        liste.push(senaryo(`gorunum-${gorunum}-${kenar}`, { gorunum, kenar, tema: kenar === 'sabit' ? 'light' : 'dark', sayfalar: ['ozet', 'veri'] }));
      }
    }
  },
  etkilesim(liste) {
    for (const tema of ['dark', 'light']) {
      liste.push(senaryo(`etkilesim-${tema}`, { tema, gorunum: 'dizustu', etkilesim: true, sayfalar: ['ozet'] }));
      liste.push(senaryo(`etkilesim-ray-${tema}`, { tema, gorunum: 'kurumsal', kenar: 'daraltilmis', etkilesim: true, sayfalar: ['ozet'] }));
      liste.push(senaryo(`etkilesim-mobil-${tema}`, { tema, gorunum: 'mobil', etkilesim: true, sayfalar: ['ozet'] }));
    }
  },
  varyantlar(liste) {
    liste.push(senaryo('varyant-amblemsiz', { tweaks: { showEmblem: false }, sayfalar: ['ozet', 'veri'] }));
    liste.push(senaryo('varyant-buyuk-yazi', { tema: 'light', tweaks: { fontScale: 1.25 }, sayfalar: ['ozet', 'veri'] }));
    liste.push(senaryo('varyant-sik-yogunluk', { tweaks: { density: 'compact' }, sayfalar: ['ozet', 'veri'] }));
    // %200 yakınlaştırma: 1366 genişliğindeki ekranın CSS görünümü yarıya iner.
    liste.push(senaryo('varyant-yakinlastirma-200', { gorunum: 'yakinlastirma200', tema: 'light', sayfalar: ['ozet', 'veri'] }));
    liste.push(senaryo('varyant-temel-ray', { kip: 'simple', kenar: 'daraltilmis', tema: 'light', sayfalar: ['ozet', 'takvim'] }));
    for (const [gorunum, tema] of [['panel', 'light'], ['tablet', 'dark'], ['kucuk', 'dark'], ['yatay', 'light']]) {
      liste.push(senaryo(`bildirim-${gorunum}`, { gorunum, tema, vurgu: 'mor', bildirim: true, tweaks: { highContrast: true }, dogrula: ustCubuk }));
    }
    liste.push(senaryo('kisa-dokunmatik-menu', { gorunum: 'kisaMenu', dogrula: darMenu }));
    liste.push(senaryo('dar-gorev-denetimleri', { gorunum: 'kucukmobil', tweaks: { fontScale: 1.4 }, sayfalar: ['veri'], dogrula: darGorevler }));
    liste.push(senaryo('kisa-takvim', { gorunum: 'bolunmus', vurgu: 'camgobegi', tweaks: { fontScale: 1.4 }, sayfalar: ['takvim'], dogrula: kisaTakvim }));
    liste.push(senaryo('dar-rapor', { gorunum: 'mobil', sayfalar: ['rapor'], dogrula: darRapor }));
    liste.push(senaryo('ray-klavye-odagi', { gorunum: 'kisa', kenar: 'daraltilmis', dogrula: klavyeRayi }));
    liste.push(senaryo('tablo-secimi', { tema: 'light', sayfalar: ['veri'], dogrula: tabloSecimi }));
  }
};

export function kume(adi) {
  assert.ok(adi === 'tumu' || Object.hasOwn(KUMELER, adi),
    `Bilinmeyen kabul kümesi: ${adi}. Beklenen: ${Object.keys(KUMELER).join(', ')}, tumu.`);
  const liste = [];
  const ureticiler = adi === 'tumu' ? Object.values(KUMELER) : [KUMELER[adi]];
  for (const uret of ureticiler) uret(liste);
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

async function hazirla(context, s, url, hatalar) {
  const tweaks = { appMode: s.kip, reduceMotion: true, theme: s.tema, accent: VURGU_RENKLERI[s.vurgu], ...(s.tweaks || {}) };
  if (s.bildirim) await sentetikBildirim(context);
  if (s.bildirim || s.dogrula === darMenu) await sentetikLogo(context);
  await context.addInitScript(({ tweaks, kenar, bildirim }) => {
    localStorage.setItem('mergen_rota_data_mode_v1', bildirim ? 'actual' : 'demo');
    localStorage.setItem('mergen_rota_mode_selected_v1', '1');
    localStorage.setItem('mp_seen_welcome_v2', '1');
    localStorage.setItem('mergen_rota_tweaks_v1', JSON.stringify(tweaks));
    localStorage.setItem('mergen_rota_sidebar_v1', JSON.stringify(kenar === 'sabit' ? { pinned: true, collapsed: false } : { pinned: false, collapsed: true }));
  }, { tweaks, kenar: s.kenar, bildirim: Boolean(s.bildirim) });
  const page = await context.newPage();
  page.on('pageerror', (error) => hatalar.push(error.message));
  await page.clock.install({ time: new Date('2026-11-05T09:00:00Z') });
  await page.goto(url);
  await page.locator('.app .topbar').waitFor();
  await page.locator('.content').waitFor();
  return page;
}

async function sayfayaGit(page, id) {
  const etiket = SAYFALAR.find(([key]) => key === id)?.[1];
  const dugme = page.locator('.sidebar .nav').getByRole('button', { name: etiket, exact: true });
  try {
    await dugme.waitFor({ state: 'attached' });
    // Ray üzerine gelince genişlediğinden burada gezinme hedefi doğrudan etkinleştirilir.
    await dugme.evaluate((element) => element.click());
    await page.locator(`.app[data-view="${id}"] .content-${id}`).waitFor();
    assert.equal(await dugme.getAttribute('aria-current'), 'page');
  } catch (error) {
    throw new Error(`Gezinme hedefi doğrulanamadı: ${etiket}.`, { cause: error });
  }
  await imleciDinlendir(page);
}

async function imleciDinlendir(page) {
  await page.mouse.move(page.viewportSize().width / 2, 20);
}

async function etkilesimler(page, s, kayit, outDir) {
  const cek = async (ad, hedef) => {
    await hedef?.waitFor();
    await page.screenshot({ path: path.join(outDir, `${s.ad}-${ad}.png`) });
    kayit.push(ad);
  };
  const menu = page.locator('.sidebar-compact-menu');
  const mobil = await menu.isVisible();
  if (mobil) {
    await menu.tap();
    await cek('mobil-menu', page.locator('.sidebar-is-expanded .sidebar'));
  } else if (s.kenar === 'daraltilmis') {
    await page.locator('.sidebar').hover();
    await cek('kenar-uzerinde', page.locator('.sidebar .nav-label').first());
  }
  const secici = page.locator('.sidebar-workspace-context .searchable-select-trigger');
  await secici.click();
  const secenekler = page.locator('.searchable-select-panel');
  await cek('calisma-alani-secici', secenekler.getByRole('option').first());
  await page.keyboard.press('Escape');
  await secenekler.waitFor({ state: 'hidden' });
  if (mobil) await menu.tap();
  else await imleciDinlendir(page);

  const zil = page.locator('.topbar .schedule-request-toggle');
  await zil.waitFor();
  if (await zil.getAttribute('aria-disabled') === 'true') {
    kayit.push('bildirim-bos');
  } else {
    await zil.click();
    await cek('bildirim', page.locator('.schedule-request-popover .schedule-request-card').first());
    await page.keyboard.press('Escape');
  }
  const disa = page.locator('.topbar .export-menu > summary');
  await disa.click();
  await cek('disa-aktarma', page.locator('.topbar .export-menu-pop'));
  await disa.click();
  await sayfayaGit(page, 'veri');
  const kurumsalFiltre = page.locator('.content .task-org-overflow > summary');
  if (await kurumsalFiltre.isVisible()) await kurumsalFiltre.click();
  await page.locator('.content .searchable-select-trigger:visible:enabled').first().click();
  await cek('acilir-secim', secenekler.getByRole('option').first());
  await page.keyboard.press('Escape');
  await secenekler.waitFor({ state: 'hidden' });
  if (await kurumsalFiltre.isVisible()) await kurumsalFiltre.click();

  await page.locator('.tbl thead th .col-th-btn').first().click();
  const suzgec = page.locator('.col-filter-pop');
  await cek('sutun-suzgeci', suzgec);
  await page.keyboard.press('Escape');
  await suzgec.waitFor({ state: 'hidden' });
  await page.keyboard.press('Tab');
  await cek('klavye-odagi', page.locator('.app :focus-visible').first());

  await page.keyboard.press('Control+k');
  await cek('komut-paleti', page.locator('.cmd-panel'));
  await page.keyboard.press('Escape');
}

async function calistir(outDir, suite, senaryolar) {
  const rapor = [];
  let server;
  let browser;
  try {
    assert.ok(existsSync(path.join(root, '.next', 'BUILD_ID')), 'Üretim derlemesi bulunamadı. Önce npm run build çalıştırın.');
    const port = Number(process.env.MERGEN_ROTA_ARAYUZ_KABUL_PORT || 0);
    assert.ok(Number.isInteger(port) && port >= 0 && port <= 65535, 'Kabul sunucusu için geçerli bir port belirtin.');
    const { chromium } = createRequire(import.meta.url)('playwright');
    server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', String(port)], {
      cwd: root,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1' }
    });
    const cikti = await waitForServerReady(server, 60000);
    server.stdout.resume();
    server.stderr.resume();
    const url = cikti.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    assert.ok(url, 'Kabul sunucusunun yerel adresi bulunamadı.');
    browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
    for (const s of senaryolar) {
      const gorunum = GORUNUMLER[s.gorunum] || EK_GORUNUMLER[s.gorunum];
      const [width, height] = gorunum;
      const kayit = { senaryo: s.ad, gorunum, tema: s.tema, vurgu: s.vurgu, kip: s.kip, kenar: s.kenar, sayfalar: {}, sayfaHatalari: [] };
      rapor.push(kayit);
      let context;
      try {
        context = await browser.newContext({
          viewport: { width, height }, timezoneId: 'Europe/Istanbul', locale: 'tr-TR',
          hasTouch: width <= 640, deviceScaleFactor: 1
        });
        context.setDefaultTimeout(8000);
        const page = await hazirla(context, s, url, kayit.sayfaHatalari);
        for (const id of s.sayfalar) {
          await sayfayaGit(page, id);
          await page.screenshot({ path: path.join(outDir, `${s.ad}-${id}.png`) });
          kayit.sayfalar[id] = await kabukOlcumu(page);
        }
        if (s.dogrula) await s.dogrula(page);
        if (s.etkilesim) {
          kayit.etkilesimler = [];
          await etkilesimler(page, s, kayit.etkilesimler, outDir);
        }
      } catch (error) {
        kayit.hata = [error.message, error.cause?.message].filter(Boolean).join('\n');
      } finally {
        await context?.close();
      }
      process.stdout.write(`${s.ad} ${kayit.hata || kayit.sayfaHatalari.length ? 'başarısız' : 'tamam'}\n`);
    }
  } catch (error) {
    rapor.push({ senaryo: 'kabul-kurulumu', hata: error.message, sayfaHatalari: [] });
  } finally {
    try {
      await browser?.close();
    } finally {
      try {
        if (server) await stopServer(server);
      } finally {
        writeFileSync(path.join(outDir, `olcumler-${suite}.json`), JSON.stringify(rapor, null, 2));
      }
    }
  }
  const basarisiz = rapor.filter((kayit) => kayit.hata || kayit.sayfaHatalari.length);
  if (basarisiz.length) {
    process.stderr.write(`Başarısız senaryolar: ${basarisiz.map((kayit) => kayit.senaryo).join(', ')}\n`);
    process.exitCode = 1;
  }
}

if (import.meta.main) {
  const suite = process.argv[3] ?? 'temel';
  const senaryolar = kume(suite);
  const outDir = disDizin(process.argv[2]);
  mkdirSync(outDir, { recursive: true });
  await calistir(outDir, suite, senaryolar);
}
