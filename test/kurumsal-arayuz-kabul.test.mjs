import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as bekle } from 'node:timers/promises';
import { existsSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import * as word from './helpers/docxXml.mjs';
import { disDizin, kume, yalitilmisSunucu } from '../scripts/kurumsal-arayuz-kabul.mjs';

import { csvIndirmesiniDogrula, e4bWordBolumunuDogrula } from '../scripts/kurumsal-arayuz-davranislari.mjs';
import { startAcceptanceDenyProxy, startPrefixRelay } from '../scripts/browser-check-server.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const script = path.join(root, 'scripts', 'kurumsal-arayuz-kabul.mjs');

test('her kabul kümesi senaryo üretir ve tümü her senaryoyu bir kez içerir', () => {
  const gruplar = ['temel', 'vurgular', 'gorunumler', 'yakinlastirma', 'etkilesim', 'varyantlar', 'davranislar', 'planlama', 'raporlama', 'bilgin', 'yapi', 'sunum', 'bilesen', 'kompozisyon', 'kaynakDonusum', 'gorsellestirme', 'kaydirma', 'tablo', 'kabuk'].map(kume);
  assert.ok(gruplar.every((senaryolar) => senaryolar.length > 0));
  const tumu = kume('tumu');
  assert.deepEqual(tumu, gruplar.flat());
  assert.equal(new Set(tumu.map(({ ad }) => ad)).size, tumu.length);
});

test('geçersiz küme kabul turunu çalıştırmadan hata verir', () => {
  for (const ad of ['vurgula', 'constructor', '']) assert.throws(() => kume(ad), /Bilinmeyen kabul kümesi/);
  const sonuc = spawnSync(process.execPath, [script, os.tmpdir(), 'vurgula'], { encoding: 'utf8' });
  assert.equal(sonuc.status, 1);
  assert.match(sonuc.stderr, /Bilinmeyen kabul kümesi/);
});

test('kabul kanıtları depo köküne veya altına yazılamaz', () => {
  assert.throws(() => disDizin(root), /Kanıtlar depo içine yazılmaz/);
  assert.throws(() => disDizin(path.join(root, 'deneme', 'kabul')), /Kanıtlar depo içine yazılmaz/);
  const dis = mkdtempSync(path.join(os.tmpdir(), 'rota-kabul-'));
  try {
    assert.equal(disDizin(dis), realpathSync(dis));
    assert.equal(disDizin(path.join(dis, 'yeni', 'dizin')), path.join(realpathSync(dis), 'yeni', 'dizin'));
  } finally {
    rmSync(dis, { recursive: true, force: true });
  }
});

test('eksik üretim derlemesi anlaşılır bir rapor ve başarısız çıkış üretir', () => {
  const dis = mkdtempSync(path.join(os.tmpdir(), 'rota-kabul-'));
  try {
    const kopyaDizin = path.join(dis, 'depo');
    const cikti = path.join(dis, 'sonuc');
    mkdirSync(path.join(kopyaDizin, 'scripts'), { recursive: true });
    for (const ad of ['kurumsal-arayuz-kabul.mjs', 'browser-check-server.mjs', 'kurumsal-arayuz-davranislari.mjs', 'planlama-kontrast-denetimi.mjs', 'raporlama-kontrast-denetimi.mjs', 'bilgin-kabulu.mjs', 'kaydirma-denetimi.mjs', 'tablo-kabulu.mjs', 'kabuk-kabulu.mjs']) {
      copyFileSync(path.join(root, 'scripts', ad), path.join(kopyaDizin, 'scripts', ad));
    }
    const sonuc = spawnSync(process.execPath, [path.join(kopyaDizin, 'scripts', path.basename(script)), cikti], { encoding: 'utf8' });
    assert.equal(sonuc.status, 1);
    const [tur] = readdirSync(cikti);
    const [kayit] = JSON.parse(readFileSync(path.join(cikti, tur, 'olcumler-temel.json'), 'utf8'));
    assert.equal(kayit.senaryo, 'kabul-kurulumu');
    assert.match(kayit.hata, /Üretim derlemesi bulunamadı/);
    const onceki = path.join(cikti, tur, 'sayfalar-dark-ozet.png');
    writeFileSync(onceki, 'Önceki turun dosyası');
    const ikinci = spawnSync(process.execPath, [path.join(kopyaDizin, 'scripts', path.basename(script)), cikti], { encoding: 'utf8' });
    assert.equal(ikinci.status, 1);
    const yeni = readdirSync(cikti).filter((ad) => ad !== tur);
    assert.equal(yeni.length, 1);
    assert.deepEqual(readdirSync(path.join(cikti, yeni[0])), ['olcumler-temel.json']);
    assert.equal(readFileSync(onceki, 'utf8'), 'Önceki turun dosyası');
  } finally {
    rmSync(dis, { recursive: true, force: true });
  }
});

test('erişilemeyen Windows sürücüsünde üst dizin araması sonlanır', () => {
  const bakilan = [];
  assert.throws(() => disDizin('Z:\\kanit', {
    yol: path.win32,
    varMi: (dizin) => { bakilan.push(dizin); return false; }
  }), /Çıktı dizininin köküne erişilemiyor/);
  assert.deepEqual(bakilan, ['Z:\\kanit', 'Z:\\']);
});

test('Windows yollarında kanıt konumu depo ve sürücü sınırlarını izler', () => {
  const secenek = { yol: path.win32, depoKoku: 'C:\\Rota', varMi: () => true, gercekYol: (dizin) => dizin };
  assert.throws(() => disDizin('C:\\Rota\\kanit', secenek), /Kanıtlar depo içine yazılmaz/);
  assert.equal(disDizin('D:\\kanit', secenek), 'D:\\kanit');
});

test('kabul sunucusu derleme bildirgesindeki varlık önekini kullanır ve kurumsal ortamı devralmaz', (t) => {
  const dis = mkdtempSync(path.join(os.tmpdir(), 'rota-kabul-'));
  t.after(() => rmSync(dis, { recursive: true, force: true }));
  const derlemeKoku = path.join(dis, 'derleme');
  const geciciDizin = path.join(dis, 'sunucu');
  mkdirSync(path.join(derlemeKoku, '.next'), { recursive: true });
  mkdirSync(path.join(derlemeKoku, 'src', 'lib'), { recursive: true });
  writeFileSync(path.join(derlemeKoku, 'next.config.mjs'), 'export default {};');
  writeFileSync(path.join(derlemeKoku, 'src', 'lib', 'publicPath.js'), '');
  const manifest = path.join(derlemeKoku, '.next', 'required-server-files.json');
  writeFileSync(manifest, JSON.stringify({ config: { assetPrefix: '/rota', basePath: '' } }));

  const kaynak = {
    PATH: '/yerel', SMTP_HOST: 'posta.example', SMTP_FROM: 'kabul@example.test',
    MERGEN_ROTA_DB_SERVER: 'veri.example', MERGEN_ROTA_KEYCLOAK_URL: 'https://kimlik.example',
    MERGEN_ROTA_AI_PROVIDER: 'teslimat', NEXT_PUBLIC_MERGEN_ROTA_PUBLIC_BASE_PATH: '/eski',
    NEXT_PUBLIC_MERGEN_ROTA_COMPANY_LOGO_URL: 'https://logo.example'
  };
  const { onEk, env, logo } = yalitilmisSunucu(geciciDizin, { derlemeKoku, kaynak });
  assert.equal(onEk, '/rota');
  assert.deepEqual(env, {
    PATH: '/yerel', NEXT_TELEMETRY_DISABLED: '1',
    NEXT_PUBLIC_MERGEN_ROTA_PUBLIC_BASE_PATH: '/rota', MERGEN_ROTA_COMPANY_LOGO_PATH: logo,
    MERGEN_ROTA_OUTLOOK_CALENDAR_ENABLED: 'false', MERGEN_ROTA_TELEMETRY_ENABLED: 'false', MERGEN_ROTA_AI_ENABLED: 'true'
  });
  writeFileSync(manifest, JSON.stringify({ config: {} }));
  assert.equal(yalitilmisSunucu(path.join(dis, 'oneksiz'), { derlemeKoku, kaynak }).onEk, '');
});

test('kabul vekili HTTP isteklerini iletmez ve HTTPS tüneli açmaz', async (t) => {
  const vekil = await startAcceptanceDenyProxy();
  t.after(() => vekil.close());
  const durum = await new Promise((resolve, reject) => {
    request(vekil.origin, { path: 'http://fotograf.example/10001.jpg' }, (res) => {
      res.resume();
      resolve(res.statusCode);
    }).once('error', reject).end();
  });
  assert.equal(durum, 403);
  await assert.rejects(new Promise((resolve, reject) => {
    request(vekil.origin, { method: 'CONNECT', path: 'fotograf.example:443' })
      .once('connect', resolve).once('error', reject).end();
  }), { code: 'ECONNRESET' });
});

test('önek aktarımı yerel sunucuya yolu doğru taşır ve yanıt önbelleğini değiştirmez', async () => {
  const kaynakYollari = [];
  const kaynak = createServer((istek, yanit) => {
    kaynakYollari.push(istek.url);
    yanit.setHeader('Cache-Control', 'public, max-age=300');
    yanit.setHeader('Content-Type', 'text/plain; charset=utf-8');
    yanit.end('Yerel sınama yanıtı');
  });
  await new Promise((resolve) => kaynak.listen(0, '127.0.0.1', resolve));
  let aktarim;
  try {
    aktarim = await startPrefixRelay(`http://127.0.0.1:${kaynak.address().port}`, '/rota', 0);
    for (const gelen of ['/rota/', '/rota/api/logo?yenile=1']) {
      const yanit = await fetch(aktarim.origin + gelen);
      assert.equal(await yanit.text(), 'Yerel sınama yanıtı');
      assert.equal(yanit.headers.get('cache-control'), 'public, max-age=300');
      assert.equal(yanit.headers.get('content-type'), 'text/plain; charset=utf-8');
    }
    const yonlendirme = await fetch(aktarim.origin + '/rota?kip=demo', { redirect: 'manual' });
    assert.equal(yonlendirme.status, 308);
    assert.equal(yonlendirme.headers.get('location'), '/rota/?kip=demo');
    for (const gelen of ['/api/logo?yenile=1', '/rotalar']) {
      const yanit = await fetch(aktarim.origin + gelen);
      assert.equal(yanit.status, 404);
    }
    assert.deepEqual(kaynakYollari, ['/', '/api/logo?yenile=1']);
  } finally {
    try {
      await aktarim?.close();
    } finally {
      await new Promise((resolve) => kaynak.close(resolve));
    }
  }
});

test('doğru adlı CSV indirmesi iptal edilirse kabul başarısız olur', async () => {
  const suggestedFilename = () => 'Portfoy_Gorevler.csv';
  await csvIndirmesiniDogrula({ suggestedFilename, failure: async () => null });
  await assert.rejects(csvIndirmesiniDogrula({ suggestedFilename, failure: async () => 'canceled' }), /CSV indirmesi tamamlanmalı/);
});

test('başlangıçta SIGTERM alan kabul koşucusu çocuğu ve geçici çalışma dizinini temizler',
  { skip: process.platform === 'win32' }, async (t) => {
    const dis = mkdtempSync(path.join(os.tmpdir(), 'rota-kabul-kesinti-'));
    t.after(() => rmSync(dis, { recursive: true, force: true }));
    const depo = path.join(dis, 'depo');
    const cikti = path.join(dis, 'sonuc');
    const isaret = path.join(dis, 'sunucu.json');
    for (const dizin of ['scripts', 'src/lib', '.next', 'node_modules/playwright', 'node_modules/next/dist/bin']) {
      mkdirSync(path.join(depo, dizin), { recursive: true });
    }
    for (const ad of ['kurumsal-arayuz-kabul.mjs', 'browser-check-server.mjs', 'kurumsal-arayuz-davranislari.mjs', 'planlama-kontrast-denetimi.mjs', 'raporlama-kontrast-denetimi.mjs', 'bilgin-kabulu.mjs', 'kaydirma-denetimi.mjs', 'tablo-kabulu.mjs', 'kabuk-kabulu.mjs']) {
      copyFileSync(path.join(root, 'scripts', ad), path.join(depo, 'scripts', ad));
    }
    for (const [ad, icerik] of Object.entries({
      '.next/BUILD_ID': 'sentetik',
      '.next/required-server-files.json': '{"config":{}}',
      'next.config.mjs': 'export default {};',
      'src/lib/publicPath.js': '',
      'node_modules/playwright/package.json': '{"version":"1.56.1","main":"index.js"}',
      'node_modules/playwright/index.js': 'module.exports = {};',
      'node_modules/next/dist/bin/next': `
        const { writeFileSync, renameSync } = require('node:fs');
        const isaret = ${JSON.stringify(isaret)};
        writeFileSync(isaret + '.tmp', JSON.stringify([process.pid, process.cwd()]));
        renameSync(isaret + '.tmp', isaret);
        setInterval(() => {}, 1000);
      `
    })) writeFileSync(path.join(depo, ad), icerik);

    const kosucu = spawn(process.execPath, [path.join(depo, 'scripts', path.basename(script)), cikti], {
      env: { ...process.env, TMPDIR: dis }, stdio: 'ignore'
    });
    const kapanis = once(kosucu, 'close');
    t.after(() => kosucu.kill('SIGKILL'));
    const son = Date.now() + 5000;
    while (!existsSync(isaret) && Date.now() < son) await bekle(20);
    const [pid, geciciDizin] = JSON.parse(readFileSync(isaret, 'utf8'));
    assert.ok(existsSync(geciciDizin));
    t.after(() => {
      try { process.kill(pid, 'SIGKILL'); } catch (error) { if (error.code !== 'ESRCH') throw error; }
    });
    kosucu.kill('SIGTERM');
    let zamanAsimi;
    try {
      const sonuc = await Promise.race([
        kapanis,
        new Promise((_, reddet) => { zamanAsimi = setTimeout(() => reddet(new Error('Koşucu kapanmadı.')), 7000); })
      ]);
      assert.deepEqual(sonuc, [143, null]);
    } finally {
      clearTimeout(zamanAsimi);
    }
    assert.equal(existsSync(geciciDizin), false);
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
    const [tur] = readdirSync(cikti);
    const [kayit] = JSON.parse(readFileSync(path.join(cikti, tur, 'olcumler-temel.json'), 'utf8'));
    assert.equal(kayit.senaryo, 'kabul-kesintisi');
  });

test('Word bölümünde ek madde ve sentezden kalan eski madde reddedilir, bağımsız liste korunur', () => {
  const p = (stil, metin) => `<w:p><w:pPr><w:pStyle w:val="${stil}"/></w:pPr><w:r><w:t>${metin}</w:t></w:r></w:p>`;
  const madde = (metin) => p('BilginListeMaddesi', metin);
  const maddeler = ['Bir.', 'İki.'];
  const denetle = (icerik, beklenenMaddeler) => e4bWordBolumunuDogrula(word,
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' + p('Heading1', 'Riskler') + icerik + p('BilginGovde', 'Ayrı liste') + madde('Üç.')
      + p('Heading1', 'Sonuç') + madde('Bir.') + '</w:document>',
    { hedefBaslik: 'Riskler', girisMetni: 'Giriş', sentez: 'Sentez', maddeler, beklenenMaddeler, bilesenMaddeleri: ['Bağımsız.'] });
  const liste = p('BilginGovde', 'Giriş') + maddeler.map(madde).join('');
  const sentez = p('BilginGovde', 'Sentez');
  denetle(liste, maddeler);
  denetle(liste + madde('Bağımsız.'), maddeler);
  denetle(sentez, []);
  assert.throws(() => denetle(liste + madde('İki.'), maddeler), /aynı sırada/u);
  assert.throws(() => denetle(sentez + madde('Bir.'), []), /kalmamalı/u);
});
