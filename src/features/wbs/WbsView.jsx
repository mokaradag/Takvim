'use client';
import { useDeferredValue, useEffect, useId, useMemo, useReducer, useRef, useState } from 'react';
import { ActionMenu, AnchoredPopover } from '../../components/AnchoredPopover.jsx';
import { ActionNotice } from '../../components/ActionNotice.jsx';
import { Icons } from '../../components/icons';
import { Tooltip } from '../../components/ui-extras';
import { isCorporateProject } from '../../domain/projectTypes';
import { buildWbsTree, flattenWbsTree, selectWbsDescendantIds, selectWbsRollupIndex } from '../../domain/selectors/index.js';
import { validateWbsStructure } from '../../domain/validation/index.js';
import { useTodayKey } from '../../hooks/useTodayKey.js';
import { revealRow, rowsInView, useSteadyHead, useVisibleWindow } from '../../hooks/useVisibleWindow.js';
import { resolveProjectCalendar, resolveTaskCalendar } from '../../scheduling/calendars';
import { diffDays, fmt } from '../../scheduling/dates';
import { getStatus } from '../../scheduling/metrics';
import { useAppState } from '../../state/AppStateProvider';
import { useProjectSchedule, useTaskActions, useWorkspace, useWorkspaceTasks, useWorkspaceWbs } from '../../state/hooks';
import { canWriteProject } from '../../state/projectWritePolicy.js';
import { PlanStepper, PlanViewSwitch } from '../gantt/PlanControls.jsx';
import { baselineReaders, baselineSnapshots } from '../gantt/ganttFigures.js';
import { WbsDeleteNode, WbsMoveNode, WbsMoveTasks } from './WbsNodeEditor.jsx';
import { WbsNodePanel } from './WbsNodePanel.jsx';
import { WbsNameInput, WbsRow } from './WbsRow.jsx';
import { useWbsDrag } from './useWbsDrag.js';
import { useWbsWrites } from './useWbsWrites.js';
import { wbsLayout } from './wbsColumns.js';
import { createWbsDropIndex, wbsIndexChildren, wbsSiblingPlacement } from './wbsDragPolicy.js';
import { treeSpan, wbsNodeFigures } from './wbsNodeFigures.js';
import { wbsNodeOptions } from './wbsNodeOptions.js';
import { ancestorIds, expandedIdsForDepth, openingIds, searchTree, treeLevel, treeRows } from './wbsTree.js';
import { structureNotes } from './wbsStructureNotes.js';

/** Yapışkan başlığın yüksekliği; CSS `.wbs-head` ile aynıdır. */
const HEAD = 36;
/** Bu sayının altındaki ağaç tümüyle çizilir. */
const LARGE_ROW_COUNT = 120;
const NOTHING = Object.freeze({});
const CLOSED = new Set();

/** Proje Yapısı. Proje değişince görünüm durumu sıfırlanır; aynı projede veri yenilenince korunur. */
export function WbsView(props) {
  const { selectedProjectId } = useWorkspace();
  return <WbsBoard key={selectedProjectId} {...props} />;
}

