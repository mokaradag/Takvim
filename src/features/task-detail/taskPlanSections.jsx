'use client';
import { useMemo } from 'react';
import { Icons } from '../../components/icons';
import { RangeInput } from '../../components/RangeInput.jsx';
import { SearchableSelect } from '../../components/SearchableSelect';
import { StatusIcon } from '../../components/ui';
import { InfoButton } from '../../components/ui-extras';
import { diffDays, fmt } from '../../scheduling/dates';
import { REL_TYPES } from '../../scheduling/dependencies';
import { calculatePlannedDurationDays } from '../../scheduling/plans/index.js';
import { useTaskPrimaryBaseline } from '../../state/hooks';
import { RecurrenceEditor } from './RecurrenceEditor.jsx';
import { RelEditor } from './RelEditor.jsx';
import { TaskDateStrip } from './TaskDateStrip.jsx';
import { milestonePatch } from './taskDateStrip.js';
import { CalendarWarnings, DateField, Field, Section } from './taskFields.jsx';

/*
 * Görevin durum ve plan bölümleri.
 *
 * Yeni görev penceresinin Ayrıntılı görünümü ile görev penceresi aynı bölümleri
 * çizer: alan, kural ve yama biçimi tek yerdedir. Yetki çağırandan gelir.
 */

const STATUS_CHOICES = [
  ['todo', 'Yapılacak', 'todo'],
  ['in_progress', 'Devam ediyor', 'progress'],
  ['done', 'Tamamlandı', 'done']
];

export const isMilestone = (task) => Boolean(task.milestone || task.isMilestone);

export function StatusControl({ task, onChange }) {
  return (
    <div className="seg is-wide" role="group" aria-label="Görev durumu">
      {STATUS_CHOICES.filter(([id]) => !isMilestone(task) || id !== 'in_progress').map(([id, label, tone]) => {
        const isActive = (task.status || 'todo') === id;
        return (
          <button
            key={id}
            type="button"
            aria-pressed={isActive}
            className={isActive ? 'active' : ''}
            onClick={() => onChange({ status: id })}
            style={{ '--segment-ink': `var(--status-${tone}-ink)` }}
          >
            <StatusIcon id={id} size={13} /> {label}
          </button>
        );
      })}
    </div>
  );
}

/** Kilometre taşı anahtarının yaması; yedek günün tek sahibi `milestonePatch`tir. */
export function milestoneTogglePatch(task, next) {
  return next ? milestonePatch(task.plannedStart || task.targetFinish) : { milestone: false, isMilestone: false };
}

/**
 * Plan ve gerçekleşen tarihler. `savedTask` yoksa görev henüz kaydedilmemiştir;
 * süre her zaman kayıttaki kuralla hesaplanır.
 */
