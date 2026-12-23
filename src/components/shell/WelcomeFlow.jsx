'use client';
import { useMemo, useState } from 'react';
import { AccentDots } from '../AccentDots.jsx';
import { StatusPill } from '../ui';
import { resolveUserDisplayName } from '../../domain/identity/sessionUser.js';
import { HOME_FOCUSES, focusTasks, homeHeadline, homeTeamIds, resolveHomeFocus } from '../../features/dashboard/homeFocus.js';
import { Horizon } from '../../features/dashboard/Horizon.jsx';
import { parseDate } from '../../scheduling/dates';
import { DEFAULT_CALENDAR } from '../../scheduling/calendars';
import { useTodayKey } from '../../hooks/useTodayKey.js';
import { useAppState } from '../../state/AppStateProvider';
import { useAllPeople, useAssignmentScopeSicils } from '../../state/hooks';
import { Stage, StageTitle } from './Stage.jsx';
import { greetingForHour, welcomeFirstName } from './welcomeGreeting.js';

const TITLE_ID = 'karsilama-baslik';
const LAST_STEP = 3;

const FOCUS_TEXT = {
  mine: { title: 'Kendi işlerim', detail: 'Gecikenler, bugün ve bu hafta teslim edilecekler' },
  team: { title: 'Ekibimin iş yükü', detail: 'Kim neyle meşgul, kimde geciken iş var' },
  projects: { title: 'Projelerin gidişatı', detail: 'Proje süreleri, kilometre taşları ve gecikmeler' }
};

const FONT_SCALES = [[0.9, 'Küçük'], [1, 'Normal'], [1.1, 'Büyük'], [1.25, 'Çok büyük']];
const DENSITIES = [['compact', 'Sıkışık'], ['balanced', 'Dengeli'], ['spacious', 'Ferah']];
const THEMES = [['light', 'Açık'], ['dark', 'Koyu']];

function Choice({ label, options, value, onChange }) {
  const id = `tercih-${label}`;
  return (
    <div className="stage-row">
      <span id={id}>{label}</span>
      <div className="seg" role="group" aria-labelledby={id}>
        {options.map(([option, text]) => (
          <button key={option} type="button" className={value === option ? 'active' : ''} aria-pressed={value === option} onClick={() => onChange(option)}>{text}</button>
        ))}
      </div>
    </div>
  );
}

/**
 * Karşılama cümlesi sürüm haberi taşımaz: kişiyi adıyla ve o anki iş durumuyla
 * karşılar, bu yüzden zamanla eskimez. Kip birleşmesi notu yalnızca tarayıcısında
 * eski kip kaydı bulunan kişiye, o kayıt silinene kadar bir kez görünür.
 */
function IntroStep({ greeting, returning, demoData, taskState }) {
  return (
    <div className="stage-copy">
      <StageTitle id={TITLE_ID}>{greeting}, {returning ? 'tekrar hoş geldiniz.' : 'MERGEN\u00a0Rota’ya hoş geldiniz.'}</StageTitle>
      <p>{taskState} Ana sayfanızı ve görünümü birlikte ayarlayalım; bir dakika sürmez.</p>
      {returning && <p className="stage-note">Temel ve Kapsamlı kip artık tek arayüz. Görevleriniz, tarihleriniz ve kayıtlı tercihleriniz aynen duruyor.</p>}
      {demoData && <p className="stage-note">Örnek verilerle çalışıyorsunuz. Ayarlar’dan Gerçek Sisteme geçebilirsiniz.</p>}
    </div>
  );
}

