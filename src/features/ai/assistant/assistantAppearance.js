/**
 * Bilgin'in görünüm tercihleri. Yalnızca sunumdur: konuşma, istek, yetki ve doğrulama bütün seçeneklerde aynıdır.
 * İlk seçenek varsayılandır; Ayarlar › Yapay zekâ'dan değiştirilir ve öbür görünüm tercihleriyle aynı kayıtta saklanır.
 */
const choice = (key, title, desc, options) => Object.freeze({
  key, title, desc, options: Object.freeze(options.map(([id, label]) => Object.freeze({ id, label })))
});

export const ASSISTANT_APPEARANCE = Object.freeze({
  layout: choice('assistantLayout', 'Tam sayfa düzeni', 'Kaynak yanında, okunan yanıtın dayandığı kayıtları sağda açık tutar. Odak, geçmişi başlığa alır ve metni büyütür.', [
    ['masa', 'Konuşma masası'], ['kaynak', 'Kaynak yanında'], ['odak', 'Odak']
  ]),
  messages: choice('assistantMessages', 'Soru ve yanıt', 'Sorunuzun yanıttan nasıl ayrılacağı. Kenarda soru, dar yerde zeminli görünür.', [
    ['zemin', 'Zeminli soru'], ['sag', 'Sağda soru'], ['kenar', 'Kenarda soru']
  ]),
  navigation: choice('assistantNavigation', 'Konuşma içinde gezinme', 'Uzun konuşmada önceki sorulara dönmenin yolu. Alt ile ↑ ve ↓ tuşları hepsinde çalışır.', [
    ['serit', 'İleti şeridi'], ['dizin', 'Soru dizini'], ['sabit', 'Sabit soru satırı']
  ]),
  waiting: choice('assistantWaiting', 'Yanıt hazırlanırken', 'Bilgin’in yaptığı gerçek işlemlerin gösterimi.', [
    ['iz', 'Adım izi'], ['satir', 'Tek satır'], ['tas', 'Dolan taş']
  ]),
  voiceWindow: choice('assistantVoiceWindow', 'Sesle yazma penceresi', 'Mikrofona basınca konuşmanızın kaydedildiği yer. Metin her zaman yazma alanına gelir, siz göndermeden gönderilmez.', [
    ['alan', 'Yazma alanında'], ['pencere', 'Ortada pencere'], ['sahne', 'Sahne']
  ]),
  voiceFeedback: choice('assistantVoiceFeedback', 'Sesin gösterimi', 'Konuşurken mikrofonun sizi duyduğunu gösteren çizim.', [
    ['iz', 'Konuşma izi'], ['tas', 'Dinleyen taş'], ['duzey', 'Ses düzeyi']
  ]),
  voiceEntry: choice('assistantVoiceEntry', 'Mikrofonun yeri', 'Yazma alanındaki mikrofon düğmesi. Gönderin yerinde, alan boşken mikrofon, yazı varken gönder düğmesi görünür.', [
    ['yan', 'Gönderin yanında'], ['yuva', 'Gönderin yerinde'], ['etiket', 'Adıyla']
  ])
});

/** Saklanan tercihlerden geçerli görünüm; bilinmeyen değer o tercihin varsayılanına döner. */
export function resolveAssistantAppearance(tweaks) {
  return Object.fromEntries(Object.entries(ASSISTANT_APPEARANCE).map(([name, { key, options }]) => [
    name, (options.find(({ id }) => id === tweaks?.[key]) ?? options[0]).id
  ]));
}
