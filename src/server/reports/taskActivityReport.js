import 'server-only';
import { taskIdentityVisibleSql } from '../authorization/taskIdentityVisibility.js';
import { PERSISTED_TASK_STATUSES } from '../../domain/constants/index.js';
import { canonicalActualId } from '../../domain/identity/actualId.js';
import { ACCESS_REASONS } from '../authorization/authorization.js';
import { loadAuthorizationContext } from '../authorization/loadAuthorizationContext.js';
import { sql, withSqlTransaction } from '../db/pool.js';
import { ServerPersistenceError } from '../errors.js';
import { activityDateRange } from './activityDates.js';
import { auditAssigneeIds, taskActivityChanges } from './taskActivityChanges.js';

function invalid(message) { throw new ServerPersistenceError('MUTATION_FAILED', message); }
export function normalizeActivityQuery(input = {}, actor, now) {
  const range = activityDateRange(input, now);
  const scope = input.scope || (actor.isExecutive ? 'team' : 'visible');
  if (!['team', 'visible', 'mine'].includes(scope)) invalid('Hareket kapsamı geçersiz.');
  if (scope === 'team' && !actor.isExecutive && !actor.isSystemAdmin) throw new ServerPersistenceError('FORBIDDEN', 'Ekip raporu için yönetici kapsamı gerekir.');
  const page = Number(input.page || 0), pageSize = Number(input.pageSize || 25);
  if (!Number.isSafeInteger(page) || page < 0 || page > 1000000 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 50) invalid('Sayfalama değeri geçersiz.');
  const projectId = input.projectId ? canonicalActualId(input.projectId) : null;
  if (input.projectId && !projectId) invalid('Proje filtresi geçersiz.');
  const person = input.person ? Number(input.person) : null;
  if (person != null && (!Number.isInteger(person) || person < 1 || person > 2147483647)) invalid('Kişi filtresi geçersiz.');
  const taskId = input.taskId ? canonicalActualId(input.taskId) : null;
  if (input.taskId && !taskId) invalid('Görev filtresi geçersiz.');
  const kind = input.kind || '';
  const taskText = String(input.taskText || '').trim();
  if (taskText.length > 200) invalid('Görev süzgeci en fazla 200 karakter olabilir.');
  if (!['', 'created', 'updated', 'completed', 'deleted'].includes(kind)) invalid('Hareket türü geçersiz.');
  return { ...range, scope, page, pageSize, projectId, taskId, taskText, person, kind,
    ...Object.fromEntries(['directorate', 'department', 'unit'].map((field) => [field, String(input[field] || '').slice(0, 1000)])) };
}

const COMPLETED_STATUSES_SQL = Object.entries(PERSISTED_TASK_STATUSES).filter(([, status]) => status === 'done').map(([alias]) => `'${alias}'`).join(', ');

const ACTIVITY_DETAIL_APPLY = `CROSS APPLY (SELECT TOP (100) s.*, detail.BeforeJson, detail.AfterJson FROM #TaskActivityScope s
    JOIN dbo.MR_AuditLog detail ON detail.AuditId = s.AuditId
    WHERE s.ActionGroup = g.ActionGroup AND s.EntityId = g.EntityId AND s.ActorSicil = g.ActorSicil
      AND (s.ProjectId = g.ProjectId OR (s.ProjectId IS NULL AND g.ProjectId IS NULL)) ORDER BY s.AuditId) e`;

const EVIDENCE_ACTIVITY_DETAIL_APPLY = `CROSS APPLY (SELECT TOP (@activityDetailLimit) s.*, LEFT(detail.BeforeJson, 8192) AS BeforeJson, LEFT(detail.AfterJson, 8192) AS AfterJson,
      CASE WHEN DATALENGTH(detail.BeforeJson) > 16384 OR DATALENGTH(detail.AfterJson) > 16384 THEN 1 ELSE 0 END AS DetailJsonClipped
    FROM (
      SELECT scoped.*, ROW_NUMBER() OVER (ORDER BY scoped.AuditId) AS DetailFirst, ROW_NUMBER() OVER (ORDER BY scoped.AuditId DESC) AS DetailLast
      FROM #TaskActivityScope scoped
      WHERE scoped.ActionGroup = g.ActionGroup AND scoped.EntityId = g.EntityId AND scoped.ActorSicil = g.ActorSicil
        AND (scoped.ProjectId = g.ProjectId OR (scoped.ProjectId IS NULL AND g.ProjectId IS NULL))
    ) s
    JOIN dbo.MR_AuditLog detail ON detail.AuditId = s.AuditId
    WHERE s.DetailFirst = 1 OR s.DetailLast = 1 ORDER BY s.AuditId) e`;

// Yalnızca sabit SQL alanları kullanılır. Arama metni parametredir.
const titleMatches = (field) => `(CHARINDEX(@taskText, ${field} COLLATE Turkish_100_CI_AS) > 0
  OR CHARINDEX(@taskText, ${field} COLLATE Latin1_General_100_CI_AS) > 0)`;

