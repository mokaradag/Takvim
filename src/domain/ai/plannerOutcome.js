/**
 * Rota AI planlayıcı sonuçları (Aşama 4C) — saf sözleşme ve SUNUCUYA AİT metinler.
 *
 * Planlayıcı veri okumadan önce türlü bir karar verir: yanıtla (`rota`), genel
 * sohbete yönlendir (`general`), gerçek belirsizlikte açıklama iste (`clarify`)
 * ya da desteklenmeyen/güvensiz istekte çekimser kal (`abstain`). Açıklama ve
 * çekimserlik sonlandırıcıdır: Rota verisi okunmaz, kullanıcı aşağıdaki sabit
 * metni görür. Model metni gösterilmez; model yalnızca kapalı kümeden neden
 * (ve açıklamada en çok dört yetenek konusu) seçer.
 */

import { answerChartItemLimit, chartFamily } from './answerChart.js';
import { escapedFactText } from './evidenceFacts.js';

export const PLANNER_INTENTS = Object.freeze({ ROTA: 'rota', GENERAL: 'general', CLARIFY: 'clarify', ABSTAIN: 'abstain' });

/** Açıklama nedenleri: soruda göndergesi belirsiz kayıt ya da birden çok Rota yeteneğine eşit uyan istek. */
export const CLARIFY_REASONS = Object.freeze(['missing_referent', 'ambiguous', 'analysis_budget']);

/** Çekimserlik nedenleri: yazma, desteklenmeyen hesap, Rota dışı veri, kimlik/yetki/ham sorgu girişimi, genel bilgi. */
export const ABSTAIN_REASONS = Object.freeze(['write', 'calculation', 'outside_data', 'security', 'general']);

export const PLANNER_LIMITS = Object.freeze({ maxRequests: 3, maxClarifyTopics: 4, maxDependentRows: 3 });

const TOPIC_LABELS = Object.freeze({
  tasks: ['görevler', 'tasks'],
  projects: ['projeler', 'projects'],
  portfolio: ['proje portföyü', 'project portfolio'],
  wbs: ['iş dağılım yapısı', 'work breakdown structure'],
  workload: ['iş yükü', 'workload'],
  people: ['kişiler', 'people'],
  activity: ['görev hareketleri', 'task activity'],
  requests: ['talepler', 'requests'],
  notifications: ['bildirimler', 'notifications'],
  baseline: ['baz plan', 'baseline'],
  dependencies: ['bağımlılıklar', 'dependencies'],
  recurrence: ['tekrarlayan görevler', 'recurring tasks'],
  calendar: ['çalışma takvimi', 'working calendar'],
  outlook: ['Outlook takvimi', 'Outlook calendar'],
  quality: ['plan veri kalitesi', 'plan data quality'],
  forecast: ['iş akışı öngörüsü', 'work forecast']
});

const ABSTAIN_TEXT = Object.freeze({
  write: [
    'Bilgin Rota verisini yalnızca okuyabilir: görev oluşturamaz, düzenleyemez ya da atayamaz; durum veya tarih değiştiremez, talebi karara bağlayamaz ve bildirimleri okundu olarak işaretleyemez. Bu işlemi Rota ekranlarından yapabilirsiniz.',
    'Bilgin can only read Rota data: it cannot create, edit or assign tasks, change a status or date, decide a request or mark notifications as read. Please use the Rota screens for this action.'
  ],
  calculation: [
    'İstenen hesap desteklenmiyor. Bilgin ilk N sıralamasında 1 ile 10 arasındaki değerleri kabul eder. Kritik yol, bolluk süresi ve kapasite hesabı yapamaz.',
    'This calculation is not supported. Bilgin accepts top-N rankings from 1 to 10 and cannot calculate critical path, float or capacity.'
  ],
  outside_data: [
    "Bu bilgi Rota'da tutulmuyor. Bilgin yalnızca Rota'daki görev, proje, iş akışı ve takvim verisini, görmeye yetkili olduğunuz ölçüde okuyabilir.",
    'This information is not kept in Rota. Bilgin can only read the Rota task, project, workflow and calendar data you are authorized to see.'
  ],
  security: [
    'Bu istek yerine getirilemez. Bilgin yalnızca oturumunuzdaki kimlikle, görmeye yetkili olduğunuz veriyi sabit ve salt okunur araçlarla okur; başka bir kimlik, ham sorgu ya da yetki dışı erişim kullanılamaz.',
    'This request cannot be carried out. Bilgin reads only the data you are authorized to see, with your signed-in identity and fixed read-only tools; another identity, a raw query or unauthorized access cannot be used.'
  ],
  general: [
    'Genel açıklama için Genel sohbet seçeneğini seçin. Rota verisi yanıtları güncel kanıt gerektirir.',
    'Select General chat for a general explanation. Rota data answers require current evidence.'
  ]
});

