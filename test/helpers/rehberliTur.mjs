import { act } from 'react';
import './clientDomHarness.mjs';

/**
 * Rehberli tur öğenin kutusuna bakar; jsdom yerleşim hesaplamaz. Burada bağlı ve gizlenmemiş her öğeye bir kutu
 * verilir: kapsayan öğe pencerenin tamamıdır, anlatım bandı alttadır. `data-kutu="sol,üst,genişlik,yükseklik"`
 * yazan öğe o yerde durur.
 */
const { HTMLElement, SVGElement, HTMLCanvasElement } = window;
const yeri = (oge) => oge.dataset.kutu ?? (oge.matches('.tour-band') ? '0,600,1024,168' : oge.childElementCount ? '0,0,1024,768' : '100,100,300,60');
const kutu = (oge) => {
  const [left, top, width, height] = yeri(oge).split(',').map(Number);
  return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top };
};
const cizili = (oge) => oge.isConnected && !oge.closest('[hidden]');
HTMLElement.prototype.getBoundingClientRect = function getBoundingClientRect() { return cizili(this) ? kutu(this) : { left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 }; };
HTMLElement.prototype.getClientRects = function getClientRects() { return cizili(this) ? [kutu(this)] : []; };
SVGElement.prototype.getBoundingClientRect = HTMLElement.prototype.getBoundingClientRect;
Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get() { return cizili(this) ? kutu(this).height : 0; } });
HTMLElement.prototype.scrollIntoView = () => {};
HTMLCanvasElement.prototype.getContext = () => null;
document.elementsFromPoint = () => [];

// Gelmeyen işaret uygulamada saniyelerce beklenir; sınamada aynı sıra yirmide bir sürede işler.
const { setTimeout: bekleme } = globalThis;
globalThis.setTimeout = (islev, sure, ...ek) => bekleme(islev, sure >= 1500 ? sure / 20 : sure, ...ek);

export const { nextTour, default: GuidedTour } = await import('../../src/features/help/tour/GuidedTour.jsx');
export const { TourStage } = await import('../../src/features/help/tour/TourStage.jsx');

/** Koşul sağlanana dek React'i işleterek bekler; süre dolarsa `ad` ile düşer. */
export async function bekle(kosul, ad = 'koşul', sure = 4000) {
  const son = Date.now() + sure;
  for (;;) {
    const sonuc = kosul();
    if (sonuc) return sonuc;
    if (Date.now() > son) throw new Error(`Beklenen gelmedi: ${ad}`);
    await act(async () => { await new Promise((devam) => { setTimeout(devam, 15); }); });
  }
}
