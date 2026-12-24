'use client';
import { useEffect, useRef, useState } from 'react';
import { DateInput } from '../../components/DateInput';
import { Icons } from '../../components/icons';
import { Spinner } from '../../components/Loader';
import { SearchableSelect } from '../../components/SearchableSelect';
import { Segmented } from '../../components/Segmented.jsx';
import { PriorityIcon } from '../../components/ui';
import { PRIORITIES, normalizePriorityId } from '../../domain/constants/index.js';
import { useModalFocusTrap } from '../../hooks/useModalFocusTrap.js';
import { useTodayKey } from '../../hooks/useTodayKey.js';
import { taskEditorPatch } from '../../state/taskEditorCommit.js';
import { useCalendars } from '../../state/hooks';
import { getTaskCalendarWarnings } from '../../scheduling/calendarWarnings';
import { resolveTaskCalendar } from '../../scheduling/calendars';
import { addDays, fmtISO } from '../../scheduling/dates';
import { AssigneeMailToggle } from '../assignment-coordination/AssigneeMailToggle.jsx';
import { ComposerPeople } from './ComposerPeople.jsx';
import { ComposerPlan } from './ComposerPlan.jsx';
import { ComposerTitle } from './ComposerTitle.jsx';
import { TaskTagSelect } from './TaskTagSelect.jsx';
import { CalendarWarnings, ComposerField } from './taskFields.jsx';
import { TASK_FORM_VIEWS } from './taskFormViews.js';
import { useTaskEditorFields } from './useTaskEditorFields.jsx';

/** Terminde en sık seçilen üç gün; diğerleri takvimden seçilir. */
function dueShortcuts(base) {
  return [['Bugün', 0], ['Yarın', 1], ['Haftaya', 7]]
    .map(([label, days]) => ({ label, value: fmtISO(addDays(base, days)) }));
}

/**
 * Yeni görev penceresi.
 *
 * Görevi açmak için gereken alanlar her zaman görünür. Plan alanları aynı
 * pencerede açılır ya da özetiyle kapalı durur; kalan alanlar "Tüm ayrıntılar"
 * ile aynı taslağı çekmecede açar. Pencere kendi kayıt yolunu kurmaz: taslak,
 * yetki ve varsayılanlar görev çekmecesiyle ortaktır.
 */