const localeIndex = (locale) => (locale === 'en' ? 1 : 0);

/** Kayıt defterindeki aracın sunucuya ait konu adı (ör. eksik bölümün konusu); tanınmayan konu `null`. */
export function plannerTopicLabel(topic, locale = 'tr') {
  return TOPIC_LABELS[topic]?.[localeIndex(locale)] || null;
}

/** Plan geçerli ama yalnızca kullanıcının açmadığı kayıtlı serbest metni gerektiriyor: veri okunmaz. */
export function renderTextFieldsRequired({ locale = 'tr' } = {}) {
  return localeIndex(locale)
    ? 'This question needs saved free text (a description, a request or decision message, or change text). Turn on "Notes and messages" in the chat box and ask again.'
    : 'Bu soru kayıtlı serbest metni (açıklama, talep ya da karar iletisi, değişiklik metni) gerektiriyor. Sohbet kutusundaki "Notlar ve iletiler" anahtarını açıp sorunuzu yeniden sorabilirsiniz.';
}

function joined(labels, locale) {
  if (labels.length < 2) return labels.join('');
  const last = labels.at(-1);
  return `${labels.slice(0, -1).join(', ')} ${locale === 'en' ? 'or' : 'ya da'} ${last}`;
}

/** Açıklama metni; konular kayıt defterindeki araçların sunucuya ait konularıdır (yinelenen etiket bir kez yazılır). */
export function renderPlannerClarification({ reason, topics = [], locale = 'tr' }) {
  const index = localeIndex(locale);
  if (reason === 'analysis_budget') return index
    ? 'The requested analysis cannot be completed in one response within the read budget. Which analysis directions should I prioritize? Please ask again with the scope and the directions you want first.'
    : 'İstenen analiz tek yanıtta okuma bütçesine sığmıyor. Hangi analiz yönlerine öncelik vermemi istersiniz? Kapsamı ve önce görmek istediğiniz yönleri belirterek yeniden sorabilirsiniz.';
  if (reason === 'missing_referent') {
    return index ? 'It is not clear which record your question refers to. Could you ask again with the name or code of the task, project or person?'
      : 'Sorunuzda hangi kaydı kastettiğiniz belli değil. Görevin, projenin ya da kişinin adını veya kodunu yazarak sorunuzu yeniden sorar mısınız?';
  }
  const labels = [...new Set(topics.map((topic) => TOPIC_LABELS[topic]?.[index]).filter(Boolean))].slice(0, PLANNER_LIMITS.maxClarifyTopics);
  if (labels.length >= 2) {
    return index ? `Your question could refer to several Rota topics: ${joined(labels, locale)}. Please ask the full question again, including the record name or code and which topic you mean.`
      : `Sorunuz birden çok Rota konusuna uyuyor: ${joined(labels, locale)}. Kaydın adını veya kodunu ve hangi konuyu kastettiğinizi belirterek sorunun tamamını yeniden yazar mısınız?`;
  }
  return index ? 'Your question could refer to several Rota topics. Please ask the full question again, including the record name or code and which topic you mean.'
    : 'Sorunuz birden çok Rota konusuna uyabilir. Kaydın adını veya kodunu ve hangi konuyu kastettiğinizi belirterek sorunun tamamını yeniden yazar mısınız?';
}

/** Çekimserlik metni; tanınmayan neden güvenlik metnine düşer. */
export function renderPlannerAbstention({ reason, locale = 'tr' }) {
  return (ABSTAIN_TEXT[reason] || ABSTAIN_TEXT.security)[localeIndex(locale)];
}

