'use client';
import { Fragment, useEffect, useId, useState } from 'react';
import { ColumnHeadRow, useColumnOrder } from '../../components/ColumnOrder.jsx';
import { ColumnHead } from '../../components/useTableColumns.jsx';
import { Icons } from '../../components/icons.jsx';
import { Avatar } from '../../components/ui.jsx';
import { RequestStatus } from './requestParts.jsx';
import { dateTime, groupRequestRows, requestClock, requestMoment, requestTime } from './requestInboxPresentation.js';

const ROW_ICONS = { SCHEDULE_REQUEST: Icons.Calendar, ASSIGNMENT_COORDINATION: Icons.UserPlus };

function Unread({ row }) {
  return row.unread ? <span className="request-unread" title="Yeni"><span className="sr-only">Yeni</span></span> : null;
}

/** `moment`: satırda saati yazılan an; `time`: anın yazılışı. */
function InboxRow({ row, current, onOpen, moment = row.createdAt, time = requestTime }) {
  const Mark = ROW_ICONS[row.source];
  const sent = dateTime(row.createdAt);
  return (
    <li>
      <button type="button" data-tour="talep.satir" className="request-row" data-unread={row.unread || undefined} aria-current={current || undefined} onClick={(event) => onOpen(row, event.currentTarget)}>
        {row.own && Mark ? <span className="request-mark" aria-hidden="true"><Mark size={16} /></span> : <Avatar name={row.actorName || 'Bilinmeyen'} employeeNo={row.actorSicil} lookupPerson={false} size="md" />}
        <span>
          <b>{row.own ? row.taskTitle : row.actorName || '—'}</b>
          <small>{row.ask}</small>
          <small>{row.own ? row.projectLabel : row.taskTitle}</small>
        </span>
        <em>
          <time dateTime={moment || undefined} title={moment === row.createdAt ? sent : `Karar: ${dateTime(moment)}, gönderim: ${sent}`}>{time(moment)}</time>
          <Unread row={row} />
          {!row.actionable && <RequestStatus icon={row.statusIcon} label={row.statusLabel} />}
        </em>
      </button>
    </li>
  );
}

/** Açılıp kapanan bir grup; sayı yalnız ekrandaki sayfanın kayıtlarını sayar. */
function RequestGroup({ group, open, onToggle, children }) {
  const id = useId();
  const waiting = group.rows.filter((row) => row.actionable).length;
  return (
    <section>
      <h3>
        <button type="button" aria-expanded={open} aria-controls={id} onClick={onToggle}>
          {open ? <Icons.ChevronDown size={14} aria-hidden="true" /> : <Icons.ChevronRight size={14} aria-hidden="true" />}
          <span>{group.label}</span>
          <small title="Bu sayfadaki kayıtlar">{group.rows.length} kayıt{waiting > 0 && `, ${waiting} karar bekliyor`}</small>
        </button>
      </h3>
      <ul id={id} hidden={!open}>{children}</ul>
    </section>
  );
}

/** Güne ya da kişiye göre gruplanmış gelen kutusu. Kapatılan grup sayfa açık kaldıkça kapalı durur. */
function GroupedRequests({ rows, grouping, openKey, onOpen }) {
  const [closed, setClosed] = useState([]);
  const groups = groupRequestRows(rows, grouping);
  const current = groups.find((group) => group.rows.some((row) => row.key === openKey))?.key;
  // Ayrıntısı açılan talebin satırı kapalı grupta kalmaz ("Sıradaki talep" başka gruba geçebilir).
  useEffect(() => { setClosed((keys) => (keys.includes(current) ? keys.filter((key) => key !== current) : keys)); }, [current, openKey]);
  // Gün başlığının altında saat yeter; karar bekleyenler birden çok günden gelir.
  const dayOf = (row) => (grouping === 'gun' && !row.actionable ? { moment: requestMoment(row), time: requestClock } : {});
  return groups.map((group) => (
    <RequestGroup key={group.key} group={group} open={!closed.includes(group.key)}
      onToggle={() => setClosed((keys) => (keys.includes(group.key) ? keys.filter((key) => key !== group.key) : [...keys, group.key]))}>
      {group.rows.map((row) => <InboxRow key={row.key} row={row} current={row.key === openKey} onOpen={onOpen} {...dayOf(row)} />)}
    </RequestGroup>
  ));
}

