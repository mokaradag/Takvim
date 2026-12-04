SET NOCOUNT ON;
SET XACT_ABORT ON;
/* Filtrelenmiş dizinlerin gerektirdiği oturum seçeneklerinin TAMAMI. */
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
SET ANSI_PADDING ON;
SET ANSI_WARNINGS ON;
SET ARITHABORT ON;
SET CONCAT_NULL_YIELDS_NULL ON;
SET NUMERIC_ROUNDABORT OFF;

BEGIN TRY
    BEGIN TRANSACTION;

    IF OBJECT_ID(N'dbo.HR02_rehisRehberwithMasrafYeri', N'U') IS NULL
        THROW 51000, 'Required source table dbo.HR02_rehisRehberwithMasrafYeri was not found.', 1;
    IF OBJECT_ID(N'dbo.A01_ProjeUrunFaaliyetRaporu', N'U') IS NULL
        THROW 51000, 'Required source table dbo.A01_ProjeUrunFaaliyetRaporu was not found.', 1;
    IF OBJECT_ID(N'dbo.HR09_projeSorumlu', N'U') IS NULL
        THROW 51000, 'Required source table dbo.HR09_projeSorumlu was not found.', 1;

    IF EXISTS (SELECT 1 FROM sys.objects WHERE schema_id = SCHEMA_ID(N'dbo') AND name LIKE N'MR[_]%' AND type IN ('U','V'))
        THROW 51000, 'MERGEN Rota MR_* objects already exist. Run the rollback script before clean creation.', 1;

    CREATE TABLE dbo.MR_SchemaMigrations (
        MigrationId nvarchar(100) NOT NULL CONSTRAINT PK_MR_SchemaMigrations PRIMARY KEY,
        Description nvarchar(500) NOT NULL,
        AppliedAt datetime2(7) NOT NULL CONSTRAINT DF_MR_SchemaMigrations_AppliedAt DEFAULT SYSUTCDATETIME()
    );

    CREATE TABLE dbo.MR_CreationAllocations (
        Proof uniqueidentifier NOT NULL,
        Sicil int NOT NULL,
        EntityType varchar(7) NOT NULL,
        EntityId uniqueidentifier NOT NULL,
        ProjectId uniqueidentifier NOT NULL,
        ExpiresAt datetime2(3) NOT NULL,
        CONSTRAINT PK_MR_CreationAllocations PRIMARY KEY (Proof),
        CONSTRAINT UQ_MR_CreationAllocations_Entity UNIQUE (EntityId),
        CONSTRAINT CK_MR_CreationAllocations_Type CHECK (EntityType IN ('PROJECT', 'WBS', 'TASK'))
    );
    CREATE INDEX IX_MR_CreationAllocations_Owner ON dbo.MR_CreationAllocations(Sicil, ExpiresAt);

    CREATE TABLE dbo.MR_UserRoles (
        Sicil int NOT NULL,
        RoleCode varchar(50) NOT NULL,
        IsActive bit NOT NULL CONSTRAINT DF_MR_UserRoles_IsActive DEFAULT (1),
        CreatedAt datetime2(7) NOT NULL CONSTRAINT DF_MR_UserRoles_CreatedAt DEFAULT SYSUTCDATETIME(),
        CreatedBySicil int NULL,
        UpdatedAt datetime2(7) NOT NULL CONSTRAINT DF_MR_UserRoles_UpdatedAt DEFAULT SYSUTCDATETIME(),
        UpdatedBySicil int NULL,
        RowVersion rowversion NOT NULL,
        CONSTRAINT PK_MR_UserRoles PRIMARY KEY (Sicil, RoleCode),
        CONSTRAINT CK_MR_UserRoles_RoleCode CHECK (RoleCode IN ('SYSTEM_ADMIN'))
    );
    CREATE INDEX IX_MR_UserRoles_Role_Active_Sicil ON dbo.MR_UserRoles(RoleCode, IsActive, Sicil);

    CREATE TABLE dbo.MR_Calendars (
        CalendarId uniqueidentifier NOT NULL CONSTRAINT DF_MR_Calendars_Id DEFAULT NEWSEQUENTIALID(),
        Name nvarchar(255) NOT NULL,
        TimeZone nvarchar(100) NOT NULL,
        IsDefault bit NOT NULL CONSTRAINT DF_MR_Calendars_IsDefault DEFAULT (0),
        IsActive bit NOT NULL CONSTRAINT DF_MR_Calendars_IsActive DEFAULT (1),
        CreatedAt datetime2(7) NOT NULL CONSTRAINT DF_MR_Calendars_CreatedAt DEFAULT SYSUTCDATETIME(),
        CreatedBySicil int NULL,
        UpdatedAt datetime2(7) NOT NULL CONSTRAINT DF_MR_Calendars_UpdatedAt DEFAULT SYSUTCDATETIME(),
        UpdatedBySicil int NULL,
        RowVersion rowversion NOT NULL,
        CONSTRAINT PK_MR_Calendars PRIMARY KEY (CalendarId)
    );
    CREATE UNIQUE INDEX UX_MR_Calendars_ActiveDefault ON dbo.MR_Calendars(IsDefault) WHERE IsDefault = 1 AND IsActive = 1;

    CREATE TABLE dbo.MR_CalendarWorkingDays (
        CalendarId uniqueidentifier NOT NULL,
        Weekday tinyint NOT NULL,
        CONSTRAINT PK_MR_CalendarWorkingDays PRIMARY KEY (CalendarId, Weekday),
        CONSTRAINT FK_MR_CalendarWorkingDays_Calendars FOREIGN KEY (CalendarId) REFERENCES dbo.MR_Calendars(CalendarId),
        CONSTRAINT CK_MR_CalendarWorkingDays_Weekday CHECK (Weekday BETWEEN 0 AND 6)
    );

    CREATE TABLE dbo.MR_CalendarHolidays (
        CalendarId uniqueidentifier NOT NULL,
        HolidayDate date NOT NULL,
        Name nvarchar(255) NOT NULL,
        ShortName nvarchar(100) NULL,
        CONSTRAINT PK_MR_CalendarHolidays PRIMARY KEY (CalendarId, HolidayDate),
        CONSTRAINT FK_MR_CalendarHolidays_Calendars FOREIGN KEY (CalendarId) REFERENCES dbo.MR_Calendars(CalendarId)
    );

    CREATE TABLE dbo.MR_Projects (
        ProjectId uniqueidentifier NOT NULL CONSTRAINT DF_MR_Projects_Id DEFAULT NEWSEQUENTIALID(),
        SourceType varchar(20) NOT NULL,
        ProjectCode nvarchar(255) NULL,
        ProjectName nvarchar(1000) NOT NULL,
        ProjectTypeCode nvarchar(255) NULL,
        ProjectTypeName nvarchar(1000) NULL,
        LeadSicil int NULL,
        DataDate date NULL,
        ColorToken varchar(50) NULL,
        CalendarId uniqueidentifier NULL,
        IsActive bit NOT NULL CONSTRAINT DF_MR_Projects_IsActive DEFAULT (1),
        CreatedAt datetime2(7) NOT NULL CONSTRAINT DF_MR_Projects_CreatedAt DEFAULT SYSUTCDATETIME(),
        CreatedBySicil int NULL,
        UpdatedAt datetime2(7) NOT NULL CONSTRAINT DF_MR_Projects_UpdatedAt DEFAULT SYSUTCDATETIME(),
        UpdatedBySicil int NULL,
        RowVersion rowversion NOT NULL,
        CONSTRAINT PK_MR_Projects PRIMARY KEY (ProjectId),
        CONSTRAINT FK_MR_Projects_Calendars FOREIGN KEY (CalendarId) REFERENCES dbo.MR_Calendars(CalendarId),
        CONSTRAINT CK_MR_Projects_SourceType CHECK (SourceType IN ('CORPORATE','MANUAL'))
    );
    CREATE UNIQUE INDEX UX_MR_Projects_ProjectCode ON dbo.MR_Projects(ProjectCode) WHERE ProjectCode IS NOT NULL;
    /* PK_MR_Projects zaten ProjectId uzerinde benzersiz kumelenmis dizin kurar.
       Ayri bir UX_MR_Projects_Project_ProjectId dizini anahtarin ikinci bir
       kopyasini saklayip her ekleme/guncelleme/silmede yazma maliyeti ekliyordu;
       hicbir bilesik yabanci anahtar bu dizini hedef almiyor. */
    CREATE INDEX IX_MR_Projects_Source_Active ON dbo.MR_Projects(SourceType, IsActive, ProjectCode);
    CREATE INDEX IX_MR_Projects_CalendarId ON dbo.MR_Projects(CalendarId);

    CREATE TABLE dbo.MR_ProjectTags (
        ProjectTagId uniqueidentifier NOT NULL CONSTRAINT DF_MR_ProjectTags_Id DEFAULT NEWSEQUENTIALID(),
        ProjectId uniqueidentifier NOT NULL,
        TagName nvarchar(255) NOT NULL,
        -- Etiketin görsel kimliği: uygulama paletinden bir renk anahtarı ve
        -- simge adı. NULL değerler arayüzde ada göre türetilen varsayılana düşer.
        ColorToken varchar(20) NULL,
        IconKey varchar(40) NULL,
        SortOrder int NULL,
        CreatedAt datetime2(7) NOT NULL CONSTRAINT DF_MR_ProjectTags_CreatedAt DEFAULT SYSUTCDATETIME(),
        CreatedBySicil int NULL,
        CONSTRAINT PK_MR_ProjectTags PRIMARY KEY (ProjectTagId),
        CONSTRAINT FK_MR_ProjectTags_Projects FOREIGN KEY (ProjectId) REFERENCES dbo.MR_Projects(ProjectId),
        CONSTRAINT UX_MR_ProjectTags_Project_Tag UNIQUE (ProjectId, TagName)
    );

    CREATE TABLE dbo.MR_ProjectAccess (
        ProjectId uniqueidentifier NOT NULL,
        Sicil int NOT NULL,
        AccessLevel varchar(20) NOT NULL,
        GrantSource varchar(30) NOT NULL,
        IsActive bit NOT NULL CONSTRAINT DF_MR_ProjectAccess_IsActive DEFAULT (1),
        CreatedAt datetime2(7) NOT NULL CONSTRAINT DF_MR_ProjectAccess_CreatedAt DEFAULT SYSUTCDATETIME(),
        CreatedBySicil int NULL,
        UpdatedAt datetime2(7) NOT NULL CONSTRAINT DF_MR_ProjectAccess_UpdatedAt DEFAULT SYSUTCDATETIME(),
        UpdatedBySicil int NULL,
        RowVersion rowversion NOT NULL,
        CONSTRAINT PK_MR_ProjectAccess PRIMARY KEY (ProjectId, Sicil),
        CONSTRAINT FK_MR_ProjectAccess_Projects FOREIGN KEY (ProjectId) REFERENCES dbo.MR_Projects(ProjectId),
        CONSTRAINT CK_MR_ProjectAccess_Level CHECK (AccessLevel IN ('FULL','READ')),
        CONSTRAINT CK_MR_ProjectAccess_Source CHECK (GrantSource IN ('OWNER','MANUAL_GRANT'))
    );
    CREATE INDEX IX_MR_ProjectAccess_Sicil_Active_Level ON dbo.MR_ProjectAccess(Sicil, IsActive, AccessLevel, ProjectId);

    -- İş dağılım ağacı iki kaynaktan beslenir:
    --   SourceType = 'MANUAL'    → MERGEN Rota kullanıcılarının tanımladığı serbest yapı
    --   SourceType = 'CORPORATE' → kurumsal CN43N tablosundan eşitlenen, salt okunur yapı
    -- Kurumsal satırlar CN43N kolonlarını taşır: SourceKey = "WBS element",
    -- OutlineCode = "PYP kodu", WbsLevel = "Level", StatusCode = "Status",
    -- ElementTypeCode = "Proj.type". Proje kök düğümü MERGEN Rota tarafından
    -- üretilir; SourceKey değeri NULL kalır ve eşitleme onu asla silmez.
    CREATE TABLE dbo.MR_WBS (
        WbsId uniqueidentifier NOT NULL CONSTRAINT DF_MR_WBS_Id DEFAULT NEWSEQUENTIALID(),
        ProjectId uniqueidentifier NOT NULL,
        ParentWbsId uniqueidentifier NULL,
        Code nvarchar(100) NOT NULL,
        Name nvarchar(1000) NOT NULL,
        SortOrder int NULL,
        SourceType varchar(20) NOT NULL CONSTRAINT DF_MR_WBS_SourceType DEFAULT ('MANUAL'),
        SourceKey nvarchar(255) NULL,
        OutlineCode nvarchar(255) NULL,
        WbsLevel int NULL,
        StatusCode nvarchar(100) NULL,
        ElementTypeCode nvarchar(10) NULL,
        CreatedAt datetime2(7) NOT NULL CONSTRAINT DF_MR_WBS_CreatedAt DEFAULT SYSUTCDATETIME(),
        CreatedBySicil int NULL,
        UpdatedAt datetime2(7) NOT NULL CONSTRAINT DF_MR_WBS_UpdatedAt DEFAULT SYSUTCDATETIME(),
        UpdatedBySicil int NULL,
        RowVersion rowversion NOT NULL,
        CONSTRAINT PK_MR_WBS PRIMARY KEY (WbsId),
        CONSTRAINT FK_MR_WBS_Projects FOREIGN KEY (ProjectId) REFERENCES dbo.MR_Projects(ProjectId),
        CONSTRAINT UX_MR_WBS_Id_Project UNIQUE (WbsId, ProjectId),
        CONSTRAINT UX_MR_WBS_Project_Code UNIQUE (ProjectId, Code),
        CONSTRAINT FK_MR_WBS_Parent_SameProject FOREIGN KEY (ParentWbsId, ProjectId) REFERENCES dbo.MR_WBS(WbsId, ProjectId),
        CONSTRAINT CK_MR_WBS_SourceType CHECK (SourceType IN ('CORPORATE','MANUAL')),
        CONSTRAINT CK_MR_WBS_SourceKey CHECK (SourceKey IS NULL OR SourceType = 'CORPORATE'),
        CONSTRAINT CK_MR_WBS_Level CHECK (WbsLevel IS NULL OR WbsLevel >= 0)
    );
    CREATE INDEX IX_MR_WBS_Project_Parent_Sort ON dbo.MR_WBS(ProjectId, ParentWbsId, SortOrder);
    CREATE UNIQUE INDEX UX_MR_WBS_Project_SourceKey ON dbo.MR_WBS(ProjectId, SourceKey) WHERE SourceKey IS NOT NULL;
    CREATE INDEX IX_MR_WBS_Project_Source ON dbo.MR_WBS(ProjectId, SourceType, OutlineCode);

    CREATE TABLE dbo.MR_Tasks (
        TaskId uniqueidentifier NOT NULL CONSTRAINT DF_MR_Tasks_Id DEFAULT NEWSEQUENTIALID(),
        ProjectId uniqueidentifier NOT NULL,
        WbsId uniqueidentifier NULL,
        CalendarId uniqueidentifier NULL,
        Title nvarchar(1000) NOT NULL,
        Description nvarchar(max) NULL,
        Keyword nvarchar(255) NULL,
        Status varchar(30) NOT NULL,
        Priority varchar(30) NOT NULL CONSTRAINT DF_MR_Tasks_Priority DEFAULT ('medium'),
        IsMilestone bit NOT NULL CONSTRAINT DF_MR_Tasks_IsMilestone DEFAULT (0),
        PlannedStart date NULL,
        PlannedFinish date NULL,
        PlannedDurationDays decimal(10,2) NULL,
        TargetFinish date NULL,
        ActualStart date NULL,
        ActualFinish date NULL,
        RemainingDurationDays decimal(10,2) NULL,
        Progress decimal(5,2) NULL,
        PlannedHours decimal(12,2) NULL,
        ActualHours decimal(12,2) NULL,
        Budget decimal(19,4) NULL,
        Spent decimal(19,4) NULL,
        -- Tekrarlayan gorev: RFC 5545 RRULE govdesi yalnizca SERI SABLONUNDA
        -- bulunur; uretilen yinelemeler RecurrenceParentTaskId ile baglanir.
        RecurrenceRule nvarchar(400) NULL,
        RecurrenceParentTaskId uniqueidentifier NULL,
        -- Yinelemenin DEGISMEZ seri kimligi (RFC 5545 RECURRENCE-ID karsiligi).
        -- Gorev ertelense bile bu tarih durur; ayni seri gunu icin ikinci bir
        -- yineleme uretilemez (asagidaki tekil dizin bunu zorunlu kilar).
        RecurrenceOccurrenceDate date NULL,
        SortOrder int NULL,
        CreatedAt datetime2(7) NOT NULL CONSTRAINT DF_MR_Tasks_CreatedAt DEFAULT SYSUTCDATETIME(),
        CreatedBySicil int NULL,
        UpdatedAt datetime2(7) NOT NULL CONSTRAINT DF_MR_Tasks_UpdatedAt DEFAULT SYSUTCDATETIME(),
        UpdatedBySicil int NULL,
        RowVersion rowversion NOT NULL,
        CONSTRAINT PK_MR_Tasks PRIMARY KEY (TaskId),
        CONSTRAINT FK_MR_Tasks_Projects FOREIGN KEY (ProjectId) REFERENCES dbo.MR_Projects(ProjectId),
        CONSTRAINT FK_MR_Tasks_WBS_SameProject FOREIGN KEY (WbsId, ProjectId) REFERENCES dbo.MR_WBS(WbsId, ProjectId),
        CONSTRAINT FK_MR_Tasks_Calendars FOREIGN KEY (CalendarId) REFERENCES dbo.MR_Calendars(CalendarId),
        CONSTRAINT UX_MR_Tasks_Id_Project UNIQUE (TaskId, ProjectId),
        CONSTRAINT CK_MR_Tasks_Progress CHECK (Progress IS NULL OR Progress BETWEEN 0 AND 100),
        CONSTRAINT CK_MR_Tasks_Durations CHECK ((PlannedDurationDays IS NULL OR PlannedDurationDays >= 0) AND (RemainingDurationDays IS NULL OR RemainingDurationDays >= 0)),
        CONSTRAINT CK_MR_Tasks_PlannedDates CHECK (PlannedStart IS NULL OR PlannedFinish IS NULL OR PlannedFinish >= PlannedStart),
        CONSTRAINT CK_MR_Tasks_ActualDates CHECK ((ActualFinish IS NULL OR ActualStart IS NOT NULL) AND (ActualStart IS NULL OR ActualFinish IS NULL OR ActualFinish >= ActualStart)),
        CONSTRAINT CK_MR_Tasks_MilestoneDuration CHECK (IsMilestone = 0 OR ISNULL(PlannedDurationDays, 0) = 0),
        CONSTRAINT CK_MR_Tasks_Status CHECK (Status IN ('planned','in-progress','done')),
        CONSTRAINT CK_MR_Tasks_Priority CHECK (Priority IN ('low','medium','high','critical','normal')),
        -- Sablon AYNI projede olmalidir. Yalnizca TaskId'ye bakan yabanci
        -- anahtar, B projesindeki bir gorevin A projesindeki bir sablona
        -- baglanmasina izin veriyordu; boyle bir seri gecersizdir ve yineleme
        -- uretimi, erisim suzgeci ile silme davranisi yanlis proje uzerinde
        -- calisirdi. Bilesik anahtar mevcut UX_MR_Tasks_Id_Project'e dayanir.
        CONSTRAINT FK_MR_Tasks_RecurrenceParent FOREIGN KEY (RecurrenceParentTaskId, ProjectId) REFERENCES dbo.MR_Tasks(TaskId, ProjectId),
        -- Yineleme kendi kuralini tasiyamaz: kural tek bir sablonda yasar.
        CONSTRAINT CK_MR_Tasks_Recurrence CHECK (RecurrenceParentTaskId IS NULL OR RecurrenceRule IS NULL),
        -- Seri kimligi yalnizca bir yinelemede anlamlidir.
        CONSTRAINT CK_MR_Tasks_RecurrenceOccurrence CHECK (RecurrenceOccurrenceDate IS NULL OR RecurrenceParentTaskId IS NOT NULL),
        CONSTRAINT CK_MR_Tasks_RecurrenceSelf CHECK (RecurrenceParentTaskId IS NULL OR RecurrenceParentTaskId <> TaskId)
    );
    CREATE INDEX IX_MR_Tasks_Project_Status ON dbo.MR_Tasks(ProjectId, Status, SortOrder);
    CREATE INDEX IX_MR_Tasks_Project_TargetFinish ON dbo.MR_Tasks(ProjectId, TargetFinish);
    CREATE INDEX IX_MR_Tasks_Project_PlannedRange ON dbo.MR_Tasks(ProjectId, PlannedStart, PlannedFinish);
    CREATE INDEX IX_MR_Tasks_WbsId ON dbo.MR_Tasks(WbsId, SortOrder);
    -- Gorev OLUSTURAN yuklemi (CreatedBySicil = @sicil) yetki baglami, anlik
    -- goruntu ve yetkili mutasyon yanitinda calisir. ProjectId ile baslayan
    -- dizinler bu sutunu tasimadigi icin yuklem tablonun tamami kadar is
    -- yapiyordu; dar dizin maliyeti kullanicinin kendi gorev sayisina baglar.
    CREATE INDEX IX_MR_Tasks_CreatedBySicil ON dbo.MR_Tasks(CreatedBySicil) INCLUDE (ProjectId);
    CREATE INDEX IX_MR_Tasks_RecurrenceParent ON dbo.MR_Tasks(RecurrenceParentTaskId) WHERE RecurrenceParentTaskId IS NOT NULL;
    -- Ayni seri gunu icin iki yineleme olusturulamaz. Istemci tarafi denetim
    -- eszamanli iki yaziciyi durduramaz: her ikisi de gunu "eksik" gorup farkli
    -- TaskId ile ekleyebilir. Tekillik bu yuzden kalici katmanda zorunlu kilinir.
    CREATE UNIQUE INDEX UX_MR_Tasks_RecurrenceOccurrence
        ON dbo.MR_Tasks(RecurrenceParentTaskId, RecurrenceOccurrenceDate)
        WHERE RecurrenceParentTaskId IS NOT NULL AND RecurrenceOccurrenceDate IS NOT NULL;

    CREATE TABLE dbo.MR_TaskAssignees (
        TaskId uniqueidentifier NOT NULL,
        Sicil int NOT NULL,
        AssignedAt datetime2(7) NOT NULL CONSTRAINT DF_MR_TaskAssignees_AssignedAt DEFAULT SYSUTCDATETIME(),
        AssignedBySicil int NULL,
        CONSTRAINT PK_MR_TaskAssignees PRIMARY KEY (TaskId, Sicil),
        CONSTRAINT FK_MR_TaskAssignees_Tasks FOREIGN KEY (TaskId) REFERENCES dbo.MR_Tasks(TaskId)
    );
    CREATE INDEX IX_MR_TaskAssignees_Sicil_Task ON dbo.MR_TaskAssignees(Sicil, TaskId);

    CREATE TABLE dbo.MR_TaskScheduleChangeRequests (
        RequestId uniqueidentifier NOT NULL CONSTRAINT DF_MR_TaskScheduleChangeRequests_Id DEFAULT NEWSEQUENTIALID(),
        TaskId uniqueidentifier NOT NULL,
        TaskTitleSnapshot nvarchar(1000) NULL,
        ProjectIdSnapshot uniqueidentifier NULL,
        ProjectNameSnapshot nvarchar(1000) NULL,
        ProjectCodeSnapshot nvarchar(100) NULL,
        RequesterSicil int NOT NULL,
        DecisionOwnerSicil int NOT NULL,
        OriginalPlannedStart date NULL,
        ProposedPlannedStart date NULL,
        OriginalPlannedFinish date NULL,
        ProposedPlannedFinish date NULL,
        OriginalTargetFinish date NULL,
        ProposedTargetFinish date NULL,
        RequesterMessage nvarchar(2000) NOT NULL,
        Status varchar(20) NOT NULL,
        CreatedAgainstTaskVersion binary(8) NOT NULL,
        CreatedAt datetime2(7) NOT NULL CONSTRAINT DF_MR_TaskScheduleChangeRequests_CreatedAt DEFAULT SYSUTCDATETIME(),
        DecidedAt datetime2(7) NULL,
        DecisionBySicil int NULL,
        DecisionMessage nvarchar(2000) NULL,
        RowVersion rowversion NOT NULL,
        CONSTRAINT PK_MR_TaskScheduleChangeRequests PRIMARY KEY (RequestId),
        CONSTRAINT CK_MR_TaskScheduleChangeRequests_Status
            CHECK (Status IN ('PENDING','ACCEPTED','REJECTED','CANCELLED','STALE')),
        CONSTRAINT CK_MR_TaskScheduleChangeRequests_PlannedDates
            CHECK (ProposedPlannedStart IS NULL OR ProposedPlannedFinish IS NULL OR ProposedPlannedFinish >= ProposedPlannedStart)
    );
    CREATE UNIQUE INDEX UX_MR_TaskScheduleChangeRequests_RequesterPending
        ON dbo.MR_TaskScheduleChangeRequests(TaskId, RequesterSicil)
        WHERE Status = 'PENDING';
    CREATE INDEX IX_MR_TaskScheduleChangeRequests_OwnerStatus
        ON dbo.MR_TaskScheduleChangeRequests(DecisionOwnerSicil, Status, CreatedAt DESC);
    CREATE INDEX IX_MR_TaskScheduleChangeRequests_RequesterStatus
        ON dbo.MR_TaskScheduleChangeRequests(RequesterSicil, Status, CreatedAt DESC);

        CREATE TABLE dbo.MR_ScheduleRequestNotifications (
            RequestId uniqueidentifier NOT NULL,
            Sicil int NOT NULL,
            ReadVersion binary(8) NULL,
            DismissedVersion binary(8) NULL,
            UpdatedAt datetime2(7) NOT NULL CONSTRAINT DF_MR_ScheduleRequestNotifications_UpdatedAt DEFAULT SYSUTCDATETIME(),
            CONSTRAINT PK_MR_ScheduleRequestNotifications PRIMARY KEY (RequestId, Sicil),
            CONSTRAINT FK_MR_ScheduleRequestNotifications_Request FOREIGN KEY (RequestId)
                REFERENCES dbo.MR_TaskScheduleChangeRequests(RequestId)
        );

    /* Kurum dışı atama koordinasyonu. Talep edilen sorumlu ONAYLANANA kadar
       MR_TaskAssignees'e yazılmaz; iş yükü ve raporlar yalnızca gerçek
       sorumluyu görür (bkz. docs/TALEPLER-VE-BILDIRIMLER.md). */
    CREATE TABLE dbo.MR_TaskAssignmentCoordinations (
        CoordinationId uniqueidentifier NOT NULL
            CONSTRAINT DF_MR_TaskAssignmentCoordinations_Id DEFAULT NEWSEQUENTIALID(),
        TaskId uniqueidentifier NOT NULL,
        RequesterSicil int NOT NULL,
        RequestedAssigneeSicil int NOT NULL,
        SuggestedAssigneeSicil int NULL,
        Mode varchar(20) NOT NULL,
        Status varchar(25) NOT NULL,
        RequesterMessage nvarchar(2000) NULL,
        DecisionMessage nvarchar(2000) NULL,
        DecisionBySicil int NULL,
        OriginalAssigneeSicils nvarchar(2000) NULL,
        TaskTitleSnapshot nvarchar(1000) NULL,
        ProjectIdSnapshot uniqueidentifier NULL,
        ProjectNameSnapshot nvarchar(1000) NULL,
        ProjectCodeSnapshot nvarchar(100) NULL,
        AssigneeNameSnapshot nvarchar(1000) NULL,
        AssigneeOrgSnapshot nvarchar(1000) NULL,
        TargetFinishSnapshot date NULL,
        CreatedAgainstTaskVersion binary(8) NULL,
        CorrelationId uniqueidentifier NULL,
        CreatedAt datetime2(7) NOT NULL
            CONSTRAINT DF_MR_TaskAssignmentCoordinations_CreatedAt DEFAULT SYSUTCDATETIME(),
        DecidedAt datetime2(7) NULL,
        RowVersion rowversion NOT NULL,
        CONSTRAINT PK_MR_TaskAssignmentCoordinations PRIMARY KEY (CoordinationId),
        CONSTRAINT CK_MR_TaskAssignmentCoordinations_Mode CHECK (Mode IN ('REQUEST','NOTICE')),
        CONSTRAINT CK_MR_TaskAssignmentCoordinations_Status
            CHECK (Status IN ('PENDING','APPROVED','REJECTED','CHANGE_REQUESTED',
                              'CANCELLATION_REQUESTED','CANCELLED','STALE'))
    );
    CREATE UNIQUE INDEX UX_MR_TaskAssignmentCoordinations_OpenRequest
        ON dbo.MR_TaskAssignmentCoordinations(TaskId, RequestedAssigneeSicil)
        WHERE Status IN ('PENDING','CANCELLATION_REQUESTED');
    CREATE INDEX IX_MR_TaskAssignmentCoordinations_TaskStatus
        ON dbo.MR_TaskAssignmentCoordinations(TaskId, Status)
        INCLUDE (RequestedAssigneeSicil, RequesterSicil);
    CREATE INDEX IX_MR_TaskAssignmentCoordinations_RequesterStatus
        ON dbo.MR_TaskAssignmentCoordinations(RequesterSicil, Status, CreatedAt DESC);

    CREATE TABLE dbo.MR_AssignmentCoordinationRecipients (
        CoordinationId uniqueidentifier NOT NULL,
        Sicil int NOT NULL,
        RecipientRole varchar(20) NOT NULL,
        ReadVersion binary(8) NULL,
        DismissedVersion binary(8) NULL,
        UpdatedAt datetime2(7) NOT NULL
            CONSTRAINT DF_MR_AssignmentCoordinationRecipients_UpdatedAt DEFAULT SYSUTCDATETIME(),
        CONSTRAINT PK_MR_AssignmentCoordinationRecipients PRIMARY KEY (CoordinationId, Sicil),
        CONSTRAINT CK_MR_AssignmentCoordinationRecipients_Role
            CHECK (RecipientRole IN ('MANAGER','ASSIGNEE','REQUESTER')),
        CONSTRAINT FK_MR_AssignmentCoordinationRecipients_Coordination FOREIGN KEY (CoordinationId)
            REFERENCES dbo.MR_TaskAssignmentCoordinations(CoordinationId)
    );
    CREATE INDEX IX_MR_AssignmentCoordinationRecipients_Sicil
        ON dbo.MR_AssignmentCoordinationRecipients(Sicil, CoordinationId);

    /* Zil bildirimleri. Kayıt YETKİLİ sorumlu kümesi değiştiğinde yazılır;
       başlık/açıklama düzenlemesi bildirim üretmez. */
    CREATE TABLE dbo.MR_TaskNotifications (
        NotificationId uniqueidentifier NOT NULL
            CONSTRAINT DF_MR_TaskNotifications_Id DEFAULT NEWSEQUENTIALID(),
        RecipientSicil int NOT NULL,
        Kind varchar(30) NOT NULL,
        TaskId uniqueidentifier NULL,
        ActorSicil int NULL,
        ActorNameSnapshot nvarchar(1000) NULL,
        TaskTitleSnapshot nvarchar(1000) NULL,
        ProjectIdSnapshot uniqueidentifier NULL,
        ProjectNameSnapshot nvarchar(1000) NULL,
        ProjectCodeSnapshot nvarchar(100) NULL,
        TargetFinishSnapshot date NULL,
        PrioritySnapshot varchar(20) NULL,
        TaskCount int NOT NULL CONSTRAINT DF_MR_TaskNotifications_TaskCount DEFAULT 1,
        EventKey nvarchar(200) NOT NULL,
        OccurredAt datetime2(7) NOT NULL
            CONSTRAINT DF_MR_TaskNotifications_OccurredAt DEFAULT SYSUTCDATETIME(),
        /* Satır yazıldıktan sonra DEĞİŞMEZ; okundu/temizlendi işaretleri tek
           yönlüdür ve bu yüzden sürüm kapısı gerektirmez. */
        ReadAt datetime2(7) NULL,
        DismissedAt datetime2(7) NULL,
        RowVersion rowversion NOT NULL,
        CONSTRAINT PK_MR_TaskNotifications PRIMARY KEY (NotificationId),
        CONSTRAINT CK_MR_TaskNotifications_Kind CHECK (Kind IN ('TASK_ASSIGNED','TASK_UNASSIGNED'))
    );
    CREATE UNIQUE INDEX UX_MR_TaskNotifications_RecipientEvent
        ON dbo.MR_TaskNotifications(RecipientSicil, EventKey);
    CREATE INDEX IX_MR_TaskNotifications_RecipientOccurred
        ON dbo.MR_TaskNotifications(RecipientSicil, OccurredAt DESC);

    /* İsteğe bağlı e-posta NİYETİ. Görev işlemi SMTP'yi beklemez; teslimat
       arka plan çalışanındadır (bkz. server/notifications/taskMailWorker.js). */
    CREATE TABLE dbo.MR_TaskMailOutbox (
        MailId bigint IDENTITY(1,1) NOT NULL,
        Kind varchar(30) NOT NULL,
        TaskId uniqueidentifier NULL,
        RecipientSicil int NOT NULL,
        PayloadJson nvarchar(max) NOT NULL,
        Status varchar(20) NOT NULL CONSTRAINT DF_MR_TaskMailOutbox_Status DEFAULT 'PENDING',
        AttemptCount int NOT NULL CONSTRAINT DF_MR_TaskMailOutbox_AttemptCount DEFAULT 0,
        NextAttemptAt datetime2(7) NOT NULL
            CONSTRAINT DF_MR_TaskMailOutbox_NextAttemptAt DEFAULT SYSUTCDATETIME(),
        LeaseExpiresAt datetime2(7) NULL,
        /* Kiralama SAHİPLİK belirtecidir: tur biterken durum yazması yalnızca
           kirayı hâlâ elinde tutan örnekten kabul edilir. */
        LeaseToken uniqueidentifier NULL,
        LastFailureCode varchar(60) NULL,
        DedupeKey nvarchar(200) NOT NULL,
        CreatedAt datetime2(7) NOT NULL
            CONSTRAINT DF_MR_TaskMailOutbox_CreatedAt DEFAULT SYSUTCDATETIME(),
        UpdatedAt datetime2(7) NOT NULL
            CONSTRAINT DF_MR_TaskMailOutbox_UpdatedAt DEFAULT SYSUTCDATETIME(),
        SentAt datetime2(7) NULL,
        CONSTRAINT PK_MR_TaskMailOutbox PRIMARY KEY (MailId),
        CONSTRAINT CK_MR_TaskMailOutbox_Status CHECK (Status IN ('PENDING','SENT','FAILED'))
    );
    CREATE UNIQUE INDEX UX_MR_TaskMailOutbox_DedupeKey ON dbo.MR_TaskMailOutbox(DedupeKey);
    CREATE INDEX IX_MR_TaskMailOutbox_Due ON dbo.MR_TaskMailOutbox(Status, NextAttemptAt)
        INCLUDE (RecipientSicil, AttemptCount);

    /* Sicil başına TEK nabız satırı: sekme, istek ve örnek sayısı tabloyu
       büyütmez (bkz. docs/SISTEM-YONETIMI.md · Aktif Kullanıcılar). */
    CREATE TABLE dbo.MR_UserPresence (
        Sicil int NOT NULL,
        FirstSeenAt datetime2(7) NOT NULL
            CONSTRAINT DF_MR_UserPresence_FirstSeenAt DEFAULT SYSUTCDATETIME(),
        SessionStartedAt datetime2(7) NOT NULL
            CONSTRAINT DF_MR_UserPresence_SessionStartedAt DEFAULT SYSUTCDATETIME(),
        LastSeenAt datetime2(7) NOT NULL
            CONSTRAINT DF_MR_UserPresence_LastSeenAt DEFAULT SYSUTCDATETIME(),
        CONSTRAINT PK_MR_UserPresence PRIMARY KEY (Sicil)
    );
    CREATE INDEX IX_MR_UserPresence_LastSeenAt ON dbo.MR_UserPresence(LastSeenAt DESC) INCLUDE (Sicil);

    /* Sicil başına EN FAZLA bir kişisel yapay zekâ anahtarı; yalnızca şifreli
       hâli saklanır (bkz. docs/YAPAY-ZEKA-PLATFORMU.md · Kişisel anahtarın güvenliği). */
    CREATE TABLE dbo.MR_AiUserCredentials (
        Sicil int NOT NULL,
        EncryptionVersion tinyint NOT NULL,
        MasterKeyId char(16) NOT NULL,
        Nonce varbinary(12) NOT NULL,
        Ciphertext varbinary(1024) NOT NULL,
        AuthTag varbinary(16) NOT NULL,
        KeyHint varchar(4) NOT NULL,
        CreatedAt datetime2(7) NOT NULL
            CONSTRAINT DF_MR_AiUserCredentials_CreatedAt DEFAULT SYSUTCDATETIME(),
        UpdatedAt datetime2(7) NOT NULL
            CONSTRAINT DF_MR_AiUserCredentials_UpdatedAt DEFAULT SYSUTCDATETIME(),
        LastValidatedAt datetime2(7) NULL,
        LastValidationStatus varchar(20) NULL,
        RowVersion rowversion NOT NULL,
        CONSTRAINT PK_MR_AiUserCredentials PRIMARY KEY (Sicil),
        CONSTRAINT CK_MR_AiUserCredentials_EncryptionVersion CHECK (EncryptionVersion IN (1)),
        CONSTRAINT CK_MR_AiUserCredentials_Nonce CHECK (DATALENGTH(Nonce) = 12),
        CONSTRAINT CK_MR_AiUserCredentials_AuthTag CHECK (DATALENGTH(AuthTag) = 16),
        CONSTRAINT CK_MR_AiUserCredentials_Ciphertext CHECK (DATALENGTH(Ciphertext) BETWEEN 16 AND 1024),
        CONSTRAINT CK_MR_AiUserCredentials_ValidationStatus
            CHECK (LastValidationStatus IS NULL OR LastValidationStatus IN ('VALID','REJECTED','FORBIDDEN'))
    );

    /* Rota AI konuşma geçmişi; sahibi güvenilir Sicil'dir. Yalnızca kullanıcıya
       görünen ileti metni saklanır (bkz. docs/YAPAY-ZEKA-PLATFORMU.md · Konuşma geçmişi). */
    CREATE TABLE dbo.MR_AiConversations (
        ConversationId uniqueidentifier NOT NULL,
        OwnerSicil int NOT NULL,
        Title nvarchar(120) NOT NULL,
        OriginTurnId uniqueidentifier NOT NULL,
        MessageCount int NOT NULL
            CONSTRAINT DF_MR_AiConversations_MessageCount DEFAULT (0),
        CreatedAt datetime2(3) NOT NULL
            CONSTRAINT DF_MR_AiConversations_CreatedAt DEFAULT SYSUTCDATETIME(),
        UpdatedAt datetime2(3) NOT NULL
            CONSTRAINT DF_MR_AiConversations_UpdatedAt DEFAULT SYSUTCDATETIME(),
        CONSTRAINT PK_MR_AiConversations PRIMARY KEY (ConversationId),
        CONSTRAINT CK_MR_AiConversations_Title CHECK (LEN(Title) > 0),
        CONSTRAINT CK_MR_AiConversations_MessageCount CHECK (MessageCount >= 0)
    );
    CREATE UNIQUE INDEX UX_MR_AiConversations_OwnerOrigin
        ON dbo.MR_AiConversations(OwnerSicil, OriginTurnId);
    CREATE INDEX IX_MR_AiConversations_OwnerRecent
        ON dbo.MR_AiConversations(OwnerSicil, UpdatedAt DESC, ConversationId DESC)
        INCLUDE (Title, CreatedAt, MessageCount);

    CREATE INDEX IX_MR_AiConversations_OwnerCreated
        ON dbo.MR_AiConversations(OwnerSicil, CreatedAt DESC, ConversationId DESC)
        INCLUDE (Title, UpdatedAt, MessageCount);

    CREATE TABLE dbo.MR_AiConversationMessages (
        MessageId uniqueidentifier NOT NULL,
        ConversationId uniqueidentifier NOT NULL,
        Sequence int NOT NULL,
        Role varchar(10) NOT NULL,
        Content nvarchar(max) NOT NULL,
        ClientTurnId uniqueidentifier NULL,
        ReplyToMessageId uniqueidentifier NULL,
        Mode varchar(10) NULL,
        FinishReason varchar(40) NULL,
        ContextTrimmed bit NULL,
        ContextOmittedMessages int NULL,
        CreatedAt datetime2(3) NOT NULL
            CONSTRAINT DF_MR_AiConversationMessages_CreatedAt DEFAULT SYSUTCDATETIME(),
        CONSTRAINT PK_MR_AiConversationMessages PRIMARY KEY NONCLUSTERED (MessageId),
        CONSTRAINT UX_MR_AiConversationMessages_Sequence UNIQUE CLUSTERED (ConversationId, Sequence),
        CONSTRAINT FK_MR_AiConversationMessages_Conversation FOREIGN KEY (ConversationId)
            REFERENCES dbo.MR_AiConversations(ConversationId) ON DELETE CASCADE,
        CONSTRAINT CK_MR_AiConversationMessages_Role CHECK (Role IN ('user','assistant')),
        CONSTRAINT CK_MR_AiConversationMessages_Mode CHECK (Mode IS NULL OR Mode IN ('standard','deep')),
        CONSTRAINT CK_MR_AiConversationMessages_Content CHECK (DATALENGTH(Content) BETWEEN 2 AND 128000),
        CONSTRAINT CK_MR_AiConversationMessages_Sequence CHECK (Sequence > 0),
        CONSTRAINT CK_MR_AiConversationMessages_Shape CHECK (
            (Role = 'user' AND ClientTurnId IS NOT NULL AND ReplyToMessageId IS NULL AND Mode IS NULL AND FinishReason IS NULL)
            OR (Role = 'assistant' AND ClientTurnId IS NULL AND ReplyToMessageId IS NOT NULL))
    );
    CREATE UNIQUE INDEX UX_MR_AiConversationMessages_Turn
        ON dbo.MR_AiConversationMessages(ConversationId, ClientTurnId)
        WHERE ClientTurnId IS NOT NULL;
    CREATE UNIQUE INDEX UX_MR_AiConversationMessages_Reply
        ON dbo.MR_AiConversationMessages(ReplyToMessageId)
        WHERE ReplyToMessageId IS NOT NULL;

    /* Rota AI yanıt kanıtları: atıf yapılan GÜVENLİ araç sonucu görünümü; ileti
       silinince birlikte silinir (bkz. docs/YAPAY-ZEKA-ALAN-ARACLARI.md §13). */
    CREATE TABLE dbo.MR_AiMessageEvidence (
        MessageId uniqueidentifier NOT NULL,
        Ordinal tinyint NOT NULL,
        ToolName varchar(64) NOT NULL,
        EvidenceType varchar(40) NOT NULL,
        Label nvarchar(200) NOT NULL,
        EntityType varchar(20) NULL,
        EntityId nvarchar(64) NULL,
        GeneratedAt datetime2(3) NOT NULL,
        IsComplete bit NOT NULL,
        IsTruncated bit NOT NULL,
        SummaryJson nvarchar(4000) NOT NULL,
        EvidenceJson nvarchar(max) NOT NULL,
        CreatedAt datetime2(3) NOT NULL
            CONSTRAINT DF_MR_AiMessageEvidence_CreatedAt DEFAULT SYSUTCDATETIME(),
        CONSTRAINT PK_MR_AiMessageEvidence PRIMARY KEY (MessageId, Ordinal),
        CONSTRAINT FK_MR_AiMessageEvidence_Message FOREIGN KEY (MessageId)
            REFERENCES dbo.MR_AiConversationMessages(MessageId) ON DELETE CASCADE,
        CONSTRAINT CK_MR_AiMessageEvidence_Ordinal CHECK (Ordinal BETWEEN 1 AND 16),
        CONSTRAINT CK_MR_AiMessageEvidence_ToolName CHECK (ToolName LIKE 'rota[_]%'),
        CONSTRAINT CK_MR_AiMessageEvidence_SummaryJson CHECK (ISJSON(SummaryJson) = 1),
        CONSTRAINT CK_MR_AiMessageEvidence_EvidenceJson CHECK (ISJSON(EvidenceJson) = 1 AND DATALENGTH(EvidenceJson) <= 65536)
    );

    CREATE TABLE dbo.MR_TaskDependencies (
        TaskDependencyId uniqueidentifier NOT NULL CONSTRAINT DF_MR_TaskDependencies_Id DEFAULT NEWSEQUENTIALID(),
        ProjectId uniqueidentifier NOT NULL,
        TaskId uniqueidentifier NOT NULL,
        PredecessorTaskId uniqueidentifier NOT NULL,
        DependencyType char(2) NOT NULL,
        LagDays decimal(10,2) NOT NULL CONSTRAINT DF_MR_TaskDependencies_LagDays DEFAULT (0),
        LagValue decimal(10,2) NULL,
        LagUnit varchar(10) NULL,
        CreatedAt datetime2(7) NOT NULL CONSTRAINT DF_MR_TaskDependencies_CreatedAt DEFAULT SYSUTCDATETIME(),
        CreatedBySicil int NULL,
        UpdatedAt datetime2(7) NOT NULL CONSTRAINT DF_MR_TaskDependencies_UpdatedAt DEFAULT SYSUTCDATETIME(),
        UpdatedBySicil int NULL,
        CONSTRAINT PK_MR_TaskDependencies PRIMARY KEY (TaskDependencyId),
        CONSTRAINT FK_MR_TaskDependencies_Task FOREIGN KEY (TaskId, ProjectId) REFERENCES dbo.MR_Tasks(TaskId, ProjectId),
        CONSTRAINT FK_MR_TaskDependencies_Predecessor FOREIGN KEY (PredecessorTaskId, ProjectId) REFERENCES dbo.MR_Tasks(TaskId, ProjectId),
        CONSTRAINT UX_MR_TaskDependencies_Relationship UNIQUE (ProjectId, TaskId, PredecessorTaskId),
        CONSTRAINT CK_MR_TaskDependencies_Type CHECK (DependencyType IN ('FS','SS','FF','SF')),
        CONSTRAINT CK_MR_TaskDependencies_Unit CHECK (LagUnit IS NULL OR LagUnit IN ('day','week','month')),
        CONSTRAINT CK_MR_TaskDependencies_NotSelf CHECK (TaskId <> PredecessorTaskId)
    );
    CREATE INDEX IX_MR_TaskDependencies_Predecessor ON dbo.MR_TaskDependencies(ProjectId, PredecessorTaskId, TaskId);

    CREATE TABLE dbo.MR_Baselines (
        BaselineId uniqueidentifier NOT NULL CONSTRAINT DF_MR_Baselines_Id DEFAULT NEWSEQUENTIALID(),
        ProjectId uniqueidentifier NOT NULL,
        Name nvarchar(255) NOT NULL,
        CreatedAt datetime2(7) NOT NULL CONSTRAINT DF_MR_Baselines_CreatedAt DEFAULT SYSUTCDATETIME(),
        CreatedBySicil int NULL,
        IsPrimary bit NOT NULL CONSTRAINT DF_MR_Baselines_IsPrimary DEFAULT (0),
        CONSTRAINT PK_MR_Baselines PRIMARY KEY (BaselineId),
        CONSTRAINT FK_MR_Baselines_Projects FOREIGN KEY (ProjectId) REFERENCES dbo.MR_Projects(ProjectId)
    );
    CREATE UNIQUE INDEX UX_MR_Baselines_Primary ON dbo.MR_Baselines(ProjectId) WHERE IsPrimary = 1;
    CREATE INDEX IX_MR_Baselines_Project ON dbo.MR_Baselines(ProjectId, CreatedAt);

    CREATE TABLE dbo.MR_TaskBaselineSnapshots (
        BaselineId uniqueidentifier NOT NULL,
        TaskId uniqueidentifier NOT NULL,
        PlannedStart date NULL,
        PlannedFinish date NULL,
        PlannedDurationDays decimal(10,2) NULL,
        CalendarId uniqueidentifier NULL,
        CONSTRAINT PK_MR_TaskBaselineSnapshots PRIMARY KEY (BaselineId, TaskId),
        CONSTRAINT FK_MR_TaskBaselineSnapshots_Baselines FOREIGN KEY (BaselineId) REFERENCES dbo.MR_Baselines(BaselineId),
        /* TaskId BILEREK yabanci anahtar TASIMAZ (bkz. docs/VERITABANI-SEMASI.md
           "Baz plan geçmişi"). Referans anlik goruntusu, karsilastirdigi
           gorevden DAHA UZUN yasar: gorev silindiginde tarihsel kayit da
           silinseydi, o referansa gore olculen sapma gecmisi geriye donuk
           degisirdi. Bu yuzden TaskId yalnizca dizinlenir. */
        CONSTRAINT FK_MR_TaskBaselineSnapshots_Calendars FOREIGN KEY (CalendarId) REFERENCES dbo.MR_Calendars(CalendarId)
    );
    CREATE INDEX IX_MR_TaskBaselineSnapshots_TaskId ON dbo.MR_TaskBaselineSnapshots(TaskId);

    CREATE TABLE dbo.MR_AuditLog (
        AuditId bigint IDENTITY(1,1) NOT NULL CONSTRAINT PK_MR_AuditLog PRIMARY KEY,
        OccurredAt datetime2(7) NOT NULL CONSTRAINT DF_MR_AuditLog_OccurredAt DEFAULT SYSUTCDATETIME(),
        ActorSicil int NULL,
        ActorUsername nvarchar(255) NULL,
        ActorDisplayName nvarchar(255) NULL,
        ActionCode varchar(50) NOT NULL,
        EntityType varchar(50) NOT NULL,
        EntityId nvarchar(100) NOT NULL,
        ProjectId uniqueidentifier NULL,
        CorrelationId uniqueidentifier NOT NULL,
        RequestId nvarchar(100) NULL,
        BeforeJson nvarchar(max) NULL,
        AfterJson nvarchar(max) NULL,
        CONSTRAINT CK_MR_AuditLog_Action CHECK (ActionCode IN ('CREATE','UPDATE','DELETE','DEACTIVATE')),
        CONSTRAINT CK_MR_AuditLog_BeforeJson CHECK (BeforeJson IS NULL OR ISJSON(BeforeJson) = 1),
        CONSTRAINT CK_MR_AuditLog_AfterJson CHECK (AfterJson IS NULL OR ISJSON(AfterJson) = 1)
    );
    CREATE INDEX IX_MR_AuditLog_Project_Occurred ON dbo.MR_AuditLog(ProjectId, OccurredAt DESC);
    CREATE INDEX IX_MR_AuditLog_Actor_Occurred ON dbo.MR_AuditLog(ActorSicil, OccurredAt DESC);
    CREATE INDEX IX_MR_AuditLog_Entity_Occurred ON dbo.MR_AuditLog(EntityType, EntityId, OccurredAt DESC);
    CREATE INDEX IX_MR_AuditLog_Correlation ON dbo.MR_AuditLog(CorrelationId);
    CREATE INDEX IX_MR_AuditLog_Type_Occurred ON dbo.MR_AuditLog(EntityType, OccurredAt DESC, AuditId DESC)
        INCLUDE (ActorSicil, ProjectId, EntityId, CorrelationId, ActionCode);

    -- Kurumsal iş dağılım ağacı eşitlemesinin parmak izi defteri.
    -- CN43N kaynağı proje başına binlerce satır döndürür ve gün içinde nadiren
    -- değişir. Proje başına saklanan içerik özeti (SHA-256) aynı kaldığı sürece
    -- MR_WBS birleştirmesi tümüyle atlanır; anlık görüntü isteği kurumsal
    -- kaynağı yeniden yazmak zorunda kalmaz.
    CREATE TABLE dbo.MR_CorporateWbsSyncState (
        ProjectCode nvarchar(255) NOT NULL,
        ContentHash char(64) NOT NULL,
        NodeCount int NOT NULL,
        SyncedAt datetime2(7) NOT NULL CONSTRAINT DF_MR_CorporateWbsSyncState_SyncedAt DEFAULT SYSUTCDATETIME(),
        SyncedBySicil int NULL,
        CONSTRAINT PK_MR_CorporateWbsSyncState PRIMARY KEY (ProjectCode),
        CONSTRAINT CK_MR_CorporateWbsSyncState_NodeCount CHECK (NodeCount >= 0)
    );

    -- Tamamlanan son CN43N turu içerik değişikliğinden bağımsız tutulur.
    CREATE TABLE dbo.MR_CorporateWbsSyncRunState (
        StateId tinyint NOT NULL,
        LastSuccessfulSyncAt datetime2(3) NOT NULL,
        ProjectCount int NOT NULL,
        NodeCount bigint NOT NULL,
        MergedProjectCount int NOT NULL,
        SkippedProjectCount int NOT NULL,
        UpdatedBySicil int NULL,
        CONSTRAINT PK_MR_CorporateWbsSyncRunState PRIMARY KEY (StateId),
        CONSTRAINT CK_MR_CorporateWbsSyncRunState_StateId CHECK (StateId = 1),
        CONSTRAINT CK_MR_CorporateWbsSyncRunState_Counts CHECK (
            ProjectCount >= 0
            AND NodeCount >= 0
            AND MergedProjectCount >= 0
            AND SkippedProjectCount >= 0
            AND MergedProjectCount + SkippedProjectCount <= ProjectCount
        )
    );

    -- Görev hatırlatma e-postaları.
    --
    -- Tek satırlık yapılandırma yönetici ekranından yazılır; otomatik gönderim
    -- KAPALI gelir, böylece kurulumdan hemen sonra kimseye habersiz posta
    -- gitmez. Şablon varsayılanı 0005 yükseltme betiğiyle aynı metindir.
    CREATE TABLE dbo.MR_ReminderSettings (
        SettingsId tinyint NOT NULL CONSTRAINT PK_MR_ReminderSettings PRIMARY KEY,
        AutomaticEnabled bit NOT NULL CONSTRAINT DF_MR_ReminderSettings_Enabled DEFAULT (0),
        WindowValue int NOT NULL CONSTRAINT DF_MR_ReminderSettings_WindowValue DEFAULT (7),
        WindowUnit varchar(10) NOT NULL CONSTRAINT DF_MR_ReminderSettings_WindowUnit DEFAULT ('day'),
        FrequencyValue int NOT NULL CONSTRAINT DF_MR_ReminderSettings_FreqValue DEFAULT (2),
        FrequencyUnit varchar(10) NOT NULL CONSTRAINT DF_MR_ReminderSettings_FreqUnit DEFAULT ('day'),
        SubjectTemplate nvarchar(400) NOT NULL,
        BodyTemplate nvarchar(max) NOT NULL,
        UpdatedAt datetime2(3) NOT NULL CONSTRAINT DF_MR_ReminderSettings_UpdatedAt DEFAULT SYSUTCDATETIME(),
        UpdatedBySicil int NULL,
        RowVersion rowversion NOT NULL,
        OverdueEnabled bit NOT NULL CONSTRAINT DF_MR_ReminderSettings_OverdueEnabled DEFAULT (0),
        OverdueFrequencyDays int NOT NULL CONSTRAINT DF_MR_ReminderSettings_OverdueFrequency DEFAULT (1),
        ConsolidatedSubjectTemplate nvarchar(400) NULL,
        ConsolidatedBodyTemplate nvarchar(max) NULL,
        CONSTRAINT CK_MR_ReminderSettings_OverdueFrequency CHECK (OverdueFrequencyDays BETWEEN 1 AND 365),
        CONSTRAINT CK_MR_ReminderSettings_Single CHECK (SettingsId = 1),
        CONSTRAINT CK_MR_ReminderSettings_WindowUnit CHECK (WindowUnit IN ('day', 'hour')),
        CONSTRAINT CK_MR_ReminderSettings_FreqUnit CHECK (FrequencyUnit IN ('day', 'hour')),
        CONSTRAINT CK_MR_ReminderSettings_WindowValue CHECK (WindowValue > 0),
        CONSTRAINT CK_MR_ReminderSettings_FreqValue CHECK (FrequencyValue > 0)
    );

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

    -- KALICI gönderim geçmişi. Otomatik gönderimde (TaskId, SlotKey) benzersizdir:
    -- zamanlayıcı saatte bir çalışsa, iki uygulama örneği aynı anda başlasa ya da
    -- sunucu yeniden başlasa bile aynı hatırlatma aralığı ikinci kez gönderilemez.
    CREATE TABLE dbo.MR_TaskReminderLog (
        TaskReminderLogId bigint IDENTITY(1, 1) NOT NULL CONSTRAINT PK_MR_TaskReminderLog PRIMARY KEY,
        TaskId uniqueidentifier NOT NULL,
        ProjectId uniqueidentifier NULL,
        ReminderKind varchar(20) NOT NULL,
        SlotKey nvarchar(200) NOT NULL,
        Status varchar(20) NOT NULL,
        RecipientCount int NOT NULL CONSTRAINT DF_MR_TaskReminderLog_Count DEFAULT (0),
        RecipientDigest nvarchar(400) NULL,
        FailureCode varchar(60) NULL,
        RequestedBySicil int NULL,
        CreatedAt datetime2(3) NOT NULL CONSTRAINT DF_MR_TaskReminderLog_CreatedAt DEFAULT SYSUTCDATETIME(),
        CompletedAt datetime2(3) NULL,
        ReminderMessageId bigint NULL CONSTRAINT FK_MR_TaskReminderLog_Message REFERENCES dbo.MR_ReminderMessages(ReminderMessageId),
        CONSTRAINT CK_MR_TaskReminderLog_Kind CHECK (ReminderKind IN ('MANUAL', 'AUTOMATIC')),
        CONSTRAINT CK_MR_TaskReminderLog_Status CHECK (Status IN ('PENDING', 'SENT', 'FAILED'))
    );

    CREATE UNIQUE INDEX UX_MR_TaskReminderLog_AutomaticSlot
        ON dbo.MR_TaskReminderLog(TaskId, SlotKey)
        WHERE ReminderKind = 'AUTOMATIC';
    CREATE INDEX IX_MR_TaskReminderLog_Task_Created
        ON dbo.MR_TaskReminderLog(TaskId, CreatedAt DESC);
    CREATE INDEX IX_MR_TaskReminderLog_Message ON dbo.MR_TaskReminderLog(ReminderMessageId)
        WHERE ReminderMessageId IS NOT NULL;

    -- Gorev + Sicil iliskisinin KALICI Outlook takvim aboneligi ve dayanikli
    -- gonderim kuyrugu. Benzersiz kisit (TaskId, UserSicil) uzerindedir: cift
    -- tiklama, ikinci sekme ya da ikinci uygulama ornegi ayni gorev icin ikinci
    -- bir randevu acamaz. Yabanci anahtar YOKTUR (MR_TaskReminderLog ile ayni
    -- gerekce): gorev silindiginde iptal daveti icin degismez UID ve son teslim
    -- edilen kunye bu satirdan okunur.
    CREATE TABLE dbo.MR_TaskOutlookSubscriptions (
        SubscriptionId bigint IDENTITY(1, 1) NOT NULL
            CONSTRAINT PK_MR_TaskOutlookSubscriptions PRIMARY KEY,
        TaskId uniqueidentifier NOT NULL,
        ProjectId uniqueidentifier NULL,
        UserSicil int NOT NULL,
        CalendarUid nvarchar(200) NOT NULL,
        [Sequence] int NOT NULL CONSTRAINT DF_MR_TaskOutlookSubs_Sequence DEFAULT (0),
        IsActive bit NOT NULL CONSTRAINT DF_MR_TaskOutlookSubs_IsActive DEFAULT (1),
        QueueSeq bigint NOT NULL CONSTRAINT DF_MR_TaskOutlookSubs_QueueSeq DEFAULT (1),
        PendingMethod varchar(10) NULL,
        PendingSequence int NULL,
        PendingPayloadHash char(64) NULL,
        DeliveredSequence int NULL,
        DeliveredPayloadHash char(64) NULL,
        DeliveredSummary nvarchar(400) NULL,
        DeliveredDate date NULL,
        AttemptCount int NOT NULL CONSTRAINT DF_MR_TaskOutlookSubs_Attempts DEFAULT (0),
        NextAttemptAt datetime2(3) NULL,
        InFlightSince datetime2(3) NULL,
            LeaseToken uniqueidentifier NULL,
            LeaseExpiresAt datetime2(3) NULL,
            CalendarAttendee nvarchar(320) NULL,
            CalendarOrganizer nvarchar(320) NULL,
            CancelRequested bit NOT NULL CONSTRAINT DF_MR_TaskOutlookSubs_CancelRequested DEFAULT 0,
            ForceResend bit NOT NULL CONSTRAINT DF_MR_TaskOutlookSubs_ForceResend DEFAULT 0,
            DeliveryMayHaveEscaped bit NOT NULL CONSTRAINT DF_MR_TaskOutlookSubs_MayHaveEscaped DEFAULT 0,
            LastValidatedAt datetime2(3) NULL,
            CompletionSuspended bit NOT NULL CONSTRAINT DF_MR_Outlook_CompletionSuspended DEFAULT (0),
            CompletionDate date NULL,
            LastCancellationReason varchar(60) NULL,
            DeliveredMethod varchar(10) NULL,
            PendingDate date NULL,
        LastDeliveredAt datetime2(3) NULL,
        LastFailureCode varchar(60) NULL,
        CreatedBySicil int NULL,
        CreatedAt datetime2(3) NOT NULL CONSTRAINT DF_MR_TaskOutlookSubs_CreatedAt DEFAULT SYSUTCDATETIME(),
        UpdatedAt datetime2(3) NOT NULL CONSTRAINT DF_MR_TaskOutlookSubs_UpdatedAt DEFAULT SYSUTCDATETIME(),
        RowVersion rowversion NOT NULL,
        CONSTRAINT CK_MR_TaskOutlookSubs_PendingMethod
            CHECK (PendingMethod IS NULL OR PendingMethod IN ('REQUEST', 'CANCEL')),
        CONSTRAINT CK_MR_TaskOutlookSubs_Sequence CHECK ([Sequence] >= 0),
        CONSTRAINT CK_MR_TaskOutlookSubs_Attempts CHECK (AttemptCount >= 0)
    );

    CREATE UNIQUE INDEX UX_MR_TaskOutlookSubs_Task_User
        ON dbo.MR_TaskOutlookSubscriptions(TaskId, UserSicil);
    CREATE INDEX IX_MR_TaskOutlookSubs_Pending
        ON dbo.MR_TaskOutlookSubscriptions(NextAttemptAt, SubscriptionId)
        INCLUDE (TaskId, UserSicil, PendingMethod, AttemptCount)
        WHERE PendingMethod IS NOT NULL;
    CREATE INDEX IX_MR_TaskOutlookSubs_Revalidation
        ON dbo.MR_TaskOutlookSubscriptions(LastValidatedAt, SubscriptionId)
        INCLUDE (LeaseExpiresAt) WHERE IsActive = 1 AND PendingMethod IS NULL;
    CREATE INDEX IX_MR_TaskOutlookSubs_User_Active
        ON dbo.MR_TaskOutlookSubscriptions(UserSicil, IsActive)
        INCLUDE (TaskId, PendingMethod, DeliveredSequence, LastFailureCode);

    /* ── Sistem Yönetimi · üretim gözlemlenebilirliği ──────────────────────
       İşlem gözlemleri her istek için satır üretmez: uygulama bunları bellekte
       beş dakikalık kovalarda toplar ve yalnızca KAPANMIŞ kovanın özetini
       yazar. Saklama sınırlıdır (varsayılan 30 gün) ve eski satırlar telemetri
       turunda parça parça silinir. */
    /* InstanceId anahtarın PARÇASIDIR: birden çok uygulama süreci aynı kovayı
       yazdığında satırlar birbirinin yüzdeliklerini ezmez ve süreç ölçümleri
       tek bir seriye karışmaz. LastFlushId ise aynı boşaltmanın iki kez
       uygulanmasını engeller: yazma başarılı olup istemci belirsiz bir hata
       aldığında yeniden gönderilen satır sayıları İKİNCİ kez toplamaz. */
    CREATE TABLE dbo.MR_TelemetryOperationSamples (
        BucketStart datetime2(0) NOT NULL,
        Operation nvarchar(100) NOT NULL,
        InstanceId varchar(64) NOT NULL CONSTRAINT DF_MR_TelemetryOperation_Instance DEFAULT ('default'),
        SampleCount int NOT NULL,
        ErrorCount int NOT NULL CONSTRAINT DF_MR_TelemetryOperation_ErrorCount DEFAULT (0),
        DurationSumMs bigint NOT NULL CONSTRAINT DF_MR_TelemetryOperation_DurationSum DEFAULT (0),
        DurationMaxMs int NOT NULL CONSTRAINT DF_MR_TelemetryOperation_DurationMax DEFAULT (0),
        P50Ms int NULL,
        P95Ms int NULL,
        P99Ms int NULL,
        TopFailureCode varchar(60) NULL,
        LastFlushId varchar(64) NULL,
        CONSTRAINT PK_MR_TelemetryOperationSamples PRIMARY KEY (BucketStart, Operation, InstanceId),
        CONSTRAINT CK_MR_TelemetryOperation_Counts CHECK (SampleCount >= 0 AND ErrorCount >= 0 AND ErrorCount <= SampleCount)
    );

    CREATE INDEX IX_MR_TelemetryOperationSamples_Bucket
        ON dbo.MR_TelemetryOperationSamples(BucketStart)
        INCLUDE (Operation, SampleCount, ErrorCount, DurationSumMs, DurationMaxMs, P50Ms, P95Ms, P99Ms);

    CREATE TABLE dbo.MR_TelemetryGaugeSamples (
        BucketStart datetime2(0) NOT NULL,
        MetricKey varchar(60) NOT NULL,
        InstanceId varchar(64) NOT NULL CONSTRAINT DF_MR_TelemetryGauge_Instance DEFAULT ('default'),
        SampleCount int NOT NULL,
        ValueAvg float NOT NULL,
        ValueMin float NOT NULL,
        ValueMax float NOT NULL,
        LastFlushId varchar(64) NULL,
        CONSTRAINT PK_MR_TelemetryGaugeSamples PRIMARY KEY (BucketStart, MetricKey, InstanceId),
        CONSTRAINT CK_MR_TelemetryGauge_SampleCount CHECK (SampleCount > 0)
    );

    CREATE INDEX IX_MR_TelemetryGaugeSamples_Metric
        ON dbo.MR_TelemetryGaugeSamples(MetricKey, BucketStart)
        INCLUDE (SampleCount, ValueAvg, ValueMin, ValueMax);

    /* Kalıcı işletim olayları. Yinelenen özdeş olaylar yazılmadan önce tek
       satırda toplanır: sekiz yüz aynı SMTP hatası sekiz yüz satır üretmez. */
    CREATE TABLE dbo.MR_OperationalEvents (
        OperationalEventId bigint IDENTITY(1, 1) NOT NULL
            CONSTRAINT PK_MR_OperationalEvents PRIMARY KEY,
        OccurredAt datetime2(3) NOT NULL CONSTRAINT DF_MR_OperationalEvents_OccurredAt DEFAULT SYSUTCDATETIME(),
        Severity varchar(10) NOT NULL,
        Component varchar(40) NOT NULL,
        EventCode varchar(60) NOT NULL,
        Summary nvarchar(300) NOT NULL,
        Detail nvarchar(1000) NULL,
        CorrelationId varchar(64) NULL,
        OccurrenceCount int NOT NULL CONSTRAINT DF_MR_OperationalEvents_Occurrences DEFAULT (1),
        ContextJson nvarchar(2000) NULL,
        /* Aynı sorunun kararlı parmak izi: bellekteki birleştirme yalnızca tek
           boşaltma turunu kapsar; tur sınırında bölünen yineleme burada da tek
           satırda toplanır. */
        AggregationKey varchar(200) NULL,
        CONSTRAINT CK_MR_OperationalEvents_Severity CHECK (Severity IN ('INFO', 'WARNING', 'ERROR', 'CRITICAL')),
        CONSTRAINT CK_MR_OperationalEvents_Occurrences CHECK (OccurrenceCount > 0)
    );

    CREATE INDEX IX_MR_OperationalEvents_OccurredAt
        ON dbo.MR_OperationalEvents(OccurredAt DESC)
        INCLUDE (Severity, Component, EventCode, Summary, OccurrenceCount);
    CREATE INDEX IX_MR_OperationalEvents_Component
        ON dbo.MR_OperationalEvents(Component, OccurredAt DESC)
        INCLUDE (Severity, EventCode);
    /* Toplama araması yalnızca bu dizin üzerinden çalışır. */
    CREATE INDEX IX_MR_OperationalEvents_Aggregate
        ON dbo.MR_OperationalEvents(AggregationKey, OccurredAt DESC)
        INCLUDE (OccurrenceCount);

    /* Otomatik uyarılar. Etkin uyarı anahtarı BENZERSİZDİR: aynı koşul ikinci
       bir satır açamaz, yalnızca sayacı ilerletir. Çözülen uyarı geçmişte kalır
       ve koşul yeniden görülürse yeni bir kayıt açılır. */
    CREATE TABLE dbo.MR_OperationalAlerts (
        OperationalAlertId bigint IDENTITY(1, 1) NOT NULL
            CONSTRAINT PK_MR_OperationalAlerts PRIMARY KEY,
        AlertKey varchar(200) NOT NULL,
        Severity varchar(10) NOT NULL,
        Component varchar(40) NOT NULL,
        EventCode varchar(60) NOT NULL,
        Summary nvarchar(300) NOT NULL,
        Detail nvarchar(1000) NULL,
        State varchar(20) NOT NULL CONSTRAINT DF_MR_OperationalAlerts_State DEFAULT ('OPEN'),
        OccurrenceCount int NOT NULL CONSTRAINT DF_MR_OperationalAlerts_Occurrences DEFAULT (1),
        FirstSeenAt datetime2(3) NOT NULL CONSTRAINT DF_MR_OperationalAlerts_FirstSeen DEFAULT SYSUTCDATETIME(),
        LastSeenAt datetime2(3) NOT NULL CONSTRAINT DF_MR_OperationalAlerts_LastSeen DEFAULT SYSUTCDATETIME(),
        AcknowledgedAt datetime2(3) NULL,
        AcknowledgedBySicil int NULL,
        ResolvedAt datetime2(3) NULL,
        CorrelationId varchar(64) NULL,
        ContextJson nvarchar(2000) NULL,
        CONSTRAINT CK_MR_OperationalAlerts_Severity CHECK (Severity IN ('INFO', 'WARNING', 'ERROR', 'CRITICAL')),
        CONSTRAINT CK_MR_OperationalAlerts_State CHECK (State IN ('OPEN', 'ACKNOWLEDGED', 'RESOLVED')),
        CONSTRAINT CK_MR_OperationalAlerts_Occurrences CHECK (OccurrenceCount > 0)
    );

    CREATE UNIQUE INDEX UX_MR_OperationalAlerts_ActiveKey
        ON dbo.MR_OperationalAlerts(AlertKey)
        WHERE State <> 'RESOLVED';
    CREATE INDEX IX_MR_OperationalAlerts_LastSeen
        ON dbo.MR_OperationalAlerts(LastSeenAt DESC)
        INCLUDE (Severity, Component, EventCode, State);

    /* Gruplama NORMALLESTIRILMIS ifadeler uzerinden yapilir. Ham sutunlarla
       gruplanirken '' abc '' ve ''ABC'' iki ayri grup uretiyor, gorunum ayni
       ProjectCode degerini tasiyan iki satir donduruyordu; ayni kod icin farkli
       ProjeAdi/Tur_Aciklama degerleri de ayni etkiyi yapiyordu. Kod uzerinde
       benzersiz olan UX_MR_Projects_ProjectCode yuzunden esitleme ya yinelenen
       anahtar hatasi veriyor ya da satir sirasina gore belirsiz bir proje adi
       yaziyordu. Her kod icin TEK ve belirlenimci bir ad secilir. */
    EXEC(N'CREATE VIEW dbo.MR_V_CorporateProjects AS
        SELECT
            MIN(NULLIF(LTRIM(RTRIM(Tur)), N'''')) AS ProjectTypeCode,
            MIN(NULLIF(LTRIM(RTRIM(Tur_Aciklama)), N'''')) AS ProjectTypeName,
            UPPER(NULLIF(LTRIM(RTRIM(ProjeKodu)), N'''')) AS ProjectCode,
            MIN(COALESCE(NULLIF(LTRIM(RTRIM(ProjeAdi)), N''''), NULLIF(LTRIM(RTRIM(ProjeKodu)), N''''))) AS ProjectName
        FROM dbo.A01_ProjeUrunFaaliyetRaporu
        WHERE NULLIF(LTRIM(RTRIM(ProjeKodu)), N'''') IS NOT NULL
        GROUP BY UPPER(NULLIF(LTRIM(RTRIM(ProjeKodu)), N''''));');

    EXEC(N'CREATE VIEW dbo.MR_V_ExecutiveScope AS
        SELECT DISTINCT direktorluk_yonetici_sicil AS ManagerSicil, sicil AS EmployeeSicil, CAST(''DIRECTORATE'' AS varchar(20)) AS ScopeType
        FROM dbo.HR02_rehisRehberwithMasrafYeri
        WHERE direktorluk_yonetici_sicil IS NOT NULL AND sicil IS NOT NULL
        UNION
        SELECT DISTINCT mudurluk_yonetici_sicil, sicil, CAST(''DEPARTMENT'' AS varchar(20))
        FROM dbo.HR02_rehisRehberwithMasrafYeri
        WHERE mudurluk_yonetici_sicil IS NOT NULL AND sicil IS NOT NULL
        UNION
        SELECT DISTINCT birim_yonetici_sicil, sicil, CAST(''UNIT'' AS varchar(20))
        FROM dbo.HR02_rehisRehberwithMasrafYeri
        WHERE birim_yonetici_sicil IS NOT NULL AND sicil IS NOT NULL;');

    EXEC(N'CREATE VIEW dbo.MR_V_CorporateProjectAccess AS
        SELECT UPPER(NULLIF(LTRIM(RTRIM(projeKodu)), N'''')) AS ProjectCode, projeYoneticisiSicil AS Sicil, CAST(''PROJECT_MANAGER'' AS varchar(50)) AS RoleCode, programMdl AS ProgramMd FROM dbo.HR09_projeSorumlu WHERE projeYoneticisiSicil IS NOT NULL
        UNION ALL SELECT UPPER(NULLIF(LTRIM(RTRIM(projeKodu)), N'''')), teknikYoneticiSicil, ''TECHNICAL_MANAGER'', programMdl FROM dbo.HR09_projeSorumlu WHERE teknikYoneticiSicil IS NOT NULL
        UNION ALL SELECT UPPER(NULLIF(LTRIM(RTRIM(projeKodu)), N'''')), kaliteYoneticiSicil, ''QUALITY_MANAGER'', programMdl FROM dbo.HR09_projeSorumlu WHERE kaliteYoneticiSicil IS NOT NULL
        UNION ALL SELECT UPPER(NULLIF(LTRIM(RTRIM(projeKodu)), N'''')), tedarikSorumlusuSicil, ''PROCUREMENT_RESPONSIBLE'', programMdl FROM dbo.HR09_projeSorumlu WHERE tedarikSorumlusuSicil IS NOT NULL
        UNION ALL SELECT UPPER(NULLIF(LTRIM(RTRIM(projeKodu)), N'''')), TRY_CONVERT(int, LTRIM(RTRIM(value))), ''PPTS'', programMdl FROM dbo.HR09_projeSorumlu CROSS APPLY STRING_SPLIT(pptsSicil, '','') WHERE TRY_CONVERT(int, LTRIM(RTRIM(value))) IS NOT NULL
        UNION ALL SELECT UPPER(NULLIF(LTRIM(RTRIM(projeKodu)), N'''')), uretimPlanlamaSorumlusuSicil, ''PRODUCTION_PLANNING_RESPONSIBLE'', programMdl FROM dbo.HR09_projeSorumlu WHERE uretimPlanlamaSorumlusuSicil IS NOT NULL
        UNION ALL SELECT UPPER(NULLIF(LTRIM(RTRIM(projeKodu)), N'''')), teslimatYoneticiSicil, ''DELIVERY_MANAGER'', programMdl FROM dbo.HR09_projeSorumlu WHERE teslimatYoneticiSicil IS NOT NULL
        UNION ALL SELECT UPPER(NULLIF(LTRIM(RTRIM(projeKodu)), N'''')), riskYoneticiSicil, ''RISK_MANAGER'', programMdl FROM dbo.HR09_projeSorumlu WHERE riskYoneticiSicil IS NOT NULL
        UNION ALL SELECT UPPER(NULLIF(LTRIM(RTRIM(projeKodu)), N'''')), konfigYoneticiSicil, ''CONFIGURATION_MANAGER'', programMdl FROM dbo.HR09_projeSorumlu WHERE konfigYoneticiSicil IS NOT NULL
        UNION ALL SELECT UPPER(NULLIF(LTRIM(RTRIM(projeKodu)), N'''')), eldYoneticisiSicil, ''LOGISTICS_MANAGER'', programMdl FROM dbo.HR09_projeSorumlu WHERE eldYoneticisiSicil IS NOT NULL;');

    EXEC(N'CREATE VIEW dbo.MR_V_PeopleDirectory AS
        WITH Ranked AS (
            SELECT sicil, ad_soyad, kullanici_adi, unvan, sektor, direktorluk, mudurluk, birim,
                   ROW_NUMBER() OVER (
                       PARTITION BY sicil
                       ORDER BY CASE WHEN NULLIF(LTRIM(RTRIM(birim)), N'''') IS NULL THEN 1 ELSE 0 END,
                                COALESCE(LTRIM(RTRIM(kullanici_adi)), N''''),
                                COALESCE(LTRIM(RTRIM(ad_soyad)), N''''),
                                COALESCE(LTRIM(RTRIM(unvan)), N''''),
                                COALESCE(LTRIM(RTRIM(sektor)), N''''),
                                COALESCE(LTRIM(RTRIM(direktorluk)), N''''),
                                COALESCE(LTRIM(RTRIM(mudurluk)), N''''),
                                COALESCE(LTRIM(RTRIM(birim)), N'''')
                   ) AS rn
            FROM dbo.HR02_rehisRehberwithMasrafYeri
            WHERE sicil IS NOT NULL
        )
        SELECT sicil AS Sicil, ad_soyad AS DisplayName, kullanici_adi AS Username, unvan AS JobTitle,
               COALESCE(NULLIF(LTRIM(RTRIM(birim)), N''''), NULLIF(LTRIM(RTRIM(mudurluk)), N''''), NULLIF(LTRIM(RTRIM(direktorluk)), N''''), NULLIF(LTRIM(RTRIM(sektor)), N'''')) AS Team,
               sektor AS Sector, direktorluk AS Directorate, mudurluk AS Department, birim AS Unit
        FROM Ranked WHERE rn = 1;');

    DECLARE @DefaultCalendarId uniqueidentifier = NEWID();
    INSERT dbo.MR_Calendars(CalendarId, Name, TimeZone, IsDefault, IsActive)
    VALUES (@DefaultCalendarId, N'Kurumsal Çalışma Takvimi', N'Europe/Istanbul', 1, 1);
    INSERT dbo.MR_CalendarWorkingDays(CalendarId, Weekday)
    VALUES (@DefaultCalendarId, 1), (@DefaultCalendarId, 2), (@DefaultCalendarId, 3), (@DefaultCalendarId, 4), (@DefaultCalendarId, 5);

    /* Sistem yöneticileri.

       Gerçek Sicil değerleri kişisel veridir ve depoya İŞLENMEZ. Kurulumu yapan
       yönetici aşağıdaki listeyi çalıştırmadan önce doldurur; liste boş
       bırakılırsa hiçbir SYSTEM_ADMIN oluşturulmaz ve yetki yalnızca HR09
       kurumsal rollerinden ve MR_ProjectAccess kayıtlarından gelir.

       Örnek: DECLARE @SystemAdminSicils nvarchar(400) = N'900001,900002'; */
    DECLARE @SystemAdminSicils nvarchar(400) = N'';

    INSERT dbo.MR_UserRoles(Sicil, RoleCode, IsActive)
    SELECT DISTINCT TRY_CONVERT(int, LTRIM(RTRIM(value))), 'SYSTEM_ADMIN', 1
    FROM STRING_SPLIT(@SystemAdminSicils, ',')
    WHERE TRY_CONVERT(int, LTRIM(RTRIM(value))) IS NOT NULL
      AND TRY_CONVERT(int, LTRIM(RTRIM(value))) > 0;

    /* Varsayılan hatırlatma şablonu: yönetici hiçbir şey değiştirmese bile
       özellik ilk günden çalışır. Metin 0005 yükseltme betiğiyle birebir aynıdır. */
    INSERT dbo.MR_ReminderSettings(SettingsId, AutomaticEnabled, WindowValue, WindowUnit, FrequencyValue, FrequencyUnit, SubjectTemplate, BodyTemplate)
    VALUES (
        1, 0, 7, 'day', 2, 'day',
        N'{{app_name}} · Görev hatırlatması: {{task_name}} ({{remaining_duration}})',
        N'<h2 style="margin: 0 0 12px; font-size: 18px; color: #1f2937;">Görev hatırlatması</h2>
<p style="margin: 0 0 14px; color: #374151; line-height: 1.55;">
Sayın {{assignees}},<br />
aşağıdaki görevin termin tarihine <strong>{{remaining_duration}}</strong>.
Durumu gözden geçirip gerekirse güncellemenizi rica ederiz.
</p>
<table style="border-collapse: collapse; width: 100%; margin: 0 0 14px;">
<tr><td style="padding: 7px 10px; border: 1px solid #e5e7eb; background-color: #f9fafb; width: 170px;"><strong>Görev</strong></td>
<td style="padding: 7px 10px; border: 1px solid #e5e7eb;">{{task_name}}</td></tr>
<tr><td style="padding: 7px 10px; border: 1px solid #e5e7eb; background-color: #f9fafb;"><strong>Proje</strong></td>
<td style="padding: 7px 10px; border: 1px solid #e5e7eb;">{{project_code}} · {{project_name}}</td></tr>
<tr><td style="padding: 7px 10px; border: 1px solid #e5e7eb; background-color: #f9fafb;"><strong>Kısa açıklama</strong></td>
<td style="padding: 7px 10px; border: 1px solid #e5e7eb;">{{keyword}}</td></tr>
<tr><td style="padding: 7px 10px; border: 1px solid #e5e7eb; background-color: #f9fafb;"><strong>Sorumlular</strong></td>
<td style="padding: 7px 10px; border: 1px solid #e5e7eb;">{{assignees}}</td></tr>
<tr><td style="padding: 7px 10px; border: 1px solid #e5e7eb; background-color: #f9fafb;"><strong>Termin</strong></td>
<td style="padding: 7px 10px; border: 1px solid #e5e7eb;">{{due_date}} ({{remaining_duration}})</td></tr>
<tr><td style="padding: 7px 10px; border: 1px solid #e5e7eb; background-color: #f9fafb;"><strong>Öncelik</strong></td>
<td style="padding: 7px 10px; border: 1px solid #e5e7eb;">{{priority}}</td></tr>
<tr><td style="padding: 7px 10px; border: 1px solid #e5e7eb; background-color: #f9fafb;"><strong>Durum</strong></td>
<td style="padding: 7px 10px; border: 1px solid #e5e7eb;">{{status}}</td></tr>
</table>
<p style="margin: 0 0 6px; color: #374151;"><strong>Açıklama</strong></p>
<p style="margin: 0 0 16px; color: #4b5563; line-height: 1.55;">{{description}}</p>
<p style="margin: 0; color: #6b7280; font-size: 12px;">
Bu ileti {{app_name}} tarafından {{today}} tarihinde otomatik olarak hazırlanmıştır.
</p>'
    );

    INSERT dbo.MR_SchemaMigrations(MigrationId, Description)
    VALUES (N'0001_durable_persistence', N'Initial MERGEN Rota durable SQL Server persistence schema'),
           (N'0002_corporate_wbs_sync_state', N'Corporate WBS synchronization fingerprints and canonical task priority default'),
           (N'0003_keycloak_identity', N'Keycloak authentication: identity provider only, no schema change; SYSTEM_ADMIN seed parameterized'),
           (N'0004_tag_appearance_and_recurrence', N'Project tag colour/icon columns and recurring task definition columns'),
           (N'0005_task_reminders', N'Task reminder e-mail settings, template and persistent send history'),
           (N'0006_audit_deactivation', N'Denetim kaydında geri alınabilir proje devre dışı bırakma eylemi'),
           (N'0007_task_schedule_change_requests', N'Persistent task schedule change request and decision workflow'),
           (N'0008_request_notifications', N'Talep geçmişinden ayrı bildirim durumu ve kalıcı görev künyesi'),
           (N'0009_task_activity_report', N'Görev hareket raporu için tür ve tarih aralığı dizini'),
           (N'0010_outlook_calendar_subscriptions', N'Görev/Sicil Outlook takvim abonelikleri ve dayanıklı gönderim kuyruğu'),
           (N'0011_outlook_completion_lifecycle', N'Outlook tamamlanma, yeniden açılma ve iptal nedeni'),
           (N'0012_system_observability', N'Sistem Yönetimi telemetri toplamları, işletim olayları ve otomatik uyarılar'),
           (N'0013_corporate_wbs_sync_freshness', N'CN43N başarılı tur tazeliği ile WBS içerik değişikliği zamanını ayırır'),
           (N'0014_task_creator_index', N'Görev oluşturan Sicil dizini: yetki ve anlık görüntü sorgularında tam tablo taramasını kaldırır'),
           (N'0015_assignment_coordination_and_presence', N'Kurum dışı atama koordinasyonu, görev bildirimleri, dayanıklı posta kuyruğu ve kullanıcı varlığı'),
           (N'0016_ai_user_credentials', N'Sicil başına şifreli kişisel yapay zekâ API anahtarı (AES-256-GCM, düz metin saklanmaz)'),
           (N'0017_ai_assistant_conversations', N'Rota AI konuşma geçmişi: Sicil sahipli konuşmalar ve sıralı iletiler (akıl yürütme ve ham akış saklanmaz)'),
           (N'0018_ai_message_evidence', N'Rota AI yanıt kanıtları: iletiye bağlı sınırlı ve güvenli araç sonucu görünümü (SQL, yetki ayrıntısı ve anahtar saklanmaz)'),
           (N'0019_creation_allocations', N'Caller-bound, expiring one-use server creation IDs'),
           (N'0020_coordination_recipient_history', N'Eski atama koordinasyonu karar alıcılarının rolünü düzeltir'),
           (N'0021_recipient_reminders', N'Alıcı bazında hatırlatmalar, gecikme ilkesi ve ileti denetimi');

    COMMIT TRANSACTION;
END TRY
BEGIN CATCH
    IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
    THROW;
END CATCH;