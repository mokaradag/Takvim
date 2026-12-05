'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icons } from '../../components/icons.jsx';
import { fmt } from '../../scheduling/dates/index.js';
import {
  useAssignmentCoordinations,
  useNotificationSummary,
  useScheduleRequests,
  useScheduleRequestSummary,
  useTaskActions,
  useTaskNotifications
} from '../../state/hooks/index.js';
import { AssignmentCoordinationDialog } from '../assignment-coordination/AssignmentCoordinationDialog.jsx';
import {
  NOTIFICATION_SOURCES,
  SCHEDULE_STATUS_LABELS,
  notificationCenterCounts,
  notificationCenterItems
} from '../notifications/notificationCenterItems.js';
import { SCHEDULE_DATE_ROWS, requestDates, scheduleDifferenceSummary } from './scheduleChangePresentation.js';
import { reduceScheduleRequestCenterOpen, scheduleRequestCenterViewState } from './scheduleRequestCenterState.js';
import { selectFresherRecord } from './requestInboxPresentation.js';
import { useModalFocusTrap } from './useModalFocusTrap.js';

export const STATUS_LABELS = SCHEDULE_STATUS_LABELS;

function requestHeadline(request) {
  if (request.status === 'PENDING') return 'Tarih değişikliği talebi';
  return `Tarih değişikliği ${STATUS_LABELS[request.status]?.toLocaleLowerCase('tr-TR') || 'sonuçlandı'}`;
}

