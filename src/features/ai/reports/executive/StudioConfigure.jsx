'use client';
import React, { useEffect, useLayoutEffect, useId, useMemo, useRef, useState } from 'react';
import { Icons } from '../../../../components/icons';
import { PriorityIcon } from '../../../../components/ui';
import { SwitchTrack } from '../../../../components/Switch.jsx';
import { SearchableSelect } from '../../../../components/SearchableSelect';
import { businessDate } from '../../../../domain/calendar/businessDate.js';
import {
  normalizeUntrustedShortText,
  REPORT_EDITORIAL_DEFAULTS,
  REPORT_EDITORIAL_REQUEST_MAX_CHARS,
  REPORT_AUDIENCES,
  REPORT_PROSE_STYLES
} from '../../../../domain/ai/report/reportEditorial.js';
import {
  STUDIO_DETAIL_EVIDENCE_LIMITS,
  STUDIO_LABELS,
  STUDIO_OPTIONS,
  STUDIO_PRESETS,
  STUDIO_SUBTITLE_MAX_CHARS,
  STUDIO_TITLE_MAX_CHARS,
  studioPeriodShortcuts
} from '../../../../domain/ai/report/reportStudioConfig.js';
import { activeStudioPreset, appendixPresentation, formatDayRange, revealStudioElement, setStudioComponents, studioComponentChoices, studioComponentSections, studioComponentsEnabled, studioPresentationComponents, studioScopeLabel, studioSourceNoteError, toggleStudioComponent } from './studioModel.js';
import { REPORT_COMPONENT_TYPE_LABELS, sectionPresentationConflicts } from '../../../../domain/ai/report/reportComponentComposition.js';
import { PanelTabs, StageActions } from './StudioFrame.jsx';
import { StudioSources } from './StudioSources.jsx';
import { DETAIL_ICONS, MODEL_ICONS, PERIOD_ICONS, THRESHOLD_PRIORITIES } from './studioIcons.js';
import { inspectionPlacement } from './studioSourceInspection.js';
import { StudioStructure } from './StudioStructure.jsx';
import { dropSourceMappings, structurePlacementSummary, structureRows, structureSectionAssignments, structureSectionConflicts, toggleOptionalSection } from './studioStructureModel.js';
import { useStudioTextEdit } from './studioTextEdit.js';
import { CoverPreview, DEFAULT_REPORT_TITLE } from './StudioVisuals.jsx';

/**
 * Yapılandır aşamasının ayar paneli. Belge ortadaki tuvalde görünür (`StudioDraft`); burada seçilen her ayar belgeyi
 * anında günceller. Belge düzeninde ayarlar sekmelere, Atölye düzeninde açılıp kapanan gruplara dizilir; iki düzende
 * de bütün gruplar bağlı kalır, bu yüzden sekme değiştirmek yazılan metni ya da süren kaynak işlemini etkilemez.
 * Yetkili kapsam seçenekleri yalnızca sunucudan gelir; burada yetki kararı verilmez.
 *
 * 4I-E3A: sunum grubu, seçili sunumda hangi sunucu bileşeninin rapora girdiğini (dahil, veriye bağlı, yok)
 * yapılandırmadan türetir; sayı ya da içerik önizlemesi uydurulmaz.
 */

const CONFIGURE_PANELS = Object.freeze([
  Object.freeze({ id: 'rapor', label: 'Rapor', icon: 'Chart' }),
  Object.freeze({ id: 'kaynaklar', label: 'Kaynaklar', icon: 'Upload' }),
  Object.freeze({ id: 'yapi', label: 'Yapı', icon: 'Hierarchy' }),
  Object.freeze({ id: 'sunum', label: 'Sunum', icon: 'Palette' }),
  Object.freeze({ id: 'gelismis', label: 'Gelişmiş', icon: 'Sliders' })
]);
// Ön denetim hatasının düzeltileceği grup.
const ERROR_PANELS = Object.freeze({ donem: 'rapor', kapsam: 'rapor', yapi: 'yapi', kunye: 'sunum', karsilastirma: 'gelismis' });
const PRESET_ICONS = Object.freeze({ ust_yonetim_ozeti: 'Briefcase', aylik_faaliyet: 'Calendar', risk_oncelik: 'Alert', kapsamli_direktorluk: 'Layers' });
const FOCUS_ICONS = Object.freeze({ dengeli: 'Contrast', basarilar: 'Check', riskler: 'Alert', stratejik_oncelikler: 'Target' });
const COMPARISON_ICONS = Object.freeze({ yok: 'Close', onceki_donem: 'History', ozel_donem: 'Calendar' });
const LENS_ICONS = Object.freeze({ tamamlanan: 'Check', suren: 'Activity', geciken: 'Alert', yaklasan: 'Clock', kilometre_tasi: 'Diamond' });
const SECTION_SWITCHES = Object.freeze({ riskler: Object.freeze({ icon: 'Alert', tone: 'amber' }), oncelikler: Object.freeze({ icon: 'Flag', tone: 'blue' }) });
const SCOPE_ORDER = ['ekip', 'proje', 'projeler', 'kisi', 'birim', 'mudurluk', 'direktorluk'];
const SOURCE_NOTE_SECTION = 'Kaynak ve Yöntem Notu';
const SHORT_TEXT_ERROR = 'Görünmez veya desteklenmeyen karakterleri kaldırın.';
const COMPONENT_STATES = Object.freeze({
  dahil: Object.freeze({ etiket: 'Dahil', simge: 'Check' }),
  kosullu: Object.freeze({ etiket: 'Veriye bağlı', simge: 'Database' }),
  yok: Object.freeze({ etiket: 'Bu sunumda yok', simge: 'Close' })
});
const NUMBER = new Intl.NumberFormat('tr-TR');

function update(config, path, value) {
  const [layer, key] = path;
  return { ...config, [layer]: { ...config[layer], [key]: value } };
}

