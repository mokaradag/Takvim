import { NAV_GROUPS, DECISION_VIEW, EXECUTIVE_REPORT_VIEW, PLAN_NAV_ID } from './navigation.js';

/** Sayfanın kişiye ne verdiği; karşılamada adının yanında durur. */
const GIVES = Object.freeze({
  [PLAN_NAV_ID]: 'İşleriniz ve tarihleri',
  talepler: 'Karar bekleyen istekler',
  rapor: 'Dönemin gidişi',
  [DECISION_VIEW]: 'Önünüzdeki haftalar',
  [EXECUTIVE_REPORT_VIEW]: 'Belgeye dönüşen özet',
  kisi: 'Kimin yükü artıyor?',
  wbs: 'Projelerin durumu ve ekibi'
});

// Düzeyin en çok kullandığı sayfalar, önce gelen öne çıkar. Yalnızca sıralama seçer; erişimi kabuk denetler.
const ORDER = Object.freeze({
  member: [PLAN_NAV_ID, 'talepler', 'wbs'],
  lead: ['kisi', 'talepler', PLAN_NAV_ID],
  manager: ['kisi', 'rapor', DECISION_VIEW],
  director: ['rapor', DECISION_VIEW, EXECUTIVE_REPORT_VIEW, 'kisi'],
  sector: [EXECUTIVE_REPORT_VIEW, 'rapor', DECISION_VIEW, 'kisi']
});

const PAGES = NAV_GROUPS.flatMap(({ items }) => items);

/**
 * Karşılamada gösterilen üç sayfa.
 *
 * @param {string[]} audiences kişinin düzeyi ve varsa proje sorumluluğu (bkz. features/help/tour/tourAudience.js)
 * @param {(view: string) => boolean} canOpen
 * @returns {{id: string, label: string, icon: string, gives: string}[]}
 */
export function welcomeAreas(audiences, canOpen) {
  const [level] = audiences;
  const order = ORDER[level] ?? ORDER.member;
  // Proje sorumluluğu düzeyin yerine geçmez: Projeler ikinci sırada yer alır.
  const ids = audiences.includes('projectLead') ? [order[0], 'wbs', ...order.slice(1)] : order;
  return [...new Set(ids)].filter((id) => id === PLAN_NAV_ID || canOpen(id)).slice(0, 3)
    .map((id) => { const { label, icon } = PAGES.find((page) => page.id === id); return { id, label, icon, gives: GIVES[id] }; });
}
