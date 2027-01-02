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
 *       düzeltilmez ve yeniden denenmez. Köprünün döndürdüğü yanıt metni kayıt dizinine konur, betik hata ile çıkar.
 *   kosu --kayit <dizin>
 *       Gerçek Stüdyo hizmeti (kanıt kurucu, bölüm planı, yazar istemi, ayrıştırıcı, kompozisyon, onay ve Word) sentetik
 *       SQL ikiziyle süreç içinde çalışır; yalnızca model çağrısı vekil köprüye (`scripts/planner-model-adapter.mjs`) gider.
 *       Tek köprü çağrısı için yer ayrılır. Yeniden deneme ve model yükseltme yapılmaz. Ham yanıt kayıt dizinine yazılır.
 *   oynat --kayit <dizin>
 *       Aynı ham yanıtı model çağrısı yapmadan aynı hatta yeniden oynatır ve ölçer.
 *   taban --kayit <dizin>
 *       Yalnızca Rota ve ek kaynaklı yapılandırmaların kanıt paketlerini model çağrısı olmadan ölçer.
 *       Ek kaynaklı ölçüm için belge-metinleri.json fikstürü gerekir.
 *
 * 4I-E3B/C: koşu ve oynatmada `--bilesenler acik` akıllı bileşen önerisini (`sunum.bilesenler`) açar; kayıt bileşen
 * özetini (tür, sayı, sorun kodları) taşır. Seçenek verilmezse koşu bugünküyle aynıdır.
 *
 * Rapor kiplerinde `--ayrinti kisa|standart|kapsamli` kullanılabilir. Oynatma özgün koşunun ayrıntısını kullanır;
 * koşu ve taban için varsayılan cetveldeki Kapsamlıdır. Kayıt dizini depo dışında olmalıdır.
 *
 * Son kabul kapısı: koşu ve oynatmada `--senaryo aylik` aynı hattı 64 görevli aylık sentetik senaryoyla
 * (`test/fixtures/monthly-team-report/aylik-ekip-cetveli.json`; Kasım 2026, Ekim karşılaştırmalı, ek kaynaksız) çalıştırır.
 * Bütçe, tek köprü çağrısı, defter ve kayıt kuralları haftalık koşuyla aynıdır. Seçenek verilmezse senaryo haftalıktır.
 *
 * 4I-E4B:
 *   donusum --kayit <dizin>
 *       Üç ayrı köprü çağrısı: (1) bileşensiz, ek kaynaklı rapor üretimi, (2) aynı bölümdeki iki komşu paragrafın madde
 *       listesine dönüşümü (blok kapsamı), (3) alt başlıksız başka bir bölümün yeniden sentezi. Her adımın bütçesi ve
 *       defteri ayrıdır; adım başlamadan önce bütün defterlerdeki sağlayıcı isteği toplamı üç sınırıyla karşılaştırılır.
 *       Yeniden deneme, model yükseltme ya da köprü gevşetmesi yoktur. Canlı üretim reddedilirse dönüşümler açıkça
 *       etiketlenen belirlenimci yedek taslak üzerinde (yine canlı modelle ve aynı sınırla) yapılır; üretim yinelenmez.
 *       Öneri sunucuda doğrulanır, taslağa yönetici kabulü gibi uygulanıp kaydedilir; ham yanıtlar kayıt dizininde kalır.
 */
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { richTextWordCount } from '../src/domain/ai/report/reportRichText.js';
import { reportTransformFreeChars, reportTransformTarget } from '../src/domain/ai/report/reportRefinementActions.js';
import { REPORT_DETAIL_LEVELS } from '../src/domain/ai/report/reportRequest.js';
import { canonicalJson } from '../src/domain/ai/report/reportProvenance.js';

const ROOT = realpathSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));
const ADAPTER = path.join(ROOT, 'scripts', 'planner-model-adapter.mjs');
const TEXTS_PATH = path.join(ROOT, 'test', 'fixtures', 'weekly-team-report', 'belge-metinleri.json');
const MODEL = 'claude-haiku-5-5';
const EFFORT = 'low';
/** Köprü çağrı hakkını ve istenen çıktı sınırını önceden ayarlar. Gerçek istek ve belirteç kullanımı sonradan denetlenir. */
export const KIYAS_BUTCELERI = Object.freeze({
  belgeler: Object.freeze({ saglayici_istegi: 1, onbelleksiz_girdi: 20000, cikti_dusunme_dahil: 24000, cagri_suresi_ms: 600000 }),
  kosu: Object.freeze({ saglayici_istegi: 1, onbelleksiz_girdi: 120000, cikti_dusunme_dahil: 64000, cagri_suresi_ms: 600000 }),
  // 4I-E4B: dönüşüm adımının çıktı tavanı uygulamanın kendi düzeltme sınırıdır (REFINEMENT_MAX_OUTPUT_TOKENS); istenen sınır
  // her istekte uygulamanın hesapladığı değerdir ve bu tavanı aşamaz.
  donusum: Object.freeze({ saglayici_istegi: 1, onbelleksiz_girdi: 60000, cikti_dusunme_dahil: 24576, cagri_suresi_ms: 300000 }),
  donusumToplam: Object.freeze({ saglayici_istegi: 3 })
});

function args(argv) {
  const [mode, ...rest] = argv;
  const options = { mode };
  for (let index = 0; index < rest.length; index += 2) {
    const [option, value] = [rest[index], rest[index + 1]];
    const key = option.slice(2);
    if (!option.startsWith('--') || !['kayit', 'ayrinti', 'yonetici-karari', 'bilesenler', 'senaryo'].includes(key)) {
      throw new Error(`Bilinmeyen seçenek: ${option}`);
    }
    if (Object.hasOwn(options, key) || !value?.trim() || value.startsWith('--')) {
      throw new Error(`Seçenek bir kez ve bir değerle verilmeli: ${option}`);
    }
    options[key] = value;
  }
  if (mode === 'belgeler' && options.ayrinti !== undefined) {
    throw new Error('--ayrinti belge üretiminde kullanılamaz.');
  }
  if (options.ayrinti !== undefined && !REPORT_DETAIL_LEVELS.includes(options.ayrinti)) {
    throw new Error(`Geçersiz ayrıntı düzeyi: ${options.ayrinti}`);
  }
  if (mode === 'donusum' && (options.bilesenler !== undefined || options['yonetici-karari'] !== undefined)) {
    throw new Error('Dönüşüm koşusu bileşensizdir ve onay kararı almaz.');
  }
  if (options.bilesenler !== undefined && (!['acik', 'kapali'].includes(options.bilesenler) || !['kosu', 'oynat'].includes(mode))) {
    throw new Error('--bilesenler acik|kapali yalnızca koşu ve oynatmada kullanılabilir.');
  }
  if (options.senaryo !== undefined && (!Object.hasOwn(SCENARIOS, options.senaryo) || !['kosu', 'oynat'].includes(mode))) {
    throw new Error('--senaryo haftalik|aylik yalnızca koşu ve oynatmada kullanılabilir.');
  }
  if (options['yonetici-karari'] !== undefined
    && (options['yonetici-karari'] !== 'korundu' || !['kosu', 'oynat'].includes(mode))) {
    throw new Error('--yonetici-karari korundu yalnızca koşu ve oynatmada kullanılabilir.');
  }
  return options;
}