function FocusStep({ focus, recommended, onFocusChange, theme, tasks, currentUser, today }) {
  const people = useAllPeople();
  const assignmentScopeSicils = useAssignmentScopeSicils();
  const teamIds = useMemo(() => homeTeamIds({ currentUser, people, assignmentScopeSicils }), [currentUser, people, assignmentScopeSicils]);
  const visibleTasks = useMemo(
    () => focusTasks(tasks, focus, { currentUserId: currentUser?.id, teamIds }),
    [tasks, focus, currentUser?.id, teamIds]
  );
  return (
    <>
      <div className="stage-copy">
        <StageTitle id={TITLE_ID}>Ana sayfada önce ne görmek istersiniz?</StageTitle>
        <fieldset className="stage-options">
          <legend className="sr-only">Ana sayfa odağı</legend>
          {HOME_FOCUSES.map(({ id }) => (
            <label key={id}>
              <input type="radio" name="ana-sayfa-odagi" value={id} checked={focus === id} onChange={() => onFocusChange(id)} />
              <span>
                <strong>{FOCUS_TEXT[id].title}</strong>
                {id === recommended && <em>Kurum kaydınıza göre önerilen</em>}
                <small>{FOCUS_TEXT[id].detail}</small>
              </span>
            </label>
          ))}
        </fieldset>
        <p className="stage-note">Yalnızca açılış görünümünü belirler, yetkinizi değiştirmez.</p>
      </div>
      {/* Önizleme gerçek görevlerle çizilir ama etkileşime kapalıdır. */}
      <div className={`stage-preview theme-${theme}`} aria-hidden="true" inert="">
        <Horizon key={focus} preview focus={focus} tasks={visibleTasks} people={people} teamIds={teamIds} today={today} />
      </div>
    </>
  );
}

function AppearanceStep({ t, setTweak }) {
  return (
    <>
      <div className="stage-copy">
        <StageTitle id={TITLE_ID}>Görünümü seçin.</StageTitle>
        <div className="stage-rows">
          <Choice label="Tema" options={THEMES} value={t.theme} onChange={(value) => setTweak('theme', value)} />
          <div className="stage-row">
            <span id="tercih-renk">Renk</span>
            <AccentDots labelledBy="tercih-renk" accent={t.accent} theme={t.theme} onChange={(value) => setTweak('accent', value)} />
          </div>
          <Choice label="Yazı" options={FONT_SCALES} value={t.fontScale} onChange={(value) => setTweak('fontScale', value)} />
          <Choice label="Yoğunluk" options={DENSITIES} value={t.density} onChange={(value) => setTweak('density', value)} />
        </div>
        <p className="stage-note">Hepsini sonra Ayarlar’dan değiştirebilirsiniz.</p>
      </div>
      <div className={`stage-preview theme-${t.theme}`} aria-hidden="true" inert="">
        <table className="tbl">
          <thead><tr><th>Görev</th><th>Durum</th><th>Termin</th></tr></thead>
          <tbody>
            <tr><td>Saha raporunu gözden geçir</td><td><StatusPill task={{ status: 'in_progress' }} /></td><td>Yarın</td></tr>
            <tr><td>Test ortamını hazırla</td><td><StatusPill task={{ status: 'todo' }} /></td><td>Cuma</td></tr>
            <tr><td>Toplantı notlarını paylaş</td><td><StatusPill task={{ status: 'done' }} /></td><td>Dün</td></tr>
          </tbody>
        </table>
        <div className="stage-preview-actions">
          <span className="btn">Vazgeç</span>
          <span className="btn primary">Kaydet</span>
        </div>
      </div>
    </>
  );
}

function FirstTaskStep({ title, onTitleChange, available, unavailableReason }) {
  return (
    <div className="stage-copy">
      <StageTitle id={TITLE_ID}>{available ? 'İlk görevinizi yazın.' : 'Hazırsınız.'}</StageTitle>
      {available ? (
        <>
          <input
            className="stage-task"
            value={title}
            onChange={(event) => onTitleChange(event.target.value)}
            aria-label="Görev başlığı"
            placeholder="Örnek: Test ortamı raporunu gönder"
          />
          <p>Proje, termin ve sorumluyu açılacak pencerede seçersiniz. Şimdi yazmak istemezseniz boş bırakın.</p>
        </>
      ) : <p>{unavailableReason}</p>}
    </div>
  );
}

