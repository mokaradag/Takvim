import 'server-only';
import { corporateUserTable } from '../identity/corporateDirectory.js';
import { taskReminderAccessSql } from './reminderAccess.js';
import { CLOSED_TASK_STATUSES } from '../../domain/reminders/reminderPolicy.js';
import { excludeExpiredBulkClaim, LEGACY_DELIVERY_ACTIVE_SQL } from './reminderQueries.js';

const CLOSED_STATUSES = CLOSED_TASK_STATUSES.map((status) => `'${status}'`).join(', ');
const ACTIVE_TASK_COLUMNS = `t.TaskId, t.ProjectId, t.Title, t.Status, t.Priority, t.TargetFinish,
  p.ProjectCode, p.ProjectName, CONVERT(varchar(18), CONVERT(binary(8), t.RowVersion), 1) AS TaskVersion,
  CONVERT(varchar(18), CONVERT(binary(8), p.RowVersion), 1) AS ProjectVersion`;

export function reminderCandidatePageSql(overdue) {
  const range = overdue ? 't.TargetFinish < @businessDate' :
    't.TargetFinish >= @businessDate AND t.TargetFinish <= DATEADD(day, @horizonDays, @businessDate)';
  const comparison = overdue ? '<' : '>';
  const direction = overdue ? 'DESC' : 'ASC';
  return `
  SELECT TOP (@limit) ${ACTIVE_TASK_COLUMNS}, priority.LastTaskAttemptAt
  FROM dbo.MR_Tasks t
  JOIN dbo.MR_Projects p ON p.ProjectId = t.ProjectId AND p.IsActive = 1
  OUTER APPLY (
    SELECT TOP (1) prior.CreatedAt AS LastAttemptAt FROM dbo.MR_TaskReminderLog prior
    WHERE prior.TaskId = t.TaskId AND prior.ReminderKind = 'AUTOMATIC'
      AND prior.CompletedAt < @asOf
      AND (prior.ReminderMessageId IS NOT NULL OR prior.Status IN ('SENT', 'FAILED')
        OR prior.FailureCode = 'MAIL_DELIVERY_UNCERTAIN')
    ORDER BY prior.CreatedAt DESC
  ) attempts
  CROSS APPLY (VALUES (CASE
    WHEN NOT EXISTS (
      SELECT 1
      FROM dbo.MR_TaskAssignees ta
      JOIN dbo.MR_V_PeopleDirectory person ON person.Sicil = ta.Sicil
      JOIN ${corporateUserTable()} source ON LTRIM(RTRIM(source.Name)) = LTRIM(RTRIM(person.Username))
      WHERE ta.TaskId = t.TaskId AND NULLIF(LTRIM(RTRIM(person.Username)), '') IS NOT NULL
        AND NULLIF(${normalizedEmail('source.EmailAddress')}, '') IS NOT NULL
    )
      THEN CONVERT(datetime2(3), '9999-12-31', 23)
    ELSE ISNULL(attempts.LastAttemptAt, CONVERT(datetime2(3), '1970-01-01', 23))
  END)) priority(LastTaskAttemptAt)
  WHERE t.Status NOT IN (${CLOSED_STATUSES})
    AND ${range}
    AND (@cursorDate IS NULL OR priority.LastTaskAttemptAt > @cursorAttempt
      OR (priority.LastTaskAttemptAt = @cursorAttempt AND (t.TargetFinish ${comparison} @cursorDate
        OR (t.TargetFinish = @cursorDate AND t.TaskId > @cursorId))))
  ORDER BY priority.LastTaskAttemptAt, t.TargetFinish ${direction}, t.TaskId;`;
}

export const SELECTED_REMINDER_TASKS_SQL = `
  SELECT ${ACTIVE_TASK_COLUMNS}
  FROM OPENJSON(@ids) WITH (TaskId uniqueidentifier '$') selected
  JOIN dbo.MR_Tasks t ON t.TaskId = selected.TaskId
  JOIN dbo.MR_Projects p ON p.ProjectId = t.ProjectId AND p.IsActive = 1
  ORDER BY t.TargetFinish, t.TaskId;`;

// `String.trim()` ile aynı adres sınırlarını kullan; iç karakterleri koru.
const EMAIL_PADDING = [9, 10, 11, 12, 13, 32, 160, 5760, 8192, 8193, 8194, 8195, 8196, 8197, 8198,
  8199, 8200, 8201, 8202, 8232, 8233, 8239, 8287, 12288, 65279].map((point) => `NCHAR(${point})`).join(', ');
const normalizedEmail = (column) => `TRIM(CONCAT(${EMAIL_PADDING}) FROM ${column})`;

function emailSelection(lock = '') {
  return `
    OUTER APPLY (
      SELECT TOP (1) ${normalizedEmail('source.EmailAddress')} AS EmailAddress
      FROM ${corporateUserTable()} source${lock}
      WHERE LTRIM(RTRIM(source.Name)) = LTRIM(RTRIM(pd.Username))
        AND NULLIF(${normalizedEmail('source.EmailAddress')}, '') IS NOT NULL
      ORDER BY source.EmailAddress
    ) directory`;
}

function sharedAddress(lock = '') {
  return `EXISTS (
    SELECT 1 FROM ${corporateUserTable()} otherUser${lock}
    JOIN dbo.MR_V_PeopleDirectory otherPerson${lock}
      ON LTRIM(RTRIM(otherUser.Name)) = LTRIM(RTRIM(otherPerson.Username))
    WHERE otherPerson.Sicil <> pd.Sicil
      AND ${normalizedEmail('otherUser.EmailAddress')} COLLATE Latin1_General_100_CI_AS = directory.EmailAddress
  )`;
}

