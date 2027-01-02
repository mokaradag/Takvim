'use client';
import { memo } from 'react';
import { ColumnHeadRow, useColumnPlace } from '../../components/ColumnOrder.jsx';
import { ColumnHeading, ariaSort } from '../../components/ColumnHeading.jsx';
import { Icons } from '../../components/icons';
import { isFilterActive } from '../tasks/taskColumns.js';
import { GanttAxisHead } from './GanttAxis.jsx';
import { axisSpan } from './ganttTimeline.js';

/** Görev sütunu da ötekiler gibi sıralanır ve süzülür. */
export const NAME_COLUMN = Object.freeze({ key: 'task', label: 'Görev', type: 'text' });

function HeadCell({ column: { key, label, title, align }, direction, filtered, open, onSort, onOpenColumn, children }) {
  const { shortcuts } = useColumnPlace(key);
  return (
    <div role="columnheader" data-tour="sutun" data-column={key === NAME_COLUMN.key ? undefined : key} aria-sort={ariaSort(direction)} className={align === 'end' ? 'is-end' : undefined}>
      {children}
      <ColumnHeading
        label={label}
        title={title}
        sort={direction}
        onSort={(dir) => onSort(key, dir)}
        filtered={filtered}
        open={open}
        onToggle={(event) => onOpenColumn(key, event.currentTarget)}
        shortcuts={shortcuts}
      />
    </div>
  );
}

/** Yapışkan başlık satırı: sütun başlıkları ve zaman ekseni; seçili görevin aralığı eksende işaretlenir. */
export const GanttHead = memo(function GanttHead({ chart, dayRange, todayIndex, sort, filters, openColumn, onSort, onOpenColumn, allClosed, onFoldAll, selection, order }) {
  const { axis, columns, template, tableWidth } = chart;
  const span = selection?.plannedStart && selection.plannedFinish ? axisSpan(axis, selection.plannedStart, selection.plannedFinish) : null;
  const heading = (column, children) => (
    <HeadCell
      key={column.key}
      column={column}
      direction={sort.key === column.key ? sort.dir : null}
      filtered={isFilterActive(filters[column.key])}
      open={openColumn === column.key}
      onSort={onSort}
      onOpenColumn={onOpenColumn}
    >{children}</HeadCell>
  );
  return (
    <div className="gantt-row gantt-head" data-tour="gantt.baslik" role="row" aria-rowindex={1}>
      <ColumnHeadRow as="div" order={order} visible={columns.map(({ key }) => key)} className="gantt-table" role="none" style={{ width: tableWidth, gridTemplateColumns: template }}>
        {heading(NAME_COLUMN, (
          <button type="button" data-tour="gantt.hepsi" className={`plan-fold${allClosed ? ' is-closed' : ''}`} aria-label={allClosed ? 'Bütün dalları aç' : 'Bütün dalları kapat'} title={allClosed ? 'Bütün dalları aç' : 'Bütün dalları kapat'} onClick={onFoldAll}>
            <Icons.ChevronDown size={14} aria-hidden="true" />
          </button>
        ))}
        {columns.map((column) => heading(column))}
        <div role="columnheader"><span className="sr-only">Eylemler</span></div>
      </ColumnHeadRow>
      <div className="gantt-time" data-tour="gantt.eksen" role="columnheader" aria-label="Zaman çizelgesi" style={{ width: axis.width }}>
        <GanttAxisHead axis={axis} range={dayRange} todayIndex={todayIndex} />
        {span?.w > 0 && <i className="gantt-span" style={{ left: span.x, width: span.w }} />}
      </div>
    </div>
  );
});
