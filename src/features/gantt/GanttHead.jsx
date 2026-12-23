'use client';
import { memo } from 'react';
import { ColumnHeading, ariaSort } from '../../components/ColumnHeading.jsx';
import { Icons } from '../../components/icons';
import { isFilterActive } from '../tasks/taskColumns.js';
import { GanttAxisHead } from './GanttAxis.jsx';
import { axisSpan } from './ganttTimeline.js';

/** Görev sütunu da ötekiler gibi sıralanır ve süzülür. */
export const NAME_COLUMN = Object.freeze({ key: 'task', label: 'Görev', type: 'text' });

/** Yapışkan başlık satırı: sütun başlıkları ve zaman ekseni; seçili görevin aralığı eksende işaretlenir. */
export const GanttHead = memo(function GanttHead({ chart, dayRange, todayIndex, sort, filters, openColumn, onSort, onOpenColumn, allClosed, onFoldAll, selection }) {
  const { axis, columns, template, tableWidth } = chart;
  const span = selection?.plannedStart && selection.plannedFinish ? axisSpan(axis, selection.plannedStart, selection.plannedFinish) : null;
  const heading = ({ key, label, title, align }) => {
    const direction = sort.key === key ? sort.dir : null;
    return (
      <div key={key} role="columnheader" aria-sort={ariaSort(direction)} className={align === 'end' ? 'is-end' : undefined}>
        {key === NAME_COLUMN.key && (
          <button type="button" className={`gantt-fold${allClosed ? ' is-closed' : ''}`} aria-label={allClosed ? 'Bütün dalları aç' : 'Bütün dalları kapat'} title={allClosed ? 'Bütün dalları aç' : 'Bütün dalları kapat'} onClick={onFoldAll}>
            <Icons.ChevronDown size={14} aria-hidden="true" />
          </button>
        )}
        <ColumnHeading
          label={label}
          title={title}
          sort={direction}
          onSort={(dir) => onSort(key, dir)}
          filtered={isFilterActive(filters[key])}
          open={openColumn === key}
          onToggle={(event) => onOpenColumn(key, event.currentTarget)}
        />
      </div>
    );
  };
  return (
    <div className="gantt-row gantt-head" role="row" aria-rowindex={1}>
      <div className="gantt-table" role="none" style={{ width: tableWidth, gridTemplateColumns: template }}>
        {heading(NAME_COLUMN)}
        {columns.map(heading)}
        <div role="columnheader"><span className="sr-only">Eylemler</span></div>
      </div>
      <div className="gantt-time" role="columnheader" aria-label="Zaman çizelgesi" style={{ width: axis.width }}>
        <GanttAxisHead axis={axis} range={dayRange} todayIndex={todayIndex} />
        {span?.w > 0 && <i className="gantt-span" style={{ left: span.x, width: span.w }} />}
      </div>
    </div>
  );
});
