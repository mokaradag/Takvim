'use client';
import React, { useId, useMemo, useRef, useState } from 'react';
import { ReportRequestError, resolveReportPeriod } from '../../../../domain/ai/report/reportRequest.js';
import { businessDate } from '../../../../domain/calendar/businessDate.js';
import { Icons } from '../../../../components/icons';
import { SearchableSelect } from '../../../../components/SearchableSelect';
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
import { appendixPresentation, formatDayRange, preflightStudioConfig, sectionNumber, setStudioComponents, studioComponentChoices, studioComponentSections, studioComponentsEnabled, studioPresentationComponents, summarizeStudioConfig, studioScopeLabel, studioSourceNoteError, toggleStudioComponent } from './studioModel.js';
import { REPORT_COMPONENT_TYPE_LABELS, sectionPresentationConflicts } from '../../../../domain/ai/report/reportComponentComposition.js';
import { StudioSources } from './StudioSources.jsx';
import { inspectionPlacement } from './studioSourceInspection.js';
import { StudioStructure } from './StudioStructure.jsx';
import { dropSourceMappings, structurePlacementSummary, structureReportPlan, structureRows, structureSectionAssignments, structureSectionConflicts, structureSourceAvailability, toggleOptionalSection } from './studioStructureModel.js';
import { useStudioTextEdit } from './studioTextEdit.js';
import { CoverPreview, DEFAULT_REPORT_TITLE } from './StudioVisuals.jsx';

/**
 * Yapılandır aşaması. Varsayılan görünüm yalnızca temel seçimleri gösterir; gelişmiş seçenekler açık başlıklı
 * bölümlerde, her birinin gerçek etkisi kısa metinle anlatılarak sunulur. Yetkili kapsam seçenekleri yalnızca
 * sunucudan gelir; burada yetki kararı verilmez.
 *
 * 4I-E3A: sunum ve kapak tercihleri gelişmiş panelden çıkarılıp görünür karta taşındı; kart, seçili sunumda hangi
 * sunucu bileşeninin rapora girdiğini (dahil, veriye bağlı, yok) yapılandırmadan türetir. "Rapor planı" kartı bölüm
 * sırasını, kaynak atamalarını ve bileşenlerin yerini aynı kaynaklardan gösterir; sayı ya da içerik önizlemesi
 * uydurulmaz ve sekiz bileşen türü için işlevsiz denetim eklenmez.
 */

const PRESET_ICONS = Object.freeze({ ust_yonetim_ozeti: 'Briefcase', aylik_faaliyet: 'Calendar', risk_oncelik: 'Alert', kapsamli_direktorluk: 'Layers' });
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

