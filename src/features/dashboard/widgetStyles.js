/** Bileşen biçimleri: yalnızca görünüm. Levha varsayılandır. */
export const WIDGET_STYLES = Object.freeze([
  Object.freeze({ id: 'levha', label: 'Levha' }),
  Object.freeze({ id: 'karo', label: 'Karo' }),
  Object.freeze({ id: 'sayfa', label: 'Sayfa' })
]);

export function resolveWidgetStyle(value) {
  return WIDGET_STYLES.some((style) => style.id === value) ? value : 'levha';
}
