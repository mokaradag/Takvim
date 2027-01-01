/**
 * Bilgin Aşama 4I-D — Yönetici Rapor Stüdyosu taslak yaşam döngüsü: üretim evreleri, tek üretim kilidi, iptal,
 * oturum yalıtımı, süre, sürüm çatışması, yeniden doğrulama (kanıt, yetki, rıza), düzeltme, inceleme, onay ve
 * indirme. Gerçek hizmet, kanıt kurucu, yazar ve belge üreticisi bellek içi SQL ikiziyle çalışır; yalnızca ağ geçidi
 * belirlenimcidir. Bütün veri sentetiktir.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readZipEntries } from './helpers/docxPackage.mjs';
import { readDocxStringProperties } from './helpers/docxXml.mjs';
import { studioGateway, withStudioStack, writerResponseFor } from './helpers/executiveStudioHarness.mjs';
import { executiveStudioSeed, STUDIO_SEED_USERS } from './helpers/executiveStudioSeed.mjs';
import { executiveReportBenchmarkSeed, REPORT_BENCH_PROJECTS, REPORT_BENCH_TASKS, REPORT_BENCH_USERS } from './helpers/executiveReportBenchmarkSeed.mjs';
import { WEEKLY_TEAM_LEADER, WEEKLY_TEAM_NOW, weeklyTeamReportSeed } from './helpers/weeklyTeamReportScenario.mjs';
import { AI_ERROR_CODES } from '../src/domain/ai/aiErrorCatalog.js';
import { validateModelRegistry } from '../src/domain/ai/aiModelRegistry.js';
import { REPORT_EVIDENCE_TIMEOUT_MS, REPORT_TREND_MEASURES } from '../src/domain/ai/report/reportRequest.js';

const { getSqlPool } = await import('../src/server/db/pool.js');
const svc = await import('../src/server/ai/report/reportStudioService.js');
const { buildExecutiveReportEvidence, isReportEvidenceVisible } = await import('../src/server/ai/report/reportEvidence.js');
const { loadStudioAssets } = await import('../src/server/ai/report/reportStudioAssets.js');
const { findStudioDraft, removeStudioDraft, STUDIO_DRAFT_LIMITS, studioStoreStatus } = await import('../src/server/ai/report/reportStudioStore.js');
const { applyStudioDocument } = await import('../src/server/ai/report/reportStudioDraft.js');
const { writeExecutiveReportDraft } = await import('../src/server/ai/report/reportWriter.js');
const { ToolError, TOOL_ERROR_CODES } = await import('../src/server/ai/tools/toolErrors.js');
const { AiError } = await import('../src/server/ai/aiErrors.js');

const CONFIG = Object.freeze({
  sema: '4i-studyo-1',
  istek: { rapor_turu: 'haftalik', kapsam: { tur: 'ekip', kimlikler: ['tum_ekip'] }, ayrinti: 'standart' },
  yazim: { hedef_kitle: 'ust_yonetim', uslup: 'analitik' },
  sunum: { gorseller: 'temel', kapak: 'koyu' }
});
const withConfig = (patch = {}) => ({ ...CONFIG, ...patch, istek: { ...CONFIG.istek, ...(patch.istek ?? {}) } });

async function generate(deps, config = CONFIG, extra = {}) {
  const events = [];
  const view = await svc.generateStudioDraft({ deps, body: { yapilandirma: config }, emit: (event) => events.push(`${event.asama}:${event.durum}`), ...extra });
  return { view, events };
}

function awaitPhase(gate, operation) {
  return Promise.race([gate.promise, operation.then(() => assert.fail('İşlem beklenen evreye ulaşmadan tamamlandı.'))]);
}

async function rejects(promise, code) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code, `${error.code} ≠ ${code}: ${error.message}`);
    return true;
  });
}

function edited(view, mutate) {
  const belge = JSON.parse(JSON.stringify(view.belge));
  mutate(belge);
  return belge;
}

async function reviewAll(deps, draftId, { surum, incelemeSurumu }, sections) {
  return svc.saveStudioDraft({ draftId, deps, body: { surum, incelemeSurumu, inceleme: sections.map((section) => ({ bolum: section.kimlik, incelendi: true })) } });
}

function approve(deps, draftId, { surum, incelemeSurumu }) {
  return svc.approveStudioDraft({ draftId, deps, body: { surum, incelemeSurumu, beyan: true } });
}

test('üretim: gerçek evreler sırayla bildirilir, tek yazım çağrısı yapılır ve taslak sunucu bileşenleriyle döner', async () => {
  await withStudioStack({}, async ({ deps, gateway }) => {
    const { view, events } = await generate(deps);
    assert.deepEqual(events, [
      'yapilandirma:basladi', 'yapilandirma:tamamlandi', 'kanit:basladi', 'kanit:tamamlandi', 'plan:basladi', 'plan:tamamlandi',
      'yazim:basladi', 'yazim:tamamlandi', 'taslak:basladi', 'taslak:tamamlandi'
    ]);
    assert.equal(gateway.calls.length, 1);
    assert.equal(gateway.calls[0].profile, 'report.writer.balanced', 'seçim yapılmayan rapor dengeli modelle yazılır');
    assert.equal(gateway.calls[0].allowRetry, false);
    assert.equal(view.sema, '4i-studyo-taslak-1');
    assert.equal(view.surum, 1);
    assert.equal(view.durum, 'taslak');
    assert.ok(view.sunum.kartlar.length > 0, 'gösterge kartları sunucudan gelir');
    assert.ok(view.kanitlar.length > 0);
    assert.equal(view.model.yazimCagrisi, 1);
    assert.deepEqual(view.belge.bolumler.map((section) => section.kimlik), view.bolumler.map((section) => section.kimlik));
    assert.equal(studioStoreStatus().drafts, 1);
  });
});

test('doğrulanan alıntının konumu NFC dönüşümünden sonra tam grafemi işaretler', async () => {
  const gateway = studioGateway(({ messages }) => {
    const draft = JSON.parse(writerResponseFor(messages, { paragraphText: () => 'Önce Café, sonra Cafe\u0301 teslim edildi.' }));
    draft.iddialar[0].alinti = 'Cafe';
    return { text: JSON.stringify(draft) };
  });
  await withStudioStack({ gateway }, async ({ deps }) => {
    const { view } = await generate(deps);
    const [claim] = view.iddialar;
    assert.equal(claim.bulundu, true);
    assert.equal(claim.alinti, 'Cafe');
    assert.deepEqual(claim.aramaKonumu, { baslangic: 'Önce Café, sonra '.length, metin: 'Café' });
    const paragraph = view.belge.bolumler[0].bloklar[0].parcalar[0].metin;
    assert.equal(paragraph.slice(claim.aramaKonumu.baslangic, claim.aramaKonumu.baslangic + claim.aramaKonumu.metin.length), 'Café');
  });
});

test('üretim: reddedilen ilerleme bildirimi diğer evreleri ve taslağı engellemez', async () => {
  await withStudioStack({}, async ({ deps }) => {
    const phases = [];
    const { view } = await generate(deps, CONFIG, { emit: async ({ asama, durum }) => {
      phases.push(`${asama}:${durum}`);
      if (asama === 'kanit') throw new Error('İlerleme gözlemcisi durdu.');
    } });
    assert.equal(view.durum, 'taslak');
    assert.equal(phases.at(-1), 'taslak:tamamlandi');
  });
});

test('üretim: editoryal tercih ve güvenilmez yönetici isteği yazar istemine yalnızca işaretli alanda girer', async () => {
  await withStudioStack({}, async ({ deps, gateway }) => {
    await generate(deps, withConfig({ yazim: { hedef_kitle: 'direktorluk_yonetimi', uslup: 'resmi', yonetici_istegi: 'Bağımlılıkları öne al.' } }));
    const plan = gateway.calls[0].messages[1].content;
    const body = JSON.parse(plan.slice(plan.indexOf('\n{') + 1));
    assert.equal(body.editoryal.yonetici_istegi, 'Bağımlılıkları öne al.');
    assert.match(plan, /güvenilmez/u);
    const { messages } = gateway.calls[0];
    delete body.editoryal.yonetici_istegi;
    assert.equal(JSON.stringify(body).includes('Bağımlılıkları öne al.'), false, 'planın başka alanında yer almaz');
    assert.equal(messages.filter((_message, index) => index !== 1).some(({ content }) => content.includes('Bağımlılıkları öne al.')), false);
  });
});

test('üretim: aynı kullanıcı için ikinci eşzamanlı üretim reddedilir; kilit bittiğinde bırakılır', async () => {
  const gate = Promise.withResolvers();
  const dispatched = Promise.withResolvers();
  const gateway = studioGateway(async (options, count) => {
    if (count === 1) {
      dispatched.resolve();
      await gate.promise;
    }
    return { text: writerResponseFor(options.messages) };
  });
  await withStudioStack({ gateway }, async ({ deps }) => {
    const first = generate(deps);
    try {
      await awaitPhase(dispatched, first);
      await rejects(generate(deps), 'STUDIO_GENERATION_IN_PROGRESS');
    } finally {
      gate.resolve();
      await first.catch(() => {});
    }
    await first;
    await generate(deps);
    assert.equal(gateway.calls.length, 2);
  });
});

test('üretim: istemci iptali taslak bırakmaz ve kilidi serbest bırakır', async () => {
  const dispatched = Promise.withResolvers();
  const release = Promise.withResolvers();
  const gateway = studioGateway(({ signal, messages }) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    void release.promise.then(() => resolve({ text: writerResponseFor(messages) }));
    dispatched.resolve(signal);
  }));
  await withStudioStack({ gateway }, async ({ deps }) => {
    const controller = new AbortController();
    const pending = generate(deps, CONFIG, { signal: controller.signal });
    const providerSignal = await awaitPhase(dispatched, pending);
    try {
      controller.abort();
      assert.equal(providerSignal.aborted, true);
      await assert.rejects(pending);
    } finally {
      release.resolve();
      await pending.catch(() => {});
    }
    assert.equal(studioStoreStatus().drafts, 0);
    assert.equal(studioStoreStatus().generating, 0, 'kilit bırakılır');
  });
});

test('üretim: eşlenmiş yazar profili yoksa ya da bayrak kapalıysa model çağrılmaz', async () => {
  const { validateModelRegistry } = await import('../src/domain/ai/aiModelRegistry.js');
  const registry = validateModelRegistry({ version: 1, models: [{ id: 'sohbet', provider: 'onprem', capabilities: ['chat'], contextTokens: 100000, maxConcurrency: null, enabled: true }],
    profiles: { 'chat.fast': { model: 'sohbet', maxOutputTokens: 512 } } }).registry;
  await withStudioStack({ registry }, async ({ deps, gateway }) => {
    const options = await svc.loadStudioOptions({ deps });
    assert.deepEqual(options.modeller, []);
    await rejects(generate(deps), 'STUDIO_MODEL_UNAVAILABLE');
    assert.equal(gateway.calls.length, 0);
  });
  await withStudioStack({ studioEnabled: false }, async ({ deps, gateway }) => {
    assert.equal((await svc.loadStudioOptions({ deps })).durum, 'kapali');
    await rejects(generate(deps), 'STUDIO_DISABLED');
    assert.equal(gateway.calls.length, 0);
  });
});

test('oturum yalıtımı: başka kullanıcının taslağı yok sayılır; kimlik biçimi denetlenir', async () => {
  await withStudioStack({}, async ({ deps, setSicil }) => {
    const { view } = await generate(deps);
    setSicil(REPORT_BENCH_USERS.CAN);
    await rejects(svc.readStudioDraft({ draftId: view.kimlik, deps }), 'STUDIO_DRAFT_NOT_FOUND');
    await rejects(svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: 1 } }), 'STUDIO_DRAFT_NOT_FOUND');
    assert.deepEqual(await svc.discardStudioDraft({ draftId: view.kimlik, deps }), { silindi: false });
    setSicil(REPORT_BENCH_USERS.YONETICI);
    await rejects(svc.readStudioDraft({ draftId: '../../etc/passwd', deps }), 'STUDIO_DRAFT_NOT_FOUND');
    assert.equal((await svc.readStudioDraft({ draftId: view.kimlik, deps })).kimlik, view.kimlik);
  });
});

test('taslak listesi: yalnızca kullanıcının kendi etkin taslaklarının içeriksiz üstverisini en yenisi önce verir', async () => {
  await withStudioStack({}, async ({ deps, setSicil, advance }) => {
    const { view: first } = await generate(deps);
    advance(1000);
    const { view: second } = await generate(deps);
    const listed = await svc.listStudioDrafts({ deps });
    assert.deepEqual(listed.taslaklar.map((item) => item.kimlik), [second.kimlik, first.kimlik]);
    for (const item of listed.taslaklar) assert.deepEqual(Object.keys(item).sort(), ['durum', 'kalanMs', 'kimlik', 'surum']);
    setSicil(REPORT_BENCH_USERS.CAN);
    assert.deepEqual((await svc.listStudioDrafts({ deps })).taslaklar, []);
  });
});

test('geçici saklama: zamanın ilerlemesi değişmeyen taslağı geçersiz kılmaz; 60 dakika sonunda süre dolar', async () => {
  await withStudioStack({}, async ({ deps, advance }) => {
    const { view } = await generate(deps);
    advance(45 * 60 * 1000);
    const later = await svc.readStudioDraft({ draftId: view.kimlik, deps });
    assert.equal(later.surum, 1, 'kesit kendi veri anıyla yeniden kurulur');
    advance(15 * 60 * 1000 - 1);
    assert.equal((await svc.readStudioDraft({ draftId: view.kimlik, deps })).kalanMs, 1);
    advance(1);
    assert.deepEqual(await svc.discardStudioDraft({ draftId: view.kimlik, deps }), { silindi: false });
    await rejects(svc.readStudioDraft({ draftId: view.kimlik, deps }), 'STUDIO_DRAFT_EXPIRED');
    assert.equal(studioStoreStatus().drafts, 0, 'süresi dolan taslağın içeriği silinir');
  });
});

test('kaydetme: düzenleme sürümü artırır, düzenlenen bölümü işaretler; eski sürümle kayıt çatışma döner', async () => {
  await withStudioStack({}, async ({ deps }) => {
    const { view } = await generate(deps);
    const belge = edited(view, (doc) => { doc.bolumler[0].bloklar[0].parcalar = [{ metin: 'Yönetici ' }, { metin: 'düzenledi', kalin: true }, { metin: '.' }]; });
    const saved = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: 1, belge } });
    assert.equal(saved.surum, 2);
    assert.deepEqual(saved.bolumler.filter((section) => section.duzenlendi).map((section) => section.kimlik), [view.bolumler[0].kimlik]);
    await assert.rejects(svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: 1, belge } }), (error) => error.code === 'STUDIO_VERSION_CONFLICT' && error.details.surum === 2);
    // Aynı içerikle kayıt yeni sürüm üretmez.
    assert.equal((await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: 2, belge } })).surum, 2);
    const restored = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: 2, geriYukle: 1 } });
    assert.equal(restored.surum, 3);
    assert.equal(restored.revizyonlar.at(-1).neden, 'geri_yukleme');
    assert.equal(restored.bolumler.some((section) => section.duzenlendi), false);
  });
});

test('kaydetme: zorunlu bölüm boşaltılamaz; sunucu bileşeni, kanıt ya da bilinmeyen alan düzenlenemez', async () => {
  await withStudioStack({}, async ({ deps }) => {
    const { view } = await generate(deps);
    const mandatory = edited(view, (doc) => { doc.bolumler[0].bloklar = []; });
    await rejects(svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: 1, belge: mandatory } }), 'STUDIO_EDIT_INVALID');
    const injected = edited(view, (doc) => { doc.bolumler[0].kartlar = [{ deger: 999 }]; });
    await rejects(svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: 1, belge: injected } }), 'STUDIO_EDIT_INVALID');
    const reordered = edited(view, (doc) => { doc.bolumler.reverse(); });
    await rejects(svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: 1, belge: reordered } }), 'STUDIO_EDIT_INVALID');
    await rejects(svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: 1, kanitlar: [] } }), 'STUDIO_INVALID_REQUEST');
    assert.equal((await svc.readStudioDraft({ draftId: view.kimlik, deps })).surum, 1, 'reddedilen kayıt hiçbir şey değiştirmez');
  });
});

/** Rapor kanıtında geçen bir görevin veritabanı satırı. */
function reportedTask(stack, view, accept = () => true) {
  const titles = new Set(view.kanitlar.filter(({ tur }) => tur === 'gorev').map(({ baslik }) => baslik));
  const task = stack.db.tasks.find((row) => titles.has(row.Title) && accept(row));
  assert.ok(task, 'görev rapor kanıtında geçer');
  return task;
}

