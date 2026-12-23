'use client';
import { useEffect, useId, useRef, useState } from 'react';
import { fetchAssignmentCoordination } from '../../data/api/assignmentCoordinationClient.js';
import { Icons } from '../../components/icons.jsx';
import { Avatar } from '../../components/ui.jsx';
import {
  COORDINATION_DECISIONS,
  COORDINATION_DECISION_LABELS,
  COORDINATION_MODES,
  COORDINATION_STATUS_LABELS
} from '../../domain/assignment/assignmentCoordination.js';
import { fmt } from '../../scheduling/dates/index.js';
import { dateTime } from '../schedule-change/requestInboxPresentation.js';
import { RequestHead, RequestQuote, RequestStatus, RequestTask, openRequestTask } from '../schedule-change/requestParts.jsx';
import { useModalFocusTrap } from '../schedule-change/useModalFocusTrap.js';
import { assignmentCoordinationDialogPolicy } from './assignmentCoordinationDialogPolicy.js';
import { AssigneeLoad } from './AssigneeLoad.jsx';
import { DirectoryPersonSearch } from './DirectoryPersonSearch.jsx';

/**
 * Atama koordinasyonunun ayrıntısı ve kararı.
 *
 * Yerleşim ve klavye davranışı tarih talebiyle aynıdır: pencerede odak içeride
 * tutulur, Escape kapatır, karar kaydı sürerken kapatma engellenir; Talepler
 * sayfasında aynı içerik listenin yanında (`inline`) durur.
 */

function headline(record) {
  if (record.mode === COORDINATION_MODES.NOTICE) return 'Bölüm dışı atama bildirimi';
  if (record.status === 'PENDING') return 'Atama talebi';
  return `Atama talebi · ${COORDINATION_STATUS_LABELS[record.status] || record.status}`;
}

const PRIMARY_DECISIONS = new Set([COORDINATION_DECISIONS.APPROVE]);

