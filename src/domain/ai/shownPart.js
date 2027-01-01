/**
 * Tablonun ya da listenin nüfusun yalnızca başını gösterdiği yanıtın sunucu cümlesi: kaç kaydın kaçı, hangi sırayla.
 *
 * Sayılar doğrulanmış kanıtın satır sayısı ve kesin toplamıdır (requestContract.js § shownPart); sıra aracın ya da kabul
 * edilen sıralamanın kendisidir. Cümle neden ya da yorum taşımaz; nüfusun tamamı gösteriliyorsa hiç yazılmaz.
 */

/** Koleksiyonun kayıt adı: Türkçe ayrılma ve yalın biçimi, İngilizce çoğulu. Kişi ya da birim olmayan satır taşıyabilen gruplar "grup"tur. */
const TASK_RECORDS = Object.freeze(['görevden', 'görev', 'tasks']);
const PROJECT_RECORDS = Object.freeze(['projeden', 'proje', 'projects']);
const RECORDS = Object.freeze({
  tasks: TASK_RECORDS, atRisk: TASK_RECORDS, mostSlipped: TASK_RECORDS, mostConnected: TASK_RECORDS, projects: PROJECT_RECORDS, matches: PROJECT_RECORDS,
  people: Object.freeze(['kişiden', 'kişi', 'people']), groups: Object.freeze(['gruptan', 'grup', 'groups'])
});
const OTHER_RECORDS = Object.freeze(['kayıttan', 'kayıt', 'records']);

