function compareCodes(left, right) {
  return String(left || '').localeCompare(String(right || ''), 'tr', { numeric: true, sensitivity: 'base' });
}

export function compareWbsNodes(left, right) {
  const leftOrder = Number.isFinite(left?.sortOrder) ? left.sortOrder : Number.MAX_SAFE_INTEGER;
  const rightOrder = Number.isFinite(right?.sortOrder) ? right.sortOrder : Number.MAX_SAFE_INTEGER;
  if (leftOrder !== rightOrder) return leftOrder - rightOrder;

  const codeOrder = compareCodes(left?.code, right?.code);
  if (codeOrder !== 0) return codeOrder;

  const nameOrder = String(left?.name || '').localeCompare(String(right?.name || ''), 'tr', { sensitivity: 'base' });
  if (nameOrder !== 0) return nameOrder;
  return String(left?.id || '').localeCompare(String(right?.id || ''));
}

/** Eski kayıtlarda proje kimliği sayı, yenilerde metin olabilir; ikisi aynı projedir. */
const sameProject = (left, right) => String(left.projectId) === String(right.projectId);

export function selectProjectWbs(wbs, projectId) {
  if (!projectId) return [];
  const projectNodes = (wbs || []).filter((node) => String(node.projectId) === String(projectId));
  const nodesById = new Map(projectNodes.map((node) => [node.id, node]));
  return flattenWbsTree(buildWbsTree(projectNodes))
    .map(({ node }) => nodesById.get(node.id))
    .filter(Boolean);
}

export function selectWbsRoots(wbs, projectId = null) {
  const nodes = projectId ? selectProjectWbs(wbs, projectId) : [...(wbs || [])].sort(compareWbsNodes);
  const byId = new Map(nodes.map((node) => [node.id, node]));
  return nodes.filter((node) => {
    if (node.parentId == null) return true;
    const parent = byId.get(node.parentId);
    return !parent || !sameProject(parent, node) || parent.id === node.id;
  });
}

export function selectDefaultProjectWbs(wbs, projectId) {
  const roots = selectWbsRoots(wbs, projectId).filter((node) => node.parentId == null);
  return roots.length === 1 ? roots[0] : null;
}

/** Ağaç kurulumundaki geçerli ebeveyn bağı kuralı (tek tanım). */
function hasValidParentLink(node, parent) {
  return Boolean(parent) && sameProject(parent, node) && parent.id !== node.id;
}

/**
 * Bir düğümün doğrudan çocukları.
 *
 * Süzgeç `buildWbsTree` ve `selectWbsDescendantIds` ile AYNI geçerli-ebeveyn
 * kuralını uygular. Yalnızca `parentId` eşitliğine bakan eski süzgeç, ebeveyni
 * bulunmayan, BAŞKA bir projeye ait ya da kendisini ebeveyn gösteren bağları da
 * kabul ediyordu; üç seçici aynı WBS verisi için farklı çocuk kümeleri
 * döndürdüğünde ağaç ile sayımlar birbirini tutmuyordu.
 */
export function selectWbsChildren(wbs, parentId) {
  const nodes = wbs || [];
  const byId = new Map(nodes.map((node) => [node.id, node]));
  // KÖK sorgusu ayrı bir daldır. `parentId` boşken `byId.get(null)` `undefined`
  // döner ve `hasValidParentLink` her kök düğümü eler: seçici, `selectWbsRoots`
  // ile `buildWbsTree` kök kabul ederken BOŞ liste döndürüyordu. Geçerli-ebeveyn
  // kuralı yalnızca gerçek bir ebeveyn istendiğinde anlamlıdır.
  //
  // Kök ölçütü `selectWbsRoots` ile BİREBİR aynıdır: boş ebeveyn YA DA geçersiz
  // ebeveyn bağı. Yalnızca `parentId == null` süzülseydi ÖKSÜZ düğüm (ebeveyni
  // bulunmayan, başka projeye ait ya da kendini gösteren) hiçbir sorgudan
  // dönmezdi: kök sorgusu onu atar, kendi `parentId` değeriyle yapılan sorgu ise
  // `hasValidParentLink` ile eler. Bu, tam olarak yukarıdaki açıklamanın
  // kapatmayı amaçladığı çocuk-kümesi uyuşmazlığıdır.
  if (parentId == null) {
    return nodes
      .filter((node) => node.parentId == null || !hasValidParentLink(node, byId.get(node.parentId)))
      .slice()
      .sort(compareWbsNodes);
  }
  return nodes
    .filter((node) => node.parentId === parentId && hasValidParentLink(node, byId.get(node.parentId)))
    .slice()
    .sort(compareWbsNodes);
}

