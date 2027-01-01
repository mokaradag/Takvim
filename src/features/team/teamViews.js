/** Ekip sayfasının görünümleri: yalnızca sunum tercihi. Yük haritası varsayılandır. */
export const TEAM_VIEWS = Object.freeze([
  Object.freeze({ id: 'harita', label: 'Yük haritası', icon: 'HeatGrid' }),
  Object.freeze({ id: 'masa', label: 'Kişi masası', icon: 'Users' }),
  Object.freeze({ id: 'tablo', label: 'Zengin tablo', icon: 'Table' })
]);

export function resolveTeamView(value) {
  return TEAM_VIEWS.some((view) => view.id === value) ? value : 'harita';
}
