'use client';
import { keyboardOwnedElsewhere, useModalFocusTrap } from '../../hooks/useModalFocusTrap.js';
import { TaskActionDialog } from '../tasks/TaskActionDialog.jsx';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DateInput } from '../../components/DateInput';
import { Icons } from '../../components/icons';
import { Spinner } from '../../components/Loader';
import { SearchableSelect } from '../../components/SearchableSelect';
import {
  LAG_UNITS,
  REL_TYPES,
  depId,
  dependencyLagDays,
  materializeDependencyLag,
  formatDependencyLag,
  lagUnitOf,
  lagValueOf,
  relTypeOf
} from '../../scheduling/dependencies';
import { PRIORITIES, TASK_SERIES_BATCH_LIMIT, resolvePriority } from '../../domain/constants/index.js';
import { TR_DAYS, diffDays, fmt, fmtISO, getAppDateDisplayFormat, today } from '../../scheduling/dates';
import {
  MAX_RECURRENCE_OCCURRENCES,
  RECURRENCE_WEEKDAYS,
  describeRecurrenceRule,
  formatRecurrenceRule,
  normalizeRecurrenceRule,
  summarizeRecurrencePlan
} from '../../scheduling/recurrence';
import { getTaskCalendarWarnings } from '../../scheduling/calendarWarnings';
import { MAX_WORKING_DAY_SPAN, resolveTaskCalendar } from '../../scheduling/calendars';
import { projectColorVar } from '../../lib/colors';
import { Avatar, StatusIcon } from '../../components/ui';
import { TaskKeyword } from '../../components/TaskKeyword';
import { InfoButton } from '../../components/ui-extras';
import { useAllProjects, useCalendars, useTaskPrimaryBaseline } from '../../state/hooks';
import {
  collectPredecessorClosure,
  collectSuccessorClosure,
  planPredecessorLink,
  planSuccessorLink,
  planSuccessorUnlink,
  planSuccessorUpdate,
  selectSuccessors
} from './taskSuccessorPolicy.js';
import { planTemplateStartAlignment } from './recurrenceTemplateAlignment.js';
import { OutlookCalendarAction } from '../outlook/OutlookCalendarAction';
import { TaskReminderButton } from '../reminders/TaskReminderButton';
import { ScheduleChangeDialog } from '../schedule-change/ScheduleChangeDialog.jsx';
import { scheduleDifferenceSummary, requestDates } from '../schedule-change/scheduleChangePresentation.js';
import { ExternalAssigneePicker } from '../assignment-coordination/ExternalAssigneePicker.jsx';
import { AssigneeMailToggle } from '../assignment-coordination/AssigneeMailToggle.jsx';
import { TaskCreatorByline } from './TaskCreatorByline.jsx';
import { TaskTagSelect } from './TaskTagSelect.jsx';
import { planDetailsSummary } from './planDetailsSummary.js';
import { projectLabel, useTaskEditorFields } from './useTaskEditorFields.jsx';

/**
 * Kilometre taşı yaması.
 *
 * Dönüm noktası TEK bir gündür: başlangıç ve bitiş aynı tarihe çekilir, süre
 * normalleştirme sırasında sıfırlanır (bkz. calculatePlannedDurationDays).
 * Sunucu da sıfır olmayan süreli bir kilometre taşını reddeder.
 */