/** Gelen kutusunun sol sütunu. `grouped`: karar bekleyenler bildirimlerden ayrılır; `grouping`: güne ya da kişiye göre gruplar. */
export function RequestList({ rows, openKey, onOpen, label, grouped = false, grouping = 'yok' }) {
  if (grouping !== 'yok') {
    return (
      <div className="request-list is-grouped" role="group" aria-label={label}>
        <GroupedRequests key={grouping} rows={rows} grouping={grouping} openKey={openKey} onOpen={onOpen} />
      </div>
    );
  }
  const waiting = grouped ? rows.filter((row) => row.actionable) : [];
  const rest = grouped ? rows.filter((row) => !row.actionable) : rows;
  const list = (items) => items.map((row) => <InboxRow key={row.key} row={row} current={row.key === openKey} onOpen={onOpen} />);
  return (
    <div className="request-list" role="group" aria-label={label}>
      {waiting.length > 0 && <><h3>Kararınızı bekliyor</h3><ul>{list(waiting)}</ul></>}
      {waiting.length > 0 && rest.length > 0 && <h3>Bildirimler</h3>}
      {rest.length > 0 && <ul>{list(rest)}</ul>}
    </div>
  );
}

function TitleCell({ row, open, expandable, onOpen }) {
  return (
    <td className="request-title-cell">
      <button type="button" className="detail-task-link" aria-expanded={expandable ? open : undefined} onClick={(event) => onOpen(row, event.currentTarget)}>
        {row.taskTitle} {expandable && open ? <Icons.ChevronDown size={12} /> : <Icons.ChevronRight size={12} />}
      </button>
      <Unread row={row} />
      <small>{row.projectLabel}</small>
    </td>
  );
}

function PersonCell({ name, sicil, note }) {
  return (
    <td>
      <span className="request-person">
        <Avatar name={name || 'Bilinmeyen'} employeeNo={sicil} lookupPerson={false} size="sm" />
        <span>{name || '—'}<small className="tabular">{[sicil, note].filter(Boolean).join(' · ')}</small></span>
      </span>
    </td>
  );
}

const CELLS = {
  ask: ({ row }) => <td>{row.category}{row.detail && <small className="request-lines">{row.detail}</small>}</td>,
  actor: ({ row }) => <PersonCell name={row.actorName} sicil={row.actorSicil} />,
  assignee: ({ row }) => <PersonCell name={row.item.assigneeName} sicil={row.item.assigneeSicil} />,
  organization: ({ row }) => <td>{row.item.assigneeOrganization || '—'}</td>,
  date: ({ row }) => <td className="tabular">{dateTime(row.createdAt)}</td>,
  // Satır açıkken karar düğmeleri ayrıntıdadır; aynı karar iki yerde sunulmaz.
  status: ({ row, open, decide, busy }) => (
    <td>
      {row.quick.length > 0 && !open ? (
        <span className="request-quick" data-tour="talep.karar">
          {row.quick.map((option) => (
            <button key={option.decision} type="button" className={`btn sm${option.primary ? ' primary' : ''}`} disabled={busy}
              aria-label={`${option.label}: ${row.taskTitle}`} onClick={() => decide(row, option)}>{option.label}</button>
          ))}
        </span>
      ) : <>
        <RequestStatus icon={row.statusIcon} label={row.statusLabel} />
        {row.decidedAt && <small className="tabular">{dateTime(row.decidedAt)}</small>}
        {!row.taskAvailable && <small>Görev silinmiş veya proje kapalı</small>}
      </>}
    </td>
  )
};

/** Karar tablosu: her sütun kendi başlığından süzülür; satır açılınca karar altında durur. */
export function RequestTable({ rows, columns: definitions, tableId, openKey, onOpen, label, expandable, detail, decide, busy }) {
  const order = useColumnOrder(tableId, definitions);
  const { columns } = order;
  return (
    <div className="detail-list-scroll">
      <table className="table detail-list-table enterprise-table">
        <caption className="sr-only">{label}</caption>
        <thead><ColumnHeadRow order={order}>{columns.map((column) => <ColumnHead key={column.key} column={column} />)}</ColumnHeadRow></thead>
        <tbody>
          {rows.map((row) => {
            const open = row.key === openKey;
            return (
              <Fragment key={row.key}>
                <tr data-unread={row.unread || undefined} aria-current={open || undefined}>
                  {columns.map(({ key }) => {
                    if (key === 'title') return <TitleCell key={key} row={row} open={open} expandable={expandable && row.source !== 'TASK_EVENT'} onOpen={onOpen} />;
                    const Cell = CELLS[key];
                    return <Cell key={key} row={row} open={open && Boolean(detail)} decide={decide} busy={busy} />;
                  })}
                </tr>
                {open && detail && <tr className="request-expanded"><td colSpan={columns.length}>{detail}</td></tr>}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
