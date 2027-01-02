// Kurumsal arayüz görsel kabulü: gerçek üretim derlemesini Demo verisiyle açar,
// sayfaları, temaları, vurgu renklerini ve görünüm boyutlarını gezer; ekran
// görüntüsü ile kabuk yerleşim ölçümlerini depo DIŞINDAKİ bir dizine yazar.
//
// Ön koşul: npm run build. Tarayıcı: Playwright 1.56.1 ve uyumlu Chromium.
// Kurulum: npm install --no-save --package-lock=false playwright@1.56.1
// Ardından npx playwright install chromium ile tarayıcıyı kurun veya yerel
// çalıştırılabilir dosyayı PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ile belirtin.
// Kullanım: node scripts/kurumsal-arayuz-kabul.mjs <çıktı-dizini> [küme] [senaryo-süzgeci]
// Kümeler: temel (varsayılan), vurgular, gorunumler, yakinlastirma, etkilesim, varyantlar, davranislar, planlama, raporlama, bilgin, yapi, sunum, bilesen, kompozisyon, kaynakDonusum, gorsellestirme, kaydirma, tablo, kabuk, tumu.
// Her tur kendi kanıt dizinini kullanır. Logo ve oturum verileri sentetiktir.
// Gerçek veri tabanı, kimlik sağlayıcısı veya yapay zekâ çağrısı yapılmaz.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { startAcceptanceDenyProxy, startPrefixRelay, waitForServerReady, stopServer } from './browser-check-server.mjs';
import {
  ayarAnahtari, darBildirimHatasi, darDisaAktarmaHatasi, darRaporStudyosuAramasi, darRaporStudyosuIncelemesi, darRaporStudyosuYapilandirmasi, darTakvimOdakVeKonum, darGorevler, darKanbanBasligi, darMenu, darRapor, gezinmeIsaretciDenetimi, gorevOlusturmaAyrintiTercihi, kisaBilgin, kisaBildirimler, kisaDagilimAgaci, kisaDisaAktarma,
  kisaEkip, kisaGantt, kisaGorevTablosu, kisaHareketler, kisaKanban, kisaProjeSecimi, kisaRaporFiltresi, kisaTakvim, kisaTarihSecici,
  klavyeRayi, mobilMenuTekrar, raporStudyosuEkKaynaklari, raporStudyosuGecisleri, raporYapisiAkilliOneri, raporYapisiBolumKaldirma, raporYapisiBuyukYazi, raporYapisiEskimisYerlesim,
  raporYapisiGecersizBaslik, raporYapisiGeriyeUyum, raporYapisiIsaretliIddia, raporYapisiKaynakOturumunaDonus, raporYapisiIstegeBagliKapatma, raporYapisiKaynakAtama, raporYapisiKipDonusu, raporYapisiKlavye, raporYapisiOzelBolumler,
  raporBilesenleri, raporGorsellestirme, raporKaynakDonusumu, raporKompozisyonDuzenleme, raporSunumPlani, raporYapisiOncekiTaslak, raporYapisiPortfoy, raporYapisiSecenekYenileme, raporYapisiSinir, raporYapisiYakinlastirma, ozelVurguBildirimKarsitligi, onbellektekiLogo, pusulaAcilisiniKaydet, pusulaBirKezSalinir, raporGrafikOdagi, raporPanoEtkilesimi, saklananVurguSecimi, sayfayiAc, seciciYenidenBoyutlanir, sentetikLogo, sentetikOturum, uretimAkisiKoprusu,
  tabloSecimi, tabloVeRehberKarsitligi, takvimKayarSecim, takvimTarihKlavyesi, takvimTarihPaneliIsaretci, tekerlekYapisikAlan, ayarlarDarTasmaz, yatayTasmaOlcumu, ustCubuk, sonGuncellemeBilgisi, ustCubukDenetimleri, yakinPenceredeBaslik, yonetimOdakHalkasi, zorunluRenkSecimIsaretleri
} from './kurumsal-arayuz-davranislari.mjs';
import { ayarlarSutunu, kaydirmaSahipleri } from './kaydirma-denetimi.mjs';
import { planlamaKarsitligi } from './planlama-kontrast-denetimi.mjs';
import { cozumlemeKarsitligi, hareketKarsitligi, studyoDuzenleriKarsitligi, studyoKarsitligi, yeniGorevKarsitligi } from './raporlama-kontrast-denetimi.mjs';
import { kabukKarsitligi, rehberYerlesimi, studyoTuru, tamEkranDavranisi, turDavranisi } from './kabuk-kabulu.mjs';
import { oteTablolardaTasima, sutunDokunmatik, sutunKenardaKaydirir, sutunTasima, tabloKarsitligi } from './tablo-kabulu.mjs';
import { bilginDavranisi, bilginGorunumleri, bilginKanbanGecisi, bilginPlanGecisi, bilginKarsitligi, bilginOdagiOrtmez, bilginSesleYazma, bilginUzunKonusma, bilginYerlesimi } from './bilgin-kabulu.mjs';

const root = realpathSync(fileURLToPath(new URL('..', import.meta.url)));

export function disDizin(dizin, { yol = path, varMi = existsSync, gercekYol = realpathSync, depoKoku = root } = {}) {
  assert.ok(dizin, 'Çıktı dizini gerekir: node scripts/kurumsal-arayuz-kabul.mjs <dizin> [küme]');
  const hedef = yol.resolve(dizin);
  let ust = hedef;
  while (!varMi(ust)) {
    const onceki = ust;
    ust = yol.dirname(ust);
    assert.notEqual(ust, onceki, 'Çıktı dizininin köküne erişilemiyor.');
  }
  const gercek = yol.resolve(gercekYol(ust), yol.relative(ust, hedef));
  const goreli = yol.relative(depoKoku, gercek);
  assert.ok(goreli === '..' || goreli.startsWith('..' + yol.sep) || yol.isAbsolute(goreli),
    'Kanıtlar depo içine yazılmaz.');
  return gercek;
}

/** Ayarlar sayfasındaki yedi vurgu ailesiyle birebir aynıdır (bkz. lib/tweaksBootstrap.js · ACCENT_FAMILIES). */
const VURGU_RENKLERI = {
  kurumsal: '#003087', turuncu: '#ff5620', mavi: '#3b82f6', petrol: '#077780', kehribar: '#f59e0b', mor: '#8b5cf6', gul: '#f43f5e'
};

const SAYFALAR = [
  ['ozet', 'Ana sayfa'], ['veri', 'Liste'], ['gantt', 'Gantt'], ['kanban', 'Kanban'], ['takvim', 'Takvim'], ['yapi', 'Yapı'],
  ['talepler', 'Talepler'], ['rapor', 'Raporlar'], ['kisi', 'Ekip'], ['wbs', 'Projeler'],
  ['yardim', 'Kullanım Rehberi'], ['ayarlar', 'Ayarlar'], ['sistem', 'Sistem Yönetimi']
];

const GORUNUMLER = {
  genis: [2560, 1440], masaustu: [1920, 1080], dizustu: [1536, 864], dizustu2: [1440, 900],
  kurumsal: [1366, 768], kisa: [1366, 600], kompakt: [1280, 720], kucuk: [1024, 768],
  tablet: [768, 1024], yatay: [844, 390], mobil: [390, 844], kucukmobil: [360, 640], akis: [320, 640]
};
/**
 * Tarayıcı yakınlaştırması: 1920×1080 ekranda %125, %150 ve %200 yakınlaştırmanın
 * karşılığı olan CSS görünümü ve piksel yoğunluğu.
 */
