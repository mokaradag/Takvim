import 'server-only';

/**
 * Varsayılan model kaydı — kurum içi model dizisinin başlangıç eşlemesi.
 *
 * Bu dosya VERİDİR ve `config/ai-model-registry.onprem.json` içindeki güncel
 * kurum içi katalogla aynı profil tercihlerini taşır. Model dizisi değiştiğinde
 * iş kodu değişmez; kurulum `MERGEN_ROTA_AI_MODEL_REGISTRY_PATH` ile dış JSON
 * kaydını gösterebilir (bkz. docs/YAPAY-ZEKA-PLATFORMU.md).
 */

const model = (id, capabilities, contextTokens = null, extra = {}) => ({
  id,
  provider: 'onprem',
  capabilities,
  contextTokens,
  maxConcurrency: null,
  enabled: true,
  ...extra
});

// E5 belgelenmiş kullanımı: sorguya `query: `, belgeye `passage: ` öneki; 512 belirteci aşan girdi ilk 512 belirtece kesilir.
const E5_PREPROCESSING = Object.freeze({ id: 'e5-query-passage', queryPrefix: 'query: ', documentPrefix: 'passage: ', truncateTokens: 512 });

export const DEFAULT_AI_MODEL_REGISTRY = Object.freeze({
  version: 1,
  models: [
    model('VoxCPM2', ['speech.tts']),
    model('Nemotron-3.5-Super-VL-120B-A12B-NVFP4', ['chat', 'tools', 'vision'], 114688),
    model('Qwen4-35B-A3B', ['chat', 'tools', 'reasoning', 'vision'], 262144),
    model('DeepSeek-V4.1-Flash-1214', ['chat', 'tools', 'reasoning', 'vision'], 524288),
    model('Qwen3.8-Flash-Next-FP8', ['chat', 'tools', 'reasoning', 'vision'], 262144),
    model('Qwen3.8-27B', ['chat', 'tools', 'reasoning', 'vision'], 262144),
    model('intfloat/multilingual-e5-large', ['embedding'], 512, { preprocessing: E5_PREPROCESSING }),
    model('tts-1-hd', ['speech.tts']),
    model('FLUX.2-dev', ['image.generation']),
    model('whisper-large-v3', ['speech.stt']),
    model('openai/gpt-oss-120b', ['chat', 'tools', 'reasoning'], 131072),
    model('Qwen3-Next-80B-A3B-Instruct', ['chat', 'tools'], 262144),
    model('tts-1', ['speech.tts']),
    model('Qwen3-Embedding-8B', ['embedding']),
    model('bge-reranker-v2-m3', ['rerank'], 8192),
    model('Qwen3-Reranker-8B', ['rerank'], 32768),
    model('gemma-4-31B-it', ['chat', 'tools', 'reasoning', 'vision'], 131072),
    model('Qwen3.6-35B-A3B', ['chat', 'tools', 'reasoning', 'vision'], 262144),
    model('Qwen3-VL-8B-Instruct', ['chat', 'vision'], 32768)
  ],
  profiles: {
    'chat.fast': { model: 'Nemotron-3.5-Super-VL-120B-A12B-NVFP4', maxOutputTokens: 512 },
    'chat.general': { model: 'Nemotron-3.5-Super-VL-120B-A12B-NVFP4', maxOutputTokens: 1024 },
    'chat.reasoning': { model: 'Qwen4-35B-A3B', maxOutputTokens: 2048, timeoutMs: 180000 },
    'chat.tools': { model: 'Nemotron-3.5-Super-VL-120B-A12B-NVFP4', maxOutputTokens: 4096 },
    'chat.tools.reasoning': { model: 'Qwen4-35B-A3B', maxOutputTokens: 8192, timeoutMs: 180000 },
    'report.writer': { model: 'DeepSeek-V4.1-Flash-1214', maxOutputTokens: 65536, timeoutMs: 240000 },
    'report.writer.quality': { model: 'DeepSeek-V4.1-Flash-1214', maxOutputTokens: 65536, timeoutMs: 600000 },
    vision: { model: 'Qwen3-VL-8B-Instruct', maxOutputTokens: 1024 },
    embedding: { model: 'intfloat/multilingual-e5-large' },
    rerank: { model: 'Qwen3-Reranker-8B' },
    'speech.stt': { model: 'whisper-large-v3' },
    'speech.tts.fast': { model: 'tts-1' },
    'speech.tts.quality': { model: 'tts-1-hd' },
    'image.generation': { model: 'FLUX.2-dev' }
  }
});
