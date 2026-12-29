/** Akış çözümlemesi sınamalarının ortak kayıtları; günler bugüne göre tam sayıdır. */
import { createRandom } from '../../src/scheduling/flow/random.js';
import { addDays, fmtISO } from '../../src/scheduling/dates/index.js';
import { flowHistory } from '../../src/scheduling/flow/history.js';

/** 29 Aralık 2026, salı. */
export const TODAY = new Date(2026, 11, 29);
export const dayText = (day) => (day == null ? null : fmtISO(addDays(TODAY, day)));

/** Kayıttaki biçimiyle görev; oluşturulma anı Türkiye saatiyle öğledir. */
export function gorev(id, { created = null, finish = null, due = null, ...rest } = {}) {
  return {
    id, projectId: 'p1', assigneeIds: ['1'], status: finish == null ? 'todo' : 'done',
    createdAt: created == null ? null : `${dayText(created)}T09:00:00.000Z`,
    actualFinish: dayText(finish), targetFinish: dayText(due), ...rest
  };
}

export const kayitlar = (tasks) => flowHistory(tasks, TODAY).items;

export function poisson(rate, random) {
  const limit = Math.exp(-rate);
  let count = 0;
  for (let product = random(); product > limit; product *= random()) count += 1;
  return count;
}

/** Aynı tohum aynı karışımı verir. */
export function karistir(list, seed) {
  const random = createRandom(seed);
  const next = [...list];
  for (let index = next.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [next[index], next[other]] = [next[other], next[index]];
  }
  return next;
}

/**
 * Üretim kuralı bilinen haftalık akış: gelen iş Poisson, biten iş `pace` ve elde
 * olan işin `response` payıyla değişir. Öngörünün bu kuralı bulması beklenir.
 */
export function bilinenAkis({ random, weeks = 52, demand = 12, response = 0.3, noise = 2 }) {
  const level = demand / response;
  let open = Math.round(level - demand);
  return Array.from({ length: weeks }, (_, index) => {
    const incoming = poisson(demand, random);
    const pool = open + incoming;
    const wanted = response * pool + noise * (random() + random() + random() - 1.5) * 2;
    const done = Math.min(pool, Math.max(0, Math.round(wanted)));
    open = pool - done;
    return { end: (index - weeks + 1) * 7, incoming, planned: 0, done, open };
  });
}
