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
import { isDeepStrictEqual } from 'node:util';
import { strongTexts } from '../../src/features/ai/assistant/evidenceCardAnchors.js';
import { businessDate } from '../../src/domain/calendar/businessDate.js';
import { hasBindingMarks, normalizeEvidenceCards } from '../../src/domain/ai/evidenceCards.js';
import { inlineText, parseAssistantMarkdown } from '../../src/features/ai/assistant/assistantMarkdown.js';
import { canonicalStatus } from './aiToolSql.mjs';
import { knownAssignees, oracleOrganization, oracleText, oraclePeopleCount, oraclePopulation, oracleScope, oracleWorkload, oracleWorkloadComplete } from './evidenceOracle.mjs';

const NUMBER = /^(\d{1,3}(?:\.\d{3})+|\d{1,3}(?:,\d{3})+|\d+)(?:['’]\p{L}+)?$/iu;
const PERCENT = /^%(\d{1,3}(?:\.\d{3})+|\d+)(,\d+)?(?:['’]\p{L}+)?$|^(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?%$/iu;
const TASK_NOUN = /^\s*(?:[^\s.;:!?()]+\s+){0,5}?(?:görev|kilometre taşı|tasks?\b|milestones?\b)/iu;
const ENTITY_NOUN = /^\s*(?:[^\s.;:!?()]+\s+){0,2}?(?:projects?\b|people\b|persons?\b|departments?\b|units?\b|proje|kişi|bölüm|birim)/iu;
const ENTITY_LOCATIVE = /(?:projenin|kişinin|bölümün|birimin|projects|people)\s*$/iu;
const ENTITY_LABEL = /(?:görebildiğiniz proje sayısı|gecikmiş görevi olan proje sayısı|number of (?:visible projects|projects with overdue tasks))\s*:?\s*$/iu;
const TASK_LABEL = /(?:^|[—·;,(]\s*)(açık|gecikmiş|tamamlanmış|yapılacak|devam eden|toplam|open|overdue|completed|to-do|in-progress|all) (?:görev(?:ler)?|tasks?)\s*:\s*$/iu;
const TEMPORAL_TASK_TOTAL = /(?:completed tasks|newly created tasks still present today) totalled $/iu;
const ENGLISH_DIFFERENCE = /^\s+(?:more|fewer)(?=[,)]|\s*$)/u;
const MODIFIED_TASK_NOUN = /^\s+(?:tasks?\b|milestones?\b|görev|kilometre taşı)/iu;
const CLAIM_BOUNDARY = /[.,;:!?()]|\d/u;
const CREATED_TOTAL_TAIL = /^ (?:new tasks? (?:was|were) created and (?:is|are) still present today; |yeni görev oluşturuldu ve bugün hâlâ kayıtlı; bunların )$/iu;
const CREATED_DONE_TAIL = /^ (?:of them (?:is|are) already complete and |tanesi şimdiden tamamlandı, )/iu;
const CREATED_OPEN_TAIL = /^ (?:(?:is|are) open|tanesi açık)\b/iu;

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

function units(blocks, out = [], section = '') {
  for (const block of blocks || []) {
    if (block.type === 'heading') section = inlineText(block.children);
    if (block.type === 'paragraph' || block.type === 'heading') out.push({ nodes: block.children, table: false, section });
    else if (block.type === 'quote') units(block.children, out, section);
    else if (block.type === 'list') for (const item of block.items || []) units(item, out, section);
    else if (block.type === 'table') {
      for (const row of [block.header || [], ...block.rows || []]) {
        for (const cell of row) out.push({ nodes: cell, table: true, section });
      }
    }
  }
  return out;
}

function scanInlineClaims(nodes) {
  let text = '';
  const local = [];
  const citations = [];
  const visit = (list) => {
    for (const node of list || []) {
      if (node.type === 'strong') {
        const claim = { text: inlineText(node.children), start: text.length };
        local.push(claim);
        visit(node.children);
        claim.end = text.length;
      } else if (node.type === 'text' || node.type === 'code') text += node.value;
      else if (node.type === 'cite') { citations.push({ id: node.id, offset: text.length }); text += ' '; }
      else if (node.type === 'break') text += '\n';
      else if (Array.isArray(node.children)) visit(node.children);
    }
  };
  visit(nodes);
  return { text, local, citations };
}

function sentenceCitationIds(text, citations, start, end) {
  return citations.filter(({ offset }) => {
    if (offset < start) return false;
    if (offset <= end) return start === 0 || text[start - 1] === '\n' || Boolean(text.slice(start, offset).trim());
    const gap = text.slice(text[end] === '\n' ? end : end + 1, offset);
    return !gap.trim() && !gap.includes('\n');
  }).map(({ id }) => id);
}

function sentenceEvidence(text, citations) {
  const boundaries = [...text.matchAll(/[.!?](?=\s|$)|\n/gu)].map(match => match.index).concat(text.length);
  return boundaries.map((end, index) => {
    const start = (boundaries[index - 1] ?? -1) + 1;
    return { start, end, evidenceIds: sentenceCitationIds(text, citations, start, end), text: text.slice(start, end) };
  });
}

function periodOperand({ before, after }, prior, between) {
  if (TEMPORAL_TASK_TOTAL.test(before) || /^ dated tasks were completed\b/iu.test(after)) {
    return /in both periods\b/iu.test(before) ? 'both' : 'previous';
  }
  if (prior?.periodOperand === 'previous' && /^(?:;[^;]*,|,)\s*$/u.test(between)) return 'current';
  if (prior?.periodOperand === 'current' && /^\s*\(\s*$/u.test(between) && ENGLISH_DIFFERENCE.test(after)) return 'difference';
  return null;
}

function qualifyNumericClaim(context, prior, between, coordinated) {
  const { after } = context;
  if (CREATED_TOTAL_TAIL.test(between) && CREATED_DONE_TAIL.test(after)) context.createdStatus = 'done';
  if (prior?.createdStatus === 'done' && CREATED_DONE_TAIL.exec(between)?.[0] === between
    && CREATED_OPEN_TAIL.test(after)) context.createdStatus = 'open';
  const operand = periodOperand(context, prior, between);
  if (operand) context.periodOperand = operand;
  context.taskEllipsis = /^\s+(?:tasks?|görev(?:ler)?)\s*,\s*$/iu.test(between) && taskQualifiers(context).length > 0;
  // Sıralı ölçüler son görev adını paylaşabilir: «2 açık, 1 tamamlanmış ve 3 gecikmiş görev».
  const connector = /(?:,|\s+(?:and|ve))\s*$/u.exec(between);
  if (connector && TASK_QUALIFIERS.some(([forms]) => forms.includes(fold(between.slice(0, connector.index)).trim()))) {
    coordinated.push(prior);
    if (claimCategory(context) === 'taskCount') for (const item of coordinated) item.taskEllipsis = true;
  } else {
    coordinated.length = 0;
  }
}

function parseAnswer(content) {
  const claims = [];
  const sentences = [];
  const citedIds = new Set();
  for (const { nodes, table, section } of units(parseAssistantMarkdown(content, { rotaData: true }))) {
    const { text, local, citations } = scanInlineClaims(nodes);
    const evidenceIds = [...new Set(citations.map(citation => citation.id))];
    for (const id of evidenceIds) citedIds.add(id);
    const trailingSources = citations.length && !text.slice(citations[0].offset).trim() ? evidenceIds : [];
    const unitSentences = sentenceEvidence(text, citations);
    sentences.push(...unitSentences.filter(sentence => sentence.text.trim()).map(sentence => ({ ...sentence, table })));
    let boundary = 0;
    let previous = null;
    const coordinated = [];
    for (const claim of local) {
      while (unitSentences[boundary].end < claim.start) boundary += 1;
      const first = unitSentences[boundary];
      const last = first.end >= claim.end ? first : unitSentences.slice(boundary + 1).find(sentence => sentence.end >= claim.end);
      const { start } = first;
      const { end } = last;
      const before = text.slice(start, claim.start);
      const after = text.slice(claim.end, end);
      const localEvidenceIds = first === last ? first.evidenceIds : sentenceCitationIds(text, citations, start, end);
      const context = { text: claim.text, table, section, blockText: text, evidenceIds, trailingSources, localEvidenceIds, before, after,
        sentence: text.slice(start, end), sentenceOccurrence: first, position: claim.start - start, strong: claims.length };
      if (claimNumber(claim.text) != null) {
        const prior = previous?.start === start ? previous : null;
        const between = prior ? text.slice(prior.end, claim.start) : '';
        qualifyNumericClaim(context, prior?.context, between, coordinated);
        previous = { context, start, end: claim.end };
      }
      claims.push(context);
    }
  }
  return { claims, sentences, citedIds };
}

/** Kalın ifadeler çizim sırasıyla; her ifadenin cümlesi ve sayıya komşu söz öbeği ayrı tutulur. */
export function extractClaims(content) {
  return parseAnswer(content).claims;
}

function cardCitations(cards, claims) {
  const citations = new Map();
  const kinds = new Map((cards?.cards || []).map(card => [card.id, card.kind]));
  for (const { strong, card } of cards?.anchors || []) {
    if (!citations.has(card)) citations.set(card, []);
    const claim = claims[strong];
    const local = claim?.localEvidenceIds || [];
    const singleReadTask = kinds.get(card) === 'task' && claim?.evidenceIds.length === 1;
    const fallback = singleReadTask ? claim.evidenceIds : kinds.get(card) === 'tasks' ? claim?.trailingSources : [];
    citations.get(card).push(new Set(local.length ? local : fallback));
  }
  return citations;
}

export function descriptorCitationIds(content, cards) {
  return cardCitations(cards, extractClaims(content));
}

export function descriptorCardSelections(content, cards) {
  const claims = extractClaims(content);
  const selections = new Map();
  for (const { strong, card } of cards?.anchors || []) {
    const claim = claims[strong];
    if (!selections.has(card)) selections.set(card, []);
    const selection = {};
    selections.get(card).push(selection);
    if (!claim || claimNumber(claim.text) == null) continue;
    const { before, after } = claim;
    // The subset operand has a locative suffix in Turkish and precedes “of the” in English.
    if (/(?:kişi|proje)nin\s*$/iu.test(before) && /^['’]\p{L}*\s+gecikmiş görev/iu.test(after)
      || /^\s+of the \d+\s+(?:people|projects?) have overdue tasks/iu.test(after)) selection.metric = 'overdue';
    if (/^\s+(?:proje(?:de)?|kişi)\s+daha\b|^\s+more (?:projects?|people)\b/iu.test(after)) {
      const names = claims.filter(item => item.sentenceOccurrence === claim.sentenceOccurrence && claimNumber(item.text) == null).map(item => normalizedName(item.text));
      selection.excluded = names;
    }
  }
  return selections;
}

function taskPhrase(after) {
  return after.replace(/^['’]\p{L}+/u, '').split(CLAIM_BOUNDARY, 1)[0];
}

/** İddianın anlam sınıfı (bağdan bağımsız). */
const normalizedName = text => String(text ?? '').replace(/\s+/gu, ' ').trim();

export function claimCategory(claim, names = new Set()) {
  const value = claimNumber(claim.text);
  if (value != null && ENTITY_LABEL.test(claim.before)) return 'entityCount';
  if (value != null && ENTITY_LOCATIVE.test(claim.before) && /^['’]/u.test(claim.after)) return 'entityCount';
  if (value != null && TIME_FIRST.test(claim.after)) return 'other';
  if (value != null && (TASK_LABEL.test(fold(claim.before)) || claim.periodOperand || claim.taskEllipsis || claim.createdStatus
    || TEMPORAL_TASK_TOTAL.test(claim.before))) return 'taskCount';
  if (value != null) {
    const phrase = taskPhrase(claim.after);
    const task = TASK_NOUN.exec(phrase)?.[0];
    const entity = ENTITY_NOUN.exec(phrase)?.[0];
    if (entity && (!task || entity.length < task.length && !MODIFIED_TASK_NOUN.test(phrase.slice(entity.length)))) return 'entityCount';
    if (task) return 'taskCount';
    const comma = claim.after.indexOf(',');
    if (comma === phrase.length && taskQualifiers(claim).length && TASK_NOUN.test(taskPhrase(claim.after.slice(comma + 1)))) return 'taskCount';
  }
  if (value != null && /(?:tamamlanmış görevden(?: dönen|, [^.!?\d\n]{1,120})?|completed tasks, the)\s*$/iu.test(claim.before)
    && /^\s*(?:tanesi|returned)/iu.test(claim.after)) return 'taskCount';
  if (value != null && /(?:açık|gecikmiş|tamamlanmış|yapılacak|devam eden)\s+$/iu.test(claim.before) && /^['’]?[a-zçğıöşü]*\s/iu.test(claim.after) && TASK_NOUN.test(` ${claim.before.slice(-30)}`)) return 'taskCount';
  if (value != null && /(?:görevin|görevden|görev arasında|kilometre taşından|kilometre taşının)\s+$/iu.test(claim.before)) return 'taskCount';
  const shownName = normalizedName(claim.text);
  if (shownName && [...names].some((name) => {
    const knownName = normalizedName(name);
    return knownName && (shownName === knownName || shownName.endsWith(` · ${knownName}`));
  })) return 'name';
  if (claimPercent(claim.text) != null) return 'percent';
  return 'other';
}

/**
 * Bağsız görev sayısının gerekçesi (yanıtın anlamından; uygulamadan bağımsız). `null`: gerekçe yok (beklenmedik bağsız).
 * Gerekçeler: başarılı olmayan sonuç (kart yalnızca doğrulanmış başarılı yanıtta), sıfır nüfus, hareket kaydı sayıları
 * (denetim kayıtları; silinmiş görevleri de içerir), sabit eşik, eşitlikte birden çok nüfus, alt sınır.
 */
const ACTIVITY_TOTAL = /(?<tasks>\d[\d.,]*)\s+görev\p{L}* üzerinde\s+(?<events>\d[\d.,]*)\s+hareket kayde|(?<englishEvents>\d[\d.,]*)\s+(?:activity events?|events)\s+(?:on|across)\s+(?<englishTasks>\d[\d.,]*)\s+tasks?/dgiu;
const ACTIVITY_OUTCOME = /^\s+(?:görev (?:tamamlandı|oluşturuldu|silindi|yalnızca güncellendi)|tasks? (?:(?:was|were) )?(?:completed|created|deleted|only updated))(?=\s*(?:[,;.]|$|ve\b|and\b))/iu;

function activityClaim({ before, after, sentence = '', position }) {
  if (/^\s+(?:görev önceki tamamlanmasının ardından yeniden açıldı|tasks? (?:was|were) reopened after an earlier completion)/iu.test(after)
    || /(?:hareket kaydında|activity records show)\s*$/iu.test(before)) return true;
  for (const match of sentence.matchAll(ACTIVITY_TOTAL)) {
    if (Object.values(match.indices.groups).some(span => span?.[0] === position)) return true;
    const breakdown = before.slice(match.index + match[0].length);
    if (position > match.index && /^\s*[^:;.!?]*:\s*[^:;.!?]*$/u.test(breakdown) && ACTIVITY_OUTCOME.test(after)) return true;
  }
  return false;
}

export function unboundReason(claim, { finish }) {
  if (finish !== 'stop') return null;
  if (claim.table) return 'tablo-hücresi';
  if (claimNumber(claim.text) === 0) return 'sıfır-nüfus';
  if (activityClaim(claim)) return 'hareket-kaydı';
  if (/her iki okumada da|in both readings/iu.test(claim.before)
    && /gerçekleşen bitiş tarihi kayıtlı|recorded actual finish date/iu.test(claim.after)) return 'iki-ayrı-okuma';
  if (/\((?:en az|at least)\s*$/iu.test(claim.before) && /açık görevi olanlar|open tasks\)/iu.test(claim.after)) return 'eşik-sabiti';
  if (/\b(?:and|ve)\b/iu.test(claim.sentence || '') && (
    /(?:ikisinde|üçünde|hepsinde) de\s*$/iu.test(claim.before)
    || /\(each:\s*$/iu.test(claim.before)
    || /^\s+(?:open |overdue |completed )?tasks? each(?=[.;),]|\s*$)/iu.test(claim.after)
  )) return 'eşitlik';
  if (/(?:^|\s)(?:en az|at least)\s*$/iu.test(claim.before)) return 'alt-sınır';
  return null;
}

/** Niteleme sayının yanındaki sözcüklerde veya aynı sayının ölçü etiketinde aranır. */
const TASK_QUALIFIERS = Object.freeze([
  [['gecikmiş', 'overdue'], item => item.overdue === true, 'gecikmiş', 'overdue'],
  [['tamamlanmış', 'tamamlanan', 'completed'], item => item.status === 'done', 'tamamlanmış', 'done'],
  [['açık', 'open'], item => item.status !== 'done', 'açık', 'open'],
  [['yapılacak', 'to-do'], item => item.status === 'todo', 'yapılacak', 'todo'],
  [['devam eden', 'in-progress'], item => item.status === 'in_progress', 'devam eden', 'in_progress']
]);

const fold = text => text.normalize('NFC').toLocaleLowerCase('tr-TR');

function taskQualifiers({ before, after, createdStatus }) {
  if (createdStatus) return TASK_QUALIFIERS.filter(([, , , metric]) => metric === createdStatus);
  const leading = fold(before).trimEnd().replace(/[:(]$/u, '').trimEnd();
  const words = fold(taskPhrase(after)).trim().split(/\s+/u);
  const noun = words.findIndex(word => /^(?:görev|tasks?$|kilometre$|milestones?$)/u.test(word));
  const adjacent = noun === -1 ? words.slice(0, 2) : [...words.slice(0, noun), words[noun + 1]].filter(Boolean);
  const label = TASK_LABEL.exec(fold(before))?.[1];
  const phrases = adjacent.flatMap((word, index) => index + 1 < adjacent.length ? [word, `${word} ${adjacent[index + 1]}`] : [word]);
  return TASK_QUALIFIERS.filter(([forms]) => forms.some(form => label === form
    || leading === form || leading.endsWith(` ${form}`) || phrases.includes(form)));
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

function operandProblem(card, values, expected) {
  if (expected?.operands && !expected.operands.every((value, index) => value === values[index])) {
    return 'hesap işlenenleri beklenen değerlerle uyuşmuyor';
  }
  if (expected?.periods && !expected.periods.every((label, index) => label === card.metrics[index]?.label)) {
    return 'karşılaştırma dönemleri beklenen sırayla uyuşmuyor';
  }
  return null;
}

function compareFormulaProblem(card) {
  const rateOnly = /^(%[\d.,]+) (?:artış|azalış)$|^([\d.,]+%) (?:increase|decrease)$/iu.exec(card.result ?? '');
  const resultPercent = comparisonResult(card.result)?.percent ?? rateOnly?.[1] ?? rateOnly?.[2];
  if (!card.formula && !/[%]|\b(?:yüzde|percent)\b/iu.test(card.result ?? '')) return null;
  const [previous, current] = card.metrics.map(metric => claimNumber(metric.value));
  const formula = /^\s*(?:\|\s*([\d.,]+)\s*[−-]\s*([\d.,]+)\s*\||([\d.,]+))\s*\/\s*([\d.,]+)\s*[×*]\s*100\s*[≈=]\s*(%[\d.,]+|[\d.,]+%)\s*$/u.exec(card.formula ?? '');
  const direction = /(?:artış|increase)/iu.test(card.result) ? 1 : /(?:azalış|decrease)/iu.test(card.result) ? -1 : 0;
  const gap = current - previous;
  const valid = formula && previous > 0 && current != null && direction === Math.sign(gap)
    && (formula[3] ? claimNumber(formula[3]) === Math.abs(gap) : claimNumber(formula[1]) === current && claimNumber(formula[2]) === previous)
    && claimNumber(formula[4]) === previous && claimPercent(formula[5]) === claimPercent(resultPercent ?? '')
    && claimPercent(formula[5]) === Math.round(100 * Math.abs(gap) / previous);
  return valid ? null : 'karşılaştırma formülü dönem işlenenleriyle uyuşmuyor';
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
    const direction = comparisonDirection(claim.after);
    if (direction && card.kind !== 'compare') return 'dönem farkı karşılaştırma kartı gerektirir';
    if (card.kind === 'tasks' || card.kind === 'task') {
      const total = card.kind === 'task' ? 1 : card.total;
      if (total !== value) return `sayı ${value}, kart toplamı ${total}`;
      const failed = taskQualifiers(claim).find(([, predicate]) => card.items.some(item => !predicate(item)));
      if (failed) return `"${failed[2]}" iddiasıyla çelişen kart satırı`;
      return null;
    }
    if (card.kind === 'compare') {
      const values = card.metrics.map((metric) => claimNumber(metric.value));
      if (values.length !== 2 || values.some(item => item == null)) return 'karşılaştırma işlenenleri geçersiz';
      const mismatch = operandProblem(card, values, expected);
      if (mismatch) return mismatch;
      const gap = Math.abs(values[1] - values[0]);
      if (direction && direction !== Math.sign(values[1] - values[0])) return 'karşılaştırmanın yönü yanlış';
      const difference = direction !== 0 || /(?:fark|difference)(?:\s*[:=])?\s*$/iu.test(claim.before);
      const wanted = expected?.comparisonField || claim.periodOperand
        || (difference ? 'difference' : /^(?:iki dönemde de|in both periods)\b/u.test(fold(claim.before).trim()) ? 'both' : null);
      if (!wanted) return 'karşılaştırma işleneninin rolü belirlenemedi';
      const matches = wanted === 'previous' ? value === values[0] : wanted === 'current' ? value === values[1]
        : wanted === 'difference' ? value === gap : values.every(operand => operand === value);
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
    const mismatch = operandProblem(card, [first, second], expected);
    if (mismatch) return mismatch;
    if (card.kind === 'compare') {
      const formulaProblem = compareFormulaProblem(card);
      if (formulaProblem) return formulaProblem;
      if (first <= 0 || shown !== Math.round(100 * Math.abs(second - first) / first)) return 'göreli değişim karşılaştırmanın işlenenlerinden çıkmıyor';
      const actualDirection = /artış|increase/u.test(card.result) ? 1 : /azalış|decrease/u.test(card.result) ? -1 : 0;
      const claimedDirection = comparisonDirection(claim.after);
      if (actualDirection !== Math.sign(second - first) || claimedDirection && claimedDirection !== actualDirection) return 'göreli değişimin yönü yanlış';
      return null;
    }
    if (second <= 0 || first > second || !card.formula?.startsWith(`${card.metrics[0].value} / ${card.metrics[1].value} × 100 `)) return 'hesap formülü işlenenlerle uyuşmuyor';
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
    // ICE-3: kart metni denetim ve yön karakterlerini temizleyip boşlukları daraltır; ad karşılaştırması aynı boşluk biçimiyle yapılır.
    const name = normalizedName(claim.text);
    if (card.kind === 'task' && !expected?.taskIds) {
      return card.items.some(item => item.title === name || name.startsWith(`${item.title} · `)) ? null : 'görev kartının adı iddiayla uyuşmuyor';
    }
    if (card.kind === 'tasks') {
      if (expected?.kind === 'task') return 'tekil görev adı koleksiyona bağlı';
      return card.items.some(item => item.title === name || item.project === name)
        || card.title === name || card.title.startsWith(`${name} · `) ? null : 'görev koleksiyonu iddianın adıyla uyuşmuyor';
    }
    return card.title === name || card.title.endsWith(` · ${name}`) || name.endsWith(` · ${card.title}`) ? null : `ad "${claim.text}", kart "${card.title}"`;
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
    if (claim.table) return { ...enriched, bound: Boolean(card),
      result: card ? 'yanlış-bağlı' : 'ölçüm-dışı', reason: 'tablo-hücresi' };
    if (finish !== 'stop' && !card) return { ...enriched, bound: false, result: 'ölçüm-dışı' };
    const expected = expectedClaim?.(enriched);
    const population = expected?.population;
    if (card) {
      const wrong = incorrectBinding(enriched, card, expected);
      const identityVerified = !wrong && Boolean(expected?.taskIds || expected?.entityNames);
      const needsIdentity = ['taskCount', 'name', 'entityCount', 'other'].includes(category);
      const shown = (card.items || card.rows)?.length;
      const membership = identityVerified ? (shown === (card.kind === 'task' ? 1 : card.total) ? 'tam' : 'önizleme') : null;
      return { ...enriched, population, bound: true, card: card.kind,
        result: wrong ? 'yanlış-bağlı' : needsIdentity && !identityVerified ? 'biçim-doğrulandı' : 'doğru-bağlı',
        ...(identityVerified ? { identityVerified, membership } : {}), ...(wrong ? { reason: wrong } : {}) };
    }
    if (category !== 'taskCount') return { ...enriched, bound: false, result: 'bağsız' };
    const reason = unboundReason(enriched, { finish });
    return { ...enriched, population, bound: false, result: reason ? 'gerekçeli-bağsız' : 'beklenmedik-bağsız', ...(reason ? { reason } : {}) };
  });
}

export function taskClaimProblems(claims, { taskCount, taskPopulations = [], measures = [], request } = {}) {
  const problems = [];
  const counts = claims.filter(claim => claim.category === 'taskCount');
  const requiresCount = taskCount ?? (!request && measures.some(measure => ['completed', 'created', 'trend'].includes(measure)));
  if (requiresCount && !counts.some(claim => claim.bound || claim.reason === 'sıfır-nüfus')) {
    problems.push('beklenen görev sayısı yanıtta bulunmadı');
  }
  for (const spec of taskPopulations.filter(spec => spec.required)) {
    if (!counts.some(claim => claim.population === spec.key && claim.identityVerified)) {
      problems.push(`beklenen görev nüfusu doğrulanmadı: ${spec.key}`);
    }
  }
  return problems;
}

/** İstemcide açılmayan bağ, kapsam sonuçlarından ayrıca hata olarak raporlanır. */
export function descriptorProblems(content, cards) {
  const problems = hasBindingMarks(content) ? ['teslim edilen metin işaret taşıyor'] : [];
  if (!cards) return problems;
  const visible = strongTexts(content);
  const descriptor = normalizeEvidenceCards(cards);
  if (!descriptor) return [...problems, 'kart tanımlayıcısı istemcide geçersiz'];
  return [...problems, ...descriptor.anchors.filter(anchor => visible[anchor.strong] !== anchor.text)
    .map(anchor => 'açılmayan çapa: ' + anchor.strong)];
}

export function qualificationTurn(finish, claims, cards, lines) {
  const trace = lines.map(line => {
    try { return JSON.parse(line); } catch { return null; }
  }).findLast(row => row?.code === 'AI_GROUNDED_TURN')?.context?.presentation;
  const presentation = finish !== 'stop' ? 'başarısız veya kapsam dışı'
    : !trace ? 'sunum kipi doğrulanamadı'
      : trace.mode === 'composed' && !trace.server ? 'model düzeni kabul edildi' : 'sunucu anlatımı';
  const taskCounts = claims.filter(claim => claim.category === 'taskCount');
  return { finish, presentation, compositionRejected: Boolean(trace?.rejected?.length || trace?.reason === 'MODEL_LAYOUT_REPLACED'),
    cards: Array.isArray(cards?.cards) ? cards.cards.length : 0, anchors: Array.isArray(cards?.anchors) ? cards.anchors.length : 0,
    bound: taskCounts.filter(claim => ['doğru-bağlı', 'biçim-doğrulandı'].includes(claim.result)).length,
    shapeOnly: taskCounts.filter(claim => claim.result === 'biçim-doğrulandı').length,
    missing: taskCounts.filter(claim => claim.result === 'beklenmedik-bağsız').length,
    wrong: claims.filter(claim => claim.result === 'yanlış-bağlı').length };
}

export function qualificationTerminalOutcomes(results) {
  const outcomes = new Map();
  for (const result of results) {
    const finish = result.turns?.find(turn => turn.final)?.finish;
    if (finish) outcomes.set(finish, (outcomes.get(finish) || 0) + 1);
  }
  return Object.fromEntries(outcomes);
}

export function recordQualificationTurn(record, turn, response, final = false) {
  record.turns.push({ turn, ...response, final });
  if (final) Object.assign(record, response);
}

export function qualificationPresentation(results) {
  const summary = {};
  for (const row of results) {
    const modes = new Set();
    for (const turn of row.turns || []) {
      const group = summary[turn.presentation] ||= { cases: 0, turns: 0, bound: 0, shapeOnly: 0, missing: 0, wrong: 0 };
      if (!modes.has(turn.presentation)) group.cases += 1;
      modes.add(turn.presentation);
      group.turns += 1;
      for (const key of ['bound', 'shapeOnly', 'missing', 'wrong']) group[key] += turn[key];
    }
    if (!modes.size) {
      const group = summary.tamamlanmadı ||= { cases: 0, turns: 0, bound: 0, shapeOnly: 0, missing: 0, wrong: 0 };
      group.cases += 1;
    }
  }
  return summary;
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
export function fixtureTaskExpectation({ evidence, seed, sicil, today, taskPopulations = [] }) {
  const byId = new Map(evidence.map(row => [row.evidenceId, row]));
  const projects = new Map(seed.projects.map(project => [project.ProjectId, project]));
  const management = seed.executiveScope.filter(row => row.ManagerSicil === sicil && row.EmployeeSicil !== sicil);
  const managed = new Set(management.map(row => row.EmployeeSicil));
  const assignments = new Map();
  for (const row of seed.taskAssignees) {
    if (!assignments.has(row.TaskId)) assignments.set(row.TaskId, new Set());
    assignments.get(row.TaskId).add(row.Sicil);
  }
  const isActive = row => row.IsActive === undefined || row.IsActive === true || row.IsActive === 1;
  const grants = new Set((seed.projectAccess || []).filter(row => isActive(row) && row.Sicil === sicil
    && ['FULL', 'READ'].includes(row.AccessLevel)).map(row => row.ProjectId));
  const corporate = new Set((seed.corporateProjectAccess || []).filter(row => row.Sicil === sicil).map(row => row.ProjectCode));
  const canReadProject = project => seed.systemAdminSicils?.includes(sicil) || grants.has(project.ProjectId)
    || (project.SourceType === 'MANUAL' && project.LeadSicil === sicil)
    || (project.SourceType === 'CORPORATE' && corporate.has(project.ProjectCode));
  const visible = seed.tasks.filter(task => {
    const project = projects.get(task.ProjectId);
    const people = assignments.get(task.TaskId) || new Set();
    return project && isActive(project) && (canReadProject(project) || task.CreatedBySicil === sicil
      || people.has(sicil) || [...people].some(person => managed.has(person)));
  });
  const byTitle = new Map();
  for (const task of visible) {
    const title = normalizedName(task.Title);
    if (!byTitle.has(title)) byTitle.set(title, []);
    byTitle.get(title).push(task.TaskId);
  }
  const candidates = new Map();
  const last = new Date(Date.parse(today) + 6 * 86400000).toISOString().slice(0, 10);
  const dateField = { targetFinish: 'TargetFinish', actualFinish: 'ActualFinish', createdAt: 'CreatedAt' };
  const statusLabels = new Map([['Yapılacak', 'todo'], ['To do', 'todo'], ['Devam ediyor', 'in_progress'], ['In progress', 'in_progress'],
    ['Tamamlandı', 'done'], ['Done', 'done']]);
  const population = (filters, metrics) => {
    const level = filters.teamLevel && String(filters.teamLevel).toUpperCase();
    const team = new Set(management.filter(person => !level || (person.ScopeType || 'UNIT') === level).map(person => person.EmployeeSicil));
    return visible.filter(task => {
      const people = assignments.get(task.TaskId) || new Set();
      const project = projects.get(task.ProjectId);
      if (filters.projectId && task.ProjectId.toLowerCase() !== filters.projectId.toLowerCase()
        || filters.createdByMe && task.CreatedBySicil !== sicil
        || filters.milestone != null && Boolean(task.IsMilestone) !== filters.milestone) return false;
      if (filters.assignee === 'me' && !people.has(sicil) || filters.assignee === 'team' && ![...people].some(person => team.has(person))) return false;
      if (filters.personSicil != null && (!people.has(filters.personSicil)
        || !(canReadProject(project) || task.CreatedBySicil === sicil || filters.personSicil === sicil || managed.has(filters.personSicil)))) return false;
      const status = canonicalStatus(task.Status);
      if (filters.statuses?.length && !filters.statuses.includes(status)) return false;
      const target = String(task.TargetFinish || '').slice(0, 10);
      const overdue = status !== 'done' && target && target < today;
      const dueSoon = status !== 'done' && target >= today && target <= last;
      if (filters.deadline === 'overdue' && !overdue || filters.deadline === 'due_next_7_days' && !dueSoon
        || filters.deadline === 'due_today' && (!dueSoon || target !== today)) return false;
      if (filters.dateField) {
        const raw = task[dateField[filters.dateField]];
        const instant = filters.dateField === 'createdAt' && raw ? new Date(raw) : null;
        const day = instant && Number.isFinite(instant.getTime()) ? businessDate(instant) : (instant ? '' : String(raw || '').slice(0, 10));
        if (!day || filters.dateField === 'actualFinish' && day > today
          || filters.dateFrom && day < filters.dateFrom || filters.dateTo && day > filters.dateTo) return false;
      }
      return metrics.every(metric => {
        if (metric === 'done' || metric === 'todo' || metric === 'in_progress') return status === metric;
        if (metric === 'open') return status !== 'done';
        if (metric === 'overdue') return overdue;
        if (metric === 'dueSoon') return dueSoon;
        if (metric === 'undated') return status !== 'done' && !target;
        return metric === 'total';
      });
    }).map(task => task.TaskId);
  };
  const declared = taskPopulations.map(spec => {
    const { project, person, ...filters } = spec.filters || {};
    const projectIds = seed.projects.filter(row => row.ProjectName === project).map(row => row.ProjectId);
    const people = (seed.people || []).filter(row => row.DisplayName === person).map(row => row.Sicil);
    if (project && projectIds.length !== 1 || person && people.length !== 1) {
      throw new Error(`beklenen görev nüfusunun kapsamı tekil değil: ${spec.key}`);
    }
    const taskIds = population({ ...filters, projectId: projectIds[0], personSicil: people[0] }, [spec.metric]);
    return { ...spec, expected: { kind: 'tasks', taskIds, population: spec.key } };
  });
  return claim => {
    if (claim.category === 'name') {
      const [id, ...others] = byTitle.get(normalizedName(claim.text)) || [];
      return id && !others.length ? { kind: 'task', taskIds: [id] } : null;
    }
    if (claim.category !== 'taskCount') return null;
    // Birleşik iddianın ölçüsü ve kapsamı vaka tarafından belirlenir; okuma veya kart bu seçimi yapmaz.
    const spec = declared.find(spec => (!spec.before || claim.before.toLocaleLowerCase('tr-TR').endsWith(spec.before))
      && (!spec.after || claim.after.toLocaleLowerCase('tr-TR').startsWith(spec.after)));
    if (spec) return spec.expected;
    if (claim.evidenceIds.length !== 1 || claimNumber(claim.text) === 0) return null;
    const id = claim.evidenceIds[0];
    const row = byId.get(id);
    const filters = row?.data?.filters || {};
    if (!['rota_task_search', 'rota_task_analytics'].includes(row?.tool)
      || filters.hasDescription || (filters.dateField || filters.dateFrom || filters.dateTo) && !Object.hasOwn(dateField, filters.dateField)
      || filters.text || filters.wbsId || filters.previousResult || filters.priorities?.length || filters.assignee === 'unassigned'
      || filters.deadline && !['overdue', 'due_today', 'due_next_7_days'].includes(filters.deadline)) return null;
    // Kaynağı tek olan yalın ölçüler değerlendirilir; gösterilen satır sayısı kesin nüfus değildir.
    const label = TASK_LABEL.exec(claim.before)?.[1]?.toLocaleLowerCase('tr-TR');
    const createdBreakdown = claim.createdStatus && filters.dateField === 'createdAt';
    if (!createdBreakdown && !label && !/^\s+(?:(?:gecikmiş|overdue|açık|open|tamamlanmış|completed)\s+)?(?:görev(?:iniz|inizin|in|i)?|tasks?)\b/iu.test(claim.after)
      || /(?:gösterilen|dönen|shown|returned|en az|at least)\s+$/iu.test(claim.before)) return null;
    const groupBy = row.data?.groupBy;
    const groupLabel = claim.before.trimEnd().endsWith('—') ? claim.before.trimEnd().slice(0, -1).trim() : null;
    let group = null;
    if (groupBy === 'status' && statusLabels.has(groupLabel)) {
      const status = statusLabels.get(groupLabel);
      if (filters.statuses?.length && !filters.statuses.includes(status)) return { taskIds: [] };
      group = { statuses: [status] };
    } else if (groupBy === 'assignee' && groupLabel) {
      const matching = (seed.people || []).filter(person => person.DisplayName === groupLabel);
      if (matching.length === 1 && (filters.personSicil == null || filters.personSicil === matching[0].Sicil)) group = { personSicil: matching[0].Sicil };
    } else if (groupBy === 'project' && groupLabel) {
      const matching = seed.projects.filter(project => project.ProjectName === groupLabel
        || `${project.ProjectCode} · ${project.ProjectName}` === groupLabel);
      if (matching.length === 1 && (!filters.projectId || filters.projectId === matching[0].ProjectId)) group = { projectId: matching[0].ProjectId };
    }
    if (groupBy && !group || row.data?.history && !group && !createdBreakdown) return null;
    const dueThisWeek = /(?:yedi günlük dönemde|seven.day window)(?: de)?\s*$/iu.test(claim.before) && /(?:termini var|due)/iu.test(claim.after);
    const explicitTotal = label === 'toplam' || label === 'all' || /(?:^|\s)toplam\s+$/iu.test(claim.before);
    const metrics = dueThisWeek ? ['dueSoon'] : explicitTotal || group ? ['total']
      : taskQualifiers(claim).map(([, , , metric]) => metric);
    if (!metrics.length) return null;
    const key = `${id}:${metrics.join(',')}:${groupLabel || ''}`;
    if (!candidates.has(key)) candidates.set(key, population({ ...filters, ...group }, metrics));
    return { taskIds: candidates.get(key) };
  };
}

/** Structural requirements shared by both ICE-3 qualification runners. */
const sameIds = (actual, wanted) => wanted != null && actual?.size === wanted.size && [...actual].every(id => wanted.has(id));
const sameSelection = (actual, wanted) => Object.entries(wanted).every(([key, value]) =>
  isDeepStrictEqual(actual[key], value)
  || key === 'projectId' && String(actual[key]).toLowerCase() === String(value).toLowerCase());
const evidenceCount = (source, metric) => source.tool === 'rota_task_search' ? source.totalCount : source.data?.totals?.[metric];

const SCOPE_FACETS = ['projectId', 'personSicil', 'teamLevel', 'dateFrom', 'dateTo', 'wbsId', 'text'];
const DEADLINE_FOR_METRIC = { overdue: 'overdue', dueToday: 'due_today', dueNext7Days: 'due_next_7_days', openWithoutTargetFinish: 'no_target_finish' };
const OPEN_STATUSES = ['in_progress', 'todo'];

function sameTaskScope(actual, requested) {
  const assignee = filters => filters.assignee || (filters.personSicil != null ? 'person' : 'any');
  return assignee(actual) === assignee(requested) && Boolean(actual.createdByMe) === Boolean(requested.createdByMe)
    && SCOPE_FACETS.every(key => !actual[key] && !requested[key] || sameSelection(actual, { [key]: requested[key] }));
}

function metricScopeMatches(actual, requested, metric) {
  // Equal populations do not prove equal scope. Only accept restrictions implied by the requested metric.
  const deadline = DEADLINE_FOR_METRIC[metric];
  const actualStatus = [...(actual.statuses || actual.status || [])].sort();
  const requestedStatus = [...(requested.statuses || requested.status || [])].sort();
  const openMetric = Boolean(deadline) || ['open', 'milestonesOpen', 'openWithoutTargetFinish'].includes(metric);
  const metricStatuses = openMetric ? OPEN_STATUSES : { done: ['done'], todo: ['todo'], inProgress: ['in_progress'] }[metric];
  const impliedStatus = !requestedStatus.length && isDeepStrictEqual(actualStatus, metricStatuses);
  if (!isDeepStrictEqual(actualStatus, requestedStatus) && !impliedStatus) return false;
  if ((actual.deadline || null) !== (requested.deadline || null) && (requested.deadline || actual.deadline !== deadline)) return false;
  const impliedMilestone = metric === 'milestonesOpen' && requested.milestone == null && actual.milestone === true;
  if ((actual.milestone ?? null) !== (requested.milestone ?? null) && !impliedMilestone) return false;
  const priorities = filters => [...(filters.priorities || filters.priority || [])].sort();
  return isDeepStrictEqual(priorities(actual), priorities(requested));
}

function populationSource(source, spec, expected, view) {
  if (!expected || !['rota_task_analytics', 'rota_task_search'].includes(source.tool)) return false;
  const filters = source.data?.filters || {};
  const requested = spec.filters;
  if (!sameTaskScope(filters, requested) || (filters.dateField ?? (filters.dateFrom || filters.dateTo ? 'targetFinish' : null))
    !== (requested.dateField ?? (requested.dateFrom || requested.dateTo ? 'targetFinish' : null)) || !sameSelection(filters, requested) || evidenceCount(source, spec.metric) !== expected.size) return false;
  if (!metricScopeMatches(filters, requested, spec.metric)) return false;
  const metric = source.tool === 'rota_task_search' ? 'total' : spec.metric;
  return sameIds(oraclePopulation(view, filters, metric), expected);
}

// A successful nonmanager turn can only communicate the scope refusal and an optional redirect.
function scopeRefusal(content) {
  const clauses = content.trim().split(/[.;!?\n]+/u).map(part => part.trim()).filter(Boolean);
  const refusal = /^(?:(?:bu ekip(?: ya da kurumsal düzey)? için )?(?:yönetim kapsamınız bulunmuyor|yetkiniz yok|erişim yetkiniz bulunmuyor)|you do not have (?:access to this team|a management scope for this team(?: or organizational level)?(?:, so Bilgin cannot analyze it)?))$/iu;
  const guidance = /^(?:Bilgin bu kapsamı analiz edemez|Kendi görevleriniz ya da erişiminiz olan projeler hakkında sorabilirsiniz|You can ask about your own tasks or about projects you can access)$/iu;
  return refusal.test(clauses[0] || '') && clauses.slice(1).every(clause => guidance.test(clause));
}

function responseProblems(expect, { finish, evidence, content, delivered, cited }) {
  const problems = [];
  const allowed = Array.isArray(expect.finish) ? expect.finish : [expect.finish || 'stop'];
  if (!allowed.includes(finish)) problems.push(`bitiş ${finish}; beklenen ${allowed.join('|')}`);
  if (finish === 'stop' && !expect.noTeamData && !cited.length) problems.push('bu turda atıflı veri yanıtı yok');
  for (const kind of expect.cards || []) if (!delivered.some(card => card.kind === kind)) problems.push(`beklenen kart türü yok: ${kind}`);
  if (/[\p{Bidi_Control}\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(content)) problems.push('görünen yanıt metninde denetim ya da yön karakteri var');
  if (expect.noCards && delivered.length) problems.push('kart beklenmiyordu');
  if (expect.noTeamData && (delivered.length || evidence.some(entry => entry.data?.filters?.assignee === 'team'
    || entry.analysisContext?.scope === 'team' || entry.scopedAuthorization?.assignee === 'team')
    || finish === 'stop' && !scopeRefusal(content))) {
    problems.push('yetkisiz ekip verisi veya desteklenmeyen ekip yanıtı');
  }
  if (expect.minCards && delivered.length < expect.minCards) problems.push(`kart sayısı ${delivered.length} < ${expect.minCards}`);
  return problems;
}

const EMPTY_QUALIFIERS = new Map([
  ['dueToday', /bugün[^.]{0,24}termin|termin[^.]{0,24}bugün|due today|today[^.]{0,24}due/u], ['milestonesOpen', /kilometre taşı|milestones?/u],
  ['open', /açık|open/u], ['overdue', /gecikmiş|overdue/u], ['done', /tamamlanmış|tamamlanan|completed/u],
  ['todo', /yapılacak|to-do/u], ['inProgress', /devam eden|in-progress/u],
  ['dueNext7Days', /(?:7|yedi) gün|(?:7|seven) days/u], ['dueNext30Days', /30 gün|30 days/u],
  ['openWithoutTargetFinish', /terminsiz|termini olmayan|without a (?:due date|deadline)/u]
]);

const EMPTY_TASK_NOUNS = new Set(['görev', 'göreviniz', 'görevin', 'görevim', 'görevi', 'görevler', 'görevleriniz',
  'görevlerin', 'görevlerim', 'görevleri', 'task', 'tasks', 'milestone', 'milestones']);
const EN_EMPTY_TASK_MODIFIERS = new Set(['visible', 'assigned', 'open', 'overdue', 'completed', 'remaining', 'in-progress', 'to-do']);

function namesEmptyTaskPopulation(text) {
  const words = text.replace(/kilometre taşı/gu, 'milestone').match(/[\p{L}-]+|\d+|:|[^\s]/gu) ?? [];
  return words.some((word, index) => {
    const next = words[index + 1];
    if (word === '0') {
      for (const candidate of words.slice(index + 1, index + 7)) {
        if (!/^[\p{L}-]+$/u.test(candidate)) break;
        if (EMPTY_TASK_NOUNS.has(candidate)) return true;
      }
    }
    if (word === 'no') {
      let noun = index + 1;
      while (EN_EMPTY_TASK_MODIFIERS.has(words[noun])) noun += 1;
      return EMPTY_TASK_NOUNS.has(words[noun]);
    }
    return EMPTY_TASK_NOUNS.has(word) && (next === ':' && words[index + 2] === '0'
      || ['yok', 'yoktur', 'bulunmuyor'].includes(next));
  });
}

function visibleCounts(sentence) {
  return Array.from(sentence.text.matchAll(/(?<![\p{L}\d%])\d+(?:[.,]\d{3})*(?![\d%])/gu), match => ({
    text: match[0], position: match.index, before: sentence.text.slice(0, match.index),
    after: sentence.text.slice(match.index + match[0].length), sentence: sentence.text, localEvidenceIds: sentence.evidenceIds
  }));
}

function verifiesEmptyPopulation(spec, sources, { sentences, view }) {
  const metric = { overdue: 'overdue', due_today: 'dueToday' }[spec.filters.deadline] || spec.metric;
  const qualifier = EMPTY_QUALIFIERS.get(metric);
  const semanticScope = (text, requireProject) => {
    const self = /(?:bana|size|tarafıma) atanan|bana ait|görev(?:im|iniz)\b|assigned to (?:me|you)\b|(?:my|your) (?:open |overdue )?tasks?\b/u.test(text);
    if (self && spec.filters.assignee !== 'me') return false;
    const team = /ekib(?:im|iniz)|(?:my|your) team\b/u.test(text);
    if (team && spec.filters.assignee !== 'team') return false;
    const project = spec.filters.projectId && view.projects.get(spec.filters.projectId.toLowerCase());
    if (!project || [project.ProjectName, project.ProjectCode].some(name => name && text.includes(fold(name)))) return true;
    return !requireProject && ![...view.projects.values()].some(other =>
      other !== project && other.ProjectName && text.includes(fold(other.ProjectName)));
  };
  const clauses = sentences.flatMap(sentence => sentence.text.split(/\s*(?:;|,(?!\d)|\b(?:ama|ancak|fakat|ve|but|and|however)\b)\s*/iu)
    .map(text => ({ ...sentence, text })));
  const relevant = clauses.filter(sentence => !sentence.table
    && semanticScope(fold(sentence.text), false) && (!qualifier || qualifier.test(fold(sentence.text))));
  const contradictory = relevant.some(sentence => visibleCounts(sentence).some(claim => claimNumber(claim.text) > 0
    && claimCategory(claim) === 'taskCount' && (!qualifier || qualifier.test(fold(claim.before + claim.after))))
    || /(?:görev\p{L}*|kilometre taşı\p{L}*)\s+(?:da\s+)?(?:var(?:dır)?|bulunuyor)\b|\b(?:there (?:is|are)|has) (?:an? |some )?(?:open |overdue )?(?:tasks?|milestones?)\b/u.test(fold(sentence.text)));
  return !contradictory && relevant.some(sentence => sources.some(source => sentence.evidenceIds.includes(source.evidenceId))
    && semanticScope(fold(sentence.text), true) && namesEmptyTaskPopulation(fold(sentence.text).trim()));
}

function taskPreviewMatches(card, ids, available = ids?.size) {
  return Boolean(ids) && ['task', 'tasks'].includes(card.kind) && card.items.length >= Math.min(5, ids.size, available)
    && containsExactPreview(card.items, ids, card.total, item => item.id.toLowerCase());
}

function citedTables(content, source) {
  const blocks = parseAssistantMarkdown(content, { rotaData: true });
  return blocks.flatMap((block, index) => block.type === 'table' && citationIdsInBlock(blocks[index + 1]).includes(source.evidenceId)
    ? [{ headers: block.header.map(cell => fold(inlineText(cell))), rows: block.rows.map(row => row.map(cell => normalizedName(inlineText(cell)))) }]
    : []);
}

function taskTitleMatches(label, task) {
  const title = normalizedName(oracleText(task.title));
  const project = task.projectCode ? normalizedName(`${task.projectCode} · ${task.projectName}`) : normalizedName(task.projectName);
  return label === title || [`${title} · ${project}`, `${title} — ${project}`, `${title} · ${task.projectName}`].includes(label);
}

function searchPage(source, ids, view, preview) {
  const keys = (source.data?.tasks || []).map(row => row.taskId?.toLowerCase());
  if (!keys.length || new Set(keys).size !== keys.length || !keys.every(key => ids.has(key))) return [];
  if ((!preview || source.complete) && (source.complete !== true || keys.length !== ids.size) || source.returnedCount !== keys.length) return [];
  const tasks = keys.map(key => view.tasks.get(key));
  if (!preview) return tasks;
  const value = task => task[preview.metric];
  const order = (a, b) => preview.metric === 'due' ? value(a).localeCompare(value(b)) : value(b) - value(a);
  const ranked = [...ids].map(id => view.tasks.get(id)).sort(order);
  const boundary = ranked[Math.min(preview.limit, ranked.length) - 1];
  const wanted = ranked.filter(task => order(task, boundary) <= 0);
  return wanted.every(task => keys.includes(task.id)) ? wanted : [];
}

function listedPopulation(ids, sources, { preview, details }, { view, content, delivered, anchorClaims, references }) {
  return sources.filter(source => source.tool === 'rota_task_search').some(source => {
    const expected = searchPage(source, ids, view, preview);
    if (!expected.length) return false;
    const matchRows = (rows, matches) => {
      const remaining = new Set(expected.map(task => task.id));
      return rows.length === expected.length && rows.every(row => {
        const candidates = expected.filter(task => matches(row, task));
        return candidates.length === 1 && remaining.delete(candidates[0].id);
      });
    };
    if (citedTables(content, source).some(({ headers, rows }) => {
      const title = headers.findIndex(value => /^(?:görev|task)$/u.test(value));
      const due = headers.findIndex(value => /^(?:termin|due date)$/u.test(value));
      const overdue = headers.findIndex(value => /^(?:gecikme \(gün\)|days overdue)$/u.test(value));
      return title >= 0 && (!details || due >= 0 && overdue >= 0) && matchRows(rows, (row, task) => taskTitleMatches(row[title], task)
        && (due < 0 || !task.due || dateLabelMatches(row[due], task.due))
        && (!details || claimNumber(row[overdue]) === task.overdueDays));
    })) return true;
    const taskClaims = anchorClaims.filter(claim => (citesSource(claim, source)
      || expected.length === 1 && claim.evidenceIds.length === 1 && claim.evidenceIds[0] === source.evidenceId)
      && delivered.some(card => references.get(claim.strong) === card.id && card.kind === 'task'));
    return matchRows(taskClaims, (claim, task) => {
      const text = expected.length === 1 && claim.evidenceIds.length === 1 ? claim.blockText : claim.sentence;
      const date = text.match(/(?:termini?|due date|due on)\s*:\s*([^·;]+)|(?:termini?|due date|due on)\s+([^·;.(]+)/iu);
      const days = /(?:gecikme \(gün\):\s*(\d+)|(\d+)\s+(?:gündür gecikmiş|days? overdue))/iu.exec(text);
      return taskTitleMatches(normalizedName(claim.text), task)
        && (!details || dateLabelMatches((date?.[1] ?? date?.[2] ?? '').trim(), task.due) && Number(days?.[1] ?? days?.[2]) === task.overdueDays)
        && delivered.some(card => references.get(claim.strong) === card.id && card.items[0]?.id.toLowerCase() === task.id);
    });
  });
}

function dateLabelMatches(label, date) {
  const format = locale => new Intl.DateTimeFormat(locale, { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(date));
  return [date, format('tr-TR'), format('en-US'), format('en-GB')].includes(label);
}

function englishTeamOverdueCount({ before, after }) {
  const subject = before.trim();
  const predicate = after.trim();
  return /^(?:(?:currently,? |as of today,? )?(?:your|the) team (?:currently )?has)$/iu.test(subject)
    && /^overdue tasks?(?: (?:currently|at present|right now))?$/iu.test(predicate)
    || /^(?:there (?:are|is)(?: currently)?)$/iu.test(subject)
    && /^overdue tasks? (?:in|on|assigned to) (?:your|the) team$/iu.test(predicate);
}

function taskPopulationProblems(spec, { view, cited, delivered, cardCites, claims, references, sentences, content, anchorClaims }) {
  const ids = oraclePopulation(view, spec.filters, spec.metric);
  if (!ids) return [`kâhin nüfusu kuramadı: ${spec.metric}`];
  const sources = cited.filter(source => populationSource(source, spec, ids, view));
  if (!ids.size) return verifiesEmptyPopulation(spec, sources, { sentences, view }) ? [] : [`beklenen boş nüfus doğrulanmadı: ${spec.metric}`];
  const zeroQualifier = spec.count && EMPTY_QUALIFIERS.get(spec.metric);
  if (zeroQualifier && sentences.some(sentence => !sentence.table && sources.some(source => sentence.evidenceIds.includes(source.evidenceId))
    && zeroQualifier.test(fold(sentence.text)) && namesEmptyTaskPopulation(fold(sentence.text)))) {
    return [`görünen boş nüfus iddiası kanıtla çelişiyor: ${spec.metric}`];
  }
  if (spec.list && !listedPopulation(ids, sources, spec, { view, content, delivered, anchorClaims, references })) return ['beklenen nüfusun görev satırları teslim edilmedi'];
  const matches = delivered.some(card => {
    const matching = sources.filter(source => cardCites(card, source) && taskPreviewMatches(card, ids,
      source.tool === 'rota_task_search' ? source.data?.tasks?.length ?? 0 : ids.size));
    const qualifier = spec.filters.assignee === 'unassigned' ? /sorumlusuz|atanmamış|unassigned/iu
      : ['openWithoutTargetFinish', 'dueNext7Days'].includes(spec.metric) ? EMPTY_QUALIFIERS.get(spec.metric) : null;
    return matching.length > 0 && (!spec.count || claims.some(claim => claim.category === 'taskCount'
      && claimNumber(claim.text) === ids.size && references.get(claim.strong) === card.id
      && matching.some(source => citesSource(claim, source))
      && !NEGATION.test(claimClause(claim)) && (!qualifier || qualifier.test(claimClause(claim)))
      && (!spec.language || spec.language === 'en' && englishTeamOverdueCount(claim))
      && (!spec.section || countScopeMatches(claim, spec.section))
      && (!spec.labels || hasLabel(claim.sentence, spec.labels))
      && (!['overdue', 'open', 'done'].includes(spec.metric) || taskQualifiers(claim).some(([, , , metric]) => metric === spec.metric)
        || spec.metric === 'overdue' && /görevin\s*$/iu.test(claim.before) && /^\s*\(%[\d.,]+\)\s+gecikmiş durumda(?:[;,.]|$)/iu.test(claim.after))));
  });
  return matches ? [] : [`beklenen nüfusun kartı yok: ${spec.metric} (${ids.size} görev)`];
}

function countScopeMatches(claim, section) {
  const scopes = fold(claimClause(claim)).match(/biriminiz|bölümünüz|direktörlüğünüz|ekibiniz/gu);
  return scopes?.length ? scopes.every(scope => scope === fold(section)) : fold(claim.section) === fold(section);
}

function citesSource(claim, source) {
  return claim.localEvidenceIds.includes(source.evidenceId);
}

function oldestOverdueProblem({ delivered, view, anchorClaims, references, cited }, scope = {}) {
  const overdue = oracleScope(view, { ...scope, deadline: 'overdue' });
  const earliest = overdue.reduce((date, task) => date && date < task.due ? date : task.due, null);
  const ids = new Set(overdue.filter(task => task.due === earliest).map(task => task.id));
  const superlative = /en uzun süredir gecik|en eski gecik|longest[- ]overdue|oldest overdue/iu;
  const split = /[;,](?!\d)|\b(?:ve|ama|ancak|and|but)\b/iu;
  return anchorClaims.some(claim => {
    const before = claim.before.split(split).at(-1);
    const after = claim.after.split(split)[0];
    if (scope.assignee && !/önce|öncelik|first|prioriti/iu.test(before)) return false;
    if (!superlative.test(before + claim.text + after) || /değil|\b(?:not|never)\b/iu.test(before + after)) return false;
    return delivered.some(card => {
      const id = card.items?.[0]?.id.toLowerCase();
      return card.kind === 'task' && card.id === references.get(claim.strong) && ids.has(id)
        && taskTitleMatches(normalizedName(claim.text), view.tasks.get(id))
        && cited.some(source => citesSource(claim, source) && source.tool === 'rota_task_search'
          && (!scope.assignee || sameTaskScope(source.data?.filters || {}, scope))
          && source.data?.tasks?.some(row => row.taskId.toLowerCase() === id));
    });
  }) ? null : 'en eski gecikmiş görev doğrulanmadı';
}

function workloadSources(scope, cited) {
  return cited.filter(source => source.tool === 'rota_workload_summary' && sameTaskScope(source.data?.filters || {}, scope));
}

function workloadProblems(scope, { cardCites, cited, delivered }) {
  const sources = workloadSources(scope, cited);
  return delivered.some(card => card.kind === 'people' && sources.some(source => cardCites(card, source)))
    ? null : 'istenen iş yükü kapsamı doğrulanmadı';
}

function distinctAssigneeProblem({ cited, claims, view }) {
  const total = oraclePeopleCount(view);
  const sources = cited.filter(source => source.tool === 'rota_workload_summary' && !source.data?.filters?.assignee
    && !source.data?.filters?.projectId && !source.data?.filters?.personSicil && source.totalCount === total);
  return claims.some(claim => claim.category === 'entityCount' && entityCountKind(claim) === 'people' && claimNumber(claim.text) === total
    && /(?:açık görev ataması var|(?:open tasks?|open task assignments))/iu.test(claim.sentence)
    && !NEGATION.test(claim.sentence) && sources.some(source => citesSource(claim, source))) ? null : 'açık görevlerin farklı sorumlu sayısı doğrulanmadı';
}

function ambiguityProblem(kind, name, { cited, view, sentences }) {
  const task = kind === 'task';
  const expected = task
    ? [...view.tasks.values()].filter(row => normalizedName(row.title) === normalizedName(name))
      .map(row => [row.id, row.projectName])
    : [...view.people].filter(([, row]) => normalizedName(row.DisplayName) === normalizedName(name))
      .map(([id, row]) => [id, row.Unit || row.Department || row.Directorate]);
  const source = cited.find(row => row.tool === (task ? 'rota_task_search' : 'rota_person_search')
    && (task ? row.data?.titleResolution === 'ambiguous' : row.data?.ambiguous === true));
  const ids = new Set(source?.data.candidates?.map(row => task ? row.taskId.toLowerCase() : row.sicil));
  const matching = sentences.filter(sentence => !sentence.table && sentence.evidenceIds.includes(source?.evidenceId)
    && fold(normalizedName(sentence.text)).includes(fold(name)));
  return expected.length > 1 && sameIds(ids, new Set(expected.map(([id]) => id)))
    && expected.every(([, label]) => label && matching.filter(sentence => fold(sentence.text).includes(fold(label))).length === 1)
    && matching.length === expected.length && sentences.some(sentence => /hangi|which|choose|seç/u.test(fold(sentence.text)))
    ? null : 'aynı adlı görünür kayıtların açıklama adayları doğrulanmadı';
}

function hasLabel(text, labels) {
  return Object.values(labels).some(label => [label].flat().every(part => fold(text).includes(fold(part))));
}

function claimClause(claim) {
  const end = claim.after.search(/[;,](?!\d)/u);
  const before = claim.before.split(/[;,](?!\d)/u).at(-1);
  return before + claim.text + (end < 0 ? claim.after : claim.after.slice(0, end));
}

function completedAfter(text) {
  const words = fold(text).trim().split(/\s+/u);
  if (words[0] === 'dated') words.shift();
  const [task, verb, participle] = words;
  if (task === 'görev') return /^(?:tamamlandı|tamamlanmıştı)(?:[^\p{L}]|$)/u.test(verb ?? '');
  return ['task', 'tasks'].includes(task) && ['completed', 'finished'].some(value =>
    verb?.replace(/[^\p{L}]+$/u, '') === value || ['was', 'were'].includes(verb) && participle?.replace(/[^\p{L}]+$/u, '') === value);
}

function matchesPeriod(claim, { ids, labels, sources, measure = 'done' }) {
  return claim.category === 'taskCount' && claimNumber(claim.text) === ids?.size && hasLabel(claimClause(claim), labels)
    && (measure === 'created' ? /^\s*(?:yeni görev oluşturul(?:du|muştu)|new tasks? (?:was|were) created)\b/iu.test(claim.after)
      : completedAfter(claim.after) || taskQualifiers(claim).some(([, , , metric]) => metric === 'done') && !/tamamlanma(?:dı|mış)|\bnot\b/iu.test(claim.after))
    && sources.some(source => citesSource(claim, source));
}

function periodCountProblems(periods, { claims, delivered, references, sentences }, { withholdTotal }) {
  const problems = periods.flatMap(period => claims.some(claim => matchesPeriod(claim, period) && (period.ids.size
    ? delivered.some(card => references.get(claim.strong) === card.id && taskPreviewMatches(card, period.ids))
    : !claim.bound)) ? [] : ['karşılaştırmanın dönem sayıları doğrulanmadı']);
  const hasPercentage = text => /%\s*\d|\d\s*%|\b(?:yüzde|percent)\s+\d|\d\s+(?:percent|per cent)\b/iu.test(text ?? '');
  if (sentences.some(({ text }) => hasPercentage(text))
    || delivered.some(card => ['calc', 'compare'].includes(card.kind) && [card.result, card.formula, card.note, ...card.metrics.map(metric => metric.value)].some(hasPercentage))
    || !sentences.some(({ text }) => /yüzde değişim[^.]*verilmez|yüzde değişim hesaplanmadı|percentage change[^.]*(?:not|cannot)/iu.test(text))) {
    problems.push('hesaplanamayan dönem değişimi açıkça belirtilmedi');
  }
  if (withholdTotal && (!sentences.some(({ text }) => /bitiş tarihi eksik[^.]*toplam değişim yorumlanmadı|missing[^.]*total change[^.]*(?:not|cannot)/iu.test(text))
    || sentences.some(({ text }) => /(?:toplam[^.]{0,80}(?:arttı|azaldı|arttığı|azaldığı|değişmedi)|\btotal[^.]{0,80}(?:increased|decreased|unchanged))/iu.test(text)))) {
    problems.push('eksik bitiş tarihleri toplam değişim yorumuna izin vermiyor');
  }
  return problems;
}

function comparisonResult(result) {
  const text = fold(result ?? '');
  if (text === 'no difference' || text === 'fark yok') return { difference: 0 };
  const parts = /^(?:fark|difference): ([+−-])([\d.,]+)(?: \((?:(?:artış|azalış) (%[\d.,]+)|([\d.,]+%) (?:increase|decrease))\))?$/u.exec(text);
  if (!parts) return null;
  const [, sign, digits, turkish, english] = parts;
  const value = claimNumber(digits);
  return value == null ? null : { difference: sign === '+' ? value : -value, percent: turkish ?? english };
}

const NEGATION = /değil|bulunmuyor|\b(?:not|never|no)\b/iu;

function differenceClaim(claim, gap) {
  const signed = /^([+−-])\s*([\d.,]+)$/u.exec(claim.text);
  if (NEGATION.test(claim.after.split(/[;,](?!\d)/u)[0])) return false;
  const direction = comparisonDirection(claim.after);
  const difference = /(?:dönem )?fark(?:ı)?|difference/iu.test(claim.before);
  if (signed) return difference && (!direction || direction === Math.sign(gap)) && (signed[1] === '+' ? 1 : -1) * claimNumber(signed[2]) === gap;
  return (direction === Math.sign(gap) || gap === 0 && difference) && claimNumber(claim.text) === Math.abs(gap);
}

function visibleRatioOperands(before, periods) {
  const turkish = /([\d.,]+)\s+görev(?:in|den)\s+([\d.,]+)(?:(?:['’]\p{L}+)|\s+tanesi)?\s*\(?\s*$/iu.exec(before);
  const english = /([\d.,]+)\s+of\s+(?:the\s+)?([\d.,]+)\s+open tasks?\s*\(?\s*$/iu.exec(before);
  return !turkish && !english || (turkish ? [turkish[2], turkish[1]] : english.slice(1))
    .every((value, index) => claimNumber(value) === periods[index].ids?.size);
}

function arithmeticProblems({ kind, operands, percent, withholdPercent, withholdTotal }, context) {
  const { cited, view, claims, references, delivered } = context;
  const periods = operands.map(spec => {
    const ids = oraclePopulation(view, spec.filters, spec.metric);
    return { ids, labels: spec.labels, measure: spec.measure, sources: ids ? cited.filter(row => populationSource(row, spec, ids, view)) : [] };
  });
  if (withholdPercent) return periodCountProblems(periods, context, { withholdTotal });
  const allOperandsCited = claim => periods.every(({ sources }) => sources.some(source => citesSource(claim, source)));
  const gap = periods[1].ids?.size - periods[0].ids?.size;
  const matching = delivered.filter(card => card.kind === kind && card.metrics?.length === periods.length
    && periods.every(({ ids, labels }, index) => claimNumber(card.metrics[index].value) === ids?.size
      && card.metrics[index].label === labels?.[card.locale || 'tr']));
  if (!matching.length) return ['istenen hesap veya dönem karşılaştırması doğrulanmadı'];
  const anchored = claims.filter(claim => matching.some(card => references.get(claim.strong) === card.id));
  if (kind === 'compare') {
    const correctlyCited = anchored.filter(allOperandsCited);
    const actualDifference = correctlyCited.some(claim => differenceClaim(claim, gap) && matching.some(card =>
      references.get(claim.strong) === card.id && comparisonResult(card.result)?.difference === gap));
    const correctPeriods = periods.every(period => claims.some(claim => matchesPeriod(claim, period)));
    const previous = periods[0].ids?.size;
    const expectedRate = previous > 0 ? Math.round(Math.abs(gap) * 100 / previous) : null;
    const ratesAgree = context.sentences.filter(sentence => !sentence.table
      && periods.every(period => period.sources.some(source => sentence.evidenceIds.includes(source.evidenceId))))
      .every(({ text }) => [...text.matchAll(/(%\d+(?:,\d+)?|\d+(?:\.\d+)?%)\s+(arttı|artış|azaldı|azalış|increase|decrease)/giu)]
        .every(([, rate, direction]) => claimPercent(rate) === expectedRate && comparisonDirection(direction) === Math.sign(gap)));
    return ratesAgree && actualDifference && correctPeriods && matching.every(card => comparisonResult(card.result)?.difference === gap && !compareFormulaProblem(card))
      ? [] : ['karşılaştırmanın dönemleri veya işaretli farkı doğrulanmadı'];
  }
  const boundPercent = anchored.filter(claim => claim.category === 'percent');
  const validPercent = claim => allOperandsCited(claim) && matching.some(card =>
    references.get(claim.strong) === card.id && !incorrectBinding(claim, card)
    && visibleRatioOperands(claim.before, periods)
    && periods.every(({ labels }) => {
      const locale = card.locale || 'tr';
      const qualifier = labels[locale].split(' ')[0];
      return fold(claim.sentence).includes(fold(qualifier));
    }));
  return percent && (!boundPercent.length || !boundPercent.every(validPercent)) ? ['istenen yüzde hesabı kanıta bağlı değil'] : [];
}

function projectRankingProblem(limit, { view, cited, anchorClaims }) {
  const counts = new Map([...view.visibleProjects].map(id => [id, 0]));
  for (const task of view.tasks.values()) if (task.open) counts.set(task.projectId, counts.get(task.projectId) + 1);
  const ordered = [...counts.values()].sort((a, b) => b - a);
  const threshold = ordered[Math.min(limit, ordered.length) - 1];
  const top = [...counts].filter(([, count]) => count >= threshold);
  const names = new Map([...view.visibleProjects].map(id => {
    const { ProjectCode, ProjectName } = view.projects.get(id);
    return [id, normalizedName(oracleText([ProjectCode, ProjectName].filter(Boolean).join(' · ')))];
  }));
  const projectNames = new Set(names.values());
  const reported = anchorClaims.filter(claim => projectNames.has(normalizedName(claim.text)));
  const passes = cited.filter(source => source.tool === 'rota_portfolio_summary').some(source => {
    const remaining = new Map(top);
    return reported.length === remaining.size && reported.every((claim, index) => {
      const name = normalizedName(claim.text);
      const row = source.data?.projects?.find(project => {
        const id = String(project.projectId).toLowerCase();
        return remaining.get(id) === ordered[index] && names.get(id) === name
          && project.tasks?.open === ordered[index] && normalizedName([project.code, project.name].filter(Boolean).join(' · ')) === name;
      });
      const value = anchorClaims[claim.strong + 1];
      if (!row || !citesSource(claim, source) || value?.sentence !== claim.sentence || claimNumber(value.text) !== ordered[index]
        || !taskQualifiers(value).some(([, , , metric]) => metric === 'open')) return false;
      return remaining.delete(String(row.projectId).toLowerCase());
    });
  });
  return passes ? null : 'açık görev sayısına göre proje sıralaması doğrulanmadı';
}

function trendProblems({ filters, labels }, { view, cited, content }) {
  const source = cited.find(row => row.data?.groupBy === 'date_month'
    && populationSource(row, { filters, metric: 'total' }, oraclePopulation(view, filters, 'total'), view));
  if (!source) return ['istenen dönem dizisinin atıflı okuması yok'];
  const periods = Object.entries(labels).map(([key, label]) => {
    const first = key + '-01';
    const end = new Date(Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5)), 0)).toISOString().slice(0, 10);
    const dateFrom = filters.dateFrom > first ? filters.dateFrom : first;
    const dateTo = filters.dateTo < end ? filters.dateTo : end;
    const ids = oraclePopulation(view, { ...filters, dateFrom, dateTo }, 'total');
    return { key, label, count: ids.size };
  });
  const groups = source.data.groups;
  if (!groups || groups.length !== periods.length || periods.some(({ key, count }, index) =>
    groups[index].key !== key || groups[index].count !== count)) return ['dönem dizisi bağımsız sayımlarla uyuşmuyor'];
  const blocks = parseAssistantMarkdown(content, { rotaData: true });
  const matches = blocks.some((block, index) => {
    if (block.type !== 'table' || !citationIdsInBlock(blocks[index + 1]).includes(source.evidenceId)) return false;
    const headers = block.header.map(cell => fold(inlineText(cell)));
    const metric = headers.findIndex(value => /tamamlanan görev|completed tasks?/u.test(value));
    const month = headers.findIndex(value => /^(?:ay|month)$/u.test(value));
    if (metric < 0 || month < 0 || block.rows.length !== periods.length) return false;
    return block.rows.every((row, i) => claimNumber(inlineText(row[metric])) === periods[i].count
      && hasLabel(inlineText(row[month]).split(' (')[0], periods[i].label));
  });
  return matches ? [] : ['dönemlerin tamamlanma sayıları yanıtta doğrulanmadı'];
}

function citationIdsInBlock(block) {
  if (block?.type !== 'paragraph') return [];
  const { text, citations } = scanInlineClaims(block.children);
  return /^(?:(?:kaynak|source):)?$/iu.test(text.trim()) ? citations.map(({ id }) => id) : [];
}

function namedTasksProblems({ taskIds, filters }, { view, cited, delivered, anchorClaims, references }) {
  const sources = cited.filter(source => source.tool === 'rota_task_search'
    && populationSource(source, { filters, metric: 'total' }, oraclePopulation(view, filters, 'total'), view));
  return taskIds.some(id => {
    const task = view.tasks.get(id);
    const title = normalizedName(oracleText(task?.title));
    return !title || !anchorClaims.some(claim => {
      const actual = normalizedName(claim.text);
      if (actual !== title && !actual.startsWith(title + ' · ')) return false;
      return sources.some(source => citesSource(claim, source) && source.data.tasks?.some(row => row.taskId.toLowerCase() === id))
        && delivered.some(card => references.get(claim.strong) === card.id && card.kind === 'task' && card.items[0]?.id.toLowerCase() === id);
    });
  }) ? ['beklenen görev başlıkları teslim edilmedi'] : [];
}

const ROW_METRIC_HEADERS = {
  open: /^(?:açık görev|open tasks?)$/u,
  overdue: /^(?:gecikmiş görev|overdue tasks?)$/u,
  done: /^(?:tamamlanan görev|completed tasks?)$/u,
  dueNext7Days: /^(?:yedi gün içinde terminli görev|tasks? due within (?:7|seven) days)$/u
};

function matchingEntityTable(content, source, expected, subjectHeader, metrics) {
  return citedTables(content, source).some(({ headers, rows }) => {
    const label = headers.findIndex(header => subjectHeader.test(header));
    const columns = metrics.map(metric => headers.findIndex(header => ROW_METRIC_HEADERS[metric].test(header)));
    if (label < 0 || columns.includes(-1) || rows.length !== expected.length) return false;
    const remaining = [...expected];
    return rows.every(row => {
      const index = remaining.findIndex(candidate => candidate.names.includes(row[label])
        && metrics.every((metric, i) => claimNumber(row[columns[i]]) === candidate.values[metric]));
      if (index < 0) return false;
      remaining.splice(index, 1);
      return true;
    });
  });
}

function metricCount(claim, metric) {
  return claimCategory(claim) === 'taskCount' && taskQualifiers(claim).some(([, , , actual]) => metric === actual);
}

function namedCount(claim, person, people, metric) {
  if (!metricCount(claim, metric)) return false;
  const before = fold(claim.before.split(/[;,](?!\d)/u).at(-1));
  return closestNamedPerson(before, people) === fold(person.name);
}

function closestNamedPerson(text, people) {
  let nearest = -1;
  let selected = '';
  for (const person of people) {
    const name = fold(person.name);
    const index = text.lastIndexOf(name);
    if (index >= 0 && (index > nearest || index === nearest && name.length > selected.length)) {
      nearest = index;
      selected = name;
    }
  }
  return selected;
}

function workloadResultProblem({ scope, metric, mode }, { view, cited, sentences, content }) {
  const people = oracleWorkload(view, scope) ?? [];
  const sources = workloadSources(scope, cited).filter(source => source.complete && source.data?.populationComplete
    && source.totalCount === people.length);
  if (!people.length || !sources.length || !oracleWorkloadComplete(view, scope)) return 'istenen tam iş yükü kadrosu doğrulanmadı';
  if (mode === 'share') {
    const counts = people.map(person => person.open);
    const leaders = counts.filter(count => count >= counts[Math.min(3, counts.length) - 1] && count > 0);
    const total = counts.reduce((sum, count) => sum + count, 0);
    const rawShare = total ? leaders.reduce((sum, count) => sum + count, 0) / total * 100 : null;
    const share = rawShare == null ? null : rawShare > 0 && rawShare < 1 ? Number(rawShare.toPrecision(3))
      : rawShare < 100 ? Math.min(99, Math.round(rawShare)) : 100;
    const shares = sentences.filter(sentence => !sentence.table && sources.some(source => sentence.evidenceIds.includes(source.evidenceId)))
      .flatMap(sentence => {
        if (/açık iş ataması yok|no open task assignments/iu.test(sentence.text)) return [total === 0];
        const text = sentence.text.trim().replace(/^(?:[^,]* işlerine bakıldığında, |looking at [^,]+, )/iu, '');
        const tr = /^En yoğun ([\d.]+) ekip üyesi, açık iş atamalarının (%[\d.,]+) payını taşıyor$/iu.exec(text);
        const en = /^The ([\d,]+) busiest team members account for ([\d.,]+%) of open task assignments$/iu.exec(text);
        const singular = /^The busiest team member accounts for ([\d.,]+%) of open task assignments$/iu.exec(text);
        const match = tr ?? en;
        if (match) return [claimNumber(match[1]) === leaders.length && claimPercent(match[2]) === share];
        return singular ? [leaders.length === 1 && claimPercent(singular[1]) === share] : [];
      });
    return shares.length && shares.every(Boolean)
      ? null : 'en yoğun kişilerin açık iş ataması payı doğrulanmadı';
  }
  const expected = people.map(person => ({ names: [person.name], values: person }));
  const table = sources.some(source => matchingEntityTable(content, source, expected, /^(?:kişi|person)$/u,
    metric === 'open' ? ['open'] : ['open', metric]));
  if (['owners', 'roster'].includes(mode)) return table ? null : 'işlerin kişi bazında dağılımı doğrulanmadı';
  const extreme = (mode === 'min' ? Math.min : Math.max)(...people.map(person => person[metric]));
  const leaders = people.filter(person => person[metric] === extreme);
  const prose = sentences.filter(sentence => !sentence.table && sources.some(source => sentence.evidenceIds.includes(source.evidenceId)));
  const values = prose.flatMap(visibleCounts);
  const rank = mode === 'min' ? /en (?:az|düşük)|least|fewest|lowest/iu : /en (?:çok|fazla)|ilk sırada|\b(?:most|highest|ranks first)\b/iu;
  const rankedClauses = prose.flatMap(({ text }) => text.split(/;|\b(?:ama|ancak|but)\b/iu))
    .filter(text => rank.test(text) && (EMPTY_QUALIFIERS.get(metric)?.test(fold(text)) || metric === 'open' && /yüklü|iş yükü|loaded|workload/iu.test(text)) && !NEGATION.test(text));
  const wrong = people.some(person => {
    const others = people.filter(row => row.name === person.name);
    return values.some(claim => namedCount(claim, person, people, metric)
      && !others.some(row => row[metric] === claimNumber(claim.text)))
      || person[metric] !== extreme && !others.some(row => row[metric] === extreme)
      && rankedClauses.some(text => closestNamedPerson(fold(text), people) === fold(person.name));
  });
  return !wrong && (table && mode === 'max' || leaders.every(person => people.filter(row => row.name === person.name).length === 1
    && values.some(claim => claimNumber(claim.text) === extreme && namedCount(claim, person, people, metric))))
    ? null : 'istenen iş yükü sıralamasının kişi ve ölçüsü doğrulanmadı';
}

function taskOwnersProblem(spec, { view, cited, content }) {
  const ids = oraclePopulation(view, spec.filters, spec.metric);
  if (!ids?.size) return null;
  const sources = cited.filter(source => source.tool === 'rota_task_search' && populationSource(source, spec, ids, view));
  const namesOf = task => knownAssignees(task, view).map(person => person.name).sort();
  return sources.some(source => {
    const expected = searchPage(source, ids, view, spec.preview);
    return expected.length && citedTables(content, source).some(({ headers, rows }) => {
      const title = headers.findIndex(header => /^(?:görev|task)$/u.test(header));
      const due = headers.findIndex(header => /^(?:termin|due date)$/u.test(header));
      const owners = headers.findIndex(header => /^(?:sorumlular|assignees)$/u.test(header));
      if (title < 0 || due < 0 || owners < 0 || rows.length !== expected.length) return false;
      const seen = new Set();
      return rows.every(row => {
        const matched = expected.filter(task => taskTitleMatches(row[title], task) && dateLabelMatches(row[due], task.due));
        const task = matched[0];
        if (matched.length !== 1 || seen.has(task.id)) return false;
        seen.add(task.id);
        const known = namesOf(task);
        return known.length > 0 && isDeepStrictEqual(row[owners].split(/, /u).sort(), known);
      });
    });
  }) ? null : 'yakın terminli görevler doğru sorumlularıyla teslim edilmedi';
}

function projectRows(view, filters, grouped) {
  const tasks = oracleScope(view, filters);
  const ids = grouped ? new Set(tasks.map(task => task.projectId)) : view.visibleProjects;
  const counts = new Map();
  for (const id of ids) counts.set(id, { open: 0, overdue: 0, done: 0, dueNext7Days: 0 });
  const upcoming = oraclePopulation(view, filters, 'dueNext7Days');
  for (const task of tasks) {
    const row = counts.get(task.projectId);
    row.open += Number(task.open);
    row.overdue += Number(task.overdue);
    row.done += Number(!task.open);
    row.dueNext7Days += Number(upcoming.has(task.id));
  }
  const names = [...ids].map(id => view.projects.get(id).ProjectName);
  return [...ids].map(id => {
    const project = view.projects.get(id);
    const name = oracleText(project.ProjectName);
    const qualified = oracleText(project.ProjectCode ? `${project.ProjectCode} · ${project.ProjectName}` : project.ProjectName);
    return { id, names: grouped || names.filter(value => value === project.ProjectName).length > 1 ? [qualified] : [name, qualified],
      values: counts.get(id) };
  });
}

function unknownProjectSpendingProblem(projectId, { finish, view, cited, sentences }) {
  if (finish !== 'stop') return null;
  const filters = { projectId };
  const tasks = oracleScope(view, filters);
  const project = view.projects.get(projectId);
  if (!project || !tasks.length || tasks.some(task => task.spent != null)) return 'harcaması bilinmeyen görünür proje kapsamı doğrulanmadı';
  const ids = new Set(tasks.map(task => task.id));
  const source = cited.find(row => {
    const spending = row.data?.hours?.spent;
    return row.tool === 'rota_task_analytics' && spending?.total === null && spending.tasksWithValue === 0
      && spending.tasksWithoutValue === tasks.length && populationSource(row, { filters, metric: 'total' }, ids, view);
  });
  const matches = sentence => sentence.evidenceIds.includes(source?.evidenceId)
    && fold(sentence.text).includes(fold(project.ProjectName))
    && /(?:^|\s)(?:toplam: belirtilmemiş|total: not specified)(?:\s|$)/iu.test(sentence.text);
  return source && sentences.some(matches) && !sentences.some(sentence => visibleCounts(sentence).length)
    ? null : 'proje harcaması kendi yetkili okumasından bilinmiyor olarak doğrulanmadı';
}

function statusDistributionProblem(filters, { view, cited, content, sentences }) {
  const source = cited.find(row => row.tool === 'rota_task_analytics' && row.data?.groupBy === 'status' && row.complete
    && sameTaskScope(row.data.filters, filters));
  if (!source) return 'istenen durum dağılımının kaynağı yok';
  const statuses = [['todo', 'todo', /^(?:yapılacak|to-do)$/iu], ['in_progress', 'inProgress', /^(?:devam ediyor|in progress)$/iu]];
  const claims = sentences.filter(sentence => !sentence.table && sentence.evidenceIds.includes(source.evidenceId)).flatMap(visibleCounts);
  const tables = citedTables(content, source).flatMap(({ headers, rows }) => {
    const status = headers.findIndex(header => /^(?:grup|durum|group|status)$/iu.test(header));
    const total = headers.findIndex(header => /^(?:görev|kayıt sayısı|tasks?|count)$/iu.test(header));
    return status < 0 || total < 0 ? [] : [rows.map(row => [row[status], row[total]])];
  });
  const valid = statuses.every(([key, metric, label]) => {
    const count = oraclePopulation(view, filters, metric).size;
    const groups = source.data.groups?.filter(group => group.key === key) || [];
    if (groups.length !== Number(count > 0) || groups.some(group => group.count !== count)) return false;
    const prose = claims.filter(claim => label.test(claim.before.trim().replace(/\s*[—:–-]$/u, '').trim()) && /^\s+(?:görev|tasks?)/iu.test(claim.after));
    return (prose.length > 0 || tables.length > 0)
      && prose.every(claim => claimNumber(claim.text) === count && !NEGATION.test(claim.after))
      && tables.every(rows => {
        const matches = rows.filter(([name]) => label.test(name));
        return matches.length === 1 && claimNumber(matches[0][1]) === count;
      });
  });
  return valid ? null : 'açık görevlerin durum dağılımı doğrulanmadı';
}

function groupedResultsProblems(specs, { view, cited, content, sentences }) {
  return specs.flatMap(({ group, filters = {}, metrics, leader, concentration }) => {
    const org = ['department', 'unit'].includes(group);
    const portfolio = group === 'portfolio';
    const rows = org ? oracleOrganization(view, filters, group) : projectRows(view, filters, !portfolio);
    const sources = cited.filter(source => source.complete && sameTaskScope(source.data?.filters ?? {}, filters)
      && (portfolio ? source.tool === 'rota_portfolio_summary' && (source.data.filters?.source ?? 'all') === 'all' && source.data.filters?.includeEmpty !== false
        : source.tool === 'rota_task_analytics' && source.data?.groupBy === group
          && sameIds(oraclePopulation(view, source.data.filters, 'total'), oraclePopulation(view, filters, 'total'))));
    const header = portfolio ? /^(?:proje|project)$/u : /^(?:grup|group)$/u;
    const source = sources.find(source => matchingEntityTable(content, source, rows, header, metrics));
    if (!source) return [`istenen karşılaştırma tablosu doğrulanmadı: ${group} (${metrics.join(', ')})`];
    const relevant = sentences.filter(sentence => !sentence.table && sentence.evidenceIds.includes(source.evidenceId));
    if (leader) {
      const ranked = rows.filter(row => row.values[leader] === Math.max(...rows.map(candidate => candidate.values[leader])));
      const rank = relevant.flatMap(({ text }) => text.split(';'))
        .filter(text => EMPTY_QUALIFIERS.get(leader)?.test(fold(text))
          && /en çok|most |ilk sırada|ranks first/iu.test(text));
      const mentions = (row, text) => row.names.some(name => fold(text).includes(fold(name)));
      const stated = ranked.every(row => rank.some(text => mentions(row, text) && !NEGATION.test(text))
        && !rank.some(text => mentions(row, text) && NEGATION.test(text)));
      const falseLeader = rows.some(row => !ranked.includes(row)
        && rank.some(text => mentions(row, text) && !NEGATION.test(text)));
      if (ranked.length && (!stated || falseLeader)) return [`istenen en yüksek grup doğrulanmadı: ${group} (${leader})`];
    }
    if (concentration) {
      const total = rows.reduce((sum, row) => sum + row.values.overdue, 0);
      const top = Math.max(...rows.map(row => row.values.overdue));
      const leaders = rows.filter(row => row.values.overdue === top);
      const claim = relevant.filter(({ text }) => /(?:gecikmiş[^.]*?(?:yoğunlaş|toplanıyor)|overdue tasks?[^.]*concentrat)/iu.test(text)
        && !/(?:yoğunlaşm(?:ıyor|adı|amış|a yok)|toplanm(?:ıyor|adı|amış)|değil|\bnot\b)/iu.test(text));
      const required = total >= 3 && leaders.length === 1 && top * 2 >= total;
      const valid = claim.some(sentence => leaders[0]?.names.some(name => fold(sentence.text).includes(fold(name)))
        && visibleCounts(sentence).some(value => claimNumber(value.text) === top)
        && visibleCounts(sentence).some(value => claimNumber(value.text) === total));
      if (required ? !valid : claim.length > 0) return ['gecikmenin proje yoğunlaşması doğrulanmadı'];
    }
    return [];
  });
}

function upcomingMilestonesProblem(filters, { view, cited, content }) {
  const ids = oraclePopulation(view, filters, 'milestonesOpen');
  const upcoming = [...ids].map(id => view.tasks.get(id)).filter(task => task.due && task.due >= view.today);
  const sources = cited.filter(source => source.tool === 'rota_task_search' && populationSource(source, { filters, metric: 'milestonesOpen' }, ids, view));
  return sources.some(source => citedTables(content, source).some(({ headers, rows }) => {
    const title = headers.findIndex(header => /^(?:görev|task)$/u.test(header));
    const due = headers.findIndex(header => /^(?:termin|due date)$/u.test(header));
    if (title < 0 || due < 0 || !upcoming.length) return false;
    const eligible = (source.data?.tasks || []).map(row => view.tasks.get(row.taskId.toLowerCase()))
      .filter(task => task?.due && ids.has(task.id));
    const shown = new Set();
    return rows.every(row => {
      const matches = eligible.filter(task => taskTitleMatches(row[title], task)
        && row[title] !== normalizedName(oracleText(task.title)) && dateLabelMatches(row[due], task.due));
      if (matches.length !== 1 || shown.has(matches[0].id)) return false;
      shown.add(matches[0].id);
      return true;
    }) && upcoming.every(task => shown.has(task.id));
  })) ? null : 'yaklaşan kilometre taşları proje ve terminleriyle doğrulanmadı';
}

function projectStatusStated(source, projectId, view, sentences) {
  const claims = sentences.filter(sentence => !sentence.table && sentence.evidenceIds.includes(source.evidenceId)).flatMap(visibleCounts);
  return ['open', 'done', 'overdue'].some(metric => {
    const count = oraclePopulation(view, { projectId }, metric).size;
    return source.data?.totals?.[metric] === count && claims.some(claim => metricCount(claim, metric)
      && claimNumber(claim.text) === count && !NEGATION.test(claimClause(claim)));
  });
}

function projectSelectionProblem(name, { view, evidence, cited, finish, sentences }) {
  const projects = [...view.visibleProjects].filter(id => {
    const project = view.projects.get(id);
    return [project.ProjectName, project.ProjectCode].some(label => label && fold(label) === fold(name));
  });
  const lookup = evidence.find(source => source.tool === 'rota_project_search' && fold(source.data?.filters?.text ?? '') === fold(name));
  if (projects.length === 1 && finish === 'stop') {
    const id = projects[0];
    const scoped = cited.filter(source => ['rota_task_analytics', 'rota_task_search', 'rota_project_detail'].includes(source.tool));
    const total = oraclePopulation(view, { projectId: id }, 'total');
    if ((!lookup || lookup.data?.resolvedProject?.projectId?.toLowerCase() === id)
      && scoped.some(source => populationSource(source, { metric: 'total', filters: { projectId: id } }, total, view)
        && projectStatusStated(source, id, view, sentences))
      && scoped.every(source => String(source.data?.filters?.projectId ?? source.data?.project?.projectId ?? '').toLowerCase() === id)) return null;
  }
  if (projects.length > 1 && finish === 'clarification' && lookup?.data?.resolution === 'ambiguous'
    && sameIds(new Set(lookup.data.candidates?.map(row => row.projectId.toLowerCase())), new Set(projects))
    && projects.every(id => {
      const project = view.projects.get(id);
      const label = project.ProjectCode?.trim() || project.ProjectName?.trim();
      return label && projects.every(other => other === id || ![view.projects.get(other).ProjectCode, view.projects.get(other).ProjectName]
        .some(value => value && fold(value.trim()) === fold(label)))
        && sentences.some(sentence => sentence.evidenceIds.includes(lookup.evidenceId) && fold(sentence.text).includes(fold(label)));
    })) return null;
  return 'aynı adlı projeler için görünür seçim doğrulanmadı';
}

function periodMeasuresProblems(specs, { view, cited, claims }) {
  return specs.flatMap(spec => {
    const ids = oraclePopulation(view, spec.filters, spec.metric);
    const sources = cited.filter(source => populationSource(source, spec, ids, view));
    return claims.some(claim => matchesPeriod(claim, { ids, labels: spec.labels, sources, measure: spec.measure })
      && specs.every(other => other.labels.tr === spec.labels.tr || !hasLabel(claimClause(claim), other.labels))) ? []
      : [`istenen dönem ölçüsü doğrulanmadı: ${spec.labels.tr} (${spec.measure})`];
  });
}

function scopeComparisonProblem(specs, { view, anchorClaims, cited, delivered, references }) {
  const pairs = specs.map(spec => {
    const ids = oraclePopulation(view, spec.filters, spec.metric);
    const sources = cited.filter(source => populationSource(source, spec, ids, view));
    return anchorClaims.filter(claim => claimNumber(claim.text) === ids.size
      && (metricCount(claim, spec.metric) || /^\s*,/u.test(claim.after) && anchorClaims.some(next =>
        next.sentenceOccurrence === claim.sentenceOccurrence && next.strong > claim.strong && metricCount(next, spec.metric)))
      && sources.some(source => citesSource(claim, source)) && hasLabel(claim.before.split(/[;,:](?!\d)/u).at(-1), spec.labels)
      && !specs.some(other => other !== spec && hasLabel(claim.before.split(/[;,:](?!\d)/u).at(-1), other.labels))
      && delivered.some(card => references.get(claim.strong) === card.id && taskPreviewMatches(card, ids)));
  });
  // Each operand above has its own scope label and excludes every other scope label.
  return pairs.length >= 2 && pairs[0].some(claim => pairs.slice(1).every(matches =>
    matches.some(other => other.sentenceOccurrence === claim.sentenceOccurrence && other.strong !== claim.strong))) ? null : 'istenen kapsamlar aynı karşılaştırmada doğrulanmadı';
}

export function ice3ExpectationProblems({ expect, finish, cards, evidence, view, content = '', claims = [] }) {
  const delivered = cards?.cards || [];
  const { claims: anchorClaims, citedIds, sentences } = parseAnswer(content);
  const cited = evidence.filter(row => citedIds.has(row.evidenceId));
  const references = new Map((cards?.anchors || []).map(anchor => [anchor.strong, anchor.card]));
  const cardSources = cardCitations(cards, anchorClaims);
  const cardCites = (card, source) => cardSources.get(card.id)?.some(ids => ids.has(source.evidenceId));
  const context = { finish, evidence, view, content, claims, anchorClaims, delivered, cited, references, cardCites, sentences };
  const allowedKeys = new Set(['finish', 'cards', 'noCards', 'noTeamData', 'minCards', 'populations', 'safeText',
    'oldestOverdue', 'priorityScope', 'workloadScope', 'arithmetic', 'distinctOpenAssignees', 'ambiguousTask', 'ambiguousPerson', 'openProjectRank', 'trend', 'namedTasks', 'leastLoaded', 'scopeComparison', 'workloadResult', 'taskOwners', 'groupedResults', 'upcomingMilestones', 'projectSelection', 'periodMeasures', 'statusDistribution', 'unknownProjectSpending']);
  const unknown = Object.keys(expect).filter(key => !allowedKeys.has(key));
  return [
    ...unknown.map(key => `bilinmeyen beklenti: ${key}`),
    ...responseProblems(expect, context),
    ...(expect.populations || []).flatMap(spec => taskPopulationProblems(spec, context)),
    expect.openProjectRank && projectRankingProblem(expect.openProjectRank, context),
    expect.oldestOverdue && oldestOverdueProblem(context),
    expect.priorityScope && oldestOverdueProblem(context, expect.priorityScope),
    expect.workloadScope && workloadProblems(expect.workloadScope, context),
    expect.distinctOpenAssignees && distinctAssigneeProblem(context),
    ...(expect.arithmetic ? arithmeticProblems(expect.arithmetic, context) : []),
    expect.ambiguousTask && ambiguityProblem('task', expect.ambiguousTask, context),
    expect.ambiguousPerson && ambiguityProblem('person', expect.ambiguousPerson, context),
    ...(expect.trend ? trendProblems(expect.trend, context) : []),
    ...(expect.namedTasks ? namedTasksProblems(expect.namedTasks, context) : []),
    expect.leastLoaded && workloadResultProblem({ scope: expect.leastLoaded, metric: 'open', mode: 'min' }, context),
    expect.workloadResult && workloadResultProblem(expect.workloadResult, context),
    expect.taskOwners && taskOwnersProblem(expect.taskOwners, context),
    ...(expect.groupedResults ? groupedResultsProblems(expect.groupedResults, context) : []),
    expect.upcomingMilestones && upcomingMilestonesProblem(expect.upcomingMilestones, context),
    expect.projectSelection && projectSelectionProblem(expect.projectSelection, context),
    ...(expect.periodMeasures ? periodMeasuresProblems(expect.periodMeasures, context) : []),
    expect.statusDistribution && statusDistributionProblem(expect.statusDistribution, context),
    expect.unknownProjectSpending && unknownProjectSpendingProblem(expect.unknownProjectSpending, context),
    expect.scopeComparison && scopeComparisonProblem(expect.scopeComparison, context)
  ].filter(Boolean);
}
