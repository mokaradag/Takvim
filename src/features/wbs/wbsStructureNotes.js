const TEXT = Object.freeze({
  DUPLICATE_WBS_ID: 'Aynı kimlik birden çok düğümde kullanılıyor.',
  WBS_SELF_PARENT: 'Düğüm kendi üst düğümü olarak kayıtlı; kökte gösteriliyor.',
  MISSING_WBS_PARENT: 'Üst düğümü bulunamadı; kökte gösteriliyor.',
  CROSS_PROJECT_WBS_PARENT: 'Üst düğümü başka bir projede; kökte gösteriliyor.',
  WBS_CYCLE: 'Düğümler birbirinin altında döngü oluşturuyor.'
});

/** Ağaç denetiminin bulguları, düğümün adıyla. Tanınmayan bulgu gizlenmez. */
export const structureNotes = (issues, byId) => issues.map(({ code, nodeId }, index) => {
  const node = byId.get(nodeId);
  return { id: `${code}-${nodeId}-${index}`, text: TEXT[code] || 'Düğümün ağaçtaki yeri doğrulanamadı.', place: node ? `${node.code} ${node.name}` : null };
});
