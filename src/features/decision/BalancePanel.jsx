'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Icons } from '../../components/icons.jsx';
import { RangeInput } from '../../components/RangeInput.jsx';
import { Avatar } from '../../components/ui.jsx';
import { ActionNotice } from '../../components/ActionNotice.jsx';
import { fmt } from '../../scheduling/dates/index.js';
import { QUEUE_WEEKS } from '../../scheduling/flow/allocation.js';
import { EmptyNote, useHome, useSize } from '../dashboard/widgets/parts.jsx';
import { moveReadiness } from './balanceProblem.js';
import { decimal } from './decisionText.js';
import { niceTicks } from './TimeChart.jsx';

/** Kuyruk sayılan haftalara sığmıyorsa gecikme en az bu kadardır. */
const delayText = (delay, beyond) => `${delay}${beyond ? '+' : ''}`;

/** Sorun kurulamadıysa nedeni: yetki var ama hiç kimsenin temposu bilinmiyorsa eksik olan kişi değil geçmiştir. */
const missingText = ({ paceless }) => (paceless ? 'Ekibinizde son 12 haftada biten iş yok; tempo bilinmediği için taşıma önerisi hesaplanamıyor'
  : 'Taşıma önerisi, atama yetkiniz olan en az iki kişi arasında hazırlanır');

/** Kazandıran seçenekler varken taşımasız seçenek kullanıcının kendi seçimidir. */
export const movesDeclined = ({ options, plan }) => !plan.moves.length && options.length > 1;

export function balanceAnswer({ problem, options, plan, suggested, pending, busy, paceless }) {
  if (pending) return 'Öneriyi görmek için açın';
  if (!problem) return missingText({ paceless });
  if (!problem.jobs.length) return 'Kuyruk hesabına giren iş yok';
  if (!plan) return busy ? 'Öneri hesaplanıyor…' : 'Öneriyi görmek için açın';
  const now = options[0].delay;
  if (!now && !plan.beyond.before) return 'Dağılım yeterli: işler sorumlusunun temposuna sığıyor';
  const today = delayText(now, plan.beyond.before);
  if (plan.beyond.before && options.length < 2) return `Kuyruk ${QUEUE_WEEKS} haftayı aşıyor. Gecikme en az ${now} hafta`;
  if (!suggested && options.length < 2) return `Beklenen gecikme ${today} hafta; tek tek yapılan devirlerle bunu azaltan bir plan bulunamadı`;
  if (!plan.moves.length) return `Taşıma seçilmedi. Beklenen gecikme ${today} hafta`;
  return `${plan.moves.length} taşımayla beklenen toplam gecikme ${today} haftadan ${delayText(plan.delay, plan.beyond.after)} haftaya iner`;
}

/**
 * Büyük ekipte hazırlık yarım saniyeyi bulabilir; bu yüzden ancak Dengeleme gösterilince ve bekleme yazısı
 * çizildikten sonra istenir. İstek alanındır: bileşen tabloya çevrilmiş ya da çıkarılmış olsa da hesap başlar.
 */
export function useBalanceRequest({ request }, shown) {
  useEffect(() => {
    if (!shown) return undefined;
    let timer = null;
    const frame = requestAnimationFrame(() => { timer = setTimeout(request); });
    return () => { cancelAnimationFrame(frame); clearTimeout(timer); };
  }, [shown, request]);
}

/** Çözüme dayanan bölüm. */
export function BalancePart({ balance, children }) {
  const { problem, plan } = balance;
  if (!problem && !balance.pending) return <EmptyNote missing>{missingText(balance)}.</EmptyNote>;
  if (!plan) return <p className="widget-empty" role="status">Öneri hesaplanıyor…</p>;
  return <>{balance.busy && <p className="activity-note" role="status">Öneri yeniden hesaplanıyor…</p>}{children}</>;
}