export function StudioConfigure({ report, options, config, onChange, onPreset, onGenerate, generateButton, panelRef, panel = null, onPanel, workshop = false, hasDraft, dirtyConfig, onResume, canResume = true, busy, verifying: checkingDraft = false, now, sources = null, placementSession = null, placementScopePending = false, loadingDraft = false, configurationDraftId = null, onReloadStructure, onSourcesChange = null, onSourceFailure = null, onOutlook = null }) {
  const id = useId();
  const { check, period, summary, availability, sourcesOpen } = report;
  const { staleIds, verifying } = availability;
  const structureHeadings = options?.yapiBasliklari;
  const request = config.istek;
  const today = businessDate(new Date(now));
  const active = panel?.tab ?? CONFIGURE_PANELS[0].id;
  const bodyRef = useRef(null);
  const lastFocus = useRef(null);
  const previousLayout = useRef(workshop);
  useLayoutEffect(() => {
    const changed = previousLayout.current !== workshop;
    previousLayout.current = workshop;
    if (!changed || !lastFocus.current || document.activeElement !== document.body) return;
    const selector = workshop ? `[aria-controls="${PANEL_PREFIX}panel-${active}"]` : `#${PANEL_PREFIX}tab-${active}`;
    panelRef?.current?.querySelector(selector)?.focus();
  }, [active, panelRef, workshop]);
  const modelChoices = options.modeller ?? [];
  const advancedCount = [
    request.gorev_secimi ? 1 : 0,
    request.odak && request.odak !== 'dengeli' ? 1 : 0,
    config.yazim.kapali_bolumler?.length ? 1 : 0,
    request.karsilastirma && request.karsilastirma !== 'yok' ? 1 : 0,
    request.notlar === 'dahil' ? 1 : 0,
    config.yazim.yonetici_istegi ? 1 : 0,
    config.yazim.hedef_kitle && config.yazim.hedef_kitle !== REPORT_EDITORIAL_DEFAULTS.hedef_kitle ? 1 : 0,
    config.yazim.uslup && config.yazim.uslup !== REPORT_EDITORIAL_DEFAULTS.uslup ? 1 : 0
  ].reduce((sum, value) => sum + value, 0);
  // 4I-E1: ek kaynak yüklenirken ya da ek bilgi geçersizken rapor oluşturulmaz (metin sessizce kırpılmaz).
  const noteError = sourcesOpen ? studioSourceNoteError(sources.ekBilgi) : null;
  const sourcesBlocked = placementScopePending || verifying || Boolean(noteError);
  const sourceSummary = sourcesOpen ? [
    sources.belgeSayisi > 0 ? `${sources.belgeSayisi} belge` : null,
    sources.ekBilgi?.trim() ? 'ek bilgi' : null
  ].filter(Boolean).join(' · ') : '';
  const selectedModelAvailable = modelChoices.some((choice) => choice.kimlik === config.yazim.model);
  // 4I-E2: yerleşimde anılan kaynak artık yoksa (silinmiş, süresi dolmuş, boşaltılmış) karar yöneticiden beklenir.
  const placementSummary = structurePlacementSummary(config, availability);
  const errorPanel = check.ok ? null : ERROR_PANELS[check.field];
  const problems = [
    !check.ok && { key: 'denetim', icon: 'Alert', text: check.message, panel: errorPanel },
    noteError && { key: 'ek-bilgi', icon: 'Alert', text: noteError, panel: 'kaynaklar' },
    staleIds.length > 0 && { key: 'yerlesim', icon: 'Alert', text: 'Kaynak yerleşiminde artık bulunmayan kaynak var. Yapı sekmesinde bu kararları kaldırın.', panel: 'yapi' },
    !selectedModelAvailable && (modelChoices.length
      ? { key: 'model', icon: 'Alert', text: 'Seçili model kullanılamıyor. Başka bir model seçin.', panel: 'rapor' }
      : { key: 'model', icon: 'Shield', text: 'Kullanılabilir rapor yazarı profili bulunamadı. Sistem yöneticinize başvurun.' })
  ].filter(Boolean);
  const alerts = new Set(problems.map((problem) => problem.panel).filter(Boolean));
  const badges = {
    kaynaklar: { count: sourcesOpen ? sources.belgeSayisi ?? 0 : 0, countLabel: `${sources?.belgeSayisi ?? 0} belge` },
    gelismis: { count: advancedCount, countLabel: `${advancedCount} özelleştirme` }
  };

  // Atölye gruplarının açık durumu burada tutulur; kapalı bir grup açıldığında odak görünür olduktan sonra taşınır.
  const [openGroups, setOpenGroups] = useState(() => Object.fromEntries(CONFIGURE_PANELS.map(({ id: panelId }) => [panelId, true])));
  useEffect(() => {
    if (!workshop || !panel?.target) return;
    setOpenGroups((current) => (current[panel.tab] ? current : { ...current, [panel.tab]: true }));
  }, [workshop, panel]);

  // Belgeden ya da hata bağlantısından açılan ayar görünür olduktan sonra odak ilgili alana geçer.
  const handledPanel = useRef(panel);
  useEffect(() => {
    if (!panel?.target || handledPanel.current === panel) return;
    if (workshop && !openGroups[panel.tab]) return;
    const group = bodyRef.current?.querySelector(`#${PANEL_PREFIX}panel-${panel.tab}`);
    if (!group || group.hidden) return;
    const places = [`${panel.target}:baslik`, `${panel.target}:yerlesim`];
    const target = [...group.querySelectorAll('[data-ers-focus]')].find((node) => places.includes(node.dataset.ersFocus))
      ?? group.querySelector('[data-ers-focus="baslik"], h3[tabindex], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])');
    if (!target) return;
    target.focus({ preventScroll: true });
    if (target.ownerDocument.activeElement === target) {
      handledPanel.current = panel;
      revealStudioElement(target);
    }
  }, [panel, workshop, openGroups]);

  const groups = {
    rapor: <>
      <section className="ers-presets" aria-labelledby={`${id}-hazir`}>
        <h3 id={`${id}-hazir`} tabIndex={-1} className="ers-field-label" title="Kapsam ve not rızası korunur. Aylık ayar geçen ayı seçer ve varsa özel karşılaştırmayı sıfırlar.">Hazır ayarlar</h3>
        <PresetList config={config} structureHeadings={structureHeadings} today={today} onPreset={onPreset} />
      </section>
      <PeriodField today={today} config={config} onChange={onChange} error={!check.ok && check.field === 'donem' ? check.message : null}
        resolved={period} />
      <ScopeField options={options} config={config} onChange={onChange} disabled={busy} onOutlook={onOutlook} />
      <DetailField config={config} onChange={onChange} />
      {modelChoices.length > 0 && <ModelField choices={modelChoices} config={config} onChange={onChange} />}
      <section className="ers-summary" aria-labelledby={`${id}-ozet`}>
        <h3 id={`${id}-ozet`} className="ers-field-label">Rapor özeti</h3>
        <dl className="ers-summary-list">
          {summary.filter((line) => line.deger !== null).map((line) => <div key={line.kimlik}><dt>{line.etiket}</dt><dd>{line.deger}</dd></div>)}
          {sourceSummary && <div><dt>Ek kaynaklar</dt><dd>{sourceSummary}</dd></div>}
          {placementSummary && <div><dt>Kaynak yerleşimi</dt><dd>{placementSummary}</dd></div>}
        </dl>
        <p className="ers-hint">Rapor yetkili kayıtlarınızdan sunucuda hazırlanır. Tipli ölçüler sunucuda çözülür. Bilgin anlatıyı yazar ve sunum bileşenleri önerir. Raporu siz inceleyip onaylarsınız.</p>
      </section>
    </>,
    kaynaklar: sourcesOpen
      ? <StudioSources options={options.kaynaklar} value={sources} onChange={onSourcesChange} onFailure={onSourceFailure} locked={busy} loadingDraft={loadingDraft}
        describePlacement={(sourceId) => placementSession && placementSession !== sources.oturum ? 'Kaynak yerleşimi henüz doğrulanmadı.' : inspectionPlacement(config, sourceId, structureHeadings === null ? [] : structureRows(config, request.kapsam?.tur ?? null, structureHeadings))} />
      : <p className="ers-hint">Ek kaynak kullanımı bu kurulumda kapalı. Rapor yalnızca yetkili kayıtlarınızdan hazırlanır.</p>,
    yapi: structureHeadings === null
      ? <section className="ers-group ers-structure"><h3 data-ers-focus="baslik" tabIndex={-1}>Rapor yapısı ve kaynak yerleşimi</h3>
        <p className="ers-hint" role="status">Kurumsal rapor stili yüklenemediği için bölüm düzeni şu anda değiştirilemiyor.</p>
        {staleIds.length > 0 && <button type="button" className="btn sm" onClick={() => onChange(dropSourceMappings(config, staleIds))}><Icons.Close size={13} aria-hidden="true" /> Yerleşimden kaldır</button>}
        {onReloadStructure && <button type="button" className="btn sm" onClick={onReloadStructure}><Icons.Refresh size={13} aria-hidden="true" /> Rapor yapısını yeniden yükle</button>}</section>
      : <StudioStructure config={config} onChange={onChange} structureHeadings={structureHeadings} scopeType={request.kapsam?.tur ?? null} availability={availability}
        error={!check.ok && check.field === 'yapi' ? { message: check.message, path: check.path } : null} locked={busy} loadingDraft={loadingDraft}
        configurationDraftId={configurationDraftId} invalidNote={Boolean(noteError && sources.ekBilgi?.trim())} />,
    sunum: <PresentationCard visible={workshop ? openGroups.sunum : active === 'sunum'} loadingDraft={loadingDraft} config={config} onChange={onChange} structureHeadings={structureHeadings} />,
    gelismis: <>
      <TaskSelectionField config={config} onChange={onChange} />
      <NarrativeField config={config} onChange={onChange} />
      <SectionsField loadingDraft={loadingDraft} config={config} availability={availability} onChange={onChange} structureHeadings={structureHeadings} error={!check.ok && check.field === 'karsilastirma' ? check.message : null} />
      <NotesField config={config} onChange={onChange} />
    </>
  };
  const panels = CONFIGURE_PANELS.map((item) => ({ ...item, ...badges[item.id], alert: alerts.has(item.id) }));

  return <aside ref={panelRef} data-tour="rapor.ayarlar" className="ers-side ers-configure"
    onFocusCapture={(event) => {
      lastFocus.current = event.target;
      const tab = event.target.closest('[data-config-tab]')?.dataset.configTab;
      if (workshop && tab && tab !== active) onPanel({ tab });
    }}
    onBlurCapture={(event) => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) lastFocus.current = null; }} aria-label="Rapor ayarları" tabIndex={-1}>
    <StageActions>
      {hasDraft && <button type="button" className="btn" onClick={onResume} disabled={busy || !canResume}
        title={dirtyConfig ? 'Mevcut taslak önceki yapılandırmayla hazırlandı' : undefined}>
        <Icons.Edit size={14} aria-hidden="true" /> {dirtyConfig ? 'Mevcut taslağa dön' : 'Taslağa dön'}
      </button>}
      <button ref={generateButton} type="button" data-tour="rapor.olustur" className="btn primary" onClick={onGenerate} aria-describedby={problems.length > 0 ? `${id}-sorunlar` : undefined}
        disabled={busy || checkingDraft || !check.ok || !selectedModelAvailable || sourcesBlocked || staleIds.length > 0}>
        <Icons.Sparkles size={15} aria-hidden="true" /> {hasDraft ? 'Raporu yeniden oluştur' : 'Rapor oluştur'}
      </button>
    </StageActions>
    {!workshop && <PanelTabs label="Rapor ayarları" prefix={PANEL_PREFIX} tabs={panels} active={active} onSelect={(tab) => onPanel({ tab })} />}
    <fieldset ref={bodyRef} className="ers-side-body" disabled={busy} aria-label="Rapor yapılandırması">
      {panels.map((item) => <ConfigureGroup key={item.id} item={item} workshop={workshop} active={item.id === active}
        open={openGroups[item.id]} onToggle={() => setOpenGroups((current) => ({ ...current, [item.id]: !current[item.id] }))}>
        {groups[item.id]}
      </ConfigureGroup>)}
    </fieldset>
    {(problems.length > 0 || (sourcesOpen && sources.yukleniyor)) && <div className="ers-problems" id={`${id}-sorunlar`} role="status">
      {problems.map((problem) => {
        const Icon = Icons[problem.icon];
        return <p key={problem.key} className="ers-field-error"><Icon size={13} aria-hidden="true" /> <span>{problem.text}</span>
          {problem.panel && !workshop && problem.panel !== active && <button type="button" className="ers-link" onClick={() => onPanel({ tab: problem.panel, target: 'baslik' })}>{CONFIGURE_PANELS.find((item) => item.id === problem.panel).label} sekmesini aç</button>}
        </p>;
      })}
      {sourcesOpen && sources.yukleniyor && <p className="ers-hint">Kaynak işlemi tamamlandığında rapor oluşturabilir veya taslağa dönebilirsiniz.</p>}
    </div>}
  </aside>;
}