const YAKINLASTIRMALAR = { y125: [[1536, 864], 1.25], y150: [[1280, 720], 1.5], y200: [[960, 540], 2] };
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
    vurgu: 'turuncu',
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
      liste.push(senaryo(`plan-ayrintisiz-${tema}`, { tema, tweaks: { planDetails: false, homeFocus: 'mine', hiddenTaskColumns: 'plannedStart,plannedFinish,progress' }, sayfalar: ['ozet', 'veri', 'takvim'] }));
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
  // Bütün sayfalar: tarayıcı yakınlaştırmaları, uç çözünürlükler ve büyük yazı ölçeği.
  yakinlastirma(liste) {
    const sayfalar = SAYFALAR.map(([id]) => id);
    for (const [ad, [gorunum, deviceScaleFactor]] of Object.entries(YAKINLASTIRMALAR)) {
      for (const tema of ['light', 'dark']) liste.push(senaryo(`yakinlastirma-${ad}-${tema}`, { tema, gorunum, deviceScaleFactor, sayfalar }));
    }
    for (const gorunum of ['genis', 'kurumsal', 'kucuk', 'tablet', 'mobil', 'akis']) {
      liste.push(senaryo(`cozunurluk-${gorunum}`, { gorunum, tema: ['kucuk', 'mobil'].includes(gorunum) ? 'dark' : 'light', sayfalar }));
    }
    liste.push(senaryo('yazi-olcegi-140', { gorunum: 'dizustu2', tweaks: { fontScale: 1.4 }, sayfalar }));
  },
  etkilesim(liste) {
    for (const tema of ['dark', 'light']) {
      liste.push(senaryo(`etkilesim-${tema}`, { tema, gorunum: 'dizustu', etkilesim: true, sayfalar: ['ozet'] }));
      liste.push(senaryo(`etkilesim-ray-${tema}`, { tema, gorunum: 'kurumsal', kenar: 'gecici', etkilesim: true, sayfalar: ['ozet'] }));
      liste.push(senaryo(`etkilesim-mobil-${tema}`, { tema, gorunum: 'mobil', etkilesim: true, sayfalar: ['ozet'] }));
    }
  },
  varyantlar(liste) {
    liste.push(senaryo('varyant-amblemsiz', { tweaks: { showEmblem: false }, sayfalar: ['ozet', 'veri'] }));
    liste.push(senaryo('varyant-buyuk-yazi', { tema: 'light', tweaks: { fontScale: 1.25 }, sayfalar: ['ozet', 'veri'] }));
    liste.push(senaryo('varyant-sik-yogunluk', { tweaks: { density: 'compact' }, sayfalar: ['ozet', 'veri'] }));
    // 1366×768 ekranda %200 yakınlaştırmaya karşılık gelen CSS görünümü ve piksel yoğunluğu.
    liste.push(senaryo('varyant-yakinlastirma-200', { gorunum: 'yakinlastirma200', tema: 'light', deviceScaleFactor: 2, sayfalar: ['ozet', 'veri'] }));
    liste.push(senaryo('varyant-plan-ayrintisiz-ray', { tweaks: { planDetails: false }, kenar: 'daraltilmis', tema: 'light', sayfalar: ['ozet', 'takvim'] }));
    for (const [gorunum, tema] of [['panel', 'light'], ['tablet', 'dark'], ['kucuk', 'dark'], ['yatay', 'light']]) {
      liste.push(senaryo(`bildirim-${gorunum}`, { gorunum, tema, vurgu: 'mor', sentetik: true, logo: true, tweaks: { highContrast: true }, dogrula: ustCubuk }));
    }
    liste.push(senaryo('kisa-dokunmatik-menu', { gorunum: 'kisaMenu', logo: true, dogrula: darMenu }));
    liste.push(senaryo('dar-gorev-denetimleri', { gorunum: 'kucukmobil', tweaks: { fontScale: 1.4 }, sayfalar: ['veri'], dogrula: darGorevler }));
    liste.push(senaryo('kisa-takvim', { gorunum: 'bolunmus', vurgu: 'petrol', tweaks: { fontScale: 1.4 }, sayfalar: ['takvim'], dogrula: kisaTakvim }));
    liste.push(senaryo('dar-rapor', { gorunum: 'mobil', sayfalar: ['rapor'], dogrula: darRapor }));
    liste.push(senaryo('ray-klavye-odagi', { gorunum: 'kisa', kenar: 'gecici', dogrula: klavyeRayi }));
    liste.push(senaryo('tablo-secimi', { tema: 'light', sayfalar: ['veri'], dogrula: tabloSecimi }));
  },
  davranislar(liste) {
    const darDuzenler = [
      ['gorev-satiri', [390, 590], 'veri', kisaGorevTablosu],
      ['hareket-satiri', [1024, 845], 'rapor', kisaHareketler, { sentetik: true }],
      ['ekip-sonucu', [1024, 650], 'kisi', kisaEkip],
      ['kanban-karti', [761, 350], 'kanban', kisaKanban],
      ['gantt-satiri', [1024, 650], 'gantt', kisaGantt],
      ['dagilim-dugumu', [1024, 740], 'yapi', kisaDagilimAgaci],
      ['takvim-gunu', [761, 421], 'takvim', kisaTakvim],
      ['tarih-secici', [390, 500], 'takvim', kisaTarihSecici, { saat: '2026-12-01T09:00:00Z' }],
      ['rapor-suzgeci', [1024, 390], 'rapor', kisaRaporFiltresi],
      ['disa-aktarma', [1024, 300], 'veri', kisaDisaAktarma],
      ['bilgin-gonder', [1024, 315], 'veri', kisaBilgin, { sentetik: true }],
      ['ust-cubuk-denetimleri', [320, 640], 'veri', ustCubukDenetimleri, { sentetik: true }],
      ['proje-basligi', [1281, 850], 'veri', yakinPenceredeBaslik, { logo: true }]
    ];
    for (const [ad, gorunum, sayfa, dogrula, ek] of darDuzenler) {
      liste.push(senaryo(ad, { gorunum, sayfalar: [sayfa], tweaks: { fontScale: 1.4 }, dogrula, ...ek }));
    }
    for (const height of [480, 481, 500]) {
      liste.push(senaryo(`kenar-denetimleri-${height}`, { gorunum: [600, height], logo: true, tweaks: { fontScale: 1.4 }, dogrula: darMenu }));
    }
    liste.push(senaryo('gezinme-isaretci-denetimi', { dogrula: gezinmeIsaretciDenetimi }));
    liste.push(senaryo('tekerlek-yapisik-alan', { dogrula: tekerlekYapisikAlan }));
    liste.push(senaryo('takvim-tarih-paneli-klavye', { sayfalar: ['takvim'], dogrula: takvimTarihKlavyesi }));
    liste.push(senaryo('takvim-tarih-paneli-isaretci', { gorunum: [820, 760], sayfalar: ['takvim'], dogrula: takvimTarihPaneliIsaretci }));
    liste.push(senaryo('takvim-tarih-paneli-odak-ve-konum', { gorunum: [900, 680], sayfalar: ['takvim'], dogrula: darTakvimOdakVeKonum }));
    liste.push(senaryo('bildirim-ve-yenileme-hatasi', { gorunum: [1024, 340], sayfalar: ['veri'], sentetik: true, tweaks: { fontScale: 1.4 }, dogrula: darBildirimHatasi }));
    liste.push(senaryo('disa-aktarma-hatasi', { gorunum: [760, 370], sayfalar: ['veri'], tweaks: { fontScale: 1.4 }, dogrula: darDisaAktarmaHatasi }));
    liste.push(senaryo('cok-kisa-disa-aktarma-hatasi', { gorunum: [390, 270], sayfalar: ['veri'], tweaks: { fontScale: 1.4 }, dogrula: darDisaAktarmaHatasi }));
    liste.push(senaryo('zorunlu-renk-secim-isaretleri', { gorunum: [1024, 640], sayfalar: ['veri'], kenar: 'gecici', tweaks: { fontScale: 1.4 }, dogrula: zorunluRenkSecimIsaretleri }));
    for (const [ad, dogrula, boyutlar] of [
      ['aramasi', darRaporStudyosuAramasi, [[390, 640], [320, 580]]],
      ['incelemesi', darRaporStudyosuIncelemesi, [[320, 500], [355, 500]]],
      ['yapilandirmasi', darRaporStudyosuYapilandirmasi, [[320, 490], [355, 500]]]
    ]) {
      for (const gorunum of boyutlar) liste.push(senaryo(`dar-rapor-studyosu-${ad}-${gorunum[0]}`,
        { gorunum, sayfalar: ['rapor'], sentetik: true, tweaks: { fontScale: 1.4 }, dogrula }));
    }
    // 4I-E1 ek kaynak kartı: masaüstü/açık ve mobil/koyu; hareket azaltma açık ve kapalı.
    for (const [ad, gorunum, tema, animations] of [['masaustu', [1366, 768], 'light', false], ['mobil', [390, 844], 'dark', true]]) {
      liste.push(senaryo(`rapor-studyosu-ek-kaynaklar-${ad}`,
        { gorunum, tema, sayfalar: ['rapor'], sentetik: true, saat: '2026-11-09T05:35:00Z', tweaks: { animations }, dogrula: raporStudyosuEkKaynaklari }));
    }
    // Üretim geçişleri gerçek akışla: hareket açık, uygulamada kapalı ve işletim sistemi azaltılmış hareket istiyor.
    for (const [ad, tema, ek] of [['', 'light', { tweaks: { animations: true } }], ['-hareketsiz', 'dark', { tweaks: { animations: false } }],
      ['-sistem-azaltilmis', 'light', { tweaks: { animations: true }, hareketAzalt: true }]]) {
      liste.push(senaryo(`rapor-studyosu-gecisleri${ad}`,
        { gorunum: [1440, 900], tema, sayfalar: ['rapor'], sentetik: true, saat: '2026-11-09T05:35:00Z', uretimKoprusu: true, dogrula: raporStudyosuGecisleri, ...ek }));
    }
    for (const [genislik, raporVerisi] of [[390, 250], [768, 60], [1300, 60], [1440, 60]]) {
      liste.push(senaryo(`rapor-pano-etkilesimi-${genislik}`, {
        gorunum: [genislik, 900], sayfalar: ['rapor'], sentetik: true, dokunmatik: true, raporVerisi,
        tweaks: { fontScale: genislik === 1440 ? 1 : 1.4 }, dogrula: raporPanoEtkilesimi
      }));
    }
    for (const genislik of [1016, 1024]) {
      liste.push(senaryo(`rapor-grafik-odagi-${genislik}`,
        { gorunum: [genislik, 620], sayfalar: ['rapor'], tweaks: { fontScale: 1.4 }, dogrula: raporGrafikOdagi }));
    }
    liste.push(senaryo('gorev-olusturma-ayrinti-tercihi', { gorunum: [1440, 900], dogrula: gorevOlusturmaAyrintiTercihi }));
    liste.push(senaryo('gorev-olusturma-ayrinti-tercihi-dar', { gorunum: [390, 844], tema: 'light', dogrula: gorevOlusturmaAyrintiTercihi }));
    liste.push(senaryo('yatay-tasma-olcumu', { gorunum: [390, 844], sayfalar: ['ayarlar'], dogrula: yatayTasmaOlcumu }));
    for (const [genislik, fontScale] of [[355, 1], [320, 1], [320, 1.4]]) {
      liste.push(senaryo(`ayarlar-dar-${genislik}-${fontScale}`, { gorunum: [genislik, 760], tweaks: { fontScale }, sayfalar: ['ayarlar'], dogrula: ayarlarDarTasmaz }));
    }
    liste.push(senaryo('kanban-basligi-dar', { gorunum: [800, 800], sayfalar: ['kanban'], dogrula: darKanbanBasligi }));
    liste.push(senaryo('proje-secimi-kisa', { gorunum: [1150, 620], tweaks: { fontScale: 1.4 }, sayfalar: ['wbs'], dogrula: kisaProjeSecimi }));
    liste.push(senaryo('takvim-secim-gostergesi', { sayfalar: ['takvim'], dogrula: takvimKayarSecim }));
    liste.push(senaryo('ozel-vurgu-bildirim', { tema: 'light', sentetik: true, tweaks: { accent: '#777', highContrast: true }, uygulananVurgu: '#777777', dogrula: ozelVurguBildirimKarsitligi }));
    for (const [ad, accent, beklenenVurgu, uygulananVurgu] of [
      ['gecersiz', 'mavi', 'Kurumsal Mavi', '#003087'], ['kisa', ' #777 ', 'Özel renk', '#777777']
    ]) {
      liste.push(senaryo(`saklanan-vurgu-${ad}`, { beklenenVurgu, uygulananVurgu, tweaks: { accent }, sayfalar: ['ayarlar'], dogrula: saklananVurguSecimi }));
    }
    for (const [ad, gorunum, dokunmatik] of [['dar', [320, 760], true], ['tablet', [1024, 768], true], ['masaustu', [1440, 900], false]]) {
      liste.push(senaryo(`son-guncelleme-${ad}`, { gorunum, dokunmatik, sentetik: true, sayfalar: ['veri'], dogrula: sonGuncellemeBilgisi }));
    }
    liste.push(senaryo('pusula-salinimi', { sentetik: true, pusula: true, tweaks: { animations: true }, sayfalar: ['veri'], dogrula: pusulaBirKezSalinir }));
    for (const height of [419, 420]) {
      liste.push(senaryo(`takvim-gunu-${height}`, {
        gorunum: [761, height], sayfalar: ['takvim'], tweaks: { fontScale: 1.4 }, dogrula: kisaTakvim
      }));
    }
    liste.push(senaryo('mobil-menu-yeniden-acilir', { gorunum: [390, 450], logo: true, dogrula: mobilMenuTekrar }));
    liste.push(senaryo('acilir-paneller', { gorunum: [1366, 660], sentetik: true, dogrula: kisaBildirimler }));
    liste.push(senaryo('acilir-paneller-kisa', { gorunum: [1024, 450], sentetik: true, tweaks: { fontScale: 1.4 }, dogrula: kisaBildirimler }));
    liste.push(senaryo('calisma-alani-yeniden-konumlanir', { gorunum: [761, 850], logo: true, tweaks: { fontScale: 1.25 }, dogrula: seciciYenidenBoyutlanir }));
    liste.push(senaryo('onbellekteki-logo-yenilenir', { dogrula: onbellektekiLogo }));
    for (const tema of ['light', 'dark']) {
      for (const vurgu of Object.keys(VURGU_RENKLERI)) {
        liste.push(senaryo(`denetim-karsitligi-${tema}-${vurgu}`, { tema, vurgu, sayfalar: ['veri'], dogrula: tabloVeRehberKarsitligi }));
        liste.push(senaryo(`yonetim-odagi-${tema}-${vurgu}`, { tema, vurgu, sentetik: true, sayfalar: ['sistem'], dogrula: yonetimOdakHalkasi }));
      }
    }
    liste.push(senaryo('yonetim-odagi-ozel-vurgu', { tema: 'light', sentetik: true, tweaks: { accent: '#003087' }, uygulananVurgu: '#003087', sayfalar: ['sistem'], dogrula: yonetimOdakHalkasi }));
  },
  // Plan ve Projeler: her düzen, açılan panel, menü ve ipucu boyanan renklerle ölçülür.
  planlama(liste) {
    for (const tema of ['light', 'dark']) {
      for (const vurgu of Object.keys(VURGU_RENKLERI)) {
        for (const id of ['gantt', 'yapi', 'kanban', 'takvim', 'wbs']) {
          liste.push(senaryo(`planlama-${tema}-${vurgu}-${id}`, { tema, vurgu, gorunum: 'dizustu2', sayfalar: [id], dogrula: planlamaKarsitligi }));
        }
      }
      for (const id of ['gantt', 'yapi', 'kanban', 'takvim', 'wbs']) {
        liste.push(senaryo(`planlama-${tema}-yuksek-karsitlik-${id}`, { tema, gorunum: 'dizustu2', sayfalar: [id], tweaks: { highContrast: true }, dogrula: planlamaKarsitligi }));
      }
    }
  },
  // Raporlar, Görev Hareketleri, Yönetici Raporu ve yeni görev penceresi: bütün durumları boyanan renklerle ölçülür.
  raporlama(liste) {
    const studyoSaati = { sentetik: true, saat: '2026-11-09T05:30:00Z' };
    for (const tema of ['light', 'dark']) {
      for (const [renk, { vurgu, yuksek }] of [...Object.keys(VURGU_RENKLERI).map((vurgu) => [vurgu, { vurgu }]), ['yuksek-karsitlik', { vurgu: 'kurumsal', yuksek: true }]]) {
        for (const [ad, dogrula, ek] of [
          ['cozumleme', cozumlemeKarsitligi, { sayfalar: ['rapor'] }],
          ['hareketler', hareketKarsitligi, { sayfalar: ['rapor'], sentetik: true }],
          ['defter', hareketKarsitligi, { sayfalar: ['rapor'], sentetik: true, tweaks: { activityView: 'defter' } }],
          ['studyo', studyoKarsitligi, { sayfalar: ['rapor'], ...studyoSaati }],
          ['studyo-duzenleri', studyoDuzenleriKarsitligi, { sayfalar: ['rapor'], ...studyoSaati, uretimKoprusu: true }],
          ['yeni-gorev', yeniGorevKarsitligi, {}]
        ]) {
          liste.push(senaryo(`raporlama-${tema}-${renk}-${ad}`, { tema, vurgu, gorunum: 'dizustu2', dogrula, ...ek, tweaks: { ...ek.tweaks, highContrast: Boolean(yuksek) } }));
        }
      }
      liste.push(senaryo(`raporlama-${tema}-kurumsal-atolye`, { tema, vurgu: 'kurumsal', gorunum: 'masaustu', sayfalar: ['rapor'], ...studyoSaati, tweaks: { studioView: 'atolye' }, dogrula: studyoKarsitligi }));
    }
  },
  // Bilgin: bütün durumları boyanan renklerle, akış ve yazma davranışı, bütün görünümlerde yerleşim.
  bilgin(liste) {
    const ortak = { sentetik: true, gorunum: 'dizustu2' };
    for (const ad of ['gantt', 'takvim']) liste.push(senaryo(`bilgin-plan-gecisi-${ad}`,
      { ...ortak, sayfalar: [ad], raporVerisi: 60, tweaks: { assistantPlace: 'yan' }, dogrula: bilginPlanGecisi }));
    liste.push(senaryo('bilgin-kanban-gecisi', { ...ortak, sayfalar: ['kanban'], raporVerisi: 60, dogrula: bilginKanbanGecisi }));
    for (const tema of ['light', 'dark']) {
      for (const vurgu of Object.keys(VURGU_RENKLERI)) liste.push(senaryo(`bilgin-renk-${tema}-${vurgu}`, { ...ortak, tema, vurgu, dogrula: bilginKarsitligi }));
      liste.push(senaryo(`bilgin-renk-${tema}-yuksek-karsitlik`, { ...ortak, tema, vurgu: 'kurumsal', tweaks: { highContrast: true }, dogrula: bilginKarsitligi }));
      liste.push(senaryo(`bilgin-davranis-${tema}`, { ...ortak, tema, vurgu: 'kurumsal', tweaks: { animations: tema === 'light' }, dogrula: bilginDavranisi }));
    }
    for (const [ad, ek] of [['yazi-140', { gorunum: 'kompakt', tweaks: { fontScale: 1.4, assistantPlace: 'yan' } }], ['dizustu2', {}], ['masaustu', { gorunum: 'masaustu' }]]) {
      liste.push(senaryo(`bilgin-odak-${ad}`, { ...ortak, sayfalar: ['rapor'], tweaks: { assistantPlace: 'yan' }, dogrula: bilginOdagiOrtmez, ...ek }));
    }
    // Varsayılan görünüm ve Ayarlar'dan seçilebilen öbür görünümler; dar yerde ve yanda da aynı işler yapılır.
    const gorunumler = {
      varsayilan: {},
      'kaynak-sag-dizin-satir': { assistantLayout: 'kaynak', assistantMessages: 'sag', assistantNavigation: 'dizin', assistantWaiting: 'satir', assistantPhoto: false },
      'odak-kenar-sabit-tas': { assistantLayout: 'odak', assistantMessages: 'kenar', assistantNavigation: 'sabit', assistantWaiting: 'tas' }
    };
    for (const [ad, tweaks] of Object.entries(gorunumler)) {
      for (const tema of ['light', 'dark']) {
        for (const [yer, gorunum, ek] of [['sayfa', 'dizustu2', {}], ['yanda', 'masaustu', { assistantPlace: 'yan' }], ['mobil', 'mobil', {}]]) {
          liste.push(senaryo(`bilgin-gorunum-${ad}-${yer}-${tema}`, { ...ortak, gorunum, tema, vurgu: 'kurumsal', tweaks: { ...tweaks, ...ek }, dogrula: bilginGorunumleri }));
        }
      }
      liste.push(senaryo(`bilgin-gorunum-${ad}-yuksek-karsitlik`, { ...ortak, gorunum: 'dizustu2', tema: 'dark', vurgu: 'kurumsal', tweaks: { ...tweaks, highContrast: true }, dogrula: bilginGorunumleri }));
    }
    for (const gorunum of ['kurumsal', 'mobil']) liste.push(senaryo(`bilgin-uzun-konusma-${gorunum}`, { ...ortak, gorunum, dogrula: bilginUzunKonusma }));
    // Sesle yazma: her pencere, ses gösterimi ve mikrofon yeri en az bir kez; varsayılan her yerde.
    const sesler = {
      varsayilan: {},
      'pencere-tas-yuva': { assistantVoiceWindow: 'pencere', assistantVoiceFeedback: 'tas', assistantVoiceEntry: 'yuva' },
      'sahne-duzey-etiket': { assistantVoiceWindow: 'sahne', assistantVoiceFeedback: 'duzey', assistantVoiceEntry: 'etiket' }
    };
    for (const [ad, tweaks] of Object.entries(sesler)) {
      const ses = (yer, ek) => liste.push(senaryo(`bilgin-ses-${ad}-${yer}`, { ...ortak, tema: 'light', vurgu: 'kurumsal', dogrula: bilginSesleYazma, ...ek, tweaks: { ...tweaks, ...ek.tweaks } }));
      for (const tema of ['light', 'dark']) {
        for (const gorunum of ['dizustu2', 'tablet', 'mobil']) ses(`${gorunum}-${tema}`, { tema, gorunum });
        ses(`yanda-${tema}`, { tema, gorunum: 'masaustu', tweaks: { assistantPlace: 'yan' } });
      }
      ses('akis', { gorunum: 'akis' });
      ses('yatay', { gorunum: 'yatay' });
      ses('yazi-140', { tweaks: { fontScale: 1.4 } });
      for (const gorunum of ['kisaMenu', 'mobil']) ses(`${gorunum}-yazi-140`, { gorunum, tweaks: { fontScale: 1.4 } });
      ses('yuksek-karsitlik', { tema: 'dark', tweaks: { highContrast: true } });
      ses('hareket-azalt', { hareketAzalt: true });
    }
    const yerlesim = (ad, ek) => liste.push(senaryo(`bilgin-yerlesim-${ad}`, { ...ortak, tema: 'light', vurgu: 'kurumsal', dogrula: bilginYerlesimi, ...ek }));
    for (const gorunum of ['genis', 'masaustu', 'dizustu2', 'kompakt', 'kisa', 'kucuk', 'tablet', 'yatay', 'mobil', 'kucukmobil', 'akis']) yerlesim(gorunum, { gorunum });
    for (const gorunum of ['masaustu', 'kompakt', 'kucuk', 'tablet']) yerlesim(`yanda-${gorunum}`, { gorunum, tweaks: { assistantPlace: 'yan' } });
    for (const [ad, [gorunum, deviceScaleFactor]] of Object.entries(YAKINLASTIRMALAR)) yerlesim(ad, { gorunum, deviceScaleFactor, tema: 'dark' });
    yerlesim('yazi-140', { tweaks: { fontScale: 1.4 } });
    yerlesim('yazi-140-mobil', { gorunum: 'mobil', tweaks: { fontScale: 1.4 } });
    yerlesim('zorunlu-renkler', { forcedColors: true });
    yerlesim('hareket-azalt', { hareketAzalt: true });
  },
  // 4I-E2 rapor yapısı ve kaynak yerleşimi: gerçek Stüdyo hizmetiyle uçtan uca; görünümler, temalar, yazı ölçeği,
  // yakınlaştırma ve hareket azaltma. İndirilen Word belgeleri yalnızca depo dışındaki kanıt dizinine yazılır.
  yapi(liste) {
    for (const [ad, gorunum, tema, dogrula, ek] of [
      ['akilli-oneri', [1920, 1080], 'light', raporYapisiAkilliOneri],
      ['ozel-bolumler', [1440, 900], 'dark', raporYapisiOzelBolumler],
      ['kaynak-atama', [1366, 768], 'light', raporYapisiKaynakAtama],
      ['bolum-kaldirma', [1366, 600], 'dark', raporYapisiBolumKaldirma],
      ['istege-bagli-kapatma', [1024, 768], 'light', raporYapisiIstegeBagliKapatma],
      ['gecersiz-baslik', [768, 1024], 'dark', raporYapisiGecersizBaslik],
      ['sinir', [390, 844], 'light', raporYapisiSinir],
      ['kip-donusu', [360, 640], 'dark', raporYapisiKipDonusu],
      ['eskimis-yerlesim', [320, 640], 'light', raporYapisiEskimisYerlesim],
      ['kaynak-oturumuna-donus', [1366, 768], 'light', raporYapisiKaynakOturumunaDonus],
      ['onceki-taslak', [390, 844], 'dark', raporYapisiOncekiTaslak],
      ['secenek-yenileme', [1366, 768], 'light', raporYapisiSecenekYenileme],
      ['buyuk-yazi', [1440, 900], 'light', raporYapisiBuyukYazi, { tweaks: { fontScale: 1.25 } }],
      ['yakinlastirma-200', [960, 540], 'dark', raporYapisiYakinlastirma, { deviceScaleFactor: 2 }],
      ['klavye', [1366, 768], 'light', raporYapisiKlavye, { tweaks: { animations: false } }],
      ['geriye-uyum', [1366, 768], 'dark', raporYapisiGeriyeUyum, { tweaks: { animations: true } }],
      ['portfoy', [768, 1024], 'light', raporYapisiPortfoy],
      ['isaretli-iddia', [1440, 900], 'light', raporYapisiIsaretliIddia, { dokunmatik: true }],
      ['isaretli-iddia-koyu', [1366, 768], 'dark', raporYapisiIsaretliIddia, { tweaks: { animations: false }, ilkKorumaYanitsiz: true }]
    ]) {
      liste.push(senaryo(`rapor-yapisi-${ad}`, { gorunum, tema, sayfalar: ['rapor'], sentetik: true, saat: '2026-11-09T05:35:00Z', dogrula, ...ek }));
    }
  },
  // 4I-E3A sunum kartı ve rapor planı: görünümler, temalar, vurgular, yazı ölçeği, yakınlaştırma, klavye, zorunlu renkler,
  // dokunmatik giriş ve Word belgesi çeşitleri. Belgeler ve görüntüler yalnızca depo dışındaki kanıt dizinine yazılır.
  sunum(liste) {
    const uzunBaslik = 'Bölgesel Tedarik, Lisans Yenileme ve Sözleşme Onaylarının Dönem İçi Koordinasyon Değerlendirmesi';
    const uzunKapak = 'Dijital Dönüşüm Programı Saha Kurulumu, Veri Platformu Geçişi ve Siber Güvenlik Uyumu Haftalık Yönetici Durum Raporu';
    for (const [ad, gorunum, tema, sunumAyari, ek] of [
      ['veri-zengin-belge', [1920, 1080], 'light', { gorsel: 'ayrintili', belge: true }],
      ['dengeli-belge', [1366, 768], 'dark', { gorsel: 'temel', riskleriKapat: true, belge: true }],
      ['anlati-odakli-belge', [1024, 768], 'light', { gorsel: 'duzyazi_agirlikli', belge: true }],
      ['kapsamli-ekler-belge', [768, 1024], 'dark', { gorsel: 'temel', ayrinti: 'kapsamli', belge: true, ekGorevi: 'Saha testi hazırlık ve çalıştırma' }],
      ['ek-destegi-olmayan-sablon', [1366, 768], 'light', { gorsel: 'ayrintili', ayrinti: 'kapsamli', eksizSablon: true, ozelYapi: true, ozelBaslik: 'Tedarik ve Lisanslar', belge: true }],
      ['ozel-yapi-belge', [1440, 900], 'light', { gorsel: 'ayrintili', ozelYapi: true, ozelBaslik: 'Tedarik ve Lisanslar', kaynak: true, riskleriKapat: true, belge: true }],
      ['beyaz-kapak-belge', [1920, 1080], 'dark', { gorsel: 'ayrintili', kapak: 'acik', ayrinti: 'kapsamli', kapakBasligi: uzunKapak, belge: true }, { vurgu: 'mor' }],
      ['mobil-390', [390, 844], 'light', { gorsel: 'ayrintili' }],
      ['mobil-360', [360, 640], 'dark', { gorsel: 'duzyazi_agirlikli' }, { vurgu: 'petrol' }],
      ['mobil-320-uzun-baslik', [320, 640], 'light', { gorsel: 'temel', ozelYapi: true, ozelBaslik: uzunBaslik }],
      ['buyuk-yazi', [1440, 900], 'light', { gorsel: 'ayrintili', ozelYapi: true, ozelBaslik: uzunBaslik }, { tweaks: { fontScale: 1.25 } }],
      ['yakinlastirma-200', [960, 540], 'dark', { gorsel: 'ayrintili', ayrinti: 'kapsamli' }, { deviceScaleFactor: 2 }],
      ['klavye', [1366, 768], 'light', { gorsel: 'ayrintili', ayrinti: 'kapsamli', klavye: true }, { tweaks: { animations: false } }],
      ['zorunlu-renk', [1366, 768], 'dark', { gorsel: 'ayrintili', zorunluRenk: true }],
      ['stil-yuklenemedi', [1366, 768], 'light', { gorsel: 'ayrintili', stilYok: true }, { vurgu: 'kehribar' }],
      ['dokunmatik-tablet', [768, 1024], 'light', { gorsel: 'duzyazi_agirlikli', riskleriKapat: true }, { dokunmatik: true, vurgu: 'gul' }]
    ]) {
      liste.push(senaryo(`rapor-sunumu-${ad}`, { gorunum, tema, sayfalar: ['rapor'], sentetik: true, saat: '2026-11-09T05:35:00Z', dogrula: raporSunumPlani, sunumAyari, ...ek }));
    }
  },
  // 4I-E3B/C akıllı rapor bileşenleri: sekiz tür, yerel sorun kararları, Stüdyo–Word numara eşliği; görünümler, temalar,
  // vurgular, yazı ölçeği, yakınlaştırma, klavye ve hareket azaltma. Belgeler depo dışındaki kanıt dizinine yazılır.
  bilesen(liste) {
    const uzunKapak = 'Dijital Dönüşüm Programı Saha Kurulumu, Veri Platformu Geçişi ve Siber Güvenlik Uyumu Haftalık Yönetici Durum Raporu';
    for (const [ad, gorunum, tema, bilesenAyari, ek] of [
      ['masaustu-1920', [1920, 1080], 'light', { gorsel: 'ayrintili', tumBilesenler: true }],
      ['haftalik-ekip-ozellestirilmis', [1366, 900], 'light', { gorsel: 'ayrintili', haftalik: true }, { saat: '2026-11-09T05:30:00Z' }],
      ['dizustu-1366-koyu', [1366, 768], 'dark', { gorsel: 'temel', kapak: 'acik', kapakBasligi: uzunKapak }, { vurgu: 'mor' }],
      ['tablet-1024', [1024, 768], 'light', { gorsel: 'temel' }, { vurgu: 'petrol' }],
      ['tablet-768-koyu', [768, 1024], 'dark', { gorsel: 'ayrintili' }],
      ['mobil-390', [390, 844], 'light', { gorsel: 'ayrintili', tumBilesenler: true }],
      ['mobil-360-koyu', [360, 640], 'dark', { gorsel: 'temel' }, { vurgu: 'kehribar' }],
      ['mobil-320', [320, 640], 'light', { gorsel: 'ayrintili' }],
      ['anlati-odakli', [1366, 768], 'light', { gorsel: 'duzyazi_agirlikli' }],
      ['bilesenler-kapali', [1366, 768], 'light', { eski: true }],
      ['buyuk-yazi', [1440, 900], 'light', { gorsel: 'ayrintili' }, { tweaks: { fontScale: 1.25 } }],
      ['yakinlastirma-200', [960, 540], 'dark', { gorsel: 'ayrintili' }, { deviceScaleFactor: 2 }],
      ['klavye-hareket-azaltma', [1366, 768], 'light', { gorsel: 'ayrintili', klavye: true }, { tweaks: { animations: false }, vurgu: 'gul' }]
    ]) {
      liste.push(senaryo(`rapor-bilesenleri-${ad}`, { gorunum, tema, sayfalar: ['rapor'], sentetik: true, saat: '2026-11-09T05:35:00Z', dogrula: raporBilesenleri, bilesenAyari, ...ek }));
    }
  }
};

