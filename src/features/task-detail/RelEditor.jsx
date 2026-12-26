'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Icons } from '../../components/icons';
import { SearchableSelect } from '../../components/SearchableSelect';
import { StatusIcon } from '../../components/ui';
import {
  LAG_UNITS,
  REL_TYPES,
  depId,
  dependencyLagDays,
  lagUnitOf,
  lagValueOf,
  materializeDependencyLag,
  relTypeOf
} from '../../scheduling/dependencies';
import { MAX_WORKING_DAY_SPAN } from '../../scheduling/calendars';
import { fmt, getAppDateDisplayFormat } from '../../scheduling/dates';
import {
  collectPredecessorClosure,
  collectSuccessorClosure,
  planPredecessorLink,
  planSuccessorLink,
  planSuccessorUnlink,
  planSuccessorUpdate,
  selectSuccessors
} from './taskSuccessorPolicy.js';

/**
 * İlişki düzenleyicisi — öncüller VE ardıllar.
 *
 * Bağımlılık verisi yalnızca öncül yönünde saklanır; ardıl sekmesi aynı kenarı
 * ters yönden düzenler ve ARDIL görevi yamalar (bkz. taskSuccessorPolicy.js).
 * Böylece tek bir kenar iki yerde saklanmaz.
 */
export function RelEditor({ task, tasks, wbs = [], onChange, onUpdateTask, onOpenTask = null, allowSuccessorEdits = true }) {
  const deps = useMemo(() => task.deps || [], [task.deps]);
  const [tab, setTab] = useState('predecessors');
  const [selectedType, setSelectedType] = useState('FS');
  const [successorType, setSuccessorType] = useState('FS');
  const [linkError, setLinkError] = useState(null);
  /**
   * ARDIL kenarları için yerel taslak (ardıl kimliği → bağımlılık listesi).
   *
   * Ardıl düzenlemesi ARDIL görevi yamalar ve yazma eşzamansızdır. Yama her
   * seferinde `tasks` anlık görüntüsünden türetilseydi, kullanıcı ilişki türünü
   * değiştirip yanıt gelmeden gecikmeyi (ya da çok basamaklı bir sayıyı)
   * yazdığında ikinci yama ESKİ kenardan hesaplanır ve birincinin değiştirdiği
   * alanları geri alırdı. Taslak, yetkili kayıt yetişene kadar en güncel kenarı
   * taşır.
   */
  const [successorDrafts, setSuccessorDrafts] = useState(() => new Map());

  /**
   * Doğrulamanın çalıştığı ağ.
   *
   * İki düzeltme içerir:
   *  - Panelin İYİMSER görevi (`task`) kanonik listedeki eski kaydın yerine
   *    geçer. Aksi hâlde yeni eklenen bir öncül henüz `tasks` içinde görünmez
   *    ve aynı görev ardıl olarak da seçilip döngü kurulabilirdi.
   *  - Bekleyen ardıl taslakları uygulanır.
   */
  const taskNode = useMemo(
    () => ({ id: task.id, projectId: task.projectId, deps }),
    [task.id, task.projectId, deps]
  );

  const graph = useMemo(() => {
    let replaced = false;
    const merged = (tasks || []).map((item) => {
      if (item.id === taskNode.id) { replaced = true; return taskNode; }
      const draft = successorDrafts.get(item.id);
      return draft ? { ...item, deps: draft } : item;
    });
    return replaced ? merged : [...merged, taskNode];
  }, [tasks, taskNode, successorDrafts]);

  const others = useMemo(
    () => graph.filter((item) => item.id !== task.id && (!task.projectId || item.projectId === task.projectId)),
    [graph, task.id, task.projectId]
  );

  const successors = useMemo(() => selectSuccessors(task.id, graph), [task.id, graph]);

  // Yetkili kayıt taslakla eşitlendiğinde taslak düşer; aksi hâlde sunucudan
  // gelen sonraki bir değişiklik taslağın altında görünmez kalırdı.
  useEffect(() => {
    setSuccessorDrafts((current) => {
      if (!current.size) return current;
      const next = new Map(current);
      let changed = false;
      for (const [id, draftDeps] of current) {
        const canonical = (tasks || []).find((item) => item.id === id);
        if (!canonical) continue;
        if (JSON.stringify(canonical.deps || []) === JSON.stringify(draftDeps)) {
          next.delete(id);
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, [tasks]);

  // Öncül görev listesi de büyük projelerde canlı arama gerektirir.
  const dateFormat = getAppDateDisplayFormat();
  const wbsByProjectAndId = useMemo(() => {
    const index = new Map();
    for (const node of wbs) {
      let projectNodes = index.get(node.projectId);
      if (!projectNodes) {
        projectNodes = new Map();
        index.set(node.projectId, projectNodes);
      }
      if (!projectNodes.has(node.id)) projectNodes.set(node.id, node);
    }
    return index;
  }, [wbs]);
  const taskOption = useCallback((candidate) => {
    const node = wbsByProjectAndId.get(candidate.projectId)?.get(candidate.wbsId);
    const wbsLabel = [node?.code, node?.name].filter(Boolean).join(' ');
    const dates = [candidate.plannedStart, candidate.plannedFinish].filter(Boolean)
      .map((date) => fmt(date, dateFormat === 'dd/mm/yyyy' ? dateFormat : 'dd MMM yyyy'));
    return {
      value: candidate.id,
      label: candidate.task,
      description: [wbsLabel, dates.join(' → ')].filter(Boolean).join(' · ') || null,
      keywords: [candidate.task, node?.code, node?.name, candidate.keyword, candidate.projectCode]
    };
  }, [wbsByProjectAndId, dateFormat]);

  const predecessorOptions = useMemo(() => {
    // Döngü denetimi ARDIL yönünde de uygulanır: `A → B → C` ağında `A` açılıp
    // `C` öncül seçilirse `A → B → C → A` döngüsü kapanırdı.
    const blocked = collectSuccessorClosure(task.id, graph);
    return others
      .filter((candidate) => !deps.some((dependency) => depId(dependency) === candidate.id))
      .filter((candidate) => !blocked.has(candidate.id))
      .slice()
      .sort((left, right) => String(left.task || '').localeCompare(String(right.task || ''), 'tr'))
      .map(taskOption);
  }, [others, deps, task.id, graph, taskOption]);

  const successorOptions = useMemo(() => {
    const linked = new Set(successors.map((entry) => entry.task.id));
    // Döngü yaratacak adaylar listeye HİÇ girmez: kullanıcı reddedilecek bir
    // seçimi yapmak zorunda kalmasın.
    const blocked = collectPredecessorClosure(task.id, graph);
    return others
      .filter((candidate) => !linked.has(candidate.id) && !blocked.has(candidate.id))
      .slice()
      .sort((left, right) => String(left.task || '').localeCompare(String(right.task || ''), 'tr'))
      .map(taskOption);
  }, [others, successors, task.id, graph, taskOption]);

  const updateDep = (idx, patch) => {
    const next = deps.map((d, i) => {
      if (i !== idx) return d;
      const cur = typeof d === 'string' ? { id: d, type: 'FS', lagValue: 0, lagUnit: 'day', lagDays: 0 } : { ...d };
      // Birim kutusu değiştirildiğinde eski `lagDays` sayısı açık `lagValue`
      // alanına taşınır: aksi hâlde bir sonraki okuma 15 iş gününü "15 hafta"
      // sanar ve gecikme her düzenlemede katlanırdı.
      const updated = materializeDependencyLag({ ...cur, ...patch });
      return { ...updated, lagDays: dependencyLagDays(updated) };
    });
    onChange(next);
  };
  const removeDep = (idx) => onChange(deps.filter((_, i) => i !== idx));
  const addDep = (depTaskId, type) => {
    if (!depTaskId) return;
    // Seçenek listesi döngü kuracak adayları zaten eler; yazma yolunda ayrıca
    // doğrulanır, çünkü liste render anındaki ağa göre üretilmiştir.
    const plan = planPredecessorLink(task, depTaskId, graph, { type });
    if (!plan.ok) {
      setLinkError(plan.message);
      return;
    }
    setLinkError(null);
    onChange(plan.deps);
  };

  const applySuccessorPlan = (plan) => {
    if (!allowSuccessorEdits || !onUpdateTask) {
      setLinkError('Ardıl ilişkilerini düzenleme yetkiniz yok.');
      return;
    }
    if (!plan.ok) {
      setLinkError(plan.message);
      return;
    }
    setLinkError(null);
    // Taslak ÖNCE yazılır: bir sonraki düzenleme yetkili yanıtı beklemeden bu
    // kenarın üstüne birleşir.
    setSuccessorDrafts((current) => new Map(current).set(plan.successorId, plan.patch.deps));
    // Yazma sonucu İZLENİR. Reddedilen bir yamada kanonik kayıt taslağa hiç
    // yaklaşmaz; temizleme etkisi taslağı düşüremez, panel hiç kaydedilmemiş
    // bir bağı gösterir ve döngü doğrulaması o hayalet kenara göre çalışırdı.
    const dropDraft = () => setSuccessorDrafts((current) => {
      if (current.get(plan.successorId) !== plan.patch.deps) return current;
      const next = new Map(current);
      next.delete(plan.successorId);
      return next;
    });
    Promise.resolve(onUpdateTask?.(plan.successorId, plan.patch)).then((saveResult) => {
      if (!saveResult || saveResult.ok !== false) return;
      dropDraft();
      setLinkError(saveResult.error?.message || 'Ardıl bağı kaydedilemedi.');
    }).catch(() => {
      dropDraft();
      setLinkError('Ardıl bağı kaydedilemedi.');
    });
  };

  const addSuccessor = (successorId) => applySuccessorPlan(planSuccessorLink(task, successorId, graph, { type: successorType }));
  const removeSuccessor = (successorId) => applySuccessorPlan(planSuccessorUnlink(task, successorId, graph));
  const updateSuccessor = (successorId, changes) => applySuccessorPlan(planSuccessorUpdate(task, successorId, changes, graph));

  const relationRow = (related, relation, onPatch, onRemove) => {
    const rt = REL_TYPES[relTypeOf(relation)];
    const lagUnit = lagUnitOf(relation);
    // Birim çevrimi de sınıra dahildir: "ay" birimi bir değeri yirmi iş gününe
    // çevirir, bu yüzden alanın üst sınırı birime göre daralır.
    const lagUnitWorkingDays = lagUnit === 'month' ? 20 : (lagUnit === 'week' ? 5 : 1);
    const lagInputBound = Math.floor(MAX_WORKING_DAY_SPAN / lagUnitWorkingDays);
    const dates = [related.plannedStart, related.plannedFinish].filter(Boolean).map((date) => fmt(date)).join(' – ');
    return (
      <li key={related.id} className="rel-item">
        <button type="button" className="rel-name" disabled={!onOpenTask} onClick={() => onOpenTask(related)}>
          <StatusIcon id={related.status || 'todo'} size={14} />
          <span><b>{related.task}</b>{dates && <small>{dates}</small>}</span>
        </button>
        <select className="input rel-type-select" aria-label="İlişki türü" title={rt.description} value={rt.code} onChange={(e) => onPatch({ type: e.target.value })}>
          {Object.values(REL_TYPES).map((item) =>
            <option key={item.code} value={item.code}>{item.name} ({item.code})</option>
          )}
        </select>
        <span className="rel-lag" title="Artı değer gecikme (lag), eksi değer öne çekme (lead)">
          {/* Sınır, zamanlama motorunun temsil edebildiği ufuktur: sınırsız
              bir alan, "200 ay" gibi sıradan görünen bir değerle motorun
              aralığını aşıyor ve gecikme sessizce SIFIRA düşüyordu. Aynı
              sınır sunucu tarafında da uygulanır. */}
          <input
            type="number"
            step="1"
            min={-lagInputBound}
            max={lagInputBound}
            className="input"
            aria-label="Lead / Lag"
            value={lagValueOf(relation)}
            onChange={(e) => onPatch({ lagValue: e.target.value === '' ? 0 : Number(e.target.value) })}
          />
          <select className="input" aria-label="Lead / Lag birimi" value={lagUnit} onChange={(e) => onPatch({ lagUnit: e.target.value })}>
            {Object.values(LAG_UNITS).map((unit) => <option key={unit.id} value={unit.id}>{unit.label}</option>)}
          </select>
        </span>
        <button type="button" className="icon-btn" onClick={onRemove} aria-label="İlişkiyi kaldır" title="İlişkiyi kaldır">
          <Icons.Close size={12} />
        </button>
      </li>
    );
  };

  const relations = tab === 'predecessors'
    ? deps.map((dependency, index) => {
      const related = tasks.find((item) => item.id === depId(dependency));
      return related && relationRow(related, dependency, (patch) => updateDep(index, patch), () => removeDep(index));
    }).filter(Boolean)
    : successors.map(({ task: related, dependency }) => (
      relationRow(related, dependency, (patch) => updateSuccessor(related.id, patch), () => removeSuccessor(related.id))
    ));

  return (
    <div className="rel-editor">
      <div className="seg rel-tabs" role="tablist" aria-label="İlişki yönü">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'predecessors'}
          className={tab === 'predecessors' ? 'active' : ''}
          onClick={() => { setTab('predecessors'); setLinkError(null); }}
        >
          <Icons.ArrowLeft size={13} aria-hidden="true" />Öncüller <span className="rel-tab-count">{deps.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'successors'}
          className={tab === 'successors' ? 'active' : ''}
          disabled={!allowSuccessorEdits}
          title={!allowSuccessorEdits ? 'Ardıl ilişkilerini düzenleme yetkiniz yok.' : undefined}
          onClick={() => { setTab('successors'); setLinkError(null); }}
        >
          <Icons.ArrowRight size={13} aria-hidden="true" />Ardıllar <span className="rel-tab-count">{successors.length}</span>
        </button>
      </div>

      {tab === 'predecessors' && relations.length > 0 && deps.length > relations.length && (
        <p className="task-note">{deps.length - relations.length} öncül görüntülenemiyor.</p>
      )}
      {relations.length > 0
        ? <ul className="rel-list">{relations}</ul>
        : <p className="task-note">{tab === 'predecessors' ? (deps.length ? 'Öncül bilgilerine erişilemiyor.' : 'Bu görevin öncülü yok.') : 'Bu görevin ardılı yok.'}</p>}

      {tab === 'predecessors' ? (
        <div className="rel-add-row">
          <select className="input" value={selectedType} onChange={(e) => setSelectedType(e.target.value)} aria-label="Eklenecek öncül ilişki türü">
            {Object.values(REL_TYPES).map((rt) => <option key={rt.code} value={rt.code}>{rt.code}</option>)}
          </select>
          <SearchableSelect
            value=""
            options={predecessorOptions}
            onChange={(taskId) => addDep(taskId, selectedType)}
            placeholder="+ Öncül görev seçin..."
            searchPlaceholder="Görev adı, WBS veya etiketle ara"
            emptyText="Eklenebilecek başka öncül görev yok."
            maxVisible={60}
            compact
          />
        </div>
      ) : (
        <div className="rel-add-row">
          <select className="input" value={successorType} onChange={(e) => setSuccessorType(e.target.value)} aria-label="Eklenecek ardıl ilişki türü">
            {Object.values(REL_TYPES).map((rt) => <option key={rt.code} value={rt.code}>{rt.code}</option>)}
          </select>
          <SearchableSelect
            value=""
            options={successorOptions}
            onChange={addSuccessor}
            placeholder="+ Ardıl görev seçin..."
            searchPlaceholder="Görev adı, WBS veya etiketle ara"
            emptyText="Eklenebilecek başka ardıl görev yok."
            maxVisible={60}
            compact
          />
        </div>
      )}

      {linkError && <p className="task-note is-error" role="alert">{linkError}</p>}
    </div>
  );
}
