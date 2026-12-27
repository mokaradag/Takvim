import { canonicalGroupLabel, escapedFactText } from './evidenceFacts.js';
import { BURN_TYPES, chartFamily } from './answerChart.js';
import { turkishPossessiveSuffix } from './evidenceNarrative.js';
import { stripBindingMarks } from './evidenceCards.js';
import { calcBind, entitiesBind, factEntityBind, factEvidenceId, factOperand, factTaskBind, operand, taskSetBind } from './evidenceBindings.js';

/**
 * Kanıta dayalı yanıtın SUNUCUYA AİT önermeleri (Aşama 4D anlatımı).
 *
 * Önerme, doğrulanmış olgulardan belirlenimci olarak türetilen tek bir olgusal iddiadır: sayım, en
 * büyük/en küçük değer, dağılımda çoğunluk ya da en büyük grup, toplam ve döküm. Değeri, ilişkisi
 * (ör. "en uzun", "büyük bölümü"), kapsamı ve dili sunucu kurar; model yalnızca önerme KİMLİĞİNİ seçer.
 * İlişki ancak önkoşulu belirlenimci olarak sağlandığında üretilir: en büyük/en küçük değer yalnızca
 * nüfusun bütün satırları kanıttaysa ve satır adı tekilse adla, çoğunluk yalnızca birbirini dışlayan
 * tam bir dağılımda pay %50'yi aştığında, en büyük grup yalnızca tekil en büyük değerde. Önkoşulu
 * sağlanmayan ilişki için önerme yoktur; model onu iddia edemez çünkü yazabileceği bir kimlik yoktur.
 *
 * Her önerme iki biçimde kurulur: `markdown` (yanıtta çizilen, değerleri kaçışlı ve vurgulu) ve
 * `plain` (modelin sayfasında gördüğü düz metin). Doğal dil ANLAMA yoktur: sunucu metni ÜRETİR,
 * model metnini hiçbir zaman okumaz ya da yorumlamaz.
 */

export const PROPOSITION_KINDS = Object.freeze(['count', 'total', 'majority', 'largest', 'breakdown', 'completion', 'maximum', 'minimum', 'average', 'threshold',
  'concentration', 'span', 'coverage', 'leader', 'completeness']);

/**
 * Önermenin vurgu tonu SUNUCUNUNDUR (modelin seçimi değil): `warning` dikkat isteyen doğrulanmış durum (ör. gecikme),
 * `success` olumlu doğrulanmış durum (ör. bir haftayı aşan gecikme yok, tamamlananlar çoğunlukta), `info` nötr.
 * Ton yalnızca not kutusunun rengini seçer; olgu değildir.
 */
export const PROPOSITION_TONES = Object.freeze(['info', 'warning', 'success']);

const TASK_TOOLS = new Set(['rota_task_search', 'rota_task_analytics']);
/** Dağılım önermesi yalnızca her görevi tek gruba koyan boyutlarda: kişi grupları birbirini dışlamaz. */
export const EXCLUSIVE_GROUP_BY = Object.freeze(['status', 'priority', 'project', 'deadline', 'target_month', 'date_week', 'date_month', 'due_horizon']);
const assignmentGroups = (fact) => fact?.semantic?.provenance?.tool === 'rota_task_analytics' && fact.semantic.groupBy === 'assignee';
/** Örgütsel kırılımda varlık olmayan gruplar (atamasız, açıklanamayan, çözülemeyen, birimi belirsiz, kesik listenin "diğer"i). */
const ORG_NON_ENTITY = new Set(['other', 'unassigned', 'unresolved', 'undisclosed', 'none', 'no_unit']);

/** Görevlerin kişi kırılımı kadroyu kanıtlamaz; sayfa tamlığı kişi nüfusunun tamlığı değildir. */
export function rowPopulationComplete(tool, facts) {
  if (facts.some(assignmentGroups)) return false;
  return tool !== 'rota_workload_summary' || facts.some((fact) => fact?.field === 'data.populationComplete' && fact.value === true);
}
const MAX_BREAKDOWN_GROUPS = 8;
const MAX_PLAIN_NAME = 120;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const lang = (locale) => (locale === 'en' ? 1 : 0);
const number = (value, locale) => new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'tr-TR').format(value);
const day = (value, locale) => new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : 'tr-TR', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' })
  .format(new Date(`${value}T00:00:00Z`));
const clipName = (text) => (text.length > MAX_PLAIN_NAME ? `${text.slice(0, MAX_PLAIN_NAME - 1)}…` : text);

/** Değer: çizimde vurgulu ve kaçışlı, sayfada düz metin. Sayı ve tarih sunucunun biçimidir. */
/** `bind` (ICE-2, isteğe bağlı): değerin kanıt kartı bağı; yalnızca sunucunun işaretleyicili çiziminde konuma dönüşür. */
const v = (text, bind = null) => (bind ? { value: String(text), strong: true, bind: Object.freeze(bind) } : { value: String(text), strong: true });
const strongPart = v;
/** Vurgusuz veri metni (ör. grup adı): çizimde yine kaçışlıdır. */
const t = (text) => ({ value: String(text), strong: false });
/**
 * Bağlı değer (ICE): parça, arkasındaki yetkili kayıtları gösteren kanıt kartının bağını (`bind`) taşır. Bağ yalnızca
 * sunucunun işaretleyicili çiziminde konum işaretine dönüşür; varsayılan çizim ve modelin gördüğü düz metin değişmez.
 */
const bound = (part, bind) => (bind ? { ...part, bind: Object.freeze(bind) } : part);

/**
 * Cümle parçaları (sunucu metni ve veri) → `{ markdown, plain }`. Yalnızca sunucunun kendi metniyle
 * başlayan cümlenin ilk harfi büyütülür; veri (kayıt adı) hiçbir zaman değiştirilmez.
 */
function sentence(parts, mark = null) {
  const [head, ...rest] = parts;
  const lead = typeof head === 'string' ? [`${head.charAt(0).toLocaleUpperCase('tr-TR')}${head.slice(1)}`, ...rest] : parts;
  // İşaretleyici (yalnızca yanıt düzeninde) bağlı kalın değerin başına konum işareti koyar; işaret veriden taklit edilemez.
  const markdown = lead.map((part) => (typeof part === 'string' ? part
    : part.strong ? `**${mark && part.bind ? mark(part.bind) : ''}${escapedFactText(part.value)}**` : escapedFactText(part.value))).join('');
  const plain = lead.map((part) => (typeof part === 'string' ? part : clipName(part.value))).join('');
  // Parçalar da saklanır: akıcı paragraf (§ fluentParagraph) yan cümle biçimini metni ayrıştırmadan yeniden kurar.
  return { markdown, plain, parts: Object.freeze([...parts]) };
}

const neutral = (value) => value == null || value === '' || value === 'any' || value === false || (Array.isArray(value) && !value.length);

const STATUS = Object.freeze({ todo: ['yapılacak', 'to-do'], in_progress: ['devam eden', 'in-progress'], done: ['tamamlanmış', 'completed'] });
const PRIORITY = Object.freeze({ low: ['düşük', 'low-priority'], medium: ['orta', 'medium-priority'], high: ['yüksek', 'high-priority'], critical: ['kritik', 'critical-priority'] });
/** Termin süzgeci: Türkçe sıfat; İngilizcede ad öncesi (`before`) ya da sonrası (`after`). */
const DEADLINE = Object.freeze({
  overdue: { tr: 'gecikmiş', before: 'overdue', relative: true },
  due_today: { tr: 'bugün terminli', after: 'due today', relative: true },
  due_next_7_days: { tr: 'bugün dahil yedi gün içinde terminli', after: 'due within seven days including today', relative: true },
  due_next_30_days: { tr: 'bugün dahil otuz gün içinde terminli', after: 'due within thirty days including today', relative: true },
  no_target_finish: { tr: 'terminsiz', after: 'without a deadline', relative: false }
});
/** Bugüne göre ileri termin pencereleri (sayım cümlesinde sayıdan önce yazılır). */
const TERM_WINDOWS = new Set(['due_today', 'due_next_7_days', 'due_next_30_days']);
const FILTER_KEYS = new Set(['text', 'projectId', 'project', 'wbsId', 'statuses', 'priorities', 'deadline', 'dateField', 'dateFrom', 'dateTo', 'assignee',
  'personSicil', 'person', 'createdByMe', 'milestone', 'teamLevel', 'hasDescription']);
/** Sunucunun kişi adını çözemediğinde yazdığı genel etiket: doğal özne olarak kullanılmaz. */
const UNRESOLVED_PERSON = 'Seçilen kişi';
/** Ekip kapsamının adı (Türkçe yer/iyelik biçimleri, İngilizce iyelik). Düzey yoksa bütün yönetim kapsamı "ekibiniz"dir. */
const TEAM = Object.freeze({
  null: { at: 'ekibinizde', of: 'ekibinizin', en: 'your team' },
  unit: { at: 'biriminizde', of: 'biriminizin', en: 'your unit' },
  department: { at: 'bölümünüzde', of: 'bölümünüzün', en: 'your department' },
  directorate: { at: 'direktörlüğünüzde', of: 'direktörlüğünüzün', en: 'your directorate' }
});

/**
 * Görev nüfusunun doğal betimi; süzgeçlerin TAMAMI ifade edilemiyorsa `null` (genel cümleye dönülür).
 * Bilinmeyen ya da desteklenmeyen her süzgeç anlamı daraltmak yerine doğal betimi kapatır.
 */
function taskPopulation(filters, locale) {
  const f = filters || {};
  // Bilinmeyen süzgecin `false` değeri de bir kısıt olabilir: yalnızca boş değer nötrdür.
  for (const [key, value] of Object.entries(f)) if (!FILTER_KEYS.has(key) && !(value == null || value === '' || (Array.isArray(value) && !value.length))) return null;
  for (const key of ['text', 'wbsId', 'createdByMe', 'hasDescription']) if (!neutral(f[key])) return null;
  // Aşama F: sunucunun kimlikle çözdüğü TEK kişi (sorumlu koşulu `person`) doğal öznedir ("**X** sorumluluğunda …"); adı
  // çözülemeyen kişi genel ölçütlü cümlede kalır.
  const person = neutral(f.personSicil) ? null
    : f.assignee === 'person' && typeof f.person === 'string' && f.person.trim() && f.person !== UNRESOLVED_PERSON ? f.person.trim() : null;
  if (!neutral(f.personSicil) && !person) return null;
  // Kilometre taşı süzgecinin iki değeri de nüfusu daraltır (`false` kilometre taşlarını dışlar; taskFacts.matchesTaskFilters).
  // Aşama G: yalnızca kilometre taşları (`true`) doğal addır ("kilometre taşı"); dışlama doğal söylenmez.
  if (f.milestone === false) return null;
  if (!neutral(f.projectId) && (typeof f.project !== 'string' || !f.project.trim())) return null;
  if (!neutral(f.assignee) && !['me', 'unassigned', 'team', ...(person ? ['person'] : [])].includes(f.assignee)) return null;
  if (!neutral(f.teamLevel) && (f.assignee !== 'team' || !TEAM[f.teamLevel])) return null;
  if (!neutral(f.dateField) && f.dateField !== 'targetFinish') return null;
  if ([f.dateFrom, f.dateTo].some((value) => !neutral(value) && !DAY.test(String(value)))) return null;
  const statuses = neutral(f.statuses) ? [] : f.statuses;
  const priorities = neutral(f.priorities) ? [] : f.priorities;
  if (!Array.isArray(statuses) || !statuses.every((key) => STATUS[key]) || !Array.isArray(priorities) || !priorities.every((key) => PRIORITY[key])) return null;
  const deadline = neutral(f.deadline) ? null : DEADLINE[f.deadline];
  if (!neutral(f.deadline) && !deadline) return null;
  const or = locale === 'en' ? ' or ' : ' ya da ';
  // Yapılacak + devam eden tam olarak "açık" işlerdir: iki durum adını yinelemek yerine tek doğal sıfat (nüfus aynıdır).
  const openStatuses = statuses.length === 2 && statuses.includes('todo') && statuses.includes('in_progress');
  const open = (deadline && f.deadline !== 'overdue') || openStatuses;
  const ranked = priorities.length ? priorities.map((key) => PRIORITY[key][lang(locale)]).join(or) : null;
  const state = [...(open ? [locale === 'en' ? 'open' : 'açık'] : []), ...(statuses.length && !openStatuses ? [statuses.map((key) => STATUS[key][lang(locale)]).join(or)] : [])];
  // Türkçede öncelik durumdan önce gelir ve "öncelikli" bir kez söylenir: "kritik ya da yüksek öncelikli açık".
  const described = locale === 'en' ? [...(open ? state.slice(0, 1) : []), ...(ranked ? [ranked] : []), ...(open ? state.slice(1) : state)]
    : [[...(ranked ? [`${ranked} öncelikli`] : []), ...state].join(' ')].filter(Boolean);
  const adjectives = [
    ...(deadline?.tr && locale !== 'en' ? [deadline.tr] : deadline?.before ? [deadline.before] : []),
    ...described,
    ...(f.assignee === 'unassigned' ? [locale === 'en' ? 'unassigned' : 'sorumlusuz'] : [])
  ];
  return {
    me: f.assignee === 'me',
    team: f.assignee === 'team' ? TEAM[neutral(f.teamLevel) ? 'null' : f.teamLevel] : null,
    person,
    adjectives,
    after: locale === 'en' && deadline?.after ? deadline.after : null,
    project: neutral(f.projectId) ? null : f.project.trim(),
    from: neutral(f.dateFrom) ? null : f.dateFrom,
    to: neutral(f.dateTo) ? null : f.dateTo,
    relative: Boolean(deadline?.relative),
    milestone: f.milestone === true
  };
}

/** Termin aralığı: Türkçe ad öncesi tümleç, İngilizce ad sonrası. */
function windowParts(population, locale) {
  const { from, to } = population;
  if (!from && !to) return [];
  // Tek günlük aralık ("bugün terminli") iki kez aynı tarihle söylenmez.
  if (from && to && from === to) return locale === 'en' ? [' due on ', v(day(from, locale))] : [v(day(from, locale)), ' tarihinde terminli '];
  if (locale === 'en') {
    if (from && to) return [' due between ', v(day(from, locale)), ' and ', v(day(to, locale))];
    return from ? [' due on or after ', v(day(from, locale))] : [' due on or before ', v(day(to, locale))];
  }
  if (from && to) return [v(day(from, locale)), ' ile ', v(day(to, locale)), ' arasında terminli '];
  return from ? [v(day(from, locale)), ' ve sonrasında terminli '] : [v(day(to, locale)), ' ve öncesinde terminli '];
}

/**
 * Görev sayımının doğal cümlesi: "Şu anda **4** gecikmiş göreviniz var." Yalnızca bütün süzgeçler
 * ifade edilebiliyorsa; aksi hâlde `null`.
 */