export function ScheduleRequestDetails({ request: requestProp, onClose, onDecide, onOpenTask, restoreFocusRef }) {
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [committedState, setCommittedState] = useState(null);
  const request = selectFresherRecord(requestProp, committedState?.record, { supersededVersion: committedState?.baseVersion });
  const decisionAvailable = request.isDecisionOwner && request.status === 'PENDING' && request.taskAvailable !== false;
  const current = requestDates(request, 'original');
  const proposed = requestDates(request, 'proposed');
  const summary = scheduleDifferenceSummary(current, proposed);
  const closeRef = useRef(null);
  const dialogRef = useRef(null);

  useModalFocusTrap({
    containerRef: dialogRef,
    initialFocusRef: closeRef,
    restoreFocusRef,
    onClose,
    blocked: busy
  });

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
    onClose();
  };

  return (
    <div className="schedule-modal-layer">
      <button className="schedule-modal-backdrop" type="button" aria-label="Talep ayrıntısını kapat" onClick={onClose} disabled={busy} />
      <section ref={dialogRef} className="schedule-modal schedule-request-details" role="dialog" aria-modal="true" aria-labelledby="schedule-request-title" tabIndex={-1}>
        <header className="schedule-modal-head">
          <div>
            <span className={`schedule-status ${request.status.toLowerCase()}`}>{STATUS_LABELS[request.status] || request.status}</span>
            <h2 id="schedule-request-title">{requestHeadline(request)}</h2>
            <p>{request.requesterName} · {request.projectCode ? `${request.projectCode} · ` : ''}{request.taskTitle}</p>
          </div>
          <button ref={closeRef} className="icon-btn" type="button" onClick={onClose} aria-label="Kapat" disabled={busy}><Icons.Close size={15} /></button>
        </header>

        <table className="schedule-compare">
          <caption className="sr-only">Talep tarih karşılaştırması</caption>
          <thead>
            <tr className="schedule-compare-head">
              <th scope="col"><span className="sr-only">Tarih alanı</span></th>
              <th scope="col">Mevcut</th>
              <th scope="col">Önerilen</th>
            </tr>
          </thead>
          <tbody>
            {SCHEDULE_DATE_ROWS.map(({ key, label }) => (
              <tr className="schedule-compare-row" key={key}>
                <th scope="row">{label}</th>
                {/* Bkz. ScheduleChangeDialog: iki hücre de kullanıcının tarih
                    biçimiyle çizilir. */}
                <td className="tabular">{current[key] ? fmt(current[key], 'dd MMM yyyy') : '—'}</td>
                <td className="tabular schedule-proposed-date">{proposed[key] ? fmt(proposed[key], 'dd MMM yyyy') : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {summary.length > 0 && <div className="schedule-difference-summary">{summary.map((item) => <span key={item}>{item}</span>)}</div>}

        <div className="schedule-request-message">
          <strong>Talep notu</strong>
          <p>{request.requesterMessage || 'Açıklama eklenmedi.'}</p>
        </div>
        {request.decisionMessage && (
          <div className="schedule-request-message decision">
            <strong>Karar notu</strong>
            <p>{request.decisionMessage}</p>
          </div>
        )}
        {decisionAvailable && (
          <label className="schedule-message-field">
            <span>Yanıt notu <small>(isteğe bağlı)</small></span>
            <textarea className="input" rows={2} maxLength={2000} name="scheduleDecisionNote" value={message} disabled={busy} onChange={(event) => setMessage(event.target.value)} />
          </label>
        )}
        {error && <div className="schedule-modal-error" role="alert"><Icons.Alert size={13} /> {error}</div>}
        {notice && <div className="schedule-modal-error" role="status"><Icons.Alert size={13} /> {notice}</div>}
        <footer className="schedule-modal-actions">
          <button className="btn" type="button" disabled={busy || request.taskAvailable === false} title={request.taskAvailable === false ? 'Görev silinmiş veya proje kapatılmış.' : undefined} onClick={async () => {
            setBusy(true);
            setError(null);
            try {
              const result = await onOpenTask(request.taskId);
              if (result?.ok === false) setError(result.error?.message || 'Görev açılamadı.');
              else onClose();
            } catch (openError) {
              setError(openError.message || 'Görev açılamadı.');
            } finally { setBusy(false); }
          }}>
            Görevi aç
          </button>
          <div style={{ flex: 1 }} />
          {decisionAvailable ? <>
            <button className="btn schedule-reject" type="button" disabled={busy} onClick={() => decide('REJECT')}>
              Reddet
            </button>
            <button className="btn primary" type="button" disabled={busy} aria-busy={busy} onClick={() => decide('ACCEPT')}>
              <Icons.Check size={13} /> {busy ? 'Kaydediliyor…' : 'Kabul et'}
            </button>
          </> : <button className="btn primary" type="button" onClick={onClose} disabled={busy}>Tamam</button>}
        </footer>
      </section>
    </div>
  );
}

/**
 * Bildirimden açılan kipli pencereler gövdeye taşınır.
 *
 * Zil `.topbar` içindedir; üst çubuk `isolation: isolate` ve `--z-chrome` ile
 * KENDİ yığılma bağlamını kurar. Pencerenin `--z-modal` katmanı bu bağlamın
 * dışına çıkamıyordu: aynı ya da daha yüksek katmandaki yapışkan çalışma alanı
 * şeritleri (`.workspace-sticky`) ve kenar çubuğu arka perdenin ÜSTÜNE boyanıyor,
 * bulanıklaşmıyor ve tıklanabilir kalıyordu. Gövdede pencere kök bağlamdaki
 * katman sözleşmesine doğrudan katılır.
 *
 * Görünüm kaybolmaz: tema sınıfları gövdede, tema değişkenleri kökte (`html`),
 * yazı ölçeği gövdenin `zoom` değerindedir. Rota AI paneli ve aranabilir seçim
 * panelleri de aynı hedefi kullanır. React olayları portaldan bileşen ağacı
 * boyunca eskisi gibi kabarır; pencereler yalnızca seçimle açıldığı için sunucu
 * çiziminde hiç bulunmaz ve hidrasyon farkı doğmaz.
 */
function NotificationModalPortal({ children }) {
  return typeof document === 'undefined' ? null : createPortal(children, document.body);
}

/**
 * BİRLEŞİK bildirim merkezi.
 *
 * Zil tektir: tarih değişikliği talebi, atama koordinasyonu ve atama olayı aynı
 * panelde, aynı okundu/temizlendi anlambilimiyle görünür. İkinci bir bildirim
 * altyapısı yoktur; her kaynak yalnızca sınırlı bir önizleme taşır ve tam
 * geçmiş Talepler sayfasında ayrıca sayfalanır.
 */
export function ScheduleRequestCenter({ onNavigate }) {
  const requests = useScheduleRequests();
  const coordinations = useAssignmentCoordinations();
  const taskEvents = useTaskNotifications();
  const { decideScheduleChange, openTask, markNotifications, decideAssignmentCoordination } = useTaskActions();
  const summary = useScheduleRequestSummary();
  const notificationSummary = useNotificationSummary();
  const [notificationError, setNotificationError] = useState(null);
  const [marking, setMarking] = useState(false);
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState(null);
  const [selectedCoordination, setSelectedCoordination] = useState(null);
  const rootRef = useRef(null);
  const toggleRef = useRef(null);
  const popoverRef = useRef(null);
  const counts = notificationCenterCounts(summary, notificationSummary);
  const pendingCount = counts.pendingCount;
  const unreadCount = counts.unreadCount;
  const listed = useMemo(
    () => notificationCenterItems({
      scheduleRequests: requests,
      assignmentCoordinations: coordinations,
      taskNotifications: taskEvents
    }),
    [requests, coordinations, taskEvents]
  );
  const mark = async (items, action = 'read') => {
    if (!items.length || marking) return;
    setMarking(true); setNotificationError(null);
    try {
      // Kayıtlar kaynağına göre sunucuda kendi tablosuna yazılır; sürüm ve
      // sahiplik kuralları her kaynakta ayrı uygulanır. Yanıt güncel zil
      // kutusunu taşır: okundu işareti için tam anlık görüntü OKUNMAZ.
      const result = await markNotifications(items, action);
      if (!result?.ok) setNotificationError(result?.message || 'Bildirim güncellenemedi.');
      else if (result.refreshError) setNotificationError(result.refreshError.message || 'Bildirimler yenilenemedi.');
    } catch (error) { setNotificationError(error.message || 'Bildirim güncellenemedi.'); }
    finally { setMarking(false); }
  };
  const {
    hasRequests,
    isOpen: requestCenterOpen,
    disabled: requestToggleDisabled
  } = scheduleRequestCenterViewState(listed, open);

  // Panel açılır pencere katmanında (`--z-popover`) çizilir; tuzak önceliği de
  // budur. Panel açıkken dar ekrana geçen Bilgin sayfası (çekmece katmanı) onu
  // örter ve Tab/Esc görünür sayfaya geçer. Komut paleti engeli korunur.
  useModalFocusTrap({ containerRef: popoverRef, initialFocusRef: popoverRef, restoreFocusRef: toggleRef,
    onClose: () => setOpen(false), enabled: requestCenterOpen, priority: 200, blocksCommandPalette: true });

  useEffect(() => {
    setOpen((current) => reduceScheduleRequestCenterOpen(current, { type: 'sync', hasRequests }));
  }, [hasRequests]);

  useEffect(() => {
    if (!requestCenterOpen) return undefined;
    const handlePointer = (event) => {
      if (!rootRef.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('mousedown', handlePointer);
    return () => {
      document.removeEventListener('mousedown', handlePointer);
    };
  }, [requestCenterOpen]);

  return (
    <>
      <div className="schedule-request-center" ref={rootRef}>
        {/* `disabled` yerine `aria-disabled`: zil, bildirim pencerelerinin odak
            dönüş hedefidir. Liste pencere açıkken boşalırsa devre dışı düğme odak
            alamaz ve odak gövdeye düşerdi. Boş listede tıklama zaten etkisizdir. */}
        <button
          ref={toggleRef}
          className="icon-btn schedule-request-toggle"
          type="button"
          aria-label={`${unreadCount} okunmamış bildirim, ${pendingCount} kararınızı bekleyen kayıt`}
          aria-expanded={requestCenterOpen}
          aria-disabled={requestToggleDisabled || undefined}
          onClick={() => setOpen((current) => reduceScheduleRequestCenterOpen(current, { type: 'toggle', hasRequests }))}
          title={hasRequests ? 'Bildirimler' : 'Bildirim bulunmuyor'}
        >
          <Icons.Bell size={18} aria-hidden="true" />
          {unreadCount > 0 && <span className="schedule-request-badge">{unreadCount > 99 ? '99+' : unreadCount}</span>}
          {pendingCount > 0 && <span className="schedule-action-dot" title="Kararınızı bekleyen kayıtlar var" />}
        </button>
        {requestCenterOpen && (
          <section ref={popoverRef} tabIndex={-1} className="schedule-request-popover chrome-popover" role="dialog" aria-label="Bildirimler">
            <header>
              <div><strong>Bildirimler</strong><small>{pendingCount ? `${pendingCount} kayıt kararınızı bekliyor` : 'Son bildirimler'}</small></div>
              <span>{unreadCount} yeni</span>
            </header>
            <div className="schedule-request-list">
              {listed.map((item) => {
                const scheduleSummary = item.source === NOTIFICATION_SOURCES.SCHEDULE_REQUEST
                  ? scheduleDifferenceSummary(requestDates(item, 'original'), requestDates(item, 'proposed'))[0]
                  : null;
                return (
                  <button type="button" className="schedule-request-card" key={`${item.source}:${item.id}`} onClick={async () => {
                    const taskEvent = item.source === NOTIFICATION_SOURCES.TASK_EVENT;
                    if (!taskEvent) setOpen(false);
                    if (item.source === NOTIFICATION_SOURCES.SCHEDULE_REQUEST) setSelected(item);
                    else if (item.source === NOTIFICATION_SOURCES.ASSIGNMENT_COORDINATION) setSelectedCoordination(item);
                    // Atama olayı bildirim kartıdır: tıklama görevi açar ve
                    // erişim olağan yetkili yükleme yolunda yeniden denetlenir.
                    // Sorumluluğu kaldırılan kişi görevi çoğu zaman artık
                    // göremez; başarısızlık YUTULMAZ. Panel de ancak görev
                    // gerçekten açıldığında kapanır, yoksa ileti görünmezdi.
                    let openFailure = null;
                    if (taskEvent && item.taskId) {
                      try {
                        const result = await openTask?.(item.taskId);
                        if (result?.ok === false) openFailure = result.error?.message || 'Görev açılamadı.';
                      } catch (openError) {
                        openFailure = openError?.message || 'Görev açılamadı.';
                      }
                    }
                    if (taskEvent && !openFailure) setOpen(false);
                    // `mark` başlarken hatayı temizler; açma başarısızlığı bu
                    // yüzden turdan SONRA yazılır.
                    await mark([item]);
                    if (openFailure) setNotificationError(openFailure);
                  }}>
                    <span className={`schedule-status ${item.statusClass}`}>{item.statusLabel}</span>
                    <strong>{item.headline}{item.unread && <span className="schedule-new-label">Yeni</span>}</strong>
                    <small>{item.subtitle}</small>
                    {/* Yedek metin YALNIZCA tarih talebine aittir: künyesi boş
                        bir atama bildirimi "Plan tarihleri için değişiklik"
                        diyerek kendi başlığıyla çelişiyordu. */}
                    <span>{scheduleSummary || item.detail
                      || (item.source === NOTIFICATION_SOURCES.SCHEDULE_REQUEST ? 'Plan tarihleri için değişiklik' : '')}</span>
                    <time>{item.sortAt ? new Date(item.sortAt).toLocaleString('tr-TR') : ''}</time>
                  </button>
                );
              })}
            </div>
            {notificationError && <p role="alert" className="schedule-modal-error">{notificationError}</p>}
            <footer className="schedule-inbox-actions">
              <button type="button" className="btn ghost sm" disabled={marking} onClick={() => mark(listed)}>Okundu işaretle</button>
              <button type="button" className="btn ghost sm" disabled={marking} onClick={() => mark(listed, 'dismiss')}>Görünenleri temizle</button>
              <button type="button" className="btn sm" onClick={() => { setOpen(false); onNavigate?.('talepler'); }}>Tüm talepleri gör <Icons.ChevronRight size={12} /></button>
            </footer>
          </section>
        )}
      </div>
      {selected && (
        <NotificationModalPortal>
          <ScheduleRequestDetails
            request={requests.find((request) => request.id === selected.id) || selected}
            onClose={() => setSelected(null)}
            onDecide={decideScheduleChange}
            onOpenTask={openTask}
            restoreFocusRef={toggleRef}
          />
        </NotificationModalPortal>
      )}
      {selectedCoordination && (
        <NotificationModalPortal>
          <AssignmentCoordinationDialog
            key={selectedCoordination.id}
            record={coordinations.find((item) => item.id === selectedCoordination.id) || selectedCoordination}
            onClose={() => setSelectedCoordination(null)}
            onOpenTask={openTask}
            onDecide={decideAssignmentCoordination}
            restoreFocusRef={toggleRef}
          />
        </NotificationModalPortal>
      )}
    </>
  );
}
