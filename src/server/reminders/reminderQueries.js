import 'server-only';
import { corporateUserTable } from '../identity/corporateDirectory.js';

/**
 * Hatırlatma sorguları.
 *
 * Sorgu metinleri tek dosyada toplanır: şema sözleşmesi böylece tek yerden
 * okunabilir ve testler sorguları doğrudan sınayabilir.
 */

// Kurumsal kullanıcı tablosu KİMLİK katmanında tanımlıdır; Outlook takvim
// davetleri de aynı çözümleyiciyi kullanır (bkz. identity/corporateDirectory.js).
export { corporateUserTable };

/**
 * Görevin sorumluları ve e-posta adresleri.
 *
 * Zincir: `MR_TaskAssignees.Sicil` → `MR_V_PeopleDirectory.Username`
 * (HR02 `kullanici_adi`) → `DC01_userr.Name` → `DC01_userr.EmailAddress`.
 *
 * `OUTER APPLY` bilinçlidir: kullanıcı kaydı ya da adresi olmayan sorumlu da
 * satır olarak döner; eksiklik sessizce kaybolmaz, çağırana açıklanabilir bir
 * sorun olarak iletilir.
 */
export function reminderRecipientsSql() {
  return `
    SELECT ta.Sicil, pd.DisplayName AS Name, pd.Username, directory.EmailAddress AS Email
    FROM dbo.MR_TaskAssignees ta
    LEFT JOIN dbo.MR_V_PeopleDirectory pd ON pd.Sicil = ta.Sicil
    OUTER APPLY (
      SELECT TOP (1) LTRIM(RTRIM(source.EmailAddress)) AS EmailAddress
      FROM ${corporateUserTable()} source
      WHERE pd.Username IS NOT NULL
        AND LTRIM(RTRIM(source.Name)) = LTRIM(RTRIM(pd.Username))
        AND NULLIF(LTRIM(RTRIM(source.EmailAddress)), '') IS NOT NULL
      ORDER BY source.EmailAddress
    ) directory
    WHERE ta.TaskId = @taskId
    ORDER BY pd.DisplayName, ta.Sicil;`;
}

/**
 * Hatırlatma için gereken görev/proje alanları.
 *
 * `p.IsActive = 1` ADAY SEÇİMİNDEKİ kuralın aynısıdır ve burada da gereklidir:
 * otomatik tur, adayları seçtikten sonra gönderimden hemen önce görevi yeniden
 * yükler. Bu yükleme etkin proje koşulunu uygulamasaydı, aday listesi ile
 * gönderim arasında devre dışı bırakılan bir projenin sorumlularına yine posta
 * giderdi.
 */
export const REMINDER_TASK_SQL = `
  SELECT TOP (1)
    t.TaskId, t.ProjectId, t.Title, t.Description, t.Keyword, t.Status, t.Priority,
    t.TargetFinish, t.PlannedStart, t.PlannedFinish,
    p.ProjectCode, p.ProjectName
  FROM dbo.MR_Tasks t
  JOIN dbo.MR_Projects p ON p.ProjectId = t.ProjectId AND p.IsActive = 1
  WHERE t.TaskId = @taskId;`;

/**
 * Görev VAR MI, projesi ETKİN Mİ?
 *
 * `REMINDER_TASK_SQL` etkin proje koşulunu bilinçli olarak taşır; bunun yan
 * etkisi, devre dışı bırakılmış bir projenin görevinin de "satır yok" dönmesi
 * ve elle gönderimin kullanıcıya `TASK_NOT_FOUND` (404) bildirmesiydi. Görev
 * ekranda dururken "görev bulunamadı" iletisi açıklanamaz; nedeni ayırt etmek
 * için yükleme boş döndüğünde YALNIZCA bu sorgu çalıştırılır.
 *
 * Gönderim kararı DEĞİŞMEZ: her iki durumda da hiçbir posta gönderilmez.
 */
export const REMINDER_TASK_PROJECT_STATE_SQL = `
  SELECT TOP (1) CAST(ISNULL(p.IsActive, 0) AS int) AS IsActive
  FROM dbo.MR_Tasks t
  LEFT JOIN dbo.MR_Projects p ON p.ProjectId = t.ProjectId
  WHERE t.TaskId = @taskId;`;

