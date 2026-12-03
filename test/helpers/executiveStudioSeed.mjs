/**
 * Bilgin Aşama 4I-D — Yönetici Rapor Stüdyosu görsel kabul ve canlı deneme verisi (TAMAMI SENTETİK).
 *
 * Gerçek kurum, kişi ya da proje verisi içermez. Tarihler verilen Türkiye gününe göre üretilir; böylece "geçen
 * hafta" ve "geçen ay" her koşuda dolu, yoğun ve seyrek kapsam örnekleri sunar:
 *   - Uzun Türkçe proje adları ve çok projeli kapsam (Tablo 1, Şekil 1),
 *   - dönemde tamamlanan, süren, geciken (kritik dahil), 7 gün içinde terminli ve kilometre taşı işler,
 *   - görev bağımlılıkları, kısaltılmış teknik notlar ve not sürüm geçmişi (`MR_AuditLog`),
 *   - seyrek bireysel kapsam (yalnızca birkaç kayıt) ve yöneticinin örgütsel birimleri.
 */

import { resolveWindow } from '../../src/domain/ai/temporalWindow.js';

export const STUDIO_SEED_USERS = Object.freeze({
  YONETICI: 940001,
  CAN: 940002,
  MERT: 940004,
  ECE: 940005,
  BURAK: 940007,
  ZEYNEP: 940008,
  ADMIN: 940009
});

export const STUDIO_SEED_PROJECTS = Object.freeze({
  KUZEY: '70000000-0000-4000-8000-000000000001',
  MELTEM: '70000000-0000-4000-8000-000000000002',
  PUSULA: '70000000-0000-4000-8000-000000000003',
  UFUK: '70000000-0000-4000-8000-000000000004'
});

const CALENDAR = '72000000-0000-4000-8000-000000000001';
const tid = (num) => `71000000-0000-4000-8000-${String(num).padStart(12, '0')}`;

function shift(day, count) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}

/** Türkiye saatinde verilen gün ve saatin UTC zaman damgası (İstanbul UTC+3, yaz saati yok). */
function at(day, hour = 10, minute = 0) {
  return new Date(`${day}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00+03:00`).toISOString();
}

function mondayOf(day) {
  const date = new Date(`${day}T00:00:00Z`);
  const weekday = (date.getUTCDay() + 6) % 7;
  return shift(day, -weekday);
}

/**
 * @param {string} today - Koşunun Türkiye günü (YYYY-AA-GG).
 * @returns {object} `createFakeDatabase` için sentetik başlangıç durumu.
 */
