import { departmentKey, organizationValue, unitKey } from '../../../domain/organization/organizationHierarchy.js';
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

/**
 * Yönetilen en üst kademe karşılamanın düzeyidir. Kademeyi `MR_V_ExecutiveScope`, İK kaydının yönetici sütunlarından kurar:
 * `direktorluk_yonetici_sicil` → direktör, `mudurluk_yonetici_sicil` → müdür, `birim_yonetici_sicil` → ekip lideri.
 */
const MANAGED_LEVELS = Object.freeze([['directorate', 'director'], ['department', 'manager'], ['unit', 'lead']]);

/** Sektör başkanının kurumsal rehberdeki unvanı; İK kaydında sektörün yönetici sütunu yoktur. */
const SECTOR_HEAD_TITLE = 'Genel Müdür Yardımcısı ve Sektör Başkanı';

/** Unvan bütünüyle eşit olmalıdır; yalnız büyük-küçük harf ayrımı Türkçe kuralla yok sayılır. */
function isSectorHead(person) {
  return String(person?.role || '').trim().localeCompare(SECTOR_HEAD_TITLE, 'tr', { sensitivity: 'accent' }) === 0;
}

/** Kullanıcının düzeyi: sektör başkanı unvanından, diğerleri yönettikleri kademeden anlaşılır. */
export function assistantLevel({ currentUser = null, managementLevels = [] } = {}) {
  if (isSectorHead(currentUser)) return 'sector';
  return MANAGED_LEVELS.find(([managed]) => managementLevels.includes(managed))?.[1] ?? 'member';
}

/**
 * Düzey ile ana sayfa odağının birleşimi. "İşlerim" herkeste kişinin kendi
 * işlerini, "Projeler" her düzeyde proje özetini gösterir. Yönetim kapsamı
 * olmayan kişiye ekip özeti sunulmaz: Bilgin o soruları yanıtlayamaz.
 */
export function assistantAudience(level, homeFocus, { isExecutive = false } = {}) {
  // Sektör başkanı kademe kaydı olmadan da kendi özetini görür.
  const focus = resolveHomeFocus(homeFocus, { isExecutive: isExecutive || level === 'sector' });
  if (focus === 'mine') return 'member';
  if (focus === 'projects') return 'director';
  return level;
}

const COMPARISONS = Object.freeze({
  department: ['Hierarchy', 'Müdürlükler arasında açık ve gecikmiş görev sayılarını karşılaştır.'],
  unit: ['Hierarchy', 'Birimlere göre ekibimin açık ve gecikmiş görev sayılarını karşılaştır.'],
  person: ['Users', 'Ekibimde kimde kaç açık ve gecikmiş görev var?'],
  project: ['Layers', 'Projeleri açık görev sayısına göre sırala.']
});

/** Bir kademenin yöneticisi, bir alt basamağın kollarını karşılaştırır. */
const BRANCHES = Object.freeze([['directorate', 'department', departmentKey], ['department', 'unit', unitKey]]);

/**
 * Kişinin yanıt alabileceği karşılaştırma. Sunucu bir kademeyi yalnız o kademenin yöneticisine yanıtlar: müdürlükler
 * direktörlüğün, birimler müdürlüğün yöneticisinindir. Karşılaştıracak ikinci kol yoksa ekibin kişileri, yönetim
 * kapsamı yoksa projeler sorulur.
 */
function comparisonFor({ people, isExecutive, assignmentScopeSicils, managementLevels }) {
  if (!isExecutive) return 'project';
  const managed = new Set(Array.from(assignmentScopeSicils, String));
  if (!managed.size) return 'project';
  const team = people.filter((person) => managed.has(String(person.id)));
  const branch = BRANCHES.find(([level, , keyOf]) => managementLevels.includes(level) && new Set(team.map(keyOf).filter(Boolean)).size > 1);
  return branch ? branch[1] : 'person';
}

const TEAM_QUESTIONS = Object.freeze({
  overdue: ['Alert', 'Ekibimin gecikmiş görevleri hangileri, ne kadar süredir gecikiyorlar?'],
  completed: ['Check', 'Son yedi günde ekibimde hangi görevler tamamlandı?'],
  workload: ['Users', 'Ekibimde iş yükü kişilere nasıl dağılıyor?']
});