/**
 * Otomatik gönderim adayları.
 *
 * Kapalı durumlar ve terminsiz görevler SQL'de elenir; pencere/sıklık kararı
 * saf ilke modülünde verilir (bkz. domain/reminders/reminderPolicy.js).
 * Ufuk, en geniş pencere için bile yeterli olacak biçimde gün cinsinden verilir.
 *
 * İş günü `@today` PARAMETRESİYLE gelir; `SYSDATETIME()` kullanılsaydı ön eleme
 * veritabanı sunucusunun saat dilimine, uygunluk kararı ise turu çalıştıran
 * Node sürecinin saatine göre verilir ve iki taraf farklı saat diliminde
 * olduğunda uygun bir hatırlatma ilke katmanını hiç görmeden elenirdi.
 */
export const REMINDER_CANDIDATES_SQL = `
  SELECT t.TaskId, t.ProjectId, t.Title, t.Status, t.TargetFinish
  FROM dbo.MR_Tasks t
  JOIN dbo.MR_Projects p ON p.ProjectId = t.ProjectId AND p.IsActive = 1
  WHERE t.TargetFinish IS NOT NULL
    AND t.Status NOT IN ('done', 'completed', 'cancelled')
    AND t.TargetFinish >= @today
    AND t.TargetFinish <= DATEADD(day, @horizonDays, @today)
    AND EXISTS (SELECT 1 FROM dbo.MR_TaskAssignees ta WHERE ta.TaskId = t.TaskId)
  ORDER BY t.TargetFinish, t.TaskId;`;

export const REMINDER_SETTINGS_SQL = `
  SELECT settings.*, CAST(CASE WHEN COL_LENGTH('dbo.MR_ReminderSettings', 'OverdueEnabled') IS NOT NULL
    AND OBJECT_ID(N'dbo.MR_ReminderMessages', N'U') IS NOT NULL THEN 1 ELSE 0 END AS bit) AS ConsolidationReady
  FROM (VALUES(1)) AS single(SettingsId)
  OUTER APPLY (SELECT TOP (1) * FROM dbo.MR_ReminderSettings WHERE SettingsId = single.SettingsId) settings;`;

/**
 * Yapılandırmayı İYİMSER KİLİTLE yazar.
 *
 * Sürüm denetiminde boş belirteç yalnızca ilk kayda izin verir. Kaydedilen
 * satır, sonraki yazmalardan etkilenmeden aynı işlemden döner.
 */
