'use client';
import StudioLazyPanel from './StudioLazyPanel.jsx';
import { StudioLoading, StudioOpening } from './StudioOpening.jsx';

// Stüdyo, düzenleyicisi ve biçimleri yalnızca bu sayfa açıldığında yüklenir.
const loadExecutiveReportStudio = () => import('../ai/reports/executive/ExecutiveReportStudio.jsx');

/** Yönetici Raporu sayfası: Stüdyonun tembel yükleme sınırı. */
export function ExecutiveReportPage(props) {
  return (
    <StudioOpening>
      <StudioLazyPanel
        load={loadExecutiveReportStudio}
        errorTitle="Stüdyo yüklenemedi"
        fallback={<StudioLoading />}
        panelProps={props}
      />
    </StudioOpening>
  );
}
