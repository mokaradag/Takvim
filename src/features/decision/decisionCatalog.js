import { MANAGEMENT_LEVELS } from '../../domain/organization/managementLevel.js';
import { createWidgetCatalog, widget } from '../dashboard/widgetCatalog.js';

/**
 * Karar Destek'in bileşen kataloğu; her bileşen bir yönetim sorusudur.
 *
 * Sayfalar düzeyden bağımsızdır: kullanıcının kendi düzeni görevi değiştiğinde
 * de geçerli kalır. Düzey yalnız hazır düzeni seçer.
 */

const question = (id, name, group, sizes, glyph) => widget(id, name, group, sizes, { glyph });

const GROUPS = [
  { id: 'forecast', label: 'Öngörü', icon: 'TrendUp' },
  { id: 'scenario', label: 'Senaryolar', icon: 'Sliders' },
  { id: 'balance', label: 'Dengeleme', icon: 'Users' }
];

const WIDGETS = [
  question('outlook', 'İş birikecek mi?', 'forecast', ['8x5', '12x5', '6x4'], 'area'),
  question('rates', 'Gelen işi karşılayabiliyor muyuz?', 'forecast', ['6x5', '6x4', '8x4', '12x4'], 'columns'),
  question('risk', 'Hangi teslimler riskli?', 'forecast', ['6x5', '4x5', '8x5', '12x5'], 'list'),
  question('aging', 'Hangi iş olağandan uzun sürüyor?', 'forecast', ['6x5', '8x5', '12x5'], 'bars'),
  question('pressure', 'İş nerede birikiyor?', 'forecast', ['12x4', '12x5', '8x5', '6x4'], 'bars'),
  question('change', 'Olağandışı bir şey oldu mu?', 'forecast', ['8x4', '6x4', '6x5', '12x5'], 'line'),
  question('scenario', 'Ne olursa ne olur?', 'scenario', ['12x5', '8x5'], 'area'),
  question('comparison', 'Hangi senaryo daha iyi?', 'scenario', ['8x4', '6x4', '12x4'], 'list'),
  question('recovery', 'Hedefe inmek için ne gerekir?', 'scenario', ['4x4', '6x4'], 'number'),
  question('drivers', 'Sonuç en çok neye bağlı?', 'scenario', ['6x4', '8x4', '12x4'], 'bars'),
  question('balance', 'İş daha iyi dağıtılabilir mi?', 'balance', ['7x5', '6x5', '12x5'], 'bars'),
  question('frontier', 'Kaç taşıma ne kazandırır?', 'balance', ['5x5', '6x5'], 'line'),
  question('moves', 'Hangi işler kime geçmeli?', 'balance', ['12x5', '6x5'], 'list')
];

const groupIds = (group) => WIDGETS.filter((item) => item.group === group).map((item) => item.id);

/** Sayfada anlamlı olan sorular; Ufuk'ta büyük çizimin ve yan bölümün anlattığı yinelenmez. */
const PAGE_QUESTIONS = Object.freeze({
  ufuk: ['risk', 'aging', 'pressure', 'change', 'recovery', 'drivers'],
  'ufuk-senaryo': ['comparison', 'recovery', 'drivers'],
  'ufuk-denge': ['balance', 'moves'],
  defter: WIDGETS.map((item) => item.id).filter((id) => id !== 'frontier' && id !== 'moves'),
  pano: [...groupIds('forecast'), 'recovery', 'drivers'],
  'pano-senaryo': groupIds('scenario'),
  'pano-denge': groupIds('balance')
});

/** Alanın, seçilen düzendeki sayfası. */
export const decisionPage = (layout, area) => (area === 'forecast' ? layout : `${layout}-${area === 'scenario' ? 'senaryo' : 'denge'}`);

const LEVEL_READY = Object.freeze({
  member: {
    ufuk: { plain: 'risk.12x5', standard: 'risk aging', full: 'risk aging change.12x5' },
    defter: 'risk aging outlook rates',
    pano: { plain: 'outlook risk.4x5', standard: 'outlook risk.4x5 aging rates', full: 'outlook risk.4x5 aging rates change.12x5' }
  },
  lead: {
    ufuk: { plain: 'risk aging', standard: 'risk aging change recovery', full: 'risk aging change recovery pressure drivers.12x4' },
    defter: 'outlook risk balance aging rates',
    pano: { plain: 'outlook risk.4x5', standard: 'outlook risk.4x5 aging rates change recovery', full: 'outlook risk.4x5 aging rates change recovery pressure drivers.12x4' }
  },
  manager: {
    ufuk: { plain: 'pressure', standard: 'pressure risk change.6x5', full: 'pressure risk change.6x5 aging.12x5 drivers.8x4 recovery' },
    defter: 'pressure outlook risk change recovery',
    pano: { plain: 'pressure outlook.12x5', standard: 'pressure outlook risk.4x5 change recovery', full: 'pressure outlook risk.4x5 change recovery aging rates drivers.12x4' }
  },
  director: {
    ufuk: { plain: 'pressure', standard: 'pressure change.6x4 drivers', full: 'pressure change recovery drivers.12x4 risk aging' },
    defter: 'pressure outlook change drivers risk',
    pano: { plain: 'pressure outlook.12x5', standard: 'pressure outlook.12x5 change.6x4 drivers', full: 'pressure outlook.12x5 change.6x4 drivers risk aging rates.8x4 recovery' }
  },
  sector: {
    ufuk: { plain: 'pressure.12x5', standard: 'pressure.12x5 change.6x4 drivers', full: 'pressure.12x5 change recovery drivers.12x4' },
    defter: 'pressure outlook change comparison',
    pano: { plain: 'pressure.12x5 outlook.12x5', standard: 'pressure.12x5 outlook.12x5 change.6x4 drivers', full: 'pressure.12x5 outlook.12x5 change recovery drivers rates.6x4' }
  }
});

const same = (text) => ({ plain: text, standard: text, full: text });
const SHARED_READY = Object.freeze({
  'ufuk-senaryo': { plain: 'comparison.6x4 recovery.6x4', standard: 'comparison.6x4 recovery.6x4 drivers.12x4', full: 'comparison.6x4 recovery.6x4 drivers.12x4' },
  'ufuk-denge': { plain: 'moves', standard: 'moves', full: 'moves balance.12x5' },
  'pano-senaryo': { plain: 'scenario comparison.6x4 recovery.6x4', standard: 'scenario comparison.6x4 recovery.6x4 drivers.12x4', full: 'scenario comparison.6x4 recovery.6x4 drivers.12x4' },
  'pano-denge': { plain: 'balance frontier', standard: 'balance frontier moves', full: 'balance frontier moves' }
});

const CATALOGS = new Map(MANAGEMENT_LEVELS.map((level) => {
  const { ufuk, defter, pano } = LEVEL_READY[level];
  return [level, createWidgetCatalog({
    groups: GROUPS, widgets: WIDGETS, ready: { ufuk, defter: same(defter), pano, ...SHARED_READY },
    available: (item, page) => PAGE_QUESTIONS[page].includes(item.id)
  })];
}));

/** Düzeyin kataloğu; bileşenler ve sayfalar ortaktır, yalnız hazır düzenler ayrılır. */
export const decisionCatalog = (level) => CATALOGS.get(level) ?? CATALOGS.get('member');
