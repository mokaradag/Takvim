const bar = (x, y, width, height, tone) => <rect key={`${x}-${y}`} x={x} y={y} width={width} height={height} rx="1.5" className={tone && `is-${tone}`} />;
const line = (d, tone = 'link') => <path key={d} d={d} className={`is-${tone}`} />;

/** Sayfaların küçük çizimleri: gerçek ekranın düzenini anlatır, veri taşımaz. */
const SKETCHES = {
  ozet: [bar(6, 6, 24, 14), bar(34, 6, 24, 14), bar(62, 6, 24, 14, 'accent'), bar(6, 26, 52, 26), bar(62, 26, 24, 26)],
  veri: [bar(6, 6, 80, 4, 'strong'), ...[16, 25, 34, 43].map((y) => bar(6, y, 46, 4)), bar(58, 16, 12, 4, 'accent'), bar(58, 25, 12, 4), bar(58, 34, 12, 4, 'accent'), bar(58, 43, 12, 4), ...[16, 25, 34, 43].map((y) => bar(76, y, 10, 4))],
  gantt: [bar(6, 8, 30, 6, 'accent'), bar(24, 19, 32, 6), bar(44, 30, 26, 6), bar(60, 41, 26, 6), line('M48 4V54', 'now')],
  kanban: [6, 34, 62].flatMap((x, column) => [bar(x, 6, 24, 3, 'strong'), ...Array.from({ length: 3 - (column % 2) }, (_, row) => bar(x, 13 + row * 13, 24, 10, column === 1 && !row ? 'accent' : undefined))]),
  takvim: Array.from({ length: 20 }, (_, day) => bar(6 + (day % 5) * 16.5, 6 + Math.floor(day / 5) * 12, 14, 9, day === 7 ? 'accent' : undefined)),
  yapi: [bar(6, 6, 26, 7, 'strong'), bar(20, 19, 30, 7), bar(20, 31, 30, 7), bar(34, 43, 34, 7, 'accent'), line('M12 13V35H20M12 23H20M27 38V47H34')],
  talepler: [bar(6, 6, 28, 46), bar(40, 6, 46, 30), bar(40, 42, 20, 9, 'accent'), bar(64, 42, 22, 9)],
  rapor: [bar(6, 6, 24, 12), bar(34, 6, 24, 12), bar(62, 6, 24, 12), ...[22, 14, 26, 18, 10].map((height, index) => bar(8 + index * 16, 52 - height, 9, height, index === 2 ? 'accent' : undefined))],
  karar: [line('M6 46C24 44 30 20 46 22S66 40 86 14', 'curve'), line('M6 52H86'), line('M40 6V52', 'now')],
  'yonetici-raporu': [bar(22, 4, 48, 50), bar(28, 11, 26, 4, 'accent'), bar(28, 20, 36, 3, 'strong'), bar(28, 27, 36, 3, 'strong'), bar(28, 34, 22, 3, 'strong')],
  kisi: [...Array.from({ length: 24 }, (_, cell) => bar(20 + (cell % 6) * 11.4, 6 + Math.floor(cell / 6) * 12, 9, 9, [3, 9, 10].includes(cell) ? 'accent' : cell % 5 === 0 ? 'strong' : undefined)), ...[6, 18, 30, 42].map((y) => <circle key={y} cx="10" cy={y + 4.5} r="4" />)],
  wbs: [8, 20, 32, 44].flatMap((y, row) => [bar(6, y, 26, 5, 'strong'), bar(40, y, 46, 5), <rect key={`fill-${y}`} x="40" y={y} width={[34, 20, 40, 12][row]} height="5" rx="1.5" className={row === 1 ? 'is-accent' : 'is-strong'} />]),
  bilgin: [bar(6, 6, 44, 9), bar(30, 20, 56, 14, 'strong'), bar(6, 43, 80, 9, 'accent')],
  ayarlar: [12, 27, 42].flatMap((y, row) => [bar(6, y, 46, 4), bar(68, y - 2, 18, 8, row === 1 ? 'accent' : 'strong')])
};

/** Turun geçtiği sayfalar; birden çoksa sırası ve adlarıyla. `names` sayfa adlarıdır. */
export function PageSketches({ views, names }) {
  return (
    <div className="page-sketches" data-single={views.length === 1 || undefined}>
      {views.map((view, index) => (
        <figure key={view}>
          <svg viewBox="0 0 92 58" aria-hidden="true">{SKETCHES[view]}</svg>
          {views.length > 1 && <figcaption>{index + 1}. {names[index]}</figcaption>}
        </figure>
      ))}
    </div>
  );
}