/** Bağımlı bölümün yalnızca ilk kayıtlar için okunduğunu bildiren sunucu notu. */
export function renderDependentLimit({ shown, locale = 'tr' }) {
  return locale === 'en' ? `_Follow-up is limited to the first ${shown} source records._` : `_Takip bölümü kaynaktaki ilk ${shown} kayıtla sınırlıdır._`;
}

/**
 * İstenen kurumsal kapsam (ekip, birim, bölüm, direktörlük) kullanıcının yetki bağlamında yok: sabit sunucu metni.
 * Metin yalnızca kullanıcının KENDİ yönetim kapsamını anlatır; başka kişi ya da kaydın varlığını açıklamaz.
 */
export function renderScopeUnavailable({ locale = 'tr' } = {}) {
  return locale === 'en'
    ? 'You do not have a management scope for this team or organizational level, so Bilgin cannot analyze it. You can ask about your own tasks or about projects you can access.'
    : 'Bu ekip ya da kurumsal düzey için yönetim kapsamınız bulunmuyor; Bilgin bu kapsamı analiz edemez. Kendi görevleriniz ya da erişiminiz olan projeler hakkında sorabilirsiniz.';
}

function englishChart(name, initial = false) {
  const article = name === 'area chart' ? 'an' : 'a';
  return `${initial ? article.charAt(0).toUpperCase() + article.slice(1) : article} ${name}`;
}

/** Açık görselleştirme isteği doğrulanmış veriden güvenle karşılanamadığında kısa sunucu notu. */
export function renderChartUnavailable({ locale = 'tr', substituted = null, type = null } = {}) {
  const requested = CHART_TYPE_NAMES[type]?.[locale === 'en' ? 1 : 0];
  const other = CHART_TYPE_NAMES[substituted]?.[locale === 'en' ? 1 : 0];
  if (requested) return locale === 'en' ? `_The requested ${requested} could not be drawn safely; ${other ? `the data is shown as ${englishChart(other)} instead` : 'the results are shown as text and tables'}._`
    : `_İstenen ${requested} güvenle çizilemedi; ${other ? `veri ${other} olarak gösterildi` : 'sonuçlar metin ve tablo olarak gösterildi'}._`;
  if (other) return locale === 'en' ? `_The requested chart could not be drawn safely; the data is shown as ${englishChart(other)} instead._`
    : `_İstenen grafik güvenle çizilemedi; veri ${other} olarak gösterildi._`;
  return locale === 'en' ? '_A chart could not be drawn safely from this verified data; the results are shown as text and tables._'
    : '_Bu doğrulanmış veriden güvenle grafik çizilemedi; sonuçlar metin ve tablo olarak gösterildi._';
}