KUMELER.kompozisyon = function kompozisyon(liste) {
  // 4I-E4A etkileşimli kompozisyon: yönetici düzenleme yolculuğu; görünümler, temalar, vurgular, yakınlaştırma, klavye,
  // hareket azaltma, özel yapıda bölüm sırası ve 50 görevli haftalık ekip fikstürü. Belgeler depo dışındaki kanıt
  // dizinine yazılır.
  for (const [ad, gorunum, tema, kompozisyonAyari, ek] of [
    ['kayitli-grafik', [1440, 900], 'light', { eskiGrafik: true }],
    ['amiral-haftalik-1920', [1920, 1080], 'light', { haftalik: true, ozelYapi: true }, { saat: '2026-11-09T05:30:00Z' }],
    ['masaustu-1920-koyu', [1920, 1080], 'dark', { ozelYapi: true }, { vurgu: 'mor' }],
    ['dizustu-1366', [1366, 768], 'light', { kapak: 'acik', ozelYapi: true }, { vurgu: 'petrol' }],
    ['tablet-1024-koyu', [1024, 768], 'dark', {}, { vurgu: 'kehribar' }],
    ['tablet-768', [768, 1024], 'light', {}, { vurgu: 'gul' }],
    ['mobil-390', [390, 844], 'light', {}],
    ['mobil-320-koyu', [320, 640], 'dark', { dugmeyleTasi: true }],
    ['yakinlastirma-125', [1536, 864], 'light', {}, { deviceScaleFactor: 1.25 }],
    ['yakinlastirma-200', [960, 540], 'dark', {}, { deviceScaleFactor: 2 }],
    ['klavye-hareket-azaltma', [1200, 768], 'light', { klavye: true, ozelYapi: true }, { tweaks: { animations: false }, vurgu: 'mavi' }],
    ['buyuk-yazi', [1440, 900], 'light', {}, { tweaks: { fontScale: 1.25 } }],
    ['zorunlu-renkler', [1366, 768], 'light', {}, { forcedColors: true }]
  ]) {
    liste.push(senaryo(`rapor-kompozisyonu-${ad}`, { gorunum, tema, sayfalar: ['rapor'], sentetik: true, saat: '2026-11-09T05:35:00Z', dogrula: raporKompozisyonDuzenleme, kompozisyonAyari, ...ek }));
  }
};