const PANEL_PREFIX = 'ers-c';

/**
 * Tekil ayar grubu kapsayıcısı: Atölye ve sekme düzenleri arasında aynı bileşen ağacını korur.
 * Böylece pencere genişliği 1100 px eşiğini geçerken `StudioSources` sökülmez ve süren yükleme kesilmez.
 */
function ConfigureGroup({ item, workshop, active, open, onToggle, children }) {
  const Icon = Icons[item.icon];
  const visible = workshop ? open : active;
  return <section data-config-tab={item.id} className={workshop ? `ers-workgroup${open ? ' is-open' : ''}` : 'ers-tabgroup'}>
    {workshop && <button type="button" className="ers-workgroup-toggle" aria-expanded={open} aria-controls={`${PANEL_PREFIX}panel-${item.id}`} onClick={onToggle}>
      <Icon size={15} aria-hidden="true" /><strong>{item.label}</strong>
      {item.alert ? <span className="ers-workgroup-alert"><Icons.Alert size={12} aria-hidden="true" /> Düzeltme gerekiyor</span>
        : item.count > 0 && <span className="ers-count" aria-label={item.countLabel}>{item.count}</span>}
      <Icons.ChevronDown size={15} className="ers-workgroup-chevron" aria-hidden="true" />
    </button>}
    <div id={`${PANEL_PREFIX}panel-${item.id}`} role={workshop ? undefined : 'tabpanel'}
      aria-labelledby={workshop ? undefined : `${PANEL_PREFIX}tab-${item.id}`}
      className={`ers-side-group is-${item.id}`} hidden={!visible}>{children}</div>
  </section>;
}

function PresetList({ config, structureHeadings, today, onPreset }) {
  const current = useMemo(() => activeStudioPreset(config, { structureHeadings, now: new Date(`${today}T12:00:00+03:00`) }), [config, structureHeadings, today]);
  return <div className="ers-preset-list">
    {STUDIO_PRESETS.map((preset) => {
      const Icon = Icons[PRESET_ICONS[preset.kimlik]] ?? Icons.Sparkle;
      return <button key={preset.kimlik} type="button" className="ers-preset" aria-pressed={current === preset.kimlik} onClick={() => onPreset(preset.kimlik)}>
        <Icon size={16} aria-hidden="true" />
        <span className="ers-preset-copy"><strong>{preset.etiket}</strong><small>{preset.aciklama}</small></span>
      </button>;
    })}
  </div>;
}

function Field({ label, hint, children, id, error = null }) {
  return <div className="ers-field">
    <div className="ers-field-head">
      <span className="ers-field-label" id={id}>{label}</span>
      {hint && <span className="ers-field-hint">{hint}</span>}
    </div>
    {children}
    {error && <p className="ers-field-error" role="status"><Icons.Alert size={13} aria-hidden="true" /> {error}</p>}
  </div>;
}

