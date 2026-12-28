import 'server-only';
import { EVIDENCE_LIMITS } from '../../../../domain/ai/evidenceContract.js';
import { answerChartLabel } from '../../../../domain/ai/answerChart.js';
import { parseSicil } from '../../../identity/sicil.js';
import { CLARIFICATION_LIMITS } from '../../../../domain/ai/clarification.js';
import { MIN_DIRECTORY_QUERY_LENGTH, searchCorporateDirectory } from '../../../directory/directorySearch.js';
import { invalidArguments } from '../toolErrors.js';
import { dataText, ID_PROPERTY, LIMIT_PROPERTY, PERSON_SICIL_PROPERTY, searchedScope } from './rotaToolSupport.js';
import { distinguishLabels, loadFilteredFacts } from './taskTools.js';
import { assignmentState, foldText, isDueWithin, isOverdue, normalizeTaskFilters, DUE_SOON_DAYS, TEAM_LEVELS } from './taskFacts.js';

import { TEAM_ROSTER_LIMIT } from './rotaToolStore.js';
import { buildCardPopulation } from './cardPopulation.js';
import { orderRows } from './rowOrder.js';
import { decimalFromScaled, scaledDecimal } from '../../../../domain/numbers/fixedDecimal.js';

/* ── rota_workload_summary ────────────────────────────────── */

const WORKLOAD_NOTE = 'Rota kişi kapasitesi ya da çalışma saati müsaitliği tutmaz: bu sayılar görev dağılımıdır, aşırı yük ya da verimlilik değerlendirmesi değildir.';

/** Kişi satırlarının sıralanabildiği ölçüler. */
const PEOPLE_ORDERS = Object.freeze({
  'tasks.open': (person) => person.openTasks,
  'tasks.inProgress': (person) => person.inProgress,
  'tasks.overdue': (person) => person.overdue,
  'tasks.dueNext7Days': (person) => person.dueNext7Days,
  'tasks.withPlannedHours': (person) => person.tasksWithPlannedHours,
  'tasks.plannedHours': (person) => person.plannedHoursOnAssignedTasks
});
const PEOPLE_ORDER_KEYS = Object.freeze({ 'tasks.plannedHours': (hours) => scaledDecimal(hours, 2) });

