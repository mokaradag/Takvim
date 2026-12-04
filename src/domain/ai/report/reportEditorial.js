import { hasRenderableReportText, isWellFormedReportText } from './reportRichText.js';

/**
 * Bilgin Aşama 4I-D — yönetici raporu editoryal tercihleri (saf, istemci ve sunucuda ortak).
 *
 * Tercihler yalnızca anlatım tonu ve vurgusunu belirleyen kapalı seçeneklerdir. Rehber metinler sunucunundur ve
 * kanonik stil standardını genişletmez; kanıt seçimi, bölüm kararı, sözcük bütçesi ve zorunlu açıklamalar bu
 * tercihlerden etkilenmez. Yöneticinin serbest isteği güvenilmez kullanıcı metnidir: sunucu onu hiçbir karar için
 * ayrıştırmaz, yalnızca sınırlarını doğrular ve plan iletisinde veri olarak işaretleyerek yazara iletir.
 */

export const REPORT_AUDIENCES = Object.freeze(['ust_yonetim', 'direktorluk_yonetimi', 'proje_yonetimi']);
export const REPORT_PROSE_STYLES = Object.freeze(['oz', 'analitik', 'resmi']);
export const REPORT_EDITORIAL_REQUEST_MAX_CHARS = 600;
export const REPORT_EDITORIAL_DEFAULTS = Object.freeze({ hedef_kitle: 'ust_yonetim', uslup: 'analitik' });

export const REPORT_AUDIENCE_LABELS = Object.freeze({
  ust_yonetim: 'Üst yönetim',
  direktorluk_yonetimi: 'Direktörlük yönetimi',
  proje_yonetimi: 'Proje yönetimi'
});
export const REPORT_PROSE_STYLE_LABELS = Object.freeze({
  oz: 'Öz yönetici dili',
  analitik: 'Çözümleyici',
  resmi: 'Resmî kurumsal'
});

export const REPORT_AUDIENCE_GUIDANCE = Object.freeze({
  ust_yonetim: 'Okur üst yönetimdir: dönemin sonucunu, stratejik etkisini ve karar ya da destek gerektiren konuları öne al; operasyonel ayrıntıyı yalnızca bir sonucu desteklediği ölçüde kullan.',
  direktorluk_yonetimi: 'Okur direktörlük yönetimidir: birimler ve projeler arasındaki ilerlemeyi, koordinasyon ihtiyaçlarını ve yaklaşan önemli terminleri dengeli biçimde değerlendir.',
  proje_yonetimi: 'Okur proje yönetimidir: iş akışlarının ilerlemesini, bağımlılıkları, terminleri ve kanıttan çıkan somut sonraki adımları daha ayrıntılı ele al.'
});
export const REPORT_PROSE_STYLE_GUIDANCE = Object.freeze({
  oz: 'Üslup öz ve yoğundur: kısa ve açık cümleler kur, her paragrafta tek ana düşünceyi geliştir, gereksiz geçişlerden kaçın; bölüm sözcük aralığının alt yarısında kalmak tercih edilir.',
  analitik: 'Üslup çözümleyicidir: gelişmeler arasındaki ilişkiyi, olası etkiyi ve gerekçeyi kanıtın izin verdiği ölçüde açıkla; çıkarımı kesin olgu gibi yazma.',
  resmi: 'Üslup resmî kurumsal rapor dilidir: ölçülü, kişisiz ve kurum içi yazışma geleneğine uygun ifadeler kullan.'
});

// Güvenilmez editoryal istekte satır sonu dahil denetim, çift yönlü metin ve görünmez biçim karakterleri reddedilir.
// eslint-disable-next-line no-control-regex -- güvenilmez kullanıcı isteğindeki denetim karakterleri bilinçli olarak eşleştirilir
export const EDITORIAL_FORBIDDEN_CHARS = /[\u0000-\u001F\u007F-\u009F\u{200B}-\u{200D}\u{2028}\u{2029}\u{2060}-\u{2065}\u{FEFF}\u{FFFE}\u{FFFF}\u{E0000}-\u{E007F}\p{Bidi_Control}]/u;

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Güvenilmez kısa kullanıcı metnini (editoryal istek, düzeltme isteği) sınırlarıyla doğrular.
 *
 * @param {unknown} value - Ham metin.
 * @param {number} maxChars - Kod noktası olarak üst sınır.
 * @returns {{ ok: true, value: string|null } | { ok: false }} Kırpılmış ve NFC biçimli metin; boşsa `null`.
 */
export function normalizeUntrustedShortText(value, maxChars) {
  if (value === undefined || value === null) return { ok: true, value: null };
  if (typeof value !== 'string' || !isWellFormedReportText(value) || EDITORIAL_FORBIDDEN_CHARS.test(value)) return { ok: false };
  const trimmed = value.normalize('NFC').trim();
  if (!trimmed) return { ok: true, value: null };
  if (Array.from(trimmed).length > maxChars || !hasRenderableReportText(trimmed)) return { ok: false };
  return { ok: true, value: trimmed };
}

/**
 * Editoryal tercihleri kapalı şemayla doğrular. Tercih verilmezse `{ ok: true, value: null }` döner.
 *
 * @param {unknown} raw - `{ hedef_kitle?, uslup?, yonetici_istegi? }`.
 * @returns {{ ok: true, value: null | { hedef_kitle: string, uslup: string, yonetici_istegi?: string } } | { ok: false, reason: string }} Sonuç.
 */
export function validateReportEditorial(raw) {
  if (raw === undefined || raw === null) return { ok: true, value: null };
  if (!isPlainObject(raw) || Object.keys(raw).some((key) => !['hedef_kitle', 'uslup', 'yonetici_istegi'].includes(key))) {
    return { ok: false, reason: 'alan' };
  }
  const audience = raw.hedef_kitle ?? REPORT_EDITORIAL_DEFAULTS.hedef_kitle;
  const prose = raw.uslup ?? REPORT_EDITORIAL_DEFAULTS.uslup;
  if (!REPORT_AUDIENCES.includes(audience)) return { ok: false, reason: 'hedef_kitle' };
  if (!REPORT_PROSE_STYLES.includes(prose)) return { ok: false, reason: 'uslup' };
  const request = normalizeUntrustedShortText(raw.yonetici_istegi, REPORT_EDITORIAL_REQUEST_MAX_CHARS);
  if (!request.ok) return { ok: false, reason: 'yonetici_istegi' };
  return {
    ok: true,
    value: Object.freeze({ hedef_kitle: audience, uslup: prose, ...(request.value ? { yonetici_istegi: request.value } : {}) })
  };
}
