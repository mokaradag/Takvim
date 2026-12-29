import { createWidgetCatalog, widget } from './widgetCatalog.js';

/**
 * Ana sayfanın bileşen kataloğu; sayfaları seçilen odaktır (bkz. homeFocus.js).
 * `team`: kişi kırılımı gösterir, tek kişinin işlerinde anlamsızdır.
 */
export const HOME_CATALOG = createWidgetCatalog({
  groups: [
    { id: 'general', label: 'Genel', icon: 'Dashboard' },
    { id: 'progress', label: 'İlerleme', icon: 'TrendUp' },
    { id: 'team', label: 'Ekip', icon: 'Users' },
    { id: 'projects', label: 'Proje', icon: 'Briefcase' },
    { id: 'risk', label: 'Risk', icon: 'Critical' },
    { id: 'outlook', label: 'Öngörü', icon: 'Compass' }
  ],
  widgets: [
    widget('counts', 'Durum sayıları', 'general', ['12x2']),
    widget('horizon', 'Zaman şeridi', 'general', ['8x5', '12x5']),
    widget('upcoming', 'Yaklaşan teslimler', 'general', ['4x5', '4x4', '6x4']),
    widget('today', 'Bugün', 'general', ['4x4', '6x4']),
    widget('starting', 'Yedi gün içinde başlayacaklar', 'general', ['4x4', '6x4']),
    widget('calendar', 'Ay görünümü', 'general', ['4x4', '6x4', '4x5']),
    widget('decisions', 'Kararınızı bekleyenler', 'general', ['3x4', '4x4']),
    widget('recurring', 'Tekrarlayan işler', 'general', ['4x4', '6x4']),
    widget('trend', 'Tamamlanma eğilimi', 'progress', ['5x4', '6x4', '8x4', '12x4']),
    widget('status', 'Durum dağılımı', 'progress', ['4x4', '6x4']),
    widget('curve', 'Plan eğrisi', 'progress', ['6x4', '8x4', '12x4']),
    widget('ontime', 'Zamanında teslim', 'progress', ['4x4', '6x4']),
    widget('labels', 'Etiket dağılımı', 'progress', ['4x4', '6x4']),
    widget('workload', 'Ekip iş yükü', 'team', ['6x4', '4x4', '8x4'], { team: true }),
    widget('available', 'Müsait kişiler', 'team', ['4x4', '3x4'], { team: true }),
    widget('units', 'Birim karşılaştırması', 'team', ['6x4', '8x4'], { team: true }),
    widget('projects', 'Projeler', 'projects', ['6x4', '8x4', '12x5']),
    widget('health', 'Portföy sağlığı', 'projects', ['5x4', '6x4', '8x5']),
    widget('milestones', 'Kilometre taşları', 'projects', ['6x4', '4x4', '12x4']),
    widget('baseline', 'Baz plan sapması', 'projects', ['6x4', '8x4']),
    widget('aging', 'Gecikme yaşlandırması', 'risk', ['3x4', '4x4']),
    widget('hygiene', 'Plan bütünlüğü', 'risk', ['4x4', '3x4']),
    widget('dependencies', 'Bağımlılık riski', 'risk', ['12x4', '8x4', '6x4']),
    widget('critical', 'Kritik işler', 'risk', ['6x4', '4x4']),
    widget('matrix', 'Öncelik ve aciliyet', 'risk', ['6x4', '8x4']),
    widget('density', 'Teslim yoğunluğu', 'risk', ['6x4', '8x4', '12x4']),
    widget('outlook', 'Açık iş öngörüsü', 'outlook', ['6x4', '8x4', '12x4']),
    widget('lateness', 'Gecikme olasılığı', 'outlook', ['6x4', '4x4'])
  ],
  available: (item, focus) => !(item.team && focus === 'mine'),
  ready: {
    mine: {
      plain: 'counts horizon upcoming',
      standard: 'counts horizon upcoming trend status decisions',
      full: 'counts horizon upcoming today calendar starting trend status decisions critical.6x4 matrix.6x4 hygiene recurring aging.4x4'
    },
    team: {
      plain: 'counts horizon upcoming workload projects',
      standard: 'counts horizon upcoming workload projects outlook.12x4 trend status decisions health aging hygiene dependencies',
      full: 'counts horizon upcoming workload projects outlook.12x4 trend status decisions available units density.12x4 health aging hygiene matrix critical dependencies'
    },
    projects: {
      plain: 'counts horizon.12x5 health.6x4 projects',
      standard: 'counts horizon.12x5 health.6x4 projects dependencies.8x4 aging.4x4 trend.8x4 workload.4x4',
      full: 'counts horizon.12x5 health.6x4 projects curve.8x4 aging.4x4 milestones baseline dependencies.8x4 hygiene trend.8x4 workload.4x4 critical matrix units density'
    }
  }
});