export function selectWbsDescendantIds(wbs, wbsId) {
  // Kenarlar `buildWbsTree` ile AYNI kuralla kurulur: başka bir projeye ait
  // ebeveyn bağı ağaçta kullanılmaz. İki yol farklı kenar kümesi izlediğinde
  // aynı düğüm için farklı görev sayısı ve ilerleme raporlanıyordu.
  const byId = new Map((wbs || []).map((node) => [node.id, node]));
  const childrenByParentId = new Map();
  for (const node of wbs || []) {
    const parent = node.parentId == null ? null : byId.get(node.parentId);
    if (!parent || !sameProject(parent, node) || parent.id === node.id) continue;
    const bucket = childrenByParentId.get(parent.id) || [];
    bucket.push(node);
    childrenByParentId.set(parent.id, bucket);
  }
  for (const children of childrenByParentId.values()) children.sort(compareWbsNodes);

  const visited = new Set([wbsId]);
  const descendants = [];
  const stack = [...(childrenByParentId.get(wbsId) || [])].reverse();

  while (stack.length) {
    const node = stack.pop();
    if (!node || visited.has(node.id)) continue;
    visited.add(node.id);
    descendants.push(node.id);
    const children = childrenByParentId.get(node.id) || [];
    for (let index = children.length - 1; index >= 0; index -= 1) stack.push(children[index]);
  }

  return descendants;
}

export function selectWbsAncestors(wbs, wbsId, byId = new Map((wbs || []).map((node) => [node.id, node]))) {
  const node = byId.get(wbsId);
  if (!node) return [];

  const ancestors = [];
  const visited = new Set([node.id]);
  let parentId = node.parentId;

  while (parentId != null) {
    if (visited.has(parentId)) break;
    visited.add(parentId);
    const parent = byId.get(parentId);
    if (!parent || !sameProject(parent, node)) break;
    ancestors.push(parent);
    parentId = parent.parentId;
  }

  return ancestors.reverse();
}

export function selectWbsPath(wbs, wbsId, byId) {
  const node = byId ? byId.get(wbsId) : (wbs || []).find((item) => item.id === wbsId);
  return node ? [...selectWbsAncestors(wbs, wbsId, byId), node] : [];
}

export function formatWbsPath(wbs, wbsId, byId) {
  return selectWbsPath(wbs, wbsId, byId)
    .map((node) => `${node.code} ${node.name}`.trim())
    .join(' / ');
}

