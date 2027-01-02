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
import { isCorporateProject } from '../../domain/projectTypes.js';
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
import { ComposerBody } from './ComposerBody.jsx';
import { ComposerPeople } from './ComposerPeople.jsx';
import { ComposerPlanSummary, composerPlanFields } from './ComposerPlan.jsx';
import { ComposerTitle } from './ComposerTitle.jsx';
import { TaskCreatorByline } from './TaskCreatorByline.jsx';
import { TaskNoteInput } from './TaskNoteInput.jsx';
import { TaskTagSelect } from './TaskTagSelect.jsx';
import { CalendarWarnings, ComposerField } from './taskFields.jsx';
import { resolveComposerLayout } from './composerLayout.js';
import { planGroupSummaries } from './planDetailsSummary.js';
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
 *
 * Alanlar burada bir kez kurulur; yerlerini düzen tercihi belirler
 * (bkz. composerLayout.js).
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
  layout: layoutPreference
}) {
  const layout = resolveComposerLayout(layoutPreference);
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
  const [wbsAction, setWbsAction] = useState(null);
  const changedTarget = wbsAction && (wbsAction.project !== task.projectId
    || wbsAction.selected !== task.wbsId || wbsAction.root !== wbsAdvisoryRoot);
  const staleWbs = Boolean(wbsAction?.selected) && wbsAction.selected !== wbsAction.root;
  const wbsButtonRef = useRef(null);
  const chooseWbs = useRef(false);
  // Açılır bölümlü düzende açık duran bölüm.
  const [openGroup, setOpenGroup] = useState('dates');
  useEffect(() => {
    if (!wbsAction && chooseWbs.current && planDetailsOpen) {
      chooseWbs.current = false;
      (wbsButtonRef.current?.disabled ? titleRef.current : wbsButtonRef.current)?.focus();
    }
  }, [planDetailsOpen, wbsAction, openGroup]);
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
    // Projede iş paketleri varken görev, kullanıcı onaylamadan kök düzeyde açılmaz.
    if (wbsAdvisoryRoot != null) {
      setWbsAction({ action, project: task.projectId, selected: task.wbsId, root: wbsAdvisoryRoot });
      return;
    }
    runSubmit(action, task.wbsId);
  };

  const priority = normalizePriorityId(task.priority);
  // İlişki, tekrar üretimi ve atama talebi taslağın alanlarında görünmez.
  const changed = () => notifyAssignees || hasUnsavedChanges || title.trim() || task.description?.trim()
    || Object.keys(taskEditorPatch({ description: '', ...initialTask.current }, task)).length > 0;
  const dismiss = () => {
    if (wbsAction) return;
    const asks = changed() || dialogRef.current?.querySelector('.date-input-shell input:invalid') || hasUncommittedDate();
    if (!asks || window.confirm('Görev taslağından vazgeçilsin mi?')) onClose();
  };
  useModalFocusTrap({ containerRef: dialogRef, initialFocusRef: titleRef, restoreFocusRef, priority: 310, blocksCommandPalette: true, onClose: dismiss, blocked: isSaving || Boolean(wbsAction) });

  // Yarım yazılmış bir tarih, alanı kapatınca sessizce kaybolmasın.
  const changeView = (open) => {
    if (isSaving || open === planDetailsOpen || !dateValid()) return false;
    onPlanDetailsChange?.(open);
    return true;
  };
  const changeGroup = (id) => { if (dateValid()) setOpenGroup(id); };
  const viewRef = useRef(null);
  const peopleSectionRef = useRef(null);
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

  const fields = {
    project: (
      <ComposerField mark="gorev.proje" label="Proje">
        <SearchableSelect
          value={task.projectId || ''}
          options={projectOptions}
          onChange={changeProject}
          ariaLabel="Proje"
          placeholder="Proje seçin"
          searchPlaceholder="Proje kodu, adı veya türüyle ara"
          maxVisible={60}
          wrap
        />
      </ComposerField>
    ),
    due: (
      <>
        <ComposerField mark="gorev.termin" label="Termin">
          <DateInput key={dateRevision}
            value={task.targetFinish || ''}
            onChange={(value) => save({ targetFinish: value || null })}
            ariaLabel="Termin"
            allowEmpty={!selfOnly}
          />
          <div className="composer-due" data-tour="gorev.terminkisa" role="group" aria-label="Termin kısayolları">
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
      </>
    ),
    people: (
      <ComposerField mark="gorev.kisi" label="Sorumlular">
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
    ),
    priority: (
      <ComposerField mark="gorev.oncelik" label="Öncelik">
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
    ),
    status: <ComposerField mark="gorev.durum" label="Durum"><StatusControl task={task} onChange={save} /></ComposerField>,
    tag: (
      <ComposerField mark="gorev.etiket" label="Etiket">
        <TaskTagSelect value={task.keyword} project={selectedProject} tags={projectTags} onChange={(keyword) => save({ keyword })} />
      </ComposerField>
    ),
    note: (
      <TaskNoteInput
        id="yeni-gorev-not"
        title={<label className="composer-label" htmlFor="yeni-gorev-not">Not</label>}
        rows={3}
        value={task.description}
        onChange={(description) => save({ description })}
        placeholder="İsteğe bağlı"
      />
    ),
    milestone: canManageStructure && (
      <ComposerField mark="gorev.tas" label="Kilometre taşı">
        <Switch label="Kilometre taşı" checked={isMilestone(task)} onChange={(next) => save(milestoneTogglePatch(task, next))} />
        <span className="composer-aside">Sıfır süreli dönüm noktası, tek gün.</span>
      </ComposerField>
    ),
    planSummary: (
      <ComposerPlanSummary
        task={task}
        wbs={allWbs}
        successorCount={successorCount}
        generateSeries={generateSeries}
        onOpen={() => {
          // Basılan satır yerini plan alanlarına bırakır; odak görünüm seçimine geçer.
          if (changeView(true)) viewRef.current?.querySelector('[aria-pressed="false"]')?.focus();
        }}
      />
    ),
    ...(planDetailsOpen && composerPlanFields({
      task, tasks, wbs: allWbs, wbsButtonRef, generateSeries, wbsOptions, wbsAtRoot: wbsAdvisoryRoot != null,
      canChooseWbs, canManageStructure, canManageRecurrence, projects, calendars, calendar, warnings: calendarWarnings,
      isSaving, onChange: save, onUpdateRelatedTask, onPrepareSeries
    }))
  };

  return (
    <div className={`composer-layer${planDetailsOpen ? ` is-detailed is-${layout}` : ''}`}>
      <div className="composer-backdrop" onClick={() => {
        if (!isSaving && !wbsAction && !changed() && !hasUncommittedDate() && dateValid()) onClose();
      }} />
      <section ref={dialogRef} data-tour="gorev" className="task-composer" role="dialog" aria-modal="true" aria-labelledby="yeni-gorev-baslik" inert={wbsAction ? '' : undefined}>
        <header className="composer-head">
          <h2 id="yeni-gorev-baslik">Yeni görev</h2>
          <div className="composer-view" data-tour="gorev.gorunum" ref={viewRef}>
            {onDefaultPlanDetailsChange && planDetailsOpen !== defaultPlanDetailsOpen && (
              <button type="button" className="btn ghost sm" disabled={isSaving} title="Yeni görevler hep bu görünümle açılsın" onClick={saveDefaultView}><Icons.Pin size={13} aria-hidden="true" /> Varsayılan yap</button>
            )}
            <span className="composer-view-saved" role="status">
              {defaultSaved && planDetailsOpen === defaultPlanDetailsOpen && <><Icons.Check size={13} aria-hidden="true" />Varsayılan görünüm</>}
            </span>
            <Segmented label="Görev penceresi görünümü" mark="gorev.bicim" options={TASK_FORM_VIEWS} value={planDetailsOpen} disabled={isSaving} onChange={changeView} />
          </div>
          <button type="button" className="icon-btn" data-tour="pencere.kapat" onClick={dismiss} disabled={isSaving} aria-label="Kapat"><Icons.Close size={16} /></button>
        </header>

        <fieldset className="composer-form" disabled={isSaving}>
          <ComposerBody
            detailed={planDetailsOpen}
            layout={layout}
            fields={fields}
            summaries={layout === 'akilli' ? planGroupSummaries(task, allWbs, { successorCount, generateSeries }) : null}
            openGroup={openGroup}
            onOpenGroup={changeGroup}
            title={(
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
            )}
          />
        </fieldset>

        {saveError && <div className="drawer-save-error" role="alert">{saveError}</div>}

        <footer className="composer-foot">
          <AssigneeMailToggle checked={notifyAssignees} disabled={isSaving} onChange={setNotifyAssignees} />
          {planDetailsOpen && <TaskCreatorByline task={task} people={people} fallback={creator} />}
          <div className="composer-actions" data-tour="gorev.kaydet">
            <button type="button" className="btn" onClick={() => submit(onCreateNext)} disabled={isSaving}><Icons.ArrowRight size={14} aria-hidden="true" /> Oluştur ve yenisine geç</button>
            <button type="button" className="btn primary" onClick={() => submit(onSave)} disabled={isSaving} aria-busy={isSaving}>
              {isSaving ? <Spinner size={13} /> : <Icons.Plus size={14} />} {isSaving ? 'Kaydediliyor…' : 'Oluştur'}
            </button>
          </div>
        </footer>
      </section>
      {wbsAction && (
        <TaskActionDialog
          title="İş Dağılım Ağacı (WBS) Seçimi"
          icon={Icons.Layers}
          onClose={() => setWbsAction(null)}
          error={changedTarget ? 'İş paketi hedefi değişti. Güncel seçimi inceleyip tekrar deneyin.' : null}
          secondary={{
            label: 'Bu Şekilde Kaydet',
            disabled: changedTarget,
            onClick: () => {
              if (changedTarget || isSaving || !title.trim()) return;
              setWbsAction(null);
              runSubmit(wbsAction.action, wbsAction.root);
            }
          }}
          primary={{
            label: 'İDA Seç',
            onClick: () => {
              setWbsAction(null);
              chooseWbs.current = true;
              setOpenGroup('wbs');
              if (!planDetailsOpen) onPlanDetailsChange?.(true);
            }
          }}
        >
          <p>{staleWbs
            ? 'Daha önce seçtiğiniz iş paketi artık erişilebilir değil. Bu görev proje kök seviyesinde kaydedilecek.'
            : 'Bu projede iş paketleri var, ancak görev proje kök seviyesinde kaydedilecek. Listeden uygun iş paketini seçin.'}</p>
          <p>Uygun iş paketi yoksa görevi bu şekilde kaydedip Proje Sorumlusundan yeni bir iş paketi isteyebilirsiniz.
            {isCorporateProject(selectedProject) && ' Kurumsal projede iş paketini Proje Sorumlusu SAP’de ekler; MERGEN Rota’ya sonraki eşitlemede yansır.'}</p>
        </TaskActionDialog>
      )}
    </div>
  );
}
