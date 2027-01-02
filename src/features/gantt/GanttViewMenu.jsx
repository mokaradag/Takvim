'use client';
import { useRef, useState } from 'react';
import { AnchoredPopover } from '../../components/AnchoredPopover.jsx';
import { DateInput } from '../../components/DateInput';
import { Icons } from '../../components/icons';
import { OptionIcon } from '../../components/Segmented.jsx';
import { Switch } from '../../components/Switch.jsx';
import { fmt, fmtISO } from '../../scheduling/dates';
import { MAX_GANTT_RANGE_DAYS, boundGanttRange } from '../../scheduling/metrics';

const LAYERS = [
  ['critical', 'Kritik yol', Icons.Critical, 'amber'],
  ['baseline', 'Baz plan', Icons.Baseline, 'violet'],
  ['due', 'Termin çizgisi', Icons.Flag, 'teal'],
  ['links', 'Bütün bağımlılıklar', Icons.Link, 'blue']
];

/** Aralık kutuları: yazılan tarih ancak “Uygula” ile çizelgeye geçer, uygulanan aralık kutulara geri yazılır. */
function RangeFields({ range, custom, onRange }) {
  const [start, setFrom] = useState(null);
  const from = start ?? fmtISO(range.start);
  const [finish, setTo] = useState(null);
  const to = finish ?? fmtISO(range.end);
  const [message, setMessage] = useState('');
  const fields = useRef(null);
  const apply = () => {
    const invalid = fields.current?.querySelector('input:invalid');
    if (invalid) { invalid.reportValidity(); return; }
    if (!from || !to) { setMessage('Başlangıç ve bitiş tarihlerini seçin.'); return; }
    if (from > to) { setMessage('Başlangıç tarihi bitiş tarihinden sonra olamaz.'); return; }
    const applied = boundGanttRange({ start: from, end: to });
    if (!applied) { setMessage('Geçerli bir tarih aralığı seçin.'); return; }
    setTo(fmtISO(applied.end));
    setMessage(applied.truncated
      ? `Görüntü aralığı en fazla ${MAX_GANTT_RANGE_DAYS} gün olabilir; bitiş ${fmt(applied.end, 'dd MMM yyyy')} tarihine kısaltıldı.` : '');
    onRange(applied);
  };
  const reset = () => {
    onRange(null);
    setFrom(null);
    setTo(null);
    setMessage('');
  };
  return (
    <>
      <div className="gantt-range" ref={fields}>
        <DateInput value={from} onChange={setFrom} allowEmpty={false} ariaLabel="Gantt görüntü başlangıç tarihi" />
        <DateInput value={to} onChange={setTo} allowEmpty={false} ariaLabel="Gantt görüntü bitiş tarihi" />
      </div>
      <div className="gantt-menu-actions">
        <button type="button" className="btn sm" onClick={apply}>Uygula</button>
        {custom && <button type="button" className="btn ghost sm" onClick={reset}>Otomatik aralık</button>}
      </div>
      {message && <p className="gantt-menu-note" role="alert">{message}</p>}
    </>
  );
}

/** Seyrek kullanılan seçimler kapalı durur; güncel hâli başlığında yazar. */
function Disclosure({ icon: Icon, tone, title, note, open, onToggle, children }) {
  return (
    <section>
      <button type="button" aria-expanded={open} onClick={onToggle}>
        <Icon size={16} className={`tone-${tone}`} aria-hidden="true" /><span>{title}</span>{note && <small>{note}</small>}<Icons.ChevronDown size={14} aria-hidden="true" />
      </button>
      {open && children}
    </section>
  );
}

const Legend = ({ mark, children }) => <li><span className={`gantt-sample is-${mark}`} aria-hidden="true"><i /></span>{children}</li>;

/** Çizelgenin görünüm seçimleri tek yerde; araç çubuğunda yalnızca sık kullanılanlar kalır. */
export function GanttViewMenu({
  anchor, onClose, groupings, grouping, onGrouping, levels, level, onLevel,
  show, onShow, options, columns, customized, onColumn, onResetColumns, range, custom, onRange, compact
}) {
  const [section, setSection] = useState(null);
  const disclosure = (id) => ({ open: section === id, onToggle: () => setSection(section === id ? null : id) });
  return (
    <AnchoredPopover anchor={anchor} align="end" label="Gantt görünümü" className="gantt-menu" onClose={onClose}>
      <h3>Gruplama</h3>
      <div className="seg" data-tour="gantt.gruplama" role="group" aria-label="Gruplama">
        {groupings.map(({ id, label, icon }) => <button key={id} type="button" className={grouping === id ? 'active' : ''} aria-pressed={grouping === id} onClick={() => onGrouping(id)}><OptionIcon name={icon} />{label}</button>)}
      </div>
      {levels > 1 && (
        <>
          <h3>Açık düzey</h3>
          <div className="seg" role="group" aria-label="Açık düzey">
            {Array.from({ length: levels }, (_, index) => index + 1).map((value) => (
              <button key={value} type="button" className={level === value ? 'active' : ''} aria-pressed={level === value} onClick={() => onLevel(value)}>{value}</button>
            ))}
            <button type="button" className={level === levels + 1 ? 'active' : ''} aria-pressed={level === levels + 1} onClick={() => onLevel(levels + 1)}><Icons.List size={14} aria-hidden="true" />Görevler</button>
          </div>
        </>
      )}
      <h3>Göster</h3>
      {LAYERS.map(([key, label, Icon, tone]) => (
        <div key={key} className="gantt-menu-row" data-tour="gantt.katman" data-tour-key={key}><Icon size={16} className={`tone-${tone}`} aria-hidden="true" /><span>{label}</span><Switch label={label} checked={show[key]} onChange={(value) => onShow(key, value)} /></div>
      ))}
      <div className="gantt-menu-more" data-tour="gantt.ayrinti">
        {!compact && (
          <Disclosure {...disclosure('sutunlar')} icon={Icons.Columns} tone="violet" title="Sütunlar" note={columns.length ? `${columns.length} açık` : 'Yalnız görev adı'}>
            <div className="gantt-menu-columns">
              {options.map((column) => (
                <label key={column.key}><input type="checkbox" checked={columns.includes(column.key)} onChange={() => onColumn(column.key)} />{column.title || column.label}</label>
              ))}
            </div>
            {customized && <div className="gantt-menu-actions"><button type="button" className="btn ghost sm" onClick={onResetColumns}>Açılış sütunlarına dön</button></div>}
          </Disclosure>
        )}
        <Disclosure {...disclosure('aralik')} icon={Icons.Calendar} tone="teal" title="Görüntü aralığı" note={custom ? 'Seçili tarihler' : 'Otomatik'}>
          <RangeFields range={range} custom={custom} onRange={onRange} />
        </Disclosure>
        <Disclosure {...disclosure('isaretler')} icon={Icons.Info} tone="blue" title="İşaretler">
          <ul className="gantt-legend">
            <Legend mark="todo">Yapılacak</Legend>
            <Legend mark="in_progress">Devam ediyor</Legend>
            <Legend mark="done">Tamamlandı</Legend>
            <Legend mark="late">Gecikme</Legend>
            <Legend mark="critical">Kritik yol</Legend>
            <Legend mark="baseline">Baz plan</Legend>
            <Legend mark="due">Termin</Legend>
            <Legend mark="point">Kilometre taşı</Legend>
          </ul>
        </Disclosure>
      </div>
    </AnchoredPopover>
  );
}