KUMELER.kaynakDonusum = function kaynakDonusum(liste) {
  // 4I-E4B kaynak inceleme ve kapsam, Bilgin ile düzenle dönüşümleri ve Bölüm sekmesi: altı genişlik, açık ve koyu tema,
  // altı vurgu, yakınlaştırma, büyük yazı, klavye, dokunmatik, hareket azaltma, zorla renk, 50 görevli haftalık
  // ekip fikstürü, kaynaksız rapor, geçersiz girdi, iptal, yapay zekâ hatası, bayat öneri, süresi dolan kaynak ve
  // üretimden sonra kapsam değişikliği. Ekran görüntüleri ve Word belgeleri depo dışındaki kanıt dizinine yazılır.
  for (const [ad, gorunum, tema, donusumAyari, ek] of [
    ['amiral-haftalik-1920', [1920, 1080], 'light', { haftalik: true, gorsel: 'ayrintili' }, { saat: '2026-11-09T05:30:00Z' }],
    ['masaustu-1920-koyu', [1920, 1080], 'dark', { gorsel: 'ayrintili', sentezKabul: true }, { vurgu: 'mor' }],
    ['yapay-zeka-hatasi-1920', [1920, 1080], 'light', { yzHatasi: true }, { vurgu: 'mavi' }],
    ['dizustu-1366', [1366, 768], 'light', { kapak: 'acik', ozelYapi: true }, { vurgu: 'petrol' }],
    ['dizustu-1366-koyu-gecersizlesme', [1366, 768], 'dark', { gecersizlesme: true }, { vurgu: 'kehribar' }],
    ['kaynaksiz-1366', [1366, 768], 'light', { kaynaksiz: true, gorsel: 'duzyazi_agirlikli' }, { vurgu: 'gul' }],
    ['suresi-dolmus-kaynak-1366', [1366, 768], 'dark', { suresiDolmus: true }],
    ['bayat-oneri-1440', [1440, 900], 'light', { bayatOneri: true }, { vurgu: 'turuncu' }],
    ['tablet-1024', [1024, 768], 'light', { gorsel: 'temel', sentezKabul: true }, { vurgu: 'gul' }],
    ['tablet-1024-koyu-gecersiz-girdi', [1024, 768], 'dark', { gecersiz: true }, { vurgu: 'mavi' }],
    ['tablet-768-dokunmatik', [768, 1024], 'light', {}, { dokunmatik: true, vurgu: 'petrol' }],
    ['tablet-768-koyu-iptal', [768, 1024], 'dark', { iptal: true }, { vurgu: 'kehribar' }],
    ['mobil-390-dokunmatik', [390, 844], 'light', { kapak: 'acik' }, { dokunmatik: true }],
    ['mobil-390-koyu', [390, 844], 'dark', { ayrinti: 'kapsamli' }, { vurgu: 'mor' }],
    ['mobil-320-dokunmatik', [320, 640], 'light', { gorsel: 'temel' }, { dokunmatik: true, vurgu: 'kehribar' }],
    ['mobil-320-koyu', [320, 640], 'dark', {}, { vurgu: 'gul' }],
    ['yakinlastirma-125', [1536, 864], 'light', { gorsel: 'ayrintili' }, { deviceScaleFactor: 1.25 }],
    ['yakinlastirma-200-koyu', [960, 540], 'dark', {}, { deviceScaleFactor: 2 }],
    ['klavye-hareket-azaltma', [1366, 768], 'light', { klavye: true }, { tweaks: { animations: false }, vurgu: 'mavi' }],
    ['klavye-koyu', [1920, 1080], 'dark', { klavye: true, kapak: 'acik' }, { tweaks: { animations: false }, vurgu: 'petrol' }],
    ['buyuk-yazi', [1440, 900], 'light', { ayrinti: 'kapsamli' }, { tweaks: { fontScale: 1.25 } }],
    ['zorunlu-renkler', [1366, 768], 'light', {}, { forcedColors: true }],
    ['zorunlu-renkler-koyu', [1366, 768], 'dark', { gorsel: 'ayrintili' }, { forcedColors: true }],
    ['haftalik-ekip-768', [768, 1024], 'dark', { haftalik: true, gorsel: 'temel', sentezKabul: true }, { saat: '2026-11-09T05:30:00Z', vurgu: 'gul' }]
  ]) {
    liste.push(senaryo(`rapor-kaynak-donusum-${ad}`, { gorunum, tema, sayfalar: ['rapor'], sentetik: true, saat: '2026-11-09T05:35:00Z', dogrula: raporKaynakDonusumu, donusumAyari, ...ek }));
  }
};

