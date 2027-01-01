'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { queuesOf } from '../../scheduling/flow/allocation.js';
import { flowHistory } from '../../scheduling/flow/history.js';
import { createTaskAssigneeOrganizationIndex } from '../../domain/organization/taskOrganizationFilter.js';
import { useAppState } from '../../state/AppStateProvider';
import { useDataLifecycle } from '../../state/hooks';
import { useQuickAssign } from '../team/useQuickAssign.js';
import { personLabels, withAssigneeIds } from './decisionScope.js';
import { balanceProblem, remainingMoves, solveInSlices, suggestedOption, verifiedOptions } from './balanceProblem.js';

const EMPTY = Object.freeze([]);
/** Bu büyüklüğe kadar (iş × kişi) çözüm birkaç milisaniyedir ve sayfa açılırken hazırdır. */
const INSTANT_SIZE = 8000;
/** Yanıtı gelmeyen yazma sunucuda en çok bu kadar sürebilir; daha erken okunan veri onu henüz göstermeyebilir. */
const WRITE_SETTLE_MS = 60_000;

const idsOf = ({ people, jobs }) => [people, jobs].map((rows) => new Set(rows.map((row) => row.id)));

/** Önceki sorundaki herkes ve her iş yeni sorunda da duruyor mu? Durmuyorsa eski satırlar artık görülmemesi gereken bir adı taşıyabilir. */
function stillInside(previous, problem) {
  const [people, jobs] = idsOf(problem);
  return previous.people.every(({ id }) => people.has(id)) && previous.jobs.every(({ id }) => jobs.has(id));
}

/**
 * Sorunun seçenekleri. Küçük sorun çizimle birlikte çözülür. Büyüğü kısa dilimlerle çözülür; bu sırada
 * önceki çözüm, bütün satırları hâlâ kapsamdaysa kendi sorunuyla ekranda kalır. `busy` yeni çözümün beklendiğini söyler.
 * `begun` devri kaydedilmekte olan, `plans` en son gösterilen ve daha önce başlanan plandır: devri yapılan plan sürer, yalnız
 * bakılan seçenek onu unutturmaz.
 */
