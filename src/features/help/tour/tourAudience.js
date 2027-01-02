import { managementLevel } from '../../../domain/organization/managementLevel.js';
import { sameActualId } from '../../../domain/identity/actualId.js';

/**
 * Öğrenme içeriğinin kitleleri. Yalnızca hangi turların öne çıkacağını ve bir adımın kime yazıldığını seçer:
 * sayfaya ve veriye erişimi kabuk ile sunucu denetler, tur hiçbir yetki vermez.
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

/**
 * Kullanıcının kitleleri: düzeyi ve varsa proje sorumluluğu. Düzeyi uygulamanın tek kaynağı
 * (`managementLevel`), sorumluluğu projenin `leadId` alanı belirler.
 */
export function audiencesOf({ currentUser, managementLevels, projects = [] }) {
  const level = managementLevel({ currentUser, managementLevels });
  const leads = currentUser?.id != null && projects.some(({ leadId }) => leadId != null && sameActualId(leadId, currentUser.id));
  return leads ? [level, 'projectLead'] : [level];
}

/** Adım herkese açıktır ya da kitlelerden birine yazılmıştır. */
export const stepFits = (step, audiences) => !step.for || step.for.some((id) => audiences.includes(id));
