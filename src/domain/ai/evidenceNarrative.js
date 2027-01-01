import { ASSIGNEE_NAMES, ROW_NOUNS, SERIES_HEADS, SOURCE_NAMES } from './answerLabels.js';
import { canonicalGroupLabel, escapedFactText, factLabel, factPresentation } from './evidenceFacts.js';
import { semanticCarrierKey } from './claimableEvidence.js';
import { factRow } from './requestContract.js';
import { factEntityBind } from './evidenceBindings.js';
import { shownPartSentence } from './shownPart.js';

/**
 * Doğrulanmış olguların SUNUCUYA AİT anlatımı.
 *
 * Model yalnızca kanıttaki olguları seçer; cümleyi, sayıyı, adı ve atfı sunucu
 * yazar. Özet olgular düzyazı paragrafa, satır olguları listeye ya da (tablo
 * istendiğinde veya çok sütunlu karşılaştırmada) tabloya dönüşür. Anlatım
 * yalnızca seçilen olguları içerir; olgular arasında ilişki, neden ya da yorum
 * üretmez. Veri metni Markdown'a kaçışla girer.
 */

const ENVELOPE_FIELDS = new Set(['returnedCount', 'totalCount', 'complete', 'truncated']);

const TOTAL_KEYS = Object.freeze(['open', 'done', 'inProgress', 'todo', 'overdue', 'dueToday', 'dueNext7Days', 'openWithoutTargetFinish', 'doneWithoutActualFinish', 'milestonesOpen']);
const TOTAL_PREDICATES = Object.freeze({
  open: ['açık', 'are open'], done: ['tamamlanmış', 'are completed'], inProgress: ['devam ediyor', 'are in progress'],
  todo: ['yapılacak durumunda', 'are to do'], overdue: ['gecikmiş', 'are overdue'], dueToday: ['bugün terminli', 'are due today'],
  dueNext7Days: ['yedi gün içinde terminli', 'are due within seven days'], openWithoutTargetFinish: ['terminsiz ve açık', 'are open without a deadline'],
  doneWithoutActualFinish: ['gerçekleşen bitişi girilmeden tamamlanmış', 'were completed without an actual finish'],
  milestonesOpen: ['açık kilometre taşı', 'are open milestones']
});
const TOTAL_ADJECTIVES = Object.freeze({
  open: ['açık', 'open'], done: ['tamamlanmış', 'completed'], inProgress: ['devam eden', 'in-progress'], todo: ['yapılacak', 'to-do'],
  overdue: ['gecikmiş', 'overdue'], dueToday: ['bugün terminli', 'due-today'], dueNext7Days: ['yedi gün içinde terminli', 'due-within-seven-days'],
  openWithoutTargetFinish: ['terminsiz açık', 'undated open'], doneWithoutActualFinish: ['gerçekleşen bitişi eksik tamamlanmış', 'completed-without-actual-finish'],
  milestonesOpen: ['açık kilometre taşı', 'open-milestone']
});
const TOTAL_HEADS = new Set(['visibleTasks', 'totals', 'tasks']);
const PROJECT_COUNTS = Object.freeze({ wbsNodeCount: ['WBS düğümü', 'WBS nodes', 'WBS node'], dependencyCount: ['bağımlılık', 'dependencies', 'dependency'], tagCount: ['etiket', 'tags', 'tag'], baselineCount: ['baz plan', 'baselines', 'baseline'] });
const POSSESSIVE = Object.freeze({
  status: ['durumu', 'status'], statusLabel: ['durumu', 'status'], priority: ['önceliği', 'priority'], priorityLabel: ['önceliği', 'priority'],
  targetFinish: ['termini', 'deadline'], plannedStart: ['planlanan başlangıcı', 'planned start'], plannedFinish: ['planlanan bitişi', 'planned finish'],
  actualStart: ['gerçekleşen başlangıcı', 'actual start'], actualFinish: ['gerçekleşen bitişi', 'actual finish'], calendarDate: ['takvim tarihi', 'calendar date'],
  progressPercent: ['ilerlemesi', 'progress'], keyword: ['etiketi', 'label'], plannedDurationDays: ['planlanan süresi', 'planned duration'],
  remainingDurationDays: ['kalan süresi', 'remaining duration'], createdAt: ['oluşturulma zamanı', 'creation time'], updatedAt: ['son güncellenme zamanı', 'last update'],
  lead: ['lideri', 'lead'], sourceType: ['kaynağı', 'source'], source: ['kaynağı', 'source'], type: ['türü', 'type'], calendar: ['takvimi', 'calendar'],
  dataDate: ['veri tarihi', 'data date'], jobTitle: ['unvanı', 'job title']
});
const NOUNS = Object.freeze({
  rota_task_search: ['görev', 'tasks'], rota_task_analytics: ['görev', 'tasks'], rota_project_search: ['proje', 'projects'],
  rota_portfolio_summary: ['proje', 'projects'], rota_person_search: ['kişi', 'people'], rota_workload_summary: ['kişi', 'people'],
  rota_activity_search: ['hareket', 'events'], rota_schedule_requests: ['talep', 'requests'], rota_assignment_requests: ['kayıt', 'records'],
  rota_outlook_status: ['abonelik', 'subscriptions'], rota_wbs_inspect: ['düğüm', 'nodes'],
  rota_work_forecast: ['görev', 'tasks']
});
const TASK_ROWS = new Set(['tasks', 'mostSlipped', 'mostConnected', 'predecessors', 'successors', 'candidates', 'atRisk']);
/** Satırın göreve göre rolü (bağımlılığın yönü): tek satırda önek, listede başlık. */
const ROW_ROLES = Object.freeze({ predecessors: [['Öncül', 'Predecessor'], ['Öncüller', 'Predecessors']], successors: [['Ardıl', 'Successor'], ['Ardıllar', 'Successors']] });

const ONES = ['', 'bir', 'iki', 'üç', 'dört', 'beş', 'altı', 'yedi', 'sekiz', 'dokuz'];
const TENS = ['', 'on', 'yirmi', 'otuz', 'kırk', 'elli', 'altmış', 'yetmiş', 'seksen', 'doksan'];

/** Sayının okunuşunun son sözcüğü (Türkçe ek uyumu için). */
function lastNumberWord(value) {
  if (value === 0) return 'sıfır';
  if (value % 10) return ONES[value % 10];
  if (value % 100) return TENS[Math.floor(value / 10) % 10];
  if (value % 1000) return 'yüz';
  if (value % 1e6) return 'bin';
  return value % 1e9 ? 'milyon' : 'milyar';
}

