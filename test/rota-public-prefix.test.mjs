import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizePublicBasePath, publicRotaPath } from '../src/lib/publicPath.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relativePath) => readFileSync(path.join(ROOT, relativePath), 'utf8');

test("açık önek normalleştirilir ve tam bir kez uygulanır", () => {
  assert.equal(normalizePublicBasePath(''), '');
  assert.equal(normalizePublicBasePath('/'), '');
  assert.equal(normalizePublicBasePath('rota'), '/rota');
  assert.equal(normalizePublicBasePath('/rota/'), '/rota');
  assert.equal(publicRotaPath('/', '/rota'), '/rota/');
  assert.equal(publicRotaPath('/api/mergen-rota', '/rota'), '/rota/api/mergen-rota');
  assert.equal(publicRotaPath('/rota/api/mergen-rota', '/rota'), '/rota/api/mergen-rota');
  assert.equal(publicRotaPath('/api/mergen-rota', ''), '/api/mergen-rota');
});

test("güvensiz açık yollar reddedilir", () => {
  assert.throws(() => normalizePublicBasePath('https://example.invalid/rota'));
  assert.throws(() => normalizePublicBasePath('//example.invalid/rota'));
  assert.throws(() => normalizePublicBasePath('/rota/../other'));
  assert.throws(() => publicRotaPath('https://example.invalid/api', '/rota'));
});

test("Next ayarı varlık öneki ve önek çıkaran uyumluluk yeniden yazması kullanır", async () => {
  // Yapılandırma ÇALIŞTIRILIR: kaynak metni aramak, `rewrites()` bozulduğunda
  // ya da yönlendirme geri geldiğinde testi yeşil bırakabiliyordu.
  process.env.NEXT_PUBLIC_MERGEN_ROTA_PUBLIC_BASE_PATH = '/rota';
  const config = (await import(`../next.config.mjs?case=prefix-${Date.now()}`)).default;

  assert.equal(config.assetPrefix, '/rota');
  // `basePath` KULLANILMAZ: nginx öneki soyduğu için uygulama kökte çalışır.
  assert.equal(config.basePath, undefined);
  // YÖNLENDİRME yoktur; `/rota` -> `/rota/` yönlendirmesi `trailingSlash: false`
  // normalleştirmesiyle sonsuz döngüye giriyordu.
  assert.equal(typeof config.redirects, 'undefined');

  const rewrites = await config.rewrites();
  const rules = Array.isArray(rewrites) ? rewrites : (rewrites.beforeFiles || []);
  // Önekli yol köke yeniden yazılır.
  assert.ok(
    rules.some((rule) => rule.source === '/rota/:path*' && rule.destination === '/:path*'),
    'önekli yollar köke yeniden yazılmalıdır'
  );
  // Çıplak önek de yeniden yazılır (yönlendirilmez).
  assert.ok(
    rules.some((rule) => rule.source === '/rota' && rule.destination === '/'),
    'çıplak önek köke yeniden YAZILMALIDIR'
  );
});

test("tarayıcı API giriş ve çıkış yolları açık önek yardımcısını kullanır", () => {
  const boundary = read('src/components/shell/AppDataBoundary.jsx');
  const sidebar = read('src/components/shell/useSignOut.js');
  const dataMode = read('src/data/dataMode.js');
  const flows = read('src/server/identity/keycloakFlows.js');

  assert.match(boundary, /const loginHref = corporateLoginHref\(\)/);
  const script = [
    "import { corporateLoginHref } from './src/components/shell/actualAuthBootstrap.js';",
    "const taskId = 'a1000000-0000-4000-8000-000000000001';",
    "const href = () => new URL(corporateLoginHref(), 'https://rota.example.test');",
    'const root = href();',
    "globalThis.location = { search: '?gorunum=gorevler&gorev=' + taskId };",
    'const reminder = href();',
    "console.log(JSON.stringify([root.pathname, root.searchParams.get('returnTo'), reminder.pathname, reminder.searchParams.get('returnTo')]));"
  ].join('\n');
  const result = spawnSync(process.execPath, ['--input-type=module', '--eval', script], {
    cwd: ROOT, env: { ...process.env, NEXT_PUBLIC_MERGEN_ROTA_PUBLIC_BASE_PATH: '/rota' }, encoding: 'utf8'
  });
  assert.equal(result.status, 0, result.stderr);
  const login = '/rota/api/mergen-rota/auth/login';
  assert.deepEqual(JSON.parse(result.stdout), [
    login, '/rota/', login, '/rota/?gorunum=gorevler&gorev=a1000000-0000-4000-8000-000000000001'
  ]);
  assert.doesNotMatch(boundary, /href="\/api\/mergen-rota\/auth\/login"/);
  assert.match(sidebar, /publicRotaPath\('\/api\/mergen-rota\/auth\/logout'\)/);
  assert.doesNotMatch(sidebar, /fetch\('\/api\/mergen-rota\/auth\/logout'/);
  assert.match(dataMode, /publicRotaPath\('\/api\/mergen-rota'\)/);
  assert.match(flows, /publicRotaPath\('\/auth\/implicit-callback'\)/);
  assert.match(flows, /publicRotaPath\('\/api\/mergen-rota\/auth\/implicit-session'\)/);
});

test('hatırlatma hedefi tüketilince diğer URL parametreleri ve dağıtım öneki korunur', async () => {
  const { consumeReminderNavigation } = await import('../src/components/shell/navigation.js');
  const taskId = 'a1000000-0000-4000-8000-000000000001';
  const { JSDOM } = await import('jsdom');
  const { window } = new JSDOM('', { url: `https://rota.example.test/rota/?gorunum=gorevler&gorev=${taskId}&kaynak=posta#liste` });
  const { history, location } = window;
  history.replaceState({ marker: true }, '');
  assert.deepEqual(consumeReminderNavigation(location, history), { taskId, hasTask: true });
  assert.deepEqual(history.state, { marker: true });
  assert.equal(location.href, 'https://rota.example.test/rota/?kaynak=posta#liste');
  assert.equal(consumeReminderNavigation(location, history), null);
  history.replaceState(null, '', '/rota/?gorunum=gorevler');
  assert.equal(consumeReminderNavigation(location, history, { canOpenTaskList: false }), null);
  assert.equal(location.search, '?gorunum=gorevler');
  assert.deepEqual(consumeReminderNavigation(location, history), { taskId: null, hasTask: false });
  window.close();
});