KUMELER.gorsellestirme = function gorsellestirme(liste) {
  // 4I son kabul: 64 görevli aylık ekip fikstüründe grafik uygunluğu ve tekrarsızlık. `rapor` kümesi gerçekçi rapordur
  // (az veriye çizilen grafikler ve kartları yineleyen şekiller düşer, yığın ve yüzdeleri gösteren pasta kalır); `katalog-*` kümeleri
  // sekiz grafik türünü kabul kapsamına alır. Çizgi grafik ürün kataloğunda dönemsiz veriye kapalıdır ve alan
  // sınamalarında doğrulanır. Yedi genişlik, açık ve koyu tema, vurgular, yakınlaştırma, büyük yazı, klavye, hareket
  // azaltma ve zorla renk. Ekran görüntüleri ve Word belgeleri depo dışındaki kanıt dizinine yazılır.
  for (const [ad, gorunum, tema, gorselAyari, ek] of [
    ['masaustu-1920', [1920, 1080], 'light', { ayrinti: 'kapsamli', kume: 'rapor' }],
    ['dizustu-1440-koyu', [1440, 900], 'dark', { kume: 'katalog-a' }, { vurgu: 'mor' }],
    ['dizustu-1366-klavye', [1366, 768], 'light', { klavye: true, kume: 'rapor' }, { tweaks: { animations: false }, vurgu: 'petrol' }],
    ['tablet-1024-koyu', [1024, 768], 'dark', { kume: 'katalog-b' }, { vurgu: 'kehribar' }],
    ['tablet-768', [768, 1024], 'light', { kume: 'katalog-c' }, { vurgu: 'gul' }],
    ['mobil-390', [390, 844], 'light', { kume: 'katalog-d' }],
    ['mobil-320-koyu', [320, 640], 'dark', { kume: 'katalog-e' }, { vurgu: 'mavi' }],
    ['yakinlastirma-200', [960, 540], 'light', { kume: 'katalog-a' }, { deviceScaleFactor: 2 }],
    ['buyuk-yazi', [1440, 900], 'light', { kume: 'katalog-b' }, { tweaks: { fontScale: 1.25 } }],
    ['yogun-yigin', [1366, 768], 'light', { kume: 'katalog-c', projeSayisi: 12 }],
    ['kucuk-dilim', [1920, 1080], 'light', { kume: 'katalog-a', projeSayisi: 5 }],
    ['zorunlu-renkler', [1366, 768], 'dark', { kume: 'rapor' }, { forcedColors: true }]
  ]) {
    liste.push(senaryo(`rapor-gorsellestirme-${ad}`, { gorunum, tema, sayfalar: ['rapor'], sentetik: true, saat: '2026-12-01T05:35:00Z', dogrula: raporGorsellestirme, gorselAyari, ...ek }));
  }
};

