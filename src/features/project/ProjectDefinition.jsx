'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActionPanel } from '../../components/ActionPanel.jsx';
import { DateInput } from '../../components/DateInput';
import { Icons } from '../../components/icons';
import { SearchableSelect } from '../../components/SearchableSelect';
import { Avatar } from '../../components/ui';
import { InfoButton } from '../../components/ui-extras';
import { createPersonLookup } from '../../components/avatarIdentity.js';
import { ProjectColorPicker } from '../../components/project/ProjectColorPicker';
import { isCorporateProject, projectTypeMeta } from '../../domain/projectTypes';
import { useUnloadedTasks } from '../../state/hooks';
import { ProjectTags } from './ProjectTags.jsx';
import { catalogEntries, catalogRenames, catalogTags, catalogUsage } from './projectTagCatalog.js';

const personLabel = (person) => (person.employeeNo ? `${person.employeeNo} · ${person.name}` : person.name);

function projectForm(project, people, tasks) {
  return {
    code: project.code || '',
    name: project.name || '',
    source: project.source || 'manual',
    leadId: project.leadId || createPersonLookup(people).byName(project.lead)?.id || '',
    dataDate: project.dataDate || '',
    color: project.color || 'blue',
    tags: catalogEntries(project, tasks)
  };
}

const sameTags = (left, right) => left.length === right.length
  && left.every((tag, index) => ['name', 'color', 'icon', 'origin'].every((key) => tag[key] === right[index][key]));
const sameValue = (field, left, right) => (field === 'tags' ? sameTags(left, right) : left === right);

/** Kayıt reddedilse de bağlantı kopsa da sonuç aynı biçimdedir. */
const settled = (write, message) => write().catch(() => ({ ok: false, error: { message } }));

function DeleteProject({ removal, restoreFocusRef, onSubmit, onClose }) {
  return (
    <ActionPanel
      anchor={removal.anchor} label="Projeyi sil" title={`“${removal.project.name}” silinsin mi?`} icon={Icons.Trash} action="Sil" danger
      busy={removal.busy} error={removal.error} restoreFocusRef={restoreFocusRef} onSubmit={onSubmit} onClose={onClose}
    >
      <ul className="plan-editor-notes"><li>Projede görev yok. Silinen proje listelerden kalkar.</li></ul>
    </ActionPanel>
  );
}

/**
 * Projenin tanımı: kimliği, sorumlusu, veri tarihi, rengi ve etiket kataloğu.
 * Kurumsal projede kod, ad ve sorumlu kaynak sistemden gelir ve değişmez.
 */