function SegmentIcon({ name }) {
  const Icon = Icons[name];
  return <Icon size={13} aria-hidden="true" />;
}

function Segmented({ labelledBy, describedBy, value, items, onChange, name }) {
  return <div className="seg" role="radiogroup" aria-labelledby={labelledBy} aria-describedby={describedBy}>
    {items.map((item) => <label key={item.value} className={value === item.value ? 'is-active' : ''}>
      <input type="radio" name={name} value={item.value} checked={value === item.value} onChange={() => onChange(item.value)} />
      <span>{item.icon && <SegmentIcon name={item.icon} />}{item.priority && <PriorityIcon id={item.priority} size={12} />}{item.label}</span>
    </label>)}
  </div>;
}

function PeriodField({ today, config, onChange, error, resolved }) {
  const id = useId();
  const request = config.istek;
  const shortcuts = useMemo(() => studioPeriodShortcuts(today), [today]);
  const setType = (rapor_turu) => {
    const next = { ...request, rapor_turu };
    if (rapor_turu === 'ozel') {
      const closed = resolved?.bitis < today ? resolved : shortcuts.find((item) => item.kimlik === 'gecen_hafta')?.aralik;
      next.donem = closed ? { ...closed } : undefined;
    } else if (rapor_turu === 'haftalik') {
      if (request.karsilastirma && request.karsilastirma !== 'yok') delete next.donem;
      else next.donem = 'this_week';
    } else {
      delete next.donem;
    }
    onChange({ ...config, istek: next }, null, ['rapor_turu', 'donem']);
  };
  const applyShortcut = (shortcut) => {
    const next = { ...request, rapor_turu: shortcut.rapor_turu };
    if (shortcut.donem) next.donem = structuredClone(shortcut.donem);
    else delete next.donem;
    onChange({ ...config, istek: next }, null, ['rapor_turu', 'donem']);
  };
  const activeShortcut = shortcuts.find((shortcut) => resolved && shortcut.aralik.baslangic === resolved.baslangic && shortcut.aralik.bitis === resolved.bitis && shortcut.rapor_turu === request.rapor_turu);
  return <Field label="Raporlama dönemi" id={id} error={error}
    hint={resolved ? `${formatDayRange(resolved.baslangic, resolved.bitis)}${resolved.bitis >= today ? ' · Hafta sürüyor; rapor bugüne kadarki kayıtları kapsar.' : ''}`
      : 'Tamamlanmış dönemler ya da içinde bulunulan hafta'}>
    <Segmented labelledBy={id} name={`${id}-tur`} value={request.rapor_turu}
      items={STUDIO_OPTIONS.raporTurleri.map((value) => ({ value, label: STUDIO_LABELS.raporTuru[value], icon: PERIOD_ICONS[value] }))} onChange={setType} />
    <div className="ers-periods" role="group" aria-label="Dönem kısayolları">
      {shortcuts.map((shortcut) => <button key={shortcut.kimlik} type="button" className={`ers-period${activeShortcut?.kimlik === shortcut.kimlik ? ' is-active' : ''}`}
        aria-pressed={activeShortcut?.kimlik === shortcut.kimlik} onClick={() => applyShortcut(shortcut)}>
        {shortcut.etiket}<span>{formatDayRange(shortcut.aralik.baslangic, shortcut.aralik.bitis)}</span>
      </button>)}
    </div>
    {request.rapor_turu === 'ozel' && <div className="ers-range">
      <label><span>Başlangıç</span><input type="date" aria-label="Raporlama dönemi başlangıcı" value={request.donem?.baslangic ?? ''}
        onChange={(event) => onChange(update(config, ['istek', 'donem'], { ...request.donem, baslangic: event.target.value }))} /></label>
      <label><span>Bitiş</span><input type="date" aria-label="Raporlama dönemi bitişi" value={request.donem?.bitis ?? ''}
        onChange={(event) => onChange(update(config, ['istek', 'donem'], { ...request.donem, bitis: event.target.value }))} /></label>
    </div>}
  </Field>;
}

function ScopeField({ options, config, onChange, disabled, onOutlook }) {
  const id = useId();
  const scopes = options.kapsam ?? {};
  const available = SCOPE_ORDER.filter((type) => scopes[type]?.length);
  const scope = config.istek.kapsam ?? { tur: available[0], kimlikler: [] };
  const choices = (scopes[scope.tur] ?? []).map((option) => ({ value: option.deger, label: option.etiket,
    description: [option.ust, option.raporEtiketi, option.erisim === 'kismi' ? 'Yalnızca görünür görevler' : null].filter(Boolean).join(' · ') || undefined }));
  const setType = (tur) => {
    const first = scopes[tur]?.[0]?.deger;
    const bothProjectTypes = ['proje', 'projeler'].includes(tur) && ['proje', 'projeler'].includes(scope.tur);
    const valid = bothProjectTypes && scope.kimlikler?.length === 1
      && scopes[tur]?.some((option) => option.deger === scope.kimlikler[0]);
    const kimlikler = bothProjectTypes ? (valid ? scope.kimlikler : []) : tur === 'projeler' || !first ? [] : [first];
    onChange(update(config, ['istek', 'kapsam'], { tur, kimlikler }));
  };
  const multi = scope.tur === 'projeler';
  const selected = new Set(scope.kimlikler ?? []);
  const projectLabel = (value) => studioScopeLabel(scopes[scope.tur] ?? [], value);
  const warnings = options.kapsamUyarilari ?? {};
  const chosen = scope.kimlikler?.length === 1 ? scopes[scope.tur]?.find((option) => option.deger === scope.kimlikler[0]) : null;
  const project = ['proje', 'projeler'].includes(scope.tur);
  const own = scope.tur === 'kisi' && chosen?.kendisi;
  return <Field label="Yetkili kapsam" id={id} hint={`${available.length} kapsam türü`}>
    <div className="ers-scope">
      <select className="ers-select" aria-labelledby={id} value={scope.tur ?? ''} onChange={(event) => setType(event.target.value)}>
        {available.map((type) => <option key={type} value={type}>{STUDIO_LABELS.kapsam[type]}</option>)}
      </select>
      {multi ? <SearchableSelect key="projeler" className="ers-scope-select" ariaLabel="Proje ekle" value="" placeholder={selected.size >= 25 ? 'En çok 25 proje' : 'Proje ekle'}
        options={choices.filter((choice) => !selected.has(choice.value))} disabled={disabled || selected.size >= 25} searchPlaceholder="Proje ara…"
        onChange={(value) => value && onChange(update(config, ['istek', 'kapsam'], { tur: 'projeler', kimlikler: [...selected, value] }))} />
        : <SearchableSelect key="tek-kapsam" className="ers-scope-select" ariaLabel={`${STUDIO_LABELS.kapsam[scope.tur] ?? 'Kapsam'} seçimi`}
          value={scope.kimlikler?.[0] ?? ''} options={choices} placeholder="Seçim yapın" searchPlaceholder="Ara…" disabled={disabled}
          onChange={(value) => onChange(update(config, ['istek', 'kapsam'], { tur: scope.tur, kimlikler: value ? [value] : [] }))} />}
    </div>
    {multi && <ul className="ers-token-list" aria-label="Seçili projeler">
      {[...selected].map((value) => {
        const project = scopes[scope.tur]?.find((option) => option.deger === value);
        const partial = project?.erisim === 'kismi';
        const label = projectLabel(value) + (partial ? ' · Yalnızca görünür görevler' : '');
        return <li key={value} className="ers-token">
          {project?.ust && <span className="ers-token-code">{project.ust}</span>}
          <span className="ers-token-name" title={label}>{project?.etiket ?? label}</span>
          {partial && <small title="Yalnızca görünür görevler">Kısmi</small>}
          <button type="button" aria-label={`${label} projesini çıkar`}
            onClick={() => onChange(update(config, ['istek', 'kapsam'], { tur: 'projeler', kimlikler: [...selected].filter((item) => item !== value) }))}>
            <Icons.Close size={12} />
          </button>
        </li>;
      })}
      {!selected.size && <li className="ers-token-empty">Henüz proje seçilmedi.</li>}
    </ul>}
    {(warnings.projeListesiKisaltildi || warnings.kadroListesiKisaltildi) && <p className="ers-hint">Liste uzun olduğu için kısaltıldı. Arama yalnızca gösterilen seçenekleri kapsar.</p>}
    {onOutlook && chosen && (project || own) && <button type="button" className="btn ghost sm ers-field-action" disabled={disabled} onClick={() => onOutlook({ projectId: project ? chosen.deger : null, focus: own ? 'mine' : 'all' })}><Icons.Compass size={13} aria-hidden="true" /> Karar Destek’te öngörüye bak</button>}
  </Field>;
}

