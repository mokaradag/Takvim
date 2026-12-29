import { taskActivityRecordsets } from './taskActivitySql.mjs';
import { runObservabilityQuery } from './observabilitySql.mjs';
import { runAssignmentCoordinationQuery } from './assignmentCoordinationSql.mjs';
import { runAiCredentialQuery } from './aiCredentialSql.mjs';
import { runAiConversationQuery } from './aiConversationSql.mjs';
import { runAiToolQuery } from './aiToolSql.mjs';
import { serialize, deserialize } from 'node:v8';
/**
 * MERGEN Rota · uçtan uca testler için bellek içi SQL Server ikizi.
 *
 * Amaç, kalıcılaştırma zincirinin GERÇEK kodunu (rota gövdesi → sıralı/sertleştirilmiş
 * depo sarmalayıcıları → `sqlAppRepository` → SQL) çalıştırmak. Bu yüzden ikiz,
 * `mssql` sürücüsünün yalnızca kullanılan yüzeyini taklit eder:
 *   - `new driver.ConnectionPool(config).connect()` → havuz
 *   - `pool.request().input(...).query(sql)` → `{ recordset, recordsets }`
 *   - `new driver.Transaction(pool)` → begin/commit/rollback
 *
 * Kritik davranış: GUID değerleri SQL Server gibi BÜYÜK HARF metin olarak
 * döndürülür ve karşılaştırmalar harf büyüklüğünden bağımsızdır. Kurumsal
 * kaynaktan gelen `...-F111-...` biçimli (RFC 4122 sürüm biti taşımayan)
 * kimlikler de aynen saklanır. Uygulamadaki büyük/küçük harf ve UUID deseni
 * hataları böylece testte görünür olur.
 */

function guid(value) {
  return value == null ? null : String(value).toUpperCase();
}

function sameGuid(left, right) {
  if (left == null || right == null) return left == null && right == null;
  return String(left).toUpperCase() === String(right).toUpperCase();
}

function isoDate(value) {
  return value == null || value === '' ? null : String(value).slice(0, 10);
}

let guidCounter = 0;
function newGuid() {
  guidCounter += 1;
  const hex = guidCounter.toString(16).padStart(12, '0');
  return `A0000000-0000-4000-8000-${hex}`.toUpperCase();
}

let versionCounter = 0;
function nextVersion() {
  versionCounter += 1;
  const buffer = Buffer.alloc(8);
  buffer.writeUInt32BE(versionCounter, 4);
  return buffer;
}

function legacyDeliveryActive(code) {
  return ['ABANDONED', 'DELIVERY_IN_PROGRESS'].includes(code) || code?.startsWith('ABANDONED:');
}

function sameVersion(left, right) {
  if (!Buffer.isBuffer(left) || !Buffer.isBuffer(right)) return false;
  return left.equals(right);
}

function result(recordsets) {
  const normalized = recordsets.map((rows) => rows || []);
  return {
    recordset: normalized[0] || [],
    recordsets: normalized,
    rowsAffected: normalized.map((rows) => rows.length)
  };
}

export function createFakeDatabase(seed = {}) {
  const tasks = (seed.tasks || []).map((task) => ({
    TaskId: guid(task.TaskId),
    ProjectId: guid(task.ProjectId),
    WbsId: guid(task.WbsId),
    CalendarId: guid(task.CalendarId),
    Title: task.Title,
    Description: task.Description ?? null,
    Keyword: task.Keyword ?? null,
    Status: task.Status || 'planned',
    Priority: task.Priority || 'normal',
    IsMilestone: task.IsMilestone ?? 0,
    PlannedStart: task.PlannedStart ?? null,
    PlannedFinish: task.PlannedFinish ?? null,
    PlannedDurationDays: task.PlannedDurationDays ?? null,
    TargetFinish: task.TargetFinish ?? null,
    ActualStart: task.ActualStart ?? null,
    ActualFinish: task.ActualFinish ?? null,
    RemainingDurationDays: task.RemainingDurationDays ?? null,
    Progress: task.Progress ?? null,
    PlannedHours: task.PlannedHours ?? null,
    ActualHours: task.ActualHours ?? null,
    Budget: task.Budget ?? null,
    Spent: task.Spent ?? null,
    RecurrenceRule: task.RecurrenceRule ?? null,
    RecurrenceParentTaskId: guid(task.RecurrenceParentTaskId),
    RecurrenceOccurrenceDate: task.RecurrenceOccurrenceDate ?? null,
    SortOrder: task.SortOrder ?? null,
    CreatedBySicil: task.CreatedBySicil ?? null,
    UpdatedBySicil: task.UpdatedBySicil ?? null,
    // Kayıt anları yalnızca tohumda verildiyse taşınır (dönem okumalarının sınamaları için); verilmeyen tohum eskisi gibi boştur.
    ...(task.CreatedAt != null ? { CreatedAt: task.CreatedAt } : {}), ...(task.UpdatedAt != null ? { UpdatedAt: task.UpdatedAt } : {}),
    RowVersion: nextVersion()
  }));
  return {
    projects: (seed.projects || []).map((project) => ({
      ProjectId: guid(project.ProjectId),
      SourceType: project.SourceType || 'MANUAL',
      ProjectCode: project.ProjectCode ?? null,
      ProjectName: project.ProjectName,
      ProjectTypeCode: project.ProjectTypeCode ?? null,
      ProjectTypeName: project.ProjectTypeName ?? null,
      LeadSicil: project.LeadSicil ?? null,
      DataDate: project.DataDate ?? null,
      ColorToken: project.ColorToken ?? 'blue',
      CalendarId: guid(project.CalendarId),
      IsActive: project.IsActive ?? 1,
      RowVersion: nextVersion()
    })),
    projectTags: (seed.projectTags || []).map((tag) => ({ ...tag, ProjectId: guid(tag.ProjectId) })),
    projectAccess: (seed.projectAccess || []).map((entry) => ({
      ProjectId: guid(entry.ProjectId),
      Sicil: entry.Sicil,
      AccessLevel: entry.AccessLevel || 'FULL',
      GrantSource: entry.GrantSource || 'OWNER',
      IsActive: entry.IsActive ?? 1
    })),
    wbs: (seed.wbs || []).map((node) => ({
      WbsId: guid(node.WbsId),
      ProjectId: guid(node.ProjectId),
      ParentWbsId: guid(node.ParentWbsId),
      Code: node.Code,
      Name: node.Name,
      SortOrder: node.SortOrder ?? null,
      SourceType: node.SourceType || 'MANUAL',
      SourceKey: node.SourceKey ?? null,
      OutlineCode: node.OutlineCode ?? null,
      WbsLevel: node.WbsLevel ?? null,
      StatusCode: node.StatusCode ?? null,
      ElementTypeCode: node.ElementTypeCode ?? null,
      RowVersion: nextVersion()
    })),
    tasks,
    taskAssignees: (seed.taskAssignees || []).map((entry) => ({
      TaskId: guid(entry.TaskId),
      Sicil: entry.Sicil,
      AssignedBySicil: entry.AssignedBySicil ?? null
    })),
    scheduleNotifications: [],
    // 0015 · atama koordinasyonu, zil bildirimi, posta kuyruğu ve varlık.
    taskAssignmentCoordinations: (seed.taskAssignmentCoordinations || []).map((entry) => ({
      ...entry,
      CoordinationId: guid(entry.CoordinationId || newGuid()),
      TaskId: guid(entry.TaskId),
      ProjectIdSnapshot: guid(entry.ProjectIdSnapshot),
      Mode: entry.Mode || 'REQUEST',
      Status: entry.Status || 'PENDING',
      OriginalAssigneeSicils: entry.OriginalAssigneeSicils ?? '',
      SuggestedAssigneeSicil: entry.SuggestedAssigneeSicil ?? null,
      DecisionBySicil: entry.DecisionBySicil ?? null,
      DecisionMessage: entry.DecisionMessage ?? null,
      CreatedAt: entry.CreatedAt || new Date().toISOString(),
      DecidedAt: entry.DecidedAt ?? null,
      RowVersion: nextVersion()
    })),
    assignmentCoordinationRecipients: (seed.assignmentCoordinationRecipients || []).map((entry) => ({
      ...entry,
      CoordinationId: guid(entry.CoordinationId),
      Sicil: Number(entry.Sicil),
      RecipientRole: entry.RecipientRole || 'MANAGER',
      ReadVersion: entry.ReadVersion ?? null,
      DismissedVersion: entry.DismissedVersion ?? null
    })),
    taskNotifications: (seed.taskNotifications || []).map((entry) => ({
      ...entry,
      NotificationId: guid(entry.NotificationId || newGuid()),
      TaskId: guid(entry.TaskId),
      ReadAt: entry.ReadAt ?? null,
      DismissedAt: entry.DismissedAt ?? null,
      TaskCount: entry.TaskCount ?? 1,
      OccurredAt: entry.OccurredAt || new Date().toISOString(),
      RowVersion: nextVersion()
    })),
    taskMailOutbox: (seed.taskMailOutbox || []).map((entry, index) => ({
      ...entry,
      MailId: entry.MailId ?? index + 1,
      TaskId: guid(entry.TaskId),
      Status: entry.Status || 'PENDING',
      AttemptCount: entry.AttemptCount ?? 0,
      NextAttemptAt: entry.NextAttemptAt || new Date(0).toISOString(),
      LeaseExpiresAt: entry.LeaseExpiresAt ?? null,
      CreatedAt: entry.CreatedAt || new Date().toISOString(),
      UpdatedAt: entry.UpdatedAt || new Date().toISOString(),
      SentAt: entry.SentAt ?? null
    })),
    userPresence: (seed.userPresence || []).map((entry) => ({
      Sicil: Number(entry.Sicil),
      FirstSeenAt: entry.FirstSeenAt || new Date().toISOString(),
      SessionStartedAt: entry.SessionStartedAt || entry.FirstSeenAt || new Date().toISOString(),
      LastSeenAt: entry.LastSeenAt || new Date().toISOString()
    })),
    assignmentCoordinationSchemaMissing: seed.assignmentCoordinationSchemaMissing === true,
    taskScheduleChangeRequests: (seed.taskScheduleChangeRequests || []).map((entry) => ({
      RequestId: guid(entry.RequestId || newGuid()),
      TaskId: guid(entry.TaskId),
      TaskTitleSnapshot: entry.TaskTitleSnapshot || tasks.find((task) => sameGuid(task.TaskId, entry.TaskId))?.Title || '',
      ProjectIdSnapshot: entry.ProjectIdSnapshot || tasks.find((task) => sameGuid(task.TaskId, entry.TaskId))?.ProjectId || null,
      ProjectNameSnapshot: entry.ProjectNameSnapshot || '',
      ProjectCodeSnapshot: entry.ProjectCodeSnapshot || '',
      RequesterSicil: entry.RequesterSicil,
      DecisionOwnerSicil: entry.DecisionOwnerSicil,
      OriginalPlannedStart: nullableDate(entry.OriginalPlannedStart),
      ProposedPlannedStart: nullableDate(entry.ProposedPlannedStart),
      OriginalPlannedFinish: nullableDate(entry.OriginalPlannedFinish),
      ProposedPlannedFinish: nullableDate(entry.ProposedPlannedFinish),
      OriginalTargetFinish: nullableDate(entry.OriginalTargetFinish),
      ProposedTargetFinish: nullableDate(entry.ProposedTargetFinish),
      RequesterMessage: entry.RequesterMessage ?? null,
      Status: entry.Status || 'PENDING',
      CreatedAgainstTaskVersion: entry.CreatedAgainstTaskVersion
        || tasks.find((task) => sameGuid(task.TaskId, entry.TaskId))?.RowVersion
        || nextVersion(),
      CreatedAt: entry.CreatedAt || new Date().toISOString(),
      DecidedAt: entry.DecidedAt || null,
      DecisionBySicil: entry.DecisionBySicil ?? null,
      DecisionMessage: entry.DecisionMessage ?? null,
      RowVersion: nextVersion()
    })),
    taskDependencies: (seed.taskDependencies || []).map((entry) => ({
      TaskDependencyId: guid(entry.TaskDependencyId || newGuid()),
      ProjectId: guid(entry.ProjectId),
      TaskId: guid(entry.TaskId),
      PredecessorTaskId: guid(entry.PredecessorTaskId),
      DependencyType: entry.DependencyType || 'FS',
      LagDays: entry.LagDays ?? 0,
      LagValue: entry.LagValue ?? null,
      LagUnit: entry.LagUnit ?? null,
      // Kayıt anları yalnızca tohumda verildiyse taşınır (kesit sonrası bağımlılık sınamaları için).
      ...(entry.CreatedAt != null ? { CreatedAt: entry.CreatedAt } : {}),
      ...(entry.UpdatedAt != null ? { UpdatedAt: entry.UpdatedAt } : {})
    })),
    baselines: seed.baselines || [],
    taskBaselineSnapshots: seed.taskBaselineSnapshots || [],
    calendars: (seed.calendars || []).map((calendar) => ({
      CalendarId: guid(calendar.CalendarId),
      Name: calendar.Name,
      TimeZone: calendar.TimeZone || 'Europe/Istanbul',
      IsDefault: calendar.IsDefault ?? 0,
      IsActive: calendar.IsActive ?? 1,
      WorkingDays: calendar.WorkingDays || [1, 2, 3, 4, 5],
      Holidays: calendar.Holidays || []
    })),
    auditLog: seed.auditLog || [],
    // Gözlemlenebilirlik tabloları (bkz. observabilitySql.mjs). Testler
    // doğrudan satır ekleyebilsin diye ikiz kurulurken hazırlanır.
    observabilitySchemaMissing: seed.observabilitySchemaMissing === true,
    telemetryOperationSamples: seed.telemetryOperationSamples || [],
    telemetryGaugeSamples: seed.telemetryGaugeSamples || [],
    operationalEvents: seed.operationalEvents || [],
    operationalAlerts: seed.operationalAlerts || [],
    // Kişisel yapay zekâ anahtarları (0016). Dizi baştan açılır: işlem anlık
    // görüntüsü ilk kayıttan önce alınsa da tabloyu kapsar ve geri alınır.
    aiUserCredentials: seed.aiUserCredentials || [],
    // Rota AI konuşma geçmişi (0017); işlem anlık görüntüsüne baştan girer.
    aiConversations: seed.aiConversations || [],
    aiConversationMessages: seed.aiConversationMessages || [],
    aiConversationSchemaMissing: seed.aiConversationSchemaMissing === true,
    // Rota AI yanıt kanıtları (0018); yoksa kanıt yolu kapalıdır.
    aiMessageEvidence: seed.aiMessageEvidence || [],
    aiEvidenceSchemaMissing: seed.aiEvidenceSchemaMissing === true,
    people: seed.people || [],
    systemAdminSicils: seed.systemAdminSicils || [],
    corporateProjects: seed.corporateProjects || (seed.projects || []).filter((row) => row.SourceType === 'CORPORATE').map((row) => ({
      ProjectCode: row.ProjectCode, ProjectName: row.ProjectName, ProjectTypeCode: row.ProjectTypeCode, ProjectTypeName: row.ProjectTypeName
    })),
    corporateProjectAccess: seed.corporateProjectAccess || [],
    executiveScope: seed.executiveScope || [],
    corporateWbsRows: seed.corporateWbsRows || [],
    // Uçtan uca başarım savlarının kanıtı: her deyim ve her işlem yalıtım
    // düzeyi kaydedilir; testler kaç kez birleştirme yapıldığını sayabilir.
    creationAllocations: seed.creationAllocations || [],
    creationAllocationSchema: seed.creationAllocationSchema ?? true,
    statements: [],
    transactions: [],
    corporateWbsSyncState: (seed.corporateWbsSyncState || []).map((entry) => ({
      ProjectCode: String(entry.ProjectCode || '').toUpperCase(),
      ContentHash: entry.ContentHash,
      NodeCount: entry.NodeCount ?? 0,
      SyncedBySicil: entry.SyncedBySicil ?? null,
      // Eşitleme ANI korunur: düşürülürse "bayat eşitleme" sağlık davranışı
      // hiçbir testte sınanamaz, ikiz her zaman taze bir damga uydururdu.
      SyncedAt: entry.SyncedAt ?? null
    })),
    // Kurumsal kullanıcı dizini (DC01_userr). MERGEN Rota tarafından
    // OLUŞTURULMAZ; yalnızca okunur.
    corporateUsers: (seed.corporateUsers || []).map((entry) => ({
      Name: entry.Name,
      EmailAddress: entry.EmailAddress ?? null
    })),
    // Hatırlatma yapılandırması ve KALICI gönderim geçmişi.
    reminderSettings: seed.reminderSettings === null
      ? null
      : (seed.reminderSettings ? { RowVersion: nextVersion(), ...seed.reminderSettings } : undefined),
    reminderConsolidationReady: Boolean(seed.reminderConsolidationReady ?? seed.reminderSettings?.ConsolidationReady),
    reminderMessages: (seed.reminderMessages || []).map((entry) => ({ ...entry })),
    nextTaskReminderLogId: (seed.taskReminderLog?.length ?? 0) + 1,
    taskReminderLog: (seed.taskReminderLog || []).map((entry, index) => ({
      TaskReminderLogId: index + 1,
      TaskId: guid(entry.TaskId),
      ProjectId: guid(entry.ProjectId),
      ReminderKind: entry.ReminderKind || 'AUTOMATIC',
      SlotKey: entry.SlotKey,
      Status: entry.Status || 'SENT',
      RecipientCount: entry.RecipientCount ?? 0,
      RecipientDigest: entry.RecipientDigest ?? null,
      ReminderMessageId: entry.ReminderMessageId ?? null,
      FailureCode: entry.FailureCode ?? null,
      RequestedBySicil: entry.RequestedBySicil ?? null,
      CreatedAt: entry.CreatedAt || new Date().toISOString(),
      CompletedAt: entry.CompletedAt || null
    })),
    // Görev + Sicil Outlook takvim abonelikleri ve dayanıklı gönderim kuyruğu.
    taskOutlookSubscriptions: (seed.taskOutlookSubscriptions || []).map((entry, index) => ({
      SubscriptionId: index + 1,
      TaskId: guid(entry.TaskId),
      ProjectId: guid(entry.ProjectId),
      UserSicil: Number(entry.UserSicil),
      CalendarUid: entry.CalendarUid,
      CancelRequested: entry.CancelRequested ?? 0,
      ForceResend: entry.ForceResend ?? 0,
      DeliveryMayHaveEscaped: entry.DeliveryMayHaveEscaped ?? 0,
      LastValidatedAt: entry.LastValidatedAt ?? null,
      CompletionSuspended: entry.CompletionSuspended ?? 0,
      CompletionDate: entry.CompletionDate ?? null,
      LastCancellationReason: entry.LastCancellationReason ?? null,
      DeliveredMethod: entry.DeliveredMethod ?? (entry.DeliveredSequence == null ? null : entry.IsActive === 0 ? 'CANCEL' : 'REQUEST'),
      PendingDate: entry.PendingDate ?? null,
      Sequence: entry.Sequence ?? 0,
      IsActive: entry.IsActive ?? 1,
      QueueSeq: entry.QueueSeq ?? 1,
      PendingMethod: entry.PendingMethod ?? null,
      PendingSequence: entry.PendingSequence ?? null,
      PendingPayloadHash: entry.PendingPayloadHash ?? null,
      DeliveredSequence: entry.DeliveredSequence ?? null,
      DeliveredPayloadHash: entry.DeliveredPayloadHash ?? null,
      DeliveredSummary: entry.DeliveredSummary ?? null,
      DeliveredDate: entry.DeliveredDate ?? null,
      AttemptCount: entry.AttemptCount ?? 0,
      NextAttemptAt: entry.NextAttemptAt ?? null,
      InFlightSince: entry.InFlightSince ?? null,
      LeaseToken: entry.LeaseToken ?? null,
      LeaseExpiresAt: entry.LeaseExpiresAt ?? null,
      CalendarAttendee: entry.CalendarAttendee ?? null,
      CalendarOrganizer: entry.CalendarOrganizer ?? null,
      LastDeliveredAt: entry.LastDeliveredAt ?? null,
      LastFailureCode: entry.LastFailureCode ?? null,
      CreatedBySicil: entry.CreatedBySicil ?? null,
      CreatedAt: entry.CreatedAt || new Date().toISOString(),
      UpdatedAt: entry.UpdatedAt || new Date().toISOString()
    })),
    // `outlookSchemaMissing: true` ile 0010 göçü çalıştırılmamış bir kurulum
    // taklit edilir.
    outlookSchemaMissing: Boolean(seed.outlookSchemaMissing),
    // `reminderSchemaMissing: true` ile 0005 göçü çalıştırılmamış bir kurulum
    // taklit edilir.
    reminderSchemaMissing: Boolean(seed.reminderSchemaMissing),
    // `scheduleChangeSchemaMissing: true`, 0007 öncesi kurulumu taklit eder.
    scheduleChangeSchemaMissing: Boolean(seed.scheduleChangeSchemaMissing)
  };
}