export function DatesSection({ task, savedTask = null, projects, calendars, calendar, warnings, canControlSchedule = true, isSaving = false, onChange }) {
  const { baseline, snapshot } = useTaskPrimaryBaseline(task.id);
  const milestone = isMilestone(task);
  // Kayıtlı süre, tarihler değişene kadar geçerlidir; sonra kayıtla aynı kuralla hesaplanır.
  const planMoved = !savedTask || task.projectId !== savedTask.projectId || task.plannedStart !== savedTask.plannedStart
    || task.plannedFinish !== savedTask.plannedFinish || milestone !== isMilestone(savedTask);
  const duration = planMoved ? calculatePlannedDurationDays({ ...task, milestone }, { projects, calendars }) : task.plannedDurationDays;
  const overrun = task.status !== 'done' && task.plannedFinish && task.targetFinish ? diffDays(task.plannedFinish, task.targetFinish) : 0;
  const drift = snapshot?.plannedFinish && task.plannedFinish ? diffDays(task.plannedFinish, snapshot.plannedFinish) : null;

  return (
    <Section
      mark="gorev.tarihler"
      title="Tarihler"
      note={<>
        {milestone ? 'Kilometre taşı' : `Planlanan süre ${duration ?? '—'} çalışma günü`}
        {overrun > 0 && <b> · plan termini {overrun} gün aşıyor</b>}
      </>}
    >
      <TaskDateStrip task={task} calendar={calendar} baseline={snapshot} onChange={canControlSchedule && !isSaving ? onChange : null} />
      <div className="task-date-grid">
        <DateField
          label={milestone ? 'Kilometre taşı tarihi' : 'Planlanan başlangıç'}
          value={task.plannedStart}
          onChange={(date) => onChange(milestone ? milestonePatch(date) : { plannedStart: date })}
          maxDate={milestone ? '' : task.plannedFinish}
          disabled={!canControlSchedule}
        />
        {/* Kilometre taşı SIFIR süreli tek bir gündür: bitiş alanı
            başlangıcı izler ve ayrıca düzenlenmez. */}
        {!milestone && <DateField label="Planlanan bitiş" value={task.plannedFinish} onChange={(date) => onChange({ plannedFinish: date })} minDate={task.plannedStart} disabled={!canControlSchedule} />}
        {milestone ? (
          <DateField
            label="Gerçekleşen tarih"
            value={task.actualFinish}
            onChange={(date) => onChange({ actualFinish: date || null })}
            allowEmpty={task.status !== 'done'}
            nullable
          />
        ) : (
          <>
            <DateField
              label="Gerçekleşen başlangıç"
              value={task.actualStart}
              onChange={(date) => onChange({ actualStart: date })}
              maxDate={task.actualFinish}
              nullable
              allowEmpty={!task.actualFinish}
            />
            <DateField
              label="Gerçekleşen bitiş"
              value={task.actualFinish}
              onChange={(date) => onChange({ actualFinish: date })}
              minDate={task.actualStart}
              allowEmpty={task.status !== 'done'}
              nullable
            />
          </>
        )}
      </div>
      {snapshot && (
        <p className="task-note">
          Baz plan · {baseline?.name || 'Birincil baz plan'}: <b>{fmt(snapshot.plannedStart, 'dd MMM yyyy')} – {fmt(snapshot.plannedFinish, 'dd MMM yyyy')}</b>
          {snapshot.plannedDurationDays != null && `, ${snapshot.plannedDurationDays} gün`}
          {drift != null && (drift ? `. Plan ${Math.abs(drift)} gün ${drift > 0 ? 'geriye kaydı' : 'öne alındı'}.` : '. Sapma yok.')}
        </p>
      )}
      <CalendarWarnings warnings={warnings.filter((warning) => warning.field !== 'targetFinish')} />
    </Section>
  );
}

/** İş paketi seçimi. Paket adları uzundur: seçili ad ve seçenekler satıra bölünür. */
export function WbsSelect({ task, wbsOptions, canChooseWbs, buttonRef = null, onChange }) {
  return (
    <SearchableSelect
      value={task.wbsId || ''}
      ariaLabel="İş dağılım ağacı (WBS)"
      buttonRef={buttonRef}
      options={wbsOptions}
      onChange={(wbsId) => onChange({ wbsId: wbsId || null })}
      placeholder="WBS seçilmedi"
      searchPlaceholder="WBS kodu veya adıyla ara"
      emptyText="Bu projede dağılım düğümü bulunamadı."
      disabled={!canChooseWbs || !task.projectId || wbsOptions.length === 0}
      maxVisible={60}
      wrap
      compact
    />
  );
}

/** İlerleme çubuğu; tamamlanan ve Yapılacak'a dönen görevde kilitlidir. */
export function ProgressInput({ task, savedTask = null, onChange }) {
  // Yapılacak'a dönüş kayıtta ilerlemeyi sıfırlar; ara değer yazdırmak ekranı kayıttan ayırırdı.
  const resetsProgress = Boolean(savedTask) && task.status === 'todo' && (savedTask.status || 'todo') !== 'todo';
  const progress = task.progress || 0;
  return (
    <span className="progress-input" style={{ '--range-ratio': progress / 100 }}>
      <RangeInput
        toned step={5}
        aria-label="İlerleme" aria-valuetext={`Yüzde ${progress}`}
        disabled={task.status === 'done' || resetsProgress}
        title={resetsProgress ? 'Yapılacak durumuna dönen görevin ilerlemesi %0 olur' : undefined}
        value={progress}
        onChange={(event) => onChange({ progress: parseInt(event.target.value) })}
      />
      <b className="tabular">%{progress}</b>
    </span>
  );
}

