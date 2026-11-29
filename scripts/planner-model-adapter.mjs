/**
 * Rota AI planlayıcı değerlendirmesi için Claude CLI model komutu (Aşama 4C) — geliştirme aracı; uygulama, CI ve
 * Rota sunucusu bu dosyayı çalıştırmaz.
 *
 *   node scripts/planner-evaluation.mjs run --model-command 'node scripts/planner-model-adapter.mjs' --semantic kosu.json
 *
 * stdin: üretim turunun girdisi `{ messages, tools, toolChoice, maxOutputTokens? }`; stdout: `{ text, toolCalls, finishReason, usage, models,
 * thinking }`. Araçlar modele yerel araç çağırma arayüzüyle (yalnızca bu araçları sunan, hiçbir aracı yürütmeyen yerel MCP
 * sunucusu) KAYIT SIRASIYLA verilir; ilk sistem iletisi değişmeyen sistem yönergesidir, kalan iletiler tek kullanıcı
 * iletisine sırasıyla yazılır. Böylece araçlar ve sistem yönergesi önbelleğe alınabilir önek olarak bayt bayt sabit kalır.
 *
 * Model kimliği ve düşünmesizlik her çağrıda gözlemden doğrulanır: CLI'nin kullandığı her model beklenen model olmalı,
 * düşünme bloğu ve düşünme belirteci sıfır olmalıdır (`MAX_THINKING_TOKENS=0`, en düşük `--effort`). Kimlik doğrulama,
 * kota, beklenmeyen model, düşünme, bütçe aşımı ya da önbelleğin yeniden kullanılmaması komut hatasıdır; değerlendirici
 * bunu altyapı hatası sayar ve koşuyu durdurur.
 *
 * Ortam: PLANNER_CLAUDE_MODEL (varsayılan claude-haiku-4-5-20251001), PLANNER_CLAUDE_EFFORT (low), PLANNER_CLAUDE_THINKING=allow (yalnızca
 * düşünmesi kapatılamayan model için açık izin; düşünme yine kayda geçer),
 * PLANNER_CLAUDE_LOG (çağrı başına içeriksiz ölçüm satırı; bütçe ve önbellek kapısının durumu), PLANNER_CLAUDE_MAX_CALLS, PLANNER_CLAUDE_MAX_UNCACHED
 * (önbellekten okunmayan girdi belirteçlerinin toplam üst sınırı), PLANNER_CLAUDE_NAMED_TOOL=auto (adlı araç seçimini standart araç
 * profilinin üretim sözleşmesiyle, sıradan MCP aracı olarak sunar), PLANNER_CLAUDE_REQUIRE_CACHE=1 (aynı önekle ikinci
 * çağrıdan sonra önbellek okuması zorunlu). Ev klasörü yalıtıldığı için CLI'nin kayıtlı oturumu görünmez; kimlik bilgisi
 * ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN ya da CLAUDE_CODE_OAUTH_TOKEN (ya da barındırılan oturumun ortamı) ile verilir.
 * PLANNER_CLAUDE_HOME (varsayılan geçici kökte POSIX için `rota-planner-claude-home-<uid>`, Windows için `rota-planner-claude-home`) alt ağacıyla birlikte yalnızca bu kullanıcıya
 * ait ve başkasının yazamadığı bir klasör olabilir; doğrulanamayan ev PLANNER_HOME_UNTRUSTED ile reddedilir ve neden ile
 * yol kayda (PLANNER_CLAUDE_LOG) yazılır. Eski sürümlerin açık bıraktığı kendi klasörleri daraltılır; başkasına
 * yazılabilir dosya onarılmaz, ev kaldırılmalıdır.
 */
import { appendPrivateDiagnostic } from './private-diagnostic-trace.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { StringDecoder } from 'node:string_decoder';
import { fileURLToPath } from 'node:url';

const SERVER = 'rota';
const PREFIX = `mcp__${SERVER}__`;
const hash = (value) => createHash('sha256').update(value).digest('hex').slice(0, 16);

