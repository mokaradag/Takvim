import { useCallback, useRef, useState } from 'react';
import { limitStudioText } from './studioModel.js';

const singleLine = (text) => text.replace(/[\r\n\u2028\u2029]+/gu, ' ');

/**
 * Kısa Stüdyo metin alanları için sınırlı düzenleme: sınırı aşan giriş sessizce kırpılmaz, reddedilir ve imleç
 * korunur; satır sonları tek boşluğa çevrilir. Yapılandırma ve rapor yapısı düzenleyicileri aynı davranışı kullanır.
 */
export function useStudioTextEdit(previous, limit, onChange) {
  const [rejectedValue, setRejectedValue] = useState(null);
  const [compositionText, setCompositionText] = useState(null);
  const composing = useRef(false);
  const compositionSelection = useRef(null);
  const inputElement = useRef(null);
  const inputSelection = useRef(null);
  const rememberSelection = useCallback(({ currentTarget: input }) => {
    inputSelection.current = [input.value, input.selectionStart, input.selectionEnd, input.selectionDirection];
  }, []);
  const attachInput = useCallback((input) => {
    inputElement.current?.removeEventListener('beforeinput', rememberSelection);
    inputSelection.current = null;
    inputElement.current = input;
    input?.addEventListener('beforeinput', rememberSelection);
  }, [rememberSelection]);
  const normalizedPastes = useRef([]);
  // Geri alınan normalleştirilmiş yapıştırmalar: yineleme kaydı geri getirir, böylece sonraki geri alma imleci yine korur.
  const undonePastes = useRef([]);
  const rejected = rejectedValue === previous;
  const accept = (input, originalSelection = null) => {
    const next = limitStudioText(singleLine(input.value), limit, null);
    if (next !== null) {
      if (input.value !== next) {
        const positionAfterNormalization = (position) => singleLine(input.value.slice(0, position)).normalize('NFC').length;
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
    input.setSelectionRange(...(originalSelection ?? [position, position]));
    setRejectedValue(previous);
  };
  const paste = (event) => {
    const input = event.currentTarget;
    const raw = event.clipboardData.getData('text/plain');
    const text = singleLine(raw);
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? start;
    const next = input.value.slice(0, start) + text + input.value.slice(end);
    const normalized = limitStudioText(next, limit, null);
    if (normalized === null) {
      event.preventDefault();
      setRejectedValue(previous);
    } else if (normalized !== input.value.slice(0, start) + raw + input.value.slice(end)) {
      event.preventDefault();
      // Seçili aralığa yerel metin ekleme, yapıştırmayı tarayıcının geri alma geçmişine tek işlem olarak yazar.
      let from = start;
      let to = end;
      while (from > 0 && !normalized.startsWith(input.value.slice(0, from))) from -= 1;
      while (to < input.value.length && !normalized.endsWith(input.value.slice(to))) to += 1;
      const insertion = normalized.slice(from, normalized.length - (input.value.length - to));
      undonePastes.current = [];
      if (from !== start || to !== end) {
        normalizedPastes.current.push({ before: input.value, after: normalized, selection: [start, end, input.selectionDirection] });
      }
      input.setSelectionRange(from, to);
      if (!input.ownerDocument.execCommand?.('insertText', false, insertion)) {
        input.setRangeText(insertion, from, to, 'end');
        accept(input);
      }
    }
  };
  const inputProps = {
    ref: attachInput,
    value: compositionText ?? previous,
    onPaste: paste,
    onChange(event) {
      if (composing.current) setCompositionText(event.currentTarget.value);
      else {
        const input = event.currentTarget;
        const inputType = event.nativeEvent?.inputType;
        const paste = normalizedPastes.current.at(-1);
        const redone = undonePastes.current.at(-1);
        const selection = inputSelection.current;
        inputSelection.current = null;
        accept(input, selection?.[0] === previous ? selection.slice(1) : null);
        if (paste && inputType === 'historyUndo' && previous === paste.after && input.value === paste.before) {
          input.setSelectionRange(...paste.selection);
          undonePastes.current.push(normalizedPastes.current.pop());
        } else if (redone && inputType === 'historyRedo' && previous === redone.before && input.value === redone.after) {
          normalizedPastes.current.push(undonePastes.current.pop());
        } else if (inputType !== 'historyUndo' && inputType !== 'historyRedo') {
          // Yeni düzenleme tarayıcının yineleme geçmişini siler; bekleyen yineleme kayıtları da geçersizdir.
          undonePastes.current = [];
        }
      }
    },
    onCompositionStart(event) {
      const { selectionStart, selectionEnd, selectionDirection } = event.currentTarget;
      compositionSelection.current = [selectionStart, selectionEnd, selectionDirection];
      composing.current = true;
    },
    onCompositionEnd(event) {
      composing.current = false;
      setCompositionText(null);
      accept(event.currentTarget, compositionSelection.current);
      compositionSelection.current = null;
      inputSelection.current = null;
    }
  };
  return { inputProps, rejected };
}
