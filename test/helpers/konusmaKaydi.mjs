/** Sesle yazma sınamalarının belirlenimci ses kaydı: sessizlik içinde konuşma benzeri, genliği değişen bir ton. */
import { encodeSpeechWav, SPEECH_INPUT } from '../../src/domain/ai/speechInput.js';

/** `bas`–`son` (ms) arası sesli, kalanı sessiz örnekler. */
export function konusmaOrnekleri(sureMs, { bas = 0, son = sureMs, genlik = 0.4 } = {}) {
  const oran = SPEECH_INPUT.sampleRate / 1000;
  return Float32Array.from({ length: Math.round(sureMs * oran) }, (_, index) => {
    const ms = index / oran;
    return ms >= bas && ms < son ? genlik * Math.sin(index * 0.11) * (0.6 + 0.4 * Math.sin(ms / 90)) : 0;
  });
}

export const konusmaWav = (sureMs = 1500, secenekler) => new Uint8Array(encodeSpeechWav(konusmaOrnekleri(sureMs, secenekler)));
