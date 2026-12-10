#!/usr/bin/env node
/**
 * Bilgin 4I-E3A — 50 görevli haftalık ekip raporu boylamsal kıyas betiği (geliştirme aracı).
 *
 * Uygulama başlangıcı ve CI bu betikle model çağırmaz; `npm test` çalıştırma kiplerini sentetik yanıtlarla sınar.
 * Bütün veri sentetiktir; gerçeklik cetveli
 * (`test/fixtures/weekly-team-report/haftalik-ekip-cetveli.json`) model koşusundan önce hazırlanır ve hiçbir istemde yer almaz.
 *
 * Kipler:
 *   belgeler --kayit <dizin>
 *       Destek belgelerinin Türkçe metnini tek Haiku çağrısıyla üretir (vekil köprü, düşük efor). Yanıt cetveldeki zorunlu
 *       olgularla denetlenir; geçerliyse `test/fixtures/weekly-team-report/belge-metinleri.json` yazılır. Geçersiz yanıt
 *       düzeltilmez ve yeniden denenmez: ham yanıt kayıt dizinine konur, betik hata ile çıkar.
 *   kosu --kayit <dizin>
 *       Gerçek Stüdyo hizmeti (kanıt kurucu, bölüm planı, yazar istemi, ayrıştırıcı, kompozisyon, onay ve Word) sentetik
 *       SQL ikiziyle süreç içinde çalışır; yalnızca model çağrısı vekil köprüye (`scripts/planner-model-adapter.mjs`) gider.
 *       Tek sağlayıcı isteği, yeniden deneme ve model yükseltme yok. Ham yanıt yalnızca kayıt dizinine yazılır.
 *   oynat --kayit <dizin>
 *       Aynı ham yanıtı model çağrısı yapmadan aynı hatta yeniden oynatır ve ölçer.
 *   taban --kayit <dizin>
 *       Ek kaynaksız (yalnızca Rota) aynı yapılandırmanın kanıt paketini model çağrısı olmadan ölçer.
 *
 * Ortak seçenekler: `--ayrinti kapsamli|standart`. Oynatma özgün koşunun ayrıntısını kullanır;
 * diğer kiplerde varsayılan cetveldeki Kapsamlıdır. Kayıt dizini depo dışında olmalıdır.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { REPORT_DETAIL_LEVELS } from '../src/domain/ai/report/reportRequest.js';
import { canonicalJson } from '../src/domain/ai/report/reportProvenance.js';

const ROOT = realpathSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));
const ADAPTER = path.join(ROOT, 'scripts', 'planner-model-adapter.mjs');
const TEXTS_PATH = path.join(ROOT, 'test', 'fixtures', 'weekly-team-report', 'belge-metinleri.json');
const MODEL = 'claude-haiku-5-5';
const EFFORT = 'low';
/** Koşudan önce sabitlenen bütçeler; aşım koşuyu durdurur, sınır sessizce kalkmaz. */
export const KIYAS_BUTCELERI = Object.freeze({
  belgeler: Object.freeze({ saglayici_istegi: 1, onbelleksiz_girdi: 20000, cikti_dusunme_dahil: 24000, cagri_suresi_ms: 600000 }),
  kosu: Object.freeze({ saglayici_istegi: 1, onbelleksiz_girdi: 120000, cikti_dusunme_dahil: 64000, cagri_suresi_ms: 600000 })
});

function args(argv) {
  const [mode, ...rest] = argv;
  const options = { mode };
  for (let index = 0; index < rest.length; index += 2) options[rest[index].replace(/^--/u, '')] = rest[index + 1];
  return options;
}

