import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { TASK_STATUSES, PRIORITIES } from '../src/domain/constants/index.js';
import { DOMAIN_MODEL_VERSION } from '../src/domain/models/index.js';
import { CALENDARS } from '../src/data/mock/calendars.js';
import { getAppRepository } from '../src/data/index.js';
import { assertAppRepository } from '../src/data/contracts/appRepository.js';
import { DEFAULT_CALENDAR } from '../src/scheduling/calendars/index.js';
import { ACCENT_PRESETS } from '../src/lib/tweaksBootstrap.js';
import { TWEAK_DEFAULTS } from '../src/lib/tweaks-defaults.js';
import { navigationAccess, navigationItems, PAGE_META } from '../src/components/shell/navigation.js';

const NAV_ITEMS = navigationItems(navigationAccess({ isSystemAdmin: true }, true));

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function read(relativePath) {
  return fs.readFileSync(path.join(ROOT, relativePath), 'utf8');
}

function walk(directory) {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = path.join(directory, entry.name);
    return entry.isDirectory() ? walk(fullPath) : [fullPath];
  });
}

function relative(file) {
  return path.relative(ROOT, file).split(path.sep).join('/');
}

const runtimeModuleFiles = [
  ...walk(path.join(ROOT, 'src/domain')),
  ...walk(path.join(ROOT, 'src/scheduling')),
  ...walk(path.join(ROOT, 'src/data')),
  path.join(ROOT, 'src/state/appState.js'),
  path.join(ROOT, 'src/state/persistence.js'),
  path.join(ROOT, 'src/state/workspacePreference.js'),
  ...walk(path.join(ROOT, 'src/state/selectors')),
  path.join(ROOT, 'src/lib/colors.js'),
  path.join(ROOT, 'src/lib/zoom.js'),
  path.join(ROOT, 'src/lib/tweaks-defaults.js'),
  path.join(ROOT, 'src/components/shell/navigation.js')
]
  .filter((file) => path.extname(file) === '.js')
  .filter((file, index, files) => files.indexOf(file) === index)
  .sort();

for (const file of runtimeModuleFiles) {
  test(`modül üst düzey hata vermeden güvenle yüklenir: ${relative(file)}`, async () => {
    await assert.doesNotReject(import(pathToFileURL(file).href));
  });
}

test("çalışma zamanı duman kümesi bütün saf uygulama katmanlarını kapsar", () => {
  const paths = runtimeModuleFiles.map(relative);
  for (const prefix of ['src/domain/', 'src/scheduling/', 'src/data/', 'src/state/selectors/']) {
    assert.equal(paths.some((item) => item.startsWith(prefix)), true, prefix);
  }
  for (const required of [
    'src/state/appState.js',
    'src/state/persistence.js',
    'src/state/workspacePreference.js',
    'src/lib/colors.js',
    'src/lib/zoom.js',
    'src/lib/tweaks-defaults.js',
    'src/components/shell/navigation.js'
  ]) {
    assert.equal(paths.includes(required), true, required);
  }
});

test("görev durum sabitleri donmuş tekil ve kanoniktir", () => {
  assert.equal(Object.isFrozen(TASK_STATUSES), true);
  assert.deepEqual(TASK_STATUSES, {
    TODO: 'todo',
    IN_PROGRESS: 'in_progress',
    DONE: 'done'
  });
  assert.equal(new Set(Object.values(TASK_STATUSES)).size, Object.keys(TASK_STATUSES).length);
});

test("öncelik tanımları donmuştur ve belirlenimci ardışık sıradadır", () => {
  assert.equal(Object.isFrozen(PRIORITIES), true);
  const entries = Object.entries(PRIORITIES);
  assert.deepEqual(entries.map(([, priority]) => priority.order), [0, 1, 2, 3]);
  assert.deepEqual(entries.map(([key, priority]) => priority.id), entries.map(([key]) => key));
});

test("her önceliğin kullanılabilir etiketi ve renk belirteci vardır", () => {
  for (const priority of Object.values(PRIORITIES)) {
    assert.equal(typeof priority.label, 'string');
    assert.ok(priority.label.trim().length > 0);
    assert.equal(typeof priority.color, 'string');
    assert.ok(priority.color.trim().length > 0);
  }
});

test("öncelik kimlikleri ve etiketleri tekildir", () => {
  const priorities = Object.values(PRIORITIES);
  assert.equal(new Set(priorities.map((priority) => priority.id)).size, priorities.length);
  assert.equal(new Set(priorities.map((priority) => priority.label)).size, priorities.length);
});

