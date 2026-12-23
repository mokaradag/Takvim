'use client';
import { SearchableSelect } from '../../components/SearchableSelect';

/** Satırın sonundaki kişi seçici: sorumlusuz işte "Ata", kişinin işinde "Devret". */
export function AssignSelect({ task, fromId = null, quickAssign }) {
  if (!quickAssign.canAssign(task)) return null;
  return (
    <SearchableSelect
      className="team-assign"
      value=""
      options={quickAssign.optionsFor(task)}
      onChange={(personId) => quickAssign.assign(task, personId, fromId)}
      placeholder={fromId == null ? 'Ata' : 'Devret'}
      searchPlaceholder="Ad, sicil, unvan veya birimle ara"
      emptyText="Eşleşen personel bulunamadı."
      ariaLabel={`${task.task}: ${fromId == null ? 'sorumlu ata' : 'başka kişiye devret'}`}
      disabled={quickAssign.busy}
      maxVisible={60}
      compact
    />
  );
}