/** Sayıya gelen üçüncü tekil iyelik eki: 431'i, 486'sı, 36'sı, 3'ü, 40'ı. */
export function turkishPossessiveSuffix(value) {
  if (!Number.isSafeInteger(value) || value < 0) return '';
  const word = lastNumberWord(value);
  const vowel = [...word].reverse().find((char) => 'aeıioöuü'.includes(char));
  const harmony = { a: 'ı', ı: 'ı', e: 'i', i: 'i', o: 'u', u: 'u', ö: 'ü', ü: 'ü' }[vowel] || 'i';
  return `'${'aeıioöuü'.includes(word.at(-1)) ? 's' : ''}${harmony}`;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?Z$/;

function formatDay(value, locale) {
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : 'tr-TR', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' }).format(date);
}

function formatInstant(value, locale) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : 'tr-TR', { timeZone: 'Europe/Istanbul', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(date);
}

const leafOf = (path) => String(path).split('.').filter((part) => !/^\d+$/.test(part)).at(-1);
const language = (locale) => (locale === 'en' ? 1 : 0);
const strong = (text) => `**${text}**`;
/**
 * ICE-2: olgunun vurgulu değeri; `mark` (yalnızca sunucunun düzen çiziminde) olgunun kanıt kartı bağı varsa konum işaretini
 * döndürür. İşaretleyici verilmediğinde çıktı bayt bayt eskisiyle aynıdır.
 */
const strongFact = (fact, locale, mark = null, role = 'value') => strong(`${mark ? mark(fact, role) || '' : ''}${narrativeValue(fact, locale)}`);
const citation = (ids) => [...new Set(ids)].map((id) => `【${id}】`).join('');
const capitalize = (text) => (text ? `${text[0].toLocaleUpperCase('tr-TR')}${text.slice(1)}` : text);
function cased(text, locale, upper = true) {
  if (!text) return text;
  const lang = locale === 'en' ? 'en-US' : 'tr-TR';
  return (upper ? text[0].toLocaleUpperCase(lang) : text[0].toLocaleLowerCase(lang)) + text.slice(1);
}
const isCount = (fact) => typeof fact.value === 'number';
const englishTasks = (fact) => (fact.value === 1 ? 'task' : 'tasks');

const dayFact = (value) => (typeof value === 'string' && DAY.test(value) ? { field: 'data.range.from', value, semantic: { valueType: 'date' } } : null);

/** Türkçede yüzde imi sayının önündedir; sınır değer (`>%99,99`) imini kendisi taşır. */
const percentText = (value, locale) => (locale === 'en' ? `${value}%` : value.includes('%') ? value : `%${value}`);

/** Olgunun Markdown'a güvenli gösterim değeri. Sunucunun biçimlediği sayı ve tarihler kaçış gerektirmez. */
export function narrativeValue(fact, locale = 'tr') {
  const raw = fact.value;
  if (fact.semantic?.group?.notStarted && typeof raw === 'number') return locale === 'en' ? 'Not started' : 'Başlamadı';
  if (fact.semantic?.valueType === 'date' && typeof raw === 'string' && DAY.test(raw) && fact.semantic?.displayValue == null) return formatDay(raw, locale);
  if (fact.semantic?.valueType === 'instant' && typeof raw === 'string' && INSTANT.test(raw)) return formatInstant(raw, locale);
  const { value } = factPresentation(fact, locale);
  if (fact.semantic?.descriptionClipped) return escapedFactText(value) + (locale === 'en' ? ' (shortened)' : ' (kısaltıldı)');
  if (typeof raw === 'number' && /Percent$/.test(leafOf(fact.field))) return percentText(value, locale);
  return typeof raw === 'number' || typeof raw === 'boolean' || raw === null ? value : escapedFactText(value);
}

function joinList(parts, locale) {
  if (parts.length <= 1) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} ${locale === 'en' ? 'and' : 've'} ${parts.at(-1)}`;
}

/** Aşama H: tarih dizisi ve teslim ufku tablolarının satır başlığı (kova türü); başka koleksiyonda `null`. */
function seriesHead(rows, locale) {
  const semantic = rows[0]?.entries[0]?.fact.semantic;
  const key = semantic?.series ? semantic.bucket : semantic?.groupBy;
  return SERIES_HEADS[key]?.[language(locale)] || null;
}

function labelOf(fact, locale) {
  const parts = fact.field.split('.');
  // Aşama H: dönem dizisinin sayı sütunu neyi saydığını söyler ("Kayıt sayısı" değil "Tamamlanan görev").
  if (parts.at(-1) === 'count' && parts.at(-3) === 'groups' && SERIES_HEADS[fact.semantic?.groupBy]) {
    const basis = fact.semantic.groupBy === 'due_horizon' ? ['Açık görev', 'Open tasks'] : fact.semantic.filters?.dateField === 'createdAt' ? ['Oluşturulan görev', 'Created tasks']
      // Gerçekleşen bitiş tarihi tek başına tamamlanmış nüfus değildir (yeniden açılan görev tarihini korur): ad yalnızca done süzgeciyle.
      : fact.semantic.filters?.dateField === 'actualFinish' && fact.semantic.filters.statuses?.length === 1 && fact.semantic.filters.statuses[0] === 'done' ? ['Tamamlanan görev', 'Completed tasks'] : null;
    if (basis) return basis[language(locale)];
  }
  if (parts.at(-3) === 'proposedChanges' && ['from', 'to'].includes(parts.at(-1))) {
    const prefix = parts.at(-1) === 'from' ? ['Önceki', 'Original'] : ['Önerilen', 'Proposed'];
    return `${prefix[language(locale)]} ${factLabel(parts.at(-2), locale).toLocaleLowerCase(locale === 'en' ? 'en-US' : 'tr-TR')}`;
  }
  // Gecikmenin değeri "Değer" değil gecikmedir (birimi değerle birlikte yazılır).
  if (parts.at(-2) === 'lag' && parts.at(-1) === 'value') return factLabel('lag', locale);
  const label = factLabel(fact.field, locale).split(' / ').at(-1);
  return fact.changeField ? `${factLabel(fact.changeField, locale)} / ${label}` : label;
}

/** Sayımın nüfusunu belirleyen ölçütler; özne olarak zaten yazılan seçici tekrar edilmez. */
function qualifierItems(entries, locale, { omit = [] } = {}) {
  const owner = entries.find(({ fact }) => fact.semantic?.filters);
  if (!owner) return [];
  let parts = factPresentation(owner.fact, locale).qualifierParts.filter((part) => !omit.includes(part.key));
  const valueText = (value, key) => ['dateFrom', 'dateTo'].includes(key) && DAY.test(value) ? formatDay(value, locale) : escapedFactText(value);
  // Aşama F: "Tarih alanı: Termin; İlk tarih: X; Son tarih: Y" üç ayrı etiket yerine tek doğal aralıktır ("Termin: X – Y").
  const field = parts.find((part) => part.key === 'dateField');
  const from = parts.find((part) => part.key === 'dateFrom' && DAY.test(part.value));
  const to = parts.find((part) => part.key === 'dateTo' && DAY.test(part.value));
  if (field && (from || to)) {
    const range = from && to ? (from.value === to.value ? formatDay(from.value, locale) : `${formatDay(from.value, locale)} – ${formatDay(to.value, locale)}`)
      : from ? (locale === 'en' ? `from ${formatDay(from.value, locale)}` : `${formatDay(from.value, locale)} ve sonrası`)
        : (locale === 'en' ? `until ${formatDay(to.value, locale)}` : `${formatDay(to.value, locale)} ve öncesi`);
    const merged = { key: 'dateRange', label: escapedFactText(field.value), value: range, preformatted: true };
    parts = [...parts.filter((part) => !['dateField', 'dateFrom', 'dateTo'].includes(part.key)), merged];
  }
  return parts.map((part) => `${part.label}: ${part.preformatted ? part.value : valueText(part.value, part.key)}`);
}

const criteriaText = (items, locale) => (items.length ? ` (${locale === 'en' ? 'criteria' : 'ölçüt'}: ${items.join('; ')})` : '');
const qualifierText = (entries, locale, options) => criteriaText(qualifierItems(entries, locale, options), locale);

/* ── Kayıt (özet) paragrafı ───────────────────────────────── */

function totalsSentences(entries, { scope, locale, qualifiers, singular = false, mark = null }) {
  const lang = language(locale);
  const byKey = new Map(entries.map((entry) => [entry.key, entry.fact]));
  const total = [byKey.get('total'), byKey.get('tasks')].find((fact) => fact && isCount(fact));
  const parts = TOTAL_KEYS.filter((key) => byKey.has(key) && isCount(byKey.get(key)));
  const rate = byKey.get('completionRatePercent');
  const hasRate = rate && isCount(rate);
  const rateText = () => strongFact(rate, locale, mark);
  const sentences = [];
  const has = locale === 'en' && (singular || /^(the |your (team|unit|department|directorate)$)/.test(scope)) ? 'has' : 'have';
  if (total) {
    // Aşama G: toplam ve dökümü tek cümledir ("Biriminizde toplam **51** görev bulunuyor; bunların **14**'ü tamamlanmış, …").
    // Toplam cümlesi yan cümleyle sürecekse noktası sonda konur; kısa cümle tek başına bırakılmaz.
    const head = total.value === 0
      ? (locale === 'en' ? `${capitalize(scope)} ${has} no tasks${qualifiers}` : `${capitalize(scope)} görev yok${qualifiers}`)
      : locale === 'en' ? `${capitalize(scope)} ${has} ${strongFact(total, locale, mark)} ${englishTasks(total)} in total${qualifiers}`
        : `${capitalize(scope)} toplam ${strongFact(total, locale, mark)} görev bulunuyor${qualifiers}`;
    sentences.push(`${head}.`);
    const extend = (clause) => { sentences[sentences.length - 1] = `${head}; ${clause}.`; };
    // Tek bölüm "tamamlanmış" ve sıfırsa "0'ı tamamlanmış; tamamlanma oranı %0" yerine doğal olumsuz cümle.
    if (total.value > 0 && parts.length === 1 && parts[0] === 'done' && byKey.get('done').value === 0 && (!rate || !isCount(rate) || rate.value === 0)) {
      extend(locale === 'en' ? 'none of them is completed yet' : 'bunların hiçbiri henüz tamamlanmamış');
    } else if (total.value > 0 && parts.length) {
      // Aşama F: sıfır bölümler "**0**'ı tamamlanmış" diye sayılmaz; tek olumsuz yan cümlede toplanır ("hiçbiri … değil").
      const counted = parts.filter((key) => byKey.get(key).value !== 0);
      const none = parts.filter((key) => byKey.get(key).value === 0);
      const clauses = counted.map((key) => (locale === 'en' ? `${strongFact(byKey.get(key), locale, mark)} ${TOTAL_PREDICATES[key][1]}`
        : `${strongFact(byKey.get(key), locale, mark)}${turkishPossessiveSuffix(byKey.get(key).value)} ${TOTAL_PREDICATES[key][0]}`));
      const negative = none.length ? (locale === 'en'
        ? `none ${none.map((key) => TOTAL_PREDICATES[key][1]).join(' or ')}`
        : `hiçbiri ${none.map((key) => TOTAL_PREDICATES[key][0]).join(' ya da ')} değil`) : '';
      // Hiçbiri tamamlanmamışsa "%0" oranı aynı olguyu yineler.
      // Oran, dökümün açıklayıcı ekidir: aynı cümlede ikinci noktalı virgül yerine parantez içinde.
      const rateClause = hasRate && !(none.includes('done') && rate.value === 0) ? (locale === 'en' ? ` (completion rate ${rateText()})` : ` (tamamlanma oranı ${rateText()})`) : '';
      const body = [clauses.length ? joinList(clauses, locale) : '', negative].filter(Boolean).join(', ');
      extend(`${locale === 'en' ? 'of these, ' : 'bunların '}${body}${rateClause}`);
    } else if (hasRate && total.value !== 0) extend(locale === 'en' ? `the completion rate is ${rateText()}` : `tamamlanma oranı ${rateText()}`);
    // Aşama G: görevi olmayan nüfusta tamamlanma oranı tanımsızdır ("%0" uydurulmaz); kişide görünür görevin olmaması boşta
    // olduğunu göstermez (Rota kapasite ya da Rota dışındaki işi tutmaz).
    const assignee = total.semantic?.filters?.assignee;
    // Çekince yalnızca kişinin BÜTÜN (ya da bütün açık) görevleri sayıldıysa yerindedir: gecikmiş, dönemli, projeli ya da başka
    // koşulla daraltılmış sıfır "boşta değil" anlamına gelecek bir boşluk değildir.
    const statuses = total.semantic?.filters?.statuses || [];
    const whole = factPresentation(total, locale).qualifierParts.every((part) => ['assignee', 'teamLevel', 'person', 'personSicil'].includes(part.key)
      || (part.key === 'statuses' && ['todo', 'in_progress'].every((status) => statuses.includes(status))));
    if (total.value === 0 && (assignee === 'me' || assignee === 'person') && whole) {
      extend(assignee === 'me'
        ? (locale === 'en' ? 'but this does not mean you are idle, because Rota records assigned tasks, not capacity or work done outside Rota'
          : 'ancak bu, boşta olduğunuz anlamına gelmez, çünkü Rota kapasiteyi ya da Rota dışındaki işleri değil, yalnızca atanmış görevleri tutar')
        : (locale === 'en' ? 'but this does not mean the person is idle, because Rota records assigned tasks, not capacity or work done outside Rota'
          : 'ancak bu, kişinin boşta olduğu anlamına gelmez, çünkü Rota kapasiteyi ya da Rota dışındaki işleri değil, yalnızca atanmış görevleri tutar'));
    }
  } else if (parts.length === 1 && byKey.get(parts[0]).value === 0) {
    // Tek ölçü sıfırsa "**0** … görev bulunuyor" yerine doğal olumsuz cümle (değer aynı olgudur).
    sentences.push(locale === 'en' ? `${capitalize(scope)} ${has} no ${TOTAL_ADJECTIVES[parts[0]][lang]} tasks${qualifiers}.`
      : `${capitalize(scope)} ${TOTAL_ADJECTIVES[parts[0]][lang]} görev yok${qualifiers}.`);
    if (hasRate && !(parts[0] === 'done' && rate.value === 0)) sentences.push(locale === 'en' ? `The completion rate is ${rateText()}.` : `Tamamlanma oranı ${rateText()}.`);
  } else if (parts.length) {
    // Aşama F: sıfır bölümler "**0** tamamlanmış" diye sayılmaz; ayrı olumsuz yan cümlede söylenir ("… görev yok").
    const counted = parts.filter((key) => byKey.get(key).value !== 0);
    const none = parts.filter((key) => byKey.get(key).value === 0);
    const phrases = counted.map((key) => `${strongFact(byKey.get(key), locale, mark)} ${TOTAL_ADJECTIVES[key][lang]}`);
    const negative = none.length ? (locale === 'en' ? `; there are no ${none.map((key) => TOTAL_ADJECTIVES[key][lang]).join(' or ')} tasks`
      : `; ${none.map((key) => TOTAL_ADJECTIVES[key][lang]).join(' ya da ')} görev yok`) : '';
    sentences.push(!counted.length
      ? (locale === 'en' ? `${capitalize(scope)} ${has} no ${none.map((key) => TOTAL_ADJECTIVES[key][lang]).join(' or ')} tasks${qualifiers}.`
        : `${capitalize(scope)} ${none.map((key) => TOTAL_ADJECTIVES[key][lang]).join(' ya da ')} görev yok${qualifiers}.`)
      : locale === 'en' ? `${capitalize(scope)} ${has} ${joinList(phrases, locale)} tasks${qualifiers}${negative}.`
        : `${capitalize(scope)} ${joinList(phrases, locale)} görev bulunuyor${qualifiers}${negative}.`);
    if (hasRate) sentences.push(locale === 'en' ? `The completion rate is ${rateText()}.` : `Tamamlanma oranı ${rateText()}.`);
  } else if (hasRate) {
    sentences.push(locale === 'en' ? `The completion rate for ${scope} is ${rateText()}${qualifiers}.` : `${capitalize(scope)} tamamlanma oranı ${rateText()}${qualifiers}.`);
  }
  // Bilinmeyen (null) sayılar sıfır gibi yazılmaz.
  for (const entry of entries.filter(({ fact }) => !isCount(fact))) sentences.push(`${capitalize(labelOf(entry.fact, locale))}: ${narrativeValue(entry.fact, locale)}.`);
  return sentences;
}

/**
 * Akış öngörüsü: bugünkü sayı, dönem sonundaki olası aralık ve haftalık akış tek anlatıdır; öngörü hiçbir zaman kesin sayı gibi
 * yazılmaz. Geçmiş yetersizse (`null`) yalnızca bugünkü sayı ve öngörünün neden verilmediği söylenir.
 */
function forecastSentences({ entries, used }, { scope, scopeName, locale, qualifiers, filters, info, project, mark = null }) {
  const en = locale === 'en';
  // Yalnız cümleye giren olgu kullanılmış sayılır; eşi seçilmeyen ölçü genel etiket ve değerle yazılır.
  const find = (rel) => entries.find((entry) => entry.rel === rel && !used.has(entry))?.fact;
  const spend = (...facts) => { for (const entry of entries) if (facts.includes(entry.fact)) used.add(entry); };
  const shown = (fact) => { spend(fact); return strongFact(fact, locale, mark); };
  const known = (...facts) => facts.every((fact) => fact && isCount(fact));
  const between = (low, high) => (en ? `between ${shown(low)} and ${shown(high)}` : `${shown(low)} ile ${shown(high)} arasında`);
  const managed = filters?.assignee === 'team';
  const has = managed || project || resolvedPerson(filters) ? 'has' : 'have';
  const sentences = [];
  const say = (head, clause) => { if (head || clause) sentences.push(`${cased([head, clause].filter(Boolean).join('; '), locale)}.`); };

  const [now, weeks, middle, low, high, readiness] = ['openNow', 'horizonWeeks', 'forecastOpen', 'forecastOpenLow', 'forecastOpenHigh', 'readiness'].map(find);
  const [incoming, done] = ['incomingPerWeek', 'completedPerWeek'].map(find);
  const [due, measured, lateLow, lateHigh] = ['dueNext14Days', 'measuredDeliveries', 'expectedLateLow', 'expectedLateHigh'].map(find);
  const grade = () => { spend(readiness); return strong(cased(narrativeValue(readiness, locale), locale, false)); };
  const forecast = known(low, high);
  const partial = !forecast && [middle, low, high].some((fact) => known(fact));
  // Hafta sayısı seçilmediyse dönem, kanıttaki bitiş günüyle söylenir.
  const ends = !known(weeks) && info?.end;
  const when = () => (known(weeks) ? (en ? `in ${shown(weeks)} ${weeks.value === 1 ? 'week' : 'weeks'}` : `${shown(weeks)} hafta sonra`)
    : ends ? (en ? `by the end of ${formatDay(info.end, locale)}` : `${formatDay(info.end, locale)} sonunda`) : (en ? 'at the end of the period' : 'dönem sonunda'));
  if (known(now)) spend(now);
  const today = !known(now) ? '' : now.value ? (en ? `${scope} ${has} ${shown(now)} open ${englishTasks(now)} today${qualifiers}` : `bugün ${scope} ${shown(now)} açık iş var${qualifiers}`)
    : (en ? `${scope} ${has} no open tasks other than milestones today${qualifiers}` : `bugün ${scope} kilometre taşları dışında açık iş yok${qualifiers}`);
  if (forecast) {
    const time = when();
    say(today, en ? `if past flow continues, there will probably be ${between(low, high)} open tasks ${time}${known(middle) ? `, with a middle estimate of ${shown(middle)}` : ''}`
      : `geçmişteki akış sürerse ${time} açık iş sayısı büyük olasılıkla ${between(low, high)} olur${known(middle) ? `, orta tahmin ${shown(middle)}` : ''}`);
  } else if (partial) {
    // Aralığın seçilen tek ucu yine olasılıktır; orta tahmin tek başına da kesin sayı gibi yazılmaz.
    const time = when();
    const edge = known(low) ? low : known(high) ? high : null;
    const bound = !edge ? '' : en ? `${edge === low ? 'at least' : 'at most'} ${shown(edge)} open ${englishTasks(edge)}` : `en ${edge === low ? 'az' : 'çok'} ${shown(edge)}`;
    const estimate = !known(middle) ? '' : en ? `middle estimate ${edge ? 'of' : 'is'} ${shown(middle)}` : `orta tahmin ${shown(middle)}`;
    say(today, !edge ? (en ? `if past flow continues, the ${estimate} open ${englishTasks(middle)} ${time}` : `geçmişteki akış sürerse ${time} açık iş için ${estimate}`)
      : en ? `if past flow continues, there will probably be ${bound} ${time}${estimate ? `, with a ${estimate}` : ''}`
        : `geçmişteki akış sürerse ${time} açık iş sayısı büyük olasılıkla ${bound} olur${estimate ? `, ${estimate}` : ''}`);
  } else if (low || high || middle) {
    say(today, readiness ? (en ? `the history for a forecast is ${grade()}` : `öngörü için geçmiş ${grade()}`) : (en ? 'there is not enough history for a forecast' : 'öngörü için yeterli geçmiş yok'));
    // Geçmişin yetmediği söylendi; yalnız ona bağlı boş ölçüler ayrıca yazılmaz.
    spend(low, high, middle, weeks, ...[incoming, done].filter((fact) => !known(fact)));
  } else say(today, '');

  // Karar Destek'teki "Ekibim" yöneticinin kendi işlerini de sayar, görev sayımları ise kilometre taşlarını; sayıların farkı burada söylenir.
  if (managed) sentences.push(en ? 'Tasks assigned only to you are not counted.' : 'Yalnızca size ait işler bu sayılara girmez.');
  if ([now, due].some((fact) => known(fact) && fact.value > 0) || forecast) sentences.push(en ? 'Milestones are not counted.' : 'Kilometre taşları bu sayılara girmez.');

  if (known(incoming, done)) {
    sentences.push(en ? `Over the recorded weeks (up to the last 12), an average of ${shown(incoming)} tasks arrived and ${shown(done)} were completed per week.`
      : `Kayıtlı son haftalarda (en çok 12) ortalama haftada ${shown(incoming)} iş geldi, ${shown(done)} iş bitti.`);
  }
  if (forecast && readiness) {
    const confidence = grade();
    if (readiness.value !== 'ready') sentences.push(en ? `Confidence in this forecast is ${confidence}.` : `Bu öngörünün güveni ${confidence}.`);
  }

  if (known(due) && due.value === 0) {
    sentences.push(en ? 'Apart from milestones, nothing is due in the next 14 days.' : 'Önümüzdeki 14 günde kilometre taşları dışında terminli iş yok.');
    spend(due, measured, lateLow, lateHigh);
  } else if (known(due)) {
    const soon = en ? `${shown(due)} open ${englishTasks(due)} ${due.value === 1 ? 'is' : 'are'} due in the next 14 days` : `önümüzdeki 14 günde ${shown(due)} terminli iş var`;
    const partly = known(measured) && measured.value !== due.value;
    if (known(lateLow, lateHigh)) {
      const range = lateLow.value === lateHigh.value ? shown(lateHigh) : between(lateLow, lateHigh);
      // Ölçülen iş sayısı seçilmediyse aralık bütün teslimlere genellenmez.
      const base = partly ? shown(measured) : '';
      say(soon, lateHigh.value === 0 ? (en ? `a delay is unlikely${measured && !partly ? '' : ` among the ${base ? `${base} ` : ''}measured deliveries`}` : `${measured && !partly ? '' : base ? `ölçülebilen ${base} işte ` : 'ölçülebilen işlerde '}gecikme beklenmiyor`)
        : en ? `${range} of ${measured && !partly ? 'these' : `${base ? `the ${base}` : 'those'} with comparable past work`} will probably be late`
          : `${measured && !partly ? 'bunlardan' : `karşılaştırılabilir geçmişi olan${base ? ` ${base} işten` : 'lardan'}`} geciken sayısı büyük olasılıkla ${range} olur`);
      if (partly && measured.value > 0) sentences.push(en ? 'The remaining deliveries have no delay estimate.' : 'Kalan teslimler için gecikme tahmini yok.');
      spend(measured, lateLow, lateHigh);
    } else {
      const none = known(measured) && measured.value === 0;
      say(soon, none ? (en ? 'there is no comparable past work to estimate delays' : 'gecikme olasılığı için karşılaştırılacak geçmiş iş yok') : '');
      if (none) spend(measured, lateLow, lateHigh);
    }
  }
  const lates = ['expectedLateLow', 'expectedLateHigh'].map(find).filter((fact) => known(fact));
  if (lates.length) {
    // Teslim cümlesine girmeyen gecikme sayısının hangi teslimleri kapsadığı ayrıca söylenir.
    const head = en ? 'among measured deliveries due in the next 14 days' : 'önümüzdeki 14 günün ölçülebilen teslimlerinde';
    const edge = lates.length < 2 ? lates[0] : null;
    say('', edge === lateLow && edge.value === 0 ? (en ? `${head}, there may be no delays` : `${head} hiç gecikme olmayabilir`)
      : edge && edge.value ? (en ? `${head}, ${edge === lateLow ? 'at least' : 'at most'} ${shown(edge)} will probably be late` : `${head} geciken sayısı büyük olasılıkla en ${edge === lateLow ? 'az' : 'çok'} ${shown(edge)} olur`)
      : (edge ?? lateHigh).value === 0 ? (en ? `${head}, a delay is unlikely` : `${head} gecikme beklenmiyor`)
        : en ? `${head}, ${lateLow.value === lateHigh.value ? shown(lateHigh) : between(lateLow, lateHigh)} will probably be late`
          : `${head} geciken sayısı büyük olasılıkla ${lateLow.value === lateHigh.value ? shown(lateHigh) : between(lateLow, lateHigh)} olur`);
    spend(...lates);
  }
  // Teslim cümlesine girmeyen ölçülebilen teslim sayısı da kendi 14 günüyle söylenir; öngörünün ufku başkadır.
  const counted = find('measuredDeliveries');
  if (known(counted)) {
    say('', counted.value === 0 ? (en ? 'none of the open tasks due in the next 14 days has a delay estimate' : 'önümüzdeki 14 günde terminli işlerin hiçbiri için gecikme tahmini yok')
      : en ? `${shown(counted)} open ${englishTasks(counted)} due in the next 14 days ${counted.value === 1 ? 'has' : 'have'} a delay estimate`
        : `önümüzdeki 14 günde terminli işlerden ${shown(counted)} tanesi için gecikme tahmini var`);
    spend(counted);
  }
  const alone = entries.some((entry) => !used.has(entry) && !entry.rel.includes('.'));
  if (!today && (sentences.length || alone)) sentences.unshift(`${en ? 'Scope' : 'Kapsam'}: ${scopeName}${qualifiers}.`);
  if (info?.partial) sentences.push(en ? 'Access is partial. Only visible tasks are counted.' : 'Erişim kısmi. Yalnız görünen işler sayıldı.');
  if (info?.missingDeadlines && due) sentences.push(en ? 'Open tasks without deadlines are excluded from delivery risk.' : 'Termini olmayan açık işler teslim riski hesabına katılmadı.');
  if (known(weeks) && info?.end && filters?.dateTo && info.end !== filters.dateTo && (forecast || partial)) {
    const end = formatDay(info.end, locale);
    sentences.push(en ? `The forecast runs to the end of the week on ${end}.` : `Öngörü, haftanın son günü olan ${end} tarihine uzanır.`);
  }
  return sentences;
}

/** Örgütsel (bölüm/birim) grup satırının gruplaması; değilse `null`. */
function organizationGroup(record) {
  const groupBy = groupDimension(record);
  return ['department', 'unit'].includes(groupBy) ? groupBy : null;
}

/** Dönem kovası (ay/hafta) grup satırının gruplaması; değilse `null`. */
function temporalGroup(record) {
  const groupBy = groupDimension(record);
  return ['target_month', 'date_week', 'date_month'].includes(groupBy) ? groupBy : null;
}

function groupDimension(record) {
  return record.kind === 'group' ? record.entries.find(({ fact }) => fact.semantic?.groupBy)?.fact.semantic.groupBy : null;
}

function projectSubject(record) {
  if (record.tool === 'rota_portfolio_summary') return record.kind === 'project';
  if (record.kind === 'group') return groupDimension(record) === 'project';
  return record.kind === 'project' || record.entries.some(({ fact }) => fact.semantic?.filters?.projectId);
}

/** Atama durumunu gösteren grup anahtarları (atamasız, açıklanamayan, birimi belirsiz): örgütsel birim değildir. */
const NON_ENTITY_GROUPS = new Set(['other', 'unassigned', 'unresolved', 'undisclosed', 'none', 'no_unit']);

function assigneeGroupNamesFilter(record, filters) {
  if (groupDimension(record) !== 'assignee') return false;
  const key = String(record.entries.find(({ fact }) => fact.semantic?.group)?.fact.semantic.group.key ?? '');
  if (!key || NON_ENTITY_GROUPS.has(key)) return false;
  if (filters?.assignee === 'person') {
    return Boolean(resolvedPerson(filters)) && (key === `sicil:${filters.personSicil}` || key === String(filters.personSicil));
  }
  if (filters?.assignee === 'me') {
    const sizes = record.entries.map(({ fact }) => fact.semantic?.row?.collectionSize).filter(Number.isSafeInteger);
    return !sizes.length || sizes.every((size) => size === 1);
  }
  return false;
}

function analyticsTitleMark(record, mark) {
  if (!mark || !record.row || record.tool !== 'rota_task_analytics') return '';
  const fact = record.entries[0]?.fact;
  return factEntityBind(fact) ? mark(fact, 'title', record) || '' : '';
}

/** Ekip kapsamının adı: İngilizcesi, Türkçede cümle içindeki biçimi ve ad biçimi. */
const TEAM_SCOPES = Object.freeze({ team: ['your team', 'ekibinizde', 'ekibinizin işleri'], unit: ['your unit', 'biriminizde', 'biriminizin işleri'],
  department: ['your department', 'bölümünüzde', 'bölümünüzün işleri'], directorate: ['your directorate', 'direktörlüğünüzde', 'direktörlüğünüzün işleri'] });

/** Kaydın kapsamı, sayının önünde okunacak biçimde; `noun`: yüklemsiz satırda tek başına okunacak ad biçimi. */
function scopePhrase(record, locale, { named = false, projects = null, mark = null, noun = false } = {}) {
  const subject = temporalGroup(record) ? canonicalGroupLabel(record.entries[0]?.fact, record.subject, locale) : record.subject;
  const code = record.tool === 'rota_portfolio_summary' && record.entries[0]?.fact.semantic?.row?.projectCode;
  const name = () => strong(`${analyticsTitleMark(record, mark)}${escapedFactText(code ? `${code} · ${subject}` : subject)}`);
  if (record.tool === 'rota_portfolio_summary' && !projectSubject(record)) {
    if (projects) return locale === 'en' ? `your ${strongFact(projects, locale, mark)} visible projects` : `görebildiğiniz ${strongFact(projects, locale, mark)} projede`;
    return locale === 'en' ? 'your visible projects' : 'görebildiğiniz projelerde';
  }
  // Aşama G: proje süzgeçli örgütsel kırılımın tek satırı bir bölüm/birimdir; adı proje adı sayılmaz (seçilen proje ölçütte kalır).
  // Atama durumu grubu (ör. sorumlusuz) örgütsel birim gibi anlatılmaz.
  const organization = organizationGroup(record);
  if (organization) {
    const key = String(record.entries.find(({ fact }) => fact.semantic?.group)?.fact.semantic.group.key ?? '');
    const groupName = name();
    if (NON_ENTITY_GROUPS.has(key)) return locale === 'en' ? `the ${groupName} group` : `${groupName} grubunda`;
    return organization === 'department' ? (locale === 'en' ? `the ${groupName} department` : `${groupName} bölümündeki sorumlularda`)
      : (locale === 'en' ? `the ${groupName} unit` : `${groupName} birimindeki sorumlularda`);
  }
  // Aşama H: proje süzgeçli dönem kovası bir zaman aralığıdır; adı proje adı sayılmaz (seçilen proje ölçütte kalır).
  if (temporalGroup(record)) return locale === 'en' ? `in ${name()}` : `${name()} döneminde`;
  const groupBy = groupDimension(record);
  if (projectSubject(record)) {
    if (named && groupBy !== 'project') return locale === 'en' ? 'the project' : 'projede';
    return locale === 'en' ? `the ${name()} project` : noun ? `${name()} projesinin işleri` : `${name()} projesinde`;
  }
  if (record.kind === 'person') return locale === 'en' ? name() : `${name()} için`;
  // Sorumluya göre grubun satırı bir kişidir ("**X** üzerinde"), "grubunda" değil; sorumlusuz/çözülemeyen satır kişi değildir.
  if (groupBy === 'assignee') {
    const key = String(record.entries.find(({ fact }) => fact.semantic?.group)?.fact.semantic.group.key ?? '');
    if (!NON_ENTITY_GROUPS.has(key)) return locale === 'en' ? `the assignee ${name()}` : `${name()} üzerinde`;
  }
  if (record.kind === 'group') return locale === 'en' ? `the ${name()} group` : `${name()} grubunda`;
  // Ekip kapsamı (yönetim kapsamı) ve kullanıcının kendi görevleri nüfusun öznesidir: "görebildiğiniz bütün görevler"
  // ile karıştırılmaz ve ölçütte ayrıca "Sorumlu: Ben/Ekibiniz" diye yinelenmez (bkz. `assigneeScoped`).
  const filters = record.entries.find(({ fact }) => fact.semantic?.filters?.assignee)?.fact.semantic.filters;
  if (filters?.assignee === 'team') {
    return (TEAM_SCOPES[filters.teamLevel] || TEAM_SCOPES.team)[locale === 'en' ? 0 : noun ? 2 : 1];
  }
  if (filters?.assignee === 'me') return noun ? (locale === 'en' ? 'tasks assigned to you' : 'sorumlusu olduğunuz işler') : locale === 'en' ? 'you' : 'sorumlusu olduğunuz';
  // Aşama F: sunucunun kimlikle çözdüğü tek kişi doğal öznedir ("**X** sorumluluğunda …"); ölçütte yinelenmez.
  const person = resolvedPerson(filters);
  if (person && noun) return locale === 'en' ? `tasks assigned to ${strong(escapedFactText(person))}` : `${strong(escapedFactText(person))} sorumluluğundaki işler`;
  if (person) return locale === 'en' ? strong(escapedFactText(person)) : `${strong(escapedFactText(person))} sorumluluğunda`;
  return locale === 'en' ? 'your visible tasks' : noun ? 'görebildiğiniz görevler' : 'görebildiğiniz görevler arasında';
}

/** Kişi sorumlu koşulunun sunucu tarafından çözülmüş adı; çözülemeyen kişinin genel etiketi doğal özne değildir. */
function resolvedPerson(filters) {
  return filters?.assignee === 'person' && filters.personSicil != null && typeof filters.person === 'string' && filters.person.trim() && filters.person !== 'Seçilen kişi'
    ? filters.person.trim() : null;
}

/** Görevin satır künyesindeki proje adı; proje zaten süzgeçse sayım ya da ölçüt onu söyler. */
function taskOwnProject({ kind, row, entries }) {
  const semantic = kind === 'task' && row ? entries[0]?.fact.semantic : null;
  return semantic?.filters && !semantic.filters.projectId ? rowContext({ entries }).project : null;
}

/** Bir kaydın (ya da tek satırın) olgularından düzyazı cümleleri. */
function recordSentences(record, locale, { rowsCovered = false, mark = null } = {}) {
  const lang = language(locale);
  const used = new Set();
  const take = (predicate) => record.entries.filter((entry) => !used.has(entry) && predicate(entry.rel, entry.fact)).map((entry) => { used.add(entry); return entry; });
  const sentences = [];
  // Grup satırının etiketi grubun adıdır (öznede söylenir); ayrıca "Etiket metni:" olarak yinelenmez.
  const nameEntry = take((rel) => ['title', 'name'].includes(rel) || (record.kind === 'group' && rel === 'label'))[0];
  const codeEntry = take((rel) => rel === 'code')[0];
  const rawSubject = record.row && record.entries[0]?.fact ? canonicalGroupLabel(record.entries[0].fact, record.subject, locale) : record.subject;
  const subjectText = record.row ? escapedFactText(rawSubject) : nameEntry ? narrativeValue(nameEntry.fact, locale) : escapedFactText(record.subject);
  const bindSubject = record.tool === 'rota_workload_summary' && record.kind === 'person'
    || record.tool === 'rota_task_search' && record.kind === 'task';
  const subject = () => {
    const marker = bindSubject ? mark?.(nameEntry?.fact, 'title', record) || '' : analyticsTitleMark(record, mark);
    return `${strong(`${marker}${subjectText}`)}${codeEntry ? ` (${narrativeValue(codeEntry.fact, locale)})` : ''}`;
  };
  const qualifiers = qualifierText(record.entries, locale);
  // Proje adı zaten özne olarak yazıldığında ölçütte yinelenmez.
  const unnamedProjectQualifiers = qualifierText(record.entries, locale, { omit: ['project'] });
  const named = Boolean(nameEntry || record.row || !record.anonymous);
  let qualified = false;
  const qualify = (projectNamed = false) => { if (qualified) return ''; qualified = true; return projectNamed ? unnamedProjectQualifiers : qualifiers; };
  // Aşama F: atama dağılımının tamlığı "Atama dağılımı tam: **Evet**" yerine doğal cümledir (değer aynı olgudur; sonda yazılır).
  const completeness = take((rel, fact) => fact.field === 'data.populationComplete' && typeof fact.value === 'boolean')[0];

  let projectEntry = take((rel) => record.kind === 'task' && rel === 'project.name')[0];
  const projectCode = take((rel) => record.kind === 'task' && rel === 'project.code')[0];
  if (projectCode) projectEntry = { ...projectCode, fact: { ...projectCode.fact,
    value: [projectEntry?.fact.value, projectCode.fact.value].filter((value) => value != null).join(' · ') } };
  // Seçilmemiş proje de görevin kendi künyesidir: süzgeç gibi ölçütte değil, görevin adının önünde söylenir.
  const ownProject = taskOwnProject(record);
  const projectText = projectEntry ? strongFact(projectEntry.fact, locale, mark) : ownProject && strong(escapedFactText(ownProject));
  const identity = take((rel) => Object.hasOwn(POSSESSIVE, rel) || (/^dates\./.test(rel) && Object.hasOwn(POSSESSIVE, rel.slice(6))));
  const shown = new Set();
  const shownIdentity = identity.filter(({ rel }) => !/Label$/.test(rel) || !identity.some((other) => other.rel === rel.replace(/Label$/, ''))).filter(({ fact }) => {
    const key = `${semanticCarrierKey(record.tool, fact.field)}|${narrativeValue(fact, locale)}`;
    if (shown.has(key)) return false;
    shown.add(key);
    return true;
  });
  if (shownIdentity.length) {
    const pairs = shownIdentity.map(({ fact }) => `${POSSESSIVE[leafOf(fact.field)][lang]} ${strongFact(fact, locale, mark)}`);
    const criteria = qualify(Boolean(ownProject));
    if (locale === 'en') {
      const noun = { task: ' task', project: ' project', person: '' }[record.kind] ?? '';
      sentences.push(`${projectText ? `The ${subject()} task in the ${projectText} project` : `The ${subject()}${noun}`} has ${joinList(pairs, locale)}${criteria}.`);
    } else {
      const noun = { task: ' görevinin', project: ' projesinin', person: ' kişisinin' }[record.kind] ?? ' için';
      sentences.push(`${projectText ? `${projectText} projesindeki ${subject()} görevinin` : `${subject()}${noun}`} ${joinList(pairs, locale)}${criteria}.`);
    }
  } else if (projectText) {
    const project = projectText;
    const criteria = projectEntry ? '' : qualify(true);
    const late = named ? record.entries.find((entry) => !used.has(entry) && entry.rel === 'overdueDays' && isCount(entry.fact)) : null;
    if (late) {
      // Proje ve gecikme tek cümlede: "**P** projesindeki **X** **15** gündür gecikmiş."
      used.add(late);
      sentences.push(locale === 'en' ? `The ${subject()} task in the ${project} project is ${strongFact(late.fact, locale, mark)} ${late.fact.value === 1 ? 'day' : 'days'} overdue${criteria}.`
        : `${project} projesindeki ${subject()} ${strongFact(late.fact, locale, mark)} gündür gecikmiş${criteria}.`);
    } else {
      sentences.push(locale === 'en' ? `${named ? `The ${subject()} task` : 'The task'} belongs to the ${project} project${criteria}.`
        : `${named ? `${subject()} görevi` : 'Görev'} ${project} projesindedir${criteria}.`);
    }
  }

  const overdue = take((rel, fact) => rel === 'overdueDays' && isCount(fact))[0];
  if (overdue) {
    // Kaydı daha önce adlandıran cümle yoksa gecikme görevin adıyla söylenir.
    const unnamed = !sentences.length && named && record.kind === 'task';
    sentences.push(locale === 'en' ? `${unnamed ? `The ${subject()} task` : 'It'} is ${strongFact(overdue.fact, locale, mark)} ${overdue.fact.value === 1 ? 'day' : 'days'} overdue${unnamed ? qualify() : ''}.`
      : `${unnamed ? `${subject()} görevi` : 'Görev'} ${strongFact(overdue.fact, locale, mark)} gündür gecikmiş${unnamed ? qualify() : ''}.`);
  }

  if (record.tool === 'rota_work_forecast' && !record.row) {
    // Kapsam cümlenin öznesidir; öngörünün bitişi hafta sayısıyla söylenir. Yalnızca özneye dönüşmeyen ölçüt yazılır.
    const filters = record.entries[0]?.fact.semantic?.filters;
    const scoped = !projectSubject(record) && (['me', 'team'].includes(filters?.assignee) || resolvedPerson(filters)) ? ['assignee', 'teamLevel', 'person', 'personSicil'] : [];
    const omit = [...scoped, 'dateTo', ...(projectSubject(record) ? ['project'] : [])];
    qualified = true;
    sentences.push(...forecastSentences({ entries: record.entries, used }, { scope: scopePhrase(record, locale, { mark }), scopeName: scopePhrase(record, locale, { mark, noun: true }), locale, qualifiers: qualifierText(record.entries, locale, { omit }), filters, info: record.entries[0]?.fact.semantic?.forecast, project: projectSubject(record), mark }));
  }

  const totals = take((rel, fact) => {
    const parts = rel.split('.');
    const key = parts.at(-1);
    const totalKey = TOTAL_KEYS.includes(key) || key === 'total' || key === 'completionRatePercent' || (parts[0] === 'totals' && key === 'tasks');
    return totalKey && (isCount(fact) || fact.value === null) && (parts.length === 1 ? record.kind !== 'person' : parts.length === 2 && TOTAL_HEADS.has(parts[0]));
  }).map(({ rel, fact }) => ({ key: rel.split('.').at(-1), fact }));
  const projectCount = totals.length ? take((rel, fact) => rel === 'totals.projects' && isCount(fact))[0] : null;
  if (totals.length) {
    // Grup satırı kendi öznesini taşır; özneye dönüşmeyen süzgeçler ölçütte kalır.
    const projectNamed = projectSubject(record);
    const scopeMark = totals.some(({ key, fact }) => key !== 'completionRatePercent' && isCount(fact)) ? mark : null;
    const scope = scopePhrase(record, locale, { named: sentences.length > 0, projects: projectCount?.fact, mark: scopeMark });
    const assigneeFilters = record.entries.find(({ fact }) => fact.semantic?.filters?.assignee)?.fact.semantic.filters;
    const usesAssigneeFilterSubject = record.kind !== 'group' && record.tool !== 'rota_portfolio_summary' && !projectNamed;
    const personScoped = usesAssigneeFilterSubject && Boolean(resolvedPerson(assigneeFilters));
    const assigneeScoped = usesAssigneeFilterSubject
      ? (['me', 'team'].includes(assigneeFilters?.assignee) || personScoped)
      : assigneeGroupNamesFilter(record, assigneeFilters);
    const scopedQualifiers = assigneeScoped && !qualified
      ? (qualified = true, qualifierText(record.entries, locale, { omit: ['assignee', 'teamLevel', 'person', 'personSicil'] })) : null;
    sentences.push(...totalsSentences(totals, { scope, locale, qualifiers: scopedQualifiers ?? qualify(projectNamed), singular: personScoped, mark }));
  }

  for (const { fact } of take((rel) => rel === 'totals.projects' || rel === 'totals.projectsWithOverdue')) {
    sentences.push(leafOf(fact.field) === 'projects'
      ? (locale === 'en' ? `You can see ${strongFact(fact, locale, mark)} projects${qualify()}.` : `Görebildiğiniz proje sayısı ${strongFact(fact, locale, mark)}${qualify()}.`)
      : (locale === 'en' ? `${strongFact(fact, locale, mark)} projects have overdue tasks.` : `Gecikmiş görevi olan proje sayısı ${strongFact(fact, locale, mark)}.`));
  }
  const counts = take((rel, fact) => Object.hasOwn(PROJECT_COUNTS, rel) && isCount(fact));
  if (counts.length) {
    const phrases = counts.map(({ fact }) => `${strongFact(fact, locale, mark)} ${PROJECT_COUNTS[leafOf(fact.field)][locale === 'en' && fact.value === 1 ? 2 : lang]}`);
    const also = totals.length ? (locale === 'en' ? ' also' : ' ayrıca') : '';
    sentences.push(locale === 'en' ? `The project${also} has ${joinList(phrases, locale)}.` : `Projede${also} ${joinList(phrases, locale)} bulunuyor.`);
  }

  const days = take((rel, fact) => rel === 'workingDayCount' && isCount(fact))[0];
  if (days) {
    // İş günü sayısı her zaman tarih penceresiyle yazılır: pencere seçilmese de kanıttaki seçicidir.
    const from = take((rel) => rel === 'range.from')[0]?.fact || dayFact(days.fact.semantic?.filters?.dateFrom);
    const to = take((rel) => rel === 'range.to')[0]?.fact || dayFact(days.fact.semantic?.filters?.dateTo);
    const window = from && to ? (locale === 'en' ? `Between ${strongFact(from, locale, mark)} and ${strongFact(to, locale, mark)} there` : `${strongFact(from, locale, mark)} – ${strongFact(to, locale, mark)} aralığında`) : null;
    if (window) qualified = true;
    sentences.push(window
      ? (locale === 'en' ? `${window} are ${strongFact(days.fact, locale, mark)} working days${qualifierText(record.entries, locale, { omit: ['dateFrom', 'dateTo'] })}.` : `${window} ${strongFact(days.fact, locale, mark)} çalışma günü bulunuyor${qualifierText(record.entries, locale, { omit: ['dateFrom', 'dateTo'] })}.`)
      : `${capitalize(labelOf(days.fact, locale))}: ${strongFact(days.fact, locale, mark)}.`);
  }
  for (const { rel, fact } of take((rel, fact) => ['unreadCount', 'actionRequiredCount'].includes(rel) && isCount(fact))) {
    sentences.push(rel === 'unreadCount'
      ? (fact.value === 0 ? (locale === 'en' ? 'You have no unread notifications.' : 'Okunmamış bildiriminiz yok.')
        : locale === 'en' ? `You have ${strongFact(fact, locale, mark)} unread notifications.` : `${strongFact(fact, locale, mark)} okunmamış bildiriminiz var.`)
      : (locale === 'en' ? `${strongFact(fact, locale, mark)} records require your action.` : `İşleminizi bekleyen ${strongFact(fact, locale, mark)} kayıt var.`));
  }

  // Sunucuya ait ölçü tanımları ayrı, vurgusuz cümlelerdir.
  for (const { rel, fact } of take((rel) => rel.startsWith('definitions.'))) {
    const label = capitalize(labelOf(fact, locale));
    sentences.push(rel === 'definitions.today' ? `${label}: ${strongFact(fact, locale, mark)}.` : `_${label}_: ${narrativeValue(fact, locale)}`);
  }

  const access = take((rel) => rel.startsWith('access.'));
  if (access.length) {
    const level = access.find(({ rel }) => rel === 'access.level');
    const reasons = access.filter(({ rel }) => /^access\.reasons\.\d+$/.test(rel));
    const parts = [];
    if (level) parts.push(locale === 'en' ? `your access level is ${strongFact(level.fact, locale, mark)}` : `erişim düzeyiniz ${strongFact(level.fact, locale, mark)}`);
    if (reasons.length) parts.push(`${locale === 'en' ? 'access reason' : 'erişim nedeni'}: ${reasons.map(({ fact }) => strongFact(fact, locale, mark)).join(', ')}`);
    for (const { fact } of access.filter((entry) => entry !== level && !reasons.includes(entry))) parts.push(`${labelOf(fact, locale)}: ${strongFact(fact, locale, mark)}`);
    sentences.push(`${capitalize(parts.join('; '))}.`);
  }

  // İş yükü satırı (tek kişi): "**X** üzerinde **2** açık görev var; bunların **1**'i gecikmiş ve **1**'i yedi gün içinde terminli."
  const openEntry = record.tool === 'rota_workload_summary' && record.kind === 'person' && !sentences.length
    ? record.entries.find((entry) => !used.has(entry) && entry.rel === 'openTasks' && isCount(entry.fact)) : null;
  if (openEntry && openEntry.fact.value > 0) {
    used.add(openEntry);
    const subsets = [['inProgress', 'devam ediyor', 'in progress'], ['overdue', 'gecikmiş', 'overdue'], ['dueNext7Days', 'yedi gün içinde terminli', 'due within seven days']]
      .map(([rel, tr, en]) => ({ entry: record.entries.find((entry) => !used.has(entry) && entry.rel === rel && isCount(entry.fact) && entry.fact.value > 0), tr, en }))
      .filter((item) => item.entry);
    for (const item of subsets) used.add(item.entry);
    const clauses = subsets.map(({ entry, tr, en }) => (locale === 'en' ? `${strongFact(entry.fact, locale, mark)} ${entry.fact.value === 1 ? 'is' : 'are'} ${en}`
      : `${strongFact(entry.fact, locale, mark)}${turkishPossessiveSuffix(entry.fact.value)} ${tr}`));
    const open = strongFact(openEntry.fact, locale, mark);
    sentences.push(locale === 'en'
      ? `${subject()} has ${open} open ${openEntry.fact.value === 1 ? 'task' : 'tasks'}${clauses.length ? `; of these, ${joinList(clauses, locale)}` : ''}${qualify()}.`
      : `${subject()} üzerinde ${open} açık görev var${clauses.length ? `; bunların ${joinList(clauses, locale)}` : ''}${qualify()}.`);
  }

  // Kaydın ilk cümlesi kaydını adlandırır: komşu kaydın ölçüsü onunla karışmaz.
  const lead = () => (sentences.length || (!nameEntry && !record.row && (record.anonymous || record.kind === 'generic')) ? '' : `${subject()}${qualify()} — `);

  // Çok değerli alanlar (sorumlular, WBS yolu, etiketler); her değer kendi etiketiyle (ör. değişen alan) gruplanır.
  const multi = new Map();
  for (const entry of take((rel) => /\.\d+(\.|$)/.test(rel))) {
    const pattern = entry.rel.replace(/\.\d+(?=\.|$)/g, '.*');
    const key = `${pattern}\u0000${pattern.startsWith('assignees.') ? '' : labelOf(entry.fact, locale)}`;
    if (!multi.has(key)) multi.set(key, { pattern, facts: [] });
    multi.get(key).facts.push(entry.fact);
  }
  for (const { pattern, facts } of multi.values()) {
    // Görevin tek sorumlusu önceki cümlenin devamıdır: "… **15** gündür gecikmiş; sorumlusu **X**."
    if (pattern.startsWith('assignees.') && facts.length === 1 && record.kind === 'task' && sentences.length && sentences.at(-1).endsWith('.')) {
      sentences[sentences.length - 1] = `${sentences.at(-1).slice(0, -1)}; ${locale === 'en' ? 'assigned to' : 'sorumlusu'} ${strongFact(facts[0], locale, mark)}.`;
      continue;
    }
    const title = pattern.startsWith('assignees.') ? ASSIGNEE_NAMES[facts.length === 1 ? 'one' : 'many'][language(locale)]
      : capitalize(labelOf(facts[0], locale));
    sentences.push(`${lead()}${title}: ${facts.map((fact) => strongFact(fact, locale, mark)).join(pattern === 'wbsPath.*' ? ' › ' : ', ')}.`);
  }

  // Yalnızca aynı anlamsal taşıyıcının aynı değeri bir kez yazılır.
  shown.clear();
  const rest = record.entries.filter((entry) => !used.has(entry)).filter(({ fact }) => {
    const key = fact.semantic?.metric ? `${semanticCarrierKey(record.tool, fact.field)}|${narrativeValue(fact, locale)}` : null;
    if (key && shown.has(key)) return false;
    if (key) shown.add(key);
    return true;
  });
  if (rest.length) {
    const pairs = rest.map(({ fact }) => `${labelOf(fact, locale)}: ${strongFact(fact, locale, mark)}`);
    sentences.push(`${lead()}${capitalize(pairs.join('; '))}${qualify()}.`);
  } else if (!sentences.length && (nameEntry || codeEntry)) {
    sentences.push(`${subject()}${qualify()}.`);
  }
  const teamFilters = completeness?.fact.semantic?.filters || {};
  // "Tablo bütün kişileri içeriyor" yalnızca gösterilen satırlar kaynağın bütün satırlarıysa söylenir; sıralama başı ya da seçilmiş
  // satırlar gösteriliyorsa yalnızca kaynağın (dağılımın) tamlığı söylenir.
  const teamOwner = rowsCovered && completeness?.fact.value === true && teamFilters.assignee === 'team' && !teamFilters.projectId
    && !['dateFrom', 'dateTo', 'deadline', 'priorities', 'milestone', 'text', 'wbsId', 'createdByMe'].some((key) => teamFilters[key] != null && teamFilters[key] !== '' && (key === 'milestone' || teamFilters[key] !== false) && !(Array.isArray(teamFilters[key]) && !teamFilters[key].length))
    ? ({ unit: ['your unit', 'biriminizdeki'], department: ['your department', 'bölümünüzdeki'], directorate: ['your directorate', 'direktörlüğünüzdeki'] }[teamFilters.teamLevel] || ['your team', 'ekibinizdeki']) : null;
  if (teamOwner) {
    // Aşama G: kadrosu okunmuş ekip dağılımının tamlığı doğal cümledir (ölçüt satırı yazılmaz; süzgeç cümlede söylenir).
    sentences.push(locale === 'en' ? `The table covers everyone in ${teamOwner[0]}, including people with no visible open task, and every open task assigned to them.`
      : `Tablo ${teamOwner[1]} bütün kişileri (görünür açık görevi olmayanlar dahil) ve onlara atanmış bütün açık işleri içeriyor.`);
  } else if (completeness) {
    const whole = completeness.fact.value;
    sentences.push(locale === 'en'
      ? `${whole ? 'This distribution covers every open task assignment in scope' : 'This distribution does not cover every open task assignment in scope'}${qualify()}.`
      : `${whole ? 'Bu dağılım kapsamdaki bütün açık iş atamalarını içeriyor' : 'Bu dağılım kapsamdaki açık iş atamalarının tamamını içermiyor'}${qualify()}.`);
  }
  return sentences;
}

/* ── Satır listeleri ve tablolar ──────────────────────────── */

function rowParts(field, tool) {
  const row = factRow(tool, field);
  if (row?.kind === 'row') return { collection: row.collection, row: row.path, rel: field.slice(row.path.length + 1) };
  const parts = field.split('.');
  const index = parts.findIndex((part, position) => position > 0 && /^\d+$/.test(part));
  if (index < 0 || index === parts.length - 1) return null;
  return { collection: parts.slice(0, index).join('.'), row: parts.slice(0, index + 1).join('.'), rel: parts.slice(index + 1).join('.') };
}

function rowKind(collection, tool) {
  const name = collection.split('.').at(-1);
  if (TASK_ROWS.has(name) && tool !== 'rota_person_search') return 'task';
  if (name === 'matches' || name === 'projects') return 'project';
  if (name === 'people') return 'person';
  if (name === 'groups') return 'group';
  return 'generic';
}

const ROW_TITLES = Object.freeze(['title', 'name', 'task.title', 'person.name', 'label']);

/**
 * Satır kümesinin sütunları: başlık alanı, sütun anahtarları, bir satırın sütun değerleri ve sütun etiketi.
 * Liste/tablo çizimi ile kanıta dayalı yanıt düzeni (grafik adayları) aynı sütun tanımını kullanır.
 */
function rowColumns(rows, locale) {
  const pattern = (rel) => rel.replace(/\.\d+(?=\.|$)/g, '.*');
  // Değişiklik değeri kendi değişen alanının sütunudur: aynı yoldaki başka alanın değeri onun etiketi altına yazılmaz.
  const columnKey = ({ rel, fact }) => (fact.changeField ? `${pattern(rel)}|${fact.changeField}` : pattern(rel));
  const titleKey = ROW_TITLES.find((key) => rows.every((row) => row.entries.some(({ rel }) => rel === key)));
  const columns = [];
  // Satır başlığı projeyi (kod · ad) zaten taşıyorsa proje adı/kodu sütunu tekrarıdır.
  const projectInTitle = rows.every((row) => row.entries[0]?.fact.semantic?.row?.project);
  for (const row of rows) {
    for (const entry of row.entries) {
      const { rel } = entry;
      if (rel === titleKey || ['title', 'name'].includes(rel) || columns.includes(columnKey(entry))) continue;
      if (projectInTitle && ['project.name', 'project.code'].includes(pattern(rel))) continue;
      columns.push(columnKey(entry));
    }
  }
  const valuesOf = (row, key) => row.entries.filter((entry) => columnKey(entry) === key).map(({ fact }) => fact);
  const columnLabel = (key) => {
    const sample = rows.flatMap((row) => valuesOf(row, key))[0];
    if (!sample) return key;
    if (key.startsWith('assignees.')) return ASSIGNEE_NAMES.many[language(locale)];
    const labels = factLabel(sample.field, locale).split(' / ');
    if (key === 'project.name') return locale === 'en' ? 'Project' : 'Proje';
    if (key === 'project.code') return locale === 'en' ? 'Project code' : 'Proje kodu';
    if (key.startsWith('project.') && labels.length > 1) return `${labels.at(-2)} ${labels.at(-1).toLocaleLowerCase(locale === 'en' ? 'en-US' : 'tr-TR')}`;
    return labelOf(sample, locale);
  };
  const numericColumns = columns.filter((key) => rows.every((row) => valuesOf(row, key).every(isCount)));
  return { titleKey, columns, columnKey, valuesOf, columnLabel, numericColumns };
}

/** Satır adının yanında yazılan kaçışsız bağlam: görevin projesi (kod · ad) ve kişinin birimi. */
function rowContext(row) {
  const context = row.entries[0]?.fact.semantic?.row;
  return Object.freeze({ project: context?.project ? [context.projectCode, context.project].filter(Boolean).join(' · ') : null, organization: context?.organization || null });
}

/** Satırı adlandıran kaçışsız metin: kanıttaki satır bağlamının adı, başlık alanı ya da öznesi. */
function rowTitleText(row, titleKey, valuesOf, locale) {
  const context = row.entries[0]?.fact.semantic?.row;
  const names = titleKey ? valuesOf(row, titleKey) : [];
  const name = canonicalGroupLabel(row.entries[0]?.fact, String(context?.name || (names[0] && names.map((fact) => fact.value).join(', ')) || row.subject || ''), locale);
  // Adaş başka bir bölümde olabilir. Görevde kod proje bağlamına, portföyde doğrudan ada aittir.
  return !context?.project && context?.projectCode ? `${context.projectCode} · ${name}` : name;
}

/**
 * Çok satırlı koleksiyonun kaçışsız betimi: satır adları ve sütunlar (etiket, sayısallık, satır başına
 * olgular). Yalnızca doğrulanmış olgulardan kurulur; değer eklemez.
 */
export function describeRowCollection(group, collection, locale = 'tr') {
  const rows = [...(group.collections.get(collection)?.values() || [])];
  const { titleKey, columns, valuesOf, columnLabel, numericColumns } = rowColumns(rows, locale);
  return {
    head: seriesHead(rows, locale) || ROW_NOUNS[collection.split('.').at(-1)]?.[language(locale)] || (locale === 'en' ? 'Record' : 'Kayıt'),
    rows: rows.map((row) => ({ title: rowTitleText(row, titleKey, valuesOf, locale), titleFacts: titleKey ? valuesOf(row, titleKey) : [], context: rowContext(row), entries: row.entries,
      cells: columns.map((key) => valuesOf(row, key)) })),
    columns: columns.map((key) => ({ key, label: columnLabel(key), numeric: numericColumns.includes(key) }))
  };
}

/** Olgunun kaçışsız gösterim değeri (model girdisi ve grafik etiketi); Markdown'a doğrudan yazılmaz. */
export function narrativePlainValue(fact, locale = 'tr') {
  const raw = fact.value;
  if (fact.semantic?.group?.notStarted && typeof raw === 'number') return locale === 'en' ? 'Not started' : 'Başlamadı';
  if (fact.semantic?.valueType === 'date' && typeof raw === 'string' && DAY.test(raw) && fact.semantic?.displayValue == null) return formatDay(raw, locale);
  if (fact.semantic?.valueType === 'instant' && typeof raw === 'string' && INSTANT.test(raw)) return formatInstant(raw, locale);
  const { value } = factPresentation(fact, locale);
  if (typeof raw === 'number' && /Percent$/.test(leafOf(fact.field))) return percentText(value, locale);
  return value;
}

/** Olgunun kullanıcıya gösterilen etiketi ve sayımın nüfusunu belirleyen kaçışsız ölçütü. */
export function narrativeLabel(fact, locale = 'tr') {
  const parts = factPresentation(fact, locale).qualifierParts;
  const valueText = (value, key) => (['dateFrom', 'dateTo'].includes(key) && DAY.test(value) ? formatDay(value, locale) : String(value));
  return { label: labelOf(fact, locale), criteria: parts.map((part) => `${part.label}: ${valueText(part.value, part.key)}`).join('; ') };
}

function renderRows(collection, rows, { evidenceId, locale, layout, mark = null }) {
  const { titleKey, columns, valuesOf, columnLabel, numericColumns } = rowColumns(rows, locale);
  const lang = language(locale);
  const rowItems = new Map(rows.map((row) => [row, qualifierItems(row.entries, locale, { omit: row.entries[0]?.fact.semantic?.row?.project ? ['project'] : [] })]));
  // Bütün satırların ortak ölçütleri bir kez yazılır; satırda yalnızca onu ötekilerden ayıran ölçüt kalır ("kısmi dönem").
  const shared = rowItems.get(rows[0]).filter((item) => rows.every((row) => rowItems.get(row).includes(item)));
  const criteria = criteriaText(shared, locale);
  const titleOf = (row) => {
    const { project, organization } = rowContext(row);
    const title = [rowTitleText(row, titleKey, valuesOf, locale), project, organization].filter(Boolean).join(' · ');
    return escapedFactText(title) + criteriaText(rowItems.get(row).filter((item) => !shared.includes(item)), locale);
  };
  const cell = (facts, plain) => facts.map((fact) => (plain ? narrativeValue(fact, locale) : strongFact(fact, locale, mark))).join(facts[0]?.field.includes('wbsPath') ? ' › ' : ', ');
  // Liste satırının adı satırın kendi nüfusuna (grup), varlığına (kişi/proje) ya da görevine bağlanabilir (yalnızca işaretleyiciyle).
  const titleMark = (row) => (mark ? mark(row.entries[0]?.fact, 'title', row) || '' : '');
  // Karşılaştırma doğal olduğunda (en az üç satır; üç sütun ya da iki sayısal sütun) tablo; aksi hâlde liste.
  // Açıkça istenen tablo yalnızca ad sütunundan da oluşabilir.
  const table = layout === 'table' || (columns.length >= 1 && layout !== 'list' && rows.length >= 3 && (columns.length >= 3 || numericColumns.length >= 2));
  if (table) {
    const head = seriesHead(rows, locale) || ROW_NOUNS[collection.split('.').at(-1)]?.[lang] || (locale === 'en' ? 'Record' : 'Kayıt');
    const headers = [head, ...columns.map((key) => columnLabel(key).replace(/\|/g, '/'))];
    // Sayı sütunları sağa yaslanır: değerler basamak hizasında okunur.
    const lines = [`| ${headers.join(' | ')} |`, `| ${['---', ...columns.map((key) => (numericColumns.includes(key) ? '---:' : '---'))].join(' | ')} |`];
    for (const row of rows) lines.push(`| ${[titleOf(row), ...columns.map((key) => { const facts = valuesOf(row, key); return facts.length ? cell(facts, true) : '—'; })].join(' | ')} |`);
    return { body: `${lines.join('\n')}\n\n_${SOURCE_NAMES[language(locale)]}_ ${citation([evidenceId])}`, criteria };
  }
  // Aşama F: tek sayı sütunu görev grubunun kayıt sayısıysa liste satırı "Kayıt sayısı: **9**" değil "**9** görev" diye okunur.
  const countOnly = columns.length === 1 && /(^|\.)count$/.test(columns[0]) && rows.every((row) => valuesOf(row, columns[0]).every((fact) => /(^|\.)groups\./.test(fact.field)));
  return { body: rows.map((row) => {
    const count = countOnly ? valuesOf(row, columns[0])[0] : null;
    const pairs = countOnly ? [count?.semantic?.group?.notStarted ? narrativeValue(count, locale)
      : `${cell(valuesOf(row, columns[0]), false)} ${locale === 'en' ? englishTasks(count) : 'görev'}`]
      : columns.map((key) => { const facts = valuesOf(row, key); return facts.length ? `${columnLabel(key)}: ${cell(facts, false)}` : null; }).filter(Boolean);
    return `- ${strong(`${titleMark(row)}${titleOf(row)}`)}${pairs.length ? ` — ${pairs.join(' · ')}` : ''} ${citation([evidenceId])}`;
  }).join('\n'), criteria };
}

/* ── Zarf sayıları ────────────────────────────────────────── */

function envelopeSentences(facts, { tool, locale, empty = false, only = null, mark = null }) {
  const noun = NOUNS[tool]?.[language(locale)] || (locale === 'en' ? 'records' : 'kayıt');
  const sentences = [];
  for (const fact of facts) {
    if (only && !only.includes(fact.field)) continue;
    // Proje süzgeci sayımın öznesidir: sayı projesinden ayrı yazılmaz.
    const project = fact.semantic?.filters?.projectId && fact.subject && fact.subject !== 'Rota' ? strong(escapedFactText(fact.subject)) : null;
    const omit = project ? ['project'] : [];
    const qualifiers = qualifierText([{ fact }], locale, { omit });
    if (fact.field === 'totalCount') {
      if (tool === 'rota_workload_summary' && isCount(fact) && !project && !qualifiers) {
        const people = strongFact(fact, locale, mark);
        sentences.push(locale === 'en'
          ? `${people} ${fact.value === 1 ? 'person has' : 'people have'} visible open task assignments.`
          : `${people} kişinin görünür açık görev ataması var.`);
        continue;
      }
      if (tool === 'rota_work_forecast' && isCount(fact)) {
        // Öngörünün okuduğu geçmiş bir yılla sınırlıdır; kapsamın görev toplamı değildir. Ufkun son günü de okunan görevleri daraltmaz.
        const read = qualifierText([{ fact }], locale, { omit: [...omit, 'dateTo'] });
        sentences.push(locale === 'en' ? `The forecast read ${strongFact(fact, locale, mark)} ${englishTasks(fact)}${project ? ` in the ${project} project` : ''}${read}; tasks completed more than a year ago are not included.`
          : `Öngörü hesabında ${project ? `${project} projesinden ` : ''}${strongFact(fact, locale, mark)} görev okundu${read}; bir yıldan önce biten görevler bu sayıya girmez.`);
        continue;
      }
      const where = project ? (locale === 'en' ? ` in the ${project} project` : `${project} projesinde `) : '';
      sentences.push(fact.value === null
        ? (locale === 'en' ? `The exact number of matching ${noun}${where} is unknown${qualifiers}.` : `${capitalize(`${where}eşleşen ${noun} sayısı kesin olarak bilinmiyor`)}${qualifiers}.`)
        : (locale === 'en' ? `${strongFact(fact, locale, mark)} matching ${noun} were found${where}${qualifiers}.` : `${capitalize(`${where}eşleşen ${strongFact(fact, locale, mark)} ${noun} bulundu`)}${qualifiers}.`));
    } else if (fact.field === 'returnedCount') {
      sentences.push(locale === 'en' ? `${strongFact(fact, locale, mark)} of them are shown.` : `Bunlardan ${strongFact(fact, locale, mark)}${turkishPossessiveSuffix(fact.value)} gösteriliyor.`);
    } else if (fact.field === 'complete' && empty && fact.value === true) {
      // Liste ya da sıralamanın boş nüfusu: tam kanıt eşleşen kayıt olmadığını gösterir (sayı seçildiyse o söyler).
      if (!facts.some((item) => item.field === 'totalCount')) {
        // Aşama F: "Eşleşen talep bulunmadı" yerine gündelik dil ("Gösterilecek talep yok"); ölçüt aynı kalır.
        sentences.push(locale === 'en' ? `There are no ${noun} to show${qualifiers}.` : `Gösterilecek ${noun} yok${qualifiers}.`);
      }
    } else if (fact.field === 'complete') {
      sentences.push(fact.value ? (locale === 'en' ? 'The result is complete.' : 'Sonuç tamdır.') : (locale === 'en' ? 'The result is incomplete.' : 'Sonuç eksiktir.'));
    } else if (fact.field === 'truncated') {
      sentences.push(fact.value ? (locale === 'en' ? 'The result was shortened.' : 'Sonuç kısaltılmıştır.') : (locale === 'en' ? 'The result was not shortened.' : 'Sonuç kısaltılmamıştır.'));
    }
  }
  return sentences;
}

/* ── Aday açıklaması ──────────────────────────────────────── */

function candidateLine(candidate, locale) {
  const text = (value) => (typeof value === 'string' && value.trim() ? escapedFactText(value.trim()) : null);
  // Etiketler Türkçe üretilir; İngilizce anlatımda kanonik değer yerel tablodan yazılır.
  const localized = (field, value, fallback) => (locale === 'en' && typeof value === 'string' && value.trim()
    ? factPresentation({ field, value }, locale).value : fallback);
  if (candidate.taskId) {
    const project = [text(candidate.project?.name), candidate.project?.code ? `(${text(candidate.project.code)})` : null].filter(Boolean).join(' ');
    const status = text(localized('status', candidate.status, candidate.statusLabel));
    const due = typeof candidate.targetFinish === 'string' && DAY.test(candidate.targetFinish) ? `${locale === 'en' ? 'deadline' : 'termin'} ${formatDay(candidate.targetFinish, locale)}` : null;
    return [strong(text(candidate.title) || '—'), [project, status, due].filter(Boolean).join(' · ')];
  }
  if (candidate.projectId) {
    const name = `${strong(text(candidate.name) || '—')}${candidate.code ? ` (${text(candidate.code)})` : ''}`;
    return [name, [
      text(localized('sourceType', candidate.sourceType, candidate.source)),
      text(localized('level', candidate.access?.level, candidate.access?.label))
    ].filter(Boolean).join(' · ')];
  }
  const organization = [candidate.organization?.unit, candidate.organization?.department, candidate.organization?.directorate].map(text).filter(Boolean).join(' / ');
  return [strong(text(candidate.name) || '—'), [text(candidate.jobTitle), organization].filter(Boolean).join(' · ')];
}

/**
 * Sunucunun tuttuğu aday kümesinin numaralı açıklaması. Model aday seçemez ya
 * da atamaz: kümenin tamamı (en fazla on) aynı sırayla gösterilir.
 */
export function renderClarification({ evidenceId, candidates, truncated = false, confirmation = false, locale = 'tr' }) {
  const rows = candidates.map((candidate, index) => {
    const [head, detail] = candidateLine(candidate, locale);
    return `${index + 1}. ${head}${detail ? ` — ${detail}` : ''} ${citation([evidenceId])}`;
  });
  const question = confirmation
    ? (locale === 'en' ? 'Did you mean this record? Reply **1** to confirm.' : 'Bunu mu kastettiniz? Onaylamak için **1** yazın.')
    : (locale === 'en' ? 'Which candidate did you mean? Reply with its number (for example **1**).' : 'Hangi adayı kastediyorsunuz? Numarasını yazarak seçebilirsiniz (ör. **1**).');
  const more = truncated ? (locale === 'en'
    ? `\n\n_Only the first ${candidates.length} candidates are shown; if the record you mean is missing, type a more specific name._`
    : `\n\n_Yalnızca ilk ${candidates.length} aday gösteriliyor; aradığınız kayıt listede yoksa adı daha ayrıntılı yazın._`) : '';
  return `${rows.join('\n')}\n\n${question}${more}`;
}

/** Yanıt düzeni: modelin yapılandırılmış seçimi ya da bildirilen istek türü; yoksa olguların biçimi belirler. */
function layoutFrom(requested, operation) {
  if (['prose', 'list', 'table'].includes(requested)) return requested;
  return operation === 'list' ? 'list' : 'auto';
}

/** Kaydın varlık kökü: görev ayrıntısında `data.task`, proje künyesinde `data.project` ve eşlikçileri. */
function recordRelative(tool, field) {
  const rel = field.replace(/^data\./, '');
  if (tool === 'rota_task_detail' && rel.startsWith('task.')) return { kind: 'task', rel: rel.slice(5) };
  if (tool === 'rota_project_detail' && rel.startsWith('project.')) return { kind: 'project', rel: rel.slice(8) };
  if (tool === 'rota_project_detail') return { kind: 'project', rel };
  if (/^task\./.test(rel)) return { kind: 'task', rel: rel.slice(5) };
  return { kind: 'generic', rel };
}

/**
 * Doğrulanmış olguların kanıt başına gruplanması: kayıt olguları (`main`), zarf sayıları (`envelope`) ve
 * satır koleksiyonları (`collections`: koleksiyon yolu → satır yolu → satır). Anlatım ve kanıta dayalı
 * yanıt düzeni aynı gruplamayı kullanır; olgu eklenmez ya da çıkarılmaz.
 */
export function narrativeGroups(items) {
  const byEvidence = new Map();
  for (const item of items) {
    if (!byEvidence.has(item.evidenceId)) byEvidence.set(item.evidenceId, []);
    byEvidence.get(item.evidenceId).push(item.fact);
  }
  return [...byEvidence].map(([evidenceId, facts]) => {
    const tool = facts[0]?.semantic?.provenance?.tool || null;
    const envelope = facts.filter((fact) => ENVELOPE_FIELDS.has(fact.field));
    const collections = new Map();
    const main = { tool, kind: 'generic', subject: null, entries: [], anonymous: false };
    for (const fact of facts) {
      if (ENVELOPE_FIELDS.has(fact.field)) continue;
      const parts = rowParts(fact.field, tool);
      // Varlık kaydının içindeki diziler (sorumlular, etiketler) kaydın çok değerli alanıdır.
      if (parts && !/^data\.(task|project)\./.test(parts.collection)) {
        if (!collections.has(parts.collection)) collections.set(parts.collection, new Map());
        const rows = collections.get(parts.collection);
        if (!rows.has(parts.row)) rows.set(parts.row, { subject: fact.semantic?.row?.name || fact.subject, entries: [] });
        rows.get(parts.row).entries.push({ rel: parts.rel, fact });
        continue;
      }
      const { kind, rel } = recordRelative(tool, fact.field);
      if (main.kind === 'generic') main.kind = kind;
      // Görevin içindeki projenin adı projenin öznesidir; görevi adlandırmaz.
      if (!(kind === 'task' && rel.startsWith('project.'))) main.subject ??= fact.subject;
      main.entries.push({ rel, fact });
    }
    main.anonymous = !main.subject || main.subject === 'Rota';
    return { evidenceId, tool, envelope, main, collections };
  });
}

/** Tek satırlık koleksiyon bir kayıttır: satırın olguları kayıt cümlesi olarak yazılır. */
function singleRowSentences(group, collection, row, locale, mark = null) {
  const role = ROW_ROLES[collection.split('.').at(-1)];
  // Aşama H: dönem (gerçekleşen bitiş / oluşturulma) dağılımının tek grubu "Kayıt sayısı: **1**" değil "**1** görev" diye okunur.
  const numbers = row.entries.filter(({ fact }) => typeof fact.value === 'number');
  const unstarted = numbers.find(({ fact }) => fact.semantic?.group?.notStarted)?.fact;
  if (unstarted) {
    const title = canonicalGroupLabel(unstarted, row.subject, locale);
    return [`${strong(escapedFactText(title))}: ${narrativeValue(unstarted, locale)}${qualifierText(row.entries, locale)}.`];
  }
  if (group.tool === 'rota_task_analytics' && numbers.length === 1 && /(^|\.)groups\.\d+\.count$/.test(numbers[0].fact.field)
    && !numbers[0].fact.semantic?.group?.partial && !numbers[0].fact.semantic?.series?.partial
    && ['actualFinish', 'createdAt'].includes(numbers[0].fact.semantic?.filters?.dateField)) {
    const count = numbers[0].fact;
    return [`${strong(`${mark ? mark(count, 'title', row) || '' : ''}${escapedFactText(canonicalGroupLabel(count, row.subject, locale))}`)}: ${strongFact(count, locale, mark)} ${locale === 'en' ? englishTasks(count) : 'görev'}${qualifierText(row.entries, locale)}.`];
  }
  const record = recordSentences({ tool: group.tool, kind: rowKind(collection, group.tool), subject: row.subject, entries: row.entries, anonymous: false, row: true }, locale, { mark });
  return role && record.length ? [`${role[0][language(locale)]}: ${record[0]}`, ...record.slice(1)] : record;
}

/** Kaydın, tek satırlık koleksiyonlarının ve zarf sayılarının cümleleri; çok satırlı koleksiyonlar dışarıda kalır. */
function groupSentences(group, { locale, layout, empty, lead = null, mark = null }) {
  // `lead`: sunucunun doğal sayım cümlesi (ör. "Ekibinizde şu anda **1** gecikmiş görev var."); başta yazılır ve zarfın
  // ölçütlü "Eşleşen N görev bulundu" cümlesinin yerine geçer (öteki zarf notları kalır).
  const sentences = lead ? [lead] : [];
  // Gösterilen satırlar her koleksiyonun bütün satırları mı (kaynak koleksiyon boyutu = gösterilen satır sayısı)?
  const rowsCovered = group.collections.size > 0 && [...group.collections.values()].every((rows) => {
    const sizes = [...rows.values()].flatMap((row) => row.entries).map(({ fact }) => fact.semantic?.row?.collectionSize).filter(Number.isSafeInteger);
    return sizes.length > 0 && sizes.every((size) => size === rows.size);
  });
  if (group.main.entries.length) sentences.push(...recordSentences(group.main, locale, { rowsCovered, mark }));
  for (const [collection, rows] of group.collections) {
    // Açıkça bildirilen tablo düzeni tek satırda da tablodur.
    if (rows.size === 1 && layout !== 'table') sentences.push(...singleRowSentences(group, collection, [...rows.values()][0], locale, mark));
  }
  // Doğal sayım cümlesi boş listenin boşluğunu da söyler: "gösterilecek kayıt yok" yinelenmez.
  sentences.push(...envelopeSentences(group.envelope, { tool: group.tool, locale, empty: empty.includes(group.evidenceId), mark,
    only: lead ? [...ENVELOPE_FIELDS].filter((field) => field !== 'totalCount' && !(field === 'complete' && empty.includes(group.evidenceId))) : null }));
  return sentences;
}

/**
 * Kanıt grubunun yalnızca zarf cümleleri (`only` verilirse yalnızca o alanların). Boş sonucun "bulunmadı"
 * cümlesi grubun BÜTÜN zarf olgularına göre karar verir; alan süzgeci anlamı değiştirmez.
 */
export function renderEnvelopeSentences(group, { locale = 'tr', empty = [], only = null, mark = null } = {}) {
  return envelopeSentences(group.envelope, { tool: group.tool, locale, empty: empty.includes(group.evidenceId), only, mark });
}

/** Grubun anlatımı yalnızca zarf sayılarından mı oluşur (kayıt cümlesi ya da tek satırlı koleksiyon yok)? */
export function envelopeOnlyGroup(group, layout = 'auto') {
  return !group.main.entries.length && [...group.collections.values()].every((rows) => rows.size > 1 || layout === 'table');
}

/** Sunucunun Markdown cümlesinin düz metni (modelin sayfası için): vurgu ve kaçış işaretleri çıkarılır. */
export function markdownPlainText(text) {
  return String(text).replace(/\*\*/g, '').replace(/\\([\\`*_{}\[\]()#+.!|<>~:/-])/g, '$1').replace(/【R\d+】/g, '').trim();
}

