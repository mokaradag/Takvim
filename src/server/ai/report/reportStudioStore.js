import 'server-only';
import { randomBytes } from 'node:crypto';

/**
 * Bilgin Aşama 4I-D — Yönetici Rapor Stüdyosu geçici taslak deposu (süreç içi, sınırlı, kullanıcıya yalıtılmış).
 *
 * Tasarım kararı (mimari §13): Rota AI uçları zaten TEK Node.js sürecine yönlendirilmek zorundadır (Yapay Zekâ
 * Platformu §18.14); Stüdyo uçları aynı şartı paylaşır. Bu nedenle imzalı/şifreli istemci zarfı yerine en az karmaşık
 * güvenli çözüm seçildi: kalıcılığı olmayan, süre ve boyut sınırlı bellek deposu. Süreç yeniden başlarsa taslaklar
 * ve silinme izleri kaybolur; eski taslaklar bulunamaz. Çok örnekli dağıtım desteklenmez.
 *
 * Değişmezler:
 *   - Her taslak tek bir güvenilir Sicil'e bağlıdır; başka Sicil taslağı "bulunamadı" olarak görür (varlık sızmaz).
 *   - Ömür, oluşturmadan itibaren en çok 60 dakikadır (4I-A geçici kanıt yaşam döngüsü); uzatılmaz.
 *   - Kullanıcı başına en çok 3, süreç başına en çok 64 taslak tutulur; sınır aşılırsa en eski taslak düşer.
 *   - Süresi dolan ya da düşen taslağın korunan içeriği (kanıt, plan, metin) referanstan hemen bırakılır; yalnızca
 *     içeriksiz bir iz (sahip ve neden) sınırlı sayıda tutulur, böylece sahibine doğru durum bildirilir.
 *   - Her etkin taslak için tek zamanlayıcı vardır. Depo işlemlerinde de süre dolumu denetlenir.
 */

export const STUDIO_DRAFT_LIMITS = Object.freeze({
  ttlMs: 60 * 60 * 1000,
  maxDraftsPerUser: 3,
  maxDrafts: 64,
  maxTombstones: 256,
  maxRevisions: 12,
  maxRefinementsPerDraft: 12
});

export const STUDIO_DRAFT_ID_PATTERN = /^[A-Za-z0-9_-]{24}$/u;
const STORE_KEY = Symbol.for('mergen-rota.executive-report-studio-store');

function state() {
  globalThis[STORE_KEY] ||= { drafts: new Map(), tombstones: new Map(), generating: new Map(), refining: new Map() };
  return globalThis[STORE_KEY];
}

/** Tahmin edilemez taslak kimliği (144 bit). Kimlik tek başına erişim vermez; sahiplik her istekte denetlenir. */
export function createStudioDraftId() {
  return randomBytes(18).toString('base64url');
}

function remember(id, sicil, reason) {
  const { tombstones } = state();
  tombstones.set(id, { sicil, reason });
  while (tombstones.size > STUDIO_DRAFT_LIMITS.maxTombstones) tombstones.delete(tombstones.keys().next().value);
}

/** Taslağın korunan içeriğini bırakır ve içeriksiz iz bırakır. */
function evict(id, entry, reason) {
  state().drafts.delete(id);
  clearTimeout(entry.expiryTimer);
  remember(id, entry.sicil, reason);
  entry.evidencePackage = null;
  entry.gorunurluk = null;
  entry.projectLabels = null;
  entry.personScopeOrdinal = null;
  entry.plan = null;
  entry.draft = null;
  entry.kunye = null;
  entry.yazim = null;
  entry.yapi = null;
  entry.yerlesimOturumu = null;
  entry.hazirlayan = null;
  entry.birim = null;
  entry.belge = null;
  entry.ozgunBelge = null;
  entry.revizyonlar = [];
  // 4I-E1: taslağa dondurulmuş destekleyici kaynak paketi de bırakılır.
  entry.kaynak = null;
  entry.inceleme?.clear();
  entry.sorunlar = null;
  entry.sorunKararlari?.clear();
  entry.onay = null;
  state().refining.get(id)?.abort();
}

function expiryReason(entry) {
  return entry.kaynak?.sonaErme === entry.sonaErme ? 'gecersiz_kaynak' : 'suresi_doldu';
}

/** Süresi dolan taslakları süpürür. */
export function sweepStudioDrafts(now = Date.now()) {
  for (const [id, entry] of state().drafts) {
    if (entry.sonaErme <= now) evict(id, entry, expiryReason(entry));
  }
}

/**
 * Yeni taslağı kaydeder; kullanıcı ve süreç sınırlarını en eski taslağı düşürerek uygular.
 *
 * @param {object} entry - `id`, `sicil`, `olusturma`, `sonaErme` ve içerik alanlarını taşıyan taslak kaydı.
 * @param {number} [now] - Şimdiki zaman (ms).
 */