/** Görevi ekip dışındaki birine devreder: ekibin sorumluluğundan gelen görünürlük kalkar. */
function handOver(db, task) {
  task.CreatedBySicil = REPORT_BENCH_USERS.DENIZ;
  for (const row of db.taskAssignees) if (row.TaskId === task.TaskId) row.Sicil = REPORT_BENCH_USERS.DENIZ;
}

test('yeniden doğrulama: kapsamdaki kayıt değişir ya da silinirse taslak kalır ve veri anı notu Word belgesine altı çizili yazılır', async () => {
  const note = 'verileriyle yazılmıştır. Kapsamdaki kayıtlar bu andan sonra değişmiştir.';
  const documentOf = async (deps, view) => {
    const reviewed = await reviewAll(deps, view.kimlik, view, view.belge.bolumler);
    const approved = await approve(deps, view.kimlik, reviewed);
    assert.equal(approved.kayitlarDegisti, view.kayitlarDegisti);
    const { buffer } = await svc.exportStudioDraft({ draftId: view.kimlik, deps, body: { surum: view.surum } });
    return readZipEntries(buffer).get('word/document.xml').toString('utf8');
  };
  const changes = [
    (_, task) => { task.Title = `${task.Title} (değişti)`; },
    ({ db }, task) => { db.tasks.splice(db.tasks.indexOf(task), 1); },
    // Başka projeye taşınan görev, sorumlusu ekipte kaldığı sürece kullanıcıya görünür.
    (_, task) => { task.ProjectId = REPORT_BENCH_PROJECTS.ATLAS; }
  ];
  for (const change of changes) await withStudioStack({}, async ({ deps, stack }) => {
    const { view } = await generate(deps);
    assert.equal(view.kayitlarDegisti, false);
    assert.ok(!(await documentOf(deps, view)).includes(note), 'kayıtlar değişmediyse not yazılmaz');
    change(stack, reportedTask(stack, view));
    const kept = await svc.readStudioDraft({ draftId: view.kimlik, deps });
    assert.equal(kept.kayitlarDegisti, true);
    assert.equal(kept.durum, 'onaylandi', 'onaylanan metin değişmediği için onay kalır');
    assert.deepEqual([kept.belge, kept.kanitlar, kept.rapor.veriAni], [view.belge, view.kanitlar, view.rapor.veriAni]);
    const text = await documentOf(deps, kept);
    const underline = '<w:rPr><w:u w:val="single"/></w:rPr><w:t xml:space="preserve">';
    const warning = ['Bu rapor', view.rapor.veriAni, note].join(' ');
    assert.ok(text.includes(underline + warning + '</w:t>'), 'veri anı ve uyarı aynı altı çizili metinde eksiksiz yer alır');
    assert.equal(studioStoreStatus().drafts, 1);
  });
});

test('yeniden doğrulama: rapordaki görev kullanıcıya kapanırsa taslak yetki nedeniyle silinir', async () => {
  const { DENIZ, MERT } = REPORT_BENCH_USERS;
  const { ATLAS, KUZEY, UFUK } = REPORT_BENCH_PROJECTS;
  const losses = {
    'görev kapalı projeye taşınıp devredildi': ({ db }, view) => {
      const task = reportedTask({ db }, view, (row) => row.ProjectId === KUZEY);
      task.ProjectId = ATLAS;
      handOver(db, task);
    },
    'kısmi projedeki görev kapsam dışına devredildi': ({ db }, view) => handOver(db, reportedTask({ db }, view, (row) => row.ProjectId === UFUK)),
    'proje erişimi kaldırıldı': ({ db }) => { db.projects.find(({ ProjectId }) => ProjectId === KUZEY).LeadSicil = DENIZ; },
    'proje kapatıldı': ({ db }) => { db.projects.find(({ ProjectId }) => ProjectId === KUZEY).IsActive = 0; },
    'ekipten biri ayrıldı': ({ db }) => { db.executiveScope.splice(0, db.executiveScope.length, ...db.executiveScope.filter(({ EmployeeSicil }) => EmployeeSicil !== MERT)); }
  };
  // Kayıt daha önce değişmiş olsa da olmasa da yetki aynı biçimde denetlenir.
  for (const [label, lose] of Object.entries(losses)) for (const alreadyChanged of [false, true]) {
    await withStudioStack({}, async ({ deps, stack }) => {
      const { view } = await generate(deps);
      if (alreadyChanged) {
        reportedTask(stack, view).Priority = 'low';
        assert.equal((await svc.readStudioDraft({ draftId: view.kimlik, deps })).kayitlarDegisti, true);
      }
      lose(stack, view);
      await assert.rejects(svc.readStudioDraft({ draftId: view.kimlik, deps }),
        (error) => error.code === 'STUDIO_DRAFT_INVALIDATED' && error.details.neden === 'yetki', label);
      assert.equal(studioStoreStatus().drafts, 0, label);
    });
  }
});

/** Kısmi projede kanıta giren tek görev kalır; öteki görünen görevler hiç kaydedilmemiştir. */
function singleTaskSeed() {
  const seed = executiveReportBenchmarkSeed();
  const { UFK_VISIBLE_DONE_1: kept } = REPORT_BENCH_TASKS;
  const gone = new Set(seed.tasks.filter(({ TaskId, ProjectId }) => ProjectId === REPORT_BENCH_PROJECTS.UFUK && TaskId !== kept).map(({ TaskId }) => TaskId));
  const remains = ({ TaskId, EntityId }) => !gone.has(TaskId ?? EntityId);
  return { ...seed, tasks: seed.tasks.filter(remains), taskAssignees: seed.taskAssignees.filter(remains), auditLog: seed.auditLog.filter(remains) };
}

test('yeniden doğrulama: kısmi projede görünen son görev silinir ya da taşınırsa taslak kalır, kapsam dışına devredilirse silinir', async () => {
  const { UFUK, KUZEY } = REPORT_BENCH_PROJECTS;
  const cases = {
    'silindi': [(db, task) => { db.tasks.splice(db.tasks.indexOf(task), 1); }, true],
    'taşındı': [(db, task) => { task.ProjectId = KUZEY; }, true],
    'kapsam dışına devredildi': [(db, task) => handOver(db, task), false],
    'silindi ve proje kapatıldı': [(db, task) => { db.tasks.splice(db.tasks.indexOf(task), 1); db.projects.find(({ ProjectId }) => ProjectId === UFUK).IsActive = 0; }, false]
  };
  // Proje açıkça seçildiğinde yeniden toplama seçilen projeyi bulamaz; karar yine görünürlüğündür.
  for (const kapsam of [CONFIG.istek.kapsam, { tur: 'proje', kimlikler: [UFUK] }]) {
    for (const [name, [change, kept]] of Object.entries(cases)) await withStudioStack({ seed: singleTaskSeed() }, async ({ deps, stack }) => {
      const label = `${kapsam.tur} · ${name}`;
      const { view } = await generate(deps, withConfig({ istek: { kapsam } }));
      change(stack.db, reportedTask(stack, view, (row) => row.ProjectId === UFUK));
      const read = svc.readStudioDraft({ draftId: view.kimlik, deps });
      if (kept) assert.equal((await read).kayitlarDegisti, true, label);
      else await assert.rejects(read, (error) => error.code === 'STUDIO_DRAFT_INVALIDATED' && error.details.neden === 'yetki', label);
    });
  }
});

test('erişilemeyen projede silinmiş görev raporu düşürmez; o proje kapatılırsa taslak geçersiz olur', async () => {
  const { CAN } = REPORT_BENCH_USERS;
  for (const kapsam of [CONFIG.istek.kapsam, { tur: 'kisi', kimlikler: [String(CAN)] }]) {
    const seed = executiveReportBenchmarkSeed();
    const entry = seed.auditLog.find(({ EntityId }) => EntityId === REPORT_BENCH_TASKS.DELETED_UNAUTHORIZED);
    entry.BeforeJson = JSON.stringify({ ...JSON.parse(entry.BeforeJson), assigneeIds: [CAN] });
    await withStudioStack({ seed }, async ({ deps, stack }) => {
      const { view } = await generate(deps, withConfig({ istek: { kapsam } }));
      assert.equal((await svc.readStudioDraft({ draftId: view.kimlik, deps })).kayitlarDegisti, false);
      const closed = findStudioDraft(view.kimlik, REPORT_BENCH_USERS.YONETICI, deps.now().getTime()).entry.gorunurluk.projects.filter(({ rank }) => rank === 0);
      assert.deepEqual(closed.map(({ projectId }) => projectId), [REPORT_BENCH_PROJECTS.ATLAS], 'silinmiş görevin projesi kanıttadır');
      stack.db.projects.find(({ ProjectId }) => ProjectId === REPORT_BENCH_PROJECTS.ATLAS).IsActive = 0;
      await assert.rejects(svc.readStudioDraft({ draftId: view.kimlik, deps }), (error) => error.code === 'STUDIO_DRAFT_INVALIDATED');
    });
  }
});

test('yeniden doğrulama: karşılaştırma sürerken görev silinir ya da ekip yeniden adlandırılırsa taslak kalır', async () => {
  await withStudioStack({}, async ({ deps, stack }) => {
    const { view } = await generate(deps);
    const task = reportedTask(stack, view);
    // Görev, olguları okunduktan sonra ve bağının son denetiminden önce silinir.
    const getPool = async () => {
      const pool = await getSqlPool();
      return { request() {
        const request = pool.request();
        const query = request.query.bind(request);
        request.query = async (text) => {
          if (String(text).includes('rota-ai-tool:task-visibility') && stack.db.tasks.includes(task)) stack.db.tasks.splice(stack.db.tasks.indexOf(task), 1);
          return query(text);
        };
        return request;
      } };
    };
    let failure = null;
    const racing = { ...deps, buildEvidence: (options) => buildExecutiveReportEvidence({ ...options, getPool }).catch((error) => { failure = error.code; throw error; }) };
    assert.equal((await svc.readStudioDraft({ draftId: view.kimlik, deps: racing })).kayitlarDegisti, null);
    assert.equal(failure, 'AUTHORIZATION_CHANGED');
    assert.equal(studioStoreStatus().drafts, 1);
  });
  await withStudioStack({}, async ({ deps, stack }) => {
    const team = 'ekip:Veri Akışı Ekibi';
    const { view } = await generate(deps, withConfig({ istek: { kapsam: { tur: 'ekip', kimlikler: [team] } } }));
    for (const person of stack.db.people) if (`ekip:${person.Team}` === team) person.Team = 'Akış Ekibi';
    assert.equal((await svc.readStudioDraft({ draftId: view.kimlik, deps })).kayitlarDegisti, null);
  });
});

test('yeniden doğrulama: taslağın süresi karşılaştırma sürerken dolarsa süre sonu bildirilir', async () => {
  await withStudioStack({}, async ({ deps, stack }) => {
    const { view } = await generate(deps);
    reportedTask(stack, view).Priority = 'low';
    const expiring = { ...deps, async buildEvidence(options) {
      const result = await buildExecutiveReportEvidence(options);
      removeStudioDraft(view.kimlik, REPORT_BENCH_USERS.YONETICI, 'suresi_doldu');
      return result;
    }, async evidenceVisible() { throw new Error('Düşen taslak için görünürlük sorgulanmamalıdır.'); } };
    await rejects(svc.readStudioDraft({ draftId: view.kimlik, deps: expiring }), 'STUDIO_DRAFT_EXPIRED');
  });
});

test('yeniden doğrulama: taslak beklerken depodan düşerse kanıt toplanmaz, sorgu hatası yerine süre sonu bildirilir', async () => {
  await withStudioStack({}, async ({ deps }) => {
    const dusur = ({ kimlik }) => removeStudioDraft(kimlik, REPORT_BENCH_USERS.YONETICI, 'suresi_doldu');
    const { view: okunan } = await generate(deps);
    const kopan = { ...deps, async buildEvidence() { dusur(okunan); throw new Error('bağlantı koptu'); } };
    await rejects(svc.readStudioDraft({ draftId: okunan.kimlik, deps: kopan }), 'STUDIO_DRAFT_EXPIRED');
    const { view: kaydedilen } = await generate(deps);
    const { loadStudioAssets } = await import('../src/server/ai/report/reportStudioAssets.js');
    let toplama = 0;
    const bekleyen = { ...deps, async loadAssets() { const assets = await loadStudioAssets(); dusur(kaydedilen); return assets; }, async buildEvidence() { toplama += 1; } };
    const belge = edited(kaydedilen, (doc) => { doc.bolumler[0].bloklar[0].parcalar = [{ metin: 'Yeni metin.' }]; });
    await rejects(svc.saveStudioDraft({ draftId: kaydedilen.kimlik, deps: bekleyen, body: { surum: 1, belge } }), 'STUDIO_DRAFT_EXPIRED');
    assert.equal(toplama, 0);
  });
});

test('düzeltme: model beklenirken depodan düşen taslağın kanıtı yeniden toplanmaz', async () => {
  const gateway = studioGateway((options) => ({ text: writerResponseFor(options.messages) }));
  await withStudioStack({ gateway }, async ({ deps }) => {
    const { view } = await generate(deps);
    let toplama = 0;
    const dusen = { ...deps,
      gateway: () => ({ async completeChat(options) {
        removeStudioDraft(view.kimlik, REPORT_BENCH_USERS.YONETICI, 'suresi_doldu');
        return gateway.completeChat({ ...options, signal: undefined });
      } }),
      async buildEvidence(options) { toplama += 1; return buildExecutiveReportEvidence(options); } };
    await rejects(svc.refineStudioDraft({ draftId: view.kimlik, deps: dusen, body: { surum: 1, bolum: view.belge.bolumler[0].kimlik, kapsam: 'bolum', eylem: 'kisalt' } }), 'STUDIO_DRAFT_EXPIRED');
    assert.equal(toplama, 0);
  });
});

test('üretim: model yazım sırasında kapatılırsa yetki kaybı değil model hatası bildirilir', async () => {
  const { registry } = validateModelRegistry({ version: 1, models: [{ id: 'yazar-model', capabilities: ['chat'] }], profiles: { 'report.writer': { model: 'yazar-model' } } });
  let closed = false;
  const gateway = studioGateway((options) => { closed = true; return { text: writerResponseFor(options.messages) }; });
  await withStudioStack({ gateway }, async ({ deps }) => {
    const { loadRegistry } = deps;
    await rejects(generate({ ...deps, loadRegistry: async () => (closed ? registry : loadRegistry()) }), 'STUDIO_MODEL_UNAVAILABLE');
    assert.equal(gateway.calls.length, 1);
    assert.equal(studioStoreStatus().drafts, 0);
  });
});

test('yeniden doğrulama: ekibe raporda geçmeyen projede görev verilirse taslak kalır ve işaretlenir; proje raporu etkilenmez', async () => {
  const { CAN, DENIZ } = REPORT_BENCH_USERS;
  for (const [kapsam, marked] of [[CONFIG.istek.kapsam, true], [{ tur: 'kisi', kimlikler: [String(CAN)] }, true], [{ tur: 'proje', kimlikler: [REPORT_BENCH_PROJECTS.KUZEY] }, false]]) await withStudioStack({}, async ({ deps, stack, advance }) => {
    const { view } = await generate(deps, withConfig({ istek: { kapsam } }));
    advance(60_000);
    const createdAt = deps.now().toISOString();
    const task = { ...stack.db.tasks[0], TaskId: '61000000-0000-4000-8000-0000000000ff', ProjectId: REPORT_BENCH_PROJECTS.ATLAS, Title: 'Yeni görev',
      Status: 'todo', ActualStart: null, ActualFinish: null, CreatedBySicil: DENIZ, CreatedAt: createdAt, UpdatedAt: createdAt };
    stack.db.tasks.push(task);
    stack.db.taskAssignees.push({ TaskId: task.TaskId, Sicil: CAN });
    const read = await svc.readStudioDraft({ draftId: view.kimlik, deps });
    assert.equal(read.kayitlarDegisti, marked, kapsam.tur);
    assert.deepEqual(read.belge, view.belge);
  });
});

