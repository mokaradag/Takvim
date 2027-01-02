'use client';
import { keyboardOwnedElsewhere } from '../../hooks/useModalFocusTrap.js';
import { TaskActionDialog } from '../tasks/TaskActionDialog.jsx';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Icons } from '../../components/icons';
import { Spinner } from '../../components/Loader';
import { SearchableSelect } from '../../components/SearchableSelect';
import { PRIORITIES, resolvePriority } from '../../domain/constants/index.js';
import { useTodayKey } from '../../hooks/useTodayKey.js';
import { diffDays, parseDate } from '../../scheduling/dates';
import { getTaskCalendarWarnings } from '../../scheduling/calendarWarnings';
import { resolveTaskCalendar } from '../../scheduling/calendars';
import { projectColorVar } from '../../lib/colors';
import { Avatar, PriorityIcon } from '../../components/ui';
import { TaskKeyword } from '../../components/TaskKeyword';
import { useAllProjects, useCalendars } from '../../state/hooks';
import { OutlookCalendarAction } from '../outlook/OutlookCalendarAction';
import { TaskReminderButton } from '../reminders/TaskReminderButton';
import { ScheduleChangeDialog } from '../schedule-change/ScheduleChangeDialog.jsx';
import { scheduleDifferenceSummary, requestDates } from '../schedule-change/scheduleChangePresentation.js';
import { ExternalAssigneePicker } from '../assignment-coordination/ExternalAssigneePicker.jsx';
import { NO_ASSIGNMENT_REQUEST } from '../assignment-coordination/useAssignmentRequestDraft.js';
import { AssigneeMailToggle } from '../assignment-coordination/AssigneeMailToggle.jsx';
import { TaskCreatorByline } from './TaskCreatorByline.jsx';
import { TaskNoteInput } from './TaskNoteInput.jsx';
import { TaskTagSelect } from './TaskTagSelect.jsx';
import { TaskStepper, TaskWindow, TaskWindowColumns } from './TaskWindow.jsx';
import { planDetailsSummary } from './planDetailsSummary.js';
import { CalendarWarnings, DateField, Field, PlanDetailsToggle, ToggleField } from './taskFields.jsx';
import { DatesSection, RecurrenceSection, RelationsSection, StatusControl, WorkSection, isMilestone, milestoneTogglePatch } from './taskPlanSections.jsx';
import { useTaskEditorFields } from './useTaskEditorFields.jsx';

/**
 * Kayıtlı görevin penceresi: başlık, özellikler ve plan. Yan sayfa, ortada
 * pencere ve bölünmüş biçim aynı alanları, aynı yetkiyi ve aynı taslağı
 * kullanır; yalnızca yerleşim değişir (bkz. TaskWindow.jsx). Yeni görev
 * TaskComposer ile açılır.
 */
