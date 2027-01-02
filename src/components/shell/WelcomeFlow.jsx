'use client';
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { AccentDots } from '../AccentDots.jsx';
import { AssistantMark } from '../AssistantMark.jsx';
import { DENSITIES, FONT_SCALES, THEMES } from '../appearanceOptions.js';
import { Icons } from '../icons';
import { Segmented } from '../Segmented.jsx';
import { StatusPill } from '../ui';
import { resolveUserDisplayName } from '../../domain/identity/sessionUser.js';
import { HOME_FOCUSES, focusTasks, homeHeadline, homeTeamIds, resolveHomeFocus } from '../../features/dashboard/homeFocus.js';
import { Horizon } from '../../features/dashboard/Horizon.jsx';
import { TASK_FORM_VIEWS } from '../../features/task-detail/taskFormViews.js';
import { parseDate } from '../../scheduling/dates';
import { DEFAULT_CALENDAR } from '../../scheduling/calendars';
import { useTodayKey } from '../../hooks/useTodayKey.js';
import { useAppState } from '../../state/AppStateProvider';
import { useAllPeople, useAssignmentScopeSicils } from '../../state/hooks';
import { Stage, StageTitle } from './Stage.jsx';
import { TaskFormPreview } from './TaskFormPreview.jsx';
import { greetingForHour, welcomeFirstName } from './welcomeGreeting.js';

// Taşın çizimi süstür: paketi inmezse karşılama onsuz sürer.
const WelcomeStone = lazy(() => import('../../features/help/tour/WelcomeStone.jsx').catch(() => ({ default: () => null })));

const TITLE_ID = 'karsilama-baslik';
const STEPS = [
  { label: 'Karşılama', icon: Icons.Compass },
  { label: 'Ana sayfa', icon: Icons.Dashboard },
  { label: 'Görünüm', icon: Icons.Palette },
  { label: 'İlk görev', icon: Icons.Edit }
];
const LAST_STEP = STEPS.length - 1;

const FOCUS_TEXT = {
  mine: { title: 'Kendi işlerim', detail: 'Gecikenler, bugün ve bu hafta teslim edilecekler' },
  team: { title: 'Ekibimin iş yükü', detail: 'Kim neyle meşgul, kimde geciken iş var' },
  projects: { title: 'Projelerin gidişatı', detail: 'Proje süreleri, kilometre taşları ve gecikmeler' }
};

const TASK_FORM_TEXT = {
  false: 'Başlık, proje, termin ve sorumlular. Plan ayrıntıları tek satırda özetlenir.',
  true: 'Görevin bütün alanları açık gelir: durum, tarihler, iş paketi, tekrar ve ilişkiler.'
};

function Choice({ label, icon: Icon, options, value, onChange }) {
  const id = `tercih-${label}`;
  return (
    <div className="stage-row">
      <span id={id}><Icon size={16} aria-hidden="true" />{label}</span>
      <Segmented labelledBy={id} options={options} value={value} onChange={onChange} />
    </div>
  );
}

