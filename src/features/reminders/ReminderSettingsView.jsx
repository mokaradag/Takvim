'use client';
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Icons } from '../../components/icons';
import { PAST_DATE_PRESETS } from '../../components/dateMatchesFilter.js';
import { SwitchTrack } from '../../components/Switch.jsx';
import { ColumnHead } from '../../components/useTableColumns.jsx';
import { DATA_MODES } from '../../data/dataMode.js';
import { useDataMode } from '../../components/shell/DataModeContext.jsx';
import {
  DEFAULT_REMINDER_SETTINGS, MAX_REMINDER_WINDOW_VALUE, MAX_REMINDER_FREQUENCY, MAX_OVERDUE_FREQUENCY_DAYS,
  REMINDER_UNIT_LABELS, REMINDER_UNITS, describeOverdueSchedule, describeReminderSchedule, normalizeReminderSettings
} from '../../domain/reminders/reminderPolicy.js';
import {
  CONSOLIDATED_PLACEHOLDERS, DEFAULT_CONSOLIDATED_BODY, DEFAULT_CONSOLIDATED_SUBJECT,
  REMINDER_CATEGORY_LABELS, reminderCategoryLabels
} from '../../domain/reminders/consolidatedReminderTemplate.js';
import { DEFAULT_REMINDER_SUBJECT, DEFAULT_REMINDER_BODY, REMINDER_PLACEHOLDERS } from '../../domain/reminders/reminderTemplate.js';
import { renderReminderPreview, INDIVIDUAL_REMINDER_PREVIEW_SCENARIOS, REMINDER_PREVIEW_SCENARIOS } from '../../domain/reminders/reminderPreview.js';
import { REMINDER_HISTORY_RESULTS, reminderHistoryResult } from '../../domain/reminders/reminderHistoryResult.js';
import { reminderFailureMessage } from '../../domain/reminders/reminderRunOutcome.js';
import { AdminRefreshContext } from '../system-admin/AdminRefreshContext.js';
import { AdminSection } from '../system-admin/components/AdminSection.jsx';
import { testIntegrationRequest } from '../system-admin/systemAdminClient.js';
import { TaskActionDialog } from '../tasks/TaskActionDialog.jsx';
import { deliveryRunMessage } from './deliveryRunPresentation.js';
import { RichTextEditor } from './RichTextEditor.jsx';
import {
  currentHistoryQuery, loadReminderOperationsRequest, loadReminderSettingsRequest, runReminderActionRequest, saveReminderSettingsRequest
} from './reminderClient.js';

const TRIGGERS = {
  SCHEDULER: 'Zamanlayıcı', ADMIN: 'Yönetici turu', BULK: 'Seçili görevler', INDIVIDUAL: 'Tek görev', LEGACY: 'Eski otomatik kayıt'
};
const SKIP_LABELS = {
  NO_ASSIGNEES: 'Sorumlusu olmayan görev', NO_USERNAME: 'Kurumsal kullanıcı adı eksik', NO_EMAIL: 'E-posta adresi eksik',
  INVALID_EMAIL: 'Geçersiz e-posta adresi', SHARED_MAILBOX: 'Birden çok kimliğe bağlı adres',
  REMINDER_RENDER_TOO_LARGE: 'İleti boyut sınırını aşan grup', ALREADY_SENT: 'İşlenmiş görev–alıcı aralığı', OUTSIDE_WINDOW: 'Plan penceresinin dışında',
  OVERDUE_DISABLED: 'Gecikme ilkesi kapalı',
  AUTOMATIC_DISABLED: 'Yaklaşan görev ilkesi kapalı', TASK_CLOSED: 'Kapalı görev', TASK_CHANGED: 'Görev değişti',
  SETTINGS_CHANGED: 'Ayarlar değişti', RECIPIENT_CHANGED: 'Alıcı bilgileri değişti', SLOT_CHANGED: 'Gönderim aralığı değişti'
};
const TS = new Intl.DateTimeFormat('tr-TR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Istanbul' });
const dateLabel = (value) => value ? TS.format(new Date(value)) : '—';
const numeric = (value) => value == null ? '—' : Number(value).toLocaleString('tr-TR');
const INITIAL_HISTORY_QUERY = { page: 1, trigger: '', filters: {}, cursor: null, previous: [] };
const choices = (all, entries) => [{ value: '', label: all }, ...entries.map(([value, label]) => ({ value, label }))];
const CATEGORY_CHOICES = choices('Tüm kategoriler', Object.entries(REMINDER_CATEGORY_LABELS));
const RESULT_CHOICES = choices('Tüm sonuçlar', [...REMINDER_HISTORY_RESULTS]);
const TRIGGER_CHOICES = choices('Tüm tetikleyiciler', Object.entries(TRIGGERS));

