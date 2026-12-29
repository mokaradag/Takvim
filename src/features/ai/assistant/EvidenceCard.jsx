'use client';
import { createContext, useContext } from 'react';
import { StatusIcon } from '../../../components/ui';
import { Icons } from '../../../components/icons';
import { HoverListCard } from '../../../components/ui-extras';
import { evidenceCardsExpired } from '../../../domain/ai/evidenceCards.js';
import { projectColorVar } from '../../../lib/colors';
import { fmt } from '../../../scheduling/dates';
import { evidenceTime } from './assistantPresentation.js';
import { CardTitle } from './CardTitle.jsx';
import { CardPerson } from './yanitKisileri.jsx';

/**
 * Bilgin etkileşimli kanıt kartı (ICE-1, ICE-2, ICE-3).
 *
 * Kart türleri: görev koleksiyonu ve tekil görev; tekil kişi/proje/örgüt birimi ve bunların koleksiyonları; doğrulanmış hesap
 * (pay, payda, işlem, sonuç) ve karşılaştırma (iki değer ve fark). Bütün metinler ve sayılar sunucunun doğrulanmış, yetkili ve
 * geçici tanımlayıcısındandır; tarayıcı hiçbir değeri yeniden hesaplamaz ve yeni sayı yazmaz.
 *
 * ICE-3 grafikleri yalnızca tanımlayıcının yapısal sayılarından çizilir ve hiçbir zaman tek bilgi kaynağı değildir: her çubuğun
 * yanında etiketi ve doğrulanmış sayısı metin olarak yazılır, çubuklar yardımcı teknolojiden gizlenir. Orantı sıfır tabanlıdır;
 * kısmi önizlemede bileşim gösterilmez (sunucu da göndermez). Renk anlamı tek başına taşımaz: etiket, sayı ve simge birlikte kullanılır.
 *
 * Değerler kanıtın üretildiği andaki değerlerdir (durum, gecikme, termin); canlı görev verisiyle değiştirilmez. Görev ayrıntısı
 * mevcut `openTask(görevKimliği)` sözleşmesiyle açılır; olağan görev erişim kuralları orada uygulanır.
 */

/** Kabuğun görev açma eylemi (AssistantShell sağlar). Sağlanmazsa satırlar yalnızca bilgi gösterir. */
export const EvidenceCardActionsContext = createContext({ openTask: null });

const TONES = Object.freeze({
  overdue: { accent: 'var(--status-overdue)', icon: Icons.Alert },
  done: { accent: 'var(--status-done)', icon: Icons.Check },
  progress: { accent: 'var(--status-progress)', icon: Icons.Clock },
  due: { accent: 'var(--c-amber, var(--status-progress))', icon: Icons.Calendar },
  unassigned: { accent: 'var(--text-muted)', icon: Icons.Users },
  neutral: { accent: 'var(--accent)', icon: Icons.Layers }
});

/** Kart türünün üst etiketi (başlığın üstündeki küçük sınıf adı). */
const KIND_LABELS = Object.freeze({
  tasks: 'Görev kanıtı', task: 'Görev', person: 'Kişi', project: 'Proje', unit: 'Örgüt birimi',
  people: 'Kişiler', projects: 'Projeler', units: 'Örgüt birimleri', calc: 'Doğrulanmış hesap', compare: 'Karşılaştırma'
});

const formatCount = (value, locale) => new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'tr-TR').format(value);
/** Sıfır tabanlı orantı (0–1); geçersiz değerde 0. */
const ratio = (value, max) => (Number.isFinite(value) && Number.isFinite(max) && max > 0 ? Math.max(0, Math.min(1, value / max)) : 0);
/** Çubuk genişliği: sıfır olmayan değer en az görünür bir çizgi alır; sıfır değer boş kalır (yanıltıcı sıfır çubuğu yoktur). */
const barWidth = (value, max) => {
  const share = ratio(value, max);
  return share === 0 ? '0%' : `max(3px, ${(share * 100).toFixed(3)}%)`;
};

