import 'server-only';
import { corporateUserTable } from '../identity/corporateDirectory.js';

const ACTIVE_TASK_COLUMNS = `t.TaskId, t.ProjectId, t.Title, t.Status, t.Priority, t.TargetFinish,
  p.ProjectCode, p.ProjectName, CONVERT(varchar(18), CONVERT(binary(8), t.RowVersion), 1) AS TaskVersion,
  CONVERT(varchar(18), CONVERT(binary(8), p.RowVersion), 1) AS ProjectVersion`;

function reminderCandidatePageSql(overdue) {
  const range = overdue ? 't.TargetFinish < @businessDate' :
    't.TargetFinish >= @businessDate AND t.TargetFinish <= DATEADD(day, @horizonDays, @localDate)';
  const comparison = overdue ? '<' : '>';
  const direction = overdue ? 'DESC' : 'ASC';
  return `
  SELECT TOP (@limit) ${ACTIVE_TASK_COLUMNS}
  FROM dbo.MR_Tasks t
  JOIN dbo.MR_Projects p ON p.ProjectId = t.ProjectId AND p.IsActive = 1
  WHERE t.Status NOT IN ('done', 'completed', 'cancelled', 'canceled', 'iptal')
    AND ${range}
    AND (@cursorDate IS NULL OR t.TargetFinish ${comparison} @cursorDate
      OR (t.TargetFinish = @cursorDate AND t.TaskId > @cursorId))
  ORDER BY t.TargetFinish ${direction}, t.TaskId;`;
}

export const UPCOMING_REMINDER_PAGE_SQL = reminderCandidatePageSql(false);
export const OVERDUE_REMINDER_PAGE_SQL = reminderCandidatePageSql(true);

export const SELECTED_REMINDER_TASKS_SQL = `
  SELECT ${ACTIVE_TASK_COLUMNS}
  FROM OPENJSON(@ids) WITH (TaskId uniqueidentifier '$') selected
  JOIN dbo.MR_Tasks t ON t.TaskId = selected.TaskId
  JOIN dbo.MR_Projects p ON p.ProjectId = t.ProjectId AND p.IsActive = 1
  ORDER BY t.TargetFinish, t.TaskId;`;

function emailSelection() {
  return `
    OUTER APPLY (
      SELECT TOP (1) LTRIM(RTRIM(source.EmailAddress)) AS EmailAddress
      FROM ${corporateUserTable()} source
      WHERE LTRIM(RTRIM(source.Name)) = LTRIM(RTRIM(pd.Username))
        AND NULLIF(LTRIM(RTRIM(source.EmailAddress)), '') IS NOT NULL
      ORDER BY source.EmailAddress
    ) directory`;
}

function sharedAddress() {
  return `EXISTS (
    SELECT 1 FROM ${corporateUserTable()} otherUser
    JOIN dbo.MR_V_PeopleDirectory otherPerson
      ON LTRIM(RTRIM(otherUser.Name)) = LTRIM(RTRIM(otherPerson.Username))
    WHERE otherPerson.Sicil <> pd.Sicil
      AND LTRIM(RTRIM(otherUser.EmailAddress)) COLLATE Latin1_General_100_CI_AS = directory.EmailAddress
  )`;
}

export function consolidatedRecipientRowsSql() {
  const shared = sharedAddress();
  return [ `
    WITH Membership AS (
      SELECT TOP (@limit) selected.TaskId, ta.Sicil
      FROM OPENJSON(@ids) WITH (TaskId uniqueidentifier '$') selected
      JOIN dbo.MR_TaskAssignees ta ON ta.TaskId = selected.TaskId
      ORDER BY selected.TaskId, ta.Sicil
    ), Recipients AS (
      SELECT pd.Sicil, pd.DisplayName AS Name, pd.Username, directory.EmailAddress AS Email,
        CASE WHEN ${shared} THEN 1 ELSE 0 END AS SharedAddress
      FROM (SELECT DISTINCT Sicil FROM Membership) people
      JOIN dbo.MR_V_PeopleDirectory pd ON pd.Sicil = people.Sicil`,
    emailSelection(), `
    )
    SELECT m.TaskId, m.Sicil, r.Name, r.Username, r.Email, r.SharedAddress
    FROM Membership m
    LEFT JOIN Recipients r ON r.Sicil = m.Sicil;`
  ].join('\n');
}