const MEMBER_QUESTIONS = Object.freeze([
  ['Alert', 'Kaç gecikmiş görevim var ve hangileri?'],
  ['Target', 'Önce hangi görevlerime odaklanmalıyım?'],
  ['Check', 'Son yedi günde hangi görevlerimi tamamladım?']
]);

/** Üç örnek soru; hepsi okurun kendi kapsamında yanıtlanır. Kayıt çoksa yanıt kesin toplamı ve sıranın başını verir. */
function questionsFor(audience, viewer) {
  if (audience === 'member') return MEMBER_QUESTIONS;
  const comparison = comparisonFor(viewer);
  if (audience === 'manager' && comparison === 'unit') return [COMPARISONS.unit, TEAM_QUESTIONS.workload, TEAM_QUESTIONS.overdue];
  if (audience === 'lead' || audience === 'manager') return [COMPARISONS.person, TEAM_QUESTIONS.overdue, TEAM_QUESTIONS.completed];
  if (audience === 'sector') {
    return [COMPARISONS[comparison], ['Briefcase', 'Gecikmesi en fazla olan projeler hangileri?'], ['Diamond', 'Bütün gecikmiş kilometre taşlarını listele.']];
  }
  return [['Briefcase', 'Hangi projelerde en çok gecikme var?'], ['Diamond', 'Önümüzdeki 30 günde termini olan kilometre taşları hangileri?'], COMPARISONS[comparison]];
}

const day = (value, options) => value.toLocaleDateString('tr-TR', options);
const FULL_DAY = { day: 'numeric', month: 'long', year: 'numeric' };
const DAY_AND_MONTH = { day: 'numeric', month: 'long' };
const WEEKDAY = { weekday: 'long' };
const lower = (text) => text.toLocaleLowerCase('tr');

/** Yüzün tonu: sayının en yoğun döneme oranı; küçük sayılar koyu görünmesin diye ölçek en az dörttür. */
function withTones(faces) {
  const scale = Math.max(4, ...faces.map((face) => face.count));
  return faces.map((face) => ({ ...face, tone: face.count ? Math.max(1, Math.ceil((face.count / scale) * 4)) : 0 }));
}

function busiest(faces) {
  const top = faces.reduce((best, face) => (face.count > best.count ? face : best), faces[0]);
  return top.count > 1 && faces.filter((face) => face.count === top.count).length === 1 ? top : null;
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
  const due = Array(7).fill(0);
  let overdue = 0;
  for (const task of open) {
    if (!task.targetFinish) continue;
    const distance = daysLeft(task.targetFinish);
    if (distance < 0) overdue += 1;
    else if (distance < 7) due[distance] += 1;
  }
  const mine = audience === 'member';
  const faces = withTones(due.map((count, index) => {
    const date = addDays(today, index);
    const weekday = day(date, WEEKDAY);
    const when = index ? `${day(date, FULL_DAY)} ${weekday} günü` : mine ? 'Bugün' : 'bugün';
    const load = `${day(date, { ...DAY_AND_MONTH, ...WEEKDAY })}: ${count ? `${count} teslim` : 'teslim yok'}`;
    return {
      key: index,
      count,
      label: index ? day(date, { weekday: 'short' }) : 'Bugün',
      name: index ? load : `Bugün, ${load}`,
      word: index ? lower(weekday) : 'bugün',
      question: `${words.whose}${when} termini olan açık ${mine ? 'görevlerim' : 'görevleri'} hangileri?`
    };
  }));
  const total = sumOf(faces.map((face) => face.count));
  const peak = mine ? null : busiest(faces);
  const first = faces.find((face) => face.count);
  const detail = !total ? '' : mine ? `, ilki ${first.word}` : peak ? `, en yoğun gün ${peak.word}` : '';
  const sentence = open.length
    ? `${total ? words.has(total) : words.none}${detail}. ${overdue ? words.late(overdue) : 'Geciken iş yok.'}`
    : words.idle;
  return { group: 'Önümüzdeki yedi gün, teslim sayıları', faces, sentence };
}

const sumOf = (counts) => counts.reduce((sum, count) => sum + count, 0);

