/**
 * Rota AI sohbet sözleşmesi — sunucu ile tarayıcının ORTAK, saf sözlüğü.
 *
 * Tarayıcı ile MERGEN Rota sunucusu arasındaki akış protokolü, kullanıcıya
 * dönük sohbet kipleri, sınırlar ve konuşma başlığı kuralı burada tanımlanır.
 * Kiplerin hangi model profiline bağlandığı BURADA DEĞİL, yalnızca sunucuda
 * bilinir: tarayıcı profil ya da model adı göndermez, yalnızca kip seçer.
 */

/** Akış protokolünün sürümü; `accepted` olayı ve yanıt başlığı taşır. */
export const ASSISTANT_PROTOCOL_VERSION = 1;
export const ASSISTANT_STREAM_CONTENT_TYPE = 'text/event-stream';
export const ASSISTANT_PROTOCOL_HEADER = 'x-mergen-rota-assistant-protocol';

/** İstemci gözcüsü desteklenen sunucu bütçelerinin tamamını kapsar. */
export const ASSISTANT_TIMING = Object.freeze({
  providerMaxMs: 600000, queueMaxMs: 120000, setupMs: 10000,
  progressEventMs: 10000, tickerMs: 5000, stallGraceMs: 25000, marginMs: 10000
});

/**
 * Sunucu üretim gözcüsü: iki ilerleme arasındaki en uzun süre. Pay bir oturum kurulumunu (rehber, kuyruk, kimlik
 * bilgisi) ve ardından bir sağlayıcı beklemesini karşılar; oturumun kurulması da ilerlemedir (Derin devri ikinci oturumdur).
 */
export const assistantGenerationStallMs = (config) => ASSISTANT_TIMING.setupMs + config.queueTimeoutMs
  + Math.max(config.providerProgress.firstEventMs, config.providerProgress.idleMs);

export const ASSISTANT_MAX_NO_PROGRESS_MS = ASSISTANT_TIMING.queueMaxMs + ASSISTANT_TIMING.providerMaxMs
  + ASSISTANT_TIMING.setupMs + ASSISTANT_TIMING.progressEventMs + ASSISTANT_TIMING.tickerMs
  + ASSISTANT_TIMING.stallGraceMs + ASSISTANT_TIMING.marginMs;

/**
 * Sayfayla gelen açık/kapalı işareti (`<meta name=... content="enabled|disabled">`).
 * Yalnızca `MERGEN_ROTA_AI_ENABLED` sonucunu taşır; kapalıyken kabuk yardımcıyı
 * hiç göstermez. Uçların kendi denetimi bunun yerine geçmez.
 */
export const ASSISTANT_AVAILABILITY_META = 'mergen-rota-ai';

/**
 * Akış olayları. `done` ve `error` SONLANDIRICIDIR: her akış bunlardan tam
 * olarak biriyle biter. Akış başladıktan sonra HTTP durumu değişemediği için
 * sonradan oluşan hata `error` olayıyla bildirilir.
 */
export const ASSISTANT_STREAM_EVENTS = Object.freeze({
  ACCEPTED: 'accepted',
  STATUS: 'status',
  DELTA: 'delta',
  /**
   * O ana kadar gösterilen yanıt metni geçersizdir (ör. genel yanıt sanılan
   * metnin ardından Rota verisi araçları çağrıldı ya da kanıt doğrulaması
   * başarısız oldu). İstemci turun metnini siler; doğrulanmış yanıt ardından
   * gelir. Sonlandırıcı değildir.
   */
  REVISE: 'revise',
  /**
   * Üretim gerçekten ilerliyor (sağlayıcı ya da araç olayı). Gövdesi boştur;
   * istemci yalnızca ilerleme gözcüsünü yeniler. SSE yorum satırı (`: keepalive`)
   * yalnızca bağlantıyı canlı tutar, ilerleme değildir. Sonlandırıcı değildir.
   */
  PROGRESS: 'progress',
  DONE: 'done',
  ERROR: 'error'
});