export const RECORDED_REMINDER_OCCURRENCES_SQL = `
  SELECT wanted.TaskId, wanted.SlotKey, wanted.Sicil, legacy.Status AS LegacyStatus,
    legacy.FailureCode AS LegacyFailureCode, legacy.CompletedAt AS LegacyCompletedAt,
    legacy.CreatedAt AS LegacyCreatedAt, owned.TaskReminderLogId AS Recorded
  FROM OPENJSON(@occurrences) WITH (TaskId uniqueidentifier '$.id', SlotKey nvarchar(200) '$.slotKey', Sicil int '$.sicil') wanted
  LEFT JOIN dbo.MR_TaskReminderLog legacy
    ON legacy.TaskId = wanted.TaskId AND legacy.ReminderKind = 'AUTOMATIC' AND legacy.SlotKey = wanted.SlotKey
  LEFT JOIN dbo.MR_TaskReminderLog owned
    ON owned.TaskId = wanted.TaskId AND owned.ReminderKind = 'AUTOMATIC'
    AND owned.SlotKey = CONCAT(wanted.SlotKey, '|r', wanted.Sicil)
  WHERE legacy.TaskReminderLogId IS NOT NULL OR owned.TaskReminderLogId IS NOT NULL;`;

/** Görev aralıkları ve ileti başlığı tek SQL işleminde sahiplenilir. */
export function claimConsolidatedMessageSql() {
  return [ `
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @taskCount int, @mailId bigint = NULL, @reason varchar(60) = NULL, @currentSettingsVersion binary(8);
    DECLARE @items TABLE (TaskId uniqueidentifier NOT NULL PRIMARY KEY, ProjectId uniqueidentifier NOT NULL,
      TaskVersion varchar(18) NOT NULL, ProjectVersion varchar(18) NOT NULL, SlotKey nvarchar(200) NULL);
    INSERT @items SELECT TaskId, ProjectId, TaskVersion, ProjectVersion, SlotKey
      FROM OPENJSON(@tasks) WITH (TaskId uniqueidentifier '$.id', ProjectId uniqueidentifier '$.projectId',
        TaskVersion varchar(18) '$.taskVersion', ProjectVersion varchar(18) '$.projectVersion', SlotKey nvarchar(200) '$.slotKey');
    SET @taskCount = @@ROWCOUNT;
    DECLARE @manual bit = CASE WHEN @trigger = 'BULK' THEN 1 ELSE 0 END;
    DECLARE @manualSlot nvarchar(200) = CONCAT('bulk:', CONVERT(varchar(36), @runId));
    BEGIN TRY
      BEGIN TRANSACTION;
      SELECT @currentSettingsVersion = RowVersion FROM dbo.MR_ReminderSettings WITH (HOLDLOCK) WHERE SettingsId = 1;
      IF @currentSettingsVersion <> @settingsVersion
        OR (@currentSettingsVersion IS NULL AND @settingsVersion IS NOT NULL)
        OR (@currentSettingsVersion IS NOT NULL AND @settingsVersion IS NULL)
        SET @reason = 'SETTINGS_CHANGED';
      ELSE IF @taskCount <> (
        SELECT COUNT(*) FROM @items items
        JOIN dbo.MR_Tasks t WITH (HOLDLOCK) ON t.TaskId = items.TaskId AND t.ProjectId = items.ProjectId
          AND t.RowVersion = CONVERT(binary(8), items.TaskVersion, 1)
        JOIN dbo.MR_Projects p WITH (HOLDLOCK) ON p.ProjectId = t.ProjectId AND p.IsActive = 1
          AND p.RowVersion = CONVERT(binary(8), items.ProjectVersion, 1)
        JOIN dbo.MR_TaskAssignees a WITH (HOLDLOCK) ON a.TaskId = t.TaskId AND a.Sicil = @sicil
      )
        SET @reason = 'TASK_CHANGED';
      ELSE IF NOT EXISTS (
        SELECT 1 FROM dbo.MR_V_PeopleDirectory pd`,
    emailSelection(), `
        WHERE pd.Sicil = @sicil AND directory.EmailAddress COLLATE Latin1_General_100_CI_AS = @email
          AND NOT ${sharedAddress()}
      )
        SET @reason = 'RECIPIENT_CHANGED';
      ELSE IF @manual = 1 AND EXISTS (
        SELECT 1 FROM @items items
        JOIN dbo.MR_TaskReminderLog old WITH (UPDLOCK, HOLDLOCK) ON old.TaskId = items.TaskId
        WHERE old.ReminderKind = 'MANUAL' AND old.RequestedBySicil = @actorSicil
          AND old.Status <> 'FAILED' AND old.SlotKey <> @manualSlot
          AND old.CreatedAt > DATEADD(minute, -5, SYSUTCDATETIME())
      )
        SET @reason = 'MANUAL_REMINDER_RATE_LIMITED';
      ELSE IF @manual = 0 AND EXISTS (
        SELECT 1 FROM @items items
        JOIN dbo.MR_TaskReminderLog old WITH (UPDLOCK, HOLDLOCK) ON old.TaskId = items.TaskId
          AND old.ReminderKind = 'AUTOMATIC'
          AND old.SlotKey IN (items.SlotKey, CONCAT(items.SlotKey, '|r', @sicil))
      )
        SET @reason = 'ALREADY_SENT';

      IF @reason IS NULL
      BEGIN
        INSERT dbo.MR_ReminderMessages(RunId, TriggerCode, RecipientSicil, ActorSicil, Status, TaskCount, CategoryMask)
        VALUES (@runId, @trigger, @sicil, @actorSicil, 'PENDING', @taskCount, @categoryMask);
        SET @mailId = CAST(SCOPE_IDENTITY() AS bigint);
        INSERT dbo.MR_TaskReminderLog(TaskId, ProjectId, ReminderKind, SlotKey, Status, RequestedBySicil, ReminderMessageId)
        SELECT TaskId, ProjectId, CASE WHEN @manual = 1 THEN 'MANUAL' ELSE 'AUTOMATIC' END,
          CASE WHEN @manual = 1 THEN @manualSlot ELSE CONCAT(SlotKey, '|r', @sicil) END,
          'PENDING', @actorSicil, @mailId
        FROM @items;
      END;
      COMMIT TRANSACTION;
    END TRY
    BEGIN CATCH
      IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
      THROW;
    END CATCH;
    SELECT @mailId AS MessageId, @reason AS Reason;`
  ].join('\n');
}

