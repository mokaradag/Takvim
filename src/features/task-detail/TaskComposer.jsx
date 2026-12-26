'use client';
import { useEffect, useRef, useState } from 'react';
import { DateInput } from '../../components/DateInput';
import { Icons } from '../../components/icons';
import { Spinner } from '../../components/Loader';
import { SearchableSelect } from '../../components/SearchableSelect';
import { Segmented } from '../../components/Segmented.jsx';
import { Switch } from '../../components/Switch.jsx';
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
import { ExternalAssigneePicker } from '../assignment-coordination/ExternalAssigneePicker.jsx';
import { TaskActionDialog } from '../tasks/TaskActionDialog.jsx';
import { ComposerPeople } from './ComposerPeople.jsx';
import { ComposerPlan } from './ComposerPlan.jsx';
import { ComposerTitle } from './ComposerTitle.jsx';
import { TaskCreatorByline } from './TaskCreatorByline.jsx';
import { TaskTagSelect } from './TaskTagSelect.jsx';
import { CalendarWarnings, ComposerField } from './taskFields.jsx';
import { TASK_FORM_VIEWS } from './taskFormViews.js';
import { StatusControl, isMilestone, milestoneTogglePatch } from './taskPlanSections.jsx';
import { useTaskEditorFields } from './useTaskEditorFields.jsx';

/** Terminde en sık seçilen üç gün; diğerleri takvimden seçilir. */
function dueShortcuts(base) {
  return [['Bugün', 0], ['Yarın', 1], ['Haftaya', 7]]
    .map(([label, days]) => ({ label, value: fmtISO(addDays(base, days)) }));
}

/**
 * Yeni görev penceresi.
 *
 * Görevi açmak için gereken alanlar her zaman görünür. Ayrıntılı görünüm, görev
 * penceresindeki bütün alanları aynı pencerede açar; Sade görünüm planı tek
 * satırda özetler. Görünüm değiştirmek taslağı değiştirmez. Pencere kendi kayıt
 * yolunu kurmaz: taslak, yetki ve bölümler görev penceresiyle ortaktır.
 */
