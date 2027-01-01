'use client';
import { fmt, fmtISO, addDays } from '../../scheduling/dates/index.js';
import { arrivedIn, hasKnownArrivals, hasUnknownArrivals } from '../../scheduling/flow/outlook.js';
import { useHome } from '../dashboard/widgets/parts.jsx';
import { count, share, text } from '../dashboard/widgets/index.jsx';
import { BREAKDOWNS } from './decisionScope.js';
import { agingAnswer, chanceOf, changeAnswer, flowAnswer, goalAnswer, outlookAnswer, pressureAnswer, riskAnswer, whole } from './decisionText.js';
import { AgingList, ChangeChart, DriversChart, Insufficient, OutlookChart, PressureList, RatesChart, RiskList } from './outlookViews.jsx';
import { BalancePart, BalanceRows, Frontier, MoveList, balanceAnswer, limitsText, movesDeclined } from './BalancePanel.jsx';
import { RecoveryPlan, ScenarioTable } from './ScenarioPanel.jsx';

const weekRow = (today) => ({ key: 'week', label: 'Hafta sonu', type: 'date', align: 'number', value: (row) => fmtISO(addDays(today, row.end)), render: (row) => fmt(addDays(today, row.end)) });

function ScenarioChart({ model }) {
  const { scenarios, goal } = useHome();
  if (!model.outlook.forecast) return <Insufficient outlook={model.outlook} />;
  return <OutlookChart model={model} scenario={scenarios.current.forecast} scenarioName={scenarios.current.name} target={goal.target} />;
}
function Comparison({ model }) {
  const { scenarios, goal } = useHome();
  return model.outlook.forecast ? <ScenarioTable outlook={model.outlook} scenarios={scenarios} target={goal.target} /> : <Insufficient outlook={model.outlook} />;
}
function Recovery({ model }) {
  const { goal } = useHome();
  return model.outlook.forecast ? <RecoveryPlan outlook={model.outlook} goal={goal} /> : <Insufficient outlook={model.outlook} />;
}
const withPlan = (Part) => function BalanceView({ model }) { return <BalancePart balance={model.balance}><Part balance={model.balance} /></BalancePart>; };

/* Açıklamanın koşulları: çizilmeyen işaretin adı yazılmaz. */
const recorded = ({ outlook }) => outlook.flow.firstWeek < outlook.flow.weeks.length;
const forecasted = ({ outlook }) => outlook.forecast;
const controlled = ({ outlook }) => outlook.control;
const planned = ({ balance }) => balance.plan;
const someRow = (test) => ({ rows }) => rows.some(test);

/**
 * Karar Destek'in soruları. `question` kullanıcının sorusu, `finding` o anki
 * yanıttır; `about` yöntemi ve sınırını anlatır.
 */
