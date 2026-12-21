import 'server-only';
import { randomBytes } from 'node:crypto';
import { claimableContract } from '../../../domain/ai/claimableEvidence.js';
import { canonicalActualId } from '../../../domain/identity/actualId.js';
import { compressAuthorizationPopulation, decodeAuthorizationPopulation, encodeAuthorizationPopulation, evidenceTaskReferences, PAYLOAD_POPULATION_TOOLS, unverifiableAuthorizationPopulation } from './evidenceAuthorization.js';
import {
  EVIDENCE_LIMITS,
  evidenceIdFor,
  evidenceOrdinal,
  normalizeEvidenceSummary
} from '../../../domain/ai/evidenceContract.js';

/**
 * Bir turun kanıt defteri.
 *
 * Yalnızca BAŞARILI araç sonuçları kanıt olur ve turda sırayla R1, R2…
 * kimliği alır. Kayıt, modele verilen güvenli görünümün kendisidir (araç
 * sonucu JSON'u); SQL, yetki ayrıntısı, anahtar ya da ham sağlayıcı akışı
 * içermez. Yanıtta atfedilen kanıtlar yanıtla aynı işlemde kalıcılaştırılır.
 */

const MAX_EVIDENCE_TEXT_CHARS = 32 * 1024;
const MAX_SUMMARY_JSON_CHARS = 4000;
/** 0018 kısıtı: `DATALENGTH(EvidenceJson) <= 65536` bayt (nvarchar, UTF-16 kod birimi başına 2 bayt). */
const MAX_EVIDENCE_JSON_CHARS = 32000;

function highlightPairs(highlights = []) {
  return highlights
    .filter((item) => typeof item === 'string' && item.trim())
    .map((item) => {
      const separator = item.indexOf(': ');
      return separator > 0
        ? { label: item.slice(0, separator), value: item.slice(separator + 2) }
        : { label: 'Ayrıntı', value: item };
    });
}

/**
 * Kalıcı kanıt: güvenli sonuç zarfı ve yeniden açılışta güncel yetkiyle
 * doğrulanacak TAM görev nüfusu. Sınırlı kayda önce nüfus sığdırılır (gerekirse
 * yeniden üretilebilirlik verisi bırakılır); nüfus da sığmazsa kanıt kalıcı
 * olarak "doğrulanamaz" işaretlenir ve yeniden açılışta gösterilmez.
 */
function persistedEvidenceJson(entry, payload, clarificationContext, resultScope, analysisContext = null) {
  const authorization = {
    authorizationEpoch: entry.authorizationEpoch,
    ...(entry.scopedAuthorization ? { scopedAuthorization: entry.scopedAuthorization } : {}),
    ...(entry.authorizationProjectLevels ? { authorizationProjectLevels: entry.authorizationProjectLevels } : {})
  };
  const clarification = { ...(clarificationContext ? { clarificationContext } : {}), ...(resultScope ? { resultScope } : {}), ...(analysisContext ? { analysisContext } : {}) };
  const population = encodeAuthorizationPopulation(entry.taskReferences || evidenceTaskReferences(payload));
  // Aşama G: sorumlunun birimine göre gruplar da kimliği açık sorumlulardan türetilir; kimlik kökeni aynı biçimde saklanır.
  const identityDerived = ['rota_workload_summary', 'rota_data_quality'].includes(entry.tool)
    || entry.tool === 'rota_task_analytics' && ['department', 'unit'].includes(payload?.data?.groupBy);
  if (identityDerived && entry.taskReferences?.some(row => row.identityBase === false)
    && entry.taskReferences.every(row => typeof row.identityBase === 'boolean')) {
    authorization.authorizationIdentityPopulation = compressAuthorizationPopulation({
      ...encodeAuthorizationPopulation(entry.taskReferences.filter(row => row.identityBase)),
      partial: entry.taskReferences.filter(row => !row.identityBase).map(row => ({ taskId: row.taskId, sicils: row.identitySicils }))
    });
    // Kimlik kökeni sığmıyorsa ana nüfus da doğrulanabilir görünemez; daraltıcı kapsamlar saklanmaz.
    if (authorization.authorizationIdentityPopulation.complete !== true) {
      return JSON.stringify({ ...payload, data: null, dataOmitted: 'size', authorizationEpoch: entry.authorizationEpoch,
        authorizationPopulation: unverifiableAuthorizationPopulation() });
    }
  }
  const full = JSON.stringify({ ...payload, ...authorization, authorizationPopulation: population, ...clarification });
  if (full.length <= MAX_EVIDENCE_JSON_CHARS) return full;
  const { data: _omitted, ...envelope } = payload;
  const compact = JSON.stringify({ ...envelope, data: null, dataOmitted: 'size', ...authorization, authorizationPopulation: population, ...clarification });
  // Yalnızca v1 sığmadığında: sıralı (NEWSEQUENTIALID) görev kimlikleri kayıpsız ve sınırlı biçimde sıkışır.
  const packed = compressAuthorizationPopulation(population);
  if (packed.complete === true) {
    const fullCompressed = JSON.stringify({ ...payload, ...authorization, authorizationPopulation: packed, ...clarification });
    if (fullCompressed.length <= MAX_EVIDENCE_JSON_CHARS) return fullCompressed;
    if (compact.length <= MAX_EVIDENCE_JSON_CHARS) return compact;
    const compressed = JSON.stringify({ ...envelope, data: null, dataOmitted: 'size', ...authorization, authorizationPopulation: packed, ...clarification });
    if (compressed.length <= MAX_EVIDENCE_JSON_CHARS) return compressed;
  }
  if (compact.length <= MAX_EVIDENCE_JSON_CHARS) return compact;
  return JSON.stringify({ ...envelope, data: null, dataOmitted: 'size', authorizationEpoch: entry.authorizationEpoch,
    authorizationPopulation: unverifiableAuthorizationPopulation(), ...clarification });
}

