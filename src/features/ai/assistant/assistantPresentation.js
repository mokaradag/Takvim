import { AI_CREDENTIAL_SOURCES } from '../../../domain/ai/aiCredentialPolicy.js';
import { AI_ERROR_CODES, aiErrorMessage, isAiErrorCode } from '../../../domain/ai/aiErrorCatalog.js';
import { ASSISTANT_STREAM_PHASES } from '../../../domain/ai/assistantContract.js';
import { EVIDENCE_KINDS, GROUNDING_FAILED_FINISH_REASON } from '../../../domain/ai/evidenceContract.js';
import { diffDays, fmtISO } from '../../../scheduling/dates/index.js';

/**
 * Rota AI'nin saf sunum kuralları: hata ve durum metinleri, tonları, yeniden
 * deneme ve yönlendirme önerileri. Bileşen yalnızca çizer; kurallar tarayıcı
 * olmadan sınanır.
 *
 * Ton sözlüğü: `muted` (kullanıcının kendi kararı, ör. Durdur), `warn` (geçici
 * yoğunluk ya da yapılandırma eksiği; sistem arızası değil), `fail` (gerçek
 * hata). Yığın izi, sağlayıcı gövdesi, adres ya da anahtar hiçbir metinde yoktur.
 */

const GENERIC_FAILURE = 'Yanıt alınamadı. Yeniden deneyebilirsiniz.';

export function rotaDataAvailability(readiness, mode) {
  const data = readiness?.rotaData;
  if (!data?.enabled) return { available: false, message: null };
  if (data.available === true && data.modes?.some((item) => item.id === mode && item.available === true)) {
    return { available: true, message: null };
  }
  const messages = {
    EVIDENCE_SCHEMA_MISSING: 'Rota verisi için gerekli hazırlık tamamlanmamış.',
    EVIDENCE_SCHEMA_UNKNOWN: 'Rota verisine erişim şu anda doğrulanamıyor.',
    PROFILE_UNAVAILABLE: 'Bu yanıt kipinde Rota verisi kullanılamıyor.',
    TOOL_REGISTRY_INVALID: 'Rota verisi hizmeti şu anda kullanılamıyor.'
  };
  return { available: false, message: `${messages[data.reason] || messages.PROFILE_UNAVAILABLE} Genel sohbet kullanılabilir.` };
}

/**
 * İsteğe yazılacak kaynak. Özellik kapalıyken kaynak gönderilmez (`null`;
 * özellik kapalı sohbet yolu aynen çalışır). Seçili Rota kaynağı, veri yolu hazır olmasa da
 * Rota olarak kalır; sunucu sabit `unavailable` sonucunu verir. Genel sohbet
 * yalnızca kullanıcı açıkça seçtiğinde gönderilir.
 */
export function effectiveAssistantSource(readiness, mode, source) {
  if (readiness?.rotaData?.enabled !== true) return null;
  return source === 'general' ? 'general' : 'rota';
}

const CLIENT_FAILURES = Object.freeze({
  REQUEST_CANCELLED: { tone: 'muted', title: 'Yanıt durduruldu', message: 'Yanıtı durdurdunuz. İsterseniz yeniden deneyebilirsiniz.' },
  REQUEST_TIMEOUT: { tone: 'fail', title: 'Sunucu yanıt vermedi', message: 'Sunucudan süre sınırında yanıt alınamadı.' },
  NETWORK: { tone: 'fail', title: 'Bağlantı sorunu', message: 'Sunucuyla bağlantı kurulamadı ya da kesildi. Bağlantınızı denetleyip yeniden deneyin.' },
  STREAM_STALLED: { tone: 'fail', title: 'Bağlantı yanıt vermiyor', message: 'Sunucudan uzun süredir veri gelmedi; bağlantı kesilmiş olabilir.' },
  STREAM_INTERRUPTED: { tone: 'fail', title: 'Yanıt yarıda kesildi', message: 'Yanıt tamamlanmadan bağlantı kesildi. Yanıt kaydedilmedi; yeniden deneyebilirsiniz.' },
  PROTOCOL_ERROR: { tone: 'fail', title: 'Beklenmeyen yanıt', message: 'Sunucudan beklenmeyen bir yanıt alındı. Yeniden deneyin.' },
  INVALID_RESPONSE: { tone: 'fail', title: 'Beklenmeyen yanıt', message: 'Sunucudan beklenmeyen bir yanıt alındı. Yeniden deneyin.' }
});