function reminderSettingsUpsertSql(consolidated) {
  const update = consolidated ? `
      OverdueEnabled = COALESCE(@overdueEnabled, OverdueEnabled),
      OverdueFrequencyDays = COALESCE(@overdueFrequencyDays, OverdueFrequencyDays),
      ConsolidatedSubjectTemplate = COALESCE(@consolidatedSubject, ConsolidatedSubjectTemplate),
      ConsolidatedBodyTemplate = COALESCE(@consolidatedBody, ConsolidatedBodyTemplate),` : '';
  const columns = consolidated ? ', OverdueEnabled, OverdueFrequencyDays, ConsolidatedSubjectTemplate, ConsolidatedBodyTemplate' : '';
  const values = consolidated ? ', COALESCE(@overdueEnabled, 0), COALESCE(@overdueFrequencyDays, 1), @consolidatedSubject, @consolidatedBody' : '';
  const savedColumns = consolidated
    ? ', OverdueEnabled bit, OverdueFrequencyDays int, ConsolidatedSubjectTemplate nvarchar(400), ConsolidatedBodyTemplate nvarchar(max)'
    : '';
  const output = `OUTPUT inserted.SettingsId, inserted.AutomaticEnabled, inserted.WindowValue, inserted.WindowUnit,
    inserted.FrequencyValue, inserted.FrequencyUnit, inserted.SubjectTemplate, inserted.BodyTemplate,
    inserted.UpdatedAt, inserted.UpdatedBySicil, inserted.RowVersion${columns.replace(/, /g, ', inserted.')}
    INTO @saved`;
  return `
  SET NOCOUNT ON;

  DECLARE @saved TABLE (
    SettingsId int, AutomaticEnabled bit, WindowValue int, WindowUnit varchar(10),
    FrequencyValue int, FrequencyUnit varchar(10), SubjectTemplate nvarchar(400), BodyTemplate nvarchar(max),
    UpdatedAt datetime2(3), UpdatedBySicil int, RowVersion binary(8)${savedColumns}
  );

  UPDATE dbo.MR_ReminderSettings WITH (UPDLOCK, HOLDLOCK)
  SET AutomaticEnabled = @automaticEnabled,
      WindowValue = @windowValue,
      WindowUnit = @windowUnit,
      FrequencyValue = @frequencyValue,
      FrequencyUnit = @frequencyUnit,
      SubjectTemplate = @subjectTemplate,
      BodyTemplate = @bodyTemplate,${update}
      UpdatedAt = SYSUTCDATETIME(),
      UpdatedBySicil = @actorSicil ${output}
  WHERE SettingsId = 1
    AND (@checkRowVersion = 0 OR RowVersion = @rowVersion);

  IF NOT EXISTS (SELECT 1 FROM @saved) AND (@checkRowVersion = 0 OR @rowVersion IS NULL)
  BEGIN
    -- Koşullu ekleme TEK deyimdir: iki yönetici satır hiç yokken aynı anda
    -- kaydettiğinde ayrı \`IF EXISTS\` + \`INSERT\` adımları ikisini de ekleme
    -- yoluna sokuyor ve ikincisi birincil anahtar ihlaliyle patlıyordu. Yarışı
    -- kaybeden artık sıfır satır etkiler ve belgelenen VERSION_CONFLICT alır.
    INSERT dbo.MR_ReminderSettings(
      SettingsId, AutomaticEnabled, WindowValue, WindowUnit, FrequencyValue, FrequencyUnit,
      SubjectTemplate, BodyTemplate, UpdatedBySicil${columns}
    )
    ${output}
    SELECT 1, @automaticEnabled, @windowValue, @windowUnit, @frequencyValue, @frequencyUnit,
      @subjectTemplate, @bodyTemplate, @actorSicil${values}
    WHERE NOT EXISTS (
      SELECT 1 FROM dbo.MR_ReminderSettings WITH (UPDLOCK, HOLDLOCK) WHERE SettingsId = 1
    );
  END

  SELECT *, CAST(${consolidated ? 1 : 0} AS bit) AS ConsolidationReady FROM @saved;`;
}

export const REMINDER_SETTINGS_UPSERT_SQL = reminderSettingsUpsertSql(false);
export const CONSOLIDATED_SETTINGS_UPSERT_SQL = reminderSettingsUpsertSql(true);

/**
 * Otomatik gönderim aralığını KALICI olarak sahiplenir.
 *
 * Benzersiz dizin `(TaskId, SlotKey)` üzerindedir: zamanlayıcı saatte bir
 * çalışsa, iki uygulama örneği aynı anda başlasa ya da sunucu yeniden başlasa
 * bile aynı aralık ikinci kez eklenemez. Satır ÖNCE `PENDING` olarak yazılır;
 * gönderim sonucunda `SENT` ya da `FAILED` yapılır. Başarısız aralık da
 * sahiplenilmiş kalır: aynı aralıkta sonsuz yeniden deneme yapılmaz, bir
 * sonraki aralıkta yeniden denenir.
 */
/**
 * Otomatik aralığı sahiplenir.
 *
 * TERK EDİLMİŞ kayıt yeniden sahiplenilebilir. Kayıt gönderimden ÖNCE
 * `PENDING` olarak yazılır; süreç dağıtım, yeniden başlatma ya da makine
 * çökmesiyle arada sonlanırsa satır sonsuza dek `PENDING` kalıyor, sonraki
 * turlar aralığı "gönderilmiş" sayıyor ve o hatırlatma bir daha
 * gönderilemiyordu. `@staleMinutes` dakikadan eski bir `PENDING` satır bu
 * yüzden yerinde yeniden sahiplenilir (benzersiz dizin ikinci satıra izin
 * vermez).
 *
 * Sonuç TEK bir kayıt kümesidir: sürücü ilk kümeyi okur.
 */
const CONFIRMED_SETTINGS_MATCH = `(@checkSettingsVersion = 0 OR EXISTS (
  SELECT 1 FROM dbo.MR_ReminderSettings WITH (HOLDLOCK) WHERE SettingsId = 1 AND RowVersion = @expectedSettingsVersion
) OR (@expectedSettingsVersion IS NULL AND NOT EXISTS (
  SELECT 1 FROM dbo.MR_ReminderSettings WITH (HOLDLOCK) WHERE SettingsId = 1
)))`;