function projectById(db, value) {
  return db.projects.find((project) => sameGuid(project.ProjectId, value)) || null;
}
function wbsById(db, value) {
  return db.wbs.find((node) => sameGuid(node.WbsId, value)) || null;
}
function taskById(db, value) {
  return db.tasks.find((task) => sameGuid(task.TaskId, value)) || null;
}

function throwIfScheduleChangeSchemaMissing(db) {
  if (!db.scheduleChangeSchemaMissing) return;
  const error = new Error("Invalid object name 'dbo.MR_TaskScheduleChangeRequests'.");
  error.number = 208;
  throw error;
}

function calendarDates(calendar) {
  const days = [...calendar.WorkingDays].sort((a, b) => a - b);
  const holidays = [...calendar.Holidays].sort((a, b) => a.date.localeCompare(b.date));
  const rows = [
    ...days.map((Weekday) => ({ Weekday, HolidayDate: null, HolidayName: null, ShortName: null })),
    ...holidays.map(({ date, name, short }) => ({ Weekday: null, HolidayDate: date, HolidayName: name, ShortName: short ?? null }))
  ];
  if (!rows.length) rows.push({ Weekday: null, HolidayDate: null, HolidayName: null, ShortName: null });
  return rows.map((row) => ({ Name: calendar.Name, TimeZone: calendar.TimeZone, ...row }));
}

function calendarRows(db) {
  const firstDay = (calendar) => calendar.WorkingDays.length ? Math.min(...calendar.WorkingDays) : -1;
  const firstHoliday = (calendar) => calendar.Holidays.map((holiday) => holiday.date).sort()[0] || '';
  return db.calendars.filter((entry) => entry.IsActive)
    .sort((a, b) => a.Name.localeCompare(b.Name) || firstDay(a) - firstDay(b)
      || firstHoliday(a).localeCompare(firstHoliday(b)) || a.CalendarId.localeCompare(b.CalendarId))
    .flatMap((calendar) => calendarDates(calendar).map((row) => ({ CalendarId: calendar.CalendarId, ...row })));
}

/** Görev, kullanıcıya ya da astlarından birine atanmış mı? */
function visibleAssignee(db, taskId, sicil) {
  return db.taskAssignees.some((entry) => sameGuid(entry.TaskId, taskId)
    && (entry.Sicil === sicil
      || db.executiveScope.some((scope) => scope.ManagerSicil === sicil && scope.EmployeeSicil === entry.Sicil)));
}

/** Görev doğrudan kullanıcıya atanmış mı? Yönetici kapsamını genişletmez. */
function directAssignee(db, taskId, sicil) {
  return db.taskAssignees.some((entry) => sameGuid(entry.TaskId, taskId) && entry.Sicil === sicil);
}

/** Mutasyon görev künyesinde üretim sorgusuyla aynı dar kişi kapsamını uygular. */
function creatorIdentityVisible(db, task, sicil, { hasFullScope = false, canAssignAllCorporate = false } = {}) {
  if (task?.CreatedBySicil == null) return false;
  const project = projectById(db, task.ProjectId);
  if (hasFullScope || Number(task.CreatedBySicil) === Number(sicil)
    || directAssignee(db, task.TaskId, sicil)
    || Number(project?.LeadSicil) === Number(task.CreatedBySicil)) return true;
  if (canAssignAllCorporate && db.executiveScope.some((scope) => scope.ManagerSicil === sicil
    && scope.EmployeeSicil === task.CreatedBySicil)) return true;
  return db.taskAssignees.some((assignment) => assignment.Sicil === task.CreatedBySicil
    && db.tasks.some((candidate) => sameGuid(candidate.TaskId, assignment.TaskId)
      && db.projectAccess.some((grant) => grant.IsActive && grant.Sicil === sicil
        && grant.AccessLevel === 'READ' && sameGuid(grant.ProjectId, candidate.ProjectId))));
}

function taskAssigneeIdentityVisible(db, task, project, assigneeSicil, sicil, isAdmin) {
  const broadVisibility = isAdmin
    || (project.SourceType === 'MANUAL' && project.LeadSicil === sicil)
    || (project.SourceType === 'CORPORATE' && db.corporateProjectAccess.some((row) => row.Sicil === sicil
      && String(row.ProjectCode).toUpperCase() === String(project.ProjectCode || '').toUpperCase()))
    || db.projectAccess.some((row) => row.IsActive && row.Sicil === sicil
      && ['FULL', 'READ'].includes(row.AccessLevel) && sameGuid(row.ProjectId, task.ProjectId));
  return broadVisibility || assigneeSicil === sicil
    || (task.CreatedBySicil != null && Number(task.CreatedBySicil) === Number(sicil))
    || db.executiveScope.some((scope) => scope.ManagerSicil === sicil && scope.EmployeeSicil === assigneeSicil);
}

function taskScopedAssigneeRows(db, taskIds, sicil, isAdmin, { exposeTaskScopedAvatar = false } = {}) {
  // Üretim sorgusu ORDER BY ta.TaskId, ta.Sicil uygular.
  const ordered = [...db.taskAssignees].sort((left, right) =>
    String(left.TaskId).localeCompare(String(right.TaskId)) || Number(left.Sicil) - Number(right.Sicil));
  return ordered.flatMap((entry) => {
    if (!taskIds.has(String(entry.TaskId).toUpperCase())) return [];
    const task = db.tasks.find((row) => sameGuid(row.TaskId, entry.TaskId));
    const project = task ? projectById(db, task.ProjectId) : null;
    if (!task || !project?.IsActive) return [];
    const identityVisible = taskAssigneeIdentityVisible(db, task, project, entry.Sicil, sicil, isAdmin);
    const currentUserAssigned = db.taskAssignees.some((assignment) => sameGuid(assignment.TaskId, task.TaskId)
      && assignment.Sicil === sicil);
    if (!identityVisible && !currentUserAssigned) return [];
    const person = db.people.find((candidate) => candidate.Sicil === entry.Sicil);
    const displayName = String(person?.DisplayName || '').trim();
    return [{
      TaskId: entry.TaskId,
      Sicil: identityVisible ? entry.Sicil : null,
      AvatarEmployeeNo: displayName && (identityVisible || exposeTaskScopedAvatar) ? entry.Sicil : null,
      DisplayName: displayName || (identityVisible ? String(entry.Sicil) : null)
    }];
  });
}

function disclosureAllowed(db, row, params) {
  if (params.disclosureAdmin == null) return true;
  const task = taskById(db, row.TaskId);
  if (!task || !projectById(db, task.ProjectId)?.IsActive) return false;
  return params.disclosureAdmin === 1 || String(params.disclosureProjects || '').split(',').some((id) => sameGuid(id, task.ProjectId))
    || String(params.disclosureTasks || '').split(',').some((id) => sameGuid(id, task.TaskId));
}

function scheduleRequestRows(db, sicil, requestId = null) {
  const rows = db.taskScheduleChangeRequests
    .filter((entry) => (!requestId || sameGuid(entry.RequestId, requestId))
      && (Number(entry.RequesterSicil) === Number(sicil)
        || Number(entry.DecisionOwnerSicil) === Number(sicil)))
    .flatMap((entry) => {
      const task = taskById(db, entry.TaskId);
      const project = task ? projectById(db, task.ProjectId) : null;
      const requester = db.people.find((person) => Number(person.Sicil) === Number(entry.RequesterSicil));
      const owner = db.people.find((person) => Number(person.Sicil) === Number(entry.DecisionOwnerSicil));
      return [{
        ...entry,
        TaskTitle: entry.TaskTitleSnapshot || task?.Title || '',
        ProjectId: entry.ProjectIdSnapshot || task?.ProjectId || null,
        ProjectName: entry.ProjectNameSnapshot || project?.ProjectName || '',
        ProjectCode: entry.ProjectCodeSnapshot || project?.ProjectCode || '',
        TaskAvailable: Boolean(task && project?.IsActive),
        LiveProjectId: task?.ProjectId ?? null,
        IsUnread: !sameVersion(db.scheduleNotifications.find((n) => sameGuid(n.RequestId, entry.RequestId) && n.Sicil === sicil)?.ReadVersion, entry.RowVersion),
        RequesterName: requester?.DisplayName ?? null,
        DecisionOwnerName: owner?.DisplayName ?? null
      }];
    })
    .sort((left, right) => {
      const pending = Number(right.Status === 'PENDING' && right.DecisionOwnerSicil === sicil) - Number(left.Status === 'PENDING' && left.DecisionOwnerSicil === sicil);
      return pending
        || String(right.DecidedAt || right.CreatedAt).localeCompare(String(left.DecidedAt || left.CreatedAt))
        || String(right.RequestId).localeCompare(String(left.RequestId));
    });
  return rows;
}

function snapshotRecordsets(db, sicil, isAdmin, canAssignAllCorporate = false) {
  const visible = new Map();
  if (isAdmin) {
    for (const project of db.projects.filter((entry) => entry.IsActive)) {
      visible.set(project.ProjectId, 'FULL');
    }
  } else {
    for (const project of db.projects.filter((entry) => entry.IsActive)) {
      const corporateAccess = project.SourceType === 'CORPORATE' && db.corporateProjectAccess
        .some((entry) => entry.Sicil === sicil && String(entry.ProjectCode).toUpperCase() === String(project.ProjectCode || '').toUpperCase());
      const grant = db.projectAccess.find((entry) => entry.IsActive && entry.Sicil === sicil && sameGuid(entry.ProjectId, project.ProjectId));
      // Kendi görevi ya da astının görevi bulunan proje KISMİ görünür olur;
      // gerçek sorgu da aynı üç kaynağın birleşimini kullanır.
      const scopedTask = db.tasks.some((task) => sameGuid(task.ProjectId, project.ProjectId)
        && (visibleAssignee(db, task.TaskId, sicil) || Number(task.CreatedBySicil) === Number(sicil)));
      const manualLead = project.SourceType === 'MANUAL' && project.LeadSicil === sicil;
      if (corporateAccess || manualLead || grant?.AccessLevel === 'FULL') visible.set(project.ProjectId, 'FULL');
      else if (grant?.AccessLevel === 'READ' || scopedTask) visible.set(project.ProjectId, 'PARTIAL');
    }
  }

  const projects = db.projects
    .filter((project) => project.IsActive && visible.has(project.ProjectId))
    .map((project) => ({ ...project, AccessLevel: visible.get(project.ProjectId) }))
    .sort((left, right) => String(left.ProjectName).localeCompare(String(right.ProjectName)));

  const tags = db.projectTags.filter((tag) => visible.has(guid(tag.ProjectId)));
  const requiredPartialWbs = new Set();
  const creatorCatalogProjects = new Set(db.tasks
    .filter((task) => Number(task.CreatedBySicil) === Number(sicil) || directAssignee(db, task.TaskId, sicil))
    .map((task) => guid(task.ProjectId)));
  for (const task of db.tasks.filter((entry) => visible.get(guid(entry.ProjectId)) === 'PARTIAL'
    && (visibleAssignee(db, entry.TaskId, sicil) || Number(entry.CreatedBySicil) === Number(sicil)))) {
    let node = wbsById(db, task.WbsId);
    while (node && !requiredPartialWbs.has(guid(node.WbsId))) {
      requiredPartialWbs.add(guid(node.WbsId));
      node = node.ParentWbsId ? wbsById(db, node.ParentWbsId) : null;
    }
  }
  const wbs = db.wbs
    .filter((node) => visible.has(guid(node.ProjectId)) && (visible.get(guid(node.ProjectId)) === 'FULL'
      || db.projectAccess.some((grant) => grant.IsActive && grant.Sicil === sicil
        && grant.AccessLevel === 'READ' && sameGuid(grant.ProjectId, node.ProjectId))
      || creatorCatalogProjects.has(guid(node.ProjectId))
      || requiredPartialWbs.has(guid(node.WbsId))))
    .sort((left, right) => (left.SortOrder ?? 0) - (right.SortOrder ?? 0) || String(left.Code).localeCompare(String(right.Code)));
  // KISMİ projelerde yalnızca kendi/astının görevleri döner.
  const tasks = db.tasks
    .filter((task) => {
      const level = visible.get(guid(task.ProjectId));
      if (!level) return false;
      if (level === 'FULL') return true;
      const readGranted = db.projectAccess.some((entry) => entry.IsActive
        && entry.Sicil === sicil
        && entry.AccessLevel === 'READ'
        && sameGuid(entry.ProjectId, task.ProjectId));
      return readGranted || visibleAssignee(db, task.TaskId, sicil) || Number(task.CreatedBySicil) === Number(sicil);
    })
    .map((task) => {
      const accessLevel = visible.get(guid(task.ProjectId));
      const readGranted = db.projectAccess.some((entry) => entry.IsActive
        && entry.Sicil === sicil
        && entry.AccessLevel === 'READ'
        && sameGuid(entry.ProjectId, task.ProjectId));
      const identityVisible = accessLevel === 'FULL' || readGranted
        || Number(task.CreatedBySicil) === Number(sicil) || directAssignee(db, task.TaskId, sicil);
      const creator = identityVisible
        ? db.people.find((person) => Number(person.Sicil) === Number(task.CreatedBySicil))
        : null;
      return {
        ...task,
        AccessLevel: accessLevel,
        // YETKİLİ sorumlu sayısı: görünen satırlarla farkı, gizlenmiş bir eş
        // sorumlu olduğunu söyler (kimlik taşımaz).
        AssigneeCount: db.taskAssignees.filter((entry) => sameGuid(entry.TaskId, task.TaskId)).length,
        IsCurrentUserAssignee: db.taskAssignees.some((entry) => sameGuid(entry.TaskId, task.TaskId) && entry.Sicil === sicil),
        IsCurrentUserCreator: Number(task.CreatedBySicil) === Number(sicil),
        VisibleCreatedBySicil: identityVisible ? task.CreatedBySicil : null,
        CreatedByName: creator?.DisplayName || null
      };
    });
  // Sorumlu satırları da süzülür: KISMİ projede yalnızca kullanıcının kendisi
  // ve kapsamındaki çalışanlar görünür. Süzgeç olmadan kapsam dışı eş sorumlu
  // istemciye sızıyor ve panelin salt okunur açılma kuralı sınanamıyordu.
  const assignees = db.taskAssignees.filter((entry) => {
    const task = tasks.find((row) => sameGuid(row.TaskId, entry.TaskId));
    if (!task) return false;
    if (task.AccessLevel === 'FULL') return true;
    const readGranted = db.projectAccess.some((grant) => grant.IsActive
      && grant.Sicil === sicil
      && grant.AccessLevel === 'READ'
      && sameGuid(grant.ProjectId, task.ProjectId));
    if (readGranted) return true;
    return Number(task.CreatedBySicil) === Number(sicil) || entry.Sicil === sicil
      || db.executiveScope.some((scope) => scope.ManagerSicil === sicil && scope.EmployeeSicil === entry.Sicil);
  });
  const dependencies = db.taskDependencies.filter((entry) => visible.get(guid(entry.ProjectId)) === 'FULL');
  const hasFullScope = isAdmin || [...visible.values()].includes('FULL');
  const people = db.people
    .filter((person) => hasFullScope
      || person.Sicil === sicil
      || (canAssignAllCorporate && db.executiveScope.some((scope) => scope.ManagerSicil === sicil
        && scope.EmployeeSicil === person.Sicil))
      || projects.some((project) => project.LeadSicil === person.Sicil)
      || db.taskAssignees.some((assignment) => assignment.Sicil === person.Sicil
        && tasks.some((task) => sameGuid(task.TaskId, assignment.TaskId)
          && (db.projectAccess.some((grant) => grant.IsActive && grant.Sicil === sicil
            && grant.AccessLevel === 'READ' && sameGuid(grant.ProjectId, task.ProjectId))
            || assignment.Sicil === sicil
            || db.executiveScope.some((scope) => scope.ManagerSicil === sicil
              && scope.EmployeeSicil === assignment.Sicil)))))
    .map((person) => ({ ...person }))
    .sort((left, right) => String(left.DisplayName || left.Sicil).localeCompare(String(right.DisplayName || right.Sicil), 'tr'));

  // Görev ATAMA kapsamı: seçilebilir kurumsal projeler. Görünür proje/görev
  // kümesine hiçbir şey eklemez.
  const assignable = canAssignAllCorporate
    ? db.projects
      .filter((project) => project.IsActive && project.SourceType === 'CORPORATE')
      .map((project) => ({
        ProjectId: project.ProjectId,
        ProjectCode: project.ProjectCode,
        ProjectName: project.ProjectName,
        ProjectTypeCode: project.ProjectTypeCode ?? null,
        ProjectTypeName: project.ProjectTypeName ?? null,
        ColorToken: project.ColorToken ?? null,
        CalendarId: project.CalendarId ?? null,
        RootWbsId: db.wbs.find((node) => sameGuid(node.ProjectId, project.ProjectId) && node.ParentWbsId == null)?.WbsId ?? null
      }))
      .sort((left, right) => String(left.ProjectCode || '').localeCompare(String(right.ProjectCode || '')))
    : [];

  // Atama kapsamındaki çalışanlar: seçiciler bu kümeyle sınırlanır.
  const scopeRows = canAssignAllCorporate ? db.executiveScope.filter((entry) => entry.ManagerSicil === sicil) : [];
  const assignmentScope = [...new Set(scopeRows.map((entry) => Number(entry.EmployeeSicil)))].sort((left, right) => left - right).map((EmployeeSicil) => {
    const levels = scopeRows.filter((entry) => Number(entry.EmployeeSicil) === EmployeeSicil).map((entry) => entry.ScopeType || 'UNIT');
    return { EmployeeSicil, IsDirectorate: levels.includes('DIRECTORATE'), IsDepartment: levels.includes('DEPARTMENT'), IsUnit: levels.includes('UNIT') };
  });

  return [
    projects,
    tags,
    wbs,
    tasks,
    assignees,
    dependencies,
    db.baselines.filter((row) => visible.get(guid(row.ProjectId)) === 'FULL'),
    db.taskBaselineSnapshots.filter((row) => db.baselines.some((baseline) => sameGuid(baseline.BaselineId, row.BaselineId)
      && visible.get(guid(baseline.ProjectId)) === 'FULL')),
    calendarRows(db),
    people,
    assignable,
    assignmentScope
  ];
}

