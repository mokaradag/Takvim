'use client';
import { useEffect, useRef, useState } from 'react';
import { Icons } from '../../components/icons.jsx';
import { NOTIFICATION_SOURCES } from '../../domain/notifications/notificationInbox.js';
import { useMediaQuery } from '../../hooks/useMediaQuery.js';
import { useTaskActions } from '../../state/hooks/index.js';
import { AssignmentCoordinationDialog } from '../assignment-coordination/AssignmentCoordinationDialog.jsx';
import { RequestList, RequestTable } from './RequestList.jsx';
import { RequestHead, RequestTask, openRequestTask } from './requestParts.jsx';
import { ScheduleRequestDetails } from './ScheduleRequestDetails.jsx';
import { groupRequestRows, requestInboxRow, sameRequestInboxItem, selectFresherRecord } from './requestInboxPresentation.js';

/** Kararın listenin yanında ya da satırın altında rahat okunduğu en dar ekran. */
const INLINE_QUERY = '(min-width: 1080px)';
const { SCHEDULE_REQUEST, ASSIGNMENT_COORDINATION, TASK_EVENT } = NOTIFICATION_SOURCES;

const lockKey = (row, version = row.item.version) => `${row.key}@${version ?? ''}`;

/** Atama bildirimi karar istemez: kimin ne yaptığını söyler ve görevi açar. */
function TaskEventNote({ row, onOpenTask }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  return (
    <article className="request-detail">
      <RequestHead name={row.actorName} sicil={row.actorSicil} title={row.category} sentAt={row.createdAt} />
      <RequestTask request={row.item} disabled={busy || !row.item.taskId} onOpen={() => openRequestTask(onOpenTask, row.item.taskId, { setBusy, setError })} />
      {error && <div className="schedule-modal-error" role="alert"><Icons.Alert size={13} /> {error}</div>}
    </article>
  );
}

/**
 * Taleplerin ortak çalışma yüzeyi. Gelen kutusunda karar listenin yanında,
 * karar tablosunda satırın altında, dar ekranda pencerede verilir. Okuma ve
 * karar yolları dördünde de aynıdır; yetkiyi her kararda sunucu denetler.
 */
