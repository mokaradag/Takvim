'use client';
import { useLayoutEffect, useRef, useState } from 'react';
import { activeTitleToken, removeTitleToken, titleTokenSuggestions } from './taskTitleTokens.js';

const SUGGESTIONS_ID = 'yeni-gorev-onerileri';

/** Yeni görevin başlığı ve `@` kişi, `#` proje, `!` öncelik kısayolları. */
export function ComposerTitle({ titleRef, title, missing, people, projectOptions, canManageAssignees, onType, onPick, onSubmit }) {
  // Başlık kısayolları: öneri yalnızca kullanıcı seçince alana yazılır.
  const [caret, setCaret] = useState(null);
  const [suggestionIndex, setSuggestionIndex] = useState(null);
  const token = caret == null ? null : activeTitleToken(title, caret);
  const suggestions = titleTokenSuggestions(token, { people, projectOptions, canManageAssignees });
  // Harf yazılmadan Enter kaydeder; kısayol harfi yazıldığında ilk öneri etkindir.
  const activeIndex = suggestionIndex ?? (token?.query && !/^\d/.test(token.query) ? 0 : -1);
  const activeSuggestion = suggestions[activeIndex] || null;
  const activeValue = activeSuggestion?.value;

  useLayoutEffect(() => {
    if (activeValue != null) document.getElementById(`${SUGGESTIONS_ID}-${activeIndex}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [activeIndex, activeValue, title]);

  const trackCaret = (event) => {
    const { selectionStart, selectionEnd } = event.currentTarget;
    setCaret(selectionStart === selectionEnd ? selectionStart : null);
    setSuggestionIndex(null);
  };
  // Kısayol metni çıkınca imleç yazının sonuna atlamaz, bulunduğu yerde kalır.
  const caretAfterToken = useRef(null);
  useLayoutEffect(() => {
    if (caretAfterToken.current == null) return;
    titleRef.current?.setSelectionRange(caretAfterToken.current, caretAfterToken.current);
    caretAfterToken.current = null;
  }, [title, titleRef]);
  const applySuggestion = (suggestion) => {
    const next = removeTitleToken(title, token);
    caretAfterToken.current = next.caret;
    onPick(suggestion, next.text);
    setCaret(null);
    setSuggestionIndex(null);
    titleRef.current?.focus();
  };

  /** Açık öneri listesinin tuşları; tuş listeye aitse `true` döner. */
  const onSuggestionKey = (event) => {
    if (!suggestions.length) return false;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      const start = activeIndex < 0 && step < 0 ? 0 : activeIndex;
      setSuggestionIndex((start + step + suggestions.length) % suggestions.length);
      return true;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setCaret(null);
      return true;
    }
    if ((event.key === 'Enter' || (event.key === 'Tab' && !event.shiftKey)) && activeSuggestion) {
      event.preventDefault();
      applySuggestion(activeSuggestion);
      return true;
    }
    return false;
  };

  const onTitleKeyDown = (event) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'Enter' && event.repeat) {
      event.preventDefault();
      return;
    }
    if (onSuggestionKey(event)) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      onSubmit();
    }
  };

  return (
    <div className="composer-title" data-tour="gorev.baslik">
      <input
        ref={titleRef}
        value={title}
        onChange={(event) => { onType(event.target.value); trackCaret(event); }}
        onClick={trackCaret}
        onSelect={(event) => {
          if (event.currentTarget.selectionStart !== caret && caret != null) trackCaret(event);
        }}
        onKeyUp={(event) => {
          if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) trackCaret(event);
        }}
        onKeyDown={onTitleKeyDown}
        onBlur={() => setCaret(null)}
        placeholder="Yapılacak işi yazın"
        autoComplete="off"
        role="combobox"
        aria-label="Görev başlığı"
        aria-expanded={suggestions.length > 0}
        aria-controls={SUGGESTIONS_ID}
        aria-autocomplete="list"
        aria-activedescendant={activeSuggestion ? `${SUGGESTIONS_ID}-${activeIndex}` : undefined}
        aria-invalid={missing}
        aria-describedby="yeni-gorev-ipucu"
      />
      <div id={SUGGESTIONS_ID} role="listbox" aria-label="Kısayol önerileri" className="composer-suggestions" hidden={!suggestions.length}>
        {suggestions.map((suggestion, index) => (
          <div
            key={suggestion.value}
            id={`${SUGGESTIONS_ID}-${index}`}
            role="option"
            aria-selected={index === activeIndex}
            className={index === activeIndex ? 'is-active' : ''}
            // Odak başlıkta kalır; tıklama odağı almadan seçer.
            onMouseDown={(event) => event.preventDefault()}
              onClick={() => applySuggestion(suggestion)}
          >
            <span>{suggestion.label}</span>
            {suggestion.description && <small>{suggestion.description}</small>}
          </div>
        ))}
      </div>
      <div id="yeni-gorev-ipucu" className={missing ? 'composer-hint is-error' : 'composer-hint'}>
        {missing
          ? 'Kaydetmek için görev başlığı girin.'
          : <><kbd>@</kbd> kişi <kbd>#</kbd> proje <kbd>!</kbd> öncelik</>}
      </div>
    </div>
  );
}
