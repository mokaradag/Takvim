'use client';
import LazyPanel from '../../components/LazyPanel.jsx';
import { StudioLoading, StudioOpening } from './StudioOpening.jsx';

// Stüdyo, düzenleyicisi ve biçimleri yalnızca bu sayfa açıldığında yüklenir.
const loadExecutiveReportStudio = () => import('../ai/reports/executive/ExecutiveReportStudio.jsx');

/** Yönetici Raporu sayfası: Stüdyonun tembel yükleme sınırı. */
export function ExecutiveReportPage(props) {
  return (
    <StudioOpening>
      <LazyPanel
        className="studio-panel"
        errorClassName="row studio-loading"
        load={loadExecutiveReportStudio}
        errorTitle="Stüdyo yüklenemedi"
        fallback={<StudioLoading />}
        panelProps={props}
      />
    </StudioOpening>
  );
}
