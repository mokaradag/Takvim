'use client';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { AnchoredPopover, navigateMenu } from '../../../components/AnchoredPopover.jsx';
import { SwitchTrack } from '../../../components/Switch.jsx';
import { Icons } from '../../../components/icons';
import { ASSISTANT_MODES, assistantModeLabel, normalizeAssistantMessageText } from '../../../domain/ai/assistantContract.js';
import { keyboardOwnedElsewhere } from '../../../hooks/useModalFocusTrap.js';
import { composerKeyAction } from './assistantInteraction.js';
import { characterCountLabel } from './assistantPresentation.js';
import { insertTranscript } from './voice/insertTranscript.js';
import { VoiceButton, VoiceLayer } from './voice/VoiceInput.jsx';

/**
 * Yazma alanı: ileti kutusu ve aynı yüzeydeki tek etiket. Etiket yanıtın neye
 * dayanacağını ve açık seçenekleri yazar; kaynak, "Notlar ve iletiler" ve Derin
 * düşünme onun menüsündedir. Enter gönderir, Shift+Enter satır ekler; giriş
 * yöntemi birleştirmesi sürerken Enter gönderim sayılmaz. Yanıt sürerken taslak
 * yazılabilir ama gönderilemez (konuşmada tek üretim); gönder düğmesinin
 * yerini aynı boyuttaki Durdur alır. Boş ya da yalnızca boşluktan oluşan
 * ileti gönderilmez.
 *
 * `voice` verilirse mikrofon düğmesi çizilir. Konuşmanın metni imlecin yerine eklenir ve hiçbir zaman kendiliğinden
 * gönderilmez; odak düzenleme için yazma alanına döner. Alanda yazı varken gönderin yanındaki silgi alanın tümünü boşaltır.
 * `draftKey` taslağın hangi konuşmaya ait olduğunu söyler.
 */

const INSERTED_HINT = 'Metin eklendi. Göndermeden önce düzenleyebilirsiniz.';
const BUSY_HINT = 'Yanıt sürerken yeni ileti gönderilemez. Önce yanıtı durdurun ya da tamamlanmasını bekleyin.';

const SOURCES = Object.freeze([
  { id: 'rota', label: 'Rota verisi', icon: Icons.Database, tone: 'blue', help: 'Görüntüleme yetkiniz olan görev, proje ve ekip kayıtlarından, doğrulanmış kanıtla yanıtlar.' },
  { id: 'general', label: 'Genel sohbet', icon: Icons.Message, tone: 'teal', help: 'Rota verisi okunmaz; genel yardımcı olarak yanıtlar.' }
]);

export const INCLUDE_TEXT_HELP = 'Yalnızca bu ileti için, sorunuzun gerektirdiği kayıtlı açıklama, talep/karar iletisi ve değişiklik metinleri de okunabilir. İleti gönderilince kapanır.';
export const DEEP_MODE_HELP = 'Karmaşık sorular için daha kapsamlı düşünür; yanıt daha uzun sürebilir.';

/** Menüdeki satır: seçenek (radyo) ya da aç/kapa anahtarı. Açıklaması satırın içindedir. */
function MenuRow({ role, checked, icon: Glyph, tone, label, help, disabled = false, autoFocus = false, onSelect }) {
  const id = useId();
  return (
    <button
      type="button"
      role={role}
      aria-checked={checked}
      aria-labelledby={id}
      aria-describedby={`${id}-help`}
      data-autofocus={autoFocus && !disabled || undefined}
      tabIndex={-1}
      disabled={disabled}
      onClick={onSelect}
    >
      <Glyph size={16} className={`tone-${tone}`} aria-hidden="true" />
      <span><b id={id}>{label}</b><small id={`${id}-help`}>{help}</small></span>
      {role === 'menuitemcheckbox' ? <SwitchTrack /> : <i className="rota-composer-radio" aria-hidden="true" />}
    </button>
  );
}

function optionSummary({ modes, mode, dataEnabled, source, includeText }) {
  const available = (id) => modes.find((item) => item.id === id && item.available);
  const deepMode = available(ASSISTANT_MODES.STANDARD) ? available(ASSISTANT_MODES.DEEP) : null;
  const deep = Boolean(available(ASSISTANT_MODES.DEEP)) && mode === ASSISTANT_MODES.DEEP;
  const deepLabel = deepMode?.label || assistantModeLabel(ASSISTANT_MODES.DEEP);
  const texts = dataEnabled && source === 'rota';
  const chosen = SOURCES.find((item) => item.id === (dataEnabled ? source : 'general')) || SOURCES[0];
  const consent = texts && includeText;
  const summary = [chosen.label, consent ? 'Notlar ve iletiler' : null, deep ? deepLabel : null].filter(Boolean).join(' · ');
  return { chosen, texts, consent, deep, deepMode, deepLabel, summary };
}

