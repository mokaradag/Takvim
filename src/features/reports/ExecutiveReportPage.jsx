'use client';
import StudioLazyPanel from './StudioLazyPanel.jsx';

// Stüdyo, düzenleyicisi ve biçimleri yalnızca bu sayfa açıldığında yüklenir.
const loadExecutiveReportStudio = () => import('../ai/reports/executive/ExecutiveReportStudio.jsx');

/** Yönetici Raporu sayfası: Stüdyonun tembel yükleme sınırı. */
export function ExecutiveReportPage(props) {
  return (
    <StudioLazyPanel
      load={loadExecutiveReportStudio}
      errorTitle="Stüdyo yüklenemedi"
      fallback={<div className="studio-loading" role="status"><progress aria-hidden="true" /><span>Stüdyo yükleniyor…</span></div>}
      panelProps={props}
    />
  );
}
