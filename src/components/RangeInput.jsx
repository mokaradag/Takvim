'use client';

/**
 * Kaydırıcı: tarayıcının kendi denetimi, tek ortak çizimle.
 *
 * Dolu bölüm ve düğme `--range-ratio` değerini izler; `toned` verildiğinde rengi de
 * bu değer belirler. Renk tek başına bilgi taşımaz: yüzde her kullanımda yazılıdır.
 */
export function RangeInput({ value, min = 0, max = 100, toned = false, className = '', ...input }) {
  return (
    <input
      {...input} type="range" min={min} max={max} value={value}
      className={['range-input', toned && 'is-toned', className].filter(Boolean).join(' ')}
      style={{ ...input.style, '--range-ratio': rangeRatio(value, min, max) }}
    />
  );
}

/** Aralık dışındaki ve sayı olmayan değer çizimi taşırmaz. */
export function rangeRatio(value, min, max) {
  const ratio = (Number(value) - Number(min)) / (Number(max) - Number(min));
  return Number.isFinite(ratio) ? Math.min(1, Math.max(0, ratio)) : 0;
}