export const TASK_ACTIVITY_SQL = `
  DROP TABLE IF EXISTS #TaskActivityPage, #TaskActivityGroups, #TaskActivityScope;
  SELECT a.AuditId, a.OccurredAt, a.ActorSicil, a.ActorDisplayName, a.ActionCode, a.EntityId, a.ProjectId,
    COALESCE(CONVERT(varchar(36), a.CorrelationId), CONCAT('audit:', a.AuditId)) AS ActionGroup,
    t.Title AS CurrentTitle, t.TaskId AS CurrentTaskId, p.ProjectName, p.ProjectCode,
    pd.DisplayName AS CurrentActorName, pd.Directorate, pd.Department, pd.Unit,
    CASE WHEN a.ActionCode = 'DELETE' THEN 'deleted' WHEN a.ActionCode = 'CREATE' THEN 'created'
      WHEN COALESCE(JSON_VALUE(a.AfterJson, '$.Status'), JSON_VALUE(a.AfterJson, '$.status')) COLLATE Latin1_General_100_BIN2 IN (${COMPLETED_STATUSES_SQL})
        AND COALESCE(JSON_VALUE(a.BeforeJson, '$.Status'), JSON_VALUE(a.BeforeJson, '$.status'), '') COLLATE Latin1_General_100_BIN2 NOT IN (${COMPLETED_STATUSES_SQL})
      THEN 'completed' ELSE 'updated' END AS Kind,
    CASE WHEN COALESCE(JSON_VALUE(a.AfterJson, '$.Status'), JSON_VALUE(a.AfterJson, '$.status')) COLLATE Latin1_General_100_BIN2 IN (${COMPLETED_STATUSES_SQL})
      AND COALESCE(JSON_VALUE(a.BeforeJson, '$.Status'), JSON_VALUE(a.BeforeJson, '$.status'), '') COLLATE Latin1_General_100_BIN2 NOT IN (${COMPLETED_STATUSES_SQL}) THEN 1 ELSE 0 END AS CompletionEvent
  INTO #TaskActivityScope
  FROM dbo.MR_AuditLog a
  LEFT JOIN dbo.MR_Tasks t ON t.TaskId = TRY_CONVERT(uniqueidentifier, a.EntityId)
  LEFT JOIN dbo.MR_Projects p ON p.ProjectId = a.ProjectId
  LEFT JOIN dbo.MR_V_PeopleDirectory pd ON pd.Sicil = a.ActorSicil
  OUTER APPLY (
    SELECT TOP (1) d.BeforeJson FROM dbo.MR_AuditLog d
    WHERE t.TaskId IS NULL AND d.EntityType = 'TASK' AND d.ActionCode = 'DELETE' AND d.EntityId = a.EntityId
      AND d.ProjectId = a.ProjectId ORDER BY d.OccurredAt DESC, d.AuditId DESC
  ) deleted
  WHERE a.EntityType = 'TASK' AND a.ActionCode IN ('CREATE', 'UPDATE', 'DELETE')
    AND a.OccurredAt >= @startUtc AND a.OccurredAt < @endUtc
    AND (@projectId IS NULL OR a.ProjectId = @projectId)
    AND (@taskIdText IS NULL OR a.EntityId IN (@taskIdText, UPPER(@taskIdText)))
    AND (@scope = 'visible' OR (@scope = 'mine' AND a.ActorSicil = @sicil)
      OR (@scope = 'team' AND (@isAdmin = 1 OR a.ActorSicil = @sicil OR EXISTS (
        SELECT 1 FROM dbo.MR_V_ExecutiveScope es WHERE es.ManagerSicil = @sicil AND es.EmployeeSicil = a.ActorSicil))))
    AND (@isAdmin = 1 OR (p.IsActive = 1 AND (
      (EXISTS (SELECT 1 FROM STRING_SPLIT(@visibleProjects, ',') f WHERE TRY_CONVERT(uniqueidentifier, f.value) = a.ProjectId)
        AND (t.TaskId IS NULL OR EXISTS (SELECT 1 FROM STRING_SPLIT(@visibleProjects, ',') f WHERE TRY_CONVERT(uniqueidentifier, f.value) = t.ProjectId)
          OR EXISTS (SELECT 1 FROM STRING_SPLIT(@partialTasks, ',') v WHERE TRY_CONVERT(uniqueidentifier, v.value) = t.TaskId)))
      OR (t.ProjectId = a.ProjectId AND EXISTS (SELECT 1 FROM STRING_SPLIT(@partialTasks, ',') v WHERE TRY_CONVERT(uniqueidentifier, v.value) = t.TaskId))
      OR (t.TaskId IS NULL AND (
        TRY_CONVERT(int, JSON_VALUE(deleted.BeforeJson, '$.CreatedBySicil')) = @sicil
        OR EXISTS (SELECT 1 FROM OPENJSON(deleted.BeforeJson, '$.assigneeIds') member
          WHERE TRY_CONVERT(int, member.value) = @sicil OR EXISTS (
            SELECT 1 FROM dbo.MR_V_ExecutiveScope es WHERE es.ManagerSicil = @sicil AND es.EmployeeSicil = TRY_CONVERT(int, member.value)))
      ))
    )));

  SELECT DISTINCT ActorSicil, COALESCE(CurrentActorName, ActorDisplayName, CONVERT(varchar(20), ActorSicil)) AS DisplayName,
    Directorate, Department, Unit FROM #TaskActivityScope ORDER BY DisplayName, ActorSicil;
  SELECT DISTINCT ProjectId, ProjectName, ProjectCode FROM #TaskActivityScope WHERE ProjectId IS NOT NULL ORDER BY ProjectName, ProjectId;

  SELECT ActionGroup, EntityId, ActorSicil, ProjectId, MAX(OccurredAt) AS OccurredAt, MAX(AuditId) AS LastAuditId, COUNT(*) AS EventCount,
    MAX(CASE WHEN LEN(@taskText) > 0 AND ${titleMatches('CurrentTitle')} THEN 1 ELSE 0 END) AS CurrentNameMatch,
    MAX(CompletionEvent) AS Completed,
    MAX(CASE WHEN Kind = 'deleted' THEN 1 ELSE 0 END) AS Deleted,
    MAX(CASE WHEN Kind = 'created' THEN 1 ELSE 0 END) AS Created
  INTO #TaskActivityGroups FROM #TaskActivityScope
  WHERE (@person IS NULL OR ActorSicil = @person) AND (@projectId IS NULL OR ProjectId = @projectId)
    AND (@directorate = '' OR COALESCE(NULLIF(LTRIM(RTRIM(Directorate)), ''), '__unassigned__') = @directorate)
    AND (@department = '' OR CONCAT(COALESCE(NULLIF(LTRIM(RTRIM(Directorate)), ''), '__unassigned__'), CHAR(31), LTRIM(RTRIM(Department))) = @department)
    AND (@unit = '' OR CONCAT(COALESCE(NULLIF(LTRIM(RTRIM(Directorate)), ''), '__unassigned__'), CHAR(31), LTRIM(RTRIM(Department)), CHAR(31), LTRIM(RTRIM(Unit))) = @unit)
  GROUP BY ActionGroup, EntityId, ActorSicil, ProjectId;
  DELETE FROM #TaskActivityGroups WHERE @kind <> '' AND @kind <> CASE WHEN Deleted = 1 THEN 'deleted'
    WHEN Created = 1 THEN 'created' WHEN Completed = 1 THEN 'completed' ELSE 'updated' END;
  -- Görev adı araması yetkisi doğrulanmış kümede çalışır. İşlemin bütünü birlikte
  -- kalır; adı değişmiş görev eski adıyla da bulunur.
  IF LEN(@taskText) > 0
    DELETE g FROM #TaskActivityGroups g WHERE g.CurrentNameMatch = 0 AND NOT EXISTS (
      SELECT 1 FROM #TaskActivityScope s JOIN dbo.MR_AuditLog named ON named.AuditId = s.AuditId
      CROSS APPLY (VALUES (COALESCE(JSON_VALUE(named.AfterJson, '$.Title'), JSON_VALUE(named.AfterJson, '$.task'))),
        (COALESCE(JSON_VALUE(named.BeforeJson, '$.Title'), JSON_VALUE(named.BeforeJson, '$.task')))) historical(Title)
      WHERE s.ActionGroup = g.ActionGroup AND s.EntityId = g.EntityId AND s.ActorSicil = g.ActorSicil
        AND (s.ProjectId = g.ProjectId OR (s.ProjectId IS NULL AND g.ProjectId IS NULL))
        AND ${titleMatches('historical.Title')});
  DECLARE @total int = (SELECT COUNT(*) FROM #TaskActivityGroups);
  DECLARE @lastPage int = CASE WHEN @total = 0 THEN 0 ELSE (@total - 1) / @pageSize END;
  DECLARE @safePage int = CASE WHEN @page > @lastPage THEN @lastPage ELSE @page END;
  SELECT @total AS Total, @safePage AS Page, COUNT(DISTINCT EntityId) AS TaskCount,
    COUNT(DISTINCT ActorSicil) AS ActorCount, COUNT(DISTINCT CASE WHEN Completed = 1 THEN EntityId END) AS CompletedCount
  FROM #TaskActivityGroups;
  SELECT * INTO #TaskActivityPage FROM #TaskActivityGroups ORDER BY OccurredAt DESC, LastAuditId DESC
    OFFSET (@safePage * @pageSize) ROWS FETCH NEXT @pageSize ROWS ONLY;
  SELECT g.LastAuditId AS GroupId, g.OccurredAt AS GroupOccurredAt, g.Completed, g.Deleted, g.Created, g.EventCount, e.*
  FROM #TaskActivityPage g
  ${ACTIVITY_DETAIL_APPLY}
  ORDER BY g.OccurredAt DESC, g.LastAuditId DESC, e.AuditId;
  DROP TABLE #TaskActivityPage, #TaskActivityGroups, #TaskActivityScope;
`;