function milestonePatch(date) {
  // Yedek gün de KANONİK biçimde yazılır: `today()` bir `Date` nesnesi döndürür
  // ve görev modeli tarihleri ISO metin olarak taşır.
  const day = date || fmtISO(today());
  return { milestone: true, isMilestone: true, plannedStart: day, plannedFinish: day };
}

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
  onPlanDetailsChange = null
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
  useModalFocusTrap({ containerRef: drawerRef, initialFocusRef: drawerRef, restoreFocusRef, priority: 310, blocksCommandPalette: true, onClose, blocked: isSaving, enabled: !scheduleDialogOpen });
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

  const dismiss = () => { if (!wbsAdvisory) onClose(); };
  const primaryAction = (wbsId = local.wbsId) => onSave?.({ ...local, wbsId, task: titleDraft.trim() }, {
    generateSeries,
    notifyAssignees,
    assignmentRequest: assignmentRequests.assignmentRequest
  });

  const advisoryScope = wbsAdvisoryRoot == null ? null : JSON.stringify([local.projectId, wbsAdvisoryRoot]);
  const requestSave = () => {
    if (isSaving || !titleValid) return;
    // Plan ayrıntıları kapalıyken iş paketi alanı görünmez ve sorulmaz: yeni görev
    // projenin kök düzeyinde açılır, kayıtlı görevin iş paketi olduğu gibi kalır.
    if (!planDetailsOpen) primaryAction(isCreating ? wbsAdvisoryRoot ?? local.wbsId : local.wbsId);
    else if (advisoryScope) setWbsAdvisory(advisoryScope);
    else primaryAction();
  };
  const closeAdvisory = () => {
    advisoryReturnFocus.current = saveButtonRef;
    setWbsAdvisory(null);
  };
  const chooseWbs = () => {
    advisoryReturnFocus.current = wbsButtonRef;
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

  const today_ = today();
  const activePriority = resolvePriority(local.priority);
  const overdue = local.status !== 'done' && local.targetFinish && diffDays(local.targetFinish, today_) < 0;
  const color = projectColorVar(local.proje);
  const milestone = Boolean(local.milestone || local.isMilestone);

  return (
    <>
      <div className="drawer-backdrop" onClick={dismiss} />
      <div ref={drawerRef} className="drawer" role="dialog" aria-modal="true" aria-label="Görev ayrıntısı" tabIndex={-1} inert={wbsAdvisory ? '' : undefined}>
        <div className="drawer-head">
          <div className="col" style={{ gap: 8, flex: 1 }}>
            <div className="row" style={{ gap: 8 }}>
              <span style={{ width: 8, height: 8, borderRadius: 99, background: color }} />
              <span className="muted" style={{ fontSize: 11.5, fontWeight: 600, letterSpacing: '0.01em' }}>
                {projectLabel(selectedProject) || local.proje}
              </span>
              {local.keyword && <><span className="muted">·</span><TaskKeyword task={local} /></>}
            </div>
            {/* Başlık boşken KAYDEDİLMEZ. Boş başlık sunucuda
                TASK_TITLE_REQUIRED ile reddediliyor; aynı yamada birleştirilen
                ilerleme/tarih düzenlemeleri de o istekle birlikte kaybediliyordu. */}
            <textarea
              value={titleDraft}
              onChange={(e) => save({ task: e.target.value })}
              aria-label="Görev başlığı"
              disabled={isSaving}
              aria-invalid={!titleValid}
              rows={2}
              style={{
                border: 0, background: 'transparent', resize: 'none',
                font: 'inherit', fontSize: 18, fontWeight: 600, lineHeight: 1.35,
                color: 'var(--text)', letterSpacing: '-0.015em', outline: 'none',
                padding: 0, width: '100%'
              }}
            />
            {!titleValid && (
              <span className="drawer-title-warning">
                <Icons.Alert size={12} /> Kaydetmek için görev başlığı girin.
              </span>
            )}
            <TaskCreatorByline task={task} people={people} fallback={creatorFallback} />
          </div>
          <button className="icon-btn" onClick={dismiss} disabled={isSaving} title="Kapat (Esc)"><Icons.Close size={16} /></button>
        </div>

        <fieldset className="drawer-body" disabled={isSaving}>
          <div className="col">
            <Section title="Durum" icon={<Icons.Check size={13} />}>
              <div className="seg" role="group" aria-label="Görev durumu" style={{ width: '100%' }}>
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
                      style={{
                        flex: 1,
                        display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6,
                        color: isActive ? `var(--status-${tone}-ink)` : 'var(--text-muted)',
                        background: isActive ? `color-mix(in oklab, var(--status-${tone}) 14%, transparent)` : 'transparent',
                        fontWeight: 600
                      }}
                    >
                      <StatusIcon id={id} size={12} /> {label}
                    </button>
                  );
                })}
              </div>
            </Section>

            {/* Öncelik daha önce YALNIZCA listelerde gösteriliyor, hiçbir
                ekrandan tanımlanamıyordu: Görevler, Gantt, Kanban ve Raporlar
                sayfaları alanı okuyor ama değeri her zaman varsayılan kalıyordu. */}
            <Section title="Öncelik" icon={<Icons.Flag size={13} />}>
              <div className="task-priority-picker" role="group" aria-label="Görev önceliği">
                {Object.values(PRIORITIES).map((priority) => {
                  const isActive = activePriority.id === priority.id;
                  return (
                    <button
                      key={priority.id}
                      type="button"
                      className={`task-priority-option${isActive ? ' active' : ''}`}
                      aria-pressed={isActive}
                      style={{ '--priority-color': priority.color }}
                      // Zaten seçili önceliğe yeniden tıklamak YAZMA üretmez.
                      // Görev güncellemeleri kalıcılaştırılır ve satır sürüm
                      // anahtarını ilerletir: anlamsız bir tıklama, aynı görevi
                      // düzenleyen başka bir kullanıcıya sürüm çakışması olarak
                      // döner (aynı sütuna Kanban bırakması da bu nedenle elenir).
                      disabled={isActive}
                      onClick={() => { if (!isActive) save({ priority: priority.id }); }}
                    >
                      <Icons.Flag size={12} />
                      <span>{priority.label}</span>
                    </button>
                  );
                })}
              </div>
            </Section>

            <Section title="Proje ve etiket" icon={<Icons.Layers size={13} />}>
              <div className="task-project-wbs-grid">
                <div className="col" style={{ gap: 6 }}>
                  <div className="label">Proje</div>
                  <SearchableSelect
                    value={local.projectId || ''}
                    options={projectOptions}
                    onChange={changeProject}
                    ariaLabel="Proje"
                    placeholder="Proje seçilmedi"
                    searchPlaceholder="Proje kodu, adı veya türüyle ara"
                    maxVisible={60}
                    disabled={!isCreating && !canManageStructure}
                  />
                </div>
                <div className="col" style={{ gap: 6 }}>
                  <div className="label">Etiket</div>
                  <TaskTagSelect
                    value={local.keyword}
                    project={selectedProject}
                    tags={projectTags}
                    onChange={(keyword) => save({ keyword })}
                  />
                </div>
              </div>
            </Section>

            <Section title="Sorumlular" icon={<Icons.Users size={13} />}>
              <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
                {selectedAssignees.map((record) => (
                  <span key={record.key} className="row" style={{ gap: 6, padding: '3px 8px 3px 4px', border: '1px solid var(--border)', borderRadius: 'var(--r-pill)', background: 'var(--bg-elev-2)' }}>
                    <Avatar name={record.name} person={record.person} size="sm" />
                    <span style={{ fontSize: 12 }}>{record.name}</span>
                    {canManageAssignees && record.id != null && <button className="icon-btn" style={{ width: 18, height: 18 }} disabled={lastAssigneeLocked} aria-label={`${record.name} kaldır`} title={lastAssigneeLocked ? 'Görevde en az bir sorumlu kalmalıdır.' : 'Sorumluyu kaldır'} onClick={() => removeAssignee(record)}><Icons.Close size={10} /></button>}
                  </span>
                ))}
              </div>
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
                <div className="muted" style={{ fontSize: 11.5 }}>
                  Sorumlu listesi görüntülenebilir; değiştirmek için tam proje yetkisi gerekir.
                  {hiddenAssigneeCount > 0
                    ? ` ${hiddenAssigneeCount} sorumlunun adı personel kaydında bulunamadığı için gösterilemiyor.`
                    : ''}
                </div>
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
            </Section>

            <Section title="Termin" icon={<Icons.Target size={13} />}>
              {pendingScheduleRequest && (
                <div className="schedule-pending-indicator">
                  <Icons.Clock size={13} />
                  <span>
                    <strong>Tarih değişikliği bekliyor</strong>
                    <small>{pendingScheduleRequest.requesterName} · {new Date(pendingScheduleRequest.createdAt).toLocaleString('tr-TR')}</small>
                  </span>
                  <span className="schedule-pending-summary">
                    {scheduleDifferenceSummary(
                      requestDates(pendingScheduleRequest, 'original'),
                      requestDates(pendingScheduleRequest, 'proposed')
                    )[0] || 'Plan değişikliği'}
                  </span>
                </div>
              )}
              <div className="task-date-grid">
                {/* HEDEF bitiş ayrı yetkiyle korunur: sorumlu kendi plan
                    tarihlerini yönetir ama taahhüt edilen hedefi yalnızca görev
                    oluşturucusu ya da tam proje yetkisi değiştirebilir. */}
                <DateField label="Termin (hedef bitiş)" value={local.targetFinish} onChange={(v) => save({ targetFinish: v })} accent={overdue ? 'var(--status-overdue)' : null} nullable={!selfOnly} disabled={!canEditTargetFinish} />
              </div>
              <CalendarWarnings warnings={calendarWarnings.filter((warning) => warning.field === 'targetFinish')} />
              {!canControlSchedule && (
                <div className="muted" style={{ fontSize: 11.5 }}>
                  Bu plan görev oluşturucusu tarafından yönetilir. Yeni bir tarih önerebilirsiniz.
                </div>
              )}
              {canControlSchedule && !canEditTargetFinish && (
                <div className="muted" style={{ fontSize: 11.5 }}>
                  Planlanan ve gerçekleşen tarihleri kendiniz güncelleyebilirsiniz. Hedef bitiş bir taahhüttür;
                  değiştirmek için <strong>Yeni tarih öner</strong> ile talep gönderin.
                </div>
              )}
            </Section>

            <Section title="Notlar" icon={<Icons.Info size={13} />}>
              <textarea
                className="input" rows={4}
                value={local.description || ''}
                onChange={(e) => save({ description: e.target.value })}
                placeholder="Notlar, gereksinimler, bağlantılar..."
                style={{ resize: 'vertical', fontFamily: 'inherit' }}
              />
            </Section>

            {/* Planlama alanları tek bölümde toplanır. Kapalıyken kayıtlı değerler
                özet satırında okunur; hiçbiri sıfırlanmaz ya da gizlice değişmez. */}
            <button
              type="button"
              className={`plan-details-toggle${planDetailsOpen ? ' is-open' : ''}`}
              aria-expanded={planDetailsOpen}
              aria-controls="gorev-plan-ayrintilari"
              onClick={() => onPlanDetailsChange?.(!planDetailsOpen)}
            >
              <Icons.ChevronRight size={14} aria-hidden="true" />
              <span className="plan-details-title">Plan ayrıntıları</span>
              {!planDetailsOpen && <span className="plan-details-summary">{planDetailsSummary(local, allWbs)}</span>}
            </button>
            {planDetailsOpen && <div className="plan-details" id="gorev-plan-ayrintilari">
              <Section title="Güncel plan" icon={<Icons.Calendar size={13} />}>
                <div className="col" style={{ gap: 6 }}>
                  <div className="label">İş paketi (WBS)</div>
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
                  />
                </div>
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
                </div>
                {canManageStructure && (
                  <ToggleField
                    label="Kilometre taşı"
                    description="Sıfır süreli dönüm noktası. Gantt'ta çubuk yerine eşkenar dörtgen olarak çizilir."
                    icon={<Icons.Diamond size={12} />}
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
                <div className="muted" style={{ fontSize: 11.5 }}>
                  {milestone
                    ? 'Kilometre taşı süresi sıfır çalışma günüdür.'
                    : <>Planlanan süre: <span className="tabular">{local.plannedDurationDays ?? '—'}</span> çalışma günü</>}
                </div>
                <CalendarWarnings warnings={calendarWarnings.filter((warning) => warning.field !== 'targetFinish')} />
              </Section>

              {canManageRecurrence && <Section
                title="Tekrar"
                icon={<Icons.Clock size={13} />}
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
              </Section>}

              <Section title={milestone ? "Gerçekleşen tarih" : "Gerçekleşen tarihler"} icon={<Icons.Clock size={13} />}>
                {milestone ? (
                  <div className="task-date-grid"><DateField
                    label="Gerçekleşen tarih"
                    value={local.actualFinish}
                    onChange={(date) => save({ actualFinish: date || null })}
                    nullable
                  /></div>
                ) : <div className="task-date-grid">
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
                </div>}
              </Section>

              {baselineSnapshot && (
                <Section title={`Baz plan · ${baseline?.name || 'Birincil baz plan'}`} icon={<Icons.Table size={13} />}>
                  <div className="task-date-grid">
                    <ReadOnlyField label="Başlangıç" value={baselineSnapshot.plannedStart ? fmt(baselineSnapshot.plannedStart, 'dd MMM yyyy') : '—'} />
                    <ReadOnlyField label="Bitiş" value={baselineSnapshot.plannedFinish ? fmt(baselineSnapshot.plannedFinish, 'dd MMM yyyy') : '—'} />
                    <ReadOnlyField label="Süre" value={baselineSnapshot.plannedDurationDays == null ? '—' : `${baselineSnapshot.plannedDurationDays} gün`} />
                  </div>
                </Section>
              )}

              {!milestone && <Section title="İlerleme" icon={<Icons.TrendUp size={13} />}>
                <div className="row" style={{ gap: 12 }}>
                  <input
                    type="range" min={0} max={100} step={5}
                    aria-label="İlerleme"
                    disabled={local.status === 'done'}
                    value={local.progress || 0}
                    onChange={(e) => save({ progress: parseInt(e.target.value) })}
                    style={{ flex: 1, accentColor: 'var(--accent)' }}
                  />
                  <span className="tabular" style={{ fontWeight: 600, minWidth: 38, textAlign: 'right' }}>{local.progress || 0}%</span>
                </div>
              </Section>}

              {canManageStructure && <Section
                title="İlişkiler ve bağımlılıklar"
                icon={<Icons.Link size={13} />}
                info={
                  <InfoButton title="Görev ilişkileri" icon={<Icons.Link size={12} />}>
                    <p><strong>Bağımlılık tipleri ve lead/lag:</strong></p>
                    <div className="rt-sep" />
                    {Object.values(REL_TYPES).map((rt) =>
                      <div key={rt.code} style={{ marginBottom: 6 }}>
                        <div className="rt-row">
                          <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 700, color: 'var(--accent-ink)', minWidth: 28 }}>{rt.code}</span>
                          <span style={{ fontWeight: 600 }}>{rt.name}</span>
                        </div>
                        <div style={{ fontSize: 11.5, color: 'var(--text-muted)', paddingLeft: 36, lineHeight: 1.45 }}>{rt.description}</div>
                      </div>
                    )}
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
                />
              </Section>}
            </div>}
          </div>
        </fieldset>

        {saveError && <div className="drawer-save-error" role="alert">{saveError}</div>}
        <div className="drawer-foot">
          {!isCreating && canDelete && <button className="btn" disabled={isSaving} onClick={() => { if (confirm('Görev silinsin mi?')) onDelete(task.id); }}>
            <Icons.Trash size={13} /> Sil
          </button>}
          {/* Hatırlatma eylemi silme eyleminin YANINDA durur; görevi değiştirmez. */}
          {!isCreating && <TaskReminderButton task={task} size={30} disabledReason={isSaving ? 'Kayıt işlemi sürüyor.' : hasUnsavedChanges ? 'Hatırlatma göndermeden önce değişiklikleri Kaydet ile kaydedin.' : null} />}
          {/* Outlook eylemi görev DÜZENLEME yetkisi gerektirmez; kaydedilmemiş
              değişiklik varken kapalıdır ki davet eski veriyle gitmesin. */}
          {!isCreating && <OutlookCalendarAction task={task} disabledReason={isSaving ? 'Kayıt işlemi sürüyor.' : hasUnsavedChanges ? "Outlook'a eklemeden önce değişiklikleri Kaydet ile kaydedin." : null} />}
          {!isCreating && canProposeSchedule && <button
            type="button"
            className="btn schedule-propose-button"
            onClick={() => setScheduleDialogOpen(true)}
          >
            <Icons.Calendar size={13} /> {pendingScheduleRequest ? 'Öneriyi değiştir' : 'Yeni tarih öner'}
          </button>}
          <div style={{ flex: 1 }} />
          <AssigneeMailToggle checked={notifyAssignees} disabled={isSaving} onChange={setNotifyAssignees} />
          <button ref={saveButtonRef} className="btn primary" onClick={requestSave} disabled={isSaving || !titleValid} aria-busy={isSaving}>
            {isSaving ? <Spinner size={13} /> : <Icons.Save size={14} />} {isSaving ? 'Kaydediliyor…' : 'Kaydet'}
          </button>
        </div>
      </div>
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

/** Hafta sonuna ya da tatile denk gelen tarihler, ait oldukları bölümde gösterilir. */
function CalendarWarnings({ warnings }) {
  if (!warnings.length) return null;
  return (
    <div className="calendar-warning">
      <strong>Çalışma takvimi uyarısı</strong>
      {warnings.map((warning) => (
        <div key={warning.field}>{warning.label}: {fmt(warning.date, 'dd MMM yyyy')} · {warning.reason}</div>
      ))}
    </div>
  );
}

/**
 * Tekrar kuralı düzenleyicisi.
 *
 * Kural içeride RFC 5545 `RRULE` metni olarak tutulur; form alanları yalnızca
 * bu metnin okunabilir bir yüzüdür. Böylece kural dışa aktarımda ve başka
 * sistemlerle alışverişte standart kalır.
 */
function RecurrenceEditor({ task, calendar, occurrenceCount, occurrenceDates, onChange, onGenerate, isSaving = false }) {
  const rule = normalizeRecurrenceRule(task.recurrence);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);
  // Toplam yineleme alanı geçerli olana kadar YEREL taslakta tutulur.
  const [countDraft, setCountDraft] = useState(null);
  /**
   * Kural alanları, seriden yineleme üretildikten sonra KİLİTLENİR.
   *
   * `clearRule` kuralın kaldırılmasını zaten engelliyordu, ama sıklık/aralık/
   * gün/COUNT/UNTIL düzenlemeleri açıktı. Üretilmiş çocuklar şablona bağlı
   * kaldığı ve bir sonraki üretim yalnızca "zaten üretilmiş günleri" elediği
   * için tek bir seri sessizce ESKİ ve YENİ takvimin karışımına dönüşüyordu.
   */
  const ruleLocked = occurrenceCount > 0;

  // Serinin başlangıç günü (RFC 5545 DTSTART). Yalnızca BİLGİ amaçlıdır: gün
  // seçimi kullanıcınındır, bu gün de serbestçe kaldırılabilir. Daha önce bu
  // gün zorla seçili tutuluyordu ve kullanıcı haftanın başka günlerini
  // tanımlamak istediğinde bulunduğu günü listeden çıkaramıyordu.
  const startWeekday = task.plannedStart
    ? RECURRENCE_WEEKDAYS[(new Date(`${task.plannedStart}T00:00:00`).getDay() + 6) % 7]
    : null;

  const patch = (changes) => {
    if (ruleLocked) {
      setMessage({
        type: 'error',
        text: 'Bu seriden yinelemeler üretildi. Kuralı değiştirmek için önce üretilmiş yinelemeleri silin.'
      });
      return;
    }
    const merged = { ...(rule || { freq: 'WEEKLY', interval: 1 }), ...changes };
    const next = normalizeRecurrenceRule(merged);
    setMessage(null);
    if (!next) {
      onChange(null);
      return;
    }
    // RFC 5545, `DTSTART` kuralla senkron değilken yineleme kümesini tanımsız
    // sayar. Kullanıcı şablonun gününü kural dışında bıraktığında başlangıç
    // kuralın ilk yinelemesine taşınır; plan ve termin aynı farkla kayar.
    // Takvim verilir: bitiş, çalışma günü süresi korunarak yeniden hesaplanır.
    const alignment = planTemplateStartAlignment(task, next, { calendar });
    if (alignment) {
      const { shiftDays, ...dates } = alignment;
      setMessage({
        type: 'success',
        text: `Planlanan başlangıç kuralın ilk yinelemesine taşındı (${shiftDays} gün ileri); tarih ve termin aynı farkla kaydırıldı.`
      });
      onChange(formatRecurrenceRule(next), dates);
      return;
    }
    onChange(formatRecurrenceRule(next));
  };

  const clearRule = () => {
    // Üretilmiş yinelemeler şablona bağlı kalır; kural silinseydi bu görevler
    // kuralsız bir şablona bağlı "yineleme" olarak kalır, sonra tanımlanan yeni
    // bir kural eskilerin yanına ikinci bir seri eklerdi.
    if (occurrenceCount > 0) {
      setMessage({
        type: 'error',
        text: 'Bu seriden üretilmiş yinelemeler var. Kuralı kaldırmadan önce yinelemeleri silin.'
      });
      return;
    }
    setMessage(null);
    onChange(null);
  };

  // Önizleme üretimle AYNI planlayıcıyı kullanır: ham açılım hafta sonuna denk
  // gelen günleri gösterir, üretim ise onları iş gününe kaydırıp tekilleştirir;
  // ikisi ayrıştığında onay ekranı oluşacak görevlerle çelişirdi.
  const plan = summarizeRecurrencePlan(task, rule, { calendar, previewLimit: 8 });
  const templateOccurrence = task.recurrenceOccurrenceDate || task.plannedStart;
  // KALAN yineleme sayısı: kuralın toplamı değil, henüz kalıcılaşmamış günler.
  // Not daha önce `generatedCount` yazıyordu; bir bölümü zaten üretilmişken de
  // "hepsi oluşturulacak" diyor, üstelik tek işlemin toplu sınırını saklıyordu.
  const pendingOccurrences = plan.occurrences.filter((occurrence) => (
    occurrence.occurrenceDate !== templateOccurrence
    && !(occurrenceDates?.has?.(occurrence.occurrenceDate))
  )).length;
  // Sınırsız ve kesilmiş planda `plan.occurrences` yalnızca ÖNİZLEME
  // penceresidir (bkz. summarizeRecurrencePlan · boundedLimit). Kalan sayı bu
  // örnekten türetilseydi süresiz bir seri "en fazla 7 kaldı" der, önizlenen
  // günler üretilince de "oluşturulacak yineleme yok" derdi — oysa üretim
  // sonraki toplu partileri açmayı sürdürür.
  const pendingUnknown = plan.unbounded || plan.truncated;
  const nextBatch = pendingUnknown
    ? TASK_SERIES_BATCH_LIMIT
    : Math.min(pendingOccurrences, TASK_SERIES_BATCH_LIMIT);

  const generate = async () => {
    setBusy(true);
    setMessage(null);
    let result;
    try { result = await onGenerate(); }
    catch (error) { result = { ok: false, error: { message: error.message } }; }
    finally { setBusy(false); }
    if (!result?.ok) {
      setMessage({ type: 'error', text: result?.error?.message || 'Tekrarlar oluşturulamadı.' });
      return;
    }
    const created = Array.isArray(result.value?.taskUpserts) ? result.value.taskUpserts.length : 0;
    setMessage({
      type: 'success',
      text: result.staged ? 'Tekrarlar Kaydet ile oluşturulacak.' : created ? `${created} yineleme oluşturuldu.` : 'Oluşturulacak yeni yineleme yok.'
    });
  };

  if (task.recurrenceParentId) {
    return (
      <div className="recurrence-note">
        <Icons.Clock size={13} />
        <span>Bu görev bir tekrar serisinin yinelemesidir. Kural, serinin şablon görevinde tanımlıdır.</span>
      </div>
    );
  }

  return (
    <div className="col" style={{ gap: 10 }}>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <select
          className="input"
          aria-label="Tekrar sıklığı"
          value={rule?.freq || ''}
          disabled={ruleLocked}
          onChange={(event) => (event.target.value
            ? patch({ freq: event.target.value })
            : clearRule())}
          style={{ maxWidth: 170 }}
        >
          <option value="">Tekrar yok</option>
          <option value="DAILY">Günlük</option>
          <option value="WEEKLY">Haftalık</option>
          <option value="MONTHLY">Aylık</option>
          <option value="YEARLY">Yıllık</option>
        </select>
        {rule && (
          <label className="row" style={{ gap: 6, fontSize: 12 }}>
            <span className="muted">Aralık</span>
            <input
              className="input tabular"
              type="number"
              min={1}
              max={99}
              aria-label="Tekrar aralığı"
              disabled={ruleLocked}
              value={rule.interval}
              onChange={(event) => patch({ interval: event.target.value })}
              style={{ width: 68 }}
            />
          </label>
        )}
      </div>

      {rule?.freq === 'WEEKLY' && (
        <div className="col" style={{ gap: 6 }}>
          <div className="recurrence-days" role="group" aria-label="Tekrar günleri">
            {RECURRENCE_WEEKDAYS.map((day, index) => {
              const active = rule.byWeekday.includes(day);
              const isStart = day === startWeekday;
              return (
                <button
                  key={day}
                  type="button"
                  className={`recurrence-day${active ? ' active' : ''}${isStart ? ' is-start' : ''}`}
                  aria-pressed={active}
                  disabled={ruleLocked}
                  title={isStart ? 'Planlanan başlangıç bu güne denk geliyor.' : undefined}
                  onClick={() => patch({
                    byWeekday: active
                      ? rule.byWeekday.filter((value) => value !== day)
                      : [...rule.byWeekday, day]
                  })}
                >
                  {TR_DAYS[index]}
                </button>
              );
            })}
          </div>
          {!rule.byWeekday.length && (
            <span className="muted" style={{ fontSize: 11.5 }}>
              Gün seçilmedi: seri planlanan başlangıcın haftanın gününü kullanır
              {startWeekday ? ` (${TR_DAYS[RECURRENCE_WEEKDAYS.indexOf(startWeekday)]})` : ''}.
            </span>
          )}
        </div>
      )}

      {rule?.freq === 'MONTHLY' && (
        <label className="row" style={{ gap: 6, fontSize: 12 }}>
          <span className="muted">Ayın günü</span>
          <input
            className="input tabular"
            type="number"
            min={1}
            max={31}
            aria-label="Ayın günü"
            disabled={ruleLocked}
            value={rule.byMonthDay || ''}
            placeholder="Başlangıç günü"
            onChange={(event) => patch({ byMonthDay: event.target.value })}
            style={{ width: 90 }}
          />
        </label>
      )}

      {rule && (
        <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
          <label className="row" style={{ gap: 6, fontSize: 12 }}>
            <span className="muted">Toplam yineleme</span>
            <input
              className="input tabular"
              type="number"
              min={1}
              max={MAX_RECURRENCE_OCCURRENCES}
              aria-label="Toplam yineleme sayısı"
              value={countDraft ?? (rule.count || '')}
              disabled={ruleLocked}
              /*
               * `min={1}` yalnızca tarayıcı kısıtı bildirir; `onChange` yine de
               * `0`, `-1` ya da düzenleme sırasındaki ondalık bir değer alır.
               * Bu değerler normalleştirmede DÜŞÜYOR, aynı yama `until` alanını
               * da temizlediği için SONLU bir kural sessizce SINIRSIZ bir RRULE
               * olarak kalıcılaşıyordu. Geçersiz girdi artık yalnızca taslakta
               * durur: kural değişmez, önceki sonlandırıcı korunur.
               */
              onChange={(event) => {
                const raw = event.target.value;
                setCountDraft(raw);
                if (raw === '') {
                  patch({ count: null });
                  return;
                }
                const value = Number(raw);
                if (!Number.isInteger(value) || value < 1) return;
                patch({ count: Math.min(value, MAX_RECURRENCE_OCCURRENCES), until: null });
              }}
              onBlur={() => setCountDraft(null)}
              style={{ width: 92 }}
            />
          </label>
          <label className="row" style={{ gap: 6, fontSize: 12 }}>
            <span className="muted">Bitiş tarihi</span>
            <DateInput
              value={rule.until || ''}
              disabled={ruleLocked}
              // Başlangıçtan önce biten kural sözdizimsel olarak geçerlidir ama
              // hiçbir yineleme üretemez; kaydedilmeden önce reddedilir.
              onChange={(value) => {
                if (value && task.plannedStart && value < task.plannedStart) {
                  setMessage({ type: 'error', text: 'Tekrar bitiş tarihi planlanan başlangıçtan önce olamaz.' });
                  return;
                }
                patch({ until: value, count: null });
              }}
              allowEmpty
            />
          </label>
        </div>
      )}

      {rule && (
        <div className="recurrence-summary">
          <div className="row" style={{ gap: 8, justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <span className="recurrence-rule">{describeRecurrenceRule(rule)}</span>
            <code className="recurrence-code">RRULE:{formatRecurrenceRule(rule)}</code>
          </div>

          {/* "3 yineleme" tek başına belirsizdir: RFC 5545'te COUNT serinin
              TOPLAM yineleme sayısıdır ve planlanan başlangıç kurala uyuyorsa
              ilk yineleme şablonun kendisidir. Kaç yeni görev oluşacağı bu
              yüzden açıkça yazılır. */}
          {(plan.totalCount > 0 || plan.truncated || plan.unbounded) && (
            <div className="recurrence-count-note">
              <Icons.Info size={12} />
              <span>
                {plan.unbounded
                  ? <>Seri süresizdir; sonu belirtilmedi.</>
                  : plan.truncated
                    // UNTIL kuralı güvenlik tavanına dayandı: 400 rakamı serinin
                    // TOPLAMI değil, açılabilen kısmıdır ve öyle sunulamaz.
                    ? <>Seri {MAX_RECURRENCE_OCCURRENCES} yinelemelik güvenli açılım sınırını aşıyor; toplam sayı gösterilemiyor.</>
                    : (
                      <>
                        Seri toplam <strong>{plan.totalCount}</strong> yinelemeden oluşur.
                        {plan.includesTemplate
                          ? <> İlki bu görevin kendisidir.</>
                          : <> Şablonun günü kuralın dışındadır.</>}
                      </>
                    )}
                {occurrenceCount > 0 && <> Şu ana kadar <strong>{occurrenceCount}</strong> yineleme oluşturuldu.</>}
                {pendingUnknown
                  ? <> Seri sürdüğü için kalan yineleme sayısı bilinmiyor; bu işlemde en fazla <strong>{nextBatch}</strong> görev oluşturulur.</>
                  : pendingOccurrences > 0
                    ? <> Sırada <strong>{pendingOccurrences}</strong> yineleme var; bu işlemde en fazla <strong>{nextBatch}</strong> görev oluşturulur.</>
                    : <> Oluşturulacak yeni yineleme yok.</>}
              </span>
            </div>
          )}

          {plan.preview.length > 0 && (
            <div className="col" style={{ gap: 5 }}>
              <span className="muted" style={{ fontSize: 11.5 }}>Yineleme takvimi</span>
              <div className="recurrence-preview">
                {plan.preview.map((date) => (
                  <span
                    key={date}
                    className={`recurrence-preview-chip${date === task.plannedStart ? ' is-template' : ''}`}
                    title={date === task.plannedStart ? 'Şablon görevin kendi günü' : undefined}
                  >
                    <span className="recurrence-preview-day">{fmt(date, 'dd MMM')}</span>
                    <span className="recurrence-preview-dow">{TR_DAYS[(new Date(`${date}T00:00:00`).getDay() + 6) % 7]}</span>
                  </span>
                ))}
                {/* Sınırsız/kesilmiş seride GERİYE KALAN sayı bilinmez. Önizleme
                    sınırının bir fazlası yalnızca "devamı var" işaretidir; bu
                    değer sayı gibi yazıldığında her süresiz seri "+1 daha"
                    diyordu. */}
                {plan.unbounded || plan.truncated
                  ? <span className="recurrence-preview-more">{plan.unbounded ? 'süresiz' : 'devamı var'}</span>
                  : plan.hiddenCount > 0 && <span className="recurrence-preview-more">+{plan.hiddenCount} daha</span>}
              </div>
            </div>
          )}

          {!task.plannedStart && (
            <div className="muted" style={{ fontSize: 11.5, color: 'var(--status-overdue-ink)' }}>
              Yinelemeleri üretmek için önce planlanan başlangıç tarihi girilmelidir.
            </div>
          )}
        </div>
      )}

      {rule && (
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn primary"
            disabled={busy || isSaving || !task.plannedStart}
            onClick={generate}
          >
            <Icons.Plus size={13} /> {busy || isSaving ? 'Oluşturuluyor…' : 'Tekrarları hazırla'}
          </button>
          <span className="muted" style={{ fontSize: 11.5, alignSelf: 'center' }}>
            {occurrenceCount} yineleme bu seriden üretildi.
            {ruleLocked ? ' Kural alanları kilitli: değiştirmek için yinelemeleri silin.' : ''}
          </span>
        </div>
      )}

      {message && (
        <div className="muted" style={{ fontSize: 11.5, color: message.type === 'error' ? 'var(--status-overdue)' : 'var(--status-done)' }}>
          {message.text}
        </div>
      )}
    </div>
  );
}

/** Görev panelindeki bölüm: simge ve cümle düzeninde başlık. */
function Section({ title, icon, info, children }) {
  return (
    <section className="task-section">
      <header className="task-section-head">
        {icon && <span className="task-section-icon">{icon}</span>}
        <span className="task-section-title">{title}</span>
        {info}
      </header>
      <div className="task-section-body">{children}</div>
    </section>
  );
}

/**
 * İlişki düzenleyicisi — öncüller VE ardıllar.
 *
 * Bağımlılık verisi yalnızca öncül yönünde saklanır; ardıl sekmesi aynı kenarı
 * ters yönden düzenler ve ARDIL görevi yamalar (bkz. taskSuccessorPolicy.js).
 * Böylece tek bir kenar iki yerde saklanmaz.
 */
function RelEditor({ task, tasks, wbs = [], onChange, onUpdateTask, allowSuccessorEdits = true }) {
  const deps = useMemo(() => task.deps || [], [task.deps]);
  const [tab, setTab] = useState('predecessors');
  const [selectedType, setSelectedType] = useState('FS');
  const [successorType, setSuccessorType] = useState('FS');
  const [linkError, setLinkError] = useState(null);
  /**
   * ARDIL kenarları için yerel taslak (ardıl kimliği → bağımlılık listesi).
   *
   * Ardıl düzenlemesi ARDIL görevi yamalar ve yazma eşzamansızdır. Yama her
   * seferinde `tasks` anlık görüntüsünden türetilseydi, kullanıcı ilişki türünü
   * değiştirip yanıt gelmeden gecikmeyi (ya da çok basamaklı bir sayıyı)
   * yazdığında ikinci yama ESKİ kenardan hesaplanır ve birincinin değiştirdiği
   * alanları geri alırdı. Taslak, yetkili kayıt yetişene kadar en güncel kenarı
   * taşır.
   */
  const [successorDrafts, setSuccessorDrafts] = useState(() => new Map());

  /**
   * Doğrulamanın çalıştığı ağ.
   *
   * İki düzeltme içerir:
   *  - Panelin İYİMSER görevi (`task`) kanonik listedeki eski kaydın yerine
   *    geçer. Aksi hâlde yeni eklenen bir öncül henüz `tasks` içinde görünmez
   *    ve aynı görev ardıl olarak da seçilip döngü kurulabilirdi.
   *  - Bekleyen ardıl taslakları uygulanır.
   */
  const graph = useMemo(() => {
    let replaced = false;
    const merged = (tasks || []).map((item) => {
      if (item.id === task.id) { replaced = true; return task; }
      const draft = successorDrafts.get(item.id);
      return draft ? { ...item, deps: draft } : item;
    });
    return replaced ? merged : [...merged, task];
  }, [tasks, task, successorDrafts]);

  const others = useMemo(
    () => graph.filter((item) => item.id !== task.id && (!task.projectId || item.projectId === task.projectId)),
    [graph, task.id, task.projectId]
  );

  const successors = useMemo(() => selectSuccessors(task.id, graph), [task.id, graph]);

  // Yetkili kayıt taslakla eşitlendiğinde taslak düşer; aksi hâlde sunucudan
  // gelen sonraki bir değişiklik taslağın altında görünmez kalırdı.
  useEffect(() => {
    setSuccessorDrafts((current) => {
      if (!current.size) return current;
      const next = new Map(current);
      let changed = false;
      for (const [id, draftDeps] of current) {
        const canonical = (tasks || []).find((item) => item.id === id);
        if (!canonical) continue;
        if (JSON.stringify(canonical.deps || []) === JSON.stringify(draftDeps)) {
          next.delete(id);
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, [tasks]);

  // Öncül görev listesi de büyük projelerde canlı arama gerektirir.
  const dateFormat = getAppDateDisplayFormat();
  const wbsByProjectAndId = useMemo(() => {
    const index = new Map();
    for (const node of wbs) {
      let projectNodes = index.get(node.projectId);
      if (!projectNodes) {
        projectNodes = new Map();
        index.set(node.projectId, projectNodes);
      }
      if (!projectNodes.has(node.id)) projectNodes.set(node.id, node);
    }
    return index;
  }, [wbs]);
  const taskOption = useCallback((candidate) => {
    const node = wbsByProjectAndId.get(candidate.projectId)?.get(candidate.wbsId);
    const wbsLabel = [node?.code, node?.name].filter(Boolean).join(' ');
    const dates = [candidate.plannedStart, candidate.plannedFinish].filter(Boolean)
      .map((date) => fmt(date, dateFormat === 'dd/mm/yyyy' ? dateFormat : 'dd MMM yyyy'));
    return {
      value: candidate.id,
      label: candidate.task,
      description: [wbsLabel, dates.join(' → ')].filter(Boolean).join(' · ') || null,
      keywords: [candidate.task, node?.code, node?.name, candidate.keyword, candidate.projectCode]
    };
  }, [wbsByProjectAndId, dateFormat]);

  const predecessorOptions = useMemo(() => {
    // Döngü denetimi ARDIL yönünde de uygulanır: `A → B → C` ağında `A` açılıp
    // `C` öncül seçilirse `A → B → C → A` döngüsü kapanırdı.
    const blocked = collectSuccessorClosure(task.id, graph);
    return others
      .filter((candidate) => !deps.some((dependency) => depId(dependency) === candidate.id))
      .filter((candidate) => !blocked.has(candidate.id))
      .slice()
      .sort((left, right) => String(left.task || '').localeCompare(String(right.task || ''), 'tr'))
      .map(taskOption);
  }, [others, deps, task.id, graph, taskOption]);

  const successorOptions = useMemo(() => {
    const linked = new Set(successors.map((entry) => entry.task.id));
    // Döngü yaratacak adaylar listeye HİÇ girmez: kullanıcı reddedilecek bir
    // seçimi yapmak zorunda kalmasın.
    const blocked = collectPredecessorClosure(task.id, graph);
    return others
      .filter((candidate) => !linked.has(candidate.id) && !blocked.has(candidate.id))
      .slice()
      .sort((left, right) => String(left.task || '').localeCompare(String(right.task || ''), 'tr'))
      .map(taskOption);
  }, [others, successors, task.id, graph, taskOption]);

  const updateDep = (idx, patch) => {
    const next = deps.map((d, i) => {
      if (i !== idx) return d;
      const cur = typeof d === 'string' ? { id: d, type: 'FS', lagValue: 0, lagUnit: 'day', lagDays: 0 } : { ...d };
      // Birim kutusu değiştirildiğinde eski `lagDays` sayısı açık `lagValue`
      // alanına taşınır: aksi hâlde bir sonraki okuma 15 iş gününü "15 hafta"
      // sanar ve gecikme her düzenlemede katlanırdı.
      const updated = materializeDependencyLag({ ...cur, ...patch });
      return { ...updated, lagDays: dependencyLagDays(updated) };
    });
    onChange(next);
  };
  const removeDep = (idx) => onChange(deps.filter((_, i) => i !== idx));
  const addDep = (depTaskId, type) => {
    if (!depTaskId) return;
    // Seçenek listesi döngü kuracak adayları zaten eler; yazma yolunda ayrıca
    // doğrulanır, çünkü liste render anındaki ağa göre üretilmiştir.
    const plan = planPredecessorLink(task, depTaskId, graph, { type });
    if (!plan.ok) {
      setLinkError(plan.message);
      return;
    }
    setLinkError(null);
    onChange(plan.deps);
  };

  const applySuccessorPlan = (plan) => {
    if (!allowSuccessorEdits || !onUpdateTask) {
      setLinkError('Ardıl ilişkilerini düzenleme yetkiniz yok.');
      return;
    }
    if (!plan.ok) {
      setLinkError(plan.message);
      return;
    }
    setLinkError(null);
    // Taslak ÖNCE yazılır: bir sonraki düzenleme yetkili yanıtı beklemeden bu
    // kenarın üstüne birleşir.
    setSuccessorDrafts((current) => new Map(current).set(plan.successorId, plan.patch.deps));
    // Yazma sonucu İZLENİR. Reddedilen bir yamada kanonik kayıt taslağa hiç
    // yaklaşmaz; temizleme etkisi taslağı düşüremez, panel hiç kaydedilmemiş
    // bir bağı gösterir ve döngü doğrulaması o hayalet kenara göre çalışırdı.
    const dropDraft = () => setSuccessorDrafts((current) => {
      if (current.get(plan.successorId) !== plan.patch.deps) return current;
      const next = new Map(current);
      next.delete(plan.successorId);
      return next;
    });
    Promise.resolve(onUpdateTask?.(plan.successorId, plan.patch)).then((saveResult) => {
      if (!saveResult || saveResult.ok !== false) return;
      dropDraft();
      setLinkError(saveResult.error?.message || 'Ardıl bağı kaydedilemedi.');
    }).catch(() => {
      dropDraft();
      setLinkError('Ardıl bağı kaydedilemedi.');
    });
  };

  const addSuccessor = (successorId) => applySuccessorPlan(planSuccessorLink(task, successorId, graph, { type: successorType }));
  const removeSuccessor = (successorId) => applySuccessorPlan(planSuccessorUnlink(task, successorId, graph));
  const updateSuccessor = (successorId, changes) => applySuccessorPlan(planSuccessorUpdate(task, successorId, changes, graph));

  const renderRelationFields = (relation, onPatch, onRemove, titleText) => {
    const type = relTypeOf(relation);
    const rt = REL_TYPES[type];
    const lagValue = lagValueOf(relation);
    const lagUnit = lagUnitOf(relation);
    // Birim çevrimi de sınıra dahildir: "ay" birimi bir değeri yirmi iş gününe
    // çevirir, bu yüzden alanın üst sınırı birime göre daralır.
    const lagUnitWorkingDays = lagUnit === 'month' ? 20 : (lagUnit === 'week' ? 5 : 1);
    const lagInputBound = Math.floor(MAX_WORKING_DAY_SPAN / lagUnitWorkingDays);
    return (
      <>
        <div className="rel-row">
          <div className="row" style={{ gap: 8, minWidth: 0 }}>
            <span style={{ width: 6, height: 6, borderRadius: 99, background: titleText.color, flexShrink: 0 }} />
            <span style={{ fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{titleText.label}</span>
            {lagValue !== 0 && <span className="badge">{formatDependencyLag(relation)}</span>}
          </div>
          <button className="icon-btn" style={{ width: 24, height: 24, flexShrink: 0 }} onClick={onRemove} aria-label="İlişkiyi kaldır">
            <Icons.Close size={11} />
          </button>
        </div>
        <div className="rel-fields-grid">
          <label className="rel-type-field">
            <span className="rel-type-field-label">İlişki türü</span>
            <select className="input rel-type-select" value={type} onChange={(e) => onPatch({ type: e.target.value })}>
              {Object.values(REL_TYPES).map((item) =>
                <option key={item.code} value={item.code}>{item.code} — {item.name}</option>
              )}
            </select>
          </label>
          <label className="rel-type-field">
            <span className="rel-type-field-label">Lead / Lag</span>
            {/* Sınır, zamanlama motorunun temsil edebildiği ufuktur: sınırsız
                bir alan, "200 ay" gibi sıradan görünen bir değerle motorun
                aralığını aşıyor ve gecikme sessizce SIFIRA düşüyordu. Aynı
                sınır sunucu tarafında da uygulanır. */}
            <input
              type="number"
              step="1"
              min={-lagInputBound}
              max={lagInputBound}
              className="input"
              value={lagValue}
              onChange={(e) => onPatch({ lagValue: e.target.value === '' ? 0 : Number(e.target.value) })}
            />
          </label>
          <label className="rel-type-field">
            <span className="rel-type-field-label">Birim</span>
            <select className="input" value={lagUnit} onChange={(e) => onPatch({ lagUnit: e.target.value })}>
              {Object.values(LAG_UNITS).map((unit) => <option key={unit.id} value={unit.id}>{unit.label}</option>)}
            </select>
          </label>
        </div>
        <div className="rel-type-help">
          <strong>{rt.code} · {rt.name}:</strong> {rt.description}
          <div style={{ marginTop: 4, color: 'var(--text-dim)' }}>
            {lagValue > 0 ? `+${lagValue} ${LAG_UNITS[lagUnit].short} gecikme` : lagValue < 0 ? `${Math.abs(lagValue)} ${LAG_UNITS[lagUnit].short} öne çekme` : 'Ek lead/lag yok'}
          </div>
        </div>
      </>
    );
  };

  return (
    <div className="col" style={{ gap: 10 }}>
      <div className="seg rel-tabs" role="tablist" aria-label="İlişki yönü">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'predecessors'}
          className={tab === 'predecessors' ? 'active' : ''}
          onClick={() => { setTab('predecessors'); setLinkError(null); }}
        >
          <Icons.ArrowLeft size={12} /> Öncüller <span className="rel-tab-count">{deps.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'successors'}
          className={tab === 'successors' ? 'active' : ''}
          disabled={!allowSuccessorEdits}
          title={!allowSuccessorEdits ? 'Ardıl ilişkilerini düzenleme yetkiniz yok.' : undefined}
          onClick={() => { setTab('successors'); setLinkError(null); }}
        >
          <Icons.ArrowRight size={12} /> Ardıllar <span className="rel-tab-count">{successors.length}</span>
        </button>
      </div>

      {tab === 'predecessors' ? (
        <div className="col" style={{ gap: 8 }}>
          {deps.length === 0 && (
            <div className="rel-empty">Bu görevin öncülü yok. Aşağıdan ekleyebilirsiniz.</div>
          )}
          {deps.map((d, idx) => {
            const dep = tasks.find((x) => x.id === depId(d));
            if (!dep) return null;
            return (
              <div key={`${depId(d)}-${idx}`} className="rel-item">
                {renderRelationFields(
                  d,
                  (patch) => updateDep(idx, patch),
                  () => removeDep(idx),
                  { label: dep.task, color: projectColorVar(dep.proje) }
                )}
              </div>
            );
          })}

          <div className="rel-add-row">
            <select className="input" value={selectedType} onChange={(e) => setSelectedType(e.target.value)} aria-label="Eklenecek öncül ilişki türü">
              {Object.values(REL_TYPES).map((rt) => <option key={rt.code} value={rt.code}>{rt.code}</option>)}
            </select>
            <SearchableSelect
              value=""
              options={predecessorOptions}
              onChange={(taskId) => addDep(taskId, selectedType)}
              placeholder="+ Öncül görev seçin..."
              searchPlaceholder="Görev adı, WBS veya etiketle ara"
              emptyText="Eklenebilecek başka öncül görev yok."
              maxVisible={60}
              compact
            />
          </div>
        </div>
      ) : (
        <div className="col" style={{ gap: 8 }}>
          <div className="rel-direction-note">
            <Icons.Info size={12} />
            <span>
              Ardıl bağlantıları da diğer değişikliklerle birlikte Kaydet ile uygulanır.
            </span>
          </div>
          {successors.length === 0 && (
            <div className="rel-empty">Bu görevin ardılı yok. Aşağıdan ekleyebilirsiniz.</div>
          )}
          {successors.map(({ task: successor, dependency }) => (
            <div key={successor.id} className="rel-item">
              {renderRelationFields(
                dependency,
                (patch) => updateSuccessor(successor.id, patch),
                () => removeSuccessor(successor.id),
                { label: successor.task, color: projectColorVar(successor.proje) }
              )}
            </div>
          ))}

          <div className="rel-add-row">
            <select className="input" value={successorType} onChange={(e) => setSuccessorType(e.target.value)} aria-label="Eklenecek ardıl ilişki türü">
              {Object.values(REL_TYPES).map((rt) => <option key={rt.code} value={rt.code}>{rt.code}</option>)}
            </select>
            <SearchableSelect
              value=""
              options={successorOptions}
              onChange={addSuccessor}
              placeholder="+ Ardıl görev seçin..."
              searchPlaceholder="Görev adı, WBS veya etiketle ara"
              emptyText="Eklenebilecek başka ardıl görev yok."
              maxVisible={60}
              compact
            />
          </div>
        </div>
      )}

      {linkError && (
        <div className="muted" style={{ fontSize: 11.5, color: 'var(--status-overdue-ink)' }}>{linkError}</div>
      )}
    </div>
  );
}

function DateField({
  label,
  value,
  onChange,
  accent,
  nullable = false,
  allowEmpty = nullable,
  disabled = false,
  minDate = '',
  maxDate = ''
}) {
  return (
    <div className="col" style={{ gap: 6 }}>
      <div className="label">{label}</div>
      <DateInput
        value={value || ''}
        onChange={(next) => onChange(nullable && !next ? null : next)}
        allowEmpty={allowEmpty}
        disabled={disabled}
        minDate={minDate || ''}
        maxDate={maxDate || ''}
        style={accent ? { '--date-field-accent': accent } : undefined}
      />
    </div>
  );
}

/**
 * Aç/kapa anahtarı: etiket, açıklama ve erişilebilir `switch` rolü.
 *
 * Denetimin TAMAMI tek bir düğmedir. Anahtar bir `<label>` içine alındığında
 * etiket, tıklamayı içerdiği düğmeye İKİNCİ kez iletiyor; iki olay arasında
 * React yeniden çizdiği için ikinci çağrı değeri geri alıyor ve anahtar hiç
 * kaydedilmiyordu.
 */
function ToggleField({ label, description, icon, checked, onChange, disabled = false }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      className={`toggle-field${checked ? ' is-on' : ''}${disabled ? ' is-disabled' : ''}`}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      <span className="toggle-switch" aria-hidden="true"><span className="toggle-knob" /></span>
      <span className="toggle-field-text">
        <strong>{icon}{label}</strong>
        {description && <small>{description}</small>}
      </span>
    </button>
  );
}

function ReadOnlyField({ label, value }) {
  return (
    <div className="col" style={{ gap: 6 }}>
      <div className="label">{label}</div>
      <div className="input tabular" style={{ background: 'var(--bg-elev-2)', color: 'var(--text-muted)' }}>{value}</div>
    </div>
  );
}
