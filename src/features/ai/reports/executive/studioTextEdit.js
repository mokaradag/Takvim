import { useState } from 'react';
import { limitStudioText } from './studioModel.js';

/**
 * Kısa Stüdyo metin alanları için sınırlı düzenleme: sınırı aşan giriş sessizce kırpılmaz, reddedilir ve imleç
 * korunur; satır sonları tek boşluğa çevrilir. Yapılandırma ve rapor yapısı düzenleyicileri aynı davranışı kullanır.
 */
export function useStudioTextEdit(previous, limit, onChange) {
  const [rejectedValue, setRejectedValue] = useState(null);
  const rejected = rejectedValue === previous;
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
  return { change, rejected };
}