/** Ölçü ve yön → sıranın başındaki kaydın adı: Türkçe yalın biçimi, ayrılma eki ve İngilizcesi. */
const LEADERS = Object.freeze({
  'task.lateProbability|desc': ['gecikme olasılığı en yüksek olan', 'dan', 'the highest probability of being late'],
  'task.lateProbability|asc': ['gecikme olasılığı en düşük olan', 'dan', 'the lowest probability of being late'],
  'task.overdueDays|desc': ['en uzun süredir geciken', 'den', 'the longest overdue'],
  'task.targetFinish|asc': ['en erken terminli', 'den', 'the earliest deadline'],
  'task.targetFinish|desc': ['en geç terminli', 'den', 'the latest deadline'],
  'task.plannedStart|asc': ['planlanan başlangıcı en erken olan', 'dan', 'the earliest planned start'],
  'task.updatedAt|desc': ['en son güncellenen', 'den', 'the most recently updated'],
  'task.actualFinish|desc': ['gerçekleşen bitişi en geç olan', 'dan', 'the latest recorded finish'],
  'tasks.open|desc': ['açık görevi en çok olan', 'dan', 'the most open tasks'],
  'tasks.overdue|desc': ['gecikmiş görevi en çok olan', 'dan', 'the most overdue tasks'],
  'tasks.total|desc': ['görevi en çok olan', 'dan', 'the most tasks'],
  'tasks.done|desc': ['tamamlanan görevi en çok olan', 'dan', 'the most completed tasks'],
  'tasks.inProgress|desc': ['devam eden görevi en çok olan', 'dan', 'the most tasks in progress'],
  'tasks.todo|desc': ['Yapılacak durumunda görevi en çok olan', 'dan', 'the most tasks in To do'],
  'tasks.dueNext7Days|desc': ['yedi gün içinde terminli açık görevi en çok olan', 'dan', 'the most open tasks due within seven days'],
  'tasks.openWithoutTargetFinish|desc': ['termini belirtilmemiş açık görevi en çok olan', 'dan', 'the most open tasks without a deadline'],
  'tasks.open|asc': ['açık görevi en az olan', 'dan', 'the fewest open tasks'],
  'tasks.milestonesOpen|desc': ['açık kilometre taşı en çok olan', 'dan', 'the most open milestones'],
  'tasks.withPlannedHours|desc': ['plan saati girilmiş görev sayısı en çok olan', 'dan', 'the most tasks with recorded planned hours'],
  'tasks.withPlannedHours|asc': ['plan saati girilmiş görev sayısı en az olan', 'dan', 'the fewest tasks with recorded planned hours'],
  'tasks.plannedHours|desc': ['planlanan saati en çok olan', 'dan', 'the most planned hours'],
  'tasks.completionRatePercent|desc': ['tamamlanma oranı en yüksek olan', 'dan', 'the highest completion rate'],
  'tasks.completionRatePercent|asc': ['tamamlanma oranı en düşük olan', 'dan', 'the lowest completion rate'],
  'task.progressPercent|desc': ['en çok ilerleyen', 'den', 'the most progress'],
  'task.progressPercent|asc': ['en az ilerleyen', 'den', 'the least progress'],
  'task.createdAt|desc': ['en son oluşturulan', 'dan', 'the most recently created'],
  'task.actualFinish|asc': ['gerçekleşen bitişi en erken olan', 'dan', 'the earliest recorded finish'],
  'task.actualStart|asc': ['gerçekleşen başlangıcı en erken olan', 'dan', 'the earliest actual start'],
  'task.actualStart|desc': ['gerçekleşen başlangıcı en geç olan', 'dan', 'the latest actual start'],
  'task.plannedFinish|asc': ['planlanan bitişi en erken olan', 'dan', 'the earliest planned finish'],
  'task.plannedFinish|desc': ['planlanan bitişi en geç olan', 'dan', 'the latest planned finish'],
  'task.plannedStart|desc': ['planlanan başlangıcı en geç olan', 'dan', 'the latest planned start'],
  'task.updatedAt|asc': ['en önce güncellenen', 'den', 'the earliest update'],
  'task.overdueDays|asc': ['gecikmesi en kısa olan', 'dan', 'the shortest delay'],
  'tasks.total|asc': ['görevi en az olan', 'dan', 'the fewest tasks'],
  'tasks.overdue|asc': ['gecikmiş görevi en az olan', 'dan', 'the fewest overdue tasks'],
  'tasks.done|asc': ['tamamlanan görevi en az olan', 'dan', 'the fewest completed tasks'],
  'tasks.inProgress|asc': ['devam eden görevi en az olan', 'dan', 'the fewest tasks in progress'],
  'tasks.todo|asc': ['Yapılacak durumunda görevi en az olan', 'dan', 'the fewest tasks in To do'],
  'tasks.dueNext7Days|asc': ['yedi gün içinde terminli açık görevi en az olan', 'dan', 'the fewest open tasks due within seven days'],
  'tasks.openWithoutTargetFinish|asc': ['termini belirtilmemiş açık görevi en az olan', 'dan', 'the fewest open tasks without a deadline'],
  'tasks.milestonesOpen|asc': ['açık kilometre taşı en az olan', 'dan', 'the fewest open milestones'],
  'tasks.plannedHours|asc': ['planlanan saati en az olan', 'dan', 'the fewest planned hours'],
  'task.createdAt|asc': ['en önce oluşturulan', 'dan', 'the first created']
});
const GENERIC_LEADERS = Object.freeze({ desc: ['değeri en yüksek olan', 'dan', 'the highest value'], asc: ['değeri en düşük olan', 'dan', 'the lowest value'] });
const FIRST_MONTH = Object.freeze(['en erken ay', 'dan', 'the earliest month']);

const leafOf = (collection) => String(collection ?? '').split('.').at(-1);
const count = (value, locale) => new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'tr-TR').format(value);

function leaderOf(part, groupBy) {
  const { sortedBy } = part;
  if (sortedBy) return LEADERS[`${sortedBy.metric}|${sortedBy.order}`] || GENERIC_LEADERS[sortedBy.order] || null;
  // Görev özetinin grupları aracın kendi sırasıyla gelir: aylar takvim sırasında, öbürleri görev sayısına göre.
  if (leafOf(part.collection) !== 'groups') return null;
  return groupBy === 'target_month' ? FIRST_MONTH : LEADERS['tasks.total|desc'];
}