export const LEGACY_DELIVERY_ACTIVE_SQL = "(FailureCode IN ('ABANDONED', 'DELIVERY_IN_PROGRESS') OR FailureCode LIKE 'ABANDONED:%')";
const UNSTARTED_AUTOMATIC_CLAIM = "FailureCode LIKE 'ABANDONED:%:NEW' AND RecipientDigest IS NULL AND RecipientCount = 0";

export const REMINDER_CLAIM_SQL = `
  SET NOCOUNT ON;

  DECLARE @logId bigint = NULL;
  DECLARE @staleBefore datetime2(3) = DATEADD(minute, -@staleMinutes, SYSUTCDATETIME());
  DECLARE @reclaimed TABLE (TaskReminderLogId bigint, HadProgress bit NOT NULL);
  DECLARE @created TABLE (TaskReminderLogId bigint);

  UPDATE dbo.MR_TaskReminderLog
  SET Status = 'PENDING',
      RequestedBySicil = @actorSicil,
      FailureCode = CASE WHEN ${UNSTARTED_AUTOMATIC_CLAIM} THEN @freshClaimCode ELSE COALESCE(@claimCode, 'ABANDONED') END,
      -- 0021 kurtarmasında CreatedAt, eski aralığın ilk sahiplik kanıtıdır.
      CreatedAt = CASE WHEN @reclaimOnly = 1 THEN CreatedAt ELSE SYSUTCDATETIME() END,
      CompletedAt = CASE WHEN @reclaimOnly = 1 THEN SYSUTCDATETIME() END
  OUTPUT inserted.TaskReminderLogId, CASE WHEN deleted.FailureCode LIKE 'ABANDONED:%:NEW'
      AND deleted.RecipientDigest IS NULL AND deleted.RecipientCount = 0 THEN 0 ELSE 1 END
    INTO @reclaimed
  WHERE TaskId = @taskId
    AND SlotKey = @slotKey
    AND ReminderKind = 'AUTOMATIC'
    AND Status = 'PENDING'
    AND ${CONFIRMED_SETTINGS_MATCH}
    AND ((CompletedAt IS NULL AND CreatedAt < @staleBefore)
      OR (FailureCode = 'RECIPIENTS_PENDING' AND CompletedAt IS NOT NULL)
      OR (${LEGACY_DELIVERY_ACTIVE_SQL} AND CompletedAt < @staleBefore));

  SELECT TOP (1) @logId = TaskReminderLogId FROM @reclaimed;

  IF @logId IS NULL AND @reclaimOnly = 0 AND NOT EXISTS (
    SELECT 1 FROM dbo.MR_TaskReminderLog
    WHERE TaskId = @taskId AND SlotKey = @slotKey AND ReminderKind = 'AUTOMATIC'
  )
  BEGIN
    INSERT dbo.MR_TaskReminderLog(TaskId, ProjectId, ReminderKind, SlotKey, Status, RequestedBySicil, FailureCode)
    OUTPUT inserted.TaskReminderLogId INTO @created
    SELECT @taskId, @projectId, 'AUTOMATIC', @slotKey, 'PENDING', @actorSicil, @freshClaimCode
    WHERE ${CONFIRMED_SETTINGS_MATCH};

    SELECT TOP (1) @logId = TaskReminderLogId FROM @created;
  END

  SELECT @logId AS TaskReminderLogId, CAST(ISNULL((SELECT TOP (1) HadProgress FROM @reclaimed), 0) AS bit) AS Reclaimed;`;

/**
 * Elle gönderim hakkını ATOMİK olarak sahiplenir.
 *
 * En küçük aralık, ayrı bir `SELECT` ile denetlenip ardından koşulsuz `INSERT`
 * yapıldığında yarışa açıktı: aynı kullanıcının aynı göreve gönderdiği iki
 * eşzamanlı istek de "son gönderim yok" görüp ikisi de posta gönderiyordu.
 * Koşullu ekleme TEK deyim olduğu için aralık denetimi ile sahiplenme
 * bölünemez; yarışı kaybeden istek hiç satır eklemez ve kimlik döndürmez.
 *
 * `Status <> 'FAILED'` bilinçlidir: alıcısı çözülemeyen ya da SMTP'nin
 * reddettiği bir gönderim, kullanıcıyı beş dakika boyunca yeniden denemekten
 * alıkoymamalıdır. Süren (`PENDING`) bir gönderim ise aralığı tutar — yarış
 * koruması tam olarak buna dayanır.
 *
 * Aralığın başlangıcı `@intervalStart` PARAMETRESİYLE gelir; `SYSUTCDATETIME()`
 * kullanılsaydı kullanıcıya gösterilen bekleme süresi Node sürecinin saatinden,
 * asıl karar veritabanı sunucusunun saatinden hesaplanırdı (bkz.
 * REMINDER_CANDIDATES_SQL, aynı gerekçe). `@intervalStart` NULL ise sınır
 * uygulanmaz.
 */
