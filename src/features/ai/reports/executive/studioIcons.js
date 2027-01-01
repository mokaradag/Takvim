/**
 * Stüdyo seçeneklerinin ikonları. Anahtarlar sunucuyla ortak sözlüklerin kimlikleridir; ikon adları `components/icons`
 * kataloğundandır. İkon yalnızca seçeneği tanıtır: adı her zaman yanında yazar.
 */

export const PERIOD_ICONS = Object.freeze({ haftalik: 'CalendarWeek', aylik: 'CalendarMonth', ozel: 'CalendarRange' });

/** Ayrıntı arttıkça satır sayısı artar. */
export const DETAIL_ICONS = Object.freeze({ kisa: 'TextBrief', standart: 'TextMedium', kapsamli: 'TextFull' });

/** Rapor yazarı: hız, süre ile derinlik dengesi, üst nitelik. */
export const MODEL_ICONS = Object.freeze({ hizli: 'Bolt', dengeli: 'Scale', guclu: 'Gem' });

/** Öncelik eşiği görevlerdeki çubuklarla gösterilir: çubuk sayısı eşiğin başladığı önceliktir. */
export const THRESHOLD_PRIORITIES = Object.freeze({ tum: 'low', orta_ve_uzeri: 'medium', yuksek_ve_uzeri: 'high', kritik: 'critical' });

export const COMPONENT_ICONS = Object.freeze({
  paragraf: 'Notes', alt_baslik: 'TextSize', madde_listesi: 'List', numarali_liste: 'List',
  tablo: 'Table', gosterge_karti: 'Dashboard', grafik: 'Chart', vurgu_kutusu: 'Lightbulb'
});

/** Düzenleme eylemleri: `[ikon, ton]`. Ton eylem grubunu, riskte ve başarıda ise anlamı izler. */
export const REFINE_ACTION_ICONS = Object.freeze({
  maddele: ['List', 'blue'],
  duzyaziya: ['Notes', 'blue'],
  kisalt: ['TextBrief', 'violet'],
  netlestir: ['Lightbulb', 'violet'],
  profesyonel: ['Briefcase', 'violet'],
  yonetim_onemi: ['Target', 'blue'],
  riskleri_one_cikar: ['Critical', 'amber'],
  basarilari_vurgula: ['TrendUp', 'teal'],
  ayrintilandir: ['Layers', 'teal'],
  yeniden_sentezle: ['Refresh', 'teal'],
  ozel: ['Edit', 'blue']
});