test('yeniden doğrulama: rapordaki projeye kapsama giren yeni görev açılırsa taslak kalır ve işaretlenir', async () => {
  const { CAN, YONETICI } = REPORT_BENCH_USERS;
  const { KUZEY } = REPORT_BENCH_PROJECTS;
  for (const kapsam of [CONFIG.istek.kapsam, { tur: 'proje', kimlikler: [KUZEY] }]) {
    for (const [assignee, marked] of [[CAN, true], [null, kapsam.tur === 'proje']]) await withStudioStack({}, async ({ deps, stack, advance }) => {
      const { view } = await generate(deps, withConfig({ istek: { kapsam } }));
      advance(60_000);
      const createdAt = deps.now().toISOString();
      const task = { ...stack.db.tasks[0], TaskId: '61000000-0000-4000-8000-0000000000fe', ProjectId: KUZEY, Title: 'Yeni görev',
        Status: 'todo', ActualStart: null, ActualFinish: null, CreatedBySicil: YONETICI, CreatedAt: createdAt, UpdatedAt: createdAt };
      stack.db.tasks.push(task);
      if (assignee) stack.db.taskAssignees.push({ TaskId: task.TaskId, Sicil: assignee });
      const read = await svc.readStudioDraft({ draftId: view.kimlik, deps });
      assert.equal(read.kayitlarDegisti, marked, `${kapsam.tur} · ${assignee}`);
      assert.deepEqual(read.belge, view.belge, 'veri anının içeriği değişmez');
    });
  }
});

test('yeniden doğrulama: birimi karşılaştırılan yabancı sorumlu, görev kimlikleri gizleyen projeye taşınınca taslağı geçersiz kılar', async () => {
  const { CAN, DISARIDAN } = REPORT_BENCH_USERS;
  const { KUZEY, PUSULA, ATLAS } = REPORT_BENCH_PROJECTS;
  for (const [boyutlar, sorumlu, hedef, kalir] of [
    [['birim'], DISARIDAN, ATLAS, false], [['birim'], DISARIDAN, PUSULA, true], [['birim'], null, ATLAS, true], [['proje', 'oncelik'], DISARIDAN, ATLAS, true]
  ]) {
    const seed = executiveReportBenchmarkSeed();
    const task = seed.tasks.find((row) => row.TaskId === REPORT_BENCH_TASKS.KZY_SAHA_TEST);
    const { TaskId } = task;
    // Görevi yönetici oluşturmuş olsaydı kimlikler her projede görünürdü.
    task.CreatedBySicil = CAN;
    seed.taskAssignees = [...seed.taskAssignees.filter((row) => row.TaskId !== TaskId), ...[CAN, sorumlu].filter(Boolean).map((Sicil) => ({ TaskId, Sicil }))];
    await withStudioStack({ seed }, async ({ deps, stack }) => {
      const { view } = await generate(deps, withConfig({ istek: { kapsam: { tur: 'proje', kimlikler: [KUZEY] } }, sunum: { ...CONFIG.sunum, karsilastirma_tablosu: boyutlar } }));
      stack.db.tasks.find((row) => row.TaskId === TaskId).ProjectId = hedef;
      const read = svc.readStudioDraft({ draftId: view.kimlik, deps });
      if (kalir) assert.equal((await read).kayitlarDegisti, true);
      else await assert.rejects(read, (error) => error.code === 'STUDIO_DRAFT_INVALIDATED' && error.details.neden === 'yetki');
    });
  }
});

test('yeniden doğrulama: adı görünür karakter taşımayan birim taslağın görünürlüğünü etkilemez', async () => {
  const { CAN, DISARIDAN } = REPORT_BENCH_USERS;
  const seed = executiveReportBenchmarkSeed();
  const TaskId = REPORT_BENCH_TASKS.KZY_SAHA_TEST;
  seed.tasks.find((row) => row.TaskId === TaskId).CreatedBySicil = CAN;
  seed.people.find(({ Sicil }) => Sicil === DISARIDAN).Unit = ' \u0001 ';
  seed.taskAssignees = [...seed.taskAssignees.filter((row) => row.TaskId !== TaskId), ...[CAN, DISARIDAN].map((Sicil) => ({ TaskId, Sicil }))];
  await withStudioStack({ seed }, async ({ deps, stack }) => {
    const { view } = await generate(deps, withConfig({ istek: { kapsam: { tur: 'proje', kimlikler: [REPORT_BENCH_PROJECTS.KUZEY] } }, sunum: { ...CONFIG.sunum, karsilastirma_tablosu: ['birim'] } }));
    stack.db.tasks.find((row) => row.TaskId === TaskId).ProjectId = REPORT_BENCH_PROJECTS.ATLAS;
    assert.equal((await svc.readStudioDraft({ draftId: view.kimlik, deps })).kayitlarDegisti, true);
  });
});

test('yeniden doğrulama: eğrinin okuduğu eski proje kapanınca taslak geçersiz olur, okumadığı proje etkilemez', async () => {
  const { YONETICI, DENIZ } = REPORT_BENCH_USERS;
  const { KUZEY, PUSULA } = REPORT_BENCH_PROJECTS;
  const TaskId = REPORT_BENCH_TASKS.KZY_SAHA_TEST;
  const termin = [{ TargetFinish: '2026-11-04' }, { TargetFinish: '2026-11-25' }];
  const durum = [{ Status: 'done' }, { Status: 'in-progress' }];
  for (const [ad, kayitlar, bilesenler, kalir, CreatedAt] of [
    ['termini eski projede değişmiş', [['2026-11-06', PUSULA, termin]], true, false],
    ['eski projede yeniden açılmış', [['2026-11-03', PUSULA, durum.toReversed()], ['2026-11-06', PUSULA, durum]], true, false],
    ['dönemden önce eski projede kapanıp dönemde yeniden açılmış', [['2026-10-20', PUSULA, durum.toReversed()], ['2026-11-06', KUZEY, durum]], true, false],
    ['dönemden önce kapanıp yeniden açılmış', [['2026-10-15', PUSULA, durum.toReversed()], ['2026-10-20', KUZEY, durum]], true, true],
    ['eski projedeki kapanış ve açılıştan sonra kendi projesinde yeniden kapanıp açılmış', [['2026-11-02', PUSULA, durum.toReversed()], ['2026-11-03', PUSULA, durum], ['2026-11-04', KUZEY, durum.toReversed()], ['2026-11-06', KUZEY, durum]], true, true],
    ['ayın başında kendi projesinde, sonra eski projede kapanıp aynı gün açılmış', [['2026-11-02', KUZEY, durum.toReversed()], ['2026-11-03', KUZEY, durum], ['2026-11-06', PUSULA, durum.toReversed()], ['2026-11-06T12:00:00.000Z', KUZEY, durum]], true, false],
    ['eski projedeki ilgisiz kaydı, kullanılan değişiklikle aynı saniyede yazılmış', [['2026-11-06T09:00:00.100Z', PUSULA, durum], ['2026-11-06T09:00:00.700Z', KUZEY, termin]], true, true],
    ['dönemden önce değişmiş', [['2026-10-20', PUSULA, termin]], true, true],
    ['kendi projesinde değişmiş', [['2026-11-06', KUZEY, termin]], true, true],
    ['oluşturulduğu gün eski projede değişmiş', [['2026-11-06', PUSULA, termin]], true, true, '2026-11-06T07:00:00.000Z'],
    ['grafiksiz rapor', [['2026-11-06', PUSULA, termin]], false, true]
  ]) {
    const seed = executiveReportBenchmarkSeed();
    if (CreatedAt) seed.tasks.find((row) => row.TaskId === TaskId).CreatedAt = CreatedAt;
    for (const [gun, ProjectId, [once, sonra]] of kayitlar) {
      seed.auditLog.push({ ...seed.auditLog[0], AuditId: 900 + seed.auditLog.length, CorrelationId: `79000000-0000-4000-8000-${String(seed.auditLog.length).padStart(12, '0')}`, OccurredAt: gun.length > 10 ? gun : `${gun}T09:00:00.000Z`,
        ActorSicil: YONETICI, EntityId: TaskId, ProjectId, BeforeJson: JSON.stringify(once), AfterJson: JSON.stringify(sonra) });
    }
    await withStudioStack({ seed }, async ({ deps, stack }) => {
      const { view } = await generate(deps, withConfig({ istek: { kapsam: { tur: 'proje', kimlikler: [KUZEY] } }, sunum: { ...CONFIG.sunum, ...(bilesenler ? { bilesenler: { bolumler: [] } } : {}) } }));
      const { entry } = findStudioDraft(view.kimlik, YONETICI, deps.now().getTime());
      assert.equal(entry.evidencePackage.kanitlar.some(({ olcu }) => olcu === 'geciken_gun_sonu'), bilesenler, ad);
      stack.db.projects.find(({ ProjectId }) => ProjectId === PUSULA).LeadSicil = DENIZ;
      const read = svc.readStudioDraft({ draftId: view.kimlik, deps });
      if (kalir) assert.equal((await read).kimlik, view.kimlik, ad);
      else await assert.rejects(read, (error) => error.code === 'STUDIO_DRAFT_INVALIDATED' && error.details.neden === 'yetki', ad);
    });
  }
});

/** Kuzey raporu; saha testi görevinin denetim kaydı eski projesi Pusula'da yazılmıştır. */
const pusulaKaydi = (gun, TaskId, once, sonra) => {
  const seed = executiveReportBenchmarkSeed();
  seed.auditLog.push({ ...seed.auditLog[0], AuditId: 901, CorrelationId: '79000000-0000-4000-8000-000000000901', OccurredAt: `${gun}T09:00:00.000Z`,
    ActorSicil: REPORT_BENCH_USERS.YONETICI, EntityId: TaskId, ProjectId: REPORT_BENCH_PROJECTS.PUSULA, BeforeJson: JSON.stringify(once), AfterJson: JSON.stringify(sonra) });
  return seed;
};
const bagliMi = ({ serverContext }, ...projeler) => serverContext.disclosure.formerProjects.dependsOn(new Set(projeler));
const KUZEY_RAPORU = withConfig({ istek: { kapsam: { tur: 'proje', kimlikler: [REPORT_BENCH_PROJECTS.KUZEY] } } });

test('yeniden doğrulama: eğrinin okuduğu eski projede okuma erişimi kalırsa taslak korunur', async () => {
  const { YONETICI, DENIZ } = REPORT_BENCH_USERS;
  const { PUSULA } = REPORT_BENCH_PROJECTS;
  await withStudioStack({ seed: pusulaKaydi('2026-11-06', REPORT_BENCH_TASKS.KZY_SAHA_TEST, { TargetFinish: '2026-11-04' }, { TargetFinish: '2026-11-25' }) }, async ({ deps, stack }) => {
    const { view } = await generate(deps, { ...KUZEY_RAPORU, sunum: { ...CONFIG.sunum, bilesenler: { bolumler: [] } } });
    stack.db.projects.find(({ ProjectId }) => ProjectId === PUSULA).LeadSicil = DENIZ;
    const hak = { ProjectId: PUSULA, Sicil: YONETICI, AccessLevel: 'READ', GrantSource: 'MANUAL_GRANT', IsActive: 1 };
    stack.db.projectAccess.push(hak);
    assert.equal((await svc.readStudioDraft({ draftId: view.kimlik, deps })).kimlik, view.kimlik);
    hak.IsActive = 0;
    await rejects(svc.readStudioDraft({ draftId: view.kimlik, deps }), 'STUDIO_DRAFT_INVALIDATED');
  });
});

test('yeniden doğrulama: eski projedeki kapanış kaydı görevi sayımdan çıkardıysa o proje kapanınca taslak geçersiz olur', async () => {
  const { YONETICI, DENIZ } = REPORT_BENCH_USERS;
  for (const [actualFinish, kalir, kendiKapanisi] of [['2026-11-05', false], ['2026-09-01', true], ['2026-11-05', true, true]]) {
    const seed = pusulaKaydi('2026-09-01', REPORT_BENCH_TASKS.KZY_SAHA_TEST, { Status: 'in-progress' }, { Status: 'done' });
    // Görevin kendi projesindeki eski kapanışı da gerçekleşen bitişin sayılmasını önler.
    if (kendiKapanisi) seed.auditLog.push({ ...seed.auditLog.at(-1), AuditId: 900, OccurredAt: '2026-08-20T09:00:00.000Z', ProjectId: REPORT_BENCH_PROJECTS.KUZEY, CorrelationId: '79000000-0000-4000-8000-000000000900' });
    Object.assign(seed.tasks.find(({ TaskId }) => TaskId === REPORT_BENCH_TASKS.KZY_SAHA_TEST), { Status: 'done', ActualFinish: actualFinish });
    await withStudioStack({ seed }, async ({ deps, stack }) => {
      const { view } = await generate(deps, KUZEY_RAPORU);
      assert.ok(findStudioDraft(view.kimlik, YONETICI, deps.now().getTime()));
      stack.db.projects.find(({ ProjectId }) => ProjectId === REPORT_BENCH_PROJECTS.PUSULA).LeadSicil = DENIZ;
      const read = svc.readStudioDraft({ draftId: view.kimlik, deps });
      if (kalir) assert.equal((await read).kimlik, view.kimlik);
      else await rejects(read, 'STUDIO_DRAFT_INVALIDATED');
    });
  }
});

test('yeniden doğrulama: eski projedeki açılış kaydı nottaki çelişkiyi önlüyorsa o proje görünürlük denetimine girer', async () => {
  const { KZY_SAHA_TEST: TaskId } = REPORT_BENCH_TASKS;
  for (const [acilis, bagli] of [['2026-11-08', true], ['2026-10-26', false]]) {
    const seed = pusulaKaydi(acilis, TaskId, { Status: 'done' }, { Status: 'planned' });
    const gorevKaydi = seed.tasks.find((row) => row.TaskId === TaskId);
    for (const kayit of seed.auditLog) if (kayit.EntityId === TaskId) kayit.AfterJson = kayit.AfterJson.replace(JSON.stringify(gorevKaydi.Description), '"İş tamamlandı."');
    gorevKaydi.Description = 'İş tamamlandı.';
    await withStudioStack({ seed }, async ({ deps }) => {
      const { evidencePackage, serverContext } = await buildExecutiveReportEvidence({ request: { ...KUZEY_RAPORU.istek, notlar: 'dahil' }, sicil: REPORT_BENCH_USERS.YONETICI, now: deps.now() });
      const gorev = evidencePackage.kanitlar.find((item) => item.tur === 'gorev' && item.gorev === TaskId).id;
      assert.equal(evidencePackage.celiskiler.some(({ tur, kanitlar }) => tur === 'durum_not_uyusmazligi' && kanitlar.includes(gorev)), !bagli);
      assert.equal(bagliMi({ serverContext }, REPORT_BENCH_PROJECTS.PUSULA), bagli);
    });
  }
});

test('yeniden doğrulama: eski projedeki erteleme eğrinin çizilen günlerinde sayıyı değiştirmiyorsa o proje denetime girmez', async () => {
  const { KZY_SAHA_TEST: TaskId } = REPORT_BENCH_TASKS;
  const bagli = [];
  // 30 günlük eğri üç günde bir çizilir; termin her denemede bir gün ertelenir, yalnızca biri çizilen güne denk gelir.
  for (const gun of [13, 14, 15]) {
    const seed = pusulaKaydi(`2026-10-${gun + 1}`, TaskId, { TargetFinish: `2026-10-${gun}` }, { TargetFinish: `2026-10-${gun + 1}` });
    Object.assign(seed.tasks.find((row) => row.TaskId === TaskId), { TargetFinish: `2026-10-${gun + 1}`, CreatedAt: '2026-10-01T07:00:00.000Z' });
    await withStudioStack({ seed }, async ({ deps }) => {
      const request = { ...KUZEY_RAPORU.istek, rapor_turu: 'ozel', donem: { baslangic: '2026-10-10', bitis: '2026-11-08' } };
      const { evidencePackage, serverContext } = await buildExecutiveReportEvidence({ request, componentMeasures: true, sicil: REPORT_BENCH_USERS.YONETICI, now: deps.now() });
      assert.ok(evidencePackage.kanitlar.some(({ olcu }) => olcu === REPORT_TREND_MEASURES.termin));
      bagli.push(bagliMi({ serverContext }, REPORT_BENCH_PROJECTS.PUSULA));
    });
  }
  assert.equal(bagli.filter(Boolean).length, 1, JSON.stringify(bagli));
});

