/** Büyük ve küçük biçimi ayrı olan her karakter harftir; Türkçe harfler için ayrı bir liste gerekmez. */
const isWordChar = (char) => char.toLowerCase() !== char.toUpperCase() || (char >= '0' && char <= '9');

/**
 * Metni imlecin yerine ekler. Var olan taslaktan hiçbir şey silinmez ve sözcükler birbirine yapışmaz. Önündeki yazıya
 * bitişik duran işaret (ör. virgül) yeni metne de bitişik kalır.
 */
export function insertTranscript(draft, text, at = draft.length) {
  const before = draft.slice(0, at);
  const after = draft.slice(at);
  const lead = before.slice(-1).trim() ? ' ' : '';
  const next = after.slice(0, 1).trim();
  const tail = next && (!lead || isWordChar(next)) ? ' ' : '';
  return { value: `${before}${lead}${text}${tail}${after}`, caret: at + lead.length + text.length };
}
