/**
 * Mikrofon sinyalinin ölçüsü. Görünümlerin hepsi bu tek nesneyi okur; sinyal her karede değişir ama React'i yeniden çizdirmez.
 */
export const BUCKET_MS = 50;
const QUIET_DB = -52;
const LOUD_DB = -14;
/** Bu düzeyin altı konuşma sayılmaz. */
export const SPEECH_LEVEL = 0.16;
/** İyi duyulan aralık: altı kısık, üstü yüksektir. */
export const GOOD_RANGE = Object.freeze([0.42, 0.93]);

/** Örneklerin ortalama gücünü 0–1 arası düzeye çevirir. */
export function levelOf(samples) {
  let sum = 0;
  for (let index = 0; index < samples.length; index += 1) sum += samples[index] * samples[index];
  const decibels = 20 * Math.log10(Math.sqrt(sum / samples.length) + 1e-7);
  return Math.min(1, Math.max(0, (decibels - QUIET_DB) / (LOUD_DB - QUIET_DB)));
}

export function createSignal() {
  return { level: 0, trace: 0, elapsed: 0, history: [], spoken: false, lastSpeechAt: 0, strength: 0 };
}

/** Yeni ölçümü sinyale işler: yükselişi hızlı, düşüşü yavaş izler. */
export function advanceSignal(signal, raw, elapsed) {
  signal.level += (raw - signal.level) * (raw > signal.level ? 0.5 : 0.14);
  const bucket = Math.floor(elapsed / BUCKET_MS);
  // Sekme arkadayken geçen süre sessizlik olarak doldurulur; iz zamanla hizalı kalır.
  while (signal.history.length < bucket) signal.history.push(0);
  // İz hecelerin iniş çıkışını korur; anlık göstergeler daha sakin olan `level` değerini kullanır.
  signal.trace += (raw - signal.trace) * 0.75;
  signal.history[bucket] = signal.history[bucket] ? (signal.history[bucket] + signal.trace) / 2 : signal.trace;
  signal.elapsed = elapsed;
  if (raw > SPEECH_LEVEL) {
    signal.spoken = true;
    signal.lastSpeechAt = elapsed;
    signal.strength = signal.strength ? signal.strength + (raw - signal.strength) * 0.02 : raw;
  }
}

/** Kullanıcıya yazılan durum: konuşma duyuluyor mu, ses düzeyi yeterli mi? */
export function hearing(signal) {
  if (signal.elapsed - signal.lastSpeechAt > (signal.spoken ? 4000 : 2500)) return signal.spoken ? 'paused' : 'silent';
  if (!signal.spoken) return 'listening';
  if (signal.strength < GOOD_RANGE[0] * 0.8) return 'faint';
  return signal.strength > GOOD_RANGE[1] ? 'loud' : 'listening';
}