export function consolidatedRecipientRowsSql() {
  return `
    WITH Membership AS (
      SELECT TOP (@limit) selected.TaskId, ta.Sicil
      FROM OPENJSON(@ids) WITH (TaskId uniqueidentifier '$') selected
      JOIN dbo.MR_TaskAssignees ta ON ta.TaskId = selected.TaskId
      ORDER BY selected.TaskId, ta.Sicil
    ), DirectoryMatches AS (
      SELECT person.Sicil, source.EmailAddress AS SourceEmail, address.Email
      FROM ${corporateUserTable()} source
      JOIN dbo.MR_V_PeopleDirectory person ON LTRIM(RTRIM(source.Name)) = LTRIM(RTRIM(person.Username))
      CROSS APPLY (VALUES (${normalizedEmail('source.EmailAddress')} COLLATE Latin1_General_100_CI_AS)) address(Email)
      WHERE NULLIF(address.Email, '') IS NOT NULL
    ), SharedAddresses AS (
      SELECT Email FROM DirectoryMatches GROUP BY Email HAVING MIN(Sicil) <> MAX(Sicil)
    ), RecipientAddresses AS (
      SELECT people.Sicil, ${normalizedEmail('MIN(directory.SourceEmail)')} AS Email
      FROM (SELECT DISTINCT Sicil FROM Membership) people
      JOIN DirectoryMatches directory ON directory.Sicil = people.Sicil
      GROUP BY people.Sicil
    )
    SELECT m.TaskId, m.Sicil, pd.DisplayName AS Name, pd.Username, r.Email,
      CASE WHEN shared.Email IS NULL THEN 0 ELSE 1 END AS SharedAddress
    FROM Membership m
    LEFT JOIN dbo.MR_V_PeopleDirectory pd ON pd.Sicil = m.Sicil
    LEFT JOIN RecipientAddresses r ON r.Sicil = m.Sicil
    LEFT JOIN SharedAddresses shared ON shared.Email = r.Email;`;
}

// Eski sunucu saat diliminde başka bir anahtarla sahiplenilen aynı zaman aralığını da koru.
const LEGACY_SERIES_MATCH = (row, item) => `((${item}.LegacySeries IS NULL AND ${row}.SlotKey = ${item}.SlotKey) OR (
  ${item}.LegacySeries IS NOT NULL AND ISNULL(${row}.FailureCode, '') <> 'SLOT_CHANGED'
  AND ((${item}.SlotKey = CONCAT(${item}.LegacySeries, '|sdue') AND ${row}.SlotKey = ${item}.SlotKey)
    OR (${row}.CreatedAt >= ${item}.SlotStart AND ${row}.CreatedAt < ${item}.SlotEnd
      AND ${row}.SlotKey LIKE CONCAT(${item}.LegacySeries, '|s%')))
))`;

export const RECORDED_REMINDER_OCCURRENCES_SQL = `
  SELECT wanted.TaskId, wanted.SlotKey, wanted.Sicil, legacy.Status AS LegacyStatus,
    legacy.FailureCode AS LegacyFailureCode, legacy.CompletedAt AS LegacyCompletedAt,
    legacy.CreatedAt AS LegacyCreatedAt, CASE WHEN unstarted.ReminderMessageId IS NULL THEN owned.TaskReminderLogId END AS Recorded,
    legacy.SlotKey AS LegacySlotKey, legacy.RecipientDigest AS LegacyRecipientDigest, legacy.RecipientCount AS LegacyRecipientCount,
    prior.LastAttemptAt
  FROM OPENJSON(@occurrences) WITH (TaskId uniqueidentifier '$.id', SlotKey nvarchar(200) '$.slotKey', Sicil int '$.sicil',
    LegacySeries nvarchar(200) '$.legacySeries', SlotStart datetime2(3) '$.slotStart', SlotEnd datetime2(3) '$.slotEnd') wanted
  OUTER APPLY (
    SELECT TOP (1) l.* FROM dbo.MR_TaskReminderLog l
    WHERE l.TaskId = wanted.TaskId AND l.ReminderKind = 'AUTOMATIC' AND l.ReminderMessageId IS NULL
      AND ${LEGACY_SERIES_MATCH('l', 'wanted')}
    ORDER BY CASE WHEN l.SlotKey = wanted.SlotKey THEN 0 ELSE 1 END, l.CreatedAt DESC, l.TaskReminderLogId DESC
  ) legacy
  LEFT JOIN dbo.MR_TaskReminderLog owned
    ON owned.TaskId = wanted.TaskId AND owned.ReminderKind = 'AUTOMATIC'
    AND wanted.Sicil IS NOT NULL AND owned.SlotKey = CONCAT(wanted.SlotKey, '|r', wanted.Sicil)
  OUTER APPLY (
    SELECT MAX(previous.CompletedAt) AS LastAttemptAt FROM dbo.MR_TaskReminderLog previous
    JOIN dbo.MR_ReminderMessages message ON message.ReminderMessageId = previous.ReminderMessageId
    WHERE previous.TaskId = wanted.TaskId AND previous.ReminderKind = 'AUTOMATIC'
      AND message.RecipientSicil = wanted.Sicil AND message.Status IN ('SENT', 'FAILED', 'UNCERTAIN')
  ) prior
  LEFT JOIN dbo.MR_ReminderMessages unstarted
    ON unstarted.ReminderMessageId = owned.ReminderMessageId AND unstarted.Status = 'PENDING'
    AND unstarted.FailureCode = 'CLAIMED_NOT_STARTED'
    AND unstarted.CreatedAt < DATEADD(second, -90, SYSUTCDATETIME())
  WHERE legacy.TaskReminderLogId IS NOT NULL OR prior.LastAttemptAt IS NOT NULL
    OR (owned.TaskReminderLogId IS NOT NULL AND unstarted.ReminderMessageId IS NULL);`;