export const REMINDER_MANUAL_LOG_SQL = `
  SET NOCOUNT ON;

  DECLARE @claimed TABLE (TaskReminderLogId bigint);

  INSERT dbo.MR_TaskReminderLog(TaskId, ProjectId, ReminderKind, SlotKey, Status, RequestedBySicil)
  OUTPUT inserted.TaskReminderLogId INTO @claimed
  SELECT @taskId, @projectId, 'MANUAL', @slotKey, 'PENDING', @actorSicil
  WHERE @intervalStart IS NULL
    OR NOT EXISTS (
      SELECT 1 FROM dbo.MR_TaskReminderLog WITH (UPDLOCK, HOLDLOCK)
      WHERE TaskId = @taskId
        AND ReminderKind = 'MANUAL'
        AND RequestedBySicil = @actorSicil
        AND Status <> 'FAILED'
        AND CreatedAt > @intervalStart
    );

  SELECT TOP (1) TaskReminderLogId FROM @claimed;`;

export function excludeExpiredBulkClaim(log, now = 'SYSUTCDATETIME()') {
  return `NOT EXISTS (SELECT 1 FROM dbo.MR_ReminderMessages expired
    WHERE expired.ReminderMessageId = ${log}.ReminderMessageId AND expired.Status = 'PENDING'
      AND expired.FailureCode = 'CLAIMED_NOT_STARTED' AND expired.CreatedAt < DATEADD(second, -90, ${now}))`;
}

export const REMINDER_MODERN_MANUAL_LOG_SQL = REMINDER_MANUAL_LOG_SQL
  .replace('FROM dbo.MR_TaskReminderLog WITH (UPDLOCK, HOLDLOCK)', 'FROM dbo.MR_TaskReminderLog blocked WITH (UPDLOCK, HOLDLOCK)')
  .replace('AND CreatedAt > @intervalStart', `AND CreatedAt > @intervalStart AND ${excludeExpiredBulkClaim('blocked')}`);

export const REMINDER_COMPLETE_SQL = `
  UPDATE dbo.MR_TaskReminderLog
  SET Status = @status,
      RecipientCount = CASE WHEN @preserveRecipients = 1 THEN RecipientCount ELSE @recipientCount END,
      RecipientDigest = CASE WHEN @preserveRecipients = 1 THEN RecipientDigest ELSE @recipientDigest END,
      FailureCode = CASE WHEN @active = 1 AND @claimCode IS NOT NULL THEN @claimCode ELSE @failureCode END,
      CompletedAt = CASE WHEN @active = 0 THEN SYSUTCDATETIME()
        WHEN ReminderKind = 'AUTOMATIC' AND ${LEGACY_DELIVERY_ACTIVE_SQL} THEN CompletedAt END
  OUTPUT inserted.TaskReminderLogId
  WHERE TaskReminderLogId = @logId AND (@claimCode IS NULL OR (
    ReminderKind = 'AUTOMATIC' AND Status = 'PENDING' AND FailureCode IN (@claimCode, @freshClaimCode)
  ));`;

/**
 * Bir kullanıcının o göreve yaptığı SON elle gönderim.
 *
 * Elle gönderim ucu, görevi görebilen herkesin çağırabildiği ve her çağrının
 * gerçek e-posta ürettiği bir uçtur; kullanıcıya gösterilen BEKLEME SÜRESİ bu
 * kayıttan hesaplanır. Aralığı gerçekten uygulayan denetim
 * `REMINDER_MANUAL_LOG_SQL` içindeki koşullu eklemedir.
 *
 * `Status <> 'FAILED'`: alıcısı çözülemeyen ya da SMTP'nin reddettiği bir
 * gönderim, yeniden denemeyi beş dakika boyunca engellememelidir.
 */
