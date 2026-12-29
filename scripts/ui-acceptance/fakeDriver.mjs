/** UI kabulü: gerçek uygulamanın SQL sürücüsü yerine deponun bellek içi SQL Server ikizi (sentetik veri). */
import { createFakeDatabase, createFakeSqlServerDriver } from '../../test/helpers/fakeSqlServer.mjs';
import { uiRunDay, uiSeed } from './uiSeed.mjs';
import { analysisBenchmarkSeed } from '../../test/helpers/analysisBenchmarkSeed.mjs';
import { executiveBenchmarkSeed } from '../../test/helpers/executiveBenchmarkSeed.mjs';
import { temporalBenchmarkSeed } from '../../test/helpers/temporalBenchmarkSeed.mjs';
import { ice3QualificationSeed } from '../../test/helpers/ice3QualificationSeed.mjs';
import { executiveStudioSeed } from '../../test/helpers/executiveStudioSeed.mjs';
import { decisionSupportSeed } from '../../test/helpers/decisionSupportSeed.mjs';
// UI_SEED=analysis: Bilgin yönetim analizi kıyas kümesinin sentetik verisi (arayüz kabul verisinin genişletilmiş hâli).
// UI_SEED=executive: Aşama G yönetici kıyas verisi (örgütsel birimler, kilometre taşları, görünür görevi olmayan kadro üyesi).
// UI_SEED=temporal: Aşama H dönem verisi (hareket kaydı ve başlangıç günü, tarihi kayıtlı olmayan tamamlanmış görevler, notlar).
// UI_SEED=ice3: ICE-3 nitelendirme verisi (aynı adlı kişiler, uzun adlar, büyük proje, tekil proje, güvenilmeyen metin).
// UI_SEED=studio: Aşama 4I-D Yönetici Rapor Stüdyosu verisi (koşu gününe göre geçen hafta/ay, uzun adlar, notlar, bağımlılıklar).
const SEEDS = { analysis: analysisBenchmarkSeed, executive: executiveBenchmarkSeed, temporal: temporalBenchmarkSeed, ice3: () => ice3QualificationSeed(uiRunDay()), studio: () => executiveStudioSeed(uiRunDay()), karar: () => decisionSupportSeed(uiRunDay(), { scale: Number(process.env.UI_SEED_SCALE) || 1 }) };
// UI_SEED=karar: Karar Destek verisi (iki direktörlük, sekiz birim, bir yıllık iş akışı; UI_SEED_SCALE büyük portföyü üretir).
// Yalnızca tanımlı tohumlar seçilir (ör. "__proto__", "constructor" gibi değerler varsayılan tohuma düşer).
const db = createFakeDatabase((Object.hasOwn(SEEDS, process.env.UI_SEED || '') ? SEEDS[process.env.UI_SEED] : uiSeed)());
const statements = db.statements;
setInterval(() => { if (statements.length > 2000) statements.splice(0, statements.length - 200); }, 5000).unref();
globalThis.__rotaUiDb = db;
const driver = createFakeSqlServerDriver(db);
// Paketleyicinin CJS/ESM birlikte çalışması `default` yerine ad alanını verebilir: üyeler adlı olarak da dışa verilir.
export const ConnectionPool = driver.ConnectionPool;
export const Transaction = driver.Transaction;
export default driver;