test("alan modeli sürümü pozitif tam sayı sözleşmesidir", () => {
  assert.equal(Number.isInteger(DOMAIN_MODEL_VERSION), true);
  assert.ok(DOMAIN_MODEL_VERSION > 0);
});

test("uygulama deposu açık depo sözleşmesini karşılar", () => {
  const appRepository = getAppRepository();
  assert.strictEqual(assertAppRepository(appRepository), appRepository);
  assert.equal(appRepository.kind, 'async-memory');
  // Depo TEK örnektir; her çağrıda yeniden kurulmaz.
  assert.strictEqual(getAppRepository(), appRepository);
});

test("uygulama deposu bütün kanonik görüntü koleksiyonlarını yükler", async () => {
  const snapshot = await getAppRepository().loadSnapshot();
  for (const key of ['calendars', 'projects', 'people', 'wbs', 'tasks', 'baselines', 'taskBaselineSnapshots']) {
    assert.equal(Array.isArray(snapshot[key]), true, key);
  }
});

test("uygulama deposu yinelenen yüklemede yalıtılmış görüntü döndürür", async () => {
  const first = await getAppRepository().loadSnapshot();
  const second = await getAppRepository().loadSnapshot();
  assert.notStrictEqual(first, second);
  for (const key of ['calendars', 'projects', 'people', 'wbs', 'tasks', 'baselines', 'taskBaselineSnapshots']) {
    assert.notStrictEqual(first[key], second[key], key);
  }
});

