import { createHash } from 'node:crypto';

/** Kanonik JSON (anahtarlar sıralı): paket özeti alan sırasından bağımsızdır ve JSON.stringify ile gidiş-dönüş tutarlıdır. */
export function canonicalJson(value) {
  if (Array.isArray(value)) {
    return `[${Array.from(value, (item) => (
      item === undefined || typeof item === 'function' || typeof item === 'symbol'
        ? 'null'
        : canonicalJson(item)
    )).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    const entries = Object.keys(value)
      .filter((key) => value[key] !== undefined && typeof value[key] !== 'function' && typeof value[key] !== 'symbol')
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`);
    return `{${entries.join(',')}}`;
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