/** Çok satırlı koleksiyonun liste ya da tablo bloğu; ortak ölçüt yukarıdaki cümlede yoksa başta yazılır. */
const TEAM_OWNERS = Object.freeze({ null: ['Ekibinize', 'your team'], unit: ['Biriminize', 'your unit'], department: ['Bölümünüze', 'your department'],
  directorate: ['Direktörlüğünüze', 'your directorate'] });
const NATURAL_CAPTION_KEYS = new Set(['assignee', 'teamLevel', 'status', 'statuses', 'person', 'personSicil', 'dateField', 'dateFrom', 'dateTo']);

/**
 * Aşama F: tablo üstü ölçüt satırının doğal biçimi ("_Ekibinize atanmış açık işler_"). Yalnızca bütün süzgeçler bu küçük
 * kapalı kümeden geliyorsa kurulur; aksi hâlde etiketli ölçüt satırı kalır (bilgi düşmez).
 */
function naturalCaption(rows, locale) {
  // Öngörü satırlarının dönemi istenen bitiş değil, yakın teslim aralığıdır; onu etiketli ölçüt satırı söyler.
  if (rows.some((row) => row.entries.some(({ fact }) => fact.semantic?.forecast))) return null;
  const filterSets = rows.flatMap((row) => row.entries).map(({ fact }) => fact.semantic?.filters);
  const filters = filterSets.length && filterSets.every((value) => value && JSON.stringify(value) === JSON.stringify(filterSets[0])) ? filterSets[0] : null;
  if (!filters) return null;
  // "Yalnızca oluşturduklarım" süzgecinin kapalı değeri (`false`) bir koşul değildir; kilometre taşında `false` dışlamadır (koşuldur).
  const active = Object.entries(filters).filter(([key, value]) => !(value == null || value === '' || (Array.isArray(value) && !value.length) || (key === 'createdByMe' && value === false)));
  if (!active.length || active.some(([key]) => !NATURAL_CAPTION_KEYS.has(key))) return null;
  const get = (key) => active.find(([name]) => name === key)?.[1];
  const status = get('status') || get('statuses');
  const open = Array.isArray(status) && status.length === 2 && status.includes('todo') && status.includes('in_progress');
  if (status && !open) return null;
  if (get('dateField') && get('dateField') !== 'targetFinish') return null;
  const assignee = get('assignee');
  const en = locale === 'en';
  const lang = en ? 1 : 0;
  const person = assignee === 'person' && get('personSicil') != null && typeof get('person') === 'string' && get('person').trim() && get('person').trim() !== 'Seçilen kişi' ? strong(escapedFactText(get('person').trim())) : null;
  if (assignee && !['me', 'team'].includes(assignee) && !person) return null;
  const owner = assignee === 'me' ? (en ? 'assigned to you' : 'Size atanmış') : assignee === 'team' ? (en ? `assigned to ${(TEAM_OWNERS[get('teamLevel') || 'null'] || TEAM_OWNERS.null)[lang]}`
    : `${(TEAM_OWNERS[get('teamLevel') || 'null'] || TEAM_OWNERS.null)[lang]} atanmış`) : person ? (en ? `assigned to ${person}` : `${person} sorumluluğundaki`) : '';
  const from = get('dateFrom');
  const to = get('dateTo');
  const range = from && to ? (from === to ? formatDay(from, locale) : `${formatDay(from, locale)} – ${formatDay(to, locale)}`) : from ? formatDay(from, locale) : to ? formatDay(to, locale) : null;
  const window = range ? (en ? `due ${from && to && from !== to ? 'between' : from && to ? 'on' : from ? 'from' : 'until'} ${range}` : `termini ${range}${from && to && from !== to ? ' arasında' : from && !to ? ' ve sonrasında' : to && !from ? ' ve öncesinde' : ''} olan`) : '';
  if (en) return `${open ? 'Open work' : 'Work'}${owner ? ` ${owner}` : ''}${window ? ` ${window}` : ''}`;
  const head = [owner, window].filter(Boolean).join(', ');
  const text = `${head ? `${head} ` : ''}${open ? 'açık ' : ''}işler`;
  return `${text.charAt(0).toLocaleUpperCase('tr-TR')}${text.slice(1)}`;
}