function taskCountSentence(filters, count, locale, { total = false, bind = null, semantic = null } = {}) {
  const finished = finishedPeriod(filters);
  if (finished) {
    const today = semantic?.provenance?.today;
    if (today && finished.from > today) return sentence(locale === 'en'
      ? ['The period starting on ', v(day(finished.from, locale)), ' has not started.']
      : [v(day(finished.from, locale)), ' tarihinde başlayan dönem henüz başlamadı.']);
    finished.through = today && today <= finished.to ? today : null;
  }
  const population = taskPopulation(finished ? { ...filters, statuses: [], dateField: null, dateFrom: null, dateTo: null } : filters, locale);
  if (!population) return null;
  const { me, team, adjectives, project, relative } = population;
  const amount = bound(v(number(count, locale)), bind);
  if (locale === 'en') {
    const noun = population.milestone ? (count === 1 ? 'milestone' : 'milestones') : count === 1 ? 'task' : 'tasks';
    const tail = [...(population.after ? [` ${population.after}`] : []), ...(project ? [' in the ', v(project), ' project'] : []), ...windowParts(population, locale), ...finishedParts(finished, locale),
      ...(total ? [' in total'] : [])];
    const described = `${adjectives.length ? `${adjectives.join(', ')} ` : ''}${noun}`;
    const now = relative ? 'currently ' : '';
    if (population.person) {
      return sentence([v(population.person), count === 0 ? ` ${now}has no ${described}` : ` ${now}has `, ...(count === 0 ? [] : [amount, ` ${described}`]), ...tail, '.']);
    }
    const owner = team ? `${team.en.charAt(0).toUpperCase()}${team.en.slice(1)} ${now}has` : `You ${now}have`;
    if (count === 0) return sentence([me || team ? `${owner} no ${described}` : `There are ${now}no ${described}`, ...tail, '.']);
    return sentence([me || team ? `${owner} ` : `There ${count === 1 ? 'is' : 'are'} ${now}`, amount, ` ${described}`, ...tail, '.']);
  }
  // Aşama F: termin penceresi ("bugün dahil yedi gün içinde terminli") sayıdan önce gelir; uzun sıfat sayı ile ad arasına
  // girmez ve pencere zaten bugüne göre olduğundan "şu anda" eklenmez ("Bugün dahil yedi gün içinde terminli **17** açık görev var.").
  const windowed = TERM_WINDOWS.has(filters?.deadline);
  const named = windowed ? adjectives.slice(1) : adjectives;
  const lead = [...(population.person ? [v(population.person), ' sorumluluğunda '] : []), ...(team ? [`${team.at} `] : []), ...(relative && !total && !windowed ? ['şu anda '] : []),
    ...(project ? [v(project), ' projesinde '] : []), ...windowParts(population, locale), ...finishedParts(finished, locale), ...(windowed ? [`${adjectives[0]} `] : []), ...(total ? ['toplam '] : [])];
  const noun = `${named.length ? `${named.join(', ')} ` : ''}${population.milestone ? (me ? 'kilometre taşınız' : 'kilometre taşı') : me ? 'göreviniz' : 'görev'}`;
  if (count === 0) return sentence([...lead, `${noun} yok.`]);
  return sentence([...lead, amount, ` ${noun} var.`]);
}

/** Yalnızca tamamlanan görevleri gerçekleşen bitiş gününe göre süzen kapalı dönem; başka süzgeç bileşiminde `null`. */
function finishedPeriod(filters) {
  const { dateField, dateFrom, dateTo, statuses } = filters || {};
  const done = Array.isArray(statuses) && statuses.length === 1 && statuses[0] === 'done';
  return dateField === 'actualFinish' && done && DAY.test(String(dateFrom)) && DAY.test(String(dateTo)) ? { from: dateFrom, to: dateTo } : null;
}

/** Tamamlanma dönemi: "**19 Aralık 2026** ile **26 Aralık 2026** arasında tamamlanan". */
function finishedParts(period, locale) {
  if (!period) return [];
  const [from, to] = [v(day(period.from, locale)), v(day(period.through || period.to, locale))];
  const note = locale === 'en' ? ' (only records with an actual finish date)' : ' (gerçekleşen bitiş tarihi olmayan kayıtlar hariç)';
  if (period.through) return locale === 'en' ? [' completed from ', from, ' through today, ', to, note] : [to, ' itibarıyla ', from, ' tarihinden bu yana tamamlanan', note, ' '];
  if (period.from === period.to) return locale === 'en' ? [' completed on ', from, note] : [from, ' tarihinde tamamlanan', note, ' '];
  return locale === 'en' ? [' completed between ', from, ' and ', to, note] : [from, ' ile ', to, ' arasında tamamlanan', note, ' '];
}

/**
 * Çok bölümlü özetin açılışı: bölümlerin kesin görev sayıları tek cümlede ("Şu anda **7** gecikmiş, bugün dahil yedi gün içinde terminli **22** açık
 * göreviniz var."). Her sayı bölümün kendi sayım olgusudur ve kendi kaynağına bağlanır. Bölümler aynı sahibin görevleri değilse, bir
 * nüfus bütünüyle söylenemiyorsa ya da söylenecek en az iki sayı yoksa `null`: açılış eksik ya da karışık nüfusla kurulmaz.
 * @param {{ evidenceId: string, tool: string, fact: object }[]} counts Bölüm sırasıyla, bölüm başına tek sayım.
 */
export function openingCounts(counts, locale) {
  if (locale === 'en' || counts.length < 2) return null;
  const items = counts.map(({ evidenceId, tool, fact }) => {
    const filters = fact.semantic?.filters;
    return { evidenceId, value: fact.value, windowed: TERM_WINDOWS.has(filters?.deadline), population: taskPopulation(filters, locale),
      bind: taskCollectionBind({ evidenceId, tool }, filters, fact.value, locale) };
  });
  const [{ population: first }] = items;
  if (!first?.me && !first?.team) return null;
  const plain = ({ population: item }) => item && !item.person && !item.project && !item.from && !item.to && !item.milestone && item.adjectives.length > 0
    && item.me === first.me && item.team === first.team;
  if (!items.every(plain) || new Set(items.map((item) => item.population.adjectives.join())).size !== items.length) return null;
  const phrase = ({ value, windowed, population, bind }) => (windowed
    ? [`${population.adjectives[0]} `, bound(v(number(value, locale)), bind), ` ${population.adjectives.slice(1).join(', ')}`]
    : [bound(v(number(value, locale)), bind), ` ${population.adjectives.join(', ')}`]);
  const present = items.filter((item) => item.value > 0);
  const absent = items.filter((item) => item.value === 0).map((item) => `${item.population.adjectives.join(', ')} ${first.me ? 'göreviniz' : 'görev'} yok`);
  if (!present.length) return null;
  const owner = first.team ? `${first.team.at} şu anda ` : 'Şu anda ';
  const listed = present.flatMap((item, index) => [...(index ? [index === present.length - 1 ? ' ve ' : ', '] : []), ...phrase(item)]);
  return Object.freeze({ ...sentence([`${owner}${absent.length ? `${absent.join(', ')}; ` : ''}`, ...listed, first.me ? ' göreviniz var.' : ' görev var.'].filter(Boolean)),
    evidenceIds: Object.freeze([...new Set(items.map((item) => item.evidenceId))]) });
}

/** Dağılımın sahibi (tamlayan): "Görevlerinizin", "**X** projesindeki görevlerin"; ifade edilemiyorsa `null`. */
function ownerParts(filters, locale, { open = false } = {}) {
  const population = taskPopulation(filters, locale);
  // Kilometre taşı nüfusunun dağılım sahibi "görevler" diye adlandırılmaz (çoğunluk/en büyük grup cümlesi bütün görevleri anlatırdı):
  // doğal ad yoksa ölçütlü anlatım kalır.
  if (!population || population.from || population.to || population.milestone) return null;
  const { me, team, adjectives: baseAdjectives, project } = population;
  const adjectives = open && !baseAdjectives.includes(locale === 'en' ? 'open' : 'açık') ? [...baseAdjectives, locale === 'en' ? 'open' : 'açık'] : baseAdjectives;
  if (locale === 'en') {
    const described = `${adjectives.length ? `${adjectives.join(', ')} ` : ''}tasks${population.after ? ` ${population.after}` : ''}`;
    if (population.person) return [`the ${described} assigned to `, v(population.person), ...(project ? [' in the ', v(project), ' project'] : [])];
    return [me ? `your ${described}` : team ? `${team.en}'s ${described}` : `the visible ${described}`, ...(project ? [' in the ', v(project), ' project'] : [])];
  }
  if (population.person) return [...(project ? [v(project), ' projesinde '] : []), v(population.person), ' sorumluluğundaki ', `${adjectives.length ? `${adjectives.join(', ')} ` : ''}görevlerin`];
  const described = `${adjectives.length ? `${adjectives.join(', ')} ` : ''}${me ? 'görevlerinizin' : team ? 'görevlerinin' : 'görevlerin'}`;
  return [...(team ? [`${team.of} `] : []), ...(project ? [v(project), ' projesindeki '] : me || team ? [] : ['görebildiğiniz ']), described];
}

const GROUP_NOUNS = Object.freeze({ status: ['Durumlara göre', 'By status'], priority: ['Önceliğe göre', 'By priority'], project: ['Projelere göre', 'By project'],
  deadline: ['Termine göre', 'By deadline'], target_month: ['Termin ayına göre', 'By deadline month'],
  date_week: ['Haftalara göre', 'By week'], date_month: ['Aylara göre', 'By month'], due_horizon: ['Teslim ufkuna göre', 'By delivery horizon'] });

/** Desteklenmeyen birim birimsiz iddiaya dönüşmez. Etiket/alan adı yorumlanmaz. */
function numericValue(value, semantic, locale) {
  const shown = number(value, locale);
  if (semantic.measure === 'percent' && semantic.unit == null) return locale === 'en' ? `${shown}%` : `%${shown}`;
  if (semantic.measure === 'days' && semantic.unit == null) return `${shown} ${locale === 'en' ? (value === 1 ? 'day' : 'days') : 'gün'}`;
  if (semantic.measure === 'hours' && semantic.unit === 'hours') return `${shown} ${locale === 'en' ? (value === 1 ? 'hour' : 'hours') : 'saat'}`;
  return null;
}

/** Grubun konumu: "**Tamamlandı** durumunda", "have **Orta** priority". */
function groupPlace(groupBy, label, locale, bind = null) {
  const value = v(label, bind);
  if (locale === 'en') {
    return { status: ['are in the ', value, ' status'], priority: ['have ', value, ' priority'], project: ['are in the ', value, ' project'],
      target_month: ['are due in ', value], department: ['are assigned in ', value], unit: ['are assigned in ', value],
      date_week: ['fall in the week of ', value], date_month: ['fall in ', value], due_horizon: ['are due in the ', value, ' band'] }[groupBy] || ['are in the ', value, ' group'];
  }
  return { status: [value, ' durumunda'], priority: [value, ' öncelikte'], project: [value, ' projesinde'], target_month: [value, ' termin ayında'],
    department: [value, ' bölümündeki sorumlularda'], unit: [value, ' birimindeki sorumlularda'],
    date_week: [value, ' haftasında'], date_month: [value, ' ayında'], due_horizon: [value, ' bandında'] }[groupBy]
    || [value, ' grubunda'];
}

/** Küçük payın kesri korunur; sıfır ya da tamamı olmayan pay yuvarlamayla 0 ya da 100 görünmez. */
export function sharePercent(value, total) {
  const raw = (value / total) * 100;
  return value > 0 && value < total ? (raw < 1 ? raw : Math.min(99, Math.round(raw))) : Math.round(raw);
}

const percent = (value, locale) => {
  const shown = value > 0 && value < 1
    ? new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'tr-TR', { maximumSignificantDigits: 3 }).format(value) : value;
  return locale === 'en' ? `${shown}%` : `%${shown}`;
};

/**
 * Kesin çoğunluğun (pay > %50) yüzdesi: tam sayı yuvarlaması %50 gösterecekse en az ondalıkla aşağı kesilir
 * (ör. 1001/2000 → %50,05). Gösterilen değer kesin paydan hiçbir zaman büyük değildir ve her zaman %50'yi aşar.
 */
export function majorityPercent(value, total, locale) {
  const shown = majorityValue(value, total);
  if (shown == null) return null;
  return Number.isInteger(shown) ? number(shown, locale) : new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'tr-TR', { maximumFractionDigits: 6 }).format(shown);
}

/** Çoğunluk yüzdesinin sayısal değeri (biçimsiz): kanıt kartının hesap doğrulaması aynı değeri yeniden üretir. */
export function majorityValue(value, total) {
  const whole = sharePercent(value, total);
  if (whole > 50) return whole;
  for (let digits = 1; digits <= 6; digits += 1) {
    const scale = 10 ** digits;
    const shown = Math.floor((value * 100 * scale) / total) / scale;
    if (shown > 50) return shown;
  }
  return null;
}

/**
 * Sayım önermesi: çok satırlı tablosunun yanında tek başına duran zarf sayısı (`totalCount`). Görev
 * araçlarında doğal cümle; diğerlerinde ya da ifade edilemeyen süzgeçte sunucunun belirlenimci cümlesi
 * (`fallback`). Bilinmeyen (null) sayı önerme olmaz.
 */
export function countProposition(group, fact, locale, fallback) {
  if (!fact || !Number.isSafeInteger(fact.value) || fact.value < 0) return null;
  const filters = fact.semantic?.filters;
  const bind = taskCollectionBind(group, filters, fact.value, locale);
  const natural = TASK_TOOLS.has(group.tool) ? taskCountSentence(filters, fact.value, locale, { bind, semantic: fact.semantic }) : null;
  const realized = natural || (typeof fallback === 'function' ? fallback(bind) : fallback) || null;
  return realized ? { kind: 'count', tone: countTone(fact.semantic?.filters, fact.value), evidenceId: group.evidenceId, ...realized, fluent: Object.freeze({ count: fact.value }) } : null;
}

const countTone = (filters, value) => (filters?.deadline === 'overdue' && value > 0 ? 'warning' : 'info');

/**
 * Görev sayımının kanıt kartı bağı (ICE): yalnızca satırları kanıtta olan görev aramasında. Sayı, kartın katkıda bulunan
 * nüfusunun büyüklüğüdür; nüfus aynı kanıtın satırlarıdır (aynı araç çağrısı, aynı süzgeçler). Kartın başlığı ve tonu
 * süzgeçlerden sunucunun belirlenimci metnidir; olgu taşımaz.
 */
function taskCollectionBind(group, filters, count, locale, field = 'totalCount') {
  if (!TASK_TOOLS.has(group?.tool) || !Number.isSafeInteger(count) || count < 1) return null;
  const f = filters || {};
  const statuses = Array.isArray(f.statuses) ? f.statuses : [];
  const tone = f.deadline === 'overdue' ? 'overdue' : f.assignee === 'unassigned' ? 'unassigned'
    : TERM_WINDOWS.has(f.deadline) ? 'due' : statuses.length === 1 && statuses[0] === 'done' ? 'done'
      : statuses.length === 1 && statuses[0] === 'in_progress' ? 'progress' : 'neutral';
  const title = titleCandidate({ tool: group.tool, filters: f, locale }) || (locale === 'en' ? 'Tasks' : 'Görevler');
  // ICE-2: görev özetinin sayımı aynı okumanın canlı nüfus kaydına bağlanır (satırları kanıtta olmayan toplu sayım).
  if (group.tool !== 'rota_task_search') {
    const bind = taskSetBind({ tool: group.tool, evidenceId: group.evidenceId, field, count, title, locale });
    return bind ? { ...bind, tone: field === 'totalCount' ? tone : bind.tone } : null;
  }
  return { type: 'tasks', evidenceId: group.evidenceId, count, title, tone,
    ...(field === 'returnedCount' ? { field } : {}) };
}

