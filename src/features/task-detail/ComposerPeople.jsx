'use client';
import { useRef } from 'react';
import { Icons } from '../../components/icons';
import { SearchableSelect } from '../../components/SearchableSelect';
import { Avatar } from '../../components/ui';

/** Yeni görevin sorumluları; aynı adlı iki kişi sicilleriyle ayrılır. */
export function ComposerPeople({ assignees, people, options, editable, lastLocked, onAdd, onRemove }) {
  const addRef = useRef(null);
  return (
    <div className="composer-people">
      {assignees.map((record) => (
        <span key={record.key} className="composer-person">
          <Avatar name={record.name} person={record.person} size="sm" />
          <span>{record.name}{record.id != null && editable && (
            assignees.some((other) => other !== record && other.name === record.name)
            || people.some((other) => other.name === record.name)
          ) && ` · ${record.id}`}</span>
          {editable && record.id != null && (
            <button
              type="button"
              onClick={() => { onRemove(record); addRef.current?.focus(); }}
              disabled={lastLocked}
              aria-label={`${record.name}${assignees.some((other) => other !== record && other.name === record.name) ? ' · ' + record.id : ''} kaldır`}
              title={lastLocked ? 'Görevde en az bir sorumlu kalmalıdır.' : undefined}
            >
              <Icons.Close size={11} />
            </button>
          )}
        </span>
      ))}
      {editable && (
        <SearchableSelect
          value=""
          buttonRef={addRef}
          options={options}
          onChange={onAdd}
          ariaLabel="Sorumlu ekle"
          placeholder="Sorumlu ekle"
          searchPlaceholder="Ad, sicil, unvan veya birimle ara"
          emptyText="Eklenebilecek başka personel bulunamadı."
          maxVisible={60}
          compact
          style={{ width: 190 }}
        />
      )}
    </div>
  );
}
