'use client';
import { useRef, useState } from 'react';
import { AnchoredPopover } from '../../components/AnchoredPopover.jsx';
import { Icons } from '../../components/icons';
import { PROJECT_COLOR_LABELS } from '../../components/project/ProjectColorPicker';
import { DEFAULT_TAG_ICON, TAG_COLOR_KEYS, TAG_ICON_KEYS, comparableTagName, defaultTagColor } from '../../domain/tags';
import { COLOR_MAP } from '../../lib/colors';
import { sortCatalogEntries } from './projectTagCatalog.js';

/** Simge adları kayıtta İngilizce anahtardır; ekranda Türkçe okunur. */
const ICON_LABELS = {
  Flag: 'Bayrak', Target: 'Hedef', Sparkle: 'Parıltı', Alert: 'Uyarı', Check: 'Onay', Clock: 'Saat', Diamond: 'Elmas', Layers: 'Katman',
  Link: 'Bağ', Briefcase: 'Çanta', Coin: 'Para', Hours: 'Süre', Database: 'Veri', Wand: 'Değnek', Gift: 'Hediye', Compass: 'Pusula'
};
const tagColor = (tag) => COLOR_MAP[tag.color] || COLOR_MAP[defaultTagColor(tag.name)];

function TagEditor({ anchor, restoreFocusRef, tag, count, taken, onPatch, onRemove, onClose }) {
  const [name, setName] = useState(tag.name);
  const [error, setError] = useState('');
  const rename = () => {
    const next = name.trim();
    if (!next || next === tag.name) { setName(tag.name); return true; }
    if (taken(next)) { setError(`“${next}” adında bir etiket katalogda zaten var.`); return false; }
    onPatch({ name: next });
    return true;
  };
  const finish = () => { if (rename()) onClose(); };
  return (
    <AnchoredPopover anchor={anchor} label={`${tag.name} etiketi`} className="plan-editor tag-editor" onClose={onClose} restoreFocusRef={restoreFocusRef}>
      <label className="project-field">
        <span>Etiket adı</span>
        <input className="input" value={name} aria-invalid={Boolean(error)} onChange={(event) => { setName(event.target.value); setError(''); }} onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); finish(); } }} />
      </label>
      {error && <p className="plan-editor-error" role="alert">{error}</p>}
      <div role="group" aria-label="Etiket rengi" className="tag-colors">
        {TAG_COLOR_KEYS.map((key) => <button key={key} type="button" aria-label={PROJECT_COLOR_LABELS[key]} title={PROJECT_COLOR_LABELS[key]} aria-pressed={tag.color === key} style={{ '--tag-color': COLOR_MAP[key] }} onClick={() => onPatch({ color: key })} />)}
      </div>
      <div role="group" aria-label="Etiket simgesi" className="tag-icons" style={{ '--tag-color': tagColor(tag) }}>
        {TAG_ICON_KEYS.map((key) => {
          const Icon = Icons[key];
          return <button key={key} type="button" aria-label={ICON_LABELS[key]} title={ICON_LABELS[key]} aria-pressed={(tag.icon || DEFAULT_TAG_ICON) === key} onClick={() => onPatch({ icon: key })}><Icon size={16} aria-hidden="true" /></button>;
        })}
      </div>
      <footer>
        <button type="button" className="btn ghost sm" disabled={count > 0} onClick={onRemove}><Icons.Trash size={13} aria-hidden="true" /> Kaldır</button>
        {count > 0 && <small>{count} görevde kullanılıyor; kaldırmadan önce bu görevleri başka bir etikete taşıyın.</small>}
        <button type="button" className="btn primary sm" onClick={finish}>Tamam</button>
      </footer>
    </AnchoredPopover>
  );
}

/**
 * Etiket kataloğu: projede seçilebilen etiketlerin adı, rengi ve simgesi.
 * Değişiklikler projenin taslağına yazılır, projeyle birlikte kaydedilir.
 * Sekme gizliyken (`active` değilken) yazılan ad durur, düzenleyici kapanır.
 */
export function ProjectTags({ active = true, values, usageOf, disabled, onChange }) {
  const [draft, setDraft] = useState('');
  const [note, setNote] = useState('');
  const [editing, setEditing] = useState(null);
  const nextId = useRef(0);
  const nameInput = useRef(null);
  const change = (next) => onChange(sortCatalogEntries(next));
  const taken = (name, exceptId = null) => values.some((item) => item.entryId !== exceptId && comparableTagName(item.name) === comparableTagName(name));
  const edited = editing && !disabled && values.find((tag) => tag.entryId === editing.entryId && tag.name === editing.name);
  if (editing && !active) setEditing(null);
  else if (editing && !edited) {
    setEditing(null);
    setNote('Etiket değişti. Güncel katalogdan yeniden seçin.');
  }

  const add = () => {
    const name = draft.trim();
    if (!name) return;
    if (taken(name)) { setNote(`“${name}” adında bir etiket katalogda zaten var.`); return; }
    const used = new Set(values.map((tag) => tag.entryId));
    do { nextId.current += 1; } while (used.has(`catalog-new-${nextId.current}`));
    change([...values, { name, color: undefined, icon: undefined, entryId: `catalog-new-${nextId.current}`, origin: null }]);
    setDraft('');
  };

  return (
    <section aria-labelledby="project-tags-title" className="project-tags">
      <h3 id="project-tags-title"><Icons.Flag size={15} className="tone-amber" aria-hidden="true" /> Etiket kataloğu</h3>
      <p>Görevlerde yalnızca buradaki etiketler seçilir. Adı değişen etiket, kaydedince görevlerde de değişir.</p>
      {values.length > 0 && (
        <ul>
          {values.map((tag) => {
            const Icon = Icons[tag.icon] || Icons[DEFAULT_TAG_ICON];
            const count = usageOf(tag);
            return (
              <li key={tag.entryId}>
                <button type="button" disabled={disabled} aria-haspopup="dialog" style={{ '--tag-color': tagColor(tag) }} onClick={(event) => setEditing({ entryId: tag.entryId, name: tag.name, anchor: event.currentTarget })}>
                  <Icon size={15} aria-hidden="true" /><b>{tag.name}</b><small>{count ? `${count} görev` : 'kullanılmıyor'}</small>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <div className="project-tag-add">
        <input ref={nameInput} className="input" value={draft} disabled={disabled} placeholder="Yeni etiket adı" aria-label="Yeni etiket adı" onChange={(event) => { setDraft(event.target.value); setNote(''); }} onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); add(); } }} />
        <button type="button" className="btn" disabled={disabled || !draft.trim()} onClick={add}><Icons.Plus size={13} aria-hidden="true" /> Etiket ekle</button>
      </div>
      {note && <p className="plan-editor-error" role="alert">{note}</p>}
      {active && edited && (
        <TagEditor
          key={edited.entryId}
          anchor={editing.anchor}
          restoreFocusRef={nameInput}
          tag={edited}
          count={usageOf(edited)}
          taken={(name) => taken(name, edited.entryId)}
          onPatch={(changes) => change(values.map((item) => (item.entryId === edited.entryId ? { ...item, ...changes } : item)))}
          onRemove={() => { setEditing(null); change(values.filter((item) => item.entryId !== edited.entryId)); }}
          onClose={() => setEditing(null)}
        />
      )}
    </section>
  );
}
