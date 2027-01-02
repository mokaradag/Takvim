import { aiErrorDefinition, isAiErrorCode } from '../../../../domain/ai/aiErrorCatalog.js';
import { SPEECH_INPUT } from '../../../../domain/ai/speechInput.js';
import { aiFailureMessage } from '../../aiPresentation.js';
import { canRecord, openRecorder, speechWav } from './voiceRecorder.js';
import { advanceSignal, createSignal, hearing } from './voiceSignal.js';

/** "Metin eklendi" durumunun ekranda kaldığı süre. */
const COMPLETED_MS = 650;

const PROBLEMS = Object.freeze({
  unsupported: { title: 'Mikrofon bu bağlantıda açılamaz', message: 'Rota’yı güvenli adresinden (https) ve güncel bir tarayıcıyla açın.', final: true },
  denied: { title: 'Mikrofon izni verilmedi', message: 'Tarayıcının adres çubuğundan mikrofona izin verip yeniden deneyin.' },
  missing: { title: 'Mikrofon bulunamadı', message: 'Bir mikrofon bağlayıp yeniden deneyin.' },
  blocked: { title: 'Mikrofon açılamadı', message: 'Mikrofonu başka bir uygulama kullanıyor olabilir. Onu kapatıp yeniden deneyin.' },
  silent: { title: 'Konuşma duyulmadı', message: 'Mikrofonunuzu denetleyip yeniden deneyin.' },
  lost: { title: 'Kayıt alınamadı', message: 'Mikrofonunuzu denetleyip yeniden konuşun.' },
  failed: { title: 'Ses yazıya çevrilemedi' }
});
const OPEN_FAILURES = Object.freeze({ NotAllowedError: 'denied', SecurityError: 'denied', NotFoundError: 'missing' });

const TOO_LARGE = 'Kayıt, sunucunun kabul ettiği boyutu aşıyor. Daha kısa konuşun ya da sistem yöneticinize bildirin.';

/** Ret durumu geldiği hâlde gövdesi okunamayan yanıtın kodları. */
const UNREAD_CODES = new Set(['REQUEST_TIMEOUT', 'NETWORK']);

/**
 * Aynı kaydı yeniden göndermek sonucu değiştirebilir mi? Önce sunucunun bu yanıt için bildirdiği geçerlidir. Katalog dışı
 * yanıtta isteği reddeden 4xx (oturum, vekil) ve isteği hiç göndermeyen oturum denetimi değişmez. Gövdesi okunamayan 400
 * yolda yarım kalmış bir yükleme de olabilir; nedeni bilinmeyen kayıt silinmez.
 */
function canRetry({ code, error, httpStatus = 0 }) {
  if (isAiErrorCode(code)) return error?.details?.retryable ?? aiErrorDefinition(code).retryable;
  if (code === 'UNAUTHORIZED') return false;
  if (httpStatus === 400 && UNREAD_CODES.has(code)) return true;
  return httpStatus < 400 || httpStatus >= 500 || httpStatus === 408 || httpStatus === 429;
}

/** Kayıt yalnızca yeniden denemek işe yarayacaksa tutulur ve bu söylenir: yeniden denemek yeniden konuşmak değildir. */
function sendProblem(result) {
  // Kayıt yoldaki vekilde, Rota sunucusunda ya da konuşma hizmetinin kendisinde büyük bulunmuş olabilir.
  const { providerStatus, reason } = result.error?.details || {};
  const tooLarge = result.httpStatus === 413 || providerStatus === 413 || reason === 'BODY_TOO_LARGE';
  const message = tooLarge ? TOO_LARGE : aiFailureMessage(result);
  return canRetry(result) ? { message: `${message} Kaydınız duruyor.` } : { message, final: true };
}

/**
 * Sesle yazmanın yaşam döngüsü: izin → kayıt → yazıya çevirme → metin. Kayıt yalnızca bellektedir; başarıda, yeni
 * kayıtta ve kapanışta bırakılır, yalnızca çeviri başarısız olursa yeniden denemek için tutulur.
 *
 * Ses düzeyi her karede `signal` nesnesine yazılır; aboneler yalnızca evre ya da yazılan durum değişince uyarılır.
 * `turn`, kapatılmış ya da yenilenmiş bir denemenin geç gelen sonucunun uygulanmasını önler.
 */
