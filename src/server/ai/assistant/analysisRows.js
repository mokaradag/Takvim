import 'server-only';
import { isDeepStrictEqual } from 'node:util';
import { declaredFacets } from '../tools/requestPopulation.js';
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
  const data = answer => answer.entries.find(entry => entry.tool === answer.request.population.tool && answer.verdict.citedIds.includes(entry.id))?.payload?.data;
  const breakdown = data(split);
  const scope = answer => {
    const filters = data(answer)?.filters;
    if (filters?.assignee !== 'team' || filters.personSicil != null || filters.wbsId != null) return null;
    const project = filters.projectId == null ? null : canonicalActualId(filters.projectId);
    if (!project && (filters.projectId != null || answer.request.entities?.length)) return null;
    return [project, filters.teamLevel ?? null, declaredFacets('rota_task_analytics', answer.request.filters)];
  };
  const target = scope(split);
  if (!target) return null;
  const eligible = item => item.verdict.kind === 'grounded' && item.verdict.presentation && isDeepStrictEqual(scope(item), target);
  const workload = answers.find(item => item.request?.population?.tool === 'rota_workload_summary' && eligible(item));
  const groups = breakdown.groups || [];
  const counts = new Map(groups.map(row => [row.key, row.open]));
  if (!workload) {
    // Kadro okunamadığında bağımsız grafik yalnız aynı ekibin durum bölümünde kalır.
    const status = answers.find(item => item.request?.population?.groupBy === 'status' && eligible(item));
    return status && counts.size === groups.length ? { owner: status, keys: [...counts.keys()] } : null;
  }
  const people = data(workload)?.people || [];
  const keys = people.map(person => 'sicil:' + person.sicil);
  const match = people.length > 0 && [keys.length, new Set(keys).size, counts.size].every(size => size === groups.length)
    && people.every((person, i) => Number.isSafeInteger(person.openTasks) && counts.get(keys.at(i)) === person.openTasks);
  const result = { owner: workload, keys: match ? keys : null };
  result.issue = groups.length === 1 ? 'onePerson' : match ? null : keys.length !== groups.length ? 'roster' : 'people';
  return result;
}
