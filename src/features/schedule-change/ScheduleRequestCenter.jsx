'use client';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icons } from '../../components/icons.jsx';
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
  notificationCenterCounts,
  notificationCenterItems
} from '../notifications/notificationCenterItems.js';
import { ScheduleRequestDetails } from './ScheduleRequestDetails.jsx';
import { dateTime } from './requestInboxPresentation.js';
import { RequestStatus } from './requestParts.jsx';
import { requestDates, scheduleDifferenceSummary } from './scheduleChangePresentation.js';
import { reduceScheduleRequestCenterOpen, scheduleRequestCenterViewState } from './scheduleRequestCenterState.js';
import { useModalFocusTrap } from './useModalFocusTrap.js';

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
export function ScheduleRequestCenter({ onNavigate, onDetailChange, hidden = false }) {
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
  const detailOpen = Boolean(selected || selectedCoordination);
  useLayoutEffect(() => {
    if (!detailOpen) return;
    onDetailChange?.(true);
    return () => onDetailChange?.(false);
  }, [detailOpen, onDetailChange]);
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
  } = scheduleRequestCenterViewState(listed, open && !hidden);

  // Panel açılır pencere katmanında (`--z-popover`) çizilir; tuzak önceliği de
  // budur. Panel açıkken dar ekrana geçen Bilgin sayfası (çekmece katmanı) onu
  // örter ve Tab/Esc görünür sayfaya geçer. Komut paleti engeli korunur.
  useModalFocusTrap({ containerRef: popoverRef, initialFocusRef: popoverRef, restoreFocusRef: toggleRef,
    onClose: () => setOpen(false), enabled: requestCenterOpen, priority: 200, blocksCommandPalette: true });

  useEffect(() => {
    setOpen((current) => !hidden && reduceScheduleRequestCenterOpen(current, { type: 'sync', hasRequests }));
  }, [hasRequests, hidden]);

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
          data-tour="ust.bildirim"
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
                        if (result?.ok === false && !result.cancelled) openFailure = result.error?.message || 'Görev açılamadı.';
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
                    <RequestStatus icon={item.statusIcon} label={item.statusLabel} />
                    <strong>{item.headline}{item.unread && <span className="schedule-new-label">Yeni</span>}</strong>
                    <small>{item.subtitle}</small>
                    {/* Yedek metin YALNIZCA tarih talebine aittir: künyesi boş
                        bir atama bildirimi "Plan tarihleri için değişiklik"
                        diyerek kendi başlığıyla çelişiyordu. */}
                    <span>{scheduleSummary || item.detail
                      || (item.source === NOTIFICATION_SOURCES.SCHEDULE_REQUEST ? 'Plan tarihleri için değişiklik' : '')}</span>
                    <time dateTime={item.sortAt || undefined}>{item.sortAt ? dateTime(item.sortAt) : ''}</time>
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