const SERVER_CANCELLED = Object.freeze({
  tone: 'muted',
  title: 'Yanıt durduruldu',
  message: 'Yanıt sunucuda durduruldu ve kaydedilmedi. Konuşma başka bir pencerede silinmiş olabilir.'
});

const SESSION_CODES = new Set(['UNAUTHORIZED', 'SESSION_REQUIRED']);

function serverMessage(result, fallback) {
  const message = typeof result?.message === 'string' ? result.message.trim() : '';
  return message || fallback;
}

/**
 * Tur ya da istek sonucunun kullanıcıya dönük görünümü:
 * `{ tone, title, message, retryable, action }`; `action` önerilen yönlendirmedir
 * (`settings`, `new-conversation`, `reload`).
 */
export function assistantFailureView(result, now = Date.now()) {
  const code = String(result?.code ?? '');
  // Sunucuda durdurulan üretim (ör. konuşma başka pencerede silindi) kullanıcının Durdur'u değildir.
  if (code === AI_ERROR_CODES.AI_CANCELLED) return { ...SERVER_CANCELLED, retryable: true, action: null };
  // Bağlantı canlı ama üretim ilerlemiyor: canlı tutma iletisi ilerleme sayılmaz, tur yeniden denenebilir.
  if (code === 'STREAM_STALLED' && result?.reason === 'NO_PROGRESS') {
    return { tone: 'fail', title: 'Yanıt ilerlemiyor', message: 'Yanıt uzun süredir ilerlemedi ve durduruldu. Yeniden deneyebilir ya da yeni bir konuşma başlatabilirsiniz.', retryable: true, action: null };
  }
  if (Object.hasOwn(CLIENT_FAILURES, code)) return { ...CLIENT_FAILURES[code], retryable: true, action: null };
  if (SESSION_CODES.has(code)) {
    return {
      tone: 'fail',
      title: 'Oturum doğrulanamadı',
      message: 'Oturumunuz sona ermiş olabilir. Sayfayı yenileyip yeniden oturum açın.',
      retryable: false,
      action: 'reload'
    };
  }
  switch (code) {
    case AI_ERROR_CODES.AI_BUSY:
    case AI_ERROR_CODES.AI_QUEUE_TIMEOUT:
      return {
        tone: 'warn',
        title: 'Bilgin şu anda yoğun',
        message: 'Çok sayıda istek aynı anda işleniyor. Birkaç saniye sonra yeniden deneyin.',
        retryable: true,
        action: null
      };
    case AI_ERROR_CODES.AI_RATE_LIMITED:
      return {
        retryAt: now + (Number.isFinite(result?.retryAfterMs) ? Math.max(0, result.retryAfterMs) : 0),
        tone: 'warn',
        title: 'İstek sınırına ulaşıldı',
        message: serverMessage(result, aiErrorMessage(code)),
        retryable: true,
        action: null
      };
    case AI_ERROR_CODES.AI_KEY_MISSING:
      return {
        tone: 'warn',
        title: 'API anahtarı gerekli',
        message: 'Bilgin için kullanılabilir bir API anahtarı yok. Ayarlar → Yapay zekâ erişimi bölümünden kişisel anahtarınızı ekleyebilirsiniz.',
        retryable: false,
        credential: true,
        action: 'settings'
      };
    case AI_ERROR_CODES.AI_KEY_INVALID:
    case AI_ERROR_CODES.AI_UNAUTHORIZED:
      return {
        tone: 'fail',
        title: result?.credentialSource === AI_CREDENTIAL_SOURCES.DEFAULT ? 'Kurumsal anahtar kabul edilmedi' : 'Kişisel anahtar kabul edilmedi',
        message: serverMessage(result, aiErrorMessage(code)),
        retryable: false,
        // Anahtar düzeltilince (hazırlık yeniden kullanılabilir olunca) tur yeniden denenebilir olur.
        credential: true,
        action: result?.credentialSource === AI_CREDENTIAL_SOURCES.DEFAULT ? null : 'settings'
      };
    case AI_ERROR_CODES.AI_TIMEOUT:
      return {
        tone: 'fail',
        title: ['PROVIDER_STALLED', 'GENERATION_STALLED', 'DELIVERY_STALLED'].includes(result?.reason) ? 'Yanıt ilerlemiyor' : 'Yanıt süre sınırında tamamlanmadı',
        // Teslim sınırı yanıt kaydedildikten (ve taslağı gösterildikten) sonra da dolabilir: kaydedilmediği söylenmez.
        message: result?.reason === 'DELIVERY_STALLED'
          ? 'Yanıt tarayıcıya iletilemedi. Kaydedildiyse konuşma yeniden açıldığında görünür; yeniden deneyebilirsiniz.'
          : ['PROVIDER_STALLED', 'GENERATION_STALLED'].includes(result?.reason)
            ? `Yapay zekâ hizmeti uzun süredir ilerleme göstermediği için yanıt ${result?.partial ? 'yarıda ' : ''}durduruldu ve kaydedilmedi. Yeniden deneyebilirsiniz.`
          : result?.partial
            ? 'Yanıt süre sınırı dolduğu için yarıda kesildi ve kaydedilmedi.'
            : 'Yapay zekâ hizmeti süre sınırında yanıt vermedi.',
        retryable: true,
        action: null
      };
    case AI_ERROR_CODES.AI_PROVIDER_UNAVAILABLE:
      return result?.partial
        ? { ...CLIENT_FAILURES.STREAM_INTERRUPTED, retryable: true, action: null }
        : { tone: 'fail', title: 'Hizmete ulaşılamıyor', message: aiErrorMessage(code), retryable: true, action: null };
    case AI_ERROR_CODES.AI_PROVIDER_RESPONSE_INVALID:
      return {
        tone: 'fail',
        title: 'Yanıt üretilemedi',
        message: result?.reason === 'EMPTY_COMPLETION'
          ? 'Model görünür bir yanıt üretmeden durdu. Yeniden deneyebilir ya da soruyu daraltabilirsiniz.'
          : 'Yapay zekâ hizmetinden geçersiz bir yanıt alındı.',
        // Katalog bu kodu yinelenemez sayar; sunucunun sınıflandırması korunur.
        retryable: result?.retryable === true,
        action: 'new-conversation'
      };
    case AI_ERROR_CODES.AI_REQUEST_INVALID:
      return {
        tone: 'fail',
        title: 'İstek kabul edilmedi',
        message: result?.phase === 'stream'
          ? 'Yapay zekâ hizmeti isteği reddetti. Konuşma çok uzunsa yeni bir konuşma başlatmayı deneyin.'
          : serverMessage(result, aiErrorMessage(code)),
        retryable: false,
        action: result?.phase === 'stream' ? 'new-conversation' : null
      };
    case AI_ERROR_CODES.AI_DISABLED:
    case AI_ERROR_CODES.AI_CONFIGURATION_ERROR:
      return { tone: 'warn', title: 'Bilgin kullanılamıyor', message: serverMessage(result, aiErrorMessage(code)), retryable: false, action: null };
    case 'CONFLICT':
      return {
        tone: 'warn',
        title: result?.reason === 'CONVERSATION_FULL' ? 'Konuşma çok uzadı' : 'İşlem şu anda yapılamıyor',
        message: result?.reason === 'GENERATION_IN_PROGRESS'
          ? 'Bu konuşmada başka bir pencerede yanıt üretiliyor. Tamamlanmasını bekleyip yeniden deneyin.'
          : serverMessage(result, result?.reason === 'CONVERSATION_FULL'
            ? 'Bu konuşma ulaşabileceği uzunluğa geldi. Yeni sorularınız için yeni bir konuşma başlatın; bu konuşma geçmişinizde kalır.'
            : 'İşlem şu anda yapılamıyor.'),
        retryable: result?.reason === 'GENERATION_IN_PROGRESS',
        action: result?.reason === 'CONVERSATION_STALE' ? 'refresh-conversation' : ['CONVERSATION_FULL', 'TURN_UNANSWERED'].includes(result?.reason) ? 'new-conversation' : null
      };
    case 'NOT_FOUND':
      return {
        tone: 'fail',
        title: 'Konuşma bulunamadı',
        message: 'Konuşma bulunamadı; silinmiş olabilir.',
        retryable: false,
        action: 'new-conversation'
      };
    case 'DATABASE_UNAVAILABLE':
      return { tone: 'fail', title: 'Konuşma geçmişine ulaşılamadı', message: serverMessage(result, GENERIC_FAILURE), retryable: true, action: null };
    default:
      return {
        tone: 'fail',
        title: 'Yanıt alınamadı',
        message: isAiErrorCode(code) ? aiErrorMessage(code) : serverMessage(result, GENERIC_FAILURE),
        retryable: result?.retryable === true,
        action: null
      };
  }
}

