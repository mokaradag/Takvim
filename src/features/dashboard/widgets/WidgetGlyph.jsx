/** Katalogda bileşenin türünü gösteren küçük çizimler: sayı, çizgi, sütun, çubuk, alan, ısı, liste ve tablo. */
const GLYPHS = {
  number: 'M4 9h6M4 15h9M21 9h6M21 15h9M38 9h6M38 15h9',
  line: 'M4 22 15 16l9 2 11-9 13-5',
  columns: 'M9 23v-7M20 23V10M31 23v-5M42 23V6',
  bars: 'M5 7h40M5 14h28M5 21h17',
  area: 'M4 22c9 0 11-7 20-8s12-6 24-8M4 22h44',
  heat: 'M6 7h9M21 7h9M36 7h9M6 14h9M21 14h9M36 14h9M6 21h9M21 21h9M36 21h9',
  list: 'M5 7h.01M12 7h34M5 14h.01M12 14h26M5 21h.01M12 21h30',
  table: 'M4 6h44M4 14h44M4 22h44M20 6v16'
};

export function WidgetGlyph({ kind }) {
  return <svg className={`widget-glyph is-${kind}`} viewBox="0 0 52 28" width="44" height="24" aria-hidden="true"><path d={GLYPHS[kind]} /></svg>;
}