function groupRowsBlock(group, collection, { locale, layout, stated = '', criteriaStated = false, mark = null }) {
  const role = ROW_ROLES[collection.split('.').at(-1)];
  const { body, criteria } = renderRows(collection, [...group.collections.get(collection).values()], { evidenceId: group.evidenceId, locale, layout, mark });
  // Aşama F: tablodan önceki doğal sayım cümlesi nüfusun bütün süzgeçlerini zaten söylediyse ölçüt satırı yinelenmez.
  const natural = criteria && !criteriaStated && !stated.includes(criteria) ? naturalCaption([...group.collections.get(collection).values()], locale) : null;
  const lead = criteria && !criteriaStated && !stated.includes(criteria) ? `_${natural || capitalize(criteria.trim().slice(1, -1))}_\n\n` : '';
  return `${role ? `**${role[1][language(locale)]}**\n\n` : ''}${lead}${body}`;
}

function joinedGroupSentences(sentences, group, lead, cite) {
  if (!cite || !lead || group.tool !== 'rota_task_search' || sentences.length < 2) return sentences.join(' ');
  return [`${sentences[0]} ${citation([group.evidenceId])}`, ...sentences.slice(1)].join(' ');
}

/** Bir kanıt grubunun liste/tablo düzenine giren koleksiyonları. */
export function narrativeRowCollections(group, layout = 'auto') {
  return [...group.collections].filter(([, rows]) => rows.size > 1 || layout === 'table').map(([collection]) => collection);
}

