/**
 * Rehberli turun sayfadaki yer işaretleri.
 *
 * Tur, bir denetimi sınıfından ya da yazısından değil `data-tour` adından bulur;
 * görünüm değişince adım kopmaz. Yol `>` ile iç içe yazılır, `:` bir örneği
 * seçer: `liste.tablo > sutun:durum > sutun.suz`.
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

/** Yolun gösterdiği ilk görünür öğe; yoksa `null`. */
export function findAnchor(path, root = document) {
  let scopes = [root];
  for (const selector of anchorSelectors(path)) scopes = scopes.flatMap((scope) => [...scope.querySelectorAll(selector)]);
  return scopes.find(shown) ?? null;
}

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

/** Açılış hareketi bitene, yani yeri iki kare boyunca değişmeyene dek bekler. */
export function settle(element, { signal, frames = 40 } = {}) {
  return new Promise((resolve) => {
    let last = '';
    let still = 0;
    const look = (left) => {
      if (signal?.aborted || !left || !element.isConnected) { resolve(); return; }
      const { left: x, top: y, width, height } = element.getBoundingClientRect();
      const next = [x, y, width, height].map(Math.round).join();
      still = next === last ? still + 1 : 0;
      last = next;
      if (still >= 2) resolve();
      else requestAnimationFrame(() => look(left - 1));
    };
    look(frames);
  });
}

// Tur yalnızca bir şey AÇAN denetime basar. Kaydeden, silen ya da gönderen
// bir düğme yanlışlıkla işaretlense bile basılmaz.
const OPENER = 'summary, [aria-haspopup]:not([aria-haspopup="false"]), [aria-expanded], [data-tour-open]';

function isOpen(element) {
  if (element.matches('summary')) return element.parentElement.open;
  // Satır seçimi görünümdür, kayıt değildir; seçim toplu işlem şeridini açar.
  if (element.matches('input[type="checkbox"]')) return element.checked;
  return element.getAttribute('aria-expanded') === 'true';
}

/**
 * Gerçek menüyü ya da pencereyi açar.
 * @returns {null | (() => void)} tur açtıysa kapatan işlev; zaten açıksa ya da açılamıyorsa `null`
 */
export function openAnchor(element) {
  if (!element?.matches(OPENER) || element.matches(':disabled, [aria-disabled="true"]') || isOpen(element)) return null;
  element.click();
  return () => {
    if (element.isConnected && isOpen(element)) element.click();
    // Açık olduğunu bildirmeyen düğmenin penceresi, kendi Kapat düğmesiyle kapanır.
    else if (element.hasAttribute('data-tour-open') && !element.matches('input')) findAnchor('pencere.kapat')?.click();
  };
}
