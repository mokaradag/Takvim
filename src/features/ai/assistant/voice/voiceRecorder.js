import { encodeSpeechWav, SPEECH_INPUT } from '../../../../domain/ai/speechInput.js';
import { BUCKET_MS, levelOf, MIN_SPEECH_MS, SPEECH_LEVEL } from './voiceSignal.js';

/** Kaydedicinin ses parçalarını verme aralığı. */
const PART_MS = 1000;
/** Baştaki ve sondaki sessizliğin üst düzeyi; konuşmanın çevresinde bırakılan pay. */
const EDGE_LEVEL = 0.05;
const EDGE_BUCKETS = 8;

/** Bu tarayıcı ve bağlantı ses kaydedebilir mi? Tarayıcılar mikrofonu yalnızca güvenli (https) sayfada açar. */
export function canRecord() {
  return Boolean(globalThis.navigator?.mediaDevices?.getUserMedia && globalThis.MediaRecorder && globalThis.AudioContext && globalThis.OfflineAudioContext);
}

/**
 * Mikrofonu açar ve kaydı başlatır. Ses yalnızca bu sekmenin belleğindedir. `onEnded`, mikrofon kayıt sürerken
 * kesilirse (ör. çıkarılan kulaklık) çağrılır; o ana kadarki ses `stop()` ile yine alınır. Kaydedicinin kendisi hata
 * verdiyse elde kalan ses eksik olabilir: `stop()` onu vermez, hata fırlatır. `onPart` her ses parçasında çağrılır:
 * arka plandaki sekmede geciken sayfa zamanlayıcısından bağımsız bir saattir.
 */
export async function openRecorder({ onEnded, onPart }) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true }
  });
  let context = null;
  const close = () => {
    stream.getTracks().forEach((track) => track.stop());
    context?.close().catch(() => {});
    context = null;
  };
  try {
    context = new AudioContext();
    // Düzey göstergesi askıda başlasa da kayıt sürer; sonucu beklenmez.
    context.resume().catch(() => {});
    const analyser = context.createAnalyser();
    analyser.fftSize = 1024;
    context.createMediaStreamSource(stream).connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    const recorder = new MediaRecorder(stream);
    const parts = [];
    recorder.addEventListener('dataavailable', ({ data }) => { parts.push(data); onPart(); });
    let failed = false;
    const ended = new Promise((resolve) => {
      recorder.addEventListener('stop', resolve, { once: true });
      recorder.addEventListener('error', () => { failed = true; resolve(); }, { once: true });
    });
    let stopping = false;
    void ended.then(() => { if (!stopping) onEnded(); });
    recorder.start(PART_MS);
    return {
      /** O andaki ses düzeyi (0–1); ses bağlamı askıdaysa çözümleyici yalnızca sıfır verir ve ölçüm yoktur (`null`). */
      read() {
        if (context?.state !== 'running') return null;
        analyser.getFloatTimeDomainData(samples);
        return levelOf(samples);
      },
      /** Kaydı bitirir, mikrofonu bırakır ve kaydın tamamını verir. */
      async stop() {
        stopping = true;
        if (recorder.state !== 'inactive') recorder.stop();
        await ended;
        close();
        if (failed) throw new Error('Kaydedici kaydı tamamlayamadı.');
        return new Blob(parts, { type: recorder.mimeType });
      },
      close() {
        stopping = true;
        close();
      }
    };
  } catch (error) {
    close();
    throw error;
  }
}

/** Baştaki ve sondaki sessizliği atar; içinde konuşma yoksa `null`. Sessiz kayıt modele gönderilmez: model ona söz uydurur. */
export function trimSilence(samples) {
  const size = SPEECH_INPUT.sampleRate * BUCKET_MS / 1000;
  let first = -1;
  let last = -1;
  let spoken = 0;
  for (let bucket = 0; bucket * size < samples.length; bucket += 1) {
    const level = levelOf(samples.subarray(bucket * size, (bucket + 1) * size));
    if (level > SPEECH_LEVEL) spoken += 1;
    if (level <= EDGE_LEVEL) continue;
    if (first < 0) first = bucket;
    last = bucket;
  }
  if (spoken * BUCKET_MS < MIN_SPEECH_MS) return null;
  return samples.subarray(Math.max(0, first - EDGE_BUCKETS) * size, (last + 1 + EDGE_BUCKETS) * size);
}

/** Tarayıcının kaydını sunucunun kabul ettiği tek biçime (16 kHz tek kanal WAV) çevirir; konuşma yoksa `null`. */
export async function speechWav(recording) {
  const decoder = new OfflineAudioContext(1, 1, SPEECH_INPUT.sampleRate);
  const audio = await decoder.decodeAudioData(await recording.arrayBuffer());
  const samples = audio.getChannelData(0);
  for (let channel = 1; channel < audio.numberOfChannels; channel += 1) {
    const other = audio.getChannelData(channel);
    for (let index = 0; index < samples.length; index += 1) samples[index] += (other[index] - samples[index]) / (channel + 1);
  }
  const speech = trimSilence(samples);
  return speech && encodeSpeechWav(speech);
}
