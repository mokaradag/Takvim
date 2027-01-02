/**
 * Tur ilerlemesi, görünüm tercihlerinin yanında tek bir kısa dizgede saklanır:
 * `kullanıcı~tur.sürüm.adım-bölüm` kayıtları boşlukla ayrılır; biten turda adımın yerine `t` yazar.
 * Böylece aynı tarayıcıyı paylaşan iki kişinin ilerlemesi karışmaz.
 */
const RECORD = /^([^\s~]+)~([a-z][a-z-]*)\.(\d{1,4})\.(t|\d{1,3}-\d{1,2})$/;
const MAX_RECORDS = 400;

const parse = (stored) => String(stored ?? '').split(' ').flatMap((text) => {
  const match = RECORD.exec(text);
  return match ? [{ user: match[1], tour: match[2], version: Number(match[3]), at: match[4] }] : [];
});

/** Kimlik dizgede ayraç olarak okunmasın diye kodlanır. */
const userKey = (id) => encodeURIComponent(String(id ?? '')).replace(/~/g, '%7E') || 'anonim';

/**
 * Turun durumu: `new`, `started`, `done` ya da bitirildikten sonra içeriği değişmişse `updated`.
 * Yarım kalan turda, kaldığı adım ve bölüm de döner.
 */
export function tourState(stored, userId, tour) {
  const record = parse(stored).find(({ user, tour: id }) => user === userKey(userId) && id === tour.id);
  if (!record) return { status: 'new' };
  if (record.at === 't') return { status: record.version < tour.version ? 'updated' : 'done' };
  // Yarım kalan eski sürümün adım sırası değişmiş olabilir; baştan başlanır.
  if (record.version !== tour.version) return { status: 'new' };
  const [step, chapter] = record.at.split('-').map(Number);
  return { status: 'started', step, chapter };
}

const write = (stored, userId, tour, at) => {
  const key = userKey(userId);
  const rest = parse(stored).filter(({ user, tour: id }) => user !== key || id !== tour.id);
  return [...rest, { user: key, tour: tour.id, version: tour.version, at }]
    .slice(-MAX_RECORDS)
    .map((record) => `${record.user}~${record.tour}.${record.version}.${record.at}`)
    .join(' ');
};

export const completeTour = (stored, userId, tour) => write(stored, userId, tour, 't');

/** Bitmiş turu yeniden açmak tamamlanma işaretini silmez. */
export function saveTourStep(stored, userId, tour, { step, chapter }) {
  return ['done', 'updated'].includes(tourState(stored, userId, tour).status) ? stored : write(stored, userId, tour, `${step}-${chapter}`);
}