export function executiveStudioSeed(today) {
  const U = STUDIO_SEED_USERS;
  const P = STUDIO_SEED_PROJECTS;
  const lastWeekStart = shift(mondayOf(today), -7);
  const w = (offset) => shift(lastWeekStart, offset); // geçen haftanın günleri (0 = pazartesi)
  const lastMonthStart = resolveWindow('last_month', today).dateFrom;
  const m = (offset) => shift(lastMonthStart, offset);
  const d = (offset) => shift(today, offset);

  const people = [
    { Sicil: U.YONETICI, DisplayName: 'Selin Karahan', Username: 'skarahan', Team: 'Yönetim', Directorate: 'Mühendislik ve Sistem Entegrasyonu Direktörlüğü', Department: 'Sistem Geliştirme Müdürlüğü', Unit: 'Sistem Tasarım Birimi' },
    { Sicil: U.CAN, DisplayName: 'Can Ertem', Username: 'certem', Team: 'Veri Akışı Ekibi', Directorate: 'Mühendislik ve Sistem Entegrasyonu Direktörlüğü', Department: 'Sistem Geliştirme Müdürlüğü', Unit: 'Veri ve Entegrasyon Birimi' },
    { Sicil: U.MERT, DisplayName: 'Mert Yalçıner', Username: 'myalciner', Team: 'Entegrasyon ve Arayüz Ekibi', Directorate: 'Mühendislik ve Sistem Entegrasyonu Direktörlüğü', Department: 'Sistem Geliştirme Müdürlüğü', Unit: 'Sistem Tasarım Birimi' },
    { Sicil: U.ECE, DisplayName: 'Ece Tunalı', Username: 'etunali', Team: 'Süreç ve Kalite Ekibi', Directorate: 'Mühendislik ve Sistem Entegrasyonu Direktörlüğü', Department: 'Sistem Geliştirme Müdürlüğü', Unit: 'Veri ve Entegrasyon Birimi' },
    { Sicil: U.BURAK, DisplayName: 'Burak Şahinoğlu', Username: 'bsahinoglu', Team: 'Entegrasyon ve Arayüz Ekibi', Directorate: 'Mühendislik ve Sistem Entegrasyonu Direktörlüğü', Department: 'Sistem Geliştirme Müdürlüğü', Unit: 'Sistem Tasarım Birimi' },
    { Sicil: U.ZEYNEP, DisplayName: 'Zeynep Güleryüz', Username: 'zguleryuz', Team: 'Veri Akışı Ekibi', Directorate: 'Mühendislik ve Sistem Entegrasyonu Direktörlüğü', Department: 'Sistem Geliştirme Müdürlüğü', Unit: 'Veri ve Entegrasyon Birimi' },
    { Sicil: U.ADMIN, DisplayName: 'Sistem Yöneticisi', Username: 'sysadmin', Team: 'Yönetim', Directorate: 'Mühendislik ve Sistem Entegrasyonu Direktörlüğü', Department: 'Proje Yönetim Müdürlüğü', Unit: 'Planlama Birimi' }
  ];

  const projects = [
    { ProjectId: P.KUZEY, SourceType: 'MANUAL', ProjectCode: 'PRJ-KUZEY', ProjectName: 'Kuzey Hattı Saha Entegrasyonu ve Doğrulama Programı', LeadSicil: U.YONETICI, CalendarId: CALENDAR, IsActive: 1 },
    { ProjectId: P.MELTEM, SourceType: 'MANUAL', ProjectCode: 'PRJ-MELTEM', ProjectName: 'Meltem Veri Platformu', LeadSicil: U.YONETICI, CalendarId: CALENDAR, IsActive: 1 },
    { ProjectId: P.PUSULA, SourceType: 'MANUAL', ProjectCode: 'PRJ-PUSULA', ProjectName: 'Pusula Sürüm ve Yapılandırma Yönetimi', LeadSicil: U.YONETICI, CalendarId: CALENDAR, IsActive: 1 },
    { ProjectId: P.UFUK, SourceType: 'MANUAL', ProjectCode: 'PRJ-UFUK', ProjectName: 'Ufuk Kurumsal Raporlama Altyapısı Modernizasyonu', LeadSicil: U.CAN, CalendarId: CALENDAR, IsActive: 1 }
  ];

  const projectAccess = [
    { ProjectId: P.UFUK, Sicil: U.YONETICI, AccessLevel: 'FULL', GrantSource: 'MANUAL_GRANT', IsActive: 1 }
  ];

  const executiveScope = [U.CAN, U.MERT, U.ECE, U.BURAK, U.ZEYNEP].flatMap((employee) => [
    { ManagerSicil: U.YONETICI, EmployeeSicil: employee, ScopeType: 'UNIT' },
    { ManagerSicil: U.YONETICI, EmployeeSicil: employee, ScopeType: 'DEPARTMENT' }
  ]);

  /** Görev tanımı: [kimlik no, proje, başlık, durum, öncelik, kilometre, hedef, gerçekleşen, sorumlu, not]. */
  const rows = [
    // Geçen hafta tamamlananlar
    [1, P.KUZEY, 'Saha prototipi mekanik montajı', 'done', 'high', 1, w(3), w(2), U.MERT, 'montaj tamam. tork kontrolleri ok. saha testi için cihaz bekleniyor.'],
    [2, P.KUZEY, 'Kablaj şeması doğrulaması ve etiketleme', 'done', 'medium', 0, w(4), w(4), U.BURAK, 'kablaj etiketleri yenilendi, 3 uyumsuzluk giderildi.'],
    [3, P.MELTEM, 'Veri alım hattının performans ölçümü', 'done', 'high', 0, w(4), w(3), U.CAN, 'ölçüm tamam: dakikada 40 bin kayıt. darboğaz şema dönüşümünde.'],
    [4, P.PUSULA, 'Sürüm 3.2 yapılandırma denetimi', 'done', 'critical', 1, w(2), w(1), U.MERT, 'denetim kapandı. 2 yapılandırma sapması düzeltildi, imzalar alındı.'],
    [5, P.UFUK, 'Rapor şablonu kütüphanesinin taşınması', 'done', 'medium', 0, w(5), w(4), U.ZEYNEP, null],
    // Geçen ayın önceki haftalarında tamamlananlar
    [6, P.KUZEY, 'Ön tasarım gözden geçirme toplantısı', 'done', 'medium', 0, m(10), m(9), U.YONETICI, 'gözden geçirme yapıldı, aksiyonlar kayıtlı.'],
    [7, P.MELTEM, 'Kaynak sistem bağlantı sözleşmeleri', 'done', 'high', 0, m(14), m(15), U.CAN, 'iki kaynak sistemle sözleşme imzalandı; üçüncüsü hukuk onayında.'],
    [8, P.UFUK, 'Raporlama altyapısı kapasite planı', 'done', 'medium', 1, m(12), m(12), U.ZEYNEP, null],
    // Süren işler (dönemde hareket görenler)
    [9, P.KUZEY, 'Saha testi hazırlık ve çalıştırma', 'in-progress', 'critical', 1, d(4), null, U.MERT, 'montaj bitti. test cihazı yok. saha testi haftaya. tarih kesin değil.'],
    [10, P.MELTEM, 'Şema dönüşüm katmanının yeniden tasarımı', 'in-progress', 'high', 0, d(10), null, U.CAN, 'yeni dönüşüm katmanı prototipi hazır, yük testine girecek.'],
    [11, P.PUSULA, 'Sürüm 3.3 değişiklik paketinin derlenmesi', 'in-progress', 'high', 0, d(6), null, U.BURAK, 'paket derleniyor. bağımlı kütüphane güncellemesi bekleniyor.'],
    [12, P.UFUK, 'Yönetim panosu veri modelinin doğrulanması', 'in-progress', 'medium', 0, d(12), null, U.ZEYNEP, 'veri modeli taslağı paydaşlarla paylaşıldı.'],
    [13, P.KUZEY, 'Saha ekibi eğitim materyali', 'in-progress', 'low', 0, d(18), null, U.ECE, null],
    // Gecikenler
    [14, P.PUSULA, 'Test cihazı teslimi ve kabulü', 'in-progress', 'critical', 0, w(-2), null, U.YONETICI, 'tedarikçi teslim tarihi vermedi. kabul testi planı hazır.'],
    [15, P.MELTEM, 'Üçüncü kaynak sistem hukuk onayı', 'planned', 'high', 0, w(5), null, U.CAN, 'hukuk birimi ek madde istedi.'],
    [16, P.UFUK, 'Eski rapor arşivinin dönüştürülmesi', 'in-progress', 'medium', 0, w(6), null, U.ECE, 'arşivin %60\'ı dönüştürüldü. karakter kodlama sorunları var.'],
    // 7 gün içinde terminli
    [17, P.KUZEY, 'Saha kurulum izinlerinin alınması', 'planned', 'high', 0, d(2), null, U.BURAK, 'izin başvurusu yapıldı.'],
    [18, P.MELTEM, 'Veri kalitesi kurallarının devreye alınması', 'planned', 'medium', 1, d(5), null, U.ZEYNEP, null],
    [19, P.PUSULA, 'Sürüm 3.3 kabul testi', 'planned', 'critical', 1, d(6), null, U.MERT, null],
    // Daha ileri tarihli işler
    [20, P.UFUK, 'Raporlama altyapısının canlıya geçiş planı', 'planned', 'high', 1, d(28), null, U.ZEYNEP, null],
    [21, P.MELTEM, 'Veri platformu kullanıcı kabul belgesi', 'planned', 'medium', 0, d(35), null, U.CAN, null],
    [22, P.KUZEY, 'Saha bakım prosedürünün hazırlanması', 'planned', 'low', 0, d(40), null, U.ECE, null]
  ];

  const baselineCreation = shift(lastWeekStart, -30);
  const tasks = rows.map(([num, projectId, title, status, priority, milestone, target, actual, , note]) => {
    const start = actual ? shift(actual, -3) : null;
    const created = start && start <= baselineCreation ? shift(start, -1) : baselineCreation;
    return {
      TaskId: tid(num), ProjectId: projectId, Title: title, Status: status, Priority: priority, IsMilestone: milestone,
      TargetFinish: target, ActualStart: start, ActualFinish: actual, CreatedBySicil: U.YONETICI, CreatedAt: at(created, 9),
      // Güncellemeler veri anından önce kalır: gelecekte güncellenmiş görünen kayıt kesit sonrası değişiklik sayılır.
      UpdatedAt: at(actual ?? shift(lastWeekStart, Math.min(6, num % 7)), 11, num % 50),
      ...(note ? { Description: note } : {})
    };
  });

  const taskAssignees = rows.map(([num, , , , , , , , assignee]) => ({ TaskId: tid(num), Sicil: assignee }));

  const taskDependencies = [
    { ProjectId: P.KUZEY, TaskId: tid(9), PredecessorTaskId: tid(1), DependencyType: 'FS', LagDays: 0 },
    { ProjectId: P.KUZEY, TaskId: tid(9), PredecessorTaskId: tid(17), DependencyType: 'FS', LagDays: 0 },
    { ProjectId: P.PUSULA, TaskId: tid(19), PredecessorTaskId: tid(14), DependencyType: 'FS', LagDays: 0 },
    { ProjectId: P.PUSULA, TaskId: tid(19), PredecessorTaskId: tid(11), DependencyType: 'FS', LagDays: 0 },
    { ProjectId: P.MELTEM, TaskId: tid(18), PredecessorTaskId: tid(10), DependencyType: 'FS', LagDays: 0 }
  ];

  let auditId = 0;
  const audit = (day, hour, actor, taskNum, projectId, before, after) => {
    auditId += 1;
    const person = people.find((entry) => entry.Sicil === actor);
    return {
      AuditId: auditId, OccurredAt: at(day, hour, auditId % 50), ActorSicil: actor, ActorDisplayName: person?.DisplayName ?? '',
      ActionCode: 'UPDATE', EntityType: 'TASK', EntityId: tid(taskNum), ProjectId: projectId,
      CorrelationId: `75000000-0000-4000-8000-${String(auditId).padStart(12, '0')}`,
      BeforeJson: JSON.stringify(before), AfterJson: JSON.stringify(after)
    };
  };
  const noteOf = (num) => rows.find((row) => row[0] === num)?.[9] ?? null;
  const auditLog = [];
  // Tamamlamalar: tamamlanma gününde durum geçişi ve (varsa) son not sürümü.
  for (const [num, projectId, , status, , , , actual, assignee] of rows) {
    if (status !== 'done' || !actual) continue;
    auditLog.push(audit(actual, 15, assignee, num, projectId, { Status: 'in-progress' }, { Status: 'done', ...(noteOf(num) ? { Description: noteOf(num) } : {}) }));
  }
  // Süren ve geciken işlerin geçen haftaki not sürümleri (önceki sürüm → güncel sürüm).
  auditLog.push(audit(w(1), 10, U.MERT, 9, P.KUZEY, { Description: 'montaj sürüyor. test planı hazırlanıyor.' }, { Description: 'montaj sürüyor. saha testi için cihaz talep edildi.' }));
  auditLog.push(audit(w(3), 16, U.MERT, 9, P.KUZEY, { Description: 'montaj sürüyor. saha testi için cihaz talep edildi.' }, { Description: noteOf(9) }));
  auditLog.push(audit(w(2), 11, U.CAN, 10, P.MELTEM, { Description: null }, { Description: noteOf(10) }));
  auditLog.push(audit(w(4), 9, U.BURAK, 11, P.PUSULA, { Description: 'paket derleme başladı.' }, { Description: noteOf(11) }));
  auditLog.push(audit(w(0), 14, U.YONETICI, 14, P.PUSULA, { Description: 'tedarikçi teslimi 2 hafta içinde bekleniyor.' }, { Description: noteOf(14) }));
  auditLog.push(audit(w(2), 13, U.ZEYNEP, 12, P.UFUK, { Description: null }, { Description: noteOf(12) }));
  auditLog.push(audit(w(4), 17, U.ECE, 16, P.UFUK, { Description: 'arşivin %40\'ı dönüştürüldü.' }, { Description: noteOf(16) }));
  auditLog.push(audit(w(3), 10, U.CAN, 15, P.MELTEM, { Description: null }, { Description: noteOf(15) }));
  auditLog.push(audit(w(1), 15, U.BURAK, 17, P.KUZEY, { Description: null }, { Description: noteOf(17) }));

  return {
    people,
    systemAdminSicils: [U.ADMIN],
    executiveScope,
    calendars: [{ CalendarId: CALENDAR, Name: 'Türkiye Standart', TimeZone: 'Europe/Istanbul', IsDefault: 1, IsActive: 1, WorkingDays: [1, 2, 3, 4, 5], Holidays: [] }],
    projects,
    projectAccess,
    corporateProjects: [],
    corporateProjectAccess: [],
    wbs: [],
    tasks,
    taskAssignees,
    taskDependencies,
    auditLog
  };
}
