'use client';
import { ComposerField, PlanDetailsToggle } from './taskFields.jsx';
import { planDetailsSummary } from './planDetailsSummary.js';
import { DatesSection, ProgressInput, RecurrenceSection, RelationsSection, WbsSelect, isMilestone } from './taskPlanSections.jsx';

/**
 * Yeni görev penceresinin plan alanları.
 *
 * Görev penceresinin bölümleri burada da aynı bileşenlerle ve aynı yetkiyle
 * çizilir; hangi sütunda duracaklarını düzen belirler (bkz. composerLayout.js).
 * Yetkinin sunmadığı alan `null` döner.
 */
export function composerPlanFields({
  task, tasks, wbs, wbsButtonRef, generateSeries, wbsOptions, wbsAtRoot, canChooseWbs, canManageStructure, canManageRecurrence,
  projects, calendars, calendar, warnings, isSaving, onChange, onUpdateRelatedTask, onPrepareSeries
}) {
  const shared = { task, isSaving, onChange };
  return {
    dates: <DatesSection {...shared} projects={projects} calendars={calendars} calendar={calendar} warnings={warnings} />,
    wbs: (
      <ComposerField mark="gorev.paket" label="İş paketi">
        <WbsSelect task={task} buttonRef={wbsButtonRef} wbsOptions={wbsOptions} canChooseWbs={canChooseWbs} onChange={onChange} />
        {wbsAtRoot && <p className="composer-note">Görevin ait olduğu iş paketini seçin; seçilmezse kök düzeyde açılır.</p>}
      </ComposerField>
    ),
    progress: !isMilestone(task) && (
      <ComposerField mark="gorev.ilerleme" label="İlerleme">
        <ProgressInput task={task} onChange={onChange} />
      </ComposerField>
    ),
    recurrence: canManageRecurrence && (
      <RecurrenceSection {...shared} staged={generateSeries} tasks={tasks} calendar={calendar} onPrepareSeries={onPrepareSeries} />
    ),
    relations: canManageStructure && (
      <RelationsSection {...shared} tasks={tasks} wbs={wbs} onUpdateRelatedTask={onUpdateRelatedTask} />
    )
  };
}

/** Sade görünümde taslağın taşıdığı plan tek satırda okunur; basınca Ayrıntılı görünüm açılır. */
export function ComposerPlanSummary({ task, wbs, successorCount, generateSeries, onOpen }) {
  return (
    <div className="composer-plan-summary">
      <PlanDetailsToggle open={false} summary={planDetailsSummary(task, wbs, { status: true, successorCount, generateSeries })} onToggle={onOpen} />
    </div>
  );
}
