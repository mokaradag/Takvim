import 'server-only';
import { canonicalActualId } from '../../domain/identity/actualId.js';
import { sql, withSqlTransaction } from '../db/pool.js';
import { ServerPersistenceError } from '../errors.js';
import { assertCanCreateManualProject, assertProjectWriteAccess, assertTaskDeleteAccess } from '../authorization/authorization.js';
import { loadTransactionAuthorizationContext } from '../authorization/loadAuthorizationContext.js';
import { observePhase } from '../observability/observeOperation.js';
import { encodeVersion } from './versionTokens.js';
import { canonicalizeCommitChanges } from './commitChangeValidation.js';
import { canonicalizeCommitScalars } from './commitScalarCanonicalization.js';
import { assertTaskDependencyReconciliationCovered } from './dependencyReconciliationValidation.js';
import { createHardenedSqlAppRepository } from './hardenedSqlAppRepository.js';
import {
  assertDeleteIntentMatchesPersistence,
  assertUpsertIntentMatchesPersistence
} from './upsertIntentValidation.js';
import { orderWbsUpsertsByParents } from './wbsCommitPlanning.js';
import { allocateCreationIds, consumeCreationAllocations, releaseCreationIds } from './creationAllocations.js';

function hasVersion(entry) {
  return entry.version != null && String(entry.version).trim() !== '';
}

function normalizedProjectCode(value) {
  const code = value == null ? '' : String(value).trim().toUpperCase();
  return code || null;
}

async function lockedProjectRow(transaction, projectId) {
  const request = transaction.request();
  request.input('entityId', sql.UniqueIdentifier, projectId);
  const result = await request.query(`
    SELECT TOP (1) *
    FROM dbo.MR_Projects WITH (UPDLOCK, HOLDLOCK)
    WHERE ProjectId = @entityId;
  `);
  return result.recordset?.[0] || null;
}

/**
 * Proje upsert'lerinin yetkisi, kalıcı duruma bağlı sonraki denetimlerden
 * (kod uygunluğu, bağımlılık planı) ÖNCE ve temel deponun kuralıyla kurulur:
 * sürümlü güncellemeye FULL yazma, oluşturma niyetine manuel proje oluşturma
 * yetkisi. Oluşturma kimliğinin çakışması tam doğrulamadan sonra denetlenir.
 * Eskiden yetki yalnızca kodlu projede denetleniyordu; kodsuz sahte
 * proje bağımlılık muafiyetini alıyor ve proje oluşturamayan aktör gizli öncül
 * kimliklerini plan hatalarından yoklayabiliyordu.
 *
 * @returns {Set<string>} oluşturma yetkisi kanıtlanmış önerilen projeler
 */
async function assertProjectUpsertsAuthorized(transaction, changes, actor) {
  const createdProjectIds = new Set();
  for (const project of changes.projectUpserts || []) {
    if (!hasVersion(project)) {
      assertCanCreateManualProject(actor);
      createdProjectIds.add(canonicalActualId(project.id));
    } else {
      assertProjectWriteAccess(actor.effective, project.id);
    }
  }
  return createdProjectIds;
}

/**
 * Proje kodu uygunluğu yalnızca o proje işlemine yetkili aktöre bildirilir
 * (bkz. assertProjectUpsertsAuthorized). Kurumsal ayrılmış kod ile başka
 * projede kullanılan kod farklı yanıt alır.
 */
