'use client';
import { useMemo, useRef } from 'react';
import { GrowingList } from '../../components/GrowingList.jsx';
import { Icons } from '../../components/icons';
import { Avatar } from '../../components/ui';
import { InfoButton } from '../../components/ui-extras';
import { buildWbsTree, selectProjectWbs, selectTasksByProject, selectWbsRollupIndex } from '../../domain/selectors/index.js';
import { useGizliykenBeklet } from '../../hooks/useGizliykenBeklet.js';
import { diffDays, fmt } from '../../scheduling/dates';
import { getStatus } from '../../scheduling/metrics';
import { useAllTasks, useAllWbs, usePortfolioSchedule } from '../../state/hooks';
import { sortByDue } from '../dashboard/horizon.js';
import { TaskLine, TaskMark, useHome } from '../dashboard/widgets/parts.jsx';
import { dateRange, varianceText } from '../gantt/ganttFigures.js';
import { wbsNodeFigures } from '../wbs/wbsNodeFigures.js';
import { Meter } from '../wbs/WbsRow.jsx';
import { criticalGap } from './projectRows.js';

const UPCOMING = 8;
const isOpen = (task) => task.status !== 'done';

/** Kökün altındaki dallar; ağacın tek kökü yoksa kökler. */
const topBranches = (tree) => (tree.length === 1 && tree[0].children.length ? tree[0].children : tree);

function Count({ label, title, items, late = false, find }) {
  return (
    <div className={late && items.length ? 'is-late' : undefined}>
      <dt>{label}</dt>
      <dd>{items.length ? <TaskMark title={title} items={items} find={find} label={`${label}: ${items.length} görev`}>{items.length}</TaskMark> : 0}</dd>
    </div>
  );
}

/**
 * Projenin durumu: sayılar, ana dallar ve yaklaşan teslimler. Hiçbir değer
 * ayrıca saklanmaz; hepsi projenin görevlerinden ve planından okunur.
 */
export function ProjectOverview({ active = true, row: current, onOpenNode }) {
  const root = useRef(null);
  const row = useGizliykenBeklet(current, active);
  const { project } = row;
  const today = useGizliykenBeklet(useHome().today, active);
  const allTasks = useGizliykenBeklet(useAllTasks(), active);
  const allWbs = useGizliykenBeklet(useAllWbs(), active);
  const schedules = useGizliykenBeklet(usePortfolioSchedule()?.tasks, active);
  const tasks = useMemo(() => selectTasksByProject(allTasks, project.id), [allTasks, project.id]);
  const wbs = useMemo(() => selectProjectWbs(allWbs, project.id), [allWbs, project.id]);
  const roots = useMemo(() => topBranches(buildWbsTree(wbs)), [wbs]);
  const branches = useMemo(() => {
    const rollups = selectWbsRollupIndex(wbs, tasks, schedules, { isLate: (task) => getStatus(task, today).id === 'overdue' });
    return roots.map((node) => ({ node, figures: wbsNodeFigures(rollups.get(node.id)) }));
  }, [wbs, tasks, schedules, today, roots]);
  const open = useMemo(() => sortByDue(tasks.filter(isOpen)), [tasks]);
  const critical = open.filter((task) => schedules?.[task.id]?.isCritical);
  const upcoming = open.filter((task) => task.targetFinish && diffDays(task.targetFinish, today) >= 0);
  const outside = row.total - branches.reduce((total, { figures }) => total + figures.total, 0);
  const pick = (test) => (model) => {
    if (!model.row(project.id)) return [];
    return selectTasksByProject(model.tasks, project.id).filter((task) => test(task, model));
  };

  return (
    <div className="project-overview" ref={(element) => { root.current = element?.closest('.project-panel, .project-focus > section') || null; }}>
      <dl data-tour="proje.sayilar">
        <Count label="Açık" title="Açık görevler" items={open} find={pick(isOpen)} />
        <Count label="Geciken" title="Geciken görevler" items={row.lateTasks} find={pick((task, model) => getStatus(task, model.today).id === 'overdue')} late />
        {row.critical == null
          ? row.total > 0 && <div><dt>Kritik yolda <InfoButton title="Kritik yol">{criticalGap(row)}</InfoButton></dt><dd>—</dd></div>
          : <Count label="Kritik yolda" title="Kritik yoldaki açık görevler" items={critical} find={pick((task, model) => isOpen(task) && model.schedules?.[task.id]?.isCritical)} />}
        {row.progress != null && <div><dt>İlerleme</dt><dd className="project-progress"><Meter value={row.progress} /></dd></div>}
        {row.start && <div><dt>Plan</dt><dd>{dateRange(row.start, row.finish)}</dd></div>}
        {row.variance != null && <div><dt>Baz plana göre</dt><dd>{varianceText(row.variance)}</dd></div>}
        {project.dataDate && <div><dt>Veri tarihi</dt><dd>{fmt(project.dataDate, 'dd MMM yyyy')}</dd></div>}
        {row.lead && <div><dt>Sorumlu</dt><dd className="project-lead"><Avatar name={row.lead.name} person={row.lead} size="sm" /><span>{row.lead.name}</span></dd></div>}
      </dl>
      {row.partial && <p className="project-note"><Icons.Lock size={13} aria-hidden="true" /> Bu projede yalnızca size açık görevler sayılır.</p>}
      <div className="project-columns">
        <section data-tour="proje.dallar" aria-labelledby="project-branches">
          <h3 id="project-branches"><Icons.Hierarchy size={15} className="tone-violet" aria-hidden="true" /> Ana dallar</h3>
          {branches.length ? (
            <ul className="project-branches">
              <GrowingList rootRef={root} items={branches}>{({ node, figures }) => (
                <li key={node.id}>
                  <button type="button" title={`${node.name} dalını Yapı'da aç`} onClick={() => onOpenNode(node.id)}>
                    <span className="plan-code">{node.code}</span>
                    <b>{node.name}</b>
                    <small className={figures.late ? 'is-late' : undefined}>{figures.late ? `${figures.late} geciken` : ''}</small>
                    <small>{figures.total ? `${figures.open} açık` : 'görev yok'}</small>
                    <span className="project-progress"><Meter value={figures.progress} /></span>
                  </button>
                </li>
              )}</GrowingList>
              {outside > 0 && <li className="project-outside">Bu dalların dışında {outside} görev var.</li>}
            </ul>
          ) : <p className="project-empty">Bu projede iş dağılım ağacı yok.</p>}
        </section>
        <section data-tour="proje.yaklasan" aria-labelledby="project-upcoming">
          <h3 id="project-upcoming"><Icons.Target size={15} className="tone-teal" aria-hidden="true" /> Yaklaşan teslimler</h3>
          {upcoming.length ? (
            <ul className="project-upcoming">
              {upcoming.slice(0, UPCOMING).map((task) => <li key={task.id}><TaskLine task={task} meta={task.sorumlu?.join(', ') || (task.assigneeCount > 0 || task.assigneeIds?.length ? 'Sorumlu bilgisi görünmüyor' : 'Sorumlusu yok')} /></li>)}
              {upcoming.length > UPCOMING && <li className="project-more"><TaskMark title="Yaklaşan teslimler" items={upcoming} find={pick((task, model) => isOpen(task) && task.targetFinish && diffDays(task.targetFinish, model.today) >= 0)} label={`Yaklaşan ${upcoming.length} teslimin tümü`}>Tümü ({upcoming.length})</TaskMark></li>}
            </ul>
          ) : <p className="project-empty">Bugünden sonra termini olan açık görev yok.</p>}
        </section>
      </div>
    </div>
  );
}