/** Oturum düzeyinde (tur dışı) hata mı? Öyleyse panel güncel oturumu yeniden istemelidir. */
export function isSessionFailure(result) {
  return SESSION_CODES.has(String(result?.code ?? ''));
}

const READINESS_MESSAGES = Object.freeze({
  AI_DISABLED: { tone: 'muted', title: 'Bilgin kapalı', message: 'Yapay zekâ özellikleri bu kurulumda kapalı.', action: null },
  AI_CONFIGURATION_ERROR: {
    tone: 'warn',
    title: 'Bilgin yapılandırılmadı',
    message: 'Yapay zekâ hizmeti henüz yapılandırılmadı ya da yapılandırması eksik. Sistem yöneticinize başvurun.',
    action: null
  },
  AI_KEY_MISSING: {
    tone: 'warn',
    title: 'API anahtarı gerekli',
    message: 'Bilgin için kullanılabilir bir API anahtarı yok. Ayarlar → Yapay zekâ erişimi bölümünden kişisel anahtarınızı ekleyebilirsiniz.',
    action: 'settings'
  },
  AI_KEY_UNREADABLE: {
    tone: 'warn',
    title: 'Kişisel anahtar okunamıyor',
    message: 'Kayıtlı kişisel anahtarınız okunamıyor. Ayarlar → Yapay zekâ erişimi bölümünden anahtarı yeniden kaydedin.',
    action: 'settings'
  },
  PROFILE_UNAVAILABLE: {
    tone: 'warn',
    title: 'Bilgin kullanılamıyor',
    message: 'Sohbet yeteneği bu kurulumda yapılandırılmamış. Sistem yöneticinize başvurun.',
    action: null
  }
});

