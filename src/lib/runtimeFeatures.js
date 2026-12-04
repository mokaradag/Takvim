import { PUBLIC_BASE_PATH } from './publicPath.js';

export const RUNTIME_FEATURES_COOKIE = `mergen-rota-ai${encodeURIComponent(PUBLIC_BASE_PATH)}`;
export const STUDIO_FEATURE_COOKIE = `mergen-rota-rapor-studyosu${encodeURIComponent(PUBLIC_BASE_PATH)}`;

function readFeatureCookie(doc, name) {
  const prefix = `${name}=`;
  return String(doc?.cookie || '').split(';').map((part) => part.trim())
    .find((part) => part.startsWith(prefix))?.slice(prefix.length);
}

export function readRuntimeFeatures(doc = globalThis.document) {
  const value = readFeatureCookie(doc, RUNTIME_FEATURES_COOKIE);
  if (value === 'enabled' || value === 'disabled') return { assistant: value === 'enabled' };
  return null;
}

export function studioEnabledInDocument(doc = globalThis.document) {
  return assistantEnabledInDocument(doc) && readFeatureCookie(doc, STUDIO_FEATURE_COOKIE) === 'enabled';
}

export function assistantEnabledInDocument(doc = globalThis.document, features = readRuntimeFeatures(doc) || globalThis.__MERGEN_ROTA_FEATURES__) {
  if (typeof features?.assistant === 'boolean') return features.assistant;
  const meta = doc?.querySelector?.('meta[name="mergen-rota-ai"]');
  return meta?.getAttribute?.('content') !== 'disabled';
}