/** `status` olayının evreleri; model ilerlemesi UYDURULMAZ, yalnızca gerçek geçişler bildirilir. */
export const ASSISTANT_STREAM_PHASES = Object.freeze({
  GENERATING: 'generating',
  THINKING: 'thinking',
  /** Yetkili Rota verisi alan araçlarıyla okunuyor; `topic` hangi veri alanı olduğunu söyler. */
  TOOLS: 'tools',
  /** Taslak yanıt kanıt sözleşmesine göre doğrulanıyor. */
  VERIFYING: 'verifying',
  /** Doğrulanmış olgulardan doğal yanıt yazılıyor (sunucu düzeni ayrıca doğrular). */
  COMPOSING: 'composing'
});

/** `tools` evresinin konu başlıkları; araç adı ya da bağımsız değişkeni tarayıcıya gitmez. */
export const ASSISTANT_TOOL_TOPICS = Object.freeze([
  'tasks', 'projects', 'portfolio', 'wbs', 'workload', 'people', 'activity', 'requests',
  'notifications', 'baseline', 'dependencies', 'recurrence', 'calendar', 'outlook', 'quality', 'forecast'
]);

export const ASSISTANT_MODES = Object.freeze({
  STANDARD: 'standard',
  DEEP: 'deep'
});

const MODE_LABELS = Object.freeze({
  [ASSISTANT_MODES.STANDARD]: 'Standart',
  [ASSISTANT_MODES.DEEP]: 'Derin düşünme'
});

export const ASSISTANT_LIMITS = Object.freeze({
  /** Tek kullanıcı iletisinin en büyük uzunluğu (karakter). */
  maxMessageChars: 8000,
  /** Tek asistan yanıtının en büyük uzunluğu; akış bu sınırda güvenle kesilir. */
  maxAnswerChars: 64000,
  /** Bir konuşmadaki en fazla ileti (kullanıcı + asistan). */
  maxConversationMessages: 100,
  /** Konuşma listesinin sayfa boyutu. */
  conversationPageSize: 30,
  /** Konuşma başlığının en büyük uzunluğu. */
  maxTitleChars: 60
});

export const ASSISTANT_CONTEXT_POLICY = Object.freeze({
  historyWindow: 40,
  maxHistoryMessages: 20,
  maxContextChars: 48000,
  maxMessageChars: 12000
});

const ASSISTANT_CONTEXT_CLIPPED_SUFFIX = '\n[…ileti bağlam için kısaltıldı]';

/**
 * Rota verisi araçlarının kullanıldığı turda geçmiş için daha dar bütçe: araç
 * sonuçları ve araç tanımları bağlamda yer tutar; geçmiş yanıtlar da güncel
 * kanıt değildir (bkz. docs/YAPAY-ZEKA-ALAN-ARACLARI.md).
 */
export const ASSISTANT_GROUNDED_CONTEXT_POLICY = Object.freeze({
  historyWindow: ASSISTANT_CONTEXT_POLICY.historyWindow,
  maxHistoryMessages: 8,
  maxContextChars: 16000,
  maxMessageChars: 6000
});

function clipAssistantContextMessage(content, policy = ASSISTANT_CONTEXT_POLICY) {
  const text = String(content ?? '');
  const limit = policy.maxMessageChars;
  if (text.length <= limit) return text;
  let cut = text.slice(0, limit - ASSISTANT_CONTEXT_CLIPPED_SUFFIX.length);
  if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1);
  return `${cut}${ASSISTANT_CONTEXT_CLIPPED_SUFFIX}`;
}