/** Yerel MCP sunucusu: verilen araçları verilen sırayla listeler, hiçbirini yürütmez. */
function serveTools(file) {
  const tools = JSON.parse(readFileSync(file, 'utf8'));
  const reply = (id, result) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`);
  createInterface({ input: process.stdin }).on('line', (line) => {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (message.id == null) return;
    if (message.method === 'initialize') {
      reply(message.id, { protocolVersion: message.params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: SERVER, version: '1' } });
    } else if (message.method === 'tools/list') {
      reply(message.id, { tools: tools.map(({ name, description, parameters }) => ({ name, description, inputSchema: parameters })) });
    } else if (message.method === 'tools/call') {
      reply(message.id, { content: [{ type: 'text', text: 'not executed' }], isError: true });
    } else {
      reply(message.id, {});
    }
  });
}

/**
 * CLI, modele kendi ortam bağlamını (system-reminder blokları: makinenin güncel tarihi, kullanıcı ve depo bilgisi, bütçe) ekler ve
 * bu ekleme bayrakla kapatılamaz (`--bare` barındırılan oturum kimliğiyle çalışmaz). Sentetik kıyas verisinin "bugün"ü sistem
 * yönergesindedir; makinenin tarihi onunla çelişir ve tarihli vakaları yanlış döneme kaydırır (ölçüldü: aynı koşuda model iki farklı
 * "bugün" kullandı). Üretimde böyle bir ek blok yoktur. Not, eklenen blokların Rota bağlamı olmadığını söyler; sistem yönergesi ve
 * araç kataloğu (önbelleğe alınan önek) bayt bayt aynı kalır, not yalnızca kullanıcı iletisinin başındadır.
 */
/*
 * Tek kullanıcı iletisine düzleştirilen konuşmada rol bilgisi yalnızca bölüm etiketleridir; üretimde roller iletinin kendisidir. Gerçek
 * Haiku koşularında talimat biçimli kullanıcı iletisinden ve düzeltme turundan sonra model "yanıtlanacak bir kullanıcı iletisi
 * görmüyorum" diye yanıtladı: notun son cümlesi bölümlerin rolünü betimler (yanıt ipucu değildir, üretimde rollerin taşıdığı bilgidir).
 */
export const HOST_CONTEXT_NOTE = '[ORTAM NOTU]\nBu iletiyi taşıyan komut satırı aracı kendi ortam bilgisini (güncel tarih, kullanıcı, depo ya da bütçe içeren system-reminder blokları) ekleyebilir. Bu bloklar Rota bağlamı DEĞİLDİR ve yok sayılır: geçerli tarih ve bağlam yalnızca sistem yönergesinde ve aşağıdaki iletilerde yazandır. Aşağıdaki iletiler konuşmanın sırasıdır: [KULLANICI] bölümü kullanıcının yanıtlanacak iletisidir; varsa [ASİSTAN], [ARAÇ SONUCU] ve [SUNUCU NOTU] bölümleri bu iletiye verilmiş önceki yanıt adımlarıdır ve sıradaki yanıt konuşmanın devamıdır.';

/** Sistem dışı iletiler tek kullanıcı iletisinde, sırasıyla ve rolleriyle. */
function conversationText(messages, system = '') {
  // Geçerli gün sistem yönergesinin takvim çapasından AYNEN yinelenir (yeni bilgi değildir): CLI'nin eklediği makine tarihi kullanıcı
  // iletisine yakın durduğundan model onu seçebiliyor; yineleme çelişkiyi sistem yönergesi lehine çözer.
  const today = /Takvim çapaları: bugün (\d{4}-\d{2}-\d{2})/u.exec(String(system))?.[1];
  const lines = [today ? `${HOST_CONTEXT_NOTE} Sistem yönergesine göre bugün ${today}.` : HOST_CONTEXT_NOTE];
  for (const message of messages) {
    const content = typeof message.content === 'string' ? message.content : JSON.stringify(message.content ?? '');
    if (message.role === 'system') lines.push(`[SUNUCU NOTU]\n${content}`);
    else if (message.role === 'user') lines.push(`[KULLANICI]\n${content}`);
    else if (message.role === 'tool') lines.push(`[ARAÇ SONUCU ${message.toolCallId || ''}]\n${content}`);
    else if (message.role === 'assistant') {
      const calls = (message.toolCalls || []).map((call) => `${call.name}(${call.arguments}) [${call.id}]`);
      lines.push(`[ASİSTAN]\n${[content, ...calls].filter(Boolean).join('\n')}`);
    }
  }
  return lines.join('\n\n');
}

function ledger(file) {
  if (!file || !existsSync(file)) return [];
  return readFileSync(file, 'utf8').split('\n').filter(line => line.trim()).map(line => {
    let row;
    try { row = JSON.parse(line); } catch { /* Eksik bütçe geçmişiyle model çağrılmaz. */ }
    if (!row || typeof row !== 'object' || Array.isArray(row)
      || row.reserved !== true && !row.usage && typeof row.error !== 'string'
      || row.reserved !== undefined && row.reserved !== true
      || row.usage != null && (typeof row.usage !== 'object' || Array.isArray(row.usage)
        || ['input_tokens', 'cache_creation_input_tokens'].some(key => row.usage[key] != null && (!Number.isSafeInteger(row.usage[key]) || row.usage[key] < 0)))) {
      throw Object.assign(new Error('ledger'), { code: 'PLANNER_BUDGET_UNVERIFIED' });
    }
    return row;
  });
}

/** Pozitif tam sayı ortam sınırı; geçersiz değer sınırı kapatmaz, koşuyu durdurur. */
function limitFromEnv(name) {
  const raw = process.env[name];
  if (raw == null || raw === '') return null;
  const value = String(raw).trim();
  if (!/^[1-9][0-9]{0,11}$/.test(value)) throw Object.assign(new Error(name), { code: 'PLANNER_LIMIT_INVALID' });
  return Number.parseInt(value, 10);
}

/** Yalnızca bu sahibin dosyasını kaldırır; yeni sahibin dolu dizini silinemez. */
async function releaseLock(lock, owner, deadline = performance.now() + MODEL_CLEANUP_TIMEOUT_MS) {
  for (;;) {
    try {
      try { if (owner) unlinkSync(path.join(lock, owner)); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      try { rmdirSync(lock); } catch (error) { if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error; }
      return;
    } catch (error) {
      const remaining = deadline - performance.now();
      if (!['EPERM', 'EBUSY'].includes(error.code) || remaining <= 0) throw error;
      // Windows paylaşım kilidi geçicidir; aynı sahip dosyası sınırlı sürede yeniden denenir.
      await new Promise(resolve => setTimeout(resolve, Math.min(50, remaining)));
    }
  }
}

/** PID yeniden kullanılsa da aynı süreç örneği olduğu doğrulanır. */
function processIdentity(pid, expected = null, timeoutMs = 120000) {
  if (process.platform === 'linux') {
    try {
      const recorded = /^linux:[0-9a-f-]{36}:([0-9]+):[0-9]+$/.exec(expected || '');
      const stat = readFileSync(expected ? `/proc/${recorded?.[1] || pid}/stat` : '/proc/self/stat', 'utf8');
      const fields = stat.slice(stat.lastIndexOf(')') + 2).trim().split(/\s+/);
      if (fields[0] === 'Z' || fields[0] === 'X') return null;
      const start = fields[19];
      if (!/^[0-9]+$/.test(start)) throw new Error('PLANNER_LEDGER_OWNER_UNVERIFIED');
      return `linux:${readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim()}:${stat.slice(0, stat.indexOf(' '))}:${start}`;
    } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  }
  try { process.kill(pid, 0); } catch (error) { if (error.code === 'ESRCH') return null; if (error.code !== 'EPERM') throw error; }
  const result = process.platform === 'win32'
    ? spawnSync(path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-Command', "$ErrorActionPreference='Stop'; try { [System.Diagnostics.Process]::GetProcessById([int]$env:ROTA_LOCK_OWNER_PID).StartTime.ToUniversalTime().Ticks } catch { exit 3 }"],
      { encoding: 'utf8', windowsHide: true, timeout: timeoutMs, env: { ...process.env, ROTA_LOCK_OWNER_PID: String(pid) } })
    : spawnSync('/bin/ps', ['-p', String(pid), '-o', 'lstart='], { encoding: 'utf8', timeout: timeoutMs, env: { ...process.env, LC_ALL: 'C' } });
  if (result.error?.code === 'ETIMEDOUT') throw Object.assign(new Error('lock'), { code: 'PLANNER_LEDGER_LOCKED' });
  const identity = result.stdout?.trim();
  if (result.status === 0 && identity) return identity;
  try { process.kill(pid, 0); } catch (error) { if (error.code === 'ESRCH') return null; }
  throw new Error('PLANNER_LEDGER_OWNER_UNVERIFIED');
}

/** Kilit sahipliği atomik yayımlanır; bekleme bütçesi model yürütmesinden ayrıdır. */
async function withLock(file, work, timeoutMs) {
  const lock = `${file}.lock`;
  const candidate = mkdtempSync(`${lock}-`);
  const owner = `${process.pid}-${randomUUID()}`;
  const deadline = performance.now() + timeoutMs;
  try {
    const identity = processIdentity(process.pid, null, timeoutMs);
    if (!identity) throw new Error('PLANNER_LEDGER_OWNER_UNVERIFIED');
    writeFileSync(path.join(candidate, owner), JSON.stringify({ pid: process.pid, identity }));
    for (;;) {
      try { renameSync(candidate, lock); break; } catch (error) {
        if (!['EEXIST', 'ENOTEMPTY', 'EPERM'].includes(error.code) || performance.now() >= deadline) throw Object.assign(new Error('lock'), { code: 'PLANNER_LEDGER_LOCKED' });
        try {
          const owners = readdirSync(lock);
          if (!owners.length) await releaseLock(lock, null, deadline); // Eski sürümün sahipsiz kilidi.
          for (const name of owners) {
            if (!/^[1-9][0-9]*-[0-9a-f-]{36}$/.test(name)) continue;
            const record = JSON.parse(readFileSync(path.join(lock, name), 'utf8'));
            const pid = typeof record === 'number' ? record : record.pid;
            if (!Number.isSafeInteger(pid) || pid < 1) continue;
            if (typeof record === 'number') {
              try { process.kill(pid, 0); } catch (error) { if (error.code === 'ESRCH') await releaseLock(lock, name, deadline); else if (error.code !== 'EPERM') throw error; }
              continue;
            }
            const current = processIdentity(pid, record.identity, Math.max(1, Math.floor(deadline - performance.now())));
            if (current === null || record.identity && record.identity !== current) await releaseLock(lock, name, deadline);
          }
        } catch (error) { if (error.code !== 'ENOENT') throw error; }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    }
    try { return await work(); } finally { await releaseLock(lock, owner); }
  } finally {
    rmSync(candidate, { recursive: true, force: true });
  }
}

/** Sağlayıcının belirteç alt sınırı; bilinmeyen model için karakterden yetenek çıkarılmaz.
 * Kaynak: https://platform.claude.com/docs/en/build-with-claude/prompt-caching
 */
export function cacheMinimumTokens(model) {
  const families = [
    [4096, ['haiku-4-5', 'opus-4-5', 'opus-4-6']],
    [2048, ['opus-4-7']],
    [1024, ['sonnet-4', 'sonnet-4-5', 'sonnet-4-6', 'sonnet-5', 'opus-4', 'opus-4-1', 'opus-4-8']],
    [512, ['fable-5', 'fable-5-1', 'fable-5-2', 'mythos-5', 'mythos-5-1', 'mythos-5-2', 'opus-5', 'opus-5-5', 'sonnet-5-5', 'haiku-5-5']]
  ];
  return families.find(([, names]) => names.some((name) => model === `claude-${name}`
    || new RegExp(`^claude-${name}-(?:[0-9]{8}|latest)$`).test(model)))?.[0] ?? null;
}

/** Aynı durağan öneğin yakın gözlemleri: soru metni önbellek kimliğinin parçası değildir. */
export function cacheReuseState(prior, row, startedAt) {
  const matching = prior.filter((item) => {
    const ageMs = Number.isSafeInteger(item.durationMs) && item.durationMs >= 0 ? startedAt - (Date.parse(item.at) - item.durationMs) : NaN;
    return item.models?.length === 1 && row.models?.length === 1 && item.models[0] === row.models[0]
      && item.effort === row.effort && item.staticPromptHash === row.staticPromptHash && item.toolCatalogHash === row.toolCatalogHash
      && ageMs >= 0 && ageMs < 5 * 60 * 1000;
  });
  const recent = matching.filter((item) => !item.error);
  const read = row.usage?.cache_read_input_tokens || 0;
  const written = row.usage?.cache_creation_input_tokens || 0;
  const observed = (item) => item.usage?.cache_read_input_tokens > 0 || item.usage?.cache_creation_input_tokens > 0;
  const baseline = recent.findLast(observed);
  const exact = recent.some((item) => item.promptHash === row.promptHash && observed(item));
  // Tam istem daha önce gönderildiyse okuma onun önbelleğinden gelebilir; farklı soru geçmişi bunu önek kanıtına dönüştürmez.
  const crossRead = read > 0 && row.cacheTailKind === 'single_user' && !matching.some((item) => item.promptHash === row.promptHash)
    && recent.some((item) => item.cacheTailKind === 'single_user' && item.promptHash !== row.promptHash && observed(item));
  const observedPrefixTokens = crossRead ? read : null;
  const prefixTokens = observedPrefixTokens || recent.findLast((item) => item.cachePrefixTokens > 0)?.cachePrefixTokens || null;
  const tokens = ['input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens'].map((key) => row.usage?.[key]);
  const minimum = cacheMinimumTokens(row.models?.[0]);
  const belowMinimum = !read && !written && minimum != null && tokens.every((value) => Number.isSafeInteger(value) && value >= 0)
    && tokens.reduce((sum, value) => sum + value, 0) > 0 && tokens.reduce((sum, value) => sum + value, 0) < minimum;
  const prefixBelowMinimum = !prefixTokens && (belowMinimum || recent.some((item) => item.cacheEligibility === 'below_minimum'));
  // Tam istem oluşturması tek başına durağan önek kanıtı değildir. Doğrulanamayan ikinci çağrı başarı diye geçmez;
  // ayrı altyapı nedeni modeli suçlamadan koşuyu durdurur. Bilinen kısa önekte sahte önbellek kaçırma hatası üretilmez.
  const error = read || !recent.length ? null : exact || prefixTokens ? 'PLANNER_CACHE_NOT_REUSED'
    : prefixBelowMinimum ? null : 'PLANNER_CACHE_PREFIX_UNVERIFIED';
  return { baseline, prefixTokens, observedPrefixTokens, eligibility: prefixTokens ? 'verified_prefix' : exact ? 'verified_full'
    : read ? 'observed_reuse' : prefixBelowMinimum ? 'below_minimum' : 'unverified', error };
}

export function cacheReuseBaseline(prior, row, startedAt) {
  return cacheReuseState(prior, row, startedAt).baseline;
}
export const MODEL_CLEANUP_TIMEOUT_MS = 5000;
export const MODEL_FORCED_RETRY_ATTEMPTS = 2;
export function modelCommandTimeoutMs(timeoutMs, forcedRetry = process.env.PLANNER_CLAUDE_FORCED_RETRY === '1') {
  const attempts = forcedRetry ? MODEL_FORCED_RETRY_ATTEMPTS : 1;
  return (1 + attempts) * timeoutMs + attempts * 2 * MODEL_CLEANUP_TIMEOUT_MS + 1000;
}

const POSIX_MODEL_GROUP_CLEANUP = String.raw`
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const group = Number(process.argv[1]);
if (!Number.isSafeInteger(group) || group < 1) process.exit(1);
function linuxHasLiveMember() {
  for (const name of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const stat = fs.readFileSync('/proc/' + name + '/stat', 'utf8');
      const fields = stat.slice(stat.lastIndexOf(')') + 2).trim().split(/\s+/);
      if (Number(fields[2]) === group && fields[0] !== 'Z' && fields[0] !== 'X') return true;
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  return false;
}
function posixHasLiveMember() {
  const result = spawnSync('/bin/ps', ['-axo', 'pgid=,stat='], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error('MODEL_COMMAND_GROUP_PROBE_ERROR');
  return result.stdout.split('\n').some((line) => {
    const fields = line.trim().split(/\s+/);
    return Number(fields[0]) === group && fields[1] && fields[1][0] !== 'Z' && fields[1][0] !== 'X';
  });
}
try { process.kill(-group, 'SIGKILL'); }
catch (error) { if (error.code === 'ESRCH') process.exit(0); throw error; }
(function probe() {
  if (!(process.platform === 'linux' ? linuxHasLiveMember() : posixHasLiveMember())) process.exit(0);
  setTimeout(probe, 5);
})();
`;

/** Grup üyesi, lider düşse de grup kimliğini tutarak kalan komutu sonlandırır. */
function monitorModelCommand() {
  let group = null;
  process.once('disconnect', () => {
    if (!group) return process.exit(1);
    const cleanup = spawn(process.execPath, ['-e', POSIX_MODEL_GROUP_CLEANUP, String(group)], {
      detached: true, stdio: ['ignore', 'ignore', 'ignore', 'ignore', 4]
    });
    cleanup.once('error', () => { try { process.kill(-group, 'SIGKILL'); } catch { process.exit(1); } });
    cleanup.unref();
  });
  process.once('message', ({ command, args, shell, groupId }) => {
    group = groupId;
    process.env.ROTA_MODEL_COMMAND_OWNER = String(group);
    const child = spawn(command, args, { shell, stdio: 'inherit' });
    let launchFailed = false;
    child.once('error', () => { launchFailed = true; });
    child.once('close', code => {
      let remaining = 2;
      const flushed = () => { if (!--remaining) process.send({ type: 'model-command-complete', code: launchFailed ? -1 : code, launchFailed }, error => { if (error) process.kill(-group, 'SIGKILL'); }); };
      process.stdout.end(flushed);
      process.stderr.end(flushed);
    });
  });
  process.channel.ref();
}

/** İç IPC modele geçmez; sahip ve gözetmen birbirinin kaybında aynı grubu temizler. */
function ownModelCommand() {
  const stop = () => process.kill(-process.pid, 'SIGKILL');
  process.once('disconnect', stop);
  process.once('message', ({ command, args, shell, pipedStderr }) => {
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url)], {
      env: { ...process.env, ROTA_MODEL_COMMAND_OWNER: 'monitor' }, stdio: ['inherit', 'pipe', 'pipe', 'ipc', 4]
    });
    child.stdout.pipe(process.stdout, { end: false });
    child.stderr.pipe(process.stderr, { end: false });
    child.once('error', stop);
    child.once('exit', stop);
    let completion = null;
    let ended = 0;
    const publish = () => {
      if (!completion || ended !== 2) return;
      let remaining = 2;
      const flushed = () => { if (!--remaining) process.send(completion, error => { if (error) stop(); }); };
      process.stdout.end(flushed);
      if (pipedStderr) process.stderr.end(flushed);
      else process.stderr.write('', flushed);
    };
    child.stdout.once('end', () => { ended += 1; publish(); });
    child.stderr.once('end', () => { ended += 1; publish(); });
    child.once('message', value => { completion = value; publish(); });
    child.send({ command, args, shell, groupId: process.pid }, error => { if (error) stop(); });
  });
  // Lider ve gözetmen, başlatanın grup temizliğine kadar yaşar.
  process.channel.ref();
}

/** Mevcut komutu aynı yeteneklerle çalıştırır; POSIX grup lideri sonuçtan sonra yeniden kullanılamaz. */
export function spawnModelCommand(command, args, options) {
  if (process.platform === 'win32' || process.env.ROTA_MODEL_COMMAND_OWNER) {
    const child = spawn(command, args, { ...options, detached: false });
    Object.defineProperty(child, 'modelCommandGroup', { value: false });
    child.once('close', code => child.emit('command-close', code));
    return child;
  }
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url)], {
    ...options, shell: false, detached: true,
    env: { ...options.env, ROTA_MODEL_COMMAND_OWNER: 'supervisor' },
    stdio: [...options.stdio, 'ipc', 'pipe']
  });
  // Gözetmenin de tuttuğu uç kapanmadan ChildProcess.close tamamlanamaz.
  child.stdio?.[4]?.resume();
  let completion = null;
  let stdoutEnded = false;
  let stderrEnded = !child.stderr;
  const completed = () => {
    if (completion && stdoutEnded && stderrEnded) {
      const code = completion.code;
      const launchFailed = completion.launchFailed === true;
      completion = null;
      child.emit('command-close', code, launchFailed);
    }
  };
  child.stdout.once('end', () => { stdoutEnded = true; completed(); });
  child.stderr?.once('end', () => { stderrEnded = true; completed(); });
  child.once('message', value => {
    if (value?.type !== 'model-command-complete' || !(value.code === null || Number.isInteger(value.code))) {
      child.emit('error', new Error('MODEL_COMMAND_ERROR'));
      return;
    }
    completion = value;
    completed();
  });
  child.send({ command, args, shell: options.shell === true, pipedStderr: Boolean(child.stderr) }, error => { if (error) child.emit('error', error); });
  return child;
}

const cleanupCommand = (command, args) => new Promise((resolveCleanup, rejectCleanup) => {
  const killer = spawn(command, args, { stdio: 'ignore', windowsHide: true });
  let done = false;
  const finishCleanup = (error) => {
    if (done) return;
    done = true;
    clearTimeout(cleanupTimer);
    if (error) rejectCleanup(new Error('MODEL_INFRASTRUCTURE MODEL_COMMAND_CLEANUP_ERROR', { cause: error }));
    else resolveCleanup();
  };
  const cleanupTimer = setTimeout(() => {
    try { killer.kill('SIGKILL'); } catch { /* Başarısız temizleme aşağıda raporlanır. */ }
    finishCleanup(new Error('cleanup timeout'));
  }, MODEL_CLEANUP_TIMEOUT_MS);
  killer.once('error', finishCleanup);
  killer.once('close', (code) => finishCleanup(code === 0 ? null : new Error('cleanup exit')));
});

/** Geliştirme komutunun temizleme sahibi: Windows ağacı ya da POSIX süreç/grup. */
export async function terminateModelCommand(child, { group = true } = {}) {
  const exited = child.exitCode !== null || child.signalCode !== null;
  const ownerPipe = child.stdio?.[4];
  if (!child.pid || ownerPipe?.closed || exited && !ownerPipe) return;
  if (process.platform === 'win32') {
    try { await cleanupCommand('taskkill', ['/pid', String(child.pid), '/T', '/F']); }
    catch {
      // Kök süreçten önce çocukları durdur; taskkill'in çıkışı da temizleme sonucuna dahildir.
      const script = `$ErrorActionPreference='Stop'; function Stop-Tree([int]$ownerId) { Get-CimInstance Win32_Process -Filter "ParentProcessId=$ownerId" | ForEach-Object { Stop-Tree $_.ProcessId }; if (Get-Process -Id $ownerId -ErrorAction SilentlyContinue) { Stop-Process -Id $ownerId -Force } }; Stop-Tree ${child.pid}`;
      try { await cleanupCommand(path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', script]); }
      catch (error) {
        try { child.kill('SIGKILL'); } catch { /* Ağaç temizleme hatası korunur. */ }
        throw error;
      }
    }
  } else {
    await new Promise((resolve, reject) => {
      const completion = ownerPipe || child;
      const finish = error => {
        clearTimeout(timer);
        completion.off('close', closed); completion.off('error', failed);
        if (error) reject(new Error('MODEL_INFRASTRUCTURE MODEL_COMMAND_CLEANUP_ERROR', { cause: error }));
        else resolve();
      };
      const closed = () => finish();
      const failed = error => finish(error);
      const timer = setTimeout(() => finish(new Error('cleanup timeout')), MODEL_CLEANUP_TIMEOUT_MS);
      completion.once('close', closed); completion.once('error', failed);
      try { if (!exited) process.kill(group && child.modelCommandGroup !== false ? -child.pid : child.pid, 'SIGKILL'); }
      catch (error) { finish(error.code === 'ESRCH' ? null : error); }
    });
  }
}

function runClaude(args, env, cwd, input, { command = 'claude', prefixArgs = [] }, timeoutMs) {
  return new Promise((resolve) => {
    // npm'nin sabit Claude girişini Node ile aç: .cmd içeriği ve model argümanları kabukta yorumlanmaz.
    if (process.platform === 'win32' && command === 'claude') {
      for (const directory of (env.PATH || '').split(';').filter(Boolean)) {
        const native = path.join(directory, 'claude.exe');
        if (existsSync(native)) { command = native; break; }
        const packaged = path.join(directory, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe');
        if (existsSync(path.join(directory, 'claude.cmd')) && existsSync(packaged)) { command = packaged; break; }
        const entry = path.join(directory, 'node_modules', '@anthropic-ai', 'claude-code', 'cli.js');
        if (existsSync(path.join(directory, 'claude.cmd')) && existsSync(entry)) { command = process.execPath; prefixArgs = [entry]; break; }
      }
    }
    const child = spawnModelCommand(command, [...prefixArgs, ...args], { cwd, env, shell: false, stdio: ['pipe', 'pipe', 'pipe'] });
    const events = [];
    let launched = false;
    let timedOut = false;
    let cleanup = null;
    let settled = false;
    let stopping = false;
    const removeSignals = () => {
      process.off('SIGINT', interrupt); process.off('SIGTERM', terminate); process.off('SIGHUP', hangup);
    };
    const stop = async code => {
      if (stopping) return;
      stopping = true;
      settled = true;
      clearTimeout(timer);
      cleanup ||= terminateModelCommand(child);
      try { await cleanup; } catch { code = 1; }
      removeSignals();
      process.exit(code);
    };
    const interrupt = () => stop(130);
    const terminate = () => stop(143);
    const hangup = () => stop(129);
    process.once('SIGINT', interrupt); process.once('SIGTERM', terminate); process.once('SIGHUP', hangup);
    const finish = async (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup ||= terminateModelCommand(child);
      let cleanupFailed = false;
      try { await cleanup; } catch { cleanupFailed = true; }
      removeSignals();
      if (!stopping) resolve({ ...result, timedOut, cleanupFailed });
    };
    const timer = setTimeout(() => {
      timedOut = true;
      cleanup = terminateModelCommand(child);
      finish({ code: -1, events });
    }, timeoutMs);
    child.once('spawn', () => { launched = true; });
    const decoder = new StringDecoder('utf8');
    let buffer = '';
    child.stdout.on('data', (chunk) => {
      buffer += decoder.write(chunk);
      let index;
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        try { events.push(JSON.parse(line)); } catch { /* CLI dışı satır */ }
      }
    });
    child.stderr.on('data', () => {});
    child.on('error', () => finish({ code: -1, events, launchFailed: !launched }));
    child.on('command-close', (code, launchFailed = false) => {
      if (settled) return;
      buffer += decoder.end();
      if (buffer.trim()) {
        try { events.push(JSON.parse(buffer)); } catch { /* CLI dışı son satır */ }
      }
      finish({ code, events, launchFailed });
    });
    child.on('close', () => { if (!settled) finish({ code: -1, events }); });
    child.stdin.end(input);
  });
}

/**
 * Windows ev denetimi. Özgün istek yolunda ev ve atalar reparse için oluşturma/çözümleme öncesinde denetlenir.
 * Ev ve her atası bu kullanıcıya, SYSTEM'e, Yöneticiler'e ya da TrustedInstaller'a aittir. Evde
 * başka bir hesaba yazma, silme ya da izin/sahiplik değiştirme hakkı veren girdi YOKTUR; yalnızca devralma (IO)
 * girdisi de sayılır: evde etkisizdir ama yeni `call-*`, `mcp.json` ve `work` girdilerine etkin olarak geçer. Tek
 * istisna CREATOR OWNER'dır; alt öğede onu oluşturan hesaba dönüşür. Atalarda yalnızca etkin girdiler (alt öğe silme,
 * kendini silme, izin/sahiplik değiştirme) sayılır; devralınanlar evde etkin girdi olarak görünür. Ev doğrulandıktan
 * sonra `work` oluşturulur ve ALT AĞACIN tamamı aynı kuralla denetlenir; bağlantı noktası (reparse) reddedilir.
 * Çıkış 3: güvenilmeyen sahip/ACL, 4: bağlantı noktası; sorunlu yol standart çıktıya yazılır. Herhangi bir hata
 * sıfırdan farklı çıkış kodudur. Denetimin süresi model bütçesinden ayrıdır.
 */
const HOME_CHECK_TIMEOUT_MS = 30000;
export const WINDOWS_HOME_CHECK = "$ErrorActionPreference='Stop'; $sid=[Security.Principal.SecurityIdentifier]; "
  + "$trusted=@([Security.Principal.WindowsIdentity]::GetCurrent().User.Value,'S-1-5-18','S-1-5-32-544',"
  + "'S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464'); $write=0x500D0156; "
  + "function Unsafe($acl, $mask, $inheritable) { if ($trusted -notcontains $acl.GetOwner($sid).Value) { return $true }; "
  + "foreach ($rule in $acl.GetAccessRules($true,$true,$sid)) { $id=$rule.IdentityReference.Value; "
  + "if ($rule.AccessControlType -ne 'Allow' -or -not ([long]$rule.FileSystemRights -band $mask) -or $trusted -contains $id) { continue }; "
  + "if (([int]$rule.PropagationFlags -band 2) -and (-not $inheritable -or $id -eq 'S-1-3-0')) { continue }; return $true }; return $false }; "
  + "function Reject($code, $path) { [Console]::Out.Write($path); exit $code }; "
  + "function Gone($record) { $cause=$record.Exception.GetBaseException(); return ($cause -is [IO.FileNotFoundException] -or $cause -is [IO.DirectoryNotFoundException]) }; "
  + "$root=$env:ROTA_PLANNER_HOME; $p=$root; while ($p) { try { "
  + "if ([IO.File]::GetAttributes($p) -band [IO.FileAttributes]::ReparsePoint) { Reject 4 $p } "
  + "} catch { if (-not (Gone $_)) { throw } }; $p=[IO.Path]::GetDirectoryName($p) }; "
  + "[void][IO.Directory]::CreateDirectory($root); "
  + "if (Unsafe ([IO.Directory]::GetAccessControl($root)) $write $true) { Reject 3 $root }; "
  + "$p=[IO.Path]::GetDirectoryName($root); while ($p) { if (Unsafe ([IO.Directory]::GetAccessControl($p)) 0x100D0040 $false) { Reject 3 $p }; "
  + "$p=[IO.Path]::GetDirectoryName($p) }; "
  + "$pending=New-Object Collections.Stack; $pending.Push($root); while ($pending.Count) { $d=$pending.Pop(); "
  + "try { $entries=[IO.Directory]::GetFileSystemEntries($d) } catch { if ($d -ne $root -and (Gone $_)) { continue }; throw }; "
  + "foreach ($e in $entries) { try { $a=[IO.File]::GetAttributes($e); "
  + "if ($a -band [IO.FileAttributes]::ReparsePoint) { Reject 4 $e }; "
  + "if ($a -band [IO.FileAttributes]::Directory) { $acl=[IO.Directory]::GetAccessControl($e) } "
  + "else { $acl=[IO.File]::GetAccessControl($e) }; if (Unsafe $acl $write $true) { Reject 3 $e }; "
  + "if ($a -band [IO.FileAttributes]::Directory) { $pending.Push($e) } "
  + "} catch { if (Gone $_) { continue }; throw } } }; "
  + "if (Unsafe ([IO.Directory]::GetAccessControl($root)) $write $true) { Reject 3 $root }; "
  + "if ([IO.File]::GetAttributes($root) -band [IO.FileAttributes]::ReparsePoint) { Reject 4 $root }; "
  + "[void][IO.Directory]::CreateDirectory([IO.Path]::Combine($root,'work')); exit 0";

class PlannerHomeUntrusted extends Error {
  constructor(reason, at) {
    super('PLANNER_HOME_UNTRUSTED');
    this.detail = { reason, path: at };
  }
}

/** Yerel ACL göstergeleri; dosya adları kaçırılır, her kaydın metadatası doğrulanır. */
function assertPosixAcl(targets, allowMissing = false) {
  const linux = process.platform === 'linux';
  let pending = (Array.isArray(targets) ? [...targets] : [targets])
    .sort((left, right) => Buffer.compare(Buffer.from(left), Buffer.from(right)));
  if (!linux && process.platform !== 'darwin') throw new PlannerHomeUntrusted('HOME_ACL_UNSUPPORTED', pending[0]);
  while (pending.length) {
    const args = linux
      ? ['--directory', '--format=long', '--numeric-uid-gid', '--sort=none', '--quoting-style=escape', '--', ...pending]
      : ['-ldben', ...pending];
    const result = spawnSync('/bin/ls', args, {
      encoding: 'utf8', timeout: HOME_CHECK_TIMEOUT_MS, env: { ...process.env, LC_ALL: 'C', TIME_STYLE: 'long-iso' }
    });
    if (result.status !== 0) {
      const remaining = [];
      for (const target of pending) {
        try { lstatSync(target); remaining.push(target); }
        catch (error) { if (!allowMissing || error.code !== 'ENOENT') throw error; }
      }
      if (remaining.length === pending.length) throw new PlannerHomeUntrusted('HOME_ACL_UNVERIFIED', pending[0]);
      // Yalnızca kayıp alt öğeler çıkarılır; her deneme kümeyi kesin küçültür.
      pending = remaining;
      continue;
    }
    const records = [];
    for (const line of result.stdout.trimEnd().split('\n')) {
      if (line.startsWith(' ')) {
        if (linux || !records.length) throw new PlannerHomeUntrusted('HOME_ACL_UNVERIFIED', pending[0]);
        records.at(-1).entries.push(line);
      } else records.push({ permissions: line.split(' ')[0], entries: [] });
    }
    if (records.length !== pending.length) throw new PlannerHomeUntrusted('HOME_ACL_UNVERIFIED', pending[0]);
    const readOnly = new Set(['read', 'list', 'search', 'execute', 'readattr', 'readextattr', 'readsecurity', 'file_inherit', 'directory_inherit', 'only_inherit', 'limit_inherit', 'inherited']);
    for (let index = 0; index < records.length; index += 1) {
      const { permissions, entries } = records[index];
      const target = pending[index];
      const marker = permissions[10];
      if (permissions[0] === 'l') throw new PlannerHomeUntrusted('HOME_SYMLINK', target);
      if (!['d', '-'].includes(permissions[0]) || permissions.length < 10 || permissions.length > 11
        || marker && !(linux ? ['+', '.'] : ['+', '@']).includes(marker)) {
        throw new PlannerHomeUntrusted('HOME_ACL_UNVERIFIED', target);
      }
      if (linux && marker === '+') throw new PlannerHomeUntrusted('HOME_ACL_UNTRUSTED', target);
      if (!linux && (marker === '+' || entries.length)) {
        if (!entries.length) throw new PlannerHomeUntrusted('HOME_ACL_UNVERIFIED', target);
        for (const entry of entries) {
          const fields = entry.trim().split(/\s+/);
          const decision = fields.findIndex(field => field === 'allow' || field === 'deny');
          if (decision < 0 || decision !== fields.length - 2) throw new PlannerHomeUntrusted('HOME_ACL_UNVERIFIED', target);
          if (fields[decision] === 'allow' && fields.at(-1).split(',').some(right => !readOnly.has(right))) {
            throw new PlannerHomeUntrusted('HOME_ACL_UNTRUSTED', target);
          }
        }
      }
    }
    return;
  }
}

/** Özel alt ağaç: bağlantı izlenmez; yalnızca kaybolmuş alt öğe atlanabilir. */
export function assertPrivateTree(home, uid) {
  const root = lstatSync(home);
  const pending = [home];
  while (pending.length) {
    const directory = pending.pop();
    try {
      const stat = lstatSync(directory);
      if (stat.isSymbolicLink()) throw new PlannerHomeUntrusted('HOME_SYMLINK', directory);
      if (!stat.isDirectory() || stat.uid !== uid) throw new PlannerHomeUntrusted('HOME_ENTRY_FOREIGN_OWNER', directory);
      assertPosixAcl(directory);
      if (stat.mode & 0o022) chmodSync(directory, stat.mode & 0o7755);
      if (lstatSync(directory).mode & 0o022) throw new PlannerHomeUntrusted('HOME_ENTRY_WRITABLE_BY_OTHERS', directory);
      const files = [];
      for (const entry of readdirSync(directory)) {
        const target = path.join(directory, entry);
        try {
          const own = lstatSync(target);
          if (own.isSymbolicLink()) throw new PlannerHomeUntrusted('HOME_SYMLINK', target);
          if (own.uid !== uid) throw new PlannerHomeUntrusted('HOME_ENTRY_FOREIGN_OWNER', target);
          if (own.isDirectory()) { pending.push(target); continue; }
          if (!own.isFile() || own.mode & 0o022) throw new PlannerHomeUntrusted('HOME_ENTRY_WRITABLE_BY_OTHERS', target);
          files.push(target);
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
      }
      // Yerel argv sınırı korunur; süreç sayısı dosya sayısı yerine küçük kümelerle büyür.
      for (let index = 0; index < files.length; index += 64) {
        const batch = files.slice(index, index + 64);
        assertPosixAcl(batch, true);
        // Yerel sorgu sırasında tür, sahiplik ya da izin değişmişse eski stat güven sayılmaz.
        for (const target of batch) {
          try {
            const own = lstatSync(target);
            if (own.isSymbolicLink()) throw new PlannerHomeUntrusted('HOME_SYMLINK', target);
            if (own.uid !== uid) throw new PlannerHomeUntrusted('HOME_ENTRY_FOREIGN_OWNER', target);
            if (!own.isFile() || own.mode & 0o022) throw new PlannerHomeUntrusted('HOME_ENTRY_WRITABLE_BY_OTHERS', target);
          } catch (error) { if (error.code !== 'ENOENT') throw error; }
        }
      }
    } catch (error) {
      if (directory !== home && error.code === 'ENOENT') continue;
      throw error;
    }
  }
  const finalRoot = lstatSync(home);
  if (finalRoot.isSymbolicLink() || finalRoot.ino !== root.ino || finalRoot.dev !== root.dev
    || finalRoot.uid !== uid || finalRoot.mode & 0o022) {
    throw new PlannerHomeUntrusted('HOME_ROOT_CHANGED', home);
  }
  assertPosixAcl(home);
}

/**
 * Yürütülebilir MCP yapılandırmasının, CLI ayarlarının ve çalışma klasörünün evi; ALT AĞACIYLA birlikte güven sınırı.
 *
 * Ortak geçici kökteki öngörülebilir ad başka bir yerel kullanıcı tarafından önceden oluşturulabiliyor; o kullanıcı
 * yazılan `mcp.json` dosyasını, ev ya da çalışma klasörü ayarlarını (`.claude/settings.json` kancaları) değiştirip
 * CLI'ye kendi komutunu çalıştırtabiliyordu. Yalnızca evin kendisini denetlemek yetmiyordu: CLI bu dosyaları evin
 * ALTINDAN okur. Ev bu yüzden kullanılmadan önce bütün alt ağacıyla doğrulanır ve bağlantıları çözülmüş yoluyla
 * kullanılır; sonradan oluşturulan girdiler yapı gereği özeldir (POSIX'te umask 077, Windows'ta devralma girdileri
 * doğrulanmış ev ACL'i). POSIX'te her ata da bu kullanıcıya ya da köke aittir ve başkasına yazılabilirse yapışkan
 * bitlidir. Windows'ta aynı kural ACL üzerinden denetlenir (`WINDOWS_HOME_CHECK`); denetim çalışmazsa ev güvenilmez
 * sayılır.
 */
function trustedHome() {
  const requested = path.resolve(process.env.PLANNER_CLAUDE_HOME || path.join(tmpdir(),
    process.platform === 'win32' ? 'rota-planner-claude-home' : `rota-planner-claude-home-${process.getuid()}`));
  if (process.platform === 'win32') {
    const result = spawnSync(path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_HOME_CHECK],
      { encoding: 'utf8', windowsHide: true, timeout: HOME_CHECK_TIMEOUT_MS, env: { ...process.env, ROTA_PLANNER_HOME: requested } });
    if (result.status !== 0) {
      const reason = result.status === 3 ? 'HOME_ACL_UNTRUSTED' : result.status === 4 ? 'HOME_REPARSE_POINT' : 'HOME_CHECK_FAILED';
      throw new PlannerHomeUntrusted(reason, result.stdout?.trim() || requested);
    }
    // Özgün yol ve ataları reparse değildir; çözümleme bu doğrulanmış dizini korur.
    const home = realpathSync(requested);
    mkdirSync(path.join(home, 'work'), { recursive: true });
    return home;
  }
  mkdirSync(requested, { recursive: true, mode: 0o700 });
  if (lstatSync(requested).isSymbolicLink()) throw new PlannerHomeUntrusted('HOME_SYMLINK', requested);
  const home = realpathSync(requested);
  const uid = process.getuid();
  for (let directory = path.dirname(home); ; directory = path.dirname(directory)) {
    const stat = lstatSync(directory);
    assertPosixAcl(directory);
    if (stat.uid !== 0 && stat.uid !== uid || stat.mode & 0o022 && !(stat.mode & 0o1000)) throw new PlannerHomeUntrusted('HOME_ANCESTOR_UNTRUSTED', directory);
    if (path.dirname(directory) === directory) break;
  }
  const own = lstatSync(home);
  if (!own.isDirectory() || own.uid !== uid) throw new PlannerHomeUntrusted('HOME_ENTRY_FOREIGN_OWNER', home);
  assertPrivateTree(home, uid);
  mkdirSync(path.join(home, 'work'), { recursive: true, mode: 0o700 });
  return home;
}

function appendLedger(log, record) {
  if (log) appendFileSync(log, `${JSON.stringify({ ...record, ...(process.env.PLANNER_CLAUDE_RUN_ID ? { runId: process.env.PLANNER_CLAUDE_RUN_ID } : {}) })}\n`);
}

function reportFailure(log, error, extra = {}) {
  appendLedger(log, { at: new Date().toISOString(), error, ...extra });
  process.stdout.write(`${JSON.stringify({ text: '', toolCalls: [], error })}\n`);
}

/**
 * Düşünmesi kapatılamayan model (uyarlamalı düşünme) yalnızca açık seçimle kabul edilir: `PLANNER_CLAUDE_THINKING=allow`.
 * Varsayılan değişmez (düşünme hatadır); kabul edilen düşünme her satırda `thinking: 'on'` ve belirteç sayısıyla kayda geçer.
 */
function thinkingAccepted() {
  return process.env.PLANNER_CLAUDE_THINKING === 'allow';
}

/** Model yanıtının kabul önkoşulu (yinelenen ilk yanıt dâhil): yalnızca beklenen model, düşünme kapalı. */
export function responseProblem(row, model) {
  if (!row.models?.length || row.models.some((item) => item !== model)) return 'PLANNER_MODEL_MISMATCH';
  if (row.thinking !== 'off' && !thinkingAccepted()) return 'PLANNER_THINKING_ON';
  return null;
}

export function configuredPlannerModel() {
  return process.env.PLANNER_CLAUDE_MODEL || 'claude-haiku-4-5-20251001';
}

async function complete(launcher, timeoutMs, payload = JSON.parse(readFileSync(0, 'utf8')), hideTools = false) {
  const model = configuredPlannerModel();
  const effort = process.env.PLANNER_CLAUDE_EFFORT || 'low';
  const log = process.env.PLANNER_CLAUDE_LOG || null;
  const fail = (error, extra) => reportFailure(log, error, extra);
  const [system, ...rest] = payload.messages;
  if (system?.role !== 'system') return fail('PLANNER_SYSTEM_MISSING');
  if (payload.tools != null && !Array.isArray(payload.tools)) return fail('PLANNER_TOOL_CATALOG_INVALID');
  const all = payload.toolChoice === 'none' ? [] : (payload.tools ?? []);
  // Zorunlu adlı araç (üretimde OpenAI uyumlu adlı işlev seçimi) CLI'nin yapılandırılmış çıktısıyla verilir: yanıt o aracın şemasıdır.
  // PLANNER_CLAUDE_NAMED_TOOL=auto: standart araç profilinin (`chat.tools`) üretim sözleşmesi. Sağlayıcı bu profilde adlı seçimi `auto`
  // olarak gönderir; plan aracı öteki araçlar gibi sıradan bir işlev aracıdır. CLI'nin yapılandırılmış çıktısı aracı modele
  // "StructuredOutput" adıyla ve son yanıt biçimi olarak sunar (sistem yönergesindeki `rota_plan` adı görünmez; ölçüldü); bu kipte
  // araç yerel MCP sunucusundan kendi adıyla, kayıt sırasıyla sunulur ve çağrısı öteki araç devirleri gibi iletilir. Şema doğrulamasını
  // CLI değil, üretimdeki gibi sunucu yapar.
  const namedAuto = process.env.PLANNER_CLAUDE_NAMED_TOOL === 'auto';
  // PLANNER_CLAUDE_ALLOW_THINKING=1: düşünmeyi efor düzeyinin kendi davranışına bırakır (ör. yönetici raporu yazarı vekil koşusu);
  // düşünme belirteçleri kayda yazılır. Varsayılan planlayıcı kuralı (düşünme kapalı ve denetimli) değişmez. Araçlı turlarda kullanılamaz.
  const allowThinking = process.env.PLANNER_CLAUDE_ALLOW_THINKING === '1';
  // Araçsız isteklerde `toolChoice` veya `tools` atlanmış olabilir; yalnızca etkin araç varsa ya da `none` dışı araç seçimi istendiyse reddedilir.
  const hasEffectiveTools = all.length > 0;
  if (allowThinking && (hasEffectiveTools || (payload.toolChoice != null && payload.toolChoice !== 'none'))) {
    return fail('PLANNER_THINKING_REQUIRES_NO_TOOLS');
  }
  const forced = !namedAuto && payload.toolChoice?.name ? all.find((tool) => tool.name === payload.toolChoice.name) || null : null;
  // Zorunlu araç turunda yalnızca zorunlu şema (PLANNER_CLAUDE_FORCED_RETRY yeniden denemesi): üretimin adlı araç seçimi
  // modelin başka araç çağırmasını kısıtlı çözümle engeller; CLI bunu yapamaz, bu yüzden yeniden deneme ayrıca sayılır.
  const tools = hideTools ? [] : forced ? all.filter((tool) => tool !== forced) : all;
  // Üretim turunun çıktı sınırı (ör. doğal yanıt düzeninin dar sınırı) korunur; verilmemişse planlayıcı sınırı.
  // PLANNER_CLAUDE_OUTPUT_CAP: uzun düzyazı üreten geliştirme koşuları (ör. yönetici raporu yazarı) için üst sınır; verilmezse
  // planlayıcının 4096 sınırı aynen geçerlidir. Değer 1024–64000 dışındaysa koşu durur (sınır sessizce kalkmaz).
  let outputCap = 4096;
  try { outputCap = limitFromEnv('PLANNER_CLAUDE_OUTPUT_CAP') ?? 4096; } catch (error) { return fail(error.code); }
  if (outputCap < 1024 || outputCap > 64000) return fail('PLANNER_LIMIT_INVALID');
  const outputLimit = Number.isSafeInteger(payload.maxOutputTokens) && payload.maxOutputTokens > 0 ? Math.min(payload.maxOutputTokens, outputCap) : outputCap;
  const staticPromptHash = hash(system.content);
  const promptHash = hash(conversationText(rest, system.content));
  const toolCatalogHash = hash(JSON.stringify([forced?.name ?? null, all, hideTools]));
  // Durağan içerik uzunluğu yalnızca tanıdır: karakter sayısı önbellek uygunluğunu kanıtlamaz.
  const staticChars = String(system.content).length + JSON.stringify(tools).length + (forced ? JSON.stringify(forced.parameters ?? {}).length : 0);
  let maxCalls;
  let maxUncached;
  try { maxCalls = limitFromEnv('PLANNER_CLAUDE_MAX_CALLS'); maxUncached = limitFromEnv('PLANNER_CLAUDE_MAX_UNCACHED'); } catch (error) { return fail(error.code); }
  // Çağrılar arası denetimlerin durumu kayıt dosyasıdır: kayıt yoksa sınır ya da önbellek kapısı sessizce kapanmaz.
  if (!log && (maxCalls || maxUncached || process.env.PLANNER_CLAUDE_REQUIRE_CACHE === '1')) return fail('PLANNER_LEDGER_REQUIRED');
  const prior = log ? ledger(log) : [];
  const callId = log ? randomUUID() : null;
  if (log) {
    const reservations = prior.filter((row) => row.reserved);
    if (maxCalls && reservations.length >= maxCalls) return fail('PLANNER_BUDGET_CALLS');
    const measured = prior.filter((row) => row.usage && Number.isSafeInteger(row.usage.input_tokens) && row.usage.input_tokens >= 0
      && Number.isSafeInteger(row.usage.cache_creation_input_tokens) && row.usage.cache_creation_input_tokens >= 0);
    if (maxUncached && (reservations.some((row) => row.callId && !measured.some((item) => item.callId === row.callId))
      || reservations.filter((row) => !row.callId).length > measured.filter((row) => !row.callId).length)) return fail('PLANNER_BUDGET_UNVERIFIED');
    const uncached = measured.reduce((sum, row) => sum + row.usage.input_tokens + row.usage.cache_creation_input_tokens, 0);
    if (maxUncached && uncached >= maxUncached) return fail('PLANNER_BUDGET_TOKENS');
  }

  // Kararlı yalıtılmış ev ve çalışma klasörü: depo bağlamı, kullanıcı ayarı ya da proje yönergesi modele girmez.
  // Güvenilmeyen ev bütçe ayırımından ÖNCE reddedilir; model hiç çağrılmaz. Bu süreç ve CLI yalnızca kullanıcıya
  // açık girdiler oluşturur (CLI umask'ı devralır).
  if (process.platform !== 'win32') process.umask(0o077);
  let home;
  try { home = trustedHome(); } catch (error) {
    return fail('PLANNER_HOME_UNTRUSTED', error instanceof PlannerHomeUntrusted ? error.detail : { reason: 'HOME_CHECK_FAILED' });
  }
  // Kilit, ayırımdan kullanım kaydına dek tutulur; sonraki çağrı tamamlanan harcamayı görür.
  appendLedger(log, { at: new Date().toISOString(), reserved: true, callId });
  const cwd = path.join(home, 'work');
  const work = mkdtempSync(path.join(home, 'call-'));
  try {
    const privateFile = { encoding: 'utf8', mode: 0o600 };
    writeFileSync(path.join(work, 'system.txt'), system.content, privateFile);
    writeFileSync(path.join(work, 'tools.json'), JSON.stringify(tools), privateFile);
    writeFileSync(path.join(work, 'mcp.json'), JSON.stringify({ mcpServers: { [SERVER]: { type: 'stdio', command: process.execPath, args: [fileURLToPath(import.meta.url), 'mcp', path.join(work, 'tools.json')] } } }), privateFile);
    const keep = /^(PATH|LANG|LC_ALL|TZ|HTTPS?_PROXY|https?_proxy|NO_PROXY|no_proxy|NODE_EXTRA_CA_CERTS|SSL_CERT_FILE|ANTHROPIC_BASE_URL|ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN|CLAUDE_CODE_OAUTH_TOKEN|CLAUDE_CODE_(REMOTE.*|PROVIDER_MANAGED_BY_HOST|ORGANIZATION_UUID|ACCOUNT_UUID|CONTAINER_ID|ENTRYPOINT|USE_CCR_V2|PROXY_RESOLVES_HOSTS|WORKER_EPOCH|ENVIRONMENT_RUNNER_VERSION)|CLAUDE_SESSION_INGRESS_TOKEN_FILE|SESSION_INGRESS_URL|CCR_.*|GLOBAL_AGENT_.*)$/;
    const windows = process.platform === 'win32'
      ? Object.fromEntries(Object.entries(process.env).filter(([key]) => /^(SystemRoot|windir|ComSpec|PATHEXT)$/i.test(key))) : {};
    const env = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => keep.test(key))), ...windows, PATH: process.env.PATH || '', HOME: home,
      ...(process.platform === 'win32' ? { USERPROFILE: home } : {}), ...(allowThinking ? {} : { MAX_THINKING_TOKENS: '0' }),
      CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(outputLimit), ENABLE_TOOL_SEARCH: 'false', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' };
    const args = ['-p', '--model', model, '--effort', effort, '--system-prompt-file', path.join(work, 'system.txt'), '--tools', '',
      '--strict-mcp-config', ...(tools.length ? ['--mcp-config', path.join(work, 'mcp.json')] : []),
      ...(forced ? ['--json-schema', JSON.stringify({ ...forced.parameters, description: forced.description })] : []), '--output-format', 'stream-json', '--verbose',
      '--max-turns', '1', '--no-session-persistence', '--disable-slash-commands'];
    const startedAt = Date.now();
    const { code, events, launchFailed, timedOut, cleanupFailed } = await runClaude(args, env, cwd, conversationText(rest, system.content), launcher, timeoutMs);
    const init = events.find((event) => event.type === 'system' && event.subtype === 'init');
    const result = events.find((event) => event.type === 'result');
    const assistants = events.filter((event) => event.type === 'assistant' && !event.parent_tool_use_id).map((event) => event.message);
    const limit = events.findLast((event) => event.type === 'rate_limit_event')?.rate_limit_info || null;
    const rejected = limit?.status === 'rejected';
    const blocks = assistants.flatMap((message) => message.content || []);
    const modelUsage = result?.modelUsage || {};
    const models = [...new Set([...Object.keys(modelUsage), ...assistants.map((message) => message.model)])];
    const ids = new Set(assistants.map((message) => message.id));
    const usage = {
      input_tokens: result?.usage?.input_tokens ?? (launchFailed ? 0 : null), cache_creation_input_tokens: result?.usage?.cache_creation_input_tokens ?? 0,
      cache_read_input_tokens: result?.usage?.cache_read_input_tokens ?? 0, output_tokens: result?.usage?.output_tokens ?? null,
      output_tokens_details: { thinking_tokens: Object.values(modelUsage).reduce((sum, item) => sum + (item.thinkingTokens ?? 0), 0) },
      thinkingBlocks: blocks.filter((block) => block.type === 'thinking' || block.type === 'redacted_thinking').length
    };
    const offered = (init?.tools || []).filter((name) => name.startsWith(PREFIX)).map((name) => name.slice(PREFIX.length));
    const row = { at: new Date().toISOString(), ...(callId ? { callId } : {}), models, effort, thinking: usage.output_tokens_details.thinking_tokens || usage.thinkingBlocks ? 'on' : 'off', usage,
      apiCalls: ids.size, numTurns: result?.num_turns ?? null, stopReason: !forced && blocks.some((block) => block.type === 'tool_use') ? 'tool_use' : result?.stop_reason ?? null,
      durationMs: Date.now() - startedAt, rateLimit: limit ? { status: limit.status, utilization: limit.utilization ?? null } : null, staticPromptHash, promptHash, staticChars, cacheTailKind: rest.length === 1 && rest[0]?.role === 'user' && typeof rest[0].content === 'string' ? 'single_user' : 'conversation', toolCatalogHash, toolOrderHash: hash(JSON.stringify(offered)), tailChars: conversationText(rest).length };
    if (timedOut) return fail(cleanupFailed ? 'MODEL_COMMAND_TIMEOUT MODEL_COMMAND_CLEANUP_ERROR' : 'MODEL_COMMAND_TIMEOUT', row);
    if (cleanupFailed) return fail('MODEL_COMMAND_CLEANUP_ERROR', row);
    // --max-turns 1 yerel araç devrini belgeli CLI durumuyla bitirir; bu başarısız tamamlama değildir.
    const toolHandoff = !forced && code === 1 && result?.is_error === true && result.subtype === 'error_max_turns'
      && blocks.some(block => block.type === 'tool_use' && block.name?.startsWith(PREFIX));
    // Zorunlu turda başka araç çağrısı: üretimde kısıtlı çözüm bunu engeller. İsteğe bağlı tek yeniden deneme (ayrı sayılır).
    const forcedToolCall = forced && !hideTools && code === 1 && result?.subtype === 'error_max_turns'
      && blocks.some(block => block.type === 'tool_use' && block.name?.startsWith(PREFIX));
    // Zorunlu turda araçsız düz metin de aynı sınıftandır: üretimin adlı araç seçimi düz metni olanaksız kılar; CLI kılamaz. Aynı isteğe
    // bağlı tek yeniden deneme uygulanır ve `forcedText` ile ayrıca sayılır (yeniden deneme yoksa metin sunucuya eskisi gibi iletilir).
    const forcedProse = Boolean(forced && !hideTools && !forcedToolCall && code === 1 && result?.subtype === 'error_max_turns'
      && !blocks.some((block) => block.type === 'tool_use') && blocks.some((block) => block.type === 'text'));
    // Karakter sayısı yalnızca tanıdır; önbelleklenebilirlik sağlayıcının gerçek belirteç kullanımıyla kanıtlanır.
    const cacheState = cacheReuseState(prior, row, startedAt);
    row.cacheMinimumTokens = cacheMinimumTokens(model);
    row.cacheEligibility = cacheState.eligibility;
    // Devralınan kanıt yeni satıra kopyalanmaz: beş dakikalık yaş özgün gözlemde kalır.
    row.cachePrefixTokens = cacheState.observedPrefixTokens;
    const catalogProblem = JSON.stringify([...offered].sort()) !== JSON.stringify(tools.map((tool) => tool.name).sort()) ? 'PLANNER_TOOLS_NOT_OFFERED'
      : prior.some((item) => item.toolCatalogHash === toolCatalogHash && item.toolOrderHash && item.toolOrderHash !== row.toolOrderHash) ? 'PLANNER_TOOL_ORDER_UNSTABLE' : null;
    if ((forcedToolCall || forcedProse) && MODEL_FORCED_RETRY_ATTEMPTS > 1 && process.env.PLANNER_CLAUDE_FORCED_RETRY === '1') {
      if (catalogProblem) return fail(catalogProblem, { ...row, offered });
      // Yinelenen ilk yanıt da aynı model ve düşünme denetiminden geçer: temiz bir yeniden deneme yasak düşünmeyi gizleyemez.
      // Tek çağrı denetimi de yeniden denemeden ÖNCE uygulanır: ilk yanıtın fazladan API çağrısı başarılı bir yeniden denemeyle gizlenemez.
      const problem = row.apiCalls !== 1 ? 'PLANNER_CALL_COUNT_UNEXPECTED' : responseProblem(row, model);
      if (problem) return fail(problem, { ...row, forcedToolCall: true, ...(forcedProse ? { forcedText: true } : {}) });
      // Önbellek zorunluluğu yeniden denemeden ÖNCE uygulanır: yeniden deneme araçları gizlediği için katalog özeti değişir ve kendi
      // tabanı olmaz; ilk yanıtın önbellek kaçırması bu yolla gizlenemez.
      if (process.env.PLANNER_CLAUDE_REQUIRE_CACHE === '1' && cacheState.error) {
        return fail(cacheState.error, { ...row, forcedToolCall: true, ...(forcedProse ? { forcedText: true } : {}) });
      }
      appendLedger(log, { ...row, forcedToolCall: true, ...(forcedProse ? { forcedText: true } : {}) });
      rmSync(work, { recursive: true, force: true });
      return complete(launcher, timeoutMs, payload, true);
    }
    // CLI'nin yapılandırılmış çıktı doğrulaması şemaya uymayan planı kendisi reddeder (turu bitirir). Üretimde bu JSON
    // sunucuya ulaşır ve türlü düzeltme turu alır: denenen JSON zorunlu aracın çağrısı olarak iletilir (ayrı sayılır).
    const attempted = forced ? blocks.filter((block) => block.type === 'tool_use' && !block.name?.startsWith(PREFIX)).at(-1) : null;
    const schemaRejected = Boolean(forced && !forcedToolCall && code === 1 && result?.subtype === 'error_max_turns'
      && attempted?.input && typeof attempted.input === 'object' && !Array.isArray(attempted.input));
    if (schemaRejected) row.schemaRejected = true;
    // Zorunlu turda düz metin: üretimde sunucu bunu `$.plan:required` reddi ve düzeltme turuyla karşılar; metin iletilir.
    const forcedText = Boolean(forced && !forcedToolCall && !schemaRejected && code === 1 && result?.subtype === 'error_max_turns'
      && !blocks.some((block) => block.type === 'tool_use') && blocks.some((block) => block.type === 'text'));
    if (forcedText) row.forcedText = true;
    // Yeniden denemesiz zorunlu turda doğrudan veri aracı çağrısı: standart araç profilinde (`chat.tools`) üretim adlı seçimi `auto`
    // olarak gönderir; model plan yerine veri aracını çağırabilir ve sunucu bunu `$.plan:required` reddi ve düzeltme turuyla karşılar.
    // Çağrı üretimdeki gibi sunucuya iletilir (ayrı sayılır); altyapı hatası sayılmaz.
    const forcedHandoff = Boolean(forcedToolCall && result?.is_error === true);
    if (forcedHandoff) row.forcedToolCall = true;
    if (code !== 0 && !toolHandoff && !forcedHandoff && !schemaRejected && !forcedText || !result || result.is_error && result.subtype !== 'error_max_turns' || rejected || result.api_error_status) return fail('PLANNER_PROVIDER_ERROR', { ...row, status: result?.api_error_status ?? null, subtype: result?.subtype ?? null, exitCode: code ?? null });
    if (catalogProblem) return fail(catalogProblem, { ...row, offered });
    if (process.env.PLANNER_CLAUDE_REQUIRE_CACHE === '1' && cacheState.error) return fail(cacheState.error, row);
    if (row.apiCalls !== 1) return fail('PLANNER_CALL_COUNT_UNEXPECTED', row);
    if (!models.length || models.some((item) => item !== model)) return fail('PLANNER_MODEL_MISMATCH', row);
    if (row.thinking !== 'off' && !allowThinking && !thinkingAccepted()) return fail('PLANNER_THINKING_ON', row);
    if (allowThinking) row.thinkingAllowed = true;
    appendLedger(log, row);
    // Zorunlu turda öteki araçların çağrısı yalnızca yeniden denemesiz devirde (üretimin `auto` seçimi) iletilir.
    const structured = !result.is_error && result.structured_output && typeof result.structured_output === 'object' && !Array.isArray(result.structured_output);
    const toolCalls = forced && !forcedHandoff ? structured ? [{ name: forced.name, arguments: result.structured_output }] : schemaRejected ? [{ name: forced.name, arguments: attempted.input }] : []
      : blocks.filter((block) => block.type === 'tool_use' && block.name.startsWith(PREFIX))
        .map((block) => ({ name: block.name.slice(PREFIX.length), arguments: block.input ?? {} }));
    const stop = row.stopReason;
    // Yerel tanı (yalnızca PLANNER_CLAUDE_TRACE verilince): modelin ürettiği çağrılar; deftere ve rapora girmez.
    if (process.env.PLANNER_CLAUDE_TRACE) appendPrivateDiagnostic(process.env.PLANNER_CLAUDE_TRACE, { toolCalls, text: blocks.filter((block) => block.type === 'text').map((block) => block.text).join('') });
    process.stdout.write(`${JSON.stringify({
      text: blocks.filter((block) => block.type === 'text').map((block) => block.text).join(''), toolCalls,
      finishReason: forced && toolCalls.length || stop === 'tool_use' ? 'tool_calls' : stop === 'max_tokens' ? 'length'
        : stop === 'refusal' ? 'content_filter' : stop === 'pause_turn' ? 'stop' : stop || null, usage, models, thinking: row.thinking
    })}\n`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

export async function runAdapter(launcher = {}) {
  const log = process.env.PLANNER_CLAUDE_LOG || null;
  let timeoutMs;
  try { timeoutMs = limitFromEnv('PLANNER_MODEL_TIMEOUT_MS') ?? 120000; } catch (error) { return reportFailure(log, error.code); }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 20 || timeoutMs > 600000) return reportFailure(log, 'PLANNER_LIMIT_INVALID');
  const run = () => complete(launcher, timeoutMs);
  try { await (log ? withLock(log, run, timeoutMs) : run()); } catch (error) {
    if (!['PLANNER_LEDGER_LOCKED', 'PLANNER_BUDGET_UNVERIFIED'].includes(error.code)) throw error;
    reportFailure(log, error.code);
  }
}

const direct = (() => {
  try { return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); }
  catch { return false; }
})();
if (direct) {
  if (process.argv[2] === 'mcp') serveTools(process.argv[3]);
  else if (process.send && process.env.ROTA_MODEL_COMMAND_OWNER === 'supervisor') ownModelCommand();
  else if (process.send && process.env.ROTA_MODEL_COMMAND_OWNER === 'monitor') monitorModelCommand();
  else await runAdapter();
}