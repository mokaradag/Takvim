/**
 * Bilgin Aşama 4I-D — Yönetici Rapor Stüdyosu sınama düzeneği (yalnızca sentetik veri).
 *
 * Gerçek Stüdyo hizmetini (`reportStudioService.js`), gerçek kanıt kurucusunu, yazarı ve belge üreticisini bellek içi
 * SQL Server ikiziyle çalıştırır. Yalnızca ağ geçidi belirlenimci sahte yanıtla, yapay zekâ yapılandırması ve model kaydı
 * sabit değerle verilir; böylece yaşam döngüsü, yetki yeniden doğrulaması ve onay sınamaları canlı model gerektirmez.
 */
import { registerServerOnlyShim } from './serverOnlyShim.mjs';
import { createActualStack } from './actualStack.mjs';
import { executiveReportBenchmarkSeed, REPORT_BENCH_NOW, REPORT_BENCH_USERS } from './executiveReportBenchmarkSeed.mjs';

registerServerOnlyShim();

const { validateModelRegistry } = await import('../../src/domain/ai/aiModelRegistry.js');

export const STUDIO_TEST_REGISTRY = (() => {
  const result = validateModelRegistry({
    version: 1,
    models: [
      { id: 'yazar-model', capabilities: ['chat'], contextTokens: 200000 },
      { id: 'standart-model', capabilities: ['chat', 'tools'], contextTokens: 120000 },
      { id: 'dusunen-model', capabilities: ['chat', 'tools', 'reasoning'], contextTokens: 200000 }
    ],
    // Hızlı ve dengeli yazar, Bilgin'in standart ve Derin düşünme modellerini izler.
    profiles: {
      'chat.tools': { model: 'standart-model' },
      'chat.tools.reasoning': { model: 'dusunen-model' },
      'report.writer': { model: 'yazar-model', maxOutputTokens: 65536 }
    }
  });
  if (!result.ok) throw new Error(result.issues.join('; '));
  return result.registry;
})();

/** Plan iletisinden bölüm kimliklerini ve odak kanıtlarını okuyup sözleşmeye uyan belirlenimci taslak üretir. */
export function writerResponseFor(messages, { paragraphText = null } = {}) {
  const planMessage = messages[1].content;
  const plan = JSON.parse(planMessage.slice(planMessage.indexOf('\n{') + 1));
  const sections = plan.bolumler.map((section) => {
    const ref = section.odak_kanitlar[0] ?? 'E1';
    return {
      kimlik: section.kimlik,
      paragraflar: [{
        metin: paragraphText ? paragraphText(section) : `${section.baslik} bölümünde dönemin çalışmaları değerlendirildi; Kuzey hattında ilerleme sürüyor.`,
        kanitlar: [ref]
      }],
      ...(section.one_cikan_tespit ? { one_cikan_tespit: { metin: 'Dönemin en önemli tespiti ilerlemenin sürmesidir.', kanitlar: [ref] } } : {})
    };
  });
  return JSON.stringify({
    sozlesme: '4i-yazim-1',
    bolumler: sections,
    iddialar: [{ bolum: sections[0].kimlik, paragraf: 1, alinti: 'dönemin çalışmaları', sinif: 'nesnel_olgu', kanitlar: sections[0].paragraflar[0].kanitlar }]
  });
}

/** 4I-E4B dönüşüm istemindeki işaret: yazar ve eski düzeltme istemlerinden ayırmak için kullanılır. */
export const TRANSFORM_PROMPT_MARKER = 'ÇIKTI SÖZLEŞMESİ (4i-duzeltme-1, dönüşüm)';

/** Dönüşüm isteğinin eylemini ve yeniden yazılacak blok metinlerini okur (yalnızca sınama yanıtları için). */
export function transformRequestOf(messages) {
  const task = JSON.parse(messages[1].content.slice(messages[1].content.indexOf('\n') + 1));
  const last = messages.at(-1).content;
  const { bloklar } = JSON.parse(last.slice(last.indexOf('\n') + 1).split('\n\nBAĞLAM')[0]);
  return { eylem: task.eylem.kimlik, metinler: bloklar.map(({ metin }) => metin) };
}

/**
 * Dönüşüm isteğine belirlenimci yanıt: yalnızca mevcut metni yeniden düzenler, yeni sayı ya da olgu eklemez.
 * Madde listesinde kısa giriş paragrafı, düzyazıda tek paragraf, zenginleştirmede mevcut metin ve sabit bir cümle döner.
 */
export function transformResponseFor(messages) {
  const { eylem, metinler } = transformRequestOf(messages);
  const sentences = metinler.flatMap((metin) => metin.split(/(?<=[.!?])\s+/u)).filter(Boolean);
  let bloklar;
  if (eylem === 'maddele') {
    bloklar = [{ tur: 'paragraf', metin: 'Öne çıkan noktalar:' },
      ...(sentences.length > 1 ? sentences : [...sentences, ...sentences]).map((metin) => ({ tur: 'madde', metin }))];
  } else if (eylem === 'duzyaziya') bloklar = [{ tur: 'paragraf', metin: metinler.join(' ') }];
  else bloklar = [{ tur: 'paragraf', metin: metinler.join(' ') }, { tur: 'paragraf', metin: 'Bölüm, yöneticinin seçtiği kaynak kapsamı ve yetkili Rota kayıtlarıyla yeniden düzenlendi.' }];
  return JSON.stringify({ sozlesme: '4i-duzeltme-1', bloklar });
}

/** Çağrıları kaydeden sahte ağ geçidi; `beforeDispatch` gerçek ağ geçidi gibi çağrılır. */
export function studioGateway(respond = (options) => ({ text: writerResponseFor(options.messages) })) {
  const calls = [];
  return {
    calls,
    async completeChat(options) {
      const position = calls.push(options);
      if (typeof options.beforeDispatch === 'function') await options.beforeDispatch(options.signal ?? null);
      options.onProviderAttempt?.();
      const result = await respond(options, position);
      return { finishReason: 'stop', usage: { promptTokens: 100, completionTokens: 50 }, model: 'yazar-model', configuredModel: 'yazar-model', reportedModels: [], profile: options.profile, ...result };
    }
  };
}

/**
 * Stüdyo hizmetini sentetik yığınla çalıştırır. `deps` hizmete verilecek bağımlılıklardır; `stack` SQL ikizidir.
 */
export async function withStudioStack({ sicil = REPORT_BENCH_USERS.YONETICI, seed = executiveReportBenchmarkSeed(), gateway = studioGateway(), now = REPORT_BENCH_NOW, studioEnabled = true, registry = STUDIO_TEST_REGISTRY } = {}, work) {
  const { resetStudioStoreForTests } = await import('../../src/server/ai/report/reportStudioStore.js');
  const stack = await createActualStack(seed, { sicil });
  try {
    resetStudioStoreForTests();
    process.env.MERGEN_ROTA_DEV_SICIL = String(sicil);
    let clock = new Date(now).getTime();
    const deps = {
      readConfig: () => ({ enabled: true, available: true, registryPath: null, issues: [] }),
      studioFlag: () => studioEnabled,
      loadRegistry: async () => registry,
      gateway: () => gateway,
      loadLogos: async () => ({ koyuZemin: null, acikZemin: null }),
      now: () => new Date(clock)
    };
    return await work({
      deps,
      stack,
      gateway,
      advance(ms) { clock += ms; },
      setSicil(next) { process.env.MERGEN_ROTA_DEV_SICIL = String(next); }
    });
  } finally {
    try { resetStudioStoreForTests(); }
    finally { await stack.dispose(); }
  }
}