/**
 * Yanıt seçenekleri. Seçenek yoksa (tek kaynak, tek kip) hiçbir şey çizilmez.
 * Etiket yalnız varsayılandan ayrılan seçimi ekler.
 */
function ComposerOptions({ source, dataEnabled, dataAvailable, onSourceChange, includeText, onIncludeTextChange, mode, modes, onModeChange, disabled }) {
  const [anchor, setAnchor] = useState(null);
  const triggerRef = useRef(null);
  const { chosen, texts, consent, deep, deepMode, deepLabel, summary } = optionSummary({ modes, mode, dataEnabled, source, includeText });
  const hidden = !dataEnabled && !deepMode;
  const locked = disabled || hidden;
  useEffect(() => { if (locked) setAnchor(null); }, [locked]);
  if (hidden) return null;
  const Glyph = chosen.icon;
  const close = () => setAnchor(null);
  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className="rota-composer-options"
        data-tour="bilgin.secenek"
        data-consent={consent || undefined}
        aria-haspopup="menu"
        aria-expanded={Boolean(anchor)}
        aria-label={`Yanıt seçenekleri: ${summary}`}
        title={summary}
        disabled={disabled}
        onClick={() => setAnchor((current) => (current ? null : triggerRef.current))}
      >
        <Glyph size={15} aria-hidden="true" />
        <span>{summary}</span>
        <Icons.ChevronDown size={14} aria-hidden="true" />
      </button>
      {anchor && (
        <AnchoredPopover anchor={anchor} role="menu" label="Yanıt seçenekleri" className="rota-composer-menu" onClose={close} restoreFocusRef={triggerRef} onKeyDown={(event) => {
          if (event.key !== 'Tab') return navigateMenu(event);
          event.stopPropagation();
          anchor.focus({ preventScroll: true });
          close();
        }}>
          {dataEnabled && (
            <div role="group" aria-label="Yanıt kaynağı">
              {SOURCES.map((item) => (
                <MenuRow
                  key={item.id}
                  role="menuitemradio"
                  {...item}
                  checked={item.id === source}
                  autoFocus={item.id === source}
                  disabled={item.id === 'rota' && !dataAvailable}
                  onSelect={() => {
                    if (item.id !== source) onSourceChange?.(item.id);
                    close();
                  }}
                />
              ))}
            </div>
          )}
          {dataEnabled && (texts || deepMode) && <hr role="separator" />}
          {texts && (
            <MenuRow role="menuitemcheckbox" icon={Icons.Notes} tone="amber" label="Notlar ve iletiler" help={INCLUDE_TEXT_HELP} checked={includeText} onSelect={() => onIncludeTextChange?.(!includeText)} />
          )}
          {deepMode && (
            <MenuRow role="menuitemcheckbox" icon={Icons.Lightbulb} tone="violet" label={deepLabel} help={DEEP_MODE_HELP} checked={deep}
              onSelect={() => onModeChange?.(deep ? ASSISTANT_MODES.STANDARD : ASSISTANT_MODES.DEEP)} />
          )}
        </AnchoredPopover>
      )}
    </>
  );
}

function fitDraft(node) {
  if (!node?.style) return;
  node.style.height = 'auto';
  node.style.height = `${node.scrollHeight}px`;
}

