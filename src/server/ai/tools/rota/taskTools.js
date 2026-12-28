import 'server-only';
import { canonicalActualId } from '../../../../domain/identity/actualId.js';
import { searchCorporateDirectory } from '../../../directory/directorySearch.js';
import { CLARIFICATION_LIMITS } from '../../../../domain/ai/clarification.js';
import { METRIC_DEFINITIONS } from '../../../../domain/ai/metricDefinitions.js';
import { describeRecurrenceRule } from '../../../../scheduling/recurrence/index.js';
import { TOOL_LIMITS } from '../toolLimits.js';
import { invalidArguments, TOOL_ERROR_CODES, ToolError } from '../toolErrors.js';
import { describeTaskScope, projectAccess } from './rotaScope.js';
import { readTaskDetail, readTaskFacts, readTaskNotes, readWbsSelector, TASK_NOTE_CHARS, TEAM_ROSTER_LIMIT } from './rotaToolStore.js';
import { buildCardPopulation, cardAssignmentsFor } from './cardPopulation.js';
import { suffixedText } from '../toolResultText.js';
import { orderRows } from './rowOrder.js';
import {
  accessExplanation,
  CURSOR_PROPERTY,
  DATE_PROPERTY,
  dataText,
  ID_PROPERTY,
  LIMIT_PROPERTY,
  effectivePageSize,
  notFound,
  PERSON_SICIL_PROPERTY,
  projectIndex,
  projectRef,
  requireVisibleProject,
  searchedScope,
  taskItem
} from './rotaToolSupport.js';
import { bucketKey, bucketLabel, seriesBuckets } from '../../../../domain/ai/temporalWindow.js';
import {
  addDays,
  assignmentState,
  assigneeView,
  coarseTargetRange,
  DATE_FIELDS,
  dateFieldValue,
  DEADLINE_FILTERS,
  DUE_MONTH_DAYS,
  DUE_SOON_DAYS,
  filtersOpenOnly,
  foldText,
  HISTORY_DATE_FIELDS,
  hoursCoverage,
  isDueWithin,
  isOverdue,
  matchesTaskFilters,
  normalizeTaskFilters,
  overdueAging,
  overdueDays,
  paginate,
  priorityLabel,
  sortFacts,
  statusLabelOf,
  statusTotals,
  TASK_PRIORITIES,
  TASK_SORTS,
  TASK_STATUSES,
  TEAM_LEVELS
} from './taskFacts.js';

/* ── Ortak görev süzgeci şeması ───────────────────────────── */

const FILTER_PROPERTIES = Object.freeze({
  text: { type: 'string', minLength: 1, maxLength: 120, description: 'Görev adı ya da etiketinde geçen metin. Büyük/küçük harf duyarsızdır; Rota aramasıyla aynı Türkçe harmanlama kullanılır, bu yüzden Türkçe karakterleri doğru yazın (ş, ı, ğ, ç, ö, ü).' },
  projectId: ID_PROPERTY('Yalnızca bu proje (rota_project_search ile bulunan kimlik).'),
  wbsId: ID_PROPERTY('Yalnızca bu iş dağılım düğümüne DOĞRUDAN bağlı görevler (rota_wbs_inspect ile bulunan kimlik).'),
  status: {
    type: 'array', maxItems: 3, uniqueItems: true,
    items: { type: 'string', enum: [...TASK_STATUSES] },
    description: 'Durum: todo = Yapılacak, in_progress = Devam ediyor, done = Tamamlandı.'
  },
  priority: {
    type: 'array', maxItems: 4, uniqueItems: true,
    items: { type: 'string', enum: [...TASK_PRIORITIES] },
    description: 'Öncelik: critical, high, medium, low.'
  },
  deadline: {
    type: 'string', enum: [...DEADLINE_FILTERS],
    description: 'Termine göre: overdue = gecikmiş (tamamlanmamış ve termini bugünden önce), due_today = termini bugün, due_next_7_days / due_next_30_days = termini bugün dahil 7/30 gün içinde, no_target_finish = termini olmayan açık görev. Yalnızca tamamlanmamış görevler.'
  },
  dateField: {
    type: 'string', enum: [...DATE_FIELDS],
    description: 'dateFrom/dateTo aralığının uygulanacağı alan: targetFinish = termin, calendarDate = takvim günü (termin, yoksa planlanan bitiş), plannedStart, plannedFinish, actualStart, actualFinish (tamamlanma), createdAt (oluşturulma). Varsayılan targetFinish.'
  },
  dateFrom: DATE_PROPERTY('Aralık başlangıcı (YYYY-MM-DD, dahil).'),
  dateTo: DATE_PROPERTY('Aralık bitişi (YYYY-MM-DD, dahil).'),
  assignee: {
    type: 'string', enum: ['any', 'me', 'unassigned', 'team'],
    description: 'me = kullanıcının kendisinin sorumlu olduğu görevler, unassigned = sorumlusu olmayan görevler, team = yönetim kapsamınızdaki çalışanların (ekibinizin) görevleri (yalnızca yöneticiler).'
  },
  teamLevel: {
    type: 'string', enum: Object.keys(TEAM_LEVELS),
    description: 'Yalnızca assignee team ile: ekibin kurumsal düzeyi (unit = birim, department = müdürlük/bölüm, directorate = direktörlük). Verilmezse bütün yönetim kapsamı.'
  },
  personSicil: PERSON_SICIL_PROPERTY,
  createdByMe: { type: 'boolean', description: 'Yalnızca kullanıcının oluşturduğu görevler.' },
  milestone: { type: 'boolean', description: 'true = yalnızca kilometre taşları, false = kilometre taşı olmayanlar.' },
  hasDescription: { type: 'boolean', description: 'true = yalnızca açıklaması olan görevler (yalnızca textFields description ile).' }
});

function sqlAssigneeMode(filters) {
  return filters.assignee === 'person' ? 'person' : filters.assignee;
}

/** Yetkili ve kaba süzgeçle daraltılmış görev olguları; sınır aşılırsa "çok büyük". */
/**
 * Ekip kapsamı sunucunun yetki bağlamından gelir: yönetim kapsamı (MR_V_ExecutiveScope) olmayan kullanıcı için
 * kapsam yoktur ve okuma yapılmadan reddedilir. Model kapsam veremez; yalnızca istenen kapsamı bildirir.
 */
export async function requireTeamScope(call, filters) {
  if (filters.assignee !== 'team') return;
  const { auth } = await call.authorization();
  const denied = () => new ToolError(TOOL_ERROR_CODES.UNSUPPORTED_SCOPE, {
    message: 'Ekip kapsamı yalnızca yönetim kapsamı olan kullanıcılara açıktır.', details: ['$.assignee:team']
  });
  // İstenen kurumsal düzeyde yönetim ilişkisi yoksa görev SQL'i aynı kapalı reddi verir ("0 görev" yanıltıcı olurdu).
  if (!auth?.isExecutive) throw denied();
}

