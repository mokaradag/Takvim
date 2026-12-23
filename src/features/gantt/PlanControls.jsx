'use client';
import { Icons } from '../../components/icons';
import { PLAN_VIEWS } from './planViews.js';

export const PlanViewSwitch = ({ view, onViewChange, label }) => (
  <div className="seg plan-view-switch" role="group" aria-label={label}>
    {PLAN_VIEWS.map((item) => (
      <button key={item.id} type="button" className={view === item.id ? 'active' : ''} aria-pressed={view === item.id} onClick={() => onViewChange?.(item.id)}>{item.label}</button>
    ))}
  </div>
);

/**
 * Bir kademe azaltıp artıran denetim: Gantt'ta ölçek, Yapı'da düzey.
 * `less` ve `more` seçilecek değerdir; yoksa düğme kapanır.
 */
export const PlanStepper = ({ name, value, less, more, lessLabel, moreLabel, onChange }) => (
  <div className="plan-stepper" role="group" aria-label={name}>
    <button type="button" aria-label={lessLabel} disabled={less == null} onClick={() => onChange(less)}><Icons.Minus size={14} aria-hidden="true" /></button>
    <span aria-live="polite">{value}</span>
    <button type="button" aria-label={moreLabel} disabled={more == null} onClick={() => onChange(more)}><Icons.Plus size={14} aria-hidden="true" /></button>
  </div>
);
