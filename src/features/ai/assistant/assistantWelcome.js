import { directorateKey, departmentKey, organizationValue, unitKey } from '../../../domain/organization/organizationHierarchy.js';
import { addDays, startOfWeek } from '../../../scheduling/dates/index.js';
import { focusTasks, resolveHomeFocus } from '../../dashboard/homeFocus.js';
import { dayDistances, isMilestone, isOpen, projectComparison } from '../../dashboard/homeMetrics.js';

/**
 * Bilgin'in karşılama ekranı: taşın yedi yüzü, bir cümle ve üç soru.
 *
 * Bütün sayılar tarayıcıda zaten yüklü olan yetkili görevlerden çıkar; istek
 * atılmaz, model çağrılmaz. Düzey yalnız hangi özetin gösterileceğini seçer:
 * yetki vermez, veri açmaz ve sunucuya bildirilmez.
 */

/** Karşılamanın beş düzeyi, en alttan en üste. */
export const ASSISTANT_LEVELS = Object.freeze(['member', 'lead', 'manager', 'director', 'sector']);

/** Unvan "Sektör Başkanı" ile bitmeli ya da ardından ayraç gelmelidir: "Sektör Başkanı Asistanı" bu düzey değildir. */
const SECTOR_HEAD = /sektör başkanı(?=$|\s*[-–—/,(])/;

function managementReach(currentUser, people, assignmentScopeSicils) {
  const ownId = currentUser?.id == null ? null : String(currentUser.id);
  const managed = new Set(Array.from(assignmentScopeSicils, String).filter((id) => id !== ownId));
  const reach = { directorate: new Set(), department: new Set(), unit: new Set() };
  for (const person of people) {
    if (!managed.has(String(person.id))) continue;
    if (organizationValue(person, 'directorate')) reach.directorate.add(directorateKey(person));
    if (organizationValue(person, 'department')) reach.department.add(departmentKey(person));
    if (organizationValue(person, 'unit')) reach.unit.add(unitKey(person) || JSON.stringify([directorateKey(person), organizationValue(person, 'unit')]));
  }
  return reach;
}

/**
 * Kullanıcının düzeyi. Sektör başkanlığı kayıtlarda rol olarak tutulmaz; unvandan
 * ya da birden çok direktörlüğe yayılan yönetim kapsamından anlaşılır. Öteki
 * düzeyler yönetim kapsamının genişliğinden ve kişinin kurumsal yerinden çıkar.
 */
export function assistantLevel({ currentUser = null, people = [], isExecutive = false, assignmentScopeSicils = [] } = {}) {
  const title = String(currentUser?.role || '').toLocaleLowerCase('tr').replace(/\s+/g, ' ').trim();
  if (SECTOR_HEAD.test(title)) return 'sector';
  if (!isExecutive) return 'member';
  const reach = managementReach(currentUser, people, assignmentScopeSicils);
  const own = (field) => Boolean(organizationValue(currentUser, field));
  if (reach.directorate.size > 1 || (own('sector') && !own('directorate'))) return 'sector';
  if (reach.department.size > 1 || (own('directorate') && !own('department'))) return 'director';
  if (reach.unit.size > 1 || (own('department') && !own('unit'))) return 'manager';
  return 'lead';
}

/**
 * Düzey ile ana sayfa odağının birleşimi. "İşlerim" herkeste kişinin kendi
 * işlerini, "Projeler" her düzeyde proje özetini gösterir. Yönetim kapsamı
 * olmayan kişiye ekip özeti sunulmaz: Bilgin o soruları yanıtlayamaz.
 */
export function assistantAudience(level, homeFocus, { isExecutive = false } = {}) {
  const focus = resolveHomeFocus(homeFocus, { isExecutive: isExecutive || level === 'sector' });
  if (focus === 'mine') return 'member';
  if (focus === 'projects') return 'director';
  return level;
}

/** Kurumsal karşılaştırmayı sunucu yalnız yönetim kapsamı olana yanıtlar; kapsamı olmayana aynı yerde proje sıralaması önerilir. */
const NEEDS_SCOPE = 'kapsam';
const WITHOUT_SCOPE = ['Layers', 'Projeleri açık görev sayısına göre sırala.'];

const QUESTIONS = Object.freeze({
  member: [
    ['Alert', 'Kaç gecikmiş görevim var ve hangileri?'],
    ['Calendar', 'Bu hafta termini olan görevlerim neler?'],
    ['Activity', 'Bugün görevlerimde neler değişti?']
  ],
  lead: [
    ['Users', 'Ekibimde kimde kaç açık ve gecikmiş görev var?'],
    ['Alert', 'Ekibimin gecikmiş görevleri hangileri, ne kadar süredir gecikiyorlar?'],
    ['Check', 'Son yedi günde ekibimde hangi görevler tamamlandı?']
  ],
  manager: [
    ['Hierarchy', 'Birimlere göre ekibimin açık ve gecikmiş görev sayılarını karşılaştır.'],
    ['Users', 'Ekibimde iş yükü kişilere nasıl dağılıyor?'],
    ['Alert', 'Ekibimin en uzun süredir geciken görevleri hangileri?']
  ],
  director: [
    ['Briefcase', 'Hangi projelerde en çok gecikme var?'],
    ['Diamond', 'Önümüzdeki 30 günde termini olan kilometre taşları hangileri?'],
    ['Hierarchy', 'Müdürlüklere göre açık ve gecikmiş görev sayılarını karşılaştır.', NEEDS_SCOPE]
  ],
  sector: [
    ['Hierarchy', 'Bütün müdürlükleri açık ve gecikmiş görev sayılarına göre karşılaştır.', NEEDS_SCOPE],
    ['Briefcase', 'Gecikmesi en fazla olan projeler hangileri?'],
    ['Diamond', 'Gecikmiş kilometre taşları hangi projelerde?']
  ]
});

const day = (value, options) => value.toLocaleDateString('tr-TR', options);
const FULL_DAY = { day: 'numeric', month: 'long', year: 'numeric' };
const lower = (text) => text.toLocaleLowerCase('tr');

/** Yüzün tonu: sayının en yoğun döneme oranı; küçük sayılar koyu görünmesin diye ölçek en az dörttür. */
function withTones(faces) {
  const scale = Math.max(4, ...faces.map((face) => face.count));
  return faces.map((face) => ({ ...face, tone: face.count ? Math.max(1, Math.ceil((face.count / scale) * 4)) : 0 }));
}

function busiest(faces) {
  const top = faces.reduce((best, face) => (face.count > best.count ? face : best), faces[0]);
  return top.count > 1 ? top : null;
}

const SUBJECTS = Object.freeze({
  member: { has: (count) => `Önümüzdeki yedi günde ${count} tesliminiz var`, none: 'Önümüzdeki yedi günde tesliminiz yok', idle: 'Üzerinizde açık iş yok.', late: (count) => `${count} işiniz gecikmiş.`, whose: '' },
  lead: { has: (count) => `Ekibinizin önümüzdeki yedi günde ${count} teslimi var`, none: 'Ekibinizin önümüzdeki yedi günde teslimi yok', idle: 'Ekibinizde açık iş yok.', late: (count) => `${count} iş gecikmiş.`, whose: 'Ekibimin ' },
  manager: { has: (count) => `Müdürlüğünüzün önümüzdeki yedi günde ${count} teslimi var`, none: 'Müdürlüğünüzün önümüzdeki yedi günde teslimi yok', idle: 'Müdürlüğünüzde açık iş yok.', late: (count) => `${count} iş gecikmiş.`, whose: 'Ekibimin ' }
});

/** Yedi gün: kişinin ya da yönettiği kişilerin açık görevleri, termin gününe göre. */
function dayWelcome(audience, open, today) {
  const words = SUBJECTS[audience];
  const daysLeft = dayDistances(today);
  const counts = Array(7).fill(0);
  let overdue = 0;
  for (const task of open) {
    if (!task.targetFinish) continue;
    const distance = daysLeft(task.targetFinish);
    if (distance < 0) overdue += 1;
    else if (distance < 7) counts[distance] += 1;
  }
  const possessed = audience === 'member' ? 'görevlerim' : 'görevleri';
  const faces = withTones(counts.map((count, index) => {
    const date = addDays(today, index);
    const when = index ? `${day(date, FULL_DAY)} ${day(date, { weekday: 'long' })} günü` : 'Bugün';
    return {
      key: index,
      count,
      label: index ? day(date, { weekday: 'short' }) : 'Bugün',
      name: `${index ? '' : 'Bugün, '}${day(date, { day: 'numeric', month: 'long', weekday: 'long' })}: ${count ? `${count} teslim` : 'teslim yok'}`,
      word: index ? lower(day(date, { weekday: 'long' })) : 'bugün',
      question: audience === 'member'
        ? `${when} termini olan ${possessed} hangileri?`
        : `${words.whose}${index ? when : 'bugün'} termini olan ${possessed} hangileri?`
    };
  }));
  const total = counts.reduce((sum, count) => sum + count, 0);
  const peak = audience === 'member' ? null : busiest(faces);
  const first = faces.find((face) => face.count);
  const detail = !total ? '' : audience === 'member' ? `, ilki ${first.word}` : peak ? `, en yoğun gün ${peak.word}` : '';
  const sentence = open.length
    ? `${total ? words.has(total) : words.none}${detail}. ${overdue ? words.late(overdue) : 'Geciken iş yok.'}`
    : words.idle;
  return { group: 'Önümüzdeki yedi gün, teslim sayıları', faces, sentence };
}

/** Yedi hafta: açık kilometre taşları; hiç yoksa haftalık teslimler. */
function weekWelcome(audience, tasks, today, { people, projects, missingProjects }) {
  const open = tasks.filter(isOpen);
  const first = startOfWeek(today);
  const daysInto = dayDistances(first);
  const due = Array(7).fill(0);
  const planned = Array(7).fill(0);
  const deliveries = Array(7).fill(0);
  for (const task of open) {
    const date = task.targetFinish || task.plannedFinish || task.plannedStart;
    if (!date) continue;
    const index = Math.floor(daysInto(date) / 7);
    if (index < 0 || index >= 7) continue;
    if (task.targetFinish) deliveries[index] += 1;
    if (isMilestone(task)) (task.targetFinish ? due : planned)[index] += 1;
  }
  // Standart kilometre taşı okuması termini süzer. Aynı haftada iki
  // ölçüt varsa terminsiz taşları sorgu sayısına katmadan ayrıca bildir.
  const marked = due.some(Boolean) || planned.some(Boolean);
  const counts = marked ? due.map((count, i) => count || planned[i]) : deliveries;
  const separate = [];
  const [unit, noun] = marked ? ['kilometre taşı', 'kilometre taşları'] : ['teslim', 'görevler'];
  const faces = withTones(counts.map((count, index) => {
    const start = addDays(first, index * 7);
    const word = index ? `${day(start, { day: 'numeric', month: 'long' })} haftası` : 'bu hafta';
    const timing = !due[index] && planned[index] ? 'planlanan ve termini olmayan' : 'termini olan';
    if (due[index] && planned[index]) separate.push(word + ' ' + planned[index]);
    return {
      key: index,
      count,
      label: index ? day(start, { day: 'numeric', month: 'short' }) : 'Bu hafta',
      name: `${index ? word : 'Bu hafta'}: ${count ? `${count} ${timing} ${unit}` : `${unit} yok`}`,
      word,
      question: index
        ? `${day(start, FULL_DAY)} ile ${day(addDays(start, 6), FULL_DAY)} arasında ${timing} açık ${noun} hangileri?`
        : `Bu hafta ${timing} açık ${noun} hangileri?`
    };
  }));
  const total = (marked ? due.concat(planned) : deliveries).reduce((sum, count) => sum + count, 0);
  const peak = separate.length ? null : busiest(faces);
  const peakText = peak ? `, en yoğunu ${peak.word}` : '';
  const span = 'Bu haftadan başlayarak yedi haftada';
  const outlook = marked ? `${span} ${total} açık kilometre taşı var${peakText}.`
    : total ? `${span} açık kilometre taşı yok, ${total} teslim var${peakText}.`
      : `${span} açık kilometre taşı ya da teslim yok.`;
  const extra = separate.length ? 'Haftalık termin sayılarına dahil olmayan planlı taşlar (' + separate.join(', ') + ').' : '';
  const lead = audience === 'sector' ? directorateDelay(open, today, people) : planDelay(tasks, today, projects, missingProjects);
  return { group: `Bu haftadan başlayarak yedi hafta, ${unit} sayıları`, faces, sentence: [lead, outlook, extra].filter(Boolean).join(' ') };
}

/** Planının gerisindeki projeler. Bir bölümü görülemeyen ya da yüklenmemiş proje için hüküm verilmez; bu, cümlede söylenir. */
function planDelay(tasks, today, projects, missingProjects) {
  const rows = projectComparison(tasks, today, projects, missingProjects);
  const known = rows.filter((row) => row.gap != null);
  if (!known.length) return '';
  const behind = known.filter((row) => row.gap < 0).length;
  const count = known.length;
  const ids = new Set(known.map((row) => String(row.id)));
  const incomplete = count < rows.length || projects.some((project) => !ids.has(String(project.id))) || Boolean(missingProjects?.size);
  const scope = `${incomplete ? 'Kayıtları tam olan ' : ''}${count} proje`;
  if (!behind) return incomplete ? `${scope}de planının gerisinde kalan yok.` : 'Planının gerisinde kalan proje yok.';
  if (behind < count) return `${scope}den ${behind} tanesi planının gerisinde.`;
  return `${scope}${count > 1 ? 'nin tümü' : ''} planının gerisinde.`;
}

/** Gecikmenin en çok toplandığı direktörlük. Birden çok direktörlükten sorumlusu olan görev her birinde bir kez sayılır. */
function directorateDelay(open, today, people) {
  const daysLeft = dayDistances(today);
  const late = open.filter((task) => task.targetFinish && daysLeft(task.targetFinish) < 0);
  if (!late.length) return 'Geciken iş yok.';
  const directorates = new Map(people.map((person) => [String(person.id), organizationValue(person, 'directorate')]));
  const counts = new Map();
  for (const task of late) {
    const ids = task.assigneeIds || [];
    if (task.assigneeCount > ids.length || ids.some((id) => !directorates.get(String(id)))) return `${late.length} iş gecikmiş.`;
    for (const name of new Set((task.assigneeIds || []).map((id) => directorates.get(String(id))).filter(Boolean))) {
      counts.set(name, (counts.get(name) || 0) + 1);
    }
  }
  const [top] = [...counts].sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0], 'tr'));
  return top && counts.size > 1
    ? `${late.length} iş gecikmiş; en çoğu ${top[0]} kapsamında (${top[1]}).`
    : `${late.length} iş gecikmiş.`;
}