function formFrom(settings = {}) {
  const policy = normalizeReminderSettings(settings);
  return {
    automaticEnabled: policy.automaticEnabled, windowValue: policy.windowValue, windowUnit: policy.windowUnit,
    frequencyValue: policy.frequencyValue, frequencyUnit: policy.frequencyUnit,
    overdueEnabled: policy.overdueEnabled, overdueFrequencyDays: policy.overdueFrequencyDays,
    subject: settings.subject ?? DEFAULT_REMINDER_SUBJECT, body: settings.body ?? DEFAULT_REMINDER_BODY,
    consolidatedSubject: settings.consolidatedSubject ?? DEFAULT_CONSOLIDATED_SUBJECT,
    consolidatedBody: settings.consolidatedBody ?? DEFAULT_CONSOLIDATED_BODY,
    rowVersion: settings.rowVersion ?? null
  };
}

function clamp(value, max) {
  return Math.min(max, Math.max(1, Math.trunc(Number(value) || 1)));
}

function DurationField({ label, value, unit, max, onValue, onUnit, disabled }) {
  return (
    <div className="reminder-field">
      <span className="reminder-field-label">{label}</span>
      <div className="reminder-duration">
        <input className="input tabular" aria-label={`${label} değeri`} type="number" min={1} max={max} disabled={disabled}
          value={value} onChange={(event) => onValue(event.target.value)} onBlur={() => onValue(clamp(value, max))} />
        {onUnit ? (
          <select className="input" aria-label={`${label} birimi`} value={unit} disabled={disabled} onChange={(event) => onUnit(event.target.value)}>
            {REMINDER_UNITS.map((item) => <option key={item} value={item}>{REMINDER_UNIT_LABELS[item]}</option>)}
          </select>
        ) : <span className="muted">{REMINDER_UNIT_LABELS[unit]}</span>}
      </div>
    </div>
  );
}

function PolicySwitch({ enabled, onChange, label, disabled }) {
  return (
    <label className="switch-field">
      <input type="checkbox" role="switch" aria-label={label} checked={enabled} onChange={(event) => onChange(event.target.checked)} disabled={disabled} />
      <SwitchTrack />
      <span>{enabled ? 'Açık' : 'Kapalı'}</span>
    </label>
  );
}

function metric(label, value, detail) {
  return <div key={label}><dt>{label}</dt><dd>{value}{detail && <small>{detail}</small>}</dd></div>;
}

function smtpLabel(smtp, configured) {
  if (smtp?.problem === 'SMTP_CONFIG_INVALID') return 'Yapılandırma geçersiz';
  if (!configured) return 'Yapılandırılmamış';
  if (smtp?.state === 'HEALTHY') return 'Bağlantı doğrulandı';
  if (smtp?.state === 'WARNING' && smtp.lastFailureAt) return 'Doğrulama başarısız';
  if (smtp?.lastSuccessAt || smtp?.lastFailureAt) return 'Güncel durum bilinmiyor';
  return 'Yapılandırıldı · Henüz doğrulanmadı';
}

