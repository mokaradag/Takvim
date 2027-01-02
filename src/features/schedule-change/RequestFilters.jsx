'use client';
import { useId, useState } from 'react';
import { DateInput } from '../../components/DateInput.jsx';
import { Icons } from '../../components/icons.jsx';
import { SearchableSelect } from '../../components/SearchableSelect.jsx';
import { isFieldActive } from './requestColumns.js';

function FilterField({ field, query, change }) {
  if (field.type === 'date') {
    return <>
      <label><span>İlk tarih</span><DateInput ariaLabel="İlk kayıt tarihi" value={query.from} onChange={(from) => change({ from })} /></label>
      <label><span>Son tarih</span><DateInput ariaLabel="Son kayıt tarihi" value={query.to} onChange={(to) => change({ to })} /></label>
    </>;
  }
  if (field.type === 'text') {
    return <label><span>{field.label}</span><input className="input" value={query[field.key]} placeholder={field.placeholder} onChange={(event) => change({ [field.key]: event.target.value })} /></label>;
  }
  return (
    <div>
      <span>{field.label}</span>
      <SearchableSelect compact style={{ width: '100%' }} ariaLabel={`${field.label} süzgeci`} value={query[field.key]} options={field.options}
        searchPlaceholder={`${field.label} ara`} onChange={(value) => change({ [field.key]: value })} />
    </div>
  );
}

/**
 * Arama ve süzgeçler. Gelen kutusunda bütün alanlar bölmede açılır; karar
 * tablosunda (`inHeadings`) alanlar sütun başlığındadır ve burada yalnızca
 * sütunu olmayan (`pinned`) alan kalır.
 */
export function RequestFilters({ query, change, onClear, fields, placeholder, inHeadings = false }) {
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const active = fields.filter((field) => isFieldActive(field, query)).length;
  return (
    <div className="request-controls">
      <div>
        <label className="topbar-search" data-tour="talep.ara">
          <Icons.Search size={14} aria-hidden="true" />
          <input type="search" aria-label="Taleplerde ara" value={query.search} placeholder={placeholder} onChange={(event) => change({ search: event.target.value })} />
        </label>
        {inHeadings && fields.filter((field) => field.pinned).map((field) => (
          <SearchableSelect key={field.key} compact ariaLabel={field.label} value={query[field.key]} options={field.options} onChange={(value) => change({ [field.key]: value })} />
        ))}
        {!inHeadings && (
          <button type="button" data-tour="talep.suzgec" className={`btn${active ? ' is-active' : ''}`} aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(!open)}>
            <Icons.Filter size={13} aria-hidden="true" />Süzgeçler{active > 0 && <b>{active}</b>}
          </button>
        )}
        {(active > 0 || query.search) && <button type="button" className="btn ghost" onClick={onClear}>Temizle</button>}
      </div>
      {!inHeadings && (
        <div id={panelId} data-tour="talep.alanlar" className="request-fields" hidden={!open}>
          {fields.map((field) => <FilterField key={field.key} field={field} query={query} change={change} />)}
        </div>
      )}
    </div>
  );
}
