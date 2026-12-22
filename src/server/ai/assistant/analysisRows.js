import 'server-only';
import { parseSicil } from '../../identity/sicil.js';
import { canonicalActualId } from '../../../domain/identity/actualId.js';
import { rankedRowIndexes } from '../../../domain/ai/requestContract.js';

// Doğrudan istek ve analiz aynı sıralı, yetkili koleksiyondan gönderge çıkarır.
export function analysisRows({ request, entries, verdict }, chronological) {
  if (!request.population) return [];
  const { tool, groupBy } = request.population;
  const grouped = tool === 'rota_task_analytics' && ['project', 'assignee'].includes(groupBy);
  const collection = grouped ? 'groups' : { rota_workload_summary: 'people', rota_portfolio_summary: 'projects', rota_task_search: 'tasks' }[tool];
  if (!collection || !['list', 'rank'].includes(request.operation)) return [];
  const entry = entries?.find(row => row.tool === tool && verdict.citedIds.includes(row.id));
  const items = entry?.payload?.data?.[collection];
  if (!items?.length) return [];
  const order = request.operation === 'rank' ? rankedRowIndexes(request, tool, entry.payload, collection, collection) : items.map((_, index) => index);
  const shown = (order || []).map(index => items[index]);
  // Tablo ve grafik farklı sıralardaysa tek göndergeye karar verilemez.
  if (chronological && collection === 'tasks' && shown.some((row, i) => i && row.targetFinish < shown[i - 1].targetFinish)) return [null];
  return shown.slice(0, 10).map(row => {
    if (collection === 'people' || groupBy === 'assignee') {
      const id = parseSicil(grouped ? (row?.key?.startsWith('sicil:') ? row.key.slice(6) : null) : row?.sicil);
      return id == null ? null : { type: 'person', id: String(id) };
    }
    const id = grouped ? row?.key : collection === 'tasks' ? row?.project?.projectId : row?.projectId;
    return id && canonicalActualId(id) ? { type: 'project', id: String(id) } : null;
  });
}

// Ek okuma yalnız aynı ekip ve aynı kişi sayımlarıyla birleştirilir.
export function matchedWorkload(answers, split) {
  if (!split) return null;
  const workload = answers.find(item => item.request?.population?.tool === 'rota_workload_summary'
    && item.verdict.kind === 'grounded' && item.verdict.presentation
    && item.request.filters?.assignee === 'team' && item.request.filters.teamLevel === split.request.filters?.teamLevel);
  if (!workload) return null;
  const data = answer => answer.entries.find(entry => entry.tool === answer.request.population.tool && answer.verdict.citedIds.includes(entry.id))?.payload?.data;
  const people = data(workload)?.people || [];
  const groups = data(split)?.groups || [];
  const counts = new Map(groups.map(row => [row.key, row.open]));
  const keys = people.map(person => 'sicil:' + person.sicil);
  const match = people.length && keys.length === groups.length && counts.size === keys.length
    && people.every((person, i) => counts.get(keys[i]) === person.openTasks);
  const issue = groups.length === 1 ? 'onePerson' : keys.length !== groups.length ? 'roster' : 'people';
  const matchedKeys = match ? keys : null;
  return { workload, keys: matchedKeys, issue };
}
