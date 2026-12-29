'use client';
import { useModalFocusTrap } from '../../hooks/useModalFocusTrap.js';
import { useEffect, useLayoutEffect, useId, useMemo, useRef, useState } from 'react';
import { AssistantMark } from '../AssistantMark.jsx';
import { Icons } from '../icons';
import { navigationItems, PAGE_META } from './navigation';

/** Çizilen görev satırı sınırı: on binlerce görevde de her tuşta liste hemen gelir. */
const TASK_ROW_LIMIT = 50;

const GROUPS = [['nav', 'Sayfalar'], ['cmd', 'Komutlar'], ['task', 'Görevler']];

const rowKey = (item) => `${item.kind}:${item.task?.id ?? item.id ?? item.label}`;
const mixedCase = text => text.replace(/ı/g, 'i');
const mixedQuery = text => /[\s-]/u.test(text) ? mixedCase(text) : null;
const lowerTr = (text) => text.toLocaleLowerCase('tr-TR');

/** Aranan metin; Türkçe ve düz küçük harfiyle birlikte, her tuşta yeniden çevrilmesin diye saklanır. */
const searchable = (item) => {
  const label = item.label.normalize('NFC');
  const text = `${label} ${item.sub || ''}`.normalize('NFC');
  return { ...item, label, tr: lowerTr(text), mixed: mixedCase(lowerTr(text)), plain: text.toLowerCase(), trName: lowerTr(label).length, plainName: label.toLowerCase().length };
};

/** 5: Türkçe tam ad, 4: genel tam ad, 3: karma tam ad, 2: aranan metin adda geçer, 1: yalnız açıklamada veya proje adında geçer, 0: eşleşme yok. */
function matchScore(text, query, length, exact) {
  const at = text.indexOf(query);
  if (at < 0) return 0;
  if (at === 0 && query.length === length) return exact;
  return at + query.length <= length ? 2 : 1;
}

function rank(item, tr, plain, mixed) {
  return Math.max(matchScore(item.tr, tr, item.trName, 5), matchScore(item.plain, plain, item.plainName, 4),
    mixed ? matchScore(item.mixed, mixed, item.trName, 3) : 0);
}

/** Eşleşen satırlar; adı eşleşenler önce, kalanlar kendi sırasıyla. */
function matching(rows, query) {
  if (!query) return { rows, score: 0 };
  // Türkçe büyük/küçük harf kuralı: `İ` ve `I` aramada karşılığını bulur.
  query = query.normalize('NFC');
  const tr = lowerTr(query);
  const plain = query.toLowerCase();
  const mixed = mixedQuery(tr);
  const found = [[], [], [], [], [], []];
  for (const item of rows) found[rank(item, tr, plain, mixed)].push(item);
  return { rows: [...found[5], ...found[4], ...found[3], ...found[2], ...found[1]], score: found.findLastIndex((bucket, i) => i > 0 && bucket.length) };
}

/** Adın aranan bölümü kalın yazılır. Küçük harfe çevirince uzunluğu değişen adda işaret konmaz. */
function Matched({ text, query }) {
  if (!query) return text;
  query = query.normalize('NFC');
  const index = (name, term) => name.length === text.length && term.length === query.length ? name.indexOf(term) : -1;
  let at = index(lowerTr(text), lowerTr(query));
  if (at < 0) at = index(text.toLowerCase(), query.toLowerCase());
  const mixed = mixedQuery(lowerTr(query));
  if (at < 0 && mixed) at = index(mixedCase(lowerTr(text)), mixed);
  if (at < 0) return text;
  return <>{text.slice(0, at)}<mark>{text.slice(at, at + query.length)}</mark>{text.slice(at + query.length)}</>;
}

/**
 * Arama ve komut paleti (Ctrl K).
 *
 * Arama yereldir: sayfa, komut ve yüklenmiş görev adlarında geçen metni bulur,
 * istek göndermez ve yapay zekâ çağırmaz. "Bilgin'e sor" listenin sonundaki
 * ayrı satırdır; seçilince metin Bilgin'in yazma alanına konur ama gönderilmez.
 * Eşleşme yoksa bu satır kendiliğinden seçilmez. Adında eşleşme bulunan grup,
 * yalnız açıklamasında bulunandan önce gelir; Enter yazılan adı açar.
 */
