import { managementLevel } from '../../../domain/organization/managementLevel.js';

/**
 * Turun kime gösterileceği. Bu yalnızca öğrenme içeriğinin listesidir:
 * sayfaya ve veriye erişimi kabuk ve sunucu denetler, tur hiçbir yetki vermez.
 */
export const AUDIENCES = Object.freeze([
  Object.freeze({ id: 'member', label: 'Çalışan' }),
  Object.freeze({ id: 'lead', label: 'Takım Lideri' }),
  Object.freeze({ id: 'manager', label: 'Müdür' }),
  Object.freeze({ id: 'director', label: 'Direktör' }),
  Object.freeze({ id: 'sector', label: 'Sektör Başkanı' }),
  // Ek sorumluluktur: her düzeyle birlikte bulunabilir.
  Object.freeze({ id: 'projectLead', label: 'Proje Sorumlusu' })
]);

const same = (a, b) => a != null && b != null && String(a) === String(b);

/** Kullanıcının düzeyi ile varsa proje sorumluluğu. Sorumluluğun kaynağı projenin `leadId` alanıdır. */
export function learnerOf({ currentUser, managementLevels, projects = [] }) {
  return {
    level: managementLevel({ currentUser, managementLevels }),
    projectLead: projects.some((project) => same(project.leadId, currentUser?.id))
  };
}

/** Yöneticinin içerik önizlemesi: yalnızca listelenen turları değiştirir, oturumu değiştirmez. */
export function previewLearner(audience) {
  return audience === 'projectLead' ? { level: 'member', projectLead: true } : { level: audience, projectLead: false };
}

/** @param {{canOpen: (view: string) => boolean, features: Set<string>}} reach oturumun gerçekten açabildikleri */
export function tourFits(tour, learner, { canOpen, features }) {
  const invited = !tour.audience || tour.audience.includes(learner.level) || (learner.projectLead && tour.audience.includes('projectLead'));
  return invited && tour.views.every(canOpen) && (tour.needs ?? []).every((need) => features.has(need));
}