/** Kullanılamayan hazırlık durumunun açıklaması; kullanılabilirse `null`. */
export function readinessNotice(readiness) {
  if (!readiness || readiness.available) return null;
  return READINESS_MESSAGES[readiness.reason] || READINESS_MESSAGES.AI_CONFIGURATION_ERROR;
}

/** Demo Kipinde gösterilen açıklama; hiçbir istek gönderilmez. */
export const DEMO_NOTICE = Object.freeze({
  tone: 'muted',
  title: 'Bilgin Gerçek Sistem\'de kullanılabilir',
  message: 'Demo Kipinde yapay zekâ isteği gönderilmez ve konuşma kaydedilmez. Bilgin, kurumsal oturumla Gerçek Sistem verisinde çalışır.'
});

/** Rota verisi okunurken gösterilen konu metni; araç adı ya da bağımsız değişken gösterilmez. */
const TOOL_TOPIC_LABELS = Object.freeze({
  tasks: 'Görevler inceleniyor…',
  projects: 'Proje bilgileri okunuyor…',
  portfolio: 'Portföy özeti hazırlanıyor…',
  wbs: 'İş dağılım yapısı inceleniyor…',
  workload: 'İş yükü dağılımı hesaplanıyor…',
  people: 'Personel aranıyor…',
  activity: 'Hareket geçmişi okunuyor…',
  requests: 'Talepler inceleniyor…',
  notifications: 'Bildirimler okunuyor…',
  baseline: 'Baz plan karşılaştırılıyor…',
  dependencies: 'Bağımlılıklar inceleniyor…',
  recurrence: 'Tekrar serileri inceleniyor…',
  calendar: 'Çalışma takvimi okunuyor…',
  outlook: 'Outlook durumu okunuyor…',
  quality: 'Plan veri kalitesi denetleniyor…',
  forecast: 'Akış öngörüsü hesaplanıyor…'
});

