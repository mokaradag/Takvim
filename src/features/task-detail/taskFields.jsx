'use client';
import { DateInput } from '../../components/DateInput';
import { Icons } from '../../components/icons';
import { SwitchTrack } from '../../components/Switch.jsx';
import { fmt } from '../../scheduling/dates';

/** Görev penceresinin ana sütunundaki bölüm. */
export function Section({ mark, title, note, info, children }) {
  return (
    <section data-tour={mark} className="task-section">
      <header className="task-section-head">
        <h3>{title}</h3>
        {info}
        {note && <span className="task-section-note">{note}</span>}
      </header>
      {children}
    </section>
  );
}

/** Özellik sütunundaki tek alan: adı ve denetimi. */
export function Field({ mark, label, children }) {
  return (
    <div data-tour={mark} className="task-field">
      <span className="task-field-label">{label}</span>
      {children}
    </div>
  );
}

/** Yeni görev penceresinin alanı: etiket solda, denetim sağda. */
export function ComposerField({ mark, label, children }) {
  return (
    <div data-tour={mark} className="composer-field">
      <span className="composer-label">{label}</span>
      <div className="composer-control">{children}</div>
    </div>
  );
}

/**
 * Plan alanlarını açıp kapayan satır. Kapalıyken bölümün özeti okunur; hiçbir
 * değer sıfırlanmaz ya da gizlice değişmez.
 */
export function PlanDetailsToggle({ open, controls, summary, onToggle }) {
  return (
    <button type="button" data-tour="gorev.plan" className={`plan-details-toggle${open ? ' is-open' : ''}`} aria-expanded={open} aria-controls={controls} onClick={onToggle}>
      <Icons.ChevronRight size={14} aria-hidden="true" />
      <span className="plan-details-title">Plan ayrıntıları</span>
      {!open && <span className="plan-details-summary">{summary}</span>}
    </button>
  );
}

export function DateField({
  label,
  value,
  onChange,
  accent,
  nullable = false,
  allowEmpty = nullable,
  disabled = false,
  minDate = '',
  maxDate = ''
}) {
  return (
    <div className="task-field">
      <span className="task-field-label" aria-hidden="true">{label}</span>
      <DateInput
        value={value || ''}
        onChange={(next) => onChange(nullable && !next ? null : next)}
        ariaLabel={label}
        allowEmpty={allowEmpty}
        disabled={disabled}
        minDate={minDate || ''}
        maxDate={maxDate || ''}
        style={accent ? { '--date-field-accent': accent } : undefined}
      />
    </div>
  );
}

/**
 * Aç/kapa anahtarı: etiket, açıklama ve erişilebilir `switch` rolü.
 *
 * Denetimin TAMAMI tek bir düğmedir. Anahtar bir `<label>` içine alındığında
 * etiket, tıklamayı içerdiği düğmeye İKİNCİ kez iletiyor; iki olay arasında
 * React yeniden çizdiği için ikinci çağrı değeri geri alıyor ve anahtar hiç
 * kaydedilmiyordu.
 */
export function ToggleField({ label, description, checked, onChange, disabled = false }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      className={`toggle-field${disabled ? ' is-disabled' : ''}`}
      disabled={disabled}
      title={description}
      onClick={() => onChange(!checked)}
    >
      <span>{label}</span>
      <SwitchTrack />
    </button>
  );
}

/** Hafta sonuna ya da tatile denk gelen tarihler, ait oldukları bölümde gösterilir. */
export function CalendarWarnings({ warnings }) {
  if (!warnings.length) return null;
  return (
    <div className="calendar-warning">
      <strong>Çalışma takvimi uyarısı</strong>
      {warnings.map((warning) => (
        <div key={warning.field}>{warning.label}: {fmt(warning.date, 'dd MMM yyyy')} · {warning.reason}</div>
      ))}
    </div>
  );
}
