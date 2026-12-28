'use client';
import { useEffect, useRef, useState } from 'react';
import { AssistantMark } from '../../../components/AssistantMark.jsx';
import { Icons } from '../../../components/icons';
import { Spinner } from '../../../components/Loader';
import { conversationAge, relativeTimeLabel } from './assistantPresentation.js';

/**
 * Konuşma geçmişi: son etkinliğe göre sıralı ve güne göre gruplu başlıklar.
 * Geniş sayfada konuşmanın yanındaki sütunda, dar yerde başlığın altında açılır.
 *
 * Başlık süzgeci yalnız yüklenmiş konuşmalarda arar; istek atmaz. Silme açık
 * onay ister; onay satırı açılınca odak "Vazgeç"e gider, kapanınca silme
 * düğmesine döner. Silinen konuşma yalnızca sunucu onayından sonra listeden
 * düşer; odak silinen satırın yerine gelen (ya da bir önceki) satıra, liste
 * boşaldıysa boş liste açıklamasına taşınır.
 */

/** Süzgeç, başlıkların bir bakışta taranamadığı listede görünür. */
const FILTER_FROM = 8;
const fold = (text) => String(text ?? '').normalize('NFC').toLocaleLowerCase('tr-TR');

function ConversationRow({ item, duplicate, active, unread, generating, deleting, confirming, onOpen, onAskDelete, onCancelDelete, onConfirmDelete, openRef, now }) {
  const cancelRef = useRef(null);
  const deleteRef = useRef(null);
  const wasConfirming = useRef(false);
  useEffect(() => {
    if (!globalThis.document?.activeElement?.closest?.('.rota-assistant-history-filter')) {
      if (confirming) {
        if (!deleting && (!wasConfirming.current || !globalThis.document?.activeElement || document.activeElement === document.body)) cancelRef.current?.focus();
      } else if (wasConfirming.current && !globalThis.document?.activeElement?.closest?.('.is-confirming')) deleteRef.current?.focus();
    }
    wasConfirming.current = confirming;
  }, [confirming, deleting]);

  const stamp = duplicate && <time dateTime={item.updatedAt}>{duplicate}</time>;
  if (confirming) {
    return (
      <li className="rota-assistant-history-item is-confirming">
        <p className="rota-assistant-history-confirm" id={`rota-assistant-delete-${item.id}`}>
          <strong>“{item.title}”</strong> {stamp} silinsin mi? Konuşma ve iletileri kalıcı olarak silinir.
        </p>
        <div className="rota-assistant-history-confirm-actions">
          <button ref={cancelRef} type="button" className="btn ghost sm" onClick={onCancelDelete} disabled={deleting}>Vazgeç</button>
          <button
            type="button"
            className="btn danger sm"
            onClick={onConfirmDelete}
            disabled={deleting}
            aria-busy={deleting || undefined}
            aria-describedby={`rota-assistant-delete-${item.id}`}
          >
            <Icons.Trash size={12} aria-hidden="true" /> {deleting ? 'Siliniyor…' : 'Sil'}
          </button>
        </div>
      </li>
    );
  }

  return (
    <li className={`rota-assistant-history-item${active ? ' is-active' : ''}`}>
      <button
        ref={openRef}
        type="button"
        className="rota-assistant-history-open"
        data-conversation={item.id}
        disabled={deleting}
        onClick={() => onOpen(item.id)}
        aria-current={active ? 'true' : undefined}
        title={`${item.title}\n${relativeTimeLabel(item.updatedAt, now)}`}
      >
        <span className="rota-assistant-history-title">{item.title}</span>
        {stamp}
        {unread && <span aria-label="Yeni yanıt" role="img" title="Yeni yanıt">●</span>}
        {generating && <><AssistantMark size={15} working /><span className="sr-only">Yanıt hazırlanıyor</span></>}
      </button>
      <button
        ref={deleteRef}
        type="button"
        className="rota-assistant-icon-action"
        onClick={onAskDelete}
        disabled={deleting}
        aria-label={`“${item.title}”${duplicate ? ' ' + duplicate : ''} konuşmasını sil`}
        title="Sil"
      >
        <Icons.Trash size={14} aria-hidden="true" />
      </button>
    </li>
  );
}

/** Verilmediyse dakikada bir ilerleyen saat: göreli zamanlar ve gün grupları güncel kalır. */
function useListClock(supplied) {
  const [clock, setClock] = useState(Date.now);
  useEffect(() => {
    if (supplied != null) return undefined;
    const timer = setInterval(() => setClock(Date.now()), 60000);
    timer.unref?.();
    return () => clearInterval(timer);
  }, [supplied]);
  return supplied ?? clock;
}

/** Başlığı süzgece uyan konuşmalar; eşleşme hem Türkçe hem de genel küçük harfle aranır. */
function matchingItems(items, query) {
  const wanted = fold(query).trim();
  if (!wanted) return items;
  const terms = query.normalize('NFC').trim().split(/\s+/).map(word => [fold(word), word.toLowerCase()]);
  return items.filter(({ title }) => {
    const tr = fold(title);
    const plain = title.normalize('NFC').toLowerCase();
    return terms.every(([word, fallback]) => tr.includes(word) || plain.includes(fallback)
      || word.includes('-') && tr.replaceAll('ı', 'i').includes(word.replaceAll('ı', 'i')));
  });
}