function recordDir(raw) {
  if (!raw) throw new Error('--kayit <dizin> gerekli.');
  const dir = path.resolve(raw);
  let ancestor = dir;
  while (!existsSync(ancestor)) {
    const parent = path.dirname(ancestor);
    if (parent === ancestor) throw new Error('Kayıt dizininin dosya sistemi köküne erişilemiyor.');
    ancestor = parent;
  }
  const target = path.resolve(realpathSync(ancestor), path.relative(ancestor, dir));
  const relative = path.relative(ROOT, target);
  if (!relative || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`))) {
    throw new Error('Kayıt dizini depo dışında olmalı.');
  }
  mkdirSync(target, { recursive: true });
  return target;
}

function publishFile(file, content) {
  const candidate = path.join(path.dirname(file), `.yayim-${randomUUID()}-${path.basename(file)}`);
  let staged = false;
  try {
    writeFileSync(candidate, content, { flag: 'wx' });
    staged = true;
    renameSync(candidate, file);
  } catch (error) {
    if (staged || error.code !== 'EEXIST') rmSync(candidate, { force: true });
    throw error;
  }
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
const promptLength = (messages) => messages?.reduce((total, message) => total + message.content.length, 0) ?? null;

/** Rapor senaryoları: haftalık 50 görevli (ek kaynaklı) ve aylık 64 görevli (yalnızca Rota, önceki dönemle karşılaştırmalı). */
const SCENARIOS = Object.freeze({ haftalik: 'haftalik-ekip-raporu', aylik: 'aylik-ekip-raporu' });

async function scenarioOf(kind = 'haftalik') {
  const weekly = await import('../test/helpers/weeklyTeamReportScenario.mjs');
  if (kind === 'haftalik') {
    return { tur: kind, ledger: weekly.WEEKLY_TEAM_LEDGER, leader: weekly.WEEKLY_TEAM_LEADER, now: weekly.WEEKLY_TEAM_NOW,
      seed: () => weekly.weeklyTeamReportSeed(), config: (options) => weekly.weeklyTeamReportConfig(options), evaluate: weekly.evaluateWeeklyTeamDraft, sources: true };
  }
  const monthly = await import('../test/helpers/monthlyTeamReportScenario.mjs');
  return { tur: kind, ledger: monthly.MONTHLY_TEAM_LEDGER, leader: monthly.MONTHLY_TEAM_LEADER, now: monthly.MONTHLY_TEAM_NOW,
    seed: () => monthly.monthlyTeamReportSeed(),
    config: ({ ayrinti, bilesenler }) => monthly.monthlyTeamReportConfig({ ayrinti, bilesenler }), evaluate: monthly.evaluateMonthlyTeamDraft, sources: false };
}

async function ledgerIdentity(kind = 'haftalik') {
  const { ledger } = await scenarioOf(kind);
  return { kiyas: ledger.kiyas, cetvel_surumu: ledger.surum, cetvel_ozeti: sha256(canonicalJson(ledger)) };
}

/** Köprü önceki defter harcamasını denetler, ilk çağrının önbelleksiz girdisi dönüşte ölçülür. */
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
    let failure = null;
    const rememberFailure = (error) => { failure ??= failureOf(error); };
    child.on('error', rememberFailure);
    child.stdin.on('error', rememberFailure);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => { out += chunk; });
    child.stderr.resume();
    child.once('close', (code) => {
      const line = out.trim().split('\n').filter(Boolean).at(-1);
      let parsed = null;
      try { parsed = line ? JSON.parse(line) : null; } catch { parsed = null; }
      resolve({ code, parsed, failure, sure_ms: Math.round(performance.now() - started) });
    });
    child.stdin.end(JSON.stringify(payload));
  });
}

function ledgerRows(file) {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => {
    try {
      const row = JSON.parse(line);
      return row && Object.getPrototypeOf(row) === Object.prototype ? row : null;
    } catch {
      return null;
    }
  });
}

/** Köprü defterinden kullanım özeti: yer ayırma satırları sayılmaz; düşünme belirteçleri çıktı ayrıntısından okunur. */
function usageSummary(allRows, budget) {
  const rows = allRows.filter((row) => row && !row.reserved);
  const reservations = allRows.filter((row) => row?.reserved);
  const incomplete = allRows.includes(null)
    || reservations.some((row) => row.callId && !rows.some((item) => item.callId === row.callId))
    || reservations.filter((row) => !row.callId).length > rows.filter((row) => !row.callId).length;
  const sum = (read) => {
    const values = rows.map(read);
    const measured = values.filter((value) => Number.isSafeInteger(value) && value >= 0);
    const known = measured.reduce((total, value) => total + value, 0);
    return { known, total: !incomplete && measured.length && measured.length === values.length ? known : null };
  };
  // Köprü yalnızca başlatılamayan süreçte sıfır girdiyi doğrular. Süre aşımındaki boş yanıt ölçüm değildir.
  const calls = sum((row) => row.apiCalls === 0 && row.usage?.input_tokens !== 0 ? null : row.apiCalls);
  const tokens = {
    input_tokens: sum((row) => row.usage?.input_tokens),
    cache_creation_input_tokens: sum((row) => row.usage?.cache_creation_input_tokens),
    cache_read_input_tokens: sum((row) => row.usage?.cache_read_input_tokens),
    output_tokens: sum((row) => row.usage?.output_tokens),
    thinking_tokens: sum((row) => row.usage?.output_tokens_details?.thinking_tokens)
  };
  const usage = {
    saglayici_api_istegi: calls.total,
    kopru_cagrisi: incomplete ? null : rows.length,
    gozlenen_modeller: [...new Set(rows.flatMap((row) => row.models ?? []))],
    dusunme: [...new Set(rows.map((row) => row.thinking).filter(Boolean))],
    kullanim: Object.fromEntries(Object.entries(tokens).map(([key, { total }]) => [key, total])),
    hatalar: rows.filter((row) => row.error).map((row) => row.error)
  };
  // Bilinen alt toplam aşımı kanıtlayabilir. Eksik ölçümün toplamı kayıtta boş kalır.
  const exceeded = exceedsBudget(calls.known, tokens.input_tokens.known + tokens.cache_creation_input_tokens.known,
    tokens.output_tokens.known, budget);
  return { usage, budgetResult: exceeded ? 'asildi' : budgetStatus(usage, budget) };
}

function readLedgerUsage(file, budget) {
  try {
    const rows = ledgerRows(file);
    const summary = usageSummary(rows, budget);
    if (rows.includes(null) && summary.budgetResult !== 'asildi') throw new Error('Köprü defteri eksik satır içeriyor.');
    return summary;
  } catch (cause) {
    throw Object.assign(new Error('Köprü defteri okunamadı.', { cause }), { code: 'KIYAS_BUTCE_OLCULEMEDI' });
  }
}

function exceedsBudget(calls, uncached, output, budget) {
  return calls > budget.saglayici_istegi || uncached > budget.onbelleksiz_girdi || output > budget.cikti_dusunme_dahil;
}

/** Çağrı sonrasında ölçümü sınırlarla karşılaştırır; harcanmış belirteçleri geri almaz. */
function budgetStatus(usage, budget) {
  const { input_tokens, cache_creation_input_tokens, output_tokens } = usage?.kullanim ?? {};
  const calls = usage?.saglayici_api_istegi;
  const uncachedParts = [input_tokens, cache_creation_input_tokens];
  const measured = (value) => Number.isSafeInteger(value) && value >= 0;
  const uncached = uncachedParts.reduce((total, value) => total + (measured(value) ? value : 0), 0);
  if (exceedsBudget(measured(calls) ? calls : 0, uncached, measured(output_tokens) ? output_tokens : 0, budget)) return 'asildi';
  return [calls, ...uncachedParts, output_tokens].every(measured) ? 'uygun' : 'olculemedi';
}

function originalBudgetStatus(original, ledgerFile, budget) {
  const measuredStatus = budgetStatus(original, budget);
  if (original?.butce_durumu === 'asildi' || measuredStatus === 'asildi') return 'asildi';
  let ledgerUsage;
  let ledgerStatus;
  try {
    ({ usage: ledgerUsage, budgetResult: ledgerStatus } = readLedgerUsage(ledgerFile, budget));
  } catch {
    return 'olculemedi';
  }
  if (ledgerStatus === 'asildi') return 'asildi';
  if (original?.butce_durumu !== 'uygun' || measuredStatus !== 'uygun' || ledgerStatus !== 'uygun'
    || original.saglayici_api_istegi !== budget.saglayici_istegi
    || ledgerUsage.saglayici_api_istegi !== original.saglayici_api_istegi
    || ['input_tokens', 'cache_creation_input_tokens', 'output_tokens'].some((key) => ledgerUsage.kullanim[key] !== original.kullanim[key])) {
    return 'olculemedi';
  }
  return 'uygun';
}

const BUDGET_ERRORS = Object.freeze({ asildi: 'Kıyas bütçesi aşıldı.', olculemedi: 'Kıyas bütçesi eksik kullanım verisiyle doğrulanamadı.' });

function requireBudget(status) {
  if (status === 'uygun') return;
  if (status === 'asildi') throw Object.assign(new Error(BUDGET_ERRORS.asildi), { code: 'KIYAS_BUTCE_ASIMI' });
  throw Object.assign(new Error(BUDGET_ERRORS.olculemedi), { code: 'KIYAS_BUTCE_OLCULEMEDI' });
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
  const recordPath = path.join(dir, 'belge-uretimi.json');
  const { WEEKLY_TEAM_LEDGER: ledger, documentTextProblems, extractedDocumentProblems } = await import('../test/helpers/weeklyTeamReportScenario.mjs');
  const { registerServerOnlyShim } = await import('../test/helpers/serverOnlyShim.mjs');
  registerServerOnlyShim();
  const { throwIfAbnormalFinishReason } = await import('../src/server/ai/report/reportWriter.js');
  const messages = await documentPrompt(ledger);
  const budget = KIYAS_BUTCELERI.belgeler;
  reserveLiveRecord(dir, 'belgeler', [ledgerFile, path.join(dir, 'belge-ham-yanit.txt'), recordPath]);
  const result = await runAdapter({ messages, tools: [], toolChoice: 'none', maxOutputTokens: budget.cikti_dusunme_dahil }, { ledger: ledgerFile, budget });
  const raw = typeof result.parsed?.text === 'string' ? result.parsed.text : '';
  let usage = null;
  let budgetResult = 'olculemedi';
  const problems = [];
  try {
    ({ usage, budgetResult } = readLedgerUsage(ledgerFile, budget));
  } catch (error) {
    problems.push(error.message);
  }
  if (budgetResult !== 'uygun') problems.push(BUDGET_ERRORS[budgetResult]);
  try {
    publishFile(path.join(dir, 'belge-ham-yanit.txt'), raw);
  } catch (error) {
    problems.push(`Ham belge yanıtı yazılamadı: ${failureOf(error).ileti}`);
  }
  let documents = null;
  try { documents = JSON.parse(raw); } catch { documents = null; }
  problems.push(...(documents ? documentTextProblems(documents, ledger) : ['JSON ayrıştırılamadı']));
  if (result.failure || result.code !== 0 || !result.parsed || result.parsed.error) {
    const cause = result.failure?.kod ?? result.parsed?.error;
    problems.push(cause ? `Sağlayıcı belge çağrısı başarısız oldu (${cause}).` : 'Sağlayıcı belge çağrısı başarısız oldu.');
  }
  try {
    throwIfAbnormalFinishReason(result.parsed?.finishReason);
  } catch (error) {
    problems.push(error.details.reason);
  }
  if (!problems.length) {
    try {
      const extracted = await withScenario(() => { throw new Error('Belge doğrulamasında model çağrısı beklenmiyor.'); },
        async (context) => {
          const { findSourceSession } = await import('../src/server/ai/report/reportSourceStore.js');
          const { oturum, ekBilgi } = await openSources(context, { belgeler: documents });
          const { session } = findSourceSession(oturum, context.scenario.WEEKLY_TEAM_LEADER, context.deps.now().getTime());
          return extractedDocumentProblems(ekBilgi, session.belgeler, ledger);
        });
      problems.push(...extracted);
    } catch (error) {
      problems.push(`Belge yükleme doğrulaması: ${error.code ?? error.message}`);
    }
  }
  const record = {
    kip: 'belgeler', model: MODEL, efor: EFFORT, butce: budget, butce_durumu: budgetResult, sure_ms: result.sure_ms, cikis_kodu: result.code,
    ...(result.failure ? { kopru_hatasi: result.failure } : {}),
    bitis_nedeni: result.parsed?.finishReason ?? null, istem_ozeti: sha256(JSON.stringify(messages)), yanit_ozeti: sha256(raw), ...usage, sorunlar: problems
  };
  const publishRecord = () => publishFile(recordPath, `${JSON.stringify(record, null, 2)}\n`);
  if (!problems.length) {
    const fixture = {
      veri: 'sentetik',
      aciklama: 'Destek belgelerinin Türkçe metni; tek Haiku çağrısıyla üretildi, belirlenimci yardımcılarla DOCX/PDF/XLSX olarak basılır. XLSX sayıları cetvelden gelir.',
      uretim: { model: MODEL, efor: EFFORT, tarih: new Date().toISOString().slice(0, 10), saglayici_api_istegi: usage.saglayici_api_istegi, kullanim: usage.kullanim, sure_ms: result.sure_ms, istem_ozeti: record.istem_ozeti, yanit_ozeti: record.yanit_ozeti },
      belgeler: documents
    };
    // Yeni fikstür ancak bu çağrının üretim kaydı yazıldıktan sonra etkinleşir.
    record.fikstur_yayimlandi = true;
    publishRecord();
    try {
      publishFile(TEXTS_PATH, `${JSON.stringify(fixture, null, 2)}\n`);
    } catch (error) {
      problems.push(`Belge fikstürü yayımlanamadı: ${failureOf(error).ileti}`);
    }
  }
  if (problems.length) {
    record.fikstur_yayimlandi = false;
    process.stderr.write(`Belge üretimi reddedildi (yeniden denenmez): ${problems.join('; ')}\n`);
    publishRecord();
    process.exitCode = 1;
    return;
  }
  process.stdout.write(`${JSON.stringify(record, null, 2)}\n`);
}

// ---------------------------------------------------------------------------------------------------------------------
// Rapor koşusu, yeniden oynatma ve taban çizgisi
// ---------------------------------------------------------------------------------------------------------------------

async function withScenario(respond, work, kind = 'haftalik') {
  const { registerServerOnlyShim } = await import('../test/helpers/serverOnlyShim.mjs');
  registerServerOnlyShim();
  const harness = await import('../test/helpers/executiveStudioHarness.mjs');
  const scenario = await import('../test/helpers/weeklyTeamReportScenario.mjs');
  const sources = await import('../src/server/ai/report/reportSourceService.js');
  const { writeExecutiveReportDraft } = await import('../src/server/ai/report/reportWriter.js');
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
  const senaryo = await scenarioOf(kind);
  resetSourceStoreForTests();
  try {
    return await harness.withStudioStack({ sicil: senaryo.leader, seed: senaryo.seed(), gateway, now: senaryo.now }, async (context) => {
      // Kıyas tek yazım çağrısını ölçer; üretimdeki yeniden yazım ham yanıtı ve bütçeyi karıştırırdı.
      const writeDraft = (options) => writeExecutiveReportDraft({ ...options, rewriteUnreadable: false });
      const deps = { ...context.deps, writeDraft, sourcesFlag: () => true };
      const sourceDeps = { readConfig: deps.readConfig, studioFlag: deps.studioFlag, sourcesFlag: () => true, now: deps.now };
      return work({ ...context, deps, sourceDeps, scenario, senaryo, sources, gateway });
    });
  } finally {
    resetSourceStoreForTests();
  }
}

async function openSources({ scenario, sources, sourceDeps }, texts) {
  const { files, ekBilgi } = scenario.weeklyTeamReportSources({ texts });
  let view = (await sources.createReportSourceSession({ deps: sourceDeps })).kaynakOturumu;
  for (const file of files) {
    view = (await sources.uploadReportSource({ sessionId: view.oturum, deps: sourceDeps, readBody: async () => ({ ad: file.ad, icerik: file.icerik.toString('base64') }) })).kaynakOturumu;
  }
  return { oturum: view.oturum, ekBilgi, belgeler: view.belgeler.map((item) => ({ kimlik: item.kimlik, ad: item.ad })) };
}

export function anlatiHedefi(plan) {
  const toplam = plan.ayrinti.toplam_sozcuk_araligi;
  return [0, 1].map((side) => {
    const bolumler = plan.bolumler.reduce((sum, section) => sum + (section.sozcuk_araligi?.[side] ?? 0), 0);
    return side === 0 ? Math.max(bolumler, toplam[side]) : Math.min(bolumler, toplam[side]);
  });
}

async function reportRun(options, mode) {
  const dir = recordDir(options.kayit);
  const rawPath = path.join(dir, 'ham-yanit.json');
  const ledgerFile = path.join(dir, 'kosu-koprusu-defteri.jsonl');
  const recordPath = path.join(dir, `${mode}-olcumu.json`);
  let reserved = false;
  const budget = KIYAS_BUTCELERI.kosu;
  const started = performance.now();
  let identity = null;
  let live = null;
  let usage = null;
  let budgetResult = null;
  let responseText = null;
  let detail = null;
  let componentsEnabled = options.bilesenler === 'acik';
  let kind = options.senaryo ?? 'haftalik';
  let replay = null;
  let replayFailure = null;
  let originalBudget = null;
  let originalPrompt = null;
  let promptVerified = null;
  if (mode === 'kosu') {
    identity = await ledgerIdentity(kind);
    detail = options.ayrinti ?? (await scenarioOf(kind)).ledger.rapor.ayrinti;
  } else {
    let original = null;
    try {
      original = JSON.parse(readFileSync(path.join(dir, 'kosu-olcumu.json'), 'utf8'));
    } catch { /* Eksik kayıt doğrulanamaz, ancak defter bilinen bir aşımı gösterebilir. */ }
    originalBudget = originalBudgetStatus(original, ledgerFile, budget);
    try {
      kind = original?.senaryo ?? 'haftalik';
      if (!['haftalik', 'aylik'].includes(kind) || (options.senaryo !== undefined && options.senaryo !== kind)) {
        throw Object.assign(new Error('Seçilen senaryo özgün koşuyla uyuşmuyor.'), { code: 'KIYAS_SENARYO_UYUSMAZ' });
      }
      identity = await ledgerIdentity(kind);
      if (!existsSync(rawPath)) throw new Error('Yeniden oynatılacak ham yanıt yok.');
      replay = JSON.parse(readFileSync(rawPath, 'utf8'));
      responseText = replay.text;
      if (originalBudget === 'asildi') requireBudget(originalBudget);
      detail = replay.ayrinti ?? original?.ayrinti ?? null;
      if (!REPORT_DETAIL_LEVELS.includes(detail)) {
        throw Object.assign(new Error('Özgün koşunun ayrıntı düzeyi kayıtlı değil; eşdeğer oynatma doğrulanamaz.'), { code: 'KIYAS_AYRINTI_BILINMIYOR' });
      }
      if ((original?.ayrinti !== undefined && original.ayrinti !== detail)
        || (options.ayrinti !== undefined && options.ayrinti !== detail)) {
        throw Object.assign(new Error('Seçilen ayrıntı düzeyi özgün koşuyla uyuşmuyor.'), { code: 'KIYAS_AYRINTI_UYUSMAZ' });
      }
      const recordedComponents = Object.hasOwn(original ?? {}, 'bilesen');
      if ((replay.bilesenler !== undefined && replay.bilesenler !== recordedComponents)
        || (options.bilesenler !== undefined && componentsEnabled !== recordedComponents)) {
        throw Object.assign(new Error('Bileşen kipi özgün koşuyla uyuşmuyor.'), { code: 'KIYAS_BILESEN_UYUSMAZ' });
      }
      componentsEnabled = recordedComponents;
      requireBudget(originalBudget);
      if (original.kip !== 'kosu' || Object.keys(identity).some((key) => original[key] !== identity[key])) {
        throw Object.assign(new Error('Özgün koşunun kıyas veya cetvel kimliği uyuşmuyor.'), { code: 'KIYAS_KIMLIK_UYUSMAZ' });
      }
      if (typeof responseText !== 'string' || original.yanit_ozeti !== sha256(responseText)
        || (replay.finishReason ?? null) !== original.bitis_nedeni) {
        throw Object.assign(new Error('Ham yanıt özgün koşunun yanıt özetiyle uyuşmuyor.'), { code: 'KIYAS_YANIT_UYUSMAZ' });
      }
      const approval = original.onay;
      const expectedReview = approval?.ilk_deneme === 'STUDIO_CLAIMS_UNRESOLVED' && approval.sonuc?.durum === 'onay_engeli';
      if (original.sonuc !== 'gecerli_taslak' || !original.olcum || !original.istem_ozeti
        || !(expectedReview || approval?.sonuc?.durum === 'onaylandi_indirildi')) {
        throw Object.assign(new Error('Özgün koşunun tamamlanmış kabul kaydı doğrulanamadı.'), { code: 'KIYAS_OZGUN_KOSU_EKSIK' });
      }
      originalPrompt = original.istem_ozeti;
    } catch (error) {
      replayFailure = failureOf(error);
    }
  }
  const respond = async (request) => {
    const promptDigest = sha256(JSON.stringify(request.messages));
    if (mode === 'oynat') {
      promptVerified = originalPrompt === promptDigest && (replay.istem_ozeti ?? originalPrompt) === originalPrompt;
      if (!promptVerified) {
        throw Object.assign(new Error('Yeniden kurulan istem özgün koşunun istemiyle uyuşmuyor.'), { code: 'KIYAS_ISTEM_UYUSMAZ' });
      }
      return { text: responseText, finishReason: replay.finishReason, usage: { promptTokens: 0, completionTokens: 0 } };
    }
    reserveLiveRecord(dir, mode, [rawPath, ledgerFile, recordPath, ...Object.values(SCENARIOS).map((name) => path.join(dir, `${name}-kosu.docx`))]);
    reserved = true;
    const result = await runAdapter({ messages: request.messages, tools: [], toolChoice: 'none', maxOutputTokens: request.maxOutputTokens }, { ledger: ledgerFile, budget });
    live = { ...result, istenen_cikti_siniri: request.maxOutputTokens };
    const text = typeof result.parsed?.text === 'string' ? result.parsed.text : '';
    responseText = text;
    budgetResult = 'olculemedi';
    let evidenceFailure = null;
    try {
      ({ usage, budgetResult } = readLedgerUsage(ledgerFile, budget));
    } catch (error) {
      evidenceFailure = error;
    }
    try {
      publishFile(rawPath, `${JSON.stringify({ text, finishReason: result.parsed?.finishReason ?? null, models: result.parsed?.models ?? [], usage: result.parsed?.usage ?? null, ayrinti: detail, bilesenler: componentsEnabled, istem_ozeti: promptDigest }, null, 2)}\n`);
    } catch (error) {
      evidenceFailure = error;
    }
    if (result.failure) {
      throw Object.assign(new Error('Sağlayıcı köprüsü çalıştırılamadı.'), { code: 'KIYAS_KOPRU_HATASI', details: result.failure });
    }
    if (result.parsed?.error) {
      throw Object.assign(new Error('Sağlayıcı köprüsü başarısız oldu.'), { code: result.parsed.error });
    }
    if (result.code !== 0 || !result.parsed) {
      const { AiError } = await import('../src/server/ai/aiErrors.js');
      const { AI_ERROR_CODES } = await import('../src/domain/ai/aiErrorCatalog.js');
      throw new AiError(AI_ERROR_CODES.AI_PROVIDER_UNAVAILABLE);
    }
    if (evidenceFailure) throw evidenceFailure;
    requireBudget(budgetResult);
    return { text, finishReason: result.parsed.finishReason === 'stop' || result.parsed.finishReason === 'end_turn' ? 'stop' : result.parsed.finishReason, usage: { promptTokens: result.parsed.usage?.input_tokens ?? 0, completionTokens: result.parsed.usage?.output_tokens ?? 0 }, models: result.parsed.models ?? [] };
  };
  let replayOutputDir = null;
  const outputName = `${SCENARIOS[kind]}-${mode}.docx`;
  const outcome = replayFailure ? { failure: replayFailure, promptDigest: null, metrics: null } : await withScenario(respond, async ({ deps, sourceDeps, scenario, senaryo, sources, gateway }) => {
    const svc = await import('../src/server/ai/report/reportStudioService.js');
    const { findStudioDraft } = await import('../src/server/ai/report/reportStudioStore.js');
    let view = null;
    let failure = null;
    try {
      const session = senaryo.sources ? await openSources({ scenario, sources, sourceDeps }) : null;
      const config = senaryo.config({ ayrinti: detail, ...(componentsEnabled ? { bilesenler: { bolumler: [] } } : {}) });
      view = await svc.generateStudioDraft({ deps, body: { yapilandirma: config, ...(session ? { kaynaklar: { oturum: session.oturum, ekBilgi: session.ekBilgi } } : {}) } });
    } catch (error) {
      if (mode === 'kosu' && !reserved) throw error;
      failure = failureOf(error);
    }
    const messages = gateway.calls[0]?.messages;
    const promptDigest = messages ? sha256(JSON.stringify(messages)) : null;
    const promptChars = promptLength(messages);
    if (!view) return { failure, promptDigest, promptChars, metrics: null };
    const entry = findStudioDraft(view.kimlik, senaryo.leader, deps.now().getTime()).entry;
    const flags = (entry.sorunlar ?? []).map((issue) => issue.kimlik);
    const approval = { ilk_deneme: null, yonetici_karari: null, sonuc: null };
    // Word belgesi yalnızca onaydan sonra dışa aktarılır; onay engelinde metin yoktur ve Word ölçümü `null` kalır.
    let docxText = null;
    let current = null;
    const approve = () => svc.approveStudioDraft({ draftId: current.kimlik, deps, body: { surum: current.surum, incelemeSurumu: current.incelemeSurumu, beyan: true } });
    let approved = null;
    try {
      current = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: view.surum, incelemeSurumu: view.incelemeSurumu,
        inceleme: view.belge.bolumler.filter((section) => section.bloklar.length).map((section) => ({ bolum: section.kimlik, incelendi: true })) } });
      approved = await approve();
      approval.ilk_deneme = 'onaylandi';
    } catch (error) {
      if (current) approval.ilk_deneme = error.code ?? 'hata';
      // İşaretli ifadeler yalnızca açık yönetici kararıyla kapanır: kabul operatörü `--yonetici-karari korundu` ile her
      // işaret için kararını açıkça verirse kaydedilir; kendiliğinden kapatma yapılmaz.
      if (approval.ilk_deneme !== 'STUDIO_CLAIMS_UNRESOLVED') {
        failure = failureOf(error);
      } else if (options['yonetici-karari'] === 'korundu' && flags.length) {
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
      try {
        const exported = await svc.exportStudioDraft({ draftId: current.kimlik, deps, body: { surum: approved.surum, incelemeSurumu: approved.incelemeSurumu } });
        const buffer = Buffer.from(exported.buffer ?? []);
        const text = await scenario.weeklyWordText(buffer);
        if (mode === 'oynat') replayOutputDir = mkdtempSync(path.join(dir, 'oynatma-belgesi-'));
        const output = path.join(replayOutputDir ?? dir, outputName);
        publishFile(output, buffer);
        docxText = text;
        approval.sonuc = { durum: 'onaylandi_indirildi', bayt: buffer.length, dosya: path.relative(dir, output) };
      } catch (error) {
        failure = failureOf(error);
        approval.sonuc = { durum: 'onaylandi_indirilemedi', dosya: null };
      }
    } else approval.sonuc = { durum: failure ? 'onay_hatasi' : 'onay_engeli', dosya: null };
    const metrics = senaryo.evaluate(entry, { messages, docxText });
    // 4I-E3B/C bileşen özeti: yalnızca tür, kimlik ve kapalı sorun kodları; içerik ve ham model yükü kayda girmez.
    const components = view.kompozisyon?.sema === '4i-kompozisyon-3' ? {
      sayi: view.kompozisyon.bolumler.flatMap((section) => section.bloklar).filter((block) => block.icerik === 'bilesen').length,
      bilesenler: view.kompozisyon.bolumler.flatMap((section) => section.bloklar.filter((block) => block.icerik === 'bilesen').map((block) => block.kimlik)),
      // Grafik türü kapalı sözlükten gelir (REPORT_CHART_KINDS); başlık ve etiketler kayda girmez.
      grafikler: view.kompozisyon.bolumler.flatMap((section) => section.bloklar.filter((block) => block.icerik === 'bilesen' && block.tur === 'grafik')
        .map((block) => ({ kimlik: block.kimlik, cizim: block.veri?.cizim ?? null }))),
      sorunlar: (entry.sorunlar ?? []).filter((issue) => issue.tur === 'bilesen').map((issue) => ({ bolum: issue.bolum, tur: issue.bilesenTuru, kod: issue.kod }))
    } : null;
    // Son kabul kapısı: anlatı uzunluğu bileşenlerden ve sunucu tablolarından ayrı ölçülür; hedef, yazara giden bölüm
    // aralıkları toplamı ile genel sözcük aralığının kesişimidir.
    const plan = messages?.[1] ? JSON.parse(messages[1].content.slice(messages[1].content.indexOf('\n{') + 1)) : null;
    const words = Object.fromEntries(view.belge.bolumler.map((section) => [section.kimlik, richTextWordCount(section)]));
    const narrative = {
      toplam: Object.values(words).reduce((sum, value) => sum + value, 0), bolumler: words,
      hedef: plan ? anlatiHedefi(plan) : null
    };
    return { failure, promptDigest, promptChars, metrics, approval, flags: (entry.sorunlar ?? []).filter((issue) => issue.tur !== 'bilesen').length, kimlik: view.kimlik, components, narrative };
  }, kind);
  const record = {
    ...identity,
    kip: mode, model: mode === 'kosu' ? MODEL : null, efor: mode === 'kosu' ? EFFORT : null, butce: mode === 'kosu' ? budget : null,
    ...(kind === 'haftalik' ? {} : { senaryo: kind }), ayrinti: detail, sure_ms: Math.round(performance.now() - started),
    istenen_cikti_siniri: live?.istenen_cikti_siniri ?? null, kopru_sure_ms: live?.sure_ms ?? null,
    bitis_nedeni: live?.parsed?.finishReason ?? replay?.finishReason ?? null, istem_ozeti: outcome.promptDigest, istem_karakteri: outcome.promptChars ?? null,
    ...(mode === 'kosu' ? { butce_durumu: budgetResult } : { ozgun_butce_durumu: originalBudget,
      ozgun_istem_dogrulandi: promptVerified }),
    yanit_ozeti: typeof responseText === 'string' ? sha256(responseText) : null,
    ...(usage ?? {}), sonuc: outcome.failure ? 'reddedildi' : 'gecerli_taslak', neden: outcome.failure, onay: outcome.approval ?? null,
    isaretli_iddia: outcome.flags ?? null, anlati_sozcugu: outcome.narrative ?? null,
    ...(componentsEnabled ? { bilesen: outcome.components ?? null } : {}), olcum: outcome.metrics
  };
  let writeFailure = null;
  try {
    publishFile(recordPath, `${JSON.stringify(record, null, 2)}\n`);
  } catch (error) {
    writeFailure = failureOf(error);
    process.stderr.write(`Ölçüm kaydı yazılamadı: ${writeFailure.ileti}\n`);
  }
  if (replayOutputDir && (writeFailure || outcome.failure)) {
    try {
      rmSync(path.join(replayOutputDir, outputName), { force: true });
      rmdirSync(replayOutputDir);
    } catch (error) {
      process.stderr.write(`Uyarı: Bu oynatmanın Word çıktısı temizlenemedi: ${failureOf(error).ileti}\n`);
    }
  }
  try {
    appendFileSync(path.join(dir, 'kosular.jsonl'), `${JSON.stringify({
      at: new Date().toISOString(), kip: mode, sonuc: writeFailure ? 'reddedildi' : record.sonuc,
      ...(writeFailure ? { kayit_hatasi: writeFailure } : {})
    })}\n`);
  } catch (error) {
    process.stderr.write(`Uyarı: Yardımcı koşu özeti yazılamadı: ${failureOf(error).ileti}\n`);
  }
  if (!writeFailure) process.stdout.write(`${JSON.stringify(record, null, 2)}\n`);
  if (outcome.failure || writeFailure) process.exitCode = 1;
}

async function baseline(options) {
  const dir = recordDir(options.kayit);
  const { WEEKLY_TEAM_LEDGER } = await import('../test/helpers/weeklyTeamReportScenario.mjs');
  const detail = options.ayrinti ?? WEEKLY_TEAM_LEDGER.rapor.ayrinti;
  const results = { ...await ledgerIdentity(), ayrinti: detail };
  for (const [label, withSources] of [['yalniz_rota', false], ['kaynakli', true]]) {
    const respond = async (request) => {
      const { writerResponseFor } = await import('../test/helpers/executiveStudioHarness.mjs');
      return { text: writerResponseFor(request.messages), finishReason: 'stop', usage: { promptTokens: 0, completionTokens: 0 } };
    };
    results[label] = await withScenario(respond, async ({ deps, sourceDeps, scenario, sources, gateway }) => {
      const svc = await import('../src/server/ai/report/reportStudioService.js');
      const { findStudioDraft } = await import('../src/server/ai/report/reportStudioStore.js');
      const body = { yapilandirma: scenario.weeklyTeamReportConfig({ ayrinti: detail, haricBelgeler: withSources ? ['Y4'] : [] }) };
      if (withSources) {
        const session = await openSources({ scenario, sources, sourceDeps });
        body.kaynaklar = { oturum: session.oturum, ekBilgi: session.ekBilgi };
      }
      const view = await svc.generateStudioDraft({ deps, body });
      const entry = findStudioDraft(view.kimlik, scenario.WEEKLY_TEAM_LEADER, deps.now().getTime()).entry;
      const messages = gateway.calls[0].messages;
      const metrics = scenario.evaluateWeeklyTeamDraft(entry, { messages });
      return {
        istem_karakteri: promptLength(messages),
        ileti_sayisi: messages.length,
        kanit_paketi: entry.evidencePackage.tamlik,
        olcum: {
          kapsamda_uygun: metrics.kapsamda_uygun,
          modele_giden_gorev: metrics.modele_giden_gorev,
          disarida_kalan_gorev: metrics.disarida_kalan_gorev,
          paket_gorev_kimligi: metrics.paket_gorev_kimligi,
          paket_gorev_kimlikleri: metrics.paket_gorev_kimlikleri,
          negatif_iz_iletide: metrics.negatif_iz_iletide,
          negatif_baslik_iletide: metrics.negatif_baslik_iletide
        }
      };
    });
  }
  publishFile(path.join(dir, `taban-${detail}-olcumu.json`), `${JSON.stringify(results, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(results, null, 2)}\n`);
}

// ---------------------------------------------------------------------------------------------------------------------
// 4I-E4B canlı dönüşüm nitelendirmesi
// ---------------------------------------------------------------------------------------------------------------------

const TRANSFORM_STEPS = Object.freeze(['uretim', 'maddele', 'sentez']);
const stepLedger = (dir, step) => path.join(dir, `donusum-${step}-defteri.jsonl`);
const stepResponse = (dir, step) => path.join(dir, `donusum-${step}-ham-yanit.json`);
const wordCount = (blocks) => richTextWordCount({ bloklar: blocks.map((block) => block.parcalar ? block : { parcalar: [{ metin: block.metin }] }) });
const numbersIn = (text) => [...new Set(text.replaceAll('−', '-').match(/(?:(?<![\p{L}\p{N}])-)?\p{Nd}+(?:[.,]\p{Nd}+|[ \t\u00a0\u202f]\p{Nd}{3}(?!\p{Nd}))*/gu) ?? [])];
const blockPlain = (block) => block.metin ?? (block.parcalar ?? []).map(({ metin }) => metin).join('');

/**
 * Bütün adım defterlerinde ölçülen sağlayıcı isteği toplamı; ölçülemeyen satır ya da tamamlama satırı olmayan yer
 * ayırma (ör. köprü ayırmadan sonra sonlandırıldı) varsa `null` (sınır doldu sayılır). Yer ayırma ile tamamlama
 * `callId` üzerinden eşlenir; yalnızca tamamlama satırları sayılır, böylece bir çağrı iki kez sayılmaz.
 */
function transformRequestsUsed(dir, steps) {
  let total = 0;
  for (const step of TRANSFORM_STEPS) {
    const rows = ledgerRows(stepLedger(dir, step));
    if (!rows.length && !steps[step].istem_ozeti) continue;
    const { usage } = usageSummary(rows, steps[step].butce ?? KIYAS_BUTCELERI.donusum);
    if (usage.saglayici_api_istegi === null) return null;
    total += usage.saglayici_api_istegi;
  }
  return total;
}

/**
 * Madde dönüşümünün hedefi (model çağrısı olmadan, belge sırasıyla): önce aynı bölümdeki iki komşu dolu paragraf; yoksa
 * birden çok cümleli ilk paragraf; o da yoksa ilk dolu paragraf.
 */
function paragraphTarget(document) {
  const paragraphs = document.bolumler.flatMap((section) => section.bloklar.map((block, index) => ({ section, block, index })))
    .filter(({ block }) => block.tur === 'paragraf' && blockPlain(block).trim());
  const freeChars = reportTransformFreeChars(document);
  const fits = ({ section, index }, count) => !reportTransformTarget(section.bloklar, { ilk: index, son: index + count - 1 }, section.bilesenler, freeChars).problem('maddele');
  const pair = paragraphs.find((item, position) => paragraphs[position + 1]?.section === item.section
    && paragraphs[position + 1].index === item.index + 1 && fits(item, 2));
  const single = pair ? null : paragraphs.find((item) => blockPlain(item.block).split(/(?<=[.!?])\s+/u).filter(Boolean).length > 1 && fits(item, 1))
    ?? paragraphs.find((item) => fits(item, 1));
  const chosen = pair ?? single;
  return chosen ? { bolum: chosen.section.kimlik, ilk: chosen.index, son: pair ? chosen.index + 1 : chosen.index } : null;
}

/**
 * Önerinin içeriksiz ölçümü: blok türleri, sözcük sayısı ve istem iletilerinde (bölüm metni, kanıt ve izinli ek
 * kaynak) geçmeyen sayılar. Sayılar bütün belirteç olarak karşılaştırılır: istemdeki `2026`, öneride yeni olan `202`
 * sayısını örtmez. Ölçüm kayıt içindir; öneriyi kabul ya da reddetmez.
 */
export function proposalMeasure(proposal, beforeBlocks, messages) {
  const after = proposal.oneri.bloklar ?? [];
  // Sistem ve çıktı kuralları olgu değildir. Son ileti yalnız hedef blokları ve komşu metni taşır.
  const facts = messages.slice(2, -1).flatMap(({ content }) => {
    const data = JSON.parse(content.slice(content.indexOf('\n{') + 1));
    return data.kanitlar?.map(({ id, gorev_kaniti, bagimliliklar, ...record }) => {
      if (bagimliliklar) {
        const { oncul, ardil, ...counts } = bagimliliklar;
        record.bagimliliklar = counts;
      }
      return JSON.stringify(record);
    })
      ?? data.parcalar.map(({ metin }) => metin);
  });
  const promptNumbers = new Set(numbersIn([...facts, messages.at(-1).content].join('\n')));
  const numbers = numbersIn(after.map(blockPlain).join('\n'));
  const types = {};
  for (const block of after) types[block.tur] = (types[block.tur] ?? 0) + 1;
  return {
    blok_turleri: types,
    blok_sayisi: { once: beforeBlocks.length, sonra: after.length },
    sozcuk: { once: wordCount(beforeBlocks), sonra: wordCount(after) },
    sayi: numbers.length,
    istemde_olmayan_sayi: numbers.filter((value) => !promptNumbers.has(value)).length
  };
}

/** Öneriyi yönetici kabulü gibi uygular: blok aralığı ya da bölüm değişir, bileşen konumları aynı kuralla kayar. */
async function applyProposal(svc, deps, draftId, proposal) {
  const { layoutAfterBlockRangeReplace, layoutAfterNarrativeReplace } = await import('../src/domain/ai/report/reportCompositionEditing.js');
  const current = await svc.readStudioDraft({ draftId, deps });
  const section = current.belge.bolumler.find((item) => item.kimlik === proposal.bolum);
  const proposed = proposal.oneri.bloklar.map(({ tur, metin }) => ({ tur, parcalar: [{ metin }] }));
  const range = proposal.bloklar ?? null;
  const bloklar = range ? [...section.bloklar.slice(0, range.ilk), ...proposed, ...section.bloklar.slice(range.son + 1)] : proposed;
  const bilesenler = section.bilesenler && (range ? layoutAfterBlockRangeReplace(section.bilesenler, range, proposed.length, bloklar)
    : layoutAfterNarrativeReplace(section.bilesenler, proposed));
  const belge = { ...current.belge, bolumler: current.belge.bolumler.map((item) => (item.kimlik === section.kimlik ? { ...item, bloklar, ...(bilesenler ? { bilesenler } : {}) } : item)) };
  const saved = await svc.saveStudioDraft({ draftId, deps, body: { surum: current.surum, belge } });
  return saved.surum > current.surum;
}

async function transformRun(options) {
  const dir = recordDir(options.kayit);
  const recordPath = path.join(dir, 'donusum-olcumu.json');
  // Önceki koşunun izi varsa hiçbir köprü çağrısı yapılmadan durulur: canlı dönüşüm koşusu yinelenmez.
  const files = [recordPath, ...TRANSFORM_STEPS.flatMap((item) => [stepLedger(dir, item), stepResponse(dir, item)])];
  if ([...files, path.join(dir, 'donusum-kayit-ayirmasi')].some((file) => existsSync(file))) {
    throw new Error('Bu kayıt dizininde dönüşüm koşusu için yer ayrılmış; canlı dönüşüm koşusu yinelenmez.');
  }
  const identity = await ledgerIdentity();
  const { WEEKLY_TEAM_LEDGER } = await import('../test/helpers/weeklyTeamReportScenario.mjs');
  const detail = options.ayrinti ?? WEEKLY_TEAM_LEDGER.rapor.ayrinti;
  const total = KIYAS_BUTCELERI.donusumToplam.saglayici_istegi;
  const started = performance.now();
  const steps = Object.fromEntries(TRANSFORM_STEPS.map((step) => [step, { sonuc: 'calismadi' }]));
  // Köprü içindeki gerçek sayı çağrıdan sonra bilinir. Beklenmeyen çoklu istekten sonra canlı adım başlatma.
  let accountingError = null;
  const requestsUsed = () => {
    if (accountingError) return null;
    try {
      return transformRequestsUsed(dir, steps);
    } catch (error) {
      accountingError = failureOf(error);
      return null;
    }
  };
  const canStart = (used) => used !== null && used < total
    && !Object.values(steps).some((record) => record.saglayici_api_istegi > 1 || record.neden?.kod === 'PLANNER_CALL_COUNT_UNEXPECTED');
  let step = null;
  let reserved = false;
  const respond = async (request) => {
    const { writerResponseFor } = await import('../test/helpers/executiveStudioHarness.mjs');
    // Yedek taslak model çağırmaz; yalnızca canlı üretim reddedildiğinde dönüşümlere zemin olur.
    if (step === 'yedek') return { text: writerResponseFor(request.messages), finishReason: 'stop', usage: { promptTokens: 0, completionTokens: 0 } };
    const used = requestsUsed();
    if (!canStart(used)) {
      throw Object.assign(new Error('İstek bütçesi doğrulanamadı veya sınır doldu. Adım başlatılmadı.'), { code: 'KIYAS_TOPLAM_ISTEK_SINIRI', details: { kullanilan: used, sinir: total } });
    }
    if (!reserved) {
      reserveLiveRecord(dir, 'donusum', files);
      reserved = true;
    }
    const budget = step === 'uretim' ? KIYAS_BUTCELERI.kosu : KIYAS_BUTCELERI.donusum;
    const ledger = stepLedger(dir, step);
    const record = steps[step];
    record.butce = budget;
    record.istenen_cikti_siniri = request.maxOutputTokens;
    record.istem_ozeti = sha256(JSON.stringify(request.messages));
    record.istem_karakteri = promptLength(request.messages);
    const result = await runAdapter({ messages: request.messages, tools: [], toolChoice: 'none', maxOutputTokens: request.maxOutputTokens }, { ledger, budget });
    const text = typeof result.parsed?.text === 'string' ? result.parsed.text : '';
    Object.assign(record, { kopru_sure_ms: result.sure_ms, bitis_nedeni: result.parsed?.finishReason ?? null, yanit_ozeti: sha256(text) });
    let evidenceFailure = null;
    try {
      const { usage, budgetResult } = readLedgerUsage(ledger, budget);
      Object.assign(record, usage, { butce_durumu: budgetResult });
    } catch (error) {
      evidenceFailure = error;
      accountingError = failureOf(error.cause ?? error);
      record.butce_durumu = 'olculemedi';
    }
    try {
      publishFile(stepResponse(dir, step), `${JSON.stringify({ text, finishReason: result.parsed?.finishReason ?? null, models: result.parsed?.models ?? [], usage: result.parsed?.usage ?? null, istem_ozeti: record.istem_ozeti }, null, 2)}\n`);
    } catch (error) {
      evidenceFailure ??= error;
    }
    if (result.failure) throw Object.assign(new Error('Sağlayıcı köprüsü çalıştırılamadı.'), { code: 'KIYAS_KOPRU_HATASI', details: result.failure });
    if (result.parsed?.error) throw Object.assign(new Error('Sağlayıcı köprüsü başarısız oldu.'), { code: result.parsed.error });
    if (result.code !== 0 || !result.parsed) {
      const { AiError } = await import('../src/server/ai/aiErrors.js');
      const { AI_ERROR_CODES } = await import('../src/domain/ai/aiErrorCatalog.js');
      throw new AiError(AI_ERROR_CODES.AI_PROVIDER_UNAVAILABLE);
    }
    if (evidenceFailure) throw evidenceFailure;
    requireBudget(record.butce_durumu);
    return { text, finishReason: result.parsed.finishReason === 'stop' || result.parsed.finishReason === 'end_turn' ? 'stop' : result.parsed.finishReason, usage: { promptTokens: result.parsed.usage?.input_tokens ?? 0, completionTokens: result.parsed.usage?.output_tokens ?? 0 }, models: result.parsed.models ?? [] };
  };
  let draftSource = null;
  let fatal = null;
  await withScenario(respond, async ({ deps, sourceDeps, scenario, sources, gateway }) => {
    const svc = await import('../src/server/ai/report/reportStudioService.js');
    const { findStudioDraft } = await import('../src/server/ai/report/reportStudioStore.js');
    const session = await openSources({ scenario, sources, sourceDeps });
    const body = { yapilandirma: scenario.weeklyTeamReportConfig({ ayrinti: detail }), kaynaklar: { oturum: session.oturum, ekBilgi: session.ekBilgi } };
    const flagCount = (draftId) => (findStudioDraft(draftId, scenario.WEEKLY_TEAM_LEADER, deps.now().getTime()).entry?.sorunlar ?? []).length;
    let view = null;
    step = 'uretim';
    try {
      view = await svc.generateStudioDraft({ deps, body });
      Object.assign(steps.uretim, { sonuc: 'gecerli_taslak', bolum_sayisi: view.belge.bolumler.length, sozcuk: view.belge.bolumler.reduce((sum, section) => sum + richTextWordCount(section), 0), isaretli_iddia: flagCount(view.kimlik) });
      draftSource = 'canli';
    } catch (error) {
      if (!reserved) throw error;
      Object.assign(steps.uretim, { sonuc: 'reddedildi', neden: failureOf(error) });
    }
    if (!view) {
      step = 'yedek';
      view = await svc.generateStudioDraft({ deps, body });
      draftSource = 'belirlenimci_yedek';
    }
    const draftId = view.kimlik;
    for (const current of ['maddele', 'sentez']) {
      const record = steps[current];
      const latest = await svc.readStudioDraft({ draftId, deps });
      let request;
      let beforeBlocks;
      if (current === 'maddele') {
        const pair = paragraphTarget(latest.belge);
        if (!pair) { Object.assign(record, { sonuc: 'calismadi', neden: { kod: 'KIYAS_PARAGRAF_YOK', ileti: 'Dönüştürülecek paragraf yok.', ayrinti: null } }); continue; }
        request = { surum: latest.surum, bolum: pair.bolum, kapsam: 'blok', eylem: 'maddele', bloklar: { ilk: pair.ilk, son: pair.son } };
        beforeBlocks = latest.belge.bolumler.find((section) => section.kimlik === pair.bolum).bloklar.slice(pair.ilk, pair.son + 1);
      } else {
        // Madde dönüşümünden farklı, alt başlıksız ve düzeltme boyutuna sığan ilk bölüm (model çağrısı olmadan seçilir).
        const used = steps.maddele.bolum;
        const target = latest.belge.bolumler.find((section) => section.kimlik !== used && section.bloklar.length
          && !reportTransformTarget(section.bloklar).problem('yeniden_sentezle'));
        if (!target) { Object.assign(record, { sonuc: 'calismadi', neden: { kod: 'KIYAS_SENTEZ_BOLUMU_YOK', ileti: 'Uygun bölüm yok.', ayrinti: null } }); continue; }
        request = { surum: latest.surum, bolum: target.kimlik, kapsam: 'bolum', eylem: 'yeniden_sentezle' };
        beforeBlocks = target.bloklar;
      }
      record.bolum = request.bolum;
      const used = requestsUsed();
      if (!canStart(used)) {
        Object.assign(record, { sonuc: 'calismadi', neden: { kod: 'KIYAS_TOPLAM_ISTEK_SINIRI', ileti: 'İstek bütçesi doğrulanamadı veya sınır doldu. Adım başlatılmadı.', ayrinti: { kullanilan: used, sinir: total } } });
        continue;
      }
      step = current;
      const callsBefore = gateway.calls.length;
      let proposal;
      try {
        proposal = await svc.refineStudioDraft({ draftId, deps, body: request });
      } catch (error) {
        Object.assign(record, { sonuc: gateway.calls.length > callsBefore ? 'reddedildi' : 'calismadi', neden: failureOf(error) });
        continue;
      }
      const messages = gateway.calls.at(-1).messages;
      Object.assign(record, { sonuc: 'gecerli_oneri', istem_surumu: proposal.istemSurumu, olcum: proposalMeasure(proposal, beforeBlocks, messages),
        ek_kaynak_iletisi: messages.filter(({ content }) => content.startsWith('EK KAYNAK İLETİSİ')).length });
      const flagsBefore = flagCount(draftId);
      try {
        const applied = await applyProposal(svc, deps, draftId, proposal);
        if (!applied) record.sonuc = 'degisiklik_yok';
        Object.assign(record, { uygulandi: applied, isaretli_iddia: { once: flagsBefore, sonra: flagCount(draftId) } });
      } catch (error) {
        Object.assign(record, { uygulandi: false, uygulama_hatasi: failureOf(error) });
      }
    }
  }).catch((error) => { fatal = failureOf(error); });
  const used = requestsUsed();
  fatal ??= accountingError;
  const record = {
    ...identity, kip: 'donusum', model: MODEL, efor: EFFORT, ayrinti: detail, bilesenler: false,
    butce: { uretim: KIYAS_BUTCELERI.kosu, donusum: KIYAS_BUTCELERI.donusum, toplam_saglayici_istegi: total },
    taslak_kaynagi: draftSource, toplam_saglayici_istegi: used, sure_ms: Math.round(performance.now() - started),
    adimlar: steps, ...(fatal ? { hata: fatal } : {})
  };
  if (reserved) publishFile(recordPath, `${JSON.stringify(record, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(record, null, 2)}\n`);
  if (fatal || steps.uretim.sonuc !== 'gecerli_taslak' || [steps.maddele, steps.sentez].some((item) => item.sonuc !== 'gecerli_oneri' || item.uygulandi !== true)) process.exitCode = 1;
}

async function main() {
  let options;
  try {
    options = args(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exit(2);
  }
  const modes = { belgeler: generateDocuments, kosu: (opts) => reportRun(opts, 'kosu'), oynat: (opts) => reportRun(opts, 'oynat'), taban: baseline, donusum: transformRun };
  // Kip yalnızca bu tablonun kendi anahtarlarından seçilir; kalıtılmış nesne özellikleri kip sayılmaz.
  if (!Object.hasOwn(modes, options.mode ?? '')) {
    process.stderr.write('Kullanım: node scripts/haftalik-ekip-raporu-kiyasi.mjs belgeler|kosu|oynat|taban|donusum --kayit <depo dışı dizin> [--ayrinti kisa|standart|kapsamli] [--yonetici-karari korundu] [--bilesenler acik|kapali] [--senaryo haftalik|aylik]\n--ayrinti yalnızca kosu, oynat, taban ve donusum kiplerinde; --senaryo yalnızca kosu ve oynatmada kullanılabilir.\n');
    process.exit(2);
  }
  await modes[options.mode](options);
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) await main();