/**
 * Kanıt grubunun kayıt cümleleri (kanıt atfıyla); yazılacak olgu yoksa boş metin. Düzen anlatımdakiyle
 * aynıdır: açıkça istenen tabloda tek satırlı koleksiyon tablodadır, cümlelerde yinelenmez.
 */
export function renderGroupDetails(group, { locale = 'tr', empty = [], layout = 'auto', cite = true, omitMetrics = null, lead = null, criteriaStated = Boolean(lead), mark = null } = {}) {
  // Aynı kanıttan söylenmiş önermelerin ölçüleri (ör. analist cümlesindeki açık ve gecikmiş sayı) ayrıntıda yinelenmez.
  const shown = omitMetrics?.size ? { ...group, main: { ...group.main, entries: group.main.entries.filter(({ fact }) => !omitMetrics.has(fact.semantic?.metric)) } } : group;
  const sentences = groupSentences(shown, { locale, layout, empty, lead, mark });
  if (!sentences.length) return '';
  // Doğal sayım cümlesi nüfusun bütün süzgeçlerini söyler (yalnızca bunu yapabildiğinde kurulur): satırın ölçütü yinelenmez.
  const joined = joinedGroupSentences(sentences, group, lead, cite);
  const { text, criteria } = criteriaStated ? { text: withoutCriteria(joined, locale, lead, group), criteria: null } : sharedCriteria(joined, locale);
  // Ortak ölçüt satırı da süzgeçleri doğal söylenebiliyorsa doğal biçimdedir.
  const natural = criteria ? naturalCaption([{ entries: group.main.entries }, ...[...group.collections.values()].flatMap((rows) => [...rows.values()])], locale) : null;
  return `${text}${cite ? ` ${citation([group.evidenceId])}` : ''}${criteria ? `\n\n_${natural || criteria}_` : ''}`;
}