async function assertManualProjectCodesAvailable(transaction, changes) {
  const pendingProjectCodes = new Map();

  for (const project of changes.projectUpserts || []) {
    const projectCode = normalizedProjectCode(project.code);
    if (!projectCode) continue;

    const request = transaction.request();
    request.input('projectId', sql.UniqueIdentifier, project.id);
    request.input('projectCode', sql.NVarChar(255), projectCode);
    request.input('isCreate', sql.Bit, !hasVersion(project));
    const result = await request.query(`
      SELECT TOP (1) SourceType
      FROM dbo.MR_Projects WITH (UPDLOCK, HOLDLOCK)
      WHERE @isCreate = 0 AND ProjectId = @projectId;

      SELECT TOP (1) ProjectCode
      FROM dbo.MR_V_CorporateProjects
      WHERE ProjectCode = @projectCode;

      SELECT TOP (1) ProjectId
      FROM dbo.MR_Projects WITH (UPDLOCK, HOLDLOCK)
      WHERE (@isCreate = 1 OR ProjectId <> @projectId) AND UPPER(ProjectCode) = @projectCode;
    `);

    const storedSourceType = result.recordsets?.[0]?.[0]?.SourceType || null;
    if (storedSourceType && storedSourceType !== 'MANUAL') continue;

    const pendingProjectId = pendingProjectCodes.get(projectCode);
    if (pendingProjectId && pendingProjectId !== project.id) {
      throw new ServerPersistenceError('CONFLICT', 'Proje kodu değişiklik kümesinde birden fazla proje için kullanılıyor.', {
        details: { code: 'PROJECT_CODE_CONFLICT', projectCode }
      });
    }
    pendingProjectCodes.set(projectCode, project.id);

    if (result.recordsets?.[1]?.length) {
      throw new ServerPersistenceError('CONFLICT', 'Kurumsal proje kodu manuel proje için kullanılamaz.', {
        details: { code: 'PROJECT_CODE_RESERVED', projectCode }
      });
    }
    if (result.recordsets?.[2]?.length) {
      throw new ServerPersistenceError('CONFLICT', 'Proje kodu başka bir proje tarafından kullanılıyor.', {
        details: { code: 'PROJECT_CODE_CONFLICT', projectCode }
      });
    }
  }
}

function hasFullProjectAccess(actor, projectId) {
  return Boolean(actor.isSystemAdmin) || actor.effective.access.get(projectId)?.accessLevel === 'FULL';
}

/**
 * Görev hedeflerinin yetki öncesi açıklama sınırı.
 *
 * Sertleştirilmiş planlama öncüllerin varlığını, projesini ve döngü yolunu
 * kalıcı durumdan okur. Bağımlılık düzenlemesi temel depoda kaynak ve hedef
 * projede FULL yetki ister; yetkisiz aktörün isteği bu okumalara ulaşmadan aynı
 * FORBIDDEN ile reddedilir. Aynı kümede oluşturulan proje temel depoda
 * oluşturana FULL sahiplikle yazıldığı için FULL sayılır; muafiyet yalnızca
 * oluşturma yetkisi ÖNCEDEN kanıtlanmış projelere verilir. Aktörün göremediği
 * ve atama kapsamına girmeyen hedef proje, var olmayan projeyle aynı
 * yanıtı alır.
 */
async function assertTaskTargetsDisclosable(transaction, changes, actor, storedTaskProjects, createdProjectIds) {
  for (const task of changes.taskUpserts || []) {
    if (!(task.deps || []).length) continue;
    const storedProjectId = storedTaskProjects.get(String(task.id));
    const destinationFull = createdProjectIds.has(canonicalActualId(task.projectId)) || hasFullProjectAccess(actor, task.projectId);
    if (!destinationFull || (storedProjectId && !hasFullProjectAccess(actor, storedProjectId))) {
      throw new ServerPersistenceError('FORBIDDEN', 'Görev bağımlılıkları yalnızca tam proje yetkisiyle düzenlenebilir.');
    }
  }
}

async function assertTaskDestinationsDisclosable(transaction, changes, actor) {
  const upsertedProjectIds = [...new Set((changes.projectUpserts || []).map((project) => canonicalActualId(project.id)).filter(Boolean))].sort();
  const destinations = new Set([...(changes.taskUpserts || []), ...(changes.wbsUpserts || [])]
    .map((entry) => canonicalActualId(entry.projectId))
    .filter((projectId) => projectId && !upsertedProjectIds.includes(projectId)));
  const wbsDestinations = new Set((changes.wbsUpserts || []).map((entry) => canonicalActualId(entry.projectId)));
  if (actor.isSystemAdmin) return;
  for (const projectId of [...destinations].sort()) {
    if (actor.effective.access.has(projectId)) continue;
    if (actor.canAssignAllCorporateProjects && !wbsDestinations.has(projectId)) {
      const row = await lockedProjectRow(transaction, projectId);
      if (row?.SourceType === 'CORPORATE') continue;
    }
    throw new ServerPersistenceError('MUTATION_FAILED', 'Hedef proje bulunamadı veya etkin değil.', {
      details: { projectId }
    });
  }
}

