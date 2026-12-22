'use client';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { DateInput } from '../../components/DateInput';
import { Icons } from '../../components/icons';
import { Spinner } from '../../components/Loader';
import { SearchableSelect } from '../../components/SearchableSelect';
import { Avatar } from '../../components/ui';
import { PRIORITIES, normalizePriorityId } from '../../domain/constants/index.js';
import { useModalFocusTrap } from '../../hooks/useModalFocusTrap.js';
import { useTodayKey } from '../../hooks/useTodayKey.js';
import { taskEditorPatch } from '../../state/taskEditorCommit.js';
import { useCalendars } from '../../state/hooks';
import { resolveTaskCalendar } from '../../scheduling/calendars';
import { addDays, fmtISO } from '../../scheduling/dates';
import { AssigneeMailToggle } from '../assignment-coordination/AssigneeMailToggle.jsx';
import { TaskTagSelect } from './TaskTagSelect.jsx';
import { planDetailsSummary } from './planDetailsSummary.js';
import { activeTitleToken, removeTitleToken, titleTokenSuggestions } from './taskTitleTokens.js';
import { useTaskEditorFields } from './useTaskEditorFields.jsx';

const SUGGESTIONS_ID = 'yeni-gorev-onerileri';

/** Terminde en sık seçilen üç gün; diğerleri takvimden seçilir. */
function dueShortcuts(base) {
  return [['Bugün', 0], ['Yarın', 1], ['Haftaya', 7]]
    .map(([label, days]) => ({ label, value: fmtISO(addDays(base, days)) }));
}

function Field({ label, labelFor, children }) {
  return (
    <div className="composer-field">
      <label className="composer-label" htmlFor={labelFor}>{label}</label>
      <div className="composer-control">{children}</div>
    </div>
  );
}

/**
 * Yeni görev penceresi.
 *
 * Görevi açmak için gereken alanlar tek ekrandadır; kalan alanlar "Tüm
 * ayrıntılar" ile aynı taslağı çekmecede açar. Pencere kendi kayıt yolunu
 * kurmaz: taslak, yetki ve varsayılanlar görev çekmecesiyle ortaktır.
 */