export const FINISH_CONSOLIDATED_MESSAGE_SQL = `
  SET NOCOUNT ON;
  SET XACT_ABORT ON;
  BEGIN TRY
    BEGIN TRANSACTION;
    DECLARE @finished datetime2(3) = SYSUTCDATETIME();
    UPDATE dbo.MR_ReminderMessages
    SET Status = @status, FailureCode = @code, CompletedAt = @finished
    WHERE ReminderMessageId = @messageId AND Status = 'PENDING';
    IF @@ROWCOUNT = 1
      UPDATE dbo.MR_TaskReminderLog
      SET Status = CASE WHEN @status = 'UNCERTAIN' THEN 'PENDING' ELSE @status END,
        FailureCode = @code, RecipientCount = CASE WHEN @status = 'SENT' THEN 1 ELSE 0 END, CompletedAt = @finished
      WHERE ReminderMessageId = @messageId;
    COMMIT TRANSACTION;
  END TRY
  BEGIN CATCH
    IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
    THROW;
  END CATCH;`;

export function reserveReminderTestSql() {
  return [ `
    SET NOCOUNT ON;
    DECLARE @claimed TABLE (MessageId bigint);
    INSERT dbo.MR_ReminderMessages(RunId, TriggerCode, RecipientSicil, ActorSicil, Status, TaskCount, CategoryMask)
    OUTPUT inserted.ReminderMessageId INTO @claimed
    SELECT @runId, 'TEST', @sicil, @sicil, 'PENDING', 0, 0
    WHERE NOT EXISTS (
      SELECT 1 FROM dbo.MR_ReminderMessages WITH (UPDLOCK, HOLDLOCK)
      WHERE RecipientSicil = @sicil AND TriggerCode = 'TEST'
        AND CreatedAt > DATEADD(minute, -5, SYSUTCDATETIME())
    ) AND EXISTS (
      SELECT 1 FROM dbo.MR_V_PeopleDirectory pd`,
    emailSelection(), `
      WHERE pd.Sicil = @sicil AND directory.EmailAddress COLLATE Latin1_General_100_CI_AS = @email
        AND NOT ${sharedAddress()}
    );
    SELECT MessageId FROM @claimed;`
  ].join('\n');
}

const REMINDER_SCHEDULER_FILTER = `FROM dbo.MR_TelemetryOperationSamples
  WHERE Operation = 'background.reminders.delivery'`;

