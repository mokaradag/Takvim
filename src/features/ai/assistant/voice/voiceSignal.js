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
/** Ses düzeyi ancak bu kadar konuşma duyulunca yargılanır: ilk hecenin başı ya da bir nefes kısık ses değildir. */
const JUDGE_AFTER_MS = 500;
const STRENGTH_MS = 800;

/** Örneklerin ortalama gücünü 0–1 arası düzeye çevirir. */
export function levelOf(samples) {
  let sum = 0;
  for (let index = 0; index < samples.length; index += 1) sum += samples[index] * samples[index];
  const decibels = 20 * Math.log10(Math.sqrt(sum / samples.length) + 1e-7);
  return Math.min(1, Math.max(0, (decibels - QUIET_DB) / (LOUD_DB - QUIET_DB)));
}

export function createSignal() {
  return { level: 0, trace: 0, elapsed: 0, history: [], spoken: false, lastSpeechAt: 0, speechMs: 0, strength: 0 };
}

/** Yeni ölçümü sinyale işler: yükselişi hızlı, düşüşü yavaş izler. */
export function advanceSignal(signal, raw, elapsed) {
  const step = Math.min(BUCKET_MS, Math.max(0, elapsed - signal.elapsed));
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
    // Başta gerçek ortalama, sonra son konuşmanın ağırlıklı ortalaması; ekranın yenileme hızına bağlı değildir.
    signal.speechMs += step;
    signal.strength += (raw - signal.strength) * Math.min(1, Math.max(step / STRENGTH_MS, step / (signal.speechMs || 1)));
  }
}

/** Kullanıcıya yazılan durum: konuşma duyuluyor mu, ses düzeyi yeterli mi? */
export function hearing(signal) {
  if (signal.elapsed - signal.lastSpeechAt > (signal.spoken ? 4000 : 2500)) return signal.spoken ? 'paused' : 'silent';
  if (signal.speechMs < JUDGE_AFTER_MS) return 'listening';
  if (signal.strength < GOOD_RANGE[0] * 0.8) return 'faint';
  return signal.strength > GOOD_RANGE[1] ? 'loud' : 'listening';
}
