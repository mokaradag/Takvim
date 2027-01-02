'use client';
import { useMemo, useState } from 'react';
import { Icons } from '../../components/icons.jsx';
import { InfoButton } from '../../components/ui-extras.jsx';
import { Segmented } from '../../components/Segmented.jsx';
import { reasonText } from '../../scheduling/flow/outlook.js';
import { useAppState } from '../../state/AppStateProvider';
import { useAllPeople, useTasks } from '../../state/hooks';
import { TaskOrganizationFilterControls } from '../tasks/TaskOrganizationFilterControls.jsx';
import { useSharedTaskOrganizationFilter } from '../tasks/TaskOrganizationFilterContext.jsx';
import { useTaskOrganizationFilter } from '../tasks/useTaskOrganizationFilter.js';
import { decisionCatalog } from './decisionCatalog.js';
import { resolveDecisionLayout } from './decisionLayouts.js';
import { DECISION_FOCUSES, HORIZONS } from './decisionScope.js';
import { percentOf } from './decisionText.js';
import { AREAS, DECISION_VIEWS, MAIN_QUESTIONS, applicableQuestions } from './decisionViews.jsx';
import { BoardLayout } from './BoardLayout.jsx';
import { HorizonLayout } from './HorizonLayout.jsx';
import { LedgerLayout } from './LedgerLayout.jsx';
import { useBalance } from './useBalance.js';
import { useDecisionData } from './useDecisionData.js';
import { useGoal, useScenarios } from './useScenarios.js';

const STATES = Object.freeze({ ready: ['Yeterli veri', 'Check'], limited: ['Sınırlı güven', 'Info'], insufficient: ['Yetersiz veri', 'Alert'] });

/** Sonucun neye dayandığı ve geçmişte ne kadar doğru çıktığı. */
function Trust({ outlook }) {
  const { readiness, backtest, deadlines } = outlook;
  const [label, icon] = STATES[readiness.state];
  const Icon = Icons[icon];
  return (
    <span data-tour="karar.guven" className={`trust is-${readiness.state}`}>
      <Icon size={14} aria-hidden="true" />{label}
      <InfoButton title="Bu sonuçlar neye dayanıyor?" size={14}>
        <p>Son {outlook.weeks} haftada biten {outlook.finished} iş ve bugün açık {outlook.open.length} iş.{backtest?.origins ? ` Yöntem ${backtest.origins} geçmiş haftada sınandı: %80 aralık gerçekleşeni ${percentOf(backtest.coverage)} oranında tuttu; “bugünkü düzey sürer” varsayımına göre ${backtest.skill == null ? 'göreli hata ölçülemedi' : backtest.skill === 0 ? 'hata aynı' : `hata ${percentOf(Math.abs(backtest.skill))} ${backtest.skill > 0 ? 'daha az' : 'daha çok'}` }.` : ''}</p>
        {deadlines.skill != null && deadlines.skill !== 0 && <p>Termin olasılıkları {deadlines.size} geçmiş tahminle sınandı; genel gecikme payını söylemekten {percentOf(Math.abs(deadlines.skill))} {deadlines.skill > 0 ? 'daha isabetli' : 'daha isabetsiz'}.</p>}
        {readiness.reasons.length > 0 && <ul>{readiness.reasons.map((reason) => <li key={reason.id}>{reasonText(reason)}</li>)}</ul>}
        <p>Silinen görevler ve değişen terminlerin ilk hâli kayıtta yoktur; bu sayılarda görünmez.</p>
      </InfoButton>
    </span>
  );
}

function Scope({ outlook, focus, onFocus, horizon, onHorizon, override, onOverride }) {
  const tasks = useTasks();
  const people = useAllPeople();
  const { selection, setSelection } = useSharedTaskOrganizationFilter();
  const organization = useTaskOrganizationFilter(tasks, people, override ?? selection, override ? onOverride : setSelection, people);
  return (
    <div className="decision-scope" data-tour="karar.kapsam">
      <Segmented label="Kapsam" value={focus} onChange={onFocus} options={DECISION_FOCUSES.map(({ id, label, icon }) => [id, label, Icons[icon]])} />
      <TaskOrganizationFilterControls organization={organization} compact />
      <Segmented label="Öngörü süresi" value={horizon} onChange={onHorizon} options={HORIZONS.map((weeks) => [weeks, `${weeks} hafta`, HORIZON_ICONS[weeks]])} />
      <Trust outlook={outlook} />
    </div>
  );
}

