'use client';
import { useMemo, useState } from 'react';
import { Icons } from '../../../components/icons';
import { Segmented } from '../../../components/Segmented.jsx';
import { PriorityIcon, StatusIcon } from '../../../components/ui';
import { chartBody } from './AnswerChart.jsx';
import { renderInline } from './AssistantInline.jsx';
import { toneClass } from './grafik/ortak.jsx';
import { inlineText } from './assistantMarkdown.js';
import { PeopleNames, PersonMark, useNamedPeople } from './yanitKisileri.jsx';
import { opensWithChart, priorityId, readAnswerTable, rowLabels, sourceIds, statusId, tableForms } from './yanitTablosu.js';

/**
 * Kanıtlı yanıtın tablosu tek bir sayfadır: üstte ölçüt ve görünüm seçimi, isteğe göre grafik, her zaman tablo, altta
 * kaynak. Hücreler anlamlarıyla çizilir (durum simgesi, kişi, gecikme süresi, oran); değer ve metin sunucunun yazdığıdır.
 */

const FORMS = Object.freeze({
  cubuk: ['Çubuk', Icons.BarRows],
  sutun: ['Sütun', Icons.ColumnChart],
  cizgi: ['Çizgi', Icons.TrendUp],
  nokta: ['Nokta', Icons.Points],
  isi: ['Isı', Icons.HeatGrid],
  takvim: ['Takvim', Icons.Calendar],
  zaman: ['Süre', Icons.Gantt]
});
const TABLE_ONLY = 'tablo';
const RIGHT_ALIGNED = ['count', 'late', 'percent'];
/** Adları kişi olabilen satırlar; görev, proje ve dönem adları rehberde aranmaz. */
const PEOPLE_ROWS = new Set(['person', 'group', 'other']);
const ROW_WORD = Object.freeze({ tr: 'satır', en: 'rows' });

/** Kart ya da kaynak bağlanan hücre kendi düğümleriyle, düz metin hücresi anlamıyla çizilir. */
const isPlain = (nodes) => nodes.every((node) => node.type === 'text');

/**
 * Bir bölümün satır içi çizicisi. Sayaç çizicinindir: bileşen onu kendi çiziminde kurar, yeniden çizim kalın düğümlerin
 * sırasını kaydırmaz.
 */
function inlineDrawer({ evidenceIds, bindings }, start) {
  const bound = bindings ? { ...bindings, counter: { next: start } } : null;
  return (nodes, key) => renderInline(nodes, key, evidenceIds, bound);
}

function NameCell({ row }) {
  return (
    <span className="answer-name">
      <span className="answer-name-main">{row.name}</span>
      {row.detail && <><span className="sr-only"> · </span><span className="answer-name-detail">{row.detail}</span></>}
    </span>
  );
}

/** Kişi satırının adı fotoğrafıyla başlar; `people` satırlarda kişi yoksa `null`dır. */
function RowName({ people, label, name, children }) {
  return people ? <span className="answer-person"><PersonMark name={name} found={people.get(label)} />{children}</span> : children;
}

/** Sayının yanındaki ince çubuk, sütunun en büyük değerine (oranda %100’e) göredir. */
function MeterCell({ text, ratio, late = false }) {
  return (
    <span className={`answer-meter ${toneClass(late ? 'late' : 'progress')}${late ? ' is-late' : ''}`}>
      <i aria-hidden="true"><b style={{ width: `${Math.min(1, ratio) * 100}%` }} /></i>
      <span>{text}</span>
    </span>
  );
}

function MarkedCell({ mark, text }) {
  return <span className="answer-marked">{mark}{text}</span>;
}

/** Sütunun türüne göre hücre; tanınmayan değer olduğu gibi yazılır. */
const CELLS = {
  people: ({ text, sources }) => <PeopleNames text={text} sources={sources} />,
  status: ({ text }) => (statusId(text) ? <MarkedCell mark={<StatusIcon id={statusId(text)} />} text={text} /> : text),
  priority: ({ text }) => (priorityId(text) ? <MarkedCell mark={<PriorityIcon id={priorityId(text)} />} text={text} /> : text),
  late: ({ text, value, max }) => (value > 0 ? <MeterCell late text={text} ratio={value / max} /> : <span className="answer-quiet">{text}</span>),
  percent: ({ text, value }) => (value === null ? text : <MeterCell text={text} ratio={value / 100} />),
  count: ({ text, value, measure }) => {
    if (value === 0) return <span className="answer-quiet">{text}</span>;
    return measure === 'overdue' ? <strong className="answer-late-count">{text}</strong> : text;
  }
};

function cellContent(column, row, sources) {
  const text = column.texts[row];
  const draw = text === '—' ? null : CELLS[column.kind];
  return draw ? draw({ text, value: column.values[row], max: Math.max(...column.values), measure: column.measure, sources }) : text;
}

/** Birden çok tarih sütunu dar görünümde adlarıyla ayrılır (`is-paired`). */
const cellClass = (column, columns) => [
  `is-${column.kind}`,
  RIGHT_ALIGNED.includes(column.kind) && 'is-right',
  column.kind === 'date' && columns.some((other) => other !== column && other.kind === 'date') && 'is-paired'
].filter(Boolean).join(' ');

