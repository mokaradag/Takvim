import { Icons } from './icons.jsx';

/** Adıyla tanımlanan seçenek simgesi; seçenek listeleri simge bileşenini değil adını taşır. */
export function OptionIcon({ name, size = 14 }) {
  const Icon = Icons[name];
  return Icon ? <Icon size={size} aria-hidden="true" /> : null;
}

/**
 * Tek seçimli düğme grubu. Seçenek: `[değer, etiket, simge]`; simge isteğe
 * bağlıdır ve yalnızca seçeneği tanıtır, adı her zaman metindir. `mark`, seçeneği
 * hiçbir şey kaydetmeyen grupların tur işaretidir; rehberli tur böyle bir seçeneğe basabilir.
 */
export function Segmented({ value, options, onChange, label, labelledBy, mark, disabled = false }) {
  return (
    <div className="seg" role="group" aria-label={label} aria-labelledby={labelledBy}>
      {options.map(([option, text, Icon]) => (
        <button
          key={String(option)}
          type="button"
          data-tour={mark}
          data-tour-key={mark && String(option)}
          data-tour-open={mark && 'secenek'}
          className={value === option ? 'active' : undefined}
          aria-pressed={value === option}
          disabled={disabled}
          onClick={() => onChange(option)}
        >
          {Icon && <Icon size={14} aria-hidden="true" />}{text}
        </button>
      ))}
    </div>
  );
}