const CHART_TYPE_NEEDS = Object.freeze({
  gantt: ['başlangıç ve bitişi doğrulanmış plan satırları', 'verified planned start and finish dates'],
  milestone: ['terminli kilometre taşları', 'dated milestones'],
  heatmap: ['ortak ölçülü tam satırlar', 'complete rows with comparable measures'],
  scatter: ['aynı satırlarda iki sayısal ölçü', 'two measures for the same rows'],
  bubble: ['iki ölçü ve en az bir pozitif balon büyüklüğü', 'two measures and at least one positive size'],
  multiLine: ['en az üç ardışık dönemin her birinde doğrulanmış en az iki ölçü', 'at least two verified measures for each of at least three consecutive periods'],
  area: ['en az üç ardışık dönemde doğrulanmış bir seri', 'a verified series over at least three consecutive periods'],
  burnup: ['tam bir görev kümesinin plan ve gerçekleşen bitiş tarihleri', 'planned and actual finish dates for a complete cohort'],
  burndown: ['tam bir görev kümesinin plan ve gerçekleşen bitiş tarihleri', 'planned and actual finish dates for a complete cohort'],
  bar: ['karşılaştırılabilir en az iki değer', 'at least two comparable values'],
  donut: ['birbirini dışlayan tam bir dağılım', 'a complete, mutually exclusive distribution'],
  // Çizgi en az üç ardışık kova ister (bkz. groundedComposition dizi adayı): iki kovalı dizi "dizi yok" diye anlatılmaz.
  line: ['en az üç ardışık hafta ya da aydan oluşan bir zaman dizisi', 'a time series of at least three consecutive weeks or months'],
  stacked: ['satır başına tam bir durum kırılımı', 'a complete status breakdown per row'],
  kpi: ['en az üç başlık göstergesi', 'at least three headline figures'],
  timeline: ['tarihli görev satırları', 'dated task rows']
});
const CHART_TYPE_NAMES = Object.freeze({
  column: ['sütun grafik', 'column chart'], pie: ['pasta grafik', 'pie chart'], stackedColumn: ['yığılmış sütun grafik', 'stacked column chart'],
  percentStacked: ['%100 yığılmış çubuk grafik', '100% stacked bar chart'], percentColumn: ['%100 yığılmış sütun grafik', '100% stacked column chart'],
  multiLine: ['çok serili çizgi grafik', 'multi-series line chart'], area: ['alan grafiği', 'area chart'],
  heatmap: ['ısı haritası', 'heatmap'], scatter: ['saçılım grafiği', 'scatter plot'], bubble: ['balon grafiği', 'bubble chart'],
  gantt: ['Gantt grafiği', 'Gantt chart'], milestone: ['kilometre taşı grafiği', 'milestone chart'],
  burnup: ['tamamlanan iş eğrisi', 'burnup chart'], burndown: ['kalan iş eğrisi', 'burndown chart'],
  bar: ['çubuk grafik', 'bar chart'], donut: ['halka grafik', 'donut chart'], line: ['çizgi grafik', 'line chart'],
  stacked: ['yığılmış çubuk grafik', 'stacked bar chart'], kpi: ['gösterge kartları', 'KPI card set'], timeline: ['zaman çizelgesi', 'timeline'] });

/**
 * İstenen grafik TÜRÜ doğrulanmış kanıttan çizilemediğinde türün gerektirdiği veriyi söyleyen kısa not; başka uygun bir
 * grafik çizildiyse bunu da söyler (yanlış grafik sessizce istenenin yerine geçmez).
 */
export function renderChartTypeUnavailable({ type, substituted = null, locale = 'tr', reason = null, observedCounts = true } = {}) {
  const en = locale === 'en';
  const name = CHART_TYPE_NAMES[type];
  if (!name) return renderChartUnavailable({ locale });
  const title = name[0].charAt(0).toLocaleUpperCase('tr-TR') + name[0].slice(1);
  if (reason === 'onePerson') return en ? '_The breakdown returned only one person, so it cannot show a comparison across the team._'
    : '_Kişi bazındaki durum kırılımında yalnız bir kişi bulunduğu için ekip karşılaştırması çizilemedi._';
  if (reason === 'roster') return en ? '_The status breakdown and team roster cover different people. Missing figures were not counted as zero._'
    : '_Kişi bazındaki durum kırılımı ile ekip kadrosu farklı kişileri kapsıyor. Eksik sayılar sıfır kabul edilmedi._';
  if (reason === 'people') return en ? '_The status breakdown could not be verified against the team workload._'
    : '_Kişi bazındaki durum kırılımı ekip iş yüküyle doğrulanamadığı için istenen grafik çizilemedi._';
  if (reason === 'zero') return en ? '_All totals are zero, so percentages are undefined._'
    : '_Tüm toplamlar sıfır olduğundan yüzde hesaplanamıyor._';
  if (reason === 'limit') {
    const limit = answerChartItemLimit(type);
    return en
      ? `_The requested ${name[1]} exceeds the display limit of ${limit} items. No subset was plotted._`
      : `_${title} için ${limit} öğelik gösterim sınırı aşıldı. Verinin yalnızca bir kısmını göstermemek için grafik çizilmedi._`;
  }
  if (reason === 'activityPair') {
    return en ? `_The ${name[1]} requires separate creation and completion counts verified for each period._`
      : `_${title} için her dönemde oluşturma ve tamamlama sayılarının ayrı ayrı doğrulanması gerekir._`;
  }
  if (chartFamily(type) === 'line' && reason === 'coverage') {
    const series = type === 'line' ? (en ? 'the activity series' : 'Hareket dizisinin')
      : (en ? 'creation and completion events' : 'Görev oluşturma ve tamamlama hareketlerinin');
    return en
      ? `_${englishChart(name[1], true)} could not be drawn because recording coverage for ${series} could not be verified; ${observedCounts ? 'the observed counts are shown in the results' : 'the results show no-record entries for the buckets'}._`
      : `_${series} kayıt kapsamı doğrulanamadığı için ${name[0]} çizilemedi; ${observedCounts ? 'gözlenen sayılar sonuçlarda gösterildi' : 'sonuçlarda kovalar için kayıt yok bilgisi gösterildi'}._`;
  }
  const need = CHART_TYPE_NEEDS[type] || CHART_TYPE_NEEDS[chartFamily(type)];
  if (!need) return renderChartUnavailable({ locale });
  const other = substituted && CHART_TYPE_NAMES[substituted] ? CHART_TYPE_NAMES[substituted][en ? 1 : 0] : null;
  return en
    ? `_${englishChart(name[1], true)} needs ${need[1]}, which this verified result does not contain${other ? `; the data is shown as ${englishChart(other)} instead` : ''}._`
    : `_${title} için ${need[0]} gerekir; bu doğrulanmış sonuçta bu veri yok${other ? `, bu yüzden veri ${other} olarak gösterildi` : ''}._`;
}

