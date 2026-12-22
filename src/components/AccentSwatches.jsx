'use client';
import { Icons } from './icons';
import { TWEAK_DEFAULTS } from '../lib/tweaks-defaults';
import { ACCENT_FAMILIES, ACCENT_PRESETS, accentFamilyFor, applyAccent, normalizeAccent } from '../lib/tweaksBootstrap.js';

/**
 * Seçilebilir vurgu aileleri ve — saklanan değer bunlardan biri değilse —
 * kullanıcının mevcut (önceki ya da özel) rengi. Örnek renk etkin temadaki
 * gerçek dolgu ve ön plan tonuyla çizilir.
 */
export function accentChoices(value, mode) {
  const tones = (accent) => {
    const values = new Map();
    applyAccent({ setProperty: (name, tone) => values.set(name, tone) }, accent, ACCENT_PRESETS, TWEAK_DEFAULTS.accent);
    return { fill: values.get(`--accent-${mode}-fill`), fg: values.get(`--accent-${mode}-fg`) };
  };
  const choices = ACCENT_FAMILIES.map((family) => ({ value: family.value, name: family.name, ...tones(family.value) }));
  if (!choices.some((choice) => choice.value === value)) {
    const legacy = accentFamilyFor(value);
    choices.push({ value, name: legacy ? `${legacy.name} (önceki seçim)` : 'Özel renk', ...tones(value) });
  }
  return choices;
}

export function AccentSwatches({ accent, theme, onChange }) {
  const current = normalizeAccent(accent) ?? TWEAK_DEFAULTS.accent;
  return (
    <div className="swatch-grid">
      {accentChoices(current, theme === 'light' ? 'light' : 'dark').map(({ value, name, fill, fg }) => {
        const active = current === value;
        return (
          <button key={value} type="button" aria-pressed={active}
            className={`swatch${active ? ' active' : ''}`}
            onClick={() => onChange(value)} title={name}
            style={{ '--swatch-fill': fill, '--swatch-fg': fg }}>
            <span className="swatch-dot" aria-hidden="true">
              {active && <Icons.Check size={13} />}
            </span>
            <span className="swatch-name">{name}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Aynı seçimin tek satırlık biçimi: renk noktaları ve seçili ailenin adı. */
export function AccentDots({ accent, theme, onChange, labelledBy }) {
  const current = normalizeAccent(accent) ?? TWEAK_DEFAULTS.accent;
  const choices = accentChoices(current, theme === 'light' ? 'light' : 'dark');
  return (
    <div className="accent-dots" role="group" aria-labelledby={labelledBy}>
      {choices.map(({ value, name, fill }) => (
        <button key={value} type="button" aria-label={name} title={name} aria-pressed={current === value}
          onClick={() => onChange(value)} style={{ '--swatch-fill': fill }} />
      ))}
      <span aria-hidden="true">{choices.find((choice) => choice.value === current)?.name}</span>
    </div>
  );
}