/** Görev penceresinde iş paketi ve ilerleme. */
export function WorkSection({ task, savedTask, wbsOptions, canChooseWbs, wbsButtonRef, onChange }) {
  return (
    <div className="task-section task-pair">
      <Field mark="gorev.paket" label="İş paketi (WBS)">
        <WbsSelect task={task} wbsOptions={wbsOptions} canChooseWbs={canChooseWbs} buttonRef={wbsButtonRef} onChange={onChange} />
      </Field>
      {!isMilestone(task) && (
        <Field mark="gorev.ilerleme" label="İlerleme">
          <ProgressInput task={task} savedTask={savedTask} onChange={onChange} />
        </Field>
      )}
    </div>
  );
}

export function RecurrenceSection({ staged = false, task, tasks, calendar, isSaving = false, onChange, onPrepareSeries }) {
  // Üretilmiş yinelemelerin DEĞİŞMEZ seri kimlikleri. Sayı tek başına yetmez:
  // panel kaç yinelemenin daha oluşacağını söyleyebilmek için hangi günlerin
  // zaten kalıcılaştığını bilmek zorundadır.
  const occurrences = useMemo(() => tasks.filter((item) => item.recurrenceParentId === task.id), [tasks, task.id]);
  const occurrenceDates = useMemo(
    () => new Set(occurrences.map((item) => item.recurrenceOccurrenceDate || item.plannedStart).filter(Boolean)),
    [occurrences]
  );
  return (
    <Section
      mark="gorev.tekrar"
      title="Tekrar"
      info={
        <InfoButton title="Tekrarlayan görev" icon={<Icons.Clock size={12} />}>
          <p>Uzun süre boyunca aynı işin düzenli olarak yinelendiği durumlar için tekrar kuralı tanımlayın.</p>
          <div className="rt-sep" />
          <p>Kural, takvim uygulamalarının ortak standardı olan <strong>RFC 5545 RRULE</strong> biçiminde saklanır;
            dışa aktarıldığında başka bir sisteme olduğu gibi taşınabilir.</p>
          <div className="rt-sep" />
          <div className="rt-row"><span className="rt-label">Şablon</span><span className="rt-val">Kuralı taşıyan görev</span></div>
          <div className="rt-row"><span className="rt-label">Yineleme</span><span className="rt-val">Üretilen sıradan görev</span></div>
          <div className="rt-foot"><Icons.Sparkle size={11} /> Yinelemeler tek tek ilerletilebilir ve düzenlenebilir.</div>
        </InfoButton>
      }
    >
      <RecurrenceEditor
        task={task}
        calendar={calendar}
        occurrenceCount={occurrences.length}
        occurrenceDates={occurrenceDates}
        onChange={(recurrence, alignment) => onChange(alignment
          ? { recurrence, ...alignment }
          : { recurrence })}
        staged={staged} onGenerate={onPrepareSeries}
        isSaving={isSaving}
      />
    </Section>
  );
}

export function RelationsSection({ task, tasks, wbs, onChange, onUpdateRelatedTask, onOpenTask = null }) {
  return (
    <Section
      mark="gorev.iliskiler"
      title="İlişkiler"
      info={
        <InfoButton title="Görev ilişkileri" icon={<Icons.Link size={12} />}>
          <p><strong>Bağımlılık tipleri ve lead/lag:</strong></p>
          <div className="rt-sep" />
          {Object.values(REL_TYPES).map((rt) => (
            <div key={rt.code} className="rel-type-info">
              <strong>{rt.name} ({rt.code})</strong>
              <span>{rt.description}</span>
            </div>
          ))}
          <div className="rt-sep" />
          <p>Pozitif değer gecikme (lag), negatif değer öne çekme (lead) oluşturur. Gün, hafta veya ay birimi seçilebilir.</p>
        </InfoButton>
      }
    >
      <RelEditor
        key={task.projectId}
        task={task}
        tasks={tasks}
        wbs={wbs}
        onChange={(deps) => onChange({ deps })}
        onUpdateTask={onUpdateRelatedTask}
        onOpenTask={onOpenTask}
      />
    </Section>
  );
}