export function createVoiceSession({ transcribe, onText, onClose, maxMs = SPEECH_INPUT.maxRecordingMs }) {
  const listeners = new Set();
  let state = { phase: 'requesting', problem: null, heard: 'listening' };
  let input = null;
  let wav = null;
  let request = null;
  let turn = 0;
  // Kapanış geçişi sürerken düğmeler ekrandadır; kapatılmış oturum onlarla yeniden başlamaz.
  let open = false;
  let frame = 0;
  let timer = 0;
  const session = { signal: createSignal(), maxMs };
  const update = (next) => {
    state = { ...state, ...next };
    listeners.forEach((listener) => listener());
  };
  const stopListening = () => {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
  };
  const release = () => {
    stopListening();
    input?.close();
    input = null;
    request?.abort();
    request = null;
  };
  const fail = (code, detail) => {
    release();
    const problem = { ...PROBLEMS[code], ...detail };
    if (problem.final) wav = null;
    update({ phase: 'error', problem });
  };

  async function send(own) {
    update({ phase: 'processing', problem: null });
    request = new AbortController();
    const result = await transcribe(wav, { signal: request.signal }).catch(() => ({ ok: false }));
    if (own !== turn) return;
    if (!result.ok) {
      fail('failed', sendProblem(result));
      return;
    }
    wav = null;
    if (!result.text) {
      fail('silent');
      return;
    }
    request = null;
    onText(result.text);
    update({ phase: 'completed' });
    timer = setTimeout(onClose, COMPLETED_MS);
  }

  session.subscribe = (listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  session.getState = () => state;

  session.start = async () => {
    const own = ++turn;
    open = true;
    release();
    wav = null;
    session.signal = createSignal();
    update({ phase: 'requesting', problem: null, heard: 'listening' });
    if (!canRecord()) {
      fail('unsupported');
      return;
    }
    let opened;
    let begin = Infinity;
    const expire = () => {
      // Son kare sınırdan önce çizilmiş olabilir; süre ve iz sınırda biter.
      advanceSignal(session.signal, 0, maxMs);
      void session.finish();
    };
    try {
      opened = await openRecorder({
        onEnded: () => { if (own === turn) void session.finish(); },
        onPart: () => { if (own === turn && performance.now() - begin >= maxMs) expire(); }
      });
    } catch (error) {
      if (own === turn) fail(OPEN_FAILURES[error?.name] || 'blocked');
      return;
    }
    if (own !== turn) {
      opened.close();
      return;
    }
    input = opened;
    begin = performance.now();
    timer = setTimeout(expire, maxMs);
    const listen = () => {
      const elapsed = performance.now() - begin;
      // Gecikmiş zamanlayıcıdan önce gelen kare sınırın ötesini göstermez; kayıt orada biter.
      if (elapsed >= maxMs) {
        expire();
        return;
      }
      advanceSignal(session.signal, opened.read(), elapsed);
      const heard = hearing(session.signal);
      if (heard !== state.heard) update({ heard });
      frame = requestAnimationFrame(listen);
    };
    update({ phase: 'recording' });
    listen();
  };

  session.finish = async () => {
    if (!open || state.phase !== 'recording') return;
    const own = ++turn;
    stopListening();
    update({ phase: 'processing' });
    let prepared;
    try {
      const recording = await input.stop();
      if (own !== turn) return;
      prepared = await speechWav(recording);
    } catch {
      if (own === turn) fail('lost');
      return;
    }
    if (own !== turn) return;
    input = null;
    if (!prepared) {
      fail('silent');
      return;
    }
    wav = prepared;
    await send(own);
  };

  /** Kayıt duruyorsa onu yeniden gönderir, yoksa baştan kaydeder. */
  session.retry = async () => {
    if (open && state.phase === 'error') await (wav ? send(++turn) : session.start());
  };

  /** Mikrofonu bırakır, süren isteği keser ve kaydı siler. */
  session.dispose = () => {
    turn += 1;
    open = false;
    release();
    wav = null;
  };
  return session;
}
