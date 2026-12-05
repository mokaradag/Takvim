export const TWEAK_DEFAULTS = {
  // Varsayılan vurgu ailesi Kurumsal Turuncu'dur (bkz. lib/tweaksBootstrap.js).
  // Önceden kaydedilmiş tercihler saklanan değerleriyle korunur.
  accent: '#ff5620',
  density: 'balanced',
  theme: 'dark',
  fontScale: 1,
  landingView: 'ozet',
  showArchivedProjects: false,
  appMode: 'advanced',
  calLarge: false,
  reduceMotion: true,
  showEmblem: true,
  // Tarih gösterimi kurumsal alışkanlığa göre seçilir; varsayılan gg/aa/yyyy.
  dateFormat: 'dd/mm/yyyy',
  // Yüksek karşıtlık: sınırlar ve ikincil metin koyulaştırılır. Açık temada
  // ve parlak ortamlarda okunabilirliği belirgin biçimde artırır.
  highContrast: false,
  // Bilgin yanıt ayrıntısı (Aşama 4E): kısa | dengeli | ayrıntılı. Yalnızca sunum sözleşmesidir; sunucu da doğrular.
  assistantDetail: 'balanced',
};

export function mergeTweakPreferences(defaults, overrides) {
  const values = { ...defaults };
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) return values;
  for (const key of Object.keys(defaults)) {
    if (!Object.prototype.hasOwnProperty.call(overrides, key)) continue;
    const value = overrides[key];
    if (typeof value !== typeof defaults[key]) continue;
    if (typeof value === 'number' && !Number.isFinite(value)) continue;
    values[key] = value;
  }
  return values;
}
