import { extractActualId } from '../../domain/identity/actualId.js';
import { studioEnabledInDocument } from '../../lib/runtimeFeatures.js';

/**
 * Plan şemsiyesinin görünümleri: aynı görev kümesinin beş ayrı çizimi.
 *
 * Kimlikler gezinme sözleşmesidir; saklanan açılış sayfası tercihi, sayfa
 * sınıfları ve derin bağlantılar bu kimliklere bağlıdır.
 */
export const PLAN_VIEWS = Object.freeze([
  Object.freeze({ id: 'veri', label: 'Liste', icon: 'Table' }),
  Object.freeze({ id: 'gantt', label: 'Gantt', icon: 'Gantt' }),
  Object.freeze({ id: 'kanban', label: 'Kanban', icon: 'Kanban' }),
  Object.freeze({ id: 'takvim', label: 'Takvim', icon: 'Calendar' }),
  Object.freeze({ id: 'yapi', label: 'Yapı', icon: 'Hierarchy' })
]);

const PLAN_VIEW_IDS = new Set(PLAN_VIEWS.map((item) => item.id));

export function isPlanView(view) {
  return PLAN_VIEW_IDS.has(view);
}

/** Kenar çubuğundaki Plan öğesi bir sayfa değil, son kullanılan plan görünümüdür. */
export const PLAN_NAV_ID = 'plan';

/** Yönetici Rapor Stüdyosu'nun sayfası. */
export const EXECUTIVE_REPORT_VIEW = 'yonetici-raporu';

/** Karar Destek: öngörü, senaryo ve iş dengeleme. */
export const DECISION_VIEW = 'karar';

/**
 * Kenar çubuğu iki sakin kümedir: günlük iş ve izleme. Ayarlar, rehber ve
 * sistem yönetimi kullanıcının adındaki hesap menüsündedir.
 *
 * Yetki isteyen sayfalar gezinmede yalnızca yetkilisine gösterilir (bkz.
 * navigationAccess). Asıl sınır sunucudadır; gizleme güvenlik değildir.
 */
export const NAV_GROUPS = Object.freeze([
  Object.freeze({ id: 'gunluk', label: 'Günlük iş', labelHidden: true, items: [
    { id: 'ozet', label: 'Ana sayfa', icon: 'Dashboard' },
    { id: PLAN_NAV_ID, label: 'Plan', icon: 'Layers' },
    { id: 'talepler', label: 'Talepler', icon: 'Inbox' }
  ] }),
  Object.freeze({ id: 'izle', label: 'İzle', items: [
    { id: 'rapor', label: 'Raporlar', icon: 'Chart' },
    { id: DECISION_VIEW, label: 'Karar Destek', icon: 'Compass' },
    { id: EXECUTIVE_REPORT_VIEW, label: 'Yönetici Raporu', icon: 'Notes' },
    { id: 'kisi', label: 'Ekip', icon: 'Users' },
    { id: 'wbs', label: 'Projeler', icon: 'Briefcase' }
  ] })
]);

/** Hesap menüsündeki sayfalar. */
const ACCOUNT_NAV_ITEMS = Object.freeze([
  Object.freeze({ id: 'ayarlar', label: 'Ayarlar', icon: 'Settings' }),
  Object.freeze({ id: 'yardim', label: 'Kullanım Rehberi', icon: 'Help' }),
  // Hatırlatma yapılandırması bu sayfanın bir sekmesidir.
  Object.freeze({ id: 'sistem', label: 'Sistem Yönetimi', icon: 'Activity' })
]);

/**
 * Oturumun yetki isteyen sayfaları görüp göremeyeceği: sistem yönetimi yalnızca
 * sistem yöneticisine, Yönetici Raporu ise Stüdyo açıkken yöneticilere ve sistem
 * yöneticisine sunulur.
 */
export function navigationAccess({ isExecutive = false, isSystemAdmin = false } = {}, studioEnabled = studioEnabledInDocument()) {
  return {
    sistem: Boolean(isSystemAdmin),
    [EXECUTIVE_REPORT_VIEW]: Boolean(studioEnabled && (isExecutive || isSystemAdmin))
  };
}

const RESTRICTED_NAV_IDS = new Set(Object.keys(navigationAccess({}, false)));

/** Yetkisi olmayan kullanıcı sayfayı ne gezinmede ne de doğrudan geçişte görür. */
export function canOpenView(view, access = {}) {
  return !RESTRICTED_NAV_IDS.has(view) || Boolean(access[view]);
}

/** Bu sayfalar seçili projeye bağlı değildir: proje bağlamı gösterilmez. */
export const GLOBAL_NAV_IDS = new Set(['sistem', 'ayarlar', 'yardim', EXECUTIVE_REPORT_VIEW]);

