'use client';
import { useMemo, useState } from 'react';
import { AnchoredPopover } from '../../components/AnchoredPopover.jsx';
import { Icons } from '../../components/icons';
import { SearchableSelect } from '../../components/SearchableSelect';
import { StatusIcon } from '../../components/ui';
import { nextWbsChild } from '../../domain/wbsCodes.js';
import { fmt } from '../../scheduling/dates';
import { getStatus } from '../../scheduling/metrics';

/** Kaydı bekler; başarısızsa panel açık kalır ve nedeni yazılır. */
function useSubmit(onClose) {
  const [error, setError] = useState('');
  const submit = async (write) => {
    setError('');
    const result = await write();
    if (result?.ok) onClose();
    else if (!result?.busy) setError(result?.error?.message || 'Kayıt tamamlanamadı.');
  };
  return [error, submit];
}

function Panel({ anchor, label, title, busy, error, action, icon: Icon, danger, disabled, restoreFocusRef, onSubmit, onClose, children }) {
  return (
    <AnchoredPopover anchor={anchor} label={label} className="plan-editor" onClose={onClose} locked={busy} restoreFocusRef={restoreFocusRef}>
      <h3>{title}</h3>
      {children}
      {error && <p className="plan-editor-error" role="alert">{error}</p>}
      <footer>
        <button type="button" className="btn ghost" disabled={busy} onClick={onClose}>Vazgeç</button>
        <button type="button" className={`btn ${danger ? 'danger' : 'primary'}`} disabled={busy || disabled} aria-busy={busy} onClick={onSubmit}><Icon size={14} aria-hidden="true" /> {busy ? 'Kaydediliyor…' : action}</button>
      </footer>
    </AnchoredPopover>
  );
}

/**
 * Düğümü başka bir dalın altına taşır. Sürükleme de buraya düşer: üst düğüm
 * değişince alt ağacın kodları yeniden yazıldığından sonuç önce gösterilir.
 * @param {{ parentId: string, index: number, after?: string } | null} props.drop bırakılan yer
 */
export function WbsMoveNode({ node, figures, childCount, options, wbs, drop, onMove, onClose, ...panel }) {
  const [parentId, setParentId] = useState(drop?.parentId || '');
  const [error, submit] = useSubmit(onClose);
  const parent = useMemo(() => wbs.find((item) => item.id === parentId) || null, [wbs, parentId]);
  const placed = drop && drop.parentId === parentId ? drop : null;
  const code = parent && nextWbsChild(wbs.filter((item) => item.id !== node.id), parent).code;
  const together = [childCount && `${childCount} alt düğüm`, figures.total && `${figures.total} görev`].filter(Boolean).join(' ve ');
  return (
    <Panel
      {...panel} label={`${node.name}: üst düğüm`} title={`“${node.name}” nereye taşınsın?`} icon={Icons.Hierarchy} action="Taşı" error={error}
      disabled={!parent} onClose={onClose} onSubmit={() => submit(() => onMove(node, parent, placed?.index))}
    >
      <div className="plan-editor-fields is-single">
        <SearchableSelect value={parentId} options={options} onChange={setParentId} disabled={panel.busy} ariaLabel="Yeni üst düğüm" placeholder="Yeni üst düğümü seçin" searchPlaceholder="Düğüm adı veya kodu ara" emptyText="Uygun üst düğüm yok." />
      </div>
      {parent && (
        <ul className="plan-editor-notes">
          <li>Kodu {node.code} yerine <b>{code}</b> olur{childCount > 0 && ', alt düğümlerin kodları da değişir'}.</li>
          <li>{placed?.after ? `“${placed.after}” düğümünden sonra yer alır.` : placed?.index === 0 && placed.siblings ? 'İlk sırada yer alır.' : 'Son sırada yer alır.'}</li>
          {together && <li>{together} birlikte taşınır; tarihleri değişmez.</li>}
        </ul>
      )}
    </Panel>
  );
}

export function WbsDeleteNode({ node, onDelete, onClose, ...panel }) {
  const [error, submit] = useSubmit(onClose);
  return (
    <Panel
      {...panel} label={`${node.name}: sil`} title={`“${node.name}” silinsin mi?`} icon={Icons.Trash} action="Sil" danger error={error}
      onClose={onClose} onSubmit={() => submit(() => onDelete(node))}
    >
      <ul className="plan-editor-notes"><li>Düğüm boş; görev ya da alt düğüm silinmez. Bu işlem geri alınamaz.</li></ul>
    </Panel>
  );
}

/** Düğüme doğrudan bağlı görevleri başka bir düğüme taşır. `node` yoksa düğümsüz görevler listelenir. */
export function WbsMoveTasks({ node, tasks, options, todayKey, onMove, onClose, ...panel }) {
  const [chosen, setChosen] = useState(() => new Set(tasks.map((task) => task.id)));
  const [target, setTarget] = useState('');
  const [error, submit] = useSubmit(onClose);
  // Panel açıkken listeden çıkan görev sessizce taşınmaz.
  const selected = tasks.filter((task) => chosen.has(task.id));
  const all = selected.length === tasks.length;
  const toggle = (id) => setChosen((current) => {
    const next = new Set(current);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  const option = options.find((item) => item.value === target);
  return (
    <Panel
      {...panel} label="Görevleri taşı" title={node ? `“${node.name}” görevlerini taşı` : 'Düğümü olmayan görevler'} icon={Icons.Hierarchy}
      action={selected.length ? `${selected.length} görevi taşı` : 'Taşı'} error={error} disabled={!option || !selected.length} onClose={onClose}
      onSubmit={() => submit(() => onMove(selected.map((task) => task.id), node, { id: option.value, name: option.keywords[1] }))}
    >
      <div className="plan-editor-fields is-single">
        <SearchableSelect value={target} options={options} onChange={setTarget} disabled={panel.busy} ariaLabel="Hedef düğüm" placeholder="Hedef düğümü seçin" searchPlaceholder="Düğüm adı veya kodu ara" emptyText="Uygun düğüm yok." />
      </div>
      <label className="wbs-pick is-all"><input type="checkbox" checked={all} ref={(input) => { if (input) input.indeterminate = !all && selected.length > 0; }} onChange={() => setChosen(all ? new Set() : new Set(tasks.map((task) => task.id)))} /> <span>Tümü</span><small>{tasks.length} görev</small></label>
      <ul className="wbs-pick-list">
        {tasks.map((task) => (
          <li key={task.id}>
            <label className="wbs-pick">
              <input type="checkbox" checked={chosen.has(task.id)} onChange={() => toggle(task.id)} />
              <StatusIcon id={getStatus(task, todayKey).id} size={14} />
              <span>{task.task}</span>
              <small>{task.plannedFinish && fmt(task.plannedFinish)}</small>
            </label>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
