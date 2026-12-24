'use client';
import { selectWbsDescendantIds } from '../../domain/selectors/wbsSelectors.js';
import { useGuardedWrite } from '../../hooks/useGuardedWrite.js';
import { useTaskActions, useWbsActions } from '../../state/hooks';
import { samePlacement, sameRecords, stalePlan } from '../../state/planningIntent.js';
import { wbsSiblingPlacement } from './wbsDragPolicy.js';

/**
 * Yapıdan yapılan kayıtlar ve geri alma.
 *
 * Yeni bir yazma ya da yetki yolu açmaz; ağaç ilkesi istemcide denetler, sunucu
 * her değişikliği yeniden doğrular. Kayıt karamsardır: yanıt gelene kadar
 * görünen ağaç eskidir, bu yüzden ikinci bir yapı değişikliği başlatılmaz.
 */
export function useWbsWrites({ wbs, tasks, dropIndex, editable, writable }) {
  const { addWbsChild, renameWbs, moveWbsNode, deleteWbs } = useWbsActions();
  const { moveTasksToWbs } = useTaskActions();
  const { run, busy, notice, setNotice } = useGuardedWrite();
  const fail = (message) => setNotice({ text: message, failed: true });

  const add = (parent, name) => run(() => addWbsChild(parent.id, name, { nodes: [parent] }), { text: `“${name}” ${parent.name} altına eklendi.` });
  const rename = (node, name, undone = false) => run(() => renameWbs(node.id, name, { nodes: [node] }), {
    text: undone ? `Düğümün adı yeniden “${name}”.` : `Düğümün yeni adı “${name}”.`,
    revert: undone ? null : { kind: 'name', id: node.id, now: name, before: node.name }
  });
  const remove = (node) => run(() => deleteWbs(node.id, { nodes: [node] }), { text: `“${node.name}” silindi.` });
  /** Üst düğüm değişince kod yeniden türetilir; eski kod geri gelmeyeceği için geri alma sunulmaz. */
  const placement = (node, parentId, tree) => {
    const parents = new Set([node.parentId, parentId]);
    if (node.parentId !== parentId) {
      parents.add(node.id);
      for (const id of selectWbsDescendantIds(tree, node.id)) parents.add(id);
    }
    const nodes = tree.filter((item) => parents.has(item.id) || parents.has(item.parentId));
    return { nodes, parentIds: [...parents] };
  };
  /** `tree` onaylanan ağaçtır; yerleşimi değiştiyse kayıt başlamaz. */
  const inPlace = (node, parentId, tree) => tree === wbs || samePlacement(placement(node, parentId, tree), wbs);
  const moveUnder = (node, parent, index, tree) => run(() => moveWbsNode(node.id, parent.id, index, placement(node, parent.id, tree)), { text: `“${node.name}” ${parent.name} altına taşındı.` });
  const reorder = (node, index, undone = false) => run(() => moveWbsNode(node.id, node.parentId, index, placement(node, node.parentId, wbs)), {
    text: undone ? `“${node.name}” önceki sırasına döndü.` : `“${node.name}” yeni sırasında.`,
    revert: undone ? null : { kind: 'order', id: node.id, parentId: node.parentId, now: index, before: wbsSiblingPlacement(dropIndex, node).index }
  });
  const moveTasks = (selected, source, target, undone = false) => {
    const ids = selected.map((item) => item.id);
    const nodes = wbs.filter((item) => item.id === source?.id || item.id === target.id);
    return run(() => nodes.length === (source ? 2 : 1)
      ? moveTasksToWbs(ids, target.id, { tasks: selected, nodes }) : stalePlan(), {
      text: undone ? `${ids.length} görev önceki düğümüne döndü.` : `${ids.length} görev ${target.name} altına taşındı.`,
      revert: undone || !source ? null : { kind: 'tasks', ids, now: target, before: source }
    });
  };

  const { revert, ...message } = notice || {};
  /** Kayıt bu arada başkasınca değiştiyse geri alma sunulmaz. */
  const undoing = () => {
    if (!revert || !samePlacement(revert.confirmed, wbs)) return null;
    if (revert.kind === 'tasks') {
      const moved = new Set(revert.ids);
      const intact = writable && sameRecords(revert.confirmed.tasks, tasks) && wbs.some((node) => node.id === revert.before.id)
        && tasks.reduce((count, task) => count + (moved.has(task.id) && task.wbsId === revert.now.id ? 1 : 0), 0) === moved.size;
      return intact ? () => moveTasks(revert.confirmed.tasks, revert.now, revert.before, true) : null;
    }
    const node = dropIndex.byId.get(revert.id);
    if (!node || !editable) return null;
    if (revert.kind === 'name') return node.name === revert.now ? () => rename(node, revert.before, true) : null;
    return node.parentId === revert.parentId && wbsSiblingPlacement(dropIndex, node).index === revert.now ? () => reorder(node, revert.before, true) : null;
  };
  const revertChange = undoing();
  const undo = revertChange && (async () => {
    const result = await revertChange();
    if (!result.ok && !result.busy) fail(result.error?.message || 'Değişiklik geri alınamadı.');
  });

  return { add, rename, remove, inPlace, moveUnder, reorder, moveTasks, busy, fail, notice: notice && { ...message, undo }, dismiss: () => setNotice(null) };
}