test("sahte takvim kimlikleri tekil ve doludur", () => {
  assert.ok(CALENDARS.length > 0);
  const ids = CALENDARS.map((calendar) => calendar.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(ids.every((id) => typeof id === 'string' && id.trim().length > 0), true);
});

test("sahte takvimler geçerli tekil JavaScript gün numarası kullanır", () => {
  for (const calendar of CALENDARS) {
    assert.ok(Array.isArray(calendar.workingDays));
    assert.ok(calendar.workingDays.length > 0);
    assert.equal(new Set(calendar.workingDays).size, calendar.workingDays.length, calendar.id);
    assert.equal(calendar.workingDays.every((day) => Number.isInteger(day) && day >= 0 && day <= 6), true, calendar.id);
  }
});

test("sahte takvimler açık saat dilimi ve tatil dizisi sunar", () => {
  for (const calendar of CALENDARS) {
    assert.equal(typeof calendar.timezone, 'string');
    assert.ok(calendar.timezone.trim().length > 0);
    assert.equal(Array.isArray(calendar.holidays), true);
  }
});

test("sahte takvim tatilleri takvim başına tekil ISO gün anahtarı kullanır", () => {
  for (const calendar of CALENDARS) {
    const dates = calendar.holidays.map((holiday) => holiday.date);
    assert.equal(new Set(dates).size, dates.length, calendar.id);
    for (const date of dates) assert.match(date, /^\d{4}-\d{2}-\d{2}$/);
  }
});

test("sahte takvim varsayılan koleksiyonları eşlemek yerine kopyalar", () => {
  assert.notStrictEqual(CALENDARS[0].workingDays, DEFAULT_CALENDAR.workingDays);
  assert.notStrictEqual(CALENDARS[0].holidays, DEFAULT_CALENDAR.holidays);
  if (CALENDARS[0].holidays.length && DEFAULT_CALENDAR.holidays.length) {
    assert.notStrictEqual(CALENDARS[0].holidays[0], DEFAULT_CALENDAR.holidays[0]);
  }
  if (CALENDARS.length > 1) {
    assert.notStrictEqual(CALENDARS[0].holidays, CALENDARS[1].holidays);
  }
});

test("ince ayar varsayılanı uygulamanın tükettiği ayarları tam sunar", () => {
  assert.deepEqual(Object.keys(TWEAK_DEFAULTS).sort(), [
    'accent',
    'activityView',
    'animations',
    'assistantDetail',
    'assistantLayout',
    'assistantMessages',
    'assistantNavigation',
    'assistantPhoto',
    'assistantPlace',
    'assistantVoiceEntry',
    'assistantVoiceFeedback',
    'assistantVoiceWindow',
    'assistantWaiting',
    'bulkActions',
    'calLarge',
    'calendarView',
    'columnOrdering',
    'columnOrders',
    'composerLayout',
    'dailyBrief',
    'dateFormat',
    'decisionLanes',
    'decisionLayout',
    'decisionView',
    'density',
    'fontScale',
    'fullscreenOnOpen',
    'fullscreenView',
    'ganttColumns',
    'guideLayout',
    'hiddenTaskColumns',
    'highContrast',
    'homeFocus',
    'homeLayout',
    'kanbanFlow',
    'kanbanView',
    'landingView',
    'planDetails',
    'planView',
    'projectView',
    'reportLayout',
    'requestGrouping',
    'requestsView',
    'showArchivedProjects',
    'showEmblem',
    'studioProgress',
    'studioReview',
    'studioView',
    'taskWindow',
    'teamView',
    'theme',
    'tourProgress',
    'widgetStyle'
  ]);
});

test("ince ayar varsayılanları yalnızca serileştirilebilir ilkel değer içerir", () => {
  for (const value of Object.values(TWEAK_DEFAULTS)) {
    assert.ok(['string', 'number', 'boolean'].includes(typeof value));
  }
  assert.doesNotThrow(() => JSON.stringify(TWEAK_DEFAULTS));
});

test("varsayılan açılış görünümü geçerli gezinme hedefi kalır", () => {
  assert.equal(NAV_ITEMS.some((item) => item.id === TWEAK_DEFAULTS.landingView), true);
  assert.ok(PAGE_META[TWEAK_DEFAULTS.landingView]);
});

test("gezinme tanımı yinelenen etiket veya simge içermez", () => {
  assert.equal(new Set(NAV_ITEMS.map((item) => item.label)).size, NAV_ITEMS.length);
  assert.equal(new Set(NAV_ITEMS.map((item) => item.icon)).size, NAV_ITEMS.length);
});

test("uygulama kökü sağlayıcı veri sınırı kabuk ve kayıt durumunu birleştirir", () => {
  const source = read('src/components/shell/ApplicationRoot.jsx');
  assert.match(source, /^['"]use client['"];?/m);
  assert.match(source, /<AppStateProvider\b/);
  assert.match(source, /<AppDataBoundary>/);
  assert.match(source, /<AppShell\s*\/>/);
  assert.match(source, /<PersistenceStatus actual=\{dataMode === DATA_MODES\.ACTUAL\}\s*\/>/);
});

/**
 * Bağlam değeri ile kancaların OKUDUĞU alanlar birlikte yürür.
 *
 * `appState` yeni bir alan üretip sağlayıcı onu `value` içine taşımadığında
 * kanca sessizce yedeğine düşer ve arayüz "veri yok" der; birleşik zil tam da
 * böyle üç alanı (koordinasyon, görev bildirimi, birleşik sayaç) kaybetmişti.
 * Alan memo bağımlılıklarında da sayılmalıdır: kimliği değişmeyen bir değer
 * tüketicileri tazelemez.
 */
test("sağlayıcı bağlamı durum kancalarının okuduğu her alanı taşır", () => {
  const provider = read('src/state/AppStateProvider.jsx');
  const hooks = read('src/state/hooks/index.js');

  const applicationState = provider.match(/const applicationState = \{([\s\S]*?)\n {4}\};/)?.[1];
  assert.ok(applicationState, 'applicationState nesnesi bulunamalıdır');
  const spread = provider.match(/return \{ \.\.\.applicationState,([^}]*)\};/)?.[1] || '';
  const dependencies = provider
    .slice(provider.indexOf('return { ...applicationState,'))
    .match(/\}, \[([\s\S]*?)\n {2}\]\);/)?.[1] || '';

  const provided = new Set([
    ...[...applicationState.matchAll(/^\s{6}([A-Za-z_$][\w$]*)\s*[:,]/gm)].map((match) => match[1]),
    ...spread.split(',').map((entry) => entry.trim()).filter(Boolean)
  ]);
  // `state` bu dosyada her zaman `useAppState()` sonucudur.
  const required = new Set([
    ...[...hooks.matchAll(/useAppState\(\)\.([A-Za-z_$][\w$]*)/g)].map((match) => match[1]),
    ...[...hooks.matchAll(/\bstate\.([A-Za-z_$][\w$]*)/g)].map((match) => match[1])
  ]);

  for (const field of required) {
    assert.ok(provided.has(field), `bağlam değeri ${field} alanını taşımalıdır`);
  }
  for (const field of ['assignmentCoordinations', 'taskNotifications', 'notificationSummary']) {
    assert.ok(provided.has(field), field);
    assert.match(dependencies, new RegExp(`state\\.${field}\\b`), `${field} memo bağımlılığı olmalıdır`);
  }
});

