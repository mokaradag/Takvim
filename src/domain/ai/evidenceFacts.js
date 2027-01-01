import { FACT_LABELS as LABELS, OVERDUE_NAMES, TASK_PRIORITY_NAMES, TASK_STATUS_NAMES } from './answerLabels.js';
import { englishBucketLabel } from './temporalWindow.js';
import { claimableField, evidenceSemantic } from './claimableEvidence.js';

export const FACT_LIMITS = Object.freeze({ maxFacts: 256, maxClaims: 64, maxDepth: 12, maxAnswerChars: 24000 });

const CANONICAL_FIELDS = new Set(Object.keys(LABELS).filter((key) => !['note', 'guidance', 'field'].includes(key)));

function scalar(value) {
  return value === null || typeof value === 'string' || typeof value === 'boolean'
    || (typeof value === 'number' && Number.isFinite(value));
}

function subjectName(value, inherited) {
  return [value?.title, value?.name, value?.code, value?.task?.title, value?.person?.name, value?.label]
    .find((item) => typeof item === 'string' && item.trim()) || inherited;
}

/** Alan deseni (dizi indisi yerine `*` olabilir) verilen yolu kapsıyor mu? */
export function fieldPatternCovers(pattern, path, { exact = true } = {}) {
  const expected = String(pattern).split('.');
  const actual = String(path).split('.');
  if (exact ? expected.length !== actual.length : actual.length > expected.length) return false;
  return actual.every((part, index) => expected[index] === part || (expected[index] === '*' && /^\d+$/.test(part)));
}

export function createEvidenceFacts(envelope, { prefix, subject = 'Rota', fields = null } = {}) {
  if (typeof prefix !== 'string' || !/^[a-f0-9]{16}_R\d+$/.test(prefix)) return [];
  const facts = [];
  const selected = fields ? [...new Set(fields)].filter((field) => typeof field === 'string') : null;
  const visit = (value, path, name, depth, changeField = null) => {
    if (depth > FACT_LIMITS.maxDepth || facts.length >= FACT_LIMITS.maxFacts) return;
    if (selected && !selected.some((field) => fieldPatternCovers(field, path, { exact: false }))) return;
    if (scalar(value)) {
      if (!claimableField(envelope, path, CANONICAL_FIELDS, changeField)) return;
      facts.push({ semantic: evidenceSemantic(envelope, path, value, factLabel(path), changeField), factId: `${prefix}:${path}`, subjectId: path.includes('.') ? path.slice(0, path.lastIndexOf('.')) : 'result',
        subject: name, field: path, ...(changeField ? { changeField } : {}), type: value === null ? 'null' : typeof value, value });
    } else if (Array.isArray(value)) {
      value.forEach((item, index) => visit(item, `${path}.${index}`, subjectName(item, name), depth + 1));
    } else if (value && typeof value === 'object') {
      const named = subjectName(value, null);
      for (const [key, item] of Object.entries(value)) {
        visit(item, `${path}.${key}`, named || name, depth + 1, Object.hasOwn(LABELS, value.field) ? value.field : null);
      }
    }
  };
  for (const key of ['returnedCount', 'totalCount', 'complete', 'truncated']) {
    if (scalar(envelope[key])) visit(envelope[key], key, subject, 0);
  }
  visit(envelope.data, 'data', subjectName(envelope.data, subject), 0);
  return facts;
}

export function factLabel(field, locale = 'tr') {
  const keys = String(field).split('.').filter((key) => key !== 'data' && !/^\d+$/.test(key));
  const names = keys.map((key) => LABELS[key]?.[locale === 'en' ? 1 : 0] || (locale === 'en' ? 'Value' : 'Değer'));
  return names.join(' / ');
}