/** Grup satırının görünen adı (kart başlığının kapsamı). */
const groupScope = (fact, title, locale) => (fact ? canonicalGroupLabel(fact, title, locale) : title);

const GROUP_TITLES = Object.freeze({ status: ['durum', 'status'], priority: ['öncelik', 'priority'], project: ['proje', 'project'], deadline: ['termin', 'deadline'],
  target_month: ['termin ayı', 'deadline month'], date_week: ['hafta', 'week'], date_month: ['ay', 'month'], due_horizon: ['teslim ufku', 'delivery horizon'] });

/**
 * Bölümün başlık adayı (ör. "Gecikmiş görevleriniz", "Görevlerinizin durum dağılımı"): yalnızca görev nüfusunun
 * süzgeçleri doğal olarak ifade edilebiliyorsa. Başlık olgu taşımaz (sayı ya da ilişki yoktur); yalnızca nüfusu adlandırır.
 */
export function titleCandidate({ tool, filters, groupBy = null, locale }) {
  if (!TASK_TOOLS.has(tool) || (groupBy && !EXCLUSIVE_GROUP_BY.includes(groupBy))) return null;
  const population = taskPopulation(filters, locale);
  // Gruplu kilometre taşı dağılımının başlığı görevlerin dağılımı değildir: doğal başlık kurulmaz.
  if (!population || (groupBy && population.milestone)) return null;
  const { me, team, adjectives, project, person } = population;
  const adjective = adjectives.length ? `${adjectives.join(', ')} ` : '';
  let text;
  if (locale === 'en') {
    const tasks = `${me ? 'your ' : team ? `${team.en}'s ` : person ? `${person}'s ` : ''}${adjective}${population.milestone ? 'milestones' : 'tasks'}${population.after ? ` ${population.after}` : ''}${project ? ` in the ${project} project` : ''}`;
    const dimension = groupBy ? GROUP_TITLES[groupBy][1] : null;
    text = dimension ? `${dimension} distribution of ${tasks}` : tasks;
  } else {
    const place = `${team ? `${team.of} ` : ''}${project ? `${project} projesindeki ` : ''}${person ? `${person} sorumluluğundaki ` : ''}`;
    text = groupBy ? `${place}${adjective}${me ? 'görevlerinizin' : team ? 'görevlerinin' : 'görevlerin'} ${GROUP_TITLES[groupBy][0]} dağılımı`
      : population.milestone ? `${place}${adjective}${me ? 'kilometre taşlarınız' : team ? 'kilometre taşları' : 'kilometre taşları'}`
        : `${place}${adjective}${me ? 'görevleriniz' : team ? 'görevleri' : 'görevler'}`;
  }
  // Termin aralığı nüfusun parçasıdır: tek uçlu ve gruplanmış aralık da başlıkta yazılır (başlık nüfusu genişletemez).
  const { from, to } = population;
  const window = from && to && from === to ? ` (${day(from, locale)})` : from && to ? ` (${day(from, locale)} – ${day(to, locale)})`
    : from ? (locale === 'en' ? ` (due on or after ${day(from, locale)})` : ` (${day(from, locale)} ve sonrasında terminli)`)
      : to ? (locale === 'en' ? ` (due on or before ${day(to, locale)})` : ` (${day(to, locale)} ve öncesinde terminli)`) : '';
  // Kayıt adıyla başlayan başlıkta veri değiştirilmez; yalnızca sunucu metniyle başlayan başlığın ilk harfi büyür.
  const lead = locale !== 'en' && (project || person) ? text : `${text.charAt(0).toLocaleUpperCase(locale === 'en' ? 'en-US' : 'tr-TR')}${text.slice(1)}`;
  return `${lead}${window}`;
}

/**
 * Tablonun bütün nüfusu kanıtta mı? Bütün satır olguları tam kanıttan gelir, koleksiyonun bütün
 * satırları gösterilir ve (görev listesinde) nüfus sayısı satır sayısına eşittir. Tek satırlı tam nüfus da
 * nüfustur (tek görev, tek grup); birden çok gözlem isteyen önermeler kendi en az satır koşullarını taşır.
 */
export function wholePopulation({ group, described, distribution, population = null }) {
  const rows = described.rows;
  if (rows.length < 1 || !rows.every((row) => row.entries.length && row.entries.every(({ fact }) => fact.semantic?.complete === true
    && fact.semantic?.row?.collectionSize === rows.length))) return false;
  if (distribution) return true;
  const total = group.envelope.find((fact) => fact.field === 'totalCount');
  if (total) return total.value === rows.length && total.semantic?.complete === true;
  return population === rows.length;
}

/** Nüfus betimi satırların doğrulanmış süzgecidir; satır başına proje bağlamı nüfusu daraltmaz. */
export function populationScope(described) {
  const filters = described.rows[0]?.entries[0]?.fact.semantic?.filters || {};
  const { project: _rowProject, ...rest } = filters;
  return rest.projectId ? filters : rest;
}

/**
 * Sayım ölçüsü seçilmemiş görev listesinin sayımı: sunucu, atfedilen kanıtın nüfusun tamamı olduğunu (tam,
 * kesilmemiş, imleçsiz, döndürülen = kesin toplam) doğruladıysa ve tablo o nüfusun bütün satırlarını taşıyorsa.
 * Tek görevlik tam nüfus da sayımdır.
 * `fallback(scoped, bind)`: doğal betim süzgeçlerin tamamını ifade edemezse sunucunun ölçütlü belirlenimci cümlesi
 * (ör. kilometre taşı süzgeci); sayım hiçbir zaman süzgeçleri düşürülmüş daha geniş bir nüfusa yazılmaz.
 */
export function populationProposition({ group, described, size, locale, fallback = null }) {
  if (group.tool !== 'rota_task_search' || !Number.isSafeInteger(size) || size < 1 || described.rows.length !== size) return null;
  const facts = described.rows.flatMap((row) => row.entries.map(({ fact }) => fact));
  if (!facts.every((fact) => fact.semantic?.complete === true)) return null;
  const scoped = populationScope(described);
  const bind = taskCollectionBind(group, scoped, size, locale);
  const realized = taskCountSentence(scoped, size, locale, { bind, semantic: facts[0]?.semantic }) || fallback?.(scoped, bind) || null;
  return realized ? { kind: 'count', tone: countTone(scoped, size), evidenceId: group.evidenceId, ...realized, fluent: Object.freeze({ count: size }) } : null;
}

/** Tek değerli sayısal ya da tarih sütunu; değerler satır sırasıyla. */
function columnValues(described, index, type) {
  const values = described.rows.map((row) => row.cells[index]);
  if (!values.every((facts) => facts.length === 1)) return null;
  const facts = values.map(([fact]) => fact);
  if (type === 'number') return facts.every((fact) => Number.isFinite(fact.value)) ? facts : null;
  return facts.every((fact) => fact.semantic?.valueType === 'date' && typeof fact.value === 'string' && DAY.test(fact.value)) ? facts : null;
}

/** Değerin tekil sahibi; adı tabloda tekil değilse yalnızca değer söylenir. */
function soleRow(described, facts, target) {
  const indexes = facts.map((fact, index) => (fact.value === target ? index : -1)).filter((index) => index >= 0);
  if (indexes.length !== 1) return null;
  const title = described.rows[indexes[0]].title;
  return title && described.rows.filter((row) => row.title === title).length === 1 ? title : null;
}

/**
 * Uç değerin tekil sahibi görev aramasının görev satırıysa tekil görev kartının bağı (ICE): satırın kanıttaki görev kimliği.
 * Sahip tekil değilse ya da satır kimliği bilinmiyorsa bağ yoktur (ad düz kalın metin olarak kalır).
 */
function soleTaskBind(group, described, facts, target, collection) {
  if (group?.tool !== 'rota_task_search' || String(collection ?? '').split('.').at(-1) !== 'tasks') return null;
  const indexes = facts.map((fact, index) => (fact.value === target ? index : -1)).filter((index) => index >= 0);
  if (indexes.length !== 1) return null;
  const identity = described.rows[indexes[0]]?.entries?.[0]?.fact?.semantic?.row?.identity;
  return typeof identity === 'string' && identity ? { type: 'task', evidenceId: group.evidenceId, taskId: identity } : null;
}

/**
 * Uç değer cümlesi. `fluent.pair.tail`, aynı sütunun karşı ucundan SONRA gelirse kullanılan ikinci yan cümledir
 * ("…, en kısa süredir geciken ise **Y** (**1 gün**)"); `fluent.names`, adı söylenen en uzun gecikmeli görevdir.
 */
function extremeSentence({ kind, metric, type, label, value, owner, locale, semantic, ownerBind = null }) {
  const en = locale === 'en';
  // Adı söylenen satır bir görevse (ICE) adı tekil görev kartına bağlanır; değer ve cümle değişmez.
  const ownerPart = owner ? bound(strongPart(owner), ownerBind) : null;
  const named = owner ? [' (', ownerPart, ')'] : [];
  const pair = (tail, extra = {}) => ({ pair: { role: kind, tail }, ...extra });
  const high = kind === 'maximum';
  if (metric === 'task.overdueDays') {
    const amount = en ? `${number(value, locale)} ${value === 1 ? 'day' : 'days'}` : `${number(value, locale)} gün`;
    // Aşama G: en uzun gecikme, hemen önceki aynı nüfusun sayım cümlesine yan cümle olarak bağlanabilir ("Şu anda **3** gecikmiş
    // göreviniz var; en uzun süredir geciken görev **X** (**23 gün**).").
    if (owner) {
      return { ...sentence(en ? [`The ${high ? 'longest' : 'shortest'}-overdue task is `, ownerPart, ' (', strongPart(amount), ').']
        : [`En ${high ? 'uzun' : 'kısa'} süredir geciken görev `, ownerPart, ' (', strongPart(amount), ').']),
      fluent: pair(en ? [`and the ${high ? 'longest' : 'shortest'}-overdue is `, ownerPart, ' (', strongPart(amount), ')'] : [`en ${high ? 'uzun' : 'kısa'} süredir geciken ise `, ownerPart, ' (', strongPart(amount), ')'],
        high ? { names: owner, days: value, afterCount: en ? ['; the longest-overdue task is ', ownerPart, ' (', strongPart(amount), ')'] : ['; en uzun süredir geciken görev ', ownerPart, ' (', strongPart(amount), ')'] } : {}) };
    }
    return { ...sentence(en ? [`The ${high ? 'longest' : 'shortest'} delay is `, strongPart(amount), '.'] : [`En ${high ? 'uzun' : 'kısa'} gecikme `, strongPart(amount), '.']),
      fluent: pair(en ? [`and the ${high ? 'longest' : 'shortest'} is `, strongPart(amount)] : [`en ${high ? 'uzun' : 'kısa'} gecikme ise `, strongPart(amount)],
        high ? { afterCount: en ? ['; the longest delay is ', strongPart(amount)] : ['; en uzun gecikme ', strongPart(amount)] } : {}) };
  }
  if (metric === 'task.targetFinish') {
    return { ...sentence(en ? [`The ${high ? 'latest' : 'earliest'} deadline is `, strongPart(day(value, locale)), ...named, '.']
      : [`En ${high ? 'geç' : 'erken'} termin `, strongPart(day(value, locale)), ...named, '.']),
    fluent: pair(en ? [`and the ${high ? 'latest' : 'earliest'} is `, strongPart(day(value, locale)), ...named] : [`en ${high ? 'geç' : 'erken'} termin ise `, strongPart(day(value, locale)), ...named]) };
  }
  const shown = type === 'date' ? day(value, locale) : numericValue(value, semantic, locale);
  const word = type === 'date' ? (high ? ['latest', 'en geç'] : ['earliest', 'en erken']) : (high ? ['highest', 'en yüksek'] : ['lowest', 'en düşük']);
  if (en) {
    return { ...sentence([`The ${word[0]} “`, t(label), '” value is ', strongPart(shown), ...named, '.']),
      fluent: pair([`and the ${word[0]} is `, strongPart(shown), ...named]) };
  }
  // Satırı adıyla söylenebilen uçta özne satırdır ("“Gecikmiş görev” değeri en yüksek olan **X** (**2**)").
  if (owner) {
    return { ...sentence(['“', t(label), `” değeri ${word[1]} olan `, ownerPart, ' (', strongPart(shown), ').']),
      fluent: pair([`${word[1]} olan ise `, ownerPart, ' (', strongPart(shown), ')']) };
  }
  return { ...sentence(['“', t(label), `” sütununda ${word[1]} ${type === 'date' ? 'tarih' : 'değer'} `, strongPart(shown), '.']),
    fluent: pair([`${word[1]} ${type === 'date' ? 'tarih' : 'değer'} ise `, strongPart(shown)]) };
}

/**
 * Bütün nüfusu taşıyan tablonun türetilmiş önermeleri: dağılımda toplam, çoğunluk ya da en büyük grup
 * ve döküm; satır tablosunda sayısal ve tarih sütunlarının en büyük/en küçük değeri.
 */
