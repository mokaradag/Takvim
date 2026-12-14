import 'server-only';
import { randomBytes } from 'node:crypto';
import { REPORT_SOURCE_LIMITS } from '../../../domain/ai/report/reportSources.js';

/**
 * Bilgin Aşama 4I-E1 — destekleyici kaynak oturumu deposu (süreç içi, sınırlı, kullanıcıya yalıtılmış).
 *
 * Stüdyo taslak deposuyla aynı tasarım: kalıcılık yoktur, Rota yapay zekâ uçları tek Node.js sürecine yönlendirilir.
 * Yüklenen dosyanın ham baytları saklanmaz; yalnızca sınırlı çıkarım sonucu (metin parçaları, konum, özet) ve
 * içeriksiz üstveri tutulur. Ham baytlar işleme bitince referanstan bırakılır.
 *
 * Değişmezler:
 *   - Her oturum tek bir güvenilir Sicil'e bağlıdır; başka Sicil oturumu "bulunamadı" olarak görür.
 *   - Ömür oluşturmadan itibaren en çok 60 dakikadır ve uzatılmaz; süre dolunca içerik hemen bırakılır.
 *   - Kullanıcı başına en çok 2, süreç başına en çok 32 oturum; sınır dolunca yeni oturum reddedilir (var olan
 *     kaynaklar sessizce silinmez).
 *   - Oturum başına aynı anda tek belge işlenir (birikimli sınırlar yarış koşulsuz uygulanır); süreç genelinde
 *     eşzamanlı ayrıştırma sayısı sınırlıdır.
 *   - Oturum ya da belge silinince kayıtlı kaldırma kancası bağlı taslakları hemen geçersiz kılar.
 */

export const REPORT_SOURCE_SESSION_LIMITS = Object.freeze({
  ttlMs: REPORT_SOURCE_LIMITS.ttlMs,
  maxSessionsPerUser: 2,
  maxSessions: 32,
  maxTombstones: 256,
  maxUploadsPerSession: 15,
  maxConcurrentBodyReads: 4,
  maxConcurrentParses: 2
});

export const REPORT_SOURCE_SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{24}$/u;
const STORE_KEY = Symbol.for('mergen-rota.executive-report-source-store');

function state() {
  globalThis[STORE_KEY] ||= { sessions: new Map(), tombstones: new Map(), parses: 0, removalHook: null };
  return globalThis[STORE_KEY];
}

/** Oturum ya da belge kaldırıldığında çağrılır: `(session, reason, documentIds, now)`. */
export function setSourceRemovalHook(hook) {
  state().removalHook = hook;
}

function notifyRemoval(session, reason, documentIds, now) {
  try {
    state().removalHook?.(session, reason, documentIds, now);
  } catch { /* Kanca hatası kaynak silmeyi durduramaz; bağlı taslaklar yeniden doğrulamada da geçersizleşir. */ }
}

function remember(id, sicil, reason) {
  const { tombstones } = state();
  tombstones.set(id, { sicil, reason });
  while (tombstones.size > REPORT_SOURCE_SESSION_LIMITS.maxTombstones) tombstones.delete(tombstones.keys().next().value);
}

function clearDocument(document) {
  document.extraction = null;
  document.dizin = null;
  document.etkin = null;
}

function evict(session, reason, now = Date.now()) {
  state().sessions.delete(session.id);
  clearTimeout(session.timer);
  remember(session.id, session.sicil, reason);
  const ids = session.belgeler.map((document) => document.kimlik);
  for (const document of session.belgeler) clearDocument(document);
  session.belgeler = [];
  session.silindi = true;
  session.controller?.abort();
  notifyRemoval(session, reason, ids, now);
}

export function sweepSourceSessions(now = Date.now()) {
  for (const session of state().sessions.values()) {
    if (session.sonaErme <= now) evict(session, 'suresi_doldu', now);
  }
}

/**
 * Yeni kaynak oturumu açar.
 *
 * @returns {{ session: object } | { error: 'kullanici_siniri' | 'kapasite' }} Oturum ya da içeriksiz neden.
 */