/** Sunucu ve istemcinin aynı bağlam-kısaltma kararını üretmesi için saf seçim. */
export function selectAssistantContextHistory({
  history = [], userContent, priorMessageCount = history.length, policy = ASSISTANT_CONTEXT_POLICY
} = {}) {
  const answers = new Map(history.filter((message) => message.role === 'assistant').map((message) => [message.replyToId, message]));
  const pairs = history
    .filter((message) => message.role === 'user' && answers.has(message.id))
    .map((message) => [message, answers.get(message.id)]);
  const current = String(userContent ?? '');
  let budget = policy.maxContextChars - current.length;
  const included = [];
  let clippedMessages = 0;
  for (let index = pairs.length - 1; index >= 0; index -= 1) {
    if ((included.length + 1) * 2 > policy.maxHistoryMessages) break;
    const [question, answer] = pairs[index];
    const pair = [clipAssistantContextMessage(question.content, policy), clipAssistantContextMessage(answer.content, policy)];
    const size = pair[0].length + pair[1].length;
    if (size > budget) break;
    budget -= size;
    included.unshift(pair);
    clippedMessages += Number(pair[0] !== String(question.content ?? '')) + Number(pair[1] !== String(answer.content ?? ''));
  }
  const includedMessages = included.length * 2;
  const completedMessages = pairs.length * 2;
  return {
    pairs: included,
    trimmed: included.length < pairs.length || priorMessageCount > history.length || clippedMessages > 0,
    includedMessages,
    clippedMessages,
    omittedMessages: Math.max(0, completedMessages - includedMessages) + Math.max(0, priorMessageCount - history.length)
  };
}

export const ASSISTANT_DEFAULT_TITLE = 'Yeni konuşma';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isAssistantMode(value) {
  return Object.hasOwn(MODE_LABELS, String(value ?? ''));
}

export function assistantModeLabel(mode) {
  return MODE_LABELS[mode] || MODE_LABELS[ASSISTANT_MODES.STANDARD];
}

/** Konuşma, ileti ve tur kimlikleri GUID biçimindedir; başka hiçbir biçim kabul edilmez. */
export function isAssistantId(value) {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

/**
 * Kullanıcı iletisini doğrular ve kanonik biçime getirir: satır sonları `\n`
 * olur, görünmeyen denetim karakterleri (sekme ve satır sonu dışında) atılır.
 * Yalnızca boşluktan oluşan ileti gönderilmez.
 *
 * @returns {{ok: true, value: string} | {ok: false, reason: string, message: string}}
 */
export function normalizeAssistantMessageText(value) {
  if (typeof value !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  return value.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
}

export function normalizeAssistantMessage(value) {
  if (typeof value !== 'string') return { ok: false, reason: 'MESSAGE_REQUIRED', message: 'İleti boş olamaz.' };
  const text = normalizeAssistantMessageText(value);
  if (!text) return { ok: false, reason: 'MESSAGE_REQUIRED', message: 'İleti boş olamaz.' };
  if (text.length > ASSISTANT_LIMITS.maxMessageChars) {
    return {
      ok: false,
      reason: 'MESSAGE_TOO_LONG',
      message: `İleti en fazla ${ASSISTANT_LIMITS.maxMessageChars.toLocaleString('tr-TR')} karakter olabilir.`
    };
  }
  return { ok: true, value: text };
}

/**
 * İlk kullanıcı iletisinden BELİRLENİMCİ konuşma başlığı. Başlık için ayrıca
 * model çağrılmaz. Biçim işaretleri ve fazla boşluk atılır; uzun metin sözcük
 * sınırında kısaltılır.
 */
export function conversationTitleFrom(message) {
  const limit = ASSISTANT_LIMITS.maxTitleChars;
  const plain = String(message ?? '')
    .replace(/\r\n?/g, '\n')
    // Satır başı işaretleri (başlık, alıntı) satır sınırları henüz korunurken HER satırda atılır.
    .replace(/(^|\n)[ \t]{0,3}(?:#{1,6}(?:[ \t]+|(?=\n)|$)|>[ \t]?)/g, '$1')
    // Bağlantı/görsel hedefini başlığa taşımadan yalnızca görünür etiketi koru.
    .replace(/!?\[([^\r\n]*?)\]\((?:[^()\r\n]|\([^()\r\n]*\))*\)/g, '$1')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001F\u007F]+/g, ' ')
    .replace(/(`+|\*\*|__|~~)(?=\S)(.+?)\1/g, '$2')
    .replace(/\s+/g, ' ')
    .trim();
  if (!plain) return ASSISTANT_DEFAULT_TITLE;
  if (plain.length <= limit) return plain;
  let cut = plain.slice(0, limit - 1);
  if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1);
  const boundary = cut.lastIndexOf(' ');
  return `${(boundary >= limit / 2 ? cut.slice(0, boundary) : cut).trimEnd()}…`;
}
