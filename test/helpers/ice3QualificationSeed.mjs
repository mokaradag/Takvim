/**
 * Bilgin ICE-3 — endüstriyel nitelendirme tohumu (yalnızca sentetik veri).
 *
 * Yönetici kıyas verisinin (B profili: birim, bölüm ve direktörlük kapsamı olan yönetici) üzerine kanıt kartlarının zor
 * durumlarını ekler. Mevcut kıyas kümelerinin verisi değişmez; eklemeler ayrı kimlik aralıklarındadır.
 *
 *   - Aynı adlı iki kişi: ikinci "Mehmet Kaya" B'nin birim kadrosundadır; kimlikleri yalnızca Sicil ile ayrılır.
 *   - Uzun Türkçe kişi ve proje adları (kart başlığı, satır ve tablo taşması).
 *   - 64 görevlik büyük proje: önizleme sınırını (30) aşan nüfuslar ve büyük koleksiyonlar.
 *   - Tek görevli proje: tekil nüfus.
 *   - Sorumlusuz görevler, çoklu sorumlular ve başka projedeki görevle aynı başlık.
 *   - Güvenilmeyen metin: HTML benzeri başlık ve yön denetim karakteri taşıyan başlık (metin olarak kalmalı ya da temizlenmeli).
 */
import { executiveBenchmarkSeed, EXEC_PROFILES } from './executiveBenchmarkSeed.mjs';

export const ICE3_PROFILES = EXEC_PROFILES;

export const ICE3_PEOPLE = Object.freeze({
  /** B'nin kadrosundaki ikinci "Mehmet Kaya" (ilk Mehmet Kaya: 920011). */
  MEHMET_KAYA_2: 920061,
  /** Uzun adlı ekip üyesi. */
  GULIZAR: 920062
});

export const ICE3_PROJECTS = Object.freeze({
  BUYUK: '11000000-0000-4000-8000-000000000091',
  UZUN: '11000000-0000-4000-8000-000000000092',
  TEKIL: '11000000-0000-4000-8000-000000000093'
});

export const ICE3_LONG_PROJECT_NAME = 'Kurumsal Kaynak Planlaması ve Süreç Dönüşümü Yol Haritası Çalışmaları';
export const ICE3_LONG_PERSON_NAME = 'Gülizar Çağlayan-Özgürbüyükoğlu';