export const PAGE_META = {
  ozet: { title: 'Ana sayfa', sub: 'Bugün, bu hafta ve genel gidişat' },
  veri: { title: 'Plan', sub: 'Görevleri listele, süz ve düzenle' },
  gantt: { title: 'Plan', sub: 'Zaman çizelgesi ve bağımlılıklar' },
  kanban: { title: 'Plan', sub: 'Durum panosu' },
  takvim: { title: 'Plan', sub: 'Aylık görünüm' },
  yapi: { title: 'Plan', sub: 'Proje yapısı ve iş dağılım ağacı' },
  talepler: { title: 'Talepler', sub: 'Talepler, atama bildirimleri ve karar geçmişi' },
  rapor: { title: 'Raporlar', sub: 'Plan, teslim, risk ve proje çözümlemeleri' },
  [EXECUTIVE_REPORT_VIEW]: { title: 'Yönetici Raporu', sub: 'Yetkili kayıtlardan belge hazırlayın, inceleyin ve indirin' },
  [DECISION_VIEW]: { title: 'Karar Destek', sub: 'Öngörü, senaryo ve iş dengeleme' },
  kisi: { title: 'Ekip', sub: 'Ekip üyeleri ve iş yükü' },
  wbs: { title: 'Projeler', sub: 'Proje tanımları, sorumlular ve etiketler' },
  yardim: { title: 'Kullanım Rehberi', sub: 'MERGEN Rota kullanım adımları ve sayfa açıklamaları' },
  ayarlar: { title: 'Ayarlar', sub: 'Görünüm ve tercihler' },
  sistem: { title: 'Sistem Yönetimi', sub: 'Sistem sağlığı, başarım, kuyruklar, olaylar ve entegrasyonlar' }
};

/**
 * Bilgin bir gezinme sayfası değildir: açıldığında çalışılan sayfanın üstüne
 * gelir ya da yanında durur; o sayfa yerinde kalır.
 */
export const ASSISTANT_PAGE_META = Object.freeze({ title: 'Bilgin', sub: 'Görev, proje ve ekip kayıtlarından yanıtlar' });

/** Kenar çubuğu kümeleri; yetkisi olmayan kullanıcıda yetki isteyen sayfa yer almaz. */
export function navigationGroups(access) {
  return NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => canOpenView(item.id, access))
  }));
}

/** Hesap menüsündeki sayfalar; yetkisi olmayan kullanıcı Sistem Yönetimi'ni görmez. */
export function accountNavigationItems(access) {
  return ACCOUNT_NAV_ITEMS.filter((item) => canOpenView(item.id, access));
}

/**
 * Doğrudan açılabilen bütün sayfaların düz listesi.
 *
 * Komut paleti ve açılış sayfası seçimi bunu kullanır: Plan öğesi yerine beş
 * görünümü ayrı ayrı yer alır, böylece "Gantt" ya da "Kanban" arayan kullanıcı
 * sayfayı doğrudan bulur.
 */
export function navigationItems(access) {
  const listed = [...navigationGroups(access).flatMap((group) => group.items), ...accountNavigationItems(access)];
  return listed.flatMap((item) => (
    item.id === PLAN_NAV_ID
      ? PLAN_VIEWS.map((view) => ({ ...view, label: `${item.label} · ${view.label}` }))
      : [item]
  ));
}

/** Saklanan tercih kullanılamadığında açılacak sayfa. */
const LANDING_FALLBACK_VIEW = 'ozet';

/**
 * Uygulamanın ilk karesinde açılacak sayfa.
 *
 * Seçim `TWEAK_DEFAULTS` üzerinden değil, SAKLANAN tercihten türetilir; aksi
 * hâlde Ayarlar · Açılış sayfası her yenilemede yok sayılırdı. Sistem yönetimi
 * hiçbir koşulda açılış hedefi olamaz; yetki isteyen öteki sayfa ise yalnızca
 * oturumun bugünkü yetkisiyle açılır.
 */
export function initialLandingView(tweaks = {}, access = {}) {
  const landing = String(tweaks.landingView || '').trim();
  return landingItems(access).some((item) => item.id === landing) ? landing : LANDING_FALLBACK_VIEW;
}

/** Açılış sayfası seçilebilen sayfalar. */
export function landingItems(access) {
  return navigationItems({ ...access, sistem: false });
}

/**
 * İçerik kabının sınıf adı.
 *
 * Sayfaya özgü yerleşim kuralları (`.content-rapor` gibi) bu sınıfa bağlıdır.
 * Ad gezinme KİMLİĞİNDEN türediği için üretim burada TEK yerde tanımlanır:
 * kabuk ile stil sayfası arasındaki bağ sınanabilir kalır.
 */
export function contentClassName(view) {
  const id = String(view ?? '').trim();
  return `content${id ? ` content-${id}` : ''}`;
}

export function reminderNavigation(search) {
  const params = new URLSearchParams(search);
  if (params.get('gorunum') !== 'gorevler') return null;
  return { taskId: extractActualId(params.get('gorev')) };
}

/** Hatırlatma hedefi, yetkili anlık görüntü hazır olduğunda bir kez tüketilir. */
export function consumeReminderNavigation(location, history, { canOpenTaskList = true } = {}) {
  const url = new URL(location.href);
  const destination = reminderNavigation(url.search);
  if (!destination) return null;
  destination.hasTask = url.searchParams.has('gorev');
  if (!destination.hasTask && !canOpenTaskList) return null;
  url.searchParams.delete('gorunum');
  url.searchParams.delete('gorev');
  history.replaceState(history.state, '', url);
  return destination;
}