export function buildWbsTree(wbs) {
  const nodes = [...(wbs || [])].sort(compareWbsNodes);
  const byId = new Map();
  for (const node of nodes) {
    if (!byId.has(node.id)) byId.set(node.id, node);
  }

  const childrenByParentId = new Map();
  const rootIds = [];

  for (const node of nodes) {
    const parent = node.parentId == null ? null : byId.get(node.parentId);
    if (!parent || !sameProject(parent, node) || parent.id === node.id) {
      rootIds.push(node.id);
      continue;
    }
    const bucket = childrenByParentId.get(parent.id) || [];
    bucket.push(node.id);
    childrenByParentId.set(parent.id, bucket);
  }

  for (const childIds of childrenByParentId.values()) {
    childIds.sort((leftId, rightId) => compareWbsNodes(byId.get(leftId), byId.get(rightId)));
  }

  const built = new Set();
  function buildNode(nodeId, ancestry = new Set()) {
    const node = byId.get(nodeId);
    if (!node) return null;
    if (ancestry.has(nodeId)) return { ...node, children: [], cycle: true };
    if (built.has(nodeId)) return null;

    built.add(nodeId);
    const nextAncestry = new Set(ancestry);
    nextAncestry.add(nodeId);
    const children = (childrenByParentId.get(nodeId) || [])
      .map((childId) => buildNode(childId, nextAncestry))
      .filter(Boolean);

    return { ...node, children };
  }

  const tree = [];
  const orderedRootIds = [...new Set(rootIds)].sort((leftId, rightId) => compareWbsNodes(byId.get(leftId), byId.get(rightId)));
  for (const rootId of orderedRootIds) {
    const root = buildNode(rootId);
    if (root) tree.push(root);
  }

  // Döngülü bileşenin doğal kökü olmayabilir; sonsuz özyineleme olmadan görünür tutulur.
  for (const node of nodes) {
    if (built.has(node.id)) continue;
    const root = buildNode(node.id);
    if (root) tree.push(root);
  }

  return tree;
}

export function flattenWbsTree(tree) {
  const rows = [];
  const visited = new Set();

  function visit(node, depth) {
    if (!node || visited.has(node.id)) return;
    visited.add(node.id);
    rows.push({ node, depth });
    for (const child of node.children || []) visit(child, depth + 1);
  }

  for (const root of tree || []) visit(root, 0);
  return rows;
}

export function selectTasksForWbs(tasks, wbs, wbsId, { includeDescendants = false } = {}) {
  const allowed = new Set([wbsId]);
  if (includeDescendants) {
    for (const descendantId of selectWbsDescendantIds(wbs, wbsId)) allowed.add(descendantId);
  }
  return (tasks || []).filter((task) => allowed.has(task.wbsId));
}

function taskProgress(task) {
  if (Number.isFinite(task?.progress)) return Math.min(100, Math.max(0, task.progress));
  return task?.status === 'done' ? 100 : 0;
}

/** Yuvarlanmış ilerleme; açık görev kaldıkça %100 yazılmaz. */
const shownProgress = (weighted, weight, complete) => (weight ? Math.min(complete ? 100 : 99, Math.round(weighted / weight)) : 0);

export function selectWbsTaskRollup(wbs, tasks, wbsId, taskSchedules = {}) {
  const subtreeTasks = selectTasksForWbs(tasks, wbs, wbsId, { includeDescendants: true });
  const directTasks = selectTasksForWbs(tasks, wbs, wbsId);
  const scheduled = subtreeTasks.filter((task) => task.plannedStart && task.plannedFinish);
  const weighted = subtreeTasks.reduce((total, task) => {
    const weight = Math.max(1, Number.isFinite(task.plannedDurationDays) ? task.plannedDurationDays : 1);
    return {
      weight: total.weight + weight,
      progress: total.progress + (taskProgress(task) * weight)
    };
  }, { weight: 0, progress: 0 });

  return {
    wbsId,
    taskCount: subtreeTasks.length,
    directTaskCount: directTasks.length,
    completedTaskCount: subtreeTasks.filter((task) => task.status === 'done').length,
    criticalTaskCount: subtreeTasks.filter((task) => taskSchedules?.[task.id]?.isCritical).length,
    progress: shownProgress(weighted.progress, weighted.weight, subtreeTasks.every((task) => task.status === 'done')),
    plannedStart: scheduled.length ? scheduled.reduce((min, task) => (task.plannedStart < min ? task.plannedStart : min), scheduled[0].plannedStart) : null,
    plannedFinish: scheduled.length ? scheduled.reduce((max, task) => (task.plannedFinish > max ? task.plannedFinish : max), scheduled[0].plannedFinish) : null
  };
}