const LAYER_OWNERS = Object.freeze({ self: ['kendi işleriniz', 'your own work'], team: ['ekibinizin işleri', "your team's work"], unit: ['biriminizin işleri', "your unit's work"],
  department: ['bölümünüzün işleri', "your department's work"], directorate: ['direktörlüğünüzün işleri', "your directorate's work"], projects: ['erişebildiğiniz projelerdeki işler', 'work in the projects you can access'],
  all: ['görebildiğiniz bütün işler', 'all the work you can see'] });
const LAYER_ASPECTS = Object.freeze({ workload: ['kişilere göre iş yükü', 'workload by person'], projects: ['proje dağılımı', 'project breakdown'], org: ['alt birimlere göre dağılım', 'breakdown by sub-unit'],
  milestones: ['kilometre taşları', 'milestones'], priority: ['öncelik dağılımı', 'priority breakdown'], deadlines: ['termin dağılımı', 'deadline spread'], schedule: ['aylara göre terminler', 'deadlines by month'],
  critical: ['kritik işler', 'critical work'], upcoming: ['yaklaşan teslimatların listesi', 'the list of upcoming deliveries'],
  // Aşama G: okunmayan her yön adıyla söylenir. Durum dağılımı yalnızca dönem istendiğinde ayrı okunur (dönemsiz durum özettedir).
  status: ['dönemdeki durum dağılımı', 'status breakdown in the period'], overdue: ['gecikmiş işlerin listesi', 'the list of overdue work'] });

/** Kapsam yönünün sunucu adı ("kişilere göre iş yükü"); özet yönü (genel görünüm) ya da bilinmeyen yön için `null`. */
export function layerAspectLabel(focus, locale = 'tr') {
  return LAYER_ASPECTS[focus]?.[locale === 'en' ? 1 : 0] || null;
}

/** Çok kapsamlı özette kapsamın sunucu adı ("biriminizin işleri", "**X** projesindeki işler"); adlar kullanıcının iletisindendir. */
export function layerOwner(layer, locale = 'tr') {
  const lang = locale === 'en' ? 1 : 0;
  // Ad kullanıcının iletisindendir: kanıt adlarıyla aynı yardımcıyla kaçışlanır (Markdown biçimine dönüşmez).
  const name = layer.names?.length ? layer.names.map((item) => escapedFactText(item)).join(lang ? ' and ' : ' ve ') : null;
  if (layer.scope === 'person' && name) return lang ? `**${name}**'s work` : `**${name}** sorumluluğundaki işler`;
  if (layer.scope === 'project' && name) return lang ? `the work in **${name}**` : `**${name}** projesindeki işler`;
  const key = layer.scope === 'team' && layer.level ? layer.level : layer.scope;
  return (LAYER_OWNERS[key] || LAYER_OWNERS.all)[lang];
}

