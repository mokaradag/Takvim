/** Metni imlecin yerine ekler. Var olan taslaktan hiçbir şey silinmez ve sözcükler birbirine yapışmaz. */
export function insertTranscript(draft, text, at = draft.length) {
  const before = draft.slice(0, at);
  const after = draft.slice(at);
  const lead = before.slice(-1).trim() ? ' ' : '';
  const tail = after.slice(0, 1).trim() ? ' ' : '';
  return { value: `${before}${lead}${text}${tail}${after}`, caret: at + lead.length + text.length };
}