export function tablePropositions({ group, described, distribution, locale, population = null, collection = null }) {
  if (!wholePopulation({ group, described, distribution, population })) return [];
  const out = [];
  const en = locale === 'en';
  // `column`: önermenin dayandığı tablo sütunu (sunucunun sütun sırası); grafik yönlendirmesi ancak aynı sütunu gösterir.
  let column = null;
  const add = (kind, realized, tone = 'info', fluent = null) => {
    if (realized) out.push({ kind, tone, evidenceId: group.evidenceId, ...(column == null ? {} : { column }), ...realized, ...(fluent ? { fluent: Object.freeze(fluent) } : {}) });
  };
  if (distribution) {
    // Toplam, çoğunluk, en büyük grup, tamamlanma ve döküm yalnızca BÜTÜN görevleri sayan sütundan (tasks.total):
    // açık, gecikmiş ya da tamamlanmış alt kümesi bütün görevlerin paydası değildir. Ölçü kimliği kanıtın türüdür.
    const index = described.columns.findIndex((item, position) => item.numeric && columnValues(described, position, 'number')?.every((fact) => fact.semantic?.metric === 'tasks.total'));
    const facts = index >= 0 ? columnValues(described, index, 'number') : null;
    if (!facts) {
      openPartition(described, group, locale, add);
      return out;
    }
    if (!facts.every((fact) => Number.isSafeInteger(fact.value) && fact.value >= 0)) return [];
    column = index;
    const groupBy = facts[0].semantic?.groupBy;
    if (!EXCLUSIVE_GROUP_BY.includes(groupBy) || !facts.every((fact) => fact.semantic?.groupBy === groupBy)) return [];
    const total = facts.reduce((sum, fact) => sum + fact.value, 0);
    if (total <= 0) return [];
    const filters = facts[0].semantic?.filters;
    const whose = ownerParts(filters, locale);
    add('total', TASK_TOOLS.has(group.tool) ? taskCountSentence(filters, total, locale, { semantic: facts[0].semantic, total: true, bind: taskCollectionBind(group, filters, total, locale) }) : null, 'info', { count: total });
    const totalOperand = operand({ evidenceId: group.evidenceId, field: 'totalCount', value: total, label: locale === 'en' ? 'All tasks' : 'Bütün görevler' });
    // Kısmi tarih kovaları tam dönemle aynı uzunlukta değildir: toplam korunur, en büyük kova / çoğunluk iddiası kurulmaz.
    if (['date_week', 'date_month'].includes(groupBy) && facts.some((fact) => fact.semantic?.group?.partial || fact.semantic?.series?.partial)) return out;
    const max = Math.max(...facts.map((fact) => fact.value));
    const ownerTitle = soleRow(described, facts, max);
    const ownerFact = facts.find((fact) => fact.value === max);
    const owner = ownerTitle == null ? null : canonicalGroupLabel(ownerFact, ownerTitle, locale);
    const ownerBind = owner ? factTaskBind(ownerFact, { locale, scope: owner }) : null;
    const ownerOperand = owner ? factOperand(ownerFact, owner) : null;
    // Tek dolu grup (bütün görevler aynı grupta) çoğunluk değildir: toplam ve döküm onu söyler.
    if (owner && max < total) {
      const share = sharePercent(max, total);
      const place = groupPlace(groupBy, owner, locale, ownerBind);
      const done = groupBy === 'status' && facts[facts.findIndex((fact) => fact.value === max)].semantic?.group?.key === 'done';
      if (max * 2 > total) {
        // Çoğunluk ("büyük bölümü") yalnızca birbirini dışlayan tam dağılımda pay yarıyı aştığında; gösterilen pay da %50'yi aşar.
        const majority = majorityPercent(max, total, locale);
        const majorityBind = calcBind({ numerator: ownerOperand, denominator: totalOperand, shown: majorityValue(max, total), rule: 'majority', title: locale === 'en' ? 'Majority share' : 'Çoğunluk payı' });
        // Akıcı biçim: toplam söylendiyse özne yinelenmez ("… göreviniz var ve bunların büyük bölümü …").
        const them = en ? ['most of them (', v(percent(majority, locale), majorityBind), ') ', ...place] : ['bunların büyük bölümü (', v(percent(majority, locale), majorityBind), ') ', ...place];
        add('majority', en
          ? sentence([`Most of ${whose ? '' : 'the tasks in this result'}`, ...(whose || []), ' (', v(percent(majority, locale), majorityBind), ') ', ...place, '.'])
          : sentence([...(whose || ['bu sonuçtaki görevlerin']), ' büyük bölümü (', v(percent(majority, locale), majorityBind), ') ', ...place, '.']), done ? 'success' : 'info',
        { anaphor: { count: total, join: [en ? ', and ' : ' ve ', ...them], lead: them } });
      } else {
        const shareBind = calcBind({ numerator: ownerOperand, denominator: totalOperand, shown: share, rule: 'share', title: locale === 'en' ? 'Group share' : 'Grubun payı' });
        const largest = en ? ['the largest group is ', v(owner, ownerBind), ' (', v(number(max, locale), ownerBind), ` ${max === 1 ? 'task' : 'tasks'}, `, v(percent(share, locale), shareBind), ')']
          : ['en büyük grup ', v(owner, ownerBind), ' (', v(number(max, locale), ownerBind), ' görev, ', v(percent(share, locale), shareBind), ')'];
        add('largest', en
          ? sentence(['The largest group is ', v(owner, ownerBind), ': ', v(number(max, locale), ownerBind), ` ${max === 1 ? 'task' : 'tasks'} (`, v(percent(share, locale), shareBind), ').'])
          : sentence(['En büyük grup ', v(owner, ownerBind), ': ', v(number(max, locale), ownerBind), ' görev (', v(percent(share, locale), shareBind), ').']), 'info',
        { anaphor: { count: total, join: [en ? ', and ' : '; ', ...largest], lead: largest } });
      }
    }
    // Tamamlanma: durum anahtarları sunucunun kanonik kodlarıdır (etiket metni yorumlanmaz).
    const keys = facts.map((fact) => fact.semantic?.group?.key);
    if (groupBy === 'status' && keys.every((key) => ['todo', 'in_progress', 'done'].includes(key))) {
      const done = facts.reduce((sum, fact, position) => sum + (keys[position] === 'done' ? fact.value : 0), 0);
      const open = total - done;
      if (done > 0 && open > 0) {
        const share = sharePercent(done, total);
        const doneFact = facts[keys.indexOf('done')];
        const doneBind = calcBind({ numerator: factOperand(doneFact, locale === 'en' ? 'Completed tasks' : 'Tamamlanan görev'), denominator: totalOperand, shown: share, rule: 'share',
          title: locale === 'en' ? 'Completion share' : 'Tamamlanma payı', tone: 'done' });
        const openBind = taskCollectionBind(group, { ...(filters || {}), statuses: ['todo', 'in_progress'] }, open, locale, 'data.totals.open');
        const sofar = en ? ['so far ', v(percent(share, locale), doneBind), ' are completed; ', v(number(open, locale), openBind), ` ${open === 1 ? 'task is' : 'tasks are'} still open`]
          : share < 1 ? ['tamamlanma oranı ', v(percent(share, locale), doneBind), '; ', v(number(open, locale), openBind), ' görev hâlâ açık']
            : ['şu ana kadar ', v(percent(share, locale), doneBind), `${turkishPossessiveSuffix(share)} tamamlandı; `, v(number(open, locale), openBind), ' görev hâlâ açık'];
        add('completion', en
          ? sentence([v(percent(share, locale), doneBind), ` of ${whose ? '' : 'the tasks in this result'}`, ...(whose || []), ' are completed; ', v(number(open, locale), openBind), ` ${open === 1 ? 'task is' : 'tasks are'} still open.`])
          : sentence([...(whose || ['bu sonuçtaki görevlerin']), share < 1 ? ' tamamlanma oranı ' : ' ', v(percent(share, locale), doneBind),
            share < 1 ? '; ' : `${turkishPossessiveSuffix(share)} tamamlandı; `, v(number(open, locale), openBind), ' görev hâlâ açık.']),
        done * 2 > total ? 'success' : 'info', { anaphor: { count: total, join: [en ? ', and ' : ' ve ', ...sofar], lead: sofar } });
      }
    }
    if (described.rows.length <= MAX_BREAKDOWN_GROUPS) {
      const items = described.rows.flatMap((row, position) => [...(position ? [', '] : []), t(canonicalGroupLabel(facts[position], row.title, locale)), ' ',
        v(number(facts[position].value, locale), factTaskBind(facts[position], { locale, scope: canonicalGroupLabel(facts[position], row.title, locale) }))]);
      add('breakdown', sentence([`${GROUP_NOUNS[groupBy][lang(locale)]}: `, ...items, '.']));
    }
    return out;
  }
  // Satır istatistikleri (uç, ortalama, eşik, yayılma, yoğunlaşma) birden çok gözlem ister.
  if (described.rows.length < 2) return out;
  // Proje ve kişi satırları (portföy, iş yükü): sütun sütun istatistik yerine analist özeti (kapsama ve öndeki satır).
  const leaf = String(collection ?? '').split('.').at(-1);
  if ((group.tool === 'rota_portfolio_summary' && leaf === 'projects') || (group.tool === 'rota_workload_summary' && leaf === 'people')) {
    // Aşama F: proje kapsama cümlesi ("9 projenin 8'inde") hangi değerleri söylediğini bildirir. Düzen, aynı kanıtın
    // "gecikmiş görevi olan proje" toplamını yalnızca bu değerler ayrıntıdaki toplamlarla BİREBİR eşitse yinelemez.
    entityLead(described, leaf === 'projects' ? 'project' : 'person', locale, (kind, realized, tone, at, late, joined = null) => {
      column = at;
      const claims = kind === 'coverage' && leaf === 'projects' && Number.isSafeInteger(late)
        ? { claims: [{ metric: 'projects.withOverdue', values: { 'projects.withOverdue': late, 'projects.total': described.rows.length } }] } : null;
      add(kind, realized, tone, claims || joined ? { ...(claims || {}), ...(joined || {}) } : null);
    }, group.tool !== 'rota_workload_summary' || group.main.entries.some(({ fact }) => fact.field === 'data.populationComplete' && fact.value === true));
    column = null;
    return out;
  }
  // Sayısal sütunlar önce gelir; yalnızca bütünü gecikmiş görevlerde termin aralığı gecikme uçlarını yineler.
  const order = described.columns.map((item, index) => ({ item, index })).sort((left, right) => Number(right.item.numeric) - Number(left.item.numeric));
  for (const { item: header, index } of order) {
    column = index;
    const type = header.numeric ? 'number' : 'date';
    const facts = columnValues(described, index, type);
    if (!facts) continue;
    const values = facts.map((fact) => fact.value);
    const sorted = [...values].sort((left, right) => (type === 'number' ? left - right : left.localeCompare(right)));
    if (type === 'date' && sorted[0] === sorted.at(-1)) continue;
    const metric = facts[0].semantic?.metric || null;
    if (!facts.every((fact) => fact.semantic?.metric === metric && fact.semantic?.unit === facts[0].semantic?.unit && fact.semantic?.measure === facts[0].semantic?.measure)) continue;
    const semantic = facts[0].semantic || {};
    if (type === 'number' && numericValue(values[0], semantic, locale) == null) continue;
    const overdue = metric === 'task.overdueDays';
    if (type === 'date') {
      if (metric === 'task.targetFinish' && out.some((item) => item.kind === 'maximum'
        && described.rows.every((row) => row.cells[item.column]?.[0]?.semantic?.metric === 'task.overdueDays' && row.cells[item.column][0].value > 0))) continue;
      add('minimum', extremeSentence({ kind: 'minimum', metric, type, label: header.label, value: sorted[0], owner: soleRow(described, facts, sorted[0]), locale,
        ownerBind: soleTaskBind(group, described, facts, sorted[0], collection) }));
      const deadline = metric === 'task.targetFinish';
      add('span', deadline
        ? sentence(en ? ['Deadlines range from ', v(day(sorted[0], locale)), ' to ', v(day(sorted.at(-1), locale)), '.'] : ['Terminler ', v(day(sorted[0], locale)), ' ile ', v(day(sorted.at(-1), locale)), ' arasında.'])
        : sentence(en ? ['“', t(header.label), '” values range from ', v(day(sorted[0], locale)), ' to ', v(day(sorted.at(-1), locale)), '.']
          : ['“', t(header.label), '” değerleri ', v(day(sorted[0], locale)), ' ile ', v(day(sorted.at(-1), locale)), ' arasında.']), 'info',
      // En erken uçtan sonra yalnızca öteki uç söylenir (en erken tarih yinelenmez).
      { pair: { role: 'span', tail: en ? [`and the ${deadline ? 'latest deadline' : 'latest'} is `, v(day(sorted.at(-1), locale))] : [deadline ? 'en geç termin ise ' : 'en geç tarih ise ', v(day(sorted.at(-1), locale))] } });
      continue;
    }
    if (sorted[0] !== sorted.at(-1)) for (const kind of ['maximum', 'minimum']) {
      const value = kind === 'maximum' ? sorted.at(-1) : sorted[0];
      add(kind, extremeSentence({ kind, metric, type, label: header.label, value, owner: soleRow(described, facts, value), locale, semantic,
        ownerBind: soleTaskBind(group, described, facts, value, collection) }), overdue && kind === 'maximum' ? 'warning' : 'info');
    }
    if (values.length >= 3) {
      const value = Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 10) / 10;
      const mean = overdue ? number(value, locale) : numericValue(value, semantic, locale);
      add('average', overdue
        ? sentence(en ? ['The average delay is ', v(`${mean} days`), '.'] : ['Gecikmelerin ortalaması ', v(`${mean} gün`), '.'])
        : sentence(en ? ['The average “', t(header.label), '” is ', v(mean), '.'] : ['“', t(header.label), '” ortalaması ', v(mean), '.']), 'info',
      // Sayım cümlesine eklenen yan cümle: "Şu anda **5** gecikmiş görev var ve ortalama gecikme **10,8 gün**."
      // Sayım cümlesine "ilk ele alınabilecek iş" yan cümlesi bağlandıysa ortalama onun ardından gelir ("…, ortalama gecikme ise …").
      overdue ? { stat: en ? [', with an average delay of ', v(`${mean} days`)] : [' ve ortalama gecikme ', v(`${mean} gün`)],
        afterLead: en ? [', and the average delay is ', v(`${mean} days`)] : [', ortalama gecikme ise ', v(`${mean} gün`)] } : null);
    }
    if (overdue) {
      // Bir haftayı aşan gecikme: sunucunun sabit eşiği (7 gün), modelin yorumu değil.
      const late = values.filter((value) => value > 7).length;
      const base = values.length;
      // ICE-2: bir haftayı aşan gecikmeli satırlar aynı tam nüfusun adlandırılmış alt kümesidir; taban aramanın kendi sayımıdır.
      const lateIds = facts.filter((fact) => fact.value > 7).map((fact) => fact.semantic?.row?.identity);
      const lateBind = group.tool === 'rota_task_search' && late > 0 && lateIds.every(Boolean)
        ? { type: 'tasks', evidenceId: group.evidenceId, taskIds: lateIds, count: lateIds.length, title: en ? 'More than a week overdue' : 'Bir haftadan uzun süredir gecikmiş görevler', tone: 'overdue' } : null;
      const baseBind = group.tool === 'rota_task_search' ? taskCollectionBind(group, populationScope(described), base, locale) : null;
      const week = en ? ' more than a week overdue' : ' bir haftadan uzun süredir gecikmiş';
      if (!late) {
        add('threshold', sentence(en ? ['None of these tasks is more than a week overdue.'] : ['Hiçbir görevin gecikmesi bir haftayı aşmıyor.']), 'success',
          { share: shareForms(en ? ['none of these tasks is more than a week overdue'] : ['hiçbir görevin gecikmesi bir haftayı aşmıyor'],
            en ? ['none of them is more than a week overdue'] : ['bunların hiçbirinin gecikmesi bir haftayı aşmıyor'], en ? ['none is more than a week overdue'] : ['hiçbirinin gecikmesi bir haftayı aşmıyor'], base) });
      } else if (late === base) {
        add('threshold', sentence(en ? ['All of these tasks are more than a week overdue.'] : ['Bu görevlerin tamamı bir haftadan uzun süredir gecikmiş.']), 'warning',
          { share: shareForms(en ? [`all of these tasks are${week}`] : [`bu görevlerin tamamı${week}`], en ? [`all of them are${week}`] : [`bunların tamamı${week}`],
            en ? [`all are${week}`] : [`tamamı${week}`], base) });
      } else {
        add('threshold', sentence(en ? [v(number(late, locale), lateBind), ` of the `, v(number(base, locale), baseBind), ' tasks are more than a week overdue.']
          : [v(number(base, locale), baseBind), ' görevin ', v(number(late, locale), lateBind), `${turkishPossessiveSuffix(late)} bir haftadan uzun süredir gecikmiş.`]), 'warning',
        { share: shareForms(en ? [v(number(late, locale), lateBind), ' of the ', v(number(base, locale), baseBind), ` tasks are${week}`] : [v(number(base, locale), baseBind), ' görevin ', v(number(late, locale), lateBind), `${turkishPossessiveSuffix(late)}${week}`],
          en ? ['of these, ', v(number(late, locale), lateBind), ` are${week}`] : ['bunların ', v(number(late, locale), lateBind), `${turkishPossessiveSuffix(late)}${week}`],
          en ? [v(number(late, locale), lateBind), ` are${week}`] : [v(number(late, locale), lateBind), `${turkishPossessiveSuffix(late)} de${week}`], base) });
      }
    }
  }
  column = null;
  // "Bu görevler" yalnızca görev koleksiyonunun satırlarıdır.
  if (TASK_TOOLS.has(group.tool) && String(collection ?? '').split('.').at(-1) === 'tasks') add('concentration', projectConcentration(described, locale, group));
  return out;
}

