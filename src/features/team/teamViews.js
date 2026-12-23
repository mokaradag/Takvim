/** Ekip sayfasının görünümleri: yalnızca sunum tercihi. Yük haritası varsayılandır. */
export const TEAM_VIEWS = Object.freeze([
  Object.freeze({ id: 'harita', label: 'Yük haritası' }),
  Object.freeze({ id: 'masa', label: 'Kişi masası' }),
  Object.freeze({ id: 'tablo', label: 'Zengin tablo' })
]);

export function resolveTeamView(value) {
  return TEAM_VIEWS.some((view) => view.id === value) ? value : 'harita';
}