/** Tek seçimli liste: her seçeneğin simgesi, adı ve kısa açıklaması. */
function Options({ legend, name, options, value, onChange }) {
  return (
    <fieldset className="stage-options">
      <legend className="sr-only">{legend}</legend>
      {options.map(({ id, title, detail, note, icon: Icon }) => (
        <label key={String(id)}>
          <input type="radio" name={name} value={String(id)} checked={value === id} onChange={() => onChange(id)} />
          <span>
            <strong><Icon size={17} aria-hidden="true" />{title}</strong>
            {note && <em>{note}</em>}
            <small>{detail}</small>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

/**
 * Karşılama cümlesi sürüm haberi taşımaz: kişiyi adıyla ve o anki iş durumuyla
 * karşılar, bu yüzden zamanla eskimez. Kip birleşmesi notu yalnızca tarayıcısında
 * eski kip kaydı bulunan kişiye, o kayıt silinene kadar bir kez görünür.
 */
function IntroStep({ greeting, returning, demoData, taskState, areas }) {
  return (
    <>
    <div className="stage-copy">
      <StageTitle id={TITLE_ID}>{greeting}, {returning ? 'tekrar hoş geldiniz.' : 'MERGEN\u00a0Rota’ya hoş geldiniz.'}</StageTitle>
      <p>Rota, kimin neyi ne zamana kadar yapacağını tek yerde tutar. Aradığınızı Bilgin gösterir.</p>
      <p>{taskState} Ana sayfanızı ve görünümü birlikte ayarlayalım; bir dakika sürmez.</p>
      {returning && <p className="stage-note">Temel ve Kapsamlı kip artık tek arayüz. Görevleriniz, tarihleriniz ve kayıtlı tercihleriniz aynen duruyor.</p>}
      {demoData && <p className="stage-note">Örnek verilerle çalışıyorsunuz. Ayarlar’dan Gerçek Sisteme geçebilirsiniz.</p>}
    </div>
    <div className="welcome-areas">
      <span className="welcome-stone-place"><Suspense fallback={null}><WelcomeStone count={areas.length} /></Suspense></span>
      <ul aria-label="Size en yakın sayfalar">
        {areas.map(({ id, label, icon, gives }, index) => {
          const Icon = Icons[icon];
          return <li key={id} style={{ '--n': index }}><strong><Icon size={17} aria-hidden="true" />{label}</strong><small>{gives}</small></li>;
        })}
      </ul>
    </div>
    </>
  );
}

/** Kurulumdan sonra isteğe bağlı tanışma turu; yardımın yeri de burada söylenir. */
function TourOffer({ onTour }) {
  return (
    <div className="welcome-tour">
      <button type="button" onClick={onTour}>
        <AssistantMark size={34} />
        <span><strong>Bilgin sizi gezdirsin</strong><small>Bir dakikalık tanışma turu. Küçültüp sonra sürdürebilirsiniz.</small></span>
        <Icons.ArrowRight size={18} aria-hidden="true" />
      </button>
      <p className="stage-note"><Icons.Help size={15} aria-hidden="true" />Sağ üstteki bu simge, bulunduğunuz sayfanın turunu her zaman açar.</p>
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
        <Options
          legend="Ana sayfa odağı"
          name="ana-sayfa-odagi"
          value={focus}
          onChange={onFocusChange}
          options={HOME_FOCUSES.map(({ id, icon }) => ({
            id, icon: Icons[icon], ...FOCUS_TEXT[id], note: id === recommended && 'Varsayılan'
          }))}
        />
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
          <Choice label="Tema" icon={Icons.Sun} options={THEMES} value={t.theme} onChange={(value) => setTweak('theme', value)} />
          <div className="stage-row">
            <span id="tercih-renk"><Icons.Palette size={16} aria-hidden="true" />Renk</span>
            <AccentDots labelledBy="tercih-renk" accent={t.accent} theme={t.theme} onChange={(value) => setTweak('accent', value)} />
          </div>
          <Choice label="Yazı" icon={Icons.TextSize} options={FONT_SCALES} value={t.fontScale} onChange={(value) => setTweak('fontScale', value)} />
          <Choice label="Yoğunluk" icon={Icons.Menu} options={DENSITIES} value={t.density} onChange={(value) => setTweak('density', value)} />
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

function FirstTaskStep({ title, onTitleChange, planDetails, onPlanDetailsChange, available, unavailableReason, preview, theme, onTour }) {
  if (!available) {
    return (
      <div className="stage-copy">
        <StageTitle id={TITLE_ID}>Hazırsınız.</StageTitle>
        <p>{unavailableReason}</p>
        <TourOffer onTour={onTour} />
      </div>
    );
  }
  return (
    <>
      <div className="stage-copy">
        <StageTitle id={TITLE_ID}>İlk görevinizi yazın.</StageTitle>
        <input
          className="stage-task"
          value={title}
          onChange={(event) => onTitleChange(event.target.value)}
          aria-label="Görev başlığı"
          placeholder="Örnek: Test ortamı raporunu gönder"
        />
        <Options
          legend="Görev penceresi görünümü"
          name="gorev-penceresi-gorunumu"
          value={planDetails}
          onChange={onPlanDetailsChange}
          options={TASK_FORM_VIEWS.map(([id, label, icon]) => ({ id, icon, title: label, detail: TASK_FORM_TEXT[id] }))}
        />
        <p className="stage-note">Görünümü görev penceresinde de değiştirebilirsiniz. Şimdi görev yazmak istemezseniz boş bırakın.</p>
        {/* Başlık yazıldıysa görev penceresi açılacaktır; tur o metni yarıda bırakmaz. */}
        {!title.trim() && <TourOffer onTour={onTour} />}
      </div>
      <TaskFormPreview title={title.trim()} detailed={planDetails} preview={preview} theme={theme} />
    </>
  );
}

/**
 * Karşılama akışı: tanıtım, ana sayfa odağı, görünüm, ilk görev ve penceresinin görünümü.
 *
 * Her seçim anında tercihlere yazılır; akış yarıda bırakılırsa yapılan
 * seçimler korunur. İlk görev burada kaydedilmez: yazılan başlık olağan yeni
 * görev penceresine taşınır, yetki ve alan denetimleri orada yapılır.
 *
 * @param {{id: string, label: string, icon: string, gives: string}[]} props.areas kişinin düzeyine göre öne çıkan sayfalar
 * @param {number} props.startStep yarıda kalan ilk karşılamanın sürdüğü adım
 */
export function WelcomeFlow({ exitFocus, t, setTweak, currentUser, demoData, returning, onClose, newTask, areas, startStep = 0, onStep, onTour }) {
  const { isExecutive, workspace, tasks: allTasks } = useAppState();
  const [step, setStep] = useState(() => Math.min(startStep, LAST_STEP));
  useEffect(() => { onStep?.(step); }, [step, onStep]);
  const [title, setTitle] = useState('');
  const firstName = welcomeFirstName(resolveUserDisplayName(currentUser, { fallback: '' }));
  const [greeting] = useState(() => `${greetingForHour(new Date().getHours())}${firstName ? ` ${firstName}` : ''}`);
  const recommended = resolveHomeFocus('auto', { isExecutive });
  const tasks = workspace?.tasks ?? allTasks;
  const todayKey = useTodayKey((step === LAST_STEP && newTask.available && newTask.previewTimezone?.()) || DEFAULT_CALENDAR.timezone);
  const preview = useMemo(() => step === LAST_STEP && newTask.available ? newTask.preview?.(todayKey) : null, [step, todayKey, newTask]);
  const today = useMemo(() => parseDate(todayKey), [todayKey]);
  const taskState = useMemo(() => step === 0 ? homeHeadline('mine', focusTasks(tasks, 'mine', { currentUserId: currentUser?.id }), today) : null,
    [step, tasks, currentUser?.id, today]);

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
  const opensTask = newTask.available && Boolean(title.trim());

  return (
    <Stage
      exitFocus={exitFocus}
      labelledBy={TITLE_ID}
      // İlk adımda iki hat, sonraki her adımda bir hat daha çizilir.
      rings={step + 2}
      className={step < LAST_STEP || (step === LAST_STEP && newTask.available) ? 'has-preview' : ''}
      onKeyDown={(event) => {
        if (opening || event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.key === 'Escape') onClose();
        if (event.key === 'Enter' && event.target.matches('h1, input.stage-task')) { event.preventDefault(); next(); }
      }}
      footer={(
        <>
          <ol className="stage-steps" aria-label={`Adım ${step + 1} / ${LAST_STEP + 1}`}>
            {STEPS.map(({ label, icon: Icon }, index) => (
              <li key={label} className={index <= step ? 'is-done' : ''} aria-current={index === step ? 'step' : undefined} title={label}>
                <Icon size={17} aria-hidden="true" /><span className="sr-only">{label}</span>
              </li>
            ))}
          </ol>
          {step > 0 && <button type="button" className="btn ghost" onClick={() => setStep(step - 1)}><Icons.ArrowLeft size={14} aria-hidden="true" /> Geri</button>}
          <button type="button" className="stage-next" disabled={opening} onClick={next}>
            {step === LAST_STEP && (opensTask ? <Icons.Plus size={15} aria-hidden="true" /> : <Icons.Check size={15} aria-hidden="true" />)}
            {step < LAST_STEP ? 'Devam' : opensTask ? 'Görevi aç' : 'Başla'}
            {step < LAST_STEP && <Icons.ArrowRight size={15} aria-hidden="true" />}
          </button>
          <button type="button" className="stage-skip" disabled={opening} onClick={onClose}>Atla</button>
        </>
      )}
    >
      {error && <p role="alert">{error}</p>}
      {step === 0 && <IntroStep greeting={greeting} returning={returning} demoData={demoData} taskState={taskState} areas={areas} />}
      {step === 1 && <FocusStep focus={resolveHomeFocus(t.homeFocus, { isExecutive })} recommended={recommended} onFocusChange={(focus) => setTweak('homeFocus', focus)} theme={t.theme} tasks={tasks} currentUser={currentUser} today={today} />}
      {step === 2 && <AppearanceStep t={t} setTweak={setTweak} />}
      {step === 3 && <FirstTaskStep title={title} onTitleChange={setTitle} planDetails={!!t.planDetails} onPlanDetailsChange={(value) => setTweak('planDetails', value)} available={newTask.available} unavailableReason={newTask.unavailableReason} preview={preview} theme={t.theme} onTour={onTour} />}
    </Stage>
  );
}
