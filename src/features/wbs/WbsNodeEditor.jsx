'use client';
import { useMemo, useState } from 'react';
import { ActionPanel, useSubmit } from '../../components/ActionPanel.jsx';
import { Icons } from '../../components/icons';
import { SearchableSelect } from '../../components/SearchableSelect';
import { StatusIcon } from '../../components/ui';
import { nextWbsChild } from '../../domain/wbsCodes.js';
import { fmt } from '../../scheduling/dates';
import { getStatus } from '../../scheduling/metrics';

/**
 * Düğümü başka bir dalın altına taşır. Sürükleme de buraya düşer: üst düğüm
 * değişince alt ağacın kodları yeniden yazıldığından sonuç önce gösterilir.
 * @param {{ parentId: string, index: number, after?: string } | null} props.drop bırakılan yer
 */
export function WbsMoveNode({ node, figures, childCount, options, wbs, drop, onMove, onClose, ...panel }) {
  const [parentId, setParentId] = useState(drop?.parentId || '');
  const [error, submit] = useSubmit(onClose);
  const parent = useMemo(() => (options.some((item) => item.value === parentId) && wbs.find((item) => item.id === parentId)) || null, [wbs, options, parentId]);
  const placed = drop && drop.parentId === parentId ? drop : null;
  const code = parent && nextWbsChild(wbs.filter((item) => item.id !== node.id), parent).code;
  const together = [childCount && `${childCount} alt düğüm`, figures.total && `${figures.total} görev`].filter(Boolean).join(' ve ');
  return (
    <ActionPanel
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
          {together && <li>Güncel görünümde {together} birlikte taşınır; tarihleri değişmez. Görev sayısı bilgi amaçlıdır.</li>}
        </ul>
      )}
    </ActionPanel>
  );
}

export function WbsDeleteNode({ node, onDelete, onClose, ...panel }) {
  const [error, submit] = useSubmit(onClose);
  return (
    <ActionPanel
      {...panel} label={`${node.name}: sil`} title={`“${node.name}” silinsin mi?`} icon={Icons.Trash} action="Sil" danger error={error}
      onClose={onClose} onSubmit={() => submit(() => onDelete(node))}
    >
      <ul className="plan-editor-notes"><li>Düğüm boş; görev ya da alt düğüm silinmez. Bu işlem geri alınamaz.</li></ul>
    </ActionPanel>
  );
}

/** Düğüme doğrudan bağlı görevleri başka bir düğüme taşır. `node` yoksa düğümsüz görevler listelenir. */
export function WbsMoveTasks({ node, tasks, options, todayKey, onMove, onClose, ...panel }) {
  const [chosen, setChosen] = useState(() => new Map(tasks.map((task) => [task.id, task])));
  const [target, setTarget] = useState('');
  const [error, submit] = useSubmit(onClose);
  // Panel açıkken listeden çıkan görev sessizce taşınmaz.
  const selected = tasks.filter((task) => chosen.has(task.id));
  const all = selected.length === tasks.length;
  const toggle = (task) => setChosen((current) => {
    const next = new Map(current);
    if (!next.delete(task.id)) next.set(task.id, task);
    return next;
  });
  const option = options.find((item) => item.value === target);
  return (
    <ActionPanel
      {...panel} label="Görevleri taşı" title={node ? `“${node.name}” görevlerini taşı` : 'Düğümü olmayan görevler'} icon={Icons.Hierarchy}
      action={selected.length ? `${selected.length} görevi taşı` : 'Taşı'} error={selected.length !== chosen.size ? 'Görev listesi değişti. Seçimi yenileyin.' : error} disabled={!option || !selected.length || selected.length !== chosen.size} onClose={onClose}
      onSubmit={() => submit(() => onMove(selected.map((task) => chosen.get(task.id)), node, { id: option.value, name: option.keywords[1] }))}
    >
      <div className="plan-editor-fields is-single">
        <SearchableSelect value={target} options={options} onChange={setTarget} disabled={panel.busy} ariaLabel="Hedef düğüm" placeholder="Hedef düğümü seçin" searchPlaceholder="Düğüm adı veya kodu ara" emptyText="Uygun düğüm yok." />
      </div>
      <label className="wbs-pick is-all"><input disabled={panel.busy} type="checkbox" checked={all} ref={(input) => { if (input) input.indeterminate = !all && selected.length > 0; }} onChange={() => setChosen(all ? new Map() : new Map(tasks.map((task) => [task.id, task])))} /> <span>Tümü</span><small>{tasks.length} görev</small></label>
      <ul className="wbs-pick-list">
        {tasks.map((task) => (
          <li key={task.id}>
            <label className="wbs-pick">
              <input disabled={panel.busy} type="checkbox" checked={chosen.has(task.id)} onChange={() => toggle(task)} />
              <StatusIcon id={getStatus(task, todayKey).id} size={14} />
              <span>{task.task}</span>
              <small>{task.plannedFinish && fmt(task.plannedFinish)}</small>
            </label>
          </li>
        ))}
      </ul>
    </ActionPanel>
  );
}