/**
 * `historyBasis`: tarih süzgeci SQL'de kalır; yalnızca aynı nüfusun tarihi bulunmayan tamamlanmış görevleri de
 * tamlık ve son yetki denetimi için alınır. Eski tarihli ilgisiz görevler okuma sınırını tüketmez.
 */
async function loadFilteredFacts(call, scope, filters, { withAssignees = false, rosterRows = 0, historyBasis = false } = {}) {
  await requireTeamScope(call, filters);
  if (filters.wbsId) {
    const node = await call.sql((executor) => readWbsSelector(executor, scope, { projectId: filters.projectId, wbsId: filters.wbsId }));
    if (!node) throw notFound();
    filters.projectId = String(node.ProjectId).toLowerCase();
    filters.project = dataText(node.ProjectName, 120);
    filters.wbs = [node.Code, node.Name].filter(Boolean).map((text) => dataText(text, 120)).join(' · ');
  }
  if (filters.projectId) {
    await requireVisibleProject(scope, filters.projectId, call);
    call.noteProjects?.([filters.projectId]);
  }
  const range = coarseTargetRange(filters, call.today);
  const readFacts = (includeUndated) => call.sql((executor) => readTaskFacts(executor, scope, {
    projectId: filters.projectId,
    taskIds: call.taskIds || [],
    wbsId: filters.wbsId,
    text: filters.text,
    openOnly: filtersOpenOnly(filters),
    targetFrom: range.from,
    targetTo: range.to,
    statuses: filters.statuses,
    priorities: filters.priorities,
    milestone: filters.milestone,
    deadline: filters.deadline,
    dateField: filters.dateField,
    dateFrom: filters.dateFrom,
    dateTo: filters.dateTo,
    includeUndated,
    hasDescription: filters.hasDescription,
    today: call.today,
    createdByMe: filters.createdByMe,
    assigneeMode: sqlAssigneeMode(filters),
    personSicil: filters.personSicil,
    teamLevel: filters.assignee === 'team' && filters.teamLevel ? TEAM_LEVELS[filters.teamLevel] : null,
    withAssignees: withAssignees || filters.assignee === 'person',
    maxRows: TOOL_LIMITS.maxAnalyzedTasks,
    rosterRows
  }));
  // Tarihi kayıtlı olmayan tamamlanmış görevler dar dönem okumasının satır sınırını tüketirse (SQL hazırlama sınırı ya da
  // kesiklik) dönem sonucu yine kullanılabilir: okuma onlarsız, AYNI sınırla bir kez yinelenir ve sayıları sıfır değil
  // BİLİNMİYOR (`null`) bildirilir. Dönemin kendisi sınırı aşıyorsa yineleme de aşar ve sonuç eskisi gibi "çok büyük" döner.
  const tooLarge = (error) => error instanceof ToolError && error.code === TOOL_ERROR_CODES.RESULT_TOO_LARGE;
  let undatedKnown = historyBasis;
  let result = await readFacts(historyBasis).catch((error) => { if (historyBasis && tooLarge(error)) return null; throw error; });
  if (historyBasis && (!result || result.truncated)) {
    result = await readFacts(false);
    undatedKnown = false;
  }
  if (result.truncated) throw new ToolError(TOOL_ERROR_CODES.RESULT_TOO_LARGE);
  const facts = result.facts.filter((fact) => matchesTaskFilters(fact, filters, {
    today: call.today, assignees: result.assignees, sicil: call.sicil
  }));
  // Aynı nüfusun (tarih aralığı dışındaki bütün koşullar) tarihi kayıtlı olmayan tamamlanmış görevleri.
  const undated = undatedKnown ? result.facts.filter((fact) => fact.status === 'done' && !dateFieldValue(fact, filters.dateField)
    && matchesTaskFilters(fact, { ...filters, dateField: null, dateFrom: null, dateTo: null }, { today: call.today, assignees: result.assignees, sicil: call.sicil })) : [];
  // Toplamlar sonuçta listelenmeyen görevlere de dayanır: sayılan nüfus son yetki
  // denetiminde yeniden doğrulanmak üzere (modele gitmeden) kaydedilir.
  call.notePopulation?.([...facts, ...undated].map((fact) => ({ taskId: fact.id, projectId: fact.projectId, identityBase: fact.identityBase,
    identitySicils: (result.assignees.get(fact.id) || []).filter(person => person.identityVisible && person.sicil != null).map(person => person.sicil) })));
  const projects = projectIndex(result.projects);
  if (filters.projectId) filters.project = projects.get(filters.projectId)?.name || filters.project || 'Seçilen proje';
  if (filters.personSicil != null) {
    const person = [...result.assignees.values()].flat().find((person) => person.sicil === filters.personSicil);
    const resolved = person?.name || (await call.sql((executor) => searchCorporateDirectory({ query: String(filters.personSicil) }, executor, { rateScope: 'ai' })))
      .items.find((person) => person.sicil === filters.personSicil)?.name;
    filters.person = resolved && resolved !== String(filters.personSicil) ? dataText(resolved, 120) : 'Seçilen kişi';
  }
  // ICE-2: tarihi kayıtlı olmayan tamamlanmış görevlerin kendisi de (yalnızca canlı kart nüfusu için) döner; sayı ile aynı dizidir.
  return { facts, projects, assignees: result.assignees, roster: result.roster || null, ...(historyBasis ? { undatedDone: undatedKnown ? undated.length : null, undatedFacts: undatedKnown ? undated : null } : {}) };
}

function filterHighlights(filters) {
  const highlights = [];
  if (filters.statuses.length) highlights.push(`Durum: ${filters.statuses.map(statusLabelOf).join(', ')}`);
  if (filters.priorities.length) highlights.push(`Öncelik: ${filters.priorities.map(priorityLabel).join(', ')}`);
  if (filters.deadline) {
    highlights.push({
      overdue: 'Gecikmiş görevler',
      due_today: 'Termini bugün',
      due_next_7_days: 'Termini 7 gün içinde',
      due_next_30_days: 'Termini 30 gün içinde',
      no_target_finish: 'Termini olmayan'
    }[filters.deadline]);
  }
  if (filters.assignee === 'me') highlights.push('Sorumlusu olduğunuz');
  if (filters.assignee === 'unassigned') highlights.push('Sorumlusuz');
  if (filters.createdByMe) highlights.push('Oluşturduğunuz');
  if (filters.text) highlights.push(`Metin: ${dataText(filters.text, 40)}`);
  const dateLabels = { targetFinish: 'Termin', calendarDate: 'Takvim günü', plannedStart: 'Planlanan başlangıç',
    plannedFinish: 'Planlanan bitiş', actualStart: 'Gerçekleşen başlangıç', actualFinish: 'Gerçekleşen bitiş', createdAt: 'Oluşturulma' };
  if (dateLabels[filters.dateField]) highlights.push(`${dateLabels[filters.dateField]}: ${filters.dateFrom || '…'} – ${filters.dateTo || '…'}`);
  return highlights.slice(0, 4);
}

function projectEntity(scope, filters, projects) {
  if (!filters.projectId) return null;
  const project = projects.get(filters.projectId);
  return { type: 'project', id: filters.projectId, name: project?.name || null };
}