/**
 * Aşama H — DÖNEM ÖZETİ kipi (`aggregate`): aynı sorgunun, aynı yetki ve nüfus koşullarıyla, satır okumadan dönem sayılarını veren
 * türevi. Rapor SQL'i değişmez; türev yalnızca şu ekleri yapar:
 *   - yeniden açma olayı (tamamlanmış durumdan çıkış) ve türlere göre AYRIK görev sayıları (oluşturulan, silinen, yalnızca
 *     güncellenen, yeniden açılan): aynı görevin bir dönemdeki yinelenen geçişleri tek sayılır;
 *   - Türkiye gününe göre günlük hareket sayıları (çağıran haftalık/aylık kovalara toplar);
 *   - denetim kaydının başlangıcı (`FirstRecordedAt`) doğrulanmış bir kapsam kaynağı olmadığından bilinmez; küresel kayıt tarihi okunmaz;
 *   - ekip kapsamının kurumsal düzeyi (`@teamLevel`): görev olgularındaki düzey kuralının aynısı; düzeyde yönetilen çalışan yoksa
 *     nüfus yoktur ve okuma kapalı reddedilir ("0 hareket" yanıltıcı olurdu).
 * Okuma sınırı aynıdır: `analyzedActivityLimit` + 1 yoklaması (20 000 + 1) aşılırsa "sonuç çok büyük".
 */