/** Kanıttaki durumun rozeti (Özet'in `status-pill` sınıflarıyla; bugünün tarihiyle yeniden hesaplanmaz). */
export function evidenceStatus(item) {
  if (item.status === 'done') return { id: 'done', label: 'Tamamlandı' };
  if (item.overdue) return { id: 'overdue', label: 'Geciken' };
  if (item.status === 'in_progress') return { id: 'in_progress', label: 'Devam ediyor' };
  return { id: 'todo', label: 'Yapılacak' };
}

function EvidenceStatusPill({ item }) {
  const { id, label } = evidenceStatus(item);
  return <span className={`status-pill ice-status-pill status-${id}`}><StatusIcon id={id} size={12} />{label}</span>;
}

function assigneeLabels(item, preview = false) {
  const names = preview ? item.assignees.slice(0, 2) : item.assignees;
  const omitted = item.assignees.length - names.length;
  const unresolved = item.unresolvedAssignees || Number(item.assignment === 'unresolved');
  return [
    names.join(', '),
    item.assigneesClipped ? 'Diğer görünür adlar listelenmiyor' : omitted > 0 ? `+${omitted}` : null,
    item.hiddenAssignees > 0 ? `${item.hiddenAssignees} sorumlu gösterilemiyor` : null,
    unresolved > 0 ? `${unresolved} sorumlunun dizin kaydı çözülemedi` : null,
    item.assignment === 'unassigned' ? 'Sorumlusuz' : null,
    item.assignment === 'undisclosed' && !item.hiddenAssignees ? 'Sorumlu bilgisi gösterilemiyor' : null
  ].filter(Boolean);
}

/** Satırın ikincil bilgisi: proje ve sorumlular (tarih sağ sütundadır). */
export function evidenceItemMeta(item) {
  return [item.project, ...assigneeLabels(item, true)].filter(Boolean).join(' · ');
}

/** Satırın sağ ucu: gecikme ya da tamamlanma (yalnızca kanıtta varsa); yoksa durum rozeti çizilir. */
export function evidenceItemTail(item) {
  if (item.overdue && item.overdueDays != null) return { text: `${item.overdueDays} gün gecikmiş`, tone: 'overdue' };
  if (item.status === 'done' && item.finished) return { text: `${fmt(item.finished)} tamamlandı`, tone: 'done' };
  return null;
}

/** Sağ sütunun ikinci satırı: termin (tamamlanmış görevde tamamlanma tarihi zaten ilk satırdadır). */
function evidenceItemDate(item) {
  if (item.status === 'done' && item.finished) return item.due && item.due !== item.finished ? `Termin ${fmt(item.due)}` : null;
  return item.due ? `Termin ${fmt(item.due)}` : 'Terminsiz';
}

function TaskRow({ item, onOpen, close }) {
  const tail = evidenceItemTail(item);
  const date = evidenceItemDate(item);
  const meta = evidenceItemMeta(item);
  const label = [`${item.title} görevini aç`, meta, tail?.text || evidenceStatus(item).label, date].filter(Boolean).join(' · ');
  const body = (
    <>
      <span className="rli-bar" style={{ background: item.project ? projectColorVar(item.project) : 'var(--border-strong)' }} />
      <span className="rli-main">
        <span className="rli-name" title={item.title}>{item.title}</span>
        <span className="rli-meta" title={meta}>{meta}</span>
      </span>
      <span className="ice-row-side">
        {tail ? <span className={`ice-row-tail is-${tail.tone}`}>{tail.text}</span> : <EvidenceStatusPill item={item} />}
        {date && <span className="ice-row-date">{date}</span>}
      </span>
      {onOpen && <Icons.ChevronRight size={13} className="ice-row-chevron" aria-hidden="true" />}
    </>
  );
  if (!onOpen) return <div className="rt-list-item ice-row is-static">{body}</div>;
  return (
    <button type="button" className="rt-list-item ice-row" onClick={() => { close(); onOpen(item.id); }} aria-label={label}>
      {body}
    </button>
  );
}