const EMPTY_WBS_ROLLUP = Object.freeze({
  taskCount: 0,
  directTaskCount: 0,
  completedTaskCount: 0,
  criticalTaskCount: 0,
  progress: 0,
  plannedStart: null,
  plannedFinish: null
});

/** Boş bir toplulaştırma kaydı döndürür (bilinmeyen düğümler için). */
export function emptyWbsRollup(wbsId = null) {
  return { ...EMPTY_WBS_ROLLUP, wbsId };
}

const emptyTotal = () => ({
  taskCount: 0,
  directTaskCount: 0,
  completedTaskCount: 0,
  criticalTaskCount: 0,
  openCriticalTaskCount: 0,
  lateTaskCount: 0,
  baselineFinish: null,
  weight: 0,
  weightedProgress: 0,
  plannedStart: null,
  plannedFinish: null
});

const latest = (current, value) => (value && (current == null || value > current) ? value : current);
const earliest = (current, value) => (value && (current == null || value < current) ? value : current);

/** Görevi doğrudan bağlı olduğu toplama ekler. */
function addCalendar(total, calendar) {
  if (calendar === undefined) return;
  if (total.comparisonCalendar === undefined) total.comparisonCalendar = calendar;
  else if (total.comparisonCalendar !== calendar) total.comparisonCalendar = null;
}

function addTask(total, task, taskSchedules, { isLate, baselineFinishOf, inBaseline, calendarOf }) {
  total.taskCount += 1;
  total.directTaskCount += 1;
  if (task.status === 'done') total.completedTaskCount += 1;
  if (taskSchedules?.[task.id]?.isCritical) {
    total.criticalTaskCount += 1;
    if (task.status !== 'done') total.openCriticalTaskCount += 1;
  }
  if (isLate?.(task)) total.lateTaskCount += 1;
  const weight = Math.max(1, Number.isFinite(task.plannedDurationDays) ? task.plannedDurationDays : 1);
  total.weight += weight;
  total.weightedProgress += taskProgress(task) * weight;
  if (task.plannedStart && task.plannedFinish) {
    total.plannedStart = earliest(total.plannedStart, task.plannedStart);
    total.plannedFinish = latest(total.plannedFinish, task.plannedFinish);
    // Baz plandan sonra eklenen iş de bitişi geciktirir; yalnız baz planı hiç
    // olmayan proje karşılaştırmanın dışında kalır.
    const baseline = baselineFinishOf?.(task);
    if (baseline || inBaseline?.(task)) {
      total.baselineFinish = latest(total.baselineFinish, baseline);
      total.comparableFinish = latest(total.comparableFinish, task.plannedFinish);
      addCalendar(total, calendarOf?.(task));
    }
  }
}

/** Alt düğümün toplamını üst düğüme katar; doğrudan bağlı görev sayısı üste geçmez. */
function addTotal(total, child) {
  for (const key of ['taskCount', 'completedTaskCount', 'criticalTaskCount', 'openCriticalTaskCount', 'lateTaskCount', 'weight', 'weightedProgress']) total[key] += child[key];
  total.baselineFinish = latest(total.baselineFinish, child.baselineFinish);
  addCalendar(total, child.comparisonCalendar);
  if (child.comparableFinish) total.comparableFinish = latest(total.comparableFinish, child.comparableFinish);
  total.plannedStart = earliest(total.plannedStart, child.plannedStart);
  total.plannedFinish = latest(total.plannedFinish, child.plannedFinish);
}

function toRollup({ weight, weightedProgress, lateTaskCount, baselineFinish, ...total }, { isLate, baselineFinishOf }) {
  return {
    ...total,
    progress: shownProgress(weightedProgress, weight, total.completedTaskCount === total.taskCount),
    ...(isLate && { lateTaskCount }),
    ...(baselineFinishOf && { baselineFinish })
  };
}