export function TaskComposer({
  task,
  tasks,
  onClose,
  onUpdate,
  onSave,
  onCreateNext,
  onShowDetails,
  canManageAssignees = true,
  canChooseWbs = true,
  selfOnly = false,
  isSaving = false,
  saveError = null,
  planDetailsOpen = false,
  newTask = null
}) {
  const dialogRef = useRef(null);
  const titleRef = useRef(null);
  const assigneeRef = useRef(null);
  const initialTask = useRef(task);
  useModalFocusTrap({ containerRef: dialogRef, initialFocusRef: titleRef, priority: 310, blocksCommandPalette: true, onClose, blocked: isSaving });

  const {
    allWbs, selectedProject, projectTags, projectOptions, wbsOptions, wbsAdvisoryRoot,
    selectedAssignees, candidatePeople, personOptions, lastAssigneeLocked,
    changeProject, addAssignee, removeAssignee
  } = useTaskEditorFields({ task, tasks, onUpdate, isCreating: true, canManageAssignees, canChooseWbs });
  const calendar = resolveTaskCalendar(task, selectedProject ? [selectedProject] : [], useCalendars());
  const todayKey = useTodayKey(calendar.timezone);
  const save = (patch) => onUpdate(task.id, patch);

  const [notifyAssignees, setNotifyAssignees] = useState(false);
  const [titleMissing, setTitleMissing] = useState(false);
  const title = task.task || '';

  // Başlık kısayolları: öneri yalnızca kullanıcı seçince alana yazılır.
  const [caret, setCaret] = useState(null);
  const [suggestionIndex, setSuggestionIndex] = useState(null);
  const token = caret == null ? null : activeTitleToken(title, caret);
  const suggestions = titleTokenSuggestions(token, { people: candidatePeople, projectOptions, canManageAssignees });
  // Harf yazılmadan Enter kaydeder; kısayol harfi yazıldığında ilk öneri etkindir.
  const activeIndex = suggestionIndex ?? (token?.query ? 0 : -1);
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
  }, [title]);
  const applySuggestion = (suggestion) => {
    const next = removeTitleToken(title, token);
    caretAfterToken.current = next.caret;
    save({ task: next.text });
    if (suggestion.kind === 'person') addAssignee(suggestion.value);
    else if (suggestion.kind === 'project') changeProject(suggestion.value);
    else save({ priority: suggestion.value });
    setCaret(null);
    setSuggestionIndex(null);
    titleRef.current?.focus();
  };

  const dateValid = () => {
    const invalid = dialogRef.current?.querySelector('.date-input-shell input:invalid');
    if (!invalid) return true;
    invalid.focus();
    invalid.reportValidity();
    return false;
  };

  const submit = (action) => {
    if (isSaving || !dateValid()) return;
    if (!title.trim()) {
      setTitleMissing(true);
      titleRef.current?.focus();
      return;
    }
    // İş paketi seçilmediyse kayıt projenin kök düzeyinde açılır.
    action({ ...task, wbsId: wbsAdvisoryRoot ?? task.wbsId, task: title.trim() }, { notifyAssignees });
  };

  const onTitleKeyDown = (event) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'Enter' && event.repeat) {
      event.preventDefault();
      return;
    }
    if (suggestions.length) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const step = event.key === 'ArrowDown' ? 1 : -1;
        const start = activeIndex < 0 && step < 0 ? 0 : activeIndex;
        setSuggestionIndex((start + step + suggestions.length) % suggestions.length);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setCaret(null);
        return;
      }
      if ((event.key === 'Enter' || (event.key === 'Tab' && !event.shiftKey)) && activeSuggestion) {
        event.preventDefault();
        applySuggestion(activeSuggestion);
        return;
      }
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      submit(onSave);
    }
  };

  // Pencereden açılan yeni proje, durum katmanına yansıdığında bu taslağa seçilir.
  const [createdProjectId, setCreatedProjectId] = useState(null);
  useEffect(() => {
    if (!createdProjectId || !projectOptions.some((option) => option.value === createdProjectId)) return;
    setCreatedProjectId(null);
    changeProject(createdProjectId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [createdProjectId, projectOptions]);

  const priority = normalizePriorityId(task.priority);
  const wbsVisible = planDetailsOpen && canChooseWbs && wbsOptions.length > 1;

  return (
    <div className="composer-layer">
      <div className="composer-backdrop" onClick={() => {
        if (!isSaving && !notifyAssignees && !title.trim() && !task.description?.trim()
          && !Object.keys(taskEditorPatch({ description: '', ...initialTask.current }, task)).length
          && dateValid()) onClose();
      }} />
      <section ref={dialogRef} className="task-composer" role="dialog" aria-modal="true" aria-labelledby="yeni-gorev-baslik">
        <header className="composer-head">
          <h2 id="yeni-gorev-baslik">Yeni görev</h2>
          <button type="button" className="icon-btn" onClick={onClose} disabled={isSaving} aria-label="Kapat"><Icons.Close size={16} /></button>
        </header>

        <fieldset className="composer-body" disabled={isSaving}>
          <div className="composer-title">
            <input
              ref={titleRef}
              value={title}
              onChange={(event) => { setTitleMissing(false); save({ task: event.target.value }); trackCaret(event); }}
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
              aria-invalid={titleMissing}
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
                  onMouseDown={(event) => { event.preventDefault(); if (event.button === 0) applySuggestion(suggestion); }}
                >
                  <span>{suggestion.label}</span>
                  {suggestion.description && <small>{suggestion.description}</small>}
                </div>
              ))}
            </div>
            <div id="yeni-gorev-ipucu" className={titleMissing ? 'composer-hint is-error' : 'composer-hint'}>
              {titleMissing
                ? 'Kaydetmek için görev başlığı girin.'
                : <><kbd>@</kbd> kişi <kbd>#</kbd> proje <kbd>!</kbd> öncelik</>}
            </div>
          </div>

          <Field label="Proje">
            <SearchableSelect
              value={task.projectId || ''}
              options={projectOptions}
              onChange={changeProject}
              ariaLabel="Proje"
              placeholder="Proje seçin"
              searchPlaceholder="Proje kodu, adı veya türüyle ara"
              maxVisible={60}
              style={{ flex: 1, minWidth: 0 }}
            />
            {newTask?.canCreateProjects && (
              <button type="button" className="btn ghost" onClick={() => newTask.openProject(setCreatedProjectId)}>
                <Icons.Plus size={13} /> Yeni proje
              </button>
            )}
          </Field>

          {wbsVisible && (
            <Field label="İş paketi">
              <SearchableSelect
                value={task.wbsId || ''}
                options={wbsOptions}
                onChange={(wbsId) => save({ wbsId: wbsId || null })}
                ariaLabel="İş paketi (WBS)"
                placeholder="WBS seçilmedi"
                searchPlaceholder="WBS kodu veya adıyla ara"
                maxVisible={60}
                style={{ flex: 1, minWidth: 0 }}
              />
              {wbsAdvisoryRoot != null && <p className="composer-note">İş paketi seçilmezse görev projenin kök düzeyinde açılır.</p>}
            </Field>
          )}

          <Field label="Termin">
            <DateInput
              value={task.targetFinish || ''}
              onChange={(value) => save({ targetFinish: value || null })}
              ariaLabel="Termin"
              allowEmpty={false}
              style={{ width: 168 }}
            />
            <div className="composer-due" role="group" aria-label="Termin kısayolları">
              {dueShortcuts(todayKey).map((shortcut) => (
                <button
                  key={shortcut.label}
                  type="button"
                  className="btn ghost sm"
                  aria-pressed={task.targetFinish === shortcut.value}
                  onClick={() => save({ targetFinish: shortcut.value })}
                >
                  {shortcut.label}
                </button>
              ))}
            </div>
          </Field>

          <Field label="Sorumlular">
            <div className="composer-people">
              {selectedAssignees.map((record) => (
                <span key={record.key} className="composer-person">
                  <Avatar name={record.name} person={record.person} size="sm" />
                  <span>{record.name}{record.id != null && canManageAssignees && (
                    selectedAssignees.some((other) => other !== record && other.name === record.name)
                    || candidatePeople.some((other) => other.name === record.name)
                  ) && ` · ${record.id}`}</span>
                  {canManageAssignees && record.id != null && (
                    <button
                      type="button"
                      onClick={() => { removeAssignee(record); assigneeRef.current?.focus(); }}
                      disabled={lastAssigneeLocked}
                      aria-label={`${record.name}${selectedAssignees.some((other) => other !== record && other.name === record.name) ? ' · ' + record.id : ''} kaldır`}
                      title={lastAssigneeLocked ? 'Görevde en az bir sorumlu kalmalıdır.' : undefined}
                    >
                      <Icons.Close size={11} />
                    </button>
                  )}
                </span>
              ))}
              {canManageAssignees && (
                <SearchableSelect
                  value=""
                  buttonRef={assigneeRef}
                  options={personOptions}
                  onChange={addAssignee}
                  ariaLabel="Sorumlu ekle"
                  placeholder="Sorumlu ekle"
                  searchPlaceholder="Ad, sicil, unvan veya birimle ara"
                  emptyText="Eklenebilecek başka personel bulunamadı."
                  maxVisible={60}
                  compact
                  style={{ width: 190 }}
                />
              )}
            </div>
            {selfOnly && <p className="composer-note">Bu projede yalnızca kendinize görev açabilirsiniz.</p>}
          </Field>

          <Field label="Öncelik">
            <div className="seg" role="group" aria-label="Görev önceliği">
              {Object.values(PRIORITIES).map((option) => (
                <button
                  key={option.id}
                  type="button"
                  className={`composer-priority${priority === option.id ? ' active' : ''}`}
                  aria-pressed={priority === option.id}
                  style={{ '--priority-color': option.color }}
                  onClick={() => { if (priority !== option.id) save({ priority: option.id }); }}
                >
                  <Icons.Flag size={12} aria-hidden="true" /> {option.label}
                </button>
              ))}
            </div>
          </Field>

          <Field label="Etiket">
            <div style={{ flex: 1, minWidth: 0 }}>
              <TaskTagSelect value={task.keyword} project={selectedProject} tags={projectTags} onChange={(keyword) => save({ keyword })} />
            </div>
          </Field>

          <Field label="Not" labelFor="yeni-gorev-not">
            <textarea
              id="yeni-gorev-not"
              className="input"
              rows={2}
              value={task.description || ''}
              onChange={(event) => save({ description: event.target.value })}
              placeholder="İsteğe bağlı"
            />
          </Field>
        </fieldset>

        {saveError && <div className="drawer-save-error" role="alert">{saveError}</div>}

        <footer className="composer-foot">
          <button type="button" className="btn ghost composer-details" onClick={() => dateValid() && onShowDetails(notifyAssignees)} disabled={isSaving}>
            <Icons.Maximize size={13} />
            <span>Tüm ayrıntılar</span>
            <small>Plan: {planDetailsSummary(task, allWbs)}</small>
          </button>
          <AssigneeMailToggle checked={notifyAssignees} disabled={isSaving} onChange={setNotifyAssignees} />
          <div className="composer-actions">
            <button type="button" className="btn" onClick={() => submit(onCreateNext)} disabled={isSaving}>Oluştur ve yenisine geç</button>
            <button type="button" className="btn primary" onClick={() => submit(onSave)} disabled={isSaving} aria-busy={isSaving}>
              {isSaving ? <Spinner size={13} /> : <Icons.Plus size={14} />} {isSaving ? 'Kaydediliyor…' : 'Oluştur'}
            </button>
          </div>
        </footer>
      </section>
    </div>
  );
}
