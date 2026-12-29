/**
 * Karar Destek'in SENTETİK kurum verisi: iki direktörlük, dört müdürlük, sekiz
 * birim ve bir yıllık iş akışı. Gerçek kişi, proje ya da kurum bilgisi içermez.
 *
 * Akış gün gün benzetilir: iş gelir, kişinin kuyruğuna girer, termine göre seçilip
 * biter. Her birimin akışı bilinçli olarak farklıdır; beklenen bulgu `UNITS`
 * içindeki `story` alanında yazılıdır. Aynı gün ve ölçek hep aynı veriyi üretir.
 */
import { uiRunDay } from '../../scripts/ui-acceptance/uiSeed.mjs';
import { createRandom, seedOf } from '../../src/scheduling/flow/random.js';

const CAL = '41000000-0000-4000-8000-000000000001';
const guid = (family, n) => `${family}000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const DAY = 86400000;
const HISTORY_DAYS = 400;

export const DECISION_PROFILES = Object.freeze({ sector: 930001, director: 930010, manager: 930011, lead: 930101, member: 930102, projectLead: 930203, newcomer: 930990 });

/**
 * `demand`: haftalık gelen iş, `pace`: haftada bitirilebilen iş. İkisi de gün
 * cinsinden (0 bugün) değişebilen fonksiyonlardır.
 */
export const UNITS = Object.freeze([
  { id: 1, directorate: 'Görev Sistemleri', department: 'Gömülü Yazılım', unit: 'Uygulama Yazılımı', people: 8, demand: (day) => (day > -56 ? 17 : 11.5), pace: () => 13.6, long: 0.4, story: 'Son sekiz haftada gelen iş arttı; birikim büyüyor.' },
  { id: 2, directorate: 'Görev Sistemleri', department: 'Gömülü Yazılım', unit: 'Altyapı Yazılımı', people: 5, demand: () => 6.5, pace: () => 9.2, long: 0.3, story: 'Dengeli akış.' },
  { id: 3, directorate: 'Görev Sistemleri', department: 'Donanım Tasarımı', unit: 'Kart Tasarımı', people: 5, demand: () => 5, pace: () => 6.6, long: 0.62, story: 'Az sayıda, uzun süren iş; yaşlanma belirgin.' },
  { id: 4, directorate: 'Görev Sistemleri', department: 'Donanım Tasarımı', unit: 'Mekanik Tasarım', people: 4, demand: (day) => (day > -70 ? 3.4 : 6.6), pace: () => 7.1, long: 0.45, story: 'Birikim eriyor.' },
  { id: 5, directorate: 'Destek Sistemleri', department: 'Test ve Doğrulama', unit: 'Laboratuvar Testleri', people: 5, demand: (day) => (day > -38 && day <= -31 ? 38 : 6.5), pace: () => 9, long: 0.26, story: 'Beş hafta önce tek seferlik iş yığını geldi.' },
  { id: 6, directorate: 'Destek Sistemleri', department: 'Test ve Doğrulama', unit: 'Saha Testleri', people: 4, demand: () => 5.4, pace: () => 7.8, long: 0.3, story: 'Dengeli, yinelenen işi çok.' },
  { id: 7, directorate: 'Destek Sistemleri', department: 'Tedarik ve Lojistik', unit: 'Malzeme Planlama', people: 4, demand: () => 4.6, pace: () => 6.6, long: 0.3, story: 'Yinelenen iş ağırlıklı.' },
  { id: 8, directorate: 'Destek Sistemleri', department: 'Tedarik ve Lojistik', unit: 'Tedarik İşlemleri', people: 5, demand: () => 6.2, pace: (day) => (day > -42 ? 4.6 : 9.2), long: 0.28, story: 'Son altı haftada tamamlama temposu düştü.' }
]);

const FIRST = ['Aslı', 'Barış', 'Ceren', 'Derya', 'Emre', 'Figen', 'Gökhan', 'Hande', 'İlker', 'Jale', 'Kaan', 'Leyla', 'Mert', 'Nazlı', 'Onur', 'Pelin', 'Rıza', 'Seda', 'Tolga', 'Umut', 'Volkan', 'Yasemin', 'Zafer', 'Bahar', 'Cihan', 'Defne', 'Erdem', 'Gülşen', 'Halil', 'Irmak'];
const LAST = ['Akın', 'Bilgin', 'Coşkun', 'Doğan', 'Ergin', 'Fidan', 'Güler', 'Işık', 'Kılıç', 'Korkmaz', 'Koç', 'Özer', 'Polat', 'Sezer', 'Şimşek', 'Tunç', 'Uysal', 'Yalçın', 'Yurt', 'Çınar', 'Ünal', 'Başar', 'Candan', 'Demirel', 'Erdoğdu', 'Soylu', 'Karaca'];

const WORK = Object.freeze({
  1: [['Görüntü işleme modülü', 'Harita arayüzü', 'Kayıt servisi', 'Alarm ekranı', 'Mesaj ayrıştırıcı', 'Eğitim kipi'], ['hata düzeltmesi', 'birim testleri', 'kod gözden geçirmesi', 'arayüz güncellemesi', 'başarım ölçümü', 'sürüm notu']],
  2: [['Haberleşme katmanı', 'Önyükleyici', 'Günlük altyapısı', 'Zamanlayıcı', 'Derleme hattı'], ['sürüm yükseltmesi', 'bellek incelemesi', 'uyarlama', 'gözden geçirme', 'arıza incelemesi']],
  3: [['Güç kartı', 'İşlemci kartı', 'Arabirim kartı', 'Sensör kartı'], ['şema tasarımı', 'yerleşim çizimi', 'ısıl çözümleme', 'prototip kabulü', 'malzeme listesi']],
  4: [['Kabin', 'Soğutma bloğu', 'Montaj ayağı', 'Taşıma sandığı'], ['katı modeli', 'teknik resmi', 'dayanım hesabı', 'tolerans incelemesi']],
  5: [['Titreşim testi', 'Isıl çevrim testi', 'Elektromanyetik uyum testi', 'Yazılım kabul testi'], ['hazırlığı', 'koşumu', 'rapor taslağı', 'bulgu kapatması', 'düzenek kurulumu']],
  6: [['Saha gösterimi', 'Araç üstü deneme', 'Uzun süreli çalışma denemesi'], ['planı', 'kurulumu', 'veri toplaması', 'sonuç özeti']],
  7: [['Kritik malzeme', 'Yedek parça', 'Uzun teslim süreli parça'], ['ihtiyaç listesi', 'stok sayımı', 'sevk planı', 'eksik takibi']],
  8: [['Bağlantı elemanı', 'Kablo takımı', 'Ölçüm cihazı', 'Yarı iletken'], ['teklif değerlendirmesi', 'sipariş açılışı', 'giriş kontrolü', 'sözleşme taslağı', 'teslimat takibi']]
});
const ROUTINE = [
  { title: 'Haftalık durum toplantısı notları', monthly: false },
  { title: 'Haftalık risk gözden geçirmesi', monthly: false },
  { title: 'Aylık bakım kontrolü', monthly: true },
  { title: 'Aylık ilerleme özeti', monthly: true }
];
const PROJECTS = ['Yakın Gözlem Sistemi', 'Taşınabilir Komuta Birimi', 'Saha Haberleşme Ağı', 'Eğitim Benzeticisi', 'Araç Üstü Görüntüleme', 'Kestirimci Bakım', 'Yer İstasyonu Yenileme', 'Güç Yönetimi', 'Ortak Test Altyapısı', 'Lojistik Destek Paketi'];

/** Bir gündeki olay sayısı; beklentisi `rate` olan Poisson çekimi. */
function poisson(rate, random) {
  const limit = Math.exp(-rate);
  let count = 0;
  for (let product = random(); product > limit; product *= random()) count += 1;
  return count;
}

function allowedDays(unit, random) {
  const draw = random();
  if (draw < 0.04) return null;
  if (draw < 0.04 + unit.long) return 20 + Math.floor(random() * 45);
  return draw < 0.5 ? 2 + Math.floor(random() * 5) : 7 + Math.floor(random() * 13);
}

function generatedDue(unit, random, weekday, day) {
  const drawn = allowedDays(unit, random);
  // Hafta sonuna gelen termin önceki cumaya alınır.
  return drawn == null ? null : Math.max(0, drawn - Math.max(0, weekday(day + drawn) - 5));
}

/** Bir birimin görevleri: kişi kuyruklarıyla günlük benzetim. */
function unitTasks(unit, people, projects, { random, scale, weekday }) {
  const queue = [];
  const tasks = [];
  // İş kişilere eşit dağılmaz; iki kişi belirgin biçimde daha çok iş alır.
  const weights = people.map((_, index) => [1.2, 1.8, 1, 1.4, 0.7, 0.6][index % 6]);
  const total = weights.reduce((sum, value) => sum + value, 0);
  const pickPerson = () => {
    let draw = random() * total;
    return people[weights.findIndex((weight) => { draw -= weight; return draw <= 0; })] ?? people[0];
  };
  const [subjects, actions] = WORK[unit.id];
  for (let day = -HISTORY_DAYS; day <= 0; day += 1) {
    if (weekday(day) > 5) continue;
    for (let count = poisson(unit.demand(day) * scale / 5, random); count > 0; count -= 1) {
      const allowed = generatedDue(unit, random, weekday, day);
      const task = {
        title: `${subjects[Math.floor(random() * subjects.length)]} ${actions[Math.floor(random() * actions.length)]}`,
        project: projects[Math.floor(random() * random() * projects.length)], created: day, due: allowed == null ? null : day + allowed,
        assignees: [pickPerson()], priority: ['low', 'medium', 'medium', 'high', 'critical'][Math.floor(random() * 5)], effort: 0.4 + random() * 1.2 + (allowed >= 20 ? 0.6 : 0),
        // İşin kendi süresi vardır; kişi boş olsa da bu günden önce bitmez.
        ready: day + Math.floor((allowed ?? 14) * (0.2 + random() * 0.55))
      };
      if (random() < 0.05) task.assignees.push(people.find((person) => person !== task.assignees[0]) ?? people[0]);
      queue.push(task);
      tasks.push(task);
    }
    // Tempo kişi başınadır ama boş kalan kişi arkadaşının işini almaz: dengesizlik böyle doğar.
    for (let index = 0; index < people.length; index += 1) {
      let slots = poisson(unit.pace(day) * scale / 5 * (0.4 + 0.6 * weights[index] / total * people.length) / people.length * 1.12, random);
      const own = queue.filter((task) => task.assignees[0] === people[index] && task.ready <= day);
      own.sort((left, right) => (left.due ?? day + 40) + left.effort * 6 - (right.due ?? day + 40) - right.effort * 6 || left.created - right.created);
      for (const task of own) {
        if (!slots) break;
        if (random() < 0.12) continue;
        slots -= 1;
        task.finish = day;
        task.start = Math.max(task.created, day - Math.floor(random() * 6));
        queue.splice(queue.indexOf(task), 1);
      }
    }
  }
  for (const task of queue) task.start = random() < 0.35 ? Math.min(0, task.created + 1 + Math.floor(random() * 5)) : null;
  return tasks;
}

function seriesTasks(unit, people, projects, { random, weekday }) {
  const tasks = [];
  ROUTINE.slice(0, unit.id >= 6 ? 4 : 2).forEach(({ title, monthly }, index) => {
    const owner = people[index % people.length];
    const parent = { title, project: projects[0], created: -HISTORY_DAYS + 2, assignees: [owner], priority: 'medium', rule: monthly ? 'FREQ=WEEKLY;INTERVAL=4;BYDAY=MO' : 'FREQ=WEEKLY;INTERVAL=1;BYDAY=TH', repeats: [] };
    for (let day = -HISTORY_DAYS + 3; day <= 84; day += 1) {
      if (weekday(day) !== (monthly ? 1 : 4)) continue;
      if (monthly && Math.floor((day + HISTORY_DAYS) / 7) % 4) continue;
      const late = random() < 0.12 ? 2 + Math.floor(random() * 4) : 0;
      const finish = day + 1 + late;
      parent.repeats.push({ title, project: projects[0], created: parent.created, occurrence: day, due: day + 1, assignees: [owner], priority: 'medium', ...(finish <= 0 ? { finish, start: day } : { start: null }) });
    }
    tasks.push(parent);
  });
  return tasks;
}

export function decisionSupportSeed(today = uiRunDay(), { scale = 1 } = {}) {
  const base = Date.parse(`${today}T00:00:00Z`);
  const iso = (day) => new Date(base + day * DAY).toISOString().slice(0, 10);
  const weekday = (day) => new Date(base + day * DAY).getUTCDay() || 7;
  const random = createRandom(seedOf(`karar-destek:${scale}`));
  const people = [];
  const executiveScope = [];
  let names = 0;
  const person = (Sicil, details) => {
    names += 1;
    const row = { Sicil, DisplayName: `${FIRST[(names * 7) % FIRST.length]} ${LAST[(names * 5) % LAST.length]}`, Username: `kisi${Sicil}`, Sector: 'Sistem Çözümleri', ...details };
    people.push(row);
    return Sicil;
  };
  person(DECISION_PROFILES.sector, { JobTitle: 'Genel Müdür Yardımcısı ve Sektör Başkanı' });
  const manages = (manager, employees, ScopeType) => executiveScope.push(...employees.map((EmployeeSicil) => ({ ManagerSicil: manager, EmployeeSicil, ScopeType })));
  const directors = new Map();
  const managers = new Map();
  const staff = [];
  for (const unit of UNITS) {
    const place = { Directorate: unit.directorate };
    if (!directors.has(unit.directorate)) directors.set(unit.directorate, person(930010 + directors.size * 10, { ...place, JobTitle: 'Direktör' }));
    const departmentPlace = { ...place, Department: unit.department };
    if (!managers.has(unit.department)) managers.set(unit.department, person(directors.get(unit.directorate) + 1 + (managers.size % 2), { ...departmentPlace, JobTitle: 'Müdür' }));
    const members = Array.from({ length: Math.round(unit.people * Math.max(1, scale)) }, (_, index) => person(930000 + unit.id * 100 + index + 1, { ...departmentPlace, Unit: unit.unit, JobTitle: index ? 'Uzman' : 'Ekip Lideri' }));
    staff.push({ unit, members });
    manages(members[0], members, 'UNIT');
    manages(managers.get(unit.department), members, 'DEPARTMENT');
    manages(directors.get(unit.directorate), members, 'DIRECTORATE');
    manages(DECISION_PROFILES.sector, members, 'DIRECTORATE');
  }
  for (const [department, manager] of managers) manages(directors.get(UNITS.find((unit) => unit.department === department).directorate), [manager], 'DIRECTORATE');
  person(DECISION_PROFILES.newcomer, { Directorate: 'Görev Sistemleri', Department: 'Gömülü Yazılım', Unit: 'Uygulama Yazılımı', JobTitle: 'Uzman' });

  // Son iki proje uygulamada açılmıştır; ötekiler kurumsaldır ve yöneticiler kendi personeline orada iş atayabilir.
  const projects = PROJECTS.map((ProjectName, index) => ({ ProjectId: guid('12', index + 1), SourceType: index < PROJECTS.length - 2 ? 'CORPORATE' : 'MANUAL', ProjectCode: `SÇ-${String(index + 1).padStart(2, '0')}`, ProjectName,
    LeadSicil: index === 0 ? DECISION_PROFILES.projectLead : staff[index % staff.length].members[0], CalendarId: CAL }));
  const tasks = [];
  const taskAssignees = [];
  let serial = 0;
  const push = (task, parentId = null) => {
    serial += 1;
    const id = guid('22', serial);
    const done = task.finish != null;
    // Bitiş günü yazılmamış tamamlanmış görev, gerçek kayıtlardaki eksiği temsil eder.
    const undated = done && serial % 71 === 0;
    const plannedStart = task.occurrence ?? task.created;
    const [Status, Progress] = done ? ['done', 100] : task.start == null ? ['planned', 0] : ['in-progress', 40];
    tasks.push({
      TaskId: id, ProjectId: projects[task.project].ProjectId, Title: task.title, Priority: task.priority, CalendarId: CAL,
      Status, Progress,
      CreatedAt: `${iso(task.created)}T${String(7 + (serial % 9)).padStart(2, '0')}:20:00.000Z`, CreatedBySicil: task.assignees[0],
      PlannedStart: iso(plannedStart), PlannedFinish: task.due == null ? null : iso(Math.max(task.due, plannedStart)), TargetFinish: task.due == null ? null : iso(task.due),
      ActualStart: task.start == null ? null : iso(task.start), ActualFinish: done && !undated ? iso(task.finish) : null,
      RecurrenceRule: task.rule ?? null, RecurrenceParentTaskId: parentId, RecurrenceOccurrenceDate: task.occurrence == null ? null : iso(task.occurrence)
    });
    for (const Sicil of task.assignees) taskAssignees.push({ TaskId: id, Sicil });
    return id;
  };
  staff.forEach(({ unit, members }, index) => {
    const own = [index % PROJECTS.length, (index * 3 + 1) % PROJECTS.length, (index + 5) % PROJECTS.length];
    const context = { random, scale, weekday };
    unitTasks(unit, members, own, context).forEach((task) => push(task));
    for (const parent of seriesTasks(unit, members, own, context)) {
      const [firstRepeat, ...rest] = parent.repeats;
      const parentId = push({ ...firstRepeat, rule: parent.rule });
      rest.forEach((repeat) => push(repeat, parentId));
    }
  });
  projects.slice(0, 5).forEach((project, index) => push({ title: `${project.ProjectName} kabulü`, project: index, created: -200, due: 12 + index * 17, assignees: [project.LeadSicil], priority: 'high', start: null }));
  tasks.slice(-5).forEach((task) => { task.IsMilestone = 1; });
  return {
    people, systemAdminSicils: [], executiveScope, projects, projectAccess: [], tasks, taskAssignees,
    corporateProjectAccess: projects.filter((project) => project.SourceType === 'CORPORATE').map((project) => ({ Sicil: project.LeadSicil, ProjectCode: project.ProjectCode, RoleCode: 'PROJECT_MANAGER' })),
    calendars: [{ CalendarId: CAL, Name: 'Türkiye Standart', TimeZone: 'Europe/Istanbul', IsDefault: 1, IsActive: 1, WorkingDays: [1, 2, 3, 4, 5], Holidays: [] }]
  };
}

const STATUS = Object.freeze({ done: 'done', planned: 'todo', 'in-progress': 'in_progress' });

/** Aynı verinin, istemcinin yetkili anlık görüntüsündeki görev ve kişi biçimi. Saf hesap sınamaları bunu kullanır. */
export function decisionSupportSnapshot(today, options) {
  const seed = decisionSupportSeed(today, options);
  const assignees = Map.groupBy(seed.taskAssignees, (row) => row.TaskId);
  const names = new Map(seed.people.map((person) => [person.Sicil, person.DisplayName]));
  return {
    today, seed,
    people: seed.people.map((person) => ({
      id: String(person.Sicil), name: person.DisplayName, role: person.JobTitle,
      organization: { sector: person.Sector, directorate: person.Directorate, department: person.Department, unit: person.Unit }
    })),
    projects: seed.projects.map((project) => ({ id: project.ProjectId, code: project.ProjectCode, name: project.ProjectName, accessLevel: 'FULL' })),
    tasks: seed.tasks.map((row) => {
      const ids = (assignees.get(row.TaskId) || []).map((entry) => entry.Sicil);
      return {
        id: row.TaskId, projectId: row.ProjectId, task: row.Title, status: STATUS[row.Status], priority: row.Priority, isMilestone: Boolean(row.IsMilestone),
        createdAt: row.CreatedAt, targetFinish: row.TargetFinish, plannedStart: row.PlannedStart, plannedFinish: row.PlannedFinish, actualStart: row.ActualStart, actualFinish: row.ActualFinish,
        recurrence: row.RecurrenceRule, recurrenceParentId: row.RecurrenceParentTaskId, recurrenceOccurrenceDate: row.RecurrenceOccurrenceDate,
        assigneeIds: ids.map(String), assigneeCount: ids.length, sorumlu: ids.map((sicil) => names.get(sicil))
      };
    })
  };
}
