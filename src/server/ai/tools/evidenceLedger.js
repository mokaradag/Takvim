import 'server-only';
import { analysisStorage } from '../../../domain/ai/analysisContext.js';
import { randomBytes } from 'node:crypto';
import { claimableContract } from '../../../domain/ai/claimableEvidence.js';
import { canonicalActualId } from '../../../domain/identity/actualId.js';
import {
  compressAuthorizationPopulation, decodeAuthorizationPopulation, deflateEvidenceData, encodeAuthorizationPopulation, evidenceTaskReferences,
  PAYLOAD_POPULATION_TOOLS, unverifiableAuthorizationPopulation
} from './evidenceAuthorization.js';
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
 * veri sıkıştırılır, sonra bırakılır); nüfus da sığmazsa kanıt kalıcı
 * olarak "doğrulanamaz" işaretlenir ve yeniden açılışta gösterilmez.
 */
function persistedEvidenceJson(entry, payload, clarificationContext, resultScope, analysisContext = null) {
  const context = [payload, clarificationContext, resultScope, analysisContext];
  const stored = evidenceJsonWith(entry, ['rota_workload_summary', 'rota_data_quality'].includes(entry.tool)
    || entry.tool === 'rota_task_analytics' && ['assignee', 'department', 'unit'].includes(payload?.data?.groupBy), ...context);
  // Tam ve yalnız kişi anahtarlı grupları okuyucu güncel görünür Sicillerle doğrular.
  // Daha güçlü kanıt sığıyorsa onu koru. Veri çıkarılmışsa bu istisna geçerli değildir.
  const { data } = payload;
  if (entry.tool !== 'rota_task_analytics' || data?.groupBy !== 'assignee' || payload.complete !== true
    || payload.truncated !== false || !data.groups?.length || data.groups.length !== data.groupCount
    || !data.groups.every(group => /^sicil:[1-9]\d*$/.test(group.key)) || dataForm(JSON.parse(stored)) !== 'omitted') return stored;
  const compact = evidenceJsonWith(entry, false, ...context);
  return dataForm(JSON.parse(compact)) === 'omitted' ? stored : compact;
}

/** Kimlik kökeni bütün atamalarda aynı değilse kökeni açık görevler ve kısmi atamalar; ayrıca saklanması gerekmiyorsa `null`. */
function identityPopulation(references) {
  if (!references?.some((row) => row.identityBase === false) || !references.every((row) => typeof row.identityBase === 'boolean')) return null;
  return compressAuthorizationPopulation({
    ...encodeAuthorizationPopulation(references.filter((row) => row.identityBase)),
    partial: references.filter((row) => !row.identityBase).map((row) => ({ taskId: row.taskId, sicils: row.identitySicils }))
  });
}

/** Yanıtı bağlayan ek kayıtlar; bulunmayan alan yazılmaz. */
const presentOnly = (record) => Object.fromEntries(Object.entries(record).filter(([, value]) => value));

/** Sınıra sığan ilk biçim. Biçimler sırayla ve yalnızca gerektiğinde kurulur; hiçbiri sığmazsa `null`. */
function firstFitting(forms) {
  for (const build of forms) {
    const text = build();
    if (text && text.length <= MAX_EVIDENCE_JSON_CHARS) return text;
  }
  return null;
}

function evidenceJsonWith(entry, identityDerived, payload, clarificationContext, resultScope, analysisContext) {
  const { authorizationEpoch, scopedAuthorization, authorizationProjectLevels } = entry;
  const context = presentOnly({ clarificationContext, resultScope, analysisContext });
  const { data, ...envelope } = payload;
  const withoutData = { ...envelope, data: null, dataOmitted: 'size' };
  const authorizationIdentityPopulation = identityDerived ? identityPopulation(entry.taskReferences) : null;
  // Kimlik kökeni sığmıyorsa ana nüfus da doğrulanabilir görünemez; daraltıcı kapsamlar saklanmaz.
  if (authorizationIdentityPopulation && authorizationIdentityPopulation.complete !== true) {
    return JSON.stringify({ ...payload, data: null, dataOmitted: 'size', authorizationEpoch, authorizationPopulation: unverifiableAuthorizationPopulation() });
  }
  const authorization = { authorizationEpoch, ...presentOnly({ scopedAuthorization, authorizationProjectLevels, authorizationIdentityPopulation }) };
  const sealed = (content, authorizationPopulation) => JSON.stringify({ ...content, ...authorization, authorizationPopulation, ...context });
  const population = encodeAuthorizationPopulation(entry.taskReferences || evidenceTaskReferences(payload));
  const whole = sealed(payload, population);
  if (whole.length <= MAX_EVIDENCE_JSON_CHARS) return whole;
  // Yalnızca v1 sığmadığında: sıralı (NEWSEQUENTIALID) görev kimlikleri kayıpsız ve sınırlı biçimde sıkışır.
  const packed = compressAuthorizationPopulation(population);
  const withPacked = (content) => (content && packed.complete === true ? sealed(content, packed) : null);
  const deflated = () => {
    const dataDeflated = packed.complete === true ? deflateEvidenceData(data) : null;
    return dataDeflated ? { ...withoutData, dataDeflated } : null;
  };
  return firstFitting([() => withPacked(payload), () => withPacked(deflated()), () => sealed(withoutData, population), () => withPacked(withoutData)])
    ?? JSON.stringify({ ...withoutData, authorizationEpoch, authorizationPopulation: unverifiableAuthorizationPopulation(), ...context });
}