/** Kartın ana sayısı: değer, birim ve (varsa) sağda kısa bağlam. */
function Hero({ value, unit, aside = null, tone = null }) {
  return (
    <div className={`ice-hero${tone ? ` is-${tone}` : ''}`}>
      <span className="ice-hero-value">{value}</span>
      {unit && <span className="ice-hero-unit">{unit}</span>}
      {aside && <span className="ice-hero-aside">{aside}</span>}
    </div>
  );
}

/**
 * Görev koleksiyonunun durum bileşimi (yalnızca bütün nüfus gösterildiğinde; sunucunun doğrulanmış sayıları). Şerit yardımcı
 * teknolojiden gizlidir; açıklama satırı etiketleri ve sayıları metin olarak taşır.
 */
function StatusComposition({ card }) {
  const { breakdown, total } = card;
  // Tek görevin bileşimi satırın kendi durum rozetinden fazlasını söylemez: şerit yalnızca karşılaştırma varken çizilir.
  if (!breakdown || total < 2) return null;
  const segments = [
    { key: 'done', label: 'Tamamlandı', value: breakdown.done },
    { key: 'progress', label: 'Devam ediyor', value: breakdown.inProgress },
    { key: 'todo', label: 'Yapılacak', value: breakdown.todo }
  ].filter((segment) => segment.value > 0);
  const overdue = breakdown.overdue > 0 && card.tone !== 'overdue';
  // Tek durumlu nüfusun şeridi başlığın söylediğini yineler (ör. tamamlanan işlerin hepsi tamamlanmıştır): durum şeridi yalnızca
  // en az iki durum varken, gecikme satırı yalnızca gecikme bilgisi kartın tonundan çıkmıyorsa çizilir.
  const mixed = segments.length > 1;
  if (!mixed && !overdue) return null;
  return (
    <div className="ice-compose">
      {mixed && (
        <div className="ice-compose-track" aria-hidden="true">
          {segments.map((segment) => <span key={segment.key} className={`ice-compose-seg is-${segment.key}`} style={{ flexGrow: segment.value }} />)}
        </div>
      )}
      {overdue && (
        <div className="ice-compose-overdue" aria-hidden="true">
          <span style={{ width: barWidth(breakdown.overdue, total) }} />
        </div>
      )}
      <ul className="ice-legend">
        {(mixed ? segments : []).map((segment) => (
          <li key={segment.key}><span className={`ice-legend-dot is-${segment.key}`} aria-hidden="true" />{segment.label}<b>{formatCount(segment.value, card.locale)}</b></li>
        ))}
        {overdue && <li className="is-overdue"><Icons.Alert size={10} aria-hidden="true" />Gecikmiş<b>{formatCount(breakdown.overdue, card.locale)}</b></li>}
      </ul>
    </div>
  );
}

