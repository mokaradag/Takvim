'use client';
import { useGuardedWrite } from '../../hooks/useGuardedWrite.js';
import { useTaskActions, useWbsActions } from '../../state/hooks';
import { wbsSiblingPlacement } from './wbsDragPolicy.js';

/**
 * Yapıdan yapılan kayıtlar ve geri alma.
 *
 * Yeni bir yazma ya da yetki yolu açmaz; ağaç ilkesi istemcide denetler, sunucu
 * her değişikliği yeniden doğrular. Kayıt karamsardır: yanıt gelene kadar
 * görünen ağaç eskidir, bu yüzden ikinci bir yapı değişikliği başlatılmaz.
 */
export function useWbsWrites({ wbs, tasks, dropIndex }) {
  const { addWbsChild, renameWbs, moveWbsNode, deleteWbs } = useWbsActions();
  const { moveTasksToWbs } = useTaskActions();
  const { run, busy, notice, setNotice } = useGuardedWrite();
  const fail = (message) => setNotice({ text: message, failed: true });

  const add = (parent, name) => run(() => addWbsChild(parent.id, name), { text: `“${name}” ${parent.name} altına eklendi.` });
  const rename = (node, name, undone = false) => run(() => renameWbs(node.id, name), {
    text: undone ? `Düğümün adı yeniden “${name}”.` : `Düğümün yeni adı “${name}”.`,
    revert: undone ? null : { kind: 'name', id: node.id, now: name, before: node.name }
  });
  const remove = (node) => run(() => deleteWbs(node.id), { text: `“${node.name}” silindi.` });
  /** Üst düğüm değişince kod yeniden türetilir; eski kod geri gelmeyeceği için geri alma sunulmaz. */
  const moveUnder = (node, parent, index) => run(() => moveWbsNode(node.id, parent.id, index), { text: `“${node.name}” ${parent.name} altına taşındı.` });
  const reorder = (node, index, undone = false) => run(() => moveWbsNode(node.id, node.parentId, index), {
    text: undone ? `“${node.name}” önceki sırasına döndü.` : `“${node.name}” yeni sırasında.`,
    revert: undone ? null : { kind: 'order', id: node.id, now: index, before: wbsSiblingPlacement(dropIndex, node).index }
  });
  const moveTasks = (ids, source, target, undone = false) => run(() => moveTasksToWbs(ids, target.id), {
    text: undone ? `${ids.length} görev önceki düğümüne döndü.` : `${ids.length} görev ${target.name} altına taşındı.`,
    revert: undone || !source ? null : { kind: 'tasks', ids, now: target, before: source }
  });

  const { revert, ...message } = notice || {};
  /** Kayıt bu arada başkasınca değiştiyse geri alma sunulmaz. */
  const undoing = () => {
    if (!revert) return null;
    if (revert.kind === 'tasks') {
      const moved = new Set(revert.ids);
      const intact = wbs.some((node) => node.id === revert.before.id)
        && tasks.reduce((count, task) => count + (moved.has(task.id) && task.wbsId === revert.now.id ? 1 : 0), 0) === moved.size;
      return intact ? () => moveTasks(revert.ids, revert.now, revert.before, true) : null;
    }
    const node = dropIndex.byId.get(revert.id);
    if (!node) return null;
    if (revert.kind === 'name') return node.name === revert.now ? () => rename(node, revert.before, true) : null;
    return wbsSiblingPlacement(dropIndex, node).index === revert.now ? () => reorder(node, revert.before, true) : null;
  };
  const revertChange = undoing();
  const undo = revertChange && (async () => {
    const result = await revertChange();
    if (!result.ok && !result.busy) fail(result.error?.message || 'Değişiklik geri alınamadı.');
  });

  return { add, rename, remove, moveUnder, reorder, moveTasks, busy, fail, notice: notice && { ...message, undo }, dismiss: () => setNotice(null) };
}
