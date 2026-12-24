'use client';
import { DateInput } from '../../components/DateInput';
import { SearchableSelect } from '../../components/SearchableSelect';
import { Switch } from '../../components/Switch.jsx';
import { calculatePlannedDurationDays } from '../../scheduling/plans/index.js';
import { CalendarWarnings, ComposerField, PlanDetailsToggle } from './taskFields.jsx';
import { planDetailsSummary } from './planDetailsSummary.js';
import { milestonePatch } from './taskDateStrip.js';

const PANEL_ID = 'yeni-gorev-plan';

function PlanDates({ task, milestone, duration, onChange }) {
  if (milestone) {
    return (
      <ComposerField label="Tarih">
        <DateInput
          value={task.plannedStart || ''}
          onChange={(day) => onChange(milestonePatch(day))}
          ariaLabel="Kilometre taşı tarihi"
          allowEmpty={false}
          style={{ width: 168 }}
        />
      </ComposerField>
    );
  }
  return (
    <ComposerField label="Plan">
      <DateInput
        value={task.plannedStart || ''}
        onChange={(plannedStart) => onChange({ plannedStart })}
        ariaLabel="Planlanan başlangıç"
        maxDate={task.plannedFinish || ''}
        allowEmpty={false}
        style={{ width: 168 }}
      />
      <span aria-hidden="true">–</span>
      <DateInput
        value={task.plannedFinish || ''}
        onChange={(plannedFinish) => onChange({ plannedFinish })}
        ariaLabel="Planlanan bitiş"
        minDate={task.plannedStart || ''}
        allowEmpty={false}
        style={{ width: 168 }}
      />
      {duration != null && <span className="composer-duration">{duration} çalışma günü</span>}
    </ComposerField>
  );
}

/**
 * Yeni görev penceresinin plan bölümü.
 *
 * Kapalıyken taslağın taşıdığı plan tek satırda okunur; açıp kapamak hiçbir
 * değeri değiştirmez. Alanlar ve yetkiler görev çekmecesindekilerle aynıdır.
 */
export function ComposerPlan({ task, wbs, wbsOptions, wbsAtRoot, canChooseWbs, canManageStructure, projects, calendars, warnings, open, onToggle, onChange }) {
  const milestone = Boolean(task.milestone || task.isMilestone);
  return (
    <div className="composer-plan">
      <PlanDetailsToggle open={open} controls={PANEL_ID} summary={planDetailsSummary(task, wbs)} onToggle={onToggle} />
      {open && (
        <div className="composer-plan-fields" id={PANEL_ID}>
          <PlanDates
            task={task}
            milestone={milestone}
            duration={calculatePlannedDurationDays({ ...task, milestone }, { projects, calendars })}
            onChange={onChange}
          />
          <CalendarWarnings warnings={warnings} />
          {canChooseWbs && wbsOptions.length > 1 && (
            <ComposerField label="İş paketi">
              <SearchableSelect
                value={task.wbsId || ''}
                options={wbsOptions}
                onChange={(wbsId) => onChange({ wbsId: wbsId || null })}
                ariaLabel="İş paketi (WBS)"
                placeholder="WBS seçilmedi"
                searchPlaceholder="WBS kodu veya adıyla ara"
                maxVisible={60}
                style={{ flex: 1, minWidth: 0 }}
              />
              {wbsAtRoot && <p className="composer-note">İş paketi seçilmezse görev projenin kök düzeyinde açılır.</p>}
            </ComposerField>
          )}
          {canManageStructure && (
            <ComposerField label="Kilometre taşı">
              <Switch
                label="Kilometre taşı"
                checked={milestone}
                onChange={(next) => onChange(next ? milestonePatch(task.plannedStart || task.targetFinish) : { milestone: false, isMilestone: false })}
              />
              <span className="composer-aside">Sıfır süreli dönüm noktası, tek gün.</span>
            </ComposerField>
          )}
        </div>
      )}
    </div>
  );
}