export function AssignmentCoordinationDialog({
  record: recordProp,
  onClose,
  onDecide,
  onOpenTask,
  restoreFocusRef,
  loadRecord = fetchAssignmentCoordination,
  inline = false, draft, draftFor, changeDraft, locked: listedLocked = false, lockedFor,
  onNext = null
}) {
  const [localDraft, setLocalDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  // Sunucunun kararla birlikte döndürdüğü YETKİLİ kayıt. Liste yenilenene dek
  // eski durum/düğmeler gösterilmez; ancak daha yeni bir sunucu kaydı gelirse
  // elde tutulan kopyanın yerini alır.
  const [committedState, setCommittedState] = useState(null);
  // Sonucu doğrulanamayan ağ/zaman aşımı yanıtında, aynı eski sürüm üzerinden
  // yinelenen karar verilmesini engelleyen kilit.
  const [unconfirmed, setUnconfirmed] = useState(null);
  // Kesin yetki/çakışma reddinde yeni doğrulama tamamlanana dek bayat düğmeleri gizleyen kilit.
  const [rejected, setRejected] = useState(null);
  const [verification, setVerification] = useState(null);
  const [revision, setRevision] = useState(0);
  const lookupGeneration = useRef(0);
  const { id } = recordProp;
  const { permissionKey, shouldVerify, record, verifying, verificationError, hideDetails, decisionsLocked, decisions } =
    assignmentCoordinationDialogPolicy(recordProp, { verification, revision, committedState, unconfirmed, rejected });
  const version = record.version;
  const currentDraft = localDraft?.version === version ? localDraft : (draftFor ? draftFor(version) : draft);
  const { message = '', suggested = null, suggesting = Boolean(suggested) } = currentDraft || {};
  const updateDraft = (values) => {
    setLocalDraft({ ...currentDraft, ...values, version });
    changeDraft?.(values, version);
  };
  const locked = lockedFor ? lockedFor(record.version) : listedLocked;
  useEffect(() => {
    if (!shouldVerify) return undefined;
    const generation = ++lookupGeneration.current;
    async function verify() {
      try {
        const result = await loadRecord(id);
        if (generation !== lookupGeneration.current) return;
        const record = result.ok ? result.value.record : null;
        const message = result.message || 'Koordinasyon kaydı artık görüntülenemiyor.';
        setVerification({ id, revision, permissionKey, record, error: record ? null : message });
      } catch {
        if (generation === lookupGeneration.current) {
          setVerification({ id, revision, permissionKey, record: null, error: 'Koordinasyon kaydı yenilenemedi.' });
        }
      }
    }
    verify();
    return () => { if (generation === lookupGeneration.current) lookupGeneration.current += 1; };
  }, [id, loadRecord, permissionKey, revision, shouldVerify]);

  const titleId = useId();
  const closeRef = useRef(null);
  const dialogRef = useRef(null);
  const headingRef = useRef(null);
  useModalFocusTrap({ containerRef: dialogRef, initialFocusRef: closeRef, restoreFocusRef, onClose, blocked: busy, enabled: !inline });
  // Sayfa içi kararda düğmeler kalkar; odak sonucu söyleyen başlığa geçer.
  useEffect(() => {
    if (inline && committedState) headingRef.current?.focus({ preventScroll: true });
  }, [inline, committedState]);

  const verifyAgain = () => { setError(null); setRevision((value) => value + 1); };
  const canSuggest = decisions.includes(COORDINATION_DECISIONS.REQUEST_CHANGE);
  // Etiket yanıt notunu "değişiklik isteğinde zorunlu" diye bildirir; düğme de
  // aynı kuralı uygular. Uygulanmadığında boş notlu istek gidiyor ve kullanıcı
  // ya gidiş-dönüş sonrası geç bir hata alıyor ya da etiket yalan oluyordu.
  const noteMissing = !message.trim();

  const decide = async (decision) => {
    const submittedVersion = record.version;
    const submittedLookup = lookupGeneration.current;
    setBusy(true);
    setError(null);
    setNotice(null);
    let result;
    try {
      result = await onDecide(record.id, {
        decision,
        message: message.trim(),
        version: submittedVersion,
        suggestedAssigneeSicil: decision === COORDINATION_DECISIONS.REQUEST_CHANGE ? suggested?.sicil ?? null : null
      });
    } catch (decisionError) {
      setError(decisionError?.message || 'Karar kaydedilemedi.');
      return;
    } finally {
      setBusy(false);
    }
    if (!result?.ok) {
      if (['OUTCOME_UNKNOWN', 'CONFLICT', 'FORBIDDEN'].includes(result?.code)) {
        if (result.record) {
          setCommittedState({ record: result.record, baseVersion: submittedVersion });
          if (lookupGeneration.current === submittedLookup) {
            lookupGeneration.current += 1;
            setVerification({ id, revision, permissionKey, record: result.record, error: null });
          }
          setUnconfirmed(null);
          setRejected(null);
        } else if (result?.code === 'OUTCOME_UNKNOWN') {
          setUnconfirmed({ id: record.id, version: submittedVersion });
        } else {
          setRejected({ id: record.id, version: submittedVersion, revision, permissionKey });
        }
      }
      if (result?.refreshError) setNotice(result.refreshError.message || 'Görünüm yenilenemedi.');
      setError(result?.message || result?.error?.message || 'Karar kaydedilemedi.');
      return;
    }
    setUnconfirmed(null);
    setRejected(null);
    if (result.value?.record) setCommittedState({ record: result.value.record, baseVersion: submittedVersion });
    if (result.value?.outcome === 'STALE') {
      setError(result.value.message);
      return;
    }
    // Karar KAYDEDİLDİ ama görünüm uzlaştırılamadı: bu başarılı eşitleme gibi
    // sunulmaz. Pencere sunucunun döndürdüğü kayıtla açık kalır.
    if (result.refreshError) {
      setNotice(`${result.value?.message || 'Karar kaydedildi.'} Ancak görünüm yenilenemedi: `
        + `${result.refreshError.message || 'bilinmeyen hata'}. Verileri yenileyin.`);
      return;
    }
    if (!inline) onClose();
  };
  const openTask = async () => {
    if (await openRequestTask(onOpenTask, record.taskId, { setBusy, setError }) && !inline) onClose();
  };

  const close = !inline && (
    <button ref={closeRef} className="icon-btn" type="button" onClick={onClose} aria-label="Kapat" disabled={busy}>
      <Icons.Close size={15} />
    </button>
  );
  const statusLabel = COORDINATION_STATUS_LABELS[record.status] || record.status;
  const body = (
    <>
      {hideDetails ? (
        <header className="request-head">
          <div><h2 id={titleId}>Atama koordinasyonu</h2></div>
          {close}
        </header>
      ) : (
        <RequestHead
          name={record.requesterName}
          sicil={record.requesterSicil}
          title={headline(record)}
          titleId={titleId}
          headingRef={headingRef}
          sentAt={record.createdAt}
          status={record.status !== 'PENDING' && <RequestStatus status={record.status} label={statusLabel} />}
        >
          {close}
        </RequestHead>
      )}

      {verifying && <p role="status" className="muted">Güncel kayıt yükleniyor…</p>}
      {verificationError && <p role="alert" className="schedule-modal-error">{verificationError}
        <button type="button" className="btn ghost sm" onClick={verifyAgain}>Kaydı yenile</button>
      </p>}
      {!hideDetails && <>
        <RequestTask request={record} disabled={busy || locked} onOpen={openTask} />
        <RequestQuote>{record.requesterMessage}</RequestQuote>
        <dl className="coordination-facts">
          <div className="is-person">
            <dt>Görevlendirilen</dt>
            <dd>
              <Avatar name={record.assigneeName} employeeNo={record.assigneeSicil} lookupPerson={false} size="md" />
              <span>
                <strong>{record.assigneeName}</strong>
                <small className="tabular">Sicil {record.assigneeSicil}</small>
                {record.assigneeOrganization && <small>{record.assigneeOrganization}</small>}
              </span>
              <AssigneeLoad sicil={record.assigneeSicil} />
            </dd>
          </div>
          <div>
            <dt>{record.mode === COORDINATION_MODES.NOTICE ? 'Atayan' : 'Talep eden'}</dt>
            <dd>
              <strong>{record.requesterName}</strong>
              <small className="tabular">Sicil {record.requesterSicil}</small>
            </dd>
          </div>
          <div>
            <dt>Termin</dt>
            <dd><strong className="tabular">{record.targetFinish ? fmt(record.targetFinish, 'dd MMM yyyy') : '—'}</strong></dd>
          </div>
          {record.decidedAt && (
            <div>
              <dt>Son yanıt</dt>
              <dd><strong className="tabular">{dateTime(record.decidedAt)}</strong>
                {record.decisionByName && <small>{record.decisionByName}</small>}</dd>
            </div>
          )}
        </dl>
        <RequestQuote label="Yanıt notu">{record.decisionMessage}</RequestQuote>
        <RequestQuote label="Alternatif öneri">
          {record.suggestedAssigneeName && `${record.suggestedAssigneeName} · Sicil ${record.suggestedAssigneeSicil}`}
        </RequestQuote>

        {decisions.length > 0 && (
          <label className="schedule-message-field">
            <span>Yanıt notu {canSuggest ? <small>(değişiklik isteğinde zorunlu)</small> : <small>(isteğe bağlı)</small>}</span>
            <textarea className="input" rows={2} maxLength={2000} name="coordinationDecisionNote"
              value={message} disabled={busy || locked} onChange={(event) => { updateDraft({ message: event.target.value }); }} />
          </label>
        )}
        {canSuggest && (suggesting ? (
          <div className="coordination-suggestion">
            <span className="label">Bunun yerine önerilecek personel <small>(isteğe bağlı)</small></span>
            <DirectoryPersonSearch
              autoFocus
              ariaLabel="Alternatif personel ara"
              placeholder="Ad veya sicil ile ara"
              selected={suggested}
              disabled={busy || locked}
              onSelect={(value) => { updateDraft({ suggested: value }); }}
            />
            <p className="muted">Yalnızca kendi personelinizi önerebilirsiniz.</p>
          </div>
        ) : (
          <button type="button" className="btn ghost sm coordination-suggest" disabled={busy || locked} onClick={() => updateDraft({ suggesting: true })}>
            <Icons.UserPlus size={13} /> Başka kişi öner
          </button>
        ))}

        {error && <div className="schedule-modal-error" role="alert"><Icons.Alert size={13} /> {error}</div>}
        {notice && <div className="schedule-modal-error" role="status"><Icons.Alert size={13} /> {notice}</div>}
        {decisionsLocked && shouldVerify && <button type="button" className="btn ghost sm" onClick={verifyAgain}>Kaydı yenile</button>}

        <footer className="schedule-modal-actions">
          {[...decisions].sort((left, right) => PRIMARY_DECISIONS.has(left) - PRIMARY_DECISIONS.has(right)).map((decision) => (
            <button key={decision} type="button" aria-busy={busy}
              disabled={busy || locked || (decision === COORDINATION_DECISIONS.REQUEST_CHANGE && noteMissing)}
              title={decision === COORDINATION_DECISIONS.REQUEST_CHANGE && noteMissing
                ? 'Değişiklik isteğinde yanıt notu zorunludur.' : undefined}
              className={`btn${PRIMARY_DECISIONS.has(decision) ? ' primary' : ''}`}
              onClick={() => decide(decision)}>
              {PRIMARY_DECISIONS.has(decision) && <Icons.Check size={13} />} {COORDINATION_DECISION_LABELS[decision]}
            </button>
          ))}
          {!decisions.length && !inline && <button className="btn primary" type="button" onClick={onClose} disabled={busy}>Tamam</button>}
          {!decisions.length && onNext && <button className="btn" type="button" onClick={onNext}>Sıradaki talep <Icons.ChevronRight size={13} /></button>}
        </footer>
      </>}
    </>
  );

  if (inline) return <article className="request-detail" aria-labelledby={titleId}>{body}</article>;
  return (
    <div className="schedule-modal-layer">
      <button className="schedule-modal-backdrop" type="button" aria-label="Atama koordinasyonunu kapat" onClick={onClose} disabled={busy} />
      <section ref={dialogRef} className="schedule-modal coordination-modal request-detail" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>{body}</section>
    </div>
  );
}
