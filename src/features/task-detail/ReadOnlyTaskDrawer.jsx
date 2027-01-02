'use client';
import { useRef } from 'react';
import { Icons } from '../../components/icons';
import { fmt } from '../../scheduling/dates';
import { projectColorVar } from '../../lib/colors';
import { AvatarStack, PriorityLabel, StatusPill } from '../../components/ui';
import { TaskKeyword } from '../../components/TaskKeyword';
import { OutlookCalendarAction } from '../outlook/OutlookCalendarAction';
import { taskAssigneeDisplayNames } from './taskAssigneeDisplay.js';
import { useAllPeople, useTaskPrimaryBaseline } from '../../state/hooks';
import { TaskCreatorByline } from './TaskCreatorByline.jsx';
import { TaskDateStrip } from './TaskDateStrip.jsx';
import { TaskStepper, TaskWindow, TaskWindowColumns } from './TaskWindow.jsx';
import { Field, Section } from './taskFields.jsx';

/** Yazma yetkisi olmayan kullanıcının görev penceresi: aynı yerleşim, denetim yerine metin. */
export function ReadOnlyTaskDrawer({ task, calendar, onClose, layout = 'yan', sequence = null, stepFocusRef = null, onStep = null, restoreFocusRef = null }) {
  const people = useAllPeople();
  const { snapshot } = useTaskPrimaryBaseline(task.id);
  const assigneeNames = taskAssigneeDisplayNames(task);
  const milestone = Boolean(task.milestone || task.isMilestone);
  const windowRef = useRef(null);
  const dates = milestone
    ? [['Kilometre taşı tarihi', task.plannedStart], ['Gerçekleşen tarih', task.actualFinish]]
    : [
      ['Planlanan başlangıç', task.plannedStart], ['Planlanan bitiş', task.plannedFinish],
      ['Gerçekleşen başlangıç', task.actualStart], ['Gerçekleşen bitiş', task.actualFinish]
    ];

  return (
    <TaskWindow layout={layout} label="Salt okunur görev ayrıntısı" windowRef={windowRef} restoreFocusRef={restoreFocusRef} stepFocusRef={stepFocusRef} onClose={onClose}>
      <header className="task-window-head">
        <div className="task-window-path">
          <i style={{ background: projectColorVar(task.proje) }} />
          <b>{task.proje}</b>
          <small>{task.projectCode}</small>
          {task.keyword && <TaskKeyword task={task} />}
          <span className="badge">Salt okunur</span>
          <span className="task-window-tools">
            <TaskStepper taskId={task.id} sequence={sequence} onStep={onStep} />
            <button type="button" className="icon-btn" data-tour="pencere.kapat" onClick={onClose} aria-label="Kapat" title="Kapat (Esc)"><Icons.Close size={16} /></button>
          </span>
        </div>
        <h2 className="task-window-title">{task.task}</h2>
      </header>

      <div className="task-window-body">
        <TaskWindowColumns layout={layout}>
          <div className="task-window-main">
            <Section title="Notlar"><p className="task-text">{task.description || 'Not yok.'}</p></Section>
            <Section title="Tarihler">
              <TaskDateStrip task={task} calendar={calendar} baseline={snapshot} />
              <dl className="task-date-grid">
                {dates.map(([label, value]) => <div key={label} className="task-field"><dt className="task-field-label">{label}</dt><dd>{fmt(value)}</dd></div>)}
              </dl>
            </Section>
          </div>
          <aside className="task-window-side" data-tour="gorev.ozellikler" aria-label="Görev özellikleri">
            <Field label="Durum"><StatusPill task={task} /></Field>
            <Field label="Öncelik"><PriorityLabel value={task.priority} /></Field>
            <Field label="Sorumlular">
              {assigneeNames.length
                ? <AvatarStack names={assigneeNames} personIds={task.assigneeIds} people={task.assigneeAvatarIdentities} max={8} size="sm" />
                : <span className="muted">Sorumlu tanımlanmamış.</span>}
            </Field>
            <Field label="Termin (hedef bitiş)"><span>{fmt(task.targetFinish)}</span></Field>
            {!milestone && <Field label="İlerleme"><span>%{Number(task.progress || 0)}</span></Field>}
            <p className="task-note">Bu görevi görüntüleyebilirsiniz. Değiştirmek için projede tam yazma yetkisi gerekir.</p>
            <TaskCreatorByline task={task} people={people} />
          </aside>
        </TaskWindowColumns>
      </div>

      <footer className="task-window-foot">
        {/* Takvime ekleme DÜZENLEME yetkisi gerektirmez: görevi görebilen
            kullanıcı onu kendi Outlook takvimine ekleyebilir. */}
        <OutlookCalendarAction task={task} />
        <span className="task-window-save"><button type="button" className="btn primary" onClick={onClose}>Kapat</button></span>
      </footer>
    </TaskWindow>
  );
}