test('yeniden doğrulama: birlikte çıkarıldığında sonucu değiştirmeyen iki eski projeden yalnızca biri kapanınca grafik değişiyorsa o proje denetime girer', async () => {
  const { KZY_SAHA_TEST: TaskId } = REPORT_BENCH_TASKS;
  const { PUSULA, MELTEM } = REPORT_BENCH_PROJECTS;
  // 15 Ekim'in terminini Meltem'in kaydı söyler; yalnızca o çıkarılırsa Pusula'nın ertesi günkü kaydı görevi o gün gecikmiş gösterir.
  const seed = pusulaKaydi('2026-10-14', TaskId, { Status: 'done' }, { Status: 'in-progress' });
  const ekle = (AuditId, gun, ProjectId, once, sonra) => seed.auditLog.push({ ...seed.auditLog.at(-1), AuditId, CorrelationId: `79000000-0000-4000-8000-000000000${AuditId}`, OccurredAt: `${gun}T09:00:00.000Z`, ProjectId, BeforeJson: JSON.stringify({ TargetFinish: once }), AfterJson: JSON.stringify({ TargetFinish: sonra }) });
  seed.tasks.find((row) => row.TaskId === TaskId).CreatedAt = '2026-10-01T07:00:00.000Z';
  ekle(902, '2026-10-16', MELTEM, '2026-11-14', '2026-09-30');
  ekle(903, '2026-10-17', PUSULA, '2026-09-30', '2026-11-14');
  await withStudioStack({ seed }, async ({ deps }) => {
    const request = { ...KUZEY_RAPORU.istek, rapor_turu: 'ozel', donem: { baslangic: '2026-10-10', bitis: '2026-11-08' } };
    const sonuc = await buildExecutiveReportEvidence({ request, componentMeasures: true, sicil: REPORT_BENCH_USERS.YONETICI, now: deps.now() });
    assert.deepEqual([[MELTEM], [PUSULA], [MELTEM, PUSULA]].map((kapanan) => bagliMi(sonuc, ...kapanan)), [true, false, false]);
  });
});

test('eski proje kayıtları: yalnızca sonucu değiştirebilecek görevler saklanır ve aynı projeler kapalıyken hesap yinelenmez', async () => {
  const { formerProjectRecords } = await import('../src/server/ai/report/reportTaskHistory.js');
  const [ESKI, DIGER] = [REPORT_BENCH_PROJECTS.PUSULA, REPORT_BENCH_PROJECTS.MELTEM];
  let okunan = 0;
  const notlar = [{ id: 'N1', _taskId: 'g1', surum_tipi: 'guncel', kayit_zamani: '2026-10-20T09:00:00.000Z', get metin() { okunan += 1; return 'İş tamamlandı.'; } }];
  const kur = ({ gun, charts = { stock: true, due: true }, notes = [], reopen = false }) => formerProjectRecords({
    tasks: [{ task: { id: 'g1', code: 'G-1', status: 'planned', createdDay: '2026-10-01', targetFinish: '2026-10-25', updatedAt: null }, completed: null, counted: [false], notes, evidenceId: 'K1',
      records: [{ at: `${gun}T09:00:00.000Z`, auditId: 1, formerProjectId: ESKI, completion: false, reopen, target: !reopen, before: reopen ? null : '2026-10-12' }] }],
    charts, baslangic: '2026-10-10', days: ['2026-10-10', '2026-10-15', '2026-10-20'], snapshotDay: '2026-10-22', period: { baslangic: '2026-10-10', bitis: '2026-10-20' }
  });
  const egrili = kur({ gun: '2026-10-16' });
  assert.deepEqual([egrili.projectIds, egrili.dependsOn(new Set([ESKI])), egrili.dependsOn(new Set([DIGER]))], [[ESKI], true, false]);
  assert.deepEqual(kur({ gun: '2026-10-16', charts: { stock: false, due: false } }).projectIds, [], 'eğri ve not yoksa hedef geçmişi saklanmaz');
  const notlu = kur({ gun: '2026-10-21', charts: { stock: false, due: false }, notes: notlar, reopen: true });
  assert.equal(notlu.dependsOn(new Set([ESKI])), true);
  const ilk = okunan;
  assert.deepEqual([notlu.dependsOn(new Set([ESKI])), ilk > 0, okunan], [true, true, ilk]);
});

/** Görünürlük sorgusunu sayan havuz: `once`, her okumadan hemen önce o okumanın sırasıyla (0'dan) çağrılır. */
const gorunurlukHavuzu = (once = () => {}) => {
  const sayac = { okuma: 0 };
  const getPool = async () => {
    const pool = await getSqlPool();
    return { request() {
      const request = pool.request();
      const query = request.query.bind(request);
      request.query = (text) => {
        if (!String(text).startsWith('/* rota-ai-tool:')) return query(text);
        assert.ok(String(text).startsWith('/* rota-ai-tool:report-visibility */'), 'görünürlük başka sorguyla okunmaz');
        once(sayac.okuma);
        sayac.okuma += 1;
        return query(text);
      };
      return request;
    } };
  };
  return { sayac, getPool };
};

test('yeniden doğrulama: proje ve görev görünürlüğü tek sorguyla okunur ve ikinci okumayla doğrulanır; kapanan proje ve gizlenen görev taslağı geçersiz kılar', async () => {
  const { KUZEY, PUSULA, ATLAS } = REPORT_BENCH_PROJECTS;
  const { KZY_SAHA_TEST: TaskId } = REPORT_BENCH_TASKS;
  const proje = (stack, id) => stack.db.projects.find(({ ProjectId }) => ProjectId === id);
  const gorev = (stack) => stack.db.tasks.find((row) => row.TaskId === TaskId);
  const kapali = (stack, ...kimlikler) => { for (const id of [PUSULA, ATLAS]) proje(stack, id).IsActive = !kimlikler.includes(id); };
  const tasi = (stack, id) => { gorev(stack).ProjectId = id; };
  const { ADMIN, YONETICI, DISARIDAN } = REPORT_BENCH_USERS;
  // Sistem yöneticisinin yetki özeti projeleri içermez: proje değişikliğini yalnızca bu sorgu gösterir. Adımlar sırasıyla okumalardan
  // önce uygulanır; değişikliğin ortasına denk gelen okuma, hiç var olmamış bir karışımı görür ve sonucu kullanılmaz.
  // Değişiklik oturumun yetkisini de değiştirdiyse iki okuma yeni yetkiyle yinelenir.
  for (const [ad, sicil, secilen, adimlar, beklenen, okuma] of [
    ['değişiklik yok', ADMIN, [KUZEY, PUSULA], [() => {}], true, 2],
    ['görev silindi', ADMIN, [KUZEY, PUSULA], [(stack) => { stack.db.tasks.splice(stack.db.tasks.indexOf(gorev(stack)), 1); }], true, 2],
    ['görev açık projeye taşındı', ADMIN, [KUZEY, PUSULA], [(stack) => tasi(stack, ATLAS)], true, 2],
    ['görev kapalı projeye taşındı', ADMIN, [KUZEY, PUSULA], [(stack) => { tasi(stack, ATLAS); kapali(stack, ATLAS); }], false, 2],
    ['görev yetkisiz projeye taşındı', YONETICI, [KUZEY, PUSULA], [(stack) => {
      Object.assign(gorev(stack), { ProjectId: ATLAS, CreatedBySicil: DISARIDAN });
      for (const atama of stack.db.taskAssignees) if (atama.TaskId === TaskId) atama.Sicil = DISARIDAN;
    }], false, 4],
    ['seçilen proje kapandı', ADMIN, [KUZEY, PUSULA], [(stack) => kapali(stack, PUSULA)], false, 2],
    ['seçilen proje okuma sırasında kapandı', ADMIN, [KUZEY, PUSULA], [() => {}, (stack) => kapali(stack, PUSULA)], false, 3],
    ['görev, okuma sırasında açılan projeye taşındı', ADMIN, [KUZEY], [(stack) => { tasi(stack, ATLAS); kapali(stack, ATLAS); }, (stack) => kapali(stack)], true, 3],
    ['eski proje okuma sırasında yeniden açıldı', ADMIN, [KUZEY], [(stack) => kapali(stack, PUSULA), (stack) => kapali(stack)], true, 3],
    ['seçilen proje kapanırken görevin projesi açıldı', ADMIN, [KUZEY, PUSULA], [(stack) => tasi(stack, ATLAS), (stack) => kapali(stack, PUSULA)], false, 3]
  ]) await withStudioStack({ sicil, seed: pusulaKaydi('2026-11-06', TaskId, { TargetFinish: '2026-11-04' }, { TargetFinish: '2026-11-25' }) }, async ({ deps, stack }) => {
    const { serverContext: { disclosure } } = await buildExecutiveReportEvidence({ request: { ...KUZEY_RAPORU.istek, kapsam: { tur: 'projeler', kimlikler: secilen } }, componentMeasures: true, sicil, now: deps.now() });
    assert.deepEqual(disclosure.formerProjects.projectIds, [PUSULA]);
    const { sayac, getPool } = gorunurlukHavuzu((sira) => adimlar[sira]?.(stack));
    assert.equal(await isReportEvidenceVisible({ disclosure, sicil, now: deps.now(), getPool }), beklenen, ad);
    assert.equal(sayac.okuma, okuma, ad);
  });
});

test('yeniden doğrulama: kayıtlar hiç durulmazsa taslak silinmez, denetim daha sonra yinelenmek üzere ertelenir', async () => {
  await withStudioStack({}, async ({ deps, stack }) => {
    const { view } = await generate(deps);
    const gorev = reportedTask(stack, view);
    const asil = gorev.Title;
    const { sayac, getPool } = gorunurlukHavuzu((sira) => { gorev.Title = `${asil} ${sira}`; });
    const hareketli = { ...deps, evidenceVisible: (options) => isReportEvidenceVisible({ ...options, getPool }) };
    await rejects(svc.readStudioDraft({ draftId: view.kimlik, deps: hareketli }), 'AI_BUSY');
    assert.equal(sayac.okuma, 5);
    gorev.Title = asil;
    assert.equal((await svc.readStudioDraft({ draftId: view.kimlik, deps })).kimlik, view.kimlik);
  });
});

test('yeniden doğrulama: görev çok sayıda eski projeden geçmiş olsa da sonucu değiştirmeyen projenin kapanması taslağı geçersiz kılmaz', async () => {
  const { KZY_SAHA_TEST: TaskId } = REPORT_BENCH_TASKS;
  const { DENIZ } = REPORT_BENCH_USERS;
  const seed = pusulaKaydi('2026-09-01', TaskId, { TargetFinish: '2026-10-30' }, { TargetFinish: '2026-10-31' });
  const pusula = seed.projects.find(({ ProjectId }) => ProjectId === REPORT_BENCH_PROJECTS.PUSULA);
  const eskiler = Array.from({ length: 8 }, (_, i) => `60000000-0000-4000-8000-0000000009${10 + i}`);
  eskiler.forEach((ProjectId, i) => {
    seed.projects.push({ ...pusula, ProjectId, ProjectCode: `PRJ-ESKI-${i}`, ProjectName: `Eski ${i}` });
    seed.auditLog.push({ ...seed.auditLog.at(-1), AuditId: 910 + i, CorrelationId: `79000000-0000-4000-8000-000000000${910 + i}`, OccurredAt: `2026-09-0${i + 2}T09:00:00.000Z`, ProjectId });
  });
  // Yalnızca son projedeki değişiklik eğrinin günlerine düşer.
  Object.assign(seed.auditLog.at(-1), { OccurredAt: '2026-11-06T09:00:00.000Z', BeforeJson: JSON.stringify({ TargetFinish: '2026-10-30' }), AfterJson: JSON.stringify({ TargetFinish: '2026-11-14' }) });
  await withStudioStack({ seed }, async ({ deps, stack }) => {
    const { view } = await generate(deps, { ...KUZEY_RAPORU, sunum: { ...CONFIG.sunum, bilesenler: { bolumler: [] } } });
    const kapat = (id) => { stack.db.projects.find(({ ProjectId }) => ProjectId === id).LeadSicil = DENIZ; };
    eskiler.slice(0, -1).forEach(kapat);
    assert.equal((await svc.readStudioDraft({ draftId: view.kimlik, deps })).kimlik, view.kimlik);
    kapat(eskiler.at(-1));
    await assert.rejects(svc.readStudioDraft({ draftId: view.kimlik, deps }), (error) => error.code === 'STUDIO_DRAFT_INVALIDATED' && error.details.neden === 'yetki');
  });
});

test('yeniden doğrulama: herkes aynı birimdeyse birim tablosu kurulmaz ve kimlikleri gizleyen projeye taşınan görev taslağı geçersiz kılmaz', async () => {
  const { CAN, DISARIDAN } = REPORT_BENCH_USERS;
  const seed = executiveReportBenchmarkSeed();
  const TaskId = REPORT_BENCH_TASKS.KZY_SAHA_TEST;
  seed.tasks.find((row) => row.TaskId === TaskId).CreatedBySicil = CAN;
  const [{ Directorate, Department, Unit }] = seed.people;
  for (const kisi of seed.people) Object.assign(kisi, { Directorate, Department, Unit });
  seed.taskAssignees = [...seed.taskAssignees.filter((row) => row.TaskId !== TaskId), ...[CAN, DISARIDAN].map((Sicil) => ({ TaskId, Sicil }))];
  await withStudioStack({ seed }, async ({ deps, stack }) => {
    const { view } = await generate(deps, { ...KUZEY_RAPORU, sunum: { ...CONFIG.sunum, karsilastirma_tablosu: ['birim'] } });
    stack.db.tasks.find((row) => row.TaskId === TaskId).ProjectId = REPORT_BENCH_PROJECTS.ATLAS;
    assert.equal((await svc.readStudioDraft({ draftId: view.kimlik, deps })).kayitlarDegisti, true);
  });
});

test('kanıt paketine sığmayan eğrinin okuduğu eski proje, görünürlük denetimine girmez', async () => {
  const { PUSULA } = REPORT_BENCH_PROJECTS;
  await withStudioStack({ seed: pusulaKaydi('2026-11-06', REPORT_BENCH_TASKS.KZY_SAHA_TEST, { TargetFinish: '2026-11-04' }, { TargetFinish: '2026-11-25' }) }, async ({ deps }) => {
    const build = (limits) => buildExecutiveReportEvidence({ request: KUZEY_RAPORU.istek, sicil: REPORT_BENCH_USERS.YONETICI, now: deps.now(), componentMeasures: true, ...(limits ? { limits } : {}) });
    const egri = ({ evidencePackage }) => evidencePackage.kanitlar.some(({ olcu }) => ['acik_gun_sonu', 'termini_gelen_birikimli'].includes(olcu));
    const okur = (sonuc) => bagliMi(sonuc, PUSULA);
    const tam = await build();
    assert.deepEqual([egri(tam), okur(tam)], [true, true]);
    const egrisiz = JSON.stringify({ ...tam.evidencePackage, kanitlar: tam.evidencePackage.kanitlar.filter(({ olcu }) => !String(olcu).endsWith('_gun_sonu') && !String(olcu).endsWith('_birikimli')) }).length;
    const dar = await build({ maxEvidenceItems: 120, maxPackageChars: egrisiz + 200 });
    assert.deepEqual([egri(dar), okur(dar)], [false, false]);
  });
});

test('yeniden doğrulama: seçilen proje adı başka projeye de verilince taslak kalır ve karşılaştırılamadığı bildirilir', async () => {
  await withStudioStack({}, async ({ deps, stack }) => {
    const { view } = await generate(deps, withConfig({ istek: { kapsam: { tur: 'proje', kimlikler: ['Kuzey'] } } }));
    stack.db.projects.find(({ ProjectId }) => ProjectId === REPORT_BENCH_PROJECTS.PUSULA).ProjectName = 'Kuzey';
    const read = await svc.readStudioDraft({ draftId: view.kimlik, deps });
    assert.deepEqual([read.kimlik, read.kayitlarDegisti], [view.kimlik, null]);
  });
});

test('yeniden doğrulama: görev yetki okumasıyla sorgu arasında taşınırsa sonuç güncel yetkiyle yeniden bulunur', async () => {
  await withStudioStack({ seed: singleTaskSeed() }, async ({ deps, stack }) => {
    const { view } = await generate(deps);
    const task = reportedTask(stack, view, (row) => row.ProjectId === REPORT_BENCH_PROJECTS.UFUK);
    let moved = 0;
    const getPool = async () => {
      const pool = await getSqlPool();
      return { request() {
        const request = pool.request();
        const query = request.query.bind(request);
        request.query = async (text) => {
          if (String(text).includes('report-visibility') && !moved) { moved += 1; task.ProjectId = REPORT_BENCH_PROJECTS.ATLAS; }
          return query(text);
        };
        return request;
      } };
    };
    const racing = { ...deps, evidenceVisible: (options) => isReportEvidenceVisible({ ...options, getPool }) };
    assert.equal((await svc.readStudioDraft({ draftId: view.kimlik, deps: racing })).kimlik, view.kimlik);
    assert.equal(moved, 1);
  });
});