/** Üretim evresinin kısa metni; metin akmaya başlayınca gösterilmez. */
export function generationPhaseLabel(phase, topic = null) {
  switch (phase) {
    case 'sending':
      return 'Gönderiliyor…';
    case 'accepted':
      return 'Hazırlanıyor…';
    case ASSISTANT_STREAM_PHASES.THINKING:
      return 'Derin düşünülüyor…';
    // Akıl yürütme yalnızca sağlayıcı bildirdiğinde (`thinking`) gösterilir; kip bunu uydurmaz.
    case ASSISTANT_STREAM_PHASES.GENERATING:
      return 'Yanıt oluşturuluyor…';
    case ASSISTANT_STREAM_PHASES.TOOLS:
      return TOOL_TOPIC_LABELS[topic] || 'Rota verisi okunuyor…';
    case ASSISTANT_STREAM_PHASES.VERIFYING:
      return 'Yanıt kaynaklarla doğrulanıyor…';
    case ASSISTANT_STREAM_PHASES.COMPOSING:
      return 'Yanıt yazılıyor…';
    default:
      return null;
  }
}

/** Geride kalan adımların kısa metni. İşin yapıldığını söyler, sonucunun başarılı olduğunu değil: bunu yanıtın künyesi yazar. */
const PASSED_TOPIC_LABELS = Object.freeze({
  tasks: 'Görevlere bakıldı',
  projects: 'Proje bilgilerine bakıldı',
  portfolio: 'Portföy özetine bakıldı',
  wbs: 'İş dağılım yapısına bakıldı',
  workload: 'İş yükü dağılımına bakıldı',
  people: 'Personel kayıtlarına bakıldı',
  activity: 'Hareket geçmişine bakıldı',
  requests: 'Taleplere bakıldı',
  notifications: 'Bildirimlere bakıldı',
  baseline: 'Baz planla karşılaştırıldı',
  dependencies: 'Bağımlılıklara bakıldı',
  recurrence: 'Tekrar serilerine bakıldı',
  calendar: 'Çalışma takvimine bakıldı',
  outlook: 'Outlook durumuna bakıldı',
  quality: 'Plan veri kalitesi denetlendi',
  forecast: 'Akış öngörüsüne bakıldı'
});

/** Bilgin'in geride bıraktığı, okurun bilmesi gereken adımlar; hazırlık ve yazım evreleri ayrı satır almaz. */
export function passedStepLabels(steps) {
  return (steps || []).flatMap(({ phase, topic }) => {
    if (phase === ASSISTANT_STREAM_PHASES.TOOLS) return PASSED_TOPIC_LABELS[topic] || 'Rota verisine bakıldı';
    if (phase === ASSISTANT_STREAM_PHASES.VERIFYING) return 'Kaynaklarla karşılaştırıldı';
    return phase === ASSISTANT_STREAM_PHASES.THINKING ? 'Derin düşünüldü' : [];
  });
}