function Operations({ status, policies, busy, run, canDeliver, modern, runButton }) {
  const { smtp, smtpConfigured, schedulerKeyConfigured, operations } = status;
  const stats = operations?.stats;
  const firstFailure = smtp?.lastProbeOk === false ? smtp.lastFailureAt : null;
  const check = firstFailure || smtp?.lastSuccessAt || smtp?.lastFailureAt;
  const policiesEnabled = policies?.automaticEnabled || policies?.overdueEnabled;
  return (
    <AdminSection title="Gönderim durumu" description="Her alıcı, görevlerini tek bir e-postada görür.">
      <dl className="reminder-metrics">
        {metric('SMTP posta sunucusu', smtpLabel(smtp, smtpConfigured), check
          ? `Bu isteği yanıtlayan sunucudaki son test · ${dateLabel(check)}` : 'Bu isteği yanıtlayan sunucunun durumu')}
        {metric('Zamanlayıcı', policiesEnabled ? schedulerKeyConfigured ? 'Anahtar tanımlı' : 'Anahtar tanımlı değil' : 'Otomatik ilkeler kapalı',
          stats?.schedulerSuccessBucket ? `Son başarılı dönem · ${dateLabel(stats.schedulerSuccessBucket)}` : 'Başarılı tur kaydı henüz yok')}
        {metric('Bugün SMTP kabulü', numeric(stats?.emailsToday), `${numeric(stats?.tasksToday)} farklı görev`)}
        {metric('Gönderim takibi', numeric(stats?.pending), `bekleyen · ${numeric(stats?.unsuccessful)} hatalı veya belirsiz`)}
      </dl>
      {stats?.schedulerFailureBucket && <p className="muted reminder-note">Son hatalı zamanlayıcı dönemi · {dateLabel(stats.schedulerFailureBucket)}</p>}
      <div className="reminder-operation-actions">
        <button type="button" className="btn sm" disabled={Boolean(busy) || !modern} onClick={() => run('simulate')}>Gönderimi simüle et</button>
        <button type="button" className="btn sm" disabled={Boolean(busy) || !smtpConfigured} onClick={() => run('connection')}>SMTP bağlantısını test et</button>
        <button type="button" className="btn sm" disabled={Boolean(busy) || !modern || !smtpConfigured} onClick={() => run('test-self')}>Kendime test e-postası gönder</button>
        <button type="button" className="btn primary sm" ref={runButton} disabled={Boolean(busy) || !canDeliver}
          onClick={() => run('confirm')}>Gerçek gönderimi başlat</button>
      </div>
    </AdminSection>
  );
}

function SimulationResults({ result }) {
  if (!result) return null;
  return (
    <AdminSection title="Gönderim benzetimi" description="Kayıtlı ayarlar kullanıldı. Benzetimde e-posta gönderilmez ve gönderim aralığı ayrılmaz.">
      {result.scanIncomplete && <p className="muted reminder-note">Tarama tamamlanamadı. Aşağıdaki sayılar değerlendirilen kayıtları gösterir.</p>}
      <dl className="reminder-metrics">
        {metric('Uygun görev', numeric(result.eligibleTasks), `${numeric(result.evaluated)} aday incelendi`)}
        {metric('Benzersiz alıcı', numeric(result.recipients))}
        {metric('Beklenen birleştirilmiş e-posta', numeric(result.expectedEmails), `${numeric(result.associations)} görev–alıcı eşleşmesi`)}
        {metric('Alıcı bilgisi sorunu', numeric(result.missingRecipients))}
      </dl>
      <ul className="reminder-counts">
        {Object.entries(REMINDER_CATEGORY_LABELS).filter(([code]) => code !== 'UNDATED').map(([code, label]) => (
          <li key={code}>{label} <strong>{numeric(result.categories?.[code] ?? 0)}</strong></li>
        ))}
        {Object.entries(result.skippedReasons || {}).map(([code, count]) => (
          <li key={code}>{SKIP_LABELS[code] || 'Diğer neden'} <strong>{numeric(count)}</strong></li>
        ))}
        {result.overdueWaiting && <li>Gecikme gönderim saati gelmedi.</li>}
        {result.legacyResumable > 0 && <li>Devam edebilecek eski görev <strong>{numeric(result.legacyResumable)}</strong></li>}
        {result.deferred > 0 && <li>Sonraki turlara kalan eşleşme <strong>{numeric(result.deferred)}</strong></li>}
        {result.legacyDeferredUnknown > 0 && <li>Kalan alıcı sayısı doğrulanamayan eski görev <strong>{numeric(result.legacyDeferredUnknown)}</strong></li>}
      </ul>
    </AdminSection>
  );
}

