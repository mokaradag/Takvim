import { matchesOptionQuery } from '../../components/columnFilterSearch.js';
import { PRIORITIES } from '../../domain/constants/index.js';
import { assigneeNumber } from './assigneeSearch.js';

const TOKEN_KINDS = Object.freeze({ '@': 'person', '#': 'project', '!': 'priority' });
const SUGGESTION_LIMIT = 6;

/**
 * İmlecin bulunduğu `@kişi`, `#proje` ya da `!öncelik` kısayolu.
 *
 * İşaret yalnızca başlığın başında ya da boşluktan sonra anlam taşır; e-posta
 * adresi veya "C#" gibi metinler kısayol sayılmaz.
 */
export function activeTitleToken(text = '', caret = text.length) {
  const match = /(^|\s)([@#!])([^\s@#!]*)$/u.exec(text.slice(0, caret));
  if (!match) return null;
  return {
    kind: TOKEN_KINDS[match[2]],
    query: match[3],
    start: match.index + match[1].length,
    end: caret + /^[^\s@#!]*/u.exec(text.slice(caret))[0].length
  };
}

/** Seçimden sonra kısayol metni başlıktan çıkar; kalan metin olduğu gibi durur. */
export function removeTitleToken(text, token) {
  const before = text.slice(0, token.start);
  const after = text.slice(token.end);
  const joined = before.endsWith(' ') && after.startsWith(' ') ? before + after.slice(1) : before + after;
  return { text: joined, caret: before.length };
}

function includesQuery(values, query) {
  return values.map((value) => String(value || '')).join(' ').toLocaleLowerCase('tr-TR').includes(query);
}

/**
 * Kısayolun önerileri. Yalnızca var olan ve bu görevde seçilebilen değerler
 * sunulur; kısayol hiçbir zaman yeni kişi, proje ya da öncelik üretmez.
 */
export function titleTokenSuggestions(token, { people = [], projectOptions = [], canManageAssignees = true } = {}) {
  if (!token) return [];
  const query = token.query.toLocaleLowerCase('tr-TR');
  if (token.kind === 'priority') {
    return Object.values(PRIORITIES)
      .filter((priority) => includesQuery([priority.label], query))
      .map((priority) => ({ kind: 'priority', value: priority.id, label: priority.label }));
  }
  if (token.kind === 'project') {
    return projectOptions
      .filter((option) => matchesOptionQuery({ label: option.label, keywords: option.keywords }, token.query))
      .slice(0, SUGGESTION_LIMIT)
      .map((option) => ({ kind: 'project', value: option.value, label: option.label }));
  }
  if (!canManageAssignees) return [];
  return people
    .filter((person) => includesQuery([person.name], query) || matchesOptionQuery({ value: assigneeNumber(person) }, token.query))
    .slice(0, SUGGESTION_LIMIT)
    .map((person) => ({ kind: 'person', value: person.id, label: person.name, description: [person.role, assigneeNumber(person)].filter(Boolean).join(' · ') }));
}
