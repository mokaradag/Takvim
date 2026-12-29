// Yazı boyutu denetiminin body zoom ile belirlediği etkin uygulama yakınlaştırması.
// İpucu ve açılır konumu imleç ve dikdörtgen koordinatını bu değere böler;
// böylece metin büyürken sabit katman imlecin yanında kalır.
export function appZoom() {
  if (typeof document === 'undefined') return 1;
  const rawZoom = document.body?.style?.zoom;
  const parsedZoom = parseFloat(rawZoom);
  if (!Number.isFinite(parsedZoom) || parsedZoom <= 0) return 1;
  return typeof rawZoom === 'string' && rawZoom.trim().endsWith('%')
    ? parsedZoom / 100
    : parsedZoom;
}

/** Boyut gözlemcisi yoksa yalnız açık bileşenin yerleşimini değiştiren kapları izle. */
export function watchLayoutFallback(node, measure) {
  const changes = typeof MutationObserver === 'function' ? new MutationObserver(measure) : null;
  const shell = node.closest('.app');
  const body = node.closest('.main-body');
  const attributes = { attributes: true, attributeFilter: ['class', 'style'] };
  if (body) changes?.observe(body, { ...attributes, childList: true });
  if (shell) changes?.observe(shell, attributes);
  changes?.observe(document.body, attributes);
  const settled = event => { if (event.target === shell || event.target === body) measure(); };
  shell?.addEventListener('transitionend', settled);
  window.addEventListener('resize', measure);
  return () => {
    changes?.disconnect();
    shell?.removeEventListener('transitionend', settled);
    window.removeEventListener('resize', measure);
  };
}