const REOPEN_EVENT_SQL = `CASE WHEN COALESCE(JSON_VALUE(a.BeforeJson, '$.Status'), JSON_VALUE(a.BeforeJson, '$.status')) COLLATE Latin1_General_100_BIN2 IN (${COMPLETED_STATUSES_SQL})
      AND COALESCE(JSON_VALUE(a.AfterJson, '$.Status'), JSON_VALUE(a.AfterJson, '$.status')) COLLATE Latin1_General_100_BIN2 NOT IN (${COMPLETED_STATUSES_SQL}) THEN 1 ELSE 0 END AS ReopenEvent`;
const ACTIVITY_DAY_SQL = `CONVERT(date, OccurredAt AT TIME ZONE 'UTC' AT TIME ZONE 'Turkey Standard Time')`;
const TEAM_SCOPE_SQL = `(@scope = 'team' AND (@isAdmin = 1 OR a.ActorSicil = @sicil OR EXISTS (
        SELECT 1 FROM dbo.MR_V_ExecutiveScope es WHERE es.ManagerSicil = @sicil AND es.EmployeeSicil = a.ActorSicil)))`;
// Dönem özetinde ekip, görev olgularındaki ekip kuralı gibi yöneticinin KENDİ hareketlerini içermez (düzeyli ya da düzeysiz):
// "ekibinizin kaydettiği hareket" sayısı ile ekip görev sayıları aynı nüfusu anlatır.
const LEVELED_TEAM_SCOPE_SQL = `(@scope = 'team' AND a.ActorSicil <> @sicil AND ((LEN(@teamLevel) = 0 AND EXISTS (
        SELECT 1 FROM dbo.MR_V_ExecutiveScope es WHERE es.ManagerSicil = @sicil AND es.EmployeeSicil = a.ActorSicil))
      OR (LEN(@teamLevel) > 0 AND EXISTS (
        SELECT 1 FROM dbo.MR_V_ExecutiveScope es WHERE es.ManagerSicil = @sicil AND es.EmployeeSicil = a.ActorSicil AND es.ScopeType = @teamLevel))))`;