export function ProjectDefinition({ active = true, project, people, tasks, onSave, onDelete, isSystemAdmin }) {
  const defaults = useMemo(() => projectForm(project, people, tasks), [project, people, tasks]);
  const personOptions = useMemo(() => people
    .slice()
    .sort((left, right) => left.name.localeCompare(right.name, 'tr'))
    .map((person) => ({
      value: person.id,
      label: personLabel(person),
      description: person.role || null,
      group: [person.organization?.directorate, person.organization?.department, person.organization?.unit].filter(Boolean).join(' / '),
      keywords: [person.name, person.employeeNo, person.username, person.role, person.team],
      icon: <Avatar name={person.name} person={person} size="sm" />
    })), [people]);
  // Görevler yenilendiğinde yalnızca kullanıcının düzenlediği alanlar önceliklidir.
  const [edits, setEdits] = useState({});
  const originals = useRef({});
  const form = { ...defaults, ...edits };
  const [saving, setSaving] = useState(false);
  const [removal, setRemoval] = useState(null);
  const [message, setMessage] = useState(null);
  const incomplete = useUnloadedTasks().count > 0 || project.accessLevel === 'PARTIAL';
  const corporate = isCorporateProject(project);
  const taskCount = tasks.filter((task) => String(task.projectId) === String(project.id)).length;
  const manager = people.find((person) => String(person.id) === String(form.leadId)) || null;
  const type = projectTypeMeta(project.projectTypeCode, project.projectTypeName);
  const TypeIcon = Icons[type.icon] || Icons.Layers;
  const usageOf = useMemo(() => catalogUsage(tasks, project.id), [tasks, project.id]);
  const canDelete = isSystemAdmin && !corporate && !incomplete && !saving && taskCount === 0;
  const current = useRef(project);
  current.current = project;
  const codeInput = useRef(null);
  // Süren silmenin kilidi ve sonucu burada durur; sekme değişince kaybolmaz. Onay
  // bekleyen panel ise sekmeyle, proje kaydıyla ya da silme koşuluyla birlikte kapanır.
  useEffect(() => {
    if (!removal || removal.busy) return;
    if (canDelete && removal.project === project && (active || removal.error)) return;
    if (removal.error) setMessage({ failed: true, text: removal.error });
    setRemoval(null);
  }, [active, canDelete, project, removal]);
  const remove = async () => {
    setRemoval((item) => ({ ...item, busy: true, error: '' }));
    const result = await settled(() => onDelete(project.id), 'Proje silinemedi.');
    setRemoval((item) => (!item || result?.ok ? null : { ...item, project: current.current, busy: false, error: result?.error?.message || 'Proje silinemedi.' }));
  };
  const dirty = Object.keys(edits).length > 0;

  const setValue = (field, value) => {
    setMessage(null);
    if (!Object.hasOwn(edits, field)) originals.current[field] = defaults[field];
    setEdits(({ [field]: previous, ...others }) => (sameValue(field, defaults[field], value) ? others : { ...others, [field]: value }));
  };

  const submit = async (event) => {
    event.preventDefault();
    if (saving || !dirty || incomplete) return;
    if (Object.keys(edits).some((field) => !sameValue(field, originals.current[field], defaults[field]))) {
      setMessage({ failed: true, text: 'Düzenlenen alan başka bir işlemle değişti. Değişiklikleri geri alıp güncel değerleri inceleyin.' });
      return;
    }
    setSaving(true);
    setMessage(null);
    const result = await settled(() => onSave({ ...form, tags: catalogTags(form.tags), tagRenames: catalogRenames(form.tags) }), 'Proje bilgileri kaydedilemedi.');
    setSaving(false);
    if (result?.ok) setEdits({});
    setMessage(result?.ok ? { text: 'Proje kaydedildi.' } : { failed: true, text: result?.error?.message || 'Proje bilgileri kaydedilemedi.' });
  };

  return (
    <form className="project-definition" onSubmit={submit}>
      <div className="project-identity">
        <div className="project-fields">
          <label className="project-field">
            <span>Proje kodu</span>
            <input ref={codeInput} className="input" value={form.code} onChange={(event) => setValue('code', event.target.value)} disabled={saving || corporate} placeholder="İsteğe bağlı" />
          </label>
          <label className="project-field">
            <span>Proje adı</span>
            <input className="input" value={form.name} title={form.name} onChange={(event) => setValue('name', event.target.value)} disabled={saving || corporate} />
          </label>
          <div className="project-field">
            <span>
              Veri tarihi <span className="muted">(isteğe bağlı)</span>
              <InfoButton title="Veri tarihi">İlerleme kesim tarihi: gerçekleşme ve ilerleme bilgilerinin hangi güne kadar geçerli sayıldığını gösterir.</InfoButton>
            </span>
            <DateInput value={form.dataDate} onChange={(value) => setValue('dataDate', value)} ariaLabel="Veri tarihi" allowEmpty disabled={saving} />
          </div>
          <div className="project-field">
            <span>
              Proje sorumlusu
              {corporate && <InfoButton title="Proje sorumlusu">Kurumsal kayıttaki PROJECT_MANAGER rolünden otomatik alınır; bu ekrandan değiştirilemez.</InfoButton>}
            </span>
            {corporate ? (
              <div className="input project-lead">{manager ? <><Avatar name={manager.name} person={manager} size="sm" /><span>{personLabel(manager)}</span></> : <span>Kaynak sistemde tanımlı değil</span>}<Icons.Lock size={13} aria-hidden="true" /></div>
            ) : (
              <SearchableSelect
                value={form.leadId}
                options={personOptions}
                onChange={(leadId) => setValue('leadId', leadId)}
                ariaLabel="Proje sorumlusu"
                placeholder={people.length ? 'Proje sorumlusu seçin' : 'Kişi bulunamadı'}
                searchPlaceholder="Ad, sicil, unvan veya birimle ara"
                disabled={saving || !people.length}
                maxVisible={60}
              />
            )}
          </div>
        </div>

        <ProjectColorPicker value={form.color} onChange={(color) => setValue('color', color)} disabled={saving} />

        <p className="project-note"><TypeIcon size={14} aria-hidden="true" /> {type.name} ({type.code}). {corporate ? 'Kurumsal kayıt; kodu, adı ve sorumlusu kaynak sistemden gelir.' : 'Uygulamada tanımlandı.'}</p>
      </div>

      {incomplete
        ? <p className="project-note" role="status"><Icons.Lock size={13} aria-hidden="true" /> Görevlerin tamamı görünmediği için etiket kullanımı doğrulanamıyor ve proje değiştirilemiyor.</p>
        : <ProjectTags active={active} values={form.tags} usageOf={usageOf} disabled={saving} onChange={(tags) => setValue('tags', tags)} />}

      <footer>
        {isSystemAdmin && !corporate && (
          <span className="project-delete">
            <button type="button" className="btn ghost" disabled={incomplete || saving || taskCount > 0 || Boolean(removal?.busy)} onClick={(event) => setRemoval({ anchor: event.currentTarget, project })}><Icons.Trash size={13} aria-hidden="true" /> Projeyi sil</button>
            {taskCount > 0 && <small>{taskCount} görev bulunduğu için proje silinemez.</small>}
          </span>
        )}
        {message && <p className={message.failed ? 'is-failed' : undefined} role={message.failed ? 'alert' : 'status'}>{message.text}</p>}
        <button type="button" className="btn ghost" disabled={!dirty || saving} onClick={() => { setEdits({}); setMessage(null); }}>Geri al</button>
        <button type="submit" className="btn primary" disabled={incomplete || !dirty || saving || (!corporate && !people.length)}><Icons.Save size={14} aria-hidden="true" /> {saving ? 'Kaydediliyor…' : 'Kaydet'}</button>
      </footer>
      {active && removal && (removal.busy || (canDelete && removal.project === project)) && <DeleteProject removal={removal} restoreFocusRef={codeInput} onSubmit={remove} onClose={() => setRemoval(null)} />}
    </form>
  );
}
