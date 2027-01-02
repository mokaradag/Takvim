export const TWEAK_DEFAULTS = {
  // Varsayılan vurgu ailesi kurumsal mavidir (bkz. lib/tweaksBootstrap.js).
  // Önceden kaydedilmiş tercihler saklanan değerleriyle korunur.
  accent: '#003087',
  density: 'balanced',
  theme: 'dark',
  fontScale: 1,
  landingView: 'ozet',
  // Ana sayfanın odağı: auto (kurum kaydındaki role göre) | mine | team | projects.
  // Yalnızca açılış görünümüdür; görülebilen görevleri sunucu yetkisi belirler.
  homeFocus: 'auto',
  // Ana sayfa düzeni: yalnızca değiştirilen odakların bileşenleri, kısa metin
  // olarak (bkz. features/dashboard/widgetCatalog.js). Boşken hazır düzen gelir.
  homeLayout: '',
  // Raporlar'ın dört sayfasının düzeni; aynı biçimde saklanır.
  reportLayout: '',
  // Karar Destek: ufuk | defter | pano (bkz. features/decision/decisionLayouts.js), sayfalarının
  // bileşenleri ve Ufuk çiziminin katmanları. Boş metin, düzeyin önerdiği hazır düzendir.
  decisionView: 'ufuk',
  decisionLayout: '',
  decisionLanes: '',
  // Görev Hareketleri: akis | defter (bkz. features/reports/activities/activityViews.js).
  activityView: 'akis',
  // Yönetici Raporu: belge | atolye (bkz. features/reports/studioViews.js).
  studioView: 'belge',
  // Rapor hazırlanırken: yanda | ustte | kapak. Bölüm onayı: yanyana | belge | kart (aynı dosya).
  studioProgress: 'yanda',
  studioReview: 'yanyana',
  // Bileşen biçimi: levha | karo | sayfa.
  widgetStyle: 'levha',
  // Tam ekran komutunun açtığı görünüm: tarayici | odak | ikisi (bkz. components/shell/screenView.js) ve açılışta denenmesi.
  fullscreenView: 'tarayici',
  fullscreenOnOpen: false,
  // Yazılı konunun yeri: konular (Kullanım Rehberi'nde) | yanda (bkz. features/help/guideLayouts.js).
  guideLayout: 'konular',
  // Rehberli turlarda kalınan yer ve bitenler, kullanıcı başına (bkz. features/help/tour/tourProgress.js).
  tourProgress: '',
  // Görev penceresi: yan | orta | bolunmus (bkz. features/task-detail/taskWindowLayout.js).
  taskWindow: 'yan',
  // Gantt ve Proje Yapısı: cizelge | cetvel | odak (bkz. features/gantt/planViews.js).
  planView: 'cizelge',
  // Proje listesi: cizelge | cetvel | odak.
  projectView: 'cizelge',
  // Gantt tablosunda düzen başına ad genişliği ve sütunlar; boşken hazır düzen
  // gelir (bkz. features/gantt/ganttTable.js).
  ganttColumns: '',
  // Kanban: pano | akis | renkli (bkz. features/kanban/kanbanViews.js). İkincisi
  // Akış panosunun kulvar, iş sınırı ve kapalı sütun seçimleridir; boşken hazır düzen gelir.
  kanbanView: 'pano',
  kanbanFlow: '',
  // Takvim: termin | plan | renkli (bkz. features/calendar/calendarLayout.js).
  calendarView: 'termin',
  // Ekip: harita | masa | tablo (bkz. features/team/teamViews.js).
  teamView: 'harita',
  // Talepler: kutu | tablo (bkz. features/schedule-change/requestsViews.js).
  requestsView: 'kutu',
  // Atama koordinasyonu gelen kutusunun gruplaması: gun | kisi | yok.
  requestGrouping: 'gun',
  // Günün özeti: günde bir kez, yalnızca bakılacak bir şey varsa açılır.
  dailyBrief: true,
  showArchivedProjects: false,
  // Görev penceresi Ayrıntılı mı (true) Sade mi açılır? Yalnızca görünümdür: Sade
  // görünüm plan alanlarını gizler, değerlerini tek satırlık özetiyle korur
  // (bkz. features/task-detail/taskFormViews.js).
  planDetails: true,
  // Ayrıntılı yeni görev penceresinin düzeni: genis | bolumlu | akilli (bkz. features/task-detail/composerLayout.js).
  composerLayout: 'genis',
  // Listede gizlenen sütunlar: virgülle ayrılmış sütun kimlikleri
  // (bkz. features/tasks/taskColumns.js).
  hiddenTaskColumns: '',
  // Tabloların sütun sırası, tablo başına kararlı kimliklerle: `liste=task,proje;ekip=…`.
  // Taşımanın nereden yapılacağı ayrıdır: ikisi | baslik | menu (bkz. components/columnOrder.js).
  columnOrders: '',
  columnOrdering: 'ikisi',
  // Seçili görevlerin işlem çubuğu: baslik | suzgec | alt (bkz. features/tasks/bulkPlacement.js).
  bulkActions: 'baslik',
  calLarge: false,
  // Kısa ve amaçlı geçişler. İşletim sisteminin "hareketi azalt" tercihi her
  // zaman önceliklidir.
  animations: true,
  showEmblem: true,
  // Tarih gösterimi kurumsal alışkanlığa göre seçilir; varsayılan gg/aa/yyyy.
  dateFormat: 'dd/mm/yyyy',
  // Yüksek karşıtlık: sınırlar ve ikincil metin koyulaştırılır. Açık temada
  // ve parlak ortamlarda okunabilirliği belirgin biçimde artırır.
  highContrast: false,
  // Bilgin yanıt ayrıntısı (Aşama 4E): kısa | dengeli | ayrıntılı. Yalnızca sunum sözleşmesidir; sunucu da doğrular.
  assistantDetail: 'balanced',
  // Bilgin'in yeri: sayfa | yan. Dar ekranda her zaman sayfadır (bkz. components/shell/assistantPlace.js).
  assistantPlace: 'sayfa',
  // Bilgin'in görünümü (bkz. features/ai/assistant/assistantAppearance.js): tam sayfa düzeni, soru ve yanıtın ayrımı,
  // konuşma içinde gezinme, yanıt hazırlanırken gösterilen; sesle yazmanın penceresi, ses çizimi ve mikrofonun yeri.
  assistantLayout: 'masa',
  assistantMessages: 'zemin',
  assistantNavigation: 'serit',
  assistantWaiting: 'iz',
  assistantVoiceWindow: 'alan',
  assistantVoiceFeedback: 'iz',
  assistantVoiceEntry: 'yan',
  // Kullanıcının fotoğrafı Bilgin'deki sorularının solunda görünür.
  assistantPhoto: true,
};