/** Sıranın nereden başladığı: "en uzun süredir gecikenden başlayarak"; sıra bilinmiyorsa boş metin. */
export function orderPhrase(part, { groupBy = null, locale = 'tr' } = {}) {
  if (part?.nullsLast) {
    const asc = part.nullsLast === 'asc';
    return locale === 'en' ? (asc ? 'by date ascending, undated tasks last' : 'by date descending, undated tasks last')
      : (asc ? 'tarihi olmayanlar sonda, artan tarih sırasıyla' : 'tarihi olmayanlar sonda, azalan tarih sırasıyla');
  }
  if (part?.sort === 'match') return locale === 'en' ? 'by exact match, then prefix, then other matches, ordered by project name within each group'
    : 'önce tam, sonra baştan, ardından diğer eşleşmeler ve her grupta proje adı sırasıyla';
  if (part?.sort === 'priority') return locale === 'en' ? 'in priority order' : 'öncelik sırasıyla';
  if (['title_asc', 'name_asc'].includes(part?.sort)) return locale === 'en' ? 'in alphabetical order' : 'ada göre alfabetik sırayla';
  const leader = part && leaderOf(part, groupBy);
  if (!leader) return '';
  return locale === 'en' ? `starting with ${leader[2]}` : `${leader[0]}${leader[1]} başlayarak`;
}

/** Son satırla aynı değerde olduğu halde listeye girmeyen kayıtların notu: sınır bir üstünlük gibi okunmaz. */
const TIED = Object.freeze({ tr: 'Son sıradakiyle aynı değerde başka kayıtlar da var.', en: 'Other records share the value of the last row.' });

const recordsOf = (part, groupBy) => (leafOf(part.collection) === 'groups' && groupBy === 'project' ? PROJECT_RECORDS : RECORDS[leafOf(part.collection)] || OTHER_RECORDS);

/**
 * @param {{ collection: string, shown: number, total: number, rest: number, sortedBy: object|null, tied?: boolean|null } | null} part
 * @param {{ groupBy?: string|null, totalStated?: boolean, introduced?: boolean, locale?: 'tr'|'en' }} [options] `totalStated`: kesin
 *   toplam hemen önceki sayım cümlesinde söylendi; `introduced`: kaç kaydın gösterildiği de söylendi, yalnızca eşitlik notu kaldı.
 * @returns {string} Kapsam bilgisi yokken boş metin.
 */
export function shownPartSentence(part, { groupBy = null, totalStated = false, introduced = false, locale = 'tr' } = {}) {
  if (!part) return '';
  const lang = locale === 'en' ? 'en' : 'tr';
  if (part.limited || part.hours || part.qualified || part.undated) {
    const tr = lang === 'tr';
    const notes = [];
    const order = orderPhrase(part, { groupBy, locale });
    if (part.undated) {
      notes.push(tr ? 'Sıralama yalnız gerçekleşen bitişi kayıtlı görevlere dayanır. Tarihi eksik görevler bu sıralamayı değiştirebilir.'
        : 'Only tasks with recorded actual finishes are ranked. Undated tasks could change this ranking.');
    }
    if (part.qualified || part.undated) {
      const size = part.total !== part.population ? part.total : null;
      const [, record, plural] = recordsOf(part, groupBy);
      const population = part.population == null ? null : count(part.population, locale);
      if (population != null) notes.push(tr ? `Toplam ${population} ${record}.` : `${population} ${plural} in total.`);
      notes.push(tr ? `Ölçüsü belirli ${size ? `${size} kayıt` : 'kayıtlar'} arasından${order ? ' ' + order : ''} ilk ${part.shown} kayıt gösteriliyor.`
        : `Showing the first ${part.shown}${size ? ` of ${size}` : ''} records with a known measurement${order ? ', ' + order : ''}.`);
      if (part.sortedBy?.metric === 'tasks.completionRatePercent') notes.push(tr ? 'Görevsiz projeler sıralamaya girmez. Sıra yuvarlanmamış oranlara dayanır.' : 'Empty projects are excluded. Ranking uses unrounded rates.');
    } else {
      notes.push(tr ? `Toplam ${count(part.total, locale)} kişi temsil ediliyor, ${order ? order + ' ' : ''}ilk ${count(part.shown, locale)} tanesi ${part.shown === 1 ? 'gösteriliyor' : 'aşağıda'}.`
        : `Showing the first ${count(part.shown, locale)} of ${count(part.total, locale)} represented people${order ? ', ' + order : ''}.`);
    }
    if (part.hours) notes.push(tr ? 'Sıra yalnız kayıtlı plan saatlerine dayanır. Eksik saatler sıfır sayılmadı.' : 'Only recorded hours are ranked. Missing hours are not zero.');
    if (part.limited) notes.push(tr ? 'Bu görünüm tüm ekibin dağılımını kanıtlamaz.' : 'This view does not establish the distribution across the entire team.');
    if (part.tied) notes.push(TIED[lang]);
    return notes.join(' ');
  }
  if (part.shown < 2 && typeof part.tied === 'boolean' && leaderOf(part, groupBy)) return leaderSentence(part, { groupBy, locale: lang });
  const sentences = [...(introduced ? [] : [scopeSentence(part, { groupBy, totalStated, locale: lang })]), ...(part.tied ? [TIED[lang]] : [])];
  return sentences.join(' ');
}

