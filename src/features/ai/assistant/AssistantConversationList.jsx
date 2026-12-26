'use client';
import { useEffect, useId, useRef, useState } from 'react';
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

function ConversationRow({ item, active, generating, deleting, confirming, onOpen, onAskDelete, onCancelDelete, onConfirmDelete, openRef, now }) {
  const cancelRef = useRef(null);
  const deleteRef = useRef(null);
  const wasConfirming = useRef(false);
  useEffect(() => {
    if (confirming) cancelRef.current?.focus();
    else if (wasConfirming.current) deleteRef.current?.focus();
    wasConfirming.current = confirming;
  }, [confirming]);

  if (confirming) {
    return (
      <li className="rota-assistant-history-item is-confirming">
        <p className="rota-assistant-history-confirm" id={`rota-assistant-delete-${item.id}`}>
          <strong>“{item.title}”</strong> silinsin mi? Konuşma ve iletileri kalıcı olarak silinir.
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
        onClick={() => onOpen(item.id)}
        aria-current={active ? 'true' : undefined}
        title={`${item.title}\n${relativeTimeLabel(item.updatedAt, now)}`}
      >
        <span className="rota-assistant-history-title">{item.title}</span>
        {generating && <><AssistantMark size={15} working /><span className="sr-only">Yanıt hazırlanıyor</span></>}
      </button>
      <button
        ref={deleteRef}
        type="button"
        className="rota-assistant-icon-action"
        onClick={onAskDelete}
        disabled={deleting}
        aria-label={`“${item.title}” konuşmasını sil`}
        title="Sil"
      >
        <Icons.Trash size={14} aria-hidden="true" />
      </button>
    </li>
  );
}

export function AssistantConversationList({
  list,
  activeId = null,
  running = {},
  deleting = {},
  onOpen,
  onDelete,
  onLoadMore,
  onReload,
  now: suppliedNow
}) {
  const [clock, setClock] = useState(Date.now);
  useEffect(() => {
    if (suppliedNow != null) return undefined;
    const timer = setInterval(() => setClock(Date.now()), 60000);
    timer.unref?.();
    return () => clearInterval(timer);
  }, [suppliedNow]);
  const now = suppliedNow ?? clock;
  const headingId = useId();
  const [query, setQuery] = useState('');
  const [confirmingId, setConfirmingId] = useState(null);
  const filterable = list.items.length >= FILTER_FROM || Boolean(list.nextCursor);
  const wanted = filterable ? fold(query).trim() : '';
  const items = wanted ? list.items.filter((item) => fold(item.title).includes(wanted)) : list.items;
  const openButtons = useRef(new Map());
  const emptyRef = useRef(null);
  const pendingFocus = useRef(null);
  useEffect(() => {
    const pending = pendingFocus.current;
    if (!pending || items.some((item) => item.id === pending.removedId)) return;
    pendingFocus.current = null;
    const target = items[Math.min(pending.index, items.length - 1)];
    (target ? openButtons.current.get(target.id) : emptyRef.current)?.focus?.();
  });

  if (list.loading && !list.items.length) {
    return <p className="rota-assistant-history-state"><Spinner size={13} /> Konuşmalar yükleniyor…</p>;
  }
  if (list.error && !list.items.length) {
    return (
      <div className="rota-assistant-history-state">
        <p>{list.error.title}. {list.error.message}</p>
        <button type="button" className="btn sm" onClick={onReload}><Icons.Refresh size={12} aria-hidden="true" /> Yeniden dene</button>
      </div>
    );
  }
  if (!list.items.length) {
    return <p ref={emptyRef} tabIndex={-1} className="rota-assistant-history-state">Henüz kaydedilmiş bir konuşma yok.</p>;
  }

  const groups = [];
  items.forEach((item, index) => {
    const label = conversationAge(item.updatedAt, now);
    if (groups.at(-1)?.label !== label) groups.push({ label, rows: [] });
    groups.at(-1).rows.push([item, index]);
  });

  return (
    <>
      {filterable && (
        <label className="rota-assistant-history-filter">
          <Icons.Search size={15} aria-hidden="true" />
          <input type="search" value={query} placeholder="Başlıklarda ara" aria-label="Yüklenen konuşma başlıklarında ara" autoComplete="off" onChange={(event) => setQuery(event.target.value)} />
        </label>
      )}
      <div className="rota-assistant-history">
        {groups.map(({ label, rows }, order) => (
          <section key={`${label}:${order}`} aria-labelledby={`${headingId}-${order}`}>
            <h4 id={`${headingId}-${order}`}>{label}</h4>
            <ul>
              {rows.map(([item, index]) => (
                <ConversationRow
                  key={item.id}
                  item={item}
                  openRef={(node) => {
                    if (node) openButtons.current.set(item.id, node);
                    else openButtons.current.delete(item.id);
                  }}
                  now={now}
                  active={item.id === activeId}
                  generating={Boolean(running[item.id])}
                  deleting={Boolean(deleting[item.id])}
                  confirming={confirmingId === item.id}
                  onOpen={onOpen}
                  onAskDelete={() => setConfirmingId(item.id)}
                  onCancelDelete={() => setConfirmingId(null)}
                  onConfirmDelete={async () => {
                    const result = await onDelete(item.id);
                    if (result?.ok !== false) {
                      pendingFocus.current = { removedId: item.id, index };
                      setConfirmingId(null);
                    }
                  }}
                />
              ))}
            </ul>
          </section>
        ))}
        {wanted && !items.length && <p ref={emptyRef} tabIndex={-1} className="rota-assistant-history-state">Yüklenen başlıklarda “{query.trim()}” bulunamadı.</p>}
        {list.error && (
          <p className="rota-assistant-history-state is-warn" role="status">{list.error.title}. {list.error.message}</p>
        )}
        {list.nextCursor && (
          <button type="button" className="btn ghost sm rota-assistant-history-more" onClick={onLoadMore} disabled={list.loadingMore} aria-busy={list.loadingMore || undefined}>
            {list.loadingMore ? 'Yükleniyor…' : 'Daha eski konuşmalar'}
          </button>
        )}
      </div>
    </>
  );
}