/** Türkçe bulunma eki (iyelikten sonra): "3'ü" → "3'ünde", "2'si" → "2'sinde", "6'sı" → "6'sında". */
function locativeOf(value) {
  const possessive = turkishPossessiveSuffix(value);
  return `${possessive}${/[ıu]$/.test(possessive) ? 'nda' : 'nde'}`;
}

const lowerLabel = (label, locale) => String(label).toLocaleLowerCase(locale === 'en' ? 'en-US' : 'tr-TR');

/**
 * Proje ya da kişi satırlarının (bütün nüfus) analist özeti: gecikmiş görevi olan satırların kapsaması ve birden çok
 * sayı sütununda tekil en yüksek değeri taşıyan satır ("**X**, açık görev (**6**) ve gecikmiş görev (**2**) sayısında en üstte").
 */
function entityLead(described, noun, locale, add, allowLead = true) {
  const en = locale === 'en';
  const counts = described.columns.map((header, index) => ({ header, index, facts: header.numeric ? columnValues(described, index, 'number') : null }))
    // Aşama G: tamamlanan iş bir baskı göstergesi değildir; "ilk sırada" yargısına girmez (tablo sütunu olarak kalır).
    // Oran sütunu (ör. tamamlanma yüzdesi) görev adedi değildir: tam sayı olsa da yük önderine katılmaz.
    .filter(({ facts }) => facts && facts.every((fact) => Number.isSafeInteger(fact.value) && fact.value >= 0 && String(fact.semantic?.metric || '').startsWith('tasks.')
      && fact.semantic?.metric !== 'tasks.done' && !/Percent$/.test(String(fact.semantic?.metric || ''))));
  const total = described.rows.length;
  const overdue = counts.find(({ facts }) => facts.every((fact) => fact.semantic?.metric === 'tasks.overdue'));
  // ICE-2: kapsama sayıları varlık koleksiyonuna (satırların kendisi), öndeki satır varlık kartına, sayıları satırın nüfusuna bağlanır.
  const tool = overdue?.facts[0]?.semantic?.provenance?.tool || counts[0]?.facts[0]?.semantic?.provenance?.tool || null;
  const evidenceId = factEvidenceId(described.rows[0]?.entries[0]?.fact);
  const rowPaths = (facts) => facts.map((fact) => fact.semantic?.row?.path);
  const collection = (facts, title) => (evidenceId && facts.length ? entitiesBind({ tool, evidenceId, rows: rowPaths(facts), groupBy: facts[0].semantic?.groupBy, title, locale }) : null);
  if (overdue && (noun === 'project' || allowLead)) {
    const lateFacts = overdue.facts.filter((fact) => fact.value > 0);
    const late = lateFacts.length;
    const nouns = en ? (noun === 'project' ? ['project', 'projects'] : ['person', 'people']) : (noun === 'project' ? 'proje' : 'kişi');
    const allBind = collection(overdue.facts, en ? (noun === 'project' ? 'Listed projects' : 'Listed people') : (noun === 'project' ? 'Listelenen projeler' : 'Listelenen kişiler'));
    const lateBind = collection(lateFacts, en ? (noun === 'project' ? 'Projects with overdue tasks' : 'People with overdue tasks') : (noun === 'project' ? 'Gecikmiş görevi olan projeler' : 'Gecikmiş görevi olan kişiler'));
    const realized = late === total
      ? sentence(en ? [noun === 'project' ? 'All ' : 'All ', v(number(total, locale), allBind), ` ${nouns[1]} have overdue tasks.`]
        : [`listedeki `, v(number(total, locale), allBind), ` ${nouns}nin hepsinde gecikmiş görev var.`])
      : late === 0
        ? sentence(en ? [`None of the ${nouns[1]} has overdue tasks.`] : [`${nouns === 'proje' ? 'Projelerin' : 'Kişilerin'} hiçbirinde gecikmiş görev yok.`])
        : sentence(en ? [v(number(late, locale), lateBind), ' of the ', v(number(total, locale), allBind), ` ${nouns[1]} have overdue tasks.`]
          : [v(number(total, locale), allBind), ` ${nouns}nin `, v(number(late, locale), lateBind), `${locativeOf(late)} gecikmiş görev var.`]);
    add('coverage', realized, late ? 'warning' : 'success', overdue.index, late);
  }
  if (!allowLead) return;
  const leads = counts.map((item) => {
    const max = Math.max(...item.facts.map((fact) => fact.value));
    return max > 0 ? { ...item, max, owner: soleRow(described, item.facts, max) } : null;
  }).filter((item) => item?.owner);
  const owners = new Map();
  for (const item of leads) owners.set(item.owner, [...(owners.get(item.owner) || []), item]);
  const ranked = [...owners.entries()].sort((left, right) => right[1].length - left[1].length);
  if (!ranked.length || (ranked[1] && ranked[1][1].length === ranked[0][1].length)) return;
  const [owner, columns] = ranked[0];
  const labels = columns.map((item) => lowerLabel(item.header.label, locale));
  const ownerFacts = columns.map((item) => item.facts.find((fact) => fact.value === item.max));
  const ownerBind = ownerFacts[0] ? factEntityBind(ownerFacts[0]) : null;
  const amount = (item, index) => v(number(item.max, locale), factTaskBind(ownerFacts[index], { locale, scope: owner }));
  // Aşama F: "**X**, açık görev (**12**) … sayısında en üstte" yerine sayılar sıfat gibi okunur: "**X**, **12** açık ve **5** gecikmiş
  // görevle projeler arasında ilk sırada." Etiket "görev" adıyla bitmiyorsa eski (etiketli) biçim kalır.
  if (!en && labels.every((label) => label.endsWith(' görev'))) {
    const listed = series(columns.map((item, index) => [amount(item, index), ` ${labels[index].slice(0, -' görev'.length)}`]), locale);
    // Aşama G: kapsama cümlesinin hemen ardından tek cümlede ("… gecikmiş görev var; **X** ise … görevle ilk sırada.").
    add('leader', sentence([v(owner, ownerBind), ', ', ...listed, ` görevle ${noun === 'project' ? 'projeler' : 'listelenen kişiler'} arasında ilk sırada.`]), 'info', columns[0].index, null,
      { afterCoverage: ['; ', v(owner, ownerBind), ' ise ', ...listed, ' görevle ilk sırada'] });
    return;
  }
  const listed = series(columns.map((item, index) => [labels[index], ' (', amount(item, index), ')']), locale);
  add('leader', sentence(en ? [v(owner, ownerBind), ' leads in ', ...listed, '.'] : [v(owner, ownerBind), ', ', ...listed, ' sayısında en üstte.']), 'info', columns[0].index, null,
    { afterCoverage: en ? ['; ', v(owner, ownerBind), ' leads in ', ...listed] : ['; ', v(owner, ownerBind), ' ise ', ...listed, ' sayısında en üstte'] });
}

/**
 * Açık/tamamlanan bölümleriyle (tasks.open + tasks.done) okunan birbirini dışlayan gruplar: açık işlerin çoğunluğu ya da
 * en büyük grubu. Açık iş toplamı açık sütunun toplamıdır; pay yalnızca bu tam bölümden.
 */
function openPartition(described, group, locale, add) {
  const column = (metric) => described.columns.findIndex((item, position) => item.numeric && columnValues(described, position, 'number')?.every((fact) => fact.semantic?.metric === metric));
  const index = column('tasks.open');
  // Yalnızca açık + tamamlanan bölümleri birlikte okunduğunda (tam bölüntü); tek başına açık sütunu bir alt küme ölçüsüdür.
  if (column('tasks.done') < 0) return [];
  const facts = index >= 0 ? columnValues(described, index, 'number') : null;
  if (!facts || !facts.every((fact) => Number.isSafeInteger(fact.value) && fact.value >= 0)) return [];
  const groupBy = facts[0].semantic?.groupBy;
  if (!EXCLUSIVE_GROUP_BY.includes(groupBy) || !facts.every((fact) => fact.semantic?.groupBy === groupBy)) return [];
  if (['date_week', 'date_month'].includes(groupBy) && facts.some((fact) => fact.semantic?.group?.partial || fact.semantic?.series?.partial)) return [];
  const total = facts.reduce((sum, fact) => sum + fact.value, 0);
  const max = Math.max(...facts.map((fact) => fact.value));
  const title = soleRow(described, facts, max);
  const whose = ownerParts(facts[0].semantic?.filters, locale);
  if (!total || !title || !whose || max === total) return [];
  const ownerFact = facts.find((fact) => fact.value === max);
  const owner = canonicalGroupLabel(ownerFact, title, locale);
  const en = locale === 'en';
  const open = ownerParts(facts[0].semantic?.filters, locale, { open: true });
  const push = (kind, realized) => add(kind, realized);
  const ownerBind = factTaskBind(ownerFact, { locale, scope: owner });
  if (open && max * 2 > total) {
    const share = majorityPercent(max, total, locale);
    const shareBind = calcBind({ numerator: factOperand(ownerFact, owner), denominator: operand({ evidenceId: group.evidenceId, field: 'data.totals.open', value: total, label: en ? 'Open tasks' : 'Açık görev' }),
      shown: majorityValue(max, total), rule: 'majority', title: en ? 'Majority share' : 'Çoğunluk payı' });
    push('majority', en ? sentence(['Most of ', ...open, ' (', v(percent(share, locale), shareBind), ') ', ...groupPlace(groupBy, owner, locale, ownerBind), '.'])
      : sentence([...open, ' büyük bölümü (', v(percent(share, locale), shareBind), ') ', ...groupPlace(groupBy, owner, locale, ownerBind), '.']));
  } else if (open) {
    push('largest', en ? sentence(['The largest share of ', ...open, ' (', v(number(max, locale), ownerBind), ') ', ...groupPlace(groupBy, owner, locale, ownerBind), '.'])
      : sentence([...open, ' en büyük kısmı (', v(number(max, locale), ownerBind), ' görev) ', ...groupPlace(groupBy, owner, locale, ownerBind), '.']));
  }
}

/**
 * Görev satırlarının projelere dağılımı (satırın doğrulanmış proje bağlamından): tek projede toplanma, bir
 * projenin çoğunluğu ya da kaç projeye yayıldığı. Gruplama doğrulanmış proje KİMLİĞİYLEdir (aynı adlı iki proje
 * ayrıdır); ad yalnızca gösterimdir. Kimliği olmayan satırda yoğunlaşma iddiası yoktur.
 */
function projectConcentration(described, locale, group = null) {
  // Nüfus zaten tek projeyse ("bu projedeki gecikmiş işler") "hepsi bu projede" bilgi taşımaz.
  if (described.rows[0]?.entries[0]?.fact.semantic?.filters?.projectId) return null;
  const projects = described.rows.map((row) => ({ id: row.entries[0]?.fact.semantic?.row?.projectId || null, name: row.context?.project || null,
    taskId: row.entries[0]?.fact.semantic?.row?.identity || null }));
  if (projects.length < 2 || projects.some((project) => !project.id || !project.name)) return null;
  const counts = new Map();
  for (const { id, name } of projects) counts.set(id, { name, count: (counts.get(id)?.count || 0) + 1 });
  const en = locale === 'en';
  const total = projects.length;
  const withShare = (realized, share) => ({ ...realized, fluent: { share } });
  if (counts.size === 1) {
    const name = v(projects[0].name);
    return withShare(sentence(en ? ['All of these tasks are in the ', name, ' project.'] : ['Bu görevlerin tamamı ', name, ' projesinde.']),
      shareForms(en ? ['all of these tasks are in the ', name, ' project'] : ['bu görevlerin tamamı ', name, ' projesinde'],
        en ? ['all of them are in the ', name, ' project'] : ['bunların tamamı ', name, ' projesinde'], en ? ['all are in the ', name, ' project'] : ['hepsi ', name, ' projesinde'], total));
  }
  const ranked = [...counts.values()].sort((left, right) => right.count - left.count);
  // Ad, kimliği ayırt etmiyorsa (başka bir proje aynı adı taşıyor) bir projeyi adıyla öne çıkarmak yanıltır.
  if (ranked[0].count * 2 > total && ranked.filter((item) => item.name === ranked[0].name).length === 1) {
    // ICE-2: projedeki satırlar aynı tam nüfusun adlandırılmış alt kümesidir (görev kimlikleriyle); toplam aramanın kendi sayımıdır.
    const leadId = [...counts.entries()].find(([, item]) => item === ranked[0])?.[0];
    const taskIds = projects.filter((project) => project.id === leadId).map((project) => project.taskId);
    const subset = group?.tool === 'rota_task_search' && taskIds.every(Boolean) && taskIds.length === ranked[0].count
      ? { type: 'tasks', evidenceId: group.evidenceId, taskIds, count: taskIds.length, title: `${ranked[0].name} · ${en ? 'tasks' : 'görevler'}`, tone: 'neutral' } : null;
    const all = group?.tool === 'rota_task_search' ? taskCollectionBind(group, populationScope(described), total, locale) : null;
    const count = v(number(ranked[0].count, locale), subset);
    const of = `${turkishPossessiveSuffix(ranked[0].count)}`;
    const name = v(ranked[0].name);
    return withShare(sentence(en ? [count, ' of the ', v(number(total, locale), all), ' tasks are in the ', name, ' project.']
      : [v(number(total, locale), all), ' görevin ', count, `${of} `, name, ' projesinde.']),
    shareForms(en ? [count, ' of the ', v(number(total, locale), all), ' tasks are in the ', name, ' project'] : [v(number(total, locale), all), ' görevin ', count, `${of} `, name, ' projesinde'],
      en ? ['of these, ', count, ' are in the ', name, ' project'] : ['bunların ', count, `${of} `, name, ' projesinde'],
      en ? [count, ' are in the ', name, ' project'] : [count, `${of} de `, name, ' projesinde'], total));
  }
  const spread = v(number(counts.size, locale));
  return withShare(sentence(en ? ['The tasks are spread across ', spread, ' projects.'] : ['Görevler ', spread, ' projeye dağılmış.']),
    shareForms(en ? ['the tasks are spread across ', spread, ' projects'] : ['görevler ', spread, ' projeye dağılmış'],
      en ? ['they are spread across ', spread, ' projects'] : ['bu görevler ', spread, ' farklı projeye dağılmış'],
      en ? ['they are spread across ', spread, ' projects'] : ['görevler ', spread, ' farklı projeye dağılmış'], total));
}