export function AssistantComposer({
  value,
  onChange,
  onSubmit,
  onStop,
  generating = false,
  disabled = false,
  submitDisabled = false,
  mode,
  modes = [],
  onModeChange,
  source = 'rota',
  dataEnabled = false,
  dataAvailable = true,
  dataUnavailableMessage = null,
  onSourceChange,
  includeText = false,
  onIncludeTextChange,
  maxChars,
  placeholder = 'Bilgin’e sorun',
  formRef,
  inputRef,
  draftKey = null,
  voice = null
}) {
  const inputId = useId();
  const hintId = useId();
  const keyboardId = useId();
  const counterId = useId();
  const boxRef = useRef(null);
  const micRef = useRef(null);
  // Eklemenin yeri ve o yerin ait olduğu taslak; `done`, kapanışta odağın yazma alanına döneceğini söyler.
  const insertionRef = useRef({ at: 0, draft: '', done: false });
  // Eklenen metnin sonu; yeni taslak çizilir çizilmez imleç bir kez oraya konur.
  const caretRef = useRef(null);
  // Açık pencere, açıldığı andaki ayarla sürer; hazırlık bilgisi yenilense de kayıt kesilmez.
  const [activeVoice, setActiveVoice] = useState(null);
  const [storedHint, setHint] = useState(null);
  // Son eklemenin ortaya çıkardığı taslak; ekleme ipucu yalnızca onun altında yazar.
  const [inserted, setInserted] = useState(null);
  useEffect(() => {
    if (!generating) setHint((current) => (current === BUSY_HINT ? null : current));
  }, [generating]);
  const normalizedValue = normalizeAssistantMessageText(value);
  const normalizedLength = normalizedValue.length;
  const overLimit = normalizedLength > maxChars;
  // "Yanıt sürerken gönderilemez" yalnızca yanıt sürerken geçerlidir; eklenen metin sınırı aştıysa önemli olan sınırdır.
  const hint = (storedHint === BUSY_HINT && !generating)
    || (storedHint === INSERTED_HINT && (overLimit || disabled || inserted.key !== draftKey || inserted.draft !== value)) ? null : storedHint;
  const blank = !normalizedValue;
  const submissionEnabled = !disabled && !submitDisabled && !generating;
  const canSubmit = submissionEnabled && !blank && !overLimit;
  const counter = characterCountLabel(normalizedLength, maxChars);

  // Her konuşmanın alanı ayrıdır (`key`): birinde silinen yazı, ötekinde geri al komutuyla belirmez. Geri alma geçmişi
  // alanındır: konuşma değişince o da biter.
  // Yeniden açılan alan taslağıyla doğar ve tarayıcı imleci başa koyar; yazmak da konuşmak da taslağın sonundan sürer.
  useLayoutEffect(() => {
    const node = inputRef?.current;
    node?.setSelectionRange?.(node.value.length, node.value.length);
  }, [draftKey, inputRef]);
  useLayoutEffect(() => {
    const caret = caretRef.current;
    caretRef.current = null;
    if (caret?.draft === value) inputRef?.current?.setSelectionRange?.(caret.at, caret.at);
  }, [value, inputRef]);
  // Alan içeriğe göre büyür; üst sınır CSS'tedir (sonrası kendi içinde kayar).
  useEffect(() => { fitDraft(inputRef?.current); }, [draftKey, value, inputRef]);
  useEffect(() => {
    const node = inputRef?.current;
    if (!node?.style || typeof ResizeObserver !== 'function') return;
    let width = node.clientWidth;
    const observer = new ResizeObserver(() => {
      if (node.clientWidth === width) return;
      width = node.clientWidth;
      fitDraft(node);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [draftKey, inputRef]);

  const submit = () => {
    if (generating) {
      setHint(BUSY_HINT);
      return;
    }
    if (!canSubmit) return;
    const result = onSubmit(value);
    setHint(result?.ok === false && result.message ? result.message : null);
  };

  const openVoice = (event) => {
    // Kapanan pencere henüz sönüyorsa eklemenin yeri hâlâ ona aittir. Çift tıklamanın ikincisi mikrofonu açmaz:
    // silgi kalkınca mikrofon onun yerine kayar.
    if (activeVoice || event.detail > 1) return;
    const { selectionStart, selectionEnd, selectionDirection } = inputRef.current;
    insertionRef.current = { at: selectionDirection === 'backward' ? selectionStart : selectionEnd, draft: value, done: false };
    setHint(null);
    setActiveVoice(voice);
  };
  const addTranscript = (text) => {
    const { at, draft } = insertionRef.current;
    // Kayıt sürerken taslak değiştiyse (ör. reddedilen soru geri geldi) eski yer ona ait değildir: metin sona eklenir.
    const next = insertTranscript(value, text, value === draft ? at : value.length);
    insertionRef.current.done = true;
    caretRef.current = { draft: next.value, at: next.caret };
    onChange(next.value);
    setInserted({ key: draftKey, draft: next.value });
    setHint(INSERTED_HINT);
  };
  const clearDraft = () => {
    const field = inputRef.current;
    field.focus();
    field.select();
    // Yerel silme tarayıcının geri alma geçmişine yazılır: yanlışlıkla basan kullanıcı, konuşmadan ayrılmadan Ctrl+Z ile geri getirir.
    if (!document.execCommand?.('delete')) onChange('');
    setHint(null);
  };
  // Metin eklendiyse odak yazma alanına geçer; vazgeçilirse odak tuzağı mikrofona döner. Pencerenin kendi odak tuzağı
  // kalktıktan sonra çalışır; kullanıcının bu arada odakladığı ögeden ve üstte açılmış yüzeyden odak alınmaz.
  useEffect(() => {
    if (activeVoice || !insertionRef.current.done) return;
    insertionRef.current.done = false;
    const node = inputRef?.current;
    const focused = document.activeElement;
    if (node && !node.disabled && (!focused || focused === document.body) && !keyboardOwnedElsewhere()) node.focus();
  }, [activeVoice, inputRef]);
  const voiceButton = (props) => <VoiceButton {...props} ref={micRef} open={Boolean(activeVoice)} disabled={disabled} onClick={openVoice} />;
  // Mikrofon gönderin yerindeyken alan boşsa yuvada o, yazı varsa gönder düğmesi durur.
  const sharedSlot = voice?.entry === 'yuva' && blank && !generating;

  // Kutunun boş alanına tıklamak yazma alanına odaklar; denetimler kendi işini yapar.
  const focusFromBox = (event) => {
    if (event.target !== event.currentTarget && !event.target?.classList?.contains?.('rota-assistant-toolbar')) return;
    event.preventDefault();
    inputRef?.current?.focus?.();
  };

  const onKeyDown = (event) => {
    const action = composerKeyAction({
      key: event.key,
      shiftKey: event.shiftKey,
      altKey: event.altKey,
      keyCode: event.keyCode,
      isComposing: event.nativeEvent?.isComposing
    }, { canSubmit: !event.repeat && !generating && !disabled && !submitDisabled });
    if (action === 'send') {
      event.preventDefault();
      submit();
    } else if (action === 'blocked') {
      event.preventDefault();
      if (generating) setHint(BUSY_HINT);
    }
  };

  return (
    <form
      ref={formRef}
      className="rota-assistant-composer"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div ref={boxRef} data-tour="bilgin.yazma" className={`rota-assistant-composer-box${disabled ? ' is-disabled' : ''}`} onPointerDown={focusFromBox}>
        <label className="sr-only" htmlFor={inputId}>Bilgin’e iletiniz</label>
        <textarea
          key={draftKey}
          id={inputId}
          ref={inputRef}
          className="rota-assistant-input"
          rows={1}
          value={value}
          placeholder={placeholder}
          disabled={disabled}
          aria-invalid={overLimit || undefined}
          aria-describedby={`${hintId} ${counterId} ${keyboardId}`}
          enterKeyHint={canSubmit ? 'send' : undefined}
          onChange={(event) => {
            onChange(event.target.value);
            setHint(null);
          }}
          onKeyDown={onKeyDown}
        />
        <div className="rota-assistant-toolbar">
          <ComposerOptions
            source={source}
            dataEnabled={dataEnabled}
            dataAvailable={dataAvailable}
            onSourceChange={onSourceChange}
            includeText={includeText}
            onIncludeTextChange={onIncludeTextChange}
            mode={mode}
            modes={modes}
            onModeChange={onModeChange}
            disabled={disabled || generating}
          />
          {voice?.entry === 'etiket' && voiceButton({ labelled: true })}
          <span id={counterId} className="rota-assistant-composer-counter">
            {counter && !overLimit ? counter : null}
          </span>
          {voice && voice.entry !== 'etiket' && voiceButton({ prominent: sharedSlot })}
          {voice && value && (
            <button type="button" className="voice-clear" aria-label="Yazıyı temizle" title="Yazıyı temizle" disabled={disabled} onClick={clearDraft}>
              <Icons.Eraser size={18} aria-hidden="true" />
            </button>
          )}
          {/* Gönder ile Durdur aynı boyutta ve aynı sabit yuvada yer değiştirir. */}
          <span className={`rota-assistant-composer-action${voice?.entry === 'yuva' ? ' voice-slot' : ''}`} hidden={sharedSlot}>
            {generating ? (
              <button type="button" className="rota-assistant-stop" title="Yanıtı durdur" onClick={onStop}>
                <Icons.Stop size={15} aria-hidden="true" />
                <span className="sr-only">Durdur</span>
              </button>
            ) : (
              <button type="submit" className="rota-assistant-send" data-tour="bilgin.gonder" disabled={!canSubmit} aria-label="Gönder" title="Gönder (Enter)">
                <Icons.ArrowUp size={17} aria-hidden="true" />
              </button>
            )}
          </span>
        </div>
      </div>
      <p id={hintId} className={`rota-assistant-composer-hint${(hint && hint !== INSERTED_HINT) || overLimit ? ' is-warn' : ''}`} aria-live="polite">
        {hint || (overLimit ? `İleti en fazla ${maxChars.toLocaleString('tr-TR')} karakter olabilir.` : null)}
      </p>
      <span id={keyboardId} className="sr-only">{submissionEnabled ? 'Enter gönderir, Shift+Enter yeni satır ekler.' : 'Gönderim şu anda kapalı. Shift+Enter yeni satır ekler.'}</span>
      {dataEnabled && dataUnavailableMessage && <p className="rota-assistant-composer-note" role="status">{dataUnavailableMessage}</p>}
      {activeVoice && <VoiceLayer voice={activeVoice} anchorRef={boxRef} returnRef={micRef} appends={!blank} onText={addTranscript} onClosed={() => setActiveVoice(null)} />}
    </form>
  );
}
