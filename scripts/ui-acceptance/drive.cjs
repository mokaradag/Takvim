/**
 * UI kabul sürücüsü: gerçek MERGEN Rota arayüzünü tarayıcıda kullanır. Senaryo dosyası:
 *   { profile, port, appLog, conversations: [{ name, detail, turns: ["...", ...], includeText?: [turnIndex, ...] }] }
 * Her konuşma Bilgin'de YENİ konuşmayla başlar; turlar aynı konuşmada yazılıp gönderilir. Ayrıntı ayarı Ayarlar
 * ekranındaki "Yanıt ayrıntısı" denetimiyle değiştirilir. Her tur için görünen yanıt metni, tablolar, grafikler (DOM),
 * ekran görüntüsü, sunucunun tur izi ve köprünün model kaydı saklanır.
 */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { semanticFailures, completionFailures, modelFailures, scriptedFailures } = require('./expectations.cjs');

const [scenarioFile, outDir] = process.argv.slice(2);
const scenario = JSON.parse(fs.readFileSync(scenarioFile, 'utf8'));
// İsteğe bağlı: yalnızca adı verilen konuşmalar (yarıda kalan koşunun kalanı için).
scenario.conversations = scenario.conversations.map((item, index) => ({ ...item, index }));
if (process.env.UI_ONLY) {
  const names = new Set(process.env.UI_ONLY.split(',').map((name) => name.trim()));
  scenario.conversations = scenario.conversations.filter((item) => names.has(item.name));
}
scenario.appLog = process.env.UI_APP_LOG ? path.resolve(process.env.UI_APP_LOG) : path.resolve(process.env.UI_ACCEPTANCE_DIR || '.', scenario.appLog);
const CALLS = path.join(process.env.UI_ACCEPTANCE_DIR || path.join(__dirname, 'logs'), 'calls.jsonl');
const lines = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean) : []);
const turnTraces = () => lines(scenario.appLog).filter((line) => line.includes('"operation":"ai.grounded.turn"'))
  .map((line) => { try { return JSON.parse(line.slice(line.indexOf('{'))).context; } catch { return null; } }).filter(Boolean);

async function setDetail(page, detail) {
  // Dar görünümde Bilgin çalışma alanını kaplar: ayara gitmeden önce kapatılır.
  const close = page.getByRole('button', { name: 'Bilgin’i kapat' });
  if (await close.isVisible()) await close.click();
  await page.getByRole('button', { name: /hesap menüsü$/i }).click();
  await page.getByRole('menuitem', { name: 'Ayarlar', exact: true }).click();
  await page.getByRole('tab', { name: 'Yapay zekâ', exact: true }).click();
  const label = { short: 'Kısa', balanced: 'Dengeli', detailed: 'Ayrıntılı' }[detail];
  const group = page.getByRole('group', { name: 'Yanıt ayrıntısı' });
  await group.getByRole('button', { name: label, exact: true }).click();
  await group.getByRole('button', { name: label, exact: true, pressed: true }).waitFor();
  const checked = await group.getByRole('button', { name: label, exact: true }).getAttribute('aria-pressed');
  if (checked !== 'true') throw new Error(`ayrıntı ayarı uygulanmadı: ${detail}`);
  await page.getByRole('button', { name: 'Ana sayfa' }).first().click();
}

async function openBilgin(page) {
  if (!(await page.locator('.rota-assistant-input').isVisible().catch(() => false))) await page.locator('button.rota-assistant-launcher').click();
  await page.locator('.rota-assistant-input').waitFor({ state: 'visible', timeout: 15000 });
}

async function newConversation(page) {
  const button = page.getByRole('button', { name: 'Yeni konuşma' });
  if (await button.isVisible().catch(() => false)) await button.click();
  await page.waitForTimeout(500);
  // Tam sayfa: yanıtın tamamı okuma genişliğinde görünür (ekran görüntüsü için).
  const wide = page.getByRole('button', { name: 'Tam sayfada aç' });
  if (await wide.isVisible().catch(() => false)) await wide.click();
}