export function TaskDrawer({
  task,
  savedTask = task,
  tasks,
  onClose,
  onUpdate,
  onDelete,
  canManageStructure = true,
  canManageRecurrence = true,
  canChooseWbs = true,
  canManageAssignees = true,
  canControlSchedule = true,
  canEditTargetFinish = true,
  canProposeSchedule = false,
  scheduleRequests = [],
  onProposeSchedule = null,
  canDelete = true,
  isSaving = false,
  hasUnsavedChanges = false,
  saveError = null,
  onUpdateRelatedTask = null,
  onSave = null,
  generateSeries = false,
  onPrepareSeries = null,
  restoreFocusRef,
  planDetailsOpen = true,
  onPlanDetailsChange = null,
  layout = 'yan',
  sequence = null,
  stepFocusRef = null,
  onStep = null,
  onOpenTask = null,
  onRevert = null,
  requestDraft = NO_ASSIGNMENT_REQUEST,
  onRequestDraftChange = () => {}
}) {
  const projects = useAllProjects();
  const calendars = useCalendars();
  const [scheduleDialogOpen, setScheduleDialogOpen] = useState(false);
  const [wbsAdvisory, setWbsAdvisory] = useState(null);
  const [tab, setTab] = useState('genel');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (tab === 'iliskiler' && !canManageStructure) setTab('genel');
  }, [tab, canManageStructure]);
  const assigneeLabel = (record) => record.id != null && canManageAssignees
    && selectedAssignees.some((other) => other !== record && other.name === record.name)
    ? record.name + ' · ' + record.id : record.name;
  const local = task;
  const save = (patch) => {
    if (isSaving || wbsAdvisory) return;
    return onUpdate(task.id, patch);
  };
  const drawerRef = useRef(null);
  const wbsButtonRef = useRef(null);
  const saveButtonRef = useRef(null);
  const advisoryReturnFocus = useRef(null);
  useEffect(() => {
    if (wbsAdvisory || !advisoryReturnFocus.current) return;
    const target = advisoryReturnFocus.current;
    advisoryReturnFocus.current = null;
    if (!keyboardOwnedElsewhere(drawerRef.current)) target.current?.focus();
  }, [wbsAdvisory]);
  const titleDraft = local.task || '';
  const titleValid = Boolean(titleDraft.trim());

  const {
    people, allWbs, selectedProject, projectTags, projectOptions, wbsOptions, wbsAdvisoryRoot,
    selectedAssignees, hiddenAssigneeCount, personOptions, lastAssigneeLocked, assignmentRequests,
    changeProject, addAssignee, addDirectoryAssignee, removeAssignee
  } = useTaskEditorFields({
    task, savedTask, tasks, canManageAssignees, canChooseWbs, requestDraft, onRequestDraftChange,
    onUpdate: (_taskId, patch) => save(patch)
  });
  const calendarWarnings = useMemo(
    () => getTaskCalendarWarnings(local, { projects, calendars }),
    [local, projects, calendars]
  );
  const pendingScheduleRequest = useMemo(
    () => scheduleRequests.find((request) => request.status === 'PENDING' && request.isRequester) || null,
    [scheduleRequests]
  );
  // Talep penceresi yalnızca kullanıcının KENDİ yazamadığı tarihleri sorar:
  // sorumlu plan ve gerçekleşen tarihleri panelden düzenler, hedef bitişi öneri
  // ile ister.
  const proposableScheduleFields = useMemo(
    () => (canControlSchedule && !canEditTargetFinish ? ['targetFinish'] : null),
    [canControlSchedule, canEditTargetFinish]
  );
  // Görev kendi takvimini geçersiz kılabilir; tekrar önizlemesi de üretimle aynı
  // takvimi kullanmalıdır (bkz. resolveTaskCalendar önceliği).
  const taskCalendar = useMemo(
    () => resolveTaskCalendar(local, projects, calendars),
    [local, projects, calendars]
  );

  // İsteğe bağlı e-posta bildirimi bu kayıt işlemine aittir; kalıcı bir tercih oluşturmaz.
  const [notifyAssignees, setNotifyAssignees] = useState(false);

  const dismiss = () => {
    if (wbsAdvisory || isSaving) return;
    if (hasUnsavedChanges && !window.confirm('Kaydedilmemiş değişikliklerden vazgeçilsin mi?')) return;
    onClose();
  };
  const primaryAction = (wbsId = local.wbsId) => onSave?.({ ...local, wbsId, task: titleDraft.trim() }, {
    generateSeries,
    notifyAssignees,
    assignmentRequest: assignmentRequests.assignmentRequest
  });

  const advisoryScope = wbsAdvisoryRoot == null ? null : JSON.stringify([local.projectId, wbsAdvisoryRoot]);
  const datesValid = () => {
    const invalid = drawerRef.current?.querySelector('.date-input-shell input:invalid');
    invalid?.focus();
    invalid?.reportValidity();
    return !invalid;
  };
  const requestSave = () => {
    if (isSaving || !titleValid || !datesValid()) return;
    // Plan ayrıntıları kapalıyken iş paketi alanı görünmez ve sorulmaz: görevin iş
    // paketi olduğu gibi kalır.
    if (planVisible && advisoryScope) setWbsAdvisory(advisoryScope);
    else primaryAction();
  };
  const closeAdvisory = () => {
    advisoryReturnFocus.current = saveButtonRef;
    setWbsAdvisory(null);
  };
  const chooseWbs = () => {
    advisoryReturnFocus.current = wbsButtonRef;
    setTab('genel');
    setWbsAdvisory(null);
  };
  const saveAtRoot = () => {
    if (advisoryScope && wbsAdvisory !== advisoryScope) {
      setWbsAdvisory(advisoryScope);
      return;
    }
    setWbsAdvisory(null);
    if (titleValid && !isSaving) primaryAction(wbsAdvisoryRoot ?? local.wbsId);
  };

  const today_ = parseDate(useTodayKey(taskCalendar.timezone));
  const activePriority = resolvePriority(local.priority);
  const overdue = local.status !== 'done' && local.targetFinish && diffDays(local.targetFinish, today_) < 0;
  const milestone = isMilestone(local);
  // Ortadaki pencerede plan alanları kendi sekmesindedir; aç/kapa satırı gerekmez.
  const tabbed = layout === 'orta';
  const planVisible = planDetailsOpen || tabbed;
  const wbsNode = local.wbsId ? allWbs.find((node) => node.id === local.wbsId && node.parentId != null) : null;
  const savedDataOnly = (action) => (isSaving ? 'Kayıt işlemi sürüyor.' : hasUnsavedChanges ? `${action} değişiklikleri Kaydet ile kaydedin.` : null);

  const properties = (
    <>
      <Field mark="gorev.durum" label="Durum">
        <StatusControl task={local} onChange={save} />
      </Field>

      <Field mark="gorev.oncelik" label="Öncelik">
        <div className="seg is-wide" role="group" aria-label="Görev önceliği">
          {Object.values(PRIORITIES).map((priority) => {
            const isActive = activePriority.id === priority.id;
            return (
              <button
                key={priority.id}
                type="button"
                className={isActive ? 'active' : ''}
                aria-pressed={isActive}
                // Zaten seçili önceliğe yeniden tıklamak YAZMA üretmez.
                // Görev güncellemeleri kalıcılaştırılır ve satır sürüm
                // anahtarını ilerletir: anlamsız bir tıklama, aynı görevi
                // düzenleyen başka bir kullanıcıya sürüm çakışması olarak
                // döner (aynı sütuna Kanban bırakması da bu nedenle elenir).
                disabled={isActive}
                onClick={() => { if (!isActive) save({ priority: priority.id }); }}
              >
                <PriorityIcon id={priority.id} size={12} /> {priority.label}
              </button>
            );
          })}
        </div>
      </Field>

      <Field mark="gorev.kisi" label="Sorumlular">
        {selectedAssignees.length > 0 && (
          <ul className="task-people">
            {selectedAssignees.map((record) => (
              <li key={record.key}>
                <Avatar name={record.name} person={record.person} size="sm" />
                <span>{assigneeLabel(record)}</span>
                {canManageAssignees && record.id != null && <button type="button" className="icon-btn" disabled={lastAssigneeLocked} aria-label={`${assigneeLabel(record)} kaldır`} title={lastAssigneeLocked ? 'Görevde en az bir sorumlu kalmalıdır.' : 'Sorumluyu kaldır'} onClick={() => removeAssignee(record)}><Icons.Close size={11} /></button>}
              </li>
            ))}
          </ul>
        )}
        <SearchableSelect
          value=""
          options={personOptions}
          ariaLabel="Sorumlu ekle"
          onChange={addAssignee}
          placeholder="+ Sorumlu ekle"
          searchPlaceholder="Ad, sicil, unvan veya birimle ara"
          emptyText="Eklenebilecek başka personel bulunamadı."
          maxVisible={60}
          compact
          disabled={!canManageAssignees}
        />
        {!canManageAssignees && (
          <p className="task-note">
            Sorumlu listesi görüntülenebilir; değiştirmek için tam proje yetkisi gerekir.
            {hiddenAssigneeCount > 0
              ? ` ${hiddenAssigneeCount} sorumlunun adı personel kaydında bulunamadığı için gösterilemiyor.`
              : ''}
          </p>
        )}
        {/* Anahtar KAPALIYKEN bugünkü izin verilen personel davranışı
            aynen sürer; açıkken dizin sunucuda aranır. */}
        <ExternalAssigneePicker
          disabled={isSaving}
          assignedSicils={(local.assigneeIds || []).map(String)}
          canAssignDirectly={assignmentRequests.canAssignDirectly}
          onAssignDirectly={addDirectoryAssignee}
          requestedAssignees={assignmentRequests.requested}
          onRequestAssignee={assignmentRequests.requestAssignee}
          onCancelRequest={assignmentRequests.cancelRequest}
          requestNote={assignmentRequests.note}
          onRequestNoteChange={assignmentRequests.setNote}
        />
      </Field>

      {/* HEDEF bitiş ayrı yetkiyle korunur: sorumlu kendi plan
          tarihlerini yönetir ama taahhüt edilen hedefi yalnızca görev
          oluşturucusu ya da tam proje yetkisi değiştirebilir. */}
      <DateField label="Termin (hedef bitiş)" value={local.targetFinish} onChange={(v) => save({ targetFinish: v })} accent={overdue ? 'var(--status-overdue-ink)' : null} nullable disabled={!canEditTargetFinish} />
      {pendingScheduleRequest && (
        <div className="schedule-pending-indicator">
          <Icons.Clock size={13} />
          <span>
            <strong>Tarih değişikliği bekliyor</strong>
            <small>{pendingScheduleRequest.requesterName} · {new Date(pendingScheduleRequest.createdAt).toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul' })}</small>
          </span>
          <span className="schedule-pending-summary">
            {scheduleDifferenceSummary(
              requestDates(pendingScheduleRequest, 'original'),
              requestDates(pendingScheduleRequest, 'proposed')
            )[0] || 'Plan değişikliği'}
          </span>
        </div>
      )}
      <CalendarWarnings warnings={calendarWarnings.filter((warning) => warning.field === 'targetFinish')} />
      {!canControlSchedule && (
        <p className="task-note">Bu plan görev oluşturucusu tarafından yönetilir. Yeni bir tarih önerebilirsiniz.</p>
      )}
      {canControlSchedule && !canEditTargetFinish && (
        <p className="task-note">
          Planlanan ve gerçekleşen tarihleri kendiniz güncelleyebilirsiniz. Hedef bitiş bir taahhüttür;
          değiştirmek için <strong>Yeni tarih öner</strong> ile talep gönderin.
        </p>
      )}

      <Field mark="gorev.etiket" label="Etiket">
        <TaskTagSelect
          value={local.keyword}
          project={selectedProject}
          tags={projectTags}
          onChange={(keyword) => save({ keyword })}
          compact
        />
      </Field>

      <Field mark="gorev.proje" label="Proje">
        <SearchableSelect
          value={local.projectId || ''}
          options={projectOptions}
          onChange={changeProject}
          ariaLabel="Proje"
          placeholder="Proje seçilmedi"
          searchPlaceholder="Proje kodu, adı veya türüyle ara"
          maxVisible={60}
          compact
          disabled={!canManageStructure}
        />
      </Field>

      {planVisible && canManageStructure && (
        <ToggleField
          label="Kilometre taşı"
          description="Sıfır süreli dönüm noktası. Zaman çizelgesinde çubuk yerine eşkenar dörtgen çizilir."
          checked={milestone}
          // Anahtar PLAN tarihi yazar; bu yüzden yapı yetkisine değil,
          // yazdığı alanların yetkisine de bakar. Bugün yapı yetkisi
          // zaten tam proje yetkisi demek ve onu ima ediyor; kilit,
          // takvim yetkisi ileride daraltılırsa denetimin sessizce
          // atlanmasını engeller.
          disabled={!canControlSchedule}
          onChange={(next) => save(milestoneTogglePatch(local, next))}
        />
      )}
      <TaskCreatorByline task={task} people={people} />
    </>
  );

  const notes = (
    <section className="task-section">
      <TaskNoteInput
        title={<h3>Notlar</h3>}
        rows={4}
        aria-label="Notlar"
        value={local.description}
        onChange={(description) => save({ description })}
        placeholder="Notlar, gereksinimler, bağlantılar..."
      />
    </section>
  );

  const shared = { task: local, savedTask, isSaving, onChange: save };
  const dates = planVisible && (
    <DatesSection {...shared} projects={projects} calendars={calendars} calendar={taskCalendar} warnings={calendarWarnings} canControlSchedule={canControlSchedule} />
  );
  const progress = planVisible && (
    <WorkSection {...shared} wbsOptions={wbsOptions} canChooseWbs={canChooseWbs} wbsButtonRef={wbsButtonRef} />
  );
  const recurrence = planVisible && canManageRecurrence && (
    <RecurrenceSection {...shared} tasks={tasks} calendar={taskCalendar} onPrepareSeries={onPrepareSeries} />
  );
  const relations = planVisible && canManageStructure && (
    <RelationsSection {...shared} tasks={tasks} wbs={allWbs} onUpdateRelatedTask={onUpdateRelatedTask} onOpenTask={isSaving ? null : onOpenTask} />
  );

  const main = tabbed ? (
    <>
      {tab === 'genel' && <>{notes}{progress}</>}
      {tab === 'tarihler' && <>{dates}{recurrence}</>}
      {tab === 'iliskiler' && relations}
    </>
  ) : (
    <>
      {notes}
      <PlanDetailsToggle
        open={planDetailsOpen}
        controls="gorev-plan-ayrintilari"
        summary={planDetailsSummary(local, allWbs)}
        onToggle={() => datesValid() && onPlanDetailsChange?.(!planDetailsOpen)}
      />
      {planDetailsOpen && <div className="plan-details" id="gorev-plan-ayrintilari">{dates}{progress}{recurrence}{relations}</div>}
    </>
  );

  return (
    <>
      <TaskWindow
        layout={layout}
        label="Görev ayrıntısı"
        windowRef={drawerRef}
        restoreFocusRef={restoreFocusRef}
        stepFocusRef={stepFocusRef}
        onClose={dismiss}
        onDismiss={dismiss}
        blocked={isSaving}
        trapped={!scheduleDialogOpen}
        inert={Boolean(wbsAdvisory)}
      >
        <header className="task-window-head">
          <div className="task-window-path">
            <i style={{ background: projectColorVar(local.proje) }} />
            <b>{selectedProject?.name || local.proje || 'Proje seçilmedi'}</b>
            <small>{[selectedProject?.code, wbsNode && `${wbsNode.code} ${wbsNode.name}`].filter(Boolean).join(' · ')}</small>
            {local.keyword && <TaskKeyword task={local} />}
            <span className="task-window-tools" data-tour="gorev.gezin">
              <TaskStepper taskId={task.id} sequence={sequence} onStep={onStep} disabled={isSaving} />
              <button type="button" className="icon-btn" data-tour="pencere.kapat" onClick={dismiss} disabled={isSaving} aria-label="Kapat" title="Kapat (Esc)"><Icons.Close size={16} /></button>
            </span>
          </div>
          {/* Başlık boşken KAYDEDİLMEZ. Boş başlık sunucuda
              TASK_TITLE_REQUIRED ile reddediliyor; aynı yamada birleştirilen
              ilerleme/tarih düzenlemeleri de o istekle birlikte kaybediliyordu. */}
          <textarea
            className="task-window-title"
            value={titleDraft}
            onChange={(e) => save({ task: e.target.value })}
            aria-label="Görev başlığı"
            disabled={isSaving}
            aria-invalid={!titleValid}
            rows={2}
          />
          {!titleValid && (
            <span className="drawer-title-warning">
              <Icons.Alert size={12} /> Kaydetmek için görev başlığı girin.
            </span>
          )}
          {tabbed && (
            <nav className="task-window-tabs" data-tour="gorev.sekmeler" aria-label="Görev bölümleri">
              {[['genel', 'Genel', Icons.Notes], ['tarihler', 'Tarihler', Icons.Calendar], canManageStructure && ['iliskiler', 'İlişkiler', Icons.Link]].filter(Boolean).map(([id, label, Icon]) => (
                <button key={id} type="button" aria-current={tab === id ? 'true' : undefined} onClick={() => datesValid() && setTab(id)}><Icon size={14} aria-hidden="true" />{label}</button>
              ))}
            </nav>
          )}
        </header>

        <fieldset key={revision} className="task-window-body" disabled={isSaving}>
          <TaskWindowColumns layout={layout}>
            <div className="task-window-main">{main}</div>
            <aside className="task-window-side" data-tour="gorev.ozellikler" aria-label="Görev özellikleri">{properties}</aside>
          </TaskWindowColumns>
        </fieldset>

        {saveError && <div className="drawer-save-error" role="alert">{saveError}</div>}
        <footer className="task-window-foot" data-tour="gorev.alt">
          {canDelete && (
            <button type="button" className="icon-btn is-danger" aria-label="Görevi sil" title="Görevi sil" disabled={isSaving} onClick={() => { if (confirm('Görev silinsin mi?')) onDelete(task.id); }}>
              <Icons.Trash size={16} />
            </button>
          )}
          {/* Hatırlatma eylemi silme eyleminin YANINDA durur; görevi değiştirmez. */}
          <TaskReminderButton task={task} size={30} disabledReason={savedDataOnly('Hatırlatma göndermeden önce')} />
          {/* Outlook eylemi görev DÜZENLEME yetkisi gerektirmez; kaydedilmemiş
              değişiklik varken kapalıdır ki davet eski veriyle gitmesin. */}
          <OutlookCalendarAction task={task} disabledReason={savedDataOnly("Outlook'a eklemeden önce")} />
          {canProposeSchedule && (
            <button type="button" className="btn sm schedule-propose-button" data-tour="gorev.oner" onClick={() => setScheduleDialogOpen(true)}>
              <Icons.Calendar size={13} /> {pendingScheduleRequest ? 'Öneriyi değiştir' : 'Yeni tarih öner'}
            </button>
          )}
          <span className="task-window-save" data-tour="gorev.kaydet">
            <AssigneeMailToggle checked={notifyAssignees} disabled={isSaving} onChange={setNotifyAssignees} />
            {hasUnsavedChanges && onRevert && (
              <button type="button" className="btn ghost" disabled={isSaving} onClick={() => { setNotifyAssignees(false); setRevision((value) => value + 1); onRevert(); }}>
                <Icons.Undo size={14} aria-hidden="true" /> Değişiklikleri geri al
              </button>
            )}
            <button type="button" ref={saveButtonRef} className="btn primary" onClick={requestSave} disabled={isSaving || !titleValid} aria-busy={isSaving}>
              {isSaving ? <Spinner size={13} /> : <Icons.Save size={14} />} {isSaving ? 'Kaydediliyor…' : 'Kaydet'}
            </button>
          </span>
        </footer>
      </TaskWindow>
      {wbsAdvisory && (
        <TaskActionDialog
          title="İş Dağılım Ağacı (WBS) Seçimi"
          icon={Icons.Layers}
          onClose={closeAdvisory}
          restoreFocusRef={saveButtonRef}
          secondary={{ label: 'Bu Şekilde Kaydet', onClick: saveAtRoot }}
          primary={{ label: 'İDA Seç', onClick: chooseWbs }}
        >
          <p>Seçtiğiniz projede alt WBS kırılımları var. Bu görev proje kök seviyesinde kaydedilecek.</p>
          <p>Görevi ilgili iş paketi altında takip etmek için bir WBS kırılımı seçebilirsiniz.</p>
        </TaskActionDialog>
      )}
      {scheduleDialogOpen && onProposeSchedule && (
        <ScheduleChangeDialog
          task={task}
          onCancel={() => setScheduleDialogOpen(false)}
          onSubmit={onProposeSchedule}
          fields={proposableScheduleFields}
        />
      )}
    </>
  );
}