const workloadSummary = {
  name: 'rota_workload_summary',
  version: 1,
  topic: 'workload',
  evidenceKind: 'workload',
  rowOrders: Object.keys(PEOPLE_ORDERS),
  authorization: 'Yalnızca görünür AÇIK görevler; kişiye atıf yalnızca kimliği kullanıcıya açık sorumluluklarla yapılır (gizli eş sorumlular kişi olarak sayılmaz).',
  description: 'Açık görevlerin kişilere dağılımı: kişi başına açık, devam eden, gecikmiş ve 7 gün içinde terminli görev sayısı ile atandığı görevlerin planlanan saat toplamı. Bu saat task düzeyindedir, kişi-saat tahsisi değildir. "Kimde kaç iş var", "en yoğun kişi kim", "ekibimin iş yükü" gibi sorularda kullanın (assignee team: yalnızca yönetim kapsamındaki çalışanlar). Kapasite ya da aşırı yük yargısı üretmez.',
  parameters: {
    type: 'object',
    additionalProperties: false,
    properties: {
      projectId: ID_PROPERTY('Yalnızca bu proje.'),
      personSicil: PERSON_SICIL_PROPERTY,
      assignee: { type: 'string', enum: ['team'], description: 'team = yalnızca yönetim kapsamınızdaki çalışanlar (ekibiniz; yalnızca yöneticiler).' },
      teamLevel: { type: 'string', enum: Object.keys(TEAM_LEVELS), description: 'Yalnızca assignee team ile: unit = birim, department = müdürlük/bölüm, directorate = direktörlük.' },
      limit: LIMIT_PROPERTY(25, 10)
    }
  },
  async handler(args, call) {
    const limit = args.limit ?? 10;
    const team = args.assignee === 'team';
    if (team && args.personSicil != null) throw invalidArguments(['$.personSicil:conflict']);
    const filters = normalizeTaskFilters({ projectId: args.projectId, status: ['todo', 'in_progress'], personSicil: args.personSicil,
      ...(team ? { assignee: 'team', ...(args.teamLevel ? { teamLevel: args.teamLevel } : {}) } : args.teamLevel ? { teamLevel: args.teamLevel } : {}) });
    const { scope } = await call.authorization();
    const { facts, projects, assignees, roster } = await loadFilteredFacts(call, scope, filters, { withAssignees: true, rosterRows: team && args.personSicil == null ? TEAM_ROSTER_LIMIT : 0 });
    const people = new Map();
    const hoursByPerson = new Map();
    let unassigned = 0;
    let unrepresented = 0;
    let incompleteAssignments = false;
    const unresolvedMembers = new Set();
    // ICE-2: kişi satırlarının ve toplamların katkıda bulunan olguları sayıların arttığı satırda toplanır (yalnızca canlı kart).
    const members = new Map();
    const memberOf = (key, metric, fact) => {
      if (!members.has(key)) members.set(key, {});
      (members.get(key)[metric] ||= []).push(fact);
    };
    for (const fact of facts) {
      // Kısıtlı kimlik görünümü SQL sonucunun bütün ortak sorumluları içerdiğini kanıtlayamaz.
      // Bu durum gizli atama varlığından bağımsızdır; gizli atama sayısı veya varlığı açıklanmaz.
      // Aşama G: ekip kapsamında yalnızca ekip üyeleri sayılır ve ekip üyesinin ataması yöneticisine her erişim düzeyinde açıktır
      // (yönetim kapsamı kimlik görünürlüğü); kapsam dışı gizli eş sorumlu ekip dağılımına zaten girmez.
      if (!fact.identityBase && !team) incompleteAssignments = true;
      if (assignmentState(fact) === 'unassigned') {
        unassigned += 1;
        memberOf('', 'unassignedOpenTasks', fact);
        continue;
      }
      // Ekip kapsamında yalnızca yönetim kapsamındaki çalışanlar kişi olarak sayılır (eş sorumlu ekip dışıysa sayılmaz).
      const relevant = (assignees.get(fact.id) || []).filter((person) => (!team || person.teamMember) && (args.personSicil == null || person.sicil === args.personSicil));
      const visible = relevant.filter((person) => person.resolved && person.identityVisible && person.sicil != null);
      if (visible.length !== relevant.length) incompleteAssignments = true;
      for (const person of relevant) if (!person.resolved || !person.identityVisible) unresolvedMembers.add(person.sicil);
      if (!visible.length) { unrepresented += 1; memberOf('', 'unrepresentedOpenTasks', fact); continue; }
      for (const person of visible) {
        if (args.personSicil != null && person.sicil !== args.personSicil) continue;
        if (!people.has(person.sicil)) {
          people.set(person.sicil, {
            sicil: person.sicil,
            name: dataText(person.name || 'Seçilen kişi', 120),
            openTasks: 0,
            inProgress: 0,
            overdue: 0,
            dueNext7Days: 0,
            plannedHoursOnAssignedTasks: null,
            tasksWithPlannedHours: 0
          });
        }
        const entry = people.get(person.sicil);
        entry.openTasks += 1;
        memberOf(person.sicil, 'openTasks', fact);
        if (fact.status === 'in_progress') { entry.inProgress += 1; memberOf(person.sicil, 'inProgress', fact); }
        if (isOverdue(fact, call.today)) { entry.overdue += 1; memberOf(person.sicil, 'overdue', fact); }
        if (isDueWithin(fact, call.today, DUE_SOON_DAYS)) { entry.dueNext7Days += 1; memberOf(person.sicil, 'dueNext7Days', fact); }
        if (fact.plannedHours != null) {
          hoursByPerson.set(person.sicil, (hoursByPerson.get(person.sicil) ?? 0n) + scaledDecimal(fact.plannedHours, 2));
          entry.tasksWithPlannedHours += 1;
          memberOf(person.sicil, 'tasksWithPlannedHours', fact);
        }
      }
    }
    for (const [sicil, hours] of hoursByPerson) people.get(sicil).plannedHoursOnAssignedTasks = decimalFromScaled(hours, 2);
    // Aşama G — ekip kadrosu: yönetim kapsamındaki ve görünür açık işi olmayan üyeler sıfır satırla eklenir. Dağılım ancak
    // kadro kesik değilse, her üyenin adı dizinde çözülüyorsa ve her görünür kişi kadrodaysa bütün ekibi temsil eder.
    // Kişi ya da proje süzgeci kadroyu değiştirmez; kişi süzgecinde kadro okunmaz.
    let rosterComplete = false;
    if (roster) {
      const members = new Map(roster.members.map((member) => [member.sicil, member]));
      const usableRoster = !roster.truncated && roster.members.every((member) => member.name) && [...people.keys()].every((sicil) => members.has(sicil));
      rosterComplete = usableRoster && unresolvedMembers.size === 0;
      if (usableRoster) {
        for (const member of roster.members) {
          if (people.has(member.sicil) || unresolvedMembers.has(member.sicil)) continue;
          people.set(member.sicil, { sicil: member.sicil, name: dataText(member.name, 120), openTasks: 0, inProgress: 0, overdue: 0, dueNext7Days: 0,
            plannedHoursOnAssignedTasks: null, tasksWithPlannedHours: 0 });
        }
      }
    }
    const labels = [...people.values()].map(({ sicil, name }) => ({ sicil, name }));
    distinguishLabels(labels, 'name', 'sicil', call.labelAliases, 'assignee');
    const ordering = orderRows([...people.values()].sort((left, right) => right.openTasks - left.openTasks
      || right.overdue - left.overdue || left.name.localeCompare(right.name, 'tr') || left.sicil - right.sicil),
    { limit, order: call.rowOrder, values: PEOPLE_ORDERS, keys: PEOPLE_ORDER_KEYS });
    const ordered = ordering.rows;
    const page = ordered.slice(0, limit);
    const byPerson = new Map(labels.map(person => [person.sicil, person.name]));
    if (call.rowOrder || call.labelAliases) {
      for (const person of page) person.name = byPerson.get(person.sicil);
    }
    const cardNames = page.slice(0, 3).map(({ sicil }) => {
      const label = byPerson.get(sicil);
      const suffix = / · [0-9]+$/.exec(label)?.[0] || '';
      const name = answerChartLabel(label.slice(0, label.length - suffix.length), EVIDENCE_LIMITS.maxHighlightChars - suffix.length);
      return { sicil, name: name + suffix };
    });
    distinguishLabels(cardNames, 'name', 'sicil', call.labelAliases, 'assigneeCard', EVIDENCE_LIMITS.maxHighlightChars);
    const withoutOpen = ordered.filter((person) => person.openTasks === 0).length;
    const descriptor = searchedScope(scope, filters.projectId);
    // Sayıların nüfusunu belirleyen seçiciler olgunun niteleyicisidir (proje ve kişi adıyla).
    const projectName = filters.project || null;
    const personName = filters.person || null;
    const cardPopulation = (optionalSql, cardScope) => buildCardPopulation(optionalSql, cardScope, {
      sets: [['data.openTaskCount', facts], ...Object.entries(members.get('') || {}).map(([metric, list]) => [`data.${metric}`, list]),
        ...page.flatMap((person, index) => Object.entries(members.get(person.sicil) || {}).map(([metric, list]) => [`data.people.${index}.${metric}`, list, person.sicil]))],
      projects, assignees, today: call.today
    });
    return {
      ...(cardPopulation ? { cardPopulation } : {}),
      ...(ordering.order ? { rowOrder: ordering.order, ...ordering.boundary(page, 'people') } : {}),
      ...(!ordering.order && page.length < ordered.length ? { rankingBoundary: {
        collection: 'people', metric: 'tasks.open', order: 'desc', returnedCount: page.length, nextValue: ordered[page.length].openTasks
      } } : {}),
      data: {
        filters: {
          ...(team ? { assignee: 'team', ...(filters.teamLevel ? { teamLevel: filters.teamLevel } : {}) } : {}),
          ...(filters.projectId ? { projectId: filters.projectId, ...(projectName ? { project: projectName } : {}) } : {}),
          ...(args.personSicil != null ? { personSicil: args.personSicil, ...(personName ? { person: dataText(personName, 120) } : {}) } : {})
        },
        openTaskCount: facts.length,
        people: page,
        unassignedOpenTasks: unassigned,
        representedOpenTasks: facts.length - unassigned - unrepresented,
        unrepresentedOpenTasks: unrepresented,
        // Görev okuması sıfır yüklü ekip üyelerinin kadrosunu kanıtlamaz; ekipte kadro (yönetim kapsamı) okunup eksiksiz
        // eklendiyse kanıtlar. Kimlik çözülmeyen atamalar da tam dağılım değildir.
        populationComplete: page.length === ordered.length && (!team || rosterComplete) && !incompleteAssignments && unrepresented === 0,
        notes: [
          WORKLOAD_NOTE,
          ...(team && !rosterComplete ? ['Kişi satırları yalnızca çözümlenmiş, görünür atamaları kapsar; sıfır açık işi olan ekip üyelerinin tamamı bilinmediğinden ekip dengesi veya yoğunlaşması çıkarılamaz.'] : []),
          // Kadronun tam okunması ile dönen sayfanın tam olması ayrıdır: sayfa sınırla kesildiyse "bütün üyeler" denmez.
          // Proje süzgecinde sıfır satır yalnızca seçilen projedeki görünür açık görevin yokluğudur (üyenin başka projede işi olabilir).
          ...(team && rosterComplete && page.length === ordered.length ? [`Kişi satırları yönetim kapsamınızdaki bütün ekip üyelerini içerir; ${filters.projectId ? `${withoutOpen} üyenin seçilen projede görünür açık görevi yok (başka projelerdeki görevleri bu sayıya girmez)` : `${withoutOpen} üyenin görünür açık görevi yok`}. Görünür açık görevi olmaması kişinin boşta olduğunu göstermez.`] : []),
          ...(team && rosterComplete && page.length < ordered.length ? [`Ekip kadrosu tam okundu (${ordered.length} üye) ancak kişi satırları sayfa sınırı nedeniyle ilk ${page.length} üyeyle sınırlı; listede olmayan üyeler var. Görünür açık görevi olmaması kişinin boşta olduğunu göstermez.`] : []),
          ...(unrepresented ? [`${unrepresented} açık görev kişi satırlarında temsil edilemiyor; kimliği çözümlenmeyen sorumlular açıklanmaz.`] : []),
          'Birden çok sorumlusu olan görev her sorumluda ayrı sayılır.',
          'plannedHoursOnAssignedTasks, kişinin atandığı görevlerin task düzeyindeki planlanan saat toplamıdır; kişi-saat tahsisi değildir. Yalnızca değeri girilmiş görevler (tasksWithPlannedHours) toplanır; boş değer sıfır sayılmaz.'
        ]
      },
      scope: descriptor,
      complete: page.length === ordered.length,
      truncated: page.length < ordered.length,
      returnedCount: page.length,
      totalCount: ordered.length,
      nextCursor: null,
      evidence: {
        label: `İş yükü dağılımı · ${ordered.length} kişi`,
        entity: args.projectId ? { type: 'project', id: args.projectId, name: projectName } : null,
        highlights: cardNames.map(({ name }, index) => `${name}: ${page[index].openTasks} açık`)
      }
    };
  }
};

