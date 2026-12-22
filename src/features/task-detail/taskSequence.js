/**
 * Açık listedeki görev sırası. Liste yazar, görev penceresinin önceki / sonraki
 * düğmeleri okur; süzgeç değiştiğinde yalnızca o düğmeler yeniden çizilir.
 */
export function createTaskSequence() {
  let ids = [];
  const listeners = new Set();
  return {
    get: () => ids,
    set(next) {
      ids = next;
      listeners.forEach((notify) => notify());
    },
    subscribe(notify) {
      listeners.add(notify);
      return () => listeners.delete(notify);
    }
  };
}

export const EMPTY_TASK_SEQUENCE = createTaskSequence();