const CAL = '41000000-0000-4000-8000-000000000001';
const tid = (n) => `24000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/**
 * @param {string} today Türkiye günü (YYYY-MM-DD).
 */
export function ice3QualificationSeed(today) {
  const seed = executiveBenchmarkSeed(today);
  const d = (offset) => new Date(Date.parse(`${today}T00:00:00Z`) + offset * 86400000).toISOString().slice(0, 10);
  // Türkiye günü içinde sabah dokuz (UTC 06:00): oluşturulma günü gün sınırına yakın değildir.
  const at = (offset) => `${d(offset)}T06:00:00.000Z`;
  const B = EXEC_PROFILES.B;
  const MK1 = 920011;
  const SELIN = 920013;
  const BURAK = 920014;
  const { MEHMET_KAYA_2: MK2, GULIZAR } = ICE3_PEOPLE;
  seed.people.push(
    { Sicil: MK2, DisplayName: 'Mehmet Kaya', Username: 'mkaya2', Unit: 'Uygulama Geliştirme', Department: 'Yazılım', Directorate: 'Bilgi Sistemleri' },
    { Sicil: GULIZAR, DisplayName: ICE3_LONG_PERSON_NAME, Username: 'gcaglayan', Unit: 'Uygulama Geliştirme', Department: 'Yazılım', Directorate: 'Bilgi Sistemleri' }
  );
  for (const sicil of [MK2, GULIZAR]) {
    seed.executiveScope.push(...['UNIT', 'DEPARTMENT', 'DIRECTORATE'].map((ScopeType) => ({ ManagerSicil: B, EmployeeSicil: sicil, ScopeType })));
  }
  seed.projects.push(
    { ProjectId: ICE3_PROJECTS.BUYUK, SourceType: 'MANUAL', ProjectCode: 'BVE', ProjectName: 'Büyük Veri Envanteri', LeadSicil: B, CalendarId: CAL },
    { ProjectId: ICE3_PROJECTS.UZUN, SourceType: 'MANUAL', ProjectCode: 'KKP', ProjectName: ICE3_LONG_PROJECT_NAME, LeadSicil: B, CalendarId: CAL },
    { ProjectId: ICE3_PROJECTS.TEKIL, SourceType: 'MANUAL', ProjectCode: 'TEK', ProjectName: 'Tekil Kayıt Projesi', LeadSicil: B, CalendarId: CAL }
  );
  let next = 0;
  const add = ({ project, title, status, target = null, finished = null, created, people = [], milestone = false, progress = null }) => {
    const id = tid(++next);
    seed.tasks.push({
      TaskId: id, ProjectId: project, Title: title, Status: status, Priority: next % 3 === 0 ? 'high' : 'medium', IsMilestone: milestone ? 1 : 0,
      TargetFinish: target, PlannedStart: target ? (target < d(-60) ? target : d(-60)) : null, PlannedFinish: target, CalendarId: CAL,
      CreatedAt: at(created), CreatedBySicil: B,
      ...(status === 'done' ? { ActualStart: finished, ActualFinish: finished, Progress: 100 } : { Progress: progress ?? (status === 'in-progress' ? 50 : 0) }),
      PlannedHours: next % 4 === 0 ? null : 6
    });
    for (const sicil of people) seed.taskAssignees.push({ TaskId: id, Sicil: sicil });
    return id;
  };
  // Büyük proje: 40 açık (12 gecikmiş, 6 yedi gün içinde, 18 sonraki, 4 terminsiz) ve 24 tamamlanmış görev.
  const rotation = [MK1, MK2, SELIN, GULIZAR];
  for (let index = 0; index < 64; index += 1) {
    const owner = rotation[index % rotation.length];
    const people = index % 9 === 4 ? [owner, BURAK] : [owner];
    const ordinal = String(index + 1).padStart(2, '0');
    if (index < 12) add({ project: ICE3_PROJECTS.BUYUK, title: `Envanter kalemi ${ordinal} doğrulaması`, status: index % 2 ? 'in-progress' : 'planned', target: d(-1 - index * 3), created: -70 + index, people });
    else if (index < 18) add({ project: ICE3_PROJECTS.BUYUK, title: `Veri sözlüğü bölümü ${ordinal}`, status: 'planned', target: d(index - 12), created: -40 + index, people });
    else if (index < 36) add({ project: ICE3_PROJECTS.BUYUK, title: `Kaynak sistem eşlemesi ${ordinal}`, status: index % 3 ? 'planned' : 'in-progress', target: d(10 + index * 2), created: -30 + (index % 20), people });
    else if (index < 40) add({ project: ICE3_PROJECTS.BUYUK, title: `Terminsiz araştırma ${ordinal}`, status: 'planned', created: -12, people });
    else {
      const completed = -(index - 39) * 3;
      add({ project: ICE3_PROJECTS.BUYUK, title: `Tamamlanan envanter işi ${ordinal}`, status: 'done', target: d(completed), finished: d(completed),
        created: Math.min(-100 + index, completed - 1), people });
    }
  }
  // Uzun adlı proje: sorumlusuz, çoklu sorumlu, aynı başlık ve güvenilmeyen metin.
  add({ project: ICE3_PROJECTS.UZUN, title: 'Süreç envanteri', status: 'in-progress', target: d(-5), created: -45, people: [GULIZAR] });
  add({ project: ICE3_PROJECTS.UZUN, title: '<b>Kalın</b> & "tırnak" <img src=x onerror=alert(1)> görevi', status: 'planned', target: d(3), created: -20, people: [MK2] });
  add({ project: ICE3_PROJECTS.UZUN, title: 'Gereksinim incelemesi', status: 'planned', target: d(-2), created: -25, people: [MK1, MK2] });
  add({ project: ICE3_PROJECTS.UZUN, title: 'Sorumlusu atanmamış analiz', status: 'planned', target: d(12), created: -10 });
  add({ project: ICE3_PROJECTS.UZUN, title: 'Sorumlusu ve termini olmayan iş', status: 'planned', created: -8 });
  add({ project: ICE3_PROJECTS.UZUN, title: 'Paydaş görüşmeleri', status: 'done', target: d(-3), finished: d(-3), created: -50, people: [GULIZAR] });
  add({ project: ICE3_PROJECTS.UZUN, title: 'Kapsam onayı', status: 'done', target: d(-20), finished: d(-21), created: -60, people: [MK1], milestone: true });
  add({ project: ICE3_PROJECTS.UZUN, title: 'Tasarım kapısı', status: 'planned', target: d(20), created: -30, people: [SELIN], milestone: true });
  add({ project: ICE3_PROJECTS.UZUN, title: 'Yönlendirme \u202Emetni\u202C düzeltmesi', status: 'planned', target: d(30), created: -5, people: [GULIZAR] });
  // Tek görevli proje.
  add({ project: ICE3_PROJECTS.TEKIL, title: 'Tekil kayıt incelemesi', status: 'planned', target: d(15), created: -6, people: [MK2] });
  return seed;
}