function authorizationRecordsets(db, sicil) {
  const person = db.people.find((entry) => entry.Sicil === sicil) || null;
  const isAdmin = db.systemAdminSicils.includes(sicil);
  const isExecutive = db.executiveScope.some((entry) => entry.ManagerSicil === sicil);
  const grants = [];

  if (isAdmin) {
    for (const project of db.projects.filter((entry) => entry.IsActive)) {
      grants.push({ ProjectId: project.ProjectId, AccessLevel: 'FULL', Reason: 'SYSTEM_ADMIN' });
    }
  }
  for (const project of db.projects.filter((entry) => entry.IsActive && entry.SourceType === 'CORPORATE')) {
    const hasRole = db.corporateProjectAccess.some((entry) => entry.Sicil === sicil
      && String(entry.ProjectCode).toUpperCase() === String(project.ProjectCode || '').toUpperCase());
    if (hasRole) grants.push({ ProjectId: project.ProjectId, AccessLevel: 'FULL', Reason: 'CORPORATE_PROJECT_ROLE' });
  }
  for (const project of db.projects.filter((entry) => entry.IsActive
    && entry.SourceType === 'MANUAL' && entry.LeadSicil === sicil)) {
    grants.push({ ProjectId: project.ProjectId, AccessLevel: 'FULL', Reason: 'MANUAL_PROJECT_LEAD' });
  }
  for (const entry of db.projectAccess.filter((row) => row.IsActive && row.Sicil === sicil)) {
    const project = projectById(db, entry.ProjectId);
    if (!project?.IsActive) continue;
    grants.push({
      ProjectId: entry.ProjectId,
      AccessLevel: entry.AccessLevel,
      Reason: entry.GrantSource === 'OWNER' ? 'MANUAL_OWNER' : 'MANUAL_GRANT'
    });
  }

  // Gerçek sorguyla aynı neden: kendi ataması ASSIGNEE, astın ataması EXECUTIVE_SCOPE.
  const partialTasks = db.taskAssignees
    .filter((entry) => entry.Sicil === sicil || db.executiveScope.some((scope) => scope.ManagerSicil === sicil && scope.EmployeeSicil === entry.Sicil))
    .map((entry) => {
      const task = taskById(db, entry.TaskId);
      return task ? { ProjectId: task.ProjectId, TaskId: task.TaskId, Reason: entry.Sicil === sicil ? 'ASSIGNEE' : 'EXECUTIVE_SCOPE' } : null;
    })
    .filter(Boolean);

  for (const task of db.tasks.filter((entry) => Number(entry.CreatedBySicil) === Number(sicil))) {
    partialTasks.push({ ProjectId: task.ProjectId, TaskId: task.TaskId, Reason: 'TASK_CREATOR' });
  }

  return [
    person ? [person] : [],
    [{ IsSystemAdmin: isAdmin }],
    [{ IsExecutive: isExecutive }],
    grants,
    partialTasks.filter((row) => projectById(db, row.ProjectId)?.IsActive)
  ];
}

function synchronizeCorporateProjects(db, actorSicil) {
  const defaultCalendar = db.calendars.find((calendar) => calendar.IsDefault && calendar.IsActive);
  if (!defaultCalendar) throw new Error('An active default calendar is required before corporate project synchronization.');

  for (const source of db.corporateProjects) {
    const code = String(source.ProjectCode).toUpperCase();
    const existing = db.projects.find((project) => project.SourceType === 'CORPORATE'
      && String(project.ProjectCode || '').toUpperCase() === code);
    const manager = db.corporateProjectAccess
      .filter((entry) => String(entry.ProjectCode).toUpperCase() === code && entry.RoleCode === 'PROJECT_MANAGER')
      .map((entry) => entry.Sicil)
      .sort((left, right) => left - right)[0] ?? null;

    if (existing) {
      existing.ProjectName = source.ProjectName;
      existing.ProjectTypeCode = source.ProjectTypeCode ?? null;
      existing.ProjectTypeName = source.ProjectTypeName ?? null;
      // Gerçek SQL `ISNULL(manager.Sicil, target.LeadSicil)` uygular: kaynakta
      // PROJECT_MANAGER satırı YOKSA mevcut sorumlu KORUNUR. İkiz koşulsuz
      // atama yapıyordu ve üretim davranışından sapıyordu.
      existing.LeadSicil = manager ?? existing.LeadSicil ?? null;
      existing.IsActive = 1;
      continue;
    }

    const projectId = newGuid();
    db.projects.push({
      ProjectId: projectId,
      SourceType: 'CORPORATE',
      ProjectCode: code,
      ProjectName: source.ProjectName,
      ProjectTypeCode: source.ProjectTypeCode ?? null,
      ProjectTypeName: source.ProjectTypeName ?? null,
      LeadSicil: manager,
      DataDate: null,
      ColorToken: 'blue',
      CalendarId: defaultCalendar.CalendarId,
      IsActive: 1,
      RowVersion: nextVersion()
    });
    db.wbs.push({
      WbsId: newGuid(),
      ProjectId: projectId,
      ParentWbsId: null,
      Code: code,
      Name: source.ProjectName,
      SortOrder: 0,
      SourceType: 'CORPORATE',
      SourceKey: null,
      OutlineCode: null,
      WbsLevel: null,
      StatusCode: null,
      ElementTypeCode: null,
      RowVersion: nextVersion()
    });
  }
  for (const project of db.projects) {
    if (project.SourceType === 'CORPORATE' && !db.corporateProjects.some((source) => String(source.ProjectCode).toUpperCase() === String(project.ProjectCode).toUpperCase())) project.IsActive = 0;
  }
}

function mergeCorporateWbs(db, params) {
  const projectId = guid(params.projectId);
  const nodes = JSON.parse(params.payload);
  let root = db.wbs.find((node) => sameGuid(node.ProjectId, projectId) && node.ParentWbsId == null) || null;
  if (!root) {
    root = {
      WbsId: newGuid(),
      ProjectId: projectId,
      ParentWbsId: null,
      Code: params.projectCode,
      Name: params.projectName,
      SortOrder: 0,
      SourceType: 'CORPORATE',
      SourceKey: null,
      OutlineCode: null,
      WbsLevel: null,
      StatusCode: null,
      ElementTypeCode: null,
      RowVersion: nextVersion()
    };
    db.wbs.push(root);
  }

  for (const node of nodes) {
    const existing = db.wbs.find((row) => sameGuid(row.ProjectId, projectId) && row.SourceKey === node.sourceKey);
    const values = {
      Code: node.sourceKey,
      Name: node.name,
      SortOrder: node.sortOrder ?? null,
      SourceType: 'CORPORATE',
      SourceKey: node.sourceKey,
      OutlineCode: node.outlineCode ?? null,
      WbsLevel: node.level ?? null,
      StatusCode: node.statusCode ?? null,
      ElementTypeCode: node.elementTypeCode ?? null
    };
    if (existing) Object.assign(existing, values, { RowVersion: nextVersion() });
    else db.wbs.push({ WbsId: newGuid(), ProjectId: projectId, ParentWbsId: root.WbsId, ...values, RowVersion: nextVersion() });
  }

  for (const node of nodes) {
    const target = db.wbs.find((row) => sameGuid(row.ProjectId, projectId) && row.SourceKey === node.sourceKey);
    const parent = node.parentSourceKey
      ? db.wbs.find((row) => sameGuid(row.ProjectId, projectId) && row.SourceKey === node.parentSourceKey)
      : null;
    const nextParentId = parent ? parent.WbsId : root.WbsId;
    if (target && !sameGuid(target.ParentWbsId, nextParentId)) {
      target.ParentWbsId = nextParentId;
      target.RowVersion = nextVersion();
    }
  }

  const keptKeys = new Set(nodes.map((node) => node.sourceKey));
  db.wbs = db.wbs.filter((row) => {
    if (!sameGuid(row.ProjectId, projectId) || row.SourceType !== 'CORPORATE' || row.SourceKey == null) return true;
    if (keptKeys.has(row.SourceKey)) return true;
    const hasChildren = db.wbs.some((child) => sameGuid(child.ParentWbsId, row.WbsId));
    const hasTasks = db.tasks.some((task) => sameGuid(task.WbsId, row.WbsId));
    return hasChildren || hasTasks;
  });
}

function corporateWbsSourceRows(db, params) {
  const codes = new Set(Object.entries(params)
    .filter(([name]) => /^code\d+$/.test(name))
    .map(([, value]) => String(value).toUpperCase()));
  return db.corporateWbsRows
    .filter((row) => codes.has(String(row['Proje tanımı'] || '').trim().toUpperCase()))
    .map((row) => ({
      ProjectCode: String(row['Proje tanımı'] || '').trim(),
      WbsElement: String(row['WBS element'] || '').trim(),
      Name: String(row.Name || '').trim(),
      WbsLevel: row.Level ?? null,
      StatusCode: row.Status ?? null,
      OutlineCode: row['PYP kodu'] ?? null,
      ElementTypeCode: row['Proj.type'] ?? null
    }));
}

function nullableDate(value) {
  return value == null || value === '' ? null : isoDate(value);
}

/**
 * Görev, o Sicil için görünür mü? (Outlook daveti ve hatırlatma ile AYNI kural.)
 */
function taskVisibleToSicil(db, task, sicil) {
  if (!task) return false;
  const project = projectById(db, task.ProjectId);
  if (!project?.IsActive) return false;
  if (db.systemAdminSicils.includes(sicil)) return true;
  if (project.SourceType === 'CORPORATE' && db.corporateProjectAccess.some((entry) => entry.Sicil === sicil
    && String(entry.ProjectCode).toUpperCase() === String(project.ProjectCode || '').toUpperCase())) return true;
  if (project.SourceType === 'MANUAL' && project.LeadSicil === sicil) return true;
  if (Number(task.CreatedBySicil) === Number(sicil)) return true;
  if (db.projectAccess.some((entry) => entry.IsActive && entry.Sicil === sicil
    && ['FULL', 'READ'].includes(entry.AccessLevel) && sameGuid(entry.ProjectId, task.ProjectId))) return true;
  return visibleAssignee(db, task.TaskId, sicil);
}

const OUTLOOK_ROW_KEYS = [
  'SubscriptionId', 'TaskId', 'ProjectId', 'UserSicil', 'CalendarUid', 'Sequence', 'IsActive',
  'QueueSeq', 'PendingMethod', 'PendingSequence', 'PendingPayloadHash', 'DeliveredSequence',
  'DeliveredPayloadHash', 'DeliveredSummary', 'DeliveredDate', 'AttemptCount',
  'LeaseToken', 'LeaseExpiresAt', 'CalendarAttendee', 'CalendarOrganizer',
  'CancelRequested', 'ForceResend', 'DeliveryMayHaveEscaped', 'LastValidatedAt',
  'CompletionSuspended', 'CompletionDate', 'LastCancellationReason', 'DeliveredMethod', 'PendingDate'
];

function outlookOutputRow(entry) {
  return Object.fromEntries(OUTLOOK_ROW_KEYS.map((key) => [key, entry[key] ?? null]));
}

function outlookMissingSchema() {
  const error = new Error("Invalid object name 'dbo.MR_TaskOutlookSubscriptions'.");
  error.number = 208;
  return error;
}

/**
 * Outlook abonelik tablosunun bellek içi karşılığı.
 *
 * Benzersiz kısıt, sürüm ayırma ve kuyruk sayacı GERÇEK sorgulardaki kurallarla
 * aynıdır; testler kopya randevu, sürüm ilerlemesi ve yeniden deneme
 * davranışını buradan sınayabilir.
 */
