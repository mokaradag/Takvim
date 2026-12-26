'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { FACT_LABELS, namedKey, OVERDUE_NAMES, TASK_STATUS_NAMES } from '../../../../domain/ai/answerLabels.js';
import { answerChartShare, answerChartValue } from '../../../../domain/ai/answerChart.js';
import { evidenceOrdinal } from '../../../../domain/ai/evidenceContract.js';

/** Yanıt grafiklerinin ortak parçaları: sözcükler, dizi renkleri, ölçü, klavye gezintisi ve ipucu gövdeleri. */

export const CHART_COPY = Object.freeze({
  tr: { rank: 'Sıra', share: 'Pay', total: 'Toplam', value: 'değer', values: 'değer', source: 'Kaynak', verified: 'Doğrulanmış Rota verisi', table: 'Değer tablosu', today: 'Bugün',
    across: 'Yatay', up: 'Dikey', size: 'Alan' },
  en: { rank: 'Rank', share: 'Share', total: 'Total', value: 'value', values: 'values', source: 'Source', verified: 'Verified Rota data', table: 'Value table', today: 'Today',
    across: 'Across', up: 'Up', size: 'Size' }
});

/**
 * Görev durumunu adlandıran dizi her grafikte aynı renktedir: geciken turuncu, biten yeşil, süren mavi, bekleyen gri.
 * Diğer diziler sıradaki boş rengi alır; sıraları değişse de durum rengini almazlar.
 */
const FIELD_TONES = Object.freeze({ overdue: 'late', done: 'done', completedTasks: 'done', inProgress: 'progress', todo: 'todo' });
const STATUS_TONES = Object.freeze({ done: 'done', in_progress: 'progress', todo: 'todo' });
const SLOTS = ['1', '2', '3', '4', '5', '6'];
/** Durum rengi ile aynı tonda olan sıra rengi, o durum varken dağıtılmaz. */
const SLOT_OF_TONE = { progress: '1', done: '2' };

/** Ad, sunucunun sözlüğündeki durum adlarından birinin kendisi değilse `null`. */
const statusTone = (label) => FIELD_TONES[namedKey(FACT_LABELS, label, Object.keys(FIELD_TONES))] ?? STATUS_TONES[namedKey(TASK_STATUS_NAMES, label)]
  ?? (OVERDUE_NAMES.includes(label) ? 'late' : null);

const DELAY_FIELDS = Object.freeze(['overdueDays', 'worstOverdueDays']);
/** Ölçü, sunucunun gecikme günü ölçülerinden biri mi? */
export const isDelay = (label) => namedKey(FACT_LABELS, label, DELAY_FIELDS) !== null;

/** Dizilerin renk belirteçleri, dizi sırasıyla. */
export function seriesTones(labels, measures = true) {
  const tones = labels.map((label) => measures ? statusTone(label) : null);
  const free = SLOTS.filter((slot) => !tones.some((tone) => SLOT_OF_TONE[tone] === slot));
  let next = 0;
  return tones.map((tone) => {
    if (tone) return tone;
    const slot = free[next % free.length];
    next += 1;
    return slot;
  });
}

export const toneClass = (tone) => `assistant-chart-series-${tone}`;
/** İpucunun vurgu çizgisi diziyle aynı belirteçtir. */
export const toneColor = (tone) => `var(--series-${tone})`;

export const sourceNumbers = (evidence) => evidence.map(evidenceOrdinal).join(', ');

export function Swatch({ tone = '1', dashed = false }) {
  return <span className={`assistant-chart-swatch ${toneClass(tone)}${dashed ? ' is-dashed' : ''}`} aria-hidden="true" />;
}

/** Çizimin üstündeki dizi adları; aynı adlar satırların erişilebilir adında da vardır. */
export function SeriesLegend({ names, tones, dashed = null }) {
  return (
    <ul className="assistant-chart-series-legend" aria-hidden="true">
      {names.map((name, index) => <li key={name}><Swatch tone={tones[index]} dashed={dashed === index} /><span>{name}</span></li>)}
    </ul>
  );
}

