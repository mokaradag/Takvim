import { formatWbsPath } from '../../domain/selectors/index.js';

/**
 * Dağılım düğümlerinin seçici seçenekleri; ağaç sırası ve derinlik korunur.
 * @param {{ node: object, depth: number }[]} rows `flattenWbsTree` çıktısı
 * @param {object[]} wbs yolun okunduğu düğümler
 */
export function wbsNodeOptions(rows, wbs) {
  return rows.map(({ node, depth }) => ({
    value: node.id,
    label: `${'— '.repeat(depth)}${node.code} · ${node.name}`,
    description: formatWbsPath(wbs, node.id),
    keywords: [node.code, node.name]
  }));
}