export const REMINDER_SCHEDULER_COLUMNS = `
  (SELECT MAX(BucketStart) ${REMINDER_SCHEDULER_FILTER} AND SampleCount > ErrorCount) AS SchedulerSuccessBucket,
  (SELECT MAX(BucketStart) ${REMINDER_SCHEDULER_FILTER} AND ErrorCount > 0) AS SchedulerFailureBucket`;

export const REMINDER_OPERATIONS_SQL = [ `
  DECLARE @today datetime2(3) = CAST(CONVERT(datetime2(3), CONVERT(date, SYSUTCDATETIME() AT TIME ZONE 'UTC' AT TIME ZONE 'Turkey Standard Time'))
    AT TIME ZONE 'Turkey Standard Time' AT TIME ZONE 'UTC' AS datetime2(3));
  WITH RecentMessages AS (
    SELECT TOP (@historyBound) ReminderMessageId AS EntryId, TriggerCode, Status, TaskCount,
      CAST(1 AS int) AS RecipientCount, CategoryMask, FailureCode, CreatedAt, CompletedAt
    FROM dbo.MR_ReminderMessages
    WHERE TriggerCode <> 'TEST' AND (@trigger IS NULL OR TriggerCode = @trigger)
    ORDER BY ReminderMessageId DESC
  ), Legacy AS (
    SELECT TOP (@historyBound) TaskReminderLogId AS EntryId, CASE ReminderKind WHEN 'MANUAL' THEN 'INDIVIDUAL' ELSE 'LEGACY' END AS TriggerCode,
      Status, 1 AS TaskCount, RecipientCount, CAST(0 AS tinyint) AS CategoryMask, FailureCode, CreatedAt, CompletedAt
    FROM dbo.MR_TaskReminderLog
    WHERE ReminderMessageId IS NULL AND (@trigger IS NULL
        OR (@trigger = 'INDIVIDUAL' AND ReminderKind = 'MANUAL')
        OR (@trigger = 'LEGACY' AND ReminderKind = 'AUTOMATIC'))
    ORDER BY TaskReminderLogId DESC
  ), Entries AS (
    SELECT * FROM RecentMessages UNION ALL SELECT * FROM Legacy
  )
  SELECT EntryId, TriggerCode, CASE WHEN Status = 'PENDING' AND
      (FailureCode = 'MAIL_DELIVERY_UNCERTAIN' OR (CompletedAt IS NULL AND CreatedAt < DATEADD(minute, -30, SYSUTCDATETIME())))
      THEN 'UNCERTAIN' ELSE Status END AS Status,
    TaskCount, RecipientCount, CategoryMask, FailureCode, CreatedAt, CompletedAt
  FROM Entries
  ORDER BY CreatedAt DESC, TriggerCode, EntryId DESC
  OFFSET @offset ROWS FETCH NEXT @take ROWS ONLY;

  SELECT
    (SELECT COUNT_BIG(*) FROM dbo.MR_ReminderMessages WHERE TriggerCode <> 'TEST' AND Status = 'SENT' AND CompletedAt >= @today)
    + (SELECT COALESCE(SUM(CONVERT(bigint, RecipientCount)), 0) FROM dbo.MR_TaskReminderLog
      WHERE ReminderMessageId IS NULL AND Status IN ('SENT','PENDING') AND COALESCE(CompletedAt, CreatedAt) >= @today) AS EmailsToday,
    (SELECT COUNT(DISTINCT log.TaskId) FROM dbo.MR_TaskReminderLog log
      WHERE log.Status = 'SENT' AND log.CompletedAt >= @today) AS TasksToday,
    (SELECT COUNT_BIG(*) FROM dbo.MR_ReminderMessages WHERE TriggerCode <> 'TEST' AND Status = 'PENDING'
      AND CreatedAt >= DATEADD(minute, -30, SYSUTCDATETIME())) AS Pending,
    (SELECT COUNT_BIG(*) FROM dbo.MR_ReminderMessages WHERE TriggerCode <> 'TEST'
      AND ((Status IN ('FAILED', 'UNCERTAIN') AND CompletedAt >= @today)
        OR (Status = 'PENDING' AND CreatedAt < DATEADD(minute, -30, SYSUTCDATETIME())))) AS Unsuccessful,`,
  REMINDER_SCHEDULER_COLUMNS, ';'
].join('\n');
