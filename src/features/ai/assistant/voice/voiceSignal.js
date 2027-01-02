/**
 * Mikrofon sinyalinin ölçüsü. Görünümlerin hepsi bu tek nesneyi okur; sinyal her karede değişir ama React'i yeniden çizdirmez.
 */
export const BUCKET_MS = 50;
const QUIET_DB = -52;
const LOUD_DB = -14;
/** Bu düzeyin altı konuşma sayılmaz. */
export const SPEECH_LEVEL = 0.16;
/** Bundan kısa ses konuşma değildir: fare tıklaması, öksürük, masaya çarpma. */
export const MIN_SPEECH_MS = 200;
/** Ses gelmediği söylenmeden önce beklenen süre: hiç konuşulmadıysa kısa, konuştuktan sonra düşünme payıyla uzundur. */
const SILENT_AFTER_MS = Object.freeze({ start: 2500, speech: 10_000 });
const PAUSED_AFTER_MS = 4000;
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
  return { level: 0, trace: 0, elapsed: 0, history: [], quietMs: 0, voicedMs: 0, spoken: false, speechMs: 0, strength: 0 };
}

/**
 * Yeni ölçümü sinyale işler: yükselişi hızlı, düşüşü yavaş izler. `null` ölçüm yok demektir; iz düz kalır ama sessizlik
 * sayılmaz. Sessizlik de yalnızca ölçülen süredir: sekme arkadayken geçen zaman ona eklenmez. Sessizliği konuşma bitirir,
 * tıklamalar bitirmez: `voicedMs` seste artar, sessizlikte yarı hızla iner. Böylece kesik konuşma birikir, seyrek tıklama birikmez.
 */
export function advanceSignal(signal, measured, elapsed) {
  const raw = measured ?? 0;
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
    signal.voicedMs = Math.min(MIN_SPEECH_MS, signal.voicedMs + step);
    if (signal.voicedMs >= MIN_SPEECH_MS) {
      signal.spoken = true;
      signal.quietMs = 0;
    }
    // Başta gerçek ortalama, sonra son konuşmanın ağırlıklı ortalaması; ekranın yenileme hızına bağlı değildir.
    signal.speechMs += step;
    signal.strength += (raw - signal.strength) * Math.min(1, Math.max(step / STRENGTH_MS, step / (signal.speechMs || 1)));
  } else if (measured !== null) {
    signal.quietMs += step;
    signal.voicedMs = Math.max(0, signal.voicedMs - step / 2);
  }
}

/** Kullanıcıya yazılan durum: konuşma duyuluyor mu, ses düzeyi yeterli mi? */
export function hearing(signal) {
  if (signal.quietMs > (signal.spoken ? SILENT_AFTER_MS.speech : SILENT_AFTER_MS.start)) return 'silent';
  if (signal.quietMs > PAUSED_AFTER_MS) return 'paused';
  if (signal.speechMs < JUDGE_AFTER_MS) return 'listening';
  if (signal.strength < GOOD_RANGE[0] * 0.8) return 'faint';
  return signal.strength > GOOD_RANGE[1] ? 'loud' : 'listening';
}