const MESSAGE_ITEMS = `
    DECLARE @blocked TABLE (TaskId uniqueidentifier NOT NULL PRIMARY KEY, BlockedUntil datetime2(3) NULL);
    DECLARE @items TABLE (TaskId uniqueidentifier NOT NULL PRIMARY KEY, ProjectId uniqueidentifier NOT NULL,
      TaskVersion varchar(18) NOT NULL, ProjectVersion varchar(18) NOT NULL, SlotKey nvarchar(200) NULL,
      LegacySeries nvarchar(200) NULL, SlotStart datetime2(3) NULL, SlotEnd datetime2(3) NULL);
    INSERT @items SELECT TaskId, ProjectId, TaskVersion, ProjectVersion, SlotKey, LegacySeries, SlotStart, SlotEnd
      FROM OPENJSON(@tasks) WITH (TaskId uniqueidentifier '$.id', ProjectId uniqueidentifier '$.projectId',
        TaskVersion varchar(18) '$.taskVersion', ProjectVersion varchar(18) '$.projectVersion', SlotKey nvarchar(200) '$.slotKey',
        LegacySeries nvarchar(200) '$.legacySeries', SlotStart datetime2(3) '$.slotStart', SlotEnd datetime2(3) '$.slotEnd');`;

const CHECK_DELIVERY_SETTINGS = `
    DECLARE @currentSettingsVersion binary(8);
    SELECT @currentSettingsVersion = RowVersion FROM dbo.MR_ReminderSettings WITH (HOLDLOCK) WHERE SettingsId = 1;
    IF @currentSettingsVersion <> @settingsVersion
      OR (@currentSettingsVersion IS NULL AND @settingsVersion IS NOT NULL)
      OR (@currentSettingsVersion IS NOT NULL AND @settingsVersion IS NULL)
      SET @reason = 'SETTINGS_CHANGED';`;

const BULK_TASK_ACCESS = taskReminderAccessSql({ actor: '@actorSicil', currentRole: true, holdLock: true });
const CHECK_DELIVERY_TASKS = [`
    IF @reason IS NULL
    BEGIN
      INSERT @blocked (TaskId)
      SELECT items.TaskId FROM @items items WHERE NOT EXISTS (
        SELECT 1 FROM dbo.MR_Tasks t WITH (HOLDLOCK)
        JOIN dbo.MR_Projects p WITH (HOLDLOCK) ON p.ProjectId = t.ProjectId AND p.IsActive = 1
          AND p.RowVersion = CONVERT(binary(8), items.ProjectVersion, 1)
        JOIN dbo.MR_TaskAssignees a WITH (HOLDLOCK) ON a.TaskId = t.TaskId AND a.Sicil = @sicil
        WHERE t.TaskId = items.TaskId AND t.ProjectId = items.ProjectId
          AND t.RowVersion = CONVERT(binary(8), items.TaskVersion, 1)
          AND LOWER(LTRIM(RTRIM(t.Status))) NOT IN (${CLOSED_STATUSES})
      );
      IF @@ROWCOUNT > 0 SET @reason = 'TASK_CHANGED';
    END;

    IF @reason IS NULL AND @trigger = 'BULK'
    BEGIN
      INSERT @blocked (TaskId)
      SELECT items.TaskId FROM @items items
      JOIN dbo.MR_Tasks t WITH (HOLDLOCK) ON t.TaskId = items.TaskId
      JOIN dbo.MR_Projects p WITH (HOLDLOCK) ON p.ProjectId = t.ProjectId
      WHERE CASE WHEN `, BULK_TASK_ACCESS, ` THEN 1 ELSE 0 END = 0;
      IF @@ROWCOUNT > 0 SET @reason = 'TASK_ACCESS_CHANGED';
    END;`].join('');

function checkDeliveryRecipient(holdAddress = false) {
  const lock = holdAddress ? ' WITH (HOLDLOCK)' : '';
  return [`
    IF @reason IS NULL AND NOT EXISTS (
      SELECT 1 FROM dbo.MR_V_PeopleDirectory pd${lock}`,
    emailSelection(lock), `
      WHERE pd.Sicil = @sicil AND directory.EmailAddress COLLATE Latin1_General_100_CI_AS = @email
        AND NOT ${sharedAddress(lock)}
    )
      SET @reason = 'RECIPIENT_CHANGED';`].join('\n');
}