function History({ status, query, setQuery, error }) {
  const operations = status.historyQuery === query ? status.operations : null;
  const waiting = status.consolidationReady && !operations;
  const rows = operations?.history || (waiting ? [] : status.history || []).map((row) => ({
    ...row, trigger: row.kind === 'AUTOMATIC' ? 'LEGACY' : 'INDIVIDUAL', taskCount: 1
  }));
  const narrow = (change) => setQuery({ ...INITIAL_HISTORY_QUERY, trigger: query.trigger, filters: query.filters, ...change });
  const setTrigger = (trigger) => narrow({ trigger: trigger || '' });
  const narrowed = Boolean(query.trigger) || Object.values(query.filters).some(Boolean);
  // Geçmiş sunucuda sayfalanır; süzgeçler de görünen sayfada değil sunucuda çalışır.
  const column = (key, label, control, align) => ({
    key, label, align,
    control: status.consolidationReady ? {
      ...control, value: query.filters[key], onChange: (value) => narrow({ filters: { ...query.filters, [key]: value || null } })
    } : null
  });
  const columns = [
    column('at', 'Zaman', { type: 'date', presets: PAST_DATE_PRESETS }),
    { key: 'trigger', label: 'Tetikleyici', control: status.consolidationReady ? { value: query.trigger, options: TRIGGER_CHOICES, onChange: setTrigger } : null },
    column('category', 'Kategori', { options: CATEGORY_CHOICES }),
    column('emails', 'E-posta', { type: 'number' }, 'number'),
    column('tasks', 'Görev', { type: 'number' }, 'number'),
    column('recipients', 'Alıcı', { type: 'number' }, 'number'),
    column('result', 'Sonuç', { options: RESULT_CHOICES })
  ];
  return (
    <AdminSection title="Gönderim geçmişi"
      description="SMTP kabulü, iletinin posta sunucusunca alındığını gösterir."
      actions={status.consolidationReady && <select className="input" aria-label="Gönderim tetikleyicisi" value={query.trigger}
        onChange={(event) => setTrigger(event.target.value)}>
        {TRIGGER_CHOICES.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
      </select>}>
      {error && <div className="reminder-message error" role="status">{error}{' '}
        <button type="button" className="btn ghost sm" onClick={() => setQuery({ ...query })}>Yeniden dene</button>
        {narrowed && <button type="button" className="btn ghost sm" onClick={() => setQuery(INITIAL_HISTORY_QUERY)}>Süzgeçleri temizle</button>}
      </div>}
      {!error && <div className="reminder-history-scroll" tabIndex={0} role="region" aria-label="Gönderim geçmişi tablosu">
          <table className="tbl" aria-label="Gönderim geçmişi">
            <thead><tr>{columns.map((column) => <ColumnHead key={column.key} column={column} />)}</tr></thead>
            <tbody>{rows.map((item) => {
              const result = REMINDER_HISTORY_RESULTS.get(reminderHistoryResult(item));
              const emails = item.acceptedCount ?? (item.status === 'FAILED' ? 0 : item.recipientCount);
              const reason = item.failureCode && item.failureCode !== 'DELIVERY_IN_PROGRESS' ? reminderFailureMessage(item.failureCode) : null;
              return <tr key={item.id}><td className="tabular">{dateLabel(item.completedAt || item.createdAt)}</td>
                <td>{TRIGGERS[item.trigger] || '—'}</td><td>{reminderCategoryLabels(item.categoryMask).join(', ') || '—'}</td>
                <td data-align="number">{emails}</td><td data-align="number">{item.taskCount}</td><td data-align="number">{item.recipientCount}</td>
                <td><strong>{result}</strong>{reason && <small className="reminder-history-reason">{reason.replace(/^[A-Z_]+: /, '')}</small>}</td></tr>;
            })}</tbody>
          </table>
        </div>}
      {!rows.length && !error && <div className="sysadmin-empty"><p>{waiting ? 'Gönderim geçmişi yükleniyor…'
        : narrowed ? 'Bu filtreye uyan gönderim yok.' : 'Henüz hatırlatma gönderim kaydı yok.'}</p>
        {narrowed && !waiting && <button type="button" className="btn ghost sm" onClick={() => setQuery(INITIAL_HISTORY_QUERY)}>Süzgeçleri temizle</button>}</div>}
      {status.consolidationReady && <div className="reminder-pagination">
        <button type="button" className="btn sm" disabled={query.page <= 1}
          onClick={() => setQuery({ ...query, page: query.page - 1, cursor: query.previous.at(-1), previous: query.previous.slice(0, -1) })}>Önceki</button>
        <span aria-live="polite">Sayfa {query.page}</span>
        <button type="button" className="btn sm" disabled={!operations?.hasMore || !operations.nextCursor}
          onClick={() => setQuery({ ...query, page: query.page + 1, cursor: operations.nextCursor, previous: [...query.previous, query.cursor] })}>Sonraki</button>
      </div>}
    </AdminSection>
  );
}

export function ReminderSettingsView() {
  const { dataMode } = useDataMode();
  const actual = dataMode === DATA_MODES.ACTUAL;
  const [form, setForm] = useState(() => formFrom(DEFAULT_REMINDER_SETTINGS));
  const [saved, setSaved] = useState(null);
  const [status, setStatus] = useState({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [reloadRequired, setReloadRequired] = useState(false);
  const [confirmReload, setConfirmReload] = useState(false);
  const [activityError, setActivityError] = useState(null);
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState(null);
  const [mode, setMode] = useState('individual');
  const [scenario, setScenario] = useState('mixed');
  const [confirmation, setConfirmation] = useState(null);
  const [simulation, setSimulation] = useState(null);
  const [query, updateQuery] = useState(INITIAL_HISTORY_QUERY);
  const currentQuery = useRef(query);
  const refreshSequence = useRef(0);
  const refreshing = useRef(null);
  const setQuery = (next) => {
    currentQuery.current = next;
    refreshSequence.current += 1;
    setActivityError(null);
    updateQuery(next);
  };
  const runButton = useRef(null);
  const reloadButton = useRef(null);
  const modern = status.consolidationReady === true;
  const dirty = saved != null && JSON.stringify(formFrom(form)) !== JSON.stringify(saved);

  const load = useCallback(async (signal) => {
    if (!actual) return;
    setLoading(true);
    try {
      const response = await loadReminderSettingsRequest({ signal });
      if (signal?.aborted) return;
      if (response.ok && response.settings) {
        const persisted = formFrom(response.settings);
        setForm(persisted);
        setSaved(persisted);
        setStatus({ ...response, historyQuery: INITIAL_HISTORY_QUERY });
        setMode(response.consolidationReady ? 'consolidated' : 'individual');
        setLoadError(null);
        setReloadRequired(false);
        setMessage(null);
        setSimulation(null);
      } else setLoadError(response.message || 'Hatırlatma ayarları alınamadı.');
    } catch {
      if (!signal?.aborted) setLoadError('Hatırlatma ayarları alınamadı.');
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [actual]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const refresh = useCallback(async (signal, polling = false) => {
    const appliedQuery = currentHistoryQuery(currentQuery.current);
    if (appliedQuery !== currentQuery.current) {
      currentQuery.current = appliedQuery;
      refreshSequence.current += 1;
      updateQuery(appliedQuery);
      return;
    }
    if (polling && refreshing.current?.query === appliedQuery && !refreshing.current.signal?.aborted) return;
    const id = ++refreshSequence.current;
    refreshing.current = { id, query: appliedQuery, signal };
    const { page, trigger, filters, cursor } = appliedQuery;
    try {
      const response = await loadReminderOperationsRequest(page, trigger, { cursor, filters: appliedQuery.days ? { ...filters, at: appliedQuery.days } : filters, signal });
      if (signal?.aborted || id !== refreshSequence.current) return;
      if (response.ok) {
        setStatus((current) => ({ ...current, ...response, historyQuery: appliedQuery }));
        setActivityError(null);
      } else setActivityError(response.message || 'Gönderim geçmişi yenilenemedi.');
    } catch {
      if (!signal?.aborted && id === refreshSequence.current) setActivityError('Gönderim geçmişi yenilenemedi.');
    } finally {
      if (refreshing.current?.id === id) refreshing.current = null;
    }
  }, []);

  const hasSaved = saved != null;
  const refreshSignal = useContext(AdminRefreshContext);
  useEffect(() => {
    if (!actual || !hasSaved || loading) return;
    const controller = new AbortController();
    let timeout;
    const refreshVisible = async () => {
      if (globalThis.document?.visibilityState !== 'hidden') await refresh(controller.signal, true);
      if (!controller.signal.aborted) timeout = setTimeout(refreshVisible, 15000);
    };
    void refreshVisible();
    return () => {
      controller.abort();
      clearTimeout(timeout);
      refreshSequence.current += 1;
    };
  }, [actual, hasSaved, loading, query, refresh, refreshSignal]);

  const previewScenarios = mode === 'individual' ? INDIVIDUAL_REMINDER_PREVIEW_SCENARIOS : REMINDER_PREVIEW_SCENARIOS;
  const activeScenario = previewScenarios.some(([value]) => value === scenario) ? scenario : 'upcoming';
  const preview = useMemo(() => renderReminderPreview(form, { mode, scenario: activeScenario }), [form, mode, activeScenario]);
  const setField = (key, value) => setForm((current) => ({ ...current, [key]: value }));
  const save = async () => {
    setBusy('save');
    try {
      const { overdueEnabled, overdueFrequencyDays, consolidatedSubject, consolidatedBody, ...legacy } = formFrom(form);
      const payload = modern ? { ...legacy, overdueEnabled, overdueFrequencyDays, consolidatedSubject, consolidatedBody } : legacy;
      const response = await saveReminderSettingsRequest(payload);
      if (response.ok) {
        const persisted = formFrom(response.settings);
        setForm(persisted);
        setSaved(persisted);
        refreshSequence.current += 1;
        setStatus((current) => ({ ...current, policies: response.policies || persisted }));
        void refresh();
        setSimulation(null);
        setMessage({ type: 'success', text: 'Hatırlatma ayarları kaydedildi.' });
      } else {
        if (response.code === 'VERSION_CONFLICT') setReloadRequired(true);
        setMessage({ type: 'error', text: response.message });
      }
    } catch {
      setMessage({ type: 'error', text: 'Hatırlatma ayarlarının kaydedildiği doğrulanamadı.' });
    } finally {
      setBusy(null);
    }
  };

  const showReminderAction = async (action) => {
    const response = await runReminderActionRequest(action, confirmation?.rowVersion);
    if (action === 'simulate') {
      if ((response.ok || response.scanIncomplete) && response.settingsVersion !== saved.rowVersion) {
        setSimulation(null);
        setReloadRequired(true);
        setMessage({ type: 'warning', text: 'Benzetim farklı bir kayıtlı ayar sürümüyle çalıştı. Ayarları yeniden yükleyin.' });
        return;
      }
      setSimulation(response.ok || response.scanIncomplete ? response : null);
      if (!response.ok) setMessage({ type: 'error', text: response.message });
    } else if (action === 'test-self') {
      setMessage({ type: response.ok ? 'success' : 'error', text: response.ok
        ? 'Test e-postası, dizindeki kurumsal adresiniz için SMTP sunucusunca kabul edildi.' : response.message });
    } else {
      setConfirmation(null);
      setMessage(deliveryRunMessage(response));
    }
  };

  const run = async (action) => {
    if (action === 'confirm') {
      if (canDeliver) setConfirmation({ rowVersion: saved.rowVersion });
      return;
    }
    if (action === 'deliver' && !canSubmitDelivery) return;
    setBusy(action);
    setMessage(null);
    try {
      if (action === 'connection') {
        const response = await testIntegrationRequest('smtp');
        const ok = response.ok && response.result?.ok;
        setMessage({ type: ok ? 'success' : 'error', text: ok
          ? 'SMTP bağlantısı, testi çalıştıran sunucuda doğrulandı.' : response.result?.message || response.message });
      } else await showReminderAction(action);
    } finally {
      setBusy(null);
      void refresh();
    }
  };

  if (!actual) return (
    <AdminSection title="Hatırlatma e-postaları" empty emptyMessage="Hatırlatma ayarları Gerçek Sistem kipinde kullanılabilir." />
  );
  if (loading || !saved) return (
    <AdminSection title="Hatırlatma e-postaları" loading={loading} error={loadError}
      actions={loadError && <button type="button" className="btn sm" disabled={loading} onClick={() => load()}>Yeniden dene</button>} />
  );

  const consolidated = mode === 'consolidated';
  const subjectKey = consolidated ? 'consolidatedSubject' : 'subject';
  const bodyKey = consolidated ? 'consolidatedBody' : 'body';
  const placeholders = consolidated ? CONSOLIDATED_PLACEHOLDERS : REMINDER_PLACEHOLDERS;
  const formDisabled = Boolean(busy) || status.schemaReady === false;
  const policies = status.policies || saved;
  const reviewedVersionCurrent = !reloadRequired && saved.rowVersion === policies.rowVersion;
  const canDeliver = !dirty && reviewedVersionCurrent && status.smtpConfigured && (policies.automaticEnabled || policies.overdueEnabled);
  const confirmationCurrent = reviewedVersionCurrent && confirmation?.rowVersion === saved.rowVersion;
  const canSubmitDelivery = canDeliver && Boolean(confirmation) && confirmationCurrent;

  return (
    <div className="reminder-settings-page">
      <Operations status={status} policies={policies} busy={busy} run={run}
        canDeliver={canDeliver} modern={modern} runButton={runButton} />
      {!reviewedVersionCurrent && <p role="status" className="reminder-summary">
        Ayarlar başka bir oturumda değişti. Gönderimden önce güncel ayarları inceleyin.{' '}
        <button type="button" className="btn sm" ref={reloadButton} disabled={Boolean(busy)}
          onClick={() => {
            setConfirmation(null);
            if (dirty) setConfirmReload(true);
            else void load();
          }}>Ayarları yeniden yükle</button>
      </p>}
      {busy && <p role="status" className="reminder-summary">{busy === 'save' ? 'Ayarlar kaydediliyor…' : 'İşlem sürüyor…'}</p>}
      {message && <p role="status" className={`reminder-message reminder-result ${message.type}`}>{message.text}</p>}
      {loadError && <p role="alert" className="reminder-message error">{loadError}</p>}
      <SimulationResults result={reviewedVersionCurrent && simulation?.settingsVersion === saved.rowVersion ? simulation : null} />
      {status.schemaReady === false ? <p className="reminder-summary"><Icons.Database size={14} /> Hatırlatma tabloları bulunamadı.
        Temel yapılandırma için <code>database/MR_Upgrade_0005_Task_Reminders.sql</code> betiğini çalıştırın.</p>
        : !modern && <p className="reminder-summary"><Icons.Info size={14} /> Birleştirilmiş gönderim ve gecikme ilkesi için 0021 veritabanı yükseltmesini uygulayın.</p>}
      <div className="reminder-policies">
        <AdminSection title="Termini yaklaşan görevler" description="Termin günü ayrı bir hatırlatma aralığı içerir."
          actions={<PolicySwitch label="Yaklaşan görevler için otomatik hatırlatma" enabled={form.automaticEnabled}
            disabled={formDisabled} onChange={(value) => setField('automaticEnabled', value)} />}>
          <div className="reminder-grid">
            <DurationField label="Hatırlatma penceresi" unit={form.windowUnit} value={form.windowValue}
              max={MAX_REMINDER_WINDOW_VALUE[form.windowUnit]} disabled={formDisabled} onValue={(value) => setField('windowValue', value)}
              onUnit={(unit) => setForm((current) => ({ ...current, windowUnit: unit,
                windowValue: clamp(current.windowValue, MAX_REMINDER_WINDOW_VALUE[unit]) }))} />
            <DurationField label="Yineleme sıklığı" unit={form.frequencyUnit} value={form.frequencyValue} max={MAX_REMINDER_FREQUENCY} disabled={formDisabled}
              onValue={(value) => setField('frequencyValue', value)} onUnit={(unit) => setField('frequencyUnit', unit)} />
          </div>
          <p className="reminder-summary">{describeReminderSchedule(form)}</p>
        </AdminSection>
        <AdminSection title="Geciken görevler" description="Termin gününü tamamlamış açık görevler kapsama girer."
          actions={<PolicySwitch label="Geciken görevler için otomatik hatırlatma" enabled={form.overdueEnabled}
            disabled={formDisabled || !modern} onChange={(value) => setField('overdueEnabled', value)} />}>
          <DurationField label="Geciken görev yineleme sıklığı" unit="day" value={form.overdueFrequencyDays}
            max={MAX_OVERDUE_FREQUENCY_DAYS} disabled={formDisabled || !modern} onValue={(value) => setField('overdueFrequencyDays', value)} />
          <p className="reminder-summary">{describeOverdueSchedule(form)}</p>
        </AdminSection>
      </div>
      <AdminSection title="E-posta şablonları"
        actions={<select className="input" aria-label="E-posta şablonu türü" value={mode} onChange={(event) => {
          const type = event.target.value;
          setMode(type);
          setScenario(type === 'individual' ? 'upcoming' : 'mixed');
        }}>
          <option value="individual">Tek Görev Hatırlatması</option>
          {modern && <option value="consolidated">Birleştirilmiş Görev Hatırlatması</option>}
        </select>}>
        <div className="reminder-template-workspace">
          <div className="reminder-template-edit">
            <label className="reminder-field"><span className="reminder-field-label">E-posta konusu</span>
              <input className="input" value={form[subjectKey]} maxLength={400} disabled={formDisabled}
                onChange={(event) => setField(subjectKey, event.target.value)} /></label>
            <span className="reminder-field-label">{consolidated ? 'Giriş metni' : 'E-posta gövdesi'}</span>
            <RichTextEditor key={mode} ariaLabel="E-posta gövdesi" value={form[bodyKey]} disabled={formDisabled}
              placeholders={placeholders} onChange={(value) => setField(bodyKey, value)} />
            {consolidated && <p className="muted reminder-note">Görev tablosu, özet ve uygulama bağlantıları gönderimde otomatik eklenir.</p>}
            {preview.unknownPlaceholders?.length > 0 && <p className="reminder-warning-inline">
              Tanınmayan yer tutucular metin olarak kalır · {preview.unknownPlaceholders.join(', ')}
            </p>}
            <button type="button" className="btn sm reminder-restore" disabled={formDisabled}
              onClick={() => setForm((current) => ({ ...current, [subjectKey]: consolidated ? DEFAULT_CONSOLIDATED_SUBJECT : DEFAULT_REMINDER_SUBJECT,
                [bodyKey]: consolidated ? DEFAULT_CONSOLIDATED_BODY : DEFAULT_REMINDER_BODY }))}>Varsayılan şablona dön</button>
          </div>
          <div className="reminder-email-preview">
            <div className="reminder-preview-heading"><h4>E-posta önizlemesi</h4>
              <select className="input" aria-label="Önizleme senaryosu" value={activeScenario}
                onChange={(event) => setScenario(event.target.value)}>
                {previewScenarios.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </div>
            {consolidated && status.deliveryLinksConfigured === false && <p className="muted reminder-note">
              Önizlemedeki bağlantılar örnektir. Uygulama adresi yapılandırılmadığı için gönderilen e-postalarda görev ve uygulama bağlantıları yer almaz.
            </p>}
            {preview.ok === false ? <p className="reminder-message error" role="alert">Şablon önizlemesi üretilemedi. İçeriğin boyutunu gözden geçirin.</p> : (
              <><p className="reminder-preview-subject"><strong>Konu</strong> {preview.subject}</p>
                <iframe sandbox="" title="E-posta önizlemesi" srcDoc={preview.html} /></>
            )}
          </div>
        </div>
      </AdminSection>
      <History status={status} query={query} setQuery={setQuery} error={activityError} />
      <div className={`reminder-save-bar${dirty ? ' is-dirty' : ''}`}>
        <span>{dirty ? 'Kaydedilmemiş değişiklikler var. Gönderimler kayıtlı ayarlarla çalışır.' : 'Ayarlar kayıtlı.'}</span>
        <button className="btn primary" type="button" disabled={!dirty || formDisabled} onClick={save}>Ayarları kaydet</button>
      </div>
      {confirmReload && <TaskActionDialog title="Taslak değişiklikleri bırakılsın mı?" icon={Icons.Alert}
        onClose={() => setConfirmReload(false)} restoreFocusRef={reloadButton}
        secondary={{ label: 'Vazgeç', onClick: () => setConfirmReload(false) }}
        primary={{ label: 'Taslağı bırak ve yeniden yükle', onClick: () => { setConfirmReload(false); void load(); } }}>
        <p>Güncel ayarlar yüklendiğinde kaydedilmemiş değişiklikleriniz silinecek.</p>
      </TaskActionDialog>}
      {confirmation && <TaskActionDialog title="Gerçek gönderim başlatılsın mı?" icon={Icons.Mail} destructive
        onClose={() => setConfirmation(null)} restoreFocusRef={runButton} busy={busy === 'deliver'} busyLabel="Gönderim sürüyor…"
        secondary={{ label: 'Vazgeç', onClick: () => setConfirmation(null) }}
        primary={{ label: 'E-postaları gönder', onClick: () => run('deliver'), disabled: !canSubmitDelivery }}>
        {!confirmationCurrent && <p role="status">Ayarlar değişti. Onayı kapatıp güncel ayarları yükleyin.</p>}
        <p>Kayıtlı ilkelere göre uygun görevlerin sorumlularına gerçek e-posta gönderilecek.</p>
      </TaskActionDialog>}
    </div>
  );
}
