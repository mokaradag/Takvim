import { appZoom } from '../lib/zoom.js';

/**
 * Açılan yüzeyin sığacağı alan, yazı ölçeğinden arındırılmış. Rehberli tur sürerken
 * anlatım bandı alt kenarı kaplar; panel onun arkasına açılmaz.
 */
export function overlayViewport(zoom = appZoom()) {
  const band = parseFloat(document.body.style.getPropertyValue('--tour-band')) || 0;
  return { width: window.innerWidth / zoom, height: window.innerHeight / zoom - band };
}

/**
 * Üst katman ölçümü.
 *
 * Yerleşim hesabı kutunun DOĞAL ölçüsünü ister. Önceki yerleşim aynı öğeye
 * `max-height`/`max-width` uyguladığı için sonraki `getBoundingClientRect()`
 * çağrısı KIRPILMIŞ ölçüyü döndürür: kutu bir kez daraldıktan sonra yer açılsa
 * bile bir daha büyüyemez (kısa süzgeç kipinden uzun kipe geçildiğinde denetimler
 * kırpık kalırdı). Bu yüzden ölçüm sırasında sınırlar geçici olarak kaldırılır.
 *
 * @param {HTMLElement|null} element
 * @returns {{width:number, height:number}|null}
 */
export function measureNaturalRect(element) {
  if (!element || typeof element.getBoundingClientRect !== 'function') return null;
  const style = element.style;
  const previousMaxHeight = style?.maxHeight ?? '';
  const previousMaxWidth = style?.maxWidth ?? '';
  if (style) {
    style.maxHeight = 'none';
    style.maxWidth = 'none';
  }
  const rect = element.getBoundingClientRect();
  if (style) {
    style.maxHeight = previousMaxHeight;
    style.maxWidth = previousMaxWidth;
  }
  return { width: rect.width, height: rect.height };
}

function createsFixedContainingBlock(style) {
  return [style.transform, style.translate, style.rotate, style.scale, style.perspective, style.filter, style.backdropFilter]
    .some(value => value && value !== 'none')
    || /\b(?:layout|paint|strict|content)\b/u.test(style.contain)
    || /\b(?:transform|translate|rotate|scale|perspective|filter|backdrop-filter|contain)\b/u.test(style.willChange)
    || style.contentVisibility === 'auto';
}

function scrollportBounds(node) {
  const rect = node.getBoundingClientRect();
  const scaleX = node.offsetWidth ? rect.width / node.offsetWidth : 1;
  const scaleY = node.offsetHeight ? rect.height / node.offsetHeight : 1;
  const left = rect.left + node.clientLeft * scaleX;
  const top = rect.top + node.clientTop * scaleY;
  return {
    left, top,
    right: node.offsetWidth ? left + node.clientWidth * scaleX : rect.right,
    bottom: node.offsetHeight ? top + node.clientHeight * scaleY : rect.bottom
  };
}

/**
 * Öğe pencerede ve onu kırpan bütün kaydırma kaplarında en az kısmen görünür mü? Boyutsuz (çizilmemiş) öğe görünür sayılmaz.
 */
export function anchorVisible(element) {
  if (!element?.isConnected) return false;
  const rect = element.getBoundingClientRect();
  if (!rect.width && !rect.height) return false;
  let top = Math.max(rect.top, 0);
  let left = Math.max(rect.left, 0);
  let bottom = Math.min(rect.bottom, window.innerHeight);
  let right = Math.min(rect.right, window.innerWidth);
  const clips = (value) => value === 'auto' || value === 'scroll' || value === 'hidden' || value === 'clip';
  let outsideFixed = window.getComputedStyle(element).position === 'fixed';
  for (let node = element.parentElement; node && node !== document.body && node !== document.documentElement; node = node.parentElement) {
    const style = window.getComputedStyle(node);
    if (style.display === 'contents' || (outsideFixed && !createsFixedContainingBlock(style))) continue;
    outsideFixed = style.position === 'fixed';
    const clipY = clips(style.overflowY);
    const clipX = clips(style.overflowX);
    if (!clipY && !clipX) continue;
    const clip = scrollportBounds(node);
    if (clipY) {
      top = Math.max(top, clip.top);
      bottom = Math.min(bottom, clip.bottom);
    }
    if (clipX) {
      left = Math.max(left, clip.left);
      right = Math.min(right, clip.right);
    }
  }
  return bottom > top && right > left;
}