/**
 * Karşılamanın içeriği.
 *
 * @param {object} workspace kabuktaki yetkili veri: `tasks`, `people`, `projects`, `today`, `currentUser`,
 *   `isExecutive`, `assignmentScopeSicils`, `homeFocus`, `missingProjects`
 * @returns {{audience: string, sentence: string, group: string, faces: object[], questions: string[][]}}
 */
export function assistantWelcome({ tasks = [], people = [], projects = [], today, currentUser = null, isExecutive = false, assignmentScopeSicils = [], homeFocus = 'auto', missingProjects = null }) {
  const level = assistantLevel({ currentUser, people, isExecutive, assignmentScopeSicils });
  const audience = assistantAudience(level, homeFocus, { isExecutive });
  const weekly = audience === 'director' || audience === 'sector';
  const own = weekly ? tasks : focusTasks(tasks, audience === 'member' ? 'mine' : 'team', {
    currentUserId: currentUser?.id, teamIds: new Set(Array.from(assignmentScopeSicils, String).filter((id) => id !== String(currentUser?.id)))
  });
  const summary = weekly ? weekWelcome(audience, own, today, { people, projects, missingProjects }) : dayWelcome(audience, own.filter(isOpen), today);
  return {
    ...summary,
    audience,
    // Sayı, saydığı sözcükten satır sonunda ayrılmaz.
    sentence: summary.sentence.replace(/(\d) /g, '$1\u00a0'),
    questions: QUESTIONS[audience].map(([icon, text, needs]) => (needs === NEEDS_SCOPE && !isExecutive ? WITHOUT_SCOPE : [icon, text]))
  };
}
