/** Yeni alt düğümün kodu ve sırası; ekleme de taşıma da bu kuralı kullanır. */
export function nextWbsChild(wbs, parent) {
  const siblings = (wbs || []).filter((node) => node.parentId === parent.id);
  const maxOrder = siblings.reduce((max, node) => Math.max(max, Number.isFinite(node.sortOrder) ? node.sortOrder : 0), 0);
  const maxSegment = siblings.reduce((max, node) => {
    const segment = Number.parseInt(String(node.code || '').split('.').at(-1), 10);
    return Number.isFinite(segment) ? Math.max(max, segment) : max;
  }, 0);
  const next = Math.max(maxOrder, maxSegment, siblings.length) + 1;
  return { code: `${parent.code}.${next}`, sortOrder: next };
}