/** Türev deyim: her ek, rapor SQL'inde TAM bir kez bulunan bir çapaya bağlanır; çapa kaybolursa okuma kapalı hata verir. */
function aggregateActivitySql(statement) {
  const edits = [
    ['DROP TABLE IF EXISTS #TaskActivityPage, #TaskActivityGroups, #TaskActivityScope;', `IF @scope = 'team' AND LEN(@teamLevel) > 0 AND NOT EXISTS (SELECT 1 FROM dbo.MR_V_ExecutiveScope es
    WHERE es.ManagerSicil = @sicil AND es.EmployeeSicil <> @sicil AND es.ScopeType = @teamLevel)
    THROW 51002, 'AI_TOOL_SCOPE_UNAVAILABLE', 1;
  DROP TABLE IF EXISTS #TaskActivityPage, #TaskActivityGroups, #TaskActivityScope;`],
    ['THEN 1 ELSE 0 END AS CompletionEvent\n  INTO #TaskActivityScope', `THEN 1 ELSE 0 END AS CompletionEvent,\n    ${REOPEN_EVENT_SQL}\n  INTO #TaskActivityScope`],
    [TEAM_SCOPE_SQL, LEVELED_TEAM_SCOPE_SQL],
    // Sayaçlar durum geçişlerinden SQL'de hesaplanır; toplu okumada not taşıyan ayrıntı JSON'u sunucuya çıkmaz.
    [`SELECT * INTO #TaskActivityPage FROM #TaskActivityGroups ORDER BY OccurredAt DESC, LastAuditId DESC
    OFFSET (@safePage * @pageSize) ROWS FETCH NEXT @pageSize ROWS ONLY;
  SELECT g.LastAuditId AS GroupId, g.OccurredAt AS GroupOccurredAt, g.Completed, g.Deleted, g.Created, g.EventCount, e.*
  FROM #TaskActivityPage g
  ${ACTIVITY_DETAIL_APPLY}
  ORDER BY g.OccurredAt DESC, g.LastAuditId DESC, e.AuditId;`, 'SELECT TOP (0) AuditId FROM #TaskActivityScope;'],

    ['MAX(CompletionEvent) AS Completed,', `MAX(CompletionEvent) AS Completed, MAX(ReopenEvent) AS Reopened, MIN(CASE WHEN CompletionEvent = 1 THEN OccurredAt END) AS CompletedAt, MIN(CASE WHEN Kind = 'created' THEN OccurredAt END) AS CreatedAt,`],
    ['COUNT(DISTINCT ActorSicil) AS ActorCount, COUNT(DISTINCT CASE WHEN Completed = 1 THEN EntityId END) AS CompletedCount', `COUNT(DISTINCT ActorSicil) AS ActorCount, COUNT(DISTINCT CASE WHEN Completed = 1 THEN EntityId END) AS CompletedCount,
    COUNT(DISTINCT CASE WHEN Created = 1 THEN EntityId END) AS CreatedCount, COUNT(DISTINCT CASE WHEN Deleted = 1 THEN EntityId END) AS DeletedCount,
    COUNT(DISTINCT CASE WHEN Reopened = 1 THEN EntityId END) AS ReopenedCount,
    (SELECT COUNT(*) FROM (SELECT EntityId FROM #TaskActivityGroups GROUP BY EntityId
      HAVING MAX(Created) = 0 AND MAX(Deleted) = 0 AND MAX(Completed) = 0 AND MAX(Reopened) = 0) updatedOnly) AS UpdatedOnlyCount,
    CAST(NULL AS datetime2) AS FirstRecordedAt`],
    ['  DROP TABLE #TaskActivityPage, #TaskActivityGroups, #TaskActivityScope;', `  SELECT CONVERT(char(10), ${ACTIVITY_DAY_SQL}, 23) AS ActivityDay, SUM(Events) AS Events,
    SUM(CompletionEvents) AS CompletionEvents, SUM(CreationEvents) AS CreationEvents
  FROM (
    SELECT OccurredAt, 1 AS Events, 0 AS CompletionEvents, 0 AS CreationEvents FROM #TaskActivityGroups
    UNION ALL SELECT CompletedAt, 0, 1, 0 FROM #TaskActivityGroups WHERE CompletedAt IS NOT NULL
    UNION ALL SELECT CreatedAt, 0, 0, 1 FROM #TaskActivityGroups WHERE CreatedAt IS NOT NULL
  ) eventDays GROUP BY ${ACTIVITY_DAY_SQL} ORDER BY ActivityDay;
  SELECT DISTINCT t.TaskId, t.ProjectId AS CurrentProjectId
  FROM #TaskActivityGroups g JOIN dbo.MR_Tasks t ON t.TaskId = TRY_CONVERT(uniqueidentifier, g.EntityId);
  DROP TABLE #TaskActivityGroups, #TaskActivityScope;`]
  ];
  let out = statement;
  for (const [anchor, replacement] of edits) {
    if (out.split(anchor).length !== 2) throw new ServerPersistenceError('MUTATION_FAILED', 'Hareket özeti sorgusu kurulamadı.');
    out = out.replace(anchor, () => replacement);
  }
  return out;
}

async function queryWithSignal(req, statement, signal) {
  signal?.throwIfAborted();
  const cancel = () => { try { req.cancel?.(); } catch { /* iptal edilmiş olabilir */ } };
  signal?.addEventListener?.('abort', cancel, { once: true });
  try {
    return await req.query(statement);
  } catch (error) {
    // Yalnızca bu sorgu iptal edildiğinde sürücünün bilinen iptal yanıtını eşleştir.
    if (signal?.aborted && !error?.precedingErrors?.length && (error?.code === 'ECANCEL'
      || (error?.code === 'EREQUEST' && error.state === 'U00000' && error.message === '[Microsoft] Operation canceled'))) {
      throw signal.reason;
    }
    throw error;
  } finally {
    signal?.removeEventListener?.('abort', cancel);
  }
}