export function createOrderedSqlAppRepository() {
  const repository = createHardenedSqlAppRepository();
  return {
    ...repository,
    releaseCreationIds(changes) {
      return withSqlTransaction(async (transaction) => releaseCreationIds(transaction,
        await loadTransactionAuthorizationContext(transaction), changes),
      { isolationLevel: sql.ISOLATION_LEVEL.SERIALIZABLE, deadlockRetries: 2 });
    },
    allocateCreationIds(changes) {
      return withSqlTransaction(async (transaction) => {
        const actor = await loadTransactionAuthorizationContext(transaction);
        return allocateCreationIds(transaction, actor, changes, async (proposed) => {
          const creating = Object.fromEntries(['projectUpserts', 'wbsUpserts', 'taskUpserts'].map((collection) =>
            [collection, (proposed[collection] || []).filter((entry) => !hasVersion(entry))]));
          const createdProjectIds = await assertProjectUpsertsAuthorized(transaction, proposed, actor);
          await assertTaskDestinationsDisclosable(transaction, creating, actor);
          await assertTaskTargetsDisclosable(transaction, creating, actor, new Map(), createdProjectIds);
          await assertUpsertIntentMatchesPersistence(transaction, creating, actor, { createdProjectIds, deferCreateCollisions: true });
        });
      }, { isolationLevel: sql.ISOLATION_LEVEL.SERIALIZABLE, deadlockRetries: 2 });
    },
    commitChanges(changes = {}) {
      const canonicalChanges = canonicalizeCommitScalars(canonicalizeCommitChanges(changes));
      const orderedChanges = {
        ...canonicalChanges,
        wbsUpserts: orderWbsUpsertsByParents(canonicalChanges.wbsUpserts || [])
      };

      return observePhase('phase.commit.transaction', () => withSqlTransaction(async (transaction) => {
        // Kimlik ve yetki bağlamı, kalıcı duruma bağlı HER doğrulamadan önce
        // kurulur. Niyet, proje kodu ve bağımlılık uzlaştırma denetimleri
        // eskiden kimlik doğrulanmadan çalışıyor; kimliksiz ya da yetkisiz
        // çağıran kayıt varlığını, ayrılmış kodları ve gizli ardıl kimliklerini
        // farklı yanıtlardan öğrenebiliyordu. Bağlam temel depoyla paylaşılır.
        //
        // Yetki okuması SERIALIZABLE paylaşımlı kilitlerini güncelleme
        // kilitlerinden ÖNCE alır; aynı görevi kaydeden iki istek birbirinin
        // paylaşımlı kilidini bekleyerek kilitlenebilir. Sıra açıklama sınırı
        // gereğidir; kurban işlem baştan yinelenir ve kazananın ardından ya
        // tamamlanır ya da eskimiş sürüm çakışması alır.
        const actor = await loadTransactionAuthorizationContext(transaction);
        await consumeCreationAllocations(transaction, actor, orderedChanges);
        let storedTaskProjects;
        await observePhase('phase.commit.intent-validation', async () => {
          // `projectDeletes` isteğe bağlıdır ve kanonikleştirme onu `undefined`
          // olarak korur: doğrudan `.length` okuması, alanı hiç göndermeyen
          // (tamamen geçerli) bir istekte işlem başlamadan TypeError üretiyordu.
          if ((orderedChanges.projectDeletes || []).length && !actor.isSystemAdmin) {
            throw new ServerPersistenceError('FORBIDDEN', 'Projeyi yalnızca sistem yöneticisi silebilir.');
          }
          await assertUpsertIntentMatchesPersistence(transaction, { projectUpserts: orderedChanges.projectUpserts }, actor, { deferCreateCollisions: true });
          const createdProjectIds = await assertProjectUpsertsAuthorized(transaction, orderedChanges, actor);
          await assertManualProjectCodesAvailable(transaction, orderedChanges);
          const creating = { ...orderedChanges,
            taskUpserts: (orderedChanges.taskUpserts || []).filter((entry) => !hasVersion(entry)),
            wbsUpserts: (orderedChanges.wbsUpserts || []).filter((entry) => !hasVersion(entry)) };
          await assertTaskDestinationsDisclosable(transaction, creating, actor);
          await assertTaskTargetsDisclosable(transaction, creating, actor, new Map(), createdProjectIds);
          storedTaskProjects = await assertUpsertIntentMatchesPersistence(transaction, { ...orderedChanges, projectUpserts: [] }, actor, { createdProjectIds, deferCreateCollisions: true });
          await assertTaskDestinationsDisclosable(transaction, { ...orderedChanges,
            taskUpserts: (orderedChanges.taskUpserts || []).filter((entry) => hasVersion(entry)),
            wbsUpserts: (orderedChanges.wbsUpserts || []).filter((entry) => hasVersion(entry)) }, actor);
          const deletedTaskProjects = await assertDeleteIntentMatchesPersistence(transaction, orderedChanges, actor);
          for (const projectId of deletedTaskProjects.values()) assertTaskDeleteAccess(actor, projectId);
          for (const [taskId, projectId] of deletedTaskProjects) storedTaskProjects.set(taskId, projectId);
          await assertTaskTargetsDisclosable(transaction, orderedChanges, actor, storedTaskProjects, createdProjectIds);
        });
        if (orderedChanges.wbsPlacement) await verifyPlacement(transaction, actor, orderedChanges);
        await observePhase('phase.commit.dependency-reconciliation', async () => {
          await assertTaskDependencyReconciliationCovered(transaction, orderedChanges, actor, storedTaskProjects);
        });
        return repository.commitChanges(orderedChanges);
      }, { isolationLevel: sql.ISOLATION_LEVEL.SERIALIZABLE, deadlockRetries: 2 }));
    }
  };
}