/** Görev aralıkları ve ileti başlığı tek SQL işleminde sahiplenilir. */
export function claimConsolidatedMessageSql() {
  return [ `
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @taskCount int, @mailId bigint = NULL, @reason varchar(60) = NULL, @retryAfterSeconds int;`,
    MESSAGE_ITEMS, `
    SET @taskCount = @@ROWCOUNT;
    DECLARE @manual bit = CASE WHEN @trigger = 'BULK' THEN 1 ELSE 0 END;
    DECLARE @manualSlot nvarchar(200) = CONCAT('bulk:', CONVERT(varchar(36), @runId));
    BEGIN TRY
      BEGIN TRANSACTION;`,
    CHECK_DELIVERY_SETTINGS, CHECK_DELIVERY_TASKS, checkDeliveryRecipient(), `
      IF @reason IS NULL
      BEGIN
        DECLARE @abandoned TABLE (MessageId bigint NOT NULL PRIMARY KEY);
        UPDATE dbo.MR_ReminderMessages
        SET Status = 'FAILED', FailureCode = 'DELIVERY_NOT_SUBMITTED', CompletedAt = SYSUTCDATETIME()
        OUTPUT inserted.ReminderMessageId INTO @abandoned
        WHERE RecipientSicil = @sicil AND TriggerCode <> 'TEST' AND Status = 'PENDING'
          AND FailureCode = 'CLAIMED_NOT_STARTED' AND CreatedAt < DATEADD(second, -90, SYSUTCDATETIME());
        DELETE log FROM dbo.MR_TaskReminderLog log JOIN @abandoned expired ON expired.MessageId = log.ReminderMessageId;

        IF @manual = 1
        BEGIN
          DECLARE @now datetime2(3) = SYSUTCDATETIME();
          INSERT @blocked (TaskId, BlockedUntil)
          SELECT items.TaskId, recent.BlockedUntil FROM @items items
          CROSS APPLY (
            SELECT MAX(expiry.BlockedUntil) AS BlockedUntil FROM dbo.MR_TaskReminderLog old WITH (UPDLOCK, HOLDLOCK)
            CROSS APPLY (VALUES (DATEADD(minute, CASE
              WHEN old.ReminderMessageId IS NULL AND old.Status = 'PENDING' AND old.CompletedAt IS NULL THEN 30
              ELSE 5 END, old.CreatedAt))) expiry(BlockedUntil)
            WHERE old.TaskId = items.TaskId AND old.ReminderKind = 'MANUAL' AND old.RequestedBySicil = @actorSicil
              AND old.Status <> 'FAILED' AND old.SlotKey <> @manualSlot
              AND old.CreatedAt > DATEADD(minute, -30, @now)
              AND expiry.BlockedUntil > @now
              AND ${excludeExpiredBulkClaim('old', '@now')}
              AND (old.ReminderMessageId IS NULL OR EXISTS (
                SELECT 1 FROM dbo.MR_ReminderMessages prior
                WHERE prior.ReminderMessageId = old.ReminderMessageId AND prior.RecipientSicil = @sicil))
          ) recent WHERE recent.BlockedUntil IS NOT NULL;
          IF @@ROWCOUNT > 0
          BEGIN
            SET @reason = 'MANUAL_REMINDER_RATE_LIMITED';
            SELECT @retryAfterSeconds = CEILING(DATEDIFF(millisecond, @now, MAX(BlockedUntil)) / 1000.0)
              FROM @blocked;
          END;
        END
        ELSE
        BEGIN
          INSERT @blocked (TaskId)
          SELECT items.TaskId FROM @items items WHERE EXISTS (
            SELECT 1 FROM dbo.MR_TaskReminderLog old WITH (UPDLOCK, HOLDLOCK)
            WHERE old.TaskId = items.TaskId AND old.ReminderKind = 'AUTOMATIC'
              AND (old.SlotKey = CONCAT(items.SlotKey, '|r', @sicil)
                OR (old.ReminderMessageId IS NULL AND ${LEGACY_SERIES_MATCH('old', 'items')}))
          );
          IF @@ROWCOUNT > 0 SET @reason = 'ALREADY_SENT';
        END;
      END;

      IF @reason IS NULL
      BEGIN
        INSERT dbo.MR_ReminderMessages(RunId, TriggerCode, RecipientSicil, ActorSicil, Status, TaskCount, CategoryMask, FailureCode)
        VALUES (@runId, @trigger, @sicil, @actorSicil, 'PENDING', @taskCount, @categoryMask, 'CLAIMED_NOT_STARTED');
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
    SELECT @mailId AS MessageId, @reason AS Reason, @retryAfterSeconds AS RetryAfterSeconds;
    SELECT TaskId FROM @blocked;`
  ].join('\n');
}

// SMTP'den önceki tek yönlü geçiş, eski işaretlenmemiş PENDING kayıtlarını da korur.
export function startConsolidatedMessageSql() {
  return [`
  SET NOCOUNT ON;
  SET XACT_ABORT ON;
  DECLARE @started bigint, @reason varchar(60);`,
  MESSAGE_ITEMS, `
  BEGIN TRY
    BEGIN TRANSACTION;`,
  CHECK_DELIVERY_SETTINGS, CHECK_DELIVERY_TASKS, checkDeliveryRecipient(true), `
    IF @reason IS NULL
    BEGIN
      UPDATE dbo.MR_ReminderMessages SET FailureCode = 'DELIVERY_IN_PROGRESS'
      WHERE ReminderMessageId = @messageId AND Status = 'PENDING' AND FailureCode = 'CLAIMED_NOT_STARTED'
        AND CreatedAt >= DATEADD(second, -90, SYSUTCDATETIME());
      IF @@ROWCOUNT = 1 SET @started = @messageId;
      ELSE SET @reason = 'REMINDER_RUN_TIMEOUT';
    END;
    COMMIT TRANSACTION;
  END TRY
  BEGIN CATCH
    IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
    THROW;
  END CATCH;
  SELECT @started AS MessageId, @reason AS Reason;
  SELECT TaskId FROM @blocked;`].join('\n');
}