/** Kısa soru başlık olur; uzun ya da çok satırlı ileti okuma metni olarak kalır. */
export const HEADING_QUESTION_CHARS = 180;
export const isHeadingQuestion = (text) => text.length <= HEADING_QUESTION_CHARS && !text.includes('\n');

/* ── Kanıtlar ────────────────────────────────────────────────── */

/** "3 kaynak" gibi kısa özet; kanıt yoksa `null`. */
export function evidenceSummaryLabel(evidence) {
  const count = Array.isArray(evidence) ? evidence.length : 0;
  if (!count) return null;
  return `${count} kaynak`;
}

export function evidenceKindLabel(kind) {
  return EVIDENCE_KINDS[kind] || 'Rota kaynağı';
}

/** Kanıtın veri zamanı (Türkiye saati): "29 Eyl 2026 11:12". */
export function evidenceTime(generatedAt) {
  const at = generatedAt ? new Date(generatedAt) : null;
  if (!at || Number.isNaN(at.getTime())) return null;
  return at.toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

const ISO_DAYS = /^(\d{4}-\d{2}-\d{2})(?:( – )(\d{4}-\d{2}-\d{2}))?$/u;

/** Künyedeki değer: yalnız gün ya da gün aralığıysa okunur yazılır ("28 Eyl 2026 – 26 Ara 2026"), değilse aynen kalır. */
export function evidenceValue(value, label, kind) {
  if (label === 'Metin' || ['project-list', 'wbs', 'person-list'].includes(kind)) return value;
  const days = ISO_DAYS.exec(value);
  if (!days) return value;
  const raw = [days[1], days[3]].filter(Boolean);
  const parts = raw.map((day) => new Date(`${day}T00:00:00Z`));
  if (parts.some((day, index) => Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== raw[index])) return value;
  return parts.map((day) => day.toLocaleDateString('tr-TR', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' })).join(' – ');
}

/** Kanıtın kapsam ve tamlık notları (kısmi erişim, kısaltma). */
export function evidenceNotes(item) {
  const notes = [];
  if (item?.partial) notes.push('Yalnızca yetkili kayıtlar');
  if (item?.truncated) notes.push('Kısaltılmış sonuç');
  // Öngörüde dönen sayı listelenen riskli teslimlerdir; hesap bütün kayıtları okumuştur.
  if (item?.kind !== 'forecast' && item?.counts?.total != null && item?.counts?.returned != null && item.counts.total > item.counts.returned) {
    notes.push(`${item.counts.returned} / ${item.counts.total} kayıt okundu`);
  }
  return notes;
}

/** Yanıt kanıtla doğrulanamadığında sunucunun kaydettiği güvenli ileti mi? */
export function isGroundingFailure(finishReason) {
  return finishReason === GROUNDING_FAILED_FINISH_REASON;
}

/** Olağan bitiş nedenleri; bunların dışındaki her neden yanıtın eksik olabileceğini söyler. */
const COMPLETE_FINISH_REASONS = new Set(['stop', 'end_turn', 'eos', 'stop_sequence']);

/** Yanıtın bitiş nedeni kullanıcıya not olarak gösterilmeli mi? */
export function finishReasonNote(finishReason) {
  if (!finishReason || COMPLETE_FINISH_REASONS.has(finishReason) || ['not_found', 'clarification', 'unavailable', 'general', 'unsupported'].includes(finishReason)) return null;
  if (finishReason === GROUNDING_FAILED_FINISH_REASON) return 'Yanıt Rota verisiyle doğrulanamadığı için gösterilmedi; soruyu daha dar kapsamda yeniden sorabilirsiniz.';
  if (finishReason === 'length') return 'Yanıt uzunluk sınırına ulaştığı için sonu eksik olabilir.';
  if (finishReason === 'content_filter') return 'Yanıt içerik süzgeci nedeniyle durduruldu; sonu eksik olabilir.';
  return 'Yanıt olağan dışı bir nedenle sonlandı; sonu eksik olabilir.';
}

/** Yanıtın altında ve belgede gösterilen bitiş notu. Doğrulanamayan yanıtın metni nedeni kendisi söyler; not onu yinelemez. */
export const shownFinishNote = (finishReason) => (isGroundingFailure(finishReason) ? null : finishReasonNote(finishReason));

/** Konuşma listesi için göreli zaman ("şimdi", "5 dk önce", "dün", tarih). */
export function relativeTimeLabel(value, now = Date.now()) {
  const at = value ? Date.parse(value) : NaN;
  if (!Number.isFinite(at)) return '';
  const minutes = Math.floor(Math.max(0, now - at) / 60000);
  if (minutes < 1) return 'şimdi';
  if (minutes < 60) return `${minutes} dk önce`;
  const hours = Math.floor(minutes / 60);
  const sameDay = new Date(at).toDateString() === new Date(now).toDateString();
  if (sameDay) return `${hours} sa önce`;
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (new Date(at).toDateString() === yesterday.toDateString()) return 'dün';
  return new Date(at).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', ...(new Date(at).getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }) });
}

/** Konuşma listesindeki grup: takvim gününe göre "Bugün", "Dün", "Son 7 gün" ya da "Daha eski". */
export function conversationAge(value, now = Date.now()) {
  const at = value ? Date.parse(value) : NaN;
  if (!Number.isFinite(at)) return 'Daha eski';
  const days = diffDays(fmtISO(new Date(now)), fmtISO(new Date(at)));
  if (days <= 0) return 'Bugün';
  if (days === 1) return 'Dün';
  return days <= 7 ? 'Son 7 gün' : 'Daha eski';
}

/** Aynı adlı konuşmaları ayıran kısa zaman. Gün grubunun söylediğini yinelemez: "14:32", "Çarşamba 14:32", "12 Kasım 14:32". */
export function conversationStamp(value, now = Date.now()) {
  const at = new Date(value ?? NaN);
  if (Number.isNaN(at.getTime())) return '';
  const age = conversationAge(value, now);
  const day = {
    'Son 7 gün': { weekday: 'long' },
    'Daha eski': { day: 'numeric', month: 'long', ...(at.getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }) }
  }[age];
  return [day && at.toLocaleDateString('tr-TR', day), at.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })].filter(Boolean).join(' ');
}

