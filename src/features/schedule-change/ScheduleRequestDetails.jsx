'use client';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Icons } from '../../components/icons.jsx';
import { useAllTasks, useAllProjects, useCalendars } from '../../state/hooks/index.js';
import { SCHEDULE_STATUS_LABELS } from '../notifications/notificationCenterItems.js';
import { DateComparison, PlanShift, RequestHead, RequestQuote, RequestStatus, RequestTask, openRequestTask } from './requestParts.jsx';
import { scheduleImpact } from './requestImpact.js';
import { selectFresherRecord } from './requestInboxPresentation.js';
import { requestDates } from './scheduleChangePresentation.js';
import { useModalFocusTrap } from './useModalFocusTrap.js';

function requestHeadline(request) {
  if (request.status === 'PENDING') return 'Tarih değişikliği talebi';
  return `Tarih değişikliği ${SCHEDULE_STATUS_LABELS[request.status]?.toLocaleLowerCase('tr-TR') || 'sonuçlandı'}`;
}

/** Önerinin, kullanıcının görebildiği görevlerdeki sonucu. */
function ImpactNotes({ request, onOpenTask, busy }) {
  const tasks = useAllTasks();
  const projects = useAllProjects();
  const calendars = useCalendars();
  const impact = useMemo(() => scheduleImpact(request, tasks, projects, calendars), [request, tasks, projects, calendars]);
  if (!impact || (!impact.successors && !impact.deliveries)) return null;
  const { successors, deliveries } = impact;
  return (
    <ul className="request-impact">
      {impact.incomplete && <li>Bazı ardıl görevlerin tarih sınırları değerlendirilemedi.</li>}
      {successors && (!impact.incomplete || successors.length > 0) && (
        <li className={successors.length ? 'is-late' : undefined}>
          {successors.length ? <Icons.Alert size={14} aria-hidden="true" /> : <Icons.Check size={14} aria-hidden="true" />}
          {successors.length ? (
            <span>
              Öneri ardıl görevin bağımlılık sınırını aşıyor: <button type="button" disabled={busy} onClick={() => onOpenTask(successors[0].id)}>{successors[0].task}</button>
              {successors.length > 1 && ` ve ${successors.length - 1} görev daha`}
            </span>
          ) : 'Görebildiğiniz ardıl görevlerle çakışmıyor'}
        </li>
      )}
      {deliveries && (
        <li className={deliveries.length ? 'is-late' : undefined}>
          {deliveries.length ? <Icons.Alert size={14} aria-hidden="true" /> : <Icons.Check size={14} aria-hidden="true" />}
          {deliveries.length ? `Sorumlunun yeni hedef gününde ${deliveries.length} teslimi daha var` : 'Yeni hedef gününde sorumlunun başka teslimi yok'}
        </li>
      )}
    </ul>
  );
}

/**
 * Tarih talebinin ayrıntısı ve kararı.
 *
 * Aynı içerik iki yerde çizilir: bildirimden ve dar ekranda pencerede, Talepler
 * sayfasında ise listenin yanında (`inline`). Karar akışı ikisinde de aynıdır.
 */