/** Yalnızca baştaki kayıt gösterildiğinde satırın ardından gelen cümle: kaç kaydın arasında hangi ölçüyle birinci olduğu. */
function leaderSentence(part, { groupBy, locale }) {
  const leader = leaderOf(part, groupBy);
  const [, record, plural] = recordsOf(part, groupBy);
  const total = count(part.total, locale);
  if (!leader) return part.tied ? (locale === 'en' ? 'Other records share this value.' : 'Aynı değerde başka kayıtlar da var.') : '';
  if (locale === 'en') return `This is ${part.tied ? 'tied for ' : ''}first among ${total} ${plural} (${leader[2]}).`;
  const scope = `${leafOf(part.collection) === 'groups' ? 'Temsil edilen' : leafOf(part.collection) === 'tasks' ? 'Bu ölçüte uyan' : 'Görebildiğiniz'} ${total} ${record} arasında ${leader[0]}`;
  return part.tied ? `${scope}${leader[1] === 'den' ? 'lerden' : 'lardan'} biri budur; aynı değerde başka kayıtlar da var.` : `${scope} ${record} budur.`;
}

function scopeSentence(part, { groupBy, totalStated, locale }) {
  const [records, , plural] = recordsOf(part, groupBy);
  const order = orderPhrase(part, { groupBy, locale });
  const [shown, total, rest] = [part.shown, part.total, part.rest].map((value) => count(value, locale));
  const tasks = leafOf(part.collection) === 'tasks';
  if (locale === 'en') {
    const tail = order ? `, ${order}` : '';
    if (part.rest) return `Of ${total} ${plural}, the first ${shown} are listed separately${tail}; the remaining ${rest} share one row.`;
    const scope = totalStated ? '' : ` of ${total} ${tasks ? 'matching ' : ''}${plural}`;
    if (part.shown === 1) return `Showing the first ${shown}${scope || ' record'}${tail}.`;
    return `The first ${shown}${scope} are listed below${tail}.`;
  }
  const lead = order ? `${order} ` : '';
  if (part.rest) return `Toplam ${total} ${records}, ${lead}ilk ${shown} tanesi ayrı ayrı, kalan ${rest} tanesi tek satırda birlikte veriliyor.`;
  const scope = totalStated ? 'Bu kayıtlardan' : `${tasks ? 'Bu ölçüte uyan' : 'Toplam'} ${total} ${records},`;
  if (part.shown === 1) return `${scope} ${lead}ilk ${shown} tanesi gösteriliyor.`;
  if (totalStated) return `Aşağıda ${lead}ilk ${shown} tanesi yer alıyor.`;
  return `${scope} ${lead}ilk ${shown} tanesi aşağıda.`;
}