/** Sayaç metni: sınıra yaklaşınca görünür. */
export function characterCountLabel(length, max) {
  if (length < max * 0.8) return null;
  return `${length.toLocaleString('tr-TR')} / ${max.toLocaleString('tr-TR')}`;
}

/** Yanıtın dayanağı ve en yeni kaynağının veri zamanı. */
export function answerBasis(answer, evidence) {
  // Kabul olayı Rota yoluna yönlendirmeyi bildirir. Dayanak, tamamlanan
  // yanıtta gerçekten kullanılan ve kullanıcıya gösterilen kanıtı izler.
  const grounded = Boolean(answer.content) && answer.rotaData === true && evidence.length > 0;
  const latest = evidence.map((item) => item.generatedAt).filter(Boolean).sort().pop();
  return grounded ? ['Rota verisi', evidenceTime(latest)].filter(Boolean).join(' · ')
    : answer.content && !answer.rotaData && (answer.source === 'general' || answer.finishReason === 'general') ? 'Genel sohbet · Rota verisi okunmadı' : null;
}

export const UNANSWERED_NOTICE = Object.freeze({
  tone: 'muted',
  title: 'Bu iletiye yanıt kaydedilmedi',
  message: 'Yanıt tamamlanmadan durdurulmuş ya da bağlantı kesilmiş olabilir.',
  retryable: true,
  action: null
});