/**
 * Aynı satır kümesinin payı üzerine kurulan önermenin akıcı biçimleri: `full` tek başına, `intro` küme bu paragrafta
 * sayıyla tanıtıldıysa ("bunların …"), `also` aynı kümenin pay dizisinde ikinci ve sonraki yan cümle ("…, 2'si de …").
 */
function shareForms(full, intro, also, base) {
  return Object.freeze({ base, full: Object.freeze(full), intro: Object.freeze(intro), also: Object.freeze(also) });
}

/** Not kutusunun sunucu etiketi; tonu önermelerin sunucu tonudur. */
export function noteLabel(tone, locale) {
  return { warning: ['Dikkat', 'Attention'], success: ['Olumlu', 'Positive'] }[tone]?.[lang(locale)] || (locale === 'en' ? 'Highlight' : 'Öne çıkan');
}

/** Sonraki bloğa yönlendiren düzen cümlesi: olgu değil, sunucunun çizdiği bloğun varlığıdır. */
export function pointerSentence({ type, style, distribution = false, chartType = null }, locale) {
  const en = locale === 'en';
  if (type === 'chart') {
    const family = chartFamily(chartType);
    if (family === 'kpi') return en ? 'The key figures are shown below.' : 'Öne çıkan göstergeleri aşağıda görebilirsiniz.';
    // Zaman çizelgesi gecikmiş (geçmiş) terminleri de gösterebilir.
    if (['timeline', 'milestone', 'gantt'].includes(family)) return en ? 'The timeline below shows these dates.' : 'Tarihleri aşağıdaki zaman çizelgesinde görebilirsiniz.';
    if (family === 'line' || BURN_TYPES.includes(family)) return en ? 'The chart below shows the change over time.' : 'Zaman içindeki değişimi aşağıdaki grafikte görebilirsiniz.';
    if (family === 'stacked') return en ? 'The chart below shows the status breakdown.' : 'Durum kırılımını aşağıdaki grafikte görebilirsiniz.';
    return distribution ? (en ? 'The chart below shows the distribution.' : 'Dağılımı aşağıdaki grafikte görebilirsiniz.')
      : (en ? 'The chart below compares the values.' : 'Değerleri aşağıdaki grafikte karşılaştırabilirsiniz.');
  }
  return style === 'table' ? (en ? 'You can see the details in the table below.' : 'Ayrıntıları aşağıdaki tabloda görebilirsiniz.')
    : (en ? 'The details are listed below.' : 'Ayrıntılar aşağıda listeleniyor.');
}

/** Tablonun satır adı (tamlayan): satırların ne olduğu sunucunun aracından ve gruplamasından bilinir. */
const TABLE_ROWS = Object.freeze({ projects: ['Projelerin', 'each project'], people: ['Kişilerin', 'each person'], project: ['Projelerin', 'each project'],
  assignee: ['Kişilerin', 'each person'], department: ['Bölümlerin', 'each department'], unit: ['Birimlerin', 'each unit'] });
/** Tek boyutlu görev dağılımları: "Görevlerin durumlara göre dağılımı …". */
// Termin kovaları tamamlanan ve termini olmayan işleri de içerir: tablo "termin aralıkları" değil terminle ilişkili durumlardır.
const TABLE_DIMENSIONS = Object.freeze({ status: ['durumlara', 'status'], priority: ['önceliklere', 'priority'], deadline: ['termin durumlarına', 'deadline status'],
  target_month: ['termin aylarına', 'deadline month'], date_week: ['haftalara', 'week'], date_month: ['aylara', 'month'], due_horizon: ['teslim ufuklarına', 'delivery horizon'] });

/**
 * Aşama G: bölümünde başka cümle olmayan tablonun girişi, tablonun neyi gösterdiğini söyleyen tam cümledir ("Projelerin açık,
 * gecikmiş ve yedi gün içinde terminli görev sayıları aşağıdaki tabloda yan yana veriliyor."). Sütunlar adlandırılamıyorsa
 * genel yönlendirme cümlesi kalır. Cümle olgu taşımaz (sayı yoktur); yalnızca tablonun içeriğini adlandırır.
 */
export function tableLeadSentence({ collection, groupBy = null, columns = [], groupKeys = [] }, locale) {
  const en = locale === 'en';
  const leaf = String(collection ?? '').split('.').at(-1);
  if (TABLE_DIMENSIONS[groupBy]) {
    return en ? `The table below shows how the tasks are distributed by ${TABLE_DIMENSIONS[groupBy][1]}.` : `Görevlerin ${TABLE_DIMENSIONS[groupBy][0]} göre dağılımı aşağıdaki tabloda veriliyor.`;
  }
  // Atamasız, açıklanamayan ya da birimi belirsiz satır bir kişi/birim değildir: satırlar adlandırılmaz, genel yönlendirme kalır.
  const nonEntity = groupKeys.some((key) => ORG_NON_ENTITY.has(String(key ?? '')));
  const rows = nonEntity ? null : TABLE_ROWS[leaf === 'groups' ? groupBy : leaf];
  const labels = columns.filter((column) => column.numeric).map((column) => lowerLabel(column.label, locale));
  const suffix = en ? ' tasks' : ' görev';
  if (!rows || !labels.length || !labels.every((label) => label.endsWith(suffix))) return pointerSentence({ type: 'rows', style: 'table' }, locale);
  const kinds = labels.map((label) => label.slice(0, -suffix.length));
  const listed = kinds.length === 1 ? kinds[0] : `${kinds.slice(0, -1).join(', ')}${en ? ' and ' : ' ve '}${kinds.at(-1)}`;
  return en ? `The table below shows the ${listed} task counts for ${rows[1]} side by side.` : `${rows[0]} ${listed} görev sayıları aşağıdaki tabloda yan yana veriliyor.`;
}

/* ── Aşama 4E: analist önermeleri ─────────────────────────────────── */

/**
 * Denge yargısının önkoşulu: aynı tam kanıtın sorumlusuz açık iş sayısı BİLİNİR ve bir kişinin ortalama yükünü aşmaz.
 * Bilinmiyorsa ya da büyükse "açık işler dengeli dağılmış" denmez (asıl iş atanmamış olabilir).
 */
function unassignedSmall(items, rows, assigned) {
  const fact = items.find(({ fact: item, evidenceId }) => item.field === 'data.unassignedOpenTasks' && evidenceId === rows[0].evidenceId);
  const value = fact?.fact.value;
  return Number.isSafeInteger(value) && value >= 0 && value * rows.length <= assigned;
}

/**
 * ICE-2: tamamlanma oranının işlem kartı: aynı kanıtın tamamlanan ve toplam görev sayıları (yükteki alanlar) ve sunucunun
 * tamamlanma kuralı (tam sayıya yuvarlama). Toplamlar kanıt yükünden doğrulanır; değer tutmazsa kart üretilmez.
 */
function completionBind(totals, rate, locale) {
  const sample = totals.get('tasks.completionRatePercent')?.fact || totals.get('tasks.open')?.fact;
  const evidenceId = factEvidenceId(sample);
  if (!evidenceId || !Number.isSafeInteger(rate)) return null;
  // Seçilmemiş toplam da aynı kanıt yükündedir: değer kart kurulurken yükten okunur ve oran yeniden hesaplanır.
  const side = (metric, field, label) => (totals.get(metric) ? factOperand(totals.get(metric).fact, label) : operand({ evidenceId, field, value: null, label }));
  return calcBind({ numerator: side('tasks.done', 'data.totals.done', locale === 'en' ? 'Completed tasks' : 'Tamamlanan görev'),
    denominator: side('tasks.total', 'data.totals.total', locale === 'en' ? 'All tasks' : 'Bütün görevler'),
    shown: rate, rule: 'round', title: locale === 'en' ? 'Completion rate' : 'Tamamlanma oranı', tone: 'done' });
}

/** Doğrulanmış tam kanıttan sayı (sonlu, negatif olmayan tam sayı); değilse `null`. */
const countOf = (entry) => (entry && Number.isSafeInteger(entry.fact.value) && entry.fact.value >= 0 ? entry.fact.value : null);
const ofCount = (value, locale) => (locale === 'en' ? number(value, locale) : `${number(value, locale)}${turkishPossessiveSuffix(value)}`);

/** Analist cümlesinin öznesi (kişi, proje ya da kişi karşılaştırmasında "Siz"); öznesiz kanıtta boş metin. */
function analysisSubject(sample, comparingPeople, locale) {
  const filters = sample?.filters;
  const person = filters?.person || (filters?.personSicil != null && sample?.entity?.type === 'person' ? sample.entity.name : null);
  if (filters?.personSicil != null && (!person?.trim() || person.trim() === UNRESOLVED_PERSON)) return '';
  const self = comparingPeople && filters?.assignee === 'me' ? (locale === 'en' ? 'You' : 'Siz') : null;
  return [self, person,
    filters?.projectId ? filters.project || (sample?.entity?.type === 'project' ? sample.entity.name : null) : null].filter(Boolean).join(' · ');
}

/**
 * Aşama F: yanıtın BÜTÜN kanıtı tek özneye (ör. tek proje ya da tek kişi) aitse analist cümlelerinin her birinin başına aynı
 * "**X**:" etiketi yazılmaz; özne ayrıntı cümlelerinde zaten adlandırılır. Öznesiz kanıt ya da ikinci özne varsa etiket kalır.
 * Bölüm başına önermeler bağımsız kalır; karar sayfa düzeyindedir.
 */
export function singleSubjectPropositions(conclusions, parts, locale = 'tr') {
  const facts = parts.flatMap((part) => part.presentation?.facts || []);
  const comparingPeople = facts.some((item) => item.fact?.semantic?.filters?.personSicil != null || item.fact?.semantic?.filters?.person);
  const subjects = new Set(facts.map((item) => {
    const f = item.fact?.semantic?.filters || {};
    return JSON.stringify([analysisSubject(item.fact?.semantic, comparingPeople, locale), f.personSicil ?? null, f.projectId ? String(f.projectId).toLowerCase() : null, ['me', 'team', 'person', 'unassigned'].includes(f.assignee) ? f.assignee : null]);
  }));
  if (subjects.size !== 1 || !subjects.values().next().value) return conclusions;
  return conclusions.map((item) => {
    if (!item.bare) return item;
    const { refers, ...realized } = item.bare;
    const fluent = item.proposition.fluent ? Object.freeze({ ...item.proposition.fluent, ...(refers ? { refers } : {}) }) : undefined;
    return { part: item.part, proposition: { ...item.proposition, ...realized, ...(fluent ? { fluent } : {}) } };
  });
}

/**
 * Bölümün doğrulanmış olgularından ANALİST önermeleri: karşıtlık (olumlu tamamlanma + gecikme riski), zamanlama baskısı
 * (açık işlerin gecikmiş payı), yakın termin yoğunluğu, kişiler arasında iş yükü yoğunlaşması ya da dengesi, gecikmelerin
 * kişide yoğunlaşması ve kanıta dayalı dikkat önceliği (en uzun gecikme). Her ilişki önkoşuluyla vardır; değerler, adlar ve
 * paylar yalnızca aynı tam kanıtın olgularıdır. Kişi hakkında yetkinlik ya da performans yargısı üretilmez: dil işlemseldir
 * (iş yükü, gecikme, yaklaşan termin).
 */