/**
 * Aynı paragrafta birden çok "(ölçüt: …)" varsa cümle içinden çıkarılır ve öğeleri birleşik tek satır olur
 * ("_Ölçüt: …_"); hiçbir öğe düşmez. Tek ölçüt yerinde kalır.
 */
function withoutCriteria(text, locale, lead = '', group = null) {
  // Aşama F: ölçütün içindeki satır projesi bilgi taşır (doğal sayım cümlesi onu söylemiyorsa): "(**X** projesi)" olarak kalır.
  const key = locale === 'en' ? 'Project: ' : 'Proje: ';
  const pattern = new RegExp(` \\(${locale === 'en' ? 'criteria' : 'ölçüt'}: ([^()]*)\\)`, 'g');
  const bare = text.replace(pattern, '');
  const entries = [...(group?.main?.entries || []), ...[...(group?.collections?.values() || [])].flatMap((rows) => [...rows.values()].flatMap((row) => row.entries))];
  const projects = [...new Set(entries.flatMap(({ fact }) => factPresentation(fact, locale).qualifierParts.filter((part) => part.key === 'project').map((part) => escapedFactText(part.value))))].sort((a, b) => b.length - a.length);
  return text.replace(pattern, (original, items) => {
    const project = projects.find((name) => items.includes(`${key}${name}`));
    if (!project && items.includes(key)) return original;
    const association = locale === 'en' ? `in the **${project}** project` : `**${project}** projesi`;
    if (!project || String(lead || '').includes(association) || bare.includes(association)) return '';
    return locale === 'en' ? ` (in the ${strong(project)} project)` : ` (${strong(project)} projesi)`;
  });
}