/** Görev kartının sorumluları: ad, görev sayısı ve (liste tamsa) kartın görevlerine oranı gösteren ince çubuk. */
function PeopleSection({ card }) {
  const unresolved = card.items.filter((item) => item.unresolvedAssignees || item.assignment === 'unresolved').length;
  const hasChips = Boolean(card.people.length || card.unassigned || card.undisclosed || unresolved);
  const partial = card.peopleClipped || card.items.some((item) => item.hiddenAssignees || item.unresolvedAssignees
    || item.assignment === 'undisclosed' || item.assignment === 'unresolved' || (!card.people.length && item.assigneesClipped));
  if (!hasChips && !partial) return null;
  // Çubuk yalnızca kişi listesi ve görev nüfusu tamsa ve karşılaştırılacak en az iki kişi varsa çizilir; kısmi önizlemede sayı
  // "en az" değerdir.
  const exact = !partial && card.items.length === card.total && card.people.length > 1;
  return (
    <div className="ice-people">
      <div className="ice-section-label">
        <Icons.Users size={11} aria-hidden="true" />
        <span>{card.people.length > 0 ? `Sorumlular · ${card.people.length} kişi` : 'Sorumlu'}</span>
        {card.items.length < card.total && <span className="ice-section-hint">gösterilen görevlerde</span>}
      </div>
      {partial && <p className="ice-section-hint">Kişi listesi kısmi önizlemedir.{card.people.length > 0 ? ' Kişi başına görev sayısı en az değeri gösterir.' : ''}</p>}
      {hasChips && <ul className={`ice-chips${card.people.length > 6 ? ' is-long' : ''}`} tabIndex={0} aria-label="Sorumlular">
        {card.people.map((person, index) => (
          <li key={`${person.name}-${index}`} className="ice-chip" title={`${person.name} · ${partial ? 'en az ' : ''}${person.tasks} görev`}>
            {/* Fotoğraf hemen yanındaki adın görsel tekrarıdır: yardımcı teknolojiye ikinci kez okunmaz. */}
            <span className="ice-chip-avatar" aria-hidden="true"><CardPerson label={person.name} /></span>
            <span className="ice-chip-name">{person.name}</span>
            {exact && <span className="ice-chip-bar" aria-hidden="true"><span style={{ width: barWidth(person.tasks, card.total) }} /></span>}
            <span className="ice-chip-count">{partial ? '≥' : ''}{person.tasks}</span>
          </li>
        ))}
        {card.unassigned > 0 && <li className="ice-chip is-muted"><span className="ice-chip-name">Sorumlusuz</span><span className="ice-chip-count">{card.unassigned}</span></li>}
        {unresolved > 0 && <li className="ice-chip is-muted"><span className="ice-chip-name">Dizin kaydı çözülemeyen sorumlusu olan görev</span><span className="ice-chip-count">{unresolved}</span></li>}
        {card.undisclosed > 0 && <li className="ice-chip is-muted"><span className="ice-chip-name">Sorumlu bilgisi gösterilemiyor</span><span className="ice-chip-count">{card.undisclosed}</span></li>}
      </ul>}
    </div>
  );
}

/** Kısmi önizleme ve kapsam uyarıları (kartın gövdesinde, içerikle birlikte okunur). */
function Notices({ card, preview = true }) {
  const items = card.items || [];
  return (
    <>
      {preview && items.length > 0 && items.length < card.total && (
        <p className="ice-notice"><Icons.Info size={12} aria-hidden="true" /><span>Kanıt sınırı nedeniyle {card.total} görevin tamamı değil, {items.length} görev gösteriliyor.</span></p>
      )}
      {card.scopePartial && (
        <p className="ice-notice is-quiet"><Icons.Shield size={12} aria-hidden="true" /><span>Yalnızca görüntüleme yetkiniz bulunan kayıtlar.</span></p>
      )}
    </>
  );
}

/** Kartın alt şeridi: kaynağın doğrulanmış Rota verisi olduğu ve değerlerin yanıt anına ait olduğu (Türkiye saati). */
function Provenance({ card }) {
  const time = evidenceTime(card.generatedAt);
  return (
    <p className="ice-foot">
      <Icons.Database size={11} aria-hidden="true" />
      <span className="ice-foot-source">Doğrulanmış Rota verisi</span>
      {time && <span className="ice-foot-time">Veri zamanı: {time} · yanıt anındaki değerler</span>}
    </p>
  );
}

function CollectionSummary({ card }) {
  const partial = card.items.length < card.total;
  return (
    <>
      <Hero value={formatCount(card.total, card.locale)} unit="görev" tone={card.tone}
        aside={partial ? `${formatCount(card.items.length, card.locale)} gösteriliyor` : null} />
      <StatusComposition card={card} />
      <PeopleSection card={card} />
      <Notices card={card} />
    </>
  );
}

function TaskSummary({ card }) {
  const [item] = card.items;
  const tail = evidenceItemTail(item);
  const people = assigneeLabels(item).join(' · ');
  return (
    <>
      <dl className="ice-facts">
        {item.project && <div><dt>Proje</dt><dd>{item.project}</dd></div>}
        <div><dt>Durum</dt><dd><EvidenceStatusPill item={item} /></dd></div>
        <div><dt>Sorumlu</dt><dd>{people}</dd></div>
        <div><dt>Termin</dt><dd className="ice-num">{item.due ? fmt(item.due, 'dd MMM yyyy') : 'Terminsiz'}</dd></div>
        {tail && <div><dt>{tail.tone === 'overdue' ? 'Gecikme' : 'Tamamlanma'}</dt><dd className={`ice-num is-${tail.tone}`}>{tail.tone === 'overdue' ? `${item.overdueDays} gün` : fmt(item.finished, 'dd MMM yyyy')}</dd></div>}
        {item.progress != null && (
          <div><dt>İlerleme</dt><dd className="ice-progress" aria-label={`İlerleme yüzde ${item.progress}`}>
            <span className="rt-bar"><span style={{ width: `${item.progress}%` }} /></span>
            <span className="ice-num">%{item.progress}</span>
          </dd></div>
        )}
      </dl>
      <Notices card={card} />
    </>
  );
}

