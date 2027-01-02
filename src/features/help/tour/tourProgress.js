/**
 * Tur ilerlemesi, görünüm tercihlerinin yanında tek bir kısa dizgede saklanır:
 * `kullanıcı~tur.sürüm.adım` kayıtları boşlukla ayrılır; biten turun adımı `t`dir.
 * Böylece aynı tarayıcıyı paylaşan iki kişinin ilerlemesi karışmaz.
 */
const RECORD = /^([^\s~]+)~([a-z][a-z-]*)\.(\d{1,4})\.(t|\d{1,3})$/;
const MAX_RECORDS = 400;

const parse = (stored) => String(stored ?? '').split(' ').flatMap((text) => {
  const match = RECORD.exec(text);
  return match ? [{ user: match[1], tour: match[2], version: Number(match[3]), step: match[4] }] : [];
});

/** Kimlik dizgede ayraç olarak okunmasın diye kodlanır. */
const userKey = (id) => encodeURIComponent(String(id ?? '')).replace(/~/g, '%7E') || 'anonim';

/**
 * @returns {'new'|'started'|'done'|'updated'} ve kaldığı adım.
 *   Bitirilen turun içeriği sonradan değiştiyse `updated` döner.
 */
export function tourState(stored, userId, tour) {
  const record = parse(stored).find(({ user, tour: id }) => user === userKey(userId) && id === tour.id);
  if (!record) return { status: 'new', step: 0 };
  if (record.step === 't') return { status: record.version < tour.version ? 'updated' : 'done', step: 0 };
  // Yarım kalan eski sürümün adım sırası değişmiş olabilir; baştan başlanır.
  return record.version === tour.version ? { status: 'started', step: Number(record.step) } : { status: 'new', step: 0 };
}

const write = (stored, userId, tour, step) => {
  const key = userKey(userId);
  const rest = parse(stored).filter(({ user, tour: id }) => user !== key || id !== tour.id);
  return [...rest, { user: key, tour: tour.id, version: tour.version, step }]
    .slice(-MAX_RECORDS)
    .map((record) => `${record.user}~${record.tour}.${record.version}.${record.step}`)
    .join(' ');
};

export const completeTour = (stored, userId, tour) => write(stored, userId, tour, 't');

/** Bitmiş turu yeniden açmak tamamlanma işaretini silmez. */
export function saveTourStep(stored, userId, tour, step) {
  return ['done', 'updated'].includes(tourState(stored, userId, tour).status) ? stored : write(stored, userId, tour, step);
}
