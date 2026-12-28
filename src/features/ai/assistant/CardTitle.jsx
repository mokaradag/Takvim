/** Kanıt ve kaynak kartının başlığı: üst satırda küçük işaretiyle tür, altında kartın içeriğiyle aynı hizada başlayan ad. */
export function CardTitle({ mark, tone = '', eyebrow, title }) {
  return (
    <span className="ice-head">
      <span className="ice-eyebrow"><span className={`ice-mark ${tone}`.trim()} aria-hidden="true">{mark}</span>{eyebrow}</span>
      <span className="ice-title" title={title}>{title}</span>
    </span>
  );
}