/** Açık görevlerin yedi haftası: termini olan taşlar, yalnız planlanan taşlar ve bütün teslimler. */
function weekCounts(open, first) {
  const daysInto = dayDistances(first);
  const weeks = { due: Array(7).fill(0), planned: Array(7).fill(0), starts: Array(7).fill(0), startsWithFinish: Array(7).fill(0), deliveries: Array(7).fill(0) };
  for (const task of open) {
    if (isMilestone(task) && !task.targetFinish && task.plannedStart && task.plannedFinish) {
      const start = Math.floor(daysInto(task.plannedStart) / 7);
      if (start >= 0 && start < 7) weeks.startsWithFinish[start] += 1;
    }
    const date = task.targetFinish || task.plannedFinish || task.plannedStart;
    const index = date ? Math.floor(daysInto(date) / 7) : -1;
    if (index < 0 || index >= 7) continue;
    if (task.targetFinish) weeks.deliveries[index] += 1;
    if (isMilestone(task)) weeks[task.targetFinish ? 'due' : task.plannedFinish ? 'planned' : 'starts'][index] += 1;
  }
  return weeks;
}

/** Bir haftanın yüzü. Standart kilometre taşı okuması termini süzer: yalnız planlanan taş kendi ölçütüyle sorulur. */
function weekFace(start, index, { count, plannedOnly, startOnly, unit, nouns }) {
  const timing = plannedOnly ? `${startOnly ? 'başlangıcı' : 'bitişi'} planlanan ve termini olmayan` : 'termini olan';
  const word = index ? `${day(start, DAY_AND_MONTH)} haftası` : 'bu hafta';
  const amount = count ? `${count} ${timing} ${unit}` : `${unit} yok`;
  const when = index ? `${day(start, FULL_DAY)} ile ${day(addDays(start, 6), FULL_DAY)} arasında` : 'Bu hafta';
  return {
    key: index,
    count,
    label: index ? day(start, { day: 'numeric', month: 'short' }) : 'Bu hafta',
    name: `${index ? word : 'Bu hafta'}: ${amount}`,
    word,
    question: `${when} ${timing} açık ${nouns} hangileri?`
  };
}

function weekOutlook(marked, total, peak) {
  const span = 'Bu haftadan başlayarak yedi haftada';
  const peakText = peak ? `, en yoğunu ${peak.word}` : '';
  if (marked) return `${span} ${total} açık kilometre taşı var${peakText}.`;
  return total ? `${span} açık kilometre taşı yok, ${total} teslim var${peakText}.` : `${span} açık kilometre taşı ya da teslim yok.`;
}

/** Yedi hafta: açık kilometre taşları; hiç yoksa haftalık teslimler. */
function weekWelcome(audience, tasks, today, { people, projects, missingProjects }) {
  const open = tasks.filter(isOpen);
  const first = startOfWeek(today);
  const { due, planned, starts, startsWithFinish, deliveries } = weekCounts(open, first);
  const marked = due.some(Boolean) || planned.some(Boolean) || starts.some(Boolean);
  const shown = marked ? due.map((count, index) => count || planned[index] || (starts[index] && starts[index] + startsWithFinish[index])) : deliveries;
  const [unit, nouns] = marked ? ['kilometre taşı', 'kilometre taşları'] : ['teslim', 'görevler'];
  const faces = withTones(shown.map((count, index) => weekFace(addDays(first, index * 7), index, {
    count, plannedOnly: marked && !due[index] && count > 0, startOnly: !planned[index], unit, nouns
  })));
  // Bir taş iki ayrı yüzde görünebilir; özette tek kez sayılır.
  const daysInto = dayDistances(first);
  const missing = Array(7).fill(0);
  let total = marked ? sumOf(due) : sumOf(deliveries);
  let overlap = false;
  if (marked) for (const task of open) {
    if (!isMilestone(task) || task.targetFinish) continue;
    const start = task.plannedStart ? Math.floor(daysInto(task.plannedStart) / 7) : -1;
    const finish = task.plannedFinish ? Math.floor(daysInto(task.plannedFinish) / 7) : -1;
    const byStart = starts[start] && !due[start] && !planned[start];
    const byFinish = planned[finish] && !due[finish];
    const index = task.plannedFinish ? finish : start;
    if (!byStart && !(index >= 0 && index < 7)) continue;
    total += 1;
    if (byStart && byFinish) overlap = true;
    if (!byStart && !byFinish) missing[index] += 1;
  }
  const separate = faces.flatMap(({ word, key }) => missing[key] ? [`${word} ${missing[key]}`] : []);
  const outlook = weekOutlook(marked, total, separate.length || overlap ? null : busiest(faces));
  const extra = separate.length ? `Haftalık yüzlerdeki sayılara dahil olmayan planlı taşlar (${separate.join(', ')}).` : '';
  const lead = audience === 'sector' ? directorateDelay(open, today, people) : planDelay(tasks, today, projects, missingProjects);
  const note = overlap ? 'Aynı taşın planlanan başlangıcı ve bitişi ayrı haftalarda görünebilir.' : '';
  return { group: `Bu haftadan başlayarak yedi hafta, ${unit} sayıları`, faces, sentence: [lead, outlook, extra, note].filter(Boolean).join(' ') };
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
  const total = known.reduce((sum, row) => sum + row.items.length, 0);
  const measured = known.reduce((sum, row) => sum + row.comparableCount, 0);
  const coverage = measured < total ? ` Karşılaştırma bu projelerdeki ${total} görevin tarihi bilinen ${measured} tanesiyle sınırlı.` : '';
  const scope = `${incomplete ? 'Planı karşılaştırılabilen ' : ''}${count} proje`;
  if (!behind) return (incomplete ? `${scope}de planının gerisinde kalan yok.` : 'Planının gerisinde kalan proje yok.') + coverage;
  if (behind < count) return `${scope}den ${behind} tanesi planının gerisinde.` + coverage;
  return `${scope}${count > 1 ? 'nin tümü' : ''} planının gerisinde.` + coverage;
}

