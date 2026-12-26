import { createWidgetCatalog, widget } from '../dashboard/widgetCatalog.js';

/** Çözümleme'nin dört sayfası; her birinin düzeni ayrı saklanır. */
export const REPORT_PAGES = Object.freeze([
  Object.freeze({ id: 'overview', label: 'Genel', icon: 'Dashboard' }),
  Object.freeze({ id: 'delivery', label: 'Teslim', icon: 'Flag' }),
  Object.freeze({ id: 'risk', label: 'Risk', icon: 'Critical' }),
  Object.freeze({ id: 'projects', label: 'Projeler', icon: 'Briefcase' })
]);

/** Katalogda bileşenin çizim türü ve yanıtladığı soru görünür (bkz. WidgetGlyph). */
const report = (id, name, group, sizes, glyph, question) => widget(id, name, group, sizes, { glyph, question });

/**
 * Raporların bileşen kataloğu. Görünümleri `reportViews.jsx` verir; Ana sayfada
 * da bulunan bileşen aynı hesabı ve aynı grafiği kullanır.
 */
export const REPORT_CATALOG = createWidgetCatalog({
  groups: [
    { id: 'general', label: 'Genel', icon: 'Dashboard' },
    { id: 'delivery', label: 'Plan ve teslim', icon: 'Flag' },
    { id: 'risk', label: 'Risk', icon: 'Critical' },
    { id: 'people', label: 'Proje ve ekip', icon: 'Users' }
  ],
  widgets: [
    report('measures', 'Dönem ölçüleri', 'general', ['12x2'], 'number', 'Genel durum nedir?'),
    report('status', 'Durum dağılımı', 'general', ['4x4', '6x4'], 'bars', 'İşler hangi durumda?'),
    report('completions', 'Son 30 günde tamamlanma', 'general', ['6x4', '8x4', '12x4', '4x4'], 'line', 'Tamamlanan iş artıyor mu?'),
    report('flow', 'Birikimli akış', 'general', ['6x4', '8x4', '12x4', '4x4'], 'area', 'İş bir aşamada birikiyor mu?'),
    report('curve', 'Plan ve gerçekleşen', 'delivery', ['8x5', '6x5', '12x5'], 'line', 'Plan nerede kaydı?'),
    report('trend', 'Haftalık teslim', 'delivery', ['4x4', '6x4', '8x4', '12x4'], 'line', 'Hız artıyor mu?'),
    report('ontime', 'Zamanında teslim', 'delivery', ['4x4', '6x4', '8x4'], 'columns', 'Termine uyuyor muyuz?'),
    report('slipped', 'En çok geciken teslimler', 'delivery', ['6x5', '4x5', '8x5', '12x5'], 'list', 'Hangi teslimler sarktı?'),
    report('milestones', 'Kilometre taşları', 'delivery', ['6x5', '4x5', '12x5'], 'list', 'Sıradaki büyük teslim ne?'),
    report('density', 'Teslim yoğunluğu', 'delivery', ['6x4', '8x4', '12x4'], 'columns', 'Hangi günler sıkışık?'),
    report('baseline', 'Baz plan sapması', 'delivery', ['6x4', '8x4'], 'bars', 'İlk plandan ne kadar uzaktayız?'),
    report('aging', 'Gecikme yaşı', 'risk', ['4x4', '5x4', '6x4'], 'columns', 'Ne kadardır bekliyor?'),
    report('matrix', 'Öncelik ve aciliyet', 'risk', ['6x4', '7x4', '8x4'], 'heat', 'Önce neye bakmalı?'),
    report('riskMatrix', 'Risk matrisi', 'risk', ['6x4', '4x4', '8x4'], 'heat', 'Kritik işler hangi durumda?'),
    report('overdue', 'Geciken işler', 'risk', ['8x5', '6x5', '4x5', '12x5'], 'list', 'Neler gecikti?'),
    report('critical', 'Kritik işler', 'risk', ['6x4', '4x4'], 'list', 'Hangi iş bitişi kaydırır?'),
    report('dependencies', 'Bağımlılık riski', 'risk', ['12x4', '8x4', '6x4'], 'list', 'Kim kimi bekliyor?'),
    report('hygiene', 'Plan bütünlüğü', 'risk', ['4x4', '6x4'], 'bars', 'Plan verisi eksiksiz mi?'),
    report('scorecard', 'Proje karnesi', 'people', ['12x6'], 'table', 'Projeler yan yana nasıl?'),
    report('attention', 'İlgi isteyen projeler', 'people', ['4x5', '6x5'], 'bars', 'Hangi projeye bakmalı?'),
    report('health', 'Portföy sağlığı', 'people', ['6x5', '5x5', '8x5'], 'heat', 'Hangi proje planının gerisinde?'),
    report('workload', 'Ekip iş yükü', 'people', ['6x5', '4x5', '8x5'], 'bars', 'Kimde ne kadar iş var?'),
    report('units', 'Birim karşılaştırması', 'people', ['6x5', '8x5'], 'bars', 'Hangi birimde iş birikti?'),
    report('labels', 'Etiketler', 'people', ['4x5', '6x5', '4x4', '6x4'], 'bars', 'İş hangi konuda birikti?')
  ],
  ready: {
    overview: {
      plain: 'measures curve attention',
      standard: 'measures curve attention trend ontime aging',
      full: 'measures curve attention trend ontime aging matrix labels.6x4 completions flow scorecard'
    },
    delivery: {
      plain: 'curve.12x5 ontime.6x4 trend.6x4',
      standard: 'curve.12x5 ontime.6x4 trend.6x4 slipped milestones',
      full: 'measures curve.12x5 ontime.6x4 trend.6x4 slipped milestones completions flow density baseline'
    },
    risk: {
      plain: 'aging.5x4 matrix.7x4',
      standard: 'aging.5x4 matrix.7x4 overdue attention',
      full: 'aging.5x4 matrix.7x4 overdue attention riskMatrix critical dependencies.8x4 hygiene'
    },
    projects: {
      plain: 'scorecard',
      standard: 'scorecard workload labels.6x5',
      full: 'scorecard workload labels.6x5 health units curve.12x5'
    }
  }
});
