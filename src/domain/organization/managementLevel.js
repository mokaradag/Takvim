/** Kullanıcı düzeyleri, en alttan en üste. */
export const MANAGEMENT_LEVELS = Object.freeze(['member', 'lead', 'manager', 'director', 'sector']);

/**
 * Yönetilen en üst kademe kullanıcının düzeyidir. Kademeyi `MR_V_ExecutiveScope`, İK kaydının yönetici sütunlarından kurar:
 * `direktorluk_yonetici_sicil` → direktör, `mudurluk_yonetici_sicil` → müdür, `birim_yonetici_sicil` → ekip lideri.
 */
const MANAGED_LEVELS = Object.freeze([['directorate', 'director'], ['department', 'manager'], ['unit', 'lead']]);

/** Sektör başkanının kurumsal rehberdeki unvanı; İK kaydında sektörün yönetici sütunu yoktur. */
const SECTOR_HEAD_TITLE = 'Genel Müdür Yardımcısı ve Sektör Başkanı';

/** Unvan bütünüyle eşit olmalıdır; yalnız büyük-küçük harf ayrımı Türkçe kuralla yok sayılır. */
function isSectorHead(person) {
  return String(person?.role || '').trim().localeCompare(SECTOR_HEAD_TITLE, 'tr', { sensitivity: 'accent' }) === 0;
}

/**
 * Kullanıcının düzeyi: sektör başkanı unvanından, diğerleri yönettikleri
 * kademeden anlaşılır. Yalnız sunumu seçer; yetkiyi sunucu belirler.
 */
export function managementLevel({ currentUser = null, managementLevels = [] } = {}) {
  if (isSectorHead(currentUser)) return 'sector';
  return MANAGED_LEVELS.find(([managed]) => managementLevels.includes(managed))?.[1] ?? 'member';
}
