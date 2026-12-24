/** Bileşen biçimleri: yalnızca görünüm. Levha varsayılandır. */
export const WIDGET_STYLES = Object.freeze([
  Object.freeze({ id: 'levha', label: 'Levha', icon: 'Columns' }),
  Object.freeze({ id: 'karo', label: 'Karo', icon: 'Dashboard' }),
  Object.freeze({ id: 'sayfa', label: 'Sayfa', icon: 'Notes' })
]);

export function resolveWidgetStyle(value) {
  return WIDGET_STYLES.some((style) => style.id === value) ? value : 'levha';
}