/** Raporu yazan model: kullanıcı teknik adı değil, ne kazandığını görür. Yalnızca kurulumda açık olan seçenekler listelenir. */
function ModelField({ choices, config, onChange }) {
  const id = useId();
  const current = choices.find(({ kimlik }) => kimlik === config.yazim.model);
  return <Field label="Yazım modeli" id={id}>
    <Segmented labelledBy={id} describedBy={current && `${id}-aciklama`} name={`${id}-model`} value={config.yazim.model}
      items={choices.map(({ kimlik, etiket }) => ({ value: kimlik, label: etiket, icon: MODEL_ICONS[kimlik] }))}
      onChange={(model) => onChange(update(config, ['yazim', 'model'], model))} />
    {current && <small className="ers-hint" id={`${id}-aciklama`}>{current.aciklama}</small>}
  </Field>;
}

function DetailField({ config, onChange }) {
  const id = useId();
  const value = config.istek.ayrinti ?? 'standart';
  const notes = config.istek.notlar === 'dahil';
  // 4I-E3A: kartlardaki sınırlar sunucunun kanıt seçimiyle aynı sabitten okunur (`STUDIO_DETAIL_EVIDENCE_LIMITS`).
  return <Field label="Ayrıntı düzeyi" id={id} hint="Uzunluğu, kanıt önceliğini ve ekleri belirler">
    <div className="ers-option-cards has-icons" role="radiogroup" aria-labelledby={id}>
      {STUDIO_OPTIONS.ayrintilar.map((level) => {
        const limits = STUDIO_DETAIL_EVIDENCE_LIMITS[level];
        const Icon = Icons[DETAIL_ICONS[level]];
        return <label key={level} className={`ers-option-card${value === level ? ' is-active' : ''}`}>
          <input type="radio" name={`${id}-ayrinti`} value={level} checked={value === level} onChange={() => onChange(update(config, ['istek', 'ayrinti'], level))} />
          <Icon size={16} aria-hidden="true" />
          <strong>{STUDIO_LABELS.ayrinti[level]}</strong>
          <small>{STUDIO_LABELS.ayrintiAciklama[level]}</small>
          <span className="ers-option-meta">Anlatı için en çok {NUMBER.format(limits.maxSelectedTasks)} görev{notes ? ` · ${NUMBER.format(limits.maxSelectedNotes)} not` : ''}</span>
        </label>;
      })}
    </div>
    {/* Ek A kanıt paketindeki görevlerden kurulur; paket bu sınırla kesildiği için toplu görsellerle aynı söylenmez. */}
    <small className="ers-hint">Gösterge kartları, proje tablosu, termin grafiği ve toplamlar bu sınırdan bağımsız olarak bütün yetkili kapsamı yansıtır. Ek A ise yalnızca bu sınır içinde kanıta alınan görevleri listeler.</small>
  </Field>;
}

function TaskSelectionField({ config, onChange }) {
  const id = useId();
  const selection = config.istek.gorev_secimi ?? { oncelik: 'tum', odaklar: [] };
  const write = (next) => {
    const normalized = { oncelik: next.oncelik ?? 'tum', odaklar: next.odaklar ?? [] };
    const request = { ...config.istek };
    if (normalized.oncelik === 'tum' && !normalized.odaklar.length) delete request.gorev_secimi;
    else request.gorev_secimi = normalized;
    onChange({ ...config, istek: request });
  };
  return <fieldset className="ers-group">
    <legend>Anlatıda ayrıntılı ele alınacak görevler</legend>
    <p className="ers-group-note"><Icons.Info size={13} aria-hidden="true" /> Bu seçim anlatıda ele alınan görevleri ve Ekler’deki görev tablosunu daraltır. Gösterge kartları, proje özeti, grafik ve toplamlar bütün yetkili kapsamı yansıtır. Hedef tarihi geçmiş yüksek ya da kritik işlere seçimden bağımsız olarak öncelik verilir. Kanıt sınırı nedeniyle dışarıda kalan risklerin sayısı raporda belirtilir.</p>
    <Field label="Öncelik eşiği" id={id}>
      <Segmented labelledBy={id} name={`${id}-oncelik`} value={selection.oncelik}
        items={STUDIO_OPTIONS.oncelikEsikleri.map((value) => ({ value, label: STUDIO_LABELS.oncelik[value], priority: THRESHOLD_PRIORITIES[value] }))}
        onChange={(oncelik) => write({ ...selection, oncelik })} />
    </Field>
    <Field label="Görev odakları" hint="Seçilmezse bütün durumlar">
      <div className="ers-chips" role="group" aria-label="Görev odakları">
        {STUDIO_OPTIONS.gorevOdaklari.map((lens) => {
          const on = selection.odaklar.includes(lens);
          const Icon = Icons[LENS_ICONS[lens]];
          return <button key={lens} type="button" className={`ers-chip${on ? ' is-active' : ''}`} aria-pressed={on}
            onClick={() => write({ ...selection, odaklar: on ? selection.odaklar.filter((item) => item !== lens) : [...selection.odaklar, lens] })}>
            <Icon size={12} aria-hidden="true" />{STUDIO_LABELS.odaklar[lens]}
          </button>;
        })}
      </div>
    </Field>
  </fieldset>;
}