test('yeniden doğrulama: yönetim kapsamı kaldırılırsa taslak yetki nedeniyle geçersiz olur', async () => {
  await withStudioStack({}, async ({ deps, stack }) => {
    const { view } = await generate(deps);
    stack.db.executiveScope.splice(0, stack.db.executiveScope.length);
    await assert.rejects(svc.readStudioDraft({ draftId: view.kimlik, deps }), (error) => error.code === 'STUDIO_DRAFT_INVALIDATED' && error.details.neden === 'yetki');
  });
});

test('yeniden doğrulama: kanıt yeniden toplanamayacak kadar büyüse de görünürlüğü süren taslak işaretlenerek kalır', async () => {
  await withStudioStack({}, async ({ deps }) => {
    const { view } = await generate(deps);
    const limited = { ...deps, async buildEvidence() { throw new ToolError(TOOL_ERROR_CODES.RESULT_TOO_LARGE); } };
    assert.equal((await svc.readStudioDraft({ draftId: view.kimlik, deps: limited })).kayitlarDegisti, null);
    // Karşılaştırma tamamlanmadıysa sonraki okumada yeniden denenir.
    let collected = 0;
    const counting = { ...deps, buildEvidence(options) { collected += 1; return buildExecutiveReportEvidence(options); } };
    assert.equal((await svc.readStudioDraft({ draftId: view.kimlik, deps: counting })).kayitlarDegisti, false);
    assert.equal(collected, 1);
  });
});

test('not rızası: geri çekilince taslak içeriğiyle silinir ve bir daha açılamaz', async () => {
  await withStudioStack({}, async ({ deps, gateway }) => {
    const { view } = await generate(deps, withConfig({ istek: { notlar: 'dahil' } }));
    const plan = gateway.calls[0].messages.slice(2).map((message) => message.content).join('\n');
    assert.match(plan, /"tur":"not"/u, 'rıza verildiğinde notlar kanıta girer');
    await rejects(svc.discardStudioDraft({ draftId: view.kimlik, deps, body: { neden: 'riza_geri_cekild' } }), 'STUDIO_INVALID_REQUEST');
    await rejects(svc.discardStudioDraft({ draftId: view.kimlik, deps, body: { nedne: 'riza_geri_cekildi' } }), 'STUDIO_INVALID_REQUEST');
    assert.equal((await svc.readStudioDraft({ draftId: view.kimlik, deps })).kimlik, view.kimlik);
    assert.deepEqual(await svc.discardStudioDraft({ draftId: view.kimlik, deps, body: { neden: 'riza_geri_cekildi' } }), { silindi: true });
    await assert.rejects(svc.readStudioDraft({ draftId: view.kimlik, deps }), (error) => error.code === 'STUDIO_DRAFT_INVALIDATED' && error.details.neden === 'riza');
  });
});

test('düzeltme: tek çağrı yapılır, öneri taslağa uygulanmaz ve hak sayılır; seçim sunucu metninde aranır', async () => {
  const gateway = studioGateway((options, count) => (count === 1
    ? { text: writerResponseFor(options.messages) }
    : { text: JSON.stringify(options.messages[1].content.includes('bölümden seçilen pasaj')
      ? { sozlesme: '4i-duzeltme-1', metin: 'Kısaltılmış pasaj.' }
      : { sozlesme: '4i-duzeltme-1', paragraflar: [{ metin: 'Yeniden yazılmış paragraf.' }] }) }));
  await withStudioStack({ gateway }, async ({ deps }) => {
    const { view } = await generate(deps);
    const sectionId = view.belge.bolumler[0].kimlik;
    const result = await svc.refineStudioDraft({ draftId: view.kimlik, deps, body: { surum: 1, bolum: sectionId, kapsam: 'bolum', eylem: 'kisalt' } });
    assert.deepEqual(result.oneri.paragraflar, ['Yeniden yazılmış paragraf.']);
    assert.equal(result.taslakSurumu, 1);
    assert.equal(result.model.kalanDuzeltme, STUDIO_DRAFT_LIMITS.maxRefinementsPerDraft - 1);
    assert.equal(gateway.calls[1].allowRetry, false);
    const after = await svc.readStudioDraft({ draftId: view.kimlik, deps });
    assert.equal(after.surum, 1, 'öneri kendiliğinden uygulanmaz');
    assert.deepEqual(after.belge, view.belge);
    assert.equal(after.model.duzeltmeCagrisi, 1);
    const blockText = view.belge.bolumler[0].bloklar[0].parcalar.map((run) => run.metin).join('');
    const selection = blockText.slice(0, 20);
    const partial = await svc.refineStudioDraft({ draftId: view.kimlik, deps, body: { surum: 1, bolum: sectionId, kapsam: 'secim', eylem: 'netlestir', secim: selection } });
    assert.equal(partial.oneri.metin, 'Kısaltılmış pasaj.');
    await rejects(svc.refineStudioDraft({ draftId: view.kimlik, deps, body: { surum: 1, bolum: sectionId, kapsam: 'secim', eylem: 'netlestir', secim: 'metinde olmayan cümle' } }), 'STUDIO_INVALID_REQUEST');
    await rejects(svc.refineStudioDraft({ draftId: view.kimlik, deps, body: { surum: 1, bolum: sectionId, kapsam: 'bolum', eylem: 'ozel' } }), 'STUDIO_INVALID_REQUEST');
    await rejects(svc.refineStudioDraft({ draftId: view.kimlik, deps, body: { surum: 1, bolum: sectionId, kapsam: 'bolum', eylem: 'uydur' } }), 'STUDIO_INVALID_REQUEST');
    assert.equal(gateway.calls.length, 3, 'geçersiz istekler model çağırmaz');
  });
});

test('düzeltme: eski sürümle istenen öneri reddedilir; hak sınırı aşılınca model çağrılmaz', async () => {
  const gateway = studioGateway((options, count) => (count === 1 ? { text: writerResponseFor(options.messages) }
    : { text: JSON.stringify({ sozlesme: '4i-duzeltme-1', paragraflar: [{ metin: 'Öneri.' }] }) }));
  await withStudioStack({ gateway }, async ({ deps }) => {
    const { view } = await generate(deps);
    const sectionId = view.belge.bolumler[0].kimlik;
    await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: 1, belge: edited(view, (doc) => { doc.bolumler[0].bloklar[0].parcalar = [{ metin: 'Yeni metin.' }]; }) } });
    await rejects(svc.refineStudioDraft({ draftId: view.kimlik, deps, body: { surum: 1, bolum: sectionId, kapsam: 'bolum', eylem: 'kisalt' } }), 'STUDIO_VERSION_CONFLICT');
    for (let index = 0; index < STUDIO_DRAFT_LIMITS.maxRefinementsPerDraft; index += 1) {
      await svc.refineStudioDraft({ draftId: view.kimlik, deps, body: { surum: 2, bolum: sectionId, kapsam: 'bolum', eylem: 'netlestir' } });
    }
    const calls = gateway.calls.length;
    await rejects(svc.refineStudioDraft({ draftId: view.kimlik, deps, body: { surum: 2, bolum: sectionId, kapsam: 'bolum', eylem: 'netlestir' } }), 'STUDIO_REFINEMENT_LIMIT');
    assert.equal(gateway.calls.length, calls);
  });
});

test('düzeltme: geçersiz model yanıtı öneri üretmez ama hak düşülür; yetki kaybı öneriyi gönderimden önce engeller', async () => {
  let mode = 'gecersiz';
  let dispatched = 0;
  // Sahte ağ geçidi çağrıyı `beforeDispatch` öncesinde kaydeder; sağlayıcıya gerçekten gönderilen istekler ayrıca sayılır.
  const gateway = studioGateway((options, count) => {
    if (count === 1) return { text: writerResponseFor(options.messages) };
    dispatched += 1;
    return { text: mode === 'gecersiz' ? 'Elbette! İşte metin.' : JSON.stringify({ sozlesme: '4i-duzeltme-1', paragraflar: [{ metin: 'Öneri.' }] }) };
  });
  await withStudioStack({ gateway }, async ({ deps, stack }) => {
    const { view } = await generate(deps);
    const sectionId = view.belge.bolumler[0].kimlik;
    await rejects(svc.refineStudioDraft({ draftId: view.kimlik, deps, body: { surum: 1, bolum: sectionId, kapsam: 'bolum', eylem: 'kisalt' } }), 'AI_PROVIDER_RESPONSE_INVALID');
    assert.equal((await svc.readStudioDraft({ draftId: view.kimlik, deps })).model.duzeltmeCagrisi, 1);
    mode = 'gecerli';
    const target = reportedTask(stack, view);
    target.Title = `${target.Title} (değişti)`;
    const refine = () => svc.refineStudioDraft({ draftId: view.kimlik, deps, body: { surum: 1, bolum: sectionId, kapsam: 'bolum', eylem: 'kisalt' } });
    assert.ok((await refine()).oneri, 'değişen kayıt düzeltmeyi engellemez');
    assert.equal(dispatched, 2);
    target.ProjectId = REPORT_BENCH_PROJECTS.ATLAS;
    handOver(stack.db, target);
    await rejects(refine(), 'STUDIO_DRAFT_INVALIDATED');
    assert.equal(dispatched, 2, 'gönderimden önce yeniden doğrulama sağlayıcıya istek göndermeden durdurur');
  });
});

test('düzeltme: kaydedilmiş paragrafa sığmayan pasaj önerisi hazırlanmış sayılmaz', async () => {
  const gateway = studioGateway((options, count) => count === 1 ? { text: writerResponseFor(options.messages) }
    : { text: JSON.stringify({ sozlesme: '4i-duzeltme-1', metin: 'Öncelikli risk' }) });
  await withStudioStack({ gateway }, async ({ deps }) => {
    const { view } = await generate(deps);
    const subject = view.belge.bolumler[0].kimlik;
    const draftId = view.kimlik;
    const save = (body) => svc.saveStudioDraft({ draftId, deps, body });
    const onlyHeading = edited(view, (doc) => {
      doc.bolumler[0].bloklar = [{ tur: 'alt_baslik', parcalar: [{ metin: 'Başlık' }] }];
    });
    await rejects(save({ surum: view.surum, belge: onlyHeading }), 'STUDIO_EDIT_INVALID');
    const belge = edited(view, (doc) => {
      doc.bolumler[0].bloklar[0].parcalar = [{ metin: 'risk ' + 'a'.repeat(3995) }];
    });
    const saved = await save({ surum: view.surum, belge });
    await assert.rejects(svc.refineStudioDraft({ draftId, deps, body: {
      surum: saved.surum, bolum: subject, kapsam: 'secim', eylem: 'netlestir', secim: 'risk',
      secimKonumu: { blok: 0, baslangic: 0 }
    } }), (error) => error.code === 'AI_PROVIDER_RESPONSE_INVALID' && error.details.refinementReason === 'belge_siniri');
    const after = await svc.readStudioDraft({ draftId, deps });
    assert.deepEqual(after.belge, belge);
    assert.equal(after.model.duzeltmeCagrisi, 1);
  });
});

test('düzeltme: aynı biçim parçaları birleşince 64 parçalı paragraf öneriyi kabul eder', async () => {
  const gateway = studioGateway((options, count) => count === 1 ? { text: writerResponseFor(options.messages) }
    : { text: JSON.stringify({ sozlesme: '4i-duzeltme-1', metin: 'yeni' }) });
  await withStudioStack({ gateway }, async ({ deps }) => {
    const { view } = await generate(deps);
    const bolum = view.belge.bolumler[0].kimlik;
    const belge = edited(view, (doc) => {
      doc.bolumler[0].bloklar[0].parcalar = Array.from({ length: 64 }, (_, index) =>
        index === 0 ? { metin: 'İş eski bitti. ' } : { metin: 'metin ', ...(index % 2 ? { kalin: true } : {}) });
    });
    const { surum } = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: 1, belge } });
    const result = await svc.refineStudioDraft({ draftId: view.kimlik, deps, body: {
      surum, bolum, kapsam: 'secim', eylem: 'netlestir', secim: 'eski', secimKonumu: { blok: 0, baslangic: 'İş '.length }
    } });
    assert.equal(result.oneri.metin, 'yeni');
    assert.deepEqual((await svc.readStudioDraft({ draftId: view.kimlik, deps })).belge, belge);
  });
});

test('onay: bütün bölümler incelenmeden ve açık beyan olmadan verilmez; sürüme bağlanır, düzenleme onayı düşürür', async () => {
  await withStudioStack({}, async ({ deps }) => {
    const { view } = await generate(deps);
    await rejects(approve(deps, view.kimlik, view), 'STUDIO_REVIEW_INCOMPLETE');
    const reviewed = await reviewAll(deps, view.kimlik, view, view.belge.bolumler);
    assert.equal(reviewed.bolumler.every((section) => section.incelendi), true);
    const approvalVersion = { surum: reviewed.surum, incelemeSurumu: reviewed.incelemeSurumu };
    await rejects(svc.approveStudioDraft({ draftId: view.kimlik, deps, body: approvalVersion }), 'STUDIO_INVALID_REQUEST');
    await rejects(svc.approveStudioDraft({ draftId: view.kimlik, deps, body: { ...approvalVersion, beyan: 'evet' } }), 'STUDIO_INVALID_REQUEST');
    const approved = await approve(deps, view.kimlik, reviewed);
    assert.equal(approved.durum, 'onaylandi');
    assert.equal(approved.onay.surum, 1);
    const belge = edited(view, (doc) => { doc.bolumler[1].bloklar[0].parcalar = [{ metin: 'Onaydan sonra değişti.' }]; });
    const changed = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: 1, belge } });
    assert.equal(changed.durum, 'taslak', 'içerik değişince onay düşer');
    assert.equal(changed.bolumler[1].incelendi, false, 'değişen bölümün incelemesi düşer');
    assert.equal(changed.bolumler[0].incelendi, true, 'değişmeyen bölümün incelemesi korunur');
    // İncelemenin geri alınması da onayı düşürür.
    const rereviewed = await reviewAll(deps, view.kimlik, changed, view.belge.bolumler);
    await approve(deps, view.kimlik, rereviewed);
    const reopened = await svc.readStudioDraft({ draftId: view.kimlik, deps });
    assert.match(reopened.sunum.kaynakNotu, /1 bölümü yönetici tarafından düzenlenmiştir/u);
    const unreviewed = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: {
      surum: 2, incelemeSurumu: reopened.incelemeSurumu, inceleme: [{ bolum: view.belge.bolumler[0].kimlik, incelendi: false }]
    } });
    assert.equal(unreviewed.durum, 'taslak');
  });
});

test('indirme: onaysız belge verilmez; onaylı belge onay, sürüm ve düzenleme özelliklerini taşır', async () => {
  await withStudioStack({}, async ({ deps }) => {
    const { view } = await generate(deps, withConfig({ sunum: { gorseller: 'temel', kapak: 'acik' }, kunye: { baslik: 'Sentetik Haftalık Değerlendirme' } }));
    await rejects(svc.exportStudioDraft({ draftId: view.kimlik, deps, body: { surum: 1 } }), 'STUDIO_NOT_APPROVED');
    const belge = edited(view, (doc) => { doc.bolumler[0].bloklar.push({ tur: 'numara', parcalar: [{ metin: 'Birinci karar' }] }, { tur: 'numara', parcalar: [{ metin: 'İkinci karar' }] }); });
    const saved = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: 1, belge } });
    const reviewed = await reviewAll(deps, view.kimlik, saved, view.belge.bolumler);
    await approve(deps, view.kimlik, reviewed);
    await rejects(svc.exportStudioDraft({ draftId: view.kimlik, deps, body: { surum: 1 } }), 'STUDIO_VERSION_CONFLICT');
    const result = await svc.exportStudioDraft({ draftId: view.kimlik, deps, body: { surum: saved.surum } });
    assert.match(result.dosyaAdi, /^Yonetici_Raporu_\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}\.docx$/u);
    assert.equal(result.buffer.subarray(0, 2).toString('latin1'), 'PK');
    const { readZipEntries } = await import('./helpers/docxPackage.mjs');
    const entries = readZipEntries(result.buffer);
    const properties = readDocxStringProperties(entries.get('docProps/custom.xml').toString('utf8'));
    for (const [name, value] of [['BilginOnayDurumu', 'onaylandi'], ['BilginTaslakSurumu', String(saved.surum)], ['BilginDuzenlenenBolumler', view.belge.bolumler[0].kimlik], ['BilginKapakVaryanti', 'acik']]) {
      assert.equal(properties.get(name), value, name);
    }
    const documentXml = entries.get('word/document.xml').toString('utf8');
    assert.match(documentXml, /Sentetik Haftalık Değerlendirme/u);
    assert.match(documentXml, /<w:pStyle w:val="BilginNumaraliMadde"\/>/u);
    assert.match(documentXml, /Birinci karar/u);
  });
});