/* ── rota_task_search ─────────────────────────────────────── */

/** Görev satırlarının aracın kendi sıraları dışında sıralanabildiği ölçüler. */
const taskOrders = (today) => ({
  'task.targetFinish': (fact) => fact.targetFinish || null,
  'task.plannedStart': (fact) => fact.plannedStart || null,
  'task.plannedFinish': (fact) => fact.plannedFinish || null,
  'task.actualStart': (fact) => fact.actualStart || null,
  'task.actualFinish': (fact) => fact.actualFinish || null,
  'task.progressPercent': (fact) => fact.progress ?? null,
  'task.createdAt': (fact) => fact.createdAt || null,
  'task.updatedAt': (fact) => fact.updatedAt || null,
  'task.overdueDays': (fact) => (isOverdue(fact, today) ? overdueDays(fact, today) : null)
});

/** Grup satırlarının sıralanabildiği ölçüler. */
const GROUP_ORDERS = Object.freeze({
  'tasks.total': (group) => group.count,
  'tasks.open': (group) => group.open,
  'tasks.overdue': (group) => group.overdue,
  'tasks.done': (group) => group.done
});

const taskSearch = {
  name: 'rota_task_search',
  version: 1,
  topic: 'tasks',
  evidenceKind: 'task-list',
  rowOrders: Object.keys(taskOrders(null)),
  authorization: 'Görev görünürlüğü (anlık görüntüyle aynı): FULL/READ projede bütün görevler, kısmi projede yalnızca yetkili görevler.',
  description: 'Kullanıcının görmeye yetkili olduğu görevleri süzgeçlerle arar. Tek olgu okumasından sıralı ve sayfalı liste ile süzgece uyan KESİN toplam sayıyı döndürür. Sayı sorularında totalCount kullanın; liste yalnızca bir sayfadır.',
  parameters: {
    type: 'object',
    additionalProperties: false,
    properties: {
      ...FILTER_PROPERTIES,
      sort: {
        type: 'string', enum: [...TASK_SORTS],
        description: 'Sıralama: target_finish_asc (varsayılan; gecikme süzgecinde overdue_days_desc), target_finish_desc, overdue_days_desc, priority, planned_start_asc, updated_desc, title_asc, actual_finish_desc.'
      },
      limit: LIMIT_PROPERTY(50, 20),
      cursor: CURSOR_PROPERTY
    }
  },
  async handler(args, call) {
    const filters = normalizeTaskFilters(args);
    // Açıklama metni ve "açıklaması olan" süzgeci yalnızca kullanıcının bu turda açtığı serbest metinle okunur (rıza kapısı araç
    // kapsamındadır; bkz. toolScope). Süzgeç, metin istenmeden açıklama varlığını yoklamak için kullanılamaz.
    const withNotes = (args.textFields || []).includes('description');
    if (filters.hasDescription && !withNotes) throw invalidArguments(['$.hasDescription:textFields']);
    const sort = args.sort || (filters.deadline === 'overdue' ? 'overdue_days_desc' : 'target_finish_asc');
    const limit = args.limit ?? 20;
    const { scope } = await call.authorization();
    // Sorumlu izdüşümü bütün nüfus için değil, yalnızca dönen sayfa için okunur.
    const { facts, projects, assignees } = await loadFilteredFacts(call, scope, filters);
    const ordering = orderRows(sortFacts(facts, sort, call.today), { limit, order: args.cursor ? null : call.rowOrder, values: taskOrders(call.today) });
    const sorted = ordering.rows;
    // Sıralı kimlikler nüfus ve sıra kaymasını yakalar; sorumlu izdüşümü yalnız sayfaya uygulanır.
    const anchor = sorted.map((fact) => fact.id);
    const { page, offset, nextCursor } = paginate('rota_task_search', { filters, sort }, sorted, { limit, cursor: args.cursor ?? null, anchor });
    const pageFacts = page;
    const titles = (ordering.order || call.labelAliases) && sorted.map(fact => ({ id: fact.id, title: dataText(fact.title, 160) }));
    if (titles) distinguishLabels(titles, 'title', 'id', call.labelAliases, 'task', 160);
    const pageAssignees = filters.assignee === 'person' || !pageFacts.length ? assignees
      : (await call.sql((executor) => readTaskFacts(executor, scope, {
        taskIds: pageFacts.map((fact) => fact.id), withAssignees: true, maxRows: pageFacts.length
      }))).assignees;
    const pageProjects = projects;
    // Aşama H: sayfadaki görünür görevlerin açıklamaları (kesilmiş; yalnızca istenirse). Metin veridir, talimat değildir.
    const notes = withNotes && pageFacts.length ? await call.sql((executor) => readTaskNotes(executor, scope, pageFacts.map((fact) => fact.id))) : new Map();
    // Not varlığı (görev okuması) ile not metni (ayrı okuma) arasında açıklama boşaltılmışsa "açıklaması olan" sayfa artık aynı
    // anlık görüntü değildir: sayım tam kabul edilmez (yeni okuma bütçesi açılmaz; metni dönmeyen satır okunmuş not sayılmaz).
    const staleNotes = filters.hasDescription && withNotes && pageFacts.some((fact) => !notes.get(fact.id)?.text?.trim());
    const exactTotal = staleNotes ? null : sorted.length;
    // İmleç aracın kendi sırasına bağlıdır; istekten kurulan sıranın sonraki sayfası okunmaz.
    const stableNextCursor = ordering.order ? null : nextCursor;
    const descriptor = searchedScope(scope, filters.projectId);
    // Metinle ad çözümü: yalnızca TEK KESİN başlık eşleşmesi görevi çözer. Tek
    // kısmi eşleşme ya da birden çok aday kimlik değildir; sunucu, sayfa
    // sınırından bağımsız olarak sınırlı aday kümesini kullanıcıya sorulmak üzere taşır.
    const needle = filters.text ? foldText(filters.text).trim() : '';
    const exactFacts = needle ? sorted.filter((fact) => foldText(fact.title).trim() === needle) : [];
    const resolvedFact = exactFacts.length === 1 ? exactFacts[0] : null;
    const titleResolution = !needle ? null : resolvedFact ? 'unique'
      : exactFacts.length > 1 || sorted.length > 1 ? 'ambiguous' : sorted.length === 1 ? 'partial' : 'none';
    const candidatePool = titleResolution === 'ambiguous' ? (exactFacts.length > 1 ? exactFacts : sorted) : titleResolution === 'partial' ? sorted : [];
    // Adayların hepsi tek bir tekrar serisinin şablonu ve yinelemeleriyse ad, seri olarak tektir (seri incelemesinin seçicisi).
    const seriesRoots = new Set(candidatePool.map((fact) => (fact.recurrenceRule ? fact.id : fact.recurrenceParentId || null)));
    const seriesTemplate = titleResolution === 'ambiguous' && seriesRoots.size === 1 && !seriesRoots.has(null)
      ? sorted.find((fact) => seriesRoots.has(fact.id) && fact.recurrenceRule) || null : null;
    const candidates = candidatePool.slice(0, CLARIFICATION_LIMITS.maxCandidates).map((fact) => ({
      taskId: fact.id,
      title: dataText(fact.title, 160),
      project: projectRef(projects.get(fact.projectId), fact.projectId),
      status: fact.status,
      statusLabel: statusLabelOf(fact.status),
      ...(fact.targetFinish ? { targetFinish: fact.targetFinish } : {})
    }));
    const rankSort = { target_finish_asc: ['targetFinish', 'asc'], target_finish_desc: ['targetFinish', 'desc'],
      planned_start_asc: ['plannedStart', 'asc'], updated_desc: ['updatedAt', 'desc'], overdue_days_desc: ['overdueDays', 'desc'],
      actual_finish_desc: ['actualFinish', 'desc'] }[sort];
    const next = sorted[page.length];
    const nextValue = next && rankSort ? (rankSort[0] === 'overdueDays'
      ? (isOverdue(next, call.today) ? overdueDays(next, call.today) : null) : next[rankSort[0]] ?? null) : null;
    // Yalnızca canlı kart için; model zarfına ve kalıcı kanıta eklenmez.
    const cardAssignments = cardAssignmentsFor(pageFacts, pageAssignees);
    return {
      cardAssignments,
      ...(ordering.order ? { rowOrder: ordering.order, ...ordering.boundary(page, 'tasks') } : {}),
      ...(!ordering.order && rankSort && offset === 0 && next ? { rankingBoundary: {
        collection: 'tasks', metric: `task.${rankSort[0]}`, order: rankSort[1], returnedCount: page.length, nextValue
      } } : {}),
      data: {
        ...(filters.projectId ? { project: projectRef(projects.get(filters.projectId), filters.projectId) } : {}),
        tasks: pageFacts.map((fact, index) => ({
          ...taskItem(fact, { projects: pageProjects, assignees: pageAssignees, today: call.today }),
          ...(titles ? { title: titles[offset + index].title } : {}),
          // Depoda kod noktası sınırı uygulanır; temizleme, çift birimli Unicode karakterlerini yeniden kesmez.
          ...(withNotes ? { description: notes.has(fact.id) ? dataText(notes.get(fact.id).text, TASK_NOTE_CHARS * 2) : null, ...(notes.get(fact.id)?.clipped ? { descriptionClipped: true } : {}) } : {}),
          ...(needle ? { exactTitleMatch: foldText(fact.title).trim() === needle } : {})
        })),
        ...(titleResolution ? {
          titleResolution,
          ...(resolvedFact ? { resolvedTask: { taskId: resolvedFact.id, title: dataText(resolvedFact.title, 160) } } : {}),
          ...(candidates.length ? { candidates, ...(candidatePool.length > candidates.length ? { candidatesTruncated: true } : {}) } : {}),
          ...(seriesTemplate ? { resolvedSeries: { taskId: seriesTemplate.id, title: dataText(seriesTemplate.title, 160), exact: exactFacts.length === candidatePool.length } } : {}),
          ...(titleResolution === 'ambiguous' ? { guidance: 'Arama metni tek bir görevi belirlemiyor. Ayrıntı gerekiyorsa {"kind":"clarification","evidence":"<kanıt>"} ile kullanıcıya sorun; adayları sunucu gösterir. Tahmin etmeyin.' } : {}),
          ...(titleResolution === 'partial' ? { guidance: 'Arama metni yalnızca bir görevin adına kısmen uyuyor; görev kesin olarak belirlenmedi. Ayrıntısı gerekiyorsa {"kind":"clarification","evidence":"<kanıt>"} ile kullanıcıdan onay isteyin.' } : {})
        } : {}),
        // Sıra istekten kurulduysa aracın sıra adı satırları tanımlamaz.
        ...(ordering.order ? {} : { sort }),
        filters
      },
      scope: descriptor,
      // Koleksiyon tamlığı sayfalamadan gelir: kesilen not metni satırda `descriptionClipped` ile bildirilir, görev listesini eksik yapmaz.
      complete: offset + page.length >= sorted.length && !staleNotes,
      truncated: !stableNextCursor && offset + page.length < sorted.length,
      returnedCount: pageFacts.length,
      totalCount: exactTotal,
      nextCursor: stableNextCursor,
      evidence: {
        label: exactTotal == null ? `Görev listesi · ${pageFacts.length} görev gösterildi` : `Görev listesi · ${exactTotal} görev`,
        entity: projectEntity(scope, filters, projects),
        highlights: filterHighlights(filters)
      }
    };
  }
};