// Yazılmayan kardeş ve hedefleri de aynı SERIALIZABLE işlemde tutar.
// Çocuk sayısı yalnız onaylanan üst düğümlerde yeni eklemeleri yakalar.
async function verifyPlacement(transaction, actor, changes) {
  const projectId = changes.wbsUpserts?.[0]?.projectId || changes.taskUpserts[0].projectId;
  assertProjectWriteAccess(actor.effective, projectId);
  const expected = new Map(changes.wbsPlacement.map((item) => [canonicalActualId(item.id), item]));
  const request = transaction.request();
  request.input('projectId', sql.UniqueIdentifier, projectId);
  request.input('placement', sql.NVarChar(sql.MAX), JSON.stringify(changes.wbsPlacement.map(({ id, children }) => ({ id, children }))));
  const { recordset } = await request.query(`
    SELECT w.WbsId, w.RowVersion, CASE WHEN p.children IS NOT NULL THEN
      (SELECT COUNT(*) FROM dbo.MR_WBS AS c WHERE c.ProjectId = @projectId AND c.ParentWbsId = w.WbsId)
    END AS ChildCount
    FROM OPENJSON(@placement) WITH (id uniqueidentifier, children int) AS p
    JOIN dbo.MR_WBS AS w ON w.WbsId = p.id AND w.ProjectId = @projectId;
  `);
  if (recordset.length !== expected.size || recordset.some((row) => {
    const node = expected.get(canonicalActualId(row.WbsId));
    return !node || node.version !== encodeVersion(row.RowVersion) || node.children !== row.ChildCount;
  })) throw new ServerPersistenceError('CONFLICT', 'Yapı değişti. Güncel konumu yeniden seçin.');
}