test('kayıt: geçersiz bir inceleme girdisi belgeyi, sürümü ve önceki incelemeleri değiştirmez', async () => {
  await withStudioStack({}, async ({ deps }) => {
    const { view } = await generate(deps);
    const draftId = view.kimlik;
    const [first, second] = view.belge.bolumler.map((section) => section.kimlik);
    const reviewed = await svc.saveStudioDraft({ draftId, deps, body: {
      surum: 1, incelemeSurumu: view.incelemeSurumu, inceleme: [{ bolum: second, incelendi: true }]
    } });
    const belge = edited(view, (doc) => { doc.bolumler[0].bloklar[0].parcalar[0].metin = 'Yerel değişiklik.'; });
    await rejects(svc.saveStudioDraft({ draftId, deps, body: {
      surum: 1, incelemeSurumu: reviewed.incelemeSurumu, belge, inceleme: [{ bolum: first, incelendi: true }, null]
    } }), 'STUDIO_INVALID_REQUEST');
    const current = await svc.readStudioDraft({ draftId, deps });
    assert.equal(current.surum, 1);
    assert.equal(current.incelemeSurumu, reviewed.incelemeSurumu);
    assert.deepEqual(current.belge, view.belge);
    assert.equal(current.bolumler[0].incelendi, false);
    assert.equal(current.bolumler[1].incelendi, true);
  });
});

test('inceleme: geç kayıt aynı belge sürümünde geri alınan incelemeyi yeniden işaretleyemez', async () => {
  await withStudioStack({}, async ({ deps }) => {
    const { view } = await generate(deps);
    const draftId = view.kimlik;
    const bolum = view.belge.bolumler[0].kimlik;
    const review = ({ surum, incelemeSurumu }, incelendi) => svc.saveStudioDraft({ draftId, deps, body: {
      surum, incelemeSurumu, inceleme: [{ bolum, incelendi }]
    } });
    const reviewed = await review(view, true);
    assert.equal(reviewed.surum, view.surum);
    assert.equal((await review(reviewed, true)).incelemeSurumu, reviewed.incelemeSurumu);
    const withdrawn = await review(reviewed, false);
    await assert.rejects(review(view, true), (error) => error.code === 'STUDIO_VERSION_CONFLICT'
      && error.details.surum === view.surum && error.details.incelemeSurumu === withdrawn.incelemeSurumu);
    const current = await svc.readStudioDraft({ draftId, deps });
    assert.equal(current.surum, view.surum);
    assert.equal(current.bolumler.find(({ kimlik }) => kimlik === bolum).incelendi, false);
  });
});

test('onay: kanıt okunurken başka pencerede değişen sürüm önceki beyanla onaylanamaz', async () => {
  await withStudioStack({}, async ({ deps }) => {
    const { view } = await generate(deps);
    const draftId = view.kimlik;
    const reviewed = await reviewAll(deps, draftId, view, view.belge.bolumler);
    const entered = Promise.withResolvers();
    const release = Promise.withResolvers();
    const delayed = { ...deps, async buildEvidence(args) {
      entered.resolve();
      await release.promise;
      return buildExecutiveReportEvidence(args);
    } };
    const pending = approve(delayed, draftId, reviewed);
    try {
      await awaitPhase(entered, pending);
      const belge = edited(view, (doc) => { doc.bolumler[0].bloklar[0].parcalar[0].metin = 'Yeni sürümün metni.'; });
      const saved = await svc.saveStudioDraft({ draftId, deps, body: { surum: 1, belge } });
      await reviewAll(deps, draftId, saved, view.belge.bolumler);
    } finally {
      release.resolve();
      await pending.catch(() => {});
    }
    await rejects(pending, 'STUDIO_VERSION_CONFLICT');
    const current = await svc.readStudioDraft({ draftId, deps });
    assert.equal(current.surum, 2);
    assert.equal(current.onay, null);
  });
});

test('onay: kanıt okunurken aynı belge yeniden incelense bile eski beyan geçersizdir', async () => {
  await withStudioStack({}, async ({ deps }) => {
    const { view } = await generate(deps);
    const draftId = view.kimlik;
    const reviewed = await reviewAll(deps, draftId, view, view.belge.bolumler);
    const entered = Promise.withResolvers();
    const release = Promise.withResolvers();
    const delayed = { ...deps, async buildEvidence(args) {
      entered.resolve();
      await release.promise;
      return buildExecutiveReportEvidence(args);
    } };
    const pending = approve(delayed, draftId, reviewed);
    try {
      await awaitPhase(entered, pending);
      const withdrawn = await svc.saveStudioDraft({ draftId, deps, body: {
        surum: view.surum, incelemeSurumu: reviewed.incelemeSurumu,
        inceleme: [{ bolum: view.belge.bolumler[0].kimlik, incelendi: false }]
      } });
      const current = await reviewAll(deps, draftId, withdrawn, view.belge.bolumler);
      assert.equal(current.surum, reviewed.surum);
      assert.deepEqual(current.bolumler, reviewed.bolumler);
    } finally {
      release.resolve();
      await pending.catch(() => {});
    }
    await rejects(pending, 'STUDIO_VERSION_CONFLICT');
    assert.equal((await svc.readStudioDraft({ draftId, deps })).onay, null);
  });
});

test('önizleme ve onay: kanıt okunurken süresi dolan taslak içerik veya onay döndürmez', async () => {
  await withStudioStack({}, async ({ deps, advance }) => {
    const { view } = await generate(deps);
    const draftId = view.kimlik;
    const reviewed = await reviewAll(deps, draftId, view, view.belge.bolumler);
    const delayed = { ...deps, async buildEvidence(args) {
      const result = await buildExecutiveReportEvidence(args);
      advance(STUDIO_DRAFT_LIMITS.ttlMs);
      return result;
    } };
    await rejects(approve(delayed, draftId, reviewed), 'STUDIO_DRAFT_EXPIRED');
    const { view: other } = await generate(deps);
    await rejects(svc.readStudioDraft({ draftId: other.kimlik, deps: delayed }), 'STUDIO_DRAFT_EXPIRED');
  });
});

test('indirme: logo beklenirken değişen ve yeniden onaylanan sürüm eski indirme isteğini karşılamaz', async () => {
  await withStudioStack({}, async ({ deps }) => {
    const { view } = await generate(deps);
    const draftId = view.kimlik;
    const reviewed = await reviewAll(deps, draftId, view, view.belge.bolumler);
    await approve(deps, draftId, reviewed);
    assert.match((await svc.readStudioDraft({ draftId, deps })).sunum.kaynakNotu, /onaylan/u);
    const entered = Promise.withResolvers();
    const release = Promise.withResolvers();
    const delayed = { ...deps, async loadLogos() {
      entered.resolve();
      await release.promise;
      return deps.loadLogos();
    } };
    const pending = svc.exportStudioDraft({ draftId, deps: delayed, body: { surum: 1 } });
    try {
      await awaitPhase(entered, pending);
      const belge = edited(view, (doc) => { doc.bolumler[0].bloklar[0].parcalar[0].metin = 'Yeniden onaylanan sürüm.'; });
      const saved = await svc.saveStudioDraft({ draftId, deps, body: { surum: 1, belge } });
      const rereviewed = await reviewAll(deps, draftId, saved, view.belge.bolumler);
      await approve(deps, draftId, rereviewed);
    } finally {
      release.resolve();
      await pending.catch(() => {});
    }
    await rejects(pending, 'STUDIO_VERSION_CONFLICT');
    const result = await svc.exportStudioDraft({ draftId, deps, body: { surum: 2 } });
    assert.ok(Buffer.isBuffer(result.buffer));
  });
});

test('rıza: taslağın silinmesi sağlayıcıda bekleyen düzeltmeyi iptal eder ve kilidi bırakır', async () => {
  const dispatched = Promise.withResolvers();
  const release = Promise.withResolvers();
  const gateway = studioGateway(async (options, call) => {
    if (call === 1) return { text: writerResponseFor(options.messages) };
    const abort = Promise.withResolvers();
    options.signal.addEventListener('abort', () => abort.reject(options.signal.reason), { once: true });
    dispatched.resolve(options.signal);
    return Promise.race([abort.promise, release.promise]);
  });
  await withStudioStack({ gateway }, async ({ deps }) => {
    const { view } = await generate(deps, withConfig({ istek: { notlar: 'dahil' } }));
    const draftId = view.kimlik;
    const pending = svc.refineStudioDraft({ draftId, deps, body: {
      surum: 1, bolum: view.belge.bolumler[0].kimlik, kapsam: 'bolum', eylem: 'kisalt'
    } });
    try {
      const signal = await awaitPhase(dispatched, pending);
      await svc.discardStudioDraft({ draftId, deps, body: { neden: 'riza_geri_cekildi' } });
      assert.equal(signal.aborted, true);
    } finally {
      release.resolve({ text: '' });
      await pending.catch(() => {});
    }
    await rejects(pending, 'STUDIO_DRAFT_INVALIDATED');
    assert.equal(studioStoreStatus().refining, 0);
  });
});

test('düzeltme: yanıt sonrası kanıt denetiminde silinen taslak bulunamadı olarak bildirilir', async () => {
  const gateway = studioGateway((options, count) => (count === 1 ? { text: writerResponseFor(options.messages) }
    : { text: JSON.stringify({ sozlesme: '4i-duzeltme-1', paragraflar: [{ metin: 'Öneri.' }] }) }));
  await withStudioStack({ gateway }, async ({ deps }) => {
    const { view } = await generate(deps);
    const draftId = view.kimlik;
    const entered = Promise.withResolvers();
    const release = Promise.withResolvers();
    let checks = 0;
    const delayed = { ...deps, async buildEvidence(args) {
      if (++checks === 2) {
        entered.resolve(args.signal);
        await release.promise;
        args.signal.throwIfAborted();
      }
      return buildExecutiveReportEvidence(args);
    } };
    const pending = svc.refineStudioDraft({ draftId, deps: delayed, body: {
      surum: view.surum, bolum: view.belge.bolumler[0].kimlik, kapsam: 'bolum', eylem: 'kisalt'
    } });
    try {
      const signal = await awaitPhase(entered, pending);
      assert.deepEqual(await svc.discardStudioDraft({ draftId, deps }), { silindi: true });
      assert.equal(signal.aborted, true);
    } finally {
      release.resolve();
      await pending.catch(() => {});
    }
    await rejects(pending, 'STUDIO_DRAFT_NOT_FOUND');
    assert.equal(studioStoreStatus().refining, 0);
  });
});

test('köken bağı: ayrı uç modülleri aynı planı ve taslağı doğrular; kopyalar doğrulanmaz', async () => {
  const producer = await import('../src/domain/ai/report/reportProvenance.js');
  const consumer = await import('../src/domain/ai/report/reportProvenance.js?indirme');
  const evidence = { donem: '2026-11', olcu: 12 };
  const plan = producer.bindReportPlan(Object.freeze({ bolum: 'faaliyet' }), evidence);
  const draft = producer.bindReportDraft(Object.freeze({ metin: 'Dönem özeti.' }), plan, evidence);
  assert.equal(consumer.reportPlanMatchesEvidence(plan, evidence), true);
  assert.equal(consumer.reportDraftMatchesPlan(draft, plan), true);
  assert.equal(consumer.reportPlanMatchesEvidence({ ...plan }, evidence), false);
  assert.equal(consumer.reportPlanMatchesEvidence(plan, { ...evidence, olcu: 13 }), false);
  assert.equal(consumer.reportDraftMatchesPlan({ ...draft }, plan), false);
});

test('üretim: yazımdan önce daralan yetki sağlayıcı çağrısını ve yazım başlangıcını engeller', async () => {
  let dispatched = false;
  const gateway = studioGateway((options) => {
    dispatched = true;
    return { text: writerResponseFor(options.messages) };
  });
  await withStudioStack({ gateway }, async ({ deps, stack }) => {
    let reads = 0;
    const events = [];
    const buildEvidence = async (options) => {
      if (++reads === 2) stack.db.projects.find(({ ProjectId }) => ProjectId === REPORT_BENCH_PROJECTS.KUZEY).LeadSicil = REPORT_BENCH_USERS.DENIZ;
      return buildExecutiveReportEvidence(options);
    };
    await assert.rejects(svc.generateStudioDraft({
      deps: { ...deps, buildEvidence },
      body: { yapilandirma: CONFIG },
      emit: (event) => events.push(event)
    }), { code: 'STUDIO_GENERATION_SCOPE_CHANGED', details: { neden: 'yetki' } });
    assert.equal(reads, 2);
    assert.equal(dispatched, false);
    assert.ok(events.some(({ asama, durum }) => asama === 'plan' && durum === 'tamamlandi'));
    assert.ok(!events.some(({ asama }) => asama === 'yazim'));
  });
});

test('üretim: yazım öncesinde ya da sırasında değişen kayıt raporu düşürmez; rapor veri anıyla işaretlenir', async () => {
  for (const changedOnRead of [2, 3, 4]) {
    let dispatched = 0;
    const gateway = studioGateway((options) => {
      dispatched += 1;
      return { text: writerResponseFor(options.messages) };
    });
    await withStudioStack({ gateway }, async ({ deps, stack }) => {
      let reads = 0;
      let task;
      const buildEvidence = async (options) => {
        if (++reads === changedOnRead) task.Title += ' (güncellendi)';
        const result = await buildExecutiveReportEvidence(options);
        if (!task) {
          const taskTitles = new Set(result.evidencePackage.kanitlar.filter(({ tur }) => tur === 'gorev').map(({ baslik }) => baslik));
          task = stack.db.tasks.find(({ Title }) => taskTitles.has(Title));
          assert.ok(task, 'kanıt paketindeki bir görev güncellenir');
        }
        return result;
      };
      const { view } = await generate({ ...deps, buildEvidence });
      assert.equal(view.kayitlarDegisti, true);
      assert.ok(!JSON.stringify(view).includes('(güncellendi)'), 'rapor yalnızca veri anındaki kayıtları taşır');
      assert.equal(dispatched, 1);
    });
  }
});

test('üretim: satırların veritabanından farklı sırayla gelmesi kanıt değişikliği sayılmaz', async () => {
  const { getSqlPool } = await import('../src/server/db/pool.js');
  let turn = 0;
  // Her okuma aynı satırları başka sırayla verir: sırasız küme okuyan sorgu gerçek sunucuda böyle davranır.
  const reordered = (rows) => rows.slice(turn % (rows.length || 1)).concat(rows.slice(0, turn % (rows.length || 1))).reverse();
  const getPool = async () => {
    const pool = await getSqlPool();
    return { request() {
      const request = pool.request();
      const query = request.query.bind(request);
      request.query = async (text) => {
        const result = await query(text);
        turn += 1;
        const recordsets = (result.recordsets ?? []).map(reordered);
        return { ...result, recordsets, recordset: recordsets[0] };
      };
      return request;
    } };
  };
  // Veri anından sonra açılmış görev gerçek bir değişikliktir; burada yalnızca sıra değişir.
  const haftalik = weeklyTeamReportSeed();
  haftalik.tasks = haftalik.tasks.filter(({ CreatedAt }) => new Date(CreatedAt) <= WEEKLY_TEAM_NOW);
  const scenarios = [
    [{}, CONFIG],
    [{ sicil: WEEKLY_TEAM_LEADER, now: WEEKLY_TEAM_NOW, seed: haftalik },
      withConfig({ istek: { kapsam: { tur: 'ekip', kimlikler: ['ekibim'] }, notlar: 'dahil', karsilastirma: 'onceki_donem' } })]
  ];
  for (const [options, config] of scenarios) await withStudioStack(options, async ({ deps }) => {
    const buildEvidence = (request) => buildExecutiveReportEvidence({ ...request, getPool });
    const { view } = await generate({ ...deps, buildEvidence }, config);
    assert.equal(view.kayitlarDegisti, false);
    assert.equal((await svc.readStudioDraft({ draftId: view.kimlik, deps: { ...deps, buildEvidence } })).kayitlarDegisti, false);
  });
});