/** Dar kapta satırlar alt alta dizilir: tablo rolleri açıkça yazılır, sütun adı hücrenin yanında görünür. */
function SheetTable({ block, table, labels, people, sources, links, start }) {
  const inline = inlineDrawer(links, start);
  return (
    <div className="assistant-md-table answer-table" tabIndex={0} role="group" aria-label="Tablo">
      <table role="table">
        <thead role="rowgroup">
          <tr role="row">
            {block.header.map((cell, index) => (
              <th key={index} role="columnheader" scope="col" className={index ? cellClass(table.columns[index - 1], table.columns) : 'is-name'}>{inline(cell, `h${index}`)}</th>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup">
          {block.rows.map((cells, row) => (
            <tr key={row} role="row">
              <td role="cell" className="is-name">
                <RowName people={people} label={labels[row]} name={table.rows[row].name}>
                  {isPlain(cells[0]) ? <NameCell row={table.rows[row]} /> : <span>{inline(cells[0], `${row}-0`)}</span>}
                </RowName>
              </td>
              {table.columns.map((column) => {
                const cell = cells[column.index] || [];
                return (
                  <td key={column.index} role="cell" className={cellClass(column, table.columns)} data-label={column.label}>
                    {isPlain(cell) ? cellContent(column, row, sources) : inline(cell, `${row}-${column.index}`)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SheetChart({ form, people }) {
  return (
    <div className={`assistant-chart answer-sheet-chart is-${form.spec.type}`} role="group" aria-label={form.spec.title}>
      <div className="assistant-chart-head"><span className="assistant-chart-title">{form.spec.title}</span></div>
      {chartBody(form.spec, { ...form.extra, people, tabled: true })}
    </div>
  );
}

/** Seçim yalnız bu yanıtın görünümüdür; saklanmaz. */
function useSheetView(table, forms, quiet) {
  const [chosen, choose] = useState(null);
  const initial = !quiet && forms.length && opensWithChart(table) ? forms[0].id : TABLE_ONLY;
  const view = chosen === TABLE_ONLY || forms.some(({ id }) => id === chosen) ? chosen : initial;
  return { view, choose, form: forms.find(({ id }) => id === view) || null };
}

const drawnSources = (block, evidenceIds) => {
  const ids = sourceIds(block);
  return ids.every((id) => evidenceIds?.has(id)) ? ids : [];
};

/**
 * `starts`: ölçüt, tablo ve kaynak bloklarının ilk kalın düğüm sıraları. `quiet`: grafik kendiliğinden açılmaz (yanıtta
 * zaten grafik var); görünüm seçimi yine sunulur.
 */
export function AnswerSheet({ block, criteria = null, source = null, evidenceIds, bindings = null, starts, quiet = false }) {
  const table = useMemo(() => readAnswerTable(block), [block]);
  const cited = useMemo(() => drawnSources(source, evidenceIds), [source, evidenceIds]);
  const forms = useMemo(() => tableForms(table, cited), [table, cited]);
  const sources = useMemo(() => cited.map((id) => evidenceIds.get(id)), [cited, evidenceIds]);
  const labels = useMemo(() => rowLabels(table.rows), [table]);
  const named = useNamedPeople(labels, sources, table.rowKind === 'person');
  const people = PEOPLE_ROWS.has(table.rowKind) ? named : null;
  const { view, choose, form } = useSheetView(table, forms, quiet);
  const links = { evidenceIds, bindings };
  return (
    <div className="answer-sheet">
      <div className="answer-sheet-head">
        <p className="answer-sheet-note">{criteria ? inlineDrawer(links, starts.criteria)(criteria.children, 'c') : `${block.rows.length} ${ROW_WORD[table.locale]}`}</p>
        {forms.length > 0 && (
          <Segmented label="Görünüm" value={view} onChange={choose}
            options={[[TABLE_ONLY, 'Tablo', Icons.Table], ...forms.map(({ id }) => [id, ...FORMS[id]])]} />
        )}
      </div>
      {form && <SheetChart key={form.id} form={form} people={people} />}
      <SheetTable block={block} table={table} labels={labels} people={people} sources={sources} links={links} start={starts.table} />
      {source && <p className="answer-sheet-source">{inlineDrawer(links, starts.source)(source.children, 's')}</p>}
    </div>
  );
}

/** Sıralı ad–sayı listesi: her satır kendi çubuğuyla; metin, kart ve kaynak düğmeleri yerindedir. */
export function RankedList({ block, ratios, evidenceIds, bindings = null, start = 0 }) {
  const inline = inlineDrawer({ evidenceIds, bindings }, start);
  const labels = useMemo(() => block.items.map(([paragraph]) => inlineText(paragraph.children[0].children)), [block]);
  const sources = useMemo(() => block.items.flatMap(([item]) => drawnSources(item, evidenceIds).map(id => evidenceIds.get(id))), [block, evidenceIds]);
  const people = useNamedPeople(labels, sources);
  return (
    <ul className="assistant-md-list answer-ranks">
      {block.items.map(([paragraph], index) => {
        const [name, dash, ...rest] = paragraph.children;
        return (
          <li key={index}>
            <span className="answer-rank-name">
              {people && <PersonMark name={labels[index]} found={people.get(labels[index])} />}
              <span>{inline([name], `${index}-n`)}</span>
            </span>
            <span className="sr-only">{dash.value}</span>
            <span className={`answer-rank-bar ${toneClass('progress')}`} aria-hidden="true"><b style={{ width: `${ratios[index] * 100}%` }} /></span>
            <span className="answer-rank-value">{inline(rest, `${index}-v`)}</span>
          </li>
        );
      })}
    </ul>
  );
}