test("veri sınırında açık yükleme hata yeniden deneme ve hazır dalları vardır", () => {
  const source = read('src/components/shell/AppDataBoundary.jsx');
  assert.match(source, /dataStatus\s*===\s*['"]loading['"]/);
  assert.match(source, /dataStatus\s*===\s*['"]error['"]/);
  assert.match(source, /onClick=\{reloadData\}/);
  assert.match(source, /if \(!waiting\) return children;/);
});

test("veri sınırı kullanıcıya Türkçe durum iletisi sunar", () => {
  const source = read('src/components/shell/AppDataBoundary.jsx');
  for (const message of ['Veriler yükleniyor', 'Veriler yüklenemedi', 'Yeniden Dene']) {
    assert.ok(source.includes(message), message);
  }
});

test('ilk yükleme perdesi zoom-düzeltilmiş görünüm alanında ortalanır ve durum animasyonları canlı kalır', () => {
  const css = read('src/app/styles/stage.css');
  // Ekran karşılama sahnesini kullanır: yakınlaştırılmış gövdede de görünüm
  // alanının tamamını kaplar, içeriği ortalar.
  assert.match(read('src/components/shell/BootScreen.jsx'), /<Stage\s+className=\{`app-boot/);
  const stage = css.match(/^\.stage \{[^}]*\}/m)?.[0] || '';
  assert.match(stage, /position:\s*fixed;\s*inset:\s*0;/);
  assert.match(css.match(/^\.stage-main \{[^}]*\}/m)?.[0] || '', /align-content:\s*safe center/);
  assert.doesNotMatch(css, /\.reduce-motion\s+\.app-boot-progress\s*>\s*span/);
  assert.doesNotMatch(css, /\.reduce-motion\s+\.app-boot\s+\*/);
  assert.match(css, /\.app-boot-progress\s*>\s*span\s*\{[^}]*animation:\s*app-boot-sweep/s);
});

test("kalıcılık durumu kayıt hata ve başarılı kaydı ayırır", () => {
  const source = read('src/components/shell/PersistenceStatus.jsx');
  for (const message of ['Kaydediliyor…', 'Kaydetme hatası', 'Kaydedildi']) {
    assert.ok(source.includes(message), message);
  }
  assert.match(source, /onClick=\{clearPersistenceError\}/);
});

test("başarılı kayıt bildirimi geçicidir ve zamanlayıcısını temizler", () => {
  const source = read('src/components/shell/PersistenceStatus.jsx');
  assert.match(source, /setTimeout\(\(\)\s*=>\s*setShowSaved\(false\),\s*1800\)/);
  assert.match(source, /clearTimeout\(timer\)/);
});

test("ince ayar kancası sunucu çiziminde güvenlidir; bozuk tercihte varsayılana döner", () => {
  const source = read('src/hooks/useTweaks.js');
  assert.match(source, /typeof window\s*===\s*['"]undefined['"]/);
  assert.match(source, /JSON\.parse\(raw\)/);
  assert.match(source, /catch\s*\{\s*return defaults;\s*\}/s);
});

test("ince ayar kancası birleşik değeri sürümlü depo anahtarında saklar", () => {
  const source = read('src/hooks/useTweaks.js');
  assert.match(source, /mergen_rota_tweaks_v1/);
  // Birleştirme durum güncelleyicisinde, KALICILAŞTIRMA ise çizimden sonraki
  // etkide yapılır: React bir güncelleyiciyi birden çok kez çalıştırabildiği
  // için depolama yazması güncelleyicinin içinde saf olmayan bir yan etkiydi.
  assert.match(source, /setValues\(\(prev\)\s*=>\s*\(\{\s*\.\.\.prev,\s*\.\.\.edits\s*\}\)\)/s);
  // Eşleşme TEK bir etki geri çağırımıyla sınırlıdır: `[\s\S]*` etki sınırını
  // aşabiliyordu, bu yüzden yanlış bağımlılık dizisi taşıyan bir kalıcılaştırma
  // etkisi, DAHA SONRAKİ ilgisiz bir etkinin `[values]` dizisiyle eşleşip testi
  // yeşil bırakabiliyordu.
  assert.match(
    source,
    /useEffect\(\(\)\s*=>\s*\{(?:(?!useEffect)[\s\S])*?localStorage\.setItem\(STORAGE_KEY,\s*JSON\.stringify\(values\)\)(?:(?!useEffect)[\s\S])*?\},\s*\[values\]\)/
  );
  // Yazma TEK olmalıdır: yukarıdaki eşleşme DOĞRU bir etkinin varlığını
  // kanıtlar ama başka bir yerde (örneğin güncelleyicinin içinde) kalan İKİNCİ
  // bir `setItem` çağrısını dışlamaz. Kaldırılması gereken yazma yerinde
  // kalırken bu sınama yine yeşil olurdu.
  assert.equal(
    (source.match(/localStorage\.setItem\(STORAGE_KEY,\s*JSON\.stringify\(values\)\)/g) || []).length,
    1,
    'values yalnızca [values] etkisinde kalıcılaştırılmalıdır'
  );
});

test("ince ayar uygulama kancası her kalıcı görsel tercihi uygular", () => {
  const source = read('src/hooks/useApplyTweaks.js');
  for (const token of [
    'tweaks.theme',
    'tweaks.accent',
    'tweaks.density',
    'tweaks.fontScale',
    'tweaks.animations',
    'tweaks.showEmblem'
  ]) {
    assert.ok(source.includes(token), token);
  }
});

test("ince ayar uygulama kancası bütün desteklenen yoğunluk kiplerini eşler", () => {
  const source = read('src/hooks/useApplyTweaks.js');
  assert.match(source, /tweaks\.density\s*===\s*['"]compact['"]\s*\?\s*0\.85/);
  assert.match(source, /tweaks\.density\s*===\s*['"]spacious['"]\s*\?\s*1\.15/);
  assert.match(source, /--density/);
});

test("ince ayar uygulama kancası yapılandırılmış varsayılan vurguyu destekler", () => {
  const source = read('src/hooks/useApplyTweaks.js');
  assert.ok(Object.hasOwn(ACCENT_PRESETS, TWEAK_DEFAULTS.accent));
  assert.match(source, /applyAccent\(document.documentElement.style, tweaks.accent, ACCENT_PRESETS, TWEAK_DEFAULTS.accent\)/);
});

test("React kancası kullanan bütün istemci kabukları istemci sınırı bildirir", () => {
  const shellFiles = walk(path.join(ROOT, 'src/components/shell')).filter((file) => /\.jsx?$/.test(file));
  const violations = [];
  for (const file of shellFiles) {
    const source = fs.readFileSync(file, 'utf8');
    if (/\buse(?:State|Effect|Memo|Callback|Ref|Context|Reducer|LayoutEffect)\s*\(/.test(source)
      && !/^\s*['"]use client['"];?/m.test(source)) {
      violations.push(relative(file));
    }
  }
  assert.deepEqual(violations, []);
});

test("özellik görünümü dosyası uyumluluk veri dışa aktarımını içe aktarmaz", () => {
  const files = walk(path.join(ROOT, 'src/features')).filter((file) => /\.(?:js|jsx)$/.test(file));
  const violations = files.filter((file) => {
    const source = fs.readFileSync(file, 'utf8');
    return /from\s+['"][^'"]*\/lib\/data(?:\.js)?['"]/.test(source);
  }).map(relative);
  assert.deepEqual(violations, []);
});

test("kaynak dosyası odaklanmış veya atlanmış Node sınama bildirimi içermez", () => {
  const tests = walk(path.join(ROOT, 'test')).filter((file) => /\.test\.mjs$/.test(file));
  const violations = [];
  for (const file of tests) {
    const source = fs.readFileSync(file, 'utf8');
    if (/\btest\.(?:only|skip|todo)\s*\(/.test(source)) violations.push(relative(file));
  }
  assert.deepEqual(violations, []);
});

test("bütün sınama dosyaları katı iddia kullanır", () => {
  const tests = walk(path.join(ROOT, 'test')).filter((file) => /\.test\.mjs$/.test(file));
  const violations = tests.filter((file) => !fs.readFileSync(file, 'utf8').includes("node:assert/strict")).map(relative);
  assert.deepEqual(violations, []);
});

test("bütün sınama dosyaları Node koşucusunun adlandırma kuralıyla keşfedilir", () => {
  // `test/helpers/` yalnızca paylaşılan test altyapısını barındırır (uçtan uca
  // yığın kurulumu, bellek içi SQL Server ikizi). Bu dosyalar test tanımlamaz;
  // aşağıdaki ikinci kontrol bunu güvence altına alır.
  const nonConforming = walk(path.join(ROOT, 'test'))
    .filter((file) => path.extname(file) === '.mjs')
    .filter((file) => !file.endsWith('.test.mjs'))
    .filter((file) => !relative(file).startsWith('test/helpers/'))
    .map(relative);
  assert.deepEqual(nonConforming, []);

  const helpersWithTests = walk(path.join(ROOT, 'test', 'helpers'))
    .filter((file) => path.extname(file) === '.mjs')
    .filter((file) => /^\s*test\(/m.test(fs.readFileSync(file, 'utf8')))
    .map(relative);
  assert.deepEqual(helpersWithTests, []);
});