function NarrativeField({ config, onChange }) {
  const id = useId();
  const request = config.istek;
  const text = config.yazim.yonetici_istegi ?? '';
  const invalidText = !normalizeUntrustedShortText(text, REPORT_EDITORIAL_REQUEST_MAX_CHARS).ok;
  const edit = useStudioTextEdit(text, REPORT_EDITORIAL_REQUEST_MAX_CHARS, (value) => onChange(update(config, ['yazim', 'yonetici_istegi'], value)));
  return <fieldset className="ers-group">
    <legend>Anlatı odağı ve okur</legend>
    <Field label="Yönetim odağı" id={`${id}-odak`} hint="Risk ve gecikme her durumda Yönetici Değerlendirmesi'nde anılır">
      <Segmented labelledBy={`${id}-odak`} name={`${id}-odak-r`} value={request.odak ?? 'dengeli'}
        items={STUDIO_OPTIONS.odaklar.map((value) => ({ value, label: STUDIO_LABELS.odak[value], icon: FOCUS_ICONS[value] }))}
        onChange={(odak) => onChange(update(config, ['istek', 'odak'], odak))} />
    </Field>
    <div className="ers-two">
      <label className="ers-field">
        <span className="ers-field-label">Okur kitlesi</span>
        <select className="ers-select" value={config.yazim.hedef_kitle ?? 'ust_yonetim'} onChange={(event) => onChange(update(config, ['yazim', 'hedef_kitle'], event.target.value))}>
          {REPORT_AUDIENCES.map((value) => <option key={value} value={value}>{STUDIO_LABELS.hedefKitle[value]}</option>)}
        </select>
      </label>
      <label className="ers-field">
        <span className="ers-field-label">Üslup</span>
        <select className="ers-select" value={config.yazim.uslup ?? 'analitik'} onChange={(event) => onChange(update(config, ['yazim', 'uslup'], event.target.value))}>
          {REPORT_PROSE_STYLES.map((value) => <option key={value} value={value}>{STUDIO_LABELS.uslup[value]}</option>)}
        </select>
      </label>
    </div>
    <label className="ers-field">
      <span className="ers-field-head"><span className="ers-field-label">Ek editoryal istek (isteğe bağlı)</span>
        <span className="ers-field-hint">{Array.from(text).length}/{REPORT_EDITORIAL_REQUEST_MAX_CHARS}</span></span>
      <textarea className="ers-textarea" rows={3} {...edit.inputProps}
        aria-invalid={invalidText || undefined} aria-describedby={invalidText || edit.rejected ? `${id}-istek-hata` : undefined}
        placeholder="Örn. Kuzey hattındaki koordinasyon ihtiyacını daha görünür anlat." />
      {(invalidText || edit.rejected) && <small className="ers-field-error" id={`${id}-istek-hata`} role="status">
        {invalidText ? SHORT_TEXT_ERROR : 'Karakter sınırına ulaşıldı.'}</small>}
      <small className="ers-hint">Yalnızca üslup ve vurguya uygulanır; kanıt, sayı, yetki ve zorunlu açıklamaları değiştiremez.</small>
    </label>
  </fieldset>;
}

function SectionsField({ loadingDraft, config, availability, onChange, error, structureHeadings }) {
  const id = useId();
  const closed = new Set(config.yazim.kapali_bolumler ?? []);
  const request = config.istek;
  // 4I-E2: zorunlu bölümler seçili yaklaşım ve yöneticinin başlıklarıyla görünür; kaynak atanmış bölüm buradan kapatılmaz.
  const rows = structureRows(config, request.kapsam?.tur ?? null, structureHeadings);
  const assignments = structureSectionAssignments(config, availability);
  const assigned = (sectionId) => !closed.has(sectionId) && assignments.has(sectionId);
  const mandatory = [...rows.filter((row) => !row.istegeBagli || assigned(row.kimlik)).map((row) => row.gorunenBaslik), SOURCE_NOTE_SECTION];
  const toggleSection = (sectionId) => onChange(toggleOptionalSection(config, sectionId, closed.has(sectionId)));
  const setComparison = (karsilastirma) => {
    const next = { ...request, karsilastirma };
    if (karsilastirma !== 'ozel_donem') delete next.karsilastirma_donemi;
    else next.karsilastirma_donemi = request.karsilastirma_donemi ?? { baslangic: '', bitis: '' };
    onChange({ ...config, istek: next }, null, ['karsilastirma', 'karsilastirma_donemi']);
  };
  return <fieldset className="ers-group">
    <legend>Bölümler ve karşılaştırma</legend>
    <div className="ers-locked-sections" aria-label="Zorunlu bölümler">
      {mandatory.map((title, index) => <span key={`${index}-${title}`} className="ers-locked"><Icons.Shield size={11} aria-hidden="true" />{title}</span>)}
    </div>
    <div className="ers-two">
      {STUDIO_OPTIONS.bolumler.map((sectionId) => {
        const open = !closed.has(sectionId);
        const { yalniz, paylasimli } = structureSectionConflicts(config, sectionId);
        const presentationConflict = sectionPresentationConflicts(config.sunum.bilesenler?.bolumler, { bolum: sectionId }).length > 0;
        const needsDecision = open && (yalniz.length > 0 || paylasimli.length > 0 || presentationConflict);
        const description = assigned(sectionId) ? 'Bu bölüme kaynak atanmış. Kapatmak için Yapı sekmesinde kaynakların yerleşimine karar verin.'
          : open && presentationConflict ? 'Kapatmak için Yapı sekmesinde bölümün biçim tercihine karar verin.'
          : needsDecision ? 'Kanıt varsa yazılır. Kapatmak için Yapı sekmesinde kayıtlı yerleşim kararını çözün.'
            : open ? 'Kanıt varsa yazılır; veri yoksa başlığıyla kaldırılır.' : 'Kapalı: zorunlu bütünlük açıklamaları zorunlu bölümlere taşınır.';
        return <ToggleField key={sectionId} {...SECTION_SWITCHES[sectionId]} label={rows.find((row) => row.kimlik === sectionId).gorunenBaslik}
          description={description} checked={open} disabled={needsDecision || (loadingDraft && open)} onChange={() => toggleSection(sectionId)} />;
      })}
    </div>
    <Field label="Dönem karşılaştırması" id={id} error={error} hint={request.karsilastirma === 'ozel_donem' ? 'Yalnızca tamamlanmış ve eşit uzunlukta dönemler' : undefined}>
      <Segmented labelledBy={id} name={`${id}-k`} value={request.karsilastirma ?? 'yok'}
        items={STUDIO_OPTIONS.karsilastirmalar.slice().sort((a, b) => (a === 'yok' ? -1 : b === 'yok' ? 1 : 0)).map((value) => ({ value, label: STUDIO_LABELS.karsilastirma[value], icon: COMPARISON_ICONS[value] }))}
        onChange={setComparison} />
      {request.karsilastirma === 'ozel_donem' && <div className="ers-range">
        <label><span>Başlangıç</span><input type="date" aria-label="Karşılaştırma dönemi başlangıcı" value={request.karsilastirma_donemi?.baslangic ?? ''}
          onChange={(event) => onChange(update(config, ['istek', 'karsilastirma_donemi'], { ...request.karsilastirma_donemi, baslangic: event.target.value }))} /></label>
        <label><span>Bitiş</span><input type="date" aria-label="Karşılaştırma dönemi bitişi" value={request.karsilastirma_donemi?.bitis ?? ''}
          onChange={(event) => onChange(update(config, ['istek', 'karsilastirma_donemi'], { ...request.karsilastirma_donemi, bitis: event.target.value }))} /></label>
      </div>}
    </Field>
  </fieldset>;
}