const HORIZON_ICONS = Object.freeze({ 4: Icons.CalendarWeek, 8: Icons.CalendarMonth, 12: Icons.CalendarRange });

const LAYOUTS = Object.freeze({ ufuk: HorizonLayout, defter: LedgerLayout, pano: BoardLayout });

const known = (question) => (Object.hasOwn(DECISION_VIEWS, question ?? '') ? question : null);

/**
 * Karar Destek: öngörü, senaryo ve iş dengeleme.
 *
 * @param {object} props
 * @param {string} props.view düzen tercihi (bkz. decisionLayouts.js)
 * @param {string} props.layout seçilen bileşenler; bütün düzenler tek kayıtta
 * @param {string} props.lanes Ufuk çiziminin katmanları
 * @param {{question?: string, focus?: string, horizon?: number, organization?: object}|null} props.intent başka sayfadan gelen soru ve kapsam;
 *   `organization` yalnız bu sayfada geçerli kurumsal kapsamdır, sayfaların ortak süzgecine yazılmaz
 * @param {((draft: string) => void)|null} props.onAsk Bilgin'i hazır soruyla açar; soruyu kullanıcı gönderir
 */
export function DecisionView({ view, intent = null, onAsk = null, ...board }) {
  const [seen, setSeen] = useState(null);
  const [focusPreference, setFocus] = useState(null);
  const [breakdownPreference, setBreakdown] = useState(null);
  const [horizon, setHorizon] = useState(8);
  const [question, setQuestion] = useState(null);
  const [arrival, setArrival] = useState(null);
  const [organization, setOrganization] = useState(null);
  if (intent !== seen) {
    setSeen(intent);
    if (intent) setOrganization(intent.organization ?? null);
    const asked = known(intent?.question);
    if (asked) {
      setQuestion(asked);
      setArrival(Object.values(MAIN_QUESTIONS).includes(asked) ? null : { id: asked });
    }
    if (DECISION_FOCUSES.some(({ id }) => id === intent?.focus)) setFocus(intent.focus);
    if (HORIZONS.includes(intent?.horizon)) setHorizon(intent.horizon);
  }
  const source = useDecisionData({ focusPreference, breakdownPreference, horizon, organization });
  const scenarios = useScenarios(source);
  const balance = useBalance(source);
  const goal = useGoal(source.outlook);
  const applicable = useMemo(() => applicableQuestions({ outlook: source.outlook, groups: source.groups, balance }), [source.outlook, source.groups, balance]);
  const catalog = useMemo(() => {
    const base = decisionCatalog(source.level);
    return { ...base, available: (item, page) => applicable.has(item.id) && base.available(item, page) };
  }, [source.level, applicable]);
  const { isExecutive } = useAppState();
  // Bilgin ekip sorusunu yalnız yönetim kapsamı olana yanıtlar; kendi birimine bakan çalışana önerilmez.
  const askable = !source.insidePeople && !source.selectedProject && !source.teamUnavailable && (source.focus !== 'team' || isExecutive);
  const data = useMemo(() => ({ ...source, scenarios, balance, goal, setBreakdown, onAsk: askable ? onAsk : null }), [source, scenarios, balance, goal, askable, onAsk]);
  const areas = AREAS.map(([id]) => id).filter((id) => applicable.has(MAIN_QUESTIONS[id]));
  const wanted = DECISION_VIEWS[question]?.area ?? 'forecast';
  const layout = resolveDecisionLayout(view);
  const Layout = LAYOUTS[layout];
  return (
    <div className="decision-page">
      <Layout
        scope={<>
          <Scope outlook={source.outlook} focus={source.focus} onFocus={setFocus} horizon={horizon} onHorizon={setHorizon} override={organization} onOverride={setOrganization} />
          {source.teamUnavailable && <p role="status">Ekip kapsamı belirlenemedi.</p>}
        </>}
        {...board} data={data} catalog={catalog} areas={areas} area={areas.includes(wanted) ? wanted : 'forecast'}
        onArea={(id) => { setArrival(null); setQuestion(MAIN_QUESTIONS[id]); }}
        question={question} onQuestion={setQuestion} arrival={arrival && applicable.has(arrival.id) ? arrival : null} onArrivalClose={() => setArrival(null)}
      />
    </div>
  );
}