export const RELEASE_CONSOLIDATED_CLAIMS_SQL = `
  SET NOCOUNT ON;
  SET XACT_ABORT ON;
  BEGIN TRY
    BEGIN TRANSACTION;
    DECLARE @released TABLE (MessageId bigint NOT NULL PRIMARY KEY);
    DECLARE @completed datetime2(3) = SYSUTCDATETIME();
    DECLARE @failure varchar(60) = CASE WHEN @attempted = 1 THEN 'SMTP_TEMPORARY_REJECTION' ELSE 'DELIVERY_NOT_SUBMITTED' END;
    UPDATE dbo.MR_ReminderMessages
    SET Status = 'FAILED', FailureCode = @failure, CompletedAt = @completed
    OUTPUT inserted.ReminderMessageId INTO @released
    WHERE RunId = @runId AND TriggerCode = @trigger AND RecipientSicil = @sicil AND Status = 'PENDING'
      AND (@messageId IS NULL OR ReminderMessageId = @messageId)
      AND FailureCode IN ('CLAIMED_NOT_STARTED', 'DELIVERY_IN_PROGRESS');
    IF @attempted = 1
      -- Deneme geçmişi saklanır. Geçici ret sonraki turun aynı aralığı almasını engellemez.
      UPDATE log SET Status = 'FAILED', FailureCode = @failure, CompletedAt = @completed,
        SlotKey = CONCAT('retry:', claimed.MessageId)
      FROM dbo.MR_TaskReminderLog log JOIN @released claimed ON claimed.MessageId = log.ReminderMessageId;
    ELSE
      DELETE log FROM dbo.MR_TaskReminderLog log JOIN @released claimed ON claimed.MessageId = log.ReminderMessageId;
    COMMIT TRANSACTION;
  END TRY
  BEGIN CATCH
    IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
    THROW;
  END CATCH;`;

