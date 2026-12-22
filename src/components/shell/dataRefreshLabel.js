function parsedDate(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

// Saat (aynı gün) veya gün + saat; üst çubuk etiketi ve durum bildirimi paylaşır.
function refreshTimeText(date, now) {
  const time = new Intl.DateTimeFormat('tr-TR', { hour: '2-digit', minute: '2-digit' }).format(date);
  const sameDay = date.getFullYear() === now.getFullYear()
    && date.getMonth() === now.getMonth()
    && date.getDate() === now.getDate();
  if (sameDay) return time;
  const day = new Intl.DateTimeFormat('tr-TR', { day: '2-digit', month: '2-digit' }).format(date);
  return `${day} ${time}`;
}

/**
 * Üst çubuk etiketinin parçaları: önek dar alanda yalnız görsel olarak gizlenir,
 * zaman her genişlikte görünür kalır. Erişilebilir ad her zaman tam metindir.
 */
export function dataRefreshLabelParts(value, now = new Date()) {
  const date = parsedDate(value);
  return date ? { prefix: 'Son güncelleme', time: refreshTimeText(date, now) } : null;
}

export function dataRefreshLabel(value, now = new Date()) {
  const parts = dataRefreshLabelParts(value, now);
  return parts ? `${parts.prefix} ${parts.time}` : 'Verileri yenile';
}

/** Bu süre boyunca yenilenmeyen veri "eski" sayılır ve üst çubukta zamanı görünür. */
export const DATA_STALE_AFTER_MS = 15 * 60 * 1000;

export function dataRefreshStale(value, now = new Date()) {
  const date = parsedDate(value);
  return Boolean(date) && now.getTime() - date.getTime() >= DATA_STALE_AFTER_MS;
}

/** Kullanıcının başlattığı yenileme bittiğinde gösterilen kısa durum metni. */
export function dataRefreshCompletedLabel(value, now = new Date()) {
  const date = parsedDate(value);
  return date ? `Güncellendi ${refreshTimeText(date, now)}` : 'Veriler güncellendi';
}

export function dataRefreshTitle(value) {
  const date = parsedDate(value);
  return date
    ? `Son başarılı veri yüklemesi: ${new Intl.DateTimeFormat('tr-TR', { dateStyle: 'full', timeStyle: 'medium' }).format(date)}`
    : 'Uygulama verilerini yeniden yükle';
}

export function dataRefreshFailure({ localFailure = null, dataStatus, loadError = null } = {}) {
  if (localFailure) return localFailure;
  if (dataStatus !== 'error') return null;
  return loadError?.message || 'Veriler yenilenemedi.';
}