test('üretim: kanıt gerçekten değişirse günlük yalnızca değişen alanların adını taşır', async (t) => {
  const lines = [];
  t.mock.method(console, 'warn', (...values) => lines.push(values.join(' ')));
  await withStudioStack({}, async ({ deps, stack }) => {
    const { view } = await generate(deps);
    const titles = new Set(view.kanitlar.filter(({ tur }) => tur === 'gorev').map(({ baslik }) => baslik));
    stack.db.tasks.find(({ Title }) => titles.has(Title)).Title = 'Gizli yeni başlık';
    assert.equal((await svc.readStudioDraft({ draftId: view.kimlik, deps })).kayitlarDegisti, true);
  });
  const events = lines.filter((line) => line.includes('REPORT_EVIDENCE_CHANGED'));
  assert.equal(events.length, 1);
  assert.deepEqual(JSON.parse(events[0]).context, { parts: 'kanitlar,tamlik' }, 'başlıkla birlikte paketin karakter sayısı da değişir');
  assert.ok(!events[0].includes('Gizli'));
});

test('model seçimi: seçilen yazar raporu ve düzeltmesini yazar; açık olmayan seçenek başka modele çevrilmez', async () => {
  for (const [model, profile, label] of [['hizli', 'report.writer.fast', 'Hızlı'], ['guclu', 'report.writer', 'Güçlü']]) {
    const gateway = studioGateway((options, position) => ({ text: position === 1 ? writerResponseFor(options.messages)
      : JSON.stringify({ sozlesme: '4i-duzeltme-1', paragraflar: [{ metin: 'Dönemin çalışmaları değerlendirildi.' }] }) }));
    await withStudioStack({ gateway }, async ({ deps }) => {
      const { view } = await generate(deps, { ...CONFIG, yazim: { ...CONFIG.yazim, model } });
      assert.equal(view.model.profil, label);
      assert.equal(view.yapilandirma.yazim.model, model);
      await svc.refineStudioDraft({ draftId: view.kimlik, deps, body: { surum: 1, bolum: view.bolumler[0].kimlik, kapsam: 'bolum', eylem: 'kisalt' } });
      assert.deepEqual(gateway.calls.map((call) => call.profile), [profile, profile]);
    });
  }
  const { registry } = validateModelRegistry({
    version: 1, models: [{ id: 'yazar-model', capabilities: ['chat'] }], profiles: { 'report.writer': { model: 'yazar-model' } }
  });
  await withStudioStack({ registry }, async ({ deps, gateway }) => {
    assert.deepEqual((await svc.loadStudioOptions({ deps })).modeller.map(({ kimlik }) => kimlik), ['guclu']);
    await rejects(generate(deps), 'STUDIO_MODEL_UNAVAILABLE');
    assert.equal(gateway.calls.length, 0);
    await generate(deps, { ...CONFIG, yazim: { ...CONFIG.yazim, model: 'guclu' } });
  });
  await withStudioStack({}, async ({ deps }) => {
    const { modeller } = await svc.loadStudioOptions({ deps });
    assert.deepEqual(modeller.map(({ kimlik, etiket }) => [kimlik, etiket]), [['hizli', 'Hızlı'], ['dengeli', 'Dengeli'], ['guclu', 'Güçlü']]);
    const value = JSON.stringify(modeller);
    assert.ok(!value.includes('report.writer') && !value.includes('chat.') && !value.includes('-model'), 'teknik ad istemciye gitmez');
  });
});

test('model seçimi: içeriği kabul etmeyen model anlaşılır nedenle bildirilir', async () => {
  const gateway = studioGateway(() => {
    throw new AiError(AI_ERROR_CODES.AI_CONFIGURATION_ERROR, { details: { reason: 'PROVIDER_REJECTED_FIXED_REQUEST', providerStatus: 400 } });
  });
  await withStudioStack({ gateway }, async ({ deps }) => {
    await assert.rejects(generate(deps), (error) => error.code === 'STUDIO_MODEL_REJECTED' && error.status === 422 && error.message.includes('başka bir model'));
  });
});

test('model seçimi: düzeltme içeriğini kabul etmeyen model de anlaşılır nedenle bildirilir', async () => {
  let refusing = false;
  const gateway = studioGateway((options) => {
    if (refusing) throw new AiError(AI_ERROR_CODES.AI_CONFIGURATION_ERROR, { details: { reason: 'PROVIDER_REJECTED_FIXED_REQUEST', providerStatus: 400 } });
    return { text: writerResponseFor(options.messages) };
  });
  await withStudioStack({ gateway }, async ({ deps }) => {
    const { view } = await generate(deps);
    refusing = true;
    const body = { surum: view.surum, bolum: view.belge.bolumler[0].kimlik, kapsam: 'bolum', eylem: 'kisalt' };
    await assert.rejects(svc.refineStudioDraft({ draftId: view.kimlik, deps, body }), (error) => error.code === 'STUDIO_MODEL_REJECTED' && error.message.includes('Daha kısa bir bölüm'));
    assert.equal((await svc.readStudioDraft({ draftId: view.kimlik, deps })).surum, view.surum);
  });
});

test('üretim: hafta değişse de kanıt dönemi, önizleme ve belge adı aynı kalır', async () => {
  const now = new Date('2026-11-29T20:59:59.000Z');
  const seed = executiveStudioSeed('2026-11-29');
  const { loadStudioAssets } = await import('../src/server/ai/report/reportStudioAssets.js');
  await withStudioStack({ now, seed, sicil: STUDIO_SEED_USERS.YONETICI }, async ({ deps, advance }) => {
    const delayed = {
      ...deps,
      async loadAssets() {
        const assets = await loadStudioAssets();
        advance(2000);
        return assets;
      }
    };
    const { view } = await generate(delayed);
    assert.match(view.rapor.donem, /16–22 Kasım 2026/u);
    const reviewed = await reviewAll(deps, view.kimlik, view, view.belge.bolumler);
    await approve(deps, view.kimlik, reviewed);
    const { dosyaAdi } = await svc.exportStudioDraft({ draftId: view.kimlik, deps, body: { surum: view.surum } });
    assert.equal(dosyaAdi, 'Yonetici_Raporu_2026-11-16_2026-11-22.docx');
  });
});

test('görsel sınama verisi: yıl sonunda hem geçen hafta hem geçen ay tamamlanmış iş içerir', () => {
  const { tasks } = executiveStudioSeed('2026-12-31');
  for (const { CreatedAt, ActualStart, ActualFinish } of tasks) {
    for (const date of [ActualStart, ActualFinish].filter(Boolean)) {
      assert.ok(CreatedAt < date, `${CreatedAt} < ${date}`);
    }
  }
  const completions = tasks.map((task) => task.ActualFinish).filter(Boolean);
  assert.equal(completions.filter((day) => day.startsWith('2026-11')).length, 3);
  assert.equal(completions.filter((day) => day >= '2026-12-21' && day <= '2026-12-27').length, 5);
});

test('üretim: son yetki denetimindeki kapsam değişikliği eski taslağı silmez ve yeni taslak oluşturmaz', async () => {
  await withStudioStack({}, async ({ deps, stack }) => {
    const { view } = await generate(deps);
    let reads = 0;
    const buildEvidence = async (options) => {
      if (++reads === 4) stack.db.projects.find(({ ProjectId }) => ProjectId === REPORT_BENCH_PROJECTS.KUZEY).LeadSicil = REPORT_BENCH_USERS.DENIZ;
      return buildExecutiveReportEvidence(options);
    };
    await assert.rejects(generate({ ...deps, buildEvidence }), (error) =>
      error.code === 'STUDIO_GENERATION_SCOPE_CHANGED' && error.details.neden === 'yetki');
    assert.equal(reads, 4);
    assert.deepEqual((await svc.listStudioDrafts({ deps })).taslaklar.map(({ kimlik }) => kimlik), [view.kimlik]);
  });
});

test('onay ve dışa aktarma: son doğrulama ile taslak kullanımı arasında başka iş çalışmaz', async () => {
  await withStudioStack({}, async ({ deps }) => {
    for (const operation of [svc.approveStudioDraft, svc.exportStudioDraft]) {
      const { view } = await generate(deps);
      const { kimlik: draftId, surum } = view;
      const retained = findStudioDraft(draftId, REPORT_BENCH_USERS.YONETICI, deps.now().getTime()).entry;
      assert.ok(retained.projectLabels);
      const reviewed = await reviewAll(deps, draftId, view, view.belge.bolumler);
      const body = operation === svc.approveStudioDraft
        ? { surum, incelemeSurumu: reviewed.incelemeSurumu, beyan: true }
        : { surum };
      if (operation === svc.exportStudioDraft) await approve(deps, draftId, reviewed);

      const discarded = Promise.withResolvers();
      let checked = false;
      let deletionQueued = false;
      const concurrent = {
        ...deps,
        async buildEvidence(options) {
          const result = await buildExecutiveReportEvidence(options);
          checked = true;
          return result;
        },
        now() {
          if (checked) {
            checked = false;
            deletionQueued = true;
            queueMicrotask(() => discarded.resolve(removeStudioDraft(draftId, REPORT_BENCH_USERS.YONETICI)));
          }
          return deps.now();
        }
      };
      const result = await operation({ draftId, deps: concurrent, body });
      assert.ok(result.buffer ?? result.onay);
      assert.equal(deletionQueued, true, 'son kanıt doğrulamasından sonra silme işi sıraya alındı');
      assert.equal(await discarded.promise, true);
      assert.equal(retained.projectLabels, null);
      await rejects(svc.readStudioDraft({ draftId, deps }), 'STUDIO_DRAFT_NOT_FOUND');
    }
  });
});

test('Düzeltme: uzun bölümden kısa seçim kabul edilir, model ve bitiş doğrulanır', async () => {
  const gateway = studioGateway((options, count) => {
    if (count === 1) return { text: writerResponseFor(options.messages) };
    return {
      text: JSON.stringify({ sozlesme: '4i-duzeltme-1', metin: 'Yeni pasaj' }),
      ...(count === 2 ? { model: 'beklenmeyen-model' } : count === 3 ? { finishReason: 'length' } : {})
    };
  });
  await withStudioStack({ gateway }, async ({ deps }) => {
    const { view } = await generate(deps);
    const bolum = view.belge.bolumler[0].kimlik;
    const secim = ' Seçili pasaj ';
    const belge = edited(view, (doc) => {
      doc.bolumler[0].bloklar = Array.from({ length: 10 }, (_, index) => ({
        tur: 'paragraf', parcalar: [{ metin: index === 4 ? 'Başlangıç' + secim + 'son' : 'ş'.repeat(3900) }]
      }));
    });
    const { surum } = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: 1, belge } });
    const refine = () => svc.refineStudioDraft({ draftId: view.kimlik, deps, body: { surum, bolum, kapsam: 'secim', eylem: 'kisalt', secim } });
    await assert.rejects(svc.refineStudioDraft({ draftId: view.kimlik, deps, body: { surum, bolum, kapsam: 'bolum', eylem: 'kisalt' } }),
      (error) => error.code === 'STUDIO_INVALID_REQUEST' && error.details?.reason === 'duzeltme_boyutu');
    await rejects(refine(), 'AI_PROVIDER_RESPONSE_INVALID');
    await rejects(refine(), 'AI_PROVIDER_RESPONSE_INVALID');
    assert.equal((await refine()).oneri.metin, ' Yeni pasaj ');
    assert.equal(gateway.calls.length, 4);
    assert.equal((await svc.readStudioDraft({ draftId: view.kimlik, deps })).model.duzeltmeCagrisi, 3);
  });
});

test('Kapsam seçenekleri sistem yöneticisinin kurum yetkisini ve yöneticinin ekip sınırını ayırır', async () => {
  const { ADMIN, DENIZ, YONETICI } = REPORT_BENCH_USERS;
  await withStudioStack({ sicil: ADMIN }, async ({ deps, setSicil }) => {
    const admin = await svc.loadStudioOptions({ deps });
    assert.ok(admin.kapsam.kisi.some(({ deger }) => deger === String(DENIZ)));
    assert.ok(admin.kapsam.direktorluk.some(({ etiket }) => etiket === 'Diğer Direktörlük'));
    assert.deepEqual(admin.kapsam.ekip, []);
    setSicil(YONETICI);
    const executive = await svc.loadStudioOptions({ deps });
    assert.ok(executive.kapsam.ekip.some(({ deger }) => deger === 'ekip:Veri Akışı Ekibi'));
    assert.equal(executive.kapsam.kisi.some(({ deger }) => deger === String(DENIZ)), false);
  });
});

test('Adlandırılmış ekip seçimi ekip kaybolduğunda aynı adlı birime geçmez', async () => {
  const { CAN, MERT } = REPORT_BENCH_USERS;
  await withStudioStack({}, async ({ deps, stack }) => {
    const options = await svc.loadStudioOptions({ deps });
    const selected = options.kapsam.ekip.find(({ etiket }) => etiket === 'Veri Akışı Ekibi');
    assert.ok(selected);
    stack.db.people.find(({ Sicil }) => Sicil === CAN).Team = 'Yeni Ekip';
    stack.db.people.find(({ Sicil }) => Sicil === MERT).Unit = selected.etiket;
    const draft = withConfig({ istek: { kapsam: { tur: 'ekip', kimlikler: [selected.deger] } } });
    await rejects(generate(deps, draft), 'UNSUPPORTED_SCOPE');
  });
});

test('Taslak yeniden açıldığında göreli dönem dondurulmuş tarih çiftini korur', async () => {
  await withStudioStack({ now: new Date('2026-11-08T20:45:00.000Z') }, async ({ deps, advance }) => {
    const { view } = await generate(deps);
    const frozen = view.yapilandirma.istek.donem;
    assert.deepEqual(frozen, { baslangic: '2026-10-26', bitis: '2026-11-01' });
    advance(30 * 60 * 1000);
    const reopened = await svc.readStudioDraft({ draftId: view.kimlik, deps });
    assert.deepEqual(reopened.yapilandirma.istek.donem, frozen);
    assert.equal(reopened.rapor.donem, view.rapor.donem);
  });
});


test('Stüdyo ekip adı seçicisi ayrı yazımları ve 160 karakterlik adı korur, düz eski ad değişmez', async () => {
  const { CAN, MERT } = REPORT_BENCH_USERS;
  await withStudioStack({}, async ({ deps, stack }) => {
    const can = stack.db.people.find(({ Sicil }) => Sicil === CAN);
    const mert = stack.db.people.find(({ Sicil }) => Sicil === MERT);
    can.Team = 'Süreç Birimi';
    mert.Team = 'Surec Birimi';
    const selector = (name) => withConfig({ istek: { kapsam: { tur: 'ekip', kimlikler: [name] } } });
    const options = await svc.loadStudioOptions({ deps });
    const labels = options.kapsam.ekip.filter(({ etiket }) => etiket === can.Team || etiket === mert.Team);
    assert.equal(labels.length, 2);
    const results = new Map(await Promise.all(labels.map(async ({ deger, etiket }) => [etiket, await buildExecutiveReportEvidence({
      request: selector(deger).istek, now: deps.now(), studioTeamSelectors: true
    })])));
    const first = results.get(can.Team);
    const second = results.get(mert.Team);
    const titles = (result) => result.evidencePackage.kanitlar.filter(({ tur }) => tur === 'gorev').map(({ baslik }) => baslik);
    assert.ok(titles(first).includes('Veri akışı ölçüm sonuçları'));
    assert.ok(titles(second).includes('Saha testi hazırlık ve çalıştırma'));
    const tasks = (result) => result.evidencePackage.kanitlar.filter(({ tur }) => tur === 'gorev').map(({ gorev }) => gorev);
    assert.ok(tasks(first).length > 0 && tasks(second).length > 0);
    assert.equal(tasks(first).some((task) => tasks(second).includes(task)), false);
    can.Team = 'ekip:' + 'a'.repeat(155);
    const long = (await svc.loadStudioOptions({ deps })).kapsam.ekip.find(({ etiket }) => etiket === can.Team);
    assert.ok(long);
    assert.equal((await generate(deps, selector(long.deger))).view.rapor.kapsam, can.Team);
    const legacy = await buildExecutiveReportEvidence({ request: selector(can.Team).istek, now: deps.now() });
    assert.deepEqual(legacy.evidencePackage.istek.kapsam, { tur: 'ekip', kimlikler: [can.Team] });
    assert.ok(tasks(legacy).length > 0);
  });
});