function runOutlookQuery(db, sqlText, params) {
  if (db.outlookSchemaMissing) throw outlookMissingSchema();
  const rows = db.taskOutlookSubscriptions;
  const now = Date.now();
  const byTaskUser = () => rows.find((entry) => sameGuid(entry.TaskId, params.taskId)
    && Number(entry.UserSicil) === Number(params.sicil));
  const owns = (entry) => entry && entry.LeaseToken != null && entry.LeaseToken === params.leaseToken;
  const current = (entry) => owns(entry) && Number(entry.QueueSeq) === Number(params.queueSeq);
  const release = (entry) => { entry.InFlightSince = null; entry.LeaseToken = null; entry.LeaseExpiresAt = null; };
  const byId = () => rows.find((entry) => Number(entry.SubscriptionId) === Number(params.subscriptionId));

  if (sqlText.includes('INSERT dbo.MR_TaskOutlookSubscriptions(')) {
    const existing = byTaskUser();
    if (existing) {
      const unchanged = existing.IsActive === 1 && !existing.CompletionSuspended && existing.PendingMethod == null
        && existing.DeliveredPayloadHash === params.payloadHash;
      const samePending = existing.IsActive === 1 && existing.PendingMethod === 'REQUEST'
        && (existing.PendingSequence == null || existing.PendingPayloadHash === params.payloadHash);
      if (existing.IsActive === 0) {
        existing.CalendarAttendee = null;
        existing.CalendarOrganizer = null;
        existing.DeliveryMayHaveEscaped = 0;
        existing.DeliveredSequence = null;
        existing.DeliveredPayloadHash = null;
        existing.DeliveredSummary = null;
        existing.DeliveredDate = null;
        existing.DeliveredMethod = null;
        existing.PendingDate = null;
        existing.CompletionSuspended = 0;
        existing.CompletionDate = null;
        existing.PendingSequence = null;
        existing.PendingPayloadHash = null;
      }
      existing.CancelRequested = 0;
      existing.IsActive = 1;
      existing.ProjectId = guid(params.projectId) || existing.ProjectId;
      existing.PendingMethod = unchanged ? null : 'REQUEST';
      existing.QueueSeq = unchanged || samePending ? existing.QueueSeq : existing.QueueSeq + 1;
      existing.AttemptCount = 0;
      existing.NextAttemptAt = null;
      existing.LastFailureCode = null;
      existing.UpdatedAt = new Date().toISOString();
      return result([[outlookOutputRow(existing)]]);
    }
    const created = {
      SubscriptionId: rows.length + 1,
      TaskId: guid(params.taskId),
      ProjectId: guid(params.projectId),
      UserSicil: Number(params.sicil),
      CalendarUid: params.calendarUid,
      CancelRequested: 0,
      CompletionSuspended: 0,
      CompletionDate: null,
      LastCancellationReason: null,
      DeliveredMethod: null,
      PendingDate: null,
      ForceResend: 0,
      DeliveryMayHaveEscaped: 0,
      LastValidatedAt: null,
      Sequence: 0,
      IsActive: 1,
      QueueSeq: 1,
      PendingMethod: 'REQUEST',
      PendingSequence: null,
      PendingPayloadHash: null,
      DeliveredSequence: null,
      DeliveredPayloadHash: null,
      DeliveredSummary: null,
      DeliveredDate: null,
      AttemptCount: 0,
      NextAttemptAt: null,
      InFlightSince: null,
      LastDeliveredAt: null,
      LastFailureCode: null,
      CreatedBySicil: Number(params.sicil),
      CreatedAt: new Date().toISOString(),
      UpdatedAt: new Date().toISOString()
    };
    rows.push(created);
    return result([[outlookOutputRow(created)]]);
  }

  if (sqlText.includes('SELECT TOP (1) SubscriptionId')) {
    const entry = byTaskUser();
    return result([entry ? [outlookOutputRow(entry)] : []]);
  }

  if ((sqlText.includes('WHERE UserSicil = @sicil AND IsActive = 1') || sqlText.includes('WHERE s.UserSicil = @sicil AND s.IsActive = 1'))) {
    return result([rows
      .filter((entry) => Number(entry.UserSicil) === Number(params.sicil) && entry.IsActive === 1
        && (!sqlText.includes('WHERE s.UserSicil = @sicil AND s.IsActive = 1') || taskVisibleToSicil(db, taskById(db, entry.TaskId), params.sicil)))
      .map((entry) => ({
        TaskId: entry.TaskId,
        PendingMethod: entry.PendingMethod,
        DeliveredSequence: entry.DeliveredSequence,
        LastFailureCode: entry.LastFailureCode,
        CompletionSuspended: entry.CompletionSuspended,
        DeliveredMethod: entry.DeliveredMethod
      }))]);
  }

  if (sqlText.includes("SET PendingMethod = 'CANCEL'") && sqlText.includes('UserSicil = @sicil')) {
    const entry = byTaskUser();
    if (!entry || entry.IsActive !== 1) return result([[]]);
    if (entry.PendingMethod !== 'CANCEL' || !entry.CancelRequested || entry.AttemptCount >= params.maxAttempts) {
      entry.QueueSeq += 1;
      entry.AttemptCount = 0;
      entry.NextAttemptAt = null;
      entry.LastFailureCode = null;
    }
    entry.PendingMethod = 'CANCEL';
    entry.CancelRequested = 1;
    entry.LastCancellationReason = 'USER_REMOVED';
    entry.ForceResend = 0;
    return result([[outlookOutputRow(entry)]]);
  }

  if (sqlText.includes("SET PendingMethod = 'REQUEST',") && sqlText.includes('ForceResend = 1,')) {
    const entry = byTaskUser();
    if (!entry || entry.IsActive !== 1 || entry.CancelRequested) return result([[]]);
    if (!entry.ForceResend || entry.AttemptCount >= params.maxAttempts) {
      entry.QueueSeq += 1;
      entry.AttemptCount = 0;
      entry.NextAttemptAt = null;
      entry.LastFailureCode = null;
    }
    entry.PendingMethod = 'REQUEST';
    entry.ForceResend = 1;
    return result([[outlookOutputRow(entry)]]);
  }

  if (sqlText.includes(';WITH unchecked AS')) {
    const eligible = rows.filter((entry) => entry.IsActive === 1 && !entry.PendingMethod && !entry.CompletionSuspended
      && (!entry.LastValidatedAt || new Date(entry.LastValidatedAt).getTime() <= now - 300000)
      && (!entry.LeaseExpiresAt || new Date(entry.LeaseExpiresAt).getTime() <= now))
      .sort((a, b) => new Date(a.LastValidatedAt || 0) - new Date(b.LastValidatedAt || 0) || a.SubscriptionId - b.SubscriptionId)
      .slice(0, Number(params.limit));
    for (const entry of eligible) {
      entry.PendingMethod = 'REQUEST';
      entry.QueueSeq += 1;
      entry.AttemptCount = 0;
      entry.LastFailureCode = null;
      entry.NextAttemptAt = new Date(now).toISOString();
      entry.LastValidatedAt = new Date(now).toISOString();
    }
    return result([[]]);
  }

  if (sqlText.includes('COUNT_BIG(*) AS Exhausted')) {
    return result([[{ Exhausted: rows.filter((entry) => entry.PendingMethod && entry.AttemptCount >= params.maxAttempts).length }]]);
  }

  if (sqlText.includes('COUNT_BIG(*) AS Pending')) {
    const pending = rows.filter((entry) => entry.PendingMethod);
    return result([[{
      Pending: pending.length,
      Failed: pending.filter((entry) => entry.LastFailureCode).length,
      Exhausted: pending.filter((entry) => entry.AttemptCount >= params.maxAttempts).length,
      InFlight: pending.filter((entry) => entry.LeaseExpiresAt && new Date(entry.LeaseExpiresAt).getTime() > now).length,
      Due: pending.filter((entry) => entry.AttemptCount < params.maxAttempts
        && (!entry.NextAttemptAt || new Date(entry.NextAttemptAt).getTime() <= now)
        && (!entry.LeaseExpiresAt || new Date(entry.LeaseExpiresAt).getTime() <= now)).length
    }]]);
  }

  if (sqlText.includes('SET LeaseExpiresAt = DATEADD')) {
    const entry = byId();
    if (!owns(entry) || new Date(entry.LeaseExpiresAt).getTime() <= now) return result([[]]);
    entry.LeaseExpiresAt = new Date(now + Number(params.leaseSeconds) * 1000).toISOString();
    return result([[{ SubscriptionId: entry.SubscriptionId }]]);
  }

  if (sqlText.includes('SET IsActive = 0')) {
    const entry = byId();
    if (current(entry)) {
      entry.LastFailureCode = null;
      entry.IsActive = 0;
      entry.CompletionSuspended = 0;
      entry.CompletionDate = null;
      entry.LastCancellationReason = params.cancellationReason || entry.LastCancellationReason;
      entry.PendingDate = null;
      entry.PendingMethod = null;
      entry.PendingSequence = null;
      entry.PendingPayloadHash = null;
      entry.AttemptCount = 0;
      entry.NextAttemptAt = null;
      release(entry);
      return result([[{ SubscriptionId: entry.SubscriptionId }]]);
    }
    return { ...result([[]]), rowsAffected: [0] };
  }

  // Süren bir teslimat (kira) satırı sahiplenilemez.
  const leaseFree = (entry) => entry.LeaseExpiresAt == null || new Date(entry.LeaseExpiresAt).getTime() <= now;

  if (sqlText.includes(';WITH due AS')) {
    const claimed = rows
      .filter((entry) => entry.PendingMethod
        && entry.AttemptCount < params.maxAttempts
        && (entry.NextAttemptAt == null || new Date(entry.NextAttemptAt).getTime() <= now)
        && leaseFree(entry, params.leaseSeconds)
        && (entry.IsActive === 1 || entry.PendingMethod === 'CANCEL'))
      .sort((a, b) => (new Date(a.NextAttemptAt || 0) - new Date(b.NextAttemptAt || 0)) || a.SubscriptionId - b.SubscriptionId)
      .slice(0, Number(params.limit));
    for (const entry of claimed) {
      entry.AttemptCount += 1;
      entry.LeaseToken = params.leaseToken;
      entry.LeaseExpiresAt = new Date(now + Number(params.leaseSeconds) * 1000).toISOString();
      entry.InFlightSince = new Date().toISOString();
      entry.NextAttemptAt = new Date(now + (Number(params.leaseSeconds) * 1000)).toISOString();
    }
    return result([claimed.map(outlookOutputRow)]);
  }

  if (sqlText.includes('SET AttemptCount = 1')) {
    const entry = byId();
    if (!entry || !entry.PendingMethod || entry.IsActive !== 1 || !leaseFree(entry, params.leaseSeconds)) return result([[]]);
    entry.AttemptCount = 1;
    entry.LeaseToken = params.leaseToken;
      entry.LeaseExpiresAt = new Date(now + Number(params.leaseSeconds) * 1000).toISOString();
      entry.InFlightSince = new Date().toISOString();
    entry.NextAttemptAt = new Date(now + (Number(params.leaseSeconds) * 1000)).toISOString();
    return result([[outlookOutputRow(entry)]]);
  }

  if (sqlText.includes('AS AllocatedSequence')) {
    const entry = byId();
    if (!current(entry) || new Date(entry.LeaseExpiresAt).getTime() <= now) return result([[]]);
    const reuse = entry.PendingSequence != null
      && (entry.DeliveredSequence == null || entry.PendingSequence > entry.DeliveredSequence)
      && entry.PendingDate === params.calendarDate
      && entry.PendingPayloadHash === params.payloadHash;
    if (params.reuseDelivered && entry.DeliveredPayloadHash === params.payloadHash && entry.DeliveredSequence === entry.Sequence) {
      entry.PendingSequence = entry.DeliveredSequence;
    } else if (!reuse) {
      entry.Sequence += 1;
      entry.PendingSequence = entry.Sequence;
    }
    entry.LeaseExpiresAt = new Date(now + Number(params.leaseSeconds) * 1000).toISOString();
    entry.DeliveryMayHaveEscaped = 1;
    entry.CalendarAttendee ||= params.attendee;
    entry.CalendarOrganizer ||= params.organizer;
    entry.PendingMethod = params.method;
    entry.PendingDate = params.calendarDate;
    entry.LastCancellationReason = params.cancellationReason || entry.LastCancellationReason;
    entry.PendingPayloadHash = params.payloadHash;
    return result([[{ AllocatedSequence: entry.PendingSequence, QueueSeq: entry.QueueSeq, CalendarAttendee: entry.CalendarAttendee, CalendarOrganizer: entry.CalendarOrganizer }]]);
  }

  if (sqlText.includes('SET DeliveredSequence = @sequence')) {
    const entry = byId();
    if (owns(entry)) {
      entry.DeliveredSequence = Number(params.sequence);
      entry.DeliveredMethod = params.method;
      entry.DeliveredPayloadHash = params.payloadHash;
      entry.DeliveredSummary = params.summary ?? null;
      entry.DeliveredDate = params.calendarDate ?? null;
      entry.LastDeliveredAt = new Date().toISOString();
      entry.LastValidatedAt = new Date().toISOString();
      entry.LastFailureCode = null;
      if (params.method === 'CANCEL' && !params.completionSuspended && current(entry)) entry.IsActive = 0;
      const settle = Number(entry.QueueSeq) === Number(params.queueSeq);
      if (settle) {
        entry.CompletionSuspended = Number(params.completionSuspended || 0);
        if (!params.completionSuspended) entry.CompletionDate = null;
        entry.LastCancellationReason = !params.completionSuspended && !params.cancellationReason
          && entry.LastCancellationReason === 'TASK_COMPLETED'
          ? null : params.cancellationReason || entry.LastCancellationReason;
        entry.PendingDate = null;
        entry.ForceResend = 0;
        entry.PendingMethod = null;
        entry.PendingSequence = null;
        entry.PendingPayloadHash = null;
      }
      entry.AttemptCount = 0;
      entry.NextAttemptAt = null;
      release(entry);
      return result([[{ SubscriptionId: entry.SubscriptionId }]]);
    }
    return result([[]]);
  }

  if (sqlText.includes('SET PendingMethod = CASE WHEN QueueSeq = @queueSeq')) {
    const entry = byId();
    if (current(entry)) {
      entry.CompletionSuspended = Number(params.completionSuspended || 0);
      if (!params.completionSuspended) entry.CompletionDate = null;
      entry.LastCancellationReason = !params.completionSuspended && !params.cancellationReason
        && entry.LastCancellationReason === 'TASK_COMPLETED'
        ? null : params.cancellationReason || entry.LastCancellationReason;
      entry.PendingDate = null;
      entry.PendingMethod = null;
      entry.PendingSequence = null;
      entry.PendingPayloadHash = null;
      entry.ForceResend = 0;
      entry.AttemptCount = 0;
    }
    if (owns(entry)) {
      entry.LastValidatedAt = new Date().toISOString();
      entry.NextAttemptAt = null;
      entry.LastFailureCode = null;
      release(entry);
      return result([[{ SubscriptionId: entry.SubscriptionId }]]);
    }
    return result([[]]);
  }

  if (sqlText.includes('THEN @failureCode ELSE LastFailureCode END')) {
    const entry = byId();
    if (owns(entry)) {
      if (params.clearProvisional && entry.DeliveredSequence == null) {
        entry.CalendarAttendee = null;
        entry.CalendarOrganizer = null;
        entry.DeliveryMayHaveEscaped = 0;
      }
      if (params.restorePendingRevision) {
        entry.PendingDate = params.previousPendingDate;
        entry.PendingSequence = params.previousPendingSequence;
        entry.PendingPayloadHash = params.previousPendingPayloadHash;
      }
      if (current(entry)) {
        entry.LastFailureCode = params.failureCode;
        entry.NextAttemptAt = new Date(now + (Number(params.retrySeconds) * 1000)).toISOString();
      }
      release(entry);
    }
    return result([[]]);
  }

  if (sqlText.includes('JOIN dbo.MR_Tasks t ON t.TaskId = s.TaskId')) {
    for (const entry of rows) {
      const task = taskById(db, entry.TaskId);
      if (!task || !sameGuid(task.ProjectId, params.projectId) || entry.IsActive !== 1 || entry.CancelRequested) continue;
      entry.PendingMethod = entry.CancelRequested ? 'CANCEL' : 'REQUEST';
      entry.QueueSeq += 1;
      entry.AttemptCount = 0;
      entry.NextAttemptAt = null;
      entry.LastFailureCode = null;
    }
    return result([[]]);
  }

  if (sqlText.includes('STRING_SPLIT(@cancelledTaskIds')) {
    const cancelled = new Set(params.cancelledTaskIds.split(',').map(guid));
    for (const entry of rows) {
      if (!cancelled.has(guid(entry.TaskId)) || entry.IsActive !== 1 || entry.CancelRequested) continue;
      entry.PendingMethod = 'CANCEL';
      entry.QueueSeq += 1;
      entry.AttemptCount = 0;
      entry.NextAttemptAt = null;
      entry.LastFailureCode = null;
    }
    return result([[]]);
  }

  if (sqlText.includes('WHERE TaskId = @taskId AND IsActive = 1')) {
    const method = sqlText.includes("SET PendingMethod = 'CANCEL'") ? 'CANCEL' : 'REQUEST';
    for (const entry of rows) {
      if (!sameGuid(entry.TaskId, params.taskId) || entry.IsActive !== 1 || entry.CancelRequested) continue;
      entry.PendingMethod = entry.CancelRequested ? 'CANCEL' : method;
      if (params.suspendCompletion) entry.CompletionSuspended = 1;
      if (params.completionDate) entry.CompletionDate = params.completionDate;
      entry.QueueSeq += 1;
      entry.AttemptCount = 0;
      entry.NextAttemptAt = null;
      entry.LastFailureCode = null;
    }
    return result([[]]);
  }

  throw new Error(`Bilinmeyen Outlook sorgusu: ${sqlText.slice(0, 120)}`);
}