/** Sayfaların düzen seçenekleri; ilki varsayılandır. */
const DUZENLER = {
  varsayilan: {},
  ikinci: { planView: 'cetvel', teamView: 'tablo', requestsView: 'tablo', activityView: 'defter', kanbanView: 'akis', calendarView: 'plan', projectView: 'cetvel', widgetStyle: 'karo' },
  ucuncu: { planView: 'odak', teamView: 'masa', kanbanView: 'renkli', calendarView: 'renkli', projectView: 'odak', widgetStyle: 'sayfa' }
};

KUMELER.kaydirma = function kaydirma(liste) {
  // Her sayfa, sekme ve düzende tek dikey kaydırma sahibi; Ayarlar'ın yerinde duran bölüm adları.
  const ortak = { sentetik: true, raporVerisi: 90, tema: 'light', vurgu: 'kurumsal' };
  for (const [gorunum, duzenler] of [
    [[1920, 1080], ['varsayilan', 'ikinci', 'ucuncu']], [[1440, 900], ['varsayilan', 'ikinci', 'ucuncu']], [[1366, 768], ['varsayilan', 'ikinci', 'ucuncu']],
    [[1280, 640], ['varsayilan', 'ikinci', 'ucuncu']], [[960, 540], ['varsayilan', 'ikinci']], [[768, 1024], ['varsayilan', 'ikinci']], [[844, 390], ['varsayilan']], [[390, 844], ['varsayilan', 'ikinci']]
  ]) {
    for (const duzen of duzenler) liste.push(senaryo(`kaydirma-${gorunum.join('x')}-${duzen}`, { ...ortak, gorunum, dokunmatik: false, tweaks: DUZENLER[duzen], dogrula: kaydirmaSahipleri }));
  }
  liste.push(senaryo('kaydirma-1366x768-yazi-140', { ...ortak, tweaks: { fontScale: 1.4 }, dogrula: kaydirmaSahipleri }));
  for (const gorunum of [[1440, 900], [1366, 768], [960, 540], [844, 390], [390, 844]]) {
    liste.push(senaryo(`ayarlar-sutunu-${gorunum.join('x')}`, { ...ortak, gorunum, dokunmatik: false, sayfalar: ['ayarlar'], dogrula: ayarlarSutunu }));
  }
};

KUMELER.tablo = function tablo(liste) {
  // Sütun sırası (fare, dokunma, klavye, menü) ve toplu işlem çubuğunun üç yeri.
  const ortak = { sentetik: true, raporVerisi: 90, tema: 'light', vurgu: 'kurumsal', sayfalar: ['veri'] };
  for (const [ad, ek] of [
    ['1920', { gorunum: 'masaustu' }], ['1440-koyu', { gorunum: 'dizustu2', tema: 'dark' }], ['yakinlastirma-200', { gorunum: [960, 540], deviceScaleFactor: 2, kenar: 'daraltilmis' }],
    ['yazi-140', { gorunum: 'masaustu', tweaks: { fontScale: 1.4 } }], ['hareketli', { gorunum: 'dizustu2', tweaks: { animations: true } }]
  ]) liste.push(senaryo(`tablo-sutun-${ad}`, { ...ortak, ...ek, dogrula: sutunTasima }));
  liste.push(senaryo('tablo-sutun-kenar', { ...ortak, gorunum: 'kucuk', dogrula: sutunKenardaKaydirir }));
  liste.push(senaryo('tablo-sutun-kenar-yazi-140', { ...ortak, gorunum: 'kompakt', tweaks: { fontScale: 1.4 }, dogrula: sutunKenardaKaydirir }));
  liste.push(senaryo('tablo-sutun-dokunmatik', { ...ortak, gorunum: 'mobil', dogrula: sutunDokunmatik }));
  liste.push(senaryo('tablo-sutun-ote-tablolar', { ...ortak, gorunum: 'dizustu2', tweaks: { teamView: 'tablo', planView: 'cetvel' }, dogrula: oteTablolardaTasima }));
  for (const tema of ['light', 'dark']) {
    for (const vurgu of Object.keys(VURGU_RENKLERI)) liste.push(senaryo(`tablo-karsitlik-${tema}-${vurgu}`, { ...ortak, tema, vurgu, gorunum: 'dizustu2', dogrula: tabloKarsitligi }));
    liste.push(senaryo(`tablo-karsitlik-${tema}-yuksek`, { ...ortak, tema, gorunum: 'dizustu2', tweaks: { highContrast: true }, dogrula: tabloKarsitligi }));
  }
};

