import 'server-only';
import { AI_ERROR_CODES } from '../../../domain/ai/aiErrorCatalog.js';
import { AI_CAPABILITIES, AI_PROFILES, resolveModelProfile } from '../../../domain/ai/aiModelRegistry.js';
import { inspectSpeechWav } from '../../../domain/ai/speechInput.js';
import { getTrustedCurrentSicil } from '../../identity/currentUserProvider.js';
import { verifyAiDirectoryMember } from '../aiCredentialService.js';
import { AI_DIRECTORY_PREFLIGHT_TIMEOUT_MS, aiCallBudgetMs, withinDeadline } from '../aiDeadline.js';
import { AiError } from '../aiErrors.js';
import { getAiGateway } from '../aiRuntime.js';

/**
 * Sesle yazma: kaydı yazıya çevirir ve metni istemciye döner. Metin hiçbir konuşmaya yazılmaz ve Bilgin'e gönderilmez;
 * onu yazma alanına koymak tarayıcının, göndermek kullanıcının işidir.
 *
 * Ses yalnızca isteğin ömrü boyunca bellektedir: dosyaya, veritabanına ya da günlüğe yazılmaz. Döküm de günlüğe yazılmaz.
 */

/** Konuşma dili. Uç, dili kendisi tahmin etmez: kısa Türkçe kayıtlarda yanlış dil seçimi dökümü bozar. */
const LANGUAGE = 'tr';
/** En uzun kaydın yavaş bir kurum ağından gelebileceği süre. */
const BODY_TIMEOUT_MS = 60_000;
/** Aynı anda bellekte tutulabilecek kayıt sayısı (en çok ~95 MB). Kullanıcı başına sınır birdir. */
const MAX_ACTIVE = 24;
const STATE_KEY = Symbol.for('mergen-rota.ai-speech-transcriptions');

const activeSicils = () => (globalThis[STATE_KEY] ||= new Set());

/** Yalnızca testler: süren çevirilerin sayısı. */
export const activeSpeechTranscriptionsForTests = () => activeSicils().size;

/** Yazıya çevirme kullanılabilir mi, tarayıcı yanıtı en çok ne kadar beklemeli? Model adı taşınmaz. */
export function speechReadiness({ config, registry }) {
  const resolved = resolveModelProfile(registry, AI_PROFILES.SPEECH_TO_TEXT);
  if (!resolved.ok || !resolved.route.capabilities.includes(AI_CAPABILITIES.SPEECH_TO_TEXT)) return { available: false };
  return {
    available: true,
    timeoutMs: AI_DIRECTORY_PREFLIGHT_TIMEOUT_MS + BODY_TIMEOUT_MS + aiCallBudgetMs(config, resolved.route.timeoutMs ?? config.requestTimeoutMs)
  };
}

function invalidAudio(reason) {
  return new AiError(AI_ERROR_CODES.AI_REQUEST_INVALID, { details: { reason } });
}

/**
 * Sıra: güvenilir oturum → rehber üyeliği → kullanıcının tek çeviri hakkı → sınırlı gövde → ses biçimi → ağ geçidi.
 * Kimliği doğrulanmamış isteğin sesi hiç okunmaz. Hak başarı, hata, iptal ve süre aşımında bırakılır.
 */
export async function transcribeSpeech({ readBody, signal = null }) {
  const sicil = await getTrustedCurrentSicil();
  await verifyAiDirectoryMember(sicil, signal);
  const active = activeSicils();
  if (active.has(sicil) || active.size >= MAX_ACTIVE) {
    throw new AiError(AI_ERROR_CODES.AI_BUSY, { details: { reason: 'SPEECH_IN_PROGRESS' }, retryAfterMs: 2000 });
  }
  active.add(sicil);
  try {
    const audio = await withinDeadline(BODY_TIMEOUT_MS, signal, readBody, () => invalidAudio('BODY_TIMEOUT'));
    const inspected = inspectSpeechWav(audio);
    if (!inspected.ok) throw invalidAudio(inspected.reason);
    const { text } = await getAiGateway().transcribeAudio({ profile: AI_PROFILES.SPEECH_TO_TEXT, audio, language: LANGUAGE, signal });
    return text;
  } finally {
    active.delete(sicil);
  }
}
