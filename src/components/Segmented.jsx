import { Icons } from './icons.jsx';

/** Adıyla tanımlanan seçenek simgesi; seçenek listeleri simge bileşenini değil adını taşır. */
export function OptionIcon({ name, size = 14 }) {
  const Icon = Icons[name];
  return Icon ? <Icon size={size} aria-hidden="true" /> : null;
}

/**
 * Tek seçimli düğme grubu. Seçenek: `[değer, etiket, simge]`; simge isteğe
 * bağlıdır ve yalnızca seçeneği tanıtır, adı her zaman metindir.
 */
export function Segmented({ value, options, onChange, label, labelledBy, disabled = false }) {
  return (
    <div className="seg" role="group" aria-label={label} aria-labelledby={labelledBy}>
      {options.map(([option, text, Icon]) => (
        <button
          key={String(option)}
          type="button"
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