/** Doğrulanmış ölçü satırları (etiket – değer). */
function MetricList({ metrics }) {
  return (
    <dl className="ice-facts is-metrics">
      {metrics.map((metric, index) => <div key={`${metric.label}-${index}`}><dt>{metric.label}</dt><dd className="ice-num">{metric.value}</dd></div>)}
    </dl>
  );
}

/**
 * Tekil varlığın bileşen çubukları: taban ölçü ana sayıdır; her parça tabanın doğrulanmış alt kümesidir ve çubuğu tabana
 * oranlanır (sunucunun `share` tanımı). Etiket ve sayı her satırda metin olarak yazılır.
 */
function ShareBars({ card }) {
  const { share, metrics } = card;
  const base = metrics[share.base];
  const listed = new Set([share.base, ...share.parts]);
  const rest = metrics.filter((_, index) => !listed.has(index));
  return (
    <>
      <Hero value={base.value} unit={base.label.toLocaleLowerCase(card.locale === 'en' ? 'en-US' : 'tr-TR')} />
      <ul className="ice-bars">
        {share.parts.map((index, position) => {
          const metric = metrics[index];
          return (
            <li key={index} className={`is-${share.tones[position]}`}>
              <span className="ice-bar-label">{metric.label}</span>
              <span className="ice-bar-track" aria-hidden="true"><span style={{ width: barWidth(metric.n, base.n) }} /></span>
              <span className="ice-bar-value">{metric.value}</span>
            </li>
          );
        })}
      </ul>
      {rest.length > 0 && <MetricList metrics={rest} />}
    </>
  );
}

const ENTITY_ICONS = Object.freeze({ project: Icons.Briefcase, unit: Icons.Hierarchy, people: Icons.Users, projects: Icons.Briefcase, units: Icons.Hierarchy });
const COLLECTION_NOUNS = Object.freeze({ people: 'kişi', projects: 'proje', units: 'birim' });

/** Tekil kişi/proje/birim: bileşen çubukları (yoksa ölçü listesi); görev önizlemesi aşağıdaki listede. */
function EntitySummary({ card }) {
  return (
    <>
      {card.share ? <ShareBars card={card} /> : <MetricList metrics={card.metrics} />}
      <Notices card={card} />
    </>
  );
}

/**
 * Varlık koleksiyonu: kaç varlık olduğu ve her birinin doğrulanmış sayıları. İlk sayı sütunu, gösterilen satırlar içinde sıfır
 * tabanlı ince bir çubukla karşılaştırılır (yeni sayı yazılmaz; çubuk yardımcı teknolojiden gizlidir).
 */
