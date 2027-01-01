'use client';
import { AssistantMark } from '../../components/AssistantMark.jsx';
import { questionForAssistant } from './decisionText.js';

/**
 * Bilgin'i sorunun hazır cümlesiyle açar; soruyu kullanıcı gönderir. Bilgin kapalıysa
 * ya da bu soru için okuyabileceği kanıt yoksa düğme çizilmez.
 */
export function AskAssistant({ data, question, className = 'btn ghost' }) {
  const draft = data.onAsk && questionForAssistant(question, data);
  return draft ? <button type="button" className={className} title={data.focus === 'team' ? 'Bilgin, yalnızca size atanmış işleri ekip hesabına katmaz.' : undefined} onClick={() => data.onAsk(draft)}><AssistantMark size={15} />Bilgin ile değerlendir</button> : null;
}