export function analystPropositions(parts, locale = 'tr') {
  const en = locale === 'en';
  const out = [];
  // Satır sırası tamlık payda ve dikkat sıralaması tek kanonik kanıt nüfusuna aittir.
  const evidenceParts = parts.flatMap((part) => {
    const evidencePopulations = new Map();
    for (const item of part.presentation?.facts || []) {
      if (item.fact?.semantic?.complete !== true) continue;
      if (!evidencePopulations.has(item.evidenceId)) evidencePopulations.set(item.evidenceId, []);
      evidencePopulations.get(item.evidenceId).push(item);
    }
    return [...evidencePopulations.values()].map((facts) => ({ index: part.index, presentation: { facts } }));
  });
  // Kişi ile kendisinin karşılaştırmasında kullanıcının kendi bölümünün önermeleri de öznesini taşır ("Siz: …").
  const comparingPeople = evidenceParts.some((part) => part.presentation.facts.some((item) => item.fact?.semantic?.filters?.personSicil != null || item.fact?.semantic?.filters?.person));
  const projectIds = new Map();
  for (const part of evidenceParts) for (const { fact } of part.presentation.facts) {
    const f = fact.semantic?.filters;
    if (f?.projectId && f.project) {
      if (!projectIds.has(f.project)) projectIds.set(f.project, new Set());
      projectIds.get(f.project).add(String(f.projectId).toLowerCase());
    }
  }
  for (const part of evidenceParts) {
    const ordinal = part.index + 1;
    const items = part.presentation.facts;
    const add = (evidenceId, kind, realized, tone = 'info', fluent = null) => {
      const sample = items.find((item) => item.evidenceId === evidenceId)?.fact.semantic;
      const filters = sample?.filters;
      const subject = analysisSubject(sample, comparingPeople, locale);
      if (filters?.personSicil != null && !subject || projectIds.get(filters?.project)?.size > 1) return;
      let bare = null;
      if (realized && subject) {
        // Etiketsiz biçim de saklanır: yanıtın bütün kanıtı tek özneye aitse sayfa etiketi düşürür (singleSubjectPropositions).
        bare = { markdown: realized.markdown, plain: realized.plain, parts: realized.parts, ...(fluent?.refers ? { refers: fluent.refers } : {}) };
        realized = sentence([v(subject), ': ', ...realized.parts]);
        // Koşullu açıklama başka öznenin anlatımına eklenmez: akıcı bağlar yalnızca AYNI kanıtın (tek özneli nüfus) önermeleri
        // arasında kurulur (§ fluentParagraph). Ek, özneyi taşıyan aynı kanıtın cümlesine eklenir; kısa öneri özneyi taşır.
        if (fluent?.refers) fluent = { ...fluent, refers: { ...fluent.refers, short: [v(subject), ': ', ...fluent.refers.short] } };
      }
      if (realized) out.push({ part: ordinal, proposition: { kind, tone, evidenceId, ...realized, ...(fluent ? { fluent: Object.freeze(fluent) } : {}) }, ...(bare ? { subject, bare } : {}) });
    };
    // Genel görünüm: görev analizinin toplamları (aynı kanıt).
    const populations = new Map();
    for (const item of items) {
      if (item.fact.semantic?.provenance?.tool !== 'rota_task_analytics' || !/^data\.totals\.[A-Za-z0-9]+$/.test(item.fact.field)) continue;
      if (!populations.has(item.evidenceId)) populations.set(item.evidenceId, new Map());
      populations.get(item.evidenceId).set(item.fact.semantic.metric, item);
    }
    const sameEvidence = (entries) => entries.every((entry) => entry && entry.evidenceId === entries[0].evidenceId);
    for (const totals of populations.values()) {
      const open = countOf(totals.get('tasks.open'));
      const overdue = countOf(totals.get('tasks.overdue'));
      const soon = countOf(totals.get('tasks.dueNext7Days'));
      const rateEntry = totals.get('tasks.completionRatePercent');
      const rate = rateEntry && Number.isFinite(rateEntry.fact.value) ? rateEntry.fact.value : null;
      const evidence = totals.get('tasks.open')?.evidenceId;
      // ICE-2: toplamlar aynı okumanın canlı nüfuslarına, oranlar sunucunun yeniden hesapladığı işlem kartına bağlanır.
      const bindOf = (metric) => (totals.get(metric) ? factTaskBind(totals.get(metric).fact, { locale }) : null);
      const openBind = bindOf('tasks.open');
      const overdueBind = bindOf('tasks.overdue');
      const soonBind = bindOf('tasks.dueNext7Days');
      const pressureBind = open > 0 && overdue != null ? calcBind({ numerator: factOperand(totals.get('tasks.overdue')?.fact, en ? 'Overdue tasks' : 'Gecikmiş görev'),
        denominator: factOperand(totals.get('tasks.open')?.fact, en ? 'Open tasks' : 'Açık görev'), shown: sharePercent(overdue, open), rule: 'share', title: en ? 'Overdue share of open work' : 'Açık işlerde gecikme oranı', tone: 'overdue' }) : null;

      if (open != null && overdue != null && sameEvidence([totals.get('tasks.open'), totals.get('tasks.overdue')])) {
        if (rate != null && rate >= 50 && overdue > 0 && sameEvidence([totals.get('tasks.open'), rateEntry])) {
          add(evidence, 'contrast', en
            ? sentence(['The completion picture is positive (', v(percent(rate, locale), completionBind(totals, rate, locale)), '); however, ', v(number(overdue, locale), overdueBind), ` overdue ${overdue === 1 ? 'task needs' : 'tasks need'} attention.`])
            : sentence(['Tamamlanma görünümü olumlu (', v(percent(rate, locale), completionBind(totals, rate, locale)), '); buna karşılık ', v(number(overdue, locale), overdueBind), ' gecikmiş görev dikkat gerektiriyor.']), 'warning',
          { states: ['tasks.completionRatePercent', 'tasks.overdue'] });
        } else if (open > 0 && overdue > 0) {
          const share = sharePercent(overdue, open);
          add(evidence, 'pressure', en
            ? sentence([v(number(overdue, locale), overdueBind), ` of the `, v(number(open, locale), openBind), ` open ${open === 1 ? 'task is' : 'tasks are'} overdue (`, v(percent(share, locale), pressureBind), ').'])
            : sentence(['Açık ', v(number(open, locale), openBind), ' görevin ', v(ofCount(overdue, locale), overdueBind), ' (', v(percent(share, locale), pressureBind), ') gecikmiş durumda.']), share >= 25 ? 'warning' : 'info',
          { host: 'totals', states: ['tasks.open', 'tasks.overdue'] });
        } else if (open > 0 && overdue === 0) {
          add(evidence, 'positive', en ? sentence(['There are currently no overdue tasks among the ', v(number(open, locale), openBind), ' open tasks.'])
            : sentence(['Açık ', v(number(open, locale), openBind), ' görev arasında şu anda gecikmiş görev yok.']), 'success', { host: 'totals', states: ['tasks.open', 'tasks.overdue'] });
        }
        if (open > 0 && soon != null && soon > 0 && sameEvidence([totals.get('tasks.open'), totals.get('tasks.dueNext7Days')])) {
          const due = en ? ` open ${soon === 1 ? 'task is' : 'tasks are'}` : ' açık görevin termini var';
          add(evidence, 'urgency', en
            ? sentence([v(number(soon, locale), soonBind), ` open ${soon === 1 ? 'task is' : 'tasks are'} due in the seven-day period starting today.`])
            : sentence(['Bugün başlayan yedi günlük dönemde ', v(number(soon, locale), soonBind), ' açık görevin termini var.']), soon * 2 >= open ? 'warning' : 'info',
          // Gecikme cümlesinin devamı: "…; bugün başlayan yedi günlük dönemde de **1** açık görevin termini var." Gecikme yoksa ve yakın
          // termin dikkat gerektiriyorsa karşıtlık ("ancak"), değilse yalın ek.
          { states: ['tasks.dueNext7Days'], follow: { key: 'totals',
            also: en ? ['; ', v(number(soon, locale), soonBind), `${due} also due in the seven-day period starting today`] : ['; bugün başlayan yedi günlük dönemde de ', v(number(soon, locale), soonBind), due],
            plain: en ? ['; ', v(number(soon, locale), soonBind), `${due} due in the seven-day period starting today`] : ['; bugün başlayan yedi günlük dönemde ', v(number(soon, locale), soonBind), due],
            contrast: en ? ['; however, ', v(number(soon, locale), soonBind), `${due} due in the seven-day period starting today`] : ['; ancak bugün başlayan yedi günlük dönemde ', v(number(soon, locale), soonBind), due] } });
        }
      }
    }
    // Kişiler arası iş yükü: iş yükü aracının TAM kişi satırları (kesilmemiş sıralama).
    const people = new Map();
    for (const item of items) {
      const match = /^data\.people\.(\d+)\.(name|openTasks|overdue)$/.exec(item.fact.field);
      if (!match || item.fact.semantic?.provenance?.tool !== 'rota_workload_summary') continue;
      if (!people.has(match[1])) people.set(match[1], { evidenceId: item.evidenceId, identity: `person:${item.evidenceId}:data.people.${match[1]}`, size: item.fact.semantic?.row?.collectionSize ?? null, facts: {} });
      people.get(match[1])[match[2]] = item.fact.value;
      people.get(match[1]).facts[match[2]] = item.fact;
    }
    const rows = [...people.values()].filter((row) => typeof row.name === 'string' && Number.isSafeInteger(row.openTasks) && row.openTasks >= 0);
    const populationComplete = rows.length && items.some(({ fact, evidenceId }) => evidenceId === rows[0].evidenceId
      && fact.field === 'data.populationComplete' && fact.value === true);
    if (populationComplete && rows.length >= 3 && rows.length === people.size && rows.every((row) => row.size === rows.length) && sameEvidence(rows)) {
      const sum = rows.reduce((total, row) => total + row.openTasks, 0);
      const top = [...rows].sort((left, right) => right.openTasks - left.openTasks);
      const unique = top[0].openTasks > top[1].openTasks;
      const low = top.at(-1).openTasks;
      // Yoğunlaşma: en yüksek kişi ikinciyi en az iki kat aşar ve atamaların en az üçte birini taşır.
      if (sum > 0 && unique && top[0].openTasks >= 2 * top[1].openTasks && top[0].openTasks * 3 >= sum) {
        const share = sharePercent(top[0].openTasks, sum);
        add(rows[0].evidenceId, 'concentration', en
          ? sentence([v(percent(share, locale)), ' of the open task assignments are on ', v(top[0].name, factEntityBind(top[0].facts.name)), '; the workload is concentrated on this person.'])
          : sentence(['Açık iş atamalarının ', v(`${percent(share, locale)}${turkishPossessiveSuffix(share)}`), ' ', v(top[0].name, factEntityBind(top[0].facts.name)), ' üzerinde; iş yükü bu kişide yoğunlaşıyor.']), share >= 50 ? 'warning' : 'info',
        { host: top[0].identity });
      } else if (low > 0 && top[0].openTasks * 2 <= low * 3 && unassignedSmall(items, rows, sum)) {
        // En düşük değer tek kişideyse o kişinin açık işlerine bağlanır; eşitlikte (birden çok nüfus) bağ kurulmaz.
        const lows = top.filter((row) => row.openTasks === low);
        const soleLow = lows.length === 1 ? factTaskBind(lows[0].facts.openTasks, { locale, scope: lows[0].name }) : null;
        const soleHigh = unique ? factTaskBind(top[0].facts.openTasks, { locale, scope: top[0].name }) : null;
        add(rows[0].evidenceId, 'balance', en
          ? sentence(['Open work is spread fairly evenly across people (highest ', v(number(top[0].openTasks, locale), soleHigh), ', lowest ', v(number(low, locale), soleLow), ').'])
          : sentence(['Açık işler kişiler arasında görece dengeli dağılmış (en yüksek ', v(number(top[0].openTasks, locale), soleHigh), ', en düşük ', v(number(low, locale), soleLow), ').']), 'success');
      }
      const late = rows.filter((row) => Number.isSafeInteger(row.overdue) && row.overdue >= 0);
      const lateSum = late.length === rows.length ? late.reduce((total, row) => total + row.overdue, 0) : 0;
      const worst = [...late].sort((left, right) => right.overdue - left.overdue);
      if (lateSum >= 2 && worst[0].overdue > (worst[1]?.overdue ?? 0) && worst[0].overdue * 2 >= lateSum) {
        const lateShare = sharePercent(worst[0].overdue, lateSum);
        const shown = en ? v(percent(lateShare, locale)) : v(`${percent(lateShare, locale)}${turkishPossessiveSuffix(lateShare)}`);
        add(rows[0].evidenceId, 'overdueConcentration', en
          ? sentence([shown, ' of the overdue task assignments are on ', v(worst[0].name, factEntityBind(worst[0].facts.name)), '.'])
          : sentence(['Gecikmiş iş atamalarının ', shown, ' ', v(worst[0].name, factEntityBind(worst[0].facts.name)), ' üzerinde.']), 'warning',
        // Aynı kişinin açık iş yoğunlaşmasından sonra: "…; iş yükü bu kişide yoğunlaşıyor, gecikmiş iş atamalarının %80'i de onda."
        { follow: { key: worst[0].identity, also: en ? [', and ', shown, ' of the overdue assignments are also on this person'] : [', gecikmiş iş atamalarının ', shown, ' de onda'] } });
      }
    }
    // Dikkat önceliği: gecikmiş görev sıralamasının başı en az bir haftalık gecikmeyse (gerekçe sunucunun kuralıdır).
    const delays = items.filter(({ fact }) => /^data\.tasks\.\d+\.overdueDays$/.test(fact.field) && fact.semantic?.filters?.deadline === 'overdue'
      && Number.isSafeInteger(fact.value) && fact.value >= 7);
    // Tek gecikmiş görevde "ilk ele alınabilecek iş" bilgi taşımaz: öneri en az iki gecikmiş satır arasından seçilir.
    const lateRows = items.filter(({ fact }) => /^data\.tasks\.\d+\.overdueDays$/.test(fact.field) && fact.semantic?.filters?.deadline === 'overdue').length;
    if (delays.length && lateRows >= 2) {
      const head = delays.reduce((best, item) => (item.fact.value > best.fact.value ? item : best));
      const ties = delays.filter((item) => item.fact.value === head.fact.value).length;
      const title = items.find(({ fact, evidenceId }) => evidenceId === head.evidenceId && fact.field === head.fact.field.replace(/overdueDays$/, 'title'))?.fact.value;
      // ICE-2: önerilen görevin adı aynı satırın tekil görev kartına bağlanır (satırın kanıttaki görev kimliği).
      const identity = head.fact.semantic?.row?.identity;
      const taskBind = head.fact.semantic?.provenance?.tool === 'rota_task_search' && typeof identity === 'string' && identity ? { type: 'task', evidenceId: head.evidenceId, taskId: identity } : null;
      if (ties === 1 && typeof title === 'string') {
        // Öneri gerekçesiyle söylenir (en uzun gecikme); görev bu paragrafta en uzun gecikmeli olarak adlandırıldıysa kısa biçim.
        add(head.evidenceId, 'attention', en
          ? sentence(['A sensible first focus is ', v(title, taskBind), ': it has been overdue for ', v(number(head.fact.value, locale)), ' days, the longest delay.'])
          : sentence(['İlk ele alınabilecek iş ', v(title, taskBind), ' görünüyor: ', v(number(head.fact.value, locale)), ' gündür gecikmiş ve en uzun gecikme onda.']), 'warning',
        { refers: { title, days: head.fact.value, short: en ? ['as the longest-overdue task, ', v(title, taskBind), ' is a sensible first focus'] : ['en uzun süredir beklediği için ilk ele alınabilecek iş ', v(title, taskBind), ' görünüyor'] },
          afterCount: en ? ['; a sensible first focus is ', v(title, taskBind), ', overdue for ', v(number(head.fact.value, locale)), ' days, the longest delay']
            : ['; ilk ele alınabilecek iş ', v(title, taskBind), ' görünüyor: ', v(number(head.fact.value, locale)), ' gündür gecikmiş ve en uzun gecikme onda'] });
      }
    }
  }
  return out;
}

/**
 * Tamlığı kanıtlanmamış nüfusun SUNUCU ÇEKİNCESİ (zorunlu önerme): iş yükü kanıtı bütün atamaları temsil ettiğini
 * kanıtlamadıysa (`data.populationComplete` false: ekip kadrosu bilinmiyor, kişi sayfası kesik, çözümlenemeyen ya da
 * temsil edilemeyen atama) denge, yoğunlaşma ya da "en yoğun kişi" sonucu çıkarılamaz. Çekince nedeni ve sayısı
 * söylenmez (gizli atamanın varlığı ya da sayısı açıklanmaz); yalnızca ne söylenemeyeceği söylenir. Termin kategorileri de
 * birikimli dönem karşılaştırması değildir; bu ölçü sınırı yanıt genelinde bir kez açıklanır.
 */