function CollectionTable({ card }) {
  const noun = COLLECTION_NOUNS[card.kind] || 'kayıt';
  const lead = Math.max(0, ...card.rows.map((row) => row.values[0] ?? 0));
  return (
    <>
      <Hero value={formatCount(card.total, card.locale)} unit={noun} aside={card.rows.length < card.total ? `${formatCount(card.rows.length, card.locale)} gösteriliyor` : null} />
      <div className="ice-table-wrap" role="region" tabIndex={0} aria-label={card.title}>
        <table className="ice-table">
          <thead><tr><th scope="col">{noun === 'kişi' ? 'Kişi' : noun === 'proje' ? 'Proje' : 'Birim'}</th>{card.columns.map((label) => <th key={label} scope="col">{label}</th>)}</tr></thead>
          <tbody>
            {card.rows.map((row, index) => (
              <tr key={`${row.name}-${index}`}>
                <th scope="row" title={row.name}>{card.kind === 'people' ? <span className="answer-person"><span className="answer-person-mark" aria-hidden="true"><CardPerson label={row.name} /></span>{row.name}</span> : row.name}</th>
                {row.values.map((value, position) => (
                  <td key={card.columns[position]} className={position === 0 ? 'is-lead' : undefined}>
                    {position === 0 && lead > 0 && value != null && <span className="ice-cell-bar" aria-hidden="true"><span style={{ width: barWidth(value, lead) }} /></span>}
                    <span className="ice-cell-value">{value == null ? '—' : formatCount(value, card.locale)}</span>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {card.rows.length < card.total && <p className="ice-notice"><Icons.Info size={12} aria-hidden="true" /><span>{card.total} {noun} kaydının {card.rows.length} tanesi gösteriliyor.</span></p>}
      <Notices card={card} preview={false} />
    </>
  );
}

/** Hesap: payın paydaya oranı tek bir şeritte (sonuçla aynı oran; sunucunun doğrulanmış işlenenleri). */
function RatioBar({ numerator, denominator }) {
  return (
    <div className="ice-ratio">
      <div className="ice-ratio-track" aria-hidden="true"><span style={{ width: barWidth(numerator.n, denominator.n) }} /></div>
      <div className="ice-ratio-legend">
        <span><b>{numerator.value}</b> {numerator.label}</span>
        <span><b>{denominator.value}</b> {denominator.label}</span>
      </div>
    </div>
  );
}

/** Karşılaştırma: iki değer ortak sıfır tabanlı ölçekte; fark yönü simge ve metinle (renk tek başına değildir). */
function CompareBars({ card }) {
  const values = card.metrics.map((metric) => metric.n);
  const max = Math.max(...values);
  return (
    <ul className="ice-bars is-compare">
      {card.metrics.map((metric, index) => (
        <li key={`${metric.label}-${index}`} className={index === card.metrics.length - 1 ? 'is-current' : 'is-previous'}>
          <span className="ice-bar-label">{metric.label}</span>
          <span className="ice-bar-track" aria-hidden="true"><span style={{ width: barWidth(metric.n, max) }} /></span>
          <span className="ice-bar-value">{metric.value}</span>
        </li>
      ))}
    </ul>
  );
}

/** Hesap ve karşılaştırma: sonuç, grafik, işlenenler ve işlem (yeniden hesaplanmaz; sunucunun doğrulanmış metni). */
function FactSummary({ card }) {
  const compare = card.kind === 'compare';
  const values = card.metrics.map((metric) => metric.n);
  const direction = compare && values.every((value) => value != null) ? Math.sign(values.at(-1) - values[0]) : 0;
  const DirectionIcon = direction > 0 ? Icons.ArrowUp : direction < 0 ? Icons.ArrowDown : null;
  const [numerator, denominator, ...otherMetrics] = card.metrics;
  const charted = compare ? values.every((value) => value != null)
    : numerator.n != null && denominator.n > 0 && numerator.n <= denominator.n;
  return (
    <>
      <div className="ice-hero is-fact">
        {DirectionIcon && <DirectionIcon size={16} className="ice-hero-icon" aria-hidden="true" />}
        <span className="ice-hero-value">{card.result}</span>
      </div>
      {!charted ? <MetricList metrics={card.metrics} /> : compare
        ? <CompareBars card={card} /> : <>
          <RatioBar numerator={numerator} denominator={denominator} />
          {otherMetrics.length > 0 && <MetricList metrics={otherMetrics} />}
        </>}
      {card.formula && <p className="ice-formula"><span className="ice-section-label">{compare ? 'Değişim' : 'Hesaplama'}</span><span className="ice-formula-text">{card.formula}</span></p>}
      {card.note && <p className="ice-section-hint ice-note">{card.note}</p>}
      <Notices card={card} preview={false} />
    </>
  );
}

const CARD_LABELS = Object.freeze({
  task: (card) => `${card.title}: görev kanıtı`, tasks: (card) => `${card.title}: ${card.total} görev`,
  person: (card) => `${card.title}: kişi kanıtı`, project: (card) => `${card.title}: proje kanıtı`, unit: (card) => `${card.title}: birim kanıtı`,
  people: (card) => `${card.title}: ${card.total} kişi`, projects: (card) => `${card.title}: ${card.total} proje`, units: (card) => `${card.title}: ${card.total} birim`,
  calc: (card) => `${card.title}: ${card.result}`, compare: (card) => `${card.title}: ${card.result}`
});

const HEAD_ICONS = Object.freeze({ ...ENTITY_ICONS, calc: Icons.Percent, compare: Icons.TrendUp });

/** Kartın işareti: kişide kişinin kendisi, ötekilerde türün simgesi. Başlık aynı bilgiyi yazdığı için gizlidir. */
function CardMark({ card, tone }) {
  if (card.kind === 'person') return <CardPerson label={card.title} />;
  const Glyph = HEAD_ICONS[card.kind] || tone.icon;
  return <Glyph size={15} />;
}

/**
 * Doğrulanmış olgunun etkileşimli tetikleyicisi. Metin değişmez; yalnızca ince noktalı alt çizgiyle ayırt edilir. Süresi
 * dolan kart açılmaz ve ifade sade metne döner.
 */
export function EvidenceReference({ card, receivedAt, expiresAt, focusFallbackRef, text, children }) {
  const { openTask } = useContext(EvidenceCardActionsContext);
  const canOpen = () => !evidenceCardsExpired(receivedAt, Date.now(), expiresAt);
  if (!card || !canOpen()) return children;
  const openFreshTask = openTask ? (id) => { if (canOpen()) openTask(id); } : null;
  const tone = TONES[card.tone] || TONES.neutral;
  const single = card.kind === 'task';
  const entity = ['person', 'project', 'unit'].includes(card.kind);
  const collection = ['people', 'projects', 'units'].includes(card.kind);
  const fact = card.kind === 'calc' || card.kind === 'compare';
  const label = (CARD_LABELS[card.kind] || CARD_LABELS.tasks)(card);
  const items = card.items || [];
  const summary = single ? <TaskSummary card={card} /> : entity ? <EntitySummary card={card} /> : collection ? <CollectionTable card={card} />
    : fact ? <FactSummary card={card} /> : <CollectionSummary card={card} />;
  return (
    <HoverListCard
      title={<CardTitle mark={<CardMark card={card} tone={tone} />} tone={`is-${card.kind} is-tone-${card.tone}`} eyebrow={KIND_LABELS[card.kind] || 'Kanıt'} title={card.title} />}
      accent={tone.accent}
      items={items}
      listLabel={entity ? card.listLabel || 'Görevler' : 'Görevler'}
      listHint={openTask && items.length ? 'Açmak için tıklayın' : null}
      hideListHead={single}
      hideList={collection || fact || (entity && !items.length)}
      summary={summary}
      footer={<Provenance card={card} />}
      renderItem={(item, index, close) => (single
        ? (openTask ? (
          <button key={item.id} type="button" className="rt-list-item ice-open" onClick={() => { close(); openFreshTask(item.id); }}>
            <span>Görev ayrıntısını aç</span><Icons.ChevronRight size={13} aria-hidden="true" />
          </button>
        ) : null)
        : <TaskRow key={item.id} item={item} onOpen={openFreshTask} close={close} />)}
      wrapperClass={`ice-ref is-${card.tone}`}
      wrapperStyle={{ display: 'inline' }}
      cardClass={`ice-card is-kind-${card.kind}${single || fact ? ' is-single' : ''}${collection ? ' is-table' : ''}`}
      cardLabel={label}
      scrollLabel={collection ? `${card.title} tablosu ve kapsamı` : `${card.title} kanıt içeriği`}
      triggerLabel={`${text} — ${label}. Kayıtları göster`}
      manageFocus
      closable
      focusFallbackRef={focusFallbackRef}
      closeOnScroll
      canOpen={canOpen}
    >
      {children}
    </HoverListCard>
  );
}
