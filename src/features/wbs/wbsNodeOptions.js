/**
 * Dağılım düğümlerinin seçici seçenekleri; ağaç sırası ve derinlik korunur.
 * Yol, satırların ağaç sırasından tek geçişte okunur.
 * @param {{ node: object, depth: number }[]} rows `flattenWbsTree` çıktısı
 */
export function wbsNodeOptions(rows) {
  const path = [];
  return rows.map(({ node, depth }) => {
    path.length = depth;
    path.push(`${node.code} ${node.name}`.trim());
    return { value: node.id, label: `${'— '.repeat(depth)}${node.code} · ${node.name}`, description: path.join(' / '), keywords: [node.code, node.name] };
  });
}
