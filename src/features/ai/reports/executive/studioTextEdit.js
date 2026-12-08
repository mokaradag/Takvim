import { useRef, useState } from 'react';
import { limitStudioText } from './studioModel.js';

/**
 * Kısa Stüdyo metin alanları için sınırlı düzenleme: sınırı aşan giriş sessizce kırpılmaz, reddedilir ve imleç
 * korunur; satır sonları tek boşluğa çevrilir. Yapılandırma ve rapor yapısı düzenleyicileri aynı davranışı kullanır.
 */
export function useStudioTextEdit(previous, limit, onChange) {
  const [rejectedValue, setRejectedValue] = useState(null);
  const [compositionText, setCompositionText] = useState(null);
  const composing = useRef(false);
  const rejected = rejectedValue === previous;
  const accept = (input) => {
    const next = limitStudioText(input.value.replace(/[\r\n]+/gu, ' '), limit, null);
    if (next !== null) {
      if (input.value !== next) {
        const positionAfterNormalization = (position) => input.value.slice(0, position).replace(/[\r\n]+/gu, ' ').normalize('NFC').length;
        const start = positionAfterNormalization(input.selectionStart ?? input.value.length);
        const end = positionAfterNormalization(input.selectionEnd ?? input.value.length);
        const direction = input.selectionDirection;
        input.value = next;
        input.setSelectionRange(start, end, direction);
      }
      setRejectedValue(null);
      onChange(next);
      return;
    }
    const position = Math.max(0, (input.selectionStart ?? input.value.length) - (input.value.length - previous.length));
    input.value = previous;
    input.setSelectionRange(position, position);
    setRejectedValue(previous);
  };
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
      // Seçili aralığa yerel metin ekleme, yapıştırmayı tarayıcının geri alma geçmişine tek işlem olarak yazar.
      const insertion = text.normalize('NFC');
      if (!input.ownerDocument.execCommand?.('insertText', false, insertion)) {
        input.setRangeText(insertion, start, end, 'end');
        accept(input);
      }
    }
  };
  const inputProps = {
    value: compositionText ?? previous,
    onPaste: paste,
    onChange(event) {
      if (composing.current) setCompositionText(event.currentTarget.value);
      else accept(event.currentTarget);
    },
    onCompositionStart() { composing.current = true; },
    onCompositionEnd(event) {
      composing.current = false;
      setCompositionText(null);
      accept(event.currentTarget);
    }
  };
  return { inputProps, rejected };
}
