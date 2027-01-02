'use client';
import { Icons } from '../../components/icons';
import { OptionIcon } from '../../components/Segmented.jsx';
import { SearchableSelect } from '../../components/SearchableSelect';
import { InfoButton } from '../../components/ui-extras';
import { fmtAxisDate } from '../../scheduling/dates';
import { TaskMark, useHome } from '../dashboard/widgets/parts.jsx';
import { AssignSelect } from './AssignSelect.jsx';
import { TEAM_VIEWS } from './teamViews.js';

export const ORG_LEVELS = [
  ['directorate', 'Direktörlük', 'Tüm direktörlükler'],
  ['department', 'Müdürlük', 'Tüm müdürlükler'],
  ['unit', 'Birim', 'Tüm birimler']
];

function Fact({ title, items, find, value = items.length, late = false, mark, children }) {
  const body = <><b data-tour={mark}>{value}</b>{children}</>;
  if (!items.length) return <span className="team-fact">{body}</span>;
  return <TaskMark className={`team-fact${late ? ' is-late' : ''}`} title={title} items={items} find={find}>{body}</TaskMark>;
}

/** Arama, kurumsal düzey süzgeçleri, onları temizleyen düğme ve görünüm seçimi. */
export function TeamToolbar({ searchRef, query, onQuery, orgFilter, options, onSelectLevel, view, onView, onBalance = null, onClear }) {
  return (
    <div className="team-toolbar" data-tour="ekip.arac">
      <label className="topbar-search" data-tour="ekip.ara">
        <Icons.Search size={14} aria-hidden="true" />
        <input ref={searchRef} value={query} onChange={(event) => onQuery(event.target.value)} placeholder="Ad, sicil, unvan veya birim" aria-label="Personel ara" />
        {query && <button type="button" className="icon-btn" aria-label="Aramayı temizle" onClick={() => { onQuery(''); searchRef?.current?.focus(); }}><Icons.Close size={11} /></button>}
      </label>
      {ORG_LEVELS.map(([level, label, all]) => (
        <SearchableSelect
          key={level}
          value={orgFilter[level]}
          options={[{ value: '', label: all }, ...options[level]]}
          onChange={onSelectLevel(level)}
          searchPlaceholder={`${label} ara`}
          ariaLabel={`${label} süzgeci`}
          disabled={!options[level].length}
          compact
        />
      ))}
      {onClear && (
        <button type="button" className="btn ghost sm" onClick={onClear}>
          <Icons.Close size={12} /> Filtreleri temizle
        </button>
      )}
      <div className="seg" data-tour="ekip.gorunum" role="group" aria-label="Ekip görünümü">
        {TEAM_VIEWS.map((item) => (
          <button key={item.id} type="button" data-tour="secenek" data-tour-key={item.id} className={view === item.id ? 'active' : ''} aria-pressed={view === item.id} onClick={() => onView(item.id)}><OptionIcon name={item.icon} />{item.label}</button>
        ))}
      </div>
      {onBalance && <button type="button" className="btn" data-tour="ekip.dengele" onClick={onBalance}><Icons.Compass size={14} aria-hidden="true" />Dağılımı dengele</button>}
    </div>
  );
}

/** Sayfanın sayıları; her biri arkasındaki görev listesini açar. */
export function TeamFacts({ open, late, unowned, uncertain, clashes, peopleCount }) {
  return (
    <div className="team-facts" data-tour="ekip.sayilar">
      <Fact title="Açık iş" items={open} find={(next) => next.open}>açık iş, {peopleCount} kişi</Fact>
      <Fact title="Geciken" items={late} find={(next) => next.late} late>geciken</Fact>
      <Fact title="Sorumlusu olmayan" items={unowned} find={(next) => next.unowned}>sorumlusuz iş</Fact>
      {uncertain?.length > 0 && <Fact title="Sorumlu sicili belirsiz" items={uncertain} find={(next) => next.uncertain}>sicili belirsiz iş</Fact>}
      {clashes && <Fact title="Aynı güne düşen teslimler" items={clashes.items} find={(next) => next.clashes} value={clashes.count} mark="ekip.cakisma">teslim çakışması</Fact>}
      <InfoButton title="Ekip sayıları" icon={<Icons.Users size={12} />}>
        <p>Yük, bir kişinin aynı iş gününde taşıdığı açık görev sayısıdır; haftanın değeri en dolu günüdür.</p>
        <div className="rt-sep" />
        <div className="rt-row"><Icons.Calendar size={12} className="rt-ico" /><span>Planı olmayan iş yalnızca termin gününde sayılır</span></div>
        <div className="rt-row"><Icons.Clock size={12} className="rt-ico" /><span>Planı geçmiş açık iş ilk iş gününe yazılır</span></div>
        <div className="rt-row"><Icons.Users size={12} className="rt-ico" /><span>İzinler bu hesapta yoktur</span></div>
      </InfoButton>
    </div>
  );
}

/** Sorumlusu olmayan açık işler; kişi buradan atanır. */
export function UnownedPool({ tasks, quickAssign, openTask }) {
  const { openDetail } = useHome();
  if (!tasks.length) return null;
  return (
    <section className="team-pool" data-tour="ekip.havuz" aria-labelledby="team-pool-title">
      <h2 id="team-pool-title">Sorumlusu olmayan işler</h2>
      <ul>
        {tasks.slice(0, 20).map((task) => (
          <li key={task.id}>
            <button type="button" className="team-task" onClick={() => openTask(task)}>
              <span><b>{task.task}</b><small>{[task.proje, [task.plannedStart, task.plannedFinish].filter(Boolean).map(fmtAxisDate).join(' – ')].filter(Boolean).join(' · ')}</small></span>
            </button>
            <AssignSelect task={task} quickAssign={quickAssign} />
          </li>
        ))}
      </ul>
      {tasks.length > 20 && <button type="button" className="btn ghost sm" onClick={(event) => openDetail('Sorumlusu olmayan', tasks, { current: event.currentTarget }, (next) => next.unowned)}>Tümünü göster ({tasks.length})</button>}
    </section>
  );
}