export function CommandPalette({ onClose, onNavigate, onOpenTask, onSetTheme, onToggleScreen = null, screenActive = false, screenFocused = false, onOpenAssistant = null, onNewTask = null, tasks, oldTasks = null, restoreFocusRef = null, navItems = navigationItems(false) }) {
  const [q, setQ] = useState('');
  const [failure, setFailure] = useState('');
  // `null`: kullanıcı henüz satır seçmedi; ilk sonuç geçerlidir.
  const [chosen, setChosen] = useState(null);
  const inputRef = useRef(null);
  const dialogRef = useRef(null);
  const listRef = useRef(null);
  const listId = useId();
  useModalFocusTrap({ containerRef: dialogRef, initialFocusRef: inputRef, restoreFocusRef, onClose, priority: 400 });

  const transfer = useRef(null);
  useLayoutEffect(() => () => transfer.current?.abort(), []);
  const query = q.trim();
  const searching = Boolean(query);
  const pages = useMemo(() => navItems.map((n) => searchable({
    kind: 'nav', icon: n.icon, label: n.label, sub: PAGE_META[n.id].sub, action: () => { onNavigate(n.id); onClose(); }
  // Kabuk geri çağrıları her çizimde yeniler; sayfa listesi yalnız gezinme öğeleriyle değişir.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  })), [navItems]);
  const taskIndex = useMemo(() => {
    const row = (task) => searchable({
      kind: 'task', icon: 'Target', label: task.task, sub: [task.proje, task.keyword].filter(Boolean).join(' · '), task
    });
    const recent = tasks.slice(0, 5).map(row);
    let all;
    return (search) => search ? (all ??= tasks.map(row)) : recent;
  }, [tasks]);
  const taskRows = taskIndex(searching);
  const taskMatches = useMemo(() => matching(taskRows, query), [taskRows, query]);

  const { items, order, hiddenTasks, found, ask } = useMemo(() => {
    const commands = [
      ...(onNewTask ? [{ kind: 'cmd', icon: 'Plus', label: 'Yeni görev', sub: 'Görev taslağı aç', action: async () => {
        const result = await onNewTask();
        if (result?.ok === false && !result.pending) setFailure(result.error?.message || 'Görev taslağı açılamadı.');
        else onClose();
      } }] : []),
      ...(onToggleScreen ? [{ kind: 'cmd', id: 'fullscreen', icon: screenActive ? 'Minimize' : 'Maximize', label: screenFocused ? 'Görünümden çık' : screenActive ? 'Tam ekrandan çık' : 'Tam ekran', action: () => { onToggleScreen(); onClose(); } }] : []),
      { kind: 'cmd', icon: 'Sun', label: 'Tema: Açık', action: () => { onSetTheme('light'); onClose(); } },
      { kind: 'cmd', icon: 'Moon', label: 'Tema: Koyu', action: () => { onSetTheme('dark'); onClose(); } }
    ].map(searchable);
    const groups = [pages, commands].map((rows, index) => ({ kind: GROUPS[index][0], ...matching(rows, query) }));
    groups.push({ kind: 'task', ...taskMatches });
    const loadOlder = searching && Boolean(oldTasks?.count);
    const found = groups.reduce((count, group) => count + group.rows.length, Number(loadOlder));
    const matched = groups[2].rows;
    groups[2].rows = matched.slice(0, TASK_ROW_LIMIT);
    if (loadOlder) groups[2].rows.push({ kind: 'task', icon: 'Search', label: 'Bir yıldan eski tamamlanmış görevlerde de ara', sub: `${oldTasks.count.toLocaleString('tr-TR')} görev yüklenir`, action: async () => {
      setFailure('');
      inputRef.current?.focus();
      const result = await oldTasks.load();
      if (result?.ok === false) setFailure(result.error?.message || 'Eski görevler yüklenemedi.');
    } });
    const ordered = groups.sort((a, b) => b.score - a.score);
    const all = ordered.flatMap((group) => group.rows);
    // Paleti kapatmak odağı açana geri verir; Bilgin odağı yazma alanına kendisi taşır.
    if (onOpenAssistant) all.push({ kind: 'ask', label: searching ? `Bilgin’e sor: “${query}”` : 'Bilgin’i aç', action: async () => {
      transfer.current?.abort();
      const request = new AbortController();
      transfer.current = request;
      const accepted = await onOpenAssistant(query, request.signal);
      if (request.signal.aborted) return;
      if (accepted === false) {
        setFailure('Bilgin açılamadı. Metniniz burada, yeniden deneyebilirsiniz.');
        inputRef.current?.focus();
      } else onClose();
    } });
    const ask = onOpenAssistant ? all.at(-1) : null;
    return { items: all, found, ask, order: ordered.map((group) => group.kind), hiddenTasks: Math.max(0, matched.length - TASK_ROW_LIMIT) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, pages, taskMatches, oldTasks?.count, oldTasks?.load, onOpenAssistant, onNewTask, screenActive, screenFocused, onToggleScreen, onClose]);

  const first = items.length && items[0].kind !== 'ask' ? 0 : -1;
  const selected = chosen == null ? -1 : items.findIndex((item) => rowKey(item) === chosen);
  const active = selected < 0 ? first : selected;
  const optionId = (index) => `${listId}-${index}`;

  // Ok tuşuyla seçilen satır görünür kalır; ilk satırda grup adı da görünür.
  useEffect(() => {
    if (active > 0) listRef.current?.querySelector?.('.cmd-row.active')?.scrollIntoView?.({ block: 'nearest' });
    else if (listRef.current) listRef.current.scrollTop = 0;
  }, [active, items]);

  const run = (item) => {
    if (!item) return;
    if (item.task) { onOpenTask(item.task); onClose(); } else item.action();
  };

  const onKeyDown = (event) => {
    if (event.nativeEvent?.isComposing || event.keyCode === 229) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      const next = items[Math.max(Math.min(active + step, items.length - 1), Math.min(first, 0))];
      setChosen(next ? rowKey(next) : null);
    } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && ask) {
      event.preventDefault();
      run(ask);
    }
  };

  const row = (item, index) => {
    const Icon = Icons[item.icon] || Icons.Target;
    return (
      <div
        key={rowKey(item)}
        id={optionId(index)}
        role="option"
        aria-selected={index === active}
        className={`cmd-row${index === active ? ' active' : ''}${item.kind === 'ask' ? ' cmd-ask' : ''}`}
        // Klavyeyle kayan listenin altında duran imleç seçimi değiştirmez; yalnız gerçek hareket değiştirir.
        onMouseMove={() => { if (index !== active) setChosen(rowKey(item)); }}
        onClick={() => run(item)}
      >
        {item.kind === 'ask' ? <AssistantMark size={18} /> : <Icon size={15} className="cmd-icon" />}
        <span className="cmd-label">{item.kind === 'ask' ? item.label : <Matched text={item.label} query={query} />}</span>
        {item.sub && <span className="cmd-meta">{item.sub}</span>}
        {item.kind === 'ask' && <span className="kbd" aria-hidden="true">Ctrl ↵</span>}
      </div>
    );
  };

  return (
    <div className="cmd-backdrop" onClick={onClose}>
      <form
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Ara veya komut çalıştır"
        className="cmd-panel"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={onKeyDown}
        onSubmit={(event) => { event.preventDefault(); run(items[active]); }}
      >
        <div className="cmd-field">
          <Icons.Search size={16} aria-hidden="true" />
          <input
            ref={inputRef}
            className="cmd-input"
            role="combobox"
            aria-label="Sayfa, görev veya komut ara"
            aria-expanded="true"
            aria-autocomplete="list"
            aria-controls={listId}
            aria-activedescendant={active >= 0 ? optionId(active) : undefined}
            placeholder="Sayfa, görev veya komut ara"
            autoComplete="off"
            value={q}
            onChange={(event) => { transfer.current?.abort(); setFailure(''); setQ(event.target.value); setChosen(null); }}
          />
          <span className="kbd" aria-hidden="true">Esc</span>
        </div>
        {failure && <p className="cmd-failure" role="alert">{failure}</p>}
        <p className="sr-only" role="status">{searching ? (found ? `${found.toLocaleString('tr-TR')} sonuç` : 'Eşleşme yok') : ''}</p>
        <div className="cmd-results" id={listId} role="listbox" aria-label="Sonuçlar" ref={listRef}>
          {!found && <div className="cmd-empty" role="presentation">Eşleşen sayfa, görev veya komut yok.</div>}
          {order.map((kind) => {
            const title = GROUPS.find(([id]) => id === kind)[1];
            const rows = items.flatMap((item, index) => (item.kind === kind ? [row(item, index)] : []));
            if (!rows.length) return null;
            return (
              <div key={kind} role="group" aria-label={title}>
                <div className="cmd-group-title" aria-hidden="true">{title}</div>
                {rows}
                {kind === 'task' && hiddenTasks > 0 && (
                  <div className="cmd-more" role="presentation">{hiddenTasks.toLocaleString('tr-TR')} görev daha eşleşiyor. Aramayı daraltın.</div>
                )}
              </div>
            );
          })}
          {ask && row(ask, items.length - 1)}
        </div>
      </form>
    </div>
  );
}