/**
 * Karşılama akışı: tanıtım, ana sayfa odağı, görünüm ve ilk görev.
 *
 * Her seçim anında tercihlere yazılır; akış yarıda bırakılırsa yapılan
 * seçimler korunur. İlk görev burada kaydedilmez: yazılan başlık olağan yeni
 * görev penceresine taşınır, yetki ve alan denetimleri orada yapılır.
 */
export function WelcomeFlow({ t, setTweak, currentUser, demoData, returning, onClose, newTask }) {
  const { isExecutive, workspace, tasks: allTasks } = useAppState();
  const [step, setStep] = useState(0);
  const [title, setTitle] = useState('');
  const firstName = welcomeFirstName(resolveUserDisplayName(currentUser, { fallback: '' }));
  const [greeting] = useState(() => `${greetingForHour(new Date().getHours())}${firstName ? ` ${firstName}` : ''}`);
  const recommended = resolveHomeFocus('auto', { isExecutive });
  const tasks = workspace?.tasks ?? allTasks;
  const todayKey = useTodayKey(DEFAULT_CALENDAR.timezone);
  const today = useMemo(() => parseDate(todayKey), [todayKey]);
  const taskState = homeHeadline('mine', focusTasks(tasks, 'mine', { currentUserId: currentUser?.id }), today);

  const [error, setError] = useState('');
  const [opening, setOpening] = useState(false);
  const finish = async () => {
    if (opening) return;
    if (!newTask.available || !title.trim()) { onClose(); return; }
    setOpening(true);
    try {
      const result = await newTask.open({ task: title.trim() });
      if (result?.ok || result?.pending) onClose();
      else setError(result?.error?.message || 'Görev taslağı açılamadı. Yeniden deneyin.');
    } catch {
      setError('Görev taslağı açılamadı. Yeniden deneyin.');
    } finally {
      setOpening(false);
    }
  };
  const next = () => (step < LAST_STEP ? setStep(step + 1) : finish());

  return (
    <Stage
      labelledBy={TITLE_ID}
      // İlk adımda iki hat, sonraki her adımda bir hat daha çizilir.
      rings={step + 2}
      className={step === 1 || step === 2 ? 'has-preview' : ''}
      onKeyDown={(event) => {
        if (opening || event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.key === 'Escape') onClose();
        if (event.key === 'Enter' && event.target.matches('h1, input')) { event.preventDefault(); next(); }
      }}
      footer={(
        <>
          <ol className="stage-steps" aria-label={`Adım ${step + 1} / ${LAST_STEP + 1}`}>
            {Array.from({ length: LAST_STEP + 1 }, (_, index) => <li key={index} className={index <= step ? 'is-done' : ''} aria-current={index === step ? 'step' : undefined} />)}
          </ol>
          {step > 0 && <button type="button" className="btn ghost" onClick={() => setStep(step - 1)}>Geri</button>}
          <button type="button" className="stage-next" disabled={opening} onClick={next}>
            {step < LAST_STEP ? 'Devam' : newTask.available && title.trim() ? 'Görevi aç' : 'Başla'}
          </button>
          <button type="button" className="stage-skip" disabled={opening} onClick={onClose}>Atla</button>
        </>
      )}
    >
      {error && <p role="alert">{error}</p>}
      {step === 0 && <IntroStep greeting={greeting} returning={returning} demoData={demoData} taskState={taskState} />}
      {step === 1 && <FocusStep focus={resolveHomeFocus(t.homeFocus, { isExecutive })} recommended={recommended} onFocusChange={(focus) => setTweak('homeFocus', focus)} theme={t.theme} tasks={tasks} currentUser={currentUser} today={today} />}
      {step === 2 && <AppearanceStep t={t} setTweak={setTweak} />}
      {step === 3 && <FirstTaskStep title={title} onTitleChange={setTitle} available={newTask.available} unavailableReason={newTask.unavailableReason} />}
    </Stage>
  );
}