function runQuery(db, statement, params, { database }) {
  const sqlText = String(statement);
  const sicil = params.sicil;

  if (sqlText.includes('-- creation-allocation:')) {
    if (!db.creationAllocationSchema) throw Object.assign(new Error('Invalid object name MR_CreationAllocations'), { number: 208 });
    const allocations = JSON.parse(params.allocations);
    if (sqlText.includes('-- creation-allocation: reserve')) {
      db.creationAllocations = db.creationAllocations.filter((row) => row.Sicil !== sicil || new Date(row.ExpiresAt).getTime() > Date.now() - params.receiptDays * 86400000);
      if (db.creationAllocations.filter((row) => row.Sicil === sicil && new Date(row.ExpiresAt) > new Date()).length + allocations.length > params.pendingLimit
        || db.creationAllocations.filter((row) => row.Sicil === sicil).length + allocations.length > params.pendingLimit * 4) return result([[{ Reserved: 0 }]]);
      for (const allocation of allocations) {
        if (db.projects.some((row) => sameGuid(row.ProjectId, allocation.id))
          || db.wbs.some((row) => sameGuid(row.WbsId, allocation.id))
          || db.tasks.some((row) => sameGuid(row.TaskId, allocation.id))
          || db.creationAllocations.some((row) => sameGuid(row.EntityId, allocation.id))) throw new Error('Creation allocation collision');
        db.creationAllocations.push({ Proof: guid(allocation.proof), EntityId: guid(allocation.id),
          EntityType: allocation.entityType, ProjectId: guid(allocation.projectId), Sicil: sicil,
          ExpiresAt: new Date(Date.now() + 24 * 3600000).toISOString() });
      }
      return result([[{ Reserved: 1 }]]);
    }
    const consumed = db.creationAllocations.filter((row) => row.Sicil === sicil && (sqlText.includes('-- creation-allocation: release') || new Date(row.ExpiresAt) > new Date())
      && allocations.some((entry) => sameGuid(row.Proof, entry.proof) && sameGuid(row.EntityId, entry.id)
        && row.EntityType === entry.entityType && sameGuid(row.ProjectId, entry.projectId)));
    if (sqlText.includes('-- creation-allocation: release')) {
      for (const row of consumed) if (new Date(row.ExpiresAt) > new Date()) row.ExpiresAt = new Date(Date.now() - 1000).toISOString();
    } else db.creationAllocations = db.creationAllocations.filter((row) => !consumed.includes(row));
    return result([consumed.map((row) => ({ Proof: row.Proof }))]);
  }

  // Rota AI alan araçlarının sabit SQL metinleri ayrı bir modülde karşılanır.
  const aiTool = runAiToolQuery(db, sqlText, params);
  if (aiTool) return result(aiTool);

  // Gözlemlenebilirlik yüzeyi (telemetri toplamları, işletim olayları,
  // uyarılar ve sağlık yoklamaları) ayrı bir modülde karşılanır.
  const observability = runObservabilityQuery(db, sqlText, params);
  if (observability) return result(observability);

  // Atama koordinasyonu, görev bildirimi, posta kuyruğu ve kullanıcı varlığı
  // (0015) ayrı bir modülde karşılanır.
  const coordination = runAssignmentCoordinationQuery(db, sqlText, params, {
    scheduleRows: (sicil) => {
      throwIfScheduleChangeSchemaMissing(db);
      return scheduleRequestRows(db, sicil);
    }
  });
  if (coordination) return result(coordination);

  // Rota AI konuşma geçmişi (0017) ayrı bir modülde karşılanır. Rehber
  // denetimini aynı toplu işte taşıdığı için anahtar modülünden önce tanınır.
  const aiConversation = runAiConversationQuery(db, sqlText, params);
  if (aiConversation) return result(aiConversation);

  // Kişisel yapay zekâ anahtarları (0016) ayrı bir modülde karşılanır.
  const aiCredential = runAiCredentialQuery(db, sqlText, params);
  if (aiCredential) return result(aiCredential);

  // ── Kurumsal WBS kaynağı (ikinci veritabanı) ───────────────
  if (sqlText.includes('INTO #TaskActivityScope')) {
    db.aiToolLog ||= [];
    const entry = { query: 'activity', params: { ...params } };
    db.aiToolLog.push(entry);
    try { const rows = taskActivityRecordsets(db, params); entry.ok = true; return result(rows); }
    catch (error) { entry.ok = false; throw error; }
  }
  const identityPermitted = (task, project, person) => Boolean(project?.IsActive && (
    db.systemAdminSicils.includes(Number(params.sicil))
    || (project.SourceType === 'MANUAL' && Number(project.LeadSicil) === Number(params.sicil))
    || (project.SourceType === 'CORPORATE' && db.corporateProjectAccess.some((entry) => Number(entry.Sicil) === Number(params.sicil) && String(entry.ProjectCode).toUpperCase() === String(project.ProjectCode || '').toUpperCase()))
    || db.projectAccess.some((entry) => sameGuid(entry.ProjectId, project.ProjectId) && Number(entry.Sicil) === Number(params.sicil) && entry.IsActive && ['FULL', 'READ'].includes(entry.AccessLevel))
    || Number(task?.CreatedBySicil) === Number(params.sicil)
    || Number(person) === Number(params.sicil)
    || db.executiveScope.some((entry) => Number(entry.ManagerSicil) === Number(params.sicil) && Number(entry.EmployeeSicil) === Number(person))
  ));
  if (params.activityIdentityCandidates != null) {
    const authorized = JSON.parse(params.activityIdentityCandidates).flatMap((row) => {
      const live = taskById(db, row.taskId), project = projectById(db, row.projectId);
      const task = live && sameGuid(live.ProjectId, row.projectId) ? live : null;
      const deletion = !live && db.auditLog.filter((entry) => entry.EntityType === 'TASK' && entry.ActionCode === 'DELETE'
        && sameGuid(entry.EntityId, row.taskId) && sameGuid(entry.ProjectId, row.projectId))
        .sort((a, b) => new Date(b.OccurredAt) - new Date(a.OccurredAt) || b.AuditId - a.AuditId)[0];
      const creator = deletion && Number(JSON.parse(deletion.BeforeJson)?.CreatedBySicil) === Number(params.sicil);
      const deletedOwn = deletion && (JSON.parse(deletion.BeforeJson)?.assigneeIds || []).map(Number).includes(Number(params.sicil));
      const admin = db.systemAdminSicils.includes(Number(params.sicil));
      const stable = admin || identityPermitted(task, project, row.sicil);
      const own = task && db.taskAssignees.some((entry) => sameGuid(entry.TaskId, task.TaskId) && Number(entry.Sicil) === Number(params.sicil));
      if (!admin && !(project?.IsActive && (stable || creator || own || deletedOwn))) return [];
      return [{ TaskId: row.taskId, ProjectId: row.projectId, Sicil: Number(row.sicil), StableIdentityVisible: stable ? 1 : 0,
        DisplayName: db.people.find((person) => Number(person.Sicil) === Number(row.sicil))?.DisplayName }];
    });
    return result([authorized]);
  }
  if (/FROM \[\w+\]\.\[\w+\]/.test(sqlText) && sqlText.includes('WBS element')) {
    return result([corporateWbsSourceRows(db, params)]);
  }

  if (sqlText.includes('MAX(s.SyncedAt) AS LastSyncedAt')) {
    const syncedAt = db.corporateWbsSyncState.length ? new Date().toISOString() : null;
    return result([[{ LastSyncedAt: syncedAt, ProjectCount: db.corporateWbsSyncState.length }]]);
  }

  if (sqlText.includes('FROM dbo.MR_CorporateWbsSyncState s')) {
    return result([db.corporateWbsSyncState.map((entry) => ({
      ProjectCode: entry.ProjectCode,
      ContentHash: entry.ContentHash,
      NodeCount: entry.NodeCount,
      StoredNodeCount: db.wbs.filter((node) => {
        const project = db.projects.find((row) => sameGuid(row.ProjectId, node.ProjectId));
        return project?.SourceType === 'CORPORATE'
          && project.IsActive
          && String(project.ProjectCode || '').toUpperCase() === entry.ProjectCode
          && node.SourceType === 'CORPORATE'
          && node.SourceKey != null;
      }).length
    }))]);
  }

  if (sqlText.includes('dbo.MR_CorporateWbsSyncState')) {
    const code = String(params.projectCode || '').toUpperCase();
    const existing = db.corporateWbsSyncState.find((entry) => entry.ProjectCode === code);
    if (existing) Object.assign(existing, { ContentHash: params.contentHash, NodeCount: params.nodeCount, SyncedBySicil: params.actorSicil ?? null, SyncedAt: new Date().toISOString() });
    else db.corporateWbsSyncState.push({ ProjectCode: code, ContentHash: params.contentHash, NodeCount: params.nodeCount, SyncedBySicil: params.actorSicil ?? null, SyncedAt: new Date().toISOString() });
    return result([[]]);
  }

  if (sqlText.includes('OPENJSON(@payload)')) {
    mergeCorporateWbs(db, params);
    return result([[]]);
  }

  if (sqlText.includes('SELECT ProjectId, ProjectCode, ProjectName')) {
    return result([db.projects
      .filter((project) => project.SourceType === 'CORPORATE' && project.IsActive && project.ProjectCode)
      .map((project) => ({
        ProjectId: project.ProjectId,
        ProjectCode: project.ProjectCode,
        ProjectName: project.ProjectName
      }))]);
  }

  // ── Yetkilendirme ve anlık görüntü ─────────────────────────
  if (sqlText.includes('FROM dbo.MR_V_PeopleDirectory WHERE Sicil = @sicil')) {
    const sets = authorizationRecordsets(db, sicil);
    if (params.adminPredicateOnly && db.systemAdminSicils.includes(sicil)) { sets[3] = []; sets[4] = []; }
    if (sqlText.includes('DECLARE @ProjectGrants')) {
      const [assigned, created] = sqlText.split("SELECT DISTINCT t.ProjectId, t.TaskId,")[1].split('UNION');
      const full = new Set(sets[3].filter((row) => row.AccessLevel === 'FULL').map((row) => row.ProjectId));
      sets[4] = sets[4].filter((row) => {
        const branch = row.Reason === 'TASK_CREATOR' ? created : assigned;
        return !branch.includes('FROM @ProjectGrants g') || !full.has(row.ProjectId);
      });
    }
    if (sqlText.includes('ORDER BY EmployeeSicil;')) {
      const memberships = sqlText.includes('EmployeeSicil, ScopeType');
      const rows = db.executiveScope.filter((entry) => entry.ManagerSicil === sicil && !(params.adminPredicateOnly && db.systemAdminSicils.includes(sicil)))
        .map(({ EmployeeSicil, ScopeType }) => ({ EmployeeSicil, ...(memberships ? { ScopeType: ScopeType || 'UNIT' } : {}) }));
      sets.push([...new Map(rows.map((row) => [JSON.stringify(row), row])).values()].sort((a, b) => a.EmployeeSicil - b.EmployeeSicil));
    }
    if (params.authorizationMaxRows) for (const index of [3, 4]) if (sets[index]) sets[index] = sets[index].slice(0, params.authorizationMaxRows);
    const membershipLimit = params.authorizationMaxMemberships || params.authorizationMaxRows;
    if (membershipLimit && sets[5]) sets[5] = sets[5].slice(0, membershipLimit);
    return result(sets);
  }
  if (sqlText.includes('CREATE TABLE #VisibleProjects')) {
    const rows = snapshotRecordsets(db, sicil, Boolean(params.isAdmin), Boolean(params.canAssignAllCorporate));
    if (sqlText.includes('JOIN #VisibleTasks visible ON visible.TaskId = ta.TaskId')) {
      const ids = new Set(rows[3].map((task) => String(task.TaskId).toUpperCase()));
      rows[4] = taskScopedAssigneeRows(db, ids, sicil, Boolean(params.isAdmin), { exposeTaskScopedAvatar: true })
        .sort((left, right) => String(left.TaskId).localeCompare(String(right.TaskId))
          || Number(left.AvatarEmployeeNo ?? left.Sicil) - Number(right.AvatarEmployeeNo ?? right.Sicil));
    }
    // Uzun süre önce bitmiş görevler, sorgudaki koşullarla yanıttan ayrılır.
    const kept = new Map();
    if (params.finishedBefore && sqlText.includes('witness.TaskId IS NULL')) {
      for (const task of rows[3]) {
        if (task.AccessLevel !== 'PARTIAL' || !task.IsCurrentUserAssignee) continue;
        const id = kept.get(task.ProjectId);
        if (!id || task.TaskId < id) kept.set(task.ProjectId, task.TaskId);
      }
    }
    const old = params.finishedBefore ? rows[3].filter((task) => task.Status === 'done'
      && task.TaskId !== kept.get(task.ProjectId)
      && task.ActualFinish && new Date(task.ActualFinish) < new Date(params.finishedBefore)
      && !task.RecurrenceRule && !task.RecurrenceParentTaskId
      && !db.taskDependencies.some((row) => sameGuid(row.TaskId, task.TaskId) || sameGuid(row.PredecessorTaskId, task.TaskId))) : [];
    const oldIds = new Set(old.length < params.oldTaskMinimum ? [] : old.map((task) => guid(task.TaskId)));
    for (const index of [3, 4, 7]) rows[index] = rows[index].filter((row) => !oldIds.has(guid(row.TaskId)));
    const oldCounts = new Map();
    for (const task of old.filter((row) => oldIds.has(guid(row.TaskId)))) oldCounts.set(task.ProjectId, (oldCounts.get(task.ProjectId) || 0) + 1);
    db.onSnapshotCalendars?.(rows[8]);
    // On üçüncü küme SQL içi aşama süreleridir; yalnızca milisaniye taşır.
    return result([...rows, [{ ScopeMs: 0, TaskScopeMs: 0, DirectoryMs: 0, ResultSetsMs: 0 }],
      [...oldCounts].map(([ProjectId, TaskCount]) => ({ ProjectId, TaskCount }))]);
  }
  if (sqlText.includes("THROW 51001") && params.evidenceSnapshotLimit == null) {
    const before = new Map(db.projects.map((row) => [row.ProjectId, JSON.stringify(row)]));
    synchronizeCorporateProjects(db, params.actorSicil);
    return result([db.projects.filter((row) => before.has(row.ProjectId) && before.get(row.ProjectId) !== JSON.stringify(row)).map((row) => ({ ProjectId: row.ProjectId }))]);
  }
  if (sqlText.includes('CREATE TABLE #RequestedTasks')) {
    const requested = (value) => new Set(String(value || '').split(',').map((entry) => entry.trim().toUpperCase()).filter(Boolean));
    const projectIds = requested(params.projectIds);
    const wbsIds = requested(params.wbsIds);
    const taskIds = requested(params.taskIds);
    const snapshot = snapshotRecordsets(db, sicil, Boolean(params.isAdmin), Boolean(params.canAssignAllCorporate));
    const projectedTasks = snapshot[3]
      .filter((row) => taskIds.has(String(row.TaskId).toUpperCase()))
      .map((row) => {
        const identityVisible = creatorIdentityVisible(db, row, sicil, {
          hasFullScope: Boolean(params.hasFullScope),
          canAssignAllCorporate: Boolean(params.canAssignAllCorporate)
        });
        const creator = identityVisible
          ? db.people.find((person) => Number(person.Sicil) === Number(row.CreatedBySicil))
          : null;
        return {
          ...row,
          VisibleCreatedBySicil: identityVisible ? row.CreatedBySicil : null,
          CreatedByName: creator?.DisplayName || null
        };
      });
    const projectedAssignees = sqlText.includes('LEFT JOIN #DirectoryNames pd')
      ? taskScopedAssigneeRows(db, taskIds, sicil, Boolean(params.isAdmin), { exposeTaskScopedAvatar: true })
      : snapshot[4].filter((row) => taskIds.has(String(row.TaskId).toUpperCase()));
    return result([
      snapshot[0].filter((row) => projectIds.has(String(row.ProjectId).toUpperCase())),
      snapshot[1].filter((row) => projectIds.has(String(row.ProjectId).toUpperCase())),
      snapshot[2].filter((row) => wbsIds.has(String(row.WbsId).toUpperCase())),
      projectedTasks,
      projectedAssignees,
      snapshot[5].filter((row) => taskIds.has(String(row.TaskId).toUpperCase()))
    ]);
  }
  if (sqlText.includes('SELECT TOP (1) CalendarId') && sqlText.includes('IsDefault = 1 AND IsActive = 1') && !sqlText.includes('@calendarId')) {
    const calendar = db.calendars.find((entry) => entry.IsDefault && entry.IsActive) || null;
    return result([calendar ? [{ CalendarId: calendar.CalendarId }] : []]);
  }
  if (sqlText.includes('FROM dbo.MR_Calendars WITH (UPDLOCK, HOLDLOCK)') && sqlText.includes('@calendarId')) {
    const calendar = db.calendars.find((entry) => sameGuid(entry.CalendarId, params.calendarId) && entry.IsActive);
    return result([calendar ? [{ CalendarId: calendar.CalendarId }] : []]);
  }

  /* ── Görev tarih değişikliği talepleri ───────────────────── */
  if (sqlText.includes('UPDATE dbo.MR_ScheduleRequestNotifications')) {
    const row = db.taskScheduleChangeRequests.find((r) => sameGuid(r.RequestId, params.requestId)
      && (r.RequesterSicil === params.sicil || r.DecisionOwnerSicil === params.sicil) && sameVersion(r.RowVersion, params.eventVersion));
    if (row) {
      let notification = db.scheduleNotifications.find((n) => sameGuid(n.RequestId, params.requestId) && n.Sicil === params.sicil);
      if (!notification) { notification = { RequestId: params.requestId, Sicil: params.sicil }; db.scheduleNotifications.push(notification); }
      notification.ReadVersion = params.eventVersion;
      if (params.dismiss) notification.DismissedVersion = params.eventVersion;
    }
    return result([[]]);
  }
  if (sqlText.includes('AS UnreadCount')) {
    throwIfScheduleChangeSchemaMissing(db);
    const rows = scheduleRequestRows(db, params.sicil).filter((r) => r.TaskAvailable && disclosureAllowed(db, r, params));
    const actionable = (r) => r.Status === 'PENDING' && r.DecisionOwnerSicil === params.sicil;
    const visible = rows.filter((r) => actionable(r) || !sameVersion(db.scheduleNotifications.find((n) => sameGuid(n.RequestId, r.RequestId) && n.Sicil === params.sicil)?.DismissedVersion, r.RowVersion));
    if (params.evidenceSnapshotLimit == null) {
      return result([[{ UnreadCount: visible.filter((r) => r.IsUnread).length, PendingCount: rows.filter(actionable).length }], visible.slice(0, params.limit)]);
    }
    // Her sayaç kendi nüfusunu ayrı ve sınırlı yoklar (gerçek sorgudaki TOP (@evidenceSnapshotLimit + 1)).
    const limit = params.evidenceSnapshotLimit;
    const unread = visible.filter((r) => r.IsUnread).slice(0, limit + 1);
    const pending = rows.filter(actionable).slice(0, limit + 1);
    const counted = (list, flags) => (list.length > limit ? [] : list.map((r) => ({ TaskId: r.TaskId, CurrentProjectId: r.LiveProjectId, ...flags })));
    return result([[{ UnreadCount: unread.length > limit ? null : unread.length, PendingCount: pending.length > limit ? null : pending.length }],
      visible.slice(0, params.limit).map((r) => ({ ...r, IsPending: actionable(r) ? 1 : 0 })),
      [...counted(unread, { CountsUnread: 1, CountsPending: 0 }), ...counted(pending, { CountsUnread: 0, CountsPending: 1 })]]);
  }
  if (sqlText.includes('DECLARE @safePage') || sqlText.includes('#ScheduleEvidenceSnapshot')) {
    throwIfScheduleChangeSchemaMissing(db);
    const fold = (value) => String(value || '').toLocaleLowerCase('tr-TR').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const contains = (value, query) => fold(value).includes(fold(query));
    const rows = scheduleRequestRows(db, params.sicil).filter((r) => (disclosureAllowed(db, r, params) || (params.evidenceSnapshotLimit != null && !r.TaskAvailable)) && (!params.projectId || sameGuid(r.ProjectId, params.projectId))
      && (!params.taskId || sameGuid(r.TaskId, params.taskId)) && (!params.status || r.Status === params.status)
      && (!params.from || isoDate(r.CreatedAt) >= params.from) && (!params.to || isoDate(r.CreatedAt) <= params.to)
      && (!params.requester || contains(r.RequesterName, params.requester) || String(r.RequesterSicil) === params.requester)
      && (!params.search || contains((params.evidenceSnapshotLimit == null
        ? [r.TaskTitle, r.ProjectName, r.ProjectCode, r.RequesterName, r.RequesterMessage]
        : [r.TaskTitle, r.ProjectName, r.ProjectCode, r.RequesterName, r.DecisionOwnerName,
          params.searchRequesterMessage ? r.RequesterMessage : '', params.searchDecisionMessage ? r.DecisionMessage : '']).join(' '), params.search)));
    const pending = rows.filter((r) => r.Status === 'PENDING' && r.DecisionOwnerSicil === params.sicil && r.TaskAvailable);
    const sent = rows.filter((r) => r.RequesterSicil === params.sicil);
    const history = rows.filter((r) => r.Status !== 'PENDING' || !r.TaskAvailable);
    const filtered = { pending, sent, history, all: rows }[params.tab];
    if (params.evidenceSnapshotLimit != null && filtered.length > params.evidenceSnapshotLimit) { const error = new Error('AI_TOOL_RESULT_TOO_LARGE'); error.number = 51001; throw error; }
    const page = Math.min(params.page, Math.max(0, Math.ceil(filtered.length / params.pageSize) - 1));
    return result([[{ Total: rows.length, PendingCount: params.evidenceSnapshotLimit == null ? pending.length : filtered.filter((r) => pending.includes(r)).length, SentCount: params.evidenceSnapshotLimit == null ? sent.length : filtered.filter((r) => sent.includes(r)).length, HistoryCount: params.evidenceSnapshotLimit == null ? history.length : filtered.filter((r) => history.includes(r)).length }],
      [{ Total: filtered.length, Page: page }], filtered.slice(page * params.pageSize, (page + 1) * params.pageSize)
        .map((r) => (params.evidenceSnapshotLimit == null ? r : { ...r, CurrentProjectId: r.LiveProjectId }))]);
  }
  if (sqlText.includes('FROM dbo.MR_TaskScheduleChangeRequests r WITH (UPDLOCK, HOLDLOCK)')
    && sqlText.includes('t.RowVersion AS TaskRowVersion')) {
    throwIfScheduleChangeSchemaMissing(db);
    const entry = db.taskScheduleChangeRequests.find((row) => sameGuid(row.RequestId, params.requestId));
    const task = entry ? taskById(db, entry.TaskId) : null;
    const project = task ? projectById(db, task.ProjectId) : null;
    const defaultCalendar = db.calendars.find((calendar) => calendar.IsDefault && calendar.IsActive) || null;
    return result([entry && task && project?.IsActive ? [{
      ...entry,
      ProjectId: task.ProjectId,
      TaskTitle: task.Title,
      CalendarId: task.CalendarId,
      IsMilestone: task.IsMilestone,
      PlannedDurationDays: task.PlannedDurationDays,
      PlannedStart: task.PlannedStart,
      PlannedFinish: task.PlannedFinish,
      TargetFinish: task.TargetFinish,
      TaskRowVersion: task.RowVersion,
      EffectiveCalendarId: task.CalendarId || project.CalendarId || defaultCalendar?.CalendarId || null
    }] : []]);
  }
  if (sqlText.includes('SELECT TOP (1) t.*')
    && sqlText.includes('AS IsRequesterAssignee')
    && sqlText.includes('FROM dbo.MR_Tasks t WITH (UPDLOCK, HOLDLOCK)')) {
    const task = taskById(db, params.taskId);
    const project = task ? projectById(db, task.ProjectId) : null;
    const defaultCalendar = db.calendars.find((calendar) => calendar.IsDefault && calendar.IsActive) || null;
    if (!task || !project?.IsActive) return result([[]]);
    const decisionCandidates = [
      [task.CreatedBySicil],
      [project.SourceType === 'MANUAL' ? project.LeadSicil : null],
      db.projectAccess.filter((entry) => sameGuid(entry.ProjectId, task.ProjectId)
        && entry.IsActive && entry.AccessLevel === 'FULL').map((entry) => entry.Sicil),
      db.corporateProjectAccess.filter((entry) => project.SourceType === 'CORPORATE'
        && String(entry.ProjectCode).toUpperCase() === String(project.ProjectCode || '').toUpperCase()).map((entry) => entry.Sicil)
    ].flatMap((group) => group
      .filter((candidate) => candidate != null)
      .sort((left, right) => Number(left) - Number(right)));
    const effectiveDecisionOwner = decisionCandidates.find(
      (candidate) => candidate != null && Number(candidate) !== Number(params.sicil)
    ) ?? null;
    return result([[{
      ...task,
      EffectiveCalendarId: task.CalendarId || project.CalendarId || defaultCalendar?.CalendarId || null,
      EffectiveDecisionOwnerSicil: effectiveDecisionOwner,
      IsRequesterAssignee: db.taskAssignees.some((entry) => sameGuid(entry.TaskId, task.TaskId)
        && Number(entry.Sicil) === Number(params.sicil)) ? 1 : 0
    }]]);
  }
  if (sqlText.includes('INSERT dbo.MR_TaskScheduleChangeRequests(')) {
    throwIfScheduleChangeSchemaMissing(db);
    const now = new Date().toISOString();
    const cancelledRequests = [];
    for (const entry of db.taskScheduleChangeRequests) {
      if (!sameGuid(entry.TaskId, params.taskId)
        || Number(entry.RequesterSicil) !== Number(params.requesterSicil)
        || entry.Status !== 'PENDING') continue;
      entry.Status = 'CANCELLED';
      entry.DecidedAt = now;
      entry.DecisionBySicil = params.requesterSicil;
      entry.DecisionMessage = 'Yeni tarih talebiyle değiştirildi.';
      entry.RowVersion = nextVersion();
      cancelledRequests.push({ RequestId: entry.RequestId });
    }
    db.taskScheduleChangeRequests.push({
      RequestId: guid(params.requestId),
      TaskId: guid(params.taskId),
      TaskTitleSnapshot: taskById(db, params.taskId)?.Title,
      ProjectIdSnapshot: taskById(db, params.taskId)?.ProjectId,
      ProjectNameSnapshot: projectById(db, taskById(db, params.taskId)?.ProjectId)?.ProjectName,
      ProjectCodeSnapshot: projectById(db, taskById(db, params.taskId)?.ProjectId)?.ProjectCode,
      RequesterSicil: params.requesterSicil,
      DecisionOwnerSicil: params.decisionOwnerSicil,
      OriginalPlannedStart: nullableDate(params.originalPlannedStart),
      ProposedPlannedStart: nullableDate(params.proposedPlannedStart),
      OriginalPlannedFinish: nullableDate(params.originalPlannedFinish),
      ProposedPlannedFinish: nullableDate(params.proposedPlannedFinish),
      OriginalTargetFinish: nullableDate(params.originalTargetFinish),
      ProposedTargetFinish: nullableDate(params.proposedTargetFinish),
      RequesterMessage: params.requesterMessage ?? null,
      Status: 'PENDING',
      CreatedAgainstTaskVersion: params.taskVersion,
      CreatedAt: now,
      DecidedAt: null,
      DecisionBySicil: null,
      DecisionMessage: null,
      RowVersion: nextVersion()
    });
    return result([cancelledRequests]);
  }
  if (sqlText.includes('UPDATE dbo.MR_Tasks')
    && sqlText.includes('PlannedDurationDays = @plannedDuration')
    && sqlText.includes("Status = 'ACCEPTED'")) {
    throwIfScheduleChangeSchemaMissing(db);
    const task = taskById(db, params.taskId);
    const entry = db.taskScheduleChangeRequests.find((row) => sameGuid(row.RequestId, params.requestId));
    if (task) {
      task.PlannedStart = nullableDate(params.plannedStart);
      task.PlannedFinish = nullableDate(params.plannedFinish);
      task.PlannedDurationDays = params.plannedDuration ?? null;
      task.TargetFinish = nullableDate(params.targetFinish);
      task.RowVersion = nextVersion();
    }
    if (entry?.Status === 'PENDING') {
      entry.Status = 'ACCEPTED';
      entry.DecidedAt = new Date().toISOString();
      entry.DecisionBySicil = params.sicil;
      entry.DecisionMessage = params.message ?? null;
      entry.RowVersion = nextVersion();
    }
    return result([[]]);
  }
  if (sqlText.includes('UPDATE dbo.MR_TaskScheduleChangeRequests')
    && !sqlText.includes('DELETE dbo.MR_Tasks') && (sqlText.includes("Status = 'STALE'") || sqlText.includes("Status = 'REJECTED'"))) {
    throwIfScheduleChangeSchemaMissing(db);
    const entry = db.taskScheduleChangeRequests.find((row) => sameGuid(row.RequestId, params.requestId)
      && row.Status === 'PENDING');
    if (entry) {
      entry.Status = sqlText.includes("Status = 'STALE'") ? 'STALE' : 'REJECTED';
      entry.DecidedAt = new Date().toISOString();
      entry.DecisionBySicil = params.sicil;
      entry.DecisionMessage = params.message ?? null;
      entry.RowVersion = nextVersion();
    }
    return result([[]]);
  }
  if (sqlText.includes('FROM dbo.MR_TaskScheduleChangeRequests r')) {
    throwIfScheduleChangeSchemaMissing(db);
    return result([scheduleRequestRows(db, params.sicil, params.requestId || null)]);
  }
  if (sqlText.includes('AS PlanCalendarId') && sqlText.includes('FROM dbo.MR_Projects p')) {
    const project = projectById(db, params.projectId);
    const defaultCalendar = db.calendars.find((entry) => entry.IsDefault && entry.IsActive) || null;
    const calendar = [params.calendarId, project?.CalendarId, defaultCalendar?.CalendarId]
      .map((calendarId) => db.calendars.find((entry) => entry.IsActive && sameGuid(entry.CalendarId, calendarId)))
      .find(Boolean) || null;
    if (!project || !calendar) return result([[]]);
    const rows = calendarDates(calendar).map((row) => ({ PlanCalendarId: calendar.CalendarId, ...row }));
    return result([rows]);
  }
  if (sqlText.includes('FROM dbo.MR_CalendarWorkingDays') && sqlText.includes('@calendarId')) {
    const calendar = db.calendars.find((entry) => sameGuid(entry.CalendarId, params.calendarId) && entry.IsActive) || null;
    return result([
      calendar ? [{ CalendarId: calendar.CalendarId, Name: calendar.Name, TimeZone: calendar.TimeZone }] : [],
      (calendar?.WorkingDays || []).map((Weekday) => ({ Weekday })),
      (calendar?.Holidays || []).map((holiday) => ({
        HolidayDate: holiday.date,
        Name: holiday.name,
        ShortName: holiday.short ?? holiday.name
      }))
    ]);
  }
  // Hatırlatma gönderme yetkisi: kullanıcı görevi GÖRÜYOR mu?
  if (sqlText.includes('SELECT TOP (1) t.TaskId') && sqlText.includes('MR_V_CorporateProjectAccess')) {
    const task = db.tasks.find((entry) => sameGuid(entry.TaskId, params.taskId)) || null;
    const project = task ? projectById(db, task.ProjectId) : null;
    if (!task || !project?.IsActive) return result([[]]);
    const code = String(project.ProjectCode || '').toUpperCase();
    // Kurumsal rol satırları YALNIZCA kurumsal projelerde geçerlidir: iki
    // görünüm ayrı kurumsal kaynaklardan beslenir, kod çakışması manuel bir
    // projeye yetki taşımamalıdır.
    const corporate = project.SourceType === 'CORPORATE'
      && db.corporateProjectAccess.some((entry) => entry.Sicil === params.sicil
        && String(entry.ProjectCode).toUpperCase() === code);
    const granted = db.projectAccess.some((entry) => entry.IsActive
      && entry.Sicil === params.sicil
      && ['FULL', 'READ'].includes(entry.AccessLevel)
      && sameGuid(entry.ProjectId, task.ProjectId));
    const manualLead = project.SourceType === 'MANUAL' && project.LeadSicil === params.sicil;
    const creator = task.CreatedBySicil != null && Number(task.CreatedBySicil) === Number(params.sicil);
    const assigned = db.taskAssignees.some((entry) => sameGuid(entry.TaskId, task.TaskId)
      && (entry.Sicil === params.sicil
        || db.executiveScope.some((scope) => scope.ManagerSicil === params.sicil && scope.EmployeeSicil === entry.Sicil)));
    const currentAdmin = params.isAdmin === undefined && db.systemAdminSicils.includes(params.sicil);
    const visible = params.isAdmin || currentAdmin || corporate || manualLead || creator || granted || assigned;
    return result([visible ? [{ TaskId: task.TaskId }] : []]);
  }

  /* ── Outlook takvim abonelikleri ──────────────────────────── */
  if (sqlText.includes('MR_TaskOutlookSubscriptions')) {
    return runOutlookQuery(db, sqlText, params);
  }
  // Kurumsal dizinden TEK kullanıcının adresi (Sicil → kullanıcı adı → adres).
  if (sqlText.includes('SELECT TOP (1) pd.Sicil') && sqlText.includes('directory.EmailAddress AS Email')) {
    const person = db.people.find((entry) => entry.Sicil === params.sicil) || null;
    if (!person) return result([[]]);
    const username = person.Username ? String(person.Username).trim() : '';
    const directory = username
      ? db.corporateUsers.find((candidate) => String(candidate.Name || '').trim() === username
        && String(candidate.EmailAddress || '').trim() !== '')
      : null;
    return result([[{
      Sicil: person.Sicil,
      Name: person.DisplayName ?? null,
      Username: person.Username ?? null,
      Email: directory ? String(directory.EmailAddress).trim() : null
    }]]);
  }
  // Görev + kullanıcı GÖRÜNÜRLÜĞÜ (Outlook daveti için).
  if (sqlText.includes('AS Visible') && sqlText.includes('WHERE t.TaskId = @taskId')) {
    const task = taskById(db, params.taskId);
    if (!task) return result([[]]);
    const project = projectById(db, task.ProjectId);
    if (!project?.IsActive) return result([[]]);
    return result([[{
      TaskId: task.TaskId,
      ProjectId: task.ProjectId,
      Title: task.Title,
      Status: task.Status,
      TargetFinish: task.TargetFinish,
      PlannedFinish: task.PlannedFinish,
      ProjectCode: project.ProjectCode ?? null,
      ProjectName: project.ProjectName ?? null,
      Visible: taskVisibleToSicil(db, task, params.sicil)
    }]]);
  }

  /* ── Görev hatırlatma e-postaları ─────────────────────────── */
  // Yazma dalı ÖNCE denenir: upsert metni de `FROM dbo.MR_ReminderSettings`
  // içerdiği için okuma dalı sırada önde olsaydı kaydı sessizce yutardı.
  if (sqlText.includes('UPDATE dbo.MR_ReminderSettings')) {
    if (db.reminderSchemaMissing) {
      const error = new Error("Invalid object name 'dbo.MR_ReminderSettings'.");
      error.number = 208;
      throw error;
    }
    // İyimser kilit: satır sürümü verilmişse ve eşleşmiyorsa hiçbir alan yazılmaz.
    if (params.checkRowVersion && (db.reminderSettings
      ? !sameVersion(db.reminderSettings.RowVersion, params.rowVersion) : params.rowVersion != null)) {
      return result([[]]);
    }
    const existing = db.reminderSettings;
    db.reminderSettings = {
      ...existing,
      AutomaticEnabled: params.automaticEnabled ? 1 : 0,
      WindowValue: params.windowValue,
      WindowUnit: params.windowUnit,
      FrequencyValue: params.frequencyValue,
      FrequencyUnit: params.frequencyUnit,
      SubjectTemplate: params.subjectTemplate,
      BodyTemplate: params.bodyTemplate,
      UpdatedAt: new Date().toISOString(),
      UpdatedBySicil: params.actorSicil ?? null,
      RowVersion: nextVersion()
    };
    if (sqlText.includes('OverdueEnabled')) {
      db.reminderSettings.OverdueEnabled = params.overdueEnabled ?? existing?.OverdueEnabled ?? false;
      db.reminderSettings.OverdueFrequencyDays = params.overdueFrequencyDays ?? existing?.OverdueFrequencyDays ?? 1;
      db.reminderSettings.ConsolidatedSubjectTemplate = params.consolidatedSubject ?? existing?.ConsolidatedSubjectTemplate ?? null;
      db.reminderSettings.ConsolidatedBodyTemplate = params.consolidatedBody ?? existing?.ConsolidatedBodyTemplate ?? null;
    }
    return result([[{ ...db.reminderSettings, SettingsId: 1, ConsolidationReady: sqlText.includes('OverdueEnabled') }]]);
  }
  if (sqlText.includes('OUTER APPLY (SELECT TOP (1) * FROM dbo.MR_ReminderSettings')) {
    if (db.reminderSchemaMissing) {
      const error = new Error("Invalid object name 'dbo.MR_ReminderSettings'.");
      error.number = 208;
      throw error;
    }
    const settings = db.reminderSettings;
    return result([[{ SettingsId: settings ? 1 : null, ...settings,
      ConsolidationReady: db.reminderConsolidationReady }]]);
  }
  if (sqlText.includes('FROM dbo.MR_Tasks t') && sqlText.includes('p.ProjectCode, p.ProjectName') && sqlText.includes('WHERE t.TaskId = @taskId')) {
    const task = db.tasks.find((entry) => sameGuid(entry.TaskId, params.taskId));
    if (!task) return result([[]]);
    const project = projectById(db, task.ProjectId);
    // Gerçek sorgu `p.IsActive = 1` ile birleştirir: devre dışı bırakılmış bir
    // projenin görevi gönderim aşamasında artık yüklenemez.
    if (!project?.IsActive) return result([[]]);
    return result([[{
      TaskId: task.TaskId,
      ProjectId: task.ProjectId,
      Title: task.Title,
      Description: task.Description,
      Keyword: task.Keyword,
      Status: task.Status,
      Priority: task.Priority,
      TargetFinish: task.TargetFinish,
      PlannedStart: task.PlannedStart,
      PlannedFinish: task.PlannedFinish,
      ProjectCode: project?.ProjectCode ?? null,
      ProjectName: project?.ProjectName ?? null
    }]]);
  }
  if (sqlText.includes('CAST(ISNULL(p.IsActive, 0) AS int) AS IsActive') && sqlText.includes('WHERE t.TaskId = @taskId')) {
    // Yükleme boş döndüğünde nedeni ayırt eden tanı sorgusu: görev yoksa hiç
    // satır, varsa projesinin etkinlik durumu döner.
    const task = db.tasks.find((entry) => sameGuid(entry.TaskId, params.taskId));
    if (!task) return result([[]]);
    const project = projectById(db, task.ProjectId);
    return result([[{ IsActive: project?.IsActive ? 1 : 0 }]]);
  }
  if (sqlText.includes('directory.EmailAddress AS Email')) {
    // Sorumlu → HR02 kullanıcı adı → DC01_userr.Name → EmailAddress zinciri.
    const rows = db.taskAssignees
      .filter((entry) => sameGuid(entry.TaskId, params.taskId))
      .map((entry) => {
        const person = db.people.find((candidate) => candidate.Sicil === entry.Sicil) || null;
        const username = person?.Username ? String(person.Username).trim() : '';
        const directory = username
          ? db.corporateUsers.find((candidate) => String(candidate.Name || '').trim() === username
            && String(candidate.EmailAddress || '').trim() !== '')
          : null;
        return {
          Sicil: entry.Sicil,
          Name: person?.DisplayName ?? null,
          Username: person?.Username ?? null,
          Email: directory ? String(directory.EmailAddress).trim() : null
        };
      });
    return result([rows]);
  }
  if (sqlText.includes('FROM dbo.MR_Tasks t') && sqlText.includes('@horizonDays')) {
    // Pencere `@today` parametresinden okunur, süreç saatinden DEĞİL. Gerçek
    // sorgu da öyle yapar (`TargetFinish >= @today`); duvar saati kullanılınca
    // sabit terminli sınamalar o tarih geçtiği gün topluca kırılıyordu.
    const start = params.today
      ? new Date(`${String(params.today).slice(0, 10)}T00:00:00`)
      : (() => { const value = new Date(); value.setHours(0, 0, 0, 0); return value; })();
    const horizon = new Date(start);
    horizon.setDate(horizon.getDate() + Number(params.horizonDays || 7));
    const rows = db.tasks.filter((task) => {
      const project = projectById(db, task.ProjectId);
      if (!project?.IsActive) return false;
      if (!task.TargetFinish) return false;
      if (['done', 'completed', 'cancelled'].includes(String(task.Status || '').toLowerCase())) return false;
      const due = new Date(`${task.TargetFinish}T00:00:00`);
      if (due < start || due > horizon) return false;
      return db.taskAssignees.some((entry) => sameGuid(entry.TaskId, task.TaskId));
    }).map((task) => ({
      TaskId: task.TaskId,
      ProjectId: task.ProjectId,
      Title: task.Title,
      Status: task.Status,
      TargetFinish: task.TargetFinish
    }));
    // Aday seçimi ile gönderim öncesi yeniden yükleme ARASINA girebilmek için
    // dikiş. Aday sorgusu etkin olmayan projeleri zaten eler; sınamalar bu
    // kancayı kullanmadan `REMINDER_TASK_SQL` içindeki `p.IsActive = 1`
    // yüklemine hiç ulaşamıyordu.
    db.onCandidatesSelected?.(rows);
    return result([rows]);
  }
  if (sqlText.includes("ReminderKind = 'AUTOMATIC'") && sqlText.includes('INSERT dbo.MR_TaskReminderLog')) {
    // Benzersiz dizin taklidi: aynı (TaskId, SlotKey) ikinci kez sahiplenilemez.
    const existing = db.taskReminderLog.find((entry) => sameGuid(entry.TaskId, params.taskId)
      && entry.SlotKey === params.slotKey
      && entry.ReminderKind === 'AUTOMATIC');
    const version = db.reminderSettings?.RowVersion ?? null;
    if (params.checkSettingsVersion && (params.expectedSettingsVersion
      ? !Buffer.from(version || []).equals(params.expectedSettingsVersion) : db.reminderSettings != null)) {
      return result([[{ TaskReminderLogId: null }]]);
    }
    if (existing) {
      // TERK EDİLMİŞ kaydın yeniden sahiplenilmesi: süreç gönderim sırasında
      // sonlandığında satır `PENDING` kalır ve eşik geçtikten sonra o aralık
      // yeniden denenebilir olmalıdır.
      const staleMinutes = Math.max(1, Number(params.staleMinutes) || 30);
      const staleBefore = Date.now() - (staleMinutes * 60000);
      const active = existing.CompletedAt == null || legacyDeliveryActive(existing.FailureCode);
      const abandoned = existing.Status === 'PENDING' && (
        (active && Date.parse(existing.CompletedAt || existing.CreatedAt) < staleBefore)
        || (existing.CompletedAt != null && existing.FailureCode === 'RECIPIENTS_PENDING'));
      if (!abandoned) return result([[{ TaskReminderLogId: null }]]);
      const unstarted = existing.FailureCode?.startsWith('ABANDONED:') && existing.FailureCode.endsWith(':NEW')
        && existing.RecipientDigest == null && existing.RecipientCount === 0;
      existing.Status = 'PENDING';
      existing.RequestedBySicil = params.actorSicil ?? null;
      existing.FailureCode = unstarted ? params.freshClaimCode : params.claimCode ?? 'ABANDONED';
      const now = new Date().toISOString();
      if (!params.reclaimOnly) existing.CreatedAt = now;
      existing.CompletedAt = params.reclaimOnly ? now : null;
      return result([[{ TaskReminderLogId: existing.TaskReminderLogId, Reclaimed: !unstarted }]]);
    }
    if (params.reclaimOnly) return result([[{ TaskReminderLogId: null }]]);
    const logId = db.nextTaskReminderLogId++;
    db.taskReminderLog.push({
      TaskReminderLogId: logId,
      TaskId: guid(params.taskId),
      ProjectId: guid(params.projectId),
      ReminderKind: 'AUTOMATIC',
      SlotKey: params.slotKey,
      Status: 'PENDING',
      RecipientCount: 0,
      RecipientDigest: null,
      FailureCode: params.freshClaimCode ?? null,
      RequestedBySicil: params.actorSicil ?? null,
      CreatedAt: new Date().toISOString(),
      CompletedAt: null
    });
    return result([[{ TaskReminderLogId: logId }]]);
  }
  function expiredBulkClaim(entry) {
    if (!sqlText.includes('FROM dbo.MR_ReminderMessages expired')) return false;
    const message = db.reminderMessages.find(({ ReminderMessageId }) => ReminderMessageId === entry.ReminderMessageId);
    return message?.Status === 'PENDING' && message.FailureCode === 'CLAIMED_NOT_STARTED'
      && Date.parse(message.CreatedAt) < Date.now() - 90000;
  }
  if (sqlText.includes("ReminderKind = 'MANUAL'") && sqlText.includes('ORDER BY CreatedAt DESC, TaskReminderLogId DESC')) {
    const rows = db.taskReminderLog
      .filter((entry) => sameGuid(entry.TaskId, params.taskId)
        && entry.ReminderKind === 'MANUAL'
        && Number(entry.RequestedBySicil) === Number(params.actorSicil)
        // Başarısız gönderim aralığı tutmaz (gerçek sorgu: Status <> 'FAILED').
        && entry.Status !== 'FAILED' && !expiredBulkClaim(entry))
      .sort((left, right) => Date.parse(right.CreatedAt) - Date.parse(left.CreatedAt) || right.TaskReminderLogId - left.TaskReminderLogId);
    return result([rows.slice(0, 1).map((entry) => ({ CreatedAt: entry.CreatedAt }))]);
  }
  if (sqlText.includes("SELECT @taskId, @projectId, 'MANUAL'")) {
    // Koşullu ekleme: aralık dolmadan ikinci bir elle gönderim sahiplenilemez.
    const threshold = params.intervalStart ? new Date(params.intervalStart).getTime() : null;
    if (threshold != null && !Number.isNaN(threshold)) {
      const recent = db.taskReminderLog.some((entry) => sameGuid(entry.TaskId, params.taskId)
        && entry.ReminderKind === 'MANUAL'
        && Number(entry.RequestedBySicil) === Number(params.actorSicil)
        && entry.Status !== 'FAILED' && !expiredBulkClaim(entry)
        && new Date(entry.CreatedAt).getTime() > threshold);
      if (recent) return result([[]]);
    }
    const logId = db.nextTaskReminderLogId++;
    db.taskReminderLog.push({
      TaskReminderLogId: logId,
      TaskId: guid(params.taskId),
      ProjectId: guid(params.projectId),
      ReminderKind: 'MANUAL',
      SlotKey: params.slotKey,
      Status: 'PENDING',
      RecipientCount: 0,
      RecipientDigest: null,
      FailureCode: null,
      RequestedBySicil: params.actorSicil ?? null,
      CreatedAt: new Date().toISOString(),
      CompletedAt: null
    });
    return result([[{ TaskReminderLogId: logId }]]);
  }
  if (sqlText.includes('SET CompletedAt = NULL, CreatedAt = SYSUTCDATETIME()')) {
    const entry = db.taskReminderLog.filter((row) => sameGuid(row.TaskId, params.taskId)
      && row.ReminderKind === 'MANUAL' && Number(row.RequestedBySicil) === Number(params.actorSicil)
      && (!sqlText.includes('ReminderMessageId IS NULL') || row.ReminderMessageId == null))
      .sort((a, b) => b.TaskReminderLogId - a.TaskReminderLogId)[0];
    if (!entry || entry.Status !== 'PENDING' || entry.FailureCode !== 'RECIPIENTS_PENDING' || entry.CompletedAt == null
      || new Date(entry.CompletedAt).getTime() < Date.now() - params.resumeWindowMinutes * 60000) return result([[]]);
    const blockedByBulk = sqlText.includes('newer.ReminderMessageId IS NOT NULL') &&
      db.taskReminderLog.some((row) => sameGuid(row.TaskId, params.taskId) && row.ReminderKind === 'MANUAL'
        && Number(row.RequestedBySicil) === Number(params.actorSicil) && row.ReminderMessageId != null
        && row.Status !== 'FAILED' && !expiredBulkClaim(row) && row.TaskReminderLogId > entry.TaskReminderLogId
        && new Date(row.CreatedAt).getTime() > Date.now() - 5 * 60000);
    if (blockedByBulk) return result([[]]);
    entry.CompletedAt = null; entry.CreatedAt = new Date().toISOString(); entry.FailureCode = 'DELIVERY_IN_PROGRESS';
    return result([[{ TaskReminderLogId: entry.TaskReminderLogId }]]);
  }
  if (sqlText.includes("SET CompletedAt = SYSUTCDATETIME(), FailureCode = 'RECIPIENTS_PENDING'")) {
    if (sqlText.includes('FailureCode = @freshClaimCode')) {
      const index = db.taskReminderLog.findIndex((row) => row.ReminderKind === 'AUTOMATIC'
        && row.Status === 'PENDING' && sameGuid(row.TaskId, params.taskId) && row.SlotKey === params.slotKey);
      const entry = db.taskReminderLog[index];
      if (entry && entry.FailureCode === params.freshClaimCode && entry.RecipientDigest == null && entry.RecipientCount === 0) {
        db.taskReminderLog.splice(index, 1);
      }
      if (entry && entry.FailureCode === params.claimCode) {
        entry.CompletedAt = new Date().toISOString();
        entry.FailureCode = 'RECIPIENTS_PENDING';
      }
    } else {
      const entry = db.taskReminderLog.find((row) => row.TaskReminderLogId === Number(params.logId)
        && row.ReminderKind === 'MANUAL' && row.Status === 'PENDING' && row.CompletedAt == null);
      if (entry) {
        entry.CompletedAt = new Date().toISOString();
        entry.FailureCode = 'RECIPIENTS_PENDING';
      }
    }
    return result([[]]);
  }
  if (sqlText.includes('SELECT RecipientDigest, RecipientCount FROM dbo.MR_TaskReminderLog')) {
    return result([db.taskReminderLog.filter((row) => row.TaskReminderLogId === Number(params.logId)).map((row) => ({
      RecipientDigest: row.RecipientDigest, RecipientCount: row.RecipientCount
    }))]);
  }
  if (sqlText.includes('UPDATE dbo.MR_TaskReminderLog')) {
    const entry = db.taskReminderLog.find((row) => row.TaskReminderLogId === Number(params.logId)
      && (!params.claimCode || (row.ReminderKind === 'AUTOMATIC' && row.Status === 'PENDING'
        && [params.claimCode, params.freshClaimCode].includes(row.FailureCode))));
    if (entry) {
      entry.Status = params.status;
      if (!params.preserveRecipients) {
        entry.RecipientCount = params.recipientCount ?? 0;
        entry.RecipientDigest = params.recipientDigest ?? null;
      }
      const leased = entry.ReminderKind === 'AUTOMATIC' && legacyDeliveryActive(entry.FailureCode);
      entry.FailureCode = params.active && params.claimCode ? params.claimCode : params.failureCode ?? null;
      entry.CompletedAt = params.active ? (leased ? entry.CompletedAt : null) : new Date().toISOString();
    }
    return result([entry ? [{ TaskReminderLogId: entry.TaskReminderLogId }] : []]);
  }
  if (sqlText.includes('FROM dbo.MR_TaskReminderLog') && sqlText.includes('ORDER BY TaskReminderLogId DESC')) {
    if (db.reminderSchemaMissing) {
      const error = new Error("Invalid object name 'dbo.MR_TaskReminderLog'.");
      error.number = 208;
      throw error;
    }
    return result([[...db.taskReminderLog].reverse().slice(0, Number(params.limit || 20))]);
  }

  // Görev atama kapsamı denetimleri.
  if (sqlText.includes('SELECT TOP (1) ProjectId FROM dbo.MR_Projects')
    && sqlText.includes('WHERE ProjectId = @projectId AND IsActive = 1')) {
    const project = projectById(db, params.projectId);
    return result([project && project.IsActive ? [{ ProjectId: project.ProjectId }] : []]);
  }
  if (sqlText.includes('SELECT TOP (1) WbsId FROM dbo.MR_WBS')
    && sqlText.includes('ParentWbsId IS NULL')
    && sqlText.includes('@projectId')) {
    const root = db.wbs
      .filter((node) => sameGuid(node.ProjectId, params.projectId) && node.ParentWbsId == null)
      .sort((left, right) => (left.SortOrder ?? 0) - (right.SortOrder ?? 0)
        || String(left.Code || '').localeCompare(String(right.Code || '')))[0];
    return result([root ? [{ WbsId: root.WbsId }] : []]);
  }
  // Silmenin KAPSAM DIŞI görevlere yazıp yazmadığı denetimi.
  if (sqlText.includes('SELECT TOP (1) related.TaskId')) {
    const relatedIds = new Set();
    for (const task of db.tasks) {
      if (sameGuid(task.RecurrenceParentTaskId, params.taskId)) relatedIds.add(String(task.TaskId).toLowerCase());
    }
    for (const dependency of db.taskDependencies || []) {
      if (sameGuid(dependency.PredecessorTaskId, params.taskId)) relatedIds.add(String(dependency.TaskId).toLowerCase());
      if (sameGuid(dependency.TaskId, params.taskId)) relatedIds.add(String(dependency.PredecessorTaskId).toLowerCase());
    }
    relatedIds.delete(String(params.taskId).toLowerCase());
    const outside = [...relatedIds].find((relatedId) => {
      const relatedTask = taskById(db, relatedId);
      if (Number(relatedTask?.CreatedBySicil) === Number(params.managerSicil)) return false;
      const assignees = db.taskAssignees.filter((entry) => sameGuid(entry.TaskId, relatedId));
      if (!assignees.length) return true;
      return assignees.some((entry) => !db.executiveScope.some((scope) => scope.ManagerSicil === params.managerSicil
        && scope.EmployeeSicil === entry.Sicil));
    });
    return result([outside ? [{ TaskId: outside }] : []]);
  }
  if (sqlText.includes("WHERE ProjectId = @projectId AND SourceType = 'CORPORATE' AND IsActive = 1")) {
    const project = projectById(db, params.projectId);
    return result([project && project.SourceType === 'CORPORATE' && project.IsActive
      ? [{ ProjectId: project.ProjectId }]
      : []]);
  }
  if (sqlText.includes('FROM STRING_SPLIT(@sicils') && sqlText.includes('dbo.MR_V_ExecutiveScope')) {
    const sicils = String(params.sicils || '').split(',').map((value) => Number(value.trim())).filter(Boolean);
    const outside = sicils.filter((employee) => !db.executiveScope.some((entry) => entry.ManagerSicil === params.managerSicil
      && entry.EmployeeSicil === employee));
    return result([outside.map((value) => ({ Sicil: value }))]);
  }
  if (sqlText.includes('SELECT Sicil FROM dbo.MR_TaskAssignees WHERE TaskId = @taskId')) {
    return result([db.taskAssignees
      .filter((entry) => sameGuid(entry.TaskId, params.taskId))
      .map((entry) => ({ Sicil: entry.Sicil }))]);
  }
  if (sqlText.includes('FROM dbo.MR_TaskAssignees WITH (UPDLOCK, HOLDLOCK)')
    && sqlText.includes('WHERE TaskId = @taskId')) {
    return result([db.taskAssignees
      .filter((entry) => sameGuid(entry.TaskId, params.taskId))
      .map((entry) => ({ Sicil: entry.Sicil }))]);
  }
  if (sqlText.includes('FROM dbo.MR_TaskAssignees ta WITH (UPDLOCK, HOLDLOCK)')
    && sqlText.includes('WHERE t.ProjectId = @projectId AND ta.Sicil = @sicil')) {
    const assignment = db.taskAssignees.find((entry) => entry.Sicil === params.sicil
      && db.tasks.some((task) => sameGuid(task.TaskId, entry.TaskId)
        && sameGuid(task.ProjectId, params.projectId)
        && projectById(db, task.ProjectId)?.IsActive));
    return result([assignment ? [{ TaskId: assignment.TaskId }] : []]);
  }
  if (sqlText.includes('SELECT ta.Sicil')
    && sqlText.includes('FROM dbo.MR_TaskAssignees ta')
    && sqlText.includes('WHERE ta.TaskId = @taskId')) {
    const task = taskById(db, params.taskId);
    const project = task ? projectById(db, task.ProjectId) : null;
    if (!project?.IsActive) return result([[]]);
    return result([db.taskAssignees
      .filter((entry) => sameGuid(entry.TaskId, params.taskId))
      .filter((entry) => taskAssigneeIdentityVisible(db, task, project, entry.Sicil, params.sicil, params.isAdmin))
      .map((entry) => ({ Sicil: entry.Sicil }))]);
  }

  if (sqlText.includes('SELECT TOP (1) Sicil FROM dbo.MR_V_PeopleDirectory WHERE Sicil = @sicil')) {
    const person = db.people.find((entry) => entry.Sicil === params.sicil);
    return result([person ? [{ Sicil: person.Sicil }] : []]);
  }
  if (sqlText.includes('STRING_SPLIT(@sicils') && sqlText.includes('FROM dbo.MR_V_PeopleDirectory directory')) {
    const requested = new Set(String(params.sicils || '').split(',').map((value) => Number(value.trim())).filter(Number.isSafeInteger));
    return result([db.people.filter((entry) => requested.has(Number(entry.Sicil))).map((entry) => ({ Sicil: entry.Sicil }))]);
  }
  if (sqlText.includes('SELECT TOP (1) reserved.ProjectCode')) {
    const code = String(params.projectCode || '').toUpperCase();
    const reserved = db.corporateProjects.some((entry) => String(entry.ProjectCode).toUpperCase() === code)
      || db.projects.some((project) => project.SourceType === 'CORPORATE'
        && String(project.ProjectCode || '').toUpperCase() === code);
    return result([reserved ? [{ ProjectCode: code }] : []]);
  }
  if (sqlText.includes('SELECT TOP (1) SourceType')) {
    const project = params.isCreate ? null : projectById(db, params.projectId);
    const code = String(params.projectCode || '').toUpperCase();
    return result([
      project ? [{ SourceType: project.SourceType }] : [],
      db.corporateProjects.some((entry) => String(entry.ProjectCode).toUpperCase() === code) ? [{ ProjectCode: code }] : [],
      db.projects
        .filter((entry) => (params.isCreate || !sameGuid(entry.ProjectId, params.projectId))
          && String(entry.ProjectCode || '').toUpperCase() === code)
        .map((entry) => ({ ProjectId: entry.ProjectId }))
    ]);
  }

  // ── Kilitli tek satır okumaları ────────────────────────────
  const lockedIdSelect = sqlText.match(/SELECT TOP \(1\) (\w+)\s+FROM dbo\.(\w+) WITH \(UPDLOCK, HOLDLOCK\)\s+WHERE (\w+) = @(entityId|taskId)/);
  if (lockedIdSelect) {
    const [, column, table, whereColumn, parameter] = lockedIdSelect;
    const rows = tableRows(db, table).filter((row) => sameGuid(row[whereColumn], params[parameter]));
    return result([rows.slice(0, 1).map((row) => ({ [column]: row[column] }))]);
  }
  const lockedRowSelect = sqlText.match(/SELECT TOP \(1\)\s+\*\s+FROM dbo\.(\w+) WITH \(UPDLOCK, HOLDLOCK\)\s+WHERE (\w+) = @(entityId|id)/);
  if (lockedRowSelect) {
    const [, table, column, parameter] = lockedRowSelect;
    const rows = tableRows(db, table).filter((row) => sameGuid(row[column], params[parameter]));
    return result([rows.slice(0, 1).map((row) => ({ ...row }))]);
  }
  const plainRowSelect = sqlText.match(/SELECT TOP \(1\) \* FROM dbo\.(\w+) WHERE (\w+) = @id;/);
  if (plainRowSelect) {
    const [, table, column] = plainRowSelect;
    const rows = tableRows(db, table).filter((row) => sameGuid(row[column], params.id));
    return result([rows.slice(0, 1).map((row) => ({ ...row }))]);
  }
  if (sqlText.includes('SELECT WbsId, ProjectId, ParentWbsId')) {
    return result([db.wbs
      .filter((node) => sameGuid(node.ProjectId, params.projectId))
      .map((node) => ({ WbsId: node.WbsId, ProjectId: node.ProjectId, ParentWbsId: node.ParentWbsId }))]);
  }
  if (sqlText.includes('SELECT TaskId, PredecessorTaskId')) {
    const isSingleTaskDependencyRead = sqlText.includes('AND TaskId = @taskId');
    return result([db.taskDependencies
      .filter((entry) => sameGuid(entry.ProjectId, params.projectId)
        && (!isSingleTaskDependencyRead || sameGuid(entry.TaskId, params.taskId)))
      .map((entry) => ({
        TaskId: entry.TaskId,
        PredecessorTaskId: entry.PredecessorTaskId,
        DependencyType: entry.DependencyType,
        LagDays: entry.LagDays,
        LagValue: entry.LagValue,
        LagUnit: entry.LagUnit
      }))]);
  }
  if (sqlText.includes(';WITH ScopedWbsChain AS')) {
    const sicil = Number(params.sicil);
    const chain = new Set();
    for (const task of db.tasks.filter((row) => sameGuid(row.ProjectId, params.projectId) && db.taskAssignees.some((entry) => sameGuid(entry.TaskId, row.TaskId)
      && db.executiveScope.some((scope) => Number(scope.ManagerSicil) === sicil && Number(scope.EmployeeSicil) === Number(entry.Sicil))))) {
      let node = db.wbs.find((row) => sameGuid(row.WbsId, task.WbsId) && sameGuid(row.ProjectId, params.projectId));
      while (node && !chain.has(guid(node.WbsId))) {
        chain.add(guid(node.WbsId));
        node = db.wbs.find((row) => sameGuid(row.WbsId, node.ParentWbsId) && sameGuid(row.ProjectId, params.projectId));
      }
    }
    return result([chain.has(guid(params.wbsId)) ? [{ Found: 1 }] : []]);
  }
  if (sqlText.includes('SELECT DISTINCT dependency.TaskId')) {
    return result([db.taskDependencies
      .filter((entry) => sameGuid(entry.PredecessorTaskId, params.predecessorId))
      .map((entry) => ({ TaskId: entry.TaskId }))]);
  }
  if (sqlText.includes('SELECT TOP (1) 1 AS Found FROM dbo.MR_WBS WHERE ParentWbsId = @wbsId')) {
    const referenced = db.wbs.some((node) => sameGuid(node.ParentWbsId, params.wbsId))
      || db.tasks.some((task) => sameGuid(task.WbsId, params.wbsId));
    return result([referenced ? [{ Found: 1 }] : []]);
  }
  if (sqlText.includes('COUNT_BIG(*) AS TaskCount') && sqlText.includes('WHERE ProjectId = @projectId')) {
    const count = db.tasks.filter((task) => sameGuid(task.ProjectId, params.projectId)).length;
    return result([[{ TaskCount: count }]]);
  }
  if (sqlText.trim() === 'SELECT WbsId FROM dbo.MR_WBS WHERE ProjectId = @projectId;') {
    return result([db.wbs.filter((node) => sameGuid(node.ProjectId, params.projectId)).map((node) => ({ WbsId: node.WbsId }))]);
  }
  if (sqlText.includes('SELECT Sicil, AccessLevel, GrantSource')
    && sqlText.includes('FROM dbo.MR_ProjectAccess')) {
    return result([db.projectAccess
      .filter((entry) => sameGuid(entry.ProjectId, params.projectId) && entry.IsActive)
      .map((entry) => ({
        Sicil: entry.Sicil,
        AccessLevel: entry.AccessLevel,
        GrantSource: entry.GrantSource
      }))]);
  }

  // ── Yazma işlemleri ────────────────────────────────────────
  if (sqlText.includes('INSERT dbo.MR_Projects(')) {
    db.projects.push({
      ProjectId: guid(params.projectId),
      SourceType: 'MANUAL',
      ProjectCode: params.projectCode ?? null,
      ProjectName: params.projectName,
      ProjectTypeCode: null,
      ProjectTypeName: null,
      LeadSicil: params.leadSicil ?? null,
      DataDate: nullableDate(params.dataDate),
      ColorToken: params.colorToken ?? null,
      CalendarId: guid(params.calendarId),
      IsActive: 1,
      RowVersion: nextVersion()
    });
    db.wbs.push({
      WbsId: guid(params.rootWbsId),
      ProjectId: guid(params.projectId),
      ParentWbsId: null,
      Code: params.rootCode,
      Name: params.rootName,
      SortOrder: params.rootSort ?? null,
      SourceType: 'MANUAL',
      SourceKey: null,
      OutlineCode: null,
      WbsLevel: null,
      StatusCode: null,
      ElementTypeCode: null,
      RowVersion: nextVersion()
    });
    db.projectAccess.push({
      ProjectId: guid(params.projectId),
      Sicil: params.actorSicil,
      AccessLevel: 'FULL',
      GrantSource: 'OWNER',
      IsActive: 1
    });
    return result([[]]);
  }
  if (sqlText.includes('SET IsActive = 0') && sqlText.includes("SourceType = 'MANUAL'")) {
    const project = projectById(db, params.projectId);
    if (!project || project.SourceType !== 'MANUAL' || !project.IsActive || !sameVersion(project.RowVersion, params.version)) {
      // Gerçek SQL'de erişim kapatma aynı `@affected` koşuluna bağlı olmalıdır.
      // Koruma kaldırılırsa ikiz de eski hatayı üretir ve eski sürüm testi bunu
      // yakalar.
      if (!sqlText.includes('WHERE @affected > 0 AND ProjectId = @projectId')) {
        for (const access of db.projectAccess) {
          if (sameGuid(access.ProjectId, params.projectId)) access.IsActive = 0;
        }
      }
      return result([[{ Affected: 0 }]]);
    }
    project.IsActive = 0;
    project.RowVersion = nextVersion();
    for (const access of db.projectAccess) {
      if (sameGuid(access.ProjectId, params.projectId)) access.IsActive = 0;
    }
    return result([[{ Affected: 1 }]]);
  }
  if (sqlText.includes('UPDATE dbo.MR_Projects')) {
    const project = projectById(db, params.projectId);
    if (!project || !sameVersion(project.RowVersion, params.version)) return result([[{ Affected: 0 }]]);
    if (project.SourceType === 'MANUAL') {
      project.ProjectName = params.projectName;
      project.ProjectCode = params.projectCode ?? null;
      project.LeadSicil = params.leadSicil ?? null;
    }
    project.DataDate = nullableDate(params.dataDate);
    project.ColorToken = params.colorToken ?? null;
    project.CalendarId = guid(params.calendarId);
    project.RowVersion = nextVersion();
    return result([[{ Affected: 1 }]]);
  }
  if (sqlText.includes('SELECT TagName, ColorToken, IconKey')) {
    return result([db.projectTags
      .filter((tag) => sameGuid(tag.ProjectId, params.projectId))
      .slice()
      .sort((left, right) => (left.SortOrder ?? 0) - (right.SortOrder ?? 0))
      .map((tag) => ({ TagName: tag.TagName, ColorToken: tag.ColorToken ?? null, IconKey: tag.IconKey ?? null }))]);
  }
  if (sqlText.includes('DELETE dbo.MR_ProjectTags WHERE ProjectId = @projectId;')) {
    db.projectTags = db.projectTags.filter((tag) => !sameGuid(tag.ProjectId, params.projectId));
    return result([[]]);
  }
  if (sqlText.includes('INSERT dbo.MR_ProjectTags(')) {
    db.projectTags.push({
      ProjectId: guid(params.projectId),
      TagName: params.tagName,
      ColorToken: params.colorToken ?? null,
      IconKey: params.iconKey ?? null,
      SortOrder: params.sortOrder
    });
    return result([[]]);
  }
  if (sqlText.includes('INSERT dbo.MR_WBS(WbsId, ProjectId, ParentWbsId, Code, Name, SortOrder,')) {
    db.wbs.push({
      WbsId: guid(params.wbsId),
      ProjectId: guid(params.projectId),
      ParentWbsId: guid(params.parentWbsId),
      Code: params.code,
      Name: params.name,
      SortOrder: params.sortOrder ?? null,
      SourceType: 'MANUAL',
      SourceKey: null,
      OutlineCode: null,
      WbsLevel: null,
      StatusCode: null,
      ElementTypeCode: null,
      RowVersion: nextVersion()
    });
    return result([[]]);
  }
  if (sqlText.includes('UPDATE dbo.MR_WBS')) {
    const node = wbsById(db, params.wbsId);
    if (!node || !sameVersion(node.RowVersion, params.version)) return result([[{ Affected: 0 }]]);
    node.ParentWbsId = guid(params.parentWbsId);
    node.Code = params.code;
    node.Name = params.name;
    node.SortOrder = params.sortOrder ?? null;
    node.RowVersion = nextVersion();
    return result([[{ Affected: 1 }]]);
  }
  if (sqlText.includes('DELETE dbo.MR_WBS WHERE WbsId = @wbsId AND RowVersion = @version;')) {
    const node = wbsById(db, params.wbsId);
    if (!node || !sameVersion(node.RowVersion, params.version)) return result([[{ Affected: 0 }]]);
    db.wbs = db.wbs.filter((row) => !sameGuid(row.WbsId, params.wbsId));
    return result([[{ Affected: 1 }]]);
  }
  if (sqlText.includes('STRING_SPLIT(@taskDeleteIntentIds')) {
    const targets = new Set(params.taskDeleteIntentIds.split(',').map(guid));
    return result([db.tasks.filter((task) => targets.has(guid(task.TaskId)))
      .map(({ TaskId, ProjectId }) => ({ TaskId, ProjectId }))]);
  }
  if (sqlText.includes('STRING_SPLIT(@taskDeletionIds')) {
    const targets = new Set(params.taskDeletionIds.split(',').map(guid));
    const tasks = db.tasks.filter((task) => targets.has(guid(task.TaskId)));
    const projectIds = new Set(tasks.map((task) => guid(task.ProjectId)));
    return result([
      tasks.map((task) => ({ ...task })),
      db.taskAssignees.filter((entry) => targets.has(guid(entry.TaskId))),
      db.projects.filter((project) => projectIds.has(guid(project.ProjectId)))
    ]);
  }
  if (sqlText.includes('OPENJSON(@taskDeletionVersions)')) {
    const entries = JSON.parse(params.taskDeletionVersions);
    const targets = new Set(entries.map(({ taskId }) => guid(taskId)));
    const relatedTaskIds = new Set();
    db.taskDependencies = db.taskDependencies.filter((entry) => {
      const removed = targets.has(guid(entry.TaskId)) || targets.has(guid(entry.PredecessorTaskId));
      if (removed && !targets.has(guid(entry.TaskId))) relatedTaskIds.add(guid(entry.TaskId));
      return !removed;
    });
    for (const task of db.tasks) {
      const taskId = guid(task.TaskId);
      if (targets.has(taskId)) continue;
      if (targets.has(guid(task.RecurrenceParentTaskId))) {
        task.RecurrenceParentTaskId = null;
        task.RecurrenceOccurrenceDate = null;
        relatedTaskIds.add(taskId);
      }
      if (relatedTaskIds.has(taskId)) {
        task.UpdatedAt = new Date().toISOString();
        task.UpdatedBySicil = params.actorSicil;
        task.RowVersion = nextVersion();
      }
    }
    db.taskAssignees = db.taskAssignees.filter((entry) => !targets.has(guid(entry.TaskId)));
    for (const entry of db.taskScheduleChangeRequests) {
      if (targets.has(guid(entry.TaskId)) && entry.Status === 'PENDING') {
        entry.Status = 'STALE';
        entry.DecidedAt = new Date().toISOString();
        entry.DecisionBySicil = params.actorSicil;
        entry.DecisionMessage = 'İlgili görev silindi.';
        entry.RowVersion = nextVersion();
      }
    }
    const versions = new Map(entries.map(({ taskId, version }) => [guid(taskId), Buffer.from(version, 'hex')]));
    const beforeCount = db.tasks.length;
    db.tasks = db.tasks.filter((task) => {
      const expected = versions.get(guid(task.TaskId));
      return !expected || !sameVersion(task.RowVersion, expected);
    });
    return result([
      [{ Affected: beforeCount - db.tasks.length }],
      [...relatedTaskIds].map((TaskId) => ({ TaskId }))
    ]);
  }
  if (sqlText.includes('COUNT_BIG(*) AS ChildCount')) {
    const childCount = db.tasks.filter((task) => sameGuid(task.RecurrenceParentTaskId, params.parentId)).length;
    return result([[{ ChildCount: childCount }]]);
  }
  if (sqlText.includes('WHERE RecurrenceParentTaskId = @parentId') && sqlText.includes('RecurrenceOccurrenceDate = @occurrenceDate')) {
    const duplicate = db.tasks.find((task) => sameGuid(task.RecurrenceParentTaskId, params.parentId)
      && task.RecurrenceOccurrenceDate === nullableDate(params.occurrenceDate)
      && !sameGuid(task.TaskId, params.taskId));
    return result([duplicate ? [{ TaskId: duplicate.TaskId }] : []]);
  }
  if (sqlText.includes('SELECT TOP (1) 1 AS Used FROM dbo.MR_Tasks')) {
    const used = db.tasks.some((task) => sameGuid(task.ProjectId, params.projectId)
      && task.Keyword?.toLocaleLowerCase('tr-TR') === params.from.toLocaleLowerCase('tr-TR'));
    return result([used ? [{ Used: 1 }] : []]);
  }
  if (sqlText.includes('UPDATE dbo.MR_Tasks') && sqlText.includes('SET Keyword = @to')) {
    // Ad eşleşmesi harf duyarsızdır (veritabanı harmanlaması); yalnızca birebir
    // aynı olan satırlar elenir.
    const from = String(params.from ?? '');
    const to = params.to ?? null;
    const touched = [];
    for (const task of db.tasks) {
      if (!sameGuid(task.ProjectId, params.projectId)) continue;
      if (String(task.Keyword ?? '').toLocaleLowerCase('tr-TR') !== from.toLocaleLowerCase('tr-TR')) continue;
      if (to != null && task.Keyword === to) continue;
      task.Keyword = to;
      task.RowVersion = nextVersion();
      touched.push({ TaskId: task.TaskId });
    }
    return result([touched]);
  }
  if (sqlText.includes('INSERT dbo.MR_Tasks(')) {
    db.tasks.push({
      TaskId: guid(params.taskId),
      ProjectId: guid(params.projectId),
      WbsId: guid(params.wbsId),
      CalendarId: guid(params.calendarId),
      Title: params.title,
      Description: params.description ?? null,
      Keyword: params.keyword ?? null,
      Status: params.status,
      Priority: params.priority,
      IsMilestone: params.isMilestone ? 1 : 0,
      PlannedStart: nullableDate(params.plannedStart),
      PlannedFinish: nullableDate(params.plannedFinish),
      PlannedDurationDays: params.plannedDuration ?? null,
      TargetFinish: nullableDate(params.targetFinish),
      ActualStart: nullableDate(params.actualStart),
      ActualFinish: nullableDate(params.actualFinish),
      RemainingDurationDays: params.remainingDuration ?? null,
      Progress: params.progress ?? null,
      PlannedHours: params.plannedHours ?? null,
      ActualHours: params.actualHours ?? null,
      Budget: params.budget ?? null,
      Spent: params.spent ?? null,
      RecurrenceRule: params.recurrenceRule ?? null,
      RecurrenceParentTaskId: guid(params.recurrenceParentId),
      RecurrenceOccurrenceDate: nullableDate(params.recurrenceOccurrenceDate),
      SortOrder: params.sortOrder ?? null,
      CreatedBySicil: params.actorSicil ?? null,
      // SQL Server varsayılanı SYSUTCDATETIME(): eklenen görevin oluşturulma anı sınama saatinden gelir (oluşturulma dönemi okumaları).
      CreatedAt: new Date().toISOString(),
      RowVersion: nextVersion()
    });
    return result([[]]);
  }
  if (sqlText.includes('UPDATE dbo.MR_Tasks')) {
    const task = taskById(db, params.taskId);
    if (!task || !sameVersion(task.RowVersion, params.version)) return result([[{ Affected: 0 }]]);
    Object.assign(task, {
      ProjectId: guid(params.projectId),
      WbsId: guid(params.wbsId),
      CalendarId: guid(params.calendarId),
      Title: params.title,
      Description: params.description ?? null,
      Keyword: params.keyword ?? null,
      Status: params.status,
      Priority: params.priority,
      IsMilestone: params.isMilestone ? 1 : 0,
      PlannedStart: nullableDate(params.plannedStart),
      PlannedFinish: nullableDate(params.plannedFinish),
      PlannedDurationDays: params.plannedDuration ?? null,
      TargetFinish: nullableDate(params.targetFinish),
      ActualStart: nullableDate(params.actualStart),
      ActualFinish: nullableDate(params.actualFinish),
      RemainingDurationDays: params.remainingDuration ?? null,
      Progress: params.progress ?? null,
      PlannedHours: params.plannedHours ?? null,
      ActualHours: params.actualHours ?? null,
      Budget: params.budget ?? null,
      Spent: params.spent ?? null,
      RecurrenceRule: params.recurrenceRule ?? null,
      RecurrenceParentTaskId: guid(params.recurrenceParentId),
      RecurrenceOccurrenceDate: nullableDate(params.recurrenceOccurrenceDate),
      SortOrder: params.sortOrder ?? null,
      RowVersion: nextVersion()
    });
    return result([[{ Affected: 1 }]]);
  }
  if (sqlText.includes('OUTPUT deleted.TaskId AS RelatedTaskId')
    && sqlText.includes('DELETE dbo.MR_TaskDependencies')) {
    const relatedTaskIds = db.taskDependencies
      .filter((entry) => sameGuid(entry.TaskId, params.taskId) || sameGuid(entry.PredecessorTaskId, params.taskId))
      .map((entry) => entry.TaskId);
    db.taskDependencies = db.taskDependencies
      .filter((entry) => !sameGuid(entry.TaskId, params.taskId) && !sameGuid(entry.PredecessorTaskId, params.taskId));
    return result([relatedTaskIds.map((RelatedTaskId) => ({ RelatedTaskId }))]);
  }
  if (sqlText.includes('DELETE dbo.MR_TaskDependencies WHERE TaskId = @taskId;')) {
    db.taskDependencies = db.taskDependencies.filter((entry) => !sameGuid(entry.TaskId, params.taskId));
    if (sqlText.includes('DELETE dbo.MR_TaskAssignees')) {
      db.taskAssignees = db.taskAssignees.filter((entry) => !sameGuid(entry.TaskId, params.taskId));
    }
    return result([[]]);
  }
  // Tam yetkisi olmayan yazmada bağımlılık satırları KORUNUR; yalnızca
  // sorumlular yeniden yazılır (bkz. commitTask · fullProjectWrite).
  if (sqlText.trim() === 'DELETE dbo.MR_TaskAssignees WHERE TaskId = @taskId;') {
    db.taskAssignees = db.taskAssignees.filter((entry) => !sameGuid(entry.TaskId, params.taskId));
    return result([[]]);
  }
  if (sqlText.includes('DELETE dbo.MR_TaskDependencies')) {
    db.taskDependencies = db.taskDependencies
      .filter((entry) => !sameGuid(entry.TaskId, params.taskId) && !sameGuid(entry.PredecessorTaskId, params.taskId));
    return result([[]]);
  }
  if (sqlText.includes('INSERT dbo.MR_TaskAssignees(')) {
    db.taskAssignees.push({
      TaskId: guid(params.taskId),
      Sicil: params.sicil,
      AssignedBySicil: params.actorSicil ?? null
    });
    return result([[]]);
  }
  if (sqlText.includes('INSERT dbo.MR_TaskDependencies(')) {
    const nowIso = new Date().toISOString();
    db.taskDependencies.push({
      TaskDependencyId: guid(params.dependencyId),
      ProjectId: guid(params.projectId),
      TaskId: guid(params.taskId),
      PredecessorTaskId: guid(params.predecessorId),
      DependencyType: params.type,
      LagDays: params.lagDays ?? 0,
      LagValue: params.lagValue ?? null,
      LagUnit: params.lagUnit ?? null,
      CreatedAt: params.createdAt ?? nowIso,
      UpdatedAt: params.updatedAt ?? nowIso
    });
    return result([[]]);
  }
  if (sqlText.includes('OPENJSON(@taskDeletionAudit)')) {
    for (const { taskId, projectId, before } of JSON.parse(params.taskDeletionAudit)) {
      db.auditLog.push({
        AuditId: db.auditLog.length + 1, OccurredAt: new Date().toISOString(),
        ActorDisplayName: params.displayName, CorrelationId: params.correlationId,
        BeforeJson: JSON.stringify(before), AfterJson: null, ActorSicil: params.actorSicil,
        ActionCode: 'DELETE', EntityType: 'TASK', EntityId: taskId, ProjectId: guid(projectId)
      });
    }
    return result([[]]);
  }

  if (sqlText.includes('INSERT dbo.MR_AuditLog(')) {
    db.auditLog.push({
      AuditId: db.auditLog.length + 1, OccurredAt: new Date().toISOString(),
      ActorDisplayName: params.displayName, CorrelationId: params.correlationId,
      BeforeJson: params.beforeJson, AfterJson: params.afterJson,
      ActorSicil: params.actorSicil,
      ActionCode: params.actionCode,
      EntityType: params.entityType,
      EntityId: params.entityId,
      ProjectId: guid(params.projectId)
    });
    return result([[]]);
  }

  throw new Error(`Fake SQL Server received an unsupported statement for ${database}: ${sqlText.trim().slice(0, 160)}`);
}