function NotesField({ config, onChange }) {
  const on = config.istek.notlar === 'dahil';
  return <fieldset className="ers-group">
    <legend>Görev notları</legend>
    <ToggleField icon="Message" tone="teal" label="Bu rapor için yetkili görev notlarını kullan"
      description="Notlar yalnızca bu rapor için okunur ve yalnızca görmeye yetkili olduğunuz görevlerden alınır. Notlar kaydı yazan kişinin bildirimidir; raporda doğrulanmış olgu gibi sunulmaz. Rızayı geri çekmek notlarla hazırlanmış taslağı siler."
      checked={on} onChange={(value) => onChange(update(config, ['istek', 'notlar'], value ? 'dahil' : 'haric'))} />
  </fieldset>;
}

function PresentationCard({ visible, config, onChange, structureHeadings, loadingDraft }) {
  const id = useId();
  const sunum = config.sunum;
  const selectedCover = useRef(null);
  const title = config.kunye?.baslik ?? '';
  const subtitle = config.kunye?.alt_baslik ?? '';
  const invalidTitle = !normalizeUntrustedShortText(title, STUDIO_TITLE_MAX_CHARS).ok;
  const invalidSubtitle = !normalizeUntrustedShortText(subtitle, STUDIO_SUBTITLE_MAX_CHARS).ok;
  const editTitle = useStudioTextEdit(title, STUDIO_TITLE_MAX_CHARS, (value) => onChange(update(config, ['kunye', 'baslik'], value)));
  const editSubtitle = useStudioTextEdit(subtitle, STUDIO_SUBTITLE_MAX_CHARS, (value) => onChange(update(config, ['kunye', 'alt_baslik'], value)));
  const appendix = appendixPresentation(config, structureHeadings);
  const components = studioPresentationComponents(config, structureHeadings);
  const setAppendix = (value) => onChange(update(config, ['sunum', 'ekler'], value));
  return <section className="ers-presentation" aria-labelledby={`${id}-baslik`}>
    <div className="ers-section-head">
      <h3 id={`${id}-baslik`} tabIndex={-1}>Sunum ve kapak</h3>
      <p>Görsel sunum, sunucunun hazırladığı kart, tablo, grafik ve eklerin rapora girip girmeyeceğini belirler. Sayılar her zaman yetkili kayıtlardan sunucuda hesaplanır; veri yoksa bileşen oluşturulmaz.</p>
    </div>
    <Field label="Görsel sunum" id={id}>
      <div className="ers-option-cards" role="radiogroup" aria-labelledby={id}>
        {STUDIO_OPTIONS.gorseller.map((value) => <label key={value} className={`ers-option-card ers-visual-option${sunum.gorseller === value ? ' is-active' : ''}`}>
          <input type="radio" name={`${id}-g`} value={value} checked={sunum.gorseller === value} onChange={() => onChange(update(config, ['sunum', 'gorseller'], value))} />
          <PresentationAnatomy visuals={value} appendix={appendixPresentation(config, structureHeadings, value).durum === 'kosullu'} />
          <strong>{STUDIO_LABELS.gorseller[value]}</strong>
          <small>{STUDIO_LABELS.gorsellerAciklama[value]}</small>
        </label>)}
      </div>
    </Field>
    <div className="ers-field">
      <div className="ers-field-head">
        <span className="ers-field-label" id={`${id}-bilesenler`}>Rapora girecek sunucu bileşenleri</span>
        <span className="ers-field-hint">Anlatıyı her bölümde Bilgin yazar</span>
      </div>
      <ul className="ers-components" aria-labelledby={`${id}-bilesenler`}>
        {components.map((component) => {
          const state = COMPONENT_STATES[component.durum];
          const Icon = Icons[state.simge];
          return <li key={component.kimlik} className={`ers-component is-${component.durum}`}>
            <span className="ers-component-mark" aria-hidden="true"><Icon size={12} /></span>
            <span className="ers-component-head"><strong>{component.etiket}</strong><span className="ers-component-state">{state.etiket}</span></span>
            <small>{component.aciklama}</small>
          </li>;
        })}
      </ul>
    </div>
    <ToggleField icon="Table" tone="teal" label="Ekler" description={appendix.aciklama} checked={appendix.durum === 'kosullu'}
      disabled={!appendix.uygulanabilir} onChange={setAppendix} />
    {appendix.desteksizTercih && <button type="button" className="btn sm" onClick={() => {
      selectedCover.current?.focus();
      setAppendix(false);
    }}><Icons.Close size={13} aria-hidden="true" /> Ek tercihini kapat</button>}
    <SmartComponentsField config={config} onChange={onChange} structureHeadings={structureHeadings} loadingDraft={loadingDraft} />
    {sunum.gorseller !== 'duzyazi_agirlikli' && <DocumentVisualsField config={config} onChange={onChange} />}
    <Field label="Kurumsal kapak" id={`${id}-k`} hint="Uygulama temasından bağımsızdır">
      <div className="ers-cover-picker" role="radiogroup" aria-labelledby={`${id}-k`}>
        {STUDIO_OPTIONS.kapaklar.map((variant) => <label key={variant} className={`ers-cover-option${sunum.kapak === variant ? ' is-active' : ''}`}>
          <input ref={sunum.kapak === variant ? selectedCover : null} type="radio" name={`${id}-kapak`} value={variant} checked={sunum.kapak === variant} onChange={() => onChange(update(config, ['sunum', 'kapak'], variant))} />
          <CoverPreview visible={visible} variant={variant} reportType={config.istek.rapor_turu} title={config.kunye?.baslik || DEFAULT_REPORT_TITLE} subtitle={config.kunye?.alt_baslik} size="xs" decorative />
          <span>{STUDIO_LABELS.kapak[variant]}</span>
        </label>)}
      </div>
    </Field>
    <div className="ers-two">
      <label className="ers-field">
        <span className="ers-field-label">Kapak başlığı</span>
        <input className="ers-input" type="text" placeholder={DEFAULT_REPORT_TITLE} {...editTitle.inputProps}
          aria-invalid={invalidTitle || undefined} aria-describedby={invalidTitle || editTitle.rejected ? `${id}-baslik-hata` : undefined} />
        {(invalidTitle || editTitle.rejected) && <small className="ers-field-error" id={`${id}-baslik-hata`} role="status">
          {invalidTitle ? SHORT_TEXT_ERROR : 'Karakter sınırına ulaşıldı.'}</small>}
      </label>
      <label className="ers-field">
        <span className="ers-field-label">Alt başlık</span>
        <input className="ers-input" type="text" placeholder="İsteğe bağlı" {...editSubtitle.inputProps}
          aria-invalid={invalidSubtitle || undefined} aria-describedby={invalidSubtitle || editSubtitle.rejected ? `${id}-alt-baslik-hata` : undefined} />
        {(invalidSubtitle || editSubtitle.rejected) && <small className="ers-field-error" id={`${id}-alt-baslik-hata`} role="status">
          {invalidSubtitle ? SHORT_TEXT_ERROR : 'Karakter sınırına ulaşıldı.'}</small>}
      </label>
    </div>
  </section>;
}