export function TaskComposer({
  restoreFocusRef,
  task,
  tasks,
  onClose,
  onUpdate,
  onSave,
  onCreateNext,
  onUpdateRelatedTask,
  onPrepareSeries,
  successorCount = 0,
  generateSeries = false,
  hasUnsavedChanges = false,
  canManageAssignees = true,
  canChooseWbs = true,
  canManageStructure = false,
  canManageRecurrence = false,
  selfOnly = false,
  isSaving = false,
  saveError = null,
  planDetailsOpen = false,
  defaultPlanDetailsOpen = planDetailsOpen,
  onPlanDetailsChange,
  onDefaultPlanDetailsChange,
  requestDraft,
  onRequestDraftChange,
  creator = null,
  newTask = null
}) {
  const dialogRef = useRef(null);
  const titleRef = useRef(null);
  const initialTask = useRef(task);
  const [dateRevision, setDateRevision] = useState(0);

  const {
    people, allWbs, selectedProject, projectTags, projectOptions, wbsOptions, wbsAdvisoryRoot,
    selectedAssignees, candidatePeople, personOptions, lastAssigneeLocked, assignmentRequests,
    changeProject, addAssignee, addDirectoryAssignee, removeAssignee
  } = useTaskEditorFields({ task, tasks, onUpdate, isCreating: true, canManageAssignees, canChooseWbs, requestDraft, onRequestDraftChange });
  const calendars = useCalendars();
  const projects = selectedProject ? [selectedProject] : [];
  const calendar = resolveTaskCalendar(task, projects, calendars);
  const todayKey = useTodayKey(calendar.timezone);
  const save = (patch) => onUpdate(task.id, patch);

  const [notifyAssignees, setNotifyAssignees] = useState(false);
  const [titleMissing, setTitleMissing] = useState(false);
  const [staleWbsAction, setStaleWbsAction] = useState(null);
  const changedTarget = staleWbsAction && (staleWbsAction.project !== task.projectId
    || staleWbsAction.selected !== task.wbsId || staleWbsAction.root !== wbsAdvisoryRoot);
  const wbsButtonRef = useRef(null);
  const chooseWbs = useRef(false);
  useEffect(() => {
    if (!staleWbsAction && chooseWbs.current && planDetailsOpen) {
      chooseWbs.current = false;
      (wbsButtonRef.current?.disabled ? titleRef.current : wbsButtonRef.current)?.focus();
    }
  }, [planDetailsOpen, staleWbsAction]);
  const title = task.task || '';

  const dateValid = () => {
    const invalid = dialogRef.current?.querySelector('.date-input-shell input:invalid');
    if (invalid) {
      invalid.focus();
      invalid.reportValidity();
      return false;
    }
    // Takvimden gün seçmeden çıkıldıysa eski tarih ile kaydetmeden önce girdiye dön.
    const pending = dialogRef.current?.querySelector('.date-input-shell input[data-uncommitted]');
    pending?.focus();
    return !pending;
  };
  const hasUncommittedDate = () => Boolean(dialogRef.current?.querySelector('.date-input-shell input[data-uncommitted]'));

  const runSubmit = (action, wbsId) => {
    action({ ...task, wbsId, task: title.trim() }, {
      notifyAssignees,
      assignmentRequest: assignmentRequests.assignmentRequest
    });
  };

  const submit = (action) => {
    if (isSaving || !dateValid()) return;
    if (!title.trim()) {
      setTitleMissing(true);
      titleRef.current?.focus();
      return;
    }
    // Açıkça seçilmiş alt WBS düğümü veri tazelenmesinde silindiyse onaysız köke çevrilmez.
    if (task.wbsId && wbsAdvisoryRoot != null && task.wbsId !== wbsAdvisoryRoot) {
      setStaleWbsAction({ action, project: task.projectId, selected: task.wbsId, root: wbsAdvisoryRoot });
      return;
    }
    // Hiç iş paketi seçilmediyse kayıt projenin kök düzeyinde açılır.
    runSubmit(action, wbsAdvisoryRoot ?? task.wbsId);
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
  // İlişki, tekrar üretimi ve atama talebi taslağın alanlarında görünmez.
  const changed = () => notifyAssignees || hasUnsavedChanges || title.trim() || task.description?.trim()
    || Object.keys(taskEditorPatch({ description: '', ...initialTask.current }, task)).length > 0;
  const dismiss = () => {
    if (staleWbsAction) return;
    const asks = changed() || dialogRef.current?.querySelector('.date-input-shell input:invalid') || hasUncommittedDate();
    if (!asks || window.confirm('Görev taslağından vazgeçilsin mi?')) onClose();
  };
  useModalFocusTrap({ containerRef: dialogRef, initialFocusRef: titleRef, restoreFocusRef, priority: 310, blocksCommandPalette: true, onClose: dismiss, blocked: isSaving || Boolean(staleWbsAction) });

  // Yarım yazılmış bir tarih, alanı kapatınca sessizce kaybolmasın.
  const changeView = (open) => { if (!isSaving && open !== planDetailsOpen && dateValid()) onPlanDetailsChange?.(open); };
  const viewRef = useRef(null);
  const peopleSectionRef = useRef(null);
  const bodyRef = useRef(null);
  const mainRef = useRef(null);
  useEffect(() => {
    const body = bodyRef.current;
    const main = mainRef.current;
    if (!planDetailsOpen || !body || !main) {
      if (body) delete body.dataset.stickyMain;
      return undefined;
    }
    const update = () => {
      const fits = body.clientHeight > 0 && main.scrollHeight + 16 <= body.clientHeight;
      body.dataset.stickyMain = String(fits);
    };
    update();
    if (typeof ResizeObserver !== 'function') return undefined;
    const observer = new ResizeObserver(update);
    observer.observe(body);
    observer.observe(main);
    return () => observer.disconnect();
  }, [planDetailsOpen]);
  const [defaultSaved, setDefaultSaved] = useState(false);
  const saveDefaultView = () => {
    onDefaultPlanDetailsChange?.(planDetailsOpen);
    setDefaultSaved(true);
    // Basılan düğme yerini onaya bırakır; odak seçili görünümde kalır.
    viewRef.current?.querySelector('[aria-pressed="true"]')?.focus();
  };
  const cancelExternalRequest = (sicil) => {
    const removesLastInSade = !planDetailsOpen && assignmentRequests.requested.length === 1;
    assignmentRequests.cancelRequest(sicil);
    if (removesLastInSade) {
      const restore = () => {
        const target = peopleSectionRef.current?.querySelector('button:not([disabled]), input:not([disabled])')
          ?? viewRef.current?.querySelector('[aria-pressed="true"]');
        target?.focus();
      };
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(restore);
      else restore();
    }
  };
  const calendarWarnings = getTaskCalendarWarnings(task, { projects, calendars });

  return (
    <div className="composer-layer">
      <div className="composer-backdrop" onClick={() => {
        if (!isSaving && !staleWbsAction && !changed() && !hasUncommittedDate() && dateValid()) onClose();
      }} />
      <section ref={dialogRef} className={`task-composer${planDetailsOpen ? ' is-detailed' : ''}`} role="dialog" aria-modal="true" aria-labelledby="yeni-gorev-baslik" inert={staleWbsAction ? '' : undefined}>
        <header className="composer-head">
          <h2 id="yeni-gorev-baslik">Yeni görev</h2>
          <div className="composer-view" ref={viewRef}>
            {onDefaultPlanDetailsChange && planDetailsOpen !== defaultPlanDetailsOpen && (
              <button type="button" className="btn ghost sm" disabled={isSaving} title="Yeni görevler hep bu görünümle açılsın" onClick={saveDefaultView}><Icons.Pin size={13} aria-hidden="true" /> Varsayılan yap</button>
            )}
            <span className="composer-view-saved" role="status">
              {defaultSaved && planDetailsOpen === defaultPlanDetailsOpen && <><Icons.Check size={13} aria-hidden="true" />Varsayılan görünüm</>}
            </span>
            <Segmented label="Görev penceresi görünümü" options={TASK_FORM_VIEWS} value={planDetailsOpen} disabled={isSaving} onChange={changeView} />
          </div>
          <button type="button" className="icon-btn" onClick={dismiss} disabled={isSaving} aria-label="Kapat"><Icons.Close size={16} /></button>
        </header>

        <fieldset className="composer-form" disabled={isSaving}>
          <div className="composer-body" ref={bodyRef}>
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

            <div className="composer-main" ref={mainRef}>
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
                  allowEmpty={!selfOnly}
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
                <div ref={peopleSectionRef} style={{ display: 'contents' }}>
                  <ComposerPeople
                    assignees={selectedAssignees}
                    people={candidatePeople}
                    options={personOptions}
                    editable={canManageAssignees}
                    lastLocked={lastAssigneeLocked}
                    onAdd={addAssignee}
                    onRemove={removeAssignee}
                  />
                </div>
                {selfOnly && <p className="composer-note">Bu projede yalnızca kendinize görev açabilirsiniz.</p>}
                {/* Bekleyen talep Sade görünümde de okunur: kaydedilince gönderilir. */}
                {(planDetailsOpen || assignmentRequests.requested.length > 0) && (
                  <ExternalAssigneePicker
                    disabled={isSaving}
                    assignedSicils={(task.assigneeIds || []).map(String)}
                    canAssignDirectly={assignmentRequests.canAssignDirectly}
                    onAssignDirectly={addDirectoryAssignee}
                    requestedAssignees={assignmentRequests.requested}
                    onRequestAssignee={assignmentRequests.requestAssignee}
                    onCancelRequest={cancelExternalRequest}
                    requestNote={assignmentRequests.note}
                    onRequestNoteChange={assignmentRequests.setNote}
                  />
                )}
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

              {planDetailsOpen && (
                <>
                  <ComposerField label="Durum"><StatusControl task={task} onChange={save} /></ComposerField>
                  {canManageStructure && (
                    <ComposerField label="Kilometre taşı">
                      <Switch label="Kilometre taşı" checked={isMilestone(task)} onChange={(next) => save(milestoneTogglePatch(task, next))} />
                      <span className="composer-aside">Sıfır süreli dönüm noktası, tek gün.</span>
                    </ComposerField>
                  )}
                  <TaskCreatorByline task={task} people={people} fallback={creator} />
                </>
              )}
            </div>

            <ComposerPlan
              task={task}
              tasks={tasks}
              wbsButtonRef={wbsButtonRef}
              successorCount={successorCount}
              generateSeries={generateSeries}
              wbs={allWbs}
              wbsOptions={wbsOptions}
              wbsAtRoot={wbsAdvisoryRoot != null}
              canChooseWbs={canChooseWbs}
              canManageStructure={canManageStructure}
              canManageRecurrence={canManageRecurrence}
              projects={projects}
              calendars={calendars}
              calendar={calendar}
              warnings={calendarWarnings}
              open={planDetailsOpen}
              isSaving={isSaving}
              onToggle={() => changeView(!planDetailsOpen)}
              onChange={save}
              onUpdateRelatedTask={onUpdateRelatedTask}
              onPrepareSeries={onPrepareSeries}
            />
          </div>
        </fieldset>

        {saveError && <div className="drawer-save-error" role="alert">{saveError}</div>}

        <footer className="composer-foot">
          <AssigneeMailToggle checked={notifyAssignees} disabled={isSaving} onChange={setNotifyAssignees} />
          <div className="composer-actions">
            <button type="button" className="btn" onClick={() => submit(onCreateNext)} disabled={isSaving}><Icons.ArrowRight size={14} aria-hidden="true" /> Oluştur ve yenisine geç</button>
            <button type="button" className="btn primary" onClick={() => submit(onSave)} disabled={isSaving} aria-busy={isSaving}>
              {isSaving ? <Spinner size={13} /> : <Icons.Plus size={14} />} {isSaving ? 'Kaydediliyor…' : 'Oluştur'}
            </button>
          </div>
        </footer>
      </section>
      {staleWbsAction && (
        <TaskActionDialog
          title="İş Dağılım Ağacı (WBS) Seçimi"
          icon={Icons.Layers}
          onClose={() => setStaleWbsAction(null)}
          error={changedTarget ? 'İş paketi hedefi değişti. Güncel seçimi inceleyip tekrar deneyin.' : null}
          secondary={{
            label: 'Bu Şekilde Kaydet',
            disabled: changedTarget,
            onClick: () => {
              if (changedTarget || isSaving || !title.trim()) return;
              setStaleWbsAction(null);
              runSubmit(staleWbsAction.action, staleWbsAction.root);
            }
          }}
          primary={{
            label: 'WBS Seç',
            onClick: () => {
              setStaleWbsAction(null);
              chooseWbs.current = true;
              if (!planDetailsOpen) onPlanDetailsChange?.(true);
            }
          }}
        >
          <p>Daha önce seçtiğiniz iş paketi artık erişilebilir değil. Bu görev proje kök seviyesinde kaydedilecek.</p>
          <p>Görevi başka bir iş paketi altında takip etmek için yeni bir WBS kırılımı seçebilirsiniz.</p>
        </TaskActionDialog>
      )}
    </div>
  );
}