function useSolution(problem, requested, begun, plans, ownerOf) {
  const instant = Boolean(problem) && problem.jobs.length * problem.people.length <= INSTANT_SIZE;
  const started = useMemo(() => (problem && [begun.current, ...plans.current].find((plan) => plan && remainingMoves(plan, problem, ownerOf))) || null, [problem, begun, plans, ownerOf]);
  const remaining = useMemo(() => started && remainingMoves(started, problem, ownerOf), [started, problem, ownerOf]);
  const ready = useMemo(() => (instant ? { problem, options: verifiedOptions(problem, null, remaining) } : null), [problem, instant, remaining]);
  const [solved, setSolved] = useState(null);
  const sliced = Boolean(problem) && !instant && requested;
  useEffect(() => {
    if (sliced) return solveInSlices(problem, (options) => setSolved({ problem, options }), remaining);
    setSolved(null);
    return undefined;
  }, [problem, sliced, remaining]);
  const kept = useMemo(() => (sliced && solved && (solved.problem === problem || stillInside(solved.problem, problem)) ? solved : null), [sliced, solved, problem]);
  return { ...(ready ?? kept ?? { problem, options: EMPTY }), started, remaining, busy: sliced && kept?.problem !== problem };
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
  const plans = useRef(EMPTY);
  const begun = useRef(null);
  const { lastRefreshedAt } = useDataLifecycle();
  const uncertain = useRef(null);
  const refreshed = useRef(lastRefreshedAt);
  const ownerOf = useCallback((id) => {
    const { assigneeIds = EMPTY, assigneeCount } = stored.get(id) ?? {};
    // Kimliği bu oturuma kapalı ortak sorumlu varsa iş tek kişiye geçmiş sayılmaz.
    return assigneeIds.length === 1 && !(assigneeCount > 1) ? String(assigneeIds[0]) : null;
  }, [stored]);
  const { problem, options, started, remaining, busy } = useSolution(latest, requested, begun, plans, ownerOf);
  const suggested = suggestedOption(options);
  // Sıra numarası yalnız seçildiği sorunun seçeneklerinde anlamlıdır; sorun değişince öneriye dönülür.
  const step = Math.min(chosen?.problem === problem ? chosen.index : suggested, Math.max(0, options.length - 1));
  const plan = useMemo(() => {
    const option = options[step];
    if (!option) return null;
    const [before, after] = [queuesOf(problem), queuesOf(problem, option.moves)];
    const labels = personLabels(problem.people.map(({ person }) => person));
    const rows = problem.people.map((member) => ({ ...member, receives: toggled.get(member.id) ?? member.known, person: { ...member.person, name: labels.get(member.id) }, before: before.get(member.id), after: after.get(member.id) }))
      .sort((left, right) => right.before.delay - left.before.delay || right.before.weeks - left.before.weeks);
    return { ...option, rows, beyond: { before: rows.filter((row) => row.before.overflow).length, after: rows.filter((row) => row.after.overflow).length } };
  }, [problem, options, step, toggled]);
  // Kalanı gösteren seçenek kendi başına plan sayılmaz; geri alınan devir ancak baştaki plandan anlaşılır.
  useEffect(() => {
    const left = new Set(remaining?.map(({ job }) => job.id));
    const progress = started && { ...started, applied: new Set(started.moves.map(({ job }) => job.id).filter((id) => !left.has(id))) };
    if (started && started.moves === begun.current?.moves) begun.current = null;
    const own = !plan?.kept && plan;
    // Yeni çözüm beklenirken ekranda kalan planın yapılan devirleri, biri geri alınsa da bilinir; plan baştan başlamış sayılmaz.
    const record = progress || plans.current.find((known) => known?.applied && known.moves === own?.moves);
    plans.current = [own?.moves !== record?.moves && own, record];
  }, [plan, started, remaining]);
  // Sonucu bilinmeyen devir, yazmanın sürebileceği süre dolduktan sonra başlayan yenilemede görülmediyse yapılmamıştır; iş sonra
  // devredilse de planı geri gelmez. Yenileme, bir önceki bittikten sonra başlar; süre bu yüzden bir öncekinin bitişiyle ölçülür.
  useEffect(() => {
    const previous = refreshed.current;
    refreshed.current = lastRefreshedAt;
    if (uncertain.current == null || !(Date.parse(previous) - uncertain.current >= WRITE_SETTLE_MS)) return;
    begun.current = null;
    uncertain.current = null;
  }, [lastRefreshedAt]);
  /** Onaylanan devir kaydedilirken başka bir seçeneğe bakmak, devrin ait olduğu planı unutturmaz. Kaydedilmediği kesin olan
   * devrin planı başlanmış sayılmaz; sonucu bilinmeyen devri ise yenilenen veri doğrular. */
  const assign = async (task, to, from) => {
    const own = plan.kept ? null : plans.current.find((known) => known && known.moves === plan.moves) ?? plan;
    begun.current = own;
    uncertain.current = null;
    const saved = await quick.assign(task, to, from);
    if (saved === false && begun.current === own) begun.current = null;
    uncertain.current = saved === null ? Date.now() : null;
    return saved;
  };
  const toggle = useCallback((id, receives) => setToggled((current) => new Map(current).set(id, receives)), []);
  const choose = useCallback((index) => setChosen(index == null ? null : { problem, index }), [problem]);
  /** Büyük ekipte çözüm, Dengeleme gösterilince istenir. */
  const request = useCallback(() => setRequested(true), []);
  return { items, pending, busy, problem, paceless: members.length >= 2 && !pending && !problem, options, suggested, step, plan, quick, assign, choose, toggle, request };
}