export function ScheduleRequestDetails({ request: requestProp, onClose, onDecide, onOpenTask, restoreFocusRef, inline = false, draft, changeDraft, locked = false, onNext = null }) {
  const [localDraft, setLocalDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [committedState, setCommittedState] = useState(null);
  const titleId = useId();
  const request = selectFresherRecord(requestProp, committedState?.record, { supersededVersion: committedState?.baseVersion });
  const message = localDraft && localDraft.version === request.version ? localDraft.message : draft?.message || '';
  const decisionAvailable = request.isDecisionOwner && request.status === 'PENDING' && request.taskAvailable !== false;
  const current = requestDates(request, 'original');
  const proposed = requestDates(request, 'proposed');
  const closeRef = useRef(null);
  const dialogRef = useRef(null);
  const headingRef = useRef(null);

  useModalFocusTrap({
    containerRef: dialogRef,
    initialFocusRef: closeRef,
    restoreFocusRef,
    onClose,
    blocked: busy,
    enabled: !inline
  });

  // Sayfa içi kararda düğmeler kalkar; odak sonucu söyleyen başlığa geçer.
  useEffect(() => {
    if (inline && committedState) headingRef.current?.focus({ preventScroll: true });
  }, [inline, committedState]);

  const decide = async (decision) => {
    const submittedVersion = request.version ?? null;
    setBusy(true);
    setError(null);
    setNotice(null);
    let result;
    try {
      result = await onDecide(request.id, decision, message.trim());
    } catch (decisionError) {
      setError(decisionError?.message || 'Talep kararı kaydedilemedi.');
      return;
    } finally {
      setBusy(false);
    }
    if (!result?.ok) {
      setError(result?.error?.message || result?.message || 'Talep kararı kaydedilemedi.');
      return;
    }
    if (result.value?.request) setCommittedState({ record: result.value.request, baseVersion: submittedVersion });
    if (result.value?.outcome === 'STALE') {
      setError(result.value.message);
      return;
    }
    // Karar kaydedildi ama görünüm yenilenemedi: kullanıcıya açıkça bildirilir.
    if (result.refreshError) {
      setNotice(`Karar kaydedildi. Ancak görünüm yenilenemedi: ${result.refreshError.message || 'bilinmeyen hata'}. Verileri yenileyin.`);
      return;
    }
    if (!inline) onClose();
  };
  const openTask = async (taskId) => {
    if (await openRequestTask(onOpenTask, taskId, { setBusy, setError }) && !inline) onClose();
  };

  const body = (
    <>
      <RequestHead
        name={request.requesterName}
        sicil={request.requesterSicil}
        title={requestHeadline(request)}
        titleId={titleId}
        headingRef={headingRef}
        sentAt={request.createdAt}
        status={request.status !== 'PENDING' && <RequestStatus status={request.status} label={SCHEDULE_STATUS_LABELS[request.status] || request.status} />}
      >
        {!inline && <button ref={closeRef} className="icon-btn" type="button" onClick={onClose} aria-label="Kapat" disabled={busy}><Icons.Close size={15} /></button>}
      </RequestHead>

      <RequestTask request={request} disabled={busy || locked} onOpen={() => openTask(request.taskId)} />
      <RequestQuote quiet="Talep notu eklenmedi.">{request.requesterMessage}</RequestQuote>
      <PlanShift current={current} proposed={proposed} />
      <DateComparison current={current} proposed={proposed} caption="Talep tarih karşılaştırması" />
      {request.status === 'PENDING' && <ImpactNotes busy={busy || locked} request={request} onOpenTask={openTask} />}
      <RequestQuote label="Karar notu">{request.decisionMessage}</RequestQuote>

      {decisionAvailable && (
        <label className="schedule-message-field">
          <span>Yanıt notu <small>(isteğe bağlı)</small></span>
          <textarea className="input" rows={2} maxLength={2000} name="scheduleDecisionNote" value={message} disabled={busy || locked} onChange={(event) => { setLocalDraft({ version: request.version, message: event.target.value }); changeDraft?.({ message: event.target.value }, request.version); }} />
        </label>
      )}
      {error && <div className="schedule-modal-error" role="alert"><Icons.Alert size={13} /> {error}</div>}
      {notice && <div className="schedule-modal-error" role="status"><Icons.Alert size={13} /> {notice}</div>}
      <footer className="schedule-modal-actions">
        {decisionAvailable && <>
          <button className="btn" type="button" disabled={busy || locked} onClick={() => decide('REJECT')}>Reddet</button>
          <button className="btn primary" type="button" disabled={busy || locked} aria-busy={busy} onClick={() => decide('ACCEPT')}>
            <Icons.Check size={13} /> {busy ? 'Kaydediliyor…' : 'Kabul et'}
          </button>
        </>}
        {!decisionAvailable && !inline && <button className="btn primary" type="button" onClick={onClose} disabled={busy}>Tamam</button>}
        {!decisionAvailable && onNext && <button className="btn" type="button" onClick={onNext}>Sıradaki talep <Icons.ChevronRight size={13} /></button>}
      </footer>
    </>
  );

  if (inline) return <article className="request-detail" aria-labelledby={titleId}>{body}</article>;
  return (
    <div className="schedule-modal-layer">
      <button className="schedule-modal-backdrop" type="button" aria-label="Talep ayrıntısını kapat" onClick={onClose} disabled={busy} />
      <section ref={dialogRef} className="schedule-modal request-detail" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>{body}</section>
    </div>
  );
}