function sharedCriteria(text, locale) {
  const word = locale === 'en' ? 'criteria' : 'ölçüt';
  const pattern = new RegExp(` \\(${word}: ([^()]*)\\)`, 'g');
  const found = [...text.matchAll(pattern)];
  if (found.length < 2) return { text, criteria: null };
  const items = [...new Set(found.flatMap((match) => match[1].split('; ')))];
  return { text: text.replace(pattern, ''), criteria: `${capitalize(word)}: ${items.join('; ')}` };
}

/** Kanıt grubunun tek koleksiyonunu liste (`list`) ya da tablo (`table`) olarak yazar. */
export function renderGroupRows(group, collection, { locale = 'tr', layout = 'list', stated = '', criteriaStated = false, mark = null } = {}) {
  return group.collections.has(collection) ? groupRowsBlock(group, collection, { locale, layout, stated, criteriaStated, mark }) : '';
}

/**
 * Koleksiyon nüfusun yalnızca başıysa satırların hemen öncesindeki kaynaklı kapsam cümlesi; değilse boş metin.
 * @param {object|null} part Doğrulanmış kapsam (`presentation.shownPart`); başka kanıtın ya da koleksiyonun kapsamı yazılmaz.
 * @param {boolean} introduced Kaç kaydın gösterildiğini önceki cümle söyledi mi.
 */
