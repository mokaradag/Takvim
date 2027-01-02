/**
 * Mikrofon ve kaydedicinin belirlenimci ikizi. Uygulamanın gerçek kayıt kodu çalışır; yalnızca tarayıcının ses
 * arayüzleri (getUserMedia, MediaRecorder, AudioContext, OfflineAudioContext) değiştirilir. Sınama bitince geri alınır.
 */
import { konusmaOrnekleri } from './konusmaKaydi.mjs';

export function sahteMikrofon(t, { hata = null, kanallar = [konusmaOrnekleri(2000, { bas: 400, son: 1600 })], duzey = 0.2, coz = null, baglam = 'running' } = {}) {
  const mikrofon = { hata, kanallar, duzey, coz, baglam, akislar: [], acikBaglam: 0, kaydediciler: [], izinBekler: null };
  /** Açık (bırakılmamış) mikrofon izi sayısı. */
  mikrofon.acik = () => mikrofon.akislar.flat().filter((iz) => !iz.durdu).length;
  /** Kullanıcının mikrofonu kayıt sürerken çıkarması. */
  mikrofon.cikar = () => mikrofon.kaydediciler.at(-1).stop();

  /** Kaydedicinin kendi hatası: önce `error`, sonra eldeki ses ve `stop` gelir. */
  mikrofon.bozul = () => { mikrofon.kaydediciler.at(-1).bildir('error'); mikrofon.kaydediciler.at(-1).stop(); };
  /** Kayıt sürerken gelen ara ses parçası. */
  mikrofon.parca = () => mikrofon.kaydediciler.at(-1).bildir('dataavailable', { data: new Blob(['ses']) });

  const navigator = {
    mediaDevices: {
      async getUserMedia(istek) {
        mikrofon.istek = istek;
        await mikrofon.izinBekler;
        if (mikrofon.hata) throw Object.assign(new Error('mikrofon açılamadı'), { name: mikrofon.hata });
        const izler = [{ durdu: false, stop() { this.durdu = true; } }];
        mikrofon.akislar.push(izler);
        return { getTracks: () => izler };
      }
    }
  };
  class AudioContext {
    constructor() { mikrofon.acikBaglam += 1; }
    get state() { return mikrofon.baglam; }
    async resume() {}
    async close() { mikrofon.acikBaglam -= 1; }
    createAnalyser() { return { fftSize: 1024, getFloatTimeDomainData: (samples) => samples.fill(mikrofon.duzey) }; }
    createMediaStreamSource() { return { connect() {} }; }
  }
  class MediaRecorder {
    state = 'inactive';
    mimeType = 'audio/webm;codecs=opus';
    dinleyenler = [];
    constructor() { mikrofon.kaydediciler.push(this); }
    addEventListener(tur, dinleyen) { this.dinleyenler.push([tur, dinleyen]); }
    bildir(tur, olay = {}) { for (const [ad, dinleyen] of this.dinleyenler) if (ad === tur) dinleyen(olay); }
    start(aralik) { this.state = 'recording'; this.aralik = aralik; }
    stop() {
      if (this.state === 'inactive') throw new Error('kayıt zaten durmuş');
      this.state = 'inactive';
      queueMicrotask(() => {
        this.bildir('dataavailable', { data: new Blob(['ses']) });
        this.bildir('stop');
      });
    }
  }
  class OfflineAudioContext {
    constructor(_kanal, _uzunluk, hiz) { mikrofon.hiz = hiz; }
    async decodeAudioData(bytes) {
      if (mikrofon.coz) return mikrofon.coz(bytes);
      return { numberOfChannels: mikrofon.kanallar.length, getChannelData: (index) => Float32Array.from(mikrofon.kanallar[index]) };
    }
  }
  class ResizeObserver { observe() {} disconnect() {} }

  const onceki = new Map();
  for (const [ad, deger] of Object.entries({ navigator, AudioContext, MediaRecorder, OfflineAudioContext, ResizeObserver })) {
    onceki.set(ad, Object.getOwnPropertyDescriptor(globalThis, ad));
    Object.defineProperty(globalThis, ad, { configurable: true, writable: true, value: deger });
  }
  t.after(() => {
    for (const [ad, tanim] of onceki) {
      if (tanim) Object.defineProperty(globalThis, ad, tanim);
      else delete globalThis[ad];
    }
  });
  return mikrofon;
}
