SET NOCOUNT ON;
SET XACT_ABORT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
SET ANSI_PADDING ON;
SET ANSI_WARNINGS ON;
SET ARITHABORT ON;
SET CONCAT_NULL_YIELDS_NULL ON;
SET NUMERIC_ROUNDABORT OFF;

BEGIN TRY
    BEGIN TRANSACTION;

    IF NOT EXISTS (SELECT 1 FROM dbo.MR_SchemaMigrations WHERE MigrationId = N'0020_coordination_recipient_history')
        THROW 51021, N'0021 öncesinde 0020 yükseltmesini uygulayın.', 1;

    IF NOT EXISTS (SELECT 1 FROM dbo.MR_SchemaMigrations WITH (UPDLOCK, HOLDLOCK)
                   WHERE MigrationId = N'0021_recipient_reminders')
    BEGIN
        -- Mevcut ayarlar ve tek görev şablonları aynen korunur.
        ALTER TABLE dbo.MR_ReminderSettings ADD
            OverdueEnabled bit NOT NULL CONSTRAINT DF_MR_ReminderSettings_OverdueEnabled DEFAULT (0),
            OverdueFrequencyDays int NOT NULL CONSTRAINT DF_MR_ReminderSettings_OverdueFrequency DEFAULT (1),
            ConsolidatedSubjectTemplate nvarchar(400) NULL,
            ConsolidatedBodyTemplate nvarchar(max) NULL,
            CONSTRAINT CK_MR_ReminderSettings_OverdueFrequency CHECK (OverdueFrequencyDays BETWEEN 1 AND 365);
        CREATE TABLE dbo.MR_ReminderMessages (
            ReminderMessageId bigint IDENTITY(1,1) NOT NULL CONSTRAINT PK_MR_ReminderMessages PRIMARY KEY,
            RunId uniqueidentifier NOT NULL,
            TriggerCode varchar(12) NOT NULL,
            RecipientSicil int NOT NULL,
            ActorSicil int NULL,
            Status varchar(12) NOT NULL,
            TaskCount int NOT NULL,
            CategoryMask tinyint NOT NULL,
            FailureCode varchar(60) NULL,
            CreatedAt datetime2(3) NOT NULL CONSTRAINT DF_MR_ReminderMessages_CreatedAt DEFAULT SYSUTCDATETIME(),
            CompletedAt datetime2(3) NULL,
            CONSTRAINT CK_MR_ReminderMessages_Trigger CHECK (TriggerCode IN ('SCHEDULER','ADMIN','BULK','TEST')),
            CONSTRAINT CK_MR_ReminderMessages_Status CHECK (Status IN ('PENDING','SENT','FAILED','UNCERTAIN')),
            CONSTRAINT CK_MR_ReminderMessages_TaskCount CHECK (TaskCount BETWEEN 0 AND 150),
            CONSTRAINT CK_MR_ReminderMessages_Categories CHECK (CategoryMask BETWEEN 0 AND 15)
        );
        CREATE INDEX IX_MR_ReminderMessages_Completed ON dbo.MR_ReminderMessages(CompletedAt) INCLUDE (TriggerCode, TaskCount, Status);
        CREATE INDEX IX_MR_ReminderMessages_Recipient ON dbo.MR_ReminderMessages(RecipientSicil, TriggerCode, CreatedAt DESC);
        ALTER TABLE dbo.MR_TaskReminderLog ADD ReminderMessageId bigint NULL
            CONSTRAINT FK_MR_TaskReminderLog_Message REFERENCES dbo.MR_ReminderMessages(ReminderMessageId);
        EXEC(N'CREATE INDEX IX_MR_TaskReminderLog_Message ON dbo.MR_TaskReminderLog(ReminderMessageId)
            WHERE ReminderMessageId IS NOT NULL;');
        INSERT dbo.MR_SchemaMigrations(MigrationId, Description)
        VALUES (N'0021_recipient_reminders', N'Alıcı bazında hatırlatmalar, gecikme ilkesi ve ileti denetimi');
    END;

    COMMIT TRANSACTION;
END TRY
BEGIN CATCH
    IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
    THROW;
END CATCH;
