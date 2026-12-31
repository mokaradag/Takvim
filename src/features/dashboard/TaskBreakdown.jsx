'use client';
import { useState } from 'react';
import { Avatar } from '../../components/ui.jsx';

const VISIBLE_ROWS = 8;

/**
 * Listenin kırılımı: her satır hem payı gösterir hem süzer. Seçili satıra
 * yeniden basmak süzgeci kaldırır.
 *
 * @param {object} props
 * @param {{id: string, label: string, value: string, onChange: Function,
 *   rows: {value: string, label: string, count: number, person?: object}[]}[]} props.groups
 */
export function TaskBreakdown({ groups }) {
  const [expanded, setExpanded] = useState({});
  return (
    <aside className="task-breakdown" aria-label="Kırılım">
      {groups.filter((group) => group.rows.length).map((group) => {
        const selected = group.rows.findIndex((row) => row.value === group.value);
        const rows = expanded[group.id] ? group.rows : group.rows.slice(0, VISIBLE_ROWS);
        if (!expanded[group.id] && selected >= VISIBLE_ROWS) rows[VISIBLE_ROWS - 1] = group.rows[selected];
        const peak = group.rows.reduce((most, row) => Math.max(most, row.count), 1);
        const hidden = group.rows.length - VISIBLE_ROWS;
        return (
          <section key={group.id}>
            <h3>{group.label}</h3>
            <ul>
              {rows.map((row) => (
                <li key={row.value}>
                  <button type="button" aria-pressed={group.value === row.value} onClick={() => group.onChange(group.value === row.value ? '' : row.value)}>
                    <i aria-hidden="true" style={{ '--share': `${(row.count / peak) * 100}%` }} />
                    {row.icon}
                    {row.person && <Avatar name={row.label} person={row.person} personId={row.value} size="sm" />}
                    <span title={row.label}>{row.label}</span>
                    <b>{row.count}</b>
                  </button>
                </li>
              ))}
            </ul>
            {hidden > 0 && (
              <button type="button" className="btn ghost sm" aria-expanded={Boolean(expanded[group.id])} onClick={() => setExpanded((current) => ({ ...current, [group.id]: !current[group.id] }))}>
                {expanded[group.id] ? 'Daha az göster' : `${hidden} tane daha`}
              </button>
            )}
          </section>
        );
      })}
    </aside>
  );
}