function WbsBoard({ view, onViewChange, nodeId = null }) {
  const { selectedProject: project } = useWorkspace();
  const { session, calendars, baselines, taskBaselineSnapshots } = useAppState();
  const tasks = useWorkspaceTasks();
  const wbs = useWorkspaceWbs();
  const schedule = useProjectSchedule(project.id);
  const schedules = schedule?.tasks || NOTHING;
  const { openTask, reloadData } = useTaskActions();
  const todayKey = useTodayKey();
  const gridId = useId();
  const layout = wbsLayout(view);

  // Kurumsal kaynak (CN43N) yalnızca Gerçek Sistem kipinde vardır; yapısı oradan gelir.
  const corporate = String(session?.dataMode || '').toLowerCase() === 'actual' && isCorporateProject(project);
  const writable = canWriteProject(project);
  const editable = writable && !corporate;

  const [expandedIds, setExpandedIds] = useState(null);
  const [folds, setFolds] = useState(() => new Map());
  const [search, setSearch] = useState('');
  const query = useDeferredValue(search);
  const [activeId, setActiveId] = useState(nodeId);
  const [naming, setNaming] = useState(null);
  const [menu, setMenu] = useState(null);
  const [editor, setEditor] = useState(null);
  const [notesAnchor, setNotesAnchor] = useState(null);
  const scrollRef = useRef(null);
  const treeRef = useRef(null);
  const reveal = useRef(nodeId);
  const [, redraw] = useReducer((count) => count + 1, 0);

  // ── Ağaç ve satırlar ──────────────────────────────────────
  // Dizin ağaç değeri başına bir kez kurulur; sürükleme ve menüler ondan okur.
  const dropIndex = useMemo(() => createWbsDropIndex(wbs), [wbs]);
  const tree = useMemo(() => buildWbsTree(wbs), [wbs]);
  const ordered = useMemo(() => flattenWbsTree(tree), [tree]);
  if (!expandedIds && ordered.length) setExpandedIds(new Set([...openingIds(ordered), ...ancestorIds(ordered, nodeId)]));
  const expanded = expandedIds || CLOSED;
  const found = useMemo(() => searchTree(ordered, query), [ordered, query]);
  const rows = useMemo(() => treeRows(tree, { expanded, search: found, folds }), [tree, expanded, found, folds]);
  const { level, less, more } = useMemo(() => treeLevel(rows), [rows]);
  useEffect(() => {
    if (naming && (!editable || !dropIndex.byId.has(naming.original.id))) setNaming(null);
  }, [naming, editable, dropIndex]);
  const adding = naming?.kind === 'add' ? naming.parentId : null;
  // Ad alanı üst düğümün hemen altında açılır; uzun dalın sonunda ekran dışında kalmaz.
  const drawnRows = useMemo(() => {
    const at = adding == null ? -1 : rows.findIndex((row) => row.id === adding);
    return at < 0 ? rows : [...rows.slice(0, at + 1), { id: 'yeni-dugum', adding: true, depth: rows[at].depth + 1 }, ...rows.slice(at + 1)];
  }, [rows, adding]);
  const rowIndex = useMemo(() => new Map(drawnRows.map((row, index) => [row.id, index])), [drawnRows]);
  const rowOf = (id) => drawnRows[rowIndex.get(id)] || null;

  // ── Toplamlar ─────────────────────────────────────────────
  const calendar = useMemo(() => resolveProjectCalendar(project, calendars), [project, calendars]);
  const rollups = useMemo(() => {
    const snapshots = baselineSnapshots([project], baselines, taskBaselineSnapshots, tasks);
    return selectWbsRollupIndex(wbs, tasks, schedules, {
      isLate: (task) => getStatus(task, todayKey).id === 'overdue',
      calendarOf: (task) => resolveTaskCalendar(task, [project], calendars),
      ...baselineReaders(snapshots, tasks)
    });
  }, [project, calendars, baselines, taskBaselineSnapshots, wbs, tasks, schedules, todayKey]);
  const figuresOf = useMemo(() => {
    const cache = new Map();
    return (id) => {
      if (!cache.has(id)) cache.set(id, wbsNodeFigures(rollups.get(id), calendar));
      return cache.get(id);
    };
  }, [rollups, calendar]);
  const pathOf = useMemo(() => {
    const cache = new Map();
    return (node) => {
      if (cache.has(node.id)) return cache.get(node.id);
      const names = [];
      const seen = new Set([node.id]);
      for (let parent = dropIndex.byId.get(node.parentId); parent && !seen.has(parent.id); parent = dropIndex.byId.get(parent.parentId)) {
        seen.add(parent.id);
        names.unshift(parent.name);
      }
      cache.set(node.id, names.join(' / '));
      return cache.get(node.id);
    };
  }, [dropIndex]);
  const span = useMemo(() => treeSpan(tree.map((root) => rollups.get(root.id))), [tree, rollups]);
  const todayOffset = span ? diffDays(todayKey, span.start) : -1;
  const today = todayOffset >= 0 && todayOffset < span?.days ? ((todayOffset + 0.5) / span.days) * 100 : null;
  const loose = useMemo(() => tasks.filter((task) => task.wbsId == null || !dropIndex.byId.has(task.wbsId)), [tasks, dropIndex]);
  const notes = useMemo(() => structureNotes(validateWbsStructure(wbs), dropIndex.byId), [wbs, dropIndex]);
  useEffect(() => { if (!notes.length) setNotesAnchor(null); }, [notes.length]);

  // ── Kaydırma ──────────────────────────────────────────────
  useSteadyHead(scrollRef, drawnRows.length > 0);
  const [seen, measure] = useVisibleWindow(scrollRef, { enabled: drawnRows.length > LARGE_ROW_COUNT, ready: drawnRows.length > 0 });
  const [first, last] = rowsInView(seen, drawnRows.length, layout.row);
  const go = (id) => { setActiveId(id); reveal.current = id; };
  useEffect(() => {
    const index = reveal.current == null ? undefined : rowIndex.get(reveal.current);
    if (index == null) return;
    reveal.current = null;
    revealRow(scrollRef.current, { index, height: layout.row, head: HEAD });
    measure();
  });

  // ── Dallar ────────────────────────────────────────────────
  const fold = (id, open = !rowOf(id)?.open) => {
    if (found) setFolds((current) => new Map(current).set(id, open));
    else {
      setExpandedIds((current) => {
        const next = new Set(current);
        if (open) next.add(id); else next.delete(id);
        return next;
      });
    }
  };
  const changeSearch = (value) => { setSearch(value); setFolds(new Map()); };
  const showDepth = (depth) => setExpandedIds(expandedIdsForDepth(ordered, depth));
  const allClosed = rows.every((row) => !row.open);

  // ── Kayıtlar ──────────────────────────────────────────────
  const writes = useWbsWrites({ wbs, tasks, dropIndex, editable, writable });
  // Dalı kapanan etkin düğümün yerini görünen en yakın üst düğüm alır; dal açılınca kendisi döner.
  const active = useMemo(() => {
    const chosen = activeId == null ? null : dropIndex.byId.get(activeId) || null;
    const seen = new Set();
    let node = chosen;
    while (node && !rowIndex.has(node.id) && !seen.has(node.id)) {
      seen.add(node.id);
      node = dropIndex.byId.get(node.parentId);
    }
    return node && rowIndex.has(node.id) ? node : chosen;
  }, [activeId, dropIndex, rowIndex]);
  const reportFailure = (result, fallback) => {
    if (!result?.ok && !result?.busy) writes.fail(result?.error?.message || fallback);
    return result?.ok === true;
  };
  const closeNaming = () => {
    setNaming((current) => current === naming ? null : current);
    if (treeRef.current?.contains(document.activeElement)) treeRef.current.focus({ preventScroll: true });
  };
  const revealPath = (id) => {
    changeSearch('');
    setExpandedIds((current) => new Set([...current, ...ancestorIds(ordered, id), id]));
  };
  /** Yarım kalan ad taslağına döner: dalını açar, girişe odak verir, metni korur. */
  const resumeNaming = () => {
    revealPath(naming.original.id);
    reveal.current = adding == null ? naming.id : 'yeni-dugum';
    setNaming({ ...naming, draft: { ...naming.draft, focus: true } });
  };
  const startAdd = (node) => {
    if (writes.busy) return;
    if (naming) { resumeNaming(); return; }
    revealPath(node.id);
    if (node.id !== activeId) setActiveId(node.id);
    setNaming({ kind: 'add', draft: { value: '', focus: true }, parentId: node.id, original: dropIndex.byId.get(node.id) });
    reveal.current = 'yeni-dugum';
  };
  const startRename = (node) => {
    if (writes.busy) return;
    if (naming) { resumeNaming(); return; }
    revealPath(node.id);
    go(node.id);
    setNaming({ kind: 'rename', draft: { value: node.name, focus: true }, id: node.id, original: dropIndex.byId.get(node.id) });
  };
  const submitName = async (name) => {
    // Çakışan ekleme, üst düğümün güncel sürümüyle yeniden denenir; ilk deneme açılıştaki kayda bağlıdır.
    const node = (naming.retry && dropIndex.byId.get(naming.parentId)) || naming.original;
    if (naming.uncertain) {
      let refreshed;
      try { refreshed = await reloadData({ preserveFailedTaskUpdates: true }); }
      catch { refreshed = null; }
      writes.fail(refreshed?.ok && !refreshed.skipped
        ? 'Ağaç yenilendi. Eklemeyi kontrol edin. Yeni işlem başlatmak için Esc ile taslaktan vazgeçin.'
        : 'Ağaç yenilenemedi. Taslak korunuyor. Enter ile yalnızca verileri yeniden okuyabilirsiniz.');
      return false;
    }
    const result = await (naming.kind === 'add' ? writes.add(node, name) : writes.rename(node, name));
    if (result?.uncertain && naming.kind === 'add') {
      setNaming((current) => current?.draft === naming.draft ? { ...current, uncertain: true } : current);
      writes.fail('Ekleme doğrulanamadı. Taslak korunuyor. Enter ile eklemeyi yinelemeden ağacı yenileyin.');
      return false;
    }
    if (result?.error?.code === 'CONFLICT' && naming.kind === 'add') setNaming((current) => current === naming ? { ...current, retry: true } : current);
    const saved = reportFailure(result, 'Ad kaydedilemedi.');
    if (saved) closeNaming();
    return saved;
  };
  const deleteBlock = (node) => {
    const children = wbsIndexChildren(dropIndex, node.id).length;
    const { direct } = figuresOf(node.id);
    if (node.parentId == null) return 'Kök düğüm silinemez';
    if (children) return `${children} alt düğümü var`;
    return direct ? `${direct} görevi var` : null;
  };
  /** Kardeş sırası kodları değiştirmez ve geri alınır; hemen kaydedilir. */
  const reorder = async (node, index) => {
    if (!reportFailure(await writes.reorder(node, index), 'Sıra kaydedilemedi.')) return;
    // Yeni sıra çizildikten sonra kaydırılır; kayıt sürerken istek eski satırda tükenirdi.
    reveal.current = node.id;
    redraw();
  };
  /** Üst düğüm değişikliği alt ağacın kodlarını yeniden yazar; sonucu gösteren panelden onaylanır. */
  const beginEdit = (next) => {
    if (!writes.busy) setEditor({ ...next, tree: wbs, original: dropIndex.byId.get(next.node?.id) });
  };
  const askMove = (node, anchor, drop = null) => {
    const siblings = drop ? wbsIndexChildren(dropIndex, drop.parentId).filter((item) => item.id !== node.id) : [];
    beginEdit({ kind: 'move', node, anchor, drop: drop && { ...drop, siblings: siblings.length, after: siblings[drop.index - 1]?.name } });
  };
  const drag = useWbsDrag({
    onInvalid: writes.fail,
    enabled: editable && !writes.busy && !naming && !editor, wbs, dropIndex, rowOf, onExpand: (id) => fold(id, true),
    onDrop: ({ id, parentId, index }, anchor) => {
      const node = dropIndex.byId.get(id);
      setActiveId(id);
      if (parentId === node.parentId) reorder(node, index);
      else askMove(node, anchor, { parentId, index });
    }
  });

  // ── Eylemler ──────────────────────────────────────────────
  const rowElement = (id) => document.getElementById(`${gridId}-${id}`);
  const actionsFor = (node, anchor) => {
    const { direct } = figuresOf(node.id);
    const root = node.parentId == null;
    const { index: place, count } = wbsSiblingPlacement(dropIndex, node);
    return [
      editable && { label: 'Alt düğüm ekle', icon: Icons.Plus, tone: 'teal', hint: 'Insert', panel: true, onSelect: () => startAdd(node) },
      editable && { label: 'Yeniden adlandır', icon: Icons.Edit, tone: 'blue', hint: 'F2', panel: true, onSelect: () => startRename(node) },
      editable && { label: 'Başka dala taşı', icon: Icons.Hierarchy, tone: 'violet', disabled: root ? 'Kök düğüm taşınamaz' : null, panel: true, onSelect: (at = anchor) => askMove(node, at) },
      editable && !root && { label: 'Yukarı al', icon: Icons.ArrowUp, tone: 'blue', disabled: place > 0 ? null : 'Zaten ilk sırada', onSelect: () => reorder(node, place - 1) },
      editable && !root && { label: 'Aşağı al', icon: Icons.ArrowDown, tone: 'blue', disabled: place < count - 1 ? null : 'Zaten son sırada', onSelect: () => reorder(node, place + 1) },
      writable && direct > 0 && { label: 'Görevlerini taşı', icon: Icons.ArrowRight, tone: 'amber', panel: true, onSelect: (at = anchor) => beginEdit({ kind: 'tasks', node, anchor: at }) },
      editable && null,
      editable && { label: 'Sil', icon: Icons.Trash, danger: true, disabled: deleteBlock(node), onSelect: () => beginEdit({ kind: 'delete', node, anchor }) }
    ].filter((item) => item !== false);
  };
  const openMenu = (node, anchor) => {
    treeRef.current?.focus({ preventScroll: true });
    if (writes.busy) return;
    const items = actionsFor(node, anchor || scrollRef.current);
    if (items.length) setMenu({ anchor: anchor || scrollRef.current, label: `${node.name} eylemleri`, items });
  };
  const hasMenu = (id) => editable || (writable && figuresOf(id).direct > 0);

  const onClick = (event) => {
    const foldButton = event.target.closest('[data-fold]');
    if (foldButton) { treeRef.current?.focus({ preventScroll: true }); fold(foldButton.dataset.fold); return; }
    const row = rowOf(event.target.closest('[data-row]')?.dataset.row);
    if (!row || row.adding || event.target.closest('input')) return;
    setActiveId(row.id);
    const button = event.target.closest('[data-menu]');
    if (button) openMenu(row.node, button);
  };
  const onDoubleClick = (event) => {
    const row = rowOf(event.target.closest('.wbs-title')?.closest('[data-row]').dataset.row);
    if (row && !row.leaf) fold(row.id);
  };
  const onContextMenu = (event) => {
    const row = rowOf(event.target.closest('[data-row]')?.dataset.row);
    if (!row?.node || event.target.closest('input') || !hasMenu(row.id)) return;
    event.preventDefault();
    setActiveId(row.id);
    openMenu(row.node, { x: event.clientX, y: event.clientY });
  };
  /** Klavyeyle taşıma: yanındaki sıraya, önceki kardeşin altına ya da bir üst dala. */
  const moveByKey = (node, key) => {
    if (!editable || writes.busy) return;
    if (node.parentId == null) { writes.fail('Kök düğüm taşınamaz.'); return; }
    const { index: place, count } = wbsSiblingPlacement(dropIndex, node);
    if (key === 'ArrowUp' && place > 0) reorder(node, place - 1);
    if (key === 'ArrowDown' && place < count - 1) reorder(node, place + 1);
    if (key === 'ArrowRight' && place > 0) {
      const parentId = wbsIndexChildren(dropIndex, node.parentId)[place - 1].id;
      askMove(node, rowElement(node.id), { parentId, index: wbsIndexChildren(dropIndex, parentId).length });
    }
    const parent = dropIndex.byId.get(node.parentId);
    if (key === 'ArrowLeft' && parent?.parentId != null) askMove(node, rowElement(node.id), { parentId: parent.parentId, index: wbsSiblingPlacement(dropIndex, parent).index + 1 });
  };
  const onKeyDown = (event) => {
    if (search !== query || event.target !== event.currentTarget || event.ctrlKey || event.metaKey) return;
    if (event.altKey) {
      if (!event.shiftKey || !event.key.startsWith('Arrow') || !active || !rowIndex.has(active.id)) return;
      event.preventDefault();
      moveByKey(active, event.key);
      return;
    }
    const current = active ? rows.findIndex((row) => row.id === active.id) : -1;
    const row = rows[current];
    const page = Math.max(1, Math.floor(((scrollRef.current?.clientHeight || 0) - HEAD) / layout.row) - 1);
    const step = (index) => { const next = rows[Math.max(0, Math.min(rows.length - 1, index))]; if (next) go(next.id); };
    const foldable = row && !row.leaf;
    const keys = new Map([
      ['ArrowDown', () => step(current + 1)],
      ['ArrowUp', () => step(current < 0 ? 0 : current - 1)],
      ['PageDown', () => step(current + page)],
      ['PageUp', () => step(current - page)],
      ['Home', () => step(0)],
      ['End', () => step(rows.length - 1)],
      ['ArrowRight', () => { if (foldable && !row.open) fold(row.id, true); else step(current + 1); }],
      ['ArrowLeft', () => { if (foldable && row.open) fold(row.id, false); else if (row?.parentId != null) go(row.parentId); }],
      ['Enter', () => foldable && fold(row.id)],
      [' ', () => foldable && fold(row.id)],
      ['F2', () => row && editable && startRename(row.node)],
      ['Insert', () => row && editable && startAdd(row.node)],
      ['Delete', () => {
        if (!row || !editable || writes.busy) return;
        const block = deleteBlock(row.node);
        if (row.node.parentId == null) writes.fail(`${block}.`);
        else if (block) writes.fail(`“${row.node.name}” silinemez: ${block.toLocaleLowerCase('tr-TR')}.`);
        else beginEdit({ kind: 'delete', node: row.node, anchor: rowElement(row.id) });
      }],
      ['ContextMenu', () => {
        if (!row || !hasMenu(row.id)) return;
        go(row.id);
        openMenu(row.node, rowElement(row.id)?.querySelector('[data-menu]'));
      }]
    ]);
    const handle = keys.get(event.shiftKey && event.key === 'F10' ? 'ContextMenu' : event.key);
    if (!handle) return;
    event.preventDefault();
    handle();
  };

  // ── Çizim ─────────────────────────────────────────────────
  const drawn = drawnRows.slice(first, last).map((row, offset) => [row, first + offset]);
  // Sürüklenen satır ekrandan çıksa da yerinde kalır; kaldırılsaydı bırakma olayı gelmezdi.
  const held = drag.dragged && rowIndex.get(drag.dragged);
  if (held != null && held !== false && (held < first || held >= last)) drawn.push([drawnRows[held], held]);
  const nameIndex = naming && rowIndex.get(adding == null ? naming.id : 'yeni-dugum');
  if (nameIndex != null && nameIndex !== held && (nameIndex < first || nameIndex >= last)) {
    drawn.push([drawnRows[nameIndex], nameIndex]);
  }
  const headings = layout.columns.map(({ key, label, title, room }) => (
    <div key={key} role="columnheader" className={`wbs-cell is-${key} room-${room}`} title={title}>
      {key === 'span' && span ? <><span className="sr-only">Plan</span><span>{fmt(span.start, 'dd MMM yyyy')}</span><span>{fmt(span.finish, 'dd MMM yyyy')}</span></> : label}
    </div>
  ));
  const detail = layout.id === 'odak' ? active || tree[0] : null;
  const detailIndex = detail ? ordered.findIndex((row) => row.node.id === detail.id) : -1;
  const branchCodes = useMemo(() => {
    const codes = new Map();
    if (detailIndex < 0) return codes;
    const { depth } = ordered[detailIndex];
    for (let index = detailIndex; index < ordered.length && (index === detailIndex || ordered[index].depth > depth); index += 1) codes.set(ordered[index].node.id, ordered[index].node.code);
    return codes;
  }, [ordered, detailIndex]);
  const moveOptions = useMemo(() => {
    if (!editor || editor.kind === 'delete') return [];
    const blocked = new Set(editor.kind === 'move' ? [editor.node.id, editor.node.parentId, ...selectWbsDescendantIds(wbs, editor.node.id)] : [editor.node?.id]);
    return wbsNodeOptions(ordered).filter((option) => !blocked.has(option.value));
  }, [editor, ordered, wbs]);
  const editorNode = editor?.node && dropIndex.byId.get(editor.node.id);
  const invalidEditor = Boolean(editor && (
    (editor.kind === 'tasks' ? !writable : !editable) || (editor.node && !editorNode)
    || (editor.kind === 'delete' && (editorNode !== editor.original || deleteBlock(editorNode)))
    || (editor.drop && !writes.inPlace(editor.original, editor.drop.parentId, editor.tree))
  ));
  useEffect(() => { if (invalidEditor) setEditor(null); }, [invalidEditor]);
  const panel = editor && { anchor: editor.anchor || scrollRef.current, busy: writes.busy, restoreFocusRef: treeRef, onClose: () => setEditor((current) => current === editor ? null : current) };

  return (
    <section className="plan-page wbs-page" data-layout={layout.id} style={{ '--wbs-row': `${layout.row}px` }}>
      <div className="plan-toolbar" role="group" aria-label="Yapı araçları">
        <label className="topbar-search" data-tour="yapi.ara">
          <Icons.Search size={14} aria-hidden="true" />
          <input type="search" value={search} onChange={(event) => changeSearch(event.target.value)} placeholder="Düğüm adı veya kodu ara" aria-label="Düğüm adı veya kodu ara" />
        </label>
        {found && (
          <span className="plan-count">
            <span role="status">{found.count} düğüm</span>
            <button type="button" className="icon-btn" aria-label="Aramayı temizle" title="Aramayı temizle" onClick={() => changeSearch('')}><Icons.Close size={13} aria-hidden="true" /></button>
          </span>
        )}
        {!editable && (
          <Tooltip focusable content={corporate
            ? 'Kurumsal ağaç CN43N kaynağından eşitlenir ve buradan değiştirilemez. Görevler yine düğümler arasında taşınabilir.'
            : 'Ağacı düzenlemek için bu projede yazma yetkisi gerekir.'}
          >
            <span className="wbs-source" data-tour="yapi.kaynak">{corporate ? <Icons.Database size={15} className="tone-violet" aria-hidden="true" /> : <Icons.Lock size={15} className="tone-amber" aria-hidden="true" />} {corporate ? 'CN43N kaynağından' : 'Salt okunur'}</span>
          </Tooltip>
        )}
        <span className="plan-toolbar-gap" />
        {notes.length > 0 && (
          <button type="button" className="btn ghost sm" data-tour="yapi.notlar" aria-haspopup="dialog" aria-expanded={Boolean(notesAnchor)} onClick={(event) => setNotesAnchor(notesAnchor ? null : event.currentTarget)}>
            <Icons.Alert size={15} className="tone-amber" aria-hidden="true" /> {notes.length} not
          </button>
        )}
        <PlanViewSwitch view={layout.id} onViewChange={onViewChange} label="Yapı düzeni" />
        {!found && rows.length > 0 && <PlanStepper name="Açık düzey" value={level ? `Düzey ${level}` : 'Özel'} less={less} more={more} lessLabel="Bir düzey kapat" moreLabel="Bir düzey aç" onChange={showDepth} />}
        {editable && ordered.length > 0 && <button type="button" className="btn sm" data-tour="yapi.ekle" disabled={writes.busy} onClick={() => startAdd(active || tree[0])}><Icons.Plus size={15} className="tone-teal" aria-hidden="true" /> Düğüm ekle</button>}
      </div>

      <div className="plan-sheet wbs-sheet">
        <div className="wbs-stage">
          <div className="wbs-scroll" data-tour="yapi.agac" ref={scrollRef} onClick={onClick} onDoubleClick={onDoubleClick} onContextMenu={onContextMenu} {...drag.handlers}>
            <div
              ref={treeRef}
              role="treegrid"
              tabIndex={0}
              aria-label="İş dağılım ağacı"
              aria-rowcount={drawnRows.length + 1}
              aria-busy={writes.busy}
              aria-activedescendant={active && drawn.some(([row]) => row.id === active.id) ? `${gridId}-${active.id}` : undefined}
              onKeyDown={onKeyDown}
            >
              <div className="wbs-row wbs-head" role="row" aria-rowindex={1}>
                <div role="columnheader" className="wbs-name">
                  {!found && rows.some((row) => !row.leaf) && (
                    <button type="button" data-tour="yapi.hepsi" className={`plan-fold${allClosed ? ' is-closed' : ''}`} aria-label={allClosed ? 'Bütün dalları aç' : 'Bütün dalları kapat'} title={allClosed ? 'Bütün dalları aç' : 'Bütün dalları kapat'} onClick={() => showDepth(allClosed ? Infinity : 1)}>
                      <Icons.ChevronDown size={14} aria-hidden="true" />
                    </button>
                  )}
                  Dağılım ağacı
                </div>
                {headings}
                <div role="columnheader" className="wbs-cell is-more"><span className="sr-only">Eylemler</span></div>
              </div>
              <div role="rowgroup" className="wbs-body" style={{ height: drawnRows.length * layout.row }}>
                {drawn.map(([row, index]) => (
                  <div key={row.id} role="presentation" className="wbs-slot" style={{ top: index * layout.row }}>
                    {row.adding ? (
                      <div role="row" aria-level={row.depth + 1} aria-rowindex={index + 2} className="wbs-row is-adding" data-row={row.id}>
                        <div role="gridcell" className="wbs-name" style={{ '--depth': row.depth }}>
                          <span className="plan-fold" /><Icons.Plus size={14} className="tone-teal" aria-hidden="true" />
                          <WbsNameInput draft={naming.draft} uncertain={naming.uncertain} initial="" label="Yeni düğümün adı" busy={writes.busy} onSubmit={submitName} onCancel={closeNaming} />
                        </div>
                      </div>
                    ) : (
                      <WbsRow
                        row={row} position={index + 2} domId={`${gridId}-${row.id}`} columns={layout.columns}
                        figures={figuresOf(row.id)} path={pathOf(row.node)} span={span} today={today}
                        active={row.id === active?.id} menu={hasMenu(row.id)} movable={editable && row.node.parentId != null}
                        grabbed={drag.grabbed === row.id} dragged={drag.dragged === row.id} drop={drag.drop?.id === row.id ? drag.drop : null}
                        naming={naming?.kind === 'rename' && naming.id === row.id ? { draft: naming.draft, initial: naming.original.name, busy: writes.busy, onSubmit: submitName, onCancel: closeNaming } : null}
                      />
                    )}
                  </div>
                ))}
              </div>
            </div>
            {!rows.length && (
              <p className="plan-empty">{found ? 'Aramaya uyan düğüm yok.' : 'Bu proje için iş dağılım ağacı tanımlı değil.'}
                {found && <button type="button" className="btn sm" onClick={() => changeSearch('')}>Aramayı temizle</button>}
              </p>
            )}
          </div>
          {detail && (
            <WbsNodePanel
              available={Boolean(schedule && !schedule.error && project.accessLevel !== 'PARTIAL')}
              node={detail} path={pathOf(detail)} figures={figuresOf(detail.id)} nodes={branchCodes} tasks={tasks} todayKey={todayKey} onOpenTask={openTask}
              actions={actionsFor(detail).filter((item) => item?.panel && !item.disabled)}
            />
          )}
          <ActionNotice notice={writes.notice} onDismiss={writes.dismiss} />
        </div>
        {loose.length > 0 && (
          <footer className="plan-footline" data-tour="yapi.bagsiz">
            <span><b>{loose.length}</b> görev bir düğüme bağlı değil</span>
            {writable && ordered.length > 0 && <button type="button" className="btn sm" onClick={(event) => beginEdit({ kind: 'tasks', node: null, anchor: event.currentTarget })}><Icons.Hierarchy size={14} className="tone-amber" aria-hidden="true" /> Düğüme taşı</button>}
          </footer>
        )}
      </div>

      {menu && <ActionMenu {...menu} align={menu.anchor.getBoundingClientRect ? 'end' : 'start'} restoreFocusRef={treeRef} onClose={() => setMenu(null)} />}
      {notesAnchor && (
        <AnchoredPopover anchor={notesAnchor} align="end" label="Ağaç notları" className="plan-notes" restoreFocusRef={treeRef} onClose={() => setNotesAnchor(null)}>
          <ul>{notes.map((note) => <li key={note.id}>{note.text}{note.place && <small>{note.place}</small>}</li>)}</ul>
        </AnchoredPopover>
      )}
      {!invalidEditor && editor?.kind === 'move' && editorNode && (
        <WbsMoveNode key={editor.node.id}
          {...panel} node={editorNode} figures={figuresOf(editorNode.id)} childCount={selectWbsDescendantIds(wbs, editorNode.id).length} options={moveOptions} wbs={wbs} drop={editor.drop}
          onMove={async (node, parent, index) => {
            // Sürükleyerek gösterilen yer o anki ağaca bağlıdır; panelden seçilen hedef güncel ağaca.
            const placed = editor.drop?.parentId === parent.id;
            const result = await writes.moveUnder(placed ? editor.original : node, parent, index, placed ? editor.tree : wbs);
            // Taşınan düğüm kapalı dalda kaybolmaz.
            if (result?.ok) { revealPath(parent.id); go(node.id); }
            return result;
          }}
        />
      )}
      {!invalidEditor && editor?.kind === 'delete' && editorNode && <WbsDeleteNode {...panel} node={editorNode} onDelete={async (node) => {
        const result = await writes.remove(editor.original);
        if (result?.ok) go(node.parentId);
        return result;
      }} />}
      {!invalidEditor && editor?.kind === 'tasks' && (!editor.node || editorNode) && (
        <WbsMoveTasks key={editor.node?.id} {...panel} node={editorNode} tasks={editor.node ? tasks.filter((task) => task.wbsId === editor.node.id) : loose} options={moveOptions} todayKey={todayKey} onMove={writes.moveTasks} />
      )}
    </section>
  );
}