export const FINISH_CONSOLIDATED_MESSAGE_SQL = `
  SET NOCOUNT ON;
  SET XACT_ABORT ON;
  BEGIN TRY
    BEGIN TRANSACTION;
    DECLARE @finished datetime2(3) = COALESCE(@acceptedAt, SYSUTCDATETIME());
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

export function reminderTestRecipientSql() {
  return `SELECT TOP (1) pd.Sicil, directory.EmailAddress AS Email
    FROM dbo.MR_V_PeopleDirectory pd
    ${emailSelection()}
    WHERE pd.Sicil = @sicil;`;
}

const REMINDER_SCHEDULER_FILTER = `FROM dbo.MR_TelemetryOperationSamples
  WHERE Operation = 'background.reminders.delivery'`;

export const REMINDER_SCHEDULER_COLUMNS = `
  (SELECT MAX(BucketStart) ${REMINDER_SCHEDULER_FILTER} AND SampleCount > ErrorCount) AS SchedulerSuccessBucket,
  (SELECT MAX(BucketStart) ${REMINDER_SCHEDULER_FILTER} AND ErrorCount > 0) AS SchedulerFailureBucket,
  (SELECT TOP (1) TopFailureCode ${REMINDER_SCHEDULER_FILTER} AND ErrorCount > 0
    ORDER BY BucketStart DESC, CASE WHEN TopFailureCode IS NULL THEN 1 ELSE 0 END, ErrorCount DESC, InstanceId) AS SchedulerFailureCode`;

const historyAfter = (trigger, id, at = 'CreatedAt') => `(@beforeAt IS NULL OR ${at} < @beforeAt OR (${at} = @beforeAt AND
  (${trigger} > @beforeTrigger OR (${trigger} = @beforeTrigger AND ${id} < @beforeId))))`;

const LEGACY_ACTIVE_SINCE = `CASE WHEN ${LEGACY_DELIVERY_ACTIVE_SQL} OR CompletedAt IS NULL THEN COALESCE(CompletedAt, CreatedAt) END`;

// Kurtarma, eski anahtarın numarasını değil ilk sahipliğin İstanbul aralığını kullanır.
const LEGACY_WINDOW = `
    CROSS APPLY (VALUES (TRY_CONVERT(date, LEFT(SlotKey, 10), 23))) due(DueDate)
    CROSS APPLY (VALUES (CONVERT(bigint, DATEDIFF(day, @businessDay, due.DueDate)) * 1440
      - DATEDIFF(minute, @today, @now))) timing(RemainingMinutes)
    CROSS APPLY (VALUES (CASE
      WHEN due.DueDate < @businessDay THEN 1
      WHEN due.DueDate IS NULL THEN 0
      WHEN SlotKey NOT LIKE CONCAT(CONVERT(char(10), due.DueDate, 23), '|w', @legacyWindowMinutes, '|f', @legacyFrequencyMinutes, '|s%') THEN 1
      WHEN timing.RemainingMinutes > @legacyWindowMinutes THEN 1
      WHEN CreatedAt < CASE WHEN due.DueDate = @businessDay THEN @today
        ELSE DATEADD(minute, CONVERT(int, -( (@legacyWindowMinutes - timing.RemainingMinutes) % @legacyFrequencyMinutes)), @nowMinute) END THEN 1
      ELSE 0 END)) legacyWindow(Expired)`;

// Sayaç, son yazım anı yerine ilk sahipliğe ait aralığın kapanışını izler.
const LEGACY_EXPIRY = `
    CROSS APPLY (VALUES (
      CONVERT(datetime2(3), CAST(due.DueDate AS datetime2(3)) AT TIME ZONE 'Turkey Standard Time' AT TIME ZONE 'UTC'),
      CONVERT(datetime2(3), DATEADD(day, 1, CAST(CASE WHEN due.DueDate < @businessDay THEN due.DueDate END AS datetime2(3)))
        AT TIME ZONE 'Turkey Standard Time' AT TIME ZONE 'UTC')
    )) dueClock(Utc, EndUtc)
    CROSS APPLY (VALUES (DATEDIFF_BIG(minute, CreatedAt, dueClock.Utc))) original(MinutesToDue)
    CROSS APPLY (VALUES (@legacyFrequencyMinutes
      - ((@legacyWindowMinutes - original.MinutesToDue) % @legacyFrequencyMinutes))) nextSlot(MinutesUntil)
    CROSS APPLY (VALUES (CASE
      WHEN SlotKey NOT LIKE CONCAT(CONVERT(char(10), due.DueDate, 23), '|w', @legacyWindowMinutes, '|f', @legacyFrequencyMinutes, '|s%') THEN NULL
      WHEN original.MinutesToDue BETWEEN 1 AND @legacyWindowMinutes
        THEN DATEADD(minute, TRY_CONVERT(int, CASE WHEN original.MinutesToDue > nextSlot.MinutesUntil
          THEN nextSlot.MinutesUntil - original.MinutesToDue ELSE 0 END), dueClock.Utc)
      WHEN CreatedAt >= dueClock.Utc AND CreatedAt < dueClock.EndUtc THEN dueClock.EndUtc
    END)) legacyExpiry(At)`;

const dayStart = (day) => `CAST(CONVERT(datetime2(3), ${day}) AT TIME ZONE 'Turkey Standard Time' AT TIME ZONE 'UTC' AS datetime2(3))`;

// Ekrandaki sonuç etiketinin kodu (bkz. domain/reminders/reminderHistoryResult.js); iki sıra birlikte değişir.
const HISTORY_RESULT = `CASE
    WHEN FailureCode = 'DELIVERY_NOT_SUBMITTED' THEN 'NOT_SUBMITTED'
    WHEN FailureCode = 'RECIPIENTS_EXPIRED' THEN 'EXPIRED'
    WHEN Status = 'UNCERTAIN' OR FailureCode = 'MAIL_DELIVERY_UNCERTAIN' THEN 'UNCERTAIN'
    WHEN FailureCode = 'PARTIAL_RECIPIENTS' THEN 'PARTIAL'
    WHEN FailureCode = 'RECIPIENTS_PENDING' THEN 'WAITING'
    WHEN Status = 'SENT' THEN 'SENT'
    WHEN Status = 'FAILED' THEN 'FAILED'
    ELSE 'PROCESSING' END`;

// Kabul edilen e-posta sayısı `historyEntry` ile aynı kuralı izler: ham ilerleme
// (delivery1) alıcı başına bir basamaktır; tarihli ilerlemede sayı RecipientCount'tadır.
const RAW_ACCEPTED = `CASE WHEN LEFT(RecipientDigest, 10) = 'delivery1:'
      THEN LEN(SUBSTRING(RecipientDigest, 76, 400)) - LEN(REPLACE(SUBSTRING(RecipientDigest, 76, 400), '2', '')) ELSE 0 END`;
const HISTORY_ACCEPTED = `CASE
    WHEN TriggerCode NOT IN ('INDIVIDUAL', 'LEGACY') THEN CASE WHEN Status = 'SENT' THEN 1 ELSE 0 END
    WHEN Status = 'FAILED' AND ISNULL(FailureCode, '') <> 'RECIPIENTS_EXPIRED' AND ISNULL(LEFT(RecipientDigest, 10), '') <> 'delivery2:' THEN ${RAW_ACCEPTED}
    WHEN RecipientCount >= ${RAW_ACCEPTED} THEN RecipientCount ELSE ${RAW_ACCEPTED} END`;

// Hesaplanan sonuçlar süzülürken erken TOP kayıt kaybettirir. Bu yolda
// iki kaynağı ayrı sıralamadan yalnızca son sayfa için sıralıyoruz.
export function reminderOperationsSql(calculated) {
  const top = calculated ? '' : 'TOP (@historyBound)';
  const order = calculated ? '' : 'ORDER BY occurrence.RecordedAt DESC, TriggerCode, EntryId DESC';
  const dates = `(@firstDay IS NULL OR occurrence.RecordedAt >= ${dayStart('@firstDay')})
      AND (@lastDay IS NULL OR occurrence.RecordedAt < ${dayStart('DATEADD(day, 1, @lastDay)')})`;
  return [ `
  DECLARE @now datetime2(3) = SYSUTCDATETIME();
  DECLARE @nowMinute datetime2(3) = DATEADD(second, -DATEPART(second, @now), DATEADD(millisecond, -DATEPART(millisecond, @now), @now));
  DECLARE @businessDay date = CONVERT(date, @now AT TIME ZONE 'UTC' AT TIME ZONE 'Turkey Standard Time');
  DECLARE @today datetime2(3) = CAST(CONVERT(datetime2(3), @businessDay)
    AT TIME ZONE 'Turkey Standard Time' AT TIME ZONE 'UTC' AS datetime2(3));
  DECLARE @businessDayText char(10) = CONVERT(char(10), @businessDay, 23);
  DECLARE @staleBefore datetime2(3) = DATEADD(minute, -30, @now);
  DECLARE @unstartedBefore datetime2(3) = DATEADD(second, -90, @now);
  WITH RecentMessages AS (
    SELECT ${top} ReminderMessageId AS EntryId, TriggerCode, Status, TaskCount,
      CAST(1 AS int) AS RecipientCount, CategoryMask, FailureCode, CreatedAt, CompletedAt, CAST(NULL AS varchar(400)) AS RecipientDigest,
      CASE WHEN Status = 'PENDING' THEN CreatedAt END AS ActiveSince, occurrence.RecordedAt AS HistoryAt, 0 AS LegacyExpired
    FROM dbo.MR_ReminderMessages
    CROSS APPLY (VALUES (COALESCE(CompletedAt, CreatedAt))) occurrence(RecordedAt)
    WHERE TriggerCode <> 'TEST' AND (@trigger IS NULL OR TriggerCode = @trigger)
      AND ${dates}
      AND (@categoryMask IS NULL OR CategoryMask & @categoryMask <> 0)
      AND (@tasksMin IS NULL OR TaskCount >= @tasksMin) AND (@tasksMax IS NULL OR TaskCount <= @tasksMax)
      AND (@recipientsMin IS NULL OR @recipientsMin <= 1) AND (@recipientsMax IS NULL OR @recipientsMax >= 1)
      AND ${historyAfter('TriggerCode', 'ReminderMessageId', 'occurrence.RecordedAt')}
    ${order}
  ), Legacy AS (
    SELECT ${top} TaskReminderLogId AS EntryId, kind.TriggerCode,
      Status, 1 AS TaskCount, RecipientCount, CAST(0 AS tinyint) AS CategoryMask, FailureCode, CreatedAt,
      CASE WHEN active.Since IS NULL THEN CompletedAt END AS CompletedAt, RecipientDigest, active.Since AS ActiveSince,
      occurrence.RecordedAt AS HistoryAt, legacyWindow.Expired AS LegacyExpired
    FROM dbo.MR_TaskReminderLog
    CROSS APPLY (VALUES (CASE ReminderKind WHEN 'MANUAL' THEN 'INDIVIDUAL' ELSE 'LEGACY' END)) kind(TriggerCode)
    CROSS APPLY (VALUES (CASE WHEN Status = 'PENDING' THEN ${LEGACY_ACTIVE_SINCE} END)) active(Since)
    CROSS APPLY (VALUES (COALESCE(CASE WHEN active.Since IS NULL THEN CompletedAt END, CreatedAt))) occurrence(RecordedAt)
    ${LEGACY_WINDOW}
    WHERE ReminderMessageId IS NULL AND (@trigger IS NULL
        OR (@trigger = 'INDIVIDUAL' AND ReminderKind = 'MANUAL')
        OR (@trigger = 'LEGACY' AND ReminderKind = 'AUTOMATIC'))
      AND ${dates} AND @categoryMask IS NULL
      AND (@tasksMin IS NULL OR @tasksMin <= 1) AND (@tasksMax IS NULL OR @tasksMax >= 1)
      AND (@recipientsMin IS NULL OR RecipientCount >= @recipientsMin) AND (@recipientsMax IS NULL OR RecipientCount <= @recipientsMax)
      AND ${historyAfter('kind.TriggerCode', 'TaskReminderLogId', 'occurrence.RecordedAt')}
    ${order}
  ), Entries AS (
    SELECT * FROM RecentMessages UNION ALL SELECT * FROM Legacy
  ), History AS (
    SELECT *, CASE
      WHEN Status = 'PENDING' AND FailureCode = 'CLAIMED_NOT_STARTED' AND CreatedAt < @unstartedBefore THEN 'DELIVERY_NOT_SUBMITTED'
      WHEN Status = 'PENDING' AND FailureCode = 'RECIPIENTS_PENDING' AND (
        (TriggerCode = 'INDIVIDUAL' AND CompletedAt < @staleBefore)
        OR (TriggerCode = 'LEGACY' AND LegacyExpired = 1)) THEN 'RECIPIENTS_EXPIRED'
      WHEN FailureCode LIKE 'ABANDONED:%' THEN 'ABANDONED'
      ELSE NULLIF(FailureCode, 'CLAIMED_NOT_STARTED') END AS OutcomeCode
    FROM Entries
  ), Shown AS (
  SELECT EntryId, CONVERT(varchar(20), EntryId) AS CursorEntryId, TriggerCode, CASE
    WHEN OutcomeCode IN ('DELIVERY_NOT_SUBMITTED', 'RECIPIENTS_EXPIRED') THEN 'FAILED'
    WHEN Status = 'PENDING' AND
      (FailureCode = 'MAIL_DELIVERY_UNCERTAIN' OR ActiveSince < @staleBefore)
      THEN 'UNCERTAIN' ELSE Status END AS Status,
    TaskCount, RecipientCount, CategoryMask, OutcomeCode AS FailureCode, CreatedAt, CompletedAt, RecipientDigest, HistoryAt
  FROM History
  )
  SELECT * FROM Shown
  CROSS APPLY (VALUES (${HISTORY_RESULT})) outcome(ResultCode)
  CROSS APPLY (VALUES (${HISTORY_ACCEPTED})) accepted(EmailCount)
  WHERE (@firstDay IS NULL OR HistoryAt >= ${dayStart('@firstDay')})
    AND (@lastDay IS NULL OR HistoryAt < ${dayStart('DATEADD(day, 1, @lastDay)')})
    AND (@categoryMask IS NULL OR CategoryMask & @categoryMask <> 0)
    AND (@result IS NULL OR outcome.ResultCode = @result)
    AND (@emailsMin IS NULL OR accepted.EmailCount >= @emailsMin) AND (@emailsMax IS NULL OR accepted.EmailCount <= @emailsMax)
    AND (@tasksMin IS NULL OR TaskCount >= @tasksMin) AND (@tasksMax IS NULL OR TaskCount <= @tasksMax)
    AND (@recipientsMin IS NULL OR RecipientCount >= @recipientsMin) AND (@recipientsMax IS NULL OR RecipientCount <= @recipientsMax)
  ORDER BY HistoryAt DESC, TriggerCode, EntryId DESC
  OFFSET @offset ROWS FETCH NEXT @take ROWS ONLY;

  WITH AcceptedLegacy AS (
    SELECT TaskId, CASE
      WHEN LEFT(RecipientDigest, 10) = 'delivery2:' THEN
        CASE WHEN SUBSTRING(RecipientDigest, 76, 10) = @businessDayText
          THEN TRY_CONVERT(int, SUBSTRING(RecipientDigest, 87, 3)) ELSE 0 END
      WHEN Status IN ('SENT', 'PENDING') AND CompletedAt >= @today
        AND ISNULL(LEFT(RecipientDigest, 10), '') <> 'delivery1:' THEN RecipientCount
      ELSE 0 END AS AcceptedToday
    FROM dbo.MR_TaskReminderLog
    WHERE ReminderMessageId IS NULL AND RecipientCount > 0
      AND (COALESCE(CompletedAt, CreatedAt) >= @today OR
        (LEFT(RecipientDigest, 10) = 'delivery2:' AND SUBSTRING(RecipientDigest, 76, 10) = @businessDayText))
  ), NotifiedTasks AS (
    SELECT TaskId FROM dbo.MR_TaskReminderLog
    WHERE ReminderMessageId IS NOT NULL AND Status = 'SENT' AND CompletedAt >= @today
    UNION
    SELECT TaskId FROM AcceptedLegacy WHERE AcceptedToday > 0
  )
  SELECT
    (SELECT COUNT_BIG(*) FROM dbo.MR_ReminderMessages WHERE TriggerCode <> 'TEST' AND Status = 'SENT' AND CompletedAt >= @today)
    + (SELECT COALESCE(SUM(CONVERT(bigint, AcceptedToday)), 0) FROM AcceptedLegacy) AS EmailsToday,
    (SELECT COUNT(*) FROM NotifiedTasks) AS TasksToday,
    (SELECT COUNT_BIG(*) FROM dbo.MR_ReminderMessages WHERE TriggerCode <> 'TEST' AND Status = 'PENDING'
      AND CreatedAt >= CASE WHEN FailureCode = 'CLAIMED_NOT_STARTED' THEN @unstartedBefore ELSE @staleBefore END)
    + (SELECT COUNT_BIG(*) FROM dbo.MR_TaskReminderLog ${LEGACY_WINDOW} WHERE ReminderMessageId IS NULL AND Status = 'PENDING'
      AND ((FailureCode = 'RECIPIENTS_PENDING' AND (
        (ReminderKind = 'MANUAL' AND CompletedAt >= @staleBefore)
        OR (ReminderKind = 'AUTOMATIC' AND legacyWindow.Expired = 0)))
        OR (${LEGACY_ACTIVE_SINCE}) >= @staleBefore)) AS Pending,
    (SELECT COUNT_BIG(*) FROM dbo.MR_ReminderMessages WHERE TriggerCode <> 'TEST'
      AND ISNULL(FailureCode, '') NOT IN ('DELIVERY_NOT_SUBMITTED', 'CLAIMED_NOT_STARTED')
      AND ((Status IN ('FAILED', 'UNCERTAIN') AND CompletedAt >= @today)
        OR (Status = 'PENDING' AND CreatedAt < @staleBefore AND CreatedAt >= DATEADD(minute, -30, @today))))
    + (SELECT COUNT_BIG(*) FROM dbo.MR_TaskReminderLog ${LEGACY_WINDOW} ${LEGACY_EXPIRY} WHERE ReminderMessageId IS NULL
      AND ((Status = 'FAILED' AND CompletedAt >= @today)
        OR (Status = 'PENDING' AND FailureCode = 'MAIL_DELIVERY_UNCERTAIN' AND CompletedAt >= @today)
        OR (Status = 'PENDING' AND FailureCode = 'RECIPIENTS_PENDING' AND ReminderKind = 'MANUAL'
          AND CompletedAt < @staleBefore AND CompletedAt >= DATEADD(minute, -30, @today))
        OR (Status = 'PENDING' AND FailureCode = 'RECIPIENTS_PENDING' AND ReminderKind = 'AUTOMATIC'
          AND legacyWindow.Expired = 1 AND legacyExpiry.At >= @today AND legacyExpiry.At <= @now)
        OR (Status = 'PENDING' AND (${LEGACY_ACTIVE_SINCE}) < @staleBefore
          AND (${LEGACY_ACTIVE_SINCE}) >= DATEADD(minute, -30, @today)))) AS Unsuccessful,`,
  REMINDER_SCHEDULER_COLUMNS, ';'
].join('\n');
}

export const REMINDER_OPERATIONS_SQL = reminderOperationsSql(false);