/** Çizimin ölçüldüğü genişlik: metin ve çizgi kalınlığı kapsayıcıyla ölçeklenmez. Ölçüm yoksa (test, sunucu) varsayılan kalır. */
export function useWidth(fallback) {
  const ref = useRef(null);
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    const node = ref.current;
    if (!node || typeof ResizeObserver === 'undefined') return undefined;
    const apply = () => setWidth((current) => Math.round(node.clientWidth) || current);
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

/** Metnin yaklaşık genişliği (12 px, tablo rakamları); yer ayırmak içindir, ölçüm değildir. */
export const textWidth = (text) => String(text).length * 6.8;
export const clip = (text, width) => (textWidth(text) <= width + 1 ? text : `${[...text].slice(0, Math.max(1, Math.floor(width / 6.8) - 1)).join('')}…`);

/** Aynı başlıklı satırlarda doğrulanmış değerler, özdeş satırlarda tekrar sırası ayırt edicidir. */
export function chartRowKeys(items) {
  const seen = new Map();
  return items.map((item) => {
    const key = [item.label, item.values, item.value, item.start, item.date].map((part) => String(part ?? '')).join('\u0001');
    const occurrence = seen.get(key) || 0;
    seen.set(key, occurrence + 1);
    return `${key}\u0001${occurrence}`;
  });
}

const STEPS = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };

/** Basılan tuşun götürdüğü satır; gezinme tuşu değilse `null`. */
function targetRow(event, index, count) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return null;
  if (event.key === 'Home') return 0;
  if (event.key === 'End') return count - 1;
  const step = STEPS[event.key];
  return step ? Math.max(0, Math.min(count - 1, index + step)) : null;
}

/** Satırlar arasında ok tuşlarıyla gezinme: liste tek sekme durağıdır. */
export function useRovingFocus(items) {
  const keys = useMemo(() => chartRowKeys(items), [items]);
  const [selected, select] = useState(null);
  const active = Math.max(0, keys.indexOf(selected));
  const setActive = (index) => select(keys[index]);
  const refs = useRef([]);
  const move = (event, index) => {
    const target = targetRow(event, index, items.length);
    if (target === null) return;
    event.preventDefault();
    setActive(target);
    const node = refs.current[target];
    node?.focus();
    node?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  };
  return { active, setActive, refs, move, keys };
}

/** Gezinilen satırın ortak öznitelikleri. */
export const rovingRow = (roving, index) => ({
  role: 'group',
  tabIndex: roving.active === index ? 0 : -1,
  onFocus: () => roving.setActive(index),
  onKeyDown: (event) => roving.move(event, index)
});

/** Değerin büyükten küçüğe sırası (eşit değerler aynı sırayı alır). */
const rankOf = (items, value) => 1 + items.filter((other) => other.value > value).length;

function TipFoot({ spec, copy }) {
  return <div className="rt-foot">{`${copy.source} ${sourceNumbers(spec.evidence)} · ${copy.verified}`}</div>;
}

/**
 * Zengin ipucunun gövdesi: değer, halkada toplamdaki pay, çubukta sıra; küçük çubuk grafikteki oranın aynısıdır
 * (halkada pay, çubukta en büyük değere oran) ve kaynak notu.
 */
export function ValueTip({ spec, item, ratio, copy }) {
  const share = spec.type === 'donut' || spec.type === 'pie';
  return (
    <>
      <div className="rt-row"><span className="rt-label">{spec.title}</span><span className="rt-val">{answerChartValue(item.value, spec.unit, spec.locale)}</span></div>
      <div className="rt-row"><span className="rt-label">{share ? copy.share : copy.rank}</span><span className="rt-val">{share ? answerChartShare(ratio, spec.locale) : `${rankOf(spec.items, item.value)} / ${spec.items.length}`}</span></div>
      <div className="rt-bar"><div style={{ width: `${Math.max(0, Math.min(1, ratio)) * 100}%` }} /></div>
      <TipFoot spec={spec} copy={copy} />
    </>
  );
}

/** Çok dizili satırın ipucu: her dizi kendi rengi, adı ve değeriyle. */
export function SeriesTip({ spec, tones, values, total = null, copy }) {
  return (
    <>
      {spec.series.map((name, index) => (
        <div key={name} className="rt-row"><span className="rt-label"><Swatch tone={tones[index]} /> {name}</span><span className="rt-val">{values[index]}</span></div>
      ))}
      {total && <div className="rt-row is-total"><span className="rt-label">{copy.total}</span><span className="rt-val">{total}</span></div>}
      <TipFoot spec={spec} copy={copy} />
    </>
  );
}