export function putStudioDraft(entry, now = Date.now()) {
  if (entry.sonaErme <= now) return null;
  sweepStudioDrafts(now);
  const { drafts } = state();
  const own = [...drafts.entries()].filter(([, value]) => value.sicil === entry.sicil)
    .sort(([, a], [, b]) => a.olusturma - b.olusturma);
  while (own.length >= STUDIO_DRAFT_LIMITS.maxDraftsPerUser) {
    const [oldId, oldEntry] = own.shift();
    evict(oldId, oldEntry, 'yeni_taslakla_degisti');
  }
  while (drafts.size >= STUDIO_DRAFT_LIMITS.maxDrafts) {
    const [oldId, oldEntry] = [...drafts.entries()].sort(([, a], [, b]) => a.olusturma - b.olusturma)[0];
    evict(oldId, oldEntry, 'kapasite');
  }
  drafts.set(entry.id, entry);
  entry.expiryTimer = setTimeout(() => {
    if (drafts.get(entry.id) === entry) evict(entry.id, entry, expiryReason(entry));
  }, Math.max(0, entry.sonaErme - now)).unref();
  return entry;
}

/**
 * Taslağı sahibine göre döndürür.
 *
 * @returns {{ entry: object } | { missing: 'bulunamadi' | 'suresi_doldu' | 'yeni_taslakla_degisti' | 'kapasite' | 'gecersiz' | 'silindi' }}
 *   Bulunduysa kayıt; aksi hâlde yalnızca sahibine söylenebilecek içeriksiz neden.
 */
export function findStudioDraft(id, sicil, now = Date.now()) {
  sweepStudioDrafts(now);
  if (typeof id !== 'string' || !STUDIO_DRAFT_ID_PATTERN.test(id)) return { missing: 'bulunamadi' };
  const entry = state().drafts.get(id);
  if (entry && entry.sicil === sicil) return { entry };
  const tombstone = state().tombstones.get(id);
  if (!entry && tombstone && tombstone.sicil === sicil) return { missing: tombstone.reason };
  return { missing: 'bulunamadi' };
}

/**
 * Kullanıcının kendi etkin taslakları (en yenisi önce). Yalnızca kayıtların kendisini döndürür; çağıran içeriksiz
 * üstveri seçer. Başka kullanıcının taslağı hiçbir zaman listelenmez.
 */
export function listStudioDraftsFor(sicil, now = Date.now()) {
  sweepStudioDrafts(now);
  return [...state().drafts.values()].filter((entry) => entry.sicil === sicil).sort((a, b) => b.olusturma - a.olusturma);
}

/** Taslağı içeriğiyle birlikte siler (kullanıcı vazgeçmesi, rıza geri çekme ya da geçersizleşme). */
export function removeStudioDraft(id, sicil, reason = 'silindi', now = null) {
  if (now !== null) sweepStudioDrafts(now);
  const entry = state().drafts.get(id);
  if (!entry || entry.sicil !== sicil) return false;
  evict(id, entry, reason);
  return true;
}

/** Silinen kaynaklara veya kapatılan kaynak özelliğine bağlı taslakları içerikleriyle kaldırır. */
export function invalidateStudioSourceDrafts({ sicil, sessionId, documentIds } = {}) {
  let count = 0;
  for (const [id, entry] of state().drafts) {
    const binding = entry.kaynak;
    if (!binding || (sicil !== undefined && entry.sicil !== sicil) || (sessionId !== undefined && binding.oturum !== sessionId)) continue;
    if (documentIds && !binding.belgeler.some(({ kimlik }) => documentIds.includes(kimlik))) continue;
    evict(id, entry, 'gecersiz_kaynak');
    count += 1;
  }
  return count;
}

/**
 * Kullanıcı başına tek eşzamanlı üretim hakkı. Yinelenen tıklama ya da ikinci sekme ikinci model çağrısı başlatamaz.
 *
 * @returns {symbol|null} Hak simgesi ya da (zaten süren üretim varsa) `null`.
 */
export function acquireStudioGeneration(sicil) {
  const { generating } = state();
  if (generating.has(sicil)) return null;
  const token = Symbol('uretim');
  generating.set(sicil, token);
  return token;
}

export function releaseStudioGeneration(sicil, token) {
  const { generating } = state();
  if (generating.get(sicil) === token) generating.delete(sicil);
}

/** Taslak başına tek eşzamanlı düzeltme isteği (geç dönen yanıtlar ve çift tıklama için). */
export function acquireStudioRefinement(id) {
  const { refining } = state();
  if (refining.has(id)) return null;
  const controller = new AbortController();
  refining.set(id, controller);
  return controller;
}

export function releaseStudioRefinement(id, controller) {
  const { refining } = state();
  if (refining.get(id) === controller) refining.delete(id);
}

/** Yalnızca sınamalar ve tanılama: içeriksiz sayımlar. */
export function studioStoreStatus() {
  const { drafts, tombstones, generating, refining } = state();
  return { drafts: drafts.size, tombstones: tombstones.size, generating: generating.size, refining: refining.size };
}

/** Yalnızca sınamalar: depoyu sıfırlar. */
export function resetStudioStoreForTests() {
  for (const entry of state().drafts.values()) clearTimeout(entry.expiryTimer);
  globalThis[STORE_KEY] = undefined;
}