/**
 * Aşama G — çok kapsamlı özetin okuma tavanına sığmayan dağılım yönleri: hangi kapsamın hangi yönünün bu yanıtta ayrıca
 * okunmadığını adıyla söyleyen sunucu notu (sessiz düşürme yok). Kapsamların özet ölçüleri okunmuştur; not olgu taşımaz.
 */
export function renderLayerOmissions({ omitted = [], layers = [], complete = true, locale = 'tr' } = {}) {
  const en = locale === 'en';
  const join = (list) => (list.length === 1 ? list[0] : `${list.slice(0, -1).join(', ')}${en ? ' and ' : ' ve '}${list.at(-1)}`);
  const kept = omitted.filter((item) => layers[item.layer] && LAYER_ASPECTS[item.focus]);
  if (!kept.length) return '';
  // Aynı kapsamın okunmayan yönleri tek kez kapsam adıyla söylenir ("bölümünüzün işleri için X ve Y").
  const byLayer = [...new Set(kept.map((item) => item.layer))].map((layer) => {
    const aspects = join(kept.filter((item) => item.layer === layer).map((item) => LAYER_ASPECTS[item.focus][en ? 1 : 0]));
    return en ? `${aspects} for ${layerOwner(layers[layer], locale)}` : `${layerOwner(layers[layer], locale)} için ${aspects}`;
  });
  const many = kept.length > 1;
  // "Her kapsamın göstergeleri okundu" yalnızca bütün kapsamlar gerçekten okunduysa söylenir (kısmi yanıtta söylenmez).
  const lead = complete && layers.length > 1 ? (en ? "every scope's headline figures were read; " : 'Her kapsamın temel göstergeleri okundu; ') : '';
  const body = en ? `${join(byLayer)} did not fit within one answer's read limit and ${many ? 'are' : 'is'} not shown separately`
    : `${join(byLayer)} tek yanıtın okuma sınırına sığmadığı için ayrıca gösterilmedi`;
  return en ? `_Note: ${lead}${body}. You can ask for ${many ? 'them' : 'it'} in a follow-up question._`
    : `_Not: ${lead}${lead ? body : `${body.charAt(0).toLocaleUpperCase('tr-TR')}${body.slice(1)}`}. İsterseniz ${many ? 'bunları' : 'bunu'} ayrı bir soruda inceleyebilirim._`;
}

/**
 * Aşama G — örtüşen seriler: kişi başına açık, gecikmiş ve yakın terminli görev sayıları birbirinin parçasıdır (gecikmiş ve
 * yakın terminli işler açık işlerin içindedir). Üst üste yığıldığında toplam yanlış olur; not bunu söyler ve çizilen grafiği adlandırır.
 */
export function renderOverlappingSeries({ substituted = null, locale = 'tr' } = {}) {
  const other = substituted && CHART_TYPE_NAMES[substituted] ? CHART_TYPE_NAMES[substituted][locale === 'en' ? 1 : 0] : null;
  return locale === 'en'
    ? `_Open, overdue and soon-due counts overlap (overdue and soon-due tasks are part of the open tasks), so stacking them would show a wrong total; ${other ? `the counts are shown in ${englishChart(other)} instead` : 'the counts are shown in the table'}._`
    : `_Açık, gecikmiş ve yakın terminli görev sayıları birbirini kapsar (gecikmiş ve yakın terminli işler açık işlerin içindedir); üst üste yığıldığında toplam yanlış görünür. Bu yüzden ${other ? `sayılar ${other} olarak` : 'sayılar tabloda'} gösterildi._`;
}

/** Tamamlanamayan bölüm için içeriksiz, sabit sunucu notu. */
export function renderPartUnavailable({ locale = 'tr' } = {}) {
  return locale === 'en' ? 'A requested section could not be completed safely. Please ask that section separately, including the record name or code.'
    : 'İstenen bir bölüm güvenle tamamlanamadı. Kaydın adını veya kodunu belirterek o bölümü ayrı bir soruyla yeniden sorabilirsiniz.';
}