function prepareRow(entry, clarification) {
  const summaryJson = JSON.stringify(entry.summary);
  const payload = JSON.parse(entry.payload);
  const clarificationContext = clarification?.evidenceId === entry.id ? clarification.references : null;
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
    evidenceJson: persistedEvidenceJson(entry, payload, clarificationContext, null)
  };
  return { entry, payload, clarificationContext, row };
}

/** Kaydın veri biçimi: açık metin, sıkıştırılmış ya da saklanamamış. */
const dataForm = (stored) => (stored.dataOmitted == null ? 'plain' : stored.dataDeflated ? 'deflated' : 'omitted');
/** Bağlam hiçbir satıra biçim değiştirmeden sığmıyorsa verisini koruyan ilk aday öne geçer. */
const betterFallback = (current, candidate) => (!current || current.form === 'omitted' && candidate.form !== 'omitted' ? candidate : current);

// Kapsam için önce veriyi koruyan bir satır aranır. Satır bağlamına yer ayrılmıyorsa kayıpsız sıkıştırma da kullanılabilir.
function storeResultScope(prepared, resultScope, allowCompressed) {
  let fallback = null;
  for (const { entry, payload, clarificationContext, row } of prepared) {
    const current = JSON.parse(row.evidenceJson);
    const candidate = persistedEvidenceJson(entry, payload, clarificationContext, resultScope, current.analysisContext);
    const stored = JSON.parse(candidate);
    if (stored.resultScope == null || (current.analysisContext && !stored.analysisContext)
      || (current.authorizationIdentityPopulation && !stored.authorizationIdentityPopulation)
      || decodeAuthorizationPopulation(stored.authorizationPopulation) === null) continue;
    const form = dataForm(stored);
    if (form === dataForm(current)) {
      row.evidenceJson = candidate;
      return true;
    }
    if (allowCompressed && form === 'deflated') fallback = betterFallback(fallback, { row, candidate, form });
  }
  if (fallback) fallback.row.evidenceJson = fallback.candidate;
  return Boolean(fallback);
}

function storeDisplayedRows(prepared, displayed) {
  const owner = displayed?.references?.length && prepared.find(item => item.entry.id === displayed.evidenceId);
  if (!owner) return;
  const { entry, payload, row } = owner;
  const current = JSON.parse(row.evidenceJson);
  if (current.clarificationContext || dataForm(current) === 'omitted') return;
  const candidate = persistedEvidenceJson(entry, payload, displayed.references, current.resultScope, current.analysisContext);
  const stored = JSON.parse(candidate);
  if (stored.clarificationContext && dataForm(stored) !== 'omitted'
    && (!current.authorizationIdentityPopulation || stored.authorizationIdentityPopulation)
    && decodeAuthorizationPopulation(stored.authorizationPopulation) !== null) row.evidenceJson = candidate;
}

// Takip bağlamı için geri alınabilen veri feda edilmez.
function storeAnalysisContext(prepared, context) {
  const { core: analysisContext, preferences } = analysisStorage(context);
  const save = ({ row, candidate }) => {
    row.evidenceJson = candidate;
    if (!Object.keys(preferences).length) return;
    const summary = JSON.stringify({ ...JSON.parse(row.summaryJson), chartPreferences: preferences });
    if (summary.length <= MAX_SUMMARY_JSON_CHARS) row.summaryJson = summary;
  };
  let fallback = null;
  for (const { entry, payload, clarificationContext, row } of prepared) {
    const current = JSON.parse(row.evidenceJson);
    const candidate = persistedEvidenceJson(entry, payload, clarificationContext, current.resultScope || null, analysisContext);
    const stored = JSON.parse(candidate);
    if (!stored.analysisContext || (current.authorizationIdentityPopulation && !stored.authorizationIdentityPopulation)
      || decodeAuthorizationPopulation(stored.authorizationPopulation) === null) continue;
    const form = dataForm(stored);
    if (form === 'omitted' && dataForm(current) !== 'omitted') continue;
    if (form === dataForm(current)) {
      save({ row, candidate });
      return;
    }
    fallback = betterFallback(fallback, { row, candidate, form });
  }
  if (fallback) save(fallback);
}

// Konumlar yalnızca mevcut özette boş yer varsa yazılır. Böylece konuşma genelindeki
// EvidenceJson bayt bütçesinden eski yanıtların yetki nüfusunu çıkaramazlar.
export function storePositions(rows, sourcePositions) {
  for (const row of rows) {
    const candidate = JSON.stringify({ ...JSON.parse(row.summaryJson), sourcePositions });
    if (candidate.length > MAX_SUMMARY_JSON_CHARS) continue;
    row.summaryJson = candidate;
    return;
  }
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
    persistable(ids, { clarification = null, resultScope = null, analysisContext = null, displayed = null, sourcePositions = null } = {}) {
      const wanted = new Set(ids);
      const prepared = entries
        .filter((entry) => entry.valid && wanted.has(entry.id) && entry.payload)
        .slice(0, EVIDENCE_LIMITS.maxEvidencePerAnswer)
        .map((entry) => prepareRow(entry, clarification));
      const authorized = prepared.filter(({ entry }) => entry.authorizationEpoch);
      const pendingScope = resultScope && !storeResultScope(authorized, resultScope, !analysisContext);
      if (analysisContext) {
        storeAnalysisContext(authorized, analysisContext);
        if (pendingScope) storeResultScope(authorized, resultScope, true);
      }
      storeDisplayedRows(authorized, displayed);
      const rows = prepared.map(({ row }) => row);
      if (sourcePositions) storePositions(rows, sourcePositions);
      return rows;
    }
  });
}
