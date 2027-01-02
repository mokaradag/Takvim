/**
 * Rehberli turun sayfadaki yer işaretleri.
 *
 * Tur, bir denetimi sınıfından ya da yazısından değil `data-tour` adından bulur;
 * görünüm değişince adım kopmaz. Yol `>` ile iç içe yazılır, `:` bir örneği
 * seçer: `liste.tablo > sutun:durum > sutun.suz`. `|` ile ayrılan yollardan ilk görünen kullanılır.
 */
const PART = /^([a-z][\w.-]*)(?::([\w-]+))?$/;

export function anchorSelectors(path) {
  return path.split('>').map((piece) => {
    const match = PART.exec(piece.trim());
    if (!match) throw new Error(`Geçersiz tur işareti: ${path}`);
    const [, name, key] = match;
    return `[data-tour~="${name}"]${key ? `:is([data-tour-key="${key}"], [data-column="${key}"])` : ''}`;
  });
}

// Kapalı `<details>` içeriğinin kutusu vardır ama çizilmez; bunu yalnız `checkVisibility` bilir.
const shown = (element) => element.getClientRects().length > 0
  && !element.closest('[hidden], [inert]')
  && (element.checkVisibility?.({ visibilityProperty: true }) ?? getComputedStyle(element).visibility !== 'hidden');

function findAll(path) {
  let scopes = [document];
  for (const selector of anchorSelectors(path)) scopes = scopes.flatMap((scope) => [...scope.querySelectorAll(selector)]);
  return scopes.filter(shown);
}

/** Yolun gösterdiği çizilmiş öğeler, sayfadaki sırayla. */
export function findAnchors(path) {
  for (const choice of path.split('|')) {
    const elements = findAll(choice);
    if (elements.length) return elements;
  }
  return [];
}

/** Yolun gösterdiği ilk öğe; yoksa `null`. */
export const findAnchor = (path) => findAnchors(path)[0] ?? null;

/** İşaret sayfaya gelene dek bekler. Süre dolarsa ya da adımdan ayrılınırsa `null` döner. */
export function waitForAnchor(path, { signal, timeout = 2500 } = {}) {
  const now = findAnchor(path);
  if (now || signal?.aborted) return Promise.resolve(signal?.aborted ? null : now);
  return new Promise((resolve) => {
    const finish = (element) => {
      observer.disconnect();
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
      resolve(element);
    };
    const cancel = () => finish(null);
    const observer = new MutationObserver(() => {
      const element = findAnchor(path);
      if (element) finish(element);
    });
    const timer = Number.isFinite(timeout) ? setTimeout(cancel, timeout) : undefined;
    signal?.addEventListener('abort', cancel);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'open', 'style', 'class'] });
  });
}

/** Öğeyi ya da onu taşıyan bir yüzeyi yerinden oynatan, sonu olan bir hareket sürüyor mu? */
function moving(element) {
  for (let node = element; node; node = node.parentElement) {
    if (node.getAnimations?.().some((motion) => motion.playState === 'running' && motion.effect?.getComputedTiming().endTime !== Infinity)) return true;
  }
  return false;
}

/** Açılış hareketi bitene, yani yeri iki kare boyunca değişmeyene dek bekler. */
export function settle(element, { signal, frames = 40 } = {}) {
  return new Promise((resolve) => {
    let last = '';
    let still = 0;
    const look = (left) => {
      if (signal?.aborted || !left || !element.isConnected) { resolve(); return; }
      const { left: x, top: y, width, height } = element.getBoundingClientRect();
      const next = [x, y, width, height].map(Math.round).join();
      still = next === last && !moving(element) ? still + 1 : 0;
      last = next;
      if (still >= 2) resolve();
      else requestAnimationFrame(() => look(left - 1));
    };
    look(frames);
  });
}

// Tur yalnızca bir şey AÇAN denetime basar: menü, pencere, sekme. Kaydeden, silen ya da gönderen bir düğme
// yanlışlıkla işaretlense bile basılmaz.
const OPENER = 'summary, [role="tab"], [aria-haspopup]:not([aria-haspopup="false"]), [aria-expanded], [data-tour-open]';

function isOpen(element) {
  if (element.matches('summary')) return element.parentElement.open;
  if (element.matches('[role="tab"]')) return element.getAttribute('aria-selected') === 'true';
  // Satır seçimi görünümdür, kayıt değildir; seçim toplu işlem şeridini açar.
  if (element.matches('input[type="checkbox"]')) return element.checked;
  return element.getAttribute('aria-expanded') === 'true' || (element.hasAttribute('data-tour-open') && element.getAttribute('aria-pressed') === 'true');
}

/** Açılan pencere Kapat ile, açma düğmesi basılı kalan yüzey aynı düğmeyle, menü dışına basılınca kapanır. */
function closeSurface(element, before) {
  const opened = findAll('pencere.kapat').find((button) => !before.includes(button));
  if (opened) opened.click();
  else if (element.matches('summary, input, [aria-expanded], [aria-pressed]')) { if (element.isConnected && isOpen(element)) element.click(); }
  else document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
}

// Birbirinin yerine geçen seçenekler: kapatmak, önceki seçeneğe dönmektir.
const chosen = (element) => (element.matches('[role="tab"]') ? element.closest('[role="tablist"]')?.querySelector('[role="tab"][aria-selected="true"]')
  : element.dataset.tourOpen === 'secenek' ? element.closest('[role="group"]')?.querySelector('[aria-pressed="true"]') : null);

/**
 * Gerçek menüyü, pencereyi ya da sekmeyi açar. `data-tour-open` bir işaret adıysa geri dönüş o düğmeyledir.
 * @returns {null | (() => void)} tur açtıysa eski hâline döndüren işlev; zaten açıksa ya da açılamıyorsa `null`
 */
export function openAnchor(element) {
  if (!element?.matches(OPENER) || element.matches(':disabled, [aria-disabled="true"]') || isOpen(element)) return null;
  const before = chosen(element);
  const windows = findAll('pencere.kapat');
  const way = before ? '' : element.dataset.tourOpen;
  element.click();
  return () => {
    if (before) { if (before.isConnected) before.click(); }
    // Geri dönüş düğmesi dar ekranda kapalı menüde durabilir; görünürlüğü aranmaz.
    else if (way) document.querySelector(`[data-tour~="${way}"]`)?.click();
    else closeSurface(element, windows);
  };
}
