'use client';
import { useState } from 'react';
import { Icons } from '../../components/icons';
import { Avatar } from '../../components/ui';
import { Stage, StageTitle } from '../../components/shell/Stage.jsx';
import { greetingForHour, welcomeFirstName } from '../../components/shell/welcomeGreeting.js';
import { resolveUserDisplayName } from '../../domain/identity/sessionUser.js';
import { TR_DAYS, diffDays } from '../../scheduling/dates';
import { dailyBriefSentence } from './dailyBrief.js';

const TITLE_ID = 'gunun-ozeti-baslik';

function dueText(task, today) {
  const days = -diffDays(task.targetFinish, today);
  return days > 0 ? `${days} gün gecikti` : 'Bugün';
}

function WeekStrip({ week }) {
  return (
    <section className="brief-week" aria-label="Bu hafta teslim edilecekler">
      <h2>Bu hafta</h2>
      <ol>
        {week.map((item, index) => (
          <li key={item.key} className={item.today ? 'is-today' : ''}>
            <span>{TR_DAYS[index]} {item.day.getDate()}</span>
            <strong>{item.count || '–'}</strong>
            <span className="sr-only">{item.count} teslim</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function TeamAttention({ rows, onOpenPerson }) {
  return (
    <section aria-label="Ekibinizde dikkat isteyenler">
      <h2>Ekibinizde dikkat isteyenler</h2>
      <ul className="brief-list">
        {rows.map((row) => (
          <li key={row.id}>
            <button type="button" onClick={() => onOpenPerson(row.id)}>
              <Avatar name={row.name} person={row.person} size="sm" />
              <span>{row.name}</span>
              <small>
                {row.overdue > 0 && <b className="is-late">{row.overdue} geciken</b>}
                {row.dueThisWeek > 0 && <span>bu hafta {row.dueThisWeek} teslim</span>}
              </small>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Dönen kullanıcının günlük açılış sayfası: önce bakılacaklar ve haftanın yükü. */
export function DailyBrief({ exitFocus, brief, currentUser, onClose, onOpenTask, onOpenRequests, onOpenPerson, onTurnOff }) {
  const firstName = welcomeFirstName(resolveUserDisplayName(currentUser, { fallback: '' }));
  const [greeting] = useState(() => `${greetingForHour(new Date().getHours())}${firstName ? ` ${firstName}` : ''}`);
  const [error, setError] = useState('');
  const open = async (task) => {
    try {
      const result = await onOpenTask(task);
      if (result?.ok !== false) { onClose(); return; }
    } catch { /* Hata özetin içinde bildirilir. */ }
    setError('Görev açılamadı. Artık erişiminiz olmayabilir. Yeniden deneyin.');
  };
  const leave = (action) => () => { onClose(); action(); };

  return (
    <Stage
      exitFocus={exitFocus}
      labelledBy={TITLE_ID}
      className="is-brief"
      onKeyDown={(event) => {
        if (event.key === 'Escape' || (event.key === 'Enter' && event.target.matches('h1'))) onClose();
      }}
      footer={(
        <>
          <button type="button" className="stage-next" onClick={onClose}>Güne başla</button>
          <button type="button" className="stage-skip" onClick={leave(onTurnOff)}>Bir daha gösterme</button>
        </>
      )}
    >
      <StageTitle id={TITLE_ID}>{greeting}, {dailyBriefSentence(brief)}.</StageTitle>
      {error && <p role="alert">{error}</p>}
      <div className="brief-columns">
        {(brief.first.length > 0 || brief.pendingDecisions > 0) && (
          <section aria-label="Önce bunlar">
            <h2>Önce bunlar</h2>
            <ul className="brief-list">
              {brief.first.map((task) => (
                <li key={task.id}>
                  <button type="button" onClick={() => open(task)}>
                    <span>{task.task}</span>
                    <small className={dueText(task, brief.today) === 'Bugün' ? '' : 'is-late'}>{dueText(task, brief.today)}</small>
                    <em>{task.proje}</em>
                  </button>
                </li>
              ))}
              {brief.pendingDecisions > 0 && (
                <li>
                  <button type="button" onClick={leave(onOpenRequests)}>
                    <span>{brief.pendingDecisions} talep kararınızı bekliyor</span>
                    <small>Talepler <Icons.ArrowRight size={12} aria-hidden="true" /></small>
                  </button>
                </li>
              )}
            </ul>
          </section>
        )}
        {brief.week ? <WeekStrip week={brief.week} /> : brief.team.length > 0 && <TeamAttention rows={brief.team} onOpenPerson={(id) => leave(() => onOpenPerson(id))()} />}
      </div>
    </Stage>
  );
}
