#!/usr/bin/env node
/**
 * Bilgin Aşama 4I-C — yönetici raporu Word belgesi önizlemesi (geliştirici aracı; üretim yolu değildir).
 *
 * Arşivlenmiş 4I-B vekil koşusundaki GERÇEK model taslaklarını, aynı senaryonun güncel dondurulmuş kanıt paketiyle
 * eşleştirip üretim belge üreticisinden (`renderExecutiveReportDocx`) geçirir. Yeni model çağrısı yapmaz.
 *
 * Eşleştirme kuralları (yanlış eşleştirme yapılmaz):
 *   - koşu kaydındaki paket özeti, güncel paket kümesindeki aynı senaryonun özetiyle birebir aynı olmalıdır;
 *   - model kimliği kayıtta doğrulanmış olmalıdır;
 *   - ham model yanıtı güncel plan ve güncel `4i-yazim-1` ayrıştırıcısıyla yeniden doğrulanır (kayıttaki hazır taslağa
 *     güvenilmez). Uymayan senaryo üretilmez ve nedeni bildirilir.
 * Belgeler logosuzdur ve yalnızca SENTETİK veri taşır. LibreOffice (`soffice`) kuruluysa `--pdf` ile görsel inceleme
 * için PDF de üretilir; PDF son kullanıcı özelliği değildir. Her koşu çıktı dizini altında ayrı bir klasöre yazılır.
 *
 *   node scripts/yonetici-belgesi-onizleme.mjs --cikti <dizin> [--senaryolar S01,S07] [--pdf evet]
 */
import { spawnSync } from 'node:child_process';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { registerServerOnlyShim } from '../test/helpers/serverOnlyShim.mjs';

registerServerOnlyShim();
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ARCHIVE = 'docs/kayitlar/4i-b-vekil-kosusu-2026-11-25/kosu-kaydi.jsonl';
const TEMPLATE = 'config/ai/bilgin_kurumsal_rapor_sablonu.docx';
const { renderExecutiveReportDocx } = await import('../src/server/ai/report/reportDocx.js');
const { parseReportDraft } = await import('../src/domain/ai/report/reportDraft.js');
const { buildReportSectionPlan } = await import('../src/domain/ai/report/reportSectionPlan.js');
const { loadReportStyle, loadWriterPackageSet } = await import('../test/helpers/executiveReportWriterBenchmark.mjs');
const { hasVerifiedStoredModelIdentity, selectHomogeneousRun } = await import('./report-writer-qualification.mjs');

/** Temsilî görsel kabul külliyatı: her belge farklı bir belge üretim durumunu sınar. */
const ACCEPTANCE_CORPUS = Object.freeze([
  { senaryo: 'S01', dosya: '01-haftalik-bireysel-S01.docx', kapak: 'koyu', gorseller: 'temel', durum: 'Haftalık bireysel rapor; iki projede tamamlama tablosu ve açık görev grafiği' },
  { senaryo: 'S26', dosya: '02-aylik-direktorluk-S26.docx', kapak: 'koyu', gorseller: 'temel', durum: 'Aylık direktörlük raporu; iki müdürlük kapsamı, proje tablosu ve gecikme payı' },
  { senaryo: 'S07', dosya: '03-uc-proje-tablo-grafik-ek-S07.docx', kapak: 'koyu', gorseller: 'ayrintili', durum: 'Üç proje; kartlar, Tablo 1, Şekil 1 ve çok sayfalı ek görev tablosu' },
  { senaryo: 'S33', dosya: '04-duzyazi-agirlikli-gorselsiz-S33.docx', kapak: 'koyu', gorseller: 'duzyazi_agirlikli', kapaliBolumler: ['ekler'], durum: 'Görseller ve ekler kapalı; yalnızca anlatı ve kaynak notu' },
  { senaryo: 'S05', dosya: '05-kapsamli-uzun-anlati-acik-kapak-S05.docx', kapak: 'acik', gorseller: 'ayrintili', durum: 'Kapsamlı aylık müdürlük raporu; uzun paragraflar, uzun görev adları, açık kapak' },
  { senaryo: 'S22', dosya: '06-istege-bagli-bolumsuz-logosuz-acik-kapak-S22.docx', kapak: 'acik', gorseller: 'temel', durum: 'İsteğe bağlı Riskler ve Öncelikler bölümleri yok; açık kapakta logo yok' }
]);

const SYNTHETIC_COVER_NOTE = 'Sentetik örnek belge: kurgusal kıyas verisinden üretilmiştir; gerçek kişi, proje ya da kurum bilgisi içermez. '
  + 'Anlatı yapay zekâ desteğiyle yazılmış bir taslaktır; yetkili yönetici incelemesi ve onayı gerektirir.';

function usage(message) {
  process.stderr.write(`${message}\nKullanım: node scripts/yonetici-belgesi-onizleme.mjs --cikti <dizin> [--senaryolar S01,S07] [--pdf evet]\n`);
  process.exit(2);
}

/** Arşiv taslağını güncel paket ve sözleşmeyle doğrular; uymazsa nedeni döndürür. */
export function pairArchivedDraft(record, entry, style) {
  if (!record) return { hata: 'kayit_yok' };
  if (!entry) return { hata: 'guncel_paket_yok' };
  if (record.durum !== 'gecerli') return { hata: 'kayit_gecerli_degil' };
  if (!hasVerifiedStoredModelIdentity(record)) return { hata: 'model_kimligi_dogrulanmadi' };
  if (record.paket_ozeti !== entry.paket_ozeti_sha256) return { hata: 'paket_ozeti_uyusmuyor' };
  try {
    const plan = buildReportSectionPlan(entry.paket, style);
    const reported = record.model.bildirilen;
    const model = Array.isArray(reported) ? reported[0] : reported;
    return { plan, draft: parseReportDraft(record.ham_yanit, { plan, evidencePackage: entry.paket }), model };
  } catch (error) {
    return { hata: `guncel_sozlesmeye_uymuyor:${error.code ?? 'bilinmiyor'}` };
  }
}

