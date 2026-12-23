'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { DateInput } from '../../components/DateInput.jsx';
import { Icons } from '../../components/icons.jsx';
import { DateComparison, PlanShift } from './requestParts.jsx';
import {
  reconcileScheduleProposal,
  scheduleDifferenceSummary,
  scheduleProposalRows
} from './scheduleChangePresentation.js';
import { useModalFocusTrap } from './useModalFocusTrap.js';

export function ScheduleChangeDialog({ task, onCancel, onSubmit, fields = null }) {
  const rows = useMemo(() => scheduleProposalRows(fields), [fields]);
  const targetOnly = rows.length === 1 && rows[0].key === 'targetFinish';
  const current = useMemo(() => ({
    plannedStart: task.plannedStart || null,
    plannedFinish: task.plannedFinish || null,
    targetFinish: task.targetFinish || null
  }), [task.plannedStart, task.plannedFinish, task.targetFinish]);
  const [proposed, setProposed] = useState(current);
  const [message, setMessage] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const messageRef = useRef(null);
  const dialogRef = useRef(null);
  const dirtyDateFieldsRef = useRef(new Set());
  // Yalnızca sorulan alanlar karşılaştırılır: gizli bir alan farklı görünse
  // bile kullanıcı onu önermiyor.
  const summary = useMemo(
    () => scheduleDifferenceSummary(current, proposed, rows),
    [current, proposed, rows]
  );

  useEffect(() => {
    setProposed((dates) => reconcileScheduleProposal(
      current,
      dates,
      dirtyDateFieldsRef.current
    ));
  }, [current]);

  useModalFocusTrap({
    containerRef: dialogRef,
    initialFocusRef: messageRef,
    onClose: onCancel,
    blocked: busy
  });

  const submit = async (event) => {
    event.preventDefault();
    if (!summary.length) {
      setError('En az bir tarih mevcut plandan farklı olmalıdır.');
      return;
    }
    if (proposed.plannedStart && proposed.plannedFinish && proposed.plannedFinish < proposed.plannedStart) {
      setError('Planlanan bitiş, planlanan başlangıçtan önce olamaz.');
      return;
    }
    if (!message.trim()) {
      setError('Değişiklik gerekçesini yazın.');
      messageRef.current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    let result;
    try {
      // YALNIZCA pencerede sorulan alanlar gönderilir. Gizli alanlar da
      // taşınsaydı, pencere açıkken planı başkası değiştirdiğinde öneri
      // panelin eski değerlerini de kalıcılaştırır ve kabul, kullanıcının hiç
      // istemediği bir geri alma yazardı (sunucu eksik alanı güncel görev
      // satırından tamamlar).
      result = await onSubmit({
        taskId: task.id,
        proposedDates: Object.fromEntries(rows.map(({ key }) => [key, proposed[key] || null])),
        message: message.trim()
      });
    } catch (submissionError) {
      setError(submissionError?.message || 'Tarih değişikliği talebi gönderilemedi.');
      return;
    } finally {
      setBusy(false);
    }
    if (!result?.ok) {
      setError(result?.error?.message || 'Tarih değişikliği talebi gönderilemedi.');
      return;
    }
    onCancel();
  };

  return (
    <div className="schedule-modal-layer" role="presentation">
      <button className="schedule-modal-backdrop" type="button" aria-label="Tarih talebi penceresini kapat" onClick={onCancel} disabled={busy} />
      <form ref={dialogRef} className="schedule-modal" role="dialog" aria-modal="true" aria-labelledby="schedule-change-title" onSubmit={submit} tabIndex={-1}>
        <header className="schedule-modal-head">
          <div>
            <h2 id="schedule-change-title">Yeni tarih öner</h2>
            <p>
              {targetOnly
                ? 'Hedef bitiş tarihi bir taahhüttür ve doğrudan değiştirilemez. Planlanan ve gerçekleşen tarihleri panelden kendiniz güncelleyebilirsiniz; öneri yalnızca hedef bitiş için gönderilir.'
                : 'Görev tarihleri hemen değişmez. Öneri, görevi oluşturan kişinin kararına gönderilir.'}
            </p>
          </div>
          <button className="icon-btn" type="button" onClick={onCancel} aria-label="Kapat" disabled={busy}><Icons.Close size={15} /></button>
        </header>

        <PlanShift current={current} proposed={{ ...current, ...proposed }} />
        <DateComparison
          caption="Mevcut ve önerilen görev tarihleri"
          current={current}
          proposed={proposed}
          rows={rows}
          renderProposed={(key, label) => (
            <DateInput
              value={proposed[key] || ''}
              onChange={(value) => {
                dirtyDateFieldsRef.current.add(key);
                setProposed((dates) => ({ ...dates, [key]: value || null }));
              }}
              ariaLabel={`${label} önerisi`}
              allowEmpty
              disabled={busy}
            />
          )}
        />

        <label className="schedule-message-field">
          <span>Değişiklik gerekçesi</span>
          <textarea
            ref={messageRef}
            className="input"
            rows={3}
            maxLength={2000}
            name="scheduleChangeReason"
            value={message}
            disabled={busy}
            onChange={(event) => setMessage(event.target.value)}
            placeholder="Yeni tarihin neden gerekli olduğunu kısaca açıklayın"
          />
        </label>
        {error && <div className="schedule-modal-error" role="alert"><Icons.Alert size={13} /> {error}</div>}
        <footer className="schedule-modal-actions">
          <button className="btn" type="button" onClick={onCancel} disabled={busy}>Vazgeç</button>
          <button className="btn primary" type="submit" disabled={busy} aria-busy={busy}>
            {busy ? 'Gönderiliyor…' : 'Değişiklik öner'}
          </button>
        </footer>
      </form>
    </div>
  );
}
