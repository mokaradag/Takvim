/**
 * Sesle yazmanın tarayıcı ile sunucu arasındaki TEK ses sözleşmesi: 16 kHz, tek kanal, 16 bit PCM WAV.
 *
 * Tarayıcı kaydı `encodeSpeechWav` ile bu biçime çevirir; sunucu `inspectSpeechWav` ile yalnızca bu biçimi kabul eder.
 * Sınırlar iki tarafta da buradan okunur, ama bağlayıcı olan sunucunun denetimidir.
 */
export const SPEECH_INPUT = Object.freeze({
  mediaType: 'audio/wav',
  sampleRate: 16_000,
  maxRecordingMs: 120_000,
  /** Kaydı bitiren zamanlayıcı ile kaydedicinin durması arasındaki pay. */
  graceMs: 2_000,
  /** Bundan kısa ses bir sözcük taşıyamaz. */
  minAudioMs: 100,
  /** En uzun kaydın dökümü bu uzunluğu aşamaz; aşan yanıt modelin kendini yinelemesidir. */
  maxTranscriptChars: 8_000
});

const HEADER_BYTES = 44;
const SAMPLE_BYTES = 2;
const BYTES_PER_SECOND = SPEECH_INPUT.sampleRate * SAMPLE_BYTES;

/** En uzun kaydın bayt karşılığı (yaklaşık 3,9 MB). */
export const SPEECH_MAX_BYTES = HEADER_BYTES + BYTES_PER_SECOND * (SPEECH_INPUT.maxRecordingMs + SPEECH_INPUT.graceMs) / 1000;

const ASCII = Object.freeze({ RIFF: 0x52494646, WAVE: 0x57415645, FMT: 0x666d7420, DATA: 0x64617461 });

/** Ses örneklerini (−1…1) WAV dosyasına çevirir; en uzun kaydı aşan bölüm alınmaz. */
export function encodeSpeechWav(samples) {
  const count = Math.min(samples.length, (SPEECH_MAX_BYTES - HEADER_BYTES) / SAMPLE_BYTES);
  const size = count * SAMPLE_BYTES;
  const view = new DataView(new ArrayBuffer(HEADER_BYTES + size));
  view.setUint32(0, ASCII.RIFF);
  view.setUint32(4, HEADER_BYTES - 8 + size, true);
  view.setUint32(8, ASCII.WAVE);
  view.setUint32(12, ASCII.FMT);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, SPEECH_INPUT.sampleRate, true);
  view.setUint32(28, BYTES_PER_SECOND, true);
  view.setUint16(32, SAMPLE_BYTES, true);
  view.setUint16(34, SAMPLE_BYTES * 8, true);
  view.setUint32(36, ASCII.DATA);
  view.setUint32(40, size, true);
  for (let index = 0; index < count; index += 1) {
    const sample = Math.max(-1, Math.min(1, samples[index]));
    view.setInt16(HEADER_BYTES + index * SAMPLE_BYTES, Math.round(sample * 0x7fff), true);
  }
  return view.buffer;
}

/**
 * Gelen baytlar sözleşmedeki WAV dosyası mı? Başlık alan alan denetlenir ve bildirilen boyutlar gövdeyle birebir
 * tutmalıdır: başka kodlama, ek bölüm, kesik ya da fazlalıklı dosya modele gitmez. Süre başlıktan değil bayttan hesaplanır.
 */
export function inspectSpeechWav(bytes) {
  const invalid = (reason) => ({ ok: false, reason });
  if (bytes.byteLength <= HEADER_BYTES) return invalid('AUDIO_EMPTY');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const size = bytes.byteLength - HEADER_BYTES;
  const container = view.getUint32(0) === ASCII.RIFF && view.getUint32(8) === ASCII.WAVE
    && view.getUint32(12) === ASCII.FMT && view.getUint32(36) === ASCII.DATA;
  if (!container) return invalid('AUDIO_FORMAT');
  const encoding = view.getUint32(16, true) === 16 && view.getUint16(20, true) === 1 && view.getUint16(22, true) === 1
    && view.getUint32(24, true) === SPEECH_INPUT.sampleRate && view.getUint32(28, true) === BYTES_PER_SECOND
    && view.getUint16(32, true) === SAMPLE_BYTES && view.getUint16(34, true) === SAMPLE_BYTES * 8;
  if (!encoding) return invalid('AUDIO_ENCODING');
  if (size % SAMPLE_BYTES || view.getUint32(4, true) !== HEADER_BYTES - 8 + size || view.getUint32(40, true) !== size) {
    return invalid('AUDIO_TRUNCATED');
  }
  const durationMs = size / BYTES_PER_SECOND * 1000;
  if (durationMs < SPEECH_INPUT.minAudioMs) return invalid('AUDIO_TOO_SHORT');
  if (durationMs > SPEECH_INPUT.maxRecordingMs + SPEECH_INPUT.graceMs) return invalid('AUDIO_TOO_LONG');
  return { ok: true, durationMs };
}

/** Dökümü tek paragraf düz metne indirger: denetim imleri atılır, ardışık boşluklar birleşir. */
export function normalizeTranscript(text) {
  return String(text ?? '').normalize('NFC').replace(/[\s\p{Cc}]+/gu, ' ').trim();
}