async function ask(page, text) {
  const before = await page.locator('.rota-assistant-turn').count();
  const input = page.locator('.rota-assistant-input');
  await input.fill(text);
  await input.press('Enter');
  await page.waitForFunction((count) => {
    const turns = document.querySelectorAll('.rota-assistant-turn');
    if (turns.length <= count) return false;
    const answer = turns[turns.length - 1].querySelector('.rota-assistant-answer');
    return answer && !/is-(waiting|streaming)/.test(answer.className);
  }, before, { timeout: 240000, polling: 500 });
  await page.waitForTimeout(600);
  return page.evaluate(() => {
    const turns = document.querySelectorAll('.rota-assistant-turn');
    const answer = turns[turns.length - 1].querySelector('.rota-assistant-answer');
    const charts = [...answer.querySelectorAll('figure.assistant-chart, .answer-sheet-chart')].map((figure) => ({
      derived: figure.classList.contains('answer-sheet-chart'),
      type: [...figure.classList].find((name) => name.startsWith('is-'))?.slice(3),
      title: figure.getAttribute('aria-label'),
      items: [...figure.querySelectorAll('[aria-label]')].map((node) => node.getAttribute('aria-label')).filter((label) => label && label !== figure.getAttribute('aria-label')),
      visible: figure.getBoundingClientRect().width > 0 && figure.getBoundingClientRect().height > 0
    }));
    const tables = [...answer.querySelectorAll('table')].map((table) => ({ rows: table.querySelectorAll('tbody tr').length, head: [...table.querySelectorAll('th')].map((th) => th.textContent.trim()),
      visible: table.getBoundingClientRect().width > 0 && table.getBoundingClientRect().height > 0 }));
    const status = [...answer.classList].find((name) => name.startsWith('is-'))?.slice(3);
    // Görünen düzyazı: tablo/grafik/kaynak listesi dışındaki paragraflar.
    const body = answer.cloneNode(true);
    body.querySelectorAll('table, figure, .answer-sheet-chart, .answer-sheet-head, .answer-sheet-note, .answer-sheet-source, details, .rota-assistant-foot, .rota-assistant-sources, .assistant-md-cite, .sr-only').forEach((node) => node.remove());
    return { status, text: answer.innerText, prose: body.innerText.trim(), tables, charts };
  });
}

/** Betikli ucun altın planı olan soru metinleri; uç betikli değilse (canlı köprü) null. */
function scriptedQuestions() {
  return new Promise((resolve) => {
    const request = require('http').get(`http://127.0.0.1:${process.env.BRIDGE_PORT || 18731}/v1/scripted-plans`, (response) => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => { body += chunk; });
      response.on('end', () => { try { const list = JSON.parse(body).questions; resolve(response.statusCode === 200 && Array.isArray(list) ? new Set(list) : null); } catch { resolve(null); } });
    });
    request.on('error', () => resolve(null));
    request.setTimeout(5000, () => { request.destroy(); resolve(null); });
  });
}

