'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Icons } from '../../components/icons.jsx';
import { NOTIFICATION_SOURCES } from '../../domain/notifications/notificationInbox.js';
import { useMediaQuery } from '../../hooks/useMediaQuery.js';
import { useTaskActions } from '../../state/hooks/index.js';
import { AssignmentCoordinationDialog } from '../assignment-coordination/AssignmentCoordinationDialog.jsx';
import { RequestList, RequestTable } from './RequestList.jsx';
import { RequestHead, RequestTask, openRequestTask } from './requestParts.jsx';
import { ScheduleRequestDetails } from './ScheduleRequestDetails.jsx';
import { requestInboxRow, sameRequestInboxItem, selectFresherRecord } from './requestInboxPresentation.js';

/** Kararın listenin yanında ya da satırın altında rahat okunduğu en dar ekran. */
const INLINE_QUERY = '(min-width: 1080px)';
const { SCHEDULE_REQUEST, ASSIGNMENT_COORDINATION, TASK_EVENT } = NOTIFICATION_SOURCES;

const lockKey = (row) => `${row.key}@${row.item.version ?? ''}`;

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
  view, label, items, columns, controls, messages, footer, empty, grouped = false, refresh, markRead, focusFallback
}) {
  const inline = useMediaQuery(INLINE_QUERY);
  const table = view === 'tablo';
  const { decideScheduleChange, openTask, decideAssignmentCoordination } = useTaskActions();
  const [selected, setSelected] = useState(null);
  const [taskError, setTaskError] = useState(null);
  const [quick, setQuick] = useState({ busy: false, locked: [] });
  const [done, setDone] = useState(null);
  const doneRef = useRef(null);
  const openerRef = useRef(null);
  const openSequence = useRef(0);

  const listed = selected ? items.find((item) => sameRequestInboxItem(item, selected.item)) : null;
  const record = selected && (listed ? selectFresherRecord(listed, selected.item) : selected.item);
  const rows = useMemo(() => {
    const list = items.map(requestInboxRow).map((row) => (quick.locked.includes(lockKey(row)) ? { ...row, quick: [] } : row));
    // Okununca ya da karara bağlanınca listeden çıkan kayıt, açık kaldığı sürece yerinde durur.
    if (inline && record && !listed) list.splice(Math.min(selected.index, list.length), 0, requestInboxRow(record));
    return list;
  }, [items, inline, record, listed, selected, quick.locked]);
  // Kararı verilen satır listeden çıkar; odak sonucu söyleyen satıra geçer.
  useEffect(() => { if (done) doneRef.current?.focus(); }, [done]);
  const chosen = record && requestInboxRow(record);
  const shown = chosen || (inline && !table ? rows[0] : null) || null;
  const pin = (row) => setSelected({ item: row.item, index: Math.max(0, rows.findIndex((entry) => entry.key === row.key)) });

  const close = () => {
    // Kaldırılan satır kapatılınca klavye odağı belge gövdesine düşmez; etkin sekmeye verilir.
    if (!openerRef.current?.isConnected || (inline && !listed)) openerRef.current = focusFallback();
    if (inline) openerRef.current?.focus();
    setSelected(null);
  };
  const open = async (row, target) => {
    const sequence = ++openSequence.current;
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
        await openRequestTask(openTask, row.item.taskId, { setBusy() {}, setError: (message) => { failure = message; } });
      } else failure = 'Görev silinmiş veya proje kapatılmış.';
      await markRead(row.item);
      if (failure && sequence === openSequence.current) setTaskError(failure);
      return;
    }
    pin(row);
    await markRead(row.item);
  };

  // Kararını veren kişi kaydı okumuştur.
  const keep = (item, source) => setSelected((current) => ({ item: { ...item, source, unread: false }, index: current?.index ?? 0 }));
  const decideSchedule = async (...args) => {
    const result = await decideScheduleChange(...args);
    refresh();
    if (result?.value?.request) keep(result.value.request, SCHEDULE_REQUEST);
    return result;
  };
  const decideCoordination = async (...args) => {
    const result = await decideAssignmentCoordination(...args);
    refresh();
    const updated = result?.value?.record || result?.record;
    if (updated) keep(updated, ASSIGNMENT_COORDINATION);
    return result;
  };
  /* Satırdan verilen karar: sunucu yetkiyi ve kaydın sürümünü yine denetler.
     Sonucu kesinleşmeyen ya da reddedilen kararın düğmeleri aynı sürümde yeniden
     sunulmaz; kayıt ayrıntısında güncel yetkiyle açılır. */
  const decideRow = async (row, option) => {
    const { item } = row;
    setTaskError(null);
    setDone(null);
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
    setQuick({ busy: false, locked: settled ? quick.locked : [...quick.locked, lockKey(row)] });
    if (!settled) {
      setTaskError(result?.value?.message || result?.message || result?.error?.message || 'Karar kaydedilemedi.');
      return;
    }
    const updated = result.value?.request || result.value?.record;
    setDone(`${row.taskTitle}: ${updated ? requestInboxRow({ ...item, ...updated, source: row.source }).statusLabel : option.label}.${
      result.refreshError ? ' Karar kaydedildi ancak görünüm yenilenemedi; verileri yenileyin.' : ''}`);
  };

  const next = rows.find((row) => row.actionable && row.key !== shown?.key);
  const detail = shown && (() => {
    const shared = {
      inline,
      restoreFocusRef: openerRef,
      onClose: close,
      onOpenTask: openTask,
      onNext: inline && !table && next ? () => open(next, null) : null
    };
    if (shown.source === SCHEDULE_REQUEST) return <ScheduleRequestDetails key={shown.key} request={shown.item} onDecide={decideSchedule} {...shared} />;
    if (shown.source === ASSIGNMENT_COORDINATION) return <AssignmentCoordinationDialog key={shown.key} record={shown.item} onDecide={decideCoordination} {...shared} />;
    return <TaskEventNote key={shown.key} row={shown} onOpenTask={openTask} />;
  })();
  const body = <>
    {controls}
    {messages}
    {taskError && <p role="alert" className="schedule-modal-error">{taskError}</p>}
    {done && <p ref={doneRef} tabIndex={-1} role="status" className="request-done"><Icons.Check size={13} aria-hidden="true" />{done}</p>}
    {!rows.length && empty && <p className="empty">{empty}</p>}
  </>;

  if (table) {
    return (
      <div className="request-surface">
        {body}
        {rows.length > 0 || !empty ? (
          <RequestTable rows={rows} columns={columns} label={label} openKey={chosen?.key} onOpen={open} expandable={inline}
            detail={inline ? detail : null} decide={decideRow} busy={quick.busy} />
        ) : null}
        {!inline && detail}
        {footer}
      </div>
    );
  }
  return (
    <div className="request-inbox">
      <div className="request-surface">
        {body}
        <RequestList rows={rows} label={label} grouped={grouped} openKey={inline ? shown?.key : undefined} onOpen={open} />
        {footer}
      </div>
      {/* Yazmaya başlanan karar, listeye yeni kayıt düşse de ekranda kalır. */}
      {inline && (
        <section className="request-pane" aria-label="Seçili talep" onFocusCapture={() => { if (!selected && shown) pin(shown); }}>
          {detail || <p className="empty">Seçili talep yok.</p>}
        </section>
      )}
      {!inline && detail}
    </div>
  );
}