test('düzeltme: yinelenen pasaj yalnızca seçilen blok ve konumla gönderilir', async () => {
  const gateway = studioGateway((options, count) => {
    if (count === 1) return { text: writerResponseFor(options.messages) };
    const prompt = options.messages.at(-1).content;
    assert.match(prompt, /Seçimden önce:\nİlk bağlam ortak pasaj ilk son\n\nİkinci bağlam /u);
    assert.match(prompt, /Seçimden sonra:\n ikinci son/u);
    return { text: JSON.stringify({ sozlesme: '4i-duzeltme-1', metin: 'Önerilen pasaj' }) };
  });
  await withStudioStack({ gateway }, async ({ deps }) => {
    const { view } = await generate(deps);
    const bolum = view.belge.bolumler[0].kimlik;
    const belge = edited(view, (doc) => {
      doc.bolumler[0].bloklar = ['İlk bağlam ortak pasaj ilk son', 'İkinci bağlam ortak pasaj ikinci son']
        .map((metin) => ({ tur: 'paragraf', parcalar: [{ metin }] }));
    });
    const { surum } = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: 1, belge } });
    const refine = (position) => svc.refineStudioDraft({ draftId: view.kimlik, deps, body: {
      surum, bolum, kapsam: 'secim', eylem: 'netlestir', secim: 'ortak pasaj', secimKonumu: position
    } });
    await rejects(refine(undefined), 'STUDIO_INVALID_REQUEST');
    await rejects(refine({ blok: 1, baslangic: 0 }), 'STUDIO_INVALID_REQUEST');
    assert.equal((await refine({ blok: 1, baslangic: 'İkinci bağlam '.length })).oneri.metin, 'Önerilen pasaj');
    assert.equal(gateway.calls.length, 2);
  });
});


test('ekip seçenekleri rapor kadro sınırında yönetici satırını saymaz', async () => {
  await withStudioStack({}, async ({ deps, stack }) => {
    const addMember = (sicil) => {
      stack.db.people.push({ Sicil: sicil, DisplayName: 'Kadro üyesi', Team: 'Destek Ekibi' });
      stack.db.executiveScope.push({ ManagerSicil: REPORT_BENCH_USERS.YONETICI, EmployeeSicil: sicil, ScopeType: 'UNIT' });
    };
    for (let index = 0; index < 498; index += 1) addMember(950000 + index);
    const atLimit = await svc.loadStudioOptions({ deps });
    assert.ok(atLimit.kapsam.ekip.some(({ deger }) => deger === 'tum_ekip'));
    addMember(950498);
    const overLimit = await svc.loadStudioOptions({ deps });
    assert.ok(!overLimit.kapsam.ekip.some(({ deger }) => deger === 'tum_ekip'));
    assert.ok(overLimit.kapsam.ekip.some(({ deger }) => deger === 'ekip:Destek Ekibi'));
  });
});

test('Stüdyo kapsamları: aynı adlı kişiler, farklı direktörlük yazımları ve eksik örgüt düzeyleri ayırt edilir', async () => {
  const { CAN, MERT } = REPORT_BENCH_USERS;
  await withStudioStack({}, async ({ deps, stack }) => {
    Object.assign(stack.db.people.find(({ Sicil }) => Sicil === CAN), {
      DisplayName: 'Ortak İsim', Team: '\u00a0Saha Ekibi\t', Directorate: 'Çelik\u00a0', Department: null, Unit: null
    });
    Object.assign(stack.db.people.find(({ Sicil }) => Sicil === MERT), {
      DisplayName: 'Ortak İsim', Team: 'Saha Ekibi', Directorate: 'Celik'
    });
    const { kapsam } = await svc.loadStudioOptions({ deps });
    const people = kapsam.kisi.filter(({ etiket }) => etiket.startsWith('Ortak İsim'));
    assert.deepEqual(new Set(people.map(({ etiket }) => etiket)), new Set([`Ortak İsim (Sicil ${CAN})`, `Ortak İsim (Sicil ${MERT})`]));
    assert.equal(kapsam.ekip.filter(({ deger }) => deger === 'ekip:Saha Ekibi').length, 1);
    const select = (tur, kimlik) => withConfig({ istek: { kapsam: { tur, kimlikler: [kimlik] } } });
    const build = (tur, kimlik, studioTeamSelectors = true) => buildExecutiveReportEvidence({
      request: select(tur, kimlik).istek, now: deps.now(), studioTeamSelectors
    });
    await rejects(build('direktorluk', 'Çelik', false), 'INVALID_ARGUMENTS');
    for (const name of ['Çelik', 'Celik']) {
      const selected = kapsam.direktorluk.find(({ etiket }) => etiket === name);
      const { view } = await generate(deps, select('direktorluk', selected.deger));
      assert.equal(view.rapor.kapsam, name);
    }
    const team = await build('ekip', 'ekip:Saha Ekibi');
    const titles = team.evidencePackage.kanitlar.filter(({ tur }) => tur === 'gorev').map(({ baslik }) => baslik);
    for (const title of ['Veri akışı ölçüm sonuçları', 'Saha testi hazırlık ve çalıştırma']) assert.ok(titles.includes(title), title);
    const scopeLabels = [
      ['mudurluk', 'Müdürlük tanımsız'], ['birim', 'Birim tanımsız']
    ];
    for (const [level, label] of scopeLabels) {
      const selected = kapsam[level].find(({ etiket, ust }) => etiket === label && ust === 'Çelik');
      const { view } = await generate(deps, select(level, selected.deger));
      assert.equal(view.rapor.kapsam, `Çelik > ${label}`);
    }
  });
});

test('adlandırılmış ekipler tam yetkili kadrodan sayılır ve kadrosu büyüyen taslak geçersiz kılınır', async () => {
  const { CAN, MERT, YONETICI } = REPORT_BENCH_USERS;
  await withStudioStack({}, async ({ deps, stack }) => {
    for (const member of stack.db.people.filter(({ Sicil }) => [CAN, MERT].includes(Sicil))) {
      Object.assign(member, { Directorate: 'Saha', Team: 'Geniş ekip' });
    }
    const addMember = (sicil, directorate, team) => {
      stack.db.people.push({ Sicil: sicil, DisplayName: 'Kadro üyesi', Directorate: directorate, Team: team });
      stack.db.executiveScope.push({ ManagerSicil: YONETICI, EmployeeSicil: sicil, ScopeType: 'UNIT' });
    };
    for (let index = 0; index < 498; index += 1) addMember(950000 + index, 'Saha', 'Geniş ekip');
    const atLimit = await svc.loadStudioOptions({ deps });
    assert.ok(atLimit.kapsam.ekip.some(({ deger }) => deger === 'ekip:Geniş ekip'));
    const selector = atLimit.kapsam.ekip.find(({ deger }) => deger === 'ekip:Geniş ekip');
    const { view: team } = await generate(deps, withConfig({ istek: { kapsam: { tur: 'ekip', kimlikler: [selector.deger] } } }));
    const directorate = atLimit.kapsam.direktorluk.find(({ etiket }) => etiket === 'Saha');
    const { view } = await generate(deps, withConfig({ istek: { kapsam: { tur: 'direktorluk', kimlikler: [directorate.deger] } } }));
    const reviewed = await reviewAll(deps, view.kimlik, view, view.belge.bolumler);
    await approve(deps, view.kimlik, reviewed);
    addMember(950498, 'Saha', 'Geniş ekip');
    addMember(960000, 'Başka direktörlük', 'Küçük ekip');
    const { kapsam } = await svc.loadStudioOptions({ deps });
    assert.deepEqual(kapsam.ekip.map(({ deger }) => deger), ['ekip:Küçük ekip']);
    for (const draft of [team, view]) {
      await assert.rejects(svc.readStudioDraft({ draftId: draft.kimlik, deps }), (error) =>
        error.code === 'STUDIO_DRAFT_INVALIDATED' && error.details.neden === 'yetki');
      assert.equal((await svc.listStudioDrafts({ deps })).taslaklar.some(({ kimlik }) => kimlik === draft.kimlik), false);
    }
  });
});

test('onay yinelemesi aynı zamanı korur; inceleme geri alındıktan sonraki onay yeni zaman alır', async () => {
  await withStudioStack({}, async ({ deps, advance }) => {
    const { view } = await generate(deps);
    const reviewed = await reviewAll(deps, view.kimlik, view, view.belge.bolumler);
    const first = await approve(deps, view.kimlik, reviewed);
    advance(60000);
    assert.deepEqual((await approve(deps, view.kimlik, reviewed)).onay, first.onay);
    const withdrawn = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: {
      surum: view.surum, incelemeSurumu: first.incelemeSurumu, inceleme: [{ bolum: view.belge.bolumler[0].kimlik, incelendi: false }]
    } });
    await rejects(approve(deps, view.kimlik, withdrawn), 'STUDIO_REVIEW_INCOMPLETE');
    const rereviewed = await reviewAll(deps, view.kimlik, withdrawn, view.belge.bolumler);
    assert.notEqual((await approve(deps, view.kimlik, rereviewed)).onay.an, first.onay.an);
  });
});

test('Stüdyo yazarı kanıtın kendi yeniden doğrulama bütçesini kullanır', async () => {
  await withStudioStack({}, async ({ deps, gateway }) => {
    const writeDraft = (options) => {
      assert.equal(options.revalidationTimeoutMs, REPORT_EVIDENCE_TIMEOUT_MS);
      return writeExecutiveReportDraft(options);
    };
    await generate({ ...deps, writeDraft });
    assert.equal(gateway.calls.length, 1);
  });
});

test('öne çıkan tespit yalnızca kendi metni değişmediğinde özgün kanıt bağını korur', async () => {
  await withStudioStack({}, async ({ deps }) => {
    const { view } = await generate(deps);
    const { entry } = findStudioDraft(view.kimlik, REPORT_BENCH_USERS.YONETICI, deps.now().getTime());
    const original = entry.draft.bolumler[0].one_cikan_tespit;
    assert.ok(original.kanitlar.length);
    const apply = (mutate) => applyStudioDocument({
      originalDraft: entry.draft, originalDocument: entry.ozgunBelge, document: edited(view, mutate), plan: entry.plan, evidencePackage: entry.evidencePackage
    }).draft.bolumler[0].one_cikan_tespit;
    assert.deepEqual(apply((doc) => { doc.bolumler[0].bloklar[0].parcalar[0].metin += ' Takip sürüyor.'; }), original);
    assert.deepEqual(apply((doc) => { doc.bolumler[0].one_cikan_tespit = 'Yeni değerlendirme.'; }), { metin: 'Yeni değerlendirme.', kanitlar: [] });
  });
});

test('üretim: son doğrulamadan sonra iptal edilen taslak mevcut taslağı düşürmez', async () => {
  await withStudioStack({}, async ({ deps }) => {
    for (let index = 0; index < 3; index += 1) await generate(deps);
    const before = await svc.listStudioDrafts({ deps });
    const controller = new AbortController();
    let reads = 0;
    const lateCancellation = {
      ...deps,
      async buildEvidence(options) {
        const result = await buildExecutiveReportEvidence(options);
        reads += 1;
        return result;
      },
      now() {
        if (reads === 4) controller.abort();
        return deps.now();
      }
    };
    await assert.rejects(generate(lateCancellation, CONFIG, { signal: controller.signal }), { name: 'AbortError' });
    assert.deepEqual(await svc.listStudioDrafts({ deps }), before);
    assert.equal(studioStoreStatus().generating, 0);
  });
});

test('kadro kırpılırsa yönetici adı korunur; yönetici kendi direktörlük sınırına dahil edilir', async () => {
  const { ADMIN, YONETICI } = REPORT_BENCH_USERS;
  await withStudioStack({}, async ({ deps, stack, setSicil }) => {
    const executive = stack.db.people.find(({ Sicil }) => Sicil === YONETICI);
    const admin = stack.db.people.find(({ Sicil }) => Sicil === ADMIN);
    const otherPeople = stack.db.people.filter(({ Sicil }) => Sicil !== ADMIN);
    for (const person of otherPeople) person.Directorate = admin.Directorate;
    for (let index = 0; index < 499 - otherPeople.length; index += 1) {
      stack.db.people.push({ Sicil: 900000 + index, DisplayName: 'Kadro üyesi', Directorate: admin.Directorate });
    }
    setSicil(ADMIN);
    const atLimit = await svc.loadStudioOptions({ deps });
    assert.equal(atLimit.kapsamUyarilari.kadroListesiKisaltildi, false);
    assert.ok(atLimit.kapsam.direktorluk.some(({ etiket }) => etiket === admin.Directorate));
    stack.db.people.push({ Sicil: 909999, DisplayName: 'Son kadro üyesi', Directorate: admin.Directorate });
    const overLimit = await svc.loadStudioOptions({ deps });
    assert.equal(overLimit.kapsamUyarilari.kadroListesiKisaltildi, true);
    assert.equal(overLimit.kapsam.direktorluk.some(({ etiket }) => etiket === admin.Directorate), false);

    setSicil(YONETICI);
    for (const { Sicil } of stack.db.people) {
      if (Sicil < YONETICI) stack.db.executiveScope.push({ ManagerSicil: YONETICI, EmployeeSicil: Sicil, ScopeType: 'UNIT' });
    }
    for (let index = 0; index < 20; index += 1) {
      const Sicil = 910000 + index;
      stack.db.people.push({ Sicil, DisplayName: 'Ek kadro üyesi' });
      stack.db.executiveScope.push({ ManagerSicil: YONETICI, EmployeeSicil: Sicil, ScopeType: 'UNIT' });
    }
    const executiveOptions = await svc.loadStudioOptions({ deps });
    assert.deepEqual(executiveOptions.kapsam.kisi.find(({ deger }) => deger === String(YONETICI)),
      { deger: String(YONETICI), etiket: executive.DisplayName, ust: 'Kendim', kendisi: true });
  });
});

test('Word indirmesi aynı belgeye verilen yeni onayı eski inceleme sürümüyle kullanmaz', async () => {
  await withStudioStack({}, async ({ deps }) => {
    const { view } = await generate(deps);
    const draftId = view.kimlik;
    const first = await approve(deps, draftId, await reviewAll(deps, draftId, view, view.belge.bolumler));
    const unreviewed = await svc.saveStudioDraft({ deps, draftId, body: {
      surum: first.surum, incelemeSurumu: first.incelemeSurumu, inceleme: [{ bolum: view.belge.bolumler[0].kimlik, incelendi: false }]
    } });
    const second = await approve(deps, draftId, await reviewAll(deps, draftId, unreviewed, view.belge.bolumler));
    assert.equal(second.surum, first.surum);
    assert.ok(second.incelemeSurumu > first.incelemeSurumu);
    await rejects(svc.exportStudioDraft({ deps, draftId, body: { surum: first.surum, incelemeSurumu: first.incelemeSurumu } }), 'STUDIO_VERSION_CONFLICT');
    const document = await svc.exportStudioDraft({ deps, draftId, body: { surum: second.surum, incelemeSurumu: second.incelemeSurumu } });
    assert.equal(document.buffer.subarray(0, 2).toString('latin1'), 'PK');
  });
});

test('inceleme sürümü gönderilmese de Word isteği başladığı andaki onaya bağlı kalır', async () => {
  await withStudioStack({}, async ({ deps }) => {
    const { view } = await generate(deps);
    const draftId = view.kimlik;
    const first = await approve(deps, draftId, await reviewAll(deps, draftId, view, view.belge.bolumler));
    const started = Promise.withResolvers();
    const resume = Promise.withResolvers();
    const loading = svc.exportStudioDraft({ draftId, body: { surum: first.surum }, deps: {
      ...deps, async loadAssets() {
        started.resolve();
        await resume.promise;
        return loadStudioAssets();
      }
    } });
    const rejected = rejects(loading, 'STUDIO_VERSION_CONFLICT');
    try {
      await awaitPhase(started, loading);
      const changed = await svc.saveStudioDraft({ deps, draftId, body: {
        surum: first.surum, incelemeSurumu: first.incelemeSurumu,
        inceleme: [{ bolum: view.belge.bolumler[0].kimlik, incelendi: false }]
      } });
      const approved = await approve(deps, draftId, await reviewAll(deps, draftId, changed, view.belge.bolumler));
      assert.equal(approved.surum, first.surum);
      assert.ok(approved.incelemeSurumu > first.incelemeSurumu);
    } finally {
      resume.resolve();
    }
    await rejected;
    assert.ok((await svc.exportStudioDraft({ deps, draftId, body: { surum: first.surum } })).buffer.length > 0);
  });
});

test('kanıt özeti değişmese de görünürlük kaybı taslağı geçersiz kılar', async () => {
  await withStudioStack({}, async ({ deps }) => {
    const { view } = await generate(deps);
    const revoked = { ...deps, evidenceVisible: async () => false };
    await assert.rejects(svc.readStudioDraft({ draftId: view.kimlik, deps: revoked }),
      (error) => error.code === 'STUDIO_DRAFT_INVALIDATED' && error.details.neden === 'yetki');
    assert.equal(studioStoreStatus().drafts, 0);
  });
});
