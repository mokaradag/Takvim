import 'server-only';
import { PERSISTED_TASK_STATUSES, PRIORITIES, LEGACY_PRIORITY_ALIASES, DEFAULT_PRIORITY_ID } from '../../../../domain/constants/index.js';

const STATUS_SQL = `CASE t.Status COLLATE Latin1_General_100_BIN2 ${Object.entries(PERSISTED_TASK_STATUSES).map(([alias, status]) => `WHEN '${alias}' THEN '${status}'`).join(' ')} ELSE 'todo' END`;
const PRIORITY_SQL = `CASE LOWER(LTRIM(RTRIM(COALESCE(t.Priority, ''))) COLLATE Latin1_General_100_CI_AS) ${Object.entries({ ...Object.fromEntries(Object.keys(PRIORITIES).map((key) => [key, key])), ...LEGACY_PRIORITY_ALIASES }).map(([alias, priority]) => `WHEN '${alias}' THEN '${priority}'`).join(' ')} ELSE '${DEFAULT_PRIORITY_ID}' END`;

// JavaScript trim() ile aynı boşluk kümesi; sabit ikili desen sekme, satır sonu ve Unicode boşluklarını da dışlar.
// Açıklamanın boşluk olmayan ilk karakterinin konumu (yoksa 0): varlık süzgeci ve alıntının başlangıcı AYNI boşluk kümesini kullanır.
const DESCRIPTION_TEXT_START_SQL = `PATINDEX(N'%[^' + ${[9, 10, 11, 12, 13, 32, 160, 5760,
  8192, 8193, 8194, 8195, 8196, 8197, 8198, 8199, 8200, 8201, 8202, 8232, 8233, 8239, 8287, 12288, 65279]
  .map((code) => `NCHAR(${code})`).join(' + ')} + N']%', COALESCE(t.Description, N'') COLLATE Latin1_General_100_BIN2)`;
const DESCRIPTION_PRESENT_SQL = `${DESCRIPTION_TEXT_START_SQL} > 0`;

// Baş ve sondaki Unicode boşluklarını temizleyen ortak SQL dilimleme ve güvenli JSON nesne yardımcıları.
const TRIM_START_EXPR = (expr) => `PATINDEX(N'%[^' + ${[9, 10, 11, 12, 13, 32, 160, 5760,
  8192, 8193, 8194, 8195, 8196, 8197, 8198, 8199, 8200, 8201, 8202, 8232, 8233, 8239, 8287, 12288, 65279]
  .map((code) => `NCHAR(${code})`).join(' + ')} + N']%', COALESCE(${expr}, N'') COLLATE Latin1_General_100_BIN2)`;

const TRIM_SPAN_EXPR = (expr, startExpr) => `SUBSTRING(${expr}, ${startExpr}, (LEN(${expr} + N'.') - 1) - ${startExpr} - ${TRIM_START_EXPR(`REVERSE(${expr})`)} + 2)`;

const reportRosterTrim = (field, start) => TRIM_SPAN_EXPR(`${field} COLLATE Latin1_General_100_BIN2`, start);

const IS_JSON_OBJECT_SQL = (col) => `(${col} IS NOT NULL AND ISJSON(${col}) = 1 AND SUBSTRING(${col}, ${TRIM_START_EXPR(col)}, 1) = N'{')`;

const SAFE_JSON_STATUS_SQL = (col) => `CASE WHEN ${IS_JSON_OBJECT_SQL(col)} THEN COALESCE(JSON_VALUE(${col}, '$.Status'), JSON_VALUE(${col}, '$.status')) END`;
const COMPLETED_AUDIT_STATUSES_SQL = Object.entries(PERSISTED_TASK_STATUSES)
  .filter(([, status]) => status === 'done')
  .map(([alias]) => `'${alias}'`)
  .join(', ');

/**
 * Rota AI alan araçlarının SABİT SQL metinleri.
 *
 * Model SQL yazmaz, SQL parçası seçmez ve sıralama/sütun adı veremez: her
 * metin derleme anında sabittir ve yalnızca parametre alır. Serbest metin
 * aramaları `CHARINDEX` ile yapılır (LIKE değil); `%`, `_` ve `[` karakterleri
 * joker değil, olduğu gibi aranan karakterdir.
 *
 * Her toplu iş aynı yetki kapsamı parçasıyla başlar (bkz. rotaScope.js): kapsam
 * projeleri ve kısmi görev kümesi oturumdan türetilen parametrelerden kurulur,
 * görünür görev kümesi anlık görüntüdeki kuralla hesaplanır. İlk satırdaki
 * işaret yorumu yalnızca test ikizinin sorguyu tanıması içindir.
 */

/**
 * Sınır aşımı paylaşılan havuz oturumunda geçici tablo bırakmaz: bu modülün
 * kurduğu bütün geçici tablolar düşürülür, henüz kurulmamış olanlar atlanır.
 */
const RESULT_TOO_LARGE = `BEGIN
    DROP TABLE IF EXISTS #AiScopeProjects, #AiScopeTaskIds, #AiScopeTasks, #AiTaskFilter, #AiProjectFilter, #AiAssigneeFilter, #AiTasks, #AiProjectTaskSnapshot,
      #AiAssignments, #AiResolvedPeople, #AiAssignmentFacts, #AiAssignees, #AiDirectory, #AiFacts,
      #AiProjectMatches, #AiWbsFocus, #AiRequiredWbs, #AiWbsTaskSnapshot, #AiDependencies, #AiRosterStart, #AiRosterEnd, #AiPostCutoffGrants;
    THROW 51001, 'AI_TOOL_RESULT_TOO_LARGE', 1;
  END`;

