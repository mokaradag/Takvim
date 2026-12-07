import { useState } from 'react';
import { limitStudioText } from './studioModel.js';

/**
 * Kısa Stüdyo metin alanları için sınırlı düzenleme: sınırı aşan giriş sessizce kırpılmaz, reddedilir ve imleç
 * korunur; satır sonları tek boşluğa çevrilir. Yapılandırma ve rapor yapısı düzenleyicileri aynı davranışı kullanır.
 */
export function useStudioTextEdit(previous, limit, onChange) {
  const [rejectedValue, setRejectedValue] = useState(null);
  const rejected = rejectedValue === previous;
  const paste = (event) => {
    const input = event.currentTarget;
    const raw = event.clipboardData.getData('text/plain');
    const text = raw.replace(/[\r\n]+/gu, ' ');
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? start;
    const next = input.value.slice(0, start) + text + input.value.slice(end);
    const normalized = limitStudioText(next, limit, null);
    if (normalized === null) {
      event.preventDefault();
      setRejectedValue(previous);
    } else if (text !== raw) {
      event.preventDefault();
      const caret = (input.value.slice(0, start) + text).normalize('NFC').length;
      input.value = normalized;
      input.setSelectionRange(caret, caret);
      setRejectedValue(null);
      onChange(normalized);
    }
  };
  const change = (event) => {
    const input = event.target;
    const next = limitStudioText(input.value.replace(/[\r\n]+/gu, ' '), limit, null);
    if (next !== null) {
      setRejectedValue(null);
      onChange(next);
      return;
    }
    const position = Math.max(0, (input.selectionStart ?? input.value.length) - (input.value.length - previous.length));
    input.value = previous;
    input.setSelectionRange(position, position);
    setRejectedValue(previous);
  };
  return { change, paste, rejected };
}
