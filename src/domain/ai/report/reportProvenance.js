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

// Kaynak bağı sunucu sürecinde tutulur; model taslağındaki bir alan bağı kuramaz.
const planDigests = new WeakMap();
const draftContexts = new WeakMap();

const evidenceDigest = (evidence) => createHash('sha256').update(canonicalJson(evidence)).digest('hex');

export function bindReportPlan(plan, evidence) {
  planDigests.set(plan, evidenceDigest(evidence));
  return plan;
}

export function reportPlanMatchesEvidence(plan, evidence) {
  const digest = planDigests.get(plan);
  if (digest === undefined) return false;
  try {
    return digest === evidenceDigest(evidence);
  } catch (error) {
    if (error instanceof TypeError) return false;
    throw error;
  }
}

export function bindReportDraft(draft, plan, evidence) {
  if (reportPlanMatchesEvidence(plan, evidence)) draftContexts.set(draft, plan);
  return draft;
}

export function reportDraftMatchesPlan(draft, plan) {
  return draftContexts.has(draft) && draftContexts.get(draft) === plan;
}