export async function readTaskActivityReport(executor, actor, input = {}, now, { includeStructuredChanges = false, includeFieldParts = false, evidenceSnapshotLimit = null, analyzedActivityLimit = null, includeChangeText = true, maxEvidencePeople = null, aggregate = false, teamLevel = null, signal = null } = {}) {
  const query = normalizeActivityQuery(input, actor, now);
  const request = executor.request();
  request.input('sicil', sql.Int, actor.sicil);
  request.input('isAdmin', sql.Bit, actor.isSystemAdmin);
  const visibleProjects = new Set([...actor.effective.fullProjectIds, ...[...actor.effective.access.values()]
    .filter((entry) => entry.reasons.includes(ACCESS_REASONS.MANUAL_GRANT)).map((entry) => entry.projectId)]);
  request.input('visibleProjects', sql.NVarChar(sql.MAX), [...visibleProjects].join(','));
  request.input('partialTasks', sql.NVarChar(sql.MAX), [...actor.effective.partialTaskIds].join(','));
  for (const key of ['startUtc', 'endUtc']) request.input(key, sql.DateTime2, query[key]);
  for (const key of ['page', 'pageSize', 'person']) request.input(key, sql.Int, key === 'pageSize' && evidenceSnapshotLimit != null ? evidenceSnapshotLimit + 1 : key === 'page' && evidenceSnapshotLimit != null ? 0 : query[key]);
  request.input('projectId', sql.UniqueIdentifier, query.projectId);
  request.input('taskIdText', sql.NVarChar(36), query.taskId);
  request.input('taskText', sql.NVarChar(200), query.taskText);
  for (const key of ['scope', 'kind', 'directorate', 'department', 'unit']) request.input(key, sql.NVarChar(1000), query[key]);
  let statement = TASK_ACTIVITY_SQL;
  if (analyzedActivityLimit != null) {
    request.input('activityProbeRows', sql.Int, analyzedActivityLimit + 1);
    const groupCompletion = `(COALESCE(JSON_VALUE(related.AfterJson, '$.Status'), JSON_VALUE(related.AfterJson, '$.status')) COLLATE Latin1_General_100_BIN2 IN (${COMPLETED_STATUSES_SQL})
      AND COALESCE(JSON_VALUE(related.BeforeJson, '$.Status'), JSON_VALUE(related.BeforeJson, '$.status'), '') COLLATE Latin1_General_100_BIN2 NOT IN (${COMPLETED_STATUSES_SQL}))`;
    const relatedEvent = (condition) => `EXISTS (SELECT 1 FROM dbo.MR_AuditLog related
      WHERE related.EntityType = 'TASK' AND related.EntityId = a.EntityId AND related.ActorSicil = a.ActorSicil
        AND (related.ProjectId = a.ProjectId OR (related.ProjectId IS NULL AND a.ProjectId IS NULL))
        AND related.OccurredAt >= @startUtc AND related.OccurredAt < @endUtc
        AND ((a.CorrelationId IS NOT NULL AND related.CorrelationId = a.CorrelationId) OR related.AuditId = a.AuditId)
        AND ${condition})`;
    const groupKind = `CASE WHEN ${relatedEvent("related.ActionCode = 'DELETE'")} THEN 'deleted'
      WHEN ${relatedEvent("related.ActionCode = 'CREATE'")} THEN 'created'
      WHEN ${relatedEvent(groupCompletion)} THEN 'completed' ELSE 'updated' END`;
    const prefilter = `AND (@person IS NULL OR a.ActorSicil = @person)
      AND (@directorate = '' OR COALESCE(NULLIF(LTRIM(RTRIM(pd.Directorate)), ''), '__unassigned__') = @directorate)
      AND (@department = '' OR CONCAT(COALESCE(NULLIF(LTRIM(RTRIM(pd.Directorate)), ''), '__unassigned__'), CHAR(31), LTRIM(RTRIM(pd.Department))) = @department)
      AND (@unit = '' OR CONCAT(COALESCE(NULLIF(LTRIM(RTRIM(pd.Directorate)), ''), '__unassigned__'), CHAR(31), LTRIM(RTRIM(pd.Department)), CHAR(31), LTRIM(RTRIM(pd.Unit))) = @unit)
      AND (@kind = '' OR @kind = ${groupKind})`;
    statement = statement.replace('SELECT a.AuditId', 'SELECT TOP (@activityProbeRows) a.AuditId')
      .replace('AND (@taskIdText IS NULL OR a.EntityId IN (@taskIdText, UPPER(@taskIdText)))', `AND (@taskIdText IS NULL OR a.EntityId IN (@taskIdText, UPPER(@taskIdText))) ${prefilter}`)
      .replace('SELECT DISTINCT ActorSicil', `IF (SELECT COUNT(*) FROM #TaskActivityScope) >= @activityProbeRows
  BEGIN
    DROP TABLE #TaskActivityScope;
    THROW 51001, 'AI_TOOL_RESULT_TOO_LARGE', 1;
  END
  SELECT DISTINCT ActorSicil`);
  }
  if (aggregate) {
    request.input('teamLevel', sql.VarChar(20), teamLevel || '');
    statement = aggregateActivitySql(statement);
  }
  if (evidenceSnapshotLimit != null) {
    request.input('evidenceSnapshotLimit', sql.Int, evidenceSnapshotLimit);
    request.input('activityDetailLimit', sql.Int, 2);
    // Grubun İLK ve SON denetim kaydı kronolojik sırayla okunur: önceki değer
    // gerçek başlangıçtan, sonraki değer gerçek sondan gelir.
    statement = statement.replace(ACTIVITY_DETAIL_APPLY, EVIDENCE_ACTIVITY_DETAIL_APPLY)
      // Kanıt nüfusu görevin GÜNCEL projesiyle yeniden doğrulanır.
      .replace('t.TaskId AS CurrentTaskId,', 't.TaskId AS CurrentTaskId, t.ProjectId AS CurrentProjectId,');
    statement = statement.replace('DECLARE @lastPage int', `IF @total > @evidenceSnapshotLimit
  BEGIN
    DROP TABLE #TaskActivityGroups, #TaskActivityScope;
    THROW 51001, 'AI_TOOL_RESULT_TOO_LARGE', 1;
  END
  DECLARE @lastPage int`);
  }
  const result = await queryWithSignal(request, statement, signal);
  const [actorRows = [], projectRows = [], counts = [], events = [], dayRows = [], populationRows = []] = result.recordsets || [];
  const peopleByTask = new Map();
  const candidateByIdentity = new Map();
  if (includeChangeText) for (const event of events) {
    const taskId = canonicalActualId(event.EntityId), projectId = canonicalActualId(event.ProjectId);
    for (const sicil of auditAssigneeIds([event])) {
      candidateByIdentity.set(`${projectId}:${taskId}:${sicil}`, { taskId, projectId, sicil });
    }
  }
  const candidates = [...candidateByIdentity.values()];
  if (candidates.length) {
    const names = executor.request();
    names.input('activityIdentityCandidates', sql.NVarChar(sql.MAX), JSON.stringify(candidates));
    names.input('sicil', sql.Int, actor.sicil);
    // Görünüm adı izni doğrudan ortak sorumluyu da içerir. Bu izin daha katı
    // kararlı kimlik ve yazma iznini sayısal dönüş dahil veremez.
    const identityVisible = taskIdentityVisibleSql();
    const found = await queryWithSignal(names, `SELECT DISTINCT candidate.TaskId, candidate.ProjectId, candidate.Sicil, pd.DisplayName,
        CASE WHEN ${identityVisible} THEN 1 ELSE 0 END AS StableIdentityVisible
      FROM OPENJSON(@activityIdentityCandidates) WITH (TaskId uniqueidentifier '$.taskId', ProjectId uniqueidentifier '$.projectId', Sicil int '$.sicil') candidate
      LEFT JOIN dbo.MR_Projects p ON p.ProjectId = candidate.ProjectId
      LEFT JOIN dbo.MR_Tasks t ON t.TaskId = candidate.TaskId AND t.ProjectId = candidate.ProjectId
      OUTER APPLY (SELECT TOP (1) d.BeforeJson FROM dbo.MR_AuditLog d
        WHERE NOT EXISTS (SELECT 1 FROM dbo.MR_Tasks live WHERE live.TaskId = candidate.TaskId)
          AND d.EntityType = 'TASK' AND d.ActionCode = 'DELETE'
          AND d.EntityId IN (LOWER(CONVERT(nvarchar(36), candidate.TaskId)), UPPER(CONVERT(nvarchar(36), candidate.TaskId)))
          AND d.ProjectId = candidate.ProjectId
        ORDER BY d.OccurredAt DESC, d.AuditId DESC) deleted
      LEFT JOIN dbo.MR_V_PeopleDirectory pd ON pd.Sicil = candidate.Sicil
      WHERE EXISTS (SELECT 1 FROM dbo.MR_UserRoles ur WHERE ur.Sicil = @sicil AND ur.RoleCode = 'SYSTEM_ADMIN' AND ur.IsActive = 1)
        OR (p.IsActive = 1 AND (${identityVisible}
          OR TRY_CONVERT(int, JSON_VALUE(deleted.BeforeJson, '$.CreatedBySicil')) = @sicil
          OR EXISTS (SELECT 1 FROM OPENJSON(deleted.BeforeJson, '$.assigneeIds') member WHERE TRY_CONVERT(int, member.value) = @sicil)
          OR EXISTS (SELECT 1 FROM dbo.MR_TaskAssignees own WHERE own.TaskId = t.TaskId AND own.Sicil = @sicil)));`, signal);
    const visiblePeople = (found.recordset || []).filter((row) => row.StableIdentityVisible || String(row.DisplayName || '').trim());
    if (maxEvidencePeople != null && new Set(visiblePeople.map((row) => row.Sicil)).size > maxEvidencePeople) {
      const error = new Error('AI_TOOL_RESULT_TOO_LARGE'); error.number = 51001; throw error;
    }
    for (const row of visiblePeople) {
      const key = `${canonicalActualId(row.ProjectId)}:${canonicalActualId(row.TaskId)}`;
      if (!peopleByTask.has(key)) peopleByTask.set(key, new Map());
      peopleByTask.get(key).set(String(row.Sicil), row.DisplayName);
    }
  }
  const groups = new Map();
  for (const event of events) {
    const key = String(event.GroupId);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(event);
  }
  const items = [...groups.entries()].map(([id, rows]) => {
    const last = rows[rows.length - 1];
    // Ara kayıtlar okunmadıysa alan değişiklikleri kesin olarak kurulamaz: yalnızca
    // grubun kesin özeti (oluşturma/silme/tamamlama) ve kısaltma notu verilir.
    const omitted = evidenceSnapshotLimit != null
      && (Number(last.EventCount) > rows.length || rows.some((row) => row.DetailJsonClipped));
    const computed = taskActivityChanges(rows, peopleByTask.get(`${canonicalActualId(last.ProjectId)}:${canonicalActualId(last.EntityId)}`) || new Map(), { includeStructuredChanges, includeFieldParts, restrictAssignees: true });
    const change = omitted
      ? { ...computed, ...(includeStructuredChanges ? { structuredChanges: [] } : {}), changes: [
        ...(last.Created ? ['Yeni görev oluşturuldu'] : []), ...(last.Deleted ? ['Görev silindi'] : []), ...(last.Completed ? ['Tamamlandı'] : []),
        `${Number(last.EventCount)} değişiklik kaydı; alan ayrıntıları kısaltıldı`] }
      : computed;
    return { id, occurredAt: new Date(last.GroupOccurredAt).toISOString(), actorId: String(last.ActorSicil),
      actorName: last.ActorDisplayName || last.CurrentActorName || `Çalışan ${last.ActorSicil}`,
      projectId: canonicalActualId(last.ProjectId), projectName: change.projectName || last.ProjectName || 'Geçmiş proje',
      projectCode: change.projectCode || last.ProjectCode || '', taskId: canonicalActualId(last.EntityId),
      taskTitle: change.title || last.CurrentTitle || 'Geçmiş görev', taskAvailable: Boolean(last.CurrentTaskId),
      ...(last.CurrentProjectId !== undefined ? { currentProjectId: canonicalActualId(last.CurrentProjectId) } : {}),
      changes: change.changes, ...(includeFieldParts ? { parts: change.parts } : {}), ...(includeStructuredChanges ? { structuredChanges: change.structuredChanges } : {}), detailsLimited: Number(last.EventCount) > rows.length || rows.some((row) => row.DetailJsonClipped), kind: last.Deleted ? 'deleted' : last.Created ? 'created' : last.Completed ? 'completed' : 'updated' };
  });
  const summary = counts[0] || {};
  return { items, total: Number(summary.Total || 0), page: Number(summary.Page || 0), pageSize: query.pageSize,
    summary: { tasks: Number(summary.TaskCount || 0), people: Number(summary.ActorCount || 0), completed: Number(summary.CompletedCount || 0) },
    ...(aggregate ? { aggregate: {
      created: Number(summary.CreatedCount || 0), deleted: Number(summary.DeletedCount || 0), reopened: Number(summary.ReopenedCount || 0),
      updatedOnly: Number(summary.UpdatedOnlyCount || 0),
      firstRecordedAt: summary.FirstRecordedAt ? new Date(summary.FirstRecordedAt).toISOString() : null,
      days: dayRows.map((row) => ({ day: String(row.ActivityDay).slice(0, 10), events: Number(row.Events || 0), completionEvents: Number(row.CompletionEvents || 0),
        creationEvents: Number(row.CreationEvents || 0) })),
      // Sayımın dayandığı güncel görevler (son yetki denetimi için; silinmiş görevin güncel kaydı yoktur).
      population: populationRows.map((row) => ({ taskId: canonicalActualId(row.TaskId), projectId: canonicalActualId(row.CurrentProjectId) })).filter((row) => row.taskId && row.projectId)
    } } : {}),
    range: { from: query.from, to: query.to, timeZone: query.timeZone }, scope: query.scope,
    canViewTeam: actor.isExecutive || actor.isSystemAdmin,
    filters: { people: actorRows.map((row) => ({ id: String(row.ActorSicil), name: row.DisplayName,
      organization: { directorate: row.Directorate, department: row.Department, unit: row.Unit } })),
    projects: projectRows.map((row) => ({ id: canonicalActualId(row.ProjectId), name: row.ProjectName || 'Geçmiş proje', code: row.ProjectCode || '' })) } };
}

export function queryTaskActivities(input, { signal = null } = {}) {
  return withSqlTransaction(async (executor) => readTaskActivityReport(executor, await loadAuthorizationContext(executor), input, undefined, { includeFieldParts: true, signal }), { isolationLevel: sql.ISOLATION_LEVEL.READ_COMMITTED });
}
