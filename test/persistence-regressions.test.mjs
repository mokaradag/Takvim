import test from 'node:test';
import assert from 'node:assert/strict';

import { createMockRepository } from '../src/data/mock/createMockRepository.js';
import { appStateReducer, createInitialState } from '../src/state/appState.js';
import { createStateMutationOrchestrator } from '../src/state/persistence.js';
async function createHarness(repository = createMockRepository(), options = {}) {
  let state = createInitialState(await repository.loadSnapshot());
  const applyStateAction = (action) => {
    state = appStateReducer(state, action);
    return state;
  };
  const persistence = createStateMutationOrchestrator({
    repository,
    getState: () => state,
    applyStateAction,
    taskPatchDelayMs: options.taskPatchDelayMs ?? 5,
    now: () => '2026-07-22T12:00:00.000Z'
  });
  return {
    repository,
    persistence,
    get state() { return state; },
    applyStateAction
  };
}

test("kalıcılık indirgeyicisi sonraki başlangıç ve başarıda eski kayıt hatasını korur", async () => {
  const repository = createMockRepository();
  let state = createInitialState(await repository.loadSnapshot());
  const error = {
    code: 'MUTATION_FAILED',
    message: 'İlk değişiklik kaydedilemedi.',
    operation: 'task/update',
    details: null
  };

  state = appStateReducer(state, { type: 'persistence/start', operation: 'task/update' });
  state = appStateReducer(state, { type: 'persistence/failure', error });
  assert.deepEqual(state.saveError, error);

  state = appStateReducer(state, { type: 'persistence/start', operation: 'task/update' });
  assert.deepEqual(state.saveError, error);
  assert.equal(state.pendingMutationCount, 1);

  state = appStateReducer(state, {
    type: 'persistence/success',
    changes: {},
    savedAt: '2026-07-22T12:00:00.000Z'
  });
  assert.deepEqual(state.saveError, error);
  assert.equal(state.pendingMutationCount, 0);

  state = appStateReducer(state, { type: 'persistence/clear-error' });
  assert.equal(state.saveError, null);
});

test("başarısız birleştirilmiş görev düzenlemesi tutulur ve sonraki düzenlemeyle denenir", async () => {
  const memory = createMockRepository();
  let commitCount = 0;
  const repository = {
    loadSnapshot: () => memory.loadSnapshot(),
    async commitChanges(changes) {
      commitCount += 1;
      if (commitCount === 1) throw new Error('first queued save fails');
      return memory.commitChanges(changes);
    }
  };
  const harness = await createHarness(repository);
  const before = structuredClone(harness.state.tasks.find((task) => task.id === 't1'));

  const first = harness.persistence.updateTask('t1', { status: 'done' });
  const [firstResult] = await Promise.all([
    first,
    harness.persistence.flushTaskUpdates(['t1'])
  ]);

  assert.equal(firstResult.ok, false);
  assert.equal(harness.state.tasks.find((task) => task.id === 't1').status, before.status);

  const second = harness.persistence.updateTask('t1', { targetFinish: '2026-12-31' });
  const [secondResult] = await Promise.all([
    second,
    harness.persistence.flushTaskUpdates(['t1'])
  ]);

  assert.equal(secondResult.ok, true);
  assert.equal(commitCount, 2);
  assert.equal(harness.state.tasks.find((task) => task.id === 't1').status, 'done');
  assert.equal(harness.state.tasks.find((task) => task.id === 't1').targetFinish, '2026-12-31');
  assert.equal(harness.state.saveError.code, 'MUTATION_FAILED');
});

test("süren başarısız görev yaması yeni bekleyen yamanın altına birleştirilir", async () => {
  const memory = createMockRepository();
  let commitCount = 0;
  const committedChanges = [];
  let releaseFirst;
  let markFirstStarted;
  const firstStarted = new Promise((resolve) => { markFirstStarted = resolve; });
  const repository = {
    loadSnapshot: () => memory.loadSnapshot(),
    async commitChanges(changes) {
      commitCount += 1;
      committedChanges.push(changes);
      if (commitCount === 1) {
        markFirstStarted();
        await new Promise((resolve) => { releaseFirst = resolve; });
        throw new Error('first in-flight save fails');
      }
      return memory.commitChanges(changes);
    }
  };
  const harness = await createHarness(repository, { taskPatchDelayMs: 60_000 });

  const first = harness.persistence.updateTask('t1', { status: 'done' });
  const firstFlush = harness.persistence.flushTaskUpdates(['t1']);
  await firstStarted;
  const newer = harness.persistence.updateTask('t1', { targetFinish: '2026-12-31' });
  const forcedFlush = harness.persistence.flushTaskUpdates(['t1']);
  releaseFirst();
  const [[firstFlushResult], [forcedFlushResult], firstResult, newerResult] = await Promise.all([
    firstFlush,
    forcedFlush,
    first,
    newer
  ]);
  assert.equal(firstFlushResult.ok, false);
  assert.equal(forcedFlushResult.ok, true);
  assert.equal(firstResult.ok, false);
  assert.equal(newerResult.ok, true);
  assert.equal(commitCount, 2);
  assert.equal(committedChanges[1].taskUpserts[0].status, 'done');
  assert.equal(committedChanges[1].taskUpserts[0].targetFinish, '2026-12-31');
  assert.equal(harness.state.tasks.find((task) => task.id === 't1').status, 'done');
  assert.equal(harness.state.tasks.find((task) => task.id === 't1').targetFinish, '2026-12-31');
  harness.persistence.dispose();
});