/* ── rota_person_search ───────────────────────────────────── */

const personSearch = {
  name: 'rota_person_search',
  version: 1,
  topic: 'people',
  evidenceKind: 'people',
  authorization: 'Rota\'nın mevcut sınırlı kurumsal personel araması (ad için en az 2 karakter, Sicil için geçerli pozitif SQL int, en fazla 25 satır, oturum başına hız sınırı). Kimlik Sicil\'dir; ad eşleşmesi kimlik ya da yetki kanıtı değildir.',
  description: 'Kişiyi adı ya da Sicil\'i ile kurumsal personel dizininde arar ve Sicil\'ini çözer (görev/iş yükü süzgeçleri için). Aynı adlı birden çok kişi dönebilir: bu durumda tahmin etmeyin, kullanıcıya birimini sorun.',
  parameters: {
    type: 'object',
    additionalProperties: false,
    required: ['text'],
    properties: {
      text: { type: 'string', minLength: 1, maxLength: 80, description: 'Ad-soyad parçası ya da Sicil.' },
      limit: LIMIT_PROPERTY(25, 10)
    }
  },
  async handler(args, call) {
    const limit = args.limit ?? 10;
    const query = String(args.text).trim();
    const sicilQuery = parseSicil(query);
    // Dizin kuralı SQL kapısından önce uygulanır: model düzeltebileceği bir bağımsız değişken hatası alır.
    if (query.length < MIN_DIRECTORY_QUERY_LENGTH && sicilQuery == null) throw invalidArguments(['$.text:minLength']);
    const result = await call.sql((executor) => searchCorporateDirectory(
      { query: args.text },
      executor,
      { rateScope: 'ai', includeHasMore: true }
    ));
    const people = result.items.map((person) => ({
      sicil: Number(person.sicil),
      name: dataText(person.name === String(person.sicil) ? 'Adı belirtilmemiş kişi' : person.name, 120),
      ...(person.jobTitle ? { jobTitle: dataText(person.jobTitle, 120) } : {}),
      organization: {
        directorate: person.organization?.directorate ? dataText(person.organization.directorate, 120) : null,
        department: person.organization?.department ? dataText(person.organization.department, 120) : null,
        unit: person.organization?.unit ? dataText(person.organization.unit, 120) : null
      }
    }));
    const byName = new Map();
    for (const person of people) {
      const key = foldText(person.name);
      byName.set(key, (byName.get(key) || 0) + 1);
    }
    const sameName = [...byName.entries()].filter(([, count]) => count > 1).map(([name]) => name);
    const directoryCapped = result.hasMore === true;
    const page = people.slice(0, limit);
    // Kimlik Sicil'dir: yalnızca tek kesin Sicil ya da tam ad eşleşmesi kişiyi
    // çözer. Sınırlı dizin sonucunun son satırındaki tek kesin eşleşme, aynı adlı
    // bir sonraki satırı dışarıda bırakmış olabileceğinden çözüm sayılmaz.
    const needle = foldText(query).trim();
    const exactIndexes = people.flatMap((person, index) => ((sicilQuery != null && person.sicil === sicilQuery) || foldText(person.name).trim() === needle ? [index] : []));
    const uniqueExact = exactIndexes.length === 1 && !(directoryCapped && exactIndexes[0] === people.length - 1);
    const resolution = uniqueExact ? 'unique' : exactIndexes.length > 1 || people.length > 1 || directoryCapped ? (people.length ? 'ambiguous' : 'none')
      : people.length === 1 ? 'partial' : 'none';
    const pool = resolution === 'ambiguous' && exactIndexes.length > 1 ? exactIndexes.map((index) => people[index]) : ['ambiguous', 'partial'].includes(resolution) ? people : [];
    const candidates = pool.slice(0, CLARIFICATION_LIMITS.maxCandidates);
    const resolved = uniqueExact ? people[exactIndexes[0]] : null;
    return {
      data: {
        filters: { text: args.text },
        people: page,
        ambiguous: resolution === 'ambiguous',
        resolution,
        ...(resolved ? { resolvedPerson: { sicil: resolved.sicil, name: resolved.name } } : {}),
        ...(candidates.length ? { candidates, ...(pool.length > candidates.length || directoryCapped ? { candidatesTruncated: true } : {}) } : {}),
        sameNameCount: sameName.length,
        guidance: resolution === 'ambiguous'
          ? 'Birden çok kişi eşleşti. Kişi yalnızca Sicil ile ayrılır; {"kind":"clarification","evidence":"<kanıt>"} ile kullanıcıya sorun, adayları sunucu gösterir.'
          : resolution === 'partial' ? 'Arama metni yalnızca bir kişinin adına kısmen uyuyor; kişi kesin olarak belirlenmedi. Kişiye özel araç gerekiyorsa {"kind":"clarification","evidence":"<kanıt>"} ile onay isteyin.'
            : (people.length === 0 ? 'Eşleşen kişi bulunamadı.' : null)
      },
      scope: { kind: 'directory', completeProjectView: false, note: `Dizin araması en fazla ${result.limit} satır döndürür.` },
      complete: !directoryCapped && page.length === people.length,
      truncated: directoryCapped || page.length < people.length,
      returnedCount: page.length,
      totalCount: directoryCapped ? null : people.length,
      nextCursor: null,
      evidence: {
        label: directoryCapped ? `Personel araması · en az ${people.length} kişi` : `Personel araması · ${people.length} kişi`,
        entity: null,
        highlights: page.slice(0, 3).map((person) => person.name)
      }
    };
  }
};

export const PEOPLE_TOOLS = Object.freeze([workloadSummary, personSearch]);