export function shownPartLead(group, collection, part, locale = 'tr', introduced = false) {
  if (!part || part.evidenceId !== group.evidenceId || part.collection !== collection) return '';
  const entries = [...(group.collections.get(collection)?.values() || [])].flatMap((row) => row.entries);
  const text = shownPartSentence(part, { locale, introduced, totalStated: countsPopulation(group),
    groupBy: entries.find(({ fact }) => fact.semantic?.groupBy)?.fact.semantic.groupBy || null });
  return text ? `${text} ${citation([group.evidenceId])}` : '';
}

/** Kanıt grubu nüfusun kesin sayısını söylüyor mu? Kapsam cümlesi o sayımı sürdürür; sayım yoksa kendi paragrafıdır. */
export const countsPopulation = (group) => group.envelope.some((fact) => fact.field === 'totalCount');

/**
 * Aynı kaynağın sonraki cümlesini paragrafa ekler. Atıf sayıyı söyleyen ilk cümlede kalır; aynı kaynak ikinci kez yazılmaz.
 * İkisinden biri boşsa öbürü kalır.
 */
export function continueParagraph(paragraph, sentence, evidenceId) {
  const source = ` ${citation([evidenceId])}`;
  if (!paragraph || !sentence) return paragraph || sentence;
  return paragraph.endsWith(source) && sentence.endsWith(source) ? `${paragraph} ${sentence.slice(0, -source.length)}` : `${paragraph}\n\n${sentence}`;
}

/** Cümle olarak yazılan tek satırın sıradaki yeri (tablo ya da liste kurulmaz); söylenecek bir şey yoksa boş metin. */
export function tiedRowNote(group, part, locale = 'tr') {
  return part?.shown === 1 ? shownPartLead(group, part.collection, part, locale) : '';
}

/**
 * Doğrulanmış olgu seçimini Markdown anlatıma dönüştürür.
 * @param {{ evidenceId: string, fact: object }[]} items Sunucunun doğruladığı olgular (seçim sırasıyla).
 */
export function renderVerifiedNarrative(items, { locale = 'tr', layout = 'auto', operation = null, empty = [], countLead = null, shownPart = null } = {}) {
  const chosenLayout = layoutFrom(layout, operation);
  const blocks = [];
  for (const group of narrativeGroups(items)) {
    // Aşama F: nüfusun bütün süzgeçlerini söyleyebilen doğal sayım cümlesi ("Şu anda **1** gecikmiş göreviniz var.") ölçütlü
    // "Eşleşen N görev bulundu (ölçüt: …)" cümlesinin yerine geçer; söyleyemiyorsa ölçütlü cümle kalır.
    const lead = countLead?.(group) || null;
    const sentences = groupSentences(group, { locale, layout, empty, lead });
    // Doğal sayım cümlesi süzgeçleri söyler: satır cümlelerindeki ölçüt parantezi yinelenmez (satır projesi korunur).
    const joined = joinedGroupSentences(sentences, group, lead, true);
    const stated = lead ? withoutCriteria(joined, locale, lead, group) : joined;
    const collections = narrativeRowCollections(group, layout);
    const scopes = collections.map((collection) => shownPartLead(group, collection, shownPart, locale));
    const opening = sentences.length ? `${stated} ${citation([group.evidenceId])}` : '';
    // Kapsam cümlesi sayım cümlesinin devamıdır; tek satırın sıradaki yeri de satırın cümlesini sürdürür.
    const continued = countsPopulation(group) || !scopes[0];
    blocks.push(continueParagraph(opening, continued ? scopes[0] || tiedRowNote(group, shownPart, locale) : '', group.evidenceId));
    collections.forEach((collection, index) => blocks.push(...(index || !continued ? [scopes[index]] : []),
      groupRowsBlock(group, collection, { locale, layout: chosenLayout === 'prose' ? 'list' : chosenLayout, stated, criteriaStated: Boolean(lead) })));
  }
  return blocks.filter(Boolean).join('\n\n');
}
