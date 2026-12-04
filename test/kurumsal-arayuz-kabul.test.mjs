import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { disDizin, kume } from '../scripts/kurumsal-arayuz-kabul.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const script = path.join(root, 'scripts', 'kurumsal-arayuz-kabul.mjs');

test('her kabul kümesi senaryo üretir ve tümü her senaryoyu bir kez içerir', () => {
  const gruplar = ['temel', 'vurgular', 'gorunumler', 'etkilesim', 'varyantlar'].map(kume);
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
    assert.equal(disDizin(dis), dis);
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
    for (const ad of ['kurumsal-arayuz-kabul.mjs', 'browser-check-server.mjs', 'kurumsal-arayuz-davranislari.mjs']) {
      copyFileSync(path.join(root, 'scripts', ad), path.join(kopyaDizin, 'scripts', ad));
    }
    const sonuc = spawnSync(process.execPath, [path.join(kopyaDizin, 'scripts', path.basename(script)), cikti], { encoding: 'utf8' });
    assert.equal(sonuc.status, 1);
    const [kayit] = JSON.parse(readFileSync(path.join(cikti, 'olcumler-temel.json'), 'utf8'));
    assert.equal(kayit.senaryo, 'kabul-kurulumu');
    assert.match(kayit.hata, /Üretim derlemesi bulunamadı/);
  } finally {
    rmSync(dis, { recursive: true, force: true });
  }
});