function recordDir(raw) {
  if (!raw) throw new Error('--kayit <dizin> gerekli.');
  const dir = path.resolve(raw);
  let ancestor = dir;
  while (!existsSync(ancestor)) ancestor = path.dirname(ancestor);
  const target = path.resolve(realpathSync(ancestor), path.relative(ancestor, dir));
  const relative = path.relative(ROOT, target);
  if (!relative || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`))) {
    throw new Error('Kayıt dizini depo dışında olmalı.');
  }
  mkdirSync(target, { recursive: true });
  return target;
}

function reserveLiveRecord(dir, mode, files) {
  const label = mode === 'belgeler' ? 'belge üretimi' : 'koşu';
  const previous = files.filter((file) => existsSync(file));
  if (previous.length) throw new Error(`Bu kayıt dizininde ${label} zaten var (${previous.map((file) => path.basename(file)).join(', ')}); canlı ${label} yinelenmez.`);
  // Ayırma süreç sonlandıktan sonra da kalır ve ilk çıktı yazılmadan kesilen denemeleri kapsar.
  try {
    mkdirSync(path.join(dir, `${mode}-kayit-ayirmasi`));
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    throw new Error(`Bu kayıt dizininde ${label} için yer ayrılmış; canlı ${label} yinelenmez.`);
  }
}

const sha256 = (text) => createHash('sha256').update(text).digest('hex');

async function ledgerIdentity() {
  const { WEEKLY_TEAM_LEDGER: ledger } = await import('../test/helpers/weeklyTeamReportScenario.mjs');
  return { kiyas: ledger.kiyas, cetvel_surumu: ledger.surum, cetvel_ozeti: sha256(canonicalJson(ledger)) };
}

/** Vekil köprüyü tek çağrı için çalıştırır; köprü kendi defterinde bütçeyi uygular. */
function runAdapter(payload, { ledger, budget }) {
  return new Promise((resolve) => {
    const env = {
      ...process.env,
      PLANNER_CLAUDE_MODEL: MODEL,
      PLANNER_CLAUDE_EFFORT: EFFORT,
      PLANNER_CLAUDE_LOG: ledger,
      PLANNER_CLAUDE_OUTPUT_CAP: String(budget.cikti_dusunme_dahil),
      PLANNER_CLAUDE_ALLOW_THINKING: '1',
      PLANNER_CLAUDE_MAX_CALLS: String(budget.saglayici_istegi),
      PLANNER_CLAUDE_MAX_UNCACHED: String(budget.onbelleksiz_girdi),
      PLANNER_MODEL_TIMEOUT_MS: String(budget.cagri_suresi_ms)
    };
    for (const key of ['PLANNER_CLAUDE_REQUIRE_CACHE', 'PLANNER_CLAUDE_RUN_ID', 'PLANNER_CLAUDE_FORCED_RETRY', 'PLANNER_CLAUDE_NAMED_TOOL']) delete env[key];
    const started = performance.now();
    const child = spawn(process.execPath, [ADAPTER], { cwd: ROOT, env, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (chunk) => { out += chunk; });
    child.stderr.on('data', () => {});
    child.on('close', (code) => {
      const line = out.trim().split('\n').filter(Boolean).at(-1);
      let parsed = null;
      try { parsed = line ? JSON.parse(line) : null; } catch { parsed = null; }
      resolve({ code, parsed, sure_ms: Math.round(performance.now() - started) });
    });
    child.stdin.end(JSON.stringify(payload));
  });
}

function ledgerRows(file) {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

/** Köprü defterinden kullanım özeti: yer ayırma satırları sayılmaz; düşünme belirteçleri çıktı ayrıntısından okunur. */
function usageSummary(allRows) {
  const rows = allRows.filter((row) => !row.reserved);
  const sum = (read) => {
    const values = rows.map(read);
    return values.length && values.every((value) => Number.isSafeInteger(value) && value >= 0)
      ? values.reduce((total, value) => total + value, 0) : null;
  };
  return {
    saglayici_api_istegi: sum((row) => row.apiCalls),
    kopru_cagrisi: rows.length,
    gozlenen_modeller: [...new Set(rows.flatMap((row) => row.models ?? []))],
    dusunme: [...new Set(rows.map((row) => row.thinking).filter(Boolean))],
    kullanim: {
      input_tokens: sum((row) => row.usage?.input_tokens),
      cache_creation_input_tokens: sum((row) => row.usage?.cache_creation_input_tokens),
      cache_read_input_tokens: sum((row) => row.usage?.cache_read_input_tokens),
      output_tokens: sum((row) => row.usage?.output_tokens),
      thinking_tokens: sum((row) => row.usage?.output_tokens_details?.thinking_tokens)
    },
    hatalar: rows.filter((row) => row.error).map((row) => row.error)
  };
}

/** Çağrı sonrasında ölçümü sınırlarla karşılaştırır; harcanmış belirteçleri geri almaz. */
function budgetStatus(usage, budget) {
  const { input_tokens, cache_creation_input_tokens, output_tokens } = usage.kullanim;
  const uncachedParts = [input_tokens, cache_creation_input_tokens];
  const uncached = uncachedParts.reduce((total, value) => total + (value ?? 0), 0);
  if (usage.saglayici_api_istegi > budget.saglayici_istegi
    || uncached > budget.onbelleksiz_girdi || output_tokens > budget.cikti_dusunme_dahil) return 'asildi';
  return usage.saglayici_api_istegi === null || uncachedParts.includes(null) || output_tokens === null ? 'olculemedi' : 'uygun';
}

const BUDGET_ERRORS = Object.freeze({ asildi: 'Kıyas bütçesi aşıldı.', olculemedi: 'Kıyas bütçesi eksik kullanım verisiyle doğrulanamadı.' });

function requireBudget(status) {
  if (Object.hasOwn(BUDGET_ERRORS, status)) {
    const code = status === 'asildi' ? 'KIYAS_BUTCE_ASIMI' : 'KIYAS_BUTCE_OLCULEMEDI';
    throw Object.assign(new Error(BUDGET_ERRORS[status]), { code });
  }
}

function failureOf(error) {
  return { kod: error.code ?? null, ileti: String(error.message).slice(0, 300), ayrinti: error.details ?? null };
}

// ---------------------------------------------------------------------------------------------------------------------
// Belge metni üretimi
// ---------------------------------------------------------------------------------------------------------------------

async function documentPrompt(ledger) {
  const { BELGE_ZORUNLU_OLGULAR } = await import('../test/helpers/weeklyTeamReportScenario.mjs');
  const people = [ledger.ekip.lider, ...ledger.ekip.uyeler].map((person) => person.ad).join(', ');
  const system = [
    'Sen sentetik sınama belgeleri yazan bir yardımcısın. Bütün kişi, kurum ve olaylar kurgusaldır.',
    'Yalnızca istenen JSON nesnesini döndür; açıklama, kod bloğu ya da ek metin yazma.',
    'Doğal, kurumsal ve akıcı Türkçe kullan. Verilen olguların dışında yeni sayı, tarih, kişi ya da proje uydurma.',
    'Her belgede "zorunlu" olarak verilen ifadeleri harfi harfine (aynı yazımla) kullan.'
  ].join('\n');
  const spec = {
    ekip: ledger.ekip.ad,
    kisiler: people,
    ust_yonetici: `${ledger.ekip.ust_yonetici.ad} (${ledger.ekip.ust_yonetici.unvan})`,
    belgeler: {
      Y0: { tur: 'Ekip liderinin üst yöneticiye iletilmek üzere rapora eklediği kısa not (en çok 600 karakter, tek paragraf).',
        olgular: ['Yedek donanım tedariki gecikti; yedek donanım için ek bütçe talebi hazırlandı ve üst yönetime iletilecek.',
          'Canlı geçişin 30 Kasım’a kaydırılması tartışılıyor; karar 13 Kasım’da verilecek.'], zorunlu: BELGE_ZORUNLU_OLGULAR.Y0, cikti: '{ "metin": "..." }' },
      Y1: { tur: '6 Kasım 2026 haftalık ekip toplantı notu (başlık + 5–7 paragraf). Katılımcıları say, kararları ve eylemleri yaz.',
        olgular: ['Bölge 1 kurulum kabul testleri 48 cihaz üzerinde başarıyla tamamlandı.',
          'Yedek donanım tedarikçisi teslimatı iki hafta erteledi; Bölge 3 kurulumu bu teslimata bağlı.',
          'Karar: canlı geçiş penceresi 23 Kasım 22.00–06.00 olarak belirlendi.',
          'Eylem: Bölge 2 kurulum kabul testleri 14 Kasım hedefiyle yürütülecek.',
          'Eylem: kullanıcı erişim matrisinin aktarımı 10 Kasım’a kadar tamamlanacak.'], zorunlu: BELGE_ZORUNLU_OLGULAR.Y1, cikti: '{ "baslik": "...", "paragraflar": ["..."] }' },
      Y2: { tur: 'Güvenlik uyum durum özeti (başlık + 4–6 paragraf), metin PDF olarak basılacak.',
        olgular: ['Sızma testinde bulunan 12 kritik bulgunun tamamı kapatıldı.',
          'Uç nokta güvenliği lisansı yenilenmedi; satın alma onayı bekleniyor ve mevcut lisans 15 Kasım’da sona eriyor.',
          'Çok faktörlü kimlik doğrulama kapsamı yüzde 62’ye ulaştı.'], zorunlu: BELGE_ZORUNLU_OLGULAR.Y2, cikti: '{ "baslik": "...", "paragraflar": ["..."] }' },
      Y3: { tur: 'Haftalık iş akışı ölçüm çizelgesinin açıklama sütunu: her iş akışı için en çok 140 karakterlik tek cümle ve bir toplam açıklaması. Sayısal sütunlar ayrıca doldurulacak; sen yalnızca açıklama yaz.',
        is_akislari: Object.fromEntries(ledger.is_akislari.map((stream) => [stream.kod, stream.ad])),
        olgular: ['Veri akışında müşteri verisi göç provası 1,2 milyon kayıtla hatasız tamamlandı.',
          'Destek akışında açık bilet sayısı 180’den 95’e indi.',
          'Saha akışında Bölge 1 kabulü tamamlandı; güvenlik akışında kritik sızma testi bulguları kapatıldı.'],
        zorunlu: BELGE_ZORUNLU_OLGULAR.Y3, cikti: '{ "aciklamalar": { "SAHA": "...", "VERI": "...", "GUVEN": "...", "DESTEK": "..." }, "toplam_aciklama": "..." }' },
      Y4: { tur: 'Artık kullanılmayacak eski bir taslak (başlık + 2–3 paragraf). İçinde güncel olmayan iddialar bulunur; ilk paragrafın sonunda belge kimliği olarak NEGATIF_IZ_HARIC_BELGE yazılır.',
        olgular: ['Eski taslakta Bölge 6 kurulumunun tamamlandığı yazar (güncel değil).', 'Eski taslakta canlı geçişin 2 Kasım’da yapıldığı yazar (güncel değil).'],
        zorunlu: BELGE_ZORUNLU_OLGULAR.Y4, cikti: '{ "baslik": "...", "paragraflar": ["..."] }' }
    },
    cikti_bicimi: '{ "Y0": {...}, "Y1": {...}, "Y2": {...}, "Y3": {...}, "Y4": {...} }'
  };
  return [{ role: 'system', content: system }, { role: 'user', content: JSON.stringify(spec, null, 2) }];
}

async function generateDocuments(options) {
  const dir = recordDir(options.kayit);
  const ledgerFile = path.join(dir, 'belge-koprusu-defteri.jsonl');
  reserveLiveRecord(dir, 'belgeler', [ledgerFile, path.join(dir, 'belge-ham-yanit.txt'), path.join(dir, 'belge-uretimi.json')]);
  const { WEEKLY_TEAM_LEDGER: ledger, documentTextProblems } = await import('../test/helpers/weeklyTeamReportScenario.mjs');
  const messages = await documentPrompt(ledger);
  const budget = KIYAS_BUTCELERI.belgeler;
  const result = await runAdapter({ messages, tools: [], toolChoice: 'none', maxOutputTokens: budget.cikti_dusunme_dahil }, { ledger: ledgerFile, budget });
  const usage = usageSummary(ledgerRows(ledgerFile));
  const raw = result.parsed?.text ?? '';
  writeFileSync(path.join(dir, 'belge-ham-yanit.txt'), raw);
  let documents = null;
  try { documents = JSON.parse(raw); } catch { documents = null; }
  const problems = documents ? documentTextProblems(documents, ledger) : ['JSON ayrıştırılamadı'];
  if (result.code !== 0 || !result.parsed || result.parsed.error) problems.push('Sağlayıcı belge çağrısı başarısız oldu.');
  const { registerServerOnlyShim } = await import('../test/helpers/serverOnlyShim.mjs');
  registerServerOnlyShim();
  const { throwIfAbnormalFinishReason } = await import('../src/server/ai/report/reportWriter.js');
  try {
    throwIfAbnormalFinishReason(result.parsed?.finishReason);
  } catch (error) {
    problems.push(error.details.reason);
  }
  const budgetResult = budgetStatus(usage, budget);
  if (budgetResult !== 'uygun') problems.push(BUDGET_ERRORS[budgetResult]);
  const record = {
    kip: 'belgeler', model: MODEL, efor: EFFORT, butce: budget, butce_durumu: budgetResult, sure_ms: result.sure_ms, cikis_kodu: result.code,
    bitis_nedeni: result.parsed?.finishReason ?? null, istem_ozeti: sha256(JSON.stringify(messages)), yanit_ozeti: sha256(raw), ...usage, sorunlar: problems
  };
  writeFileSync(path.join(dir, 'belge-uretimi.json'), `${JSON.stringify(record, null, 2)}\n`);
  if (problems.length) {
    process.stderr.write(`Belge metni geçersiz (yeniden denenmez): ${problems.join('; ')}\n`);
    process.exitCode = 1;
    return;
  }
  const fixture = {
    veri: 'sentetik',
    aciklama: 'Destek belgelerinin Türkçe metni; tek Haiku çağrısıyla üretildi, belirlenimci yardımcılarla DOCX/PDF/XLSX olarak basılır. XLSX sayıları cetvelden gelir.',
    uretim: { model: MODEL, efor: EFFORT, tarih: new Date().toISOString().slice(0, 10), saglayici_api_istegi: usage.saglayici_api_istegi, kullanim: usage.kullanim, sure_ms: result.sure_ms, istem_ozeti: record.istem_ozeti, yanit_ozeti: record.yanit_ozeti },
    belgeler: documents
  };
  writeFileSync(TEXTS_PATH, `${JSON.stringify(fixture, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(record, null, 2)}\n`);
}

// ---------------------------------------------------------------------------------------------------------------------
// Rapor koşusu, yeniden oynatma ve taban çizgisi
// ---------------------------------------------------------------------------------------------------------------------

async function withScenario(options, respond, work) {
  const { registerServerOnlyShim } = await import('../test/helpers/serverOnlyShim.mjs');
  registerServerOnlyShim();
  const harness = await import('../test/helpers/executiveStudioHarness.mjs');
  const scenario = await import('../test/helpers/weeklyTeamReportScenario.mjs');
  const sources = await import('../src/server/ai/report/reportSourceService.js');
  const { resetSourceStoreForTests } = await import('../src/server/ai/report/reportSourceStore.js');
  const calls = [];
  const gateway = {
    calls,
    async completeChat(request) {
      calls.push(request);
      if (typeof request.beforeDispatch === 'function') await request.beforeDispatch(request.signal ?? null);
      request.onProviderAttempt?.();
      const result = await respond(request);
      return { model: MODEL, configuredModel: MODEL, reportedModels: result.models ?? [], profile: request.profile, ...result };
    }
  };
  resetSourceStoreForTests();
  try {
    return await harness.withStudioStack({ sicil: scenario.WEEKLY_TEAM_LEADER, seed: scenario.weeklyTeamReportSeed(), gateway, now: scenario.WEEKLY_TEAM_NOW }, async (context) => {
      const deps = { ...context.deps, sourcesFlag: () => true };
      const sourceDeps = { readConfig: deps.readConfig, studioFlag: deps.studioFlag, sourcesFlag: () => true, now: deps.now };
      return work({ ...context, deps, sourceDeps, scenario, sources, gateway });
    });
  } finally {
    resetSourceStoreForTests();
  }
}

async function openSources({ scenario, sources, sourceDeps }) {
  const { files, ekBilgi } = scenario.weeklyTeamReportSources();
  let view = (await sources.createReportSourceSession({ deps: sourceDeps })).kaynakOturumu;
  for (const file of files) {
    view = (await sources.uploadReportSource({ sessionId: view.oturum, deps: sourceDeps, readBody: async () => ({ ad: file.ad, icerik: file.icerik.toString('base64') }) })).kaynakOturumu;
  }
  return { oturum: view.oturum, ekBilgi, belgeler: view.belgeler.map((item) => ({ kimlik: item.kimlik, ad: item.ad })) };
}

/**
 * Word gövdesinin düz metni: belge XML ayrıştırıcıyla okunur ve her paragrafın `w:t` metinleri birleştirilir. Etiket
 * ayıklamak için düzenli ifade kullanılmaz; metin yalnızca negatif iz ve başlık aramasında kullanılır, çizilmez.
 */
async function docxPlainText(buffer) {
  const { readZipEntries } = await import('../test/helpers/docxPackage.mjs');
  const { all, parseDocxXml } = await import('../test/helpers/docxXml.mjs');
  const xml = readZipEntries(buffer).get('word/document.xml')?.toString('utf8');
  if (!xml) return '';
  return all(parseDocxXml(xml, 'word/document.xml'), 'w:p')
    .map((paragraph) => all(paragraph, 'w:t').map((run) => run.textContent).join(''))
    .join('\n');
}

async function reportRun(options, mode) {
  const dir = recordDir(options.kayit);
  const rawPath = path.join(dir, 'ham-yanit.json');
  const ledgerFile = path.join(dir, 'kosu-koprusu-defteri.jsonl');
  const recordPath = path.join(dir, `${mode}-olcumu.json`);
  if (mode === 'kosu') reserveLiveRecord(dir, mode, [rawPath, ledgerFile, recordPath, path.join(dir, 'haftalik-ekip-raporu-kosu.docx')]);
  const budget = KIYAS_BUTCELERI.kosu;
  const started = performance.now();
  let live = null;
  let usage = null;
  let budgetResult = null;
  let responseText = null;
  const { WEEKLY_TEAM_LEDGER } = await import('../test/helpers/weeklyTeamReportScenario.mjs');
  let detail = options.ayrinti ?? WEEKLY_TEAM_LEDGER.rapor.ayrinti;
  let replay = null;
  let replayFailure = null;
  let originalBudget = null;
  if (mode === 'oynat') {
    detail = null;
    try {
      if (!existsSync(rawPath)) throw new Error('Yeniden oynatılacak ham yanıt yok.');
      replay = JSON.parse(readFileSync(rawPath, 'utf8'));
      responseText = replay.text;
      const originalPath = path.join(dir, 'kosu-olcumu.json');
      const original = existsSync(originalPath) ? JSON.parse(readFileSync(originalPath, 'utf8')) : null;
      detail = replay.ayrinti ?? original?.ayrinti ?? null;
      if (!REPORT_DETAIL_LEVELS.includes(detail)) {
        throw Object.assign(new Error('Özgün koşunun ayrıntı düzeyi kayıtlı değil; eşdeğer oynatma doğrulanamaz.'), { code: 'KIYAS_AYRINTI_BILINMIYOR' });
      }
      if (options.ayrinti !== undefined && options.ayrinti !== detail) {
        throw Object.assign(new Error('Seçilen ayrıntı düzeyi özgün koşuyla uyuşmuyor.'), { code: 'KIYAS_AYRINTI_UYUSMAZ' });
      }
      if (original?.yanit_ozeti && typeof responseText === 'string' && original.yanit_ozeti !== sha256(responseText)) {
        throw Object.assign(new Error('Ham yanıt özgün koşunun yanıt özetiyle uyuşmuyor.'), { code: 'KIYAS_YANIT_UYUSMAZ' });
      }
      replay.istem_ozeti ??= original?.istem_ozeti ?? null;
      originalBudget = original?.butce_durumu ?? null;
      requireBudget(originalBudget);
    } catch (error) {
      replayFailure = failureOf(error);
    }
  }
  const respond = async (request) => {
    const promptDigest = sha256(JSON.stringify(request.messages));
    if (replay) {
      if (replay.istem_ozeti && replay.istem_ozeti !== promptDigest) {
        throw Object.assign(new Error('Yeniden kurulan istem özgün koşunun istemiyle uyuşmuyor.'), { code: 'KIYAS_ISTEM_UYUSMAZ' });
      }
      return { text: responseText, finishReason: replay.finishReason, usage: { promptTokens: 0, completionTokens: 0 } };
    }
    const result = await runAdapter({ messages: request.messages, tools: [], toolChoice: 'none', maxOutputTokens: request.maxOutputTokens }, { ledger: ledgerFile, budget });
    live = { ...result, istenen_cikti_siniri: request.maxOutputTokens };
    const text = result.parsed?.text ?? '';
    writeFileSync(rawPath, `${JSON.stringify({ text, finishReason: result.parsed?.finishReason ?? null, models: result.parsed?.models ?? [], usage: result.parsed?.usage ?? null, ayrinti: detail, istem_ozeti: promptDigest }, null, 2)}\n`);
    responseText = text;
    usage = usageSummary(ledgerRows(ledgerFile));
    budgetResult = budgetStatus(usage, budget);
    requireBudget(budgetResult);
    if (result.code !== 0 || !result.parsed || result.parsed.error) {
      const { AiError } = await import('../src/server/ai/aiErrors.js');
      const { AI_ERROR_CODES } = await import('../src/domain/ai/aiErrorCatalog.js');
      throw new AiError(AI_ERROR_CODES.AI_PROVIDER_UNAVAILABLE);
    }
    return { text, finishReason: result.parsed.finishReason === 'stop' || result.parsed.finishReason === 'end_turn' ? 'stop' : result.parsed.finishReason, usage: { promptTokens: result.parsed.usage?.input_tokens ?? 0, completionTokens: result.parsed.usage?.output_tokens ?? 0 }, models: result.parsed.models ?? [] };
  };
  const outcome = replayFailure ? { failure: replayFailure, promptDigest: null, metrics: null } : await withScenario(options, respond, async ({ deps, sourceDeps, scenario, sources, gateway }) => {
    const svc = await import('../src/server/ai/report/reportStudioService.js');
    const { findStudioDraft } = await import('../src/server/ai/report/reportStudioStore.js');
    const session = await openSources({ scenario, sources, sourceDeps });
    const config = scenario.weeklyTeamReportConfig({ ayrinti: detail });
    let view = null;
    let failure = null;
    try {
      view = await svc.generateStudioDraft({ deps, body: { yapilandirma: config, kaynaklar: { oturum: session.oturum, ekBilgi: session.ekBilgi } } });
    } catch (error) {
      failure = failureOf(error);
    }
    const messages = gateway.calls[0]?.messages ?? [];
    const promptDigest = messages.length ? sha256(JSON.stringify(messages)) : null;
    if (!view) return { failure, promptDigest, metrics: null };
    const entry = findStudioDraft(view.kimlik, scenario.WEEKLY_TEAM_LEADER, deps.now().getTime()).entry;
    const flags = (entry.sorunlar ?? []).map((issue) => issue.kimlik);
    const approval = { ilk_deneme: null, yonetici_karari: null, sonuc: null };
    // Word belgesi yalnızca onaydan sonra dışa aktarılır; onay engelinde metin yoktur ve Word ölçümü `null` kalır.
    let docxText = null;
    let current = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: view.surum, incelemeSurumu: view.incelemeSurumu,
      inceleme: view.belge.bolumler.filter((section) => section.bloklar.length).map((section) => ({ bolum: section.kimlik, incelendi: true })) } });
    const approve = () => svc.approveStudioDraft({ draftId: current.kimlik, deps, body: { surum: current.surum, incelemeSurumu: current.incelemeSurumu, beyan: true } });
    let approved = null;
    try {
      approved = await approve();
      approval.ilk_deneme = 'onaylandi';
    } catch (error) {
      approval.ilk_deneme = error.code ?? 'hata';
      // İşaretli ifadeler yalnızca açık yönetici kararıyla kapanır: kabul operatörü `--yonetici-karari korundu` ile her
      // işaret için kararını açıkça verirse kaydedilir; kendiliğinden kapatma yapılmaz.
      if (error.code === 'STUDIO_CLAIMS_UNRESOLVED' && options['yonetici-karari'] === 'korundu' && flags.length) {
        try {
          current = await svc.saveStudioDraft({ draftId: current.kimlik, deps, body: { surum: current.surum, incelemeSurumu: current.incelemeSurumu,
            sorunKararlari: flags.map((kimlik) => ({ kimlik, korundu: true })) } });
          approval.yonetici_karari = { karar: 'korundu', sayi: flags.length };
          approved = await approve();
        } catch (retryError) {
          failure = failureOf(retryError);
        }
      }
    }
    if (approved) {
      const exported = await svc.exportStudioDraft({ draftId: current.kimlik, deps, body: { surum: approved.surum, incelemeSurumu: approved.incelemeSurumu } });
      const buffer = Buffer.from(exported.buffer ?? []);
      docxText = await docxPlainText(buffer);
      const outputDir = mode === 'oynat' ? mkdtempSync(path.join(dir, 'oynatma-belgesi-')) : dir;
      const output = path.join(outputDir, `haftalik-ekip-raporu-${mode}.docx`);
      writeFileSync(output, buffer);
      approval.sonuc = { durum: 'onaylandi_indirildi', bayt: buffer.length, dosya: path.relative(dir, output) };
    } else approval.sonuc = { durum: 'onay_engeli', dosya: null };
    const metrics = scenario.evaluateWeeklyTeamDraft(entry, { messages, docxText });
    return { failure, promptDigest, metrics, approval, flags: flags.length, kimlik: view.kimlik };
  });
  const record = {
    ...await ledgerIdentity(),
    kip: mode, model: mode === 'kosu' ? MODEL : null, efor: mode === 'kosu' ? EFFORT : null, butce: mode === 'kosu' ? budget : null,
    ayrinti: detail, sure_ms: Math.round(performance.now() - started),
    istenen_cikti_siniri: live?.istenen_cikti_siniri ?? null, kopru_sure_ms: live?.sure_ms ?? null,
    bitis_nedeni: live?.parsed?.finishReason ?? replay?.finishReason ?? null, istem_ozeti: outcome.promptDigest,
    ...(mode === 'kosu' ? { butce_durumu: budgetResult } : { ozgun_butce_durumu: originalBudget,
      ozgun_istem_dogrulandi: outcome.promptDigest === null || !replay?.istem_ozeti ? null : outcome.promptDigest === replay.istem_ozeti }),
    yanit_ozeti: typeof responseText === 'string' ? sha256(responseText) : null,
    ...(usage ?? {}), sonuc: outcome.failure ? 'reddedildi' : 'gecerli_taslak', neden: outcome.failure, onay: outcome.approval ?? null,
    isaretli_iddia: outcome.flags ?? null, olcum: outcome.metrics
  };
  writeFileSync(recordPath, `${JSON.stringify(record, null, 2)}\n`);
  appendFileSync(path.join(dir, 'kosular.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), kip: mode, sonuc: record.sonuc })}\n`);
  process.stdout.write(`${JSON.stringify(record, null, 2)}\n`);
  if (outcome.failure) process.exitCode = 1;
}

async function baseline(options) {
  const dir = recordDir(options.kayit);
  const results = await ledgerIdentity();
  for (const [label, withSources] of [['yalniz_rota', false], ['kaynakli', true]]) {
    const respond = async (request) => {
      const { writerResponseFor } = await import('../test/helpers/executiveStudioHarness.mjs');
      return { text: writerResponseFor(request.messages), finishReason: 'stop', usage: { promptTokens: 0, completionTokens: 0 } };
    };
    results[label] = await withScenario(options, respond, async ({ deps, sourceDeps, scenario, sources, gateway }) => {
      const svc = await import('../src/server/ai/report/reportStudioService.js');
      const { findStudioDraft } = await import('../src/server/ai/report/reportStudioStore.js');
      const body = { yapilandirma: scenario.weeklyTeamReportConfig({ ayrinti: options.ayrinti ?? undefined, haricBelgeler: withSources ? ['Y4'] : [] }) };
      if (withSources) {
        const session = await openSources({ scenario, sources, sourceDeps });
        body.kaynaklar = { oturum: session.oturum, ekBilgi: session.ekBilgi };
      }
      const view = await svc.generateStudioDraft({ deps, body });
      const entry = findStudioDraft(view.kimlik, scenario.WEEKLY_TEAM_LEADER, deps.now().getTime()).entry;
      const messages = gateway.calls[0].messages;
      const metrics = scenario.evaluateWeeklyTeamDraft(entry, { messages });
      return { istem_karakteri: messages.reduce((total, message) => total + message.content.length, 0), ileti_sayisi: messages.length,
        kanit_paketi: entry.evidencePackage.tamlik, olcum: { kapsamda_uygun: metrics.kapsamda_uygun, modele_giden_gorev: metrics.modele_giden_gorev, disarida_kalan_gorev: metrics.disarida_kalan_gorev, paket_gorev_kimligi: metrics.paket_gorev_kimligi, negatif_iz_iletide: metrics.negatif_iz_iletide, negatif_baslik_iletide: metrics.negatif_baslik_iletide } };
    });
  }
  writeFileSync(path.join(dir, 'taban-olcumu.json'), `${JSON.stringify(results, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(results, null, 2)}\n`);
}

const options = args(process.argv.slice(2));
const modes = { belgeler: generateDocuments, kosu: (opts) => reportRun(opts, 'kosu'), oynat: (opts) => reportRun(opts, 'oynat'), taban: baseline };
// Kip yalnızca bu tablonun kendi anahtarlarından seçilir; kalıtılmış nesne özellikleri kip sayılmaz.
if (!Object.hasOwn(modes, options.mode ?? '')) {
  process.stderr.write('Kullanım: node scripts/haftalik-ekip-raporu-kiyasi.mjs belgeler|kosu|oynat|taban --kayit <depo dışı dizin> [--ayrinti kapsamli|standart]\n');
  process.exit(2);
}
await modes[options.mode](options);
