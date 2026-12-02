/**
 * @typedef {Object} AppDataSnapshot
 * @property {import('../../domain/models').SchedulingCalendar[]} calendars
 * @property {import('../../domain/models').Project[]} projects
 * @property {import('../../domain/models').Person[]} people
 * @property {import('../../domain/models').WbsNode[]} wbs
 * @property {import('../../domain/models').Task[]} tasks
 * @property {import('../../domain/models').Baseline[]} baselines
 * @property {import('../../domain/models').TaskBaselineSnapshot[]} taskBaselineSnapshots
 */

/**
 * @typedef {'FULL'|'PARTIAL'} ProjectAccessLevel
 * @typedef {Object} ProjectAccessEntry
 * @property {string} projectId
 * @property {ProjectAccessLevel} accessLevel
 * @property {string[]} [reasons]
 *
 * @typedef {Object} AppSessionContext
 * @property {'demo'|'actual'} dataMode
 * @property {import('../../domain/models').Person|null} currentUser
 * @property {boolean} isSystemAdmin
 * @property {boolean} isExecutive
 * @property {boolean} canCreateProjects
 * @property {ProjectAccessEntry[]} projectAccess
 */

/**
 * Gerçek kipte kapalı kalıcılık sürümleri Base64 satır sürümü değerleridir.
 * Demo kip aynı sözleşmeyle yerel kapalı metin kullanabilir.
 *
 * @typedef {Object} EntityDelete
 * @property {string} id
 * @property {string|null} [version]
 */

/**
 * Atomik kanonik kalıcılık değişim kümesi.
 * @typedef {Object} AppChangeSet
 * @property {import('../../domain/models').Project[]} [projectUpserts]
 * @property {(string|EntityDelete)[]} [projectDeletes]
 * @property {import('../../domain/models').Task[]} [taskUpserts]
 * @property {(string|EntityDelete)[]} [taskDeletes]
 * @property {import('../../domain/models').WbsNode[]} [wbsUpserts]
 * @property {(string|EntityDelete)[]} [wbsDeletes]
 */

/**
 * Eski ve sınama depolarında loadSessionContext isteğe bağlıdır. Durum yükleyici
 * alan yoksa kısıtlı varsayılan oturum sağlar.
 *
 * @typedef {Object} AppRepository
 * @property {() => Promise<AppDataSnapshot>} loadSnapshot
 * @property {() => Promise<AppSessionContext>} [loadSessionContext]
 * @property {(changes: AppChangeSet) => Promise<AppChangeSet>} commitChanges
 * @property {() => Promise<void>} [flush]
 */

// Kalıcılık isteğinde tek bir koleksiyon için üst sınır.
export const MAX_COMMIT_COLLECTION_ENTRIES = 1000;

export const REPOSITORY_ERROR_CODES = Object.freeze({
  LOAD_FAILED: 'LOAD_FAILED',
  MUTATION_FAILED: 'MUTATION_FAILED',
  UNAUTHORIZED: 'UNAUTHORIZED',
  SESSION_REQUIRED: 'SESSION_REQUIRED',
  FORBIDDEN: 'FORBIDDEN',
  CONFLICT: 'CONFLICT',
  DATABASE_UNAVAILABLE: 'DATABASE_UNAVAILABLE'
});

export class AppRepositoryError extends Error {
  constructor({ code, message, operation, details = null, cause = null }) {
    super(message);
    this.name = 'AppRepositoryError';
    this.code = code;
    this.operation = operation;
    this.details = details;
    if (cause) this.cause = cause;
  }
}

export function normalizeRepositoryError(error, fallback = {}) {
  if (error instanceof AppRepositoryError) {
    return {
      code: error.code,
      message: error.message,
      operation: error.operation,
      details: error.details || null
    };
  }

  return {
    code: fallback.code || REPOSITORY_ERROR_CODES.MUTATION_FAILED,
    message: fallback.message || 'Değişiklik kaydedilemedi.',
    operation: fallback.operation || 'unknown',
    details: fallback.details || null
  };
}

export function assertAppRepository(repository) {
  if (
    !repository
    || typeof repository.loadSnapshot !== 'function'
    || typeof repository.commitChanges !== 'function'
  ) {
    throw new Error('App repository must implement loadSnapshot() and commitChanges().');
  }
  if (repository.loadSessionContext != null && typeof repository.loadSessionContext !== 'function') {
    throw new Error('App repository loadSessionContext must be a function when provided.');
  }
  return repository;
}