/** Bütün belgeye uygulanan grafik ölçüsü ve karşılaştırma tablosunun boyutları; ikisi de rapor hazırlanmadan önce seçilir. */
function DocumentVisualsField({ config, onChange }) {
  const id = useId();
  // Alanı taşımayan eski taslakta proje tablosu eski biçimiyle yazılır; seçim değişince yeni tabloya geçilir.
  const legacy = !config.sunum.karsilastirma_tablosu;
  const compared = config.sunum.karsilastirma_tablosu ?? ['proje'];
  const scale = config.sunum.grafik_olcusu ?? 'normal';
  return <>
    {studioComponentsEnabled(config) && <Field label="Grafik ölçüsü" id={`${id}-o`} hint="Bütün grafiklere uygulanır">
      <Segmented labelledBy={`${id}-o`} describedBy={`${id}-o-aciklama`} name={`${id}-olcu`} value={scale}
        items={STUDIO_OPTIONS.grafikOlculeri.map((value) => ({ value, label: STUDIO_LABELS.grafikOlcusu[value] }))}
        onChange={(value) => onChange(update(config, ['sunum', 'grafik_olcusu'], value))} />
      <small className="ers-hint" id={`${id}-o-aciklama`}>{STUDIO_LABELS.grafikOlcusuAciklama[scale]}</small>
    </Field>}
    <Field label="Karşılaştırma tablosu" id={`${id}-t`} hint={legacy ? 'Bu taslakta önceki proje tablosu kullanılır' : compared.length ? 'Seçilenler tek tabloda' : 'Tablo eklenmez'}>
      <div className="ers-chips" role="group" aria-labelledby={`${id}-t`} aria-describedby={`${id}-t-aciklama`}>
        {STUDIO_OPTIONS.karsilastirmaBoyutlari.map((value) => {
          const on = compared.includes(value);
          return <button key={value} type="button" className={`ers-chip${on ? ' is-active' : ''}`} aria-pressed={on}
            onClick={() => onChange(update(config, ['sunum', 'karsilastirma_tablosu'], STUDIO_OPTIONS.karsilastirmaBoyutlari.filter((item) => (item === value ? !on : compared.includes(item)))))}>
            {on && <Icons.Check size={12} aria-hidden="true" />}{STUDIO_LABELS.karsilastirmaTablosu[value]}</button>;
        })}
      </div>
      <small className="ers-hint" id={`${id}-t-aciklama`}>Açık iş, gecikme payı, ortalama gecikme ve zamanında tamamlama yan yana gelir. En az iki satırı olan boyut yazılır.</small>
    </Field>
  </>;
}

/**
 * Sunum seçeneğinin şematik sayfa çizimi (yalnızca süs; ekran okuyucudan gizlidir). İçerik önizlemesi değildir:
 * hangi bileşen sınıfının yer alabileceğini soyut şekillerle gösterir; aynı bilgi kartın metninde de vardır.
 */
function PresentationAnatomy({ visuals, appendix }) {
  const data = visuals !== 'duzyazi_agirlikli';
  return <span className="ers-anatomy" aria-hidden="true">
    <span className="ers-anatomy-page">
      <i className="is-heading" />
      {data && <span className="ers-anatomy-cards"><i /><i /><i /></span>}
      <i /><i className="is-short" />
      {data ? <span className="ers-anatomy-chart"><i /><i /><i /></span> : <><i /><i /><i className="is-short" /></>}
      {data && <span className="ers-anatomy-table"><i /><i /></span>}
    </span>
    {appendix && <span className="ers-anatomy-page is-appendix">
      <i className="is-heading" />
      <span className="ers-anatomy-table"><i /><i /><i /><i /></span>
    </span>}
  </span>;
}

/**
 * 4I-E3B/C akıllı bileşen önerisi: açıkken Bilgin tek yazım çağrısında bölüm başına alt başlık, liste, tablo, gösterge
 * kartı, grafik ve vurgu kutusu önerir; sayısal değerleri sunucu yetkili kayıtlardan çözer. Özelleştirilmiş yapıda
 * yönetici her bölüm için izinli biçimleri daraltabilir; anlatı her bölümde kalır.
 */
function SmartComponentsField({ config, onChange, structureHeadings, loadingDraft }) {
  const enabled = studioComponentsEnabled(config);
  const sections = enabled ? studioComponentSections(config, structureHeadings) : [];
  const custom = config.yapi?.kip === 'ozel';
  return <div className="ers-smart-components">
    <ToggleField icon="Sparkles" tone="violet" label="Akıllı rapor bileşenleri" disabled={loadingDraft} checked={enabled} onChange={(value) => onChange(setStudioComponents(config, value))}
      description={enabled
        ? 'Bilgin bölümlere uygun alt başlık, liste, tablo, gösterge kartı, grafik ve vurgu kutusu önerir. Sunucu ölçüleri yetkili kayıtlardan hesaplar. Önerilen metinleri ve etiketleri kanıtlarla karşılaştırın. Uygun olmayan öneriler incelemede gösterilir.'
        : 'Kapalı: rapor bugünkü anlatı ve sunucu bileşenleriyle üretilir.'} />
    {enabled && !custom && <p className="ers-hint ers-smart-hint">Bölüm bazında biçim seçimi özelleştirilmiş rapor yapısında kullanılabilir; akıllı yapıda Bilgin bütün uygun biçimleri değerlendirir.</p>}
    {enabled && custom && sections.length > 0 && <div className="ers-smart-sections" role="group" aria-label="Bölüm bazında izinli biçimler">
      {sections.map((section) => <details key={section.kimlik} className="ers-smart-section">
        <summary>
          <strong>{section.baslik}</strong>
          <span>{section.varsayilan ? 'Bütün uygun biçimler' : `${section.secili.length} biçim seçili · anlatı her zaman`}</span>
          <Icons.ChevronDown size={14} aria-hidden="true" />
        </summary>
        <div className="ers-smart-chips">
          {studioComponentChoices(config, section.kimlik).map((type) => {
            const on = section.secili.includes(type);
            return <button key={type} type="button" className={`ers-smart-chip${on ? ' is-on' : ''}`} aria-pressed={on}
              disabled={loadingDraft || (type === 'alt_baslik' && !section.secili.some((item) => item !== type))}
              aria-label={`${section.baslik}: ${REPORT_COMPONENT_TYPE_LABELS[type]}`} onClick={() => onChange(toggleStudioComponent(config, section.kimlik, type))}>
              {on ? <Icons.Check size={11} aria-hidden="true" /> : <Icons.Plus size={11} aria-hidden="true" />}{REPORT_COMPONENT_TYPE_LABELS[type]}
            </button>;
          })}
        </div>
      </details>)}
    </div>}
  </div>;
}

function ToggleField({ label, icon, tone, description, checked, onChange, disabled = false }) {
  const id = useId();
  const Icon = Icons[icon];
  return <button type="button" role="switch" aria-checked={checked} aria-labelledby={id}
    aria-describedby={description ? `${id}-aciklama` : undefined} disabled={disabled} className="toggle-field ers-toggle" onClick={() => onChange(!checked)}>
    <SwitchTrack />
    <span className="toggle-field-text"><strong><Icon size={14} className={`tone-${tone}`} aria-hidden="true" /><span id={id}>{label}</span></strong>{description && <small id={`${id}-aciklama`}>{description}</small>}</span>
  </button>;
}
