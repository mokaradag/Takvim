'use client';
import { keyboardOwnedElsewhere } from '../../hooks/useModalFocusTrap.js';
import { TaskActionDialog } from '../tasks/TaskActionDialog.jsx';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Icons } from '../../components/icons';
import { Spinner } from '../../components/Loader';
import { SearchableSelect } from '../../components/SearchableSelect';
import { REL_TYPES } from '../../scheduling/dependencies';
import { PRIORITIES, resolvePriority } from '../../domain/constants/index.js';
import { useTodayKey } from '../../hooks/useTodayKey.js';
import { diffDays, fmt, parseDate, today } from '../../scheduling/dates';
import { getTaskCalendarWarnings } from '../../scheduling/calendarWarnings';
import { resolveTaskCalendar } from '../../scheduling/calendars';
import { calculatePlannedDurationDays } from '../../scheduling/plans/index.js';
import { projectColorVar } from '../../lib/colors';
import { Avatar, PriorityIcon, StatusIcon } from '../../components/ui';
import { TaskKeyword } from '../../components/TaskKeyword';
import { InfoButton } from '../../components/ui-extras';
import { useAllProjects, useCalendars, useTaskPrimaryBaseline } from '../../state/hooks';
import { OutlookCalendarAction } from '../outlook/OutlookCalendarAction';
import { TaskReminderButton } from '../reminders/TaskReminderButton';
import { ScheduleChangeDialog } from '../schedule-change/ScheduleChangeDialog.jsx';
import { scheduleDifferenceSummary, requestDates } from '../schedule-change/scheduleChangePresentation.js';
import { ExternalAssigneePicker } from '../assignment-coordination/ExternalAssigneePicker.jsx';
import { AssigneeMailToggle } from '../assignment-coordination/AssigneeMailToggle.jsx';
import { RecurrenceEditor } from './RecurrenceEditor.jsx';
import { RelEditor } from './RelEditor.jsx';
import { TaskCreatorByline } from './TaskCreatorByline.jsx';
import { TaskDateStrip } from './TaskDateStrip.jsx';
import { TaskTagSelect } from './TaskTagSelect.jsx';
import { TaskStepper, TaskWindow, TaskWindowColumns } from './TaskWindow.jsx';
import { planDetailsSummary } from './planDetailsSummary.js';
import { milestonePatch } from './taskDateStrip.js';
import { CalendarWarnings, DateField, Field, Section, ToggleField } from './taskFields.jsx';
import { useTaskEditorFields } from './useTaskEditorFields.jsx';

