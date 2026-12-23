import { extractActualId } from '../../domain/identity/actualId.js';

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

/**
 * Kenar çubuğu üç sakin kümedir: günlük iş, izleme ve destek.
 *
 * Yönetici sayfası gezinmede YALNIZCA sistem yöneticisine gösterilir
 * (bkz. ADMIN_NAV_IDS). Asıl sınır sunucudadır; gizleme güvenlik değildir.
 */
export const NAV_GROUPS = Object.freeze([
  Object.freeze({ id: 'gunluk', label: 'Günlük iş', labelHidden: true, items: [
    { id: 'ozet', label: 'Ana sayfa', icon: 'Dashboard' },
    { id: PLAN_NAV_ID, label: 'Plan', icon: 'Layers' },
    { id: 'talepler', label: 'Talepler', icon: 'Inbox' }
  ] }),
  Object.freeze({ id: 'izle', label: 'İzle', items: [
    { id: 'rapor', label: 'Raporlar', icon: 'Chart' },
    { id: 'kisi', label: 'Ekip', icon: 'Users' },
    { id: 'wbs', label: 'Projeler', icon: 'Briefcase' }
  ] }),
  Object.freeze({ id: 'destek', label: 'Destek ve ayarlar', labelHidden: true, items: [
    { id: 'yardim', label: 'Kullanım Rehberi', icon: 'Help' },
    { id: 'ayarlar', label: 'Ayarlar', icon: 'Settings' },
    // Hatırlatma yapılandırması bu sayfanın bir sekmesidir.
    { id: 'sistem', label: 'Sistem Yönetimi', icon: 'Activity' }
  ] })
]);

/** Yalnızca sistem yöneticisine gösterilen sayfalar. */
export const ADMIN_NAV_IDS = new Set(['sistem']);

/** Yönetim sayfası projeye değil, SİSTEME aittir: proje bağlamı gösterilmez. */
export const GLOBAL_NAV_IDS = new Set(['sistem', 'ayarlar', 'yardim']);

export const PAGE_META = {
  ozet: { title: 'Ana sayfa', sub: 'Bugün, bu hafta ve genel gidişat' },
  veri: { title: 'Plan', sub: 'Görevleri listele, süz ve düzenle' },
  gantt: { title: 'Plan', sub: 'Zaman çizelgesi ve bağımlılıklar' },
  kanban: { title: 'Plan', sub: 'Durum panosu' },
  takvim: { title: 'Plan', sub: 'Aylık görünüm' },
  yapi: { title: 'Plan', sub: 'Proje yapısı ve iş dağılım ağacı' },
  talepler: { title: 'Talepler', sub: 'Talepler, atama bildirimleri ve karar geçmişi' },
  rapor: { title: 'Raporlar', sub: 'Çevrim süresi, performans ve eğilimler' },
  kisi: { title: 'Ekip', sub: 'Ekip üyeleri ve iş yükü' },
  wbs: { title: 'Projeler', sub: 'Proje tanımları, sorumlular ve etiketler' },
  yardim: { title: 'Kullanım Rehberi', sub: 'MERGEN Rota kullanım adımları ve sayfa açıklamaları' },
  ayarlar: { title: 'Ayarlar', sub: 'Görünüm ve tercihler' },
  sistem: { title: 'Sistem Yönetimi', sub: 'Sistem sağlığı, başarım, kuyruklar, olaylar ve entegrasyonlar' }
};

/** Kenar çubuğu kümeleri; yetkisi olmayan kullanıcıda yönetici sayfası yer almaz. */
export function navigationGroups(isSystemAdmin) {
  return NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => !ADMIN_NAV_IDS.has(item.id) || isSystemAdmin)
  }));
}

/**
 * Doğrudan açılabilen bütün sayfaların düz listesi.
 *
 * Komut paleti ve açılış sayfası seçimi bunu kullanır: Plan öğesi yerine beş
 * görünümü ayrı ayrı yer alır, böylece "Gantt" ya da "Kanban" arayan kullanıcı
 * sayfayı doğrudan bulur.
 */
export function navigationItems(isSystemAdmin) {
  return navigationGroups(isSystemAdmin).flatMap((group) => group.items.flatMap((item) => (
    item.id === PLAN_NAV_ID
      ? PLAN_VIEWS.map((view) => ({ ...view, label: `${item.label} · ${view.label}` }))
      : [item]
  )));
}

/** Saklanan tercih kullanılamadığında açılacak sayfa. */
const LANDING_FALLBACK_VIEW = 'ozet';

/**
 * Uygulamanın ilk karesinde açılacak sayfa.
 *
 * Seçim `TWEAK_DEFAULTS` üzerinden değil, SAKLANAN tercihten türetilir; aksi
 * hâlde Ayarlar · Açılış sayfası her yenilemede yok sayılırdı. Yönetici sayfası
 * hiçbir koşulda açılış hedefi olamaz: rol kaybedilmiş olabilir ve gezinme
 * gizlemesi yetki sınırı değildir.
 */
export function initialLandingView(tweaks = {}) {
  const landing = String(tweaks.landingView || '').trim();
  return navigationItems(false).some((item) => item.id === landing) ? landing : LANDING_FALLBACK_VIEW;
}

/**
 * İçerik kabının sınıf adı.
 *
 * Sayfaya özgü yerleşim kuralları (`.content-rapor` gibi) bu sınıfa bağlıdır.
 * Ad gezinme KİMLİĞİNDEN türediği için üretim burada TEK yerde tanımlanır:
 * kabuk ile stil sayfası arasındaki bağ sınanabilir kalır.
 */
export function contentClassName(view, { calendarActive = false } = {}) {
  const id = String(view ?? '').trim();
  return `content${id ? ` content-${id}` : ''}${calendarActive ? ' calendar-content-active' : ''}`;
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
