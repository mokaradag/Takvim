'use client';
import { Icons } from '../../components/icons';
import { OptionIcon } from '../../components/Segmented.jsx';
import { PLAN_VIEWS } from './planViews.js';

/** Sayfanın düzen seçimi; `views` verilmezse Gantt ve Yapı'nın düzenleri. */
export const PlanViewSwitch = ({ view, onViewChange, label, views = PLAN_VIEWS }) => (
  <div className="seg plan-view-switch" data-tour="duzen" role="group" aria-label={label}>
    {views.map((item) => (
      <button key={item.id} type="button" data-tour="secenek" data-tour-key={item.id} className={view === item.id ? 'active' : ''} aria-pressed={view === item.id} onClick={() => onViewChange?.(item.id)}><OptionIcon name={item.icon} />{item.label}</button>
    ))}
  </div>
);

/**
 * Bir kademe azaltıp artıran denetim: Gantt'ta ölçek, Yapı'da düzey.
 * `less` ve `more` seçilecek değerdir; yoksa düğme kapanır.
 */
export const PlanStepper = ({ name, value, less, more, lessLabel, moreLabel, onChange }) => (
  <div className="plan-stepper" data-tour="kademe" role="group" aria-label={name}>
    <button type="button" aria-label={lessLabel} disabled={less == null} onClick={() => onChange(less)}><Icons.Minus size={14} aria-hidden="true" /></button>
    <span aria-live="polite">{value}</span>
    <button type="button" aria-label={moreLabel} disabled={more == null} onClick={() => onChange(more)}><Icons.Plus size={14} aria-hidden="true" /></button>
  </div>
);