/* ── rota_task_detail ─────────────────────────────────────── */

function recurrenceView(fact, row) {
  if (fact.recurrenceRule) {
    return { role: 'series-template', rule: dataText(fact.recurrenceRule, 200), ruleDescription: describeRecurrenceRule(fact.recurrenceRule) };
  }
  if (fact.recurrenceParentId) {
    const seriesTitle = row.ParentTitle ? dataText(row.ParentTitle, 160) : null;
    return {
      role: 'occurrence',
      ...(seriesTitle ? { seriesTaskId: fact.recurrenceParentId, seriesTitle } : {}),
      occurrenceDate: fact.recurrenceOccurrenceDate
    };
  }
  return null;
}

const taskDetail = {
  name: 'rota_task_detail',
  version: 1,
  topic: 'tasks',
  evidenceKind: 'task-detail',
  authorization: 'Görev görünür değilse "bulunamadı" (var olmayan görevle aynı). Oluşturan ve eş sorumlu kimliği anlık görüntüyle aynı kuralla gösterilir.',
  description: 'Tek bir görevin ayrıntısı: açıklama, proje ve iş dağılım yolu, durum, öncelik, planlanan/termin/gerçekleşen tarihler, ilerleme, saat ve bütçe alanları, tekrar bilgisi, sorumlular ve (tam erişimde) bağımlılık sayıları.',
  parameters: {
    type: 'object',
    additionalProperties: false,
    required: ['taskId'],
    properties: {
      taskId: ID_PROPERTY('Görev kimliği (rota_task_search sonucundaki taskId).')
    }
  },
  async handler(args, call) {
    const { scope } = await call.authorization();
    const detail = await call.sql((executor) => readTaskDetail(executor, scope, args.taskId));
    if (!detail.fact) throw notFound();
    const { fact, row } = detail;
    // Açıklama yalnızca istendiğinde modele gider; kısaltma bilgisi de yalnızca o zaman taşınır.
    const descriptionClipped = Boolean(row.DescriptionClipped) && (args.textFields || []).includes('description');
    const access = projectAccess(scope, fact.projectId)
      || (scope.isAdmin ? { accessLevel: fact.accessLevel, readGrant: false, reasons: [] } : null);
    const creatorVisible = row.VisibleCreatedBySicil != null;
    const wbsPathIssue = detail.wbsChain.find((node) => node.PathIssue)?.PathIssue || (detail.wbsChain[0]?.ParentWbsId ? 'depth' : null);
    const wbsPathTruncated = Boolean(wbsPathIssue);
    const task = {
      taskId: fact.id,
      title: dataText(fact.title, 300),
      ...(fact.keyword ? { keyword: dataText(fact.keyword, 80) } : {}),
      description: dataText(row.Description, 1600),
      ...(descriptionClipped ? { descriptionClipped: true } : {}),
      project: projectRef({ projectId: fact.projectId, name: dataText(row.ProjectName, 160), code: row.ProjectCode ? dataText(row.ProjectCode, 60) : null }),
      wbsPath: detail.wbsChain.map((node) => dataText(node.Name, 120)),
      wbsNodes: detail.wbsChain.map((node) => ({ id: canonicalActualId(node.WbsId), parentId: canonicalActualId(node.ParentWbsId) })),
      ...(wbsPathTruncated ? { wbsPathTruncated: true, wbsPathIssue } : {}),
      status: fact.status,
      statusLabel: statusLabelOf(fact.status),
      priority: fact.priority,
      priorityLabel: priorityLabel(fact.priority),
      milestone: fact.milestone,
      dates: {
        plannedStart: fact.plannedStart,
        plannedFinish: fact.plannedFinish,
        plannedDurationDays: fact.plannedDurationDays,
        targetFinish: fact.targetFinish,
        calendarDate: fact.calendarDate,
        actualStart: fact.actualStart,
        actualFinish: fact.actualFinish,
        remainingDurationDays: row.RemainingDurationDays == null ? null : Number(row.RemainingDurationDays)
      },
      overdue: isOverdue(fact, call.today),
      ...(isOverdue(fact, call.today) ? { overdueDays: overdueDays(fact, call.today) } : {}),
      progressPercent: fact.progress,
      hours: { planned: fact.plannedHours, actual: fact.actualHours },
      cost: { budget: fact.budget, spent: fact.spent, currency: null },
      recurrence: recurrenceView(fact, row),
      ...assigneeView(fact, detail.assignees),
      createdBy: creatorVisible
        ? { name: row.CreatedByName ? dataText(row.CreatedByName, 120) : 'Adı belirtilmemiş kişi', sicil: Number(row.VisibleCreatedBySicil) }
        : null,
      createdAt: fact.createdAt,
      updatedAt: fact.updatedAt,
      calendar: row.CalendarName ? dataText(row.CalendarName, 120) : null,
      calendarSource: row.CalendarSource || null,
      dependencies: fact.accessLevel === 'FULL'
        ? { predecessorCount: Number(row.PredecessorCount || 0), successorCount: Number(row.SuccessorCount || 0) }
        : null,
      access: accessExplanation(access)
    };
    return {
      data: {
        task,
        notes: [
          'NULL saat/bütçe değeri bilinmiyor demektir, sıfır değildir. Rota para birimi tutmaz.',
          ...(creatorVisible ? [] : ['Oluşturan kişinin kimliği bu erişim düzeyinde gösterilmez.']),
          ...(task.dependencies ? [] : ['Bağımlılıklar yalnızca projede tam erişimi olan kullanıcılara açıktır.']),
          ...(wbsPathTruncated ? ['İş dağılım yolu güvenlik derinliği nedeniyle kısaltıldı.'] : [])
        ]
      },
      scope: describeTaskScope(access ? [access] : []),
      complete: !wbsPathTruncated && !descriptionClipped,
      truncated: wbsPathTruncated || descriptionClipped,
      returnedCount: 1,
      totalCount: 1,
      nextCursor: null,
      evidence: {
        label: `Görev · ${dataText(fact.title, 60)}`,
        entity: { type: 'task', id: fact.id, name: dataText(fact.title, 120) },
        highlights: [statusLabelOf(fact.status), fact.targetFinish ? `Termin: ${fact.targetFinish}` : 'Termin yok']
      }
    };
  }
};