/**
 * Kaldırılan Temel Kip tercihini tek arayüzün ayarlarına taşır.
 *
 * Temel Kipi seçmiş kullanıcı güncellemeden sonra da az alanlı bir düzenleyici
 * ve kısa bir liste görür: plan ayrıntıları kapalı, yalnızca planlamaya ait
 * sütunlar gizli gelir. İşlev doğrudan saklanan kayda bakar; yeni ayarlardan
 * biri bir kez kaydedildiyse hiçbir şeyi değiştirmez. Görev verisine dokunmaz.
 */
export function carryOverRetiredMode(stored) {
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return stored;
  if (stored.appMode !== 'simple' || Object.prototype.hasOwnProperty.call(stored, 'planDetails')) return stored;
  // Temel Kip açılış sayfası tercihini hiç kullanmıyordu; açılış aynı kalır.
  return { ...stored, landingView: 'ozet', planDetails: false, hiddenTaskColumns: 'plannedStart,plannedFinish,progress' };
}

export function mergeTweakPreferences(defaults, overrides) {
  const values = { ...defaults };
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) return values;
  if (!Object.hasOwn(overrides, 'animations') && typeof overrides.reduceMotion === 'boolean' && 'animations' in defaults) {
    values.animations = !overrides.reduceMotion;
  }
  for (const key of Object.keys(defaults)) {
    if (!Object.prototype.hasOwnProperty.call(overrides, key)) continue;
    const value = overrides[key];
    if (typeof value !== typeof defaults[key]) continue;
    if (typeof value === 'number' && !Number.isFinite(value)) continue;
    values[key] = value;
  }
  return values;
}