export function createEvidenceLedger({ maxEntries = EVIDENCE_LIMITS.maxEvidenceOrdinal } = {}) {
  const entries = [];
  const turnKey = randomBytes(8).toString('hex');
  // Bir kez geçerli olup sonra geçersizleşen kanıt dökümde kalmıştır: tur artık sağlayıcıya ya da kullanıcıya veri açamaz.
  let revoked = false;
  const invalidate = (entry) => {
    if (entry.valid) revoked = true;
    entry.valid = false;
  };

  const full = () => entries.length >= Math.min(maxEntries, EVIDENCE_LIMITS.maxEvidencePerAnswer);

  return Object.freeze({
    factPrefix() { return `${turnKey}_R${entries.length + 1}`; },
    /** Defter yeni kanıt alamaz (yanıt başına kanıt sınırı). */
    full,
    /** Başarılı araç sonucunu kaydeder; kimlik (R<n>) döner. Defter doluysa ya da köken eksik/tutarsızsa `null`. */
    register({ tool, kind, label, entity = null, generatedAt, complete, truncated, partial, counts, highlights = [], authorizationEpoch = null, scopedAuthorization = null, authorizationProjectLevels = null, populationReferences = null, args = null, round = null }) {
      // Boş nüfus da açıkça kaydedilir; eksik köken başarılı kanıt olamaz.
      const protectedPopulation = claimableContract(tool).paths.length && !PAYLOAD_POPULATION_TOOLS.has(tool);
      if (protectedPopulation && !Array.isArray(populationReferences)) return null;
      const projects = new Map();
      for (const row of populationReferences || []) {
        const taskId = canonicalActualId(row?.taskId);
        const projectId = canonicalActualId(row?.projectId);
        if (!taskId || (protectedPopulation || row.projectId != null) && !projectId
          || projects.has(taskId) && projects.get(taskId) !== projectId) return null;
        projects.set(taskId, projectId);
      }
      if (full()) return null;
      const id = evidenceIdFor(entries.length + 1);
      const summary = normalizeEvidenceSummary({
        id, kind, label, entity, generatedAt, complete, truncated, partial, counts, highlights: highlightPairs(highlights)
      });
      if (!summary) return null;
      // Yürütülen bağımsız değişkenler yalnızca sunucuda kalır: kanıtın nüfusu bunlardan hesaplanır.
      entries.push({ id, tool, kind, summary, payload: null, authorizationEpoch, scopedAuthorization, authorizationProjectLevels, valid: true,
        args: Object.freeze({ ...(args || {}) }), round,
        population: populationReferences });
      return id;
    },
    /**
     * Modele verilen sonuç metni (kimliği içerir) kayda bağlanır. Sınırı aşan
     * metin kesilmez (kesik JSON geçersiz olurdu); yerine geçerli bir not saklanır.
     */
    attachPayload(id, text, cardAssignments, cardPopulation = null) {
      const entry = entries.find((item) => item.id === id);
      if (!entry) return;
      if (cardAssignments) entry.cardAssignments = cardAssignments;
      // ICE-2: toplu sayıların canlı kart nüfusu; kalıcı kayda, modele ve özete girmez (yalnızca `requestEntries({ forCards })`).
      if (cardPopulation) entry.cardPopulation = cardPopulation;
      const payload = String(text);
      entry.payload = payload.length <= MAX_EVIDENCE_TEXT_CHARS
        ? payload
        : JSON.stringify({ evidenceId: id, payloadOmitted: 'size' });
      // Son yetki denetimi ve kalıcı kayıt, toplamın dayandığı bütün görevleri
      // (yalnızca yükte görünenleri değil) taşır.
      const references = new Map(evidenceTaskReferences(JSON.parse(payload)).map((row) => [row.taskId, row]));
      for (const row of entry.population || []) {
        if (!references.has(row.taskId) || !references.get(row.taskId).projectId) references.set(row.taskId, row);
        else if (typeof row.identityBase === 'boolean') references.set(row.taskId, { ...references.get(row.taskId), identityBase: row.identityBase, identitySicils: row.identitySicils });
      }
      entry.taskReferences = [...references.values()];
    },
    async loadCardPopulations(ids, load, assertActive) {
      const wanted = new Set(ids);
      const loaded = [];
      for (const entry of entries) {
        if (!entry.valid || !wanted.has(entry.id) || typeof entry.cardPopulation !== 'function') continue;
        const pending = entry.cardPopulation;
        entry.cardPopulation = null;
        const population = await load(pending);
        loaded.push([entry, population]);
      }
      // İptal edilen turda önce tamamlanan önizlemeler de yayımlanmaz.
      assertActive();
      for (const [entry, population] of loaded) if (entry.valid) entry.cardPopulation = population;
    },
    invalidateAuthorization(epoch, validate = null) {
      for (const entry of entries) if (validate ? !validate(entry) : entry.authorizationEpoch !== epoch) invalidate(entry);
    },
    authorizationEntries() { return entries.filter((entry) => entry.valid && entry.payload); },
    retainAuthorized(ids) {
      for (const entry of entries) if (!ids.has(entry.id)) invalidate(entry);
    },
    /** Kayıtlı kanıtlardan biri geçerliliğini yitirdi mi (yetki değişti ya da okunamadı)? */
    revoked() {
      return revoked;
    },
    ids() {
      return entries.filter((entry) => entry.valid).map((entry) => entry.id);
    },
    size() {
      return entries.length;
    },
    has(id) {
      return entries.some((entry) => entry.id === id && entry.valid);
    },
    /** Belirlenimci yanıt doğrulaması için modele verilen güvenli yükler. */
    payloads(ids = null) {
      const wanted = ids ? new Set(ids) : null;
      return entries
        .filter((entry) => entry.valid && (!wanted || wanted.has(entry.id)) && entry.payload)
        .map((entry) => ({ id: entry.id, payload: entry.payload }));
    },
    /** İstek doğrulaması için geçerli kayıtlar: araç, yürütülen bağımsız değişkenler ve çözümlenmiş yük. */
    requestEntries({ forCards = false } = {}) {
      return entries.filter((entry) => entry.valid && entry.payload).map((entry) => {
        let payload = null;
        try { payload = JSON.parse(entry.payload); } catch { /* Bozuk yük kanıt değildir. */ }
        return { id: entry.id, tool: entry.tool, args: entry.args, round: entry.round, payload,
          ...(forCards && entry.cardAssignments ? { cardAssignments: entry.cardAssignments } : {}),
          ...(forCards && entry.cardPopulation && typeof entry.cardPopulation !== 'function' ? { cardPopulation: entry.cardPopulation } : {}) };
      });
    },
    /** Verilen kimliklerin özetleri, kanıt sırasına göre. */
    summaries(ids = null) {
      const wanted = ids ? new Set(ids) : null;
      return entries.filter((entry) => entry.valid && (!wanted || wanted.has(entry.id))).map((entry) => entry.summary);
    },
    /**
     * Kalıcılık satırları (0018): yalnızca atfedilen kanıtlar. Açıklama
     * yanıtında sunucunun aday kimlikleri (sıra → proje/görev/Sicil) ilgili
     * kanıtla birlikte saklanır; sonraki turdaki numaralı seçim bunlara bağlanır.
     */
    persistable(ids, { clarification = null, resultScope = null, analysisContext = null, sourcePositions = null } = {}) {
      const wanted = new Set(ids);
      let scopeStored = false;
      let deferredScope = null;
      let analysisStored = false;
      const prepared = [];
      const rows = entries
        .filter((entry) => entry.valid && wanted.has(entry.id) && entry.payload)
        .slice(0, EVIDENCE_LIMITS.maxEvidencePerAnswer)
        .map((entry) => {
          const summaryJson = JSON.stringify(entry.summary);
          const payload = JSON.parse(entry.payload);
          const clarificationContext = clarification?.evidenceId === entry.id ? clarification.references : null;
          let evidenceJson = persistedEvidenceJson(entry, payload, clarificationContext, null);
          if (resultScope && !scopeStored && entry.authorizationEpoch) {
            const candidate = persistedEvidenceJson(entry, payload, clarificationContext, resultScope);
            const stored = JSON.parse(candidate);
            if (stored.resultScope != null && decodeAuthorizationPopulation(stored.authorizationPopulation) !== null) {
              if (stored.dataOmitted === JSON.parse(evidenceJson).dataOmitted) {
                evidenceJson = candidate;
                scopeStored = true;
              } else if (!analysisContext && !deferredScope && stored.dataOmitted === 'size'
                && stored.authorizationPopulation.v === 2) {
                // Başka kanıtta veri kaybetmeden saklanabilecek kapsam için bu aday bekletilir.
                deferredScope = { index: prepared.length, evidenceJson: candidate };
              }
            }
          }
          // Takip analiz bağlamı (Aşama 4E) tek kanıtta, kanıtın kendi kalıcı biçimini değiştirmeden saklanır.
          if (analysisContext && !analysisStored && entry.authorizationEpoch) {
            const current = JSON.parse(evidenceJson);
            const candidate = persistedEvidenceJson(entry, payload, clarificationContext, current.resultScope || null, analysisContext);
            const stored = JSON.parse(candidate);
            if (stored.dataOmitted === current.dataOmitted && decodeAuthorizationPopulation(stored.authorizationPopulation) !== null) {
              evidenceJson = candidate;
              analysisStored = true;
            }
          }
          const row = {
            ordinal: evidenceOrdinal(entry.id),
            toolName: entry.tool,
            evidenceType: entry.kind,
            label: entry.summary.label,
            entityType: entry.summary.entity?.type ?? null,
            entityId: entry.summary.entity?.id ?? null,
            generatedAt: entry.summary.generatedAt,
            isComplete: entry.summary.complete,
            isTruncated: entry.summary.truncated,
            summaryJson: summaryJson.length <= MAX_SUMMARY_JSON_CHARS
              ? summaryJson
              : JSON.stringify({ ...entry.summary, highlights: [] }),
            evidenceJson
          };
          prepared.push({ entry, payload, clarificationContext, row });
          return row;
        });
      // Veri kaybı gerektirmeyen bütün kanıtlar denendikten sonra sıkıştırılmış aday kullanılır.
      if (!scopeStored && deferredScope) {
        prepared[deferredScope.index].row.evidenceJson = deferredScope.evidenceJson;
        scopeStored = true;
      }
      // Küçük takip bağlamı, büyük kanıtın kendi kalıcı biçimi uğruna sessizce düşmez: hiçbir kanıta biçimi değişmeden
      // sığmadıysa yetki nüfusu korunarak ilk yetkili kanıtın sıkıştırılmış biçimine yazılır (yeniden açılışta veri
      // gösterilmeyen kanıt; yetki ve takip yine güncel yetkiyle doğrulanır).
      // Satır göndergesi de aynı sınırlı kalıcı bağlamdır; yetki nüfusu sığmazsa yine saklanmaz.
      if (analysisContext && !analysisStored) {
        for (const { entry, payload, clarificationContext, row } of prepared) {
          if (!entry.authorizationEpoch) continue;
          const current = JSON.parse(row.evidenceJson);
          const candidate = persistedEvidenceJson(entry, payload, clarificationContext, current.resultScope || null, analysisContext);
          const stored = JSON.parse(candidate);
          if (stored.analysisContext && decodeAuthorizationPopulation(stored.authorizationPopulation) !== null) {
            row.evidenceJson = candidate;
            break;
          }
        }
      }
      // Bağlar hiçbir zaman yetki nüfusunun, kanıtın veya takip bilgisinin yerini almaz.
      if (sourcePositions) {
        for (const row of rows) {
          const candidate = JSON.stringify({ ...JSON.parse(row.evidenceJson), sourcePositions });
          if (candidate.length > MAX_EVIDENCE_JSON_CHARS) continue;
          row.evidenceJson = candidate;
          break;
        }
      }
      return rows;
    }
  });
}
