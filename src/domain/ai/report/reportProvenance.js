import { createHash } from 'node:crypto';

function hasJsonValue(value) {
  return value !== undefined && typeof value !== 'function' && typeof value !== 'symbol';
}

/** Kanonik JSON: nesne anahtarları sıralıdır; yerel Date değerleri ISO biçiminde yazılır. */
export function canonicalJson(value) {
  if (value instanceof Date) {
    const time = Date.prototype.getTime.call(value);
    return Number.isFinite(time) ? JSON.stringify(new Date(time).toISOString()) : 'null';
  }
  if (Array.isArray(value)) {
    return '[' + Array.from(value, (item) => hasJsonValue(item) ? canonicalJson(item) : 'null').join(',') + ']';
  }
  if (value && typeof value === 'object') {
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
  return digest !== undefined && digest === evidenceDigest(evidence);
}

export function bindReportDraft(draft, plan, evidence) {
  if (reportPlanMatchesEvidence(plan, evidence)) draftContexts.set(draft, plan);
  return draft;
}

export function reportDraftMatchesPlan(draft, plan) {
  return draftContexts.has(draft) && draftContexts.get(draft) === plan;
}
