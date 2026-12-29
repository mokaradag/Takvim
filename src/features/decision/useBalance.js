'use client';
import { useCallback, useMemo, useState } from 'react';
import { queuesOf } from '../../scheduling/flow/allocation.js';
import { flowHistory } from '../../scheduling/flow/history.js';
import { useAppState } from '../../state/AppStateProvider';
import { useQuickAssign } from '../team/useQuickAssign.js';
import { balanceProblem, suggestedOption, verifiedOptions } from './balanceProblem.js';

const EMPTY = Object.freeze([]);
/** Bu büyüklüğe kadar (iş × kişi) çözüm birkaç milisaniyedir ve sayfa açılırken hazırdır. */
const INSTANT_SIZE = 8000;

/**
 * Dengeleme sorunu ve çözümü. Kimin hangi işi alabileceğini Ekip sayfasındaki
 * atama kuralları belirler; burada yeni bir yetki yolu yoktur.
 */
export function useBalance({ tasks, people, today, insidePeople }) {
  const quick = useQuickAssign();
  const { canAssign, candidatesFor } = quick;
  const { tasks: allTasks, assignmentScopeSicils } = useAppState();
  const [toggled, setToggled] = useState(() => new Set());
  const [chosen, setChosen] = useState(null);
  const [requested, setRequested] = useState(false);
  const members = useMemo(() => {
    const managed = new Set(Array.from(assignmentScopeSicils ?? [], String));
    return people.filter((person) => managed.has(String(person.id)) && (!insidePeople || insidePeople.has(String(person.id))));
  }, [assignmentScopeSicils, people, insidePeople]);
  const items = useMemo(() => {
    if (members.length < 2) return EMPTY;
    const ids = new Set(members.map((person) => String(person.id)));
    return flowHistory(allTasks.filter((task) => (task.assigneeIds || []).some((id) => ids.has(String(id)))), today).items;
  }, [allTasks, members, today]);
  const problem = useMemo(() => (members.length < 2 ? null : balanceProblem({
    items, members, scope: new Set(tasks.map((task) => String(task.id))), toggled, canAssign, candidatesFor
  })), [items, members, tasks, toggled, canAssign, candidatesFor]);
  const wanted = requested || (problem && problem.jobs.length * problem.people.length <= INSTANT_SIZE);
  const options = useMemo(() => (problem && wanted ? verifiedOptions(problem) : EMPTY), [problem, wanted]);
  const suggested = suggestedOption(options);
  const step = Math.min(chosen ?? suggested, Math.max(0, options.length - 1));
  const plan = useMemo(() => {
    const option = options[step];
    if (!option) return null;
    const [before, after] = [queuesOf(problem), queuesOf(problem, option.moves)];
    const rows = problem.people.map((member) => ({ ...member, before: before.get(member.id), after: after.get(member.id) }))
      .sort((left, right) => right.before.delay - left.before.delay || right.before.weeks - left.before.weeks);
    return { ...option, rows, beyond: { before: rows.filter((row) => row.before.overflow).length, after: rows.filter((row) => row.after.overflow).length } };
  }, [problem, options, step]);
  const toggle = useCallback((id) => {
    setChosen(null);
    setToggled((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }, []);
  /** Büyük ekipte çözüm, Dengeleme gösterilince istenir. */
  const request = useCallback(() => setRequested(true), []);
  return { items, problem, options, suggested, step, plan, quick, choose: setChosen, toggle, request };
}