/** Gecikmenin en çok toplandığı direktörlük. Birden çok direktörlükten sorumlusu olan görev her birinde bir kez sayılır. */
function directorateDelay(open, today, people) {
  const daysLeft = dayDistances(today);
  const late = open.filter((task) => task.targetFinish && daysLeft(task.targetFinish) < 0);
  if (!late.length) return 'Geciken iş yok.';
  const directorates = new Map(people.map((person) => [String(person.id), organizationValue(person, 'directorate')]));
  const counts = new Map();
  let unassigned = 0;
  for (const task of late) {
    const ids = task.assigneeIds || [];
    if (!ids.length) unassigned += 1;
    if (task.assigneeCount > ids.length || ids.some((id) => !directorates.get(String(id)))) return `${late.length} iş gecikmiş.`;
    for (const name of new Set((task.assigneeIds || []).map((id) => directorates.get(String(id))).filter(Boolean))) {
      counts.set(name, (counts.get(name) || 0) + 1);
    }
  }
  const [top, second] = [...counts].sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0], 'tr'));
  return second && top[1] > second[1]
    ? `${late.length} iş gecikmiş; en çoğu ${top[0]} kapsamında (${top[1]}).${unassigned ? ` Sorumlusu olmayan ${unassigned} iş karşılaştırma dışında.` : ''}`
    : `${late.length} iş gecikmiş.`;
}

/**
 * Karşılamanın içeriği.
 *
 * @param {object} workspace kabuktaki yetkili veri: `tasks`, `people`, `projects`, `today`, `currentUser`,
 *   `isExecutive`, `assignmentScopeSicils`, `managementLevels`, `homeFocus`, `missingProjects`
 * @returns {{audience: string, sentence: string, group: string, faces: object[], questions: string[][]}}
 */
export function assistantWelcome({ tasks = [], people = [], projects = [], today, currentUser = null, isExecutive = false, assignmentScopeSicils = [], managementLevels = [], homeFocus = 'auto', missingProjects = null }) {
  const level = assistantLevel({ currentUser, managementLevels });
  const teamIds = new Set(Array.from(assignmentScopeSicils, String).filter((id) => id !== String(currentUser?.id)));
  const audience = assistantAudience(!teamIds.size && ['lead', 'manager'].includes(level) ? 'member' : level, homeFocus, { isExecutive });
  const weekly = audience === 'director' || audience === 'sector';
  const own = weekly ? tasks : focusTasks(tasks, audience === 'member' ? 'mine' : 'team', {
    currentUserId: currentUser?.id, teamIds
  });
  const summary = weekly ? weekWelcome(audience, own, today, { people, projects, missingProjects }) : dayWelcome(audience === 'manager' && managementLevels.length > 1 ? 'lead' : audience, own.filter(isOpen), today);
  return {
    ...summary,
    audience,
    // Sayı, saydığı sözcükten satır sonunda ayrılmaz.
    sentence: summary.sentence.replace(/(\d) /g, '$1\u00a0'),
    questions: questionsFor(audience, { people, isExecutive, assignmentScopeSicils: teamIds, managementLevels })
  };
}
