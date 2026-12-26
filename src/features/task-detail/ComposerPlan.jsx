'use client';
import { PlanDetailsToggle } from './taskFields.jsx';
import { planDetailsSummary } from './planDetailsSummary.js';
import { DatesSection, RecurrenceSection, RelationsSection, WorkSection } from './taskPlanSections.jsx';

const PANEL_ID = 'yeni-gorev-plan';

/**
 * Yeni görev penceresinin plan bölümü.
 *
 * Kapalıyken taslağın taşıdığı plan tek satırda okunur; açıp kapamak hiçbir
 * değeri değiştirmez. Açıkken görev penceresinin bütün plan bölümleri, aynı
 * bileşenlerle ve aynı yetkiyle görünür.
 */
export function ComposerPlan({
  task, tasks, wbs, wbsButtonRef, successorCount, generateSeries, wbsOptions, wbsAtRoot, canChooseWbs, canManageStructure, canManageRecurrence, projects, calendars, calendar,
  warnings, open, isSaving, onToggle, onChange, onUpdateRelatedTask, onPrepareSeries
}) {
  const shared = { task, isSaving, onChange };
  return (
    <div className="composer-plan">
      <PlanDetailsToggle open={open} controls={PANEL_ID} summary={planDetailsSummary(task, wbs, { status: true, successorCount, generateSeries })}
        onToggle={(event) => {
          const button = event.currentTarget;
          onToggle();
          requestAnimationFrame(() => {
            if (button === document.activeElement) button.scrollIntoView({ block: 'nearest' });
          });
        }} />
      {open && (
        <div className="composer-plan-fields" id={PANEL_ID}>
          <DatesSection {...shared} projects={projects} calendars={calendars} calendar={calendar} warnings={warnings} />
          <WorkSection
            {...shared}
            wbsButtonRef={wbsButtonRef}
            wbsOptions={wbsOptions}
            canChooseWbs={canChooseWbs}
            note={wbsAtRoot ? 'Seçilmezse görev projenin kök düzeyinde açılır.' : null}
          />
          {canManageRecurrence && <RecurrenceSection {...shared} staged={generateSeries} tasks={tasks} calendar={calendar} onPrepareSeries={onPrepareSeries} />}
          {canManageStructure && <RelationsSection {...shared} tasks={tasks} wbs={wbs} onUpdateRelatedTask={onUpdateRelatedTask} />}
        </div>
      )}
    </div>
  );
}