function isDirectInvocation() {
  try { return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; }
}

function resolveOutputPath(directory) {
  try {
    lstatSync(directory);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return path.join(resolveOutputPath(path.dirname(directory)), path.basename(directory));
  }
  return realpathSync(directory);
}

function isWithin(base, directory) {
  const relative = path.relative(base, directory);
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

if (isDirectInvocation()) {
  const args = process.argv.slice(2);
  const options = {};
  const flags = ['--cikti', '--senaryolar', '--pdf'];
  for (let i = 0; i < args.length; i += 2) {
    if (!flags.includes(args[i]) || args[i + 1] === undefined || flags.includes(args[i + 1])) usage('Geçersiz seçenek.');
    options[args[i].slice(2)] = args[i + 1];
  }
  if (!options.cikti) usage('--cikti gerekli.');
  if (options.pdf !== undefined && !['evet', 'hayir'].includes(options.pdf)) usage('--pdf değeri evet veya hayir olmalı.');
  const wanted = options.senaryolar?.split(',').map((id) => id.trim());
  if (wanted?.some((id) => !ACCEPTANCE_CORPUS.some((item) => item.senaryo === id))) {
    usage('Seçilen senaryo kabul külliyatında yok.');
  }
  const corpus = ACCEPTANCE_CORPUS.filter((item) => !wanted || wanted.includes(item.senaryo));
  const root = realpathSync(ROOT);
  let destination;
  try {
    destination = resolveOutputPath(path.resolve(options.cikti));
  } catch (error) {
    usage(`Çıktı dizini çözümlenemedi (${error.code ?? 'bilinmiyor'}).`);
  }
  const protectedDirs = ['config', path.join('docs', 'kayitlar')].map((dir) => realpathSync(path.join(root, dir)));
  if (!path.relative(root, destination) || protectedDirs.some((dir) => isWithin(dir, destination))) {
    usage('Çıktı dizini depo kökü, yapılandırma ya da arşiv dizini olamaz.');
  }

  const style = loadReportStyle();
  const template = readFileSync(path.join(ROOT, TEMPLATE));
  const packageSet = loadWriterPackageSet();
  const packages = new Map(packageSet.paketler.map((entry) => [entry.senaryo, entry]));
  const records = new Map(selectHomogeneousRun(readFileSync(path.join(ROOT, ARCHIVE), 'utf8').split('\n').filter((line) => line.trim())
    .map((line) => JSON.parse(line))).map((record) => [record.senaryo, record]));
  mkdirSync(destination, { recursive: true });
  const outDir = mkdtempSync(path.join(destination, 'belge-onizleme-'));
  process.stdout.write(`Çıktı dizini: ${outDir}\n`);
  const manifest = [];
  let failures = 0;
  for (const item of corpus) {
    const record = records.get(item.senaryo);
    const paired = pairArchivedDraft(record, packages.get(item.senaryo), style);
    if (paired.hata) {
      failures += 1;
      process.stderr.write(`${item.senaryo}: üretilmedi (${paired.hata}).\n`);
      continue;
    }
    try {
      const { buffer, ozet } = renderExecutiveReportDocx({
        template,
        style,
        evidencePackage: packages.get(item.senaryo).paket,
        plan: paired.plan,
        draft: paired.draft,
        kunye: {
          hazirlayan: 'Deniz Aydın (sentetik)',
          birim: 'Proje Yönetim Ofisi (sentetik)',
          hazirlanmaAni: '2026-11-09T09:00:00+03:00',
          yazarModeli: paired.model,
          kapakNotu: SYNTHETIC_COVER_NOTE
        },
        secenekler: { kapak: item.kapak, gorseller: item.gorseller, kapaliBolumler: item.kapaliBolumler ?? [] },
        logolar: {}
      });
      const target = path.join(outDir, item.dosya);
      writeFileSync(target, buffer, { flag: 'wx' });
      manifest.push({ ...item, ozet });
      process.stdout.write(`${item.senaryo}: ${item.dosya} (${Math.round(buffer.length / 1024)} KiB; kart ${ozet.gostergeKartlari}, tablo ${ozet.tablolar}, şekil ${ozet.sekiller}, ek ${ozet.ekler ? 'var' : 'yok'})\n`);
      if (options.pdf === 'evet') {
        const result = spawnSync('soffice', ['--headless', '--convert-to', 'pdf', '--outdir', outDir, target], { stdio: 'ignore', timeout: 180_000, killSignal: 'SIGKILL' });
        const pdf = path.join(outDir, `${path.parse(target).name}.pdf`);
        if (result.status !== 0 || !statSync(pdf, { throwIfNoEntry: false })?.size) {
          failures += 1;
          process.stderr.write(`${item.senaryo}: PDF çizimi başarısız (LibreOffice gerekli).\n`);
        }
      }
    } catch (error) {
      failures += 1;
      process.stderr.write(`${item.senaryo}: belge yazılamadı (${error?.code ?? 'bilinmiyor'}).\n`);
      if (typeof error?.code !== 'string') console.error(error);
    }
  }
  writeFileSync(path.join(outDir, 'belge-ozeti.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  process.exit(failures ? 1 : 0);
}