KUMELER.kabuk = function kabuk(liste) {
  // Yardım menüsü, rehber, rehberli tur, tam ekran, hesap menüsü, bildirimler ve arama: renkler, davranış ve her genişlikte yerleşim.
  const ortak = { sentetik: true, gorunum: 'dizustu2', raporVerisi: 60 };
  for (const tema of ['light', 'dark']) {
    for (const vurgu of Object.keys(VURGU_RENKLERI)) liste.push(senaryo(`kabuk-renk-${tema}-${vurgu}`, { ...ortak, tema, vurgu, tweaks: { fullscreenView: 'odak' }, dogrula: kabukKarsitligi }));
    liste.push(senaryo(`kabuk-renk-${tema}-yuksek-karsitlik`, { ...ortak, tema, tweaks: { fullscreenView: 'odak', highContrast: true }, dogrula: kabukKarsitligi }));
  }
  for (const [ad, ek] of [['dizustu2', {}], ['yakinlastirma-200', { gorunum: [960, 540], deviceScaleFactor: 2, tema: 'dark' }], ['tablet', { gorunum: 'tablet' }],
    ['mobil', { gorunum: 'mobil', tema: 'light' }], ['yatay', { gorunum: 'yatay' }], ['yazi-140', { gorunum: 'kurumsal', tweaks: { fontScale: 1.4 } }]]) {
    liste.push(senaryo(`kabuk-tam-ekran-${ad}`, { ...ortak, ...ek, dogrula: tamEkranDavranisi }));
  }
  for (const guideLayout of ['konular', 'yanda']) {
    for (const [ad, ek] of [['masaustu', { gorunum: 'masaustu' }], ['kurumsal', { gorunum: 'kurumsal' }], ['yakinlastirma-200', { gorunum: [960, 540], deviceScaleFactor: 2 }],
      ['tablet', { gorunum: 'tablet' }], ['mobil', { gorunum: 'mobil' }], ['yatay', { gorunum: 'yatay' }], ['yazi-140', { gorunum: 'dizustu2', yazi: 1.4 }], ['zorunlu-renkler', { forcedColors: true }]]) {
      const { yazi: fontScale = 1, ...kalan } = ek;
      liste.push(senaryo(`kabuk-rehber-${guideLayout}-${ad}`, { ...ortak, ...kalan, tema: 'light', vurgu: 'kurumsal', tweaks: { guideLayout, fontScale }, dogrula: rehberYerlesimi }));
    }
  }
  for (const [ad, ek] of [['masaustu', { gorunum: 'masaustu' }], ['dizustu2', { tema: 'dark' }], ['yakinlastirma-200', { gorunum: [960, 540], deviceScaleFactor: 2 }], ['tablet', { gorunum: 'tablet', tema: 'dark' }],
    ['mobil', { gorunum: 'mobil' }], ['yazi-140', { gorunum: 'kurumsal', tweaks: { fontScale: 1.4 } }], ['zorunlu-renkler', { forcedColors: true }], ['hareketli', { tweaks: { animations: true } }]]) {
    liste.push(senaryo(`kabuk-tur-${ad}`, { ...ortak, tema: 'light', vurgu: 'kurumsal', ...ek, dogrula: turDavranisi }));
  }
  for (const [ad, ek] of [['dizustu2', { tema: 'dark' }], ['mobil', { gorunum: 'mobil', tema: 'light' }]]) {
    liste.push(senaryo(`kabuk-tur-studyo-${ad}`, { sentetik: true, gorunum: 'dizustu2', saat: '2026-11-09T05:30:00Z', ...ek, dogrula: studyoTuru }));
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
      // `.content` kendi içinde kaydırır; belge taşması 0 iken de çalışma alanı kayabilir.
      çalışmaAlanıTaşma: (() => { const alan = document.querySelector('.main .content'); return alan ? Math.max(0, alan.scrollWidth - alan.clientWidth) : 0; })(),
      topbar: rect(document.querySelector('.topbar')),
      logo: rect(document.querySelector('.topbar-company-logo img')),
      dönenÖğe: document.getAnimations().filter(({ effect, playState }) =>
        playState === 'running' && effect?.getComputedTiming().iterations === Infinity
        && effect.target?.getClientRects().length > 0).map(({ effect }) => ({
        öğe: effect.target.localName + '.' + Array.from(effect.target.classList).join('.'),
        amblem: Boolean(effect.target.closest('.hept-contour, .brand-mark'))
      }))
    };
  });
}

async function hazirla(context, s, url, hatalar) {
  // Karşılama ve günün özeti kabuğu örter; bu koşu sayfaların kendisini ölçer.
  const tweaks = { animations: false, dailyBrief: false, homeFocus: 'projects', theme: s.tema, accent: VURGU_RENKLERI[s.vurgu], ...(s.tweaks || {}) };
  if (s.sentetik) await sentetikOturum(context, s.raporVerisi);
  if (s.logo) await sentetikLogo(context);
  if (s.pusula) await pusulaAcilisiniKaydet(context);
  await context.addInitScript(({ tweaks, kenar, sentetik }) => {
    localStorage.setItem('mergen_rota_data_mode_v1', sentetik ? 'actual' : 'demo');
    localStorage.setItem('mergen_rota_welcome_v3', '1');
    if (!localStorage.getItem('mergen_rota_tweaks_v1')) localStorage.setItem('mergen_rota_tweaks_v1', JSON.stringify(tweaks));
    localStorage.setItem('mergen_rota_sidebar_v1', JSON.stringify({ pinned: kenar !== 'gecici', collapsed: kenar !== 'sabit' }));
  }, { tweaks, kenar: s.kenar, sentetik: Boolean(s.sentetik) });
  const page = await context.newPage();
  page.on('pageerror', (error) => hatalar.push(error.message));
  await page.clock.install({ time: new Date(s.saat ?? '2026-11-05T09:00:00Z') });
  await page.goto(url);
  await page.locator('.app .topbar').waitFor();
  await page.locator('.content').waitFor();
  await page.locator(`body.theme-${s.tema}`).waitFor({ state: 'attached' });
  const beklenenVurgu = s.uygulananVurgu ?? VURGU_RENKLERI[s.vurgu];
  assert.equal(await page.locator('body').evaluate((el) => getComputedStyle(el).getPropertyValue('--accent-base').trim()),
    beklenenVurgu, 'Uygulanan vurgu senaryonun beklenen rengiyle eşleşmeli.');
  return page;
}

async function sayfayaGit(page, id) {
  const etiket = SAYFALAR.find(([key]) => key === id)?.[1];
  try {
    await sayfayiAc(page, id, etiket);
  } catch (error) {
    throw new Error(`Gezinme hedefi doğrulanamadı: ${etiket}.`, { cause: error });
  }
  await imleciDinlendir(page);
  await girisCanlandirmalariniBekle(page);
}

/*
 * Sayfa giriş canlandırmaları (ör. fadeSlideIn) sonlu sürelidir; ekran görüntüsü
 * bunlar bitmeden alınırsa içerik soluk görünür. Yalnız sonlu canlandırmalar
 * beklenir. Sürekli canlandırmalar ölçümde gösterilir; kurum amblemlerinde sınama hatasıdır.
 */
async function girisCanlandirmalariniBekle(page) {
  await page.waitForFunction(() => document.getAnimations().every((animasyon) => {
    const zamanlama = animasyon.effect?.getComputedTiming?.();
    return animasyon.playState !== 'running' || !zamanlama || zamanlama.iterations === Infinity;
  }), null, { timeout: 5000 });
}

async function imleciDinlendir(page) {
  await page.mouse.move(page.viewportSize().width / 2, 20);
}