(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  // UI_SCRIPTED=1: betikli uç yalnızca altın planı olan soruları yanıtlayabilir. Kapsam, bütün turlarının planı olan konuşmalardır;
  // diğerleri bu kipte koşulmaz (model kabulü gerektirir) ve sayısıyla birlikte açıkça yazılır. Kapsamda konuşma kalmazsa rapor
  // satırsız kalır ve koşu başarısızdır. Uç betikli değilse (liste alınamazsa) kapsam daraltılmaz: model kabulü uygulanır.
  const resultFile = path.join(outDir, `${scenario.profile}.json`);
  const runId = process.env.UI_RUN_ID || require('crypto').randomUUID();
  const groupedSeeds = process.env.UI_SEED_GROUPS === '1';
  // Çok veri kümeli koşuda (`UI_SEED_GROUPS=1`) `run.sh` tohumsuz konuşmaları `base` grubuna ayırır; sürücü de aynı varsayılanı
  // kullanarak tohumsuz konuşmaların sonraki veri kümesinde (ör. `temporal`) yeniden koşulmasını ve önceki grubun sonuçlarını ezmesini önler.
  const effectiveSeed = (conversation) => conversation.seed || (groupedSeeds ? 'base' : null);
  const seedMismatch = (conversation) => Boolean(effectiveSeed(conversation)) && effectiveSeed(conversation) !== (process.env.UI_SEED || null);
  const uncovered = [];
  if (process.env.UI_SCRIPTED === '1') {
    const known = await scriptedQuestions();
    if (known) {
      const pool = groupedSeeds ? scenario.conversations.filter((item) => !seedMismatch(item)) : scenario.conversations;
      const covered = pool.filter((item) => item.turns.every((text, index) => item.expectedTurns?.[index]?.serverReplay === true || known.has(String(text).trim())));
      process.stdout.write(`betikli kapsam: ${scenario.profile} ${covered.length}/${pool.length} konuşma (kalanı betikli planı olmadığı için koşulmadı; model kabulü gerekir)\n`);
      // Seçilen profilin hiçbir konuşması betikli değilse profil sınanmamıştır: eksik kapsam satırı yazılır, rapor koşuyu başarı saymaz
      // (başka profilin geçen satırları bu profilin sınanmadığını örtemez).
      const missing = pool.filter((item) => !covered.includes(item));
      const previous = (process.env.UI_ONLY || groupedSeeds) && fs.existsSync(resultFile)
        ? JSON.parse(fs.readFileSync(resultFile, 'utf8')).filter((row) => process.env.UI_ONLY || row.runId === runId) : [];
      const replacedNames = new Set((groupedSeeds ? pool : missing).map((item) => item.name));
      const preserved = previous.filter((row) => !replacedNames.has(row.conversation));
      const skipped = missing.map((item) => ({ runId, skipped: 'betikli plan yok', failures: ['kapsam eksik: betikli plan yok'], profile: scenario.profile,
        conversation: item.name, detail: item.detail, turn: 0, question: item.turns[0] || '', ms: 0, rendered: { status: 'skipped', tables: [], charts: [] }, server: null, calls: [] }));
      uncovered.push(...skipped);
      if (skipped.length) process.exitCode = 1;
      if (skipped.length) fs.writeFileSync(resultFile, JSON.stringify([...preserved, ...skipped], null, 2));
      if (!covered.length) { process.exitCode = 1; return; }
      scenario.conversations = covered;
    }
  }
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
  const context = await browser.newContext({ viewport: { width: 1500, height: 1000 } });
  const page = await context.newPage();
  // Senaryonun gerektirdiği sentetik veri (ör. Aşama G: UI_SEED=executive) bu koşuda yoksa konuşma sınanmaz. Atlanan konuşma yeniden
  // koşulmuş sayılmaz (önceki satırları silinmez) ve sonuçta eksik kapsam olarak kaydedilir: rapor tam kabul iddia etmez.
  const rerun = new Set(scenario.conversations.filter((item) => !seedMismatch(item)).map((item) => item.name));
  // Bu koşunun atlanmış satırı yalnızca konuşma bu yeniden koşuda yeniden seçildiyse yenilenir (yeniden atlanırsa yeniden yazılır);
  // seçilmeyen konuşmaların atlanmış satırları korunur: sınanmamış konuşma rapordan sessizce düşmez.
  const selected = new Set(scenario.conversations.map((item) => item.name));
  const priorRows = (process.env.UI_ONLY || groupedSeeds) && fs.existsSync(resultFile)
    ? JSON.parse(fs.readFileSync(resultFile, 'utf8')).filter((row) => process.env.UI_ONLY || row.runId === runId) : [];
  const results = [
    ...priorRows.filter((row) => !rerun.has(row.conversation) && !(row.skipped && row.runId === runId && selected.has(row.conversation))),
    ...uncovered
  ];
  try {
  await page.goto(`http://127.0.0.1:${scenario.port}/`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: /^Gerçek Sistem/ }).click();
  await page.getByRole('button', { name: 'Atla', exact: true }).click();
  await page.waitForTimeout(1500);
  // İsteğe bağlı görünüm (Aşama G görsel kabulü): UI_THEME=light|dark tema (hesap menüsündeki tema öğesi; tema zaten istenense
  // dokunulmaz), UI_VIEWPORT=mobile dar görünüm (390×844). Ayarlar geniş görünümde değiştirilir; turlar ve ekran görüntüsü istenen görünümdedir.
  const narrow = process.env.UI_VIEWPORT === 'mobile' ? { width: 390, height: 844 } : null;
  const toggle = { dark: 'Koyu temaya geç', light: 'Açık temaya geç' }[process.env.UI_THEME];
  if (toggle) {
    const account = page.locator('.sidebar .user-chip');
    await account.click();
    const item = page.getByRole('menuitem', { name: toggle, exact: true });
    await (await item.isVisible().catch(() => false) ? item : account).click();
    await page.waitForTimeout(400);
  }
  if (toggle && !(await page.locator('body').getAttribute('class') || '').split(/\s+/).includes(`theme-${process.env.UI_THEME}`)) throw new Error(`istenen tema uygulanmadı: ${process.env.UI_THEME}`);
  let currentDetail = null;
  for (const [conversationIndex, conversation] of scenario.conversations.entries()) {
    // Yanlış veriyle sınanmaz: atlanır ve bu koşunun eksik kapsamı olarak kaydedilir (rapor başarı saymaz).
    // Çok veri kümeli koşuda (`UI_SEED_GROUPS=1`) her veri kümesi kendi uygulama örneğinde ayrı yürütüldüğünden bu gruptaki olmayanlar sıradaki örnekte koşulur.
    if (seedMismatch(conversation)) {
      if (groupedSeeds) continue;
      process.stdout.write(`atlandı: ${scenario.profile}/${conversation.name} (UI_SEED=${conversation.seed} gerekir)\n`);
      results.push({ runId, skipped: `UI_SEED=${conversation.seed} gerekir`, failures: [`kapsam eksik: UI_SEED=${conversation.seed} gerekir`], profile: scenario.profile,
        conversation: conversation.name, detail: conversation.detail, turn: 0, question: conversation.turns[0] || '', ms: 0, rendered: { status: 'skipped', tables: [], charts: [] }, server: null, calls: [] });
      fs.writeFileSync(resultFile, JSON.stringify(results, null, 2));
      continue;
    }
    if (conversation.detail !== currentDetail) {
      if (narrow) await page.setViewportSize({ width: 1500, height: 1000 });
      await setDetail(page, conversation.detail);
      currentDetail = conversation.detail;
    }
    if (narrow) await page.setViewportSize(narrow);
    await openBilgin(page);
    await newConversation(page);
    for (const [turnIndex, text] of conversation.turns.entries()) {
      const callsBefore = lines(CALLS).length;
      const tracesBefore = turnTraces().length;
      const started = Date.now();
      const sentAt = new Date(started);
      let rendered;
      // Aşama H: `includeText` (tur sıraları) yalnızca o turda "Notlar ve iletiler" anahtarını açar; rıza gönderimden sonra kendiliğinden kapanır.
      try {
        const include = (conversation.includeText || []).includes(turnIndex);
        const checkConsent = async enable => {
          const options = page.getByRole('button', { name: /^Yanıt seçenekleri/ });
          await options.click();
          const consent = page.getByRole('menuitemcheckbox', { name: 'Notlar ve iletiler', exact: true });
          try {
            if (!(await consent.isVisible())) throw new Error('Rota verisi kapalı veya Rota kaynağı seçili değil, not rızası önkoşulu sağlanmadı');
            if (await consent.getAttribute('aria-checked') !== 'false') throw new Error(enable ? 'Tur başında metin rızası açık' : 'Gönderimden sonra metin rızası kapanmadı');
            if (enable) {
              await consent.click();
              if (await consent.getAttribute('aria-checked') !== 'true') throw new Error('Metin rızası açılamadı');
            }
          } finally {
            if (await consent.isVisible()) await consent.press('Escape');
            else await options.click();
          }
        };
        if (include) await checkConsent(true);
        rendered = await ask(page, text);
        if (include) await checkConsent(false);
      } catch (error) { rendered = { status: 'driver-error', error: String(error.message).slice(0, 200) }; }
      const ms = Date.now() - started;
      const calls = lines(CALLS).slice(callsBefore).map((line) => JSON.parse(line));
      const trace = turnTraces().slice(tracesBefore).at(-1) || null;
      const variant = [process.env.UI_VIEWPORT, process.env.UI_THEME].filter(Boolean).join('-');
      const shot = path.join(outDir, `${scenario.profile}-${(conversation.index ?? conversationIndex) + 1}-${turnIndex + 1}${variant ? `-${variant}` : ''}.png`);
      await page.locator('.rota-assistant-thread').screenshot({ path: shot }).catch(() => {});
      const expectedChart = conversation.expectedCharts?.[turnIndex] || null;
      const expected = conversation.expectedTurns?.[turnIndex];
      // UI_SCRIPTED=1 (scriptedBridge.mjs): planlar betiklidir, model kabulü yapılmaz; çizici ve sunucu sözleşmesi denetlenir. Kip ortam
      // değişkeninden değil, bu turun çağrı kayıtlarından doğrulanır: canlı köprü kullanıldıysa (kayıtlarda `scripted` yoksa) model
      // kabulü uygulanır; değişken tek başına model denetimini kapatmaz.
      const scripted = process.env.UI_SCRIPTED === '1' && calls.length > 0 && calls.every((call) => call.scripted === true);
      // Betikli kipte yalnızca canlı model gereksinimleri atlanır; yeniden yürütme ve düzen çağrısı kanıtı her iki kipte denetlenir.
      const failures = [...completionFailures(rendered, trace), ...semanticFailures(expected, rendered, trace, sentAt, expectedChart), ...(scripted ? scriptedFailures(expected, trace, calls) : modelFailures(expected, trace, calls))];
      // "any": türü belirtilmemiş grafik isteği; görünür herhangi bir grafik yeterlidir.
      if (expectedChart && !rendered.charts?.some((chart) => !chart.derived && (expectedChart === 'any' || chart.type === expectedChart) && chart.visible)) failures.push(`istenen grafik çizilmedi: ${expectedChart}`);
      if (!trace) failures.push('bu tura ait sunucu kanıtı yok');
      // Betikli uç bu soru için plan bulamadıysa yanıt uydurma bir açıklama kararıdır; tur kabul kanıtı değildir.
      if (calls.some((call) => call.unscripted === true)) failures.push('betikli plan yok');
      const row = { runId, ...(scripted ? { scripted: true } : {}), failures, expectedOutcome: expected?.outcome || 'grounded', serverReplay: expected?.serverReplay === true, profile: scenario.profile, conversation: conversation.name, detail: conversation.detail, turn: turnIndex + 1, question: text, ms, rendered,
        server: trace ? { outcome: trace.outcome, evidence: trace.evidence, parts: trace.parts, escalated: trace.escalated, presentation: trace.presentation, models: [...new Set((trace.rounds || []).map((round) => round.model))],
          reasoning: trace.usage?.reasoning ?? null } : null,
        calls: calls.map((call) => ({ purpose: call.purpose, toolCalls: call.toolCalls, ok: call.ok, models: call.models, thinking: call.thinking, thinkingTokens: call.thinkingTokens, ms: call.ms,
          input: call.input, cacheRead: call.cacheRead, cacheWrite: call.cacheWrite, output: call.output, error: call.error })), screenshot: path.basename(shot) };
      results.push(row);
      fs.writeFileSync(resultFile, JSON.stringify(results, null, 2));
      process.stdout.write(`${scenario.profile} ${conversation.name} #${turnIndex + 1} ${rendered.status} ${ms}ms charts=${(rendered.charts || []).map((chart) => chart.type).join(',')} tables=${(rendered.tables || []).length} pres=${trace?.presentation?.mode || '-'}${trace?.presentation?.server ? '(server:' + trace.presentation.reason + '/' + trace.presentation.issue + ')' : ''}\n`);
      if (failures.length) throw new Error(failures.join('; '));
    }
  }
  } finally { await browser.close(); }
})().catch((error) => { console.error(error); process.exit(1); });