export const REMINDER_LAST_MANUAL_SQL = `
  SELECT TOP (1) CreatedAt
  FROM dbo.MR_TaskReminderLog
  WHERE TaskId = @taskId
    AND ReminderKind = 'MANUAL'
    AND RequestedBySicil = @actorSicil
    AND Status <> 'FAILED'
  ORDER BY CreatedAt DESC, TaskReminderLogId DESC;`;

export const REMINDER_MODERN_LAST_MANUAL_SQL = REMINDER_LAST_MANUAL_SQL
  .replace('FROM dbo.MR_TaskReminderLog', 'FROM dbo.MR_TaskReminderLog blocked')
  .replace("AND Status <> 'FAILED'", `AND Status <> 'FAILED' AND ${excludeExpiredBulkClaim('blocked')}`);

export const REMINDER_HISTORY_SQL = `
  SELECT TOP (@limit) TaskReminderLogId, TaskId, ReminderKind, SlotKey, Status,
    RecipientCount, FailureCode, CreatedAt, CompletedAt
  FROM dbo.MR_TaskReminderLog
  ORDER BY TaskReminderLogId DESC;`;

export const REMINDER_PROGRESS_SQL = `
  SELECT RecipientDigest, RecipientCount FROM dbo.MR_TaskReminderLog WHERE TaskReminderLogId = @logId;`;

export function resumeManualReminderSql(consolidationReady) {
  const individualCondition = consolidationReady ? ' AND ReminderMessageId IS NULL' : '';
  const bulkInterval = consolidationReady ? `AND NOT EXISTS (
      SELECT 1 FROM dbo.MR_TaskReminderLog newer WITH (UPDLOCK, HOLDLOCK)
      WHERE newer.TaskId = @taskId AND newer.ReminderKind = 'MANUAL' AND newer.RequestedBySicil = @actorSicil
        AND newer.ReminderMessageId IS NOT NULL AND newer.Status <> 'FAILED'
        AND newer.TaskReminderLogId > pending.TaskReminderLogId
        AND newer.CreatedAt > DATEADD(minute, -5, SYSUTCDATETIME())
        AND ${excludeExpiredBulkClaim('newer')}
    )` : '';
  return `
  UPDATE pending
  SET CompletedAt = NULL, CreatedAt = SYSUTCDATETIME(), FailureCode = 'DELIVERY_IN_PROGRESS'
  OUTPUT inserted.TaskReminderLogId
  FROM dbo.MR_TaskReminderLog pending WITH (UPDLOCK, HOLDLOCK)
  WHERE pending.TaskReminderLogId = (SELECT MAX(TaskReminderLogId) FROM dbo.MR_TaskReminderLog
    WHERE TaskId = @taskId AND ReminderKind = 'MANUAL' AND RequestedBySicil = @actorSicil${individualCondition})
    AND pending.Status = 'PENDING' AND pending.FailureCode = 'RECIPIENTS_PENDING' AND pending.CompletedAt IS NOT NULL
    AND pending.CompletedAt >= DATEADD(minute, -@resumeWindowMinutes, SYSUTCDATETIME())
    ${bulkInterval};`;
}

// Alınmış devam sahipliği en güncel kalıcı durumun üzerine yazmadan bırakılır.
export const REMINDER_DEFER_SQL = `
  UPDATE dbo.MR_TaskReminderLog
  SET CompletedAt = SYSUTCDATETIME(), FailureCode = 'RECIPIENTS_PENDING'
  WHERE TaskReminderLogId = @logId AND ReminderKind = 'MANUAL'
    AND Status = 'PENDING' AND CompletedAt IS NULL;`;

export const REMINDER_RELEASE_AUTOMATIC_SQL = `
  DELETE dbo.MR_TaskReminderLog
  WHERE TaskId = @taskId AND SlotKey = @slotKey AND ReminderKind = 'AUTOMATIC'
    AND Status = 'PENDING' AND FailureCode = @freshClaimCode AND RecipientDigest IS NULL AND RecipientCount = 0;

  UPDATE dbo.MR_TaskReminderLog
  SET CompletedAt = SYSUTCDATETIME(), FailureCode = 'RECIPIENTS_PENDING'
  WHERE TaskId = @taskId AND SlotKey = @slotKey AND ReminderKind = 'AUTOMATIC'
    AND Status = 'PENDING' AND FailureCode = @claimCode;`;
