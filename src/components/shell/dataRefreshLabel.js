/**
 * Son başarılı veri yüklemesinin okunuşu: aynı gün yalnız saat, önceki günde gün ve saat.
 * Hesap menüsü ile yenileme hatası bildirimi aynı metni kullanır.
 */
export function dataRefreshTime(value, now = new Date()) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const time = new Intl.DateTimeFormat('tr-TR', { hour: '2-digit', minute: '2-digit' }).format(date);
  if (date.toDateString() === now.toDateString()) return time;
  return `${new Intl.DateTimeFormat('tr-TR', { day: '2-digit', month: '2-digit' }).format(date)} ${time}`;
}