export function caveatPropositions(parts, locale = 'tr') {
  const en = locale === 'en';
  const out = [];
  const seen = new Set();
  for (const part of parts) {
    for (const item of part.presentation?.facts || []) {
      const fact = item.fact;
      if (fact?.semantic?.provenance?.tool === 'rota_task_analytics' && fact.semantic.groupBy === 'deadline') {
        const key = 'horizon';
        if (!seen.has(key)) {
          seen.add(key);
          out.push({ part: part.index + 1, proposition: { kind: 'completeness', tone: 'info', evidenceId: item.evidenceId, ...sentence(en
            ? ['this distribution shows mutually exclusive deadline-related categories; it does not compare cumulative delivery counts across periods of different lengths. A future deadline alone does not establish that work is on track.']
            : ['bu dağılım, terminle ilişkili ve birbirini dışlayan kategorileri gösterir; farklı uzunluktaki dönemlerin birikimli teslimat sayıları burada karşılaştırılmıyor. Terminin geçmemiş olması tek başına işin planlandığı gibi ilerlediğini göstermez.']) } });
        }
        continue;
      }
      if (fact?.semantic?.provenance?.tool === 'rota_task_analytics' && ['department', 'unit'].includes(fact.semantic.groupBy)) {
        // Aşama G: örgütsel kırılımda bir görev farklı birimlerdeki sorumlularında ayrı sayılabilir; birim sayıları toplanmaz. Kural
        // HER örgütsel tabloda zorunlu çekincedir: bölümler arası bulgu (örgütsel yayılım) düz istekte, kısa yanıtta ya da başka
        // tamlık ölçütüyle kurulmayabilir; çekince ona bağlı değildir (bulgu kuralı yinelemez, yalnızca kanıtlanmış örtüşmeyi söyler).
        const key = `org:${item.evidenceId}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const unit = fact.semantic.groupBy === 'unit';
        out.push({ part: part.index + 1, proposition: { kind: 'completeness', tone: 'info', evidenceId: item.evidenceId, ...sentence(en
          ? [`a task with assignees in different ${unit ? 'units' : 'departments'} is counted in each of them, so the ${unit ? 'units' : 'departments'}' counts are not added together.`]
          : [`sorumluları farklı ${unit ? 'birimlerde' : 'bölümlerde'} olan bir görev her ${unit ? 'birimde' : 'bölümde'} ayrı sayılabildiğinden ${unit ? 'birim' : 'bölüm'} sayıları toplanmaz.`]) } });
        continue;
      }
      const assignments = assignmentGroups(fact);
      if (!assignments && (fact?.field !== 'data.populationComplete' || fact.value !== false)) continue;
      if (seen.has(item.evidenceId)) continue;
      seen.add(item.evidenceId);
      out.push({ part: part.index + 1, proposition: { kind: 'completeness', tone: 'info', evidenceId: item.evidenceId, ...sentence(assignments ? (en
        ? ['this breakdown shows only the people you can see who have tasks assigned: members with no matching tasks are not listed. So team balance or a complete workload ranking cannot be established.']
        : ['bu kırılım yalnızca görebildiğiniz ve iş atanmış kişileri gösteriyor: eşleşen işi olmayan üyeler listede yer almaz. Bu yüzden ekip dengesi ya da eksiksiz bir iş yükü sıralaması kesin olarak söylenemez.']) : en
        ? ['this workload view covers only the open work you can see that is attributed to people, so whether the load is balanced or who carries the most cannot be stated with certainty.']
        : ['bu iş yükü görünümü yalnızca görebildiğiniz ve kişilere bağlanabilen açık işleri kapsıyor; bu nedenle iş yükünün dengeli olup olmadığı ya da en çok yükün kimde olduğu kesin olarak söylenemez.']) } });
    }
  }
  return out;
}

/* ── Akıcı paragraf ─────────────────────────────────────────────────── */

/** Cümle parçalarının yan cümle biçimi (son nokta düşer); parça yoksa ya da cümle noktayla bitmiyorsa `null`. */
function clauseOf(parts) {
  if (!Array.isArray(parts) || !parts.length) return null;
  const last = parts.at(-1);
  if (typeof last !== 'string' || !last.endsWith('.')) return null;
  const trimmed = last.slice(0, -1);
  return trimmed ? [...parts.slice(0, -1), trimmed] : parts.slice(0, -1);
}

/** Yan cümle dizisi: "A", "A ve B", "A, B ve C". */
function series(clauses, locale) {
  if (clauses.length === 1) return [...clauses[0]];
  return [...clauses.slice(0, -1).flatMap((clause, index) => [...(index ? [', '] : []), ...clause]), locale === 'en' ? ' and ' : ' ve ', ...clauses.at(-1)];
}

const PAIR_ROLES = new Set(['maximum', 'minimum', 'span']);
const FOLLOW_HOSTS = new Set(['pressure', 'positive', 'concentration']);

/**
 * Bir paragrafın önermelerini birbirine bağlı düzyazıya çevirir. Model yalnızca kimlik ve sırayı seçmiştir; bağlaçlar,
 * zamirler ve birleştirme sunucunun sabit kurallarıdır ve YALNIZCA aynı kanıtın (aynı nüfusun) önermeleri arasında
 * çalışır. Hiçbir kural yeni olgu ya da ilişki eklemez: birleşen yan cümleler, tek başına söylenen önermelerin
 * aynısıdır (ör. "bunların" yalnızca kümeyi aynı sayıyla tanıtan cümleden sonra; karşıtlık yalnızca sunucunun olumlu
 * tonundan sonra gelen dikkat tonunda). Kural tutmazsa önerme kendi cümlesiyle kalır.
 *
 * Kurallar: aynı sütunun iki ucu tek cümle ("…, en kısa süredir geciken ise …"); ortalama gecikme sayım cümlesine
 * ("… var ve ortalama gecikme …"); aynı satır kümesinin payları tek cümle ("Bunların 2'si …, 2'si de …"); toplamdan
 * sonra dağılım ("… var ve bunların büyük bölümü …"); gecikme payından sonra yakın termin ("…; önümüzdeki yedi gün
 * içinde de …"); bir kişinin açık iş yoğunlaşmasından sonra gecikme yoğunlaşması; adı geçen en uzun gecikmeli görev
 * için öneri kısa biçimde. Öneri (dikkat) cümlesi aynı kanıtın en uzun gecikmeli görevini, gün sayısını ve en uzun
 * olduğunu zaten söylediyse aynı değeri taşıyan uç cümlesi yinelenmez (ad ve gün sunucu değeriyle birebir eşleşir).
 * Göndergeli biçim ("bunların …") yalnızca göndergesi hemen önceki aynı kanıtın cümlesiyse kullanılır: araya başka
 * kanıtın cümlesi ya da sunucu notu girerse önerme tam biçimiyle söylenir.
 * @param {({ proposition: object } | { text: string })[]} entries Paragrafın sırası (yönlendirme ve not cümleleri `text`).
 * @param {string} locale
 * @param {{ named: Map, attended: Map } | null} memory Aynı yanıtın paragrafları arasında paylaşılan adlandırma durumu:
 *   önceki paragrafta söylenen olgu sonrakinde yinelenmez. Yalnızca bir yanıt boyunca yaşar.
 * @param {object[] | null} emitted Görünür olguya katkıda bulunan önermeler; birleşenler dahil, bastırılanlar hariç.
 */
export function fluentParagraph(entries, locale = 'tr', memory = null, emitted = null, mark = null) {
  const units = [];
  // Adı ve gün sayısı söylenen en uzun gecikmeli görev (uç cümlesi) ve tam öneri cümlesi: anahtar kanıt + görev adıdır.
  const named = memory?.named ?? new Map();
  const attended = memory?.attended ?? new Map();
  const taskKey = (subject, title) => `${subject}\u0000${title}`;
  const latest = () => { const last = units.at(-1); return last && last.text == null ? last : null; };
  const start = (proposition, parts = null) => {
    units.push({ subject: proposition.evidenceId, kinds: [proposition.kind], last: proposition, proposition, parts: parts ? [...parts] : clauseOf(proposition.parts), merged: Boolean(parts) });
  };
  const extend = (unit, proposition, parts) => {
    unit.parts = [...unit.parts, ...parts];
    unit.kinds.push(proposition.kind);
    unit.last = proposition;
    unit.merged = true;
  };
  for (const entry of entries) {
    if (entry.text != null) { units.push({ text: entry.text }); continue; }
    const proposition = entry.proposition;
    const fluent = proposition.fluent || {};
    const subject = proposition.evidenceId;
    if (fluent.names && attended.has(taskKey(subject, fluent.names)) && attended.get(taskKey(subject, fluent.names)) === fluent.days) {
      // Yinelenen en uzun gecikme, minimumla eşleştirilmeden önce elenir; minimumun kendi bilgisi korunur.
      continue;
    }
    const prev = latest();
    const samePopulation = prev?.subject === subject && (prev.last.table == null || proposition.table == null || prev.last.table === proposition.table);
    // Birleştirilebilir önceki cümle: aynı kanıt, yan cümle biçimi var, pay dizisi değil.
    const open = prev && prev.subject === subject && prev.parts && !prev.shares ? prev : null;
    const pairKey = proposition.table != null && Number.isInteger(proposition.column) ? `${proposition.table}:${proposition.column}` : null;
    // Uç çifti, uç tek başına söylendiyse ya da sayım cümlesine yan cümle olarak bağlandıysa (sayım + en uzun gecikme) tamamlanır.
    const extremeAfterCount = open?.kinds.length === 2 && open.kinds[0] === 'count' && open.last.fluent?.afterCount;
    const prevPair = (open?.kinds.length === 1 || extremeAfterCount) && open.last.fluent?.pair && open.last.table != null ? `${open.last.table}:${open.last.column}` : null;
    // Ortalama gecikme, sayımın ve ona bağlanan en uzun gecikmenin ardından da aynı cümleye eklenir ("…; en uzun süredir geciken
    // görev **X** (**23 gün**) ve ortalama gecikme **11,3 gün**").
    const countHost = samePopulation && open?.proposition.kind === 'count'
      && (open.last.kind === 'count' || open.last.fluent?.stat || (open.kinds.length <= 3 && ['maximum', 'minimum'].includes(open.last.kind) && open.kinds[1] === 'maximum'
        && open.kinds.slice(1).every((kind) => ['maximum', 'minimum'].includes(kind)))) ? open : null;
    // Göndergeyi hemen önce çizilen sayım tanıtır; yalnızca aynı nüfusun istatistiğiyle birleşmesi bu bağı korur.
    // Döküm, başka bir yan cümle ya da not eski sayımı sürdüremez.
    const antecedent = samePopulation && ['count', 'total'].includes(prev.last.kind) ? prev.last.fluent?.count : countHost?.proposition.fluent?.count;
    if (fluent.pair && PAIR_ROLES.has(fluent.pair.role) && pairKey && prevPair === pairKey && open.last.fluent.pair.role !== fluent.pair.role) {
      extend(open, proposition, [', ', ...fluent.pair.tail]);
    } else if (fluent.stat && countHost) {
      extend(countHost, proposition, fluent.stat);
    } else if (fluent.afterCount && samePopulation && open && open.kinds.length === 1 && open.last.kind === 'count') {
      // Aşama G: kısa sayım cümlesi tek başına kalmaz; aynı nüfusun öne çıkan işi ya da en uzun gecikmesi onun yan cümlesidir.
      extend(open, proposition, fluent.afterCount);
      if (fluent.refers) attended.set(taskKey(subject, fluent.refers.title), fluent.refers.days);
    } else if (fluent.afterLead && samePopulation && open && open.kinds.length === 2 && open.kinds[0] === 'count' && open.last.kind === 'attention') {
      extend(open, proposition, fluent.afterLead);
    } else if (fluent.afterCoverage && samePopulation && open && open.kinds.length === 1 && open.last.kind === 'coverage') {
      extend(open, proposition, fluent.afterCoverage);
    } else if (fluent.share && prev?.shares && samePopulation && prev.shares.base === fluent.share.base && prev.shares.clauses.length < 3) {
      prev.shares.clauses.push(fluent.share.also);
      prev.kinds.push(proposition.kind);
      prev.last = proposition;
    } else if (fluent.share) {
      units.push({ subject, kinds: [proposition.kind], last: proposition, proposition, merged: true,
        shares: { base: fluent.share.base, clauses: [antecedent === fluent.share.base ? fluent.share.intro : fluent.share.full] } });
    } else if (fluent.anaphor && antecedent === fluent.anaphor.count) {
      if (open && open.kinds.length === 1 && ['count', 'total'].includes(open.last.kind)) extend(open, proposition, fluent.anaphor.join);
      else start(proposition, fluent.anaphor.lead);
    } else if (fluent.follow && open && open.kinds.length === 1 && FOLLOW_HOSTS.has(open.last.kind) && open.last.fluent?.host === fluent.follow.key) {
      const form = open.last.tone === 'success' ? (proposition.tone === 'warning' ? fluent.follow.contrast : fluent.follow.plain) : fluent.follow.also;
      if (form) extend(open, proposition, form);
      else start(proposition);
    } else if (fluent.refers && named.has(taskKey(subject, fluent.refers.title)) && named.get(taskKey(subject, fluent.refers.title)) === fluent.refers.days) {
      start(proposition, fluent.refers.short);
    } else {
      if (fluent.refers) attended.set(taskKey(subject, fluent.refers.title), fluent.refers.days);
      start(proposition);
    }
    emitted?.push(proposition);
    if (fluent.pair && fluent.names) named.set(taskKey(subject, fluent.names), fluent.days);
  }
  // `mark` (yalnızca yanıt düzeni): bağlı kalın değerlere konum işareti; işaretsiz biçim önerme metniyle birebir aynıdır.
  const marked = (proposition) => {
    if (!mark) return proposition.markdown;
    if (proposition.renderMarked && proposition.renderMarked(() => '') === proposition.markdown) return proposition.renderMarked(mark);
    if (!proposition.parts?.some((part) => part?.bind)) return proposition.markdown;
    // İşaretleyici çağrılmadan önce işaretsiz parçaların önerme metniyle eşleştiği doğrulanır; hayalet bağ ayrılmaz.
    if (sentence(proposition.parts).markdown !== proposition.markdown) return proposition.markdown;
    return sentence(proposition.parts, mark).markdown;
  };
  return units.map((unit) => {
    if (unit.text != null) return unit.text;
    if (unit.shares) return sentence([...series(unit.shares.clauses, locale), '.'], mark).markdown;
    return unit.merged && unit.parts ? sentence([...unit.parts, '.'], mark).markdown : marked(unit.proposition);
  }).join(' ');
}

/**
 * Aşama F bulgu motorunun (`analyticalFindings.js`) kullandığı ortak biçim yardımcıları: cümle kurulumu, vurgulu/vurgusuz veri,
 * sayı, gün ve yüzde biçimi ile Türkçe iyelik eki. Yeni bir biçim kuralı eklenmez; önermelerle aynı yazım kullanılır.
 */
export { taskCollectionBind as taskCountBind };
export { sentence as factSentence, v as strongFact, t as plainFact, number as formatCount, day as formatFactDay, percent as formatPercent, ofCount as possessiveCount, locativeOf as locativeCountSuffix };

/** Görev listesinin kesin sayım cümlesi; doğrulanmış anlatım ve düzen aynı nüfusu adlandırır. */
export function taskCountLead(group, locale = 'tr', { empty = false, mark = null } = {}) {
  const total = group.tool === 'rota_task_search' ? group.envelope.find((fact) => fact.field === 'totalCount') : null;
  if (total) {
    const proposition = countProposition(group, total, locale, null);
    // `mark` (yalnızca yanıt düzeni, ICE): sayının konum işaretli biçimi; işaretsiz biçim önerme metniyle aynıdır.
    return proposition ? (mark && proposition.parts ? sentence(proposition.parts, mark).markdown : proposition.markdown) : null;
  }
  // Aşama G: boş ve TAM görev listesi sıfır sayımın kanıtıdır; "Gösterilecek görev yok (ölçüt: …)" yerine nüfusu söyleyen doğal
  // cümle ("Bugün terminli açık göreviniz yok."). Süzgeçler doğal söylenemiyorsa ölçütlü cümle kalır.
  const complete = empty && group.tool === 'rota_task_search' ? group.envelope.find((fact) => fact.field === 'complete' && fact.value === true) : null;
  return complete ? taskCountSentence(complete.semantic?.filters, 0, locale, { semantic: complete.semantic })?.markdown ?? null : null;
}
