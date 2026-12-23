'use client';
import { Avatar } from '../../components/ui';
import { organizationValue } from '../../domain/organization/organizationHierarchy.js';

/** Sekiz haftanın en dolu günleri; ayrıntısı yanındaki sayılarda ve kişinin sayfasında yazar. */
export function LoadSpark({ row }) {
  return <span className="team-spark" aria-hidden="true">{row.weeks.map((week, index) => <i key={index} data-load={Math.min(5, week.peak)} />)}</span>;
}

/** Kişi masası: solda yükü en çok olandan başlayan kişiler, sağda seçilen kişinin sayfası. */
export function PersonDesk({ rows, openId, onOpen }) {
  return (
    <ul className="team-people" aria-label="Kişiler">
      {rows.map((row) => (
        <li key={row.person.id}>
          <button type="button" aria-current={openId === row.person.id || undefined} onClick={(event) => onOpen(row.person.id, event.currentTarget)}>
            <Avatar name={row.person.name} person={row.person} size="md" />
            <span>
              <b>{row.person.name}</b>
              <small>{organizationValue(row.person, 'unit') || row.person.team || row.person.role || row.person.employeeNo}</small>
            </span>
            <LoadSpark row={row} />
            <em>{row.open.length}<span className="sr-only"> açık iş</span>{row.late.length > 0 && <small>{row.late.length} geç</small>}</em>
          </button>
        </li>
      ))}
      {!rows.length && <li className="empty">Eşleşen personel bulunamadı.</li>}
    </ul>
  );
}