function tableRows(db, table) {
  return {
    MR_Projects: db.projects,
    MR_WBS: db.wbs,
    MR_Tasks: db.tasks,
    MR_TaskScheduleChangeRequests: db.taskScheduleChangeRequests,
    MR_Calendars: db.calendars
  }[table] || [];
}

/**
 * `mssql` sürücüsü yerine geçen ikizi üretir. `database` alanı, MERGEN Rota
 * veritabanı ile CN43N kaynağının aynı ikiz üzerinden ayrışmasını sağlar.
 */
export function createFakeSqlServerDriver(db) {
  db.adminActionLocks ||= new Map();
  const allocationLocks = new Map();
  class FakeRequest {
    constructor(pool) {
      this.pool = pool;
      this.params = {};
    }

    input(name, type, value) {
      // İmza `input(name, value)` biçiminde de çağrılabilir.
      this.params[name] = arguments.length >= 3 ? value : type;
      return this;
    }

    async query(statement) {
      const database = this.pool.config?.database || 'MERGEN_Rota';
      db.statements.push({ sql: String(statement), database, params: { ...this.params } });
      if (String(statement).includes('-- creation-allocation:') && this.pool.began) {
        // Tahsis sahibi ve kanıt güncelleme kilitleri kayıt veya geri almaya kadar modellenir.
        // Bekleyen işlemler geri alma görüntüsünü kazanan işlemden sonra alır.
        const key = this.params.sicil;
        if (this.pool.allocationKey !== key) {
          const previous = allocationLocks.get(key);
          let release;
          const held = new Promise((resolve) => { release = resolve; });
          allocationLocks.set(key, held);
          this.pool.allocationKey = key;
          this.pool.allocationReady = Promise.resolve(previous).then(() => {
            this.pool.allocationRelease = () => { release(); if (allocationLocks.get(key) === held) allocationLocks.delete(key); };
            this.pool.savedTables = deserialize(serialize(Object.fromEntries(Object.entries(db)
              .filter(([name, value]) => Array.isArray(value) && !['statements', 'transactions'].includes(name)))));
          });
        }
        await this.pool.allocationReady;
      }
      // Test kancası: eşleşen sorgu, test bariyeri açana kadar bekler (ör. yavaş
      // bir rehber sorgusunun ortak havuzu ne kadar meşgul ettiğini ölçmek için).
      if (db.queryBarrier?.match(String(statement))) {
        db.queryBarrier.entered += 1;
        await db.queryBarrier.released;
      }
      if (String(statement).includes('sys.sp_getapplock')) {
        if (!this.pool.began) throw new Error('Kilit bir SQL işlemi içinde alınmalıdır.');
        this.pool.lockOnly = true;
        const owner = db.adminActionLocks.get(this.params.resource);
        if (owner && owner !== this.pool) return { recordset: [{ LockResult: -1 }] };
        db.adminActionLocks.set(this.params.resource, this.pool);
        return { recordset: [{ LockResult: 0 }] };
      }
      return runQuery(db, statement, this.params, { database });
    }
  }

  class FakeConnectionPool {
    constructor(config) {
      this.config = config;
      this.listeners = new Map();
    }

    on(event, handler) {
      this.listeners.set(event, handler);
      return this;
    }

    async connect() {
      this.connected = true;
      return this;
    }

    request() {
      return new FakeRequest(this);
    }
  }

  class FakeTransaction {
    constructor(pool) {
      this.pool = pool;
      this.config = pool.config;
      this._aborted = false;
    }

    async begin(isolationLevel) {
      await db.beginHook?.(this);
      this.began = true;
      this.savedTables = deserialize(serialize(Object.fromEntries(Object.entries(db)
        .filter(([key, value]) => Array.isArray(value) && !['statements', 'transactions'].includes(key)))));
      this.transactionRecord = { isolationLevel, statementIndex: db.statements.length };
      db.transactions.push(this.transactionRecord);
    }
    releaseLocks() {
      this.allocationRelease?.();
      this.allocationRelease = null;
      this.allocationKey = undefined;
      this.allocationReady = null;
      for (const [key, owner] of db.adminActionLocks) {
        if (owner === this) db.adminActionLocks.delete(key);
      }
    }
    async commit() {
      // Test kancası: commit sürerken (ör. istemci vazgeçerken) olanı sınamak için.
      await db.commitHook?.(this);
      this.committed = true;
      if (this.transactionRecord) this.transactionRecord.commitStatementIndex = db.statements.length;
      this.releaseLocks();
    }
    async rollback() {
      await db.rollbackHook?.(this);
      this.rolledBack = true;
      if (this.transactionRecord) this.transactionRecord.rollbackStatementIndex = db.statements.length;
      this.releaseLocks();
      if (this.savedTables && !this.lockOnly) Object.assign(db, this.savedTables);
    }

    request() {
      return new FakeRequest(this);
    }
  }

  return { ConnectionPool: FakeConnectionPool, Transaction: FakeTransaction, db };
}
