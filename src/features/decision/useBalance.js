'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { queuesOf } from '../../scheduling/flow/allocation.js';
import { flowHistory } from '../../scheduling/flow/history.js';
import { createTaskAssigneeOrganizationIndex } from '../../domain/organization/taskOrganizationFilter.js';
import { useAppState } from '../../state/AppStateProvider';
import { useQuickAssign } from '../team/useQuickAssign.js';
import { personLabels, withAssigneeIds } from './decisionScope.js';
import { balanceProblem, solveInSlices, suggestedOption, verifiedOptions } from './balanceProblem.js';

const EMPTY = Object.freeze([]);
/** Bu büyüklüğe kadar (iş × kişi) çözüm birkaç milisaniyedir ve sayfa açılırken hazırdır. */
const INSTANT_SIZE = 8000;

/**
 * Sorunun seçenekleri. Küçük sorun çizimle birlikte çözülür. Büyüğü kısa dilimlerle çözülür ve bu sırada
 * önceki çözüm kendi sorunuyla birlikte ekranda kalır; `busy` yeni çözümün beklendiğini söyler.
 */
function useSolution(problem, requested) {
  const instant = Boolean(problem) && problem.jobs.length * problem.people.length <= INSTANT_SIZE;
  const ready = useMemo(() => (instant ? { problem, options: verifiedOptions(problem) } : null), [problem, instant]);
  const [solved, setSolved] = useState(null);
  const sliced = Boolean(problem) && !instant && requested;
  useEffect(() => {
    if (sliced) return solveInSlices(problem, (options) => setSolved({ problem, options }));
    setSolved(null);
    return undefined;
  }, [problem, sliced]);
  const shown = ready ?? (sliced ? solved : null) ?? { problem, options: EMPTY };
  return { ...shown, busy: sliced && shown.problem !== problem };
}

/**
 * Dengeleme sorunu ve çözümü. Kimin hangi işi alabileceğini Ekip sayfasındaki
 * atama kuralları belirler; burada yeni bir yetki yolu yoktur.
 */
export function useBalance({ tasks, people, today, insidePeople }) {
  const quick = useQuickAssign();
  const { canAssign, candidatesFor } = quick;
  const { tasks: allTasks, assignmentScopeSicils } = useAppState();
  const [toggled, setToggled] = useState(() => new Map());
  const [chosen, setChosen] = useState(null);
  const [requested, setRequested] = useState(false);
  const members = useMemo(() => {
    const managed = new Set(Array.from(assignmentScopeSicils ?? [], String));
    return people.filter((person) => managed.has(String(person.id)) && (!insidePeople || insidePeople.has(String(person.id))));
  }, [assignmentScopeSicils, people, insidePeople]);
  const stored = useMemo(() => new Map(allTasks.map((task) => [task.id, task])), [allTasks]);
  const items = useMemo(() => {
    if (members.length < 2) return EMPTY;
    const ids = new Set(members.map((person) => String(person.id)));
    // Kimliği eksik eski görev de sorumlusunun yüküdür; atama kuralları kayıttaki hâline sorulduğu için yerinde kalır.
    return flowHistory(withAssigneeIds(allTasks, createTaskAssigneeOrganizationIndex(people)).filter((task) => (task.assigneeIds || []).some((id) => ids.has(String(id)))), today).items;
  }, [allTasks, members, people, today]);
  const pending = !requested && members.length >= 2 && items.length * members.length > INSTANT_SIZE;
  const latest = useMemo(() => (members.length < 2 || pending ? null : balanceProblem({
    items, members, scope: new Set(tasks.map((task) => String(task.id))), toggled, canAssign: (task) => canAssign(stored.get(task.id)), candidatesFor
  })), [items, stored, members, tasks, toggled, canAssign, candidatesFor, pending]);
  const { problem, options, busy } = useSolution(latest, requested);
  const suggested = suggestedOption(options);
  // Sıra numarası yalnız seçildiği sorunun seçeneklerinde anlamlıdır; sorun değişince öneriye dönülür.
  const step = Math.min(chosen?.problem === problem ? chosen.index : suggested, Math.max(0, options.length - 1));
  const plan = useMemo(() => {
    const option = options[step];
    if (!option) return null;
    const [before, after] = [queuesOf(problem), queuesOf(problem, option.moves)];
    const labels = personLabels(problem.people.map(({ person }) => person));
    const rows = problem.people.map((member) => ({ ...member, person: { ...member.person, name: labels.get(member.id) }, before: before.get(member.id), after: after.get(member.id) }))
      .sort((left, right) => right.before.delay - left.before.delay || right.before.weeks - left.before.weeks);
    return { ...option, rows, beyond: { before: rows.filter((row) => row.before.overflow).length, after: rows.filter((row) => row.after.overflow).length } };
  }, [problem, options, step]);
  const toggle = useCallback((id) => {
    setToggled((current) => {
      const next = new Map(current);
      next.set(id, !latest.people.find((member) => member.id === id).receives);
      return next;
    });
  }, [latest]);
  const choose = useCallback((index) => setChosen(index == null ? null : { problem, index }), [problem]);
  /** Büyük ekipte çözüm, Dengeleme gösterilince istenir. */
  const request = useCallback(() => setRequested(true), []);
  return { items, pending, busy, problem, paceless: members.length >= 2 && !pending && !problem, options, suggested, step, plan, quick, choose, toggle, request };
}