/* ── rota_task_analytics ──────────────────────────────────── */

const GROUP_BY = Object.freeze(['status', 'priority', 'project', 'assignee', 'deadline', 'target_month', 'department', 'unit', 'date_week', 'date_month', 'due_horizon']);
/**
 * Aşama H — teslim ufku bantları: bugünden başlayan 30 günün açık terminleri birbirini dışlayan üç bantta (bugün dâhil 7 gün, sonraki
 * 7 gün, sonraki 16 gün). Bantlar sabit sıradadır ve boş bant sıfır sayımla döner; birikimli 7/14/30 günlük sayılar bantların toplamıdır.
 */
const HORIZON_BANDS = Object.freeze([['days_0_6', 'Önümüzdeki 7 gün', 0, 6], ['days_7_13', '8–14. gün', 7, 13], ['days_14_29', '15–30. gün', 14, 29]]);
/**
 * Aşama H: tarih dizisi gruplaması. Görevler süzgecin tarih alanına (`dateField`; ör. gerçekleşen bitiş) göre takvim haftalarına
 * (pazartesi–pazar) ya da aylarına ayrılır. Dizi SÜREKLİDİR: aralıktaki her kova, görevi olmasa da sıfır sayımla döner (sayım aynı
 * okumanın bütün nüfusundan geldiği için boş kova bilinmeyen değil sıfırdır) ve kronolojik sıradadır. Aralık iki ucuyla verilmelidir.
 */
const SERIES_GROUP_BY = Object.freeze({ date_week: 'week', date_month: 'month' });
/** Aşama G: sorumlunun dizindeki örgütsel birimine göre gruplama (bir görev farklı birimlerdeki sorumlularında ayrı sayılır). */
const ORGANIZATION_GROUP_BY = Object.freeze(['department', 'unit']);
/** Görünür kişiye bağlanamayan görevlerin grupları; gizli ve olmayan atama aynı gruptadır. */
const ASSIGNMENT_GROUPS = Object.freeze({
  unassigned: ['unassigned', 'Sorumlusuz'],
  unresolved: ['unresolved', 'Sorumlu kaydı çözülemiyor'],
  undisclosed: ['undisclosed', 'Sorumlu bilgisi gösterilemiyor']
});

/**
 * Dizin kaydı çözülen ama bölümü/birimi kayıtlı olmayan görünür sorumluların grubu (varlık değildir; etiketi gruplama düzeyini
 * söyler). Dizin kaydı çözülemeyen sorumlu bu gruba değil, atama gruplarının `unresolved` grubuna girer (iki ayrı neden).
 */
const ORGANIZATION_UNKNOWN = Object.freeze({ department: ['no_unit', 'Bölümü belirtilmemiş'], unit: ['no_unit', 'Birimi belirtilmemiş'] });
/** Örgütsel kimlik anahtarının parçası: dizindeki ad aynen (yalnızca Unicode NFC); büyük/küçük harf ve aksan ayrımı korunur. */
const organizationKeyPart = (name) => (name ? String(name).normalize('NFC') : '');

function deadlineBucket(fact, today) {
  if (fact.status === 'done') return ['done', 'Tamamlandı'];
  if (isOverdue(fact, today)) return ['overdue', 'Gecikmiş'];
  if (!fact.targetFinish) return ['no_target_finish', 'Termini yok'];
  if (fact.targetFinish === today) return ['due_today', 'Termini bugün'];
  if (isDueWithin(fact, today, DUE_SOON_DAYS)) return ['due_days_1_to_6', 'Termini 1–6 gün sonra'];
  if (isDueWithin(fact, today, DUE_MONTH_DAYS)) return ['due_days_7_to_29', 'Termini 7–29 gün sonra'];
  return ['later', 'Termini 30 gün veya daha sonra'];
}