export function createSourceSession(sicil, now = Date.now()) {
  sweepSourceSessions(now);
  const { sessions } = state();
  const own = [...sessions.values()].filter((session) => session.sicil === sicil);
  if (own.length >= REPORT_SOURCE_SESSION_LIMITS.maxSessionsPerUser) return { error: 'kullanici_siniri' };
  if (sessions.size >= REPORT_SOURCE_SESSION_LIMITS.maxSessions) return { error: 'kapasite' };
  const session = {
    id: randomBytes(18).toString('base64url'),
    sicil,
    olusturma: now,
    sonaErme: now + REPORT_SOURCE_SESSION_LIMITS.ttlMs,
    belgeler: [],
    sonrakiBelge: 1,
    yukleme: 0,
    isleniyor: false,
    controller: null,
    silindi: false
  };
  sessions.set(session.id, session);
  session.timer = setTimeout(() => {
    if (sessions.get(session.id) === session) evict(session, 'suresi_doldu');
  }, REPORT_SOURCE_SESSION_LIMITS.ttlMs).unref();
  return { session };
}

/** @returns {{ session: object } | { missing: string }} */
export function findSourceSession(id, sicil, now = Date.now()) {
  sweepSourceSessions(now);
  if (typeof id !== 'string' || !REPORT_SOURCE_SESSION_ID_PATTERN.test(id)) return { missing: 'bulunamadi' };
  const session = state().sessions.get(id);
  if (session && session.sicil === sicil) return { session };
  const tombstone = state().tombstones.get(id);
  if (!session && tombstone && tombstone.sicil === sicil) return { missing: tombstone.reason };
  return { missing: 'bulunamadi' };
}

export function listSourceSessionsFor(sicil, now = Date.now()) {
  sweepSourceSessions(now);
  return [...state().sessions.values()].filter((session) => session.sicil === sicil).sort((a, b) => b.olusturma - a.olusturma);
}

/** Oturumu bütün içeriğiyle siler. */
export function removeSourceSession(id, sicil, reason = 'silindi', now = Date.now()) {
  sweepSourceSessions(now);
  const session = state().sessions.get(id);
  if (!session || session.sicil !== sicil) return false;
  evict(session, reason, now);
  return true;
}

/** Bütün oturumları siler (özellik kapatıldığında). */
export function purgeSourceSessions(reason = 'kapatildi', now = Date.now()) {
  for (const session of [...state().sessions.values()]) evict(session, reason, now);
}

/** Oturumdan tek belgeyi siler; bağlı taslaklar kanca ile geçersizleşir. */
export function removeSourceDocument(session, documentId, now = Date.now()) {
  const index = session.belgeler.findIndex((document) => document.kimlik === documentId);
  if (index < 0) return false;
  const [document] = session.belgeler.splice(index, 1);
  clearDocument(document);
  notifyRemoval(session, 'belge_silindi', [documentId], now);
  return true;
}

/** Oturum başına tek işlem hakkı. */
export function acquireSourceProcessing(session) {
  if (session.isleniyor || session.silindi) return null;
  session.isleniyor = true;
  session.controller = new AbortController();
  return session.controller;
}

export function releaseSourceProcessing(session, controller) {
  if (session.controller === controller) {
    session.isleniyor = false;
    session.controller = null;
  }
}

/** Gövde belleği, ayrıştırma yuvalarından bağımsız ve süreç genelinde sınırlıdır. */
export function acquireSourceBodyRead() {
  const store = state();
  store.bodyReads ??= 0;
  if (store.bodyReads >= REPORT_SOURCE_SESSION_LIMITS.maxConcurrentBodyReads) return null;
  store.bodyReads += 1;
  return () => { store.bodyReads -= 1; };
}

/** Süreç geneli ayrıştırma yuvası. */
export function acquireSourceParse() {
  const store = state();
  if (store.parses >= REPORT_SOURCE_SESSION_LIMITS.maxConcurrentParses) return false;
  store.parses += 1;
  return true;
}

export function releaseSourceParse() {
  const store = state();
  store.parses = Math.max(0, store.parses - 1);
}

export function sourceStoreStatus() {
  const { sessions, tombstones, parses } = state();
  return { sessions: sessions.size, tombstones: tombstones.size, parses };
}

/** Yalnızca sınamalar: depoyu sıfırlar. */
export function resetSourceStoreForTests() {
  const { removalHook } = state();
  for (const session of state().sessions.values()) clearTimeout(session.timer);
  // Kaldırma kancası hizmet modülü yüklenirken bir kez kaydedilir; sıfırlama onu korur.
  globalThis[STORE_KEY] = { sessions: new Map(), tombstones: new Map(), parses: 0, removalHook };
}