/** Verimli seçenekler: her nokta, o kadar taşımayla ulaşılabilen en az gecikmedir. */
export function Frontier({ balance }) {
  const [ref, width, height] = useSize();
  const box = useRef(null);
  const { options, step, suggested, choose, plan } = balance;
  const [left, right, bottom, top] = [34, 14, 26, 14];
  const yTicks = niceTicks(options[0].delay);
  const xTicks = niceTicks(Math.max(1, options.at(-1).moves.length), 4);
  const x = (value) => left + (value / xTicks.at(-1)) * (width - left - right);
  const y = (value) => top + (1 - value / yTicks.at(-1)) * (height - top - bottom);
  const line = options.map((option, index) => `${index ? 'L' : 'M'}${x(option.moves.length)} ${y(option.delay)}`).join('');
  const { moves, delay } = options[step];
  // Düğme öneriye dönünce kalkar; odak aynı seçimi yapan kaydırıcıya geçer.
  const backToSuggested = () => { box.current.querySelector('input').focus(); choose(null); };
  return (
    <div className="frontier" ref={box}>
      <div className="frontier-pick">
        <span><b>{moves.length}</b>taşıma</span><span><b>{delayText(delay, plan.beyond.after)}</b>hafta gecikme</span>
        {step !== suggested && <button type="button" className="btn ghost sm" onClick={backToSuggested}><Icons.Undo size={13} />Öneriye dön</button>}
      </div>
      <div className="frontier-plot" ref={ref}>
        {width > 0 && (
          <svg width={width} height={height} aria-hidden="true">
            {yTicks.map((value, index) => <g key={value}><line x1={left} x2={width - right} y1={y(value)} y2={y(value)} className={index ? 'viz-grid' : 'viz-base'} /><text x={left - 8} y={y(value) + 4} textAnchor="end">{value}</text></g>)}
            {xTicks.map((value) => <text key={value} x={x(value)} y={height - 7} textAnchor="middle">{value}</text>)}
            <path d={line} className="flow-line" />
            {options.map((option, index) => <circle key={index} cx={x(option.moves.length)} cy={y(option.delay)} r="4" className="frontier-point" onClick={() => choose(index)} />)}
            <circle cx={x(moves.length)} cy={y(delay)} r="7" className="flow-dot" />
          </svg>
        )}
      </div>
      <RangeInput aria-label="Taşıma seçeneği" min={0} max={options.length - 1} value={step} disabled={options.length < 2} aria-valuetext={`${moves.length} taşıma, ${plan.beyond.after ? 'en az ' : ''}${delay} hafta gecikme`} onChange={(event) => choose(Number(event.target.value))} />
    </div>
  );
}

/** Hesabın sınırları: hesaba girmeyen işler ve sayılan haftalara sığmayan kuyruklar; sessizce atılmaz. */
export function limitsText({ problem, plan }) {
  if (!problem) return '';
  const { outside } = problem;
  const parts = [
    outside.undated && `${outside.undated} işin termini yok`,
    outside.later && `${outside.later} işin termini sekiz haftadan sonra`
  ].filter(Boolean);
  return [
    parts.length > 0 && `${parts.join(', ')}; bunlar hesaba girmez.`,
    outside.fixed > 0 && `${outside.fixed} iş başlamış, ortak ya da atama yetkinizin dışında; yerinde kalır.`,
    outside.scoped > 0 && `${outside.scoped} iş seçili kapsamın dışında; yerinde kalır.`,
    plan?.beyond.before > 0 && `${plan.beyond.before} kişinin işi ${QUEUE_WEEKS} haftaya sığmıyor; + işaretli gecikme en az o kadardır.`
  ].filter(Boolean).join(' ');
}

const lateCount = (queue) => queue.late.reduce((sum, value) => sum + value, 0);