function groupKeys(fact, groupBy, { projects, assignees, today, teamOnly = false }) {
  switch (groupBy) {
    case 'status': return [[fact.status, statusLabelOf(fact.status)]];
    case 'priority': return [[fact.priority, priorityLabel(fact.priority)]];
    case 'project': {
      const project = projects.get(fact.projectId);
      return [[fact.projectId, project?.code ? `${project.code} · ${project.name}` : (project?.name || 'Proje')]];
    }
    case 'deadline': return [deadlineBucket(fact, today)];
    case 'target_month': return [fact.targetFinish ? [fact.targetFinish.slice(0, 7), fact.targetFinish.slice(0, 7)] : ['none', 'Termini yok']];
    case 'assignee': {
      const state = assignmentState(fact);
      const people = state === 'visible'
        ? (assignees.get(fact.id) || []).filter((person) => person.resolved && person.identityVisible && person.sicil != null && (!teamOnly || person.teamMember === true)) : [];
      if (people.length) return people.map((person) => [`sicil:${person.sicil}`, person.name || 'Seçilen kişi']);
      if (teamOnly && (assignees.get(fact.id) || []).some((person) => person.teamMember === true && person.identityVisible && !person.resolved)) return [ASSIGNMENT_GROUPS.unresolved];
      return [ASSIGNMENT_GROUPS[state] || ASSIGNMENT_GROUPS.undisclosed];
    }
    case 'department':
    case 'unit': {
      // Görev, görünür (ekip kapsamında yalnızca ekip üyesi) sorumlularının FARKLI birimlerinde birer kez sayılır; birimi
      // dizinde olmayan ya da kimliği çözülemeyen sorumlu ayrı gruptadır. Gizli sorumlunun birimi açıklanmaz.
      const state = assignmentState(fact);
      const people = state === 'visible'
        ? (assignees.get(fact.id) || []).filter((person) => person.identityVisible && person.sicil != null && (!teamOnly || person.teamMember === true)) : [];
      if (!people.length) return [ASSIGNMENT_GROUPS[state === 'visible' ? 'undisclosed' : state] || ASSIGNMENT_GROUPS.undisclosed];
      // Birimin kimliği dizindeki hiyerarşik yoludur (direktörlük › bölüm › birim): farklı üst birimlerdeki aynı adlı birimler
      // birleşmez. Üst birimi bilinmeyen birim, üst birimi bilinen aynı adlı birimle de birleşmez (ad tek başına kimlik değildir).
      // Anahtar dizindeki adları katlamadan kullanır: yalnızca aksanı farklı iki ayrı birim tek grupta birleşmez.
      const labels = new Map();
      for (const person of people) {
        if (!person.resolved) { labels.set(ASSIGNMENT_GROUPS.unresolved[0], ASSIGNMENT_GROUPS.unresolved[1]); continue; }
        const label = person[groupBy];
        if (!label) { labels.set(ORGANIZATION_UNKNOWN[groupBy][0], ORGANIZATION_UNKNOWN[groupBy][1]); continue; }
        const parents = groupBy === 'unit' ? [person.directorate, person.department] : [person.directorate];
        const path = [...parents.map(organizationKeyPart), organizationKeyPart(label)];
        labels.set(`org:${JSON.stringify(path)}`, [label, parents]);
      }
      return [...labels.entries()].map(([key, value]) => (Array.isArray(value) ? [key, ...value] : [key, value]));
    }
    default: return [];
  }
}

const { hasDescription: _hasDescription, ...ANALYTICS_FILTER_PROPERTIES } = FILTER_PROPERTIES;

// Ad yalnız sunumdur. Aynı etiketli satırlar yetkili anahtar sırasıyla ayrılır, anahtar açıklanmaz.
export function distinguishLabels(values, label, key, aliases = new Map(), kind = key, limit = 120) {
  const rows = [...values];
  // Portföy kodu ayrı taşır, görev grubu aynı kodu doğrudan etikette taşır.
  const prefix = row => kind === 'project' && row.code ? `${row.code} · ` : '';
  const name = (row, value = row[label]) => (prefix(row) + value).normalize('NFC').replace(/\s+/gu, ' ').trim();
  const counts = new Map();
  for (const row of rows) counts.set(name(row), (counts.get(name(row)) || 0) + 1);
  const identity = row => String(row[key]).replace(/^sicil:/, '');
  // Önceki bölümde sunulan etiket başka kimliğin gerçek adı olsa da sahibini değiştiremez.
  const scope = aliases.get(kind) || { owners: new Map(), numbers: new Map(), next: 0 };
  const { owners, numbers } = scope;
  const matches = rows.filter(row => {
    const raw = name(row);
    const id = identity(row);
    if (numbers.has(id) || (owners.has(raw) ? owners.get(raw) !== id : counts.get(raw) > 1)) return true;
    owners.set(raw, id);
    return false;
  });
  for (const row of matches.sort((a, b) => identity(a).localeCompare(identity(b)))) {
    const id = identity(row);
    let index = numbers.get(id) || ++scope.next;
    const room = limit - prefix(row).length;
    let alias = suffixedText(row[label], ' · ' + index, room, kind === 'task');
    let normalized = name(row, alias);
    while (owners.has(normalized) ? owners.get(normalized) !== id : counts.has(normalized)) {
      index = ++scope.next;
      alias = suffixedText(row[label], ' · ' + index, room, kind === 'task');
      normalized = name(row, alias);
    }
    numbers.set(id, index);
    owners.set(normalized, id);
    row[label] = alias;
  }
  aliases.set(kind, scope);
}

