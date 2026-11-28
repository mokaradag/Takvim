/**
 * Bilgin ICE-2 — kanıt kartı kapsamı muhasebesi (yalnızca sınama ve geliştirme aracı; üretim kodu değildir).
 *
 * Teslim edilen yanıtın her kalın ifadesi (iddia) bağlamıyla birlikte çıkarılır ve UYGULAMADAN BAĞIMSIZ kurallarla sınıflanır:
 * görev sayısı, varlık sayısı (kişi/proje/birim), yüzde, ad ya da diğer. Uygunluk yanıtın anlamından tanımlanır; bağın kurulup
 * kurulmadığı uygunluğu değiştirmez. Bağsız uygun iddia ya gerekçeli bir nedene (ör. hareket kaydı, eşitlik, sıfır nüfus) ya da
 * "beklenmedik bağsız" sınıfına düşer. Bağlı iddia kartıyla karşılaştırılır: sayı kartın toplamına, yüzde hesap sonucuna, ad
 * kartın başlığına eşit olmalı; "gecikmiş/tamamlanan/açık" nitelemesi kartın satırlarıyla çelişmemelidir.
 *
 * Bu sınıflayıcı yanıt METNİNİ okur; bu yalnızca sınamada kabul edilebilir. Üretimdeki bağ metin araması yapmaz.
 */
import { strongTexts } from '../../src/features/ai/assistant/evidenceCardAnchors.js';
import { normalizeEvidenceCards } from '../../src/domain/ai/evidenceCards.js';
import { inlineText, parseAssistantMarkdown } from '../../src/features/ai/assistant/assistantMarkdown.js';