export function RequestDesk({
  scopeKey, target, targetReady = true, notes, decisions, view, label, items, columns, tableId, controls, messages, footer, empty, grouped = false, grouping = 'yok', refresh, markRead, focusFallback
}) {
  const inline = useMediaQuery(INLINE_QUERY);
  const table = view === 'tablo';
  const { decideScheduleChange, openTask, decideAssignmentCoordination } = useTaskActions();
  const localNotes = useRef(new Map());
  const localDecisions = useRef(new Set());
  const drafts = notes || localNotes.current;
  const locks = decisions?.locks || localDecisions.current;
  const [selected, setSelected] = useState(null);
  const [read, setRead] = useState([]);
  const [targetPending, setTargetPending] = useState(Boolean(target));
  const [taskError, setTaskError] = useState(null);
  const [quick, setQuick] = useState({ busy: false });
  const [done, setDone] = useState(null);
  const doneRef = useRef(null);
  const openerRef = useRef(null);
  const openSequence = useRef(0);
  const preview = useRef(null);

  const focusNext = useRef(false);
  useEffect(() => () => { openSequence.current += 1; }, [scopeKey]);
  useEffect(() => {
    if (!target) { setTargetPending(false); return; }
    if (!targetPending || !targetReady) return;
    const index = items.findIndex((item) => sameRequestInboxItem(item, target));
    if (index >= 0) {
      setSelected({ scopeKey, item: items[index], index });
      setTargetPending(false);
    }
  }, [items, target, targetPending, targetReady, scopeKey]);
  const listed = selected ? items.find((item) => sameRequestInboxItem(item, selected.item)) : null;
  const record = selected && (listed ? selectFresherRecord(listed, selected.item) : selected.scopeKey === scopeKey ? selected.item : null);
  const rows = (() => {
    const list = items.map(requestInboxRow);
    // Okununca ya da karara bağlanınca listeden çıkan kayıt, açık kaldığı sürece yerinde durur.
    if (inline && record && !listed) list.splice(Math.min(selected.index, list.length), 0, requestInboxRow(record));
    return list.map((row) => ({
      ...row, unread: row.unread && !read.includes(lockKey(row)),
      quick: locks.has(lockKey(row)) ? [] : row.quick
    }));
  })();
  // Önizleme ve "sıradaki" ekrandaki sırayı izler; gruplama sunucunun sırasını değiştirir.
  const displayed = !table && grouping !== 'yok' ? groupRequestRows(rows, grouping).flatMap((group) => group.rows) : rows;
  // Kararı verilen satır listeden çıkar; odak sonucu söyleyen satıra geçer.
  useEffect(() => { if (done) doneRef.current?.focus(); }, [done]);
  const chosen = record && requestInboxRow(record);
  // Kendiliğinden açılan ilk kayıt, sıra değişse de aynı listede kaldıkça ekranda durur.
  const previewed = preview.current?.scopeKey === scopeKey ? displayed.find((row) => row.key === preview.current.key) : null;
  const shown = chosen || (inline && !table && !(targetPending && target) ? previewed ?? displayed[0] : null) || null;
  useEffect(() => { preview.current = shown && { scopeKey, key: shown.key }; });
  useEffect(() => {
    if (focusNext.current) {
      focusNext.current = false;
      document.querySelector('.request-pane h2')?.focus();
    }
  }, [shown?.key]);
  const mark = async (row) => {
    if (!row.unread || read.includes(lockKey(row))) return;
    await markRead(row.item, () => setRead((keys) => [...keys, lockKey(row)]));
  };
  const pin = (row) => setSelected({ scopeKey, item: row.item, index: Math.max(0, rows.findIndex((entry) => entry.key === row.key)) });

  const close = () => {
    openSequence.current += 1;
    // Kaldırılan satır kapatılınca klavye odağı belge gövdesine düşmez; etkin sekmeye verilir.
    if (!openerRef.current?.isConnected || (inline && !listed)) openerRef.current = focusFallback();
    if (inline) openerRef.current?.focus();
    setSelected(null);
  };
  const open = async (row, target) => {
    const sequence = ++openSequence.current;
    setTargetPending(false);
    openerRef.current = target;
    setTaskError(null);
    setDone(null);
    if (table && inline && row.key === chosen?.key) { close(); return; }
    if (row.source === TASK_EVENT && (table || !inline)) {
      // Görev olağan yetkili yolla açılır. Sorumluluğu kaldırılan kişi görevi
      // çoğu zaman artık göremez; başarısızlık YUTULMAZ, bildirim yine de
      // okundu işaretlenir.
      let failure = null;
      if (row.taskAvailable && row.item.taskId) {
        await openRequestTask((id) => openTask(id, { isCurrent: () => sequence === openSequence.current }), row.item.taskId, { setBusy() {}, setError: (message) => { failure = message; } });
      } else failure = 'Görev silinmiş veya proje kapatılmış.';
      await mark(row);
      if (failure && sequence === openSequence.current) setTaskError(failure);
      return;
    }
    pin(row);
    await mark(row);
  };

  // Kararını veren kişi kaydı okumuştur.
  const keep = (item, source) => setSelected((current) => ({ scopeKey, item: { ...item, source, unread: false }, index: current?.index ?? 0 }));
  const decide = async (source, action, args) => {
    const key = lockKey(shown, source === ASSIGNMENT_COORDINATION ? args[1].version : shown.item.version);
    const listedKey = lockKey(shown);
    const listedLocked = locks.has(listedKey);
    if (locks.has(key)) return { ok: false, message: 'Bu sürüm için karar zaten gönderildi.' };
    const sequence = openSequence.current;
    decisions?.report(null);
    locks.add(key);
    // Doğrulama daha yeni bir sürüm bulduysa eski satır da yeniden gönderilemez.
    locks.add(listedKey);
    setQuick((current) => ({ ...current }));
    let result;
    try {
      result = await action(...args);
      const updated = result?.value?.request || result?.value?.record || result?.record;
      if (updated && sequence === openSequence.current) keep(updated, source);
      if (result?.ok && result.value?.outcome !== 'STALE') drafts.delete(key);
      refresh();
      return result;
    } finally {
      if (!result?.ok && result?.code !== 'OUTCOME_UNKNOWN') {
        decisions?.report(result?.message || result?.error?.message || 'Karar kaydedilemedi.');
        locks.delete(key);
        if (listedKey !== key && !listedLocked) locks.delete(listedKey);
      }
      setQuick((current) => ({ ...current }));
    }
  };
  const decideSchedule = (...args) => decide(SCHEDULE_REQUEST, decideScheduleChange, args);
  const decideCoordination = (...args) => decide(ASSIGNMENT_COORDINATION, decideAssignmentCoordination, args);

  const decideRow = async (row, option) => {
    const { item } = row;
    setTaskError(null);
    setDone(null);
    if (locks.has(lockKey(row))) return;
    const hasDraft = [...drafts].some(([key, draft]) => (key === lockKey(row) || draft.listedKey === lockKey(row))
      && (draft.message?.trim() || draft.suggested));
    if (hasDraft) {
      openSequence.current += 1;
      pin(row);
      setTaskError('Yanıt taslağınız var. Kararı ayrıntıdan gönderin.');
      return;
    }
    decisions?.report(null);
    locks.add(lockKey(row));
    setQuick({ ...quick, busy: true });
    let result;
    try {
      result = row.source === ASSIGNMENT_COORDINATION
        ? await decideAssignmentCoordination(item.id, { decision: option.decision, message: '', version: item.version, suggestedAssigneeSicil: null })
        : await decideScheduleChange(item.id, option.decision, '');
    } catch (error) {
      result = { ok: false, message: error?.message };
    }
    refresh();
    const settled = result?.ok && result.value?.outcome !== 'STALE';
    if (settled) drafts.delete(lockKey(row));
    else if (result?.code !== 'OUTCOME_UNKNOWN') locks.delete(lockKey(row));
    setQuick({ busy: false });
    if (!settled) {
      (decisions?.report || setTaskError)(result?.value?.message || result?.message || result?.error?.message || 'Karar kaydedilemedi.');
      return;
    }
    const updated = result.value?.request || result.value?.record;
    setDone(`${row.taskTitle}: ${updated ? requestInboxRow({ ...item, ...updated, source: row.source }).statusLabel : option.label}.${
      result.refreshError ? ' Karar kaydedildi ancak görünüm yenilenemedi; sayfayı yenileyin.' : ''}`);
  };

  const next = displayed.find((row) => row.actionable && row.key !== shown?.key);
  const detail = shown && (() => {
    const sequence = openSequence.current;
    const shared = {
      inline,
      restoreFocusRef: openerRef,
      onClose: () => { if (openSequence.current === sequence) close(); },
      draft: drafts.get(lockKey(shown)),
      draftFor: (version) => drafts.get(lockKey(shown, version)),
      changeDraft: (values, version) => {
        const key = lockKey(shown, version);
        drafts.set(key, { ...drafts.get(key), ...values, listedKey: lockKey(shown) });
      },
      locked: locks.has(lockKey(shown)),
      onOpenTask: (id) => openTask(id, { isCurrent: () => sequence === openSequence.current }),
      onNext: inline && !table && next ? () => { focusNext.current = true; open(next, null); } : null
    };
    if (shown.source === SCHEDULE_REQUEST) return <ScheduleRequestDetails key={shown.key} request={shown.item} onDecide={decideSchedule} {...shared} />;
    if (shown.source === ASSIGNMENT_COORDINATION) return <AssignmentCoordinationDialog key={shown.key} record={shown.item} onDecide={decideCoordination} {...shared} lockedFor={(version) => locks.has(lockKey(shown, version))} />;
    return <TaskEventNote key={shown.key} row={shown} onOpenTask={(id) => { void mark(shown); return openTask(id, { isCurrent: () => sequence === openSequence.current }); }} />;
  })();
  const body = <>
    {controls}
    {messages}
    {taskError && <p role="alert" className="schedule-modal-error">{taskError}</p>}
    {done && <p ref={doneRef} tabIndex={-1} role="status" className="request-done"><Icons.Check size={13} aria-hidden="true" />{done}</p>}
    {targetPending && target && targetReady && !items.some((item) => sameRequestInboxItem(item, target)) && <p role="status">Seçilen talep bu sayfada bulunamadı.</p>}
    {!rows.length && empty && <p className="empty">{empty}</p>}
  </>;

  if (table) {
    return (
      <div className="request-surface">
        {body}
        {(
          <RequestTable rows={rows} columns={columns} tableId={tableId} label={label} openKey={chosen?.key} onOpen={open} expandable={inline}
            detail={inline ? detail : null} decide={decideRow} busy={quick.busy} />
        )}
        {!inline && detail}
        {footer}
      </div>
    );
  }
  return (
    <div className="request-inbox">
      <div className="request-surface">
        {body}
        <RequestList rows={rows} label={label} grouped={grouped} grouping={grouping} openKey={inline ? shown?.key : undefined} onOpen={open} />
        {footer}
      </div>
      {/* Yazmaya başlanan karar, listeye yeni kayıt düşse de ekranda kalır. */}
      {inline && (
        <section className="request-pane" data-tour="talep.ayrinti" aria-label="Seçili talep" onFocusCapture={() => { if (!selected && shown) pin(shown); }}>
          {detail || <p className="empty">Seçili talep yok.</p>}
        </section>
      )}
      {!inline && detail}
    </div>
  );
}