export function StudioConfigure({ options, config, onChange, onPreset, onGenerate, generateButton, hasDraft, dirtyConfig, onResume, canResume = true, busy, now, sources = null, placementSession = null, placementScopePending = false, loadingDraft = false, configurationDraftId = null, onReloadStructure, onSourcesChange = null, onSourceFailure = null }) {
  const [advanced, setAdvanced] = useState(false);
  const structureHeadings = options?.yapiBasliklari;
  const check = useMemo(() => preflightStudioConfig(config, { now: new Date(now), structureHeadings }), [config, now, structureHeadings]);
  const request = config.istek;
  const today = businessDate(new Date(now));
  const period = useMemo(() => {
    try {
      const { dateFrom, dateTo } = resolveReportPeriod(request.rapor_turu, request.donem, today);
      return { baslangic: dateFrom, bitis: dateTo };
    } catch (error) {
      if (error instanceof ReportRequestError) return null;
      throw error;
    }
  }, [request.rapor_turu, request.donem, today]);
  const summary = useMemo(() => summarizeStudioConfig(config, { options, normalized: check.normalized, period, errorField: check.field }), [config, options, check, period]);
  const modelChoices = options.modeller ?? [];
  const advancedCount = [
    request.gorev_secimi ? 1 : 0,
    request.odak && request.odak !== 'dengeli' ? 1 : 0,
    config.yazim.kapali_bolumler?.length ? 1 : 0,
    request.karsilastirma && request.karsilastirma !== 'yok' ? 1 : 0,
    request.notlar === 'dahil' ? 1 : 0,
    config.yazim.yonetici_istegi ? 1 : 0,
    config.yazim.model !== 'otomatik' ? 1 : 0,
    config.yazim.hedef_kitle && config.yazim.hedef_kitle !== REPORT_EDITORIAL_DEFAULTS.hedef_kitle ? 1 : 0,
    config.yazim.uslup && config.yazim.uslup !== REPORT_EDITORIAL_DEFAULTS.uslup ? 1 : 0
  ].reduce((sum, value) => sum + value, 0);
  const noModel = modelChoices.length === 0;
  // 4I-E1: ek kaynak yüklenirken ya da ek bilgi geçersizken rapor oluşturulmaz (metin sessizce kırpılmaz).
  const sourcesOpen = Boolean(sources && onSourcesChange && options.kaynaklar?.durum === 'acik');
  const availability = structureSourceAvailability(config, sources, sourcesOpen, placementSession, performance.now());
  const { staleIds, verifying } = availability;
  const sourcesBlocked = placementScopePending || verifying || (sourcesOpen && Boolean(studioSourceNoteError(sources.ekBilgi)));
  const sourceSummary = sourcesOpen ? [
    sources.belgeSayisi > 0 ? `${sources.belgeSayisi} belge` : null,
    sources.ekBilgi?.trim() ? 'ek bilgi' : null
  ].filter(Boolean).join(' · ') : '';
  const selectedModelAvailable = modelChoices.some((choice) => choice.kimlik === config.yazim.model);
  // 4I-E2: yerleşimde anılan kaynak artık yoksa (silinmiş, süresi dolmuş, boşaltılmış) karar yöneticiden beklenir.
  const placementSummary = structurePlacementSummary(config, availability);
  // 4I-E3A: plan yalnızca kurumsal stil başlıkları yüklendiğinde gösterilir; aksi hâlde yapı kartı durumu açıklar.
  const plan = structureHeadings === null ? null : structureReportPlan(config, request.kapsam?.tur ?? null, structureHeadings, {
    availability, structured: check.ok ? Boolean(check.normalized.yapi) : undefined
  });

  return <div className="ers-configure">
    <fieldset className="ers-configure-main" disabled={busy} aria-label="Rapor yapılandırması">
      <section className="ers-presets" aria-labelledby="ers-presets-title">
        <div className="ers-section-head">
          <h3 id="ers-presets-title">Hazır ayarlar</h3>
          <p>Bir başlangıç seçin; her ayarı sonra değiştirebilirsiniz. Kapsam ve not rızası korunur. Aylık ayar geçen ayı seçer ve varsa özel karşılaştırmayı sıfırlar.</p>
        </div>
        <div className="ers-preset-grid">
          {STUDIO_PRESETS.map((preset) => {
            const Icon = Icons[PRESET_ICONS[preset.kimlik]] ?? Icons.Sparkle;
            return <button key={preset.kimlik} type="button" className="ers-preset" onClick={() => onPreset(preset.kimlik)}>
              <span className="ers-preset-icon" aria-hidden="true"><Icon size={16} /></span>
              <span className="ers-preset-copy"><strong>{preset.etiket}</strong><small>{preset.aciklama}</small></span>
            </button>;
          })}
        </div>
      </section>

      <section className="ers-card" aria-labelledby="ers-basic-title">
        <div className="ers-section-head"><h3 id="ers-basic-title">Rapor</h3></div>
        <PeriodField today={today} config={config} onChange={onChange} error={check.ok ? null : (check.field === 'donem' ? check.message : null)}
          resolved={period} />
        <ScopeField options={options} config={config} onChange={onChange} disabled={busy} />
        <DetailField config={config} onChange={onChange} />
      </section>

      {sourcesOpen && <StudioSources options={options.kaynaklar} value={sources} onChange={onSourcesChange} onFailure={onSourceFailure} locked={busy} loadingDraft={loadingDraft}
        describePlacement={(sourceId) => placementSession && placementSession !== sources.oturum ? 'Kaynak yerleşimi henüz doğrulanmadı.' : inspectionPlacement(config, sourceId, structureHeadings === null ? [] : structureRows(config, request.kapsam?.tur ?? null, structureHeadings))} />}

      {structureHeadings === null
        ? <section className="ers-card"><h3>Rapor yapısı ve kaynak yerleşimi</h3>
          <p role="status">Kurumsal rapor stili yüklenemediği için bölüm düzeni şu anda değiştirilemiyor.</p>
          {staleIds.length > 0 && <button type="button" className="btn sm" onClick={() => onChange(dropSourceMappings(config, staleIds))}>Yerleşimden kaldır</button>}
          {onReloadStructure && <button type="button" className="btn sm" onClick={onReloadStructure}>Rapor yapısını yeniden yükle</button>}</section>
        : <StudioStructure config={config} onChange={onChange} structureHeadings={structureHeadings} scopeType={request.kapsam?.tur ?? null} availability={availability}
          error={!check.ok && check.field === 'yapi' ? { message: check.message, path: check.path } : null} locked={busy} loadingDraft={loadingDraft}
          configurationDraftId={configurationDraftId} invalidNote={sourcesOpen && Boolean(sources?.ekBilgi?.trim() && studioSourceNoteError(sources.ekBilgi))} />}

      <PresentationCard loadingDraft={loadingDraft} config={config} onChange={onChange} structureHeadings={structureHeadings} />

      {plan && <ReportPlanCard plan={plan} loading={loadingDraft} scopeMissing={!request.kapsam?.kimlikler?.length}
        structureError={!check.ok && check.field === 'yapi'} />}

      <section className={`ers-advanced${advanced ? ' is-open' : ''}`}>
        <button type="button" className="ers-advanced-toggle" aria-expanded={advanced} aria-controls="ers-advanced-panel" onClick={() => setAdvanced((value) => !value)}>
          <span className="ers-advanced-icon" aria-hidden="true"><Icons.Settings size={15} /></span>
          <span className="ers-advanced-copy">
            <strong>Gelişmiş seçenekler</strong>
            <small>Görev seçimi, anlatı odağı, bölümler, karşılaştırma, görev notları ve model</small>
          </span>
          {advancedCount > 0 && <span className="ers-count" aria-label={`${advancedCount} özelleştirme`}>{advancedCount}</span>}
          <Icons.ChevronDown size={16} className="ers-advanced-chevron" aria-hidden="true" />
        </button>
        {advanced && <div id="ers-advanced-panel" className="ers-advanced-panel">
          <TaskSelectionField config={config} onChange={onChange} />
          <NarrativeField config={config} onChange={onChange} />
          <SectionsField loadingDraft={loadingDraft} config={config} availability={availability} onChange={onChange} structureHeadings={structureHeadings} error={!check.ok && check.field === 'karsilastirma' ? check.message : null} />
          <NotesField config={config} onChange={onChange} />
          <ModelField choices={modelChoices} config={config} onChange={onChange} />
        </div>}
      </section>
    </fieldset>

    <aside className="ers-configure-side" aria-label="Rapor özeti" tabIndex={-1}>
      <div className="ers-summary">
        <div className="ers-summary-cover">
          <CoverPreview variant={config.sunum.kapak} reportType={request.rapor_turu} title={config.kunye?.baslik || DEFAULT_REPORT_TITLE} subtitle={config.kunye?.alt_baslik}
            period={period ? formatDayRange(period.baslangic, period.bitis) : ''}
            scope={summary.find((line) => line.kimlik === 'kapsam')?.deger.replace(/^[^:]+:\s*/u, '') ?? ''} size="sm" />
        </div>
        <dl className="ers-summary-list">
          {summary.filter((line) => line.deger !== null).map((line) => <div key={line.kimlik}><dt>{line.etiket}</dt><dd>{line.deger}</dd></div>)}
          {sourceSummary && <div><dt>Ek kaynaklar</dt><dd>{sourceSummary}</dd></div>}
          {placementSummary && <div><dt>Kaynak yerleşimi</dt><dd>{placementSummary}</dd></div>}
        </dl>
        {!check.ok && <p className="ers-field-error" role="status"><Icons.Alert size={13} aria-hidden="true" /> {check.message}</p>}
        {noModel && <p className="ers-field-error" role="status"><Icons.Shield size={13} aria-hidden="true" /> Bu kurulumda yönetici raporu yazmak için nitelendirilmiş bir model tanımlı değil. Sistem yöneticiniz rapor modelini nitelendirip etkinleştirdiğinde rapor oluşturabilirsiniz.</p>}
        {!noModel && !selectedModelAvailable && <p className="ers-field-error" role="status">Oluşturmak için Gelişmiş seçenekler bölümünden kullanılabilir bir yazım modeli seçin.</p>}
        {staleIds.length > 0 && <p className="ers-field-error" role="status"><Icons.Alert size={13} aria-hidden="true" /> Kaynak yerleşiminde artık bulunmayan kaynak var. Rapor yapısı kartında bu kararları kaldırın.</p>}
        {sourcesOpen && sources.yukleniyor && <p className="ers-hint" role="status">Kaynak işlemi tamamlandığında rapor oluşturabilir veya taslağa dönebilirsiniz.</p>}
        <button ref={generateButton} type="button" className="ers-generate" onClick={onGenerate} disabled={busy || !check.ok || !selectedModelAvailable || sourcesBlocked || staleIds.length > 0}>
          <Icons.Sparkles size={16} aria-hidden="true" />
          <span>{hasDraft ? 'Raporu yeniden oluştur' : 'Rapor oluştur'}</span>
        </button>
        {hasDraft && <button type="button" className="btn ers-resume" onClick={onResume} disabled={busy || !canResume}>
          <Icons.Edit size={14} aria-hidden="true" /> {dirtyConfig ? 'Mevcut taslağa dön (önceki yapılandırma)' : 'Taslağa dön'}
        </button>}
        <p className="ers-hint">Rapor yetkili kayıtlarınızdan sunucuda hazırlanır. Tipli ölçüler sunucuda çözülür. Bilgin anlatıyı yazar ve sunum bileşenleri önerir. Raporu siz inceleyip onaylarsınız.</p>
      </div>
    </aside>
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

function Segmented({ labelledBy, value, items, onChange, name }) {
  return <div className="ers-segmented" role="radiogroup" aria-labelledby={labelledBy}>
    {items.map((item) => <label key={item.value} className={`ers-segment${value === item.value ? ' is-active' : ''}`}>
      <input type="radio" name={name} value={item.value} checked={value === item.value} onChange={() => onChange(item.value)} />
      <span>{item.label}</span>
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
      const fallback = shortcuts.find((item) => item.kimlik === 'gecen_ay')?.aralik;
      next.donem = (resolved ?? fallback) ? { ...(resolved ?? fallback) } : undefined;
    } else {
      delete next.donem;
    }
    onChange({ ...config, istek: next }, null, ['rapor_turu', 'donem']);
  };
  const applyShortcut = (shortcut) => {
    const next = { ...request, rapor_turu: shortcut.rapor_turu };
    if (shortcut.donem) next.donem = { ...shortcut.donem };
    else delete next.donem;
    onChange({ ...config, istek: next }, null, ['rapor_turu', 'donem']);
  };
  const activeShortcut = shortcuts.find((shortcut) => resolved && shortcut.aralik.baslangic === resolved.baslangic && shortcut.aralik.bitis === resolved.bitis && shortcut.rapor_turu === request.rapor_turu);
  return <Field label="Raporlama dönemi" id={id} error={error}
    hint={resolved ? formatDayRange(resolved.baslangic, resolved.bitis) : 'Yalnızca tamamlanmış dönemler'}>
    <Segmented labelledBy={id} name={`${id}-tur`} value={request.rapor_turu}
      items={STUDIO_OPTIONS.raporTurleri.map((value) => ({ value, label: STUDIO_LABELS.raporTuru[value] }))} onChange={setType} />
    <div className="ers-chips" role="group" aria-label="Dönem kısayolları">
      {shortcuts.map((shortcut) => <button key={shortcut.kimlik} type="button" className={`ers-chip${activeShortcut?.kimlik === shortcut.kimlik ? ' is-active' : ''}`}
        aria-pressed={activeShortcut?.kimlik === shortcut.kimlik} onClick={() => applyShortcut(shortcut)}>
        {shortcut.etiket}<span className="ers-chip-meta">{formatDayRange(shortcut.aralik.baslangic, shortcut.aralik.bitis)}</span>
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

function ScopeField({ options, config, onChange, disabled }) {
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
  </Field>;
}

function DetailField({ config, onChange }) {
  const id = useId();
  const value = config.istek.ayrinti ?? 'standart';
  const notes = config.istek.notlar === 'dahil';
  // 4I-E3A: kartlardaki sınırlar sunucunun kanıt seçimiyle aynı sabitten okunur (`STUDIO_DETAIL_EVIDENCE_LIMITS`).
  return <Field label="Ayrıntı düzeyi" id={id} hint="Uzunluğu, kanıt önceliğini ve ekleri belirler">
    <div className="ers-option-cards" role="radiogroup" aria-labelledby={id}>
      {STUDIO_OPTIONS.ayrintilar.map((level) => {
        const limits = STUDIO_DETAIL_EVIDENCE_LIMITS[level];
        return <label key={level} className={`ers-option-card${value === level ? ' is-active' : ''}`}>
          <input type="radio" name={`${id}-ayrinti`} value={level} checked={value === level} onChange={() => onChange(update(config, ['istek', 'ayrinti'], level))} />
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
        items={STUDIO_OPTIONS.oncelikEsikleri.map((value) => ({ value, label: STUDIO_LABELS.oncelik[value] }))}
        onChange={(oncelik) => write({ ...selection, oncelik })} />
    </Field>
    <Field label="Görev odakları" hint="Seçilmezse bütün durumlar">
      <div className="ers-chips" role="group" aria-label="Görev odakları">
        {STUDIO_OPTIONS.gorevOdaklari.map((lens) => {
          const on = selection.odaklar.includes(lens);
          return <button key={lens} type="button" className={`ers-chip${on ? ' is-active' : ''}`} aria-pressed={on}
            onClick={() => write({ ...selection, odaklar: on ? selection.odaklar.filter((item) => item !== lens) : [...selection.odaklar, lens] })}>
            {on && <Icons.Check size={12} aria-hidden="true" />}{STUDIO_LABELS.odaklar[lens]}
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
        items={STUDIO_OPTIONS.odaklar.map((value) => ({ value, label: STUDIO_LABELS.odak[value] }))}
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
        const description = assigned(sectionId) ? 'Bu bölüme kaynak atanmış. Kapatmak için Rapor yapısı kartında kaynakların yerleşimine karar verin.'
          : open && presentationConflict ? 'Kapatmak için Rapor yapısı kartında bölümün biçim tercihine karar verin.'
          : needsDecision ? 'Kanıt varsa yazılır. Kapatmak için Rapor yapısı kartında kayıtlı yerleşim kararını çözün.'
            : open ? 'Kanıt varsa yazılır; veri yoksa başlığıyla kaldırılır.' : 'Kapalı: zorunlu bütünlük açıklamaları zorunlu bölümlere taşınır.';
        return <ToggleField key={sectionId} label={rows.find((row) => row.kimlik === sectionId).gorunenBaslik}
          description={description} checked={open} disabled={needsDecision || (loadingDraft && open)} onChange={() => toggleSection(sectionId)} />;
      })}
    </div>
    <Field label="Dönem karşılaştırması" id={id} error={error} hint={request.karsilastirma === 'ozel_donem' ? 'Yalnızca tamamlanmış ve eşit uzunlukta dönemler' : undefined}>
      <Segmented labelledBy={id} name={`${id}-k`} value={request.karsilastirma ?? 'yok'}
        items={STUDIO_OPTIONS.karsilastirmalar.slice().sort((a, b) => (a === 'yok' ? -1 : b === 'yok' ? 1 : 0)).map((value) => ({ value, label: STUDIO_LABELS.karsilastirma[value] }))}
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
    <ToggleField label="Bu rapor için yetkili görev notlarını kullan"
      description="Notlar yalnızca bu rapor için okunur ve yalnızca görmeye yetkili olduğunuz görevlerden alınır. Notlar kaydı yazan kişinin bildirimidir; raporda doğrulanmış olgu gibi sunulmaz. Rızayı geri çekmek notlarla hazırlanmış taslağı siler."
      checked={on} onChange={(value) => onChange(update(config, ['istek', 'notlar'], value ? 'dahil' : 'haric'))} />
  </fieldset>;
}

function PresentationCard({ config, onChange, structureHeadings, loadingDraft }) {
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
  return <section className="ers-card ers-presentation" aria-labelledby={`${id}-baslik`}>
    <div className="ers-section-head">
      <h3 id={`${id}-baslik`}>Sunum ve kapak</h3>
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
    <ToggleField label="Ekler" description={appendix.aciklama} checked={appendix.durum === 'kosullu'}
      disabled={!appendix.uygulanabilir} onChange={setAppendix} />
    {appendix.desteksizTercih && <button type="button" className="btn sm" onClick={() => {
      selectedCover.current?.focus();
      setAppendix(false);
    }}>Ek tercihini kapat</button>}
    <SmartComponentsField config={config} onChange={onChange} structureHeadings={structureHeadings} loadingDraft={loadingDraft} />
    <Field label="Kurumsal kapak" id={`${id}-k`} hint="Uygulama temasından bağımsızdır">
      <div className="ers-cover-picker" role="radiogroup" aria-labelledby={`${id}-k`}>
        {STUDIO_OPTIONS.kapaklar.map((variant) => <label key={variant} className={`ers-cover-option${sunum.kapak === variant ? ' is-active' : ''}`}>
          <input ref={sunum.kapak === variant ? selectedCover : null} type="radio" name={`${id}-kapak`} value={variant} checked={sunum.kapak === variant} onChange={() => onChange(update(config, ['sunum', 'kapak'], variant))} />
          <CoverPreview variant={variant} reportType={config.istek.rapor_turu} title={config.kunye?.baslik || DEFAULT_REPORT_TITLE} subtitle={config.kunye?.alt_baslik} size="xs" decorative />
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
        <input className="ers-input" type="text" placeholder="Varsayılan: kapsam adı" {...editSubtitle.inputProps}
          aria-invalid={invalidSubtitle || undefined} aria-describedby={invalidSubtitle || editSubtitle.rejected ? `${id}-alt-baslik-hata` : undefined} />
        {(invalidSubtitle || editSubtitle.rejected) && <small className="ers-field-error" id={`${id}-alt-baslik-hata`} role="status">
          {invalidSubtitle ? SHORT_TEXT_ERROR : 'Karakter sınırına ulaşıldı.'}</small>}
      </label>
    </div>
  </section>;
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

const PLAN_STATES = Object.freeze({ kanit_varsa: 'Kanıt varsa', kapali: 'Kapalı' });

function ReportPlanCard({ plan, loading, scopeMissing, structureError }) {
  const id = useId();
  let position = 0;
  return <section className="ers-card ers-plan" aria-labelledby={`${id}-baslik`}>
    <div className="ers-section-head">
      <h3 id={`${id}-baslik`}>Rapor planı</h3>
      <p>Bölümler belgedeki sırasıyla. Kesikli çerçeveli bileşenler veriye bağlıdır; isteğe bağlı bölüm ilgili kanıt ya da atanmış kaynak yoksa yazılmaz.</p>
    </div>
    <p className="ers-hint" role="status">{loading && 'Kayıtlı taslağın yapılandırması okunuyor; plan okuma tamamlandığında güncellenir.'}</p>
    {structureError && <p className="ers-field-error" role="status"><Icons.Alert size={13} aria-hidden="true" /> Rapor yapısı kartındaki hata düzeltilene kadar bu plan oluşturulamaz.</p>}
    {scopeMissing && <p className="ers-hint">Kapsam seçilmedi; bölüm başlıkları seçilen kapsama göre adlandırılır.</p>}
    <ol className="ers-plan-list" aria-busy={loading || undefined}>
      {plan.map((section) => {
        const closed = section.durum === 'kapali';
        if (!closed) position += 1;
        const state = section.sunucu && closed ? 'Bu sunumda yok' : PLAN_STATES[section.durum];
        return <li key={section.kimlik} className={`ers-plan-item is-${section.durum}${section.sunucu ? ' is-server' : ''}${section.ozel ? ' is-custom' : ''}`}>
          <span className="ers-plan-index" aria-hidden="true">{closed ? '–' : sectionNumber(position - 1)}</span>
          <span className="ers-plan-body">
            <strong className="ers-plan-title">{section.baslik || 'Adsız özel bölüm'}</strong>
            <span className="ers-plan-tags">
              {!section.sunucu && !closed && <span className="ers-plan-tag is-anlati">Anlatı</span>}
              {section.bilesenler.map((component) => <span key={component.kimlik} className={`ers-plan-tag is-${component.durum}`}>
                {component.kisa}{component.durum === 'kosullu' && <span className="ers-visually-hidden"> (veriye bağlı)</span>}
              </span>)}
              {section.kaynakSayisi > 0 && <span className="ers-plan-tag is-kaynak">{NUMBER.format(section.kaynakSayisi)} kaynak atandı</span>}
              {section.ozel && <span className="ers-plan-tag">Özel bölüm</span>}
              {state && <span className="ers-plan-tag is-durum">{state}</span>}
            </span>
          </span>
        </li>;
      })}
    </ol>
  </section>;
}

function ModelField({ choices, config, onChange }) {
  const id = useId();
  if (!choices.length) {
    return <fieldset className="ers-group"><legend>Yapay zekâ modeli</legend>
      <p className="ers-group-note"><Icons.Shield size={13} aria-hidden="true" /> Nitelendirilmiş rapor modeli tanımlı değil. Etkin olmak nitelik değildir; modeller kıyas eşiklerini geçtikten sonra listelenir.</p>
    </fieldset>;
  }
  return <fieldset className="ers-group">
    <legend>Yapay zekâ modeli</legend>
    <div className="ers-option-cards" role="radiogroup" aria-labelledby={id}>
      <span id={id} className="ers-visually-hidden">Yapay zekâ modeli</span>
      {choices.map((choice) => <label key={choice.kimlik} className={`ers-option-card${config.yazim.model === choice.kimlik ? ' is-active' : ''}`}>
        <input type="radio" name={`${id}-m`} value={choice.kimlik} checked={config.yazim.model === choice.kimlik} onChange={() => onChange(update(config, ['yazim', 'model'], choice.kimlik))} />
        <strong>{choice.etiket}</strong>
        <small>{choice.kimlik === 'otomatik' ? 'Kalite ve süre dengesi için nitelendirilmiş varsayılan yazar.' : 'En yüksek kaliteli nitelendirilmiş yazar; daha uzun sürebilir.'}</small>
      </label>)}
    </div>
  </fieldset>;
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
    <ToggleField label="Akıllı rapor bileşenleri" disabled={loadingDraft} checked={enabled} onChange={(value) => onChange(setStudioComponents(config, value))}
      description={enabled
        ? 'Bilgin bölümlere uygun alt başlık, liste, tablo, gösterge kartı, grafik ve vurgu kutusu önerir. Sunucu ölçüleri yetkili kayıtlardan hesaplar. Önerilen metinleri ve etiketleri kanıtlarla karşılaştırın. Uygun olmayan öneriler incelemede gösterilir.'
        : 'Kapalı: rapor bugünkü anlatı ve sunucu bileşenleriyle üretilir.'} />
    {enabled && !custom && <p className="ers-hint ers-smart-hint">Bölüm bazında biçim seçimi özelleştirilmiş rapor yapısında kullanılabilir; akıllı yapıda Bilgin bütün uygun biçimleri değerlendirir.</p>}
    {enabled && custom && sections.length > 0 && <div className="ers-smart-sections" role="group" aria-label="Bölüm bazında izinli biçimler">
      {sections.map((section) => <div key={section.kimlik} className="ers-smart-section">
        <div className="ers-smart-section-head">
          <strong>{section.baslik}</strong>
          <span>{section.varsayilan ? 'Bütün uygun biçimler' : `${section.secili.length} biçim seçili · anlatı her zaman`}</span>
        </div>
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
      </div>)}
    </div>}
  </div>;
}

function ToggleField({ label, description, checked, onChange, disabled = false }) {
  const id = useId();
  return <button type="button" role="switch" aria-checked={checked} aria-labelledby={id}
    aria-describedby={description ? `${id}-aciklama` : undefined} disabled={disabled} className={`toggle-field ers-toggle${checked ? ' is-on' : ''}`} onClick={() => onChange(!checked)}>
    <span className="toggle-switch" aria-hidden="true"><span className="toggle-knob" /></span>
    <span className="toggle-field-text"><strong id={id}>{label}</strong>{description && <small id={`${id}-aciklama`}>{description}</small>}</span>
  </button>;
}
