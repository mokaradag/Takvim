/**
 * Dağılım ağacının görünüm durumu: açık dallar, düzeyler, arama ve çizilecek
 * satırlar. Saf işlevlerdir; `rows` girdileri `flattenWbsTree` sırasındadır.
 */

/** Büyük ağacın açılışında görünen düzey sayısı; kurumsal ağaç on binlerce düğüm taşır. */
export const DEFAULT_WBS_DEPTH = 2;
/** Bu sayıya kadar düğümü olan ağaç tümüyle açık başlar. */
export const SMALL_TREE = 40;

/** `depth`: görünecek düzey sayısı. 1 yalnızca kökleri, 2 onların çocuklarını da gösterir. */
export function expandedIdsForDepth(rows, depth) {
  const expanded = new Set();
  for (const { node, depth: rowDepth } of rows || []) {
    if (rowDepth + 1 < depth && (node.children || []).length > 0) expanded.add(node.id);
  }
  return expanded;
}

export const openingIds = (rows) => expandedIdsForDepth(rows, rows.length <= SMALL_TREE ? Infinity : DEFAULT_WBS_DEPTH);

/** Düğümün üst dalları; düğüm görünsün diye açılır. `rows` derinlik sırasındadır. */
export function ancestorIds(rows, id) {
  const path = [];
  for (const { node, depth } of rows) {
    path.length = depth;
    if (node.id === id) return path;
    path.push(node.id);
  }
  return [];
}

const nodeText = (node) => [node.code, node.name, node.outlineCode].filter(Boolean).join('\n').toLocaleLowerCase('tr-TR');

/** Aramaya uyan düğümler ve onların üst dalları; arama boşsa `null`. */
export function searchTree(rows, query) {
  const needle = String(query || '').trim().toLocaleLowerCase('tr-TR');
  if (!needle) return null;
  const shown = new Set();
  const path = [];
  let count = 0;
  for (const { node, depth } of rows) {
    path.length = depth;
    path.push(node.id);
    if (!nodeText(node).includes(needle)) continue;
    count += 1;
    for (const id of path) shown.add(id);
  }
  return { shown, count };
}

/**
 * Çizilecek satırlar. Ararken yalnızca eşleşenler ve üst dalları kalır; kişinin
 * elle açtığı dal (`folds`) bütün çocuklarını gösterir.
 */
export function treeRows(tree, { expanded, search = null, folds = new Map() }) {
  const rows = [];
  const visit = (node, depth, parentId) => {
    const children = (node.children || []).filter((child) => !child.cycle);
    const chosen = search ? folds.get(node.id) : expanded.has(node.id);
    const drawn = search && !chosen ? children.filter((child) => search.shown.has(child.id)) : children;
    const open = children.length > 0 && (chosen ?? drawn.length > 0);
    rows.push({ id: node.id, node, depth, parentId, leaf: !children.length, open });
    if (open) for (const child of drawn) visit(child, depth + 1, node.id);
  };
  for (const root of tree) if (!search || search.shown.has(root.id)) visit(root, 0, null);
  return rows;
}

/**
 * Görünen satırların düzeyi. Dallar farklı düzeylerde açıksa `level` boştur;
 * `less` ve `more` bir düzey kapatan ve açan derinliktir, yapılamıyorsa `null`.
 */
export function treeLevel(rows) {
  let closed = Infinity;
  let open = -1;
  let deepest = 0;
  for (const row of rows) {
    deepest = Math.max(deepest, row.depth);
    if (row.leaf) continue;
    if (row.open) open = Math.max(open, row.depth);
    else closed = Math.min(closed, row.depth);
  }
  return { level: open < closed ? deepest + 1 : null, less: deepest || null, more: closed === Infinity ? null : closed + 2 };
}
