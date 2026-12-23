'use client';
import { Icons } from '../../components/icons';
import { SearchableSelect } from '../../components/SearchableSelect';
import { comparableTagName, findProjectTag } from '../../domain/tags';
import { COLOR_MAP, dataInk } from '../../lib/colors';
import { canWriteProject } from '../../state/projectWritePolicy.js';

function tagOption(tag) {
  const TagIcon = Icons[tag.icon] || Icons.Flag;
  return {
    value: tag.name,
    label: tag.name,
    keywords: [tag.name],
    icon: <TagIcon size={13} style={{ color: dataInk(COLOR_MAP[tag.color] || 'var(--c-blue)') }} />
  };
}

/**
 * Görev etiketi: proje kataloğundan seçilen açılır liste.
 *
 * Kayıtlı değer asla sessizce değişmez. Katalogda karşılığı olmayan eski bir
 * etiket seçili görünür ve "katalogda yok" diye işaretlenir. Katalogda
 * bulunmayan yeni bir ad ancak kullanıcı listeden açıkça seçerse eklenir:
 * proje yetkisi varsa kayıtla birlikte kataloğa yazılır, yoksa yalnız bu
 * görevde kalır.
 */
export function TaskTagSelect({ value, project, tags, onChange, disabled = false, compact = false }) {
  const current = String(value || '').trim();
  const known = findProjectTag(tags, current);
  const extendsCatalog = canWriteProject(project);
  const options = tags.map(tagOption);
  if (current && !known) {
    options.unshift({ value: current, label: current, description: 'Katalogda yok', keywords: [current], icon: <Icons.Flag size={13} /> });
  }
  const createOption = (query) => (comparableTagName(current) === comparableTagName(query) || findProjectTag(tags, query) ? null : {
    value: query,
    label: extendsCatalog ? `“${query}” etiketini kataloğa ekle` : `“${query}” etiketini yalnız bu görevde kullan`,
    icon: <Icons.Plus size={13} />
  });

  return (
    <SearchableSelect
      value={known?.name || current}
      options={options}
      onChange={onChange}
      createOption={createOption}
      ariaLabel="Etiket"
      placeholder="Etiket seçin"
      searchPlaceholder={extendsCatalog ? 'Etiket ara veya yeni ad yazın' : 'Etiket ara'}
      emptyText={tags.length ? 'Eşleşen etiket bulunamadı.' : 'Bu projede etiket tanımlı değil. Eklemek için bir ad yazın.'}
      disabled={disabled || !project}
      compact={compact}
      allowClear
      clearLabel="Etiketi kaldır"
    />
  );
}