export function escapedFactText(value) {
  return String(value).replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/[【】]/g, (mark) => mark === '【' ? '(' : ')')
    .replace(/([\\`*_{}\[\]()#+.!|<>~:/\-])/g, '\\$1');
}

export function renderEvidenceFact(fact, evidenceId, locale = 'tr') {
  const { value, qualifiers } = factPresentation(fact, locale);
  return `- “${escapedFactText(fact.subject)}”${qualifiers ? ` (${escapedFactText(qualifiers)})` : ''} · ${fact.changeField ? factLabel(fact.changeField, locale) + ' / ' : ''}${factLabel(fact.field, locale)}: ${escapedFactText(value)}. 【${evidenceId}】`;
}

/** Yalnızca sunucunun kanonik grup kodları yerelleştirilir; kayıt adları veri olarak kalır. */
export function canonicalGroupLabel(fact, label, locale = 'tr') {
  const { groupBy, group, series, bucket } = fact?.semantic || {};
  if (locale !== 'en') return label;
  if (series && ['week', 'month'].includes(bucket)) return englishBucketLabel(label);
  if (typeof group?.key !== 'string') return label;
  if (['status', 'priority'].includes(groupBy)) return factPresentation({ field: groupBy, value: group.key }, locale).value;
  if (groupBy === 'deadline') return { done: 'Done', overdue: 'Overdue', no_target_finish: 'No deadline', due_today: 'Due today',
    due_days_1_to_6: 'Due in 1–6 days', due_days_7_to_29: 'Due in 7–29 days', later: 'Due in 30 days or later' }[group.key] || label;
  if (groupBy === 'target_month' && group.key === 'none') return 'No deadline';
  // Aşama H: tarih dizisinin kova etiketi ve teslim ufku bantları sunucu metnidir.
  if (['date_week', 'date_month'].includes(groupBy)) return englishBucketLabel(label);
  if (groupBy === 'due_horizon') return { days_0_6: 'Next 7 days', days_7_13: 'Days 8–14', days_14_29: 'Days 15–30' }[group.key] || label;
  return label;
}

/**
 * Olgunun kullanıcıya gösterilen değeri (kanonik değerin yerelleştirilmiş adı,
 * birimi ve sekme kapsamıyla) ve sayımın nüfusunu belirleyen süzgeç
 * niteleyicileri. Metin kaçışsızdır; yazıcı kaçışı kendisi uygular.
 */
export function factPresentation(fact, locale = 'tr') {
  const leaf = fact.field.split('.').filter((part) => !/^\d+$/.test(part)).at(-1);
  const values = {
    status: { ...TASK_STATUS_NAMES },
    priority: TASK_PRIORITY_NAMES,
    sourceType: { corporate: ['Kurumsal', 'Corporate'], manual: ['Manuel', 'Manual'] },
    source: { project: ['Proje takvimi', 'Project calendar'], default: ['Varsayılan takvim', 'Default calendar'] },
    kind: { created: ['Oluşturuldu', 'Created'], updated: ['Güncellendi', 'Updated'], completed: ['Tamamlandı', 'Completed'], deleted: ['Silindi', 'Deleted'] },
    mode: { REQUEST: ['Onay talebi', 'Approval request'], NOTICE: ['Bildirim', 'Notice'] },
    state: { failed: ['Başarısız', 'Failed'], suspended: ['Bekletiliyor', 'Suspended'], pending: ['Bekliyor', 'Pending'], delivered: ['Etkin', 'Delivered'] },
    unit: { day: ['Gün', 'Days'], week: ['Hafta', 'Weeks'], month: ['Ay', 'Months'], hour: ['Saat', 'Hours'], unknown: ['Bilinmeyen birim', 'Unknown unit'] },
    level: { FULL: ['Tam erişim', 'Full access'], PARTIAL: ['Kısmi erişim', 'Partial access'], READ: ['Okuma erişimi', 'Read access'] },
    assignment: { visible: ['Görünür sorumlusu var', 'Has a visible assignee'], unassigned: ['Sorumlusuz', 'Unassigned'],
      unresolved: ['Sorumlu kaydı çözülemiyor', 'Assignee record unresolved'], undisclosed: ['Sorumlu bilgisi gösterilemiyor', 'Assignee not disclosed'] },
    readiness: { ready: ['Yeterli geçmiş var', 'Enough history'], short: ['Sınırlı; kayıtlar altı aydan kısa', 'Limited; the records cover less than six months'],
      untested: ['Sınırlı; geçmiş haftalarla sınanamadı', 'Limited; it could not be tested against past weeks'],
      skill: ['Sınırlı; geçmişte bugünkü düzeyin süreceğini varsaymaktan daha isabetli olmadı', 'Limited; in the past it was no more accurate than assuming today’s level continues'],
      coverage: ['Sınırlı; geçmişte aralık gerçekleşene göre dar kaldı', 'Limited; past ranges were too narrow'], undated: ['Sınırlı; bazı işlerin geliş ya da bitiş günü yazılı değil', 'Limited; some tasks have no arrival or completion date'],
      partial: ['Sınırlı; bazı projelerin yalnızca görebildiğiniz işleri sayılıyor', 'Limited; in some projects only the tasks you can see are counted'],
      weeks: ['Yetersiz; kayıtlar 12 haftadan kısa', 'Insufficient; the records cover less than 12 weeks'],
      inactive: ['Yetersiz; öngörünün okuduğu haftalarda günü bilinen gelen ya da biten iş yok', 'Insufficient; no dated arrivals or completions in the weeks the forecast reads'], finished: ['Yetersiz; bitiş günü bilinen 20 iş yok', 'Insufficient; fewer than 20 tasks have a completion date'],
      arrivals: ['Yetersiz; işlerin geldiği gün yazılı olmayan haftalar var', 'Insufficient; some observed weeks have no recorded arrival dates'] },
    yourRole: { requester: ['Talep eden', 'Requester'], 'decision-owner': ['Karar sahibi', 'Decision owner'], 'requester-and-decision-owner': ['Talep eden ve karar sahibi', 'Requester and decision owner'] },
    reasons: { SYSTEM_ADMIN: ['Sistem yöneticisi', 'System administrator'], CORPORATE_PROJECT_ROLE: ['Kurumsal proje rolü', 'Corporate project role'], MANUAL_OWNER: ['Manuel proje sahibi', 'Manual project owner'], MANUAL_PROJECT_LEAD: ['Proje lideri', 'Project lead'], MANUAL_GRANT: ['Proje erişim hibesi', 'Project access grant'], EXECUTIVE_SCOPE: ['Yönetim kapsamındaki çalışanın görevi', 'Task of an employee in management scope'], ASSIGNEE: ['Görev sorumlusu', 'Task assignee'], TASK_CREATOR: ['Görevi oluşturan', 'Task creator'], OTHER: ['Diğer', 'Other'] }

  };
  for (const labels of Object.values(values.reasons)) values.reasons[labels[0]] = labels;
  // Takvim aracı çalışılan günleri Türkçe adlarıyla döndürür; sayısal gün kimliği de desteklenir.
  const weekdays = [['Pazar', 'Sunday'], ['Pazartesi', 'Monday'], ['Salı', 'Tuesday'], ['Çarşamba', 'Wednesday'], ['Perşembe', 'Thursday'], ['Cuma', 'Friday'], ['Cumartesi', 'Saturday']];
  values.workingWeekdays = Object.fromEntries(weekdays.flatMap((label, index) => [[index, label], [label[0], label]]));
  values.calendarSource = { ...values.source, task: ['Görev takvimi', 'Task calendar'] };
  // Aynı durum kodu iş akışına göre farklı anlam taşır (ör. APPROVED: tarih talebinde
  // "Onaylandı", atama koordinasyonunda "Atandı"); tablo kanıtın aracından seçilir.
  const scheduleStatuses = { PENDING: ['Bekliyor', 'Pending'], ACCEPTED: ['Kabul edildi', 'Accepted'], APPROVED: ['Onaylandı', 'Approved'], REJECTED: ['Reddedildi', 'Rejected'], CANCELLED: ['Değiştirildi', 'Superseded'], STALE: ['Güncelliğini yitirdi', 'Stale'] };
  const coordinationStatuses = { PENDING: ['Onay bekliyor', 'Awaiting approval'], APPROVED: ['Atandı', 'Assigned'], REJECTED: ['Reddedildi', 'Rejected'], CANCELLED: ['İptal edildi', 'Cancelled'], STALE: ['Güncelliğini yitirdi', 'Stale'], CHANGE_REQUESTED: ['Değişiklik istendi', 'Change requested'], CANCELLATION_REQUESTED: ['Kaldırılması istendi', 'Cancellation requested'] };
  const tool = fact.semantic?.provenance?.tool;
  const statusDomain = tool === 'rota_schedule_requests' || (tool === 'rota_notifications' && fact.field.startsWith('data.scheduleRequests.')) ? 'schedule'
    : tool === 'rota_assignment_requests' || (tool === 'rota_notifications' && fact.field.startsWith('data.assignmentCoordination.')) ? 'coordination' : null;
  const workflowStatuses = statusDomain === 'schedule' ? scheduleStatuses : statusDomain === 'coordination' ? coordinationStatuses
    : { ...scheduleStatuses, ...coordinationStatuses, PENDING: ['Bekliyor', 'Pending'] };
  Object.assign(values.status, workflowStatuses);
  // Aşama H: hareket kaydı kapsamının durumu görev durumu değildir; kendi sözlüğüyle gösterilir (görev durumu etiketleri değişmez).
  if (tool === 'rota_activity_search' && /^data\.coverage\.status$/.test(fact.field)) {
    values.status = { complete: ['Kayıt tam', 'Fully recorded'], partial: ['Kayıt kısmi: başlangıcı ve tamlığı doğrulanamıyor', 'Partially recorded: start and completeness unverified'],
      none: ['Kayıt yok: sayı bilinmiyor, sıfır değil', 'No records: count unknown, not zero'] };
  }
  const semanticLeaf = fact.changeField || (leaf === 'key' ? fact.semantic?.groupBy : leaf);
  // Gecikme birimi tablosu yalnızca bağımlılık gecikmesine uygulanır; kişinin birimi (organizasyon) serbest addır.
  const lagUnit = semanticLeaf === 'unit' && fact.field.split('.').includes('lag');
  const enumValues = (semanticLeaf === 'source' && !fact.field.startsWith('data.calendar.')) || (semanticLeaf === 'unit' && !lagUnit)
    ? null : values[semanticLeaf] || (semanticLeaf === 'access' ? values.level : null);
  let value = fact.value;
  if (value === null) value = fact.semantic?.nullMeaning === 'undefined-cycle'
    ? (locale === 'en' ? 'Undefined because of a WBS cycle' : 'WBS döngüsü nedeniyle tanımsız')
    : fact.semantic?.nullMeaning === 'over-limit'
      ? (locale === 'en' ? 'Not exact: exceeds the analysis limit' : 'Kesin değil: analiz sınırını aşıyor')
      : fact.semantic?.nullMeaning === 'not-overdue' ? (locale === 'en' ? 'Not overdue' : 'Gecikmemiş')
      : fact.semantic?.nullMeaning === 'not-recorded' ? (locale === 'en' ? 'No record for this period' : 'Bu dönem için kayıt yok')
        : (locale === 'en' ? 'Not specified' : 'Belirtilmemiş');
  else if (enumValues && leaf !== 'key') value = enumValues[value]?.[locale === 'en' ? 1 : 0] || (locale === 'en' ? 'Unknown value' : 'Bilinmeyen değer');
  else if (fact.semantic?.displayValue != null) value = fact.semantic.displayValue;
  else if (typeof value === 'boolean') value = value ? (locale === 'en' ? 'Yes' : 'Evet') : (locale === 'en' ? 'No' : 'Hayır');
  else if (fact.semantic?.metric === 'task.lateProbability' && typeof value === 'number') {
    const shown = new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'tr-TR', { maximumFractionDigits: 2 });
    // Sınır değerler gösterilen iki basamağın sınırıdır; Türkçede işaret yüzde iminin önüne yazılır.
    const [bound, sign] = value >= 99.995 ? [99.99, '>'] : value < 0.005 ? [0.01, '<'] : [value, ''];
    value = `${sign}${sign && locale !== 'en' ? '%' : ''}${shown.format(bound)}`;
  }
  else if (typeof value === 'number') value = new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'tr-TR', { maximumFractionDigits: 20 }).format(value);
  else if (fact.semantic?.decimalScale != null && /^-?\d+\.\d+$/.test(String(value))) {
    const [whole, fraction] = String(value).split('.');
    value = `${new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'tr-TR').format(BigInt(whole))}${locale === 'en' ? '.' : ','}${fraction}`;
  } else if (leaf === 'key' && fact.semantic?.group) value = fact.semantic.group.label;
  else if (enumValues) value = enumValues[value]?.[locale === 'en' ? 1 : 0] || (locale === 'en' ? 'Unknown value' : 'Bilinmeyen değer');
  const language = locale === 'en' ? 1 : 0;
  // Sayımın nüfusunu belirleyen her süzgeç niteleyici olarak yazılır: farklı
  // süzgeçlerle elde edilen eşit sayılar ayırt edilebilir kalır.
  // Görev süzgecindeki proje, olgunun öznesinde (proje adı) zaten görünür; talep süzgecinin kimlikleri ayrıca yazılır.
  // Seçiciler kimlikle değil adla yazılır (proje, görev, kişi); kimlik anahtarları niteleyici değildir.
  const filterNames = { text: ['Arama metni', 'Search text'], project: ['Proje', 'Project'], task: ['Görev', 'Task'], person: ['Kişi', 'Person'],
    activityScope: ['Kapsam', 'Scope'], activityKind: ['Hareket türü', 'Event kind'],
    wbsId: ['İş dağılımı düğümü', 'WBS node'], wbs: ['İş dağılımı düğümü', 'WBS node'], baseline: ['Baz plan', 'Baseline'], tab: ['Sekme', 'Tab'], workflowStatus: ['Talep durumu', 'Request status'],
    source: ['Proje kaynağı', 'Project source'], includeEmpty: ['Görünür görevi olmayan projeler', 'Projects without visible tasks'],
    statuses: ['Durum', 'Status'], priorities: ['Öncelik', 'Priority'], deadline: ['Termin', 'Deadline'],
    dateField: ['Tarih alanı', 'Date field'], dateFrom: ['İlk tarih', 'First date'], dateTo: ['Son tarih', 'Last date'],
    assignee: ['Sorumlu', 'Assignee'], personSicil: ['Kişi', 'Person'], createdByMe: ['Oluşturduklarım', 'Created by me'], hasDescription: ['Açıklaması olan', 'With a description'], milestone: ['Kilometre taşı', 'Milestone'],
    teamLevel: ['Ekip düzeyi', 'Team level'], depth: ['Derinlik', 'Depth'] };
  const filterValues = { ...values.status, ...values.priority, overdue: OVERDUE_NAMES,
    due_today: ['Bugün', 'Today'], due_next_7_days: ['Bugün dahil yedi gün', 'Seven days including today'],
    due_next_30_days: ['Bugün dahil otuz gün', 'Thirty days including today'], no_target_finish: ['Terminsiz', 'No deadline'],
    me: ['Ben', 'Me'], person: ['Seçilen kişi', 'Selected person'], unassigned: ['Sorumlusuz', 'Unassigned'], team: ['Ekibiniz', 'Your team'],
    unit: ['Birim', 'Unit'], department: ['Müdürlük/bölüm', 'Department'], directorate: ['Direktörlük', 'Directorate'] };
  const tabValues = { pending: ['Bekleyen', 'Pending'], sent: ['Gönderilen', 'Sent'], history: ['Geçmiş', 'History'], all: ['Tümü', 'All'] };
  const filterValue = (value) => typeof value === 'boolean' ? (value ? ['Evet', 'Yes'] : ['Hayır', 'No'])[language]
    : filterValues[value]?.[language] || LABELS[value]?.[language] || (/^\d{4}-\d{2}-\d{2}$/.test(String(value)) ? value : null);
  const qualifierValue = (key, value) => {
    if (value == null || value === '' || value === 'any' || (Array.isArray(value) && !value.length)) return null;
    switch (key) {
      case 'text': return `"${String(value)}"`;
      case 'project': case 'task': case 'person': case 'wbs': case 'baseline': return String(value);
      case 'wbsId': return fact.semantic?.filters?.wbs ? null : ['Seçilen iş dağılımı düğümü', 'Selected WBS node'][language];
      case 'personSicil': return fact.semantic?.filters?.person ? null : ['Seçilen kişi', 'Selected person'][language];
      case 'activityScope': return { visible: ['Görebildiğiniz görevler', 'Your visible tasks'], mine: ['Yalnızca sizin hareketleriniz', 'Only your actions'], team: ['Yönetim kapsamınız', 'Your management scope'] }[value]?.[language] || null;
      case 'activityKind': return values.kind[value]?.[language] || null;
      case 'tab': return tabValues[value]?.[language] || null;
      case 'workflowStatus': return workflowStatuses[value]?.[language] || null;
      case 'source': return value === 'all' ? null : values.sourceType[value]?.[language] || null;
      case 'includeEmpty': return value === false ? ['Hariç', 'Excluded'][language] : null;
      case 'createdByMe': return value === true ? filterValue(true) : null;
      case 'hasDescription': return value === true ? filterValue(true) : null;
      case 'depth': return Number.isInteger(value) ? `${value} ${['düzey', value === 1 ? 'level' : 'levels'][language]}` : null;
      default: return (Array.isArray(value) ? value : [value]).map(filterValue).filter(Boolean).join(', ') || null;
    }
  };
  const qualifierParts = Object.entries(fact.semantic?.filters || {}).filter(([key]) => filterNames[key])
    .map(([key, value]) => ({ key, label: filterNames[key][language], value: qualifierValue(key, value) }))
    .filter((part) => part.value);
  if (fact.semantic?.forecast && fact.field.startsWith('data.atRisk.')) {
    const date = qualifierParts.findIndex((part) => part.key === 'dateTo');
    if (date >= 0) qualifierParts.splice(date, 1);
    qualifierParts.push({ key: 'deliveryWindow', label: language ? 'Due' : 'Termin', value: language ? 'next 14 days' : 'önümüzdeki 14 gün' });
    if (fact.semantic.forecast.partial) qualifierParts.push({ key: 'partial', label: language ? 'Scope' : 'Kapsam', value: language ? 'visible tasks only' : 'yalnız görünen işler' });
  }
  if (['actualFinish', 'createdAt'].includes(fact.semantic?.filters?.dateField) && ['project', 'assignee', 'unit', 'department'].includes(fact.semantic?.groupBy)) {
    qualifierParts.push({ key: 'historyMembership', label: locale === 'en' ? 'Grouping' : 'Gruplama', value: locale === 'en' ? 'current membership; historical membership is unavailable' : 'bugünkü üyelik; geçmişteki üyelik bilinmiyor' });
  }
  if (fact.semantic?.group?.partial || fact.semantic?.series?.partial) {
    qualifierParts.push({ key: 'partialBucket', label: locale === 'en' ? 'Coverage' : 'Kapsam', value: locale === 'en' ? 'partial period' : 'kısmi dönem' });
  }
  const qualifiers = qualifierParts.map((part) => `${part.label}: ${part.value}`).join('; ');
  if (fact.semantic?.countScope === 'selected-tab' && fact.field.startsWith('data.counts.')) value = `${value} (${locale === 'en' ? 'selected tab' : 'seçilen sekme'})`;
  const units = { hours: ['saat', 'hours'], tasks: ['görev', 'tasks'], 'unspecified-currency': ['para birimi belirtilmemiş', 'currency unspecified'],
    day: ['gün', 'days'], week: ['hafta', 'weeks'], month: ['ay', 'months'], hour: ['saat', 'hours'], unknown: ['birimi bilinmiyor', 'unit unknown'], 'unknown-lag': ['birimi bilinmiyor', 'unit unknown'] };
  if (fact.value != null && units[fact.semantic?.unit]) value = `${value} ${units[fact.semantic.unit][language]}`;
  return { value: String(value), qualifiers, qualifierParts };
}