/**
 * Görev penceresi: başlık, özellikler ve plan. Yan sayfa, ortada pencere ve
 * bölünmüş biçim aynı alanları, aynı yetkiyi ve aynı taslağı kullanır; yalnızca
 * yerleşim değişir (bkz. TaskWindow.jsx).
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
  isCreating = false,
  onSave = null,
  generateSeries = false,
  onPrepareSeries = null,
  creatorFallback = null,
  initialNotifyAssignees = false,
  restoreFocusRef,
  selfOnly = false,
  planDetailsOpen = true,
  onPlanDetailsChange = null,
  layout = 'yan',
  sequence = null,
  stepFocusRef = null,
  onStep = null,
  onOpenTask = null,
  onRevert = null,
  onRequestDraftChange = null
}) {
  const projects = useAllProjects();
  const calendars = useCalendars();
  const { baseline, snapshot: baselineSnapshot } = useTaskPrimaryBaseline(task.id);
  // Üretilmiş yinelemelerin DEĞİŞMEZ seri kimlikleri. Sayı tek başına yetmez:
  // panel kaç yinelemenin daha oluşacağını söyleyebilmek için hangi günlerin
  // zaten kalıcılaştığını bilmek zorundadır.
  const occurrenceDates = useMemo(() => new Set(tasks
    .filter((item) => item.recurrenceParentId === task.id)
    .map((item) => item.recurrenceOccurrenceDate || item.plannedStart)
    .filter(Boolean)), [tasks, task.id]);
  const occurrenceCount = useMemo(
    () => tasks.filter((item) => item.recurrenceParentId === task.id).length,
    [tasks, task.id]
  );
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
    task, savedTask, tasks, isCreating, canManageAssignees, canChooseWbs,
    onUpdate: (_taskId, patch) => save(patch)
  });
  // Bekleyen atama talebi de kaydedilmemiş değişikliktir: göreve geçiş ve sayfa
  // yenilemesi onu sormadan atmaz.
  const requestPending = assignmentRequests.requested.length > 0;
  useEffect(() => {
    onRequestDraftChange?.(requestPending);
    return () => onRequestDraftChange?.(false);
  }, [onRequestDraftChange, requestPending]);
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
  const [notifyAssignees, setNotifyAssignees] = useState(initialNotifyAssignees);

  const dismiss = () => {
    if (wbsAdvisory || isSaving) return;
    if ((isCreating || hasUnsavedChanges) && !window.confirm('Kaydedilmemiş değişikliklerden vazgeçilsin mi?')) return;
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
    // Plan ayrıntıları kapalıyken iş paketi alanı görünmez ve sorulmaz: yeni görev
    // projenin kök düzeyinde açılır, kayıtlı görevin iş paketi olduğu gibi kalır.
    if (!planVisible) primaryAction(isCreating ? wbsAdvisoryRoot ?? local.wbsId : local.wbsId);
    else if (advisoryScope) setWbsAdvisory(advisoryScope);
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
  const milestone = Boolean(local.milestone || local.isMilestone);
  // Ortadaki pencerede plan alanları kendi sekmesindedir; aç/kapa satırı gerekmez.
  const tabbed = layout === 'orta';
  const planVisible = planDetailsOpen || tabbed;
  const wbsNode = local.wbsId ? allWbs.find((node) => node.id === local.wbsId && node.parentId != null) : null;
  // Kayıtlı süre, tarihler değişene kadar geçerlidir; sonra kayıtla aynı kuralla hesaplanır.
  const planMoved = local.projectId !== savedTask.projectId || local.plannedStart !== savedTask.plannedStart || local.plannedFinish !== savedTask.plannedFinish || milestone !== Boolean(savedTask.milestone || savedTask.isMilestone);
  const duration = planMoved ? calculatePlannedDurationDays({ ...local, milestone }, { projects, calendars }) : local.plannedDurationDays;
  const overrun = local.status !== 'done' && local.plannedFinish && local.targetFinish ? diffDays(local.plannedFinish, local.targetFinish) : 0;
  const drift = baselineSnapshot?.plannedFinish && local.plannedFinish ? diffDays(local.plannedFinish, baselineSnapshot.plannedFinish) : null;
  const savedDataOnly = (action) => (isSaving ? 'Kayıt işlemi sürüyor.' : hasUnsavedChanges ? `${action} değişiklikleri Kaydet ile kaydedin.` : null);

  const properties = (
    <>
      <Field label="Durum">
        <div className="seg is-wide" role="group" aria-label="Görev durumu">
          {[
            ['todo', 'Yapılacak', 'todo'],
            ['in_progress', 'Devam ediyor', 'progress'],
            ['done', 'Tamamlandı', 'done']
          ].filter(([id]) => !milestone || id !== 'in_progress').map(([id, label, tone]) => {
            const isActive = (local.status || 'todo') === id;
            return (
              <button
                key={id}
                type="button"
                aria-pressed={isActive}
                className={isActive ? 'active' : ''}
                onClick={() => save({ status: id })}
                style={{ '--segment-ink': `var(--status-${tone}-ink)` }}
              >
                <StatusIcon id={id} size={13} /> {label}
              </button>
            );
          })}
        </div>
      </Field>

      <Field label="Öncelik">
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

      <Field label="Sorumlular">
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
      <DateField label="Termin (hedef bitiş)" value={local.targetFinish} onChange={(v) => save({ targetFinish: v })} accent={overdue ? 'var(--status-overdue-ink)' : null} nullable={!selfOnly} disabled={!canEditTargetFinish} />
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

      <Field label="Etiket">
        <TaskTagSelect
          value={local.keyword}
          project={selectedProject}
          tags={projectTags}
          onChange={(keyword) => save({ keyword })}
          compact
        />
      </Field>

      <Field label="Proje">
        <SearchableSelect
          value={local.projectId || ''}
          options={projectOptions}
          onChange={changeProject}
          ariaLabel="Proje"
          placeholder="Proje seçilmedi"
          searchPlaceholder="Proje kodu, adı veya türüyle ara"
          maxVisible={60}
          compact
          disabled={!isCreating && !canManageStructure}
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
          onChange={(next) => save(next
            // Yedek gün `milestonePatch` içindedir: buradaki `today()`
            // truthy bir `Date` üretip o yedeği atlıyor, tarihsiz bir
            // görevde sunucuya ISO metin yerine `Date` gidiyordu.
            ? milestonePatch(local.plannedStart || local.targetFinish)
            : { milestone: false, isMilestone: false })}
        />
      )}
      <TaskCreatorByline task={task} people={people} fallback={creatorFallback} />
    </>
  );

  const notes = (
    <Section title="Notlar">
      <textarea
        className="input" rows={4}
        aria-label="Notlar"
        value={local.description || ''}
        onChange={(e) => save({ description: e.target.value })}
        placeholder="Notlar, gereksinimler, bağlantılar..."
      />
    </Section>
  );

  const dates = planVisible && (
    <Section
      title="Tarihler"
      note={<>
        {milestone ? 'Kilometre taşı' : `Planlanan süre ${duration ?? '—'} çalışma günü`}
        {overrun > 0 && <b> · plan termini {overrun} gün aşıyor</b>}
      </>}
    >
      <TaskDateStrip task={local} calendar={taskCalendar} baseline={baselineSnapshot} onChange={canControlSchedule && !isSaving ? save : null} />
      <div className="task-date-grid">
        <DateField
          label={milestone ? 'Kilometre taşı tarihi' : 'Planlanan başlangıç'}
          value={local.plannedStart}
          onChange={(v) => save(milestone ? milestonePatch(v) : { plannedStart: v })}
          maxDate={milestone ? '' : local.plannedFinish}
          disabled={!canControlSchedule}
        />
        {/* Kilometre taşı SIFIR süreli tek bir gündür: bitiş alanı
            başlangıcı izler ve ayrıca düzenlenmez. */}
        {!milestone && <DateField label="Planlanan bitiş" value={local.plannedFinish} onChange={(v) => save({ plannedFinish: v })} minDate={local.plannedStart} disabled={!canControlSchedule} />}
        {milestone ? (
          <DateField
            label="Gerçekleşen tarih"
            value={local.actualFinish}
            onChange={(date) => save({ actualFinish: date || null })}
            nullable
          />
        ) : (
          <>
            <DateField
              label="Gerçekleşen başlangıç"
              value={local.actualStart}
              onChange={(v) => save({ actualStart: v })}
              maxDate={local.actualFinish}
              nullable
              allowEmpty={!local.actualFinish}
            />
            <DateField
              label="Gerçekleşen bitiş"
              value={local.actualFinish}
              onChange={(v) => save({ actualFinish: v })}
              minDate={local.actualStart}
              nullable
            />
          </>
        )}
      </div>
      {baselineSnapshot && (
        <p className="task-note">
          Baz plan · {baseline?.name || 'Birincil baz plan'}: <b>{fmt(baselineSnapshot.plannedStart, 'dd MMM yyyy')} – {fmt(baselineSnapshot.plannedFinish, 'dd MMM yyyy')}</b>
          {baselineSnapshot.plannedDurationDays != null && `, ${baselineSnapshot.plannedDurationDays} gün`}
          {drift != null && (drift ? `. Plan ${Math.abs(drift)} gün ${drift > 0 ? 'geriye kaydı' : 'öne alındı'}.` : '. Sapma yok.')}
        </p>
      )}
      <CalendarWarnings warnings={calendarWarnings.filter((warning) => warning.field !== 'targetFinish')} />
    </Section>
  );

  // Yapılacak'a dönüş kayıtta ilerlemeyi sıfırlar; ara değer yazdırmak ekranı kayıttan ayırırdı.
  const resetsProgress = local.status === 'todo' && (savedTask.status || 'todo') !== 'todo';
  const progress = planVisible && (
    <div className="task-section task-pair">
      <Field label="İş paketi (WBS)">
        <SearchableSelect
          value={local.wbsId || ''}
          ariaLabel="İş dağılım ağacı (WBS)"
          buttonRef={wbsButtonRef}
          options={wbsOptions}
          onChange={(wbsId) => save({ wbsId: wbsId || null })}
          placeholder="WBS seçilmedi"
          searchPlaceholder="WBS kodu veya adıyla ara"
          emptyText="Bu projede dağılım düğümü bulunamadı."
          disabled={!canChooseWbs || !local.projectId || wbsOptions.length === 0}
          maxVisible={60}
          compact
        />
      </Field>
      {!milestone && (
        <Field label={<>İlerleme <b className="tabular">%{local.progress || 0}</b></>}>
          <input
            type="range" min={0} max={100} step={5}
            aria-label="İlerleme"
            disabled={local.status === 'done' || resetsProgress}
            title={resetsProgress ? 'Yapılacak durumuna dönen görevin ilerlemesi %0 olur' : undefined}
            value={local.progress || 0}
            onChange={(e) => save({ progress: parseInt(e.target.value) })}
          />
        </Field>
      )}
    </div>
  );

  const recurrence = planVisible && canManageRecurrence && (
    <Section
      title="Tekrar"
      info={
        <InfoButton title="Tekrarlayan görev" icon={<Icons.Clock size={12} />}>
          <p>Uzun süre boyunca aynı işin düzenli olarak yinelendiği durumlar için tekrar kuralı tanımlayın.</p>
          <div className="rt-sep" />
          <p>Kural, takvim uygulamalarının ortak standardı olan <strong>RFC 5545 RRULE</strong> biçiminde saklanır;
            dışa aktarıldığında başka bir sisteme olduğu gibi taşınabilir.</p>
          <div className="rt-sep" />
          <div className="rt-row"><span className="rt-label">Şablon</span><span className="rt-val">Kuralı taşıyan görev</span></div>
          <div className="rt-row"><span className="rt-label">Yineleme</span><span className="rt-val">Üretilen sıradan görev</span></div>
          <div className="rt-foot"><Icons.Sparkle size={11} /> Yinelemeler tek tek ilerletilebilir ve düzenlenebilir.</div>
        </InfoButton>
      }
    >
      <RecurrenceEditor
        task={local}
        calendar={taskCalendar}
        occurrenceCount={occurrenceCount}
        occurrenceDates={occurrenceDates}
        onChange={(recurrence, alignment) => save(alignment
          ? { recurrence, ...alignment }
          : { recurrence })}
        onGenerate={onPrepareSeries}
        isSaving={isSaving}
      />
    </Section>
  );

  const relations = planVisible && canManageStructure && (
    <Section
      title="İlişkiler"
      info={
        <InfoButton title="Görev ilişkileri" icon={<Icons.Link size={12} />}>
          <p><strong>Bağımlılık tipleri ve lead/lag:</strong></p>
          <div className="rt-sep" />
          {Object.values(REL_TYPES).map((rt) => (
            <div key={rt.code} className="rel-type-info">
              <strong>{rt.name} ({rt.code})</strong>
              <span>{rt.description}</span>
            </div>
          ))}
          <div className="rt-sep" />
          <p>Pozitif değer gecikme (lag), negatif değer öne çekme (lead) oluşturur. Gün, hafta veya ay birimi seçilebilir.</p>
        </InfoButton>
      }
    >
      <RelEditor
        key={local.projectId}
        task={local}
        tasks={tasks}
        wbs={allWbs}
        onChange={(deps) => save({ deps })}
        onUpdateTask={onUpdateRelatedTask}
        onOpenTask={isCreating || isSaving ? null : onOpenTask}
      />
    </Section>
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
      {/* Planlama alanları tek bölümde toplanır. Kapalıyken kayıtlı değerler
          özet satırında okunur; hiçbiri sıfırlanmaz ya da gizlice değişmez. */}
      <button
        type="button"
        className={`plan-details-toggle${planDetailsOpen ? ' is-open' : ''}`}
        aria-expanded={planDetailsOpen}
        aria-controls="gorev-plan-ayrintilari"
        onClick={() => datesValid() && onPlanDetailsChange?.(!planDetailsOpen)}
      >
        <Icons.ChevronRight size={14} aria-hidden="true" />
        <span className="plan-details-title">Plan ayrıntıları</span>
        {!planDetailsOpen && <span className="plan-details-summary">{planDetailsSummary(local, allWbs)}</span>}
      </button>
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
            <span className="task-window-tools">
              <TaskStepper taskId={task.id} sequence={sequence} onStep={onStep} disabled={isSaving} />
              <button type="button" className="icon-btn" onClick={dismiss} disabled={isSaving} aria-label="Kapat" title="Kapat (Esc)"><Icons.Close size={16} /></button>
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
            <nav className="task-window-tabs" aria-label="Görev bölümleri">
              {[['genel', 'Genel'], ['tarihler', 'Tarihler'], canManageStructure && ['iliskiler', 'İlişkiler']].filter(Boolean).map(([id, label]) => (
                <button key={id} type="button" aria-current={tab === id ? 'true' : undefined} onClick={() => datesValid() && setTab(id)}>{label}</button>
              ))}
            </nav>
          )}
        </header>

        <fieldset key={revision} className="task-window-body" disabled={isSaving}>
          <TaskWindowColumns layout={layout}>
            <div className="task-window-main">{main}</div>
            <aside className="task-window-side" aria-label="Görev özellikleri">{properties}</aside>
          </TaskWindowColumns>
        </fieldset>

        {saveError && <div className="drawer-save-error" role="alert">{saveError}</div>}
        <footer className="task-window-foot">
          {!isCreating && canDelete && (
            <button type="button" className="icon-btn is-danger" aria-label="Görevi sil" title="Görevi sil" disabled={isSaving} onClick={() => { if (confirm('Görev silinsin mi?')) onDelete(task.id); }}>
              <Icons.Trash size={16} />
            </button>
          )}
          {/* Hatırlatma eylemi silme eyleminin YANINDA durur; görevi değiştirmez. */}
          {!isCreating && <TaskReminderButton task={task} size={30} disabledReason={savedDataOnly('Hatırlatma göndermeden önce')} />}
          {/* Outlook eylemi görev DÜZENLEME yetkisi gerektirmez; kaydedilmemiş
              değişiklik varken kapalıdır ki davet eski veriyle gitmesin. */}
          {!isCreating && <OutlookCalendarAction task={task} disabledReason={savedDataOnly("Outlook'a eklemeden önce")} />}
          {!isCreating && canProposeSchedule && (
            <button type="button" className="btn sm schedule-propose-button" onClick={() => setScheduleDialogOpen(true)}>
              <Icons.Calendar size={13} /> {pendingScheduleRequest ? 'Öneriyi değiştir' : 'Yeni tarih öner'}
            </button>
          )}
          <span className="task-window-save">
            <AssigneeMailToggle checked={notifyAssignees} disabled={isSaving} onChange={setNotifyAssignees} />
            {!isCreating && hasUnsavedChanges && onRevert && (
              <button type="button" className="btn ghost" disabled={isSaving} onClick={() => { assignmentRequests.reset(); setNotifyAssignees(false); setRevision((value) => value + 1); onRevert(); }}>
                Değişiklikleri geri al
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
          primary={{ label: 'WBS Seç', onClick: chooseWbs }}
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
