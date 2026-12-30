'use client';
import { useMemo } from 'react';
import { managementLevel } from '../../domain/organization/managementLevel.js';
import { hasOrgSelection, matchesOrgFilter } from '../../domain/organization/organizationHierarchy.js';
import { createTaskAssigneeOrganizationIndex, filterTasksByOrganization } from '../../domain/organization/taskOrganizationFilter.js';
import { flowBase } from '../../scheduling/flow/outlook.js';
import { flowPressure } from '../../scheduling/flow/pressure.js';
import { useAppState } from '../../state/AppStateProvider';
import { useAssignmentScopeSicils } from '../../state/hooks';
import { focusTasks, homeTeamIds } from '../dashboard/homeFocus.js';
import { useBoardData } from '../dashboard/useBoardData.js';
import { useTaskOrganizationSelection } from '../tasks/TaskOrganizationFilterContext.jsx';
import { breakdownsOf, focusOfLevel, resolveBreakdown, withAssigneeIds } from './decisionScope.js';
import { sharedOutlook } from './sharedOutlook.js';

/** Kolun kaç haftalık işi var; açık işi olup hiç iş bitirmeyen kol en tıkalı olandır. Geçmişi yetmeyen kol ölçülmediği için sonda kalır. */
const loadOf = ({ weeksOfWork, open }) => (weeksOfWork === undefined ? -1 : weeksOfWork ?? (open ? Number.MAX_VALUE : 0));

/** Karar Destek'in ortak verisi; bütün bölümler ve düzenler bunu okur. */
export function useDecisionData({ focusPreference = null, breakdownPreference = null, horizon = 8, organization = null } = {}) {
  const source = useBoardData();
  const { workspaceTasks, people, projects, today, calendar, currentUserId } = source;
  const { currentUser, managementLevels } = useAppState();
  const assignmentScopeSicils = useAssignmentScopeSicils();
  const shared = useTaskOrganizationSelection();
  const selection = organization ?? shared;
  const level = managementLevel({ currentUser, managementLevels });
  const focus = focusPreference ?? focusOfLevel(level);
  const teamIds = useMemo(() => homeTeamIds({ currentUser, people, assignmentScopeSicils }), [currentUser, people, assignmentScopeSicils]);
  const insidePeople = useMemo(
    () => (selection && hasOrgSelection(selection) ? new Set(people.filter((person) => matchesOrgFilter(person, selection)).map((person) => String(person.id))) : null),
    [selection, people]
  );
  const teamUnavailable = focus === 'team' && !teamIds;
  const tasks = useMemo(() => {
    if (teamUnavailable) return [];
    const index = createTaskAssigneeOrganizationIndex(people);
    return focusTasks(withAssigneeIds(filterTasksByOrganization(workspaceTasks, selection, index), index), focus, { currentUserId, teamIds });
  }, [workspaceTasks, focus, currentUserId, teamIds, teamUnavailable, selection, people]);
  const outlook = useMemo(() => sharedOutlook({ tasks, projects, today, calendar, horizon }), [tasks, projects, today, calendar, horizon]);
  const available = useMemo(() => breakdownsOf(outlook.items, people, projects), [outlook, people, projects]);
  const breakdown = resolveBreakdown(breakdownPreference, available, level);
  const groups = useMemo(() => (available[breakdown] ?? []).map(({ id, name, items }) => {
    const base = flowBase(items, horizon);
    return { id, name, base, ...flowPressure(base.flow) };
  }).sort((left, right) => loadOf(right) - loadOf(left)), [available, breakdown, horizon]);
  /** Hiçbir kola girmeyen açık işler: sorumlusu yok, görünmüyor ya da bu düzeyde bir kola bağlı değil. */
  const ungrouped = useMemo(() => {
    const grouped = new Set(groups.flatMap(({ base }) => base.open));
    return outlook.open.filter((item) => !grouped.has(item)).length;
  }, [groups, outlook]);
  return useMemo(() => ({
    ...source, tasks, teamUnavailable, insidePeople, outlook, groups, ungrouped, breakdown, breakdowns: Object.keys(available), level, focus, horizon
  }), [source, tasks, teamUnavailable, insidePeople, outlook, groups, ungrouped, breakdown, available, level, focus, horizon]);
}