export const DECISION_VIEWS = Object.freeze({
  outlook: {
    View: OutlookChart, question: 'İş birikecek mi?', area: 'forecast', icon: 'TrendUp',
    select: ({ outlook, today }) => ({ outlook, today }), finding: ({ outlook }) => outlookAnswer(outlook),
    legend: [['is-open', 'Gözlenen', recorded], ['is-forecast', 'Öngörü', forecasted], ['is-band', '%50 ve %80 aralık', forecasted]],
    about: 'Son 26 haftada gelen ve biten iş ile eldeki işin tempoya etkisi okunur; gözlenen haftalar 2.000 kez yeniden örneklenerek gelecek kurulur. Bilinen tekrarlar kendi haftasında eklenir.',
    // Öngörü yoksa tablo, çizimdeki gözlenen haftaları yazar; "Kayıt yok" yalnız gerçekten kayıt yokken okunur.
    table: ({ outlook, today }) => (!outlook.forecast ? { rows: [...outlook.recent].reverse(), columns: [weekRow(today), count('open', 'Açık iş', (week) => week.open)] } : { rows: outlook.forecast.map((week, index) => ({ end: (index + 1) * 7, week })), columns: [weekRow(today), count('mid', 'Orta değer', ({ week }) => whole(week.open[2])), count('low', '%80 alt', ({ week }) => whole(week.open[0])), count('high', '%80 üst', ({ week }) => whole(week.open[4]))] })
  },
  rates: {
    View: RatesChart, question: 'Gelen işi karşılayabiliyor muyuz?', area: 'forecast', icon: 'Activity',
    select: ({ outlook, today }) => ({ outlook, today }), finding: ({ outlook }) => flowAnswer(outlook),
    legend: [['is-incoming', 'Gelen', ({ outlook, past }) => outlook.forecast || hasKnownArrivals(outlook, past)], ['is-done', 'Biten'], ['is-unknown', 'Gelişi bilinmeyen', ({ outlook, past }) => hasUnknownArrivals(outlook, past)], ['is-expected', 'Beklenen', forecasted]],
    about: 'İş, oluşturulduğu gün gelmiş sayılır; tekrarlayan iş kendi günü geldiğinde sayılır.',
    table: ({ outlook, today }) => ({ rows: [...outlook.recent].reverse(), columns: [weekRow(today), count('in', 'Gelen', (week) => arrivedIn(outlook, week), { render: (week) => arrivedIn(outlook, week) ?? '—' }), count('done', 'Biten', (week) => week.done), count('open', 'Açık kalan', (week) => week.open)] })
  },
  risk: {
    View: RiskList, fluid: true, question: 'Hangi teslimler riskli?', area: 'forecast', icon: 'Alert',
    select: ({ outlook }) => ({ rows: outlook.risks, outlook }), finding: ({ outlook }) => riskAnswer(outlook),
    about: 'Olasılık, terminine aynı sayıda iş günü kala hâlâ açık olan benzer geçmiş işlerin gecikme payına genel oranın dört gözlem ağırlığıyla eklenmesiyle hesaplanır. Benzerlik yalnız tanınan süre ve tekrar durumudur; ad, öncelik ya da kişi kullanılmaz.',
    table: ({ rows }) => ({ rows, columns: [text('task', 'Görev', ({ item }) => item.task.task), { key: 'due', label: 'Termin', type: 'date', align: 'number', value: ({ item }) => item.task.targetFinish, render: ({ item }) => fmt(item.task.targetFinish) }, { ...share('p', 'Olasılık', ({ risk }) => (risk ? risk.probability * 100 : null)), render: ({ risk }) => risk ? chanceOf(risk.probability) : '—' }, count('n', 'Benzer iş', ({ risk }) => risk?.size ?? 0)] })
  },
  aging: {
    View: AgingList, fluid: true, question: 'Hangi iş olağandan uzun sürüyor?', area: 'forecast', icon: 'Clock',
    select: ({ outlook }) => ({ rows: outlook.aging.rows, outlook }), finding: ({ outlook }) => agingAnswer(outlook),
    legend: [['is-age', 'İşin yaşı', ({ rows }) => rows.length > 0], ['is-unusual', 'Olağandan uzun', someRow((row) => row.unusual)], ['is-half', 'Benzerlerin yarısı bitti', someRow((row) => row.half != null)], ['is-most', '%85’i bitti', someRow((row) => row.most != null)]],
    about: 'Yaş iş günüyle sayılır. Hâlâ açık olan işler de hesaba girer; yalnız bitenlerin ortalaması kullanılmaz.',
    table: ({ rows }) => ({ rows, columns: [text('task', 'Görev', ({ item }) => item.task.task), { ...count('age', 'Yaş (iş günü)', ({ age }) => age), render: ({ age, lowerBound }) => `${age}${lowerBound ? '+' : ''}` }, share('share', 'Bu kadar süren', (row) => (row.share == null ? null : Math.round(row.share * 100)))] })
  },
  pressure: {
    View: PressureList, fluid: true, question: 'İş nerede birikiyor?', area: 'forecast', icon: 'Hierarchy',
    select: ({ groups, ungrouped, breakdown, breakdowns, setBreakdown }) => ({ groups, ungrouped, breakdown, breakdowns, setBreakdown, noun: BREAKDOWNS[breakdown]?.noun ?? 'kol' }), finding: ({ groups, noun, ungrouped }) => pressureAnswer(groups, noun, ungrouped),
    legend: [['is-load', 'Kaç haftalık iş'], ['is-net', 'Net akış ve %80 aralığı']],
    about: 'Son 12 haftanın net akışı sıfırın bütünüyle üstünde kalan kol “birikiyor” sayılır. Ortak iş, sorumlularının her kolunda sayılır.',
    table: ({ groups }) => ({ rows: groups, columns: [text('name', 'Kol', (group) => group.name), count('open', 'Açık iş', (group) => group.open), count('weeks', 'Kaç haftalık', (group) => (group.weeksOfWork == null ? null : Math.round(group.weeksOfWork * 10) / 10)), count('net', 'Net akış', (group) => (group.net == null ? null : Math.round(group.net * 10) / 10))] })
  },
  change: {
    View: ChangeChart, question: 'Olağandışı bir şey oldu mu?', area: 'forecast', icon: 'Points',
    select: ({ outlook }) => ({ outlook }), finding: ({ outlook }, { today }) => changeAnswer(outlook, today),
    legend: [
      ['is-incoming', 'Gelen', ({ outlook, past = Infinity }) => outlook.control && hasKnownArrivals(outlook, past)],
      ['is-done', 'Biten', controlled], ['is-usual', 'Olağan aralık', controlled],
      ['is-signal', 'Olağandışı hafta', ({ outlook, past = Infinity }) => [outlook.control?.incoming, outlook.control?.done]
        .some((limits) => limits?.signals.some(({ index }) => index >= outlook.recent.length - past))]
    ],
    about: 'Süreç denetim çizgesi (XmR). Sınırlar haftadan haftaya değişimin ortancasından kurulur.'
  },
  scenario: {
    View: ScenarioChart, question: 'Ne olursa ne olur?', area: 'scenario', icon: 'Sliders',
    select: ({ outlook, scenarios }) => ({ outlook, current: scenarios.current }),
    finding: ({ outlook, current }) => {
      if (!current.forecast) return 'Bir varsayımı değiştirin; sonuç bugünkü gidişle yan yana çizilir';
      const gap = whole(current.forecast.at(-1).open[2]) - whole(outlook.forecast.at(-1).open[2]);
      return gap ? `${current.name}: ${outlook.forecast.length} hafta sonra ${Math.abs(gap)} iş daha ${gap > 0 ? 'fazla' : 'az'}` : `${current.name}: son haftanın ortanca açık iş sayısı değişmedi`;
    },
    legend: [['is-open', 'Gözlenen'], ['is-forecast', 'Bugünkü gidiş'], ['is-scenario', 'Senaryo', ({ current }) => current.forecast], ['is-goal', 'Hedef']],
    about: 'Bütün senaryolar aynı rastgele haftaları yaşar; fark yalnız varsayımdan gelir. Hiçbir kayıt değişmez.'
  },
  comparison: {
    View: Comparison, fluid: true, question: 'Hangi senaryo daha iyi?', area: 'scenario', icon: 'Columns',
    select: ({ outlook, scenarios }) => ({ outlook, active: scenarios.results.filter((result) => result.forecast).length }), finding: ({ active }) => (active ? `${active} senaryo bugünkü gidişle karşılaştırılıyor` : 'Henüz senaryo kurulmadı')
  },
  drivers: {
    View: DriversChart, question: 'Sonuç en çok neye bağlı?', area: 'scenario', icon: 'BarRows',
    select: ({ outlook, scenarios }) => ({ drivers: scenarios.drivers, base: outlook.forecast?.at(-1).open[2] ?? 0 }),
    finding: ({ drivers }) => {
      const [first] = drivers;
      if (!first) return 'Yeterli geçmiş yok';
      if (first.outcomes[0] === first.outcomes[1]) return 'Denenen aralıkta ortanca açık iş sayısı değişmedi';
      const labels = { demand: 'gelen işe', tempo: 'tamamlama temposuna', burst: 'ek işe', away: 'kişilerin varlığına' };
      return `En çok ${labels[first.id]} bağlı`;
    },
    legend: [['is-driver', 'Denenen aralık', ({ drivers }) => drivers.length > 0], ['is-base', 'Bugünkü gidiş', ({ drivers }) => drivers.length > 0]],
    about: 'Her varsayım tek başına denenir. Gelen iş ve tempo, dört haftalık ortalamalarının geçmişteki %10 ve %90 ucuna çekilir. Ek iş, tek haftada görülen en büyük fazlalıktır. Yokluk, en çok iş bitiren kişinin dört hafta olmadığını varsayar.'
  },
  recovery: {
    View: Recovery, question: 'Hedefe inmek için ne gerekir?', area: 'scenario', icon: 'Target',
    select: ({ outlook }) => ({ outlook }), finding: ({ outlook }, { goal }) => goalAnswer(outlook, goal),
    about: 'Hedef, son yarım yılın orta düzeyinden başlar. Olasılık, 2.000 yolun son haftada bu düzeyde ya da altında kalan payıdır; her tam yüzde ayrı sınanır.'
  },
  frontier: {
    View: withPlan(Frontier), question: 'Kaç taşıma ne kazandırır?', area: 'balance', icon: 'TrendUp',
    select: ({ balance }) => ({ balance }), finding: ({ balance }) => (!balance.plan || !balance.problem.jobs.length ? balanceAnswer(balance) : balance.options.length < 2 ? 'Kazandıran bir taşıma yok'
      : `İlk seçenek: ${balance.options[1].moves.length} taşıma, ${balance.options[0].delay}${balance.plan.beyond.before ? "+" : ""} → ${balance.options[1].delay}${balance.options[1].overflow ? "+" : ""} hafta gecikme`),
    about: 'Yatayda taşıma, dikeyde beklenen toplam gecikme. Her nokta en küçük maliyetli akışla kesin çözülür ve bağımsız denetimden geçer. Devretmeye başladığınız planın kalanı da seçeneklerde durur.',
    table: ({ balance }) => ({ rows: balance.options, columns: [count('moves', 'Taşıma', (option) => option.moves.length), count('delay', 'Gecikme (hafta)', (option) => option.delay), text('bound', 'Değer', (option) => (option.overflow ?? balance.plan.beyond.before) ? 'Alt sınır (+)' : 'Hesaplanan')] })
  },
  balance: {
    View: withPlan(BalanceRows), fluid: true, question: 'İş daha iyi dağıtılabilir mi?', area: 'balance', icon: 'Users',
    select: ({ balance }) => ({ balance }), finding: ({ balance }) => balanceAnswer(balance),
    legend: [['is-before', 'Bugün', planned], ['is-after', 'Öneri', planned], ['is-late', 'Gecikecek iş', planned]],
    about: ({ balance }) => `Herkes işini termin sırasıyla ve son 12 haftadaki temposuyla yapar. Birim iş sayısıdır, saat değildir; tempo müsaitlik demek değildir. ${limitsText(balance)}`
  },
  moves: {
    View: withPlan(MoveList), fluid: true, question: 'Hangi işler kime geçmeli?', area: 'balance', icon: 'ArrowRight',
    select: ({ balance }) => ({ balance }), finding: ({ balance }) => (!balance.plan ? balanceAnswer(balance) : balance.plan.moves.length ? `${balance.plan.moves.length} iş için öneri; hiçbiri siz onaylamadan değişmez` : movesDeclined(balance) ? 'Taşıma seçilmedi' : 'Taşınması gereken iş yok')
  }
});

/** Verisi ve yetkisi bulunan sorular; ötekiler katalogda da panoda da gösterilmez. */
export function applicableQuestions({ outlook, groups, balance }) {
  return new Set(['outlook', 'risk', 'aging',
    ...(recorded({ outlook }) ? ['rates'] : []),
    ...(outlook.control ? ['change'] : []),
    ...(outlook.forecast ? ['scenario', 'comparison', 'drivers', 'recovery'] : []),
    ...(groups.length > 1 ? ['pressure'] : []),
    ...(balance.problem || balance.pending ? ['balance', 'frontier', 'moves'] : balance.paceless ? ['balance'] : [])
  ]);
}

export const AREAS = Object.freeze([['forecast', 'Öngörü'], ['scenario', 'Senaryolar'], ['balance', 'Dengeleme']]);
export const MAIN_QUESTIONS = Object.freeze({ forecast: 'outlook', scenario: 'scenario', balance: 'balance' });