const taskAnalytics = {
  name: 'rota_task_analytics',
  version: 1,
  topic: 'tasks',
  evidenceKind: 'task-analytics',
  rowOrders: Object.keys(GROUP_ORDERS),
  authorization: 'rota_task_search ile aynı görünürlük; toplamlar yalnızca görünür görevler üzerindedir.',
  description: 'Yetkili görevler üzerinde BELİRLENİMCİ toplamlar: durum dağılımı, gecikmiş/yaklaşan termin sayıları, gecikme yaşlandırması, saat ve bütçe kapsaması ve istenirse bir boyuta göre gruplama. Sayı, oran ve dağılım sorularında bu aracı kullanın; sayıları kendiniz hesaplamayın.',
  parameters: {
    type: 'object',
    additionalProperties: false,
    properties: {
      // Not varlığı süzgeci yalnızca rızalı görev aramasındadır; toplamlar aracı onu desteklemez ve şemada da sunmaz.
      ...ANALYTICS_FILTER_PROPERTIES,
      groupBy: {
        type: 'string', enum: [...GROUP_BY],
        description: 'Gruplama boyutu: status, priority, project, assignee (bir görev birden çok sorumluda sayılabilir), deadline (termin kovası), target_month (termin ayı), department/unit (sorumlunun bölümü/birimi; bir görev birden çok birimde sayılabilir), date_week/date_month (dateField\'e göre haftalık/aylık dizi; dateFrom+dateTo zorunlu), due_horizon (7/14/30 günlük teslim bantları).'
      },
      limit: LIMIT_PROPERTY(25, 10, { date_week: 25, date_month: 25 })
    }
  },
  async handler(args, call) {
    const filters = normalizeTaskFilters(args);
    if (filters.hasDescription) throw invalidArguments(['$.hasDescription:unsupported']);
    const groupBy = args.groupBy || null;
    const seriesBucket = SERIES_GROUP_BY[groupBy] || null;
    const limit = effectivePageSize(taskAnalytics.parameters.properties.limit, args);
    // Tarih dizisi iki ucu belli bir aralık ister; kova sayısı satır sınırını aşamaz (sessizce kesilmiş dizi eğilim göstermez).
    const buckets = seriesBucket && filters.dateField && filters.dateFrom && filters.dateTo
      ? seriesBuckets({ dateFrom: filters.dateFrom, dateTo: filters.dateTo }, seriesBucket, HISTORY_DATE_FIELDS.includes(filters.dateField) ? call.today : null) : null;
    if (seriesBucket && !(filters.dateField && filters.dateFrom && filters.dateTo)) throw invalidArguments(['$.groupBy:range']);
    if (seriesBucket && (!buckets || buckets.length > limit)) throw invalidArguments(['$.groupBy:buckets']);
    // Üç teslim bandı birlikte bir sonuçtur: üçten küçük açık sınır istenen satır sayısını aşan sonuç döndürürdü; reddedilir.
    if (groupBy === 'due_horizon' && args.limit != null && args.limit < 3) throw invalidArguments(['$.limit:horizon']);
    if (groupBy === 'due_horizon' && !(filters.statuses?.length && filters.statuses.every((status) => status !== 'done') && filters.dateField === 'targetFinish' && filters.dateFrom === call.today && filters.dateTo === addDays(call.today, 29))) throw invalidArguments(['$.groupBy:population']);
    const { scope } = await call.authorization();
    const teamOrganization = filters.assignee === 'team' && ORGANIZATION_GROUP_BY.includes(groupBy);
    // Gerçekleşen bitişe göre dönem okuması: tarihi kayıtlı olmayan tamamlanmış görevler aynı okumada sayılır (tamlık ölçüsü).
    const historyBasis = filters.dateField === 'actualFinish' && Boolean(filters.dateFrom || filters.dateTo);
    const { facts, projects, assignees, roster, undatedDone = null, undatedFacts = null } = await loadFilteredFacts(call, scope, filters, { withAssignees: groupBy === 'assignee' || ORGANIZATION_GROUP_BY.includes(groupBy),
      rosterRows: teamOrganization ? TEAM_ROSTER_LIMIT : 0, historyBasis });
    // Ekip kapsamında sorumlu gruplaması yalnızca yönetim kapsamındaki kişilerdir (görevin kapsam dışı eş sorumlusu sayılmaz).
    const context = { projects, assignees, today: call.today, teamOnly: filters.assignee === 'team' };
    let groups = null;
    let groupCount = 0;
    let groupOrder = {};
    // ICE-2: her grup sayısının katkıda bulunan olguları sayının arttığı satırda toplanır (yalnızca canlı kart için).
    const members = new Map();
    const memberOf = (group, metric, fact) => {
      if (!members.has(group)) members.set(group, {});
      (members.get(group)[metric] ||= []).push(fact);
    };
    let groupMembers = [];
    if (groupBy === 'due_horizon') {
      const rows = HORIZON_BANDS.map(([key, label, from, to]) => ({ key, label, count: 0, open: 0, overdue: 0, done: 0, from, to }));
      for (const fact of facts) {
        if (fact.status === 'done' || !fact.targetFinish) continue;
        const ahead = Math.round((Date.parse(`${fact.targetFinish}T00:00:00Z`) - Date.parse(`${call.today}T00:00:00Z`)) / 86400000);
        const row = rows.find((band) => ahead >= band.from && ahead <= band.to);
        if (!row) continue;
        row.count += 1; row.open += 1;
        memberOf(row, 'count', fact); memberOf(row, 'open', fact);
      }
      groups = rows;
      groupCount = groups.length;
    } else if (buckets) {
      const byKey = new Map(buckets.map((bucket) => [bucket.key, { key: bucket.key, label: bucketLabel(bucket, seriesBucket, 'tr'), count: 0, open: 0, overdue: 0, done: 0,
        dateFrom: bucket.dateFrom, dateTo: bucket.dateTo, ...(bucket.partial ? { partial: true } : {}) }]));
      for (const fact of facts) {
        const group = byKey.get(bucketKey(dateFieldValue(fact, filters.dateField), seriesBucket));
        // Süzgeç aralığın dışındaki tarihi zaten eler; kovası olmayan olgu sayılmaz (savunma, sessiz yeni kova açılmaz).
        if (!group) continue;
        group.count += 1;
        memberOf(group, 'count', fact);
        if (fact.status === 'done') { group.done += 1; memberOf(group, 'done', fact); }
        else { group.open += 1; memberOf(group, 'open', fact); }
        if (isOverdue(fact, call.today)) { group.overdue += 1; memberOf(group, 'overdue', fact); }
      }
      groups = [...byKey.values()];
      groupCount = groups.length;
    } else if (groupBy) {
      const byKey = new Map();
      const parents = new Map();
      for (const fact of facts) {
        for (const [key, label, parent = null] of groupKeys(fact, groupBy, context)) {
          if (!byKey.has(key)) byKey.set(key, { key, label: dataText(label, 160), count: 0, open: 0, overdue: 0, done: 0 });
          if (parent) parents.set(key, parent);
          const group = byKey.get(key);
          group.count += 1;
          memberOf(group, 'count', fact);
          if (fact.status === 'done') { group.done += 1; memberOf(group, 'done', fact); }
          else { group.open += 1; memberOf(group, 'open', fact); }
          if (isOverdue(fact, call.today)) { group.overdue += 1; memberOf(group, 'overdue', fact); }
        }
      }
      // Aynı adlı farklı birimler görünen adlarıyla da ayrışır: önce en yakın üst birimle ("Test · Bölüm A"); bu da yetmezse
      // (aynı adlı bölümler farklı direktörlüklerde) bütün yolla ("Test · Direktörlük X › Bölüm A"). Ayrışmaya gerekmeyen üst
      // birim adı eklenmez.
      if (ORGANIZATION_GROUP_BY.includes(groupBy)) {
        const missing = ['Direktörlüğü belirtilmemiş', 'Bölümü belirtilmemiş'];
        const organized = [...byKey.values()].filter((group) => group.key.startsWith('org:'));
        const base = new Map(organized.map((group) => [group.key, group.label]));
        const chain = (key) => (parents.get(key) || []).map((name, index) => name || missing[index]);
        for (const depth of [1, 2]) {
          const counts = new Map();
          for (const group of byKey.values()) counts.set(group.label, (counts.get(group.label) || 0) + 1);
          for (const group of organized) {
            const path = chain(group.key);
            if (counts.get(group.label) < 2 || depth > path.length) continue;
            group.label = dataText(`${base.get(group.key)} · ${path.slice(-depth).join(' › ')}`, 160);
          }
        }
      }
      if (ORGANIZATION_GROUP_BY.includes(groupBy) || (groupBy === 'assignee' && (call.rowOrder || call.labelAliases)) || groupBy === 'project') {
        const aliases = call.labelAliases || new Map();
        if (groupBy === 'project' && !call.rowOrder && byKey.size > limit) {
          distinguishLabels([{ key: 'other', label: `Diğer ${byKey.size - limit + 1} grup` }], 'label', 'key', aliases, groupBy, 160);
        }
        distinguishLabels(byKey.values(), 'label', 'key', aliases, groupBy, 160);
      }
      const ordering = orderRows([...byKey.values()].sort((left, right) => (groupBy === 'target_month'
        ? left.key.localeCompare(right.key)
        : right.count - left.count || left.label.localeCompare(right.label, 'tr'))), { limit, order: call.rowOrder, values: GROUP_ORDERS });
      const ordered = ordering.rows;
      groupCount = ordered.length;
      // Aşama G: örgütsel gruplar örtüşebilir (bir görev farklı birimlerde ayrı sayılır): sınırı aşan gruplar toplanmış bir "diğer"
      // satırına katılmaz (örtüşen sayıların toplamı yanlıştır). Kesiklik `groupCount`, `complete` ve `truncated` ile bildirilir.
      // Sıralama isteğinin satırları da toplanmaz: “diğer” satırı bir kayıt değildir ve sıraya girmez.
      const separate = groupBy === 'assignee' || ORGANIZATION_GROUP_BY.includes(groupBy) || ordering.order !== null;
      const visibleGroupLimit = ordered.length > limit && !separate ? Math.max(0, limit - 1) : limit;
      groups = ordered.slice(0, visibleGroupLimit);
      groupMembers = groups.map((group) => members.get(group) || {});
      if (ordering.order && !(teamOrganization && roster?.truncated)) groupOrder = { rowOrder: ordering.order, ...ordering.boundary(groups, 'groups') };
      if (ordered.length > visibleGroupLimit && !separate) {
        const rest = ordered.slice(visibleGroupLimit).reduce((sum, group) => ({
          count: sum.count + group.count, open: sum.open + group.open, overdue: sum.overdue + group.overdue, done: sum.done + group.done
        }), { count: 0, open: 0, overdue: 0, done: 0 });
        groups.push({ key: 'other', label: `Diğer ${ordered.length - visibleGroupLimit} grup`, ...rest });
        const restMembers = {};
        for (const group of ordered.slice(visibleGroupLimit)) for (const [metric, list] of Object.entries(members.get(group) || {})) (restMembers[metric] ||= []).push(...list);
        groupMembers.push(restMembers);
      }
    }
    if (buckets || groupBy === 'due_horizon') {
      const ordering = orderRows(groups, { order: call.rowOrder, values: GROUP_ORDERS });
      if (ordering.order) groupOrder = { rowOrder: ordering.order };
      groupMembers = ordering.rows.map(group => members.get(group) || {});
      groups = ordering.rows.map(({ from: _from, to: _to, ...group }) => group);
    }
    const groupsTruncated = Boolean(groupBy && groupBy !== 'due_horizon' && groupCount > limit || teamOrganization && roster?.truncated);
    const totalMembers = {};
    const totals = statusTotals(facts, call.today, totalMembers);
    const metricMembers = new Map();
    const aging = overdueAging(facts, call.today, metricMembers);
    const hours = hoursCoverage(facts, metricMembers);
    const descriptor = searchedScope(scope, filters.projectId);
    const cardPopulation = (optionalSql, cardScope) => buildCardPopulation(optionalSql, cardScope, {
      sets: [['totalCount', facts], ['data.hours.taskCount', facts], ...metricMembers, ...Object.entries(totalMembers).map(([key, list]) => [`data.totals.${key}`, list]),
        ...(Array.isArray(undatedFacts) ? [['data.history.undatedDone', undatedFacts]] : []),
        ...groupMembers.flatMap((sets, index) => Object.entries(sets).map(([metric, list]) => [`data.groups.${index}.${metric}`, list, groups[index].key]))],
      projects, assignees: groupBy === 'assignee' || ORGANIZATION_GROUP_BY.includes(groupBy) || filters.assignee === 'person' ? assignees : null,
      today: call.today, assigneeScope: { mode: filters.assignee, sicil: call.sicil, level: TEAM_LEVELS[filters.teamLevel] }
    });
    return {
      ...(cardPopulation ? { cardPopulation } : {}),
      ...groupOrder,
      data: {
        totals,
        filters,
        overdueAging: aging,
        hours,
        ...(groups ? { groupBy, groups, groupCount: teamOrganization && roster?.truncated ? null : groupCount } : {}),
        ...(buckets ? { series: { bucket: seriesBucket, dateField: filters.dateField, dateFrom: filters.dateFrom, dateTo: filters.dateTo } } : {}),
        // Geçmiş dönem okumasının tamlığı: tarihi kayıtlı olmayan tamamlanmış görevler hiçbir döneme yerleştirilemez.
        ...(historyBasis ? { history: { basis: 'actualFinish', undatedDone } } : {}),
        definitions: {
          ...METRIC_DEFINITIONS.taskTotals,
          today: call.today,
          ...(groupBy === 'assignee' ? { assignee: METRIC_DEFINITIONS.assigneeGrouping } : {}),
          ...(ORGANIZATION_GROUP_BY.includes(groupBy) ? { organization: METRIC_DEFINITIONS.organizationGrouping } : {}),
          ...(HISTORY_DATE_FIELDS.includes(filters.dateField) ? { history: filters.dateField === 'actualFinish' && !(filters.statuses?.length === 1 && filters.statuses[0] === 'done')
            ? METRIC_DEFINITIONS.historyBasis.actualFinishAnyStatus : METRIC_DEFINITIONS.historyBasis[filters.dateField] } : {})
        }
      },
      scope: descriptor,
      complete: !groupsTruncated,
      truncated: groupsTruncated,
      returnedCount: facts.length,
      totalCount: facts.length,
      nextCursor: null,
      evidence: {
        label: `Görev özeti · ${facts.length} görev`,
        entity: projectEntity(scope, filters, projects),
        highlights: [
          `Açık: ${totals.open}`,
          `Gecikmiş: ${totals.overdue}`,
          `Tamamlanan: ${totals.done}`,
          ...filterHighlights(filters).slice(0, 3)
        ]
      }
    };
  }
};

/** Görev olgusu yükleyicisi, başka araçların ortak kullanımı için (iş yükü, kalite, tekrar). */
export { loadFilteredFacts };

export const TASK_TOOLS = Object.freeze([taskSearch, taskDetail, taskAnalytics]);