/** Kişi satırı: üstte bugünkü, altta önerilen kuyruk; kırmızı, sırası gelene kadar gecikecek iştir. */
export function BalanceRows({ balance }) {
  const { plan, toggle } = balance;
  const max = Math.max(1, ...plan.rows.flatMap((row) => [row.before.dues.length, row.after.dues.length]));
  const at = (value) => `${(value / max) * 100}%`;
  return (
    <ul className="balance-rows">
      {plan.rows.map((row) => {
        const [now, next] = [row.before, row.after];
        const same = now.dues.length === next.dues.length && now.delay === next.delay;
        return (
          <li key={row.id}>
            <Avatar name={row.person.name} person={row.person} size="sm" />
            <span className="balance-name"><b>{row.person.name}</b><small>{row.known ? `Haftada ${decimal(row.pace)} iş` : 'Temposu bilinmiyor'}</small></span>
            <span className="balance-bars" role="img" aria-label={`${row.person.name}: bugün ${now.dues.length} iş, ${lateCount(now)} tanesi gecikir; öneriyle ${next.dues.length} iş, ${lateCount(next)} tanesi gecikir`}>
              {[['is-before', now], ['is-after', next]].map(([kind, queue]) => (
                <span key={kind} className={kind}><i style={{ width: at(queue.dues.length - lateCount(queue)) }} />{lateCount(queue) > 0 && <u style={{ width: at(lateCount(queue)) }} />}</span>
              ))}
            </span>
            <span className="balance-count"><b>{now.dues.length}{!same && <><Icons.ArrowRight size={11} aria-hidden="true" />{next.dues.length}</>} iş</b><small>{now.delay || next.delay ? `gecikme ${delayText(now.delay, now.overflow)}${same ? '' : ` → ${delayText(next.delay, next.overflow)}`} hafta` : 'gecikme yok'}</small></span>
            <button type="button" className="balance-pick" aria-pressed={row.receives} title={row.receives ? 'Yeni iş alabilir' : 'Yeni iş verilmiyor'} aria-label={`${row.person.name}: yeni iş alabilir`} onClick={() => toggle(row.id, !row.receives)}>{row.receives ? <Icons.UserPlus size={14} /> : <Icons.Close size={14} />}</button>
          </li>
        );
      })}
    </ul>
  );
}

const queueTime = ({ weeks, overflow }) => (overflow ? `${QUEUE_WEEKS} haftadan uzun sürede` : `${weeks} haftada`);

const Person = ({ person }) => <span className="move-person"><Avatar name={person.name} person={person} size="xs" />{person.name}</span>;

export function MoveList({ balance }) {
  const { openTask } = useHome();
  const { plan, quick, problem } = balance;
  const rows = new Map(plan.rows.map((row) => [row.id, row]));
  const [confirmation, setConfirmation] = useState(null);
  const [limit, setLimit] = useState(50);
  const ready = useMemo(() => moveReadiness(problem, plan.moves), [problem, plan.moves]);
  return (
    <div className="move-list">
      <ActionNotice notice={quick.notice} onDismiss={quick.dismiss} />
      {!plan.moves.length && <EmptyNote>{movesDeclined(balance) ? 'Taşıma seçilmedi.' : 'Taşınacak iş yok.'}</EmptyNote>}
      <ul>
        {plan.moves.slice(0, limit).map((move) => {
          const { job, from, to } = move;
          const [giver, taker] = [rows.get(from), rows.get(to)];
          const confirming = confirmation === move;
          const transfer = () => {
            setConfirmation(null);
            if (confirming) balance.assign(job.item.task, to, from);
          };
          return (
            <li key={job.id}>
              <button type="button" className="move-task" onClick={() => openTask(job.item.task)}><b>{job.item.task.task}</b><small>Termin {fmt(job.item.task.targetFinish)}</small></button>
              <span className="move-way"><Person person={giver.person} /><Icons.ArrowRight size={13} aria-label="kişisinden" /><Person person={taker.person} /></span>
              <small className="move-why">{giver.person.name} işlerini {queueTime(giver.before)}, {taker.person.name} {queueTime(taker.before)} bitiriyor{taker.projects.has(job.project) ? '; bu projede çalışmış' : ''}.</small>
              {ready(move) ? <span>
                <button type="button" className="btn sm" disabled={quick.busy || balance.busy} aria-label={`${job.item.task.task}: ${taker.person.name} kişisine ${confirming ? 'devri onayla' : 'devret'}`}
                  onClick={confirming ? transfer : () => setConfirmation(move)}>{confirming ? 'Devri onayla' : 'Devret'}</button>
                {confirming && <button type="button" className="btn sm" onClick={(event) => { event.currentTarget.previousElementSibling.focus(); setConfirmation(null); }}>Vazgeç</button>}
              </span> : <small>Önce listede üstündeki devirler yapılmalı; tek başına gecikmeyi azaltmıyor ya da kalan devirleri engelliyor.</small>}
            </li>
          );
        })}
      </ul>
      {limit < plan.moves.length && <button type="button" className="btn sm" onClick={() => setLimit(limit + 50)}>Daha fazla göster</button>}
    </div>
  );
}