export function TaskComposer({
  restoreFocusRef,
  task,
  tasks,
  onClose,
  onUpdate,
  onSave,
  onCreateNext,
  onShowDetails,
  canManageAssignees = true,
  canChooseWbs = true,
  canManageStructure = false,
  selfOnly = false,
  isSaving = false,
  saveError = null,
  planDetailsOpen = false,
  defaultPlanDetailsOpen = planDetailsOpen,
  onPlanDetailsChange,
  onDefaultPlanDetailsChange,
  newTask = null
}) {
  const dialogRef = useRef(null);
  const titleRef = useRef(null);
  const initialTask = useRef(task);
  const [dateRevision, setDateRevision] = useState(0);

  const {
    allWbs, selectedProject, projectTags, projectOptions, wbsOptions, wbsAdvisoryRoot,
    selectedAssignees, candidatePeople, personOptions, lastAssigneeLocked,
    changeProject, addAssignee, removeAssignee
  } = useTaskEditorFields({ task, tasks, onUpdate, isCreating: true, canManageAssignees, canChooseWbs });
  const calendars = useCalendars();
  const projects = selectedProject ? [selectedProject] : [];
  const calendar = resolveTaskCalendar(task, projects, calendars);
  const todayKey = useTodayKey(calendar.timezone);
  const save = (patch) => onUpdate(task.id, patch);

  const [notifyAssignees, setNotifyAssignees] = useState(false);
  const [titleMissing, setTitleMissing] = useState(false);
  const title = task.task || '';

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

  // Pencereden açılan yeni proje, durum katmanına yansıdığında bu taslağa seçilir.
  const [createdProjectId, setCreatedProjectId] = useState(null);
  useEffect(() => {
    if (!createdProjectId || !projectOptions.some((option) => option.value === createdProjectId)) return;
    setCreatedProjectId(null);
    changeProject(createdProjectId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [createdProjectId, projectOptions]);

  const priority = normalizePriorityId(task.priority);
  const dismiss = () => {
    const changed = notifyAssignees || title.trim() || task.description?.trim()
      || Object.keys(taskEditorPatch({ description: '', ...initialTask.current }, task)).length
      || dialogRef.current?.querySelector('.date-input-shell input:invalid');
    if (!changed || window.confirm('Görev taslağından vazgeçilsin mi?')) onClose();
  };
  useModalFocusTrap({ containerRef: dialogRef, initialFocusRef: titleRef, restoreFocusRef, priority: 310, blocksCommandPalette: true, onClose: dismiss, blocked: isSaving });

  // Yarım yazılmış bir tarih, alanı kapatınca sessizce kaybolmasın.
  const changeView = (open) => { if (open !== planDetailsOpen && dateValid()) onPlanDetailsChange?.(open); };
  const viewRef = useRef(null);
  const [defaultSaved, setDefaultSaved] = useState(false);
  const saveDefaultView = () => {
    onDefaultPlanDetailsChange?.(planDetailsOpen);
    setDefaultSaved(true);
    // Basılan düğme yerini onaya bırakır; odak seçili görünümde kalır.
    viewRef.current?.querySelector('[aria-pressed="true"]')?.focus();
  };
  const calendarWarnings = getTaskCalendarWarnings(task, { projects, calendars });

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
          <div className="composer-view" ref={viewRef}>
            {onDefaultPlanDetailsChange && planDetailsOpen !== defaultPlanDetailsOpen && (
              <button type="button" className="btn ghost sm" disabled={isSaving} title="Yeni görevler hep bu görünümle açılsın" onClick={saveDefaultView}>Varsayılan yap</button>
            )}
            <span className="composer-view-saved" role="status">
              {defaultSaved && planDetailsOpen === defaultPlanDetailsOpen && <><Icons.Check size={13} aria-hidden="true" />Varsayılan görünüm</>}
            </span>
            <Segmented label="Görev penceresi görünümü" options={TASK_FORM_VIEWS} value={planDetailsOpen} onChange={changeView} />
          </div>
          <button type="button" className="icon-btn" onClick={dismiss} disabled={isSaving} aria-label="Kapat"><Icons.Close size={16} /></button>
        </header>

        <fieldset className="composer-body" disabled={isSaving}>
          <ComposerTitle
            titleRef={titleRef}
            title={title}
            missing={titleMissing}
            people={candidatePeople}
            projectOptions={projectOptions}
            canManageAssignees={canManageAssignees}
            onType={(value) => { setTitleMissing(false); save({ task: value }); }}
            onPick={(suggestion, value) => {
              save({ task: value });
              if (suggestion.kind === 'person') addAssignee(suggestion.value);
              else if (suggestion.kind === 'project') changeProject(suggestion.value);
              else save({ priority: suggestion.value });
            }}
            onSubmit={() => submit(onSave)}
          />

          <ComposerField label="Proje">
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
          </ComposerField>

          <ComposerField label="Termin">
            <DateInput key={dateRevision}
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
                  onClick={() => { setDateRevision((value) => value + 1); save({ targetFinish: shortcut.value }); }}
                >
                  {shortcut.label}
                </button>
              ))}
            </div>
          </ComposerField>

          <CalendarWarnings warnings={calendarWarnings.filter((warning) => warning.field === 'targetFinish')} />
          <ComposerField label="Sorumlular">
            <ComposerPeople
              assignees={selectedAssignees}
              people={candidatePeople}
              options={personOptions}
              editable={canManageAssignees}
              lastLocked={lastAssigneeLocked}
              onAdd={addAssignee}
              onRemove={removeAssignee}
            />
            {selfOnly && <p className="composer-note">Bu projede yalnızca kendinize görev açabilirsiniz.</p>}
          </ComposerField>

          <ComposerField label="Öncelik">
            <div className="seg" role="group" aria-label="Görev önceliği">
              {Object.values(PRIORITIES).map((option) => (
                <button
                  key={option.id}
                  type="button"
                  className={priority === option.id ? 'active' : undefined}
                  aria-pressed={priority === option.id}
                  onClick={() => { if (priority !== option.id) save({ priority: option.id }); }}
                >
                  <PriorityIcon id={option.id} size={12} /> {option.label}
                </button>
              ))}
            </div>
          </ComposerField>

          <ComposerField label="Etiket">
            <div style={{ flex: 1, minWidth: 0 }}>
              <TaskTagSelect value={task.keyword} project={selectedProject} tags={projectTags} onChange={(keyword) => save({ keyword })} />
            </div>
          </ComposerField>

          <ComposerField label="Not" labelFor="yeni-gorev-not">
            <textarea
              id="yeni-gorev-not"
              className="input"
              rows={2}
              value={task.description || ''}
              onChange={(event) => save({ description: event.target.value })}
              placeholder="İsteğe bağlı"
            />
          </ComposerField>

          <ComposerPlan
            task={task}
            wbs={allWbs}
            wbsOptions={wbsOptions}
            wbsAtRoot={wbsAdvisoryRoot != null}
            canChooseWbs={canChooseWbs}
            canManageStructure={canManageStructure}
            projects={projects}
            calendars={calendars}
            warnings={calendarWarnings.filter((warning) => warning.field !== 'targetFinish')}
            open={planDetailsOpen}
            onToggle={() => changeView(!planDetailsOpen)}
            onChange={save}
          />
        </fieldset>

        {saveError && <div className="drawer-save-error" role="alert">{saveError}</div>}

        <footer className="composer-foot">
          <button type="button" className="btn ghost" title="Tekrar, ilişkiler ve kalan alanlar aynı taslakta açılır" onClick={() => dateValid() && onShowDetails(notifyAssignees)} disabled={isSaving}>
            <Icons.Maximize size={13} /> Tüm ayrıntılar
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