/** Ardışık konuşmalar gün grubuna, başlıklar kaç kez geçtiğine göre toplanır. */
function groupedByAge(items, now) {
  const titles = new Map();
  const groups = [];
  items.forEach((item, index) => {
    const title = item.title?.normalize('NFC');
    titles.set(title, (titles.get(title) || 0) + 1);
    const label = conversationAge(item.updatedAt, now);
    if (groups.at(-1)?.label !== label) groups.push({ label, rows: [] });
    groups.at(-1).rows.push([item, index]);
  });
  return { titles, groups };
}

/** Gösterilecek konuşma yokken listenin yerini alan durum: yükleniyor, hata ya da boş. */
function emptyListState(list, onReload, emptyRef) {
  if (list.loading) return <p className="rota-assistant-history-state"><Spinner size={13} /> Konuşmalar yükleniyor…</p>;
  if (list.error) {
    return (
      <div className="rota-assistant-history-state">
        <p>{list.error.title}. {list.error.message}</p>
        <button type="button" className="btn sm" onClick={onReload}><Icons.Refresh size={12} aria-hidden="true" /> Yeniden dene</button>
      </div>
    );
  }
  return <p ref={emptyRef} tabIndex={-1} className="rota-assistant-history-state">Henüz kaydedilmiş bir konuşma yok.</p>;
}

export function AssistantConversationList({
  list,
  activeId = null,
  running = {},
  unread = {},
  search, onSearch,
  deleting = {},
  onOpen,
  onDelete,
  onLoadMore,
  onReload,
  now: suppliedNow
}) {
  const now = useListClock(suppliedNow);
  const [localQuery, setLocalQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const query = search ?? localQuery;
  const setQuery = onSearch ?? setLocalQuery;
  const [confirmingId, setConfirmingId] = useState(null);
  const filterable = searchFocused || Boolean(query) || list.items.length >= FILTER_FROM || Boolean(list.nextCursor);
  const items = matchingItems(list.items, query);
  const openButtons = useRef(new Map());
  const emptyRef = useRef(null);
  const moreRef = useRef(null);
  const pendingFocus = useRef(null);
  useEffect(() => {
    const pending = pendingFocus.current;
    if (!pending || (pending.more ? list.loadingMore : items.some(item => item.id === pending.removedId))) return;
    if (globalThis.document?.activeElement && document.activeElement !== document.body) {
      pendingFocus.current = null;
      return;
    }
    if (pending.more && list.nextCursor) {
      pendingFocus.current = null;
      moreRef.current?.focus();
      return;
    }
    const enabled = item => !deleting[item.id] && openButtons.current.has(item.id);
    const target = items.slice(pending.index).find(enabled) || items.slice(0, pending.index).findLast(enabled);
    if (!target && items.some(item => deleting[item.id])) return;
    pendingFocus.current = null;
    (target ? openButtons.current.get(target.id) : emptyRef.current || moreRef.current)?.focus?.();
  });

  if (!list.items.length && !list.nextCursor) return emptyListState(list, onReload, emptyRef);
  const { titles, groups } = groupedByAge(items, now);

  return (
    <>
      {filterable && (
        <label className="rota-assistant-history-filter">
          <Icons.Search size={15} aria-hidden="true" />
          <input type="search" value={query} onFocus={() => setSearchFocused(true)} onBlur={() => setSearchFocused(false)} placeholder="Başlıklarda ara" aria-label="Yüklenen konuşma başlıklarında ara" autoComplete="off" onChange={(event) => { setQuery(event.target.value); setConfirmingId(null); }} />
        </label>
      )}
      <div className="rota-assistant-history">
        <ul>
          {groups.flatMap(({ label, rows }) => [
            <li key={'group-' + rows[0][0].id} role="presentation"><h4>{label}</h4></li>,
            ...rows.map(([item, index]) => (
                <ConversationRow
                  key={item.id}
                  item={item}
                  duplicate={titles.get(item.title?.normalize('NFC')) > 1 && `${new Date(item.updatedAt).toLocaleString('tr-TR')} · ${index + 1}`}
                  openRef={(node) => {
                    if (node) openButtons.current.set(item.id, node);
                    else openButtons.current.delete(item.id);
                  }}
                  now={now}
                  active={item.id === activeId}
                  unread={Boolean(unread[item.id])}
                  generating={Boolean(running[item.id])}
                  deleting={Boolean(deleting[item.id])}
                  confirming={confirmingId === item.id}
                  onOpen={onOpen}
                  onAskDelete={() => setConfirmingId(item.id)}
                  onCancelDelete={() => setConfirmingId(null)}
                  onConfirmDelete={async () => {
                    pendingFocus.current = { removedId: item.id, index };
                    const result = await onDelete(item.id);
                    if (result?.ok !== false) {
                      setConfirmingId((current) => current === item.id ? null : current);
                    } else if (pendingFocus.current?.removedId === item.id) pendingFocus.current = null;
                  }}
                />
            ))
          ])}
        </ul>
        {!items.length && list.items.length > 0 && <p ref={emptyRef} tabIndex={-1} className="rota-assistant-history-state">Yüklenen başlıklarda “{query.trim()}” bulunamadı.</p>}
        {list.error && (
          <p className="rota-assistant-history-state is-warn" role="status">{list.error.title}. {list.error.message}</p>
        )}
        {list.nextCursor && (
          <button ref={moreRef} type="button" className="btn ghost sm rota-assistant-history-more" onClick={() => {
            pendingFocus.current = { more: true, index: items.length };
            onLoadMore();
          }} disabled={list.loadingMore} aria-busy={list.loadingMore || undefined}>
            {list.loadingMore ? 'Yükleniyor…' : 'Daha eski konuşmalar'}
          </button>
        )}
      </div>
    </>
  );
}