/** Proje, dağılım düğümü ve çizelge aynı görev kümesini aynı ağırlıklarla toplar. */
export function taskRollup(tasks, schedules = {}, readers = {}) {
  const total = emptyTotal();
  for (const task of tasks) addTask(total, task, schedules, readers);
  return toRollup(total, readers);
}

/**
 * Projelerin görev toplamları, tek geçişte. Dağılım düğümleriyle aynı kural:
 * düğümü olmayan görev de projesine sayılır.
 * @returns {Map<string, object>} proje kimliği → toplulaştırma; görevi olmayan proje haritada yoktur
 */
export function selectProjectRollupIndex(tasks, taskSchedules = {}, readers = {}) {
  const totals = new Map();
  for (const task of tasks || []) {
    const projectId = readers.projectKey ? readers.projectKey(task) : task.projectId;
    if (!totals.has(projectId)) totals.set(projectId, emptyTotal());
    addTask(totals.get(projectId), task, taskSchedules, readers);
  }
  return new Map([...totals].map(([id, total]) => [id, toRollup(total, readers)]));
}

/**
 * Tüm dağılım düğümlerinin görev toplulaştırmasını TEK geçişte hesaplar.
 *
 * `selectWbsTaskRollup` düğüm başına tüm ağacı ve görev listesini yeniden
 * tarar; kurumsal projelerde 38 bin düğümle bu, satır başına doğrusal maliyet
 * demektir ve tablo açıldığında tarayıcı yanıt veremez hâle geliyordu. Burada
 * çocuklar üstlerinden önce işlenir (DFS sırasının tersi), böylece maliyet
 * düğüm + görev sayısı ile doğrusal kalır.
 *
 * @param {{ isLate?: (task: object) => boolean, baselineFinishOf?: (task: object) => string }} [readers] geciken sayısı ve baz plan bitişi yalnız okuyucusu verildiğinde hesaplanır
 * @returns {Map<string, object>} düğüm kimliği → toplulaştırma
 */
export function selectWbsRollupIndex(wbs, tasks, taskSchedules = {}, readers = {}) {
  const tree = buildWbsTree(wbs);
  const rows = flattenWbsTree(tree);
  // Çocuk kenarları AĞACIN kendisinden okunur, ham `parentId` alanından değil.
  // `buildWbsTree` başka projeye ait ya da döngü kapatan bağı kullanmaz; böyle
  // bir çocuk ayrı bir kök olarak satırlarda ebeveyninden ÖNCE gelebiliyor,
  // ters DFS ebeveyni önce işleyince çocuğun toplamı henüz hesaplanmamış
  // oluyor ve o alt ağaç sessizce düşüyordu.
  const childIdsByParent = new Map();
  const seen = new Set();
  const collectEdges = (node) => {
    if (!node || seen.has(node.id)) return;
    seen.add(node.id);
    const children = node.children || [];
    if (children.length) childIdsByParent.set(node.id, children.map((child) => child.id));
    for (const child of children) collectEdges(child);
  };
  for (const root of tree) collectEdges(root);

  const directTasksByWbsId = new Map();
  for (const task of tasks || []) {
    if (task?.wbsId == null) continue;
    const bucket = directTasksByWbsId.get(task.wbsId) || [];
    bucket.push(task);
    directTasksByWbsId.set(task.wbsId, bucket);
  }

  const totals = new Map();
  // DFS sırasının tersi: her düğüm, çocukları hesaplandıktan sonra işlenir.
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const { node } = rows[index];
    const total = emptyTotal();
    for (const task of directTasksByWbsId.get(node.id) || []) addTask(total, task, taskSchedules, readers);
    for (const childId of childIdsByParent.get(node.id) || []) if (totals.has(childId)) addTotal(total, totals.get(childId));
    totals.set(node.id, total);
  }
  return new Map([...totals].map(([wbsId, total]) => [wbsId, { wbsId, ...toRollup(total, readers) }]));
}
