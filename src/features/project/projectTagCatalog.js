import { comparableTagName, normalizeProjectTags, projectTagCatalog } from '../../domain/tags/index.js';

function legacyTags(project, tasks) {
  return [...new Set(tasks
    .filter((task) => task.projectId === project?.id && String(task.keyword || '').trim() && String(task.keyword).trim() !== 'Yeni')
    .map((task) => String(task.keyword).trim()))].sort((a, b) => a.localeCompare(b, 'tr'));
}

/**
 * Katalogun formdaki karşılığı. Her girdi yerel ve değişmez bir kimlik taşır:
 * etiketin birincil anahtarı adıdır ve ad formda değişir. `origin` girdinin
 * yüklendiği andaki adıdır (yeni girdide `null`); yeniden adlandırmalar buradan
 * türetilir, ayrıca biriktirilmez.
 *
 * BOŞ katalog yetkilidir. Yalnızca katalog alanı hiç yoksa (eski anlık görüntü)
 * görevlerin anahtar sözcüklerinden türetilir.
 */
export function catalogEntries(project, tasks) {
  const tags = Array.isArray(project?.tagCatalog) || Array.isArray(project?.tags) ? projectTagCatalog(project) : legacyTags(project, tasks);
  return normalizeProjectTags(tags).map((tag) => ({ ...tag, entryId: `catalog-origin-${comparableTagName(tag.name)}`, origin: tag.name }));
}

/** Ad çakışmasını eler ve Türkçe alfabetik sıralar; yerel kimlikler korunur. */
export function sortCatalogEntries(entries) {
  const seen = new Set();
  return entries
    .map((entry) => ({ ...entry, name: String(entry.name || '').trim() }))
    .filter((entry) => {
      const key = comparableTagName(entry.name);
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((left, right) => left.name.localeCompare(right.name, 'tr'));
}

/** Kaydedilecek kanonik etiketler. */
export const catalogTags = (entries) => normalizeProjectTags(entries.map(({ name, color, icon }) => ({ name, color, icon })));

/** Eski → yeni ad eşlemeleri; kayıt sırasında görevlerin etiketi de taşınır. */
export const catalogRenames = (entries) => entries
  .filter((entry) => entry.origin && comparableTagName(entry.origin) !== comparableTagName(entry.name))
  .map((entry) => ({ from: entry.origin, to: entry.name }));

/**
 * Etiketlerin görev sayısı, kanonik adla. Girdi yüklendiği andaki adıyla sorulur:
 * formda yeniden adlandırılan etiket kullanılmıyor görünüp silinemez.
 */
export function catalogUsage(tasks, projectId) {
  const counts = new Map();
  for (const task of tasks) {
    if (task.projectId !== projectId || !task.keyword || task.keyword === 'Yeni') continue;
    const key = comparableTagName(task.keyword);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return (entry) => counts.get(comparableTagName(entry.origin || entry.name)) || 0;
}