const NUMBER = /^(\d{1,3}(?:\.\d{3})+|\d{1,3}(?:,\d{3})+|\d+)(?:['’]\p{L}+)?$/iu;
const PERCENT = /^%(\d{1,3}(?:\.\d{3})+|\d+)(,\d+)?(?:['’]\p{L}+)?$|^(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?%$/iu;
const TASK_NOUN = /^\s*(?:[^\s.;:!?()]+\s+){0,5}?(?:görev|kilometre taşı|tasks?\b|milestones?\b)/iu;
const ENTITY_NOUN = /^\s*(?:[^\s.;:!?()]+\s+){0,2}?(?:proje|kişi|bölüm|birim|projects?\b|people\b|persons?\b|departments?\b|units?\b)/iu;
const ENTITY_LOCATIVE = /(?:projenin|kişinin|bölümün|birimin|projects|people)\s*$/iu;
const ENTITY_LABEL = /(?:görebildiğiniz proje sayısı|gecikmiş görevi olan proje sayısı|number of (?:visible projects|projects with overdue tasks))\s*:?\s*$/iu;
const TASK_LABEL = /(?:^|[—·;,(]\s*)(?:(?:açık|gecikmiş|tamamlanmış|yapılacak|devam eden|toplam) görev(?:ler)?|(?:open|overdue|completed|to-do|in-progress|all) tasks?)\s*:\s*$/iu;

function entityCountKind({ before, after }) {
  const noun = ENTITY_NOUN.exec(after)?.[0].trim().split(/\s+/u).at(-1)?.toLocaleLowerCase('tr-TR');
  if (ENTITY_LABEL.test(before) || noun?.startsWith('proje') && !noun.startsWith('projedeki')) return 'projects';
  if (noun === 'people' || noun?.startsWith('person') || noun?.startsWith('kişi')) return 'people';
  if (noun && /^(?:bölüm|birim|departments?|units?)/u.test(noun)) return 'units';
  if (!ENTITY_LOCATIVE.test(before) || !/^['’]/u.test(after)) return null;
  if (/(?:projenin|projects)\s*$/iu.test(before)) return 'projects';
  return /(?:kişinin|people)\s*$/iu.test(before) ? 'people' : 'units';
}

/** Süre birimi (hafta, ay, gün): "Son **3** tam haftada" bir görev sayısı değildir. */
const TIME_FIRST = /^\s*(?:tam\s+)?(?:hafta|ay\b|aylık|gün|weeks?\b|months?\b|days?\b|full\s+(?:weeks?|months?))/iu;

/** Türkçe/İngilizce biçimli tam sayı (binlik ayırıcı, iyelik eki). */
export function claimNumber(text) {
  const match = NUMBER.exec(String(text).trim());
  return match ? Number(match[1].replace(/[.,]/g, '')) : null;
}

/** Yüzde değeri ("%42", "%60'ı", "%0,33", "42%"). */
export function claimPercent(text) {
  const match = PERCENT.exec(String(text).trim());
  if (!match) return null;
  return Number(match[1] ? match[1].replaceAll('.', '') + (match[2] || '').replace(',', '.') : match[3].replaceAll(',', '') + (match[4] || ''));
}

function units(blocks, out = []) {
  for (const block of blocks || []) {
    if (block.type === 'paragraph' || block.type === 'heading') out.push(block.children);
    else if (block.type === 'quote') units(block.children, out);
    else if (block.type === 'list') for (const item of block.items || []) units(item, out);
    else if (block.type === 'table') {
      for (const cell of block.header || []) out.push(cell);
      for (const row of block.rows || []) for (const cell of row) out.push(cell);
    }
  }
  return out;
}

/** Kalın ifadeler ÇİZİM SIRASIYLA (strongTexts ile aynı sıra) ve bulundukları cümle parçasının bağlamı. */
export function extractClaims(content) {
  const claims = [];
  for (const nodes of units(parseAssistantMarkdown(content, { rotaData: true }))) {
    let text = '';
    const local = [];
    const evidenceIds = new Set();
    const visit = (list) => {
      for (const node of list || []) {
        if (node.type === 'strong') {
          const start = text.length;
          const value = inlineText(node.children);
          text += value;
          local.push({ text: value, start, end: text.length });
        } else if (node.type === 'text' || node.type === 'code') text += node.value;
        else if (node.type === 'cite') { evidenceIds.add(node.id); text += ' '; }
        else if (node.type === 'break') text += '\n';
        else if (Array.isArray(node.children)) visit(node.children);
      }
    };
    visit(nodes);
    for (const claim of local) {
      const before = text.slice(0, claim.start);
      const after = text.slice(claim.end);
      const sentenceStart = Math.max(before.lastIndexOf('. '), before.lastIndexOf('\n')) + 1;
      const sentenceEnd = (() => { const index = after.search(/\.(\s|$)/); return index < 0 ? after.length : index; })();
      claims.push({ text: claim.text, evidenceIds: [...evidenceIds], before: before.slice(-80), after: after.slice(0, 80), sentence: `${before.slice(sentenceStart)}${claim.text}${after.slice(0, sentenceEnd)}` });
    }
  }
  return claims.map((claim, strong) => ({ ...claim, strong }));
}

/** İddianın anlam sınıfı (bağdan bağımsız). */
export function claimCategory(claim, names = new Set()) {
  const value = claimNumber(claim.text);
  if (value != null && ENTITY_LABEL.test(claim.before)) return 'entityCount';
  if (value != null && ENTITY_LOCATIVE.test(claim.before) && /^['’]/u.test(claim.after)) return 'entityCount';
  if (value != null && TIME_FIRST.test(claim.after)) return 'other';
  if (value != null && TASK_LABEL.test(claim.before)) return 'taskCount';
  if (value != null) {
    const task = TASK_NOUN.exec(claim.after)?.[0];
    const entity = ENTITY_NOUN.exec(claim.after)?.[0];
    if (entity && (!task || entity.length < task.length)) return 'entityCount';
    if (task) return 'taskCount';
  }
  if (value != null && /(?:tamamlanmış görevden dönen|completed tasks, the)\s*$/iu.test(claim.before)
    && /^\s*(?:tanesi|returned)/iu.test(claim.after)) return 'taskCount';
  if (value != null && /(?:açık|gecikmiş|tamamlanmış|yapılacak|devam eden)\s+$/iu.test(claim.before) && /^['’]?[a-zçğıöşü]*\s/iu.test(claim.after) && TASK_NOUN.test(` ${claim.before.slice(-30)}`)) return 'taskCount';
  if (value != null && /(?:görevin|görevden|görev arasında|kilometre taşından|kilometre taşının)\s+$/iu.test(claim.before)) return 'taskCount';
  if (names.has(claim.text) || [...names].some((name) => claim.text.endsWith(` · ${name}`))) return 'name';
  if (claimPercent(claim.text) != null) return 'percent';
  return 'other';
}

/**
 * Bağsız görev sayısının gerekçesi (yanıtın anlamından; uygulamadan bağımsız). `null`: gerekçe yok (beklenmedik bağsız).
 * Gerekçeler: başarılı olmayan sonuç (kart yalnızca doğrulanmış başarılı yanıtta), sıfır nüfus, hareket kaydı sayıları
 * (denetim kayıtları; silinmiş görevleri de içerir), sabit eşik, eşitlikte birden çok nüfus, alt sınır.
 */
export function unboundReason(claim, { finish }) {
  if (finish !== 'stop') return null;
  if (claimNumber(claim.text) === 0) return 'sıfır-nüfus';
  if (/(?:\d[\d.,]*\s+(?:görev\p{L}* üzerinde|tasks?)\s+\d[\d.,]*\s+(?:hareket kayde|activity events)|\d[\d.,]*\s+(?:activity events|events)\s+(?:on|across)\s+\d[\d.,]*\s+tasks|görev önceki tamamlanmasının ardından yeniden açıldı|tasks? (?:was|were) reopened after an earlier completion)/iu.test(claim.sentence)
    || /(?:hareket kaydında|activity records show)\s*$/iu.test(claim.before)) return 'hareket-kaydı';
  if (/her iki okumada da|in both readings/iu.test(claim.before)
    && /gerçekleşen bitiş tarihi kayıtlı|recorded actual finish date/iu.test(claim.after)) return 'iki-ayrı-okuma';
  if (/\((?:en az|at least)\s*$/iu.test(claim.before) && /açık görevi olanlar|open tasks\)/iu.test(claim.after)) return 'eşik-sabiti';
  if (/(?:ikisinde|üçünde|hepsinde) de\s*$|each\)?\s*$/iu.test(claim.before) || /^\s*[^.]*\beach\b/iu.test(claim.after.slice(0, 30))) return 'eşitlik';
  if (/(?:^|\s)(?:en az|at least)\s*$/iu.test(claim.before)) return 'alt-sınır';
  return null;
}

/** Niteleme sayının yanındaki sözcüklerde veya aynı sayının ölçü etiketinde aranır. */
const TASK_QUALIFIERS = Object.freeze([
  [['gecikmiş', 'overdue'], item => item.overdue === true, 'gecikmiş'],
  [['tamamlanmış', 'tamamlanan', 'completed'], item => item.status === 'done', 'tamamlanmış'],
  [['açık', 'open'], item => item.status !== 'done', 'açık'],
  [['yapılacak', 'to-do'], item => item.status === 'todo', 'yapılacak'],
  [['devam eden', 'in-progress'], item => item.status === 'in_progress', 'devam eden']
]);

function taskQualifier({ before, after }) {
  const preceding = before.toLocaleLowerCase('tr-TR').trimEnd().replace(/[:(]$/u, '').trimEnd();
  const following = after.toLocaleLowerCase('tr-TR').replace(/^['’]\p{L}+/u, '').trimStart();
  const words = following.split(/[^\p{L}-]+/u).slice(0, 3);
  return TASK_QUALIFIERS.find(([forms]) => forms.some(form =>
    preceding === form || preceding.endsWith(` ${form}`)
    || TASK_LABEL.test(before) && preceding.endsWith(`${form} görev`)
    || words[0] === form || words.slice(0, 2).join(' ') === form
    || words[1] === form && !['ve', 'and', 'görev', 'task', 'tasks'].includes(words[0])));
}

function comparisonDirection(after) {
  const words = after.toLocaleLowerCase('tr-TR').trimStart().split(/[^\p{L}-]+/u);
  if (['görev', 'task', 'tasks'].includes(words[0])) words.shift();
  if (words[0] === 'daha') words.shift();
  if (['arttı', 'fazla', 'more', 'increase', 'artış'].includes(words[0])) return 1;
  if (['azaldı', 'az', 'fewer', 'less', 'decrease', 'azalış'].includes(words[0])) return -1;
  return 0;
}

function containsExactPreview(rows, keys, total, keyOf) {
  if (!rows?.length || total !== keys.size || rows.length > total) return false;
  const actual = new Set(rows.map(keyOf));
  return actual.size === rows.length && [...actual].every(key => keys.has(key));
}

/** Bağlı iddianın kartla tutarlılığı; tutarsızlık açıklaması ya da `null`. */
export function incorrectBinding(claim, card, expected = null) {
  const category = claim.category;
  if (unboundReason(claim, { finish: 'stop' }) === 'eşik-sabiti') return 'sabit eşik kart taşıyamaz';
  if (expected?.kind && expected.kind !== card.kind) return 'kart türü beklenen nüfusa uymuyor';
  if (expected?.taskIds) {
    const ids = new Set(expected.taskIds.map(id => String(id).toLowerCase()));
    const total = card.kind === 'task' ? 1 : card.total;
    if (!containsExactPreview(card.items, ids, total, item => item.id.toLowerCase())) return 'kartın görev kimlikleri beklenen nüfusa uymuyor';
  }
  if (expected?.entityNames && !containsExactPreview(card.rows, expected.entityNames, card.total, row => row.name)) {
    return 'kartın varlıkları beklenen nüfusa uymuyor';
  }
  if (category === 'taskCount') {
    const value = claimNumber(claim.text);
    if (card.kind === 'tasks' || card.kind === 'task') {
      const total = card.kind === 'task' ? 1 : card.total;
      if (total !== value) return `sayı ${value}, kart toplamı ${total}`;
      const qualifier = taskQualifier(claim);
      if (qualifier && card.items.some(item => !qualifier[1](item))) return `"${qualifier[2]}" iddiasıyla çelişen kart satırı`;
      return null;
    }
    if (card.kind === 'compare') {
      const values = card.metrics.map((metric) => claimNumber(metric.value));
      if (values.length !== 2 || values.some(item => item == null)) return 'karşılaştırma işlenenleri geçersiz';
      const gap = Math.abs(values[1] - values[0]);
      const direction = comparisonDirection(claim.after);
      if (direction && direction !== Math.sign(values[1] - values[0])) return 'karşılaştırmanın yönü yanlış';
      const difference = direction !== 0 || /(?:fark|difference)(?:\s*[:=])?\s*$/iu.test(claim.before);
      const wanted = expected?.comparisonField;
      const matches = wanted === 'previous' ? value === values[0] : wanted === 'current' ? value === values[1]
        : wanted === 'difference' || difference ? value === gap : values.includes(value);
      return matches ? null : `karşılaştırma kartının ilgili alanı ${value} değil`;
    }
    return `görev sayısı ${card.kind} kartına bağlı`;
  }
  if (category === 'entityCount') {
    const type = entityCountKind(claim);
    if (type && card.kind !== type) return `varlık türü ${type}, kart ${card.kind}`;
    if (['people', 'projects', 'units'].includes(card.kind)) return card.total === claimNumber(claim.text) ? null : `varlık sayısı ${claim.text}, kart ${card.total}`;
    return `varlık sayısı ${card.kind} kartına bağlı`;
  }
  if (category === 'percent') {
    if (!['calc', 'compare'].includes(card.kind)) return `yüzde ${card.kind} kartına bağlı`;
    const value = claimPercent(claim.text);
    const extractPercent = text => [...String(text || '').matchAll(/%\d[\d.,]*|\d[\d.,]*%/gu)].at(-1)?.[0] || '';
    const shown = claimPercent(extractPercent(card.result));
    if (shown !== value) return `yüzde ${value}, kart sonucu ${card.result}`;
    const formulaPercent = claimPercent(extractPercent(card.formula));
    if (formulaPercent !== shown) return 'formüldeki sonuç kartın sonucuyla uyuşmuyor';
    const [first, second] = card.metrics.map(metric => claimNumber(metric.value));
    if (first == null || second == null) return 'hesap işlenenleri okunamadı';
    if (expected?.operands && (expected.operands[0] !== first || expected.operands[1] !== second)) return 'hesap işlenenleri beklenen değerlerle uyuşmuyor';
    if (card.kind === 'compare') {
      if (first <= 0 || shown !== Math.round(100 * Math.abs(second - first) / first)) return 'göreli değişim karşılaştırmanın işlenenlerinden çıkmıyor';
      const actualDirection = /artış|increase/u.test(card.result) ? 1 : /azalış|decrease/u.test(card.result) ? -1 : 0;
      const claimedDirection = comparisonDirection(claim.after);
      if (actualDirection !== Math.sign(second - first) || claimedDirection && claimedDirection !== actualDirection) return 'göreli değişimin yönü yanlış';
      return null;
    }
    if (second <= 0 || first > second || !card.formula?.includes(`${card.metrics[0].value} / ${card.metrics[1].value} × 100`)) return 'hesap formülü işlenenlerle uyuşmuyor';
    const raw = 100 * first / second;
    const rounded = Math.round(raw);
    const bounded = first === 0 || first === second ? rounded : Math.min(99, Math.max(1, rounded));
    const allowed = new Set([rounded, bounded]);
    if (raw > 0 && raw < 1) allowed.add(Number(raw.toPrecision(3)));
    if (raw > 50 && rounded === 50) {
      for (let scale = 10; scale <= 1e6; scale *= 10) {
        const decimal = Math.floor(raw * scale) / scale;
        if (decimal > 50) { allowed.add(decimal); break; }
      }
    }
    return allowed.has(shown) ? null : 'yüzde işlenenlerden çıkmıyor';
  }
  if (category === 'name') {
    if (card.kind === 'task' && !expected?.taskIds) {
      return card.items.some(item => item.title === claim.text || claim.text.startsWith(`${item.title} · `)) ? null : 'görev kartının adı iddiayla uyuşmuyor';
    }
    if (card.kind === 'tasks') {
      if (expected?.kind === 'task') return 'tekil görev adı koleksiyona bağlı';
      return card.items.some(item => item.title === claim.text || item.project === claim.text)
        || card.title === claim.text || card.title.startsWith(`${claim.text} · `) ? null : 'görev koleksiyonu iddianın adıyla uyuşmuyor';
    }
    return card.title === claim.text || card.title.endsWith(` · ${claim.text}`) || claim.text.endsWith(` · ${card.title}`) ? null : `ad "${claim.text}", kart "${card.title}"`;
  }
  return null;
}

/**
 * Bir yanıtın muhasebesi: her iddianın sınıfı, bağ durumu ve sonucu (doğru bağlı, gerekçeli bağsız, beklenmedik bağsız, yanlış bağlı).
 * `cards`: istemcinin doğruladığı tanımlayıcı (`normalizeEvidenceCards`), yoksa `null`.
 */
export function accountAnswer({ content, cards, finish, names, expectedClaim = null }) {
  const valid = normalizeEvidenceCards(cards);
  const visible = strongTexts(content);
  const byStrong = new Map((valid?.anchors || []).filter(anchor => visible[anchor.strong] === anchor.text)
    .map(anchor => [anchor.strong, valid.cards.find(card => card.id === anchor.card)]));
  return extractClaims(content).map((claim) => {
    const category = claimCategory(claim, names);
    const card = byStrong.get(claim.strong) || null;
    const enriched = { ...claim, category };
    if (finish !== 'stop' && !card) return { ...enriched, bound: false, result: 'ölçüm-dışı' };
    if (card) {
      const expected = expectedClaim?.(enriched);
      const wrong = incorrectBinding(enriched, card, expected);
      const identityVerified = !wrong && Boolean(expected?.taskIds || expected?.entityNames);
      const needsIdentity = ['taskCount', 'name', 'entityCount'].includes(category);
      return { ...enriched, bound: true, card: card.kind,
        result: wrong ? 'yanlış-bağlı' : needsIdentity && !identityVerified ? 'biçim-doğrulandı' : 'doğru-bağlı',
        ...(identityVerified ? { identityVerified } : {}), ...(wrong ? { reason: wrong } : {}) };
    }
    if (category !== 'taskCount') return { ...enriched, bound: false, result: 'bağsız' };
    const reason = unboundReason(enriched, { finish });
    return { ...enriched, bound: false, result: reason ? 'gerekçeli-bağsız' : 'beklenmedik-bağsız', ...(reason ? { reason } : {}) };
  });
}

/** İstemcide açılmayan bağ, kapsam sonuçlarından ayrıca hata olarak raporlanır. */
export function descriptorProblems(content, cards) {
  if (!cards) return [];
  const visible = strongTexts(content);
  const descriptor = normalizeEvidenceCards(cards);
  if (!descriptor) return ['kart tanımlayıcısı istemcide geçersiz'];
  return descriptor.anchors.filter(anchor => visible[anchor.strong] !== anchor.text).map(anchor => `açılmayan çapa: ${anchor.strong}`);
}

/** Açık seçimde boş veya bilinmeyen vaka kabul edilmez. */
export function selectEvidenceCases(cases, requested) {
  if (requested == null) return cases;
  const ids = new Set(requested.split(',').map(id => id.trim()).filter(Boolean));
  const unknown = [...ids].filter(id => !cases.some(item => item.id === id));
  if (!ids.size || unknown.length) throw new Error(`Geçersiz kanıt nitelendirme vakası: ${unknown.join(', ') || '(boş seçim)'}`);
  return cases.filter(item => ids.has(item.id));
}

/** Sentetik veri ve kullanıcı yetkisi üzerinden bağımsız kimlik beklentileri. */
export function fixtureTaskExpectation({ evidence, seed, sicil, today }) {
  const byId = new Map(evidence.map(row => [row.evidenceId, row]));
  const projects = new Map(seed.projects.map(project => [project.ProjectId, project]));
  const management = seed.executiveScope.filter(row => row.ManagerSicil === sicil && row.EmployeeSicil !== sicil);
  const managed = new Set(management.map(row => row.EmployeeSicil));
  const assignments = new Map();
  for (const row of seed.taskAssignees) {
    if (!assignments.has(row.TaskId)) assignments.set(row.TaskId, new Set());
    assignments.get(row.TaskId).add(row.Sicil);
  }
  const grants = new Set((seed.projectAccess || []).filter(row => row.IsActive !== false && row.Sicil === sicil
    && ['FULL', 'READ'].includes(row.AccessLevel)).map(row => row.ProjectId));
  const corporate = new Set((seed.corporateProjectAccess || []).filter(row => row.Sicil === sicil).map(row => row.ProjectCode));
  const canReadProject = project => seed.systemAdminSicils?.includes(sicil) || grants.has(project.ProjectId)
    || (project.SourceType === 'MANUAL' && project.LeadSicil === sicil)
    || (project.SourceType === 'CORPORATE' && corporate.has(project.ProjectCode));
  const visible = seed.tasks.filter(task => {
    const project = projects.get(task.ProjectId);
    const people = assignments.get(task.TaskId) || new Set();
    return project && project.IsActive !== false && (canReadProject(project) || task.CreatedBySicil === sicil
      || people.has(sicil) || [...people].some(person => managed.has(person)));
  });
  const byTitle = new Map();
  for (const task of visible) {
    if (!byTitle.has(task.Title)) byTitle.set(task.Title, []);
    byTitle.get(task.Title).push(task.TaskId);
  }
  const candidates = new Map();
  const last = new Date(Date.parse(today) + 6 * 86400000).toISOString().slice(0, 10);
  return claim => {
    if (claim.category === 'name') {
      const [id, ...others] = byTitle.get(claim.text) || [];
      return id && !others.length ? { kind: 'task', taskIds: [id] } : null;
    }
    if (claim.category !== 'taskCount' || claim.evidenceIds.length !== 1 || claimNumber(claim.text) === 0) return null;
    const id = claim.evidenceIds[0];
    const row = byId.get(id);
    const filters = row?.data?.filters || {};
    if (!['rota_task_search', 'rota_task_analytics'].includes(row?.tool) || row.data?.groupBy || row.data?.history
      || filters.hasDescription || filters.dateField || filters.dateFrom || filters.dateTo || filters.text || filters.wbsId
      || filters.previousResult || filters.priorities?.length || filters.assignee === 'unassigned'
      || filters.deadline && !['overdue', 'due_today', 'due_next_7_days'].includes(filters.deadline)) return null;
    // Dökümün zamirli, birleşik veya gösterilen satır sayıları için ayrı beklenti gerekir.
    const match = /^\s+(gecikmiş|overdue|açık|open|tamamlanmış|completed)\s+(?:görev(?:iniz|inizin|in|i)?|tasks?)\b/iu.exec(claim.after);
    if (!match || /(?:gösterilen|dönen|shown|returned|en az|at least)\s+$/iu.test(claim.before)) return null;
    const rule = match[1].toLocaleLowerCase('tr-TR');
    const dueThisWeek = /(?:yedi günlük dönemde|seven.day window)(?: de)?\s*$/iu.test(claim.before) && /(?:termini var|due)/iu.test(claim.after);
    const key = `${id}:${rule}:${dueThisWeek}`;
    if (!candidates.has(key)) {
      const level = filters.teamLevel && String(filters.teamLevel).toUpperCase();
      const team = new Set(management.filter(person => !level || (person.ScopeType || 'UNIT') === level).map(person => person.EmployeeSicil));
      const matching = visible.filter(task => {
        const people = assignments.get(task.TaskId) || new Set();
        const project = projects.get(task.ProjectId);
        if (filters.projectId && task.ProjectId.toLowerCase() !== filters.projectId.toLowerCase()
          || filters.createdByMe && task.CreatedBySicil !== sicil
          || filters.milestone != null && Boolean(task.IsMilestone) !== filters.milestone) return false;
        if (filters.assignee === 'me' && !people.has(sicil) || filters.assignee === 'team' && ![...people].some(person => team.has(person))) return false;
        if (filters.assignee === 'person' && (!people.has(filters.personSicil)
          || !(canReadProject(project) || task.CreatedBySicil === sicil || filters.personSicil === sicil || managed.has(filters.personSicil)))) return false;
        const status = task.Status === 'done' ? 'done' : ['in-progress', 'in_progress'].includes(task.Status) ? 'in_progress' : 'todo';
        if (filters.statuses?.length && !filters.statuses.includes(status)) return false;
        const target = String(task.TargetFinish || '').slice(0, 10);
        const overdue = status !== 'done' && target && target < today;
        const dueSoon = status !== 'done' && target >= today && target <= last;
        if (filters.deadline === 'overdue' && !overdue || filters.deadline === 'due_next_7_days' && !dueSoon
          || filters.deadline === 'due_today' && (!dueSoon || target !== today)) return false;
        if (rule === 'completed' || rule === 'tamamlanmış') return status === 'done';
        if (dueThisWeek) return dueSoon;
        if (rule === 'open' || rule === 'açık') return status !== 'done';
        return overdue;
      });
      candidates.set(key, matching.map(task => task.TaskId));
    }
    return { taskIds: candidates.get(key) };
  };
}