async function etkilesimler(page, s, kayit, outDir) {
  const cek = async (ad, hedef) => {
    await hedef?.waitFor();
    const ekranGoruntusu = `${s.ad}-${ad}.png`;
    await page.screenshot({ path: path.join(outDir, ekranGoruntusu) });
    kayit.push({ ad, ekranGoruntusu });
  };
  const menu = page.locator('.sidebar-compact-menu');
  const mobil = await menu.isVisible();
  if (mobil) {
    await menu.tap();
    await cek('mobil-menu', page.locator('.sidebar-is-expanded .sidebar'));
  } else if (s.kenar === 'gecici') {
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
    kayit.push({ ad: 'bildirim-bos' });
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

  await page.locator('.tbl thead th .col-th-filter').first().click();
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

export function yalitilmisSunucu(geciciDizin, { derlemeKoku = root, kaynak = process.env } = {}) {
  const manifest = JSON.parse(readFileSync(path.join(derlemeKoku, '.next', 'required-server-files.json'), 'utf8'));
  const onEk = manifest.config.assetPrefix || '';
  mkdirSync(path.join(geciciDizin, 'src', 'lib'), { recursive: true });
  for (const dosya of ['next.config.mjs', 'src/lib/publicPath.js']) {
    copyFileSync(path.join(derlemeKoku, dosya), path.join(geciciDizin, dosya));
  }
  for (const dizin of ['.next', 'public']) {
    if (existsSync(path.join(derlemeKoku, dizin))) symlinkSync(path.join(derlemeKoku, dizin), path.join(geciciDizin, dizin), 'junction');
  }
  const logo = path.join(geciciDizin, 'kurum-logosu.svg');
  return { logo, onEk, env: kabulSunucusuOrtami(onEk, logo, kaynak) };
}

export function kabulSunucusuOrtami(onEk, logo, kaynak = process.env) {
  // Next ortam dosyalarını yalnız bu boş çalışma dizininde arar. Ana sürecin
  // SQL, SMTP, kimlik ve model yapılandırması da çocuk sürece aktarılmaz.
  const env = Object.fromEntries(['PATH', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR']
    .filter((ad) => kaynak[ad] !== undefined).map((ad) => [ad, kaynak[ad]]));
  return {
    ...env,
    NEXT_TELEMETRY_DISABLED: '1',
    NEXT_PUBLIC_MERGEN_ROTA_PUBLIC_BASE_PATH: onEk,
    MERGEN_ROTA_COMPANY_LOGO_PATH: logo,
    MERGEN_ROTA_OUTLOOK_CALENDAR_ENABLED: 'false',
    MERGEN_ROTA_TELEMETRY_ENABLED: 'false',
    MERGEN_ROTA_AI_ENABLED: 'true'
  };
}

async function calistir(outDir, suite, senaryolar) {
  const rapor = [];
  let server;
  let browser;
  let geciciDizin;
  let onEkAktarimi;
  let disAgEngeli;
  let browserKapanisi;
  const durdurma = new AbortController();
  const { signal } = durdurma;
  const tarayiciyiKapat = () => browserKapanisi ??= browser?.close();
  let kesintiKodu = 0;
  const kes = (ad, kod) => {
    if (signal.aborted) return;
    kesintiKodu = kod;
    durdurma.abort(new Error(`Kabul ${ad} sinyaliyle durduruldu.`));
    tarayiciyiKapat()?.catch(() => {});
  };
  const sigint = () => kes('SIGINT', 130);
  const sigterm = () => kes('SIGTERM', 143);
  process.on('SIGINT', sigint);
  process.on('SIGTERM', sigterm);

  try {
    assert.ok(existsSync(path.join(root, '.next', 'BUILD_ID')), 'Üretim derlemesi bulunamadı. Önce npm run build çalıştırın.');
    const port = Number(process.env.MERGEN_ROTA_ARAYUZ_KABUL_PORT || 0);
    assert.ok(Number.isInteger(port) && port >= 0 && port <= 65535, 'Kabul sunucusu için geçerli bir port belirtin.');
    const require = createRequire(import.meta.url);
    const surum = require('playwright/package.json').version;
    const [ana, alt] = surum.split('.').map(Number);
    assert.ok(ana > 1 || (ana === 1 && alt >= 45),
      `Playwright ${surum}, tarayıcı saati API'sini desteklemiyor. Playwright 1.56.1 kurun.`);
    const { chromium } = require('playwright');
    geciciDizin = mkdtempSync(path.join(os.tmpdir(), 'rota-kabul-sunucusu-'));
    const { logo, onEk, env } = yalitilmisSunucu(geciciDizin);
    server = spawn(process.execPath, [path.join(root, 'node_modules/next/dist/bin/next'), 'start', '-H', '127.0.0.1', '-p', String(onEk ? 0 : port)], {
      cwd: geciciDizin,
      stdio: ['ignore', 'pipe', 'pipe'],
      env
    });
    const cikti = await waitForServerReady(server, 60000, signal);
    signal.throwIfAborted();
    server.stdout.resume();
    server.stderr.resume();
    const adres = cikti.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    assert.ok(adres, 'Kabul sunucusunun yerel adresi bulunamadı.');
    if (onEk) onEkAktarimi = await startPrefixRelay(adres, onEk, port);
    signal.throwIfAborted();
    const url = new URL(onEk + '/', onEkAktarimi?.origin ?? adres).href;
    disAgEngeli = await startAcceptanceDenyProxy();
    signal.throwIfAborted();
    // Yalnız kabul kökeni vekili atlar. Chromium önbelleği ve yönlendirmeler
    // normal çalışır; derlemeye gömülü fotoğraf adresleri yerel vekilde engellenir.
    browser = await chromium.launch({
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
      args: [`--proxy-server=${disAgEngeli.origin}`, `--proxy-bypass-list=<-loopback>;${new URL(url).origin}`]
    });
    for (const s of senaryolar) {
      signal.throwIfAborted();
      const gorunum = Array.isArray(s.gorunum) ? s.gorunum : GORUNUMLER[s.gorunum] || EK_GORUNUMLER[s.gorunum];
      const [width, height] = gorunum;
      const kayit = { senaryo: s.ad, gorunum, tema: s.tema, vurgu: s.vurgu, kenar: s.kenar, sayfalar: {}, sayfaHatalari: [] };
      rapor.push(kayit);
      let context;
      let kopru;
      try {
        // Akış köprüsü yalnızca onu isteyen senaryonun bağlamında yerel engelden geçebilir.
        if (s.uretimKoprusu) kopru = await uretimAkisiKoprusu();
        context = await browser.newContext({
          viewport: { width, height }, timezoneId: 'Europe/Istanbul', locale: 'tr-TR', serviceWorkers: 'block',
          hasTouch: s.dokunmatik ?? width <= 640, deviceScaleFactor: s.deviceScaleFactor ?? 1,
          ...(s.forcedColors ? { forcedColors: 'active' } : {}),
          ...(s.hareketAzalt ? { reducedMotion: 'reduce' } : {}),
          ...(kopru ? { proxy: { server: disAgEngeli.origin, bypass: `<-loopback>;${new URL(url).origin};${kopru.origin}` } } : {})
        });
        context.setDefaultTimeout(8000);
        const page = await hazirla(context, s, url, kayit.sayfaHatalari);
        for (const id of s.sayfalar) {
          await sayfayaGit(page, id);
          const olcum = await kabukOlcumu(page);
          assert.ok(!olcum.dönenÖğe.some(({ amblem }) => amblem), 'Kurum amblemleri sürekli hareket etmemeli.');
          const ekranGoruntusu = `${s.ad}-${id}.png`;
          await page.screenshot({ path: path.join(outDir, ekranGoruntusu) });
          kayit.sayfalar[id] = { ...olcum, ekranGoruntusu };
        }
        if (s.dogrula) {
          await s.dogrula(page, { url, logo, senaryo: s, cikti: outDir, kopru });
          const ekranGoruntusu = `${s.ad}-davranis.png`;
          await page.screenshot({ path: path.join(outDir, ekranGoruntusu) });
          kayit.davranis = { ekranGoruntusu, gorunum: page.viewportSize(), sayfa: await page.locator('.app').getAttribute('data-view') };
        }
        if (s.etkilesim) {
          kayit.etkilesimler = [];
          await etkilesimler(page, s, kayit.etkilesimler, outDir);
        }
      } catch (error) {
        kayit.hata = [error.message, error.cause?.message].filter(Boolean).join('\n');
        process.stderr.write(`${s.ad}: ${kayit.hata.split('\n')[0]}\n`);
      } finally {
        try {
          await context?.close();
        } catch (error) {
          kayit.sayfaHatalari.push(`Tarayıcı oturumu kapatılamadı: ${error.message}`);
        }
        await kopru?.kapat();
      }
      process.stdout.write(`${s.ad} ${kayit.hata || kayit.sayfaHatalari.length ? 'başarısız' : 'tamam'}\n`);
    }
    signal.throwIfAborted();
  } catch (error) {
    rapor.push({ senaryo: signal.aborted ? 'kabul-kesintisi' : 'kabul-kurulumu', hata: error.message, sayfaHatalari: [] });
  } finally {
    const kaynaklar = [
      ['tarayıcı', tarayiciyiKapat],
      ['dış ağ engeli', () => disAgEngeli?.close()],
      ['önek aktarımı', () => onEkAktarimi?.close()],
      ['sunucu', () => server && stopServer(server)],
      ['geçici çalışma dizini', () => geciciDizin && rmSync(geciciDizin, { recursive: true, force: true })]
    ];
    for (const [ad, kapat] of kaynaklar) {
      try {
        await kapat();
      } catch (error) {
        rapor.push({ senaryo: 'kabul-temizligi', hata: `${ad}: ${error.message}`, sayfaHatalari: [] });
      }
    }
    process.off('SIGINT', sigint);
    process.off('SIGTERM', sigterm);
    if (kesintiKodu) {
      if (!rapor.some(({ senaryo }) => senaryo === 'kabul-kesintisi')) {
        rapor.push({ senaryo: 'kabul-kesintisi', hata: signal.reason.message, sayfaHatalari: [] });
      }
      process.exitCode = kesintiKodu;
    }
    writeFileSync(path.join(outDir, `olcumler-${suite}.json`), JSON.stringify(rapor, null, 2));
  }
  const basarisiz = rapor.filter((kayit) => kayit.hata || kayit.sayfaHatalari.length);
  if (basarisiz.length) {
    process.stderr.write(`Başarısız senaryolar: ${basarisiz.map((kayit) => kayit.senaryo).join(', ')}\n`);
    process.exitCode ||= 1;
  }
}

// Doğrudan çalıştırma, `import.meta.main` (Node 24.2+) olmadan da güvenilir
// biçimde saptanır; içe aktarma yan etkisiz kalır.
function dogrudanCalisiyor() {
  if (typeof import.meta.main === 'boolean') return import.meta.main;
  const giris = process.argv[1];
  if (!giris) return false;
  try {
    return realpathSync(giris) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (dogrudanCalisiyor()) {
  const suite = process.argv[3] ?? 'temel';
  // İsteğe bağlı üçüncü bağımsız değişken, kümedeki senaryoları adında geçen metinle süzer (tek senaryo yinelemesi için).
  const suzgec = process.argv[4] ?? null;
  const senaryolar = kume(suite).filter((s) => !suzgec || s.ad.includes(suzgec));
  assert.ok(senaryolar.length, `Süzgeçle eşleşen senaryo yok: ${suzgec}`);
  const hedef = disDizin(process.argv[2]);
  mkdirSync(hedef, { recursive: true });
  const outDir = mkdtempSync(path.join(hedef, suite + '-'));
  process.stdout.write(`Kabul çıktısı: ${outDir}\n`);
  await calistir(outDir, suite, senaryolar);
}
