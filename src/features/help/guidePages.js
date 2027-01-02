import { DECISION_VIEW, EXECUTIVE_REPORT_VIEW } from '../../components/shell/navigation.js';

/**
 * Üst çubuktaki yardım düğmesinin çıktığı sayfalar: kendi turu olanlar. Kabuk, tur listesini yüklemeden bilir.
 * Kullanım Rehberi'nin kendisinde ve Sistem Yönetimi'nde düğme yoktur.
 */
export const GUIDED_PAGES = new Set([
  'ozet', 'veri', 'gantt', 'kanban', 'takvim', 'yapi', 'wbs', 'kisi', 'talepler', 'rapor', 'bilgin', 'ayarlar',
  DECISION_VIEW, EXECUTIVE_REPORT_VIEW
]);