const scopeProjects = ({ filterByAssignees = false } = {}) => `
  SET NOCOUNT ON;
  DROP TABLE IF EXISTS #AiScopeProjects, #AiScopeTaskIds, #AiScopeTasks, #AiTaskFilter, #AiProjectFilter, #AiTasks;
  CREATE TABLE #AiScopeProjects(
    ProjectId uniqueidentifier NOT NULL PRIMARY KEY,
    AccessLevel varchar(10) NOT NULL,
    HasReadGrant bit NOT NULL,
    IsTaskScoped bit NOT NULL
  );
  CREATE TABLE #AiScopeTasks(TaskId uniqueidentifier NOT NULL PRIMARY KEY);
  -- Kişisel kapsam kimlikleri bir kez ve anahtarlı biçimde yazılır; üyelik denetimleri bu tablodan yapılır.
  CREATE TABLE #AiScopeTaskIds(TaskId uniqueidentifier NOT NULL PRIMARY KEY);
  CREATE TABLE #AiTaskFilter(TaskId uniqueidentifier NOT NULL PRIMARY KEY);
  CREATE TABLE #AiProjectFilter(ProjectId uniqueidentifier NOT NULL PRIMARY KEY);
  INSERT #AiProjectFilter(ProjectId)
  SELECT DISTINCT TRY_CONVERT(uniqueidentifier, value) FROM STRING_SPLIT(@projectIds, ',')
  WHERE TRY_CONVERT(uniqueidentifier, value) IS NOT NULL;
  CREATE TABLE #AiTasks(
    TaskId uniqueidentifier NOT NULL PRIMARY KEY,
    ProjectId uniqueidentifier NOT NULL,
    AccessLevel varchar(10) NOT NULL,
    IdentityBase bit NOT NULL
  );

  INSERT #AiTaskFilter(TaskId)
  SELECT DISTINCT TRY_CONVERT(uniqueidentifier, LTRIM(RTRIM(value)))
  FROM STRING_SPLIT(@taskIds, ',')
  WHERE TRY_CONVERT(uniqueidentifier, LTRIM(RTRIM(value))) IS NOT NULL;
  DECLARE @AiTaskFilterActive bit = CASE WHEN LEN(@taskIds) > 0 THEN 1 ELSE 0 END;

  IF @isAdmin = 1
    INSERT #AiScopeProjects(ProjectId, AccessLevel, HasReadGrant, IsTaskScoped)
    SELECT TOP (@analysisMaxRows) p.ProjectId, 'FULL', 0, 0
    FROM dbo.MR_Projects p
    WHERE p.IsActive = 1 AND (@projectId IS NULL OR p.ProjectId = @projectId)
      AND (LEN(@projectIds) = 0 OR EXISTS (SELECT 1 FROM #AiProjectFilter selected WHERE selected.ProjectId = p.ProjectId))
      AND (LEN(@projectSearchText) = 0 OR CHARINDEX(@projectSearchText, CONCAT(COALESCE(p.ProjectCode, N''), N' ', p.ProjectName) COLLATE Turkish_100_CI_AI) > 0)
      AND (@AiTaskFilterActive = 0 OR EXISTS (SELECT 1 FROM #AiTaskFilter f JOIN dbo.MR_Tasks taskProject ON taskProject.TaskId = f.TaskId WHERE taskProject.ProjectId = p.ProjectId))${filterByAssignees ? `
      AND (LEN(@assigneeSicils) = 0 OR EXISTS (SELECT 1 FROM dbo.MR_Tasks t_asg JOIN dbo.MR_TaskAssignees ta_asg ON ta_asg.TaskId = t_asg.TaskId JOIN #AiAssigneeFilter af_asg ON af_asg.Sicil = ta_asg.Sicil WHERE t_asg.ProjectId = p.ProjectId AND (@cutOffUtc IS NULL OR t_asg.CreatedAt IS NULL OR t_asg.CreatedAt <= @cutOffUtc)))` : ''}
      AND (@sourceFilter = 'all' OR (@sourceFilter = 'corporate' AND p.SourceType = 'CORPORATE') OR (@sourceFilter = 'manual' AND COALESCE(p.SourceType, 'MANUAL') <> 'CORPORATE'));
  ELSE
  BEGIN
    INSERT #AiScopeProjects(ProjectId, AccessLevel, HasReadGrant, IsTaskScoped)
    SELECT TOP (@analysisMaxRows) p.ProjectId, grants.AccessLevel, grants.HasReadGrant, grants.IsTaskScoped
    FROM (
      SELECT TRY_CONVERT(uniqueidentifier, LEFT(value, 36)) AS ProjectId,
        CASE WHEN SUBSTRING(value, 38, 1) = 'F' THEN 'FULL' ELSE 'PARTIAL' END AS AccessLevel,
        CASE WHEN SUBSTRING(value, 39, 1) = '1' THEN 1 ELSE 0 END AS HasReadGrant,
        CASE WHEN SUBSTRING(value, 40, 1) = '1' THEN 1 ELSE 0 END AS IsTaskScoped
      FROM STRING_SPLIT(@scopeProjects, ',')
      WHERE LEN(value) = 40
    ) grants
    JOIN dbo.MR_Projects p ON p.ProjectId = grants.ProjectId
    WHERE p.IsActive = 1 AND (@projectId IS NULL OR p.ProjectId = @projectId)
      AND (LEN(@projectIds) = 0 OR EXISTS (SELECT 1 FROM #AiProjectFilter selected WHERE selected.ProjectId = p.ProjectId))
      AND (LEN(@projectSearchText) = 0 OR CHARINDEX(@projectSearchText, CONCAT(COALESCE(p.ProjectCode, N''), N' ', p.ProjectName) COLLATE Turkish_100_CI_AI) > 0)
      AND (@AiTaskFilterActive = 0 OR EXISTS (SELECT 1 FROM #AiTaskFilter f JOIN dbo.MR_Tasks taskProject ON taskProject.TaskId = f.TaskId WHERE taskProject.ProjectId = p.ProjectId))${filterByAssignees ? `
      AND (LEN(@assigneeSicils) = 0 OR EXISTS (SELECT 1 FROM dbo.MR_Tasks t_asg JOIN dbo.MR_TaskAssignees ta_asg ON ta_asg.TaskId = t_asg.TaskId JOIN #AiAssigneeFilter af_asg ON af_asg.Sicil = ta_asg.Sicil WHERE t_asg.ProjectId = p.ProjectId AND (@cutOffUtc IS NULL OR t_asg.CreatedAt IS NULL OR t_asg.CreatedAt <= @cutOffUtc)))` : ''}
      AND (@sourceFilter = 'all' OR (@sourceFilter = 'corporate' AND p.SourceType = 'CORPORATE') OR (@sourceFilter = 'manual' AND COALESCE(p.SourceType, 'MANUAL') <> 'CORPORATE'));
  END
  IF (SELECT COUNT(*) FROM #AiScopeProjects) >= @analysisMaxRows
  ${RESULT_TOO_LARGE}
`;
const SCOPE_PROJECTS = scopeProjects();

/**
 * Kişisel kapsam kimlikleri yalnızca görev okuyan sorgularda, bir kez ve
 * anahtarlı tabloya yazılır; üyelik denetimleri satır başına yeniden bölmez.
 */
const SCOPE_TASK_IDS = `
  IF NOT EXISTS (SELECT 1 FROM #AiScopeTaskIds)
    INSERT #AiScopeTaskIds(TaskId)
    SELECT DISTINCT TRY_CONVERT(uniqueidentifier, LTRIM(RTRIM(value)))
    FROM STRING_SPLIT(@scopeTasks, ',')
    WHERE @isAdmin = 0 AND TRY_CONVERT(uniqueidentifier, LTRIM(RTRIM(value))) IS NOT NULL;
`;

/**
 * Görünür görevler: FULL ve READ projelerinde projenin bütün görevleri,
 * kısmi projede yalnızca kişisel kapsamdaki görevler. `IdentityBase`, anlık
 * görüntüdeki kimlik görünürlüğü tabanıdır (FULL/READ ya da görevi oluşturan).
 * Görev süzgeci verildiğinde yalnızca o görevler değerlendirilir.
 */
const visibleTasks = (predicate = '1 = 1') => `${SCOPE_TASK_IDS}
  -- Görev kapsamı yalnızca görev okuyan sorgularda oluşturulur.
  INSERT #AiScopeTasks(TaskId)
  SELECT TOP (@analysisMaxRows) t.TaskId
  FROM #AiScopeTaskIds token
  JOIN dbo.MR_Tasks t ON t.TaskId = token.TaskId
  JOIN #AiScopeProjects v ON v.ProjectId = t.ProjectId AND v.AccessLevel = 'PARTIAL' AND v.HasReadGrant = 0
  WHERE (${predicate}) AND (@AiTaskFilterActive = 0
    OR EXISTS (SELECT 1 FROM #AiTaskFilter f WHERE f.TaskId = t.TaskId)
    OR EXISTS (SELECT 1 FROM #AiTaskFilter f JOIN dbo.MR_Tasks child ON child.TaskId = f.TaskId WHERE child.RecurrenceParentTaskId = t.TaskId));
  IF (SELECT COUNT(*) FROM #AiScopeTasks) >= @analysisMaxRows
  ${RESULT_TOO_LARGE}

  IF @AiTaskFilterActive = 1
    INSERT #AiTasks(TaskId, ProjectId, AccessLevel, IdentityBase)
    SELECT TOP (@analysisMaxRows) t.TaskId, t.ProjectId, v.AccessLevel, 1
    FROM #AiTaskFilter f
    JOIN dbo.MR_Tasks t ON t.TaskId = f.TaskId
    JOIN #AiScopeProjects v ON v.ProjectId = t.ProjectId
    WHERE (v.AccessLevel = 'FULL' OR v.HasReadGrant = 1) AND (${predicate});
  ELSE
    INSERT #AiTasks(TaskId, ProjectId, AccessLevel, IdentityBase)
    SELECT TOP (@analysisMaxRows) t.TaskId, t.ProjectId, v.AccessLevel, 1
    FROM #AiScopeProjects v
    JOIN dbo.MR_Tasks t ON t.ProjectId = v.ProjectId
    WHERE (v.AccessLevel = 'FULL' OR v.HasReadGrant = 1) AND (${predicate});
  IF (SELECT COUNT(*) FROM #AiTasks) >= @analysisMaxRows
  ${RESULT_TOO_LARGE}

  DECLARE @AiRemainingRows int = @analysisMaxRows - (SELECT COUNT(*) FROM #AiTasks);
  INSERT #AiTasks(TaskId, ProjectId, AccessLevel, IdentityBase)
  SELECT TOP (@AiRemainingRows) t.TaskId, t.ProjectId, 'PARTIAL', CASE WHEN t.CreatedBySicil = @sicil THEN 1 ELSE 0 END
  FROM #AiScopeTasks scopedTask
  JOIN dbo.MR_Tasks t ON t.TaskId = scopedTask.TaskId
  JOIN #AiScopeProjects v ON v.ProjectId = t.ProjectId AND v.AccessLevel = 'PARTIAL' AND v.HasReadGrant = 0
  WHERE (${predicate}) AND (@AiTaskFilterActive = 0 OR EXISTS (SELECT 1 FROM #AiTaskFilter f WHERE f.TaskId = t.TaskId));
  IF (SELECT COUNT(*) FROM #AiTasks) >= @analysisMaxRows
  ${RESULT_TOO_LARGE}
`;

/** Görünebilir sorumluluk ilişkileri sınırlıdır; görev başına tek toplam üretilir. */
const ASSIGNMENT_FACTS = `
  DROP TABLE IF EXISTS #AiAssignments, #AiResolvedPeople, #AiAssignmentFacts;
  SELECT TOP (@analysisAssignmentRows) ta.TaskId, ta.Sicil
  INTO #AiAssignments
  FROM #AiTasks visible
  JOIN dbo.MR_TaskAssignees ta ON ta.TaskId = visible.TaskId
  WHERE visible.IdentityBase = 1 OR ta.Sicil = @sicil
    OR EXISTS (SELECT 1 FROM dbo.MR_V_ExecutiveScope es WHERE es.ManagerSicil = @sicil AND es.EmployeeSicil = ta.Sicil)
    OR EXISTS (SELECT 1 FROM dbo.MR_TaskAssignees ownAssignment WHERE ownAssignment.TaskId = ta.TaskId AND ownAssignment.Sicil = @sicil);
  IF (SELECT COUNT(*) FROM #AiAssignments) >= @analysisAssignmentRows
  ${RESULT_TOO_LARGE}
  CREATE UNIQUE CLUSTERED INDEX IX_AiAssignments ON #AiAssignments(TaskId, Sicil);
  SELECT DISTINCT pd.Sicil INTO #AiResolvedPeople
  FROM dbo.MR_V_PeopleDirectory pd
  JOIN (SELECT DISTINCT Sicil FROM #AiAssignments) assigned ON assigned.Sicil = pd.Sicil;
  SELECT a.TaskId,
    MAX(CASE WHEN a.Sicil = @sicil THEN 1 ELSE 0 END) AS IsOwnAssignee,
    COUNT(CASE WHEN permitted.IdentityVisible = 1 THEN 1 END) AS DisclosedAssigneeCount,
    COUNT(CASE WHEN permitted.IdentityVisible = 1 THEN resolved.Sicil END) AS ResolvedAssigneeCount
  INTO #AiAssignmentFacts
  FROM #AiAssignments a
  JOIN #AiTasks visible ON visible.TaskId = a.TaskId
  LEFT JOIN #AiResolvedPeople resolved ON resolved.Sicil = a.Sicil
  OUTER APPLY (SELECT CASE WHEN visible.IdentityBase = 1 OR a.Sicil = @sicil OR EXISTS (
    SELECT 1 FROM dbo.MR_V_ExecutiveScope es WHERE es.ManagerSicil = @sicil AND es.EmployeeSicil = a.Sicil
  ) THEN 1 ELSE 0 END AS IdentityVisible) permitted
  GROUP BY a.TaskId;
`;

/**
 * Sorumlu satırları: kimlik görünürlüğü anlık görüntüyle aynıdır. Kimliği
 * kapalı eş sorumlu yalnızca kullanıcının KENDİSİNİN de sorumlu olduğu görevde
 * ADIYLA döner (Sicil'i dönmez); aksi hâlde hiç dönmez ve toplamları etkilemez.
 */
const LIVE_TEAM_MEMBER = `EXISTS (
      SELECT 1 FROM dbo.MR_V_ExecutiveScope es WHERE es.ManagerSicil = @sicil AND es.EmployeeSicil = a.Sicil
        AND (LEN(@teamLevel) = 0 OR es.ScopeType = @teamLevel))`;
/**
 * Aşama G: kadroyla okunan toplu işte (`@withRoster = 1`) ekip üyeliği kadronun anlık görüntüsüdür (#AiRosterStart); kadro ile
 * kişiye atfedilen görevler aynı üyelik kümesini kullanır. Kimlik görünürlüğü (IdentityVisible) yine canlı yönetim kapsamıdır.
 */
const ROSTER_TEAM_MEMBER = `((@withRoster = 1 AND EXISTS (SELECT 1 FROM #AiRosterStart r WHERE r.EmployeeSicil = a.Sicil))
      OR (@withRoster = 0 AND ${LIVE_TEAM_MEMBER}))`;

const assigneeRows = (teamMember) => `
  DROP TABLE IF EXISTS #AiAssignees, #AiDirectory;
  CREATE TABLE #AiAssignees(
    TaskId uniqueidentifier NOT NULL,
    Sicil int NOT NULL,
    IdentityVisible bit NOT NULL,
    PRIMARY KEY (TaskId, Sicil)
  );
  IF @withAssignees = 1
    INSERT #AiAssignees(TaskId, Sicil, IdentityVisible)
    SELECT ta.TaskId, ta.Sicil,
      CASE WHEN f.IdentityBase = 1 OR ta.Sicil = @sicil OR EXISTS (
        SELECT 1 FROM dbo.MR_V_ExecutiveScope es
        WHERE es.ManagerSicil = @sicil AND es.EmployeeSicil = ta.Sicil
      ) THEN 1 ELSE 0 END
    FROM #AiFacts f
    JOIN #AiAssignments ta ON ta.TaskId = f.TaskId;
  DELETE a FROM #AiAssignees a
  WHERE a.IdentityVisible = 0
    AND NOT EXISTS (SELECT 1 FROM #AiFacts f WHERE f.TaskId = a.TaskId AND f.IsOwnAssignee = 1);
  SELECT pd.Sicil, pd.DisplayName, pd.Unit, pd.Department, pd.Directorate
  INTO #AiDirectory
  FROM dbo.MR_V_PeopleDirectory pd
  WHERE EXISTS (SELECT 1 FROM #AiAssignees a WHERE a.Sicil = pd.Sicil);
  -- Aşama G: örgütsel birim (birim/bölüm/direktörlük) yalnızca kimliği açık sorumluda döner; gizli eş sorumlunun birimi açıklanmaz.
  -- Dizin görünümü kişi başına tek kayıttır: birim, bölüm ve direktörlük aynı kayıttan gelir (hiyerarşik yol tutarlıdır).
  SELECT a.TaskId,
    CASE WHEN a.IdentityVisible = 1 THEN a.Sicil ELSE NULL END AS Sicil,
    NULLIF(LTRIM(RTRIM(d.DirectoryName)), N'') AS DisplayName,
    a.IdentityVisible,
    CAST(CASE WHEN d.Sicil IS NULL THEN 0 ELSE 1 END AS bit) AS Resolved,
    CAST(CASE WHEN @assigneeMode = 'team' AND a.Sicil <> @sicil AND ${teamMember} THEN 1 ELSE 0 END AS bit) AS TeamMember,
    CASE WHEN a.IdentityVisible = 1 THEN NULLIF(LTRIM(RTRIM(d.DirectoryUnit)), N'') ELSE NULL END AS Unit,
    CASE WHEN a.IdentityVisible = 1 THEN NULLIF(LTRIM(RTRIM(d.DirectoryDepartment)), N'') ELSE NULL END AS Department,
    CASE WHEN a.IdentityVisible = 1 THEN NULLIF(LTRIM(RTRIM(d.DirectoryDirectorate)), N'') ELSE NULL END AS Directorate
  FROM #AiAssignees a
  LEFT JOIN (SELECT Sicil, MIN(DisplayName) AS DirectoryName, MIN(Unit) AS DirectoryUnit, MIN(Department) AS DirectoryDepartment, MIN(Directorate) AS DirectoryDirectorate
    FROM #AiDirectory GROUP BY Sicil) d ON d.Sicil = a.Sicil
  ORDER BY a.TaskId, a.Sicil;
`;
const ASSIGNEE_ROWS = assigneeRows(LIVE_TEAM_MEMBER);

/**
 * Ekip görevi: yönetim kapsamındaki (MR_V_ExecutiveScope, yönetici = kullanıcı) bir çalışana atanmış görev. Kapsam İK
 * ilişkisinden türetilir; kullanıcının kendisi ekip üyesi sayılmaz. Düzey (UNIT/DEPARTMENT/DIRECTORATE) verilirse yalnızca o
 * kurumsal düzeydeki yönetim ilişkisi. Görünürlük ayrıca anlık görüntü kuralıyla (#AiTasks) sınırlıdır.
 */
const TEAM_TASK = `EXISTS (SELECT 1 FROM dbo.MR_TaskAssignees member
        JOIN dbo.MR_V_ExecutiveScope es ON es.EmployeeSicil = member.Sicil
        WHERE member.TaskId = t.TaskId AND es.ManagerSicil = @sicil AND member.Sicil <> @sicil
          AND (LEN(@teamLevel) = 0 OR es.ScopeType = @teamLevel))`;
/**
 * Aşama G: kadroyla okunan toplu işte ekip görevi, kadronun anlık görüntüsündeki (#AiRosterStart) bir üyeye atanmış görevdir.
 * Böylece görev olguları ile kadro AYNI üyelik kümesini kullanır: üye toplu iş sırasında kapsamdan çıkıp dönse de görevleri
 * kadrodaki satırından düşmez. Kadro istenmeyen okumalar canlı ilişkiyi (TEAM_TASK) kullanır.
 */
const ROSTER_TEAM_TASK = `((@withRoster = 1 AND EXISTS (SELECT 1 FROM dbo.MR_TaskAssignees member
        JOIN #AiRosterStart r ON r.EmployeeSicil = member.Sicil WHERE member.TaskId = t.TaskId))
      OR (@withRoster = 0 AND ${TEAM_TASK}))`;

/**
 * Aşama G — ekip kadrosu (yalnızca `@withRoster = 1`, ekip süzgeciyle): yönetim kapsamındaki (MR_V_ExecutiveScope, yönetici =
 * kullanıcı, kullanıcının kendisi hariç) çalışanların Sicil ve dizin adı; düzey verilirse yalnızca o kurumsal düzey. Görev
 * okuması sıfır açık işli üyeleri göstermez: iş yükü dağılımının bütün ekibi kapsadığı ancak kadro bilinirse söylenebilir.
 * Kadro, kullanıcının kendi yetki ilişkisidir (başka yöneticinin kapsamı okunmaz); satır sayısı sınırlıdır (`@rosterRows`
 * dolarsa kadro kesik sayılır). Aynı toplu işin ek sonuç kümesidir: ayrı SQL gidiş-dönüşü yoktur.
 *
 * Tutarlılık: toplu işin deyimleri ayrı ayrı (READ COMMITTED) okunur. Kadro, görev olgularından ÖNCE bir kez anlık görüntü
 * olarak alınır (#AiRosterStart); kadroyla okunan toplu işte görevin ekibe dahil edilmesi (ROSTER_TEAM_TASK) ve sorumlunun ekip
 * üyesi sayılması (ROSTER_TEAM_MEMBER) da bu anlık görüntüyle yapılır. Böylece üyelik toplu iş sırasında değişip eski hâline
 * dönse bile kadro ile görev sayıları aynı üyelik kümesini gösterir. Anlık görüntü sonda güncel üyelikle karşılaştırılır; fark
 * varsa `MembershipChanged = 1` döner ve kadro kesik sayılır. Sorumlunun kimlik görünürlüğü canlı kalır: üye o anda kapsam
 * dışındaysa ataması çözülemez ve dağılım eksik işaretlenir (kapalı ret). Kilit ya da yalıtım düzeyi değişmez; bu bir anlık
 * görüntü yalıtımı (SNAPSHOT) güvencesi değildir.
 */
const TEAM_ROSTER_START = `
  DROP TABLE IF EXISTS #AiRosterStart;
  SELECT es.EmployeeSicil INTO #AiRosterStart
  FROM dbo.MR_V_ExecutiveScope es
  WHERE @withRoster = 1 AND @assigneeMode = 'team' AND es.ManagerSicil = @sicil AND es.EmployeeSicil <> @sicil
    AND (LEN(@teamLevel) = 0 OR es.ScopeType = @teamLevel)
    AND (LEN(@assigneeSicils) = 0 OR EXISTS (SELECT 1 FROM #AiAssigneeFilter af WHERE af.Sicil = es.EmployeeSicil))
  GROUP BY es.EmployeeSicil;
`;

// Toplu işin sonundaki canlı üyelik TEK deyimle bir kez okunur (#AiRosterEnd); iki yönlü karşılaştırma bu tek okumaya karşıdır.
// Kilitli READ COMMITTED altında iki ayrı canlı okuma arasında katılan üye her iki karşılaştırmadan da kaçabilirdi.
const TEAM_ROSTER = `
  DROP TABLE IF EXISTS #AiRosterEnd;
  SELECT es.EmployeeSicil INTO #AiRosterEnd
  FROM dbo.MR_V_ExecutiveScope es
  WHERE @withRoster = 1 AND @assigneeMode = 'team' AND es.ManagerSicil = @sicil AND es.EmployeeSicil <> @sicil
    AND (LEN(@teamLevel) = 0 OR es.ScopeType = @teamLevel)
    AND (LEN(@assigneeSicils) = 0 OR EXISTS (SELECT 1 FROM #AiAssigneeFilter af WHERE af.Sicil = es.EmployeeSicil))
  GROUP BY es.EmployeeSicil;
  IF @withRoster = 1 AND @assigneeMode = 'team'
  BEGIN
    DECLARE @rosterChanged bit = CASE WHEN EXISTS (
        SELECT EmployeeSicil FROM #AiRosterEnd
        EXCEPT SELECT EmployeeSicil FROM #AiRosterStart)
      OR EXISTS (
        SELECT EmployeeSicil FROM #AiRosterStart
        EXCEPT SELECT EmployeeSicil FROM #AiRosterEnd)
      -- Kadro üyesinin okunan bir göreve ataması kimliği açık atama olarak okunmadıysa (üyelik atama okumaları sırasında değişip
      -- geri döndü) görev sayıları kadroyla tutarlı değildir: kadro kesik sayılır, sıfır satır ve tamlık iddiası kurulmaz (kapalı ret).
      -- Denetim yalnızca kadronun kendi üyeleri içindir (yönetim kapsamı); kapsam dışı gizli eş sorumlu hakkında bilgi üretmez.
      OR EXISTS (
        SELECT 1 FROM #AiFacts f
        JOIN dbo.MR_TaskAssignees ta ON ta.TaskId = f.TaskId
        JOIN #AiRosterStart r ON r.EmployeeSicil = ta.Sicil
        WHERE NOT EXISTS (SELECT 1 FROM #AiAssignees a WHERE a.TaskId = ta.TaskId AND a.Sicil = ta.Sicil AND a.IdentityVisible = 1))
      THEN 1 ELSE 0 END;
    SELECT TOP (@rosterRows) r.EmployeeSicil AS Sicil, MIN(NULLIF(LTRIM(RTRIM(pd.DisplayName)), N'')) AS DisplayName, @rosterChanged AS MembershipChanged
    FROM #AiRosterStart r
    LEFT JOIN dbo.MR_V_PeopleDirectory pd ON pd.Sicil = r.EmployeeSicil
    GROUP BY r.EmployeeSicil
    ORDER BY r.EmployeeSicil;
  END
`;

const taskFactColumns = (teamTask, { conditionalDescription = false } = {}) => `
    t.TaskId, t.ProjectId, t.WbsId, t.Title, t.Keyword, t.Status, t.Priority, t.IsMilestone,
    t.PlannedStart, t.PlannedFinish, t.PlannedDurationDays, t.TargetFinish, t.ActualStart, t.ActualFinish,
    t.Progress, t.PlannedHours, t.ActualHours, CONVERT(varchar(40), t.Budget) AS Budget, CONVERT(varchar(40), t.Spent) AS Spent,
    t.RecurrenceRule, t.RecurrenceParentTaskId, t.RecurrenceOccurrenceDate,
    t.CreatedAt, t.UpdatedAt, visible.AccessLevel, visible.IdentityBase,
    ${conditionalDescription
    ? `CASE WHEN @includeHasDescription = 0 THEN CAST(NULL AS bit) WHEN ${DESCRIPTION_PRESENT_SQL} THEN CAST(1 AS bit) ELSE CAST(0 AS bit) END AS HasDescription,`
    : `CAST(CASE WHEN NOT (${DESCRIPTION_PRESENT_SQL}) THEN 0 ELSE 1 END AS bit) AS HasDescription,`}
    CAST(CASE WHEN t.CreatedBySicil = @sicil THEN 1 ELSE 0 END AS bit) AS IsCreator,
    CAST(COALESCE(assignment.IsOwnAssignee, 0) AS bit) AS IsOwnAssignee,
    COALESCE(assignment.DisclosedAssigneeCount, 0) AS DisclosedAssigneeCount,
    COALESCE(assignment.ResolvedAssigneeCount, 0) AS ResolvedAssigneeCount,
    CAST(CASE WHEN @assigneeMode = 'team' AND ${teamTask} THEN 1 ELSE 0 END AS bit) AS IsTeamTask`;
const TASK_FACT_COLUMNS = taskFactColumns(TEAM_TASK);

/**
 * Görev olguları: yetkili görev kümesi, yalnızca DARALTAN kaba süzgeçlerle
 * (proje, WBS düğümü, metin, açık görev, termin aralığı, oluşturan, sorumlu).
 * İnce süzgeçler, sıralama, sayfalama ve toplamlar sunucu kodunda belirlenimci
 * olarak hesaplanır. `@maxRows` sınırı aşılırsa araç "sonuç çok büyük" döner.
 * Kişi süzgeci yalnızca kimliği kullanıcıya AÇIK sorumluluklarla eşleşir:
 * gizli eş sorumlu süzgeç yoluyla da ortaya çıkarılamaz. "Sorumlusuz" yalnızca
 * bütün atamaları açıklanabilen (kimlik tabanı açık) görevde verilir.
 */
const TASK_ROW_FILTER = `(@wbsId IS NULL OR t.WbsId = @wbsId)
    AND (@seriesId IS NULL OR t.TaskId = @seriesId OR t.RecurrenceParentTaskId = @seriesId)
    AND (@recurringOnly = 0 OR t.RecurrenceRule IS NOT NULL OR t.RecurrenceParentTaskId IS NOT NULL)
    AND (LEN(@text) = 0 OR CHARINDEX(
      TRANSLATE(@text, N'İIı', N'iii') COLLATE Latin1_General_100_CI_AI,
      TRANSLATE(CONCAT(t.Title, N' ', COALESCE(t.Keyword, N'')), N'İIı', N'iii') COLLATE Latin1_General_100_CI_AI
    ) > 0)
    AND (@openOnly = 0 OR ${STATUS_SQL} <> 'done')
    AND (@completedSince IS NULL OR ${STATUS_SQL} <> 'done' OR t.ActualFinish IS NULL OR t.ActualFinish >= @completedSince)
    AND (@targetFrom IS NULL OR t.TargetFinish >= @targetFrom)
    AND (@targetTo IS NULL OR t.TargetFinish <= @targetTo)
    AND (LEN(@statusCsv) = 0 OR EXISTS (
      SELECT 1 FROM STRING_SPLIT(@statusCsv, ',') requestedStatus
      WHERE (requestedStatus.value = 'done' AND ${STATUS_SQL} = 'done')
        OR (requestedStatus.value = 'in_progress' AND ${STATUS_SQL} = 'in_progress')
        OR (requestedStatus.value = 'todo' AND ${STATUS_SQL} NOT IN ('done', 'in_progress'))))
    AND (LEN(@priorityCsv) = 0 OR EXISTS (
      SELECT 1 FROM STRING_SPLIT(@priorityCsv, ',') requestedPriority
      WHERE requestedPriority.value = ${PRIORITY_SQL}))
    AND (@milestone IS NULL OR ISNULL(t.IsMilestone, 0) = @milestone)
    AND (@deadline IS NULL
      OR (@deadline = 'overdue' AND ${STATUS_SQL} <> 'done' AND t.TargetFinish < @today)
      OR (@deadline = 'due_today' AND ${STATUS_SQL} <> 'done' AND t.TargetFinish = @today)
      OR (@deadline = 'due_next_7_days' AND ${STATUS_SQL} <> 'done' AND t.TargetFinish BETWEEN @today AND DATEADD(day, 6, @today))
      OR (@deadline = 'due_next_30_days' AND ${STATUS_SQL} <> 'done' AND t.TargetFinish BETWEEN @today AND DATEADD(day, 29, @today))
      OR (@deadline = 'no_target_finish' AND ${STATUS_SQL} <> 'done' AND t.TargetFinish IS NULL))
    AND (@dateField IS NULL OR (@includeUndated = 1 AND t.ActualFinish IS NULL AND ${STATUS_SQL} = 'done') OR (
      (@dateField <> 'actualFinish' OR t.ActualFinish <= @today)
      AND (@dateFrom IS NULL OR CASE @dateField
        WHEN 'targetFinish' THEN t.TargetFinish
        WHEN 'calendarDate' THEN COALESCE(t.TargetFinish, t.PlannedFinish)
        WHEN 'plannedStart' THEN t.PlannedStart
        WHEN 'plannedFinish' THEN t.PlannedFinish
        WHEN 'actualStart' THEN t.ActualStart
        WHEN 'actualFinish' THEN t.ActualFinish
        WHEN 'createdAt' THEN CONVERT(date, t.CreatedAt AT TIME ZONE 'UTC' AT TIME ZONE 'Turkey Standard Time') END >= @dateFrom)
      AND (@dateTo IS NULL OR CASE @dateField
        WHEN 'targetFinish' THEN t.TargetFinish
        WHEN 'calendarDate' THEN COALESCE(t.TargetFinish, t.PlannedFinish)
        WHEN 'plannedStart' THEN t.PlannedStart
        WHEN 'plannedFinish' THEN t.PlannedFinish
        WHEN 'actualStart' THEN t.ActualStart
        WHEN 'actualFinish' THEN t.ActualFinish
        WHEN 'createdAt' THEN CONVERT(date, t.CreatedAt AT TIME ZONE 'UTC' AT TIME ZONE 'Turkey Standard Time') END <= @dateTo)
      AND CASE @dateField
        WHEN 'targetFinish' THEN t.TargetFinish
        WHEN 'calendarDate' THEN COALESCE(t.TargetFinish, t.PlannedFinish)
        WHEN 'plannedStart' THEN t.PlannedStart
        WHEN 'plannedFinish' THEN t.PlannedFinish
        WHEN 'actualStart' THEN t.ActualStart
        WHEN 'actualFinish' THEN t.ActualFinish
        WHEN 'createdAt' THEN CONVERT(date, t.CreatedAt AT TIME ZONE 'UTC' AT TIME ZONE 'Turkey Standard Time') END IS NOT NULL))
    AND (@cutOffUtc IS NULL OR t.CreatedAt IS NULL OR t.CreatedAt <= @cutOffUtc)
    AND (@createdAfterUtc IS NULL OR t.CreatedAt > @createdAfterUtc)
    AND (@hasDescription = 0 OR ${DESCRIPTION_PRESENT_SQL})
    AND (@createdByMe = 0 OR t.CreatedBySicil = @sicil)
    AND (LEN(@assigneeSicils) = 0 OR EXISTS (
      SELECT 1 FROM dbo.MR_TaskAssignees selectedMember
      JOIN #AiAssigneeFilter af ON af.Sicil = selectedMember.Sicil
      WHERE selectedMember.TaskId = t.TaskId
        AND (v.AccessLevel = 'FULL' OR v.HasReadGrant = 1 OR t.CreatedBySicil = @sicil OR selectedMember.Sicil = @sicil
          OR EXISTS (SELECT 1 FROM dbo.MR_V_ExecutiveScope es WHERE es.ManagerSicil = @sicil AND es.EmployeeSicil = selectedMember.Sicil))))
    AND (@assigneeMode = 'any'
      OR (@assigneeMode = 'me' AND EXISTS (SELECT 1 FROM dbo.MR_TaskAssignees own WHERE own.TaskId = t.TaskId AND own.Sicil = @sicil))
      OR (@assigneeMode = 'person' AND EXISTS (SELECT 1 FROM dbo.MR_TaskAssignees person
        WHERE person.TaskId = t.TaskId AND person.Sicil = @personSicil AND (v.AccessLevel = 'FULL' OR v.HasReadGrant = 1
          OR t.CreatedBySicil = @sicil OR person.Sicil = @sicil OR EXISTS (SELECT 1 FROM dbo.MR_V_ExecutiveScope es
            WHERE es.ManagerSicil = @sicil AND es.EmployeeSicil = person.Sicil))))
      OR (@assigneeMode = 'unassigned' AND (v.AccessLevel = 'FULL' OR v.HasReadGrant = 1 OR t.CreatedBySicil = @sicil)
        AND NOT EXISTS (SELECT 1 FROM dbo.MR_TaskAssignees person WHERE person.TaskId = t.TaskId))
      OR (@assigneeMode = 'team' AND ${ROSTER_TEAM_TASK}))`;

export const AI_TOOL_TASK_FACTS_SQL = `/* rota-ai-tool:task-facts */
  -- Ekip kapsamı İK ilişkisinden gelir: istenen düzeyde yönetilen çalışan yoksa nüfus yoktur; "0 görev" yerine kapalı ret.
  IF @assigneeMode = 'team' AND NOT EXISTS (SELECT 1 FROM dbo.MR_V_ExecutiveScope es
    WHERE es.ManagerSicil = @sicil AND es.EmployeeSicil <> @sicil AND (LEN(@teamLevel) = 0 OR es.ScopeType = @teamLevel))
    THROW 51002, 'AI_TOOL_SCOPE_UNAVAILABLE', 1;
  DROP TABLE IF EXISTS #AiAssigneeFilter;
  CREATE TABLE #AiAssigneeFilter(Sicil int NOT NULL PRIMARY KEY);
  IF LEN(@assigneeSicils) > 0
    INSERT #AiAssigneeFilter(Sicil)
    SELECT DISTINCT TRY_CONVERT(int, LTRIM(RTRIM(value)))
    FROM STRING_SPLIT(@assigneeSicils, ',')
    WHERE TRY_CONVERT(int, LTRIM(RTRIM(value))) > 0;
${TEAM_ROSTER_START}
${scopeProjects({ filterByAssignees: true })}
${visibleTasks(TASK_ROW_FILTER)}
${ASSIGNMENT_FACTS}
  DROP TABLE IF EXISTS #AiFacts;
  SELECT TOP (@maxRows) ${taskFactColumns(ROSTER_TEAM_TASK, { conditionalDescription: true })}
  INTO #AiFacts
  FROM #AiTasks visible
  JOIN dbo.MR_Tasks t ON t.TaskId = visible.TaskId
  LEFT JOIN #AiAssignmentFacts assignment ON assignment.TaskId = t.TaskId
  JOIN #AiScopeProjects v ON v.ProjectId = t.ProjectId
  WHERE ${TASK_ROW_FILTER}
    AND (@assigneeMode = 'any'
      OR (@assigneeMode = 'me' AND COALESCE(assignment.IsOwnAssignee, 0) = 1)
      OR (@assigneeMode = 'unassigned' AND visible.IdentityBase = 1 AND NOT EXISTS (SELECT 1 FROM dbo.MR_TaskAssignees assigned WHERE assigned.TaskId = t.TaskId))
      OR (@assigneeMode = 'person' AND EXISTS (
        SELECT 1 FROM dbo.MR_TaskAssignees person
        WHERE person.TaskId = t.TaskId AND person.Sicil = @personSicil
          AND (visible.IdentityBase = 1 OR person.Sicil = @sicil OR EXISTS (
            SELECT 1 FROM dbo.MR_V_ExecutiveScope es
            WHERE es.ManagerSicil = @sicil AND es.EmployeeSicil = person.Sicil))))
      OR (@assigneeMode = 'team' AND ${ROSTER_TEAM_TASK}))
  ORDER BY t.TaskId;

  -- Geçici tablodan sırasız okuma satır sırasını güvenceye almaz: sınırı aşan tek satır ve kanıt özeti her okumada aynı kalmalıdır.
  SELECT * FROM #AiFacts ORDER BY TaskId;

  SELECT p.ProjectId, p.ProjectName, p.ProjectCode, p.SourceType, v.AccessLevel, v.HasReadGrant, v.IsTaskScoped
  FROM #AiScopeProjects v
  JOIN dbo.MR_Projects p ON p.ProjectId = v.ProjectId
  WHERE @projectId IS NOT NULL OR EXISTS (SELECT 1 FROM #AiFacts f WHERE f.ProjectId = v.ProjectId)
  ORDER BY p.ProjectId;
${assigneeRows(ROSTER_TEAM_MEMBER)}
${TEAM_ROSTER}
  -- Veri kesiti verildiyse kesit sonrası kapsam içi silme olup olmadığı tek bit ile bildirilir (yetkisiz kayıt açıklanmaz).
  IF @cutOffUtc IS NOT NULL
  BEGIN
    DROP TABLE IF EXISTS #AiPostCutoffGrants;
    CREATE TABLE #AiPostCutoffGrants(ProjectId uniqueidentifier NOT NULL PRIMARY KEY);
    IF @isAdmin = 0 AND LEN(@scopeProjects) > 0
      INSERT #AiPostCutoffGrants(ProjectId)
      SELECT DISTINCT TRY_CONVERT(uniqueidentifier, LEFT(grants.value, 36))
      FROM STRING_SPLIT(@scopeProjects, ',') grants
      WHERE LEN(grants.value) = 40
        AND TRY_CONVERT(uniqueidentifier, LEFT(grants.value, 36)) IS NOT NULL
        AND (SUBSTRING(grants.value, 38, 1) = 'F' OR SUBSTRING(grants.value, 39, 1) = '1');

    SELECT CAST(CASE WHEN EXISTS (
      SELECT 1
      FROM dbo.MR_AuditLog d
      JOIN dbo.MR_Projects dp ON dp.ProjectId = d.ProjectId AND dp.IsActive = 1
      OUTER APPLY (
        SELECT
          MAX(CASE WHEN dj.[key] COLLATE Latin1_General_100_BIN2 = N'CreatedBySicil' AND dj.[type] IN (1, 2) THEN TRY_CONVERT(int, dj.[value]) END) AS CreatedBySicil,
          MAX(CASE WHEN dj.[key] COLLATE Latin1_General_100_BIN2 = N'assigneeIds' AND dj.[type] = 4 THEN dj.[value] END) AS AssigneeIdsArrayJson
        FROM OPENJSON(CASE WHEN ${IS_JSON_OBJECT_SQL('d.BeforeJson')} THEN d.BeforeJson END) dj
        WHERE dj.[key] COLLATE Latin1_General_100_BIN2 IN (N'CreatedBySicil', N'assigneeIds')
      ) dm
      WHERE d.EntityType = 'TASK'
        AND d.ActionCode = 'DELETE'
        AND d.OccurredAt > @cutOffUtc
        AND (@projectId IS NULL OR dp.ProjectId = @projectId)
        AND (LEN(@projectIds) = 0 OR EXISTS (SELECT 1 FROM #AiProjectFilter pf WHERE pf.ProjectId = dp.ProjectId))
        AND (
          @isAdmin = 1
          OR EXISTS (SELECT 1 FROM #AiPostCutoffGrants pg WHERE pg.ProjectId = dp.ProjectId)
          OR dm.CreatedBySicil = @sicil
          OR (dm.AssigneeIdsArrayJson IS NOT NULL AND EXISTS (
            SELECT 1 FROM OPENJSON(dm.AssigneeIdsArrayJson) member
            WHERE member.[type] IN (1, 2) AND (
              TRY_CONVERT(int, member.[value]) = @sicil
              OR EXISTS (SELECT 1 FROM dbo.MR_V_ExecutiveScope es WHERE es.ManagerSicil = @sicil AND es.EmployeeSicil = TRY_CONVERT(int, member.[value]))
            )
          ))
        )
        AND (LEN(@assigneeSicils) = 0 OR (dm.AssigneeIdsArrayJson IS NOT NULL AND EXISTS (
          SELECT 1 FROM OPENJSON(dm.AssigneeIdsArrayJson) member
          JOIN #AiAssigneeFilter af ON member.[type] IN (1, 2) AND af.Sicil = TRY_CONVERT(int, member.[value])
        )))
        AND CASE @assigneeMode
          WHEN 'any' THEN 1
          WHEN 'me' THEN CASE WHEN dm.AssigneeIdsArrayJson IS NOT NULL AND EXISTS (
            SELECT 1 FROM OPENJSON(dm.AssigneeIdsArrayJson) member WHERE member.[type] IN (1, 2) AND TRY_CONVERT(int, member.[value]) = @sicil
          ) THEN 1 ELSE 0 END
          WHEN 'person' THEN CASE WHEN dm.AssigneeIdsArrayJson IS NOT NULL AND EXISTS (
            SELECT 1 FROM OPENJSON(dm.AssigneeIdsArrayJson) member WHERE member.[type] IN (1, 2) AND TRY_CONVERT(int, member.[value]) = @personSicil
          ) THEN 1 ELSE 0 END
          WHEN 'team' THEN CASE WHEN dm.AssigneeIdsArrayJson IS NOT NULL AND EXISTS (
            SELECT 1 FROM OPENJSON(dm.AssigneeIdsArrayJson) member
            WHERE member.[type] IN (1, 2) AND (
              (@withRoster = 1 AND EXISTS (SELECT 1 FROM #AiRosterStart r WHERE r.EmployeeSicil = TRY_CONVERT(int, member.[value])))
              OR (@withRoster = 0 AND EXISTS (
                SELECT 1 FROM dbo.MR_V_ExecutiveScope es
                WHERE es.ManagerSicil = @sicil AND es.EmployeeSicil = TRY_CONVERT(int, member.[value])
                  AND es.EmployeeSicil <> @sicil AND (LEN(@teamLevel) = 0 OR es.ScopeType = @teamLevel)
              ))
            )
          ) THEN 1 ELSE 0 END
          ELSE 0
        END = 1
    ) THEN 1 ELSE 0 END AS bit) AS HasPostCutoffDeletion,
    CAST(CASE WHEN ((@projectId IS NOT NULL OR LEN(@projectIds) > 0) AND EXISTS (
      SELECT 1
      FROM dbo.MR_AuditLog m
      OUTER APPLY (
        SELECT
          MAX(CASE WHEN mj.[key] COLLATE Latin1_General_100_BIN2 IN (N'ProjectId', N'projectId') AND mj.[type] = 1 THEN TRY_CONVERT(uniqueidentifier, mj.[value]) END) AS BeforeProjectId
        FROM OPENJSON(CASE WHEN ${IS_JSON_OBJECT_SQL('m.BeforeJson')} THEN m.BeforeJson END) mj
        WHERE mj.[key] COLLATE Latin1_General_100_BIN2 IN (N'ProjectId', N'projectId')
      ) bm
      JOIN dbo.MR_Projects bp ON bp.ProjectId = bm.BeforeProjectId AND bp.IsActive = 1
      WHERE m.EntityType = 'TASK'
        AND m.ActionCode = 'UPDATE'
        AND m.OccurredAt > @cutOffUtc
        AND bm.BeforeProjectId IS NOT NULL
        AND bm.BeforeProjectId <> m.ProjectId
        AND ((@projectId IS NOT NULL AND bp.ProjectId = @projectId)
          OR (LEN(@projectIds) > 0 AND EXISTS (SELECT 1 FROM #AiProjectFilter pf WHERE pf.ProjectId = bp.ProjectId)))
        AND NOT EXISTS (SELECT 1 FROM #AiFacts f WHERE f.TaskId = TRY_CONVERT(uniqueidentifier, m.EntityId))
        AND NOT EXISTS (SELECT 1 FROM dbo.MR_Tasks t_chk WHERE t_chk.TaskId = TRY_CONVERT(uniqueidentifier, m.EntityId) AND t_chk.CreatedAt > @cutOffUtc)
        AND (
          @isAdmin = 1
          OR EXISTS (SELECT 1 FROM #AiPostCutoffGrants pg WHERE pg.ProjectId = bp.ProjectId)
          OR EXISTS (SELECT 1 FROM #AiScopeTaskIds st WHERE st.TaskId = TRY_CONVERT(uniqueidentifier, m.EntityId))
        )
    )) OR ((@assigneeMode IN ('me', 'person', 'team') OR LEN(@assigneeSicils) > 0) AND EXISTS (
      SELECT 1
      FROM dbo.MR_AuditLog ma
      JOIN dbo.MR_Projects map ON map.ProjectId = ma.ProjectId AND map.IsActive = 1
      OUTER APPLY (
        SELECT
          MAX(CASE WHEN maj.[key] COLLATE Latin1_General_100_BIN2 = N'CreatedBySicil' AND maj.[type] IN (1, 2) THEN TRY_CONVERT(int, maj.[value]) END) AS CreatedBySicil,
          MAX(CASE WHEN maj.[key] COLLATE Latin1_General_100_BIN2 = N'assigneeIds' AND maj.[type] = 4 THEN maj.[value] END) AS AssigneeIdsArrayJson
        FROM OPENJSON(CASE WHEN ${IS_JSON_OBJECT_SQL('ma.BeforeJson')} THEN ma.BeforeJson END) maj
        WHERE maj.[key] COLLATE Latin1_General_100_BIN2 IN (N'CreatedBySicil', N'assigneeIds')
      ) am
      WHERE ma.EntityType = 'TASK'
        AND ma.ActionCode = 'UPDATE'
        AND ma.OccurredAt > @cutOffUtc
        AND am.AssigneeIdsArrayJson IS NOT NULL
        AND (@projectId IS NULL OR map.ProjectId = @projectId)
        AND (LEN(@projectIds) = 0 OR EXISTS (SELECT 1 FROM #AiProjectFilter pf WHERE pf.ProjectId = map.ProjectId))
        AND NOT EXISTS (SELECT 1 FROM #AiFacts f WHERE f.TaskId = TRY_CONVERT(uniqueidentifier, ma.EntityId))
        AND NOT EXISTS (SELECT 1 FROM dbo.MR_Tasks t_chk WHERE t_chk.TaskId = TRY_CONVERT(uniqueidentifier, ma.EntityId) AND t_chk.CreatedAt > @cutOffUtc)
        AND (
          @isAdmin = 1
          OR EXISTS (SELECT 1 FROM #AiPostCutoffGrants pg WHERE pg.ProjectId = map.ProjectId)
          OR EXISTS (SELECT 1 FROM #AiScopeTaskIds st WHERE st.TaskId = TRY_CONVERT(uniqueidentifier, ma.EntityId))
          OR am.CreatedBySicil = @sicil
          OR EXISTS (
            SELECT 1 FROM OPENJSON(am.AssigneeIdsArrayJson) member
            WHERE member.[type] IN (1, 2) AND (
              TRY_CONVERT(int, member.[value]) = @sicil
              OR EXISTS (SELECT 1 FROM dbo.MR_V_ExecutiveScope es WHERE es.ManagerSicil = @sicil AND es.EmployeeSicil = TRY_CONVERT(int, member.[value]))
            )
          )
        )
        AND (LEN(@assigneeSicils) = 0 OR EXISTS (
          SELECT 1 FROM OPENJSON(am.AssigneeIdsArrayJson) member
          JOIN #AiAssigneeFilter af ON member.[type] IN (1, 2) AND af.Sicil = TRY_CONVERT(int, member.[value])
        ))
        AND CASE @assigneeMode
          WHEN 'any' THEN 1
          WHEN 'me' THEN CASE WHEN EXISTS (
            SELECT 1 FROM OPENJSON(am.AssigneeIdsArrayJson) member WHERE member.[type] IN (1, 2) AND TRY_CONVERT(int, member.[value]) = @sicil
          ) THEN 1 ELSE 0 END
          WHEN 'person' THEN CASE WHEN EXISTS (
            SELECT 1 FROM OPENJSON(am.AssigneeIdsArrayJson) member WHERE member.[type] IN (1, 2) AND TRY_CONVERT(int, member.[value]) = @personSicil
          ) THEN 1 ELSE 0 END
          WHEN 'team' THEN CASE WHEN EXISTS (
            SELECT 1 FROM OPENJSON(am.AssigneeIdsArrayJson) member
            WHERE member.[type] IN (1, 2) AND (
              (@withRoster = 1 AND EXISTS (SELECT 1 FROM #AiRosterStart r WHERE r.EmployeeSicil = TRY_CONVERT(int, member.[value])))
              OR (@withRoster = 0 AND EXISTS (
                SELECT 1 FROM dbo.MR_V_ExecutiveScope es
                WHERE es.ManagerSicil = @sicil AND es.EmployeeSicil = TRY_CONVERT(int, member.[value])
                  AND es.EmployeeSicil <> @sicil AND (LEN(@teamLevel) = 0 OR es.ScopeType = @teamLevel)
              ))
            )
          ) THEN 1 ELSE 0 END
          ELSE 0
        END = 1
    )) THEN 1 ELSE 0 END AS bit) AS HasPostCutoffScopeMove;

    -- Anlık görüntü kesitine kadar canlı görevlerin yetkili tamamlama, yeniden açılma ve hedef bitiş değişim denetim zamanları.
    -- Zaman damgası ve AuditId çiftleri aynı denetim satırından (OccurredAt DESC, AuditId DESC) seçilir.
    ;WITH TaskTransitions AS (
      SELECT
        f.TaskId,
        a.OccurredAt,
        a.AuditId,
        statusCheck.IsCompletion,
        statusCheck.IsReopen,
        tf.IsTargetFinishChange,
        btf.BeforeTargetFinish,
        CASE WHEN a.ProjectId <> f.ProjectId THEN a.ProjectId END AS FormerProjectId,
        CASE WHEN statusCheck.IsReopen = 1
          THEN ROW_NUMBER() OVER (PARTITION BY f.TaskId, statusCheck.IsReopen ORDER BY a.OccurredAt DESC, a.AuditId DESC)
        END AS ReopenRank,
        CASE WHEN tf.IsTargetFinishChange = 1
          THEN ROW_NUMBER() OVER (PARTITION BY f.TaskId, tf.IsTargetFinishChange ORDER BY a.OccurredAt DESC, a.AuditId DESC)
        END AS TargetFinishRank
      FROM #AiFacts f
      JOIN dbo.MR_AuditLog a
        ON a.EntityType = 'TASK'
       AND a.ActionCode IN ('CREATE', 'UPDATE')
       AND a.OccurredAt <= @cutOffUtc
       AND TRY_CONVERT(uniqueidentifier, a.EntityId) = f.TaskId
      JOIN dbo.MR_Projects ap ON ap.ProjectId = a.ProjectId AND ap.IsActive = 1
      CROSS APPLY (
        SELECT
          ${SAFE_JSON_STATUS_SQL('a.BeforeJson')} AS BeforeStatus,
          ${SAFE_JSON_STATUS_SQL('a.AfterJson')} AS AfterStatus
      ) st
      OUTER APPLY (
        SELECT
          MAX(CASE WHEN bj.[key] COLLATE Latin1_General_100_BIN2 IN (N'TargetFinish', N'targetFinish') AND bj.[type] = 1 THEN LEFT(bj.[value], 10) END) AS BeforeTargetFinish,
          MAX(CASE WHEN bj.[key] COLLATE Latin1_General_100_BIN2 IN (N'TargetFinish', N'targetFinish') THEN 1 ELSE 0 END) AS HasBeforeTargetFinish
        FROM OPENJSON(CASE WHEN ${IS_JSON_OBJECT_SQL('a.BeforeJson')} THEN a.BeforeJson END) bj
        WHERE bj.[key] COLLATE Latin1_General_100_BIN2 IN (N'TargetFinish', N'targetFinish')
      ) btf
      OUTER APPLY (
        SELECT
          MAX(CASE WHEN aj.[key] COLLATE Latin1_General_100_BIN2 IN (N'TargetFinish', N'targetFinish') AND aj.[type] = 1 THEN LEFT(aj.[value], 10) END) AS AfterTargetFinish,
          MAX(CASE WHEN aj.[key] COLLATE Latin1_General_100_BIN2 IN (N'TargetFinish', N'targetFinish') THEN 1 ELSE 0 END) AS HasAfterTargetFinish
        FROM OPENJSON(CASE WHEN ${IS_JSON_OBJECT_SQL('a.AfterJson')} THEN a.AfterJson END) aj
        WHERE aj.[key] COLLATE Latin1_General_100_BIN2 IN (N'TargetFinish', N'targetFinish')
      ) atf
      CROSS APPLY (
        SELECT
          CASE
            WHEN a.ActionCode = 'UPDATE'
              AND (COALESCE(btf.HasBeforeTargetFinish, 0) = 1 OR COALESCE(atf.HasAfterTargetFinish, 0) = 1)
              AND COALESCE(btf.BeforeTargetFinish, N'') <> COALESCE(atf.AfterTargetFinish, N'')
            THEN 1 ELSE 0
          END AS IsTargetFinishChange
      ) tf
      CROSS APPLY (
        SELECT
          CASE
            WHEN st.AfterStatus IS NOT NULL
              AND st.AfterStatus COLLATE Latin1_General_100_BIN2 IN (${COMPLETED_AUDIT_STATUSES_SQL})
              AND (
                a.ActionCode = 'CREATE'
                OR (st.BeforeStatus IS NOT NULL AND st.BeforeStatus COLLATE Latin1_General_100_BIN2 NOT IN (${COMPLETED_AUDIT_STATUSES_SQL}))
              )
            THEN 1 ELSE 0
          END AS IsCompletion,
          CASE
            WHEN a.ActionCode = 'UPDATE'
              AND st.BeforeStatus IS NOT NULL
              AND st.BeforeStatus COLLATE Latin1_General_100_BIN2 IN (${COMPLETED_AUDIT_STATUSES_SQL})
              AND st.AfterStatus IS NOT NULL
              AND st.AfterStatus COLLATE Latin1_General_100_BIN2 NOT IN (${COMPLETED_AUDIT_STATUSES_SQL})
            THEN 1 ELSE 0
          END AS IsReopen
      ) statusCheck
      WHERE (statusCheck.IsCompletion = 1 OR statusCheck.IsReopen = 1 OR tf.IsTargetFinishChange = 1)
        AND (
          @isAdmin = 1
          OR a.ProjectId = f.ProjectId
          OR EXISTS (SELECT 1 FROM #AiPostCutoffGrants pg WHERE pg.ProjectId = a.ProjectId)
        )
    )
    SELECT
      TaskId,
      MAX(CASE WHEN IsCompletion = 1 THEN OccurredAt END) AS LastCompletedAuditAt,
      MAX(CASE WHEN ReopenRank = 1 THEN OccurredAt END) AS LastReopenAt,
      MAX(CASE WHEN ReopenRank = 1 THEN AuditId END) AS LastReopenAuditId,
      MAX(CASE WHEN TargetFinishRank = 1 THEN OccurredAt END) AS LastTargetFinishChangeAt,
      MAX(CASE WHEN TargetFinishRank = 1 THEN AuditId END) AS LastTargetFinishChangeAuditId,
      -- Hedef bitişin geçmişi: her değişikliğin anı (UTC) ve öncesindeki hedef; tarihsiz hedef boştur.
      STRING_AGG(CASE WHEN IsTargetFinishChange = 1
        THEN CONVERT(nvarchar(max), CONCAT(CONVERT(varchar(19), OccurredAt, 126), N'Z=', CONVERT(varchar(10), TRY_CONVERT(date, BeforeTargetFinish, 23), 23))) END, N';')
        WITHIN GROUP (ORDER BY OccurredAt, AuditId) AS TargetFinishHistory,
      -- Başka projedeyken de kaydı olan görevin bütün geçişleri: anı (UTC), sırası, eski projesi (kendi projesinde boş),
      -- türü (tamamlanma, açılma, hedef değişikliği) ve önceki hedefi.
      CASE WHEN COUNT(FormerProjectId) > 0 THEN STRING_AGG(CONVERT(nvarchar(max), CONCAT(CONVERT(varchar(27), OccurredAt, 126), N'Z=', AuditId, N'=', CONVERT(varchar(36), FormerProjectId),
        N'=', IsCompletion, IsReopen, IsTargetFinishChange, N'=', CONVERT(varchar(10), TRY_CONVERT(date, BeforeTargetFinish, 23), 23))), N';')
        WITHIN GROUP (ORDER BY OccurredAt, AuditId) END AS MovedTaskHistory
    FROM TaskTransitions
    GROUP BY TaskId
    ORDER BY TaskId;
    DROP TABLE #AiPostCutoffGrants;
  END
  DROP TABLE #AiAssignments, #AiResolvedPeople, #AiAssignmentFacts, #AiAssignees, #AiDirectory, #AiFacts, #AiTasks, #AiTaskFilter, #AiProjectFilter, #AiAssigneeFilter, #AiScopeTasks, #AiScopeTaskIds, #AiScopeProjects, #AiRosterStart, #AiRosterEnd;`;

/**
 * Kanıt nüfusunun güncel görünürlüğü: verilen görevlerden kullanıcının ŞU AN
 * görebildikleri ve güncel projeleri. Yalnızca kimlik döner; son yetki
 * denetimi ve kayıtlı yanıtın yeniden açılışı için hafif okumadır.
 */
export const AI_TOOL_TASK_VISIBILITY_SQL = `/* rota-ai-tool:task-visibility */
${SCOPE_PROJECTS}
${visibleTasks()}
  SELECT visible.TaskId, visible.ProjectId, visible.AccessLevel, visible.IdentityBase FROM #AiTasks visible;
  DROP TABLE #AiTasks, #AiTaskFilter, #AiProjectFilter, #AiScopeTasks, #AiScopeTaskIds, #AiScopeProjects;`;

/**
 * Aşama H — görev açıklamaları (yalnızca kullanıcının bu turda serbest metni açtığı ve aracın `description` alanını seçtiği
 * okumada): verilen görevlerden GÖRÜNÜR olanların açıklaması, sabit uzunlukla kesilmiş (bir fazla karakter kesikliği gösterir).
 * Görünürlük anlık görüntüyle aynı kuraldır; görünmeyen ya da açıklaması boş görev satır döndürmez. Okuma sayfa boyuyla sınırlıdır.
 */
export const AI_TOOL_TASK_NOTES_SQL = `/* rota-ai-tool:task-notes */
${SCOPE_PROJECTS}
${visibleTasks()}
  -- Alıntı ilk boşluk olmayan karakterden başlar: baştaki boşluklar 400 kod noktalık alıntıyı tüketmez (önceki karakterler BMP boşluklarıdır).
  SELECT visible.TaskId, SUBSTRING(t.Description COLLATE Latin1_General_100_CI_AS_SC, ${DESCRIPTION_TEXT_START_SQL}, 401) AS Description
  FROM #AiTasks visible JOIN dbo.MR_Tasks t ON t.TaskId = visible.TaskId
  WHERE ${DESCRIPTION_PRESENT_SQL};
  DROP TABLE #AiTasks, #AiTaskFilter, #AiProjectFilter, #AiScopeTasks, #AiScopeTaskIds, #AiScopeProjects;`;

/**
 * Tek görevin ayrıntısı. Görev görünür değilse hiçbir satır dönmez (var olmayan
 * görevle aynı sonuç). Oluşturan kimliği anlık görüntüdeki kuralla, bağımlılık
 * sayıları yalnızca FULL projede, seri şablonunun adı yalnızca şablon da
 * görünürse döner. İş dağılım zinciri, görünür görevin kendi düğümünden köke
 * kadardır (görünür görevin zinciri her kapsamda görünürdür).
 */
export const AI_TOOL_TASK_DETAIL_SQL = `/* rota-ai-tool:task-detail */
${SCOPE_PROJECTS}
${visibleTasks()}
${ASSIGNMENT_FACTS}
  DROP TABLE IF EXISTS #AiFacts;
  SELECT TOP (1) ${TASK_FACT_COLUMNS},
    t.CalendarId, t.RemainingDurationDays,
    LEFT(t.Description, 1600) AS Description,
    CASE WHEN LEN(t.Description) > 1600 THEN 1 ELSE 0 END AS DescriptionClipped,
    CASE WHEN visible.IdentityBase = 1
      OR EXISTS (SELECT 1 FROM dbo.MR_TaskAssignees own WHERE own.TaskId = t.TaskId AND own.Sicil = @sicil)
    THEN t.CreatedBySicil ELSE NULL END AS VisibleCreatedBySicil,
    CASE WHEN visible.AccessLevel = 'FULL' THEN (
      SELECT COUNT(*) FROM (SELECT TOP (@analysisMaxRows) 1 AS Present FROM dbo.MR_TaskDependencies d WHERE d.ProjectId = t.ProjectId AND d.TaskId = t.TaskId) bounded
    ) ELSE NULL END AS PredecessorCount,
    CASE WHEN visible.AccessLevel = 'FULL' THEN (
      SELECT COUNT(*) FROM (SELECT TOP (@analysisMaxRows) 1 AS Present FROM dbo.MR_TaskDependencies d WHERE d.ProjectId = t.ProjectId AND d.PredecessorTaskId = t.TaskId) bounded
    ) ELSE NULL END AS SuccessorCount,
    CASE WHEN t.RecurrenceParentTaskId IS NOT NULL AND (visible.AccessLevel = 'FULL' OR v.HasReadGrant = 1 OR EXISTS (
      SELECT 1 FROM #AiScopeTasks s WHERE s.TaskId = t.RecurrenceParentTaskId
    )) THEN parent.Title ELSE NULL END AS ParentTitle,
    p.ProjectName, p.ProjectCode, p.SourceType, v.HasReadGrant, v.IsTaskScoped,
    COALESCE(taskCalendar.Name, projectCalendar.Name, defaultCalendar.Name) AS CalendarName,
    CASE WHEN taskCalendar.CalendarId IS NOT NULL THEN 'task' WHEN projectCalendar.CalendarId IS NOT NULL THEN 'project' WHEN defaultCalendar.CalendarId IS NOT NULL THEN 'default' ELSE NULL END AS CalendarSource
  INTO #AiFacts
  FROM #AiTasks visible
  JOIN dbo.MR_Tasks t ON t.TaskId = visible.TaskId
  LEFT JOIN #AiAssignmentFacts assignment ON assignment.TaskId = t.TaskId
  JOIN #AiScopeProjects v ON v.ProjectId = t.ProjectId
  JOIN dbo.MR_Projects p ON p.ProjectId = t.ProjectId
  LEFT JOIN dbo.MR_Tasks parent ON parent.TaskId = t.RecurrenceParentTaskId AND parent.ProjectId = t.ProjectId
  LEFT JOIN dbo.MR_Calendars taskCalendar ON taskCalendar.CalendarId = t.CalendarId AND taskCalendar.IsActive = 1
  LEFT JOIN dbo.MR_Calendars projectCalendar ON projectCalendar.CalendarId = p.CalendarId AND projectCalendar.IsActive = 1
  OUTER APPLY (SELECT TOP (1) c.CalendarId, c.Name FROM dbo.MR_Calendars c WHERE c.IsDefault = 1 AND c.IsActive = 1 ORDER BY c.CalendarId) defaultCalendar;

  SELECT f.*, NULLIF(LTRIM(RTRIM(creator.DisplayName)), N'') AS CreatedByName
  FROM #AiFacts f
  LEFT JOIN dbo.MR_V_PeopleDirectory creator ON creator.Sicil = f.VisibleCreatedBySicil;

  ;WITH chain AS (
    SELECT w.WbsId, w.ParentWbsId, w.ProjectId, w.Code, w.Name, 0 AS Depth, CAST(CONCAT('|', CONVERT(varchar(36), w.WbsId), '|') AS varchar(max)) AS VisitedWbs
    FROM #AiFacts f
    JOIN dbo.MR_WBS w ON w.WbsId = f.WbsId AND w.ProjectId = f.ProjectId
    UNION ALL
    SELECT parentNode.WbsId, parentNode.ParentWbsId, parentNode.ProjectId, parentNode.Code, parentNode.Name, chain.Depth + 1, CAST(CONCAT(chain.VisitedWbs, CONVERT(varchar(36), parentNode.WbsId), '|') AS varchar(max))
    FROM dbo.MR_WBS parentNode
    JOIN chain ON chain.ParentWbsId = parentNode.WbsId AND chain.ProjectId = parentNode.ProjectId
    WHERE chain.Depth < 40 AND CHARINDEX(CONCAT('|', CONVERT(varchar(36), parentNode.WbsId), '|'), chain.VisitedWbs) = 0
  )
  SELECT WbsId, ParentWbsId, Code, Name, Depth,
    CASE WHEN ParentWbsId IS NOT NULL AND CHARINDEX(CONCAT('|', CONVERT(varchar(36), ParentWbsId), '|'), VisitedWbs) > 0 THEN 'cycle'
      WHEN ParentWbsId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dbo.MR_WBS parent WHERE parent.WbsId = chain.ParentWbsId AND parent.ProjectId = chain.ProjectId) THEN 'dangling'
      WHEN Depth = 40 AND ParentWbsId IS NOT NULL THEN 'depth' ELSE NULL END AS PathIssue
  FROM chain ORDER BY Depth DESC
  OPTION (MAXRECURSION 50);

${ASSIGNEE_ROWS}
  DROP TABLE #AiAssignments, #AiResolvedPeople, #AiAssignmentFacts, #AiAssignees, #AiDirectory, #AiFacts, #AiTasks, #AiTaskFilter, #AiProjectFilter, #AiScopeTasks, #AiScopeTaskIds, #AiScopeProjects;`;

/**
 * Yetkili projeler arasında ad ya da kod parçasıyla arama. Sıralama sabittir:
 * tam kod/ad eşleşmesi, başta eşleşme, sonra içerik eşleşmesi; eşitlikte ada ve
 * kimliğe göre. Lider adı yalnızca seçilen satırlar için çözülür.
 */
export const AI_TOOL_PROJECT_SEARCH_SQL = `/* rota-ai-tool:project-search */
${SCOPE_PROJECTS}
  DROP TABLE IF EXISTS #AiProjectMatches;
  SELECT p.ProjectId, p.ProjectName, p.ProjectCode, p.SourceType, p.LeadSicil,
    v.AccessLevel, v.HasReadGrant, v.IsTaskScoped,
    CASE
      WHEN UPPER(COALESCE(p.ProjectCode, N'')) = UPPER(@text) THEN 0
      WHEN p.ProjectName COLLATE Turkish_100_CI_AI = @text THEN 0
      WHEN CHARINDEX(@text, p.ProjectName COLLATE Turkish_100_CI_AI) = 1
        OR CHARINDEX(@text, COALESCE(p.ProjectCode, N'') COLLATE Turkish_100_CI_AI) = 1 THEN 1
      ELSE 2
    END AS MatchRank
  INTO #AiProjectMatches
  FROM #AiScopeProjects v
  JOIN dbo.MR_Projects p ON p.ProjectId = v.ProjectId
  WHERE (LEN(@text) = 0 AND (@projectId IS NOT NULL OR LEN(@projectIds) > 0))
    OR CHARINDEX(@text, CONCAT(COALESCE(p.ProjectCode, N''), N' ', p.ProjectName) COLLATE Turkish_100_CI_AI) > 0;

  SELECT COUNT(*) AS Total, COUNT(CASE WHEN MatchRank = 0 THEN 1 END) AS ExactCount FROM #AiProjectMatches;

  SELECT TOP (@limit) m.*, NULLIF(LTRIM(RTRIM(lead.DisplayName)), N'') AS LeadName
  FROM (SELECT TOP (@limit) * FROM #AiProjectMatches ORDER BY MatchRank, ProjectName, ProjectId) m
  LEFT JOIN dbo.MR_V_PeopleDirectory lead ON lead.Sicil = m.LeadSicil
  ORDER BY m.MatchRank, m.ProjectName, m.ProjectId;

  SELECT ProjectId FROM #AiProjectMatches;
  DROP TABLE #AiProjectMatches, #AiTasks, #AiTaskFilter, #AiProjectFilter, #AiScopeTasks, #AiScopeTaskIds, #AiScopeProjects;`;

// Sayımlar ve kart üyeliği, aynı sorguda yakalanan sınırlı görev görüntüsünü paylaşır.
const PROJECT_TASK_SNAPSHOT = `
  DROP TABLE IF EXISTS #AiProjectTaskSnapshot;
  SELECT visible.TaskId, visible.ProjectId, t.Status, t.TargetFinish, t.IsMilestone, t.UpdatedAt
  INTO #AiProjectTaskSnapshot
  FROM #AiTasks visible
  JOIN dbo.MR_Tasks t ON t.TaskId = visible.TaskId AND t.ProjectId = visible.ProjectId;
`;

/**
 * Proje başına görünür görev toplamları. Sayılar yalnızca görünür görevler
 * üzerindedir; kısmi projede proje bütününü temsil etmez (kapsam künyesi
 * bunu bildirir). Gecikme ölçüsü ürünün tek kuralıdır: tamamlanmamış ve
 * termini (TargetFinish) bugünden önce olan görev.
 */
export const AI_TOOL_PORTFOLIO_SQL = `/* rota-ai-tool:portfolio */
${SCOPE_PROJECTS}
${visibleTasks()}
${PROJECT_TASK_SNAPSHOT}
  SELECT v.ProjectId, p.ProjectName, p.ProjectCode, p.SourceType, p.LeadSicil, p.CalendarId,
    v.AccessLevel, v.HasReadGrant, v.IsTaskScoped,
    COUNT(t.TaskId) AS TaskCount,
    COALESCE(SUM(CASE WHEN ${STATUS_SQL} = 'done' THEN 1 ELSE 0 END), 0) AS DoneCount,
    COALESCE(SUM(CASE WHEN ${STATUS_SQL} = 'in_progress' THEN 1 ELSE 0 END), 0) AS InProgressCount,
    COALESCE(SUM(CASE WHEN t.TaskId IS NOT NULL AND ${STATUS_SQL} NOT IN ('done', 'in_progress') THEN 1 ELSE 0 END), 0) AS TodoCount,
    COALESCE(SUM(CASE WHEN ${STATUS_SQL} <> 'done' AND t.TargetFinish < @today THEN 1 ELSE 0 END), 0) AS OverdueCount,
    COALESCE(SUM(CASE WHEN ${STATUS_SQL} <> 'done' AND t.TargetFinish >= @today AND t.TargetFinish <= @soonEnd THEN 1 ELSE 0 END), 0) AS DueSoonCount,
    COALESCE(SUM(CASE WHEN t.TaskId IS NOT NULL AND ${STATUS_SQL} <> 'done' AND t.TargetFinish IS NULL THEN 1 ELSE 0 END), 0) AS NoTargetCount,
    COALESCE(SUM(CASE WHEN ${STATUS_SQL} <> 'done' AND t.IsMilestone = 1 THEN 1 ELSE 0 END), 0) AS OpenMilestoneCount,
    MIN(CASE WHEN ${STATUS_SQL} <> 'done' AND t.TargetFinish >= @today THEN t.TargetFinish END) AS NextTargetFinish,
    MAX(t.UpdatedAt) AS LastTaskUpdateAt
  FROM #AiScopeProjects v
  JOIN dbo.MR_Projects p ON p.ProjectId = v.ProjectId
  LEFT JOIN #AiProjectTaskSnapshot t ON t.ProjectId = v.ProjectId
  GROUP BY v.ProjectId, p.ProjectName, p.ProjectCode, p.SourceType, p.LeadSicil, p.CalendarId,
    v.AccessLevel, v.HasReadGrant, v.IsTaskScoped;
  SELECT TaskId, ProjectId, Status, TargetFinish, IsMilestone FROM #AiProjectTaskSnapshot;

  DROP TABLE #AiProjectTaskSnapshot, #AiTasks, #AiTaskFilter, #AiProjectFilter, #AiScopeTasks, #AiScopeTaskIds, #AiScopeProjects;`;

/**
 * Tek proje künyesi: proje satırı, etiketler, takvim ve lider adı, görünür
 * görev toplamları ve (yalnızca FULL projede) bağımlılık ile baz plan sayıları.
 */
export const AI_TOOL_PROJECT_DETAIL_SQL = `/* rota-ai-tool:project-detail */
${SCOPE_PROJECTS}
${visibleTasks()}
${PROJECT_TASK_SNAPSHOT}
  SELECT v.ProjectId, p.ProjectName, p.ProjectCode, p.SourceType, p.ProjectTypeName, p.LeadSicil, p.DataDate,
    v.AccessLevel, v.HasReadGrant, v.IsTaskScoped,
    NULLIF(LTRIM(RTRIM(lead.DisplayName)), N'') AS LeadName,
    COALESCE(projectCalendar.Name, defaultCalendar.Name) AS CalendarName,
    CASE WHEN v.AccessLevel = 'FULL' THEN (
      SELECT COUNT(*) FROM (SELECT TOP (@analysisMaxRows) 1 AS Present FROM dbo.MR_TaskDependencies d WHERE d.ProjectId = v.ProjectId) bounded
    ) ELSE NULL END AS DependencyCount,
    CASE WHEN v.AccessLevel = 'FULL' THEN (
      SELECT COUNT(*) FROM (SELECT TOP (@analysisMaxRows) 1 AS Present FROM dbo.MR_Baselines b WHERE b.ProjectId = v.ProjectId) bounded
    ) ELSE NULL END AS BaselineCount,
    CASE WHEN v.AccessLevel = 'FULL' OR v.HasReadGrant = 1 OR v.IsTaskScoped = 1 THEN (
      SELECT COUNT(*) FROM (SELECT TOP (@analysisMaxRows) 1 AS Present FROM dbo.MR_WBS w WHERE w.ProjectId = v.ProjectId) bounded
    ) ELSE NULL END AS WbsNodeCount
  FROM #AiScopeProjects v
  JOIN dbo.MR_Projects p ON p.ProjectId = v.ProjectId
  LEFT JOIN dbo.MR_V_PeopleDirectory lead ON lead.Sicil = p.LeadSicil
  LEFT JOIN dbo.MR_Calendars projectCalendar ON projectCalendar.CalendarId = p.CalendarId AND projectCalendar.IsActive = 1
  OUTER APPLY (
    SELECT TOP (1) c.Name FROM dbo.MR_Calendars c WHERE c.IsDefault = 1 AND c.IsActive = 1
  ) defaultCalendar
  WHERE v.ProjectId = @projectId;

  SELECT TOP (@analysisMaxRows) pt.TagName FROM dbo.MR_ProjectTags pt
  WHERE pt.ProjectId = @projectId AND EXISTS (SELECT 1 FROM #AiScopeProjects v WHERE v.ProjectId = pt.ProjectId)
  ORDER BY pt.SortOrder, pt.TagName;

  SELECT
    COUNT(t.TaskId) AS TaskCount,
    COALESCE(SUM(CASE WHEN ${STATUS_SQL} = 'done' THEN 1 ELSE 0 END), 0) AS DoneCount,
    COALESCE(SUM(CASE WHEN ${STATUS_SQL} = 'in_progress' THEN 1 ELSE 0 END), 0) AS InProgressCount,
    COALESCE(SUM(CASE WHEN ${STATUS_SQL} NOT IN ('done', 'in_progress') THEN 1 ELSE 0 END), 0) AS TodoCount,
    COALESCE(SUM(CASE WHEN ${STATUS_SQL} <> 'done' AND t.TargetFinish < @today THEN 1 ELSE 0 END), 0) AS OverdueCount,
    COALESCE(SUM(CASE WHEN ${STATUS_SQL} <> 'done' AND t.TargetFinish >= @today AND t.TargetFinish <= @soonEnd THEN 1 ELSE 0 END), 0) AS DueSoonCount,
    COALESCE(SUM(CASE WHEN ${STATUS_SQL} <> 'done' AND t.TargetFinish IS NULL THEN 1 ELSE 0 END), 0) AS NoTargetCount,
    COALESCE(SUM(CASE WHEN ${STATUS_SQL} <> 'done' AND t.IsMilestone = 1 THEN 1 ELSE 0 END), 0) AS OpenMilestoneCount,
    MIN(CASE WHEN ${STATUS_SQL} <> 'done' AND t.TargetFinish >= @today THEN t.TargetFinish END) AS NextTargetFinish,
    MAX(t.UpdatedAt) AS LastTaskUpdateAt
  FROM #AiProjectTaskSnapshot t;
  SELECT TaskId, ProjectId, Status, TargetFinish, IsMilestone FROM #AiProjectTaskSnapshot;

  DROP TABLE #AiProjectTaskSnapshot, #AiTasks, #AiTaskFilter, #AiProjectFilter, #AiScopeTasks, #AiScopeTaskIds, #AiScopeProjects;`;

export const AI_TOOL_WBS_SELECTOR_SQL = `/* rota-ai-tool:wbs-selector */
  DECLARE @selectedProjectId uniqueidentifier = (SELECT ProjectId FROM dbo.MR_WBS WHERE WbsId = @wbsId);
  IF @projectId IS NOT NULL AND @projectId <> @selectedProjectId SET @selectedProjectId = NULL;
  IF @wbsId IS NOT NULL SET @projectId = COALESCE(@selectedProjectId, '00000000-0000-0000-0000-000000000000');
${SCOPE_PROJECTS}
${SCOPE_TASK_IDS}
  ;WITH AllowedWbs AS (
    SELECT w.WbsId, w.ParentWbsId, CAST(CONCAT('|', CONVERT(varchar(36), w.WbsId), '|') AS varchar(max)) AS VisitedWbs
    FROM #AiScopeTaskIds permitted
    JOIN dbo.MR_Tasks t ON t.TaskId = permitted.TaskId AND t.ProjectId = @projectId
    JOIN dbo.MR_WBS w ON w.WbsId = t.WbsId AND w.ProjectId = t.ProjectId
    WHERE EXISTS (SELECT 1 FROM #AiScopeProjects v WHERE v.ProjectId = @projectId
      AND v.AccessLevel = 'PARTIAL' AND v.HasReadGrant = 0 AND v.IsTaskScoped = 0)
    UNION ALL
    SELECT parent.WbsId, parent.ParentWbsId, CAST(CONCAT(child.VisitedWbs, CONVERT(varchar(36), parent.WbsId), '|') AS varchar(max))
    FROM AllowedWbs child JOIN dbo.MR_WBS parent ON parent.WbsId = child.ParentWbsId AND parent.ProjectId = @projectId
    WHERE CHARINDEX(CONCAT('|', CONVERT(varchar(36), parent.WbsId), '|'), child.VisitedWbs) = 0
  )
  SELECT w.WbsId, w.ParentWbsId, w.ProjectId, w.Code, w.Name, p.ProjectName
  FROM dbo.MR_WBS w
  JOIN #AiScopeProjects v ON v.ProjectId = w.ProjectId
  JOIN dbo.MR_Projects p ON p.ProjectId = w.ProjectId
  WHERE w.WbsId IN (SELECT TRY_CONVERT(uniqueidentifier, value) FROM STRING_SPLIT(@wbsIds, ',')) AND (v.AccessLevel = 'FULL' OR v.HasReadGrant = 1 OR v.IsTaskScoped = 1
    OR EXISTS (SELECT 1 FROM AllowedWbs permitted WHERE permitted.WbsId = w.WbsId))
  OPTION (MAXRECURSION 201);
  DROP TABLE #AiTasks, #AiTaskFilter, #AiProjectFilter, #AiScopeTasks, #AiScopeTaskIds, #AiScopeProjects;`;

/**
 * İş dağılım ağacı. Görünürlük anlık görüntüyle aynıdır: FULL, READ ya da
 * kendi görev kapsamı → projenin kataloğu; yalnızca yönetim kapsamıyla
 * görünen projede → görünür görevlerin düğümleri ve ataları. Düğüm başına
 * görev sayıları yalnızca GÖRÜNÜR doğrudan görevler üzerindedir.
 */
export const AI_TOOL_WBS_SQL = `/* rota-ai-tool:wbs */
${SCOPE_PROJECTS}
  DROP TABLE IF EXISTS #AiWbsFocus;
  CREATE TABLE #AiWbsFocus(WbsId uniqueidentifier PRIMARY KEY);
${SCOPE_TASK_IDS}
  IF @wbsId IS NOT NULL
  BEGIN
    ;WITH AllowedWbs AS (
      SELECT w.WbsId, w.ParentWbsId, CAST(CONCAT('|', CONVERT(varchar(36), w.WbsId), '|') AS varchar(max)) AS VisitedWbs, 0 AS Depth
      FROM #AiScopeTaskIds permitted
      JOIN dbo.MR_Tasks t ON t.TaskId = permitted.TaskId AND t.ProjectId = @projectId
      JOIN dbo.MR_WBS w ON w.WbsId = t.WbsId AND w.ProjectId = t.ProjectId
      UNION ALL
      SELECT parent.WbsId, parent.ParentWbsId, CAST(CONCAT(child.VisitedWbs, CONVERT(varchar(36), parent.WbsId), '|') AS varchar(max)), child.Depth + 1
      FROM AllowedWbs child JOIN dbo.MR_WBS parent ON parent.WbsId = child.ParentWbsId AND parent.ProjectId = @projectId
      WHERE CHARINDEX(CONCAT('|', CONVERT(varchar(36), parent.WbsId), '|'), child.VisitedWbs) = 0
    ), Focus AS (
      SELECT w.WbsId, CAST(CONCAT('|', CONVERT(varchar(36), w.WbsId), '|') AS varchar(max)) AS VisitedWbs, 0 AS Depth
      FROM dbo.MR_WBS w WHERE w.WbsId = @wbsId AND w.ProjectId = @projectId
      UNION ALL
      SELECT child.WbsId, CAST(CONCAT(parent.VisitedWbs, CONVERT(varchar(36), child.WbsId), '|') AS varchar(max)), parent.Depth + 1
      FROM Focus parent JOIN dbo.MR_WBS child ON child.ParentWbsId = parent.WbsId AND child.ProjectId = @projectId
      WHERE CHARINDEX(CONCAT('|', CONVERT(varchar(36), child.WbsId), '|'), parent.VisitedWbs) = 0
    )
    INSERT #AiWbsFocus(WbsId)
    SELECT DISTINCT TOP (@analysisMaxRows) focus.WbsId FROM Focus focus
    WHERE EXISTS (SELECT 1 FROM #AiScopeProjects v WHERE v.ProjectId = @projectId
      AND (v.AccessLevel = 'FULL' OR v.HasReadGrant = 1 OR v.IsTaskScoped = 1))
      OR EXISTS (SELECT 1 FROM AllowedWbs permitted WHERE permitted.WbsId = focus.WbsId)
    OPTION (MAXRECURSION 201);
    IF (SELECT COUNT(*) FROM #AiWbsFocus) >= @analysisMaxRows
    ${RESULT_TOO_LARGE}
  END
${visibleTasks("@wbsId IS NULL OR EXISTS (SELECT 1 FROM #AiWbsFocus focus WHERE focus.WbsId = t.WbsId)")}
  DROP TABLE IF EXISTS #AiRequiredWbs;
  CREATE TABLE #AiRequiredWbs(WbsId uniqueidentifier NOT NULL PRIMARY KEY);
  IF EXISTS (
    SELECT 1 FROM #AiScopeProjects v
    WHERE v.ProjectId = @projectId AND v.AccessLevel = 'PARTIAL' AND v.HasReadGrant = 0 AND v.IsTaskScoped = 0
  )
  BEGIN
    ;WITH RequiredWbs AS (
      SELECT DISTINCT w.WbsId, w.ParentWbsId, w.ProjectId,
        CAST('|' + CONVERT(varchar(36), w.WbsId) + '|' AS varchar(max)) AS VisitedWbs
      FROM #AiTasks visible
      JOIN dbo.MR_Tasks t ON t.TaskId = visible.TaskId
      JOIN dbo.MR_WBS w ON w.WbsId = t.WbsId AND w.ProjectId = t.ProjectId
      WHERE visible.ProjectId = @projectId
      UNION ALL
      SELECT parentNode.WbsId, parentNode.ParentWbsId, parentNode.ProjectId,
        CAST(child.VisitedWbs + CONVERT(varchar(36), parentNode.WbsId) + '|' AS varchar(max)) AS VisitedWbs
      FROM dbo.MR_WBS parentNode
      JOIN RequiredWbs child ON child.ParentWbsId = parentNode.WbsId
      WHERE parentNode.ProjectId = child.ProjectId
        AND CHARINDEX('|' + CONVERT(varchar(36), parentNode.WbsId) + '|', child.VisitedWbs) = 0
    )
    INSERT #AiRequiredWbs(WbsId)
    SELECT DISTINCT WbsId FROM RequiredWbs
    OPTION (MAXRECURSION 1000);
  END

  SELECT TOP (@maxRows) w.WbsId, w.ParentWbsId, w.Code, w.Name, w.SortOrder, w.WbsLevel, w.SourceType, w.OutlineCode,
    CAST(CASE WHEN v.AccessLevel = 'FULL' OR v.HasReadGrant = 1 OR v.IsTaskScoped = 1 THEN 1 ELSE 0 END AS bit) AS CatalogVisible
  FROM dbo.MR_WBS w
  JOIN #AiScopeProjects v ON v.ProjectId = w.ProjectId
  WHERE w.ProjectId = @projectId
    AND (@wbsId IS NULL OR EXISTS (SELECT 1 FROM #AiWbsFocus focus WHERE focus.WbsId = w.WbsId))
    AND (v.AccessLevel = 'FULL' OR v.HasReadGrant = 1 OR v.IsTaskScoped = 1
      OR EXISTS (SELECT 1 FROM #AiRequiredWbs r WHERE r.WbsId = w.WbsId))
  ORDER BY w.ParentWbsId, w.SortOrder, w.Code, w.WbsId;

  DROP TABLE IF EXISTS #AiWbsTaskSnapshot;
  SELECT t.TaskId, t.ProjectId, t.WbsId, t.Status, t.TargetFinish
  INTO #AiWbsTaskSnapshot
  FROM #AiTasks visible JOIN dbo.MR_Tasks t ON t.TaskId = visible.TaskId AND t.ProjectId = visible.ProjectId
  WHERE visible.ProjectId = @projectId;

  SELECT t.WbsId,
    COUNT(*) AS TaskCount,
    SUM(CASE WHEN ${STATUS_SQL} = 'done' THEN 1 ELSE 0 END) AS DoneCount,
    SUM(CASE WHEN ${STATUS_SQL} <> 'done' AND t.TargetFinish < @today THEN 1 ELSE 0 END) AS OverdueCount
  FROM #AiWbsTaskSnapshot t
  GROUP BY t.WbsId;

  SELECT p.ProjectId, p.ProjectName, p.ProjectCode, v.AccessLevel, v.HasReadGrant, v.IsTaskScoped
  FROM #AiScopeProjects v JOIN dbo.MR_Projects p ON p.ProjectId = v.ProjectId
  WHERE v.ProjectId = @projectId;
  SELECT TaskId, ProjectId, WbsId, Status, TargetFinish FROM #AiWbsTaskSnapshot;

  DROP TABLE #AiWbsTaskSnapshot, #AiWbsFocus, #AiRequiredWbs, #AiTasks, #AiTaskFilter, #AiProjectFilter, #AiScopeTasks, #AiScopeTaskIds, #AiScopeProjects;`;

/**
 * Bağımlılık ilişkileri — yalnızca FULL projede (anlık görüntüyle aynı).
 * Kritik yol HESAPLANMAZ; yalnızca kayıtlı ilişkiler ve kapsama sayıları döner.
 */
export const AI_TOOL_DEPENDENCIES_SQL = `/* rota-ai-tool:dependencies */
${SCOPE_PROJECTS}
  IF @focusTaskId IS NULL
  BEGIN
${visibleTasks()}
  END
  DROP TABLE IF EXISTS #AiDependencies;
  SELECT TOP (@maxRows) d.TaskId, d.PredecessorTaskId, d.DependencyType, d.LagDays, d.LagValue, d.LagUnit
  INTO #AiDependencies
  FROM dbo.MR_TaskDependencies d
  JOIN #AiScopeProjects v ON v.ProjectId = d.ProjectId AND v.AccessLevel = 'FULL'
  WHERE d.ProjectId = @projectId
    AND (@focusTaskId IS NULL OR d.TaskId = @focusTaskId OR d.PredecessorTaskId = @focusTaskId)
  ORDER BY d.TaskId, d.PredecessorTaskId;

  SELECT * FROM #AiDependencies;

  SELECT t.TaskId, t.Title, t.Status, t.PlannedStart, t.PlannedFinish, t.TargetFinish, t.IsMilestone
  FROM dbo.MR_Tasks t
  JOIN #AiScopeProjects v ON v.ProjectId = t.ProjectId AND v.AccessLevel = 'FULL'
  WHERE t.ProjectId = @projectId
    AND ((@focusTaskId IS NULL AND EXISTS (SELECT 1 FROM #AiTasks visible WHERE visible.TaskId = t.TaskId))
      OR t.TaskId = @focusTaskId OR EXISTS (
      SELECT 1 FROM #AiDependencies d WHERE d.TaskId = t.TaskId OR d.PredecessorTaskId = t.TaskId));

  SELECT COUNT(*) AS TaskCount,
    COALESCE(SUM(CASE WHEN ${STATUS_SQL} <> 'done' THEN 1 ELSE 0 END), 0) AS OpenCount
  FROM dbo.MR_Tasks t
  JOIN #AiScopeProjects v ON v.ProjectId = t.ProjectId AND v.AccessLevel = 'FULL'
  WHERE @focusTaskId IS NULL AND t.ProjectId = @projectId
    AND EXISTS (SELECT 1 FROM #AiTasks visible WHERE visible.TaskId = t.TaskId);
  SELECT visible.TaskId, visible.ProjectId FROM #AiTasks visible;

  DROP TABLE #AiDependencies, #AiTasks, #AiTaskFilter, #AiProjectFilter, #AiScopeTasks, #AiScopeTaskIds, #AiScopeProjects;`;

/**
 * Baz plan karşılaştırması — yalnızca FULL projede. Anlık görüntü satırı
 * görevden DAHA UZUN yaşar: görevi silinmiş satır "baz planda var, artık yok"
 * olarak sayılır. Seçim: verilen baz plan, yoksa birincil, o da yoksa en yeni.
 */
export const AI_TOOL_BASELINE_SQL = `/* rota-ai-tool:baseline */
${SCOPE_PROJECTS}
  DECLARE @projectFull bit = CASE WHEN EXISTS (
    SELECT 1 FROM #AiScopeProjects v WHERE v.ProjectId = @projectId AND v.AccessLevel = 'FULL'
  ) THEN 1 ELSE 0 END;

  DECLARE @selectedBaseline uniqueidentifier = (
    SELECT TOP (1) b.BaselineId FROM dbo.MR_Baselines b
    WHERE @projectFull = 1 AND b.ProjectId = @projectId AND (@baselineId IS NULL OR b.BaselineId = @baselineId)
    ORDER BY b.IsPrimary DESC, b.CreatedAt DESC, b.BaselineId
  );

  SELECT TOP (10) b.BaselineId, b.Name, b.CreatedAt, b.IsPrimary,
    CASE WHEN snapshotStats.SnapshotRows >= @analysisMaxRows THEN NULL ELSE snapshotStats.SnapshotRows END AS SnapshotCount
  FROM dbo.MR_Baselines b
  OUTER APPLY (SELECT COUNT(*) AS SnapshotRows FROM (
    SELECT TOP (@analysisMaxRows) 1 AS Present FROM dbo.MR_TaskBaselineSnapshots s WHERE s.BaselineId = b.BaselineId
  ) bounded) snapshotStats
  WHERE @projectFull = 1 AND b.ProjectId = @projectId
  ORDER BY CASE WHEN b.BaselineId = @selectedBaseline THEN 0 ELSE 1 END,
    b.IsPrimary DESC, b.CreatedAt DESC, b.BaselineId;

  SELECT @projectFull AS ProjectFull, @selectedBaseline AS SelectedBaselineId,
    (SELECT COUNT(*) FROM (SELECT TOP (@analysisMaxRows) 1 AS Present FROM dbo.MR_Baselines b WHERE @projectFull = 1 AND b.ProjectId = @projectId) bounded) AS BaselineTotal;

  IF (SELECT COUNT(*) FROM (SELECT TOP (@analysisMaxRows) 1 AS Present
    FROM dbo.MR_TaskBaselineSnapshots s WHERE s.BaselineId = @selectedBaseline) bounded) >= @analysisMaxRows
  ${RESULT_TOO_LARGE}
  IF @selectedBaseline IS NOT NULL
  BEGIN
${visibleTasks()}

  SELECT TOP (@maxRows) s.TaskId, s.PlannedStart AS BaselineStart, s.PlannedFinish AS BaselineFinish,
    s.PlannedDurationDays AS BaselineDuration,
    CAST(CASE WHEN t.TaskId IS NULL THEN 0 ELSE 1 END AS bit) AS TaskExists,
    t.Title, t.Status, t.PlannedStart, t.PlannedFinish, t.TargetFinish, t.ActualFinish
  FROM dbo.MR_TaskBaselineSnapshots s
  LEFT JOIN dbo.MR_Tasks t ON t.TaskId = s.TaskId AND t.ProjectId = @projectId
  WHERE @selectedBaseline IS NOT NULL AND s.BaselineId = @selectedBaseline
  ORDER BY s.TaskId;

  SELECT t.TaskId, t.Title, t.Status, t.PlannedStart, t.PlannedFinish, t.TargetFinish
  FROM #AiTasks visible
  JOIN dbo.MR_Tasks t ON t.TaskId = visible.TaskId
  WHERE t.ProjectId = @projectId AND visible.AccessLevel = 'FULL'
    AND NOT EXISTS (
      SELECT 1 FROM dbo.MR_TaskBaselineSnapshots s
      WHERE s.BaselineId = @selectedBaseline AND s.TaskId = t.TaskId
    );
  SELECT visible.TaskId, visible.ProjectId FROM #AiTasks visible;

  END
  ELSE
  BEGIN
    SELECT CAST(NULL AS uniqueidentifier) AS TaskId WHERE 1 = 0;
    SELECT CAST(NULL AS uniqueidentifier) AS TaskId WHERE 1 = 0;
    SELECT CAST(NULL AS uniqueidentifier) AS TaskId, CAST(NULL AS uniqueidentifier) AS ProjectId WHERE 1 = 0;
  END

  DROP TABLE #AiTasks, #AiTaskFilter, #AiProjectFilter, #AiScopeTasks, #AiScopeTaskIds, #AiScopeProjects;`;

/**
 * Çalışma takvimi: projenin etkin takvimi (proje görünür olmalıdır), yoksa
 * varsayılan takvim; çalışma günleri ve aralıktaki tatiller.
 */
export const AI_TOOL_CALENDAR_SQL = `/* rota-ai-tool:calendar */
${SCOPE_PROJECTS}
  DECLARE @projectVisible bit = CASE WHEN @projectId IS NOT NULL AND EXISTS (
    SELECT 1 FROM #AiScopeProjects v WHERE v.ProjectId = @projectId
  ) THEN 1 ELSE 0 END;
  DECLARE @calendarId uniqueidentifier = NULL;
  IF @projectVisible = 1
    SELECT @calendarId = c.CalendarId
    FROM dbo.MR_Projects p
    JOIN dbo.MR_Calendars c ON c.CalendarId = p.CalendarId AND c.IsActive = 1
    WHERE p.ProjectId = @projectId;
  DECLARE @projectCalendarSelected bit = CASE WHEN @calendarId IS NULL THEN 0 ELSE 1 END;
  IF @calendarId IS NULL
    SELECT TOP (1) @calendarId = c.CalendarId FROM dbo.MR_Calendars c WHERE c.IsDefault = 1 AND c.IsActive = 1;

  SELECT @projectVisible AS ProjectVisible, @projectCalendarSelected AS ProjectCalendarSelected, c.CalendarId, c.Name, c.TimeZone, c.IsDefault
  FROM (SELECT 1 AS Anchor) anchor
  LEFT JOIN dbo.MR_Calendars c ON c.CalendarId = @calendarId;

  SELECT wd.Weekday FROM dbo.MR_CalendarWorkingDays wd WHERE wd.CalendarId = @calendarId ORDER BY wd.Weekday;

  SELECT h.HolidayDate, h.Name, h.ShortName
  FROM dbo.MR_CalendarHolidays h
  WHERE h.CalendarId = @calendarId AND h.HolidayDate >= @from AND h.HolidayDate <= @to
  ORDER BY h.HolidayDate;

  DROP TABLE #AiTasks, #AiTaskFilter, #AiProjectFilter, #AiScopeTasks, #AiScopeTaskIds, #AiScopeProjects;`;

/**
 * Kullanıcının KENDİ Outlook takvim aboneliklerinin Rota'daki teslim durumu.
 * Posta kutusu içeriği değildir; yalnızca görünür görevlerin abonelikleri
 * sayılır ve ayrıntılı döner; görünmeyen ya da silinmiş görevler açıklanmaz.
 */
export const AI_TOOL_OUTLOOK_SQL = `/* rota-ai-tool:outlook */
${SCOPE_PROJECTS}
${SCOPE_TASK_IDS}
  IF @AiTaskFilterActive = 0
    INSERT #AiTaskFilter(TaskId)
    SELECT TOP (@analysisMaxRows) s.TaskId FROM dbo.MR_TaskOutlookSubscriptions s
    JOIN dbo.MR_Tasks t ON t.TaskId = s.TaskId
    JOIN #AiScopeProjects v ON v.ProjectId = t.ProjectId
    WHERE s.UserSicil = @sicil AND s.IsActive = 1
      AND (v.AccessLevel = 'FULL' OR v.HasReadGrant = 1 OR EXISTS (
        SELECT 1 FROM #AiScopeTaskIds permitted WHERE permitted.TaskId = t.TaskId));
  IF (SELECT COUNT(*) FROM #AiTaskFilter) >= @analysisMaxRows
  ${RESULT_TOO_LARGE}
  SET @AiTaskFilterActive = 1;
${visibleTasks()}
  SELECT TOP (@maxRows) s.TaskId, t.ProjectId, t.Title, p.ProjectName, p.ProjectCode, t.TargetFinish, t.PlannedFinish, t.Status,
    s.PendingMethod, s.DeliveredSequence, s.DeliveredMethod, s.DeliveredDate, s.LastDeliveredAt,
    s.LastFailureCode, s.AttemptCount, s.CompletionSuspended, s.UpdatedAt
  FROM dbo.MR_TaskOutlookSubscriptions s
  JOIN #AiTasks visible ON visible.TaskId = s.TaskId
  JOIN dbo.MR_Tasks t ON t.TaskId = s.TaskId
  JOIN dbo.MR_Projects p ON p.ProjectId = t.ProjectId
  WHERE s.UserSicil = @sicil AND s.IsActive = 1
  ORDER BY COALESCE(t.TargetFinish, t.PlannedFinish), s.TaskId;

  DROP TABLE #AiTasks, #AiTaskFilter, #AiProjectFilter, #AiScopeTasks, #AiScopeTaskIds, #AiScopeProjects;`;

/**
 * Aşama 4I-A — Yönetici raporu görev notları (yalnızca rapor düzeyinde açık `notlar: dahil` rızasıyla çağrılır).
 * Sohbetin 400 karakterlik `AI_TOOL_TASK_NOTES_SQL` sorgusunu ve sınırını değiştirmez; görünür görevlerin
 * güncel açıklamasını proje bağı ve veri kesiti (`@cutOffUtc`) doğrulanarak en fazla 1600 kod noktası (+1 kesiklik
 * sınırı) ve tam metin özetiyle okur.
 */
export const AI_TOOL_REPORT_TASK_NOTES_SQL = `/* rota-ai-tool:report-task-notes */
${SCOPE_PROJECTS}
${visibleTasks()}
  SELECT TOP (@maxNoteRows) visible.TaskId, visible.ProjectId,
    SUBSTRING(trimmed.TrimmedSpan COLLATE Latin1_General_100_CI_AS_SC, 1, 1601) AS Description,
    CONVERT(varchar(64), HASHBYTES('SHA2_256', CAST(trimmed.TrimmedSpan AS nvarchar(max))), 2) AS DescriptionHash
  FROM #AiTasks visible
  JOIN dbo.MR_Tasks t ON t.TaskId = visible.TaskId AND t.ProjectId = visible.ProjectId
  CROSS APPLY (SELECT ${DESCRIPTION_TEXT_START_SQL} AS StartPos) span
  CROSS APPLY (SELECT CASE WHEN span.StartPos > 0 THEN ${TRIM_SPAN_EXPR('t.Description', 'span.StartPos')} ELSE N'' END AS TrimmedSpan) trimmed
  WHERE span.StartPos > 0
    AND (@cutOffUtc IS NULL OR t.UpdatedAt IS NULL OR t.UpdatedAt <= @cutOffUtc)
  ORDER BY visible.TaskId;

  -- Veri kesitinden sonra güncellendiği için açıklaması okunmayan görev kimlikleri (ham metin döndürülmez).
  SELECT visible.TaskId
  FROM #AiTasks visible
  JOIN dbo.MR_Tasks t ON t.TaskId = visible.TaskId AND t.ProjectId = visible.ProjectId
  WHERE @cutOffUtc IS NOT NULL AND t.UpdatedAt IS NOT NULL AND t.UpdatedAt > @cutOffUtc
  ORDER BY visible.TaskId;
  DROP TABLE #AiTasks, #AiTaskFilter, #AiProjectFilter, #AiScopeTasks, #AiScopeTaskIds, #AiScopeProjects;`;

/**
 * Aşama 4I-A — Yönetici raporu görev açıklaması denetim tarihçesi (yalnızca açık `notlar: dahil` rızasıyla çağrılır).
 *
 * Güvenlik ve veri bütünlüğü kuralları:
 *   - Yalnızca geçerli JSON nesnesi anlık görüntüleri ve metin (`type = 1`) açıklama alanları okunur;
 *     dizi, bozuk JSON veya yapısal nesne değerleri okunamayan sınır olarak işaretlenir.
 *   - `OPENJSON` tam `nvarchar(max)` değerini kırpmadan çıkarır; 8192 karakteri aşan açıklamalar kaybolmaz.
 *   - Baş ve sondaki tüm Unicode boşlukları temizlenmiş tam metin üzerinden 1601 kod noktalık alıntı,
 *     değişim süzgeci ve SHA-256 özeti hesaplanır; açıklamayı değiştirmeyen güncellemeler `TOP (@maxAuditRows)`
 *     sınırından ÖNCE elenir (yetkisiz proje geçişi süreklilik kesintisi metinsiz olarak korunur).
 *   - Taşınmış görevde `BeforeJson.ProjectId` yetkisiz veya pasif kaynak projeye aitse eski açıklama SQL
 *     katmanında gizlenir; yetkiliyse önceki proje kimliği (`BeforeProjectId`) korunur.
 */
export const AI_TOOL_REPORT_NOTE_AUDIT_SQL = `/* rota-ai-tool:report-note-audit */
${SCOPE_PROJECTS}
${visibleTasks()}
  SELECT TOP (@maxAuditRows)
    a.AuditId,
    a.OccurredAt,
    a.ActionCode,
    a.EntityId AS TaskId,
    a.ProjectId,
    CASE
      WHEN parsed.BeforeMalformed = 0 AND parsed.BeforeOriginUnauthorized = 0 THEN TRY_CONVERT(uniqueidentifier, b.SnapProjectId)
      ELSE NULL
    END AS BeforeProjectId,
    CASE
      WHEN parsed.BeforeMalformed = 1 OR parsed.BeforeOriginUnauthorized = 1 OR parsed.BeforeStart = 0 THEN NULL
      ELSE SUBSTRING(parsed.BeforeSpan COLLATE Latin1_General_100_CI_AS_SC, 1, 1601)
    END AS BeforeDescription,
    CASE
      WHEN parsed.AfterMalformed = 1 OR parsed.AfterRepeatsUnauthorizedOrigin = 1 OR parsed.AfterStart = 0 THEN NULL
      ELSE SUBSTRING(parsed.AfterSpan COLLATE Latin1_General_100_CI_AS_SC, 1, 1601)
    END AS AfterDescription,
    CASE
      WHEN parsed.BeforeMalformed = 1 OR parsed.BeforeOriginUnauthorized = 1 OR parsed.BeforeStart = 0 THEN NULL
      ELSE CONVERT(varchar(64), HASHBYTES('SHA2_256', CAST(parsed.BeforeSpan AS nvarchar(max))), 2)
    END AS BeforeDescHash,
    CASE
      WHEN parsed.AfterMalformed = 1 OR parsed.AfterRepeatsUnauthorizedOrigin = 1 OR parsed.AfterStart = 0 THEN NULL
      ELSE CONVERT(varchar(64), HASHBYTES('SHA2_256', CAST(parsed.AfterSpan AS nvarchar(max))), 2)
    END AS AfterDescHash,
    CAST(CASE WHEN parsed.BeforeMalformed = 0 AND parsed.BeforeOriginUnauthorized = 0 THEN 1 ELSE 0 END AS bit) AS BeforeReadable,
    CAST(CASE WHEN parsed.AfterMalformed = 0 AND parsed.AfterRepeatsUnauthorizedOrigin = 0 THEN 1 ELSE 0 END AS bit) AS AfterReadable,
    CAST(parsed.BeforeOriginUnauthorized AS bit) AS BeforeOriginUnauthorized,
    CAST(CASE WHEN parsed.BeforeMalformed = 1 OR parsed.AfterMalformed = 1 THEN 1 ELSE 0 END AS bit) AS SnapshotMalformed
  FROM dbo.MR_AuditLog a
  JOIN #AiTasks visible ON TRY_CONVERT(uniqueidentifier, a.EntityId) = visible.TaskId
  JOIN dbo.MR_Projects p ON p.ProjectId = a.ProjectId
  OUTER APPLY (
    SELECT
      MAX(CASE WHEN j.[key] COLLATE Latin1_General_100_BIN2 = N'Description' AND j.[type] = 1 THEN j.[value] END) AS DescUpper,
      MAX(CASE WHEN j.[key] COLLATE Latin1_General_100_BIN2 = N'description' AND j.[type] = 1 THEN j.[value] END) AS DescLower,
      MAX(CASE WHEN j.[key] COLLATE Latin1_General_100_BIN2 IN (N'Description', N'description') AND j.[type] NOT IN (0, 1) THEN 1 ELSE 0 END) AS DescInvalidType,
      MAX(CASE WHEN j.[key] COLLATE Latin1_General_100_BIN2 IN (N'ProjectId', N'projectId') AND j.[type] = 1 THEN j.[value] END) AS SnapProjectId
    FROM OPENJSON(CASE WHEN ${IS_JSON_OBJECT_SQL('a.BeforeJson')} THEN a.BeforeJson END) j
    WHERE j.[key] COLLATE Latin1_General_100_BIN2 IN (N'Description', N'description', N'ProjectId', N'projectId')
  ) b
  OUTER APPLY (
    SELECT
      MAX(CASE WHEN j.[key] COLLATE Latin1_General_100_BIN2 = N'Description' AND j.[type] = 1 THEN j.[value] END) AS DescUpper,
      MAX(CASE WHEN j.[key] COLLATE Latin1_General_100_BIN2 = N'description' AND j.[type] = 1 THEN j.[value] END) AS DescLower,
      MAX(CASE WHEN j.[key] COLLATE Latin1_General_100_BIN2 IN (N'Description', N'description') AND j.[type] NOT IN (0, 1) THEN 1 ELSE 0 END) AS DescInvalidType
    FROM OPENJSON(CASE WHEN ${IS_JSON_OBJECT_SQL('a.AfterJson')} THEN a.AfterJson END) j
    WHERE j.[key] COLLATE Latin1_General_100_BIN2 IN (N'Description', N'description')
  ) af
  CROSS APPLY (
    SELECT
      CASE WHEN (a.BeforeJson IS NOT NULL AND NOT ${IS_JSON_OBJECT_SQL('a.BeforeJson')}) OR COALESCE(b.DescInvalidType, 0) = 1 THEN 1 ELSE 0 END AS BeforeMalformed,
      CASE WHEN (a.AfterJson IS NOT NULL AND NOT ${IS_JSON_OBJECT_SQL('a.AfterJson')}) OR COALESCE(af.DescInvalidType, 0) = 1 THEN 1 ELSE 0 END AS AfterMalformed,
      COALESCE(b.DescUpper, b.DescLower) AS BeforeRaw,
      COALESCE(af.DescUpper, af.DescLower) AS AfterRaw,
      ${TRIM_START_EXPR('COALESCE(b.DescUpper, b.DescLower)')} AS BeforeStart,
      ${TRIM_START_EXPR('COALESCE(af.DescUpper, af.DescLower)')} AS AfterStart
  ) rawSide
  CROSS APPLY (
    SELECT
      rawSide.BeforeMalformed,
      rawSide.AfterMalformed,
      rawSide.BeforeRaw,
      rawSide.AfterRaw,
      rawSide.BeforeStart,
      rawSide.AfterStart,
      CASE WHEN rawSide.BeforeStart > 0 THEN ${TRIM_SPAN_EXPR('rawSide.BeforeRaw', 'rawSide.BeforeStart')} ELSE N'' END AS BeforeSpan,
      CASE WHEN rawSide.AfterStart > 0 THEN ${TRIM_SPAN_EXPR('rawSide.AfterRaw', 'rawSide.AfterStart')} ELSE N'' END AS AfterSpan,
      CASE
        WHEN TRY_CONVERT(uniqueidentifier, b.SnapProjectId) IS NULL THEN 0
        WHEN TRY_CONVERT(uniqueidentifier, b.SnapProjectId) = a.ProjectId THEN 0
        WHEN @isAdmin = 1 AND EXISTS (
          SELECT 1 FROM dbo.MR_Projects bp
          WHERE bp.ProjectId = TRY_CONVERT(uniqueidentifier, b.SnapProjectId) AND bp.IsActive = 1
        ) THEN 0
        WHEN @isAdmin = 0 AND EXISTS (
          SELECT 1
          FROM dbo.MR_Projects bp
          JOIN STRING_SPLIT(@scopeProjects, ',') bgrants ON LEN(bgrants.value) = 40
            AND TRY_CONVERT(uniqueidentifier, LEFT(bgrants.value, 36)) = bp.ProjectId
            AND (SUBSTRING(bgrants.value, 38, 1) = 'F' OR SUBSTRING(bgrants.value, 39, 1) = '1')
          WHERE bp.ProjectId = TRY_CONVERT(uniqueidentifier, b.SnapProjectId) AND bp.IsActive = 1
        ) THEN 0
        ELSE 1
      END AS BeforeOriginUnauthorized
  ) originParsed
  CROSS APPLY (
    SELECT
      originParsed.BeforeMalformed,
      originParsed.AfterMalformed,
      originParsed.BeforeStart,
      originParsed.AfterStart,
      originParsed.BeforeSpan,
      originParsed.AfterSpan,
      originParsed.BeforeOriginUnauthorized,
      CASE
        WHEN originParsed.BeforeOriginUnauthorized = 1
          AND originParsed.BeforeMalformed = 0
          AND originParsed.AfterMalformed = 0
          AND originParsed.BeforeStart > 0
          AND originParsed.AfterStart > 0
          AND originParsed.BeforeSpan COLLATE Latin1_General_100_BIN2 = originParsed.AfterSpan COLLATE Latin1_General_100_BIN2
        THEN 1 ELSE 0
      END AS AfterRepeatsUnauthorizedOrigin
  ) parsed
  WHERE a.EntityType = 'TASK'
    AND a.ActionCode IN ('CREATE', 'UPDATE')
    AND a.OccurredAt <= @cutOffUtc
    AND p.IsActive = 1
    AND (@isAdmin = 1 OR (
      a.ProjectId = visible.ProjectId
      OR EXISTS (
        SELECT 1
        FROM STRING_SPLIT(@scopeProjects, ',') grants
        WHERE LEN(grants.value) = 40
          AND TRY_CONVERT(uniqueidentifier, LEFT(grants.value, 36)) = a.ProjectId
          AND (SUBSTRING(grants.value, 38, 1) = 'F' OR SUBSTRING(grants.value, 39, 1) = '1')
      )
    ))
    AND (
      parsed.BeforeMalformed = 1
      OR parsed.AfterMalformed = 1
      OR parsed.BeforeOriginUnauthorized = 1
      OR (a.ActionCode = 'CREATE' AND parsed.AfterStart > 0)
      OR (a.ActionCode = 'UPDATE' AND (
        (parsed.BeforeStart > 0 AND parsed.AfterStart = 0)
        OR (parsed.BeforeStart = 0 AND parsed.AfterStart > 0)
        OR (parsed.BeforeStart > 0 AND parsed.AfterStart > 0
          AND parsed.BeforeSpan COLLATE Latin1_General_100_BIN2 <> parsed.AfterSpan COLLATE Latin1_General_100_BIN2)
      ))
    )
  ORDER BY a.OccurredAt DESC, a.AuditId DESC;
  DROP TABLE #AiTasks, #AiTaskFilter, #AiProjectFilter, #AiScopeTasks, #AiScopeTaskIds, #AiScopeProjects;`;

/**
 * Rapor kadrosu, proje seçicileri ve hareket özeti için proje analiz sınırı (`@analysisMaxRows`)
 * uygulamadan oturum proje kapsamını anahtarlı `#AiScopeProjects` tablosuna bir kez yazar.
 */
const REPORT_SCOPE_PROJECTS_UNBOUNDED = `
  SET NOCOUNT ON;
  DROP TABLE IF EXISTS #AiScopeProjects;
  CREATE TABLE #AiScopeProjects(
    ProjectId uniqueidentifier NOT NULL PRIMARY KEY,
    AccessLevel varchar(10) NOT NULL,
    HasReadGrant bit NOT NULL,
    IsTaskScoped bit NOT NULL
  );
  IF @isAdmin = 1
    INSERT #AiScopeProjects(ProjectId, AccessLevel, HasReadGrant, IsTaskScoped)
    SELECT p.ProjectId, 'FULL', 0, 0
    FROM dbo.MR_Projects p
    WHERE p.IsActive = 1;
  ELSE
    INSERT #AiScopeProjects(ProjectId, AccessLevel, HasReadGrant, IsTaskScoped)
    SELECT p.ProjectId, grants.AccessLevel, grants.HasReadGrant, grants.IsTaskScoped
    FROM (
      SELECT TRY_CONVERT(uniqueidentifier, LEFT(value, 36)) AS ProjectId,
        CASE WHEN SUBSTRING(value, 38, 1) = 'F' THEN 'FULL' ELSE 'PARTIAL' END AS AccessLevel,
        CASE WHEN SUBSTRING(value, 39, 1) = '1' THEN 1 ELSE 0 END AS HasReadGrant,
        CASE WHEN SUBSTRING(value, 40, 1) = '1' THEN 1 ELSE 0 END AS IsTaskScoped
      FROM STRING_SPLIT(@scopeProjects, ',')
      WHERE LEN(value) = 40
    ) grants
    JOIN dbo.MR_Projects p ON p.ProjectId = grants.ProjectId
    WHERE p.IsActive = 1;
`;

/**
 * Aşama 4I-A — Yönetici raporu örgütsel ve kişi kapsamı kadrosu.
 * Proje analiz sınırından (`@analysisMaxRows`) bağımsızdır; ekip kiplerinde sistem yöneticisi olsa da
 * gerçek yönetim hiyerarşisini (`MR_V_ExecutiveScope`) korur ve takım adı önceliğini satır sınırından
 * ÖNCE uygular.
 */
export const AI_TOOL_REPORT_SCOPE_ROSTER_SQL = `/* rota-ai-tool:report-scope-roster */
${REPORT_SCOPE_PROJECTS_UNBOUNDED}
  ;WITH RawRoster AS (
    SELECT pd.Sicil,
      NULLIF(LTRIM(RTRIM(pd.DisplayName)), N'') AS DisplayName,
      pd.Team,
      pd.Unit,
      pd.Department,
      pd.Directorate,
      CAST('SELF' AS varchar(20)) AS ScopeType
    FROM dbo.MR_V_PeopleDirectory pd
    WHERE pd.Sicil = @sicil
    UNION ALL
    SELECT pd.Sicil,
      NULLIF(LTRIM(RTRIM(pd.DisplayName)), N'') AS DisplayName,
      pd.Team,
      pd.Unit,
      pd.Department,
      pd.Directorate,
      es.ScopeType
    FROM dbo.MR_V_ExecutiveScope es
    JOIN dbo.MR_V_PeopleDirectory pd ON pd.Sicil = es.EmployeeSicil
    WHERE (@isAdmin = 0 OR @rosterMode IN ('all', 'team_level', 'team_name', 'named_team', 'named_team_catalog'))
      AND es.ManagerSicil = @sicil AND es.EmployeeSicil <> @sicil
    UNION ALL
    SELECT pd.Sicil,
      NULLIF(LTRIM(RTRIM(pd.DisplayName)), N'') AS DisplayName,
      pd.Team,
      pd.Unit,
      pd.Department,
      pd.Directorate,
      CAST('ADMIN' AS varchar(20)) AS ScopeType
    FROM dbo.MR_V_PeopleDirectory pd
    WHERE @isAdmin = 1 AND @rosterMode NOT IN ('all', 'team_level', 'team_name', 'named_team', 'named_team_catalog') AND pd.Sicil <> @sicil
  ),
  EligibleRoster AS (
    SELECT r.Sicil, r.DisplayName,
      CASE WHEN labelStart.Team > 0 THEN ${reportRosterTrim('r.Team', 'labelStart.Team')} END AS Team,
      CASE WHEN labelStart.Unit > 0 THEN ${reportRosterTrim('r.Unit', 'labelStart.Unit')} END AS Unit,
      CASE WHEN labelStart.Department > 0 THEN ${reportRosterTrim('r.Department', 'labelStart.Department')} END AS Department,
      CASE WHEN labelStart.Directorate > 0 THEN ${reportRosterTrim('r.Directorate', 'labelStart.Directorate')} END AS Directorate,
      r.ScopeType
    FROM RawRoster r
    CROSS APPLY (VALUES (
      ${TRIM_START_EXPR('r.Team')}, ${TRIM_START_EXPR('r.Unit')}, ${TRIM_START_EXPR('r.Department')}, ${TRIM_START_EXPR('r.Directorate')}
    )) labelStart(Team, Unit, Department, Directorate)
    WHERE (@rosterIncludeSelf = 1 OR (r.Sicil <> @sicil AND r.ScopeType <> 'SELF'))
      AND (LEN(@rosterScopeType) = 0 OR r.ScopeType = @rosterScopeType)
  ),
  RosterPaths AS (
    SELECT r.*, dir.DirectorateKey, dept.DepartmentKey,
      CONCAT(dept.DepartmentKey, NCHAR(31), COALESCE(r.Unit, N'')) AS UnitKey
    FROM EligibleRoster r
    CROSS APPLY (VALUES (COALESCE(r.Directorate, N'__unassigned__'))) dir(DirectorateKey)
    CROSS APPLY (VALUES (CONCAT(dir.DirectorateKey, NCHAR(31), COALESCE(r.Department, N'')))) dept(DepartmentKey)
  ),
  FilteredRoster AS (
    SELECT r.Sicil, r.DisplayName, r.Team, r.Unit, r.Department, r.Directorate, r.ScopeType
    FROM RosterPaths r
    WHERE (
        @rosterMode IN ('all', 'named_team_catalog')
        OR (@rosterMode = 'admin_catalog' AND @isAdmin = 1)
        OR (@rosterMode = 'named_team' AND r.Team COLLATE Latin1_General_100_BIN2 = @rosterText)
        OR (@rosterMode = 'person_sicil' AND r.Sicil = @rosterSicil)
        OR (@rosterMode = 'person_name' AND r.DisplayName IS NOT NULL AND r.DisplayName COLLATE Turkish_100_CI_AI_WS = @rosterText)
        OR (@rosterMode = 'team_level')
        OR (@rosterMode = 'team_name' AND (
          (r.Team IS NOT NULL AND r.Team COLLATE Turkish_100_CI_AI_WS = @rosterText)
          OR (
            NOT EXISTS (SELECT 1 FROM EligibleRoster tm WHERE tm.Team IS NOT NULL AND tm.Team COLLATE Turkish_100_CI_AI_WS = @rosterText)
            AND r.Unit IS NOT NULL AND r.Unit COLLATE Turkish_100_CI_AI_WS = @rosterText
          )
        ))
        OR (@rosterMode = 'org_unit' AND (
          (LEN(@rosterHierarchyKey) > 0 AND r.UnitKey COLLATE Latin1_General_100_BIN2 = @rosterHierarchyKey)
          OR (LEN(@rosterHierarchyKey) = 0 AND r.Unit IS NOT NULL AND r.Unit COLLATE Turkish_100_CI_AI_WS = @rosterText)
        ))
        OR (@rosterMode = 'org_department' AND (
          (LEN(@rosterHierarchyKey) > 0 AND r.DepartmentKey COLLATE Latin1_General_100_BIN2 = @rosterHierarchyKey)
          OR (LEN(@rosterHierarchyKey) = 0 AND r.Department IS NOT NULL AND r.Department COLLATE Turkish_100_CI_AI_WS = @rosterText)
        ))
        OR (@rosterMode = 'org_directorate' AND (
          (LEN(@rosterHierarchyKey) > 0 AND r.DirectorateKey COLLATE Latin1_General_100_BIN2 = @rosterHierarchyKey)
          OR (LEN(@rosterHierarchyKey) = 0 AND r.Directorate IS NOT NULL AND r.Directorate COLLATE Turkish_100_CI_AI_WS = @rosterText)
        ))
      )
  ),
  DedupedRoster AS (
    SELECT
      f.Sicil,
      MIN(f.DisplayName) AS DisplayName,
      MIN(f.Team) AS Team,
      MIN(f.Unit) AS Unit,
      MIN(f.Department) AS Department,
      MIN(f.Directorate) AS Directorate,
      MIN(f.ScopeType) AS ScopeType
    FROM FilteredRoster f
    GROUP BY f.Sicil
  ),
  OrganizationOptions AS (
    SELECT paths.ScopeType, paths.ScopeKey COLLATE Latin1_General_100_BIN2 AS ScopeKey,
      ROW_NUMBER() OVER (PARTITION BY paths.ScopeType ORDER BY paths.ScopeKey COLLATE Latin1_General_100_BIN2) AS OptionNumber
    FROM RosterPaths r
    CROSS APPLY (VALUES
      ('direktorluk', r.DirectorateKey), ('mudurluk', r.DepartmentKey), ('birim', r.UnitKey)
    ) paths(ScopeType, ScopeKey)
    WHERE @rosterMode = 'org_catalog'
    GROUP BY paths.ScopeType, paths.ScopeKey COLLATE Latin1_General_100_BIN2
    HAVING COUNT_BIG(DISTINCT r.Sicil) <= @catalogMaxMembers
  ),
  RosterResults AS (
    SELECT Sicil, DisplayName, Team, Unit, Department, Directorate, ScopeType, CAST(NULL AS nvarchar(500)) AS ScopeKey
    FROM DedupedRoster WHERE @rosterMode NOT IN ('named_team_catalog', 'org_catalog')
    UNION ALL
    SELECT NULL, NULL, Team COLLATE Latin1_General_100_BIN2, NULL, NULL, NULL, NULL, NULL
    FROM DedupedRoster
    WHERE @rosterMode = 'named_team_catalog' AND Team IS NOT NULL
    GROUP BY Team COLLATE Latin1_General_100_BIN2
    HAVING COUNT_BIG(*) <= @catalogMaxMembers
    UNION ALL
    SELECT NULL, NULL, NULL, NULL, NULL, NULL, ScopeType, ScopeKey
    FROM OrganizationOptions
    WHERE OptionNumber <= @catalogMaxRows
  )
  SELECT TOP (@maxRosterRows) Sicil, DisplayName, Team, Unit, Department, Directorate, ScopeType, ScopeKey
  FROM RosterResults
  ORDER BY CASE WHEN @rosterMode = 'all' AND ScopeType = 'SELF' THEN 0 ELSE 1 END, Sicil, Team, ScopeType, ScopeKey;
  DROP TABLE #AiScopeProjects;`;

/**
 * Toplanmış rapor kanıtının görünürlüğü. Dayanılan bütün proje ve görevler TEK deyimde, `HOLDLOCK` ile okunur: okunan satırlar deyim
 * bitene kadar değişemez, sonuç bu yüzden tek bir anı anlatır. Kalıcı tabloya başka deyim dokunmaz; okuma bölünürse arada kapanan
 * proje ya da taşınan görev yanlış karar verdirir. Raporun satırları kilitlenir (`FORCESEEK`); binlerce görevli raporda SQL Server
 * kilidi kısa süre tabloya yükseltebilir. Bu bilinerek kabul edilmiştir: 12.000 görevli rapor aralıksız denetlenirken başka projedeki
 * kayıt en çok 50 ms bekledi. Kullanıcının kaydıyla kilitlenme olursa kullanıcı değil bu okuma geri çekilir ve yinelenir.
 * `@projectIds` kapsamda olmalı, `@partialProjectIds` yalnızca açık olmalıdır. Silinmiş görev görünürlük kaybı sayılmaz;
 * `@unitTaskIds` görevlerinde sorumluların kimliği de görünür olmalıdır. İkinci küme, eski projelerden kaydı okunabilenlerdir.
 */
export const AI_TOOL_REPORT_VISIBILITY_SQL = `/* rota-ai-tool:report-visibility */
  SET NOCOUNT ON;
  DROP TABLE IF EXISTS #AiReportProjects, #AiReportTaskIds, #AiReportRows, #AiReportGrants, #AiScopeProjects, #AiScopeTaskIds;
  CREATE TABLE #AiReportProjects(ProjectId uniqueidentifier NOT NULL, Kind varchar(8) NOT NULL, PRIMARY KEY (ProjectId, Kind));
  INSERT #AiReportProjects(ProjectId, Kind)
  SELECT DISTINCT TRY_CONVERT(uniqueidentifier, requested.value), requested.Kind
  FROM (
    SELECT value, 'SCOPED' AS Kind FROM STRING_SPLIT(@projectIds, ',')
    UNION ALL SELECT value, 'OPEN' FROM STRING_SPLIT(@partialProjectIds, ',')
    UNION ALL SELECT value, 'FORMER' FROM STRING_SPLIT(@formerProjectIds, ',')
  ) requested
  WHERE TRY_CONVERT(uniqueidentifier, requested.value) IS NOT NULL;
  CREATE TABLE #AiReportTaskIds(TaskId uniqueidentifier NOT NULL PRIMARY KEY, NeedsIdentity bit NOT NULL);
  INSERT #AiReportTaskIds(TaskId, NeedsIdentity)
  SELECT TRY_CONVERT(uniqueidentifier, requested.value), MAX(requested.NeedsIdentity)
  FROM (SELECT value, 0 AS NeedsIdentity FROM STRING_SPLIT(@taskIds, ',') UNION ALL SELECT value, 1 FROM STRING_SPLIT(@unitTaskIds, ',')) requested
  WHERE TRY_CONVERT(uniqueidentifier, requested.value) IS NOT NULL
  GROUP BY TRY_CONVERT(uniqueidentifier, requested.value);
  -- Oturumun yetkisi parametrelerle gelir; projenin açık olup olmadığı yalnızca aşağıdaki proje okumasından bilinir.
  CREATE TABLE #AiReportGrants(ProjectId uniqueidentifier NOT NULL PRIMARY KEY, CanReadAll bit NOT NULL);
  INSERT #AiReportGrants(ProjectId, CanReadAll)
  SELECT TRY_CONVERT(uniqueidentifier, LEFT(value, 36)), MAX(CASE WHEN SUBSTRING(value, 38, 1) = 'F' OR SUBSTRING(value, 39, 1) = '1' THEN 1 ELSE 0 END)
  FROM STRING_SPLIT(@scopeProjects, ',')
  WHERE @isAdmin = 0 AND LEN(value) = 40 AND TRY_CONVERT(uniqueidentifier, LEFT(value, 36)) IS NOT NULL
  GROUP BY TRY_CONVERT(uniqueidentifier, LEFT(value, 36));
  CREATE TABLE #AiScopeTaskIds(TaskId uniqueidentifier NOT NULL PRIMARY KEY);
  INSERT #AiScopeTaskIds(TaskId)
  SELECT DISTINCT TRY_CONVERT(uniqueidentifier, value) FROM STRING_SPLIT(@scopeTasks, ',')
  WHERE @isAdmin = 0 AND TRY_CONVERT(uniqueidentifier, value) IS NOT NULL;

  CREATE TABLE #AiReportRows(Kind varchar(8) NOT NULL, ProjectId uniqueidentifier NOT NULL, IsActive bit NOT NULL, TaskId uniqueidentifier NULL, CreatedBySicil int NULL, NeedsIdentity bit NOT NULL);
  DECLARE @attempts int = 5;
  SET DEADLOCK_PRIORITY LOW;
  WHILE @attempts > 0
  BEGIN
    BEGIN TRY
      INSERT #AiReportRows(Kind, ProjectId, IsActive, TaskId, CreatedBySicil, NeedsIdentity)
      SELECT r.Kind, r.ProjectId, COALESCE(p.IsActive, 0), NULL, NULL, 0
      FROM #AiReportProjects r LEFT JOIN dbo.MR_Projects p WITH (HOLDLOCK, FORCESEEK) ON p.ProjectId = r.ProjectId
      UNION ALL
      SELECT 'TASK', t.ProjectId, p.IsActive, t.TaskId, t.CreatedBySicil, r.NeedsIdentity
      FROM #AiReportTaskIds r
      JOIN dbo.MR_Tasks t WITH (HOLDLOCK, FORCESEEK) ON t.TaskId = r.TaskId
      JOIN dbo.MR_Projects p WITH (HOLDLOCK, FORCESEEK) ON p.ProjectId = t.ProjectId;
      SET @attempts = 0;
    END TRY
    BEGIN CATCH
      SET @attempts -= 1;
      IF ERROR_NUMBER() <> 1205 OR @attempts = 0 THROW;
    END CATCH;
  END;
  SELECT DISTINCT p.ProjectId, CASE WHEN @isAdmin = 1 OR g.CanReadAll = 1 THEN 1 ELSE 0 END AS CanReadAll
  INTO #AiScopeProjects
  FROM #AiReportRows p LEFT JOIN #AiReportGrants g ON g.ProjectId = p.ProjectId
  WHERE p.IsActive = 1 AND (@isAdmin = 1 OR g.ProjectId IS NOT NULL);

  SELECT CASE WHEN EXISTS (
      SELECT 1 FROM #AiReportRows r LEFT JOIN #AiScopeProjects v ON v.ProjectId = r.ProjectId
      WHERE (r.Kind = 'OPEN' AND r.IsActive = 0) OR (r.Kind IN ('SCOPED', 'TASK') AND v.ProjectId IS NULL)
        OR (r.Kind = 'TASK' AND v.CanReadAll = 0 AND (
          NOT EXISTS (SELECT 1 FROM #AiScopeTaskIds own WHERE own.TaskId = r.TaskId)
          OR (r.NeedsIdentity = 1 AND (r.CreatedBySicil IS NULL OR r.CreatedBySicil <> @sicil))))
    ) THEN 0 ELSE 1 END AS Visible;
  SELECT r.ProjectId FROM #AiReportRows r JOIN #AiScopeProjects v ON v.ProjectId = r.ProjectId AND v.CanReadAll = 1 WHERE r.Kind = 'FORMER';
  DROP TABLE IF EXISTS #AiReportProjects, #AiReportTaskIds, #AiReportRows, #AiReportGrants, #AiScopeProjects, #AiScopeTaskIds;`;

/**
 * Aşama 4I-A — Çok projeli rapor seçicilerini (1–25 proje: GUID, kod veya ad) tek sorguda çözer.
 * Proje analiz sınırından (`@analysisMaxRows`) önce seçicileri uygular; yetkisiz veya pasif projeler
 * `#AiScopeProjects` üzerinden dışlanır.
 */
/**
 * Aşama 4I-D — Yönetici Rapor Stüdyosu yetkili proje seçenekleri. Yalnızca oturumun yetki kapsamındaki etkin projeler
 * (sistem yöneticisinde bütün etkin projeler) sınırlı sayıda ve kararlı sırayla döner; görev, not ya da kişi okumaz.
 * Toplam sayı ayrıca döner: sınır aşılırsa arayüz listenin kısaltıldığını açıkça gösterir.
 */
export const AI_TOOL_REPORT_PROJECT_OPTIONS_SQL = `/* rota-ai-tool:report-project-options */
${REPORT_SCOPE_PROJECTS_UNBOUNDED}
  DROP TABLE IF EXISTS #AiReportProjectOptions;
  SELECT p.ProjectId, p.ProjectName, p.ProjectCode, v.AccessLevel, v.HasReadGrant, v.IsTaskScoped
  INTO #AiReportProjectOptions
  FROM #AiScopeProjects v
  JOIN dbo.MR_Projects p ON p.ProjectId = v.ProjectId AND p.IsActive = 1;
  SELECT COUNT(*) AS Total FROM #AiReportProjectOptions;
  SELECT TOP (@maxProjectOptions) ProjectId, ProjectName, ProjectCode, AccessLevel, HasReadGrant, IsTaskScoped
  FROM #AiReportProjectOptions
  ORDER BY ProjectName, ProjectId;
  DROP TABLE #AiReportProjectOptions;
  DROP TABLE #AiScopeProjects;`;

export const AI_TOOL_REPORT_PROJECT_SELECTORS_SQL = `/* rota-ai-tool:report-project-selectors */
${REPORT_SCOPE_PROJECTS_UNBOUNDED}
  SELECT
    s.SelectorIndex,
    p.ProjectId,
    p.ProjectName,
    p.ProjectCode,
    p.SourceType,
    p.LeadSicil,
    v.AccessLevel,
    v.HasReadGrant,
    v.IsTaskScoped
  FROM #AiScopeProjects v
  JOIN dbo.MR_Projects p ON p.ProjectId = v.ProjectId
  JOIN OPENJSON(@selectorJson) WITH (
    SelectorIndex int '$.index',
    RawText nvarchar(160) '$.raw',
    GuidId uniqueidentifier '$.guid'
  ) s ON (s.GuidId IS NOT NULL AND p.ProjectId = s.GuidId)
    OR (s.GuidId IS NULL AND (
      UPPER(COALESCE(p.ProjectCode, N'')) = UPPER(s.RawText)
      OR p.ProjectCode COLLATE Turkish_100_CI_AI = s.RawText
      OR p.ProjectName COLLATE Turkish_100_CI_AI = s.RawText
    ))
  ORDER BY s.SelectorIndex, p.ProjectId;
  DROP TABLE #AiScopeProjects;`;

/**
 * Aşama 4I-A — Seçili FULL erişimli projelerin bağımlılıklarını tek sınırlı sorguda okur.
 * READ ve PARTIAL projeler hiçbir zaman bağımlılık döndürmez; görev kimliği süzgeci, kesit süzgeci ve
 * `TOP (@maxRows)` sınırı bu sırayla tek sınırlı tablo değişkeninde (`@ReportDeps`) uygulanır.
 * Kesit sonrası eklenen veya güncellenen bağlantılar dışlanır; kesit sonrası bağımlılık değişikliği
 * veya aynı FULL projelerde kesit öncesinden var olan bir görevin kesit sonrası güncelleme/silme
 * denetim kaydı varsa ikinci sonuç kümesinde `IsTruncated` ve `HasPostCutoffChange` bildirilir.
 */
export const AI_TOOL_REPORT_DEPENDENCIES_SQL = `/* rota-ai-tool:report-dependencies */
${SCOPE_PROJECTS}
  DECLARE @ReportDeps TABLE (
    ProjectId uniqueidentifier NOT NULL,
    TaskId uniqueidentifier NOT NULL,
    PredecessorTaskId uniqueidentifier NOT NULL,
    DependencyType char(2) NOT NULL,
    LagDays decimal(10,2) NOT NULL,
    LagValue decimal(10,2) NULL,
    LagUnit varchar(10) NULL,
    CreatedAt datetime2(7) NULL,
    UpdatedAt datetime2(7) NULL
  );
  INSERT @ReportDeps (
    ProjectId, TaskId, PredecessorTaskId, DependencyType,
    LagDays, LagValue, LagUnit, CreatedAt, UpdatedAt
  )
  SELECT TOP (@maxRows)
    d.ProjectId, d.TaskId, d.PredecessorTaskId, d.DependencyType,
    d.LagDays, d.LagValue, d.LagUnit, d.CreatedAt, d.UpdatedAt
  FROM dbo.MR_TaskDependencies d
  JOIN #AiScopeProjects v ON v.ProjectId = d.ProjectId AND v.AccessLevel = 'FULL'
  WHERE (@AiTaskFilterActive = 0
    OR EXISTS (SELECT 1 FROM #AiTaskFilter tf WHERE tf.TaskId = d.TaskId)
    OR EXISTS (SELECT 1 FROM #AiTaskFilter tf WHERE tf.TaskId = d.PredecessorTaskId))
    -- Kesit süzgeci TOP'tan ÖNCE uygulanır: kesit sonrası kenarlar tarihsel satır bütçesini tüketemez.
    AND (@cutOffUtc IS NULL OR (
      (d.CreatedAt IS NULL OR d.CreatedAt <= @cutOffUtc)
      AND (d.UpdatedAt IS NULL OR d.UpdatedAt <= @cutOffUtc)
    ))
  ORDER BY d.ProjectId, d.TaskId, d.PredecessorTaskId;
  SELECT ProjectId, TaskId, PredecessorTaskId, DependencyType, LagDays, LagValue, LagUnit, CreatedAt, UpdatedAt
  FROM @ReportDeps
  ORDER BY ProjectId, TaskId, PredecessorTaskId;
  SELECT
    CAST(CASE WHEN (SELECT COUNT(*) FROM @ReportDeps) >= @maxRows THEN 1 ELSE 0 END AS bit) AS IsTruncated,
    CAST(CASE WHEN @cutOffUtc IS NOT NULL AND (
      -- Kesit sonrası eklenen/güncellenen kenar, satır sınırına girip girmediğinden bağımsız olarak
      -- aynı FULL proje kapsamı ve görev süzgeciyle kaynak tabloda aranır (EXISTS ilk eşleşmede durur).
      EXISTS (
        SELECT 1
        FROM dbo.MR_TaskDependencies d
        JOIN #AiScopeProjects v ON v.ProjectId = d.ProjectId AND v.AccessLevel = 'FULL'
        WHERE (@AiTaskFilterActive = 0
          OR EXISTS (SELECT 1 FROM #AiTaskFilter tf WHERE tf.TaskId = d.TaskId)
          OR EXISTS (SELECT 1 FROM #AiTaskFilter tf WHERE tf.TaskId = d.PredecessorTaskId))
          AND ((d.CreatedAt IS NOT NULL AND d.CreatedAt > @cutOffUtc)
            OR (d.UpdatedAt IS NOT NULL AND d.UpdatedAt > @cutOffUtc))
      )
      -- Kaldırılan kenar tabloda iz bırakmaz; ardıl görevin kaydedilmesi, taşınması ya da iki uçtan
      -- birinin silinmesi TASK UPDATE/DELETE denetim kaydı üretir. Silinen kenarın karşı ucu süzgeç
      -- dışında kalabileceğinden bu denetim görev süzgecinden bağımsızdır. Kesit sonrasında oluşturulduğu
      -- kanıtlanan görevler kesit anında kenar taşıyamayacağından dışlanır; satırı olmayan (silinmiş)
      -- görevler tutucu biçimde sayılır.
      -- Başka projeye taşınan görevin denetim kaydı hedef projeyle yazılır; taşımadan önceki proje
      -- (BeforeJson.ProjectId) seçili FULL projeyse kaldırılan kenarlar da yakalanır.
      OR EXISTS (
        SELECT 1
        FROM dbo.MR_AuditLog a
        OUTER APPLY (
          SELECT
            MAX(CASE WHEN aj.[key] COLLATE Latin1_General_100_BIN2 IN (N'ProjectId', N'projectId') AND aj.[type] = 1 THEN TRY_CONVERT(uniqueidentifier, aj.[value]) END) AS BeforeProjectId
          FROM OPENJSON(CASE WHEN ${IS_JSON_OBJECT_SQL('a.BeforeJson')} THEN a.BeforeJson END) aj
          WHERE aj.[key] COLLATE Latin1_General_100_BIN2 IN (N'ProjectId', N'projectId')
        ) ab
        LEFT JOIN dbo.MR_Tasks t ON t.TaskId = TRY_CONVERT(uniqueidentifier, a.EntityId)
        WHERE a.EntityType = 'TASK'
          AND a.ActionCode IN ('UPDATE', 'DELETE')
          AND a.OccurredAt > @cutOffUtc
          AND EXISTS (
            SELECT 1 FROM #AiScopeProjects v
            WHERE v.AccessLevel = 'FULL' AND (v.ProjectId = a.ProjectId OR v.ProjectId = ab.BeforeProjectId)
          )
          AND (t.TaskId IS NULL OR t.CreatedAt IS NULL OR t.CreatedAt <= @cutOffUtc)
      )
    ) THEN 1 ELSE 0 END AS bit) AS HasPostCutoffChange;
  DROP TABLE #AiTasks, #AiTaskFilter, #AiProjectFilter, #AiScopeTasks, #AiScopeTaskIds, #AiScopeProjects;`;

/**
 * Aşama 4I-A — Yönetici raporu dönem hareket özeti (tek sınırlı toplu sorgu, ham not/JSON metni dönmez).
 *
 * Görev Hareketleri gizlilik ve silinmiş/taşınmış görev kurallarıyla bire bir aynıdır:
 *   - Çok projeli (`@projectIds`) veya atama tabanlı (`@assigneeSicils`) kapsamı tek sorguda toplar.
 *   - Tüm JSON okumaları `CASE WHEN ISJSON(...) = 1` koruması altındadır; silme anlık görüntüsü
 *     veri kesitini (`@cutOffUtc`) aşamaz ve `assigneeIds` dizi türüyle doğrulanır.
 *   - Silinmiş görevler dâhil tekil tamamlanma (`DeletedCompletedCount`), tarihsel tamamlanma proje
 *     kimliği (`CompletedProjectId`) ve katkıda bulunan yetkili projeler döndürülür.
 */
export const AI_TOOL_REPORT_ACTIVITY_SUMMARY_SQL = `/* rota-ai-tool:report-activity-summary */
${REPORT_SCOPE_PROJECTS_UNBOUNDED}
  DROP TABLE IF EXISTS #AiScopeTaskIds, #ReportActivityProjects, #ReportActivityAssignees, #ReportActivityScope, #ReportActivityGroups, #ReportActivityLatestCompletion;
  CREATE TABLE #AiScopeTaskIds(TaskId uniqueidentifier NOT NULL PRIMARY KEY);
  IF @isAdmin = 0 AND LEN(@scopeTasks) > 0
    INSERT #AiScopeTaskIds(TaskId)
    SELECT DISTINCT TRY_CONVERT(uniqueidentifier, value)
    FROM STRING_SPLIT(@scopeTasks, ',')
    WHERE TRY_CONVERT(uniqueidentifier, value) IS NOT NULL;
  CREATE TABLE #ReportActivityProjects(ProjectId uniqueidentifier NOT NULL PRIMARY KEY);
  IF LEN(@projectIds) > 0
    INSERT #ReportActivityProjects(ProjectId)
    SELECT DISTINCT TRY_CONVERT(uniqueidentifier, LTRIM(RTRIM(value)))
    FROM STRING_SPLIT(@projectIds, ',')
    WHERE TRY_CONVERT(uniqueidentifier, LTRIM(RTRIM(value))) IS NOT NULL;
  CREATE TABLE #ReportActivityAssignees(Sicil int NOT NULL PRIMARY KEY);
  IF LEN(@assigneeSicils) > 0
    INSERT #ReportActivityAssignees(Sicil)
    SELECT DISTINCT TRY_CONVERT(int, LTRIM(RTRIM(value)))
    FROM STRING_SPLIT(@assigneeSicils, ',')
    WHERE TRY_CONVERT(int, LTRIM(RTRIM(value))) > 0;

  SELECT TOP (@activityProbeRows)
    a.AuditId,
    a.OccurredAt,
    a.ActorSicil,
    a.ActionCode,
    a.EntityId,
    a.ProjectId,
    COALESCE(CONVERT(varchar(36), a.CorrelationId), CONCAT('audit:', a.AuditId)) AS ActionGroup,
    t.TaskId AS CurrentTaskId,
    t.ProjectId AS CurrentProjectId,
    CASE WHEN a.ActionCode = 'DELETE' THEN 'deleted' WHEN a.ActionCode = 'CREATE' THEN 'created'
      WHEN statusCheck.IsCompletion = 1 THEN 'completed'
      ELSE 'updated' END AS Kind,
    statusCheck.IsCompletion AS CompletionEvent,
    statusCheck.IsReopen AS ReopenEvent
  INTO #ReportActivityScope
  FROM dbo.MR_AuditLog a
  LEFT JOIN dbo.MR_Tasks t ON t.TaskId = TRY_CONVERT(uniqueidentifier, a.EntityId)
  LEFT JOIN dbo.MR_Projects p ON p.ProjectId = a.ProjectId
  CROSS APPLY (
    SELECT
      ${SAFE_JSON_STATUS_SQL('a.BeforeJson')} AS BeforeStatus,
      ${SAFE_JSON_STATUS_SQL('a.AfterJson')} AS AfterStatus
  ) st
  CROSS APPLY (
    SELECT
      CASE
        WHEN st.AfterStatus IS NOT NULL
          AND st.AfterStatus COLLATE Latin1_General_100_BIN2 IN (${COMPLETED_AUDIT_STATUSES_SQL})
          AND (
            a.ActionCode = 'CREATE'
            OR (st.BeforeStatus IS NOT NULL AND st.BeforeStatus COLLATE Latin1_General_100_BIN2 NOT IN (${COMPLETED_AUDIT_STATUSES_SQL}))
          )
        THEN 1 ELSE 0
      END AS IsCompletion,
      CASE
        WHEN st.BeforeStatus IS NOT NULL
          AND st.BeforeStatus COLLATE Latin1_General_100_BIN2 IN (${COMPLETED_AUDIT_STATUSES_SQL})
          AND st.AfterStatus IS NOT NULL
          AND st.AfterStatus COLLATE Latin1_General_100_BIN2 NOT IN (${COMPLETED_AUDIT_STATUSES_SQL})
        THEN 1 ELSE 0
      END AS IsReopen
  ) statusCheck
  OUTER APPLY (
    SELECT TOP (1) d.BeforeJson FROM dbo.MR_AuditLog d
    WHERE t.TaskId IS NULL AND d.EntityType = 'TASK' AND d.ActionCode = 'DELETE' AND d.EntityId = a.EntityId
      AND d.ProjectId = a.ProjectId
      AND (@cutOffUtc IS NULL OR d.OccurredAt <= @cutOffUtc)
    ORDER BY d.OccurredAt DESC, d.AuditId DESC
  ) deleted
  OUTER APPLY (
    SELECT
      MAX(CASE WHEN dj.[key] COLLATE Latin1_General_100_BIN2 = N'CreatedBySicil' AND dj.[type] IN (1, 2) THEN TRY_CONVERT(int, dj.[value]) END) AS CreatedBySicil,
      MAX(CASE WHEN dj.[key] COLLATE Latin1_General_100_BIN2 = N'assigneeIds' AND dj.[type] = 4 THEN dj.[value] END) AS AssigneeIdsArrayJson
    FROM OPENJSON(CASE WHEN ${IS_JSON_OBJECT_SQL('deleted.BeforeJson')} THEN deleted.BeforeJson END) dj
    WHERE dj.[key] COLLATE Latin1_General_100_BIN2 IN (N'CreatedBySicil', N'assigneeIds')
  ) deletedMeta
  WHERE a.EntityType = 'TASK' AND a.ActionCode IN ('CREATE', 'UPDATE', 'DELETE')
    AND a.OccurredAt >= @startUtc AND a.OccurredAt < @endUtc
    AND (@cutOffUtc IS NULL OR a.OccurredAt <= @cutOffUtc)
    AND (LEN(@projectIds) = 0 OR EXISTS (SELECT 1 FROM #ReportActivityProjects sp WHERE sp.ProjectId = a.ProjectId))
    AND p.IsActive = 1
    AND (
      (@isAdmin = 1 AND (t.TaskId IS NULL OR EXISTS (SELECT 1 FROM #AiScopeProjects f WHERE f.ProjectId = t.ProjectId)))
      OR (@isAdmin = 0 AND (
        (EXISTS (SELECT 1 FROM #AiScopeProjects f WHERE f.ProjectId = a.ProjectId AND (f.AccessLevel = 'FULL' OR f.HasReadGrant = 1))
          AND (t.TaskId IS NULL
            OR EXISTS (SELECT 1 FROM #AiScopeProjects f WHERE f.ProjectId = t.ProjectId AND (f.AccessLevel = 'FULL' OR f.HasReadGrant = 1))
            OR EXISTS (SELECT 1 FROM #AiScopeTaskIds v WHERE v.TaskId = t.TaskId)))
        OR (t.ProjectId = a.ProjectId AND EXISTS (SELECT 1 FROM #AiScopeTaskIds v WHERE v.TaskId = t.TaskId))
        OR (t.TaskId IS NULL AND (
          deletedMeta.CreatedBySicil = @sicil
          OR (deletedMeta.AssigneeIdsArrayJson IS NOT NULL AND EXISTS (
            SELECT 1 FROM OPENJSON(deletedMeta.AssigneeIdsArrayJson) member
            WHERE member.[type] IN (1, 2) AND (
              TRY_CONVERT(int, member.[value]) = @sicil
              OR EXISTS (SELECT 1 FROM dbo.MR_V_ExecutiveScope es WHERE es.ManagerSicil = @sicil AND es.EmployeeSicil = TRY_CONVERT(int, member.[value]))
            )
          ))
        ))
      ))
    )
    AND (LEN(@assigneeSicils) = 0 OR (
      (t.TaskId IS NOT NULL AND EXISTS (
        SELECT 1 FROM dbo.MR_TaskAssignees ta
        JOIN #ReportActivityAssignees af ON af.Sicil = ta.Sicil
        WHERE ta.TaskId = t.TaskId
          AND (@isAdmin = 1 OR t.CreatedBySicil = @sicil OR ta.Sicil = @sicil
            OR EXISTS (SELECT 1 FROM #AiScopeProjects f WHERE f.ProjectId = t.ProjectId AND (f.AccessLevel = 'FULL' OR f.HasReadGrant = 1))
            OR EXISTS (SELECT 1 FROM dbo.MR_V_ExecutiveScope es WHERE es.ManagerSicil = @sicil AND es.EmployeeSicil = ta.Sicil))
      ))
      OR (t.TaskId IS NULL AND deletedMeta.AssigneeIdsArrayJson IS NOT NULL AND EXISTS (
        SELECT 1 FROM OPENJSON(deletedMeta.AssigneeIdsArrayJson) member
        JOIN #ReportActivityAssignees af ON member.[type] IN (1, 2) AND af.Sicil = TRY_CONVERT(int, member.[value])
      ))
    ));

  IF (SELECT COUNT(*) FROM #ReportActivityScope) >= @activityProbeRows
  BEGIN
    DROP TABLE IF EXISTS #ReportActivityLatestCompletion, #ReportActivityGroups, #ReportActivityScope, #ReportActivityAssignees, #ReportActivityProjects, #AiScopeTaskIds, #AiScopeProjects;
    THROW 51001, 'AI_TOOL_RESULT_TOO_LARGE', 1;
  END

  SELECT ActionGroup, EntityId, ActorSicil, ProjectId,
    MAX(OccurredAt) AS OccurredAt,
    MAX(CompletionEvent) AS Completed,
    MAX(ReopenEvent) AS Reopened,
    MAX(CASE WHEN ReopenEvent = 1 THEN OccurredAt END) AS LastReopenAt,
    MAX(CASE WHEN ReopenEvent = 1 THEN AuditId END) AS LastReopenAuditId,
    MAX(CASE WHEN Kind = 'deleted' THEN 1 ELSE 0 END) AS Deleted,
    MAX(CASE WHEN Kind = 'created' THEN 1 ELSE 0 END) AS Created,
    MAX(CASE WHEN CurrentTaskId IS NOT NULL THEN 1 ELSE 0 END) AS IsLive,
    TRY_CONVERT(uniqueidentifier, MAX(CONVERT(varchar(36), CurrentTaskId))) AS CurrentTaskId,
    TRY_CONVERT(uniqueidentifier, MAX(CONVERT(varchar(36), CurrentProjectId))) AS CurrentProjectId
  INTO #ReportActivityGroups
  FROM #ReportActivityScope
  GROUP BY ActionGroup, EntityId, ActorSicil, ProjectId;

  -- Her görev için dönemdeki en son tamamlama olayının projesini ve gününü tek ve belirlenimci (OccurredAt DESC, AuditId DESC) olarak seç.
  SELECT EntityId, ProjectId, OccurredAt AS CompletedAt, IsLive
  INTO #ReportActivityLatestCompletion
  FROM (
    SELECT
      EntityId,
      ProjectId,
      OccurredAt,
      CASE WHEN CurrentTaskId IS NOT NULL THEN 1 ELSE 0 END AS IsLive,
      ROW_NUMBER() OVER (PARTITION BY EntityId ORDER BY OccurredAt DESC, AuditId DESC) AS rn
    FROM #ReportActivityScope
    WHERE CompletionEvent = 1
  ) ranked
  WHERE ranked.rn = 1;

  SELECT
    COUNT(*) AS Total,
    COUNT(DISTINCT g.EntityId) AS TaskCount,
    COUNT(DISTINCT g.ActorSicil) AS ActorCount,
    COUNT(DISTINCT CASE WHEN g.Completed = 1 THEN g.EntityId END) AS CompletedCount,
    COUNT(DISTINCT CASE WHEN g.Completed = 1 AND g.IsLive = 0 THEN g.EntityId END) AS DeletedCompletedCount,
    COUNT(DISTINCT CASE WHEN g.Created = 1 THEN g.EntityId END) AS CreatedCount,
    COUNT(DISTINCT CASE WHEN g.Deleted = 1 THEN g.EntityId END) AS DeletedCount,
    COUNT(DISTINCT CASE WHEN g.Reopened = 1 THEN g.EntityId END) AS ReopenedCount,
    (SELECT COUNT(*) FROM (
      SELECT EntityId FROM #ReportActivityGroups GROUP BY EntityId
      HAVING MAX(Created) = 0 AND MAX(Deleted) = 0 AND MAX(Completed) = 0 AND MAX(Reopened) = 0
    ) updatedOnly) AS UpdatedOnlyCount,
    CAST(CASE WHEN @cutOffUtc IS NOT NULL AND EXISTS (
      SELECT 1
      FROM #ReportActivityScope s
      WHERE s.CurrentTaskId IS NULL
        AND EXISTS (
          SELECT 1
          FROM dbo.MR_AuditLog d
          WHERE d.EntityType = 'TASK'
            AND d.ActionCode = 'DELETE'
            AND d.EntityId = s.EntityId
            AND d.OccurredAt > @cutOffUtc
        )
    ) THEN 1 ELSE 0 END AS bit) AS HasPostCutoffDeletion
  FROM #ReportActivityGroups g;

  SELECT
    g.CurrentTaskId AS TaskId,
    g.CurrentProjectId AS CurrentProjectId,
    CONVERT(char(10), MAX(CONVERT(date, g.OccurredAt AT TIME ZONE 'UTC' AT TIME ZONE 'Turkey Standard Time')), 23) AS LastActivityDay,
    MAX(g.Completed) AS CompletedInPeriod,
    CONVERT(char(10), MAX(CONVERT(date, lc.CompletedAt AT TIME ZONE 'UTC' AT TIME ZONE 'Turkey Standard Time')), 23) AS CompletedInPeriodDay,
    MAX(CONVERT(varchar(36), lc.ProjectId)) AS CompletedProjectId,
    MAX(g.LastReopenAt) AS LastReopenAt,
    MAX(g.LastReopenAuditId) AS LastReopenAuditId
  FROM #ReportActivityGroups g
  LEFT JOIN #ReportActivityLatestCompletion lc ON lc.EntityId = g.EntityId AND lc.IsLive = 1
  WHERE g.IsLive = 1 AND g.CurrentTaskId IS NOT NULL
  GROUP BY g.CurrentTaskId, g.CurrentProjectId
  ORDER BY g.CurrentTaskId, g.CurrentProjectId;

  SELECT
    g.ProjectId,
    p.ProjectCode,
    p.ProjectName,
    COUNT(DISTINCT CASE WHEN lc.EntityId IS NOT NULL THEN lc.EntityId END) AS DeletedCompletedCount
  FROM #ReportActivityGroups g
  LEFT JOIN dbo.MR_Projects p ON p.ProjectId = g.ProjectId
  LEFT JOIN #ReportActivityLatestCompletion lc ON lc.EntityId = g.EntityId AND lc.IsLive = 0 AND lc.ProjectId = g.ProjectId
  GROUP BY g.ProjectId, p.ProjectCode, p.ProjectName
  ORDER BY g.ProjectId;

  DROP TABLE #ReportActivityLatestCompletion, #ReportActivityGroups, #ReportActivityScope, #ReportActivityAssignees, #ReportActivityProjects, #AiScopeTaskIds, #AiScopeProjects;`;
