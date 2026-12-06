import { createHash } from 'node:crypto';

function hasJsonValue(value) {
  return value !== undefined && typeof value !== 'function' && typeof value !== 'symbol';
}

/** Kanonik JSON: düz nesne anahtarları sıralanır; tarihler ISO dizgesi olarak verilmelidir. */
export function canonicalJson(value) {
  if (Array.isArray(value)) {
    return '[' + Array.from(value, (item) => hasJsonValue(item) ? canonicalJson(item) : 'null').join(',') + ']';
  }
  if (value && typeof value === 'object') {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new TypeError('Kanıt özeti yalnızca düz JSON nesnelerini kabul eder.');
    }
    // Kanıt özeti nesnenin alanlarını bağlar; özel toJSON işlevleri bu alanları değiştiremez.
    const entries = Object.keys(value)
      .filter((key) => hasJsonValue(value[key]))
      .sort()
      .map((key) => JSON.stringify(key) + ':' + canonicalJson(value[key]));
    return '{' + entries.join(',') + '}';
  }
  return JSON.stringify(value);
}

// Ayrı Next.js uç paketleri aynı süreçteki taslağı doğrular. Kaynak bağı nesne kimliğine bağlıdır.
const PROVENANCE_KEY = Symbol.for('mergen-rota.executive-report-provenance');

function provenance() {
  globalThis[PROVENANCE_KEY] ??= { planDigests: new WeakMap(), draftContexts: new WeakMap() };
  return globalThis[PROVENANCE_KEY];
}

const evidenceDigest = (evidence) => createHash('sha256').update(canonicalJson(evidence)).digest('hex');

export function reportSourcePackageDigest(sourcePackage) {
  return createHash('sha256').update(canonicalJson(sourcePackage)).digest('hex');
}

export function bindReportPlan(plan, evidence) {
  provenance().planDigests.set(plan, evidenceDigest(evidence));
  return plan;
}

export function reportPlanMatchesEvidence(plan, evidence) {
  const digest = provenance().planDigests.get(plan);
  if (digest === undefined) return false;
  try {
    return digest === evidenceDigest(evidence);
  } catch (error) {
    if (error instanceof TypeError) return false;
    throw error;
  }
}

export function bindReportDraft(draft, plan, evidence, sourcePackage = null) {
  if (reportPlanMatchesEvidence(plan, evidence)) {
    const store = provenance();
    store.draftContexts.set(draft, plan);
    store.draftSourceDigests ??= new WeakMap();
    store.draftSourceDigests.set(draft, sourcePackage ? reportSourcePackageDigest(sourcePackage) : null);
  }
  return draft;
}

export function reportDraftMatchesSources(draft, sourcePackage) {
  const expected = provenance().draftSourceDigests?.get(draft);
  if (expected === undefined) return false;
  try {
    return expected === (sourcePackage == null ? null : reportSourcePackageDigest(sourcePackage));
  } catch (error) {
    if (error instanceof TypeError) return false;
    throw error;
  }
}

export function reportDraftMatchesPlan(draft, plan) {
  const { draftContexts } = provenance();
  return draftContexts.has(draft) && draftContexts.get(draft) === plan;
}
